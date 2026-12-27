---
title: 画板
description: 在 Cohub Space 中通过网页编辑器和 cohub boards CLI 创建、协作编辑、制作动画与交互脚本、同步回放、导出图片或 MP4，并将画板发布为版本化 App。
seoDescription: 在 Cohub Space 中用网页编辑器与 cohub boards CLI 创建、以 JSON Merge Patch 协作编辑、制作动画轨道与交互脚本、同步回放、导出 PNG 或 MP4，并将 .board 文件发布为可交互的画板 App。
---

这页说明如何在 Cohub Space 中使用网页编辑器与 `cohub boards` CLI 创建 `.board` 画板文档、以 JSON Merge Patch 进行版本化协作编辑、编排动画与脚本、让所有观看者同步回放、导出静态图片或 MP4 视频，以及将画板发布为独立的画板 App。

## `.board` 文件、数据模型与元素类型

每个画板是一份按 Board ID 寻址的版本化文档，内部由三组数据构成：

- **`board`** — 文档级设置：标题、背景（`color`、`image`、`pattern`）、网格（`size`、`snap`）、主题覆盖与画板级脚本（`scripts`）。
- **`items`** — 以 ID 为键的无限画布元素映射表。
- **`animations`** — 具名动画时间轴，包含属性轨道、暂停标记与可选镜头轨道。

在 100% 缩放下，1 个画板单位等于 1 个 CSS 像素；旋转角度使用度数，时间单位为毫秒；子元素坐标相对于所属 `parent` 画框（无父级时为世界坐标）。运行 `cohub boards schema` 可查看默认排版比例（`960×540` 页面画框、`480` 媒体长边、`56/40/24/16` 标题与正文字号）及各字段完整定义。

### 归属 Space 与 `.board` 链接文件

创建画板的 Space 是它的归属 Space（`spaceId`）：相对文件路径与脚本模块都在此解析，该 Space 成员拥有对应的查看与编辑权限。`/workspace` 中的 `.board` 文件只是保存 Board ID 的轻量链接——复制该文件会指向同一块画板，删除 `.board` 文件不会删除画板本体，把文件链接到其他 Space 也不会自动授予访问权限。

### 元素类型

| 类型 | 主要 `props` 与行为 |
| --- | --- |
| `frame` | 分组容器或演示页面（`label`、`clip`、`decoration`：`frame` 或 `none`，`contentDecoration`：`card` 或 `none`）。无边框（`decoration: "none"`）且带 `label` 的画框可作为演示页面使用。 |
| `text` | 文本元素（`text`、`fontSize`、`fontWeight`、`font`、`align`、`lineHeight`、`width`），支持渐进显现（`reveal`、`revealBy`：`char`/`word`/`line`、`revealMotion`：`cut`/`fade`/`rise`）。 |
| `shape` | 几何图形（`geometry`：`rectangle`、`rounded`、`ellipse`、`diamond`、`triangle`、`path`），支持自定义 SVG `path` 与内嵌文本。 |
| `draw` | 手绘笔迹，使用相对于 `position` 的 `points`（`{x, y, p}`）数组表示。 |
| `arrow` | 连接箭头（`start`、`end` 可为世界坐标点或 `{ "item": id, "anchor"?, "port"? }`），支持 `route`、`bend`、`waypoints`、两端箭头样式与 `label`。 |
| `image`、`video`、`audio`、`file` | 指向 Space 相对路径或公开 HTTP(S) URL（`src`）的媒体与文件卡片，支持图片 `crop`、缓存的 `snapshot` 信息及音视频 `time`/`volume`。`.glb`/`.gltf`/`.stl` 3D 模型渲染为可交互卡片，可通过 `props.model.view` 与 **设为封面视角** 固定封面。 |
| `task` | 展示单个 Cohub Task 运行状态的实时卡片（`taskRunId`），由服务端维护 `props.snapshot`（状态、提示词与最多 6 项结果）。 |
| `session` | 展示 Space Chat 状态的实时卡片（`sessionId`），同样由服务端维护 `props.snapshot`。 |
| `effect` | 程序化粒子与视觉特效（`kind`：`particles`、`trail`、`impact`、`flash`、`glow`），可配置形状与配色。 |
| `custom` | 空白宿主元素，绘制内容与场景完全由挂载的 `script` 提供。 |
| `vendor.kind` | 带命名空间的扩展类型（如 `acme.order`），通过 SDK 的 `defineBoardItem` 注册；附带 `preview` 字段后，未安装该扩展的客户端也能以卡片形式显示。 |

