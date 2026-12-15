import type { Redis } from "ioredis";

// Both sorted sets share one Redis Cluster slot. Use Redis time across workers.
// Expired tokens cannot be renewed, even before a new turn takes their place.
const RESERVE = `
local clock = redis.call("TIME")
local now = tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000)
local token = ARGV[1]
local ttl = tonumber(ARGV[2])
redis.call("ZREMRANGEBYSCORE", KEYS[1], "-inf", now)
redis.call("ZREMRANGEBYSCORE", KEYS[2], "-inf", now)
if ARGV[3] == "renew" then
  if not redis.call("ZSCORE", KEYS[1], token) or not redis.call("ZSCORE", KEYS[2], token) then return 0 end
else
  local spaceLimit = tonumber(ARGV[4])
  local globalLimit = tonumber(ARGV[5])
  if spaceLimit > 0 and redis.call("ZCARD", KEYS[1]) >= spaceLimit then return "space" end
  if globalLimit > 0 and redis.call("ZCARD", KEYS[2]) >= globalLimit then return "global" end
end
for _, key in ipairs(KEYS) do
  redis.call("ZADD", key, now + ttl, token)
  -- Workers can have different lease durations during a rollout.
  if redis.call("PTTL", key) < ttl then redis.call("PEXPIRE", key, ttl) end
end
return 1
`;

const RELEASE = `
redis.call("ZREM", KEYS[1], ARGV[1])
return redis.call("ZREM", KEYS[2], ARGV[1])
`;

export type CapacityLimit = "space" | "global";

export function turnCapacity(redis: Redis, spaceId: string, token: string, ttlMs: number) {
  const keys = [`agent:{turns}:space:${spaceId}`, "agent:{turns}:global"];
  return {
    async acquire(spaceLimit: number | undefined, globalLimit: number | undefined): Promise<CapacityLimit | null> {
      const result = await redis.eval(RESERVE, 2, ...keys, token, ttlMs, "acquire", spaceLimit ?? 0, globalLimit ?? 0);
      if (result === "space" || result === "global") return result;
      if (result !== 1) throw new Error("Unexpected turn capacity response");
      return null;
    },
    renew: () => redis.eval(RESERVE, 2, ...keys, token, ttlMs, "renew"),
    release: () => redis.eval(RELEASE, 2, ...keys, token),
  };
}
