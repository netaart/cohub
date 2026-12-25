# Local Runtime

## Execution

A Space has one local Runtime connection. Users select a Harness, not a machine.

```bash
cohub auth login
cd ./project
cohub runtime up --harness pi --harness codex
cohub runtime up --harness codex # reuses the same Space
cohub spaces prompt "Continue" --harness codex
cohub runtime status
cohub runtime up -d                 # background; returns a startup summary
cohub runtime logs --level warn -f  # warnings/errors only
cohub runtime down                  # retains Space, bindings and native files
cohub runtime up -n --name project-next # explicitly request another Space

# To bind this directory to another local Runtime explicitly:
cohub runtime up --space <space-id> --harness codex
```

`runtime up` replaces `sandbox up`. When `--space` is omitted, the CLI remembers
the Space for the canonical directory, account, and environment in
`~/.config/cohub/runtime-spaces.json`. The first start creates and records a local
Space after prompting for a name; later starts offer reuse as the default. `-n` is
now the boolean shorthand for `--new`, not `--name`. Naming uses `--name <name>`.
Even with `-n`, interactive startup shows an existing binding and recommends reuse.
An explicit `--space` or `COHUB_SPACE_ID` overrides and updates the directory binding.
Other commands run in a subdirectory use the nearest bound directory, like Git; a nested
binding overrides its parent. `runtime up` itself binds exactly the directory it is given.

What a Runtime runs can always call `cohub`: the Runtime puts its own CLI last on `PATH` (a
`~/.cache/cohub/cli/<hash>/cohub` launcher), so a `cohub` already there, such as a global install that
updates itself, still comes first. Android does the same with the CLI its APK carries.

Runtime 运行的命令总能调用 `cohub`：Runtime 把自己的 CLI 放在 `PATH` 末尾，已有的 `cohub`（例如会自更新的全局安装）仍然优先。Android 用 APK 自带的 CLI 做同样的事。

普通使用只需 `cohub runtime up`：首次提示创建及命名，后续优先复用。
`-n` 是 `--new` 的简写，`--name` 单独指定名称。已有绑定时仍提示优先复用。
`--yes` accepts defaults and local execution consent; with explicit `--new`, it creates
another Space. Stop the old instance before rebinding its directory.

A durable local creation receipt prevents replay after an ambiguous remote response.
If creation succeeded but its ID was not received, inspect your Spaces and use `--space <id>`;
do not automatically create a replacement. 原始创建回执会保留，结果未知时不会自动重建。

It supervises the workspace bridge and the Harness connection. Node.js 22.21+ (22.x) or 24+ is required.
On Windows, install Git for Windows (or set `COHUB_BASH` to `bash.exe`). Collaborators execute as your
OS user with its privileges, including administrator rights when the Runtime starts elevated.
The Pi extension connects over a private named pipe. Codex's shared app-server listens on an AF_UNIX
socket Node cannot reach on Windows, so terminal Codex chats sync read-only there.
Cancelling a turn on Windows stops Pi/Codex/Cursor tools by process tree; a detached background job whose parent
already exited can keep running. Cursor's `cursor-agent.cmd` would pass the prompt through cmd.exe and
PowerShell, so Cohub runs the newest `versions\<version>\node.exe index.js` it would start directly.
Harnesses (`pi`, `codex`, `claude` for Claude Code, `workbuddy` for the WorkBuddy CLI `codebuddy`, `cursor`
for the Cursor CLI `cursor-agent`, `antigravity` for the Antigravity CLI `agy`) must
already be installed and authenticated locally. Without `--harness`, startup discovers every installed
harness on PATH (or explicit executable overrides); one that fails its startup check is skipped with a
warning. With none left the Runtime still serves the folder, like a device Runtime: it declares no
Harness, and Turns run on the Cohub Harness with their tools reaching the folder through the file
bridge. Reconnecting picks up a Harness installed later. Explicitly requested harnesses must all pass; a Turn
never silently switches executors. `--<harness> <path>` (for example `--claude`) overrides an executable
path. Repeated `--harness` options and comma-separated values are accepted. `--yes` accepts the explicit
local execution consent for non-interactive startup.
未指定 `--harness` 时自动发现所有已安装的 Harness，启动检查失败的告警并跳过；一个都没有时 Runtime 仍提供该文件夹，Turn 由 Cohub Harness 执行，工具经文件桥访问文件夹，之后重连即可识别新装的 Harness。显式指定的必须全部可用。

## Harness adapters / Harness 适配器

Each local harness is one adapter under `packages/cli/src/runtime/harnesses/`. The shared Runtime
(execution receipts, Session files, projection, archives, recovery, native ingest) calls the adapter
and does not branch on a harness. Adding one takes two steps:

1. Register its identity in `LOCAL_HARNESS_SPECS` (`packages/protocol/src/runtime/harnesses.ts`): label,
   archive `nativeFormat` (immutable once archives exist) and whether it can enforce read-only access.
2. Implement `LocalHarnessAdapter` (`harnesses/types.ts`) and list it in `harnesses/index.ts`: executable,
   model discovery, running a Turn, native file layout, history projection, archive restore (optional:
   without it a restore projects history again) and a `transcript` reader. The reader is required: every harness syncs its terminal conversations, and
   it also serves import and receipt-less recovery.

CLI flags, Web pickers, labels, API validation and archive schemas derive from the registry. Logos live in
`apps/web/src/lib/assets/harness-icons/` (LobeHub Icons, MIT); a harness without one gets a generic icon.
Live control of terminal sessions stays harness-specific: the Pi extension and Codex's shared app-server.

新增 Harness 只需在协议注册表登记，并在 `harnesses/` 下实现一个适配器；共享逻辑不再按 Harness 分支。
适配器必须实现 `transcript` 读取器：每个 Harness 都同步终端会话，并支持导入与无回执恢复。
CLI 参数、Web 选择器、API 校验与归档结构均由注册表派生。终端会话的实时控制仍由 Pi 扩展与 Codex 共享 app-server 各自实现。

Claude Code and WorkBuddy run a stream-json process (`-p --input-format stream-json`). WorkBuddy's ends
with its Turn. Claude Code takes one prompt after another on the same input. After a clean Turn, its process
is kept for the next Turn of that Session, which then skips the cold start: it must continue the same native
file with the same permission flags. A Claude Code process switches model and effort in place
(`set_model`, `apply_flag_settings`), so its background work survives such a change; only clearing an
effort replaces it. Cohub closes idle processes, so Claude Code runs without the tools that schedule
prompts inside its process (`ScheduleWakeup`, `CronCreate`, `CronDelete`, `CronList`); Cohub's own
scheduled prompts take their place. Otherwise, after a stop or error, the process ends
as before. A Turn that leaves background work running (a `run_in_background` command, a Monitor, an Agent
left running) keeps its process, stopped or not, while the work runs and for at most six hours, provided the
CLI names each prompt's `command_lifecycle` and its transcripts sync; otherwise the work ends with the
process. When a task reports, Claude Code answers by itself: the reply is a Turn of the Session, streamed
live and stoppable, started by automation from the launching call (`origin.kind: background_task`), or a
reply from a background Agent's own Session. It follows whatever Cohub ran meanwhile and never forks the
Session. A background shell command (Bash or Monitor) is also a `run_command` Task of the Turn that started
it, shaped like a cloud command's: running, then its exit code, the tail of its output, and why it ended. It
runs at most six hours, like a cloud command, then is stopped as timed out. Stopping its Task (`POST
/api/tasks/:id/stop`, `cohub tasks stop`) reaches the Runtime as `runtime.native.task.stop`, offered by a
Runtime that registers `taskStop`; Claude Code stops the command without waking, and the Task ends as
aborted. A cloud command stopped this way, or with its Turn, likewise ends its Task without waking the
model. On every connect the Runtime
names the commands it still runs or has yet to report; the server ends the Space's other running local Tasks
as aborted, and one never reported past the limit as well. An idle kept process is closed after two minutes, when more than four idle ones are kept, and when
the Runtime stops. A Session never has two. Full
access maps to `--permission-mode acceptEdits`, except that a Claude Code offering approval modes
follows its own settings when no mode is chosen (below). Read-only maps to `plan` with only the Read, Glob and Grep
tools and no MCP servers, since plan mode still honours the user's allow rules. Other tools follow the
user's own permission rules. WorkBuddy's permission requests are always denied; Claude Code's become
approval cards (below). Cohub history is projected
into their native transcript (`~/.claude/projects`, `~/.codebuddy/projects`) and continued with
`--resume`; thinking blocks and tool calls without results are left out. Startup checks the CLI's help
for every flag a Turn uses, so an older or unrelated executable is skipped. The `default` model passes no
`--model`, keeping the user's own configuration; thinking levels map to `--effort`.

Their terminal conversations sync read-only: neither has a control plane, so the web cannot stop a
terminal Turn, an unknown outcome keeps the explicit stop confirmation, and Cohub continues only
files it wrote. Records link by `parentUuid` / `parentId` and the live branch is followed from the last
one; local `/commands`, `!shell` output and sub-agent files are skipped. An interactive Turn's end is
recorded (`turn_duration`, `turn-metrics`, an interruption) and settles at once; a `-p` Turn settles
after its reply ended and the file stayed quiet. Claude Code keeps a stream-json prompt's `uuid` as its
record id, so Cohub sends its Turn id there. CodeBuddy keeps no prompt field, so the ledger records the
Turn Cohub is running (`executingTurnId`, kept across a crash); the file is not read until it ends,
and its Turns up to then are the server's. A Cohub file written before markers existed is treated the
same way on its first read. A retried Turn whose prompt is already in the file (Claude Code drops a
repeated `uuid`) continues from projected history instead.

