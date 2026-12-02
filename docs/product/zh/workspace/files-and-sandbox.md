---
title: Files 与 Sandbox
description: 把 Space 工作区、Sandbox 运行时、端口和预览当作持久的项目表面。
seoDescription: Space 的 Files 是持久状态，Sandbox 负责执行和预览这些文件。包括浏览、编辑与上传文件的方法，哪些内容适合放进文件，端口预览与休眠规格，本地目录挂作 Runtime，以及虚拟屏幕、手机屏幕共享和游戏开发镜像。
---

Files 是 Space 的持久状态。Sandbox 是这些文件可被执行与预览的地方。

## 工作区文件

每个 Space 都有工作区文件系统。

你可以：

- 浏览目录树
- 打开并编辑文本文件
- 上传本地文件或目录
- 创建文件夹
- 删除或移动路径
- 对照最近 Save 查看待提交变更

Agent 使用同一工作区。重要变更应落在文件里，而不只存在于 Chat 文本。

## 什么适合放进文件

适合：

- 应用源码
- 项目文档与笔记
- 想保留的生成资产
- Agent 应重复运行的脚本
- Apps 的发布目标

避免把 Chat 历史当成唯一事实来源。

## Sandbox

Sandbox 是 Space 背后的运行时。

它提供：

- Agent 工具与你的命令所需的进程执行
- 实时预览的端口暴露
- 与其他 Spaces 的隔离

你通常会在这些时刻感知它：

- 安装依赖
- 启动 dev server
- 出现可预览端口
- 空闲后休眠，或配置变更后需要重启

### 规格与休眠

Space settings 可能包含：

- Sandbox 规格 / 尺寸
- 自动销毁或空闲休眠策略

更大规格可能需要更高套餐。部分设置变更后需要重启 Sandbox。

## 端口与实时预览

当进程监听受支持的公开端口时，Cohub 可以预览它。

适合端口预览的情况：

- 正在运行 dev server
- 结果是应用，而不是静态文件
- 想把该端口发布为 live App

静态 HTML 通常可直接作为文件预览，不必长期跑进程。

## Files 与 Chat 一起用

Cohub 的强模式是分屏协作：

1. 让 Agent 修改工作区
2. 打开受影响文件
3. 验证预览
4. 用更精确的 follow-up 继续 Chat

明确指向路径。「更新 `src/page.tsx`」比「修一下页面」更好。

## 上传

当 Agent 需要本地材料时上传：

- 设计参考
- CSV / JSON 输入
- 已有项目归档或源码目录
- 媒体资产

上传后，告诉 Agent 文件落在哪里。

## Diffs 与 Saves

待处理工作区变更可与最近 Save 比较。

用 diffs 来：

- 在下一条 prompt 前审查 Agent 修改
- 决定是否 Save
- 发现意外删除

Save 会冻结当前里程碑。详见 [Saves](/zh/docs/workspace/saves)。

## 本地目录作为 Runtime

进阶场景下，CLI 可把本地目录挂为 Space Runtime：

```bash
# 第一次创建并记住该目录的 Space，之后自动复用
cohub runtime up ./my-project
```

绑定按目录、账号和环境隔离，保存在 `~/.config/cohub/runtime-spaces.json`。
这适合让 Cohub Agents 直接面对本地工作树。详见 [CLI](/zh/docs/developers/cli)。

## 共享手机屏幕

当 Cohub Android 应用为某个 Space 提供服务时，还可以把手机屏幕共享给它。在手机上打开该 Space 的 Runtime 菜单，选择「共享屏幕」；
每次共享 Android 都会请求授权。之后，Builder 和 Host 可以在 Web 或其他设备上通过「屏幕 → 查看」实时看到手机屏幕，
Space 的 Agent 也可以对它截图、读取屏幕上的控件。屏幕旁的头像表示谁正在查看，带圆环的人可以操作。

