import { setTimeout as sleep } from "node:timers/promises";

const DEFAULT_GENERATION_BASE_URL = "https://router.neta.art";
const POLL_RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000, 30_000, 30_000];
const TRANSIENT_POLL_STATUSES = new Set([408, 425, 429]);

export type GenerationSubmission = { url: string; status: number; body: string };

export type GenerationSubmissions = {
  previous: GenerationSubmission | null;
  save: (submission: GenerationSubmission) => Promise<void>;
};

async function readResponse(response: Response): Promise<{ response: Response; body: Buffer }> {
  const body = Buffer.from(await response.arrayBuffer());
  const { status, statusText, headers } = response;
  return { response: new Response(body.length > 0 ? body : null, { status, statusText, headers }), body };
}

const isTransientPollStatus = (status: number) => status >= 500 || TRANSIENT_POLL_STATUSES.has(status);

async function pollWithRetry(poll: () => Promise<Response>, signal: AbortSignal | undefined, delaysMs: readonly number[]) {
  for (const delayMs of delaysMs) {
    try {
      const { response } = await readResponse(await poll());
      if (!isTransientPollStatus(response.status)) return response;
    } catch (error) {
      if (signal?.aborted) throw error;
    }
    await sleep(delayMs, undefined, { signal });
  }
  return poll();
}

export function createGenerationTaskFetch(
  taskRunId: string,
  {
    baseUrl = DEFAULT_GENERATION_BASE_URL,
    fetchFn = globalThis.fetch,
    onGatewayRequest,
    submissions,
    pollRetryDelaysMs = POLL_RETRY_DELAYS_MS,
  }: {
    baseUrl?: string;
    fetchFn?: typeof fetch;
    onGatewayRequest?: () => void;
    submissions?: GenerationSubmissions;
    pollRetryDelaysMs?: readonly number[];
  } = {},
): typeof fetch {
  const gateway = new URL(baseUrl);
  const basePath = gateway.pathname.replace(/\/+$/, "");
  let previous = submissions?.previous ?? null;
  let unsaved: GenerationSubmission | null = null;
  let submitted = false;

  return async (input, init) => {
    const request = input instanceof Request ? input : undefined;
    const url = new URL(request ? request.url : String(input));
    if (
      url.origin !== gateway.origin ||
      (url.pathname !== basePath && !url.pathname.startsWith(`${basePath}/`))
    ) {
      return fetchFn(input, init);
    }

    onGatewayRequest?.();
    const headers = new Headers(init?.headers ?? request?.headers);
    headers.set("X-Cohub-Task-Id", taskRunId);
    const redirect = (init?.redirect ?? request?.redirect) === "manual" ? "manual" : "error";
    const send = () => fetchFn(input, { ...init, headers, redirect });
    const method = (init?.method ?? request?.method ?? "GET").toUpperCase();

    if (method === "GET" && submitted) {
      if (unsaved) await submissions?.save(unsaved);
      unsaved = null;
      return pollWithRetry(send, init?.signal ?? request?.signal, pollRetryDelaysMs);
    }
    if (method !== "POST") return send();

    if (previous?.url === url.href) {
      const { status, body } = previous;
      previous = null;
      submitted = true;
      return new Response(body, { status, headers: { "content-type": "application/json" } });
    }
    const response = await send();
    if (!response.ok || !response.headers.get("content-type")?.includes("json")) return response;
    const read = await readResponse(response);
    submitted = true;
    unsaved = { url: url.href, status: response.status, body: read.body.toString() };
    return read.response;
  };
}
