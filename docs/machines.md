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
cohub machine up                 # pair this computer (signed in), then serve its Spaces; -d for background
cohub machine pair               # a code for a computer that is not signed in…
cohub machine up --pair <code>   # …which pairs it there
cohub machine serve [dir]        # serve a folder as a new local Space (-s for an existing one)
cohub machine unserve [dir]      # stop; the Space stays, offline
cohub machine                    # your machines, their Spaces, and machines shared with you
cohub machine status | down | rename <name> <new> | rm <name>
```

The credential lives in `~/.config/cohub/machine.json` (mode 600), one per Cohub endpoint, beside the
CLI's sign-in. `up` runs sandboxd in machine mode; set `COHUB_SANDBOXD_BIN` to use a local build.
`serve` reuses the Space a folder was linked to by `cohub runtime up`. Pairing asks first, since Cohub's
agents then run commands as this computer's user; `--yes` skips the question.

The machine decides what it serves. `machine.json` keeps `roots`, the folders its user allowed:
`cohub machine serve <dir>` on the computer adds that folder, `allow <dir>` (or `up --allow-root <dir>`)
adds one ahead of a remote `serve -m`, `disallow <dir>` removes one, and `status` lists them. sandboxd re-reads the list whenever the file changes and reports any Space
outside it as an error, without saying whether the path exists. The list gates what is served, not what
commands reach: they run as the user, unconfined.

## API

| Route | Who | Does |
| --- | --- | --- |
| `GET /api/me/machines` | user | `{ machines, shared }` with each machine's Spaces and grants |
| `POST /api/me/machines/pairings` | user | a pairing code |
| `PATCH /api/me/machines/:name` `{ name }` | owner | rename |
| `DELETE /api/me/machines/:name` | owner | forget it: its Spaces stay, unbound and offline, and the relay drops it |
| `PUT /api/me/machines/:name/spaces/:spaceId` `{ root }` | owner | serve a local Space the user owns from an absolute folder, or `@runs` |
| `GET /api/me/machines/:name/folders?path=` | owner | the folders the machine allows, or the subfolders of one, read through the relay |
| `POST /api/me/machines/:name/runs` `{ command }` | owner | queue a command in a new folder of the machine's runs Space: `{ spaceId, taskRunId, cwd }` |
| `DELETE /api/me/machines/:name/spaces/:spaceId` | owner | stop serving it |
| `POST /api/machines/enroll` | anyone with a code | pair |
| `POST /api/machines/token` | machine | a 10-minute relay token and the relay URL |
| `GET /api/machines/spaces` | machine | `{ spaces: [{ spaceId, root }] }` to serve |

`@runs` is the root of a machine's runs Space: a folder sandboxd keeps in its own cache
(`~/.cache/cohub/machine/runs` on Linux), so it needs no allowing. `cohub run -m <machine>` serves a
local Space named `<machine> runs` from it on first use, then each run creates a folder there through
the relay and queues the usual run-command task with that folder as its working directory.

A machine authenticates with `x-machine-credential`, never `Authorization`. One folder serves at most one
Space on a machine, and a Space a local Runtime serves (`cohub runtime up`) cannot be bound until that
Runtime stops. While its owner's account is deactivated, a machine gets no relay token and the relay
asks it to reconnect, so it waits and resumes on its own if the account returns. Changes publish `machines.changed` with the user's lists to the owner and the users
the machine is shared with.

A Space's status follows its machine: `serving` once the machine reports it serves it, `error` when it
could not open the folder, `offline` otherwise. Its sandbox row stays `provider = 'local'`, so the API's
file routes and the agent's tools work unchanged; only the transport is the relay.
