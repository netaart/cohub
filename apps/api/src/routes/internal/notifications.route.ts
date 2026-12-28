import { createHash, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import * as z from "zod";
import {
  isExtendedNotificationKind, isNotificationIdentifier, NOTIFICATION_LOCALES, NOTIFICATION_SEND_JOB,
  type ExtendedNotificationKind, type NotificationSendJobData,
} from "@cohub/protocol";

const excluded = /^\/(?:api|\.well-known|billing|callback|app-link|legal|privacy-policy|terms-and-conditions|blog|download|changelogs|explore|use-cases|cli)(?:\/|$)/i;
const sensitive = /(?:code|token|state|password|secret|credential|authorization|signature|session_key|api_key)/i;

function allowedLink(raw: string, email: boolean, origins: Set<string>) {
  try {
    if (!/^(?:https|neta):\/\/[^/?#@]+\/(?!\/)/.test(raw) || /[\\#\s\p{Cc}]|%(?:25|2f|5c|3f|23)/iu.test(raw)) return false;
    const url = new URL(raw);
    if (url.username || url.password || url.port) return false;
    if (url.protocol === "neta:") {
      if (email || !raw.startsWith("neta://open/")) return false;
    } else if (url.protocol !== "https:" || !origins.has(url.origin)) return false;
    const path = decodeURIComponent(url.pathname);
    if (path.startsWith("//") || excluded.test(path) || /[\p{Cc}\\]/u.test(decodeURIComponent(raw))) return false;
    return ![...url.searchParams.keys()].some(key => sensitive.test(key));
  } catch {
    return false;
  }
}

const identifier = z.string().refine(isNotificationIdentifier);
const userId = z.string().regex(/^[A-Za-z0-9._:@-]{1,255}$/);
const text = (n: number) => z.string().min(1).max(n).regex(/\S/).refine(s => !/[\p{Cc}]/u.test(s));
const translations = z.record(z.enum(NOTIFICATION_LOCALES), z.strictObject({ title: text(120), body: text(240) }));
const defaults = z.strictObject({ inbox: z.boolean(), push: z.boolean(), email: z.boolean() });

function requestSchema(origins: Set<string>) {
  const link = (email: boolean) => z.string().max(1024).refine(raw => allowedLink(raw, email, origins)).optional();
  const delivery = z.strictObject({
    defaults,
    push: z.strictObject({ link: link(false), translations }).optional(),
    email: z.strictObject({ url: link(true), translations: translations.optional() }).optional(),
  }).refine(d => (!d.defaults.push || d.push) && (!d.defaults.email || d.email?.translations || d.push));
  const item = z.strictObject({
    recipientId: userId, actorId: userId.nullish(), kind: z.custom<ExtendedNotificationKind>(isExtendedNotificationKind),
    groupKey: identifier.refine(key => !/^(?:turn|ask|mention|gift|byok\.shared|machine\.shared):/.test(key)),
    spaceId: z.uuid().toLowerCase().nullish(), sessionId: z.uuid().toLowerCase().nullish(), turnId: z.uuid().nullish(),
    payload: z.record(z.string(), z.json()).refine(value => !Object.hasOwn(value, "delivery") && Buffer.byteLength(JSON.stringify(value)) <= 8192),
    delivery,
    deadline: z.iso.datetime({ offset: true }).optional(),
  }).refine(i => !i.sessionId || i.spaceId);
  return z.strictObject({
    idempotencyKey: z.string().regex(/^[A-Za-z0-9._:-]{1,200}$/),
    items: z.array(item).min(1).max(50),
  }).refine(({ items }) => new Set(items.map(i => JSON.stringify([i.recipientId, i.groupKey]))).size === items.length);
}

type Enqueue = (name: typeof NOTIFICATION_SEND_JOB, data: NotificationSendJobData, options: { jobId: string }) => Promise<unknown>;

export function notificationIngress(secret: string, origins: string[], enqueue: Enqueue) {
  const router = new Hono();
  const schema = requestSchema(new Set(origins));
  const expected = Buffer.from(secret);
  router.post("/send", async (c, next) => {
    const actual = Buffer.from(c.req.header("x-notification-secret") ?? "");
    if (!expected.length || actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      return c.json({ message: "Unauthorized" }, 401);
    }
    await next();
  }, bodyLimit({ maxSize: 512 * 1024 }), async c => {
    const body = await c.req.text();
    let parsed: z.infer<typeof schema> | undefined;
    try {
      if (!/\\u0000/.test(body)) parsed = schema.safeParse(JSON.parse(body)).data;
    } catch {
      return c.json({ message: "Invalid notification request" }, 400);
    }
    if (!parsed) return c.json({ message: "Invalid notification request" }, 400);
    const receiptKey = createHash("sha256").update(`neta:${parsed.idempotencyKey}`).digest("hex");
    await enqueue(NOTIFICATION_SEND_JOB, { items: parsed.items, receiptKey }, { jobId: `notification-neta-${receiptKey}` });
    return c.json({ ok: true }, 202);
  });
  return router;
}
