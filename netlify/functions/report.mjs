// Passes reports from the game on to the team's Discord. The webhook's address is a secret, so it is only in Netlify's
// environment variable DISCORD_REPORT_WEBHOOK and never in this repository or in the game.
// LootLocker says who is reporting and who is reported, so the names can not be made up.
import { getStore } from "@netlify/blobs";

const API = "https://api.lootlocker.com/game/";
const REASONS = ["Cheating", "Hate speech", "Toxic"];
const ULID = /^[0-9A-Za-z]{26}$/;
const AGAIN_AFTER = 10 * 60 * 1000;     // the same player about the same player
const MOST_PER_DAY = 20;

const answer = (status, message) => new Response(JSON.stringify({ message }), { status, headers: { "content-type": "application/json" } });

let refusal = "";     // why LootLocker said no

async function lootlocker(token, path, body) {
  const response = await fetch(API + path, {
    method: body ? "POST" : "GET",
    headers: { "x-session-token": token, "LL-Version": "2021-03-01", "content-type": "application/json", accept: "application/json", "user-agent": "site-monk-reports/1.0" },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(6000),
  });
  if (response.status === 401 || response.status === 403) {
    console.error("LootLocker", response.status, response.headers.get("server"), (await response.text()).slice(0, 300));
    refusal = `${response.status} ${response.headers.get("server")} ${response.headers.get("content-type")}`;
    return null;
  }
  if (!response.ok) throw new Error(`LootLocker ${response.status}`);
  return (await response.json()).info?.[0] ?? null;
}

// No markdown, links or mentions from a player's name.
const plain = (text, longest) => String(text ?? "").replace(/[^\p{L}\p{N} ._-]/gu, "").trim().slice(0, longest) || "unknown";
const person = (info) => `**${plain(info.name, 24)}**\nID \`${plain(info.public_uid, 24)}\``;

// Counts in Netlify's own storage. When that is away, a report still arrives.
async function limited(from, about) {
  try {
    const store = getStore("reports"), now = Date.now(), pair = `pair/${from}/${about}`, day = `day/${from}/${new Date().toISOString().slice(0, 10)}`;
    if (now - Number(await store.get(pair) ?? 0) < AGAIN_AFTER) return 409;
    const count = Number(await store.get(day) ?? 0);
    if (count >= MOST_PER_DAY) return 429;
    return { done: () => Promise.all([store.set(pair, String(now)), store.set(day, String(count + 1))]).catch(() => {}) };
  } catch (error) {
    console.error("No storage", error.message);
    return { done: () => {} };
  }
}

export default async (request) => {
  if (request.method !== "POST") return answer(405, "Only for the game");
  const webhook = process.env.DISCORD_REPORT_WEBHOOK ?? "";
  if (!/^https:\/\/(\w+\.)?discord(app)?\.com\/api\/webhooks\//.test(webhook)) return answer(503, "Reports are not set up");

  const text = await request.text();
  if (text.length > 4000) return answer(413, "Too long");
  let report;
  try { report = JSON.parse(text); } catch { return answer(400, "Not a report"); }
  if (!report || typeof report.token !== "string" || !/^[\w.-]{10,200}$/.test(report.token) || !REASONS.includes(report.reason)) return answer(400, "Not a report");
  if (report.player && !ULID.test(report.player)) return answer(400, "Not a report");

  try {
    const from = await lootlocker(report.token, "player/hazy-hammock/v1/info");
    if (!from) return answer(401, `Not logged in (${refusal})`);
    // A game that could not prove who it is has no account here, and only gets the name that it shows.
    const about = report.player ? await lootlocker(report.token, "player/hazy-hammock/v1/info", { player_id: [report.player], player_legacy_id: [], player_public_uid: [] }) : null;
    if (report.player && !about) return answer(422, "No such player");
    if (about && about.id === from.id) return answer(400, "Not a report");

    const limit = await limited(from.id, about?.id ?? "name-" + encodeURIComponent(plain(report.playerName, 24)));
    if (typeof limit === "number") return answer(limit, "Too many reports");

    const sent = await fetch(webhook, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        username: "SITE: MONK reports",
        allowed_mentions: { parse: [] },
        embeds: [{
          title: `Player reported: ${report.reason}`,
          color: 0xff7a1a,
          fields: [
            { name: "Reported player", value: about ? person(about) : `**${plain(report.playerName, 24)}**\nID not confirmed`, inline: true },
            { name: "Reported by", value: person(from), inline: true },
            { name: "Where", value: `${plain(report.map, 24)}, room ${plain(report.room, 24)}` },
          ],
          timestamp: new Date().toISOString(),
        }],
      }),
    });
    if (!sent.ok) { console.error("Discord", sent.status); return answer(502, "Discord did not take it"); }
    await limit.done();
    return answer(200, "Sent");
  } catch (error) {
    console.error(error.message);
    return answer(502, "Try again");
  }
};

export const config = { path: "/api/report", rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ["ip", "domain"] } };
