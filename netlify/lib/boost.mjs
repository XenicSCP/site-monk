// The crystal crown for people who boost the Discord server. The game shows a code, the booster types /boost with that code
// in the server, and Discord itself says whether they boost. So neither the game nor the player can make it up.
import { createPublicKey, randomInt, verify } from "node:crypto";
import { give, play } from "./bank.mjs";

export const REWARD = "boost";
const LETTERS = "ABCDEFGHJKLMNPQRTUVWXYZ2346789";       // none that look alike
export const CODE_FOR = 10 * 60e3, MOST_PLAYERS = 2;     // somebody can have a headset and a PC

const strong = { type: "json", consistency: "strong" };
const codeKey = (code) => "code/" + code, askedKey = (player) => "asked/" + player, whoKey = (user) => "discord/" + user;

/** A code for this player. The same one again while it is still good for a while. */
export async function newCode({ bank, store, now = Date.now }, player) {
  // Makes sure that the bank knows the player, because Discord's message comes without the game's login.
  const { have } = await play(bank, player, "", []);
  if (have.split(";").includes(`c.${REWARD}=1`)) return { done: true };
  const last = await store.get(askedKey(player.id), strong);
  if (last && now() - last.at < CODE_FOR / 2) return { code: last.code, seconds: Math.floor((last.at + CODE_FOR - now()) / 1000) };
  for (let i = 0; i < 5; i++) {
    const code = Array.from({ length: 6 }, () => LETTERS[randomInt(LETTERS.length)]).join(""), at = now();
    const old = await store.get(codeKey(code), strong);
    if (old && now() - old.at < CODE_FOR) continue;
    await store.setJSON(codeKey(code), { player: player.id, at });
    await store.setJSON(askedKey(player.id), { code, at });
    if (last) await store.delete(codeKey(last.code));
    return { code, seconds: CODE_FOR / 1000 };
  }
  throw new Error("No free code");
}

/** Someone who boosts typed a code. Says what to answer them. */
export async function redeem({ bank, store, now = Date.now }, user, typed) {
  const code = String(typed ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const found = code.length === 6 ? await store.get(codeKey(code), strong) : null;
  if (!found || now() - found.at >= CODE_FOR) return "That code is wrong or too old. Open the HATS tab on a wardrobe in the game and use the code that it shows now.";
  // Reads and writes only if nobody else wrote in between, so that many at once do not get more than they should.
  let full = false;
  for (let i = 0; ; i++) {
    if (i === 8) throw new Error("Too busy");
    const at = await store.getWithMetadata(whoKey(user), strong), players = at?.data?.players ?? [];
    if (players.includes(found.player)) break;
    if (players.length >= MOST_PLAYERS) { full = true; break; }
    const { modified } = await store.setJSON(whoKey(user), { players: [...players, found.player] }, at ? { onlyIfMatch: at.etag } : { onlyIfNew: true });
    if (modified) break;
  }
  if (full) return `Your boost has already unlocked the crown on ${MOST_PLAYERS} devices, and that is the most.`;
  if (!await give(bank, found.player, REWARD)) return "The game has no account for that code yet. Start the game again and use a new code.";
  await store.delete(codeKey(code));
  return "Thank you for boosting! The crystal crown is yours now. Look at the HATS tab on a wardrobe in the game.";
}

/** Whether Discord sent this, signed with the key of our app. */
export function isDiscord(publicKey, signature, time, text, now = Date.now()) {
  if (!/^[0-9a-f]{64}$/i.test(publicKey ?? "") || !/^[0-9a-f]{128}$/i.test(signature ?? "") || !/^\d{1,12}$/.test(time ?? "")) return false;
  if (Math.abs(now / 1000 - Number(time)) > 300) return false;
  const key = createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(publicKey, "hex")]), format: "der", type: "spki" });
  return verify(null, Buffer.from(time + text), key, Buffer.from(signature, "hex"));
}

export const COMMAND = {
  name: "boost", description: "Unlock the crystal crown in SCP: Monk, for boosting this server", type: 1,
  options: [{ name: "code", description: "The code on the HATS tab of a wardrobe in the game", type: 3, required: true, min_length: 6, max_length: 10 }],
};

const say = (content) => ({ type: 4, data: { content, flags: 64, allowed_mentions: { parse: [] } } });     // 64: only they see it

/** Discord's message in, our answer out. */
export async function onDiscord(world, { guild, register, memberOf }, message) {
  if (message?.type === 1) { await register(message.application_id); return { type: 1 }; }
  if (message?.type !== 2 || message.data?.name !== COMMAND.name) return say("I don't know that command.");
  let member = message.member;
  const user = member?.user?.id;
  if (message.guild_id !== guild || !/^\d{5,25}$/.test(user ?? "")) return say("This only works in the SCP: Monk server.");
  if (member.premium_since === undefined) member = await memberOf(user);
  if (!member?.premium_since) return say("The crystal crown is for people who boost this server, and I can't see a boost from you. If you have just boosted, try again in a minute.");
  return say(await redeem(world, user, message.data.options?.find((o) => o.name === "code")?.value));
}
