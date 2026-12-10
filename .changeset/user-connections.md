---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

Connections: `client.connections` lists the third-party accounts a user connected and the connectors they can connect, starts an authorization (`authorize`, returning the service's consent URL) and finishes it as the signed-in user (`complete`), runs connector actions (`run`) and disconnects (`remove`); realtime delivers `connections.changed`. Discord is the first connector, with `get_me`, `list_guilds` and `get_guild_member`. `cohub connections` (`ls`, `connect`, `actions`, `run`, `rm`) does the same from a terminal, so agents can act with the user's connected accounts.
