---
'@objectstack/objectql': patch
'@objectstack/lint': patch
'@objectstack/runtime': patch
'@objectstack/core': patch
'@objectstack/types': patch
'@objectstack/spec': patch
---

fix(objectql): a write that is stored says so, or answers its record, when a hook spoils its answer

Clause-②: yes
Metadata-protocol: none

An `after*` hook can leave a `ctx.result` that the operation cannot answer with. The caller then gets an error, although the record may be stored or deleted. That error now says so.

- **Update and delete.** `UPDATE_HOOK_RESULT_NOT_WRITE_SHAPE` and `DELETE_HOOK_RESULT_NOT_WRITE_SHAPE` keep their code and the status 500. When the write is stored, the message says it, and the answer carries `userMessage` in the caller's language: do not send the write again. A write that was rolled back, or that is still open in the caller's own transaction, says nothing of the kind.
- **A stored write is finished before the error reaches the caller.** The other rows of a batch, the roll-up recompute, the realtime event and, on a delete, the release of secret handles run as after any write. When something after the refusal fails as well, the caller still gets the refusal, and the other error is in the log.
- **Import.** A row that is stored although its write answered such an error now counts as created or updated, with `ok: true`. Its `error` says that the row is stored, and its `code` is the code of the write's error. It carries the id of the record, also where the database makes the id, and an undo of the import covers it. The one exception is a row created in a batch to which a `beforeInsert` hook gave an id of its own: its `id` is then the one the import sent, and an undo does not delete the record. The import never sends such a row again, so the in-memory driver no longer stores it twice. If your code treats every row with an `error` as failed, read `ok` instead.
- **Insert.** When the `afterInsert` hooks leave a value on `ctx.result` that is no record, the insert now answers the record it stored, and logs one warning that names the object and says what was left. This holds for `null` and `undefined`, for a text, a number, a boolean, a list and a `Date`, and in a batch for each row on its own. With `null`, `POST /data/OBJECT` answered `500` and now answers `201`; a batch create reported such a row as failed and now reports it as created; a create of many rows and `engine.insert` answered `null` in place of the record. Any other such value was answered as the hook left it. A record of another shape, also one without an `id`, is answered as the hook left it, as before. To keep a field out of the answer, remove it from the record the hook is given (`delete ctx.result.field`): setting `ctx.result` to `null` or to a text no longer replaces the answer.
- **Lint.** `os validate`, `os build` and `os lint` warn about an `afterInsert` body that sets `ctx.result` to such a value, with the new rule `hook-insert-result-not-record`. It judges only a value written out in the assignment. It stays silent for a hook that also runs on another event which can be answered with the value, when the body tells the events apart.
- **An update that found its row gone** does not say that it is stored, also when the hook's change to `ctx.result` could not be carried back.

New exports: `HOOK_INSERT_RESULT_NOT_RECORD` (`@objectstack/lint`), `sayStoredWrite` and the type `StoredWriteWords` (`@objectstack/objectql`), and `storedWriteOf` (`@objectstack/types`).
