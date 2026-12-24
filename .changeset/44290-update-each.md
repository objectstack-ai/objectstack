---
'@objectstack/spec': patch
'@objectstack/objectql': patch
'@objectstack/runtime': patch
'@objectstack/lint': patch
'@objectstack/cli': patch
---

feat(objectql): change many rows of one object in one call, each with its own values and its own condition

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: owed: `objectstack-data` teaches `updateEach` in the body-writes section, in a pull request of its own.

A document that posts many lines updated its rows one call at a time, and each call is several round trips to the database. `updateEach` takes the whole list:

```ts
const { changed, unchanged } = await engine.updateEach('stock', [
  { where: { id: 'a', on_hand: 100 }, data: { on_hand: 97 } },
  { where: { id: 'b', on_hand: 40 }, data: { on_hand: 43 } },
], { context });
```

- Each entry names one row by `id` and may add conditions beside it. It is the conditional update `update(data, { where, multi: true })` of that row: the same permissions, hooks, validation, audit entries and events, and the same refusals.
- An entry whose condition no longer holds, or whose row is gone, is named by its position in `unchanged`. A refused entry fails the call.
- All or nothing: with no transaction open, the call opens one, where the object is on the default datasource and its driver has transactions.
- All before hooks run first, then the write, then all after hooks, in list order. Two entries for one row run one after the other.
- Where the driver can lock the rows it reads, the rows of a list are read by one statement and written together. On other drivers the entries run one by one, with the same answer.

A hook, action or job body calls it as `ctx.api.object('stock').updateEach([...])` and needs `api.write`. No REST route, flow node or AI tool takes it.

New in `@objectstack/spec`: `IDataEngine.updateEach` (optional), `IScopedObjectRepository.updateEach`, `HookObjectApi.updateEach`, and the types `EngineUpdateEachEntry` and `EngineUpdateEachResult`. Code that implements `IScopedObjectRepository` or `HookObjectApi` itself, a test double for example, has to add the method.
