# @neta-art/cohub-cli

## 11.0.0

### Major Changes

- 5100ef7: Sandbox hibernation no longer accepts `never` on Space creation or update. Set `autoDestroy` to `{ mode: "idle", ttlSeconds }` or use `--idle-ttl <seconds>` instead. Existing Spaces keep `never` until you set an idle timeout. Omit `autoDestroy` when updating other settings.

### Minor Changes

- 75a4171: Add resumable direct uploads, cancellable draft attachment staging, shared concurrency limits and recoverable Space file imports to the SDK and CLI. Existing single-PUT clients remain supported.

### Patch Changes

- Updated dependencies [ec1d945]
- Updated dependencies [75a4171]
- Updated dependencies [5100ef7]
  - @neta-art/cohub@14.0.0

## 10.64.0

### Minor Changes

- e407529: Prevent overwrites with `space.files.write({ ..., exclusive: true })` or `cohub spaces files write --exclusive`. Prevent duplicate sessions with `space.sessions.create({ creationKey })` or `cohub spaces sessions create --creation-key`. Both return 409 on conflict.
- fc708d6: View delivered gifts and Space funding with `user.contributions()`, `space.wallet.contributions()` and `contributionHistory()` or `cohub me contributions` and `cohub spaces wallet contributions`.

### Patch Changes

- ec8f9c2: Show the target Space and original request ID when confirming a wallet recharge or retrying an uncertain checkout.
- Updated dependencies [e407529]
- Updated dependencies [fc708d6]
- Updated dependencies [785a358]
  - @neta-art/cohub@13.61.0

## 10.63.0

### Minor Changes

- 04f3f5b: Machines automatically import and sync local Harness chats in folders they serve for their owner, including existing Spaces after restart. Members with chat access can see this history. Use `cohub machine import -s <space>` to retry a missing chat and `cohub runtime status -s <space>` to check progress.

### Patch Changes

- Updated dependencies [04f3f5b]
  - @neta-art/cohub@13.60.0

## 10.62.1

### Patch Changes

- bc13c92: Download sandboxd v2.145.0.

## 10.62.0

### Minor Changes

- efc67b0: Prefill Ask answers with `defaults` and request live feedback from `onChange` hooks using `session.changeAsk()` or `cohub ask change`. Generation hooks can modify the request before admission; `generationEstimateRequest()` prepares a media-safe cost estimate. Ask 支持预填答案与提交前的动态反馈，生成 Hook 可调整请求并通过 SDK 预估费用。
- 9948eba: Add Feishu approval capabilities and mark owner-only actions in the connection catalog. `feishuScopeImport` includes approval permissions only when explicitly requested.

### Patch Changes

- 47dce3a: Inherit the user's login shell environment and put `cohub` on `PATH` when starting a machine's `sandboxd` service, so commands run on a machine see the same tools and environment variables as a local terminal.
- Updated dependencies [efc67b0]
- Updated dependencies [d508b66]
- Updated dependencies [fb620e8]
- Updated dependencies [9948eba]
- Updated dependencies [10cb573]
- Updated dependencies [7d0a11c]
- Updated dependencies [b6691cf]
  - @neta-art/cohub@13.59.0

## 10.61.0

### Minor Changes

- 9773e5f: Read and patch namespaced public and private profile fields with `user.getMetadata`, `user.updateMetadata` or `cohub profile metadata`. Request a public namespace with `users.getByUsername(username, { metadata })` or `cohub profile get --metadata`. 支持按命名空间读写用户公开资料和私有偏好，公开主页可按需查询扩展字段。

### Patch Changes

- 68e441f: Download sandboxd v2.144.1.
- Updated dependencies [9773e5f]
  - @neta-art/cohub@13.58.0

## 10.60.0

### Minor Changes

- ab4372f: Prompt and generation hooks can remember per-person chat choices and read layered `.cohub/hook-preferences.json` defaults. Inspect and reset your saved choices in chat statistics, `session.hookSettings()` / `session.clearHookState(revision)`, or `cohub spaces sessions hook-settings`. 消息和生成 Hook 可在对话中分别记住每个人的选择，并读取多层文件偏好。可在对话统计、SDK 或 CLI 中查看和重置自己的选择。

### Patch Changes

- Updated dependencies [ab4372f]
  - @neta-art/cohub@13.57.0

## 10.59.2

### Patch Changes

- Updated dependencies [0b1376e]
  - @neta-art/cohub@13.56.1

## 10.59.1

### Patch Changes

- fbf3312: Download sandboxd v2.144.0.

## 10.59.0

### Minor Changes

- baf5f98: `cohub boards inspect --animation <id>` checks a whole animation without drawing it and lists cropped text, tracks that snap when they take over, jumps, loop seams, fast flashing, overlaps and low contrast, each with its time; it used to measure time 0 only, which `--at 0` still does. `boards export --sheet` draws many moments in one image, and `--patch` on `inspect`, `export` and `simulate` previews a change without saving it. `cohub boards inspect --animation <id>` 现在会在不绘制画面的情况下检查整段动画，列出被裁切的文字、轨道接管时的跳变、瞬移、循环接缝、频闪、重叠和低对比度，并附上时间；此前它只测量第 0 毫秒，如需此行为请使用 `--at 0`。`boards export --sheet` 可把多个时刻画进一张图；`inspect`、`export` 和 `simulate` 的 `--patch` 可在不保存的情况下预览改动。
- 65d7248: A Feishu connection action that Feishu refuses now fails with `connection_provider_rejected` (400) instead of a 502, and its error body carries `upstream` with Feishu's `code`, `message` and `logId`. `cohub connections run` prints the log ID, and names Cloudflare errors with their ray ID. A Feishu message's `content` string must be a JSON object. 飞书拒绝连接动作时，现在返回 `connection_provider_rejected`（400）而不是 502，错误内容新增 `upstream`，包含飞书的 `code`、`message` 和 `logId`。`cohub connections run` 会显示日志 ID，遇到 Cloudflare 错误时显示其名称和 ray ID。飞书消息的 `content` 为字符串时必须是 JSON 对象。
- 1866423: Discord channels can declare message context menu commands with `type: "message"` in `config.commands`. Both slash and message commands support `nameLocalizations` and report the invoker's `locale`. Message commands include `targetMessage`, and `reply_command` can suppress link previews with `suppressEmbeds`. Discord 渠道可在 `config.commands` 中用 `type: "message"` 声明消息右键命令。斜杠命令和消息命令均支持 `nameLocalizations`，并提供调用者的 `locale`。消息命令包含 `targetMessage`，`reply_command` 可用 `suppressEmbeds` 隐藏链接预览。
- d12b6df: A shared screen holds up better on a slow connection: it now lowers the frame rate and then the resolution before it breaks into blocks, and a picture that stops moving turns sharp. The viewer has a **Picture quality** menu with **Automatic**, **Sharpness first** and **Smoothness first**; in the SDK it is `setQuality` on a display connection. 网络较慢时，共享屏幕的画面更稳定：现在会先降低帧率、再降低分辨率，明显减少马赛克；画面静止后会变清晰。查看器新增 **画质** 菜单，可选 **自动**、**画质优先** 和 **速度优先**；SDK 中对应显示连接的 `setQuality`。

### Patch Changes

- 825f2c6: The Board transport's `next()` now plays on from a pause marker instead of skipping to the following one, lands on the next pause while playing, and its snapshot has `held`. A stage's `safeRect` now also places the shot of a level animation camera. `cohub boards export` no longer needs `ffprobe` to add sound to a video. 画板播放控制的 `next()` 停在暂停标记时会继续播放，不再直接跳到下一个；播放中则停到下一个暂停标记，快照新增 `held`。舞台的 `safeRect` 现在也用于放置水平视角的动画镜头。`cohub boards export` 导出带声音的视频时不再需要 `ffprobe`。
- f22faf0: Videos from `cohub boards export` now carry BT.709 colors, so they match the Board in players, and clips that sound together no longer clip where they add up. `cohub boards export` 导出的视频现在带有 BT.709 色彩信息，播放颜色与画板一致；多个片段同时发声时，叠加后不再削波。
- fd79d11: Watching a machine's or a Space's screen connects directly on more networks: the machine now lets the viewer send first, since some routers block a path for good otherwise. The machine's log says whenever the path changes. 查看机器或 Space 的屏幕时，更多网络可以直连：机器现在等观看端先发包，否则有些路由器会一直拦截这条路径。机器日志会记录每次路径切换。
- Updated dependencies [825f2c6]
- Updated dependencies [baf5f98]
- Updated dependencies [65d7248]
- Updated dependencies [1866423]
- Updated dependencies [4e52db9]
- Updated dependencies [fe19126]
- Updated dependencies [d12b6df]
  - @neta-art/cohub@13.56.0

## 10.58.1

### Patch Changes

- 281f917: Download sandboxd v2.143.0.

## 10.58.0

### Minor Changes

- 03c453e: `machines.connectDisplay()` opens a live view of your machine's screen: the picture starts at once through the relay, moves to WebRTC video (direct where the networks allow it), and falls back to the relay when video is lost. Update Cohub on the computer to use it. `machines.connectDisplay()` 可打开机器屏幕的实时画面：先经中继立即出图，再切换为 WebRTC 视频（网络允许时直连），视频中断时自动退回中继。需要在那台电脑上更新 Cohub。
- 6034738: Ports on your machine now open as a public tunnel: each has a fixed address that anyone can open, without signing in, until you close the port. Every HTTP method, cookies, uploads, streaming, redirects and WebSockets work. Ports you allowed before become public once the machine runs this version, so close any that should not be.
  
  机器上的端口现在是公网 tunnel：每个端口有固定网址，任何人都能直接访问，无需登录，直到你关闭该端口。支持所有 HTTP 方法、Cookie、上传、流式响应、重定向和 WebSocket。之前允许的端口在机器更新到此版本后也会公开，请关闭不应公开的端口。
- ebce397: `client.models.list()`, `listMultimodal()` and `listDecision()` work without a token and return the public platform catalog. `cohub models ls` and `cohub models show` work signed out and list the public platform catalog. `GET /api/models` no longer returns connection fields such as `api`, `baseUrl`, `headers` and `compat` for LLM models. `client.models.list()`、`listMultimodal()` 和 `listDecision()` 无需 token 即可返回平台公开目录。未登录也能使用 `cohub models ls` 和 `cohub models show` 查看平台公开目录。`GET /api/models` 的 LLM 模型不再返回 `api`、`baseUrl`、`headers`、`compat` 等连接字段。
- d64f6c2: `client.billing.getBalanceActivities()` returns `model`, `pricing` (list price, multiplier and quota) and `counterparty` on each activity, so clients no longer parse `description`. `cohub me billing-activity` shows the model with its list price and discount instead of the raw pricing suffix. `client.billing.getBalanceActivities()` 的每条流水新增 `model`、`pricing`（原价、倍率与配额）和 `counterparty`，客户端无需再解析 `description`。`cohub me billing-activity` 改为显示模型及其原价与折扣，不再露出原始定价后缀。
- 896c63e: Linux computers on GNOME, niri, Sway, Hyprland and other wlroots-style Wayland compositors can share their screen for screenshots, live video, mouse and keyboard input. GNOME asks once on the computer’s own screen. `--display wayland[:output]` picks a monitor elsewhere. When a machine's screen cannot be reached, the error now says why. 使用 GNOME、niri、Sway、Hyprland 等 Wayland 桌面的 Linux 电脑现在可以共享屏幕，支持截图、实时画面、鼠标和键盘输入。GNOME 会在电脑屏幕上询问一次；其他合成器可用 `--display wayland[:output]` 指定显示器。无法访问机器屏幕时，错误信息会说明原因。

### Patch Changes

- 094f152: `client.generations.wait()` and `cohub generate` wait as long as the model itself may run (its `max_wait`) instead of giving up after 30 minutes; `timeoutMs` and `--timeout-ms` still override it. `client.generations.wait()` 与 `cohub generate` 的默认等待时间随模型自身的 `max_wait` 延长，不再固定 30 分钟后放弃；`timeoutMs` 和 `--timeout-ms` 仍可覆盖。
- b28979a: Long local Turns survive disconnects: after reconnecting, the Runtime sends only what Cohub is missing and live progress continues, instead of replaying the whole result. Confirming that a Turn stopped now also ends it on the machine.
- Updated dependencies [c22878e]
- Updated dependencies [094f152]
- Updated dependencies [03c453e]
- Updated dependencies [6034738]
- Updated dependencies [ebce397]
- Updated dependencies [b28979a]
- Updated dependencies [d64f6c2]
- Updated dependencies [896c63e]
  - @neta-art/cohub@13.55.0

## 10.57.1

### Patch Changes

- 5f03dc3: Download sandboxd v2.142.0.

## 10.57.0

### Minor Changes

- a7fe3ec: Spaces served by your machine now run its local Harnesses: Claude Code, Codex, Pi and the others installed on the computer appear in the model picker, as with `cohub runtime up`. `cohub machine serve <folder>` offers to sync the folder's terminal chats. Spaces of people you share a machine with keep using Cohub.
  
  由你的机器提供的 Space 现在可以使用它的本地 Harness：电脑上安装的 Claude Code、Codex、Pi 等会出现在模型选择器中，与 `cohub runtime up` 一样。`cohub machine serve <文件夹>` 会询问是否同步该文件夹的终端对话。你把机器共享给他人后，对方的 Space 仍使用 Cohub。
- 23b0c18: `cohub machine up` now sets a computer up in one step: it pairs, runs in the background, comes back after a restart and lets you view its screen from Cohub. Use `--foreground` to stay in the terminal, `-d` to skip automatic startup and `--no-display` to keep the screen private. Allow ports and folders on another of your machines with `-m`, or `client.machines.allowPort`, `disallowPort` and `allowFolder`. Read what it logged with `cohub machine logs`. A Space served by a machine now reports `machine` in its Runtime status.
  
  `cohub machine up` 现在一步完成设置：配对、转到后台运行、重启后自动恢复，并允许你在 Cohub 中查看它的屏幕。`--foreground` 留在终端运行，`-d` 不设置自动启动，`--no-display` 不开放屏幕。加上 `-m`，或使用 `client.machines.allowPort`、`disallowPort` 和 `allowFolder`，可以在其他设备上允许自己机器的端口和文件夹。用 `cohub machine logs` 查看运行日志。由机器提供的 Space 现在会在 Runtime 状态中返回 `machine`。

### Patch Changes

- Updated dependencies [a7fe3ec]
- Updated dependencies [23b0c18]
  - @neta-art/cohub@13.54.0

## 10.56.1

### Patch Changes

- 348f26b: Download sandboxd v2.141.0.

## 10.56.0

### Minor Changes

- a9b21e4: Use `cohub machine ls` to discover machines, `cp` to transfer files, `ports` to preview allowed HTTP services, `display` for screen snapshots and input, and `service` for automatic startup. The SDK exposes these remote actions under `client.machines`.
  
  用 `cohub machine ls` 查看可用机器，`cp` 传输文件，`ports` 预览允许的 HTTP 服务，`display` 查看和操作屏幕，`service` 管理自动启动。SDK 通过 `client.machines` 提供远程操作。
  
  Machines: pair a computer with Cohub and serve Spaces from its folders through the relay. `client.machines` lists, pairs, renames and removes machines and serves or stops serving a Space from a folder; `cohub machine up` pairs this computer (or another with `cohub machine pair` and `--pair <code>`) and serves its Spaces, `cohub machine serve [dir]` makes a folder a Space, `cohub run -m <machine>` runs a command on a machine as a Task Run and streams its output from there (`client.machines.run`, `client.machines.output`), and `cohub machine share` / `unshare` / `leave` (`client.machines.share`, `unshare`, `leave`) share a machine with other users by username, who reach it as `<owner>/<name>`. 机器：把电脑与 Cohub 配对，经 Relay 从其文件夹提供 Space。`client.machines` 可列出、配对、重命名、移除机器，并从文件夹提供或停止提供 Space；`cohub machine up` 配对本机（或用 `cohub machine pair` 与 `--pair <code>` 配对另一台）并提供其 Space，`cohub machine serve [dir]` 把文件夹作为 Space 提供，`cohub run -m <machine>` 在机器上以任务形式运行命令，并从机器实时读取输出（`client.machines.run`、`client.machines.output`），`cohub machine share` / `unshare` / `leave`（`client.machines.share`、`unshare`、`leave`）按用户名与他人共享机器，对方以 `<所有者>/<名称>` 使用它。

### Patch Changes

- e1219ba: A local Turn that keeps running through dropped connections no longer stays marked as stopped reporting: after reconnecting, the Runtime reports it as still running, and stopping it from Cohub works.
- Updated dependencies [f6d5fc6]
- Updated dependencies [a9b21e4]
- Updated dependencies [e1219ba]
  - @neta-art/cohub@13.53.0

## 10.55.0

### Minor Changes

- 064912c: Boards gain a camera shot to direct with. With the timeline open, the animation camera's shot at the playhead is framed on the Board and the rest dimmed, and it stays on that area as you pan away. Scripts draw captions and credits as shot scenes, `scene(items, { space: "screen", shot: true })`: laid out in the animation viewport's pixels, they frame the same on every window and every camera export draws them, without `--screen`. Bare images and videos keep their place with a quiet box until they load, also zoomed out, and show a cross once loading fails; a script's temporary sprites still show nothing until they load. A lifted picture's clear pixels no longer hide the lifted pictures behind them. 画布新增可调度的镜头画面。打开时间轴时，画布上会框出播放头处动画镜头的取景范围，并压暗范围外的内容；平移视图离开时，取景框仍留在原处。脚本可以用镜头场景 `scene(items, { space: "screen", shot: true })` 绘制字幕和署名：按动画 viewport 的像素布局，在任何窗口中的位置都一致，所有跟随镜头的导出都会绘制，无需 `--screen`。无卡片的图片和视频在加载完成前会显示一个淡色占位框（缩小查看时同样如此），加载失败时显示叉号；脚本的临时贴图在加载完成前仍不显示。抬起的图片中完全透明的像素不再遮挡后面抬起的图片。
  
  Hosts: no action
- 9e376f9: `client.generations.estimate()` and `cohub generate --estimate` price a generation before it runs, after discounts and remaining quota, without uploading inputs. 新增 `client.generations.estimate()` 和 `cohub generate --estimate`，在生成前预估费用（已计入折扣和剩余额度），不会上传输入文件。
- 9df0124: Local Harnesses can ask: Claude Code's `AskUserQuestion`, Codex's `request_user_input` and `cohub ask` in a local Turn put their questions to the person who sent it, on the same card as approvals, and wait for the answer. Choice questions can describe their options and take several picks. 本地 Harness 现在可以提问：Claude Code 的 `AskUserQuestion`、Codex 的 `request_user_input` 以及本地 Turn 中的 `cohub ask` 会向发送该 Turn 的人提问，与审批共用卡片，并原地等待回答。选择题可以为选项附说明，也可以多选。
- 2817ea1: `cohub spaces env ls | set <name> | rm <name>` manages Space env vars. `set` reads the value from stdin, a hidden prompt, or `--from-file`, so long multi-line values such as a kubeconfig never land in shell history; `ls` shows names, kinds and sizes, never values. An env is a secret, hidden from the output of commands the Agent runs, or plain: new ones are secrets unless set with `--plain`, existing ones are plain until `cohub spaces env mark <name> secret`. The SDK takes `secret` on `env.create` and `env.update`. 新增 `cohub spaces env ls | set <name> | rm <name>` 管理 Space 环境变量。`set` 从 stdin、隐藏输入提示或 `--from-file` 读取值，kubeconfig 这类多行长值不会进入 shell 历史；`ls` 只显示名称、类型和大小，不显示值。环境变量分为密钥和普通变量，密钥会在 Agent 所运行命令的输出中隐藏：新增的默认是密钥，可用 `--plain` 设为普通变量；已有的都是普通变量，可用 `cohub spaces env mark <name> secret` 改为密钥。SDK 的 `env.create` 和 `env.update` 支持 `secret`。

### Patch Changes

- fdb5969: A chat started by an Agent or an Automation becomes a Human chat once a person writes in it, and stays one: it moves to the Human list on every client and its Initiator label follows. `readSessionInitiator` returns the chat's current initiator; the new `readSessionOriginInitiator` still returns who started it, so the Agent badge stays. `cohub me sessions --initiator human` includes these chats. 由 Agent 或自动化发起的对话，在有人发言后会变为人类对话且不再变回：所有客户端都会把它移到 Human 列表，Initiator 标签也随之更新。`readSessionInitiator` 返回对话当前的发起方；新增的 `readSessionOriginInitiator` 仍返回最初的发起方，因此 Agent 标记会保留。`cohub me sessions --initiator human` 也会包含这些对话。
  
  Hosts: no action
- feab2b8: Allow for this chat on a local Claude Code card now keeps the rule Claude Code suggests, such as `Bash(npm run *)`, an added directory or file edits, instead of only the exact command, so the chat stops asking for each similar command. The card lists what it keeps (`remembers` on approval cards), a running Claude Code process applies it at once, and a new one starts with it. With a Gateway that cannot show `remembers`, only the exact command or file is kept, as before. 本地 Claude Code 审批卡片上的“本对话内都允许”现在会记住 Claude Code 建议的规则（如 `Bash(npm run *)`、新增目录或文件修改），而不只是这一条命令，同一对话里同类命令不再反复询问。卡片会列出将记住的范围（审批卡片新增 `remembers`），正在运行的 Claude Code 进程立即生效，新启动的进程也会带上这些规则。Gateway 无法显示 `remembers` 时，仍只记住这一条命令或文件。
- bbd1713: Gifts and Space wallet transfers now accept subscription credits as well as purchased credits; `cohub gifts` and `cohub spaces wallet transfer` describe the allowance as paid balance. 礼物和 Space 钱包划转现在也可以使用订阅获得的积分；`cohub gifts` 和 `cohub spaces wallet transfer` 中的额度改称"付费余额"。
- Updated dependencies [7c8f0d4]
- Updated dependencies [286a1d5]
- Updated dependencies [064912c]
- Updated dependencies [fdb5969]
- Updated dependencies [feab2b8]
- Updated dependencies [9e376f9]
- Updated dependencies [9df0124]
- Updated dependencies [2817ea1]
- Updated dependencies [bbd1713]
  - @neta-art/cohub@13.52.0

## 10.54.1

### Patch Changes

- 78ebdb2: Allow `cohub generate` to submit empty content when an operation and an additional parameter are supplied. The server checks whether the selected model operation requires content.

## 10.54.0

### Minor Changes

- bb68564: An agent's `cohub ask` now pauses its Turn at that command: the CLI prints `Waiting for an answer (ask <id>).` and exits 75, and the Turn resumes there with the answer as the command's output, or says the question was dismissed, expired, or replaced by a new message. Commands after it in the same batch run only if the person answered; in a background command it waits for the answer instead. Asks have no deadline unless one is set (up to 30 days), carry `cancelReason` and `subject`, and `getAsk` no longer takes `claim`; `formatAskAnswerText`, `readAskAnswerRecord`, `ASK_DEFAULT_TTL_MS` and `ASK_WAIT_MAX_MS` are removed. A Space `generation.submit` hook can block a generation or ask first; `cohub generate` pauses the agent's Turn the same way, or outside a Turn waits for the answer and submits again, and reuses its upload of an unchanged local input. `cohub spaces sessions turns wait` and session status report a Turn waiting for an answer. 智能体的 `cohub ask` 现在会让本轮在该命令处暂停：CLI 输出 `Waiting for an answer (ask <id>).` 并以 75 退出，回答后本轮从此处继续，命令输出末尾是对方的回答，或说明问题被关闭、超时或对方改发了新消息；同一批中其后的命令只在得到回答时执行；在后台命令中则原地等待回答。Ask 默认不过期（可设，最长 30 天），新增 `cancelReason` 和 `subject`，`getAsk` 不再接受 `claim`；移除 `formatAskAnswerText`、`readAskAnswerRecord`、`ASK_DEFAULT_TTL_MS` 和 `ASK_WAIT_MAX_MS`。空间的 `generation.submit` hook 可以拦截生成或先询问；`cohub generate` 同样会暂停智能体的本轮，在本轮之外则等待回答后自动重新提交，并对未改动的本地输入复用已上传的文件。`cohub spaces sessions turns wait` 和会话状态会显示正在等待回答的轮次。

### Patch Changes

- a7b634f: Download sandboxd v2.138.0.
- Updated dependencies [bb68564]
- Updated dependencies [7b8824f]
- Updated dependencies [b66a186]
  - @neta-art/cohub@13.51.0

## 10.53.2

### Patch Changes

- d5acdc2: Discord channels can declare their own slash commands in `config.commands`, with options, choices, attachments, `ephemeral` answers and `adminOnly` defaults. Each use reaches the Space's hooks as a `command` connection event, answered with the new `reply_command` and `reply_command_file` actions; `download_attachment` also takes a command's attachment `url`. Connection events carry `actor.role`, and the SDK exports `DiscordCommand` types. Discord 渠道可以在 `config.commands` 中声明自己的斜杠命令，支持参数、可选值、附件、仅本人可见的回复和默认仅管理员可用；每次使用会以 `command` 渠道事件交给 Space 的 Hook，用新的 `reply_command`、`reply_command_file` 动作回复，`download_attachment` 也能按 `url` 下载命令附件。渠道事件新增 `actor.role`，SDK 导出 `DiscordCommand` 类型。
- d7e05ea: `prepareImage` from `@neta-art/cohub/media` turns a browser image a model may reject, such as a BMP, or one larger than a chat needs, into an upright WebP (JPEG where WebP encoding is missing) of at most 1984 px; SVG and images the browser cannot decode come back as `unsupported` for upload as files, and `isPreparableImageFile` checks a file before reading it. `cohub spaces prompt --image` accepts BMP, TIFF and AVIF and uploads each image in the type it was converted to. `@neta-art/cohub/media` 新增 `prepareImage`：在浏览器中把模型可能拒收的图片（如 BMP）或超出聊天所需尺寸的图片转为方向正确、最长边不超过 1984 px 的 WebP（不支持 WebP 编码时用 JPEG）；SVG 和浏览器无法解码的图片返回 `unsupported`，交给调用方按普通文件上传；`isPreparableImageFile` 可在读取前判断文件。`cohub spaces prompt --image` 支持 BMP、TIFF 和 AVIF，并按转换后的实际类型上传。
- Updated dependencies [3bf6ff9]
- Updated dependencies [d5acdc2]
- Updated dependencies [d7e05ea]
  - @neta-art/cohub@13.50.0

## 10.53.1

### Patch Changes

- 202ae6b: The desktop app puts its bundled `cohub` in the terminal on its own when the terminal has none, without replacing another `cohub` or asking for administrator rights. `cli.about` and `cohub version --json` report `pathKnown`, false when the terminal's PATH could not be read. 桌面应用在终端里还没有 `cohub` 时会自动接入自带的版本，不会覆盖已有的 `cohub`，也不会要求管理员权限。`cli.about` 和 `cohub version --json` 新增 `pathKnown`，读不到终端的 PATH 时为 false。
- 27c0a8f: Local Runtimes report token counts only; Cohub estimates their cost at platform prices and never charges it. Claude Code Turns resumed in a new process no longer record the whole Session's cost again. `cohub spaces activity` marks Local Harness model costs as estimates (`≈`).
- 95b91ee: A reply's stats now include the media it generated, through `cohub generate`, a tool or read-aloud: per model with category, request count and cost, failures, and the time spent waiting on them. Model cost stays separate. Session stats count read-aloud and add `generationFailures`; `cohub spaces sessions stats` shows media generations and failures. A terminal Pi or shared Codex now links its generations to the current Turn. 回复的统计现在包含它发起的多模态生成：按模型与类型列出请求数和费用、失败数，以及等待生成的时间；模型费用仍单独显示。
- b59143f: On Windows, the desktop app no longer offers "Allow control" for the shared screen: Windows needs no grant to control it, and choosing it reported that sharing failed. 在 Windows 上，桌面应用不再为共享屏幕显示「允许控制」：Windows 无需授权即可控制屏幕，之前点它会误报屏幕共享失败。
- c072f2d: `cohub runtime up` on Windows no longer refuses an elevated (administrator) process, including on PCs with User Account Control turned off. Collaborators execute with the privileges of the account that started the Runtime. 在 Windows 上，`cohub runtime up` 不再拒绝以管理员身份运行的进程，关闭了用户账户控制（UAC）的电脑也能连接。协作者执行命令时拥有启动 Runtime 的账户的权限。
- Updated dependencies [c1229fd]
- Updated dependencies [894f35d]
- Updated dependencies [202ae6b]
- Updated dependencies [18d8f67]
- Updated dependencies [322af0b]
- Updated dependencies [af2da28]
- Updated dependencies [95b91ee]
  - @neta-art/cohub@13.49.0

## 10.53.0

### Minor Changes

- e69e822: Remove the `neta-studio` built-in theme. `BOARD_THEME_IDS` and `BoardThemeId` no longer include it, and `cohub boards export --theme neta-studio` is rejected; use `dark` or `neta-pixel-dark` instead.
- 270393b: Ask a person in a chat. `session.ask({ state, questions })` takes the same input as a decision model; the person answers in Cohub on any device, picking an option or in their own words. An agent's question doesn't block its Turn: the answer arrives as a follow-up message. `asks()`, `getAsk()`, `answerAsk()` and `cancelAsk()` complete the set, and the CLI adds `cohub ask` with `ls`, `get`, `answer`, `retry` and `cancel`. Each Ask reports `continuation: { kind, status }`; an answer that could not continue (`blocked` or `failed`) stays open for the person to retry or drop. A `session.prompt.submit` hook can ask before a message is sent: the prompt is held and `prompt()` resolves `{ mode: "held", ask }`. Session records replace `pendingApproval` with `awaitingInput: { approval, asks }`.
  
  `cohub spaces sessions approvals ls|decide` decide a local Harness's approvals from the CLI.
  
  Breaking: `client.desktop.open(command, options)` and `client.desktop.get(id, { wait })` replace `create()`, `run()` and `wait()`. `cohub desktop open --reply` returns at once and delivers the outcome to the chat; `cohub desktop get` reads a command. The hidden `cohub ui` command, the `work://` scheme and the `preview.show` command shape are removed.

