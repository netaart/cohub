---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

Connections: Discord Bot (`discord_bot`, from its bot token), QQ Bot (`qq_bot`, from its App ID and secret) and WeChat (`wechat`) connectors. WeChat connects by scanning a code: connectors with `connect: "qr"` start with `authorize`, whose `url` is the service's scan page, and whoever started it follows `getAuthorization` to the connection; the state `code_required` asks for the code shown on the phone, sent with `submitAuthorizationCode`. Each connector's `channel` names the messaging platform a Space can listen on with it. `cohub connections connect wechat` prints the link, waits for the scan and prompts for the code.
