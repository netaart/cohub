---
"@neta-art/cohub": patch
---

Board animations under an overshooting ease (such as the timeline's Overshoot) no longer flash black on color tracks. Shared playback now preloads the sound and video of a nested animation every time it plays forward, including a replay and clips shown only while its clock overshoots, skips clips the clock jumps over, and no longer slows down quadratically with the number of clips (1,600 clips: 9 s → under 10 ms).
