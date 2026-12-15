import type { Redis } from "ioredis";
import * as z from "zod";

export const queueLimit = 15 * 60_000;
export const brokerSettings = z.object({
  BLENDER_NAMESPACE: z.string().regex(/^[a-zA-Z0-9_-]+$/).default("dramatiq"),
  BLENDER_QUEUE: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9._-]*$/).default("cohub_blender"),
});

export function renderMessage(queue: string, taskId: string, attempt: string, now: number) {
  return {
    queue_name: queue, actor_name: "render_blender", args: [],
    kwargs: { task_id: taskId, params: { attempt_id: attempt } },
    options: { redis_message_id: attempt, max_age: queueLimit, max_retries: 0 },
    message_id: taskId, message_timestamp: now,
  };
}

// Atomically publish the Dramatiq RedisBroker envelope and a single-use manifest.
// The progress key survives GETDEL and guards against enqueue after a dispatcher restart.
const enqueue = `
  if redis.call('exists', KEYS[1]) == 1 then return 0 end
  redis.call('set', KEYS[1], ARGV[1], 'PXAT', ARGV[2])
  redis.call('set', KEYS[2], ARGV[3], 'PXAT', ARGV[4])
  redis.call('hset', KEYS[3] .. '.msgs', ARGV[5], ARGV[6])
  redis.call('rpush', KEYS[3], ARGV[5])
  return 1
`;

// Only remove an unclaimed message. Dramatiq owns acknowledgements after fetch.
const revoke = `
  redis.call('del', KEYS[1], KEYS[2])
  if redis.call('lrem', KEYS[3], 1, ARGV[1]) == 1 then
    redis.call('hdel', KEYS[3] .. '.msgs', ARGV[1])
  end
`;

export class RenderBroker {
  constructor(private readonly redis: Redis, private readonly settings: z.infer<typeof brokerSettings>) {}

  attempt(taskId: string, id: string) {
    const { BLENDER_QUEUE: queue, BLENDER_NAMESPACE: namespace } = this.settings;
    const key = `${namespace}:render:${taskId}:${id}`;
    const keys = [`${key}:progress`, `${key}:manifest`, `${namespace}:${queue}`] as const;
    return {
      enqueue: async (manifest: object, deadline: number) => {
        const now = Date.now();
        if (deadline <= now) throw new Error("Render expired");
        const expires = Math.min(deadline, now + queueLimit);
        const waiting = { phase: "waiting", done: 0, expires };
        const added = await this.redis.eval(enqueue, keys.length, ...keys, JSON.stringify(waiting), deadline,
          JSON.stringify({ ...manifest, deadline }), expires, id, JSON.stringify(renderMessage(queue, taskId, id, now)));
        return added === 1;
      },
      progress: async (): Promise<unknown> => {
        const value = await this.redis.get(keys[0]);
        return value === null ? null : JSON.parse(value);
      },
      revoke: () => this.redis.eval(revoke, keys.length, ...keys, id),
    };
  }
}
