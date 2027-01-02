// The bank behind the game: coins, stash and cosmetics of every player. A game only says WHAT happened ("bought a knife").
// What that costs, and whether it is possible, is decided here, so a modified game can not make coins or things up.
// What this can not see is the round itself. A game could claim loot that nobody carried out, so that has limits.
import PRICES from "./prices.mjs";

export { PRICES };
const { gear, loot, cosmetics, rewards, packs } = PRICES;
const slotOf = Object.fromEntries(Object.entries(cosmetics).flatMap(([slot, all]) => Object.keys(all).map((id) => [id, slot])));
const rewardSlot = Object.fromEntries(Object.entries(rewards).flatMap(([slot, all]) => all.map((id) => [id, slot])));
const placeOf = { ...slotOf, ...rewardSlot };       // where each cosmetic is worn, bought or given
const inPlace = (slot) => [...Object.keys(cosmetics[slot] ?? {}), ...(rewards[slot] ?? [])];
const own = (table, key) => Object.hasOwn(table, key);

export const MOST_OPS = 100;
const DAY = 24 * 3600e3, SPELL = 10 * 60e3;
export const LIMITS = { dayCoins: 15000, spellCoins: 5000, spellThings: 60 };     // of loot, for each player

export const fresh = () => ({ version: 0, have: {}, batches: [], paid: [], loot: null });
const count = (doc, key) => doc.have[key] ?? 0;
function add(doc, key, n) {
  const now = count(doc, key) + n;
  if (now > 0) doc.have[key] = Math.min(now, 1e9); else delete doc.have[key];
}

// Loot that the game says was found. False when it is more than anyone could carry out.
function allowed(doc, worth, now) {
  const l = doc.loot ??= { day: now, dayCoins: 0, spell: now, spellCoins: 0, things: 0 };
  if (now - l.day >= DAY) { l.day = now; l.dayCoins = 0; }
  if (now - l.spell >= SPELL) { l.spell = now; l.spellCoins = l.things = 0; }
  if (l.dayCoins + worth > LIMITS.dayCoins || l.spellCoins + worth > LIMITS.spellCoins || l.things + 1 > LIMITS.spellThings) return false;
  l.dayCoins += worth; l.spellCoins += worth; l.things++;
  return true;
}

// Does one thing. False if it is not possible, and then nothing changes.
export function apply(doc, op, now = Date.now()) {
  const cut = op.indexOf(" "), what = op.slice(0, cut), kind = op.slice(cut + 1);
  const take = (key) => count(doc, key) > 0 && (add(doc, key, -1), true);
  const pay = (cost) => count(doc, "$") >= cost && (add(doc, "$", -cost), true);
  switch (what) {
    case "buy": if (!own(gear, kind) || !pay(gear[kind])) return false; add(doc, kind, 1); return true;
    case "found": if (!own(loot, kind) || !allowed(doc, loot[kind], now)) return false; add(doc, kind, 1); return true;      // into the stash
    case "scrap": if (!own(loot, kind) || !loot[kind] || !allowed(doc, loot[kind], now)) return false; add(doc, "$", loot[kind]); return true;   // found and sold at once
    case "sell": if (!own(loot, kind) || !loot[kind] || !take(kind)) return false; add(doc, "$", loot[kind]); return true;       // out of the stash
    case "risk": if (!own(gear, kind) || !take(kind)) return false; add(doc, "r." + kind, 1); return true;                       // into a round
    case "back": if (!own(gear, kind) || !take("r." + kind)) return false; add(doc, kind, 1); return true;                       // and out of it
    case "get": if (!own(slotOf, kind) || count(doc, "c." + kind) || !pay(cosmetics[slotOf[kind]][kind])) return false; add(doc, "c." + kind, 1); return true;
    case "wear":
      if (!own(placeOf, kind) || !count(doc, "c." + kind)) return false;
      for (const id of inPlace(placeOf[kind])) delete doc.have["w." + id];
      doc.have["w." + kind] = 1;
      return true;
    case "bare": if (!own(placeOf, kind)) return false; delete doc.have["w." + kind]; return true;
    default: return false;
  }
}

// What the game itself kept at LootLocker before there was a bank: "<version>;<batch>;gold=2;$=250".
export function oldVault(text) {
  const have = {};
  for (const part of String(text ?? "").split(";").slice(2)) {
    const cut = part.lastIndexOf("="), key = part.slice(0, cut), n = Number(part.slice(cut + 1));
    const known = key === "$" || own(gear, key) || own(loot, key) || ((key.startsWith("c.") || key.startsWith("w.")) && own(slotOf, key.slice(2)));
    if (cut > 0 && known && Number.isSafeInteger(n) && n > 0) have[key] = key[1] === "." ? 1 : Math.min(n, 1e9);
  }
  return have;
}

// Every change reads the newest state and only writes if nobody else has written since.
async function change(store, key, edit) {
  for (let i = 0; i < 8; i++) {
    const found = await store.getWithMetadata(key, { type: "json", consistency: "strong" });
    const doc = found?.data ?? null;
    const next = await edit(doc && structuredClone(doc));
    if (!next) return doc;
    const { modified } = await store.setJSON(key, next, found ? { onlyIfMatch: found.etag } : { onlyIfNew: true });
    if (modified) return next;
    await new Promise((done) => setTimeout(done, 20 + Math.random() * 80 * (i + 1)));
  }
  throw new Error("Too busy");
}

