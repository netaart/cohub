---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

Ask a person in a chat. `session.ask({ state, questions })` takes the same input as a decision model; the person answers in Cohub on any device, picking an option or in their own words. An agent's question doesn't block its Turn: the answer arrives as a follow-up message. `asks()`, `getAsk()`, `answerAsk()` and `cancelAsk()` complete the set, and the CLI adds `cohub ask` with `ls`, `get`, `answer`, `retry` and `cancel`. Each Ask reports `continuation: { kind, status }`; an answer that could not continue (`blocked` or `failed`) stays open for the person to retry or drop. A `session.prompt.submit` hook can ask before a message is sent: the prompt is held and `prompt()` resolves `{ mode: "held", ask }`. Session records replace `pendingApproval` with `awaitingInput: { approval, asks }`.

`cohub spaces sessions approvals ls|decide` decide a local Harness's approvals from the CLI.

Breaking: `client.desktop.open(command, options)` and `client.desktop.get(id, { wait })` replace `create()`, `run()` and `wait()`. `cohub desktop open --reply` returns at once and delivers the outcome to the chat; `cohub desktop get` reads a command. The hidden `cohub ui` command, the `work://` scheme and the `preview.show` command shape are removed.
