# @neta-art/cohub-cli

CLI for [Cohub](https://cohub.live) — work with Spaces, Chats, files, Saves, Tasks, scheduled prompts, search, and multimodal generation from your terminal.

## Installation

```bash
npm install -g @neta-art/cohub-cli
cohub --help
```

To install the official Cohub skills (`cohub`, `cohub-apps`, `cohub-board`, `cohub-customize`, `cohub-generate`, `public-files`) for local agents such as Antigravity, Claude Code, Codex, or Cursor:

```bash
npx skills add netaart/cohub
```

## Sign in

For normal use outside Cohub Sandbox, sign in once:

```bash
cohub auth login
cohub auth whoami
```

The CLI will keep you signed in and refresh your session automatically.

Inside Cohub Sandbox or CI, `COHUB_EXECUTION_TOKEN` can be used as an ephemeral auth override.

## Environment

The CLI uses production by default.

Use the development environment with `ENV=dev`:

```bash
ENV=dev cohub auth login
ENV=dev cohub spaces ls
```

Use a custom API endpoint for self-hosted deployments or proxies:

```bash
cohub --base-url https://api.example.com spaces ls
COHUB_BASE_URL=https://api.example.com cohub spaces ls
```

`--base-url` takes precedence over `COHUB_BASE_URL`. Without either, the CLI uses
the selected environment's default API address. Configure other endpoints separately:

| Variable | Endpoint |
| --- | --- |
| `COHUB_BASE_URL` | API base URL |
| `COHUB_WS_URL` | Realtime gateway URL (`http(s)` or `ws(s)`) |
| `COHUB_WEB_URL` | Web base URL used in links |

Changing the API base URL does not change the gateway or authentication provider.
For self-hosted authentication, set `COHUB_AUTH_ISSUER`, `COHUB_AUTH_CLIENT_ID`,
and, if needed, `COHUB_AUTH_RESOURCE` and `COHUB_AUTH_SCOPE`. Stored login sessions,
Home Space caches, and Runtime directory bindings are scoped to the API base URL.
Sign in once for each custom server, or supply `COHUB_EXECUTION_TOKEN`.

## Board export resources

Board exports keep the requested resolution. Previews are fetched and decoded at the size
the export needs: Cohub-hosted media (Space files included) provide resized images and
video first frames, and larger sources are scaled down before decoding. Before rendering,
`boards export` prints the output dimensions and frame count (except with `--json`).
Decoded image textures, including background and script output images, share a 256 MiB
budget. Previews beyond it are drawn as placeholders with a warning; a background image
that does not fit fails the export before native decoding. Use `--image-memory <MiB>` to raise the budget
when the environment has sufficient memory; it is an image budget, not a limit on total
process memory.
`--size` controls the viewport only with `--camera`.

```bash
cohub boards export lesson.board --animation lecture --at 0:92s:40ms --camera --size 1600x900 -o lecture.mp4
NODE_DEBUG=cohub:board-export cohub boards export lesson.board --animation lecture --at 0:92s:40ms -o lecture.mp4
```

Boards with scripts, shaders or 3D render in a headless Chrome, where scripts run as in the
web app (software WebGL without a GPU); the rest render in Node. It uses `COHUB_CHROME`, an
installed Chrome, Chromium or Edge, or downloads Chrome's headless shell once, the first time
a Board needs it. `--renderer canvas` keeps Node and refuses Boards with scripts, and
`--renderer gpu` always uses the browser. `boards simulate` and `boards profile` run scripts
in the same browser. Videos stream raw frames to ffmpeg as they are drawn.

Debug output reports render stages, RSS, heap, external buffers, reserved image bytes,
and available/constrained process memory. Video encoding is reported separately.
MP4 exports require even output dimensions and fail before rendering if the initial
export dimensions are odd. Video frame dimensions must remain constant.

For a repeatable 2,301-frame native export memory benchmark, run from the repository root:

```bash
node --import tsx packages/cli/scripts/bench-board-export.ts
```

Set `BOARD_EXPORT_BENCH_FRAMES`, `BOARD_EXPORT_BENCH_WIDTH`, or
`BOARD_EXPORT_BENCH_HEIGHT` to change the workload. The benchmark discards PNGs
as they are produced and stops if RSS exceeds 1 GiB.

## Usage

Use `--json` when reading output for decisions, extracting IDs, or chaining commands.

For command details:

```bash
cohub -h
cohub spaces -h
cohub spaces prompt -h
```

## Terminology

| Product UI | CLI / API |
|---|---|
| Chat | Session |
| Save | Checkpoint |
| Tasks | Task runs |
| Scheduled prompt | `spaces prompt` schedule |
| Recurring scheduled prompt | Cron job |

## Spaces

```bash
cohub spaces ls --json
cohub spaces get <spaceId> --json
cohub -s <spaceId> spaces get
COHUB_SPACE_ID=<spaceId> cohub spaces get
cohub spaces create --name "<name>" --description "<description>" --json
cohub spaces create --name "<name>" --checkpoint <checkpointId> --json
cohub spaces update <spaceId> --slug <space-slug>
cohub spaces rename <spaceId> "<new name>"
cohub -s <spaceId> spaces invites create --role builder --days 7
cohub -s <spaceId> spaces invites create --role guest --never-expires
cohub -s <spaceId> spaces invites ls --all
cohub -s <spaceId> spaces invites revoke <code> --yes
cohub spaces config <spaceId> --guest-app <app>
cohub -s <spaceId> run -- git status
```

Space-scoped commands use `-s`, then `COHUB_SPACE_ID`, then the Space remembered for
the current directory. `<space>` is a Space ID, a slug you own such as `home`, or
`username/slug`. Only `prompt`, `completion`, `decision`, `generate`, `apps`, and
`public` fall back to your Home Space; other commands exit with an error when no target is given:

```bash
cohub -s <spaceId> spaces prompt "message" --json
COHUB_SPACE_ID=<spaceId> cohub spaces prompt "message" --json
cohub -s home spaces files ls
```

## Local Runtime

Connect one local workspace to a Space and select Pi, Codex, Claude Code, WorkBuddy, Cursor or Antigravity per turn.
Terminal conversations of every harness sync to the Space; Claude Code (`claude`), WorkBuddy (`codebuddy`), Cursor (`cursor-agent`) and Antigravity (`agy`) sync read-only.
Without `--harness`, every installed harness is tried; one that cannot start is skipped with a warning.

To keep using native terminals with ordinary Cohub Chats / Turns:

```bash
cohub runtime up -d --harness pi --harness codex
# Answer the native sync consent (default yes), then reload Pi / restart Codex
# and approve its hook trust prompt.
cohub runtime detach --harness pi --harness codex # Pause; retain data
```

`up` installs native sync by default after one explicit consent (default yes); declining or a
capability failure keeps the Runtime running without it, and `up` is idempotent. The Runtime
Supervisor is the single local Daemon: Pi / Codex integrations use its private IPC,
while native Turn events use the existing Runtime WebSocket. Configuration is backed up, existing
Runtime bindings are reused, and competing continuations fork at complete Turns without blocking native work. Requires Pi 1.0+ or Codex with stable
Hooks enabled. User-level integrations remain inert outside opted-in directories. See
[boundaries and privacy](../../docs/local-runtime.md#native-clients).

```bash
cohub runtime up ./project --harness pi --harness codex
cohub runtime up ./project --space <spaceId> --harness codex
cohub -s <spaceId> spaces prompt "Continue" --harness codex
cohub runtime status --space <spaceId>
cohub version  # this CLI, the cohub on PATH, and each running Runtime's version
cohub runtime logs --space <spaceId> --follow
cohub runtime up -d
cohub runtime down
cohub runtime up -n --name another-project
```

On macOS and Linux desktops, a new Runtime offers screen sharing by default. The prompt
explains that collaborators and agents can see and control the screen; Enter accepts,
and `n` declines. Use `--no-display` to skip sharing, or `--display xvfb[:WIDTHxHEIGHT]`
for a virtual screen. `--yes` also authorizes default screen sharing. Headless Linux
sessions skip the default offer; an existing Runtime keeps its
screen configuration unless explicitly overridden (configuration changes require a restart).

Runtime diagnostics stay as redacted JSONL under the local Runtime state directory and
are never uploaded automatically. Use `runtime logs --json` to export a failure report;
events carry the local `runtimeId` plus server `requestId` / `traceparent` when a turn has
reached the Agent trace.

The Runtime uses WebSockets, native Pi RPC / Codex app-server / Claude Code, Cursor and Antigravity stream-json, and existing cloud
streaming. Local executables and credentials are required. `sandbox up` has been
removed. Reconnection and result reconciliation are automatic; no recovery command is needed.
When a result genuinely cannot be determined, the affected Chat offers an explicit stop
confirmation. See [Runtime details](../../docs/local-runtime.md).

When `--space` is omitted, Runtime remembers a Space for the canonical local directory,
account, and environment in `~/.config/cohub/runtime-spaces.json`. The first start creates
and records a local Space after prompting; later starts recommend reuse. `-n` now means
`--new` (boolean); use `--name <name>` for naming. An explicit `--space` or `COHUB_SPACE_ID`
overrides and updates the directory binding. `--yes` accepts defaults and local execution;
with explicit `--new`, it creates another Space. Other commands run in a subdirectory use
the nearest bound directory, so a nested binding overrides its parent.

`-d` runs the same supervisor in the background and returns the URL, PID and log location.
Readiness requires both Harness and files. If it is still starting after 30 seconds, exit
code 2 means it remains in the background trying to connect. `status --json` includes
local process and remote component status. `down` retains all data and requires `--yes`
when executions remain unconfirmed. `logs --level warn --follow` shows sensitive events;
foreground startup prints these automatically. Runtime commands never fall back to Home.

## Machines

Pair a computer once, then serve its folders as local Spaces: Cohub and the Harnesses installed there
(Claude Code, Codex, Pi…) work in them, and the web opens their files. The computer accepts no inbound
connection. Your Spaces automatically import earlier chats and follow new ones from local Harnesses
in the folder, excluding subfolders served as separate Spaces. These chats may contain sensitive data
and are visible to members with chat access. Spaces of people you share the machine with use Cohub only.

```bash
cohub machine up                 # pair this computer (signed in); serves in the background, also after a restart
cohub machine serve ./project    # serve a folder as a new local Space; -s <space> for an existing one
cohub machine import -s <space>  # retry missing chats; optionally --harness codex --session <native-id>
cohub runtime status -s <space>  # live chat sync and import status
cohub machine                    # machines, their Spaces, and machines shared with you
cohub machine ls                # names and availability, including for authorized Chat agents
cohub machine logs --follow     # on the computer: what Cohub logged while serving; --level warn, --json
cohub machine service status    # automatic startup, set up by `up`; install / uninstall
cohub machine cp ./scene.blend gpu:~/projects/   # one file into an allowed folder, no overwrite
cohub machine cp gpu:~/projects/result.mp4 ./
cohub machine allow-port 5173 -m gpu   # here without -m; disallow-port to revoke
cohub machine ports gpu         # public addresses of its allowed ports (HTTP and WebSocket)
cohub machine display disable   # on the computer: stop screen access, on since pairing; enable to allow it again
cohub machine display snapshot gpu ./screen.jpg
cohub machine display click gpu 0.5 0.5
cohub machine display text gpu 'hello'
cohub machine pair               # a one-time code for a computer that is not signed in
cohub machine up --pair <code>   # run there to pair it
cohub machine allow ~/projects   # let people you share it with serve a folder; -m <machine> from elsewhere; disallow to revoke
cohub machine folders -m <machine> [path]  # the folders a machine allows, or the subfolders of one; --all for any of your own
cohub machine share <name> @user   # let a user serve their Spaces from it and run commands on it, as <you>/<name>
cohub machine unshare <name> @user | leave <owner>/<name>
cohub machine unserve ./project | status | down | rename <name> <new> | rm <name>
cohub run -m <machine> -- make render     # run it on the machine and stream its output; --async returns its taskRunId
```

The computer serves only folders allowed on it; `serve` allows the folder it serves. Commands the agent
runs are not confined to those folders: they run as your user, with your user's access. Pairing asks
first for that reason; `--yes` skips the question. It also lets you view and control the screen from Cohub;
`up --no-display` leaves that off.

`run -m` runs in your home folder on the machine and keeps running after Ctrl-C or a dropped
connection; `cohub tasks get` / `stop` take its taskRunId.

See [Machines](../../docs/machines.md).

## Chats and prompts

Use `spaces prompt` for immediate sends, delayed sends, one-time schedules, recurring schedules, new Chats, and existing Chats.
Use `run` for a one-off shell command in the current Space workspace.

```bash
# Send now
cohub -s <spaceId> spaces prompt "message" --json

# Send and wait for the final reply (or stream it live)
cohub -s <spaceId> prompt "message" --wait --json
cohub -s <spaceId> prompt "message" --stream --timeout 10m

# Re-attach and wait for an existing turn
cohub -s <spaceId> spaces sessions turns wait <sessionId> <turnId> --json

# A timeout or Ctrl-C only stops waiting; add --abort-on-timeout to also stop the cloud turn
cohub -s <spaceId> prompt "message" --wait --timeout 10m --abort-on-timeout

# Send long content from stdin
cat prompt.md | cohub -s <spaceId> spaces prompt --json

# Send to an existing Chat
cohub -s <spaceId> spaces prompt --session <sessionId> "message" --json

# Create a new Chat and send
cohub -s <spaceId> spaces prompt --title "<chat title>" "message" --json

# Schedule once
cohub -s <spaceId> spaces prompt --at "2026-05-12T09:00:00+08:00" "message" --json

# Schedule recurring
cohub -s <spaceId> spaces prompt \
  --cron "0 9 * * 1-5" \
  --timezone "Asia/Shanghai" \
  --title "Daily reminder" \
  "message" \
  --json
```

Scheduling rules:

- Use only one of `--delay-ms`, `--at`, or `--cron`.
- `--cron` requires `--timezone`.

## Chats / Sessions

```bash
cohub -s <spaceId> spaces sessions ls --json
cohub -s <spaceId> spaces sessions create "<title>" --json
cohub -s <spaceId> spaces sessions get <sessionId> --json
cohub -s <spaceId> spaces sessions files <sessionId> --json
cohub -s <spaceId> spaces sessions rename <sessionId> "<new title>"
cohub -s <spaceId> spaces sessions archive <sessionId...>
cohub -s <spaceId> spaces sessions unarchive <sessionId...>
cohub spaces sessions pin <sessionId...>           # only for you; unpin to remove
cohub me sessions --pinned
cohub -s <spaceId> spaces sessions ls --archived   # --all includes archived Chats
```

Use `spaces prompt --session <sessionId>` to send to a Chat.

Archiving hides a Chat for every member and frees its runtime files after a
short grace period. Sending a message to an archived Chat restores it.

Decide what a local Harness waits on in a Chat, as the composer's approval card
does. Deciding needs full access to the Chat:

```bash
cohub -s <spaceId> spaces sessions approvals ls <sessionId>
cohub -s <spaceId> spaces sessions approvals decide <sessionId> <approvalId> accept|accept_for_session|decline
```

## Ask a person

Ask the person whose credentials you use a question in a Chat. Questions take the
`cohub decision` shape (`noul`, `choice`, `score`); every question can also be
answered in their own words.

```bash
cohub ask 'Generating 10 videos costs about $20.' --title "Continue?" \
  -q '{"go":{"type":"choice","instructions":"Generate them now?","criteria":{"go":"Generate","cheaper":"Use a cheaper model","stop":"Stop"}}}'
cohub ask --input request.json --wait
cohub ask ls --all
cohub ask get <askId> --wait
cohub ask answer <askId> go=cheaper --text go="draft quality is fine"
cohub ask answer <askId> --answers answers.json
cohub ask retry <askId>
cohub ask cancel <askId>
```

`--session` picks the Chat (default `$COHUB_SESSION_ID`). Inside an agent's Turn,
`cohub ask` returns at once; the agent ends its Turn or does independent work, and
the answer arrives as a follow-up message that wakes it. `--wait` waits instead
(default 60 seconds, `--timeout-ms` up to 30 minutes inside a Turn); if that Turn
then completes, the answer is not delivered again. An answer that could not
continue (lost access, a hook blocked the held message) stays listed until
`cohub ask retry` or `cohub ask cancel`. Questions stay open 24 hours unless `--expires` (up to `7d`)
says otherwise; a Chat holds up to 20 open. Only the person asked can answer, never
an agent or App. A Turn started by a channel message cannot ask. `cohub spaces ask`
is the same command. When a prompt hook asks before sending, `prompt` prints the
`cohub ask answer` command that sends the held message.

Read a reply aloud with the configured voice (see
[speech](../../docs/speech.md)). The command waits for the audio and prints one
URL per segment; `--no-wait` returns at once:

```bash
cohub -s <spaceId> spaces sessions turns speak <sessionId> <turnId>
```

Fork a Chat from any settled turn, whichever runtime ran it. The new Chat keeps
the history up to that turn, and `prompt --session <id>` continues it on the same
harness and model, as the web composer does:

```bash
cohub -s <spaceId> spaces sessions turns fork <sessionId> <turnId> [--title <title>]
```

## Space turns

List recent turns across all visible Sessions in a Space:

```bash
cohub -s <spaceId> spaces turns ls
cohub -s <spaceId> spaces turns ls --author others --limit 50 --json
cohub -s <spaceId> spaces turns ls --session <sessionId>
cohub -s <spaceId> spaces turns intermediate <sessionId> <turnId>
cohub -s <spaceId> spaces turns intermediate <sessionId> <turnId> --json
```

When `--session` is provided, the CLI uses the same full turn endpoint as the
Web session view. Intermediate messages are read from the turn's CDN archive;
`--json` returns the archive without reducing its content blocks.

Use `pageInfo.nextCursor` with `--cursor` to load older pages. Use a previous
`snapshotCursor` with `--after` and an explicit `--before` boundary to query
newer turns:

```bash
cohub -s <spaceId> spaces turns ls --cursor <nextCursor> --json
cohub -s <spaceId> spaces turns ls --after <snapshotCursor> --before <snapshotAt> --json
```

## Space activity

One-shot overview of a Space: usage summary, per-user contributors, top
models, and most viewed Apps. Cost figures require space-management access.

```bash
cohub -s <spaceId> spaces activity
cohub -s <spaceId> spaces activity 7
cohub -s <spaceId> spaces activity 365 --json
```

## Space wallet

```bash
cohub -s <spaceId> spaces wallet balance
cohub -s <spaceId> spaces wallet funding
cohub -s <spaceId> spaces wallet transfer 50
cohub -s <spaceId> spaces wallet transfer-status <requestId>
cohub -s <spaceId> spaces wallet recharge <productKey>
cohub -s <spaceId> spaces wallet confirm <orderId>
cohub -s <spaceId> spaces wallet public-funding on
cohub -s <spaceId> spaces wallet activity --json
```

`transfer` moves paid personal balance (whole USD) into the wallet;
`recharge` prints a payment URL for a funding tier. Request IDs are generated
automatically; when a result is uncertain the CLI prints a retry command with
`--request-id` that continues the same transfer or order. Viewers of the Space
can always fund it; with public funding on, anyone signed in can. Funding does
not grant access, and wallet funds cannot be withdrawn. Transfers require a
personal session, not an agent execution token.

## Boards

A Board is one JSON document with three parts — `board` settings, an `items` map,
and an `animations` map. Board targets accept a Board ID or a `.board` path. Every
command supports `-h`, and the global `--json` makes the output machine-readable:

```bash
cohub boards -h
cohub -s <spaceId> boards get boards/plan.board --json
cohub -s <spaceId> boards get <boardId> --only items
cohub -s <spaceId> boards get <boardId> --only board
cohub -s <spaceId> boards schema
cohub -s <spaceId> boards history <boardId> --json
cohub -s <spaceId> boards watch <boardId> --json
cohub -s <spaceId> boards play <boardId> reveal --preroll
cohub -s <spaceId> boards viewers <boardId>
```

Use the filters so a large Board is not read whole:

```bash
cohub -s <spaceId> boards get <boardId> --items title,note
cohub -s <spaceId> boards get <boardId> --within s1
cohub -s <spaceId> boards get <boardId> --rect 0,0,960,540
cohub -s <spaceId> boards get <boardId> --since 12   # only the changes after version 12
```

Start from an example and write it with `apply`, a JSON Merge Patch where fields
merge, `null` deletes, and unmentioned fields stay:

```bash
cohub boards examples diagram > seed.json
cohub -s <spaceId> boards create boards/plan.board --title "Plan" -i seed.json

cohub -s <spaceId> boards apply <boardId> '{"items":{"title":{"props":{"text":"Updated"}}}}'
cohub -s <spaceId> boards apply <boardId> -i changes.json
```

Group a whole change into one patch so it lands as one version. `--replace` makes
the document equal to the patch instead of merging, and needs `--base-version` on a
Board that has items; `--cascade` also deletes
children and the tracks targeting a deleted item:

```bash
cohub -s <spaceId> boards apply <boardId> -i changes.json --dry-run
cohub -s <spaceId> boards apply <boardId> -i changes.json --base-version 12 --mutation-id deploy-1
```

Use `--base-version` and `--mutation-id` for controlled, retry-safe scripts, and
`--dry-run` to validate without writing. `boards preset` prints a preset motion as
tracks — an apply-ready patch with `--animation`, bare tracks without it:

```bash
cohub -s <spaceId> boards preset rise --targets a,b --animation intro | cohub boards apply <boardId> -i -
cohub -s <spaceId> boards preset float --targets ship > idle-tracks.json
```

Playback commands sit on `boards` directly:

```bash
cohub -s <spaceId> boards play <boardId> <animationId> --at 2.5s
cohub -s <spaceId> boards seek <boardId> 12.5s
cohub -s <spaceId> boards stop <boardId>
```

## Search

Search Spaces, Chats, and prior turns:

```bash
cohub search "query"
cohub search "query" --limit 20 --json
```

## Models and multimodal generation

`models ls` prints each LLM's per-million-token cost (`$3 /M input · $15 /M output`, with cache rates when declared) and hides models marked `hidden`. `models ls --model-type multimodal` prints each model's unit price (`$0.04 / image`, `$0.10–$0.50 / second`); use `--json` for the raw `pricing` object (`unit`, `amount` or `min`/`max`, optional `note`).

```bash
cohub models ls --json
cohub models ls --model-type multimodal --json
cohub models show <model>
cohub models show <model> --json

cohub generate "a calm lake at sunrise" \
  --model <model> \
  --output output.png \
  --json

cohub generate "restyle this image" \
  --model <model> \
  --image ./input.png \
  --param size=1024x1024 \
  --json

cohub generate "smoothly transition from the first frame to the last frame" \
  --model seedance-2-0-fast \
  --image first_frame=https://example.com/first.png \
  --image last_frame=https://example.com/last.png

cohub generate "keep the character identity from all reference images" \
  --model seedance-2-0-fast \
  --image reference_image=https://example.com/reference-1.png \
  --image reference_image=https://example.com/reference-2.png

cohub generate "Lip-sync to this spoken take" \
  --model seedance-2-0-fast \
  --image reference_image=https://example.com/portrait.png \
  --audio reference_audio=https://example.com/speech.mp3

cohub generate -m song2 --text "prompt=upbeat synthwave" --text "lyrics=[Verse] Neon lights" --param seed=42

cohub generate -m meshy --param operation=animation --param action_id=92 \
  --3d https://assets.meshy.ai/.../rigged.glb

cohub generate "a calm lake" \
  --model <model> \
  --async

cohub generate "a calm lake" --model seedance-2-0 --param duration=10 --estimate

cohub tasks get <taskRunId> --json
```

Supported inputs:

```bash
--text <role>=<text>
--image <path-or-url>
--image first_frame=<path-or-url>
--image last_frame=<path-or-url>
--image reference_image=<path-or-url>
--video <path-or-url>
--video reference_video=<path-or-url>
--audio <path-or-url>
--audio reference_audio=<path-or-url>
--3d <path-or-url>
--3d motion=<path-or-url>
```

Role-qualified values add `meta.role` to that content block. Text roles come from the model's text inputs (`cohub models show <model>`); repeat `--text <role>=<text>` for each text block. Repeat `--image reference_image=...` for multiple reference images. Seedance role-qualified media should use public URL inputs. Do not mix first/last frame roles with reference roles (`reference_image`, `reference_video`, `reference_audio`) in one request. A `--3d` URL from one of your generations in the last 3 days keeps that task's provider meta, which Meshy `animation` (rigging output, optional `motion=` clip) and `text-to-3d-refine` need; a downloaded local file does not.

Pass generation parameters with `--param key=value` or `--parameters '<json>'`.

## Files

```bash
cohub -s <spaceId> spaces files ls [path] --json
cohub -s <spaceId> spaces files cat <path>
cohub -s <spaceId> spaces files cat <path> > <local-file>
cohub -s <spaceId> spaces files write <path> -c "<content>"
cohub -s <spaceId> spaces files upload <files...> --dir <dir>
cohub spaces files cp [-r] [-n] [-p] <source>... <destination>
cohub -s <spaceId> spaces files mv <from> <to>
cohub -s <spaceId> spaces files rm <path>
```

`cat` streams raw bytes, so redirecting it saves binary files intact.

`cp` works like `scp` with `cp` semantics: the last path is the destination,
directories need `-r`, existing files are overwritten and directories merged
(`-n` keeps existing files, `-p` keeps modification times). `<space>:<path>`
addresses a Space by id, `username/slug`, or the slug of a Space you own. Bare
paths address the current Space when one is declared with `-s` or
`COHUB_SPACE_ID` (as inside a Cohub sandbox) and local files otherwise;
absolute paths outside `/workspace` are always local:

```bash
cohub spaces files cp -r alice/templates:starter ./starter    # download
cohub spaces files cp report.pdf <spaceId>:inbox/             # upload
cohub -s <spaceId> spaces files cp -r other:docs docs         # Space to Space
```

Copies between Spaces run server-side and never pass file content through the CLI.

`upload` places each file under `--dir`; a directory argument contributes its
contents directly (like `aws s3 cp dir remote:path`), so `upload dist --dir apps/demo`
lands at `apps/demo/index.html`, not `apps/demo/dist/index.html`. Upload adds or
overwrites files; it never deletes existing ones.

Confirm before deleting files or directories.

## Apps

Publish and manage Apps from a Space workspace. Public App URLs require a username and a Space slug.

`apps publish` detects the source from the runtime by default: local CLI runs use local
filesystem paths, while Cohub Sandbox runs use Space workspace paths. Pass
`--source workspace` or `--source local` to override the default explicitly.

```bash
cohub profile update --username <username>
cohub spaces update <spaceId> --slug <space-slug>
cohub -s <spaceId> apps ls --json
cohub apps ls --all --filter mine --json
cohub apps get <appId|url|username/space/app> --json
cohub apps stats <appId|url|username/space/app>
cohub apps download <appId|url|username/space/app> --output <path>
cohub -s <spaceId> apps publish demo --file ./dist/index.html
cohub -s <spaceId> apps publish site --dir ./dist
cohub -s <spaceId> apps publish site --source workspace --dir dist
cohub -s <spaceId> apps publish app --port 3000
cohub apps publish-version <appId>
cohub apps versions <appId> --json
cohub apps rm <appId> --yes
```

Bind a custom domain to a published public App. The binding costs a one-time $5, charged when the domain goes live; `add` prints the CNAME and TXT records to create at the DNS provider:

```bash
cohub apps domains add <app> app.example.com --yes
cohub apps domains ls <app>
cohub apps domains check <app> app.example.com
cohub apps domains rm <app> app.example.com --yes
```

Resolve a published App by public identity:

```bash
cohub apps resolve <appSlug> --owner <username> --space-slug <spaceSlug>
```

Use `--json` for machine-readable output. `apps get`, `apps stats`, and `apps download` also accept `app://<username>/<space>/<app>` mention URIs. `apps stats` reports total, 24-hour, 7-day, and 30-day views with a source breakdown. Download restores newly published file and directory artifacts directly from the CDN with checksum verification. HTML files with companion assets are restored as directory bundles; Board and port apps are not downloadable. The resolve command remains available for explicit slug-based lookup.

Agents can join hosted Rooms and attach realtime events or media:

```bash
cohub rooms join '<invite>'
cohub rooms connect <room-id> --json
cohub rooms rtc <room-id> --channel chat --data-input -
cohub rooms rtc <room-id> --audio speech.pcm --output ./received
```

RTC uses an on-demand Go/Pion helper, with external FFmpeg only when media conversion is needed. Encoded Ogg Opus and VP8 IVF inputs avoid re-encoding. Reception defaults to framed RTP archives; `--receive-format raw` decodes PCM/I420 for models. `--output -` writes binary frames to stdout and status to stderr. Recording is explicit, files are never overwritten, and the default receive quota is 1 GiB. Disconnecting keeps the hosted seat. See [Room RTC helper](../../apps/sandbox/cmd/cohub-rtc/README.md) for local builds, formats, migration details, and release prerequisites.

## Drive the Cohub UI

Show a file or App preview in the Cohub tab that started the current session, and call
methods the App exposes.

```bash
cohub desktop open <appId|url|app://...|username/space/app|file://path>
cohub desktop open file://src/main.ts
cohub desktop open app://alice/studio/launch
cohub desktop open <app-or-file> --call selection.get
cohub desktop open <app> --call board.focus --data '{"nodeId":"n1"}'
cohub desktop open <app> --call report.build --input payload.json --json
cohub desktop open <app> --call picker.choose --reply
cohub desktop get <commandId> --wait
```

`desktop open` accepts `file://` Space-relative paths, `app://` App references, and
bare targets. A bare target checks the current Space for a file first, then
falls back to the same App references as `apps get`. Showing a preview is
idempotent: repeating it re-activates the same tab and refreshes any launch state
carried by the reference. With `--call`, the command waits for the App to announce readiness, invokes the method,
and waits for the App to complete the same UI command with `client.desktop.reportResult()`.
With `--reply`, an agent's Turn does not wait: the command returns at once, and the
outcome, or a timeout after `--timeout-ms`, arrives in the chat as a follow-up
message. Use it when the App waits on a person. `desktop get` reads a command and its
outcome; `--wait` waits for it to settle.

App authors decide what is callable by registering handlers inside the App:

```ts
client.app.surface.handle("image.open", async (input, { commandId }) => {
  openImageStudio(input, commandId);
});
```

An App answers only a Cohub app origin, so a third-party site that embeds it
cannot invoke these methods.

Retrying with the same `--command-id` re-delivers the command rather than
returning a stale pending record, which recovers a dispatch that never reached the
browser. The frontend dedupes by command id, so ordinary redelivery does not run
twice.

Delivery is at-least-once. Deduplication lives in the receiving tab's memory, so a
retry that spans a page reload can run a `--call` method a second time. Prefer
methods that are safe to repeat.

Commands reach only the frontend instance that originated the current session,
resolved from request provenance (`X-Cohub-Source-Client`, propagated into the
Sandbox as `COHUB_SOURCE_CLIENT_ID`). They cannot target another user's browser,
and offer no DOM access or script evaluation. Pass `--client` to address a
specific instance of your own account, and `--command-id` to make retries safe.

## Saves

```bash
cohub -s <spaceId> spaces checkpoints ls --json
cohub -s <spaceId> spaces checkpoints get <checkpointId> --json
cohub -s <spaceId> spaces checkpoints create "<description>" --json
```

## Run commands

```bash
cohub -s <spaceId> run -- git status
cohub -s <spaceId> run --command "pnpm test"
cohub -s <spaceId> run --async --command "pnpm build"
```

Use `run` for one-off shell commands in a Space workspace. Use `--async` to queue and return immediately.

## Tasks

```bash
cohub tasks ls --space <spaceId> --json
cohub tasks get <taskRunId> --json
cohub tasks stop <taskRunId>
```

`stop` ends a background command a Turn started, in the cloud or on the Space's Runtime. Its Task ends as aborted and the model is not woken for it.

Create scheduled sends with `spaces prompt` scheduling flags, not task commands.

## Recurring scheduled prompts

Create recurring scheduled prompts with `spaces prompt --cron ... --timezone ...`.

Manage them with `cron-jobs`:

```bash
cohub cron-jobs ls <spaceId> --json
cohub cron-jobs ls --filter attention --json
cohub cron-jobs runs <cronJobId> --json
cohub cron-jobs toggle <cronJobId> on
cohub cron-jobs toggle <cronJobId> off
cohub cron-jobs delete <cronJobId>
```

Confirm before enabling, disabling, or deleting recurring scheduled prompts.

## Feedback

```bash
cohub feedback "runtime up hangs after sign-in"
cohub feedback "Board export is blurry" -f board.png -f export.log
cohub feedback --runtime-logs "Codex chats stopped syncing"
cat report.md | cohub feedback
```

Sends feedback to the Cohub team. CLI version, OS, environment, account, and `COHUB_*` Space/Chat context are attached; the working directory is not. `--runtime-logs` attaches recent local Runtime diagnostics for the target Space.

## Safety

Confirm before:

- deleting files, directories, or Apps
- creating scheduled or recurring prompts with side effects
- enabling, disabling, or deleting recurring scheduled prompts
- changing access policies, member roles, or membership
