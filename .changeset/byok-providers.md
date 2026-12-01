---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

BYOK providers: `client.byok` lists the subscriptions a user connected and the ones shared with them, runs device-code sign-in (`startLogin`, `getLogin`, `cancelLogin`), shares a provider by username (`share`, `unshare`, `leave`) and removes it; realtime delivers `byok.providers.changed`. Grantees pick shared models as `<owner username>/<name>`; owners see each user's usage over 30 days, and a reached subscription usage limit pauses the provider until it resets. Sign-in uses a device code by default or a sign-in link (`method: "callback"`, `completeLogin`), and each provider lists the models its account's plan offers. `cohub byok login [kind] --name <name> [--link]` connects ChatGPT (Codex); `cohub byok`, `show`, `share`, `unshare`, `leave` and `rm` manage providers.
