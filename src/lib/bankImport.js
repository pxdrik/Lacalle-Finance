// bankImport.js — importação do extrato Itaú (Pluggy) sem rede e sem banco.
//
// Regras que valem em tudo aqui:
// - só entra transação efetivada (POSTED);
// - o identificador do banco é a chave: o registro de importações (tabela
//   bank_imports) e o campo `bankKey` do lançamento impedem cópia;
// - valor e data iguais nunca bastam para dizer que é o mesmo lançamento;
// - o que não está claro vai para revisão;
// - lançamento existente nunca é alterado nem apagado.
import { normalizeDoc } from "./sync.js";
import { createTransaction, summary, todaySP, fold } from "./financeApi.js";
import { TRANSFER_CAT, roundMoney } from "./validation.js";

export const IMPORT_FROM = "2026-11-01";
export const GROUPS = ["novo", "duplicata", "transferencia", "investimento", "estorno"];

const DUPLICATE_DAYS = 3; // lançamento à mão costuma sair no dia da compra, o do banco um pouco depois
const REVERSAL_DAYS = 60;
const DAY = 86_400_000;
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const digits = s => String(s ?? "").replace(/\D/g, "");

/**
 * Data do extrato em São Paulo. Campo que já é só data fica como está.
 * shortcut: meia-noite UTC exata é tratada como "só data" (é como a Pluggy
 * grava data sem hora); uma compra feita às 21:00:00.000 cravadas sairia um
 * dia depois.
 */
export function spDate(raw) {
  const s = String(raw ?? "");
  const only = /^(\d{4}-\d{2}-\d{2})($|T00:00(:00(\.0+)?)?(Z|\+00:00)?$)/.exec(s);
  if (only) return only[1];
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : todaySP(d);
}

/** O que dizer sobre a conexão antes de acreditar em qualquer lista (vencida, a Pluggy devolve lista vazia). */
export function connectionState(item, now = Date.now()) {
  const expires = item?.consentExpiresAt ? Date.parse(item.consentExpiresAt) : null;
  const code = item?.error?.code || item?.executionStatus;
  const base = { expiresAt: item?.consentExpiresAt ?? null, updatedAt: item?.lastUpdatedAt ?? null };
  const fail = message => ({ ...base, ok: false, renew: true, message });
  if (item?.status === "LOGIN_ERROR" || code === "USER_AUTHORIZATION_EXPIRED" || (expires && expires <= now)) return fail("A conexão com o banco venceu ou foi revogada. Renove no Pluggy Passport.");
  if (item?.status === "WAITING_USER_INPUT" || item?.status === "WAITING_USER_ACTION") return fail("O banco está pedindo uma confirmação sua. Abra o Pluggy Passport.");
  const warnings = [];
  if (item?.status === "OUTDATED") warnings.push("A última atualização no banco falhou; os dados podem estar atrasados.");
  if (item?.status === "UPDATING" || item?.executionStatus === "PARTIAL_SUCCESS") warnings.push("A Pluggy ainda não trouxe tudo do banco.");
  if (expires && expires - now < 30 * DAY) warnings.push(`A autorização vence em ${todaySP(new Date(expires)).split("-").reverse().join("/")}.`);
  return { ...base, ok: true, renew: false, message: warnings.join(" ") };
}

/** Exatamente uma conta corrente PF do Itaú em BRL, ou erro dizendo por quê. */
export function pickAccount(accounts, item, accountId) {
  const isItau = a => {
    const bank = a.bankData?.transferNumber; // "341/0001/12345-6": 341 é o Itaú
    return bank ? String(bank).startsWith("341/") : /ita[uú]/i.test(`${a.name} ${a.marketingName} ${item?.connector?.name}`);
  };
  const found = accounts.filter(a => (!accountId || a.id === accountId)
    && a.type === "BANK" && a.subtype === "CHECKING_ACCOUNT" && a.currencyCode === "BRL"
    && digits(a.taxNumber).length !== 14 && item?.connector?.type !== "BUSINESS_BANK"
    && isItau(a));
  if (found.length === 1) return found[0];
  throw new Error(found.length ? "Há mais de uma conta corrente Itaú nesta conexão. Informe qual em PLUGGY_ACCOUNT_ID."
    : "A conexão não tem uma conta corrente Itaú PF em reais.");
}

