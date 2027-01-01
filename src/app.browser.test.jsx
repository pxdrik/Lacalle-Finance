// O app inteiro num Chromium de verdade, com a conta e o armazenamento
// falsos: prova pela tela o ciclo de salvamento (lib/syncEngine.js) que os
// testes de lógica provam por função.
import { StrictMode } from "react";
import { describe, test, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, within, cleanup } from "@testing-library/react";
import { createFakeStorage } from "./test/fakeStorage.js";
import { setViewport, DESKTOP_WIDTH, PHONE_WIDTHS, overflowX, hitTargetsAcross } from "./test/geometry.js";
import { contrastRatio } from "./lib/theme.js";
import { axeViolations } from "./test/axe.js";
import { createTransaction, summary } from "./lib/financeApi.js";
import { fmt } from "./lib/financialEngine.js";

const h = vi.hoisted(() => ({ storage: null, invoke: null, signIn: null }));

vi.mock("./lib/supabaseClient", () => ({
  openedFromRecoveryLink: false,
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: "u1", email: "pedro@exemplo.com", user_metadata: { name: "Pedro" } } } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      updateUser: async () => ({ data: {}, error: null }),
      signOut: async () => ({ error: null }),
      signInWithPassword: (...a) => h.signIn(...a),
    },
    functions: { invoke: (...a) => (h.invoke ? h.invoke(...a) : Promise.resolve({ data: null, error: null })) },
  },
}));
vi.mock("./lib/storage", () => ({ storage: new Proxy({}, { get: (_t, k) => h.storage[k].bind(h.storage) }) }));

const { default: Root } = await import("./LacalleFinance.jsx");
const { default: AuthScreen } = await import("./components/AuthScreen.jsx");

const tx = (id, desc, val = 10) => ({ id, date: "2026-10-01", type: "Saída", fixed: "Variavel", cat: "Outros", desc, val, form: "pix", invTipo: null });
const SAVE_WAIT = { timeout: 4000 };

async function openApp() {
  render(<StrictMode><Root /></StrictMode>);
  await screen.findByRole("navigation", { name: "Seções" }, { timeout: 8000 });
}
// botão de um destino na barra lateral (computador)
const navBtn = name => within(screen.getByRole("navigation", { name: "Seções" })).getByRole("button", { name: new RegExp(name) });

// O formulário abre numa folha pelo botão "Novo lançamento" (em Transações, o discreto).
async function openNewTxSheet() {
  fireEvent.click(navBtn("Transações"));
  const main = within(document.querySelector(".main-content"));
  fireEvent.click(await main.findByRole("button", { name: "Novo lançamento" }));
  return within(await screen.findByRole("dialog", { name: "Novo lançamento" }));
}
async function addTransaction(desc, value) {
  const sheet = await openNewTxSheet();
  fireEvent.change(sheet.getByLabelText("Descrição"), { target: { value: desc } });
  fireEvent.change(sheet.getByLabelText("Valor"), { target: { value } });
  fireEvent.click(sheet.getByRole("button", { name: /Adicionar Saída/ }));
}

describe("ciclo de salvamento pela tela", () => {
  // Fluxos medidos no computador: no celular as abas viram a barra de baixo.
  beforeEach(async () => { h.storage = createFakeStorage(); await setViewport(DESKTOP_WIDTH, 900); });

  test("um lançamento novo chega na nuvem", async () => {
    await openApp();
    await addTransaction("Mercado", "45,00");
    await waitFor(() => expect(h.storage.peek()?.tx?.map(t => t.desc)).toEqual(["Mercado"]), SAVE_WAIT);
    expect(h.storage.peek().tx[0].val).toBe(45);
  });

  test("desfazer é gravado na nuvem, não só na tela", async () => {
    await openApp();
    await addTransaction("Lançado sem querer", "10,00");
    await waitFor(() => expect(h.storage.peek()?.tx?.length).toBe(1), SAVE_WAIT);
    fireEvent.click(screen.getByTitle(/Desfazer/));
    await waitFor(() => expect(h.storage.peek().tx.length).toBe(0), SAVE_WAIT);
  });

  test("outro aparelho gravou no meio: os dois lançamentos ficam, sem pedir para recarregar", async () => {
    h.storage = createFakeStorage({ tx: [tx(1, "Antigo")] });
    await openApp();
    h.storage.writeFromElsewhere(d => { d.tx.push(tx(999, "Do celular")); });
    await addTransaction("Do computador", "20,00");
    await waitFor(() => expect(h.storage.peek().tx.map(t => t.desc).sort()).toEqual(["Antigo", "Do celular", "Do computador"]), SAVE_WAIT);
    expect(screen.queryByText(/Dados desatualizados/)).toBeNull();
    await screen.findByText("Do celular", {}, SAVE_WAIT); // a tela adotou o que veio do outro aparelho
  });

  test("falha ao carregar mostra o erro e tentar de novo, não uma conta vazia", async () => {
    h.storage = createFakeStorage({ tx: [tx(1, "Guardado na nuvem")] });
    h.storage.failGet = true;
    render(<StrictMode><Root /></StrictMode>);
    await screen.findByText("Não consegui carregar seus dados.", {}, { timeout: 8000 });
    expect(screen.queryByRole("navigation", { name: "Seções" })).toBeNull();
    expect(h.storage.sets).toBe(0);
    h.storage.failGet = false;
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await screen.findByRole("navigation", { name: "Seções" }, { timeout: 8000 });
    fireEvent.click(navBtn("Transações"));
    await screen.findByText("Guardado na nuvem");
  });

  test("um lançamento estragado na nuvem não derruba o app, e não é apagado", async () => {
    h.storage = createFakeStorage({ tx: [tx(1, "Bom"), { ...tx(2, "Estragado"), date: null, val: "abc" }] });
    await openApp();
    fireEvent.click(navBtn("Transações"));
    await screen.findByText("Bom");
    expect(screen.queryByText("Estragado")).toBeNull();
    await addTransaction("Depois", "5,00");
    await waitFor(() => expect(h.storage.peek()?.tx?.map(t => t.desc).sort()).toEqual(["Bom", "Depois"]), SAVE_WAIT);
    expect(h.storage.peek().quarantine.map(q => q.record.id)).toEqual([2]);
  });
});

