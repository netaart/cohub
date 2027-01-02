# @neta-art/cohub

## 14.0.0

### Major Changes

- 5100ef7: Sandbox hibernation no longer accepts `never` on Space creation or update. Set `autoDestroy` to `{ mode: "idle", ttlSeconds }` or use `--idle-ttl <seconds>` instead. Existing Spaces keep `never` until you set an idle timeout. Omit `autoDestroy` when updating other settings.

### Minor Changes

- 75a4171: Add resumable direct uploads, cancellable draft attachment staging, shared concurrency limits and recoverable Space file imports to the SDK and CLI. Existing single-PUT clients remain supported.

### Patch Changes

- ec1d945: Allow profile updates to be saved locally when Logto Management API credentials are not configured.

## 13.61.0

### Minor Changes

- e407529: Prevent overwrites with `space.files.write({ ..., exclusive: true })` or `cohub spaces files write --exclusive`. Prevent duplicate sessions with `space.sessions.create({ creationKey })` or `cohub spaces sessions create --creation-key`. Both return 409 on conflict.
- fc708d6: View delivered gifts and Space funding with `user.contributions()`, `space.wallet.contributions()` and `contributionHistory()` or `cohub me contributions` and `cohub spaces wallet contributions`.

### Patch Changes

- 785a358: Expose content versions and expiry times on resolved file URLs. Keep same-version stream renewals from invalidating live previews, and resolve Board playback links again on replay.

## 13.60.0

### Minor Changes

- 04f3f5b: Machines automatically import and sync local Harness chats in folders they serve for their owner, including existing Spaces after restart. Members with chat access can see this history. Use `cohub machine import -s <space>` to retry a missing chat and `cohub runtime status -s <space>` to check progress.

## 13.59.0

### Minor Changes

- efc67b0: Prefill Ask answers with `defaults` and request live feedback from `onChange` hooks using `session.changeAsk()` or `cohub ask change`. Generation hooks can modify the request before admission; `generationEstimateRequest()` prepares a media-safe cost estimate. Ask 支持预填答案与提交前的动态反馈，生成 Hook 可调整请求并通过 SDK 预估费用。
- d508b66: User-token requests record the verified OAuth `client_id` as `meta.oauthClientId` on Turns and newly created or forked Sessions, and causal child Turns and replies inherit `meta.origin.oauthClientId` (read via `readTurnOAuthClientId(meta)`). `client.notifications.setLocale(locale, { ifUnset })` initializes an unset account locale without overwriting an existing user choice. 用户令牌请求在 Turn 与新建或 Fork 的 Session 上记录服务端验签的 `meta.oauthClientId`，派生子 Turn 与 reply 自动通过 `meta.origin.oauthClientId` 继承（可通过 `readTurnOAuthClientId(meta)` 读取）。`client.notifications.setLocale(locale, { ifUnset })` 支持仅在账号未设置语言时初始化语言偏好。
- 9948eba: Add Feishu approval capabilities and mark owner-only actions in the connection catalog. `feishuScopeImport` includes approval permissions only when explicitly requested.

### Patch Changes

- fb620e8: Keep fast scrolling on machine displays sharp and tear-free by encoding whole frames in a single slice, giving direct connections an 8 Mbps ceiling, and pacing post-idle bursts smoothly.
- 10cb573: Keep machine displays sharp: a brief delay spike on a still screen no longer drops the stream to the lowest bitrate for half a minute.
- 7d0a11c: Keep machine remote desktop streams steady at 60 fps and sharp across rapid UI clicks by measuring TWCC packet loss over a sliding reorder-aware window, filtering idle-diluted GCC rate clamps when RTT is unbloated, waiting for WebRTC connection readiness before forwarding the initial keyframe, and encoding all frame rates with `superfast` CRF 21.
- b6691cf: Keep shell output streaming when a Chat subscribes after the command has started and restores its output from a snapshot.

## 13.58.0

### Minor Changes

- 9773e5f: Read and patch namespaced public and private profile fields with `user.getMetadata`, `user.updateMetadata` or `cohub profile metadata`. Request a public namespace with `users.getByUsername(username, { metadata })` or `cohub profile get --metadata`. 支持按命名空间读写用户公开资料和私有偏好，公开主页可按需查询扩展字段。

## 13.57.0

### Minor Changes

- ab4372f: Prompt and generation hooks can remember per-person chat choices and read layered `.cohub/hook-preferences.json` defaults. Inspect and reset your saved choices in chat statistics, `session.hookSettings()` / `session.clearHookState(revision)`, or `cohub spaces sessions hook-settings`. 消息和生成 Hook 可在对话中分别记住每个人的选择，并读取多层文件偏好。可在对话统计、SDK 或 CLI 中查看和重置自己的选择。

## 13.56.1

### Patch Changes

- 0b1376e: Keep machine displays sharp by starting at the 2 Mbps picture quality they had before, instead of 800 kbps.

## 13.56.0

### Minor Changes

- baf5f98: `cohub boards inspect --animation <id>` checks a whole animation without drawing it and lists cropped text, tracks that snap when they take over, jumps, loop seams, fast flashing, overlaps and low contrast, each with its time; it used to measure time 0 only, which `--at 0` still does. `boards export --sheet` draws many moments in one image, and `--patch` on `inspect`, `export` and `simulate` previews a change without saving it. `cohub boards inspect --animation <id>` 现在会在不绘制画面的情况下检查整段动画，列出被裁切的文字、轨道接管时的跳变、瞬移、循环接缝、频闪、重叠和低对比度，并附上时间；此前它只测量第 0 毫秒，如需此行为请使用 `--at 0`。`boards export --sheet` 可把多个时刻画进一张图；`inspect`、`export` 和 `simulate` 的 `--patch` 可在不保存的情况下预览改动。
- 65d7248: A Feishu connection action that Feishu refuses now fails with `connection_provider_rejected` (400) instead of a 502, and its error body carries `upstream` with Feishu's `code`, `message` and `logId`. `cohub connections run` prints the log ID, and names Cloudflare errors with their ray ID. A Feishu message's `content` string must be a JSON object. 飞书拒绝连接动作时，现在返回 `connection_provider_rejected`（400）而不是 502，错误内容新增 `upstream`，包含飞书的 `code`、`message` 和 `logId`。`cohub connections run` 会显示日志 ID，遇到 Cloudflare 错误时显示其名称和 ray ID。飞书消息的 `content` 为字符串时必须是 JSON 对象。
- 1866423: Discord channels can declare message context menu commands with `type: "message"` in `config.commands`. Both slash and message commands support `nameLocalizations` and report the invoker's `locale`. Message commands include `targetMessage`, and `reply_command` can suppress link previews with `suppressEmbeds`. Discord 渠道可在 `config.commands` 中用 `type: "message"` 声明消息右键命令。斜杠命令和消息命令均支持 `nameLocalizations`，并提供调用者的 `locale`。消息命令包含 `targetMessage`，`reply_command` 可用 `suppressEmbeds` 隐藏链接预览。
- 4e52db9: A shared screen's full screen now shows just the picture, with a toolbar that tucks away after a few seconds and can be pinned. Scrolling follows the picture frame by frame, the view can show the original size or zoom in and out, a **Shortcuts** menu sends keys the browser keeps for itself, and on a phone full screen turns to landscape and stays awake. 共享屏幕的全屏现在只显示画面，工具栏几秒后自动收起并可固定；滚动逐帧跟随画面；可切换到原始大小或放大缩小；新增 **快捷键** 菜单发送浏览器自己占用的按键；手机上全屏会自动横屏并保持亮屏。
- fe19126: Show the machine's clipboard and draw its pointer in the web viewer
  
  - Add a **Clipboard** panel to the web display viewer that shows text copied on the machine, copies it to the current device, and lets a controller send text to the machine's clipboard (macOS, Windows, and Linux with `xclip`/`xsel` or a desktop portal that allows clipboard access).
  - On macOS and Windows the machine reports its pointer position and shape instead of drawing it into the picture; the viewer draws the pointer itself, so it stays sharp and follows more smoothly on slow links.
  
  网页查看器可查看和写入机器剪贴板，并由查看器绘制机器指针
  
  - 网页端屏幕查看器新增 **剪贴板** 面板：查看机器上复制的文本、复制到当前设备，控制者还可把文本写入机器剪贴板供机器上的应用使用（支持 macOS、Windows，以及安装了 `xclip`/`xsel` 或允许剪贴板访问的桌面门户的 Linux 桌面）。
  - macOS 和 Windows 上，机器改为报告指针位置与形状，不再把指针画进画面；查看器自行绘制指针，慢网下依然清晰、跟手。
- d12b6df: A shared screen holds up better on a slow connection: it now lowers the frame rate and then the resolution before it breaks into blocks, and a picture that stops moving turns sharp. The viewer has a **Picture quality** menu with **Automatic**, **Sharpness first** and **Smoothness first**; in the SDK it is `setQuality` on a display connection. 网络较慢时，共享屏幕的画面更稳定：现在会先降低帧率、再降低分辨率，明显减少马赛克；画面静止后会变清晰。查看器新增 **画质** 菜单，可选 **自动**、**画质优先** 和 **速度优先**；SDK 中对应显示连接的 `setQuality`。

### Patch Changes

- 825f2c6: The Board transport's `next()` now plays on from a pause marker instead of skipping to the following one, lands on the next pause while playing, and its snapshot has `held`. A stage's `safeRect` now also places the shot of a level animation camera. `cohub boards export` no longer needs `ffprobe` to add sound to a video. 画板播放控制的 `next()` 停在暂停标记时会继续播放，不再直接跳到下一个；播放中则停到下一个暂停标记，快照新增 `held`。舞台的 `safeRect` 现在也用于放置水平视角的动画镜头。`cohub boards export` 导出带声音的视频时不再需要 `ffprobe`。

## 13.55.0

### Minor Changes

- c22878e: `space.wallet.transfer()` and `space.wallet.createOrder()` accept an optional `appId` to record which published App of the Space a contribution came from. Wallet activity returns it as `attribution` on balance transfers. `space.wallet.transfer()` 和 `space.wallet.createOrder()` 新增可选的 `appId`，用于记录助力来自 Space 内的哪个已发布 App；余额划转的钱包明细会在 `attribution` 中返回该 App。
- 03c453e: `machines.connectDisplay()` opens a live view of your machine's screen: the picture starts at once through the relay, moves to WebRTC video (direct where the networks allow it), and falls back to the relay when video is lost. Update Cohub on the computer to use it. `machines.connectDisplay()` 可打开机器屏幕的实时画面：先经中继立即出图，再切换为 WebRTC 视频（网络允许时直连），视频中断时自动退回中继。需要在那台电脑上更新 Cohub。
- 6034738: Ports on your machine now open as a public tunnel: each has a fixed address that anyone can open, without signing in, until you close the port. Every HTTP method, cookies, uploads, streaming, redirects and WebSockets work. Ports you allowed before become public once the machine runs this version, so close any that should not be.
  
  机器上的端口现在是公网 tunnel：每个端口有固定网址，任何人都能直接访问，无需登录，直到你关闭该端口。支持所有 HTTP 方法、Cookie、上传、流式响应、重定向和 WebSocket。之前允许的端口在机器更新到此版本后也会公开，请关闭不应公开的端口。
- ebce397: `client.models.list()`, `listMultimodal()` and `listDecision()` work without a token and return the public platform catalog. `cohub models ls` and `cohub models show` work signed out and list the public platform catalog. `GET /api/models` no longer returns connection fields such as `api`, `baseUrl`, `headers` and `compat` for LLM models. `client.models.list()`、`listMultimodal()` 和 `listDecision()` 无需 token 即可返回平台公开目录。未登录也能使用 `cohub models ls` 和 `cohub models show` 查看平台公开目录。`GET /api/models` 的 LLM 模型不再返回 `api`、`baseUrl`、`headers`、`compat` 等连接字段。
- d64f6c2: `client.billing.getBalanceActivities()` returns `model`, `pricing` (list price, multiplier and quota) and `counterparty` on each activity, so clients no longer parse `description`. `cohub me billing-activity` shows the model with its list price and discount instead of the raw pricing suffix. `client.billing.getBalanceActivities()` 的每条流水新增 `model`、`pricing`（原价、倍率与配额）和 `counterparty`，客户端无需再解析 `description`。`cohub me billing-activity` 改为显示模型及其原价与折扣，不再露出原始定价后缀。

### Patch Changes

- 094f152: `client.generations.wait()` and `cohub generate` wait as long as the model itself may run (its `max_wait`) instead of giving up after 30 minutes; `timeoutMs` and `--timeout-ms` still override it. `client.generations.wait()` 与 `cohub generate` 的默认等待时间随模型自身的 `max_wait` 延长，不再固定 30 分钟后放弃；`timeoutMs` 和 `--timeout-ms` 仍可覆盖。
- b28979a: Long local Turns survive disconnects: after reconnecting, the Runtime sends only what Cohub is missing and live progress continues, instead of replaying the whole result. Confirming that a Turn stopped now also ends it on the machine.
- 896c63e: Linux computers on GNOME, niri, Sway, Hyprland and other wlroots-style Wayland compositors can share their screen for screenshots, live video, mouse and keyboard input. GNOME asks once on the computer’s own screen. `--display wayland[:output]` picks a monitor elsewhere. When a machine's screen cannot be reached, the error now says why. 使用 GNOME、niri、Sway、Hyprland 等 Wayland 桌面的 Linux 电脑现在可以共享屏幕，支持截图、实时画面、鼠标和键盘输入。GNOME 会在电脑屏幕上询问一次；其他合成器可用 `--display wayland[:output]` 指定显示器。无法访问机器屏幕时，错误信息会说明原因。

## 13.54.0

### Minor Changes

- a7fe3ec: Spaces served by your machine now run its local Harnesses: Claude Code, Codex, Pi and the others installed on the computer appear in the model picker, as with `cohub runtime up`. `cohub machine serve <folder>` offers to sync the folder's terminal chats. Spaces of people you share a machine with keep using Cohub.
  
  由你的机器提供的 Space 现在可以使用它的本地 Harness：电脑上安装的 Claude Code、Codex、Pi 等会出现在模型选择器中，与 `cohub runtime up` 一样。`cohub machine serve <文件夹>` 会询问是否同步该文件夹的终端对话。你把机器共享给他人后，对方的 Space 仍使用 Cohub。
- 23b0c18: `cohub machine up` now sets a computer up in one step: it pairs, runs in the background, comes back after a restart and lets you view its screen from Cohub. Use `--foreground` to stay in the terminal, `-d` to skip automatic startup and `--no-display` to keep the screen private. Allow ports and folders on another of your machines with `-m`, or `client.machines.allowPort`, `disallowPort` and `allowFolder`. Read what it logged with `cohub machine logs`. A Space served by a machine now reports `machine` in its Runtime status.
  
  `cohub machine up` 现在一步完成设置：配对、转到后台运行、重启后自动恢复，并允许你在 Cohub 中查看它的屏幕。`--foreground` 留在终端运行，`-d` 不设置自动启动，`--no-display` 不开放屏幕。加上 `-m`，或使用 `client.machines.allowPort`、`disallowPort` 和 `allowFolder`，可以在其他设备上允许自己机器的端口和文件夹。用 `cohub machine logs` 查看运行日志。由机器提供的 Space 现在会在 Runtime 状态中返回 `machine`。

## 13.53.0

### Minor Changes

- f6d5fc6: `session.prompt.submit` and `generation.submit` hooks receive `context.locale`, the language the user reads Cohub in, and `context.env`, what the client sent with the prompt, so a hook can word its question for the person it asks. `session.prompt.submit` 和 `generation.submit` hook 现在会收到 `context.locale`（用户使用 Cohub 的语言）和 `context.env`（客户端随消息附带的环境变量），便于用对方的语言提问。
- a9b21e4: Use `cohub machine ls` to discover machines, `cp` to transfer files, `ports` to preview allowed HTTP services, `display` for screen snapshots and input, and `service` for automatic startup. The SDK exposes these remote actions under `client.machines`.
  
  用 `cohub machine ls` 查看可用机器，`cp` 传输文件，`ports` 预览允许的 HTTP 服务，`display` 查看和操作屏幕，`service` 管理自动启动。SDK 通过 `client.machines` 提供远程操作。
  
  Machines: pair a computer with Cohub and serve Spaces from its folders through the relay. `client.machines` lists, pairs, renames and removes machines and serves or stops serving a Space from a folder; `cohub machine up` pairs this computer (or another with `cohub machine pair` and `--pair <code>`) and serves its Spaces, `cohub machine serve [dir]` makes a folder a Space, `cohub run -m <machine>` runs a command on a machine as a Task Run and streams its output from there (`client.machines.run`, `client.machines.output`), and `cohub machine share` / `unshare` / `leave` (`client.machines.share`, `unshare`, `leave`) share a machine with other users by username, who reach it as `<owner>/<name>`. 机器：把电脑与 Cohub 配对，经 Relay 从其文件夹提供 Space。`client.machines` 可列出、配对、重命名、移除机器，并从文件夹提供或停止提供 Space；`cohub machine up` 配对本机（或用 `cohub machine pair` 与 `--pair <code>` 配对另一台）并提供其 Space，`cohub machine serve [dir]` 把文件夹作为 Space 提供，`cohub run -m <machine>` 在机器上以任务形式运行命令，并从机器实时读取输出（`client.machines.run`、`client.machines.output`），`cohub machine share` / `unshare` / `leave`（`client.machines.share`、`unshare`、`leave`）按用户名与他人共享机器，对方以 `<所有者>/<名称>` 使用它。

### Patch Changes

- e1219ba: A local Turn that keeps running through dropped connections no longer stays marked as stopped reporting: after reconnecting, the Runtime reports it as still running, and stopping it from Cohub works.

## 13.52.0

### Minor Changes

- 7c8f0d4: Apps can hold full-duplex voice calls with `client.voice.startCall()`. A call no longer needs a Session: pass a `spaceId` with `generation.create` and it keeps nothing but usage. Set the voice's `instructions` and `voice` (`VOICE_CALL_VOICES`), seed `context`, and give it `tools` whose `run` executes in the App; `call.say()` speaks a text word for word and `call.setTools()` replaces the tools mid-call. Calls made with an App token only reach what that App was granted. App 现在可以用 `client.voice.startCall()` 发起全双工语音通话。通话不再必须绑定 Session：传入有 `generation.create` 权限的 `spaceId` 即可，除用量外不保存任何内容。可以设置语音的 `instructions` 和 `voice`（`VOICE_CALL_VOICES`）、带入 `context`，并提供在 App 内执行 `run` 的 `tools`；`call.say()` 原样念出一段文字，`call.setTools()` 在通话中替换工具。用 App token 发起的通话只能访问该 App 被授予的权限。
- 286a1d5: Published Boards expose `boardApps`, mapping each nested `.board` card to the public ref (`username/spaceSlug/appSlug`) of the App that publishes it. 发布的画布新增 `boardApps`，把其中每张 `.board` 卡片映射到发布该画布的公开 App 的引用（`username/spaceSlug/appSlug`）。
- 064912c: Boards gain a camera shot to direct with. With the timeline open, the animation camera's shot at the playhead is framed on the Board and the rest dimmed, and it stays on that area as you pan away. Scripts draw captions and credits as shot scenes, `scene(items, { space: "screen", shot: true })`: laid out in the animation viewport's pixels, they frame the same on every window and every camera export draws them, without `--screen`. Bare images and videos keep their place with a quiet box until they load, also zoomed out, and show a cross once loading fails; a script's temporary sprites still show nothing until they load. A lifted picture's clear pixels no longer hide the lifted pictures behind them. 画布新增可调度的镜头画面。打开时间轴时，画布上会框出播放头处动画镜头的取景范围，并压暗范围外的内容；平移视图离开时，取景框仍留在原处。脚本可以用镜头场景 `scene(items, { space: "screen", shot: true })` 绘制字幕和署名：按动画 viewport 的像素布局，在任何窗口中的位置都一致，所有跟随镜头的导出都会绘制，无需 `--screen`。无卡片的图片和视频在加载完成前会显示一个淡色占位框（缩小查看时同样如此），加载失败时显示叉号；脚本的临时贴图在加载完成前仍不显示。抬起的图片中完全透明的像素不再遮挡后面抬起的图片。
  
  Hosts: no action
- fdb5969: A chat started by an Agent or an Automation becomes a Human chat once a person writes in it, and stays one: it moves to the Human list on every client and its Initiator label follows. `readSessionInitiator` returns the chat's current initiator; the new `readSessionOriginInitiator` still returns who started it, so the Agent badge stays. `cohub me sessions --initiator human` includes these chats. 由 Agent 或自动化发起的对话，在有人发言后会变为人类对话且不再变回：所有客户端都会把它移到 Human 列表，Initiator 标签也随之更新。`readSessionInitiator` 返回对话当前的发起方；新增的 `readSessionOriginInitiator` 仍返回最初的发起方，因此 Agent 标记会保留。`cohub me sessions --initiator human` 也会包含这些对话。
  
  Hosts: no action
- feab2b8: Allow for this chat on a local Claude Code card now keeps the rule Claude Code suggests, such as `Bash(npm run *)`, an added directory or file edits, instead of only the exact command, so the chat stops asking for each similar command. The card lists what it keeps (`remembers` on approval cards), a running Claude Code process applies it at once, and a new one starts with it. With a Gateway that cannot show `remembers`, only the exact command or file is kept, as before. 本地 Claude Code 审批卡片上的“本对话内都允许”现在会记住 Claude Code 建议的规则（如 `Bash(npm run *)`、新增目录或文件修改），而不只是这一条命令，同一对话里同类命令不再反复询问。卡片会列出将记住的范围（审批卡片新增 `remembers`），正在运行的 Claude Code 进程立即生效，新启动的进程也会带上这些规则。Gateway 无法显示 `remembers` 时，仍只记住这一条命令或文件。
- 9e376f9: `client.generations.estimate()` and `cohub generate --estimate` price a generation before it runs, after discounts and remaining quota, without uploading inputs. 新增 `client.generations.estimate()` 和 `cohub generate --estimate`，在生成前预估费用（已计入折扣和剩余额度），不会上传输入文件。
- 9df0124: Local Harnesses can ask: Claude Code's `AskUserQuestion`, Codex's `request_user_input` and `cohub ask` in a local Turn put their questions to the person who sent it, on the same card as approvals, and wait for the answer. Choice questions can describe their options and take several picks. 本地 Harness 现在可以提问：Claude Code 的 `AskUserQuestion`、Codex 的 `request_user_input` 以及本地 Turn 中的 `cohub ask` 会向发送该 Turn 的人提问，与审批共用卡片，并原地等待回答。选择题可以为选项附说明，也可以多选。
- 2817ea1: `cohub spaces env ls | set <name> | rm <name>` manages Space env vars. `set` reads the value from stdin, a hidden prompt, or `--from-file`, so long multi-line values such as a kubeconfig never land in shell history; `ls` shows names, kinds and sizes, never values. An env is a secret, hidden from the output of commands the Agent runs, or plain: new ones are secrets unless set with `--plain`, existing ones are plain until `cohub spaces env mark <name> secret`. The SDK takes `secret` on `env.create` and `env.update`. 新增 `cohub spaces env ls | set <name> | rm <name>` 管理 Space 环境变量。`set` 从 stdin、隐藏输入提示或 `--from-file` 读取值，kubeconfig 这类多行长值不会进入 shell 历史；`ls` 只显示名称、类型和大小，不显示值。环境变量分为密钥和普通变量，密钥会在 Agent 所运行命令的输出中隐藏：新增的默认是密钥，可用 `--plain` 设为普通变量；已有的都是普通变量，可用 `cohub spaces env mark <name> secret` 改为密钥。SDK 的 `env.create` 和 `env.update` 支持 `secret`。

### Patch Changes

- bbd1713: Gifts and Space wallet transfers now accept subscription credits as well as purchased credits; `cohub gifts` and `cohub spaces wallet transfer` describe the allowance as paid balance. 礼物和 Space 钱包划转现在也可以使用订阅获得的积分；`cohub gifts` 和 `cohub spaces wallet transfer` 中的额度改称"付费余额"。

## 13.51.0

### Minor Changes

- bb68564: An agent's `cohub ask` now pauses its Turn at that command: the CLI prints `Waiting for an answer (ask <id>).` and exits 75, and the Turn resumes there with the answer as the command's output, or says the question was dismissed, expired, or replaced by a new message. Commands after it in the same batch run only if the person answered; in a background command it waits for the answer instead. Asks have no deadline unless one is set (up to 30 days), carry `cancelReason` and `subject`, and `getAsk` no longer takes `claim`; `formatAskAnswerText`, `readAskAnswerRecord`, `ASK_DEFAULT_TTL_MS` and `ASK_WAIT_MAX_MS` are removed. A Space `generation.submit` hook can block a generation or ask first; `cohub generate` pauses the agent's Turn the same way, or outside a Turn waits for the answer and submits again, and reuses its upload of an unchanged local input. `cohub spaces sessions turns wait` and session status report a Turn waiting for an answer. 智能体的 `cohub ask` 现在会让本轮在该命令处暂停：CLI 输出 `Waiting for an answer (ask <id>).` 并以 75 退出，回答后本轮从此处继续，命令输出末尾是对方的回答，或说明问题被关闭、超时或对方改发了新消息；同一批中其后的命令只在得到回答时执行；在后台命令中则原地等待回答。Ask 默认不过期（可设，最长 30 天），新增 `cancelReason` 和 `subject`，`getAsk` 不再接受 `claim`；移除 `formatAskAnswerText`、`readAskAnswerRecord`、`ASK_DEFAULT_TTL_MS` 和 `ASK_WAIT_MAX_MS`。空间的 `generation.submit` hook 可以拦截生成或先询问；`cohub generate` 同样会暂停智能体的本轮，在本轮之外则等待回答后自动重新提交，并对未改动的本地输入复用已上传的文件。`cohub spaces sessions turns wait` 和会话状态会显示正在等待回答的轮次。
- 7b8824f: `connections.authorize({ mobile: true })` starts a Discord authorization whose consent returns to Discord's mobile app (`discord-<client id>:/authorize/callback`, for the Discord Social SDK); `connections.grant(id, code)` completes it with the code the app received. `connections.authorize({ mobile: true })` 发起一次由 Discord 移动端 App 回跳的授权（`discord-<client id>:/authorize/callback`，供 Discord Social SDK 使用）；`connections.grant(id, code)` 用 App 收到的 code 完成授权。

### Patch Changes

- b66a186: The debugger's `captureRequestBody` and `captureResponseBody` options now also cover WebSocket and EventSource message payloads, so a metadata-only debugger no longer records every streamed message. 调试器的 `captureRequestBody` 与 `captureResponseBody` 现在也控制 WebSocket 和 EventSource 消息内容，只记录元信息时不再逐条记录流式消息。

## 13.50.0

### Minor Changes

- d5acdc2: Discord channels can declare their own slash commands in `config.commands`, with options, choices, attachments, `ephemeral` answers and `adminOnly` defaults. Each use reaches the Space's hooks as a `command` connection event, answered with the new `reply_command` and `reply_command_file` actions; `download_attachment` also takes a command's attachment `url`. Connection events carry `actor.role`, and the SDK exports `DiscordCommand` types. Discord 渠道可以在 `config.commands` 中声明自己的斜杠命令，支持参数、可选值、附件、仅本人可见的回复和默认仅管理员可用；每次使用会以 `command` 渠道事件交给 Space 的 Hook，用新的 `reply_command`、`reply_command_file` 动作回复，`download_attachment` 也能按 `url` 下载命令附件。渠道事件新增 `actor.role`，SDK 导出 `DiscordCommand` 类型。
- d7e05ea: `prepareImage` from `@neta-art/cohub/media` turns a browser image a model may reject, such as a BMP, or one larger than a chat needs, into an upright WebP (JPEG where WebP encoding is missing) of at most 1984 px; SVG and images the browser cannot decode come back as `unsupported` for upload as files, and `isPreparableImageFile` checks a file before reading it. `cohub spaces prompt --image` accepts BMP, TIFF and AVIF and uploads each image in the type it was converted to. `@neta-art/cohub/media` 新增 `prepareImage`：在浏览器中把模型可能拒收的图片（如 BMP）或超出聊天所需尺寸的图片转为方向正确、最长边不超过 1984 px 的 WebP（不支持 WebP 编码时用 JPEG）；SVG 和浏览器无法解码的图片返回 `unsupported`，交给调用方按普通文件上传；`isPreparableImageFile` 可在读取前判断文件。`cohub spaces prompt --image` 支持 BMP、TIFF 和 AVIF，并按转换后的实际类型上传。

### Patch Changes

- 3bf6ff9: `estimateColdResend` uses the model's long prompt cache lifetime when the cached chat Turn requested `cacheControl.ttl: "1h"`, and returns `null` when that lifetime is unknown. Turn index items carry `cacheTtl: "1h"` for such Turns. `estimateColdResend` 在缓存所在的 chat Turn 请求了 `cacheControl.ttl: "1h"` 时改用模型的长缓存时长，时长未知则返回 `null`；这类 Turn 的索引项带 `cacheTtl: "1h"`。

## 13.49.0

### Minor Changes

- 18d8f67: The host bridge adds `app.update`: a native app that updates itself reports `{ current, ready }` through `app.update.status` and `app.update.changed`, and installs the ready version on `app.update.apply`. 宿主桥新增 `app.update`：能自我更新的原生应用通过 `app.update.status` 与 `app.update.changed` 报告 `{ current, ready }`，并在 `app.update.apply` 时安装已就绪的版本。
- 322af0b: Realtime reconnects no longer wait on `navigator.onLine`, which can stay `false` on a working network; an `online` event still retries at once. `resumeRealtime({ redial: true })` also replaces a connection attempt still dialing after the probe window, and the host bridge adds the `network.changed` event so a native app can ask the page to recheck after the system network changes. 实时连接重连不再等待 `navigator.onLine`（网络可用时它也可能一直为 `false`），`online` 事件仍会立即重试；`resumeRealtime({ redial: true })` 会替换超过探测时间仍未连上的连接尝试；宿主桥新增 `network.changed` 事件，原生应用可在系统网络变化后让页面重新检查连接。

### Patch Changes

- c1229fd: Board pictures stay sharp when zoomed in: they map texel for pixel, load their source once shown at natural size or larger, show hard pixels past 2× magnification, and render at full density in a 2560×1440 window at 2x (`BoardDeviceBudget.canvasPixels`).
- 894f35d: Add `scrub`, `release` and `previous` to the Board playback transport. Scrubbing previews frames locally and sends one command on release, so dragging a playing timeline follows the pointer instead of jumping back.
- 202ae6b: The desktop app puts its bundled `cohub` in the terminal on its own when the terminal has none, without replacing another `cohub` or asking for administrator rights. `cli.about` and `cohub version --json` report `pathKnown`, false when the terminal's PATH could not be read. 桌面应用在终端里还没有 `cohub` 时会自动接入自带的版本，不会覆盖已有的 `cohub`，也不会要求管理员权限。`cli.about` 和 `cohub version --json` 新增 `pathKnown`，读不到终端的 PATH 时为 false。
- af2da28: Soften the Riot Board theme's label text to match the web theme's calmer body text.
- 95b91ee: A reply's stats now include the media it generated, through `cohub generate`, a tool or read-aloud: per model with category, request count and cost, failures, and the time spent waiting on them. Model cost stays separate. Session stats count read-aloud and add `generationFailures`; `cohub spaces sessions stats` shows media generations and failures. A terminal Pi or shared Codex now links its generations to the current Turn. 回复的统计现在包含它发起的多模态生成：按模型与类型列出请求数和费用、失败数，以及等待生成的时间；模型费用仍单独显示。

## 13.48.0

### Minor Changes

- e69e822: Remove the `neta-studio` built-in theme. `BOARD_THEME_IDS` and `BoardThemeId` no longer include it, and `cohub boards export --theme neta-studio` is rejected; use `dark` or `neta-pixel-dark` instead.
- 270393b: Ask a person in a chat. `session.ask({ state, questions })` takes the same input as a decision model; the person answers in Cohub on any device, picking an option or in their own words. An agent's question doesn't block its Turn: the answer arrives as a follow-up message. `asks()`, `getAsk()`, `answerAsk()` and `cancelAsk()` complete the set, and the CLI adds `cohub ask` with `ls`, `get`, `answer`, `retry` and `cancel`. Each Ask reports `continuation: { kind, status }`; an answer that could not continue (`blocked` or `failed`) stays open for the person to retry or drop. A `session.prompt.submit` hook can ask before a message is sent: the prompt is held and `prompt()` resolves `{ mode: "held", ask }`. Session records replace `pendingApproval` with `awaitingInput: { approval, asks }`.
  
  `cohub spaces sessions approvals ls|decide` decide a local Harness's approvals from the CLI.
  
  Breaking: `client.desktop.open(command, options)` and `client.desktop.get(id, { wait })` replace `create()`, `run()` and `wait()`. `cohub desktop open --reply` returns at once and delivers the outcome to the chat; `cohub desktop get` reads a command. The hidden `cohub ui` command, the `work://` scheme and the `preview.show` command shape are removed.
