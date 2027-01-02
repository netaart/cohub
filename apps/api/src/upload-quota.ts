import { TRANSFER_TTL_SECONDS, UPLOAD_ERROR_RATE_LIMITED, UPLOAD_RATE_MAX_BYTES, UPLOAD_RATE_MAX_FILES, UPLOAD_RATE_WINDOW_SECONDS } from "@cohub/protocol";
import type { Context } from "hono";
import type { redisCommandClient } from "./redis.js";

/**
 * Fixed-window per-user quota shared by every durable upload path — space
 * files, public files, chat/app attachments and gateway attachments. They are
 * the same action staged under different object-key prefixes, so they draw
 * from one budget instead of per-feature rate limits.
 */
const CONSUME_UPLOAD_QUOTA_SCRIPT = `
local reserve = ARGV[6] == 'reserve'
local files, bytes = tonumber(ARGV[1]), tonumber(ARGV[2])
if reserve then
  local prior = redis.call('GET', KEYS[3])
  if prior then
    if string.match(prior, '^%d+:(%d+)$') == ARGV[2] then return {1, 0} end
    return {0, redis.call('TTL', KEYS[3])}
  end
else
  for i = 3, #KEYS do
    if redis.call('EXISTS', KEYS[i]) == 0 then
      files = files - 1
      bytes = bytes - tonumber(ARGV[i + 5])
    end
  end
end
local retry = 0
local function check(key, delta, limit)
  if delta > 0 and tonumber(redis.call('GET', key) or 0) + delta > tonumber(limit) then
    local ttl = redis.call('TTL', key)
    retry = math.max(retry, ttl < 1 and tonumber(ARGV[5]) or ttl)
  end
end
check(KEYS[1], files, ARGV[3])
check(KEYS[2], bytes, ARGV[4])
if retry > 0 then return {0, retry} end
local function charge(key, delta)
  if delta > 0 and redis.call('INCRBY', key, delta) == delta then redis.call('EXPIRE', key, ARGV[5]) end
end
charge(KEYS[1], files)
charge(KEYS[2], bytes)
if reserve then
  redis.call('SET', KEYS[3], redis.call('PEXPIRETIME', KEYS[2]) .. ':' .. ARGV[2], 'EX', ARGV[5])
else
  for i = 3, #KEYS do redis.call('SET', KEYS[i], 1, 'EX', ARGV[7], 'NX') end
end
return {1, 0}
`;

export class UploadRateLimitError extends Error {
  override name = "UploadRateLimitError";
  constructor(
    public readonly retryAfterSeconds: number,
    message = "too many uploads, please try again later",
  ) {
    super(message);
  }
}

export type UploadQuotaRedis = Pick<typeof redisCommandClient, "eval">;

/** Atomically charge one upload action against the per-user window. */
export const consumeUploadQuota = async (
  redis: UploadQuotaRedis,
  userId: string,
  usage: { entryCount?: number; totalBytes?: number; reservation?: string; credits?: ReadonlyMap<string, number> } = {},
) => {
  const entryCount = Math.max(0, Math.floor(usage.entryCount ?? 0));
  const totalBytes = Math.max(0, Math.floor(usage.totalBytes ?? 0));
  if (entryCount === 0 && totalBytes === 0) return;
  const credits = [...(usage.credits ?? [])];
  const keys = usage.reservation ? [`upload:reservation:${userId}:${usage.reservation}`]
    : credits.map(([id]) => `upload:credited:${userId}:${id}`);
  const result = await redis.eval(
    CONSUME_UPLOAD_QUOTA_SCRIPT,
    2 + keys.length,
    `upload:rate:${userId}:files`,
    `upload:rate:${userId}:bytes`,
    ...keys,
    entryCount,
    totalBytes,
    UPLOAD_RATE_MAX_FILES,
    UPLOAD_RATE_MAX_BYTES,
    UPLOAD_RATE_WINDOW_SECONDS,
    usage.reservation ? "reserve" : "charge",
    TRANSFER_TTL_SECONDS,
    ...credits.map(([, size]) => size),
  ) as [number, number];
  if (result[0] !== 1) throw new UploadRateLimitError(Math.max(1, result[1]));
};

export const releaseUploadReservation = async (redis: UploadQuotaRedis, userId: string, id: string, size: number) => {
  await redis.eval(`
    local window = redis.call("GET", KEYS[1])
    if window and window == (redis.call("PEXPIRETIME", KEYS[2]) .. ":" .. ARGV[1]) then
      redis.call("DECRBY", KEYS[2], ARGV[1])
    end
    return redis.call("DEL", KEYS[1])
  `, 2, `upload:reservation:${userId}:${id}`, `upload:rate:${userId}:bytes`, size);
};

export const uploadRateLimitedResponse = (c: Context, error: UploadRateLimitError, message = error.message) => {
  c.header("Retry-After", String(error.retryAfterSeconds));
  return c.json({ code: UPLOAD_ERROR_RATE_LIMITED, message, retryAfterSeconds: error.retryAfterSeconds }, 429);
};
