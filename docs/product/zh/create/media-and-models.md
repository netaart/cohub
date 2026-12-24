---
title: 模型与多模态生成
description: 查看 LLM 与多模态模型目录及价格，用 cohub generate 生成图片、视频、音频和 3D 资产，调用 cohub decision 做结构化判断、cohub completion 执行原始补全，以及配置回复朗读与语音输入。
seoDescription: 查阅 Cohub 的 LLM 与多模态模型目录及计费单价，使用 cohub generate 生成图片、视频、音频和 3D 资产，调用 cohub decision 做结构化概率判断、cohub completion 执行原始补全，以及配置对话回复朗读与语音输入。
---

这页说明如何查看当前账号可用的 LLM 与多模态模型及其价格与优惠，使用 `cohub generate` 生成图片、视频、音频和 3D 资产，使用 `cohub decision` 对文本、JSON 或图片做带校准概率的结构化判断，使用 `cohub completion` 执行无状态原始文本补全，以及在对话中启用回复朗读和语音输入。

## 查看模型目录与计费单价

使用 `cohub models ls`（别名 `list`）查看可用模型和单价，使用 `cohub models show <model>` 查看单个多模态模型的完整输入、角色、参数和示例。未登录也能使用，此时看到的是平台公开目录，不含 BYOK 供应商、个人覆盖配置和个人优惠。

```bash
# 查看可见的 LLM 模型（包含平台模型与已绑定的 BYOK 供应商）
cohub models ls

# 按指定 Space 加载其 Mod 注入的 LLM 模型层
cohub -s <space-id> models ls

# 查看多模态生成模型，或按类别筛选
cohub models ls --model-type multimodal
cohub models ls --model-type multimodal --category video

# 查看 cohub decision 可用的决策模型
cohub models ls --model-type decision

# 查看单个多模态模型的输入定义、参数与示例
cohub models show seedance-2-0-fast
cohub models show seedance-2-0-fast --json
```

### 目录列与计费单位

- **LLM 模型（默认 `--model-type llm`）：** 按供应商分组（平台 `cohub` 以及你绑定的 [BYOK](/zh/docs/account/byok) 供应商），列包含 `ID`、`Provider`、`Context`（如 `1.0M (platform)`）、`Cost` 以及存在优惠时显示的 `Offer`。费用按每百万 Token 展示（例如 `$2 /M input · $10 /M output · $0.10 /M cache read · $2.50 /M cache write`），为零或未声明的项会自动省略。
- **多模态模型（`--model-type multimodal`）：** 按声明类别排序（`image`、`video`、`audio`、`3d` 或 `other`），列包含 `Model`、`Category`、`Title`、`Price`、`Offer`（存在时显示）和 `Description`。价格按模型声明的计费单位展示：`/ image`、`/ second`、`/ request` 或 `/ 1M tokens`（单个价格或 `min–max` 区间，可附带 `480p–720p` 等说明）。
- **决策模型（`--model-type decision`）：** 列出 `cohub decision -m` 可用的模型，来自 `.cohub/decisions.json`。列包含 `Model`、`Provider`、`Name`（默认模型标注 `(default)`）、`Input`、`Max images` 以及存在优惠时显示的 `Offer`。决策按上游回报的费用计费，因此没有价格列。
- **优惠与配额：** 个人订阅折扣与活动优惠会显示在 `Offer` 列（如 `-50% until 2026-12-04 00:00 UTC` 或 `free`）。折扣不叠加，取最低倍率生效。若某多模态模型受配额规则覆盖（例如每日视频秒数），`cohub models show <model>` 会展示对应配额令牌与计数参数，也可通过 `GET /api/billing/quotas` 查询当前配额余额。
- **隐藏模型：** 标记为 `hidden: true` 的 LLM 或多模态模型默认不会出现在 `cohub models ls` 中（与网页端模型选择器保持一致），没有可见模型的 LLM 供应商也会被省略。`cohub models ls` 不提供显示隐藏模型的参数；如果你已知模型 ID，仍可用 `cohub models show <model>` 查看多模态模型声明（受当前生成策略约束），或在调用时通过 `-m <model>` 直接指定。

