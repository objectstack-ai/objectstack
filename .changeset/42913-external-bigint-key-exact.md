---
'@objectstack/core': patch
'@objectstack/objectql': patch
'@objectstack/driver-sql': patch
'@objectstack/driver-sqlite-wasm': patch
'@objectstack/service-automation': patch
---

fix(driver-sql,objectql)!: an external table's bigint key past 2^53 reaches its own row, never the neighbouring one

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is the filter door's answer to a JavaScript number past 2^53 compared with a record key, whose digits were lost before the request arrived, so there is no rewritten form -->

**BREAKING** for a caller that reads or filters by a numeric key past 2^53 as a JavaScript number.

On an external object whose remote table is keyed by a `bigint`, a key past 2^53 was rounded to the nearest JavaScript number, which is another row's key. By the id `9007199254740993`, a GET answered row `9007199254740992`, a DELETE, `deleteMany` and a batch delete removed it, and `updateMany`, a batch update and an upsert changed it, all reporting success. A list answered both rows under the one id. Measured on SQLite, PostgreSQL 16 and MySQL 8.0.

- FROM `id: 9007199254740992` (rounded) TO `id: "9007199254740993"` in every answer, for a key outside ±(2^53 − 1). A key inside that range is still a number. A lookup value on SQLite, MySQL and Oracle answers the same way. Code that types `id` as `number` should accept `number | string` and send back what it was given.
- FROM a filter `{ id: 9007199254740992 }` (a JSON number past 2^53) answering whichever row the rounding named TO `400 INVALID_FILTER`, on `id` and on a lookup. The fix is to send the digits as a string: `{ id: "9007199254740992" }`.
- FROM a key written with a fraction or an exponent that no JavaScript number holds (`"9007199254740993.0"`, `"9007199254740992.5"`) reaching the key the database rounds it to, on SQLite and for some spellings on MySQL, or answering 500 on PostgreSQL, TO `400 INVALID_FILTER`, where the object's `id` is declared a number or an external object declares none, and on a lookup to such an object. The fix is to send the digits alone. The rule goes by the declaration: a text key such as `7e22` on an external object that declares no `id` is refused too, so declare it with `type: 'text'`. An `id` declared as text over an integer key is not covered, and such a spelling can still reach a neighbouring row on SQLite and MySQL: declare it a number.
- FROM `PATCH` by such a key answering `400 UPDATE_ID_MISMATCH` TO the named row edited. The changeset `42789-number-key-federated-update` still says such a key is refused; it no longer is.
- FROM an in-process `engine.update(object, { id: 9007199254740992, ... })` writing whichever row the rounding named TO `VALIDATION_FAILED`, nothing written. The fix is the same: `id: "9007199254740992"`.
- An update by id of an external object with a number key that carries no column to write (`PATCH` with `{}`) answers the current record. On a PostgreSQL `GENERATED ALWAYS AS IDENTITY` key it answered 500.
- FROM a raw `driver.execute` result answering an integer past 2^53, in any column, as a rounded number TO its digits as text: on every MySQL connection (unless the host sets `supportBigNumbers` itself) and every Oracle fetch, and on SQLite where the datasource is not `managed`. Integers inside that range are still numbers.
- On MySQL, a filter list that mixes a number and a digit string is bound as one type. MySQL compares such a mixed list as doubles, so `id in (1, '9007199254740993')` also matched `9007199254740992`.
- FROM a `datasourceSource` pull refusing the whole run (`source_key_not_exact`) on a source row whose integer key is past 2^53, on SQLite, MySQL and Oracle, TO copying that row, its key digit for digit. The build still refuses an integer key that declares no `precision`, or more than 15 digits, so this is a source holding wider keys than it declares, or a mapping no build judged.
- FROM a pull rounding such a key into a number field of the target, where two source rows became one copy counted as success (a key the source sent as text), TO `source_key_not_exact`, that batch not written. The fix is to make the target field a text field.
- A declared number field that is not the key keeps its reading: one JavaScript number, rounded past 2^53.

`@objectstack/core` exports `exactNumberOf` and `isInexactInteger`, the shared answer to whether a number names a decimal text exactly.
