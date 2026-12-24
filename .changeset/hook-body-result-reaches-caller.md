---
'@objectstack/runtime': patch
'@objectstack/objectql': patch
'@objectstack/lint': patch
'@objectstack/spec': patch
'@objectstack/types': patch
---

fix(runtime): a hook body's change to `ctx.result` reaches the caller

Clause-②: yes
Metadata-protocol: none
Skills-docs: none — `skills/objectstack-data/references/data-hooks.md` already lists `ctx.result` as mutable on an `after*` event and says nothing of a body that ends after its `timeoutMs`, so nothing in it becomes false

A hook on an `after*` event may change `ctx.result`: edit a record in place, drop or add rows, remove a key, assign a new list or record, answer `null` on a single read or an update, or answer `false` on a delete. The change reaches the caller from a `body` as it does from source. It applies to every body: lowered by the build, or authored as `body`. An app built before this release needs no rebuild.

**What a built app answers changes.** Before you upgrade, look for hooks on `afterFind`, `afterInsert`, `afterUpdate` or `afterDelete` that change `ctx.result`. Check that the change each of them makes is the one you want in the answer. `afterFind` also runs for a single record, where `ctx.result` is that record and not a list, and for the records a lookup expands. What a hook leaves is checked against what the operation can answer with, as it is from source: `FIND_HOOK_RESULT_NOT_ARRAY` on a list read, `FIND_ONE_HOOK_RESULT_NOT_RECORD` on a single read, `UPDATE_HOOK_RESULT_NOT_WRITE_SHAPE` and `DELETE_HOOK_RESULT_NOT_WRITE_SHAPE` on an update and a delete. An insert has to be answered with a record: that is not checked, and the data API answers `500` to a `null` although the record is stored. The answer to a wrong shape on an update or delete does not say that the write is stored either.

- A value the body did not change keeps the engine's own type: a date stays a date, bytes stay bytes. That holds in a rebuilt record (`{ ...row, title }`) for every value left under its own key.
- All of the change arrives, or the hook's read or write fails. A result that holds a function, a symbol, a cycle, an un-awaited promise or a class instance is refused with an error that names the hook and the key, under `onError: 'log'` too, and it is not retried. When the refused read is the one a lookup expands, the field keeps its bare ids and the read around it answers.
- A write refused that way is rolled back where it can be: under `'abort'`, beside another hook that can abort the operation (one with a `condition` and a `before*` hook count), and inside a transaction its caller rolls back. Where nothing rolls it back, as for an object whose one hook declares `onError: 'log'`, the record is stored, and the error says so in its message and in `userMessage`: do not send the write again. The answers of the data API and of an action carry `userMessage`. The code is `INTERNAL_ERROR` and the status 500.
- A stored write is finished before that error reaches the caller: the later hooks, the other rows of a batch, the roll-up recompute, the realtime event and, on a delete, the release of secret handles run as after any write. Where the write can still roll back, the error stops it at once.
- After an insert or update, a change made in place can also reach the roll-up recompute and the realtime event, which read the record the hook was given. A new record does not reach those two. Either way the stored row is not changed, and every later hook on the event reads what the hook left as `ctx.result`. The audit log and the activity timeline record the stored values, whatever a hook left. To change the answer after all the other hooks, give the hook a high `priority`, such as `1000`: a lower number runs first, and the default is `100`.
- When a body ends after the hook's own `timeoutMs`, its change to `ctx.input` or `ctx.result` is not used. A body that throws changes neither. Under `onError: 'log'` the operation goes on with the input, and answers with the result, as it was before that hook.
- A key that holds `undefined`, and an object the result holds in two places (one related record under two rows), are visible to the body as they are to a handler.
- The change of an `async: true` hook is not used, because the caller does not wait for it. `os validate`, `os build` and `os lint` warn about one with the new rule `hook-async-result-write`, and the runtime logs one warning per hook when a run did change the result.
- On a `before*` event a change to `ctx.result` is still not used: the operation sets its own result.

New exports: `HOOK_ASYNC_RESULT_WRITE` (`@objectstack/lint`), and three optional members on the script-runner types of `@objectstack/runtime`: `ScriptRunOptions.resultChange`, `ScriptResult.resultChange` and `ScriptResult.resultChanged`. The operation-message catalog of `@objectstack/spec` has four new keys an app can translate: `record_saved_unanswered`, `record_saved_unanswered_opaque`, `record_deleted_unanswered` and `record_deleted_unanswered_opaque`.
