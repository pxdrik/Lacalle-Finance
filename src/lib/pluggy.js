// pluggy.js — leitura na Pluggy (Open Finance). Só servidor: recebe as
// credenciais de quem chama. Fora o POST /auth, só faz GET; não há aqui nada
// que mova dinheiro. Nenhum erro carrega credencial, chave ou corpo da resposta.
//
// Docs: docs.pluggy.ai (authentication, items-retrieve, accounts-list,
// transactions-list-by-cursor, rate-limits).
const BASE = "https://api.pluggy.ai";
const MAX_PAGES = 100;
const MAX_WAIT_S = 60;

export class PluggyError extends Error {
  constructor(status, code) {
    super(code === "CLIENT_SECRET_EXPIRED" ? "O Client Secret da Pluggy venceu. Gere outro no Passport e atualize o segredo."
      : status === 429 ? "A Pluggy pediu para esperar (limite de requisições). Tente de novo em um minuto."
        : `A Pluggy respondeu com erro (${status}${code ? `, ${code}` : ""}).`);
    this.status = status;
    this.code = code;
  }
}

export function createPluggy({ clientId, clientSecret, fetch = globalThis.fetch, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  let apiKey = null; // vale 2 h; um objeto destes vive uma chamada só

  async function request(path, init = {}, retried = false) {
    const res = await fetch(BASE + path, { ...init, signal: AbortSignal.timeout(20_000) });
    if (res.status === 429 && !retried) {
      const wait = Number(res.headers.get("RateLimit-Reset") || res.headers.get("Retry-After")) || MAX_WAIT_S;
      await sleep(Math.min(wait, MAX_WAIT_S) * 1000);
      return request(path, init, true);
    }
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      const code = body?.codeDescription;
      throw new PluggyError(res.status, typeof code === "string" && /^[A-Z_]{1,60}$/.test(code) ? code : null);
    }
    return res.json();
  }

  async function get(path) {
    apiKey ??= (await request("/auth", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clientId, clientSecret }) })).apiKey;
    return request(path, { headers: { "X-API-KEY": apiKey } });
  }

  return {
    item: id => get(`/items/${encodeURIComponent(id)}`),
    accounts: async itemId => (await get(`/accounts?itemId=${encodeURIComponent(itemId)}`)).results ?? [],
    /** Todas as transações da conta desde `from`. Página que falha derruba a leitura inteira. */
    async transactions(accountId, from) {
      const all = new Map();
      let query = `?accountId=${encodeURIComponent(accountId)}&dateFrom=${from}`;
      for (let page = 0; page < MAX_PAGES; page++) {
        const body = await get(`/v2/transactions${query}`);
        for (const t of body.results ?? []) all.set(t.id, t);
        if (!body.next) return [...all.values()];
        // `next` é a query pronta; a documentação manda anexar como veio.
        if (!String(body.next).startsWith("?")) throw new PluggyError(502, "BAD_CURSOR");
        query = body.next;
      }
      throw new PluggyError(502, "TOO_MANY_PAGES");
    },
  };
}
