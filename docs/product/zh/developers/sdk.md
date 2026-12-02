---
title: SDK
description: 使用 Cohub TypeScript SDK 处理 Spaces、Chats、Apps、实时更新与 App runtime API。
seoDescription: 通过 @neta-art/cohub 在 TypeScript 里创建 client，操作 Space 与 Chat，订阅 session 的实时事件。页面还涵盖账号级事件、App runtime 的鉴权方式、各个 client 表面的分组，以及自部署时怎样配置 API 与实时连接地址。
---

Cohub SDK 是面向产品 API 与实时协作的 TypeScript 客户端。

包名：`@neta-art/cohub`

## 安装

```bash
npm install @neta-art/cohub
```

## 创建 client

```ts
import { createCohubClient } from "@neta-art/cohub";

const client = createCohubClient({
  getAccessToken: async () => localStorage.getItem("token"),
});
```

默认端点：

| Env | API | WebSocket |
| --- | --- | --- |
| production | `https://api.cohub.live` | `wss://gateway.cohub.live/ws` |
| development | `https://api-dev.cohub.live` | `wss://gateway-dev.cohub.live/ws` |

选择 development：

```ts
const client = createCohubClient({
  env: "dev",
  getAccessToken: async () => token,
});
```

或在 Node.js 中设置 `ENV=dev`。

自部署或通过代理访问时，可自定义服务地址：

```ts
const client = createCohubClient({
  baseUrl: "https://api.example.com",
  webBaseUrl: "https://cohub.example.com",
  websocket: { url: "https://gateway.example.com" },
  voice: { url: "https://gateway.example.com" },
  getAccessToken: async () => token,
});
```

Node.js 中可通过 `COHUB_BASE_URL`、`COHUB_WS_URL`、`COHUB_WEB_URL`、`COHUB_VOICE_WS_URL` 分别覆盖 API、实时连接、Web 和语音输入地址。显式参数优先于环境变量；未配置的地址使用当前环境的默认值。未设置 `COHUB_VOICE_WS_URL` 时，语音输入使用 `COHUB_WS_URL` 对应 gateway 的 `/asr/ws`。API 和 gateway 地址独立配置，修改 `baseUrl` 不会修改实时连接地址。

## Spaces 与 Chats

```ts
const created = await client.spaces.create({ name: "Demo" });
const space = client.space(created.space.id);

const sessionResult = await space.sessions.create({ title: "Planning" });
const session = space.session(sessionResult.session.id);

await session.messages.send({
  content: [{ type: "text", text: "Help me plan the next steps" }],
});
```

产品映射：

- Space → `client.spaces` / `client.space(id)`
- Chat → Space 下的 session API
- Save → Space 下的 checkpoint API
- App → `client.apps`

## Session 实时更新

在 Agent 工作时订阅 session 事件：

```ts
const stop = session.subscribe({
  progress(event) {
    console.log("progress", event.payload);
  },
  finalized(event) {
    console.log("done", event.payload);
  },
});

stop();
```

## 账号级实时更新

`client.onUserEvent()` 无需加入任何 Space，就能收到当前账号的事件：你创建或参与的每个 Chat 的 `session.created` 和 `session.updated`（附带 `participantUserUuids`），以及你所在的 Space 发生变化时的 `space.list.changed`。用这些事件维护本地缓存的 Chat / Space 列表，不必轮询，只在连接断开过之后重新拉取：

```ts
let wasOpen = client.connectionState === "open";
client.onConnection(({ state }) => {
  if (state === "open" && !wasOpen) void refetchLists();
  wasOpen = state === "open";
});
client.onUserEvent((event) => {
  if (event.type === "session.updated") applySession(event.payload.session);
});
```

Fork 出来的 Chat，其 `session.created` 还会带上 `fork`（`RealtimeSessionFork`：`childSessionId`、`parentSessionId`、`depth`、`anchorSequence`）。已经展示父 Chat 的列表可以立刻把新 Chat 嵌套到它下面。如果父 Chat 设置了单独的访问权限，事件里不会带 `fork`。事件里也不含标题，父 Chat 的标题从你自己的列表里取。

`client.spaces.list()` 返回的条目包含 `personalActivityAt`，即查看者自己在该 Space 的最近活动时间，列表首先按它排序。

## Apps

通过 `client.apps` 创建与管理 Apps，包括发布、更新、版本，以及按 slug 查找。

普通服务端 / 自动化代码使用常规用户鉴权。**已发布 App 内部**的代码使用下面的 App runtime API。

## App runtime

已发布的 App 由 Cohub shell 提供短期运行时鉴权 —— App 代码里无需 API key。`client.context()`、`client.auth.authorize()`、realtime 房间、可调用 surface、composer 上下文、商业化和 App Actions 都只在运行时可用。

完整模型 —— 权限、API → scope 对照表、能力配方与陷阱 —— 见 [App 开发](/zh/docs/developers/apps)。

## 主要 client 表面

Client 按产品区域分组：

| 区域 | Client 表面 |
| --- | --- |
| Spaces / sessions / files | `client.spaces`、`client.space(id)` |
| Apps | `client.apps` |
| Generations | `client.generations` |
| Models | `client.models` |
| Search | `client.search` |
| Tasks / cron | `client.tasks`、`client.cronJobs` |
| Channels | `client.channels` |
| Billing / commerce | `client.billing`、`client.appCommerce` |
| App runtime | `client.context()`、`client.auth`、`client.app` |
| Cohub 界面命令 | `client.desktop` |

只使用你需要的表面。从 Spaces、sessions 和 Apps 开始。

## 鉴权模型

在 App runtime 之外：

- 提供 `getAccessToken`
- 若自行集成登录，可选用 token storage helpers

在 App runtime 之内：

- host 可提供短时 tokens
- 仅在需要时请求额外的访客授权（viewer grants）

任何在他人浏览器中运行的 App，都优先最小权限。

## 实用建议

- 每个 app shell 复用一个 client 实例
- 优先使用 Space-scoped helpers（`client.space(id)`）提升可读性
- 流式 UX 用 realtime 订阅，而不是紧密轮询
- UI 文案保持产品术语一致：Chat / Save，而不是 session / checkpoint

## 相关

- [App 开发](/zh/docs/developers/apps) — 运行时能力与权限
- [CLI](/zh/docs/developers/cli)
- [Apps](/zh/docs/create/apps)
- [核心概念](/zh/docs/learn/core-concepts)
