---
title: CLI
description: 安装 Cohub CLI，登录，选定目标 Space，在终端完成 Space 里的工作。
seoDescription: 安装 @neta-art/cohub-cli 并登录后，按 -s 或 COHUB_SPACE_ID 选定目标 Space，在终端运行 prompt、文件、App、Board、屏幕与模型生成命令，包含全部命令组与常见报错。
---

这页解决一件事：不打开网页，在终端把 Cohub 里的活干完——让 Chat 做事、往 Space 里传文件、发布 App、读 Board、生成媒体。下面依次是安装、登录、CLI 如何确定目标 Space、每个顶层命令组，以及最容易遇到的报错。完整示例见[在终端里驱动 Space 里的 AI Agent](/zh/guides/ai-agent-cli)。

包名：`@neta-art/cohub-cli`（需要 Node.js 22.21+（22.x）或 24+；在 24.x 上使用 HTTP(S) 代理需要 24.5+）。

## 安装

```bash
npm install -g @neta-art/cohub-cli
cohub --help
```

给本机 Agent（Antigravity、Claude Code、Codex、Cursor 等）装 Cohub Skills：

```bash
npx skills add netaart/cohub
```

## 登录

```bash
cohub auth login
cohub auth whoami
```

`cohub auth login` 走 Logto 设备授权：打开输出的页面、输入验证码，会话保存在 `~/.config/cohub`。访问令牌由 CLI 自动刷新；`cohub auth token` 打印当前有效令牌，`cohub auth refresh` 强制刷新，`cohub auth logout` 清除本地会话。

在 Sandbox、CI 或其他临时环境里，用 `COHUB_EXECUTION_TOKEN` 代替本地会话。设置后 CLI 不会回退到本地登录。

### 自动更新

CLI 会在后台检查新版本并用 npm 安装，当前命令不会被阻塞，新版本从下一次调用生效。CI 里不希望被全局安装打断时，设置 `COHUB_CLI_AUTO_UPDATE=0`。

## 环境与服务地址

默认连接 production。`ENV=dev` 切到开发环境：

```bash
ENV=dev cohub auth login
ENV=dev cohub spaces ls
```

[自部署](/zh/docs/developers/self-hosting)或经代理访问时指定 API 地址：

```bash
cohub --base-url https://api.example.com spaces ls
COHUB_BASE_URL=https://api.example.com cohub spaces ls
```

`--base-url` 优先于 `COHUB_BASE_URL`；两者都没有时使用当前环境的默认 API 地址。其他服务地址单独配置：

| 变量 | 地址 |
| --- | --- |
| `COHUB_BASE_URL` | API base URL |
| `COHUB_WS_URL` | 实时连接的 gateway 地址，支持 `http(s)` 和 `ws(s)` |
| `COHUB_WEB_URL` | CLI 输出链接使用的 Web base URL |

改 API 地址不会改 gateway 或鉴权服务。自部署鉴权需要设置 `COHUB_AUTH_ISSUER` 和 `COHUB_AUTH_CLIENT_ID`；服务端有额外要求时再设置 `COHUB_AUTH_RESOURCE`、`COHUB_AUTH_SCOPE`。登录会话、Home Space 缓存和 Runtime 目录绑定都按 API 地址隔离，所以每台自定义服务器要单独登录，或者直接用执行令牌。

CLI 还会读这些环境变量：`COHUB_SPACE_ID`（默认目标 Space）、`COHUB_NO_DIRECT=1`（即使本机正在服务该 Space，也把文件和屏幕请求走 API），以及 API 调用与上传使用的 `HTTPS_PROXY` / `HTTP_PROXY` / `NO_PROXY`。

## 全局 flags

| Flag | 作用 |
| --- | --- |
| `-s, --space <space>` | 指定 space-scoped 命令的目标 Space |
| `--base-url <url>` | 覆盖 API base URL |
| `--json` | 支持时输出机器可读结果 |
| `-v, --version` | 打印 CLI 版本 |
| `-h, --help` | 命令帮助 |

## 命令作用在哪个 Space

多数命令需要 Space，CLI 按下面的顺序确定：

1. `-s, --space <space>`
2. `COHUB_SPACE_ID`
3. `cohub runtime up` 为当前目录（或最近一级已绑定的上级目录）记住的 Space
4. 只有开启新工作的命令——`prompt`、`completion`、`decision`、`generate`、`apps`、`public`——才回退到你的 Home Space

