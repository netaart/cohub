---
"@neta-art/cohub-cli": minor
"@neta-art/cohub": minor
---

Claude Code background work survives its Turn: a process holding a background command, Monitor or Agent is kept while the work runs, and the reply Claude Code starts when a task reports becomes a live Turn of the Session, woken from the launching call (`origin.kind: background_task`) or replying from the Agent's Session. A background shell command is recorded as a `run_command` Task of its Turn, and a Runtime update waits for held background work. `tasks.stop` and `cohub tasks stop` stop a background command in the cloud or on the Runtime without waking the model. A kept Claude Code process switches model and effort in place, and runs without the tools that schedule prompts inside the process; a Turn that would need a new process while background work runs is refused rather than ending the work.
