# Sandbox environments

## Images

The existing `SANDBOX_IMAGE` remains the default. No new configuration is required for existing deployments. Set `SANDBOX_GAME_IMAGE` to register the optional game image. Use immutable image digests in production, or the release tags published by CI.

| Image | Contents |
| --- | --- |
| `default` | Language runtimes, NumPy, Chrome, Xvfb, FFmpeg and build tools; OpenGL/EGL loader libraries; Godot 4.8, Blender 5.3, Mesa software rendering, Vulkan diagnostics, SDL development libraries, CMake and Ninja |
| `game` | Same contents as `default` |

Both images use the same runtime, UID, entrypoint and persistent storage mounts. Every sandbox pod gets a 256 MiB memory-backed `/dev/shm`, charged against container memory. Images do not request a GPU. Prefer Godot's Compatibility renderer; software rendering is not suitable for demanding real-time 3D workloads. Game images are available to all plans when configured; compute remains subject to the space owner's entitlement.

Blender is the official Linux build with its own Python, NumPy and OpenImageDenoise. Cycles renders on the CPU; no global Blender defaults are changed.

Godot export templates, Android SDK, .NET, Unity and Unreal are not bundled. Install project dependencies and any required export tools in persistent workspace directories. Files installed in the container writable layer are temporary and disappear on replacement.

## Preferences

Place `.cohub/sandbox.json` in a project or mod:

```json
{
  "version": 1,
  "image": "game",
  "spec": "boost"
}
```

`image` and `spec` are optional. Only `default`/`game` and `standard`/`boost`/`ultra` are accepted. Files must be valid JSON, at most 16 KiB, and must not escape their workspace. Arbitrary image references, commands, environment variables, mounts and privileges are not accepted.

Preferences merge per field, from lowest to highest priority:

1. Platform defaults (`default`, `standard`).
2. Enabled mods in their existing sort order; later mods override earlier mods.
3. Project file.
4. Explicit space configuration.

Mod preferences are read from the space's published head checkpoint via the existing cached checkpoint reader, not the mutable `latest` directory. Unsaved mod changes do not apply. Status retains each source and revision. A project imported after initial provisioning takes effect on the next sandbox restart.

New spaces inherit unspecified preferences. Existing saved specs remain explicit to avoid changing historical choices. Set an override to `null` to inherit again; an explicit `standard` is different from inheritance.

Unavailable file-requested images fall back to default; excessive compute is capped by the owner's plan. The original request and fallback reason remain visible. Explicit API selections exceeding entitlement or selecting an unregistered image are rejected. Billing lookup failures log a warning and conservatively use standard compute.

Invalid file configurations remain visible in GET status and do not prevent editing settings. Provisioning rejects them before invalidating or deleting an existing Pod, unless both image and spec are explicitly overridden. Resolve the file error or explicitly override both fields before restarting.

File edits and new mod checkpoints do not automatically restart a running sandbox. GET config computes pending changes; the next create, resume, manual restart or recovery resolves preferences again. Mod mount operations retain their existing restart behavior. Local sandboxes are not modified by cloud preferences.

## API and CLI

`GET /api/spaces/:id/config` includes `sandbox.image` and `sandbox.preferences`: requested, effective and applied configuration, explicit overrides, source revisions/errors, warnings, registered images, applicability and pending restart.

```ts
await client.spaces.create({ name: "Game", config: { sandbox: { image: "game" } } });
await client.space(id).updateConfig({ sandbox: { image: "game", spec: "boost" } });
await client.space(id).updateConfig({ sandbox: { image: null, spec: null } });
```

```bash
cohub spaces create --name Game --image game
cohub spaces config SPACE_ID --image game --spec boost
cohub spaces config SPACE_ID --image auto --spec auto
cohub spaces config SPACE_ID --json
```

Image changes require restart. Explicit compute changes retain Kubernetes in-place resize when the image is unchanged. Workspace and asset PVCs are not removed or reinitialized when switching images.

## Build and release

```bash
docker buildx bake -f apps/sandbox/docker-bake.hcl --load

docker build apps/sandbox -t sandbox-default
docker build apps/sandbox --target game -t sandbox-game

docker run --rm --entrypoint bash --shm-size=256m \
  -v "$PWD/apps/sandbox/scripts:/smoke:ro" sandbox-game /smoke/smoke-image.sh
```

CI builds and smoke-tests both targets on the same builder before publishing. Sharing the `base` build allows the images to reuse its layer digests on the registry and on nodes that use both profiles; actual savings depend on the resulting layers and node cache. A shared source revision produces `cohub-sandbox` and `cohub-sandbox-game` tags. Deployment only advances after the build job succeeds, updating both image configuration keys in one ConfigMap patch. Manual workflows refresh the CLI layer in both images. Default builds remain compatible without `--target`.

`apps/sandbox/docker-bake.ci.hcl` adds cache settings on top of the local Bake file, so local builds never require registry or Actions cache credentials. CI imports the inline cache from the published `:latest` images first, so unchanged layers keep their digests across releases and nodes only pull what changed (usually the `cohub-sandbox` binary). The `node` base image is pinned by digest for the same reason; bump it deliberately. Tool versions are Dockerfile ARGs declared directly above the layer that installs them, because a changed ARG invalidates every later layer. Large, rarely bumped tools (Blender, Godot) sit below small, frequently bumped ones, so a routine Chrome or pnpm bump does not make nodes pull Blender again. `@neta-art/cohub-cli` intentionally tracks npm `latest` and is refreshed with `COHUB_CLI_REFRESH`.

