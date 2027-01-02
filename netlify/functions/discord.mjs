// Where Discord sends the command /boost. The secrets are only in Netlify's environment variables: DISCORD_PUBLIC_KEY,
// DISCORD_BOT_TOKEN (secret) and DISCORD_SERVER_ID. See ../lib/boost.mjs.
import { getStore } from "@netlify/blobs";
import { COMMAND, isDiscord, onDiscord } from "../lib/boost.mjs";
import { answer, world } from "../lib/outside.mjs";

const guild = () => process.env.DISCORD_SERVER_ID;
const discord = (path, method, body) => fetch("https://discord.com/api/v10/" + path, {
  method, headers: { authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}`, "content-type": "application/json", "user-agent": "DiscordBot (https://scpmonk.netlify.app, 1)" },
  body: body && JSON.stringify(body), signal: AbortSignal.timeout(2000),
});

// Discord says hello when the address is saved in its developer page. That is when the command gets added to the server.
async function register(app) {
  try {
    if (!/^\d{5,25}$/.test(app ?? "")) return;
    const response = await discord(`applications/${app}/guilds/${guild()}/commands`, "POST", COMMAND);
    console.log("The command /boost:", response.status, response.ok ? "added" : await response.text());
  } catch (error) { console.error("The command /boost:", error.message); }
}

async function memberOf(user) {
  const response = await discord(`guilds/${guild()}/members/${user}`, "GET");
  if (!response.ok) throw new Error(`Discord member ${response.status}`);
  return response.json();
}

export default async (request) => {
  if (request.method !== "POST") return answer(405, { message: "Only for Discord" });
  const text = await request.text();
  if (text.length > 20000 || !isDiscord(process.env.DISCORD_PUBLIC_KEY, request.headers.get("x-signature-ed25519"), request.headers.get("x-signature-timestamp"), text)) return answer(401, { message: "Not from Discord" });
  try {
    return answer(200, await onDiscord({ bank: world(), store: getStore("boost") }, { guild: guild(), register, memberOf }, JSON.parse(text)));
  } catch (error) {
    console.error(error.message);
    return answer(200, { type: 4, data: { content: "That didn't work just now. Please try again in a minute.", flags: 64 } });
  }
};

export const config = { path: "/api/discord" };
