# Gemini request proofs

## Chat session (`v1`)

The agent issues `X-ACP-Session-Proof` only for direct, authenticated account prompts using the Cohub harness. The API records the account principal after the permission checks. For each attempt the agent checks the running turn, current account, Space membership, prompt permission, matching model, single-turn batch and the live local history segment. Forks must also match the inherited segment and anchor turn. The branch pseudonym includes the fork record, local segment and first local turn. A reset must allocate a new local segment or session. In-place history rewrites that retain both the segment and its first turn are unsupported. Do not enable signing for a producer that performs such rewrites.

Delegated prompts, unverified branches, multi-turn batches and BYOK never receive a Chat proof. Raw Completion cannot request one. A caller's `sessionId`, save or branch key, prompt cache key, tracking metadata and routing affinity grant no rights.

## Agent settings

Signing is off by default. Explicit `COHUB_ACP_SESSION_PROOF_ENABLED=true` requires:

- `COHUB_ACP_SESSION_RELAY_ORIGIN`: exact canonical HTTPS origin, no path, user info or trailing slash. The platform model base URL must be this origin followed by `/v1beta`.
- `COHUB_ACP_SESSION_AUDIENCE`: unique per destination state store, 1–64 ASCII letters, digits, `_` or `-`.
- `COHUB_ACP_SESSION_TENANT`: stable private service tenant namespace, independent of client input.
- `COHUB_ACP_SESSION_SIGNING_KEY_FILE`: absolute path to a dedicated Ed25519 private PEM.
- `COHUB_ACP_SESSION_ALIAS_KEY_FILE`: absolute path to a separate random 32-byte binary HMAC key. Both files must be private regular files without group or other permissions. Do not reuse inference, gateway, archive or authentication keys.

## Raw Completion owner (`o1`)

The API switch `COHUB_ACP_OWNER_PROOF_ENABLED` is independent of the agent switch and defaults to off. Enabling it requires `COHUB_ACP_OWNER_RELAY_ORIGIN`, `COHUB_ACP_OWNER_AUDIENCE`, `COHUB_ACP_OWNER_TENANT`, `COHUB_ACP_OWNER_SIGNING_KEY_FILE` and `COHUB_ACP_OWNER_ALIAS_KEY_FILE`, with the same validation and file protection as above. No settings are inherited from the agent. Configure the destination verifier for this issuer before enabling it. A session-only verifier will reject `o1`.

1. Send the first request and each follow-up to the same Space's Raw Completion endpoint with the end user's own account credential. Omit `sessionId` and response references. Supply the entire visible transcript, including the earlier user messages and assistant replies, followed by the new user turn. Both the JSON and SSE API modes use the same final Gemini transport. No response or session identifier is needed.
2. The route checks `session.prompt.readonly` and the selected Space. Only the authenticated `user` principal qualifies. On each outbound attempt the API checks the platform registry, the actual Google API key and current membership with prompt permission in an unsuspended Space. The active profile must match both the verified user UUID and Logto subject. An execution actor, machine owner, preview or app session, or an application-supplied user ID cannot substitute for this identity. Image preprocessing uses its own transport.
3. The API issues a single `X-ACP-Session-Proof` with prefix `o1:audience:issued:nonce:tenant:user:space`. The protocol is `acp-gemini-owner-v1`. For each alias, take the first 32 lowercase hex digits of HMAC-SHA256 over UTF-8 `JSON.stringify([protocol, audience, field, tenant, ...ids])`. Use no IDs for `tenant`, the verified account UUID for `user` and the canonical Space ID for `space`. The Chat protocol uses `acp-gemini-session-v1` throughout, including the aliases.
4. Only the destination knows whether a unique, completed history exists. Restrict lookup to the verified owner domain and the same tenant, user, Space and model. Require a unique match of the complete visible history. Missing, partial, changed or ambiguous histories grant no private state. Never search Chat, session, archive or anonymous state with `o1`. Do not use the proof to read saves or select branches.

### Studio integration

The web `/api/adventure/play` handler uses `resolveStudioAdventureContext` and `getViewerSession` to bind the browser user's access token to the Cohub client. `handleAdventurePlay` calls `space(completionSpaceId).streamCompletion` on the user's home Space. Its optional `promptCacheKey` is only a cache hint. `/api/roleplay/play` forwards the caller's Bearer credential via `withCohubBearer`; a successful `client.user.getMe()` alone does not establish a direct account principal. For a delegated caller, the minimum eligible path is an authenticated request with the player's own account token and an authorized Space. Never substitute a shared service credential.

Studio #2579 creates `runState.completionSessionId` before the first story turn. The web player and roleplay app send `sessionId: rp:<uuid>` through the play handler. Narrator ideas with a seed and requested model use a separate `rp:ideas:<digest>` session. Both explicit IDs exclude `o1` and grant no Chat or archive authority. The caller can still replay matching native signed parts in the explicit session. A request that omits both IDs and response references, such as a legacy play request or ideas without a seed, must independently meet all owner checks above.

`toPlayCompletionMessages` sends `compactedMessages`. Windowing, prompt scripts and turn-only reminders can change previously sent content. Preserve the exact visible turns for continuation; a save ID cannot recover an omitted or rewritten prefix. Verify matching at the destination independently of proof acceptance.

## Shared wire contract

The value is `<prefix>.<signature>`. Sign the UTF-8 bytes of `[protocol, prefix, "POST", pathname, rawQuery, sha256Hex]` joined by LF without a trailing LF, using Ed25519 and lowercase hex. `rawQuery` excludes `?`; it is empty for `generateContent`. Hash the exact serialized body. The trusted HTTPS relay must preserve the method, path, query, body and single proof header to the intended state store. Never forward a proof to another destination or retry a signed request unsigned.

Only `gemini-4-neon`, `gemini-4-carbon`, `gemini-4-hydrogen` and `gemini-helium` on `google-generative-ai` are eligible. Sign only `POST /v1beta/models/<model>:generateContent` without a query and `POST /v1beta/models/<model>:streamGenerateContent?alt=sse` with exactly that query. Always discard incoming `X-ACP-Session-Proof` values. Unsigned requests retain their original tracking and session headers. Only a freshly signed request replaces those headers with the proof; `X-Session-Affinity` remains a routing hint. Each attempt uses a fresh nonce. The verifier must enforce the 60-second validity window, audience and nonce replay protection. Redirects are rejected. Keep proof values and signature material out of logs.

## Offline fixture

From the repository root with Node.js 24 or later, run `node scripts/acp-session-fixture.mjs --owner` for Raw Completion or omit `--owner` for Chat. Pipe stdout to the verifier. The script uses only Node built-ins, ephemeral keys and `packages/model-runtime/src/acp-session-proof.ts`. It reads no environment configuration and makes no network requests. Each call emits one JSON document with `publicKeyHex` (32 raw public bytes), `audience`, `ttlSeconds` and three `vectors`. Use `method`, the exact `path` including its query, the decoded `bodyBase64` bytes and the single `headers` entry. The first two vectors share aliases. The third changes the Space for `o1` or the branch for `v1`. Regenerate together with the public key for each run.
