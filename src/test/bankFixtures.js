// Dados fictícios da importação: nomes, valores e documentos inventados.
export const OWN_DOC = "111.444.777-35";
export const account = { id: "acc-1", type: "BANK", subtype: "CHECKING_ACCOUNT", currencyCode: "BRL", number: "0001/00000-9", name: "Conta corrente", marketingName: "Itaú", taxNumber: OWN_DOC, bankData: { transferNumber: "341/0001/00000-9" } };
export const item = { status: "UPDATED", executionStatus: "SUCCESS", consentExpiresAt: "2027-12-01T00:00:00.000Z", lastUpdatedAt: "2026-12-27T09:00:00.000Z", connector: { name: "MeuPluggy", type: "PERSONAL_BANK" } };

export const bankTx = (id, date, amount, descriptionRaw, extra = {}) => ({
  id, providerId: `itau-${id}`, date: date.length === 10 ? `${date}T00:00:00.000Z` : date, amount, descriptionRaw,
  type: amount < 0 ? "DEBIT" : "CREDIT", status: "POSTED", currencyCode: "BRL", operationType: "PIX", ...extra,
});

export const batch = () => [
  bankTx("t1", "2026-11-03", -18.5, "PIX QRS PADARIA EXEMPLO"),
  bankTx("t2", "2026-11-03", -18.5, "PIX QRS PADARIA EXEMPLO"),
  bankTx("t3", "2026-11-05", -120, "PIX QRS MERCADO EXEMPLO"),
  bankTx("t4", "2026-11-08", -200, "PIX TRANSF PESSOA TITULAR", { paymentData: { receiver: { documentNumber: { type: "CPF", value: OWN_DOC } } } }),
  bankTx("t5", "2026-11-10", -500, "APLICACAO CDB EXEMPLO", { operationType: "OUTROS" }),
  bankTx("t6", "2026-11-12", 500, "RESGATE CDB EXEMPLO", { operationType: "RESGATE_APLIC_FINANCEIRA" }),
  bankTx("t7", "2026-11-15", 120, "ESTORNO MERCADO EXEMPLO"),
  bankTx("t8", "2026-11-20", -950, "PAGAMENTO FATURA ITAUCARD", { operationType: "BOLETO" }),
  bankTx("t9", "2026-11-21", -35, "PIX QRS FARMACIA EXEMPLO", { status: "PENDING" }),
];

export const appDoc = () => ({
  tx: [
    { id: 1, date: "2026-11-01", type: "Entrada", cat: "Salario / Entradas", desc: "Salário", val: 3000, form: "pix", fixed: "Fixa", updatedAt: 1 },
    { id: 2, date: "2026-11-04", type: "Saída", cat: "Alimentação", desc: "Compras da semana", val: 120, form: "pix", fixed: "Variavel", updatedAt: 1 },
  ],
});

/** Banco falso com a mesma trava do de verdade: só grava na versão lida, chave repetida recusa tudo. */
export function fakeStore(doc = appDoc()) {
  const s = {
    doc, version: 1, rows: [],
    read: async () => ({ doc: structuredClone(s.doc), version: s.version }),
    ledger: async () => structuredClone(s.rows),
    apply: async (version, next, rows) => {
      const keys = new Set(rows.map(r => r.bank_key));
      if (version !== s.version || s.rows.some(x => x.decision !== "held" && keys.has(x.bank_key))) return false;
      s.rows = s.rows.filter(x => !keys.has(x.bank_key));
      s.doc = structuredClone(next); s.rows.push(...structuredClone(rows)); s.version++;
      return true;
    },
  };
  return s;
}

export const fakePluggy = (transactions = batch(), itemData = item) => {
  const calls = [];
  return {
    calls,
    item: async () => { calls.push("item"); return itemData; },
    accounts: async () => { calls.push("accounts"); return [account]; },
    transactions: async () => { calls.push("transactions"); return structuredClone(transactions); },
  };
};