### Patch Changes

- 573684d: Download sandboxd v2.135.0.
- Updated dependencies [1ec9680]
- Updated dependencies [e69e822]
- Updated dependencies [270393b]
- Updated dependencies [78c7af3]
  - @neta-art/cohub@13.48.0

## 10.52.2

### Patch Changes

- 6dd2ca2: Local Runtimes receive user skills and Mods larger than 16 MiB: the agent now uploads them in pieces and swaps them in once complete.
- Updated dependencies [63d9b7d]
- Updated dependencies [3eefd26]
- Updated dependencies [0bc316e]
- Updated dependencies [8a38a99]
  - @neta-art/cohub@13.47.0

## 10.52.1

### Patch Changes

- 000417e: Show the Feishu `upload_file` action in `cohub connections run` help.
- fe0dd82: Download sandboxd v2.133.0.

## 10.52.0

### Minor Changes

- 36c88fc: Connect a GitHub App installation to work with issues, pull requests, reviews, CI and releases. Bind repositories to a Space with `cohub spaces channels bind github --repo owner/project` to receive hook events without opening Chats.
- 2ff5f78: Connect Google accounts to work with Drive, Docs, Sheets, Calendar and Gmail. Choose access per service using `cohub connections connect google --access docs:read sheets:write` or Library → Connections.

### Patch Changes

- df5050c: Channel prompt hooks receive typed sender and chat context and can customize turn settings. `cohub spaces channels run` accepts a connection ID without first listing channels.
- 9b700d7: Session turn pages carry the caller's `access` to that session, share overrides included. Shared Chats grant only `guest` or `null`, so `sessionAccess.set` and `cohub spaces sessions access set --anonymous` accept only those.
- Updated dependencies [df5050c]
- Updated dependencies [06ea600]
- Updated dependencies [36c88fc]
- Updated dependencies [4bb15ac]
- Updated dependencies [36c88fc]
- Updated dependencies [2ff5f78]
- Updated dependencies [9b700d7]
- Updated dependencies [36c88fc]
- Updated dependencies [36c88fc]
  - @neta-art/cohub@13.46.0

## 10.51.1

### Patch Changes

- 1bffc8f: Download sandboxd v2.132.0.

## 10.51.0

### Minor Changes

- 034fee8: Connectors describe their scopes as capabilities with read and write levels (`Connector.capabilities`, `capabilityAccess`, `scopesForAccess`, `feishuScopeImport`). `cohub connections connect --access docs:write calendar:read` grants by capability, and connecting Feishu stops before the consent page when the app has not turned a requested scope on (`connection_scopes_not_enabled`). Connecting again now keeps what was granted without adding the connector's defaults, and an explicit empty `scopes` asks for the required scopes only.

### Patch Changes

- f206245: Keep background Windows Runtimes from opening a terminal or taking focus when unpacking sandboxd or stopping a tool process.
- Updated dependencies [ebf50af]
- Updated dependencies [034fee8]
- Updated dependencies [9220c53]
- Updated dependencies [244dfbe]
  - @neta-art/cohub@13.45.0

## 10.50.1

### Patch Changes

- e99e65c: Download sandboxd v2.131.0.

## 10.50.0

### Minor Changes

- 6e6dacb: Run one generation request as several independent tasks: `cohub generate --count <n>`, and `count` on `generations.create` and create-mode prompts.

### Patch Changes

- 99e3df8: Download sandboxd v2.129.0.
- Updated dependencies [6e6dacb]
  - @neta-art/cohub@13.44.0

## 10.49.1

### Patch Changes

- f5cf482: Board scripts download Chrome 159 for rendering, matching the Chrome in cloud sandboxes.
- 8cd8b62: Gift card links now use `/gifts/<id>#<code>`. `cohub gifts claim` accepts both the new links and earlier `/gift/<id>#<code>` links, which keep working on the web.
- Updated dependencies [8cd8b62]
  - @neta-art/cohub@13.43.1

## 10.49.0

### Minor Changes

- 06ab256: `cohub connections actions <connector>` lists one line per action, and `cohub connections actions <connector> <action>` shows one action's input, scopes and limits; without a connector it lists the connectors. Feishu as the user gains calendar event writes and replies, tasks, sheet writes, Drive file upload and download, document comments and partial edits, wiki page creation and moves, and Minutes.
- a8b5ca2: Connections hear more than messages and move files. Space hooks can listen for `connection.event` (reactions, button and card presses, bots and members joining or leaving, direct chats opened, and subscribed Feishu documents, Bases and calendars changing), filtered by `on.types`. `Connector.events` now lists `{ type, description, scopes }` instead of hook event names, and `ConnectionActivity.received` says when each type was last heard. Actions can take a file (`run(id, action, input, { file })`, CLI `--file`) or return one (`download(id, action, input)`, CLI `--output`), on connections and on Space channels alike. Feishu gains search, document writing, Base record writes, sheets, drive, wiki and calendar actions as the user, and message editing, recall, reactions, members and file send/download as the bot; Discord Bot gains message history, channels, reactions, edits, threads and file send/download.
- 0eb0bfe: Pin chats to the top of Chats. The SDK adds `user.pins` (`listSessions`, `setSession`, `reorderSessions`) and `user.labels.reorderResources`; the CLI adds `cohub spaces sessions pin|unpin <ids...>` and `cohub me sessions --pinned`.

### Patch Changes

- 11b0498: Lower the required Node.js version from 24 to 22.21+ (22.x) or 24+. Node.js 20 and earlier 22.x releases now exit with a clear version error instead of a module SyntaxError, and an HTTP(S) proxy on Node.js 24.0–24.4, which lacks `--use-env-proxy`, fails with a clear error instead of `bad option`.
- Updated dependencies [a8b5ca2]
- Updated dependencies [14b1a2b]
- Updated dependencies [c73eca2]
- Updated dependencies [0eb0bfe]
- Updated dependencies [cb47991]
  - @neta-art/cohub@13.43.0

## 10.48.0

### Minor Changes

