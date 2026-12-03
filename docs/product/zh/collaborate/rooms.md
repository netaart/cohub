---
title: 实时房间与音视频
description: 在已发布的 Cohub App 中使用实时房间共享在线状态、有序事件和历史回放，并通过 WebRTC 数据通道与音视频流连接浏览器、Agent、CLI 与 Node 脚本。
seoDescription: 在已发布的 Cohub App 中创建和加入实时房间，通过 SDK 与 CLI 同步在线状态、有序事件和历史回放，并使用 WebRTC 数据通道与音视频流（含 cohub rooms rtc 辅助进程），同时了解容量、限速与常见错误排查。
---

这页说明如何在已发布的 Cohub App 中创建和加入临时实时房间，让浏览器访客、Agent、CLI 与 Node 脚本通过在线状态（presence）和有序事件协同工作，并在需要更低延迟、二进制消息或音视频轨道时启用 WebRTC（`room.rtc()` 与 `cohub rooms rtc`）。

## 房间模型与生命周期

实时房间归属于单个**已发布的 Cohub App**。应用无需自建 WebSocket 或 SFU 媒体服务器，即可在多个参与者之间共享临时状态。

同一个房间可以由三种端共同加入：

- **已发布 App（浏览器）：** 在 App 中调用 `client.app.realtime.createRoom()` 创建房间，或通过 `client.app.realtime.joinRoom({ code })` 加入。
- **CLI / Agent：** 对你有管理权限的 App 执行 `cohub rooms create --app <app>`，或使用 `room.invite()` / `cohub rooms invite <room>` 生成的邀请令牌执行 `cohub rooms join <invite>`。
- **Node 脚本：** 通过 `@neta-art/cohub` 提供的 `client.rooms` 接口持有席位并收发事件。

### 有效期、房间码与容量

| 配置项 | CLI 参数 | SDK 选项 | 允许范围 / 格式 | 默认值 |
| --- | --- | --- | --- | --- |
| 房间有效期 | `--ttl <duration>` | `expiresInSeconds` | `1m` – `24h`（`60` – `86400` 秒） | `2h` |
| 最大参与人数 | `--max <count>` | `maxParticipants` | `2` – `128` | `16` |
| 房间码 | `--code <code>` | `code` | 3–48 位 ASCII 字符（`^[A-Z0-9][A-Z0-9_-]{2,47}$`，自动转大写） | 随机 8 位码 |
| 单用户单席位 | `--seat-per-user` | `seatPerUser` | 布尔值 | `false` |
| 单 App 活跃房间上限 | — | — | 最多 **512** 个活跃房间 | — |

### 席位、在线状态与邀请

- **席位规则：** `seatPerUser` 默认为 `false`，每条连接占一个独立席位（同一用户开两个标签页即两名成员）。开启 `--seat-per-user`（`seatPerUser: true`）后，同一用户在 App 中最多只保留一个席位，新标签页或断线重连会接管原有席位。
- **成员信息：** `room.members`（或 `cohub rooms get <room>`）返回 `participantId`、`joinedAt`、`presence`（JSON 对象，最大 **2 KiB**，传 `null` 可清空）、`kind`（`user`、`agent` 或 `cli`）、可选的 `model`（仅 `agent`），以及房间级不透明标识 `userKey`（同一用户的多个席位共享相同 `userKey`）。
- **保活与过期：** WebSocket 连接使用 **60 秒**租约持续续期；CLI 与 HTTP 席位在多次命令调用间保持有效，直到超过 `--idle` 无调用时长后自动离席（范围 `1m` – `24h`，默认 **`30m`**）。
- **邀请令牌：** 浏览器内调用 `await room.invite()`，或 CLI 执行 `cohub rooms invite <room>` 生成邀请令牌；默认有效期 **10 分钟**（可通过 `--ttl` 在 `1m` – `24h` 内指定）。

## 事件、历史回放与 CLI 工作流

### `publish()` 与 `send()` 的区别

