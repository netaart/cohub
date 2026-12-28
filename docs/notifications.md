# Notifications

A notification is a **notice**: one thing a person is told. Each recipient chooses,
per kind, which **channels** carry it: the inbox, push, and email. The channels are
independent; any of them can be on without the others.

```
producer ── enqueue ──► worker: notifications.turn
                          notify(items)  ← reads each recipient's channels once
                          ├─ inbox  → upsert inbox_items → inbox.changed
                          ├─ push   → notification.sent (realtime, in-app)
                          │           notifications.push (+5 s) → Web Push, FCM (including APNs for Neta)
                          └─ email  → outbox → notifications.email (+10 min, one digest per user)
```

Producers never notify anyone themselves: they enqueue a job on the system queue
(`createTurnJobs` in `@cohub/infra/session-turn-settled`), and the worker resolves
channels, writes, publishes and delivers. The kinds:

| Kind | When | Recipient | Group | Default channels |
| --- | --- | --- | --- | --- |
| `mention` | A prompt or note with `@[Name](cohub://users/<uuid>)` is written, or a BYOK provider or a machine is shared (`byokProvider` or `machine`, sent by the API) | Each mentioned user who can view the session, never the author; or the new grantee | `mention:<turnId>`, `byok.shared:<providerId>`, `machine.shared:<machineId>` | inbox, push, email |
| `input.requested` | An Ask is created or a prompt hook holds a message (`apps/*/src/asks.ts` queues `notifications.send`) | The person asked | `ask:<askId>` | inbox, push (email off by default) |
| `turn.finished` | A turn settles `completed` or `failed` | The user who submitted it; an agent's or automation's success is skipped | `turn:<sessionId>` | push |

A finished turn is already visible in the chat, so by default it only interrupts you
when you are away; turning its inbox channel on keeps a record, merged per session.

`session.turn.notify` is a separate realtime event that goes to `user:<id>` on every
finalized turn; it drives in-app activity and is not part of this pipeline.

Adding a built-in kind requires its payload in `NotificationPayloads` and its default channels in
`NOTIFICATION_DEFAULTS` (`packages/protocol/src/notifications.ts`), a case in the web
copy (`apps/web/src/lib/notifications/copy.ts`), the server renderer
(`packages/core/src/notifications/render.ts`) and the CLI, and a producer.

## Channels

- **Inbox** keeps the notice as an `inbox_items` row and publishes `inbox.changed`
  (upserts, reads, unread count) to the recipient's `user:<id>` room.
- **Push** publishes `notification.sent` so open clients can show it now, and
  schedules `notifications.push`. Web clients toast it and, when this device has no
  remote push, raise a local system notification once the page is in the background.
- **Email** appends the notice to the recipient's outbox
  (`notifications:email:<userId>` in Redis, newest 200 kept for 7 days) and schedules one
  digest job per user.

A notice kept in the inbox takes its item's id; otherwise its id is unique to it.
System notifications are tagged by `groupKey` (`notificationTag`), so a later notice
in the same group replaces the earlier one on screen and alerts again.

## Data

`v2.inbox_items` holds one row per recipient and group. A repeated event merges into
the row in one `INSERT … ON CONFLICT`: it returns to unread and to the top, its actor
moves to the front of `actor_ids`, `count` and `revision` go up. Rows store render
parameters (`payload`), never finished copy, so each surface renders in its own
language. Every index leads with `recipient_id`; the table can be hash-partitioned by
it without changes.

- The default Cohub view returns only `NOTIFICATION_KINDS`. Pass `app: "neta"` to
  `inbox.list`, `summary` and `markRead` for `neta.*` and shared session notices.
  Gifts and BYOK or machine shares stay in Cohub. Shared rows have one read state.
  Set `notificationApp: "neta"` on the SDK client for the corresponding WebSocket
  view. Use `NotificationSentEvent<AnyNotice>` for the extended payload.
- Unread counts read a partial index (`read_at is null`) with a bounded scan; the UI
  shows 99+.
- `session.view` is checked once, when a notice is produced. An inbox item stays
  after access is lost; opening it shows what the session page shows to anyone else.
- Preferences merge each channel from defaults through global, space and session.
  Use `scopeType` and `scopeId` with `preferences` and `updatePreferences`.
  Built-ins use `kinds`. Extended `overrides` are partial and limited to 64 per
  user and scope. Account-wide `emailUnsubscribed` writes the global `*` rule.
  Set it to false to resume the configured email channels. Session creation and
  editing support `notificationsMuted`, which takes precedence over all channels.
- `push_targets` has one owner per `(transport, token)`. Neta registrations require
  `app`, `environment`, `firebaseProjectId` and FCM. Each registration refreshes a
  30-day lease, disables the previous token for the installation and returns
  `bindingVersion` and `expiresAt`. The SDK caches versions in memory per login
  and device. Set `getAuthSessionVersion` when sharing a client across logins.
  Renew with `expectedBindingVersion`. On 409 resync only from the active login.
  Unregister before sign-out with the original scope and version. Bare DELETE
  affects only Cohub. Installation counters survive token takeover.
- `user_profiles.email` mirrors the Logto primary email for delivery and is never
  part of a public profile. `scripts/backfill-user-profile-emails.ts` fills rows
  synced before the column existed.

