import { SETTLED_TURN_STATUSES } from "@cohub/protocol/model";
import type { RealtimeEnvelope } from "@cohub/protocol/realtime";

export type WatchedTurn = {
  id: string;
  status: string;
  assistantText?: string | null;
  summary?: { mergedIntoTurnId?: string | null } | null;
};

const POLL_MS = 30_000;
const watchers = new Map<string, Set<(turn: WatchedTurn) => void>>();

const isSettled = (turn: WatchedTurn) => (SETTLED_TURN_STATUSES as readonly string[]).includes(turn.status);

const settle = (turn: WatchedTurn) => {
  const listeners = watchers.get(turn.id);
  if (!listeners || !isSettled(turn)) return;
  watchers.delete(turn.id);
  for (const listener of listeners) listener(turn);
};

const watch = (turnId: string, listener: (turn: WatchedTurn) => void) => {
  const listeners = watchers.get(turnId) ?? new Set();
  listeners.add(listener);
  watchers.set(turnId, listeners);
  return () => {
    listeners.delete(listener);
    if (!listeners.size && watchers.get(turnId) === listeners) watchers.delete(turnId);
  };
};

export const observeTurnEvent = (envelope: RealtimeEnvelope) => {
  if (!watchers.size || (envelope.type !== "session.turn.updated" && envelope.type !== "session.turn.finalized")) return;
  const turn = (envelope.payload as { turn?: WatchedTurn }).turn;
  if (turn?.id) settle(turn);
};

export const followTurn = (
  turnId: string,
  read: (turnId: string) => Promise<WatchedTurn | null>,
  onSettled: (turn: WatchedTurn) => void,
) => {
  let current = turnId;
  let unwatch = () => {};
  const check = () => void read(current).then((turn) => turn && settle(turn)).catch(() => undefined);
  const follow = (id: string) => {
    unwatch();
    current = id;
    unwatch = watch(id, (turn) => {
      const next = turn.status === "merged" ? turn.summary?.mergedIntoTurnId : null;
      if (next) return follow(next);
      stop();
      onSettled(turn);
    });
    check();
  };
  const poll = setInterval(check, POLL_MS);
  const stop = () => {
    clearInterval(poll);
    unwatch();
  };
  follow(turnId);
  return stop;
};