加上 `--json` 可输出原始 `pricing`、`offer`、`quota` 与 `model.cost` 结构。编程访问可调用 `GET /api/models`（多模态加 `?modelType=multimodal`，决策模型加 `?modelType=decision`），或在 `@neta-art/cohub` 中使用 `client.models.list()`、`client.models.listMultimodal()`、`client.models.listDecision()` 和 `client.models.status()`。模型列表无需 token：不带 token 时返回平台公开目录，且不含隐藏模型；token 无效或过期仍返回 401，`spaceId` 指向非公开 Space 时同样返回 401。`client.models.status()` 需要登录。

## 多模态生成（`cohub generate`）

`cohub generate` 提交异步任务式多模态生成请求（`POST /api/generations`，要求在目标 Space 拥有 `generation.create` 权限）。目标 Space 按 `-s <space>`、`COHUB_SPACE_ID`、当前目录 Local Runtime 绑定的顺序解析，均未指定时回退到你的 Home Space。

### 提示词、带角色文本与媒体输入

调用不熟悉的模型前，先运行 `cohub models show <model>` 确认支持的输入块、角色与参数。

| 参数 | 说明 |
| --- | --- |
| `[prompt]` | 位置参数提示词；当传入 `--text` 或任意媒体输入时可省略 |
| `-m, --model <model>` | 必填，来自 `cohub models ls --model-type multimodal` 的模型 ID |
| `--text <role=text>` | 带 `meta.role` 角色的文本输入；可重复传入，按**第一个 `=`** 切分，等号后的正文原样发送 |
| `--image <path-or-url>` | 图片文件路径或 HTTP(S) URL；可重复；可加 `first_frame=`、`last_frame=`、`reference_image=` 前缀 |
| `--video <path-or-url>` | 视频文件路径或 HTTP(S) URL；可重复；可加 `reference_video=` 前缀 |
| `--audio <path-or-url>` | 音频文件路径或 HTTP(S) URL；可重复；可加 `reference_audio=` 前缀 |
| `--3d <path-or-url>` | 3D 资产文件路径或 URL（`GLB`、`glTF`、`OBJ`、`FBX`、`STL`）；可重复；可加 `motion=` 前缀 |
| `--param <key=value>` | 生成参数；可重复；自动解析 `true`/`false`、数字、JSON 对象/数组或字符串 |
| `--parameters <json>` | 完整参数 JSON 对象（同名键会被 `--param` 覆盖） |
| `--meta <json>` | 模型专用的 `meta` JSON 对象 |
| `-o, --output <path>` | 将生成结果保存到本地文件或目录 |
| `--inline` | 将本地输入文件以 base64 内联提交，不上传到未列出公开链接 |
| `--async` | 提交任务后立即返回 `taskRunId`，不阻塞等待 |
| `--timeout-ms <ms>` | 同步等待模式下的最大超时毫秒数 |
| `--json` | 输出 JSON（含 `taskRunId`、`output`、`requestId`、`cost`、`billing`、`outputMedia`、`savedPaths`） |

```bash
# 生成图片并直接保存到工作区目录
cohub -s <space-id> generate "日出时平静的湖面" \
  -m gpt-image-2 \
  --param size=1024x1024 \
  --param quality=high \
  -o ./assets/lake.png

# 指定首尾帧生成过渡视频
cohub -s <space-id> generate "镜头平稳推进庭院" \
  -m seedance-2-0-fast \
  --image first_frame=https://example.com/first.png \
  --image last_frame=https://example.com/last.png \
  --param duration=5

# 使用带角色的文本输入（例如曲风 + 歌词）
cohub -s <space-id> generate -m song2 \
  --text "prompt=upbeat synthwave" \
  --text "lyrics=[Verse] Neon lights on wet glass" \
  --param seed=42

# 复用 3 天内绑骨任务产出的 3D URL 继续做动画
cohub -s <space-id> generate -m meshy \
  --param operation=animation \
  --3d <rigging-output-url> \
  --param action_id=92
```

### 本地输入上传、结果落盘与异步追踪