其余 Space 命令读取或修改 Space 里已有的内容，没有目标时直接报错，不会替你挑一个。`<space>` 可以是 Space ID、自己 Space 的 slug（比如 `home`），或 `username/slug`。

```bash
cohub -s <spaceId> spaces get
cohub -s home spaces files ls
COHUB_SPACE_ID=<spaceId> cohub spaces get
```

`cohub run` 是例外：它从不回退到 Home，没有 `-s` 或 `COHUB_SPACE_ID` 时只用当前目录的 Runtime 绑定。

## 术语

| UI | CLI |
| --- | --- |
| Chat | Session |
| Save | Checkpoint |
| Tasks | Task runs |
| Scheduled prompt | `cohub prompt --cron` / `cohub cron-jobs` |

## 命令组

`cohub --help` 里列出的全部顶层命令：

| 命令组 | 用途 |
| --- | --- |
| `cohub auth` | 登录、打印令牌、刷新、退出 |
| `cohub profile` | 查看公开资料、更新自己的资料、上传头像 |
| `cohub me` | 跨所有 Space 的会话、账单、钱包流水与用量 |
| `cohub spaces` | Space 本身、文件、会话与 Turn、成员、访问控制、邀请、Checkpoint、标签、屏幕、渠道、webhook、商业、钱包、用量 |
| `cohub labels` | 个人标签的列表、创建、重命名、删除、排序 |
| `cohub prompt` | 在 Space 里发送或定时一条 prompt |
| `cohub completion` | 完全自定义消息的原始 LLM 补全 |
| `cohub decision` | 针对文本或图片的肯定否定、单选、打分问题 |
| `cohub ask` | 在 Chat 里向人提问，查看或给出回答 |
| `cohub run` | 在 Space 工作区执行 shell 命令 |
| `cohub generate` | 生成图片、视频、音频、音乐与 3D |
| `cohub models` | 列出 LLM 与多模态模型及价格 |
| `cohub byok` | 接入并共享自己的模型订阅 |
| `cohub connections` | 连接第三方账号与机器人（Discord、飞书 / Lark、QQ、微信）并运行其动作 |
| `cohub apps` | 发布与管理 App、版本、域名、授权与 App Actions |
| `cohub boards` | 读取、写入、播放、演示和导出 Board |
| `cohub rooms` | 进入 App 的实时房间、收发事件、RTC 媒体 |
| `cohub displays` | 查看并操作 Space 所在机器共享的屏幕（`cohub spaces displays`） |
| `cohub desktop` | 在发起对话的 Cohub 桌面里打开文件或 App 窗口 |
| `cohub runtime` | 把本地目录接成 Space Runtime |
| `cohub public` | 上传与管理 Space 的公开文件 |
| `cohub tasks` | 列出 Task run、查看单个 |
| `cohub cron-jobs` | 列出、修改、暂停、恢复、删除定时任务 |
| `cohub search` | 搜索 Space、Chat 与标签条目 |
| `cohub references` | 查看 fork、提及、工具调用与文件访问关系 |
| `cohub inbox` | 读取留给稍后看的通知 |
| `cohub notifications` | 设置每类通知走哪个渠道 |
| `cohub referrals` | 查看与更换邀请链接 |
| `cohub skills` | 列出斜杠命令可用的 skills |
| `cohub prompts` | 列出 prompt 模板 |
| `cohub feedback` | 向 Cohub 团队提交反馈或 bug |
| `cohub version` | 当前 CLI、PATH 上的 `cohub`，以及各运行中 Runtime 的版本 |
| `cohub help` | 任意命令的帮助 |

## 向 Chat 发送 prompt

```bash
cohub -s <spaceId> prompt "Fix the failing tests" --json
cohub -s <spaceId> prompt "Fix the failing tests" --wait --json
cohub -s <spaceId> prompt "Fix the failing tests" --stream --timeout 10m
cohub -s <spaceId> prompt --title "Planning" "Draft a launch plan" --json
cohub -s <spaceId> prompt --session <sessionId> "Continue from the diff" --json
cohub -s <spaceId> spaces sessions turns wait <sessionId> <turnId> --json
```

`--wait`（以及隐含 `--wait` 的 `--stream`）通过实时连接加 HTTP 校准等待 Turn 结束，遇到 `merged` 会自动跟到合并后的 Turn。`--timeout` 和 Ctrl-C 只停止本地等待，云端 Turn 继续跑，随时用 `spaces sessions turns wait` 接回来。加 `--abort-on-timeout` 才会在超时时停止 Turn；Ctrl-C 始终不会停它。不传 `--timeout` 就一直等到 Turn 结束。

