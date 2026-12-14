---
'@objectstack/driver-sql': patch
'@objectstack/driver-turso': patch
---

fix(driver-sql, driver-turso): a boolean filter on SQLite answers a cell stored as text by the boolean it reads as

Clause-②: no
Metadata-protocol: none

On SQLite (`SqlDriver`, both faces of `TursoDriver`, `SqliteWasmDriver`), every filter on a `Field.boolean` / `Field.toggle` now selects a cell holding the text `'true'`, `'false'`, `'1.0'` or `'0.0'` as the boolean that spelling names: `=`, `$ne`, `$in`, `$nin` and `$not`, on `find` and `count` alike. The row read (`find`, `distinct`, an aggregate group key) presents each of these cells as that same boolean, so a read and a filter always agree.

Writes have stored these fields as `1` / `0` for some releases, and the local boot convergence rewrites older text cells. A cell could still hold the text where no convergence ran over it: the Turso remote face has none, and a boot that skips schema sync runs none on either face. Correctness no longer depends on a convergence having run (ADR-0053 D-B3, read for booleans); no stored row is rewritten by this change.

A boolean column keeps its plain, indexable comparison once a boot proves it holds no such text: the local convergence proves it as before, and the remote face proves it with a read-only check at schema sync. Until then its filters read each cell as the boolean it spells. A numeric `1` / `0` comparand on a boolean field is bound like `true` / `false`, and selects the same rows as before. Nothing to migrate.