Downloads whose upstream publishes checksums (Blender, Godot, Go, ripgrep, jq) are verified at build time against digests pinned next to their versions. After bumping one of those versions, refresh the digests and commit them with the bump:

```bash
apps/sandbox/scripts/pin-checksums.sh
```

### Release-time image prewarming

Before patching the prod API image configuration, CI runs the deployment repository's reviewed copy of `scripts/prewarm-sandbox.ts` for both images. Dev releases skip automatic prewarming. CI reads the API's base scheduling settings and `sandbox-prewarm-targets` in `cohub` (`cohub-dev` for a manual dev run). It never executes commands in API Pods.

The user worker publishes `pools.json` on platform checkpoint save, at startup and every five minutes to recover from failed writes. Only the default override and pools assigned to owners are included, with names, selectors and tolerations only. An invalid placement file leaves the previous ConfigMap intact. Removing the file publishes `[]`, restoring API defaults. An unreadable or uninitialized ConfigMap triggers a GitHub Actions warning and a visible fallback to API defaults.

CI creates one temporary DaemonSet per distinct scheduling target in `cohub-sessions`, waits for readiness, then deletes it. A non-default target with no matching nodes is skipped. Each Pod runs two unprivileged `/bin/sleep` containers with the exact images and `IfNotPresent`; no sandbox process or PVC is involved. The step is best-effort (`continue-on-error`), has a 600-second readiness timeout and reports node counts per target in the job summary.

**First rollout:** apply `deploy/worker/prod/rbac.yaml` (or `deploy/worker/dev/rbac.yaml`) with an administrator identity before rolling out the user worker. The manifest pre-creates the map without owning its data and grants the worker `get`/`update` and CI `get` on this map only. Image-only rollouts do not apply RBAC. Verify `pools.json` is populated before the first sandbox release:

```bash
kubectl get configmap sandbox-prewarm-targets -n cohub -o jsonpath='{.data.pools\.json}'
```

```bash
node scripts/prewarm-sandbox.ts --env dev \
  --image REGISTRY/cohub-sandbox:VERSION \
  --image REGISTRY/cohub-sandbox-game:VERSION --dry-run
```

API settings come from ConfigMaps or literal Deployment env overrides; an empty node selector is rejected. CI needs read access to the API Deployment and its ConfigMaps, plus DaemonSet create/get/delete and Pod/event read access in the sessions namespace. Nodes added later pull on first use. Use fresh tags or digests. If a killed runner leaves a DaemonSet, delete that printed name only.

### Verification and rollout

Smoke tests verify sandbox health, installed runtimes, NumPy, Godot import and software-rendered editor startup, OpenGL availability, Blender CPU rendering with OpenImageDenoise and GLB export, and print every bundled tool's version. Record compressed image size and cold-start timings in the deployment environment before production rollout; these depend on registry and node cache state.

```bash
pnpm rollout:sandbox:dev --dry-run
pnpm rollout:sandbox:prod --image game --dry-run
pnpm rollout:sandbox:prod --image game --limit 5
```

Rollout resolves a target per running cloud space, uses bounded planning concurrency, supports `--image default|game` and leaves dormant/local sandboxes alone. Review the dry-run plan before replacement. Restore the relevant image configuration to its previous tag/digest and rerun the same filtered rollout to roll back; do not change game spaces to the default image as a version rollback.

## Node pool placement

`SANDBOX_NODE_SELECTOR` / `SANDBOX_TOLERATIONS` on the API set where sandboxes run by default. To tune the default pool or send selected space owners to another node pool, add `platform/.cohub/sandbox/placements.yaml` under `PLATFORM_CONFIG_ROOT`:

```yaml
schema: cohub.sandbox.placement.v1
pools:
  default:             # every owner not listed under users
    requestRatio: 0.25
  heavy:
    nodeSelector: { cohub.run/workload: sandbox-heavy }
    tolerations:
      - { key: cohub.run/workload, value: sandbox-heavy, effect: NoSchedule }
    requestRatio: 1    # requests = spec limits × ratio, in (0, 1]; omit to keep spec requests
users:
  <space-owner-uuid>: heavy
```

- Matching uses the space owner, like spec entitlements. Unlisted owners use the `default` pool; without one, or without the file, they keep the API env and spec requests.
- A pool's `nodeSelector` / `tolerations`, including the `default` pool's, replace the API env values when set; `nodeSelector` must be non-empty, `tolerations: []` clears them. Keys and values must be valid Kubernetes labels. Limits always come from the spec. Pods carry `cohub.run/sandbox-pool=<pool>`.
- With a platform config space (`PLATFORM_SPACE_ID` on the worker), edit `.cohub/sandbox/placements.yaml` there; saving a checkpoint publishes it to `/configs/platform`. A workspace edit alone is not published.
- The file reloads on change. An invalid edit is logged and the last valid config stays in effect.
- Placement applies when a Pod is created. Running sandboxes move on their next recreate. A spec change that lands in a different pool is marked pending restart instead of resized in place, so the user decides when to restart, as with any spec change that cannot apply in place.
- The file lists user IDs. Keep the platform config directory non-public, or the list is readable.

## Deferred

GPU node pools/quotas/billing, custom images, Android/.NET toolchains and immutable mod mount generations are separate features. No arbitrary container configuration or dynamic image builder is introduced here.
