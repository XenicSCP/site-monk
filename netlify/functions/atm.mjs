// Turns coin packs that were paid for in the Meta store into coins. See ../lib/bank.mjs.
import { claim } from "../lib/bank.mjs";
import { answer, metaIsSet, read, whoIs, world } from "../lib/outside.mjs";

export default async (request) => {
  if (request.method !== "POST") return answer(405, { message: "Only for the game" });
  if (!metaIsSet()) return answer(503, { message: "The ATM is not set up" });
  const body = await read(request);
  if (!body || !/^[1-9]\d{3,24}$/.test(body.user ?? "") || typeof body.nonce !== "string" || !/^[\x21-\x7e]{8,500}$/.test(body.nonce)) return answer(400, { message: "What?" });
  try {
    const player = await whoIs(body.token);
    if (!player) return answer(401, { message: "Not logged in" });
    const done = await claim(world(), player, body.user, body.nonce);
    return done ? answer(200, done) : answer(403, { message: "Meta does not know this player" });
  } catch (error) {
    console.error(error.message);
    return answer(502, { message: "Try again" });
  }
};

export const config = { path: "/api/atm", rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ["ip", "domain"] } };
