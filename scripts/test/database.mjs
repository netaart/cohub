import { createHash } from "node:crypto";
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";

const root = fileURLToPath(new URL("../../", import.meta.url));
const migrationsDirectory = join(root, "apps/api/drizzle/v2");
const cacheDirectory = join(root, "node_modules/.cache/cohub-test-db");
const pgliteVersion = JSON.parse(readFileSync(join(root, "node_modules/@electric-sql/pglite/package.json"), "utf8")).version;
const extensions = { pg_trgm };
const LOCK_STALE_MS = 120_000;
const SNAPSHOT_MAX_AGE_MS = 7 * 24 * 60 * 60_000;
const LEAK_CHECK_DELAY_MS = 2_000;

export const migrationTags = JSON.parse(readFileSync(join(migrationsDirectory, "meta/_journal.json"), "utf8")).entries.map(
  (entry) => entry.tag,
);

export function migrationSql(tag) {
  return readFileSync(join(migrationsDirectory, `${tag}.sql`), "utf8").replaceAll("--> statement-breakpoint", "");
}

export async function createTestDatabase({ before } = {}) {
  const end = before === undefined ? migrationTags.length : migrationTags.indexOf(before);
  if (end < 0) throw new Error(`Unknown migration "${before}"; expected a tag from apps/api/drizzle/v2/meta/_journal.json`);
  return open(migrationTags.slice(0, end));
}

export function createBlankTestDatabase() {
  return open([]);
}

const snapshots = new Map();
const opened = new Set();

// An open PGlite can keep its process alive long after the tests end.
async function failOnLeakedDatabases() {
  const leaked = [...opened].filter((client) => !client.closed);
  if (leaked.length === 0) return;
  process.stderr.write(`${leaked.length} test database(s) were left open; close each with after(() => client.close())\n`);
  process.exitCode = 1;
  await Promise.all(leaked.map((client) => client.close()));
}
process.once("beforeExit", failOnLeakedDatabases);
after(() => {
  setTimeout(failOnLeakedDatabases, LEAK_CHECK_DELAY_MS).unref();
});

async function open(tags) {
  const sql = tags.map(migrationSql);
  const key = createHash("sha256").update(JSON.stringify([pgliteVersion, Object.keys(extensions), tags, sql])).digest("hex").slice(0, 16);
  let snapshot = snapshots.get(key);
  if (!snapshot) {
    snapshot = readSnapshot(key, sql);
    snapshots.set(key, snapshot);
  }
  const client = await PGlite.create({ extensions, loadDataDir: new Blob([await snapshot]) });
  opened.add(client);
  return client;
}

async function readSnapshot(key, sql) {
  const file = join(cacheDirectory, `${key}.tar`);
  const lock = `${file}.lock`;
  mkdirSync(cacheDirectory, { recursive: true });
  for (;;) {
    const cached = readIfPresent(file);
    if (cached) return cached;
    let handle;
    try {
      handle = openSync(lock, "wx");
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      if (Date.now() - modifiedAt(lock) > LOCK_STALE_MS) rmSync(lock, { force: true });
      await sleep(100);
      continue;
    }
    try {
      const built = readIfPresent(file);
      if (built) return built;
      const bytes = await buildSnapshot(sql);
      const temporary = `${file}.${process.pid}.tmp`;
      writeFileSync(temporary, bytes);
      renameSync(temporary, file);
      pruneSnapshots();
      return bytes;
    } finally {
      closeSync(handle);
      rmSync(lock, { force: true });
    }
  }
}

function readIfPresent(file) {
  try {
    return readFileSync(file);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return null;
  }
}

function pruneSnapshots() {
  for (const name of readdirSync(cacheDirectory)) {
    const path = join(cacheDirectory, name);
    if (name.endsWith(".tar") && Date.now() - modifiedAt(path) > SNAPSHOT_MAX_AGE_MS) rmSync(path, { force: true });
  }
}

function modifiedAt(path) {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return Date.now();
  }
}

async function buildSnapshot(sql) {
  const client = await PGlite.create({ extensions });
  try {
    for (const statements of sql) await client.exec(statements);
    return Buffer.from(await (await client.dumpDataDir("none")).arrayBuffer());
  } finally {
    await client.close();
  }
}