- 78c7af3: Voice calls report agent tasks they start through `onAgent(turnId, status)`.

### Patch Changes

- 1ec9680: Clicking a locked Board item now selects it so it can be unlocked; dragging across it still draws a selection box and never moves it.

## 13.47.0

### Minor Changes

- 63d9b7d: Add `connections.repositoryAccess(id)`: whether a GitHub connection's installation covers all or only selected repositories, how many the user can reach, and where to change it on GitHub.
- 0bc316e: Add the Riot theme to built-in Board rendering and exports.
- 8a38a99: Add `voice.startCall({ spaceId, sessionId, ... })`: a full-duplex voice call in a Session with live captions, barge-in and mute. Each finished round is recorded as a `voice` Turn of the Session.

### Patch Changes

- 3eefd26: Expose `readVersion` and `urlExpiresAt` on streamed Local Space files so previews can keep playing across filesystem resyncs without reusing expired URLs.

## 13.46.0

### Minor Changes

- df5050c: Channel prompt hooks receive typed sender and chat context and can customize turn settings. `cohub spaces channels run` accepts a connection ID without first listing channels.
- 06ea600: `connections.appScopes(id)` returns the scopes a connection's app has turned on, or null when its service does not say.
- 36c88fc: DingTalk Bot connector (`dingtalk_bot`): connect an internal app's robot with its Client ID and Client Secret, add it to a Space as a channel over DingTalk's Stream mode, and run its actions (`send_message`, `send_file`, `recall_message`, `download_file`).
- 4bb15ac: Generation task views now include 3D models: `GenerationOutputType` gains `"3d"`. Each model appears once, in its best viewable format (GLB, then glTF, then STL), with the provider thumbnail as `previewUrl`. Its other formats, texture maps and thumbnails are no longer separate outputs.
- 36c88fc: Connect a GitHub App installation to work with issues, pull requests, reviews, CI and releases. Bind repositories to a Space with `cohub spaces channels bind github --repo owner/project` to receive hook events without opening Chats.
- 2ff5f78: Connect Google accounts to work with Drive, Docs, Sheets, Calendar and Gmail. Choose access per service using `cohub connections connect google --access docs:read sheets:write` or Library → Connections.
- 9b700d7: Session turn pages carry the caller's `access` to that session, share overrides included. Shared Chats grant only `guest` or `null`, so `sessionAccess.set` and `cohub spaces sessions access set --anonymous` accept only those.
- 36c88fc: Slack connector (`slack_bot`): install Cohub's Slack app in a workspace, add it to a Space as a channel that answers in threads, hear its events in hooks, and run its actions (`send_message`, `update_message`, `delete_message`, `add_reaction`, `remove_reaction`, `list_messages`, `get_thread`, `list_channels`, `get_user`, `send_file`, `download_file`).
- 36c88fc: Telegram Bot connector (`telegram_bot`): connect a bot with its BotFather token, add it to a Space as a channel, and run its actions (`send_message`, `edit_message`, `delete_message`, `set_reaction`, `pin_message`, `get_chat`, `get_chat_member`, `send_file`, `download_file`).

## 13.45.0

### Minor Changes

- 034fee8: Connectors describe their scopes as capabilities with read and write levels (`Connector.capabilities`, `capabilityAccess`, `scopesForAccess`, `feishuScopeImport`). `cohub connections connect --access docs:write calendar:read` grants by capability, and connecting Feishu stops before the consent page when the app has not turned a requested scope on (`connection_scopes_not_enabled`). Connecting again now keeps what was granted without adding the connector's defaults, and an explicit empty `scopes` asks for the required scopes only.

### Patch Changes

- ebf50af: Display connections notice a dead link: a session whose pings go unanswered twice in a row (10 s), or whose control channel drops without a reason, closes with `lost`, so viewers can reconnect.
- 9220c53: Stream remote Local Space media and large downloads through versioned file URLs. Fall back to the download endpoint when a file exceeds the inline read limit.
- 244dfbe: Recover realtime subscriptions after stalled WebSockets and transient authentication failures. Call `client.resumeRealtime()` when the app returns to the foreground to probe the connection or skip reconnect backoff.

## 13.44.0

### Minor Changes

- 6e6dacb: Run one generation request as several independent tasks: `cohub generate --count <n>`, and `count` on `generations.create` and create-mode prompts.

## 13.43.1

### Patch Changes

- 8cd8b62: Gift card links now use `/gifts/<id>#<code>`. `cohub gifts claim` accepts both the new links and earlier `/gift/<id>#<code>` links, which keep working on the web.

## 13.43.0

### Minor Changes

- a8b5ca2: Connections hear more than messages and move files. Space hooks can listen for `connection.event` (reactions, button and card presses, bots and members joining or leaving, direct chats opened, and subscribed Feishu documents, Bases and calendars changing), filtered by `on.types`. `Connector.events` now lists `{ type, description, scopes }` instead of hook event names, and `ConnectionActivity.received` says when each type was last heard. Actions can take a file (`run(id, action, input, { file })`, CLI `--file`) or return one (`download(id, action, input)`, CLI `--output`), on connections and on Space channels alike. Feishu gains search, document writing, Base record writes, sheets, drive, wiki and calendar actions as the user, and message editing, recall, reactions, members and file send/download as the bot; Discord Bot gains message history, channels, reactions, edits, threads and file send/download.
- 0eb0bfe: Pin chats to the top of Chats. The SDK adds `user.pins` (`listSessions`, `setSession`, `reorderSessions`) and `user.labels.reorderResources`; the CLI adds `cohub spaces sessions pin|unpin <ids...>` and `cohub me sessions --pinned`.
- cb47991: Voice input starts faster. `VoiceInputClient` keeps one authenticated connection across sessions, with a heartbeat that drops dead connections, and `prepare()` connects ahead of time. `start(callbacks)` takes callbacks for that session (`cancel()` the running session before starting another; after `stop()` a new session starts at once while the previous one finishes), and the new `onListening` fires as soon as the microphone is live, while the speech session is still opening. Audio spoken before the service is ready, including after an early `stop()`, is no longer dropped. Each session is tagged with its own `requestId`, so late events from an ended session are ignored. `onLevel` reports the input level.

### Patch Changes

- 14b1a2b: Export the generation task view helpers from `@neta-art/cohub/generation-task`, so consumers can project task runs without loading the full client.
- c73eca2: Space results from `search.query` now carry the viewer's `isPinned` and `isArchived` flags.

## 13.42.0

### Minor Changes

