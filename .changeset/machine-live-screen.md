---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

`machines.connectDisplay()` opens a live view of your machine's screen: the picture starts at once through the relay, moves to WebRTC video (direct where the networks allow it), and falls back to the relay when video is lost. Update Cohub on the computer to use it. `machines.connectDisplay()` 可打开机器屏幕的实时画面：先经中继立即出图，再切换为 WebRTC 视频（网络允许时直连），视频中断时自动退回中继。需要在那台电脑上更新 Cohub。
