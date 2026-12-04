---
title: BYOK
description: 通过 Home Space 中的自有 API key 或在设置 → BYOK 连接 ChatGPT（Codex）订阅运行对话，并可将订阅安全共享给其他用户。
seoDescription: 在 Cohub 中使用自带模型运行对话而不消耗 Cohub 额度：在 Home Space 的 .cohub/models.json 中配置自定义 API key，或在设置 → BYOK 连接 ChatGPT（Codex）订阅并安全共享给其他用户。
---

本页说明如何使用你自己的 API key 或已有模型订阅运行 Cohub 对话与 CLI prompt 而不消耗 Cohub 额度，如何将已连接的订阅安全共享给他人，以及如何排查刷新失效、用量上限与常见配置错误。

## 选择接入方式

BYOK（Bring Your Own Key）支持两种接入方式：

| | API key | 订阅 |
| --- | --- | --- |
| **配置位置** | Home Space 的 `.cohub/models.json` | **设置 → BYOK**（`/settings/byok`）或 `cohub byok login` |
| **凭证形式** | 自行填写的 `baseUrl` 与明文 `apiKey` | 登录订阅账号，凭证加密存放在服务端 |
| **使用范围** | 仅你自己 | 你，以及你共享给的其他用户 |
| **支持范围** | 符合 8 种受支持 API 适配器的任意端点 | ChatGPT（Codex）（`openai-codex`） |

两种方式都不消耗 Cohub 额度，即使 Cohub 余额为零也可以继续运行对话，用量直接计入你自己的 key 或订阅套餐。多模态生成（generation）与决策（decision）调用仍走平台凭证。

## API key：Home Space 的 `.cohub/models.json`

在你的 Home Space（slug 为 `home`）中编辑 `.cohub/models.json`，添加一个自定义 Provider：

```json
{
  "providers": {
    "my-provider": {
      "api": "openai-completions",
      "baseUrl": "https://models.example.com/v1",
      "apiKey": "sk-...",
      "models": [{ "id": "my-model", "contextWindow": 128000 }]
    }
  }
}
```

配置规则：

- **Provider 名称：** 可自定义，但 `cohub` 保留给 Cohub 平台自带模型。写在 `cohub` 下的条目只能调整平台现有模型 ID 的白名单参数（如 `contextWindow`、`maxTokens`），连接字段（`baseUrl`、`apiKey`）与平台目录中不存在的模型 ID 会被忽略，且 `contextWindow` 覆盖值不会超过平台上限。若订阅 Provider 与 `models.json` 中的 Provider 重名，订阅 Provider 优先。
- **`apiKey`：** 必填且非空，**按原样字面发送**，不会读取环境变量。如果目标端点无需鉴权或仅靠自定义请求头鉴权，也必须填写一个明确的非敏感占位字符串。
- **`api`：** 仅支持以下 8 种适配器：`anthropic-messages`、`azure-openai-responses`、`google-generative-ai`、`mistral-conversations`、`openai-codex-responses`、`openai-completions`、`openai-responses`、`pi-messages`。依赖云环境隐式凭证的适配器（如 Bedrock、Vertex）仅平台侧可用。
- **模型字段：** 每个模型必须包含 `id`。可选字段包括 `name`、`reasoning`、`input`（`["text"]` 或 `["text", "image"]`）、`contextWindow`、`maxTokens`、`cost`、`defaultThinkingLevel`、`thinkingLevelMap`、`headers`、`hidden` 与 `imageUrlInput`。

修改 `.cohub/models.json` 后，需要在 Home Space **创建一个 Save** 发布配置，之后该 Provider 才会出现在你所有 Space 的模型选择器中。在终端确认：

```bash
cohub models ls
```

`apiKey` 以明文保存在 `.cohub/models.json` 中，请务必保持 Home Space 私有，不要共享该文件。

## 订阅：设置 → BYOK

连接你已经付费的模型订阅。它的模型在目录中显示为 `<你的用户名>/<名称>`，例如 `alice/codex`。目前支持 **ChatGPT（Codex）**（`openai-codex`，默认名称 `codex`）。

### 在网页端连接

1. 若尚未设置用户名，先在 **设置 → 常规设置** 中设定用户名（Provider 名称依赖你的用户名）。
2. 打开 **设置 → BYOK**，选择 Provider 并填写名称（1–32 字符，仅限小写字母、数字和短横线，且以字母或数字开头），点击 **连接**。
3. 点击 **打开登录页** 并输入页面显示的验证码。如果你的账号不支持验证码登录，选择 **改用登录链接**，在浏览器完成登录后，将跳转到的打不开的 `localhost` 地址从地址栏复制并粘贴回 Cohub。

连接成功后，即可在任意对话的模型选择器中选择它的模型。

### 凭证保管、自动刷新与用量上限

