import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { apply, fresh, oldVault, play } from "../netlify/lib/bank.mjs";
import { CODE_FOR, isDiscord, newCode, onDiscord, redeem } from "../netlify/lib/boost.mjs";

function memory() {
  const all = new Map(); let n = 0;
  const wait = () => new Promise((d) => setTimeout(d, Math.random() * 3));
  return {
    all,
    async getWithMetadata(k) { await wait(); const e = all.get(k); return e ? { data: JSON.parse(e.v), etag: e.etag, metadata: {} } : null; },
    async get(k) { return (await this.getWithMetadata(k))?.data ?? null; },
    async setJSON(k, v, o = {}) { await wait(); const e = all.get(k); if (o.onlyIfNew && e || o.onlyIfMatch && e?.etag !== o.onlyIfMatch) return { modified: false }; all.set(k, { v: JSON.stringify(v), etag: String(++n) }); return { modified: true }; },
    async delete(k) { all.delete(k); },
  };
}
const make = () => { const w = { t: 1e12, now: () => w.t, store: memory() }; w.bank = { store: memory(), importOld: async () => ({ $: 100, "c.party": 1, "w.party": 1 }), now: w.now }; return w; };
const have = async (w, id) => (await play(w.bank, { id }, "", [])).have.split(";");
const BOOSTER = "123456789", env = { guild: "77777", register: async () => {}, memberOf: async () => ({ premium_since: null }) };
const typed = (code, member = {}, more = {}) => ({ type: 2, guild_id: "77777", data: { name: "boost", options: [{ name: "code", value: code }] }, member: { user: { id: BOOSTER }, premium_since: "2027-01-01T00:00:00Z", ...member }, ...more });

test("nobody can buy, find or bring along the crown", () => {
  const d = { ...fresh(), have: { $: 1e6 } };
  for (const op of ["get boost", "buy boost", "found boost", "wear boost"]) assert.equal(apply(d, op), false, op);
  assert.deepEqual(oldVault("1;x;c.boost=1;w.boost=1;$=5"), { $: 5 });
});
test("a booster types the code and can wear the crown", async () => {
  const w = make(), { code } = await newCode(w, { id: "A" }); assert.match(code, /^[A-Z2-9]{6}$/);
  const { data } = await onDiscord(w, env, typed(` ${code.slice(0, 3)}-${code.slice(3).toLowerCase()} `)); assert.match(data.content, /Thank you/); assert.equal(data.flags, 64);
  assert((await have(w, "A")).includes("c.boost=1")); assert((await have(w, "A")).includes("$=100"));
  const after = (await play(w.bank, { id: "A" }, "aaaaaaaa", ["wear boost"])).have.split(";"); assert(after.includes("w.boost=1") && !after.includes("w.party=1"));
  assert(!(await play(w.bank, { id: "A" }, "bbbbbbbb", ["wear party"])).have.includes("w.boost")); assert.deepEqual(await newCode(w, { id: "A" }), { done: true });
  assert.match((await onDiscord(w, env, typed(code))).data.content, /wrong or too old/);
});
test("not without a boost, and not from another server", async () => {
  const w = make(), { code } = await newCode(w, { id: "A" });
  for (const m of [typed(code, { premium_since: null }), typed(code, { premium_since: undefined }), typed(code, {}, { guild_id: "66666" }), typed(code, {}, { member: undefined }), typed("ABCDEF"), typed(""), { type: 3 }, {}]) await onDiscord(w, env, m);
  assert(!(await have(w, "A")).includes("c.boost=1"));
  await onDiscord(w, { ...env, memberOf: async () => ({ premium_since: "2027" }) }, typed(code, { premium_since: undefined })); assert((await have(w, "A")).includes("c.boost=1"));
});
test("a code gets old, and a new one replaces it", async () => {
  const w = make(), one = await newCode(w, { id: "A" }); w.t += 1000; assert.equal((await newCode(w, { id: "A" })).code, one.code);
  w.t += CODE_FOR * .6; const two = await newCode(w, { id: "A" }); assert.notEqual(two.code, one.code); assert.match(await redeem(w, BOOSTER, one.code), /wrong/);
  w.t += CODE_FOR; assert.match(await redeem(w, BOOSTER, two.code), /wrong/);
});
test("one boost is enough for two devices and no more, also all at once", async () => {
  const w = make(), ids = ["A", "B", "C", "D"], codes = []; for (const id of ids) codes.push((await newCode(w, { id })).code);
  await Promise.all(codes.map((c) => redeem(w, BOOSTER, c))); let n = 0; for (const id of ids) n += (await have(w, id)).includes("c.boost=1"); assert.equal(n, 2);
});
test("it also reaches a player who moved to their Meta account", async () => {
  const w = make(), { code } = await newCode(w, { id: "A" }); await w.bank.store.setJSON("player/A", { ...fresh(), movedTo: "meta/9" }); await w.bank.store.setJSON("meta/9", { ...fresh(), have: { $: 7 } });
  assert.match(await redeem(w, BOOSTER, code), /Thank/); assert.deepEqual((await w.bank.store.get("meta/9")).have, { $: 7, "c.boost": 1 });
});
test("only Discord's own messages count", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519"), key = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex"), now = 1.8e12, time = String(now / 1000), text = '{"type":1}', s = sign(null, Buffer.from(time + text), privateKey).toString("hex");
  assert(isDiscord(key, s, time, text, now)); assert(!isDiscord(key, s, time, text + " ", now)); assert(!isDiscord(key, s, time, text, now + 1e6)); assert(!isDiscord(key, null, time, text, now)); assert(!isDiscord(undefined, s, time, text, now)); assert(!isDiscord("ab".repeat(32), s, time, text, now));
});
test("the hello from Discord adds the command", async () => { let app; assert.deepEqual(await onDiscord({}, { ...env, register: async (a) => { app = a; } }, { type: 1, application_id: "5" }), { type: 1 }); assert.equal(app, "5"); });