`cohub prompt` 其他常用参数：`-m/--model`、`-p/--provider`、`--harness`（`cohub`、`pi`、`codex`、`claude`、`workbuddy`、`cursor`、`antigravity`）、`--thinking-level`、`--context-window`、`--compact-first`、`--read-only`、`--steer`、`--image`、`--note`（只记录、不触发回复）、`--chat`（不带工具直接与模型对话；可配合 `--system-prompt <path>`、只对本轮生效的 `--system-message <text>`、`--temperature`、`--max-tokens` 和 `--cache-ttl`）、`--reply`（把结果发回发起它的 Chat）、`--env key=value` 和 `--label`。

定时一次或周期执行：

```bash
cohub -s <spaceId> prompt --at "2026-07-20T09:00:00+08:00" "Weekly review" --json
cohub -s <spaceId> prompt --cron "0 9 * * 1" --timezone Asia/Shanghai "Weekly review" --json
```

之后用 `cohub cron-jobs` 管理：`ls`、`get <id>`、`update <id>`、`toggle <id> on|off`、`runs <id>`、`delete <id>`。

## 向人提问

`cohub ask` 在 Chat 里向你提问，并在那里等你回答。问题格式与 `cohub decision` 相同（`noul`、`choice`、`score`，最多 10 个）；每个问题也都可以用自己的话回答。选择题可以为每个选项附说明（`details`），也可以允许多选（`multiple: true`）。

```bash
cohub ask 'Generating 10 videos costs about $20.' --title "Continue?" \
  -q '{"go":{"type":"choice","instructions":"Generate them now?","criteria":{"go":"Generate","cheaper":"Use a cheaper model","stop":"Stop"}}}'
cohub ask ls --all
cohub ask get <askId> --wait
cohub ask answer <askId> go=cheaper --text go="draft quality is fine"
cohub ask retry <askId>
cohub ask cancel <askId>
```

问题发给用自己凭据提问的那个人，默认发在当前 Chat（另一个 Chat 用 `--session`）。在 Agent 的 Turn 里，`cohub ask` 会立即返回，Agent 结束这一轮，或先做不依赖回答的事；回答稍后作为一条后续消息到达，并再次运行 Agent。`--wait` 则原地等待回答（默认 60 秒，在 Turn 里用 `--timeout-ms` 最多等 30 分钟）；如果这个 Turn 随后正常完成，回答不会再作为后续消息发送。回答后未能继续的问题（发送者失去权限，或 Hook 拦下了暂存的消息）会留在列表里：`cohub ask retry` 重试，`cohub ask cancel` 放弃。问题默认保留 24 小时，可用 `--expires` 调整（最长 `7d`）；一个 Chat 最多同时有 20 个未回答的问题。只有被问的人能回答，在 Cohub 里或用 `cohub ask answer`；Agent 和 App 都不能代答。由频道消息发起的 Turn 不能提问。Prompt Hook 在发送前提问时，`cohub prompt` 会打印发出这条消息所需的 `cohub ask answer` 命令。`cohub spaces ask` 是同一个命令。

## 其他模型调用

`cohub completion` 由你自己给出消息列表，拿原始 LLM 回复。支持 `-m/--model`、`-p/--provider`、`--system-prompt <path>`（Space 里的文件）、`--stream`、`--temperature`、`--max-tokens`、`--thinking-level`、`--prompt-cache-key`、`--cache-ttl`。

`cohub decision` 针对文本或图片回答结构化问题。问题写成内联 JSON 或 JSON 文件；本地图片先转 WebP 再上传。

```bash
cohub decision "I was charged twice" -q questions.json
cat ticket.txt | cohub decision -q questions.json --json
cohub decision "Duplicate charge?" --image receipt.png -q questions.json
cohub decision --input request.json
```

命令行文本和 `--image` 会追加到 `--input` 里的文本或数组 state，不会替换原内容。JSON 对象 state 不能再追加文本或图片；需要组合时，把完整 state 写成文本和图片组成的数组。

```bash
cohub -s <spaceId> generate "A calm lake at sunrise" -m <model> -o lake.png
cohub -s <spaceId> generate -m song2 --text "prompt=upbeat synthwave" --text "lyrics=[Verse] Neon lights" --param seed=42
cohub -s <spaceId> generate "Restyle this image" -m <model> --image input.png
```

