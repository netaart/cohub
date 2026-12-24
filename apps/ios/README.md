# Cohub iOS shell

A thin native host for the Cohub web app, like the Android shell: it owns start-up,
sign-in, links and system integration, and leaves the product UI to the web app in a
WKWebView, so Boards, docs and editors keep one implementation. All traffic with the
page goes through the versioned `cohub.host.v1` bridge — see
[`docs/native-host-bridge.md`](../../docs/native-host-bridge.md).

This build is the client: it uses Spaces on Cohub's cloud and on computers that serve
them, but does not serve this device's own files (no `runtime`, `workspace` or `display`
capability), so the page never offers it. Nor does it advertise `notifications` or
`badge`: iOS suspends a hidden page within seconds, so those wait for push delivery. The server
already reserves an `apns` push transport; APNs support means answering `notifications.subscribe`
with the device token and advertising `notifications.push`.

```
Cohub/
  AppDelegate.swift        app and scene entry: links, quick actions, foreground
  Shell.swift              app-wide state: session, inbox, sign-in, where pages go
  ShellViewController.swift the WKWebView, when its cover shows, navigation policy, dialogs, crash recovery
  LaunchCover.swift        the launch screen's twin, slow and failed starts
  LaunchNet.swift          the launch mark growing into a woven context network
  HostBridge.swift         what each bridge method does here; haptics, About
  SignIn.swift             ASWebAuthenticationSession + PKCE, HTTPS callback
  KeychainStore.swift      the session's only copy, this device only
  FileSaver.swift          files.save and downloads → Photos or Files
  ShareSchemeHandler.swift cohub-share:// streams shared files to the page
  QuickActions.swift       Home Screen quick actions: New chat and recent Spaces
  ShellConfig.swift        environment from Info.plist; ShellState.swift, what persists
CohubShare/                share extension: hands shared items to the app
Configs/                   prod and dev environments (xcconfig)
```

Platform-neutral logic is `CohubCore`, the package the macOS shell builds
(`apps/desktop/macos/Sources/CohubCore`): bridge routing and messages, the web origin
policy, `AuthSession` (single-flight refresh, every token rotation persisted before
use), the authorization request, notifications, permissions, the share inbox, page dialogs
(`PageDialogs`) and the host's language (`HostLocale`). It is
compiled into this project as a static framework and tested with SwiftPM, on Linux in CI:

```bash
swift test --package-path apps/desktop/macos
swift format --in-place --recursive apps/ios apps/desktop/macos   # style: apps/.swift-format
```

CI lints that style strictly and builds every target with warnings as errors.

## Build

The Xcode project is generated from `project.yml` and not committed:

```bash
brew install xcodegen
cd apps/ios
echo 'DEVELOPMENT_TEAM = <your team id>' > Configs/Local.xcconfig   # device builds
xcodegen generate && open Cohub.xcodeproj
```

The **Cohub** scheme builds prod (`live.cohub.ios`), **Cohub Dev** builds the dev
environment (`live.cohub.ios.dev`, installs beside prod). iOS 18 or later.
Regenerate the icon and launch logo (whole, and as the tile and C the cover layers)
from `apps/web/static/favicon.svg` with
`node apps/desktop/scripts/icons.mjs --ios apps/ios/Cohub/Assets.xcassets`
(after `pnpm install`).

Signed production IPA builds and explicit TestFlight uploads use the `Apple Store`
workflow; `iOS` continues to compile both simulator schemes without signing credentials.
The production main app and Share extension each need their own App Store profile,
both assigned to `group.live.cohub.ios`. See the [store CI setup](../desktop/README.md#mac-app-store)
for signing secrets and the upload controls. Main pushes do not upload development builds.

Sign-in and Universal Links need the signing team in the web app's
`/.well-known/apple-app-site-association` route (`APPLE_TEAM_ID`) and the redirect
`https://<origin>/mobile/auth/callback` on the Logto native application (the one
Android uses).

## Behaviour

- **Start-up.** The first launch after an install clears any Keychain session an
  earlier install left. The session loads while the window is made; the WebView is
  created and starts loading at once, over the last edge color the page reported for
  the current appearance, under a twin of the launch screen whose mark grows into
  a context network until `app.ready`; a slow or failed start is explained there (see the bridge doc's Launch
  section). A cold start opens a link if there is one, else the last page, else `/`.
- **Pages.** Only the web origin loads in the WebView; other links open in their app or
  Safari. `WKAppBoundDomains` names the origin, which lets its service worker serve the
  app shell, so app pages open offline with what the device has cached. iOS may end a hidden page's process; it reloads where it was when seen again.
- **Gestures.** The page owns insets and gestures: no automatic insets, document bounce,
  link previews or back swipe.
- **Sign-in.** The system browser session with PKCE (`prompt=consent`, and `login consent`
  after a sign-out), returning on the HTTPS callback; a `provider` opens that social sign-in
  directly. Each sign-in ends with one `auth.flow`. Tokens live only in the Keychain
  (`AfterFirstUnlockThisDeviceOnly`); the page asks per request.
- **Language.** Copy the shell draws itself (launch cover, toasts, dialogs, About, quick actions)
  follows `app.setLocale`, kept for the next cold start, else the system.
- **Dialogs.** `alert`, `confirm` and `prompt` show one at a time and are cancelled when the page
  navigates or its process ends; one from an App's frame is titled with that frame's host.
- **Sharing in.** The share extension copies text, links and up to 16 files (each up to
  12 MiB is kept) into the App Group, commits them with one rename, and opens
  `cohub://open/sessions/new`; the new chat takes the newest share once, reading its files
  from `cohub-share://<id>/<index>`.
- **Downloads.** `files.save` and downloads the page cannot show: images and videos go to
  Photos, anything else to Files. The page's `blob:` URLs download through WebKit into a
  temporary file, so their bytes never cross the bridge.
- **Quick actions.** New chat, then the three Spaces opened last; cleared on sign-out with
  the last page.