如果希望人和 Agent 能在手机上点按、滑动和输入，选择「允许控制」，并在无障碍设置中启用 Cohub。控制只在共享屏幕期间生效。
人一操作屏幕，正在操作的 Agent 就会暂停，重新看一眼屏幕再继续。你可以随时在 Runtime 菜单或通知中停止共享。

## 虚拟屏幕

云端沙箱可以运行一块虚拟屏幕。在 Space 顶部点屏幕按钮，选择「启动虚拟屏幕」：此后沙箱里启动的程序（比如 Agent 打开的浏览器）都会显示在上面，
你可以实时查看和操作。在同一处即可停止；沙箱停止时它也会结束。早于此功能创建的沙箱，需要在 Space 设置中「重启 Sandbox」以更新。

想看 Agent 在浏览器里干活、并在需要时接手（比如登录），就让它使用虚拟屏幕，从它给的链接打开屏幕，自己输入即可。你输入的内容只会进入屏幕，不会进入对话。

## 在手机上操作屏幕

在手机或平板上，单指直接操作屏幕：像在屏幕本身上一样点按、拖动和长按。双指捏合缩放、拖动移动视野；操作电脑屏幕时，拖到边缘后继续拖动会滚动屏幕，双指轻点为右键。在屏幕顶部开启「触控板模式」后，手指改为操作鼠标：移动光标，轻点即单击，轻点后接着拖动即拖拽。

点按文本框会自动弹出键盘，文本框失去焦点时自动收起。这需要屏幕能报告文本框：Android 手机、已在「辅助功能」中授权的 Mac、Windows，以及支持无障碍的 Linux 应用。其他情况下，或浏览器没有弹出键盘时，点顶部的键盘按钮或「显示键盘」即可。输入法、自动纠错和语音输入都能正常使用。键盘上方的按键栏提供 Esc、Tab、方向键、功能键和修饰键：点一次 Ctrl 只作用于下一个按键，点两次则保持按下。

## 游戏开发环境

部署提供游戏镜像时，可以在「Space 设置 → Sandbox → 开发环境」中选择。游戏镜像包含 Godot、Blender 和 CPU 软件渲染工具，不提供 GPU。计算规格仍受 Space 所有者的套餐限制。两种镜像均包含 NumPy。Blender 使用 Cycles 渲染时，设置 `scene.cycles.device = 'CPU'` 和 `scene.cycles.use_denoising = False`：当前构建不包含 OpenImageDenoise。

项目和 mod 可以通过 `.cohub/sandbox.json` 推荐环境：

```json
{ "version": 1, "image": "game", "spec": "boost" }
```

Space 的显式设置优先于项目文件，项目文件优先于已启用的 mod；多个 mod 按配置顺序依次覆盖。选择「跟随配置」移除镜像覆盖，选择「使用配置中的计算规格偏好」移除规格覆盖。已有 Space 保留原先保存的规格。mod 的变更需要先保存为 Save，才会被使用。

环境变更在下次创建或重启 sandbox 时生效，编辑文件不会打断运行中的任务。偏好暂不可用时，系统使用可用环境并保留原始请求。「配置详情」可查看请求、可用和运行配置，以及来源和限制原因。文件无效时，需要修复文件，或显式选择镜像和计算规格后再重启。工作区文件继续保存在持久化存储中；工作区以外的临时软件安装不会随容器替换保留。云端环境选择不会改变本地 sandbox。

## 实用建议

- 把可发布输出放在稳定路径
- 不要把密钥放进可能发布的工作区文件
- 若 UI 提示，重要运行时 / 配置变更后重启 Sandbox
- 预览看起来过期时，确认进程仍在运行、端口仍正确

## 相关

- [Chats](/zh/docs/workspace/chats)
- [Saves](/zh/docs/workspace/saves)
- [Apps](/zh/docs/create/apps)
- [独立开发者 AI 工作台](/zh/use-cases/indie-developer-ai-workspace) —— 把 Sandbox 当作一个人用的云电脑
- [Replit Agent 替代](/zh/compare/replit-agent-alternative) —— Sandbox 的对比
