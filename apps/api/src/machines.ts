import { createHash, randomBytes, randomInt } from "node:crypto";
import { machineGrants, machines, spaceSandboxes, spaces, userProfiles } from "@cohub/db";
import { createLogger } from "@cohub/infra/logging";
import {
  MACHINE_NAME_PATTERN,
  MACHINE_PAIRING_TTL_SECONDS,
  MACHINE_RUNS_ROOT,
  type Machine,
  type MachineAssignments,
  type MachineEnrollInput,
  type MachineEnrollment,
  type MachineFolders,
  type MachinePairing,
  type Machines,
  type MachineSpace,
  type MachineToken,
  type MachineUser,
  type SharedMachine,
} from "@cohub/protocol";
import { getRealtimeUserRoom } from "@cohub/protocol/realtime";
import { runtimeRegistrationKey, sandboxWatcherEvent } from "@cohub/protocol";
import type { RelayControlAction, RelayEvent, RelayServing } from "@cohub/protocol/relay";
import { relayControlUrl, relayFoldersUrl, relayMachineUrl, relaySessionUrl, signRelayToken, type RelayConfig } from "@cohub/sandbox-client";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { dispatchRealtimeEvent } from "./channels.js";
import { config } from "./config.js";
import { db } from "./db/index.js";
import { isPostgresUniqueViolation } from "./db/postgres-error.js";
import { redisCommandClient as redis } from "./redis.js";
import { dispatchSpaceDomainEvent } from "./space-events.js";

const logger = createLogger({ serviceName: "cohub-api" });

type MachineRow = typeof machines.$inferSelect;

export class MachineRequestError extends Error {
  constructor(readonly status: 400 | 401 | 403 | 404 | 409 | 429 | 502 | 503, message: string) {
    super(message);
    this.name = "MachineRequestError";
  }
}

export function requireRelay(): RelayConfig {
  if (!config.relay) throw new MachineRequestError(503, "Machines are not available on this server");
  return config.relay;
}

// Pairing codes: 12 characters from an alphabet without look-alikes, about 59 bits.
const PAIRING_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const PAIRING_LENGTH = 12;
const ENROLL_FAILURES_PER_MINUTE = 600;
const MACHINE_TOKEN_TTL_SECONDS = 10 * 60;
const RELAY_CONTROL_TIMEOUT_MS = 5_000;

const pairingKey = (code: string) => `machine:pairing:v1:${code}`;
const normalizePairingCode = (code: string) => code.toUpperCase().replace(/[^0-9A-Z]/g, "");
const formatPairingCode = (code: string) => code.match(/.{1,4}/g)?.join("-") ?? code;
const hashCredential = (credential: string) => createHash("sha256").update(credential).digest("hex");