Cursor runs one `cursor-agent -p --output-format stream-json --stream-partial-output --trust` process per
Turn with the prompt as its argument and images as `--image` files. A new chat takes Cohub history through
`--new-session-id` and `--conversation-history-file`; later Turns `--resume` it while Cursor still stores
the chat (`<config>/chats/<md5 of cwd>/<id>/store.db`), else history is handed over again. Without
`--force`, the CLI itself refuses commands outside the user's allowlist and answers its own questions, so
nothing is granted; Cursor cannot enforce read-only access. A stop sends SIGINT. The `default` model passes
no `--model`; Cursor saves a run's model as the user's default, so Cohub puts the earlier preference back
unless the user picked another model meanwhile. Startup runs the CLI with every flag a Turn uses, several
hidden from `--help`, and an invalid session id, which the CLI rejects before starting anything. Its chat
store is SQLite, so Turns stage no archive. Terminal and IDE chats sync read-only from
`<data>/projects/<project>/agent-transcripts/<id>/<id>.jsonl`: a CLI chat's `meta.json` names the project,
otherwise the project name is resolved to the directory it stands for (from the drive letter on Windows,
ignoring case). A `<user_query>` line (or a bare
prompt no other user line follows) starts a Turn, keyed by the file's checksum through it, and
`turn_ended` settles it; tool results, model names and exact times are not recorded there. The ledger
records the Turn Cohub is running, as for CodeBuddy.

A Turn that Claude Code, WorkBuddy or Codex refuse for the account's usage or rate limit reports it, with
the time the limit resets when the harness says (`rate_limit_event`, `account/rateLimits/updated`), and the
Chat shows "Usage limit reached" with that time. Discovery probes (`--help`, `--version`, model lists) run
with `MISE_OFFLINE=1`, so a mise shim never installs a tool to answer them, and are killed at their timeout.

Antigravity runs one headless `agy --input-format stream-json --output-format stream-json` process per
Turn, the CLI's own scripting interface. Discovery checks `--help` for the flags a Turn uses and lists
`agy models`; effort variants (`gemini-4-neon-high`) become one model whose thinking levels are passed as
`--effort`. The CLI reports its conversation id before reading a prompt, so the Turn starts on the real
transcript; later Turns continue with `--conversation`. A new chat or cross-harness handoff puts projected
Cohub history in a `<cohub_session_history>` block of the first prompt, as does a continued conversation
Antigravity no longer has. Images are passed as temporary files the agent opens with `read_file`. Headless
mode cannot ask, so whatever needs approval is denied and a Turn ending on such a denial reports it. Approval
modes: follow local settings, full access (`--dangerously-skip-permissions`), and read-only, which adds deny
rules for file writes, commands, MCP and web through `--settings` (keeping the user's own deny rules, since
that flag replaces the list); deny rules win over every mode. Stopping sends SIGINT. Native state is SQLite
and protobuf, so Turns stage no archive. Terminal and desktop chats sync read-only from
`~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/transcript.jsonl` (and `~/.gemini/antigravity`),
with the project and sub-agents read from `conversation_summaries.db`; Cohub's own Turn is named by the step
index its run reported.

History Cursor and Antigravity receive this way is fitted to a budget (Cursor 160K characters, Antigravity
80K of the text it renders, labels and shortened tool results included). Turns stay whole, so tool calls keep their
results: the opening Turn (after the latest compaction, its summary) and the newest Turns that fit, the newest
always. Embedded images count; URL images, which are not handed over, do not. Where Turns are left out, the
next kept Turn opens with a note saying how many and how to page back to them with `cohub spaces turns ls`.
A newest Turn that alone exceeds Antigravity's budget keeps its start, with that note, and its end. Only the
handover is fitted; the Session keeps every Turn.

Claude Code 与 WorkBuddy 以 stream-json 进程运行 Turn（Claude Code 的进程在干净结束的 Turn 后保留给同一 Session 的下一个 Turn，续写同一原生文件且模型、思考等级、权限参数不变时直接复用，省去冷启动；停止、出错或启动了后台任务时照常结束，空闲两分钟、自行开始输出、保留超过四个或 Runtime 停止时关闭）：完整权限映射为 `acceptEdits`（提供审批模式的 Claude Code 未选择模式时沿用本机设置，见下）；只读映射为 `plan`，
且仅开放 Read、Glob、Grep 工具、不加载 MCP（plan 模式仍会执行本机允许规则）。其他工具遵循本机权限规则；WorkBuddy 的权限请求一律拒绝，
Claude Code 的权限请求转为审批卡（见下）。云端历史投影到原生会话文件并通过 `--resume` 续接。
启动时检查 CLI 是否提供 Turn 所需的全部参数，旧版或无关的同名程序会被跳过。`default` 模型不传 `--model`，沿用用户自己的配置；思考等级映射为 `--effort`。
二者的终端会话只读同步：没有控制面，Web 无法停止终端 Turn，结果未知时仍需显式确认停止，Cohub 只续接自己写的文件。
记录按 `parentUuid` / `parentId` 链接，从最后一条沿当前分支回溯；本地 `/命令`、`!shell` 输出与子 Agent 文件不同步。
交互模式记录 Turn 结束（`turn_duration`、`turn-metrics`、中断）并立即结算；`-p` 模式在回复结束且文件静默后结算。
Claude Code 会把 stream-json prompt 的 `uuid` 作为记录 id，Cohub 在此写入 Turn id；CodeBuddy 不保留任何字段，
由账本记录 Cohub 正在执行的 Turn（`executingTurnId`，崩溃后保留），执行期间不读取该文件，结束时其内容视为服务端已有。
标记出现前 Cohub 写过的文件首次读取时同样处理。重试的 Turn 若 prompt 已在文件中（Claude Code 会丢弃重复 `uuid`），改从投影历史续接。

Cursor 每个 Turn 启动一个 `cursor-agent -p` 进程，prompt 作为参数、图片通过 `--image` 传入。新会话用
`--new-session-id` 与 `--conversation-history-file` 带入云端历史，之后用 `--resume` 续接；Cursor 不再保存该会话时重新带入历史。
不传 `--force`：允许列表外的命令由 CLI 自行拒绝，权限请求不会被批准；Cursor 无法保证只读。停止时发送 SIGINT。
Cursor 会把本次运行的模型存为用户默认，Cohub 在 Turn 结束后恢复原设置（期间用户改选了其他模型则不动）。
启动检查用 Turn 的全部参数（部分不在 `--help` 中）加一个无效会话 id 运行 CLI，它会在启动任何会话前拒绝。
Windows 上 Cohub 不经 `cursor-agent.cmd`（会经 cmd.exe 与 PowerShell 转义 prompt），直接运行它会启动的最新 `node.exe index.js`；
停止 Turn 时按进程树结束。会话库是 SQLite，因此不生成归档。终端与 IDE 会话从 `agent-transcripts` 只读同步：CLI 会话的项目由 `meta.json` 确定，
否则按项目名还原为实际目录。`<user_query>`（或后面没有其他用户行的纯文本 prompt）开始一个 Turn，以文件到该行的校验和为键，
`turn_ended` 结算；该文件不记录工具结果、模型和精确时间。Cohub 正在执行的 Turn 由账本记录。

Antigravity 每个 Turn 启动一个 headless 进程 `agy --input-format stream-json --output-format stream-json`（CLI 自带的脚本接口）。启动检查确认 `--help` 含 Turn 所需参数并读取 `agy models`；同一模型的各档 effort（如 `gemini-4-neon-high`）合并为一个模型，思考等级经 `--effort` 传入。CLI 在读取 prompt 前就报告对话 id，Turn 直接对应真实的会话记录；后续 Turn 用 `--conversation` 续接。新会话、跨 Harness 接续，以及 Antigravity 已不存在的对话，都把云端历史放在首条 prompt 的 `<cohub_session_history>` 块中。图片作为临时文件传入，由 Agent 用 `read_file` 打开。headless 模式无法询问，需要审批的操作一律拒绝，因拒绝而结束的 Turn 会报告被拒绝的工具。审批模式：沿用本机设置、完全访问（`--dangerously-skip-permissions`）、只读；只读经 `--settings` 增加文件写入、命令、MCP 与网页的拒绝规则（该参数会替换拒绝列表，因此保留用户自己的拒绝规则），拒绝规则在任何模式下都优先。停止 Turn 发送 SIGINT。原生状态由 SQLite 与 protobuf 组成，因此不生成归档。终端与桌面端对话从 `~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/transcript.jsonl`（及 `~/.gemini/antigravity`）只读同步，项目目录与子 Agent 从 `conversation_summaries.db` 读取；Cohub 自己的 Turn 按其运行报告的步骤序号识别。

Cursor 与 Antigravity 以上述方式带入的历史按预算挑选（Cursor 16 万字符，Antigravity 按渲染后的文本计 8 万字符，含角色标签与截短后的工具结果）。Turn 整体保留，工具调用不与结果分离：保留开头的 Turn（有压缩时为最近一次压缩的摘要）和放得下的最新 Turn，最新一个始终保留。内嵌图片计入预算，不会带入的 URL 图片不计。被略去的位置，下一个保留的 Turn 开头会注明略去几个，以及如何用 `cohub spaces turns ls` 从该处往前翻页读取。单个最新 Turn 本身超出 Antigravity 预算时，保留其开头（含上述说明）与结尾。只影响带入的内容，Session 本身保留全部 Turn。

