---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

BYOK providers: `client.byok` lists the subscriptions a user has connected, removes them and runs device-code sign-in (`startLogin`, `getLogin`, `cancelLogin`); realtime delivers `byok.providers.changed`. `cohub byok login [kind] --name <name>` connects ChatGPT (Codex) so its models can be picked with `-p <name>`; `cohub byok` lists and `cohub byok rm <name>` disconnects.
