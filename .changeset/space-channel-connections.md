---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

**Breaking:** channels are now connections. A Space listens on a messaging account the user connected (`discord_bot`, `feishu_bot`, `qq_bot`, `wechat`), so the separate channel accounts are gone: `client.channels`, the `Channel` and `SpaceChannelBindingRecord` types and the `cohub channels` command are removed. Connect the account once under Connections, then add it to a Space.

`client.space(id).channels` is keyed by connection: `list()` returns `SpaceChannel[]` (the connection, its health, `scope` and `config`), and `bind(connectionId, input?)`, `update(connectionId, input)` and `unbind(connectionId)` take `{ config?, scope? }`. `scope` lists the chats, servers or threads this Space answers; without it the Space answers every chat no other Space names. `spaces.create({ channelBindings })` takes `{ connectionId, config?, scope? }`. Only the connection's owner can add it to a Space, a bot account can be listened on by one Cohub account, and a connection a Space still uses cannot be disconnected (`connection_in_use`).

CLI: `cohub spaces channels ls | bind <connection> | set <connection> | unbind <connection>` with `--chat <id...>`, `--all-chats` and `--config <json>`.
