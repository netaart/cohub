const FORGET_AFTER_MS = 10 * 60 * 1000;
const PRUNE_AT = 1000;

export class EditThrottle {
  private readonly last = new Map<string, number>();

  constructor(private readonly intervalMs: number) {}

  allows(key: string, final: boolean): boolean {
    return final || Date.now() - (this.last.get(key) ?? 0) >= this.intervalMs;
  }

  edited(key: string, final: boolean) {
    if (final) {
      this.last.delete(key);
      return;
    }
    if (this.last.size >= PRUNE_AT) {
      const stale = Date.now() - FORGET_AFTER_MS;
      for (const [entry, at] of this.last) if (at < stale) this.last.delete(entry);
    }
    this.last.set(key, Date.now());
  }
}
