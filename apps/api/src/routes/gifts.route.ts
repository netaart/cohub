import { GiftError, type GiftErrorCode } from "@cohub/core/gifts";
import { GIFT_MESSAGE_MAX_LENGTH, type GiftCatalog, type GiftPage } from "@cohub/protocol";
import { Hono, type Context } from "hono";
import * as z from "zod";
import { gifts, presentGifts } from "../gifts.js";
import { isBillingApiError } from "../lib/billing-api-error.js";
import { getOptionalAuth, useAuth, type RequestPrincipal } from "../lib/middleware.js";
import { getProfilesByUsernames, normalizeUsername } from "../user-profiles.js";

const router = new Hono();

const createSchema = z.object({
  id: z.uuid(),
  productKey: z.string().min(1).max(256),
  message: z.string().max(GIFT_MESSAGE_MAX_LENGTH * 4).optional(),
  recipient: z.string().min(1).max(64).optional(),
});
const claimSchema = z.object({ code: z.string().min(1).max(256) });

const STATUS: Record<GiftErrorCode, 400 | 403 | 404 | 409 | 422 | 503> = {
  gift_unavailable: 503,
  gift_product_invalid: 400,
  gift_recipient_invalid: 422,
  gift_insufficient: 422,
  gift_busy: 409,
  gift_conflict: 409,
  gift_not_found: 404,
  gift_pending: 409,
  gift_closed: 409,
  gift_own: 409,
};

function failure(c: Context, error: unknown) {
  if (error instanceof GiftError) return c.json({ message: error.message, code: error.code }, STATUS[error.code]);
  if (isBillingApiError(error)) return c.json({ message: error.message, code: error.code }, error.status as 400);
  throw error;
}

const isDirectUser = (c: Context) => (c.get("principal") as RequestPrincipal | null | undefined)?.type === "user";

function requireDirectUser(c: Context) {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  if (!isDirectUser(c)) {
    return c.json({ message: "Gifts require a signed-in user session", code: "gift_forbidden" }, 403);
  }
  return user;
}

const validId = (value: string) => z.uuid().safeParse(value).success;

router.get("/catalog", async (c) => {
  const user = getOptionalAuth(c);
  const direct = isDirectUser(c);
  const [catalog, allowanceUsd] = await Promise.all([
    gifts.catalog(),
    user && direct && gifts.configured() ? gifts.allowance(user.uuid).catch(() => null) : null,
  ]);
  return c.json({
    available: catalog.products.length > 0,
    checkout: catalog.payment.available,
    tiers: catalog.products.map(({ productKey, amountUsd, priceUsd }) => ({ productKey, amountUsd, priceUsd })),
    allowanceUsd,
  } satisfies GiftCatalog);
});

router.get("/", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  try {
    const page = await gifts.list({ userId: user.uuid, cursor: c.req.query("cursor") || null });
    return c.json({ items: await presentGifts(page.items, user.uuid, { links: isDirectUser(c) }), nextCursor: page.nextCursor } satisfies GiftPage);
  } catch (error) {
    return failure(c, error);
  }
});

router.post("/", async (c) => {
  const user = requireDirectUser(c);
  if (user instanceof Response) return user;
  const parsed = createSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ message: "Invalid gift", code: "gift_invalid" }, 400);
  let recipient: { id: string; label: string } | null = null;
  if (parsed.data.recipient) {
    const username = normalizeUsername(parsed.data.recipient.replace(/^@/, ""));
    const profile = username ? (await getProfilesByUsernames([username])).get(username) : null;
    if (!profile || !username) return c.json({ message: "No Cohub user has that username", code: "gift_recipient_invalid" }, 422);
    recipient = { id: profile.userUuid, label: `@${username}` };
  }
  try {
    const record = await gifts.issue({
      requestId: parsed.data.id,
      userId: user.uuid,
      productKey: parsed.data.productKey,
      message: parsed.data.message,
      recipientId: recipient?.id ?? null,
      recipientLabel: recipient?.label ?? null,
    });
    const [gift] = await presentGifts([record], user.uuid, { links: isDirectUser(c) });
    return c.json(gift, 201);
  } catch (error) {
    return failure(c, error);
  }
});

router.get("/:id", async (c) => {
  const id = c.req.param("id");
  if (!validId(id)) return c.json({ message: "Gift not found", code: "gift_not_found" }, 404);
  const record = await gifts.get(id);
  if (!record) return c.json({ message: "Gift not found", code: "gift_not_found" }, 404);
  const viewer = getOptionalAuth(c);
  const [gift] = await presentGifts([record], viewer?.uuid ?? null, { links: isDirectUser(c) });
  c.header("Cache-Control", "private, no-store");
  return c.json(gift);
});

router.post("/:id/claim", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const id = c.req.param("id");
  const parsed = claimSchema.safeParse(await c.req.json().catch(() => null));
  if (!validId(id) || !parsed.success) return c.json({ message: "Gift not found", code: "gift_not_found" }, 404);
  try {
    const record = await gifts.claim({ codeId: id, code: parsed.data.code, userId: user.uuid });
    const [gift] = await presentGifts([record], user.uuid, { links: isDirectUser(c) });
    return c.json(gift);
  } catch (error) {
    return failure(c, error);
  }
});

router.post("/:id/reclaim", async (c) => {
  const user = requireDirectUser(c);
  if (user instanceof Response) return user;
  const id = c.req.param("id");
  if (!validId(id)) return c.json({ message: "Gift not found", code: "gift_not_found" }, 404);
  try {
    const record = await gifts.reclaim({ codeId: id, userId: user.uuid });
    const [gift] = await presentGifts([record], user.uuid, { links: isDirectUser(c) });
    return c.json(gift);
  } catch (error) {
    return failure(c, error);
  }
});

export default router;
