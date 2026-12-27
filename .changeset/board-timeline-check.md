---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

`cohub boards inspect --animation <id>` checks a whole animation without drawing it and lists cropped text, tracks that snap when they take over, jumps, loop seams, fast flashing, overlaps and low contrast, each with its time; it used to measure time 0 only, which `--at 0` still does. `boards export --sheet` draws many moments in one image, and `--patch` on `inspect`, `export` and `simulate` previews a change without saving it. `cohub boards inspect --animation <id>` 现在会在不绘制画面的情况下检查整段动画，列出被裁切的文字、轨道接管时的跳变、瞬移、循环接缝、频闪、重叠和低对比度，并附上时间；此前它只测量第 0 毫秒，如需此行为请使用 `--at 0`。`boards export --sheet` 可把多个时刻画进一张图；`inspect`、`export` 和 `simulate` 的 `--patch` 可在不保存的情况下预览改动。
