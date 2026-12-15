/** Stop waiting for shared reads without cancelling other callers. Never detach session writes. */
export async function awaitPreparation<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([aborted, run()]);
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}
