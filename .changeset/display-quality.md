---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

A shared screen holds up better on a slow connection: it now lowers the frame rate and then the resolution before it breaks into blocks, and a picture that stops moving turns sharp. The viewer has a **Picture quality** menu with **Automatic**, **Sharpness first** and **Smoothness first**; in the SDK it is `setQuality` on a display connection. 网络较慢时，共享屏幕的画面更稳定：现在会先降低帧率、再降低分辨率，明显减少马赛克；画面静止后会变清晰。查看器新增 **画质** 菜单，可选 **自动**、**画质优先** 和 **速度优先**；SDK 中对应显示连接的 `setQuality`。
