---
title: App 开发
description: 在已发布的 Cohub App 中接入运行时 context、访客权限与授权、AI 与文件、App Action、窗口形态、实时房间、WebRTC 和商业化。
seoDescription: 在已发布的 Cohub App 中接入运行时 context、访客权限与授权、Agent 与多模态生成、Space 文件读写、owner 侧 App Action、窗口与 Overlay 形态、实时房间、WebRTC 和一次性商品商业化，含最小接入步骤与边界排错。
---

这页面向要在已发布网页里调用 Cohub 运行时能力的开发者：如何在 Bridge 与 Broker 模式下初始化 SDK、跟随宿主主题与语言、向访客申请权限、调用 Agent 与 Space 文件、用 App Action 以 owner 身份执行服务端逻辑、集成工作区形态、接入实时房间与 WebRTC，以及完成一次性商品商业化。关于发布流程、可见性、推广链接与自定义域名，见 [Apps](/zh/docs/create/apps)。

## 最小端到端示例

运行时 API（`context()`、访客授权、App Action、实时房间与商业化）只在**已发布**的 Cohub App 里生效。直接打开本地 `file://` 或裸静态资源 URL 时，`client.context()` 返回 `null`。

1. 新建单文件 `index.html`，初始化 `@neta-art/cohub`、同步宿主主题、验证 `context()`，并演示读取本 Space 文件与向访客申请权限：

```html
<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Hello Cohub App</title>
    <style>
      body {
        background: var(--cohub-bg-primary, #ffffff);
        color: var(--cohub-text-primary, #111111);
        font-family: var(--cohub-font-sans, system-ui, sans-serif);
        padding: 24px;
      }
    </style>
  </head>
  <body>
    <h1 id="heading">加载中…</h1>
    <button id="grant" type="button">读取所选 Space 文件</button>
    <pre id="out"></pre>

    <script type="module">
      import { createCohubClient } from "https://esm.sh/@neta-art/cohub?bundle&target=es2022";

      const isDev =
        location.pathname.startsWith("/dev/") ||
        location.hostname.includes("dev");
      const client = createCohubClient({ env: isDev ? "dev" : "prod" });
      client.app.appearance.sync();

      const ctx = await client.context();
      if (!ctx?.app?.id) {
        document.getElementById("heading").textContent =
          "请将本页面发布为 Cohub App 后打开。";
        throw new Error("Not inside a published app");
      }

      document.getElementById("heading").textContent =
        `App ${ctx.app.id} (${ctx.locale})`;

      // 使用发布时授予本 Space 的 file.view 权限
      const home = client.space(ctx.app.homeSpace.id);
      const listing = await home.files.list();
      document.getElementById("out").textContent = JSON.stringify(
        listing.entries.map((entry) => entry.path),
        null,
        2,
      );

      // 访客授权必须由用户点击手势触发
      document.getElementById("grant").addEventListener("click", async () => {
        const result = await client.auth.authorize({
          target: { kind: "pick-space" },
          scopes: ["file.view"],
          reason: "列出你选择的 Space 中的文件。",
        });
        if (result.status !== "granted" || result.target.kind !== "space") return;
        const selected = await client.space(result.target.spaceId).files.list();
        document.getElementById("out").textContent = JSON.stringify(
          selected.entries.map((entry) => entry.path),
          null,
          2,
        );
      });
    </script>
  </body>
</html>
```

2. 按最小权限原则发布（读取本 Space 文件只需 `file.view`）：

```bash
cohub -s <space> apps publish hello-app --file ./index.html --app-scope file.view
```

3. 打开 CLI 输出的公开 URL（`https://cohub.live/<username>/<spaceSlug>/w/hello-app`）或在 Space 中预览。确认标题已显示 App ID 且列出文件，再点击按钮验证访客授权弹窗。后续改动通过 `cohub apps publish-version <appId>` 发布新版本。

## 运行模式与初始化

在已发布的 App 内调用 `createCohubClient()` 无需传入 token，宿主会自动提供短期凭证。

- **Bridge 模式** —— App 运行在 Cohub 的 iframe 中（工作区预览标签、Overlay、内嵌框架或公开页容器），这是常规形态。
- **Broker 模式** —— App 在独立 origin（`<app-id>.apps.example.com` 或已绑定的自定义域名）打开，通过弹窗 broker 协商鉴权。

同一段初始化代码自动适配两种模式。使用打包工具时：

```ts
import { createCohubClient } from "@neta-art/cohub";

// 浏览器不会注入 ENV，必须显式传入，避免 dev 环境 App 误调生产 API
const isDev =
  location.pathname.startsWith("/dev/") || location.hostname.includes("dev");
const client = createCohubClient({ env: isDev ? "dev" : "prod" });

const ctx = await client.context();
if (!ctx?.app?.id) throw new Error("Not inside a published app");
```

不使用打包工具时，可直接从 ESM CDN 引入：

```ts
import { createCohubClient } from "https://esm.sh/@neta-art/cohub?bundle&target=es2022";
```

### 独立域名店面登录

在绑定的自定义域名或托管独立域名上，可在登录按钮的点击事件里调用 `await client.auth.signIn({ returnTo: location.href })`。访客确认一次 Cohub 账号后即回到当前页面，保留查询参数与 hash。宿主会维护最长 14 天的第一方 App 会话，刷新页面或新开标签页都能经 `client.context()` 恢复登录态。

- 调用 `client.auth.signOut()` 结束该独立站会话。
- 访客在 Cohub Web 端退出登录时，所有设备上的独立站会话与经登录窗口签发的 App token 都会一并失效。
- 在 Cohub 内嵌环境中，`signIn()` 会直接走宿主的登录与回跳流程。

### 调用自己的后端