/** The name a machine gets from its hostname; `-2`, `-3`… are added when the owner already has it. */
export function machineNameFromHostname(hostname: string): string {
  const label = hostname.trim().toLowerCase().split(".")[0] ?? "";
  const name = label.replace(/[^a-z0-9-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 58).replace(/-$/, "");
  return name || "machine";
}

async function loadUsers(ids: Iterable<string>): Promise<Map<string, MachineUser>> {
  const unique = [...new Set(ids)];
  const users = new Map<string, MachineUser>();
  if (!unique.length) return users;
  const rows = await db
    .select({ id: userProfiles.userUuid, username: userProfiles.username, displayName: userProfiles.displayName, avatarUrl: userProfiles.avatarUrl })
    .from(userProfiles)
    .where(inArray(userProfiles.userUuid, unique));
  for (const row of rows) users.set(row.id, row);
  for (const id of unique) if (!users.has(id)) users.set(id, { id, username: null, displayName: id.slice(0, 8), avatarUrl: null });
  return users;
}

function describe(row: MachineRow) {
  return {
    id: row.id,
    name: row.name,
    hostname: row.hostname,
    os: row.os,
    arch: row.arch,
    version: row.version,
    online: Boolean(row.connectionId),
    lastSeenAt: row.lastSeenAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function machineSpaceError(meta: unknown): string | null {
  const error = (meta as { machineError?: unknown } | null)?.machineError;
  return typeof error === "string" && error ? error : null;
}

/** The user's machines with their Spaces and grants, and the machines shared with them. */
export async function listMachines(userId: string): Promise<Machines> {
  const [owned, shared] = await Promise.all([
    db.select().from(machines).where(eq(machines.userId, userId)).orderBy(asc(machines.createdAt)),
    db
      .select({ machine: machines })
      .from(machineGrants)
      .innerJoin(machines, eq(machines.id, machineGrants.machineId))
      .where(eq(machineGrants.granteeId, userId))
      .orderBy(asc(machineGrants.createdAt)),
  ]);
  const ids = owned.map((row) => row.id);
  const [bound, grants] = ids.length
    ? await Promise.all([
      db
        .select({ spaceId: spaceSandboxes.spaceId, machineId: spaceSandboxes.machineId, root: spaceSandboxes.machineRoot, status: spaceSandboxes.status, meta: spaceSandboxes.meta, name: spaces.name })
        .from(spaceSandboxes)
        .innerJoin(spaces, eq(spaces.id, spaceSandboxes.spaceId))
        .where(inArray(spaceSandboxes.machineId, ids))
        .orderBy(asc(spaces.name)),
      db.select().from(machineGrants).where(inArray(machineGrants.machineId, ids)).orderBy(asc(machineGrants.createdAt)),
    ])
    : [[], []];
  const users = await loadUsers([...grants.map((grant) => grant.granteeId), ...shared.map(({ machine }) => machine.userId)]);
  const user = (id: string) => users.get(id) as MachineUser;

  return {
    machines: owned.map((row): Machine => ({
      ...describe(row),
      spaces: bound.filter((space) => space.machineId === row.id).map((space): MachineSpace => {
        const error = machineSpaceError(space.meta);
        return {
          id: space.spaceId,
          name: space.name,
          root: space.root ?? "",
          status: !row.connectionId ? "offline" : error ? "error" : space.status === "ready" ? "serving" : "offline",
          error,
        };
      }),
      grants: grants.filter((grant) => grant.machineId === row.id).map((grant) => ({ user: user(grant.granteeId), createdAt: grant.createdAt.toISOString() })),
    })),
    shared: shared.map(({ machine }): SharedMachine => ({ ...describe(machine), owner: user(machine.userId) })),
  };
}

async function machineAudience(machineId: string, ownerId: string): Promise<string[]> {
  const grants = await db.select({ granteeId: machineGrants.granteeId }).from(machineGrants).where(eq(machineGrants.machineId, machineId));
  return [ownerId, ...grants.map((grant) => grant.granteeId)];
}

/** Send each user their current machine lists. */
export async function publishMachinesChanged(userIds: Iterable<string>): Promise<void> {
  await Promise.all([...new Set(userIds)].map(async (userId) => dispatchRealtimeEvent({
    id: crypto.randomUUID(),
    timestamp: Date.now(),
    domain: "machines",
    type: "machines.changed",
    rooms: [getRealtimeUserRoom(userId)],
    payload: await listMachines(userId),
  }))).catch((error) => logger.warn("[Machines] failed to publish change", { error }));
}

/** Ask the relay to act on a machine's connection; the machine also catches up when it next connects. */
export async function controlMachine(machineId: string, action: RelayControlAction): Promise<void> {
  const relay = config.relay;
  if (!relay) return;
  const { token } = signRelayToken(relay.secret, { kind: "control", sub: machineId }, 60);
  try {
    const response = await fetch(relayControlUrl(relay.url, machineId, action), {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(RELAY_CONTROL_TIMEOUT_MS),
    });
    if (!response.ok) logger.warn("[Machines] relay refused a control request", { machineId, action, status: response.status });
  } catch (error) {
    logger.warn("[Machines] relay control request failed", { machineId, action, error });
  }
}

export async function createMachinePairing(userId: string): Promise<MachinePairing> {
  requireRelay();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = Array.from({ length: PAIRING_LENGTH }, () => PAIRING_ALPHABET[randomInt(PAIRING_ALPHABET.length)]).join("");
    if (await redis.set(pairingKey(code), userId, "EX", MACHINE_PAIRING_TTL_SECONDS, "NX") === "OK") {
      return { code: formatPairingCode(code), expiresAt: new Date(Date.now() + MACHINE_PAIRING_TTL_SECONDS * 1000).toISOString() };
    }
  }
  throw new Error("Could not allocate a pairing code");
}

/**
 * A valid code always pairs: the failure limit is global, since the API sees no trusted client address,
 * so it must not let anyone block other people's codes. Codes are too many to guess (31^12).
 */
async function consumePairingCode(raw: string): Promise<string> {
  const code = normalizePairingCode(raw);
  const userId = code.length === PAIRING_LENGTH ? await redis.getdel(pairingKey(code)) : null;
  if (userId) return userId;
  const window = `machine:pairing:failures:${Math.floor(Date.now() / 60_000)}`;
  const failures = Number((await redis.pipeline().incr(window).expire(window, 60).exec())?.[0]?.[1] ?? 0);
  if (failures > ENROLL_FAILURES_PER_MINUTE) throw new MachineRequestError(429, "Too many pairing attempts; try again in a minute");
  throw new MachineRequestError(404, "Pairing code is invalid or expired; create a new one");
}

const clip = (value: unknown, max: number) => typeof value === "string" ? value.trim().slice(0, max) : "";

export function parseEnrollInput(value: unknown): MachineEnrollInput | string {
  const body = value as Partial<MachineEnrollInput> | null;
  if (typeof body?.code !== "string" || !body.code.trim()) return "code is required";
  const hostname = clip(body.hostname, 255);
  const os = clip(body.os, 32);
  const arch = clip(body.arch, 32);
  if (!hostname || !os || !arch) return "hostname, os and arch are required";
  const version = clip(body.version, 64);
  return { code: body.code, hostname, os, arch, ...(version ? { version } : {}) };
}

/** Pair a machine with the user who made the code; the credential is returned only here. */
export async function enrollMachine(input: MachineEnrollInput): Promise<MachineEnrollment> {
  requireRelay();
  const userId = await consumePairingCode(input.code);
  const credential = `chm_${randomBytes(32).toString("base64url")}`;
  const base = machineNameFromHostname(input.hostname);
  for (let suffix = 1; suffix <= 1000; suffix += 1) {
    const name = suffix === 1 ? base : `${base}-${suffix}`;
    const [row] = await db
      .insert(machines)
      .values({ userId, name, hostname: input.hostname, os: input.os, arch: input.arch, version: input.version ?? null, credentialHash: hashCredential(credential) })
      .onConflictDoNothing({ target: [machines.userId, machines.name] })
      .returning();
    if (row) {
      await publishMachinesChanged([userId]);
      return { machine: { id: row.id, name: row.name }, credential };
    }
  }
  throw new MachineRequestError(409, `Too many machines are named ${base}; rename some first`);
}

/** The machine a credential belongs to. */
export async function authenticateMachine(credential: string | undefined): Promise<MachineRow> {
  const [row] = credential?.startsWith("chm_")
    ? await db
      .select({ machine: machines, deactivatedAt: userProfiles.deactivatedAt })
      .from(machines)
      .leftJoin(userProfiles, eq(userProfiles.userUuid, machines.userId))
      .where(eq(machines.credentialHash, hashCredential(credential)))
      .limit(1)
    : [];
  if (!row) throw new MachineRequestError(401, "Machine credential is invalid; pair this machine again");
  if (row.deactivatedAt) throw new MachineRequestError(403, "The account this machine belongs to is deactivated");
  return row.machine;
}

/** Drops the connections of a user's machines; they dial again and are refused while the account stays closed. */
export async function reconnectUserMachines(userId: string): Promise<void> {
  const rows = await db.select({ id: machines.id }).from(machines).where(eq(machines.userId, userId));
  await Promise.all(rows.map((row) => controlMachine(row.id, "reconnect")));
}

export async function issueMachineToken(machine: MachineRow, version: string | undefined): Promise<MachineToken> {
  const relay = requireRelay();
  if (version && version !== machine.version) {
    await db.update(machines).set({ version: version.slice(0, 64), updatedAt: new Date() }).where(eq(machines.id, machine.id));
  }
  const { token, expiresAt } = signRelayToken(relay.secret, { kind: "machine", sub: machine.id }, MACHINE_TOKEN_TTL_SECONDS);
  return { token, expiresAt: new Date(expiresAt).toISOString(), relayUrl: relayMachineUrl(relay.url) };
}

export async function machineAssignments(machineId: string): Promise<MachineAssignments> {
  const rows = await db
    .select({ spaceId: spaceSandboxes.spaceId, root: spaceSandboxes.machineRoot })
    .from(spaceSandboxes)
    .where(eq(spaceSandboxes.machineId, machineId));
  return { spaces: rows.flatMap((row) => row.root ? [{ spaceId: row.spaceId, root: row.root }] : []) };
}

export async function findOwned(userId: string, name: string): Promise<MachineRow> {
  const [row] = await db.select().from(machines).where(and(eq(machines.userId, userId), eq(machines.name, name))).limit(1);
  if (!row) throw new MachineRequestError(404, `No machine named "${name}"`);
  return row;
}

const FOLDERS_TIMEOUT_MS = 10_000;

/** The folders a machine allows, or the subfolders of one, read from the machine through the relay. */
export async function listMachineFolders(userId: string, name: string, path: string | undefined): Promise<MachineFolders> {
  const relay = requireRelay();
  const machine = await findOwned(userId, name);
  if (!machine.connectionId) throw new MachineRequestError(409, `${name} is offline; start it with \`cohub machine up\``);
  const { token } = signRelayToken(relay.secret, { kind: "peer", sub: userId, mid: machine.id, space: "", scope: ["folders:read"] }, 60);
  const url = relayFoldersUrl(relay.url, machine.id);
  if (path) url.searchParams.set("path", path);
  const response = await fetch(url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(FOLDERS_TIMEOUT_MS) })
    .catch(() => null);
  if (!response) throw new MachineRequestError(503, `Could not reach ${name}; try again`);
  const body = await response.json().catch(() => null) as (MachineFolders & { message?: string; error?: string }) | null;
  if (response.status === 503) throw new MachineRequestError(409, `${name} is offline; start it with \`cohub machine up\``);
  if (!response.ok || !body) throw new MachineRequestError(response.status === 403 || response.status === 404 ? response.status : 502, body?.message ?? body?.error ?? `${name} could not list that folder`);
  return { path: body.path ?? null, parent: body.parent ?? null, folders: body.folders ?? [] };
}

export async function renameMachine(userId: string, name: string, next: string): Promise<string[]> {
  if (!MACHINE_NAME_PATTERN.test(next)) throw new MachineRequestError(400, "name must be 1-63 lowercase letters, digits or dashes, starting and ending with a letter or digit");
  const row = await findOwned(userId, name);
  const [renamed] = await db
    .update(machines)
    .set({ name: next, updatedAt: new Date() })
    .where(eq(machines.id, row.id))
    .returning({ id: machines.id })
    .catch((error: unknown) => {
      if (isPostgresUniqueViolation(error, "v2_uq_machines_user_name")) return [];
      throw error;
    });
  if (!renamed) throw new MachineRequestError(409, `A machine named "${next}" already exists`);
  return machineAudience(row.id, userId);
}

const offlineSandbox = (now: Date) => ({
  status: "stopped",
  runtimeStatus: "unknown",
  stoppedAt: now,
  stopReason: "disconnected",
  updatedAt: now,
  meta: sql`coalesce(${spaceSandboxes.meta}, '{}'::jsonb) - 'wsEndpoint' - 'machineError'`,
});

/** Forget a machine: its Spaces stay, unbound and offline, and the relay drops its connection. */
export async function removeMachine(userId: string, name: string): Promise<string[]> {
  const row = await findOwned(userId, name);
  const audience = await machineAudience(row.id, userId);
  const now = new Date();
  await db.transaction(async (tx) => {
    await tx.update(spaceSandboxes).set({ ...offlineSandbox(now), machineId: null, machineRoot: null }).where(eq(spaceSandboxes.machineId, row.id));
    await tx.delete(machineGrants).where(eq(machineGrants.machineId, row.id));
    await tx.delete(machines).where(eq(machines.id, row.id));
  });
  await controlMachine(row.id, "evict");
  return audience;
}

/** Serve a Space the user owns from a folder on their machine. */
export async function bindMachineSpace(userId: string, name: string, spaceId: string, rawRoot: unknown): Promise<string[]> {
  const root = typeof rawRoot === "string" ? rawRoot.trim() : "";
  if (root !== MACHINE_RUNS_ROOT && (!root || root.length > 4096 || !/^(\/|[A-Za-z]:[\\/])/.test(root))) {
    throw new MachineRequestError(400, `root must be an absolute folder path on the machine, or ${MACHINE_RUNS_ROOT}`);
  }
  const machine = await findOwned(userId, name);
  const [space] = await db
    .select({ ownerId: spaces.userUuid, provider: spaceSandboxes.provider, machineId: spaceSandboxes.machineId })
    .from(spaces)
    .leftJoin(spaceSandboxes, eq(spaceSandboxes.spaceId, spaces.id))
    .where(eq(spaces.id, spaceId))
    .limit(1);
  if (!space || space.ownerId !== userId) throw new MachineRequestError(404, "Space not found");
  if (space.provider !== "local") throw new MachineRequestError(409, "Only a local Space can be served from a machine");
  if (space.machineId !== machine.id && await redis.get(runtimeRegistrationKey(spaceId))) {
    throw new MachineRequestError(409, "A local Runtime serves this Space; stop it with `cohub runtime down` on that computer first");
  }
  const now = new Date();
  const updated = await db
    .update(spaceSandboxes)
    .set({ ...offlineSandbox(now), machineId: machine.id, machineRoot: root })
    .where(eq(spaceSandboxes.spaceId, spaceId))
    .returning({ spaceId: spaceSandboxes.spaceId })
    .catch((error: unknown) => {
      if (isPostgresUniqueViolation(error, "v2_uq_space_sandboxes_machine_root")) throw new MachineRequestError(409, `Another Space is already served from ${root} on ${name}`);
      throw error;
    });
  if (!updated.length) throw new MachineRequestError(404, "Space not found");
  const audience = await machineAudience(machine.id, userId);
  await Promise.all([controlMachine(machine.id, "sync"), space.machineId && space.machineId !== machine.id ? controlMachine(space.machineId, "sync") : null]);
  return audience;
}

export async function unbindMachineSpace(userId: string, name: string, spaceId: string): Promise<string[]> {
  const machine = await findOwned(userId, name);
  const updated = await db
    .update(spaceSandboxes)
    .set({ ...offlineSandbox(new Date()), machineId: null, machineRoot: null })
    .where(and(eq(spaceSandboxes.spaceId, spaceId), eq(spaceSandboxes.machineId, machine.id)))
    .returning({ spaceId: spaceSandboxes.spaceId });
  if (!updated.length) throw new MachineRequestError(404, `${name} does not serve that Space`);
  await controlMachine(machine.id, "sync");
  return machineAudience(machine.id, userId);
}

const ownerActive = sql`not exists (select 1 from ${userProfiles} where ${userProfiles.userUuid} = ${machines.userId} and ${userProfiles.deactivatedAt} is not null)`;

/**
 * The relay accepted the machine's connection. False when the machine was removed, so the relay drops it
 * for good; refused while its owner's account is deactivated, so the relay makes it dial again later.
 */
export async function machineConnected(machineId: string, connectionId: string): Promise<boolean> {
  const now = new Date();
  const [row] = await db
    .update(machines)
    .set({ connectionId, connectedAt: now, lastSeenAt: now, updatedAt: now })
    .where(and(eq(machines.id, machineId), ownerActive))
    .returning();
  if (!row) {
    const [exists] = await db.select({ id: machines.id }).from(machines).where(eq(machines.id, machineId)).limit(1);
    if (exists) throw new MachineRequestError(403, "The account this machine belongs to is deactivated");
    return false;
  }
  await publishMachinesChanged(await machineAudience(row.id, row.userId));
  return true;
}

/** Ignored unless it reports the connection the API knows, since a replaced connection closes after its successor opened. */
export async function machineDisconnected(machineId: string, connectionId: string): Promise<void> {
  const now = new Date();
  const row = await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(machines)
      .set({ connectionId: null, lastSeenAt: now, updatedAt: now })
      .where(and(eq(machines.id, machineId), eq(machines.connectionId, connectionId)))
      .returning();
    if (updated) await tx.update(spaceSandboxes).set(offlineSandbox(now)).where(eq(spaceSandboxes.machineId, machineId));
    return updated;
  });
  if (row) await publishMachinesChanged(await machineAudience(row.id, row.userId));
}

