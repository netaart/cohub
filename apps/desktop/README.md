# Cohub desktop

Native shells for macOS, Windows and Linux. Like the Android shell, each one owns windows,
sign-in and system integration, and leaves the product UI to the web app in the
system WebView, so Boards, docs and editors keep one implementation. Unlike Android,
the account and local Runtimes come from the CLI the app bundles: the desktop and the
terminal share one sign-in and one set of Runtimes.

```
┌──── Cohub.app / Cohub.exe / Cohub.AppImage ───┐
│  window ── system WebView ──► https://cohub.live
│              ▲ cohub.host.v1                   │
│  shell: windows, menus, tray, notifications,   │
│         share, downloads, folder dialog, updates
│              │ account + Runtime methods       │
└──────────────┼─────────────────────────────────┘
               ▼ stdio, one JSON message per line
   node + @neta-art/cohub-cli: cohub host serve
               │
   cohub runtime up -d ──► Harnesses, sandboxd    (shared with the terminal)
   ~/.config/cohub/auth.json, runtime-spaces.json
```

| | macOS | Windows | Linux |
| --- | --- | --- | --- |
| Shell | Swift 6, AppKit | C# (.NET 10), WPF | C# (.NET 10), GTK 4 and libadwaita via GirCore |
| Tabs | Tab strip in the title bar row | Tab strip under the title bar | `AdwTabView` and `AdwTabBar` |
| WebView | WKWebView | WebView2 | WebKitGTK 6.0 (from the system) |
| Updates | Sparkle (EdDSA-signed appcast) | Velopack (delta packages) | Velopack (AppImage, delta packages) |
| Tray | Menu bar item | Notification area icon | Header bar menu, tinted by state |
| Notifications | UserNotifications | Toasts | `GNotification` |
| Recent Spaces | Dock menu | Jump List | Launcher actions in the `.desktop` entry |
| Share | Share picker | Windows share sheet | — |
| Platform-neutral core | `macos/Sources/CohubCore` | `windows/Cohub.Core` | `windows/Cohub.Core`, shared |

Both cores hold the same logic and build on every OS: bridge routing between native
handlers and the CLI service (`BridgeRouter`), the service process with restart and
backoff (`HostService`), the runtime copy (`RuntimeInstall`), the origin policy
(`WebOrigin`) and the tray model (`RuntimeOverview`); the .NET core also keeps the shell
state (`ShellState`). The app layers are thin adapters onto AppKit, WPF and GTK, and the
Linux app links the .NET core rather than copying it. Their tests pin protocol names against
`packages/protocol/host-bridge.json`. The iOS shell (`apps/ios`) builds the Swift core too, so
`HostService` is the one part it leaves out: shells reach a service through `BridgeService`.