- **加密保管：** OAuth 登录凭证使用 AES-256-GCM 加密存放在服务端，不会进入 Sandbox、工作区文件或其他用户的视图。
- **自动刷新：** Cohub 会在后台自动刷新有效令牌（每小时检查距过期不足 96 小时的令牌；请求时若距过期不足 5 分钟也会触发刷新）。若令牌被吊销或无法刷新，状态会变为 **需要重新登录**，系统会通知你以及被共享的用户。使用相同名称与同一 Provider 类型重新登录即可替换凭证并清除错误和冷却状态。
- **用量上限：** 当订阅触发套餐用量上限时，状态显示 **已达用量上限 · `<时间>` 恢复**。在重置时间之前所有请求会立即失败，所有者与被共享用户都会收到通知。
- **额度窗口：** 每个提供方都会向所有者和被共享用户显示订阅的各个额度窗口（例如 5 小时、7 天）的已用百分比与重置时间。打开 BYOK 设置时从提供方读取，最多每 5 分钟一次；`cohub byok show <provider>` 也会输出。

### 共享订阅给其他人

1. 在 **设置 → BYOK** 中找到已连接的 Provider，点击 **共享** 并输入对方用户名（不能共享给自己）。
2. 对方会在 **共享给你的** 列表中看到它，并以 `<所有者用户名>/<名称>`（例如 `alice/codex`）选用模型。
3. 被共享用户只能看到套餐类型，看不到你的账号邮箱或登录凭证。共享时会给对方发送通知，受对方 **设置 → 通知** 中的 **提及** 开关控制。

管理与用量统计规则：

- **最近 30 天用量：** 每个自有 Provider 都会按人汇总最近 30 天的请求数与总 token 数（包含你本人）。统计覆盖 Agent Session 对话回合（含压缩），不包含无 Session 的原始补全接口（但后者同样受共享权限与冷却期限制并计入你的订阅套餐）。
- **即时停用：** 移除某人即立刻生效——对方的下一次 LLM 请求会直接失败，正在进行的对话也不例外。
- **退出或移除：** 被共享用户可随时在 **共享给你的** 中移除该 Provider；所有者移除 Provider 会同时删除服务端存储的登录凭证并撤销全部共享。

## 使用 CLI 管理与运行

在终端连接、查看与共享订阅 Provider：

```bash
cohub byok login                  # 以默认名称 "codex" 连接 ChatGPT（Codex）
cohub byok login --name work      # 以自定义名称连接
cohub byok login --link           # 使用登录链接流程（需交互式终端）
cohub byok list                   # 列出自有与共享给你的 Provider（直接运行 `cohub byok` 同样生效）
cohub byok show codex             # 查看模型列表、共享对象与最近 30 天用量
cohub byok share codex bob
cohub byok unshare codex bob
cohub byok leave alice/codex      # 移除他人共享给你的 Provider
cohub byok rm codex               # 断开连接、删除已存凭证并停止全部共享
```

查看可用模型 ID 并用 `cohub prompt` 指定 BYOK 模型运行：

```bash
cohub models ls
cohub prompt -p alice/codex -m <model> "总结 README.md"
```

BYOK 管理接口仅接受用户登录凭证，不接受 Agent 执行令牌。

## 边界与常见错误

| 现象或错误 | 原因与处理方式 |
| --- | --- |
| 修改 `.cohub/models.json` 后模型选择器里看不到 | 必须在 Home Space（`home`）创建一次 **Save** 才会发布配置；若 Save 报 JSON 语法错误或符号链接警告，修复后重新 Save。 |
| `apiKey` 填环境变量名后鉴权失败 | 用户配置中的 `apiKey` 按原样字面发送，不会解析环境变量，请填写实际 key。 |
| 自定义 Provider 报不支持的适配器 | 用户 `models.json` 仅支持上述 8 种基于 API key 的适配器；Bedrock、Vertex 仅平台侧可用。 |
| 无法连接订阅，或已连接的 Provider 从目录中消失 | 需先在 **设置 → 常规设置** 设置用户名。更改用户名会导致旧的 `<旧用户名>/<名称>` 模型引用失效，并隐藏旧用户名下记录的 30 天历史用量；清空用户名会暂时隐藏所有自有订阅 Provider。 |
| 账号无法使用验证码登录 | 改用 **改用登录链接**（或在交互式终端执行 `cohub byok login --link`），粘贴跳转后的 `localhost` 地址完成绑定。 |
| Provider 显示 **需要重新登录** | 刷新令牌已被吊销或刷新失败；在 **设置 → BYOK** 重新登录或运行 `cohub byok login --name <name>`。 |
| 请求直接报错达到用量上限（`reached its usage limit`） | 等待 **设置 → BYOK** 或 `cohub byok list` 显示的重置时间；Agent 不会自动重试用量上限错误。 |
| 共享给你的模型在对话中途失败（`is no longer shared with you` / `needs its owner to sign in again`） | 所有者已撤销共享、移除了 Provider，或需要重新登录。 |
| 在 Agent 自动执行中运行 `cohub byok` 失败 | BYOK 管理接口仅允许用户身份调用，不支持 Agent 执行令牌；请在用户登录的终端或 **设置 → BYOK** 中操作。 |

## 下一步

- [Chats](/zh/docs/workspace/chats) —— 在对话中切换模型并运行回合
- [Saves](/zh/docs/workspace/saves) —— 通过在 Home Space 创建 Save 发布用户配置
- [Spaces](/zh/docs/workspace/spaces) —— 了解 Home Space 与 Space 级配置
- [CLI](/zh/docs/developers/cli) —— `cohub prompt`、`cohub models` 与 `cohub byok` 完整参考
