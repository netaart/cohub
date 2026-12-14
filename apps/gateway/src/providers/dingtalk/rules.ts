export type RobotMessage = {
  msgId?: string;
  msgtype?: string;
  conversationId?: string;
  conversationType?: string;
  conversationTitle?: string;
  senderId?: string;
  senderStaffId?: string;
  senderNick?: string;
  robotCode?: string;
  text?: { content?: string };
  content?: {
    downloadCode?: string;
    pictureDownloadCode?: string;
    fileName?: string;
    recognition?: string;
    richText?: Array<{ text?: string; type?: string; downloadCode?: string; pictureDownloadCode?: string }>;
  };
};

const TITLE_MAX = 20;

export function chatOf(message: RobotMessage): { id: string; direct: boolean } | null {
  if (message.conversationType === "2" && message.conversationId) return { id: `group:${message.conversationId}`, direct: false };
  if (message.conversationType === "1" && message.senderStaffId) return { id: `user:${message.senderStaffId}`, direct: true };
  return null;
}

export function robotText(message: RobotMessage): string {
  switch (message.msgtype) {
    case "text":
      return (message.text?.content ?? "").trim();
    case "richText":
      return (message.content?.richText ?? []).flatMap((part) => part.text ? [part.text] : []).join("").trim();
    case "audio":
      return (message.content?.recognition ?? "").trim();
    default:
      return "";
  }
}

export function robotAttachments(message: RobotMessage): Array<{ kind: "image" | "file"; downloadCode: string; name?: string }> {
  const content = message.content;
  if (!content) return [];
  switch (message.msgtype) {
    case "picture": {
      const code = content.downloadCode ?? content.pictureDownloadCode;
      return code ? [{ kind: "image", downloadCode: code }] : [];
    }
    case "richText":
      return (content.richText ?? []).flatMap((part) => {
        const code = part.downloadCode ?? part.pictureDownloadCode;
        return part.type === "picture" && code ? [{ kind: "image" as const, downloadCode: code }] : [];
      });
    case "file":
    case "video":
    case "audio":
      return content.downloadCode ? [{ kind: "file", downloadCode: content.downloadCode, name: content.fileName }] : [];
    default:
      return [];
  }
}

export function markdownTitle(text: string): string {
  const line = text.split("\n").map((part) => part.replace(/[#>*_`[\]()!-]/g, "").trim()).find(Boolean) ?? "Cohub";
  return line.length > TITLE_MAX ? `${line.slice(0, TITLE_MAX - 1)}…` : line;
}