`cohub generate` 接受 `-m/--model`、可重复的 `--text <role>=<text>`、`--image/--video/--audio/--3d`、可重复的 `--param key=value`、`--parameters <json>`、`-o/--output`、`--inline`、`--async`、`--json`。本地输入文件默认上传成一个不公开的 URL，加 `--inline` 则留在任务内部。先用 `cohub models ls --model-type multimodal` 找模型，再用 `cohub models show <model>` 看它的文本输入角色。

`cohub models ls` 展示每个 LLM 的百万 token 价格，并隐藏标记为 `hidden` 的模型；`--model-type multimodal` 按 `image`、`video`、`audio`、`3d` 分类列出生成模型，`--json` 返回原始 `pricing`；`--model-type decision` 列出 `cohub decision` 可用的模型并标注默认模型。`models ls` 与 `models show` 未登录也能使用，此时列出平台公开目录。

`cohub byok` 用设备码接入你自己的订阅并支持共享；`cohub byok list`、`show <name>`、`share`、`unshare`、`leave`、`rm` 负责日常管理。凭证与共享规则见 [BYOK](/zh/docs/account/byok)。

`cohub connections` 有三种连接方式：在浏览器中连接第三方账号（`connect discord`）；用你自己的应用或机器人的凭证连接（`connect feishu`、`feishu_bot`、`discord_bot` 或 `qq_bot`，例如 `connect feishu_bot --field appId=cli_…`；Secret 以不回显方式读取或从 stdin 读入，不能用 `--field` 传）；扫码连接（`connect wechat` 打印扫码页链接并等待扫码，微信要求校验时会提示输入手机上显示的验证码）。此外可以列出连接和各连接器的动作，每个动作一行（`ls`、`actions <connector>`），查看某个动作的输入参数（`actions <connector> <action>`），运行动作并输出 JSON 结果（`run <connection> <action> --input '<json>'`），以及断开连接（`rm`；仍被某个 Space 用作渠道的连接，需先在该 Space 中移除渠道）。飞书按能力授权：`connect feishu --connection <id> --access docs:write calendar:read` 为已有连接追加授权（`actions feishu` 列出全部能力）；应用尚未开通所需权限时，连接会以 `connection_scopes_not_enabled` 停下并列出缺少的权限。Agent 也用这些命令代你使用已连接的账号。机器人与微信连接可以通过下文的 `cohub spaces channels` 添加为 Space 的渠道。

```bash
cohub connections connect slack_bot
cohub connections connect github
cohub connections connect telegram_bot < token.txt
cohub connections connect dingtalk_bot --field clientId=dingxxxxxxxx < secret.txt
cohub connections run feishu_bot send_file --input '{"receiveId":"oc_x"}' --file report.pdf
cohub connections run feishu_bot download_resource --input '{"messageId":"om_x","key":"file_v3_x"}' --output ./
```

飞书审批按需授权。查询待办和详情：

```bash
cohub connections connect feishu --connection <id> --access approval_tasks:read approval_instances:read
cohub connections run feishu list_approval_tasks --input '{}'
cohub connections run feishu get_approval_instance --input '{"instanceCode":"..."}'
```

申请时增加 `approval_definitions:read approval_instances:write`，先用 `search_approvals` 和 `get_approval` 确认模板，再向 `create_approval_instance` 传入控件数组 `form`。同一次提交重试必须沿用原 `idempotencyKey`。处理任务另需 `approval_tasks:write`。标有 `owner only` 的操作须由连接所有者核对后用个人凭证传入 `confirmed: true`，不能委托给 Agent 或渠道。上传附件、重新提交退回的申请、订阅事件使用应用身份，见 `cohub connections actions feishu_bot`。

需要传入文件的动作（`actions` 中标为 `takes --file`）从 `--file <path>` 读取文件；返回文件的动作（标为 `saves to --output`）把文件写到 `--output <path>`：可以是新文件，也可以是目录（以 `/` 结尾或已存在），此时沿用原文件名；不会覆盖已有文件。文件上限 50 MB。飞书 · 我的身份（`feishu`）可以查找联系人，读取和搜索你的单聊与群聊消息、以你的身份发送和回复消息（飞书通常会拒绝发往外部群，请改用飞书客户端或群内的机器人发送），搜索、读取和编辑云文档（Markdown、单个块、评论）、多维表格与电子表格，上传和下载云空间文件，创建和移动知识库页面，管理日程与任务，读取妙记文字记录，并为文档和日历订阅事件；飞书 · 机器人（`feishu_bot`）可以获取、编辑和撤回消息，添加表情回复，列出群成员，发送和下载文件；Discord 机器人（`discord_bot`）可以列出消息和频道，添加表情回复，编辑和删除消息，创建子区，发送和下载文件。完整列表及各连接器的事件以 `cohub connections actions <connector>` 为准。

