---
'@objectstack/metadata-protocol': minor
'@objectstack/lint': minor
---

fix(metadata-protocol,lint)!: a seed record whose key another upsert or update dataset of the same object already writes, with a different value for a column both name, is refused, at load and at author time

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: not-required (already-registered seed-key-repeated-record-refused) the upgrade-guide entry for a refused repeated seed key already names this refusal and its fix; this change widens which records of upsert and update datasets it reaches -->

Two `upsert` or `update` seed datasets of one object that both named a record with the same key never settled when the two records set a column both name to different values. The load reads the object's rows once per dataset, so each dataset found the row and wrote it: every boot, install, upgrade and publish wrote the row twice, once with each value, the later dataset's value won, and nothing said so.

- **The load.** The later record is refused before anything of it is written, in a dry run too. The load result carries one error per refused record, naming both datasets (each one's number among the datasets of that object the load reads, and its mode), both record indexes, the key and its value, and every column the two set differently. The boot log says it once per dataset. The earlier record and every other record load, and an unchanged replay writes nothing. The load judges every dataset and package of one load together.
- **Author time.** The rule `seed-record-key-repeated` now also judges the datasets of one stack against each other: `os validate`, `os build` and `os lint` report the later record, naming both datasets by their `data[]` index. The runtime door publishes one `seed` item at a time and sees no second dataset, so there the load is the judge.
- **What stays legal, because it settles.** The same key in two datasets whose records name no column in common besides the key, or set the columns they share to equal values; any pair where one dataset is `ignore` (the default mode), which never writes a row it matched; datasets whose `env` lists share no environment, or whose `locale` lists share no tag.
- **How values are compared.** The key is read as the repeated-key refusal within one dataset reads it. Every other column both records name is compared by the value as written, only where both are literals of one type (a string, a number or a boolean; `null` and `''` are one blank). A column holding an expression, a file reference, a list or an object on either side, values of two types, or a column either dataset writes on create only (`applyOn: 'create'`) is not compared, so it never causes a refusal.

Stored seeds are not rewritten. A row the two datasets wrote in turn keeps the value the last load gave it until the next load writes the earlier dataset's value once.

Fix: keep one value for the column. Set it in one of the two records only, give both records the same value, or make one of the two datasets `ignore`. When the two records are meant to be different rows, give them different key values.
