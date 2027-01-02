---
title: SDK
description: 使用 Cohub TypeScript SDK 处理 Space、Chat、App、Board、房间、实时事件与 App runtime API。
seoDescription: 安装 @neta-art/cohub，用 createCohubClient 创建 client，在 TypeScript 或 Node.js 里操作 Space、Chat、App、Board、房间与实时事件，并处理鉴权、重连与常见错误。
---

这页给要写代码接入 Cohub 的人：创建 Space 和 Chat、发送 prompt、读写文件、发布 App、订阅实时事件，以及在已发布 App 内运行。下面列出真实的参数名与 client 模块，说明两套鉴权各自用在什么地方，并把容易误判的报错集中起来。

包名：`@neta-art/cohub`。

## 安装

```bash
npm install @neta-art/cohub
```

包是 ESM，自带 TypeScript 类型声明，浏览器和 Node.js 24 或更新版本都可用。`pixi.js`、`@pixi/3d` 和 `@napi-rs/canvas` 是可选 peer 依赖，只有 Board 渲染与导出相关的子路径需要。

## 创建 client

```ts
import { createCohubClient } from "@neta-art/cohub";

const client = createCohubClient({
  getAccessToken: async () => localStorage.getItem("token"),
});
```

`createCohubClient(options?)` 返回一个 HTTP 与实时连接都接好的 `CohubClient`。

| 参数 | 类型 | 作用 |
| --- | --- | --- |
| `env` | `"prod" \| "dev"` | 环境；默认 `prod`，设置 `ENV=dev` 时为 `dev` |
| `baseUrl` | `string` | API base URL，优先于 `COHUB_BASE_URL` |
| `webBaseUrl` | `string` | 输出链接使用的 Web base URL，优先于 `COHUB_WEB_URL` |
| `getAccessToken` | `(options?: { forceRefresh?: boolean; rejectedToken?: string \| null }) => Promise<string \| null> \| string \| null` | 为 HTTP 与实时连接提供 bearer token |
| `getAuthSessionVersion` | `() => string \| number \| null` | 让传输层区分过期的 401 与新的会话 |
| `onUnauthorized` | `(context) => void \| Promise<void>` | 刷新重试后仍 401 时调用 |
| `setStoredAuthToken` / `clearStoredAuthToken` | `(token: string) => void` / `() => void` | 登录辅助方法使用的存储钩子 |
| `fetch` | `typeof fetch` | 自定义 fetch |
| `websocket` | `WebsocketClientOptions` | 实时地址、自动重连、超时、`WebSocketImpl` |
| `voice` | `VoiceInputCreateOptions` | 语音输入地址、超时、`WebSocketImpl` |
| `app` | `AppRuntimeModeConfig` | App runtime 模式（`bridge` 或 `broker`）；`work` 是已弃用别名 |
| `requestSource` | `RequestSource \| (() => RequestSource \| null)` | 请求附带的 `X-Cohub-Source-*` 头 |
| `localWorkspace` | `LocalWorkspaceResolver` | 本机正在服务的 Space 直连本机，不走 API |

`createHttpClient(options?)` 返回 `CohubHttpClient`：HTTP 模块相同，但没有实时传输。需要直接 new 时可以用 `new CohubClient` / `new CohubHttpClient`。

### 默认端点

| 环境 | API | 实时连接 | 语音输入 |
| --- | --- | --- | --- |
| production | `https://api.cohub.live` | `wss://gateway.cohub.live/ws` | `wss://gateway.cohub.live/asr/ws` |
| development | `https://api-dev.cohub.live` | `wss://gateway-dev.cohub.live/ws` | `wss://gateway-dev.cohub.live/asr/ws` |

在代码里或从环境切换 development：

```ts
const client = createCohubClient({ env: "dev", getAccessToken: async () => token });
```

```bash
ENV=dev node app.mjs
```

Node.js 里可以不改代码、只改环境变量：

| 变量 | 端点 |
| --- | --- |
| `COHUB_BASE_URL` | API base URL |
| `COHUB_WS_URL` | 实时 gateway（会规范成 `/ws`） |
| `COHUB_WEB_URL` | 输出链接使用的 Web base URL |
| `COHUB_VOICE_WS_URL` | 语音输入 gateway（会规范成 `/asr/ws`） |

