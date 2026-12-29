import assert from "node:assert/strict";
import { after, test } from "node:test";
import { spaceWorkspaceUsage } from "@cohub/db";
import { toWorkspaceUsage } from "@cohub/protocol";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { createTestDatabase } from "../../../scripts/test/database.mjs";
import { createStderrClassifier, PDU_VERSION, parsePduOutput } from "../src/system/jobs/workspace-usage/pdu.js";
import { claimScan, findDueWorkspaces, finishScan, SCAN_LEASE_MS, SCAN_PRIORITY } from "../src/system/jobs/workspace-usage/policy.js";

const client = await createTestDatabase();
const db = drizzle(client);
after(() => client.close());

const jsonOut = (size: number) => JSON.stringify({ pdu: PDU_VERSION, unit: "bytes", tree: { name: "/w", size, children: [] } });

test("pdu output keeps readable bytes on descendant permission errors and rejects root or I/O errors", () => {
  const root = "/space-storage/s1/workspace";

  const clean = createStderrClassifier(root);
  clean.push(`[error] symlink_metadata "${root}/gone": No such file or directory (os error 2)\n`);
  assert.deepEqual(parsePduOutput(jsonOut(4096), clean.end(), 0), { bytes: 4096, error: null });

  const partial = createStderrClassifier(root);
  partial.push(`[error] read_dir "${root}/locked": Permission denied (os error 13)\n`);
  const partialOut = parsePduOutput(jsonOut(8192), partial.end(), 0);
  assert.equal(partialOut.bytes, 8192);
  assert.match(partialOut.error ?? "", /Permission denied \(os error 13\)$/);

  const rootDenied = createStderrClassifier(root);
  rootDenied.push(`[error] read_dir "${root}": Permission denied (os error 13)\n`);
  assert.throws(() => parsePduOutput(jsonOut(4096), rootDenied.end(), 0), /pdu read error:/);

  const mixedIo = createStderrClassifier(root);
  mixedIo.push(`[error] read_dir "${root}/locked": Permission denied (os error 13)\n`);
  mixedIo.push(`[error] read_dir "${root}/bad": Input/output error (os error 5)\n`);
  assert.throws(() => parsePduOutput(jsonOut(8192), mixedIo.end(), 0), /\(os error 5\)$/);

  const huge = createStderrClassifier(root);
  const deepSeg = "z".repeat(10_000);
  huge.push(`[error] symlink_metadata "${root}/${deepSeg}`);
  huge.push(`/${deepSeg}": File name too long (os error 36)\n`);
  const ended = huge.end();
  assert.equal(ended.fatal?.length, 300);
  assert.match(ended.fatal ?? "", /^\[error\] symlink_metadata "\/space-storage\/s1\/workspace\/z+/);
  assert.match(ended.fatal ?? "", /: File name too long \(os error 36\)$/);
});

test("partial scans update readable bytes with backoff while hard failures preserve prior bytes", async () => {
  const spaceId = crypto.randomUUID();
  await client.exec(`
    INSERT INTO v2.spaces (id, user_uuid, name, created_at) VALUES ('${spaceId}', 'u1', 'Partial', now() - interval '1 hour');
    INSERT INTO v2.space_sandboxes (space_id, provider, status, stopped_at, updated_at)
      VALUES ('${spaceId}', 'cloud', 'stopped', now() - interval '30 minutes', now() - interval '30 minutes');
  `);

  const firstDue = (await findDueWorkspaces(db as never, 5, spaceId)).candidates[0];
  assert.equal(firstDue?.priority, SCAN_PRIORITY.stopped);
  const attempt1 = await claimScan(db as never, spaceId, firstDue?.attemptedAt ?? null, SCAN_LEASE_MS);
  assert.ok(attempt1);
  await finishScan(db as never, spaceId, attempt1, { bytes: 50_000, error: "pdu read error: locked (os error 13)" });

  let [row] = await db.select().from(spaceWorkspaceUsage).where(eq(spaceWorkspaceUsage.spaceId, spaceId));
  assert.equal(row?.bytes, 50_000);
  assert.equal(row?.failures, 1);
  assert.deepEqual(
    toWorkspaceUsage(row, { status: "stopped", stoppedAt: new Date(Date.now() - 30 * 60_000), lastActivityAt: null }),
    { bytes: 50_000, measuredAt: attempt1.toISOString(), status: "error" },
  );

  // Backoff suppresses immediate retry, then re-queues even while stopped.
  assert.equal((await findDueWorkspaces(db as never, 5, spaceId)).candidates.length, 0);
  await client.query(
    `UPDATE v2.space_workspace_usage SET attempted_at = now() - interval '20 minutes', measured_at = now() - interval '20 minutes' WHERE space_id = $1`,
    [spaceId],
  );
  const retryDue = (await findDueWorkspaces(db as never, 5, spaceId)).candidates[0];
  assert.ok(retryDue);

  // Hard failure keeps the last readable bytes.
  const attempt2 = await claimScan(db as never, spaceId, retryDue.attemptedAt, SCAN_LEASE_MS);
  assert.ok(attempt2);
  await finishScan(db as never, spaceId, attempt2, { error: "pdu timed out" });
  [row] = await db.select().from(spaceWorkspaceUsage).where(eq(spaceWorkspaceUsage.spaceId, spaceId));
  assert.equal(row?.bytes, 50_000);
  assert.equal(row?.failures, 2);

  // Subsequent clean scan clears error and failures.
  await client.query(`UPDATE v2.space_workspace_usage SET attempted_at = now() - interval '1 hour' WHERE space_id = $1`, [spaceId]);
  const cleanDue = (await findDueWorkspaces(db as never, 5, spaceId)).candidates[0];
  assert.ok(cleanDue);
  const attempt3 = await claimScan(db as never, spaceId, cleanDue.attemptedAt, SCAN_LEASE_MS);
  assert.ok(attempt3);
  await finishScan(db as never, spaceId, attempt3, { bytes: 60_000 });
  [row] = await db.select().from(spaceWorkspaceUsage).where(eq(spaceWorkspaceUsage.spaceId, spaceId));
  assert.equal(row?.bytes, 60_000);
  assert.equal(row?.failures, 0);
  assert.equal(row?.error, null);
});

test("sandboxes stuck in provisioning are measured once after settling", async () => {
  const freshId = crypto.randomUUID();
  const stuckId = crypto.randomUUID();
  await client.exec(`
    INSERT INTO v2.spaces (id, user_uuid, name, created_at) VALUES
      ('${freshId}', 'u1', 'FreshProv', now() - interval '10 minutes'),
      ('${stuckId}', 'u1', 'StuckProv', now() - interval '2 days');
    INSERT INTO v2.space_sandboxes (space_id, provider, status, last_activity_at, updated_at) VALUES
      ('${freshId}', 'cloud', 'provisioning', now() - interval '1 minute', now() - interval '1 minute'),
      ('${stuckId}', 'cloud', 'provisioning', now() - interval '2 days', now() - interval '2 days');
  `);

  assert.equal((await findDueWorkspaces(db as never, 5, freshId)).candidates.length, 0);
  const due = (await findDueWorkspaces(db as never, 5, stuckId)).candidates[0];
  assert.equal(due?.priority, SCAN_PRIORITY.idle);

  const attemptedAt = await claimScan(db as never, stuckId, due?.attemptedAt ?? null, SCAN_LEASE_MS);
  assert.ok(attemptedAt);
  await finishScan(db as never, stuckId, attemptedAt, { bytes: 12_288 });

  assert.equal((await findDueWorkspaces(db as never, 5, stuckId)).candidates.length, 0);
});