## 读取与基于 JSON Merge Patch 的协作编辑

`cohub boards apply` 是唯一的写入命令。每次写入都以 JSON Merge Patch 事务提交：写出的字段会合并进文档，值为 `null` 表示删除该键，未提及的字段保持不变。每笔事务都会记录修改前后的状态，方便后续查看差异、回放与回滚。

### 创建、查阅 Schema 与范例、按需读取

```bash
# 查看字段 Schema 与内置起步模板（diagram、slides、custom、rain、arena）
cohub boards schema
cohub boards schema frame
cohub boards examples slides > slides.json

# 基于初始文档创建新画板
cohub boards create slides.board --title "Q4 Review" -i slides.json

# 读取整份画板、指定分区、单个画框子树，或某版本之后的增量变更
cohub boards get slides.board
cohub boards get slides.board --only board,playback
cohub boards get slides.board --within s2
cohub boards get slides.board --since 12
```

### 安全提交补丁、对比版本与恢复历史

```bash
# 仅校验补丁而不写入
cohub boards apply slides.board -i patch.json --dry-run

# 使用乐观并发校验与幂等重试 ID 写入
cohub boards apply slides.board -i patch.json --base-version 12 --mutation-id patch-01

# 删除元素的同时级联清理子元素与对应动画轨道
cohub boards apply slides.board '{"items":{"old_card":null}}' --cascade

# 在执行 --replace 之前按元素逐字段对比版本差异
cohub boards diff slides.board --from 10 --to 14

# 查看版本历史，或将旧版本作为新一次写入恢复
cohub boards history slides.board --limit 20
cohub boards history slides.board --restore 12
```

### 排版检查、页面顺序、本地模拟与性能分析

```bash
# 按阅读顺序（自上而下、自左向右）列出顶层演示画框
cohub boards frames slides.board

# 检查整段动画：文字被镜头裁切、意外跳变、循环接缝、频闪与低对比度
cohub boards inspect slides.board --animation lecture

# 测量指定时刻的元素边界
cohub boards inspect slides.board --animation lecture --at 0:20s:1s --json

# 在本地用输入步骤模拟运行脚本并截图（不写回画板）
cohub boards simulate game.board -i steps.json --mode play --viewport 390x844 --pointer coarse --camera -o phone.png

# 用无头 Chrome 测试渲染耗时与预算（默认 1600x900、5 帧、3 轮）
cohub boards profile game.board --size 1600x900 --frames 5 --rounds 3 --budget 60s
```

`inspect` 返回的排版提示只做参考，不会阻止保存。在网页编辑器里，选中元素后可以使用 **铺满画框** 将其按比例缩放覆盖父画框。

## 动画、预设与画板脚本

### 动画轨道、预设、素材排布、路径与章节编排

动画轨道按 JSON 路径驱动任意数值、颜色、可见性或镜头属性（如 `position.x`、`opacity`、`style.filter.blur`、`props.time`）。CLI 提供四个只输出补丁、不直接改文档的辅助命令，可通过管道交给 `cohub boards apply -i -`：

