# Blender GPU renders

Build the scene, bake simulations and check dependencies in the CPU Space. Submit only a `.blend` and the external files it needs, using Space paths. Use Blender-relative paths for dependencies. The GPU worker renders the active scene camera with Cycles OptiX; the default sample count comes from the project.

```sh
cohub blender render product.blend --frame 1 --samples 32 --asset light.exr -o preview.png
cohub blender render product.blend --frames 1-240 --asset light.exr -o product.mp4
cohub tasks get <task-id> --json
cohub tasks stop <task-id>
```

`client.tasks.renderBlender(spaceId, { scene, assets, first, last, samples, output }, requestId)` returns `{ taskRunId }`. Pass the same UUID with `--request-id` to retry a submission. A new request ID creates a new task. `output` defaults to a new file in the Space root. Its parent must exist. Tasks reports phase, frame counts and the saved path; the destination is never overwritten. Video uses the scene frame rate, H.264 and no audio. The renderer does not run user scripts, install plugins or render video editor strips. Missing or unbaked dependencies, unsupported drivers and non-file dependencies can prevent a render.

## Connecting a render queue

Rendering is disabled by default. Set `BLENDER_GRANTS` to a comma-separated list of explicit `spaceUUID/ownerID` pairs on both the API and the dispatcher. Only cloud Space owners with command and file permissions can submit. Each account may submit 20 jobs in 24 hours, with three outstanding and one in flight. `BLENDER_MAX_IN_FLIGHT` limits the dispatcher's concurrent attempts across accounts (default 2).

Run `node dist/blender/main.js` from the built API package as a supervised process. Give it the API's database, realtime Redis and Linux Space mounts (`DATABASE_URL`, `REDIS_URL`, `SPACE_STORAGE_ROOT`), plus a session-affine `BLENDER_DIRECT_DATABASE_URL` for a Postgres leadership lock. Configure `BLENDER_S3_ENDPOINT`, `BLENDER_S3_REGION`, `BLENDER_S3_BUCKET`, `BLENDER_S3_ACCESS_KEY_ID` and `BLENDER_S3_SECRET_ACCESS_KEY` only on this process. Use a private HTTPS virtual-host-style S3 bucket supporting conditional PUT and lifecycle expiration of staging and cache objects.

Set `BLENDER_REDIS_URL` on the dispatcher and the render workers to the same dedicated Redis 6.2+ broker. Both read `BLENDER_NAMESPACE` (default `dramatiq`) and `BLENDER_QUEUE` (default `cohub_blender`). Use a private network, authenticated TLS for remote connections and a no-eviction policy. Protect this Redis as a trusted service: it holds expiring signed requests. The operator controls the number, hardware and lifetime of workers independently of Cohub.

### Worker protocol

- The dispatcher verifies input versions, stages up to 16 GiB in reusable 64 MiB SHA-256 parts scoped to the Space, and enqueues a Dramatiq RedisBroker message. The `render_blender` actor receives only `task_id` and `params: {attempt_id}`. Each ID is a UUID. The task ID is the Dramatiq message ID and the attempt ID is the Redis message ID.
- The worker uses `GETDEL` on `<namespace>:render:<task_id>:<attempt_id>:manifest`. A missing manifest means the delivery has already been claimed, expired or cancelled. The JSON contains `spec` (scene, first, optional last and samples), `inputs` (paths and ordered parts with URL, byte count and digest), a conditional output PUT ticket and a deadline in Unix milliseconds. Signed URLs must stay out of logs. Files travel over HTTPS.
- The worker writes JSON to the sibling `:progress` key with `SET XX KEEPTTL`. Report `phase` (`downloading`, `rendering`, `encoding`, `uploaded` or `failed`) and `done` (frame count). For `uploaded` include the byte count as `bytes` and the lowercase SHA-256 `digest`. The dispatcher verifies up to 2 GiB and publishes the file in the original Space. Revocation removes the manifest and progress key. Workers stop on a missing progress key.
- Admission and broker wait each have a 15-minute limit. The reference actor has a 45-minute time limit; the attempt expires 55 minutes after admission. A dispatcher restart follows the persisted attempt. Rendering is not automatically retried. A lost worker can leave a task waiting until its deadline.

### Reference Dramatiq worker

Run on an isolated Linux host with Blender 5.2.2 at `/opt/blender/blender`, Python 3.11+, Bubblewrap, FFmpeg with libx264, NVML and OptiX drivers. Set `BLENDER_SCRATCH` to a private, writable directory. The worker needs access to Redis and the signed storage endpoints. Blender runs with an isolated network, read-only project and writable output.

Start one process per GPU, assigning each a distinct `BLENDER_GPU_INDEX` (NVML index, default `0`). The worker exposes only that GPU to Blender and limits prefetch to one. Before claiming work it requires at least `BLENDER_MIN_FREE_MIB` (default `8192`) of free memory and at most `BLENDER_MAX_GPU_LOAD` (default `20`) percent GPU utilization. Busy workers leave jobs in Redis for other workers. These thresholds apply only to new work.

```sh
cd apps/blender
python -m pip install -r requirements.txt
BLENDER_GPU_INDEX=0 dramatiq worker:broker --processes 1 --threads 1
```

### Local checks

From the repository root, use a disposable local Redis and put the worker dependencies on `PATH`. The integration test checks capacity limits, prefetch and unavailable-device behavior. Set `BLENDER_GPU_INDEX` to an idle device to also test live delivery and invalid project rejection. The CPU check needs Blender, FFmpeg and ffprobe.

```sh
BLENDER_REDIS_URL=redis://127.0.0.1:6379/0 node --import tsx --test apps/api/tests/blender.integration.ts
blender -b --factory-startup --disable-autoexec --python-exit-code 1 --python apps/blender/check_render.py
```