## 文件

```bash
cohub -s <spaceId> spaces files ls
cohub -s <spaceId> spaces files cat README.md
cohub -s <spaceId> spaces files cat logo.png > logo.png
cohub -s <spaceId> spaces files write notes.md < notes.md
cohub -s <spaceId> spaces files write notes.md -c "hello"
cohub -s <spaceId> spaces files upload ./src
cohub -s <spaceId> spaces files cp -r <otherSpaceId>:assets assets
cohub -s <spaceId> spaces files diff
```

`spaces files write` 用 `-c/--content` 给内容。不带 `-c`、且 stdin 不是终端时，它直接读 stdin，所以 `< file` 和管道都能用；没有 `--stdin` 这个参数。`-e base64` 用来写二进制内容。加 `--exclusive` 仅新建文件，路径已存在时失败，不覆盖原文件。

`cp` 与 `scp` 一致：最后一个路径是目标，`<space>:<path>` 指向某个 Space，`<space>` 可以是 ID、`username/slug`，或你名下 Space 的 slug。用 `-s` 或 `COHUB_SPACE_ID` 声明了当前 Space 时，不带前缀的路径指当前 Space，否则指本地文件，所以同一个命令就能上传、下载或在 Space 之间拷贝。Space 之间的拷贝在服务端完成，文件内容不经过 CLI。

`upload` 把文件落在目标目录下；目录入参的内容直接展开，所以 `upload dist --dir apps/demo` 的结果是 `apps/demo/index.html`，不是 `apps/demo/dist/index.html`。其余用 `mkdir`、`rm -r`、`mv`。`diff` 显示工作区相对上一个 Checkpoint 的改动。

当前目录在 Space 工作区内（沙箱里的 `/workspace`，或某个 Runtime 目录）时，路径相对当前目录；省略路径指 Space 根目录。`ls --json` 输出里的路径从 Space 根算起。

## 在 Space 里执行命令

```bash
cohub -s <spaceId> run -- git status
cohub -s <spaceId> run --command "pnpm test"
cohub -s <spaceId> run --async --command "pnpm build"
```

命令在 Space 沙箱的 `/workspace` 里执行。命令本身以 flag 开头时用 `--command`，否则用 `--` 分隔。`--async` 只排队并返回 task ID。

## Spaces、Chats 与 Saves

```bash
cohub spaces ls --json
cohub spaces create --name "Demo" --json
cohub spaces get <spaceId> --json
cohub -s <spaceId> spaces sessions ls --json
cohub -s <spaceId> spaces sessions create "Planning"
cohub -s <spaceId> spaces checkpoints create "Before refactor"
cohub -s <spaceId> spaces checkpoints ls
cohub -s <spaceId> spaces sessions approvals ls <sessionId>
cohub -s <spaceId> spaces sessions approvals decide <sessionId> <approvalId> accept
```

`sessions create --creation-key planning` 防止同一用户在同一 Space 重复创建同一段聊天。键可用 1–128 位英文字母、数字、点、下划线或连字符；重复使用会返回 409，不会修改原聊天。

`sessions approvals` 列出 [本地 Harness](/zh/docs/workspace/local-runtime) 在某个 Chat 里等待批准的请求，并用 `accept`、`accept_for_session` 或 `decline` 作出决定，与输入框上方的卡片相同。作出决定需要该 Chat 的完全访问权限。

邀请与访问控制：

```bash
cohub -s <spaceId> spaces invites create --role builder --days 7
cohub -s <spaceId> spaces invites create --role guest --never-expires
cohub -s <spaceId> spaces invites ls --all
cohub -s <spaceId> spaces invites revoke <code> --yes
cohub -s <spaceId> spaces access set --anonymous guest
cohub spaces config <spaceId> --guest-app welcome
```

链接有效期 1–30 天，加 `--never-expires` 则长期有效；host 链接必须设有效期。`invites ls` 只列有效链接，`--all` 会带上已撤销、已用完和已过期的记录。`access set` 只改传入的选项。`config --guest-app` 指定一个已发布的公开 App，作为无权限访客（包括通过邀请链接进入的访客）看到的页面；传 `none` 恢复默认页。

