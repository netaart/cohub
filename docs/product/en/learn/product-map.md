---
title: Product map
description: Where to find every area, Library view, Chat right-panel tab, Space Settings section, and Account Settings page in the Cohub web UI.
seoDescription: Map of the Cohub web UI: Chats and Library areas, 5 Library views, 5 chat panel tabs, 5 Space Settings sections plus Wallet/Commerce, and 7 Account sections.
---

This page maps the Cohub web interface — top-level areas, Library views, the Space workspace, the five Chat side-panel tabs, Space Settings, Account Settings, and how the documentation sections align with them.

## Top-level navigation

Cohub separates top-level navigation by viewport:

| Area | Route | Desktop | Mobile |
| --- | --- | --- | --- |
| **Chats** | `/sessions` | Top icon in the left sidebar header | Bottom tab bar |
| **Library** (`spaces` area) | `/spaces` | Top icon in the left sidebar header | Bottom tab bar |
| **Account** | `/settings/general` | Sidebar footer entry | Bottom tab bar |

- **Command palette and help:** Press `⌘K` / `Ctrl K` for global search and navigation, and `?` for the keyboard shortcuts panel.
- **Mobile tab bar visibility:** The mobile bottom tab bar hides automatically on `/spaces/new`, individual Chat pages (`/spaces/:id/sessions/:sessionId`), and Space sub-pages (`files`, `checkpoints`, `cronjobs`, `apps`, `tasks`).

## Library (6 views)

Opening **Library** (`/spaces`) switches across six top-level collections:

| View | Route | What it shows |
| --- | --- | --- |
| **Spaces** | `/spaces` | Spaces you own or belong to, plus **New Space** (`/spaces/new`) |
| **Apps** | `/spaces/apps` | Apps across Spaces, filterable by **Published by me**, **All manageable**, and **Disabled** |
| **Scheduled** | `/spaces/scheduled` | Scheduled prompts / cron jobs across your Spaces |
| **Inbox** | `/spaces/inbox` | Account notifications and cross-Space updates (`/inbox` routes here) |
| **Connections** | `/spaces/connections` | Third-party accounts and bots you connected (Discord, Feishu/Lark, QQ, WeChat); a connected bot can be added to a Space as a channel |
| **Machines** | `/machines` | Computers you paired and ones shared with you: serve their folders as Spaces, run commands, transfer files, and preview ports |

## Inside a Space

Opening a Space loads a three-part workspace on desktop (drawers and stacked views on mobile):

### Left sidebar

- **Space switcher:** Switch Spaces or jump to another Space at the top of the sidebar.
- **Quick actions:** **New chat** (`⌘O` / `Ctrl O`), **Settings** (`/spaces/:id/settings`), **Activity** (`/spaces/:id/activity`), and **New save** (`/spaces/:id/checkpoints/new`).
- **Collapsible lists:** **Chats** (grouped or filtered by system and user labels), **Saves** (immutable snapshots), and **Tasks** (background task runs, collapsed by default).

### Main pane

The main pane displays either the active **Chat** — transcript, turn controls, and composer (model/harness selector, attachments, `/` prompts, `/skill:` skills, `@space` references) — or the opened Space sub-page (Save detail, Task run, Activity, Space Settings, Space Wallet).

### Chat right panel (5 tabs)

Next to a Chat, the right panel organizes Space context into up to five tabs:

| Tab | Internal key | What it shows | Visibility condition |
| --- | --- | --- | --- |
| **This chat** | `session` | Generated media and files touched in the current Chat, with turn-jump links | Always shown |
| **Files** | `files` | Workspace file tree, upload, create file/Board/folder, HTML preview, and live Sandbox ports | Always shown |
| **Media** | `media` | Space-wide generated media feed | Requires `taskrun.view` |
| **Apps** | `apps` | Published Apps in this Space, installed Apps, and marketplace access | Always shown |
| **Scheduled** | `scheduled` | Scheduled prompts / cron jobs configured in this Space | Shown when scheduled jobs are available (`cronjob.view`) |

## Space Settings (5 sections + Wallet & Commerce)

Open `/spaces/:id/settings` from **Settings** in the Space sidebar.

- **Header action buttons:** **Space wallet** (`/spaces/:id/wallet`) and **Commerce** (`/spaces/:id/settings/commerce`).
- **Five sections** (sidebar nav on desktop, filter chips on mobile):

