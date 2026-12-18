import { type CohubHttpClient, MACHINE_RUN_STATE_HEADER, type MachineRunOutputLink } from "@neta-art/cohub";

const RETRY_MAX_MS = 5_000;
const LINK_MARGIN_MS = 60_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Streams a run's whole output from its machine into `write` until the run ends, resuming where a
 * dropped stream stopped. Answers how many bytes it wrote; none when the machine no longer has them.
 */
export async function followRunOutput(
  client: CohubHttpClient,
  taskRunId: string,
  write: (chunk: Uint8Array) => void,
  notice: (message: string) => void,
): Promise<number> {
  let offset = 0;
  let link: MachineRunOutputLink | null = null;
  let failures = 0;
  let offline = false;
  for (;;) {
    if (!link || Date.parse(link.expiresAt) - Date.now() < LINK_MARGIN_MS) link = await client.machines.output(taskRunId);
    const url = new URL(link.url);
    url.searchParams.set("offset", String(offset));
    const response = await fetch(url, { headers: { authorization: `Bearer ${link.token}` } }).catch(() => null);
    if (response?.ok && response.body) {
      const ended = response.headers.get(MACHINE_RUN_STATE_HEADER) === "ended";
      try {
        for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
          write(chunk);
          offset += chunk.byteLength;
          failures = 0;
        }
      } catch {
        // The stream dropped; ask again from where it stopped.
      }
      if (ended) return offset;
      offline = false;
      continue;
    }
    await response?.body?.cancel();
    if (response?.status === 401 || response?.status === 403) link = null;
    if (response?.status === 503 && !offline) {
      offline = true;
      notice("The machine is offline; waiting for it to come back");
    }
    // Not started yet, or its output is gone: the Task Run says which.
    const { run } = await client.tasks.get(taskRunId);
    if (run.status === "completed" || run.status === "failed") return offset;
    failures += 1;
    await sleep(Math.min(RETRY_MAX_MS, 250 * 2 ** Math.min(failures, 5)));
  }
}
