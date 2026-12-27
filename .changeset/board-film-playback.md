---
"@neta-art/cohub": patch
"@neta-art/cohub-cli": patch
---

The Board transport's `next()` now plays on from a pause marker instead of skipping to the following one, lands on the next pause while playing, and its snapshot has `held`. A stage's `safeRect` now also places the shot of a level animation camera. `cohub boards export` no longer needs `ffprobe` to add sound to a video. 画板播放控制的 `next()` 停在暂停标记时会继续播放，不再直接跳到下一个；播放中则停到下一个暂停标记，快照新增 `held`。舞台的 `safeRect` 现在也用于放置水平视角的动画镜头。`cohub boards export` 导出带声音的视频时不再需要 `ffprobe`。
