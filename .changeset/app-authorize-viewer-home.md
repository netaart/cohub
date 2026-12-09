---
"@neta-art/cohub": minor
---

`client.auth.authorize()` accepts `target: { kind: "viewer-home" }`: one consent grants the App the viewer's own Home Space, with no picker and no `user.space.list` round trip. The host finds the Home (creating it first if the viewer has none), reports its `spaceId` only in a granted result, renews a live grant silently, and never falls back to another Space — when the Home cannot be made the result is `{ status: "denied", code: "home_unavailable" }`; a transient failure rejects and can be retried.
