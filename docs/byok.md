# BYOK providers

A BYOK provider connects a model provider to a user through that user's own subscription. Its models join the catalog as `<owner username>/<name>`, for example `alice/codex`, where the user picks the name. The owner can share it with other users, who pick its models under the same name. Calls use `credential: "user"`, so they spend no Cohub credits and skip the balance gate (see [model credentials](model-credentials.md)).

Only `openai-codex` (ChatGPT through Codex) is enabled. Its sign-in, token refresh and model discovery are ported from [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) (`packages/model-runtime/src/byok/codex.ts`), which runs the same flows on a server. pi-ai sends the model requests with its own Codex model settings. Requests identify as the Codex CLI like CLIProxyAPI's: `originator: codex-tui` and a `codex-tui/0.169.0 …` user agent, set as provider headers that override pi's. Models are listed at zero per-token cost.

## Storage

Credentials live in `v2.byok_providers`, one row per `(user_id, name)`. They are never stored in the Home Space. The Home Space is the Agent's workspace, checkpoints would keep every rotated refresh token, files can't be locked across processes, and sharing would mean copying the token.

- `secret` holds the OAuth credential (`access`, `refresh`, `expires`, `accountId`, `email`, `plan`) sealed with AES-256-GCM. The key is derived with HKDF from `APP_ENCRYPTION_KEY` (`cohub/byok-providers/v1`). The owner's user ID and the provider name are bound as additional authenticated data, so a sealed value copied to another row does not open.
- `account` and `plan` come from the ID token's claims. Owners see both; grantees see only the plan. `expires_at` is plaintext so the refresh job can find rows that are due.
- `status` is `active` or `needs_reauth`. `needs_reauth` means the token can't be refreshed any more. It keeps the models in the catalog so sessions keep their selection. Requests keep using the current access token until `expires_at` (see below), then fail with `BYOK provider "<owner>/<name>" needs to sign in again in Settings → BYOK`, or `needs its owner to sign in again` for a grantee.
- `cooldown_until` is set when the subscription reports a reached usage limit (see below).
- `limits` holds the subscription's quota windows as last read from the provider (`GET /backend-api/wham/usage` for Codex); `limits_synced_at` is when a read was last claimed. Listing providers claims every visible active provider whose read is older than 5 minutes with one `UPDATE … RETURNING`, so viewers on any API pod share one request. A changed read notifies owner and grantees. The read is for display only: a window at 100% may still serve on credits, so only a refused request starts a cooldown. A new sign-in clears both columns.
- `refresh_claim` and `refresh_claimed_at` mark a refresh in flight (see below).
- `models` holds the IDs of the account's discovered models and `models_synced_at` when they were discovered.
- `v2.byok_provider_grants` holds `(provider_id, grantee_id)`.

Secrets are opened only in the API (on sign-in), the agent (per LLM request), the API raw-completion path, and the system worker (refresh). They never enter a sandbox, Redis, a file or an API response, and grantees never receive them. A sign-in link's PKCE verifier waits in Redis sealed the same way.

## Names

An owner's provider name is 1–32 lowercase letters, digits or dashes. Owner and grantees alike see `<owner username>/<name>`, so connecting a provider needs a username. The name follows the owner's current username: a renamed owner breaks saved references the same way a renamed platform provider does, and an owner who clears their username drops their providers from every catalog until they set one.

A BYOK provider replaces a user `models.json` provider with the same name. It never replaces a platform provider, even if the platform later adds that name. Signing in again with an existing name and the same kind replaces that provider's credential and clears its error and cooldown. A different kind is a conflict.

## Sign-in

There are two ways to sign in. Both work from any device, because neither needs a server listening on the user's machine.

**Device code** (default). `POST /api/me/byok/logins { kind, name }` requests a code in the API process and returns `{ state: "waiting", userCode, verificationUri }` within 15 seconds. The user enters the code at `https://auth.openai.com/codex/device`. The process polls OpenAI until the code is approved, then exchanges it for tokens. Clients poll `GET /api/me/byok/logins/:id`, which any API replica answers from Redis (`byok:login:v1:*`, 20 minutes). The process running the flow updates a heartbeat every 3 seconds. A pending device sign-in whose heartbeat is older than 20 seconds reads as `failed`, because its process went away.