The contract and the desktop split are documented in
[`docs/native-host-bridge.md`](../../docs/native-host-bridge.md#desktop); how the app
serves folders is in [`docs/local-runtime.md`](../../docs/local-runtime.md#desktop-app--桌面应用).

## Behaviour

- **Start-up.** The CLI service starts with the app and says hello in about 100 ms; the
  last hello is remembered, so a page never waits to learn what the host can do. Windows and
  tabs reopen where they were, each tab over its page's last edge color, so a cold start never
  flashes white; only the tab each window shows loads, the rest when first shown. The page
  fades in once it reports its first screen (`app.ready`), and the log says how long that took.
- **Tabs.** Each tab is its own WebView and bridge, so switching never reloads and one page
  crashing leaves the others. The selected tab takes the page's edge color and runs into it, and the
  strip around it is shaded toward the text (`EdgePalette`). On macOS the strip always shows, in the
  title bar row beside the window buttons; on Windows and Linux it shows from the second tab, and the
  title bar takes the strip's shade with it. The shell takes
  its keys before the page can: ⌘T / Ctrl+T new tab, ⌘W / Ctrl+W (Ctrl+F4) close tab,
  ⌘⇧W / Ctrl+Shift+W close window, ⌘⇧T / Ctrl+Shift+T reopen a closed tab, ⌃Tab / Ctrl+Tab
  (and ⌘⇧] / Ctrl+PgDn) to move between tabs, ⌘1–8 / Ctrl+1–8 to pick one and 9 for the last,
  ⌘R / Ctrl+R (F5) to reload the page.
  A page forwarding keys to a remote screen takes them over (`tabs.update` `captureKeys`),
  except ⌘Q. The Windows and Linux keys are `ShellShortcuts` in the .NET core; macOS keeps them
  in its menus.
- **Navigation.** Only the web origin loads in a tab, and only its top-level page gets the
  bridge. Other links open in the browser. `window.open` to a Cohub page opens a tab beside the
  one asking, after the tabs it opened before; ⌘-click and Ctrl-click open it in the background,
  with Shift in front, and so does middle-click on macOS and Linux (WebView2 does not say which
  button asked, so on Windows it opens in front). Notifications, the tray, the Dock, the Jump List, launcher
  actions, `cohub://open/<path>` deep links (`cohub-dev://` for dev builds) and folders switch to
  a tab already showing the page, reuse a tab still on `/`, or open a tab in the front window.
- **Offline.** A tab whose page cannot load shows the shell's own panel over its edge color, never the
  WebView's error page: "You're offline" when the system has no network, "Can't reach Cohub" when it has one
  but nothing answered, or only a gateway (502–504). Try Again, the reload keys and showing the tab retry at
  once. The tab in front also retries a second after the network changes, and while unreachable after 5, 15,
  30, then every 60 seconds; tabs out of sight wait until shown. The cores share the rules (`PageRecovery`);
  the network comes from the system (`NWPathMonitor`, Windows connectivity, `GNetworkMonitor`). Every
  change also reaches loaded pages as `network.changed`, so their realtime connection rechecks at once.
- **Background tabs.** A tab out of sight is hidden to its page, which slows down on its own; a
  new account or service reloads it when next shown rather than at once. A page that finished
  a reply while hidden marks its tab (`attention`). The same notification from several tabs
  shows once. On Windows a tab hidden for five minutes with no unsaved work, captured keys,
  audio or camera freezes until shown, and hears the latest Runtime and screen state on waking.
- **Closing.** A tab with unsaved work (`tabs.update` `dirty`) asks before it closes, and so does
  quitting. Closing a tab returns to the tab that opened it when it came straight from there.
  Closing the last window hides it, tabs and all, so reopening is instant and realtime stays
  connected. Signing out
  leaves one tab on the home page and nothing of the account to reopen. Quitting leaves Runtimes
  running; disconnecting a folder is explicit (in the page, the tray, or `cohub runtime down`).
- **Account.** Signing in opens the CLI's device sign-in in the browser; when it completes,
  the frontmost window lands where the sign-in started and Cohub comes forward. Signing in
  or out in a terminal does the same to the app.
- **Folders.** The system folder dialog picks a folder, the CLI describes it (and the Space it
  already serves), and a native consent follows before any Space depends on it. A folder dropped on
  the Dock icon, opened from Finder, or sent with "Open in Cohub" in File Explorer lands on a new Space
  with that folder chosen, and asks the same consent.
- **Screen.** Sharing asks each time, turns on without restarting the Runtime, shows in the tray, and
  ends when the app quits. macOS asks for Screen Recording and Accessibility; Windows needs neither.
- **Direct files.** A Space this computer serves is read and written without leaving it: `fs.*` calls
  go through the CLI to the Runtime's loopback API, and media streams with ranges through a scheme
  handler (macOS) or `WebResourceRequested` (Windows). The shell asks the CLI for the endpoint; the
  page never sees its token.
- **Staying awake.** While a Runtime has work, its sandboxd holds off idle sleep. Settings → General
  turns it off, and holds the options to open at login and to bring Cohub up with ⌃⌥Space (Ctrl+Alt+Space).
- **About.** The native panel (standard panel on macOS, a small window on Windows, `GtkAboutDialog` on Linux)
  shows the app, its CLI, the `cohub` a terminal runs and what each Runtime serves, and says when one is
  behind. The CLI probes `cohub` soon after start, so the panel opens with its answer ready.
- **Badge.** The Dock icon and taskbar button count what is waiting to be looked at.
- **Runtime copy.** Runtimes outlive the app, so they never run from inside it: on its first
  start each app version copies its bundled runtime to a directory of its own
  (`~/Library/Application Support/<bundle id>/runtime/<version>`,
  `%LOCALAPPDATA%\Cohub\Desktop\<env>\runtime\<version>`,
  `$XDG_DATA_HOME/cohub/desktop/<env>/runtime/<version>`) and runs the CLI from there. An update
  replaces the app without replacing or stopping code a Runtime is running; copies no process
  runs from any more are removed.
- **Command line.** On start the app rewrites a `cohub` shim beside those copies that runs the
  current one. "Install Command Line Tool" links `/usr/local/bin/cohub` (macOS) or `~/.local/bin/cohub`
  (Linux) to it, or puts its directory on the user PATH (Windows), so the terminal's `cohub`
  updates with the app. A release build does this once on its own when the terminal has no `cohub`
  (`CommandLineSetup`), but never over another file and never as administrator: on a Mac where
  `/usr/local/bin` needs a password, the menu item remains the way. A command removed after that
  stays removed.

### macOS

- **Page dialogs.** `alert`, `confirm` and `prompt` are sheets on the tab's window. As on Windows, one shows
  at a time, a frame on another origin is named by its host, a tab out of sight gets its answer as cancelled
  at once, and a new document, a crashed page or a closed tab cancels the open one (`PageDialogs`).
- **Language.** `app.setLocale` picks the shell's own copy (`HostLocale`, `zh-CN` reads `zh-Hans.lproj`, none
  follows the system), kept for the next start: the menus and tray menu switch at once.