/** The machine says which of its Spaces it serves; only Spaces bound to it change. */
export async function machineServing(machineId: string, connectionId: string, serving: RelayServing): Promise<void> {
  const relay = requireRelay();
  const now = new Date();
  const reported = new Map(serving.map((item) => [item.spaceId, item.error?.slice(0, 500) || null]));
  const row = await db.transaction(async (tx) => {
    const [machine] = await tx
      .update(machines)
      .set({ lastSeenAt: now })
      .where(and(eq(machines.id, machineId), eq(machines.connectionId, connectionId)))
      .returning();
    if (!machine) return null;
    const bound = await tx
      .select({ spaceId: spaceSandboxes.spaceId })
      .from(spaceSandboxes)
      .where(eq(spaceSandboxes.machineId, machineId))
      .for("update");
    for (const { spaceId } of bound) {
      const error = reported.has(spaceId) ? reported.get(spaceId) : "Not served by the machine yet";
      await tx.update(spaceSandboxes).set(error
        ? { ...offlineSandbox(now), stopReason: "machine_error", meta: sql`coalesce(${spaceSandboxes.meta}, '{}'::jsonb) - 'wsEndpoint' || ${JSON.stringify({ machineError: error })}::jsonb` }
        : {
          status: "ready",
          runtimeStatus: "ready",
          stoppedAt: null,
          stopReason: null,
          reportedAt: now,
          lastHeartbeatAt: now,
          updatedAt: now,
          meta: sql`coalesce(${spaceSandboxes.meta}, '{}'::jsonb) - 'machineError' || ${JSON.stringify({ kind: "machine", wsEndpoint: relaySessionUrl(relay.url, spaceId) })}::jsonb`,
        }).where(and(eq(spaceSandboxes.spaceId, spaceId), eq(spaceSandboxes.machineId, machineId)));
    }
    return machine;
  });
  if (row) await publishMachinesChanged(await machineAudience(row.id, row.userId));
}

/** Watcher batches from a machine's current connection, published for the Spaces bound to it only. */
export async function machineEvents(machineId: string, connectionId: string, events: RelayEvent[]): Promise<void> {
  const [machine] = await db.select({ id: machines.id }).from(machines)
    .where(and(eq(machines.id, machineId), eq(machines.connectionId, connectionId))).limit(1);
  if (!machine) return;
  const bound = new Set((await db.select({ spaceId: spaceSandboxes.spaceId }).from(spaceSandboxes)
    .where(eq(spaceSandboxes.machineId, machineId))).map((row) => row.spaceId));
  await Promise.all(events.map(async (item) => {
    const event = bound.has(item.space) ? sandboxWatcherEvent(item.type, item.payload) : null;
    if (!event) return;
    await dispatchSpaceDomainEvent({
      id: crypto.randomUUID(),
      timestamp: Date.now(),
      domain: "space",
      type: event.type,
      spaceId: item.space,
      sessionId: null,
      payload: event.payload,
    } as Parameters<typeof dispatchSpaceDomainEvent>[0]);
  }));
}