Claude Code、WorkBuddy 与 Codex 因账号用量或速率上限拒绝 Turn 时会如实上报，并在 Harness 给出时附上恢复时间，对话中显示“已达用量上限”及恢复时间。发现阶段的探测（`--help`、`--version`、模型列表）带 `MISE_OFFLINE=1` 运行，mise shim 不会为此安装工具，超时即强制结束。

## Native clients / 原生客户端

```bash
cohub runtime up -d --harness pi --harness codex --harness claude --harness workbuddy --harness cursor --harness antigravity
# One consent for this folder (default yes); Codex asks once more before sharing its app-server.
# 首次授权一次（默认 yes）；Codex 共享 app-server 另确认一次。
pi                                   # run /reload in Pi sessions that were already open
codex
claude                               # Claude Code and CodeBuddy sync read-only
codebuddy
cursor-agent                         # Cursor syncs read-only
agy                                  # Antigravity syncs read-only
cohub runtime status
cohub runtime import                 # earlier conversations, newest first; Ctrl-C pauses
cohub runtime attach --harness pi    # install the Pi extension by hand
cohub runtime detach --harness codex
```

**Data plane.** A harness's own session file is the durable record and the outbox. The Runtime
watches every harness's session tree (the bound folder and its subdirectories, except a subdirectory
bound to a Space of its own, even one bound while it runs) and sends Turns over
its Runtime WebSocket. Persistence is event-driven and separate from realtime: a transcript is parsed
only when a Turn begins or ends in it — reported by the control plane (Pi's prompt and settle, Codex's
`turn/completed`) or found as a boundary record in the bytes the harness just appended. Between those
moments the Runtime only searches new bytes for boundaries; it never re-parses, re-sends a running
Turn, or polls. A Pi without the extension settles after one quiet-period timer. A send that fails is
retried with backoff; while offline, changes wait and are sent on reconnect.

The server is the only ledger: after a restart or disconnect the Runtime asks which Turns the server
already has and reads forward from there, so there are no local delivery receipts and a replay never
duplicates. Turn identity is derived from the Space and the file (Codex turn id; Pi session id + entry
id), so a folder bound to a new Space syncs there afresh. Only a rebuildable cache lives locally
(`~/.local/state/cohub/runtime/<space-id>/native/ledger.jsonl`, an append-only journal compacted when
it outgrows its content). Codex's own threads (reviews, compaction, memory) are skipped. A subagent's
thread (Claude Code `subagents/agent-*.jsonl`, Codex `thread_spawn`, Cursor `subagents/`, nested
Antigravity conversations) syncs as a Session of its own, created by an agent: each of its Turns names
the parent Turn running when it began and, for the first, the spawning tool call when the harness
records one (see [Session and Turn origins](session-turn-origins.md)). It waits until that parent Turn
is synced, never copies history it inherited, and is not archived. Raw bytes of the latest settled Turn
are archived so a conversation can be restored natively on another machine.

**数据面。** 原生会话文件就是唯一的持久记录和发件箱。Runtime 监听所有 Harness 的会话目录（绑定目录及其子目录），
只在 Turn 开始或结束时解析并经 Runtime WS 上报（由控制面事件或新追加字节中的边界记录触发），其间只扫描新字节、不重解析、不轮询。服务端是唯一账本：重启或断线后先询问服务端已有哪些 Turn 再继续读，
本地不再保存投递回执，重放不会重复。本地只有可重建的缓存。Codex 自身的内部线程不同步。子 Agent 的线程同步为
由 Agent 创建的独立 Session，每个 Turn 关联启动它时正在运行的父 Turn，第一个 Turn 在 Harness 有记录时还关联发起它的工具调用。

**Control plane.** Each harness is driven through the interface its own terminal client uses:

- **Pi**: a self-contained extension (`~/.pi/agent/extensions/cohub.js`, installed on consent)
  connects each Pi process to the Runtime's local socket. Through it the web streams a terminal Turn
  live, stops it, and sends prompts into the terminal's own session. A Pi that Cohub starts
  (`pi --mode rpc`) loads the same extension, so both paths are one. Without the extension a Pi
  session syncs read-only; `runtime status` says so, and `/reload` connects it after installing.
- **Codex** (0.156+): on consent, the Runtime uses Codex's shared app-server
  (`codex app-server daemon start` if none is running). A terminal `codex` attaches to that server
  by default, so web and terminal drive the same live thread. Cohub never restarts or stops it:
  `detach` and `down` print `codex app-server daemon stop` instead. The server is started with the
  login environment minus Cohub credentials; each thread only gets its cwd, an explicitly chosen
  model, the selected approval mode (below), and the Session's tool environment (below). Approvals
  of the Turns Cohub started become cards on the web (below); Cohub never answers a terminal
  user's approvals.
  Declining, an older Codex or a failed start degrade the same way: Cohub Turns use a private
  `codex app-server --listen stdio://`, and terminal Codex sessions sync read-only.

**Codex approval modes.** With Codex app-server 0.162.1+ the Runtime advertises four modes, chosen
in the composer's Harness menu and applied from the next message. They are Codex's own settings,
as in its `/permissions` picker:

| Mode | Codex settings |
| --- | --- |
| Use local settings (`inherit`) | What a fresh thread on this machine gets, read from Codex itself (profiles and requirements included) |
| Auto approval (`auto`) | `workspace-write`, `on-request`, escalations reviewed by Codex's `auto_review` |
| Full access (`full_access`) | `danger-full-access`, `never` |
| Read only (`read_only`) | `read-only`, `on-request`; edits and network ask on a card |

The mode is sent when the thread opens (`sandbox`, `approvalPolicy`, `approvalsReviewer`) and with
each `turn/start` (`sandboxPolicy`, `approvalPolicy`, `approvalsReviewer`), since a loaded thread
ignores open-time overrides. A loaded thread keeps Turn overrides for later Turns, so Use local
settings on an existing thread sends the machine's resolved settings (read from an ephemeral
thread) rather than nothing. Only the Cohub thread changes, never `config.toml`; a terminal client
continuing the same loaded thread sees its current settings. Settings Codex refuses (for example
under its requirements) fail the Turn with Codex's error. Read only is Codex's read-only sandbox:
like Codex itself, it still runs commands its rules pre-approve (`prefix_rule(..., decision="allow")`).
A platform read-only prompt runs as Read only; an explicit mode that conflicts with it is rejected.
A prompt without a mode keeps today's behaviour.

The choice is stored in turn meta (`approvalMode`), restored after refresh, kept for queued
follow-ups (a change of mode ends a batch), not inherited by new chats, and a choice not yet sent
stays local across reloads. A Runtime offers only modes that both its Codex binary and an already
running shared server support; an older Codex offers none, so the menu hides them and an explicit
mode is refused before running. A recorded mode the Runtime no longer offers blocks sending until
Use local settings replaces it, which then runs the Runtime's defaults.

