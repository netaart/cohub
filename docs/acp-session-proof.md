# Gemini session proof v1

The agent issues `X-ACP-Session-Proof` only for direct, authenticated account prompts using the Cohub harness. The API records the account principal after the permission checks. For each attempt the agent checks the running turn, current account, Space membership, prompt permission, matching model, single-turn batch and the live local history segment. Forks must also match the inherited segment and anchor turn. The branch pseudonym includes the fork record, local segment and first local turn. A reset must allocate a new local segment or session. In-place history rewrites that retain both the segment and its first turn are unsupported. Do not enable signing for a producer that performs such rewrites.

Raw Completion, Studio roleplay, delegated prompts, unverified branches, multi-turn batches and BYOK do not issue proofs. The caller's `sessionId`, prompt cache key, tracking metadata and routing affinity grant no rights. A Studio integration requires an authenticated server-side save owner, branch and reset generation available at the signing boundary. The relay must preserve the exact path, query, body and single proof header to the intended state store over a trusted transport. Check this independently before enabling.

## Agent settings

Signing is off by default. Explicit `COHUB_ACP_SESSION_PROOF_ENABLED=true` requires:

- `COHUB_ACP_SESSION_RELAY_ORIGIN`: exact canonical HTTPS origin, no path, user info or trailing slash. The platform model base URL must be this origin followed by `/v1beta`.
- `COHUB_ACP_SESSION_AUDIENCE`: unique per destination state store, 1–64 ASCII letters, digits, `_` or `-`.
- `COHUB_ACP_SESSION_TENANT`: stable private service tenant namespace, independent of client input.
- `COHUB_ACP_SESSION_SIGNING_KEY_FILE`: absolute path to a dedicated Ed25519 private PEM.
- `COHUB_ACP_SESSION_ALIAS_KEY_FILE`: absolute path to a separate random 32-byte binary HMAC key. Both files must be private regular files without group or other permissions. Do not reuse inference, gateway, archive or authentication keys.

Only `gemini-4-neon`, `gemini-4-carbon`, `gemini-4-hydrogen` and `gemini-helium` on `google-generative-ai` are eligible. Sign only `POST /v1beta/models/<model>:generateContent` without a query and `POST /v1beta/models/<model>:streamGenerateContent?alt=sse` with exactly that query. Always discard incoming `X-ACP-Session-Proof` values. Unsigned requests retain their original tracking and session headers. Only a freshly signed request replaces those headers with the proof; `X-Session-Affinity` remains a routing hint. Each attempt uses a fresh nonce. The verifier must enforce the 60-second validity window, audience and nonce replay protection. Redirects are rejected. Keep proof values and signature material out of logs.

## Offline fixture

From the repository root with Node.js 24 or later, run `node scripts/acp-session-fixture.mjs`. Pipe stdout to the verifier. This uses only Node built-ins and the local `apps/agent/src/runtime/acp-session-proof.ts`. It generates independent ephemeral keys; it reads no environment configuration and makes no network requests. Each call emits one JSON document with `publicKeyHex` (32 raw public bytes), `audience`, `ttlSeconds` and three `vectors`. Use `method`, the exact `path` including its query, the decoded `bodyBase64` bytes and the single `headers` entry. The first two vectors share aliases; `reset` changes only the branch alias and freshness fields. Regenerate together with the public key for each run.