**Sign-in link** (`method: "callback"`), for accounts where device codes are unavailable. This is CLIProxyAPI's default flow. The API returns `{ state: "waiting", authorizationUrl }`, a PKCE link that redirects to the Codex CLI's `http://localhost:1455/auth/callback`. That page doesn't load, so the user copies its address and submits it with `POST /api/me/byok/logins/:id/callback { url }`. An address with another sign-in's state, no code, or an error answers `400` and keeps the sign-in waiting. A failed token exchange fails the sign-in.

Either way, the API then discovers the account's models (see below), saves the provider row and sends `byok.providers.changed` to the owner and the provider's grantees. `DELETE /api/me/byok/logins/:id` cancels a pending sign-in. Starting a new sign-in cancels the user's previous one.

## Models

The Codex models endpoint (`GET chatgpt.com/backend-api/codex/models?client_version=0.169.0`) reports which models an account offers. The API calls it at sign-in, and the system worker calls it again every 3 hours. A model is kept when it is listed (`visibility: "list"`), usable over the API, offered on the account's plan (`available_in_plans`) and supported by client version 0.169.0. Models are ordered by the endpoint's `priority`.

Discovery only decides which models a provider lists and in what order. Every model's settings (name, context window, thinking levels, compat) come from pi-ai's Codex catalog, which is written and tested for subscription requests. The platform catalog's Codex models are not used: they go through a different endpoint and API. A discovered model pi doesn't know yet is left out and appears once pi-ai adds it; the stored IDs make it show up without waiting for the next discovery. Until the first discovery succeeds, the provider lists no models; the worker retries it every hour. A sign-in whose discovery fails clears the previous list, since it may be another account.

## Sharing

The owner shares by username: `POST /api/me/byok/providers/:name/grants { username }`. A provider can't be shared with its owner. The owner revokes a grant with `DELETE …/grants/:userId`. A grantee removes a shared provider with `DELETE /api/me/byok/shared/:owner%2F:name`. Deleting a provider removes its grants. A new grant sends the grantee a `mention` notification with `byokProvider` set, which opens Settings → BYOK; sharing again with the same user does not notify twice. A failed notification never fails the share.

Every credential read and refresh re-checks the grant inside the same query. A revoked grant therefore fails the grantee's next LLM request with `BYOK provider "<owner>/<name>" is no longer shared with you`, even mid-turn. A grantee's requests can refresh the owner's token under the same row lock, so they never cause a second refresh.

## Usage

BYOK usage has no table of its own. Like any user-credential model, messages served by a BYOK provider, compactions included, land in the [model usage](model-usage.md) rollup with `credential = 'user'` and provider `<owner username>/<name>`, whoever made them. The owner's provider list sums those rows by user over the last 30 days (`BYOK_USAGE_WINDOW_DAYS`), counting from the hour the provider was connected. Rows whose user is unknown are left out. After the owner changes username, usage recorded under the old name no longer shows.

Only Agent Session usage is counted. Raw completions (`cohub completion`, `/completions`) have no Session, so they never reach the hourly table. They still check grants and cooldowns and count against the subscription's plan.

## Usage limits

When the provider answers with its subscription usage limit (pi-ai reports `You have hit your ChatGPT usage limit … Try again in ~N min.`), the adapter watching the provider's responses sets `cooldown_until` to that time plus a minute. Without a reset time it is ordinary rate limiting, which pi already retried, and no cooldown starts. Until then every request through the provider fails at once with `BYOK provider "<name>" reached its usage limit; try again in ~N min`. Owner and grantees are notified. The agent does not retry usage-limit, revoked or sign-in errors. Token refresh continues during a cooldown.

## Runtime and refresh

The agent and API model loaders add the user's own and shared BYOK providers after resolving platform, mod and user catalogs. Registries pass a pi-ai `CredentialStore` backed by the table to `createModels`. Each BYOK provider uses its kind's `OAuthAuth`, whose refresh is the CLIProxyAPI port.

