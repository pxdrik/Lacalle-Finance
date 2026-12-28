import { test } from "node:test";
import assert from "node:assert/strict";
import { runBankImport, classify, buildImport, autoDecisions, connectionState, pickAccount, spDate } from "./bankImport.js";
import { createPluggy, PluggyError } from "./pluggy.js";
import { createTransaction, updateTransaction, deleteTransaction, listTransactions, summary, options } from "./financeApi.js";
import { normalizeDoc, stampChanges, mergeDocs } from "./sync.js";
import { buildBackup, validateBackup } from "./backupValidation.js";
import { account, item, batch, bankTx, appDoc, fakeStore, fakePluggy } from "../test/bankFixtures.js";

const NOW = Date.parse("2026-12-27T12:00:00Z");
const config = { itemId: "i", enabled: true };
const run = (store, over = {}) => runBankImport({ action: "preview", config, pluggy: fakePluggy(), store, now: NOW, ...over });
const byId = preview => Object.fromEntries(preview.items.map(i => [i.pluggyId, i]));
// Como a tela confirma: decisão por item, com o que ela estava mostrando.
const decide = (preview, id, extra = {}) => {
  const i = byId(preview)[id];
  return [i.key, { action: "import", ...i.suggestion, ...extra, seen: { date: i.date, val: i.val, type: i.type, candidates: i.candidates.map(c => c.id) } }];
};
const confirm = (store, decisions, over) => run(store, { action: "confirm", decisions: Object.fromEntries(decisions), ...over });
const imported = store => store.doc.tx.filter(t => t.source === "itau");

test("a prévia separa os grupos e não grava nada", async () => {
  const store = fakeStore();
  const { preview, balance } = await run(store);
  const i = byId(preview);
  assert.deepEqual(["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8"].map(id => i[id].group), ["novo", "novo", "duplicata", "transferencia", "investimento", "investimento", "estorno", "duplicata"]);
  assert.deepEqual(["t4", "t6"].map(id => i[id].ready), [true, true]);
  assert.deepEqual(["t1", "t3", "t5", "t7", "t8"].map(id => i[id].ready), [false, false, false, false, false]);
  assert.equal(preview.pending, 1);
  assert.equal(store.version, 1);
  // Só o que está pronto entra no impacto: -200 da transferência, +500 do resgate.
  assert.equal(balance.after - balance.before, 300);
});

test("rodar o mesmo lote três vezes não cria cópias", async () => {
  const store = fakeStore();
  const { preview } = await run(store);
  const decisions = [decide(preview, "t1", { cat: "Alimentação" }), decide(preview, "t4")];
  assert.equal((await confirm(store, decisions)).imported, 2);
  for (let n = 0; n < 2; n++) assert.equal((await confirm(store, decisions)).imported, 0);
  for (let n = 0; n < 3; n++) await run(store, { action: "sync" });
  const keys = imported(store).map(t => t.bankKey);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(keys.filter(k => k === "itau-t1").length, 1);
});

test("duas compras legítimas iguais no mesmo dia entram as duas", async () => {
  const store = fakeStore();
  const { preview } = await run(store);
  await confirm(store, [decide(preview, "t1", { cat: "Alimentação" }), decide(preview, "t2", { cat: "Alimentação" })]);
  assert.deepEqual(imported(store).map(t => t.val), [18.5, 18.5]);
  assert.equal(new Set(imported(store).map(t => t.id)).size, 2);
});

test("lançamento à mão anterior: pede revisão, ligar não grava nem altera", async () => {
  const store = fakeStore();
  const before = structuredClone(store.doc.tx);
  const { preview } = await run(store);
  assert.deepEqual(byId(preview).t3.candidates.map(c => c.id), [2]);
  await run(store, { action: "confirm", decisions: {} });
  await run(store, { action: "sync" });
  assert.equal(imported(store).length, 0);
  const r = await confirm(store, [decide(preview, "t3", { action: "link", linkTo: 2 })]);
  assert.equal(r.linked, 1);
  assert.deepEqual(store.doc.tx, before);
  assert.ok(!byId((await run(store)).preview).t3);
});

