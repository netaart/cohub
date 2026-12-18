---
"@neta-art/cohub": minor
---

Apps can hold full-duplex voice calls with `client.voice.startCall()`. A call no longer needs a Session: pass a `spaceId` with `generation.create` and it keeps nothing but usage. Set the voice's `instructions` and `voice` (`VOICE_CALL_VOICES`), seed `context`, and give it `tools` whose `run` executes in the App; `call.say()` speaks a text word for word and `call.setTools()` replaces the tools mid-call. Calls made with an App token only reach what that App was granted. App 现在可以用 `client.voice.startCall()` 发起全双工语音通话。通话不再必须绑定 Session：传入有 `generation.create` 权限的 `spaceId` 即可，除用量外不保存任何内容。可以设置语音的 `instructions` 和 `voice`（`VOICE_CALL_VOICES`）、带入 `context`，并提供在 App 内执行 `run` 的 `tools`；`call.say()` 原样念出一段文字，`call.setTools()` 在通话中替换工具。用 App token 发起的通话只能访问该 App 被授予的权限。
