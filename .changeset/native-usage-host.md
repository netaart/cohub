---
"@neta-art/cohub-cli": patch
"@neta-art/cohub": patch
---

Usage from local harnesses records the endpoint host their own config routes calls to, for Turns synced from the terminal as well as Turns Cohub runs: Claude Code's settings `env` (`ANTHROPIC_BASE_URL`, none when a cloud provider such as Bedrock is switched on), Codex's `openai_base_url` and provider `base_url`, Pi's `models.json` provider `baseUrl` and WorkBuddy's `models.json` model `url`. A synced Turn is attributed only when that config is unchanged since it started; imported history and `${VAR}` placeholders name no host.