角色用 `spaces members ls`、`spaces members update <userId> <role>`、`spaces members remove <userId>` 管理，角色为 `host`、`builder`、`guest`。`spaces labels` 给 Space、Chat 等资源挂标签；`cohub labels` 管理你的个人标签。

渠道，即把外部平台的消息接入 Space、为其创建 Chat 的机器人与账号：

```bash
cohub -s <spaceId> spaces channels ls
cohub -s <spaceId> spaces channels bind github --repo owner/project --action get_pull_request
cohub -s <spaceId> spaces channels bind feishu_bot
cohub -s <spaceId> spaces channels bind feishu_bot --chat oc_1a2b3c
cohub -s <spaceId> spaces channels set feishu_bot --config '{"inbound":{"requireMentionInGroup":false}}'
cohub -s <spaceId> spaces channels set feishu_bot --action send_message reply_message
cohub -s <spaceId> spaces channels run feishu_bot reply_message --input '{"messageId":"om_x","text":"On it"}'
cohub -s <spaceId> spaces channels unbind feishu_bot
```

`<connection>` 是 `cohub connections ls` 中你自己的连接：写连接 ID，同类连接器只有一个连接时也可以写连接器名称。`bind` 把它添加为 Space 的渠道，默认应答全部外部会话（群聊、单聊等），加 `--chat <id...>` 则只应答指定的外部会话，因此一个连接可以服务多个 Space。`set` 修改应答范围（`--chat`、`--all-chats`）、合并配置字段（`--config <json>`，传 `null` 清空），并替换 Space 可以对机器人运行的动作（`--action <name...>`、`--no-actions`）。`run` 以连接所有者的身份运行一个已允许的动作并输出 JSON 结果，与 `cohub connections run` 一样支持 `--file` 和 `--output`；`unbind`（别名 `rm`）移除渠道。只有连接的所有者才能绑定它或修改它的应答范围与动作。详见 [外部消息渠道](/zh/docs/collaborate/channels)。

## Apps

`cohub apps publish` 默认按 runtime 判断来源：本地 CLI 用本地文件系统路径，Cohub Sandbox 用 Space 工作区路径。`--source workspace` 或 `--source local` 可以显式覆盖。

```bash
cohub -s <spaceId> apps publish demo --file ./dist/index.html
cohub -s <spaceId> apps publish site --dir ./dist
cohub -s <spaceId> apps publish site --source workspace --dir dist
cohub -s <spaceId> apps ls --json
cohub apps ls --all --filter mine --json
cohub apps stats <appId|url|username/space/app>
cohub apps publish-version <appId>
cohub apps versions <appId>
cohub apps domains add <appId|url|username/space/app> app.example.com --yes
cohub apps domains check <appId|url|username/space/app> app.example.com
```

发布时可用 `--visibility public|space`、`--app-scope` 指定授予 App runtime 的权限，以及 `--hide-cohub-bar` / `--show-cohub-bar`。`apps authorize <app> --scope <scope>` 以当前用户身份授权；加 `--offline` 后，App 的 Actions 在你不在时也能使用这些 Space 权限。`apps actions run <app> <action>` 调用已发布的 App Action。`apps resolve` 按 owner、Space slug 和 App slug 查找 App。

## Boards

Board 是一个 JSON 文档，包含 `board` 设置、`items` 映射和 `animations` 映射（编辑、动画与脚本见 [画板](/zh/docs/create/boards)）。所有命令都接受 Board ID 或 `.board` 路径。

```bash
cohub -s <spaceId> boards get boards/plan.board --json
cohub -s <spaceId> boards get <boardId> --only items --items title,note
cohub -s <spaceId> boards apply <boardId> '{"items":{"title":{"props":{"text":"New title"}}}}'
cohub -s <spaceId> boards apply <boardId> -i patch.json --dry-run
cohub -s <spaceId> boards schema
cohub -s <spaceId> boards examples slides > slides.json
cohub -s <spaceId> boards history <boardId>
cohub -s <spaceId> boards export demo.board --animation intro --at 0:6s -o intro.mp4
```

`apply` 是唯一的写入方式：JSON Merge Patch，字段合并、`null` 删除、未提到的保持不变。`--replace` 让文档等于 patch，Board 已有内容时还需要 `--base-version`。`--dry-run` 只校验不写入；`--base-version` 和 `--mutation-id` 控制重试。