const BILL = /fatura|itaucard|pag\w*\.?\s+(de\s+)?cartao/;
const REVERSAL = /estorno|extorno|devolu|reembolso|chargeback|cancelamento/;
const INVESTMENT = /aplic|resgate|\bres\s+aut|rend(imento)?\s+pago|\bcdb\b|poupanca/;
const TRANSFER = /transf|\bted\b|\bdoc\b/;

function formOf(t, desc) {
  const op = t.operationType || t.paymentData?.paymentMethod;
  if (op === "PIX" || (!op && /^\s*pix\b/i.test(desc))) return "pix";
  if (op === "DEPOSITO") return "deposito";
  if (op === "CARTAO") return "debito";
  return null;
}

// Categoria que a pessoa já deu a este mesmo texto do banco.
function history(docTx, desc, type) {
  const same = docTx.filter(t => t.type === type && fold(t.bankDesc || t.desc) === fold(desc));
  const cats = new Set(same.map(t => t.cat));
  if (cats.size !== 1) return null;
  // Duas importações confirmadas iguais valem como regra; o resto é só sugestão.
  return { cat: same[0].cat, sure: same.filter(t => t.bankKey).length >= 2 };
}

/**
 * Monta a prévia. Não grava nada.
 * `ledger`: linhas {bank_key, pluggy_id, decision, app_tx_id, date, val, type} desta conta.
 */
