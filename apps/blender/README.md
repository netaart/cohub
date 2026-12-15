# Blender GPU renders

Build the scene, bake simulations and check dependencies in the CPU Space. Submit only a `.blend` and the external files it needs, using Space paths. Use Blender-relative paths for dependencies. The GPU worker renders the active scene camera with Cycles OptiX; the default sample count comes from the project.

```sh
cohub blender render product.blend --frame 1 --samples 32 --asset light.exr -o preview.png
cohub blender render product.blend --frames 1-240 --asset light.exr -o product.mp4
cohub tasks get <task-id> --json
cohub tasks stop <task-id>
```

`client.tasks.renderBlender(spaceId, { scene, assets, first, last, samples, output }, requestId)` returns `{ taskRunId }`. Pass the same UUID with `--request-id` to retry a submission. A new request ID creates a new task. `output` defaults to a new file in the Space root. Its parent must exist. Tasks reports phase, frame counts and the saved path; the destination is never overwritten. Video uses the scene frame rate, H.264 and no audio. The renderer does not run user scripts, install plugins or render video editor strips. Missing or unbaked dependencies, unsupported drivers and non-file dependencies can prevent a render.

## Operator boundary

Disabled by default. Only allow trusted projects after confirming data residency, commercial-use terms, worker isolation and spend limits. Each entry in `BLENDER_GRANTS` is an explicit `spaceUUID/ownerID` pair (comma separated), required in both API and dispatcher. The API checks cloud Space ownership and command/file permissions. Limits: 20 submissions per actor in 24 hours, 3 outstanding, 1 running per actor, 2 running globally. Each attempt uses its own single-GPU ESD Container. Queue and allocation windows are 15 minutes each; the worker has a 45-minute wall limit and the dispatcher stops processing results 55 minutes after claim. The operator pays the provider. No end-user billing or automatic paid retries.

Run `node dist/blender/main.js` from the built API package as a separate supervised process with the same database, Redis and Linux Space storage mounts as the API. Supply `BLENDER_DIRECT_DATABASE_URL` for a session-affine Postgres leadership lock. Only this process receives `AUTODL_TOKEN`, `BLENDER_PROFILE` (JSON with `image`, `regions`, `cards`, `cuda` as an integer, and `maxPrice` in thousandths of CNY/hour), `BLENDER_S3_ENDPOINT`, `BLENDER_S3_REGION`, `BLENDER_S3_BUCKET`, `BLENDER_S3_ACCESS_KEY_ID`, `BLENDER_S3_SECRET_ACCESS_KEY`. Require a private HTTPS virtual-host-style S3 bucket with conditional PUT and lifecycle expiry of staging and cache objects. Use a dedicated AutoDL account with shared storage disabled. Restrict access to the deployment list and command logs: the launch command contains an encoded short-lived manifest URL. Never log signed URLs.

Input versions are checked at submission and again during staging. The dispatcher streams at most 16 GiB of input in 64 MiB SHA-256 parts, reusing unchanged parts within a Space. The worker downloads all required parts for its attempt, writes progress and a single result (up to 2 GiB) through object-scoped signed requests. No inbound worker ports or SSH are required. After a restart the dispatcher resumes the recorded attempt. Ambiguous creates are never repeated. Inspect allocation reconciliation alerts before intervening; a slot remains occupied while shutdown is unconfirmed. Configure independent provider budget alerts and object expiry.

## Worker image contract

The private ESD image needs Blender 5.2.2 at `/opt/blender/blender`, these two scripts at `/opt/render/{worker,render}.py`, Python 3.11+ with `requests`, GNU timeout, Bubblewrap, FFmpeg with libx264, and NVIDIA driver libraries discoverable by the system loader. The selected host must support the required device nodes and namespaces. The worker downloads into `/root/autodl-tmp`. Blender runs with a fresh environment and isolated network, read-only project and writable output. Missing isolation or OptiX fails the job. Verify this on a dedicated GPU before enabling access. Test a missing dependency, cancellation during allocation, concurrent submissions, result checksum, worker exit and confirmed provider shutdown.

For the local CPU render and encoding check (requires `ffmpeg` and `ffprobe`), run from the repository root:

```sh
blender -b --factory-startup --disable-autoexec --python-exit-code 1 --python apps/blender/check_render.py
```
