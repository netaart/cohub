import { notificationPath, type GiftNoticeEvent, type AnyNotice, type NotificationLocale } from "@cohub/protocol";
export type { NotificationLocale } from "@cohub/protocol";

export function resolveNotificationLocale(value?: string | null, fallback?: string | null): NotificationLocale {
  for (const raw of [value, fallback]) {
    const tag = raw?.toLowerCase().replaceAll("_", "-") ?? "";
    if (tag.startsWith("zh")) return /-(tw|hk|hant)(-|$)/.test(tag) ? "zh-TW" : "zh-CN";
    const language = tag.split("-")[0];
    if (language === "en" || language === "ja" || language === "ko" || language === "es" || language === "de") return language;
  }
  return "en";
}

const MESSAGES = {
  en: {
    details: "Open the app for details.",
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
    details: "打开应用查看详情",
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
  "zh-TW": {
    details: "開啟應用程式查看詳情",
    someone: "有人",
    mentioned: (actor: string) => `${actor} 提到了你`,
    mentionedIn: (where: string) => `在「${where}」`,
    finished: (where: string) => `${where} 已完成`,
    failed: (where: string) => `${where} 執行失敗`,
    shared: (actor: string, provider: string) => `${actor} 與你分享了 ${provider}`,
    sharedMachine: (actor: string, machine: string) => `${actor} 與你分享了機器 ${machine}`,
    giftReceived: (actor: string, amount: string) => `${actor} 送了你 ${amount}`,
    giftClaimed: (actor: string, amount: string) => `${actor} 領取了你的 ${amount} 禮物卡`,
    giftDelivered: (actor: string, amount: string) => `你送給 ${actor} 的 ${amount} 已送達`,
    giftRefunded: (amount: string) => `你的 ${amount} 禮物已退回`,
    aSession: "你的任務",
    needsAnswer: (where: string) => `${where} 需要你回答`,
    needsConfirm: (where: string) => `請確認你在「${where}」的訊息`,
    digestSubject: (count: number) => `Cohub 有 ${count} 則新通知`,
    digestIntro: "你錯過了這些訊息：",
    open: "開啟 Cohub",
    unsubscribe: "取消訂閱這類郵件",
    footer: "你已為 Cohub 帳號開啟電子郵件通知。",
  },
  "ja": {
    details: "アプリを開いて詳細を確認してください。",
    someone: "誰か",
    mentioned: (actor: string) => `${actor}さんがあなたにメンションしました`,
    mentionedIn: (where: string) => `「${where}」で`,
    finished: (where: string) => `${where}が完了しました`,
    failed: (where: string) => `${where}が失敗しました`,
    shared: (actor: string, provider: string) => `${actor}さんが${provider}を共有しました`,
    sharedMachine: (actor: string, machine: string) => `${actor}さんがマシン${machine}を共有しました`,
    giftReceived: (actor: string, amount: string) => `${actor}さんから${amount}が届きました`,
    giftClaimed: (actor: string, amount: string) => `${actor}さんが${amount}のギフトカードを受け取りました`,
    giftDelivered: (actor: string, amount: string) => `${actor}さんに${amount}が届きました`,
    giftRefunded: (amount: string) => `${amount}のギフトを返金しました`,
    aSession: "タスク",
    needsAnswer: (where: string) => `${where}で回答が必要です`,
    needsConfirm: (where: string) => `${where}でメッセージを確認してください`,
    digestSubject: (count: number) => `Cohubの新着通知 ${count} 件`,
    digestIntro: "未確認の通知があります。",
    open: "Cohubを開く",
    unsubscribe: "配信を停止する",
    footer: "Cohubのメール通知が有効になっています。",
  },
  "ko": {
    details: "앱에서 자세한 내용을 확인하세요.",
    someone: "누군가",
    mentioned: (actor: string) => `${actor} 님이 회원님을 언급했습니다`,
    mentionedIn: (where: string) => `${where}에서`,
    finished: (where: string) => `${where} 완료`,
    failed: (where: string) => `${where} 실패`,
    shared: (actor: string, provider: string) => `${actor} 님이 ${provider} 서비스를 공유했습니다`,
    sharedMachine: (actor: string, machine: string) => `${actor} 님이 ${machine} 기기를 공유했습니다`,
    giftReceived: (actor: string, amount: string) => `${actor} 님이 ${amount} 선물을 보냈습니다`,
    giftClaimed: (actor: string, amount: string) => `${actor} 님이 ${amount} 기프트 카드를 받았습니다`,
    giftDelivered: (actor: string, amount: string) => `${actor} 님에게 ${amount} 선물이 도착했습니다`,
    giftRefunded: (amount: string) => `${amount} 선물이 환불되었습니다`,
    aSession: "내 작업",
    needsAnswer: (where: string) => `${where}에 답변이 필요합니다`,
    needsConfirm: (where: string) => `${where}에서 메시지를 확인하세요`,
    digestSubject: (count: number) => `Cohub 새 알림 ${count}개`,
    digestIntro: "확인하지 않은 알림입니다.",
    open: "Cohub 열기",
    unsubscribe: "이메일 수신 거부",
    footer: "Cohub 계정에 이메일 알림이 설정되어 있습니다.",
  },
  "es": {
    details: "Abre la aplicación para ver los detalles.",
    someone: "Alguien",
    mentioned: (actor: string) => `${actor} te mencionó`,
    mentionedIn: (where: string) => `en ${where}`,
    finished: (where: string) => `${where} ha terminado`,
    failed: (where: string) => `${where} ha fallado`,
    shared: (actor: string, provider: string) => `${actor} compartió ${provider} contigo`,
    sharedMachine: (actor: string, machine: string) => `${actor} compartió la máquina ${machine} contigo`,
    giftReceived: (actor: string, amount: string) => `${actor} te envió ${amount}`,
    giftClaimed: (actor: string, amount: string) => `${actor} canjeó tu tarjeta de regalo de ${amount}`,
    giftDelivered: (actor: string, amount: string) => `Tu regalo de ${amount} llegó a ${actor}`,
    giftRefunded: (amount: string) => `Se devolvió tu regalo de ${amount}`,
    aSession: "Tu tarea",
    needsAnswer: (where: string) => `${where} requiere una respuesta`,
    needsConfirm: (where: string) => `Confirma tu mensaje en ${where}`,
    digestSubject: (count: number) => `Nuevas notificaciones en Cohub (${count})`,
    digestIntro: "Esto es lo que te perdiste:",
    open: "Abrir Cohub",
    unsubscribe: "Cancelar la suscripción",
    footer: "Recibes este correo porque activaste las notificaciones de Cohub.",
  },
  "de": {
    details: "Öffne die App für Details.",
    someone: "Jemand",
    mentioned: (actor: string) => `${actor} hat dich erwähnt`,
    mentionedIn: (where: string) => `in ${where}`,
    finished: (where: string) => `${where} ist abgeschlossen`,
    failed: (where: string) => `${where} ist fehlgeschlagen`,
    shared: (actor: string, provider: string) => `${actor} hat ${provider} mit dir geteilt`,
    sharedMachine: (actor: string, machine: string) => `${actor} hat die Maschine ${machine} mit dir geteilt`,
    giftReceived: (actor: string, amount: string) => `${actor} hat dir ${amount} geschenkt`,
    giftClaimed: (actor: string, amount: string) => `${actor} hat deinen Gutschein über ${amount} eingelöst`,
    giftDelivered: (actor: string, amount: string) => `Dein Geschenk über ${amount} hat ${actor} erreicht`,
    giftRefunded: (amount: string) => `Dein Geschenk über ${amount} wurde erstattet`,
    aSession: "Deine Aufgabe",
    needsAnswer: (where: string) => `${where} erfordert eine Antwort`,
    needsConfirm: (where: string) => `Bestätige deine Nachricht in ${where}`,
    digestSubject: (count: number) => `Neue Benachrichtigungen auf Cohub (${count})`,
    digestIntro: "Das hast du verpasst:",
    open: "Cohub öffnen",
    unsubscribe: "E-Mails abbestellen",
    footer: "Deine E-Mail-Benachrichtigungen auf Cohub sind aktiviert.",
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

export function renderNotice(notice: AnyNotice, locale: NotificationLocale, lockScreen = false) {
  const t = MESSAGES[locale];
  if (lockScreen) {
    const title = notice.kind === "mention" ? t.mentioned(t.someone)
      : notice.kind === "input.requested" ? (notice.payload.held ? t.needsConfirm(t.aSession) : t.needsAnswer(t.aSession))
      : notice.kind === "turn.finished" && notice.payload.status === "failed" ? t.failed(t.aSession) : t.finished(t.aSession);
    return { title, body: t.details, path: "" };
  }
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
  throw new Error("Missing notification translations");
}
