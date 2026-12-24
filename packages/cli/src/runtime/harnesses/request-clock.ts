import { TURN_MAX_REQUESTS, type RequestMetric, type RuntimeMessage } from "@neta-art/cohub";

type Details = { provider?: string | null; model?: string | null; usage?: RuntimeMessage["usage"]; status?: RequestMetric["status"] };
type Open = { metric: RequestMetric; lastOutput: number };

const requestUsage = ({ input, output, cacheRead, cacheWrite, totalTokens, cost }: NonNullable<RuntimeMessage["usage"]>): RequestMetric["usage"] =>
  Object.fromEntries(Object.entries({ input, output, cacheRead, cacheWrite, totalTokens, cost }).filter(([, value]) => value != null));

/**
 * A Turn's model requests: each starts when the harness begins waiting on the model (prompt sent, tool
 * result back) and ends when the harness says so, or at its last output.
 */
export class RequestClock {
  private readonly requests: RequestMetric[] = [];
  private open: Open | null = null;
  private readyAt: number | null = null;
  private count = 0;

  constructor(private readonly source: { provider?: string | null; model?: string | null } = {}, private readonly now: () => number = Date.now) {}

  static recorded(source: { provider?: string | null; model?: string | null } = {}) {
    return new RequestClock(source, () => { throw new Error("A recorded request clock needs each event's time"); });
  }

  ready(at = this.now()) {
    if (!Number.isFinite(at)) return;
    this.readyAt = Math.max(this.readyAt ?? at, at);
  }

  running(at = this.now()) {
    if (!Number.isFinite(at)) return;
    const open = this.request(at);
    open.lastOutput = Math.max(open.lastOutput, at);
  }

  output(at = this.now()) {
    if (!Number.isFinite(at)) return;
    const open = this.request(at);
    open.metric.firstTokenMs ??= Math.max(0, at - open.metric.startedAt);
    open.lastOutput = Math.max(open.lastOutput, at);
  }

  end(details: Details = {}, at = this.now()) {
    if (Number.isFinite(at)) this.close(this.open ?? this.opened(at), at, details);
    else this.settle(details);
  }

  settle(details: Details = {}) {
    if (this.open) this.close(this.open, this.open.lastOutput, details);
  }

  finish(status: "completed" | "failed" | "interrupted", stoppedAt?: number): RequestMetric[] {
    const at = this.open && status === "interrupted" ? stoppedAt ?? this.now() : Number.NaN;
    if (this.open && Number.isFinite(at)) this.close(this.open, at, { status });
    else this.settle({ status });
    return this.requests.slice(-TURN_MAX_REQUESTS);
  }

  private request(at: number): Open {
    this.open ??= this.opened(at);
    return this.open;
  }

  private opened(at: number): Open {
    const startedAt = Math.min(this.readyAt ?? at, at);
    return { metric: { id: `harness-${++this.count}`, provider: this.source.provider ?? "", model: this.source.model ?? "", startedAt, status: "running" }, lastOutput: at };
  }

  private close(open: Open, at: number, details: Details) {
    const { metric } = open;
    const completedAt = Math.max(at, metric.startedAt);
    const durationMs = completedAt - metric.startedAt;
    this.requests.push({
      ...metric,
      provider: details.provider || metric.provider,
      model: details.model || metric.model,
      completedAt,
      durationMs,
      ...(metric.firstTokenMs != null ? { firstTokenMs: Math.min(metric.firstTokenMs, durationMs), outputDurationMs: Math.max(0, durationMs - metric.firstTokenMs) } : {}),
      status: details.status ?? "completed",
      ...(details.usage ? { usage: requestUsage(details.usage) } : {}),
    });
    this.open = null;
    this.readyAt = Math.max(this.readyAt ?? completedAt, completedAt);
  }
}