describe("contas bancárias", () => {
  const accounts = [{ id: "principal", name: "Itaú" }, { id: "mp", name: "Mercado Pago" }];
  beforeEach(async () => { h.storage = createFakeStorage({ tx: [tx(1, "Do Itaú")], accounts }); await setViewport(DESKTOP_WIDTH, 900); });

  test("trocar de conta mostra só os lançamentos dela; o novo vai para a conta aberta e desfazer não mexe na outra", async () => {
    await openApp();
    fireEvent.click(navBtn("Transações"));
    await screen.findByText("Do Itaú");
    fireEvent.change(screen.getByRole("combobox", { name: "Conta bancária" }), { target: { value: "mp" } });
    await waitFor(() => expect(screen.queryByText("Do Itaú")).toBeNull());
    await addTransaction("Do Mercado Pago", "30,00");
    await waitFor(() => expect(h.storage.peek().tx.map(t => [t.desc, t.account ?? "principal"]).sort()).toEqual([["Do Itaú", "principal"], ["Do Mercado Pago", "mp"]]), SAVE_WAIT);
    fireEvent.change(screen.getByRole("combobox", { name: "Conta bancária" }), { target: { value: "principal" } });
    await screen.findByText("Do Itaú");
    expect(screen.queryByText("Do Mercado Pago")).toBeNull();
    fireEvent.click(screen.getByTitle(/Desfazer/));
    await waitFor(() => expect(h.storage.peek().tx.map(t => t.desc)).toEqual(["Do Itaú"]), SAVE_WAIT);
  });

  test("com uma conta só, o botão Novo banco do topo cria a segunda e já abre nela", async () => {
    h.storage = createFakeStorage({ tx: [tx(1, "Do Itaú")] });
    await openApp();
    expect(screen.queryByRole("combobox", { name: "Conta bancária" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Novo banco" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Novo banco" }));
    // banco da lista: um toque escolhe, sem campo de nome
    expect(dialog.queryByLabelText("Nome do banco")).toBeNull();
    fireEvent.click(dialog.getByRole("button", { name: "Mercado Pago" }));
    fireEvent.click(dialog.getByRole("button", { name: "Adicionar banco" }));
    const select = await screen.findByRole("combobox", { name: "Conta bancária" });
    expect(select.selectedOptions[0].textContent).toBe("Mercado Pago");
    await screen.findByText("Mercado Pago está pronta");
    // banco fora da lista: "Outro" abre o campo para digitar
    fireEvent.click(screen.getByRole("button", { name: "Novo banco" }));
    const again = within(await screen.findByRole("dialog", { name: "Novo banco" }));
    expect(again.queryByRole("button", { name: "Mercado Pago" })).toBeNull(); // já existe
    fireEvent.click(again.getByRole("button", { name: "Outro" }));
    fireEvent.change(again.getByLabelText("Nome do banco"), { target: { value: "Sicredi" } });
    fireEvent.click(again.getByRole("button", { name: "Adicionar banco" }));
    await screen.findByText("Sicredi está pronta");
    await waitFor(() => expect(h.storage.peek().accounts?.map(a => a.name)).toEqual(["Conta principal", "Mercado Pago", "Sicredi"]), SAVE_WAIT);
  });

  test("conta nova e vazia mostra a carteira no Início; com lançamento, ela some", async () => {
    await openApp();
    expect(screen.queryByText("Mercado Pago está pronta")).toBeNull();
    fireEvent.change(screen.getByRole("combobox", { name: "Conta bancária" }), { target: { value: "mp" } });
    await screen.findByText("Mercado Pago está pronta");
    await addTransaction("Primeira venda", "19,99");
    fireEvent.click(navBtn("Início"));
    await screen.findByRole("heading", { name: "Início" });
    expect(screen.queryByText("Mercado Pago está pronta")).toBeNull();
  });

  test("celular 320px: o seletor de conta com nome longo cabe no topo", async () => {
    h.storage = createFakeStorage({ tx: [], accounts: [{ id: "principal", name: "Conta corrente Itaú Personnalité" }, ...accounts.slice(1)] });
    await setViewport(320, 800);
    render(<StrictMode><Root /></StrictMode>);
    const select = await screen.findByRole("combobox", { name: "Conta bancária" }, { timeout: 8000 });
    const header = document.querySelector(".app-header");
    expect(overflowX(header)).toBeLessThanOrEqual(0);
    expect(select.getBoundingClientRect().right).toBeLessThanOrEqual(header.querySelector(".hdr-sync").getBoundingClientRect().left);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
  });
});

describe("tela de erro por seção", () => {
  test("uma seção que quebra mostra o aviso e o resto continua; tentar de novo volta a desenhar", async () => {
    const { TabPanel } = await import("./components/ui.jsx");
    vi.spyOn(console, "error").mockImplementation(() => {});
    let broken = true;
    function Fragile() { if (broken) throw new Error("quebrou de propósito"); return <p>Voltou</p>; }
    render(<div><nav>Navegação</nav><TabPanel id="x" idPrefix="t"><Fragile /></TabPanel></div>);
    await screen.findByText("Algo deu errado nesta parte.");
    expect(screen.getByText("Navegação")).toBeTruthy();
    broken = false;
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await screen.findByText("Voltou");
  });
});

describe("excluir em dois toques e desfazer pelo aviso", () => {
  beforeEach(async () => { h.storage = createFakeStorage({ tx: [tx(1, "Mercado")] }); await setViewport(DESKTOP_WIDTH, 900); });

  test("o primeiro toque só arma; sair do botão desarma", async () => {
    await openApp();
    fireEvent.click(navBtn("Transações"));
    const btn = await screen.findByRole("button", { name: "Excluir Mercado" });
    fireEvent.click(btn);
    expect(btn.textContent).toBe("Excluir?");
    fireEvent.blur(btn);
    expect(screen.getByRole("button", { name: "Excluir Mercado" })).toBeTruthy();
    expect(screen.getByText("Mercado")).toBeTruthy();
  });

  test("o segundo toque exclui; Desfazer no aviso devolve e não deixa cópia na lixeira", async () => {
    await openApp();
    fireEvent.click(navBtn("Transações"));
    const btn = await screen.findByRole("button", { name: "Excluir Mercado" });
    fireEvent.click(btn);
    fireEvent.click(btn);
    await waitFor(() => expect(h.storage.peek()?.tx?.length ?? 1).toBe(0), SAVE_WAIT);
    expect(h.storage.peek().trash.length).toBe(1);
    fireEvent.click(await screen.findByRole("button", { name: "Desfazer" }));
    await waitFor(() => expect(h.storage.peek().tx.map(t => t.desc)).toEqual(["Mercado"]), SAVE_WAIT);
    expect(h.storage.peek().trash.length).toBe(0);
  });
});