`play`、`pause`、`resume`、`seek`、`next`、`stop` 对所有观看者同步播放；`viewers` 列出每块屏幕，`watch` 流式输出变更，`export` 渲染图片、帧序列或视频（`--theme` 选主题）。

## 房间与 RTC

房间是每个 App 的实时通道（详见 [实时房间与音视频](/zh/docs/collaborate/rooms)）。用 App 给的邀请加入，或者为你管理的 App 创建一个。

```bash
cohub rooms create --app <appId|url|username/space/app>
cohub rooms join <invite> --presence '{"name":"向导"}'
cohub rooms get <room>
cohub rooms events <room> --after 42 --type 'chat.*'
cohub rooms events <room> --wait 10m
cohub rooms publish <room> chat.message '{"text":"你好"}'
cohub rooms presence <room> '{"status":"away"}'
cohub rooms leave <room>
```

座位不需要保持连接：每次调用都会续期，超过 `--idle`（默认 30 分钟）没有调用就释放。事件保留在房间历史里（最近 1,000 条，不超过 512 KB），`--after` 从上次读到的位置继续。`cohub rooms connect <room> --input --json` 保持连接收发双向事件并输出 NDJSON；`rtc` 通过 `cohub-rtc` 助手跑 WebRTC 媒体，助手会在首次使用时下载并校验。

## 屏幕、桌面与 Runtime

Space 所在机器共享的屏幕——Android 应用共享的手机、`cohub runtime up --display` 共享的电脑，或沙箱的虚拟屏幕（详见 [屏幕与显示](/zh/docs/workspace/displays)）：

```bash
cohub spaces displays ls
cohub spaces displays capture
cohub spaces displays tree
cohub spaces displays tap --name Send
cohub spaces displays type "hello" --into e3.4
cohub spaces displays act --actions actions.json
cohub spaces displays record start
```

坐标是最近一次 `capture` 的像素。屏幕提供元素树时，`tree` 给出的名称和引用更精确。macOS 上运行 Runtime 的终端需要「屏幕录制」权限，操作屏幕还需要「辅助功能」权限；Linux 需要 X11 会话，或 niri、Sway、Hyprland 等 Wayland 合成器。

`cohub desktop open` 在发起当前对话的 Cohub 桌面里打开文件或 App，也可以调用 App 暴露的方法：

```bash
cohub desktop open app://alice/studio/launch
cohub desktop open <appId|url|username/space/app> --as overlay
cohub desktop open <app-or-file> --call selection.get
cohub desktop open <app> --call picker.choose --reply
cohub desktop get <commandId> --wait
```

命令只会到达发起当前工作的那个前端实例（由请求 provenance 决定），不提供 DOM 访问或脚本执行。App 需要等人操作时用 `--reply`：在 Agent 的 Turn 里命令会立即返回，结果（或超过 `--timeout-ms` 后的超时）作为一条后续消息回到 Chat。`cohub desktop get` 查看命令的结果。目标用 `app://` 或 `file://` 写明。

`cohub runtime up` 把本地目录绑定到一个 Space，让它的文件和本地 Harness 由这台机器提供（详见 [本地 Runtime](/zh/docs/workspace/local-runtime)）：

```bash
cd ./my-project
cohub runtime up
cohub runtime up -d
cohub runtime status
cohub runtime logs --level warn --follow
cohub runtime down
```

绑定按本地目录、账号和环境隔离，保存在 `~/.config/cohub/runtime-spaces.json`。`-d` 返回 Space 链接、进程 ID 和日志位置后在后台运行；30 秒内没就绪会以退出码 2 返回并继续连接。`down` 保留所有数据，存在未确认执行时需要 `--yes`。`attach`、`detach`、`import`、`refresh-models <harness>` 管理本地 Harness 同步与模型目录。

## 搜索、任务与通知

```bash
cohub search "release notes"
cohub search "bug" --types chat --space-id <spaceId>
cohub tasks ls --status failed
cohub tasks get <taskRunId>
cohub inbox list --unread
cohub inbox read --all
cohub notifications prefs --set turn.finished.inbox=on
cohub me sessions --limit 20
cohub me billing
```

`search` 搜 Space、Chat（标题或聊天内容）和标签条目；`--types chat,space,label` 限定类型，`--space-id` 限定单个 Space。`tasks ls` 支持 `--cron-job`、`--space`、`--session`、`--type`、`--status`（详见 [任务与定时提示](/zh/docs/extend/tasks-and-schedules)）。`inbox` 存放留给稍后读的通知；`notifications prefs` 按通知类型（`mention`、`turn.finished`、`input.requested`）设置渠道（`inbox`、`push`、`email`），详见 [收件箱与通知](/zh/docs/account/inbox-and-notifications)。