显式参数优先于环境变量，环境变量优先于所选环境的默认值。没有设置 `COHUB_VOICE_WS_URL` 时，语音输入复用 `COHUB_WS_URL`，所以一个 gateway 地址就能同时配好两者。API 与 gateway 地址相互独立：改 `baseUrl` 不会移动实时连接。

## Spaces 与 Chats

```ts
const { space } = await client.spaces.create({ name: "Demo" });
const demo = client.space(space.id);

const { session } = await demo.sessions.create({ title: "Planning" });
const chat = demo.session(session.id);

await demo.prompt({
  sessionId: session.id,
  content: [{ type: "text", text: "Help me plan the next steps" }],
});
```

`client.spaces` 负责列出、创建、读取和解析 Space（`ensureHome()` 会在首次使用时创建 Home Space）。`client.space(id)` 返回绑定到某个 Space 的 `SpaceClient`。

产品映射：

- Space → `client.spaces` / `client.space(id)`
- Chat → `space.sessions` 与 `space.session(id)`
- Save → `space.checkpoints`
- App → `client.apps`

## Client 模块

下表中每一项都是 `packages/sdk/src/client.ts` 里 `CohubClient` 实例上的属性。

| 模块 | 用途 |
| --- | --- |
| `spaces` | 列出、创建、读取 Space，`ensureHome()` |
| `space(id)` | 单个 Space：文件、会话、Checkpoint、成员、Board、屏幕等 |
| `connections` | 你接入的第三方账号与机器人及其动作（Space 的渠道在 `space(id).channels` 下） |
| `user` | 当前登录用户：资料、会话、App、定时任务 |
| `users` | 按 UUID 或用户名查其他用户 |
| `billing` | 额度、配额、余额流水、商品目录、订阅 |
| `generations` | 生成任务与结果 |
| `models` | LLM 与多模态模型目录及价格 |
| `prompts` | prompt 模板 |
| `skills` | 斜杠命令可用的 skills |
| `uploads` | 可恢复的直传、草稿附件预上传、进度订阅和取消 |
| `publicAssets` | 公开资源、App 源码、附件与 Board 预览的上传 |
| `sessionAccess` | 单个 Chat 的访问策略 |
| `search` | 搜索 Space、Chat 与标签条目 |
| `references` | fork、提及、工具调用与文件访问 |
| `inbox` | 留给稍后读的通知 |
| `notifications` | 偏好设置、推送目标、账号语言（`setLocale(locale, { ifUnset })`） |
| `byok` | 自己的模型订阅与共享 |
| `tasks` | Task run |
| `boards` | 按 id 读取 Board，以及 Board client |
| `cronJobs` | 定时任务 |
| `desktop` | 操作 Cohub 桌面的命令（`ui` 是已弃用别名） |
| `invite` | 公开邀请链接 |
| `referrals` | 邀请链接与领取记录 |
| `voice` | 语音输入会话 |
| `apps` | App 的发布、更新、版本、域名、Actions、授权（`works` 是已弃用别名） |
| `appCommerce` | App 商品、权益、额度、订单 |
| `rooms` | App 房间：创建、加入、事件、成员、RTC |
| `navigation` | 请求 host 打开某个 App 或路由 |
| `auth` | 登录辅助方法与 App runtime 的 `authorize()` |
| `app` | App runtime 表面：实时、可调用方法、窗口状态、外观、composer、商业 |

### 上传大文件

浏览器直接传 `File`，Node.js 可以用 `node:fs` 的 `openAsBlob`。只在发送时上传，用 `await client.uploads.chatAttachment({ file })`。要边写边传，选择文件时就创建任务：

```ts
const task = client.uploads.prepareChatAttachment({ file });
const stop = task.subscribe(render);
// 在发送事件中执行；多个附件可用 client.uploads.commitAll(tasks, { signal })。
const asset = await task.commit();
stop();
```

预上传会立即向存储服务传输文件数据，确认前不合并为公开文件。`commit()` 返回的 `publicUrl` 可由持有链接的人访问。取消订阅不会中止任务；移除附件时调用 `task.cancel()`。`pause()` / `resume()` 保留已确认的分片。跨刷新恢复需要保存 `onCheckpoint` 的结果，并在重新选中原文件后传入 `checkpoint`。上传不会自动发送消息。

Space client 内部：

