// The two services that the bank asks: LootLocker says who a player is, Meta says what they paid for.
// Meta's app secret is only in Netlify's environment variables META_APP_ID and META_APP_SECRET. It must never be in this
// repository or in the game.
import { getStore } from "@netlify/blobs";
import { oldVault } from "./bank.mjs";

const LOOTLOCKER = "https://api.lootlocker.com/game/", META = "https://graph.oculus.com/";

// Accounts made before this moment bring along what the game had saved by itself. Newer ones start empty, because anybody
// can write anything into that old place.
const OLD_UNTIL = Date.parse(process.env.BANK_OLD_UNTIL || "2027-01-10T00:00:00Z");

async function lootlocker(token, path) {
  const response = await fetch(LOOTLOCKER + path, { headers: { "x-session-token": token, "LL-Version": "2021-03-01" }, signal: AbortSignal.timeout(6000) });
  if ([401, 403, 404].includes(response.status)) return null;
  if (!response.ok) throw new Error(`LootLocker ${response.status}`);
  return response.json();
}

/** Who the session belongs to, or null. */
export async function whoIs(token) {
  if (typeof token !== "string" || !/^[\w.-]{10,200}$/.test(token)) return null;
  const info = (await lootlocker(token, "player/hazy-hammock/v1/info"))?.info;
  const one = Array.isArray(info) ? info[0] : info;
  return /^[0-9A-Za-z]{26}$/.test(one?.id ?? "") ? { id: one.id, since: Date.parse(one.created_at), token } : null;
}

/** The old vault's text in LootLocker's answer, or undefined when it says that there is none. Throws when it is unclear. */
export function oldEntry(answer) {
  // With nothing saved the list is null, and the total 0.
  const list = answer.entries === null && answer.pagination?.total === 0 ? [] : answer.entries;
  if (!Array.isArray(list)) throw new Error("LootLocker's answer about the old vault has " + Object.keys(answer).join());
  const entry = list.find((e) => e.key === "vault");
  if (entry && typeof entry.value !== "string") throw new Error("LootLocker's old vault is not text");
  return entry?.value;
}

// Only happens once for each player. So when an answer makes no sense this fails, and the game asks again later, instead
// of starting with nothing.
async function importOld(player) {
  if (!Number.isFinite(player.since)) throw new Error("LootLocker does not say how old the account is");
  if (player.since >= OLD_UNTIL) return {};
  const answer = await lootlocker(player.token, "metadata/source/self/id/self?key=vault&ignore_files=false");
  if (!answer) return {};
  return oldVault(oldEntry(answer));
}

export const metaIsSet = () => Boolean(process.env.META_APP_ID && process.env.META_APP_SECRET);
const appToken = () => `OC|${process.env.META_APP_ID}|${process.env.META_APP_SECRET}`;

async function ask(path, method, fields) {
  const body = new URLSearchParams({ access_token: appToken(), ...fields });
  const response = await fetch(META + path + (method === "GET" ? "?" + body : ""), { method, body: method === "GET" ? undefined : body, signal: AbortSignal.timeout(8000) });
  const answer = await response.json().catch(() => null);
  return { status: response.status, ok: response.ok, answer };
}

const app = () => process.env.META_APP_ID;
const meta = {
  async isReally(user, nonce) {
    const { ok, status, answer } = await ask("user_nonce_validate", "POST", { nonce, user_id: user });
    if (!ok && status >= 500) throw new Error(`Meta ${status}`);
    if (!ok) console.error("Meta nonce", status, answer?.error?.message);
    return ok && answer?.is_valid === true;
  },
  async purchases(user) {
    const all = [];
    let after = "";
    for (let page = 0; page < 10; page++) {
      const { ok, status, answer } = await ask(`${app()}/viewer_purchases`, "GET", { user_id: user, fields: "id,grant_time,expiration_time,item{sku}", ...(after && { after }) });
      if (!ok || !Array.isArray(answer?.data)) throw new Error(`Meta purchases ${status} ${answer?.error?.message ?? ""}`);
      all.push(...answer.data);
      after = answer.paging?.next ? answer.paging.cursors?.after : "";
      if (!after) return all;
    }
    // Half a list would look like purchases that are gone.
    throw new Error("Meta purchases: too many");
  },
  async consume(user, sku) {
    try {
      const { ok, status, answer } = await ask(`${app()}/consume_entitlement`, "POST", { user_id: user, sku });
      if (ok && typeof answer?.success === "boolean") return answer.success;
      console.error("Meta consume", status, answer?.error?.message);
      return status >= 400 && status < 500 ? false : null;
    } catch (error) {
      console.error("Meta consume", error.message);
      return null;
    }
  },
};

export const world = () => ({ store: getStore("bank"), importOld, meta });

export const answer = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/** The game's message, or null. */
export async function read(request) {
  const text = await request.text();
  if (text.length > 12000) return null;
  try { const body = JSON.parse(text); return body && typeof body === "object" ? body : null; } catch { return null; }
}
