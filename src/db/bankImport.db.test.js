// A função apply_bank_import e o registro de importações num Postgres de
// verdade (PGlite), com as migrações de produção.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb.js";

test("documento e registro gravam juntos; versão velha e chave repetida não gravam; navegador não acessa", async () => {
  const t = await createTestDb();
  const user = await t.createUser("a@exemplo.com");
  await t.db.query("insert into public.user_data (user_id, data) values ($1, $2)", [user, { tx: [] }]);
  const read = async () => (await t.db.query("select data, updated_at::text as v from public.user_data where user_id = $1", [user])).rows[0];
  const count = async () => Number((await t.db.query("select count(*) as n from public.bank_imports")).rows[0].n);
  const row = key => ({ bank_key: key, pluggy_id: key, decision: "imported", app_tx_id: 1791586041879001, date: "2026-11-03", val: 18.5, type: "Saída" });
  const apply = async (version, doc, rows) => (await t.db.query("select public.apply_bank_import($1, 'principal', $2, $3, $4::jsonb) as ok", [user, version, doc, JSON.stringify(rows)])).rows[0].ok;

  const first = await read();
  assert.equal(await apply(first.v, { tx: [1] }, [row("k1")]), true);
  assert.equal(await count(), 1);
  assert.equal(await apply(first.v, { tx: [2] }, [row("k2")]), false);
  assert.equal(await count(), 1);
  await assert.rejects(apply((await read()).v, { tx: [3] }, [row("k3"), row("k1")]), e => e.code === "23505");
  assert.deepEqual((await read()).data, { tx: [1] });
  assert.equal(await count(), 1);

  // O "para depois" é o único que pode ser trocado.
  assert.equal(await apply((await read()).v, { tx: [1] }, [{ ...row("k4"), decision: "held", app_tx_id: null }]), true);
  assert.equal(await apply((await read()).v, { tx: [1, 4] }, [row("k4")]), true);
  assert.equal(await count(), 2);

  for (const who of [user, null]) {
    await assert.rejects(t.as(who, q => q.query("select * from public.bank_imports")), /permission denied/);
    await assert.rejects(t.as(who, q => q.query("select public.apply_bank_import($1, 'principal', now(), '{}'::jsonb, '[]'::jsonb)", [user])), /permission denied/);
  }
  await t.db.query("delete from auth.users where id = $1", [user]);
  assert.equal(await count(), 0);
});
