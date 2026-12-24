# Model usage and attribution

Every model call is counted once in `v2.model_usage_stats_hourly` and attributed to what it ran
on behalf of. The table is a projection for reporting; the billing ledger stays the record of money.

## Dimensions

The finest grain is a Session and an hour. Turns, messages and tasks keep their own records;
drill down from a row through its Session and hour.

| Column | Meaning |
| --- | --- |
| `bucket_start_at` | UTC hour |
| `user_id` | Who was billed (the actor); empty when unknown |
| `space_id`, `session_id` | Where it ran; the zero UUID without a Session |
| `operation` | `agent_turn`, `compaction`, `image_to_text`, `session_title`, `completion`, `decision`, `generation`, `speech`, `voice_call`; `unknown` only for history that could not be rebuilt |
| `model_category` | The model's declared category at call time: `llm`, `image`, `video`, `audio`, `3d`, `uncategorized` |
| `harness`, `credential`, `provider`, `host`, `model` | How it ran; `harness` is set for Agent Turns only, `provider` is the adapter type for generations |
| `attribution_kind`, `attribution_id`, `attribution_version_id` | See below; `none` with empty id for direct use |

Dimensions are NOT NULL with empty-string sentinels; the generated `dims_key` hashes them so the
upsert key is the narrow `(bucket_start_at, dims_key)`. Metrics are request, success and error
counts, token counts, `media_count`, official cost (`cost_*_usd`), and what was charged
(`charged_personal_usd`, `charged_wallet_usd`). Charges are NULL where history predates charge
tracking, so sums report whether they are complete. Billing `usage_type` is not stored: it
follows from the category and operation and keeps its existing values, which pricing rules match.

## Session routing

For `cohub` models using platform credentials, the shared adapter adds `X-Session-Affinity` unless the header is already configured. A Chat uses its Space and Session across turns and tool calls. A raw completion uses its caller and space-scoped cache session, so identical `promptCacheKey` values in different users' saves do not share a routing key. Without an explicit key, the existing cache heuristic depends on the system prompt and opening message. Use a stable, distinct `promptCacheKey` per save when those can change or coincide.

This opaque UUID is a relay hint, not permission to read history or deliver tool results. It does not change provider session IDs, prompt cache keys, or tracking metadata. Relay rules determine whether the hint affects channel selection. Cohub does not add this header for user credentials or other providers.

## Anthropic prompt caching

In a `models.json` model entry with `api: "anthropic-messages"`, `cacheRetention` accepts `"none"`, `"short"` (5 minutes), `"long"` (1 hour), or `{ "longFromTokens": 100000 }`. Use `200000` for a 200k threshold. Omit the field to keep Pi's default (`PI_CACHE_RETENTION=long` selects long; otherwise short). An explicit request option, including `none` during compaction, takes precedence. Platform model policies belong to the platform catalog.

The threshold is inclusive and applies only to requests with a session ID. Pi estimates the normalized request (including prompt and tools), using applicable historical usage plus new messages when available. Requests without a session ID stay short under a threshold policy. Raw completions have a cache session ID even without an explicit `promptCacheKey`. Configure `compat.supportsLongCacheRetention: false` for providers without 1h support. No additional token-count API request is made.

Pi places the breakpoints on the system prompt, the last eligible tool, and the end of the eligible conversation. Text-only user messages keep their block representation when the conversation advances. A changed tool list, system text (including a new calendar date), compacted history or removed historical image can invalidate the following prefix. Changing TTL also changes the cache parameters; the transition can require a new write. A stable request cannot guarantee that a proxy selects the same upstream account.

Official cost uses the upstream token split. For `W` total written tokens, `L` reported `cache_creation.ephemeral_1h_input_tokens`, input price `I` and configured short-write price `S` (USD per million), write cost is `((W - L) × S + L × 2 × I) / 1,000,000`. Cache reads are priced separately. Pi treats an absent 1h count as zero: a proxy must forward the TTL split for the estimate to match its bill. Apply the formula per model and effective tariff, then sum. Under standard Anthropic pricing the premium on **remaining** writes is 60% of their 5m cost; net savings are avoided rewrites minus that premium and any transition cost.

## Cost and charges

`cost_*_usd` is what the call costs at official prices; `charged_*_usd` is what Cohub took from a
balance. They differ for discounted, free and `user`-credential calls. Local Harness usage is never
charged; its cost is an estimate at platform prices (see [model credentials](model-credentials.md)).

## Attribution

| Kind | Id | Set by |
| --- | --- | --- |
| `app` | App id, plus the version live at sign-in | App session tokens (viewers pay) |
| `app_action` | App id and version | App actions, and hooks that `uses:` an App (the publisher pays) |
| `schedule` | Cron job id, or the task run of a one-off scheduled prompt | Scheduled prompt executions |
| `hook` | `<spaceId>:<path>` of the hook file | Hook prompts and `run:` commands |
| `channel` | Space channel id | Channel messages |

