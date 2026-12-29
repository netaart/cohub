# Machines

A machine is a computer a user paired with Cohub. Its sandboxd serves Spaces from folders on it, through
the [relay](relay.md): Cohub's agent runs in the cloud and works in those folders, and the web opens their
files, without the machine accepting any inbound connection.

机器是用户与 Cohub 配对的一台电脑。它的 sandboxd 经 [Relay](relay.md) 从本机文件夹提供 Space：Cohub 的 Agent
在云端运行、在这些文件夹里工作，网页直接打开其中的文件，机器无需接受任何入站连接。

## Pairing

1. A signed-in user asks for a pairing code: `POST /api/me/machines/pairings` →
   `{ code: "ABCD-EFGH-JKMN", expiresAt }`. A code works once, within 10 minutes.
2. The machine enrolls with it, unauthenticated: `POST /api/machines/enroll { code, hostname, os, arch,
   version? }` → `{ machine: { id, name }, credential: "chm_…" }`. The credential is shown only here and
   the API keeps its SHA-256.
3. The machine's name comes from its hostname (`Dev-Box.local` → `dev-box`), with `-2`, `-3`… when the
   owner already has one; the owner may rename it. Names are 1–63 lowercase letters, digits and dashes.

## CLI

```bash
cohub machine up                 # pair this computer (signed in) and keep it serving, also after a restart
cohub machine pair               # a code for a computer that is not signed in…
cohub machine up --pair <code>   # …which pairs it there
cohub machine serve [dir]        # serve a folder as a new local Space (-s for an existing one)
cohub machine unserve [dir]      # stop; the Space stays, offline
cohub machine                    # your machines, their Spaces, and machines shared with you
cohub run -m <name> -- <command>    # run a command on it and stream its output; --async returns its Task Run
cohub machine share <name> <user>  # let a user serve their Spaces from it and run commands on it
cohub machine unshare <name> <user> | leave <owner>/<name>
cohub machine logs [-f]          # what sandboxd logged on this computer
cohub machine status | down | rename <name> <new> | rm <name>
```

The credential lives in `~/.config/cohub/machine.json` (mode 600), one per Cohub endpoint, beside the
CLI's sign-in. `up` pairs, installs the login service and returns once it serves. Where a service cannot be
installed it runs a plain background process, as `-d` does; `--foreground` stays in the terminal. The service
runs the sandboxd its CLI pins when it starts; set `COHUB_SANDBOXD_BIN` to use a local build.
`serve` reuses the Space a folder was linked to by `cohub runtime up`. Pairing asks first, since Cohub's
agents then run commands as this computer's user; `--yes` skips the question.

The machine decides what it serves. `machine.json` keeps `roots`, the folders its user allowed:
`cohub machine serve <dir>` on the computer adds that folder, `allow <dir>` (or `up --allow-root <dir>`)
adds one ahead of time, `disallow <dir>` removes one, and `status` lists them. Its owner may also add a folder
or a port from elsewhere, and does so by serving a folder: the API asks sandboxd over the relay
(`settings:write`), which edits the same file. That grants nothing new, since the owner's commands could edit
it already; grantees and agents cannot ask. sandboxd re-reads the list whenever the file changes and reports any Space
outside it as an error, without saying whether the path exists. The list gates what is served, not what
commands reach: they run as the user, unconfined.

## API