| 模块 | 用途 |
| --- | --- |
| `files` | 读取、写入、上传、移动、diff、拷贝 |
| `publicFiles` | 公开 CDN 文件 |
| `sessions` / `turns` | Chat 与 Turn 历史 |
| `checkpoints` | Save：列表、创建、树、diff |
| `members` / `presence` / `access` / `appAccess` | 成员、在线状态与策略 |
| `labels` | Space 标签及其条目 |
| `boards` | 绑定到该 Space 的 Board |
| `displays` | Space 共享的屏幕 |
| `sandbox` / `env` / `usage` / `activity` / `overview` | 运行时、配置与指标 |
| `webhooks` / `mods` / `invitations` | 入站 webhook、mod、邀请 |
| `wallet` / `commerce` | 余额与商业 |

session client 提供 `messages`、`turns`、`realtime`、`generation`，以及 `get()`、`stats()`、`files()`、`rename()`、`archive()`、`unarchive()`、`steerTurn()`、`cancelTurn()`、`abort()`、`turn(id).fork()`。

## Session 实时更新

`session.subscribe()` 把 handler 挂到实时连接上该 Chat 的房间：

```ts
const stop = session.subscribe({
  turnUpdated(event) {
    console.log("turn", event.payload);
  },
  turnFinalized(event) {
    console.log("done", event.payload);
  },
  error(event) {
    console.error("turn failed", event.payload);
  },
});

stop();
```

可用的 handler 是 `patch`、`turnUpdated`、`turnFinalized`、`error`、`persisted` 和 `event`（该 Chat 的全部事件）。`session.on("turn.finalized", handler)` 只订阅某一种事件。`patchState` 仍在，但已建议改用 `subscribeGeneration`。

需要流式助手输出时用 `session.subscribeGeneration(handlers, options)`，它把 patch 归并成 `state`、`commit`、`finalized`、`turnUpdated`、`lifecycle`、`error`、`out_of_sync` 事件。传 `{ recover: true }` 会先用服务端的当前流快照填充 reducer，这正是断线后恢复的方式：

```ts
const stop = session.subscribeGeneration(
  {
    commit(event) {
      process.stdout.write(event.commit.message.content.map((block) => ("text" in block ? block.text : "")).join(""));
    },
  },
  { recover: true },
);
```

WebSocket 会自己按退避策略重连，但订阅状态不是缓存：连接断开后要重新读 Chat（`session.messages.list()`、`session.turns.list()`），或用 `recover: true`，不要假设流一直没断。

## 账号级事件与重连

`client.onUserEvent()` 无需加入任何 Space，就能收到当前账号的事件：你创建或参与的每个 Chat 的 `session.created` 与 `session.updated`（带 `participantUserUuids`），以及你所在 Space 变化时的 `space.list.changed`。用这些事件维护本地列表，不必轮询，只在连接断开过之后重新拉取：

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

Fork 出来的 Chat，其 `session.created` 还会带 `fork`（`RealtimeSessionFork`：`childSessionId`、`parentSessionId`、`depth`、`anchorSequence`），已经展示父 Chat 的列表可以立刻把新 Chat 嵌到它下面。父 Chat 设置了自己的访问策略时不会带 `fork`；事件里也没有标题，父 Chat 的标题从你自己的列表取。

`client.spaces.list()` 的条目包含 `personalActivityAt`，即查看者自己在该 Space 的最近活动时间，列表首先按它排序。

`client.connectionState` 取值是 `idle`、`connecting`、`reconnecting`、`open`、`closed`。`client.disconnect()` 关闭 socket；`client.dispose()` 还会释放 App runtime 与窗口监听。

## 子路径导出

按需引入：

