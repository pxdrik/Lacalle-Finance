// Aba "Impostos" do Planejamento: estimativa do imposto embutido nos gastos
// (lib/impostos.js). Recalcula a cada abertura, a partir dos lançamentos.
import { useState } from "react";
import { Card } from "./ui";
import { TX, TX2, TX3, CARD, BD, R_CARD, NUM_FONT, accentText } from "../lib/theme";
import { fmt } from "../lib/financialEngine";
import { impostosPorMes } from "../lib/impostos";
import { MonthBarChart } from "./charts";

const pct = (parte, todo) => (todo > 0 ? Math.round((parte / todo) * 100) : 0);

export default function TaxesView({ transactions, todayISO, accent }) {
  const dados = impostosPorMes(transactions, todayISO);
  const [escolhido, setEscolhido] = useState(null);
  const cor = accentText(accent);

  if (dados.meses.length === 0) {
    return <div style={{ textAlign: "center", color: TX3, padding: 40, fontSize: 13, background: CARD, border: `1px solid ${BD}`, borderRadius: R_CARD }}>Ainda não há gastos para estimar.</div>;
  }
  const mes = dados.meses.find(m => m.month === escolhido) || [...dados.meses].reverse().find(m => m.gasto > 0);
  const maior = dados.porCategoria[0]?.value || 1;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <Card style={{ padding: 20, boxShadow: "none" }}>
        <h2 style={{ margin: 0, fontSize: 14, fontWeight: 600, color: TX }}>Imposto estimado nos gastos</h2>
        <div style={{ fontSize: 30, fontWeight: 700, color: TX, fontFamily: NUM_FONT, marginTop: 6 }}>{fmt(dados.total)}</div>
        <div style={{ fontSize: 12, color: TX3, marginBottom: 14 }}>
          de {fmt(dados.gasto)} gastos ({pct(dados.total, dados.gasto)}%), de {dados.meses[0].month} a {dados.meses.at(-1).month}
        </div>
        <MonthBarChart data={dados.meses} color={cor} selected={mes.month} onSelect={setEscolhido} caption="Imposto estimado por mês" />
        <div role="status" style={{ fontSize: 12, color: TX2, marginTop: 8 }}>
          {mes.month}: <b style={{ color: TX, fontFamily: NUM_FONT }}>{fmt(mes.value)}</b> de imposto em {fmt(mes.gasto)} gastos. Toque numa barra para ver outro mês.
        </div>
      </Card>

      <Card style={{ padding: 20, boxShadow: "none" }}>
        <h2 style={{ margin: "0 0 12px", fontSize: 14, fontWeight: 600, color: TX }}>Onde foi</h2>
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 10 }}>
          {dados.porCategoria.map(c => (
            <li key={c.name}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 13, color: TX }}>
                <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{c.name}</span>
                <span style={{ fontFamily: NUM_FONT, whiteSpace: "nowrap" }}>{fmt(c.value)}</span>
              </div>
              <div aria-hidden="true" style={{ height: 6, borderRadius: 3, marginTop: 4, width: `${(c.value / maior) * 100}%`, minWidth: 4, background: cor }} />
            </li>
          ))}
        </ul>
      </Card>

      <p style={{ margin: 0, fontSize: 12, color: TX3, lineHeight: 1.6 }}>
        É estimativa: percentuais aproximados do IBPT, de levantamentos antigos. Ficaram sem estimativa {fmt(dados.semEstimativa)} (transporte, serviços, doações e outros).
        Imposto do investimento e desconto no salário não entram, porque saem antes de chegar aqui. O valor exato está no "tributos aproximados" de cada cupom fiscal.
      </p>
    </div>
  );
}