test("horário perto da meia-noite vale o dia de São Paulo; data pura não muda", () => {
  assert.equal(spDate("2026-11-10T02:30:00.000Z"), "2026-11-09");
  assert.equal(spDate("2026-11-10T03:00:00.000Z"), "2026-11-10");
  assert.equal(spDate("2026-11-10T00:00:00.000Z"), "2026-11-10");
  assert.equal(spDate("2026-11-10"), "2026-11-10");
  const transactions = [bankTx("a", "2026-11-01T02:00:00.000Z", -10, "PIX A"), bankTx("b", "2026-11-01T04:00:00.000Z", -10, "PIX B")];
  assert.deepEqual(classify({ doc: {}, transactions, account }).items.map(i => i.pluggyId), ["b"]);
});

test("pendente fica de fora e entra uma vez só quando efetiva", async () => {
  const store = fakeStore();
  assert.ok(!byId((await run(store)).preview).t9);
  const posted = fakePluggy(batch().map(t => (t.id === "t9" ? { ...t, status: "POSTED" } : t)));
  const { preview } = await run(store, { pluggy: posted });
  await confirm(store, [decide(preview, "t9", { cat: "Outros" })], { pluggy: posted });
  assert.ok(!byId((await run(store, { pluggy: posted })).preview).t9);
});

test("estorno vai para revisão, com a compra candidata", async () => {
  const store = fakeStore();
  const { preview } = await run(store);
  const estorno = byId(preview).t7;
  assert.equal(estorno.ready, false);
  assert.deepEqual(estorno.reversalOf.map(c => c.id), [2]);
  await confirm(store, [decide(preview, "t7", { cat: "Rembolsos", reversalOf: 2 })]);
  assert.deepEqual([imported(store)[0].type, imported(store)[0].reversalOf], ["Entrada", 2]);
});

test("edição simultânea: a do app fica, e o importado sobrevive ao salvamento dele", async () => {
  const store = fakeStore();
  const { preview } = await run(store);
  const real = store.apply;
  let first = true;
  store.apply = async (...args) => {
    if (first) { first = false; store.doc.tx[0].desc = "Salário (editado)"; store.version++; }
    return real(...args);
  };
  await confirm(store, [decide(preview, "t4")]);
  assert.equal(store.doc.tx[0].desc, "Salário (editado)");
  assert.equal(imported(store).length, 1);

  const seen = normalizeDoc(appDoc());
  const cur = { ...seen, tx: seen.tx.map(t => (t.id === 2 ? { ...t, val: 125 } : t)) };
  const merged = mergeDocs(stampChanges(seen, cur, NOW + 1), normalizeDoc(store.doc));
  assert.equal(merged.tx.find(t => t.id === 2).val, 125);
  assert.ok(merged.tx.some(t => t.bankKey === "itau-t4"));
});

test("lançamento à mão que aparece depois da prévia segura a gravação", async () => {
  const store = fakeStore();
  const { preview } = await run(store);
  store.doc = createTransaction(store.doc, { type: "Saída", val: 18.5, desc: "Pão", cat: "Alimentação", date: "2026-11-03" }).doc;
  store.version++;
  const r = await confirm(store, [decide(preview, "t1", { cat: "Alimentação" })]);
  assert.deepEqual([r.imported, r.refused.length], [0, 1]);
});

test("apagar um importado não faz ele voltar", async () => {
  const store = fakeStore();
  const { preview } = await run(store);
  await confirm(store, [decide(preview, "t4")]);
  store.doc = deleteTransaction(store.doc, imported(store)[0].id).doc;
  store.doc.trash = [];
  store.version++;
  await run(store, { action: "sync" });
  assert.ok(!imported(store).some(t => t.bankKey === "itau-t4"));
});

test("transação recriada com outro identificador pede revisão", async () => {
  const store = fakeStore();
  const { preview } = await run(store);
  await confirm(store, [decide(preview, "t4")]);
  const recreated = fakePluggy(batch().map(t => (t.id === "t4" ? { ...t, id: "novo", providerId: "itau-novo" } : t)));
  const again = byId((await run(store, { pluggy: recreated })).preview).novo;
  assert.deepEqual([again.group, again.ready], ["duplicata", false]);
});

