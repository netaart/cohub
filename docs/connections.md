# Connections

A connection is a third-party account a user connected, such as Discord or Feishu. The user's agents run its actions; other services built on Cohub use it to verify the account; and a Space can listen on a bot's connection as a channel.

| Piece | Where |
|---|---|
| Types, error codes, realtime event | `packages/protocol/src/connections.ts` |
| Table `v2.user_connections` | `packages/db/src/schema-v2.ts` |
| Connector definitions, OAuth, token vault, actions, renewal | `packages/core/src/connections/` |
| Authorization flow and routes | `apps/api/src/connections.ts`, `apps/api/src/routes/me-connections.route.ts` |
| Background renewal job | `apps/worker/src/system/jobs/connections-renew/` |
| Space channels: binding rules, listener tasks, routes | `apps/api/src/space-channels.ts`, `apps/api/src/channel-listeners.ts`, `apps/api/src/routes/spaces/channels.route.ts` |
| Listeners | `apps/gateway/src/manager/`, `apps/gateway/src/listener-host.ts`, `apps/gateway/src/providers/` |
| SDK / CLI | `client.connections`, `client.space(id).channels`, `cohub connections`, `cohub spaces channels` |
| Web | Library → Connections (`/spaces/connections`), Space settings → Channels |

## Model

- **Connector**: a service definition in code (`ConnectorDefinition`): its `fields`, how it authenticates (`auth`), scopes, `identify`, and `actions`. Each action declares an input schema (zod, published as JSON Schema), the scopes it needs and whether it reads or writes.
- **Fields**: what the user provides, such as the App ID and App Secret of their own Feishu app. Non-secret values are stored in `settings` and returned with the connection; secret values are sealed with the tokens and never returned.
- **Auth kinds**:
  - `oauth` with the platform's app (Discord): the API's client from configuration.
  - `oauth` with the user's app (Feishu): the client comes from the fields, so nothing needs configuring and any tenant works.
  - `credentials` (Feishu Bot, Discord Bot, QQ Bot): the fields are exchanged for an access token (`issue`) whenever it nears expiry, and on a 401 once.
  - `qr` (WeChat): the user scans a code. `authorize` returns the scan page as `url`; each `GET .../authorizations/<id>` advances the scan (`pending`, `consented`, `code_required`, `completed`, `failed`), and `POST .../authorizations/<id>/code` sends the code WeChat shows on the phone.
- **Connection**: one row per user and account. `secret` holds the sealed tokens and secret fields (AES-256-GCM, key derived for `cohub/user-connections/v1`, bound to user, connector and account). Tokens and secrets stay on Cohub's servers: the API and the worker use them, nothing returns them. `label` is the account's own name and follows the service on every sign-in; `name` is what its owner calls it (`PATCH /api/me/connections/<id> { name }`, null clears it); clients show `connectionTitle()`, the name before the label. A returned connection also carries `channels`, the Spaces that use it with their scope, and its listener's `health` while any does. A connector may report more about the account at sign-in (`ConnectedAccount.settings`), kept with its settings: Discord Bot stores `applicationId` and `messageContent` (`enabled`, `limited`, `disabled`).
- **Exclusive connectors** (Discord): `exclusive_key` is unique, so an account belongs to one Cohub user. Connecting it from another user fails with `connection_already_linked`; connecting it again from the same user replaces its tokens and scopes.

## Renewal

Access tokens are refreshed when they are within five minutes of expiring. A refresh claim on the row makes one process renew it at a time, which services that rotate refresh tokens (Discord, Feishu) need. A refused renewal, or a service answering 401 to an OAuth token, sets `needs_reauth` and publishes `connections.changed`.

Idle connections are renewed in the background. Each token save sets `renew_at`:

| Tokens | `renew_at` |
|---|---|
| The service returned the refresh token's lifetime (Feishu: 7 days) | Two days before it ends, or halfway through a shorter life |
| No lifetime (Discord) | When the access token expires |
| No refresh token (`credentials` connectors) | None: tokens are issued on use |

The system worker runs `connections.renew` hourly and renews the due rows. A transient failure leaves the row due for the next run.

## Authorization

1. `POST /api/me/connections/authorizations { connector, scopes?, fields?, connection?, returnTo? }` returns the service's consent `url`. `connection` fills in the fields left out from an existing connection of the same connector, so reconnecting needs no secret, and asks for the scopes it was granted, the connector's default scopes and `scopes`, so a scope missed the first time can be granted later. The sign-in must then be that connection's account, or completing fails with `connection_account_mismatch` (409) and nothing is saved; `POST /api/me/connections { connection }` checks the same. `returnTo` must be on `WEB_ORIGIN` or `CONNECTION_RETURN_ORIGINS`; it defaults to the web connections page. The fields are kept sealed with the pending authorization.
2. The service redirects to `GET /api/connections/oauth/callback`. It redeems the `state` once, stores the code under a fresh completion id and redirects to `returnTo?cohub_connection=<completion id>` (or `?cohub_connection_error=<reason>`).
3. That page, signed in, calls `POST /api/me/connections/authorizations/<completion id>/complete`. Only the redirected browser holds the completion id, and only the user who started the authorization can use it; anyone else's attempt discards it. So a consent link opened by someone else never lands on the starter's account, and the starter cannot complete a consent given elsewhere. Completing again returns the same connection.
4. Whoever started it can follow it with `GET /api/me/connections/authorizations/<id>` (`pending`, `consented`, `completed` or `failed` with a reason); `cohub connections connect` waits on this.