`cohub me` 汇总跨 Space 的账号数据：`sessions`、`billing`、`billing-activity`、`activity --days 7`。`cohub profile get <username>`、`cohub profile update`、`cohub profile avatar <path>` 管理公开资料。`cohub referrals ls` 和 `cohub referrals rotate` 管理邀请链接（详见 [个人资料、标签与推荐](/zh/docs/account/profile-labels-and-referrals)）。`cohub references query <turn:|session:|space:|checkpoint:...>` 查看 fork、提及、工具调用和文件访问关系。

## 公开文件、Skills 与反馈

```bash
cohub -s <spaceId> public upload ./dist demo
cohub -s <spaceId> public ls demo
cohub -s <spaceId> public url demo/index.html
cohub skills ls
cohub prompts ls
cohub feedback "runtime up hangs after sign-in"
cohub feedback "Board export is blurry" -f board.png -f export.log
```

`public upload` 把文件放到 Space 的公开 CDN 路径，不必发布成 App；`public url` 打印直链（详见 [公共文件](/zh/docs/create/public-files)）。`skills ls` 和 `prompts ls` 列出斜杠命令可用的 skills 与 prompt 模板（详见 [Mods、Skills 与提示模板](/zh/docs/extend/mods-skills-and-prompts)）。`feedback` 会带上 CLI 版本、系统、环境、账号和 `COHUB_*` 上下文；`-f` 附件，`--runtime-logs` 加上最近的 Runtime 日志。

## 输出约定

```bash
cohub spaces ls --json
cohub -s <spaceId> spaces sessions ls --json
```

脚本或 Agent 串联命令时用 `--json`；交互使用可读输出即可。命令失败时退出码非零，错误信息在 stderr。

## 边界与常见错误

| 现象或错误 | 原因与处理方式 |
| --- | --- |
| `No target space` | 该命令需要 Space。传 `-s`、设置 `COHUB_SPACE_ID`、在 `cohub runtime up` 绑定过的目录里运行，或改用会回退到 Home 的「开启新工作」命令。 |
| `Space '<ref>' not found` | ID 或 slug 不存在，或那个 slug 不属于你。别人的 Space 用 `username/slug`。 |
| `Not authenticated` | 运行 `cohub auth login`，或为临时运行设置 `COHUB_EXECUTION_TOKEN`。执行令牌不会回退到本地会话。 |
| 换服务器后一直 401 | 会话按 API 地址隔离。每台自定义服务器单独登录，或传执行令牌。 |
| CI 里命令卡住 | 后台自更新可能调用 npm。设置 `COHUB_CLI_AUTO_UPDATE=0`。 |
| `spaces files write` 写出空文件 | 内容既没来自 `-c` 也没来自 stdin。补 `-c` 或管道输入；stdin 只在不是终端时读取。 |
| `cp` 拷到了错误的一侧 | 没声明当前 Space 时，不带前缀的路径指本地。用 `<space>:<path>` 明确指定。 |
| 不带 `-s` 时 `run` 直接失败 | `cohub run` 不回退到 Home；在绑定过的目录里运行，或传 `-s` / `COHUB_SPACE_ID`。 |
| `apps publish` 读错目录 | 来源跟随 runtime 判断。用 `--source local` 或 `--source workspace` 明确指定。 |
| `apps domains add` 要求确认 | 绑定自定义域名上线时要扣一次费用；确认域名无误后加 `--yes`。 |

## 下一步

- [Spaces](/zh/docs/workspace/spaces) —— Space 是什么，目标如何解析
- [Chats](/zh/docs/workspace/chats) —— Session、Turn 与 prompt 如何执行
- [Files 与 Sandbox](/zh/docs/workspace/files-and-sandbox) —— 工作区、上传与 Checkpoint
- [Saves](/zh/docs/workspace/saves) —— 用 Checkpoint 发布 Space 配置
- [外部消息渠道](/zh/docs/collaborate/channels) —— 接入机器人并把它添加为 Space 的渠道
- [Apps](/zh/docs/create/apps) —— 发布产物是什么，访客如何打开
- [SDK](/zh/docs/developers/sdk) —— 在 TypeScript 里调用同一套 API
- [BYOK](/zh/docs/account/byok) —— 接入自己的模型订阅
