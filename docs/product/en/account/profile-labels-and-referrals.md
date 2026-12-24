---
title: Profile, Labels & Referrals
description: Manage your profile, username, device preferences, personal and Space labels, search, referrals, activity, and feedback in Cohub.
seoDescription: Configure your Cohub profile, username, theme, personal and Space labels, Command Palette search, referral links, activity stats, and bug feedback with CLI.
---

This page covers the account-level tools that follow you across Spaces: editing your profile and device preferences, organizing Chats, Saves, and files with labels, searching with the Command Palette or CLI, inviting friends through referrals, checking account activity and public rankings, and sending feedback with diagnostic logs.

## Profile and General settings

Open **Settings → General** (`/settings/general`) to manage your identity and per-device preferences.

### Profile

- **Display name**: shown across Spaces and public pages. Up to 120 characters and cannot be blank.
- **Username (`@handle`)**: 1–39 lowercase letters, numbers, and hyphens (`a-z`, `0-9`, `-`), with no leading, trailing, or consecutive hyphens. Your username forms the owner segment of public URLs: `/<username>/<spaceSlug>` for public Spaces and `/<username>/<spaceSlug>/w/<appSlug>` for published Apps.
- **Username rename rules**: you can set your first username at any time. After that, you can change it once every **12 hours**. Your previous address redirects to your new username unless another account later claims that old username, at which point the address belongs to them.
- **Avatar**: accepts JPEG, PNG, GIF, or WebP images. Uploading through the CLI resizes the image to a 1024×1024 center-cropped square.
- **Email and ID**: displayed read-only; use the copy button next to **ID** to copy your full user UUID.

You can also inspect public profiles and update your own from the CLI:

```bash
cohub profile get alice
cohub profile update --display-name "Alice Chen" --username alice-chen
cohub profile avatar ./avatar.png
```

### Language, theme, and device preferences

Everything below your profile in **Settings → General** applies to the current device only:

- **Language**: **System** (browser language), **English**, or **简体中文**.
- **Theme**: **System**, **Dark**, **Light**, **Solarized Dark**, **Solarized Light**, and additional built-in themes. Saved locally under the `cohub-theme` preference.
- **Custom theme**: create `.cohub/theme.css` in your Home Space to layer custom CSS over the selected theme, then toggle **Use custom theme on this device** on or off in **Settings → General**.
- **Show floating messages by default**: controls whether Spaces that follow your default display floating messages from other Chats.
- **Device settings** (desktop and mobile shells): manage host permissions (files, microphone, camera, notifications, background) and host capabilities such as keeping the device awake when supported by the shell.

## Labels

Cohub has two label scopes: **personal labels** attached to your account, and **Space labels** shared inside a Space.

### Personal labels

Personal labels belong to your account and include built-in system labels (`Pinned`, `Archived`, and `Liked`). You can list, create, rename, reorder, and delete your own personal labels from the CLI:

```bash
cohub labels ls
cohub labels create triage
cohub labels rename triage backlog
cohub labels reorder backlog review
cohub labels rm backlog
```

Deleting a personal label removes its assignments. System labels cannot be deleted, and a parent label cannot be deleted while child labels still exist under it.

### Space labels

Space labels live inside a Space (shown under **Labels** in the Space sidebar) and support nested paths separated by `/` (for example, `bug/ui`). Each label segment can be up to 80 characters. Root names `source`, `user`, `channel`, and `archived` are reserved for system labels.

Inside a Space, you can attach labels to three resource types:

| Resource type (`<resourceType>`) | What it labels |
| --- | --- |
| `session` | A Chat in the Space |
| `checkpoint` | A Save in the Space |
| `file` | A workspace file path |

You can attach up to 20 label references in a single call. Manage Space labels from the CLI with `cohub -s <space> spaces labels`:

```bash
cohub -s <space> spaces labels ls
cohub -s <space> spaces labels create bug/ui
cohub -s <space> spaces labels update bug/ui --parent null --rank 1
cohub -s <space> spaces labels attach bug/ui session <chat-id>
cohub -s <space> spaces labels patch session <chat-id> --add bug/ui --remove triage
cohub -s <space> spaces labels set file README.md --labels docs,public
cohub -s <space> spaces labels items bug/ui
cohub -s <space> spaces labels detach bug/ui session <chat-id>
```

## Search and Command Palette

Press `⌘K` (macOS) or `Ctrl+K` (Windows/Linux) in the web app to open the Command Palette. You can narrow results by typing a lens prefix before your query:

| Scope | Short prefix | Long aliases |
| --- | --- | --- |
| Spaces | `a:` | `space:`, `spaces:` |
| Chats | `s:` or `t:` | `chat:`, `chats:`, `session:`, `sessions:`, `turn:`, `turns:` |
| Labels | `l:` | `label:`, `labels:` |
| Commands | `c:` | `command:`, `commands:` |

With a label prefix, the first token is the label path and the remaining text filters items under that label (for example, `l:bug/ui login`).

From the terminal, `cohub search` queries Spaces, Chats, and label items:

```bash
cohub search "release notes"
cohub -s <space> search "bug" --types chat --limit 10
cohub search "login" --types label --label-ref bug
cohub search "design review" --json
```

`--types` accepts a comma-separated combination of `chat`, `space`, and `label`. `--limit` accepts `1`–`50` (default `20`). Use `--space-id <space>` or `-s <space>` to restrict results to one Space.

## Referrals

