import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { posix as posixPath, win32 as win32Path } from "node:path";
import { machineGrants, machineRuns, machines, spaceSandboxes, spaces, userProfiles } from "@cohub/db";
import { createLogger } from "@cohub/infra/logging";
import {
  MACHINE_NAME_PATTERN,
  MACHINE_PAIRING_TTL_SECONDS,
  MACHINE_SPACES_MAX,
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
import { runtimeRegistrationKey, sandboxWatcherEvent, type RuntimeRegistration, type RuntimeStatus } from "@cohub/protocol";
import type { RelayControlAction, RelayEvent, RelayServing } from "@cohub/protocol/relay";
import { relayControlUrl, relayFoldersUrl, relayMachineUrl, relaySessionUrl, signRelayToken, type RelayConfig } from "@cohub/sandbox-client";
import { and, asc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { dispatchRealtimeEvent } from "./channels.js";
import { config } from "./config.js";
import { db } from "./db/index.js";
import { isPostgresUniqueViolation } from "./db/postgres-error.js";
import { aborted, activeRuns, describeRun, endRuns, publishRunsUpdated, recentRuns, stopRuns, type TaskRun } from "./machine-run-records.js";
import { wakeChat } from "./machine-run-notify.js";
import { notifier } from "./notifications.js";
import { redisCommandClient as redis } from "./redis.js";
import { dropSpaceSandboxConnection } from "./space-sandbox-rpc.js";
import { dispatchSpaceDomainEvent } from "./space-events.js";

const logger = createLogger({ serviceName: "cohub-api" });

/** Tells everyone in these Spaces to read their Runtime status again. */
async function publishSpaceRuntimesChanged(spaceIds: Iterable<string>): Promise<void> {
  await Promise.all([...new Set(spaceIds)].map((spaceId) => dispatchRealtimeEvent({
    id: crypto.randomUUID(),
    timestamp: Date.now(),
    domain: "space",
    type: "space.runtime.changed",
    spaceId,
    sessionId: null,
    payload: {},
  } as Parameters<typeof dispatchRealtimeEvent>[0]))).catch((error) => logger.warn("[Machines] failed to publish Runtime change", { error }));
}

/** Ends the Harness connection of Spaces a machine no longer serves; the Gateway closes one whose lease is gone. */
async function releaseHarnesses(spaceIds: string[]): Promise<void> {
  if (spaceIds.length) await redis.del(...spaceIds.map(runtimeRegistrationKey)).catch((error) => logger.warn("[Machines] failed to end Harness connections", { error }));
}

async function unbindSpaceConnections(spaceIds: string[], reason: string): Promise<void> {
  await releaseHarnesses(spaceIds);
  await dropSpaceConnections(spaceIds, reason);
}

/** Drops the API's sandbox connections to Spaces whose machine's assignment changed, so callers see it at once. */
async function dropSpaceConnections(spaceIds: string[], reason: string): Promise<void> {
  for (const spaceId of spaceIds) dropSpaceSandboxConnection(spaceId, reason);
  await publishSpaceRuntimesChanged(spaceIds);
}

export type MachineRow = typeof machines.$inferSelect;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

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

/** Names a machine may not have, since they would be taken for a route. */
const RESERVED_MACHINE_NAMES = new Set(["shared"]);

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

/**
 * The files come through the relay and the local Harnesses through the Gateway, as a local Runtime's do. A CLI
 * from before machines ran Harnesses registers none; the Space is then online for the Cohub Harness only.
 * Everyone who can see the Space reads this, so it names neither the machine nor its folder.
 */
export async function machineRuntimeStatus(sandbox: { machineId: string; status: string }, registration: RuntimeRegistration | null = null): Promise<RuntimeStatus> {
  const [machine] = await db.select({ os: machines.os, connectionId: machines.connectionId }).from(machines).where(eq(machines.id, sandbox.machineId)).limit(1);
  const serving = sandbox.status === "ready";
  const observedAt = new Date().toISOString();
  return {
    kind: "local", online: serving,
    runtimeId: registration?.runtimeId ?? null, capabilities: registration?.capabilities ?? null, client: registration?.client ?? null, limits: registration?.limits ?? null,
    fileWatcher: null, displays: null,
    workspace: { online: serving, observedAt: serving ? observedAt : null },
    machine: { os: machine?.os ?? "", online: Boolean(machine?.connectionId), ...(serving && registration?.chatSync ? { chatSync: registration.chatSync } : {}) },
    observedAt,
  };
}

/** `<owner username>/<name>`: how users a machine is shared with address it. */
const sharedMachineRef = (ownerUsername: string, name: string) => `${ownerUsername}/${name}`;

/**
 * The user's machines with every Space they serve and their grants, and the machines shared with
 * them, each with the user's own Spaces on it.
 */
export async function listMachines(userId: string): Promise<Machines> {
  const [owned, shared] = await Promise.all([
    db.select().from(machines).where(eq(machines.userId, userId)).orderBy(asc(machines.createdAt)),
    db
      .select({ machine: machines, ownerUsername: userProfiles.username, sharedAt: machineGrants.createdAt })
      .from(machineGrants)
      .innerJoin(machines, eq(machines.id, machineGrants.machineId))
      .innerJoin(userProfiles, eq(userProfiles.userUuid, machines.userId))
      .where(and(eq(machineGrants.granteeId, userId), isNotNull(userProfiles.username)))
      .orderBy(asc(machineGrants.createdAt)),
  ]);
  const ownedIds = owned.map((row) => row.id);
  const sharedIds = shared.map(({ machine }) => machine.id);
  const boundTo = [
    ...(ownedIds.length ? [inArray(spaceSandboxes.machineId, ownedIds)] : []),
    ...(sharedIds.length ? [and(inArray(spaceSandboxes.machineId, sharedIds), eq(spaces.userUuid, userId))] : []),
  ];
  const [bound, grants, ownedRuns, sharedRuns] = await Promise.all([
    boundTo.length
      ? db
        .select({ spaceId: spaceSandboxes.spaceId, machineId: spaceSandboxes.machineId, root: spaceSandboxes.machineRoot, status: spaceSandboxes.status, meta: spaceSandboxes.meta, name: spaces.name, ownerId: spaces.userUuid })
        .from(spaceSandboxes)
        .innerJoin(spaces, eq(spaces.id, spaceSandboxes.spaceId))
        .where(or(...boundTo))
        .orderBy(asc(spaces.name))
      : [],
    ownedIds.length
      ? db.select().from(machineGrants).where(inArray(machineGrants.machineId, ownedIds)).orderBy(asc(machineGrants.createdAt))
      : [],
    Promise.all(ownedIds.map((id) => recentRuns(id, null))),
    Promise.all(sharedIds.map((id) => recentRuns(id, userId))),
  ]);
  const runsOn = new Map([...ownedIds.map((id, index) => [id, ownedRuns[index] ?? []] as const), ...sharedIds.map((id, index) => [id, sharedRuns[index] ?? []] as const)]);
  const users = await loadUsers([
    ...grants.map((grant) => grant.granteeId),
    ...shared.map(({ machine }) => machine.userId),
    ...bound.map((space) => space.ownerId),
    ...[...runsOn.values()].flat().flatMap((run) => run.userId ? [run.userId] : []),
  ]);
  const user = (id: string) => users.get(id) as MachineUser;
  const spacesOn = (row: MachineRow) => bound.filter((space) => space.machineId === row.id).map((space): MachineSpace => {
    const error = machineSpaceError(space.meta);
    return {
      id: space.spaceId,
      name: space.name,
      root: space.root ?? "",
      owner: user(space.ownerId),
      status: !row.connectionId ? "offline" : error ? "error" : space.status === "ready" ? "serving" : "offline",
      error,
    };
  });
  const runsFor = (row: MachineRow) => (runsOn.get(row.id) ?? []).map((run) => describeRun(run, user(run.userId ?? row.userId)));

  return {
    machines: owned.map((row): Machine => ({
      ...describe(row),
      spaces: spacesOn(row),
      grants: grants.filter((grant) => grant.machineId === row.id).map((grant) => ({ user: user(grant.granteeId), createdAt: grant.createdAt.toISOString() })),
      runs: runsFor(row),
    })),
    shared: shared.map(({ machine, ownerUsername, sharedAt }): SharedMachine => ({
      ...describe(machine),
      name: sharedMachineRef(ownerUsername as string, machine.name),
      owner: user(machine.userId),
      spaces: spacesOn(machine),
      runs: runsFor(machine),
      sharedAt: sharedAt.toISOString(),
    })),
  };
}

export async function machineAudience(machineId: string, ownerId: string): Promise<string[]> {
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

/** Node reports Windows as `win32`; machines store `windows`, and path rules take either. */
export function machineOs(value: string): string {
  const os = value.toLowerCase();
  return os === "win32" ? "windows" : os;
}

export function isWindowsMachine(os?: string | null): boolean {
  const value = os?.toLowerCase();
  return value === "windows" || value === "win32";
}

export function parseEnrollInput(value: unknown): MachineEnrollInput | string {
  const body = value as Partial<MachineEnrollInput> | null;
  if (typeof body?.code !== "string" || !body.code.trim()) return "code is required";
  const hostname = clip(body.hostname, 255);
  const os = clip(body.os, 32);
  const arch = clip(body.arch, 32);
  if (!hostname || !os || !arch) return "hostname, os and arch are required";
  const version = clip(body.version, 64);
  return { code: body.code, hostname, os: machineOs(os), arch, ...(version ? { version } : {}) };
}

/** Pair a machine with the user who made the code; the credential is returned only here. */
export async function enrollMachine(input: MachineEnrollInput): Promise<MachineEnrollment> {
  requireRelay();
  const userId = await consumePairingCode(input.code);
  const credential = `chm_${randomBytes(32).toString("base64url")}`;
  const base = machineNameFromHostname(input.hostname);
  for (let suffix = 1; suffix <= 1000; suffix += 1) {
    const name = suffix === 1 ? base : `${base}-${suffix}`;
    if (RESERVED_MACHINE_NAMES.has(name)) continue;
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

export async function issueMachineToken(machine: MachineRow, version: string | undefined, instance?: string): Promise<MachineToken> {
  const relay = requireRelay();
  if (version && version !== machine.version) {
    await db.update(machines).set({ version: version.slice(0, 64), updatedAt: new Date() }).where(eq(machines.id, machine.id));
  }
  const { token, expiresAt } = signRelayToken(relay.secret, { kind: "machine", sub: machine.id, ...(instance ? { instance } : {}) }, MACHINE_TOKEN_TTL_SECONDS);
  return { token, expiresAt: new Date(expiresAt).toISOString(), relayUrl: relayMachineUrl(relay.url) };
}

/** A machine reports every Space it serves in one list, so its bindings share that list's limit. */
export async function ensureMachineSpaceCapacity(tx: Tx, machineId: string, name: string, excludeSpaceId?: string): Promise<void> {
  const rows = await tx.select({ spaceId: spaceSandboxes.spaceId }).from(spaceSandboxes).where(eq(spaceSandboxes.machineId, machineId));
  if (rows.filter((row) => row.spaceId !== excludeSpaceId).length >= MACHINE_SPACES_MAX) {
    throw new MachineRequestError(409, `${name} can serve at most ${MACHINE_SPACES_MAX} Spaces`);
  }
}

export async function machineAssignments(machineId: string): Promise<MachineAssignments> {
  const rows = await db
    .select({ spaceId: spaceSandboxes.spaceId, root: spaceSandboxes.machineRoot, binding: spaceSandboxes.machineBinding })
    .from(spaceSandboxes)
    .where(eq(spaceSandboxes.machineId, machineId))
    .orderBy(asc(spaceSandboxes.spaceId));
  return { spaces: rows.flatMap((row) => row.root ? [{ spaceId: row.spaceId, root: row.root, binding: row.binding ?? "" }] : []) };
}

/** One of the user's machines by its name, or by `<their username>/<name>`. */
export async function findOwned(userId: string, name: string): Promise<MachineRow> {
  if (name.includes("/")) {
    const { machine, owned } = await findMachine(userId, name);
    if (owned) return machine;
  }
  const [row] = await db.select().from(machines).where(and(eq(machines.userId, userId), eq(machines.name, name))).limit(1);
  if (!row) throw new MachineRequestError(404, `No machine named "${name}"`);
  return row;
}

/** One of the user's machines by its name, or a machine shared with them by `<owner username>/<name>`. */
export async function findMachine(userId: string, ref: string): Promise<{ machine: MachineRow; owned: boolean }> {
  const slash = ref.indexOf("/");
  if (slash < 0) return { machine: await findOwned(userId, ref), owned: true };
  const owner = ref.slice(0, slash).replace(/^@/, "").toLowerCase();
  const [row] = await db
    .select({ machine: machines })
    .from(machines)
    .innerJoin(userProfiles, eq(userProfiles.userUuid, machines.userId))
    .leftJoin(machineGrants, and(eq(machineGrants.machineId, machines.id), eq(machineGrants.granteeId, userId)))
    .where(and(
      eq(machines.name, ref.slice(slash + 1)),
      sql`lower(${userProfiles.username}) = ${owner}`,
      or(eq(machines.userId, userId), isNotNull(machineGrants.granteeId)),
    ))
    .limit(1);
  if (!row) throw new MachineRequestError(404, `No machine named "${ref}" is shared with you`);
  return { machine: row.machine, owned: row.machine.userId === userId };
}

const FOLDERS_TIMEOUT_MS = 10_000;

/**
 * The folders a machine allows, or the subfolders of one, read from the machine through the relay; with
 * `all`, its owner browses every folder. A machine too old for that lists the allowed ones.
 */
export async function listMachineFolders(userId: string, name: string, path: string | undefined, all = false): Promise<MachineFolders> {
  const relay = requireRelay();
  const machine = all ? await findOwned(userId, name) : (await findMachine(userId, name)).machine;
  if (!machine.connectionId) throw new MachineRequestError(409, `${name} is offline; start it with \`cohub machine up\``);
  const { token } = signRelayToken(relay.secret, { kind: "peer", sub: userId, mid: machine.id, space: "", scope: all ? ["folders:browse", "folders:read"] : ["folders:read"] }, 60);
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
  if (RESERVED_MACHINE_NAMES.has(next)) throw new MachineRequestError(400, `"${next}" is reserved`);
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

/** Forget a machine: its Spaces stay, unbound and offline, its runs end, and the relay drops its connection. */
export async function removeMachine(userId: string, name: string): Promise<string[]> {
  const row = await findOwned(userId, name);
  const audience = await machineAudience(row.id, userId);
  const now = new Date();
  let stoppedIds = new Set<string>();
  let unbound: string[] = [];
  const ended = await db.transaction(async (tx) => {
    // Take the machine row first, as bindings do, then its grants and everything tied to it.
    const [locked] = await tx.select({ id: machines.id }).from(machines).where(eq(machines.id, row.id)).for("update");
    if (!locked) throw new MachineRequestError(404, `No machine named "${name}"`);
    await tx.delete(machineGrants).where(eq(machineGrants.machineId, row.id));
    await tx.delete(machines).where(eq(machines.id, row.id));
    unbound = (await tx.update(spaceSandboxes).set({ ...offlineSandbox(now), machineId: null, machineRoot: null, machineBinding: null })
      .where(eq(spaceSandboxes.machineId, row.id)).returning({ spaceId: spaceSandboxes.spaceId })).map((item) => item.spaceId);
    const active = await activeRuns(tx, row.id);
    stoppedIds = new Set(active.filter(({ stopRequestedAt }) => stopRequestedAt).map(({ run }) => run.id));
    const runs = await endRuns(tx, active.map(({ run }) => run), ["pending", "running"], aborted("The machine was removed from Cohub"));
    await tx.delete(machineRuns).where(eq(machineRuns.machineId, row.id));
    return runs;
  });
  await unbindSpaceConnections(unbound, "The machine was removed from Cohub");
  await controlMachine(row.id, "evict");
  await publishRunsUpdated(ended);
  await Promise.all(ended.filter((run) => !stoppedIds.has(run.id)).map((run) => wakeChat(run)
    .catch((error) => logger.warn("[Machines] failed to tell the Chat a run ended", { taskRunId: run.id, error }))));
  return audience;
}

/**
 * Holds the user's access to a machine, its owner's or a grant, for the rest of the transaction, so removing
 * the machine or ending the grant waits and then sees what the transaction added.
 */
export async function holdMachineAccess(tx: Tx, machine: MachineRow, owned: boolean, userId: string, name: string, exclusive = false): Promise<string | null> {
  // Accounts are locked first everywhere they meet machines, so deactivation and
  // a request acting for the same account settle in one order.
  const [profile] = await tx
    .select({ deactivatedAt: userProfiles.deactivatedAt })
    .from(userProfiles)
    .where(eq(userProfiles.userUuid, userId))
    .for("update")
    .limit(1);
  if (profile?.deactivatedAt) throw new MachineRequestError(403, "This account has been deactivated");
  // Binding changes the machine's Space list as a whole, so bindings take its row
  // exclusively; others hold it shared so going offline waits for them.
  const [locked] = await tx
    .select({ id: machines.id, connectionId: machines.connectionId })
    .from(machines)
    .where(eq(machines.id, machine.id))
    .for(exclusive ? "update" : "share")
    .limit(1);
  if (!locked) throw new MachineRequestError(404, `No machine named "${name}"`);
  if (owned) return locked.connectionId;
  const [access] = await tx.select({ id: machineGrants.machineId }).from(machineGrants)
    .where(and(eq(machineGrants.machineId, machine.id), eq(machineGrants.granteeId, userId))).for("share");
  if (!access) throw new MachineRequestError(404, `No machine named "${name}"`);
  return locked.connectionId;
}

/** A folder a machine may serve: an absolute path on that computer, in the machine's own path rules. */
export function machineRoot(rawRoot: unknown, os?: string | null): string {
  // Folder names may end in a space; trimming would silently pick a neighbour.
  const raw = typeof rawRoot === "string" ? rawRoot : "";
  if (!raw || raw.length > 4096) throw new MachineRequestError(400, "root must be an absolute folder path on the machine");
  if (isWindowsMachine(os)) {
    if (!/^(?:[A-Za-z]:[\\/]|\\\\)/.test(raw)) throw new MachineRequestError(400, "root must be an absolute folder path on the machine");
    const normalized = win32Path.normalize(raw.replaceAll("/", "\\")).toLowerCase();
    return normalized.length > 3 ? normalized.replace(/\\+$/, "") : normalized;
  }
  if (!raw.startsWith("/")) throw new MachineRequestError(400, "root must be an absolute folder path on the machine");
  const normalized = posixPath.normalize(raw);
  return normalized.length > 1 ? normalized.replace(/\/+$/, "") : normalized;
}

/** Serve a Space the user owns from a folder on their machine, or on one shared with them. */
export async function bindMachineSpace(userId: string, name: string, spaceId: string, rawRoot: unknown): Promise<string[]> {
  const { machine, owned } = await findMachine(userId, name);
  const root = machineRoot(rawRoot, machine.os);
  const [space] = await db
    .select({ ownerId: spaces.userUuid, provider: spaceSandboxes.provider, machineId: spaceSandboxes.machineId })
    .from(spaces)
    .leftJoin(spaceSandboxes, eq(spaceSandboxes.spaceId, spaces.id))
    .where(eq(spaces.id, spaceId))
    .limit(1);
  if (!space || space.ownerId !== userId) throw new MachineRequestError(404, "Space not found");
  if (space.provider !== "local") throw new MachineRequestError(409, "Only a local Space can be served from a machine");
  if (!space.machineId && await redis.get(runtimeRegistrationKey(spaceId))) {
    throw new MachineRequestError(409, "A local Runtime serves this Space; stop it with `cohub runtime down` on that computer first");
  }
  const now = new Date();
  const outcome = await db.transaction(async (tx) => {
    await holdMachineAccess(tx, machine, owned, userId, name, true);
    // The Space's row is the one binding both rebinds change, so lock it too and
    // tell whoever held it before the commit this one sees.
    const [existing] = await tx
      .select({ machineId: spaceSandboxes.machineId, machineRoot: spaceSandboxes.machineRoot, machineBinding: spaceSandboxes.machineBinding })
      .from(spaceSandboxes)
      .where(eq(spaceSandboxes.spaceId, spaceId))
      .for("update")
      .limit(1);
    if (!existing) throw new MachineRequestError(404, "Space not found");
    // Serving the same folder again keeps the binding and whatever serves it now.
    if (existing.machineId === machine.id && existing.machineRoot === root && existing.machineBinding) {
      return { changed: false, previous: null };
    }
    await ensureMachineSpaceCapacity(tx, machine.id, name, spaceId);
    await tx
      .update(spaceSandboxes)
      .set({ ...offlineSandbox(now), machineId: machine.id, machineRoot: root, machineBinding: randomUUID() })
      .where(eq(spaceSandboxes.spaceId, spaceId))
      .returning({ spaceId: spaceSandboxes.spaceId });
    const previous = existing.machineId && existing.machineId !== machine.id
      ? await tx.select({ userId: machines.userId }).from(machines).where(eq(machines.id, existing.machineId)).limit(1).then(([row]) => row ? { id: existing.machineId as string, ownerId: row.userId } : null)
      : null;
    return { changed: true, previous };
  }).catch((error: unknown) => {
    if (isPostgresUniqueViolation(error, "v2_uq_space_sandboxes_machine_root")) throw new MachineRequestError(409, `Another Space is already served from ${root} on ${name}`);
    throw error;
  });
  if (outcome.changed) {
    // A connection opened for the old binding must not keep reaching the old folder or machine.
    await unbindSpaceConnections([spaceId], "The Space is served from another folder");
  }
  const previous = outcome.previous;
  const [audience, left] = await Promise.all([
    machineAudience(machine.id, machine.userId),
    previous ? machineAudience(previous.id, previous.ownerId) : [],
  ]);
  await Promise.all([controlMachine(machine.id, "sync"), previous ? controlMachine(previous.id, "sync") : null]);
  return [...audience, ...left];
}

const ownedBy = (userId: string) => inArray(spaceSandboxes.spaceId, db.select({ id: spaces.id }).from(spaces).where(eq(spaces.userUuid, userId)));

/**
 * Ends a deactivated user's machine access inside their deactivation: their machines' grants, Spaces and
 * runs end, and so do their grants, Spaces and runs on other people's machines. Answers what to tell after.
 */
export async function closeUserMachines(tx: Tx, userId: string): Promise<{ owned: string[]; shared: string[]; unbound: string[]; audience: string[]; ended: TaskRun[]; quiet: string[] }> {
  const owned = await tx.select({ id: machines.id }).from(machines).where(eq(machines.userId, userId));
  const ownedIds = owned.map((row) => row.id);
  const granted = await tx.select({ machineId: machineGrants.machineId }).from(machineGrants).where(eq(machineGrants.granteeId, userId));
  const sharedIds = [...new Set(granted.map((row) => row.machineId))].filter((id) => !ownedIds.includes(id));
  const now = new Date();
  const audience = new Set<string>([userId]);
  const ended: TaskRun[] = [];
  const unbound: string[] = [];
  const quiet: string[] = [];
  if (ownedIds.length) {
    const grantees = await tx.select({ granteeId: machineGrants.granteeId }).from(machineGrants).where(inArray(machineGrants.machineId, ownedIds));
    for (const grant of grantees) audience.add(grant.granteeId);
    await tx.delete(machineGrants).where(inArray(machineGrants.machineId, ownedIds));
    unbound.push(...(await tx.update(spaceSandboxes).set({ ...offlineSandbox(now), machineId: null, machineRoot: null, machineBinding: null })
      .where(inArray(spaceSandboxes.machineId, ownedIds)).returning({ spaceId: spaceSandboxes.spaceId })).map((item) => item.spaceId));
    for (const id of ownedIds) {
      const active = await activeRuns(tx, id);
      for (const { run, stopRequestedAt } of active) {
        if (run.userUuid) audience.add(run.userUuid);
        if (stopRequestedAt) quiet.push(run.id);
      }
      ended.push(...await endRuns(tx, active.map(({ run }) => run), ["pending", "running"], aborted("The machine's owner deactivated their account")));
    }
    await tx.delete(machineRuns).where(inArray(machineRuns.machineId, ownedIds));
  }
  if (sharedIds.length) {
    const owners = await tx.select({ userId: machines.userId }).from(machines).where(inArray(machines.id, sharedIds));
    for (const owner of owners) audience.add(owner.userId);
    await tx.delete(machineGrants).where(and(eq(machineGrants.granteeId, userId), inArray(machineGrants.machineId, sharedIds)));
    unbound.push(...(await tx.update(spaceSandboxes).set({ ...offlineSandbox(now), machineId: null, machineRoot: null, machineBinding: null })
      .where(and(inArray(spaceSandboxes.machineId, sharedIds), ownedBy(userId))).returning({ spaceId: spaceSandboxes.spaceId })).map((item) => item.spaceId));
    for (const id of sharedIds) {
      const active = await activeRuns(tx, id, userId);
      for (const { run, stopRequestedAt } of active) if (stopRequestedAt) quiet.push(run.id);
      ended.push(...await endRuns(tx, active.map(({ run }) => run), ["pending", "running"], aborted("Your account was deactivated")));
    }
  }
  return { owned: ownedIds, shared: sharedIds, unbound, audience: [...audience], ended, quiet };
}

/** Tells machines, relays and watchers what a deactivated user's machine access ending changed. */
export async function announceClosedMachines(closed: Awaited<ReturnType<typeof closeUserMachines>>): Promise<void> {
  await unbindSpaceConnections(closed.unbound, "The account was deactivated");
  const quiet = new Set(closed.quiet ?? []);
  await Promise.all(closed.shared.flatMap((id) => [controlMachine(id, "sync"), controlMachine(id, "runs")]));
  await Promise.all([
    publishRunsUpdated(closed.ended),
    publishMachinesChanged(closed.audience),
    ...closed.ended.filter((run) => !quiet.has(run.id)).map((run) => wakeChat(run)
      .catch((error) => logger.warn("[Machines] failed to tell the Chat a run ended", { taskRunId: run.id, error }))),
  ]);
}

/** Stop serving a Space: the owner may stop any on their machine, a user it is shared with only their own. */
export async function unbindMachineSpace(userId: string, name: string, spaceId: string): Promise<string[]> {
  const { machine, owned } = await findMachine(userId, name);
  const updated = await db
    .update(spaceSandboxes)
    .set({ ...offlineSandbox(new Date()), machineId: null, machineRoot: null, machineBinding: null })
    .where(and(eq(spaceSandboxes.spaceId, spaceId), eq(spaceSandboxes.machineId, machine.id), owned ? undefined : ownedBy(userId)))
    .returning({ spaceId: spaceSandboxes.spaceId });
  if (!updated.length) throw new MachineRequestError(404, `${name} does not serve that Space`);
  await unbindSpaceConnections(updated.map((item) => item.spaceId), `${name} no longer serves this Space`);
  await controlMachine(machine.id, "sync");
  return machineAudience(machine.id, machine.userId);
}

/**
 * Share a machine with a user by username: they may serve their own Spaces from folders it allows and
 * run commands on it, as the user it runs as. Sharing again changes nothing.
 */
export async function shareMachine(ownerId: string, name: string, rawUsername: string): Promise<string[]> {
  const machine = await findOwned(ownerId, name);
  const username = rawUsername.trim().replace(/^@/, "").toLowerCase();
  const outcome = await db.transaction(async (tx) => {
    const [grantee] = await tx
      .select({ id: userProfiles.userUuid })
      .from(userProfiles)
      .where(sql`lower(${userProfiles.username}) = ${username}`)
      .limit(1);
    if (!grantee) throw new MachineRequestError(404, `User @${username} not found`);
    if (grantee.id === ownerId) throw new MachineRequestError(400, "A machine cannot be shared with its owner");
    // Accounts are locked in id order before the machine, so deactivation and sharing settle one way.
    const profiles = await tx
      .select({ id: userProfiles.userUuid, username: userProfiles.username, deactivatedAt: userProfiles.deactivatedAt })
      .from(userProfiles)
      .where(inArray(userProfiles.userUuid, [ownerId, grantee.id]))
      .orderBy(asc(userProfiles.userUuid))
      .for("update");
    const owner = profiles.find((profile) => profile.id === ownerId);
    const sharee = profiles.find((profile) => profile.id === grantee.id);
    if (!owner?.username) throw new MachineRequestError(400, "Set a username before sharing a machine");
    if (owner.deactivatedAt) throw new MachineRequestError(403, "The account this machine belongs to is deactivated");
    if (!sharee?.username || sharee.deactivatedAt || sharee.username.toLowerCase() !== username) {
      throw new MachineRequestError(404, `User @${username} not found`);
    }
    // Taken before the grant, as removal and bindings do; a removed machine cannot be shared.
    const [locked] = await tx.select({ id: machines.id }).from(machines).where(eq(machines.id, machine.id)).for("update");
    if (!locked) throw new MachineRequestError(404, `No machine named "${name}"`);
    const inserted = await tx
      .insert(machineGrants)
      .values({ machineId: machine.id, granteeId: grantee.id })
      .onConflictDoNothing()
      .returning({ granteeId: machineGrants.granteeId });
    return { inserted, ownerUsername: owner.username, granteeId: grantee.id };
  });
  if (outcome.inserted.length) {
    await notifier.notify([{
      recipientId: outcome.granteeId,
      kind: "mention",
      groupKey: `machine.shared:${machine.id}`,
      actorId: ownerId,
      payload: { spaceTitle: null, sessionTitle: null, preview: null, machine: sharedMachineRef(outcome.ownerUsername, machine.name) },
    }]).catch((error) => logger.warn("[Machines] failed to notify grantee", { error }));
  }
  return [ownerId, outcome.granteeId];
}

/**
 * End a grant: the grantee's Spaces on the machine stay, unbound and offline, and their commands on it
 * stop. False when there was none.
 */
async function endGrant(machineId: string, granteeId: string): Promise<boolean> {
  const ended = await db.transaction(async (tx) => {
    const [locked] = await tx.select({ id: machines.id }).from(machines).where(eq(machines.id, machineId)).for("update");
    if (!locked) return null;
    const removed = await tx
      .delete(machineGrants)
      .where(and(eq(machineGrants.machineId, machineId), eq(machineGrants.granteeId, granteeId)))
      .returning({ granteeId: machineGrants.granteeId });
    if (!removed.length) return null;
    const unbound = await tx
      .update(spaceSandboxes)
      .set({ ...offlineSandbox(new Date()), machineId: null, machineRoot: null, machineBinding: null })
      .where(and(eq(spaceSandboxes.machineId, machineId), ownedBy(granteeId)))
      .returning({ spaceId: spaceSandboxes.spaceId });
    const active = await activeRuns(tx, machineId, granteeId);
    const runs = await stopRuns(tx, active.map(({ run }) => run), "The machine is no longer shared with you");
    return { runs, unbound: unbound.map((item) => item.spaceId) };
  });
  if (!ended) return false;
  await unbindSpaceConnections(ended.unbound, "The machine is no longer shared with you");
  await Promise.all([controlMachine(machineId, "sync"), controlMachine(machineId, "runs"), publishRunsUpdated(ended.runs)]);
  return true;
}

export async function unshareMachine(ownerId: string, name: string, granteeId: string): Promise<string[]> {
  const machine = await findOwned(ownerId, name);
  if (!await endGrant(machine.id, granteeId)) throw new MachineRequestError(404, `${name} is not shared with that user`);
  return [ownerId, granteeId];
}

/** A user removes a machine shared with them, and stops serving their Spaces from it. */
export async function leaveMachine(userId: string, ref: string): Promise<string[]> {
  const { machine, owned } = await findMachine(userId, ref);
  if (owned) throw new MachineRequestError(400, `${ref} is yours; remove it instead`);
  await endGrant(machine.id, userId);
  return [userId, machine.userId];
}

const ownerActive = sql`not exists (select 1 from ${userProfiles} where ${userProfiles.userUuid} = ${machines.userId} and ${userProfiles.deactivatedAt} is not null)`;

/**
 * The relay accepted the machine's connection. False when the machine was removed, so the relay drops it
 * for good; 403 while its owner's account is deactivated, which stops sandboxd.
 */
export async function machineConnected(machineId: string, connectionId: string, instance?: string): Promise<boolean> {
  const now = new Date();
  const [row] = await db
    .update(machines)
    .set({ connectionId, instanceId: instance ?? null, connectedAt: now, lastSeenAt: now, updatedAt: now })
    .where(and(eq(machines.id, machineId), ownerActive))
    .returning();
  if (!row) {
    const [exists] = await db.select({ id: machines.id }).from(machines).where(eq(machines.id, machineId)).limit(1);
    if (exists) throw new MachineRequestError(403, "The account this machine belongs to is deactivated");
    return false;
  }
  await Promise.all([
    publishMachinesChanged(await machineAudience(row.id, row.userId)),
    // The machine synced when it connected, before this connection was recorded.
    controlMachine(row.id, "runs"),
  ]);
  return true;
}

/**
 * Ignored unless it reports the connection the API knows, since a replaced connection closes after its
 * successor opened. Answers whether it was the current connection.
 */
export async function machineDisconnected(machineId: string, connectionId: string): Promise<boolean> {
  const now = new Date();
  let endedPending: TaskRun[] = [];
  const row = await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(machines)
      .set({ connectionId: null, lastSeenAt: now, updatedAt: now })
      .where(and(eq(machines.id, machineId), eq(machines.connectionId, connectionId)))
      .returning();
    if (updated) {
      await tx.update(spaceSandboxes).set(offlineSandbox(now)).where(eq(spaceSandboxes.machineId, machineId));
      // Ends pending runs in the same transaction: a sync waiting on the machine
      // row sees it offline afterwards and starts nothing.
      const pending = (await activeRuns(tx, machineId)).filter(({ run }) => run.status === "pending").map(({ run }) => run);
      endedPending = await endRuns(tx, pending, ["pending"], aborted("The machine went offline before it started this command"));
    }
    return updated;
  });
  if (!row) return false;
  const bound = await db.select({ spaceId: spaceSandboxes.spaceId }).from(spaceSandboxes).where(eq(spaceSandboxes.machineId, machineId));
  await dropSpaceConnections(bound.map((item) => item.spaceId), "The machine went offline");
  await publishRunsUpdated(endedPending);
  await Promise.all(endedPending.map((run) => wakeChat(run)
    .catch((error) => logger.warn("[Machines] failed to tell the Chat a run ended", { taskRunId: run.id, error }))));
  await publishMachinesChanged(await machineAudience(row.id, row.userId));
  return true;
}

/** The machine says which of its Spaces it serves; only Spaces bound to it change. */
export async function machineServing(machineId: string, connectionId: string, serving: RelayServing): Promise<void> {
  const relay = requireRelay();
  const now = new Date();
  const reported = new Map(serving.map((item) => [item.spaceId, { error: item.error?.slice(0, 500) || null, binding: item.binding }]));
  const row = await db.transaction(async (tx) => {
    const [machine] = await tx
      .update(machines)
      .set({ lastSeenAt: now })
      .where(and(eq(machines.id, machineId), eq(machines.connectionId, connectionId)))
      .returning();
    if (!machine) return null;
    const bound = await tx
      .select({ spaceId: spaceSandboxes.spaceId, binding: spaceSandboxes.machineBinding, status: spaceSandboxes.status })
      .from(spaceSandboxes)
      .where(eq(spaceSandboxes.machineId, machineId))
      .for("update");
    const failed: string[] = [];
    const started: string[] = [];
    for (const { spaceId, binding, status } of bound) {
      const item = reported.get(spaceId);
      // A report for an earlier binding names a folder this Space no longer serves.
      if (item?.binding && binding && item.binding !== binding) continue;
      const error = item ? item.error : "Not served by the machine yet";
      const updated = await tx.update(spaceSandboxes).set(error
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
        }).where(and(eq(spaceSandboxes.spaceId, spaceId), eq(spaceSandboxes.machineId, machineId))).returning({ spaceId: spaceSandboxes.spaceId });
      if (!updated.length) continue;
      if (error) failed.push(spaceId);
      else if (status !== "ready") started.push(spaceId);
    }
    return { machine, failed, started };
  });
  if (row) {
    await Promise.all([
      dropSpaceConnections(row.failed, "The machine stopped serving this Space"),
      publishSpaceRuntimesChanged(row.started),
    ]);
    await publishMachinesChanged(await machineAudience(row.machine.id, row.machine.userId));
  }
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
