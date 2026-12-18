---
'@objectstack/metadata-protocol': minor
'@objectstack/lint': minor
---

fix(metadata-protocol,lint)!: a seed record whose key another upsert or update dataset of the same object and package already writes, with a value for a column both name that never settles, is refused, at load and at author time

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: not-required (already-registered seed-key-repeated-record-refused) same rule id and same refusal family; the entry's text still describes two records of one dataset and does not yet cover two datasets of one object or this refusal's fixes; the amended entry is owed on #42063 -->

Two `upsert` or `update` seed datasets of one object in one package that both named a record with the same key never settled when the two records set a column both name to different values. The load reads the object's rows once per dataset, so each dataset found the row and wrote it: every boot, install, upgrade and publish wrote the row twice, once with each value, the later dataset's value won, and nothing said so.

- **The load.** The later record is refused before anything of it is written, in a dry run too. The load result carries one error per refused record, naming both datasets (`data[n]`, each one's position in the load's list of datasets, which for one package's own load is its index in the package's `data`, and its mode), both record indexes, the key and its value, and every column the two set differently. The boot log says it once per dataset. The earlier record and every other record load, and an unchanged replay writes nothing.
- **One package at a time.** The load judges two datasets against each other only when they come from one package: the same `_packageId`, or neither stamped with one. Datasets stamped with two different packages are never judged against each other, at the load or at author time, and keep loading as before.
- **Not moved:** two config apps, whose datasets reach the per-organization replay unstamped, are still judged together there as one source (follow-up #42071).
- **Author time.** The rule `seed-record-key-repeated` now also judges the datasets of one stack against each other: `os validate`, `os build` and `os lint` report the later record, naming both datasets by their `data[]` index. The runtime door publishes one `seed` item at a time and sees no second dataset, so there the load is the judge.
- **What stays legal, because it settles or does not load together.** The same key in two datasets whose records name no column in common besides the key, or set the columns they share to values the load stores as one; any pair where one dataset is `ignore` (the default mode), which never writes a row it matched; datasets whose `env` lists share no environment, or whose `locale` lists share no tag (left alone by the load and at author time alike, also where the load cannot tell the environment or locale and loads both).
- **How values are compared.** The key is read as the repeated-key refusal within one dataset reads it, its fields in sorted order, so a composite key listed in another field order is one key. At the load, every other column both records name is compared by the load's own replay compare, only where both are literals (a string, a number, a boolean or `null`) of one type: a `date`, `datetime` or `time` value in its stored form, so two spellings of one value are one value, and a blank in the form the write door stores it. Never compared: `id`, a roll-up (`summary`) column, a column the read path masks (`secret`, `password`), a reference column, a column either dataset writes on create only (`applyOn: 'create'`), and an expression, a file reference, a list or an object on either side. A masked column's value is never printed in the refusal. At author time the rule is no stricter: it compares only fields the stack declares on the object, and leaves `date`, `datetime` and `time` fields to the load.

Stored seeds are not rewritten. A row the two datasets wrote in turn keeps the value the last load gave it until the next load writes the earlier dataset's value once. A record holds its key only once the load wrote or matched its row: an `update` record that finds no row, or a record dropped for another reason, does not stop a later dataset's record from loading.

Fix: keep one value for the column. Set it in one of the two records only, give both records the same value, or make one of the two datasets `ignore`. When the two records are meant to be different rows, give them different key values.
