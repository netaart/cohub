---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

Boards gain a camera shot to direct with. With the timeline open, the animation camera's shot at the playhead is framed on the Board and the rest dimmed, and it stays on that area as you pan away. Scripts draw captions and credits as shot scenes, `scene(items, { space: "screen", shot: true })`: laid out in the animation viewport's pixels, they frame the same on every window and every camera export draws them, without `--screen`. Bare images and videos keep their place with a quiet box until they load, also zoomed out, and show a cross once loading fails; a script's temporary sprites still show nothing until they load. A lifted picture's clear pixels no longer hide the lifted pictures behind them. 画布新增可调度的镜头画面。打开时间轴时，画布上会框出播放头处动画镜头的取景范围，并压暗范围外的内容；平移视图离开时，取景框仍留在原处。脚本可以用镜头场景 `scene(items, { space: "screen", shot: true })` 绘制字幕和署名：按动画 viewport 的像素布局，在任何窗口中的位置都一致，所有跟随镜头的导出都会绘制，无需 `--screen`。无卡片的图片和视频在加载完成前会显示一个淡色占位框（缩小查看时同样如此），加载失败时显示叉号；脚本的临时贴图在加载完成前仍不显示。抬起的图片中完全透明的像素不再遮挡后面抬起的图片。

Hosts: no action