**Approval cards.** When Codex asks to run a command or change files during a Cohub Turn
(`item/commandExecution/requestApproval`, `item/fileChange/requestApproval`), the Runtime sends an
`approval` native event through the Gateway; the API keeps it in Redis (`runtime:approvals:*`) and
publishes the Session's `awaitingInput.approval` (Turn and times only) in a `session.updated` event
(`changed: ["awaitingInput"]`, see [Asks](asks.md#sessions-and-notifications)). Chat lists show the
Chat as needing approval, and the composer shows a card with the command or files, its reason and
working directory, sharing the card with the chat's open Asks. `cohub spaces sessions approvals ls
<sessionId>` lists the same requests and `cohub spaces sessions approvals decide <sessionId>
<approvalId> accept|accept_for_session|decline` answers one. Allow, Allow for this chat (where Codex offers
it) and Decline need `session.prompt.fullaccess` and a person: an agent, App or hook token gets 403
`approval_requires_person`. The first answer wins and reaches the Runtime as
a `runtime.approval.decision` push from whichever Gateway holds its connection. A card nobody
answers within 30 minutes, a Turn that ends or is stopped, and a Runtime that loses its connection
decline the request. Platform read-only Turns are never widened: their requests are declined
without a card. Codex's `request_user_input` becomes an Ask (below); other requests (permission profiles, MCP elicitation) are refused as
before. Gateways announce the `approvals` feature in `runtime.ready`; against an older Gateway or
API the Runtime declines at once, as before.

**Claude Code approval modes and cards.** When Claude Code accepts `--permission-prompt-tool stdio`
(hidden from `--help`, so the Runtime probes it with `initialize`), Cohub's Turns pass it and the
Runtime offers the modes its `--permission-mode` choices support:

| Mode | Claude Code flags |
| --- | --- |
| No mode, or Use local settings (`inherit`) | no `--permission-mode`, as the picker shows |
| Auto approval (`auto`) | `--permission-mode auto` |
| Full access (`full_access`) | `--permission-mode bypassPermissions` (Claude Code refuses it as root) |
| Read only (`read_only`) | `plan` with only Read, Glob and Grep and no MCP servers; prompts are denied |

A `can_use_tool` request for Bash becomes a command card and one for Edit, Write, MultiEdit or
NotebookEdit a file card; the answer is `allow` with the unchanged input or `deny`. Other tools, a command
or path too long to show in full, platform
read-only Turns, an older Gateway or API, and stopped or expired Turns are denied without a card. Each
Turn is a new process, so Allow for this chat is kept by the Runtime per Cohub chat (the exact command
or file path, at most 200 per chat for 200 chats, forgotten after a day unused or when the Runtime
restarts); Claude Code's own settings are never written. A Claude Code without the flag offers no modes
and keeps today's behaviour. WorkBuddy offers no modes.

**Questions.** Claude Code's `AskUserQuestion` (through the same `can_use_tool` channel, so only where
approval modes are offered) and Codex's `request_user_input` become an [Ask](asks.md#local-harnesses)
of the person who sent the Turn, on the same card as approvals, in the web and on mobile. Options keep
their descriptions, and Claude Code's multi-select questions take several picks. The Harness waits in
place: answers go back as labels (and any words the person added), keyed as each Harness expects; a
dismissal, or nobody answering within 30 minutes, is told to the model, which goes on. Interrupting
instead would end Claude Code's Turn as an error. `cohub ask` run
from a tool asks the same way and waits until the Ask settles, for every Harness. A terminal user's own
questions stay in their terminal; Codex secrets, questions with fewer than two options and an older
Gateway or API are refused as before.

**问题。** Claude Code 的 `AskUserQuestion`（同样经 `can_use_tool`，因此仅在提供审批模式时可用）与 Codex 的
`request_user_input` 会成为向该 Turn 发送者提出的 [Ask](asks.md#local-harnesses)，与审批共用网页和移动端的卡片。
选项保留说明，Claude Code 的多选问题可选多项。Harness 原地等待：答案以选项标签（及用户补充的文字）按各 Harness
的格式返回；用户关闭问题或 30 分钟无人回答时如实告诉模型，由模型继续（若改为中断，Claude Code 的 Turn 会以错误结束）。工具里运行的 `cohub ask` 也以同样方式提问，
并等到问题结束，适用于所有 Harness。终端用户自己的问题仍在终端回答；Codex 的密钥输入、少于两个选项的问题以及旧版 Gateway / API 照旧拒绝。

**Fast.** A Codex model whose catalog lists the `priority` service tier shows a Fast switch next
to its thinking level. Untouched, it shows the model's default: the configured `service_tier`
(`fast` is its legacy name for `priority`), else the catalog's, and sends nothing. On sends
`serviceTierForTurn: "priority"`; off sends `"default"` where Fast is the default and nothing
otherwise. Either way it applies to that Turn only, so nothing carries over to later Turns or
reaches the thread's or a terminal's tier. The Agent drops a tier the model does not declare and
records the tier the Turn runs with (requested, else the model's default) as `effectiveServiceTier`
before dispatch; the request (`requestedServiceTier`) restores the switch after refresh and survives
thinking-level and model changes where the model offers it.

**Codex 审批模式与 Fast。** Codex app-server 0.162.1+ 在输入框的 Harness 菜单中提供四档审批模式，下一条消息生效：
沿用本机设置、自动审批、完全访问、只读，对应 Codex 自己 `/permissions` 中的设置。模式在打开线程和每次 `turn/start` 时下发；
已加载的线程会保留上一轮的设置，所以在已有线程上切回“沿用本机设置”时，会读取本机默认设置并显式下发。只改变 Cohub 线程，
不改 `config.toml`。只读即 Codex 的只读沙盒，与 Codex 本身一样，规则预先允许的命令仍会执行。
未选择时保持原有行为；与平台只读冲突的模式会被拒绝。选择写入 turn meta，刷新后恢复，未发送的选择在刷新后保留，新对话不继承。
Runtime 不再支持已记录的模式时，需改选“沿用本机设置”才能继续发送。
Cohub 发起的 Turn 中，Codex 请求运行命令或修改文件时，网页输入框上方会出现审批卡（命令或文件、原因、工作目录），
可选允许、本对话内都允许（Codex 提供时）、拒绝；需要 `session.prompt.fullaccess` 权限，先到先得。30 分钟无人处理、
Turn 结束或被停止、Runtime 断开时一律拒绝；平台只读的 Turn 不出卡片、直接拒绝；旧版 Gateway / API 下仍立即拒绝。
Claude Code 接受 `--permission-prompt-tool stdio` 时（`--help` 不列出，Runtime 用 `initialize` 探测），Cohub 的 Turn 会带上它，
并按 `--permission-mode` 的可选值提供审批模式：未选择时与沿用本机设置相同（与选择器显示一致），不传 `--permission-mode`；自动审批为 `auto`；
完全访问为 `bypassPermissions`（root 下 Claude Code 自己会报错）；只读为 `plan` 加只读工具，权限请求直接拒绝。
Bash 的 `can_use_tool` 请求出“运行命令”卡，Edit / Write / MultiEdit / NotebookEdit 出“修改文件”卡；其他工具、过长无法完整显示的命令或路径、平台只读 Turn、
旧版 Gateway / API、已停止或超时的 Turn 直接拒绝。每个 Turn 都是新进程，“本对话内都允许”由 Runtime 按 Cohub 对话记住
（同一命令或文件路径；每个对话最多 200 条、最多 200 个对话，一天未用或 Runtime 重启后失效），不写 Claude Code 自己的设置。
不支持该参数的 Claude Code 不提供审批模式，行为不变；WorkBuddy 不提供审批模式。
模型目录声明 `priority` 档位时显示 Fast：未操作时显示模型默认档位（`config.toml` 的 `service_tier`，否则取目录默认值）且不发送；
开启时该 Turn 发送 `serviceTierForTurn: "priority"`，默认为 Fast 时关闭发送 `"default"`，否则不发送。只作用于该 Turn，不影响后续 Turn
或终端；生效档位记入 `effectiveServiceTier`。旧版 Codex 不提供这些选项。

**Realtime.** Previews of a Turn someone runs in a terminal stream from the control plane — Pi's
extension events, and for Codex the shared server's events (the Runtime joins every busy thread of
this project it hears about) — at most every 250 ms, sending only the messages that changed. A client
Cohub cannot reach is previewed from its file every 2 s, less often for a long file. A web stop is
pushed to the Runtime through the Gateway (the same stop channel the Agent uses); the Runtime asks for
running Turns' state once after reconnecting. A native Turn stays alive while its owner's Runtime holds
the Space's lease; there is no per-Turn heartbeat. Whether Cohub can stop a running Turn is updated as
its native client connects or leaves; one it cannot stop says to stop it in the terminal. A Turn no
client is linked to reports signs of life (its file growing) every few minutes; after 30 minutes of
silence it asks for attention, since a killed client writes no end record, and the user confirms the
stop. It is never guessed finished.

**Tool environment.** Tools find their Space, Session and Turn in `COHUB_SPACE_ID`,
`COHUB_SESSION_ID` and `COHUB_TURN_ID`, and the model in `COHUB_HARNESS`, `COHUB_MODEL_PROVIDER` and
`COHUB_MODEL_ID` (empty when unknown), as in a cloud Sandbox. A process Cohub starts for one Turn gets all
of them; a Claude Code process kept across Turns gets all but the Turn id, updated in place when the
model changes. A connected Pi runs many Turns, so the extension updates its process environment per
Turn, for web and terminal Turns alike, with the model Pi runs. A shared Codex thread carries all but the
Turn id in its thread config, applied when Cohub resumes it; while another client holds the thread open,
it keeps the values it was opened with. When a request names a Session but no Turn, the API fills in the Session's running
local Turn if it belongs to the caller's Runtime.

**实时面** 与持久化分开：Pi 通过扩展、共享 Codex 通过服务端事件逐 token 推送预览（每 250ms 至多一次，只发生变化的消息）；
无法连接的客户端按文件每 2 秒预览一次。停止请求由服务端经 Gateway 推送到 Runtime，不靠轮询；Runtime 只在重连后查询一次运行中 Turn 的状态。
Turn 的存活由 Runtime 连接租约判断，不再逐 Turn 心跳；未接入控制面的 Turn 静默 30 分钟后请用户确认停止，绝不猜测已结束。

**控制面。** Pi 通过自带扩展接入本机 socket，Web 可实时查看、停止终端 Turn，并向终端会话发送消息；
Cohub 启动的 Pi 加载同一扩展。未安装扩展时只读同步。Codex 0.156+ 经同意后使用官方共享 app-server，
终端 `codex` 默认连接同一服务，Web 与终端共同驱动同一线程；Cohub 从不重启或停止它。拒绝、版本过低或启动失败
统一降级：Cohub 的 Turn 使用私有 stdio app-server，终端会话只读同步。

A Turn Cohub starts writes its cloud Turn id into the native file (Pi `custom: cohub.turn` entry;
Codex `clientUserMessageId`; Claude Code prompt `uuid`), so the file proves which Turns are Cohub's and
they are never ingested twice; for CodeBuddy the ledger does (see above). A Session is continued in its native file only when that file ends at the Session head and a
live client (or Cohub itself) owns it; otherwise Cohub restores the archive or projects the Session
into a new file and never writes into a file a terminal holds.

**Import.** `runtime import` backfills conversations from before consent. The Runtime does the work;
the command plans, confirms and shows progress (conversations, Turns, bytes, estimate). Newest first,
four conversations at a time (`--concurrency` up to 8); live Turns are never starved. Ctrl-C pauses and
running it again continues; progress survives restarts because the server recognizes what it has.
`--dry-run`, `--harness`, `--session`, `--yes` and `--json` are supported. `up` offers the import on
first consent. Imported Turns carry `meta.nativeSync.origin = "local_import"` and their original times;
they appear as ordinary Chats.

**导入。** `runtime import` 在 Runtime 内执行，命令只负责规划、确认和显示进度；按最近优先、默认并发 4，
不挤占实时同步；Ctrl-C 暂停，再次运行继续，重启后也可继续且不重复。

Boundaries:
- Terminal Codex clients started with `-c`, `--search` or `--enable` run an embedded server and are
  not attached; their Turns still sync, read-only.
- Pi 1.0+ is driven through the extension. An older Pi, or a control socket that cannot listen,
  leaves Pi sessions read-only; `runtime status` and a Cohub Pi Turn say why.
- Pi without the extension cannot be stopped from the web; Pi's last Turn counts as ended when its
  extension reports it settled, or after 10 s of quiet following a reply that ended. One left mid-tool
  waits for its next record, or asks for attention after 30 minutes.
- A Codex Turn followed by another without its own end record (its client died) is recorded as interrupted.
- A Cohub Turn sent to a terminal Pi that is busy waits for the terminal's Turn to settle, then runs.
- A model or thinking level chosen on the web for a Turn in a live terminal session stays selected
  there, as if chosen in the terminal; a shared Codex thread keeps it the same way.
- Turn forks do **not** isolate workspace files; parallel branches may edit the same directory.
- `detach` pauses sync and live previews at once, for transcripts already tracked too; a Turn running
  then asks for attention if its end never arrives. A paused terminal file is not continued from the
  web. Nothing is deleted. `down` stops the Runtime, never a user's own clients.

Deploy the API before the updated CLI. No DB migration is needed. Earlier CLIs keep running Cohub Turns,
but their native sync is refused with "upgrade the Cohub CLI". Native sync state from those releases is
not carried over; sync starts afresh.
先部署 API，再更新 CLI；无需数据库迁移。旧版 CLI 仍可执行 Cohub Turn，但原生同步会被拒绝并提示升级；旧版原生同步状态不迁移，重新开始同步。

## Desktop app / 桌面应用

The macOS, Windows and Linux apps serve folders through the CLI they bundle, so a folder connected
in the app is an ordinary `runtime up -d` Runtime: `runtime status`, `logs` and `down` see
it from a terminal, and the app sees Runtimes a terminal started. Sign-in is shared too: the
app uses the CLI's session file. Choosing a folder uses the system dialog, followed by the same
consent `runtime up` asks for, so a new Space is only created once the folder can serve it; the
Runtime then starts with `--yes` (screen sharing stays off). A folder can also come from the system:
dropped on the Dock icon or opened from Finder, or from "Open in Cohub" in File Explorer. Each lands on
a new Space with that folder chosen, and asks the same consent. Folders the app connected and never disconnected reconnect
when it starts again (`~/.local/state/cohub/host/runtimes.json`); `runtime down` from anywhere
counts as a disconnect, and one since bound to another folder is forgotten rather than rebound.
Quitting the app leaves its Runtimes running, as closing a terminal leaves `up -d`; they run from
a per-version copy of the bundled CLI and sandboxd outside the app, so an update never stops or swaps their code, and a first connection downloads nothing. The menu bar (macOS), notification area (Windows) or the window's header bar menu (Linux) lists connected folders. Signing out from the app stops the account's Runtimes and keeps their folders for the next sign-in.

While work runs, the machine stays awake: sandboxd holds off idle sleep (`IOPMAssertion`,
`SetThreadExecutionState`) for as long as it serves requests or runs processes and for five minutes after,
and the supervisor reports Turns in a local Harness, which never reach sandboxd. Only idle sleep: the
display may sleep, and closing a lid still sleeps. It is on unless turned off in Settings → General
(`~/.config/cohub/runtime-preferences.json`), and it applies to Runtimes a terminal started too.

A GUI app starts with a minimal environment, so the CLI resolves Harnesses on the PATH of the
user's login shell. Cohub settings from that shell (`COHUB_*`, `ENV`) are never inherited.
See [Native host bridge](native-host-bridge.md#desktop) and `apps/desktop/README.md`.

macOS、Windows 与 Linux 桌面应用通过内置的 CLI 提供本地 Runtime：应用中连接的文件夹就是普通的 `runtime up -d`，终端的
`runtime status`、`logs`、`down` 都能看到它，应用也能看到终端启动的 Runtime；登录同样共享 CLI 的会话文件。
选择文件夹使用系统对话框，随后询问与 `runtime up` 相同的授权，确认后才创建 Space，再以 `--yes` 启动（不共享屏幕）。
文件夹也可来自系统：拖到 Dock 图标、从访达打开，或文件资源管理器的“在 Cohub 中打开”，都会进入新建 Space 并预选该文件夹，同样需要授权。应用连接且未断开的文件夹会在应用再次启动时重新连接；在任何地方执行 `runtime down` 都视为断开。
已改绑到其他文件夹的 Space 会被遗忘而不会改回。退出应用不会停止其 Runtime；Runtime 运行在应用外按版本复制的 CLI 中，更新应用不会停止或替换其代码。菜单栏（macOS）、通知区域（Windows）或窗口标题栏菜单（Linux）会列出已连接的文件夹。
应用内退出登录会停止该账号的 Runtime，文件夹保留到下次登录。任务运行期间 sandboxd 会阻止系统因闲置而休眠（屏幕仍可熄灭，合盖仍会休眠），结束五分钟后释放，可在“设置 → 通用”中关闭。
GUI 应用的环境变量很少，因此 CLI 会从用户的登录 Shell 解析 Harness 的 PATH，但不继承其中的 `COHUB_*` 与 `ENV`。

## Android device / Android 设备

The Android app serves folders of the phone the way `runtime up` serves directories: each folder is
bound to one Space for the signed-in account, and every enabled binding runs at once. The first
folder comes with a one-time notice of what connecting lets a Space do, before the system asks for
All files access. Any readable
folder can be chosen, including a whole storage volume; only `Android/data` and `Android/obb`, which
Android keeps private to other apps, are left out. Each binding runs the same pair the CLI supervises,
with no special path through the server:

- **Runtime connection** (`/runtime/relay`) declaring `harnesses: []`. With no local Harness the
  server never routes a Turn to the device; Turns run on the Cohub Harness and their tools reach the
  folder through the file bridge. The connection exists to hold the Space's Runtime lease.
- **File bridge**: `sandboxd --local --root <folder>`, the same binary cross-compiled for Android
  (`lib/<abi>/libcohub_sandboxd.so` in the APK, built with cgo so it resolves names through bionic).
  It runs managed, like under the CLI, except that lifecycle events come back on stderr
  (`COHUB_RUNTIME_CONTROL_FD=2`): a JVM child inherits only the standard streams.

Bindings follow the CLI's directory rules. Creating a Space *on this device* asks for a folder and
names the Space after it; a folder already linked to another Space can open that Space instead, or be
rebound to the new one. The Runtime popover connects, disconnects or changes a Space's folder. A
running folder or Space is never taken over: rebinding it is refused until it is disconnected. The app
asks for **All files access** first; one foreground service keeps every enabled folder connected in the
background and stops them all at sign-out. Folders the user never disconnected come back when the
system restarts the service, or when the app is next opened after a reboot, update or force stop;
until then they show as stopped. Like `runtime up`, nothing starts at boot. Turning All files access
off shows why a folder stopped; turning it back on brings the folder back. A network coming back
reconnects at once instead of waiting out a backoff.

All agent tools keep their meaning. File tools are fenced to the folder; `bash` runs as the app, like
the CLI runs as the OS user, and uses `sh` (Android's mksh with toybox) because the device has no bash;
`find` and `grep` use the bridge's built-in walker because it has no `fd` or `rg` (see
[Agent / Sandbox Runtime](agent-sandbox-runtime.md#optional-executables)). Platform, user and Mod files are mirrored into the app's
private storage like on a computer (see [Agent / Sandbox Runtime](agent-sandbox-runtime.md#local-sandbox-dial-out-mode)); their
scripts run through an interpreter such as `sh script.sh`, since Android does not execute files in app storage. `cohub` and `node` are on
its `PATH`: the APK carries this commit's CLI and Node built for Android (arm64 only), installed under
the app's no-backup files once per update; the CLI updates with the app, as npm is not there. Each binding costs what one
`runtime up` costs: a sandboxd process, its file watcher over the folder, and two long-lived
connections, so a narrower folder is cheaper to watch.

Android 应用像 `runtime up` 一样为手机上的文件夹提供本地 Runtime：每个文件夹为当前账号绑定一个 Space，所有已启用的绑定同时运行。
可以选择任意可读文件夹（包括整个存储卷），只排除 Android 对其他应用私有的 `Android/data` 和 `Android/obb`。每个绑定运行与 CLI
相同的两部分：声明 `harnesses: []` 的 Runtime 连接（只持有租约，Turn 由 Cohub Harness 执行），以及以该文件夹为根目录、为 Android
交叉编译的 sandboxd 文件桥（受管模式，生命周期事件改走 stderr）。绑定规则与 CLI 一致：新建 Space 时选择文件夹并以其命名；已关联的
文件夹可打开原 Space 或改绑；运行中的文件夹或 Space 不会被抢占。前台服务在后台保持所有绑定连接，退出登录时全部停止；未断开的绑定在服务被系统重启或下次打开应用时恢复，不随开机自启。
文件工具限定在文件夹内，`bash` 以应用身份运行并使用 `sh`，`find` / `grep` 在缺少 `fd` / `rg` 时使用内置实现。`PATH` 上有 APK 自带的 `cohub` 与 Node（仅 arm64），随应用更新。平台、用户与 Mod 文件同样镜像到应用私有存储，sandboxd 启动和退出时清空；其中的脚本需通过解释器运行（如 `sh script.sh`），Android 不执行应用存储里的文件。

### Screen sharing / 屏幕共享

A device Runtime can also give each Space it serves an agent screen of its own, where agents work in
apps in the background while the person keeps using the phone, and share the phone's own screen with
one Space: people watch and steer either from the web over WebRTC, and agents act on them in plans.
Both need Android 14 and phone control, set up once by pairing with Wireless debugging. See
[Displays](displays.md#android).

设备 Runtime 还可以为它服务的每个 Space 提供一块 Agent 自己的屏幕：Agent 在后台操作 App，人照常使用手机；也可以把手机自己的屏幕共享给一个 Space。
人在 Web 端通过 WebRTC 查看和操作，Agent 以计划（act）操作。两者都需要 Android 14 和“手机操作”，只需与无线调试配对一次。详见 [Displays](displays.md#android)。

On a computer, `cohub runtime up --display` shares its screen the same way (macOS, Windows, or Linux with
X11, GNOME or a wlroots-style Wayland compositor; asking first unless `--yes`), and `--display xvfb[:WxH]` gives a headless Linux machine a
virtual screen that programs started in the Space draw on.

在电脑上，`cohub runtime up --display` 以同样方式共享屏幕（macOS、Windows，或使用 X11、GNOME、niri / Sway / Hyprland 等 Wayland 合成器的 Linux；除非传入 `--yes`，否则会先询问），
`--display xvfb[:WxH]` 则为无界面的 Linux 机器启动一块虚拟屏，Space 中启动的程序都画在上面。

## Direct access / 本机直连

On the machine whose Runtime serves a Space, files and screens skip the API, gateway and relay.
sandboxd serves a private loopback API on an ephemeral `127.0.0.1` port: the same filesystem and
display RPCs the relay carries (`POST /rpc`), and file streams with ranges (`GET`/`PUT /files`). Its
token is generated per sandboxd process by the process that starts it (the CLI supervisor, or the
Android app), handed over in `COHUB_LOCAL_TOKEN`, removed from sandboxd's environment and never
inherited by processes it starts; the port comes back on the control pipe. Requests must name the
loopback host. Processes (`process.*`) and viewer sessions (`rtc.*`) are refused: they stay on the
Cohub pipeline, where Turns and Tasks record them.

- **CLI.** `cohub spaces files` and `cohub spaces displays` ask the Runtime of this account for its
  endpoint over the private control socket, only when it is ready. Uploads and downloads stream
  from disk without the API's size limits, and never through a proxy. `runtime status` shows `Direct`.
- **Desktop and Android.** The page calls `workspace.call` (`fs.*` only) through the host, and loads
  file URLs the host streams (`workspace.files`): `cohub-workspace://` on macOS, a same-origin
  `/__cohub/workspace/` path the server never serves on Windows and Android. Workspace files are
  untrusted, so they come with `Content-Security-Policy: sandbox`, and hosts on the app's origin
  refuse them as documents. The page never sees the token. Listings read this way are cached in
  IndexedDB like any others: through the API they would come from this same sandboxd. Uploads
  from the page stay on the API: an Android WebView cannot hand an intercepted request's body over.
- **Safety.** A request that never reached sandboxd (refused connection, a token rotated by a
  restart) goes to the API. Once delivered, a read may still fall back, but a mutation never retries:
  it can never run twice. Answers and errors match the API, since both use one mapping
  (`createSandboxSpaceFs` in `@cohub/protocol/fs`). Changes still reach every client and Space hooks
  through the watcher and the relay, as for any change in the folder.
- **Who.** Only the signed-in owner goes direct. A scoped execution token, an app session, or
  `COHUB_NO_DIRECT=1` keeps every request on the API, which enforces the scope.

在提供某个 Space 的那台机器上，文件和屏幕操作不再经过 API、Gateway 和中继。sandboxd 在本机回环地址的随机端口上提供私有 API：
与中继相同的文件和屏幕 RPC，以及支持 Range 的文件流。令牌由启动 sandboxd 的进程为每个进程单独生成，不会被它启动的进程继承；
进程和 RTC 观看会话仍走 Cohub 管线。请求未送达时回退到 API；已送达的写操作绝不重试。直连读到的列表与 API 一样写入 IndexedDB，二者的数据都来自同一个 sandboxd。
只有已登录的本人直连，带作用域的执行令牌、App 会话和 `COHUB_NO_DIRECT=1` 都走 API。

Publish sandboxd before the CLI that pins it: an older sandboxd reports no port, so clients keep the
API until the Runtime runs the new one. 先发布 sandboxd，再更新 CLI 的版本 pin。

## Remote file streaming / 远程文件流

For signed-in users, audio, video and files over the 10 MiB inline limit get two-hour URLs bound to one file version. The browser or phone requests byte ranges directly. The API pulls at most 1 MiB at a time through `fs.readChunk`; the authenticated download endpoint and preview host use the same reader. A version change interrupts the transfer. Older Runtimes without `fs.stat.readVersion` still support bounded inline reads but need an update and restart for large downloads.

远程访问时，音视频和超过 10 MiB 的文件使用绑定单个文件版本的临时链接，有效期两小时。浏览器或手机可按需请求字节范围，API 每次从本机读取最多 1 MiB。文件发生变化时中断传输，避免拼接不同版本。旧版 Runtime 仍可读取小文件；下载大文件需要更新并重启 Runtime。

## Lifecycle / 生命周期

Foreground and detached startup share one supervisor. Readiness requires both the
Harness registration and the file bridge. Network failures retry indefinitely with
bounded, jittered backoff; transient credential refresh errors do not terminate the Runtime.
The supervisor restarts a failed bridge without restarting model/tool work. A new login
must match the original account. Protocol, permission and persistent lease conflicts
fail explicitly rather than stealing another Runtime.

Sandbox status reports serialize on the existing database row. Ready checks the current
file-bridge lease while holding that lock; stopped checks the recorded connection identity.
No additional persistent counter or clock ordering is needed. A lease lookup failure leaves
the stored state untouched, while live availability continues to follow the expiring lease.

Sandbox 状态上报按数据库行串行处理：就绪状态核验当前文件桥接租约，停止状态核验连接身份。
不增加永久计数器，也不依赖机器时钟排序；租约查询失败时不覆盖已有记录，实时可用性仍由租约决定。

`up -d` detaches from the terminal, not from supervision. It returns the Space link,
directory, PID and log directory. After 30 seconds without readiness, it returns the
actual starting/reconnecting state with exit code 2; the background process keeps trying.
A compatible existing instance is reused. `down` uses private authenticated local IPC,
not an unchecked PID signal. It refuses unconfirmed work unless `--yes` is supplied;
this only stops the process, never resolves an uncertain server-side turn.

前台与后台共用监督器；两条连接均成功才显示就绪。后台启动未就绪时如实返回状态，
进程继续重试。`down --yes` 允许停止包含未确认执行的进程，但不代替服务端的停止确认。

A background Runtime moves to a newer CLI without disconnecting. It notices a newer install of
its own CLI (the self-update, unless `COHUB_CLI_AUTO_UPDATE=0`), or is asked by a newer
`cohub runtime up` or desktop app, and waits until it is idle: no Turn, native run, background work a kept process holds, history
import, command run through the file bridge, unconfirmed result or on-request screen share. It then starts the newer CLI's
`runtime up`, which prepares sandboxd and Harnesses while the old process keeps serving. Only then
does the old process yield: the Gateway acknowledges `runtime.handoff` and keeps the lease
(and the file bridge's ready state) for `RUNTIME_HANDOFF_GRACE_MS`, the old process keeps its
control socket until the new one owns the instance, and the new one reconnects with the same
Runtime id. The Space, desktop and `runtime status` never see it offline; a Turn dispatched in
between retries for up to 10 seconds while the new connection registers. A Runtime stopped meanwhile stays stopped, also when the stop arrives mid-handoff.
If the successor exits before serving, the old version resumes the same Runtime id, without sharing the screen, and does not retry that version automatically. A
foreground Runtime is never replaced; restart it in its terminal.

后台 Runtime 可在不断线的情况下升级到新版 CLI：发现本机已安装更新（自更新，`COHUB_CLI_AUTO_UPDATE=0`
可关闭），或由新版 `runtime up`、桌面应用请求后，等到空闲（无 Turn、原生运行、历史导入、文件桥命令、未确认结果或按需屏幕共享）
再启动新版 `runtime up`。新进程准备完毕后旧进程才让出：Gateway 确认 `runtime.handoff` 并在宽限期内保留租约，
旧进程保持控制套接字直到新进程接管，新进程以相同 Runtime id 重连。期间被停止的 Runtime 保持停止。新进程未就绪即退出时，
旧版本以同一 id 恢复（不自动共享屏幕），且不再自动尝试该版本。前台 Runtime 不会被替换。

`status` and `logs` use the directory binding, never silently fall back to Home.
Local status and diagnostics remain available when the server cannot be reached.

The new sandboxd accepts refreshed credentials on an inherited private pipe and emits
structured lifecycle events on a separate pipe. **Release Gateway/API first, then publish
sandboxd and update the CLI binary pin only after its CDN artifacts exist.** The current
published binary remains supported: readiness is checked through the API and an exited
bridge is restarted with fresh credentials. It cannot use the new managed-pipe behavior
until the updated binary is published (or selected with `COHUB_SANDBOXD_BIN`).

新 sandboxd 发布前保留兼容路径，不修改为尚未发布的版本号。后台运行不承诺开机自启；
OS 级托管属于后续阶段。断网或服务端重启不会中止本地任务：任务继续执行，重连后从断点续传。

Opening the local model picker shows the existing catalog immediately and asks the connected Runtime to rediscover just that Harness. Multiple clients opening the same picker within 30 seconds share a refresh; a change reaches them through `space.runtime.changed`. `cohub runtime refresh-models codex` requests the same background refresh and exits nonzero if unavailable. Older Runtimes continue using their published catalog.

打开本地模型选择器会先显示现有列表，再后台刷新当前 Harness。同一连接、同一 Harness 在 30 秒内只刷新一次，列表变化会同步给其他客户端。`cohub runtime refresh-models codex` 发起相同请求，不可用时以非零状态退出。旧版 Runtime 仍使用已发布的列表。

Web reuses the shared model selector for local catalogs. The Runtime publishes each Harness's
default model (Codex `config.model` or its catalog default; Pi's current model) and default
thinking level (Codex configured or model effort; Pi's level for its default model), so the composer always
shows, and sends, a concrete model and level. A Session restores the model and level last
requested for that Harness; a model the Runtime no longer offers falls back to the default.
Pi/Codex model rows expose thinking levels declared by the local Harness, and Codex `none`
maps to Cohub `off`. Models without a level choice send none. Codex's picker-visible `model/list`
is used for all providers, including custom providers without `model_catalog_json`; the
configured model is retained as a fallback when absent from the list, without guessed reasoning
capabilities. Older Runtime catalogs remain supported. Deploy the updated services and Web,
then update and restart the CLI Runtime to refresh its catalog.
The header distinguishes ready, limited, offline and stale/unknown status. Runtime lifecycle
changes invalidate the existing status cache over the shared realtime room; old snapshots
may populate labels/models, never authorize a local turn.

## Diagnostics

The Runtime writes redacted, ordered JSONL diagnostics under
`~/.local/state/cohub/runtime/<space-id>/diagnostics/`. Network, WebSocket,
Harness, archive and sandboxd lifecycle failures include `runtimeId`,
`connectionId`, `requestId`, `sessionId` / `turnId`, and when available the
server `traceparent` / `traceId`.

```bash
cohub runtime logs --space <space-id>
cohub runtime logs --space <space-id> --follow
cohub runtime logs --space <space-id> --level debug --json
```

Foreground output shows lifecycle changes and redacted warnings/errors, coalescing repeated
failures without suppressing file diagnostics. `--verbose` includes detailed terminal events.
JSON results go to stdout; progress and warnings go to stderr. 前台直接提示断连、恢复及错误，
完整诊断保留在本地；后台退出终端后请使用 `logs --follow` 查看。

Diagnostics stay on the local machine and are never uploaded automatically. Use
`runtime logs` or `runtime logs --json` to inspect or export them. Prompts, tool
arguments, file contents and credentials are not recorded.

## Shared Pipeline

```text
API prompt -> BullMQ -> Session lock -> Harness dispatch
                                      |-- Cohub runtime
                                      `-- Gateway WS -> Pi extension / Codex app-server (shared or private)

Harness events -> Agent sendOutput -> existing snapshot / patch -> Web / SDK
Harness messages -> existing persistence / finalize -> DB / realtime
Local native file -> ingest over Runtime WS -> ordinary Chats / Turns
Local native session -> durable segments -> CLI presigned PUT -> object storage
Archive metadata -> API confirmation -> turn.harnessIndex
Object storage -> CLI presigned GET -> verified native restore
Cloud native session <- DB context (no harness archive)
```

Managed execution has no HTTP polling/claim/result endpoints. Native ingest travels on the Runtime
WebSocket (`runtime.native`: `ingest`, `known`, `progress`, `status`); stops arrive as `runtime.native.stop`
pushes. It never dispatches or replays model/tool work.
The outbound managed connection uses `/runtime/relay`; internal Agent peers use `/internal/runtime-relay/:spaceId`.
The existing workspace relay remains responsible for files and processes.

The same Session lock and queue serialize Cloud and Local execution. At claim time,
all runnable queued follow-ups form one ordered batch, regardless of author or requested Harness.
The final turn owns execution: its Harness, model, thinking and supported configuration are selected.
Execution uses the owner's authorization; author permissions are never combined. A read-only request
anywhere in the batch makes the entire batch read-only (Pi rejects this before dispatch).

Each source turn/message and its author, requested Harness and original content remain intact.
Earlier turns point to the owner through `mergedIntoTurnId`. Local adapters receive the batch content
verbatim: no prefixes, ordinals, separators, explanations or internal user/turn/message IDs are added
to prompt text. Platform-side one-shot expansion still applies at submission — prompt templates
(`/name args`) expand everywhere; project-scoped skills expand with workspace-relative locations,
while skills the platform does not know pass through verbatim so a Harness' local skill files can
serve them. Direct `!` shell commands execute on the Cohub sandbox only and pass through verbatim
to Local Harnesses.
Representable blocks and tool pairing are preserved; URL images, system notes and unknown blocks are dropped from
the model input, never described in text, and their durable copy stays in the platform. Only the existing system
prompt builder may author platform instructions. Streaming, results, usage and native archive references
belong to the owner. Local tools still run as the Runtime host's OS user; local usage is not charged as a Cloud turn.

Steer/direct shell commands remain single-turn; direct-generation barriers remain unchanged.
New follow-ups arriving after a claim wait for the next batch. An unavailable owner Harness fails explicitly,
never silently switches executor. Recovery reconstructs the persisted claim and only re-delivers saved results;
it does not collect new queued inputs or replay models/tools.

## Resume

- The first head response includes a ready archive reference when available, avoiding an extra cold-resume round trip.
- A missing or outdated projection requests history over the same WS connection.
- Same-Harness native files are validated and reused while the Harness itself can resume them: Claude Code
  and WorkBuddy only from a non-empty file under their current config root's `projects`, Cursor while it still stores the chat.
  Otherwise, such as after a `CLAUDE_CONFIG_DIR` switch, a matching archive restores the file under the
  current root, or history is projected again. Pi and Codex handoffs write durable messages into a native session file
  (for Codex a legacy-history rollout that `thread/resume` loads), and both compact long history themselves.
- Codex paginated threads depend on a private SQLite index. Archive import creates
  a separate legacy-history projection and uses native `thread/fork(path)`;
  the original archive and thread are preserved. The private database is never uploaded.
- Cloud uses the same history reader, including fork segments and compaction
  boundaries. History reconstruction never executes old tools.

Local bookkeeping is under `~/.local/state/cohub/runtime/<space-id>`; native
credentials and configuration remain in the original Harness locations. Existing
files are not overwritten when they contain unconfirmed or externally modified
history. Native segments reuse the existing turn storage bucket and signing path, without setting object ACLs.
Access control follows the bucket policy; only short-lived, authorized PUT/GET URLs are issued by the API.
API, Gateway and Agent never proxy archive bytes.

## Runtime Recovery

Recovery is event-driven and Session-scoped. The local Runtime streams every pending
`sessionId` / `turnId` identity in bounded batches after it connects; Gateway peer disconnects and Agent
transport uncertainty also enqueue reconciliation for that Session. Recovery takes the
Session lock, validates the active owner and reconstructs its persisted batch before
reading a saved result. There is no periodic database scan. `turn.recover` is internal
and reads saved results only, without starting Harnesses or replaying tools. Recovery
does not depend on the original WebSocket request ID. A Runtime still running the Turn answers
`turn.running`: the Session leaves attention, recovery waits for the result, and stopping the Turn
works as usual.

```bash
cohub runtime status --space <space-id>
```

There is no public recovery command. Space headers show connection status; an affected
Chat exposes explicit stop confirmation only when its active local execution is uncertain,
requiring `sandbox.manage`. Confirmation is bound to that Session, active turn and recovery
revision; newer executions are never included. Original turn input, committed
messages, native files and result receipts are retained. A durable resolution note
records that prior effects remain unknown; late results cannot replace this terminal
state. The native file of a confirmed-stopped Turn is not continued; the next Turn restores or
projects the Session instead.

A receipt never blocks a Harness permanently: once the server reports its Turn as terminal, the
receipt is released. A receipt whose result was lost is rebuilt from the native file, found by the
Turn's Cohub marker; an unfinished or interrupted Turn is never guessed complete. Only Turns the
server still considers active require explicit confirmation. Native files are never deleted.

A dispatched Turn is marked before preparation, and its receipt replaces the mark right before its prompt is
sent. The mark lives beside the receipts, where an earlier Runtime version never reads it. A Runtime lost in
between has proof that nothing ran: recovery answers `notStarted`, and
the Turn simply fails without asking for a stop confirmation, so its message can be sent again, and
`runtime down` is not held by it. A Turn that fails before it starts drops its mark once the failure is sent. Without the mark the outcome stays unknown, as before. The receipt also records the process group of a
harness Cohub started (not on Windows). A harness a lost Runtime left running finishes on its own; once a
manager confirms the stop, the group is stopped (at the latest by the Session's next Turn), but only while its leader is
provably the recorded process: still running and started no later than the record, in the same boot. A group
whose leader has exited, or whose id may have been reused, is left alone.

A dropped connection has 60 seconds to come back, counted anew once a reconnected link has held for
a heartbeat. After that, transport uncertainty is surfaced on the active Session. Reconnect and
bounded queue retries can still recover a saved result; an explicit missing-result response
keeps the Session in attention until Runtime reconnects or a manager confirms it stopped.
Never infer that a disconnected execution has stopped.

### Delivery

Live, resumed and recovered Turns share one path. The Runtime appends every finished message to the Turn's
journal (`journals/<turn-id>.jsonl`, beside its small receipt) and sends from there, so neither a lost
connection nor a lost process loses it. Only a journal that holds `turn.end` is a result: after a crash the
finished messages are still delivered, and the Turn stays unconfirmed. If the native file later shows the Turn's
end, only what the journal lacks is appended, under new ordinals.

- **Resume.** `turn.start` and `turn.recover` carry `persistedOrdinals`, the messages the server already has. The
  Runtime sends only the others; a set rather than a position, because Codex can finish messages out of order.
- **Flow control.** The server answers each persisted message with `turn.committed`. The Runtime keeps at most 4 MiB
  unconfirmed, so a large result never fills a send buffer or delays heartbeats and other Turns.
- **Deadlines** follow progress: a recovery waits 8 seconds for the next event, not for the whole result.
- **Streaming** is best effort. A stream that joins late, or fell behind a slow link, continues from a snapshot of the
  messages being written.
- **Isolation.** Losing one request's server side (`turn.detach`) never stops the local Turn or the connection it shares.
- **Settling.** When a manager confirms a stop, or a Runtime reports a Turn the server already finished, the server
  answers `runtime.turn.settled`. A finished Turn's receipt is released. A confirmed stop also ends the local process;
  its result stays on the machine until the Session's next Turn, no longer reported and no longer holding `runtime down`
  or a background update.

A Runtime announces this with `client.durableDelivery`; older Runtimes and servers keep replaying whole results.
A single message over 32 MiB cannot be delivered: the Turn asks for attention and the message stays on the machine.
Release Gateway first, then Agent, then the CLI.

实时、续传和恢复共用一条发送路径：每条完成的消息先写入该 Turn 的日志，再从日志发送。服务端告知已落库的消息，
Runtime 只补发缺少的部分，并逐条确认，未确认数据最多 4 MiB。断线后从断点继续，半条消息以快照接续；
确认停止会同时终止本地进程，且不再上报。

## Boundaries

- A Turn sent to a live terminal client runs in that process. Otherwise Cohub starts a Pi (or a
  private Codex app-server) for the Turn; in-process PTY handles and background terminals do not
  survive between such Turns. A shared Codex app-server keeps its threads loaded across Turns.
- Verified with Pi 1.0.0 and 1.10.0 and Codex 0.156.1; approval modes and Fast with Codex 0.162.1 and 0.166.0 (0.156.1 hides them). Codex rollout-path recovery is an upstream
  experimental API; incompatible versions fail explicitly.
- Cohub never grants an escalation by itself: Codex and Claude Code approvals are answered on a web
  card or with `cohub spaces sessions approvals decide` by a person (or by the Harness's own
  reviewer in Auto approval) and declined when nobody
  answers; Allow for this chat only repeats a person's answer. Pi
  read-only execution is rejected because it cannot enforce the requested limit.
- Unknown execution outcomes remain active and block automatic takeover. Local
  unconfirmed state requires reconciliation; it is not silently discarded or replayed.
- Completed results are durably checkpointed locally before delivery. A lost
  acknowledgement can replay that result, never the model or its tools. Only the
  latest result per Session/Harness is retained, avoiding an unbounded local outbox.
- Cloud turns do not write `harnessIndex` or upload native files. Missing Cloud files
  rebuild from DB messages and compaction boundaries; cached handles use lightweight revisions.
- Local turns capture immutable raw-byte segments (up to 4 MiB each) into a durable outbox.
  A verified unchanged prefix extends the prior version; truncation or any prefix rewrite starts
  a new baseline. Each turn stores only its parent reference and new segments, not the whole list.
- Uploads retry every 10 seconds while Runtime is running, including after restart with no new turn.
  Model-result ACK and archive confirmation are independent. `runtime status` reports `pendingLocalArchives`;
  Web shows pending/ready/unavailable archive state. A failed capture costs only cross-machine native
  resume; the next settled Turn captures the file again, since every version is a prefix of the next.
- Confirmation validates authorization, parent identity, contiguous offsets, object lengths and storage-verified MD5.
  Restoration verifies every SHA-256 and every version digest before atomically publishing a new file.
  Only ready, valid indexes are offered for native recovery. Pending, failed or invalid indexes use DB history.
  If download or import fails, CLI logs a warning and requests DB history once before starting a new Harness projection;
  this is reported as a handoff, never a successful native restore. Cancellation and unconfirmed local execution still block continuation.
- One claim is bounded by message count and estimated input bytes, and the protocol enforces the same
  message cap. A larger queue splits into consecutive batches instead of failing after turns were merged.
- Metadata requests are bounded to 256 new segments per version (at most 1 GiB of newly captured bytes).
  Limits fail explicitly and preserve original files. No object GC or lifecycle changes are made by the code.
  Lifecycle policies must retain old segments for as long as any supported recovery version references them.
- Final local messages and terminal Turn state commit atomically. Realtime,
  postprocessing and bound external channels are best effort; durable Session data remains
  authoritative and reloadable when a notification fails.
- Messages keep the provider of the endpoint that served them, since replaying signed thinking
  depends on it. Claude Code resolves it once from the env it runs with (settings `env` over the
  Runtime's own, unless `CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST` is set): the `ANTHROPIC_BASE_URL` host,
  `gateway` for a discovered or unparsable one, otherwise `anthropic`; the same value decides which
  history thinking a Turn replays. Its catalog keeps naming models by the Runtime's own
  `ANTHROPIC_BASE_URL`, since Sessions pin a model by that name. Messages also record the hostname
  the Harness's own config routes them to: Claude Code's `ANTHROPIC_BASE_URL` (none once a cloud
  provider such as Bedrock is switched on), Codex's `openai_base_url` or provider `base_url`, Pi's
  `models.json` provider `baseUrl` and WorkBuddy's `models.json` model `url`. Cursor and Antigravity
  call only their own services and record their own provider and no host.
- A transcript-synced Turn that a Cohub-run process wrote on its own, such as a wake-up after
  background work or a subagent's thread, takes that process's provider and host when it started
  while the process ran; a typed prompt never does, since a terminal may have resumed the file. The
  Runtime remembers this for at least an hour after the process closes, and not across a restart; a
  Turn synced after that records none. Any other transcript-synced Turn records a host
  only from settings unchanged since it started, and imported history never. A terminal's own
  environment is invisible, so its Claude Code Turns keep no provider, and a cloud provider switched
  on only in the shell is still attributed to the settings' `ANTHROPIC_BASE_URL`. A lookup that fails
  or takes over a second records nothing and never fails the Turn. Hourly usage keeps
  both under credential `user`, masked in public views as [model credentials](model-credentials.md#billing-and-usage)
  describes. The [model usage](model-usage.md) backfill rebuilds history recorded as `local` before
  migration `0090` from its messages, restoring the reported provider. Usage jobs that run on a worker mismatched with migration
  `0089` or `0090` fail unclaimed; re-drive them with `scripts/requeue-unaggregated-usage.ts`.

## Verification

```bash
pnpm --filter @cohub/protocol test
pnpm --filter @cohub/agent test
pnpm --filter @cohub/api test
pnpm --filter @neta-art/cohub-cli test
pnpm --filter @neta-art/cohub-cli test:runtime
```

`test:runtime` uses loopback WebSockets and fixture RPC processes, never real
accounts or model requests. Database tests run against an in-memory PGlite and
never connect to production. Apply `0065_runtime_harness_index` before deploying
services that read `harness_index`. Native object prefixes must remain private, including through any CDN origin authorization;
verify signed PUT/GET, create-only writes and single-PUT MD5/ETag behavior against the configured storage before release.
No production-bucket writes are performed by the automated tests.
Deploy Worker, API, Gateway and every Agent instance
before enabling the updated Web/CLI. Worker must understand local usage before local
results arrive, so they cannot be charged as cloud executions.

Claude Code's stream-json output is replayed from frames a real CLI printed against a deterministic
loopback model (`tests/fixtures/replay/claude.ndjson`), so a change in what the CLI prints fails a test.
Re-record after upgrading the CLI, passing the Claude Code binary itself (for a native install,
`~/.local/share/claude/versions/<version>`). The recorder refuses a script, since a wrapper may route
requests to a real account, and fails when the loopback model receives nothing:

```bash
pnpm --filter @neta-art/cohub-cli record:claude-replay ~/.local/share/claude/versions/<version>
```

The Android smoke test runs host builds of sandboxd the way the app starts them (managed, control
events on stderr), two folders side by side behind the real gateway relay, with no bash, rg or fd on
PATH and folders laid out like shared storage, then drives `find`, `grep`, `read`, `bash`, file moves,
the folder fence, and a screen shared from a provider socket like the app's, through the agent's
sandbox client. It needs Go and touches only a temporary directory.

```bash
pnpm exec tsx scripts/android/runtime-smoke.mts
```

The native smoke test drives real Pi and Codex binaries with isolated homes and a deterministic
loopback model: a Cohub Turn in a Pi Cohub starts; a terminal Pi syncing with live preview; a web
prompt and a web stop reaching that terminal Pi; the same through Codex's shared app-server with a
second client as the terminal; and the private app-server fallback. It reads no credentials and
contacts no Cohub server. 原生冒烟测试使用真实 Pi / Codex、隔离目录与本地模型桩，不读取凭证、不连接服务端。

```bash
COHUB_NATIVE_PI_BIN=$(which pi) \
COHUB_NATIVE_CODEX_BIN=/path/to/codex \
pnpm --filter @neta-art/cohub-cli test:runtime:native
```
