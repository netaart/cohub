---
title: BYOK
description: 用你自己的 API key 或订阅使用模型，还可以把订阅共享给别人。
seoDescription: 在 Cohub 使用自己的模型。在 Home Space 的 .cohub/models.json 里用自己的 baseUrl 和 API key 添加 Provider，或在设置 → BYOK 连接 ChatGPT（Codex）订阅并共享给其他用户。
---

BYOK（bring your own key）让你用自己付费的模型运行 Chat。有两种方式：

| | API key | 订阅 |
| --- | --- | --- |
| 在哪设置 | Home Space 的 `.cohub/models.json` | 设置 → BYOK |
| 凭证 | 你自己的 `baseUrl` 和 `apiKey` | 登录你的订阅账号 |
| 谁能用 | 只有你 | 你，以及你共享给的人 |

两种方式都不消耗 Cohub 额度，Cohub 余额为零时也能用。用量计入你自己的 key 或套餐。

## API key：Home Space 的 `models.json`

在 Home Space（slug 为 `home`）的 `.cohub/models.json` 里添加一个 Provider：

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

- Provider 名称自定，但 `cohub` 保留给 Cohub 自带的模型。
- `apiKey` 必填，按原样使用，不会读取环境变量。
- `api` 可选 `openai-completions`、`openai-responses`、`anthropic-messages`、`google-generative-ai`、`mistral-conversations`、`azure-openai-responses`、`openai-codex-responses` 或 `pi-messages`。
- 每个模型都需要 `id`。可选字段包括 `name`、`reasoning`、`input`、`contextWindow`、`maxTokens` 和 `cost`。

Home Space 保存后生效，之后这个 Provider 会出现在你所有 Space 的模型选择器里。在终端里确认：

```bash
cohub models ls
```

key 以明文写在文件里，请保持 Home Space 私有，不要共享这个文件。

## 订阅：设置 → BYOK

连接你已经付费的订阅。它的模型显示为 `<你的用户名>/<名称>`，比如 `alice/codex`。目前支持 ChatGPT（Codex）。

1. 如果还没有用户名，先在设置 → 常规设置里设置一个。
2. 打开设置 → BYOK，选择 Provider，填一个名称（小写字母、数字和短横线），点 **连接**。
3. 打开登录页，输入页面上显示的代码。如果你的账号不能用代码，选 **改用登录链接**。登录后浏览器会跳到一个打不开的 `localhost` 地址，把这个地址复制回 Cohub。

之后在任意 Chat 的模型选择器里选它的模型。登录凭证加密存放在服务器上，不会进入 Sandbox、文件或其他用户的视图。Cohub 会自动刷新它；失效时 Provider 会显示 **需要重新登录**。

订阅达到用量上限时，Provider 会暂停，直到设置里显示的重置时间。

### 共享给别人

在 Provider 上点 **共享**，输入对方的用户名。对方会在 **共享给你的** 里看到它，并以 `alice/codex` 选择它的模型。对方用的是你的套餐，但看不到你的登录凭证。共享时对方会收到通知，跟随设置 → 通知中的「提及」开关。

- 每个 Provider 显示最近 30 天每个人的用量。
- 移除某人即停止共享，对方的下一次请求就会失败，正在运行的 Chat 也一样。
- 共享给你的 Provider 可以随时移除。

### 用 CLI

```bash
cohub byok login                  # 以 "codex" 为名连接 ChatGPT（Codex）
cohub byok login --link           # 用登录链接代替代码
cohub byok                        # 列出你的和共享给你的
cohub byok share codex bob
cohub byok unshare codex bob
cohub byok leave alice/codex      # 移除共享给你的
cohub byok rm codex
```

用 BYOK 模型运行 prompt（`cohub models ls` 可查看模型 ID）：

```bash
cohub spaces prompt -p alice/codex -m <model> "总结 README.md"
```