describe("contraste medido na tela", () => {
  beforeEach(async () => { h.storage = createFakeStorage(); await setViewport(DESKTOP_WIDTH, 900); });
  const hex = rgb => "#" + rgb.match(/\d+/g).slice(0, 3).map(n => Number(n).toString(16).padStart(2, "0")).join("");
  // o fundo efetivo: a primeira cor de fundo opaca subindo pela árvore
  const bgOf = el => { for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (!/rgba\(.*,\s*0\)|transparent/.test(c) && !/rgba\(.*,\s*0\.\d+\)/.test(c)) return hex(c); } return "#0b0d0f"; };
  const ratio = el => contrastRatio(hex(getComputedStyle(el).color), bgOf(el));

  test("seletor Saída/Entrada escolhido e botão Adicionar passam de 4,5:1", async () => {
    await openApp();
    const sheet = await openNewTxSheet();
    const group = within(sheet.getByRole("group", { name: "Tipo de lançamento" }));
    expect(ratio(group.getByRole("button", { name: "Saída", pressed: true }))).toBeGreaterThanOrEqual(4.5);
    fireEvent.click(group.getByRole("button", { name: "Entrada" }));
    expect(ratio(group.getByRole("button", { name: "Entrada", pressed: true }))).toBeGreaterThanOrEqual(4.5);
    fireEvent.change(sheet.getByLabelText("Descrição"), { target: { value: "Teste" } });
    fireEvent.change(sheet.getByLabelText("Valor"), { target: { value: "10" } });
    // mede depois da transição de cor do botão (0,15 s), não no meio dela
    await waitFor(() => expect(ratio(sheet.getByRole("button", { name: /Adicionar Entrada/ }))).toBeGreaterThanOrEqual(4.5));
  });
});

describe("modal sobre <dialog>", () => {
  beforeEach(async () => { h.storage = createFakeStorage(); await setViewport(DESKTOP_WIDTH, 900); });

  test("prende o foco, trava a página de trás, fecha com Esc e destrava", async () => {
    const { userEvent } = await import("vitest/browser");
    await openApp();
    fireEvent.click(screen.getByRole("button", { name: "Minha conta" }));
    const dialog = await waitFor(() => { const d = document.querySelector("dialog[open]"); if (!d) throw new Error("sem dialog"); return d; });
    expect(document.body.style.overflow).toBe("hidden");
    await userEvent.keyboard("{Tab}");
    expect(dialog.contains(document.activeElement)).toBe(true);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(document.querySelector("dialog[open]")).toBeNull());
    expect(document.body.style.overflow).toBe("");
  });

  test("modal sem onClose (importar backup) não fecha com Esc", async () => {
    const { Modal } = await import("./components/ui.jsx");
    const { userEvent } = await import("vitest/browser");
    render(<Modal><p>Confirma a importação?</p><button>Importar</button></Modal>);
    await screen.findByText("Confirma a importação?");
    await userEvent.keyboard("{Escape}");
    expect(document.querySelector("dialog[open]")).not.toBeNull();
  });
});

describe("previsto com Até", () => {
  beforeEach(async () => { h.storage = createFakeStorage(); await setViewport(DESKTOP_WIDTH, 900); });

  test("cadastrar com Até: conta até o mês escolhido e some depois, com a linha de encerrado", async () => {
    const { monthKey, monthIndex, monthAt } = await import("./lib/financialEngine.js");
    const now = new Date();
    const thisMonth = monthKey(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-15`);
    const nextMonth = monthAt(monthIndex(thisMonth) + 1);
    await openApp();
    fireEvent.click(navBtn("Previstos"));
    await newRecurring("Netflix", "55,90");
    fireEvent.click(within(screen.getByRole("group", { name: "Até quando" })).getByRole("button", { name: "Até um mês" }));
    fireEvent.change(screen.getByLabelText("Último mês que conta"), { target: { value: nextMonth } });
    expect(screen.getByText(/Conta todo mês até/).textContent).toContain("2 meses");
    fireEvent.click(screen.getByRole("button", { name: "Adicionar" }));
    await waitFor(() => expect(h.storage.peek()?.planned?.[0]).toMatchObject({ desc: "Netflix", recurring: true, from: thisMonth, until: nextMonth }), SAVE_WAIT);
    // mês seguinte: ainda conta
    const next = () => fireEvent.click(screen.getByRole("button", { name: "Próximo mês" }));
    next();
    await screen.findByText(`mensal até ${nextMonth}`, { exact: false });
    // dois meses depois: sumiu, e aparece a linha de encerrado
    next();
    await screen.findByText(/Encerrado antes deste mês: Netflix/);
    expect(screen.queryByText("Netflix")).toBeNull(); // saiu da lista do mês
  });

  test("Encerrar pelo menu: conta até o mês aberto, e Desfazer volta a não ter fim", async () => {
    const { monthKey } = await import("./lib/financialEngine.js");
    const now = new Date();
    const thisMonth = monthKey(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-15`);
    await openApp();
    fireEvent.click(navBtn("Previstos"));
    await newRecurring("Academia", "99,90");
    fireEvent.click(screen.getByRole("button", { name: "Adicionar" }));
    fireEvent.click(await screen.findByRole("button", { name: "Opções de Academia" }));
    fireEvent.click(screen.getByRole("button", { name: /^Encerrar em/ }));
    await waitFor(() => expect(h.storage.peek()?.planned?.[0]?.until).toBe(thisMonth), SAVE_WAIT);
    fireEvent.click(screen.getByRole("button", { name: "Próximo mês" }));
    await screen.findByText(/Encerrado antes deste mês: Academia/);
    fireEvent.click(screen.getByRole("button", { name: "Desfazer" }));
    await waitFor(() => expect(h.storage.peek()?.planned?.[0]?.until ?? null).toBeNull(), SAVE_WAIT);
    await screen.findByText("Academia");
  });

  test("Excluir pelo menu pede dois toques", async () => {
    await openApp();
    fireEvent.click(navBtn("Previstos"));
    await newRecurring("Spotify", "21,90");
    fireEvent.click(screen.getByRole("button", { name: "Adicionar" }));
    fireEvent.click(await screen.findByRole("button", { name: "Opções de Spotify" }));
    fireEvent.click(screen.getByRole("button", { name: /Excluir de todos os meses/ }));
    expect(screen.getByText("Spotify", { selector: "li *" })).toBeTruthy(); // primeiro toque só arma
    fireEvent.click(screen.getByRole("button", { name: /Toque de novo para excluir/ }));
    await waitFor(() => expect(h.storage.peek()?.planned ?? []).toHaveLength(0), SAVE_WAIT);
  });
});