`credentials` connectors skip all this: `POST /api/me/connections { connector, fields, connection? }` checks the fields with the service and returns the connection, or `connection_credentials_rejected`.

The web app returns to its own origin. A preview or local origin must match `WEB_ORIGIN` or `CONNECTION_RETURN_ORIGINS`, or authorization fails with 400. `GET /api/me/connections` returns `redirectUri`, which users register in apps they bring.

## Access

`GET /api/me/connections`, `POST /api/me/connections { connector, fields }`, `PATCH /api/me/connections/<id> { name }`, `POST .../authorizations`, `POST /api/me/connections/<id>/actions/<action> { input }`, `DELETE /api/me/connections/<id>[?unbindChannels=true]`, `DELETE /api/me/connections/<id>/channels/<space>`, `GET /api/me/connections/<id>/chats` and `GET /api/me/connections/<id>/activity` accept the user's token or an agent turn's execution token for that user. Tokens from Apps, App viewers, delegated prompts, turns started by channel messages and what hooks run for `connection.message` (whoever messages the bot writes those) get 403 `connection_access_denied`. Completing an authorization needs the user's own token, in the browser the service redirected.

Action failures keep their causes apart: `connection_reauth_required` (409), `connection_scope_missing` and `connection_access_denied` (403), `connection_rate_limited` (429, with `Retry-After`), `connection_provider_error` (502). A Discord `get_guild_member` answers `{ member: null }` only when Discord says the user is not in the server. Scopes are checked before OAuth actions; apps connected with credentials grant permissions in the service's console, so the service's own permission error comes back as `connection_access_denied`.

## Channels: a Space listens on a connection

Four pieces, each usable on its own:

| Piece | What it is |
|---|---|
| **Connection** | The account and its sealed credentials. |
| **Action** | A call the connector offers (`send_message`), run with the connection. |
| **Event** | A message someone sent to the account: `connection.message`, raised by its listener. |
| **Grant** | A `v2.space_channels` row: this Space listens on this connection, for these chats (`scope`), with this `config`, and may run these `actions`. |

The chat bridge (a message opens a Chat, the reply goes back) and [Space hooks](./space-hooks.md) on `connection.message` are both built from these. Nothing else composes them: agents write hook files.

**Channel connectors** are the ones in `CONNECTOR_CHANNELS` (`discord_bot`, `feishu_bot`, `qq_bot`, `wechat`); the catalog publishes each one's `channel` and `events`.

**One listener per connection.** The API writes to Redis which node listens on which connection and the Space channels of each (`packages/protocol/src/gateway/listeners.ts`); gateway nodes follow that, and ask the API for the sign-in when they start a listener (`POST /internal/gateway/listener-sign-in`), so credentials are never in Redis. A connection that is signed in again restarts its listener (renewed tokens do not); one whose sign-in the service refuses is marked `needs_reauth`.

**Routing.** A listener reports each message's `scope`: the chat, then what encloses it (thread, channel, server). The message goes to the Space channel whose `scope` names one of those ids, else to the one without a scope. Scopes of one connection do not overlap, and at most one channel is unscoped. The mention rule (`config.inbound.requireMentionIn…`) is applied in the gateway before any work.

**Rules.** Only a connection's owner adds it to a Space, changes its `scope` or its `actions`; members with `channel.manage` change `config` and remove it. The owner can also take it out of any Space (`DELETE /api/me/connections/<id>/channels/<space>`), whatever their role there. A bot account is listened on by one Cohub account. Disconnecting a connection a Space still uses fails with `connection_in_use`, naming the Spaces, unless `?unbindChannels=true` removes it from them in the same transaction. Managing channels counts as using the connection: an execution that cannot use its user's connections (below) cannot add or change channels either.

**Who a message acts as.** A channel Chat runs as the connection's owner, on text someone outside Cohub wrote. So it cannot use the owner's connections (below), and neither can what a hook runs for `connection.message`; those act on the bot only through the channel's `actions`. Turns queued in one Chat can merge into one run; a run that includes such a turn is held to its limits, whichever turn owns it. The limit is on the run, not the Chat: text a hook prompt leaves in an existing Chat is read by later turns there, so connection hooks are best left to open their own.

`POST /api/spaces/<space>/channels/<connection>/actions/<action> { input }` runs an allowed action as the connection's owner. It accepts members who can run commands in the Space and the Space's own executions (agent turns, scheduled prompts, hooks); not Apps, App viewers, delegated prompts or channel Chats. `actions` is empty until the owner allows some.

