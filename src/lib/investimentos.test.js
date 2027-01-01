// O que o app chama de "investido", e o que os gráficos chamam de "gasto".
import test from "node:test";
import assert from "node:assert/strict";
import { FinancialEngine } from "./financialEngine.js";

const { CashFlowAnalyzer: flow } = FinancialEngine;
let id = 0;
const inv = (date, invTipo, val) => ({ id: ++id, date, val, invTipo, cat: "Investimento", type: invTipo === "Aporte" ? "Saída" : "Entrada" });
const tx = (date, type, val) => ({ id: ++id, date, type, val, invTipo: null, cat: "Outros" });

test("resgate sai do investido na hora, não só no próximo aporte", () => {
  const list = [inv("2026-03-01", "Aporte", 1000), inv("2026-04-01", "Resgate", 400)];
  assert.equal(flow.investmentNet(list), 600);
});

test("rendimento soma no investido e não mexe no saldo", () => {
  const list = [tx("2026-03-01", "Entrada", 1500), inv("2026-03-02", "Aporte", 1000), inv("2026-12-30", "Rendimento", 80)];
  assert.equal(flow.investmentNet(list), 1080);
  assert.equal(flow.totals(list).balance, 500);
  assert.equal(flow.netContributed(list), 1000);
});

test("resgatar e reaplicar no mesmo dia não depende da ordem da lista", () => {
  const antes = inv("2026-08-01", "Aporte", 300);
  const sai = inv("2026-09-11", "Resgate", 700), volta = inv("2026-09-11", "Aporte", 650);
  assert.equal(flow.investmentNet([antes, sai, volta]), 250);
  assert.equal(flow.investmentNet([antes, volta, sai]), 250);
});

test("resgate de dinheiro aplicado antes do primeiro lançamento para em zero", () => {
  const list = [inv("2026-03-01", "Resgate", 900), inv("2026-04-01", "Aporte", 200)];
  assert.equal(flow.investmentNet(list), 200);
});

test("aporte e resgate não viram gasto nem receita no resumo do mês", () => {
  const list = [tx("2026-09-05", "Entrada", 1000), tx("2026-09-06", "Saída", 300), inv("2026-09-07", "Aporte", 500), inv("2026-09-08", "Resgate", 100)];
  const [set] = flow.monthlySummary(list);
  assert.deepEqual([set.in, set.out, set.balance], [1000, 300, 700]);
});
