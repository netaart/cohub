---
title: Space Hooks & Webhooks
description: Trigger shell commands, Agent prompts, or published App Actions automatically on Space events, channel messages, and inbound HTTP webhooks using declarative files under .cohub/hooks/.
seoDescription: Automate Space workflows with .cohub/hooks/ files: match file, turn, checkpoint, task, channel message, or webhook events and run commands, prompts, or apps.
---

This page explains how to react automatically to Space activity and external HTTP calls without maintaining a polling loop: place declarative hook files under `.cohub/hooks/` to run shell commands, send Agent prompts, or invoke published App Actions whenever matching events or inbound webhooks arrive.

## How Space Hooks work

Each hook is a top-level `.yml`, `.yaml`, or `.json` file directly inside `.cohub/hooks/` in a Space workspace (subdirectories are not loaded). Every hook file must declare:

- `schema: cohub.space-hook.v1`
- `on`: the event name (`on.event`) and any event-specific filters
- **Exactly one** action: `run`, `prompt`, or `uses`

### Dispatch, caching, and loop protection

- **Two-stage execution:** Broadcast Space events first run through an internal dispatch job (`space_hook.dispatch`) that loads hook definitions from a Redis cache (**5-minute TTL** when definitions exist; **30-second negative TTL** when `.cohub/hooks/` is empty). The dispatch step never writes a `task_runs` row.
- **Cache refresh:** The cache automatically invalidates when `space.workspace.ready` fires or when any file under `.cohub/hooks/` changes.
- **Execution history:** Only when at least one hook matches (or an inbound webhook resolves to a hook) does Cohub enqueue a `space_hook` Task run, verify each matched hook's SHA-256 definition fingerprint, and execute it under the **Space owner's** identity.
- **Re-entrancy guard:** `.cohub/**` paths are always ignored by `space.fs.changed` hooks, and hook-generated `session.turn.finalized` and `task.updated` events are filtered out so hooks cannot trigger themselves in an infinite loop.

## Events and filters