- **Links.** Only the main frame opens links outside, for the schemes in `HostProtocol.externalSchemes`.

### Windows

- **Page dialogs.** `alert`, `confirm`, `prompt` and `beforeunload` are task dialogs (`prompt` a small window
  over the tab's edge color). A frame on another origin, such as an App, is named by its host, so it cannot
  pass for Cohub. One shows at a time, a tab out of sight gets its answer as cancelled at once, and a new
  document, a crashed page or a closed tab cancels the open one.
- **Language.** `app.setLocale` picks the shell's own copy (`zh-CN` draws `zh-Hans`, none follows the system)
  and is kept in `shell.json`: the tray menu and Jump List switch at once, other open UI on the next start.
- **Links.** Only the main frame opens links outside, for the schemes in `HostProtocol.ExternalSchemes`;
  WebView2 never launches an app for a frame.

### Linux

- **Toolkit.** GTK 4.10+, libadwaita 1.2+ and WebKitGTK 6.0 come from the distribution (Ubuntu 24.04, Debian 13,
  Fedora 40, Arch and later); the AppImage bundles .NET, Node, the CLI and sandboxd but not the
  toolkit, and says what to install when it is missing.
- **Single instance.** The app is a `GtkApplication` (`live.cohub.desktop`, `live.cohub.desktop.dev`):
  a second launch hands its `cohub://` link to the running one over D-Bus and exits. Before Velopack
  or GTK start, each launch locks `instance.lock` in its data directory, so dev and prod run side by side
  but a second launch never applies an update or opens WebKit data under the running one.
- **Updates.** An update is applied once: under `update.lock`, and only if the AppImage on disk is still
  the one running. A process whose AppImage was replaced, or is being replaced, starts the installed one
  instead of applying again; a skipped apply happens on the next launch.
- **Launcher.** On start the app writes `live.cohub.desktop.desktop` to `~/.local/share/applications`,
  pointing at the AppImage, registers it for the URL scheme and lists recent Spaces as actions.
- **Bridge.** The page's `cohubHost` relays to an isolated script world, the only one that can
  reach the native message handler, so frames and page scripts never touch it directly.
- **Page dialogs and language.** As on Windows, with libadwaita message dialogs; the header and tab menus
  switch language at once. WebKitGTK does not say which frame asks for a dialog, so each frame reports its
  origin from an isolated world just before; one no frame reported is titled "Embedded page", never as Cohub's.
- **Links.** WebKitGTK does not say which frame navigates either, so `mailto:`, `tel:` and `sms:` open
  outside only when clicked, never from a script.
- **Tabs.** Tabs drag between windows and out into new ones.
- **Edge color.** The header bar takes the front tab's edge color, and the strip's shade while the tab bar shows; its menu lists connected folders,
  and its icon turns green, yellow or red with them, like the tray icon elsewhere.
- **Folders.** `Cohub <folder>` lands on a new Space with that folder chosen.
- **Not yet.** Screen sharing (the CLI offers `display` on macOS and Windows only), streaming
  workspace media (`workspace.files`; `fs.*` calls go direct, media stays on the API), the badge,
  open at login and the global shortcut. None is advertised, so the page keeps its browser paths.

## Develop

The cores build and test anywhere their toolchains run:

```bash
swift test --package-path apps/desktop/macos           # Swift 6.0+
swift format lint --strict --recursive apps/desktop/macos   # style: apps/.swift-format
cd apps/desktop/windows && dotnet test --project Cohub.Core.Tests
dotnet build apps/desktop/windows/Cohub/Cohub.csproj   # compiles on macOS and Linux too
dotnet build apps/desktop/linux/Cohub/Cohub.csproj     # compiles anywhere; runs on Linux
```

The cores also hold what the shells share about tabs (`Tabs.swift`, `Tabs.cs`): the saved
session, where a tab opens and which one a closed tab hands over to, Reopen Closed Tab, and
the repeat filter for notifications; and the tab colors drawn from a page's edge color
(`EdgePalette.swift`, `EdgePalette.cs`).

Run an app against a CLI from this checkout instead of a bundled one:

```bash
pnpm --filter @neta-art/cohub-cli... build
COHUB_DESKTOP_NODE=$(which node) COHUB_DESKTOP_CLI=$PWD/packages/cli/bin/cohub.js \
  swift run --package-path apps/desktop/macos Cohub
```

On Windows, set the same variables and `dotnet run --project apps/desktop/windows/Cohub`; on
Linux, `dotnet run --project apps/desktop/linux/Cohub` (with `libadwaita-1-0` and `libwebkitgtk-6.0-4` installed).
`COHUB_DESKTOP_ENV=dev` and `COHUB_DESKTOP_WEB_ORIGIN` select another environment or a local web
server. Without a CLI the app still runs; the page then signs in as it would in a browser.
`swift run` has no app bundle, so updates and notifications are off there.

## Package

Both packagers bundle the runtime with `scripts/stage-runtime.mjs`: a pinned Node, verified
against its published checksums, this commit's CLI packed as npm publishes it, with the
native packages of the target platform, and this commit's sandboxd built with Go. Icons come from `apps/web/static/favicon.svg`
through `scripts/icons.mjs`.

```bash
pnpm install && pnpm --filter @neta-art/cohub-cli... build
apps/desktop/macos/scripts/bundle.sh --arch arm64 --version 1.2.3 [--env dev]
pwsh apps/desktop/windows/scripts/pack.ps1 -Version 1.2.3 [-Environment dev]
apps/desktop/linux/scripts/pack.sh --version 1.2.3 [--env dev]     # needs vpk and mksquashfs
```

`bundle.sh` builds `Cohub.app`, signs it inside-out with the hardened runtime (ad hoc without
`CODESIGN_IDENTITY`), notarizes and staples when `NOTARY_KEY` is set, then writes a DMG and the
update zip. Without `SPARKLE_PUBLIC_KEY` the app carries no updater, since Sparkle refuses to start
without a key. `pack.ps1` publishes a self-contained ReadyToRun build and packs it with `vpk`,
signing through Azure Trusted Signing when `AZURE_TRUSTED_SIGNING_METADATA` is set. `pack.sh`
publishes a self-contained build and packs it with `vpk` into an AppImage that updates itself.

## CI

### Mac App Store

The store build is a sandboxed cloud client (`live.cohub.ios`, macOS 14.4+),
connecting to Spaces on the cloud and other computers. It signs in through the system
browser, straight to a social provider when the page names one (`auth.provider`), and keeps
credentials in Keychain. It contains no local Runtime, CLI installer or Sparkle updater; the
website DMG retains those features and its existing pipeline.

```bash
bash apps/desktop/macos/scripts/bundle-app-store.sh 1.2.3 1
```

Without signing inputs this builds an ad hoc app. With `CODESIGN_IDENTITY`,
`INSTALLER_IDENTITY`, `APPLE_TEAM_ID` and `APP_PROFILE_PATH`, it exports a signed
universal PKG. Store certificates cannot replace Developer ID certificates for the DMG.

The `Apple Store` workflow validates the store app on PRs and main. Release tags and
manual runs on main export signed IPA/PKG artifacts; `submit=true` explicitly uploads
them to App Store Connect without submitting for review. The `version` input is the
marketing version (tags use their version); build numbers use the run number and attempt.
Tag commits must belong to main. Signed jobs use `ios-release` / `desktop-release`.
`apple-actions/import-codesign-certs` imports certificates and removes its temporary
keychain automatically; `apple-actions/xcodebuild` archives and exports iOS.
`scripts/apple/prepare-signing.py` validates the saved profiles against those imported
identities, installs them, prepares iOS export options, and removes the profiles afterward.
The short upload script supports our individual API key (`sub=user`); the current
Apple Actions download/upload actions expect a team key with an Issuer ID.

| Variable / secret | Purpose |
| --- | --- |
| `vars.APPLE_TEAM_ID` | Apple development team |
| `APPLE_CERTIFICATE_PASSWORD` | Password for the three P12 files |
| `IOS_DISTRIBUTION_P12` | Base64 Apple Distribution P12 |
| `IOS_APP_STORE_PROFILE`, `IOS_SHARE_APP_STORE_PROFILE` | Base64 iOS profiles |
| `MAC_APP_STORE_P12`, `MAC_APP_STORE_INSTALLER_P12` | Base64 Mac application / installer P12 |
| `MAC_APP_STORE_PROFILE` | Base64 Mac profile with Associated Domains |
| `APP_STORE_CONNECT_KEY_ID`, `APP_STORE_CONNECT_KEY_P8` | Upload key ID and P8 contents |
| `APP_STORE_CONNECT_ISSUER_ID` | Team key issuer; omit for an individual key |

Uploads use the App Store Connect Build Uploads API with either key type and wait
for Apple processing. Retrying an accepted build reuses its upload reservation;
Apple validation failures fail the workflow without submitting for review.

The iOS and macOS store builds share the `live.cohub.ios` Bundle ID and one App Store
Connect record. Add macOS as a platform on the iOS record before uploading the PKG.
Each platform uses its own provisioning profile; the website DMG retains
`live.cohub.desktop`. Device sign-in requires the deployed web AASA route and the existing native
Logto application's `https://cohub.live/mobile/auth/callback` redirect.

### Website distribution

`.github/workflows/desktop.yml` runs for every change to the shells, the CLI or the bridge:

| Trigger | Channel | Version | Published to |
| --- | --- | --- | --- |
| Pull request | `pr/<n>` | `0.<run>.<attempt>` | Installers only; same-repo PRs get a comment with the links |
| Push to main | `dev` | `0.<run>.<attempt>` | Installers, update packages and feeds |
| `vX.Y.Z` tag | `prod` (`desktop-release` environment) | `X.Y.Z` | The same, also attached to the GitHub Release |

Each build tests both cores and compiles the Windows and Linux apps, then packages macOS
(arm64, x64), Windows (x64) and Linux (x64), and publishes them to
`public.cohub.live/desktop/{macos,windows,linux}/<channel>/<arch>/`, signing and notarizing when the
secrets below are set:

- `Cohub-<version>-<env>-<arch>.dmg`, `Cohub-<version>-<env>-x64-Setup.exe` and `Cohub-<version>-<env>-x64.AppImage`, each with a `.sha256`, cached for good
- `Cohub.dmg`, `Cohub-Setup.exe` and `Cohub.AppImage`, the latest of the channel, never cached
- `appcast.xml` (Sparkle), `releases.win.json` and `releases.linux.json` (Velopack) with their packages; Windows and Linux build a delta from the previous release

Without signing secrets the installers still publish, unsigned: macOS asks to allow the app in
Privacy & Security, Windows SmartScreen asks once. Velopack updates need no signature; Sparkle needs
its key pair, so macOS ships without an updater until it is set. The AppImage is never signed; its
`.sha256` sits beside it. The run summary lists every link, and the run fails if a published stable
link does not download. `cohub.live/download` links to the `prod` stable links.

A desktop app that can update itself declares the `app.update` bridge capability: the web page reads
`{ current, ready }` from `app.update.status`, hears `app.update.changed` once an update is
downloaded, and shows it quietly beside the version (About, the account menu). `app.update.apply`
restarts into it.

| Secret / variable | Use |
| --- | --- |
| `MACOS_CERTIFICATE_P12`, `MACOS_CERTIFICATE_PASSWORD`, `MACOS_CODESIGN_IDENTITY` | Developer ID Application certificate |
| `MACOS_NOTARY_KEY_P8`, `MACOS_NOTARY_KEY_ID`, `MACOS_NOTARY_ISSUER` | App Store Connect API key for notarization |
| `SPARKLE_PRIVATE_KEY`, `vars.SPARKLE_PUBLIC_KEY` | EdDSA key pair signing updates (`generate_keys`) |
| `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_CLIENT_SECRET` | Azure Trusted Signing identity |
| `vars.AZURE_TRUSTED_SIGNING_ENDPOINT`, `…_ACCOUNT`, `…_PROFILE` | Azure Trusted Signing account |
| `PUBLIC_ASSET_OSS_ACCESS_KEY_ID`, `PUBLIC_ASSET_OSS_SECRET_ACCESS_KEY` | CDN upload, shared with Android |

Losing the Sparkle private key means existing macOS installs can no longer update; keep it
backed up outside GitHub.

## Next

- Windows on Arm and Linux on Arm.
- Flatpak, with WebKitGTK from the GNOME runtime.
