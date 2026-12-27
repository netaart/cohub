---
"@neta-art/cohub": minor
---

Show the machine's clipboard and draw its pointer in the web viewer

- Add a **Clipboard** panel to the web display viewer that shows text copied on the machine, copies it to the current device, and lets a controller send text to the machine's clipboard (macOS, Windows, and Linux with `xclip`/`xsel` or a desktop portal that allows clipboard access).
- On macOS and Windows the machine reports its pointer position and shape instead of drawing it into the picture; the viewer draws the pointer itself, so it stays sharp and follows more smoothly on slow links.

网页查看器可查看和写入机器剪贴板，并由查看器绘制机器指针

- 网页端屏幕查看器新增 **剪贴板** 面板：查看机器上复制的文本、复制到当前设备，控制者还可把文本写入机器剪贴板供机器上的应用使用（支持 macOS、Windows，以及安装了 `xclip`/`xsel` 或允许剪贴板访问的桌面门户的 Linux 桌面）。
- macOS 和 Windows 上，机器改为报告指针位置与形状，不再把指针画进画面；查看器自行绘制指针，慢网下依然清晰、跟手。
