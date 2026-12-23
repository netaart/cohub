# Relay

The relay connects machines to Cohub. A machine's sandboxd dials one WebSocket to it and serves every
Space bound to that machine over it; Cohub's services and browsers reach those Spaces through the relay,
and the Gateway is not involved. File links and downloads go straight to the relay; the API still makes
its own small reads, listings and writes through it. It runs on Cloudflare Workers
(`apps/relay`): one Durable Object per machine, hibernating while nothing flows.

Relay 负责连接机器与 Cohub。机器上的 sandboxd 拨出一条 WebSocket，经它服务绑定到这台机器的所有 Space；
云端服务和浏览器通过 Relay 访问这些 Space，不经过 Gateway。文件链接与下载直连 Relay；API 自己的小文件读取、
列目录和写入仍经由它转发。Relay 运行在 Cloudflare Workers 上，
每台机器一个 Durable Object，空闲时休眠。

```
sandboxd --machine ──WSS /machine──▶ MachineTunnel (Durable Object) ◀── /spaces/:id/files   (browser, API)
                                                                    ◀── /spaces/:id/session (agent, API)
```

The Gateway's `/sandbox/relay` and `/runtime/relay` stay for Runtimes that `runtime up`, the desktop app
and Android start; machine mode does not replace them yet.

## Tokens

The API signs every relay token (HS256 with `RELAY_TOKEN_SECRET`, audience `cohub-relay`); the relay
only verifies them.

| Kind | Claims | Used for |
| --- | --- | --- |
| `machine` | `sub` machine id | `GET /machine` (WebSocket); the API issues it for the machine's credential |
| `preview` | `sub` user, `mid`, `host`, `target` | open one Space binding on the preview host, or one port on its own origin |
| `peer` | `sub` actor, `mid` machine id, `space`, `scope`, `run?` | `/spaces/:space/files`, `/spaces/:space/session`; with an empty `space`, `/machines/:mid/folders`, and with `run`, `/machines/:mid/runs/:run/output` |
| `control` | `sub` machine id | `POST /internal/machines/:id/evict`, `/reconnect`, `/sync` and `/runs`, from the API |

