import { createHmac, timingSafeEqual } from "node:crypto";
import type { Permission } from "@cohub/core/permissions";
import { machines, spaces, spaceSandboxes, userProfiles } from "@cohub/db";
import type { MachineRuntimeToken } from "@cohub/protocol";
import { and, eq, isNull } from "drizzle-orm";
import { config } from "./config.js";
import { db } from "./db/index.js";
import { MachineRequestError, type MachineRow } from "./machines.js";
import type { PreviewSessionPrincipal } from "./preview-sessions.js";

/**
 * How a machine runs the local Harnesses of one Space: its credential buys a short token that names the
 * Space and its binding. It is not the owner's account: it opens only the routes below, on that Space only,
 * and every use checks that the machine still serves the Space.
 */
type Claims = { typ: "machine_runtime"; mid: string; space: string; binding: string; exp: number };

export type MachineRuntimePrincipal = { machineId: string; ownerId: string; session: PreviewSessionPrincipal };

const TTL_SECONDS = 10 * 60;
const SCOPES: Permission[] = ["sandbox.manage", "session.view"];
const HARNESS_AUTHORIZE_PATH = "/internal/gateway/local-sandbox/authorize";
const ID = "[0-9A-Za-z-]+";
const ROUTES: Array<[method: string, path: RegExp]> = [
  ["POST", new RegExp(`^${HARNESS_AUTHORIZE_PATH}$`)],
  ["POST", new RegExp(`^/api/spaces/${ID}/runtime/archives/(prepare|commit)$`)],
  ["GET", new RegExp(`^/api/spaces/${ID}/runtime/archives/${ID}/${ID}$`)],
  ["GET", new RegExp(`^/api/sessions/${ID}/turns(/${ID})?$`)],
  ["POST", new RegExp(`^/api/sessions/${ID}/turns/${ID}/signed-urls$`)],
];

export const machineRuntimeMayCall = (method: string, path: string) =>
  ROUTES.some(([allowed, pattern]) => allowed === method && pattern.test(path));

const encode = (value: Buffer | string) => Buffer.from(value).toString("base64url");

function sign(input: string) {
  if (!config.appEncryptionKey) throw new Error("Missing APP_ENCRYPTION_KEY for machine tokens");
  return createHmac("sha256", config.appEncryptionKey).update(input).digest();
}

/** The Space while this machine serves it for its own owner; people a machine is shared with run on Cohub. */
async function servedByOwner(machineId: string, spaceId: string) {
  const [row] = await db
    .select({ ownerId: machines.userId, binding: spaceSandboxes.machineBinding })
    .from(spaceSandboxes)
    .innerJoin(machines, eq(machines.id, spaceSandboxes.machineId))
    .innerJoin(spaces, and(eq(spaces.id, spaceSandboxes.spaceId), eq(spaces.userUuid, machines.userId)))
    .leftJoin(userProfiles, eq(userProfiles.userUuid, machines.userId))
    .where(and(eq(spaceSandboxes.spaceId, spaceId), eq(machines.id, machineId), isNull(userProfiles.deactivatedAt)))
    .limit(1);
  return row?.binding ? { ownerId: row.ownerId, binding: row.binding } : null;
}

export async function issueMachineRuntimeToken(machine: MachineRow, spaceId: string): Promise<MachineRuntimeToken> {
  const served = await servedByOwner(machine.id, spaceId);
  if (!served) throw new MachineRequestError(403, "This machine does not run Harnesses for that Space");
  const exp = Math.floor(Date.now() / 1000) + TTL_SECONDS;
  const claims: Claims = { typ: "machine_runtime", mid: machine.id, space: spaceId, binding: served.binding, exp };
  const input = `${encode(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${encode(JSON.stringify(claims))}`;
  return { token: `${input}.${encode(sign(input))}`, expiresAt: new Date(exp * 1000).toISOString() };
}

function readClaims(token: string): Claims | null {
  const [header, payload, signature, extra] = token.split(".");
  if (!header || !payload || !signature || extra !== undefined) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<Claims> | null;
    if (claims?.typ !== "machine_runtime" || !claims.mid || !claims.space || !claims.binding || !claims.exp) return null;
    const expected = sign(`${header}.${payload}`);
    const actual = Buffer.from(signature, "base64url");
    return expected.length === actual.length && timingSafeEqual(expected, actual) ? claims as Claims : null;
  } catch {
    return null;
  }
}

/** Null when the token is not a machine's; `refused` when it is, and no longer opens the Space. */
export async function authenticateMachineRuntime(token: string): Promise<MachineRuntimePrincipal | "refused" | null> {
  const claims = readClaims(token);
  if (!claims) return null;
  if (claims.exp * 1000 <= Date.now()) return "refused";
  const served = await servedByOwner(claims.mid, claims.space);
  if (served?.binding !== claims.binding) return "refused";
  return {
    machineId: claims.mid,
    ownerId: served.ownerId,
    session: { type: "preview_session", typ: "preview_session", userUuid: served.ownerId, spaceId: claims.space, scopes: SCOPES, iat: 0, exp: claims.exp },
  };
}