The system worker runs `byok.refresh` every hour. It refreshes active providers whose token expires within 96 hours, which is CLIProxyAPI's lead for Codex. That keeps idle sign-ins alive and leaves days to recover from a failed refresh. pi-ai also refreshes a token at request time once it is within 5 minutes of expiry.

Codex refresh tokens rotate. Sending one twice counts as reuse, and OpenAI then revokes the sign-in. Refreshes therefore follow CLIProxyAPI's refresh journal:

- Before a refresh is sent, `CredentialStore.modify` stores a claim on the row: a hash of the refresh token and the time. The claim is only stored if no other claim exists and the credential is unchanged. Concurrent requests in any process wait for the claim to clear and then use the new credential, so a refresh token is sent at most once. No database transaction stays open during the network call.
- A refresh that fails before anything reaches OpenAI (DNS, connection refused, TLS) releases the claim. The provider keeps its token and the next request retries.
- A rejected refresh token (`401`, `invalid_grant`, `invalid_client`, `refresh_token_reused|expired|invalidated`, `token_revoked`) marks the provider `needs_reauth` and sets `expires_at` to now, so requests stop at once. OpenAI revokes the whole sign-in on reuse, which includes the access token.
- A refresh whose outcome is unknown also marks the provider `needs_reauth` and is never retried, because the token may already be used. That covers a lost response, any other error status and an unreadable body. A claim older than 60 seconds means its process died mid-refresh and is treated the same way. Like CLIProxyAPI, the current access token keeps serving until it expires, including the request that hit the unknown outcome. With the 96-hour lead, that usually leaves days to sign in again.
- A successful refresh stores the new credential and clears the claim in one update.

When the provider answers HTTP 401 to a request, the access token was rejected. The stream wrapper that watches for usage limits reports it with the token that was sent, and the vault handles it like CLIProxyAPI:

- If the provider is `active` and the rejected token is still the current one, the vault refreshes once under the usual claim. Concurrent 401s for the same token refresh only once. The failed request isn't retried; the next one uses the new token.
- If the token came from such a refresh less than 10 minutes ago and is rejected again, refreshing won't help. The provider becomes `needs_reauth` with `expires_at` set to now.
- If the provider is already `needs_reauth`, or the refresh fails with a rejected or unknown outcome, `expires_at` is set to now. A refresh that never reached OpenAI leaves the provider as it was.

Marking a provider `needs_reauth`, or stopping its access token, stores the error and notifies owner and grantees.

## Surfaces

| Surface | Entry |
| --- | --- |
| API | `GET /api/me/byok/providers` → `{ providers, shared, kinds }`, `DELETE /api/me/byok/providers/:name`, `POST /api/me/byok/providers/:name/grants`, `DELETE /api/me/byok/providers/:name/grants/:userId`, `DELETE /api/me/byok/shared/:name`, `POST/GET/DELETE /api/me/byok/logins[/:id]`, `POST /api/me/byok/logins/:id/callback`. Changes answer with the caller's updated lists. |
| SDK | `client.byok.list()`, `remove(name)`, `share(name, username)`, `unshare(name, userId)`, `leave(name)`, `startLogin(input)`, `getLogin(id)`, `completeLogin(id, url)`, `cancelLogin(id)` |
| CLI | `cohub byok [list]`, `cohub byok show <name>`, `cohub byok login [kind] [--name <name>] [--link]`, `cohub byok share <name> <username>`, `cohub byok unshare <name> <username>`, `cohub byok leave <owner>/<name>`, `cohub byok rm <name>` |
| Web | Settings → BYOK (`/settings/byok`), also in the account menu |
| Realtime | `byok.providers.changed` (domain `byok`) with the recipient's `{ providers, shared }` |

The endpoints accept user principals only, not Agent execution tokens. Pick a BYOK model like any other: `cohub spaces prompt -p alice/codex -m gpt-6-sol …`, `-p alice/codex` for a shared one, or choose the provider group in the model picker.
