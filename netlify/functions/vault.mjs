// Keeps the coins, the stash and the cosmetics of every player. See ../lib/bank.mjs.
import { MOST_OPS, play } from "../lib/bank.mjs";
import { answer, read, whoIs, world } from "../lib/outside.mjs";

export default async (request) => {
  if (request.method !== "POST") return answer(405, { message: "Only for the game" });
  const body = await read(request), ops = body?.ops ?? [];
  if (!body || !Array.isArray(ops) || ops.length > MOST_OPS || ops.some((op) => typeof op !== "string" || op.length > 60)) return answer(400, { message: "What?" });
  if (ops.length && !/^[0-9a-f]{8,32}$/.test(body.batch ?? "")) return answer(400, { message: "What?" });
  try {
    const player = await whoIs(body.token);
    if (!player) return answer(401, { message: "Not logged in" });
    return answer(200, await play(world(), player, body.batch, ops));
  } catch (error) {
    console.error(error.message);
    return answer(502, { message: "Try again" });
  }
};

export const config = { path: "/api/vault", rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: ["ip", "domain"] } };
