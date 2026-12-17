---
"@neta-art/cohub": minor
---

Realtime reconnects no longer wait on `navigator.onLine`, which can stay `false` on a working network; an `online` event still retries at once. `resumeRealtime({ redial: true })` also replaces a connection attempt still dialing after the probe window, and the host bridge adds the `network.changed` event so a native app can ask the page to recheck after the system network changes. 实时连接重连不再等待 `navigator.onLine`（网络可用时它也可能一直为 `false`），`online` 事件仍会立即重试；`resumeRealtime({ redial: true })` 会替换超过探测时间仍未连上的连接尝试；宿主桥新增 `network.changed` 事件，原生应用可在系统网络变化后让页面重新检查连接。