Open **Settings → Referrals** (`/settings/referrals`) to copy or share your personal referral link (`https://cohub.live/referrals/<code>`).

### How rewards work

- **Reward**: when a friend who has never paid for Cohub claims your link and makes their first payment of at least **$8.00** within **30 days**, both the inviter and the invitee receive **$5.00** in Cohub credits.
- **First payment only**: web payments count at the amount paid after discounts, and in-app purchases at the product's USD price, whatever the store's currency; Space wallet top-ups don't. A first payment below $8.00 makes the referral ineligible.
- **Who can claim**: anyone who hasn't paid yet, new or existing account. You cannot claim your own link, and an account can only apply one referral.
- **Dashboard summary**: **Settings → Referrals** shows successful referrals (qualified plus rewarded), referrals awaiting payment (pending), and total credits earned.

Each referral row moves through these statuses:

| Status | UI label | Meaning |
| --- | --- | --- |
| `pending` | Pending / due date | Link claimed; waiting for the friend's first payment within the 30-day window |
| `qualified` | Processing | First payment completed; credit payout is being processed |
| `rewarded` | Rewarded | Credits have been issued |
| `expired` | Expired | The 30-day payment window passed without a first payment |
| `ineligible` | Not eligible | The first payment was below $8.00 or made before claiming the link |
| `capped` | Capped | Reward cap reached for this referral |

### Managing referrals from the CLI

```bash
cohub referrals
cohub referrals ls
cohub referrals rotate --yes
```

Choosing **Replace link** in Settings or running `cohub referrals rotate` generates a new referral code and immediately invalidates the previous link. Existing claims are not affected, but anyone opening the old link sees a not-found error. In non-interactive shells, pass `--yes` (`-y`) to confirm replacement.

## Activity, Trending, and Changelog

- **Account Activity** (`Settings → Activity`, `/settings/activity`): shows your token usage, cost, request totals, and daily activity heatmap across all Spaces (defaulting to the last 365 days in the web UI). From the CLI:
  ```bash
  cohub me activity --days 7
  cohub me activity --from 2026-01-01 --to 2026-02-01
  cohub me sessions --all
  ```
  `cohub me activity` defaults to the last 30 days. `cohub me sessions` lists Chats you created across all Spaces (archived Chats are hidden unless you pass `--archived` or `--all`); `--pinned` lists your pinned Chats in pin order.
- **Trending** (`/trending`): public leaderboard with two boards — **LLM** (ranked by tokens) and **Generation** (ranked by generation requests) — each filterable by **Spaces**, **Users**, and **Models**.
- **Changelog** (`/changelog`): public release history of Cohub platform updates.

## Sending feedback

- **Web**: open **Feedback** from the sidebar menu, write your report, attach or paste screenshots/files, and keep **Include debug log** checked (enabled by default) to attach client diagnostics (current URL, viewport, locale, web build version, and online state).
- **CLI**: `cohub feedback` accepts a message as arguments or via stdin. Pass `-f` / `--file <path>` repeatedly to attach files, and `--runtime-logs` to attach up to 5 MiB of recent local Runtime diagnostic events for the target Space. CLI version, OS, environment, account, and `COHUB_*` Space/Chat context are attached automatically; your working directory path is not.

```bash
cohub feedback "Board export clips text" -f board.png -f export.log
cohub feedback --runtime-logs "Local runtime stopped syncing"
```

## Boundaries and common errors

| Symptom or error | Cause and fix |
| --- | --- |
| `429` (`username_change_too_soon`) when changing username | Usernames can only be changed once every 12 hours after the first rename. Wait until the `nextAllowedAt` timestamp shown in the error. |
| `409` or validation error on username | The handle is already taken, reserved, or outside the 1–39 character `[a-z0-9-]` rule (no leading, trailing, or double hyphens). Pick another handle. |
| `Nothing to update` from `cohub profile update` | Neither `--username` nor `--display-name` was provided. Pass at least one flag. |
| `Avatar must be a JPEG, PNG, GIF, or WebP image` | Unsupported file format. Convert the image to JPEG, PNG, GIF, or WebP and retry. |
| `403 label cannot be deleted` or `400 delete child labels first` | System labels (`Pinned`, `Archived`, `Liked`, or Space system roots) cannot be deleted. For nested user labels, delete or reparent child labels before deleting the parent. |
| Referral claim returns `409` (`this is your referral link`, `referrals are for users making their first payment`, or `a different referral was already applied`) | Referrals are for accounts that haven't paid yet, apply only once per account, and cannot be self-claimed. |
| Referral link returns `404` (`referral not found`) | The code is invalid or the inviter rotated their link. Ask the inviter for their current link. |
| `Confirmation required` from `cohub referrals rotate` | Rotating a link in a non-interactive shell requires `--yes` (`-y`). |
| `Invalid range` from `cohub me activity` | `--to` requires `--from`, and `--days` cannot be combined with `--from` or `--to`. |
| `Cannot attach <path>` or `Cannot attach Runtime logs` from `cohub feedback` | The file path does not point to an existing file, or no local Runtime diagnostic state exists for the targeted Space. |

## Next steps

- [Billing, Wallet & Commerce](/docs/account/billing-and-wallet) — credits, plans, Space wallets, and balance activity
- [Inbox & Notifications](/docs/account/inbox-and-notifications) — inbox triage, push, and email digests
- [Spaces](/docs/workspace/spaces) — public slugs, Space roles, and workspace settings
- [CLI](/docs/developers/cli) — authentication, global flags, and full command groups