describe("Metas e Parcelas na nova cara", () => {
  beforeEach(async () => { h.storage = createFakeStorage(); await setViewport(DESKTOP_WIDTH, 900); });

  test("meta: cadastrar, concluir mostra o selo, excluir pelo menu em dois toques", async () => {
    await openApp();
    fireEvent.click(navBtn("Metas"));
    fireEvent.click((await screen.findAllByRole("button", { name: "Nova meta" }))[0]);
    fireEvent.change(await screen.findByLabelText("Nome"), { target: { value: "Viagem" } });
    fireEvent.change(screen.getByLabelText("Quanto custa"), { target: { value: "5.000" } });
    fireEvent.change(screen.getByLabelText("Já juntei"), { target: { value: "1.000" } });
    fireEvent.click(screen.getByRole("button", { name: "Adicionar" }));
    await waitFor(() => expect(h.storage.peek()?.wishes?.[0]).toMatchObject({ name: "Viagem", price: 5000, saved: 1000 }), SAVE_WAIT);
    fireEvent.click(screen.getByRole("button", { name: "Viagem: marcar como concluída" }));
    await screen.findByText("Concluída");
    fireEvent.click(screen.getByRole("button", { name: "Opções de Viagem" }));
    fireEvent.click(screen.getByRole("button", { name: /^Excluir/ }));
    expect(h.storage.peek()?.wishes).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /Toque de novo para excluir/ }));
    await waitFor(() => expect(h.storage.peek()?.wishes ?? []).toHaveLength(0), SAVE_WAIT);
  });

  test("meta: Subir pelo menu muda a lista e grava a ordem em cada meta", async () => {
    const w = (id, name, saved) => ({ id, name, price: 1000, saved, priority: "Média", monthsTarget: 0, notes: "", done: false });
    h.storage = createFakeStorage({ wishes: [w(1, "Carro", 900), w(2, "Curso", 500), w(3, "Viagem", 100)] });
    await openApp();
    fireEvent.click(navBtn("Metas"));
    const names = () => [...document.querySelectorAll(".main-content li")].map(li => li.querySelector("span")?.textContent);
    await waitFor(() => expect(names()).toEqual(["Carro", "Curso", "Viagem"]));
    fireEvent.click(screen.getByRole("button", { name: "Opções de Viagem" }));
    fireEvent.click(screen.getByRole("button", { name: /Subir na lista/ }));
    await waitFor(() => expect(names()).toEqual(["Carro", "Viagem", "Curso"]));
    expect(screen.getByRole("button", { name: "Minha ordem" }).getAttribute("aria-pressed")).toBe("true");
    await waitFor(() => {
      const byId = Object.fromEntries(h.storage.peek().wishes.map(x => [x.id, x.order]));
      expect(byId).toEqual({ 1: 0, 2: 2, 3: 1 });
    }, SAVE_WAIT);
  });

  test("parcela: a folha cria as transações e a lista mostra quanto falta", async () => {
    await openApp();
    fireEvent.click(navBtn("Parcelas"));
    fireEvent.click((await screen.findAllByRole("button", { name: "Nova compra" }))[0]);
    fireEvent.change(await screen.findByLabelText("Valor total"), { target: { value: "1.200" } });
    fireEvent.change(screen.getByLabelText("Descrição"), { target: { value: "Geladeira" } });
    fireEvent.change(screen.getByLabelText("Parcelas", { selector: "input" }), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: /Criar 12x de/ }));
    await waitFor(() => expect(h.storage.peek()?.inst?.[0]).toMatchObject({ desc: "Geladeira", numParcelas: 12 }), SAVE_WAIT);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Remover Geladeira" })).toBeTruthy();
  });
});

// Abre a folha "Novo previsto" e preenche um recorrente (sem salvar).
async function newRecurring(desc, val) {
  fireEvent.click((await screen.findAllByRole("button", { name: "Novo previsto" }))[0]);
  fireEvent.change(await screen.findByLabelText("Descrição"), { target: { value: desc } });
  fireEvent.change(screen.getByLabelText("Valor"), { target: { value: val } });
  fireEvent.click(within(screen.getByRole("group", { name: "Repetição" })).getByRole("button", { name: /Todo mês/ }));
}

describe("apagar a conta pede login recente", () => {
  beforeEach(async () => { h.storage = createFakeStorage(); await setViewport(DESKTOP_WIDTH, 900); });

  test("se o servidor pede login recente, nada some e o aviso oferece sair e entrar", async () => {
    h.invoke = async () => ({ data: null, error: { context: { json: async () => ({ code: "reauth_required" }) } } });
    await openApp();
    fireEvent.click(screen.getByRole("button", { name: "Minha conta" }));
    fireEvent.click(await screen.findByRole("button", { name: /Apagar conta e dados/ }));
    fireEvent.change(await screen.findByLabelText("Digite APAGAR MINHA CONTA para confirmar"), { target: { value: "apagar minha conta" } });
    fireEvent.click(screen.getByRole("button", { name: "Apagar para sempre" }));
    await screen.findByText(/entre de novo com sua senha/);
    expect(screen.getByRole("button", { name: "Sair e entrar" })).toBeTruthy();
    expect(navBtn("Transações")).toBeTruthy(); // continua logado
    h.invoke = null;
  });
});

describe("lista longa e busca", () => {
  const many = Array.from({ length: 100 }, (_, i) => tx(i + 1, `Café ${i + 1}`, 5));
  beforeEach(async () => { h.storage = createFakeStorage({ tx: many }); await setViewport(DESKTOP_WIDTH, 900); });

  test("Transações desenha 40 de cada vez e libera mais ao rolar até o fim", async () => {
    await openApp();
    fireEvent.click(navBtn("Transações"));
    await screen.findAllByRole("button", { name: /^Excluir Café/ });
    expect(screen.getAllByRole("button", { name: /^Excluir Café/ }).length).toBe(40);
    window.scrollTo(0, document.body.scrollHeight);
    await waitFor(() => expect(screen.getAllByRole("button", { name: /^Excluir Café/ }).length).toBeGreaterThan(40));
  });

  test("a busca mostra 6 e oferece ver todos, que leva a Transações filtrada", async () => {
    await openApp();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    fireEvent.change(await screen.findByPlaceholderText(/Buscar|Pesquisar/), { target: { value: "café" } });
    fireEvent.click(await screen.findByRole("button", { name: "Ver todos os 100 lançamentos" }));
    await waitFor(() => expect(navBtn("Transações").getAttribute("aria-current")).toBe("page"));
  });
});

