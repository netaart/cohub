import type { GatewayOutboundCommand } from "@cohub/protocol/gateway";

export interface DiscordDeliveryPlan {
  adapter: "discord";
  mode: "send" | "upsert";
  primaryText: string;
  continuationChunks: string[];
  attachments: GatewayMediaItem[];
  replyToExternalMessageId?: string;
  turnAnchorMessageId?: string | null;
  preferredEditExternalMessageId?: string | null;
}

export type GatewayMediaKind = "image" | "voice" | "video" | "file";

export interface GatewayMediaItem {
  kind: GatewayMediaKind;
  source: { type: "url"; url: string } | { type: "base64"; media_type: string; data: string };
  filename?: string;
  mediaType?: string;
}

export interface FeishuImageToUpload {
  source: { type: "base64"; media_type: string; data: string } | { type: "url"; url: string };
}

export interface FeishuDeliveryPlan {
  adapter: "feishu";
  mode: "create_or_update";
  renderMode: "card" | "post";
  msgType: "interactive" | "post";
  content: string;
  /** Feishu image keys (img_v3_*) — can be sent directly. */
  imageKeys: string[];
  /** Images that must be uploaded to Feishu first to obtain an image_key. */
  imagesToUpload: FeishuImageToUpload[];
  mediaItems?: GatewayMediaItem[];
  replyToExternalMessageId?: string;
  turnAnchorMessageId?: string | null;
  preferredEditExternalMessageId?: string | null;
}

export type QQMediaKind = GatewayMediaKind;
export type QQMediaItem = GatewayMediaItem;

export interface QQDeliveryPlan {
  adapter: "qq";
  mode: "send" | "stream" | "skip";
  chunks: string[];
  mediaItems: QQMediaItem[];
  streamText?: string;
  streamState?: "generating" | "done";
  eventId?: string | null;
  turnAnchorMessageId?: string | null;
  replyToExternalMessageId?: string;
}

export type GatewayDeliveryPlan = DiscordDeliveryPlan | FeishuDeliveryPlan | QQDeliveryPlan;

export type PlannedGatewayOutboundCommand = GatewayOutboundCommand & {
  deliveryPlan?: GatewayDeliveryPlan | null;
};
