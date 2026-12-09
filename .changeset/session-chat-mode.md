---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

Chats can switch any message to chat mode: the Turn runs the model on Cohub without tools, under the Chat's own system prompt instead of the Agent's, and the next message can switch back. `prompt` takes `mode: "chat"` with `systemPrompt` (`{ path }` of a Space text file, read once when the prompt is accepted, or `{ text, filename? }`), `temperature` and `maxTokens`, and answers with `systemPromptTurnId`. A system prompt is its own Turn (`executionKind: "system_prompt"`) written just before the message and stays in effect until the next one; Turn index items report it as `systemPrompt`. The SDK exports `SystemPrompt`, `SystemPromptInput` and `projectionContextMessage`. `cohub prompt` adds `--chat`, `--system-prompt <path>`, `--temperature` and `--max-tokens`, and turn tables label system prompt Turns.