describe("geometria da navegação", () => {
  beforeEach(() => { h.storage = createFakeStorage(); });

  for (const width of PHONE_WIDTHS) {
    test(`celular ${width}px: 5 destinos, rótulo de 11px sem transbordar, cada botão recebe o próprio toque`, async () => {
      await setViewport(width, 800);
      render(<StrictMode><Root /></StrictMode>);
      const nav = await screen.findByRole("navigation", { name: "Seções no celular" }, { timeout: 8000 });
      const buttons = within(nav).getAllByRole("button");
      expect(buttons.map(b => b.textContent)).toEqual(["Início", "Transações", "Metas", "Planos", "Mais"]);
      for (const b of buttons) {
        const label = b.querySelector(".bottom-nav-lbl");
        expect(getComputedStyle(label).fontSize).toBe("11px");
        expect(overflowX(b)).toBeLessThanOrEqual(0);
        expect(label.getBoundingClientRect().width).toBeLessThanOrEqual(b.getBoundingClientRect().width);
        for (const hit of hitTargetsAcross(b)) expect(b.contains(hit)).toBe(true);
      }
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    });
  }

  for (const width of PHONE_WIDTHS) {
    test(`celular ${width}px: os totais de Previstos aparecem inteiros, sem reticências`, async () => {
      h.storage = createFakeStorage({ planned: [{ id: 1, desc: "Aluguel", val: 12345.67, cat: "Outros", form: "pix", recurring: true, month: null, paid: {}, ignored: {} }] });
      await setViewport(width, 800);
      render(<StrictMode><Root /></StrictMode>);
      const nav = await screen.findByRole("navigation", { name: "Seções no celular" }, { timeout: 8000 });
      fireEvent.click(within(nav).getByRole("button", { name: "Mais" }));
      fireEvent.click(await screen.findByRole("button", { name: /Previstos/ }));
      await waitFor(() => expect(document.querySelector(".totals3")?.textContent).toContain("12.345,67"));
      for (const n of document.querySelectorAll(".totals3 .num")) expect(overflowX(n.parentElement)).toBeLessThanOrEqual(0);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    });
  }

  test("computador: barra lateral com os dois grupos e o item atual marcado", async () => {
    await setViewport(DESKTOP_WIDTH, 900);
    await openApp();
    const side = screen.getByRole("navigation", { name: "Seções" });
    expect(within(side).getByText("Dia a dia")).toBeTruthy();
    expect(within(side).getByText("Planejamento", { selector: ".side-group-title" })).toBeTruthy();
    expect(navBtn("Início").getAttribute("aria-current")).toBe("page");
    expect(screen.queryByRole("navigation", { name: "Seções no celular" })).toBeNull();
  });

  test("celular: a pílula desmarcada perde o contorno", async () => {
    await setViewport(390, 800);
    render(<StrictMode><Root /></StrictMode>);
    const nav = await screen.findByRole("navigation", { name: "Seções no celular" }, { timeout: 8000 });
    fireEvent.click(within(nav).getByRole("button", { name: "Planos" }));
    fireEvent.click(await screen.findByRole("button", { name: "Calendário" }));
    const off = screen.getByRole("button", { name: "Visão Geral" });
    await waitFor(() => expect(getComputedStyle(off).borderTopColor).toBe("rgba(0, 0, 0, 0)"));
  });

  test("celular: Previstos e Parcelas abrem pelo Mais", async () => {
    await setViewport(390, 800);
    render(<StrictMode><Root /></StrictMode>);
    const nav = await screen.findByRole("navigation", { name: "Seções no celular" }, { timeout: 8000 });
    fireEvent.click(within(nav).getByRole("button", { name: "Mais" }));
    fireEvent.click(await screen.findByRole("button", { name: /Previstos/ }));
    await waitFor(() => expect(within(nav).getByRole("button", { name: "Mais" }).getAttribute("aria-current")).toBe("page"));
  });
});

describe("API do WhatsApp", () => {
  test("o que a API grava aparece no app, com o mesmo saldo", async () => {
    await setViewport(DESKTOP_WIDTH, 900);
    const salario = { ...tx(1, "Salário", 1000), type: "Entrada" };
    const { doc } = createTransaction({ tx: [salario] }, { type: "Saída", val: "25,50", desc: "Padaria da API", cat: "alimentacao" });
    h.storage = createFakeStorage(doc);
    await openApp();
    const saldo = fmt(summary(doc).currentBalance);
    expect(saldo).toContain("974,50");
    await waitFor(() => expect(document.querySelector(".home-hero-main").textContent).toContain("974,50"), { timeout: 8000 });
    expect(document.querySelector(".main-content").textContent).toContain("Padaria da API");
  });
});

describe("sem rede", () => {
  beforeEach(async () => { h.storage = createFakeStorage(); await setViewport(DESKTOP_WIDTH, 900); });

  test("lançar sem internet fica no aparelho; ao abrir de novo com internet, chega à nuvem", async () => {
    await openApp();
    h.storage.offline = true;
    await addTransaction("Padaria", "12,50");
    await screen.findByText("Salvo neste aparelho", {}, SAVE_WAIT);
    expect(h.storage.peek()).toBeNull();
    cleanup();
    // abre de novo, já com internet: a cópia do aparelho é juntada e enviada
    h.storage.offline = false;
    await openApp();
    await waitFor(() => expect(h.storage.peek()?.tx?.map(t => t.desc)).toEqual(["Padaria"]), SAVE_WAIT);
    await screen.findByText("Sincronizado", {}, SAVE_WAIT);
  });

  test("abrir sem internet usa a cópia do aparelho em vez da tela de erro", async () => {
    h.storage = createFakeStorage({ tx: [tx(1, "Mercado")] });
    await openApp();
    await screen.findAllByText("Mercado");
    cleanup();
    h.storage.offline = true;
    await openApp();
    expect((await screen.findAllByText("Mercado")).length).toBeGreaterThan(0);
  });
});

describe("relatório do mês em PDF", () => {
  beforeEach(async () => { h.storage = createFakeStorage({ tx: [tx(1, "Mercado", 80), { ...tx(2, "Cinema", 40), date: "2026-09-12" }] }); await setViewport(DESKTOP_WIDTH, 900); });

  test("escolher o mês baixa um PDF só com os lançamentos dele, sem janela de impressão", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    const blobs = [];
    const create = URL.createObjectURL.bind(URL);
    const url = vi.spyOn(URL, "createObjectURL").mockImplementation(b => { blobs.push(b); return create(b); });
    // o jsPDF baixa com dispatchEvent num link solto: guarda o nome e não baixa de verdade
    const downloads = [];
    const realDispatch = EventTarget.prototype.dispatchEvent;
    const click = vi.spyOn(EventTarget.prototype, "dispatchEvent").mockImplementation(function (e) {
      if (this instanceof HTMLAnchorElement && this.download) { downloads.push(this.download); return true; }
      return realDispatch.call(this, e);
    });
    await openApp();
    fireEvent.click(navBtn("Transações"));
    fireEvent.click(await screen.findByRole("button", { name: "Relatório do mês em PDF" }));
    const picker = within(await screen.findByRole("dialog", { name: "Relatório do mês" }));
    fireEvent.change(picker.getByLabelText("Mês"), { target: { value: "set/26" } });
    fireEvent.click(picker.getByRole("button", { name: "Baixar PDF" }));
    await waitFor(() => expect(blobs.filter(b => b.type === "application/pdf")).toHaveLength(1), { timeout: 8000 });
    const pdf = await blobs.find(b => b.type === "application/pdf").text();
    expect(pdf).toContain("(Cinema)");
    expect(pdf).not.toContain("Mercado");
    expect(downloads).toEqual(["relatorio-setembro-de-2026.pdf"]);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Relatório do mês" })).toBeNull());
    expect(print).not.toHaveBeenCalled();
    [print, url, click].forEach(m => m.mockRestore());
  });
});

