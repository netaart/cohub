---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

Connection messages and channel actions. Every message a Space's channel admits is a Space hook event, `connection.message` (`on.connections`, `on.chats`; `COHUB_HOOK_CONNECTION_ID`, `COHUB_HOOK_CONNECTION_MESSAGE`), and each connector's `events` names the events its connections raise. A Space channel has `actions`: the connector actions the Space's hooks, scheduled prompts and agents may run on the bot, as its owner, with `client.space(id).channels.run(connectionId, action, input)` or `cohub spaces channels run <connection> <action> --input '<json>'`. Only the connection's owner sets them (`update(connectionId, { actions })`, `cohub spaces channels set <connection> --action <name...>` or `--no-actions`); none are allowed by default. What a hook runs for `connection.message` cannot use the owner's connections directly. Discord Bot gains `send_message`. Channel config `inbound.chat: false` keeps messages out of Chats for a Space that only handles them in hooks.