| Route | Who | Does |
| --- | --- | --- |
| `GET /api/me/machines` | user | `{ machines, shared }`: theirs with every Space and recent run on them and their grants; shared ones as `<owner>/<name>` with the user's own Spaces and runs on them |
| `GET /api/me/machines/discover` | user, authorized Chat agent | machine names and availability only |
| `POST /api/me/machines/:name/transfer` `{ path, method, machineId? }` | owner, grantee, authorized agent | a single-path `GET` or create-only `PUT` ticket for the relay |
| `GET /api/me/machines/:name/ports` | owner | the public addresses of its allowed ports, each its own origin |
| `PUT`, `DELETE /api/me/machines/:name/ports/:port` | owner | allow a port, or stop allowing it: the ports left |
| `POST /api/me/machines/:name/display/:action` | owner | ticket for a `snapshot`, `input` or the `live` screen, subject to a local grant |
| `POST /api/me/machines/pairings` | user | a pairing code |
| `PATCH /api/me/machines/:name` `{ name }` | owner | rename |
| `DELETE /api/me/machines/:name` | owner | forget it: its Spaces stay, unbound and offline, and the relay drops it |
| `POST /api/me/machines/:name/grants` `{ username }` | owner | share it; the grantee gets a `mention` notification with `machine` set |
| `DELETE /api/me/machines/:name/grants/:userId` | owner | stop sharing; the grantee's Spaces on it stay, unbound and offline |
| `DELETE /api/me/machines/shared/:owner%2F:name` | grantee | leave it; their Spaces on it stay, unbound and offline |
| `PUT /api/me/machines/:name/spaces/:spaceId` `{ root }` | owner, grantee | serve a local Space the user owns from an absolute folder; the owner allows the folder by this |
| `GET /api/me/machines/:name/folders?path=` | owner, grantee | the folders the machine allows, or the subfolders of one, read through the relay; with `all=true`, any folder, for the owner only |
| `PUT /api/me/machines/:name/folders` `{ path }` | owner | allow a folder: `{ path }` with its links resolved |
| `POST /api/me/machines/:name/runs` `{ command, wake? }` | owner, grantee | run a command on it: `{ taskRunId }` |
| `GET /api/me/machines/runs/:taskRunId/output` | owner, the run's user | a 10-minute link to the run's output on the machine |
| `DELETE /api/me/machines/:name/spaces/:spaceId` | owner, grantee | stop serving it: the owner any Space on the machine, a grantee their own |
| `POST /api/machines/enroll` | anyone with a code | pair |
| `POST /api/machines/token` | machine | a 10-minute relay token and the relay URL |
| `GET /api/machines/spaces` | machine | `{ spaces: [{ spaceId, root }] }` to serve |
| `POST /api/machines/spaces/:spaceId/runtime-token` | machine | a 10-minute token that runs the local Harnesses of one Space it serves for its owner |
| `POST /api/machines/runs/sync` `{ running, ended }` | machine | report its runs: `{ start, stop }` |

Under `/api/me/machines`, `:name` is one of the user's machines, or `<owner username>/<name>` (with
the slash encoded) for one shared with them.

A machine authenticates with `x-machine-credential`, never `Authorization`. One folder serves at most one
Space on a machine, and a Space a local Runtime serves (`cohub runtime up`) cannot be bound until that
Runtime stops. While its owner's account is deactivated, a machine is refused: sandboxd stops with exit code 3,
and after the account is restored the owner runs `cohub machine up` again. Changes publish `machines.changed` with the user's lists to the owner and the users
the machine is shared with.

A Space's status follows its machine: `serving` once the machine reports it serves it, `error` when it
could not open the folder, `offline` otherwise. Its sandbox row stays `provider = 'local'`, so the API's
file routes and the agent's tools work unchanged; only the transport is the relay.

## Local Harnesses

A Space on a machine is a local Space: Claude Code, Codex, Pi and the others run in it as they do under
`cohub runtime up`. Beside sandboxd, the CLI runs one Runtime worker for each Space sandboxd serves, which
registers the installed Harnesses with the Gateway (`/runtime/relay`). Files and terminals stay on the relay.
The workers follow what sandboxd serves and end with it; `cohub machine logs` shows them.

A worker signs in with a `runtime-token`, not the account of whoever is signed in on the computer. The token
names the Space and its binding, so serving the Space elsewhere ends it. It has `sandbox.manage` and
`session.view` on that Space, on the routes a Runtime needs, and cannot open the Space's files connection.
Unbinding a Space also ends its Harness connection.

Only the owner's own Spaces get local Harnesses, since they use the logins and quota of the user the machine
runs as. A grantee's Spaces run the Cohub Harness, as do those of a machine whose CLI predates this.

For each owner Space, the worker watches local Harness transcripts and backfills missing chats on
startup, regardless of how the folder was served. Nested Space roots are excluded. Sync status travels
with the Runtime registration; a manual `POST /api/spaces/:id/runtime/chats/import` sends an optional
`harness` and `nativeSessionId` to that connection, not a directory or a command. Acknowledgement means
the request was published, not that import finished. Inspect `machine.chatSync` on the Runtime status.