- **`preset <name>`** — 为目标元素生成内置动效轨道（`fade-in`、`fade-out`、`rise`、`drop`、`pop`、`deal`、`draw`、`type`、`pulse`、`float`、`shake`、`spin`、`flip`、`lift`、`land`、`toss`、`sway`、`wave`、`curl`），支持 `--targets`、`--animation`、`--at`、`--stagger`、`--duration` 与 `--ease`。
- **`place`** — 把元素或子动画作为片段排入时间轴（自动生成 `visible` 与 `props.time`/`time` 轨道），默认首尾相接，加 `--together` 同时出现，支持 `--at`、`--duration`、`--from`、`--rate`。
- **`path <target>`** — 将 JSON 折线（`points`、`duration` 及可选 `at`、`samples`、`orient`）采样为平滑位移轨道（开启 `orient` 时同步生成朝向旋转）。
- **`sequence`** — 将 `chapters` JSON 列表（每章指定 `animation`，可选 `frame`、`gap`、`pause`、`label`）编译成一条主演示动画。重新编译时会根据章节重建主动画的全部轨道。

```bash
# 为三张卡片生成错峰上升动效并写入 intro 动画
cohub boards preset rise --targets a,b,c --animation intro --stagger 120ms \
  | cohub boards apply slides.board -i -

# 将多个片段首尾相接排入时间轴
cohub boards place cut.board --animation cut --targets intro,talk,outro \
  | cohub boards apply cut.board -i -

# 按折线生成平滑移动路径并自动朝向前进方向
echo '{"points":[{"x":0,"y":0},{"x":400,"y":120},{"x":800,"y":0}],"duration":2000,"orient":true}' \
  | cohub boards path ship -i -

# 将分章动画编排为一条主时间轴
cohub boards sequence lesson.board --animation lecture -i chapters.json \
  | cohub boards apply lesson.board -i -
```

### 画板脚本与多端 `broadcast()`

脚本可以挂在单个元素上（`script` 字段，包括 `custom` 元素），也可以挂在画板顶层（`board.scripts`，用于覆盖整个画布的天气、光照或 HUD 控件）。脚本文件是存放在画板归属 Space 内的 `.js`/`.mjs` 模块，在编辑器、浏览/试玩模式以及基于浏览器的导出中都会运行。

- **模式限定（`script.modes`）：** 可将脚本限定在 `edit`、`play`、`view`、`export` 中的指定模式运行。小游戏或互动演示通常设为 `["play", "view", "export"]`，编辑时不干扰排版，切换模式时自动启停。需要给观看者调节的参数会显示在工具栏的 **互动设置** 面板中。
- **自定义交互热区（`ctx.hitRegions()`）：** Canvas 脚本可在世界层或屏幕层声明可点击、可拖拽的热区（`{ target: "self" }`、`{ item: "local-id" }` 或局部矩形）。
- **观看者间实时广播（`ctx.broadcast()`）：** 向所有在线观看者的同一脚本实例发送自定义事件（包括发送者自己，发送者收到时 `peer` 为 `null`，其他观看者收到 `{ id, actorId, name, color }`）。单条载荷为不超过 1024 字符的 JSON，每名观看者约每秒限发 10 条；页面处于后台或稍后加入的观看者不会收到历史广播。
- **只读保护：** 在只读视图或已发布 App 中，脚本不能直接写回共享画板（`ctx.capabilities.has("board.commit")` 为 `false`）。需要随文档持久化的状态应写入元素 `metadata`，`ctx.state` 仅保留在当前会话内存中。

## 共享回放

通过 CLI 控制所有在线观看者的同步播放状态：

```bash
# 为所有观看者启动播放，并等待各端预加载首帧（最长 5 秒）
cohub boards play slides.board lecture --at 2.5s --speed 1.5 --preroll

# 暂停、继续、跳转到指定时间、跨过暂停标记或停止
cohub boards pause slides.board
cohub boards resume slides.board
cohub boards seek slides.board 12.5s --preroll
cohub boards next slides.board
cohub boards stop slides.board

# 查看在线观看者的预加载与静音状态（监听约 2.5 秒）
cohub boards viewers slides.board

# 实时监听文档改动与播放状态变化
cohub boards watch slides.board --json
```