房间通过 WebSocket 提供两种事件发送方式：

- **`publish(type, data)`：** 分配房间内单调递增的全局序号（`sequence`），并写入房间历史以便断线重连后补齐漏掉的事件。历史在房间有效期内最多保留最近 **1,000 条事件**或 **512 KiB**（先到为准），单次历史拉取分页上限为 **200** 条。
- **`send(type, data)`：** 跳过确认回执与历史存储，适合高频瞬时状态广播（丢弃过期帧不影响最终一致性）。

如果某位成员离线期间新事件超过了历史窗口上限，浏览器 SDK 会触发 `room.onOutOfSync()`，`cohub rooms events` 会返回 `truncated: true`，`cohub rooms connect` 会输出 `gap` 记录，提示调用方重新同步全量状态。

事件名须匹配 `^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$` 且不能使用保留前缀；单条事件 JSON 载荷最大 **16 KiB**。

### CLI 命令一览

| 命令 | 说明 |
| --- | --- |
| `cohub rooms create --app <app> [--code <code>] [--ttl 2h] [--max 16] [--seat-per-user] [--json]` | 为你管理的 App 创建房间，并输出房间码、打开链接与初始邀请 |
| `cohub rooms join <invite> [--presence <json>] [--idle 30m] [--json]` | 使用邀请令牌入席，并可选设置 JSON 在线状态 |
| `cohub rooms get <room> [--json]` | 查看房间码、当前序号、过期时间、成员列表与当前席位 |
| `cohub rooms events <room> [--after <seq>] [--type <pattern>] [--wait <duration>] [--follow] [--limit <count>] [--json]` | 按从旧到新顺序读取已发布事件；`--type` 支持 `*` 通配且可重复；`--wait` 会阻塞直到其他成员发布新事件 |
| `cohub rooms publish <room> <type> [data]` | 向房间广播 JSON 事件（`data` 传 `-` 时从 stdin 读取） |
| `cohub rooms presence <room> <json>` | 更新个人在线状态 JSON（传 `null` 清空） |
| `cohub rooms invite <room> [--ttl 10m] [--json]` | 基于当前席位签发新的房间邀请令牌 |
| `cohub rooms connect <room> [--after <seq>] [--input] [--json]` | 通过 WebSocket 持续流式订阅事件、成员变更与状态；断开连接后席位仍保留 |
| `cohub rooms rtc <room> [options]` | 通过 `cohub-rtc` 辅助进程收发 WebRTC 数据通道与音视频流 |
| `cohub rooms leave <room> [--json]` | 立即释放当前席位 |

### Agent 等待唤醒模式

Agent 或自动化脚本无需在多轮对话之间保持长连接，可以入席后按事件类型阻塞等待，收到消息后再唤醒并回发事件：

```bash
cohub rooms join <invite> --presence '{"name":"Guide"}'
cohub rooms events <room> --after <sequence> --type 'chat.*' --wait 10m
cohub rooms publish <room> chat.message '{"text":"Hello"}'
```

若需要双向实时长连接流，可运行 `cohub rooms connect <room> --input --json`。标准输入每行传入一条 NDJSON 指令（单行上限 **20 KiB**），支持三种操作：

```json
{"op":"publish","type":"chat.message","data":{"text":"Hello"}}
{"op":"send","type":"cursor.move","data":{"x":120,"y":84}}
{"op":"presence","presence":{"status":"typing"}}
```

## WebRTC 数据通道与音视频（RTC）

当房间需要比 WebSocket 更低的传输延迟、二进制载荷，或需要传输音视频轨道时，可在已有房间席位上启用 WebRTC。

### `room.publish()` 与 `room.rtc()` 对比