`config.inbound.chat: false` keeps messages out of Chats, for a Space that only handles them in hooks: the listener then sends no typing signal and fetches no attachments.

### What a listener keeps

A listener's health lives in Redis under `gateway:listener:<connection>:health`; `parseListenerHealth` and `readListenerHealth` in `@cohub/protocol/gateway` read it for the API and the worker. The gateway also writes:

| Key | What |
|---|---|
| `…:health:log` | A stream of its state changes (state, reason code, time), capped near 100. `GET /api/me/connections/<id>/activity` returns the latest 30 with the 10 most recent Chats its messages opened, read with one index range per Space channel (`v2_idx_space_session_bindings_channel_recent`). |
| `…:chats`, `…:chats:info` | The chats it heard from, admitted or not, scored by time and capped at 50, with names and whether each is direct. `GET /api/me/connections/<id>/chats` merges them with the chats the connector lists (`ConnectorDefinition.chats`: Feishu Bot's groups, Discord Bot's servers) and says which Space's channel names each. |

A change of state, and the first message a listener hears, publish `connections.health.changed` to the owner and `space.channels.changed` to each Space listening; adding, changing or removing a channel publishes `space.channels.changed` and `connections.changed`. `space.channels.changed` carries nothing: clients that may see the channels fetch them again. A reply that gets through ends a `degraded` state. A Feishu permission error links its console's grant page as `health.meta.fixUrl`. Disconnecting a connection drops these keys.

### Moving from channels (`v2.user_channels`)

Channels used to be separate accounts. `npx tsx scripts/migrate-channels.ts [--dry-run]`, run once right after deploying this release with the API's environment, signs each one in with its service and stores it as a connection under the same id, so Space channels, their Chats and labels stay attached; it also re-keys the WeChat and QQ listener state. Channels are not listened on between the deploy and the run. Ones a service refuses are listed for their owners to connect again. It is safe to repeat. `v2.user_channels` is dropped, and `space_channels.channel_id` renamed to `connection_id`, in the next release.

## Feishu and Lark

Both connectors use an app the user creates on the Feishu or Lark Open Platform (`brand` picks the hosts):

- **Feishu** (`feishu`): OAuth with the app as the user, v2 token endpoint, PKCE. The app needs the redirect URL in Security Settings and the connector's scopes enabled, including `offline_access`. Actions read documents, wiki pages and Bases, and take Feishu links as well as ids.
- **Feishu Bot** (`feishu_bot`): the app's `tenant_access_token`. The app needs the Bot capability and the actions' permissions. The bot sends and reads messages only in chats it is in.

The Open Platform reports most failures as HTTP 200 with a non-zero `code`; `feishu-api.ts` maps token, permission and rate-limit codes onto 401, 403 and 429.

## Verifying Discord membership from another service

A service that acts with the user's Cohub token, such as neta-studio:

```ts
const { url } = await cohub.connections.authorize({
  connector: "discord",
  scopes: ["identify", "guilds.members.read"],
  returnTo: "https://partner.example/tasks",
});
// Back on returnTo, signed in as the same user, with ?cohub_connection=<completion id>:
const connection = await cohub.connections.complete(completionId);
const { result } = await cohub.connections.run(connection.id, "get_guild_member", { guildId });
// result.member: null when not in the server; check result.member.pending for membership screening.
```

Key one-time rewards on `connection.accountId`, the Discord user id: a user can disconnect and connect the account again.

## Adding a connector

1. Add its id to `CONNECTOR_IDS` in `packages/protocol/src/connections.ts`.
2. Write its `ConnectorDefinition` next to `discord.ts` and register it in `registry.ts`.
3. With the platform's OAuth app, give the API and worker its client (`config.ts`, deploy secrets) and register `<PUBLIC_API_ORIGIN>/api/connections/oauth/callback` with the service.
4. Add its name, description and mark in `apps/web/src/lib/features/connections/`.
5. For a connector Spaces can listen on, add it to `CONNECTOR_CHANNELS` and register its listener in `apps/gateway/src/manager/index.ts`. A listener reports facts (`scope`, `direct`, `mentioned`) to `context.admit`, emits what was admitted, and drops what the bot itself wrote.

## Configuration (API and worker)

| Variable | |
|---|---|
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | Discord OAuth app; unset makes Discord unavailable and leaves Discord rows unrenewed |
| `PUBLIC_API_ORIGIN` | Origin of the OAuth redirect URI; defaults to the Cohub API for `ENV` |
| `WEB_ORIGIN` | Exact web origin and default authorization return destination |
| `CONNECTION_RETURN_ORIGINS` | Optional comma-separated list of additional return origins |

In dev, `CONNECTION_RETURN_ORIGINS=http://localhost:5173,https://*.preview-dev.example.com` also allows `https://pr-123.preview-dev.example.com`. The wildcard matches exactly one hostname label over HTTPS on the default port, not the bare domain or deeper subdomains. Use a dedicated domain where you control every matching host. Production accepts only exact origins. Invalid entries fail API startup.

Feishu, Discord Bot, QQ Bot and WeChat need no configuration: users bring their own apps or scan a code.
