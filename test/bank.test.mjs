import test from "node:test";
import assert from "node:assert/strict";
import { LIMITS, PRICES, apply, claim, fresh, oldVault, play } from "../netlify/lib/bank.mjs";
import { oldEntry } from "../netlify/lib/outside.mjs";

// Netlify's storage, in memory, with the same conditional writes.
function memory() {
  const all = new Map(); let n = 0;
  const wait = () => new Promise((d) => setTimeout(d, Math.random() * 3));
  return {
    all,
    async getWithMetadata(k) { await wait(); const e = all.get(k); return e ? { data: JSON.parse(e.v), etag: e.etag, metadata: {} } : null; },
    async get(k) { return (await this.getWithMetadata(k))?.data ?? null; },
    async setJSON(k, v, o = {}) { await wait(); const e = all.get(k); if (o.onlyIfNew && e || o.onlyIfMatch && e?.etag !== o.onlyIfMatch) return { modified: false }; all.set(k, { v: JSON.stringify(v), etag: String(++n) }); return { modified: true, etag: String(n) }; },
    async delete(k) { all.delete(k); },
    async list({ prefix }) { return { blobs: [...all.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }; },
  };
}
// Meta's store: one unused purchase per pack and person.
function shop() {
  let n = 100; const open = [];
  return {
    open, mode: "ok",
    buy(user, sku) { open.push({ user, id: String(++n), grant_time: n, item: { sku } }); },
    async isReally(user, nonce) { return nonce === "proof" + user; },
    async purchases(user) { return open.filter((p) => p.user === user).map(({ user: _, ...p }) => p); },
    async consume(user, sku) {
      if (this.mode === "down") return null;
      const i = open.findIndex((p) => p.user === user && p.item.sku === sku);
      if (i < 0) return false;
      open.splice(i, 1);
      if (this.mode === "lost") return null;
      if (this.mode === "crash") throw new Error("crash");
      return true;
    },
  };
}
const make = (old = {}) => { const w = { store: memory(), meta: shop(), importOld: async (p) => old[p.id] ?? {}, t: 1e9, now: () => w.t }; return w; };
const A = { id: "A" }, B = { id: "B" };
const has = (r) => Object.fromEntries(r.have.split(";").filter(Boolean).map((x) => x.split("=")).map(([k, n]) => [k, +n]));

test("the server sets the price and refuses what is not possible", () => {
  const d = { ...fresh(), have: { $: 500 } };
  assert(apply(d, "buy knife")); assert.deepEqual(d.have, { $: 200, knife: 1 });
  for (const bad of ["buy knife", "buy crown", "get crown", "sell gold", "back knife", "wear crown", "$ 5", "found $", "found knife", "scrap bag", "sell bag", "buy toString", "get constructor", "found __proto__", "", "buy"]) { const b = structuredClone(d); assert.equal(apply(d, bad), false, bad); assert.deepEqual(d, b, bad); }
});
test("gear goes into a round and comes back once", () => {
  const d = { ...fresh(), have: { knife: 1 } };
  assert(apply(d, "risk knife")); assert(!apply(d, "risk knife")); assert(apply(d, "back knife")); assert(!apply(d, "back knife")); assert.deepEqual(d.have, { knife: 1 });
});
test("cosmetics: once each, one worn in each place", () => {
  const d = { ...fresh(), have: { $: 5000 } };
  assert(apply(d, "get crown")); assert(!apply(d, "get crown")); assert(apply(d, "get party")); assert(apply(d, "wear crown")); assert(apply(d, "wear party"));
  assert.deepEqual(d.have, { $: 1800, "c.crown": 1, "c.party": 1, "w.party": 1 }); assert(apply(d, "bare party")); assert(!d.have["w.party"]);
});
test("made-up loot has limits", () => {
  const d = fresh(); let t = 1e9;
  for (let i = 0; i < 5000; i++) { apply(d, "scrap diamond", t); t += 1000; }
  assert(d.have.$ <= LIMITS.dayCoins); const b = d.have.$; t += 24 * 3600e3; assert(apply(d, "scrap diamond", t)); assert(d.have.$ > b);
});
test("the old vault is read, without nonsense", () => assert.deepEqual(oldVault("7;abc;gold=2;$=9993949;c.crown=3;w.crown=1;c.evil=1;x=5;knife=-2"), { gold: 2, $: 9993949, "c.crown": 1, "w.crown": 1 }));
test("what was there before comes along once", async () => {
  const w = make({ A: { $: 1900, "c.crown": 1 } });
  assert.deepEqual(has(await play(w, A, "", [])), { $: 1900, "c.crown": 1 });
  await play(w, A, "aaaaaaaa", ["buy knife"]); assert.deepEqual(has(await play(w, A, "", [])), { $: 1600, "c.crown": 1, knife: 1 });
});
test("a batch counts once, also when sent many times at once", async () => {
  const w = make({ A: { $: 1000 } });
  await Promise.all(Array.from({ length: 5 }, () => play(w, A, "aaaaaaaa", ["buy knife"])));
  const r = await play(w, A, "bbbbbbbb", ["buy knife", "buy revolver", "buy knife"]); assert.deepEqual(has(r), { $: 100, knife: 3 }); assert.deepEqual(r.refused, [1]);
});
test("no proof, no coins", async () => { const w = make(); w.meta.buy("1", "coins_1000"); assert.equal(await claim(w, A, "1", "proof2"), null); assert.equal(w.meta.open.length, 1); });
test("nothing paid, nothing given", async () => { const w = make(); assert.equal((await claim(w, A, "1", "proof1")).coins, 0); w.meta.buy("1", "something_else"); assert.equal((await claim(w, A, "1", "proof1")).coins, 0); });
test("a pack gives its coins once, also when claimed many times at once and by two games", async () => {
  const w = make({ A: { $: 50 } }); w.meta.buy("1", "coins_2750");
  await Promise.all([A, A, B, A, B].map((p) => claim(w, p, "1", "proof1"))); w.t += 1e7;
  const r = await claim(w, A, "1", "proof1"); assert.deepEqual(has(r), { $: 2800 });
  w.meta.buy("1", "coins_2750"); assert.equal(has(await claim(w, B, "1", "proof1")).$, 5550);
});
for (const mode of ["lost", "crash"]) test(`paid coins arrive later after: ${mode}`, async () => {
  const w = make(); w.meta.buy("1", "coins_1000"); w.meta.mode = mode;
  await claim(w, A, "1", "proof1").catch(() => {}); w.meta.mode = "ok";
  assert.equal((await claim(w, A, "1", "proof1")).coins, 0); w.t += 120e3;
  assert.equal((await claim(w, A, "1", "proof1")).coins, 1000); assert.equal((await claim(w, A, "1", "proof1")).coins, 0);
});
test("Meta is down: nothing is lost", async () => { const w = make(); w.meta.buy("1", "coins_1000"); w.meta.mode = "down"; assert.equal((await claim(w, A, "1", "proof1")).coins, 0); w.meta.mode = "ok"; w.t += 1e6; assert.equal((await claim(w, A, "1", "proof1")).coins, 1000); });
test("a new headset has everything of the Meta account, and nothing counts twice", async () => {
  const w = make({ A: { $: 100, "c.crown": 1, "w.crown": 1 }, B: { $: 7, gold: 1, "w.party": 1, "c.party": 1 } });
  await play(w, A, "aaaaaaaa", []); await claim(w, A, "1", "proof1"); await claim(w, B, "1", "proof1"); await claim(w, A, "1", "proof1");
  const r = has(await play(w, B, "", [])); assert.deepEqual(r, { $: 107, gold: 1, "c.crown": 1, "w.crown": 1, "c.party": 1 }); assert.deepEqual(has(await play(w, A, "", [])), r);
});
test("another Meta account on the same headset has its own things", async () => {
  const w = make({ A: { $: 100 } }); await claim(w, A, "1", "proof1"); assert.deepEqual(has(await claim(w, A, "2", "proof2")), {});
  assert.deepEqual(has(await play(w, A, "", [])), {}); assert.deepEqual(has(await claim(w, A, "1", "proof1")), { $: 100 });
});
test("a batch sent again after the move does not count twice", async () => { const w = make({ A: { $: 1000 } }); await play(w, A, "aaaaaaaa", ["buy knife"]); await claim(w, A, "1", "proof1"); assert.deepEqual(has(await play(w, A, "aaaaaaaa", ["buy knife"])), { $: 700, knife: 1 }); });
test("every pack has coins", () => { for (const n of Object.values(PRICES.packs)) assert(Number.isInteger(n) && n > 0); });

test("LootLocker's answers about the old vault", () => {
  assert.equal(oldEntry({ entries: null, pagination: { total: 0 } }), undefined);
  assert.equal(oldEntry({ entries: [{ key: "vault", value: "3;a;$=5" }], pagination: { total: 1 } }), "3;a;$=5");
  assert.throws(() => oldEntry({ entries: null }));
  assert.throws(() => oldEntry({ message: "slow down" }));
  assert.throws(() => oldEntry({ entries: [{ key: "vault", value: 5 }] }));
});