export function classify({ doc: raw, ledger = [], transactions, account, appAccount = "principal" }) {
  const doc = normalizeDoc(raw);
  const ids = new Set((doc.accounts ?? []).map(a => a.id));
  const accountOfTx = t => (ids.has(t.account) ? t.account : "principal");
  const mine = doc.tx.filter(t => accountOfTx(t) === appAccount);

  // "held": a pessoa deixou para depois. Continua na prévia, mas o agendamento não grava.
  const held = new Set(ledger.filter(r => r.decision === "held").map(r => r.bank_key));
  const decided = ledger.filter(r => r.decision !== "held");
  const known = new Set(decided.flatMap(r => [r.bank_key, r.pluggy_id]).filter(Boolean));
  for (const t of [...doc.tx, ...doc.trash.map(e => e.item)]) if (t?.bankKey) known.add(t.bankKey);
  const taken = new Set(ledger.filter(r => r.app_tx_id != null).map(r => String(r.app_tx_id)));

  const posted = transactions.filter(t => t.status === "POSTED");
  const seenNow = new Set(posted.flatMap(t => [t.id, t.providerId]).filter(Boolean));
  // Importados que sumiram do extrato: a Pluggy pode ter recriado com outro id.
  const vanished = decided.filter(r => !seenNow.has(r.bank_key) && !seenNow.has(r.pluggy_id));
  const providerCount = new Map();
  for (const t of posted) if (t.providerId) providerCount.set(t.providerId, (providerCount.get(t.providerId) ?? 0) + 1);

  const out = { items: [], pending: transactions.length - posted.length, already: 0, skipped: 0 };
  const rows = posted.map(t => ({ t, date: spDate(t.transactionDateTime || t.date) })).sort((a, b) => String(a.date).localeCompare(String(b.date)));

  for (const { t, date } of rows) {
    if (date && date < IMPORT_FROM) continue;
    const repeated = providerCount.get(t.providerId) > 1;
    const key = String(t.providerId && !repeated ? t.providerId : t.id);
    if (known.has(key) || known.has(t.id)) { out.already++; continue; }

    const foreign = t.currencyCode && t.currencyCode !== "BRL";
    const val = roundMoney(Math.abs(Number(foreign ? t.amountInAccountCurrency : t.amount)));
    if (!date || !(val >= 0.01) || (t.type !== "DEBIT" && t.type !== "CREDIT")) { out.skipped++; continue; }
    const type = t.type === "DEBIT" ? "Saída" : "Entrada";
    const bankDesc = String(t.descriptionRaw || t.description || "").trim() || "Lançamento do banco";
    const desc = bankDesc.slice(0, 120);
    const text = fold(bankDesc);
    const reasons = [];
    const review = why => reasons.push(why);
    let group = "novo", cat = null, invTipo = null, form = formOf(t, bankDesc), reversalOf = [];

    if (repeated) review("O banco repetiu o identificador em mais de uma transação.");
    if (foreign) review("Compra em outra moeda: confira o valor em reais.");
    if (t.type === "CREDIT" && Number(t.amount) < 0) review("O sinal do valor não bate com a direção informada pelo banco.");

    const other = type === "Saída" ? t.paymentData?.receiver : t.paymentData?.payer;
    const own = digits(account?.taxNumber);
    const sameOwner = own && digits(other?.documentNumber?.value) === own;

    if (REVERSAL.test(text)) {
      group = "estorno";
      review("Estorno: confira a categoria e a compra que ele devolve.");
      reversalOf = mine.filter(m => m.type !== type && Math.abs(m.val - val) < 0.005 && daysBetween(m.date, date) >= 0 && daysBetween(m.date, date) <= REVERSAL_DAYS);
    } else if (t.operationType === "RESGATE_APLIC_FINANCEIRA" || t.operationType === "RENDIMENTO_APLIC_FINANCEIRA" || INVESTMENT.test(text)) {
      group = "investimento";
      cat = "Investimento";
      invTipo = t.operationType === "RENDIMENTO_APLIC_FINANCEIRA" || /rend/.test(text) ? "Rendimento" : type === "Saída" ? "Aporte" : "Resgate";
      if ((invTipo === "Aporte") !== (type === "Saída")) { invTipo = null; review("Movimento de investimento com direção inesperada."); }
      else if (t.operationType !== "RESGATE_APLIC_FINANCEIRA" && t.operationType !== "RENDIMENTO_APLIC_FINANCEIRA") review("Parece investimento pelo texto do extrato: confirme o tipo.");
      if (invTipo === "Rendimento") reasons.push("Rendimento não entra no saldo (regra do app).");
      form ??= type === "Saída" ? "debito" : "deposito";
    } else if (sameOwner) {
      group = "transferencia";
      cat = TRANSFER_CAT;
    } else if (BILL.test(text) && type === "Saída") {
      group = "duplicata";
      review("Pagamento de fatura: se as compras no cartão já estão lançadas, importar conta o gasto duas vezes.");
    } else if (TRANSFER.test(text) && !other?.documentNumber?.value) {
      group = "transferencia";
      review("Transferência sem o documento da outra ponta: é entre contas suas?");
    } else {
      const past = history(mine, desc, type);
      cat = past?.cat ?? null;
      if (!past?.sure) review(past ? "Confirme a categoria (sugerida pelo seu histórico)." : "Escolha a categoria.");
    }
    if (!form) review("Escolha a forma de pagamento.");

    // Lançado à mão (ou importado e recriado pela Pluggy): valor e data parecidos pedem confirmação.
    const gone = vanished.filter(r => r.type === type && Math.abs(Number(r.val) - val) < 0.005 && Math.abs(daysBetween(r.date, date)) <= DUPLICATE_DAYS);
    const candidates = mine.filter(m => !m.bankKey && !taken.has(String(m.id)) && m.type === type && Math.abs(m.val - val) < 0.005 && Math.abs(daysBetween(m.date, date)) <= DUPLICATE_DAYS)
      .map(m => ({ id: m.id, date: m.date, desc: m.desc, val: m.val, cat: m.cat }));
    if (candidates.length || gone.length) {
      group = "duplicata";
      review(candidates.length ? "Já existe um lançamento parecido: é o mesmo?" : "Parece um lançamento já importado, com outro identificador no banco.");
    }

    if (held.has(key)) review("Você deixou para depois.");

    const ready = !reasons.some(r => !r.startsWith("Rendimento não entra"));
    out.items.push({
      key, pluggyId: t.id, date, type, val, desc, bankDesc, group, ready, reasons, held: held.has(key),
      suggestion: { cat, invTipo, form },
      candidates,
      reversalOf: reversalOf.map(m => ({ id: m.id, date: m.date, desc: m.desc, val: m.val })),
    });
  }
  return out;
}

