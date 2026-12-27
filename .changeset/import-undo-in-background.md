---
'@objectstack/spec': minor
'@objectstack/rest': patch
'@objectstack/client': patch
'@object-ui/types': patch
'@object-ui/i18n': patch
'@object-ui/plugin-grid': patch
'@object-ui/console': patch
---

fix(rest): the undo of a background import runs in the background, shows its progress, and can be run again after it was cut off

Clause-②: yes (widening)
Metadata-protocol: added

- **What was wrong.** `POST /data/import/jobs/:jobId/undo` reverted every row inside the request: 400 rows took almost three minutes on a remote database, with no sign of progress. When the request was cut off, each later undo reported the records already deleted as failures, and the job could never read as undone.
- **A long undo now answers before it ends.** The route waits about three seconds. An undo that has ended by then answers as before. A longer one answers `success: false, running: true` with the counts so far and goes on in the background. ⚠️ A caller that waited for the whole undo in one request now has to poll, whenever the undo takes longer than those three seconds: read `GET /data/import/jobs/:jobId` until `undo.state` is not `running`; `revertedAt` is set once every row is reverted.
- **New response keys, all optional.** `running` on the undo answer. `undo` on the job's progress, results and history rows: `state` (`running`, `interrupted`, `finished`), `startedAt`, `total`, `processed`, `deleted`, `restored`, `failed`; on progress and results also `failures` and `unrecorded` once the undo is not running.
- **One undo at a time.** While one runs the job is not `undoable`, and a second request starts nothing and answers how far it got.
- **An undo that was cut off can be run again.** What is reverted is recorded as it goes. An undo whose server went away reads `interrupted` once a caller has polled it for about two minutes, or at its first read after 15 minutes, and undoing again goes on with the rows that remain.
- **The server keeps answering while an undo runs.** On SQLite an undo used to hold every other request until its last row.
- **A created record that no longer exists counts as undone,** not as a failure. It is not counted in `deleted`.
- **Console.** The import history and the cancelled-import screen show how far an undo is, follow one started elsewhere, and say when one was cut off.
- Rows are still reverted one at a time, each under the object's hooks, permissions, record locks and recycle bin.