- de1b915: Connections can be named, say where they are used, and be connected again for more scopes. A connection has `name` (`connections.update(id, { name })`, `cohub connections rename <connection> [name]`; `connectionTitle()` picks it over the account's `label`), `channels` (the Spaces that use it) and `health`. `connections.remove(id, { unbindChannels: true })` and `cohub connections rm <connection> --unbind` also take it out of those Spaces; `connections.removeChannel(id, spaceId)` and `cohub connections unbind <connection> <space>` take it out of one, as its owner. Connecting again with `connection` asks for the granted and default scopes plus any requested, and fails with `connection_account_mismatch` when the sign-in is another account. `connections.chats(id)` and `cohub connections chats` list the chats a bot heard from or is in, with the Space whose channel lists each by id; `connections.activity(id)` and `cohub connections activity` show its listener's history and recent Chats. Spaces emit `space.channels.changed` (`space.events.on("channels.changed")`) and owners receive `connections.health.changed`. Discord Bot connections record `applicationId` and `messageContent` in `settings`.
- e20113d: Add gifts: give purchased balance as a shareable gift card link or straight to another user. The SDK adds `gifts` (`catalog`, `list`, `create`, `get`, `claim`, `reclaim`) and a `gift` notification kind; the CLI adds `cohub gifts tiers|send|ls|claim|reclaim`.

### Patch Changes

- Updated dependencies [de1b915]
- Updated dependencies [e20113d]
- Updated dependencies [92bf7f0]
  - @neta-art/cohub@13.42.0

## 10.47.0

### Minor Changes

- 8801598: Connections: Discord Bot (`discord_bot`, from its bot token), QQ Bot (`qq_bot`, from its App ID and secret) and WeChat (`wechat`) connectors. WeChat connects by scanning a code: connectors with `connect: "qr"` start with `authorize`, whose `url` is the service's scan page, and whoever started it follows `getAuthorization` to the connection; the state `code_required` asks for the code shown on the phone, sent with `submitAuthorizationCode`. Each connector's `channel` names the messaging platform a Space can listen on with it. `cohub connections connect wechat` prints the link, waits for the scan and prompts for the code.
- 117742c: Connection messages and channel actions. Every message a Space's channel admits is a Space hook event, `connection.message` (`on.connections`, `on.chats`; `COHUB_HOOK_CONNECTION_ID`, `COHUB_HOOK_CONNECTION_MESSAGE`), and each connector's `events` names the events its connections raise. A Space channel has `actions`: the connector actions the Space's hooks, scheduled prompts and agents may run on the bot, as its owner, with `client.space(id).channels.run(connectionId, action, input)` or `cohub spaces channels run <connection> <action> --input '<json>'`. Only the connection's owner sets them (`update(connectionId, { actions })`, `cohub spaces channels set <connection> --action <name...>` or `--no-actions`); none are allowed by default. What a hook runs for `connection.message` cannot use the owner's connections directly. Discord Bot gains `send_message`. Channel config `inbound.chat: false` keeps messages out of Chats for a Space that only handles them in hooks.
- 668d56a: **Breaking:** channels are now connections. A Space listens on a messaging account the user connected (`discord_bot`, `feishu_bot`, `qq_bot`, `wechat`), so the separate channel accounts are gone: `client.channels`, the `Channel` and `SpaceChannelBindingRecord` types and the `cohub channels` command are removed. Connect the account once under Connections, then add it to a Space.
  
  `client.space(id).channels` is keyed by connection: `list()` returns `SpaceChannel[]` (the connection, its health, `scope` and `config`), and `bind(connectionId, input?)`, `update(connectionId, input)` and `unbind(connectionId)` take `{ config?, scope? }`. `scope` lists the chats, servers or threads this Space answers; without it the Space answers every chat no other Space names. `spaces.create({ channelBindings })` takes `{ connectionId, config?, scope? }`. Only the connection's owner can add it to a Space, a bot account can be listened on by one Cohub account, and a connection a Space still uses cannot be disconnected (`connection_in_use`).
  
  CLI: `cohub spaces channels ls | bind <connection> | set <connection> | unbind <connection>` with `--chat <id...>`, `--all-chats` and `--config <json>`.
  
  Refused channel requests carry a `code` from `SPACE_CHANNEL_ERROR_CODES` (`channel_not_owner`, `channel_reconnect_required`, `channel_bot_taken`, `channel_already_bound`, `channel_every_chat_taken`, `channel_chat_taken` with the `chat` it names, `channel_not_bound`, `channel_input_invalid`).

### Patch Changes

- Updated dependencies [8801598]
- Updated dependencies [117742c]
- Updated dependencies [668d56a]
  - @neta-art/cohub@13.41.0

## 10.46.0

### Minor Changes

- 977a762: Add prompt cache controls named after the provider APIs: completions accept `promptCacheKey`, `cacheControl` (on the request and on up to 2 messages) and system messages with `clearAt: "next_user_message"`; chat prompts accept `systemMessage` and `cacheControl`. The CLI adds `--prompt-cache-key` and `--cache-ttl` to `completion`, and `--system-message` and `--cache-ttl` to `prompt --chat`.
- 7cfca56: Connections: `client.connections` lists the third-party accounts a user connected and the connectors they can connect, starts an authorization (`authorize`, returning the service's consent URL) and finishes it as the signed-in user (`complete`), runs connector actions (`run`) and disconnects (`remove`); realtime delivers `connections.changed`. Connectors: Discord (`get_me`, `list_guilds`, `get_guild_member`); Feishu/Lark as the user, through the user's own app (`read_document`, `list_document_blocks`, `list_base_tables`, `list_base_fields`, `search_base_records`, which take links); and a Feishu/Lark bot from the app's credentials (`send_message`, `reply_message`, `list_chats`, `get_chat`, `list_messages`). Each connector lists its `fields`; `connect: "credentials"` connectors are created with `create`, and `authorize` takes `fields`, or `connection` to reuse a connection's. Connections renew in the background, so idle ones stay connected. `cohub connections` (`ls`, `connect`, `actions`, `run`, `rm`) does the same from a terminal, so agents can act with the user's connected accounts.

### Patch Changes

- Updated dependencies [977a762]
- Updated dependencies [7cfca56]
  - @neta-art/cohub@13.40.0

## 10.45.1

### Patch Changes

- 83f5b94: `cohub auth` explains failed sign-ins: refresh errors show Logto's reason and keep the stored login, API 401s suggest `cohub auth login`, and only a rejected refresh token signs you out. `auth login` and `whoami` flag a stored login shadowed by `COHUB_EXECUTION_TOKEN` (`storedLoginShadowed`).

## 10.45.0

### Minor Changes

- d072b54: Local harness Turns now record their model requests: each call's start, end, time to first token, model and, where the harness reports it per call, token usage. Session statistics show model time for Turns that Cohub runs in Claude Code, WorkBuddy, Codex, Pi, Cursor and Antigravity, and for Claude Code, WorkBuddy, Codex and Pi Turns synced from their session files, instead of counting it all as other time. A request starts when the harness begins waiting on the model, so prompt processing counts as model time. Turns without request timing, such as earlier Turns, show their time as "Model + other". Local Pi Turns also record tool time. `cohub spaces sessions stats` lists tool time and that combined time. The SDK exports `RequestMetric` and `TURN_MAX_REQUESTS`, and `turn.end` events and native Turn completions carry `requests`.
- 0fc7d18: Space hooks can now run before a prompt is sent: a `session.prompt.submit` hook reads the prompt as JSON on stdin and may rewrite its content, switch its model or thinking level, or block it with exit code 2. The SDK exports `readTurnHooksMeta` and the prompt hook types; a blocked prompt returns `422` with code `prompt_blocked`. The CLI prints one `hooks` line after sending when a hook changed, blocked or failed the prompt, `cohub spaces sessions turns get` shows the prompt as written (`--sent` for what was sent), and session stats include hook runs, time, failures and blocked prompts.
- 6c8037f: Chats can switch any message to chat mode: the Turn runs the model on Cohub without tools, under the Chat's own system prompt instead of the Agent's, and the next message can switch back. `prompt` takes `mode: "chat"` with `systemPrompt` (`{ path }` of a Space text file, read once when the prompt is accepted, or `{ text, filename? }`), `temperature` and `maxTokens`, and answers with `systemPromptTurnId`. A system prompt is its own Turn (`executionKind: "system_prompt"`) written just before the message and stays in effect until the next one; Turn index items report it as `systemPrompt`. The SDK exports `SystemPrompt`, `SystemPromptInput` and `projectionContextMessage`. `cohub prompt` adds `--chat`, `--system-prompt <path>`, `--temperature` and `--max-tokens`, and turn tables label system prompt Turns.
- a2a538a: `space.files.get(path)` reads a file in one call: it returns a `SpaceFile` with `text()`, `json()` and `bytes()`, or `null` when nothing is at `path`. It waits while the file is prepared for delivery (`timeoutMs`, default 15 s), fetches CDN-delivered bytes without credentials, and decodes base64 for you; a symlink in a cloud Space throws `symlink_not_supported` (a local Runtime follows it) and a file still not ready throws `file_preparing`, never `null`. Concurrent calls share batched requests. `checkpoints(id).files.get(path)` reads saved files the same way.
  
  `space.files.stat(path)` describes an entry without reading it (`SpaceFsEntry | null`), served by the new `GET /api/spaces/:id/fs/stat`. `GET /fs/file` accepts `waitMs` (up to 20 s) to hold a read while the file is prepared; the SDK sends it when it retries.
  
  `readBoardId(files, path)` and `symlinkOf(error)` are exported: a symlink error carries the link, so viewers can show where it points. `files.read()`, `checkpoints(id).files.read()`, `files.readMany()` and per-call `fetch` arguments on file reads are deprecated; `read()` keeps working for existing apps.
  `cohub spaces files cat --json` and `cohub spaces checkpoints show --json` print `{ path, name, size, mimeType, mtimeMs, url, content }`: `content` is a text file's content up to 10 MB, also when it is served from the CDN, and `null` otherwise; `cat` writes the bytes of any file. `checkpoints show` writes the file's exact bytes like `cat`, and refuses binary content on a terminal.
  
  Hosts: no action.

### Patch Changes

- ba99cf4: A Turn no longer fails with "No conversation found" when its native session file moved out of the harness's reach, such as after a `CLAUDE_CONFIG_DIR` switch; it is restored from the archive or saved history instead.
- a95beaf: Claude Code Turns that a Cohub-run process starts on its own, such as replies after background work and subagent threads, now record the provider and endpoint host of that process, instead of syncing without a provider. Claude Code's provider now also follows the `ANTHROPIC_BASE_URL` in its settings `env`, as its host already did, and Cursor's synced Turns record `cursor` as their provider.
- Updated dependencies [ceac536]
- Updated dependencies [d072b54]
- Updated dependencies [0fc7d18]
- Updated dependencies [49ed784]
- Updated dependencies [6c8037f]
- Updated dependencies [a2a538a]
  - @neta-art/cohub@13.39.0

## 10.44.0

### Minor Changes

- 1183a39: Show what model usage ran on behalf of: `cohub apps stats` prints the App's model usage with breakdowns by kind, version, operation and category; `cohub spaces activity` and `cohub me activity` rank usage by source (App, schedule, hook, channel or direct) with what was charged, `+` marking a lower bound; `cohub spaces wallet activity` and `cohub me billing-activity` add a Source column.
- aaf3e34: List decision models: `GET /api/models?modelType=decision` and `client.models.listDecision()` return the models `space.decision()` accepts, with the default marked and any personal offer. `cohub models ls --model-type decision` prints them and `cohub decision` points there when a model is not found. Generation models no longer have a `decision` category, so `--category decision` is gone.

### Patch Changes

- d3175a3: Local Runtime tools see the Turn's model: `COHUB_HARNESS`, `COHUB_MODEL_PROVIDER` and `COHUB_MODEL_ID` are set like in a cloud Sandbox. A kept Claude Code process updates them when the Chat switches model, and a linked Pi sets them from its own model for terminal Turns too.
- 719f2bc: A Claude Code Turn that a finished background task starts now shows as running from its first reply, instead of appearing only once it ends, so Chats it opens with `cohub spaces prompt` are attributed to it and labelled Agent.
- afed73b: Session records carry `pendingApproval` while a local Harness waits on a person's approval, with `sessionAwaitsApproval` to read it; Board session cards and `cohub spaces sessions ls` show such Chats as awaiting approval.
- Updated dependencies [b37dc9e]
- Updated dependencies [134e566]
- Updated dependencies [aaf3e34]
- Updated dependencies [afed73b]
- Updated dependencies [7a1cf74]
  - @neta-art/cohub@13.38.0

## 10.43.0

### Minor Changes

- 4ff2d07: Local Harnesses publish their own commands to the composer's `/` menu: Claude Code commands, skills and a few built-ins such as `/usage` and `/context`, Pi prompt templates and skills, Cursor command files, and Codex skills as `$name`. Commands that would change the session behind Cohub are refused before they start. A Claude Code command's output is now its Turn's reply instead of being dropped. Subscription usage windows from Claude Code, Codex and Pi's Claude subscriptions are kept across restarts, shown in the Harness menu and printed by `cohub runtime status`. BYOK providers show their quota windows too (`cohub byok show`).
- 169702f: A prompt to an existing Chat continues what it leaves out, as Web does: the last Harness, then that Harness's model, thinking level, service tier and approval mode. `cohub prompt` no longer defaults `--harness` to `cohub`, prints where the prompt went, and scheduled prompts can run on a Local Harness.
- 84ba9ee: Claude Code background work survives its Turn: a process holding a background command, Monitor or Agent is kept while the work runs, and the reply Claude Code starts when a task reports becomes a live Turn of the Session, woken from the launching call (`origin.kind: background_task`) or replying from the Agent's Session. A background shell command is recorded as a `run_command` Task of its Turn, and a Runtime update waits for held background work. `tasks.stop` and `cohub tasks stop` stop a background command in the cloud or on the Runtime without waking the model. A kept Claude Code process switches model and effort in place, and runs without the tools that schedule prompts inside the process; a Turn that would need a new process while background work runs is refused rather than ending the work.

### Patch Changes

- 6be9367: Claude narration — thinking blocks whose signature tags them as the model's words to the user — is kept as text, and a Claude Code Turn whose final message streamed empty takes its reply from the reported result.
- Updated dependencies [4ff2d07]
- Updated dependencies [169702f]
- Updated dependencies [84ba9ee]
  - @neta-art/cohub@13.37.0

## 10.42.0

### Minor Changes

- 5faff67: BYOK providers: `client.byok` lists the subscriptions a user connected and the ones shared with them, runs device-code sign-in (`startLogin`, `getLogin`, `cancelLogin`), shares a provider by username (`share`, `unshare`, `leave`) and removes it; realtime delivers `byok.providers.changed`. Grantees pick shared models as `<owner username>/<name>`; owners see each user's usage over 30 days, and a reached subscription usage limit pauses the provider until it resets. Sign-in uses a device code by default or a sign-in link (`method: "callback"`, `completeLogin`), and each provider lists the models its account's plan offers. `cohub byok login [kind] --name <name> [--link]` connects ChatGPT (Codex); `cohub byok`, `show`, `share`, `unshare`, `leave` and `rm` manage providers.

### Patch Changes

- Updated dependencies [5faff67]
  - @neta-art/cohub@13.36.0

## 10.41.2

### Patch Changes

- 4b68310: Context compactions are recorded in the Turn that triggered them. Context selection and native session projection now resume from the compaction's retained anchor (`placement.beforeMessageId`), and live streams keep compaction messages in sequence order.
- Updated dependencies [4b68310]
- Updated dependencies [5557996]
  - @neta-art/cohub@13.35.0

## 10.41.1

### Patch Changes

- f0ad2db: Usage from local harnesses records the endpoint host their own config routes calls to, for Turns synced from the terminal as well as Turns Cohub runs: Claude Code's settings `env` (`ANTHROPIC_BASE_URL`, none when a cloud provider such as Bedrock is switched on), Codex's `openai_base_url` and provider `base_url`, Pi's `models.json` provider `baseUrl` and WorkBuddy's `models.json` model `url`. A synced Turn is attributed only when that config is unchanged since it started; imported history and `${VAR}` placeholders name no host.
- Updated dependencies [f0ad2db]
  - @neta-art/cohub@13.34.1

## 10.41.0

### Minor Changes

- cefd3a8: Subagents of local harnesses sync as Sessions of their own, created by an agent and linked from the Turn and tool call that spawned them: Claude Code subagents, Codex `spawn_agent` threads, Cursor subagents and nested Antigravity conversations. In a `claude -p` session, a background task's completion now stays in the Turn that launched it instead of appearing as a separate Turn.
- 1cd95cc: Notifications: each kind reaches you over the channels you keep on for it — inbox, push and email, independently. `client.inbox` lists, summarizes and reads the inbox; `client.notifications` edits per-kind channels and registers this device's push address. Realtime delivers `inbox.changed` for inbox state and `notification.sent` for notices that should get your attention now. Prompts and notes can mention people with `@[Name](cohub://users/<uuid>)`; finished turns push by default and can be kept in the inbox. `cohub inbox` lists and reads the inbox; `cohub notifications prefs` shows and changes channels.

### Patch Changes

- 4043139: The host bridge accepts what it can: unknown fields are dropped instead of rejected, so newer pages and older hosts (including `cohub host serve`) keep working together. `writeHostFile` streams a Blob to a host with `files.stream` as binary frames, within the host's window, and `HostBridgeClient.postFrame` sends one frame.
- 556daff: `cohub spaces files cp` copies between Spaces when one is on a local Runtime, passing the files through this machine instead of failing. Copies into a Space also create empty directories.
- 8251d3a: LLM model rankings carry the `credential` that served them (`platform` or `user`) and the `host` a user connection called, and keep the provider as its source names it. `cohub spaces activity` shows both, and local Claude Code and Codex Turns report the host they call.
- Updated dependencies [493e0f8]
- Updated dependencies [4043139]
- Updated dependencies [cefd3a8]
- Updated dependencies [1cd95cc]
- Updated dependencies [8251d3a]
  - @neta-art/cohub@13.34.0

## 10.40.0

### Minor Changes

- b4bfd8f: Scripts without setup, `shader` or `bend` can only draw their own box, so they start once it shows: exports and profiles skip them outside the exported view, and an opening Board starts them after the view in sight has drawn. Exports draw scripts at the output's resolution rather than up to twice it, sharper at 1:1 and cheaper when scaled down.

### Patch Changes

- 97be2fb: `cohub boards export` no longer draws a frame with WebGL for a simulated shader outside it, so such frames draw several times faster without a GPU, and video frames are read without an extra canvas copy.
- b48d152: `cohub boards export` draws a frame with WebGL only when it shows 3D, a tilted camera or a shader that draws, and with Canvas 2D otherwise, so on machines without a GPU those frames draw several times faster. `--timeout` now also bounds the browser's work on a frame, which used to give up after two minutes.
- c8180ae: Exported frames lay out script screen layers for the exported view: the first frame of a Board whose timeline animates script params no longer falls back to a 1600×900 view, and screen layers no longer trail a moving camera by a frame.
- b4bfd8f: `cohub boards export` encodes MP4 with x264 `superfast` and WebM with VP9 at realtime speed, spending about 60% and 90% less CPU on encoding for somewhat larger files.
- 43b363b: `cohub spaces sessions turns stop <sessionId> <turnId>` stops a running turn. A terminal run Cohub cannot reach is settled with `--confirm-stopped` once it has stopped there.
- cb03b6e: Activity LLM model rankings carry the `harness` that ran them. Local Harness usage reports provider `local` instead of the local endpoint, and `cohub spaces activity` shows a Harness column.
- Updated dependencies [97be2fb]
- Updated dependencies [b48d152]
- Updated dependencies [c8180ae]
- Updated dependencies [b4bfd8f]
- Updated dependencies [43b363b]
- Updated dependencies [cb03b6e]
  - @neta-art/cohub@13.33.0

## 10.39.0

### Minor Changes

- 0524f02: Board script imports take their type from the extension, so `with { type: "json" }` and `with { type: "bytes" }` are optional and bundles whose bundler drops import attributes load as written; a wrong type still fails.
- 0524f02: Space path arguments are relative to the current directory, like shell paths, when it is inside the Space's workspace (`/workspace` in its sandbox, or a Runtime directory): `boards`, `spaces files`, `apps publish --file/--dir` and `desktop open` resolve `ep2.board` from where you are instead of the Space root. Paths written inside documents, such as a Board's `src`, stay relative to the Space root.
- d04eef0: Referral rewards now trigger on the invitee's first payment instead of their first conversation. Invitees have 30 days after joining to make it, and every qualifying payment is rewarded: the 5-per-cycle limit is gone.
  
  `ReferralDashboard.quota`, `ReferralListItem.inCurrentCycle` and `PublicReferral.rewardAvailable` are removed; read `summary.pending` for invitees still awaiting their first payment and `reward.paymentWindowDays` for the window. `cohub referrals` prints `Awaiting first payment` instead of the cycle line.

### Patch Changes

- 0524f02: `cohub boards export` renders scripted videos about 30% faster: script frames stay in one browser process, and the next frame's scripts run while the current frame uploads.
- fc9a684: Download sandboxd v2.112.0.
- Updated dependencies [e9f56b3]
- Updated dependencies [0524f02]
- Updated dependencies [d04eef0]
  - @neta-art/cohub@13.32.0

## 10.38.0

### Minor Changes

- fa6755e: App purchases accept an optional `returnUrl` so buyers can return directly to a cart or another page on the App after checkout. Use `--return-url` with `cohub apps commerce purchase` for the same behavior.
- 6f4b90f: Board scripts run in one engine everywhere: `cohub boards export`, `simulate` and `profile` run them in a headless Chrome, as the Cohub app does, instead of Node. Without an installed Chrome, Chromium or Edge, Chrome's headless shell downloads once, the first time a Board with scripts, shaders or 3D needs it. Exports with scripts draw several times faster: frames without shaders or 3D draw with Canvas 2D, and videos stream raw frames to ffmpeg instead of writing a PNG per frame. `script.time` lets a timeline drive a script's clock (`boards place` adds the track for a scripted item), modules import fonts, images and `.bin` files as bytes with `with { type: "bytes" }`, script workers can draw Canvas text in Geist and Geist Mono on every screen, `fetch()` in an export or simulation says there is no network, and `profile` reports what each script's updates and draws cost. `--at 33:35s` now fails instead of reading 33 as milliseconds. The SDK's Node script host is gone, and `board/testing` takes `scripts: { files, element }` and runs them in the page.
- c16d1bb: A background Runtime now moves to a newer CLI without disconnecting. Once idle, it hands the same Runtime to the newer version, and the Space and desktop never see it go offline. If the new version fails to start, the old one picks the Runtime back up. `cohub runtime up` from a newer CLI updates a running Runtime in place.

### Patch Changes

- 3faa973: Claude Code Turns on a Local Runtime record the input, cache read, and cache write tokens of every tool call. When the stream closed a call with zero counts, they were recorded as zero, so Turn totals could count only the last call's cache usage.
- a21aee7: Download sandboxd v2.111.0.
- f29bc6e: The Runtime stops re-uploading the archive of a Turn that was resolved on the server. The archive stays on the machine; it no longer retries every 10 seconds.
- 3685182: A running local Runtime stops syncing a subdirectory's harness sessions as soon as that subdirectory is bound to its own Space with `cohub runtime up`, instead of mirroring them until the parent Runtime restarts.
- 94f0412: `--steer` now lets the current turn finish its running tools, then runs your message before the next model request. Stop still interrupts at once.
- Updated dependencies [fa6755e]
- Updated dependencies [6f4b90f]
- Updated dependencies [f29bc6e]
- Updated dependencies [c16d1bb]
  - @neta-art/cohub@13.31.0

## 10.37.1

### Patch Changes

- 882d2bd: Claude Code Turns on the Default model keep the model Claude Code resolved when a reply ends with a locally built error message.
- d482cf2: Overwriting a file no longer fails with "file changed while copying" or "file changed since it was opened" when its modification time sits just below a millisecond, as files copied with `cp -p` often do.
- 32c3617: Fork a Chat from any settled turn, whichever runtime ran it: `cohub spaces sessions turns fork <sessionId> <turnId>` and the SDK's `canForkTurn`. History handed to a new Claude Code file keeps thinking that Cohub-run Turns recorded from the same named endpoint, redacted reasoning included; Claude Code's own `redacted_thinking` is now kept when its transcripts sync. The Runtime logs what a handoff could not carry (`native.projection_loss`).
- 7b52c32: Report local tool calls as they run: Claude Code, WorkBuddy and Cursor calls show as executing with their duration once done, and a running Codex command streams its output instead of showing as finished.
- dea2dbf: Fit the history handed to Cursor and Antigravity to a budget: whole Turns, the opening one and the newest that fit, with a note where earlier Turns were left out and how to read them.
- dea2dbf: A Turn a lost Runtime never started now fails without asking for a stop confirmation; a confirmed stop also ends a harness the lost Runtime left running. Claude Code, WorkBuddy and Codex report usage limits with their reset time, and discovery probes no longer let mise shims install tools or hang past their timeout.
  
  Claude Code keeps its process between clean Turns of a Session, so a follow-up starts without a cold start.
- Updated dependencies [32c3617]
- Updated dependencies [dea2dbf]
  - @neta-art/cohub@13.30.1

## 10.37.0

### Minor Changes

- 14f99f9: Board shows start their sound whole: viewers load a playback's next three sounds wherever they fall, nested animations included, and the videos of its next 3 seconds, paused at their first frame, so a play, seek or `next` that lands on a clip plays it from its first word.
  
  Shared playback can wait for its audience. Each screen reports through presence whether it has loaded what it shows, the next second of sound and its scripts' preloads, whether it follows the camera, is muted or hidden, and how much of a sound's start it lost (`presence.setPlayback`, sent by the stage). `boards play` and `boards seek` take `--preroll [max]` (`preroll` in `board.play()` and `board.seek()`): every screen holds the first frame until all that watch are ready, at most 5 s, then they start together (`resume` takes `ifCommand`). `boards viewers` and `board.viewers()` list the screens and their state.
  
  Scripts load images ahead with `ctx.preload([src | { src, width?, height? }])`, which resolves once they have loaded; a preroll waits for it.
  
  Back to the camera now appears for any directed camera, including a playback someone else started: the stage adds `cameraDirected`, true while a playback, the playhead or a script directs the camera, and deprecates `scriptCamera`. The SDK adds `boardMediaCues`.

### Patch Changes

- fa111e7: Report each Claude message's own usage and context: tool calls keep their own token counts, the final reply shows the context it actually used, and the turn cost is attached once.
- 041dafa: Finish a local Turn that was running when the Runtime was rebound to another directory, instead of leaving it running in the Space.
- Updated dependencies [14f99f9]
  - @neta-art/cohub@13.30.0

## 10.36.0

### Minor Changes

- 7be909d: Add offline access for Apps: `auth.authorize({ ..., offline: true })` lets an App's Actions use consented Space scopes while nobody is present, until revoked. List and revoke it with `space(id).appAccess` and `cohub spaces app-access`.

### Patch Changes

- 0c505c6: Download the RTC helper v2.106.0.
- ee721ac: Download sandboxd v2.108.0.
- Updated dependencies [7be909d]
- Updated dependencies [75777d1]
  - @neta-art/cohub@13.29.0

## 10.35.0

### Minor Changes

- 385aca9: `cohub boards examples` is now five starters, each teaching one kind of Board: `diagram` (was `basic` and `workflow`), `slides` (was `slides` and `lesson`), `custom` (now the sparks script, with params, a hit region and shared effects), `rain` and `arena`; `tilt`, `senses`, `sparks` and `depth` are gone. Unknown examples fail with a clean error. Board help groups the commands by task, and `sequence`, `path`, `schema`, `history` and `play` gain usage examples. The SDK drops `BOARD_SCRIPT_DRAWING_EXAMPLE`, `BOARD_SCRIPT_SENSES_EXAMPLE` and `BOARD_SCRIPT_TILT_EXAMPLE`; `BOARD_SCRIPT_SPARKS_EXAMPLE` declares a `count` parameter.
- 4553241: Board shows survive live writes: editing the playing animation, tracks included, no longer stops a shared playback (only deleting it does), and the `stopped` playback status is gone. A viewer who pans during a tipped shot keeps its angle, and every new playback brings viewers back to its camera. The stage loads the images of the next 3 seconds of a playback, past a pause marker it holds at, at the size they grow to. Exports give scripts the camera they draw, pitch and bearing included, and reach far frames without a script timeout; `ctx.view` is set only for `viewchange` listeners everywhere. `boards simulate` reports scripts' console lines (`logs` in `--json`), `boards get --only playback` reads just the playback, `-i` accepts pipes such as `<(…)`, and `spaces turns intermediate --tool-calls` adds every tool call's full input and result. The SDK adds `turns.intermediate.listToolCalls()`, signing archived tool calls in batches.

### Patch Changes

- Updated dependencies [385aca9]
- Updated dependencies [4553241]
  - @neta-art/cohub@13.28.0

## 10.34.0

### Minor Changes

- 66d83ad: Add Antigravity (`agy`) as a local harness: Cohub Turns run on agy's headless stream-json mode, hand over history and continue the same conversation, and terminal and desktop Antigravity chats sync read-only. Deploy API, Gateway and Agent before the CLI.
- 81065eb: Add pricing offers and quotas: model listings carry the caller's `offer` and generation models a `quota`, `billing.getQuotas()` returns quota balances, and generation billing reports quota coverage. `cohub models ls` shows an Offer column and `cohub generate` prints quota coverage.
- 84c9a7f: Images and videos take `props.decoration: "card" | "none"`, and frames take a `contentDecoration` the images and videos inside inherit. Bare media draw only the picture, keeping transparency, with no card, tag, play key or placeholder, in every theme and in far views. A script's temporary images and videos are bare by default, so game scenes no longer show photo cards in the pixel themes. `BoardScene.decorated(id)` and `boardItemDecorated(lookup, id)` resolve it for hosts with their own renderers, and `boardMediaActionAt` takes it as an optional `decorated`; the editor's `selectionBare` and `setSelectionBare()` toggle it for frames, images and videos, and the web selection toolbar's "Show contents only" does the same.
- 895dd0f: Add `--wait`, `--stream`, `--timeout`, and `--abort-on-timeout` to `cohub prompt`, plus `cohub spaces sessions turns wait` to re-attach to a turn. The SDK no longer logs an error when `disconnect()` cancels an in-flight realtime connect.

### Patch Changes

- 327ffaf: Space arguments on `spaces get/setup/update/rename/config/pin/unpin/archive/unarchive`, `search --space-id`, `references aggregate`, `apps authorize --space`, and `run -s` (before or after `run`) accept an ID, `home`, your own slug, or `username/slug`. `cohub -s <space> search` scopes the search. `spaces sessions tail --json` now writes only JSONL to stdout.
- 999d777: Space-scoped commands and `cohub runtime status/down/logs/detach/import` now use the nearest directory bound with `cohub runtime up`, so they work from subdirectories. `runtime up` inside a bound directory says the new Space is separate from the parent's.
- Updated dependencies [66d83ad]
- Updated dependencies [81065eb]
- Updated dependencies [84c9a7f]
- Updated dependencies [895dd0f]
  - @neta-art/cohub@13.27.0

## 10.33.1

### Patch Changes

- Updated dependencies [f562514]
- Updated dependencies [0bbf9c0]
  - @neta-art/cohub@13.26.0

## 10.33.0

### Minor Changes

- 47eed70: `cohub boards simulate` previews what a viewer sees: `--mode edit|play|view`, `--viewport WxH` and `--pointer coarse|fine` set the device (`ctx.env`, `ctx.view`), `--camera` draws the screen following the camera scripts direct, HUDs included (`--no-screen` drops them), and `-o` takes `--at` frames as a `%d` sequence or a video, with the same options as `export`. `export --inputs` also runs simulate steps files, `export` and `simulate` take `--view x,y,zoom[,pitch,bearing]` for a temporary camera, and `export --screen` draws screen layers. Browser frames are capped at 16 megapixels; a forced GPU export with 3D no longer starts a second browser that kept the command from exiting, the shared browser frees a caller's models when it leaves, and shaders outside the exported area are no longer reported. The SDK harness takes `mode`, `viewport` and `view` in place of `readonly` and `tool`, follows directed cameras and exposes `view` and `env`; `prepareBoardExport` takes `view`, `viewport` and `screen`. `simulate -o --json` reports the files as `export --json` does.
- 47eed70: `script.modes` limits a Board script to some of `edit`, `play`, `view` and `export` (all by default): elsewhere it does not load, draw, present, take input or broadcast, and switching modes starts or stops it. Games and directed shows usually take `["play", "view", "export"]`. `boardScriptAttachments(document, mode)` and `hasBoardScripts(document, mode)` take an optional mode, and the editor adds `scriptMode` and `runsScripts`. Presence shares each viewer's `scriptMode`, and `leadsScripts(owner)` and the stage's `scriptLeader(owner)` pick an autonomous-commit leader per script among the editors whose mode runs it. `cohub boards simulate` runs scripts as their modes allow and warns about scripts its final mode leaves out.
  
  A shape's outline, corner radius and dashes now scale with its transform, its own `scale` and its Frames', and its label scales by the smaller of the two axes, so a scaled shape keeps its proportions and buttons on a script's screen layer keep readable labels at any zoom.
- 47eed70: `cohub generate --3d [motion=]<path-or-url>` sends 3D model and motion inputs; local files upload to an unlisted public URL like other media, and `-o` saves 3D outputs. A 3D input URL from one of your generations in the last 3 days carries that task's provider meta, so Meshy `animation` and `text-to-3d-refine` work from the previous step's output URL; the CLI rejects a local file for them. Failed generations now name provider failures such as "Generation provider returned no output" with the gateway's message and request ID, and a single provider request that returned no output, an upstream failure, or a 5xx is retried once.
- 097f074: Generation models are organized by their declared `category`. `cohub models ls --model-type multimodal` adds a Category column, sorts by category, and accepts `--category image|video|audio|3d|decision`; `cohub models show` prints the category. The SDK exports `GENERATION_CATEGORIES`, `generationModelCategory`, and `groupGenerationModelsByCategory`. Generation billing derives its usage type from the same category, and audio models now record `generation.audio`.
- 935bea0: Opening the local model picker refreshes that Harness in the background. `cohub runtime refresh-models <harness>` requests the same refresh. An empty Codex discovery retains known models for the same provider and configured model, with current thinking and service tier defaults.
- 3f6ccec: Sessions and Turns record who started them: `human`, `agent` (another agent's Turn), or `automation` (schedules, hooks, API and WebSocket clients). `cohub me sessions` accepts `--initiator` and `--source`, and session and turn tables show a By column. `user.listSessions` accepts `initiator`, and the SDK exports `readSessionInitiator`, `readTurnInitiator`, and the shared source vocabulary. Desktop and mobile shells now report the `desktop` and `mobile` sources instead of `web`. An unknown `source` or `initiator` on `GET /api/me/sessions` returns 400 with `param` and `unknownKeys`, replacing `unknownSources`.

### Patch Changes

- 47eed70: Board model cards show a recorded cover instead of downloading the model for a still. An editing stage given `uploadModelCover` stores the still it draws, or for an object model a still in the object's lighting, once per model file and look, and writes its URL to `props.snapshot.coverUrl`; a cover drawn for another look is ignored. `publicAssets.uploadBoardPreview` stores a cover under its content key, skipping the upload when one is already stored, and `renderModelStill` takes `clip` and `lighting` and returns the image with the model file's sha256. Model stills pose the item's clip, and Node exports draw a model's cover.
- 7bd07a6: Boards stand on their own: `client.boards.byId(boardId)` binds a Board without a Space, and requests go to `/api/boards/:boardId`. A Board's home is the Space that created it (`spaceId` on reads and on `replica.state`); a `.board` file in any Space links it. Task and session cards show runs and chats of any Space, and their snapshots name that `spaceId`. `space.board(id)` is deprecated, `BoardClient` no longer has `spaceId`, and the replica cache now keys Boards by id alone, dropping earlier cached copies.
- a690ea4: Sync the current Codex context window usage and native thinking level for local sessions.
- Updated dependencies [47eed70]
- Updated dependencies [47eed70]
- Updated dependencies [47eed70]
- Updated dependencies [47eed70]
- Updated dependencies [7bd07a6]
- Updated dependencies [a690ea4]
- Updated dependencies [097f074]
- Updated dependencies [935bea0]
- Updated dependencies [3f6ccec]
- Updated dependencies [7c33d2b]
  - @neta-art/cohub@13.25.0

## 10.32.0

### Minor Changes

- 1ec2822: The Local Runtime drives Pi 1.0 and later; Pi 0.x sessions still sync, read-only, until Pi is upgraded (`pi update`, or your package manager).
- cf8c346: `space(id).prompt()` accepts `compactFirst: true` to compact an existing cohub session's context before the new Turn runs, so a long chat whose prompt cache has gone cold does not resend its whole history. `cohub spaces prompt --session <id> --compact-first` sends it from the CLI.

### Patch Changes

- Updated dependencies [cf8c346]
  - @neta-art/cohub@13.24.0

## 10.31.0

### Minor Changes

- 48f2207: Board models play their clips by one rule everywhere: `props.model.animation` crossfades over `fade` ms when it changes, an `autoplay` model plays on the Board clock, `time` drives a clip from a track or a script, and `loop: false` holds the last pose. Loaded models record their clips in `props.snapshot.clips`. Scripts direct the camera with `ctx.present("camera", { focus, zoom, center, shake })`, which play and read-only views follow until the viewer pans (the app offers Back to the camera) and editing ignores. Exports draw model objects in their pose and model cards as stills, and `--camera` exports follow the script camera. `renderBoardExport` takes `models` from `loadBoardObjectModels`; the stage adds `loadModels` and `scriptCamera`; `BoardScriptHost` adds `camera`; the test harness adds `camera`. The CLI records clips of sandbox glTF files on `create` and `apply`, renders model cards and objects in local Chrome, reports the directed camera in `boards simulate`, and adds `boards examples arena`.
  
  Hosts: an export bridge built on `exportBoardImage` passes `loadModels: (items) => stage.loadModels(items)`; show a "Back to the camera" control while `stage.scriptCamera` is true and `editor.cameraPolicy` is `"free"`, setting the policy to `"follow"`.
- 77cbb86: The Board camera can tip and turn: camera tracks, `ctx.present("camera", …)` and `#view=x,y,zoom,pitch,bearing` links take `pitch` (0–60° toward the horizon) and `bearing` (degrees clockwise), both about the middle of the view. A tipped camera shows the flat Board as ground in perspective with lifted items and model objects standing on it, keeps script screen layers on screen, and lets viewers pan and zoom across the ground; editing levels it first, and `--camera` exports keep it. Model objects lean toward a camera that looks down and stand up under a low one, with `rotation` turning them about their own axis. `attach: { item, node? }` makes an item follow another's origin, and with `node` ride a named node of a model object in 3D; loaded models record their nodes in `props.snapshot.nodes`, which the CLI reads from sandbox glTF files.
  
  Depth geometry is now in board units with z up, the same at every camera: `boardDepthSurface(placement)` no longer takes a view, `boardDepthPose`, `hitBoardDepthSurface`, `boardDepthScreenPoint` and `boardDepthShadow` take a `BoardProjection` from `boardProjection(camera, size)`, and `BoardDepthStage.aim(projection)` replaces `resize`. `BoardViewport` adds optional `pitch` and `bearing`; `boardViewToWorld`, `boardViewRect`, `panBoardView` and `zoomBoardView` handle every camera. `toBoardPointerEvent` takes a screen-to-Board function instead of a camera, `editor.adoptModelFacts` replaces `adoptModelClips`, and `readBoardModelFacts` replaces `readBoardModelClips`.

### Patch Changes

- Updated dependencies [a8d03f1]
- Updated dependencies [a8d03f1]
- Updated dependencies [48f2207]
- Updated dependencies [77cbb86]
  - @neta-art/cohub@13.23.0

## 10.30.0

### Minor Changes

- c3ad9c9: Board items take `depth`: `lift`, `tilt`, `spin`, `bend` (`wave`, `cloth`, `curl`, or `custom` GLSL a script module exports as `bend`), `shade`, `shadow` and a `back` item. A lifted item draws as a live picture in one shared PixiJS 3D view above the Board, with map-like perspective and a soft shadow; pointers, script hit regions and selection act on what they touch in it. A 3D model with `props.model.display: "object"` rests on the Board as a lit object among lifted items. Depth animates by path and through `ctx.present`, and scripts get the clock time an event arrives at. `@neta-art/cohub/board/render` exports `loadBoardDepthEngine`; `renderBoardExport` takes a `depth` stage; the editor adds `visualBounds` and `setPickScope`. The CLI exports depth in local Chrome, frames lifted items in whole-board exports, reports `depth` in `boards inspect` (`--view`), and adds `boards schema depth`, the presets `flip`, `lift`, `land`, `toss`, `sway`, `wave` and `curl`, and `boards examples depth`. Skinned models without normals now light correctly.

### Patch Changes

- e2cf22b: Dependency refresh. Board script module analysis now runs on es-module-lexer 3 without changing the imports Board scripts accept, and the CLI ships updated sharp and canvas bindings.
- Updated dependencies [c3ad9c9]
- Updated dependencies [e2cf22b]
- Updated dependencies [49317eb]
  - @neta-art/cohub@13.22.0

## 10.29.1

### Patch Changes

- a958827: Install the SDK alongside the CLI again. App Actions that import `@neta-art/cohub` have failed since 10.25.0 because their launcher links the SDK installed next to the global CLI.

## 10.29.0

### Minor Changes

- bc8d5bf: Bring back replies: `space.prompt({ reply: "note" | "prompt" })` and `cohub spaces prompt --reply` deliver the final result of a prompt sent from a Cohub Turn back to the calling Chat, and `prompt` runs its Agent again. The `reply` origin kind, `SentTurnRef.reply`, `readSessionTurnReply()` and `readReplyStatus()` return. Prompts that open with a mention of another Space still run here.
- 525caa2: Read chat replies aloud. `session.turn(turnId).speak()` and `cohub spaces sessions turns speak` render a reply with the voice configured in `.cohub/speech.json` (Space, then user, then platform). The audio is stored on the turn per voice and shared by every viewer with that voice. Space startup reports the caller's `speechVoice`.

### Patch Changes

- ac4de6a: Board model cards take `props.model`: `view` (yaw and pitch in degrees, zoom 1 fits the model) sets the camera for the card's still and the view an entered model turns back to, and `animation` picks the clip that plays. Stills cache per view. An entered model pans with Shift+drag or two fingers, and arrow keys, `+`, `-` and `0` turn, zoom and return it through `stage.model.key()`; `stage.model.view` reads the entered model's view so it can become the cover. `ModelScene.key()` and `homeView` back both, and `boardModelViewKey` keys a view for caching.
- f02264a: Board models render with PixiJS 3D in the Board's own canvas. A `.glb`, `.gltf` or `.stl` card shows a still; entering it (its key, double-click or Enter) turns the model in place: drag to orbit, scroll or pinch to zoom, double-click to return, Escape to leave. Models with `autoplay` play their first animation live. `@neta-art/cohub/board/render` exports `loadModelEngine` (`loadModel`, `renderModelStill`, `mountModelViewer`), `boardModelSource` and `setModelDecoders`. OBJ is no longer previewed. The SDK now needs `pixi.js` 8.23 and takes `@pixi/3d` 0.1.0 as an optional peer, loaded only once a model shows.

## 10.28.1

### Patch Changes

- 81fed10: `cohub spaces wallet funding` now explains a missing transferable balance: it asks for a signed-in user session when `COHUB_EXECUTION_TOKEN` is in use, and reports `unavailable` otherwise.

## 10.28.0

### Minor Changes

- e90ad67: Add `sdk.space(id).overview.get()`: all-time App views, likes, and paid revenue (net of refunds), plus finished scheduled-task runs over the last 7 days. `cohub spaces get` now prints these below the Space details.

## 10.27.1

### Patch Changes

- d0114fc: Download sandboxd v2.98.0.

## 10.27.0

### Minor Changes

- 8255bbf: Balance activity now reaches your full history and loads quickly at any depth. Previously the history stopped after the newest ~2,000 entries, and every page took about a second. `billing.getBalanceActivities({ cursor, limit, filter })` reads newest first, up to 100 entries per page (50 by default), and returns `nextCursor` until the end; `filter` narrows to `usage`, `grant`, or `refund`. Activities also carry `usageType`. `space(id).wallet.activities(cursor)` pages the same way and returns `{ items, nextCursor }`.
  
  `billing.getCredits()` lists only credit sources that can still be spent; pass `{ includeExhausted: true }` to also list depleted and expired ones.
  
  `cohub me billing` shows your balance, current plan, and credits expiring soon. `cohub me billing-activity` and `cohub spaces wallet activity` take `--cursor` (plus `--filter` and `--limit` for personal activity) instead of `--page`.
  
  Migrate `getBalanceActivities({ page })` to follow `activities.nextCursor`, and `wallet.activities(page)` to pass the previous `nextCursor`. `BillingBalanceActivityList.page` and `pagination` are removed. Servers still answer page-number requests from older SDKs for the newest 2,000 activities.
- 0317483: `boards export --at 0:217s --fps 24` exports a range at a frame rate, and a written step that is rounded, such as `41.667ms`, no longer drops the last frame. `boards apply --replace` on a Board that has items now needs `--base-version`; without it the command names the Board and its version instead of deleting what the input leaves out. `boards apply` also prints a warning for style an item never draws, such as a text stroke or the fill of a `decoration: "none"` frame.
- 12788eb: Board scripts can share effects with other viewers: `ctx.broadcast(type, data)` delivers an event to the same script on every viewer's screen, and `peerschange` / `ctx.peers` report the other viewers' cursors. Presence cursors carry `pressed`, and `presence.presses` places a peer's press for a click ripple. The script harness and `cohub boards simulate` gain `peers` and `broadcast` steps, and `cohub boards examples sparks` shows both. `createBoardPresence({ publish: "reactions" })` is now `"events"`, which shares broadcasts too.
- 97da630: Board animations play smoothly and look the same everywhere. Camera tracks frame the animation's new `viewport` (1600×900 by default) and every screen and `--camera` export shows that framing scaled to fit; `boards export --camera` sizes to it unless `--size` is given. A playing soundtrack leads the visuals instead of being nudged, so audio no longer warbles. Moving the view during playback continues from the shot on screen, and played motion no longer wakes scene subscribers every frame.
- 6edde64: List Apps and scheduled prompts across spaces: `sdk.user.listApps()` and `sdk.user.listCronJobs()`, with `cohub apps ls --all` and `cohub cron-jobs ls` (no space). App sessions need the new `user.app.list` / `user.cronjob.list` grants for these account-wide lists.
  
  `cohub cron-jobs ls` without a space now pages through `{ items, pageInfo }` (50 per page, `--cursor` for more) instead of returning `{ jobs }`.

### Patch Changes

- 0317483: Board exports with glows and blurs no longer grow native memory frame after frame: effect pictures give their canvases back as soon as they are drawn, and a long glowing line only draws the part that reaches the view. A 1080p export of a large Board now stays near 1 GB over hundreds of frames instead of adding about 170 MB a frame.
- 0317483: Exports of animations that drive script params replay script history about seven times faster, since each sampled moment no longer builds a scene it never draws. A picture shown far larger than its pixels now counts only its pixels against `--image-memory`, so it no longer turns into a gray placeholder when the camera zooms in.
- 0317483: A Board larger than what 5% zoom shows can now be zoomed out until it fits, by wheel, pinch or the zoom buttons, and Fit shows all of it. `boardZoomFloor(content, surface)` gives that limit, and `clampZoom` takes it as an optional floor. Animation cameras and exports keep the zoom they are given down to 0.1%, so a tour's overview stop shows the whole map.

## 10.26.0

### Minor Changes

- 7cb9bf6: Read a Board as a checkpoint saved it. `space.checkpoints(id).board(target)` takes a Board id or a `.board` path and returns the saved document; `version` is the Board version at save time, and `checkpointId` and `capturedAt` are added. `checkpoints(id).files.resolve(path)` gives a browser-ready URL for a saved file. In the CLI, `cohub boards get plan.board --checkpoint <id>` prints the saved Board and accepts `--only`, `--items`, `--within` and `--animations`.

### Patch Changes

- 99600c0: Sync a local Turn too large for one Runtime frame by staging its messages in bounded frames before sealing it, instead of leaving it running.

## 10.25.1

### Patch Changes

- ed0c578: Download the RTC helper v2.96.0.
- ed0c578: Download sandboxd v2.96.0.

## 10.25.0

### Minor Changes

- e0fece3: Board scripts read the device as the browser reports it. Listening to `browser:devicemotion`, `browser:deviceorientation`, `browser:gamepads`, `browser:audio` (mono PCM), `browser:video` (camera frames as ImageBitmaps) or `browser:position` starts that source while the Board is on screen, and stops it when no script listens. While one runs, the screen stays on. `ctx.env` reports the mode, pointer, orientation, screen angle, reduced motion, locale and the state of each source, and `envchange` reports changes. iOS asks for motion on the viewer's first tap. The microphone, camera and location also need the viewer's consent for each Board. `cohub boards examples senses --module` prints optional helpers for screen-axis motion and audio level, pitch, onsets and spectrum. Live scripts may `fetch()` and open WebSockets; exports have no network. In play, keys without modifiers reach listening scripts unless a field or button has focus. `navigator.vibrate`, `haptics` and `fullscreen` are available as capabilities.
  
  Record input in a Board saves what the scripts received to `<board>.inputs/`. `cohub boards export --inputs` and video exports replay it. `cohub boards simulate` accepts `{"input": …, "data": …}` and `{"inputs": …}` steps, and the test harness adds `device`, `input()` and `replay()`. The stage adds `senseConsent`, `locale`, `senses`, `key()`, `whenGesture()` and `recordInputs()`.
  
  Apps can declare `location` in `cohub:devices`. Motion sensors, gamepads and the screen wake lock work in interactive App frames without declaring anything. `client.app.devices.haptics(kind)` asks the host to vibrate, or vibrates directly when the App runs on its own origin.
- 4c2684d: The CLI starts several times faster and uses far less CPU. It ships as one bundle, loads only the command you run, and reuses V8's compile cache, so `cohub --version` takes about 50 ms instead of about 300 ms and API commands use about a third of the CPU. With `HTTPS_PROXY` set, the proxy now applies in the same process instead of a second Node process.
  
  Self-updates no longer pile up: however many commands finish at once, one background worker checks for a release, at the lowest CPU priority and after a random delay of up to a minute. A failed check retries after 30 minutes. An install that runs too long is interrupted, never killed, so npm can roll it back. It also installs less: the SDK and other bundled or unused packages are no longer dependencies.
- bdd8f65: Displays record and replay. `cohub spaces displays record start | stop | ls` records a screen into the Space folder (`.cache/cohub/displays/recordings/`) from the video it already streams, with no second encoder; `--auto` records agents' plans instead; `record stop --auto` ends that. Recording pauses while the screen reports a focused password field, or a person steps in. The SDK adds `displays.record()`, `stopRecording()`, `recordings()` and `steps(turnId)`, the plans a Turn ran, which sandboxd logs for replay.
  
  `cohub spaces displays windows` lists a desktop's windows, and `--window <id>` on `look`, `capture`, `tree` and `act` reads one alone, in its own coordinates. A plan that stops now says what to do next: sandboxd adds `stopped.hint`, which names no command, and `stopped.next` (`look`, `lookImage` or `list`), a read safe to run as is, which the CLI prints as a command. A step that set a field says `readBack` when the field holds the text. Live sessions get the agent's pointer (`pointer` events) and the other viewers' cursors (`cursors`, `sendCursor()`).
  
  Needs a sandboxd with display recording; older ones answer `display_unsupported`.

### Patch Changes

- a744c22: Download sandboxd v2.95.0, bringing local Runtime workspace access, display control fixes and runtime bridge cleanup to npm installs.
- e5b4b02: The SDK is much smaller in bundled apps. Zod is now imported as a namespace, so bundlers drop the parts that go unused, such as locales and JSON Schema. Gzipped through esm.sh-style bundling, the root entry drops from 206 KB to 142 KB, `/host-bridge` from 95 KB to 33 KB and `/board` from 166 KB to 104 KB. Every entry now comes from a single build that emits each module once. Before, the root entry carried its own copy of the Board model and layout, so text measurement installed by `/board/render` never reached `BoardClient`.
  
  `cohub --help` now prints from the command list captured at build time and loads no command code: about 70 ms instead of about 220 ms. `cohub --version` skips the command parser. `boards` and `runtime` commands load export rendering and the Runtime supervisor only when they need them, and the GPU export page ships minified. Together these make the package 1.4 MB smaller.
  
  Hosts: no action
- 8c77b88: `cohub spaces sessions tail` streams again. It opened an HTTP-only client and failed at once with `realtime transport is not configured for this client`; it now connects over realtime and disconnects cleanly on Ctrl-C.
- 6d2b802: `files.read()` on a cloud Space can now return a `SpaceFsSymlink` (`kind: "symlink"`) instead of failing with `symlink_not_supported`. It carries the link text as `target` and, when that resolves inside the workspace, a workspace-relative `targetPath`. The target itself is never read. Use `isSpaceFsSymlink()` to tell it apart; `symlinkReadError()` builds the old error for readers that need file content. Local Spaces still follow symlinks. `cohub spaces files cat --json` prints this description for a cloud symlink.
  
  Hosts: callers of `files.read()` that branch on `"content" in file` to detect a preparing file must check `isSpaceFsSymlink()` first.

## 10.24.0

### Minor Changes

- 64612aa: Archive Chats for every member of a Space. `session(id).archive()` / `unarchive()` toggle the archive, session lists hide archived Chats unless `archived: "only" | "include"` is passed, and `SessionRecord.archivedAt` reports the state. The CLI adds `spaces sessions archive|unarchive <id...>` and `--archived` / `--all` on `spaces sessions ls` and `me sessions`. Sending a message to an archived Chat restores it.
  
  The first archive in a Space creates a system label named "Archived"; an existing top-level user label with that name is renamed to "Archived (Custom)", keeping its assignments.
- 8363182: Space wallets accept funding from guests: hosts can turn on public funding, contributors pay a tier online or move purchased personal balance in whole dollars, and failed transfers return automatically. Adds `wallet.funding()`, `wallet.transfer()`, `wallet.getTransfer()`, `createOrder({ returnPath })`, and `profile({ fundingEnabled })`; the CLI gains `spaces wallet funding|transfer|transfer-status|public-funding`, and `--request-id` is now optional.

### Patch Changes

- Updated dependencies [64612aa]
- Updated dependencies [8363182]
  - @neta-art/cohub@13.15.0

## 10.23.0

### Minor Changes

- ad7243c: A model's `contextWindow` can now be set by a mod's `.cohub/models.json` as well as the user's, layered platform < mod < user < prompt and capped at the platform value. `models.list({ spaceId })` and `cohub -s <space> models ls` show each model's effective window and where it came from. A prompt can pass `contextWindow` (`cohub spaces prompt --context-window <tokens>`); like thinking level, it applies to the rest of the session until a later prompt changes it. The SDK rejects a non-integer or non-positive value before sending.
  
  Hosts: deploy the API first. An older API ignores `contextWindow` and `spaceId`.
- f9e11db: Remove cross-Space relay and replies. A prompt that opens with a mention of another Space or Chat now runs here, with the mention as context. `space.prompt({ reply })`, `cohub spaces prompt --reply`, the `reply` origin kind, `SentTurnRef.reply`, and `readSessionTurnReply()`, `readSessionTurnRelay()` and `readReplyStatus()` are gone.
- 6393999: Spaces can set a like sticker, an image that replaces the heart on their published Apps. `SpacePublicProfile.likeSticker` carries it as `{ url }`, `space(id).profile({ likeSticker })` sets or clears it, and the `space_like_sticker` upload purpose takes WebP, PNG or GIF up to `LIKE_STICKER_MAX_FILE_BYTES`. The CLI adds `cohub spaces like-sticker <path>` and `--clear`, and `spaces get` shows the sticker.

### Patch Changes

- 622c585: Desktop sign-in: requests that arrive together, such as from several windows on launch, now share one device code and open the browser once. Before, each one opened another sign-in page, and each open reset the form in the pages before it, so Logto showed "Session not found" there. Asking again more than 10 seconds later still reopens the page.
- 155e805: Fix local Pi Turns failing with "Pi exited during the Turn" once a session's context grows past 8 MB. The Pi extension forwards only the event fields the Runtime reads, and an oversized line is skipped with a `native.pi_line_dropped` diagnostic instead of disconnecting Pi. Restart `cohub runtime` to apply; `runtime up` updates the installed Pi extension, and open terminal Pi sessions need `/reload`.
- Updated dependencies [85b327d]
- Updated dependencies [e1a963a]
- Updated dependencies [ad7243c]
- Updated dependencies [f9e11db]
- Updated dependencies [6393999]
  - @neta-art/cohub@13.14.0

## 10.22.0

### Minor Changes

- 50acd34: Board Apps open in play. Every visitor gets a local copy of the Board: dragging an unlocked item moves it, dragging elsewhere pans, script regions take every press, and script commits succeed on that copy. The new `play` tool does this in any editor, and `cohub boards simulate` accepts `{"tool": "play"}` to check what visitors get. Read-only viewers now see `ctx.capabilities.has("board.commit")` as false, in the app and in `boards simulate`. Board App content carries its `versionId`, and `client.rooms.open({ appId, code, create })` joins an App's room by code on the viewer's behalf, creating it when nobody has.
  
  Hosts: no action.

### Patch Changes

- 35c1401: Claude Code: when `ANTHROPIC_BASE_URL` points at a gateway, the built-in Opus, Sonnet, and Haiku models show the gateway as their provider instead of `anthropic`, since Claude Code sends them there too. A Turn with no approval mode now follows Claude Code's own settings, as the picker's "Use local settings" shows, instead of forcing `acceptEdits`; a Claude Code without approval modes keeps `acceptEdits`.
- Updated dependencies [50acd34]
  - @neta-art/cohub@13.13.0

## 10.21.0

### Minor Changes

- 28f6f3b: `cohub version` shows this CLI, the `cohub` on PATH, and the version each running Runtime serves. Runtimes report their CLI version when they connect, so a Space's Runtime panel can show it, and desktop shells read the same answer for their About panels through `cli.about`.
  
  Hosts: deploy the Gateway before this CLI reaches clients. An older Gateway closes connections that report a client.
- 329a52e: Board items can autoplay. Set `"autoplay": true` on an app, a video, a 3D model or a finished task with a video result, and it opens as the Board opens: the app runs, the video loops muted, the model renders in its card and plays its own animation, drawing nothing more while it is still. Every viewer sees the same thing. Only items on screen and large enough run, and each device runs as many as it can. The largest go first, and the rest keep their still card until there is room. An app that scrolls off screen keeps running for 30 seconds, so panning back does not reload it. Video exports draw autoplay videos looping. `boards inspect` flags `autoplay` on items with nothing to play.
  
  Hosts: no action.
- b2bd021: Boards take scripts at their word. Dragging, resizing or rotating an item a script presents saves the authored item, so a lift on the selected card no longer shrinks it, and presentations never enter undo. Scripts that keep answering each other's `emit` no longer stall the Board: past 16 handlers in a row the emit rejects with the reason, and full event queues reject instead of dropping. Exports deliver `emit` in the same host, in document order, before time moves on, and give scripts the exported area as `viewchange`, so profiles and exports switch passes as a viewer would. `--frame` draws the frame as a page, with its fill and shaders. A clipping Frame keeps its own shader passes inside its box. Shader passes go up to 16. Exports warn about shaders they did not draw and why. `boards simulate` compiles shaders before stepping, reports per step where each press landed and what took it, lists rejected emits, and stops after `--timeout` naming the busy scripts and their lanes; `boards export` does the same per frame. `boards profile` reports software or hardware WebGL, the median and range of each owner over rounds, and keeps within `--budget` by measuring smaller. `boards diff` lists what changed between two versions; the SDK adds `board.diff()` and `diffBoardVersions()`.
  
  Hosts: no action.
- a8a7430: Large, lively Boards stay smooth. Videos on screen get the decoders first, so looping videos elsewhere on the Board no longer freeze the ones in view. Off screen, a script that only moves or draws its own item steps four times a second, with the same state as before. Items a script walks across the Board stay live while they move, so they no longer repaint the cards around them or replan what is drawn, and moves and fades skip schema validation. A wide blur renders at the density it keeps, about half the cost. A shader pass whose picture changes only every few units takes `texel` and shades once per texel, so pixel maps cost the same at any zoom. Scripts import `.json` data `with { type: "json" }`, shared and frozen across instances instead of parsed by each. `boards profile` suggests `texel` for heavy full-box passes and names models too large for phones.
  
  Hosts: no action.

### Patch Changes

- Updated dependencies [28f6f3b]
- Updated dependencies [329a52e]
- Updated dependencies [b2bd021]
- Updated dependencies [a8a7430]
- Updated dependencies [096d18a]
  - @neta-art/cohub@13.12.0

## 10.20.0

### Minor Changes

- aa26107: Board shaders open without a dark first frame and stay smooth: a Board script's filter covers the whole view instead of only the items drawn so far, full-box passes shade at most 1.5 device pixels per CSS pixel scaled by quality, programs compile once and in the background, script modules load in parallel, uniform changes skip recomposing the Board, collision fields rebuild at most 30 times a second, and invisible shadows or neutral filters no longer cost an offscreen pass. Shader passes can take their own `layer` and be switched with `ctx.passes()`; hit regions take `over: true`; `emit` reaches Board scripts; items' `script.params.*` animate; `Math.random()` is seeded in scripts; exports replay animated params and drop events instead of failing. The CLI shares one headless Chrome across commands, `boards simulate` hovers with `move` steps and draws shaders with `-o`, `boards profile` times each shader owner, and `boards export --async` runs as a Task.
  
  Hosts: no action.

### Patch Changes

- Updated dependencies [aa26107]
  - @neta-art/cohub@13.11.0

## 10.19.0

### Minor Changes

- f3e7764: Boards edit video. Any item can be a clip on a timeline: `visible` (new, animatable) shows it only for a span, and video, audio and nested animations play through their `props.time` or `time` track. Video and audio play on the canvas and sound while their time moves forward; `props.volume` (new) fades them. The timeline shows clips as bars to drag, trim and split, takes items dragged from the canvas or files dropped on it, and cuts or inserts time. `cohub boards place` prints a patch that lays clips end to end, and video exports draw each video's frame at its time and mix the sound of every playing clip with its speed and volume; audio that no track plays is no longer mixed in. The SDK adds `boardPlaceTarget`, `boardTrimTarget`, `boardSplitTarget`, `boardInsertTime`, `boardRemoveTime`, `boardMediaSpans` and `BoardStage.media`.
  
  Hosts: no action.
- 4ff8eea: Displays: on a touch screen a tap on a named element is a real touch where it shows, each step reports what it acted on, a step that changed nothing is flagged, and a tap at a point that now lands on something other than you last saw stops with `moved`. Images are saved under `.cache/cohub/displays/` in the working directory, where agents' file tools reach them; `tree` is compact by default (`--full` for everything) and `look --until-*` waits.

### Patch Changes

- b4f53c5: Board scripts attached to the Board itself now publish with their App, so rain and other Board-wide effects run on the published page. Wide blurs and shadows halve the layer before blurring, at a fraction of the cost and without gaps between samples, and item effects render at the device resolution, so a frame with a color filter keeps its text sharp. Shader sprites call `sprite(id)` once per sprite rather than once per corner. A Board script's collision field covers the view with a margin, so panning and small zooms reuse it; text and items blended as light (`screen`, `add`) are no longer surfaces, and shapes keep their outlines. Reduced motion stops redrawing held shaders. The rain example traces each drop only as far as it shows and drains streaks into their splash.
  
  Hosts: no action.
- 94c8cf9: MP4 exports pad an odd width or height by a pixel instead of failing. The editor adds `fillFrame()`, which scales the selected boxes inside a frame to cover it.
- Updated dependencies [f3e7764]
- Updated dependencies [b4f53c5]
- Updated dependencies [94c8cf9]
- Updated dependencies [4ff8eea]
- Updated dependencies [b60747a]
  - @neta-art/cohub@13.10.0

## 10.18.0

### Minor Changes

- 3e1a150: Apps can be liked. `client.user.likes.isLiked("app", id)` and `client.user.likes.set("app", id, liked)` read and set the viewer's like, which is stored as their `Liked` label; App details carry the public `likeCount`, and App stats add `summary.totalLikes`. `LabelResourceType` gains `app`. The CLI adds `cohub apps like <app>` and `cohub apps unlike <app>`, and `apps get` and `apps stats` show likes.
- 6e5ef5b: Board scripts can draw on the GPU and belong to the Board itself. `board.scripts` attaches modules to the Board: they reach every item, draw over the whole view and run before item scripts. A module's `shader` declares WebGL 2 passes written as GLSL functions: above or below its owner, or a `filter` over the owner's pixels; instanced `sprites`; `surfaces`, a distance field of the Board's item edges for collisions; `state` advanced at 60 Hz; declared `uniforms` set with `ctx.uniforms()`; and `cohub:` includes. Loops are bounded, compile errors point at the author's lines, quality adapts to the frame rate, and a shader running when the GPU resets is paused for the session. Hosts now send each script only the items an edit changed. Web exports draw shaders as the Board shows them; `cohub boards export --renderer auto` (the default) moves to a local Chrome, Chromium or Edge when a script has a shader, `canvas` names the shaders it drew with `draw()` or left out. `cohub boards examples rain --module` prints rain that splashes on cards.
  
  Hosts: no action. Hosts that pass `scripts` to `renderBoardExport` get shader layers on WebGL renderers and a `shaders-unsupported` warning on Canvas renderers; implement `BoardScriptHost.shaders` to export shaders from a custom host.
- 8b91abb: Boards gain visual capabilities that agents, scripts and exports share: `style.filter` (blur, brightness, contrast, saturate, hue, grayscale, sepia, invert), `style.shadow` and `style.blend` on any item, animatable by path, with a frame and its contents taking them as one layer; `board.atmosphere` (vignette, grain); effect `shape` and `colors`; and text `revealBy` (char, word, line) with `revealMotion` (cut, fade, rise). Canvas exports draw what WebGL shows, and `inspect` reports `visualBounds`. Reads keep fields written by newer clients, so older SDKs and caches open newer Boards and carry those fields through edits. `BoardStage.burst` plays transient particle bursts such as reactions, and `BoardDeviceBudget.blurs` turns blur and shadows off on low-tier devices. Effects render on a pooled `ParticleContainer`, card shadows from a shared atlas, and typing text no longer re-rasterizes every frame.
- e688135: Local Claude Code Turns pass `--permission-prompt-tool stdio` when the CLI accepts it: Bash and file-edit permission prompts become the same web approval cards as Codex, and Runtimes advertise the `inherit`, `auto`, `full_access` and `read_only` approval modes Claude Code supports. Allow for this chat is remembered by the Runtime per chat; other tools stay denied.
- 4368d0e: Local Codex Turns take an approval mode (`inherit`, `auto`, `full_access`, `read_only`) and the Fast service tier. Runtimes with Codex app-server 0.162.1+ advertise the modes in `capabilities.approvalModes`; each maps to Codex's own sandbox and approval settings, sent with the thread and every Turn, and local settings restore the machine's defaults on an existing thread. Codex approval requests during Cohub Turns become cards on the web (`getSessionApprovals`, `decideApproval`), relayed back to the Runtime and declined after 30 minutes. The Fast switch shows the model's default tier (Codex `service_tier` first) and is sent for its Turn only. `cohub spaces prompt` gains `--approval-mode` and `--service-tier`; prompt inputs gain `approvalMode` and `serviceTier`.
- f16c2cc: Act on displays in plans: `displays.act()` and `cohub spaces displays act` run several steps on the machine, find each target by what it says, wait for the screen to settle or for `until`, stop at the first surprise and report the screen after. New `launch`, `open`, `look`, `wait` and `apps` commands, `--name`/`--role`/`--nth` targets and `--until-*` on every action; `handover` asks a person to do what an agent must not and waits until they hand back; `--scroll` pages a list to its target; phones give agents a screen of their own. Breaking: `compileDisplayActions` is replaced by `compileDisplayPlan`, which compiles actions into `act` steps; `tree --actionable` is now `--compact`, which also keeps text to read.
- 58063f4: Direct local access: on the machine whose Runtime serves a Space, files and screens skip the API, gateway and relay. sandboxd serves a private loopback API whose token only its supervisor holds; `cohub spaces files` and `cohub spaces displays` use it automatically (uploads stream from disk without the API's size limit), and fall back to the API when it cannot be reached, never retrying a mutation it may have run. The SDK adds a `localWorkspace` client option, `files.workspace()` and `loopbackWorkspace()`, and the desktop and Android apps read and write their own folders through the host bridge (`workspace.call`) and stream media with ranges (`workspace.files`). `COHUB_NO_DIRECT=1` keeps every request on the API; scoped execution tokens always do.
- ee78752: Local Runtimes without a Harness: `cohub runtime up` now serves the folder when no local Harness can run, with Turns on the Cohub Harness. The host service reports why a connection failed, refuses to disconnect over unconfirmed work unless forced, stops an account's Runtimes at sign-out, shares a screen without restarting the Runtime, and keeps the machine awake during tasks. The host bridge adds permissions, the app badge, launch at login, a global shortcut, incoming shares and `runtime.keepAwake`.

### Patch Changes

- c2d831a: Animation tracks can target a Board script by id and animate its `params.<name>`: numbers blend, colors mix and other values step. Changing params no longer restarts a script, so its state survives tuning and animation. Removing a Board script that tracks animate needs `--cascade`, or `removeBoardScriptPatch()` to drop them too. Shader `state` takes an optional `bounds` area, so a Board script's state can stay on the Board rather than the view, and `stateAt(local)` reads it by position. Adaptive shader quality follows the display's frame rate instead of assuming 60 Hz. `cohub boards export` through Chrome continues scripts and shader state from frame to frame instead of replaying them for every frame, and an untimed web export draws shaders at the Board's current script time. `cohub boards simulate` compiles shaders with a local Chrome, Chromium or Edge when one is found, or checks them without one, and reports Board script errors.
  
  Hosts: no action. `createBrowserBoardScriptExport()` keeps scripts running across export frames, and `renderBoardExport` accepts `shaderLayers` to carry shader state between them.
- 14b1862: `cohub runtime up` puts its own CLI last on the `PATH` of what it runs, so agents can always call `cohub`, while a `cohub` already on `PATH` (such as a self-updating global install) still comes first.
- Updated dependencies [3e1a150]
- Updated dependencies [b0cb2fc]
- Updated dependencies [c2d831a]
- Updated dependencies [6e5ef5b]
- Updated dependencies [8b91abb]
- Updated dependencies [4368d0e]
- Updated dependencies [ecb040e]
- Updated dependencies [f16c2cc]
- Updated dependencies [58063f4]
- Updated dependencies [ee78752]
- Updated dependencies [4a58b40]
  - @neta-art/cohub@13.9.0

## 10.17.1

### Patch Changes

- Updated dependencies [7b49e43]
- Updated dependencies [3eee63e]
- Updated dependencies [21a8314]
- Updated dependencies [27d3057]
  - @neta-art/cohub@13.8.0

## 10.17.0

### Minor Changes

- 38aeb6f: Space details include `workspaceUsage`: the cloud workspace's allocated bytes, when they were measured, and whether the value is `ready`, `stale`, `pending`, or `error`. `cohub spaces get` shows it as Storage.

### Patch Changes

- 360b8d8: Ember and the cohub-generate skill pick the speech model from the catalog by capability instead of a fixed id, so they keep working when a speech model leaves the catalog. The skill also shows how to pass a speech model's `instructions` parameter. Generation SDK 0.2.10: scene3 no longer takes `instructions` and states its 900-character text limit; `qwen-audio-3.1-tts-flash` gets more accurate descriptions of `instructions` and `seed`.
- Updated dependencies [ed971a8]
- Updated dependencies [bebb79f]
- Updated dependencies [3efa44e]
- Updated dependencies [360b8d8]
- Updated dependencies [38aeb6f]
  - @neta-art/cohub@13.7.0

## 10.16.0

### Minor Changes

- 9edc179: The CLI now powers the Cohub desktop apps for macOS and Windows, sharing one sign-in and one set of local Runtimes with the terminal.
  
  - `cohub host serve` answers a desktop host's account and Runtime bridge methods over stdio, one JSON message per line. It starts in about 100 ms, pushes `auth.changed` and `runtime.changed` as the session file and Runtimes change, and restores folders a desktop connected and never disconnected.
  - A running Runtime streams its status to local watchers, so nothing polls it; `runtime down` from any client stops restoring that folder.
  - `cohub auth token` prints a valid access token, refreshing it under the shared lock.
  - `@neta-art/cohub/host-bridge` exports the protocol schemas a host needs, and the protocol adds the `macos` and `windows` platforms, `runtime.pickFolder` (`runtime.picker`) and `notifications.show`.
- f0d455f: Space invites can last forever, and Apps can build their own invite and guest pages.
  
  - Invite links live in the database: `ttlSeconds: null` creates a link that never expires (not for hosts), the 100-link cap is gone, and revoked, used-up, and expired links stay on record; `status` adds `expired`. `invitations.list({ status, limit, cursor })` pages through them; invitations carry `id`, `createdBy`, and `expiresAt`.
  - `auth.joinSpace({ invite, scopes?, reason? })` lets an App join the viewer to a Space through one host dialog, optionally authorizing scopes on it. `invite.get()` adds the Space description and avatar, the inviter, the guest page, and the viewer's current role; `invite.accept()` reports `joined` and needs the viewer's own account.
  - A Space can set a published public App as its guest page with `updateConfig({ guest: { appId } })`. Visitors without access and invite links open it with `shell.surface: "guest"` and `shell.invite`.
  - Managing invites now requires `member.manage` through the regular permission check, so an App session acts only with the viewer's grant.
  - CLI: `spaces invites create --never-expires`, `spaces invites ls --all`, and `spaces config --guest-app <app>`; `access set` only changes the options you pass.
- 5dde06e: Prompts can hand work to another Space and get its reply back in the calling Chat.
  
  - An agent prompt starting with a mention of another Space or Chat (from the Web, SDK, CLI or a scheduled prompt) is recorded as a note and sent there without the mention, with the chosen model; a Chat mention continues that Chat, a Space mention starts a new one. The reply arrives as a note.
  - `space.prompt({ reply: "note" | "prompt", ... })` sent from a Cohub Turn delivers the final reply back to the calling Chat; `prompt` also runs that Chat's Agent.
  - `SessionTurnOriginKind` adds `reply`, `SentTurnRef` adds `reply`, and `readSessionTurnReply()`, `readSessionTurnRelay()` and `readReplyStatus()` read the new metadata.
  - `cohub -s <spaceId> spaces prompt --reply "message"` delegates from an Agent and resumes it when the reply arrives.

### Patch Changes

- Updated dependencies [9edc179]
- Updated dependencies [f0d455f]
- Updated dependencies [5dde06e]
  - @neta-art/cohub@13.6.0

## 10.15.0

### Minor Changes

- 92d4f9e: `cohub boards simulate <board>` runs a Board's scripts locally through taps, drags, pen strokes, keys and waits, reports the changes and script errors without saving, and renders the result with screen UI using `-o`.
- 33eb744: Local Runtimes keep their model catalogs current and support the `ultra` thinking level.
  
  - A running Runtime rediscovers every Harness's models hourly; a change reaches the Space without restarting, and a Harness whose discovery fails keeps its previous models.
  - `ultra` can be selected and sent (`--thinking-level ultra`) for models that declare it. Requests are fitted to the levels a model declares, as for Cloud models.
  - Runtime capabilities carry each model's `serviceTiers` and `defaultServiceTier`.
  - The SDK exports `MODEL_THINKING_LEVELS`, `isModelThinkingLevel`, `supportedThinkingLevels`, `clampThinkingLevel` and `findRuntimeModel`.

### Patch Changes

- Updated dependencies [92d4f9e]
- Updated dependencies [33eb744]
  - @neta-art/cohub@13.5.0

## 10.14.1

### Patch Changes

- Updated dependencies [4841b8d]
  - @neta-art/cohub@13.4.0

## 10.14.0

### Minor Changes

- a1782fd: Referrals cap rewards at 5 friends per 30-day cycle, starting from the first successful referral. Invitees must finish their first conversation within 72 hours of joining.
  
  - `ReferralStatus` adds `expired` and `capped`.
  - `PublicReferral.rewardAvailable` reports whether the inviter has a reward slot left.
  - `ReferralDashboard.quota` exposes the current cycle, and `ReferralListItem.expiresAt` exposes each pending claim's deadline.
  - `cohub referrals` prints cycle usage, and `cohub referrals ls` adds an Expires column.
- 6bf0373: Sessions can record notes: messages that get no AI reply but stay in the conversation context for later turns.
  
  - `space.prompt({ mode: "note", content })` records a note immediately and returns its completed turn; notes cannot be scheduled.
  - `SessionTurnExecutionKind` adds `note`, and `isAgentTurn()` tells agent turns apart from notes and direct generations.
  - `cohub prompt --note "message"` records a note from the CLI.

### Patch Changes

- bfd9756: A plain (`decoration: "none"`) frame with a label is now a page for frame navigation and presentations: the navigator shows its name while the canvas still draws nothing. Unnamed plain frames stay see-through groups whose frames count.
  
  Hosts: no action.
- Updated dependencies [f80b96e]
- Updated dependencies [bfd9756]
- Updated dependencies [ba36f66]
- Updated dependencies [f80b96e]
- Updated dependencies [eb85c0a]
- Updated dependencies [a1782fd]
- Updated dependencies [6bf0373]
  - @neta-art/cohub@13.3.0

## 10.13.0

### Minor Changes

- 62e64d2: Boards step through frames like pages, in two dimensions, and present them. Top-level frames read in rows by where they sit; `N` and `Shift+N` move through them, arrow keys move by direction, read-only Boards swipe between them on touch and toggle one with a double tap, and focusing a selected frame shows it. A presentation fills the screen with the frame, covers everything around it and moves on with clicks, taps, swipes and keys. The editor exposes `frames`, `frameView`, `goToFrame`, `stepFrame`, `frameNeighbor`, `toggleFrameAt`, `exitFrameView` and `frameInset`; the model adds `boardFrameRegions`, `boardReadingOrder`, `boardRegionNeighbor` and `boardRegionStep`; `#focus=<frame>` now opens framed instead of selecting the frame, and `&present` launches a presentation. `cohub boards frames` lists the order and where each arrow leads.
  
  Hosts: no action. `BoardKeyCommand` gains a `frame` command; hosts that switch exhaustively over command types add a case.

### Patch Changes

- 66769b5: An Agent Turn whose payer runs out of balance mid-run now stops before its next LLM round instead of running to the end. The Turn ends interrupted with `summary.reason` `billing` and `summary.billing` carrying the balance gate's conversion payload. `cohub spaces sessions ls` shows such Sessions as `stopped: insufficient balance`, and `cohub spaces sessions turns get` explains the stop.
- 69a0d36: Displays say which platform they run (`DisplayInfo.platform`: `macos`, `windows`, `linux` or `android`) and whether they report the keyboard focus (`DisplayInfo.focus`). A `DisplayConnection` that controls such a display tracks the focused text field in `connection.focus` and emits `focus` when it changes: its bounds in display units and whether it takes a password, or `null` when no text field has the focus. `cohub spaces displays ls` shows the platform.
- Updated dependencies [66769b5]
- Updated dependencies [2a1c012]
- Updated dependencies [62e64d2]
- Updated dependencies [24af214]
- Updated dependencies [b24b577]
- Updated dependencies [69a0d36]
  - @neta-art/cohub@13.2.0

## 10.12.3

### Patch Changes

- e495e87: Upgrade Generation SDK to 0.1.41. Song 2 takes lyrics up to 4000 characters with no length cap on the style prompt or the score, waits until the server ends the task instead of giving up after 21 minutes, and accepts the optional `abc_continue`, `harmony` and `lyric_schedule` parameters.
- Updated dependencies [6326cd1]
- Updated dependencies [62d8819]
- Updated dependencies [62d8819]
- Updated dependencies [62d8819]
- Updated dependencies [e495e87]
  - @neta-art/cohub@13.1.0

## 10.12.2

### Patch Changes

- bbe88ba: Board backgrounds are layers: `board.background` holds an optional `color`, `image` (`{ src, fit, opacity }`, a public URL or Space path) and `pattern` (`none`, `dots` or `grid`), and `board.grid` holds `size` and `snap`. Layers left out follow the theme. Migration `0076_board_background_layers` rewrites stored settings, history and Save snapshots (now version 4); writes in the old shape are rejected. The stage draws the backdrop on the GPU: patterns keep their screen size, merge as the view zooms out and stay crisp while panning, and images load through the shared texture pool. Built-in themes show a 24px dot grid (square on the pixel themes). Themes declare their own `backdrop`, and `resolveBoardBackdrop(settings, theme)` resolves one for previews and exports. The canvas is now opaque.
  
  Hosts: drop `imageBackground` from stage themes and paint no backdrop behind the canvas; pass a theme `backdrop` instead. `viewLayer: "below"` needs `transparent: true`. Exports take `backgroundTexture` for `document.board.background.image` in place of `backgroundImage`.
- 3886056: Boards read incrementally. `board.get({ since })` returns the Board's metadata with `changes`, every write after that version oldest first (`[]` when nothing changed), or the whole Board when they are unavailable; `board.sync(cached)` brings a cached `{ version, document }` up to date in that one request, and `readBoardDocument(result, base)` applies any read to a document. Replicas with a cached copy now start, catch up and resync this way. `cohub boards get --since <version>` does the same.
- 79d82e3: Media previews follow one pipeline across hosts. `imageVariantUrl`, `videoFrameUrl` and `mediaPreviewCandidates` now resize Cloudflare-hosted (R2) media as well as OSS, `probeMediaInfo` reads R2 image sizes, and `variantSource` traces either back to its source. `videoFrameUrl(url, size, { fit, natural })` sizes frames like image variants, exactly when the video's size is known; `MediaPreviewSource` takes a recorded `width` and `height` for that. `loadMediaInfo` and `cachedMediaInfo` share probed facts per context.
  
  Boards load video and task covers as sized CDN frames instead of decoding the video, so they share the image pool, sharpen with zoom and shrink when idle; videos elsewhere still decode in the page. `loadVideoPreviews: false` now only skips that decoding. `boardMediaNaturalSize(item)` reads a media item's recorded size. CLI exports use the same frames.
  
  Video frames on OSS hosts, which cannot fit a frame into a box, size themselves from what is known: `BoardAssetRef.natural` lets hosts pass a video's pixel size, Boards learn each video's aspect from its first frame, and a frame that cannot sharpen without the size probes it instead of staying soft. On hosts with media metadata, the first frame waits briefly for one HEAD to be sized exactly. `videoFrameUrl` takes an `aspect`, and `fitsVideoFrames(url)` tells hosts that fit frames themselves. `loadMediaSize(url, type)` probes a size once per context.
  
  `probeVideoFrameSize` reads a JPEG frame header and stops once it has it, and no longer reports Cloudflare's scaled default frames as the video's size, which Board size settling could persist.
- 4d8b996: Public file uploads can store an image or video's size and duration (`MediaFacts`) with the object (`PublicFileUploadEntryInput.media`), so a HEAD answers them on `public.cohub.live` and `works.cohub.live`; `cohub public upload` records them from local files. Chat images record their width and height in `_meta`, so the lightbox reserves their frame. `static.neta.art` and `pages-r2.neta.art` are resized like other Cohub media hosts.
  
  Space files served from the CDN carry their recorded `media` in file responses and object metadata (served by `sessions.cohub.live`), read from the file's header bytes when it is cached to the CDN; `mediaFacts` validates such facts.
- Updated dependencies [bbe88ba]
- Updated dependencies [3886056]
- Updated dependencies [79d82e3]
- Updated dependencies [4d8b996]
- Updated dependencies [8ba32b9]
  - @neta-art/cohub@13.0.0

## 10.12.1

### Patch Changes

- Updated dependencies [4fd2d85]
- Updated dependencies [4fd2d85]
- Updated dependencies [4fd2d85]
- Updated dependencies [ea62adf]
- Updated dependencies [4fd2d85]
  - @neta-art/cohub@12.6.0

## 10.12.0

### Minor Changes

- 9b65fbe: Add custom domains for published Apps.
  
  - SDK: `apps.listDomains()`, `addDomain()`, `checkDomain()`, `removeDomain()`, the `AppDomainRecord` types, and `app.domain.updated` / `app.domain.removed` space events.
  - CLI: `cohub apps domains ls|add|check|rm`. A binding costs a one-time $5 when it goes live; `add` asks for confirmation unless `--yes` is passed.

### Patch Changes

- Updated dependencies [9b65fbe]
  - @neta-art/cohub@12.5.0

## 10.11.1

### Patch Changes

- Updated dependencies [1597942]
- Updated dependencies [1597942]
- Updated dependencies [1597942]
- Updated dependencies [1597942]
- Updated dependencies [1597942]
  - @neta-art/cohub@12.4.0

## 10.11.0

### Minor Changes

- 4110d6e: Extension items take a `preview` (`title`, `excerpt`, `cover`, `src`). Clients and exports without the type's renderer draw it as a file card, and item titles, including the selection sent to agents, use it. `boards schema extension` describes it.
  
  Hosts: write `preview` on your own item types and keep it current.

### Patch Changes

- 19c1520: Recover disconnected file bridges after the Runtime reconnects, while leaving healthy bridges and the Runtime process running.
- Updated dependencies [dcd541b]
- Updated dependencies [e95cd08]
- Updated dependencies [e95cd08]
- Updated dependencies [e95cd08]
- Updated dependencies [4110d6e]
- Updated dependencies [4110d6e]
- Updated dependencies [b01e55d]
- Updated dependencies [4110d6e]
- Updated dependencies [e95cd08]
- Updated dependencies [e95cd08]
- Updated dependencies [4110d6e]
- Updated dependencies [e95cd08]
  - @neta-art/cohub@12.3.0

## 10.10.0

### Minor Changes

- 3962c30: Add `cohub feedback` to send feedback to the Cohub team from the terminal, with file attachments, optional local Runtime diagnostics, and automatic CLI, OS, account, and Space/Chat context. 新增 `cohub feedback`，可在终端向 Cohub 团队提交反馈，支持附件、可选的本地 Runtime 诊断日志，并自动附带 CLI、系统、账号与 Space/Chat 上下文。

## 10.9.0

### Minor Changes

- d8256d6: Board views and CLI writes now use one media-sizing rule. Exports match the Cohub app's colors, card styles, fonts and previews, including video covers from Cohub-hosted media. Texture selection follows a decoded-memory budget instead of a 64-image cap. Emoji render in color, and Node exports use the variable Geist fonts.
  
  Breaking for direct export callers: `selectBoardExportAssets` now takes `{ scale, maxBytes? }`; `boardImageKeySource` is replaced by `boardAssetKeySource`, and `boardAssetKey` / `boardTextureEdge` move from `board/stage` to `board`. The SDK adds `boardRenderTheme`, `BOARD_THEME_IDS`, `settleBoardMediaSizes` and media probe helpers.

### Patch Changes

- 58a8e66: Board text wraps where the browser wraps it. Chinese, Japanese and Korean text no longer breaks early after a dash or overflows its selection box, punctuation such as `，` and `。` never starts a line, and long URLs break instead of running past their box. The canvas, the in-place editor and `cohub boards export` lay text out once, with the same lines, so editing no longer shifts text or shows it twice, and typing animations reveal text without reflowing. Shape labels align to their padding when left- or right-aligned.
  
  SDK: `setBoardTextLayouter` replaces `setBoardTextMeasurer`, taking a whole text and returning its lines. `board/render` adds `layoutTextLines`, `boardTextStyle` and `onBoardTextFontsChange`; `board` adds `layoutShapeLabel`; the editor adds `relayoutText()`. `syncTextWrapWidth` is removed.
- Updated dependencies [276874d]
- Updated dependencies [d8256d6]
- Updated dependencies [58a8e66]
  - @neta-art/cohub@12.2.0

## 10.8.3

### Patch Changes

- 37e7d36: Fix `cohub boards export` drawing images, video posters, and task previews at their native pixel size, tiled or clipped, instead of fitted to their box. The Node renderer now provides the `DOMMatrix` that texture fills need.
- 8da08b3: Prevent compressed Codex history reads from crashing when stopping at a session header or history boundary. Preserve archive errors and caller cancellation.
- 5aae8f8: Recognize cloud turn IDs in current Codex user-message records so native sync does not duplicate Cohub-started turns or create spurious conversation forks. Genuine local continuations still sync normally.
- 5c65685: `cohub runtime up` now offers shared Codex sessions to a folder that already syncs natively, instead of only on first consent; the folder's sync settings and history stay as they are. 已开启原生同步的目录，重新运行 `cohub runtime up` 时也会询问是否开启 Codex 共享会话，而不只在首次授权时询问；该目录的同步设置和历史保持不变。
- 6e8d0a6: Allow a local Runtime to recover or stop after its file bridge exits, even when descendants keep inherited pipes open.
- Updated dependencies [37e7d36]
- Updated dependencies [ec1426c]
  - @neta-art/cohub@12.1.1

## 10.8.2

### Patch Changes

- 4cb0d2b: The shared Codex app-server no longer holds a conversation after its Turn ends, so Codex Desktop can continue a conversation that Cohub ran or watched (immediately with Codex 0.164+, after Codex's idle timeout before that). A Cohub Turn on a conversation open in another app now says so instead of failing with a writer-lock error. 共享 Codex app-server 在 Turn 结束后不再占用会话，Codex 桌面端可以继续 Cohub 运行或观察过的会话（Codex 0.164+ 立即释放，更早版本在 Codex 空闲超时后释放）。会话在其他应用中打开时，Cohub Turn 会明确提示，而不是报写锁错误。

## 10.8.1

### Patch Changes

- 16dfdef: Local Runtime reconnects immediately after a dropped WebSocket instead of staying offline until in-flight Turns finish; detached Turns keep running and replay their result on the new connection. Native sync no longer re-reads or resends a transcript that hit a size limit until the file changes. Connection diagnostics record close and handshake context and the identity of oversized frames. 本地 Runtime 在 WebSocket 断开后立即重连，不再等进行中的 Turn 结束才恢复在线；断开期间的 Turn 继续执行，并在新连接上回放结果。原生同步遇到超出大小限制的会话时，在文件变化前不再反复读取和重发。连接诊断新增关闭/握手上下文与超限帧标识。
- Updated dependencies [e4e8b58]
  - @neta-art/cohub@12.1.0

## 10.8.0

### Minor Changes

- 89be906: Sync terminal Claude Code and WorkBuddy conversations to the Space, read-only, like Pi and Codex. Every harness adapter now requires a transcript reader. Rerun `cohub runtime up` to consent for the new harnesses.
- 1df0409: Add Cursor (`cursor-agent`) as a local harness: Cohub Turns hand over history and resume natively, and terminal and IDE Cursor chats sync read-only. Deploy API, Gateway and Agent before the CLI.

### Patch Changes

- d6bc322: Give Board items one reading scale. Schema defaults now match the sizes the web creates, media and task cards take a 480 long edge from every entry, and refits keep the long edge instead of the width. `boardTaskCardSize` exposes the task card sizing. `boards schema` lists the scale, and the slide examples use 960×540 pages.
- 1063e2f: Upgrade Generation SDK to 0.1.40. Seedance declarations now use the upstream resolution values: Seedance 2.0 exposes 480p, 720p, 1080p and 4k; Seedance 2.0 Fast exposes 480p and 720p; Seedance 2.5 exposes 480p, 720p and 1080p. The unsupported 2K resolution and the 3:2 and 2:3 aspect ratios are removed.
- Updated dependencies [3cdf904]
- Updated dependencies [6623e23]
- Updated dependencies [bdc38af]
- Updated dependencies [d6bc322]
- Updated dependencies [fa7e272]
- Updated dependencies [02d0414]
- Updated dependencies [e0a660e]
- Updated dependencies [1df0409]
- Updated dependencies [1063e2f]
  - @neta-art/cohub@12.0.0

## 10.7.0

### Minor Changes

- 4fee251: List Claude Code's own model catalog, including gateway-discovered models with their gateway as provider.
- 3eb3713: Add repeatable `--text <role>=<text>` to `cohub generate` for models that require text roles, such as `song2`. The positional prompt is optional when `--text` is given and stays first when both are used.

### Patch Changes

- Updated dependencies [451b5d3]
  - @neta-art/cohub@11.5.1

## 10.6.0

### Minor Changes

- 6347fa9: Local Runtime harnesses are self-contained adapters driven by one protocol registry (`LOCAL_HARNESSES` / `LOCAL_HARNESS_SPECS`), and `cohub runtime up` adds Claude Code (`--harness claude`) and WorkBuddy (`--harness workbuddy`, via the `codebuddy` CLI). Both run Cohub Turns over stream-json, carry Cohub history in their native transcripts, resume natively and restore from archives; full access maps to `acceptEdits`, read-only to `plan` with only Read/Glob/Grep and no MCP servers, and permission requests are never granted. Without `--harness`, an installed harness that cannot start is skipped with a warning. Deploy API, Gateway and Agent before updating the CLI. Bilingual summary: 本地 Runtime 的 Harness 改为由协议注册表驱动的独立适配器，并新增 Claude Code（`--harness claude`）与 WorkBuddy（`--harness workbuddy`，使用 `codebuddy` CLI）。二者通过 stream-json 执行 Cohub Turn，云端历史写入原生会话文件，可原生续接并从归档恢复；完整权限映射为 `acceptEdits`，只读映射为仅开放 Read/Glob/Grep 且不加载 MCP 的 `plan`，权限请求不会被批准。未指定 `--harness` 时，无法启动的已安装 Harness 会告警并跳过。请先部署 API、Gateway 与 Agent，再更新 CLI。

### Patch Changes

- Updated dependencies [6347fa9]
  - @neta-art/cohub@11.5.0

## 10.5.0

### Minor Changes

- 7a7aada: Expose typed cloud sandbox startup reports through `space(id).sandbox.get()` and add `cohub spaces setup [id]` to inspect startup status, script results, and log paths. Cloud sandboxes run user, mod, and Space `.agents/setup.sh` scripts after workspace bootstrap; local Spaces never run them automatically.
- 3d2540d: Add Space wallet APIs and CLI commands for balance, recharge checkout, payment confirmation, and ledger activity.

### Patch Changes

- e5699d0: Support cursor pagination through existing file-list methods. Automatically collect directory pages for legacy SDK and CLI calls, while retaining compatibility with older APIs and local sandboxes.
- Updated dependencies [7a7aada]
- Updated dependencies [e5699d0]
- Updated dependencies [3d2540d]
  - @neta-art/cohub@11.4.0

## 10.4.4

### Patch Changes

- eb8d955: Lower the default sandbox idle TTL to 1 hour in production and 5 minutes in development, previously 12 hours and 10 minutes. The API default Space policy, the CLI `spaces create` default and the settings page all read `getDefaultSandboxIdleTtl`, so the value lives in one place. Spaces that already store an auto-destroy policy keep their TTL.
- Updated dependencies [eb8d955]
  - @neta-art/cohub@11.3.4

## 10.4.3

### Patch Changes

- cbd3820: Upgrade Generation SDK to 0.1.39. Generation declarations can use the `newapi.audioGenerations` adapter for song generation from a style prompt, lyrics and an optional ABC score.
- Updated dependencies [7a88ef2]
- Updated dependencies [cbd3820]
  - @neta-art/cohub@11.3.3

## 10.4.2

### Patch Changes

- b30fd14: Preserve chapter focus tracks when combining Board animations, with frame focus as the chapter-start fallback. Describe camera value types, units and composition through `boards schema camera`, including field queries.
- aa51893: Upgrade Generation SDK to 0.1.38. Generation types include `3d` content blocks, the `3d` model category, model `operations` selected by the `operation` parameter, `array` parameters, and `multipleOf` on number parameters. `cohub generate` probes only image, video, and audio outputs for media details.
- 0fdff05: Raise the single-file upload limit from 1 GiB to 2 GiB. Upload rejections now carry a structured `code` — `file_too_large`, `upload_batch_too_large`, `upload_too_many_files`, or `upload_rate_limited` with `retryAfterSeconds` — exported from the SDK as `UPLOAD_ERROR_*` constants, alongside `batchUploadEntries` for splitting large uploads under the batch caps.
- 7be7af4: Name files with one shared MIME table, now including 3D models (`.glb`, `.gltf`, `.stl`, `.obj`, `.3mf`, `.usdz`). The SDK exports `mimeTypeForPath` and `isTextMime`; `cohub public upload` serves every known type with its proper content type.
- Updated dependencies [f18264d]
- Updated dependencies [b30fd14]
- Updated dependencies [aa51893]
- Updated dependencies [0fdff05]
- Updated dependencies [7be7af4]
  - @neta-art/cohub@11.3.2

## 10.4.1

### Patch Changes

- d188747: Pin sandboxd to v2.68.0, the first release with Windows binaries.

## 10.4.0

### Minor Changes

- 5733c93: Support `cohub runtime up` on Windows. The CLI downloads the Windows `cohub-sandboxd.exe`, runs npm-installed Pi/Codex through their Node entry instead of `.cmd` shims, uses named pipes for the sandboxd control channel and the Pi extension, and refuses to start from an elevated terminal. `--display` shares the primary monitor by default, as on macOS. Git for Windows is required (or set `COHUB_BASH`). Codex's shared app-server is unavailable on Windows, so terminal Codex chats sync read-only there. Linux and macOS behavior is unchanged. Bilingual summary: 支持在 Windows 上运行 `cohub runtime up`：下载 Windows 版 `cohub-sandboxd.exe`，通过 Node 入口直接启动 npm 安装的 Pi/Codex（不再经过 `.cmd` shim），sandboxd 控制通道与 Pi 扩展改用 named pipe，并拒绝在管理员终端中启动；`--display` 与 macOS 一样默认共享主显示器。需要安装 Git for Windows（或设置 `COHUB_BASH`）。Windows 上无法连接 Codex 共享 app-server，终端 Codex 会话为只读同步。Linux 与 macOS 行为不变。

### Patch Changes

- 66ed27c: Initialize script worker fonts consistently with native Board text, expose inspection bounds and inherited opacity with explicit coverage, and support targeted schema field lookup. Clarify safe Board authoring and animation verification workflows.
- 9551b8b: Release intermediate native Canvas surfaces eagerly during Board exports, avoid redundant image copies, and release script drawing surfaces after each frame. Board CLI exports now preflight video dimensions, enforce a configurable decoded-image memory budget, and expose render-stage memory diagnostics through `NODE_DEBUG=cohub:board-export`.
- Updated dependencies [66ed27c]
- Updated dependencies [9551b8b]
  - @neta-art/cohub@11.3.1

## 10.3.0

### Minor Changes

- dcb3bbc: `cohub boards schema` now explains every Board field: descriptions come from the protocol schema, so item, track, animation and settings fields say what they mean. `cohub boards schema script` prints the script attachment and the module API, exported from the SDK as `BOARD_SCRIPT_API`. `cohub boards -h` lists every Board command.
- bebc55d: Add live hosted Room connections with bidirectional NDJSON CLI commands, member synchronization, and retained-event replay. Add participant-scoped RTC authorization and a pluggable PeerConnection factory. The CLI supports isolated, opt-in RTC media/data workers with PCM/I420 or Opus/VP8 file or pipe inputs and bounded binary or segmented-file outputs. RTC runs in an on-demand Go/Pion helper (`cohub-rtc`) that the CLI downloads and verifies; FFmpeg is needed only for format conversion.

### Patch Changes

- Updated dependencies [dcb3bbc]
- Updated dependencies [bebc55d]
  - @neta-art/cohub@11.3.0

## 10.2.0

### Minor Changes

- ad8e425: Add decision model calls. `space.decision()` answers `noul` (yes/no), `choice`, and `score` questions about text, a JSON object, or images with calibrated probabilities, through `POST /api/spaces/:id/decisions`. Images can be https or data URLs. The CLI adds `cohub decision` and `cohub spaces decision`, which read questions from inline JSON or a file and upload local `--image` files as WebP first.
  
  新增决策模型调用。`space.decision()` 通过 `POST /api/spaces/:id/decisions`，针对文本、JSON 对象或图片回答 `noul`（肯定或否定）、`choice`（单选）和 `score`（打分）问题，并给出校准过的概率。图片可以是 https URL 或 data URL。CLI 新增 `cohub decision` 和 `cohub spaces decision`，问题可以写成内联 JSON 或放在文件里，本地 `--image` 图片会先转成 WebP 并上传。

### Patch Changes

- b2d943d: Upgrade Generation SDK to 0.1.35. Generation model declarations accept the `decision` category with `systemOneExamples` and `decisionsExamples`.
- Updated dependencies [c13c4af]
- Updated dependencies [ad8e425]
- Updated dependencies [b2d943d]
- Updated dependencies [2aa1722]
  - @neta-art/cohub@11.2.0

## 10.1.0

### Minor Changes

- cbbb519: Allow the SDK and CLI to override service endpoints through environment variables while retaining production and development defaults. Add the CLI `--base-url` flag and the SDK `webBaseUrl` option. Isolate CLI login sessions, Home Space caches, and Runtime directory bindings by API base URL.

### Patch Changes

- Updated dependencies [56abacd]
- Updated dependencies [be2784e]
- Updated dependencies [8d37cc6]
- Updated dependencies [cbbb519]
  - @neta-art/cohub@11.1.0

## 10.0.0

### Major Changes

- 0a6b12a: Replace the standalone Sketch item with a shared script attachment for Board items and a `custom` content container. Add isolated module instances, native scene effects, Canvas drawing, local input and explicit document commits. Browser and CLI exports share the script runtime and ESM module loading contract.
  
  Existing Sketch documents must move `props.src`, `props.params` and `props.seed` into `script`, change `type` to `custom`, and leave `props` empty. Stored documents are not rewritten automatically.

### Minor Changes

- 0819b10: **App rooms beyond the App**: a room keeps the latest 1,000 published events (up to 512 KB), so a reconnect replays what it missed and `room.history()` shows a late joiner what came before. `room.invite()` lets someone outside the App join — a person in a terminal, or an Agent — and members now carry their `kind` (`user`, `agent`, `cli`) and an Agent's `model`. The new `cohub rooms` commands (`create`, `join`, `get`, `events`, `publish`, `presence`, `invite`, `leave`) and `client.rooms` hold a seat without a connection; `cohub rooms events --wait` returns when someone else publishes, so an Agent can wait in the background and wake to the room.
- bd63932: Make Board animation previews and exports consistent: preserve CSS alpha, sample trails when seeking, follow animation cameras, and stream export frames with cancellation and bounded memory. Add plain frame containers, shared text/layout inspection, and helpers for chapter composition and equal-distance path sampling. Expose inspection, sequence compilation and path sampling in the CLI, with clearer animation schema semantics.
- 9da65cc: Support stable public HTTP(S) URLs in Board image, video, audio and file sources while retaining relative Space paths. Add shared media resolution and creation helpers, batch item insertion, extensionless image loading, and safe remote audio downloads for CLI export. Published Boards distinguish captured files from live external media references.

### Patch Changes

- 152521b: Render image `crop` on Boards, and draw frame borders in their authored color with `dash` and `trim`, matching shapes. A frame with an empty label shows no title.
- e3bd875: Keep Codex's native model list and reasoning capabilities for custom providers without requiring a separate model catalog file. Local spaces can select all models returned by Codex instead of only the configured default.
- 6d46e98: Upgrade Generation SDK to 0.1.33, adding Doubao ASR transcription support with optional text prompts.
- Updated dependencies [ab854d7]
- Updated dependencies [0819b10]
- Updated dependencies [0fc09da]
- Updated dependencies [9ef1fbd]
- Updated dependencies [bd63932]
- Updated dependencies [152521b]
- Updated dependencies [9da65cc]
- Updated dependencies [9146d58]
- Updated dependencies [0a6b12a]
  - @neta-art/cohub@11.0.0

## 9.1.2

### Patch Changes

- 4002d97: Board is split into layers, so other apps can embed and extend it. `@neta-art/cohub/board` is the model and now defines item types: `defineBoardItem` declares a type (namespaced extension types like `acme.order` with a props schema, or a built-in) and `createBoardRegistry` collects them for one editor, stage or export. New subpaths carry what used to live only in the Cohub web app: `board/editor` is a framework-free editor engine (`createBoardEditor`, state read through getters and `subscribe(channel, listener)`, so it plugs into `useSyncExternalStore`, Svelte or signals); `board/replica` keeps a local copy in step with the server (`createBoardReplica({ remote: space.board(id), storage })`); `board/stage` draws an editor with PixiJS and routes input to it (`mountBoardStage`), with DOM item views for content the canvas cannot host. Breaking: `board/headless` is now `board/export/node` (`createBoardHeadlessRenderer` → `createNodeBoardRenderer`, `createBoardHeadlessSketchHost` → `createNodeBoardSketchHost`, `BoardHeadless*` types → `BoardNode*`, `boardHeadlessMimeType` → `boardImageMimeType`); the player (`createBoardPlayer`, `nextLocalPlayback`, `playbackTimeAt`) is imported from `board/player` only; the global `registerShapeDefinition`, `registerBoardCardRenderer` and `shapeBounds`/`shapeHitTest`/`shapeCapabilities` are replaced by a registry (`registry.capabilities(item)` and friends) and `createBoardCardRendererResolver(renderers)`; `BoardClient` is constructed from `{ http, websocket, spaceId, boardId }` (use `space.board(id)` as before). Stored documents are unchanged.
  
  Board 拆分为分层结构，方便其他应用嵌入和扩展。`@neta-art/cohub/board` 是模型层，现在负责定义 item 类型：`defineBoardItem` 声明一种类型（带 props schema 的命名空间扩展类型如 `acme.order`，或内置类型），`createBoardRegistry` 为一个编辑器、舞台或导出汇总这些类型。原本只存在于 Cohub web 应用中的能力移到新的子路径：`board/editor` 是与框架无关的编辑器引擎（`createBoardEditor`，通过 getter 和 `subscribe(channel, listener)` 读取状态，可直接接入 `useSyncExternalStore`、Svelte 或 signals）；`board/replica` 维护与服务端同步的本地副本（`createBoardReplica({ remote: space.board(id), storage })`）；`board/stage` 用 PixiJS 绘制编辑器并把输入交给它（`mountBoardStage`），画布无法承载的内容可用 DOM item view 呈现。破坏性变更：`board/headless` 改为 `board/export/node`（`createBoardHeadlessRenderer` → `createNodeBoardRenderer`，`createBoardHeadlessSketchHost` → `createNodeBoardSketchHost`，`BoardHeadless*` 类型 → `BoardNode*`，`boardHeadlessMimeType` → `boardImageMimeType`）；播放器（`createBoardPlayer`、`nextLocalPlayback`、`playbackTimeAt`）只从 `board/player` 导入；全局的 `registerShapeDefinition`、`registerBoardCardRenderer` 以及 `shapeBounds`/`shapeHitTest`/`shapeCapabilities` 由注册表（`registry.capabilities(item)` 等）和 `createBoardCardRendererResolver(renderers)` 取代；`BoardClient` 改为用 `{ http, websocket, spaceId, boardId }` 构造（照常使用 `space.board(id)` 即可）。已存储的文档不受影响。
- 3a91a3c: Preserve Pi/Codex reasoning capabilities in local Runtime model catalogs so the web picker can offer supported thinking levels, and mark each Harness's default model and thinking level. Forward explicit selections to the native Harness, including Codex's `none` value for Cohub `off`.
- 9c7f218: Session tables (`cohub spaces sessions ls|get`, `cohub me sessions`) show a Status column: `running`, `queued`, `stopping`, `failed`, or `interrupted`. Idle sessions and user-initiated stops stay blank, matching the web list.
- Updated dependencies [4002d97]
- Updated dependencies [3a91a3c]
- Updated dependencies [697519c]
  - @neta-art/cohub@10.0.0

## 9.1.1

### Patch Changes

- 654a9bb: Fix local Runtime image attachments failing with `Invalid IP address: undefined`, and include the network reason in Runtime `fetch failed` errors.
- Updated dependencies [3f9f043]
- Updated dependencies [a4c7c0e]
  - @neta-art/cohub@9.0.1

## 9.1.0

### Minor Changes

- f75595e: `cohub runtime up` offers screen sharing by default on macOS and Linux X11: press Enter to accept, `--no-display` opts out, and `--yes` authorizes it along with local execution and native sync. Headless and Wayland-only sessions skip the offer, and reusing a running Runtime keeps its current screen configuration unless you override it. The pinned sandboxd binary moves to `v2.61.1`.
  
  The Board commands are refined for the v3 document model. `boards get` replaces `boards inspect`, `--only` now accepts `board` alongside `items` and `animations` and always keeps the version metadata, and `boards preset` emits bare `tracks` by default, wrapping them in an animation only when `--animation` is passed. `boards export` renames `--background` to `--paper`. The Board authoring guide moves to `skills/cohub-board/SKILL.md`, and the CLI README and developer docs are rewritten around the document-as-JSON model.
  
  `cohub runtime up` 在 macOS 和 Linux X11 上默认提供屏幕共享：回车接受，`--no-display` 关闭，`--yes` 连同本地执行与原生同步一并授权。无桌面和仅 Wayland 的会话会跳过该询问；复用运行中的 Runtime 时，除非显式覆盖，否则保留当前屏幕配置。内置的 sandboxd 版本升级到 `v2.61.1`。
  
  Board 命令围绕 v3 文档模型做了打磨。`boards inspect` 由 `boards get` 取代；`--only` 现支持 `board`，与 `items`、`animations` 并列，且始终保留版本元数据；`boards preset` 默认输出裸 `tracks`，仅在传入 `--animation` 时才包成动画。`boards export` 将 `--background` 重命名为 `--paper`。Board 编写指南迁移到 `skills/cohub-board/SKILL.md`，CLI README 与开发者文档围绕「文档即 JSON」的模型重写。

## 9.0.0

### Major Changes

- 6f2310b: Board v3 replaces the v2 node, connection, composition and clip APIs with one document containing `board`, `items` and `animations`. The SDK's Board exports now expose the v3 model, layout and patch types instead of the old document, connection and mutation helpers. Migrate Board writes to `apply()` with JSON Merge Patch (`null` deletes; unmentioned fields stay), and author animations as property tracks with keyframes. The CLI replaces the old Board domain commands with `cohub boards get`, `apply`, `history`, `schema` and `preset`, plus timeline playback commands; existing Board scripts must be updated. The server migration archives each Board's complete v2 state in a migration transaction before converting it and dropping the old tables. That data migration does not preserve compatibility with v2 SDK calls or CLI scripts.
  
  Board v3 将 v2 的 node、connection、composition 和 clip API 替换为包含 `board`、`items` 和 `animations` 的统一文档。SDK 的 Board 导出改为 v3 的 model、layout 和 patch 类型，不再提供旧的 document、connection 和 mutation 辅助接口。Board 写入请迁移到 `apply()`，使用 JSON Merge Patch（`null` 删除字段，未提及的字段保持不变）；动画改为使用带关键帧的属性轨道。CLI 用 `cohub boards get`、`apply`、`history`、`schema`、`preset` 和时间线播放命令替换旧的 Board 领域命令，既有 Board 脚本需要同步升级。服务端迁移会先将每个 Board 的完整 v2 状态归档到迁移事务，再转换数据并删除旧表；数据迁移不意味着兼容 v2 SDK 调用或 CLI 脚本。

### Minor Changes

- 163b9b1: Search merges sessions and turns into chats. `GlobalSearchType` is now `chat | space | label`: a `chat` result is one session, titled like the chat lists, with `titleHighlights`, its best-matching user message as `hit` (`turnId`, `sequence`, `excerpt`, `highlights`), and `matchCount` for the title plus every matching message. `turnId`, `sequence`, and `sessionTitle` are gone from results, and `search.query()` drops `groupTurns`. Chats are searched in Spaces the viewer owns or belongs to plus chats they created or joined elsewhere; pass `spaceId` to search every chat they may view in one Space. Queries shorter than three characters match chat titles unless scoped to a Space. `cohub search --types` accepts `chat,space,label`, and chat rows show the matching message.
  
  搜索把 session 和回合合并为对话。`GlobalSearchType` 改为 `chat | space | label`：一条 `chat` 结果对应一个 session，标题与对话列表一致，附带 `titleHighlights`、命中度最高的用户消息 `hit`（`turnId`、`sequence`、`excerpt`、`highlights`），以及包含标题在内的匹配数 `matchCount`。结果中移除了 `turnId`、`sequence` 和 `sessionTitle`，`search.query()` 不再支持 `groupTurns`。对话默认在用户拥有或所属的 Space 中搜索，并包含用户在其他 Space 创建或参与的对话；传入 `spaceId` 可搜索该 Space 中用户有权查看的全部对话。少于三个字符的查询只匹配对话标题，指定 Space 时除外。`cohub search --types` 接受 `chat,space,label`，对话行显示命中的消息。
- c033f85: Displays report who watches them: `DisplayInfo.viewers` lists each viewer's `userId` and whether they `control` the screen, live on the Runtime status and on an open `DisplayConnection`. Watching, stills and element trees now take `sandbox.view`; steering a screen, scripted input and virtual screens take `command.execute`, so builders and their agents can use them. `space.displays.connect(id, { control: false })` opens a watch-only view. A person's live input comes first: scripted input in flight is cancelled and new input waits two seconds, failing with `display_preempted`. `space.displays.tree(id, { actionable: true })` returns only the elements that take an action. The CLI adds `cohub spaces displays tree --actionable`, a Watching column in `ls`, and prints the display's web link after `start`.
  
  Displays 会报告谁在查看：`DisplayInfo.viewers` 列出每位查看者的 `userId` 以及是否可以 `control` 这块屏幕，Runtime 状态和已打开的 `DisplayConnection` 都会实时更新。查看画面、截图和读取控件树改为需要 `sandbox.view`；操作屏幕、脚本输入和虚拟屏改为需要 `command.execute`，Builder 和他们的 Agent 也能使用。`space.displays.connect(id, { control: false })` 打开只读画面。人的实时操作优先：正在执行的脚本输入会被取消，之后两秒内的新输入以 `display_preempted` 失败。`space.displays.tree(id, { actionable: true })` 只返回可操作的控件。CLI 新增 `cohub spaces displays tree --actionable`，`ls` 增加「Watching」一列，`start` 后会输出这块屏幕的 Web 链接。
- 48dcf2f: Displays: screens a Space's machine shares — a phone from the Android app, or a computer from `cohub runtime up --display` (macOS, Linux X11, or a virtual `xvfb` screen). `space.displays` lists them (`list()`), takes stills (`capture(id, { format, quality, maxSize })`), sends input (`input(id, events)`) and opens live WebRTC views: `space.displays.connect(id, { control })` resolves a `DisplayConnection` whose `stream` plays in a `<video>`, with `sendInput()`, `requestKeyframe()`, `pause()` / `resume()` (stop the video while nobody watches and restart it on a key frame, keeping the connection), `stats()` (direct or relay and its protocol, round trip, fps, bitrate, jitter buffer and decode time per frame, packets lost, freezes), `state` and `close()`. Input coordinates are normalized to the display; `compileDisplayActions(actions, width, height)` turns tap (with `count` and `button`), long press, swipe, scroll, type, key (including shortcuts such as `Control+a`), system and wait actions in pixels of an image into one scheduled batch. A display reports whether it is a `desktop` (mouse and keyboard), which `system` buttons it has, which permissions it still `needs`, and whether it has an element `tree`: `space.displays.tree(id)` reads its interface as elements, and `element` input events (or a `ref` on tap, long press, type and scroll actions) act on them. `startVirtual()` / `stopVirtual()` run a sandbox's virtual screen where `list()` reports one. `RuntimeStatus.displays` reports what the Runtime shares. The host bridge adds the `display` capability (`display.status`, `display.share`, `display.stop`, `display.openControlSettings`, `display.changed`). The CLI adds `cohub spaces displays ls | capture | tap | long-press | swipe | scroll | type | key | press | act`, `tree`, `start` and `stop`, refs on `tap`, `long-press`, `type --into` and `scroll --in`, `--screenshot` after any action, coordinates in the latest screenshot's pixels, `runtime up --display [screen]`, and `runtime status` lists shared displays.
  
  新增 Displays：Space 所在机器共享的屏幕——Android 应用共享的手机屏幕，或 `cohub runtime up --display` 共享的电脑屏幕（macOS、Linux X11，或 `xvfb` 虚拟屏）。`space.displays` 可列出屏幕（`list()`）、截图（`capture(id, { format, quality, maxSize })`）、发送输入（`input(id, events)`），并通过 WebRTC 打开实时画面：`space.displays.connect(id, { control })` 返回 `DisplayConnection`，其 `stream` 可直接在 `<video>` 中播放，并提供 `sendInput()`、`requestKeyframe()`、`pause()` / `resume()`（无人观看时停止画面、保留连接，恢复时从关键帧重新开始）、`stats()`（直连或中继及其协议、往返时延、帧率、码率、每帧抖动缓冲与解码耗时、丢包、卡顿）、`state` 和 `close()`。输入坐标按屏幕归一化；`compileDisplayActions(actions, width, height)` 把以图片像素表示的点按（支持 `count` 与 `button`）、长按、滑动、滚动、输入、按键（包括 `Control+a` 这样的快捷键）、系统键和等待动作编译为一个按时间线执行的输入批次。屏幕会说明自己是否为 `desktop`（鼠标与键盘输入）、有哪些 `system` 系统按键、还 `needs` 哪些权限，以及是否支持控件 `tree`：`space.displays.tree(id)` 以控件形式读取界面，`element` 输入事件（或在点按、长按、输入、滚动动作上带 `ref`）直接操作控件。`startVirtual()` / `stopVirtual()` 在 `list()` 报告可用时启停沙箱的虚拟屏幕。`RuntimeStatus.displays` 报告 Runtime 共享的屏幕。宿主桥新增 `display` 能力（`display.status`、`display.share`、`display.stop`、`display.openControlSettings`、`display.changed`）。CLI 新增 `cohub spaces displays ls | capture | tap | long-press | swipe | scroll | type | key | press | act` 、`tree`、`start`、`stop`，`tap`、`long-press`、`type --into`、`scroll --in` 支持控件引用，任意操作可加 `--screenshot`，坐标默认按最近一次截图的像素，以及 `runtime up --display [screen]`；`runtime status` 会列出共享的屏幕。
- 7f73921: Add `cohub spaces files cp`, an scp-style copy with `cp` semantics (`-r`, `-n`, `-p`): `<space>:<path>` names a Space by id, `username/slug`, or own slug; bare paths are the current Space when `-s` or `COHUB_SPACE_ID` declares one and local files otherwise. Copies between Spaces run server-side without passing content through the CLI; local files are uploaded or downloaded. `spaces files upload` now uploads in parallel and splits large uploads into batches. `cohub spaces files cat` now streams raw bytes, so `cat <path> > file` saves binary files intact. The SDK adds `files.copy()`, `files.getCopy()`, `files.waitForCopy()`, `files.open()`, `parseSpaceRef()` and the upload limit constants.
  
  新增 `cohub spaces files cp`，用法和 `scp` 一致、语义和 `cp` 一致（支持 `-r`、`-n`、`-p`）：`<space>:<path>` 可以用 ID、`username/slug` 或自己 Space 的 slug 指向某个 Space；用 `-s` 或 `COHUB_SPACE_ID` 声明了当前 Space 时，不带前缀的路径指当前 Space，否则指本地文件。Space 之间的拷贝在服务端完成，文件内容不经过 CLI；本地文件走上传或下载。`spaces files upload` 改为并发上传，并会把大批量上传自动分批。`cohub spaces files cat` 改为直接输出原始字节，`cat <path> > file` 可以完整保存二进制文件。SDK 新增 `files.copy()`、`files.getCopy()`、`files.waitForCopy()`、`files.open()`、`parseSpaceRef()` 和上传限额常量。
- b2af94e: Space commands no longer fall back to Home when no target is given. Only commands that start new work — `prompt`, `completion`, `generate`, `apps`, and `public` — still use Home; everything else, such as `spaces files`, `run`, `checkpoints`, `mods`, and `members`, needs `-s`, `COHUB_SPACE_ID`, or a directory bound with `cohub runtime up`, and otherwise exits with an error. `-s` and `COHUB_SPACE_ID` now accept a Space ID, a slug you own such as `home`, or `username/slug`, so `cohub -s home spaces files ls` targets Home explicitly. The Home fallback now always resolves the account's own Home: the earlier lookup could pick another user's Home you are a member of, or your most recent Space, and the old `default-space.json` cache is discarded. The SDK adds `spaces.ensureHome()` (`POST /api/me/spaces/home`), which returns the account's own Home and creates it on first use, and exports `HOME_SPACE_SLUG`. `spaces.getDefault()` stays as the landing default and only returns Spaces you own: your Home, else your most recent Space, else a newly created Home. `parseSpaceRef()` reads 32-character short IDs as IDs and returns every ID in canonical hyphenated form.
  
  没有指定目标时，Space 命令不再回退到 Home。只有 `prompt`、`completion`、`generate`、`apps`、`public` 这类开启新工作的命令仍会使用 Home；其余命令（比如 `spaces files`、`run`、`checkpoints`、`mods`、`members`）需要 `-s`、`COHUB_SPACE_ID`，或用 `cohub runtime up` 绑定过的目录，否则直接报错。`-s` 和 `COHUB_SPACE_ID` 现在可以填 Space ID、自己 Space 的 slug（比如 `home`），或 `username/slug`，所以 `cohub -s home spaces files ls` 就能明确指向 Home。回退时现在一定解析到账号自己的 Home：之前的查询可能选中你作为成员加入的别人的 Home，或者你最近使用的 Space；旧的 `default-space.json` 缓存会被丢弃。SDK 新增 `spaces.ensureHome()`（对应 `POST /api/me/spaces/home`），返回账号自己的 Home，第一次调用时会自动创建；同时导出 `HOME_SPACE_SLUG`。`spaces.getDefault()` 继续作为进入应用时的默认落点，现在只返回你自己的 Space：优先是 Home，其次是你最近使用的 Space，都没有时新建 Home。`parseSpaceRef()` 会把 32 位短 ID 识别为 ID，并统一返回带连字符的标准格式。
- 0460ef2: Turns record which Turn prompted them, and callers record whom they prompted. A Turn created by a prompt from another Turn — including across Spaces, and including scheduled prompts, background task notifications, and hooks — keeps its immediate caller in `meta.origin`; read it with `readSessionTurnOrigin(meta)` (`SessionTurnOrigin`: `kind`, `spaceId`, `sessionId`, `turnId`, optional `toolCallId` and `depth`). A caller Turn lists the Turns it prompted in `meta.messagesSent`, read with `readSentTurns(meta)`; each `SentTurnRef` carries the child's `spaceId`, `sessionId`, `turnId`, and the `toolCallId` that sent it, and the caller's watchers receive a `session.turn.updated` as each child is created. `cohub references query turn:<id> --kinds turn_trigger` follows these edges in either direction, and `cohub spaces sessions turns get` prints the Turn's origin and the Turns it sent.
  
  Turn 现在会记录是哪个 Turn 触发了自己，发起方也会记录自己触发了谁。由其他 Turn 发起的 Turn（包括跨 Space 的调用，以及定时任务、后台任务通知和 hook）会在 `meta.origin` 中保存直接发起方，可用 `readSessionTurnOrigin(meta)` 读取（`SessionTurnOrigin`：`kind`、`spaceId`、`sessionId`、`turnId`，以及可选的 `toolCallId` 和 `depth`）。发起方 Turn 在 `meta.messagesSent` 中列出它触发的 Turn，可用 `readSentTurns(meta)` 读取；每条 `SentTurnRef` 带有被触发方的 `spaceId`、`sessionId`、`turnId`，以及发出它的 `toolCallId`。每创建一个被触发的 Turn，正在查看发起方的客户端都会收到 `session.turn.updated`。`cohub references query turn:<id> --kinds turn_trigger` 可双向查询这些关系，`cohub spaces sessions turns get` 会输出 Turn 的发起方和它触发的 Turn。
- 3ef6c78: Usage responses carry `totals`, one figure for LLM and generation together: `totalTokens`, `requestCount`, `successCount`, `errorCount`, and `costTotal`. `space.usage.get()`, `space.activity.get()`, and `user.getActivity()` all return it; `summary` stays LLM only. Space activity zeroes `totals.costTotal` for viewers who cannot see cost. `cohub me activity`, `cohub spaces usage`, and `cohub spaces activity` now report these totals, so requests and cost include generation calls, and a Space whose only spend is generation still shows its cost.
  
  用量响应新增 `totals`，把 LLM 与生成调用合并为一组数据：`totalTokens`、`requestCount`、`successCount`、`errorCount` 和 `costTotal`。`space.usage.get()`、`space.activity.get()` 和 `user.getActivity()` 都会返回它；`summary` 仍只统计 LLM。对无权查看费用的成员，Space activity 中的 `totals.costTotal` 为 0。`cohub me activity`、`cohub spaces usage` 和 `cohub spaces activity` 改为输出这组合计，请求数与费用都包含生成调用，只有生成费用的 Space 也能正常显示费用。

### Patch Changes

- 74b11c3: `cohub spaces usage` hides the Cost column when cost is not visible to you. Space usage and Space activity now report cost only to viewers with `member.view`.
  
  `cohub spaces usage` 在你无权查看费用时不再显示 Cost 列。Space usage 和 Space activity 只向拥有 `member.view` 权限的用户返回费用。
- 9d2bc61: `spaces.list()` now returns a paginated page. `GET /api/spaces` with query parameters returns `{ items, pageInfo }`, and `spaces.list()` accepts `{ limit, cursor, filter, query, name, recentSpaces }` with `filter` one of `recent`, `all`, `mine`, `pinned`, or `archived`; it always sends `filter`, defaulting to `recent`. The previous `list(fetch)` call shape still works, but the resolved value is now `SpaceListPage`, so callers that expected `SpaceRecord[]` must read `page.items`. Listing a very large account no longer ships every Space in one response. For clients built before pagination, a bare `GET /api/spaces` with no query parameters still returns an array, now capped at the 100 most recently active Spaces, archived ones included, latest activity first, and marked with a `Deprecation` header; it will be removed in a later release.
  
  `spaces.list()` 现在返回分页结果。带查询参数的 `GET /api/spaces` 返回 `{ items, pageInfo }`；`spaces.list()` 接受 `{ limit, cursor, filter, query, name, recentSpaces }`，`filter` 可取 `recent`、`all`、`mine`、`pinned`、`archived`，并且总会带上 `filter`，默认 `recent`。旧的 `list(fetch)` 调用形式仍可用，但返回值变为 `SpaceListPage`，原先期望 `SpaceRecord[]` 的调用方需要读取 `page.items`。Space 数量很大的账号不再在一次响应里返回全部数据。为兼容分页之前的客户端，不带任何查询参数的 `GET /api/spaces` 仍返回数组：最多包含最近活跃的 100 个 Space（含已归档），按最近活动排序，并带有 `Deprecation` 响应头，后续版本会移除。
- Updated dependencies [b2af94e]
- Updated dependencies [80c10e4]
- Updated dependencies [6f2310b]
- Updated dependencies [163b9b1]
- Updated dependencies [4b0686b]
- Updated dependencies [65b9d84]
- Updated dependencies [c033f85]
- Updated dependencies [48dcf2f]
- Updated dependencies [ef084ae]
- Updated dependencies [7b1e3c9]
- Updated dependencies [996ade9]
- Updated dependencies [b6aceb7]
- Updated dependencies [127af6c]
- Updated dependencies [e0b8a9b]
- Updated dependencies [f75e5e7]
- Updated dependencies [f76accd]
- Updated dependencies [4d342ee]
- Updated dependencies [7f73921]
- Updated dependencies [9013550]
- Updated dependencies [b2af94e]
- Updated dependencies [d94a259]
- Updated dependencies [9d2bc61]
- Updated dependencies [0460ef2]
- Updated dependencies [3ef6c78]
- Updated dependencies [806f4d3]
  - @neta-art/cohub@9.0.0

## 8.4.1

### Patch Changes

- 780e81a: A lighter, faster CLI. The Board renderer and PixiJS are bundled into `boards export` and load only when exporting, and sharp loads only for image uploads, so the install shrinks from about 156 MB to 70 MB and every command starts about 0.2 s faster. Self-update now checks the registry first and reinstalls only for a newer release, instead of reinstalling every 6 hours, which briefly removed the `cohub` bin while other commands ran; the last check is recorded in `~/.cache/cohub-cli/self-update.json`. `boards export` now renders with Geist like the web app: the font files ship with the CLI (about 100 KB) instead of being looked up in a package it never installed, and symbols Geist lacks, such as subscripts and superscripts, fall back to a host sans instead of drawing as boxes.
  
  CLI 更轻更快。Board 渲染器和 PixiJS 打包进 `boards export`，只在导出时加载；sharp 只在上传图片时加载。安装体积从约 156 MB 降到 70 MB，每条命令启动快约 0.2 秒。自更新先查询 registry，只有新版本才重装，不再每 6 小时无条件重装（重装期间 `cohub` 命令会短暂消失，影响同时运行的命令）；最近一次检查记录在 `~/.cache/cohub-cli/self-update.json`。`boards export` 现在和网页一样用 Geist 渲染：字体文件随 CLI 一起发布（约 100 KB），不再去一个从未安装的包里查找；Geist 没有的符号（如上下标）会回退到系统无衬线字体，不再显示成方框。
- 329b5df: `cohub desktop open` fails fast when the desktop that started the chat is gone. The target tab now accepts a command before running it; one nobody accepts within 10 seconds (closed, asleep, or offline) settles as `no_active_client` instead of waiting out the timeout, and a tab that wakes up later never opens it. A plain open waits up to 30 seconds by default, an App `--call` still waits up to 10 minutes. SDK: `desktop.accept()`, `defaultDesktopCommandTimeoutMs()`, `DESKTOP_COMMAND_ACCEPT_TIMEOUT_MS`, and `DESKTOP_COMMAND_OPEN_TIMEOUT_MS`; `desktop.run()` and `desktop.wait()` pick the default from the command.
  
  发起 Chat 的桌面不在时，`cohub desktop open` 会很快失败。目标标签页先接收命令再执行；10 秒内没有标签页接收（已关闭、睡眠或离线）就结算为 `no_active_client`，不再等满超时，之后才醒来的标签页也不会再打开它。普通打开默认最多等 30 秒，App 的 `--call` 仍最多等 10 分钟。SDK 新增 `desktop.accept()`、`defaultDesktopCommandTimeoutMs()`、`DESKTOP_COMMAND_ACCEPT_TIMEOUT_MS` 和 `DESKTOP_COMMAND_OPEN_TIMEOUT_MS`；`desktop.run()` 和 `desktop.wait()` 按命令选择默认等待时长。
- Updated dependencies [780e81a]
- Updated dependencies [329b5df]
- Updated dependencies [73211f9]
  - @neta-art/cohub@8.24.0

## 8.4.0

### Minor Changes

- 574bfe8: Lighter media delivery for generation results.
  
  - SDK: `mediaPreviewCandidates()`, `imageVariantUrl()`, and `videoFrameUrl()` derive CDN image variants and video stills for OSS-backed hosts, in priority order with the original as fallback. `probeMediaInfo()` reads dimensions, duration, frame count, and first/last frames from OSS meta headers, then `image/info`. `publicAssets.uploadGenerationInput()` uploads a local generation input to an unlisted public URL.
  - CLI: `cohub generate` uploads local `--image`/`--video`/`--audio` files instead of inlining base64 (inline stays the fallback), and prints each output's size, duration, and last frame; `--json` adds them as `outputMedia`.
  - Task list views (`tasks.list`, `tasks.getMany`) no longer carry inline generation inputs; such blocks are marked `deferredBase64` and the full run stays available from `tasks.get`.
- 414397b: Add generation task views and session file listings.
  
  - SDK: `toGenerationTaskView()` projects a generation Task Run into display-ready outputs (prompt, model, cover-folded media), with `generationOutputSource()` for inline payloads. `space(id).session(id).files()` lists Space files a session's Agent wrote or edited.
  - CLI: `cohub spaces sessions files <sessionId>` lists Space files a session's Agent wrote or edited.

### Patch Changes

- Updated dependencies [d23129c]
- Updated dependencies [d23129c]
- Updated dependencies [574bfe8]
- Updated dependencies [574bfe8]
- Updated dependencies [d23129c]
- Updated dependencies [414397b]
  - @neta-art/cohub@8.23.0

## 8.3.1

### Patch Changes

- 58d2262: Fix `cohub runtime up` failing with `Cannot find module …/native-pi-extension.js` after upgrading from CLI 8.0–8.2: before any harness starts, the legacy Pi extension is replaced and legacy Codex hooks are removed. 修复从 CLI 8.0–8.2 升级后 `cohub runtime up` 因旧版 Pi 扩展启动失败的问题：启动任何 Harness 前自动替换旧 Pi 扩展并移除旧 Codex Hooks。

## 8.3.0

### Minor Changes

- c276360: Local Runtime native sessions, rebuilt around the harnesses' own files and control interfaces. Pi and Codex session files are now the only durable record: the Runtime watches them (the bound folder and its subdirectories, unless one is bound to a Space of its own), sends new Turns over its WebSocket, and after a restart asks the server which Turns it already has instead of keeping local delivery receipts. Codex's internal threads and spawned sub-agents are skipped. Pi is driven through a self-contained extension (`cohub runtime attach --harness pi`, or on `runtime up`), so the web streams, stops and continues terminal Pi sessions; Codex 0.156+ uses its shared app-server on consent, so web and terminal drive the same live thread, falling back to a private app-server with read-only terminal sync. Codex hooks and the Pi capture extension are removed. `runtime import` keeps its options but now runs inside the Runtime: newest first, four at a time (`--concurrency` up to 8), Ctrl-C pauses and running it again resumes. Persistence is event-driven and separate from the live preview: a transcript is parsed only when a Turn begins or ends, previews send only changed messages, stops are pushed to the Runtime instead of polled, and a connected Pi's tools see the current Turn in `COHUB_TURN_ID`. The SDK exports the new `ingest` / `known` / `status` native event schemas and the `runtime.native.stop` frame in place of `start` / `complete` / `heartbeat`. 本地 Runtime 原生会话改为以 Pi / Codex 自身的会话文件为唯一记录，服务端为唯一账本，不再有本地回执；Pi 通过扩展、Codex 通过官方共享 app-server 接入，Web 可实时查看、停止并继续终端会话；`runtime import` 在 Runtime 内执行，最近优先、可暂停与续传。

### Patch Changes

- Updated dependencies [58ec12e]
- Updated dependencies [c276360]
- Updated dependencies [589c62c]
  - @neta-art/cohub@8.22.0

## 8.2.0

### Minor Changes

- 1ee9519: Follow Codex paginated rollout lineage during native sync and import
  
  Codex keeps one logical conversation across several rollout files: each rollover or fork writes a fresh rollout that references an immutable prefix of its parent through `session_meta.history_base`. Cohub previously rejected those files and bound sync to a single file, so imported history stopped following the conversation once Codex rolled over.
  
  - Native Codex transcripts now resolve the full `history_base` chain (active or archived, plain or `.zst`) and parse it as one conversation with exact `end_ordinal_exclusive` / `end_byte_offset` boundaries.
  - Turn receipts record their source rollout file and merged order, so archives are captured from the file that actually holds each Turn's bytes; the leaf binding follows the newest rollout while the ancestor stays untouched.
  - `cohub runtime import` skips ancestor rollouts and imports each stitched conversation once from its leaf file.
  
  Managed Runtime sessions that rolled over keep their settled cloud Turns as a continuation boundary, and a leaf archive whose ancestor it does not carry refuses to restore (rebuilding from durable Session history instead). Missing ancestors, cyclic references, cross-project lineages, and boundaries that are not at a completed Turn fail explicitly without touching original files.

## 8.1.1

### Patch Changes

- 40db2c9: Stop warning about `Cohub sync pending: ENOENT … realpath` before a native transcript exists. Pi and Codex create their session files lazily, so a capture request for a not-yet-written transcript (or for a workspace that was removed) is now treated as nothing-to-capture instead of a sync failure, and the daemon reports it as a skip rather than an error. Runtime import records that race as skipped instead of failed. Remove the fixed-interval native sync scans: Pi now relies on lifecycle events, while Runtime reconciliation is event-driven with bounded retries after failures or reconnects. Bilingual summary: 修复原生会话文件尚未写入时误报 `Cohub sync pending: ENOENT … realpath` 的问题——Pi 与 Codex 都是延迟创建会话文件，因此对尚未生成的 transcript（或已被删除的工作区）的采集请求现在视为「暂无可同步内容」而非同步失败，daemon 也会以 skip 而非 error 返回；Runtime import 遇到该竞态时会记录为 skipped 而不是 failed。同时移除固定间隔的 native sync 扫描：Pi 改用生命周期事件触发，Runtime reconciliation 改为事件驱动，仅在失败或重连后进行有上限的重试。

## 8.1.0

### Minor Changes

- d84afb3: Merge `cohub runtime attach` into `runtime up`: native chat sync is now installed by default after one explicit consent (default yes), with all interactive prompts defaulting to yes. `up` is idempotent — an already-enabled configuration is skipped silently, and after `detach` the next `up` asks again — while declining or a capability failure keeps the Runtime running without native sync. `runtime status` now reports native sync enablement (`nativeSync`) and per-Harness pending Turns/archives. The standalone `attach` command is removed. Add `cohub runtime import` to safely discover and import existing Pi/Codex conversations for the bound project while preserving original timestamps and local transcripts.
  
  `cohub runtime attach` 并入 `runtime up`：原生对话同步默认在单独确认一次（默认 yes）后安装，所有交互询问默认 yes。`up` 幂等——已启用则静默跳过，`detach` 后下次再询问；拒绝或能力不满足时 Runtime 照常运行。`runtime status` 新增原生同步开关（`nativeSync`）与各 Harness 的待同步 Turn / 归档明细，并移除独立的 `attach` 命令。新增 `cohub runtime import`，可安全发现并导入当前绑定项目已有的 Pi/Codex 对话，同时保留原始时间与本地 transcript。

### Patch Changes

- 9c3ce38: Bundle `sandboxd` `v2.55.0`, keeping the same compatible runner protocol while aligning the CLI download with the `v2.55` platform release.
  
  内置 `sandboxd` 升级至 `v2.55.0`，保持兼容的 runner 协议不变，并让 CLI 下载版本与 `v2.55` 平台版本对齐。
- 979e172: Fix diagnostics URL redaction: healthy URLs stay byte-identical instead of being re-encoded (the trailing `"` from wrapped log lines no longer becomes `%22`), and the matcher no longer swallows quotes or angle brackets. Bilingual summary: 修复诊断日志的 URL 脱敏——无敏感参数的 URL 保持原样（不再把日志换行携带的 `"` 重编码成 `%22`），匹配也不再吞掉引号与尖括号。
- Updated dependencies [886f6b1]
  - @neta-art/cohub@8.21.1

## 8.0.1

### Patch Changes

- eecee2b: Process-group cleanup treats EPERM on an emptied group as the normal end state on every platform, probes Windows trees through leader liveness, backs off snapshot polling, and never lets a cleanup failure mask a finished native result. A completed native Turn whose receipt was lost is rebuilt from native bytes on recovery, and serve-path archive uploads resume through the Space transport again.
  
  进程组清理在所有平台将空组的 EPERM 视为正常终态，Windows 通过组长存活性确认进程树，轮询快照退避，且清理失败不再掩盖已完成的原生结果；回执丢失但原生侧已完成的 Turn 会从原生字节重建结果，serve 路径的归档上传恢复经由 Space 传输层落地。
- 1aa68f2: Runtime reconnects retake their own lease deterministically (same runtimeId replaces the stale entry instead of waiting out the TTL) and control-plane heartbeats are decoupled from lease I/O, so a slow authorize or Redis renew can never starve the client into a timeout.
  
  Runtime 重连可确定性接管自己的租约（同一 runtimeId 直接替换过期条目而非等待 TTL），控制面心跳与租约 I/O 解耦，慢速 authorize 或 Redis 续租不会再让客户端活活饿到超时。
- 3e0fe28: Bundle `sandboxd` `v2.54.1`, a diagnostics-only follow-up that keeps the same wire protocol: relay data-channel pairing now outlives the runner's dial timeout, sandbox dial failures distinguish a timeout from an explicit rejection, and teardown-time websocket write failures log at debug instead of warn. No new capability is required, so older binaries stay usable through the compatibility readiness/restart path.
  
  内置 `sandboxd` 升级至 `v2.54.1`——保持同一线协议的纯诊断增强：中继数据通道配对不再受运行器拨号超时限制，sandbox 拨号失败可区分超时与显式拒绝，拆除阶段的 websocket 写失败由 warn 降为 debug。不引入新能力，较旧二进制仍走兼容的就绪检查／重启路径。

## 8.0.0

### Major Changes

- 60371eb: Local Runtime now supports supervised foreground/background execution, private local status/stop controls, persistent network recovery, redacted terminal warnings, and explicit Space reuse/new prompts. `-n` is now the boolean alias for `--new`; use `--name <name>` to name a new Space. Runtime status includes file-bridge availability and accepts an AbortSignal in the SDK.
  
  Local Runtime 支持前后台监督运行、本地状态与停止控制、持续网络恢复、脱敏终端告警，以及明确的 Space 复用／创建交互。`-n` 改为 `--new` 的布尔简写，命名请使用 `--name <name>`。Runtime 状态新增文件桥接可用性，SDK 状态请求支持 AbortSignal。
  
  Deploy the compatible Gateway/API before the CLI. Publish the updated sandboxd artifacts before updating the binary pin; older binaries use the compatibility readiness/restart path.
  
  先部署兼容的 Gateway/API，再发布 CLI。更新 sandboxd 二进制固定版本前必须先发布对应产物；旧版二进制使用兼容的就绪检查及重启路径。

### Minor Changes

- c95a0f8: Connect native Pi and Codex conversations to ordinary Cohub Chats with durable Turn receipts, automatic whole-Turn forks on conflicting continuations, verified native archives, and existing realtime progress and continuation APIs. Add `cohub runtime attach` / `detach`, project-scoped upload consent, capability checks, and native sync diagnostics.
  
  将原生 Pi / Codex 对话接入普通 Cohub Chat：逐 Turn 持久回执、冲突时自动按完整 Turn 分支、校验归档，并复用现有实时进度和继续执行接口。新增 `cohub runtime attach` / `detach`、项目级上传授权、能力检查和同步诊断。

### Patch Changes

- 6407a0f: Bundle `sandboxd` `v2.54.0`, the first published runner with the private managed Runtime control pipe, so `cohub runtime up` reads connection lifecycle events straight from the daemon instead of polling the API every five seconds. Older binaries keep working through the compatibility readiness/restart path.
  
  内置 `sandboxd` 升级至 `v2.54.0`——首个带有私有托管 Runtime 控制管道的已发布运行器。`cohub runtime up` 现在直接从守护进程读取连接生命周期事件，不再每五秒轮询 API。较旧的二进制仍走兼容的就绪检查／重启路径。
- Updated dependencies [60371eb]
- Updated dependencies [c95a0f8]
  - @neta-art/cohub@8.21.0

## 7.1.2

### Patch Changes

- a047efe: Pin the bundled sandboxd to `v2.53.1`, the first published release with the native FSEvents file-monitoring backends and the `runtimeId` control frame, so `cohub runtime up` no longer runs the stale `v1.82.4` daemon that exhausted file descriptors on macOS.
  
  把内置 sandboxd 固定到 `v2.53.1`——首个包含原生 FSEvents 文件监听后端与 `runtimeId` 控制帧的已发布版本，避免 `cohub runtime up` 继续运行会在 macOS 上耗尽文件描述符的旧版 `v1.82.4`。

## 7.1.1

### Patch Changes

- Updated dependencies [aae2f73]
  - @neta-art/cohub@8.20.1

## 7.1.0

### Minor Changes

- 6fbea1e: Project durable Session Turns into native Pi and Codex harness history, so a resumed local Runtime continues from the exact conversation instead of replaying it. Projections are incremental and bounded, honor compaction boundaries, keep the native harness files safe, and validate the source cursor. Turn and message fetches accept an `AbortSignal`, and the projection helpers and types are exported from the SDK.
  
  把持久化的 Session Turn 投影为 Pi 与 Codex 的原生 harness 历史，本地 Runtime 恢复时从准确位置续写而非重放整段对话。投影为增量且有界，遵循压缩边界，保证原生 harness 文件安全并校验来源游标。Turn 与消息请求支持 `AbortSignal`，投影辅助函数与类型从 SDK 导出。

### Patch Changes

- 42909b6: Local Runtime remembers a Space per canonical directory, account, and environment, so repeated `cohub runtime up` commands reuse the same Space. Explicit Space targets update the binding, and space-scoped CLI commands use the current directory binding before Home.
  
  Local Runtime 按规范化目录、账号和环境记住对应的 Space，重复执行 `cohub runtime up` 时复用同一个 Space。显式 Space 目标会更新绑定，其他 Space-scoped CLI 命令也会优先使用当前目录绑定，再回退到 Home。
- 21d5227: Expose nullable file-monitoring health in Runtime status and use a single backend-neutral watcher event source. Sandbox archive validation accepts the currently published `v1.82.4` binary-only artifact during the one-time release transition and validates the native release shape with license notices. The sandbox binary pin remains unchanged until new CDN artifacts are verified.
  
  Runtime 状态增加可空的文件监听健康信息，文件事件统一使用通用后端来源。Sandbox 归档在本次发布过渡期间接受当前已发布的 `v1.82.4` 单二进制格式，同时校验带许可证的新制品。新的 CDN 制品验证完成前保持现有 Sandbox 二进制版本 pin。
- 5394f11: Add redacted, local-only Runtime diagnostics with bounded JSONL rotation, incremental `runtime logs`, sandboxd output capture, stable runtime identity, and request/trace correlation across the Agent, Gateway, API, and Web status surfaces.
  
  增加脱敏且仅保存在本机的 Runtime 诊断能力：有界 JSONL 轮转、增量 `runtime logs`、sandboxd 输出采集、稳定 Runtime ID，以及贯通 Agent、Gateway、API 和 Web 状态页的 request/trace 关联。
- Updated dependencies [50f5c60]
- Updated dependencies [21d5227]
- Updated dependencies [5394f11]
- Updated dependencies [6fbea1e]
- Updated dependencies [25f9a5b]
  - @neta-art/cohub@8.20.0

## 7.0.1

### Patch Changes

- 65499d6: **Event-driven local Runtime recovery.** Recovery is Session-scoped and triggered by real
  events: the local Runtime reports pending executions in bounded batches after connecting,
  Gateway peer disconnects and transport uncertainty enqueue reconciliation for that Session,
  and only the affected Chat exposes stop confirmation. Realtime and channel notifications are
  best effort; committed messages and terminal turns stay authoritative. `runtime.hello` drops
  `pendingExecutions`, `RuntimeStatus` drops the Space-wide `recovery` / `canManage` fields, and
  `confirmRuntimeStopped(sessionId, …)` requests `expectedTurnId`. The local Runtime was never
  live, so these type changes ship as a patch.
  
  **事件驱动的本地 Runtime 恢复。** 恢复改为 Session 粒度并由真实事件触发：本地 Runtime 连接后
  分批上报待恢复执行，Gateway peer 断开与传输结果不确定都会为该 Session 入队协调，仅受影响的
  Chat 暴露停止确认。实时与渠道通知降级为 best effort，已提交的消息与终态 turn 仍是权威数据。
  `runtime.hello` 移除 `pendingExecutions`，`RuntimeStatus` 移除 Space 级 `recovery` / `canManage`，
  `confirmRuntimeStopped(sessionId, …)` 需要 `expectedTurnId`。本地 Runtime 从未上线，因此这些类型
  变更为 patch。
- Updated dependencies [c19a941]
- Updated dependencies [65499d6]
  - @neta-art/cohub@8.19.0

## 7.0.0

### Major Changes

- 566be22: Add local Runtime support: `cohub runtime up|status` connects a local workspace and
  dispatches turns to local Pi or Codex Harnesses. Sessions, turns, messages, streaming
  and resumption stay on the existing Cohub pipeline, and disconnections reconcile
  automatically.
  
  The previous `cohub sandbox up|status` commands are removed; use `cohub runtime` instead.

### Minor Changes

- eff7ca6: Add structured App authorization with explicit targets, viewer-controlled fallback, host capability negotiation, and incremental consent. Preserve legacy authorization return types. Fix logged-out consent, login recovery, canonical App slug resolution, and viewer cache isolation. Add `apps authorize --extend`.
  
  新增结构化 App 授权、明确目标、用户 Space 回退、宿主能力协商与增量授权，保留旧接口返回类型。修复未登录授权、登录恢复、App slug 解析与账户缓存隔离；CLI 新增 `apps authorize --extend`。

### Patch Changes

- Updated dependencies [eff7ca6]
- Updated dependencies [566be22]
  - @neta-art/cohub@8.18.0

## 6.12.0

### Minor Changes

- 50d6f00: **App version history and provenance.** Published apps now expose their immutable version history, and every version carries the session it was published from.
  
  - Public app pages gain a Cohub bar version switcher: `?cohub_v=<n>` selects a version, `getBySlug(…, { version })` fetches that version's content, and `listPublicVersions()` returns the history. SSR resolves the requested version; switching is a client-side fetch that keeps the URL shareable.
  - `AppVersionRecord.source` and `AppVersionSource` describe provenance (`sessionId`, `turnId`, `turnSequence`, `via`). The raw `meta.source` stamped at publish time is no longer exposed, provenance is validated against the app's own space, and session identity/title is included only when the caller holds `session.view` for the source session — so a private session never leaks through a published app, and viewer-scoped responses are never shared-cached.
  - `cohub apps versions` prints a Source column: the source session title when visible, otherwise the publishing channel.
  - The public page docks the Cohub bar above the App instead of floating over it, keeps the Cohub wordmark in that bar, and opens a version's source session in a new tab. Version history loads off the public page's critical path, so the first render never waits for it.

### Patch Changes

- Updated dependencies [50d6f00]
- Updated dependencies [4071454]
- Updated dependencies [f33c6ca]
- Updated dependencies [c89672c]
- Updated dependencies [f33c6ca]
- Updated dependencies [f33c6ca]
  - @neta-art/cohub@8.17.0

## 6.11.2

### Patch Changes

- Updated dependencies [96a30a9]
  - @neta-art/cohub@8.16.0

## 6.11.1

### Patch Changes

- Updated dependencies [eff8a32]
- Updated dependencies [a5ffd93]
  - @neta-art/cohub@8.15.0

## 6.11.0

### Minor Changes

- 1363e2c: Show pricing in `cohub models ls` and `cohub models show`.
  
  - `models ls` prints each LLM's per-million-token cost, e.g. `$3 /M input · $15 /M output · $0.30 /M cache read`.
  - `models ls --model-type multimodal` and `models show` render a compact unit price such as `$0.04 / image` or `$0.10–$0.50 / second · resolution`.
  - `models ls --model-type multimodal --json` now includes the raw `pricing` object for machines.
  - `models ls` now hides models marked `hidden` (matching the web picker) for both human and `--json` output, and omits providers left with no visible models.

### Patch Changes

- Updated dependencies [c7b6df3]
- Updated dependencies [fd5fdd5]
- Updated dependencies [785f9a9]
  - @neta-art/cohub@8.14.0

## 6.10.0

### Minor Changes

- 5232f9f: Add space webhook triggers (`on.event: webhook`) and hook `uses` App Actions.

### Patch Changes

- Updated dependencies [5232f9f]
  - @neta-art/cohub@8.13.0

## 6.9.1

### Patch Changes

- Updated dependencies [2fe6bee]
- Updated dependencies [95622b1]
  - @neta-art/cohub@8.12.1

## 6.9.0

### Minor Changes

- 311c47d: Board edit history is now replayable. `createBoardReplayPlayer()` (SDK) turns a Board's transaction log into render documents — it rewinds through the server-computed inverses and plays forward through payloads, handling version gaps and paging in both directions — and `cohub boards transactions <board>` (CLI, alias `history`) pages through the same log. The API exposes `GET /spaces/:id/boards/:boardId/transactions`, which returns newest-first pages read under one repeatable-read snapshot with the current rows as the replay anchor. Read-only: nothing is ever written to the Board. In the web workspace, "Replay history" opens a private read-only stage with a scrubber, play/pause, speed control, step, camera follow and live tail appends.
- a869400: Board motion is now optional and preset-based. Boards default to no motion; the built-in `effects.deal` preset can be selected as the default enter motion (`appearance.motion.enter`) or applied to an individual node with an `on-enter` effect. `kindVersion` defaults to `1` on effect and preset input. Reduced-motion handling is preserved.
  
  The Board-local theme registry is removed from `@neta-art/cohub/board/render`: `getBoardThemeRenderer`, `registerBoardThemeRenderer`, `BoardThemeRenderer`, `BoardThemeContext` and `cleanBoardTheme` no longer exist. The registry was never wired to `appearance.theme` and always resolved to the single built-in background; use `createBoardBackground` / `updateBoardBackground` instead. Board colors continue to come from Cohub theme tokens, and `appearance.theme` / `appearance.mood` are now optional and ignored by rendering.
- 41b2ae5: Apps can open as an **overlay**: a transparent, chrome-free layer above the Space workspace instead of a preview tab. `cohub desktop open <app> --as overlay` requests it, and a page published with `<meta name="cohub:surface" content="overlay">` opens that way by default. Inside the App, `context.invocation.surface` reads `"overlay"`, and `cohub.app.requestConfigure({ geometry, inputRegion })` controls where the overlay sits and which rectangles accept pointer events — everything else (context, auth, Space APIs, realtime, `surface.handle()` + `--call`, composer chips, navigation, commerce) works as in a tab. Overlays close through `cohub.app.requestClose()` or `Escape` in the workspace.
  
  Republishing now updates page-derived metadata (title, description, icon, image, lang, theme color, surface) when the current value is the one extraction last wrote; values a publisher set by hand that differ from the page are kept.

### Patch Changes

- Updated dependencies [a1df456]
- Updated dependencies [311c47d]
- Updated dependencies [a869400]
- Updated dependencies [41b2ae5]
- Updated dependencies [35be140]
- Updated dependencies [bea9903]
  - @neta-art/cohub@8.12.0

## 6.8.2

### Patch Changes

- Updated dependencies [1f326f4]
- Updated dependencies [a34dc95]
- Updated dependencies [925d712]
  - @neta-art/cohub@8.11.0

## 6.8.1

### Patch Changes

- a8201f0: CLI help now resolves the command path before printing, so unknown prefixes like `cohub cli apps publish --help` error instead of dumping top-level help. Local uploads honor `http_proxy`/`https_proxy` via Node's `--use-env-proxy`, send `Content-Length`, and retry transient PUT failures.
- Updated dependencies [5f4f0bc]
  - @neta-art/cohub@8.10.2

## 6.8.0

### Minor Changes

- 8633eb5: CLI commands now fall back to the Home space when `-s` / `COHUB_SPACE_ID` are omitted (`GET /api/spaces/default`, cached per login). `apps publish` infers `--source` from runtime (workspace in a sandbox, local otherwise). `getCohubContext()` treats runtime as sandbox only when an execution token is present.

### Patch Changes

- Updated dependencies [8633eb5]
  - @neta-art/cohub@8.10.1

## 6.7.0

### Minor Changes

- 6f9d3d5: Publish local app sources from the CLI: upload your app source to the server and have the worker publish its assets. The SDK execution context and task waiting APIs are hardened accordingly, with new public-assets helpers for app source publishing.

### Patch Changes

- Updated dependencies [6f9d3d5]
  - @neta-art/cohub@8.10.0

## 6.6.0

### Minor Changes

- c59bc31: Add published App Actions backed by existing Run Command Task Runs, with owner-funded execution, viewer-scoped App Commerce access, and private owner diagnostics.

### Patch Changes

- Updated dependencies [c59bc31]
  - @neta-art/cohub@8.9.0

## 6.5.0

### Minor Changes

- 0cd4d32: Turn browsing now matches the Web session view:
  
  - `spaces turns ls --session <sessionId>` lists full turns from one session (the same endpoint the Web session view uses), with `--cursor <sequence>` and `--direction older|newer` pagination.
  - New `spaces turns intermediate <sessionId> <turnId>` command reads a turn's persisted intermediate messages from its CDN archive; `--json` returns the raw archive without reducing its content blocks.

### Patch Changes

- Updated dependencies [9275e77]
- Updated dependencies [0cd4d32]
  - @neta-art/cohub@8.8.0

## 6.4.0

### Minor Changes

- f9b6156: Board CLI improvements:
  
  - `boards create` now reports the created Board file path (including in JSON output).
  - `boards items list/get` show derived layout columns (x/y/width/height) for draw and arrow items.
  - Board example templates are updated to the normalized geometry authoring format.

### Patch Changes

- Updated dependencies [f9b6156]
  - @neta-art/cohub@8.7.0

## 6.3.0

### Minor Changes

- 6685de4: Streamline Board CLI commands:
  
  - Add `boards batch` to apply an atomic batch of semantic Board changes in one round-trip.
  - Add `boards connections` (list/get) for managing typed connections between Board items.
  - Split effect, composition, animation, and item commands into `list`/`get` subcommands with consistent JSON and table output.
  - Remove the low-level `boards nodes` command in favor of the semantic item commands.
  - Import board helpers from the public SDK.

### Patch Changes

- Updated dependencies [6685de4]
  - @neta-art/cohub@8.6.0

## 6.2.2

### Patch Changes

- Updated dependencies [a279343]
  - @neta-art/cohub@8.5.1

## 6.2.1

### Patch Changes

- 3dd452b: Run CLI self-updates in a detached background worker so foreground commands are not blocked. Successful updates take effect on the next invocation.

## 6.2.0

### Minor Changes

- 6a83978: fix(cli): upload directory contents directly under --dir

  `spaces files upload <dir> --dir <target>` used to nest the source
  directory name under the target (`target/<dir>/...`). It now contributes
  the directory's contents directly (`target/...`), matching common cloud
  CLIs (`aws s3 cp dir`, `rclone copy`).
  File arguments are unchanged. Inputs whose contents collide on the same
  relative path now fail fast instead of silently overwriting.

## 6.1.6

### Patch Changes

- Updated dependencies [9884704]
  - @neta-art/cohub@8.5.0

## 6.1.5

### Patch Changes

- Updated dependencies [7baf58e]
- Updated dependencies [7baf58e]
  - @neta-art/cohub@8.4.0

## 6.1.4

### Patch Changes

- 38b9451: Apps publish: explain Space-path targets instead of failing with a bare 404.

  - `apps publish` / `apps update` now preflight `--file` / `--dir` targets against the target Space's workspace and fail before publishing with an explicit message, e.g. `"dist" does not exist in the Space workspace (--dir takes a Space workspace path, not a local path).`
  - When the publish worker still rejects a target (e.g. removed between check and snapshot), the bare worker error is translated to the same explicit wording.
  - Help text and docs now state that `--file` / `--dir` take Space workspace paths, not local paths.

## 6.1.3

### Patch Changes

- Updated dependencies [0511cbe]
  - @neta-art/cohub@8.3.1

## 6.1.2

### Patch Changes

- Updated dependencies
  - @neta-art/cohub@8.3.0

## 6.1.1

### Patch Changes

- Updated dependencies [5d2a4b7]
  - @neta-art/cohub@8.2.0

## 6.1.0

### Minor Changes

- 9bec315: Rework app permission grants around per-space authorization.

  - Viewer grants are now per Space (`app_viewer_grants` keyed by app + viewer + space): an app can be granted different scopes on its home Space and on any Space the viewer picks. `cohub.auth.request()` accepts `spaceId`, and the consent dialog shows the target Space name resolved by Cohub.
  - `cohub.auth.requestSpace()` merges space selection and the grant into one consent dialog: the host loads the viewer's space list (the app only learns the picked Space), the result carries the picked Space, and returning viewers are re-authorized silently against their last pick.
  - `auth.request` / `auth.requestSpace` accept `alwaysAsk` to skip silent reuse and force a fresh consent dialog (re-confirming or switching Spaces). `cohub.context().permissions.viewerGrants` now includes previously granted scopes so apps can render state without triggering a dialog; apps never manage grant caches themselves.
  - Either grant source is enough: a bounded publisher `appScopes` set (`space.view`, `session.view`, `file.view`, `file.edit`, `taskrun.view`, `session.prompt.readonly`, `session.prompt.fullaccess`, `command.execute`, home Space only) or a viewer grant (any supported permission on any Space). App creation, configuration, publishing, and deletion accept only real account principals, so an App cannot edit its own grants or lifecycle. Publisher scopes and App status resolve live from the DB once per request, so disabling an App or removing `file.edit`/Prompt access takes effect immediately. Viewer grants are also validated at grant time and re-validated on every request against the viewer's own current access.
  - `allowedViewerScopes` is no longer enforced — viewers may grant any permission they hold themselves. The field stays on the wire for compatibility.
  - Grant TTL is now 14 days (matching the consent dialog copy); tokens stay at 1 hour. Tokens carry identity, the eight bounded publisher scopes, and a display-only snapshot of the consented scopes (`viewerScopes`, kept for legacy JWT-inspecting clients) — effective publisher and viewer permissions resolve from the DB per request rather than trusting claims. App session minting and verification also clamp publisher scopes, so legacy rows and already-issued tokens cannot retain unsupported direct permissions.
  - Revocation is durable: silent re-authorization (`silent: true` on the authorize endpoint, set automatically by the host when reusing a cached consent or auto-authorizing the publisher) only renews a live grant that still covers the requested scopes — it never creates, widens, or revives one. Silent responses return the full stored grant scopes rather than the narrower refresh request, keeping the API, JWT display snapshot, host cache, and DB aligned. The publisher's auto-authorization still works for their own app (implicit consent when no revoked row exists) but no longer bypasses revoke, and `alwaysAsk` now forces the dialog for owners too. Explicit consent replaces the stored scope set, the host cache mirrors that exactly instead of union-merging, and a denied dialog never discards an already-valid token. App session minting, authorization, and grant management accept only real account principals, so delegated tokens cannot mint grants or exchange themselves for another App's identity. Authorize requests targeting a caller-supplied Space verify that it exists.
  - The authorize upsert is index-agnostic (works under both the legacy two-column and the new three-column unique index), so the new code can deploy before the `0064` migration; multi-space grants activate once the migration lands. Deploy code first — the old code's two-column ON CONFLICT cannot run after the migration.
  - New APIs: `GET /api/apps/:id/grants` (list your own grants) and `DELETE /api/apps/:id/grants/:grantId` (revoke). SDK: `apps.listMyGrants`, `apps.revokeMyGrant`. CLI: `cohub apps authorize`, `cohub apps grants`, `cohub apps revoke`.
  - Delegated app authorization in scheduled tasks is a reference, not a snapshot: the worker resolves the app's live publisher scopes plus the viewer's live grant (intersected with current access) from server state before any side effect, so an editable cron payload can never widen scopes — forged snapshots are ignored, and an expired/revoked/downgraded authorization aborts the task (`UnrecoverableError`) instead of spending the viewer's quota. A published app is the master switch for the whole delegation: disabling it stops queued tasks immediately instead of letting a lingering viewer grant drive them for up to 14 days, while publisher scopes stay bound to the app's home space — cross-space tasks keep running on the viewer's grant for that space. App sessions may only manage their own cron jobs and cannot edit task payloads at all (creation stays gated by the prompt permission), and `payload.auth` is server-generated provenance for every caller: cron updates strip any client-supplied auth and preserve the original verbatim, so no account can inject or swap an app authorization reference to borrow a published app's publisher scopes.
  - Prompt auth intersects viewer grant scopes with the viewer's current permissions on the space at submission time, so a role downgrade strips lost scopes (e.g. `member.manage`) instead of trusting the consent-time snapshot. Scheduled tasks re-validate via the shared `resolveViewerGrantScopesAtUseTime` (bound to the grant's full identity: id + app + viewer + space) before any side effect: an expired token, a dead grant, a lost prompt permission, or an auth context that does not match the task aborts it (`UnrecoverableError`) instead of letting it run unauthenticated and spend the viewer's quota. The reported `viewerScopes` are always the trimmed set.
  - Silent grant coverage honours permission implications everywhere (`session.prompt.fullaccess` covers `session.prompt.readonly`, `file.view` covers `file.view.filtered`): the server renews such requests silently instead of returning 403, and the SDK cache reuses them without re-prompting.
  - Both SDK layers key remembered consents by the canonical Space id and scopes returned by the authorize endpoint, so implicit and explicit home-space grants converge onto one entry instead of double-counting. The host migrates legacy keys without renewing or overwriting newer consent state; only definitive 401/403/404 authorization failures clear cache and reopen consent, while network errors, 429, and 5xx preserve it and return a retryable error.
  - New account-level scope `user.taskrun.list`: with an explicit viewer grant, an app can list and read every Task Run owned by the viewer through the unscoped task list, including runs from Spaces they can no longer access and account-level runs. It grants no access to the source Spaces or to other users' runs. Without it, app sessions keep the strictly space-scoped view.
  - `taskrun.view` viewer grants are strictly space-scoped: without `user.taskrun.list`, the unscoped Task Run list filters rows to spaces with a live grant that still matches the viewer's current access (previously any single grant exposed the viewer's runs across every space), and account-level runs stay hidden.
  - Grant-time scope validation resolves the viewer's permission set once per authorize instead of one membership/policy query per requested scope, and uses the shared implication-aware permission check so stronger access can grant a weaker scope such as `file.view.filtered`.
  - Batched space-permission filtering for app sessions: one grant load plus one membership batch instead of a query per space. The account-level Task Run list is a direct owner-filtered paginated query, with no pre-scan over run history or Space memberships. The Web and CLI publisher controls expose the same eight bounded direct scopes; broader capabilities remain available through viewer consent.

### Patch Changes

- Updated dependencies [9bec315]
  - @neta-art/cohub@8.1.0

## 6.0.1

### Patch Changes

- Updated dependencies [7e0f977]
  - @neta-art/cohub@8.0.1

## 6.0.0

### Major Changes

- 5c0c0b2: Rename the Work commands to App/Desktop vocabulary in the CLI.

  **Breaking changes**

  - `cohub apps` is the canonical command for managing published Apps (replacing `cohub works`).
  - `cohub desktop open` is the canonical command for opening a surface/tab (replacing `cohub ui preview`).

  **Compatibility**

  - `cohub works` and `cohub ui preview` remain as deprecated aliases, so existing scripts and muscle-memory keep working until the next breaking release.
  - The CLI now reads and writes the canonical App wire vocabulary end to end.

### Patch Changes

- Updated dependencies [53ca326]
- Updated dependencies [ef6d8dd]
- Updated dependencies [8bfcc4e]
- Updated dependencies [5c0c0b2]
  - @neta-art/cohub@8.0.0

## 5.0.0

### Major Changes

- 24c7201: Board semantic authoring protocol

  **Breaking changes**

  - Semantic mutations (`POST /boards/:id/mutations`) now accept `board.patch`, `connection.*`, `effect.*`, and `composition.*` commands alongside `item.*`; all commands compile into one atomic transaction.
  - `POST /boards/:id/validate`, SDK `board.validate()`, CLI `cohub boards validate`/`apply` removed. Use semantic mutations with `dryRun: true` for server-side validation.
  - SDK `boards.create()` and `board.authoring()` return the semantic `BoardAuthoringSnapshot` (items, connections, effects, compositions, playback); raw Board bootstrap/transaction methods were removed.
  - `BoardSummary.counts.nodes` renamed to `counts.items`; `BoardCapabilities` exposes `items` instead of `nodes`.
  - SDK realtime board event and subscription handler are now `board.changed` / `changed`, with semantic `changed` projection and no wire operations.
  - CLI: `boards nodes add/patch/remove` replaced by `boards items create/patch/replace/delete`; `boards examples` and `boards capabilities` provide templates and schemas.

  **New**

  - `dryRun: true` on semantic mutations: full server-side validation (version, references, cascade) without writing or consuming the mutation id.
  - Idempotent mutation replay via persisted receipts; no-op mutations record a `validated` receipt without bumping the board version.
  - Composition re-apply is row-diffed: unchanged tracks/clips keep their rows, identical aggregates short-circuit to a no-op.
  - Targeted reads for item, connection, effect and composition projections; section-scoped validation reads for mutations.
  - `BoardEffectSchema` lives in one module (`board-effect.js`) shared by create and mutation paths.
  - Web, CLI and SDK all use the same public `authoring()` / `mutateSemantic()` / `board.changed` path; pending Web edits persist semantic mutations.
  - `item.reorder` expresses z-order without exposing storage `orderKey`; `effect.apply` is the idempotent declaration-style effect command.
  - Mutation receipts expose `outcome: applied | noop | dry-run`; Board realtime uses the same semantic changed projection.
  - Checkpoints and published Works store the same semantic Item snapshot as live authoring reads; legacy Sequence/Node snapshot compatibility was removed.

### Patch Changes

- Updated dependencies [24c7201]
  - @neta-art/cohub@7.0.0

## 4.0.0

### Major Changes

- 1db3791: Replace Board sequences with atomic animation compositions built from typed tracks, keyframes, procedural clips, markers, and explicit playback policies. Board mutations now return durable idempotency receipts, and the CLI exposes composition-first authoring commands.

### Patch Changes

- 19d15a2: Document and expose viewer-authorized `taskrun.view` access for published Works.
- Updated dependencies [1db3791]
- Updated dependencies [19d15a2]
- Updated dependencies [342f6d5]
  - @neta-art/cohub@6.0.0

## 3.12.0

### Minor Changes

- 057a590: Add persisted Board backgrounds, semantic camera focus clips, summary and mutation SDK helpers, semantic CLI commands for nodes, connections, appearance, playback policy, effects and sequences, safe Board target resolution, and atomic exports.

### Patch Changes

- Updated dependencies [057a590]
  - @neta-art/cohub@5.10.0

## 3.11.0

### Minor Changes

- 7844146: Support Space file previews from the CLI: `cohub ui preview` accepts `file://<path>` or a relative Space path (resolved against the active space), alongside the existing Work refs and the new `work://` scheme. The SDK now exports `UiFilePreviewTarget` for the extended `preview.show` command.

### Patch Changes

- Updated dependencies [7844146]
  - @neta-art/cohub@5.9.0

## 3.10.2

### Patch Changes

- Updated dependencies [8dcd9a4]
  - @neta-art/cohub@5.8.2

## 3.10.1

### Patch Changes

- d32ab93: Accept UUID v6-v8 identifiers consistently across SDK and CLI resource parsing.
- 4decc5c: Add generic and Meta Work promotion links with aggregated landing and readiness analytics.
- Updated dependencies [d32ab93]
- Updated dependencies [4decc5c]
- Updated dependencies [de8d59e]
  - @neta-art/cohub@5.8.1

## 3.10.0

### Minor Changes

- 1ed2878: Add a shared native Board node contract, semantic node builder, machine-readable validation diagnostics, and capability discovery for SDK and CLI clients.
- 6be8f7e: Add direct, space-scoped public file uploads and inspection with OSS-native overwrite protection in the SDK and CLI.

### Patch Changes

- 0dbc522: Use `cohub.live` endpoints and hosted app origins across the SDK and CLI.
- 8736c29: Send the Sandbox runtime version as request provenance when Cohub CLI requests inherit a valid Sandbox environment.
- Updated dependencies [2539eb6]
- Updated dependencies [1ed2878]
- Updated dependencies [6be8f7e]
- Updated dependencies [10d93b2]
- Updated dependencies [0dbc522]
- Updated dependencies [8736c29]
  - @neta-art/cohub@5.8.0

## 3.9.6

### Patch Changes

- Updated dependencies [0d6e57d]
- Updated dependencies [48ec699]
  - @neta-art/cohub@5.7.0

## 3.9.5

### Patch Changes

- Updated dependencies [03f9ee7]
  - @neta-art/cohub@5.6.0

## 3.9.4

### Patch Changes

- Updated dependencies [82c244c]
  - @neta-art/cohub@5.5.0

## 3.9.3

### Patch Changes

- a44a111: Print file modification times as ISO timestamps in `spaces files ls` and `spaces checkpoints ls-tree`, instead of the raw epoch float the API returns (`1786553072104.8674`). Table columns accept an optional `format` mapper, so `--json` output keeps the machine-readable value.

## 3.9.2

### Patch Changes

- Updated dependencies
  - @neta-art/cohub@5.4.3

## 3.9.1

### Patch Changes

- Preserve original avatar formats (JPEG/PNG/GIF/WebP) and upload avatars as immutable assets with stable URLs, so replacing a profile or space avatar no longer breaks previously served images.
- Updated dependencies
  - @neta-art/cohub@5.4.2

## 3.9.0

### Minor Changes

- **`boards inspect` connections**: `--include connections` is now accepted by the CLI (its local section list previously rejected the request), and the human-readable output reports a Connections count alongside the other structural stats.

### Patch Changes

- Updated dependencies
  - @neta-art/cohub@5.4.1

## 3.8.4

### Patch Changes

- Updated dependencies [278a194]
  - @neta-art/cohub@5.4.0

## 3.8.3

### Patch Changes

- Updated dependencies [9a0eeb1]
  - @neta-art/cohub@5.3.3

## 3.8.2

### Patch Changes

- 7d42fe1: Relaunch the CLI after an automatic update so the current command runs with the newly installed version.
- Updated dependencies [0a82a02]
- Updated dependencies [0628b24]
  - @neta-art/cohub@5.3.2

## 3.8.1

### Patch Changes

- Updated dependencies [89e0b1c]
  - @neta-art/cohub@5.3.1

## 3.8.0

### Minor Changes

- 6d68beb: Add Work previews in the workspace and let an Agent drive them.

  Works become a fourth preview domain alongside files, Boards, and ports, so a
  published Work can run as a workspace tab (`?preview=work:<workId>`). The Work
  detail page gains a **Preview** action beside **New tab**.

  `cohub ui preview <work>` shows that preview in the Cohub tab the current chat
  started from, and `--call <method>` invokes a method the Work registered with
  `client.work.surface.handle()`. Showing is idempotent, so a repeat re-activates the
  same tab. Retrying with the same command id re-delivers it, which recovers a
  dispatch that never reached the browser; delivery is at-least-once, so callable
  methods should be safe to repeat.

  Routing uses a new `RequestSource.clientId`, propagated from the browser through
  prompts, agent turns, and the Sandbox (`COHUB_SOURCE_CLIENT_ID`). Commands reach
  only the acting user's own frontend instance, and a Work exposes nothing beyond the
  methods it registers.

  A Work can also attach one custom context chip to the Cohub composer with
  `client.work.composer.setChip()`. The compact label opens a lightweight full-text
  preview, while the original content is preserved in the sent message for the
  Agent and timeline.

  A Work answers surface calls and sends composer context only to an explicit list
  of Cohub app origins (or its own), never a `*.cohub.run` suffix match, so neither
  a third-party embedder nor a Work served from a Cohub content subdomain can invoke
  another Work's methods or alter the Cohub composer. Surface calls acknowledge
  delivery; the Work reports the final UI command result directly with the SDK.

### Patch Changes

- Updated dependencies [6d68beb]
  - @neta-art/cohub@5.3.0

## 3.7.0

### Minor Changes

- Add `cohub works stats` for viewing published Work view analytics by ID, URL, mention URI, or public slug.

## 3.6.4

### Patch Changes

- Updated dependencies
  - @neta-art/cohub@5.2.0

## 3.6.3

### Patch Changes

- Updated dependencies [6602d1d]
  - @neta-art/cohub@5.1.1

## 3.6.2

### Patch Changes

- a5fd97b: Remove redundant content verification status fields from Work download results.

## 3.6.1

### Patch Changes

- b568eae: Allow Work downloads to restore CDN-rewritten content without comparing published file sizes or checksums. Download results report that content verification was skipped.

## 3.6.0

### Minor Changes

- a7b9292: Add structured Work mentions, public-reference resolution, immutable artifact manifests, and verified file or directory Work downloads.

### Patch Changes

- Updated dependencies [a7b9292]
  - @neta-art/cohub@5.1.0

## 3.5.2

### Patch Changes

- e2dd355: Clarify Work realtime room APIs, runtime-only CLI boundaries, operational limits, and CDN usage in the SDK and product documentation.
- 0f39153: Align Space creation across the SDK and CLI: support checkpoint bootstrap from the CLI, require API-mandated creation fields, expose typed bootstrap lifecycle metadata, preserve the bootstrap task ID in human-readable CLI output, and prevent Git credentials from leaking through bootstrap metadata or task responses.
- Updated dependencies [e2dd355]
- Updated dependencies [0f39153]
- Updated dependencies [e307ac2]
  - @neta-art/cohub@5.0.0

## 3.5.1

### Patch Changes

- Updated dependencies [aea39ee]
  - @neta-art/cohub@4.9.0

## 3.5.0

### Minor Changes

- 93c1267: Add platform-managed Cohub Balance components to Work Commerce products, including SDK response types, retry-safe checkout attempts, and CLI creation and listing support.

### Patch Changes

- Updated dependencies [93c1267]
  - @neta-art/cohub@4.8.0

## 3.4.1

### Patch Changes

- Updated dependencies [3931642]
  - @neta-art/cohub@4.7.1

## 3.4.0

### Minor Changes

- ec5ffdb: Add generation model discovery helpers and hide generation declarations marked `hidden` from default CLI discovery while preserving exact-ID and explicit-policy access.

### Patch Changes

- Updated dependencies [ec5ffdb]
  - @neta-art/cohub@4.7.0

## 3.3.1

### Patch Changes

- Updated dependencies [4735eea]
  - @neta-art/cohub@4.6.0

## 3.3.0

### Minor Changes

- 59443a9: Add friendly-first space invite URLs, invitation location metadata, reliable invitation limits and usage tracking, and CLI commands for creating, listing, and revoking invite links.

### Patch Changes

- Updated dependencies [59443a9]
  - @neta-art/cohub@4.5.0

## 3.2.0

### Minor Changes

- f514b5e: Add paginated Space-level Turn listing with author and time boundaries, including CLI access.

### Patch Changes

- Updated dependencies [f514b5e]
  - @neta-art/cohub@4.4.0

## 3.1.6

### Patch Changes

- 651476c: Expose mounted Mod provenance in skill catalog entries and show the source slug in CLI listings.
- Updated dependencies [651476c]
  - @neta-art/cohub@4.3.0

## 3.1.5

### Patch Changes

- Updated dependencies [4e9e994]
- Updated dependencies [22c00f4]
  - @neta-art/cohub@4.2.0

## 3.1.4

### Patch Changes

- Updated dependencies [3a9a51d]
  - @neta-art/cohub@4.1.0

## 3.1.3

### Patch Changes

- Updated dependencies [1fb5002]
  - @neta-art/cohub@4.0.1

## 3.1.2

### Patch Changes

- Updated dependencies [9350706]
- Updated dependencies [9350706]
- Updated dependencies [c1eb8ef]
- Updated dependencies [95ae57d]
- Updated dependencies [b9e6840]
- Updated dependencies [a98f930]
- Updated dependencies [9350706]
- Updated dependencies [ba7d325]
  - @neta-art/cohub@4.0.0

## 3.1.1

### Patch Changes

- 54cd4d0: Move the Board document model, renderers, and image exporters into the Cohub SDK, organised by dependency so each entry only carries what it needs:

  - `@neta-art/cohub/board` — document schema, geometry, shapes, timeline compilation, and export planning. No PixiJS, so it runs on servers, agents, and edge workers.
  - `@neta-art/cohub/board/render` — the PixiJS card renderers, themes, and palette the editor draws with.
  - `@neta-art/cohub/board/export` — rendering a planned export to a canvas in the browser.
  - `@neta-art/cohub/board/headless` — Node.js image export on `@napi-rs/canvas`.

  `pixi.js` and `@napi-rs/canvas` stay optional peers, needed only for the rendering and export entries. Board modules also keep their build boundaries, so consumers tree-shake unused schemas and renderers instead of pulling in the whole model.

- Updated dependencies [54cd4d0]
  - @neta-art/cohub@3.2.0

## 3.1.0

### Minor Changes

- 7140fbe: Add board image export, shared between the web editor and the CLI.

  The board renderers, geometry and codec now live in a new `@neta-art/cohub-board`
  package, so the same PixiJS card renderers draw a board on screen and in a
  headless Node export. `cohub boards export <board> -o out.png` renders a board id
  or `.board` path, with `--frame`, `--items` and `--rect` regions, `--scale`,
  `--theme`, `--background transparent` and PNG/JPEG/WebP output. In the editor,
  Shift+Cmd/Ctrl+E (or the context menu) opens an export dialog that can download
  or copy the image, reusing the live renderer and the current theme.

  Two rendering fixes came out of this: non-Latin text (CJK) rendered as
  missing-glyph boxes because the renderers asked for a Latin-only font with no
  fallback, and shape label colors in the hard-coded fallback palette had drifted
  from the CSS tokens, making note text dark-on-dark wherever the CSS was not
  available.

### Patch Changes

- Updated dependencies [94a8f99]
- Updated dependencies [7140fbe]
- Updated dependencies [b47510a]
- Updated dependencies [7135f11]
- Updated dependencies [fd41a7f]
  - @neta-art/cohub@3.1.0
  - @neta-art/cohub-board@0.2.0

## 3.0.0

### Major Changes

- 760a6ec: Align the CLI with the Board domain rename in `@neta-art/cohub` 3.0.0. The CLI now targets the Board transaction and playback APIs; canvas-era SDK surfaces it depended on are gone.

### Minor Changes

- e5e7060: Add space-scoped Board creation, inspection, transaction, playback, and realtime watch commands with structured JSON input.

### Patch Changes

- Updated dependencies [077ce83]
- Updated dependencies [ac1a3ce]
  - @neta-art/cohub@3.0.0

## 2.7.0

### Minor Changes

- 7dfa1d8: Add optional `thinkingLevel` to session prompts, scheduled prompts, channel model config, and space hooks. The level is fully optional — omitted values inherit the session default, matching existing provider/model behavior. UI, CLI, and SDK all support per-model thinking level selection driven by models config (`reasoning`, `defaultThinkingLevel`, `thinkingLevelMap`). Effective thinking level is persisted to turn meta and exposed on turn records for multi-client recovery.

### Patch Changes

- Updated dependencies [7dfa1d8]
- Updated dependencies [7dfa1d8]
  - @neta-art/cohub@2.15.0

## 2.6.1

### Patch Changes

- dad311e: Recover WebSocket sessions from a transient authentication failure by forcing one access-token refresh, reconnecting once, and restoring room subscriptions without entering an infinite retry loop.
- Updated dependencies [dad311e]
  - @neta-art/cohub@2.14.1

## 2.6.0

### Minor Changes

- f72fa82: Expose structured canvas transaction conflicts and richer published Work metadata through the Cohub SDK and CLI dependency bundle.

  - Export `CanvasTransactionError` with status, code, and `isVersionConflict` so clients can rebase and retry rejected canvas transactions.
  - Add `lang` and `themeColor` to published Work metadata types.

### Patch Changes

- Updated dependencies [f72fa82]
  - @neta-art/cohub@2.14.0

## 2.5.1

### Patch Changes

- Upgrade `@neta-art/generation` dependency to `^0.1.16`.

## 2.5.0

### Minor Changes

- Carry request provenance via `X-Cohub-Source-*` headers for cross-space traceability.

  - **SDK**: `requestSource` on client options (static or per-request getter); transport stamps `X-Cohub-Source-*` automatically; re-export provenance helpers (`readRequestSourceFromEnv`, `requestSourceToHeaders`, `mergeRequestSourceIntoMeta`, …).
  - **CLI**: every request sends `via: cli` and sandbox `COHUB_*` identity when present; drop ad-hoc `meta.source` / `versionMeta` / `meta.cohub` merge on works and generations.
  - **Breaking note**: `WorkCreateInput.versionMeta` removed — publish provenance is taken from request headers instead.

### Patch Changes

- Updated dependencies
  - @neta-art/cohub@2.13.0

## 2.4.0

### Minor Changes

- d21c200: Ship the resource-references graph-edge model and empty-account Home space bootstrap that the API and agent already expose.

  - **feat(references): graph-edge model with agent file access stats** — turn-level sources, file targets, and agent tool file kinds (`agent_tool_file_read|write|edit|ls|find|grep`); drop redundant `participant` edges; `ReferenceRecord` uses `sourceSpaceId` / `sourceSessionId`; aggregate supports `groupBy=target` and `limit`.
  - **feat: auto-create Home space for empty accounts** — `spaces.getDefault()` creates a blank Home space (`slug=home`) when the account has no accessible space.
  - **CLI**: `references query` accepts `turn:<uuid>`; aggregate `--group-by target` / `--limit`; file targets render as short space id + path.

### Patch Changes

- Updated dependencies [d21c200]
  - @neta-art/cohub@2.12.0

## 2.3.3

### Patch Changes

- 1d27866: Stop silent SSO login callback redirect loops by letting bootstrap `getMe` skip the unauthorized handler, and ship Apache-2.0 LICENSE/NOTICE with the published packages.
- Updated dependencies [1d27866]
  - @neta-art/cohub@2.11.2

## 2.3.2

### Patch Changes

- 43b7653: Record optional provenance on work versions via `meta` (CLI auto-fills `source` from COHUB\_\* env).
- Updated dependencies [43b7653]
  - @neta-art/cohub@2.11.1

## 2.3.1

### Patch Changes

- 6c0b75f: Add durable chat attachments that no longer require a session.

  SDK: `publicAssets.uploadChatAttachment()` for any file mime, optional `spaceId`/`sessionId` association only, and space upload `downloadUrl` materialize (skip client PUT when the file is already a durable public asset). `sandbox_tmp` destination `sessionId` is optional; plan entries may omit `uploadUrl`/`objectKey` for remote sources.

  CLI: `spaces prompt --image` works without `--session`; file upload complete skips remote `downloadUrl` entries that the server pulls itself.

- 86e11a7: Expose generation model discount billing details in SDK results and CLI output.
- Updated dependencies [6c0b75f]
- Updated dependencies [86e11a7]
  - @neta-art/cohub@2.11.0

## 2.3.0

### Minor Changes

- a45d3e8: Add referral links, account referral management, and CLI referral commands.

### Patch Changes

- Updated dependencies [a45d3e8]
  - @neta-art/cohub@2.10.0

## 2.2.10

### Patch Changes

- 74a3b9d: Add raw space LLM completions that skip the agent turn queue. Callers fully control message history and an optional space-relative system prompt file.

  SDK: `space.completion()` (JSON) and `space.streamCompletion()` (SSE deltas with abort-safe streaming).
  CLI: `cohub completion` / `cohub spaces completion` with `--stream`, `--system-prompt`, model/provider, temperature, max tokens, and thinking level.

- Updated dependencies [74a3b9d]
  - @neta-art/cohub@2.9.0

## 2.2.9

### Patch Changes

- 10989f6: Record multimodal generation usage against the shared credit balance after successful provider calls. Add `generation.music` usage type, resolve image/video/music kinds for billing gates, and surface post-success `billing` metadata on generation task results.

  Also add hourly generation usage stats (mirroring LLM token rollups) so multimodal usage appears in trending and usage endpoints.

- 9188401: Unify billing gate responses. Every billing-gated 402 (negative balance limit and plan entitlement) now returns a flat `{ code, message, billing: { conversion, status?, netUsd?, hardNegativeLimitUsd? } }` body, and soft debt warnings ride the same `billing` payload on success responses. The SDK adds `BILLING_ACCESS_BLOCKED_ERROR_CODE`, `isBillingAccessBlockedError`, `isBillingAccessBlockedCode`, `extractBillingPayload`, and a `BillingResponsePayload` type so clients extract the conversion intent with one call. Websocket `session.request.error` events now carry the same `billing` payload. The CLI surfaces the conversion title/message on 402.
- Updated dependencies [4c28633]
- Updated dependencies [10989f6]
- Updated dependencies [9188401]
  - @neta-art/cohub@2.8.0

## 2.2.8

### Patch Changes

- Updated dependencies [55eeac2]
  - @neta-art/cohub@2.7.1

## 2.2.7

### Patch Changes

- Updated dependencies [348f62a]
  - @neta-art/cohub@2.7.0

## 2.2.6

### Patch Changes

- Updated dependencies [805d300]
  - @neta-art/cohub@2.6.0

## 2.2.5

### Patch Changes

- Updated dependencies [1fe514d]
  - @neta-art/cohub@2.5.0

## 2.2.4

### Patch Changes

- Updated dependencies [661b5b8]
  - @neta-art/cohub@2.4.0

## 2.2.3

### Patch Changes

- e854b0e: Bump the pinned `sandboxd` binary version to v1.82.4, which includes the local
  sandbox `/workspace` path mapping fix.

## 2.2.2

### Patch Changes

- ce4fc3c: Bump the pinned `sandboxd` binary version to v1.82.2. This is the first
  release whose archives were actually published to the public CDN — the
  `publish-cdn` job had been failing on every tag since the managed-download
  workflow landed, so the previous pin (v1.80.2) 404'd on download. With this
  bump, `sandbox up` resolves a version that exists on the CDN.
- Updated dependencies [ace4b41]
  - @neta-art/cohub@2.3.0

## 2.2.1

### Patch Changes

- 7907e1d: Show buyer profiles on commerce orders and enforce the minimum product price.
- Updated dependencies [7907e1d]
  - @neta-art/cohub@2.2.1

## 2.2.0

### Minor Changes

- 2a29102: Add credit benefits and consumption to work commerce, closing the monetization loop.

  - Add virtual `cohub_credit` token type and `work.consumption` usage type to billing declarations. Credit amounts are plain integers at business scope — creators never see token types.
  - Add `createBusinessBillingOperations` / `createDisabledBusinessBillingOperations` for business-scoped entitlement lookups, credit status, and credit consumption. Shares the same credit mapping helpers as platform billing so the two never drift.
  - Space commerce now supports `credits` benefit type (amount + optional expiry). Token type, scope, and grant kind are fixed and hidden from creators.
  - Product serialization fills `display.creditBenefits` from bound credit benefits so Works can show "includes 500 credits".
  - Work commerce replaces `POST entitlements/check` with `GET entitlements` — one call returns feature entitlements and credit balance. Adds `POST credits/consume` with idempotent `operationId`.
  - SDK `cohub.work.commerce` gains `getEntitlements()` and `consumeCredits()`, replacing `checkEntitlements()`.
  - CLI `works commerce` gains `entitlements` and `credits consume` commands; `spaces commerce benefits create` gains `--type credits --amount`.
  - Web benefit editor supports both feature and credits types.

### Patch Changes

- Updated dependencies [2a29102]
- Updated dependencies [2a29102]
  - @neta-art/cohub@2.2.0

## 2.1.0

### Minor Changes

- ba31079: Expand CLI commerce support.

  - Replace the compact space commerce commands with explicit product, benefit, bind, unbind, and paginated order subcommands under `cohub spaces commerce`.
  - Add work commerce debugging commands under `cohub works commerce` for product resolution, entitlement checks, checkout creation, and order lookup.

### Patch Changes

- Updated dependencies [5220dc0]
  - @neta-art/cohub@2.1.0

## 2.0.0

### Major Changes

- f853227: Rework work publishing around explicit visibility and version publication.

  SDK breaking changes: remove the `draft` work status and `publishVersion` update flag, add `WorkVisibility` on work create/update records, add `WorksApi.publishVersion()`, and slim `WorkVersionRecord` fields to match the API response.

  CLI breaking changes: remove draft status flags and `cohub works update --publish-version`, replace version publication with `cohub works publish-version`, add work visibility controls, and support role-qualified generation media inputs.

### Patch Changes

- Updated dependencies [f853227]
  - @neta-art/cohub@2.0.0

## 1.20.6

### Patch Changes

- Add Space default resolution and presence APIs, including presence snapshots, websocket presence updates, and `presence.updated` events.
- Updated dependencies
  - @neta-art/cohub@1.34.0

## 1.20.5

### Patch Changes

- Updated dependencies [1caff2c]
  - @neta-art/cohub@1.33.1

## 1.20.4

### Patch Changes

- a8c3181: Release enriched work responses, mod prompt templates, streaming snapshot recovery fixes, and Cohub Ask rendering updates.
- Updated dependencies [a8c3181]
  - @neta-art/cohub@1.33.0

## 1.20.3

### Patch Changes

- 6eee05e: Show Space slugs in CLI output and allow `spaces get` to use the configured target Space.

## 1.20.2

### Patch Changes

- 20a4cc1: Add CLI commands for updating profile usernames and Space slugs.

## 1.20.1

### Patch Changes

- Updated dependencies
  - @neta-art/cohub@1.32.0

## 1.20.0

### Minor Changes

- 3936634: Add SDK and CLI support for work presentation metadata, including Cohub bar visibility controls, and expose billing feature entitlement checks.

### Patch Changes

- Updated dependencies [3936634]
  - @neta-art/cohub@1.31.0

## 1.19.0

### Minor Changes

- 8455e51: Add `cohub me sessions` (paginated cross-space session list) and `cohub me usage [days]` (aggregated account-level usage summary) commands. Update `--work-scope` / `--viewer-scope` help text with full valid scope values including new user-level scopes.

### Patch Changes

- Updated dependencies [8455e51]
  - @neta-art/cohub@1.30.0

## 1.18.0

### Minor Changes

- 4393131: Add `--env` option to `prompt` and `spaces send` commands for setting per-turn environment variables. Use `--env KEY=value` and repeat for multiple variables.

### Patch Changes

- Updated dependencies [4393131]
- Updated dependencies [4393131]
- Updated dependencies [4393131]
  - @neta-art/cohub@1.29.0

## 1.17.5

### Patch Changes

- Release work management, public asset, and CLI attachment updates.
- Updated dependencies
  - @neta-art/cohub@1.28.2

## 1.17.4

### Patch Changes

- Release checkpoint pagination and work runtime stability fixes.
- Updated dependencies
  - @neta-art/cohub@1.28.1

## 1.17.3

### Patch Changes

- Updated dependencies [e79488b]
- Updated dependencies [e79488b]
  - @neta-art/cohub@1.28.0

## 1.17.2

### Patch Changes

- Updated dependencies
  - @neta-art/cohub@1.27.1

## 1.17.1

### Patch Changes

- Release the CLI with the latest generation SDK dependency update.

## 1.17.0

### Minor Changes

- 9a523d0: Upgrade `@neta-art/generation` dependency to `^0.1.4`.

### Patch Changes

- Updated dependencies [9a523d0]
- Updated dependencies [9a523d0]
  - @neta-art/cohub@1.27.0

## 1.16.0

### Minor Changes

- Release scheduled job management updates, including SDK support for cron job detail, patch updates, and paginated run listing, plus CLI commands for scheduled job inspection and updates.

### Patch Changes

- Updated dependencies
  - @neta-art/cohub@1.26.0

## 1.15.2

### Patch Changes

- Publish work sharing and publishing updates.
- Updated dependencies
  - @neta-art/cohub@1.25.2

## 1.15.1

### Patch Changes

- Updated dependencies
  - @neta-art/cohub@1.25.1

## 1.15.0

### Minor Changes

- Add checkpoint file browsing APIs and CLI support, plus Suno music generation compatibility.

### Patch Changes

- Updated dependencies
  - @neta-art/cohub@1.25.0

## 1.14.0

### Minor Changes

- Release v1.49.0 with realtime canvas persistence and operation sync, space layout customization, custom space styles, label-scoped search, guest prompt access hardening, loading state refinements, and turn navigator polish.

### Patch Changes

- Updated dependencies
  - @neta-art/cohub@1.24.0

## 1.13.1

### Patch Changes

- Updated dependencies
  - @neta-art/cohub@1.23.1

## 1.13.0

### Minor Changes

- Release v1.48.0 with background task controls, billing account expansion, session queue stability, active label highlighting, file preview support, and agent wakeup hardening.

### Patch Changes

- Updated dependencies
  - @neta-art/cohub@1.23.0

## 1.12.1

### Patch Changes

- Add browser voice input support with Volc ASR, including the new `voice-input` SDK export, realtime WebSocket reuse during idle periods, and related split-view stability fixes.
- Updated dependencies
  - @neta-art/cohub@1.22.0

## 1.12.0

### Minor Changes

- Release label refs in prompts, automatic session source labels, label item management, and CLI label command updates.

### Patch Changes

- Updated dependencies
  - @neta-art/cohub@1.21.0

## 1.11.1

### Patch Changes

- Release billing balance details, billing plans and redemption flow, and label-based space organization APIs.
- Updated dependencies
  - @neta-art/cohub@1.20.0

## 1.11.0

### Minor Changes

- 2312811: Release Mirror updates with read-only prompt access, shared session visibility improvements, and session participant metadata.

### Patch Changes

- Updated dependencies [2312811]
  - @neta-art/cohub@1.19.0

## 1.10.1

### Patch Changes

- 1ade102: Publish npm packages for the latest release.
- Updated dependencies [1ade102]
  - @neta-art/cohub@1.18.1

## 1.10.0

### Minor Changes

- ce0e5fb: Expose generation policy helpers and metadata propagation for session generation tasks.

  Add CLI-side generation policy enforcement from environment variables and filter model listings accordingly.

### Patch Changes

- Updated dependencies [ce0e5fb]
  - @neta-art/cohub@1.18.0

## 1.9.1

### Patch Changes

- 1f860ba: Clean up legacy realtime turn progress/snapshot events and add session/task lifecycle realtime events.
- Updated dependencies [1f860ba]
  - @neta-art/cohub@1.17.0

## 1.9.0

### Minor Changes

- 884b3d0: feat(cli): improve generation task feedback and output labels; fix fetch failure diagnostics and surface generation provider details; upgrade neta generation to 0.1.2

### Patch Changes

- Updated dependencies [884b3d0]
  - @neta-art/cohub@1.16.1

## 1.8.0

### Minor Changes

- 109cf4d: feat: add multimodal model show command, billing credits integration, and async task refactor

  - Add multimodal model show command for CLI
  - Integrate billing credits support
  - Refactor generations to async tasks
  - Fix CLI auth, space defaults, and JSON output flag
  - Recover from transient unauthorized responses

### Patch Changes

- Updated dependencies [109cf4d]
  - @neta-art/cohub@1.16.0

## 1.7.1

### Patch Changes

- 02519c6: Restore named space mod mounts and sandbox restart metadata in the SDK and CLI.
- Updated dependencies [02519c6]
  - @neta-art/cohub@1.15.1

## 1.7.0

### Minor Changes

- 133275c: Release SDK support for public asset uploads, space slugs, space public profiles, and default space mods.

  Release CLI avatar upload commands for user and space profiles, plus updated space mod management output.

### Patch Changes

- Updated dependencies [133275c]
  - @neta-art/cohub@1.15.0

## 1.6.3

### Patch Changes

- 872b08c: Clear full auth session on 401 responses instead of only the device code, preventing stale tokens from causing repeated auth failures.
- Updated dependencies [872b08c]
  - @neta-art/cohub@1.14.0

## 1.6.2

### Patch Changes

- 8eb954c: Differentiate default sandbox idle TTL by environment (dev: 10m, prod: 12h).

## 1.6.1

### Patch Changes

- fc1dc64: Update sandbox upload materialization types and CLI space handling.
- Updated dependencies [fc1dc64]
  - @neta-art/cohub@1.13.1

## 1.6.0

### Minor Changes

- 48bdf1b: Add SDK and CLI support for usernames, sectioned Explore spaces, space pins, and sandbox lifecycle controls.

### Patch Changes

- Updated dependencies [48bdf1b]
  - @neta-art/cohub@1.13.0

## 1.5.1

### Patch Changes

- Expose space access permissions in the SDK and improve CLI/API error messages.
- Updated dependencies
  - @neta-art/cohub@1.12.0

## 1.5.0

### Minor Changes

- 4eed38f: Add space mod APIs and CLI commands.

### Patch Changes

- Updated dependencies [4eed38f]
  - @neta-art/cohub@1.11.0

## 1.4.2

### Patch Changes

- Updated dependencies [bfe50bf]
  - @neta-art/cohub@1.10.2

## 1.4.1

### Patch Changes

- Updated dependencies [3846078]
  - @neta-art/cohub@1.10.1

## 1.4.0

### Minor Changes

- 78a111b: Publish the latest SDK, CLI, and web updates, including space file upload support, refreshed realtime protocol handling, batch file APIs, command palette and streaming tool call UI improvements, and package build tooling improvements.

### Patch Changes

- Updated dependencies [78a111b]
  - @neta-art/cohub@1.10.0

## 1.3.0

### Minor Changes

- 31f5713: Release updated protocol, SDK, and CLI packages.

  - Rename generation model listing response types to match the `/api/models?modelType=multimodal` API shape.
  - Add SDK helpers for multimodal models and search access.
  - Improve CLI auth flow, search commands, command help, and self-update behavior.

### Patch Changes

- Updated dependencies [31f5713]
  - @neta-art/cohub@1.9.0

## 1.2.0

### Minor Changes

- Add multimodal generation protocol types, SDK APIs, and CLI commands.

### Patch Changes

- Updated dependencies
  - @neta-art/cohub@1.8.0

## 1.1.4

### Patch Changes

- Updated dependencies [4e62670]
  - @neta-art/cohub@1.7.1

## 1.1.3

### Patch Changes

- Updated dependencies [c53aaec]
  - @neta-art/cohub@1.7.0

## 1.1.2

### Patch Changes

- 341bfc0: Add turn abort/steer reason, continuedByTurnId to turn summary; add turnId/userMessageId to websocket events
- Updated dependencies [341bfc0]
  - @neta-art/cohub@1.6.0

## 1.1.1

### Patch Changes

- Updated dependencies [c469fb2]
  - @neta-art/cohub@1.5.1

## 1.1.0

### Minor Changes

- c688cc5: feat: unified space prompt scheduling, session patch stream isolation, and SDK/CLI improvements

  - Add unified space prompt scheduling with `CreateSpacePromptInput` and `clientMessageId` support
  - Add `getSessionTurnPatchStreamKey()` to isolate session patch streams by message
  - Add `sourceMessageId` and `messageOrdinal` fields to `SessionTurnPatchEvent`
  - SDK: add spaces API, update tasks/cron-jobs APIs, extend types, simplify websocket stream logic
  - CLI: add spaces commands, update cron-jobs/tasks commands
  - Clean up stale `.d.ts`/`.js` artifacts from protocol source directory

### Patch Changes

- Updated dependencies [c688cc5]
  - @neta-art/cohub@1.5.0

## 1.0.6

### Patch Changes

- Updated dependencies [d5b8d41]
  - @neta-art/cohub@1.4.0

## 1.0.5

### Patch Changes

- Release current package updates.
- Updated dependencies
  - @neta-art/cohub@1.3.1

## 1.0.4

### Patch Changes

- Updated dependencies [f469947]
  - @neta-art/cohub@1.3.0

## 1.0.3

### Patch Changes

- Updated dependencies [a2cb8ff]
  - @neta-art/cohub@1.2.2

## 1.0.2

### Patch Changes

- Updated dependencies [66b4ef8]
  - @neta-art/cohub@1.2.1

## 1.0.1

### Patch Changes

- 0797485: Add environment-aware SDK and CLI defaults for production and development Cohub endpoints, and publish updated protocol filesystem realtime types.
- Updated dependencies [0797485]
  - @neta-art/cohub@1.2.0
