# Connections

A connection is a third-party account a user connected, such as Discord. The user's agents run its actions; other services built on Cohub use it to verify the account. Discord is the first connector.

| Piece | Where |
|---|---|
| Types, error codes, realtime event | `packages/protocol/src/connections.ts` |
| Table `v2.user_connections` | `packages/db/src/schema-v2.ts` |
| Connector definitions, OAuth, token vault, actions | `packages/core/src/connections/` |
| Authorization flow and routes | `apps/api/src/connections.ts`, `apps/api/src/routes/me-connections.route.ts` |
| SDK / CLI | `client.connections`, `cohub connections` |
| Web | Library → Connections (`/spaces/connections`) |

## Model

- **Connector**: a service definition in code (`ConnectorDefinition`): OAuth endpoints and scopes, `identify`, and `actions`. Each action declares an input schema (zod, published as JSON Schema), the scopes it needs and whether it reads or writes.
- **Connection**: one row per user and account. `secret` holds the sealed access and refresh tokens (AES-256-GCM, key derived for `cohub/user-connections/v1`, bound to user, connector and account). Tokens never leave the API.
- **Exclusive connectors** (Discord): `exclusive_key` is unique, so an account belongs to one Cohub user. Connecting it from another user fails with `connection_already_linked`; connecting it again from the same user replaces its tokens and scopes.

Access tokens are refreshed when they are within five minutes of expiring. A refresh claim on the row makes one process send a given refresh token; a refused refresh, or a service answering 401, sets `needs_reauth` and publishes `connections.changed`.

## Authorization

1. `POST /api/me/connections/authorizations { connector, scopes?, returnTo? }` returns the service's consent `url`. `returnTo` must be on `WEB_ORIGIN` or `CONNECTION_RETURN_ORIGINS`; it defaults to the web connections page.
2. The service redirects to `GET /api/connections/oauth/callback`. It redeems the `state` once, stores the code under a fresh completion id and redirects to `returnTo?cohub_connection=<completion id>` (or `?cohub_connection_error=<reason>`).
3. That page, signed in, calls `POST /api/me/connections/authorizations/<completion id>/complete`. Only the redirected browser holds the completion id, and only the user who started the authorization can use it; anyone else's attempt discards it. So a consent link opened by someone else never lands on the starter's account, and the starter cannot complete a consent given elsewhere. Completing again returns the same connection.
4. Whoever started it can follow it with `GET /api/me/connections/authorizations/<id>` (`pending`, `consented`, `completed` or `failed` with a reason); `cohub connections connect` waits on this.

The web app returns to its own origin, so a preview or local web origin must be in `CONNECTION_RETURN_ORIGINS`, or authorizing fails with 400.

## Access

`GET /api/me/connections`, `POST .../authorizations` and `POST /api/me/connections/<id>/actions/<action> { input }` accept the user's token or an agent turn's execution token for that user. Tokens from Apps, App viewers, delegated prompts or turns started by channel messages (whoever messages the bot writes those) get 403 `connection_access_denied`. Completing an authorization and disconnecting need the user's own token.

Action failures keep their causes apart: `connection_reauth_required` (409), `connection_scope_missing` and `connection_access_denied` (403), `connection_rate_limited` (429, with `Retry-After`), `connection_provider_error` (502). A Discord `get_guild_member` answers `{ member: null }` only when Discord says the user is not in the server.

## Verifying Discord membership from another service

A service that acts with the user's Cohub token, such as neta-studio:

```ts
const { url } = await cohub.connections.authorize({
  connector: "discord",
  scopes: ["identify", "guilds.members.read"],
  returnTo: "https://partner.example/tasks",
});
// Back on returnTo, signed in as the same user, with ?cohub_connection=<completion id>:
const connection = await cohub.connections.complete(completionId);
const { result } = await cohub.connections.run(connection.id, "get_guild_member", { guildId });
// result.member: null when not in the server; check result.member.pending for membership screening.
```

Key one-time rewards on `connection.accountId`, the Discord user id: a user can disconnect and connect the account again.

## Adding a connector

1. Add its id to `CONNECTOR_IDS` in `packages/protocol/src/connections.ts`.
2. Write its `ConnectorDefinition` next to `discord.ts` and register it in `registry.ts`.
3. Give the API its OAuth client (`config.ts`, deploy secrets) and register `<PUBLIC_API_ORIGIN>/api/connections/oauth/callback` with the service.
4. Add its description and mark in `apps/web/src/lib/features/connections/`.

## Configuration (API)

| Variable | |
|---|---|
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | Discord OAuth app; unset makes Discord unavailable |
| `PUBLIC_API_ORIGIN` | Origin of the OAuth redirect URI; defaults to the Cohub API for `ENV` |
| `WEB_ORIGIN`, `CONNECTION_RETURN_ORIGINS` | Origins an authorization may return to |
