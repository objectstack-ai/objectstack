---
'@objectstack/metadata-protocol': minor
'@objectstack/runtime': minor
'@objectstack/cloud-connection': minor
'@objectstack/lint': minor
'@objectstack/cli': minor
---

fix(metadata-protocol,runtime,cloud-connection,lint,cli)!: a seed record whose key a package earlier in the environment's load order writes with a value that never settles is refused, naming both packages, and the earlier package's value stays

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: not-required (already-registered seed-key-repeated-record-refused) same rule id and same refusal family; the entry's text still describes two records of one dataset and does not yet cover two datasets of one object or two packages; the amended entry is owed on #42063 -->

Two packages whose `upsert` or `update` seed datasets of one object named a record with the same key, and set a column both name to different values, never settled: every boot, install, upgrade and new organization wrote the row once with each package's value, and nothing said so. Inside one package that shape was refused already (#41986); between two packages it is refused now.

- **Which value stays: the load order.** The package that stands earlier in the running environment's load order keeps its value; the later package's record is refused before anything of it is written. The load order is the shared seed list: the configured apps in their configured order, then the installed packages in the order they were installed (an upgrade keeps its place; after an uninstall a package arrives last again until the next restart). After a restart the installed packages are registered in the order the boot registers them, and a configuration reorder changes the configured order, so **the kept value follows the load order and can change once after a restart or a configuration reorder** that puts the two packages the other way round: the row is written once with the other package's value, and stays.
- **Every door.** A boot seeds one app per load, an install one package, a publish one package's seed items; each of those loads is now handed the seed datasets of the packages ahead of it, so the boot of the second app onward, the hot-reload seeder, the install, upgrade and reseed of `install-local`, and draft publish (which names the seeds' package from the drafts' binding) all refuse the clash. The per-organization replay loads every package in one load and refuses it in list order. Not yet: the package-apply door (`applyPublishedSeeds` in `@objectstack/runtime`'s packages domain) still writes such a record; it is #42142. The install preview (`dryRun`, answered from the upgrade plan) and `SeedLoaderService.validate` are handed no packages ahead, so they do not report the clash; the real install does.
- **The refusal names both packages:** the later package, its dataset's position in the load and its mode, the earlier package and its record, the key, and every column the two set differently, with this load's value only: the other package's values are not printed. A dataset with no package stamped on it is named as such.
- **Masked columns** (`secret`, `password`): a later package's record that sets a masked column on a key an earlier package's record also sets is refused without comparing the two values, and the column is named alone, never with a value, in the message or the error's `attemptedValue`. Inside one package a masked column is still not compared, as before.
- **Author time.** `seed-record-key-repeated` judges two package bodies of one composed stack once, in the union run, in the load order (a package after the packages it depends on, then `packages[]` order), naming both packages; each package's own run still judges only that package. `os validate`, `os build`, `os verify` and `os lint` answer alike. A top-level dataset no package body carries is not judged against a body at author time; the load judges it.
- **What stays legal:** every shape that settles, as inside one package: records whose shared columns hold one stored value, columns the two do not share, any pair with an `ignore` side (HotCRM's sales-order pair is one), datasets whose `env` or `locale` lists never meet, and the columns the load does not compare (`id`, roll-ups, references, pointer columns, create-only columns, expressions).

Known limits, left as they are: a record of a package ahead holds its key even where its own load refused it, found no row (`update`), or never seeded the organization being seeded, so such a later record is refused where the per-organization replay would load it; and in development, when two configured apps' hot-reload seeders both see a reloaded object as new, the earlier app's seeder can write the later app's value once until the next boot writes the earlier value back.

Stored rows are not rewritten by this change: a row two packages wrote in turn keeps the value the last load gave it until the next load writes the earlier package's value once.

Fix: one of the two packages stops setting the column on that record, sets the same value (not for a masked column), or makes its dataset `ignore`.
