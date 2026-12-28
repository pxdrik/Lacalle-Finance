// Prévia e confirmação do extrato Itaú (supabase/functions/bank-import).
// Nada é gravado sem o toque em "Importar"; o que tem dúvida começa como
// "Decidir depois".
import { useEffect, useState } from "react";
import { Modal, Btn, BtnGhost } from "./ui";
import { FinancialEngine, fmt } from "../lib/financialEngine";
import { INV_TIPOS, roundMoney, formatBR } from "../lib/validation";
import { FORMS } from "../lib/financeApi";
import { CARD, BD, BD2, TX, TX2, TX3, WARNING, ERROR, SUCCESS, R_INPUT, R_CARD } from "../lib/theme";

const GROUPS = [["novo", "Novos lançamentos"], ["duplicata", "Possíveis duplicatas"], ["transferencia", "Transferências"], ["investimento", "Investimentos"], ["estorno", "Estornos"]];
const FORM_LABEL = { pix: "Pix", debito: "Débito", credito: "Crédito", dinheiro: "Dinheiro", deposito: "Depósito" };
const select = { background: CARD, color: TX, border: `1px solid ${BD2}`, borderRadius: R_INPUT, padding: "0 8px", minHeight: 36, fontSize: 13, maxWidth: "100%" };
const note = { fontSize: 12, color: TX2, lineHeight: 1.5 };

/** Chama a função; erro vira Error com a mensagem que ela mandou. */
export async function callBankImport(invoke, body) {
  const { data, error } = await invoke("bank-import", { body });
  if (!error) return data;
  const detail = await error.context?.json?.().catch(() => null);
  throw new Error(detail?.error || "Não deu para falar com a importação. Tente de novo.");
}

const initial = i => ({ action: i.ready ? "import" : "later", ...i.suggestion, linkTo: i.candidates[0]?.id ?? "", reversalOf: "" });
const complete = d => d.cat && d.form && (d.cat !== "Investimento" || d.invTipo);
const sends = d => d.action === "ignore" || d.action === "link" || (d.action === "import" && complete(d));