`--preroll [max]` 会在首帧短暂停留，直到所有在线屏幕完成可见资源和随后 1 秒音频的预加载（默认且上限为 `5s`）。`--speed` 最高支持 `4` 倍速，`--seed` 可让程序化特效在各观看端保持一致。

## 导出图片与 MP4 视频

使用 `cohub boards export` 渲染单张静态图、帧序列或 MP4/WebM 视频（按输出文件后缀自动选择 `png`、`jpeg`、`webp`、`mp4` 或 `webm`，也可用 `--format` 显式指定）：

```bash
# 导出整块画板，或把单个画框按页面导出（不含画框外框与标题）
cohub boards export slides.board -o slides.png
cohub boards export slides.board --frame s2 -o slide-2.png

# 用固定镜头（中心 x,y、缩放、可选俯仰与偏航）导出，不改动文档
cohub boards export map.board --view 1300,3400,0.7,35 -o tower.png

# 把多个时刻拼成一张图，或在不保存的情况下预览改动
cohub boards export slides.board --animation lecture --at 0:20s:2s --camera --sheet -o sheet.png
cohub boards export slides.board --patch '{"items":{"title":{"style":{"fill":"blue"}}}}' -o blue.png

# 导出帧序列，或在 Space Sandbox 内异步渲染 24 fps MP4（--async）
cohub boards export slides.board --animation lecture --at 0:6s:40ms -o frames/%04d.png
cohub boards export slides.board --animation intro --at 0:20s --fps 24 -o intro.mp4 --async

# 回放录制的脚本输入或模拟步骤并连同屏幕层 HUD 导出视频
cohub boards export game.board --inputs takes/level-1.json --camera --screen --at 0:8s --fps 30 -o take.mp4
```

导出时的关键机制：

- **渲染器选择（`--renderer`）：** 默认 `auto` 在 Node 中渲染普通画板；只要画板包含脚本、`depth` 抬升元素、3D 模型或倾斜/旋转镜头，就会自动切到无头 Chrome 渲染。`--renderer canvas` 强制使用 Node（会拒绝含脚本的画板）；`--renderer gpu` 强制使用浏览器。
- **网页端导出视频：** 在网页编辑器打开 **导出…** 对话框选择视频与 **导出视频** 时，会在当前 Space 内以 25 fps 调用 `cohub boards export`，自动将奇数宽高补齐 1 像素以满足 H.264 要求，并将生成的 MP4 保存在 `.board` 文件同级目录（需要该 Space 的命令执行权限）。
- **带脚本的导出：** 脚本会收到对应导出区域的 `viewchange` 事件，且导出期间无法访问网络或硬件设备。需要保留脚本绘制的 HUD 或按钮屏幕层时传入 `--screen`；覆盖已有输出文件需加 `--force`。脚本以镜头场景（`scene(items, { space: "screen", shot: true })`）绘制的字幕，在所有跟随镜头的导出中都会保留。

## 发布为画板 App

Space 中的任意 `.board` 文件都可以发布为带版本管理的 **画板 App**，生成公开或限定权限的访问链接——关于 Slug、可见性、版本管理与发布步骤，请参见 [Apps](/zh/docs/create/apps)。

画板发布为 App 后的行为特点：

- **自动打包 Space 依赖：** 发布时会把 Space 内的媒体文件、脚本模块、扩展元素的 `preview` 资源以及 glTF 附属缓冲/纹理固化到不可变的发布产物中，同时把外部 HTTP(S) 链接登记在 `externalUrls` 里。远程 URL 保持实时拉取，不会被打包固化。
- **试玩模式与独立副本：** 已发布的画板 App 默认在 **试玩**（`play`）模式下打开。每位访客都会获得自己独立的交互副本——拖拽未锁定元素会移动它，拖拽空白处平移画布，脚本热区响应点击与拖拽。不希望访客移动的元素请提前锁定。
- **按版本本地保存：** 访客在页面中的交互改动只保存在各自浏览器本地，并按 App 发布版本隔离。发布新版本后，访客会从新版初始状态重新开始；访客也可以随时点击 **重置** 恢复到该版本的发布状态。
- **定位直达链接：** 可通过 URL 片段直接定位到元素、视角或动画时刻（`#focus=<itemId>`、`#view=<x>,<y>,<zoom>`、`#play=<animationId>&t=<ms>`，或 `#focus=<frame>&present` 直接进入演示模式），也可在查看器里点 **复制当前视图链接** 一键生成。