- **本地输入处理：** 默认情况下，本地 `--image`、`--video`、`--audio` 和 `--3d` 文件会先上传到一个未公开列出的 URL，任务中只记录 URL 引用而不塞入大段 base64。需要避免上传时加 `--inline`（注意：部分模型强制要求公网 URL，会拒绝 base64 输入）。如果 `<role>=<value>` 整体本身就是磁盘上存在的文件路径，CLI 会按文件路径而非角色前缀处理。
- **保存到 Space 文件（`-o, --output`）：** 在 Cohub Sandbox 或 Local Runtime 内执行时，指定 `-o` 可把生成产物直接写入工作区。单产物写入指定文件路径（若该路径是已存在目录则放入目录内）；多产物在目标是目录或无扩展名时直接写入该目录，若目标带文件扩展名则会在同级创建 `<stem>-outputs/` 目录保存。
- **同步等待与 `--async`：** 默认模式会打印 `taskRunId` 并轮询直到任务完成（SDK 的 `client.generations.wait()` 默认每 1.5 秒轮询一次、总超时 30 分钟，模型自身的 `max_wait` 更长时随之延长，可用 `--timeout-ms` 覆盖）。加 `--async` 会在入队后立刻返回 `taskRunId`（以及预占金额，如有），后续可随时查询进度与产物：

```bash
cohub tasks get <taskRunId> --json
```

- **计费与预占（reserve hold）：** 多模态生成与 LLM 对话共用平台余额（满足条件时优先使用 Space 钱包，个人权益免费场景不走 Space 钱包）。视频生成入队前要求可用余额不少于 **$1.01**，其余付费生成要求余额大于 0。对平台配置了预占规则的高成本模型，提交时会在 Redis 中冻结一笔临时预占额度（5 分钟自动过期），防止并发提交超额；任务完成后按上游实际费用（叠加折扣与配额抵扣）结算一次并释放预占，失败或取消时同步释放预占并退还配额。

## 结构化决策（`cohub decision`）

`cohub decision`（等价子命令 `cohub spaces decision`）用于对文本、JSON 对象或图片提出结构化问题，并返回带校准概率的答案（`POST /api/spaces/:id/decisions`，要求 `session.prompt.readonly` 权限，未指定 Space 时回退到 Home Space）。

### 问题格式

单次请求最多包含 **200** 个命名问题，支持三种类型：

| 类型 | 必填字段 | 返回结果 |
| --- | --- | --- |
| `noul` | `instructions` | 是/否概率（`noul`）与 `confidence` |
| `choice` | `instructions`、`criteria`（至少 2 个选项键到说明的映射对象） | 选中的 `choice` 键名与 `confidence` |
| `score` | `instructions`、`criteria`（至少 2 个评分档位标签的数组） | 数值 `score`、各档概率分布、`legend` 与 `confidence` |

### 命令用法与 `state` 约束

```bash
# 内联 JSON 提问是非题
cohub decision "订单 #4812 被重复扣款两次" \
  -q '{"refund":{"type":"noul","instructions":"用户是否在反馈重复扣款？"}}'

# 从标准输入读取待判断文本，从文件加载问题定义
cat ticket.txt | cohub decision -q questions.json --json

# 同时附加本地图片或远程图片 URL
cohub decision "小票金额是否与申诉一致？" \
  --image ./receipt.png \
  -q questions.json

# 使用完整请求 JSON 文件（包含 state、questions、model、provider）
cohub decision --input request.json
```

支持选项：`-q, --questions <json|path>`、`--input <path>`、`--image <path-or-url>`（可重复）、`-m, --model <model>`、`-p, --provider <provider>` 和 `--json`。不传 `-m` 时使用 `cohub models ls --model-type decision` 中标注的默认模型。

- **`state` 输入形态：** 可为纯文本字符串、JSON 对象，或由字符串与图片项（`{ "type": "image_url", "image_url": { "url": "..." } }`）组成的数组。通过 `--image` 传入的本地图片会在请求前自动上传。
- **JSON 对象约束：** `--input` 中的 `state` 为 JSON 对象时，**不能**再与命令行位置文本或 `--image` 混用；需要混合图文时，请改用 `--input` 内的文本/图片数组。
- **结果与计费：** 默认表格展示 `QUESTION`、`TYPE`、`ANSWER`、`CONFIDENCE`，并在 stderr 打印 `provider/model` 与 `cost`。`--json` 及 SDK 的 `client.space(spaceId).decision(input)` 返回 `{ decisionId, provider, model, answers, usage }`。决策调用按上游回报的 `usage.cost` 计费（记账类型 `generation.decision`），失败或中止的调用不扣费。

