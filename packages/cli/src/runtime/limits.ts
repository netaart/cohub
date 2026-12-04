import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { runtimeLimitsSchema, usageLimitsSchema, type LocalHarness, type RuntimeLimits, type UsageLimits } from "@neta-art/cohub";

export class HarnessLimits {
  private value: RuntimeLimits = {};
  private readonly listeners = new Set<() => void>();
  private saving: Promise<void> = Promise.resolve();

  constructor(private readonly path: string | null = null) {}

  get current(): RuntimeLimits { return this.value; }

  async load(): Promise<void> {
    if (!this.path) return;
    try { this.value = runtimeLimitsSchema.parse(JSON.parse(await readFile(this.path, "utf8"))); }
    catch { /* Missing or unreadable: quotas reappear with the next report. */ }
  }

  report(harness: LocalHarness, reported: UsageLimits | null): void {
    const parsed = reported && usageLimitsSchema.safeParse(reported);
    if (!parsed?.success) return;
    const limits = parsed.data;
    const accounts = this.value[harness] ?? [];
    const index = accounts.findIndex((entry) => entry.provider === limits.provider);
    const previous = accounts[index];
    const kept = previous?.windows.map((window) => limits.windows.find((next) => next.id === window.id) ?? window) ?? [];
    const windows = [...kept, ...limits.windows.filter((next) => !kept.some((window) => window.id === next.id))].slice(0, 16);
    const entry = { ...limits, plan: limits.plan ?? previous?.plan ?? null, windows };
    const merged = index < 0 ? [...accounts, entry].slice(-8) : accounts.map((account, at) => at === index ? entry : account);
    if (isDeepStrictEqual(accounts, merged)) return;
    this.value = { ...this.value, [harness]: merged };
    this.save();
    for (const listener of this.listeners) listener();
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private save(): void {
    const path = this.path;
    if (!path) return;
    this.saving = this.saving.then(async () => {
      const temporary = `${path}.${process.pid}.tmp`;
      await mkdir(dirname(path), { recursive: true });
      await writeFile(temporary, JSON.stringify(this.value));
      await rename(temporary, path);
    }).catch(() => undefined);
  }
}
