---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

`space.files.get(path)` reads a file in one call: it returns a `SpaceFile` with `text()`, `json()` and `bytes()`, or `null` when nothing is at `path`. It waits while the file is prepared for delivery (`timeoutMs`, default 15 s), fetches CDN-delivered bytes without credentials, and decodes base64 for you; a symlink in a cloud Space throws `symlink_not_supported` (a local Runtime follows it) and a file still not ready throws `file_preparing`, never `null`. Concurrent calls share batched requests. `checkpoints(id).files.get(path)` reads saved files the same way.

`space.files.stat(path)` describes an entry without reading it (`SpaceFsEntry | null`), served by the new `GET /api/spaces/:id/fs/stat`. `GET /fs/file` accepts `waitMs` (up to 20 s) to hold a read while the file is prepared; the SDK sends it when it retries.

`readBoardId(files, path)` and `symlinkOf(error)` are exported: a symlink error carries the link, so viewers can show where it points. `files.read()`, `checkpoints(id).files.read()`, `files.readMany()` and per-call `fetch` arguments on file reads are deprecated; `read()` keeps working for existing apps.
`cohub spaces files cat --json` and `cohub spaces checkpoints show --json` print `{ path, name, size, mimeType, mtimeMs, url, content }`: `content` is a text file's content up to 10 MB, also when it is served from the CDN, and `null` otherwise; `cat` writes the bytes of any file. `checkpoints show` writes the file's exact bytes like `cat`, and refuses binary content on a terminal.

Hosts: no action.
