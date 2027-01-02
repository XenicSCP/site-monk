// Gives the game a code for a player, to type in Discord. See ../lib/boost.mjs.
import { getStore } from "@netlify/blobs";
import { newCode } from "../lib/boost.mjs";
import { answer, read, whoIs, world } from "../lib/outside.mjs";

export default async (request) => {
  if (request.method !== "POST") return answer(405, { message: "Only for the game" });
  if (!process.env.DISCORD_PUBLIC_KEY || !process.env.DISCORD_SERVER_ID) return answer(503, { message: "Not set up yet" });
  const body = await read(request);
  if (!body) return answer(400, { message: "What?" });
  try {
    const player = await whoIs(body.token);
    if (!player) return answer(401, { message: "Not logged in" });
    return answer(200, await newCode({ bank: world(), store: getStore("boost") }, player));
  } catch (error) {
    console.error(error.message);
    return answer(502, { message: "Try again" });
  }
};

export const config = { path: "/api/boost", rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ["ip", "domain"] } };
