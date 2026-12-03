---
title: Overview
description: Starting point for Cohub product documentation — core workflow, UI-to-CLI terminology, and the seven guide sections.
seoDescription: Cohub product documentation for Spaces, Chats, Files, Sandbox, Local Runtime, Saves, Boards, Apps, Channels, Hooks, and CLI/SDK across seven guide sections.
---

These docs explain how to operate Cohub across the web app, the `cohub` CLI, and the TypeScript SDK: from creating a Space and working with Agents to saving snapshots, publishing Apps, and automating workflows.

## Core workflow

Cohub organizes people, Agents, files, and execution environments inside Spaces. Most tasks follow this sequence:

```text
Create a Space (cloud Sandbox or Local Runtime)
  → Open a Chat and prompt an Agent
  → Inspect or edit Files, Boards, and preview ports
  → Create a Save (immutable snapshot to inspect, diff, or fork)
  → Publish a file, .board, directory, or port as an App
```

The same Space state and operations are exposed through the web UI, `cohub` CLI, and `@neta-art/cohub` SDK.

## Documentation sections

The documentation is organized into seven sections covering the full product surface:

| Section | What it covers | Start here |
| --- | --- | --- |
| **Learn** | End-to-end onboarding, object definitions and constraints, and web UI layout | [Quick start](/docs/learn/quick-start), [Core concepts](/docs/learn/core-concepts), [Product map](/docs/learn/product-map) |
| **Workspace** | Spaces, Chats, Files, cloud Sandbox, immutable Saves, plus Local Runtime and Displays | [Spaces](/docs/workspace/spaces), [Chats](/docs/workspace/chats), [Files & Sandbox](/docs/workspace/files-and-sandbox), [Saves](/docs/workspace/saves) |
| **Create & Share** | Publishing Apps, authoring `.board` canvases, model/media generation, and public CDN files | [Apps](/docs/create/apps) |
| **Collaborate** | Space roles (`host`/`builder`/`guest`), invites, access policies, external Channels (Discord, Feishu/Lark, WeChat, QQ), and Realtime Rooms | [Core concepts](/docs/learn/core-concepts), [Product map](/docs/learn/product-map) |
| **Extend** | Mounted Mods, Skills, prompt templates, User Rules, Tasks, Scheduled prompts, and `.cohub/hooks` Space Hooks | [Core concepts](/docs/learn/core-concepts), [CLI](/docs/developers/cli) |
| **Account** | BYOK credentials, personal billing, Space Wallet, Commerce, Inbox, notifications, and profile settings | [BYOK](/docs/account/byok), [Product map](/docs/learn/product-map) |
| **Developers** | `cohub` CLI reference, `@neta-art/cohub` SDK, App runtime bridge and scopes, and self-hosting | [CLI](/docs/developers/cli), [SDK](/docs/developers/sdk), [App development](/docs/developers/apps) |

## Product terminology

Product pages use Cohub web UI terms and map them to the corresponding CLI and API identifiers:

| Web UI | CLI / API | Primary CLI command |
| --- | --- | --- |
| Chat | Session | `cohub prompt`, `cohub spaces sessions` |
| Save | Checkpoint | `cohub spaces checkpoints` |
| Task | Task run | `cohub tasks` |
| Scheduled prompt | Cron job / scheduled prompt | `cohub prompt --at / --delay-ms / --cron`, `cohub cron-jobs` |

Developer reference pages may use API names directly and cross-reference the UI term above.

## Boundaries and common gotchas

- **Saves do not restore a Space in place:** A Save is an immutable snapshot for browsing files, diffing, or forking a new Space (`cohub spaces create --checkpoint <id>`). It cannot roll back the current Space in place.
- **CLI default Space fallback:** When `-s <space>` and `COHUB_SPACE_ID` are omitted outside a directory bound to a Local Runtime, `prompt`, `completion`, `decision`, `generate`, `apps`, and `public` fall back to your Home Space (`home`), while `spaces files`, `spaces checkpoints`, and `run` fail with a missing-target error. Pass `-s <space>` explicitly in scripts.
- **Prompting and scheduling use top-level `cohub prompt`:** Pass `--at`, `--delay-ms`, or `--cron` with `--timezone` directly to `cohub prompt`.
- **Dedicated topic guides in progress:** Standalone pages for Collaborate, Extend, Local Runtime, Boards, and Space Wallet are being added; until each page ships, see [Core concepts](/docs/learn/core-concepts), [Product map](/docs/learn/product-map), and [CLI](/docs/developers/cli) for verified behavior.

## Next steps

- [Quick start](/docs/learn/quick-start) — create a Space, run a Chat, create a Save, and publish an App
- [Core concepts](/docs/learn/core-concepts) — object definitions, constraints, and role boundaries
- [Product map](/docs/learn/product-map) — locate every area, panel tab, and settings section in the web app
- [CLI](/docs/developers/cli) — command-line workflows and automation
- [SDK](/docs/developers/sdk) — programmatic access from TypeScript