## 原始 LLM 补全（`cohub completion`）

`cohub completion`（等价子命令 `cohub spaces completion`）用于发起单次无状态的原始 LLM 补全（`POST /api/spaces/:id/completions`，要求 `session.prompt.readonly` 权限，未指定 Space 时回退到 Home Space）。与 [Chats](/zh/docs/workspace/chats) 不同，它不创建对话会话、不保存多轮历史，也不挂载 Sandbox 工具。

```bash
# 引用 Space 内的系统提示词文件并流式输出
cohub completion "总结本次发布的主要变更" \
  --system-prompt prompts/reviewer.md \
  --stream

# 通过标准输入传正文，并指定模型、温度、最大输出与思考等级
cat draft.md | cohub completion \
  -m claude-haiku-5-5 \
  --temperature 0.2 \
  --max-tokens 1024 \
  --thinking-level low \
  --json
```

已验证的 CLI 选项：

- `[content...]`：用户消息正文，支持参数传入或通过 `stdin` 管道输入。
- `-m, --model <model>` 与 `-p, --provider <provider>`：指定模型与供应商（省略时按目录默认顺序选择）。
- `--system-prompt <path>`：目标 Space 内的相对路径文本文件，作为系统提示词加载。允许的扩展名为 `.md`、`.markdown`、`.txt`、`.prompt`（上限 **500,000 字符**）。
- `--stream`：通过 SSE 流式输出（正文 `delta` 写入 stdout，思考过程 `thinking_delta` 写入 stderr）。
- `--temperature <n>`：采样温度（有限数值）。
- `--max-tokens <n>`：最大输出 Token 数（正数）。
- `--thinking-level <level>`：思考等级，CLI 支持 `off`、`minimal`、`low`、`medium`、`high`、`xhigh`（HTTP API 同时接受 `max`）。
- `--json`：输出完整 JSON 响应（含消息内容块与 Token 用量）。

SDK 中可调用 `client.space(spaceId).completion(input)` 与 `client.space(spaceId).streamCompletion(input)`。

## 语音朗读与语音输入

Cohub 支持将对话中已完成的回复朗读为音频（TTS），以及在输入框中进行实时语音输入（STT）。

### 对话回复朗读（TTS）

在 `.cohub/speech.json` 中配置 `tts` 字段，指定来自 `cohub models ls --model-type multimodal --category audio` 的语音模型及对应 `meta`、`parameters`（如需声音克隆，可在 `references` 中填入 HTTPS 音频链接）：

```json
{
  "tts": {
    "model": "qwen-audio-3.1-tts-flash",
    "meta": { "voice_prompt": "A calm, clear narrator with a warm tone" },
    "parameters": { "instructions": "Speak at a relaxed pace." }
  }
}
```

音色配置的生效优先级如下——命中第一个定义了 `tts` 的层级后整块生效，各层级不会合并：

1. **Space 级：** 当前 Space 下的 `.cohub/speech.json`（写入即生效）。
2. **用户级：** Home Space 下的 `.cohub/speech.json`（保存并发布后生效）。
3. **平台级：** 平台配置 Space 下的 `.cohub/speech.json`。

配置好音色后，可通过以下方式使用：

- **网页端：** 已完成的 Agent 回复下方会出现扬声器按钮（**朗读**），首段生成完成后即可开始连续播放，支持暂停、继续和失败重试；同一时刻只播放一条回复。
- **CLI：** 运行 `cohub spaces sessions turns speak <sessionId> <turnId>` 触发语音渲染、等待完成（最多 5 分钟）并输出各分段音频 URL；加 `--no-wait` 立即返回，加 `--json` 输出原始 `TurnSpeech` 对象。
- **SDK 与 API：** 调用 `client.space(spaceId).session(sessionId).turn(turnId).speak()`（`POST /api/sessions/:sessionId/turns/:turnId/speech`，需 `session.view` 与 `generation.create` 权限）。

