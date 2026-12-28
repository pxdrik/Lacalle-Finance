// ============================================================================
// bank-import — Supabase Edge Function: extrato da conta corrente Itaú pela
// Pluggy (Open Finance, só leitura) para os lançamentos do Finance.
//
// Quem pode chamar:
//   - o app, com o login da pessoa, e só a conta FINANCE_API_USER_ID;
//   - o agendamento, com `Authorization: Bearer <BANK_IMPORT_CRON_KEY>`,
//     e só a ação "sync".
//
// Segredos (npx supabase secrets set): PLUGGY_CLIENT_ID, PLUGGY_CLIENT_SECRET,
// PLUGGY_ITEM_ID; opcionais PLUGGY_ACCOUNT_ID, BANK_IMPORT_APP_ACCOUNT
// (padrão "principal"), BANK_IMPORT_CRON_KEY e BANK_IMPORT_ENABLED. Sem
// BANK_IMPORT_ENABLED=true só há prévia: nada é gravado.
//
// Implantar sem a checagem de JWT do Supabase (a chave do agendamento não é um
// JWT); a função confere o login ela mesma:
//   npx supabase functions deploy bank-import --no-verify-jwt
//
// As regras estão em src/lib/bankImport.js. Passo a passo: docs/importacao-itau.md.
// ============================================================================
import { createClient } from "npm:@supabase/supabase-js@2";
import { runBankImport, BankImportError } from "../../../src/lib/bankImport.js";
import { createPluggy, PluggyError } from "../../../src/lib/pluggy.js";

const env = (name: string) => Deno.env.get(name) || "";
const USER_ID = env("FINANCE_API_USER_ID");
const CRON_KEY = env("BANK_IMPORT_CRON_KEY");
const APP_ACCOUNT = env("BANK_IMPORT_APP_ACCOUNT") || "principal";
const ALLOWED_ORIGINS = env("ALLOWED_ORIGINS").split(",").map((o) => o.trim()).filter(Boolean);
const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));

function corsHeaders(origin: string | null) {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
  if (origin && ALLOWED_ORIGINS.includes(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

async function keyMatches(given: string, key: string) {
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([given, key].map((s) => crypto.subtle.digest("SHA-256", enc.encode(s))));
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

const store = {
  async read() {
    const { data, error } = await db.from("user_data").select("data, updated_at").eq("user_id", USER_ID).maybeSingle();
    if (error) throw error;
    return { doc: data?.data ?? {}, version: (data?.updated_at as string | undefined) ?? null };
  },
  // Em páginas: a API do banco corta em 1000 linhas, e linha que falta aqui vira lançamento repetido.
  async ledger() {
    const rows: unknown[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db.from("bank_imports").select("bank_key, pluggy_id, decision, app_tx_id, date, val, type")
        .eq("user_id", USER_ID).eq("account", APP_ACCOUNT).order("bank_key").range(from, from + 999);
      if (error) throw error;
      rows.push(...data);
      if (data.length < 1000) return rows;
    }
  },
  async apply(version: string, doc: unknown, rows: unknown[]) {
    const { data, error } = await db.rpc("apply_bank_import", { p_user: USER_ID, p_account: APP_ACCOUNT, p_version: version, p_doc: doc, p_rows: rows });
    // 23505: outra rodada gravou a mesma transação primeiro; nada foi gravado, lê de novo.
    if (error && error.code !== "23505") throw error;
    return data === true;
  },
};

Deno.serve(async (req) => {
  const cors = corsHeaders(req.headers.get("Origin"));
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8" } });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return json(405, { error: "Use POST." });

  try {
    const auth = req.headers.get("Authorization") || "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    if (!token) return json(401, { error: "Não autenticado." });
    const body = await req.json().catch(() => ({}));
    const cron = CRON_KEY.length >= 32 && await keyMatches(token, CRON_KEY);
    if (cron) {
      if (body.action !== "sync") return json(403, { error: "O agendamento só sincroniza." });
    } else {
      const { data: { user } } = await db.auth.getUser(token);
      if (!user) return json(401, { error: "Sessão inválida." });
      if (!USER_ID || user.id !== USER_ID) return body.action === "status" ? json(200, { available: false }) : json(403, { error: "Não disponível para esta conta." });
      if (body.action === "sync") return json(403, { error: "Ação do agendamento." });
    }

    const clientId = env("PLUGGY_CLIENT_ID"), clientSecret = env("PLUGGY_CLIENT_SECRET"), itemId = env("PLUGGY_ITEM_ID");
    if (!clientId || !clientSecret || !itemId) return json(200, { available: false });

    // deno-lint-ignore no-explicit-any
    const out: any = await runBankImport({
      action: body.action,
      decisions: body.decisions,
      config: { itemId, accountId: env("PLUGGY_ACCOUNT_ID") || undefined, appAccount: APP_ACCOUNT, enabled: env("BANK_IMPORT_ENABLED") === "true" },
      pluggy: createPluggy({ clientId, clientSecret }),
      store,
    });
    // Só contagens no log; descrição, valor e identificadores ficam de fora.
    if (cron) console.log("bank-import sync:", JSON.stringify({ imported: out.imported ?? 0, waiting: out.waiting ?? 0, renew: out.connection.renew }));
    return json(200, out);
  } catch (e) {
    if (e instanceof BankImportError) return json(e.status, { error: e.message });
    if (e instanceof PluggyError) {
      console.error("bank-import pluggy:", e.status, e.code);
      return json(502, { error: e.message, renew: e.code === "CLIENT_SECRET_EXPIRED" });
    }
    if (e instanceof Error && /conta corrente/.test(e.message)) return json(409, { error: e.message });
    console.error("bank-import:", (e as { code?: string })?.code ?? (e as Error)?.name);
    return json(500, { error: "Erro interno. Tente de novo em instantes." });
  }
});