## Trusted producers

`client.notifications.send({ idempotencyKey, items }, secret)` posts to
`/api/internal/notifications/send` with `x-notification-secret`. Reuse the same key
for retries of the same batch (1–50 distinct recipient/group pairs). The job ID
and transactional database receipt use its digest. The receipt survives BullMQ
retention. A 202 confirms enqueue only.

Each `neta.*` item supplies `recipientId`, `kind`, `groupKey`, JSON `payload` and
`delivery.defaults`. Use `delivery.push.translations` for public lock-screen text
in en, zh-CN, zh-TW, ja, ko, es and de, plus optional `push.link`.
`delivery.email` accepts an HTTPS `url` and optional `translations` falling back
to push copy. Keep business templates in the producer. Only queued work carries
`delivery`. Inbox and realtime notices contain the structured fact.
Use a distinct group for each business context and session.

## Delivery

Neta uses FCM alerts and a string-only data allowlist. Its raw group key is the
collapse tag. `notification.sent.notificationId` (in the event payload) and
`data.notification_id` use the row ID plus `:` and revision, or the unique notice
ID outside the inbox. Mark read with the row ID. The optional ISO `deadline`
defaults to 24 hours for push. Retries retain the cutoff and target version.
Cohub Android retains its data-only format. Deploy the gateway filter before
enabling Neta producers and migrate the database before upgrading workers.

A connection tells the gateway whether its device is in front (`device.state`); the
gateway keeps `notifications:visible-devices:<userId>` in Redis. The 5 s push delay
lets a client looking at the subject absorb the notice first:

- Every push is dropped if its kind's push channel was turned off meanwhile.
- An inbox notice skips devices in front, and is dropped once its item is read or
  merged again (`revision`).
- A notice outside the inbox has no read state: it is dropped while any of the
  recipient's devices is in front, since the app already shows it.

Addresses that answer gone, or fail ten times, are disabled.

Each user gets at most one digest job per 10-minute window, run after the window
closes. It pops up to 20 outbox entries atomically, so concurrent digests never share
one; keeps the latest per notice, drops inbox items already read and kinds whose email
channel is now off, and sends one message. A digest that fails before sending puts its entries back.
Links are signed with `APP_ENCRYPTION_KEY`; `List-Unsubscribe-Post` gives one-click
unsubscribe in mail clients when `PUBLIC_API_ORIGIN` is set. A provider's permanent
refusal is logged as an error and the digest moves on; retrying it cannot help.

## Configuration

| Env | Where | Effect |
| --- | --- | --- |
| `EMAIL_URL` | API, worker | `resend://<key>`, `smtp://user:pass@host:587` (`smtps://` for TLS) or `log://`; unset turns email off |
| `EMAIL_FROM` | worker | Sender, e.g. `Cohub <notifications@example.com>` |
| `WEB_PUSH_VAPID_PUBLIC_KEY`, `WEB_PUSH_VAPID_PRIVATE_KEY`, `WEB_PUSH_SUBJECT` | API, worker | Browser and PWA push; `npx web-push generate-vapid-keys` |
| `FCM_SERVICE_ACCOUNT` | API, worker | Cohub Android service account JSON (raw or base64) |
| `NETA_FCM_SERVICE_ACCOUNT`, `NETA_FCM_SERVICE_ACCOUNTS` | API, worker | One account or a JSON array, raw or base64. Production uses `netaart-f07b7`, staging uses `neta-studio-staging`. No fallback. |
| `NETA_FCM_PRODUCTION_CLIENT_IDS`, `NETA_FCM_STAGING_CLIENT_IDS` | API | Comma-separated authorized JWT client IDs per environment. Empty lists deny Neta registration. |
| `NETA_NOTIFICATION_SECRET` | API | Dedicated server credential. Omit to disable ingress. |
| `NETA_NOTIFICATION_ORIGINS` | API | Comma-separated exact HTTPS link origins, default `https://neta.art`. Prefer `neta://open/...` for push. |
| `PUBLIC_API_ORIGIN`, `WEB_ORIGIN` | worker | Unsubscribe endpoint and link targets in email |

`GET /api/notifications/config` tells clients which channels this deployment has.

## Clients

- **Web** (`apps/web/src/lib/notifications/`): the inbox (`inbox.svelte.ts`) is a
  `LiveList` with All and Unread views, first page and unread count cached in
  IndexedDB, merged from `inbox.changed`. Reads are optimistic; opening a session
  reads its items. Alerts (`alerts.svelte.ts`) follow `notification.sent` only: a
  notice about the session in front is absorbed (and read, if kept in the inbox)
  instead of alerting.
- **Native shells**: Android with a Firebase project advertises `notifications.push`
  and answers `notifications.subscribe` with an FCM token (`cohubFcm*` Gradle
  properties). Desktop shells show local notifications through `notifications.show`.
  iOS has no push yet; `apns` is a reserved transport, and the same bridge method
  will return its token.
- **CLI**: `cohub inbox [list|read]`, `cohub notifications prefs`.
- **SDK**: `client.inbox` (list, summary, read) and `client.notifications`
  (preferences, push targets, locale, config).
