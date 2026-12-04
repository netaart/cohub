import { sessionMessages } from "@cohub/db";
import { eq, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import type { SpaceUsagePayer } from "./index.js";
import { resolveWalletMessageEligibility } from "./message-policy.js";

export { resolveWalletMessageEligibility };

const isPayer = (value: unknown): value is SpaceUsagePayer => value === "personal" || value === "space_wallet";

export function readMessageBillingPayers(meta: unknown): Record<string, SpaceUsagePayer> {
  const payers = (meta as { billingPayers?: unknown } | null | undefined)?.billingPayers;
  if (!payers || typeof payers !== "object" || Array.isArray(payers)) return {};
  return Object.fromEntries(Object.entries(payers).filter((entry): entry is [string, SpaceUsagePayer] => isPayer(entry[1])));
}

export async function pinMessageBillingPayer(
  db: PostgresJsDatabase<Record<string, unknown>>,
  messageId: string,
  operationId: string,
  payer: SpaceUsagePayer,
): Promise<SpaceUsagePayer> {
  const payers = sql`coalesce(${sessionMessages.meta}->'billingPayers', '{}'::jsonb)`;
  const [row] = await db.update(sessionMessages).set({
    meta: sql`coalesce(${sessionMessages.meta}, '{}'::jsonb) || jsonb_build_object('billingPayers', ${payers} || jsonb_build_object(${operationId}::text, coalesce(${payers}->${operationId}::text, to_jsonb(${payer}::text))))`,
  }).where(eq(sessionMessages.id, messageId)).returning({ payer: sql<unknown>`${sessionMessages.meta}->'billingPayers'->>${operationId}::text` });
  if (!isPayer(row?.payer)) throw new Error(`Session message not found for billing: ${messageId}`);
  return row.payer;
}
