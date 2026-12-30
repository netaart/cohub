import type { ContentBlock } from "@cohub/protocol/core";
import type {
  DiscordChannelConfig,
  FeishuChannelConfig,
  GatewaySessionOutput,
  QQChannelConfig,
} from "@cohub/protocol/gateway";
import type { DiscordDeliveryPlan, GatewayDeliveryPlan, PlannedGatewayOutboundCommand } from "@cohub/protocol/gateway";
import { extractMediaLinks, normalizeMediaUrl } from "./media-links.js";

const FENCE_LINE_RE = /^( {0,3})(`{3,}|~{3,})/;

const updateOpenFence = (line: string, openFence: string | null) => {
  const match = line.match(FENCE_LINE_RE);
  if (!match) return openFence;
  const marker = match[2];
  if (!marker) return openFence;
  if (openFence && marker[0] === openFence[0] && marker.length >= openFence.length) return null;
  if (!openFence) return marker;
  return openFence;
};

const findSplitIndex = (value: string, limit: number) => {
  const candidate = value.slice(0, limit);
  const breakIndex = Math.max(
    candidate.lastIndexOf("\n\n"),
    candidate.lastIndexOf("\n"),
    candidate.lastIndexOf(" "),
  );
  return breakIndex > Math.floor(limit * 0.5) ? breakIndex : limit;
};

export const splitPlannedMessage = (value: string, limit = 1900) => {
  const text = value.trim();
  if (!text) return [] as string[];
  if (text.length <= limit) return [text];

  const chunks: string[] = [];
  let remaining = text;
  let openFence: string | null = null;
  while (remaining.length > limit) {
    const reopenPrefix = openFence ? `${openFence}\n` : "";
    const closeSuffix = openFence ? `\n${openFence}` : "";
    const bodyLimit = limit - reopenPrefix.length - closeSuffix.length;
    const cut = findSplitIndex(remaining, bodyLimit);
    const rawChunk = remaining.slice(0, cut).trim();
    const chunk = `${reopenPrefix}${rawChunk}${closeSuffix}`.trim();
    for (const line of rawChunk.split("\n")) {
      openFence = updateOpenFence(line, openFence);
    }
    chunks.push(chunk);
    remaining = remaining.slice(cut).trim();
  }
  if (remaining) {
    chunks.push(`${openFence ? `${openFence}\n` : ""}${remaining}`.trim());
  }
  return chunks.filter(Boolean);
};

const truncate = (value: string, limit = 120) =>
  value.length > limit ? `${value.slice(0, limit - 1)}…` : value;

const summarizeThinkingForMinimal = (thinking: string) => {
  const trimmed = thinking.trim();
  if (!trimmed) return "";
  const firstLine = trimmed.split(/\n+/).map((line) => line.trim()).find(Boolean) ?? "";
  return truncate(firstLine, 100);
};

const buildToolLine = (status: string | undefined, toolName: string | undefined, summary: string | undefined) => {
  const safeStatus = status ?? "queued";
  const safeToolName = toolName ?? "tool";
  const suffix = summary?.trim() ? ` ${summary.trim()}` : "";
  return `[${safeStatus}] ${safeToolName}${suffix}`;
};

const buildRenderText = (content: ContentBlock[], includeThinking = false, isFinalMessage = false) => {
  const textParts: string[] = [];

  for (const block of content) {
    if (block.type === "text") {
      textParts.push(block.text);
      continue;
    }
    if (block.type === "thinking") {
      if (includeThinking && !isFinalMessage) {
        const summary = summarizeThinkingForMinimal(block.thinking);
        if (summary) textParts.push(`> ${summary}`);
      }
      continue;
    }
    if (block.type === "tool_use") {
      if (isFinalMessage) continue;
      const inputSummary = block.input && typeof block.input === "object"
        ? Object.values(block.input as Record<string, unknown>).filter((v) => typeof v === "string").join(" ").slice(0, 80)
        : "";
      textParts.push(`[done] ${block.name}${inputSummary ? ` ${inputSummary}` : ""}`);
      continue;
    }
    if (block.type === "system_note") {
      textParts.push(`ℹ️ ${block.text}`);
    }
  }

  return textParts.join("\n").trim();
};

const DISCORD_MAX_ATTACHMENTS = 10;
const DISCORD_IMAGE_RE = /!\[([^\]]*)]\((https?:\/\/[^\s)]+)\)/g;
const DISCORD_LINK_RE = /(?<![!\\])\[([^\]]+)]\((https?:\/\/[^\s)]+)\)/g;
const DISCORD_BARE_URL_RE = /(?<![(<])https?:\/\/[^\s<>)"']+/g;

const DISCORD_CODE = /(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]+`)/g;
const buildDiscordAttachments = (content: ContentBlock[]) => {
  const attachments = extractMediaLinks(content, { maxItems: DISCORD_MAX_ATTACHMENTS });
  for (const block of content) {
    if (attachments.length >= DISCORD_MAX_ATTACHMENTS) break;
    if (block.type !== "image" || block.source.type !== "base64") continue;
    const extension = block.source.media_type.split("/")[1]?.replace(/[^a-z0-9]/gi, "") || "png";
    attachments.push({ kind: "image", source: block.source, filename: `image-${attachments.length + 1}.${extension}`, mediaType: block.source.media_type });
  }
  return attachments;
};

