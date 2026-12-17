import { test } from "node:test";
import assert from "node:assert/strict";
import { startAutoUpdate, holdUpdateWhile } from "./autoUpdate.js";

const fake = (controller = {}) => {
  const listeners = {};
  let updates = 0, reloads = 0, dialog = null;
  const sw = { controller, addEventListener: (n, f) => { listeners[n] = f; }, getRegistration: async () => ({ update: () => { updates++; } }) };
  const doc = { visibilityState: "visible", activeElement: null, addEventListener: (n, f) => { listeners[n] = f; }, querySelector: () => dialog };
  startAutoUpdate({ sw, doc, reload: () => { reloads++; }, retryMs: 5 });
  return { emit: (n) => listeners[n](), open: (v) => { dialog = v; }, doc, updates: () => updates, reloads: () => reloads };
};
const wait = () => new Promise((ok) => setTimeout(ok, 30));

test("ao voltar ao app procura versão nova, e recarrega quando ela assume", async () => {
  const f = fake();
  f.emit("visibilitychange"); await wait();
  assert.equal(f.updates(), 1);
  assert.equal(f.reloads(), 0);
  f.emit("controllerchange");
  assert.equal(f.reloads(), 1);
});

test("a primeira instalação não recarrega", () => {
  const f = fake(null);
  f.emit("controllerchange");
  assert.equal(f.reloads(), 0);
});

test("espera o salvamento, o formulário e o campo digitado antes de recarregar", async () => {
  const f = fake();
  let saving = true;
  const release = holdUpdateWhile(() => saving);
  f.emit("controllerchange"); await wait();
  assert.equal(f.reloads(), 0);
  saving = false; f.open({}); await wait();
  assert.equal(f.reloads(), 0);
  f.open(null); f.doc.activeElement = { matches: () => true, value: "Mercado" }; await wait();
  assert.equal(f.reloads(), 0);
  f.doc.activeElement = null; await wait();
  assert.equal(f.reloads(), 1);
  release();
});
