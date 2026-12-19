---
'@objectstack/metadata-protocol': minor
'@objectstack/runtime': minor
'@objectstack/cloud-connection': minor
'@objectstack/lint': minor
---

fix(metadata-protocol,runtime,cloud-connection,lint)!: a seed record whose key a package earlier in the environment's load order writes with a value that never settles is refused, naming both packages, and the earlier package's value stays

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: not-required (already-registered seed-key-repeated-record-refused) same rule id and same refusal family; the entry's text still describes two records of one dataset and does not yet cover two datasets of one object or two packages; the amended entry is owed on #42063 -->

Two packages whose `upsert` or `update` seed datasets of one object named a record with the same key, and set a column both name to different values, never settled: every boot, install, upgrade and new organization wrote the row once with each package's value, and nothing said so. Inside one package that shape was refused already (#41986); between two packages it is refused now.

- **Which value stays: the load order.** The package that stands earlier in the running environment's load order keeps its value; the later package's record is refused before anything of it is written. The load order is the shared seed list: the configured apps in their configured order, then the installed packages in the order they were installed (an upgrade or a reinstall keeps its place). After a restart the installed packages are registered in the order the boot registers them, and a configuration reorder changes the configured order, so **the kept value follows the load order and can change once after a restart or a configuration reorder** that puts the two packages the other way round: the row is written once with the other package's value, and stays.
- **Every door.** A boot seeds one app per load, an install one package, a publish one package's seed items; each of those loads is now handed the seed datasets of the packages ahead of it, so the boot of the second app onward, the hot-reload seeder, the install, upgrade, restart heal and reseed of `install-local`, and draft publish all refuse the clash. The per-organization replay loads every package in one load and refuses it in list order. An install preview (dry run) reports it too. Not yet: the package-apply door (`applyPublishedSeeds` in `@objectstack/runtime`'s packages domain) still writes such a record; it is #42142.
- **The refusal names both packages:** the later package, its dataset's position in the load and its mode, the earlier package and its record, the key, and every column the two set differently. A dataset with no package stamped on it is named as such.
- **Masked columns** (`secret`, `password`) are compared between two packages by the values the seeds author (no stored value is read) and named by their column alone, never with a value, in the message or the error's `attemptedValue`. Inside one package a masked column is still not compared, as before.
- **Author time.** `seed-record-key-repeated` judges two package bodies of one composed stack once, in the union run, in `packages[]` order (the load order), naming both packages; each package's own run still judges only that package. `os validate`, `os build`, `os verify` and `os lint` answer alike. A top-level dataset no package body carries is not judged against a body at author time; the load judges it.
- **What stays legal:** every shape that settles, as inside one package: records whose shared columns hold one stored value, columns the two do not share, any pair with an `ignore` side (HotCRM's sales-order pair is one), datasets whose `env` or `locale` lists never meet, and the columns the load does not compare (`id`, roll-ups, references, pointer columns, create-only columns, expressions).

Stored rows are not rewritten by this change: a row two packages wrote in turn keeps the value the last load gave it until the next load writes the earlier package's value once.

Fix: one of the two packages stops setting the column on that record, sets the same value, or makes its dataset `ignore`.