const autoDecision = i => ({ action: "import", ...i.suggestion });
/** O que o agendamento grava sozinho: só o que não tem nenhuma dúvida. */
export const autoDecisions = preview => Object.fromEntries(preview.items.filter(i => i.ready).map(i => [i.key, autoDecision(i)]));

/**
 * Aplica as decisões sobre o documento. `decisions[key]` é
 * {action:"import"|"link"|"ignore"|"hold", cat, invTipo, form, linkTo, seen}.
 * `seen` é o que a tela mostrava ({date, val, type, candidates:[ids]}): se o
 * dado mudou ou apareceu um candidato novo desde a prévia, não grava.
 * Devolve {doc, rows, added, refused:[{key, why}]}.
 */
export function buildImport({ doc: raw, preview, decisions = {}, appAccount = "principal", now = Date.now() }) {
  let doc = raw && typeof raw === "object" ? raw : {};
  const rows = [], added = [], refused = [], linked = new Set();
  for (const item of preview.items) {
    const d = decisions[item.key];
    if (!d) continue;
    const refuse = why => refused.push({ key: item.key, why });
    const s = d.seen;
    if (s && (s.date !== item.date || s.val !== item.val || s.type !== item.type)) { refuse("O banco mudou este lançamento desde a prévia."); continue; }
    if (s && item.candidates.some(c => !s.candidates?.includes(c.id))) { refuse("Apareceu um lançamento parecido depois da prévia."); continue; }
    const row = { bank_key: item.key, pluggy_id: item.pluggyId, date: item.date, val: item.val, type: item.type };

    if (d.action === "ignore") { rows.push({ ...row, decision: "ignored", app_tx_id: null }); continue; }
    if (d.action === "hold") { rows.push({ ...row, decision: "held", app_tx_id: null }); continue; }
    if (d.action === "link") {
      const target = item.candidates.find(c => String(c.id) === String(d.linkTo));
      if (!target) { refuse("O lançamento escolhido não existe mais."); continue; }
      if (linked.has(target.id)) { refuse("Esse lançamento já foi ligado a outra transação do banco."); continue; }
      linked.add(target.id);
      rows.push({ ...row, decision: "linked", app_tx_id: target.id });
      continue;
    }
    if (d.action !== "import") { refuse("Ação desconhecida."); continue; }
    if (!d.cat || !d.form) { refuse("Falta categoria ou forma de pagamento."); continue; }
    if (d.cat === "Investimento" && (d.invTipo === "Aporte") !== (item.type === "Saída")) { refuse("O tipo de investimento não combina com a direção do dinheiro."); continue; }
    let made;
    try {
      // A direção é a do banco; a escolha da pessoa não a troca.
      made = createTransaction(doc, { type: item.type, val: item.val, desc: item.desc, cat: d.cat, invTipo: d.invTipo, form: d.form, date: item.date, account: appAccount }, now);
    } catch (e) { refuse(e.message); continue; }
    // ids próprios: vários no mesmo milissegundo não podem sortear o mesmo.
    const tx = { ...made.doc.tx.at(-1), id: now * 1000 + added.length, source: "itau", bankKey: item.key, bankDesc: item.bankDesc };
    const returned = item.reversalOf.find(c => String(c.id) === String(d.reversalOf));
    if (returned) tx.reversalOf = returned.id;
    doc = { ...made.doc, tx: [...made.doc.tx.slice(0, -1), tx] };
    added.push(tx);
    rows.push({ ...row, decision: "imported", app_tx_id: tx.id });
  }
  return { doc, rows, added, refused };
}

