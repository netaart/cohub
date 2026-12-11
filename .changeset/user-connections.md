---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

Connections: `client.connections` lists the third-party accounts a user connected and the connectors they can connect, starts an authorization (`authorize`, returning the service's consent URL) and finishes it as the signed-in user (`complete`), runs connector actions (`run`) and disconnects (`remove`); realtime delivers `connections.changed`. Connectors: Discord (`get_me`, `list_guilds`, `get_guild_member`); Feishu/Lark as the user, through the user's own app (`read_document`, `list_document_blocks`, `list_base_tables`, `list_base_fields`, `search_base_records`, which take links); and a Feishu/Lark bot from the app's credentials (`send_message`, `reply_message`, `list_chats`, `get_chat`, `list_messages`). Each connector lists its `fields`; `connect: "credentials"` connectors are created with `create`, and `authorize` takes `fields`, or `connection` to reuse a connection's. Connections renew in the background, so idle ones stay connected. `cohub connections` (`ls`, `connect`, `actions`, `run`, `rm`) does the same from a terminal, so agents can act with the user's connected accounts.