// A player's own document, or the one of their Meta account once that is known: then a new headset has everything too.
const playerKey = (player) => "player/" + player, metaKey = (user) => "meta/" + user;
async function open(store, player, importOld) {
  const key = playerKey(player.id);
  const doc = await change(store, key, async (doc) => doc ? null : { ...fresh(), have: await importOld(player) });
  return doc.movedTo ?? key;
}

const view = (doc) => ({ version: doc.version, have: Object.entries(doc.have).filter(([k]) => !k.startsWith("r.")).map(([k, n]) => `${k}=${n}`).join(";") });

/** Does a batch of things, once, however often it is sent. Without a batch it only reads. */
export async function play({ store, importOld, now = Date.now }, player, batch, ops) {
  for (let i = 0; i < 3; i++) {
    const key = await open(store, player, importOld);
    let refused = [], moved = false;
    const doc = await change(store, key, (doc) => {
      refused = []; moved = false;
      if (!doc) return fresh();
      if (doc.movedTo) { moved = true; return null; }
      if (!ops.length || doc.batches.includes(batch)) return null;
      ops.forEach((op, n) => { if (!apply(doc, op, now())) refused.push(n); });
      doc.batches = [...doc.batches, batch].slice(-50);
      doc.version++;
      return doc;
    });
    if (!moved) return { ...view(doc), refused };
  }
  throw new Error("Too busy");
}

/** Gives a player a reward that is not for sale, once. They must have been here before, so that what they had is not lost. */
export async function give({ store }, playerId, id) {
  if (!own(rewardSlot, id)) throw new Error("Not a reward: " + id);
  let key = playerKey(playerId);
  for (let i = 0; i < 3; i++) {
    let moved = null, missing = false;
    await change(store, key, (doc) => {
      moved = null; missing = !doc;
      if (!doc) return null;
      if (doc.movedTo) { moved = doc.movedTo; return null; }
      if (count(doc, "c." + id)) return null;
      doc.have["c." + id] = 1;
      doc.version++;
      return doc;
    });
    if (missing) return false;
    if (!moved) return true;
    key = moved;
  }
  throw new Error("Too busy");
}

const isMove = (id) => id.startsWith("move ");
async function credit(store, key, id, have, batches = []) {
  await change(store, key, (doc) => {
    doc ??= fresh();
    if (doc.paid.includes(id)) return null;
    for (const [what, n] of Object.entries(have)) if (what[1] === "." && (what[0] === "c" || what[0] === "w")) doc.have[what] = 1; else add(doc, what, n);
    // A move must never be forgotten, or it could happen again.
    doc.paid = [...doc.paid.filter(isMove), ...doc.paid.filter((x) => !isMove(x)).slice(-500), id];
    doc.batches = [...batches, ...doc.batches].slice(-50);
    doc.version++;
    return doc;
  });
}

// From now on this player uses the document of the Meta account. What they had comes along, once.
async function join(store, player, user, importOld) {
  const key = metaKey(user);
  await open(store, player, importOld);
  const mine = await change(store, playerKey(player.id), (doc) => doc.movedTo === key ? null : { ...doc, movedTo: key, from: doc.movedTo ? doc.from : doc.have, fromKey: doc.movedTo ? doc.fromKey : key, have: {} });
  // Only into the first Meta account that they came with. Somebody else on the same headset has their own.
  if (mine.fromKey === key) {
    // Two things worn in the same place: what the Meta account wears stays.
    const from = { ...mine.from };
    const there = await store.get(key, { type: "json", consistency: "strong" });
    if (there) for (const k of Object.keys(from)) if (k.startsWith("w.")) delete from[k];
    await credit(store, key, "move " + player.id, from, mine.batches);
  }
  return key;
}

/**
 * Turns everything that this Meta account has paid for and not used yet into coins. Meta is asked about all of it: the
 * game only says who it is, with a proof from Meta. Safe to call again at any time, also after a crash halfway.
 */
export async function claim({ store, meta, importOld, now = Date.now }, player, user, nonce) {
  if (!await meta.isReally(user, nonce)) return null;
  const key = await join(store, player, user, importOld);
  const prefix = `purchase/${user}/`, seen = new Set();
  let coins = 0;
  const finish = async (id, sku) => {
    await credit(store, key, id, { $: packs[sku] });
    await store.setJSON(id, { sku, state: "done", at: now() });
    coins += packs[sku];
  };
  // Listed first: a claim that starts while this runs must not look like one that was left behind.
  const left = (await store.list({ prefix })).blobs.map((b) => b.key);
  for (const { id: number, grant_time, item } of await meta.purchases(user)) {
    const sku = item?.sku;
    if (!own(packs, sku ?? "")) continue;
    const id = `${prefix}${number}-${grant_time}`;
    seen.add(id);
    const { modified: isNew } = await store.setJSON(id, { sku, state: "open", at: now() }, { onlyIfNew: true });
    const before = isNew ? null : await store.get(id, { type: "json", consistency: "strong" });
    // true: used up just now. false: Meta says no. null: no answer, so look again next time.
    const used = await meta.consume(user, sku);
    if (used && before?.state !== "done") await finish(id, sku);
    else if (used === false && isNew) await store.delete(id);
  }
  // Used up at Meta, but the coins never arrived.
  for (const id of left) {
    if (seen.has(id)) continue;
    const one = await store.get(id, { type: "json", consistency: "strong" });
    if (one?.state === "open" && now() - one.at > 60e3 && own(packs, one.sku)) await finish(id, one.sku);
  }
  const doc = await store.get(key, { type: "json", consistency: "strong" });
  return { ...view(doc ?? fresh()), coins };
}
