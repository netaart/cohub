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
| `operation` | `agent_turn`, `compaction`, `image_to_text`, `session_title`, `completion`, `decision`, `generation`, `speech`; `unknown` only for history that could not be rebuilt |
| `model_category` | The model's declared category at call time: `llm`, `image`, `video`, `audio`, `3d`, `uncategorized` |
| `harness`, `credential`, `provider`, `host`, `model` | How it ran; `harness` is set for Agent Turns only, `provider` is the adapter type for generations |
| `attribution_kind`, `attribution_id`, `attribution_version_id` | See below; `none` with empty id for direct use |

Dimensions are NOT NULL with empty-string sentinels; the generated `dims_key` hashes them so the
upsert key is the narrow `(bucket_start_at, dims_key)`. Metrics are request, success and error
counts, token counts, `media_count`, official cost (`cost_*_usd`), and what was charged
(`charged_personal_usd`, `charged_wallet_usd`). Charges are NULL where history predates charge
tracking, so sums report whether they are complete. Billing `usage_type` is not stored: it
follows from the category and operation and keeps its existing values, which pricing rules match.

## Anthropic prompt caching

In a `models.json` model entry with `api: "anthropic-messages"`, `cacheRetention` accepts `"none"`, `"short"` (5 minutes), `"long"` (1 hour), or `{ "longFromTokens": 100000 }`. Use `200000` for a 200k threshold. Omit the field to keep Pi's default (`PI_CACHE_RETENTION=long` selects long; otherwise short). An explicit request option, including `none` during compaction, takes precedence. Platform model policies belong to the platform catalog.

The threshold is inclusive and applies only to requests with a session ID. Pi estimates the normalized request (including prompt and tools), using applicable historical usage plus new messages when available. A one-off completion stays short under a threshold policy. Configure `compat.supportsLongCacheRetention: false` for providers without 1h support. No additional token-count API request is made.

Pi places the breakpoints on the system prompt, the last eligible tool, and the end of the eligible conversation. Text-only user messages keep their block representation when the conversation advances. A changed tool list, system text (including a new calendar date), compacted history or removed historical image can invalidate the following prefix. Changing TTL also changes the cache parameters; the transition can require a new write. A stable request cannot guarantee that a proxy selects the same upstream account.

Official cost uses the upstream token split. For `W` total written tokens, `L` reported `cache_creation.ephemeral_1h_input_tokens`, input price `I` and configured short-write price `S` (USD per million), write cost is `((W - L) × S + L × 2 × I) / 1,000,000`. Cache reads are priced separately. Pi treats an absent 1h count as zero: a proxy must forward the TTL split for the estimate to match its bill. Apply the formula per model and effective tariff, then sum. Under standard Anthropic pricing the premium on **remaining** writes is 60% of their 5m cost; net savings are avoided rewrites minus that premium and any transition cost.

## Attribution

| Kind | Id | Set by |
| --- | --- | --- |
| `app` | App id, plus the version live at sign-in | App session tokens (viewers pay) |
| `app_action` | App id and version | App actions, and hooks that `uses:` an App (the publisher pays) |
| `schedule` | Cron job id, or the task run of a one-off scheduled prompt | Scheduled prompt executions |
| `hook` | `<spaceId>:<path>` of the hook file | Hook prompts and `run:` commands |
| `channel` | Space channel id | Channel messages |

Attribution is derived on the server from verified identity only, never from request headers.
It is stored on the Turn (`meta.attribution`), generation task data and run-command task data, and
rides in a dedicated execution-grant claim, so everything a Turn or command does — `cohub
generate`, prompts to other Sessions, background commands, completions, decisions — inherits it.
Replies inherit the caller Turn's. The nearest subject wins: a context that starts work (a
schedule, hook or channel) replaces what its caller carried. The claim never grants permissions.

Billing has no metadata on usage, so charges tag the ledger `reason` as
`actor_user_id=…; attribution=<kind>:<id>[@<version>]; ` (URI-encoded, within 1,024 characters).
The API strips the tags from activity descriptions and returns `actorUserId` and a named
`attribution` per row. Reasons are not part of billing idempotency, so retries are unaffected.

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