- de1b915: Connections can be named, say where they are used, and be connected again for more scopes. A connection has `name` (`connections.update(id, { name })`, `cohub connections rename <connection> [name]`; `connectionTitle()` picks it over the account's `label`), `channels` (the Spaces that use it) and `health`. `connections.remove(id, { unbindChannels: true })` and `cohub connections rm <connection> --unbind` also take it out of those Spaces; `connections.removeChannel(id, spaceId)` and `cohub connections unbind <connection> <space>` take it out of one, as its owner. Connecting again with `connection` asks for the granted and default scopes plus any requested, and fails with `connection_account_mismatch` when the sign-in is another account. `connections.chats(id)` and `cohub connections chats` list the chats a bot heard from or is in, with the Space whose channel lists each by id; `connections.activity(id)` and `cohub connections activity` show its listener's history and recent Chats. Spaces emit `space.channels.changed` (`space.events.on("channels.changed")`) and owners receive `connections.health.changed`. Discord Bot connections record `applicationId` and `messageContent` in `settings`.
- e20113d: Add gifts: give purchased balance as a shareable gift card link or straight to another user. The SDK adds `gifts` (`catalog`, `list`, `create`, `get`, `claim`, `reclaim`) and a `gift` notification kind; the CLI adds `cohub gifts tiers|send|ls|claim|reclaim`.
- 92bf7f0: Remove the Work-era aliases and other deprecated SDK surfaces. Migrate:
  
  - `Work*` / `UiCommand*` / `RealtimeWork*` types and `WorkCommerceApi`, `WorkRealtimeApi`, `WorkRoom`, `WorkSurfaceApi`, `UiCommandsApi` → their `App*` / `Desktop*` names
  - `createWorkRuntime`, `createWorkBridgeCore`, `parseWorkRef`, `formatWorkRef`, `isWorkId`, `WorkRefParseError` → `createAppRuntime`, `createAppBridgeCore`, `parseAppRef`, `formatAppRef`, `isAppId`, `AppRefParseError`
  - `client.works`, `client.workCommerce`, `client.ui` → `client.apps`, `client.appCommerce`, `client.desktop`; the `work` client option → `app`
  - `spaces.list(fetch)` → `spaces.list({}, fetch)`; `search.overview({ recentSpaceIds })` → `recentSpaces`
  - `board.updateAwareness(seq, update)` → `updateAwareness(update)`; `stage.scriptCamera` → `stage.cameraDirected`
  - `createAppBridgeCore({ isBackground })` → `authorizationContext: { surface: "background" }`; `CompletionThinkingLevel` → `ModelThinkingLevel`

## 13.41.0

### Minor Changes

- 8801598: Connections: Discord Bot (`discord_bot`, from its bot token), QQ Bot (`qq_bot`, from its App ID and secret) and WeChat (`wechat`) connectors. WeChat connects by scanning a code: connectors with `connect: "qr"` start with `authorize`, whose `url` is the service's scan page, and whoever started it follows `getAuthorization` to the connection; the state `code_required` asks for the code shown on the phone, sent with `submitAuthorizationCode`. Each connector's `channel` names the messaging platform a Space can listen on with it. `cohub connections connect wechat` prints the link, waits for the scan and prompts for the code.
- 117742c: Connection messages and channel actions. Every message a Space's channel admits is a Space hook event, `connection.message` (`on.connections`, `on.chats`; `COHUB_HOOK_CONNECTION_ID`, `COHUB_HOOK_CONNECTION_MESSAGE`), and each connector's `events` names the events its connections raise. A Space channel has `actions`: the connector actions the Space's hooks, scheduled prompts and agents may run on the bot, as its owner, with `client.space(id).channels.run(connectionId, action, input)` or `cohub spaces channels run <connection> <action> --input '<json>'`. Only the connection's owner sets them (`update(connectionId, { actions })`, `cohub spaces channels set <connection> --action <name...>` or `--no-actions`); none are allowed by default. What a hook runs for `connection.message` cannot use the owner's connections directly. Discord Bot gains `send_message`. Channel config `inbound.chat: false` keeps messages out of Chats for a Space that only handles them in hooks.
- 668d56a: **Breaking:** channels are now connections. A Space listens on a messaging account the user connected (`discord_bot`, `feishu_bot`, `qq_bot`, `wechat`), so the separate channel accounts are gone: `client.channels`, the `Channel` and `SpaceChannelBindingRecord` types and the `cohub channels` command are removed. Connect the account once under Connections, then add it to a Space.
  
  `client.space(id).channels` is keyed by connection: `list()` returns `SpaceChannel[]` (the connection, its health, `scope` and `config`), and `bind(connectionId, input?)`, `update(connectionId, input)` and `unbind(connectionId)` take `{ config?, scope? }`. `scope` lists the chats, servers or threads this Space answers; without it the Space answers every chat no other Space names. `spaces.create({ channelBindings })` takes `{ connectionId, config?, scope? }`. Only the connection's owner can add it to a Space, a bot account can be listened on by one Cohub account, and a connection a Space still uses cannot be disconnected (`connection_in_use`).
  
  CLI: `cohub spaces channels ls | bind <connection> | set <connection> | unbind <connection>` with `--chat <id...>`, `--all-chats` and `--config <json>`.
  
  Refused channel requests carry a `code` from `SPACE_CHANNEL_ERROR_CODES` (`channel_not_owner`, `channel_reconnect_required`, `channel_bot_taken`, `channel_already_bound`, `channel_every_chat_taken`, `channel_chat_taken` with the `chat` it names, `channel_not_bound`, `channel_input_invalid`).

## 13.40.0

### Minor Changes

- 977a762: Add prompt cache controls named after the provider APIs: completions accept `promptCacheKey`, `cacheControl` (on the request and on up to 2 messages) and system messages with `clearAt: "next_user_message"`; chat prompts accept `systemMessage` and `cacheControl`. The CLI adds `--prompt-cache-key` and `--cache-ttl` to `completion`, and `--system-message` and `--cache-ttl` to `prompt --chat`.
- 7cfca56: Connections: `client.connections` lists the third-party accounts a user connected and the connectors they can connect, starts an authorization (`authorize`, returning the service's consent URL) and finishes it as the signed-in user (`complete`), runs connector actions (`run`) and disconnects (`remove`); realtime delivers `connections.changed`. Connectors: Discord (`get_me`, `list_guilds`, `get_guild_member`); Feishu/Lark as the user, through the user's own app (`read_document`, `list_document_blocks`, `list_base_tables`, `list_base_fields`, `search_base_records`, which take links); and a Feishu/Lark bot from the app's credentials (`send_message`, `reply_message`, `list_chats`, `get_chat`, `list_messages`). Each connector lists its `fields`; `connect: "credentials"` connectors are created with `create`, and `authorize` takes `fields`, or `connection` to reuse a connection's. Connections renew in the background, so idle ones stay connected. `cohub connections` (`ls`, `connect`, `actions`, `run`, `rm`) does the same from a terminal, so agents can act with the user's connected accounts.

## 13.39.0

### Minor Changes

- ceac536: `client.auth.authorize()` accepts `target: { kind: "viewer-home" }`: one consent grants the App the viewer's own Home Space, with no picker and no `user.space.list` round trip. The host finds the Home (creating it first if the viewer has none), reports its `spaceId` only in a granted result, renews a live grant silently, and never falls back to another Space — when the Home cannot be made the result is `{ status: "denied", code: "home_unavailable" }`; a transient failure rejects and can be retried.
- d072b54: Local harness Turns now record their model requests: each call's start, end, time to first token, model and, where the harness reports it per call, token usage. Session statistics show model time for Turns that Cohub runs in Claude Code, WorkBuddy, Codex, Pi, Cursor and Antigravity, and for Claude Code, WorkBuddy, Codex and Pi Turns synced from their session files, instead of counting it all as other time. A request starts when the harness begins waiting on the model, so prompt processing counts as model time. Turns without request timing, such as earlier Turns, show their time as "Model + other". Local Pi Turns also record tool time. `cohub spaces sessions stats` lists tool time and that combined time. The SDK exports `RequestMetric` and `TURN_MAX_REQUESTS`, and `turn.end` events and native Turn completions carry `requests`.
- 0fc7d18: Space hooks can now run before a prompt is sent: a `session.prompt.submit` hook reads the prompt as JSON on stdin and may rewrite its content, switch its model or thinking level, or block it with exit code 2. The SDK exports `readTurnHooksMeta` and the prompt hook types; a blocked prompt returns `422` with code `prompt_blocked`. The CLI prints one `hooks` line after sending when a hook changed, blocked or failed the prompt, `cohub spaces sessions turns get` shows the prompt as written (`--sent` for what was sent), and session stats include hook runs, time, failures and blocked prompts.
- 49ed784: Referral rewards now go to accounts that have never paid, new or existing, when their first payment is at least `reward.minFirstPaymentUsd` ($10). In-app purchases count at the product's USD price, whatever the store's currency. A first payment below the minimum settles the referral as `ineligible`, and claiming with an account that has already paid returns `409` with status `already_paid`.
- 6c8037f: Chats can switch any message to chat mode: the Turn runs the model on Cohub without tools, under the Chat's own system prompt instead of the Agent's, and the next message can switch back. `prompt` takes `mode: "chat"` with `systemPrompt` (`{ path }` of a Space text file, read once when the prompt is accepted, or `{ text, filename? }`), `temperature` and `maxTokens`, and answers with `systemPromptTurnId`. A system prompt is its own Turn (`executionKind: "system_prompt"`) written just before the message and stays in effect until the next one; Turn index items report it as `systemPrompt`. The SDK exports `SystemPrompt`, `SystemPromptInput` and `projectionContextMessage`. `cohub prompt` adds `--chat`, `--system-prompt <path>`, `--temperature` and `--max-tokens`, and turn tables label system prompt Turns.
- a2a538a: `space.files.get(path)` reads a file in one call: it returns a `SpaceFile` with `text()`, `json()` and `bytes()`, or `null` when nothing is at `path`. It waits while the file is prepared for delivery (`timeoutMs`, default 15 s), fetches CDN-delivered bytes without credentials, and decodes base64 for you; a symlink in a cloud Space throws `symlink_not_supported` (a local Runtime follows it) and a file still not ready throws `file_preparing`, never `null`. Concurrent calls share batched requests. `checkpoints(id).files.get(path)` reads saved files the same way.
  
  `space.files.stat(path)` describes an entry without reading it (`SpaceFsEntry | null`), served by the new `GET /api/spaces/:id/fs/stat`. `GET /fs/file` accepts `waitMs` (up to 20 s) to hold a read while the file is prepared; the SDK sends it when it retries.
  
  `readBoardId(files, path)` and `symlinkOf(error)` are exported: a symlink error carries the link, so viewers can show where it points. `files.read()`, `checkpoints(id).files.read()`, `files.readMany()` and per-call `fetch` arguments on file reads are deprecated; `read()` keeps working for existing apps.
  `cohub spaces files cat --json` and `cohub spaces checkpoints show --json` print `{ path, name, size, mimeType, mtimeMs, url, content }`: `content` is a text file's content up to 10 MB, also when it is served from the CDN, and `null` otherwise; `cat` writes the bytes of any file. `checkpoints show` writes the file's exact bytes like `cat`, and refuses binary content on a terminal.
  
  Hosts: no action.

## 13.38.0

### Minor Changes

- 134e566: Board viewport contexts name each selected item as `title (id, type)` and can carry the paused animation time as `playhead` (`ViewportBoardPlayhead`: `animationId` and `time` in milliseconds). `playbackSettlesAt` gives the wall-clock time a playing snapshot stops on its own.
- aaf3e34: List decision models: `GET /api/models?modelType=decision` and `client.models.listDecision()` return the models `space.decision()` accepts, with the default marked and any personal offer. `cohub models ls --model-type decision` prints them and `cohub decision` points there when a model is not found. Generation models no longer have a `decision` category, so `--category decision` is gone.
- afed73b: Session records carry `pendingApproval` while a local Harness waits on a person's approval, with `sessionAwaitsApproval` to read it; Board session cards and `cohub spaces sessions ls` show such Chats as awaiting approval.

### Patch Changes

- b37dc9e: Board animations under an overshooting ease (such as the timeline's Overshoot) no longer flash black on color tracks. Shared playback now preloads the sound and video of a nested animation every time it plays forward, including a replay and clips shown only while its clock overshoots, skips clips the clock jumps over, and no longer slows down quadratically with the number of clips (1,600 clips: 9 s → under 10 ms).
- 7a1cf74: Billing blocks can carry the `trial_credit_owner_only` conversion reason: free signup credit only pays for usage in Spaces its user owns, through an App, or once the account has paid.

## 13.37.0

### Minor Changes

- 4ff2d07: Local Harnesses publish their own commands to the composer's `/` menu: Claude Code commands, skills and a few built-ins such as `/usage` and `/context`, Pi prompt templates and skills, Cursor command files, and Codex skills as `$name`. Commands that would change the session behind Cohub are refused before they start. A Claude Code command's output is now its Turn's reply instead of being dropped. Subscription usage windows from Claude Code, Codex and Pi's Claude subscriptions are kept across restarts, shown in the Harness menu and printed by `cohub runtime status`. BYOK providers show their quota windows too (`cohub byok show`).
- 169702f: A prompt to an existing Chat continues what it leaves out, as Web does: the last Harness, then that Harness's model, thinking level, service tier and approval mode. `cohub prompt` no longer defaults `--harness` to `cohub`, prints where the prompt went, and scheduled prompts can run on a Local Harness.
- 84ba9ee: Claude Code background work survives its Turn: a process holding a background command, Monitor or Agent is kept while the work runs, and the reply Claude Code starts when a task reports becomes a live Turn of the Session, woken from the launching call (`origin.kind: background_task`) or replying from the Agent's Session. A background shell command is recorded as a `run_command` Task of its Turn, and a Runtime update waits for held background work. `tasks.stop` and `cohub tasks stop` stop a background command in the cloud or on the Runtime without waking the model. A kept Claude Code process switches model and effort in place, and runs without the tools that schedule prompts inside the process; a Turn that would need a new process while background work runs is refused rather than ending the work.

## 13.36.0

### Minor Changes

- 5faff67: BYOK providers: `client.byok` lists the subscriptions a user connected and the ones shared with them, runs device-code sign-in (`startLogin`, `getLogin`, `cancelLogin`), shares a provider by username (`share`, `unshare`, `leave`) and removes it; realtime delivers `byok.providers.changed`. Grantees pick shared models as `<owner username>/<name>`; owners see each user's usage over 30 days, and a reached subscription usage limit pauses the provider until it resets. Sign-in uses a device code by default or a sign-in link (`method: "callback"`, `completeLogin`), and each provider lists the models its account's plan offers. `cohub byok login [kind] --name <name> [--link]` connects ChatGPT (Codex); `cohub byok`, `show`, `share`, `unshare`, `leave` and `rm` manage providers.

## 13.35.0

### Minor Changes

- 5557996: The host bridge adds `navigation.open`: after `navigation.interceptOpen`, a native host hands the links it receives to the page as `navigation.open { path }` events instead of reloading the document, so the page can push them on top of what is on screen.

### Patch Changes

- 4b68310: Context compactions are recorded in the Turn that triggered them. Context selection and native session projection now resume from the compaction's retained anchor (`placement.beforeMessageId`), and live streams keep compaction messages in sequence order.

## 13.34.1

### Patch Changes

- f0ad2db: Usage from local harnesses records the endpoint host their own config routes calls to, for Turns synced from the terminal as well as Turns Cohub runs: Claude Code's settings `env` (`ANTHROPIC_BASE_URL`, none when a cloud provider such as Bedrock is switched on), Codex's `openai_base_url` and provider `base_url`, Pi's `models.json` provider `baseUrl` and WorkBuddy's `models.json` model `url`. A synced Turn is attributed only when that config is unchanged since it started; imported history and `${VAR}` placeholders name no host.

## 13.34.0

### Minor Changes

- 4043139: The host bridge accepts what it can: unknown fields are dropped instead of rejected, so newer pages and older hosts (including `cohub host serve`) keep working together. `writeHostFile` streams a Blob to a host with `files.stream` as binary frames, within the host's window, and `HostBridgeClient.postFrame` sends one frame.
- cefd3a8: Subagents of local harnesses sync as Sessions of their own, created by an agent and linked from the Turn and tool call that spawned them: Claude Code subagents, Codex `spawn_agent` threads, Cursor subagents and nested Antigravity conversations. In a `claude -p` session, a background task's completion now stays in the Turn that launched it instead of appearing as a separate Turn.
- 1cd95cc: Notifications: each kind reaches you over the channels you keep on for it — inbox, push and email, independently. `client.inbox` lists, summarizes and reads the inbox; `client.notifications` edits per-kind channels and registers this device's push address. Realtime delivers `inbox.changed` for inbox state and `notification.sent` for notices that should get your attention now. Prompts and notes can mention people with `@[Name](cohub://users/<uuid>)`; finished turns push by default and can be kept in the inbox. `cohub inbox` lists and reads the inbox; `cohub notifications prefs` shows and changes channels.
- 8251d3a: LLM model rankings carry the `credential` that served them (`platform` or `user`) and the `host` a user connection called, and keep the provider as its source names it. `cohub spaces activity` shows both, and local Claude Code and Codex Turns report the host they call.

### Patch Changes

- 493e0f8: Board blur and shadow effects no longer log a PixiJS `TexturePool.getOptimalTexture` deprecation warning.

## 13.33.0

### Minor Changes

- b4bfd8f: Scripts without setup, `shader` or `bend` can only draw their own box, so they start once it shows: exports and profiles skip them outside the exported view, and an opening Board starts them after the view in sight has drawn. Exports draw scripts at the output's resolution rather than up to twice it, sharper at 1:1 and cheaper when scaled down.
- cb03b6e: Activity LLM model rankings carry the `harness` that ran them. Local Harness usage reports provider `local` instead of the local endpoint, and `cohub spaces activity` shows a Harness column.

### Patch Changes

- 97be2fb: `cohub boards export` no longer draws a frame with WebGL for a simulated shader outside it, so such frames draw several times faster without a GPU, and video frames are read without an extra canvas copy.
- b48d152: `cohub boards export` draws a frame with WebGL only when it shows 3D, a tilted camera or a shader that draws, and with Canvas 2D otherwise, so on machines without a GPU those frames draw several times faster. `--timeout` now also bounds the browser's work on a frame, which used to give up after two minutes.
- c8180ae: Exported frames lay out script screen layers for the exported view: the first frame of a Board whose timeline animates script params no longer falls back to a 1600×900 view, and screen layers no longer trail a moving camera by a frame.
- 43b363b: `cohub spaces sessions turns stop <sessionId> <turnId>` stops a running turn. A terminal run Cohub cannot reach is settled with `--confirm-stopped` once it has stopped there.

## 13.32.0

### Minor Changes

- 0524f02: Board script imports take their type from the extension, so `with { type: "json" }` and `with { type: "bytes" }` are optional and bundles whose bundler drops import attributes load as written; a wrong type still fails.
- d04eef0: Referral rewards now trigger on the invitee's first payment instead of their first conversation. Invitees have 30 days after joining to make it, and every qualifying payment is rewarded: the 5-per-cycle limit is gone.
  
  `ReferralDashboard.quota`, `ReferralListItem.inCurrentCycle` and `PublicReferral.rewardAvailable` are removed; read `summary.pending` for invitees still awaiting their first payment and `reward.paymentWindowDays` for the window. `cohub referrals` prints `Awaiting first payment` instead of the cycle line.

### Patch Changes

- e9f56b3: Play and read-only Board views that just opened also wait, up to the same 1.5 s, for the scripts in view to draw their first frame, so `auto` animations and the script clock no longer start under an empty item; `ctx.env.ready` turns true once they have.

## 13.31.0

### Minor Changes

- fa6755e: App purchases accept an optional `returnUrl` so buyers can return directly to a cart or another page on the App after checkout. Use `--return-url` with `cohub apps commerce purchase` for the same behavior.
- 6f4b90f: Board scripts run in one engine everywhere: `cohub boards export`, `simulate` and `profile` run them in a headless Chrome, as the Cohub app does, instead of Node. Without an installed Chrome, Chromium or Edge, Chrome's headless shell downloads once, the first time a Board with scripts, shaders or 3D needs it. Exports with scripts draw several times faster: frames without shaders or 3D draw with Canvas 2D, and videos stream raw frames to ffmpeg instead of writing a PNG per frame. `script.time` lets a timeline drive a script's clock (`boards place` adds the track for a scripted item), modules import fonts, images and `.bin` files as bytes with `with { type: "bytes" }`, script workers can draw Canvas text in Geist and Geist Mono on every screen, `fetch()` in an export or simulation says there is no network, and `profile` reports what each script's updates and draws cost. `--at 33:35s` now fails instead of reading 33 as milliseconds. The SDK's Node script host is gone, and `board/testing` takes `scripts: { files, element }` and runs them in the page.

### Patch Changes

- f29bc6e: The Runtime stops re-uploading the archive of a Turn that was resolved on the server. The archive stays on the machine; it no longer retries every 10 seconds.
- c16d1bb: A background Runtime now moves to a newer CLI without disconnecting. Once idle, it hands the same Runtime to the newer version, and the Space and desktop never see it go offline. If the new version fails to start, the old one picks the Runtime back up. `cohub runtime up` from a newer CLI updates a running Runtime in place.

## 13.30.1

### Patch Changes

- 32c3617: Fork a Chat from any settled turn, whichever runtime ran it: `cohub spaces sessions turns fork <sessionId> <turnId>` and the SDK's `canForkTurn`. History handed to a new Claude Code file keeps thinking that Cohub-run Turns recorded from the same named endpoint, redacted reasoning included; Claude Code's own `redacted_thinking` is now kept when its transcripts sync. The Runtime logs what a handoff could not carry (`native.projection_loss`).
- dea2dbf: A Turn a lost Runtime never started now fails without asking for a stop confirmation; a confirmed stop also ends a harness the lost Runtime left running. Claude Code, WorkBuddy and Codex report usage limits with their reset time, and discovery probes no longer let mise shims install tools or hang past their timeout.
  
  Claude Code keeps its process between clean Turns of a Session, so a follow-up starts without a cold start.

## 13.30.0

### Minor Changes

- 14f99f9: Board shows start their sound whole: viewers load a playback's next three sounds wherever they fall, nested animations included, and the videos of its next 3 seconds, paused at their first frame, so a play, seek or `next` that lands on a clip plays it from its first word.
  
  Shared playback can wait for its audience. Each screen reports through presence whether it has loaded what it shows, the next second of sound and its scripts' preloads, whether it follows the camera, is muted or hidden, and how much of a sound's start it lost (`presence.setPlayback`, sent by the stage). `boards play` and `boards seek` take `--preroll [max]` (`preroll` in `board.play()` and `board.seek()`): every screen holds the first frame until all that watch are ready, at most 5 s, then they start together (`resume` takes `ifCommand`). `boards viewers` and `board.viewers()` list the screens and their state.
  
  Scripts load images ahead with `ctx.preload([src | { src, width?, height? }])`, which resolves once they have loaded; a preroll waits for it.
  
  Back to the camera now appears for any directed camera, including a playback someone else started: the stage adds `cameraDirected`, true while a playback, the playhead or a script directs the camera, and deprecates `scriptCamera`. The SDK adds `boardMediaCues`.

## 13.29.0

### Minor Changes

- 7be909d: Add offline access for Apps: `auth.authorize({ ..., offline: true })` lets an App's Actions use consented Space scopes while nobody is present, until revoked. List and revoke it with `space(id).appAccess` and `cohub spaces app-access`.
- 75777d1: Add full-page sign-in for published Apps on managed domains. App Actions can verify the signed-in buyer's orders. Deploy the API and web host before updating storefronts.

## 13.28.0

### Minor Changes

- 385aca9: `cohub boards examples` is now five starters, each teaching one kind of Board: `diagram` (was `basic` and `workflow`), `slides` (was `slides` and `lesson`), `custom` (now the sparks script, with params, a hit region and shared effects), `rain` and `arena`; `tilt`, `senses`, `sparks` and `depth` are gone. Unknown examples fail with a clean error. Board help groups the commands by task, and `sequence`, `path`, `schema`, `history` and `play` gain usage examples. The SDK drops `BOARD_SCRIPT_DRAWING_EXAMPLE`, `BOARD_SCRIPT_SENSES_EXAMPLE` and `BOARD_SCRIPT_TILT_EXAMPLE`; `BOARD_SCRIPT_SPARKS_EXAMPLE` declares a `count` parameter.
- 4553241: Board shows survive live writes: editing the playing animation, tracks included, no longer stops a shared playback (only deleting it does), and the `stopped` playback status is gone. A viewer who pans during a tipped shot keeps its angle, and every new playback brings viewers back to its camera. The stage loads the images of the next 3 seconds of a playback, past a pause marker it holds at, at the size they grow to. Exports give scripts the camera they draw, pitch and bearing included, and reach far frames without a script timeout; `ctx.view` is set only for `viewchange` listeners everywhere. `boards simulate` reports scripts' console lines (`logs` in `--json`), `boards get --only playback` reads just the playback, `-i` accepts pipes such as `<(…)`, and `spaces turns intermediate --tool-calls` adds every tool call's full input and result. The SDK adds `turns.intermediate.listToolCalls()`, signing archived tool calls in batches.

## 13.27.0

### Minor Changes

- 66d83ad: Add Antigravity (`agy`) as a local harness: Cohub Turns run on agy's headless stream-json mode, hand over history and continue the same conversation, and terminal and desktop Antigravity chats sync read-only. Deploy API, Gateway and Agent before the CLI.
- 81065eb: Add pricing offers and quotas: model listings carry the caller's `offer` and generation models a `quota`, `billing.getQuotas()` returns quota balances, and generation billing reports quota coverage. `cohub models ls` shows an Offer column and `cohub generate` prints quota coverage.
- 84c9a7f: Images and videos take `props.decoration: "card" | "none"`, and frames take a `contentDecoration` the images and videos inside inherit. Bare media draw only the picture, keeping transparency, with no card, tag, play key or placeholder, in every theme and in far views. A script's temporary images and videos are bare by default, so game scenes no longer show photo cards in the pixel themes. `BoardScene.decorated(id)` and `boardItemDecorated(lookup, id)` resolve it for hosts with their own renderers, and `boardMediaActionAt` takes it as an optional `decorated`; the editor's `selectionBare` and `setSelectionBare()` toggle it for frames, images and videos, and the web selection toolbar's "Show contents only" does the same.

### Patch Changes

- 895dd0f: Add `--wait`, `--stream`, `--timeout`, and `--abort-on-timeout` to `cohub prompt`, plus `cohub spaces sessions turns wait` to re-attach to a turn. The SDK no longer logs an error when `disconnect()` cancels an in-flight realtime connect.

## 13.26.0

### Minor Changes

- f562514: Board stages honor reduced motion and Save-Data by default. Asset managers render model stills on demand and keep recorded covers available even when Save-Data skips model rendering and video decoding. Hosts can override individual item activation rules, opt in to publishing model covers with `publicAssets.uploadBoardModelCover`, and reuse `createBoardTransport` for playback controls without a UI framework.
  
  Hosts: Existing stage callbacks and custom preview loaders still take precedence. Set `modelPreviews: false` to opt out of automatic model stills.
- 0bbf9c0: Export `estimateColdResend` to estimate a Cohub chat's cold prompt cache resend cost from existing Turns and model metadata. Set `minCostUsd` to customize the inclusive notice threshold (default: $1).

## 13.25.0

### Minor Changes

- 47eed70: `cohub boards simulate` previews what a viewer sees: `--mode edit|play|view`, `--viewport WxH` and `--pointer coarse|fine` set the device (`ctx.env`, `ctx.view`), `--camera` draws the screen following the camera scripts direct, HUDs included (`--no-screen` drops them), and `-o` takes `--at` frames as a `%d` sequence or a video, with the same options as `export`. `export --inputs` also runs simulate steps files, `export` and `simulate` take `--view x,y,zoom[,pitch,bearing]` for a temporary camera, and `export --screen` draws screen layers. Browser frames are capped at 16 megapixels; a forced GPU export with 3D no longer starts a second browser that kept the command from exiting, the shared browser frees a caller's models when it leaves, and shaders outside the exported area are no longer reported. The SDK harness takes `mode`, `viewport` and `view` in place of `readonly` and `tool`, follows directed cameras and exposes `view` and `env`; `prepareBoardExport` takes `view`, `viewport` and `screen`. `simulate -o --json` reports the files as `export --json` does.
- 47eed70: Board model cards show a recorded cover instead of downloading the model for a still. An editing stage given `uploadModelCover` stores the still it draws, or for an object model a still in the object's lighting, once per model file and look, and writes its URL to `props.snapshot.coverUrl`; a cover drawn for another look is ignored. `publicAssets.uploadBoardPreview` stores a cover under its content key, skipping the upload when one is already stored, and `renderModelStill` takes `clip` and `lighting` and returns the image with the model file's sha256. Model stills pose the item's clip, and Node exports draw a model's cover.
- 47eed70: Board model objects load each file once for every item that shows it, up to three at a time nearest the view first, and stand as a soft silhouette (or their recorded cover) over their contact shadow until the model fades in, never as a white card. Model objects now fade with their opacity. Scripts hear `model:loaded` once a model object stands, also in exports and simulations, and play or read-only views hold `auto` animations and the script clock up to 1.5 s for the model objects in view, with `ctx.env.ready` reporting when they start. `loadBoardObjectModels` shares one parse among the items of a file.
- 47eed70: `script.modes` limits a Board script to some of `edit`, `play`, `view` and `export` (all by default): elsewhere it does not load, draw, present, take input or broadcast, and switching modes starts or stops it. Games and directed shows usually take `["play", "view", "export"]`. `boardScriptAttachments(document, mode)` and `hasBoardScripts(document, mode)` take an optional mode, and the editor adds `scriptMode` and `runsScripts`. Presence shares each viewer's `scriptMode`, and `leadsScripts(owner)` and the stage's `scriptLeader(owner)` pick an autonomous-commit leader per script among the editors whose mode runs it. `cohub boards simulate` runs scripts as their modes allow and warns about scripts its final mode leaves out.
  
  A shape's outline, corner radius and dashes now scale with its transform, its own `scale` and its Frames', and its label scales by the smaller of the two axes, so a scaled shape keeps its proportions and buttons on a script's screen layer keep readable labels at any zoom.
- 7bd07a6: Boards stand on their own: `client.boards.byId(boardId)` binds a Board without a Space, and requests go to `/api/boards/:boardId`. A Board's home is the Space that created it (`spaceId` on reads and on `replica.state`); a `.board` file in any Space links it. Task and session cards show runs and chats of any Space, and their snapshots name that `spaceId`. `space.board(id)` is deprecated, `BoardClient` no longer has `spaceId`, and the replica cache now keys Boards by id alone, dropping earlier cached copies.
- 097f074: Generation models are organized by their declared `category`. `cohub models ls --model-type multimodal` adds a Category column, sorts by category, and accepts `--category image|video|audio|3d|decision`; `cohub models show` prints the category. The SDK exports `GENERATION_CATEGORIES`, `generationModelCategory`, and `groupGenerationModelsByCategory`. Generation billing derives its usage type from the same category, and audio models now record `generation.audio`.
- 935bea0: Opening the local model picker refreshes that Harness in the background. `cohub runtime refresh-models <harness>` requests the same refresh. An empty Codex discovery retains known models for the same provider and configured model, with current thinking and service tier defaults.
- 3f6ccec: Sessions and Turns record who started them: `human`, `agent` (another agent's Turn), or `automation` (schedules, hooks, API and WebSocket clients). `cohub me sessions` accepts `--initiator` and `--source`, and session and turn tables show a By column. `user.listSessions` accepts `initiator`, and the SDK exports `readSessionInitiator`, `readTurnInitiator`, and the shared source vocabulary. Desktop and mobile shells now report the `desktop` and `mobile` sources instead of `web`. An unknown `source` or `initiator` on `GET /api/me/sessions` returns 400 with `param` and `unknownKeys`, replacing `unknownSources`.
- 7c33d2b: Viewport contexts can reference an image: `ViewportMediaContext` names it by workspace `path` or `url`, with optional numbered `marks` given as fractions of the image size.

### Patch Changes

- a690ea4: Sync the current Codex context window usage and native thinking level for local sessions.

## 13.24.0

### Minor Changes

- cf8c346: `space(id).prompt()` accepts `compactFirst: true` to compact an existing cohub session's context before the new Turn runs, so a long chat whose prompt cache has gone cold does not resend its whole history. `cohub spaces prompt --session <id> --compact-first` sends it from the CLI.

## 13.23.0

### Minor Changes

- 48f2207: Board models play their clips by one rule everywhere: `props.model.animation` crossfades over `fade` ms when it changes, an `autoplay` model plays on the Board clock, `time` drives a clip from a track or a script, and `loop: false` holds the last pose. Loaded models record their clips in `props.snapshot.clips`. Scripts direct the camera with `ctx.present("camera", { focus, zoom, center, shake })`, which play and read-only views follow until the viewer pans (the app offers Back to the camera) and editing ignores. Exports draw model objects in their pose and model cards as stills, and `--camera` exports follow the script camera. `renderBoardExport` takes `models` from `loadBoardObjectModels`; the stage adds `loadModels` and `scriptCamera`; `BoardScriptHost` adds `camera`; the test harness adds `camera`. The CLI records clips of sandbox glTF files on `create` and `apply`, renders model cards and objects in local Chrome, reports the directed camera in `boards simulate`, and adds `boards examples arena`.
  
  Hosts: an export bridge built on `exportBoardImage` passes `loadModels: (items) => stage.loadModels(items)`; show a "Back to the camera" control while `stage.scriptCamera` is true and `editor.cameraPolicy` is `"free"`, setting the policy to `"follow"`.
- 77cbb86: The Board camera can tip and turn: camera tracks, `ctx.present("camera", …)` and `#view=x,y,zoom,pitch,bearing` links take `pitch` (0–60° toward the horizon) and `bearing` (degrees clockwise), both about the middle of the view. A tipped camera shows the flat Board as ground in perspective with lifted items and model objects standing on it, keeps script screen layers on screen, and lets viewers pan and zoom across the ground; editing levels it first, and `--camera` exports keep it. Model objects lean toward a camera that looks down and stand up under a low one, with `rotation` turning them about their own axis. `attach: { item, node? }` makes an item follow another's origin, and with `node` ride a named node of a model object in 3D; loaded models record their nodes in `props.snapshot.nodes`, which the CLI reads from sandbox glTF files.
  
  Depth geometry is now in board units with z up, the same at every camera: `boardDepthSurface(placement)` no longer takes a view, `boardDepthPose`, `hitBoardDepthSurface`, `boardDepthScreenPoint` and `boardDepthShadow` take a `BoardProjection` from `boardProjection(camera, size)`, and `BoardDepthStage.aim(projection)` replaces `resize`. `BoardViewport` adds optional `pitch` and `bearing`; `boardViewToWorld`, `boardViewRect`, `panBoardView` and `zoomBoardView` handle every camera. `toBoardPointerEvent` takes a screen-to-Board function instead of a camera, `editor.adoptModelFacts` replaces `adoptModelClips`, and `readBoardModelFacts` replaces `readBoardModelClips`.

### Patch Changes

- a8d03f1: An authorization request that names the Space the App was invoked in now reuses a cached grant before loading the viewer's Space list, as a request without a Space already did. A returning viewer on a slow network no longer gets a consent dialog stuck on "Couldn't load your Spaces".
- a8d03f1: When the consent dialog could not load the viewer's Spaces, confirming it now loads them again instead of repeating the error, so a slow network no longer leaves the dialog without a way forward. A host can label its confirm action as a retry while `pendingAuth.spaces` is `null`.

## 13.22.0

### Minor Changes

- c3ad9c9: Board items take `depth`: `lift`, `tilt`, `spin`, `bend` (`wave`, `cloth`, `curl`, or `custom` GLSL a script module exports as `bend`), `shade`, `shadow` and a `back` item. A lifted item draws as a live picture in one shared PixiJS 3D view above the Board, with map-like perspective and a soft shadow; pointers, script hit regions and selection act on what they touch in it. A 3D model with `props.model.display: "object"` rests on the Board as a lit object among lifted items. Depth animates by path and through `ctx.present`, and scripts get the clock time an event arrives at. `@neta-art/cohub/board/render` exports `loadBoardDepthEngine`; `renderBoardExport` takes a `depth` stage; the editor adds `visualBounds` and `setPickScope`. The CLI exports depth in local Chrome, frames lifted items in whole-board exports, reports `depth` in `boards inspect` (`--view`), and adds `boards schema depth`, the presets `flip`, `lift`, `land`, `toss`, `sway`, `wave` and `curl`, and `boards examples depth`. Skinned models without normals now light correctly.
- 49317eb: `@neta-art/cohub/app-ref` exports `parseAppRef`, `formatAppRef`, `isAppId` and `AppRefParseError` on their own, so App references can be parsed without loading the whole client.

### Patch Changes

- e2cf22b: Dependency refresh. Board script module analysis now runs on es-module-lexer 3 without changing the imports Board scripts accept, and the CLI ships updated sharp and canvas bindings.

## 13.21.0

### Minor Changes

- ac4de6a: Board model cards take `props.model`: `view` (yaw and pitch in degrees, zoom 1 fits the model) sets the camera for the card's still and the view an entered model turns back to, and `animation` picks the clip that plays. Stills cache per view. An entered model pans with Shift+drag or two fingers, and arrow keys, `+`, `-` and `0` turn, zoom and return it through `stage.model.key()`; `stage.model.view` reads the entered model's view so it can become the cover. `ModelScene.key()` and `homeView` back both, and `boardModelViewKey` keys a view for caching.
- ac4de6a: Model previews inspect as well as show. `ModelScene` pans (right or middle drag, Shift+drag, two fingers), turns slowly on `spinning`, switches animation `clip`s, and swaps `shading` between `standard`, `clay`, `color` and `normals`, with a depth-tested `wireframe` that follows skinning and morph targets. `look()` moves to a `ModelView` (yaw and pitch in degrees, zoom 1 fits the model, a target offset in model radii), `viewpoint` reads one back, and `MODEL_VIEW_PRESETS` holds the default, front, side and top views. `LoadedModel.stats` counts triangles, vertices, materials, textures and clips and measures the model. `ModelViewer` exposes the current `scene`, its `stats` and a PNG `snapshot()`.
- f02264a: Board models render with PixiJS 3D in the Board's own canvas. A `.glb`, `.gltf` or `.stl` card shows a still; entering it (its key, double-click or Enter) turns the model in place: drag to orbit, scroll or pinch to zoom, double-click to return, Escape to leave. Models with `autoplay` play their first animation live. `@neta-art/cohub/board/render` exports `loadModelEngine` (`loadModel`, `renderModelStill`, `mountModelViewer`), `boardModelSource` and `setModelDecoders`. OBJ is no longer previewed. The SDK now needs `pixi.js` 8.23 and takes `@pixi/3d` 0.1.0 as an optional peer, loaded only once a model shows.
- bc8d5bf: Bring back replies: `space.prompt({ reply: "note" | "prompt" })` and `cohub spaces prompt --reply` deliver the final result of a prompt sent from a Cohub Turn back to the calling Chat, and `prompt` runs its Agent again. The `reply` origin kind, `SentTurnRef.reply`, `readSessionTurnReply()` and `readReplyStatus()` return. Prompts that open with a mention of another Space still run here.
- 525caa2: Read chat replies aloud. `session.turn(turnId).speak()` and `cohub spaces sessions turns speak` render a reply with the voice configured in `.cohub/speech.json` (Space, then user, then platform). The audio is stored on the turn per voice and shared by every viewer with that voice. Space startup reports the caller's `speechVoice`.

## 13.20.0

### Minor Changes

- 919fd56: Board touch input is more forgiving: a press shorter than a long press opens a card, a finger may wobble 12px (`BOARD_INPUT.dragSlop.touch`) before a press turns into a drag, a touch on a nearly stopped fling taps through, card keys take touches within `BOARD_INPUT.touchHitSlop`, the hand tool opens a selected card, and a drag away from the selection pans without dropping it. New: `handClick: "pick"` on `createBoardEditor` lets a mouse click with the hand tool select and then open items (with a pointer cursor over them), `registry.activation()` receives the pointer type, and `createGhostClickGuard` is exported from `@neta-art/cohub/board/stage`.
  
  Hosts: no action

## 13.19.0

### Minor Changes

- e90ad67: Add `sdk.space(id).overview.get()`: all-time App views, likes, and paid revenue (net of refunds), plus finished scheduled-task runs over the last 7 days. `cohub spaces get` now prints these below the Space details.

### Patch Changes

- 323921e: `spaces.getBySlug()`, `apps.getBySlug()`, `apps.listPublicVersions()` and `users.getByUsername()` responses now carry an optional `redirectTo` (typed as `PublicSlugRedirect`) when the request used an old username or Space slug that nobody holds now. The payload is still the resolved resource, so existing callers keep working; `redirectTo` is the canonical public path for hosts that want to update the URL.

## 13.18.0

### Minor Changes

- 8255bbf: Balance activity now reaches your full history and loads quickly at any depth. Previously the history stopped after the newest ~2,000 entries, and every page took about a second. `billing.getBalanceActivities({ cursor, limit, filter })` reads newest first, up to 100 entries per page (50 by default), and returns `nextCursor` until the end; `filter` narrows to `usage`, `grant`, or `refund`. Activities also carry `usageType`. `space(id).wallet.activities(cursor)` pages the same way and returns `{ items, nextCursor }`.
  
  `billing.getCredits()` lists only credit sources that can still be spent; pass `{ includeExhausted: true }` to also list depleted and expired ones.
  
  `cohub me billing` shows your balance, current plan, and credits expiring soon. `cohub me billing-activity` and `cohub spaces wallet activity` take `--cursor` (plus `--filter` and `--limit` for personal activity) instead of `--page`.
  
  Migrate `getBalanceActivities({ page })` to follow `activities.nextCursor`, and `wallet.activities(page)` to pass the previous `nextCursor`. `BillingBalanceActivityList.page` and `pagination` are removed. Servers still answer page-number requests from older SDKs for the newest 2,000 activities.
- 12788eb: Board scripts can share effects with other viewers: `ctx.broadcast(type, data)` delivers an event to the same script on every viewer's screen, and `peerschange` / `ctx.peers` report the other viewers' cursors. Presence cursors carry `pressed`, and `presence.presses` places a peer's press for a click ripple. The script harness and `cohub boards simulate` gain `peers` and `broadcast` steps, and `cohub boards examples sparks` shows both. `createBoardPresence({ publish: "reactions" })` is now `"events"`, which shares broadcasts too.
- 97da630: Board animations play smoothly and look the same everywhere. Camera tracks frame the animation's new `viewport` (1600×900 by default) and every screen and `--camera` export shows that framing scaled to fit; `boards export --camera` sizes to it unless `--size` is given. A playing soundtrack leads the visuals instead of being nudged, so audio no longer warbles. Moving the view during playback continues from the shot on screen, and played motion no longer wakes scene subscribers every frame.
- 0317483: A Board larger than what 5% zoom shows can now be zoomed out until it fits, by wheel, pinch or the zoom buttons, and Fit shows all of it. `boardZoomFloor(content, surface)` gives that limit, and `clampZoom` takes it as an optional floor. Animation cameras and exports keep the zoom they are given down to 0.1%, so a tour's overview stop shows the whole map.
- 6edde64: List Apps and scheduled prompts across spaces: `sdk.user.listApps()` and `sdk.user.listCronJobs()`, with `cohub apps ls --all` and `cohub cron-jobs ls` (no space). App sessions need the new `user.app.list` / `user.cronjob.list` grants for these account-wide lists.
  
  `cohub cron-jobs ls` without a space now pages through `{ items, pageInfo }` (50 per page, `--cursor` for more) instead of returning `{ jobs }`.

### Patch Changes

- 0317483: Board exports with glows and blurs no longer grow native memory frame after frame: effect pictures give their canvases back as soon as they are drawn, and a long glowing line only draws the part that reaches the view. A 1080p export of a large Board now stays near 1 GB over hundreds of frames instead of adding about 170 MB a frame.
- 0317483: Exports of animations that drive script params replay script history about seven times faster, since each sampled moment no longer builds a scene it never draws. A picture shown far larger than its pixels now counts only its pixels against `--image-memory`, so it no longer turns into a gray placeholder when the camera zooms in.

## 13.17.0

### Minor Changes

- 7cb9bf6: Read a Board as a checkpoint saved it. `space.checkpoints(id).board(target)` takes a Board id or a `.board` path and returns the saved document; `version` is the Board version at save time, and `checkpointId` and `capturedAt` are added. `checkpoints(id).files.resolve(path)` gives a browser-ready URL for a saved file. In the CLI, `cohub boards get plan.board --checkpoint <id>` prints the saved Board and accepts `--only`, `--items`, `--within` and `--animations`.

### Patch Changes

- a174458: Keep the Board canvas at its CSS size on displays whose `devicePixelRatio` disagrees with the canvas's device-pixel box. Rendering no longer drifts from taps and zoom there; the backing store still matches device pixels.
- 99600c0: Sync a local Turn too large for one Runtime frame by staging its messages in bounded frames before sealing it, instead of leaving it running.

## 13.16.0

### Minor Changes

- e0fece3: Board scripts read the device as the browser reports it. Listening to `browser:devicemotion`, `browser:deviceorientation`, `browser:gamepads`, `browser:audio` (mono PCM), `browser:video` (camera frames as ImageBitmaps) or `browser:position` starts that source while the Board is on screen, and stops it when no script listens. While one runs, the screen stays on. `ctx.env` reports the mode, pointer, orientation, screen angle, reduced motion, locale and the state of each source, and `envchange` reports changes. iOS asks for motion on the viewer's first tap. The microphone, camera and location also need the viewer's consent for each Board. `cohub boards examples senses --module` prints optional helpers for screen-axis motion and audio level, pitch, onsets and spectrum. Live scripts may `fetch()` and open WebSockets; exports have no network. In play, keys without modifiers reach listening scripts unless a field or button has focus. `navigator.vibrate`, `haptics` and `fullscreen` are available as capabilities.
  
  Record input in a Board saves what the scripts received to `<board>.inputs/`. `cohub boards export --inputs` and video exports replay it. `cohub boards simulate` accepts `{"input": …, "data": …}` and `{"inputs": …}` steps, and the test harness adds `device`, `input()` and `replay()`. The stage adds `senseConsent`, `locale`, `senses`, `key()`, `whenGesture()` and `recordInputs()`.
  
  Apps can declare `location` in `cohub:devices`. Motion sensors, gamepads and the screen wake lock work in interactive App frames without declaring anything. `client.app.devices.haptics(kind)` asks the host to vibrate, or vibrates directly when the App runs on its own origin.
- bdd8f65: Displays record and replay. `cohub spaces displays record start | stop | ls` records a screen into the Space folder (`.cache/cohub/displays/recordings/`) from the video it already streams, with no second encoder; `--auto` records agents' plans instead; `record stop --auto` ends that. Recording pauses while the screen reports a focused password field, or a person steps in. The SDK adds `displays.record()`, `stopRecording()`, `recordings()` and `steps(turnId)`, the plans a Turn ran, which sandboxd logs for replay.
  
  `cohub spaces displays windows` lists a desktop's windows, and `--window <id>` on `look`, `capture`, `tree` and `act` reads one alone, in its own coordinates. A plan that stops now says what to do next: sandboxd adds `stopped.hint`, which names no command, and `stopped.next` (`look`, `lookImage` or `list`), a read safe to run as is, which the CLI prints as a command. A step that set a field says `readBack` when the field holds the text. Live sessions get the agent's pointer (`pointer` events) and the other viewers' cursors (`cursors`, `sendCursor()`).
  
  Needs a sandboxd with display recording; older ones answer `display_unsupported`.
- 97d01a2: Space file reads that deliver through the CDN now carry `downloadUrl`, the same bytes served as an attachment under the file's name; checkpoint asset reads carry a signed equivalent. `files.saveSource(path)` (and the checkpoint variant) resolves how to save a file without buffering it when an attachment URL exists, and `spaceFileSaveSource(file)` derives it from a read you already have.
  
  Hosts: `files.save` now takes a caller-chosen `id`, resolves with `{ location, revealable }` once the file is on disk (a dismissed system sheet rejects as `canceled`), and streams `files.progress` events; `files.reveal({ id })` shows the saved file.
- 6d2b802: `files.read()` on a cloud Space can now return a `SpaceFsSymlink` (`kind: "symlink"`) instead of failing with `symlink_not_supported`. It carries the link text as `target` and, when that resolves inside the workspace, a workspace-relative `targetPath`. The target itself is never read. Use `isSpaceFsSymlink()` to tell it apart; `symlinkReadError()` builds the old error for readers that need file content. Local Spaces still follow symlinks. `cohub spaces files cat --json` prints this description for a cloud symlink.
  
  Hosts: callers of `files.read()` that branch on `"content" in file` to detect a preparing file must check `isSpaceFsSymlink()` first.

### Patch Changes

- 3b0ecb3: Session patches copy only the content blocks they change. Untouched blocks keep their identity across generation `state` events instead of being deep-cloned on every patch.
- e5b4b02: The SDK is much smaller in bundled apps. Zod is now imported as a namespace, so bundlers drop the parts that go unused, such as locales and JSON Schema. Gzipped through esm.sh-style bundling, the root entry drops from 206 KB to 142 KB, `/host-bridge` from 95 KB to 33 KB and `/board` from 166 KB to 104 KB. Every entry now comes from a single build that emits each module once. Before, the root entry carried its own copy of the Board model and layout, so text measurement installed by `/board/render` never reached `BoardClient`.
  
  `cohub --help` now prints from the command list captured at build time and loads no command code: about 70 ms instead of about 220 ms. `cohub --version` skips the command parser. `boards` and `runtime` commands load export rendering and the Runtime supervisor only when they need them, and the GPU export page ships minified. Together these make the package 1.4 MB smaller.
  
  Hosts: no action

## 13.15.0

### Minor Changes

- 64612aa: Archive Chats for every member of a Space. `session(id).archive()` / `unarchive()` toggle the archive, session lists hide archived Chats unless `archived: "only" | "include"` is passed, and `SessionRecord.archivedAt` reports the state. The CLI adds `spaces sessions archive|unarchive <id...>` and `--archived` / `--all` on `spaces sessions ls` and `me sessions`. Sending a message to an archived Chat restores it.
  
  The first archive in a Space creates a system label named "Archived"; an existing top-level user label with that name is renamed to "Archived (Custom)", keeping its assignments.
- 8363182: Space wallets accept funding from guests: hosts can turn on public funding, contributors pay a tier online or move purchased personal balance in whole dollars, and failed transfers return automatically. Adds `wallet.funding()`, `wallet.transfer()`, `wallet.getTransfer()`, `createOrder({ returnPath })`, and `profile({ fundingEnabled })`; the CLI gains `spaces wallet funding|transfer|transfer-status|public-funding`, and `--request-id` is now optional.

## 13.14.0

### Minor Changes

- 85b327d: Board presence moves into the SDK. `createBoardPresence({ editor, channel: space.board(id) })` from `@neta-art/cohub/board/presence` shares selection, tool, viewport, cursor and gestures, follows reactions, and shows Agent and CLI writes as they land. Pass it to `mountBoardStage({ presence })` and the stage sends the cursor and draws others' selections, drags, strokes and reactions; `presence.cursors` and `presence.activities` are in surface pixels for the host to draw names and markers. One client per Board saves script commits without a `scriptLeader`. `board.updateAwareness(update)` now orders updates per connection, so senders no longer drop each other's updates; the `seq` argument is ignored.
  
  Also: `board.replica({ userKey })` shares one started replica among a Board's views and follows playback commands sent through `board.control(command)` and `play`/`pause`/…; `claimBoardCaches(userKey)` removes another user's cached Boards and file URLs; replicas accept `readonly: true`, and `staticBoardRemote(id, document)` serves a fixed document. `selectBoardEditor(editor, selector)` gives framework stores a value that recomputes only when what it read changes; `editor.visibleRect` and `layoutBoardImages(images, view, { inset })` are public.
  
  Hosts: replace your own awareness controller and script leader with `createBoardPresence`, and send awareness only through it, or with `updateAwareness(update)`.
- ad7243c: A model's `contextWindow` can now be set by a mod's `.cohub/models.json` as well as the user's, layered platform < mod < user < prompt and capped at the platform value. `models.list({ spaceId })` and `cohub -s <space> models ls` show each model's effective window and where it came from. A prompt can pass `contextWindow` (`cohub spaces prompt --context-window <tokens>`); like thinking level, it applies to the rest of the session until a later prompt changes it. The SDK rejects a non-integer or non-positive value before sending.
  
  Hosts: deploy the API first. An older API ignores `contextWindow` and `spaceId`.
- f9e11db: Remove cross-Space relay and replies. A prompt that opens with a mention of another Space or Chat now runs here, with the mention as context. `space.prompt({ reply })`, `cohub spaces prompt --reply`, the `reply` origin kind, `SentTurnRef.reply`, and `readSessionTurnReply()`, `readSessionTurnRelay()` and `readReplyStatus()` are gone.
- 6393999: Spaces can set a like sticker, an image that replaces the heart on their published Apps. `SpacePublicProfile.likeSticker` carries it as `{ url }`, `space(id).profile({ likeSticker })` sets or clears it, and the `space_like_sticker` upload purpose takes WebP, PNG or GIF up to `LIKE_STICKER_MAX_FILE_BYTES`. The CLI adds `cohub spaces like-sticker <path>` and `--clear`, and `spaces get` shows the sticker.

### Patch Changes

- e1a963a: The debugger truncates oversized captured payloads in a single pass instead of re-encoding them repeatedly, cutting its CPU cost on busy realtime streams.

## 13.13.0

### Minor Changes

- 50acd34: Board Apps open in play. Every visitor gets a local copy of the Board: dragging an unlocked item moves it, dragging elsewhere pans, script regions take every press, and script commits succeed on that copy. The new `play` tool does this in any editor, and `cohub boards simulate` accepts `{"tool": "play"}` to check what visitors get. Read-only viewers now see `ctx.capabilities.has("board.commit")` as false, in the app and in `boards simulate`. Board App content carries its `versionId`, and `client.rooms.open({ appId, code, create })` joins an App's room by code on the viewer's behalf, creating it when nobody has.
  
  Hosts: no action.

## 13.12.0

### Minor Changes

- 28f6f3b: `cohub version` shows this CLI, the `cohub` on PATH, and the version each running Runtime serves. Runtimes report their CLI version when they connect, so a Space's Runtime panel can show it, and desktop shells read the same answer for their About panels through `cli.about`.
  
  Hosts: deploy the Gateway before this CLI reaches clients. An older Gateway closes connections that report a client.
- 329a52e: Board items can autoplay. Set `"autoplay": true` on an app, a video, a 3D model or a finished task with a video result, and it opens as the Board opens: the app runs, the video loops muted, the model renders in its card and plays its own animation, drawing nothing more while it is still. Every viewer sees the same thing. Only items on screen and large enough run, and each device runs as many as it can. The largest go first, and the rest keep their still card until there is room. An app that scrolls off screen keeps running for 30 seconds, so panning back does not reload it. Video exports draw autoplay videos looping. `boards inspect` flags `autoplay` on items with nothing to play.
  
  Hosts: no action.
- b2bd021: Boards take scripts at their word. Dragging, resizing or rotating an item a script presents saves the authored item, so a lift on the selected card no longer shrinks it, and presentations never enter undo. Scripts that keep answering each other's `emit` no longer stall the Board: past 16 handlers in a row the emit rejects with the reason, and full event queues reject instead of dropping. Exports deliver `emit` in the same host, in document order, before time moves on, and give scripts the exported area as `viewchange`, so profiles and exports switch passes as a viewer would. `--frame` draws the frame as a page, with its fill and shaders. A clipping Frame keeps its own shader passes inside its box. Shader passes go up to 16. Exports warn about shaders they did not draw and why. `boards simulate` compiles shaders before stepping, reports per step where each press landed and what took it, lists rejected emits, and stops after `--timeout` naming the busy scripts and their lanes; `boards export` does the same per frame. `boards profile` reports software or hardware WebGL, the median and range of each owner over rounds, and keeps within `--budget` by measuring smaller. `boards diff` lists what changed between two versions; the SDK adds `board.diff()` and `diffBoardVersions()`.
  
  Hosts: no action.
- a8a7430: Large, lively Boards stay smooth. Videos on screen get the decoders first, so looping videos elsewhere on the Board no longer freeze the ones in view. Off screen, a script that only moves or draws its own item steps four times a second, with the same state as before. Items a script walks across the Board stay live while they move, so they no longer repaint the cards around them or replan what is drawn, and moves and fades skip schema validation. A wide blur renders at the density it keeps, about half the cost. A shader pass whose picture changes only every few units takes `texel` and shades once per texel, so pixel maps cost the same at any zoom. Scripts import `.json` data `with { type: "json" }`, shared and frozen across instances instead of parsed by each. `boards profile` suggests `texel` for heavy full-box passes and names models too large for phones.
  
  Hosts: no action.
- 096d18a: Host bridge: `tabs.update` (capability `tabs`) tells a desktop shell what only the page knows about its tab: unsaved work to ask about before closing, news that marks a background tab, and when the page captures the shell's tab keys for a remote screen.

## 13.11.0

### Minor Changes

- aa26107: Board shaders open without a dark first frame and stay smooth: a Board script's filter covers the whole view instead of only the items drawn so far, full-box passes shade at most 1.5 device pixels per CSS pixel scaled by quality, programs compile once and in the background, script modules load in parallel, uniform changes skip recomposing the Board, collision fields rebuild at most 30 times a second, and invisible shadows or neutral filters no longer cost an offscreen pass. Shader passes can take their own `layer` and be switched with `ctx.passes()`; hit regions take `over: true`; `emit` reaches Board scripts; items' `script.params.*` animate; `Math.random()` is seeded in scripts; exports replay animated params and drop events instead of failing. The CLI shares one headless Chrome across commands, `boards simulate` hovers with `move` steps and draws shaders with `-o`, `boards profile` times each shader owner, and `boards export --async` runs as a Task.
  
  Hosts: no action.

## 13.10.0

### Minor Changes

- f3e7764: Boards edit video. Any item can be a clip on a timeline: `visible` (new, animatable) shows it only for a span, and video, audio and nested animations play through their `props.time` or `time` track. Video and audio play on the canvas and sound while their time moves forward; `props.volume` (new) fades them. The timeline shows clips as bars to drag, trim and split, takes items dragged from the canvas or files dropped on it, and cuts or inserts time. `cohub boards place` prints a patch that lays clips end to end, and video exports draw each video's frame at its time and mix the sound of every playing clip with its speed and volume; audio that no track plays is no longer mixed in. The SDK adds `boardPlaceTarget`, `boardTrimTarget`, `boardSplitTarget`, `boardInsertTime`, `boardRemoveTime`, `boardMediaSpans` and `BoardStage.media`.
  
  Hosts: no action.
- 4ff8eea: Displays: on a touch screen a tap on a named element is a real touch where it shows, each step reports what it acted on, a step that changed nothing is flagged, and a tap at a point that now lands on something other than you last saw stops with `moved`. Images are saved under `.cache/cohub/displays/` in the working directory, where agents' file tools reach them; `tree` is compact by default (`--full` for everything) and `look --until-*` waits.
- b60747a: Host bridge: `display.presenting` tells a host which display the page shows, and the `display.open` event asks the page to open one. On Android an agent's screen stays in the floating indicator inside Cohub, steps aside for the one the page has open, and tapping its live preview opens it in its Space. `display.float` opens an agent screen in that indicator.

### Patch Changes

- b4f53c5: Board scripts attached to the Board itself now publish with their App, so rain and other Board-wide effects run on the published page. Wide blurs and shadows halve the layer before blurring, at a fraction of the cost and without gaps between samples, and item effects render at the device resolution, so a frame with a color filter keeps its text sharp. Shader sprites call `sprite(id)` once per sprite rather than once per corner. A Board script's collision field covers the view with a margin, so panning and small zooms reuse it; text and items blended as light (`screen`, `add`) are no longer surfaces, and shapes keep their outlines. Reduced motion stops redrawing held shaders. The rain example traces each drop only as far as it shows and drains streaks into their splash.
  
  Hosts: no action.
- 94c8cf9: MP4 exports pad an odd width or height by a pixel instead of failing. The editor adds `fillFrame()`, which scales the selected boxes inside a frame to cover it.

## 13.9.0

### Minor Changes

- 3e1a150: Apps can be liked. `client.user.likes.isLiked("app", id)` and `client.user.likes.set("app", id, liked)` read and set the viewer's like, which is stored as their `Liked` label; App details carry the public `likeCount`, and App stats add `summary.totalLikes`. `LabelResourceType` gains `app`. The CLI adds `cohub apps like <app>` and `cohub apps unlike <app>`, and `apps get` and `apps stats` show likes.
- b0cb2fc: Board DOM views can be drawn into the canvas where the browser supports HTML-in-Canvas: a view that calls `context.setDrawable(true)` takes its item's z-order, frame clip, opacity, animations and the presentation mask, while its content keeps input and accessibility. `context.drawn` and `context.canDraw` tell the view how it is shown, `BoardStage.viewTextures` and the `viewTextures` export option draw it in exports, and `BoardStageStats.views` reports drawn views and raster time. Low-tier devices and Save-Data skip drawing (`BoardDeviceBudget.drawViews`), and the stage's `drawViews: false` turns it off. `BoardScene.syncViews` places the textures.
- 6e5ef5b: Board scripts can draw on the GPU and belong to the Board itself. `board.scripts` attaches modules to the Board: they reach every item, draw over the whole view and run before item scripts. A module's `shader` declares WebGL 2 passes written as GLSL functions: above or below its owner, or a `filter` over the owner's pixels; instanced `sprites`; `surfaces`, a distance field of the Board's item edges for collisions; `state` advanced at 60 Hz; declared `uniforms` set with `ctx.uniforms()`; and `cohub:` includes. Loops are bounded, compile errors point at the author's lines, quality adapts to the frame rate, and a shader running when the GPU resets is paused for the session. Hosts now send each script only the items an edit changed. Web exports draw shaders as the Board shows them; `cohub boards export --renderer auto` (the default) moves to a local Chrome, Chromium or Edge when a script has a shader, `canvas` names the shaders it drew with `draw()` or left out. `cohub boards examples rain --module` prints rain that splashes on cards.
  
  Hosts: no action. Hosts that pass `scripts` to `renderBoardExport` get shader layers on WebGL renderers and a `shaders-unsupported` warning on Canvas renderers; implement `BoardScriptHost.shaders` to export shaders from a custom host.
- 8b91abb: Boards gain visual capabilities that agents, scripts and exports share: `style.filter` (blur, brightness, contrast, saturate, hue, grayscale, sepia, invert), `style.shadow` and `style.blend` on any item, animatable by path, with a frame and its contents taking them as one layer; `board.atmosphere` (vignette, grain); effect `shape` and `colors`; and text `revealBy` (char, word, line) with `revealMotion` (cut, fade, rise). Canvas exports draw what WebGL shows, and `inspect` reports `visualBounds`. Reads keep fields written by newer clients, so older SDKs and caches open newer Boards and carry those fields through edits. `BoardStage.burst` plays transient particle bursts such as reactions, and `BoardDeviceBudget.blurs` turns blur and shadows off on low-tier devices. Effects render on a pooled `ParticleContainer`, card shadows from a shared atlas, and typing text no longer re-rasterizes every frame.
- 4368d0e: Local Codex Turns take an approval mode (`inherit`, `auto`, `full_access`, `read_only`) and the Fast service tier. Runtimes with Codex app-server 0.162.1+ advertise the modes in `capabilities.approvalModes`; each maps to Codex's own sandbox and approval settings, sent with the thread and every Turn, and local settings restore the machine's defaults on an existing thread. Codex approval requests during Cohub Turns become cards on the web (`getSessionApprovals`, `decideApproval`), relayed back to the Runtime and declined after 30 minutes. The Fast switch shows the model's default tier (Codex `service_tier` first) and is sent for its Turn only. `cohub spaces prompt` gains `--approval-mode` and `--service-tier`; prompt inputs gain `approvalMode` and `serviceTier`.
- ecb040e: The host bridge protocol adds the `linux` platform for the Cohub desktop app on Linux.
- f16c2cc: Act on displays in plans: `displays.act()` and `cohub spaces displays act` run several steps on the machine, find each target by what it says, wait for the screen to settle or for `until`, stop at the first surprise and report the screen after. New `launch`, `open`, `look`, `wait` and `apps` commands, `--name`/`--role`/`--nth` targets and `--until-*` on every action; `handover` asks a person to do what an agent must not and waits until they hand back; `--scroll` pages a list to its target; phones give agents a screen of their own. Breaking: `compileDisplayActions` is replaced by `compileDisplayPlan`, which compiles actions into `act` steps; `tree --actionable` is now `--compact`, which also keeps text to read.
- 58063f4: Direct local access: on the machine whose Runtime serves a Space, files and screens skip the API, gateway and relay. sandboxd serves a private loopback API whose token only its supervisor holds; `cohub spaces files` and `cohub spaces displays` use it automatically (uploads stream from disk without the API's size limit), and fall back to the API when it cannot be reached, never retrying a mutation it may have run. The SDK adds a `localWorkspace` client option, `files.workspace()` and `loopbackWorkspace()`, and the desktop and Android apps read and write their own folders through the host bridge (`workspace.call`) and stream media with ranges (`workspace.files`). `COHUB_NO_DIRECT=1` keeps every request on the API; scoped execution tokens always do.
- ee78752: Local Runtimes without a Harness: `cohub runtime up` now serves the folder when no local Harness can run, with Turns on the Cohub Harness. The host service reports why a connection failed, refuses to disconnect over unconfirmed work unless forced, stops an account's Runtimes at sign-out, shares a screen without restarting the Runtime, and keeps the machine awake during tasks. The host bridge adds permissions, the app badge, launch at login, a global shortcut, incoming shares and `runtime.keepAwake`.

### Patch Changes

- c2d831a: Animation tracks can target a Board script by id and animate its `params.<name>`: numbers blend, colors mix and other values step. Changing params no longer restarts a script, so its state survives tuning and animation. Removing a Board script that tracks animate needs `--cascade`, or `removeBoardScriptPatch()` to drop them too. Shader `state` takes an optional `bounds` area, so a Board script's state can stay on the Board rather than the view, and `stateAt(local)` reads it by position. Adaptive shader quality follows the display's frame rate instead of assuming 60 Hz. `cohub boards export` through Chrome continues scripts and shader state from frame to frame instead of replaying them for every frame, and an untimed web export draws shaders at the Board's current script time. `cohub boards simulate` compiles shaders with a local Chrome, Chromium or Edge when one is found, or checks them without one, and reports Board script errors.
  
  Hosts: no action. `createBrowserBoardScriptExport()` keeps scripts running across export frames, and `renderBoardExport` accepts `shaderLayers` to carry shader state between them.
- 4a58b40: Host bridge: `display.pair` pairs Android phone control with a code typed in the page, offered while `phoneControl.codeInput` says Cohub shares the screen with the pairing dialog.

## 13.8.0

### Minor Changes

- 3eee63e: Expose subscription recovery status and payment actions, preserve confirmed cancellation results, and identify Checkout purchases across retries and returns.

### Patch Changes

- 7b49e43: A paste beside its copy keeps that spot only while the spot sits almost wholly in view; otherwise it lands in the middle of the view.
- 21a8314: Release buffered `session.turn.patch` events when a missing seq does not arrive within 1.5s, so a lost patch triggers a stream snapshot resync instead of freezing live output until the turn ends.
- 27d3057: Reconnect the WebSocket with a refreshed access token when the gateway rejects room subscriptions as `UNAUTHORIZED`, so long-lived tabs recover live session output after their token expires instead of retrying with the stale token.

## 13.7.0

### Minor Changes

- ed971a8: A drag on a card inside a selected frame moves the whole selection, so a Select All drags as one; a click there still narrows to the card, and a card that opens on a tap still opens. A paste lands next to its copy while that spot is in view, and in the middle of the view once it is not; each repeat steps on from the last paste.
  
  Hosts: `defaultPasteOffset` is removed. `pasteClipboard()` places a paste itself; pass `at` to choose the spot.
- bebb79f: The Board text tool works again: a click opens the editor where you clicked, and a sideways drag sets the wrap width, previewed while you drag. The editor opens on release, and the stage keeps the browser's default press focus from closing it, for mouse and touch alike. A text tool press while editing only ends that edit.
  
  `BoardInteraction` gains `creatingText`, `beginTextDraft(at, width?)` accepts a wrap width, `createTextBoardItem` an optional `width`, and `boardTextGestureWrap` reports where a text drag places its text.
- 3efa44e: Expose `client.auth.getAccessToken({ forceRefresh? })` so Apps can call trusted backends using the same credential provider and runtime authorization state as their Cohub API requests.
- 38aeb6f: Space details include `workspaceUsage`: the cloud workspace's allocated bytes, when they were measured, and whether the value is `ready`, `stale`, `pending`, or `error`. `cohub spaces get` shows it as Storage.

### Patch Changes

- 360b8d8: Ember and the cohub-generate skill pick the speech model from the catalog by capability instead of a fixed id, so they keep working when a speech model leaves the catalog. The skill also shows how to pass a speech model's `instructions` parameter. Generation SDK 0.2.10: scene3 no longer takes `instructions` and states its 900-character text limit; `qwen-audio-3.1-tts-flash` gets more accurate descriptions of `instructions` and `seed`.

## 13.6.0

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

## 13.5.0

### Minor Changes

- 92d4f9e: Board scripts become sturdier, cheaper and more capable.
  
  - Items that leave a script's scope (deleted, dragged out of a Frame, undone) drop their presentation instead of stopping the script.
  - Instances share a pool of up to four workers, each importing its own modules; a Board runs up to 1000. Scripts of one Board form one trust domain.
  - Commits within 5 s of this viewer's input save undoably here; other commits are written once, outside the undo history, by the editor `BoardStageOptions.scriptLeader` elects. Writes coalesce, and a commit may attach modules already running in scope, so scripts can spawn living items.
  - `ctx.items`, `change` events (by `user`, `script` or `remote` source) and non-capturing `gesture` events for this viewer's drawing tools; `selectionchange` adds `total`.
  - Hit regions take taps under the hand tool and opt into other tools with `tools`.
  - `scene()` keeps a world and a screen layer at once; items without `z` stack in declaration order and screen UI sits above the Board. `present()` accepts `z`.
  - Modules may export `frameRate` and `pixelated`; `ctx.layoutText()` measures native text.
  - Negative scale mirrors instead of turning items over; cut-out images skip the card that framed themes draw.
  - `@neta-art/cohub/board/testing` runs a Board's scripts headlessly with the app's input and commit rules.
  
  Hosts: `BoardScriptOutput` replaces `items` and `space` with `world` and `screen`; `ctx.commit()` resolves a boolean; `BoardAssetManager` adds `isCutout()` and `readTone` returns `{ color, cutout }`; `BoardClient.connectionId` identifies the client in awareness.
- 33eb744: Local Runtimes keep their model catalogs current and support the `ultra` thinking level.
  
  - A running Runtime rediscovers every Harness's models hourly; a change reaches the Space without restarting, and a Harness whose discovery fails keeps its previous models.
  - `ultra` can be selected and sent (`--thinking-level ultra`) for models that declare it. Requests are fitted to the levels a model declares, as for Cloud models.
  - Runtime capabilities carry each model's `serviceTiers` and `defaultServiceTier`.
  - The SDK exports `MODEL_THINKING_LEVELS`, `isModelThinkingLevel`, `supportedThinkingLevels`, `clampThinkingLevel` and `findRuntimeModel`.

## 13.4.0

### Minor Changes

- 4841b8d: Expose the caller's received referral and each invitation's current-cycle membership in `referrals.getMine()`.

## 13.3.0

### Minor Changes

- f80b96e: The Board editor gains animation editing primitives, each one undo step: `keyProperty`, `keyCamera`, `moveKeyframes`, `removeKeyframes`, `setKeyframe`, `setTrack`, `copyKeyframes`, `pasteKeyframes`, `setMarkers`, `updateAnimation` and `deleteAnimation`. Moving an item at the playhead no longer keys untouched properties through float drift.
  
  Hosts: replace `toggleKeyframe(property)` with `keyProperty(target, property, on)`, `removeKeyframe(trackId, at)` with `removeKeyframes([{ trackId, at }])`, and `setKeyframeEase(trackId, at, ease)` with `setKeyframe({ trackId, at }, { ease })`; `keyframeState` is gone.
- bfd9756: A plain (`decoration: "none"`) frame with a label is now a page for frame navigation and presentations: the navigator shows its name while the canvas still draws nothing. Unnamed plain frames stay see-through groups whose frames count.
  
  Hosts: no action.
- ba36f66: Presentations show one frame at a time: stepping cuts straight to the next frame instead of sliding past both, and the web app fades it in. `frameView` drops `previous`, and `drawBoardFrameMask` takes a single hole.
  
  Hosts: drop reads of `frameView.previous`.
- f80b96e: Board scripts take input directly in the editor, with no separate interaction mode. Taps on regions that only listen for `click` reach the script while drags move the item; regions listening for pointer events take the whole gesture; modifiers, other tools and selection handles always go to the editor. `resetScripts(id)` restarts one instance.
  
  Hosts: replace `setScriptMode("interact" | "edit")` with nothing and `setScriptMode("paused")` with `setScriptsPaused(true)`.
- eb85c0a: Boards gain `session` cards: write `props.sessionId` and the server keeps the card's title, latest message and failure state in sync with the chat.
  
  - `editor.addSession(sessionId, snapshot, at)` places one; `BoardStageOptions.session` supplies live state (`BoardSessionLive`) drawn over the stored snapshot.
  - `BoardRenderPalette` adds `activity`, `error` and `warning`; `BoardRenderLabels` adds `sessionUntitled`, `sessionLost` and `sessionUnavailable`.
  - `space.sessions.list({ ids })` returns up to 100 given Sessions.
- a1782fd: Referrals cap rewards at 5 friends per 30-day cycle, starting from the first successful referral. Invitees must finish their first conversation within 72 hours of joining.
  
  - `ReferralStatus` adds `expired` and `capped`.
  - `PublicReferral.rewardAvailable` reports whether the inviter has a reward slot left.
  - `ReferralDashboard.quota` exposes the current cycle, and `ReferralListItem.expiresAt` exposes each pending claim's deadline.
  - `cohub referrals` prints cycle usage, and `cohub referrals ls` adds an Expires column.
- 6bf0373: Sessions can record notes: messages that get no AI reply but stay in the conversation context for later turns.
  
  - `space.prompt({ mode: "note", content })` records a note immediately and returns its completed turn; notes cannot be scheduled.
  - `SessionTurnExecutionKind` adds `note`, and `isAgentTurn()` tells agent turns apart from notes and direct generations.
  - `cohub prompt --note "message"` records a note from the CLI.

## 13.2.0

### Minor Changes

- 62e64d2: Boards step through frames like pages, in two dimensions, and present them. Top-level frames read in rows by where they sit; `N` and `Shift+N` move through them, arrow keys move by direction, read-only Boards swipe between them on touch and toggle one with a double tap, and focusing a selected frame shows it. A presentation fills the screen with the frame, covers everything around it and moves on with clicks, taps, swipes and keys. The editor exposes `frames`, `frameView`, `goToFrame`, `stepFrame`, `frameNeighbor`, `toggleFrameAt`, `exitFrameView` and `frameInset`; the model adds `boardFrameRegions`, `boardReadingOrder`, `boardRegionNeighbor` and `boardRegionStep`; `#focus=<frame>` now opens framed instead of selecting the frame, and `&present` launches a presentation. `cohub boards frames` lists the order and where each arrow leads.
  
  Hosts: no action. `BoardKeyCommand` gains a `frame` command; hosts that switch exhaustively over command types add a case.
- b24b577: Boards remember and share where they open. `editor.cameraState()` reads the view as a center and zoom that survive resizing, and `editor.restoreCameraState(view)` shows it again, fitting the Board when nothing is in sight. `parseBoardLaunch` and `formatBoardLaunch` read and write `#focus=`, `#view=` and `#play=…&t=` fragments, and `stateForCamera` complements `cameraForState`. `parsePublishedBoard(json, manifestUrl)` reads a published Board artifact into a document and an asset source for its captured files.
  
  Hosts: no action. Hosts that keep their own camera memory can replace its conversion with `cameraState` and `restoreCameraState`.
- 69a0d36: Displays say which platform they run (`DisplayInfo.platform`: `macos`, `windows`, `linux` or `android`) and whether they report the keyboard focus (`DisplayInfo.focus`). A `DisplayConnection` that controls such a display tracks the focused text field in `connection.focus` and emits `focus` when it changes: its bounds in display units and whether it takes a password, or `null` when no text field has the focus. `cohub spaces displays ls` shows the platform.

### Patch Changes

- 66769b5: An Agent Turn whose payer runs out of balance mid-run now stops before its next LLM round instead of running to the end. The Turn ends interrupted with `summary.reason` `billing` and `summary.billing` carrying the balance gate's conversion payload. `cohub spaces sessions ls` shows such Sessions as `stopped: insufficient balance`, and `cohub spaces sessions turns get` explains the stop.
- 2a1c012: Frames behave like containers on the canvas. Dragging blank space inside a selected frame moves the frame with its contents, and a marquee started inside a frame also selects the cards resting on it, without selecting the frame itself. A frame made with the frame tool nests in the frame it lands inside, and a dragged-out one also adopts the unlocked items it fully encloses, in one undoable change; moving or resizing a frame never adopts items. A moved frame's clipping now follows it instead of cutting its children at the old edges.
  
  Hosts: no action.
- 24af214: A tap followed by a long press at the same spot no longer starts an empty text draft. The stage ignores the `dblclick` the browser synthesizes from touch and pen input; double taps still edit text.

## 13.1.0

### Minor Changes

- 62d8819: Board wheels and trackpads feel native. Each wheel stream is read once: a coarse first step is a mouse wheel and eases to its target, a trackpad follows the fingers one to one, ctrl or cmd zooms about the pointer, Safari's gesture events pinch, and pans just after a pinch are dropped. A stream begun in a scrollable DOM view scrolls it until it reaches its end. A drag pressed against the edge pans toward it, and a dragged item stays under the pointer while the camera moves. `handleBoardKeyDown` and `handleBoardKeyUp` run Figma's key bindings, including `shift+0/1/2` zoom.
  
  Hosts: `editor.wheel` is replaced by `editor.scroll(dx, dy, smooth)` and `editor.zoomBy(point, factor, smooth)`; `normalizeWheelDelta` and `wheelZoomFactor` move to `board/stage`. Replace hand-written Board key handling with `handleBoardKeyDown(editor, event, host)`, where `host(command)` performs `copy`, `cut`, `paste` and `export`, and may open the selection on `open` before Enter edits its text.
- 62d8819: Board presses follow one set of rules, Figma's when editing and a browsing model for read-only, the hand tool and touch, all thresholds in `BOARD_INPUT`. A press drags past 4 CSS pixels for a mouse and 8 for touch, and a drag that lands where it began writes nothing. A second finger lands the drag so far before it pinches, lifting one finger of a pinch keeps panning, and Escape puts a drag back. Locked items are blank to presses and marquees; a frame with children is picked by its title, and a marquee begun inside it selects its children. A click on one of several selected items narrows to it on release, a shift-click removes a selected item on release, the gap inside a multiple selection drags it, and a drag over a frame shows it as the drop target (`editor.dropTargetId`). Read-only drags pan over items, touch reaches items within 8 pixels, and `editor.pickAt(point, pointerType)` is the hit test presses use.
  
  Hosts: `canTapSelectWithHand`, `boardTapSlop`, `isWithinHandTapSlop`, `BOARD_TAP_MAX_MS`, `BOARD_HAND_TAP_SLOP` and `BOARD_MOUSE_TAP_SLOP` are replaced by `isTouchLikePointer`, `boardDragSlop` and `BOARD_INPUT`. `editor.pickUp()` returns the lifted item or null.
- 62d8819: Touch browses a Board with the hand tool, as Neta Studio does: a tap selects and switches to select, a touch away from the selection returns to the hand, and a select tool the host set keeps one marquee. A long press lifts the item for the same finger to move; released in place, or on empty space, it asks for the context menu. Double taps edit text, two- and three-finger taps undo and redo, a released pan glides, and once a pen is used fingers pan while drawing. Built-in media, file and task items open with a tap in read-only Boards (`activation: { readonly: "tap" }`); `onActivate` returning `false`, or no handler, selects them instead.
  
  Hosts: `onLongPress` is removed. The stage lifts items itself; handle `onContextMenu({ item, world, clientX, clientY, pointerType })` for right clicks and long presses, and `onFeedback(kind)` for haptics or sound (`pickup`, `drop`, `menu`, `undo`, `redo`). Delete host code that switched tools on touch. `onHit` now fires on release, and a drag that starts on a key moves the card. Set `editor.enteredId` to let an item's view take input, like an embedded page; views get `context.entered` and should take input only while it is true. A press elsewhere or Escape leaves it.

### Patch Changes

- 6326cd1: `BoardAppMetadata` takes an optional `cover` and `themeColor`, snapshotted when an App is placed, so an App card can show its face before the App detail loads.
- e495e87: Upgrade Generation SDK to 0.1.41. Song 2 takes lyrics up to 4000 characters with no length cap on the style prompt or the score, waits until the server ends the task instead of giving up after 21 minutes, and accepts the optional `abc_continue`, `harmony` and `lyric_schedule` parameters.

## 13.0.0

### Major Changes

- 8ba32b9: File URLs resolve through one call that also carries recorded media facts, so Boards size Space file textures without probing. `space.files.resolve(path, options)` replaces `resolveUrl` and returns `{ url, media? }` (`ResolvedFile`) or null. `BoardAssetSource` and `createBoardAssetManager` take one `resolveFile(path, { purpose, fresh })` returning the same shape, replacing `resolveFileUrl` and `resolvePlaybackUrl`. Both take `ResolveFileOptions` (`purpose`, `fresh`); `ResolveSpaceFileOptions` adds `timeoutMs`, `signal` and `fetch`, replacing `ResolveSpaceFileUrlOptions` and `SpaceFileUrlPurpose`.
  
  Migrate `files.resolveUrl(path)` to `(await files.resolve(path))?.url ?? null`, and `{ resolveFileUrl: fn }` to `{ resolveFile: async (path, options) => { const url = await fn(path, options); return url ? { url } : null; } }`.

### Minor Changes

- bbe88ba: Board backgrounds are layers: `board.background` holds an optional `color`, `image` (`{ src, fit, opacity }`, a public URL or Space path) and `pattern` (`none`, `dots` or `grid`), and `board.grid` holds `size` and `snap`. Layers left out follow the theme. Migration `0076_board_background_layers` rewrites stored settings, history and Save snapshots (now version 4); writes in the old shape are rejected. The stage draws the backdrop on the GPU: patterns keep their screen size, merge as the view zooms out and stay crisp while panning, and images load through the shared texture pool. Built-in themes show a 24px dot grid (square on the pixel themes). Themes declare their own `backdrop`, and `resolveBoardBackdrop(settings, theme)` resolves one for previews and exports. The canvas is now opaque.
  
  Hosts: drop `imageBackground` from stage themes and paint no backdrop behind the canvas; pass a theme `backdrop` instead. `viewLayer: "below"` needs `transparent: true`. Exports take `backgroundTexture` for `document.board.background.image` in place of `backgroundImage`.
- 3886056: Boards read incrementally. `board.get({ since })` returns the Board's metadata with `changes`, every write after that version oldest first (`[]` when nothing changed), or the whole Board when they are unavailable; `board.sync(cached)` brings a cached `{ version, document }` up to date in that one request, and `readBoardDocument(result, base)` applies any read to a document. Replicas with a cached copy now start, catch up and resync this way. `cohub boards get --since <version>` does the same.
- 79d82e3: Media previews follow one pipeline across hosts. `imageVariantUrl`, `videoFrameUrl` and `mediaPreviewCandidates` now resize Cloudflare-hosted (R2) media as well as OSS, `probeMediaInfo` reads R2 image sizes, and `variantSource` traces either back to its source. `videoFrameUrl(url, size, { fit, natural })` sizes frames like image variants, exactly when the video's size is known; `MediaPreviewSource` takes a recorded `width` and `height` for that. `loadMediaInfo` and `cachedMediaInfo` share probed facts per context.
  
  Boards load video and task covers as sized CDN frames instead of decoding the video, so they share the image pool, sharpen with zoom and shrink when idle; videos elsewhere still decode in the page. `loadVideoPreviews: false` now only skips that decoding. `boardMediaNaturalSize(item)` reads a media item's recorded size. CLI exports use the same frames.
  
  Video frames on OSS hosts, which cannot fit a frame into a box, size themselves from what is known: `BoardAssetRef.natural` lets hosts pass a video's pixel size, Boards learn each video's aspect from its first frame, and a frame that cannot sharpen without the size probes it instead of staying soft. On hosts with media metadata, the first frame waits briefly for one HEAD to be sized exactly. `videoFrameUrl` takes an `aspect`, and `fitsVideoFrames(url)` tells hosts that fit frames themselves. `loadMediaSize(url, type)` probes a size once per context.
  
  `probeVideoFrameSize` reads a JPEG frame header and stops once it has it, and no longer reports Cloudflare's scaled default frames as the video's size, which Board size settling could persist.

### Patch Changes

- 4d8b996: Public file uploads can store an image or video's size and duration (`MediaFacts`) with the object (`PublicFileUploadEntryInput.media`), so a HEAD answers them on `public.cohub.live` and `works.cohub.live`; `cohub public upload` records them from local files. Chat images record their width and height in `_meta`, so the lightbox reserves their frame. `static.neta.art` and `pages-r2.neta.art` are resized like other Cohub media hosts.
  
  Space files served from the CDN carry their recorded `media` in file responses and object metadata (served by `sessions.cohub.live`), read from the file's header bytes when it is cached to the CDN; `mediaFacts` validates such facts.

## 12.6.0

### Minor Changes

- 4fd2d85: Signed-out viewers can follow public Boards live. `createCohubClient({ websocket: { anonymous: true } })` connects without an access token as an anonymous viewer: Board subscriptions receive changes and playback as they happen, without who made them, while awareness, Space and user rooms stay closed. The `auth` event reports `anonymous`. A Board that stops being public is refused within a minute, and its replica reads it again to report why.
  
  Hosts: pass `websocket: { anonymous: true }` for signed-out visitors and drop Board polling.
- 4fd2d85: Board events travel in the Board's own realtime room. `board.changed` and `board.playback.changed` reach only clients subscribed to that Board instead of every connection in its Space, so a busy Board no longer streams its deltas to people who are not looking at it. Board subscriptions hold the Board room alone, and `space.on` no longer offers `"board.changed"` or `"board.playback.changed"`.
  
  Breaking for Space listeners: Board events no longer arrive in the Space room. Hosts: listen for Board changes through `space.board(id).subscribe`.
- 4fd2d85: Board asset managers invalidate pictures per item: `invalidateItemAssets(ids)` re-reads `itemAsset` for those items only, and `invalidatePath` versions the keys of one file instead of recomputing every item's key. `stage.invalidate({ items })` also repaints the far plates holding those items, so a far card's color follows its new picture.
  
  Hosts: when your data changes for some items, call `invalidateItemAssets(ids)` and `stage.invalidate({ items: ids })` instead of invalidating every card.
- ea62adf: Board replicas read a Board once when they open. When realtime starts or resumes, a replica checks the version with a read that skips items and animations, `remote.get({ only: [] })`, and reads the whole Board only when it moved. A Board room the server refuses makes the replica read again, so a Board that became private or was deleted reports the error instead of going quiet. Rooms whose authorization could not be checked stay retained and are subscribed again with the reconnect backoff, rather than dropped.
  
  Hosts: custom `BoardRemote`s may pass `get`'s `only` through to read less; ignoring it still works.
- 4fd2d85: Space file reads share requests. `space.files.read` calls made in the same task become one batched read per 32 files, and concurrent reads of a file share one request; a lone read keeps its plain request. Reads share a request only when they carry the same access token, so a server client that resolves each caller's token never reads with another caller's; a shared read that gets 401 is read again alone, refreshing that caller's session. `space.files.resolveUrl` resolves through the same reads and, in browsers with realtime, remembers URLs per signed-in user in memory and IndexedDB: a reload shows Board pictures without resolving them again, remembered URLs are confirmed in the background, and `space.fs.changed` events drop them. `resolveUrl` takes `fresh` to skip remembered URLs, and `space.files.onUrlChange` reports files whose URL changed.
  
  `space.boards.assetSource()` returns a Board asset source over these URLs, and `createBoardAssetManager` takes the source's `subscribe` to reload pictures whose file changed, so hosts no longer forward file changes to `invalidatePath`. `clearFileUrlCache()` forgets remembered URLs.
  
  Single file reads wait up to 5 seconds for CDN delivery, as batched reads do, then answer `preparing`; `resolveUrl` keeps polling until its own deadline.
  
  Hosts: build Board asset sources with `space.boards.assetSource()`, pass the source to `createBoardAssetManager`, and call `clearFileUrlCache()` on sign-out. Pictures follow file changes while the Space is subscribed (`space.subscribe`); otherwise remembered URLs are confirmed again after a minute.

## 12.5.0

### Minor Changes

- 9b65fbe: Add custom domains for published Apps.
  
  - SDK: `apps.listDomains()`, `addDomain()`, `checkDomain()`, `removeDomain()`, the `AppDomainRecord` types, and `app.domain.updated` / `app.domain.removed` space events.
  - CLI: `cohub apps domains ls|add|check|rm`. A binding costs a one-time $5 when it goes live; `add` asks for confirmation unless `--yes` is passed.

## 12.4.0

### Minor Changes

- 1597942: `itemAsset` pictures can be Space files. `BoardAssetRef` takes `src`, a Space path resolved through `resolveFileUrl` like an image item's or a URL the page can load, in place of `url`; Space files get the same screen-sized CDN variants, cache entries and `invalidatePath` refreshes as built-in cards. Cropped pictures (`fit: "cover"`) key as `cover:` followed by the plain key, and `boardAssetRefKey` returns null for an empty `src`.
  
  Hosts: rename `url` to `src` in `itemAsset` results and pass Space paths as they are.
- 1597942: Board replicas read the server while their local cache loads instead of after it, so a slow or stalled IndexedDB no longer delays the first document. The cached document still shows first whenever it arrives before the server answers.
  
  Hosts: no action.
- 1597942: `mountBoardStage` takes `handlesHit(item, action)`: card keys it rejects show no cursor and their presses go to the editor, so a play key the host does not open no longer looks clickable. `viewLayer: "below"` puts DOM views under the canvas, so selection, arrows and strokes draw over them; pair it with a theme that sets `imageBackground`.
  
  Hosts: no action.
- 1597942: A touch on the selected item drags it instead of starting an arrow from a connection port whose touch reach covers it when zoomed out; ports outside the item still draw arrows. `createBoardEditor` takes `touchRotation: false` to move and resize selections by touch and pen without a rotation handle.
  
  Hosts: no action.

### Patch Changes

- 1597942: The Neta Pixel, Neta Pixel Dark and Neta Studio Board themes take Neta Studio's design tokens: lighter Pixel borders and hovers, Studio's darker Pixel Dark greys, and Studio's cream ladder and translucent surfaces in Neta Studio.
  
  Hosts: no action.

## 12.3.0

### Minor Changes

- dcd541b: Boards adapt to the device on their own. Input reaches the screen one frame sooner: every stage update now syncs and renders in the same animation frame. New cards, far plates and text refreshes are paced by measured frame time instead of fixed counts, so fast devices settle in a few frames while slow ones keep their frame rate. Multisampling turns off at 3× density.
  
  `mountBoardStage` and `createBoardAssetManager` now default `lod`, `prefetch`, `concurrency` and `lruBudget` to `defaultBoardDeviceBudget()`: phones and devices reporting little memory get the compact budget, devices reporting plenty of memory and cores a larger cooling pool and more parallel loads, and a resting camera warms pictures just beyond the view unless Save-Data is on or the connection is slow. Pass `prefetch: 0`, or the previous `lod`, `lruBudget` and `concurrency`, to keep the old behavior. `boardDeviceBudget` and `readBoardDeviceSignals` expose the tiers, asset managers gain an optional `prefetch`, and stage `stats()` adds `loading`, `prefetching`, `waiting`, `settling`, `frame` and `interval`.
  
  Hosts: no action.
- e95cd08: Zoomed far out, Board pictures keep their color: images, video stills, task previews, file covers and model stills draw in their average color instead of a neutral plate once they have loaded. The color is read while the browser is idle and kept after the texture is released. Asset managers add `getTone` and the `readTone` option, `subscribe` listeners receive the change kind (`"texture"` or `"tone"`), and render contexts offer `assetTone`.
  
  Hosts: no action. Custom renderers can fill far plates with `farPictureTone(item, context)`.
- e95cd08: `board/render` exports `drawFarPlate`, `drawFarBars` and `farPictureTone` for custom renderers' `renderFar`, and `board/stage` exports `runBoardStageBench`, the wheel-driven benchmark the Cohub app uses, reporting frame and settle times per phase. The SDK README gains a guide to hosting a Board.
  
  Hosts: no action.
- e95cd08: Boards load pictures for your own item types through the same pipeline as built-in cards. Give `createBoardAssetManager` an `itemAsset` that maps an item to `{ url, media?, fit? }`; those pictures get screen-sized CDN variants, loads ordered by where the view is heading, prefetch, compact copies when panned away, device budgets, one shared cache and exports. `fit: "cover"` sizes the short edge for pictures cropped to fill their box. Call `invalidateItemAssets()` when the data `itemAsset` reads changes, and use `boardAssetRefKey` to look a picture up by URL.
  
  Hosts: replace asset manager wrappers with `itemAsset`. `BoardAssetManager` is meant to be built by `createBoardAssetManager` and gains members as the SDK grows.
- 4110d6e: Extension items take a `preview` (`title`, `excerpt`, `cover`, `src`). Clients and exports without the type's renderer draw it as a file card, and item titles, including the selection sent to agents, use it. `boards schema extension` describes it.
  
  Hosts: write `preview` on your own item types and keep it current.
- 4110d6e: Board replicas keep their cache and unsent writes in IndexedDB with `createIndexedDbBoardReplicaStorage({ userKey, spaceId, boardId })`, so a reload shows the last document at once and never loses an edit; `clearBoardReplicaStorage({ userKey })` forgets them on sign-out. Replicas read the Board again when realtime reconnects and resend pending writes when the network returns, and writes applied while storage loads are no longer dropped. `BoardRemote.subscribe` handlers gain `resync`, and `space.boards.open(target)` opens a Board by id or `.board` path.
  
  Hosts: pass the IndexedDB storage to `createBoardReplica` and drop refresh polling.
- 4110d6e: Board items can open on a tap. Define a type with `activation: "tap"` and handle the stage's `onActivate`: a quick press opens the item without selecting it, a drag moves it without selecting it (or pans with the hand tool or read-only), and hovering shows a pointer instead of connection ports. `onLongPress` reports a still touch or pen; `editor.pickUp()` there picks the item up and drags it. The stage drops the click a touch screen sends after an opening tap. Renderers declare keys drawn on a card with `hitAt`; the stage shows their cursor, passes `context.hoveredHit` and routes presses to `onHit`. Media play keys use the same path (`BOARD_PLAY_MEDIA`). `editor.commitPatch` takes `{ record: false }` to keep a write out of undo, and the root entry exports `buildViewportContentBlock` with the viewport context types.
  
  Hosts: replace pointer interception for opening cards, long presses and card keys with these options.
- e95cd08: `layoutTextLines` takes `{ maxLines, whiteSpace }`: it clamps text like `line-clamp`, ending the last line in an ellipsis, collapses white space with `whiteSpace: "normal"`, and reports `truncated`. Ellipses no longer split emoji or other grapheme clusters. `ellipsizeWrappedLines` is removed; use `maxLines`.
  
  Hosts: wrap canvas card text with `layoutTextLines` instead of a separate line breaker.
- e95cd08: Editing a frame title or an arrow label now opens the editor exactly over the canvas text, in the same font, size and position. `boardTextEditLayout` from `board/render` returns that placement for text, shape, frame and arrow items, and `boardEditableText` from `board` returns the text an editor edits.
  
  Hosts: place in-place text editors with `boardTextEditLayout` instead of computing their geometry.
- 4110d6e: Board themes set frame titles with `style.frameLabelSize`; the title's position, the editor's hit box and the in-place editor follow it. The Neta themes draw 16px titles and a 1.5px selection that hugs the item, and Neta Studio selects in blue.
  
  Hosts: custom `BoardRenderStyle` objects need `frameLabelSize`; build them with `resolveBoardRenderStyle`.

### Patch Changes

- b01e55d: The board stage redraws in the same frame its canvas resizes, so opening a soft keyboard or resizing the window no longer flashes a stretched frame.
- e95cd08: Images on `oss.talesofai.com`, `works.cohub.live`, `works.cohub.run` and `public.cohub.run` now load as resized variants on Boards and are downscaled before reaching a model, like other Cohub media hosts.
  
  Hosts: no action.

## 12.2.0

### Minor Changes

- 276874d: Boards keep cards visible as long as they are legible. Detail now depends on each card's size on screen rather than how many cards are in view: pictures stay real down to a few pixels, text fades to line bars, and the rest draw as plates painted only where they change. Panning a board full of images stays smooth: loads start where the view is heading, pictures fade in over several frames, small pictures hold small textures, and pictures panned away stay warm as compact copies instead of downloading again. `mountBoardStage` accepts `lod` (`DEFAULT_BOARD_LOD`, `COMPACT_BOARD_LOD`), stages report `stats()`, asset managers add `focus`, `stats` and `shrinkTexture`, and `planLruTrim` plans which cooling textures shrink or leave.
- d8256d6: Board views and CLI writes now use one media-sizing rule. Exports match the Cohub app's colors, card styles, fonts and previews, including video covers from Cohub-hosted media. Texture selection follows a decoded-memory budget instead of a 64-image cap. Emoji render in color, and Node exports use the variable Geist fonts.
  
  Breaking for direct export callers: `selectBoardExportAssets` now takes `{ scale, maxBytes? }`; `boardImageKeySource` is replaced by `boardAssetKeySource`, and `boardAssetKey` / `boardTextureEdge` move from `board/stage` to `board`. The SDK adds `boardRenderTheme`, `BOARD_THEME_IDS`, `settleBoardMediaSizes` and media probe helpers.
- 58a8e66: Board text wraps where the browser wraps it. Chinese, Japanese and Korean text no longer breaks early after a dash or overflows its selection box, punctuation such as `，` and `。` never starts a line, and long URLs break instead of running past their box. The canvas, the in-place editor and `cohub boards export` lay text out once, with the same lines, so editing no longer shifts text or shows it twice, and typing animations reveal text without reflowing. Shape labels align to their padding when left- or right-aligned.
  
  SDK: `setBoardTextLayouter` replaces `setBoardTextMeasurer`, taking a whole text and returning its lines. `board/render` adds `layoutTextLines`, `boardTextStyle` and `onBoardTextFontsChange`; `board` adds `layoutShapeLabel`; the editor adds `relayoutText()`. `syncTextWrapWidth` is removed.

## 12.1.1

### Patch Changes

- 37e7d36: Fix `cohub boards export` drawing images, video posters, and task previews at their native pixel size, tiled or clipped, instead of fitted to their box. The Node renderer now provides the `DOMMatrix` that texture fills need.
- ec1426c: `files.list()` without page options now restarts the listing when the server answers 409 `directory_changed` (up to three times, backing off 100 / 250 / 500 ms), so a directory written to while it is being listed no longer fails the read. Single-page listings (`{ pagination: true, cursor }`) still surface the error, since the caller owns the cursor.
  
  `files.list()` 不传分页参数时，遇到服务端 409 `directory_changed` 会重新列目录（最多 3 次，退避 100 / 250 / 500 ms），列目录期间有写入不再导致读取失败。单页调用（`{ pagination: true, cursor }`）仍把错误交给持有 cursor 的调用方处理。

## 12.1.0

### Minor Changes

- e4e8b58: Render Board text pixel-exact at any zoom and display scaling. Text rasterises at the exact screen density once the camera rests and steps by powers of two while it moves; refreshes run over several frames, starting nearest the viewport center. The canvas backing store follows the device-pixel content box, and the pixel budget now fits 4K screens.
  
  Breaking changes for custom renderers and direct scene users:
  
  - `BoardRenderContext` requires `textResolution`, the text raster density in texels per world unit.
  - `syncTextResolution(text, state, zoom)` becomes `syncTextResolution(text, resolution)`; `textResolutionForZoom` is removed.
  - `createBoardScene` renames `onFarLayerFrame` to `requestFrame`.
  
  Custom renderers that draw text should apply the context density on update and in the `resolution` hook:
  
  ```ts
  resolution: (container, _item, context) => {
    const label = labels.get(container);
    if (label) syncTextResolution(label, context.textResolution);
  },
  ```

## 12.0.0

### Major Changes

- bdc38af: Stop rendering Board playback once its position settles. A shared playback that finished on `end: "hold"` or waits at a pause marker keeps its `playing` status but no longer drives frames, so opening a Board that was played once stays idle. Replace `playbackTimeAt` with `playbackClockAt`, which returns `{ time, advancing }`.
- fa7e272: Render Board DOM views in world coordinates under one camera transform. Replace `BoardItemViewContext.zoom` and `--board-zoom` layout scaling with ordinary world-size CSS; declare `contentSize` and consume `context.detailed` for screen-size LOD. Focused views and active pointer streams are retained.
  
  Stop producing script bitmaps for far-covered items, size interactive bitmaps to quantized screen demand, and separate execution-only wakeups from visual invalidation. `BoardScriptHost.frame` no longer accepts the previously ignored resolution argument. `update()` is no longer called when the zoom bucket or DPR changes. Custom renderers that update text resolution or zoom-dependent detail in `update()` must implement `resolution` instead. Keep uncovered real nodes only during the first progressive far pass, counting retained nodes against the live budget.
- 02d0414: Load Board resources only for live cards. `BoardRenderContext.acquireTexture` now receives the item and starts its load, so far-covered cards no longer resolve or download media; custom renderers that acquire textures must pass the item. `BoardAssetManager.subscribe` listeners receive the affected resource key, and the stage refreshes only the cards holding it instead of every live card.
  
  Resolve file URLs outside texture slots and retry failed loads with `resolveFileUrl(path, { fresh: true })`. Raise the default texture concurrency to 6 and the cooling pool to 128 textures or 192 MB; `COMPACT_LRU_BUDGET` keeps the previous footprint for constrained devices. Add `onLiveChange` to stage options. A Board replica now shares unchanged items, settings and animations across reads, and confirming the cached version neither replaces the document nor rewrites the cache.
- e0a660e: Load Board image textures at their displayed size. `BoardAssetManager.requestItem(item, edge)` takes the edge from the new `boardTextureEdge(item, scale)` and loads the smallest CDN variant covering it, keeping the original for hosts that cannot resize; the stage sharpens live textures once zooming in or resizing settles, and swaps them without dropping the shown image. Space files on `sessions.cohub.live` now resize through OSS like other media hosts. `withTextures` accepts an `edge` option, task preview keys use the original cover URL, and `getNaturalSize` reports the original size, probing it once when only a variant is loaded. Raise the cooling pool to 512 textures (256 compact) within the same byte budget. Built-in renderers compare texture identity instead of dimensions, so custom renderers should do the same to pick up sharper textures.

### Minor Changes

- 3cdf904: Map Board pointer input through ancestor CSS `transform`, `rotate`, `scale` and `zoom`, and let `toBoardPointerEvent` take a host element. `clientToLocal` and `elementClientToLocal` from `@neta-art/cohub/board` convert client coordinates into an element's padding-box layout pixels.
- 6623e23: Draw image and video cards as textured fills cut to the card outline instead of masked sprites. Media cards no longer render through stencil masks, so a Board full of images batches its draws and pans and zooms with far less GPU work. Add `fillCardPicture` for renderers that paint media into a card outline.
- d6bc322: Give Board items one reading scale. Schema defaults now match the sizes the web creates, media and task cards take a 480 long edge from every entry, and refits keep the long edge instead of the width. `boardTaskCardSize` exposes the task card sizing. `boards schema` lists the scale, and the slide examples use 960×540 pages.
- 1df0409: Add Cursor (`cursor-agent`) as a local harness: Cohub Turns hand over history and resume natively, and terminal and IDE Cursor chats sync read-only. Deploy API, Gateway and Agent before the CLI.

### Patch Changes

- 1063e2f: Upgrade Generation SDK to 0.1.40. Seedance declarations now use the upstream resolution values: Seedance 2.0 exposes 480p, 720p, 1080p and 4k; Seedance 2.0 Fast exposes 480p and 720p; Seedance 2.5 exposes 480p, 720p and 1080p. The unsupported 2K resolution and the 3:2 and 2:3 aspect ratios are removed.

## 11.5.1

### Patch Changes

- 451b5d3: Improve Board sharpness on high-DPI displays with up to 3× rendering and a bounded canvas pixel budget. Refresh density and text textures when the display changes without moving the camera, and fix multi-label cards only refreshing their first text texture.

## 11.5.0

### Minor Changes

- 6347fa9: Local Runtime harnesses are self-contained adapters driven by one protocol registry (`LOCAL_HARNESSES` / `LOCAL_HARNESS_SPECS`), and `cohub runtime up` adds Claude Code (`--harness claude`) and WorkBuddy (`--harness workbuddy`, via the `codebuddy` CLI). Both run Cohub Turns over stream-json, carry Cohub history in their native transcripts, resume natively and restore from archives; full access maps to `acceptEdits`, read-only to `plan` with only Read/Glob/Grep and no MCP servers, and permission requests are never granted. Without `--harness`, an installed harness that cannot start is skipped with a warning. Deploy API, Gateway and Agent before updating the CLI. Bilingual summary: 本地 Runtime 的 Harness 改为由协议注册表驱动的独立适配器，并新增 Claude Code（`--harness claude`）与 WorkBuddy（`--harness workbuddy`，使用 `codebuddy` CLI）。二者通过 stream-json 执行 Cohub Turn，云端历史写入原生会话文件，可原生续接并从归档恢复；完整权限映射为 `acceptEdits`，只读映射为仅开放 Read/Glob/Grep 且不加载 MCP 的 `plan`，权限请求不会被批准。未指定 `--harness` 时，无法启动的已安装 Harness 会告警并跳过。请先部署 API、Gateway 与 Agent，再更新 CLI。

## 11.4.0

### Minor Changes

- e5699d0: Support cursor pagination through existing file-list methods. Automatically collect directory pages for legacy SDK and CLI calls, while retaining compatibility with older APIs and local sandboxes.
- 3d2540d: Add Space wallet APIs and CLI commands for balance, recharge checkout, payment confirmation, and ledger activity.

### Patch Changes

- 7a7aada: Expose typed cloud sandbox startup reports through `space(id).sandbox.get()` and add `cohub spaces setup [id]` to inspect startup status, script results, and log paths. Cloud sandboxes run user, mod, and Space `.agents/setup.sh` scripts after workspace bootstrap; local Spaces never run them automatically.

## 11.3.4

### Patch Changes

- eb8d955: Expose `createBoardPointerGestures` from `board/stage` for draggable DOM item views. It tracks active pointers on the document, keeps a mouse drag going after pointer capture is lost, and cancels on window blur or page hide. Stage gestures now use it, so drags started on the board also survive capture loss; touch and pen still end on capture loss.

## 11.3.3

### Patch Changes

- 7a88ef2: `generations.create` accepts `3d` content blocks, so a generation can take a 3D model as input. `publicAssets.uploadGenerationInput` accepts GLB, glTF, OBJ, FBX and STL models whose `filename` ends with the format's extension; the uploaded file keeps that extension.
- cbd3820: Upgrade Generation SDK to 0.1.39. Generation declarations can use the `newapi.audioGenerations` adapter for song generation from a style prompt, lyrics and an optional ABC score.

## 11.3.2

### Patch Changes

- f18264d: Board file cards for 3D models (`.glb`, `.gltf`, `.stl`, `.obj`) draw a model still and open in place. `createBoardAssetManager` accepts `modelPreviews` to render the stills, and `boardModelFormat`/`isBoardModelItem` identify model cards.
- b30fd14: Preserve chapter focus tracks when combining Board animations, with frame focus as the chapter-start fallback. Describe camera value types, units and composition through `boards schema camera`, including field queries.
- aa51893: Upgrade Generation SDK to 0.1.38. Generation types include `3d` content blocks, the `3d` model category, model `operations` selected by the `operation` parameter, `array` parameters, and `multipleOf` on number parameters. `cohub generate` probes only image, video, and audio outputs for media details.
- 0fdff05: Raise the single-file upload limit from 1 GiB to 2 GiB. Upload rejections now carry a structured `code` — `file_too_large`, `upload_batch_too_large`, `upload_too_many_files`, or `upload_rate_limited` with `retryAfterSeconds` — exported from the SDK as `UPLOAD_ERROR_*` constants, alongside `batchUploadEntries` for splitting large uploads under the batch caps.
- 7be7af4: Name files with one shared MIME table, now including 3D models (`.glb`, `.gltf`, `.stl`, `.obj`, `.3mf`, `.usdz`). The SDK exports `mimeTypeForPath` and `isTextMime`; `cohub public upload` serves every known type with its proper content type.

## 11.3.1

### Patch Changes

- 66ed27c: Initialize script worker fonts consistently with native Board text, expose inspection bounds and inherited opacity with explicit coverage, and support targeted schema field lookup. Clarify safe Board authoring and animation verification workflows.
- 9551b8b: Release intermediate native Canvas surfaces eagerly during Board exports, avoid redundant image copies, and release script drawing surfaces after each frame. Board CLI exports now preflight video dimensions, enforce a configurable decoded-image memory budget, and expose render-stage memory diagnostics through `NODE_DEBUG=cohub:board-export`.

## 11.3.0

### Minor Changes

- dcb3bbc: `cohub boards schema` now explains every Board field: descriptions come from the protocol schema, so item, track, animation and settings fields say what they mean. `cohub boards schema script` prints the script attachment and the module API, exported from the SDK as `BOARD_SCRIPT_API`. `cohub boards -h` lists every Board command.
- bebc55d: Add live hosted Room connections with bidirectional NDJSON CLI commands, member synchronization, and retained-event replay. Add participant-scoped RTC authorization and a pluggable PeerConnection factory. The CLI supports isolated, opt-in RTC media/data workers with PCM/I420 or Opus/VP8 file or pipe inputs and bounded binary or segmented-file outputs. RTC runs in an on-demand Go/Pion helper (`cohub-rtc`) that the CLI downloads and verifies; FFmpeg is needed only for format conversion.

## 11.2.0

### Minor Changes

- c13c4af: Give Board rendering a style layer and move selection chrome to the stage.
  
  Themes now shape cards through `BoardRenderStyle` (silhouette, radius, shadow,
  selection, media framing, progress, icons, motion and chrome font) alongside the
  existing color palette, and every built-in renderer draws its surface through the
  shared helpers in `render/surface.ts`. Cards no longer draw selection or hover
  themselves: the stage overlay owns that chrome, so pointer and selection changes
  redraw one layer instead of every affected card. Card chrome such as tags uses
  `renderers/*.zoom`, a new optional hook for zoom-dependent sizing.
  
  Breaking for custom card renderers: `BoardRenderContext` gained `style`,
  `themeKey` and `liftedIds`, and `drawOverlay` moved off the scene onto
  `drawBoardOverlay` in `board/stage`. Renderers that draw their own
  selection outline should set `observesSelection` to keep being updated when the
  selection or hover changes.
- ad8e425: Add decision model calls. `space.decision()` answers `noul` (yes/no), `choice`, and `score` questions about text, a JSON object, or images with calibrated probabilities, through `POST /api/spaces/:id/decisions`. Images can be https or data URLs. The CLI adds `cohub decision` and `cohub spaces decision`, which read questions from inline JSON or a file and upload local `--image` files as WebP first.
  
  新增决策模型调用。`space.decision()` 通过 `POST /api/spaces/:id/decisions`，针对文本、JSON 对象或图片回答 `noul`（肯定或否定）、`choice`（单选）和 `score`（打分）问题，并给出校准过的概率。图片可以是 https URL 或 data URL。CLI 新增 `cohub decision` 和 `cohub spaces decision`，问题可以写成内联 JSON 或放在文件里，本地 `--image` 图片会先转成 WebP 并上传。
- 2aa1722: Use the account's Home Space as the source of personal configuration. User Rules now return `source: "home-space"`. Saves in Home publish user rules, skills, prompts, and model configuration through the existing pipeline; the web app reads the personal theme from Home's `.cohub/theme.css`.
  
  Existing config Spaces remain ordinary Spaces. Move the desired configuration files into Home before creating a Save there. No automatic migration or fallback is provided.

### Patch Changes

- b2d943d: Upgrade Generation SDK to 0.1.35. Generation model declarations accept the `decision` category with `systemOneExamples` and `decisionsExamples`.

## 11.1.0

### Minor Changes

- 8d37cc6: Board task items are kept current by the server: write only `props.taskRunId`, and every Board in the Space that shows the run receives its final snapshot when it finishes. Task cards draw a live generating state with elapsed time, prompt and failure reasons, and fit their result's aspect ratio. Add `createTaskResultItems`, media `origin`, and `boards` on task details. `editor.applyTaskSnapshots` is removed; the server is the only writer of task snapshots.
- cbbb519: Allow the SDK and CLI to override service endpoints through environment variables while retaining production and development defaults. Add the CLI `--base-url` flag and the SDK `webBaseUrl` option. Isolate CLI login sessions, Home Space caches, and Runtime directory bindings by API base URL.

### Patch Changes

- 56abacd: Make Board dot and grid patterns visible: dots are centered in their tile and drawn in muted ink, grid lines use the theme hairline.
- be2784e: Reuse Board script textures safely across frames, cache script composition order, and avoid redundant accessibility DOM updates.

## 11.0.0

### Major Changes

- 0a6b12a: Replace the standalone Sketch item with a shared script attachment for Board items and a `custom` content container. Add isolated module instances, native scene effects, Canvas drawing, local input and explicit document commits. Browser and CLI exports share the script runtime and ESM module loading contract.
  
  Existing Sketch documents must move `props.src`, `props.params` and `props.seed` into `script`, change `type` to `custom`, and leave `props` empty. Stored documents are not rewritten automatically.

### Minor Changes

- ab854d7: **App room peer channels and device access**: `room.rtc()` adds a WebRTC connection to a realtime room — named data channels (`reliable` or `latest` delivery) and media tracks, relayed between viewers and never through Cohub's servers, for traffic that room events cannot carry. `rtc.publish()` sends several tracks in one negotiation, optionally as simulcast; `replace()` switches devices without renegotiating, and a track whose source ends stops on its own. `rtc.select()` chooses whose media to receive, reusing receivers so switching is cheap, and `setQuality()` picks a simulcast quality. `channel.onPeer()` reports when this client starts or stops receiving a peer's channel; use room events for initial state synchronization. Failures are `AppRtcError` with a `code`. `client.app.devices.request()` asks the viewer for the camera or microphone an App declares with `<meta name="cohub:devices">`, so one App's grant is never reused by another in the shared frame origin; a declared `screen` is ready at once.
- 0819b10: **App rooms beyond the App**: a room keeps the latest 1,000 published events (up to 512 KB), so a reconnect replays what it missed and `room.history()` shows a late joiner what came before. `room.invite()` lets someone outside the App join — a person in a terminal, or an Agent — and members now carry their `kind` (`user`, `agent`, `cli`) and an Agent's `model`. The new `cohub rooms` commands (`create`, `join`, `get`, `events`, `publish`, `presence`, `invite`, `leave`) and `client.rooms` hold a seat without a connection; `cohub rooms events --wait` returns when someone else publishes, so an Agent can wait in the background and wake to the room.
- 0fc09da: Add `success`, `warning`, `error`, `info` and `status-running` App appearance tokens so Apps can render state colors that follow the host theme.
- bd63932: Make Board animation previews and exports consistent: preserve CSS alpha, sample trails when seeking, follow animation cameras, and stream export frames with cancellation and bounded memory. Add plain frame containers, shared text/layout inspection, and helpers for chapter composition and equal-distance path sampling. Expose inspection, sequence compilation and path sampling in the CLI, with clearer animation schema semantics.
- 9da65cc: Support stable public HTTP(S) URLs in Board image, video, audio and file sources while retaining relative Space paths. Add shared media resolution and creation helpers, batch item insertion, extensionless image loading, and safe remote audio downloads for CLI export. Published Boards distinguish captured files from live external media references.

### Patch Changes

- 9ef1fbd: Avoid redundant App window state messages while preserving state re-announcement when the host reloads.
- 152521b: Render image `crop` on Boards, and draw frame borders in their authored color with `dash` and `trim`, matching shapes. A frame with an empty label shows no title.
- 9146d58: Keep local Board script effects out of copied, cut and duplicated items, including nested transforms and arrow bindings. Publish Board script entry modules and their transitive ESM dependencies using the same import policy as the browser and CLI runtimes.

## 10.0.0

### Major Changes

- 4002d97: Board is split into layers, so other apps can embed and extend it. `@neta-art/cohub/board` is the model and now defines item types: `defineBoardItem` declares a type (namespaced extension types like `acme.order` with a props schema, or a built-in) and `createBoardRegistry` collects them for one editor, stage or export. New subpaths carry what used to live only in the Cohub web app: `board/editor` is a framework-free editor engine (`createBoardEditor`, state read through getters and `subscribe(channel, listener)`, so it plugs into `useSyncExternalStore`, Svelte or signals); `board/replica` keeps a local copy in step with the server (`createBoardReplica({ remote: space.board(id), storage })`); `board/stage` draws an editor with PixiJS and routes input to it (`mountBoardStage`), with DOM item views for content the canvas cannot host. Breaking: `board/headless` is now `board/export/node` (`createBoardHeadlessRenderer` → `createNodeBoardRenderer`, `createBoardHeadlessSketchHost` → `createNodeBoardSketchHost`, `BoardHeadless*` types → `BoardNode*`, `boardHeadlessMimeType` → `boardImageMimeType`); the player (`createBoardPlayer`, `nextLocalPlayback`, `playbackTimeAt`) is imported from `board/player` only; the global `registerShapeDefinition`, `registerBoardCardRenderer` and `shapeBounds`/`shapeHitTest`/`shapeCapabilities` are replaced by a registry (`registry.capabilities(item)` and friends) and `createBoardCardRendererResolver(renderers)`; `BoardClient` is constructed from `{ http, websocket, spaceId, boardId }` (use `space.board(id)` as before). Stored documents are unchanged.
  
  Board 拆分为分层结构，方便其他应用嵌入和扩展。`@neta-art/cohub/board` 是模型层，现在负责定义 item 类型：`defineBoardItem` 声明一种类型（带 props schema 的命名空间扩展类型如 `acme.order`，或内置类型），`createBoardRegistry` 为一个编辑器、舞台或导出汇总这些类型。原本只存在于 Cohub web 应用中的能力移到新的子路径：`board/editor` 是与框架无关的编辑器引擎（`createBoardEditor`，通过 getter 和 `subscribe(channel, listener)` 读取状态，可直接接入 `useSyncExternalStore`、Svelte 或 signals）；`board/replica` 维护与服务端同步的本地副本（`createBoardReplica({ remote: space.board(id), storage })`）；`board/stage` 用 PixiJS 绘制编辑器并把输入交给它（`mountBoardStage`），画布无法承载的内容可用 DOM item view 呈现。破坏性变更：`board/headless` 改为 `board/export/node`（`createBoardHeadlessRenderer` → `createNodeBoardRenderer`，`createBoardHeadlessSketchHost` → `createNodeBoardSketchHost`，`BoardHeadless*` 类型 → `BoardNode*`，`boardHeadlessMimeType` → `boardImageMimeType`）；播放器（`createBoardPlayer`、`nextLocalPlayback`、`playbackTimeAt`）只从 `board/player` 导入；全局的 `registerShapeDefinition`、`registerBoardCardRenderer` 以及 `shapeBounds`/`shapeHitTest`/`shapeCapabilities` 由注册表（`registry.capabilities(item)` 等）和 `createBoardCardRendererResolver(renderers)` 取代；`BoardClient` 改为用 `{ http, websocket, spaceId, boardId }` 构造（照常使用 `space.board(id)` 即可）。已存储的文档不受影响。

### Patch Changes

- 3a91a3c: Preserve Pi/Codex reasoning capabilities in local Runtime model catalogs so the web picker can offer supported thinking levels, and mark each Harness's default model and thinking level. Forward explicit selections to the native Harness, including Codex's `none` value for Cohub `off`.
- 697519c: `session.created` for a forked Chat now carries its lineage as `payload.fork` (`RealtimeSessionFork`), so lists can nest the new Chat under its parent as it appears. Export `SessionCreatedEvent` and `RealtimeSessionFork`.

## 9.0.1

### Patch Changes

- 3f9f043: Fix `boards/:boardId/apply` returning 500: the bounds-only batch update interpolated a raw `Date` into a drizzle `sql` template, where raw `execute` does not serialize by column type. Convert it to an ISO string cast to `timestamptz` to match the column.
- a4c7c0e: Personal session lists receive lightweight projections of the existing `session.turn.updated` events for authorized creators and participants, without subscribing to assistant streams. Session snapshots continue to use `session.updated`. Lists use Turn sequence and terminal-state guards rather than introducing new timestamps, revisions, or database indexes.

## 9.0.0

### Major Changes

- 6f2310b: Board v3 replaces the v2 node, connection, composition and clip APIs with one document containing `board`, `items` and `animations`. The SDK's Board exports now expose the v3 model, layout and patch types instead of the old document, connection and mutation helpers. Migrate Board writes to `apply()` with JSON Merge Patch (`null` deletes; unmentioned fields stay), and author animations as property tracks with keyframes. The CLI replaces the old Board domain commands with `cohub boards get`, `apply`, `history`, `schema` and `preset`, plus timeline playback commands; existing Board scripts must be updated. The server migration archives each Board's complete v2 state in a migration transaction before converting it and dropping the old tables. That data migration does not preserve compatibility with v2 SDK calls or CLI scripts.
  
  Board v3 将 v2 的 node、connection、composition 和 clip API 替换为包含 `board`、`items` 和 `animations` 的统一文档。SDK 的 Board 导出改为 v3 的 model、layout 和 patch 类型，不再提供旧的 document、connection 和 mutation 辅助接口。Board 写入请迁移到 `apply()`，使用 JSON Merge Patch（`null` 删除字段，未提及的字段保持不变）；动画改为使用带关键帧的属性轨道。CLI 用 `cohub boards get`、`apply`、`history`、`schema`、`preset` 和时间线播放命令替换旧的 Board 领域命令，既有 Board 脚本需要同步升级。服务端迁移会先将每个 Board 的完整 v2 状态归档到迁移事务，再转换数据并删除旧表；数据迁移不意味着兼容 v2 SDK 调用或 CLI 脚本。
- 163b9b1: Search merges sessions and turns into chats. `GlobalSearchType` is now `chat | space | label`: a `chat` result is one session, titled like the chat lists, with `titleHighlights`, its best-matching user message as `hit` (`turnId`, `sequence`, `excerpt`, `highlights`), and `matchCount` for the title plus every matching message. `turnId`, `sequence`, and `sessionTitle` are gone from results, and `search.query()` drops `groupTurns`. Chats are searched in Spaces the viewer owns or belongs to plus chats they created or joined elsewhere; pass `spaceId` to search every chat they may view in one Space. Queries shorter than three characters match chat titles unless scoped to a Space. `cohub search --types` accepts `chat,space,label`, and chat rows show the matching message.
  
  搜索把 session 和回合合并为对话。`GlobalSearchType` 改为 `chat | space | label`：一条 `chat` 结果对应一个 session，标题与对话列表一致，附带 `titleHighlights`、命中度最高的用户消息 `hit`（`turnId`、`sequence`、`excerpt`、`highlights`），以及包含标题在内的匹配数 `matchCount`。结果中移除了 `turnId`、`sequence` 和 `sessionTitle`，`search.query()` 不再支持 `groupTurns`。对话默认在用户拥有或所属的 Space 中搜索，并包含用户在其他 Space 创建或参与的对话；传入 `spaceId` 可搜索该 Space 中用户有权查看的全部对话。少于三个字符的查询只匹配对话标题，指定 Space 时除外。`cohub search --types` 接受 `chat,space,label`，对话行显示命中的消息。
- f75e5e7: Remove `PaletteOverviewResponse.recentSessions`, the `PaletteOverviewSession` type, and the `sessionLimit` option of `search.overview()`. The overview only carries recent Spaces now; use `user.listSessions()` for the viewer's recent Sessions.
  
  移除 `PaletteOverviewResponse.recentSessions`、`PaletteOverviewSession` 类型和 `search.overview()` 的 `sessionLimit` 参数。概览现在只返回最近的 Space；获取用户最近的 Session 请改用 `user.listSessions()`。
- 9d2bc61: `spaces.list()` now returns a paginated page. `GET /api/spaces` with query parameters returns `{ items, pageInfo }`, and `spaces.list()` accepts `{ limit, cursor, filter, query, name, recentSpaces }` with `filter` one of `recent`, `all`, `mine`, `pinned`, or `archived`; it always sends `filter`, defaulting to `recent`. The previous `list(fetch)` call shape still works, but the resolved value is now `SpaceListPage`, so callers that expected `SpaceRecord[]` must read `page.items`. Listing a very large account no longer ships every Space in one response. For clients built before pagination, a bare `GET /api/spaces` with no query parameters still returns an array, now capped at the 100 most recently active Spaces, archived ones included, latest activity first, and marked with a `Deprecation` header; it will be removed in a later release.
  
  `spaces.list()` 现在返回分页结果。带查询参数的 `GET /api/spaces` 返回 `{ items, pageInfo }`；`spaces.list()` 接受 `{ limit, cursor, filter, query, name, recentSpaces }`，`filter` 可取 `recent`、`all`、`mine`、`pinned`、`archived`，并且总会带上 `filter`，默认 `recent`。旧的 `list(fetch)` 调用形式仍可用，但返回值变为 `SpaceListPage`，原先期望 `SpaceRecord[]` 的调用方需要读取 `page.items`。Space 数量很大的账号不再在一次响应里返回全部数据。为兼容分页之前的客户端，不带任何查询参数的 `GET /api/spaces` 仍返回数组：最多包含最近活跃的 100 个 Space（含已归档），按最近活动排序，并带有 `Deprecation` 响应头，后续版本会移除。

### Minor Changes

- 4b0686b: `completion()` and `streamCompletion()` messages accept plain-string `content` and the OpenAI Chat (`image_url`) and Responses (`input_image`) image parts alongside Cohub content blocks. Image URLs reach the model as-is.
  
  `completion()` 和 `streamCompletion()` 的消息支持字符串形式的 `content`，以及 OpenAI Chat（`image_url`）和 Responses（`input_image`）图片格式，与 Cohub 内容块并列使用。图片 URL 会原样交给模型。
- 65b9d84: The host bridge adds the `runtime` capability: a native host that serves device folders as local Runtimes, one per Space like `cohub runtime up`, answers `runtime.list`, `runtime.browse({ path })`, `runtime.start({ spaceId, root })` (with a `refused` code from `DEVICE_RUNTIME_REFUSALS`) and `runtime.stop({ spaceId })`, and pushes `runtime.changed` with every `DeviceRuntimeInstance` (`stopped`, `connecting`, `ready` or `error`, with an error code from `DEVICE_RUNTIME_ERRORS`). `HOST_BRIDGE_INTERACTIVE_TIMEOUT_MS` covers calls that wait for the user in system settings. Runtime capabilities may now declare no local Harness; such a Runtime only bridges its workspace and its Turns run on the Cohub Harness.
  
  宿主桥新增 `runtime` 能力：原生宿主像 `cohub runtime up` 一样把设备上的文件夹作为本地 Runtime 提供给 Space（每个 Space 一个文件夹），响应 `runtime.list`、`runtime.browse({ path })`、`runtime.start({ spaceId, root })`（拒绝时返回 `DEVICE_RUNTIME_REFUSALS` 中的 `refused` 码）和 `runtime.stop({ spaceId })`，并以 `runtime.changed` 推送全部 `DeviceRuntimeInstance`（`stopped`、`connecting`、`ready` 或 `error`，错误码见 `DEVICE_RUNTIME_ERRORS`）。需要等待用户在系统设置中操作的调用可使用 `HOST_BRIDGE_INTERACTIVE_TIMEOUT_MS`。Runtime 能力现在可以不声明本地 Harness，这类 Runtime 只桥接工作区，其 Turn 由 Cohub Harness 执行。
- c033f85: Displays report who watches them: `DisplayInfo.viewers` lists each viewer's `userId` and whether they `control` the screen, live on the Runtime status and on an open `DisplayConnection`. Watching, stills and element trees now take `sandbox.view`; steering a screen, scripted input and virtual screens take `command.execute`, so builders and their agents can use them. `space.displays.connect(id, { control: false })` opens a watch-only view. A person's live input comes first: scripted input in flight is cancelled and new input waits two seconds, failing with `display_preempted`. `space.displays.tree(id, { actionable: true })` returns only the elements that take an action. The CLI adds `cohub spaces displays tree --actionable`, a Watching column in `ls`, and prints the display's web link after `start`.
  
  Displays 会报告谁在查看：`DisplayInfo.viewers` 列出每位查看者的 `userId` 以及是否可以 `control` 这块屏幕，Runtime 状态和已打开的 `DisplayConnection` 都会实时更新。查看画面、截图和读取控件树改为需要 `sandbox.view`；操作屏幕、脚本输入和虚拟屏改为需要 `command.execute`，Builder 和他们的 Agent 也能使用。`space.displays.connect(id, { control: false })` 打开只读画面。人的实时操作优先：正在执行的脚本输入会被取消，之后两秒内的新输入以 `display_preempted` 失败。`space.displays.tree(id, { actionable: true })` 只返回可操作的控件。CLI 新增 `cohub spaces displays tree --actionable`，`ls` 增加「Watching」一列，`start` 后会输出这块屏幕的 Web 链接。
- 48dcf2f: Displays: screens a Space's machine shares — a phone from the Android app, or a computer from `cohub runtime up --display` (macOS, Linux X11, or a virtual `xvfb` screen). `space.displays` lists them (`list()`), takes stills (`capture(id, { format, quality, maxSize })`), sends input (`input(id, events)`) and opens live WebRTC views: `space.displays.connect(id, { control })` resolves a `DisplayConnection` whose `stream` plays in a `<video>`, with `sendInput()`, `requestKeyframe()`, `pause()` / `resume()` (stop the video while nobody watches and restart it on a key frame, keeping the connection), `stats()` (direct or relay and its protocol, round trip, fps, bitrate, jitter buffer and decode time per frame, packets lost, freezes), `state` and `close()`. Input coordinates are normalized to the display; `compileDisplayActions(actions, width, height)` turns tap (with `count` and `button`), long press, swipe, scroll, type, key (including shortcuts such as `Control+a`), system and wait actions in pixels of an image into one scheduled batch. A display reports whether it is a `desktop` (mouse and keyboard), which `system` buttons it has, which permissions it still `needs`, and whether it has an element `tree`: `space.displays.tree(id)` reads its interface as elements, and `element` input events (or a `ref` on tap, long press, type and scroll actions) act on them. `startVirtual()` / `stopVirtual()` run a sandbox's virtual screen where `list()` reports one. `RuntimeStatus.displays` reports what the Runtime shares. The host bridge adds the `display` capability (`display.status`, `display.share`, `display.stop`, `display.openControlSettings`, `display.changed`). The CLI adds `cohub spaces displays ls | capture | tap | long-press | swipe | scroll | type | key | press | act`, `tree`, `start` and `stop`, refs on `tap`, `long-press`, `type --into` and `scroll --in`, `--screenshot` after any action, coordinates in the latest screenshot's pixels, `runtime up --display [screen]`, and `runtime status` lists shared displays.
  
  新增 Displays：Space 所在机器共享的屏幕——Android 应用共享的手机屏幕，或 `cohub runtime up --display` 共享的电脑屏幕（macOS、Linux X11，或 `xvfb` 虚拟屏）。`space.displays` 可列出屏幕（`list()`）、截图（`capture(id, { format, quality, maxSize })`）、发送输入（`input(id, events)`），并通过 WebRTC 打开实时画面：`space.displays.connect(id, { control })` 返回 `DisplayConnection`，其 `stream` 可直接在 `<video>` 中播放，并提供 `sendInput()`、`requestKeyframe()`、`pause()` / `resume()`（无人观看时停止画面、保留连接，恢复时从关键帧重新开始）、`stats()`（直连或中继及其协议、往返时延、帧率、码率、每帧抖动缓冲与解码耗时、丢包、卡顿）、`state` 和 `close()`。输入坐标按屏幕归一化；`compileDisplayActions(actions, width, height)` 把以图片像素表示的点按（支持 `count` 与 `button`）、长按、滑动、滚动、输入、按键（包括 `Control+a` 这样的快捷键）、系统键和等待动作编译为一个按时间线执行的输入批次。屏幕会说明自己是否为 `desktop`（鼠标与键盘输入）、有哪些 `system` 系统按键、还 `needs` 哪些权限，以及是否支持控件 `tree`：`space.displays.tree(id)` 以控件形式读取界面，`element` 输入事件（或在点按、长按、输入、滚动动作上带 `ref`）直接操作控件。`startVirtual()` / `stopVirtual()` 在 `list()` 报告可用时启停沙箱的虚拟屏幕。`RuntimeStatus.displays` 报告 Runtime 共享的屏幕。宿主桥新增 `display` 能力（`display.status`、`display.share`、`display.stop`、`display.openControlSettings`、`display.changed`）。CLI 新增 `cohub spaces displays ls | capture | tap | long-press | swipe | scroll | type | key | press | act` 、`tree`、`start`、`stop`，`tap`、`long-press`、`type --into`、`scroll --in` 支持控件引用，任意操作可加 `--screenshot`，坐标默认按最近一次截图的像素，以及 `runtime up --display [screen]`；`runtime status` 会列出共享的屏幕。
- b6aceb7: The host bridge adds the `appearance` capability: `appearance.set({ backgroundColor })` reports the `#rrggbb` color a surface paints at its edges, so a native host can match its window and system bars to it and pick legible status bar icons. `hostColorSchema` validates the color.
  
  宿主桥新增 `appearance` 能力：`appearance.set({ backgroundColor })` 上报界面边缘使用的 `#rrggbb` 颜色，原生宿主据此统一窗口与系统栏的颜色，并选择清晰可辨的状态栏图标颜色。颜色格式由 `hostColorSchema` 校验。
- 127af6c: The host bridge adds five capabilities for native shells: `launch` (`app.ready` reports the first screen so the host can lift its launch screen), `haptics` (`haptics.perform({ kind })` with a kind from `HOST_HAPTICS`), `files` (`files.save` saves an https `url` the host downloads itself, or base64 `data` up to `HOST_FILE_DATA_MAX_LENGTH`), `navigation.back` (`navigation.interceptBack({ enabled })` routes system back to the page as `navigation.back` events) and `shortcuts` (`shortcuts.push({ id, label, path })` offers a launcher shortcut). The handshake now drops capabilities it does not recognize instead of rejecting the host, so a newer host never pushes an older surface off the bridge.
  
  宿主桥为原生壳新增五项能力：`launch`（`app.ready` 上报首屏已绘制，宿主据此收起启动画面）、`haptics`（`haptics.perform({ kind })`，类型见 `HOST_HAPTICS`）、`files`（`files.save` 保存文件：宿主自行下载的 https `url`，或不超过 `HOST_FILE_DATA_MAX_LENGTH` 的 base64 `data`）、`navigation.back`（`navigation.interceptBack({ enabled })` 将系统返回以 `navigation.back` 事件交给页面处理）和 `shortcuts`（`shortcuts.push({ id, label, path })` 提供桌面快捷方式）。握手时遇到无法识别的能力会将其忽略，而不再拒绝整个宿主，因此较新的宿主不会让较旧的页面失去宿主桥。
- e0b8a9b: Account-wide realtime is enough to keep Chat and Space lists current. `session.created` and `session.updated` now also reach the user room of every creator and participant who still belongs to the Space, and their session records carry `participantUserUuids`. `spaces.list()` items include `personalActivityAt`, the viewer's own latest activity that the list sorts by first. `client.connectionState` reports the current realtime transport state, so callers can tell when a reconnect may have missed events.
  
  账号级实时事件现在足以让 Chat 和 Space 列表保持最新。`session.created` 和 `session.updated` 也会发送到仍在该 Space 内的创建者与参与者的用户房间，session 记录附带 `participantUserUuids`。`spaces.list()` 的条目新增 `personalActivityAt`，即查看者自己的最近活动时间，列表首先按它排序。新增 `client.connectionState` 返回当前实时连接状态，调用方可据此判断重连期间是否可能漏掉事件。
- 4d342ee: `SessionRecord` adds `lastTurnIssue`: when a Session's latest settled Turn failed or was interrupted and no Turn is active, it carries `turnId`, `sequence`, `status` (`failed | interrupted`), `reason` (e.g. `abort`) and `errorMessage` (up to 240 characters); otherwise it is `null`. Session lists, Session reads and `session.updated` snapshots include it.
  
  `SessionRecord` 新增 `lastTurnIssue`：Session 最近一次结束的回合失败或被中断、且当前没有进行中的回合时，包含 `turnId`、`sequence`、`status`（`failed | interrupted`）、`reason`（如 `abort`）和 `errorMessage`（最多 240 个字符），否则为 `null`。Session 列表、Session 详情和 `session.updated` 快照都会带上该字段。
- 7f73921: Add `cohub spaces files cp`, an scp-style copy with `cp` semantics (`-r`, `-n`, `-p`): `<space>:<path>` names a Space by id, `username/slug`, or own slug; bare paths are the current Space when `-s` or `COHUB_SPACE_ID` declares one and local files otherwise. Copies between Spaces run server-side without passing content through the CLI; local files are uploaded or downloaded. `spaces files upload` now uploads in parallel and splits large uploads into batches. `cohub spaces files cat` now streams raw bytes, so `cat <path> > file` saves binary files intact. The SDK adds `files.copy()`, `files.getCopy()`, `files.waitForCopy()`, `files.open()`, `parseSpaceRef()` and the upload limit constants.
  
  新增 `cohub spaces files cp`，用法和 `scp` 一致、语义和 `cp` 一致（支持 `-r`、`-n`、`-p`）：`<space>:<path>` 可以用 ID、`username/slug` 或自己 Space 的 slug 指向某个 Space；用 `-s` 或 `COHUB_SPACE_ID` 声明了当前 Space 时，不带前缀的路径指当前 Space，否则指本地文件。Space 之间的拷贝在服务端完成，文件内容不经过 CLI；本地文件走上传或下载。`spaces files upload` 改为并发上传，并会把大批量上传自动分批。`cohub spaces files cat` 改为直接输出原始字节，`cat <path> > file` 可以完整保存二进制文件。SDK 新增 `files.copy()`、`files.getCopy()`、`files.waitForCopy()`、`files.open()`、`parseSpaceRef()` 和上传限额常量。
- 9013550: Space listings are now fast however many Spaces or turns an account has. `recent` is a bounded shortlist (up to 50, no further pages) ranked by the viewer's own latest moment in each Space: the newest message in a session they created or joined, a device visit, or creating or joining the Space. Every other filter pages through all of the viewer's Spaces, newest membership first, so pages never shift while you scroll. Listings include only Spaces the viewer is a member of, and each item carries the new `joinedAt`. `search.overview()` accepts `recentSpaces` with visit times; `recentSpaceIds` is deprecated.
  
  Space 列表现在无论账号有多少 Space 或对话都很快。`recent` 改为有上限的短列表（最多 50 个，不再翻页），按用户自己在每个 Space 里最近一次的动作排序：自己创建或参与的 session 的最新消息、本设备的访问，或创建、加入这个 Space。其余筛选按加入时间从新到旧翻页列出用户的全部 Space，滚动时顺序不会变化。列表只包含用户是成员的 Space，每一项新增 `joinedAt` 字段。`search.overview()` 支持带访问时间的 `recentSpaces`，`recentSpaceIds` 已弃用。
- b2af94e: Space commands no longer fall back to Home when no target is given. Only commands that start new work — `prompt`, `completion`, `generate`, `apps`, and `public` — still use Home; everything else, such as `spaces files`, `run`, `checkpoints`, `mods`, and `members`, needs `-s`, `COHUB_SPACE_ID`, or a directory bound with `cohub runtime up`, and otherwise exits with an error. `-s` and `COHUB_SPACE_ID` now accept a Space ID, a slug you own such as `home`, or `username/slug`, so `cohub -s home spaces files ls` targets Home explicitly. The Home fallback now always resolves the account's own Home: the earlier lookup could pick another user's Home you are a member of, or your most recent Space, and the old `default-space.json` cache is discarded. The SDK adds `spaces.ensureHome()` (`POST /api/me/spaces/home`), which returns the account's own Home and creates it on first use, and exports `HOME_SPACE_SLUG`. `spaces.getDefault()` stays as the landing default and only returns Spaces you own: your Home, else your most recent Space, else a newly created Home. `parseSpaceRef()` reads 32-character short IDs as IDs and returns every ID in canonical hyphenated form.
  
  没有指定目标时，Space 命令不再回退到 Home。只有 `prompt`、`completion`、`generate`、`apps`、`public` 这类开启新工作的命令仍会使用 Home；其余命令（比如 `spaces files`、`run`、`checkpoints`、`mods`、`members`）需要 `-s`、`COHUB_SPACE_ID`，或用 `cohub runtime up` 绑定过的目录，否则直接报错。`-s` 和 `COHUB_SPACE_ID` 现在可以填 Space ID、自己 Space 的 slug（比如 `home`），或 `username/slug`，所以 `cohub -s home spaces files ls` 就能明确指向 Home。回退时现在一定解析到账号自己的 Home：之前的查询可能选中你作为成员加入的别人的 Home，或者你最近使用的 Space；旧的 `default-space.json` 缓存会被丢弃。SDK 新增 `spaces.ensureHome()`（对应 `POST /api/me/spaces/home`），返回账号自己的 Home，第一次调用时会自动创建；同时导出 `HOME_SPACE_SLUG`。`spaces.getDefault()` 继续作为进入应用时的默认落点，现在只返回你自己的 Space：优先是 Home，其次是你最近使用的 Space，都没有时新建 Home。`parseSpaceRef()` 会把 32 位短 ID 识别为 ID，并统一返回带连字符的标准格式。
- d94a259: Add `spaces.getOwnedBySlug(slug)` to resolve a Space owned by the current account by its slug, backed by `GET /api/me/spaces/by-slug/:slug`. It returns the `SpaceRecord` and rejects with a 404 `HttpError` when no owned Space has that slug.
  
  新增 `spaces.getOwnedBySlug(slug)`，按 slug 查询当前账号名下的 Space，对应接口为 `GET /api/me/spaces/by-slug/:slug`。查到时返回 `SpaceRecord`，查不到时抛出 404 `HttpError`。
- 0460ef2: Turns record which Turn prompted them, and callers record whom they prompted. A Turn created by a prompt from another Turn — including across Spaces, and including scheduled prompts, background task notifications, and hooks — keeps its immediate caller in `meta.origin`; read it with `readSessionTurnOrigin(meta)` (`SessionTurnOrigin`: `kind`, `spaceId`, `sessionId`, `turnId`, optional `toolCallId` and `depth`). A caller Turn lists the Turns it prompted in `meta.messagesSent`, read with `readSentTurns(meta)`; each `SentTurnRef` carries the child's `spaceId`, `sessionId`, `turnId`, and the `toolCallId` that sent it, and the caller's watchers receive a `session.turn.updated` as each child is created. `cohub references query turn:<id> --kinds turn_trigger` follows these edges in either direction, and `cohub spaces sessions turns get` prints the Turn's origin and the Turns it sent.
  
  Turn 现在会记录是哪个 Turn 触发了自己，发起方也会记录自己触发了谁。由其他 Turn 发起的 Turn（包括跨 Space 的调用，以及定时任务、后台任务通知和 hook）会在 `meta.origin` 中保存直接发起方，可用 `readSessionTurnOrigin(meta)` 读取（`SessionTurnOrigin`：`kind`、`spaceId`、`sessionId`、`turnId`，以及可选的 `toolCallId` 和 `depth`）。发起方 Turn 在 `meta.messagesSent` 中列出它触发的 Turn，可用 `readSentTurns(meta)` 读取；每条 `SentTurnRef` 带有被触发方的 `spaceId`、`sessionId`、`turnId`，以及发出它的 `toolCallId`。每创建一个被触发的 Turn，正在查看发起方的客户端都会收到 `session.turn.updated`。`cohub references query turn:<id> --kinds turn_trigger` 可双向查询这些关系，`cohub spaces sessions turns get` 会输出 Turn 的发起方和它触发的 Turn。
- 3ef6c78: Usage responses carry `totals`, one figure for LLM and generation together: `totalTokens`, `requestCount`, `successCount`, `errorCount`, and `costTotal`. `space.usage.get()`, `space.activity.get()`, and `user.getActivity()` all return it; `summary` stays LLM only. Space activity zeroes `totals.costTotal` for viewers who cannot see cost. `cohub me activity`, `cohub spaces usage`, and `cohub spaces activity` now report these totals, so requests and cost include generation calls, and a Space whose only spend is generation still shows its cost.
  
  用量响应新增 `totals`，把 LLM 与生成调用合并为一组数据：`totalTokens`、`requestCount`、`successCount`、`errorCount` 和 `costTotal`。`space.usage.get()`、`space.activity.get()` 和 `user.getActivity()` 都会返回它；`summary` 仍只统计 LLM。对无权查看费用的成员，Space activity 中的 `totals.costTotal` 为 0。`cohub me activity`、`cohub spaces usage` 和 `cohub spaces activity` 改为输出这组合计，请求数与费用都包含生成调用，只有生成费用的 Space 也能正常显示费用。
- 806f4d3: `user.listSessions()` accepts `includeForks`. `GET /api/me/sessions?includeForks=1` returns `forks` for the page sessions, so cross-space chat lists can render the same fork tree as a Space sidebar. Parents the viewer cannot see are redacted to `null`. The shared fork edge type is exported as `SessionListFork`.
  
  `user.listSessions()` 新增 `includeForks` 参数。`GET /api/me/sessions?includeForks=1` 会返回当前页会话的 `forks`，跨 Space 的会话列表因此可以渲染与 Space 侧栏一致的 fork 树。查看者无权访问的父会话会被置为 `null`。共享的 fork 边类型导出为 `SessionListFork`。

### Patch Changes

- b2af94e: App consent dialogs load the viewer's Spaces again. The host bridge still expected `GET /api/spaces` to return an array after the list became paginated, so every Space-bound authorize showed "Couldn't load your Spaces". It now preloads the first 100 Spaces for the picker and looks up each Space the request names — the requested, invoked, shell, or last-picked Space — with `GET /api/spaces/:id`, which now reports the viewer's `relation` (`owner`, `member`, or `public`); only Spaces the viewer owns or belongs to qualify, so access no longer depends on how many Spaces the viewer has, and archived Spaces are recognized. `setSelectedSpace()` also accepts a Space option, so a host can let the viewer pick a Space found by searching beyond the preloaded page. When the viewer has no Space, the Home it creates records the App as its source.
  
  App 授权弹窗重新可以加载用户的 Space 列表。Space 列表改为分页后，宿主桥接层仍按数组解析 `GET /api/spaces`，导致所有需要选择 Space 的授权都显示 "Couldn't load your Spaces"。现在桥接层只预加载前 100 个 Space 供选择器使用；请求里指名的 Space（App 指定的、当前调用所在的、宿主界面当前的、上次选择的）逐个通过 `GET /api/spaces/:id` 确认。该接口现在会返回当前用户与 Space 的关系 `relation`（`owner`、`member` 或 `public`），只有用户拥有或加入的 Space 才算可用，能否访问不再取决于用户有多少 Space，已归档的 Space 也能正确识别。`setSelectedSpace()` 现在也接受 Space 选项对象，宿主可以让用户选择在预加载范围之外搜索到的 Space。用户没有任何 Space 时，为其新建的 Home 会记录是由哪个 App 触发的。
- 80c10e4: Board strokes render where they were drawn. The draw renderer placed a stroke's points at its frame corner instead of its position, shifting every new stroke up and left by its radius and clipping its first cap in exports. Bends no longer show hairline seams: neighbouring segments meet on a shared mitre. Strokes are now opaque, so caps and folds no longer show as darker patches. `style.trim` now reveals strokes, as the `draw` preset intends. New `createStrokeRibbonBuilder()` re-tessellates only the newest samples of a growing stroke instead of all of it, and `trimDrawPoints()` cuts a stroke to a share of its length.
  
  Board 笔迹现在显示在实际绘制的位置。此前 draw 渲染器把笔迹的点以 frame 左上角而不是 `position` 为原点放置，新画的笔迹都会向左上偏移一个笔触半径，导出时起笔端帽还会被裁掉。转弯处不再出现细缝：相邻线段在共享的斜接点相接。笔迹改为不透明，端帽和折叠处不再显出深色斑块。`style.trim` 现在会按 `draw` 预设的设计逐步显出笔迹。新增 `createStrokeRibbonBuilder()`：正在延长的笔迹只重新三角化最新的采样点，无需整条重建；新增 `trimDrawPoints()`：按长度比例截取笔迹。
- ef084ae: Remove `SpaceRecord.storageRepoName`. The API never returned it; it named the retired Gitea mirror repository.
  
  移除 `SpaceRecord.storageRepoName`。API 从未返回该字段，它对应的是已下线的 Gitea 镜像仓库。
- 7b1e3c9: `files.read()` revalidates inline file responses by ETag in server runtimes such as Node and Bun, so repeated reads of an unchanged file receive an empty `304` instead of the full body. Browsers keep relying on their native HTTP cache.
  
  `files.read()` 在 Node、Bun 等服务端运行时会按 ETag 重新校验内联文件响应，文件未变化时重复读取只收到空的 `304`，不再传输完整内容。浏览器继续使用自身的 HTTP 缓存。
- 996ade9: Generation streams no longer stall on out-of-order realtime events. A round committed after the next one has started, or a finalize from an earlier Turn, only joins history instead of ending the Turn streaming now. When a patch no longer applies, the subscription buffers live events and reseeds from the stream snapshot once per message, reporting `out_of_sync` only if that resync cannot recover.
  
  生成流不再因为实时事件乱序而卡住。上一轮的提交晚于下一轮、或较早 Turn 的 finalize 晚到时，只会归入历史，不再结束当前正在输出的 Turn。补丁无法应用时，订阅会缓存实时事件并按消息从流快照重新同步一次，只有重新同步也无法恢复才上报 `out_of_sync`。
- f76accd: `session.updated` now carries the complete current Session record. Each Session update, including the one sent after a Turn settles, includes `activeTurn` and `activeTurnSequence` alongside the activity fields, title and `stats`, and reaches the Space and the Session's audience. Lists therefore no longer keep a finished Turn shown as active or a stale latest message, and need no refetch to catch up. A Turn the Agent picks up is also announced as running, not left queued.
  
  `session.updated` 现在携带完整的当前会话记录。每次会话更新（包括回合结束后发出的那一条）都会在活动字段、标题和 `stats` 之外附带 `activeTurn` 与 `activeTurnSequence`，并推送到 Space 和该会话的相关用户。列表因此不会再把已结束的回合显示为进行中，也不会停留在过期的最新消息上，无需重新拉取。Agent 开始执行的回合也会及时更新为运行中，不再停留在排队中。

## 8.24.0

### Minor Changes

- 329b5df: `cohub desktop open` fails fast when the desktop that started the chat is gone. The target tab now accepts a command before running it; one nobody accepts within 10 seconds (closed, asleep, or offline) settles as `no_active_client` instead of waiting out the timeout, and a tab that wakes up later never opens it. A plain open waits up to 30 seconds by default, an App `--call` still waits up to 10 minutes. SDK: `desktop.accept()`, `defaultDesktopCommandTimeoutMs()`, `DESKTOP_COMMAND_ACCEPT_TIMEOUT_MS`, and `DESKTOP_COMMAND_OPEN_TIMEOUT_MS`; `desktop.run()` and `desktop.wait()` pick the default from the command.
  
  发起 Chat 的桌面不在时，`cohub desktop open` 会很快失败。目标标签页先接收命令再执行；10 秒内没有标签页接收（已关闭、睡眠或离线）就结算为 `no_active_client`，不再等满超时，之后才醒来的标签页也不会再打开它。普通打开默认最多等 30 秒，App 的 `--call` 仍最多等 10 分钟。SDK 新增 `desktop.accept()`、`defaultDesktopCommandTimeoutMs()`、`DESKTOP_COMMAND_ACCEPT_TIMEOUT_MS` 和 `DESKTOP_COMMAND_OPEN_TIMEOUT_MS`；`desktop.run()` 和 `desktop.wait()` 按命令选择默认等待时长。

### Patch Changes

- 780e81a: A lighter, faster CLI. The Board renderer and PixiJS are bundled into `boards export` and load only when exporting, and sharp loads only for image uploads, so the install shrinks from about 156 MB to 70 MB and every command starts about 0.2 s faster. Self-update now checks the registry first and reinstalls only for a newer release, instead of reinstalling every 6 hours, which briefly removed the `cohub` bin while other commands ran; the last check is recorded in `~/.cache/cohub-cli/self-update.json`. `boards export` now renders with Geist like the web app: the font files ship with the CLI (about 100 KB) instead of being looked up in a package it never installed, and symbols Geist lacks, such as subscripts and superscripts, fall back to a host sans instead of drawing as boxes.
  
  CLI 更轻更快。Board 渲染器和 PixiJS 打包进 `boards export`，只在导出时加载；sharp 只在上传图片时加载。安装体积从约 156 MB 降到 70 MB，每条命令启动快约 0.2 秒。自更新先查询 registry，只有新版本才重装，不再每 6 小时无条件重装（重装期间 `cohub` 命令会短暂消失，影响同时运行的命令）；最近一次检查记录在 `~/.cache/cohub-cli/self-update.json`。`boards export` 现在和网页一样用 Geist 渲染：字体文件随 CLI 一起发布（约 100 KB），不再去一个从未安装的包里查找；Geist 没有的符号（如上下标）会回退到系统无衬线字体，不再显示成方框。
- 73211f9: `toGenerationTaskView()` outputs are media only. Text blocks, such as a revised prompt next to an image or a text-only refusal, stay in the raw result instead of listing as outputs; `GenerationOutputType` drops `"text"` and `GenerationTaskOutput` drops `text`.

## 8.23.0

### Minor Changes

- d23129c: Apps can now match the host, own their window, and open files. The context carries `locale`, `appearance` (color scheme, theme, and resolved design tokens), `window.visible`, and the opened `invocation.file`; `client.app.appearance.sync()` applies them as `--cohub-*` variables. `client.app.window.setState()` reports the tab title, save status, and unsaved work, and `onBeforeClose()` flushes before the host closes, reloads, or leaves a dirty App. `client.app.onDrop()` receives Cohub files, Tasks, and Apps dragged onto the App, and unhandled Ctrl / Cmd chords reach host shortcuts. Apps declare the file types they open with `<meta name="cohub:file-handlers">`; installing registers them in `.cohub/apps.json` unless another App already opens them. Each file opens in its own window, and `client.app.onLaunch()` receives it when it opens, opens again, or moves.
  
  App 现在可以跟随 host 外观、管理自己的窗口并打开文件。context 新增 `locale`、`appearance`（配色方案、主题和解析后的设计 token）、`window.visible` 以及打开的 `invocation.file`；`client.app.appearance.sync()` 会把它们写成 `--cohub-*` 变量。`client.app.window.setState()` 上报标签标题、保存状态和未保存的工作，`onBeforeClose()` 会在 host 关闭、重新加载或离开未保存的 App 之前写完数据。`client.app.onDrop()` 接收拖到 App 上的 Cohub 文件、Task 和 App，App 没有处理的 Ctrl / Cmd 组合键会交给 host 快捷键。App 通过 `<meta name="cohub:file-handlers">` 声明能打开的文件类型；安装时会在 `.cohub/apps.json` 中注册这些类型，除非已有其他 App 打开它们。每个文件在单独的窗口中打开，`client.app.onLaunch()` 会在文件打开、再次打开或移动时收到它。
- 574bfe8: Lighter media delivery for generation results.
  
  - SDK: `mediaPreviewCandidates()`, `imageVariantUrl()`, and `videoFrameUrl()` derive CDN image variants and video stills for OSS-backed hosts, in priority order with the original as fallback. `probeMediaInfo()` reads dimensions, duration, frame count, and first/last frames from OSS meta headers, then `image/info`. `publicAssets.uploadGenerationInput()` uploads a local generation input to an unlisted public URL.
  - CLI: `cohub generate` uploads local `--image`/`--video`/`--audio` files instead of inlining base64 (inline stays the fallback), and prints each output's size, duration, and last frame; `--json` adds them as `outputMedia`.
  - Task list views (`tasks.list`, `tasks.getMany`) no longer carry inline generation inputs; such blocks are marked `deferredBase64` and the full run stays available from `tasks.get`.
- d23129c: Apps the Shell Space published or installed are now authorized without a dialog, including on a first visit and for `file.edit`. The Shell sends Host consent (`consent: "host"`), so the API can create the grant instead of only renewing one, while a grant the viewer revoked still asks again. Other Apps keep the renew-only path, so opening an unknown App never hands it the Space. Hosts report installation through the new `isInstalledIn` option of `createAppBridgeCore`. The API caps Host consent at the read-only Shell scopes plus `file.edit`.
  
  当前 Space 发布或安装的 App 现在可以免弹窗授权，首次访问和 `file.edit` 也不例外。Shell 以 Host 同意（`consent: "host"`）发起请求，API 可以新建授权而不只是续期；访客撤销过的授权仍会重新询问。其他 App 仍然只能续期已有授权，打开一个陌生 App 不会让它拿到这个 Space。Host 通过 `createAppBridgeCore` 新增的 `isInstalledIn` 选项告知安装状态。API 将 Host 同意的范围限定为只读 Shell 权限加 `file.edit`。
- 414397b: Add generation task views and session file listings.
  
  - SDK: `toGenerationTaskView()` projects a generation Task Run into display-ready outputs (prompt, model, cover-folded media), with `generationOutputSource()` for inline payloads. `space(id).session(id).files()` lists Space files a session's Agent wrote or edited.
  - CLI: `cohub spaces sessions files <sessionId>` lists Space files a session's Agent wrote or edited.

### Patch Changes

- d23129c: Surface methods, composer chips, and the runtime handshake an App announces during startup no longer get lost. The host clears what a document announced when its frame loads, which can come after the App's scripts ran, so it now asks the App to announce again; the SDK repeats its runtime `ready`, surface methods, composer chip, reported window state, and drop types. This also covers pages an App navigates to inside its frame.
  
  App 启动时宣告的 surface 方法、composer chip 和运行时握手不会再丢失。host 会在 frame 加载完成时清掉页面宣告过的状态，而这可能晚于 App 脚本的执行，所以 host 现在会请 App 再宣告一次；SDK 会重新发送运行时 `ready`、surface 方法、composer chip、已上报的窗口状态和可接受的拖放类型。App 在 frame 内跳转到其他页面时同样生效。
- 574bfe8: Fold cover-role images into the media they depict. `toGenerationTaskView()` and Board task snapshots now share one pairing rule: an image sharing the provider id (music art), else a `first_frame` / `cover` / `poster` / `thumbnail` image in order (a video's first frame). `last_frame` images stay separate results.

## 8.22.0

### Minor Changes

- 58ec12e: Make large Boards with thousands of relations cheap to render. The connection layer now caches its tessellated geometry per layer and only redraws relations touching nodes being manipulated, culls relations to a new `cullRect` input (exports pass their region), clips dashes to it, and draws dashes, arrowheads and labels too small to read as plain strokes or not at all. Past a fixed dash budget a frame draws all dashed relations solid, including exports. The document is never changed. Visible differences: dashes use butt caps, and relations are stroked in style groups rather than strict document order. New exports: `createConnectionGeometryCache` (memoised relation geometry), `connectionHitRadius`, and `stableCullRect` (a viewport cull rect that stays constant across small pans).
  
  让包含数千条连线的大型 Board 也能流畅渲染。连线图层现在按图层缓存细分后的几何，只重绘与正在操作的节点相连的连线；新增 `cullRect` 输入用于按区域裁剪连线（导出时传入导出区域），虚线也按该区域裁剪；缩放到看不清时，虚线、箭头和标签会降级为实线或不绘制。单帧虚线段数超过固定预算时，所有虚线统一改画实线，导出同样适用。绝不修改文档数据。可见变化：虚线端点改为平头，连线按样式分组描边、不再严格按文档顺序叠放。新增导出：`createConnectionGeometryCache`（连线几何缓存）、`connectionHitRadius`，以及 `stableCullRect`（在小幅平移时保持不变的视口裁剪区域）。
- c276360: Local Runtime native sessions, rebuilt around the harnesses' own files and control interfaces. Pi and Codex session files are now the only durable record: the Runtime watches them (the bound folder and its subdirectories, unless one is bound to a Space of its own), sends new Turns over its WebSocket, and after a restart asks the server which Turns it already has instead of keeping local delivery receipts. Codex's internal threads and spawned sub-agents are skipped. Pi is driven through a self-contained extension (`cohub runtime attach --harness pi`, or on `runtime up`), so the web streams, stops and continues terminal Pi sessions; Codex 0.156+ uses its shared app-server on consent, so web and terminal drive the same live thread, falling back to a private app-server with read-only terminal sync. Codex hooks and the Pi capture extension are removed. `runtime import` keeps its options but now runs inside the Runtime: newest first, four at a time (`--concurrency` up to 8), Ctrl-C pauses and running it again resumes. Persistence is event-driven and separate from the live preview: a transcript is parsed only when a Turn begins or ends, previews send only changed messages, stops are pushed to the Runtime instead of polled, and a connected Pi's tools see the current Turn in `COHUB_TURN_ID`. The SDK exports the new `ingest` / `known` / `status` native event schemas and the `runtime.native.stop` frame in place of `start` / `complete` / `heartbeat`. 本地 Runtime 原生会话改为以 Pi / Codex 自身的会话文件为唯一记录，服务端为唯一账本，不再有本地回执；Pi 通过扩展、Codex 通过官方共享 app-server 接入，Web 可实时查看、停止并继续终端会话；`runtime import` 在 Runtime 内执行，最近优先、可暂停与续传。

### Patch Changes

- 589c62c: Remove the standalone App URL field from App responses. `AppDetailResponse` no longer carries `standaloneUrl`, and `create`, `update`, and `publishVersion` return only the App record.

## 8.21.1

### Patch Changes

- 886f6b1: Expose the optional billing conversion URL on `BillingConversionIntent.primaryAction.href`, allowing clients without an in-app billing action to open the correct conversion page directly.
  
  在 `BillingConversionIntent.primaryAction.href` 中公开可选的账单转化链接，让不支持应用内账单操作的客户端也能直接打开正确的转化页面。

## 8.21.0

### Minor Changes

- 60371eb: Local Runtime now supports supervised foreground/background execution, private local status/stop controls, persistent network recovery, redacted terminal warnings, and explicit Space reuse/new prompts. `-n` is now the boolean alias for `--new`; use `--name <name>` to name a new Space. Runtime status includes file-bridge availability and accepts an AbortSignal in the SDK.
  
  Local Runtime 支持前后台监督运行、本地状态与停止控制、持续网络恢复、脱敏终端告警，以及明确的 Space 复用／创建交互。`-n` 改为 `--new` 的布尔简写，命名请使用 `--name <name>`。Runtime 状态新增文件桥接可用性，SDK 状态请求支持 AbortSignal。
  
  Deploy the compatible Gateway/API before the CLI. Publish the updated sandboxd artifacts before updating the binary pin; older binaries use the compatibility readiness/restart path.
  
  先部署兼容的 Gateway/API，再发布 CLI。更新 sandboxd 二进制固定版本前必须先发布对应产物；旧版二进制使用兼容的就绪检查及重启路径。
- c95a0f8: Connect native Pi and Codex conversations to ordinary Cohub Chats with durable Turn receipts, automatic whole-Turn forks on conflicting continuations, verified native archives, and existing realtime progress and continuation APIs. Add `cohub runtime attach` / `detach`, project-scoped upload consent, capability checks, and native sync diagnostics.
  
  将原生 Pi / Codex 对话接入普通 Cohub Chat：逐 Turn 持久回执、冲突时自动按完整 Turn 分支、校验归档，并复用现有实时进度和继续执行接口。新增 `cohub runtime attach` / `detach`、项目级上传授权、能力检查和同步诊断。

## 8.20.1

### Patch Changes

- aae2f73: Clone the nested invocation context before it is posted over the App bridge, so an invocation that originates in reactive host state no longer makes `postMessage` fail with a data clone error.
  
  在通过 App bridge 发送前深拷贝嵌套的 invocation 上下文，避免来自响应式宿主状态的 invocation 让 `postMessage` 触发数据克隆错误。

## 8.20.0

### Minor Changes

- 50f5c60: Automatically discover published standalone Apps from their origin and use broker authorization without requiring App mode, id, or broker configuration.
- 21d5227: Expose nullable file-monitoring health in Runtime status and use a single backend-neutral watcher event source. Sandbox archive validation accepts the currently published `v1.82.4` binary-only artifact during the one-time release transition and validates the native release shape with license notices. The sandbox binary pin remains unchanged until new CDN artifacts are verified.
  
  Runtime 状态增加可空的文件监听健康信息，文件事件统一使用通用后端来源。Sandbox 归档在本次发布过渡期间接受当前已发布的 `v1.82.4` 单二进制格式，同时校验带许可证的新制品。新的 CDN 制品验证完成前保持现有 Sandbox 二进制版本 pin。
- 5394f11: Add redacted, local-only Runtime diagnostics with bounded JSONL rotation, incremental `runtime logs`, sandboxd output capture, stable runtime identity, and request/trace correlation across the Agent, Gateway, API, and Web status surfaces.
  
  增加脱敏且仅保存在本机的 Runtime 诊断能力：有界 JSONL 轮转、增量 `runtime logs`、sandboxd 输出采集、稳定 Runtime ID，以及贯通 Agent、Gateway、API 和 Web 状态页的 request/trace 关联。
- 6fbea1e: Project durable Session Turns into native Pi and Codex harness history, so a resumed local Runtime continues from the exact conversation instead of replaying it. Projections are incremental and bounded, honor compaction boundaries, keep the native harness files safe, and validate the source cursor. Turn and message fetches accept an `AbortSignal`, and the projection helpers and types are exported from the SDK.
  
  把持久化的 Session Turn 投影为 Pi 与 Codex 的原生 harness 历史，本地 Runtime 恢复时从准确位置续写而非重放整段对话。投影为增量且有界，遵循压缩边界，保证原生 harness 文件安全并校验来源游标。Turn 与消息请求支持 `AbortSignal`，投影辅助函数与类型从 SDK 导出。
- 25f9a5b: Apps mounted in the trusted Shell can silently authorize its current Space for the approved read-only scopes (`space.view`, `file.view`, `file.view.filtered`, `session.view`, `taskrun.view`, and `checkpoint.view`). The Host decides this by comparing the request against the Space it is showing, so the API keeps its single authorize endpoint and other permission requests stay interactive. Embedded Apps follow the same rule through the Shell hosting them.
  
  挂载在可信 Shell 中的 App 可以针对当前 Space 静默授权指定的只读权限（`space.view`、`file.view`、`file.view.filtered`、`session.view`、`taskrun.view` 和 `checkpoint.view`）。该判断由 Host 通过比对当前展示的 Space 完成，因此 API 保持单一的 authorize 端点，其他权限请求仍使用交互式授权；嵌入 App 由承载它的 Shell 按同一规则处理。

## 8.19.0

### Minor Changes

- c19a941: **App management for builders.** Apps are governed by a single `app.manage` permission — create, publish versions, change config/status, read stats, delete your own — granted to `host` and `builder` instead of leaning on `space.edit`, so Space builders can run Apps without gaining host-only Space settings. There is no separate `app.publish` atom.
  
  - `app_source` uploads (used by the local CLI / local agent publish path) now require `app.manage`; `space_avatar` stays on `space.edit`.
  - App deletion: hosts may delete any App, builders only the Apps they published themselves.
  - App detail responses now report the actual `publisher` (App creator); the public Cohub bar credits that identity instead of always showing the Space owner, and the App authorize dialog names that author.
  - The App management page shows Edit / Disable / stats / Update version for `app.manage` holders, and Delete only for hosts or the App's publisher.
  - The `Permission` union gains `"app.manage"`.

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

## 8.18.0

### Minor Changes

- eff7ca6: Add structured App authorization with explicit targets, viewer-controlled fallback, host capability negotiation, and incremental consent. Preserve legacy authorization return types. Fix logged-out consent, login recovery, canonical App slug resolution, and viewer cache isolation. Add `apps authorize --extend`.
  
  新增结构化 App 授权、明确目标、用户 Space 回退、宿主能力协商与增量授权，保留旧接口返回类型。修复未登录授权、登录恢复、App slug 解析与账户缓存隔离；CLI 新增 `apps authorize --extend`。
- 566be22: Add local Runtime support: `cohub runtime up|status` connects a local workspace and
  dispatches turns to local Pi or Codex Harnesses. Sessions, turns, messages, streaming
  and resumption stay on the existing Cohub pipeline, and disconnections reconcile
  automatically.
  
  The previous `cohub sandbox up|status` commands are removed; use `cohub runtime` instead.

## 8.17.0

### Minor Changes

- 50d6f00: **App version history and provenance.** Published apps now expose their immutable version history, and every version carries the session it was published from.
  
  - Public app pages gain a Cohub bar version switcher: `?cohub_v=<n>` selects a version, `getBySlug(…, { version })` fetches that version's content, and `listPublicVersions()` returns the history. SSR resolves the requested version; switching is a client-side fetch that keeps the URL shareable.
  - `AppVersionRecord.source` and `AppVersionSource` describe provenance (`sessionId`, `turnId`, `turnSequence`, `via`). The raw `meta.source` stamped at publish time is no longer exposed, provenance is validated against the app's own space, and session identity/title is included only when the caller holds `session.view` for the source session — so a private session never leaks through a published app, and viewer-scoped responses are never shared-cached.
  - `cohub apps versions` prints a Source column: the source session title when visible, otherwise the publishing channel.
  - The public page docks the Cohub bar above the App instead of floating over it, keeps the Cohub wordmark in that bar, and opens a version's source session in a new tab. Version history loads off the public page's critical path, so the first render never waits for it.
- c89672c: `GET /api/me/sessions` no longer returns `sourceCounts`. The per-origin totals required a full aggregate over the account's sessions on every page fetch, which does not scale with large scheduled-task volumes. The source picker in the web inbox now lists every origin statically without counts.

### Patch Changes

- 4071454: `GET /api/me/sessions?source=…` now filters by each session's source **system label** instead of the raw `space_sessions.source` string. Channel sessions are stored as `feishu:dm:…` or `channel:feishu`, so matching the raw column dropped every Feishu/WeChat/Discord/QQ chat from its own filter and leaked it into `other`; labels carry the attribution the normalizer already made at creation, so this fixes every provider at once and matches what a space sidebar shows.
- f33c6ca: Queued follow-up turns no longer render (or resume) as running generation. A session's newest unfinished turn can be a queued follow-up waiting behind a running one, so live generation is now resumed only from `running` / `abort_requested` turns: a queued turn stays in the follow-up queue instead of being cloned as the streaming turn, and an empty pending snapshot is never persisted or restored.
- f33c6ca: The web model picker shows availability dots for generation models too, not just LLMs — the same status feed now marks unavailable or degraded image/video/audio models in the picker, in both the collapsed row and the expanded model list.
- f33c6ca: Space `@` mentions in the composer now share the command palette's space search instead of maintaining a second scorer. An empty query lists recently visited Spaces in the palette's Recent order, and a typed query goes through the same merge (fuzzy text match weighted against viewer tier and recency), so a mention and the palette can no longer disagree about which Space ranks first — and the removed duplicate logic drops the per-keystroke scan over cached session lists.

## 8.16.0

### Minor Changes

- 96a30a9: `GET /api/me/sessions` filters by any session source instead of only `web`. `?source=web,feishu` takes a comma-separated list of source kinds, where `web` also matches a null source (legacy rows) and `other` matches anything unlabelled; unknown kinds return `400`. Responses carry `sourceCounts` so callers can build a picker from the kinds an account actually has. `user.listSessions({ source: ["web"] })`.

## 8.15.0

### Minor Changes

- eff8a32: Public app detail responses (`AppDetailResponse`) now expose `totalViews`, the app's all-time view count. `by-slug`, `:id/public` and `:id` all return it, so hosts can surface a view count without a separate stats request. It is `null` when the rollup total is temporarily unavailable — a view count never fails a detail response.
- a5ffd93: `GET /api/me/sessions` accepts `source=web` to return only human web chats, so scheduled prompts and channel bots no longer bury real conversations. `user.listSessions({ source: "web" })` exposes it, and the web inbox defaults to this filter with a Web App / All toggle.

## 8.14.0

### Minor Changes

- c7b6df3: Consent dialogs now target a Space the viewer controls, and app misconfiguration stays off the viewer's screen.
  
  - **Viewer-controlled default target**: a Space-bound `auth.request` no longer silently targets the app author's home Space. The host resolves a default from the invocation Space, then the embedding shell's Space, then the viewer's last-picked Space, then their first accessible Space — falling back to `GET /api/spaces/default`, which ensures a home Space. The target is resolved _before_ silent reuse, so a legacy home-Space cached grant can no longer silently re-authorize the author's Space. An explicit `spaceId` the viewer cannot access is treated as no target (with a developer diagnostic that never leaks the resolved Space id) instead of failing after they consent. If the viewer's Space list cannot be loaded (bounded by a timeout), confirmation is blocked rather than falling through to the app author's Space. Silent renewal for client-known targets (account grants, or the Space the app was invoked in) happens before the list is loaded, so returning viewers skip that round trip and are not blocked by a transient list failure.
  - **Shared Space picker model**: `normalizeSpacePickerQuery`, `orderSpacePickerItems`, `filterSpacePickerItems`, and `selectSpacePickerItems` (plus their types) are exported from `@neta-art/cohub/space-picker`, so every host can render the same chooser.
  - **Selection owned by the bridge core**: `AppBridgeDialogState` gains `selectedSpaceId` and `canChangeSpace`, `AppAuthorizeRequest` gains `defaultSpaceId`, and `AppBridgeCore` gains `setSelectedSpace(id)`. Hosts render; the core decides. Concurrent authorize requests can no longer overwrite each other and leave one unanswered: the dialog is reserved synchronously and later requests join or replace it, and a replaced silent attempt never clears the newer one. Confirmation only accepts a Space the host actually loaded; an accessible explicit `spaceId` is pinned in the core (not just hidden in the UI), so a host cannot redirect a grant the caller then acts on.
  - **Structured authorize errors**: failed grants return a machine-readable `code` (`space_inaccessible`, `scope_not_held`, `app_not_accessible`, `consent_required`, `space_not_found`, `migration_pending`).
  - **Developer diagnostics**: the host forwards `cohub.app.diagnostic` events and the SDK logs them to the app author's console via `console.warn` (the diagnostic subscription also announces runtime readiness, so apps that never read context still receive them). Delivery is non-fatal — a throwing host transport cannot break authorization — and is limited to the iframe bridge host today. Viewer-facing copy stays neutral for app-configuration failures and is mapped per error code. Account-level scopes silently reuse a grant on **any** Space that covers them (legacy, Space-less entries included), trying each in turn; picker mode only reuses the last-picked Space while the viewer still has it. Silent renewal retries once with a refreshed token on a 401 (an auth failure is never treated as a revoked grant), clears the cache only for a 403/404 grant rejection, and is capped and timeout-bounded. `AppRuntimeApi` exposes an idempotent `dispose()` to release its diagnostic and pointer listeners.
- 785f9a9: Add a `session.access.manage` permission so builders can share a session. Session-level access (share/unshare) is now authorized by this permission instead of the host-only `member.manage`; space-level access and member management remain host-only. The permission is part of the public permission vocabulary and is not granted to Apps.

### Patch Changes

- fd5fdd5: Release overlay rect input regions when the pointer leaves them. Once the host makes a cross-origin overlay frame interactive it swallows pointer events, so the host could not tell that the pointer had left a rect region — a resting overlay kept the whole window unclickable. The SDK now reports the pointer while a rect `inputRegion` is active, and the host releases the region as soon as it is outside. Ownership is frozen while any button is held (including a drag that began on the page underneath), and an overlay that opts out or closes loses interaction immediately.
  
  `requestConfigure` also now treats `geometry` as the complete shape: a present object replaces the current one (`{}` fills the layer), and a geometry with any invalid axis is ignored rather than silently becoming a fill.

## 8.13.0

### Minor Changes

- 5232f9f: Add space webhook triggers (`on.event: webhook`) and hook `uses` App Actions.

## 8.12.1

### Patch Changes

- 2fe6bee: The App consent dialog now merges identical authorization requests. When an App calls `auth.request()` again with the same scopes and target while the dialog is still open — for example on every context update — the new request joins the open dialog and receives the same answer, instead of dismissing it with a spurious denial and opening a fresh one. Requests for a different consent still replace the dialog as before.
- 95622b1: Realtime subscriptions now surface rejected room subscriptions instead of silently receiving nothing. When the gateway rejects the Space room (for example an app session without `space.view`), `session.subscribe()` calls its `error` handler and `space.events.subscribe()` its handler with the `system.subscribe.error` event, so an App can tell the viewer why it is not receiving events.

## 8.12.0

### Minor Changes

- 311c47d: Board edit history is now replayable. `createBoardReplayPlayer()` (SDK) turns a Board's transaction log into render documents — it rewinds through the server-computed inverses and plays forward through payloads, handling version gaps and paging in both directions — and `cohub boards transactions <board>` (CLI, alias `history`) pages through the same log. The API exposes `GET /spaces/:id/boards/:boardId/transactions`, which returns newest-first pages read under one repeatable-read snapshot with the current rows as the replay anchor. Read-only: nothing is ever written to the Board. In the web workspace, "Replay history" opens a private read-only stage with a scrubber, play/pause, speed control, step, camera follow and live tail appends.
- a869400: Board motion is now optional and preset-based. Boards default to no motion; the built-in `effects.deal` preset can be selected as the default enter motion (`appearance.motion.enter`) or applied to an individual node with an `on-enter` effect. `kindVersion` defaults to `1` on effect and preset input. Reduced-motion handling is preserved.
  
  The Board-local theme registry is removed from `@neta-art/cohub/board/render`: `getBoardThemeRenderer`, `registerBoardThemeRenderer`, `BoardThemeRenderer`, `BoardThemeContext` and `cleanBoardTheme` no longer exist. The registry was never wired to `appearance.theme` and always resolved to the single built-in background; use `createBoardBackground` / `updateBoardBackground` instead. Board colors continue to come from Cohub theme tokens, and `appearance.theme` / `appearance.mood` are now optional and ignored by rendering.
- 41b2ae5: Apps can open as an **overlay**: a transparent, chrome-free layer above the Space workspace instead of a preview tab. `cohub desktop open <app> --as overlay` requests it, and a page published with `<meta name="cohub:surface" content="overlay">` opens that way by default. Inside the App, `context.invocation.surface` reads `"overlay"`, and `cohub.app.requestConfigure({ geometry, inputRegion })` controls where the overlay sits and which rectangles accept pointer events — everything else (context, auth, Space APIs, realtime, `surface.handle()` + `--call`, composer chips, navigation, commerce) works as in a tab. Overlays close through `cohub.app.requestClose()` or `Escape` in the workspace.
  
  Republishing now updates page-derived metadata (title, description, icon, image, lang, theme color, surface) when the current value is the one extraction last wrote; values a publisher set by hand that differ from the page are kept.
- 35be140: Generation model declarations can carry a display `pricing` block (`unit`, `amount` or `min`/`max`, optional `note`). `models.listMultimodal()` returns it with each model, and the web model picker renders it next to the model id.
- bea9903: `space.create` is now a user-level permission: creating a Space is authorized by holding it rather than by the caller's principal type. `POST /api/spaces` accepts execution tokens again, so `cohub spaces create` works inside a Sandbox; app sessions need a `space.create` viewer grant, preview sessions are denied, and real account sessions are unchanged. Auto-minting the first-time Home space is now an unconditional parameterless system default.

### Patch Changes

- a1df456: Board file cards drop the `TYPE · size` meta line; the title, excerpt and category stripe already carry enough to recognise a file. The `fileMetaLine` / `formatFileSize` helpers remain available for custom card renderers.

## 8.11.0

### Minor Changes

- 1f326f4: Add `client.auth.requestCreateSpace()` so Apps can create a viewer-owned Space in one consent. The host uses the viewer's account token against the existing create API, then grants the requested scopes on the new Space.
- a34dc95: Apps can embed other Apps by rendering their public pages in iframes. `cohub.app.embed.attach(frame, { appId, shell, onCloseRequest })` forwards the embedder's shell location and relays the embedded App's close intent; the embedded App sees `context.shell.surface === "embed"` and, once the embedder is verified against the frame origin, `context.invocation.embedder`. Any App can call `cohub.app.requestClose()` to ask its host to close the surface it runs in.
- 925d712: Board file cards read better: titles come from frontmatter (`title`/`name`/`label`/`heading`) or the first H1 and drop the file extension; frontmatter is split reliably (BOM, leading blanks, `+++` TOML, trailing fence whitespace); covers accept more keys including nested `image.src`; excerpts vary by file kind (prose for docs, leading comment for code, `description` for JSON/YAML). Cards show a `TYPE · size` meta line, a category-coloured stripe, and a large type mark when there is no cover or excerpt.

## 8.10.2

### Patch Changes

- 5f4f0bc: Retry stalled WebSocket connection handshakes after a configurable timeout.

## 8.10.1

### Patch Changes

- 8633eb5: CLI commands now fall back to the Home space when `-s` / `COHUB_SPACE_ID` are omitted (`GET /api/spaces/default`, cached per login). `apps publish` infers `--source` from runtime (workspace in a sandbox, local otherwise). `getCohubContext()` treats runtime as sandbox only when an execution token is present.

## 8.10.0

### Minor Changes

- 6f9d3d5: Publish local app sources from the CLI: upload your app source to the server and have the worker publish its assets. The SDK execution context and task waiting APIs are hardened accordingly, with new public-assets helpers for app source publishing.

## 8.9.0

### Minor Changes

- c59bc31: Add published App Actions backed by existing Run Command Task Runs, with owner-funded execution, viewer-scoped App Commerce access, and private owner diagnostics.

## 8.8.0

### Minor Changes

- 0cd4d32: Turn browsing and intermediate archives in the SDK:
  
  - `session.turns.intermediate.get(turnId)` reads a turn's persisted intermediate messages straight from its CDN archive — resolving the messages object key and signed URLs automatically — and `intermediate.getToolCalls(turnId, message)` returns the matching tool calls, extracting them from message content when no archive object exists.
  - Export the archive shapes `TurnIntermediateMessagesFile`, `MessageToolCallsFile`, `StoredIntermediateMessage`, and `StoredToolCall` for typing archive reads.

### Patch Changes

- 9275e77: Expose the current Cohub shell Space, Session, and viewed Turn through App runtime context and live context change events.

## 8.7.0

### Minor Changes

- f9b6156: Normalize Board item geometry across semantic authoring and storage:
  
  - Draw points and arrow start/end points are now consistently world-space; authoring items use optional `position`/`size` and the persisted frame is derived automatically.
  - Export `computeArrowFrame` (previously internal arrow geometry) so arrow item frames can be computed outside the renderer.
  - Share geometry helpers between the API, CLI, and renderers, and fix draw renderer performance by computing geometry once per item.

## 8.6.0

### Minor Changes

- 6685de4: Export `BoardSemanticCommandSchema` from the public SDK so board mutations can be validated and compiled outside the API.

## 8.5.1

### Patch Changes

- a279343: Optimize debugger response body capture by skipping oversized fetch bodies and reducing repeated UTF-8 encoding work when creating payload previews.

## 8.5.0

### Minor Changes

- 9884704: Add app workspace navigation bridge: apps and chat backgrounds can navigate the embedding Cohub workspace via `client.navigation.open(target)` and `appRuntime.navigationOpen(target, call)`. Targets are validated `AppNavigationTarget` payloads from `@cohub/protocol/app-navigation` (a string is accepted as an app ref), responses report `handled` with a `reason` (`unsupported`/`timeout`) when the host cannot navigate, and `PopupBrokerTransport` reports navigation as unsupported.

## 8.4.0

### Minor Changes

- 7baf58e: App runtime context now exposes the hosting Space as `app.homeSpace` (id and name), so chat backgrounds and apps can theme against the Space they run in. The top-level `space` field is deprecated in favor of `app.homeSpace`, and the legacy `work` projection stays stable as App context gains fields.
- 7baf58e: Space FS reads, stat, and ls results now expose file metadata change time as `ctimeMs` (epoch milliseconds, when available), and stat reports `isFile`. SDK `SpaceFsFileResponse` gains the matching optional `ctimeMs` field.

## 8.3.1

### Patch Changes

- 0511cbe: Palette: scope the overview-backed default list to the space picker "Recent" tab and order it strictly by personal activity.

  - Plain palette default list (no query, no `a:`) and the All / Mine / Pinned tabs return to the pre-overview local derivation: first frame from the same IndexedDB / space-list caches as before, no overview snapshot, no overview refetch, no snapshot-driven re-sort.
  - Recent tab keeps the overview path: the first frame is the last received server payload (the cached overview snapshot) folded with local caches — device visits and viewer-authored turns re-rank it, newly cached spaces/sessions merge in — instead of an "All"-ordered legacy list that visibly re-sorted once the refetched overview landed. When no snapshot exists at all, the frame falls back to a purely local synthesis with the same ordering semantics.
  - Recent ordering drops the pinned-first tier on both the client build and the overview API: spaces are ordered strictly by personal activity time (visits + viewer-authored turns + server participation), so a stale pinned space no longer floats above recently used ones. Pinning still marks the item; the dedicated Pinned tab is unchanged.
  - The overview refetch is no longer tied to the palette's search abort signal, which previously cancelled it mid-flight and delayed the correct list by a re-request cycle.

## 8.3.0

### Minor Changes

- - Add `search.overview()` (`GET /api/palette/overview`) plus `PaletteOverviewResponse` types for viewer-relative palette default data, including `recentSpaceIds` hints from local activity
  - `search.query()` gains `groupTurns` to toggle per-session turn grouping
  - Expose prompt quick-action fields (`quickAction`, `buttonLabel`, `order`) on `PromptTemplateCatalogEntry`
  - App bridge retries authorization once with a forced token refresh, so consent flows survive short-lived access tokens
  - Drop legacy `s3_post_v1` public asset upload protocol; uploads always use presigned PUT

## 8.2.0

### Minor Changes

- 5d2a4b7: Export `AppViewerGrantRecord` from the package root so apps can type the rows returned by `apps.listMyGrants()` without redefining them locally.

## 8.1.0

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

## 8.0.1

### Patch Changes

- 7e0f977: Align the realtime event domain for desktop commands: introduce a dedicated `desktop` domain in `REALTIME_DOMAINS` (distinct from `ui`) so `DesktopCommandDispatchedEvent` routes correctly, and add a compile-time assertion that every realtime server event carries a valid domain.

## 8.0.0

### Major Changes

- 5c0c0b2: Rename the Work vocabulary to App/Desktop across the SDK, and make the App wire surface canonical.

  **Breaking changes**

  - Realtime App events and `/api/apps` responses now always speak the canonical App vocabulary (`app` / `apps` / `appScopes` / `appId`). Consumers of the legacy realtime `workId` / `workScopes` / `work` field names must read the canonical fields from now on.
  - `client.desktop` (DesktopCommandsApi) and `client.apps` (AppsApi) are the canonical accessors; the work-era `client.ui` and `client.works` accessors are retained as deprecated aliases.
  - Published App records and version records expose `app` / `apps` / `appScopes` / `appId`; the deprecated `Work*` type aliases now describe these canonical fields (a one-time field rename for consumers that read the raw wire shape).

  **Compatibility**

  - The legacy wire surface stays available for existing consumers: `/api/works*` REST mounts, `/api/ui/commands`, `/w/` public URLs and asset keys, and `work://` refs are preserved until the next breaking version.
  - The embedded App runtime bridge accepts both `cohub.app.*` and the legacy `cohub.work.*` messages and replies on the matching namespace, so older published Works keep working without a rebuild.
  - App session JWTs keep the legacy `workScopes` claim alongside the canonical `appScopes`.

### Patch Changes

- 53ca326: Persist App Promotion attribution in Billing Order meta and preserve the paid-order integration point for a future reliable Billing event trigger.
- ef6d8dd: Add live App context change subscriptions for embedded App runtimes.
- 8bfcc4e: Make embedded App runtime context updates handshake-aware and resilient to iframe navigation races.

## 7.0.0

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

## 6.0.0

### Major Changes

- 1db3791: Replace Board sequences with atomic animation compositions built from typed tracks, keyframes, procedural clips, markers, and explicit playback policies. Board mutations now return durable idempotency receipts, and the CLI exposes composition-first authoring commands.

### Minor Changes

- 342f6d5: Expose the current viewer and optional UI Preview invocation identifiers through `client.context()` for embedded Works.

### Patch Changes

- 19d15a2: Document and expose viewer-authorized `taskrun.view` access for published Works.

## 5.10.0

### Minor Changes

- 057a590: Add persisted Board backgrounds, semantic camera focus clips, summary and mutation SDK helpers, semantic CLI commands for nodes, connections, appearance, playback policy, effects and sequences, safe Board target resolution, and atomic exports.

## 5.9.0

### Minor Changes

- 7844146: Support Space file previews from the CLI: `cohub ui preview` accepts `file://<path>` or a relative Space path (resolved against the active space), alongside the existing Work refs and the new `work://` scheme. The SDK now exports `UiFilePreviewTarget` for the extended `preview.show` command.

## 5.8.2

### Patch Changes

- 8dcd9a4: Support direct generation mode in create-space prompts: optional `mode` and `generation` fields on `CreateSpacePromptInput`, optional `content`, and `execution` kind on immediate responses.

## 5.8.1

### Patch Changes

- d32ab93: Accept UUID v6-v8 identifiers consistently across SDK and CLI resource parsing.
- 4decc5c: Add generic and Meta Work promotion links with aggregated landing and readiness analytics.
- de8d59e: Carry Work promotion attribution through authentication and checkout, and expose registration, purchase-confirmation, and checkout-start conversion events to configured promotion providers.

## 5.8.0

### Minor Changes

- 2539eb6: Add automatic first-purchase offers and promotion-code previews to billing checkout APIs.
- 1ed2878: Add a shared native Board node contract, semantic node builder, machine-readable validation diagnostics, and capability discovery for SDK and CLI clients.
- 6be8f7e: Add direct, space-scoped public file uploads and inspection with OSS-native overwrite protection in the SDK and CLI.
- 10d93b2: Expose reusable Board media inference, playback resolution, interaction, and video thumbnail primitives, and add purpose-aware Space file URL resolution.

### Patch Changes

- 0dbc522: Use `cohub.live` endpoints and hosted app origins across the SDK and CLI.
- 8736c29: Send the Sandbox runtime version as request provenance when Cohub CLI requests inherit a valid Sandbox environment.

## 5.7.0

### Minor Changes

- 0d6e57d: Add first-class Board audio nodes with deterministic waveform rendering and shared codec support.

### Patch Changes

- 48ec699: Expose the unified billing reason used when AI requests are blocked because the balance is not positive.

## 5.6.0

### Minor Changes

- 03f9ee7: Add a reusable TaskRun-to-Board snapshot projector, safe remote output URL normalization, and batched TaskRun lookup by ID. The Board task projection is now shared by the SDK and Cohub Web.

## 5.5.0

### Minor Changes

- 82c244c: **Board task nodes**: Support task nodes with multimodal previews (image, video, audio waveform, and text excerpts), snapshot decoding, and headless task-card rendering on Board documents.

## 5.4.3

### Patch Changes

- Re-establish room subscriptions after a WebSocket reconnect, so realtime room events resume flowing without manually resubscribing.

## 5.4.2

### Patch Changes

- Preserve original avatar formats (JPEG/PNG/GIF/WebP) and upload avatars as immutable assets with stable URLs, so replacing a profile or space avatar no longer breaks previously served images.

## 5.4.1

### Patch Changes

- **Board connections from ports**: node ports are now drawn and reachable, so relations can be started by dragging from a port — no separate Connect tool needed. Ports enlarge under the pointer and the drag preview shows the loose end plus a highlight on the attach target. Adds `anchorPointOnFrame` for pointer-driven geometry resolution.

## 5.4.0

### Minor Changes

- 278a194: **Board connections**: relations between nodes are now first-class entities instead of arrow bindings. Add `spaces.connect()` / `spaces.disconnect()` operations and `spaces.connections()` / `spaces.connectionsForNode()` queries, export the `BoardConnection` type, and resolve geometry live from node frames so connections stay in sync as the layout changes. Shape capabilities rename `canBind` to `canConnect`.

## 5.3.3

### Patch Changes

- 9a0eeb1: Align publisher-owned preview and background authorization, and let New Chat Work backgrounds use low-risk browser capabilities and visible composer context.

## 5.3.2

### Patch Changes

- 0a82a02: Expose the minimum required balance when video generation is blocked for insufficient credits.
- 0628b24: Accept UI-domain realtime envelopes in the WebSocket SDK so dispatched UI commands reach frontend listeners.

## 5.3.1

### Patch Changes

- 89e0b1c: Expose safe response trace identifiers on final unauthorized errors and recovery callbacks.

## 5.3.0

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

## 5.2.0

### Minor Changes

- Add `WorksApi.getStats()` and typed Work view analytics responses for published Works.

## 5.1.1

### Patch Changes

- 6602d1d: Deduplicate concurrent access-token refreshes and identify stale unauthorized requests so clients can preserve a newer session.

## 5.1.0

### Minor Changes

- a7b9292: Add structured Work mentions, public-reference resolution, immutable artifact manifests, and verified file or directory Work downloads.

## 5.0.0

### Major Changes

- e307ac2: Remove the Explore SDK API and its public response types after the Explore product surface was retired.

### Patch Changes

- e2dd355: Clarify Work realtime room APIs, runtime-only CLI boundaries, operational limits, and CDN usage in the SDK and product documentation.
- 0f39153: Align Space creation across the SDK and CLI: support checkpoint bootstrap from the CLI, require API-mandated creation fields, expose typed bootstrap lifecycle metadata, preserve the bootstrap task ID in human-readable CLI output, and prevent Git credentials from leaking through bootstrap metadata or task responses.

## 4.9.0

### Minor Changes

- aea39ee: Add realtime rooms to the Work runtime. Works can create or join a code-scoped room through `client.work.realtime` and exchange generic JSON events over the existing WebSocket, with member presence, room-scoped sequencing, and short-lived admission tickets. High-frequency senders can use `room.send` to skip the per-event ack. Every connection is its own participant by default, and members carry an opaque `userKey` so an application can group a viewer's connections; a room created with `seatPerUser` gives each viewer a single seat instead.

## 4.8.0

### Minor Changes

- 93c1267: Add platform-managed Cohub Balance components to Work Commerce products, including SDK response types, retry-safe checkout attempts, and CLI creation and listing support.

## 4.7.1

### Patch Changes

- 3931642: Add idempotency keys to directory creation, deletion, move, and Board creation so interrupted filesystem mutations can be retried safely.

## 4.7.0

### Minor Changes

- ec5ffdb: Add generation model discovery helpers and hide generation declarations marked `hidden` from default CLI discovery while preserving exact-ID and explicit-policy access.

## 4.6.0

### Minor Changes

- 4735eea: Add optional browser upload progress and cancellation signals for public assets.

## 4.5.0

### Minor Changes

- 59443a9: Add friendly-first space invite URLs, invitation location metadata, reliable invitation limits and usage tracking, and CLI commands for creating, listing, and revoking invite links.

## 4.4.0

### Minor Changes

- f514b5e: Add paginated Space-level Turn listing with author and time boundaries, including CLI access.

## 4.3.0

### Minor Changes

- 651476c: Expose mounted Mod provenance in skill catalog entries and show the source slug in CLI listings.

## 4.2.0

### Minor Changes

- 4e9e994: Add SDK support for publishing arbitrary files and read-only Boards as Works.

  Work responses now expose their content kind and immutable artifact metadata,
  including captured Board snapshots and assets.

- 22c00f4: Add negotiated presigned PUT support for durable chat attachments while retaining legacy POST uploads.

## 4.1.0

### Minor Changes

- 3a9a51d: Add delayed, looping Board autoplay configured through Board metadata.

## 4.0.1

### Patch Changes

- 1fb5002: Docs: clarify `accessMode` in the Work Runtime Guide to prevent read-only 403s.

  The permission table and all `space.prompt()` examples only showed full-access
  prompts, with no mention that `session.prompt.readonly` requires
  `accessMode: "read_only"` in the call. Since the backend defaults `accessMode`
  to `full_access`, requesting only `session.prompt.readonly` and reusing the
  example code (no `accessMode`) yielded a 403.

  - Split the "Send a prompt" table row into full-access / read-only rows that
    name the `accessMode` parameter explicitly.
  - Add an `accessMode`-default warning and a complete read-only prompt recipe
    (auth.request + space.prompt + subscribeGeneration) to the LLM chat section.
  - Add a pitfalls checklist item for scope / `accessMode` mismatch.

## 4.0.0

### Major Changes

- b9e6840: Remove note board nodes and render Markdown file-card titles from frontmatter.

### Minor Changes

- 9350706: Add shared Board geometry for Figma-style rotation zones outside selection corners.
- 9350706: Add black and white to the shared Board tool palette and color types.
- ba7d325: Add shared Board tool-style defaults and controls, and increase the default text size.

### Patch Changes

- c1eb8ef: Allow Board hosts to render a themed image backdrop beneath the transparent canvas.
- 95ae57d: Render freehand Board strokes with stable rounded outlines through sharp turns and self-intersections.
- a98f930: Add typed `work.version.published` Space realtime events.
- 9350706: Preserve image proportions in Board file-card covers and remove the metadata footer.

## 3.2.0

### Minor Changes

- 54cd4d0: Move the Board document model, renderers, and image exporters into the Cohub SDK, organised by dependency so each entry only carries what it needs:

  - `@neta-art/cohub/board` — document schema, geometry, shapes, timeline compilation, and export planning. No PixiJS, so it runs on servers, agents, and edge workers.
  - `@neta-art/cohub/board/render` — the PixiJS card renderers, themes, and palette the editor draws with.
  - `@neta-art/cohub/board/export` — rendering a planned export to a canvas in the browser.
  - `@neta-art/cohub/board/headless` — Node.js image export on `@napi-rs/canvas`.

  `pixi.js` and `@napi-rs/canvas` stay optional peers, needed only for the rendering and export entries. Board modules also keep their build boundaries, so consumers tree-shake unused schemas and renderers instead of pulling in the whole model.

## 3.1.0

### Minor Changes

- 94a8f99: Board realtime: add optional `client.formFactor` to awareness state so peers can present a mobile touch contact as such, and carry server-owned `metadata` (including request provenance) on `board.transaction.applied` for CLI / Agent attribution.
- b47510a: Add Board realtime awareness subscriptions and updates for cursors, selections, creation gestures, drawing, and transforms.

## 3.0.0

### Major Changes

- ac1a3ce: Adopt Board across SDK types, REST endpoints, file formats, and realtime events. Add bound `BoardClient` entities with transaction and playback subscriptions.

### Minor Changes

- 077ce83: Add the Space startup API for preloading UI configuration and local preview sessions.

## 2.15.0

### Minor Changes

- 7dfa1d8: Add optional `thinkingLevel` to session prompts, scheduled prompts, channel model config, and space hooks. The level is fully optional — omitted values inherit the session default, matching existing provider/model behavior. UI, CLI, and SDK all support per-model thinking level selection driven by models config (`reasoning`, `defaultThinkingLevel`, `thinkingLevelMap`). Effective thinking level is persisted to turn meta and exposed on turn records for multi-client recovery.

### Patch Changes

- 7dfa1d8: Add optional file write baselines and mutation identifiers for conflict-aware autosave.

## 2.14.1

### Patch Changes

- dad311e: Recover WebSocket sessions from a transient authentication failure by forcing one access-token refresh, reconnecting once, and restoring room subscriptions without entering an infinite retry loop.

## 2.14.0

### Minor Changes

- f72fa82: Expose structured canvas transaction conflicts and richer published Work metadata through the Cohub SDK and CLI dependency bundle.

  - Export `CanvasTransactionError` with status, code, and `isVersionConflict` so clients can rebase and retry rejected canvas transactions.
  - Add `lang` and `themeColor` to published Work metadata types.

## 2.13.0

### Minor Changes

- Carry request provenance via `X-Cohub-Source-*` headers for cross-space traceability.

  - **SDK**: `requestSource` on client options (static or per-request getter); transport stamps `X-Cohub-Source-*` automatically; re-export provenance helpers (`readRequestSourceFromEnv`, `requestSourceToHeaders`, `mergeRequestSourceIntoMeta`, …).
  - **CLI**: every request sends `via: cli` and sandbox `COHUB_*` identity when present; drop ad-hoc `meta.source` / `versionMeta` / `meta.cohub` merge on works and generations.
  - **Breaking note**: `WorkCreateInput.versionMeta` removed — publish provenance is taken from request headers instead.

## 2.12.0

### Minor Changes

- d21c200: Ship the resource-references graph-edge model and empty-account Home space bootstrap that the API and agent already expose.

  - **feat(references): graph-edge model with agent file access stats** — turn-level sources, file targets, and agent tool file kinds (`agent_tool_file_read|write|edit|ls|find|grep`); drop redundant `participant` edges; `ReferenceRecord` uses `sourceSpaceId` / `sourceSessionId`; aggregate supports `groupBy=target` and `limit`.
  - **feat: auto-create Home space for empty accounts** — `spaces.getDefault()` creates a blank Home space (`slug=home`) when the account has no accessible space.
  - **CLI**: `references query` accepts `turn:<uuid>`; aggregate `--group-by target` / `--limit`; file targets render as short space id + path.

## 2.11.2

### Patch Changes

- 1d27866: Stop silent SSO login callback redirect loops by letting bootstrap `getMe` skip the unauthorized handler, and ship Apache-2.0 LICENSE/NOTICE with the published packages.

## 2.11.1

### Patch Changes

- 43b7653: Record optional provenance on work versions via `meta` (CLI auto-fills `source` from COHUB\_\* env).

## 2.11.0

### Minor Changes

- 6c0b75f: Add durable chat attachments that no longer require a session.

  SDK: `publicAssets.uploadChatAttachment()` for any file mime, optional `spaceId`/`sessionId` association only, and space upload `downloadUrl` materialize (skip client PUT when the file is already a durable public asset). `sandbox_tmp` destination `sessionId` is optional; plan entries may omit `uploadUrl`/`objectKey` for remote sources.

  CLI: `spaces prompt --image` works without `--session`; file upload complete skips remote `downloadUrl` entries that the server pulls itself.

### Patch Changes

- 86e11a7: Expose generation model discount billing details in SDK results and CLI output.

## 2.10.0

### Minor Changes

- a45d3e8: Add referral links, account referral management, and CLI referral commands.

## 2.9.0

### Minor Changes

- 74a3b9d: Add raw space LLM completions that skip the agent turn queue. Callers fully control message history and an optional space-relative system prompt file.

  SDK: `space.completion()` (JSON) and `space.streamCompletion()` (SSE deltas with abort-safe streaming).
  CLI: `cohub completion` / `cohub spaces completion` with `--stream`, `--system-prompt`, model/provider, temperature, max tokens, and thinking level.

## 2.8.0

### Minor Changes

- 4c28633: Broker mode can now resolve the workId at runtime from the public slug triple. Standalone Works no longer need to hardcode a workId that only exists after publishing — pass `work: { brokerOrigin, ownerUsername, spaceSlug, workSlug }` and the SDK reverse-looks-up the workId via the anonymous `works.getBySlug` API, caches it, and starts broker mode. Explicit `workId` still takes precedence, and bridge mode (inside the Cohub iframe) is unaffected.
- 9188401: Unify billing gate responses. Every billing-gated 402 (negative balance limit and plan entitlement) now returns a flat `{ code, message, billing: { conversion, status?, netUsd?, hardNegativeLimitUsd? } }` body, and soft debt warnings ride the same `billing` payload on success responses. The SDK adds `BILLING_ACCESS_BLOCKED_ERROR_CODE`, `isBillingAccessBlockedError`, `isBillingAccessBlockedCode`, `extractBillingPayload`, and a `BillingResponsePayload` type so clients extract the conversion intent with one call. Websocket `session.request.error` events now carry the same `billing` payload. The CLI surfaces the conversion title/message on 402.

### Patch Changes

- 10989f6: Record multimodal generation usage against the shared credit balance after successful provider calls. Add `generation.music` usage type, resolve image/video/music kinds for billing gates, and surface post-success `billing` metadata on generation task results.

  Also add hourly generation usage stats (mirroring LLM token rollups) so multimodal usage appears in trending and usage endpoints.

## 2.7.1

### Patch Changes

- 55eeac2: Remove the Guides table from the README top section; the Work runtime overview section at the bottom already links to the guide.

## 2.7.0

### Minor Changes

- 348f62a: Add `docs/work-runtime-guide.md` — a self-contained guide for building published Works that use Cohub capabilities from browser-side JavaScript. Covers the two-scope model (work scopes for reads vs viewer scopes for actions), bridge vs broker deployment modes, initialization recipe, capability reference (LLM chat, image generation, model listing, file reads, account-level data, commerce), a complete working example, and a pitfalls checklist.

  Also ship the guide with the npm package (`docs` added to `files`) and add a Guides table + Work runtime overview to the README.

## 2.6.0

### Minor Changes

- 805d300: Add preview session creation for private HTML previews and preserve viewer-scoped authorization when work runtime tokens refresh.

## 2.5.0

### Minor Changes

- 1fe514d: Extracted the work bridge host logic into a framework-agnostic `createWorkBridgeCore` (pure TS, no Svelte runes) so external hosts like Neta-Studio (React) can reuse the same message handling, token minting, authorization, and purchase flow.

  - **New exports**: `createWorkBridgeCore`, `WorkBridgeCore`, `WorkBridgeCoreConfig`, `WorkBridgeCoreWork`, `WorkBridgeDialogState`, `WorkAuthorizeRequest`, `WorkPurchaseRequest`, `WorkBridgeGetAccessToken`, `WorkBridgeGetViewerUuid`, `WorkBridgeRequestSignIn`.
  - **Grant cache moved to SDK**: `hasGrantedWorkScopes`, `setGrantedWorkScopes`, `clearGrantedWorkScopes` are now exported from `@neta-art/cohub` (previously internal to the web app). The web app's `work-grant-cache.ts` re-exports them for backward compatibility.
  - **`bridge-host.svelte.ts`** is now a thin Svelte 5 wrapper that delegates to the shared core, injecting auth dependencies (`getAuthToken`, `authStore`, `signInWithRedirectPath`). Zero behavior change for existing bridge (WorkSurface) and broker (`/work-auth`) consumers.

## 2.4.0

### Minor Changes

- 661b5b8: Added support for standalone (non-iframe) work deployments via a new auth broker transport (`PopupBrokerTransport`). Works can now run on their own origin and open a Cohub broker popup for auth, authorization, and purchase — with a ready-handshake and one-shot `window.close()`.

  - **New exports**: `PopupBrokerTransport`, `resolveWorkTransport`, `WorkRuntimeModeConfig`.
  - **`CohubClientOptions.work`**: configure `mode: "broker" | "bridge"`, `brokerOrigin`, and `workId`. Auto-detection falls back to bridge when in an iframe.
  - **Token persistence**: `WorkRuntimeApi` now caches restricted tokens in `localStorage` when a `workId` is provided, surviving page reloads; `forceRefresh` clears the cache.
  - **`WorksApi.getPublicById(id)`**: loads a published work's metadata by id without requiring space membership.
  - Non-interactive messages (`context`, `checkout-state`) are answered locally in broker mode without opening a popup.

## 2.3.0

### Minor Changes

- ace4b41: Ship pending SDK changes accumulated since 2.2.1 that the CLI already
  consumes (references, label patching) and must release together.

  - **feat: resource reference index** — add `ReferencesApi` exposed as
    `cohub.references` on both `CohubClient` and `CohubHttpClient`. `query()`
    lists references touching a resource (space/session/checkpoint); `aggregate()`
    returns grouped counts for a space. Plus the full `Reference*` type set
    (`ReferenceQueryableType`, `ReferenceKind`, `ReferenceDirection`,
    `ReferenceAggregateGroupBy`, `ReferenceRecord`, …).
  - **feat: incremental resource label patching** — add
    `SpaceLabelsApi.patchResourceLabels(resourceType, resourceRef, { addLabelRefs,
removeLabelRefs })` returning `{ labels, assignments, changed }`, alongside the
    existing full `setResourceLabels`. Adds `PatchResourceLabelsInput` /
    `PatchResourceLabelsResponse` types.
  - **feat: local sandbox provider** — add `SpaceSandboxProvider` (`"cloud" |
"local"`) on `SpaceSandboxConfig` / `SpaceConfigInput` / `SpaceSandboxRecord`
    so spaces can declare a local sandbox provider.
  - **feat: session auto-compact** — extend `CreateSpacePromptInput.intent` with
    `"compact"` for agent-driven context compaction.
  - **fix: each_key_duplicate crash in generation stream** — merge intermediate
    messages that share a `tool_use.id` but landed under different dedupe keys
    (ordinal-keyed snapshot path vs id-keyed persisted-message path), as
    defense-in-depth for records lacking `meta.messageOrdinal`.

## 2.2.1

### Patch Changes

- 7907e1d: Show buyer profiles on commerce orders and enforce the minimum product price.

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

- 2a29102: Add SDK commerce APIs for Spaces and Works.

  - Add `cohub.work.commerce` helpers for product resolution, entitlement checks, checkout creation, checkout state lookup, and order retrieval inside published Works.
  - Expand Space commerce SDK APIs and types for products, benefits, bindings, and recent orders so Space-level commerce management is fully scriptable.
  - Improve transport and error handling for uninitialized commerce setups.

## 2.1.0

### Minor Changes

- 5220dc0: Gate space commerce management behind dedicated permissions and a Max/Internal entitlement.

  - Add `space.commerce.view` / `space.commerce.manage` permissions (host only), replacing `space.edit` on commerce routes so commerce access is decoupled from content editing.
  - Add the `space.commerce` billing feature; setup and product/benefit configuration now require an active entitlement (granted by Max and Internal plans). Reads remain permission-gated only.
  - 402 responses carry a `feature_not_entitled` billing conversion intent so the shared upgrade UI can present plan options. Add `createFeatureGateConversionIntent` helper for reuse by future entitlement gates.

## 2.0.0

### Major Changes

- f853227: Rework work publishing around explicit visibility and version publication.

  SDK breaking changes: remove the `draft` work status and `publishVersion` update flag, add `WorkVisibility` on work create/update records, add `WorksApi.publishVersion()`, and slim `WorkVersionRecord` fields to match the API response.

  CLI breaking changes: remove draft status flags and `cohub works update --publish-version`, replace version publication with `cohub works publish-version`, add work visibility controls, and support role-qualified generation media inputs.

## 1.34.0

### Minor Changes

- Add Space default resolution and presence APIs, including presence snapshots, websocket presence updates, and `presence.updated` events.

## 1.33.1

### Patch Changes

- 1caff2c: Fix realtime room routing in the websocket SDK and keep the package publish flow aligned with the updated gateway routing.

## 1.33.0

### Minor Changes

- a8c3181: Release enriched work responses, mod prompt templates, streaming snapshot recovery fixes, and Cohub Ask rendering updates.

## 1.32.0

### Minor Changes

- Add generation stream snapshot recovery APIs, improve active generation resume behavior, and polish workspace preview interactions with immersive preview, per-session composer drafts, Mermaid touch zoom, and mobile member role controls.

## 1.31.0

### Minor Changes

- 3936634: Add SDK and CLI support for work presentation metadata, including Cohub bar visibility controls, and expose billing feature entitlement checks.

## 1.30.0

### Minor Changes

- 8455e51: Add `UserApi.listSessions()` for paginated cross-space session listing and `UserApi.getUsage(days)` for aggregated account-level usage. New permission scopes: `user.space.list`, `user.session.list`, `user.usage.read`.

## 1.29.0

### Minor Changes

- 4393131: Add `env` field to `CreateSpacePromptInput` and `SendMessageCronJobPayload` for prompt-scoped environment variables.
- 4393131: Enhance `CheckpointRecord` type with optional `rootCheckpointId` and `saveVersion` fields, and make `meta` optional.
- 4393131: Add WeChat channel login methods `startWeChatLogin()` and `waitWeChatLogin()` on `ChannelsApi`, with optional verify code flow support.

## 1.28.2

### Patch Changes

- Release work management, public asset, and CLI attachment updates.

## 1.28.1

### Patch Changes

- Release checkpoint pagination and work runtime stability fixes.

## 1.28.0

### Minor Changes

- e79488b: Add generation.create permission
- e79488b: Add works management APIs (get, update, delete) and WorkUpdateInput type

## 1.27.1

### Patch Changes

- Release the SDK with the latest updates.

## 1.27.0

### Minor Changes

- 9a523d0: Refactor billing API: replace `getUsageRecords` / `getOverages` with unified `getBalanceActivities`, replace `purchaseAddon` / `subscribePlan` with `createOrder` / `createSubscription`, add `createRedemption`, remove `getOrders` / `cancelOrderCheckout`, and update `cancelSubscriptionCheckout` / `cancelSubscriptionAutoRenew` method signatures. Remove related legacy types.
- 9a523d0: Remove `SessionMessagesClient.send()` method and related `SessionSendMessageInput` type. Messages are now sent exclusively through the websocket-based generation stream API.

## 1.26.0

### Minor Changes

- Release scheduled job management updates, including SDK support for cron job detail, patch updates, and paginated run listing, plus CLI commands for scheduled job inspection and updates.

## 1.25.2

### Patch Changes

- Publish work sharing and publishing updates.

## 1.25.1

### Patch Changes

- Expose the existing checkpoint save response flag in the SDK type.

## 1.25.0

### Minor Changes

- Add checkpoint file browsing APIs and CLI support, plus Suno music generation compatibility.

## 1.24.0

### Minor Changes

- Release v1.49.0 with realtime canvas persistence and operation sync, space layout customization, custom space styles, label-scoped search, guest prompt access hardening, loading state refinements, and turn navigator polish.

## 1.23.1

### Patch Changes

- Expose generation waiting lifecycle updates and refine runtime status rendering.

## 1.23.0

### Minor Changes

- Release v1.48.0 with background task controls, billing account expansion, session queue stability, active label highlighting, file preview support, and agent wakeup hardening.

## 1.22.0

### Minor Changes

- Add browser voice input support with Volc ASR, including the new `voice-input` SDK export, realtime WebSocket reuse during idle periods, and related split-view stability fixes.

## 1.21.0

### Minor Changes

- Release label refs in prompts, automatic session source labels, label item management, and CLI label command updates.

## 1.20.0

### Minor Changes

- Release billing balance details, billing plans and redemption flow, and label-based space organization APIs.

## 1.19.0

### Minor Changes

- 2312811: Release Mirror updates with read-only prompt access, shared session visibility improvements, and session participant metadata.

## 1.18.1

### Patch Changes

- 1ade102: Publish npm packages for the latest release.

## 1.18.0

### Minor Changes

- ce0e5fb: Expose generation policy helpers and metadata propagation for session generation tasks.

  Add CLI-side generation policy enforcement from environment variables and filter model listings accordingly.

## 1.17.0

### Minor Changes

- 1f860ba: Clean up legacy realtime turn progress/snapshot events and add session/task lifecycle realtime events.

## 1.16.1

### Patch Changes

- 884b3d0: feat(cli): improve generation task feedback and output labels; fix fetch failure diagnostics and surface generation provider details; upgrade neta generation to 0.1.2

## 1.16.0

### Minor Changes

- 109cf4d: feat: add multimodal model show command, billing credits integration, and async task refactor

  - Add multimodal model show command for CLI
  - Integrate billing credits support
  - Refactor generations to async tasks
  - Fix CLI auth, space defaults, and JSON output flag
  - Recover from transient unauthorized responses

## 1.15.1

### Patch Changes

- 02519c6: Restore named space mod mounts and sandbox restart metadata in the SDK and CLI.

## 1.15.0

### Minor Changes

- 133275c: Release SDK support for public asset uploads, space slugs, space public profiles, and default space mods.

  Release CLI avatar upload commands for user and space profiles, plus updated space mod management output.

## 1.14.0

### Minor Changes

- 872b08c: Add timing tracking for session messages and turns, expose persisted duration metadata in SDK streams, and add run command support for space sandboxes via new SDK API.

## 1.13.1

### Patch Changes

- fc1dc64: Update sandbox upload materialization types and CLI space handling.

## 1.13.0

### Minor Changes

- 48bdf1b: Add SDK and CLI support for usernames, sectioned Explore spaces, space pins, and sandbox lifecycle controls.

## 1.12.0

### Minor Changes

- Expose space access permissions in the SDK and improve CLI/API error messages.

## 1.11.0

### Minor Changes

- 4eed38f: Add space mod APIs and CLI commands.

## 1.10.2

### Patch Changes

- bfe50bf: update eventstream logging

## 1.10.1

### Patch Changes

- 3846078: Add a tree-shakeable debugger subpath for browser-side console and network collection, with JSON log and HAR export helpers.

## 1.10.0

### Minor Changes

- 78a111b: Publish the latest SDK, CLI, and web updates, including space file upload support, refreshed realtime protocol handling, batch file APIs, command palette and streaming tool call UI improvements, and package build tooling improvements.

## 1.9.0

### Minor Changes

- 31f5713: Release updated protocol, SDK, and CLI packages.

  - Rename generation model listing response types to match the `/api/models?modelType=multimodal` API shape.
  - Add SDK helpers for multimodal models and search access.
  - Improve CLI auth flow, search commands, command help, and self-update behavior.

### Patch Changes

- Updated dependencies [31f5713]
  - @cohub/protocol@2.0.0

## 1.8.0

### Minor Changes

- Add multimodal generation protocol types, SDK APIs, and CLI commands.

### Patch Changes

- Updated dependencies
  - @cohub/protocol@1.6.0

## 1.7.1

### Patch Changes

- 4e62670: Make `session.subscribeGeneration(...)` keep independent stream reducer state per subscription, preventing cached session clients from sharing generation progress, patch, and intermediate-message state across repeated subscribers.

## 1.7.0

### Minor Changes

- c53aaec: Introduce SessionGenerationStreamClient and normalized generation subscription, redesign session fork architecture with segment-based turns

### Patch Changes

- Updated dependencies [c53aaec]
  - @cohub/protocol@1.5.0

## 1.6.0

### Minor Changes

- 341bfc0: Add turn abort/steer reason, continuedByTurnId to turn summary; add turnId/userMessageId to websocket events
- Add `SessionGenerationStreamClient` and `session.subscribeGeneration(...)` for normalized generation events across turn patches, persisted assistant commits, finalized turns, and errors.

### Patch Changes

- Updated dependencies [341bfc0]
  - @cohub/protocol@1.4.0

## 1.5.1

### Patch Changes

- c469fb2: Fix websocket compact stream buffering after reconnecting into an active session turn from a snapshot.

## 1.5.0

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
  - @cohub/protocol@1.3.0

## 1.4.0

### Minor Changes

- d5b8d41: - `SessionPatchReducer`：支持对 `/message/content/blocks/{n}/...` 下任意 JSON 子路径的 `append`（字符串前缀追加）与 `replace`（深度赋值），不再仅识别 `text` / `thinking` 等固定路径。
  - 开发用 `tsconfig`：为 `@cohub/protocol/ports` 增加 `paths` 映射，修复 typecheck 无法解析该子路径的问题；`tsconfig.build.json` 同步增加 `ports` 的 dist 映射以便构建。

## 1.3.1

### Patch Changes

- Release current package updates.
- Updated dependencies
  - @cohub/protocol@1.2.3

## 1.3.0

### Minor Changes

- f469947: Add SDK support for explore spaces, space profile and pinned-resource APIs, sandbox status/ports/recreate APIs, session turn pagination/index/window/detail/signed-url APIs, authenticated file downloads, user rules, and raw/blob transport helpers.

  Improve realtime handling with turn updated/finalized and ports changed events, plus buffered out-of-order patch frames for more reliable compact streams.

## 1.2.2

### Patch Changes

- a2cb8ff: 现在在刷新会话页面时会自动接续未完成的 stream
- Updated dependencies [a2cb8ff]
  - @cohub/protocol@1.2.2

## 1.2.1

### Patch Changes

- 66b4ef8: Add lightweight WebSocket compact frames for session patch streaming, with SDK negotiation and decoding support.
- Updated dependencies [66b4ef8]
  - @cohub/protocol@1.2.1

## 1.2.0

### Minor Changes

- 0797485: Add environment-aware SDK and CLI defaults for production and development Cohub endpoints, and publish updated protocol filesystem realtime types.

### Patch Changes

- Updated dependencies [0797485]
  - @cohub/protocol@1.2.0
