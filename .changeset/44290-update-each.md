---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@objectstack/objectql': patch
'@objectstack/runtime': patch
'@objectstack/cli': patch
---

feat(objectql,runtime,lint,spec)!: change many rows of one object in one call, each with its own values and its own condition

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up #44628

<!-- adr-0087: registered body-update-each-write-refused -->

**BREAKING** for four kinds of body that call `updateEach`: a save, a publish, `os validate`, `defineStack` or `defineJob` now refuses them where it already refused the same write spelled any other way:

| FROM | TO |
|:--|:--|
| a `type: 'script'` action whose body calls `ctx.api.object(X).updateEach(…)` without `api.write` in `body.capabilities`: saved, then threw at every run | refused as `action-body-write-capability-undeclared`; declare `api.write` in the action's `body.capabilities` |
| a hook whose body calls `ctx.api.object(X).updateEach(…)` without `api.write` in `body.capabilities`: saved, then threw at every run | refused as `hook-body-capability-undeclared`; declare `api.write` in the hook's `body.capabilities` |
| a `runAs: 'system'` hook, or a `type: 'script'` action, whose body calls `ctx.api.object('sys_user_position' \| 'sys_user_permission_set' \| 'sys_invitation' \| 'sys_member').updateEach(…)`: saved, then threw at every run | refused at `body.source` with the existing prescription (a `runAs: 'user'` hook or flow, or the organization endpoints) |
| a job (`jobs[]`) whose body calls `updateEach` on one of those four objects: accepted, then threw at every run | refused at `body.source` by `JobSchema`, with the prescription it has for the other write calls (a person makes the grant, or the organization endpoints) |

None of the four ever worked: before this change each threw `TypeError: not a function`, because the sandbox had no `updateEach`. Stored metadata is not rewritten or refused at boot; the next save of such a body is refused with the fix named.

**BREAKING** for code that implements `IScopedObjectRepository` or `HookObjectApi` itself, a test double for example: both have a new required member, `updateEach(entries)`. FROM an object without it TO the same object with `updateEach`, which may throw where the double does not need it. Code that only calls these interfaces changes nothing.

A document that posts many lines updated its rows one call at a time, and each call is several round trips to the database. `updateEach` takes the whole list:

```ts
const { changed, unchanged } = await engine.updateEach('stock', [
  { where: { id: 'a', on_hand: 100 }, data: { on_hand: 97 } },
  { where: { id: 'b', on_hand: 40 }, data: { on_hand: 43 } },
], { context });
```

- Each entry names one row by `id` and may add conditions beside it. It is the conditional update `update(data, { where, multi: true })` of that row: the same permissions, hooks, validation, audit entries and events, and the same refusals.
- `unchanged` holds the positions of the entries that changed nothing: the row is gone, the caller may not change it, it does not meet the entry's conditions, or every field of `data` was dropped as read-only. A refused entry fails the call.
- All or nothing needs a transaction. With none open, the call opens one, where the object is on the default datasource and its driver has transactions; elsewhere the entries before a refused one stay written. In an open transaction, a caller that catches the refusal and commits keeps what was written before it.
- In a transaction of the object's own datasource, on a driver that declares `supports.lockRows` (SQLite, PostgreSQL, MySQL), the rows of a list are read together: all before hooks run first, then the write, then all after hooks, in list order. So a before hook does not see the new values of an earlier entry, as in a `multi` update. Two entries for one row run one after the other. On PostgreSQL the rows are also written in one statement, unless a hook or an audit entry wrote in between.
- Elsewhere (MongoDB, the in-memory driver, a remote Turso database, an object on another datasource than the transaction, or with no transaction) the entries run one by one, hooks and write of one before those of the next, so a before hook sees what earlier entries wrote. So does every list on an object with a reference to itself (`lookup`, `master_detail` or `tree`), on an object whose own records are added up in a roll-up of it, directly or through the roll-ups of other objects, on an object with a validation rule that reads a related record (`record.account.status`), with a `readonlyWhen`, a `requiredWhen` or the `visibleWhen` of a required field that reads `parent`, or with a stored computed field whose `expression` reads a related record, and on a platform object (`sys_*`, or `isSystem: true`). So does a list with a condition on a related record (`{ id, account: { tier: 'gold' } }`). So does a list in which one entry spells the `id` of a row that was read unlike the row does (`07` for `7`, upper case for lower case): the whole list, or, where a row is named twice, the part between two such repeats. Two spellings of one `id` are not put in order when neither entry met its conditions at that read. If a hook then makes the first one's conditions hold, the second is read before the first has written. It is left in `unchanged`, or, where its own conditions hold before and after that write, it is written, and its hooks were handed the earlier row. Pass each `id` as it was read.

A hook, action or job body calls it as `ctx.api.object('stock').updateEach([...])` and needs `api.write`. No REST route, flow node or AI tool takes it.

New in `@objectstack/spec`: `IDataEngine.updateEach` (optional), `IScopedObjectRepository.updateEach`, `HookObjectApi.updateEach`, `BodyObjectApi.updateEach`, and the types `EngineUpdateEachEntry` and `EngineUpdateEachResult`.