## Machine tools

`cohub machine ls` (`client.machines.discover`) lets an eligible Chat agent choose an online machine without
reading grants, folders or command history. Library → Machines starts commands on owned and shared machines.
`cohub machine cp` (`upload`, `download`) transfers one regular file through the relay, without needing a Space.
Allowed roots apply in both directions. Uploads publish only after checking the size, without replacing a file.

Owners open ports to the internet as through any tunnel (`allowPort`, `ports`; see [relay.md](relay.md)), and may take primary-screen snapshots, click and
type (`displaySnapshot`, `displayInput`), or watch and steer it live (`connectDisplay`; see
[relay.md](relay.md#a-live-screen)). Pairing turns the screen on, unless with `--no-display` or from a
Chat's command; it is recorded in `machine.json.display.json` beside the pairing it belongs to, and only
`display enable` / `disable` on the computer change it. These controls gate the tools, not unconfined shell
commands. See the [user guide](product/en/workspace/machines.md).

## Runs

A run is a command run on a machine, the way a self-hosted CI runner takes a job. The API records it
as a `run_command` Task Run (`jobId` `machine:<id>`, with a `machine_runs` row) and asks the relay to
send the machine a `runs` frame. sandboxd then syncs: it reports the runs it has and those that ended,
and the API answers what to start and stop. sandboxd also syncs every 2 minutes and on each connect,
so nothing waits on the frame.

sandboxd runs each command with `bash -lc` (Git Bash on Windows; `sh -c` fallback on Unix) in the home
folder of the user it runs as, as that user. `PATH` comes from the bash login files, not from zsh's or an
interactive `.bashrc`. Commands run unconfined, with no time limit. It writes the whole output to a log in its cache
(`~/.cache/cohub/machine/runs/<id>.log` on Linux, the last 100 runs, up to 1 GiB each) and reports the
end with its exit code and the last 64 KiB of output, which the Task Run keeps. The output never passes
through the API: `GET /machines/:machineId/runs/:runId/output?offset=` on the relay streams the log from
the machine, with a peer token pinned to the run, and follows it while the run lasts. Its
`x-cohub-run-state` header says whether the run had already ended. A quiet stream ends after 50 seconds
and readers ask again from their offset.

A run outlives whoever started it: the CLI, the Chat, the relay connection, and API or agent deploys.
sandboxd keeps an ended run's record until the API has it, so an end survives a sandboxd restart. A
restart does lose the running commands, and the next sync records them as `aborted`, as it does runs
the machine did not pick up within 10 minutes. Stopping a run (`POST /api/tasks/:id/stop`, `cohub tasks
stop`) ends a pending one at once and has sandboxd stop a running one on its next sync.

A run started from a Chat belongs to that Chat's Space and shows among its Task Runs. With `wake`
(`cohub run -m --async` from an agent), the Chat hears when it ends, unless the user stopped it. Only
users, and agents acting for their own user, start runs; Apps, viewers and scoped tokens cannot.

## Sharing

An owner shares a machine by username, as with BYOK providers; it needs the owner's username, since
grantees address the machine as `<owner username>/<name>`. A grantee may list the folders it allows,
serve their own local Spaces from them, and run commands on it. They cannot rename, remove or share
it. The owner sees every Space on the machine with whose it is, and may stop serving any of them.

Commands from a grantee, run directly or from their Spaces, run as the user the machine runs as, like a local Runtime's
collaborators: with that user's access to all of its files, not only the allowed folders, including that
user's Cohub sign-in and the machine's config. Anyone a grantee lets prompt in their Spaces can reach the
machine through the agent. Sharing asks the owner to confirm this (`--yes` skips it in the CLI), and
sandboxd strips Cohub token variables from the environment of the commands it runs. Ending a grant, by the owner or the grantee,
unbinds the grantee's Spaces from the machine, where they stay offline, and stops their runs on it.
Removing a machine ends its grants and stops its runs. The owner sees everyone's runs on the machine and
may stop any of them; a grantee sees and stops their own.
