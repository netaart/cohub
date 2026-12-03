---
title: BYOK
description: Use models through your own API key or subscription, and share a subscription with others.
seoDescription: Bring your own model to Cohub. Add a custom provider with your own baseUrl and API key in the Home Space's .cohub/models.json, or connect a ChatGPT (Codex) subscription in Settings → BYOK and share it with other users.
---

BYOK (bring your own key) lets you run Chats on models you pay for yourself. There are two ways:

| | API key | Subscription |
| --- | --- | --- |
| Set up in | Home Space `.cohub/models.json` | Settings → BYOK |
| Credentials | Your own `baseUrl` and `apiKey` | Sign in to your subscription account |
| Who can use it | Only you | You, and anyone you share it with |

Either way, these models spend no Cohub credits and work even when your Cohub balance is empty. Usage counts against your own key or plan.

## API key: Home Space `models.json`

Add a provider to `.cohub/models.json` in your Home Space (slug `home`):

```json
{
  "providers": {
    "my-provider": {
      "api": "openai-completions",
      "baseUrl": "https://models.example.com/v1",
      "apiKey": "sk-...",
      "models": [{ "id": "my-model", "contextWindow": 128000 }]
    }
  }
}
```

- The provider name is up to you, except `cohub`, which is reserved for Cohub's own models.
- `apiKey` is required and used as written. It never reads an environment variable.
- `api` is one of `openai-completions`, `openai-responses`, `anthropic-messages`, `google-generative-ai`, `mistral-conversations`, `azure-openai-responses`, `openai-codex-responses` or `pi-messages`.
- Each model needs an `id`. Optional fields include `name`, `reasoning`, `input`, `contextWindow`, `maxTokens` and `cost`.

Changes take effect after the Home Space is saved. The provider then appears in the model picker of every Space you use. Check it from a terminal:

```bash
cohub models ls
```

The key is stored as plain text in the file, so keep your Home Space private and don't share the file.

## Subscription: Settings → BYOK

Connect a subscription you already pay for. Its models appear as `<your username>/<name>`, for example `alice/codex`. Currently ChatGPT (Codex) is supported.

1. Set a username in Settings → General if you haven't already.
2. Open Settings → BYOK, choose a provider and a name (lowercase letters, digits and dashes), and select **Connect**.
3. Open the sign-in page and enter the code shown. If your account can't use a code, choose **Use a sign-in link instead**. After signing in, your browser goes to a `localhost` address that won't load. Copy that address and paste it back into Cohub.

Pick its models in any Chat from the model picker. Your sign-in is stored encrypted on the server and never enters a Sandbox, a file or another user's view. Cohub keeps it refreshed. If it stops working, the provider shows **Sign in again**.

When the subscription hits its usage limit, the provider pauses until the reset time shown in Settings.

### Share with others

Select **Share** on a provider and enter a username. The other user sees it under **Shared with you** and picks its models as `alice/codex`. They use your plan but never see your sign-in. They get a notification when you share, which follows their Mentions setting in Settings → Notifications.

- Each provider shows its last 30 days of usage per person.
- Remove a person to stop sharing. Their next request fails, even in a running Chat.
- Anyone can remove a provider shared with them.

### From the CLI

```bash
cohub byok login                  # connect ChatGPT (Codex) as "codex"
cohub byok login --link           # use a sign-in link instead of a code
cohub byok                        # list yours and shared ones
cohub byok share codex bob
cohub byok unshare codex bob
cohub byok leave alice/codex      # remove one shared with you
cohub byok rm codex
```

Run a prompt on a BYOK model (`cohub models ls` lists its model IDs):

```bash
cohub spaces prompt -p alice/codex -m <model> "Summarize README.md"
```
