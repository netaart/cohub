# User metadata

Apply `0110_user_metadata` before deploying the API. No backfill is needed. This is user-editable JSON, not a credential store or a source of permissions. Namespace names prevent collisions; they are **not** application-level authorization. Account principals, including executions acting for the account, can read and edit its namespaces. App and preview sessions cannot use the owner endpoints.

## Neta Studio: profile cover

Upload through the product's media service first. Validate asset ownership, public visibility, image type and trusted CDN origin in the product. Store a stable asset reference, never image bytes or an expiring signed URL. Validate on display as well: users can write directly through the API.

```ts
const namespace = "neta-studio";
const saved = await client.user.updateMetadata({
  namespace,
  public: { coverUrl: "https://cdn.example.com/cover.webp", coverPosition: 50 },
  private: { defaultView: "worlds" },
});
const own = await client.user.getMetadata(namespace);
const page = await client.users.getByUsername("alice", { metadata: namespace });
const fields = page.profile.publicMetadata?.[namespace];
```

In Neta Studio's `apps/ui/src/server/profiles/public-profile.ts`, request the namespace when loading the public profile. Map only validated fields into `shared/domain/public-profile.ts`. If missing or invalid, keep the original layout. Use the same 0–100 vertical focal position on desktop and mobile. On save, update the owner's view from `saved.public` and invalidate the username's 60-second cache on all serving instances. Never put the full owner response into the public cache. To remove the cover, patch `{ public: { coverUrl: null, coverPosition: null } }` with the same namespace.

```sh
cohub profile metadata set neta-studio --public '{"coverUrl":"https://cdn.example.com/cover.webp"}'
cohub profile metadata get neta-studio
cohub profile get alice --metadata neta-studio --json
cohub profile metadata set neta-studio --public '{"coverUrl":null}'
```

## Contract

- `GET` and `PATCH /api/me/metadata/:namespace` return `{ public, private }`, defaulting to empty objects. PATCH accepts one or both objects. Omitted fields survive; top-level `null` deletes; arrays and nested objects replace the field. Writes serialize per account. Clearing every field removes the row.
- `GET /api/users/by-username/:username?metadata=neta-studio` returns only `profile.publicMetadata["neta-studio"]` in addition to the normal page. No metadata is added by default or to batch profile queries.
- Namespace: 1–64 lowercase ASCII letters, digits, `_` or `-`, starting with a letter or digit. `constructor`, `prototype` and `__proto__` are reserved. Up to five object/array levels including each visibility root. Invalid input returns 400.
- 16 KiB per namespace, 64 KiB per account, measured as UTF-8 bytes of the namespace name and compact JSON owner response. Request bodies are limited to 64 KiB. Over-limit writes return 413 without partial changes.
- Cohub Web consumers can render `peekUserMetadata(namespace)` then refresh via `refreshUserMetadata(namespace)` from `#lib/cache/repositories/user-metadata-repo.ts`. Use `updateUserMetadata` for writes. Only server results enter per-account memory; tabs exchange invalidations, not values. Refresh on revisit to pick up other clients' changes.
