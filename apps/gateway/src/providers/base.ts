import type { ChannelSenderRole, ConnectionEventType } from "@cohub/protocol";
import type { ChannelConfig, GatewayInboundEvent, GatewayListenerChannel, PlannedGatewayOutboundCommand } from "@cohub/protocol/gateway";

export class OutboundDeliveryUnknownError extends Error {
  override name = "OutboundDeliveryUnknownError";
}

export type GatewayOutboundResult = {
  success: boolean;
  error?: string;
  externalMessageId?: string;
  deferred?: boolean;
  retryable?: boolean;
};

export type GatewayOutboundContext = {
  signal: AbortSignal;
  checkpoint: <T, P = undefined>(itemId: string, send: (prepared: P) => Promise<T>, prepare?: () => Promise<P>) => Promise<T>;
};

/** Where a message is and how it addresses the bot. The host decides from these which Space channel hears it. */
export type InboundFacts = {
  /** Thread, chat and server ids, most specific first. */
  scope: string[];
  direct: boolean;
  mentioned: boolean;
  names?: Record<string, string | null | undefined>;
};

/** The Space channel an inbound message was routed to. */
export type Admission = {
  channelId: string;
  config: ChannelConfig | null;
  /** False when the Space only receives the message as a hook event: no typing signal, no media to fetch. */
  chat: boolean;
};

export type ListenerEvent = {
  id: string;
  type: Exclude<ConnectionEventType, "message">;
  scope: string[];
  admittedChannelId?: string;
  messageId?: string | null;
  actor?: { id: string; name?: string | null; role?: ChannelSenderRole | null } | null;
  data: Record<string, unknown>;
};

export type ListenerContext = {
  /** The connection it listens on; names its health and stored state. */
  id: string;
  credentials: Record<string, unknown>;
  /** Every Space channel on the connection, read afresh; throws rather than answer with none when it cannot read them. */
  channels(): Promise<GatewayListenerChannel[]>;
  /** The Space channel that owns a conversation, whatever the message says. */
  route(scope: string[]): Promise<Admission | null>;
  /** The Space channel that answers this message, or null when nobody does: ask before doing any work for it. */
  admit(facts: InboundFacts): Promise<Admission | null>;
  emit(event: GatewayInboundEvent): Promise<void>;
  event(event: ListenerEvent): Promise<void>;
  /** The service refused this sign-in for good: the user has to connect the account again. */
  refused(reason: string): void;
};

/** A connector's live side: it hears the service for one account and delivers replies into it. */
export interface ConnectorListener {
  destroy(): void;
  receive?(payload: unknown): Promise<void>;
  channelsChanged?(): void;
  deliver(cmd: PlannedGatewayOutboundCommand, admission: Admission, context?: GatewayOutboundContext): Promise<GatewayOutboundResult>;
}

export type ListenerFactory = (context: ListenerContext) => ConnectorListener;
