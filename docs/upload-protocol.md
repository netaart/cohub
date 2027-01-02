# Resumable upload protocol (v2)

The API owns a transfer session. Storage credentials are short-lived and must not be persisted or sent to the message API. The legacy `POST /api/public-assets/uploads` (`presigned_put_v1`) is unchanged. Upgrade both API and fs-api before enabling new clients. A 404/405 on the initial transfer route on a legacy server means a draft must remain **local** until the user explicitly commits it.

## Control requests

Use authenticated JSON requests to `/api/public-assets/transfers/{id}`. Generate one UUID per logical file, keep it through retries, and never reuse it for changed content. Scope checkpoints to the API origin and authenticated user. Sessions live for 24 hours. The control plane supports at most 3,000 requests per user per minute in addition to the file/byte quota.

1. **Start or reconcile:** `POST` to the base path. Example:

   ```json
   {"purpose":"chat_attachment","stage":true,"file":{"filename":"model.zip","mimeType":"application/zip","size":104857600}}
   ```

   Use `chat_attachment`, `generation_input`, or `app_source`. App sources require `spaceId`, a UUID `sessionId`, and `app.manage`. For a private Space upload use the request below instead. Repeat the exact start request to get server state and fresh credentials. Do not create a new ID after a lost response.

   - `{"mode":"single","request":{...}}`: PUT the whole file with the signed create-only headers and complete with an empty parts list. On 409/412, reconcile with the same transfer ID before treating the PUT as failed. Only immediate uploads may use this mode. A direct PUT can be public before confirmation.
   - `{"mode":"multipart","partSize":8388608,"parts":[...],"requests":[...]}`: `parts` contains confirmed `{number,etag}` records. `requests` is the first window of signed requests for missing parts. `stage:true` always uses multipart, including a single short part. Staging transfers data to storage but does not assemble a public object.
   - `{"mode":"complete","result":{...}}`: already committed. Reuse the receipt. The API reconciles an ambiguous completion against the unique object key, not by retrying the whole upload.

2. **Sign more parts:** `POST /parts` with `{"numbers":[13,14]}` (1–12 numbers per request). The response has `requests` as above. A signed request has `uploadUrl`, optional `headers`, `expiresAt`, and, for multipart, `number`. Numbers start at 1. Read the range starting at `(number - 1) * partSize` through the lesser of `number * partSize` and the file size (exclusive). Never assume a fixed part size.

3. **Transfer:** PUT raw bytes to the signed URL. Use only the supplied storage headers; the browser sets Content-Length automatically. Do not send API credentials or cookies. On 2xx keep the exact `ETag` including quotes. Limit parallelism across files, not per file. Retry temporary failures with bounded jittered backoff and respect `Retry-After`. Re-sign on expiry. After reconnection, reuse parts only when local contents and stored ETags match; the ETag itself is **not** a file digest.

4. **Commit:** only on explicit send for drafts. `POST /complete` with `{"parts":[{"number":1,"etag":"\"opaque\""}]}`. Include every part in order. The server compares storage lengths and ETags before assembly. Replay is safe. A public receipt has `transferId`, `purpose`, `objectKey` and `publicUrl`. Anyone holding that URL can read the asset. A private Space receipt has only `transferId` and `purpose: "space_upload"`. Committing does not send a message.

5. **Discard:** `DELETE` the base path. Cancels uncommitted multipart storage and releases reserved bytes in the same quota window. Request and file starts still count. A commit already accepted is not reversible by DELETE. For abandoned tabs configure bucket cleanup as described below.

A `409 upload_busy` indicates overlapping control operations; back off and retry. `upload_conflict`, `upload_incomplete`, `upload_part_changed` and `422 upload_size_mismatch` require reconciling the original plan or correcting the source. `410 upload_expired` or `upload_cancelled` requires a new transfer. `429` carries `retryAfterSeconds`. Never log signed URLs or raw storage responses.

## Space files and Sandbox imports

Send `resumable: true` with the existing `POST /api/spaces/{spaceId}/fs/uploads` body. For each plan entry:

- `uploadUrl`: perform the legacy signed PUT.
- `transferId`: use it as the v2 transfer id. Start with `{"purpose":"space_upload","spaceId":"…","uploadId":"…","entryId":"…"}`. The server resolves the private target from the authenticated manifest, including the original destination version.
- `downloadUrl`: no PUT. For `sandbox_tmp` pass the matching chat receipt's `transferId`, URL and size in the original entry. Each confirmed same-owner receipt credits one import; subsequent uses count against quota.

After all transfers succeed, `POST /api/spaces/{spaceId}/fs/uploads/{uploadId}/complete?async=1` with `{"entries":[{"id":"…"}]}` for the full batch. On 202, poll `GET /api/spaces/{spaceId}/fs/uploads/{uploadId}/status` (up to five seconds per wait). Pending states are `queued` and `importing`. A 200 returns `{ok:true,uploaded:[...]}`. Retry status reads after disconnect; cancelling the wait does not roll back an accepted installation. Workspace conflicts remain 409s. Omitting `async=1` preserves synchronous completion.

An interrupted connection, `upload_busy` or `upload_status_unavailable` does not establish that the import failed. Query the same upload ID. `upload_conflict`, `upload_size_mismatch`, `upload_incomplete`, `upload_import_failed`, `upload_expired` and `sandbox_unsupported` require a new plan after resolving the issue. Confirm replacement first: the new plan takes a fresh snapshot of the destination.

## Deployment checks

API, fs-api and Agent must share Redis (Redis 7+ for reservation window tracking). Deploy the Agent first so it can persist completed imports before queue eviction. Configure both API deployments with the same user-upload settings and buckets. Grant the API multipart create, list parts, complete and abort access, and HEAD access, in addition to existing direct PUT/GET capabilities. Keep the Space bucket private. For **both** buckets allow PUT from every supported web origin, allow Content-Type, Content-Disposition, Cache-Control and If-None-Match and expose ETag. For OSS also allow `x-oss-forbid-overwrite`. Configure **abort incomplete multipart uploads** after one day; this is distinct from deleting committed objects. Never add a one-day expiry to committed chat attachments. Check the lifecycle and CORS rules before rollout. Smoke-test selection without commit, cancellation, a multi-part upload with a short last part, renewal, a lost completion reply and a concurrent workspace edit on the target storage provider.
