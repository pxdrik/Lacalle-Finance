import test from "node:test";
import assert from "node:assert/strict";
import { aliquotaDe, impostosPorMes } from "./impostos.js";

let id = 0;
const tx = (date, val, cat, desc, over = {}) => ({ id: ++id, date, val, cat, desc, type: "Saída", invTipo: null, ...over });

test("a descrição vale antes da categoria", () => {
  assert.equal(aliquotaDe(tx("2026-01-01", 1, "Desejos", "Perfume")), 0.6913);
  assert.equal(aliquotaDe(tx("2026-01-01", 1, "Desejos", "Mesa")), 0.35);
});

test("sem número confiável não há chute", () => {
  for (const [cat, desc] of [["Transporte", "Bilhete único"], ["Outros", "Passaporte"], ["Saude / Cuidados Pessoais", "Corte de cabelo"], ["Assinaturas", "Cancelamento academia"], ["Alimentação", "Chocolate pra ajudar na rua"]]) {
    assert.equal(aliquotaDe(tx("2026-01-01", 1, cat, desc)), null, desc);
  }
});

test("imposto pago direto conta inteiro", () => {
  assert.equal(aliquotaDe(tx("2026-01-01", 1, "Outros", "Saida Imposto de Renda")), 1);
});

test("soma por mês; investimento, entrada e data futura ficam de fora", () => {
  const r = impostosPorMes([
    tx("2026-09-10", 100, "Desejos", "Mesa"),
    tx("2026-10-02", 200, "Roupas", "Calça"),
    tx("2026-10-03", 50, "Transporte", "Metrô"),
    tx("2026-10-04", 900, "Investimento", "CDB", { invTipo: "Aporte" }),
    tx("2026-10-05", 900, "Salario / Entradas", "Salário", { type: "Entrada" }),
    tx("2026-10-20", 999, "Desejos", "Futuro"),
  ], "2026-10-15");
  assert.deepEqual(r.meses, [{ month: "set/26", value: 35, gasto: 100 }, { month: "out/26", value: 69.34, gasto: 250 }]);
  assert.equal(r.total, 104.34);
  assert.equal(r.gasto, 350);
  assert.equal(r.semEstimativa, 50);
  assert.deepEqual(r.porCategoria, [{ name: "Roupas", value: 69.34 }, { name: "Desejos", value: 35 }]);
});

test("sem gasto nenhum, nada para mostrar", () => {
  assert.deepEqual(impostosPorMes([], "2026-10-15").meses, []);
});
