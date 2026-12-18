import { type CohubHttpClient, MACHINE_RUN_STATE_HEADER } from "@neta-art/cohub";

const RETRY_MAX_MS = 5_000;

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
  const encoder = new TextEncoder();
  let offset = 0;
  let failures = 0;
  let offline = false;
  let checkedEnded = false;
  const writeKept = (output: string) => {
    if (offset > 0 || !output) return;
    const bytes = encoder.encode(output);
    write(bytes);
    offset = bytes.byteLength;
  };
  for (;;) {
    const link = await client.machines.output(taskRunId);
    const url = new URL(link.url);
    url.searchParams.set("offset", String(offset));
    const response = await fetch(url, { headers: { authorization: `Bearer ${link.token}` } }).catch(() => null);
    if (response?.ok && response.body) {
      const ended = response.headers.get(MACHINE_RUN_STATE_HEADER) === "ended";
      let complete = true;
      try {
        for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
          write(chunk);
          offset += chunk.byteLength;
          failures = 0;
        }
      } catch {
        // The stream dropped; ask again from where it stopped.
        complete = false;
      }
      if (ended && complete) return offset;
      offline = false;
      continue;
    }
    await response?.body?.cancel();
    const reason = response?.headers.get(MACHINE_RUN_STATE_HEADER);
    if (response?.status === 404 && reason === "lost") {
      notice("The machine no longer has this command's output");
      writeKept(link.output);
      return offset;
    }
    if (link.state === "ended") {
      // Read the finished log once more: the tail in the link is only the last 64 KiB.
      if (!checkedEnded) {
        checkedEnded = true;
        continue;
      }
      if (offset === 0) writeKept(link.output);
      else notice("Could not read the rest of the command's output");
      return offset;
    }
    if (response?.status === 503 && !offline) {
      offline = true;
      notice("The machine is offline; waiting for it to come back");
    }
    // Not started yet, or its output is not readable now: the Task Run says whether it ended.
    const run = await client.tasks.get(taskRunId).then((result) => result.run, () => null);
    if (run && (run.status === "completed" || run.status === "failed")) {
      if (!checkedEnded) {
        checkedEnded = true;
        continue;
      }
      writeKept(link.output);
      return offset;
    }
    failures += 1;
    await sleep(Math.min(RETRY_MAX_MS, 250 * 2 ** Math.min(failures, 5)));
  }
}
