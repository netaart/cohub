---
"@neta-art/cohub": major
---

Remove the Work-era aliases and other deprecated SDK surfaces. Migrate:

- `Work*` / `UiCommand*` / `RealtimeWork*` types and `WorkCommerceApi`, `WorkRealtimeApi`, `WorkRoom`, `WorkSurfaceApi`, `UiCommandsApi` → their `App*` / `Desktop*` names
- `createWorkRuntime`, `createWorkBridgeCore`, `parseWorkRef`, `formatWorkRef`, `isWorkId`, `WorkRefParseError` → `createAppRuntime`, `createAppBridgeCore`, `parseAppRef`, `formatAppRef`, `isAppId`, `AppRefParseError`
- `client.works`, `client.workCommerce`, `client.ui` → `client.apps`, `client.appCommerce`, `client.desktop`; the `work` client option → `app`
- `spaces.list(fetch)` → `spaces.list({}, fetch)`; `search.overview({ recentSpaceIds })` → `recentSpaces`
- `board.updateAwareness(seq, update)` → `updateAwareness(update)`; `stage.scriptCamera` → `stage.cameraDirected`
- `createAppBridgeCore({ isBackground })` → `authorizationContext: { surface: "background" }`; `CompletionThinkingLevel` → `ModelThinkingLevel`