/** Saldo antes e depois, pela mesma conta do app (summary), para as decisões dadas. */
export function balanceImpact({ doc, preview, decisions, appAccount = "principal", today = todaySP() }) {
  const balance = d => summary(d, { account: appAccount }, today).currentBalance;
  const after = buildImport({ doc, preview, decisions, appAccount }).doc;
  return { before: balance(doc), after: balance(after) };
}

export class BankImportError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/**
 * As quatro ações da função `bank-import`, com a rede injetada.
 * `store`: {read() → {doc, version}, ledger() → linhas, apply(version, doc, rows) → boolean}.
 * `apply` grava o documento e o registro juntos, só se a versão não mudou.
 */
export async function runBankImport({ action, decisions, config, pluggy, store, now = Date.now() }) {
  const { itemId, accountId, appAccount = "principal", enabled = false } = config;
  let item;
  try { item = await pluggy.item(itemId); }
  catch (e) {
    if (action !== "status") throw e;
    // Se o status caísse em erro, o botão e o aviso sumiriam justo quando é preciso renovar.
    const renew = [401, 404].includes(e.status);
    const message = e.status === 404 ? "A Pluggy não achou a conexão. Confira o PLUGGY_ITEM_ID." : e.status ? e.message : "A Pluggy não respondeu. Tente mais tarde.";
    return { available: true, enabled, connection: { ok: false, renew, message } };
  }
  const connection = connectionState(item, now);
  const head = { available: true, enabled, connection };
  if (action === "status") return { ...head, approved: (await store.ledger()).length > 0 };
  if (action !== "preview" && action !== "confirm" && action !== "sync") throw new BankImportError(400, "Ação desconhecida.");
  if (action !== "preview" && !enabled) throw new BankImportError(403, "A gravação está desativada (BANK_IMPORT_ENABLED).");
  if (!connection.ok) return head; // sem ler: vencida, a lista vem vazia e pareceria "nada novo"
  // A primeira carga é sempre pela tela: sem ela, o agendamento não grava.
  if (action === "sync" && !(await store.ledger()).length) return { ...head, skipped: "A primeira carga ainda não foi aprovada no app." };

  const account = pickAccount(await pluggy.accounts(itemId), item, accountId);
  const transactions = await pluggy.transactions(account.id, IMPORT_FROM);

  for (let attempt = 0; attempt < 3; attempt++) {
    const { doc, version } = await store.read();
    if (version === null) throw new BankImportError(409, "A conta ainda não tem dados. Abra o app uma vez antes.");
    const accounts = normalizeDoc(doc).accounts ?? [];
    if (appAccount !== "principal" && !accounts.some(a => a.id === appAccount)) throw new BankImportError(409, "A conta do app escolhida para o Itaú não existe.");
    const preview = classify({ doc, ledger: await store.ledger(), transactions, account, appAccount });
    const base = { ...head, account: String(account.number ?? "").slice(-4), appAccount };
    if (action === "preview") {
      const balance = balanceImpact({ doc, preview, decisions: autoDecisions(preview), appAccount, today: todaySP(new Date(now)) });
      return { ...base, preview, balance };
    }
    // O agendamento também segura a possível duplicata: se o lançamento à mão mudar,
    // ela deixaria de parecer duplicata e entraria sem ninguém ter resolvido.
    const chosen = action === "sync"
      ? { ...Object.fromEntries(preview.items.filter(i => i.group === "duplicata" && !i.held).map(i => [i.key, { action: "hold" }])), ...autoDecisions(preview) }
      : decisions ?? {};
    const result = buildImport({ doc, preview, decisions: chosen, appAccount, now });
    const summaryOut = { ...base, imported: result.added.length, linked: result.rows.filter(r => r.decision === "linked").length, ignored: result.rows.filter(r => r.decision === "ignored").length, refused: result.refused, waiting: preview.items.length - result.rows.filter(r => r.decision !== "held").length };
    if (!result.rows.length || await store.apply(version, result.doc, result.rows)) return summaryOut;
  }
  throw new BankImportError(409, "Os dados mudaram enquanto gravava. Tente de novo.");
}
