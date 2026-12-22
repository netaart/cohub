import { notificationPath, type GiftNoticeEvent, type Notice } from "@cohub/protocol";

export type NotificationLocale = "en" | "zh-CN";

export const resolveNotificationLocale = (value: string | null | undefined): NotificationLocale =>
  value?.toLowerCase().startsWith("zh") ? "zh-CN" : "en";

const MESSAGES = {
  en: {
    someone: "Someone",
    mentioned: (actor: string) => `${actor} mentioned you`,
    mentionedIn: (where: string) => `in ${where}`,
    finished: (where: string) => `${where} finished`,
    failed: (where: string) => `${where} failed`,
    shared: (actor: string, provider: string) => `${actor} shared ${provider} with you`,
    sharedMachine: (actor: string, machine: string) => `${actor} shared the machine ${machine} with you`,
    giftReceived: (actor: string, amount: string) => `${actor} sent you ${amount}`,
    giftClaimed: (actor: string, amount: string) => `${actor} claimed your ${amount} gift card`,
    giftDelivered: (actor: string, amount: string) => `Your ${amount} gift reached ${actor}`,
    giftRefunded: (amount: string) => `Your ${amount} gift couldn't be completed and was returned`,
    aSession: "Your task",
    needsAnswer: (where: string) => `${where} needs your answer`,
    needsConfirm: (where: string) => `Confirm your message in ${where}`,
    digestSubject: (count: number) => count === 1 ? "1 new notification on Cohub" : `${count} new notifications on Cohub`,
    digestIntro: "Here is what you missed:",
    open: "Open Cohub",
    unsubscribe: "Unsubscribe from these emails",
    footer: "You receive this because email notifications are on for your Cohub account.",
  },
  "zh-CN": {
    someone: "有人",
    mentioned: (actor: string) => `${actor} 提到了你`,
    mentionedIn: (where: string) => `在「${where}」`,
    finished: (where: string) => `${where} 已完成`,
    failed: (where: string) => `${where} 运行失败`,
    shared: (actor: string, provider: string) => `${actor} 把 ${provider} 共享给了你`,
    sharedMachine: (actor: string, machine: string) => `${actor} 把机器 ${machine} 共享给了你`,
    giftReceived: (actor: string, amount: string) => `${actor} 送了你 ${amount}`,
    giftClaimed: (actor: string, amount: string) => `${actor} 领取了你的 ${amount} 礼品卡`,
    giftDelivered: (actor: string, amount: string) => `你送给 ${actor} 的 ${amount} 已送达`,
    giftRefunded: (amount: string) => `你的 ${amount} 礼物没能完成，已退回`,
    aSession: "你的任务",
    needsAnswer: (where: string) => `${where} 需要你回答`,
    needsConfirm: (where: string) => `请确认你在「${where}」的消息`,
    digestSubject: (count: number) => `Cohub 有 ${count} 条新通知`,
    digestIntro: "你错过了这些消息：",
    open: "打开 Cohub",
    unsubscribe: "退订此类邮件",
    footer: "你收到这封邮件，是因为你的 Cohub 账号开启了邮件通知。",
  },
} as const;

export const notificationMessages = (locale: NotificationLocale) => MESSAGES[locale];

function giftTitle(t: (typeof MESSAGES)[NotificationLocale], event: GiftNoticeEvent, actor: string, amount: string) {
  switch (event) {
    case "received":
      return t.giftReceived(actor, amount);
    case "claimed":
      return t.giftClaimed(actor, amount);
    case "delivered":
      return t.giftDelivered(actor, amount);
    case "refunded":
      return t.giftRefunded(amount);
  }
}

const clip = (text: string | null | undefined, max: number) => {
  const value = text?.replace(/\s+/g, " ").trim() ?? "";
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
};

export function renderNotice(notice: Notice, locale: NotificationLocale) {
  const t = MESSAGES[locale];
  switch (notice.kind) {
    case "mention": {
      const where = notice.payload.sessionTitle || notice.payload.spaceTitle;
      const actor = notice.actors[0]?.displayName ?? t.someone;
      const { byokProvider: provider, machine } = notice.payload;
      return {
        title: clip(provider ? t.shared(actor, provider) : machine ? t.sharedMachine(actor, machine) : t.mentioned(actor), 120),
        body: clip(notice.payload.preview || (where ? t.mentionedIn(where) : ""), 240),
        path: notificationPath(notice),
      };
    }
    case "turn.finished": {
      const subject = clip(notice.payload.sessionTitle || notice.payload.spaceTitle || t.aSession, 80);
      return {
        title: notice.payload.status === "failed" ? t.failed(subject) : t.finished(subject),
        body: clip(notice.payload.preview, 240),
        path: notificationPath(notice),
      };
    }
    case "input.requested": {
      const where = clip(notice.payload.sessionTitle || notice.payload.spaceTitle || t.aSession, 80);
      return {
        title: clip(notice.payload.held ? t.needsConfirm(where) : t.needsAnswer(where), 120),
        body: clip(notice.payload.title, 240),
        path: notificationPath(notice),
      };
    }
    case "gift": {
      const actor = notice.actors[0]?.displayName ?? t.someone;
      const amount = `$${notice.payload.amountUsd}`;
      return {
        title: clip(giftTitle(t, notice.payload.event, actor, amount), 120),
        body: clip(notice.payload.message, 240),
        path: notificationPath(notice),
      };
    }
  }
}
