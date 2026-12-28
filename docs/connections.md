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
| Web | Library → Connections (`/connections`), Space settings → Channels |

## Model

- **Connector**: a service definition in code (`ConnectorDefinition`): its `fields`, how it authenticates (`auth`), scopes, `identify`, `actions` and, for channel connectors, `events`. Each action declares an input schema (zod, published as JSON Schema), the scopes it needs, whether it reads or writes, and whether it takes or returns a file (`file`, below). Each event declares what triggers it and the permissions the service needs before it sends it. A description's first sentence is the summary `cohub connections actions <connector>` lists, one line per action, so agents read the rest and the input schema only for the action they pick: keep it short, then add limits and defaults.
- **Fields**: what the user provides, such as the App ID and App Secret of their own Feishu app. Non-secret values are stored in `settings` and returned with the connection; secret values are sealed with the tokens and never returned.
- **Auth kinds**:
  - `oauth` with the platform's app (Discord): the API's client from configuration.
  - `oauth` with the user's app (Feishu): the client comes from the fields, so nothing needs configuring and any tenant works.
  - `credentials` (Feishu Bot, Discord Bot, QQ Bot): the fields are exchanged for an access token (`issue`) whenever it nears expiry, and on a 401 once.
  - `qr` (WeChat): the user scans a code. `authorize` returns the scan page as `url`; each `GET .../authorizations/<id>` advances the scan (`pending`, `consented`, `code_required`, `completed`, `failed`), and `POST .../authorizations/<id>/code` sends the code WeChat shows on the phone.
- **Connection**: one row per user and account. `secret` holds the sealed tokens and secret fields (AES-256-GCM, key derived for `cohub/user-connections/v1`, bound to user, connector and account). Tokens and secrets stay on Cohub's servers: the API and the worker use them, nothing returns them. `label` is the account's own name and follows the service on every sign-in; `name` is what its owner calls it (`PATCH /api/me/connections/<id> { name }`, null clears it); clients show `connectionTitle()`, the name before the label. A returned connection also carries `channels`, the Spaces that use it with their scope, and its listener's `health` while any does. A connector may report more about the account at sign-in (`ConnectedAccount.settings`), kept with its settings: Discord Bot stores `applicationId`, `messageContent` and `guildMembers` (`enabled`, `limited`, `disabled`, `unknown`); its listener asks Discord for the privileged Server Members intent only when `guildMembers` allows it, and drops it again if Discord refuses the login for it.
- **Exclusive connectors** (Discord, Google): `exclusive_key` is unique, so an account belongs to one Cohub user. Connecting it from another user fails with `connection_already_linked`; connecting it again from the same user replaces its tokens and scopes.

## Files

An action with `file: "upload"` takes one file: send `multipart/form-data` with an `input` part (JSON) and a `file` part. One with `file: "download"` answers with the file itself (its type, `Content-Disposition` and `x-cohub-file-name`), streamed from the service. The caller says which it expects with `Accept`, checked before the action runs: `application/json` alone for `{ result }`, a non-JSON type alone (the SDK sends `application/octet-stream`) for a file; asking a download action for JSON, or any other action for a file, fails with 400 and does nothing. Files are capped at 50 MB either way (413). SDK: `run(id, action, input, { file })` and `download(id, action, input)`; CLI: `--file <path>` and `--output <path>`. The same holds for a channel's actions.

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

Action failures keep their causes apart: `connection_reauth_required` (409), `connection_scope_missing` and `connection_access_denied` (403), `connection_rate_limited` (429, with `Retry-After`), `connection_provider_rejected` (400: the service refused the request, and the message says why; Feishu only so far), `connection_provider_error` (502), `connection_listener_missing` (409, below). A Discord `get_guild_member` answers `{ member: null }` only when Discord says the user is not in the server. Scopes are checked before OAuth actions; apps connected with credentials grant permissions in the service's console, so the service's own permission error comes back as `connection_access_denied`. For Feishu, `upstream` carries the failure's own `code`, `message` and `logId`; the API logs the code and log id of each failed action, never the message, which can quote what was sent.

## Channels: a Space listens on a connection

Four pieces, each usable on its own:

| Piece | What it is |
|---|---|
| **Connection** | The account and its sealed credentials. |
| **Action** | A call the connector offers (`send_message`), run with the connection. |
| **Event** | What the listener heard: a message (`connection.message`), or anything else the connector lists in `events` (`connection.event`). |
| **Grant** | A `v2.space_channels` row: this Space listens on this connection, for these chats (`scope`), with this `config`, and may run these `actions`. |

The chat bridge (a message opens a Chat, the reply goes back) and [Space hooks](./space-hooks.md) on `connection.message` and `connection.event` are both built from these. Nothing else composes them: agents write hook files.

**Channel connectors** are the ones in `CONNECTOR_CHANNELS` (`dingtalk_bot`, `discord_bot`, `feishu_bot`, `github`, `qq_bot`, `slack_bot`, `telegram_bot`, `wechat`); the catalog publishes each one's `channel` and `events`.

### Events

`CONNECTION_EVENT_TYPES` (`packages/protocol/src/connections.ts`) lists what each channel connector hears. A type means the same on every connector that has it, so a hook works on both Discord and Feishu:

| Type | Discord Bot | Feishu Bot | Slack | Telegram Bot |
|---|---|---|---|---|
| `message` | ✓ (raised as `connection.message`) | ✓ | ✓ | ✓ |
| `message.deleted` | message deleted | message recalled | message deleted | |
| `reaction.added`, `reaction.removed` | ✓ | ✓ | ✓ | direct chats, and groups where the bot is an administrator |
| `interaction` | button or select menu on the bot's message | button, select or form on the bot's card | button or menu on the bot's message (Interactivity) | button with data on the bot's message |
| `command` | a slash command the channel declares | | | |
| `bot.added`, `bot.removed` | server joined or left | group joined or left | channel joined or left | group joined or left, direct chat started or blocked |
| `member.joined`, `member.left` | server members, with the Server Members intent | group members | channel members | group members, where the bot is an administrator |
| `direct.opened` | | someone opened a direct chat | | |
| `document.edited`, `base.records_changed`, `calendar.changed` | | a subscribed document, Base or calendar changed | | |

A listener reports each one to `context.event({ id, type, scope, messageId, actor, data })`; the host raises `connection.event` under `<connection>:<service event id>` (so a redelivery fires once) for the Space a message in its chat would reach: the channel that names the chat, else the one without a scope. An event with no chat (documents, calendars) goes only to that unscoped channel, so a Space that answers a few chats never hears about the owner's documents. What the bot did itself never fires. Events are hook-only: they open no Chat. `data` past 16,000 characters keeps its short top-level values and `truncated: true`. The listener notes when it last heard each type (`gateway:listener:<connection>:received`), which `GET .../activity` returns as `received`, so an event never heard points at the service's console.