| `on.event` | When it fires | Supported filters under `on` |
| --- | --- | --- |
| `space.fs.changed` | Workspace files are created, modified, deleted, or renamed (resync-only signals with no concrete paths do not fire) | `paths` (glob list), `ignore` (glob list; `.cohub/**` is always ignored), `kinds` (`create`, `modify`, `delete`, `rename`) |
| `space.workspace.ready` | The Space workspace becomes ready | None |
| `session.turn.finalized` | A Chat turn finishes (excluding hook-spawned turns) | `sessionIds`, `ignoreSessionIds`, `sources` (turn `meta.source`), `labels` (`any`, `all`, `none` session label refs) |
| `checkpoint.created` | A Space Save (checkpoint) is created | None |
| `app.version.published` | A Space App version is published | None |
| `task.updated` | A Task run changes state (excluding hook-generated child tasks) | None |
| `webhook` | External or CLI `POST` to `/api/spaces/:id/webhooks/<name>` (never triggered by broadcast events) | `secret` (optional shared secret, max 256 characters) |
| `connection.message` | Someone messages a bot the Space uses as a channel (see [Connection messages](#connection-messages)) | `connections` (connection ids or connector names), `chats` (chat ids), `contains` (text fragments) |
| `connection.event` | A channel's bot hears something other than a message: a reaction, a button press, a member joining, a document edited (see [Connection events](#connection-events)) | `connections`, `chats`, `types` (event types) |
| `session.prompt.submit` | Before a prompt becomes a Turn; the hook can change or block it (see below) | `sessionIds`, `ignoreSessionIds`, `sources` |

`on.labels` is valid only for `session.turn.finalized`, `on.secret` only for `webhook`, `on.connections` / `on.chats` only for `connection.message` and `connection.event`, `on.contains` only for `connection.message`, and `on.types` only for `connection.event`.

## Actions: run, prompt, and uses

Each hook file declares exactly one action.

### `run`: execute a shell command

Runs a shell command in the Space's Sandbox as a child `run_command` task. Supports optional `timeoutSecs` (default `600`, max `1800`) and `env`.

```yaml
schema: cohub.space-hook.v1
on:
  event: space.fs.changed
  paths:
    - "src/**"
  ignore:
    - "**/*.tmp"
  kinds:
    - create
    - modify
timeoutSecs: 300
env:
  NODE_ENV: test
run: |
  set -euo pipefail
  echo "Changed files (${COHUB_HOOK_FS_CHANGE_COUNT}):"
  printf '%s\n' "${COHUB_HOOK_FS_PATHS}"
```

### `prompt`: send an Agent prompt

Sends a prompt to an existing Chat (`prompt.sessionId`, validated to belong to the same Space) or starts a new Chat when `sessionId` is omitted. You can write `prompt` as a plain string or as an object:

```yaml
schema: cohub.space-hook.v1
on:
  event: session.turn.finalized
  labels:
    any:
      - "Review"
prompt:
  title: "Post-turn check"
  text: "Inspect the latest turn output and summarize any follow-up work."
  intent: followup
  accessMode: read_only
  model: claude-sonnet-4-5
  labelRefs:
    - "Automated"
```

Supported `prompt` fields: `text` (required; `content` is accepted as an alias), `sessionId`, `title`, `intent` (`followup` or `steer`), `accessMode` (`read_only` or `full_access`), `model`, `provider`, `thinkingLevel`, and `labelRefs`. Cohub automatically appends a `---` / `Hook context` block containing non-empty event metadata, changed file paths, (for webhooks) the JSON request body, and (for `connection.message` and `connection.event`) the message or event, quoted and marked as made outside Cohub.

### `uses`: invoke a published App Action

Calls a published directory App Action addressed as `username/spaceSlug/appSlug/action`, passing optional JSON-serializable `with` input (max 16 KB) on stdin:

```yaml
schema: cohub.space-hook.v1
on:
  event: checkpoint.created
uses: acme/tools/notifier/send
with:
  channel: releases
```

## Hook context and environment variables

Cohub exports system `COHUB_HOOK_*` variables into every `run` and `uses` execution (and mirrors non-empty values into the `prompt` context appendix). User-declared `env` keys can never override system `COHUB_HOOK_*` keys. Optional keys are exported as empty strings so shell scripts using `set -u` can expand them safely.

- **Always present:** `COHUB_HOOK_PATH`, `COHUB_HOOK_TASK_RUN_ID`, `COHUB_HOOK_EVENT_ID`, `COHUB_HOOK_EVENT_TYPE`, `COHUB_HOOK_SPACE_ID`, `COHUB_HOOK_OCCURRED_AT`, `COHUB_HOOK_EXECUTION_USER_ID`.
- **Event-specific:** `COHUB_HOOK_ACTOR_USER_ID`, `COHUB_HOOK_SESSION_ID`, `COHUB_HOOK_TURN_ID`, `COHUB_HOOK_CHECKPOINT_ID`, `COHUB_HOOK_APP_ID`, `COHUB_HOOK_APP_VERSION_ID`, `COHUB_HOOK_APP_VERSION`.
- **Filesystem (`space.fs.changed`):** `COHUB_HOOK_FS_CHANGE_COUNT`, `COHUB_HOOK_FS_PATHS` (newline-separated, capped at 100 paths), `COHUB_HOOK_FS_KINDS` (comma-separated).
- **Tasks (`task.updated`):** `COHUB_HOOK_TASK_ID`, `COHUB_HOOK_TASK_TYPE`, `COHUB_HOOK_TASK_STATUS`, `COHUB_HOOK_TASK_CHANGED`, `COHUB_HOOK_TASK_ERROR`.
- **Webhooks (`webhook`):** `COHUB_HOOK_WEBHOOK_NAME`, `COHUB_HOOK_WEBHOOK_BODY` (raw JSON string, or `null` when empty).
- **Channel messages (`connection.message`):** `COHUB_HOOK_CONNECTION_ID` (the connection the message came in on), `COHUB_HOOK_CONNECTION_MESSAGE` (JSON: `connectionId`, `connector`, `chatId`, `messageId`, `sender`, `text`).
- **Channel events (`connection.event`):** `COHUB_HOOK_CONNECTION_ID`, `COHUB_HOOK_CONNECTION_EVENT` (JSON: `connectionId`, `connector`, `type`, `chatId`, `messageId`, `actor`, `data`), `COHUB_HOOK_CONNECTION_EVENT_TYPE` (its `type`).

The complete event payload is also saved on the `space_hook` Task run (`payload.data.event`) and can be fetched with `cohub tasks get <taskRunId> --json` or `GET /api/tasks/:id`.

## Prompt hooks: check and change a prompt before it is sent

A `session.prompt.submit` hook runs while a prompt is being sent and waits for the result. Only `run` is supported; `timeoutSecs` defaults to 10 (max 60).

```yaml
schema: cohub.space-hook.v1
on:
  event: session.prompt.submit
run: node .cohub/hooks/rewrite.mjs
onError: continue   # or block
```

The script reads `{ event, context, request, submissionId }` as JSON on stdin, where `request` holds `content`, `model`, `provider` and `thinkingLevel`, and `submissionId` stays the same for one message, including after the sender answers a question.

- Print nothing and exit 0 to send the prompt unchanged.
- Print `{ "request": { … } }` to replace those fields; the next hook sees the result.
- Print `{ "ask": { … } }` to ask the sender before the prompt is sent (see below).
- Exit 2 to block the prompt; stderr is the reason the sender sees, and no Turn is created.
- A failure or timeout follows `onError`: `continue` ignores the hook, `block` blocks the prompt.

The hook runs in the Space sandbox as the Space owner, so prompts from collaborators pass through it too. Cohub still checks the final model and billing as if the sender had chosen them. In a Chat the sender sees what they wrote, with a button to show what was sent; the Turn's statistics list each hook with its result and time and link to its logs.

### Ask the sender to confirm

A hook can hold a message until the sender confirms it, for example before an expensive generation. Print an `ask` with the same questions as `cohub decision` (`noul`, `choice`, `score`; at most 10), plus optional `data` (any JSON up to 16 KB) the hook gets back later:

```json
{
  "ask": {
    "title": "Generate 10 videos?",
    "state": "This costs about $20.",
    "questions": { "go": { "type": "noul", "instructions": "Send it anyway?" } }
  },
  "data": { "estimate": 20 }
}
```

The message does not reach the Agent. The sender sees it on a card above the composer and can answer, or choose **Don't send** to get the text back in the composer. From the CLI, `cohub prompt` prints the `cohub ask answer` command to run; a channel replies "Confirm this message in Cohub to send it", and the connection's owner answers in Cohub. Unanswered, the question expires after 24 hours and the message is not sent.

After the answer, the hook chain continues from the hook that asked; hooks before it do not run again. That hook runs once more with the same `request` and an `ask` field on stdin: `{ id, answers, answeredBy, data }`. It can then let the message through, change it or block it, but not ask again. An answer is input, not consent: a free-text reply is the hook's to judge. A later hook may ask too, at most 5 confirmations per message.

The answer applies the hooks in force when the message is sent. If the hook that asked, or one before it, was changed or removed meanwhile, the message is blocked and the sender is asked to send it again; a hook added meanwhile still runs. If the asking hook fails on its answer, the message is blocked whatever its `onError`. A message blocked after its answer stays on the card, where the sender can put it back in the composer.

A question that cannot be shown blocks the message, even with `onError: continue`: an invalid `ask`, the same hook asking again after an answer, or a message nobody can confirm, such as one an App sends on someone's behalf or a reply another Chat hands back.

## Inbound webhooks

Declare an inbound HTTP webhook by creating `.cohub/hooks/<name>.yml` (or `.yaml` / `.json`) with `on.event: webhook`. The filename stem `<name>` must match `^[a-z0-9][a-z0-9_-]{0,63}$`.

```yaml
schema: cohub.space-hook.v1
on:
  event: webhook
  secret: whsec_replace_me
prompt:
  title: "CI failure triage"
  text: "Inspect the webhook payload and check failing tests in the workspace."
```

### Calling and testing webhooks

- **Trigger endpoint:** `POST /api/spaces/:id/webhooks/<name>` accepts an optional JSON body up to **64 KB** (an empty body becomes `null`) and returns **HTTP 202** with `{ taskRunId, hook, eventId }`.
- **Authentication:** The trigger endpoint does not require a Cohub user token. When `on.secret` is set, callers supply it via the `x-cohub-webhook-secret` header or `?secret=<value>` query parameter (compared in constant time). Omit `on.secret` only if any caller with the Space ID should be able to trigger the hook.
- **Forwarded headers:** Only `content-type`, `user-agent`, and `x-request-id` are forwarded into the event payload; authorization headers, cookies, and signatures are dropped.
- **Listing endpoint:** `GET /api/spaces/:id/webhooks` requires `file.view` permission and returns `{ name, path, action, hasSecret }`—secret values are never exposed.
- **CLI management and local testing:** Webhooks are managed via `.cohub/hooks/` files, the HTTP API, and `cohub spaces webhooks` (there is no separate Webhooks UI page):

```bash
# List declared webhook hooks in a Space
cohub -s <space> spaces webhooks ls

# Print the full URL external services should POST to
cohub -s <space> spaces webhooks url ci-triage

# Trigger a webhook locally with a JSON payload and secret
cohub -s <space> spaces webhooks trigger ci-triage \
  --body '{"branch":"main","status":"failed"}' \
  --secret whsec_replace_me

# Inspect recent hook executions
cohub tasks ls --space <space> --type space_hook
```

## Connection messages

A Space that uses a connection as a channel (see [Channels](/docs/collaborate/channels)) receives each message the channel admits as a `connection.message` event: direct messages, and group messages that mention the bot unless the channel's mention rule is turned off.

```yaml
schema: cohub.space-hook.v1
on:
  event: connection.message
  # Optional. Connection ids or connector names; omit = every channel of the Space.
  connections: [feishu_bot]
  # Optional chat ids; omit = every chat.
  chats: [oc_1a2b3c]
  # Optional. Runs only when the text contains one of these, ignoring case; omit = every message.
  contains: ["://x.com/", twitter.com/, youtube.com/, youtu.be/]
run: |
  text=$(jq -r .text <<<"$COHUB_HOOK_CONNECTION_MESSAGE")
  id=$(jq -r .messageId <<<"$COHUB_HOOK_CONNECTION_MESSAGE")
  cohub spaces channels run "$COHUB_HOOK_CONNECTION_ID" reply_message \
    --input "$(jq -n --arg id "$id" --arg text "Got it: $text" '{messageId:$id,text:$text}')"
```

`COHUB_HOOK_CONNECTION_MESSAGE` is JSON: `{ connectionId, connector, chatId, messageId, sender: { id, name }, text }`. `text` holds up to 8,000 characters. `on.chats` matches the message's own `chatId` exactly; unlike a channel's chats list, it does not match the thread, channel, or server that contains the chat. Links keep their URL in `text` (Feishu rich text as `[label](url)`), so `on.contains` can pick out messages that share a link; messages it skips create no task run and start nothing in the sandbox. It is a coarse prefilter: plain substrings, so write `://x.com/` rather than `x.com/` (which `netflix.com/` also contains), and let the script pick out the links it handles.

### What the hook may do with the bot

The sender is not a Cohub user, so what the hook runs is held to what the channel allows:

- **It cannot use connections directly.** `cohub connections …` answers 403 in what a `connection.message` or `connection.event` hook runs, so a message from outside cannot reach the accounts of the user the hook runs as.
- **It acts on the bot only through the channel's allowed actions.** `cohub spaces channels run <connection> <action> --input '<json>'` runs an action as the connection's owner, and only if that owner allowed it on this channel. No actions are allowed by default; the owner sets the list in **Space Settings → Channels** or with `cohub spaces channels set <connection> --action send_message reply_message`.

The hook itself still runs under the Space owner's identity, like every other hook.

### Hooks and the channel's own Chat

- By default the channel also opens a Chat for the message and answers it. To handle messages only in hooks, set `inbound.chat` to `false` in the channel's config: `cohub spaces channels set <connection> --config '{"inbound":{"chat":false}}'`.
- A message the platform delivers twice fires once, and what the bot itself sends never fires.

## Connection events

Everything else a channel's bot hears is a `connection.event`. A type means the same on every connector, so one hook works on Discord, Feishu / Lark, Telegram and Slack alike:

GitHub channels receive repository events without opening Chats. `chatId` is lowercase `owner/repo` and `data.number` identifies the issue or PR. Filter by: `pull_request.opened`, `pull_request.updated`, `pull_request.review_requested`, `pull_request.closed`, `pull_request.merged`, `review.submitted`, `review.commented`, `issue.opened`, `issue.labeled`, `issue.commented`, `ci.completed`.

| `type` | Discord Bot | Feishu / Lark Bot | Telegram Bot | Slack |
| --- | --- | --- | --- | --- |
| `message.deleted` | A message was deleted | A message was recalled | — | A message was deleted |
| `reaction.added`, `reaction.removed` | Yes | Yes | In groups where the bot is an administrator, and direct chats | In channels the app is in |
| `interaction` | A button or select menu on the bot's message | A button, select or form on the bot's card (`data.value` is the element's value) | A button with data on the bot's message (`data.value`) | A button or menu on the app's message (`data.actionId`, `data.value`) |
| `command` | A slash command the channel declares | — | — | — |
| `bot.added`, `bot.removed` | The bot joined or left a server | The bot was added to or removed from a group | The bot was added to or removed from a group, or started or blocked in a direct chat | The app joined or left a channel |
| `member.joined`, `member.left` | Server members (needs the Server Members intent) | Group members | Group members (the bot must be an administrator) | Channel members |
| `direct.opened` | — | Someone opened a direct chat with the bot | — | — |
| `document.edited`, `base.records_changed`, `calendar.changed` | — | A subscribed document, Base or calendar changed | — | — |

`cohub connections actions <connector>` lists each connector's events, and the connection's page in **Library → Connections** shows each one with when it was last received. What each platform needs before it sends them is in [Channels](/docs/collaborate/channels).

```yaml
schema: cohub.space-hook.v1
on:
  event: connection.event
  # Optional. Omit = every type the Space's channels hear.
  types: [interaction]
  connections: [feishu_bot]
run: |
  value=$(jq -c .data.value <<<"$COHUB_HOOK_CONNECTION_EVENT")
  chat=$(jq -r .chatId <<<"$COHUB_HOOK_CONNECTION_EVENT")
  cohub spaces channels run "$COHUB_HOOK_CONNECTION_ID" send_message \
    --input "$(jq -n --arg chat "$chat" --arg text "Approved: $value" '{receiveId:$chat,text:$text}')"
```

`COHUB_HOOK_CONNECTION_EVENT` is JSON: `{ connectionId, connector, type, chatId, messageId, actor: { id, name, role }, data }`. `actor.role` is `owner`, `admin` or `member` when the platform says, else `null`. `on.chats` works as for `connection.message`; `on.types` rejects unknown types.

A Discord channel's [slash commands](/docs/collaborate/channels#discord-slash-commands) arrive as `command` events. `data` holds the command `name`, its `options` by name (users, roles and channels as `{ id, name }`, attachments as `{ id, name, contentType, size, url }`), the `guildId`, and the `token` the hook answers with:

```yaml
schema: cohub.space-hook.v1
on:
  event: connection.event
  types: [command]
  connections: [discord_bot]
run: |
  token=$(jq -r .data.token <<<"$COHUB_HOOK_CONNECTION_EVENT")
  prompt=$(jq -r .data.options.prompt <<<"$COHUB_HOOK_CONNECTION_EVENT")
  if ./generate.sh "$prompt" image.png; then
    cohub spaces channels run "$COHUB_HOOK_CONNECTION_ID" reply_command_file \
      --input "$(jq -n --arg token "$token" '{token:$token}')" --file image.png
  else
    cohub spaces channels run "$COHUB_HOOK_CONNECTION_ID" reply_command \
      --input "$(jq -n --arg token "$token" '{token:$token,content:"Try again later"}')"
  fi
```

An attachment option is downloaded with `download_attachment --input '{"url":"…"}' --output <path>`. If `data.truncated` is `true`, the options were too long to pass on; `data.token` is still there, so answer in your own words.

- An event in a chat reaches the Space whose channel answers that chat. One outside any chat (a document or calendar change) reaches only the Space whose channel has no chat list, if there is one.
- Events never open a Chat.
- Like messages, events come from outside Cohub: what the hook runs cannot use connections directly and acts on the bot only through the channel's allowed actions.
- An event the platform delivers twice fires once, and what the bot itself does never fires.

## Boundaries and common errors

### Hard limits and execution boundaries

- **File placement:** Only top-level `.yml`, `.yaml`, or `.json` files directly under `.cohub/hooks/` are loaded.
- **Payload and definition limits:** `run` and `prompt` text max **64 KB**; `with` JSON max **16 KB**; `on.secret` max **256 characters**; webhook HTTP body max **64 KB**; `timeoutSecs` defaults to **600 s** and is capped at **1800 s**; `COHUB_HOOK_FS_PATHS` lists up to **100 paths**.
- **Webhook rate limit:** **60 requests per minute per Space** (`429 too many webhook requests`).
- **Execution model:** Hooks run under the Space owner's identity with no separate per-hook permission or approval step and no hook-level concurrency limit. Failed hooks are recorded in the `space_hook` Task run result without automatic queue retries.
- **Cloud workspace loading:** Hook definitions are loaded from the cloud Space workspace; a Local Runtime filesystem is not mounted on the cloud worker.

### Common errors

| Error / symptom | Cause | Fix |
| --- | --- | --- |
| `404 webhook not found` | Unknown Space ID, invalid or missing `<name>`, or wrong/missing `on.secret` (intentionally the same `404` so callers cannot probe names or secrets). | Check `cohub -s <space> spaces webhooks ls` and verify the `x-cohub-webhook-secret` header or `?secret=` value. |
| `409 webhook name is ambiguous; rename one of the hook files` | Two files share the same stem (for example `deploy.yml` and `deploy.json`) with `on.event: webhook`. | Rename or remove one of the conflicting files under `.cohub/hooks/`. |
| `400 webhook body must be JSON` / `413 webhook body exceeds 65536 bytes` | Request body is not valid JSON or exceeds 64 KB. | Send valid JSON under 64 KB (or an empty body). |
| `429 too many webhook requests` | Space exceeded 60 webhook requests per minute. | Back off and retry after the current minute window. |
| `unsupported hook schema ...; expected cohub.space-hook.v1` / `exactly one of run, prompt or uses is required` | Missing/wrong `schema`, or zero/multiple actions defined in one file. | Set `schema: cohub.space-hook.v1` and keep exactly one of `run`, `prompt`, or `uses`. |
| `on.labels is only supported for session.turn.finalized` / `on.secret is only supported for webhook` / `on.connections and on.chats are only supported for connection.message and connection.event` / `on.contains is only supported for connection.message` / `on.types is only supported for connection.event` | Filter used on an incompatible event type. | Remove the filter or switch `on.event` to the supported event. |
| `unknown on.types <type> …; known: …` | `on.types` names a type no connector sends. | Use the types listed in [Connection events](#connection-events). |
| `This channel does not allow <action>` (403) from `cohub spaces channels run` | The connection's owner has not allowed that action on the channel. | Ask the owner to allow it in **Space Settings → Channels** or with `cohub spaces channels set <connection> --action <name...>`. |
| `cohub connections …` answers 403 in a `connection.message` or `connection.event` hook | Hooks for channel messages and events cannot use connections directly. | Use `cohub spaces channels run <connection> <action>` with an allowed action. |
| `app not found` / `app is not published` / `app actions require a directory app` | `uses` points to an unpublished, missing, or non-directory App. | Publish the directory App and use the exact `username/spaceSlug/appSlug/action` reference. |
| File change hook did not fire | Edited files under `.cohub/**`, received a resync-only event without paths, or the file sits in a subdirectory of `.cohub/hooks/`. | Place hook files directly in `.cohub/hooks/` and verify `on.paths` / `on.ignore` / `on.kinds` against non-`.cohub/` files. |

## Next steps

- [Channels](/docs/collaborate/channels) — connect a bot, add it to a Space, and allow actions for `connection.message` and `connection.event` hooks
- [Tasks & Scheduled prompts](/docs/extend/tasks-and-schedules) — inspect `space_hook` Task runs and set up time-based schedules
- [Mods, Skills & Prompts](/docs/extend/mods-skills-and-prompts) — share reusable instructions and skills with hook-triggered Agents
- [Files & Sandbox](/docs/workspace/files-and-sandbox) — how workspace files and Sandbox commands run
- [App development](/docs/developers/apps) — build and publish directory App Actions for `uses` hooks
- [CLI](/docs/developers/cli) — full `cohub` command reference
