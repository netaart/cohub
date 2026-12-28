# Space Hooks (MVP)

Space Hooks let a Space declare asynchronous automation with files under:

```text
.cohub/hooks/*.yml
.cohub/hooks/*.yaml
.cohub/hooks/*.json
```

## Declaration

One file is one hook. The file path is the identity.
Exactly one of `run`, `prompt` or `uses` is required.

```yaml
schema: cohub.space-hook.v1

on:
  event: space.fs.changed
  paths:
    - src/**
  ignore:
    - src/generated/**

env:
  REVIEW_SCOPE: public

run: |
  echo "$REVIEW_SCOPE"
  npm test
```

Prompt action:

```yaml
schema: cohub.space-hook.v1

on:
  event: checkpoint.created

env:
  REVIEW_SCOPE: public

prompt:
  text: summarize the new checkpoint and suggest next steps
  intent: followup
```

Turn finalize with session / source filters:

```yaml
schema: cohub.space-hook.v1

on:
  event: session.turn.finalized
  # Optional allowlist. Omit = all sessions in the space.
  sessionIds:
    - 01JQxxxxxxxx
  # Optional denylist (wins over sessionIds).
  ignoreSessionIds:
    - 01JRyyyyyyyy
  # Optional turn meta.source allowlist (e.g. web_app, cli, channel:qq).
  sources:
    - web_app
    - cli
  labels:
    any:
      - Review
    all:
      - Project/Cohub
    none:
      - Archived

run: |
  echo "session=$COHUB_HOOK_SESSION_ID turn=$COHUB_HOOK_TURN_ID"
```

For `session.turn.finalized`, `labels.any`, `labels.all`, and `labels.none` are optional session label filters. The three groups combine with AND; label refs are matched case-insensitively. The event carries a label snapshot read when the finalized event is dispatched. If that snapshot is unavailable, label-filtered hooks do not match, while unfiltered hooks still run.

`prompt.sessionId` is the **action target** (where to send a follow-up), not a trigger filter.
Trigger filters live under `on` and stay orthogonal to the prompt target:

```yaml
on:
  event: session.turn.finalized
  sessionIds: [chat-a]

prompt:
  sessionId: reviewer-bot
  text: review the last turn
```

Top-level `env` is shared by `run`, `prompt` and `uses`.
Legacy `prompt.env` is still accepted as a fallback.
User env cannot override system keys (`COHUB_*`, etc.).

### App Action (`uses`)

Runs a published App Action in this Space, as the Space owner.
`uses` is `username/spaceSlug/appSlug/action`. `with` is JSON on stdin.

```yaml
schema: cohub.space-hook.v1

on:
  event: webhook

uses: alice/tools/mail-inbox/deliver
with:
  dir: inbox/mail
```

Supported events:

