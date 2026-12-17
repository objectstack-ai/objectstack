---
'@objectstack/spec': patch
'@objectstack/objectql': patch
'@objectstack/plugin-security': patch
'@objectstack/driver-sql': patch
---

feat(objectql): a by-id update can be made conditional on the values the caller read (`expect`, compare-and-set)

Clause-②: yes (widening)
Metadata-protocol: none

`IDataEngine.update` takes a new in-process option on a by-id update, `expect: { <field>: <value as read> }` (`UpdatePreconditionOptions` in `@objectstack/spec/contracts`). The write lands only if the stored record still holds those values, and the comparison is in the driver's own UPDATE statement, so an edit that lands between your read and your write is not overwritten, to the grain of the values you compare (an instant compares at 1 ms, below):

```ts
const row = await engine.findOne('account', { where: { id } }, { context });
// … work that takes a while …
await engine.update('account', { id, summary }, { context, expect: { updated_at: row.updated_at } });
```

- A match writes as any by-id update does: hooks, field security, read-only strips, `strictReadonlyWrites`, validation, formulas and the event are unchanged.
- No match writes nothing, runs no `after*` hook and throws `409 CONCURRENT_UPDATE` (`ConcurrentUpdateError`, branch on `code`), the code the data door's `expectedVersion` already answers. Its message reads "The record changed since it was read". Read the record again and decide whether to retry.
- Pass the value an engine read returned. Each key must be a stored field the object declares (or `id`, `created_at`, `updated_at`), and each value a string, finite number, boolean or `null` (stored empty). An empty `expect`, an operator, an array, a `Date` (pass its `toISOString()`), `undefined`, an undeclared field, a `formula` field, or `expect` on a `where` / `multi` update is refused before anything runs.
- An instant compares at 1 ms. On a `datetime` field and on `created_at` / `updated_at` the value is the ISO string a read returned (or epoch milliseconds), and it matches any stored value in that millisecond. PostgreSQL stores microseconds and a read presents milliseconds, so this is what makes `expect: { updated_at }` match there at all. Two writes inside one millisecond can leave `updated_at` reading the same; compare another field as well when that matters.
- `expect` is judged like a filter: a non-system caller cannot compare a `secret` or `password` field (`400 INVALID_FIELD` at `expect`), and with `@objectstack/plugin-security` mounted a field the caller cannot read is refused `403`, as a `where` on it is.
- In-process only, like `strictReadonlyWrites`: it is not part of the serializable `EngineUpdateOptionsSchema`, and no REST body can set it. A driver without a conditional `updateMany` writes unconditionally and logs a warning once, so the protection is only as strong as the driver under the object.

Nothing changes for an update that does not pass `expect`.
