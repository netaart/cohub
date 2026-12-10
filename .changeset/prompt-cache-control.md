---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

Add prompt cache controls named after the provider APIs: completions accept `promptCacheKey`, `cacheControl` (on the request and on up to 2 messages) and system messages with `clearAt: "next_user_message"`; chat prompts accept `systemMessage` and `cacheControl`. The CLI adds `--prompt-cache-key` and `--cache-ttl` to `completion`, and `--system-message` and `--cache-ttl` to `prompt --chat`.