拿到所需访客授权后，可用 `client.auth.getAccessToken()` 取出与 SDK 请求 Cohub API 相同的 bearer 凭证发给自己的可信后端：

```ts
const token = await client.auth.getAccessToken();
if (!token) return;

const response = await fetch("https://your-backend.example/api/reply", {
  method: "POST",
  headers: {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ input: "Hello" }),
});
```

在已发布的 App 里，这是 App 会话凭证，不是宿主账号凭证。传 `{ forceRefresh: true }` 可向同一提供方请求刷新；自定义 `getAccessToken` 或沙盒执行 token 优先级更高。该方法返回 `Promise<string | null>`，透传错误，且不会主动申请新权限。后端必须校验凭证并遵守其权限边界，绝不要把 token 写入 URL 或日志。

## 先做三个架构决定

写运行时代码前先明确三件事：

1. **是否真的需要 Cohub 能力？** 仅做静态展示、报告或纯前端小游戏时，用空 scope 发布即可，无需授权也无用量成本。
2. **AI 费用由谁承担？**

| 方式 | 实现路径 | 访客体验 |
| --- | --- | --- |
| **访客承担** | 在浏览器代码里调用 prompt、completion、decision 或 generation | 首次使用时弹出一次授权框（`client.auth.authorize`） |
| **Owner 承担** | 把逻辑写进 `.cohub/actions/` 下的 [App Action](#app-actions)，用 `client.app.actions.run()` 触发 | 无访客权限弹窗 |
| **混合模式** | 免费读取放前端；高成本生成放 Action，再配合商业化积分计量 | 仅在购买积分时跳转结账 |

3. **数据存在哪里？**

| 位置 | 实现路径 | 生命周期与授权 |
| --- | --- | --- |
| **访客的 Space** | `client.auth.authorize({ target: { kind: "space" \| "pick-space" }, scopes: ["file.edit"] })`，随后调用 `space.files.write()` | 一次授权，可撤销，14 天有效 |
| **App 所属 home Space** | 由 App Action 以 owner 权限写入 | 无需访客授权 |
| **临时多访客状态** | `client.app.realtime` 房间 | 随房间存活（1 分钟至 24 小时） |

## 上下文与外观同步

`client.context()` 说明 App 自身身份、打开来源以及宿主当前展示的位置。它只提供路由信息，不能当作权限凭证。

```ts
const ctx = await client.context();

ctx.app.homeSpace;   // 拥有该 App 的 Space（静态）
ctx.viewer;          // 当前登录访客，未登录为 null
ctx.invocation;      // 本次打开来源快照：
                     //   surface、source、spaceId、sessionId、turnId、
                     //   toolCallId、embedder、file、id
ctx.shell;           // 宿主当前正在展示的位置（实时）：
                     //   space、session、turn
ctx.locale;          // 访客语言，例如 "zh-CN"
ctx.appearance;      // colorScheme、theme、tokens、reducedMotion
ctx.window;          // { visible } —— 标签页隐藏时为 false
ctx.permissions;     // appScopes + viewerGrants，用于界面状态渲染

// 监听宿主位置、登录态、授权、主题与可见性变化，无需轮询
const stop = client.app.onContextChanged((next) => render(next));
```

| 字段 | 含义 | 变化时机 |
| --- | --- | --- |
| `ctx.app.homeSpace` | 拥有该 App 的 Space | 不变 |
| `ctx.invocation` | 本次打开的起点 | 每次打开 |
| `ctx.shell` | 宿主当前展示的位置 | 随访客导航实时变化 |

### 跟随宿主主题与语言

`navigator.language` 和 `prefers-color-scheme` 只在访客跟随系统设置时才与 Cohub 一致。应改为读取 `ctx.locale` 和 `ctx.appearance`，或调用 `sync()` 自动把解析后的主题变量同步到 `<html>`：

```ts
const stopSync = client.app.appearance.sync(); // 写入 --cohub-* 变量、color-scheme 与 lang
```

```css
body {
  background: var(--cohub-bg-primary, #fff);
  color: var(--cohub-text-primary, #111);
  font-family: var(--cohub-font-sans, system-ui);
}
```

公开 design token 共 34 个：`bg-primary`、`bg-content`、`bg-surface`、`bg-elevated`、`bg-input`、`bg-hover`、`bg-active`、`text-primary`、`text-secondary`、`text-tertiary`、`text-placeholder`、`text-disabled`、`border-primary`、`border-subtle`、`brand`、`brand-hover`、`brand-soft`、`brand-muted`、`brand-border`、`brand-ring`、`brand-contrast-fg`、`error-fg`、`success`、`warning`、`error`、`info`、`status-running`、`selection-bg`、`overlay-scrim`、`shadow-subtle`、`shadow-medium`、`shadow-strong`、`font-sans`、`font-mono`。脱离 Cohub 宿主时这些变量不存在，CSS 中务必保留回退值。

当 `ctx.window.visible` 为 `false` 时暂停重渲染或动画；后台标签页会保持挂载以便立即恢复。

## 权限

App 在某个 Space 上的实际权限等于 **App scopes** 与有效 **访客授权** 的并集（home Space 的 Action 还可额外使用**长期访问**）：

| 来源 | 授予者 | 作用范围 | 有效期 |
| --- | --- | --- | --- |
| **App scopes** | 发布者在发布时配置（**App can** / `--app-scope`） | 仅限 App 自己的 home Space，共 8 个受限 scope | 发布期间有效 |
| **访客授权** | 访客经授权弹窗授予（`client.auth.authorize`） | 访客自身在任意 Space 或账号上持有的权限 | 14 天，可随时撤销 |
| **长期访问** | 访客经授权弹窗授予（`offline: true`） | 允许 home Space 的 App Action 在访客离线时操作该 Space | 直至撤销 |

发布时可选的 8 个 App scope 为：`space.view`、`session.view`、`file.view`、`file.edit`、`taskrun.view`、`session.prompt.readonly`、`session.prompt.fullaccess`、`command.execute`。

基本原则：

- **读取 App 自己 Space 的资源** → 用发布时的 App scopes。
- **跨 Space 访问、写入访客 Space、多模态生成、读取 `user.*` 账号数据** → 运行时申请访客授权。

### 申请访客授权

必须在用户点击等手势回调里调用 `client.auth.authorize()` 并写清 `reason`。已有有效授权时不会重复弹窗；务必使用返回值中的 `result.target`，不要直接假设目标与请求一致。

```ts
const result = await client.auth.authorize({
  target: { kind: "space", spaceId },
  scopes: ["file.view"],
  reason: "读取你打开本 App 所在的 Space。",
});
if (result.status !== "granted" || result.target.kind !== "space") return;
const space = client.space(result.target.spaceId);
```

要保存到访客自己的 Home，按类型请求一次即可：

```ts
const result = await client.auth.authorize({
  target: { kind: "viewer-home" },
  scopes: ["file.view", "file.edit"],
  reason: "把作品保存到你的 Home。",
});
if (result.status !== "granted" || result.target.kind !== "space") return;
const home = client.space(result.target.spaceId);
```

关键行为：

- **目标类型：** `{ kind: "account" }`（仅接受账号级 scope）、`{ kind: "space", spaceId }`、`{ kind: "pick-space" }` 或 `{ kind: "viewer-home" }`。
- **访客的 Home：** `{ kind: "viewer-home" }` 一次确认即授权到访客自己的 Home Space，不弹选择器，也不需要 `user.space.list`。宿主负责查找 Home（访客没有时先创建），App 只能从授权成功的结果里拿到它的 `spaceId`；和其他目标一样，有效授权会静默续期。不会回退到其他 Space：Home 无法创建时返回 `{ status: "denied", code: "home_unavailable" }`；临时失败会直接报错，可以重试。
- **返回结果：** 包含 `status`、`requestedTarget`、实际 `target`、`resolution` 与 `grant`。`status: "cancelled"` 表示访客取消，不属于异常。
- **静默 Shell 授权：** 当目标正好是 `ctx.shell.space.id`，且该 Space 发布或安装了此 App 时，只读 scope（`space.view`、`file.view`、`file.view.filtered`、`session.view`、`taskrun.view`、`checkpoint.view`）与 `file.edit` 会静默通过。其他 App 询问一次后可静默续期只读权限；一旦被撤销则再次弹窗。
- **回退与重新询问：** 目标 Space 不可用时可能回退到访客可控制的 Space，传 `fallback: "none"` 可禁用回退；传 `alwaysAsk: true` 可强制弹窗（如切换 Space）。
- **增量授权：** 读取授权不会顺延过期时间；传 `scopeMode: "extend"` 可在有效授权上追加新 scope。
- **为访客新建 Space：** `client.auth.requestCreateSpace({ scopes, space, reason })` 在一次确认中创建访客拥有的 Space。若返回 `granted: false` 但带回了 `space`，说明 Space 已建好但初始化未完成，应继续针对该 Space 恢复，不要再新建第二个。
- **管理授权：** 访客可通过 `cohub apps grants <app>` 查看、`cohub apps revoke <app> <grantId>` 撤销。App 会话自身无法管理自己的授权。

### 用邀请链接加入 Space

App 可以匿名读取邀请信息渲染自定义邀请页，再由宿主完成加入：

```ts
const invite = await client.invite.get(token);

const result = await client.auth.joinSpace({
  invite: token,
  scopes: ["file.view"], // 可选：加入的同时请求该 Space 权限
  reason: "加入工作室查看共享白板。",
});
if (result.status === "joined") {
  // result.space、result.role、result.granted
}
```

- 需从用户手势调用。宿主会在需要时引导登录、展示一次加入确认，并以访客本人账号接受邀请（App 会话不能直接接受邀请）。
- 访客已具备同等或更高角色时也会返回 `status: "joined"`（且无 scope 请求时跳过弹窗）；`status: "unavailable"` 表示邀请已过期、被撤销或用尽次数。
- Host 可在 Space 设置或用 `cohub spaces invites create` 创建邀请链接；持有访客 `member.manage` 授权的 App 可调用 `client.space(id).invitations.create()`。

### API 与 scope 对照表

| 操作 | 所需 scope | 可用来源 |
| --- | --- | --- |
| 读取 Space 配置 | `space.view` | App 或访客 |
| 列出模型（`models.list`、`models.listMultimodal`、`models.listDecision`） | *（已鉴权即可）* | — |
| 发送完整权限 prompt | `session.prompt.fullaccess` | App 或访客 |
| 发送只读 prompt | `session.prompt.readonly` | App 或访客 |
| 单轮 LLM 补全（`completion`、`streamCompletion`） | `session.prompt.readonly` | App 或访客 |
| 结构化决策（`decision`） | `session.prompt.readonly` | App 或访客 |
| 读取 / 流式订阅 Chat 回复 | `session.view` | App 或访客 |
| 列出 / 读取 Space 文件 | `file.view` | App 或访客 |
| 写入 / 删除 / 移动 Space 文件 | `file.edit` | App 或访客 |
| 在 Sandbox 执行命令 | `command.execute` | App 或访客 |
| 发起多模态生成任务 | `generation.create` | **仅访客** |
| 不在 Session 里的语音通话（`voice.startCall`） | `generation.create` | **仅访客** |
| 在 Session 里的语音通话 | `session.view` + `session.prompt.readonly` | App 或访客 |
| 轮询任务、读取 Task Run | `taskrun.view` | App 或访客 |
| 列出访客的 Space / Chat / 用量 / 全部任务 | `user.space.list` / `user.session.list` / `user.usage.read` / `user.taskrun.list` | **仅访客** |
| 列出访客跨 Space 的 App / 定时任务 | `user.app.list` / `user.cronjob.list` | **仅访客** |
| 为访客新建 Space（`auth.requestCreateSpace`） | 新 Space 上请求的 scope | **访客确认** |
| 接受邀请加入 Space（`auth.joinSpace`） | 加入后请求的 scope | **访客确认** |
| 创建、列出或撤销邀请链接 | `member.manage` | **仅访客** |
| 商业化、实时房间、Surface、Composer、App Action、导航 | *（仅限运行时，无需 scope）* | — |

“App 或访客”表示发布时的 App scope 只覆盖本 App 的 home Space，访问任何其他 Space 都需要该 Space 的访客授权。

## AI、文件与 Sandbox

### 向 Agent 发送 prompt

向 Space Chat 发送 prompt 并流式接收回复：

```ts
// 需 session.prompt.fullaccess（只读模式用 session.prompt.readonly）+ session.view
const result = await space.prompt({
  accessMode: "full_access", // 必须与持有的 scope 一致
  content: [{ type: "text", text: "概括这个项目的目录结构。" }],
  sessionId: null, // null 创建新 Chat；传已有 ID 则续聊
});

space.session(result.session.id).subscribeGeneration({
  state: (e) => renderPartial(e.state),
  finalized: (e) => renderFinal(e.turn.assistantText),
});
```

- `space.prompt()` 会立即返回；回复通过 `subscribeGeneration()` 流式获取，或轮询 `turns.get()`。
- `accessMode` 默认值为 `"full_access"`。如果只持有 `session.prompt.readonly` 却省略 `accessMode`，会直接返回 403。
- `session.prompt.fullaccess` 不包含 `session.view`，两者须成对申请才能读取回复。

### 单轮 LLM 补全

不创建持久化 Chat 或 Turn，适合行内建议、摘要和分类（仅需 `session.prompt.readonly`）：

```ts
const result = await space.completion({
  messages: [{ role: "user", content: "用一句话概括内容。" }],
});

for await (const event of space.streamCompletion({
  messages: [{ role: "user", content: "用一句话概括内容。" }],
  maxTokens: 160,
})) {
  if (event.type === "delta") renderDelta(event.text);
}
```

`messages` 支持多轮历史、纯字符串或结构化 `content` 块，以及可选的 Space 相对路径 `systemPromptPath`。图片支持 Cohub/Anthropic、OpenAI Chat（`image_url`）与 Responses（`input_image`）格式；外部 URL 需公网可达，`data:` URL 会内联传递。

#### 提示词缓存

补全会自动复用模型服务商的提示词缓存：系统提示词、上一条回复和最新的用户消息都会被缓存，下一次请求直接读取上一次写入的对话。要保持命中，历史只往后追加；每轮都会变的内容（状态、时间、提醒、检索结果）放进一条本轮生效的 system 消息，放在最新用户消息之后：

```ts
await space.completion({
  messages: [
    { role: "system", content: "角色卡…" },
    ...history,
    { role: "user", content: "我推开门。" },
    { role: "system", clearAt: "next_user_message", content: "<state>HP 12，夜晚</state>" },
  ],
  promptCacheKey: `adventure:${adventureId}`,
});
```

- `clearAt: "next_user_message"`（同 Anthropic 的 `clear_at`）只对当前这轮生效：它的文本紧跟在最新用户消息之后发送，不进缓存，之后出现新的用户消息时自动忽略，所以旧的可以留在历史里，也可以删掉。其他 system 消息并入系统提示词。
- `promptCacheKey`（同 OpenAI 的 `prompt_cache_key`）让同一段对话的请求落到缓存所在的位置。默认按用户和对话生成（取系统提示词和第一条消息）；传一个固定 id 可以显式指定。
- 请求上的 `cacheControl: { type: "ephemeral", ttl: "1h" }`（同 Anthropic 的 `cache_control`）把缓存保留约一小时，默认是 `5m`；服务商对缓存写入计费时，1 小时的写入价格更高。
- 在最多 2 条 user 或 assistant 消息上设置 `cacheControl: { type: "ephemeral" }`，就只在这些位置写缓存，不再自动放置。一个请求只用一个 `ttl`：写在请求上或任意一条消息上都可以，对所有缓存位置生效。断点只对通过 Anthropic Messages API 提供的模型生效；其他服务商会自行缓存相同的前缀。
- 用 `usage` 确认：命中时 `cacheRead` 约等于上一次请求的整段输入，`cacheWrite` 只包括新增的部分。

对话模式由 Chat 保存历史，同样支持本轮内容：`space.prompt({ mode: "chat", sessionId, content, systemMessage: { content: "<state>…</state>", clearAt: "next_user_message" }, cacheControl: { type: "ephemeral", ttl: "1h" } })`。

### 结构化决策（Decision）

对文本、JSON 或图片并行评估结构化问题并返回校准概率，适合路由、审核与打分（仅需 `session.prompt.readonly`）：

```ts
const result = await space.decision({
  state: { ticket: "我被重复扣款了，请帮我退款。" },
  questions: {
    refund: { type: "noul", instructions: "用户是否在申请退款？" },
    team: {
      type: "choice",
      instructions: "应由哪个团队处理？",
      criteria: { billing: "账单扣款", technical: "技术故障" },
    },
    urgency: {
      type: "score",
      instructions: "紧急程度如何？",
      criteria: ["可稍后处理", "需要立即关注"],
    },
  },
});
// result.answers.refund.noul (0..1)、team.choice、urgency.score (0..1)
```

- 单次最多 200 个问题：`noul` 为是/否概率，`choice` 从 `criteria` 键中选择，`score` 基于至少两个有序 `criteria` 打分。
- 传图片时把 `state` 写成文本与 `{ type: "image_url", image_url: { url } }` 的数组（公网 URL 或 PNG/JPEG/WebP `data:` URL）。

### 多模态生成

```ts
// 访客授权：generation.create + taskrun.view
const { models } = await client.models.listMultimodal();
const result = await client.generations.createAndWait(
  {
    spaceId,
    model: models[0].id,
    content: [{ type: "text", text: "黄昏时的几何纸灯笼" }],
    parameters: { size: "1024x1024" },
  },
  { onPoll: (detail) => updateProgress(detail.run.status) },
);
const url = result.output?.find((block) => block.type === "image")?.source?.url;
```

模型 ID 始终从 `client.models.listMultimodal()` 读取，不要硬编码。`generation.create` 只能通过访客授权获得，且必须搭配 `taskrun.view` 才能完成状态轮询。

### 语音通话

`client.voice.startCall()` 发起全双工语音通话：访客和语音可以自然地互相打断，双方都有实时字幕。先声明麦克风并在通话前申请；首次同意会让 App 页面重新加载一次，所以放在一个单独的按钮上申请。

```html
<meta name="cohub:devices" content="microphone" />
```

```ts
// 先在一次点击里：获得通话所在 Space 的 generation.create 访客授权。
const grant = await client.auth.authorize({
  target: { kind: "viewer-home" },
  scopes: ["generation.create"],
  reason: "和口语老师对话。",
});
// 放在单独的按钮上：首次同意会让 App 重新加载一次。
await client.app.devices.request(["microphone"]);

// 在点击里直接发起，浏览器才允许通话播放声音。
startButton.onclick = () => {
  if (grant.status !== "granted" || grant.target.kind !== "space") return;
  const call = client.voice.startCall({
    spaceId: grant.target.spaceId,
    instructions: "你是一位耐心的英语口语老师，回答尽量简短。",
    tools: {
      show_word: {
        description: "在白板上展示一个单词",
        parameters: { type: "object", properties: { word: { type: "string" } }, required: ["word"] },
        run: ({ word }) => board.show(String(word)),
      },
    },
    onUserText: (text, final) => showCaption("you", text, final),
    onAssistantText: (text, final) => showCaption("tutor", text, final),
    onError: (error) => showNotice(error.message),
  });
  call.say("你好！今天练哪个单词？");
};
```

- 不传 `tools` 就是普通打电话。`voice` 取自 `VOICE_CALL_VOICES`；`context` 以 user/assistant 成对的形式带入之前的对话。
- `run` 在你的页面里执行，返回字符串或 JSON。语音会等每个结果都回来才继续说，超过 15 秒没有结果会按超时回复。通话中用 `call.setTools()` 整体替换工具。`say()` 会在没人说话时把文字原样念出来。
- 传 `sessionId` 则在 Session 里通话：通话会带上这个 Session 最近几轮，并把每一轮记录下来（需要 `session.view` 和 `session.prompt.readonly`；有 `session.prompt.fullaccess` 时语音还能把任务交给 Agent）。不传则除了用量什么都不保存。
- 每位访客同时只能有一通电话：在任何 App 或 Cohub 里发起新通话都会结束上一通。一通电话最长 30 分钟，静默 5 分钟会自动挂断。

### Space 文件与 Sandbox 命令

```ts
const space = client.space(spaceId);

// file.view
const listing = await space.files.list();
const file = await space.files.read("data.json");

// file.edit
await space.files.write({
  path: "output/result.json",
  content: JSON.stringify(data),
  encoding: "utf-8",
});

// command.execute —— 在 Space Sandbox 中执行 shell 命令字符串
const run = await space.runCommand({ command: "node scripts/build.mjs" });
```

### 注册为文件编辑器或查看器

在 `<head>` 声明支持的扩展名：

```html
<meta name="cohub:file-handlers" content=".board" />
```

将 App 安装到 Space 时，它会在 `.cohub/apps.json` 注册这些扩展名（若已有其他已安装 App 接管则不会覆盖）。用户可在文件菜单的**打开方式… → 始终以这种方式打开 .board 文件**中切换默认 App。只读存档视图仍由内置查看器打开。

```ts
client.app.onLaunch(async ({ file }) => {
  await openDocument(file.spaceId, file.path);
});
```

`onLaunch` 在窗口首次打开、重复打开同一文件以及文件被重命名或移动时触发（改名后应保存到新路径）。Space 自己发布或安装的 App 会自动在该 Space 获得 `file.view` 与 `file.edit`，因此往 `.cohub/apps.json` 安装 App 是面向整个 Space 的信任决定。

## App Actions

目录型 App 可在 `.cohub/actions/` 下提供服务端入口。触发时，宿主会拉取不可变的已发布 App 版本，**以 App owner 身份**在 home Space 的 Sandbox 中执行（执行费用计入 owner），而商品权益与积分计量仍对应当前登录访客。

```ts
const task = await client.app.actions.run({
  action: "summarize",
  input: { text: "长文档内容..." }, // 通过 stdin 传入的 JSON，不超过 16 KB
});
const detail = await client.tasks.get(task.taskRunId);
```

`.ts` / `.js` 入口在 Node 原生类型擦除下运行（不支持 `enum`、`namespace` 与参数属性）；其他脚本通过可执行位或 shebang 运行。Action 内可用 `getCohubContext()` 读取执行上下文：

```ts
import { getCohubContext } from "@neta-art/cohub";

const { execution } = getCohubContext();
execution.viewerUserId; // 触发本次运行的访客 ID
execution.spaceId;      // App 所属 home Space
```

- Action key 须符合 `[a-z0-9-_]+`，同名入口只能有一个。
- `input` 会随 Task Run 保存，App owner 与 Space 成员均可见，不要在其中传递密钥。
- Action 不能递归调用 `client.app.actions.run()`。
- Space 钩子可通过 `uses: <owner>/<space>/<app>/<action>` 调用已发布的 App Action。
- 需要在 Action 内核验单笔订单时，可直接用 Action 凭证调用 `client.appCommerce.getOrder(appId, orderId)`，服务端会校验绑定买家。

### 长期访问（Offline access）

Action 默认只具备 App owner 的权限。若需要 home Space 的 Action 在访客离开后继续操作他的 Space（如同步、报表或定时更新），可请求一次长期访问：

```ts
await client.auth.authorize({
  target: { kind: "space", spaceId },
  scopes: ["space.commerce.view"],
  offline: true,
  reason: "将你的店铺订单持续同步到看板。",
});
```

- 仅支持 Space 级 scope，且必须由访客在弹窗中明确同意（静默 Shell 授权与静默续期均不会创建长期访问）。
- 交互式授权本身仍为 14 天；长期访问持续有效，直至被撤销或授权成员失去该 Space 对应权限。
- 成员与 host 可在 **Space 设置 → 访问权限** 或通过 CLI 查看和撤销：

```bash
cohub -s <space> spaces app-access ls
cohub -s <space> spaces app-access revoke <grantId>
```

- 只有在 App home Space 中运行的 Action 能使用长期访问；浏览器里的 App 会话以及在其他 Space 经 Space 钩子执行的 Action 都不能使用。
- 任何访客都可能触发你的 Action，操作已授权 Space 前务必校验 `execution.viewerUserId` 是否有权操作该目标。

## 形态、窗口生命周期与宿主集成

### 预览标签、Overlay、Background 与访客页

- **预览标签 / 窗口（默认）：** 在工作区内打开，深链格式为 `?window=app:<appId>`。
- **Overlay：** 覆盖在工作区之上、Cohub 自身 UI 之下的透明无框层。可在页面头部声明 `<meta name="cohub:surface" content="overlay" />`，或用 `cohub desktop open <app> --as overlay` 按次打开。Overlay 初始完全点击穿透，通过 `client.app.requestConfigure()` 认领交互区域与可选几何：

```ts
client.app.requestConfigure({
  inputRegion: [{ x: rect.left, y: rect.top, width: rect.width, height: rect.height }],
});
```

自行设置 `html, body { background: transparent }` 与 `<meta name="color-scheme" content="light dark">`，避免 Chromium 绘制不透明底色。关闭可调用 `client.app.requestClose()`，访客也可随时按 `Escape`。

- **Background（新聊天背景）：** 工作区 App 作为新聊天背景时，`shell.surface` 为 `"background"`、`shell.space` 为承载 Space。可挂载 composer chip，但不能被桌面命令调用，也不提供设备能力。
- **访客页（Guest page）：** Space 可在 **Space 设置 → 访问权限** 或执行 `cohub spaces config <space> --guest-app <app>` 将一个公开 App 设为访客页。无访问权限的访客与邀请链接都会落到该页，`shell.surface` 为 `"guest"`，`shell.space` 为目标 Space，带邀请时 `shell.invite.token` 可直接传给 `client.auth.joinSpace()`。

### 内嵌其他 App

已发布的 App 可在 iframe 中嵌入其他 App；被嵌入的 App 保留独立的 bridge、授权弹窗、商业化与凭证，嵌入方拿不到它的 token：

```html
<iframe
  src="https://cohub.live/alice/studio/w/notes"
  sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads allow-modals"
  allow="clipboard-read; clipboard-write; fullscreen; web-share"
></iframe>
```

```ts
const embed = client.app.embed.attach(frame, {
  appId: ctx.app.id,
  shell: ctx.shell ?? null,
  onCloseRequest: () => frame.remove(),
});
client.app.onContextChanged((next) => embed.setShell(next.shell ?? null));
// 销毁时调用 embed.dispose()
```

被嵌入 App 收到的 `surface: "embed"` 与 `invocation.embedder` 同样只是导航提示，不代表授权。

### 可调用方法（`surface.handle`）

注册命名方法后，Cohub 宿主及 Agent（经 `cohub desktop open <app> --call <method>`）就能调用运行中的 App，而无需 DOM 或脚本注入：

```ts
client.app.surface.handle("image.open", async (input, { commandId }) => {
  const result = await openImageStudio(input);
  await client.desktop.reportResult(commandId, {
    status: "applied",
    result,
    error: null,
  });
});
```

- 只有已注册的方法可被调用。调用采用至少一次投递，handler 应保持幂等。
- handler 返回仅确认收到；最终结果通过 `client.desktop.reportResult()` 上报，若操作可能跨重载则持久化 `commandId`。
- 自托管或自定义宿主 origin 需显式放行：`client.app.surface.allowHostOrigins(["https://cohub.internal"])`。
- 方法需要等人操作时（选择器、审阅等），Agent 用 `cohub desktop open <app> --call <method> --reply` 打开：命令立即返回，你上报的结果（或超过 `--timeout-ms` 后的超时）作为一条后续消息回到 Chat。
- 在代码中，`client.desktop.open({ type: "desktop.open", target: { kind: "app", appId }, call: { method, input } }, { wait, timeoutMs, reply })` 发送同样的命令，默认等待结果；`client.desktop.get(commandId, { wait: true })` 稍后读取结果。

### 窗口状态、快捷键、拖放、Composer chip 与导航

- **窗口状态与关闭拦截：**

```ts
client.app.window.setState({ title: "Roadmap.board", status: "saving", dirty: true });
client.app.window.onBeforeClose(async () => {
  await flushPendingWrites(); // 返回 false 或抛出异常可阻止关闭
});
```

`dirty` 为 `true` 时宿主不会卸载标签页，新的 App 版本也会等到下次重载再生效。关闭标签或离开工作区前会先执行 `onBeforeClose()`，只有失败或超过 10 秒才弹窗询问。浏览器标签页关闭本身无法等待，草稿仍需自行持久化。

- **快捷键：** 调用 `client.context()` 后，App 未处理的 Ctrl/Cmd 组合键会转发给宿主（如命令面板）；普通输入与编辑快捷键（复制、粘贴、剪切、全选、撤销、重做）留在 App 内。调用 `event.preventDefault()` 可自行截留。
- **拖放：** 通过 `client.app.onDrop({ accept: ["file", "task"], over, leave, drop })` 接收从 Cohub 拖入的文件、任务或 App。坐标为 frame 内 CSS 像素；将拖入的 `ref` 视为不可信输入，经已授权 API 读取。
- **Composer chip：** 在输入框挂载一个纯文本上下文标签（label ≤ 120 字符，content ≤ 32 KB）：`client.app.composer.setChip({ key, label, content })` 与 `client.app.composer.clearChip(key)`。
- **宿主导航：** 在工作区内打开指定资源（`app`、`file`、`session`、`task`、`checkpoint`、`cronjob`）：

```ts
const { handled } = await client.navigation.open(
  { kind: "app", ref: "username/space/app" },
  { call: { method: "focus", input: {} } },
);
```

在 Broker 模式等宿主无法导航的场景下 `handled` 为 `false`，做好降级处理。

## 实时房间、WebRTC 与设备能力

### 实时房间

无需自建 WebSocket 服务，即可在同一个已发布 App 的多名访客间同步临时状态（完整房间生命周期、CLI/Node 席位与 RTC 助手配置见 [实时房间与音视频](/zh/docs/collaborate/rooms)）：

```ts
const room = await client.app.realtime.createRoom({ seatPerUser: true });
// 或凭房间码加入：
// const room = await client.app.realtime.joinRoom({ code });

room.subscribe("state.updated", ({ data }) => render(data));
await room.publish("state.updated", { value: 42 });
```

- `publish()` 按房间全局序号有序投递，并保留最近 1,000 条（上限 512 KB，随房间 1 分钟至 24 小时生命周期存在），断线重连后自动补发；高频无确认流量用 `room.send()`（不入历史）。
- 加入后可用 `room.history({ after })` 回读历史；漏掉的事件超出历史窗口时会触发 `room.onOutOfSync()`，此时自行全量重同步。
- `room.members` 提供 `participantId`、`presence`、`kind`（`user`、`agent`、`cli`）、`model`（`agent` 携带）及同人共享的 `userKey`。
- 用 `const { invite } = await room.invite()`（默认 10 分钟有效）邀请 Agent 或 CLI 加入，或由 App 管理者通过 `cohub rooms create --app <app>` 建房。CLI 席位无需长连接，每次调用自动续期，默认闲置 `--idle` 30 分钟后释放：

```bash
cohub rooms join <invite> --presence '{"name":"Guide"}'
cohub rooms events <room> --type 'chat.*' --wait 10m
cohub rooms publish <room> chat.message '{"text":"Hello"}'
```

Node 脚本可通过 `client.rooms` 使用同样的席位能力。

### 对等通道与音视频（WebRTC）

在浏览器中需要更低延迟、二进制数据或音视频轨道时，调用 `const rtc = await room.rtc()`：

| 特性 | `room.publish()` | `room.rtc()` |
| --- | --- | --- |
| 顺序 | 房间全局单序列 | 按发送者与通道独立排序 |
| 投递 | 连接期间可靠 | `reliable`（默认）或 `latest`（跳过旧包） |
| 负载 | JSON，≤ 16 KB | JSON 或二进制（`ArrayBuffer`），≤ 64 KB |
| 历史与回放 | 最近 1,000 条（≤ 512 KB） | 不存储、不回放 |
| 运行环境 | 浏览器、Node、CLI | 浏览器 |

```ts
const rtc = await room.rtc();
const cursor = rtc.channel("cursor", { delivery: "latest" });
cursor.send({ x, y });
cursor.onMessage(({ from, data }) => moveCursor(from, data));

const { mic, cam } = await rtc.publish({
  mic: audioTrack,
  cam: { track: videoTrack, simulcast: true },
});
rtc.onTracksChanged((tracks) => renderTracks(tracks));
await cam.replace(otherCameraTrack);
await mic.stop();
```

- 单名访客最多同时接收 16 条远端媒体轨道。可用 `rtc.select((candidate) => nearby.has(candidate.participantId))`（传 `null` 接收全部）按需挑选，通过 `rtc.candidates` 查看候选列表，并用 `remote.setQuality("low" | "medium" | "high")` 选择 simulcast 清晰度。
- 监听 `rtc.onStateChange()` 处理重连；捕获 `AppRtcError`，遇到 `RTC_UNSUPPORTED`（非浏览器或旧版 Gateway）或 `RTC_UNAVAILABLE`（无中继服务）时回退到房间事件。

### 摄像头、麦克风、屏幕、定位与触感

需要硬件设备的 App 先在 `<head>` 中声明，再在运行时申请：

```html
<meta name="cohub:devices" content="camera microphone screen location" />
```

```ts
const status = await client.app.devices.request(["camera", "microphone"]);
if (status !== "granted") return showNotice(status);
const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
```

- `camera`、`microphone`、`location` 会由 Cohub 先按 App 询问访客，首次同意（或从 Cohub 栏关闭）后会重新加载 App frame；`screen` 每次 `getDisplayMedia()` 均由浏览器询问，声明后即可直接使用。
- 返回 `unavailable` 表示未在 `<meta name="cohub:devices">` 声明，或当前形态/宿主不支持。Overlay 与 Background 形态永不授予设备权限。
- 运动传感器、游戏手柄与屏幕常亮无需声明（iOS 仍需在点击中调用 `DeviceMotionEvent.requestPermission()`；Background 形态不可用）。需要触感反馈时调用 `client.app.devices.haptics("confirm")`（可选 `"tick" | "confirm" | "reject" | "longPress"`）。

## 商业化

在 Space 开启商业化后，App 可售卖绑定运行时身份的一次性商品，包含 **feature benefit**（功能解锁门槛）与 **credit benefit**（Space 内消耗型积分）。

```ts
const { entitlements, credits } = await client.app.commerce.getEntitlements();

const unlocked = entitlements.some((e) => e.benefitKey === "pro" && e.enabled);
if (!unlocked) {
  await client.app.commerce.purchase({ productKey: "pro_unlock" });
}

// operationId 作为每次逻辑扣费的幂等键
const result = await client.app.commerce.consumeCredits({
  amount: 10,
  operationId: crypto.randomUUID(),
  reason: "导出高分辨率图片",
});
if (result.status === "insufficient") {
  await client.app.commerce.purchase({
    productKey: "credit_pack",
    returnUrl: "https://shop.example.com/cart#/done",
  });
}

// 结账返回后重新向服务端查询权威订单状态
const state = await client.app.commerce.getCheckoutState();
if (state.orderId) await client.app.commerce.getOrder(state.orderId);
```

核心规则：

- **手势触发与权威校验：** `purchase()` 会跳转到结账页，只能在访客点击购买时调用，切勿在初始化阶段调用。回跳不等于支付成功，必须重新查询 `getCheckoutState()`、`getOrder()` 或 `getEntitlements()`。
- **`returnUrl` 要求：** 必须是 HTTPS 绝对 URL，可指向本 App 在 Cohub 上的公开页路径（路径须完全一致，查询参数与 hash 可自定义），或指向其托管独立域名、已生效自定义域名上的任意路径。不传则返回公开页。回跳会附带 `cohub_checkout` 并保留 hash；跨域返回时 `getCheckoutState().orderId` 可能为 `null`。
- **商品价格不可变：** 调价须新建版本化 product key，重新绑定 benefit，并归档旧商品。
- **Space 积分与 Cohub Balance：** Space 积分用于计量该 Space 下 App 的操作；Cohub Balance（`cohubBalanceUsd`，整数美元、不可变）是独立的平台全局商品组件。
- **CLI 配置与示例：** 通过 `cohub -s <space> spaces commerce setup`、`benefits create`、`products create`、`bind` 完成配置（详见 [计费、Space 钱包与商业化](/zh/docs/account/billing-and-wallet)）。Action 结合积分扣费的完整闭环可参考 [示例 App 索引](https://github.com/netaart/cohub/blob/main/cohub-apps/README.md) 与 [whale-shrine](https://github.com/netaart/cohub/blob/main/cohub-apps/whale-shrine/README.md)。

## 边界与常见错误

- **`client.context()` 返回 `null`：** 页面不在已发布的 Cohub App 运行时中（例如本地 `file://`、`localhost` 或裸 CDN 文件地址）。先发布到 Space，再通过发布后的 URL 验证。
- **dev 环境 App 误调生产 API：** 浏览器不会注入 `ENV=dev`，必须在 `createCohubClient()` 中显式传入 `env: "dev" | "prod"`。
- **持有 `session.prompt.readonly` 但 `space.prompt()` 返回 403：** `accessMode` 默认为 `"full_access"`，只读权限必须显式传 `accessMode: "read_only"`。
- **prompt 或生成已启动，读取结果时报 403：** `session.prompt.fullaccess` 不包含 `session.view`，`generation.create` 不包含 `taskrun.view`，必须成对申请。
- **发布时配置 `generation.create` 或 `user.*` 被拒：** 这些 scope 仅支持访客授权，不能作为发布时的 `--app-scope`，须在运行时经用户手势调用 `client.auth.authorize()`。
- **Broker 模式弹窗被拦截：** 在点击回调里先调用 `client.auth.authorize()`，不要先 `await` 其他异步接口，以免耗尽浏览器的 user activation 预算。
- **操作了错误的 Space：** `ctx.invocation` 与 `ctx.shell` 仅作路由提示，不代表授权；务必把 `client.auth.authorize()` 返回的 `result.target.spaceId` 传给 `client.space(...)`。
- **重复扣费或重复执行 Surface 方法：** `consumeCredits()` 须为每次逻辑操作提供稳定的 `operationId`；`surface.handle()` 可能重复投递，handler 须保持幂等。
- **凭证或密钥泄露：** Action 的 `input` 会记录在 Task Run 中供 owner 与成员查看，随包发布的前端资源对访客完全可见，两者都不可存放 token 或密钥。
- **无法发布：** 发布前须确保 Space 已设置 slug、owner 已设置 username。

## 下一步

- [Apps](/zh/docs/create/apps) —— 发布文件、Board、目录与端口，管理版本、推广链接与自定义域名
- [实时房间与音视频](/zh/docs/collaborate/rooms) —— 房间生命周期、CLI/Node 席位、WebRTC 数据通道与音视频轨道
- [计费、Space 钱包与商业化](/zh/docs/account/billing-and-wallet) —— Space 商业化商品、权益、积分与 Space 钱包充值
- [模型与多模态生成](/zh/docs/create/media-and-models) —— 多模态生成模型、计费与 CLI 工作流
- [SDK](/zh/docs/developers/sdk) —— `@neta-art/cohub` 完整客户端模块、传输配置与实时流
- [CLI](/zh/docs/developers/cli) —— 发布、授权管理、房间与商业化配置命令参考
- [Files 与 Sandbox](/zh/docs/workspace/files-and-sandbox) —— 工作区文件、命令执行与云端 Sandbox 生命周期
