/** The few Redis commands pairing uses, in memory. */
export class FakeRedis {
  values = new Map<string, string>();
  async get(key: string) {
    return this.values.get(key) ?? null;
  }
  async set(key: string, value: string, ..._options: unknown[]) {
    if (this.values.has(key)) return null;
    this.values.set(key, value);
    return "OK";
  }
  async del(...keys: string[]) {
    return keys.filter((key) => this.values.delete(key)).length;
  }
  async getdel(key: string) {
    const value = this.values.get(key) ?? null;
    this.values.delete(key);
    return value;
  }
  pipeline() {
    const commands: Array<() => unknown> = [];
    const chain = {
      incr: (key: string) => {
        commands.push(() => {
          const next = Number(this.values.get(key) ?? 0) + 1;
          this.values.set(key, String(next));
          return next;
        });
        return chain;
      },
      expire: () => {
        commands.push(() => 1);
        return chain;
      },
      exec: async () => commands.map((command) => [null, command()]),
    };
    return chain;
  }
}
