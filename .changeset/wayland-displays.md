---
"@neta-art/cohub": patch
"@neta-art/cohub-cli": minor
---

Linux computers on GNOME, niri, Sway, Hyprland and other wlroots-style Wayland compositors can share their screen for screenshots, live video, mouse and keyboard input. GNOME asks once on the computer’s own screen. `--display wayland[:output]` picks a monitor elsewhere. When a machine's screen cannot be reached, the error now says why. 使用 GNOME、niri、Sway、Hyprland 等 Wayland 桌面的 Linux 电脑现在可以共享屏幕，支持截图、实时画面、鼠标和键盘输入。GNOME 会在电脑屏幕上询问一次；其他合成器可用 `--display wayland[:output]` 指定显示器。无法访问机器屏幕时，错误信息会说明原因。
