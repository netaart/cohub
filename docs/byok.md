# BYOK providers

A BYOK provider connects a model provider to a user through that user's own subscription. Its models join the user's model catalog under a provider name the user picks, for example `codex`. Calls use `credential: "user"`, so they spend no Cohub credits and skip the balance gate (see [model credentials](model-credentials.md)).

Supported kinds come from pi-ai's built-in OAuth providers. Only `openai-codex` (ChatGPT Plus/Pro/Team through Codex) is enabled. A kind supplies its OAuth flow and its model catalog from pi-ai. Its models are listed at zero per-token cost.

## Storage

Credentials live in `v2.byok_providers`, one row per `(user_id, name)`. They are never stored in the Home Space. The Home Space is the Agent's workspace, checkpoints would keep every rotated refresh token, and files can't be locked across processes.

- `secret` holds the OAuth credential (`access`, `refresh`, `expires`, `accountId`) sealed with AES-256-GCM. The key is derived with HKDF from `APP_ENCRYPTION_KEY` (`cohub/byok-providers/v1`). The owner's user ID and the provider name are bound as additional authenticated data, so a sealed value copied to another row does not open.
- `account` and `plan` are read from the access token's claims and shown in lists. `expires_at` is plaintext so the refresh job can find rows that are due.
- `status` is `active` or `needs_reauth`. `needs_reauth` keeps the models in the catalog so sessions keep their selection. A request then fails with `BYOK provider "<name>" needs to sign in again in Settings → BYOK`.

Secrets are opened only in the API (on sign-in), the agent (per LLM request), and the system worker (refresh). They never enter a sandbox, Redis, a file or an API response.

## Names

A name is 1–32 lowercase letters, digits or dashes. `cohub`, `local` and the platform catalog's provider names are reserved. A BYOK provider replaces a user `models.json` provider with the same name. It never replaces a platform provider, even if the platform later adds that name. Signing in again with an existing name and the same kind replaces that provider's credential. A different kind is a conflict.

## Sign-in

Sign-in uses the provider's device-code flow, so no localhost callback is involved.

1. `POST /api/me/byok/logins { kind, name }` runs the pi-ai login in the API process. It returns `{ state: "waiting", userCode, verificationUri }` once the provider has issued a code, after at most 15 seconds.
2. The user approves the code at `verificationUri`. Clients poll `GET /api/me/byok/logins/:id`. Any API replica can answer from Redis (`byok:login:v1:*`, 20 minutes).
3. When the flow completes, the provider row is saved and `byok.providers.changed` is published to the user's room.

The process running the flow updates a heartbeat every 3 seconds. A pending sign-in whose heartbeat is older than 20 seconds reads as `failed`, because its process went away. `DELETE /api/me/byok/logins/:id` cancels a running sign-in. Starting a new sign-in cancels the user's previous one. Sign-in endpoints accept user principals only, not Agent execution tokens.

## Runtime and refresh

The agent and API model loaders add the user's BYOK providers after resolving platform, mod and user catalogs. Registries pass a pi-ai `CredentialStore` backed by the table to `createModels`. Each BYOK provider uses its kind's `OAuthAuth`.

- pi-ai refreshes a token within 5 minutes of expiry inside `CredentialStore.modify`. `modify` holds a `SELECT … FOR UPDATE` row lock, re-reads the credential and persists the new one before the lock is released. Concurrent requests across processes therefore refresh once. The refresh token rotates, so a second refresh with the old one would be rejected as reused.
- The system worker runs `byok.refresh` every hour. It refreshes active providers whose token expires within 24 hours, which keeps idle sign-ins alive.
- Some refresh failures can only be fixed by signing in again: HTTP 400/401/403, `invalid_grant`, `invalid_client`, `refresh_token_reused|expired|invalidated` or `token_revoked`. These mark the provider `needs_reauth`, store the error and publish `byok.providers.changed`. Transient failures (network, 5xx) keep the provider active and the old token, and the next request retries.

## Surfaces

| Surface | Entry |
| --- | --- |
| API | `GET /api/me/byok/providers` → `{ providers, kinds }`, `DELETE /api/me/byok/providers/:name`, `POST/GET/DELETE /api/me/byok/logins[/:id]` |
| SDK | `client.byok.list()`, `remove(name)`, `startLogin(input)`, `getLogin(id)`, `cancelLogin(id)` |
| CLI | `cohub byok [list]`, `cohub byok login [kind] [--name <name>]`, `cohub byok rm <name>` |
| Web | Settings → BYOK (`/settings/byok`), also in the account menu |
| Realtime | `byok.providers.changed` (domain `byok`) with the full provider list |

Pick a BYOK model like any other: `cohub spaces prompt -p codex -m gpt-6-sol …`, or choose the provider group in the model picker.