export default function BankImport({ invoke, categories, accounts, onBefore, onDone, onClose }) {
  const [data, setData] = useState(null);
  const [choices, setChoices] = useState({});
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");

  const load = async () => {
    setBusy(true); setError("");
    try {
      await onBefore?.(); // o que ainda não subiu precisa estar na nuvem para a prévia enxergar
      const out = await callBankImport(invoke, { action: "preview" });
      setData(out);
      setChoices(Object.fromEntries((out.preview?.items ?? []).map(i => [i.key, initial(i)])));
    } catch (e) { setError(e.message); }
    setBusy(false);
  };
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps -- uma leitura ao abrir

  const items = data?.preview?.items ?? [];
  const chosen = items.filter(i => sends(choices[i.key]));
  const toImport = chosen.filter(i => choices[i.key].action === "import");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  // A mesma conta de saldo do app, só sobre o que vai entrar (a conta é aditiva).
  const delta = FinancialEngine.CashFlowAnalyzer.totals(toImport.filter(i => i.date <= today).map(i => ({ type: i.type, val: i.val, cat: choices[i.key].cat, invTipo: choices[i.key].invTipo }))).balance;
  // Quase tudo começa em "Decidir depois"; esta linha mostra o tamanho da carga inteira.
  const estimate = FinancialEngine.CashFlowAnalyzer.totals(items.filter(i => i.group !== "duplicata" && i.date <= today).map(i => ({ type: i.type, val: i.val, cat: choices[i.key].cat, invTipo: choices[i.key].invTipo }))).balance;
  const set = (key, patch) => setChoices(c => ({ ...c, [key]: { ...c[key], ...patch } }));

  const confirm = async () => {
    setBusy(true); setError(""); setResult("");
    try {
      await onBefore?.();
      // Tudo o que fica sem resolver é registrado, senão o agendamento poderia gravar depois.
      const held = items.filter(i => !sends(choices[i.key])).map(i => [i.key, { action: "hold" }]);
      const decisions = Object.fromEntries([...held, ...chosen.map(i => [i.key, { ...choices[i.key], seen: { date: i.date, val: i.val, type: i.type, candidates: i.candidates.map(c => c.id) } }])]);
      const out = await callBankImport(invoke, { action: "confirm", decisions });
      await onDone?.();
      await load();
      setResult(`${out.imported} importados, ${out.linked} ligados, ${out.ignored} ignorados.${out.refused?.length ? ` ${out.refused.length} não gravados: ${out.refused[0].why}` : ""}`);
    } catch (e) { setError(e.message); setBusy(false); }
  };

  const itemRow = i => {
    const d = choices[i.key];
    const label = `${i.desc}, ${formatBR(i.date)}, ${fmt(i.val)}`;
    // Mesmo texto do banco ainda sem categoria: oferece repetir a escolha.
    // Possível duplicata nunca é resolvida em lote.
    const twins = d.action === "import" && d.cat && i.group !== "duplicata"
      ? items.filter(o => o.key !== i.key && o.group === i.group && o.bankDesc === i.bankDesc && o.type === i.type && !choices[o.key].cat) : [];
    return (
      <li key={i.key} style={{ border: `1px solid ${BD}`, borderRadius: R_CARD, padding: 12, display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, color: TX, fontWeight: 600, overflowWrap: "anywhere" }}>{i.desc}</div>
            <div style={{ fontSize: 12, color: TX3 }}>{formatBR(i.date)}</div>
          </div>
          <div className="num" style={{ fontSize: 13, fontWeight: 700, color: i.type === "Entrada" ? SUCCESS : TX, whiteSpace: "nowrap" }}>{i.type === "Entrada" ? "+" : "-"}{fmt(i.val)}</div>
        </div>
        {i.reasons.map(r => <div key={r} style={{ ...note, color: WARNING }}>{r}</div>)}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          <select aria-label={`O que fazer: ${label}`} style={select} value={d.action} onChange={e => set(i.key, { action: e.target.value })}>
            <option value="later">Decidir depois</option>
            <option value="import">Importar</option>
            {i.candidates.length > 0 && <option value="link">É o mesmo que já lancei</option>}
            <option value="ignore">Não importar</option>
          </select>
          {d.action === "link" && (
            <select aria-label={`Qual lançamento: ${label}`} style={select} value={d.linkTo} onChange={e => set(i.key, { linkTo: e.target.value })}>
              {i.candidates.map(c => <option key={c.id} value={c.id}>{`${c.desc} · ${formatBR(c.date)}`}</option>)}
            </select>
          )}
          {d.action === "import" && <>
            <select aria-label={`Categoria: ${label}`} style={select} value={d.cat ?? ""} onChange={e => set(i.key, { cat: e.target.value || null })}>
              <option value="">Categoria…</option>
              {categories.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
            {d.cat === "Investimento" && (
              <select aria-label={`Tipo de investimento: ${label}`} style={select} value={d.invTipo ?? ""} onChange={e => set(i.key, { invTipo: e.target.value || null })}>
                <option value="">Tipo…</option>
                {INV_TIPOS.filter(t => (t === "Aporte") === (i.type === "Saída")).map(t => <option key={t} value={t}>{t}</option>)}
              </select>
            )}
            <select aria-label={`Forma de pagamento: ${label}`} style={select} value={d.form ?? ""} onChange={e => set(i.key, { form: e.target.value || null })}>
              <option value="">Forma…</option>
              {FORMS.map(f => <option key={f} value={f}>{FORM_LABEL[f]}</option>)}
            </select>
            {i.group === "estorno" && i.reversalOf.length > 0 && (
              <select aria-label={`Compra devolvida: ${label}`} style={select} value={d.reversalOf} onChange={e => set(i.key, { reversalOf: e.target.value })}>
                <option value="">Sem vínculo</option>
                {i.reversalOf.map(c => <option key={c.id} value={c.id}>{`Devolve: ${c.desc} · ${formatBR(c.date)}`}</option>)}
              </select>
            )}
          </>}
        </div>
        {d.action === "import" && !complete(d) && <div style={note}>Falta escolher {!d.cat ? "a categoria" : !d.form ? "a forma de pagamento" : "o tipo"}; assim ele não entra.</div>}
        {twins.length > 0 && <button type="button" onClick={() => setChoices(c => ({ ...c, ...Object.fromEntries(twins.map(o => [o.key, { ...c[o.key], action: c[i.key].action, cat: c[i.key].cat, form: c[o.key].form ?? c[i.key].form }])) }))} style={{ ...select, cursor: "pointer", alignSelf: "flex-start" }}>{twins.length === 1 ? "Repetir no outro igual" : `Repetir nos ${twins.length} iguais`}</button>}
      </li>
    );
  };

  const account = accounts.find(a => a.id === data?.appAccount)?.name;
  const connection = data?.connection;
  return (
    <Modal onClose={onClose} maxWidth={560} padding={22} label="Extrato do Itaú">
      <h2 style={{ fontSize: 16, color: TX, margin: "0 0 6px" }}>Extrato do Itaú</h2>
      <p style={{ ...note, margin: "0 0 12px" }}>Somente leitura, desde 01/11/2026. O banco chega à Pluggy cerca de uma vez por dia.</p>
      <div aria-live="polite">
        {busy && <p style={note}>Lendo o extrato…</p>}
        {error && <p role="alert" style={{ ...note, color: ERROR }}>{error}</p>}
        {result && <p style={{ ...note, color: TX }}>{result}</p>}
        {connection?.message && <p role={connection.renew ? "alert" : undefined} style={{ ...note, color: connection.renew ? ERROR : WARNING }}>{connection.message}</p>}
      </div>
      {data?.available === false && <p style={note}>A importação ainda não foi configurada.</p>}
      {data?.preview && <>
        <p style={note}>Conta final {data.account}, para a {account ?? "conta principal"} do app. Pendentes (ficam de fora): {data.preview.pending}. Já resolvidos: {data.preview.already}{data.preview.skipped ? `, ${data.preview.skipped} ilegíveis` : ""}.</p>
        {GROUPS.map(([group, title]) => {
          const list = items.filter(i => i.group === group);
          return list.length > 0 && (
            <details key={group} open style={{ marginBottom: 12 }}>
              <summary style={{ cursor: "pointer", color: TX, fontSize: 13, fontWeight: 700, minHeight: 36 }}>{title} ({list.length})</summary>
              <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>{list.map(itemRow)}</ul>
            </details>
          );
        })}
        {!items.length && <p style={note}>Nada novo no extrato.</p>}
        <div style={{ position: "sticky", bottom: 0, background: CARD, borderTop: `1px solid ${BD}`, padding: "10px 0" }}>
          <p style={{ ...note, color: TX, margin: "0 0 8px" }}>Saldo no app: <span className="num">{fmt(data.balance.before)}</span> → <strong className="num">{fmt(roundMoney(data.balance.before + delta))}</strong> ({toImport.length} a importar)</p>
          <p style={{ ...note, margin: "0 0 8px" }}>Estimativa importando tudo que não é possível duplicata: <span className="num">{fmt(roundMoney(data.balance.before + estimate))}</span></p>
          {!data.enabled && <p style={{ ...note, margin: "0 0 8px" }}>Gravação desativada: por enquanto é só a prévia.</p>}
          <Btn onClick={confirm} disabled={busy || !data.enabled || !items.length} style={{ width: "100%" }}>Importar {toImport.length} lançamentos</Btn>
        </div>
      </>}
      <BtnGhost onClick={onClose} style={{ width: "100%", marginTop: 10 }}>Fechar</BtnGhost>
    </Modal>
  );
}
