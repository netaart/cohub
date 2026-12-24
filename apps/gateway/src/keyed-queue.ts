export class KeyedQueue {
  private readonly tails = new Map<string, Promise<void>>();

  push(key: string, task: () => Promise<void>) {
    const result = (this.tails.get(key) ?? Promise.resolve()).then(task);
    const next = result.catch(() => undefined);
    this.tails.set(key, next);
    void next.finally(() => {
      if (this.tails.get(key) === next) this.tails.delete(key);
    });
    return result;
  }
}