音频按「单条回复 + 音色配置哈希」只渲染一次，结果保存在该轮次的 `turn.meta.speech[voice]` 上，使用同一音色的成员共享音频。渲染前会自动剔除代码块、链接、URL 和 Markdown 标记；超过 **6,000 字符** 的正文会在句末截断，并拆分为多个片段（首段较短以尽快起播，后续片段每段约 480 字符）。接口具备幂等性，按常规多模态生成计费。

### 语音输入与音频转写

- **输入框语音输入：** 网页端对话输入框提供 **开始语音输入** / **停止语音输入** 按钮，将识别结果实时填入输入框（SDK 中对应 `client.voice.createInputClient(...)`）。
- **离线音频转写：** 若需要将已有 HTTP(S) 音频链接转成带时间戳的文字，可在 `cohub models ls --model-type multimodal --category audio` 中查看语音识别模型并用 `cohub generate` 调用。

## 边界与常见报错

- **`cohub models ls` 不列出隐藏模型：** 标记为 `hidden: true` 的模型不会出现在列表结果中，也没有 `--all` 开关；已知模型 ID 时可用 `cohub models show <model>` 查看或直接 `-m <model>` 调用。
- **混用首尾帧与参考角色会直接报错：** 同一次 `cohub generate` 中同时使用 `first_frame=`/`last_frame=` 与 `reference_image=`/`reference_video=`/`reference_audio=` 会在上传前被 CLI 拒绝。
- **本地输入隐私与上游 URL 限制：** `cohub generate` 默认将本地媒体和 3D 文件上传到未公开列出的 URL，传 `--inline` 可改为 base64 内联；但部分模型（如 `meshy` 与部分视频模型）只接受公网 URL，不支持 base64。
- **3D 串联操作有 3 天有效期：** `animation`、`text-to-3d-refine` 等后续操作必须传入你本人在过去 **3 天**内完成的生成结果 URL，传入本地文件会因缺少上游任务 ID 而报错。
- **余额不足或预占不足（HTTP 402）：** 视频生成要求可用余额不低于 `$1.01`；配置了预占的模型要求未冻结余额足以覆盖预占额度（单次预占 5 分钟后过期）。
- **结构化决策限制与报错：** 问题数超过 200、`choice`/`score` 少于 2 项标准、或在 `--input` 为 JSON 对象 `state` 时混用命令行文本/`--image` 均会校验失败。`.cohub/decisions.json` 无可用模型时返回 `503 decisions_unavailable`。支持图片的决策模型会按 `maxImages`（默认 200）校验张数；其中 Jev 仅接受 PNG/JPEG，最长边不超过 1568 px，缩放后单边不得小于 256 px 且总像素不少于 78,400。
- **原始补全 `--system-prompt` 报错：** 扩展名不合法返回 `400 system_prompt_invalid`；二进制或过大无法内联返回 `400 system_prompt_unsupported`；文件不存在返回 `404 system_prompt_not_found`；超过 500,000 字符返回 `413 system_prompt_too_large`；Space 仍在初始化返回 `503 system_prompt_preparing`。
- **朗读报错与退出码：** 非已完成的 Agent 回复或剔除 Markdown/代码/URL 后无可读内容时返回 `409 turn_not_speakable`；未配置音色返回 `404 speech_unavailable`（网页端隐藏 **朗读** 按钮）；Space 准备中返回 `503 speech_config_preparing`。只要有任意片段处于 `pending` 或 `failed`，`cohub spaces sessions turns speak` 都会返回退出码 `1`。

## 下一步

- [Chats](/zh/docs/workspace/chats) — 在 Space 中开展带 Sandbox 工具与语音交互的多轮对话
- [画板](/zh/docs/create/boards) — 将生成的图片、视频、音频和 3D 模型放进协作画板
- [BYOK](/zh/docs/account/byok) — 绑定自有 LLM 供应商订阅，使其出现在 `cohub models ls` 中
- [CLI](/zh/docs/developers/cli) — 完整 `cohub` 命令行安装、目标 Space 规则与通用参数
- [SDK](/zh/docs/developers/sdk) — 在 `@neta-art/cohub` 中编程调用 `models`、`generations`、`decision`、`completion`、朗读与 `voice` 接口
