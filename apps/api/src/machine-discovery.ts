import { machineGrants, machines, userProfiles } from "@cohub/db";
import type { MachineDiscovery } from "@cohub/protocol";
import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import { db } from "./db/index.js";

export async function discoverMachines(userId: string): Promise<MachineDiscovery> {
  const online = sql<boolean>`${machines.connectionId} is not null`;
  const [owned, shared] = await Promise.all([
    db.select({ name: machines.name, online }).from(machines)
      .where(eq(machines.userId, userId)).orderBy(asc(machines.name)),
    db.select({ name: sql<string>`${userProfiles.username} || '/' || ${machines.name}`, online })
      .from(machineGrants)
      .innerJoin(machines, eq(machines.id, machineGrants.machineId))
      .innerJoin(userProfiles, eq(userProfiles.userUuid, machines.userId))
      .where(and(eq(machineGrants.granteeId, userId), isNotNull(userProfiles.username)))
      .orderBy(asc(userProfiles.username), asc(machines.name)),
  ]);
  return { machines: [...owned, ...shared] };
}
