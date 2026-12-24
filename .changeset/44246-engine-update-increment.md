---
'@objectstack/spec': minor
'@objectstack/objectql': patch
'@objectstack/plugin-security': patch
'@objectstack/driver-sql': patch
'@objectstack/driver-turso': patch
'@objectstack/lint': patch
---

feat(objectql): one update can change a number by an amount, with a bound ("take 3 if there are 3")

Clause-②: yes (widening)
Metadata-protocol: added — `supports.atomicIncrement` is a new key a driver author can write on `DriverCapabilities`, recorded in `packages/spec/authorable-surface/data.json`.
Skills-docs: none: the option is taught in `objectstack-data` once every driver has an answer for it; until then this note and the type's doc comment are the reference.

`engine.update` by id takes `increment`, beside `expect`:

```ts
await engine.update('stock', { id }, { context, increment: { qty: { by: -3, min: 0 } } });
```

Reading the number, subtracting and writing it back sells more than there is when two people buy at once. With `increment` the row is locked, the new number is judged on it, and the database adds the amount and checks the bound.

- `min` and `max` are optional and inclusive. Past one, nothing is written and the answer is `409 INCREMENT_OUT_OF_BOUNDS`, a new code, naming the field, the bound and the amount.
- Hooks, field rules, validation rules, roll-ups and permissions see the new number as they see any written value. A caller who cannot read or cannot edit the field gets 403.
- An empty field is refused, never read as 0. A read-only field is refused, never dropped. A `beforeUpdate` hook may refuse the write but not change the number.
- PostgreSQL, MySQL and SQLite only. Other drivers, remote Turso, a field stored in a 4-byte float column, and an object outside the default datasource with no transaction open on its own answer `501 NOT_IMPLEMENTED` and write nothing.
- The write runs in a transaction, so the row stays locked until its hooks and roll-ups are done.

An update without `increment` runs as before. A driver declares the new capability bit `supports.atomicIncrement`; without it the option is refused. New exported type in `@objectstack/spec/contracts`: `UpdateIncrementOptions`.
