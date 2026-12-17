# Relay

The relay connects machines to Cohub. A machine's sandboxd dials one WebSocket to it and serves every
Space bound to that machine over it; Cohub's services and browsers reach those Spaces through the relay,
so file bytes never pass through the API or the Gateway. It runs on Cloudflare Workers
(`apps/relay`): one Durable Object per machine, hibernating while nothing flows.

Relay 负责连接机器与 Cohub。机器上的 sandboxd 拨出一条 WebSocket，经它服务绑定到这台机器的所有 Space；
云端服务和浏览器通过 Relay 访问这些 Space，文件字节不经过 API 与 Gateway。Relay 运行在 Cloudflare Workers 上，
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
| `machine` | `sub` machine id | `GET /machine` (WebSocket) |
| `peer` | `sub` actor, `mid` machine id, `space`, `scope` | `/spaces/:space/files`, `/spaces/:space/session` |

Scopes: `files:read` (GET/HEAD `/files`), `files:write` (PUT `/files`), `session` (the agent-sandbox
protocol over a WebSocket). A peer sends its token as `Authorization: Bearer`, or as `?token=` where it
cannot set headers (`<video src>`). The relay checks the token, its Space and its scope, forwards only
range and conditional headers, and the machine checks the scope again. The session path carries
`process.*` and `rtc.*`, which the loopback API refuses; only the API grants that scope.

A peer token may also carry `path`, and with it `version` (the `readVersion` of `fs.stat`). Such a token
opens only that file, and a read fails with `412` once the file is no longer that version, so a link never
splices two versions. File requests stay inside the workspace: the mounts (platform, user and Mod
skills) are reachable only in a session.

## Frames

The protocol is alma-relay's protocol 3 (`packages/protocol/src/relay`, fixtures in
`packages/protocol/fixtures/relay.json`, which the Go and TypeScript tests both run). JSON text frames
carry heads and control; binary frames `[kind u8][idLen u8][id][payload]` carry bytes:
`1` response chunk, `2` request body, `3` socket binary, `4` socket text. Every stream names its Space.

| Direction | Frame |
| --- | --- |
| relay → machine | `registered {proto, window}` on connect |
| relay → machine | `hreq {id, space, scope, method, path, headers, stream?}`, body chunks, `hreqend`, `hcancel` |
| machine → relay | `hres {id, status, headers}`, response chunks, `hend` / `herr`, `hack {id, n}` |
| relay → machine | `wopen {id, space, scope, path}`; `wopened` / `werr` back; socket frames and `wclose` both ways |
| relay → machine | `ack {id, n}` |

Flow control: the machine keeps at most `window` (1 MiB) unacknowledged bytes per stream; the relay
acknowledges response bytes as the peer's response stream drains them and socket bytes as it hands
them on, so a slow reader holds back only its own stream. Request bodies go at most 4 MiB ahead of the
machine's `hack`s. Cloudflare buffers a whole upload before the Worker runs and caps its size by plan,
so large uploads keep the presigned `/fs/uploads` path.

A session message can be at most 32 MiB, the largest a Durable Object accepts (the Gateway allows 50 MB).

Keepalive is the WebSocket protocol ping, which Cloudflare answers without waking the object; an attached
session's own 5-second `sandbox.heartbeat` does wake it. A newer machine connection replaces the old one
(close `4000`). sandboxd stops redialing after `4000`, and after `4403`, reserved for a revoked machine.

## Machine mode

```bash
COHUB_RELAY_TOKEN=<machine token> cohub-sandboxd --machine --config ~/.config/cohub/machine.json
```

```json
{ "relayUrl": "wss://relay.cohub.live/machine", "spaces": [{ "spaceId": "…", "root": "/path/to/folder" }] }
```

One sandboxd serves each listed Space with its own fence, file watcher, processes and mounts. The screen
and ports belong to the machine, so machine mode shares no physical display and watches no ports.

Not yet: pairing and machine credentials (sandboxd reads a token from `COHUB_RELAY_TOKEN` and does not
refresh it), the API minting peer tokens and reporting a Space ready at a relay endpoint, a route for
`fs.changed` and other watcher events to the web (they reach attached sessions only), revocation, and CORS
for browser requests.

## Development

```bash
pnpm --filter @cohub/relay dev        # wrangler dev; set RELAY_TOKEN_SECRET in .dev.vars
pnpm --filter @cohub/relay test       # builds sandboxd and runs it against the relay in workerd
go test ./tunnel/                     # in apps/sandbox
```

Release the relay before the sandboxd that dials it, and that sandboxd before the CLI pin.