| 子路径 | 内容 |
| --- | --- |
| `@neta-art/cohub` | 下面的全部内容加 client |
| `@neta-art/cohub/http` | `CohubHttpClient`、`createHttpClient`、`HttpError`、`HttpTransport` |
| `@neta-art/cohub/websocket` | `WebsocketClient`、`createWebsocketClient` |
| `@neta-art/cohub/voice-input` | `VoiceApi`、`VoiceInputClient`、`createVoiceInputClient` |
| `@neta-art/cohub/debugger` | 控制台与网络采集辅助 |
| `@neta-art/cohub/space-picker` | 与框架无关的 Space 选择器过滤与排序 |
| `@neta-art/cohub/app-ref` | `parseAppRef`、`formatAppRef`、`isAppId` |
| `@neta-art/cohub/host-bridge` | 桌面 host 的 host bridge |
| `@neta-art/cohub/media` | 媒体探测、变体与预览 |
| `@neta-art/cohub/board` | Board 模型、item 类型与 JSON Schema |
| `@neta-art/cohub/board/editor` | `createBoardEditor` |
| `@neta-art/cohub/board/replica` | `createBoardReplica` 与存储适配 |
| `@neta-art/cohub/board/player` | `createBoardPlayer`、播放时钟 |
| `@neta-art/cohub/board/presence` | 在线状态与 awareness 辅助 |
| `@neta-art/cohub/board/render` | PixiJS 渲染器、shader 与特效 |
| `@neta-art/cohub/board/stage` | `mountBoardStage` |
| `@neta-art/cohub/board/export` | `renderBoardExport`、导出规划 |
| `@neta-art/cohub/board/export/node` | Node 里导出 PNG/JPEG/WebP 的 `createNodeBoardRenderer` |
| `@neta-art/cohub/board/testing` | Board 测试用的脚本 harness |

## 鉴权模型

App runtime 之外由你提供 token：从 `getAccessToken` 返回。若省略 `getAccessToken` 且设置了 `COHUB_EXECUTION_TOKEN`，client 使用该令牌；在已发布 App 内则使用 runtime 提供的短期凭证。遇到 401 时，会先用 `getAccessToken({ forceRefresh: true, rejectedToken })` 重试一次，再调用 `onUnauthorized`。

在已发布 App 内，Cohub shell 提供短期运行时鉴权，App 代码里不需要放 API key。`client.context()`、`client.auth.authorize()`、实时房间、可调用 surface、composer 上下文、商业化和 App Actions 都只在运行时可用。`client.auth.authorize()` 按你真正需要的 scope 向访客申请；`client.auth.request`、`requestSpace`、`requestCreateSpace` 仍在，但已弃用。

当前处于哪种运行时由环境判断：设置 `COHUB_EXECUTION_TOKEN` 是 sandbox，浏览器上下文是 `browser`，其余是 `local`。`client.context()` 返回该运行时，以及存在时的执行信息（Space、Chat、Turn、App、scopes）。

完整的能力模型——权限、API 到 scope 的对照、能力配方与陷阱——见 [App 开发](/zh/docs/developers/apps)。

## 边界与常见错误

| 现象或错误 | 原因与处理方式 |
| --- | --- |
| `realtime transport is not configured for this client` | 用的是 `CohubHttpClient`（或 `createHttpClient`），却调用了 `session.subscribe()`。需要事件时改用 `createCohubClient`。 |
| 所有请求都返回 401 | `getAccessToken` 返回空或已过期的 token。返回新 token，或为临时运行设置 `COHUB_EXECUTION_TOKEN`。会话按 API base URL 隔离，别家服务器签发的 token 用不了。 |
| 实时连接建立但没有事件 | `subscribe()` 只保留该 Chat 的房间。确认 Space 与 Chat ID，并确认查看者能读这两个资源。 |
| 网络断开后事件缺失 | socket 会重连，但状态不会永久重放。在 `onConnection` 回到 `open` 时重新拉取，或用 `subscribeGeneration({ recover: true })`。 |
| `App context is unavailable` | 在已发布 App 或 App Action 之外调用了 App runtime API。改用用户鉴权，或在 App 内运行。 |
| `HttpError` 有 `code` 但没有 message | API 返回了结构化错误。读 `error.status`、`error.body`、`error.code`；计费与权益错误有 `isBillingAccessBlockedError` 等辅助判断。 |
| 引入 Board 时报缺少 canvas | Board 渲染与导出子路径需要可选的 `@napi-rs/canvas`（和 `pixi.js`）。装上它们，或只引入 `board/model`。 |
| 浏览器里 `ENV=dev` 不生效 | 浏览器没有 `process.env`。显式传 `env: "dev"`，或覆盖 `baseUrl` / `websocket.url`。 |

## 下一步

- [App 开发](/zh/docs/developers/apps) —— 运行时权限、scope 与 App Actions
- [CLI](/zh/docs/developers/cli) —— 在终端使用同一套能力
- [Apps](/zh/docs/create/apps) —— 已发布 App 是什么、如何托管
- [Spaces](/zh/docs/workspace/spaces) —— Space 角色与配置
- [核心概念](/zh/docs/learn/core-concepts) —— Space、Chat、Save、Turn 与 App