Feishu delivers every event to the app, over the bot's long connection: an event arrives only while a Space listens on that app's `feishu_bot` connection, and only after the app adds it under **Events & Callbacks** (each event's description names the Feishu event). Document and calendar events also need a subscription per document or calendar, made with the user's identity (`feishu` actions `subscribe_document_events`, `subscribe_calendar_events`). Those actions declare `heardBy: "feishu_bot"`: they fail with `connection_listener_missing` (409) unless the same user has a `feishu_bot` connection of the same app (`ConnectorDefinition.app`) that a Space listens on for all chats (no scope), since that is where events outside chats go.

**One listener per connection.** The API writes to Redis which node listens on which connection and the Space channels of each (`packages/protocol/src/gateway/listeners.ts`); gateway nodes follow that, and ask the API for the sign-in when they start a listener (`POST /internal/gateway/listener-sign-in`), so credentials are never in Redis. A connection that is signed in again restarts its listener (renewed tokens do not); one whose sign-in the service refuses is marked `needs_reauth`. The task also carries a digest of the connection's channels: when only that changes, the node tells the running listener (`channelsChanged`) instead of restarting it.

**Routing.** A listener reports each message's `scope`: the chat, then what encloses it (thread, channel, server). The message goes to the Space channel whose `scope` names one of those ids, else to the one without a scope. Scopes of one connection do not overlap, and at most one channel is unscoped. The mention rule (`config.inbound.requireMentionIn…`) is applied in the gateway before any work.

**Rules.** Only a connection's owner adds it to a Space, changes its `scope` or its `actions`; members with `channel.manage` change `config` and remove it. The owner can also take it out of any Space (`DELETE /api/me/connections/<id>/channels/<space>`), whatever their role there. A bot account is listened on by one Cohub account. Disconnecting a connection a Space still uses fails with `connection_in_use`, naming the Spaces, unless `?unbindChannels=true` removes it from them in the same transaction. Managing channels counts as using the connection: an execution that cannot use its user's connections (below) cannot add or change channels either.

**Who a message acts as.** A channel Chat runs as the connection owner, on text someone outside Cohub wrote. A leading `!` is ordinary prompt text, not a direct shell command. Neither channel turns nor connection hooks can use the owner's personal connections. Each channel message runs separately with its own [sender context and hook settings](./space-hooks.md#channel-turns). Chat history is still shared. A connection hook should open its own Chat rather than leave untrusted text in a private one.

`POST /api/spaces/<space>/channels/<connection>/actions/<action> { input }` runs an allowed action as the connection's owner. It accepts members who can run commands in the Space and the Space's own executions (agent turns, scheduled prompts, hooks); not Apps, App viewers or delegated prompts. Channel Chats cannot call it except for explicitly enabled Discord replies. `actions` is empty until the owner allows some.

`config.inbound.chat: false` keeps messages out of Chats, for a Space that only handles them in hooks: the listener then sends no typing signal and fetches no attachments.

### Discord slash commands

`config.commands` declares a Discord channel's slash commands (`packages/protocol/src/gateway/discord-commands.ts`). The API validates them on write, refuses them on other connectors, and refuses a name another Space's channel on the same bot declares differently. A bot registers one global set for all its channels: every declared command, plus the built-ins while any channel has `inbound.chat` on, a declared name replacing a built-in. The listener bulk-overwrites the set on ready and on `channelsChanged`, only when it differs from what it last registered; a refusal marks the channel degraded.

A use routed to a channel that declares it is deferred (ephemeral when `ephemeral`) and raised as a `command` event: `actor` with the sender's `role`, `data: { name, options, guildId, token }`. The interaction token answers that one interaction for 15 minutes; `reply_command` and `reply_command_file` edit the deferred response with it, so the hook writes every visible word. A use no channel answers is acknowledged and deleted without text.

### Discord replies

`/new` in a shared conversation requires a Discord server owner, an administrator with permission to manage the server or channel, or a linked Space channel manager. Anyone can reset their direct chat. `/model` and `/models` without arguments list models. Changing or resetting the model (including in DMs) requires one active Discord user connection among Space members matching the sender, with `channel.manage`. Text and native commands use the same checks.

Final replies attach up to ten images or recognized media and file links (HTTPS, up to 10 MiB each). Links stay usable without duplicate previews, including when an upload fails. Streaming updates never upload files.

To let a tool send a file directly, the connection owner must allow `send_file` on the Space channel **and** a prompt hook must return `{"request":{"replyActions":["send_file"]}}`. Only a running full-access turn can use the grant, on the original bot and channel or thread. `replyTo` and reactions are limited to the inbound message. An example from a tool:

```sh
cohub spaces channels run "$(jq -r .connectionId <<<"$COHUB_CHANNEL")" send_file \
  --input "$(jq -c '{channelId:.chatId,replyTo:.messageId}' <<<"$COHUB_CHANNEL")" --file report.pdf
```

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

A Feishu or Lark app the user creates on the Open Platform (`brand` picks the hosts) has two identities, and each is a connector. One app serves both: the same App ID and Secret.

- **Feishu** (`feishu`), the app acting as the person who authorized it: OAuth, v2 token endpoint, PKCE, `user_access_token`. It reaches what that person can: it searches, reads and edits documents (Markdown, single blocks, comments), Bases and sheets, uploads and downloads Drive files, creates and moves wiki pages, manages their calendar events and tasks, reads Minutes, and subscribes documents and calendars to events. `packages/core/src/connections/feishu/` keeps one module per product, assembled in `user.ts` (as the user) and `bot.ts` (as the bot). The app needs the redirect URL in Security Settings and the permissions under **user identity**, including `offline_access`. Actions take Feishu links as well as ids.
- **Feishu Bot** (`feishu_bot`), the app's own identity: `tenant_access_token`. The app needs the Bot capability and the permissions under **app identity**. The bot lives in chats: it sends, edits, recalls and reacts to messages, uploads, sends and downloads files, and its listener hears messages and events for the app.

They stay two connections because their owners and reach differ: a bot answers whole chats, while a user's token reaches that user's private documents, so no one else acts through it.

The Open Platform reports most failures as HTTP 200 with a non-zero `code`; `feishu/api.ts` maps token, permission and rate-limit codes onto 401, 403 and 429. Any other code on a real HTTP 4xx, as the message endpoints answer, is a rejection; on HTTP 200 it stays `connection_provider_error`, since Feishu's internal errors arrive that way too.

Sending as the user to an external group has only been seen to fail, with 230027, even with both send scopes granted; Feishu does not document it. A bot can, once its app turns on external sharing and joins the group. Use a separate app for that: Feishu documents that an app with external sharing cannot list messages as the user (231204).

### Personal and public mailboxes

Mail is opt-in. Use `feishu` with user permissions, not a tenant token. `mail:read` includes mailbox discovery and attachment downloads. `mail:write` also enables drafts and organization (Feishu shares a modify scope). `mail_send:write` includes reading and modifying mail for replies and scheduled drafts. Sharing mail to chat requires both `mail:read` and `messages:write` plus owner confirmation. `mail_events:write` grants native subscription management as well as event status. Existing connections need reauthorization for new scopes.

```sh
cohub connections connect feishu --connection <id> --access mail:write mail_events:write
cohub connections run feishu list_mailboxes
cohub connections run feishu search_emails --input '{"mailbox":"support@example.com","unread":true}'
cohub spaces channels bind feishu --mailbox support@example.com --action get_email create_reply_draft
```

Use an address from `list_mailboxes`. Omitting `mailbox` uses `me` for personal calls. A Space must bind explicit addresses. Calls through a channel default to its sole address and require `mailbox` when more than one is bound. Grant individual actions, never the whole personal connection. Use `create_reply_draft_with_attachment` or `send_email_with_attachment` with `--file`. `update_draft` replaces the entire draft, including attachments. For immediate sends supply a stable `idempotencyKey`; never blindly repeat an uncertain send. Scheduled delivery uses Feishu drafts, not the immediate-send deduplication key.

For hooks, enable **mail.user_mailbox.event.message_received_v1** in the app's long-connection event settings, publish, and bind the same app's `feishu_bot` under the same owner to a Space. The `feishu` channel manages mailbox subscriptions. The bot transports events; its chat scope does not grant access to mail. The API checks the app, subscriber open ID, bound mailbox and current mailbox access. A `mail.received` hook gets the address as `chatId` and `data.mailbox`, and the message ID, not the body. Treat the sender, content and attachments as untrusted.

```yaml
schema: cohub.space-hook.v1
on:
  event: connection.event
  connections: [feishu]
  types: [mail.received]
  chats: [support@example.com]
prompt: |
  Use the channel's get_email action to summarize this support request.
  Use create_reply_draft for a proposed response. Do not send it.
```

### Native approvals

Approvals are opt-in. `feishu` uses the user's v4 endpoints, never an application token. `approval_definitions:read` searches launchable templates and describes controls. `approval_instances:read` lists submitted requests and details (including comments and history); write adds submission, recall, CC and reminders. `approval_tasks:read` lists pending, completed and CC tasks; write adds approval, rejection, transfer, additional approvers and rollback. Decisions also require instance read for a fresh pending-state check. Counts from the provider can be capped; follow `hasMore` and `pageToken`.

Use `get_approval` before submitting. Pass controls as an array with the original control IDs, types and values. Choose one unique `idempotencyKey` per submission and reuse it after an ambiguous failure. Check the request before repeating any other write. Actions marked `ownerOnly` require a user credential and `confirmed: true` in the input; execution tokens and Space channels cannot authorize them. Review the target and parameters yourself before running these from your own CLI or SDK.

Only `feishu_bot` can upload approval files, resubmit returned tasks or subscribe/unsubscribe an application to a template. Use the same app for file codes and forms. These operations require application permissions in the developer console, not personal OAuth consent. Resubmission takes the original applicant's ID and the returned task ID. Do not grant application permissions to untrusted app operators.

**Event delivery:** Feishu sends native `approval_task` and `approval_instance` events by webhook, not the chat listener. Use a dedicated app for webhook mode if your existing bot needs a long connection. Configure a named Space [webhook hook](space-hooks.md) with `on.secret` set to `feishu-approval:` followed by the lowercase hex SHA-256 digest of the app's Verification Token (no trailing newline). Never put the token itself in the hook or URL. Use a distinct token for each destination. Configure the app's unencrypted JSON webhook over HTTPS at `/api/spaces/<spaceId>/webhooks/<hookName>/feishu-approval`, enable both events, publish, then run `subscribe_approval_events` on that app for each approval code. Use `unsubscribe_approval_events` before retiring the hook. Subscription changes apply to the whole app.

The endpoint checks the token before answering the URL challenge or queuing a task. It addresses only that hook; retries share a job ID. The webhook body contains `type` (`approval.task_changed` or `approval.instance_changed`), `appId`, `approvalCode`, `instanceCode`, optional `taskId`, `status` and `operateTime`, not the form, token or actor. Only route an app's subscriptions to a Space authorized to see all of these updates. Encrypted callbacks and third-party approval synchronization are not supported.

## DingTalk

`dingtalk_bot` is the robot of an internal app the user creates in the DingTalk Developer Console: its Client ID (AppKey, also the robot's `robotCode`) and Client Secret, exchanged for an access token whenever it nears expiry. DingTalk gives no API for the robot's name, so the connection is labelled with the Client ID until its owner names it.

The listener opens a Stream connection (`/v1.0/gateway/connections/open`) subscribed to the robot message callback, acknowledges callbacks after handling them, echoes `ping`, heartbeats the socket and reconnects with backoff; it keeps its own access token for the robot OpenAPI. A group is addressed by its `openConversationId` (`group:<cid>`), a direct chat by the member's staff id (`user:<staffId>`), since robots send direct messages to members. DingTalk pushes robots only group messages that @mention them, and cannot edit what a robot sent, so replies go out once, as Markdown, when the turn ends.

## GitHub

Use a **GitHub App**, not a classic OAuth app. One connection identifies an installation; the authorizing user's expiring GitHub App token is renewed in the API and worker. Connecting starts at the app's installation page. The API checks the returned installation against `/user/installations` before saving it; reauthorization uses GitHub's user consent page and the existing installation. One Cohub account holds each installation. The connection page reads live whether the installation covers all or only selected repositories, with a link to change that on GitHub (`GET /api/me/connections/:id/repository-access`). This integration does not provide Git credentials or change Space creation.

1. Set **Callback URL** to `<PUBLIC_API_ORIGIN>/api/connections/oauth/callback`, enable **Request user authorization (OAuth) during installation** and leave user access token expiration enabled.
2. Enable webhooks, use JSON, set the URL to `<PUBLIC_API_ORIGIN>/api/connections/webhooks/github` and configure a webhook secret. Requests use `X-Hub-Signature-256` over the original bytes. The API deduplicates `X-GitHub-Delivery` and queues a compact event for the gateway using the same mechanism as Slack.
3. For all actions grant read/write access to Issues, Pull requests, Actions and Contents, plus read access to Checks, Commit statuses and Metadata. Use read-only permissions if writes are not needed. Subscribe to Pull request, Pull request review, Pull request review comment, Issues, Issue comment, Workflow run and Check suite. GitHub Actions check suites are ignored in favor of their workflow runs; external check suites still trigger `ci.completed`.
4. Configure the four variables below. No GitHub private key or PAT is required. Verify with `cohub connections connect github`, then `cohub connections run github list_repositories`.

A GitHub channel only triggers `connection.event` hooks. The gateway never receives the user's token. Before dispatch, the API checks that the user can still read the repository and that the repository ID matches. A named `owner/repo` wins over an owner scope, which wins over the unscoped fallback. Names are lowercase. The same precedence limits allowed actions, including repository listings. The scope picker shows the first 100 repositories and accepts additional names manually. Use `cohub connections actions github` for contracts. Reviews and merges take the expected head SHA, releases default to drafts. Treat issue and PR text as untrusted, and grant only the individual actions a hook needs.

## Slack

`slack_bot` is Cohub's own Slack app, installed into a workspace with OAuth v2 (`oauth.v2.access`, comma-separated scopes, no PKCE). The bot token does not expire. The workspace is the account (`team_id`), and one Cohub account holds it: whoever installs it again elsewhere gets `connection_already_linked`. `identify` keeps the bot's user id and the workspace URL; Enterprise Grid org-wide installs are refused.

Slack sends events over HTTP to one request URL for every workspace, so the **API** takes them in and the **gateway** handles them:

1. `POST /api/connections/webhooks/slack_bot` checks the signature (`v0:<timestamp>:<body>`, HMAC-SHA256 with the signing secret, at most 5 minutes old), answers `url_verification` with its challenge, and answers every other verified delivery with 200 straight away.
2. A delivery Slack sends again (same `event_id`) is passed on once (`connections:webhook:seen:*`, one hour). The workspace's connection is looked up by its exclusive key, and the delivery goes to `stream:gateway:node:<node>:webhooks` on the node that listens on it. Unbound accounts are ignored; a bound connection temporarily missing its route returns 503 without marking the delivery seen.
3. The node hands it to the connection's listener (`ConnectorListener.receive`). A delivery for a listener that moved follows it, and one for a listener still starting stays pending without blocking the batch. An event from a newer sign-in waits for listener synchronization; an event from a superseded sign-in is discarded. After eight failed attempts a delivery goes to `stream:gateway:webhooks:failed` (about 1,000 entries, trimmed to the last day on write with a one-day idle expiry). The API records the migration source in Redis together with the route switch. It retries interrupted moves of both streams every 15 seconds.

The listener has no socket. It uses the bot identity verified at sign-in and handles deliveries per channel in order. A channel message starts a thread, and the thread is the chat (`<channel>:<thread ts>`, scope `[thread, channel]`), so each conversation gets its own Chat and the reply goes into it. A direct message is its own chat. In channels, a message counts as addressed when it mentions the bot or continues a thread the bot answered (`gateway:slack:<connection>:thread:*`, 14 days). Replies are Slack `markdown` blocks (plain text when Slack rejects the block), edited in place at most every 1.5 s while the turn runs. `app_uninstalled` and `tokens_revoked` recheck the current token before marking the connection `needs_reauth`.

The app, from a manifest (replace the origin):

```yaml
display_information:
  name: Cohub
features:
  bot_user:
    display_name: Cohub
    always_online: true
  app_home:
    messages_tab_enabled: true
    messages_tab_read_only_enabled: false
oauth_config:
  redirect_urls:
    - https://api.cohub.live/api/connections/oauth/callback
  scopes:
    bot: [channels:history, groups:history, im:history, mpim:history, channels:read, groups:read, im:read, mpim:read, chat:write, reactions:read, reactions:write, files:read, files:write, users:read, team:read]
settings:
  event_subscriptions:
    request_url: https://api.cohub.live/api/connections/webhooks/slack_bot
    bot_events: [message.channels, message.groups, message.im, message.mpim, reaction_added, reaction_removed, member_joined_channel, member_left_channel, channel_left, group_left, app_uninstalled, tokens_revoked]
  interactivity:
    is_enabled: true
    request_url: https://api.cohub.live/api/connections/webhooks/slack_bot
  org_deploy_enabled: false
  token_rotation_enabled: false
```

Install it in other workspaces under **Manage Distribution**.

## Telegram

`telegram_bot` connects with a bot token from `@BotFather`: `issue` checks it with `getMe`, and `identify` keeps the bot's `username` and whether its group privacy is on (`groupPrivacy`). Every Bot API call carries the token in its URL, so the connector and the listener build those URLs themselves and never log or return them; file downloads stream through the server for the same reason.

Updates retry individually in chat order with delays of 1, 2, 4, 8, 16, 30 and 30 seconds. After eight failed attempts, an update is saved to `stream:gateway:telegram:failed` before advancing the offset. If storage fails, the offset stays put. The listener long-polls `getUpdates` and keeps its offset in Redis (`gateway:telegram:<connection>:offset`), so a listener that moves to another node resumes where the last one stopped; a `409` while two nodes overlap is waited out, and an existing webhook is never removed automatically. Telegram sends `message_reaction` and `chat_member` only when asked for them, which the listener does, and only from groups where the bot is an administrator. Replies are sent as Telegram HTML converted from Markdown (plain text when Telegram cannot parse it), and edited in place while the turn runs at most about once a second per message, Telegram's limit; the final answer is never dropped.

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
6. For a service that calls back over HTTP, give the definition a `webhook` (`verify`, `receive`), its signing secret to `apps/api/src/connection-webhooks.ts`, and implement `receive` on the listener.

## Google

Use a dedicated Google Cloud project, separate from sign-in. Enable Drive, Docs, Sheets, Calendar and optionally Gmail APIs. Create a Web application OAuth client with redirect URI `<PUBLIC_API_ORIGIN>/api/connections/oauth/callback`. Configure consent, test users and approved scopes before rollout; the identity scopes are `openid`, `userinfo.email` and `userinfo.profile` (for the account picture). Broad Drive and Gmail access can require restricted-scope verification and a security assessment. External apps in Testing may receive refresh tokens that expire after seven days.

Each connection is keyed by Google `sub`, not the email label. One Cohub user may connect multiple Google accounts, but each Google account belongs to one Cohub user at a time because revocation affects the whole grant. Connect through Library → Connections or use the same actions through `client.connections` and the CLI:

```sh
cohub connections connect google --access docs:read sheets:write
cohub connections actions google
cohub connections run google read_range --input '{"spreadsheet":"<URL>","range":"Sheet1!A1:C10"}'
cohub connections connect google --connection <id> --access calendar:read gmail:read
```

Without `--access` the CLI requests identity only. The web form starts with all services off. Google may return historical or partial grants. Cohub only enables explicitly requested, fully granted access levels. For Calendar this includes listing calendars, events and busy intervals. Reauthorization adds to existing access; disconnect and reconnect to reduce it. Drive scopes apply across the account, not just a selected file. Docs and Sheets actions can be granted without Drive. Gmail separates reading (`gmail:read`), drafts (`gmail_drafts:write`) and sending (`gmail_send:write`). Google’s compose scope can send, but Cohub requires the send scope for send actions and both read and send for replies. This is a personal connection, not a Space channel.

## Configuration (API and worker)

| Variable | |
|---|---|
| `GOOGLE_CONNECTOR_CLIENT_ID`, `GOOGLE_CONNECTOR_CLIENT_SECRET` | Google Web OAuth client for API and worker; unset makes Google unavailable |
| `GOOGLE_CONNECTOR_GMAIL` | Set to `false` on both API and worker to omit Gmail permissions and actions. Does not revoke previous grants. |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | Discord OAuth app; unset makes Discord unavailable and leaves Discord rows unrenewed |
| `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET` | GitHub App OAuth client (API and worker) |
| `GITHUB_APP_SLUG`, `GITHUB_APP_WEBHOOK_SECRET` | GitHub App URL slug and webhook secret (API only) |
| `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET`, `SLACK_SIGNING_SECRET` | Slack app (API only); Slack is unavailable unless all three are set |
| `PUBLIC_API_ORIGIN` | Origin of the OAuth redirect URI; defaults to the Cohub API for `ENV` |
| `WEB_ORIGIN` | Exact web origin and default authorization return destination |
| `CONNECTION_RETURN_ORIGINS` | Optional comma-separated list of additional return origins |

In dev, `CONNECTION_RETURN_ORIGINS=http://localhost:5173,https://*.preview-dev.example.com` also allows `https://pr-123.preview-dev.example.com`. The wildcard matches exactly one hostname label over HTTPS on the default port, not the bare domain or deeper subdomains. Use a dedicated domain where you control every matching host. Production accepts only exact origins. Invalid entries fail API startup.

Feishu, DingTalk Bot, Discord Bot, QQ Bot, Telegram Bot and WeChat need no configuration: users bring their own apps or bots, or scan a code.
