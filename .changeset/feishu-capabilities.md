---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

Connectors describe their scopes as capabilities with read and write levels (`Connector.capabilities`, `capabilityAccess`, `scopesForAccess`, `feishuScopeImport`). `cohub connections connect --access docs:write calendar:read` grants by capability, and connecting Feishu stops before the consent page when the app has not turned a requested scope on (`connection_scopes_not_enabled`). Connecting again now keeps what was granted without adding the connector's defaults, and an explicit empty `scopes` asks for the required scopes only.
