---
'@objectstack/runtime': patch
'@objectstack/objectql': patch
'@objectstack/lint': patch
---

fix(runtime): a hook body's change to `ctx.result` reaches the caller

Clause-②: yes
Metadata-protocol: none
Skills-docs: follow-up owed — skills/objectstack-data/references/data-hooks.md

A hook on an `after*` event may change `ctx.result`: edit a record in place, drop or add rows, remove a key, assign a new list or record, answer `null`, or answer `false` on a delete. From source that always reached the caller. `os build` lowers an inline handler into a `body` that runs in the sandbox, and a body worked on a copy that was then thrown away, so the same hook changed nothing in a built app. Now it does the same on both. It applies to every body: lowered by the build, or authored as `body`. An app built before this release needs no rebuild.

**What a built app answers changes.** Before you upgrade, look for hooks on `afterFind`, `afterInsert`, `afterUpdate` or `afterDelete` that change `ctx.result`. If one of them was written and never seen to do anything in the built app, it does it now: check that its change is still the one you want. `afterFind` also runs for a single record, where `ctx.result` is that record and not a list, and for the records a lookup expands. A list read whose hook leaves something other than a list is refused (`FIND_HOOK_RESULT_NOT_ARRAY`), as it is from source.

- A value the body did not change keeps the engine's own type: a date stays a date, bytes stay bytes. That holds in a rebuilt record (`{ ...row, title }`) for every value left under its own key.
- All of the change arrives, or the read or write fails. A result that holds a function, a symbol, a cycle, an un-awaited promise or a class instance is refused with an error that names the hook and the key, under `onError: 'log'` too, and it is not retried. A write refused under `'log'` keeps its stored row, because the write door opens its own transaction only for a hook that can abort the operation.
- A body that throws or runs out of time changes nothing. Under `onError: 'log'` the caller is answered with the result as it was before that hook, as before.
- A key that holds `undefined`, and an object the result holds in two places (one related record under two rows), are now visible to the body as they are to a handler.
- The change of an `async: true` hook is not used, because the caller does not wait for it. `os validate`, `os build` and `os lint` warn about one with the new rule `hook-async-result-write`, and the runtime logs one warning per hook when a run did change the result.
- On a `before*` event nothing changes: the operation sets its own result.
