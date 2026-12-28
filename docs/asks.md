# Asks

An Ask puts structured questions to a person in a Session and acts on the answer. Its input is the
`{ state, questions }` a [decision model](decisions.md) answers, with the same `noul`, `choice` and
`score` question types. A `choice` may describe its options (`details`, keyed like `criteria`) and take
several picks (`multiple: true`, answered `{ type: "choices", choices }`). A person may always answer in
their own words (`{ type: "text", text }`) or add a note (`text`) to a pick; answers carry no
probabilities. Types and limits live in
`packages/protocol/src/ask.ts`, the service in `packages/core/src/asks/service.ts`.

`defaults` optionally maps question keys to initial answers in the same format as `answers`. They
are validated but never submitted automatically. Ask cards with defaults or a change handler require
an explicit submit, including a single choice. Use `cohub ask --input` to provide defaults.

A pending Ask with `canChange: true` supports [draft feedback](space-hooks.md#draft-feedback-with-onchange).
Call `session.changeAsk(id, partialAnswers, { signal })` or `cohub ask change <id> count=2` to get the
updated question set **without** answering. Only the person asked can do this. Send the complete
current draft, not a delta. The Web client debounces changes, ignores superseded responses and
keeps edits local to the current client. Use `--answers` for options introduced by a prior update.

An Ask is a persisted request for a person's input. Nothing waits in memory for it: when an agent's
tool call asks, the Turn is suspended at that call and costs nothing until the Ask settles. It
belongs to a Session and, when an agent asks, to the asking Turn and tool call. Asks are kept in
`v2.session_asks` for audit.

An answer is not an approval. What happens next is decided by whoever asked: the agent reading the
answer, or the hook that receives it. A free-text answer, a dismissal or an expiry never counts as
consent.

## Lifecycle

Two state machines, kept apart:

- **`status`** — whether the person answered: `pending` → `answered` | `cancelled` | `expired`. A
  cancelled Ask says why in `cancelReason`: `dismissed` (the person closed it), `steered` (they sent
  a new message instead) or `stopped` (they stopped the Turn).
- **`continuation`** — what settling does next, fixed at creation.

| Continuation | When | What settling does |
| --- | --- | --- |
| `none` | Asked outside a Turn's tool call (a person, script, App, or a background or direct shell command) | Nothing; the caller reads the answer |
| `suspend` | Asked from an agent Turn's tool call | Resumes the suspended Turn at that call (see [Suspended Turns](#suspended-turns)) |
| `resume` | A prompt hook asked about a message | Sends the held message, resuming the hook chain (see [Held prompts](#held-prompts)) |
| `live` | A local Harness's Turn asked | Nothing to resume: the Harness waits in place for the answer (see [Local Harnesses](#local-harnesses)) |

Answering a `resume` Ask sets `continuation.status: pending` and queues the `session.ask.continue`
job, which ends in one of:

| Status | Meaning |
| --- | --- |
| `completed` | The held message was sent |
| `blocked` | A prompt hook turned it away |
| `failed` | It could not run: the sender lost access, the model is gone, or 5 attempts failed |
| `dropped` | The person let a `blocked` or `failed` continuation go |

`continuation.turnId` names the Turn it produced; `continuation.error` says why it stopped.

A `blocked` or `failed` continuation waits on the person again: it stays in the pending list and the
Session's `awaitingInput`, and the Web card shows why with **Retry** (failed only) and **Back to
composer** / **Dismiss**. Answering again with the same answer retries (`canRetry` is true for the
person asked); dismissing drops it. The sweep drops one nobody acted on for 7 days.

## Suspended Turns

A cloud agent runs `cohub ask` (or a gated `cohub generate`) inside a bash tool call. The API binds
the Ask to the calling Turn and tool call (`COHUB_TOOL_CALL_ID`), one Ask per call, and the CLI prints
`Waiting for an answer (ask <id>).` and exits with code 75. When the call returns, the runtime looks
the Ask up by Turn and tool call, whatever the exit code, and suspends the run there:

- the calls before it in the batch have run; the calls after it wait, because a batch runs in order;
- the round so far is persisted (`v2.session_messages`), and the Turn becomes `suspended` with
  `meta.suspension = { askId, toolCallId, output, messageId, ordinal, suspendedAt }`;
- no worker, job or sandbox lease is held, and there is no deadline unless the asker set one.

The Ask settles in one of four ways, each waking the Session (`reason: "ask"`); the sweep wakes any
suspended Turn whose Ask settled more than a minute ago, in case a wake was lost. The agent claims the
Turn again (`suspended` → `running`), rebuilds its context from the database, and completes the
waiting call with the call's own output followed by the outcome:

| Outcome | The waiting call's result | The calls after it | Then |
| --- | --- | --- | --- |
| Answered | `The person answered.` and each answer | Run | The Turn goes on |
| Expired | `No answer came before the deadline.` | `Not run: an earlier call in this batch did not complete.` | The model goes on |
| Dismissed | `The person dismissed the question without answering.` | Not run | The Turn ends, interrupted |
| Steered | `The person sent a new message instead of answering.` | Not run | The Turn ends; the steer runs next |
| Stopped | `Stopped by the person.` | Not run | The Turn ends, stopped |

The resumed round updates the row persisted at suspension in place, keeping its usage and billing.
While a Turn is suspended, follow-ups queue behind it; a steer takes the Ask's place, and Stop
settles the Ask as `stopped`. A Turn's `durationMs` counts only the time it ran (`meta.pausedMs`
holds the time it was suspended). A Turn that ends any other way (failed, stopped, recovered after
a crash, or completed because the asking call failed) cancels its open Asks as `stopped`.

A background command (`run_in_background`) or a person's direct shell command has no tool call to
suspend: its Ask is `none`, and the CLI waits in place. So does a command that outlived its call (one
started with `&`) or its Turn: a call can be suspended only while it runs. When the call returns, the
agent and the API race for the Redis key `ask:call:<COHUB_TOOL_CALL_ID>`; the API claims it just
before inserting a `suspend` Ask, the agent right after the call returns, and whoever loses yields.
A Turn that is not `running` gives its calls to nobody.

## Local Harnesses

A [local Harness](local-runtime.md) runs in a process Cohub cannot suspend, so its Turn waits in place
while it asks. Its Asks are `live`: bound to the Turn, put to the person who sent it (not the
Runtime's owner, whose credentials the Harness's tools use), and open for at most 30 minutes, since
the waiting Turn holds its Session. Two ways in:

- **`cohub ask`** in a tool call. The request names its Turn (`COHUB_TURN_ID`); the API binds it when
  that Turn is the Runtime's running local Turn and its owner is the caller. The command then waits
  until the Ask settles rather than 60 seconds. A tool timeout that kills it leaves the Ask open, and
  `cohub ask get <id> --wait` reads it.
- **The Harness's own question tool**: Claude Code's `AskUserQuestion` and Codex's
  `request_user_input`. The Runtime sends an `ask` native event with the tool call's id; asking again
  for the same call (after a reconnect) returns the same Ask. Options become `criteria` and their
  descriptions `details`; a multi-select question is `multiple`. A person's answer or dismissal is
  pushed back as `runtime.ask.settled` through whichever Gateway holds the Runtime; expiry needs no
  push. Questions Cohub cannot show as a choice (fewer than two options) and Codex secrets are refused,
  as before.

| Outcome | The Harness gets | Then |
| --- | --- | --- |
| Answered | The picked labels, then any words | The Turn goes on |
| Expired | `No answer came before the deadline.` | The model goes on |
| Dismissed | `The person dismissed the question without answering.` | The model goes on |
| Steered / Stopped | The Turn is already stopping | The Ask closes as `steered` / `stopped` |

The Agent closes a local Turn's open Asks when it ends, as a steer or a stop; one whose outcome is
uncertain keeps them for recovery. A lost connection or push keeps the Harness waiting: it asks again
on reconnect and every minute, and only the server decides an Ask expired. An outcome it still cannot
read 5 minutes past the deadline ends the wait with an error naming the Ask. The sweep closes Asks
whose Turn ended. A Turn from a channel cannot ask (422 `ask_unanswerable`).

## Generation gates

A `generation.submit` hook (see [Space hooks](space-hooks.md#generation-gates)) can ask before a
generation is admitted. The API refuses the request with 409 `generation_needs_confirmation` and the
Ask, which carries `subject: { kind: "generation" }`, the request's digest and the quote the person
saw. From an agent's tool call the Turn suspends as above.

When the person picks an answer without words and the call was a lone `cohub generate` (quoted
arguments, nothing to expand, chain or redirect), the resumed Turn runs that same call again, and
the calls after it: the hook decides with the answer, and the model sees only the final result. A
hook that asks again suspends the call again, up to 3 times. Otherwise the waiting call's result
starts with `Not run: this generation needed the person's confirmation.`, gives the answer, and ends
with `If the answer allows it, run the same command again.`; the calls after it do not run.

The same person submitting the same request again (same model, parameters, count and inputs; URLs
match exactly, so a re-signed URL is a new request; inline media is hashed) finds the answered Ask,
and the hook that asked runs again with the answer and decides. When several hooks ask, each asks in
turn and each gets its own answer. An answer covers one run and the price the person saw: all
answers a run used are spent together when the request is admitted (`consumedAt`), given back if
the run never starts, and ignored if the quote has risen. A hook that turns an answer down
(403 `generation_blocked`) spends it and any older answer it held for the request, so submitting
again asks afresh; an answer the hook failed on is kept for the next try. The CLI reuses its upload
of an unchanged local input, so running the same command again sends the same request. Outside a
Turn's tool call, `cohub generate` waits for each answer and submits again itself.

## Who asks and answers

- **Asking** needs `session.prompt.readonly` on the Session. The person asked is the user whose
  credentials created the Ask (`answererId = requestedBy`); an agent's Ask goes to the person whose
  Turn it runs, and a held message's Ask to its sender. A local Harness asks as its Runtime's owner,
  so its `live` Asks go to the Turn's sender instead.
- **Answering** is for that person only (403 `ask_not_answerer`). Execution tokens, App sessions and
  preview sessions cannot answer anyone's Ask (403 `ask_answer_requires_person`), so an agent, hook
  or App never answers in a person's name.
- **Cancelling** is for the asker or the person asked. An execution token may withdraw only an Ask
  its own Turn created; App sessions, preview sessions and execution tokens without a Turn cannot
  cancel (403 `ask_cancel_requires_person`), so a held message or another Turn's question is never
  dropped behind the person's back.
- **Continuing** runs as the original actor under current permissions: a follow-up as the person
  asked, a held message as its sender, each re-checked when it runs. `answeredBy` records who
  confirmed.
- **Unreachable askers.** A Turn that came from a channel (Feishu, Slack, …) or runs with
  App-delegated authority cannot ask: its sender is not in Cohub, or its authority ends with the
  request. The API answers 422 `ask_unanswerable`; the agent should ask in its reply instead.
- Anyone who can view the Session sees that an Ask exists; held message content is returned only to
  the person asked, and a platform hook's path is never exposed (`trigger` shows only its event).

## API

Under `/api/spaces/:id/sessions/:sessionId/asks`:

| Route | Body / query | Notes |
| --- | --- | --- |
| `POST /` | `{ title?, state?, questions, defaults?, expiresInMs? }` | 201 `{ ask }`; body at most 128 KB (413 `ask_too_large`) |
| `GET /` | `?status=all` | What waits on a person (open, or a stalled continuation), oldest first; `all` returns the latest 50 of any status |
| `GET /:askId` | `?waitMs=` (≤ 25000) | `{ ask }` |
| `POST /:askId/change` | `{ answers }` | Partial draft → `{ state?, questions, defaults? }`; never settles the Ask |
| `POST /:askId/answer` | `{ answers }` | Every question answered once; `invalid_answer` (400 or 422) otherwise. Repeating it returns the first answer and retries a stalled continuation |
| `POST /:askId/cancel` | | Dismisses an open Ask, or drops a stalled continuation; repeating is a no-op |

Settled Asks answer 409 `ask_answered` / `ask_cancelled` or 410 `ask_expired`; a Session with 20 open
Asks answers 429 `too_many_asks`.

## Held prompts

A `session.prompt.submit` hook can ask before a message is sent (see
[Space hooks → Asking before sending](space-hooks.md#asking-before-sending)). The prompt never enters
the agent's context and the prompt API answers 202 `{ mode: "held", askId, sessionId, ask }`.
`holdPrompt` stores, on the Ask:

- `heldPayload` — the submission as sent (no credentials; those are resolved again when it runs);
- `heldResume` — where the chain stopped: the asking hook, the hooks already run, a revision of each
  of their definitions, the request the asking hook saw, its `data` and the runs so far;
- `submissionId` — the message's `clientMessageId`, shared by every Ask about that message.

Held Asks use `initiator: "automation"` and a `trigger` naming the hook, with no deadline.
Only a message someone wrote can be held. What `resumeSession` hands back (an answer, a Chat's
reply, a desktop command's outcome) is not: a hook that asks about it blocks it instead.

**One message, one Turn.** A retried submission finds the latest Ask about it, answered or not,
rather than opening another; only a later hook in the resumed chain opens a new one (a unique index
on the Session and `submissionId` while pending). Several hooks may ask about
the same message in turn, each at most once, and at most 5 Asks per message; past that the message is
blocked. However many Asks it goes through, the message keeps its `clientMessageId`, so it becomes at
most one Turn.

**Resuming applies the policy in force now.** Sending the held message submits the saved payload
again with `askId` and `resumeAsk`, so permissions, model, credentials and hooks are those of now:

- the sender must still be allowed to prompt with the held access mode;
- the asking hook and every hook before it must be unchanged (same definition revision); if any
  changed or went away, the message is blocked with "send it again", because the answer was given
  to other rules;
- hooks added since still run;
- the asking hook decides on its answer; if it fails then, the message is blocked whatever its
  `onError`;
- a held steer is sent as a follow-up, since the Turn it meant to steer may be gone.

If a later hook asks, that is a new Ask about the same message and this one completes. Dismissing
the Ask drops the message; Web's "Don't send" dismisses it and puts the text back in the composer.

## What is and isn't enforced

| Capability | |
| --- | --- |
| An agent's tool call asks the person and its Turn resumes at that call with the answer | Yes |
| The platform requires a confirmation before a prompt is sent | Yes, with a `session.prompt.submit` hook |
| The platform requires a confirmation before a generation runs | Yes, with a `generation.submit` hook of the Space or the platform, for generations in a chat |
| A confirmed cost caps what the Turn then spends | No; a hook confirms one request at its quote, though it can weigh what the Turn has spent |

## Jobs

Both run on the system queue (`apps/worker/src/system/jobs/session-asks`):

- `session.ask.continue` (`{ askId }`, job ID `ask-continue-<askId>`) runs one continuation. It is
  safe to repeat; failed and finished jobs are removed so a later retry is never deduplicated away.
- `session.ask.sweep` runs every 30 seconds in batches of 200. It marks overdue Asks `expired` and
  wakes their suspended Turns, wakes suspended Turns whose Ask settled over a minute ago (a lost
  wake), re-queues continuations pending for 2 minutes (a lost job), drops continuations stalled for
  7 days, cancels suspending Asks whose Turn already ended, and clears held payloads 7 days after
  their Ask settled for good (`heldPurgedAt`).

## Sessions and notifications

Session records carry `awaitingInput: { approval, asks }` and `awaitingInputReadAt`. `approval` is a
running Turn's [local Harness approval](local-runtime.md) (`turnId`, `requestedAt`, `expiresAt`);
`asks` summarizes Asks waiting on a person, open or stalled (`count`, oldest `requestedAt`, latest
`expiresAt`). `sessionAwaitingInput(session)` returns `"approval"`, `"ask"` or null; an approval
counts only while its Turn runs. Every change publishes `session.updated` with
`changed: ["awaitingInput"]`; clients keep the snapshot with the latest `awaitingInputReadAt`, and a
Session whose read failed is left out rather than cleared.

Creating an Ask notifies the person asked with kind `input.requested` (inbox and push by default,
email off), grouped per Ask (`ask:<askId>`); its payload says whether a message is held.

## Clients

- **SDK** (`SessionClient`): `ask(input, { wait, timeoutMs })`, `asks({ status })`,
  `getAsk(id, { wait, timeoutMs })`, `answerAsk(id, answers)`, `cancelAsk(id)`. Each returns the Ask;
  a wait that runs out returns it still `pending`. `prompt()` resolves `{ mode: "held", ask }` for a
  held message.
- **CLI**: `cohub ask` (also `cohub spaces ask`) with `ls`, `get`, `answer`, `retry` and `cancel`.
  In an agent Turn's tool call it exits 75 and the Turn suspends; in a local Harness's Turn it waits
  until the Ask settles; elsewhere `--wait` waits for the answer. A `multiple` question takes
  comma-separated picks (`cohub ask answer <id> parts=1,2`).
- **Web**: one card above the composer for approvals and Asks, one at a time with a 1/N counter.
  Option descriptions show under their labels; a `multiple` question toggles picks and submits.
  Esc collapses it and never declines; "Other…" answers in the person's own words; Cmd/Ctrl+Enter
  sends. Session lists show "Awaiting an answer" while a Turn is suspended.

## Limits

| Limit | Value |
| --- | --- |
| Questions per Ask | 10 |
| `state` | 32 KB of JSON, at most 8 images |
| Title / answer text | 200 / 4,000 characters |
| Open Asks per Session | 20, checked when an agent or caller asks |
| Asks about one held message | 5 |
| Expiry | None by default; 1 minute to 30 days |
| A local Harness's (`live`) Ask | At most 30 minutes |
| One long poll | 25 seconds |
| A client wait | 60 seconds by default |