| 特性 | `room.publish()` | `room.rtc()` / `cohub rooms rtc` |
| --- | --- | --- |
| 排序保证 | 房间级全局递增序号 | 按发送者与通道保序 |
| 投递策略 | 连接期间可靠投递 | `reliable`（默认）或 `latest`（丢弃旧包） |
| 载荷格式与上限 | JSON，最大 **16 KiB** | JSON 或二进制（`ArrayBuffer`），最大 **64 KiB** |
| 历史与回放 | 保留最近 **1,000 条 / 512 KiB** | 不落盘、不回放 |
| 音视频轨道 | 不支持 | 支持音频与视频轨道（视频可选 Simulcast） |
| 支持环境 | 浏览器、Node、CLI | 浏览器 SDK（`room.rtc()`）与 CLI（`cohub rooms rtc`） |

### 浏览器端（`room.rtc()`）

```ts
const rtc = await room.rtc();

// 低延迟数据通道
const cursor = rtc.channel("cursor", { delivery: "latest" });
cursor.send({ x: 120, y: 84 });
cursor.onMessage(({ from, data }) => moveCursor(from, data));

// 发布本地音视频轨道
const { mic, cam } = await rtc.publish({
  mic: audioTrack,
  cam: { track: videoTrack, simulcast: true },
});
rtc.onTracksChanged((tracks) => renderTracks(tracks));
await cam.replace(otherCameraTrack);
await mic.stop();
```

- **通道与轨道配额：** 每位成员最多可打开 **16** 条数据通道、发布 **4** 条媒体轨道（`audio` 或 `video`）。通道名和轨道名须匹配 `^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$`，且不能以 `cohub.` 开头。
- **订阅筛选与 Simulcast：** 每位接收端最多同时订阅 **512** 条数据通道与 **16** 条远端媒体轨道。可通过 `rtc.select((candidate) => ...)`（传 `null` 接收全部）按需筛选远端轨道，通过 `rtc.candidates` 查看候选轨道，并用 `remote.setQuality("high" | "medium" | "low")` 切换 Simulcast 分辨率层级（`high` 为 1× 原始分辨率，`medium` 为 2× 降采样，`low` 为 4× 降采样）。

### CLI 与 Agent 媒体流（`cohub rooms rtc`）

`cohub rooms rtc <room>` 会拉起基于 Go/Pion 的 `cohub-rtc` 辅助进程：CLI 自身保留鉴权、席位管理与 WebSocket 信令，并通过受限的 NDJSON 控制管道与辅助进程通信；WebRTC 连接、DataChannel 与音视频媒体读写则由 `cohub-rtc` 直接通过文件或标准输入输出完成，不经过 Base64 JSON 编码。

```bash
# 打开可靠数据通道，并从 stdin 读取 NDJSON 发送数据
cohub rooms rtc <room> --channel telemetry --delivery reliable --data-input -

# 推流原始 PCM 音频，并将收到的 RTP 帧写入本地目录
cohub rooms rtc <room> --audio ./clip.pcm --audio-format pcm --rate 48000 --channels 1 --output ./received
```

常用参数：

- **数据通道：** `--channel <name>`、`--delivery reliable|latest`（默认 `reliable`）、`--data-input <path|->`。
- **音频输入：** `--audio <path|->`、`--audio-format pcm|opus`（默认 `pcm`；`opus` 需 Ogg 容器）、`--rate <hz>`（默认 `48000`）、`--channels <count>`（默认 `1`）。
- **视频输入：** `--video <path|->`、`--video-format i420|vp8`（默认 `i420`；`vp8` 需 IVF 容器）、`--size <widthxheight>`、`--fps <rate>`（默认 `30`）。
- **媒体接收：** `--output <directory|->`（写入目录内独立 `.rtc` 文件，或向 stdout 输出二进制流；使用 `--output -` 时状态 JSON 改输出到 stderr）、`--receive-format rtp|raw`（默认 `rtp`）、`--receive-size <widthxheight>`（解码为 I420 时的目标尺寸，默认 `640x360`）、`--max-bytes <bytes>`（默认 `1073741824`，`0` 表示不限制）、`--participant <id>`。
- **辅助进程覆盖：** `--helper <path>` 指定本地 `cohub-rtc` 二进制；环境变量 `COHUB_RTC_VERSION` 与 `COHUB_RTC_CDN_BASE_URL` 控制自动下载的版本与源地址。