## 边界与常见报错

- **`--base-version` 版本过期冲突：** 如果其他协作者或 Agent 在版本 `<n>` 之后修改过画板，`cohub boards apply --base-version <n>` 会失败。请先运行 `cohub boards diff <board> --from <n>` 查看并发改动再重试。
- **非空画板执行 `--replace` 必须带 `--base-version`：** 对已有元素的画板运行 `apply --replace` 时若未提供 `--base-version` 会直接拒绝，避免误覆盖他人正在进行的修改。
- **未加 `--cascade` 无法删除仍被引用的元素：** 当元素仍有子元素或动画轨道指向它时，仅将其设为 `null` 会报错并列出引用项；加 `--cascade` 可连同子元素和相关轨道一起删除（连在被删元素上的箭头会自动回退为世界坐标点）。
- **删除 `.board` 文件不会删除画板本体：** 移除 `.board` 文件只解除 Space 中的链接，原画板文档仍按 Board ID 保留。
- **导出限制与常见失败：**
  - 无头 Chrome 单帧像素上限为 **1600 万像素**（超出时会自动降低 `--scale` 并给出警告）；单帧渲染超过 `--timeout`（默认 `2m`）会超时终止，并报告仍在运行的脚本。
  - 导出视频要求宿主机可用 `ffmpeg` 且时间点均匀间隔；`--camera` 与固定区域参数（`--frame`、`--items`、`--rect`）互斥。
  - `--renderer canvas` 拒绝含脚本的画板；缺少 WebGL 时，抬升元素会按平面绘制、3D 模型会回退为封面卡片。
  - 目标路径已存在文件时必须传 `--force` 才能覆盖。
- **远程媒体 CORS 与可变性：** 远程 HTTP(S) 图片与视频缩略图必须支持匿名 CORS 才能正常绘制与导出；发布 App 时远程 URL 不会被静态快照保存。
- **脚本与 `broadcast()` 限制：** 导出环境禁止访问网络与外设。`ctx.broadcast()` 单条上限 1024 字符 JSON，单观看者约每秒限发 10 条，且不会投递给隐藏标签页或后加入的观看者。只读模式下无法提交写回（`ctx.capabilities.has("board.commit")` 为 `false`）。
- **`sequence` 章节约束：** `cohub boards sequence` 要求各章使用互不相同的手动动画，且不能包含嵌套时间轨道或共享的叠加目标；每次重新编译会替换主动画的原有轨道（镜头移动请保留在各章内部）。
- **`task` 元素报 `TASK_FORBIDDEN`：** 若写入的 `taskRunId` 对应作者无权查看的任务运行，服务端会返回 `TASK_FORBIDDEN`。

## 下一步

- [Apps](/zh/docs/create/apps) — 将 `.board` 文件发布为版本化 App 并管理链接与可见性
- [Files 与 Sandbox](/zh/docs/workspace/files-and-sandbox) — 在 `/workspace` 中组织媒体、脚本与 `.board` 链接文件
- [Saves](/zh/docs/workspace/saves) — 创建 Space 存档并通过 `--checkpoint` 读取历史存档中的画板
- [CLI](/zh/docs/developers/cli) — 完整 `cohub` 命令行安装、登录与通用参数参考
- [SDK](/zh/docs/developers/sdk) — 在 `@neta-art/cohub` 中编程同步、对比版本、检查排版、扩展元素类型与渲染画板
