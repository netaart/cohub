# Generations

Cohub generations provide a small task-based multimodal generation API. Model declarations are loaded from `.cohub/generations` and use the `@neta-art/generation` declaration schema.

## API

```http
GET  /api/models?modelType=multimodal
POST /api/generations
```

`POST /api/generations` accepts:

```ts
type CreateGenerationTaskRequest = {
  spaceId: string;
  model: string;
  content: GenerationContentBlock[];
  parameters?: Record<string, unknown>;
  meta?: Record<string, unknown>;
};
```

`content` contains the prompt and any reference media or 3D models:

```ts
type GenerationSource =
  | { type: "url"; url: string }
  | { type: "base64"; mediaType: string; data: string };

type GenerationContentBlock =
  | { type: "text"; text: string; meta?: Record<string, unknown> }
  | { type: "image"; source: GenerationSource; meta?: Record<string, unknown> }
  | { type: "video"; source: GenerationSource; meta?: Record<string, unknown> }
  | { type: "audio"; source: GenerationSource; meta?: Record<string, unknown> }
  | { type: "3d"; source: GenerationSource; meta?: Record<string, unknown> };
```

`3d` blocks carry 3D asset files such as GLB, OBJ or FBX models. 3D models (for example `meshy`, adapter `meshy.tasks`) return them as output, and operations such as retexture and remesh take them as input; pass an output block back unchanged so the provider can reuse its task from `meta.task_id`. A `3d` URL input without `meta.task_id` that matches a `3d` output URL of the same user's completed generations from the last 3 days gets that output's `meta` on submission, so operations that only take a task (Meshy `animation`, `text-to-3d-refine`) also work from the bare URL (`cohub generate --3d <url>`). Local model files upload as generation inputs (`publicAssets.uploadGenerationInput`) when they are GLB, glTF, OBJ, FBX or STL and `filename` ends with the format's extension. Providers read the format from the URL extension, so the upload keeps the extension and stores the file with that extension's type (`model/gltf-binary`, `model/gltf+json`, `model/obj`, `model/stl`, or `application/octet-stream` for FBX); the client may send that type or `application/octet-stream`.

The API queues a generation task and returns a task ID. Use task polling, or the SDK / CLI helpers, to wait for the final `GenerationTaskResult`:

```ts
type GenerationTaskResult = {
  model: string;
  output: GenerationContentBlock[];
  /** Provider response `request_id` from `@neta-art/generation` */
  requestId?: string;
  /** Official request price from provider `usage.cost` */
  cost?: number;
  meta?: Record<string, unknown>;
};
```

`requestId` and `cost` are observed provider fields captured via `generateResult()`. Older completed tasks may omit them.

`meta` is model-owned input and is validated against the model declaration. Cohub request provenance and task context are stored separately and are never forwarded to generation providers.

## Billing

Generation requests share the platform credit balance with LLM turns.

