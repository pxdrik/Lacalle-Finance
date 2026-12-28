// A tela do extrato com a função de verdade por trás (runBankImport), banco e
// Pluggy falsos e dados fictícios.
import { test, expect, afterEach } from "vitest";
import { page } from "vitest/browser";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import "@fontsource-variable/ibm-plex-sans";
import BankImport from "./components/BankImport.jsx";
import { runBankImport } from "./lib/bankImport.js";
import { CATS } from "./lib/validation.js";
import { BG, TX } from "./lib/theme.js";
import { setViewport, overflowX } from "./test/geometry.js";
import { axeViolations } from "./test/axe.js";
import { fakeStore, fakePluggy, batch, bankTx } from "./test/bankFixtures.js";

afterEach(cleanup);

async function open(enabled, store = fakeStore(), transactions = batch()) {
  const invoke = async (_name, { body }) => ({ data: await runBankImport({ ...body, config: { itemId: "i", enabled }, pluggy: fakePluggy(transactions), store, now: Date.parse("2026-12-27T12:00:00Z") }), error: null });
  document.body.style.background = BG;
  document.body.style.color = TX;
  document.body.style.fontFamily = "'IBM Plex Sans Variable', sans-serif";
  render(<main><h1 style={{ fontSize: 14 }}>Dados fictícios</h1><BankImport invoke={invoke} categories={CATS} accounts={[{ id: "principal", name: "Conta principal" }]} onClose={() => {}} /></main>);
  await screen.findByText(/Possíveis duplicatas/);
  return store;
}
const dialog = () => screen.getByRole("dialog", { name: "Extrato do Itaú" });

test("desativada: mostra a prévia e o saldo, sem botão que grave", async () => {
  await setViewport(375, 800);
  const store = await open(false);
  for (const title of ["Novos lançamentos (2)", "Possíveis duplicatas (2)", "Transferências (1)", "Investimentos (2)", "Estornos (1)"]) expect(screen.getByText(title)).toBeTruthy();
  expect(screen.getByRole("button", { name: /Importar 2 lançamentos/ }).disabled).toBe(true);
  expect(dialog().textContent).toMatch(/2\.880,00 → R\$\s3\.180,00/);
  expect(overflowX(dialog())).toBeLessThanOrEqual(0);
  expect(await axeViolations()).toEqual([]);
  await setViewport(390, 2600);
  await page.screenshot({ element: dialog(), path: "__screenshots__/previa-extrato-ficticio.png" });
  expect(store.version).toBe(1);
});

test("ligada: grava só o escolhido e o que tem dúvida continua na lista", async () => {
  await setViewport(1280, 900);
  const store = await open(true);
  fireEvent.click(screen.getByRole("button", { name: /Importar 2 lançamentos/ }));
  await waitFor(() => expect(screen.getByText(/2 importados/)).toBeTruthy());
  expect(store.doc.tx.filter(t => t.source === "itau").map(t => t.val)).toEqual([200, 500]);
  expect(screen.getByText("Novos lançamentos (2)")).toBeTruthy();
  // O que ficou sem resolver fica registrado, para o agendamento não gravar.
  expect(store.rows.filter(r => r.decision === "held").length).toBe(6);
});

test("repetir a categoria não alcança possível duplicata", async () => {
  await setViewport(1280, 900);
  const store = fakeStore();
  store.doc.tx.push({ id: 3, date: "2026-11-28", type: "Saída", cat: "Alimentação", desc: "Pão", val: 18.5, form: "pix" });
  await open(false, store, [...batch(), bankTx("t10", "2026-11-28", -18.5, "PIX QRS PADARIA EXEMPLO")]);
  const actions = screen.getAllByLabelText(/^O que fazer: PIX QRS PADARIA/);
  expect(actions.length).toBe(3);
  fireEvent.change(actions[0], { target: { value: "import" } });
  fireEvent.change(screen.getAllByLabelText(/^Categoria: PIX QRS PADARIA/)[0], { target: { value: "Alimentação" } });
  fireEvent.click(screen.getByRole("button", { name: "Repetir no outro igual" }));
  expect(screen.getAllByLabelText(/^Categoria: PIX QRS PADARIA/).length).toBe(2);
  expect(screen.getAllByLabelText(/^O que fazer: PIX QRS PADARIA/).map(s => s.value)).toEqual(["import", "import", "later"]);
});
