/** A machine's name under its owner, derived from its hostname: lowercase letters, digits and dashes. */
export const MACHINE_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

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

export type Machine = MachineFields & {
  spaces: MachineSpace[];
  grants: MachineGrant[];
};

/** A machine another user shared, addressed as `<owner username>/<name>`. */
export type SharedMachine = MachineFields & { owner: MachineUser };

export type Machines = { machines: Machine[]; shared: SharedMachine[] };

export type MachinePairing = { code: string; expiresAt: string };

export type MachineEnrollInput = { code: string; hostname: string; os: string; arch: string; version?: string };

export type MachineEnrollment = {
  machine: { id: string; name: string };
  /** The machine's own credential, shown once; the API keeps only its hash. */
  credential: string;
};

/** What a machine's credential buys: a short-lived relay token, and the folders to serve. */
export type MachineToken = { token: string; expiresAt: string; relayUrl: string };
export type MachineAssignments = { spaces: { spaceId: string; root: string }[] };
