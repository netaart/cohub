---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": patch
---

A chat started by an Agent or an Automation becomes a Human chat once a person writes in it, and stays one: it moves to the Human list on every client and its Initiator label follows. `readSessionInitiator` returns the chat's current initiator; the new `readSessionOriginInitiator` still returns who started it, so the Agent badge stays. `cohub me sessions --initiator human` includes these chats. 由 Agent 或自动化发起的对话，在有人发言后会变为人类对话且不再变回：所有客户端都会把它移到 Human 列表，Initiator 标签也随之更新。`readSessionInitiator` 返回对话当前的发起方；新增的 `readSessionOriginInitiator` 仍返回最初的发起方，因此 Agent 标记会保留。`cohub me sessions --initiator human` 也会包含这些对话。

Hosts: no action
