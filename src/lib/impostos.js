// impostos.js: quanto de imposto vai embutido no que se gasta. É ESTIMATIVA.
//
// O valor exato só está no "valor aproximado dos tributos" de cada cupom fiscal
// (Lei 12.741/2012), e o app não tem os cupons. Os percentuais vêm de
// levantamentos antigos do IBPT publicados na imprensa. O que não tem número
// confiável fica de fora e aparece na tela como "sem estimativa", em vez de
// ganhar um chute.
import { isDespesa, monthAt, monthIndex, monthKey } from "./financialEngine.js";

const semAcento = s => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// Pela descrição; vale a primeira que bater. null = sem estimativa.
const REGRAS = [
  [/\bimposto|\biof\b|\bdarf\b|\bipva\b|\biptu\b/, 1],
  [/cancelamento|\bmulta\b|passaporte|ajuda|balanco|ajuste/, null], // multa, consulado, doação, acerto
  [/\bcorte\b|\bcortar\b/, null], // serviço de cabelo
  [/cigarro/, 0.8332],
  [/perfume/, 0.6913],
  [/chop|cerveja|champanhe|\bbeats\b/, 0.55],
  [/\bcoca\b|refri|monster/, 0.46],
  [/shampoo|condicionador/, 0.442],
  [/chocolate|brownie/, 0.386],
  [/sabonete/, 0.3709],
  [/chuteira|sapato/, 0.3617],
  [/remedio|farmacia|bombinha|vacina|cinegripe/, 0.3387],
  [/smart ?fit/, 0.2686],
  [/cinema/, 0.2085],
  [/\bhq\b|quadrinho|\blivro/, 0.1552],
  [/\bcafe\b/, 0.1998],
];

// Sem palavra conhecida, pela categoria. Transporte, Outros, Rembolsos e
// categorias criadas pela pessoa não têm padrão.
export const PADRAO_POR_CATEGORIA = {
  "Alimentação": 0.3231,
  "Lazer": 0.271,
  "Assinaturas": 0.2686,
  "Roupas": 0.3467,
  "Desejos": 0.35,
  "Presentes": 0.35,
  "Tecnologia": 0.35,
  "Saude / Cuidados Pessoais": 0.3387,
};

/** Fração do preço que é imposto (0 a 1), ou null quando não há estimativa. */
export function aliquotaDe(tx) {
  const desc = semAcento(tx.desc);
  const regra = REGRAS.find(([re]) => re.test(desc));
  return regra ? regra[1] : PADRAO_POR_CATEGORIA[tx.cat] ?? null;
}

const centavos = v => Math.round(v * 100) / 100;

/** Os últimos `n` meses até o de `todayISO`, a partir do primeiro com gasto. */
export function impostosPorMes(transactions, todayISO, n = 12) {
  const fim = monthIndex(monthKey(todayISO));
  const meses = Array.from({ length: n }, (_, i) => ({ month: monthAt(fim - n + 1 + i), value: 0, gasto: 0, semEstimativa: 0, categorias: {} }));
  for (const t of transactions) {
    if (!isDespesa(t) || t.date > todayISO) continue;
    const m = meses[monthIndex(monthKey(t.date)) - (fim - n + 1)];
    if (!m) continue;
    const aliquota = aliquotaDe(t);
    m.gasto += t.val;
    if (aliquota === null) { m.semEstimativa += t.val; continue; }
    m.value += t.val * aliquota;
    m.categorias[t.cat] = (m.categorias[t.cat] || 0) + t.val * aliquota;
  }
  const primeiro = meses.findIndex(m => m.gasto > 0);
  const usados = primeiro < 0 ? [] : meses.slice(primeiro);
  const soma = campo => centavos(usados.reduce((s, m) => s + m[campo], 0));
  const porCategoria = {};
  for (const m of usados) for (const [cat, v] of Object.entries(m.categorias)) porCategoria[cat] = (porCategoria[cat] || 0) + v;
  return {
    meses: usados.map(m => ({ month: m.month, value: centavos(m.value), gasto: centavos(m.gasto) })),
    total: soma("value"),
    gasto: soma("gasto"),
    semEstimativa: soma("semEstimativa"),
    porCategoria: Object.entries(porCategoria).map(([name, value]) => ({ name, value: centavos(value) })).sort((a, b) => b.value - a.value),
  };
}