test("consentimento vencido: avisa, não lê a lista e não grava", async () => {
  for (const expired of [{ ...item, consentExpiresAt: "2026-12-01T00:00:00Z" }, { ...item, status: "LOGIN_ERROR", executionStatus: "USER_AUTHORIZATION_EXPIRED" }]) {
    const store = fakeStore(), pluggy = fakePluggy([], expired);
    for (const action of ["preview", "sync", "confirm"]) {
      const r = await run(store, { action, pluggy });
      assert.equal(r.connection.renew, true);
      assert.equal(r.preview, undefined);
    }
    assert.ok(!pluggy.calls.includes("transactions"));
    assert.equal(store.version, 1);
  }
  assert.match(connectionState({ ...item, consentExpiresAt: "2027-01-05T12:00:00Z" }, NOW).message, /05\/01\/2027/);
});

test("desativada por padrão, e o agendamento só depois da primeira carga", async () => {
  const store = fakeStore();
  for (const action of ["confirm", "sync"]) await assert.rejects(run(store, { action, config: { itemId: "i" } }), e => e.status === 403);
  assert.match((await run(store, { action: "sync" })).skipped, /primeira carga/);
  assert.equal(store.version, 1);
});

test("categoria só vira regra depois de duas importações confirmadas", async () => {
  const store = fakeStore();
  const { preview } = await run(store);
  await confirm(store, [decide(preview, "t1", { cat: "Alimentação" })]);
  assert.equal(byId((await run(store)).preview).t2.ready, false);
  await confirm(store, [decide((await run(store)).preview, "t2", { cat: "Alimentação" })]);
  const third = fakePluggy([...batch(), bankTx("t10", "2026-11-25", -9, "PIX QRS PADARIA EXEMPLO")]);
  assert.equal((await run(store, { action: "sync", pluggy: third })).imported, 3); // t10, t4 e t6
});

test("transferência muda o saldo sem virar gasto, e a API segue igual", async () => {
  const store = fakeStore();
  const { preview } = await run(store);
  const before = summary(store.doc, { month: "2026-11" }, "2026-12-27");
  await confirm(store, [decide(preview, "t4")]);
  const after = summary(store.doc, { month: "2026-11" }, "2026-12-27");
  assert.equal(after.currentBalance, before.currentBalance - 200);
  assert.deepEqual([after.income, after.expense], [before.income, before.expense]);
  const [tx] = imported(store);
  const listed = listTransactions(store.doc).find(t => t.id === tx.id);
  assert.ok(!("bankKey" in listed) && !("bankDesc" in listed));
  assert.equal(updateTransaction(store.doc, tx.id, { desc: "Para a outra conta" }).doc.tx.find(t => t.id === tx.id).bankKey, "itau-t4");
  assert.ok(options(store.doc).categories.includes("Transferência"));
  assert.ok(validateBackup(buildBackup(normalizeDoc(store.doc))).ok);
});

test("o que ficou para depois o agendamento não grava, e dá para importar depois", async () => {
  const store = fakeStore();
  const { preview } = await run(store);
  await confirm(store, [decide(preview, "t6"), [byId(preview).t4.key, { action: "hold" }]]);
  await run(store, { action: "sync" });
  assert.ok(!imported(store).some(t => t.bankKey === "itau-t4"));
  const again = (await run(store)).preview;
  assert.equal(byId(again).t4.ready, false);
  await confirm(store, [decide(again, "t4")]);
  assert.ok(imported(store).some(t => t.bankKey === "itau-t4"));
});

test("segredo vencido ou Pluggy fora: o status continua respondendo, para a tela avisar", async () => {
  for (const [error, renew] of [[new PluggyError(401, "CLIENT_SECRET_EXPIRED"), true], [new PluggyError(404), true], [new PluggyError(429), false], [new Error("timeout"), false]]) {
    const r = await run(fakeStore(), { action: "status", pluggy: { item: async () => { throw error; } } });
    assert.deepEqual([r.available, r.connection.ok, r.connection.renew], [true, false, renew]);
    assert.ok(r.connection.message);
  }
});

