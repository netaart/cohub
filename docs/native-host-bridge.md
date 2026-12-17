# Native host bridge

Cohub ships a web surface and native shells (Android, iOS, macOS, Windows and
Linux). The bridge lends a web surface what a browser cannot have: the
credential store, the OAuth round trip, deep links, and system integration.

Contract: `packages/protocol/src/host-bridge.ts` (single source of truth).
`pnpm --filter @cohub/protocol generate:host-bridge` writes every host's
`HostProtocol` (Swift, Kotlin, C#) and `host-bridge.json` from it; a protocol
test fails while one is stale. Deployments, app identities and navigation paths
live in `packages/protocol/src/native-apps.json`, which also feeds Android Gradle,
the iOS xcconfigs and the web's `assetlinks.json` / `apple-app-site-association`.
`packages/protocol/fixtures/host-bridge.json` holds the envelope cases every host runs.
Web client: `packages/sdk/src/host-bridge.ts`.
Android: `apps/android/app/src/main/kotlin/live/cohub/android/host/`.
iOS: `apps/ios/` (see its README).
Desktop: `apps/desktop/` (see its README) and `packages/cli/src/host/`.

## Shape

```
Web surface                          Native host
    │  request  { id, method, params }   │
    ├────────────────────────────────────►│
    │  response { id, result|error }      │
    │◄────────────────────────────────────┤
    │  event    { name, payload }         │
    │◄────────────────────────────────────┘
```

The web side calls `host.describe` once at start-up. With no channel it resolves
immediately, so a browser pays nothing; with a silent host it gives up after
`HOST_BRIDGE_HANDSHAKE_TIMEOUT_MS` and runs as a plain browser.

## Rules

1. **Capabilities gate calls, not versions.** Adding a capability is safe —
   a surface drops names it does not know — but removing one breaks shipped
   web bundles. Hosts pin their names in tests, so a typo cannot ship.
2. **Advertise only what is implemented.** A premature capability sends the web
   side down a path that fails at runtime — worse than the browser fallback.
3. **The web surface must run unchanged in a browser.** Every host branch is
   additive and behind a capability check.
4. **Accept what you can.** Web bundles deploy continuously and hosts update
   slowly, so both sides drop fields they do not know instead of rejecting the
   message; an unknown platform reads as `unknown`. Size, format and range limits
   still hold. A new optional field that an older host would misread still needs
   its own capability.
5. **Tokens never reach the WebView's storage.** The host keeps the only copy,
   encrypted at rest; the web side asks per request.

## Methods

| Method | Capability | Notes |
| --- | --- | --- |
| `host.describe` | — | Handshake: platform, host id, capabilities |
| `auth.getAccessToken` | `auth.token` | `null` means "no session", not an error |
| `auth.getSessionVersion` | `auth.token` | Bumps on any session change |
| `auth.getSession` | `auth.session` | Identity for the cache partition key |
| `auth.signIn` | `auth.signIn` | System browser + PKCE; returns immediately. With `auth.provider`, `provider` (`google`, `apple`, `facebook`) opens that provider directly, and `auth.flow` reports how it ended |
| `auth.signOut` | `auth.token` | Clears the host store and revokes the grant, pushes `auth.signedOut`; the next sign-in prompts for login |
| `notifications.register` | `notifications` | Asks the system for permission; `true` when notifications can show |
| `notifications.show` | `notifications` | A system notification opening an in-app `path`; a later one with the same `id` replaces it |
| `notifications.subscribe` | `notifications.push` | Asks for permission, then answers this install's remote push address (`{ transport, token }`), or `null`; the page registers it with the API. See [Notifications](notifications.md) |
| `share.text` | `share` | Native share sheet |
| `navigation.openPath` | `navigation` | In-shell path navigation |
| `cache.clear` | `cache` | Host state only; IndexedDB is the web app's |
| `runtime.list` | `runtime` | This device's folders bound to Spaces, with live state |
| `runtime.browse` | `runtime` | Asks for storage access, then lists a device folder |
| `runtime.start` | `runtime` | Binds a folder to a Space and serves it; refuses taking over a running one |
| `runtime.stop` | `runtime` | Disconnects a Space; its binding and files stay. Without `force`, a Runtime holding unconfirmed work answers `refused`; forcing stops the process and resolves nothing |
| `runtime.pickFolder` | `runtime.picker` | The system folder dialog, then the consent to connect it, answering a `runtime.browse` listing; `path` skips the dialog for a folder the system handed over |
| `runtime.keepAwake` | `runtime.keepAwake` | Whether a task keeps this computer from idling to sleep; `enabled` changes it |
| `permissions.status` | `permissions` | What the host can tell about its permissions: `granted`, `denied` or `prompt` |
| `permissions.request` | `permissions` | Asks the system; only meaningful for `prompt` |
| `permissions.openSettings` | `permissions` | Opens the system settings for one permission |
| `badge.set` | `badge` | The count on the app's icon |
| `app.launchAtLogin` | `app.launchAtLogin` | Opens the app at login; `enabled` changes it |
| `app.globalShortcut` | `app.globalShortcut` | ⌃⌥Space or Ctrl+Alt+Space brings the app forward; `enabled` changes it |
| `app.about` | `app.about` | Shows the native About panel and returns without waiting for it to close: app, `web` (from the page) and, on hosts with a CLI, its version, the `cohub` on the terminal's PATH and each Runtime's version |
| `app.update.status` | `app.update` | `{ current, ready }`: this app's version and, once downloaded and verified, the version that installs now (`null` until then). Only builds that update themselves advertise `app.update`: the direct Android APK, installed Windows and Linux builds |
| `app.update.apply` | `app.update` | Installs the ready update: desktops restart into it, Android hands it to the system installer. `false` when none is ready |
| `share.take` | `share.incoming` | What another app shared here, once |
| `share.readFile` | `share.incoming` | One shared file as base64, up to 12 MiB; hosts with `share.fileUrl` stream it at `hostShareFileUrl()` instead |
| `appearance.set` | `appearance` | Edge color (`#rrggbb`) for the window and system bars |
| `app.ready` | `launch` | First screen painted; the host lifts its launch screen |
| `haptics.perform` | `haptics` | `tick`, `confirm`, `reject` or `longPress`, in the system's own feel |
| `files.save` | `files` | Saves an https `url` (downloaded natively), a `blobUrl` of this document (`files.blobUrl`) or base64 `data` to shared storage |
| `files.write.begin` / `commit` / `cancel` | `files.stream` | Saves a Blob sent as binary frames; see [Files](#files) |
| `app.setLocale` | `app.locale` | The language of the host's own copy (`en`, `zh-CN`, or `null` for the system), kept for the next launch |
| `navigation.interceptBack` | `navigation.back` | While enabled, system back emits `navigation.back` |
| `navigation.interceptOpen` | `navigation.open` | For the rest of the document, links the host receives arrive as `navigation.open` instead of a reload; see [Links](#links) |
| `shortcuts.push` | `shortcuts` | Launcher shortcut to an in-app path, ranked by recency |
| `tabs.update` | `tabs` | Desktop: what only the page knows about its tab. `dirty` asks before the tab closes, `attention` marks it while out of sight, `captureKeys` hands the shell's tab keys to the page while it forwards keys to a remote screen. A new document starts clean |
| `display.status` | `display` | The Space this screen is shared with, and whether control is on |
| `display.share` | `display` | Shares with a Space this device serves; asks for screen capture consent where it needs it (Android without phone control, desktops) |
| `display.stop` | `display` | Stops sharing; every stream ends |
| `display.openControlSettings` | `display` | Opens Accessibility settings, where the user allows control |
| `display.setup` | `display` | Android: starts phone control, or its pairing, and opens the Settings page the current step needs |
| `display.pair` | `display` | Android: pairs with a six-digit code; only offered while `phoneControl.codeInput` |
| `display.presenting` | `display.presenting` | The display (`spaceId`, `display`) the page shows now, none without params; calling it at all says the page opens `display.open` |
| `display.float` | `display.float` | Android: opens the floating indicator on an agent screen (`spaceId`, `display`); `false` when it cannot show |
| `workspace.call` | `workspace` | One `fs.*` call on a Space this device's Runtime serves: `{result}` or the sandbox's `{error}`. `unavailable` means it never reached the Runtime, so the page uses the API |

`auth.flow { outcome }` ends every sign-in a host with `auth.provider` started: `signedIn` just
before it navigates, `canceled` when the person dismissed the browser, `failed` otherwise.
`runtime.changed` pushes the whole `DeviceRuntime` on every change, `display.changed` the whole
display status, and `display.open` asks the page to open a display (`spaceId`, `display`) in its Space. `display` rides on `runtime`; see [Displays](displays.md). Android advertises
`runtime` only on Android 11+ builds that ship sandboxd; see
[Local Runtime](local-runtime.md#android-device--android-设备).

`app.foreground` and `app.background` follow the shell's visibility; the page
also sees `visibilitychange`, because the host pauses the WebView with it.

`network.changed` (no payload) follows the system network (`NWPathMonitor`, `ConnectivityManager`,
Windows connectivity, `GNetworkMonitor`): the default network was replaced, lost, or started
reaching the internet. WebViews often fire no `online` event on such a switch and leave
`navigator.onLine` stale, so the page treats it, `app.foreground`, visibility and `online`/`offline`
alike: it rereads `navigator.onLine` and calls `resumeRealtime()`, which probes an open socket and
redials one that is down or still dialing. "Waiting for network" shows only while the socket is
down and the browser reports offline or requests go unanswered.

`app.update.changed` carries `{ current, ready }` whenever `ready` changes. The page shows it beside
the version (About) and as one dot on the button that opens About, never as a dialog; the host's About
offers the install.

With `workspace.files` the host also streams those Spaces' files, ranges included, at
`hostWorkspaceFileUrl()`: `cohub-workspace://<spaceId>/files?path=…` on WebKit hosts, which cannot
intercept https, and a same-origin `/__cohub/workspace/<spaceId>/files?path=…` the server never serves
elsewhere. It answers 503 when no Runtime here serves the Space. Requests over
`HOST_WORKSPACE_CALL_MAX_BYTES` stay on the API, since hosts read the bridge line by line. See
[Local Runtime](local-runtime.md#direct-access--本机直连).

## Permissions

A page asks for a permission at the moment it can explain why, through `permissions.request`; a
host never surprises the user with a system prompt for its own convenience. Every denial has a way
back: `permissions.openSettings` lands on the right page of system settings, and pages re-read
`permissions.status` when the window regains focus, since that is how the user comes back.
`HostPermissionNotice` is the one component that says so; Settings → General lists everything the
host reports. `denied` from a host call (`HOST_BRIDGE_ERROR.denied`) means the system refused a
folder, as distinct from `canceled`, the user's own choice.

| | Android | iOS | macOS | Windows |
| --- | --- | --- | --- | --- |
| `files` | All files access | — | Privacy → Files and Folders, per folder | None to ask for |
| `microphone`, `camera` | Runtime permission | AVFoundation | Privacy, through AVFoundation | Settings only; the system does not say |
| `notifications` | Runtime permission | — (waits for push) | UserNotifications | Toast setting |
| `background` | Battery optimization | — | — | — |
| `screen`, `control` | Per share, through `display.*` | — | Settings only; the share's `needs` tell | Not needed |

Connecting a folder lets a Space's people and agents change its files and run commands as the user,
so every host says so before any Space depends on it: the desktop shells when a folder is chosen
(the next `runtime.start` for that folder spends the consent; any other start asks again), Android
once, before the system asks for All files access. A shared screen asks each time it starts.

## Launch

The page calls `app.ready` two frames after its first screen renders — from
local data, not after the network. Until then iOS and Android hold a cover over
the WebView: a twin of the system launch screen, drawn in its place before that
one leaves, so the hand-over shows nothing.

The logo grows into a context network while the page loads. Nothing waits for
the animation, and it only plays on a cover, never on navigation inside the app.
iOS (`LaunchNet.swift`) and Android (`LaunchNet.kt`) share its timing and layout;
each measures the C from its own launch asset:

| When | The cover |
| --- | --- |
| 0–300 ms | Still, as the system drew it; a fast start lifts before anything moves |
| 300–750 ms | The tile collapses onto the C, the C closes into an O and takes the brand color |
| From 700 ms | Rings grow out of the O layer by layer, woven over and under their neighbours, and fill the screen by about 3.3 s |
| `app.ready` | The O opens into a circular window onto the page while the rings swell away over 420 ms (300 ms if the rings haven't appeared yet); the page takes focus at once and touches wherever it shows through |
| 2.5 s | Lifts anyway, once the document has committed |
| 8 s, nothing committed | Adds “Taking longer than usual” and Reload; a wave of light runs out through the rings |
| The document fails to load | A connection failure drifts the rings apart into grey, unwoven, and they rejoin when it retries; other failures draw the rings back and reopen the O into a C. A title and Try again. A connection failure also retries when the network changes for the better or the app returns to the front, a TLS failure only by hand |
| Reduce Motion (iOS) | The mark stays still and breathes; the cover fades |
| Animations off (Android) | Still; the cover leaves at once |

A page whose process dies in front reloads under the same cover. If it dies again
before `app.ready`, the cover stops and offers a restart from `/` instead of looping.
One that dies in the background reloads when the app returns.
A failed load of a page already on screen leaves it there on iOS, which only
says so; Android's WebView replaces it with an error page, so the cover returns.

`app.ready` also marks the activity fully drawn, so time to full display is
measurable (`adb logcat -s ActivityTaskManager` prints `Fully drawn`); iOS logs
`First screen in … ms`. Desktop shells keep the plain rule: reveal on `app.ready`
or after 2.5 s.

## Dialogs and language

Every host draws `alert`, `confirm` and `prompt` (and `beforeunload` where the
platform has it) itself, with the same rules: one at a time, each answered once,
cancelled when the page navigates, its process dies or the window closes, and
titled with the asking frame's host when that is not Cohub, so an App in an
iframe cannot pass for Cohub. On desktop, a tab that is not in front gets its
answer as cancelled at once rather than covering the tab in front. The rules
live in each shared core (`PageDialogs`).

The page sends `app.setLocale` after the handshake and on every change; the host
keeps it, so the launch screen of the next cold start already speaks it.

## Back

A WebView alone maps back to history, so an open dialog or drawer would stay
put while the page behind it changes. Dismissible layers register with
`dismissOnBack` (`#lib/back-layers.svelte.ts`); while any is open the page asks
the host to intercept, and each back gesture closes the topmost layer. A new
document resets interception, so a page that crashed or reloaded mid-dialog
can never trap back. iOS has no system back and leaves `navigation.back` out; its
edge swipe stays with the page, whose drawer uses it.

## Links

A link the host receives (an App Link or Universal Link, a notification, a launcher shortcut)
must not discard what the person was doing. Once its first screen is up, the page sends
`navigation.interceptOpen`; from then until the document ends, iOS and Android hand each
link over as `navigation.open { path }`, and the page pushes it as an in-app navigation, so
back (system back, or the App bar's back on iOS) returns to the page before without a reload;
what that page keeps is what it keeps across any in-app navigation. Before that, while the
host itself loads a page, or on a failed or crashed page, the host loads the link itself. Desktop shells
open links in a tab and leave the capability out. `paths.browserOnly` in `native-apps.json`
is the only set the system never routes to the app.

## Files

A WebView ignores `<input type="file">` and `download` on its own. The host
answers file inputs with the system Photo Picker when every accepted type is an
image or video, otherwise the document picker; neither needs a permission. The
page routes every `<a download>` (markup or programmatic) through `files.save`:
https URLs are fetched by the host, so large media never crosses the bridge.
In-page bytes take the cheapest path the host offers: iOS downloads the object
URL itself (`files.blobUrl`); Android takes binary frames (`files.stream`:
`files.write.begin` answers a `channel`, `chunkBytes` and `windowBytes`; each
frame is `CHF1`, the channel and the byte offset, big-endian, then the data;
`files.progress` acknowledges written bytes, and the page keeps at most
`windowBytes` in flight; `writeHostFile` in the SDK does all of this). Only
older hosts get base64. A failed or canceled stream leaves no partial file.
Files land in
`Pictures/Cohub`, `Movies/Cohub`, `Music/Cohub` or `Download/Cohub` by type,
through MediaStore, which is why `files` needs Android 10. iOS adds images and
videos to Photos (asking for add-only access the first time) and offers anything else,
or anything Photos refuses, to a folder the person picks in Files.

## Edge to edge

The host draws the surface under transparent system bars. The page lays out
around them with `env(safe-area-inset-*)`: the surface pinned to the viewport
top pads itself with the `safe-area-top` utility and consumes the inset, so
chrome nested inside offsets by `--safe-area-top` (0 once consumed), while fixed
overlays read `env()` directly. The mobile tab bar likewise consumes
`--safe-area-bottom`. Whenever the shell background changes (theme,
system scheme, Space style) the page sends `appearance.set`; the host persists
the color for the next cold start and derives icon contrast from it. WebViews
older than Chromium 140 misreport the insets, so Android pads them natively
instead and the page sees zero.

## Sign-in

Runs natively against a Logto **native** application (distinct from the web SPA
application):

- System browser, never a WebView: `ASWebAuthenticationSession` on Apple, an
  Auth Tab on Android when the default browser offers one, its Custom Tab
  otherwise. Only the default browser is trusted with credentials.
- PKCE. Apple keeps the verifier in memory, since the session lives in-process;
  Android persists the request in flight (state, verifier, redirect URI) because
  the system may kill the app while the browser is in front.
- `ASWebAuthenticationSession` and the Auth Tab return the redirect to the app
  that opened them, so neither depends on link routing. Apple uses the HTTPS
  `/mobile/auth/callback` (`webcredentials` in `apple-app-site-association`); the
  Auth Tab uses `<applicationId>://auth/callback`, a custom scheme no other app
  can intercept there and that needs no domain verification.
- The Custom Tab fallback returns through the `/mobile/auth/callback` App Link,
  verified via `assetlinks.json`; both files are routes of the web app. A custom
  scheme there would be claimable by any app.
- `prompt=consent` with `offline_access`, as the web SDK sends, so Logto issues
  a refresh token.
- With `auth.provider` the page offers Google, Apple, Facebook and email itself
  and passes the choice as `direct_sign_in`, so the browser opens the provider
  without Logto's page. On Android, Google signs in without a browser: Credential
  Manager returns an ID token for Logto's Google One Tap client, which a hidden
  WebView hands to Logto with the same PKCE request; anything that needs a
  person there falls back to the browser. The token stays in memory.
- The App Link fails when its verification did (no Google services, unreachable
  verifier) or when the browser will not hand over a redirect the user did not
  trigger. The web route then renders a no-JS "Open the app" page; on Android its
  link is an `intent:` URL naming the app's package, which opens it regardless of
  verification.

## Desktop

The macOS (Swift, AppKit, WKWebView), Windows (C#, WPF, WebView2) and Linux (C#,
GTK 4, libadwaita, WebKitGTK) shells load the web origin like Android does, and split the bridge in two:

- **Shell methods** stay native: windows and `tabs`, `appearance`, `navigation`, `share` (macOS,
  Windows), `files` (macOS; Windows and Linux keep the WebView's own downloads), `cache`
  (macOS, Windows), `notifications`, `shortcuts` (Dock menu, Jump List, launcher actions),
  `media.capture`, `runtime.pickFolder`, `app.locale`, page dialogs, and `launch`.
- **Account, Runtime and screen methods** are forwarded verbatim to the bundled CLI,
  `cohub host serve`, over stdio (one JSON message per line). It answers `auth.*` from
  the CLI's own session, so signing in on the desktop signs in the terminal too and
  the other way round, and `runtime.*` from the same `runtime up` Runtimes a terminal
  starts. Its first message, `hello`, names the capabilities and methods it answers;
  the shell adds those to its own when the page describes the host, and remembers the
  hello so later launches never wait for it.

The CLI answers `workspace.call` from this account's ready Runtimes. To stream file URLs the shell
asks it for a Runtime's loopback endpoint with `workspace.endpoint`, a method absent from `hello`, so
the page can never reach it or the token.
`cli.about`, also absent from `hello`, answers the About panel: this CLI's version, the `cohub` a new
terminal would run (resolved through the login shell, or the registry PATH on Windows, and asked for
`--version` only when that file changes), and the version each of the account's running Runtimes serves.

The service pushes `auth.changed` (with the `redirectPath` a sign-in asked for) and
`runtime.changed` when the session file or a Runtime changes, from file watches and
each Runtime's status stream rather than polling. `shell.open` asks the shell to open
a URL in the browser (the device sign-in page); it is never relayed to the page. On
`auth.changed` every window reloads: the frontmost lands on `redirectPath`, and a
sign-out returns to `/`. Signing out from the app first stops this account's Runtimes, whichever
started them, since the session they need is about to be revoked; the folders it connected come back
with the account.

Sign-in uses the CLI's device authorization in the system browser. The token never
leaves the CLI's session file; the page asks for it per request, like on Android.

## Adding a method

1. Add it to `HOST_BRIDGE_METHODS` with params and result schemas.
2. Implement it in the host and advertise its capability only where it works.
3. Add the web-side caller behind `supportsHostCapability()`.
4. Run `pnpm --filter @cohub/protocol generate:host-bridge` and use the generated names;
   never write a wire string by hand.
5. A method only the CLI can answer goes in `packages/cli/src/host/serve.ts`;
   desktop shells forward it without changes.