describe("tela de login", () => {
  test("Enter no formulário entra; senha errada mostra o aviso traduzido", async () => {
    const calls = [];
    h.signIn = async args => { calls.push(args); return { data: null, error: { message: "Invalid login credentials" } }; };
    const onLogin = vi.fn();
    render(<AuthScreen onLogin={onLogin} />);
    fireEvent.change(screen.getByLabelText("Seu e-mail"), { target: { value: " Pedro@Exemplo.com " } });
    fireEvent.change(screen.getByLabelText("Senha"), { target: { value: "segredo1" } });
    fireEvent.submit(screen.getByLabelText("Senha").form);
    expect((await screen.findByRole("alert")).textContent).toContain("E-mail ou senha incorretos.");
    expect(calls[0]).toMatchObject({ email: "pedro@exemplo.com", password: "segredo1" });
    expect(onLogin).not.toHaveBeenCalled();
    h.signIn = async () => ({ data: { user: { email: "pedro@exemplo.com", user_metadata: { name: "Pedro" } } }, error: null });
    fireEvent.submit(screen.getByLabelText("Senha").form);
    await waitFor(() => expect(onLogin).toHaveBeenCalledWith("pedro@exemplo.com", "Pedro"));
  });

  // Auditoria de 09/10/2026, F4: a tela de login não tinha região principal,
  // e quem usa leitor de tela não tinha como pular direto para o formulário.
  test("o formulário fica dentro da região principal, e o axe não acha nada", async () => {
    render(<AuthScreen onLogin={vi.fn()} />);
    const form = screen.getByLabelText("Senha").form;
    expect(screen.getByRole("main").contains(form)).toBe(true);
    expect(await axeViolations()).toEqual([]);
  });

  // Revisão do Pedro no PR #5: o título da página diz o que ela faz
  // ("Entrar", "Criar conta"), não a marca. A marca continua igual na tela.
  test("o título principal é o que a tela faz, e muda com Entrar e Criar conta", async () => {
    render(<AuthScreen onLogin={vi.fn()} />);
    expect(screen.getAllByRole("heading", { level: 1 }).map(h => h.textContent)).toEqual(["Entrar"]);
    fireEvent.click(screen.getByRole("button", { name: "Criar conta" }));
    await waitFor(() => expect(screen.getAllByRole("heading", { level: 1 }).map(h => h.textContent)).toEqual(["Criar conta"]));
    expect(screen.getByText("Finance", { selector: "span" }).closest("h1")).toBeNull(); // a marca não é mais título
  });
});

// ---- Auditoria de 09/10/2026 ---------------------------------------------
// O resto da tela, além da lógica (que os testes de node já cobrem): o que
// a pessoa faz com dinheiro, conferido pelo que fica gravado e pelo saldo do
// Início, e o axe nas telas que estes testes abrem.

const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const income = (id, desc, val) => ({ ...tx(id, desc, val), type: "Entrada", cat: "Salario / Entradas" });
const balanceText = () => document.querySelector('section[aria-label="Saldo"] .home-metric')?.textContent ?? "";
const sheetClosed = () => waitFor(() => expect(screen.queryByRole("dialog", { name: "Novo lançamento" })).toBeNull());
// O axe mede a cor do momento: no meio de um fade, o texto ainda está meio
// transparente e o contraste sai falso (medido: 29 avisos no Início a 0,4 s,
// 1 depois das animações). Espera as animações que terminam; as que repetem
// para sempre (brilho de carregamento) ficam de fora.
const animationsDone = () => Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})));

/** Novo lançamento pela folha, de Entrada ou Saída, e espera a folha fechar. */
async function launch(desc, value, type = "Saída") {
  const sheet = await openNewTxSheet();
  // o formulário lembra o último tipo usado: escolhe sempre o pedido
  fireEvent.click(within(sheet.getByRole("group", { name: "Tipo de lançamento" })).getByRole("button", { name: type }));
  fireEvent.change(sheet.getByLabelText("Descrição"), { target: { value: desc } });
  fireEvent.change(sheet.getByLabelText("Valor"), { target: { value } });
  // logo depois de um lançamento o botão mostra "Adicionando..." até a trava
  // contra toque duplo (600 ms) passar
  fireEvent.click(await sheet.findByRole("button", { name: new RegExp(`Adicionar ${type}`) }, { timeout: 2000 }));
  await sheetClosed();
}

async function expectBalance(pattern) {
  fireEvent.click(navBtn("Início"));
  await screen.findByRole("heading", { name: "Início" });
  await waitFor(() => expect(balanceText()).toMatch(pattern), { timeout: 3000 });
}