test("duplicata que o agendamento viu não entra sozinha quando o lançamento à mão muda", async () => {
  const store = fakeStore();
  const { preview } = await run(store);
  await confirm(store, [decide(preview, "t4")]);
  // Transferência própria com um lançamento à mão igual: sem a duplicata, seria "sem dúvida".
  const manual = createTransaction(store.doc, { type: "Saída", val: 77, desc: "Anotei", cat: "Outros", date: "2026-11-26" });
  store.doc = manual.doc; store.version++;
  const pluggy = fakePluggy([...batch(), bankTx("d1", "2026-11-26", -77, "PIX TRANSF TITULAR", { paymentData: { receiver: { documentNumber: { value: account.taxNumber } } } })]);
  await run(store, { action: "sync", pluggy });
  store.doc = updateTransaction(store.doc, manual.tx.id, { val: 78 }).doc; store.version++;
  await run(store, { action: "sync", pluggy });
  assert.ok(!imported(store).some(t => t.bankKey === "itau-d1"));
});

test("lançamento antigo com id em texto pode ser ligado", async () => {
  const store = fakeStore();
  store.doc.tx[1].id = "antigo-2";
  const { preview } = await run(store);
  assert.equal((await confirm(store, [decide(preview, "t3", { action: "link", linkTo: "antigo-2" })])).linked, 1);
});

test("acento não esconde o aviso de fatura", () => {
  const [bill] = classify({ doc: {}, transactions: [bankTx("f", "2026-11-20", -950, "PAGAMENTO DE CARTÃO")], account }).items;
  assert.equal(bill.group, "duplicata");
});

test("o que o agendamento grava sozinho é só o sem dúvida", () => {
  const preview = classify({ doc: appDoc(), transactions: batch(), account });
  const { added } = buildImport({ doc: appDoc(), preview, decisions: autoDecisions(preview) });
  assert.deepEqual(added.map(t => [t.cat, t.type, t.val]), [["Transferência", "Saída", 200], ["Investimento", "Entrada", 500]]);
});

test("só a conta corrente Itaú PF em reais", () => {
  assert.equal(pickAccount([account], item).id, "acc-1");
  const bad = [{ subtype: "SAVINGS_ACCOUNT" }, { currencyCode: "USD" }, { bankData: { transferNumber: "260/1/2" } }, { taxNumber: "11.222.333/0001-81" }];
  for (const over of bad) assert.throws(() => pickAccount([{ ...account, ...over }], item), /conta corrente/);
  assert.throws(() => pickAccount([account, { ...account, id: "acc-2" }], item), /mais de uma/);
});

test("Pluggy: cursor, limite de requisições e erro sem credencial", async () => {
  const calls = [];
  const reply = (status, body, headers = {}) => ({ ok: status < 300, status, json: async () => body, headers: new Headers(headers) });
  let throttled = false;
  const fetch = async (url, init) => {
    calls.push([init.method ?? "GET", url.replace("https://api.pluggy.ai", "")]);
    if (url.endsWith("/auth")) return reply(200, { apiKey: "chave" });
    if (!throttled) { throttled = true; return reply(429, {}, { "RateLimit-Reset": "2" }); }
    return url.includes("after=") ? reply(200, { results: [{ id: "b" }], next: null }) : reply(200, { results: [{ id: "a" }], next: "?accountId=c&after=xyz" });
  };
  const waits = [];
  const pluggy = createPluggy({ clientId: "id", clientSecret: "sk-ficticio", fetch, sleep: async ms => waits.push(ms) });
  assert.deepEqual((await pluggy.transactions("c", "2026-11-01")).map(t => t.id), ["a", "b"]);
  assert.deepEqual(waits, [2000]);
  assert.equal(calls.filter(c => c[1] === "/auth").length, 1);
  assert.ok(calls.every(([method, path]) => method === "GET" || path === "/auth"));
  assert.equal(calls.at(-1)[1], "/v2/transactions?accountId=c&after=xyz");

  const failing = createPluggy({ clientId: "id", clientSecret: "sk-ficticio", fetch: async () => reply(401, { codeDescription: "CLIENT_SECRET_EXPIRED", message: "sk-ficticio" }) });
  await assert.rejects(failing.item("x"), e => e instanceof PluggyError && e.code === "CLIENT_SECRET_EXPIRED" && !e.message.includes("sk-ficticio"));
});
