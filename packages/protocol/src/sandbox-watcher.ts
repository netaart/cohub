/**
 * A sandbox watcher batch (`fs.changed` / `ports.changed`) as the Space event web clients and hooks
 * receive, so a batch reads the same whichever service relays it.
 */
export function sandboxWatcherEvent(
  kind: string,
  payload: unknown,
): { type: "space.fs.changed" | "space.ports.changed"; payload: Record<string, unknown> } | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const seq = typeof record.seq === "number" ? record.seq : undefined;
  const resync = record.resync === true;
  if (kind === "fs.changed") {
    const changes = Array.isArray(record.changes) ? record.changes : [];
    return {
      type: "space.fs.changed",
      payload: { source: resync && changes.length === 0 ? "sandbox-watch-started" : "sandbox-watch", seq, resync, changes },
    };
  }
  if (kind === "ports.changed") {
    const ports = Array.isArray(record.ports) ? record.ports : [];
    return {
      type: "space.ports.changed",
      payload: { source: resync && ports.length === 0 ? "sandbox-port-watch-started" : "sandbox-port-watch", seq, resync, ports },
    };
  }
  return null;
}
