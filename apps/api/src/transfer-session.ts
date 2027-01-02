import { randomUUID } from "node:crypto";
import { TRANSFER_TTL_SECONDS } from "@cohub/protocol";
import { redisCommandClient as redis } from "./redis.js";
import { TransferError, type Transfer } from "./transfer-storage.js";
import { UploadRateLimitError } from "./upload-quota.js";

const key = (user: string, id: string) => `transfer:v2:${user}:${id}`;

/** Renewals and aborts don't count as new files, but still cost storage API operations. */
export async function limitTransferRequests(user: string) {
  const retry = Number(
    await redis.eval(
      `
    local n = redis.call('INCR', KEYS[1])
    if n == 1 then redis.call('EXPIRE', KEYS[1], 60) end
    if n > 3000 then return math.max(1, redis.call('TTL', KEYS[1])) end
    return 0
  `,
      1,
      `transfer:rate:${user}`,
    ),
  );
  if (retry > 0) throw new UploadRateLimitError(retry);
}

export async function getTransfer(user: string, id: string): Promise<Transfer | null> {
  const value = await redis.get(key(user, id));
  if (value === "cancelled") throw new TransferError("upload_cancelled", 410);
  return value ? JSON.parse(value) : null;
}

/** Serialize creation, completion and cancellation across API replicas. Signing is read-only. */
export async function withTransfer<T>(
  user: string,
  id: string,
  run: (current: Transfer | null, save: (value: Transfer | null) => Promise<void>) => Promise<T>,
) {
  const record = key(user, id);
  const lock = `${record}:lease`;
  const token = randomUUID();
  if (!(await redis.set(lock, token, "EX", 120, "NX"))) throw new TransferError("upload_busy", 409);
  const save = async (value: Transfer | null) => {
    const saved = await redis.eval(
      `
      if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
      redis.call('SET', KEYS[2], ARGV[2], 'EX', ARGV[3])
      return 1
    `,
      2,
      lock,
      record,
      token,
      value ? JSON.stringify(value) : "cancelled",
      TRANSFER_TTL_SECONDS,
    );
    if (!saved) throw new TransferError("upload_busy", 409);
  };
  try {
    return await run(await getTransfer(user, id), save);
  } finally {
    await redis.eval("if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('DEL',KEYS[1]) end", 1, lock, token);
  }
}