describe("fluxos de dinheiro", () => {
  beforeEach(async () => { h.storage = createFakeStorage(); await setViewport(DESKTOP_WIDTH, 900); });

  test("entrada e saída: o saldo do Início é a diferença, e reabrir o app mostra o mesmo", async () => {
    await openApp();
    await launch("Salário", "1.000,00", "Entrada");
    await launch("Mercado", "300,00");
    await waitFor(() => expect(h.storage.peek()?.tx?.map(t => [t.desc, t.type, t.val]).sort()).toEqual([["Mercado", "Saída", 300], ["Salário", "Entrada", 1000]]), SAVE_WAIT);
    await expectBalance(/700,00/);

    cleanup();
    localStorage.clear(); // reabre só com o que está na nuvem, sem a cópia do aparelho
    await openApp();
    await expectBalance(/700,00/);
    fireEvent.click(navBtn("Transações"));
    await screen.findByText("Salário");
    expect(screen.getByText("Mercado")).toBeTruthy();
  });

  test("editar: o valor novo vai para o mesmo lançamento, sem criar outro, e o saldo acompanha", async () => {
    h.storage = createFakeStorage({ tx: [income(1, "Salário", 1000), tx(2, "Mercado", 45)] });
    await openApp();
    await expectBalance(/955,00/);
    fireEvent.click(navBtn("Transações"));
    fireEvent.click(await screen.findByRole("button", { name: "Editar Mercado" }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Valor"), { target: { value: "50,00" } });
    fireEvent.click(dialog.getByRole("button", { name: "Salvar alterações" }));
    await waitFor(() => expect(h.storage.peek()?.tx?.map(t => [t.id, t.desc, t.val]).sort()).toEqual([[1, "Salário", 1000], [2, "Mercado", 50]]), SAVE_WAIT);
    await expectBalance(/950,00/);
  });

  test("excluir: sai da nuvem e o saldo volta", async () => {
    h.storage = createFakeStorage({ tx: [income(1, "Salário", 1000), tx(2, "Mercado", 45)] });
    await openApp();
    fireEvent.click(navBtn("Transações"));
    const btn = await screen.findByRole("button", { name: "Excluir Mercado" });
    fireEvent.click(btn);
    fireEvent.click(btn);
    await waitFor(() => expect(h.storage.peek()?.tx?.map(t => t.desc)).toEqual(["Salário"]), SAVE_WAIT);
    await expectBalance(/1\.000,00/);
  });

  test("dois toques seguidos em Adicionar gravam um lançamento só", async () => {
    await openApp();
    const sheet = await openNewTxSheet();
    fireEvent.change(sheet.getByLabelText("Descrição"), { target: { value: "Padaria" } });
    fireEvent.change(sheet.getByLabelText("Valor"), { target: { value: "12,50" } });
    const add = sheet.getByRole("button", { name: /Adicionar Saída/ });
    fireEvent.click(add);
    fireEvent.click(add);
    await waitFor(() => expect(h.storage.peek()?.tx?.length).toBe(1), SAVE_WAIT);
    await new Promise(r => setTimeout(r, 800)); // passa o intervalo da trava (600 ms) e confere de novo
    expect(h.storage.peek().tx.map(t => t.desc)).toEqual(["Padaria"]);
  });

  test("o mesmo lançamento de novo no mesmo dia pede confirmação; Cancelar não grava, confirmar grava", async () => {
    h.storage = createFakeStorage({ tx: [{ ...tx(1, "Mercado", 45), date: todayISO() }] });
    await openApp();
    let sheet = await openNewTxSheet();
    fireEvent.change(sheet.getByLabelText("Descrição"), { target: { value: "Mercado" } });
    fireEvent.change(sheet.getByLabelText("Valor"), { target: { value: "45,00" } });
    fireEvent.click(sheet.getByRole("button", { name: /Adicionar Saída/ }));
    await screen.findByText("Parece duplicado");
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    await new Promise(r => setTimeout(r, 400));
    expect(h.storage.sets).toBe(0);

    sheet = within(screen.getByRole("dialog", { name: "Novo lançamento" }));
    fireEvent.click(sheet.getByRole("button", { name: /Adicionar Saída/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Lançar mesmo assim" }));
    await waitFor(() => expect(h.storage.peek()?.tx?.filter(t => t.desc === "Mercado").length).toBe(2), SAVE_WAIT);
  });

  test("fechar a folha preenchida e descartar não grava nada", async () => {
    await openApp();
    const sheet = await openNewTxSheet();
    fireEvent.change(sheet.getByLabelText("Descrição"), { target: { value: "Cinema" } });
    fireEvent.change(sheet.getByLabelText("Valor"), { target: { value: "40,00" } });
    fireEvent.click(sheet.getByRole("button", { name: "Fechar" }));
    await screen.findByText("Descartar alterações?");
    fireEvent.click(screen.getByRole("button", { name: "Descartar" }));
    await sheetClosed();
    await new Promise(r => setTimeout(r, 400));
    expect(h.storage.sets).toBe(0);
    expect(screen.queryByText("Cinema")).toBeNull();
  });

  test("sem valor, nada é gravado e o aviso diz o que falta", async () => {
    await openApp();
    const sheet = await openNewTxSheet();
    fireEvent.change(sheet.getByLabelText("Descrição"), { target: { value: "Farmácia" } });
    fireEvent.click(sheet.getByRole("button", { name: /Adicionar Saída/ }));
    await screen.findByText("Informe o valor.");
    expect(screen.getByRole("dialog", { name: "Novo lançamento" })).toBeTruthy(); // a folha continua aberta
    await new Promise(r => setTimeout(r, 400));
    expect(h.storage.sets).toBe(0);
  });

  test("meta para Previstos: sai de Metas e é gravada como conta prevista", async () => {
    h.storage = createFakeStorage({ wishes: [{ id: 1, name: "Curso de inglês", price: 600, saved: 0, priority: "Média", monthsTarget: 0, notes: "", done: false }] });
    await openApp();
    fireEvent.click(navBtn("Metas"));
    fireEvent.click(await screen.findByRole("button", { name: "Opções de Curso de inglês" }));
    fireEvent.click(screen.getByRole("button", { name: /^Mover para Previstos/ }));
    const dialog = await waitFor(() => { const d = [...document.querySelectorAll("dialog[open]")].find(x => x.textContent.includes("Repetição")); if (!d) throw new Error("sem a janela de mover"); return within(d); });
    fireEvent.click(dialog.getByRole("button", { name: "Mover para Previstos" }));
    await waitFor(() => {
      const doc = h.storage.peek();
      expect(doc?.wishes ?? []).toHaveLength(0);
      expect(doc?.planned?.map(p => [p.desc, p.val])).toEqual([["Curso de inglês", 600]]);
    }, SAVE_WAIT);
  });
});

describe("acessibilidade medida pelo axe", () => {
  const data = {
    tx: [income(1, "Salário", 3000), tx(2, "Mercado", 245)],
    wishes: [{ id: 1, name: "Viagem", price: 5000, saved: 1000, priority: "Média", monthsTarget: 0, notes: "", done: false }],
    planned: [{ id: 1, desc: "Aluguel", val: 1500, cat: "Outros", form: "pix", recurring: true, month: null, paid: {}, ignored: {} }],
  };
  beforeEach(async () => { h.storage = createFakeStorage(data); await setViewport(DESKTOP_WIDTH, 900); });

  for (const section of ["Início", "Transações", "Metas", "Previstos", "Parcelas"]) {
    test(`computador: ${section}`, async () => {
      await openApp();
      fireEvent.click(navBtn(section));
      await waitFor(() => expect(navBtn(section).getAttribute("aria-current")).toBe("page"));
      await animationsDone();
      expect(await axeViolations()).toEqual([]);
    });
  }

  test("folha de novo lançamento aberta", async () => {
    await openApp();
    await openNewTxSheet();
    await animationsDone();
    expect(await axeViolations()).toEqual([]);
  });

  test("celular 390px: Início com a barra de baixo", async () => {
    await setViewport(390, 800);
    render(<StrictMode><Root /></StrictMode>);
    await screen.findByRole("navigation", { name: "Seções no celular" }, { timeout: 8000 });
    await animationsDone();
    expect(await axeViolations()).toEqual([]);
  });
});

describe("teste de uso de 24/11/2026", () => {
  beforeEach(async () => { localStorage.clear(); await setViewport(DESKTOP_WIDTH, 900); });

  test("a forma do último lançamento vira a padrão, e repetir aceita número livre", async () => {
    h.storage = createFakeStorage();
    await openApp();
    let sheet = await openNewTxSheet();
    fireEvent.change(sheet.getByLabelText("Descrição"), { target: { value: "Academia" } });
    fireEvent.change(sheet.getByLabelText("Valor"), { target: { value: "99,90" } });
    fireEvent.change(sheet.getByLabelText("Forma"), { target: { value: "debito" } });
    fireEvent.change(sheet.getByLabelText("Repetir"), { target: { value: "custom" } });
    fireEvent.change(sheet.getByLabelText("Quantos meses"), { target: { value: "10" } });
    fireEvent.click(sheet.getByRole("button", { name: /Adicionar Saída/ }));
    await sheetClosed();
    await waitFor(() => expect(h.storage.peek()?.tx?.length).toBe(10), SAVE_WAIT);
    expect(new Set(h.storage.peek().tx.map(t => t.form))).toEqual(new Set(["debito"]));
    sheet = await openNewTxSheet();
    expect(sheet.getByLabelText("Forma").value).toBe("debito");
  });

  test("repetir com número inválido avisa e não lança", async () => {
    h.storage = createFakeStorage();
    await openApp();
    const sheet = await openNewTxSheet();
    fireEvent.change(sheet.getByLabelText("Descrição"), { target: { value: "Curso" } });
    fireEvent.change(sheet.getByLabelText("Valor"), { target: { value: "50" } });
    fireEvent.change(sheet.getByLabelText("Repetir"), { target: { value: "custom" } });
    fireEvent.change(sheet.getByLabelText("Quantos meses"), { target: { value: "1" } });
    fireEvent.click(sheet.getByRole("button", { name: /Adicionar Saída/ }));
    await screen.findByText(/meses precisa estar entre 2 e/);
    expect(h.storage.peek()?.tx?.length ?? 0).toBe(0);
  });

  test("apagar todas as transações mora no Perfil e pede a palavra", async () => {
    h.storage = createFakeStorage({ tx: [tx(1, "Mercado"), tx(2, "Uber")] });
    await openApp();
    fireEvent.click(navBtn("Transações"));
    await screen.findByText("Mercado");
    expect(screen.queryByRole("button", { name: /Apagar todas/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Minha conta" }));
    fireEvent.click(await screen.findByRole("button", { name: /Apagar todas as transações/ }));
    const dialog = within(await screen.findByRole("dialog", { name: "Apagar todas as transações" }));
    expect(dialog.getByText(/As 2 transações serão removidas/)).toBeTruthy();
    const confirm = dialog.getByRole("button", { name: "Apagar tudo" });
    expect(confirm.disabled).toBe(true);
    fireEvent.change(dialog.getByLabelText("Digite APAGAR para confirmar"), { target: { value: "apagar" } });
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() => expect(h.storage.peek()?.tx?.length).toBe(0), SAVE_WAIT);
  });

  test("celular: o topo fica com logo, +, busca e avatar; desfazer e salvar estão no Mais", async () => {
    h.storage = createFakeStorage({ tx: [tx(1, "Mercado")] });
    await setViewport(390, 800);
    render(<StrictMode><Root /></StrictMode>);
    const nav = await screen.findByRole("navigation", { name: "Seções no celular" }, { timeout: 8000 });
    const header = document.querySelector(".app-header");
    // espera o estado "Sincronizado" com o botão no DOM: no "Salvando" ele nem existe
    await waitFor(() => { const b = header.querySelector('[aria-label="Salvar agora"]'); expect(b).toBeTruthy(); expect(getComputedStyle(b).display).toBe("none"); }, SAVE_WAIT);
    const visible = [...header.querySelectorAll("button, select")].filter(b => b.getClientRects().length > 0);
    expect(visible.map(b => b.getAttribute("aria-label"))).toEqual(["Novo banco", "Pesquisar (Ctrl+K)", "Minha conta"]);
    expect(overflowX(header)).toBeLessThanOrEqual(0);
    fireEvent.click(within(nav).getByRole("button", { name: "Mais" }));
    // O Mais é uma tela desde o redesign de 17/12/2026, não mais uma folha.
    const more = within(document.querySelector(".main-content"));
    await more.findByRole("heading", { name: "Mais" });
    expect(more.getByRole("button", { name: /Desfazer/ }).disabled).toBe(true);
    expect(more.getByRole("button", { name: /Salvar agora/ })).toBeTruthy();
  });

  test("celular: sem rede, o aviso e o reenviar continuam no topo", async () => {
    h.storage = createFakeStorage();
    await setViewport(390, 800);
    render(<StrictMode><Root /></StrictMode>);
    const nav = await screen.findByRole("navigation", { name: "Seções no celular" }, { timeout: 8000 });
    h.storage.offline = true;
    fireEvent.click(within(nav).getByRole("button", { name: "Transações" }));
    fireEvent.click(await within(document.querySelector(".main-content")).findByRole("button", { name: "Novo lançamento" }));
    const sheet = within(await screen.findByRole("dialog", { name: "Novo lançamento" }));
    fireEvent.change(sheet.getByLabelText("Descrição"), { target: { value: "Padaria" } });
    fireEvent.change(sheet.getByLabelText("Valor"), { target: { value: "12,50" } });
    fireEvent.click(sheet.getByRole("button", { name: /Adicionar Saída/ }));
    // dentro do topo: o Início tem outro botão com o mesmo nome
    const retry = await within(document.querySelector(".app-header")).findByRole("button", { name: "Tentar enviar para a nuvem" }, SAVE_WAIT);
    expect(retry.getClientRects().length).toBeGreaterThan(0);
  });

  test("\"Game pass\" e \"GamePass\" são um frequente só", async () => {
    const fixa = (id, desc) => ({ ...tx(id, desc, 76.9), fixed: "Fixa" });
    // cada grafia sozinha já vira atalho (2 fixos): sem juntar, seriam dois
    h.storage = createFakeStorage({ tx: [fixa(1, "Game pass"), fixa(2, "Game pass"), fixa(3, "GamePass"), fixa(4, "GamePass")] });
    await openApp();
    const sheet = await openNewTxSheet();
    const picks = within(sheet.getByRole("group", { name: "Frequentes" })).getAllByRole("button");
    expect(picks.map(b => b.textContent).filter(t => /game ?pass/i.test(t))).toHaveLength(1);
  });
});

describe("aba Impostos", () => {
  const gasto = (id, date, cat, desc, val) => ({ ...tx(id, desc, val), date, cat });
  const dados = { tx: [gasto(1, "2026-09-10", "Saude / Cuidados Pessoais", "Perfume", 100), gasto(2, "2026-10-02", "Roupas", "Calça", 200), gasto(3, "2026-10-03", "Transporte", "Metrô", 50)] };
  const abrir = async () => {
    render(<StrictMode><Root /></StrictMode>);
    const barra = within(await screen.findByRole("navigation", { name: "Seções no celular" }, { timeout: 8000 }));
    fireEvent.click(barra.getByRole("button", { name: /Planos/ }));
    const secoes = within(await screen.findByRole("group", { name: "Seções do planejamento" }));
    fireEvent.click(secoes.getByRole("button", { name: "Impostos" }));
    await screen.findByRole("heading", { name: "Imposto estimado nos gastos" });
  };

  for (const width of PHONE_WIDTHS) {
    test(`${width}px: cabe na tela e o toque na barra troca o mês`, async () => {
      h.storage = createFakeStorage(dados); await setViewport(width, 800);
      await abrir();
      const status = () => screen.getAllByRole("status").find(n => n.textContent.includes("de imposto em")).textContent;
      expect(status()).toContain("out/26");
      const setembro = [...document.querySelectorAll(".main-content svg g")].find(g => g.textContent.startsWith("set"));
      fireEvent.click(setembro);
      expect(status()).toContain("set/26");
      expect(status()).toContain(fmt(69.13));
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    });
  }

  test("sem problema de contraste nem de marcação", async () => {
    h.storage = createFakeStorage(dados); await setViewport(390, 800);
    await abrir();
    await Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})));
    expect(await axeViolations()).toEqual([]);
  });
});