## 边界与常见错误

### 协议与容量限制

- **房间配额：** 有效期 `1m` – `24h`（默认 `2h`）；人数 `2` – `128`（默认 `16`）；单个 App 最多 **512** 个活跃房间；房间事件速率上限 **2,000**（超限返回 `RATE_LIMITED`）。
- **载荷与历史：** 房间事件 JSON 载荷 ≤ **16 KiB**；`presence` ≤ **2 KiB**；历史窗口 ≤ **1,000** 条或 **512 KiB**（单页拉取上限 **200** 条）。
- **CLI 流式限制：** `cohub rooms connect --input` 单行输入上限 **20 KiB**，stdout 缓冲超过 **1 MiB** 时主动断开。`cohub rooms rtc` 中 `--audio`、`--video`、`--data-input` 最多只能有**一个**使用 `-`（stdin），且使用 `--data-input` 必须同时指定 `--channel`。
- **RTC 信令与配额：** SDP 上限 **64 KiB**（信令 HTTP 请求体超过 `64 KiB + 16 KiB` 返回 `RTC_BAD_REQUEST` / HTTP `413`）；DataChannel 单条消息 ≤ **64 KiB**；单成员最多 **16** 条数据通道与 **4** 条媒体轨道；单接收端最多 **512** 个数据订阅与 **16** 个媒体订阅；信令速率上限 **10 次/秒**、会话打开上限 **2 次/秒**（批处理上限 **64**）。RTC 会话关闭原因包括 `closed`、`replaced`、`stale`、`expired`。

### 常见错误与排查

| 错误码 / 现象 | 原因 | 处理方式 |
| --- | --- | --- |
| `ROOM_NOT_FOUND` / `ROOM_EXPIRED` | 房间已过期或已失效。 | 重新创建房间或申请新的邀请令牌。 |
| `ROOM_FULL` | 房间当前席位达到 `maxParticipants`。 | 等待空闲席位过期、在多标签页场景开启 `--seat-per-user`，或建房时调高 `--max`（最高 `128`）。 |
| `PAYLOAD_TOO_LARGE` / `INVALID_EVENT` / `RESERVED_EVENT` | 事件 JSON 超过 16 KiB，或事件名不满足 `^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$` / 使用了保留前缀。 | 精简载荷（大消息或二进制改走上限 64 KiB 的 RTC 数据通道），并改用合规的非保留事件名。 |
| `RATE_LIMITED` | 房间事件频率超过速率上限（2,000）。 | 合并高频事件，或将光标/高频状态迁移到 `room.send()` 或 `latest` 策略的 RTC 数据通道。 |
| `RTC_UNSUPPORTED` / `RTC_UNAVAILABLE` | 当前运行环境不支持 WebRTC，或服务端未启用 RTC 中继。 | 捕获 `AppRtcError` 并降级回 `room.publish()` / `room.send()`。 |
| `RTC_SESSION_NOT_FOUND` / `STALE` / `LIMIT_EXCEEDED` / `NAME_TAKEN` | RTC 会话已过期或被替代、触达通道/轨道/速率上限，或发布名冲突。 | 监听 `onStateChange()` 重建会话、控制单成员发布数量，并确保通道/轨道名唯一且不以 `cohub.` 开头。 |

## 下一步

- [App 开发](/zh/docs/developers/apps) — SDK 初始化、Bridge/Broker 运行时上下文、权限、工作区界面与 App Actions
- [Apps](/zh/docs/create/apps) — 发布、版本管理与分享承载实时房间的 Cohub App
- [CLI](/zh/docs/developers/cli) — `cohub` 完整命令行参考
- [SDK](/zh/docs/developers/sdk) — 在浏览器 App 与 Node 脚本中使用 `@neta-art/cohub`