| Section | Anchor | What it configures |
| --- | --- | --- |
| **Profile** | `#profile` | Public identity of the Space: avatar, name, slug (`/:username/:spaceSlug`), like sticker |
| **Access** | `#access` | Default access policy for signed-in users and anonymous visitors, custom guest page, members and roles (`host`/`builder`/`guest`), and invite links |
| **Environment** | `#environment` | Sandbox environment variables and mounted Spaces (Mods under `/mods/<slug>`) |
| **Channels** | `#channels` | Add bots connected in **Library → Connections** (Discord, Feishu/Lark, WeChat, QQ) as channels, choose the chats each one answers, and set default models per channel |
| **Sandbox** | `#sandbox` | Runtime status, compute spec, hibernation policy, storage usage, image, and startup settings |

## Account Settings (7 sections)

Open `/settings/general` from the sidebar footer (desktop) or the **Account** tab (mobile):

| Section | Route | Purpose |
| --- | --- | --- |
| **General** | `/settings/general` | Account profile and general preferences |
| **Billing** | `/settings/billing` | Personal balance, plans, and billing details (hidden if billing is disabled on the instance) |
| **Activity** | `/settings/activity` | Account-level usage and activity log |
| **Referrals** | `/settings/referrals` | Referral links and rewards |
| **User Rules** | `/settings/rules` | Personal instructions and rules synced across Spaces |
| **BYOK** | `/settings/byok` | Bring your own model API keys and shared credentials |
| **Notifications** | `/settings/notifications` | Notification delivery preferences |

## Public and global routes

Outside a single Space settings view, Cohub also serves:

- **All Chats:** `/sessions`
- **Trending:** `/trending`
- **Public App page:** `/:username/:spaceSlug/w/:appSlug`
- **Public Space funding page:** `/spaces/:id/fund` (when public funding is enabled by the Space host)

## Documentation navigation map

The product docs are organized into seven sections covering all 28 pages matching these surfaces:

1. **Learn** — [Overview](/docs), [Quick start](/docs/learn/quick-start), [Core concepts](/docs/learn/core-concepts), and [Product map](/docs/learn/product-map)
2. **Workspace** — [Spaces](/docs/workspace/spaces), [Chats](/docs/workspace/chats), [Files & Sandbox](/docs/workspace/files-and-sandbox), [Saves](/docs/workspace/saves), [Local Runtime](/docs/workspace/local-runtime), and [Displays & Screens](/docs/workspace/displays)
3. **Create & Share** — [Apps](/docs/create/apps), [Boards](/docs/create/boards), [Models & Generation](/docs/create/media-and-models), and [Public files](/docs/create/public-files)
4. **Collaborate** — [Members, invites & access](/docs/collaborate/members-and-access), [Channels](/docs/collaborate/channels), and [Realtime Rooms & RTC](/docs/collaborate/rooms)
5. **Extend** — [Mods, Skills & Prompts](/docs/extend/mods-skills-and-prompts), [Tasks & Scheduled prompts](/docs/extend/tasks-and-schedules), and [Space Hooks & Webhooks](/docs/extend/hooks-and-webhooks)
6. **Account** — [BYOK](/docs/account/byok), [Billing, Wallet & Commerce](/docs/account/billing-and-wallet), [Inbox & Notifications](/docs/account/inbox-and-notifications), and [Profile, Labels & Referrals](/docs/account/profile-labels-and-referrals)
7. **Developers** — [App development](/docs/developers/apps), [CLI](/docs/developers/cli), [SDK](/docs/developers/sdk), and [Self-hosting](/docs/developers/self-hosting)

## Boundaries and common UI gotchas

- **Conditional panels and sections:** **Media** and **Scheduled** tabs in the Chat right panel only appear when you have permission (`taskrun.view` / `cronjob.view`). **Billing** hides when billing is unavailable on the deployment. **Tasks** in the Space left sidebar starts collapsed by default.
- **Mod changes require a Sandbox restart:** Adding, toggling, renaming, or removing a Mod in Space Settings → **Environment** takes effect after restarting the Sandbox.
- **Items seemingly missing in the sidebar:** Chats and Saves can be hidden by active label filters or collapsed sections; check label filters before assuming anything was deleted.
- **Public files web management:** Whether `cohub public` CDN assets have a dedicated web management screen is not currently publicly documented; manage them through the CLI — see [Public files](/docs/create/public-files).

## Next steps

- [Quick start](/docs/learn/quick-start) — complete your first Space, Chat, Save, and App
- [Core concepts](/docs/learn/core-concepts) — object definitions and role boundaries
- [Spaces](/docs/workspace/spaces) — Space lifecycle and settings
- [Chats](/docs/workspace/chats) — composer, controls, and shortcuts
- [Files & Sandbox](/docs/workspace/files-and-sandbox) — files, preview, and Sandbox runtime