Scopes: `files:read` (GET/HEAD `/files`), `files:write` (PUT `/files`), `session` (the agent-sandbox
protocol over a WebSocket), `folders:read` (GET `/machines/:mid/folders`: the folders the machine allows,
or with `?path=` the non-hidden subfolders of one; only a token whose `space` is empty reaches it, and
such a token opens no Space), `runs:read` (GET `/machines/:mid/runs/:run/output`: a run's output, streamed
from the machine; see [Machines](machines.md#runs)). A peer sends its token as `Authorization: Bearer`, or as `?token=` where it
cannot set headers (`<video src>`). The relay checks the token, its Space and its scope, forwards only
range and conditional headers, and the machine checks the scope again. The session path carries
`process.*` and `rtc.*`, which the loopback API refuses; only the API and the agent hold that scope.

A peer token may also carry `path`, and with it `version` (the `readVersion` of `fs.stat`). Such a token
opens only that file, and a read fails with `412` once the file is no longer that version, so a link never
splices two versions. File requests stay inside the workspace: the mounts (platform, user and Mod
skills) are reachable only in a session. The API hands these out as a machine Space's file links and
redirects its downloads to them, so those bytes skip the API.

A file response keeps only the machine's content, range and validator headers. The relay adds
`content-security-policy: sandbox`, `nosniff`, `no-store`, `referrer-policy: no-referrer` and
`content-disposition` (inline only for audio and video without `download=1`), and allows any origin,
since the link itself is the credential.

## Previews and machine tools

See [Relay deployment](../deploy/relay/README.md) for the Actions workflow.
Route `RELAY_URL`, port previews and `/m/*` of the preview host to this Worker over HTTPS. Port previews sit
beside the relay under six random characters, such as `k3f9a2-relay.example.org` for `relay.example.org`:
set the Worker's `RELAY_HOST` and route `*-relay.example.org/*`, and `*.example.org` DNS and TLS cover both.
Use a dedicated domain that does not receive parent-domain application cookies. A workers.dev URL alone is
not sufficient. Locally they are `k3f9a2.localhost` on the relay's port. Include the preview host in any
embedding CSP.

Every Space preview starts at the API, `<preview host>/s/:spaceId/<path>`, which checks the preview session.
The API serves cloud Spaces itself; their previews never reach the relay. For a Space a machine serves, it
redirects to `/m/:spaceId/<path>` on the same host with a `__cohub_relay` token. The Worker answers there
(`PREVIEW_HOST`), keeps the token in an HttpOnly cookie scoped to that path, and HTML, scripts and Range
requests then go directly through the tunnel. The machine checks the binding on every request. Without a
usable token the Worker redirects back to `/s/`, where the API decides again; a token refused as soon as it
was given leaves the API to serve the file, so the two never redirect in circles.

Set `RELAY_PREVIEW_HOST` on the API to the preview host whose `/m/*` reaches the Worker. On any other preview
host, or when it is unset, the API serves machine Spaces itself.

Owners can list allowed ports (`ports:read`) and open each at the root of its own origin, which stays the
same for a machine's port, so an app keeps its cookies and storage. Its link works until the port is closed,
for anyone who has it, so keep it private. The browser that opens it keeps it in a cookie
(`__Host-cohub-preview`, at most 400 days) that the relay never passes on.

The link carries a random key that the machine makes for the port, keeps in `machine.json` (`portKeys`) and
checks on every request. Closing the port deletes the key, so opening it again gives a new link and the old one
stays closed. A machine whose sandboxd has no port keys gets links that work for 10 minutes.

A port is a plain reverse proxy: any method, header, cookie, body and response, streamed and still encoded,
and WebSockets with their subprotocol. The machine checks its allowlist on every request, dials the loopback
address (127.0.0.1, then ::1) and closes what is open on a port once it is no longer allowed. A body can be as
large as the Cloudflare plan takes, and a response must start within 120 seconds.

- The local server sees `Host: localhost:<port>`, the page's own `Origin` and `Referer` changed to match, and
  the public host in `X-Forwarded-Host`, `X-Forwarded-Proto` and `X-Forwarded-For`. A framework that compares
  `Origin` with `X-Forwarded-Host` instead of `Host` (Next.js Server Actions) needs the public host in its allowed origins.
- The port cookie goes along with every request, so unsafe methods and WebSockets are only taken from the
  port's own pages (`Sec-Fetch-Site`, or `Origin` without it).
- `Set-Cookie` loses its `Domain`, and `Clear-Site-Data` and `Alt-Svc` are dropped: they would reach the other
  hosts beside this one.
File transfers use a 60-second ticket for one path and method (`transfer:read` or `transfer:write`).
Changing what a machine allows (`settings:write`, POST `/machines/:mid/settings`) and listing any of its folders
(`folders:browse`) are the API's to ask, for the machine's owner only.

Screen capture and input have separate 30-second tickets (`display:read`, `display:input`) and require
local consent. These endpoints do not use the preview cookie or relay file links.

## Frames

The protocol is alma-relay's protocol 3 (`packages/protocol/src/relay`, fixtures in
`packages/protocol/fixtures/relay.json`, which the Go and TypeScript tests both run). JSON text frames
carry heads and control; binary frames `[kind u8][idLen u8][id][payload]` carry bytes:
`1` response chunk, `2` request body, `3` socket binary, `4` socket text. Every stream names its Space.

| Direction | Frame |
| --- | --- |
| relay → machine | `registered {proto, window}` on connect |
| relay → machine | `hreq {id, space, scope, method, path, headers, stream?, pin?}`, body chunks, `hreqend`, `hcancel` |
| machine → relay | `hres {id, status, headers}`, response chunks, `hend` / `herr`, `hack {id, n}` |
| relay → machine | `wopen {id, space, scope, path, headers?}`; `wopened {protocol?}` / `werr` back; socket frames and `wclose` both ways. Without a `space` it opens a port's WebSocket |
| relay → machine | `ack {id, n}` |
| relay → machine | `sync`: fetch the Spaces to serve again |
| relay → machine | `runs`: sync runs with the API now |
| machine → relay | `serving {spaces: [{spaceId, error?}]}` after each fetch |
| machine → relay | `events {events: [{space, type, payload}]}`: watcher batches, at most one frame per 500 ms |

Flow control: the machine keeps at most `window` (1 MiB) unacknowledged bytes per stream; the relay
acknowledges response bytes as the peer's response stream drains them and socket bytes as it hands
them on, so a slow reader holds back only its own stream. Request bodies go at most 4 MiB ahead of the
machine's `hack`s. Cloudflare buffers a whole upload before the Worker runs and caps its size by plan,
so large uploads keep the presigned `/fs/uploads` path.

A session message can be at most 32 MiB, the largest a Durable Object accepts (the Gateway allows 50 MB).

Keepalive is the WebSocket protocol ping, which Cloudflare answers without waking the object; an attached
session's own 5-second `sandbox.heartbeat` does wake it. A newer machine connection replaces the old one
(close `4000`). sandboxd stops redialing after `4000`, and after `4403`, reserved for a revoked machine.

## Machines

A machine pairs once (see [machines.md](machines.md)) and keeps a credential in
`~/.config/cohub/machine.json`; the API stores only its SHA-256.

```bash
cohub-sandboxd --machine --config ~/.config/cohub/machine.json
```

```json
{ "apiUrl": "https://api.cohub.live", "machineId": "…", "name": "studio", "credential": "chm_…" }
```

sandboxd trades the credential (header `x-machine-credential`) for a 10-minute machine token at
`POST /api/machines/token` before each dial, which also names the relay. Once connected it fetches its
Spaces from `GET /api/machines/spaces`, serves each folder with its own fence, file watcher, processes and
mounts, and answers `serving`. It fetches again on `sync`, which the API sends when a Space is bound or
unbound. The screen and ports belong to the machine, so no Space shares a physical display or watches
ports. A `401` from the API means the machine was removed: sandboxd exits with code 3.

The relay reports each machine connection to the API (`POST /api/machines/relay/connected`, `serving`,
`events`, `disconnected`), signing a one-minute token with audience `cohub-relay-callback` in `x-relay-token`; the
API refuses relay tokens there. Every report names the relay's connection id, and the API ignores one for
a connection it no longer knows, since a replaced socket closes after its successor connected. Reports
from one object are sent in order and retried on a `5xx`. A `404` to `connected` means the machine was
removed, and the relay closes it with `4403`; removing a machine also asks the relay to `evict` it.

A Space a machine serves keeps `provider = 'local'` with `machine_id` and `machine_root` set. The API
marks it `ready` for `serving` reports and `stopped` on disconnect, and the agent and API reach it at
`/spaces/:id/session` on the configured relay, never at an address stored on the row. The Gateway path
refuses a Space a machine serves.

As with the Gateway, a Space's file watcher batches go to Cohub, not to attached sessions: sandboxd sends
them in `events` frames, and the API publishes `space.fs.changed` and runs Space hooks for the Spaces bound
to that machine. A Space with more than 500 batches waiting sends a resync instead, and every Space resyncs
after a reconnect, since changes made while offline never arrived.

## Development

```bash
pnpm --filter @cohub/relay dev        # wrangler dev; set RELAY_TOKEN_SECRET and API_URL in .dev.vars
pnpm --filter @cohub/relay test       # builds sandboxd and runs it against the relay in workerd
go test ./tunnel/                     # in apps/sandbox
```

Release the relay before the sandboxd that dials it, and that sandboxd before the CLI pin.
