# Message queue

Messages sent while an Agent turn is running wait in the Chat queue as follow-ups. Each time the Agent is free, it reads the queue settings from the Home Space of the earliest queued follow-up's sender.

To process human inputs one by one and consecutive Agent inputs together, create `.cohub/agent.json` in the Home Space:

```json
{
  "version": 1,
  "followupDelivery": "one_by_one",
  "agentFollowupDelivery": "together"
}
```

| Field | Values | Default |
|---|---|---|
| `version` | `1` | Required |
| `followupDelivery` | `together`, `one_by_one` | Required when the file exists |
| `agentFollowupDelivery` | `together`, `one_by_one` | Inherits `followupDelivery` |

`followupDelivery` applies to human and automation inputs. `agentFollowupDelivery` overrides it for inputs initiated by an Agent, including prompts and replies from other Chats. The queue uses each turn's initiator, even when both inputs are sent under the same user account.

- `together` takes consecutive queued inputs in order. They stay separate messages in a single turn with one answer.
- `one_by_one` gives each input its own turn. A batch stops before the first such input. If that input is first in the queue, it runs alone.

With the example above, Agent A, Agent B, human C, Agent D run in three turns: (A, B), (C), (D). No input skips C. When both modes are `together`, mixed inputs can share a turn. When both are `one_by_one`, each input runs alone.

Steer messages are independent of both settings. Queued steers are claimed together in queue order as separate messages in one turn. For both steers and follow-ups, a slash or shell command, a change of Harness or approval mode, or the per-turn message count or byte budget starts a new turn.

A steer jumps the queue without cutting off work in progress. The running Turn finishes its in-flight tool calls, then stops before its next model request, and the steer runs next with those tool results in context. If the running Turn ends without another model request, it completes normally and the steer runs right after. Turns on a local Harness stop at once. Stop still interrupts everything immediately.

A Turn suspended on a question (see [Asks → Suspended Turns](asks.md#suspended-turns)) holds the queue the same way: follow-ups wait until the person answers. A steer takes the question's place instead: the Turn ends where it stopped and the steer runs next. A direct shell command is always a steer.

A missing Home Space or a missing `.cohub/agent.json` uses `together`. The file must be a regular file inside the Home Space workspace and at most 4096 bytes; a symlink that points outside the workspace or to a missing target is rejected. An invalid version, missing required field, invalid delivery mode, unknown field or rejected file prevents the claim. Follow-ups stay queued until the file is fixed and a new message arrives or the previous turn ends.
