---
"@neta-art/cohub": patch
"@neta-art/cohub-cli": minor
---

Linux computers on niri, Sway, Hyprland and other wlroots-style Wayland compositors can share their screen for screenshots, mouse and keyboard input; live video is not available there yet. `--display wayland[:output]` picks a monitor. When a machine's screen cannot be reached, the error now says why. 使用 niri、Sway、Hyprland 等 Wayland 合成器的 Linux 电脑现在可以共享屏幕，支持截图、鼠标和键盘输入，暂不支持实时画面。`--display wayland[:output]` 可指定显示器。无法访问机器屏幕时，错误信息会说明原因。