const quietAttachedLinks = (parts: string[], attachedUrls: ReadonlySet<string>) => {
  const linked = new Set<string>();
  const target = (url: string) => {
    if (!attachedUrls.has(normalizeMediaUrl(url))) return url;
    linked.add(url);
    return `<${url}>`;
  };
  return parts.map((text, index) => index % 2 ? text : text
    .replace(DISCORD_IMAGE_RE, (_match, alt: string, url: string) => (alt.trim() ? `[${alt}](${target(url)})` : target(url)))
    .replace(DISCORD_LINK_RE, (_match, label: string, url: string) => `[${label}](${target(url)})`)
    .replace(/^([ \t]*)(https?:\/\/[^\s<>)"']+)[ \t]*$/gm, (line, _space, url: string) => linked.has(url) ? "" : line)
    .replace(DISCORD_BARE_URL_RE, (match) => {
      const url = normalizeMediaUrl(match);
      return `${target(url)}${match.slice(url.length)}`;
    })).join("").trim();
};

const getSessionOutput = (cmd: PlannedGatewayOutboundCommand): GatewaySessionOutput | null => {
  const output = cmd.meta?.sessionOutput;
  if (!output || typeof output !== "object") return null;
  return output as GatewaySessionOutput;
};

type StatusOutboundConfig = { outbound?: { showThinking?: boolean; showToolCalls?: boolean } };

function buildReplyPlan(
  cmd: PlannedGatewayOutboundCommand,
  config: StatusOutboundConfig | null | undefined,
  limit: number,
): Omit<DiscordDeliveryPlan, "adapter"> & { final: boolean } {
  const output = getSessionOutput(cmd);
  const outbound = config?.outbound ?? {};
  const showThinking = outbound.showThinking === true;
  const showToolCalls = outbound.showToolCalls === true;
  const isFinalMessage = output?.type !== "session.turn.patch";
  const renderMode = String(cmd.meta?.renderMode ?? (output?.type === "session.turn.patch" ? "rich_status" : "message"));

  if (output?.type === "session.turn.error") {
    return {
      final: true,
      mode: "upsert",
      primaryText: output.error.trim(),
      continuationChunks: [],
      attachments: [],
      turnAnchorMessageId: output.anchorUserMessageId,
      preferredEditExternalMessageId: typeof cmd.meta?.editExternalMessageId === "string" ? cmd.meta.editExternalMessageId : null,
    };
  }

  let attachments: Extract<GatewayDeliveryPlan, { adapter: "discord" }>["attachments"] = [];
  let text = buildRenderText(cmd.content, !isFinalMessage, isFinalMessage);
  if (renderMode === "rich_status") {
    const thinking = !isFinalMessage && showThinking && typeof cmd.meta?.thinking === "string" ? cmd.meta.thinking : "";
    const answer = typeof cmd.meta?.answer === "string" ? cmd.meta.answer : text;
    const toolCalls = showToolCalls && Array.isArray(cmd.meta?.toolCalls)
      ? (cmd.meta.toolCalls as Array<Record<string, unknown>>)
      : [];
    const lines: string[] = [];
    if (thinking.trim()) lines.push(`> ${thinking.trim()}`);
    if (toolCalls.length > 0) {
      lines.push(toolCalls.map((tool) => buildToolLine(
        typeof tool.status === "string" ? tool.status : undefined,
        typeof tool.toolName === "string" ? tool.toolName : undefined,
        typeof tool.summary === "string" ? tool.summary : undefined,
      )).join("\n"));
    }
    if (answer.trim()) lines.push(answer.trim());
    if (!isFinalMessage) lines.push("🍳 cooking…");
    text = lines.join("\n\n").trim();
  }
  if (cmd.provider === "discord" && output?.type === "session.message.persisted") {
    const parts = text.split(DISCORD_CODE);
    const prose = parts.filter((_, index) => index % 2 === 0).join("\n");
    const images = cmd.content.filter((block) => block.type === "image");
    attachments = buildDiscordAttachments([...images, { type: "text", text: prose }]);
    const urls = new Set(attachments.flatMap(({ source }) => source.type === "url" ? [source.url] : []));
    const extra = images.flatMap(({ source }) => source.type === "url" && !prose.includes(source.url) ? [source.url] : []);
    if (extra.length) parts.push("", `\n${extra.join("\n")}`);
    text = quietAttachedLinks(parts, urls);
  }

  const chunks = isFinalMessage ? splitPlannedMessage(text, limit) : [text.slice(0, limit)].filter(Boolean);
  return {
    final: isFinalMessage,
    mode: renderMode === "rich_status" || output?.type === "session.message.persisted" ? "upsert" : "send",
    primaryText: chunks[0] ?? "",
    continuationChunks: chunks.slice(1),
    attachments,
    replyToExternalMessageId: cmd.replyToExternalMessageId,
    turnAnchorMessageId:
      output?.type === "session.turn.patch"
        ? output.anchorUserMessageId
        : (typeof cmd.meta?.turnAnchorMessageId === "string" ? cmd.meta.turnAnchorMessageId : null),
    preferredEditExternalMessageId: typeof cmd.meta?.editExternalMessageId === "string" ? cmd.meta.editExternalMessageId : null,
  };
}

export function buildEditableDeliveryPlan(cmd: PlannedGatewayOutboundCommand, config: StatusOutboundConfig | null, limit: number) {
  const { attachments: _, ...plan } = buildReplyPlan(cmd, config, limit);
  const files = plan.final && cmd.meta?.sessionOutput?.type !== "session.turn.error"
    ? cmd.content.flatMap((block) => block.type === "image" && block.source.type === "url" ? [block.source.url] : [])
    : [];
  return { ...plan, files };
}

export const buildDiscordDeliveryPlan = async (
  cmd: PlannedGatewayOutboundCommand,
  config: DiscordChannelConfig | null | undefined,
): Promise<DiscordDeliveryPlan> => {
  const { final: _final, ...plan } = buildReplyPlan(cmd, config, 1900);
  return { adapter: "discord", ...plan };
};

const extractFeishuText = (content: ContentBlock[]) =>
  content.filter((b): b is Extract<ContentBlock, { type: "text" }> => b.type === "text").map((b) => b.text).join("\n");

const FEISHU_IMG_KEY_RE = /img_v3_[a-zA-Z0-9_-]+/;

type FeishuImageToUpload = { source: { type: "base64"; media_type: string; data: string } | { type: "url"; url: string } };

const extractFeishuImages = (content: ContentBlock[]) => {
  const keys: string[] = [];
  const imagesToUpload: FeishuImageToUpload[] = [];
  for (const block of content) {
    if (block.type === "image") {
      // Prefer _meta.imageKey (e.g. from Feishu inbound download)
      const metaKey = block._meta?.imageKey as string | undefined;
      if (metaKey) {
        keys.push(metaKey);
        continue;
      }
      // Extract from URL
      if (block.source.type === "url") {
        const match = block.source.url.match(FEISHU_IMG_KEY_RE);
        if (match) {
          keys.push(match[0]);
        } else {
          // Non-Feishu URL — needs upload
          imagesToUpload.push({ source: block.source });
        }
        continue;
      }
      // base64 image — needs upload
      imagesToUpload.push({ source: block.source });
      continue;
    }
    if (block.type === "text") {
      // Support both "[image:img_v3_xxx]" and "[image: img_v3_xxx]" (with optional space)
      const imgPattern = /\[image:\s*(img_v3_[a-zA-Z0-9_-]+)\]/g;
      for (const m of block.text.matchAll(imgPattern)) {
        if (m[1]) keys.push(m[1]);
      }
    }
  }
  return { keys: Array.from(new Set(keys)), imagesToUpload };
};

export const buildFeishuDeliveryPlan = async (
  cmd: PlannedGatewayOutboundCommand,
  config: FeishuChannelConfig | null | undefined,
): Promise<Extract<GatewayDeliveryPlan, { adapter: "feishu" }>> => {
  const output = getSessionOutput(cmd);
  const intermediate = cmd.meta?.messageKind === "assistant_intermediate";
  const isFinal = output?.type === "session.message.persisted" || intermediate;
  const renderMode = (cmd.meta?.renderMode ?? config?.outbound?.renderMode ?? "post") as "card" | "post";
  const showThinking = config?.outbound?.showThinking ?? false;
  const showToolCalls = config?.outbound?.showToolCalls ?? false;
  const thinking = !isFinal && showThinking && typeof cmd.meta?.thinking === "string" ? cmd.meta.thinking : "";
  const toolCalls = showToolCalls && !isFinal && Array.isArray(cmd.meta?.toolCalls)
    ? (cmd.meta.toolCalls as Array<Record<string, unknown>>)
    : [];
  const answer = typeof cmd.meta?.answer === "string" ? cmd.meta.answer : extractFeishuText(cmd.content);

  const lines: string[] = [];
  if (output?.type === "session.turn.error") {
    lines.push(output.error.trim());
  } else {
    if (thinking.trim()) lines.push(`> ${thinking.trim()}`);
    if (toolCalls.length > 0) {
      lines.push(toolCalls.map((tool) => buildToolLine(
        typeof tool.status === "string" ? tool.status : undefined,
        typeof tool.toolName === "string" ? tool.toolName : undefined,
        typeof tool.summary === "string" ? tool.summary : undefined,
      )).join("\n"));
    }
    if (answer.trim()) lines.push(answer.trim());
    if (!isFinal) lines.push("🍳 cooking…");
  }

  const { keys: imageKeys, imagesToUpload } = extractFeishuImages(intermediate ? [] : cmd.content);
  const mediaItems = isFinal && !intermediate ? extractMediaLinks(cmd.content, { maxItems: 6 }) : [];

  if (renderMode === "card") {
    return {
      adapter: "feishu",
      mode: "create_or_update",
      renderMode,
      msgType: "interactive",
      content: JSON.stringify({
        schema: "2.0",
        config: { wide_screen_mode: true, update_multi: true },
        body: {
          elements: lines.filter(Boolean).map((line) => ({ tag: "markdown", content: line })),
        },
      }),
      imageKeys,
      imagesToUpload,
      mediaItems,
      replyToExternalMessageId: cmd.replyToExternalMessageId,
      turnAnchorMessageId:
        output?.type === "session.turn.patch"
          ? output.anchorUserMessageId
          : (typeof cmd.meta?.turnAnchorMessageId === "string" ? cmd.meta.turnAnchorMessageId : null),
      preferredEditExternalMessageId: typeof cmd.meta?.editExternalMessageId === "string" ? cmd.meta.editExternalMessageId : null,
    };
  }

  return {
    adapter: "feishu",
    mode: "create_or_update",
    renderMode,
    msgType: "post",
    content: JSON.stringify({
      zh_cn: {
        content: [[{ tag: "md", text: lines.join("\n").trim() }]],
      },
    }),
    imageKeys,
    imagesToUpload,
    mediaItems,
    replyToExternalMessageId: cmd.replyToExternalMessageId,
    turnAnchorMessageId:
      output?.type === "session.turn.patch"
        ? output.anchorUserMessageId
        : (typeof cmd.meta?.turnAnchorMessageId === "string" ? cmd.meta.turnAnchorMessageId : null),
    preferredEditExternalMessageId: typeof cmd.meta?.editExternalMessageId === "string" ? cmd.meta.editExternalMessageId : null,
  };
};

const inferQQMediaKind = (mediaType: string | undefined, fallback: "image" | "file" = "file") => {
  if (!mediaType) return fallback;
  if (mediaType.startsWith("image/")) return "image" as const;
  if (mediaType.startsWith("audio/")) return "voice" as const;
  if (mediaType.startsWith("video/")) return "video" as const;
  return "file" as const;
};

const extractQQTextAndMedia = (content: ContentBlock[]) => {
  const textParts: string[] = [];
  const mediaItems: Extract<GatewayDeliveryPlan, { adapter: "qq" }>["mediaItems"] = extractMediaLinks(content, { maxItems: 6 });
  const mediaUrls = new Set(mediaItems.map((item) => item.source.type === "url" ? normalizeMediaUrl(item.source.url) : null).filter((url): url is string => Boolean(url)));
  for (const block of content) {
    if (block.type === "text") textParts.push(block.text);
    if (block.type === "system_note") textParts.push(`ℹ️ ${block.text}`);
    if (block.type === "image") {
      if (block.source.type === "url" && mediaUrls.has(normalizeMediaUrl(block.source.url))) continue;
      const mediaType = block.source.type === "base64" ? block.source.media_type : undefined;
      mediaItems.push({
        kind: inferQQMediaKind(mediaType, "image"),
        source: block.source,
        filename: typeof block._meta?.filename === "string" ? block._meta.filename : undefined,
        mediaType,
      });
    }
  }
  return { text: textParts.join("\n").trim(), mediaItems };
};

export const buildQQDeliveryPlan = (
  cmd: PlannedGatewayOutboundCommand,
  _config: QQChannelConfig | null | undefined,
): Extract<GatewayDeliveryPlan, { adapter: "qq" }> => {
  const output = getSessionOutput(cmd);
  if (output?.type === "session.turn.patch") {
    const { text } = extractQQTextAndMedia(cmd.content);
    const streamText = typeof cmd.meta?.answer === "string" ? cmd.meta.answer : text;
    return {
      adapter: "qq",
      mode: streamText ? "stream" : "skip",
      chunks: [],
      mediaItems: [],
      streamText,
      streamState: "generating",
      eventId: output.anchorUserMessageId,
      turnAnchorMessageId: output.anchorUserMessageId,
      replyToExternalMessageId: cmd.replyToExternalMessageId,
    };
  }
  if (output?.type === "session.turn.error") {
    return {
      adapter: "qq",
      mode: "send",
      chunks: splitPlannedMessage(output.error, 4500),
      mediaItems: [],
      replyToExternalMessageId: cmd.replyToExternalMessageId,
    };
  }

  if (cmd.meta?.messageKind === "assistant_intermediate") {
    return {
      adapter: "qq", mode: "send", mediaItems: [], replyToExternalMessageId: cmd.replyToExternalMessageId,
      chunks: splitPlannedMessage(buildRenderText(cmd.content, false, true), 4500),
    };
  }
  const { text, mediaItems } = extractQQTextAndMedia(cmd.content);
  const turnAnchorMessageId = typeof cmd.meta?.turnAnchorMessageId === "string" ? cmd.meta.turnAnchorMessageId : null;
  const canCompleteStream = cmd.externalChatId.startsWith("c2c:") && output?.type === "session.message.persisted" && Boolean(turnAnchorMessageId && cmd.replyToExternalMessageId && text && mediaItems.length === 0);
  return {
    adapter: "qq",
    mode: canCompleteStream ? "stream" : (text || mediaItems.length > 0 ? "send" : "skip"),
    chunks: canCompleteStream ? [] : splitPlannedMessage(text, 4500),
    mediaItems,
    streamText: canCompleteStream ? text : undefined,
    streamState: canCompleteStream ? "done" : undefined,
    eventId: turnAnchorMessageId,
    turnAnchorMessageId,
    replyToExternalMessageId: cmd.replyToExternalMessageId,
  };
};