Attribution is derived on the server from verified identity only, never from request headers. Space wallet
funding reuses the ledger tag for an App the client declares; see [funding source](space-wallet.md#funding-source).
It is stored on the Turn (`meta.attribution`), generation task data and run-command task data, and
rides in a dedicated execution-grant claim, so everything a Turn or command does — `cohub
generate`, prompts to other Sessions, background commands, completions, decisions — inherits it.
Replies inherit the caller Turn's. The nearest subject wins: a context that starts work (a
schedule, hook or channel) replaces what its caller carried. The claim never grants permissions.

Billing has no metadata on usage, so charges tag the ledger `reason` as
`actor_user_id=…; attribution=<kind>:<id>[@<version>]; ` (URI-encoded). Billing rejects reasons over
1,024 characters, so an attribution that does not fit is left out of the ledger row; usage stats keep it.
`packages/core/src/model-usage/reason.ts` reads everything a money charge's reason carries, so a
change to the wording at a charge's call site must be matched there. The API strips the tags from activity descriptions and returns
`actorUserId`, a named `attribution`, `model`, `pricing` and `counterparty` per row. Reasons are not part of billing idempotency, so retries are unaffected.

## Where it shows

- `GET /api/apps/:id/stats` (`app.manage`): `modelUsage` for 30 days — totals, distinct users,
  daily trend and breakdowns by kind, version, operation and category. Publishers never see
  individual viewers or charges.
- `GET /api/me/activity`: `rankings.attributions`, your usage by subject with what your balance paid.
- Space activity: `rankings.attributions`, with the Space wallet's share for cost viewers.
  Space views name a schedule, hook or channel only for viewers who may see it, and a subject of
  another Space only when it is a public App; the rest show as their kind alone.
- Personal and Space wallet activity rows: the subject each charge was spent on.
- CLI: `cohub apps stats`, `cohub me activity`, `cohub spaces activity`, wallet and billing activity.

Usage and activity totals now count every operation, including completions, decisions and
Session titles, so they read higher than before the migration. Trending keeps its original scope (Agent conversation usage, user-requested media); widen
`LLM_TRENDING_SCOPE` / `GENERATION_TRENDING_SCOPE` to include more operations.

## Migration

`token_usage_stats_hourly` and `generation_usage_stats_hourly` are no longer written and are
kept read-only: they are the only copy of their history. After every old writer is gone, run:

```bash
pnpm --filter @cohub/api exec tsx scripts/backfill-model-usage.ts            # dry run
pnpm --filter @cohub/api exec tsx scripts/backfill-model-usage.ts --write    # [--from ISO] [--to ISO]
```

Usage views read only the new table, so history reappears as the backfill moves it; run it right
after the rollout. It refuses to start until the legacy tables have been quiet for 15 minutes. Each legacy hour is
moved in one transaction with a `model_usage_backfills` marker, so reruns resume and never count
twice. A Session's hour is rebuilt from its messages, per legacy row — gaining operations and
attribution (including App, schedule and hook context recorded on old Turns) — only when that
reproduces the legacy totals exactly and the live writer has not counted that Session-hour; otherwise its legacy rows are copied
as `unknown`. Generation history is copied with its category. Nothing is inferred.

### Turn generations

A generation a Turn starts (`cohub generate`, a tool, read-aloud) is recorded on that Turn when it settles, in
`meta.metrics.generations` keyed by task: model, category, status, official cost and when it was requested
and finished. Turn and Chat stats count each task once, from its Turn when one counts it and from the task
otherwise. Tasks that settled before this was recorded show in Chat totals but not under their reply; after
the rollout, run:

```bash
pnpm --filter @cohub/api exec tsx scripts/backfill-turn-generations.ts            # dry run
pnpm --filter @cohub/api exec tsx scripts/backfill-turn-generations.ts --write
```

It also links tasks a terminal Pi or shared Codex started, whose Turn only reached the request source.
A rerun finds nothing to change, and Chat stats re-derive the affected Turns on their next refresh.

### Local Harness cost

Local Harness messages recorded before the server priced them carry what the harness reported, which
could repeat a whole Session's cost on every resumed Turn. After the server that prices them is live, run:

```bash
pnpm --filter @cohub/api exec tsx scripts/reprice-local-usage.ts            # dry run
pnpm --filter @cohub/api exec tsx scripts/reprice-local-usage.ts --write    # [--from ISO] [--to ISO]
```

The dry run lists each model with its message count, how many the platform catalog cannot price
(they keep tokens only), and their cost before and after; check it before writing.
Each settled Turn is repriced in one transaction: its messages, request receipts, Turn usage, and the
cost its counted messages added to hourly rows. Tokens, counts and charges never change. Expanded
intermediate steps keep the usage they were stored with. The Turn's stats are cleared with it and
Chat stats re-derived afterwards, so a run stopped before refreshing a Chat heals on the next one (a
fork refreshes its inherited stats when next viewed). A rerun finds nothing to change. A Turn whose usage is still being counted
is skipped until the next run, and cost whose hourly row no longer exists (history copied as
`unknown`) is reported rather than guessed.
