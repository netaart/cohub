import * as z from "zod";
import { mentionLabel } from "./notifications.js";

/** A machine's name under its owner, derived from its hostname: lowercase letters, digits and dashes. */
export const MACHINE_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export const MACHINE_MENTION_URI_PREFIX = "cohub://machines/";
/** `address` is `<owner username>/<name>`, so it names the same machine whoever's Turn reads it. */
export const buildMachineMentionMarkdown = (input: { address: string; label: string }) =>
  `@[${mentionLabel(input.label, "machine")}](${MACHINE_MENTION_URI_PREFIX}${input.address})`;

/** A pairing code works once, within this many seconds. */
export const MACHINE_PAIRING_TTL_SECONDS = 10 * 60;

export type MachineUser = {
  id: string;
  username: string | null;
  displayName: string;
  avatarUrl: string | null;
};

/** A Space a machine serves from one of its folders. */
export type MachineSpace = {
  id: string;
  name: string;
  root: string;
  /** The machine's owner, or a user it is shared with. */
  owner: MachineUser;
  /** `serving` while the machine serves it; `error` when the machine could not open its folder. */
  status: "serving" | "offline" | "error";
  error: string | null;
};

export type MachineGrant = { user: MachineUser; createdAt: string };

type MachineFields = {
  id: string;
  name: string;
  hostname: string;
  os: string;
  arch: string;
  version: string | null;
  online: boolean;
  lastSeenAt: string | null;
  createdAt: string;
};

/**
 * A command run on a machine, kept as a Task Run. It runs in its user's home folder, as the user the
 * machine runs as, until it exits or is stopped; `aborted` when stopped, or lost with the machine.
 */
export type MachineRun = {
  /** The Task Run's id. */
  id: string;
  command: string;
  user: MachineUser;
  status: "pending" | "running" | "exited" | "aborted";
  exitCode: number | null;
  createdAt: string;
  finishedAt: string | null;
};

export type Machine = MachineFields & {
  spaces: MachineSpace[];
  grants: MachineGrant[];
  /** The latest runs on it, everyone's. */
  runs: MachineRun[];
};

/**
 * A machine another user shared. Its `name` is `<owner username>/<name>`, which addresses it;
 * `spaces` and `runs` are the caller's own.
 */
export type SharedMachine = MachineFields & { owner: MachineUser; spaces: MachineSpace[]; runs: MachineRun[]; sharedAt: string };

export type Machines = { machines: Machine[]; shared: SharedMachine[] };

/** Addresses accepted by `run`, without account details, Spaces or command history. */
export type MachineDiscovery = { machines: Pick<MachineFields, "name" | "online">[] };

/**
 * A port of a machine. Whoever has its `url` can open it until the port is closed, which `expiresIn: null` says;
 * a number is the seconds left on a machine whose Cohub is older.
 */
export type MachinePort = { port: number; url: string; expiresIn: number | null };

export type MachineTransferTicket = { url: string; token: string; expiresAt: string };

export type MachinePairing = { code: string; expiresAt: string };

export type MachineEnrollInput = { code: string; hostname: string; os: string; arch: string; version?: string };

export type MachineEnrollment = {
  machine: { id: string; name: string };
  /** The machine's own credential, shown once; the API keeps only its hash. */
  credential: string;
};

/** What a machine's credential buys: a short-lived relay token, and the folders to serve. */
export type MachineToken = { token: string; expiresAt: string; relayUrl: string };
/** Lets a machine run the local Harnesses of one Space it serves, for a few minutes. */
export type MachineRuntimeToken = { token: string; expiresAt: string };

export type MachineAssignments = { spaces: { spaceId: string; root: string; binding: string }[] };

/**
 * Folders of a machine, for picking one to serve. Without a path: the allowed folders themselves;
 * with one inside them, its subfolders. Only the machine's owner may ask for folders outside them,
 * and then the listing without a path has the places to start from.
 */
export type MachineFolders = {
  path: string | null;
  /** The folder above `path`, while that is still allowed. */
  parent: string | null;
  folders: { name: string; path: string }[];
};

export const MACHINE_COMMAND_MAX_LENGTH = 16 * 1024;

/** A command started on a machine; follow it with `tasks.get`, and its output with an output link. */
export type MachineRunStarted = { taskRunId: string };

/**
 * Where a run's whole output streams from the machine: GET it with the token as a Bearer, from byte
 * `offset`. The stream follows the run until it ends or stays quiet for a while; the state header
 * says whether the run had ended when the stream began. `state` says how the run stands now, and
 * `output` is the last bytes its Task Run keeps once it ended, for when the machine can't be reached.
 */
export type MachineRunOutputLink = {
  url: string;
  token: string;
  expiresAt: string;
  state: "pending" | "running" | "ended";
  output: string;
};
export { MACHINE_RUN_STATE_HEADER } from "./relay/index.js";

/** The last bytes of a run's output its Task Run keeps; the machine keeps all of it. */
export const MACHINE_RUN_OUTPUT_TAIL_BYTES = 64 * 1024;

/** How a run ended on the machine; it reports this until the API has it. */
const machineRunEndSchema = z.object({
  id: z.uuid(),
  reason: z.enum(["exited", "aborted"]),
  exitCode: z.number().int().nullable(),
  message: z.string().max(1024).optional(),
  /** The last MACHINE_RUN_OUTPUT_TAIL_BYTES of its output. */
  output: z.string().max(MACHINE_RUN_OUTPUT_TAIL_BYTES),
  outputTruncated: z.boolean(),
  durationMs: z.number().int().nonnegative(),
}).strict();
export type MachineRunEnd = z.infer<typeof machineRunEndSchema>;

/** How many ended runs one report carries; the machine sends the rest in the next. */
export const MACHINE_RUNS_REPORT_MAX_ENDED = 20;

/** A machine's runs: those it runs now, and those that ended since it last reported. */
export const MACHINE_RUNS_MAX_RUNNING = 1000;
export const MACHINE_SPACES_MAX = 1000;
/** How much of one sync's start orders the machine reads; more waits for its next sync. */
export const MACHINE_RUNS_START_BUDGET_BYTES = 3 * 1024 * 1024;

export const machineRunsReportSchema = z.object({
  running: z.array(z.uuid()).max(MACHINE_RUNS_MAX_RUNNING),
  /** The sandboxd instance reporting; another instance's claims and losses are ignored while it is current. */
  instance: z.string().max(64).optional(),
  /** Ended runs whose ends are still queued past `ended`, so Cohub does not take them for lost. */
  ending: z.array(z.uuid()).max(10000).optional(),
  ended: z.array(machineRunEndSchema).max(MACHINE_RUNS_REPORT_MAX_ENDED),
  /** The machine's sandboxd is stopping: end what it has not started and start nothing new. */
  stopping: z.boolean().optional(),
}).strict();
export type MachineRunsReport = z.infer<typeof machineRunsReportSchema>;

/** What the machine is to do: start new runs, and stop some it runs. */
export type MachineRunsOrders = { start: { id: string; command: string }[]; stop: string[] };
