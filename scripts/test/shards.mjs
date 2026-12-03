import { readFileSync } from "node:fs";

const TIMINGS = new URL("./timings.json", import.meta.url);

export function readTimings() {
  return JSON.parse(readFileSync(TIMINGS, "utf8"));
}

export function parseShard(value) {
  const match = /^(\d+)\/(\d+)$/.exec(value);
  const index = Number(match?.[1]);
  const total = Number(match?.[2]);
  if (!match || index < 1 || index > total) {
    throw new Error(`COHUB_TEST_SHARD must be <index>/<total> such as 2/3, got "${value}"`);
  }
  return { index, total };
}

/**
 * Places recorded units longest first, each onto the lightest shard. Units
 * without a recorded time are spread by a hash of their id.
 */
export function planShards(timings, total) {
  const loads = new Array(total).fill(0);
  const owners = new Map();
  const units = Object.entries(timings).sort(
    ([a, left], [b, right]) => right - left || (a < b ? -1 : 1),
  );
  for (const [unit, seconds] of units) {
    const lightest = loads.indexOf(Math.min(...loads));
    owners.set(unit, lightest + 1);
    loads[lightest] += seconds;
  }
  return (unit) => owners.get(unit) ?? (hash(unit) % total) + 1;
}

function hash(text) {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    value = Math.imul(value ^ text.charCodeAt(index), 0x01000193) >>> 0;
  }
  return value;
}
