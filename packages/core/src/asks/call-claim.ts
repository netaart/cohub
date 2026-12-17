// A backgrounded command can ask after its tool call returned; the API and the agent race for one key.
export type AskCallClaim = "ask" | "returned";

export type AskCallRedis = { eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown> };

const CLAIM_LUA = `local held = redis.call('GET', KEYS[1])
if held then return held end
redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
return ARGV[1]`;

const CLAIM_TTL_SECONDS = 24 * 60 * 60;

export async function claimAskCall(redis: AskCallRedis, toolCallId: string, by: AskCallClaim): Promise<AskCallClaim> {
  const held = await redis.eval(CLAIM_LUA, 1, `ask:call:${toolCallId}`, by, CLAIM_TTL_SECONDS);
  if (held !== "ask" && held !== "returned") throw new Error(`Unexpected Ask call claim: ${String(held)}`);
  return held;
}
