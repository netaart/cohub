# Models

Use `.cohub/models.json` in the user's private Home Space, not an ordinary project. For subscription login use `cohub byok login` instead.

Inspect only redacted fields. Never ask for a key in Chat, print secrets or redirect existing credentials to another endpoint. Have the user enter the key privately in the file: `apiKey` is literal plaintext, not an environment variable.

OpenAI-compatible provider example (replace placeholders before publishing):

```json
{
  "providers": {
    "my-provider": {
      "api": "openai-completions",
      "baseUrl": "https://models.example.com/v1",
      "apiKey": "REPLACE_PRIVATELY",
      "models": [{ "id": "my-model" }]
    }
  }
}
```

Confirm the API, endpoint and model ID. Merge by provider name and model ID. `cohub` is reserved: for an existing platform model, set only the desired parameters, never connection fields.

```json
{"providers":{"cohub":{"models":[{"id":"claude-sonnet-5","contextWindow":150000}]}}}
```

Use a positive integer, capped at the platform window. Precedence: platform < Mods < Home < prompt. Mods can only override existing models' `contextWindow`.

A Home Save publishes personal settings across Spaces. Confirm before publishing; verify the catalog with `cohub -s <space> models ls`. To undo, remove just the new entry or restore the changed field and republish.