- `space.fs.changed` — optional `paths` / `ignore` / `kinds`
- `space.workspace.ready`
- `session.turn.finalized` — optional `sessionIds` / `ignoreSessionIds` / `sources` / `labels` filters
- `checkpoint.created`
- `app.version.published`
- `task.updated` — fires on task run state transitions (`pending`→`running`→`completed`/`failed`); payload carries the task record and `changed` fields. `space_hook` tasks and the `run_command` children they spawn are filtered out to prevent re-entrant loops.
- `webhook` — an inbound HTTP trigger addressed by file name, see below.
- `connection.message` — a message someone sent to a bot the Space listens on, see [Connection messages](#connection-messages). Optional `connections` / `chats` / `contains` filters.
- `connection.event` — anything else a connection's listener heard: a reaction, a button press, a member joining, a document edited, see [Connection events](#connection-events). Optional `connections` / `chats` / `types` filters.
- `session.prompt.submit` — runs **before** a prompt becomes a Turn and may change or block it, see [Prompt hooks](#prompt-hooks).

## Webhook triggers

A hook with `on.event: webhook` is addressed by file name, not broadcast:
`.cohub/hooks/mail.yml` → `POST /api/spaces/:spaceId/webhooks/mail`.

```yaml
schema: cohub.space-hook.v1

on:
  event: webhook
  secret: wh_a1b2c3

uses: alice/tools/mail-inbox/deliver
```

```bash
curl -X POST https://<api>/api/spaces/<spaceId>/webhooks/mail \
  -H 'content-type: application/json' \
  -H 'x-cohub-webhook-secret: wh_a1b2c3' \
  -d '{"messageId":"...","from":"..."}'
```

`on.secret` is optional. Pass it as `x-cohub-webhook-secret` or `?secret=`.
The JSON body is `COHUB_HOOK_WEBHOOK_BODY` (64 KB max). The response is
`{ taskRunId, hook, eventId }`.

## Connection messages

A Space that uses a connection as a channel (Space settings → Channels, `cohub spaces channels`) receives each message the channel admits as `connection.message`: direct messages, and group messages that mention the bot unless the channel's config drops that rule.

```yaml
schema: cohub.space-hook.v1

on:
  event: connection.message
  # Optional. Connection ids or connector names; omit = every channel of the Space.
  connections: [feishu_bot]
  # Optional chat ids; omit = every chat.
  chats: [oc_1a2b3c]
  # Optional text fragments, matched ignoring case; omit = every message.
  # Skipped messages write no task run.
  contains: ["://x.com/", twitter.com/, youtu.be/]

run: |
  text=$(jq -r .text <<<"$COHUB_HOOK_CONNECTION_MESSAGE")
  id=$(jq -r .messageId <<<"$COHUB_HOOK_CONNECTION_MESSAGE")
  cohub spaces channels run "$COHUB_HOOK_CONNECTION_ID" reply_message \
    --input "$(jq -n --arg id "$id" --arg text "Got it: $text" '{messageId:$id,text:$text}')"
```

`COHUB_HOOK_CONNECTION_MESSAGE` is JSON: `{ spaceChannelId, connectionId, connector, chatId, chatKind, messageId, sender: { id, name, role }, text }`. A `prompt` hook gets it quoted in the hook context, marked as written outside Cohub.

The sender is not a Cohub user, so what the hook runs is held to what the channel allows:

- It cannot use the owner's connections (`cohub connections …` answers 403).
- It acts on the bot with `cohub spaces channels run <connection> <action>`, and only the actions the connection's owner allowed on this channel (`cohub spaces channels set <connection> --action send_message`). None are allowed by default.

The channel still opens a Chat for the message and answers it. Set `inbound.chat` to `false` in the channel's config for a Space that only handles messages in hooks. A message the service delivers twice fires once, and what the bot itself sends never fires.

## Connection events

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

`COHUB_HOOK_CONNECTION_EVENT` is JSON: `{ connectionId, connector, type, chatId, messageId, actor: { id, name, role }, data }` (`role` is `owner`, `admin` or `member` when the platform says, else `null`); a Discord `command` event is answered with `reply_command` or `reply_command_file` and its `data.token`; `COHUB_HOOK_CONNECTION_EVENT_TYPE` is its `type`. Types are listed in [Connections → Events](./connections.md#events); `on.types` rejects unknown ones. An event in a chat reaches the Space whose channel answers that chat; one outside any chat (a document or calendar change) reaches the Space whose channel covers the rest (the one without a chat list), if any. Like messages, events are written outside Cohub: what a hook runs for them acts on the bot only through the channel's allowed actions, and a `prompt` hook gets the event quoted and marked as such.

## Trigger

Every service fans out locally — no HTTP hop, no second PubSub consumer:

```text
domain event (any service)
  ├─ publish realtime envelope  → UI
  └─ enqueue space_hook task    → cohub-tasks (best-effort)
```

Services that trigger directly:

| Service | Realtime | Hook enqueue |
|---|---|---|
| API | local Redis publish | local BullMQ |
| Worker | local Redis publish | local BullMQ |
| Agent | local Redis publish | local BullMQ |
| Gateway | local Redis publish | local BullMQ |

## Execution

All rigorous work happens inside the `space_hook` job:

```text
space_hook task
  → resolve Space owner
  → invalidate/load hook cache
  → match .cohub/hooks/*
  → run    → existing run_command chain
  → prompt → existing session prompt chain
  → uses   → published App Action, run_command chain in this Space
```

Execution and billing use the Space owner:

```text
task_runs.type = space_hook
task_runs.userUuid = space.userUuid
queue = cohub-tasks
```

## Hook cache

Worker loads hooks from the Space workspace PVC:

```text
$SPACE_STORAGE_ROOT/<spaceId>/workspace/.cohub/hooks
```

The API loads them through the provider-aware space fs facade (cloud PVC or local
sandbox relay) and refills the same cache, so webhook triggers work for local
spaces too.

Parsed definitions are cached in Redis:

```text
key: cohub:space-hooks:v1:<spaceId>
ttl: 5 minutes when definitions are non-empty
     30 seconds when definitions are empty (negative cache)
```

Empty results are still cached to avoid readdir on every event for spaces without hooks.
The short negative TTL limits how long a transient PVC miss can hide newly written hook files.
A missing workspace directory is **not** cached as empty — the next event reloads from disk.

The cache is invalidated, and the empty-cache publisher gate is bypassed, when:

- `space.workspace.ready` fires (checkpoint restore / bootstrap finished)
- an `space.fs.changed` event touches `.cohub/hooks/**`

Matching still ignores `.cohub/**` so hook files themselves do not re-trigger `run` / `prompt` actions.

## Hook context env

`run` and `prompt` share the same curated env.
Optional `COHUB_HOOK_*` keys are always exported; absent values are empty strings so scripts under `set -u` stay safe.
The prompt appendix still skips empty values for readability.

Always present:

```text
COHUB_HOOK_PATH
COHUB_HOOK_TASK_RUN_ID
COHUB_HOOK_EVENT_ID
COHUB_HOOK_EVENT_TYPE
COHUB_HOOK_SPACE_ID
COHUB_HOOK_OCCURRED_AT
COHUB_HOOK_EXECUTION_USER_ID
COHUB_HOOK_ACTOR_USER_ID      # "" when unknown
COHUB_HOOK_SESSION_ID         # "" when unbound
COHUB_HOOK_TURN_ID            # "" unless session.turn.finalized
COHUB_HOOK_CHECKPOINT_ID      # "" unless checkpoint.created
COHUB_HOOK_APP_ID             # "" unless app.version.published
COHUB_HOOK_APP_VERSION_ID     # "" unless app.version.published
COHUB_HOOK_APP_VERSION        # "" unless app.version.published
COHUB_HOOK_TASK_ID             # "" unless task.updated
COHUB_HOOK_TASK_TYPE           # "" unless task.updated
COHUB_HOOK_TASK_STATUS         # "" unless task.updated
COHUB_HOOK_TASK_CHANGED        # comma-separated changed fields, "" unless task.updated
COHUB_HOOK_TASK_ERROR          # "" unless task.updated
```

`space.fs.changed` extras (always present for that event; empty string when none):

```text
COHUB_HOOK_FS_CHANGE_COUNT
COHUB_HOOK_FS_PATHS          # newline-separated, hard-capped at 100
COHUB_HOOK_FS_KINDS          # comma-separated
```

`connection.message` extras (always present for that event):

```text
COHUB_HOOK_CONNECTION_ID       # the connection the message came in on
COHUB_HOOK_CONNECTION_MESSAGE  # JSON: spaceChannelId, connectionId, connector, chatId, chatKind, messageId, sender, text
```

`webhook` extras (always present for that event):

```text
COHUB_HOOK_WEBHOOK_NAME      # hook file stem, e.g. "mail"
COHUB_HOOK_WEBHOOK_BODY      # raw JSON body as sent by the caller
```

How it is delivered:

- `run` / `uses`: process env on the `run_command` job (user `env` + system hook env; no temp event file)
- `prompt`: user `env` on the turn; system hook keys on `meta.context.env` for tool execution, plus a short prompt appendix mirrored from system fields

Merge order for process/tool env:

```text
space user env < hook file env < COHUB_HOOK_* / other system keys
```

Also injected by the agent execution context (same as bash tool calls):

```text
COHUB_SPACE_ID
COHUB_USER_UUID
COHUB_EXECUTION_TOKEN
COHUB_SESSION_ID             # when a session is bound
```

Full original event payload remains on the `space_hook` task run:

```text
task_runs.payload.data.event
```

`COHUB_HOOK_TASK_RUN_ID` is the DB `task_runs.id` (UUID) so `GET /api/tasks/:id` can resolve it.

## Prompt hooks

`session.prompt.submit` is a synchronous event (so is
[`generation.submit`](#generation-gates)). It runs while a prompt is
submitted, before credentials, billing and the Turn, and can rewrite the prompt,
switch its model, ask the sender first, or block it. Only `run` is supported.

```yaml
schema: cohub.space-hook.v1

on:
  event: session.prompt.submit
  sources: [web_app, cli]      # optional, like session.turn.finalized
  sessionIds: [01JQxxxxxxxx]   # optional
  ignoreSessionIds: []         # optional

run: node .cohub/hooks/rewrite.mjs
timeoutSecs: 10                # default 10, max 60
onError: continue              # continue | block
```

The script reads JSON on stdin:

```json
{
  "event": "session.prompt.submit",
  "context": { "spaceId": "…", "sessionId": "…", "userId": "…", "source": "web_app", "harness": "cohub", "credential": "platform", "locale": "zh-CN", "env": {} },
  "request": { "content": [{ "type": "text", "text": "…" }], "model": "…", "provider": "cohub", "thinkingLevel": null },
  "submissionId": "…",
  "preferences": {}, "preferenceSources": {}, "state": null
}
```

`submissionId` identifies one sent message and stays the same when the chain resumes after an
answer.

`context.locale` is the language the user reads Cohub in, or null when unknown, and `context.env` is
the environment the client sent with the prompt. A hook words its `ask` or block reason by
them: `const text = messages[context.locale] ?? messages.en`. A client with its own language or units
says so in `env`. Both come from the client, so never authorize by them.

| The script | Effect |
| --- | --- |
| exits 0, prints nothing | the prompt continues unchanged |
| exits 0, prints `{ "request": { … } }` | the given fields replace the request; the next hook sees the result |
| exits 0, prints `{ "ask": { … } }` | the prompt is held until the sender answers, see [Asking before sending](#asking-before-sending) |
| exits 2 | the prompt is blocked; stderr is the reason shown to the sender |
| fails, times out, or prints invalid output | `onError` decides: `continue` ignores the hook, `block` blocks |

Exit 2 is also what bash reports for a syntax error and `grep` for a failure, and
hook scripts run under `set -e`, so such a failure blocks the prompt with its stderr
as the reason. Guard commands that can return 2, e.g. `grep … || exit 1`. `sources`
is the sender's self-reported client and only narrows when a hook runs; a policy
that must hold for every prompt should not filter on it.

`request` may set `content` (text and image blocks), `model`, `provider` and
`thinkingLevel`; omitted fields stay as they were. `context` is read-only. Inline
images arrive as `cohub-media:<n>` tokens; keep a token to keep that image.
Matching hooks run one at a time in file order.

After the chain the server validates the result as if the user had sent it: an
unavailable model, a model a Local Harness Runtime does not offer, or moving a
prompt from the sender's own provider key to platform credits rejects the prompt
with a clear error. Direct `!` shell commands skip prompt hooks; text from a channel
or a connection hook is never one, so it always reaches them.

### Asking before sending

A hook that needs the sender's confirmation prints an `ask` instead of a `request`:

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

`ask` takes the [Ask](asks.md) shape: an optional `title`, an optional `state` and up to 10
`questions`. `data` is any JSON (at most 16 KB) the hook hands itself; it is kept with the Ask, never
shown. A `request` in the same output is ignored. The chain stops there and the message is held on
the server: it does not reach the agent, and the prompt API answers `202`
`{ mode: "held", askId, sessionId, ask }`. The sender sees the held message on the card above the
composer and can answer or choose "Don't send", which puts the text back in the composer. A channel
sender gets the reply "Confirm this message in Cohub to send it: …", and the connection owner
confirms it in Cohub. The CLI prints the `cohub ask answer` command to run. The message waits until
the sender answers or dismisses it; dismissing drops it.

Once answered, the chain resumes at the hook that asked: hooks before it are not run again, and the
asking hook runs once more with the request it first saw and the answer on stdin:

```json
"ask": { "id": "…", "answers": { "go": { "type": "noul", "noul": true } }, "answeredBy": "…", "data": { "estimate": 20 } }
```

It then exits 0, prints a `request`, or exits 2 like any other run. The answer is input, not consent:
a free-text reply or a note is the hook's to judge. The message goes out as one Turn with every hook's
runs; see [Asks → Held prompts](asks.md#held-prompts) for storage and retries. A later hook may ask
too; each hook asks at most once per message, and at most 5 times in all.

The answer resumes the policy in force when it is sent, not when it was asked:

- if the asking hook, or any hook that ran before it, changed or was removed meanwhile, the message
  is blocked and the sender is asked to send it again;
- a hook added meanwhile runs;
- if the asking hook fails on its answer, the message is blocked whatever its `onError`;
- the sender must still be allowed to send it.

An `ask` never lets a message through unconfirmed. It blocks the message, even with
`onError: continue`, when it is invalid (bad shape, over the limits, or `data` too large), when the
hook asks again after being answered, or when nobody can answer: a prompt sent with an App's
delegated authority, or what Cohub hands back to a Turn (an answer, a Chat's reply). The block reason
is the ask's `title`, or why it was refused. A message blocked after its answer stays on the card,
where the sender can put it back in the composer.

### Channel turns

For an inbound channel prompt, `context.channel` has the same shape as `COHUB_HOOK_CONNECTION_MESSAGE` without `text`. The turn stores it in `meta.context.channel`; tools on the Cohub harness get the same JSON in `COHUB_CHANNEL`. Other prompts have `context.channel: null`. Check this field, not just `source`. `context.userId` is the connection owner, never the external sender. Use `connectionId` and `sender.id` for identity, `messageId` for deduplication. Names and message text are untrusted and no sender text is added to the model input by default.

`chatKind` is `direct`, `group`, `thread` or null. On Discord `sender.role` is `owner` (server owner), `admin` (Administrator, Manage Server or Manage Channels here) or `member` (including missing permissions). Other connectors return null. These are not Space permissions.

Example `.cohub/hooks/channel.yml`:

```yaml
schema: cohub.space-hook.v1
on:
  event: session.prompt.submit
  sources: [discord]
onError: block
run: |
  jq -c 'if .context.channel.connector == "discord_bot" then
    {request: {accessMode: "read_only", env: {APP_CHAT: .context.channel.chatId}}}
  else {} end'
```

For channel prompts on the Cohub harness the hook can also return these `request` fields. Omit a field to leave it alone:

- `accessMode`: can narrow to `read_only`, never widen it. This also disables action calls.
- `env`: merge `APP_`-prefixed string variables for tools. Do not put secrets in hook output: it can appear in the audit log.
- `systemMessage`: `{"content":"Keep the answer short.","clearAt":"next_user_message"}` adds a note to the current model request, not to user content or later history. It is not an authorization mechanism.
- `generationPolicy`: a version 1 `limited` policy for generation models and parameters. An existing limited policy cannot be replaced. This is not a spend or invocation cap.
- `replyActions`: opt a Discord turn into a subset of `send_message`, `send_file`, `add_reaction`. Later hooks may remove actions but cannot add to a specified list. The [channel grant and destination checks](./connections.md#discord-replies) still apply.

The SDK exports `PromptHookInput`, `PromptHookRequest` and `ChannelMessageContext`. Each channel message runs separately, but messages in the same Chat still share history. For public bots that should never run an agent, disable the Chat bridge and use `connection.message` instead.

### Where they run

- **Space hooks** (`.cohub/hooks/`) run in the Space sandbox as the Space owner,
  through an agent `prompt_hook` job the API or worker waits on. They receive the
  usual hook env and an execution token, but prompts sent with that token are
  rejected so a hook cannot trigger itself. Prompts from Space collaborators go
  through the owner's hooks.
- **Platform hooks** (`.cohub/platform-hooks/` in the Platform Space, published to
  `<PLATFORM_CONFIG_ROOT>/platform/.cohub/platform-hooks/`) run as a subprocess of
  the API or worker with cwd `<PLATFORM_CONFIG_ROOT>/platform`, so whoever can
  save the Platform Space runs code inside those services. They run after Space
  hooks for every Space, so they see the final request. They inherit only
  `PATH`, locale and timezone, plus the service variables named in `passEnv`:

```yaml
schema: cohub.space-hook.v1
on:
  event: session.prompt.submit
passEnv: [MODERATION_API_KEY]
onError: block
run: node .cohub/platform-hooks/moderate.mjs
```

A Space without matching prompt hooks pays one cached definition read. Platform
hook files are re-read at most every 10 seconds; a file that stops parsing keeps
its last valid version. At most 16 platform hook processes run per service, and
waiting for a slot counts toward the hook's timeout. Only `session.prompt.submit` and
[`generation.submit`](#generation-gates) are supported. A failed platform hook shows
the Space only the kind of failure (`exit 1`, `timed out`, `invalid output`);
its output goes to the service log.

### Chat state and file preferences

Both `session.prompt.submit` and `generation.submit` support these independent, optional
fields on the hook definition:

```yaml
schema: cohub.space-hook.v1
on:
  event: generation.submit
preferences: generation-cost
stateVersion: 1
onError: block
run: node .cohub/hooks/cost.mjs
```

`stateVersion` (a positive integer) enables a private JSON object for this chat, `context.userId`,
hook scope and path. Input `state` starts at `null`. Return a top-level `state` object to replace it
(max 16 KiB UTF-8), `null` to clear it, or omit the field to leave it alone. Without `stateVersion`
there is no state read or write. Increase the version when the meaning changes; a version mismatch
reads as `null`. Forks start empty. Deleting a chat removes its rows. State is **not** `ask.state`
(the card's display), `data` (the current question's continuation), or a generation permit.

For example, to remember a choice after a confirmation, not the entire history of answers:

```js
const { ask, state, preferences, quoteUsd } = JSON.parse(await new Response(process.stdin).text());
const showEstimate = state?.showEstimate ?? preferences.showEstimate ?? true;
if (ask?.answers.display?.choice === "hide-in-chat") {
  console.log(JSON.stringify({ state: { ...state, showEstimate: false } }));
} else if (showEstimate && !ask && quoteUsd !== null) {
  console.log(JSON.stringify({ ask: { questions: { display: {
    type: "choice", instructions: `Estimate: $${quoteUsd}. Show estimates for later requests?`,
    criteria: { show: "Show estimates", "hide-in-chat": "Hide in this chat" }
  } } } }));
}
```

Only a successful hook that **does not ask** stages a write. A held prompt carries earlier hooks'
staged writes through resume; generation retries rerun the chain. Writes commit as a batch after
the prompt or at least one generation task queues, not when the person clicks, and not on a block
or failed submission. Concurrent writes compare revisions. A stale batch or storage failure is logged
and dropped without retrying a queued request. Don't use this for counters, billing or authorization.
Keep mandatory policy separate from preferences. State is visible to the hook code; don't store secrets.
On inbound channels, `context.userId` identifies the connection owner, not the external sender.
The base request retains its 1 MiB input budget; settings have separate limits.

`preferences` names a read-only namespace in `.cohub/hook-preferences.json` (version 1, max 16 KiB
per file). Use letters, digits, `-`, `_` or `.`, starting with a letter or digit, up to 128 characters.
Multiple hooks can share a namespace without sharing state. For example:

```json
{
  "version": 1,
  "hooks": { "generation-cost": { "showEstimate": true, "thresholdUsd": 5 } }
}
```

Fields are resolved from low to high priority: published platform, enabled Mods in mount order
(latest saved snapshots, cached up to 15 seconds), published Home Space of the acting user, then the
live Space file. Each field replaces the whole previous value, including arrays and objects. Missing
fields inherit. Invalid files are ignored with a warning, as are layers exceeding the 64 KiB resolved
budget including sources. Input `preferenceSources` maps fields to `platform`, `mod:<slug>`, `user` or
`space`. Session overrides are kept separate: read `state` first as above, and write only overrides,
not a copy of the resolved defaults. Clearing an override restores inheritance.

**Visibility:** in platform and Home files, `hooks` is for platform hooks only. To share a namespace
with Space hooks, explicitly add `"spaces": { "<spaceId>": { "generation-cost": { "showEstimate": true } } }`
at the file root. Any hook in that Space declaring the namespace can then read it. Mod and live Space
`hooks` entries are available to both scopes. None of these files grants consent.

Open **Statistics → My hook settings** in the chat menu, or use:

```sh
cohub spaces sessions hook-settings <sessionId>
cohub spaces sessions hook-settings <sessionId> --clear <revision>
```

SDK: `session.hookSettings()` and `session.clearHookState(revision)`. HTTP: `GET /api/spaces/:id/sessions/:sessionId/hook-settings`
and `DELETE` on the same path plus `/:revision` (409 if stale). Only the signed-in person's own entries
are available. Platform state, removed hooks and hooks without file visibility expose only an opaque
revision and scope for resetting. Resetting never changes files, other people’s choices or past Asks.

### Records and display

- The Turn stores what was sent. `session_turns.meta.hooks` keeps a summary:
  each run's path, status (`passed`, `changed`, `asked`, `blocked`, `failed`), changed
  fields, duration and short error; `original` (what the user wrote, when content
  changed); `requested` (the user's model and thinking level, when they changed);
  and `taskRunId`. The next Turn continues the user's own model choice.
- Each prompt that ran hooks writes one finished `space_hook` task run with every
  hook's exit code, stdout and stderr (16 KB each). Hooks with `stateVersion` omit stdout.
  Platform hooks record their outcome only, never their output.
- Web shows what the user wrote, with a button to switch to what was sent. The
  model label shows the model used and names the original on hover. Turn
  statistics list each hook with its result and time and link to the task run;
  hook time is its own segment before queueing. Session statistics count hook
  runs, failures and blocked prompts.
- A blocked prompt creates no Turn. The API answers `422` with
  `{ code: "prompt_blocked", hook, reason, taskRunId }`; Web keeps the draft, and
  channels reply with the reason. A held prompt creates no Turn until it is answered.
- CLI prints one `hooks` line after sending when a hook changed, blocked or failed;
  `turns get` shows the original prompt (`--sent` for what was sent).

Deploy the agent before the API and worker: older agents reject the new
`prompt_hook` job, and prompts in Spaces with prompt hooks would fall back to
`onError`.

## Draft feedback with `onChange`

Both `session.prompt.submit` and `generation.submit` can declare a second command next to `run`.
Nothing runs on selection changes unless the hook that **asked** declared `onChange`.

```yaml
schema: cohub.space-hook.v1
on:
  event: generation.submit
run: node .cohub/hooks/count.mjs
onChange: node .cohub/hooks/price.mjs
```

For example, `count.mjs` lets the person pick a count, then returns a request change. It treats
free text and notes as a reason to stop, not permission to spend:

```js
import { readFileSync } from 'node:fs';
const { request, ask } = JSON.parse(readFileSync(0, 'utf8'));
const counts = [...new Set([1, 2, 4, request.count])];
if (!ask) {
  console.log(JSON.stringify({ ask: {
    questions: { count: { type: 'choice', instructions: 'How many images?',
      criteria: Object.fromEntries(counts.map(n => [n, String(n)])) } },
    defaults: { count: { type: 'choice', choice: String(request.count) } }
  } }));
} else {
  const pick = ask.answers.count;
  if (pick?.type !== 'choice' || pick.text || !counts.includes(Number(pick.choice))) process.exit(2);
  console.log(JSON.stringify({ request: { count: Number(pick.choice) } }));
}
```

`price.mjs` uses the SDK in the Space. The estimate is a display hint, not authorization:

```js
import { readFileSync } from 'node:fs';
import { CohubClient, generationEstimateRequest } from '@neta-art/cohub';
const input = JSON.parse(readFileSync(0, 'utf8'));
const pick = input.ask.answers.count;
if (pick?.type !== 'choice') process.exit(0);
const client = new CohubClient();
try {
  const request = generationEstimateRequest(input);
  const { amountUsd } = await client.generations.estimate({ ...request, count: Number(pick.choice) });
  console.log(JSON.stringify({ state: amountUsd == null ? 'Estimate unavailable' : `Estimated: $${amountUsd}` }));
} finally { client.dispose(); }
```

- Input is the original hook input plus `ask: { id, answers, data }`. Answers are a **partial, untrusted draft**; there is no `answeredBy`. The original input and defaults are private to the pending interaction and removed on settlement.
- Print only `{ state?, questions?, defaults? }`. `state` replaces the display context (not Hook State). Question keys replace or add questions against the original set on each call. Supply defaults for changed questions if needed. Keep the output stable for a given selection. The UI preserves valid picks.
- Drafts never resume a Turn, consume a permit, commit Hook State or run the rest of the chain. The server calls the handler again on submission to validate the final questions. A failed handler or changed hook definition prevents submission; the person can retry or dismiss.
- Keep the command fast and side-effect free. Timeout is capped at five seconds. The Space command's draft execution token only permits multimodal model listing and cost estimation in its own Space, subject to normal permissions. This does **not** isolate filesystem writes, external services or other credentials in the Sandbox. Platform commands still run without an execution token.

## Generation gates

`generation.submit` runs before a generation in a chat is admitted, whether it comes from
`cohub generate`, an App or the Web composer, and lets it through, blocks it, or asks the person
first. A generation that starts a new chat is gated too; one run outside any chat is not. Nothing is
gated until a Space or the platform adds such a hook. Only `run` is supported; `timeoutSecs` and `onError` work as
for prompt hooks, and matching hooks run one at a time in file order.

```yaml
schema: cohub.space-hook.v1

on:
  event: generation.submit

run: node .cohub/hooks/cost-gate.mjs
```

The script reads JSON on stdin:

```json
{
  "event": "generation.submit",
  "context": { "spaceId": "…", "sessionId": "…", "turnId": "…", "userId": "…", "source": "bash", "canAsk": true, "locale": "zh-CN", "env": {} },
  "request": { "model": "seedance-2-0", "parameters": { "duration": 10 }, "count": 1, "content": [{ "type": "text", "text": "…" }] },
  "quoteUsd": 2.4,
  "turn": { "modelUsd": 0.31, "generationUsd": 1.2, "pendingUsd": 2.4 },
  "preferences": {}, "preferenceSources": {}, "state": null
}
```

`quoteUsd` is the most the request can cost the person when the model has a configured ceiling, and
null otherwise; a hook can also estimate from `model` and `parameters`. `turnId` is the agent Turn
that submitted it, or null. Inline media arrives as its `sha256`. `canAsk` is false when nobody can
answer, so an `ask` would block. `locale` and `env` are those of a [prompt hook](#prompt-hooks), `env`
being what came with the prompt that started the Turn.

`turn` is what that Turn has cost so far, or null without a Turn: `modelUsd` for its model calls at
list price, `generationUsd` for its finished generations as charged, and `pendingUsd` for its
unfinished ones at their quotes, since a generation is charged only once it succeeds. `pendingUsd` is
null when one of them had no quote. Generations submitted at the same moment may miss each other.

| The script | Effect |
| --- | --- |
| exits 0, prints nothing | the generation is admitted |
| exits 0, prints `{ "request": { … } }` | apply and validate the changes, reprice, then pass the effective request to the next hook |
| exits 0, prints `{ "ask": { … } }` | refused with 409 `generation_needs_confirmation` and the Ask, until the person answers |
| exits 2 | refused with 403 `generation_blocked`; stderr is the reason |
| fails, times out, or prints invalid output | `onError` decides: `continue` ignores the hook, `block` blocks |

`request` may change `model`, `count`, `parameters`, `meta` and `content`, never identity or billing context. For the same model, `parameters` and `meta` merge by top-level key (`null` removes a key); switching models starts fresh for both. `content` replaces the list; echo an inline source's `sha256` and `mediaType` unchanged to reuse it once per input occurrence. Invalid changes block. Return `ask` or `request`, not both. Place policy checks after transformations. A higher final quote than an earlier confirmation requires a separate confirmation; an unavailable replacement for a known quote blocks execution.

[Chat state and file preferences](#chat-state-and-file-preferences) work as for prompt hooks.
`ask` and `data` take the same shape as a prompt hook's. When the same person submits the same
request again after the answer, the hook that asked runs with the answer on stdin (`ask: { id,
answers, answeredBy, data }`) and decides again; asking again then blocks. Later hooks may ask in
turn, each keeping its own answer. The answers are spent together on the one run they let through. From an agent's tool call the Turn suspends at that call and resumes with the outcome; see
[Asks → Generation gates](asks.md#generation-gates). When nobody can answer (a Turn from a channel or
with App authority), an `ask` blocks the generation with its title.

### Gating every Space

A platform hook on `generation.submit` gates the generations of every Space. It runs after the
Space's own hooks, as [platform prompt hooks](#where-they-run) do: as a subprocess of the API, with
no execution token, its path and output hidden from Spaces. This one, in
`.cohub/platform-hooks/turn-spend.yml`, asks once a Turn would go over $5:

```yaml
schema: cohub.space-hook.v1

on:
  event: generation.submit

env:
  ASK_ABOVE_USD: "5"

run: node .cohub/platform-hooks/turn-spend.mjs
```

```js
const { turn, quoteUsd, request, context, ask } = JSON.parse(await new Response(process.stdin).text());
if (ask) {
  if (ask.answers.go?.noul) process.exit(0);
  console.error("Not confirmed");
  process.exit(2);
}
// A person's own click is its consent, and asking where nobody can answer would block.
if (!turn || !context.canAsk) process.exit(0);
const used = turn.modelUsd + turn.generationUsd;
// An unknown price asks too: null is not free.
if (turn.pendingUsd !== null && quoteUsd !== null && used + turn.pendingUsd + quoteUsd <= Number(process.env.ASK_ABOVE_USD)) process.exit(0);
const usd = (amount) => (amount === null ? "an unknown amount" : `$${amount.toFixed(2)}`);
console.log(JSON.stringify({
  ask: {
    title: `Spend up to ${usd(quoteUsd)} more?`,
    state: `This turn has used ${usd(used)}, and ${usd(turn.pendingUsd)} is still running.`,
    questions: { go: { type: "noul", instructions: `Generate with ${request.model}?` } },
  },
}));
```

An answer covers one request, so past the limit each further generation of the Turn asks again.

## MVP limits

- No dedicated hook permissions / approval model
- No hook-level concurrency control
- Local sandbox workspaces are not mounted on Worker; hook discovery currently assumes cloud PVC access
- History is stored in existing `task_runs` rows of type `space_hook` **only when at least one hook matched**
- Dispatch lives on `cohub-system` and never writes `task_runs`
- Hook failures are recorded in the task result but do not trigger BullMQ retry (avoids duplicate execution storms)
- Task results include `definitionsCount`, `matchedCount`, and `cache` (`hit` | `miss`)
- Matched definitions are fingerprinted at dispatch and verified again before execution
- `.cohub/**` paths are always ignored in fs hook matching to prevent self-trigger loops
