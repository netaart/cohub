---
"@neta-art/cohub": patch
---

Keep machine remote desktop streams steady at 60 fps and sharp across rapid UI clicks by measuring TWCC packet loss over a sliding reorder-aware window, filtering idle-diluted GCC rate clamps when RTT is unbloated, waiting for WebRTC connection readiness before forwarding the initial keyframe, and encoding all frame rates with `superfast` CRF 21.