1. **Preflight gate** — Paid videos and models with a fixed reserve rule must fit their [reserve](#generation-reserve-holds) before enqueue. Other paid generations require a positive available balance. A shortfall returns HTTP 402. Video balance lookup failures return a temporary-unavailable error.
2. **Admission pricing** — before enqueue the API prices the request with the [pricing rules](billing-pricing.md) and per-model benefit discounts, draws any quota the rules grant (for example daily video seconds, counted from the request's `duration`), and admits only the uncovered remainder against the balance or reserve hold. The resulting `pricing` snapshot (a multiplier for each payer plus quota units covered of requested) travels in the task payload; a task whose admission fails, whose enqueue fails, or whose queued turn is cancelled returns its quota.
3. **Post-success charge** — after a successful provider call, the worker charges the official provider `cost` (USD) scaled by the snapshot:

```ts
operationId: `generation:${taskRunId}`  // idempotent
usageType: "generation.image" | "generation.video" | "generation.audio" | "generation.3d" | "generation.decision" | "generation"
officialCostUsd: result.cost
amountUsd: officialCostUsd * multiplier * (requested - covered) / requested
```

Queued tasks keep the price they were admitted at: the worker does not re-price, so turning a rule off only affects new requests. A personal benefit that makes a request free (a zero multiplier or full quota coverage) is never routed to a Space wallet; otherwise a wallet pays its own price, which ignores benefit-based discounts. Pricing snapshots, quota coverage, and billing amounts are visible only to the task creator; collaborator task views redact them because they can reveal subscription tier.

A zero multiplier is a valid free generation: both balance gates are bypassed, no zero-value ledger transaction is created, and the task records `billing.reason = "discounted_free"`. Invalid benefit discount metadata fails admission instead of silently charging full price.

Usage type comes only from the declaration's `category` (`image`, `video`, `audio`, `3d`), so the API gate, worker gate, and post-success charge always agree; an uncategorized model bills as generic `generation` and the declaration loaders log a warning naming it. Every video model must declare `category: video` to get the video balance gate. Ledger rows written before `generation.audio` keep the legacy `generation.music` type. Missing/non-positive provider `cost` skips charging and stores `billing.status = "skipped"` with reason `missing_cost` (task still succeeds — cost gaps are platform issues and must not break the user path; they are logged for ops follow-up). Transient billing write failures still complete the generation task, then enqueue an idempotent `generation.billing_retry` job (`operationId = generation:${taskRunId}`, up to 8 attempts with exponential backoff). Retries preserve the original official cost, multiplier, and effective amount.

Completed tasks may include:

```ts
billing?: {
  officialCostUsd?: number;
  amountUsd: number;
  discountMultiplier?: number; // after quota coverage
  quota?: { tokenType: string; requested: number; covered: number } | null;
  usageType: string;
  status: "recorded" | "overage" | "skipped";
  reason?: string | null;
} | null
```

`GenerationTaskResult.cost` and usage statistics continue to report the official provider cost. `billing.amountUsd` is the effective charge amount; `billing.status` indicates whether that amount was recorded, treated as overage, or skipped.

### Pricing rollout safety

API and worker deployments roll independently. Deploy the worker (and shared billing/protocol packages) before the API: the worker reads both the new `pricing` snapshot and the legacy `modelDiscount` field, while an older worker would ignore `pricing` and charge without quota coverage. To roll back, revert the API first and let accepted generation jobs drain.

## Usage stats

Generations land in the shared [model usage](model-usage.md) rollup with operation `generation` or `speech`, the declaration's category, the adapter type as `provider`, output media count and the charge. A success counts once per task run (claimed in Redis, released if the write fails); each failed provider attempt counts as a failed request. A charge that lands later through `generation.billing_retry` is added in the hour it settles.

These rollups feed:

- Generation trending (`/api/trending/generations/{spaces,users,models}`) — ranked by request count, then cost
- Space / user usage endpoints as an optional `generation` block alongside token stats

LLM trending (`/api/trending/{spaces,users,models}`) remains token-only and is still ranked by tokens.

## Declarations

Generation declarations live in:

```txt
.cohub/generations/*.yaml
```

Platform declarations are loaded from `platform/.cohub/generations`, and user declarations from `users/<userId>/.cohub/generations`. User declarations override platform declarations with the same `model`.

Declarations use `neta.generation.model.v1`. Adapter credentials and provider base URLs are not stored in model declarations. Worker execution uses `GENERATION_API_KEY`. An optional worker-level `GENERATION_BASE_URL` is passed to `@neta-art/generation`; when it is unset, Cohub omits the option and lets the Generation SDK select its own default.

Worker requests to the generation gateway carry `X-Cohub-Task-Id: <taskRunId>` for correlation with Cohub tasks, billing, and usage statistics. Submission, polling, and retries share the same task ID; this header is not an idempotency key. Injection is limited to the configured gateway origin and base path (the SDK's current default is `https://router.neta.art`). Tagged requests reject automatic redirects to prevent leaking the header to another destination. External media requests are not tagged.

Minimal shape:

```yaml
schema: neta.generation.model.v1
model: gpt-image-2
title: GPT Image 2
description: Image generation with optional reference images.

adapter:
  type: openai.images

content:
  input:
    - type: text
      required: true
      min: 1
      merge: newline
    - type: image
      max: 16
      sources: [url, base64]

parameters:
  size:
    type: string
    optional: true
    default: 1024x1024
  quality:
    type: string
    optional: true
    default: auto
    enum: [auto, low, medium, high]
```

Set `hidden: true` on a declaration to exclude the model from default Web and CLI discovery. Hidden models remain available through exact-ID search, `cohub models show <model>`, direct generation requests, and explicit Limited policies. The models API and SDK continue to return the complete catalog with the `hidden` field, so this is a discovery hint rather than an authorization or runtime availability control.

See the full examples:

- [`docs/examples/generations/gpt-image-2.yaml`](./examples/generations/gpt-image-2.yaml)
- [`docs/examples/generations/gemini-3.1-flash-image-preview.yaml`](./examples/generations/gemini-3.1-flash-image-preview.yaml)
- [`docs/examples/generations/seedance-2-0-fast.yaml`](./examples/generations/seedance-2-0-fast.yaml)
- [`docs/examples/generations/seedance-2-0.yaml`](./examples/generations/seedance-2-0.yaml)
- [`docs/examples/generations/seedance-2-5.yaml`](./examples/generations/seedance-2-5.yaml)
- [`docs/examples/generations/suno_music.yaml`](./examples/generations/suno_music.yaml)

## Generation reserve holds

Every paid request with a server-declared `category: video` reserves credit
before enqueue. The provider's actual cost determines the final charge.
Holds affect available balance without changing the billing ledger.

Set model rates in `<platformConfigRoot>/platform/.cohub/billing/generation-reserves.yaml`.
The following values are illustrative.

```yaml
schema: cohub.generation.billing.v1
models:
  example-video:
    reserveUsd: 2.50
    usdPerSecond: { 480p: 0.10, 1080p: 0.40 }
  example-motion:
    reserveUsd: 1.50
    usdPerSecond: { pro: 0.25, default: 0.15 }
```

- For a positive output `duration`, look up `usdPerSecond` by `resolution`,
  then `mode`, then `default` (case-insensitive). Multiply by the validated
  seconds, including any model default. The fixed amount is a fallback, so a
  short clip may reserve less. Input images, videos and audio do not affect
  the estimate. Extra provider charges can still cause overage.
- Automatic (`-1`) or missing duration, an unmatched rate or a fixed-only
  rule uses the model's `reserveUsd`. Apply the payer's existing discount
  and uncovered quota fraction to configured holds. A video without a rule
  holds the existing USD 1.01 minimum per job, with an unknown price quote.
  Other media keep their existing fixed reserve or regular gate.
- See [the example config](./examples/generation-billing-reserves.yaml).
- Redis admits each hold atomically against the payer's net balance less live
  holds. The Space wallet is tried first when usable. A shortfall returns 402.
- Shared usage checks and payer selection subtract each payer's own holds.
  The Agent rechecks before subsequent platform model calls when holds exist.
  Free requests keep their exemption. Pinned charges keep their payer.
- The system worker renews all video holds every two minutes while the job is
  queued, running, or awaiting a billing retry. The five-minute expiry cleans up
  abandoned holds. Non-video holds keep the original five-minute lifetime.
- The worker releases a successful hold after saving the result and settling
  billing. A pending debit retains the hold through retries. Failure, queued
  cancellation and enqueue rollback also release it.
- Redis outages fall back to the regular gate. Delayed charges and calls whose
  cost is unknown at admission can still cause overage. Invalid configuration
  keeps the last valid rules.

Logs use `[GenerationReserve]`. Each `generation:reserve-holds:<personal|space_wallet>:<payerId>`
hash maps task IDs to `<amount in 1e-8 USD>|<expiresAtMs>`.

## CLI

```bash
cohub models ls --model-type multimodal

cohub generate "a cyberpunk cat in neon rain" \
  --model gpt-image-2 \
  --param size=1024x1024 \
  --param quality=high

cohub generate "a ceramic cup isolated on a transparent background" \
  --model gpt-image-2 \
  --param background=transparent \
  --param output_format=png

cohub generate "same character, smiling" \
  --model gpt-image-2 \
  --image ./character.png \
  --param quality=high \
  --json

cohub generate "a vibrant infographic explaining photosynthesis" \
  --model gemini-3.1-flash-image-preview \
  --param aspect_ratio=16:9 \
  --param image_size=1K

cohub generate "a cat playing piano in a cozy jazz club" \
  --model seedance-2-0-fast \
  --param duration=5 \
  --param resolution=720p

cohub generate "smoothly transition from the first frame to the last frame" \
  --model seedance-2-0-fast \
  --image first_frame=https://example.com/first.png \
  --image last_frame=https://example.com/last.png \
  --param duration=5

cohub generate "keep the character identity from all reference images" \
  --model seedance-2-0-fast \
  --image reference_image=https://example.com/reference-1.png \
  --image reference_image=https://example.com/reference-2.png \
  --param duration=5

cohub generate "Lip-sync to this spoken take" \
  --model seedance-2-0-fast \
  --image reference_image=https://example.com/portrait.png \
  --audio reference_audio=https://example.com/speech.mp3 \
  --param duration=8 \
  --param ratio=9:16

cohub generate "uplifting cinematic pop with warm piano and clear chorus" \
  --model suno_music \
  --param operation=music \
  --meta '{"title":"Warm Horizon","tags":"cinematic pop, warm piano","make_instrumental":false}'

cohub generate "write a hopeful chorus about sunrise after a storm" \
  --model suno_music \
  --param operation=lyrics
```

Role-qualified media values add `meta.role` to that content block. Repeat `--image reference_image=...` for multiple reference images. Seedance role-qualified media should use public URL inputs. Do not mix first/last frame roles with reference roles (`reference_image`, `reference_video`, `reference_audio`) in one request. Seedance 2 reference audio is additive to image or video; audio-only is rejected.

Platform `.cohub/generations` YAML is what the API/worker validate against (`includeBuiltinModels: false`). Copy the Seedance examples above onto the live PVC if you want reference audio accepted in production.
