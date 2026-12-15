# Asks

An Ask puts structured questions to a person in a Session and acts on the answer. Its input is the
`{ state, questions }` a [decision model](decisions.md) answers, with the same `noul`, `choice` and
`score` question types. A person may always answer in their own words (`{ type: "text", text }`) or
add a note (`text`) to a pick; answers carry no probabilities. Types and limits live in
`packages/protocol/src/ask.ts`, the service in `packages/core/src/asks/service.ts`.

An Ask is a persisted request for a person's input, not a paused Turn: nothing waits in memory for
it. It belongs to a Session and, when an agent asks, to the asking Turn and tool call. Asks are kept
in `v2.session_asks` for audit.

An answer is not an approval. What happens next is decided by whoever asked: the agent reading the
answer, or the prompt hook that receives it. A free-text answer, a cancel or an expiry never counts
as consent.

## Lifecycle

Two state machines, kept apart:

- **`status`** — whether the person answered: `pending` → `answered` | `cancelled` | `expired`.
- **`continuation`** — what the answer does next, fixed at creation, and its `continuation.status`
  once answered.

| Continuation | When | What answering does |
| --- | --- | --- |
| `none` | Asked outside a Turn (a person, script or App) | Nothing; the caller reads the answer |
| `followup` | Asked from an agent Turn in the same Session | Hands the answer to the agent as a new message, waking it |
| `resume` | A prompt hook asked about a message | Sends the held message, resuming the hook chain (see [Held prompts](#held-prompts)) |

Answering a `followup` or `resume` Ask sets `continuation.status: pending` and queues the
`session.ask.continue` job, which ends in one of:

| Status | Meaning |
| --- | --- |
| `completed` | The follow-up Turn ran, the held message was sent, or the asking Turn used the answer itself |
| `noted` | The answer was recorded as a note: the agent could not be woken, but reads it next time |
| `blocked` | A prompt hook turned it away |
| `failed` | It could not run: the sender lost access, the model is gone, or 5 attempts failed |
| `dropped` | The person let a `blocked` or `failed` continuation go |

`continuation.turnId` names the Turn it produced; `continuation.error` says why it stopped.

A `blocked` or `failed` continuation waits on the person again: it stays in the pending list and the
Session's `awaitingInput`, and the Web card shows why with **Retry** (failed only) and **Back to
composer** / **Dismiss**. Answering again with the same answer retries (`canRetry` is true for the
person asked); cancelling drops it. The sweep drops one nobody acted on for 7 days.

### Follow-ups

A follow-up waits while the asking Turn is queued or running, so an agent never receives its answer
mid-Turn: the job re-checks after 3 seconds, backing off to once a minute, and sends once the Turn
ends. The follow-up is a user message with turn source `ask`, `meta.askId` and client message ID
`ask:<askId>`, so retries find the first Turn. Its text (`formatAskAnswerText`) repeats each question
and the person's answer; its content block carries `_meta.ask` so the Web transcript shows a compact
"Answered" record, which Web shows only on a Turn whose server-set `meta.askId` matches. Delivery goes
through `resumeSession`, like [Turn replies](session-turn-origins.md#replies): the agent continues
with the asking Turn's access mode, re-checked against the person's current permissions, and a wake
they can no longer run becomes a note.

### Waiting in the Turn

`GET …/asks/:askId?waitMs=` long-polls up to 25 seconds; clients loop until their own deadline
(default 60 seconds). An agent that waits holds its worker, so the CLI caps a wait inside a Turn at
30 minutes; asking and ending the Turn is the default.

With `?claim=1`, the asking Turn reading an answer records that it took it (`takenAt`). Whether a
follow-up is still sent is decided when that Turn ends, from how it ended: a Turn that completed used
the answer, so the continuation completes with no new message; a Turn that failed or was interrupted
may have lost it (a sandbox restart, a killed CLI), so the follow-up still goes. Another Turn reading
the Ask claims nothing, and a wait that times out leaves the Ask to arrive later as a follow-up.

## Who asks and answers

- **Asking** needs `session.prompt.readonly` on the Session. The person asked is always the user
  whose credentials created the Ask (`answererId = requestedBy`); an agent's Ask goes to the person
  whose Turn it runs, and a held message's Ask to its sender.
- **Answering** is for that person only (403 `ask_not_answerer`). Execution tokens, App sessions and
  preview sessions cannot answer anyone's Ask (403 `ask_answer_requires_person`), so an agent, hook
  or App never answers in a person's name.
- **Cancelling** is for the asker or the person asked.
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
| `POST /` | `{ title?, state?, questions, expiresInMs? }` | 201 `{ ask }`; body at most 128 KB (413 `ask_too_large`) |
| `GET /` | `?status=all` | What waits on a person (open, or a stalled continuation), oldest first; `all` returns the latest 50 of any status |
| `GET /:askId` | `?waitMs=` (≤ 25000), `?claim=1` | `{ ask }` |
| `POST /:askId/answer` | `{ answers }` | Every question answered once; `invalid_answer` (400 or 422) otherwise. Repeating it returns the first answer and retries a stalled continuation |
| `POST /:askId/cancel` | | Withdraws an open Ask, or drops a stalled continuation; repeating is a no-op |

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

Held Asks use `initiator: "automation"`, a `trigger` naming the hook, and the default 24-hour expiry.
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

If a later hook asks, that is a new Ask about the same message and this one completes. Cancelling
or letting the Ask expire drops the message; Web's "Don't send" cancels it and puts the text back in
the composer.

## What is and isn't enforced

| Capability | |
| --- | --- |
| An agent asks the person and ends its Turn; the answer wakes it | Yes |
| An agent waits for the answer within its Turn | Yes, up to 30 minutes |
| The platform requires a confirmation before a prompt is sent | Yes, with a `session.prompt.submit` hook |
| The platform requires a confirmation before a generation runs | No; an agent can ask, but nothing stops it skipping the ask |
| A confirmed cost caps what the Turn then spends | No; a prompt hook confirms an estimate, not a budget |

## Jobs

Both run on the system queue (`apps/worker/src/system/jobs/session-asks`):

- `session.ask.continue` (`{ askId }`, job ID `ask-continue-<askId>`) runs one continuation. It is
  safe to repeat; failed and finished jobs are removed so a later retry is never deduplicated away.
- `session.ask.sweep` runs every 30 seconds in batches of 200. It marks overdue Asks `expired`,
  re-queues continuations pending for 2 minutes (a lost job), drops continuations stalled for 7
  days, and clears held payloads 7 days after their Ask settled for good (`heldPurgedAt`).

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
  `getAsk(id, { wait, timeoutMs, claim })`, `answerAsk(id, answers)`, `cancelAsk(id)`. Each returns
  the Ask; a wait that runs out returns it still `pending`. `prompt()` resolves
  `{ mode: "held", ask }` for a held message.
- **CLI**: `cohub ask` (also `cohub spaces ask`) with `ls`, `get`, `answer`, `retry` and `cancel`.
  Inside an agent Turn, `cohub ask` returns at once and tells the agent to end its Turn or do
  independent work; `--wait` waits and claims what it reads.
- **Web**: one card above the composer for approvals and Asks, one at a time with a 1/N counter.
  Esc collapses it and never declines; "Other…" answers in the person's own words; Cmd/Ctrl+Enter
  sends. Session lists show "Awaiting an answer".

## Limits

| Limit | Value |
| --- | --- |
| Questions per Ask | 10 |
| `state` | 32 KB of JSON, at most 8 images |
| Title / answer text | 200 / 4,000 characters |
| Open Asks per Session | 20, checked when an agent or caller asks |
| Asks about one held message | 5 |
| Expiry | 24 hours by default, 1 minute to 7 days |
| One long poll | 25 seconds |
| A wait | 60 seconds by default; 30 minutes at most inside an agent Turn |
