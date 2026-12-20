---
'@objectstack/runtime': minor
---

fix(runtime)!: the packages of an additive multi-package artifact reach the seed loader with their own package ids, so a clash between two of them is judged as two packages

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: not-required (already-registered seed-key-repeated-record-refused) same rule id and same refusal family as #42086; this change only gives an additive artifact's datasets the package stamp that rule already reads -->

An additive artifact (a flattened top level beside `packages[]`, which `composeStacks` emits when an input has no manifest or the bodies do not reproduce the flattened half) seeds from its top-level copies. Registration stamps `_packageId` onto each package body's copy and never onto the top level, so every package of a built additive artifact reached the seed loader as one unstamped source. A clash between two of its packages (one object, one key, two values) was refused as a clash inside one package, and never named as two packages the way two config apps are.

`AppPlugin` now gives each top-level dataset the registration envelope of the package body dataset it is a copy of, matched by what the author wrote. The boot load and the per-organization replay of a built additive artifact now name both packages, and the earlier package's value stays, as for two config apps. A top-level dataset that no package body carries stays unstamped, as before. The artifact itself is read, not written.

**BREAKING** (narrowing): a masked column (`secret`, `password`) that two seed records set on the same key, where the stamps now make the two records two sources. Three pairs move:

1. Two packages of one additive artifact.
2. A package of an additive artifact and a top-level dataset that no package body carries (an input composed with no manifest): the first is now stamped, the second is not, and a stamped and an unstamped dataset are two sources.
3. On the per-organization replay only, a package of this additive artifact and a package of another additive artifact booted beside it. The replay loads the whole seed list as one load, where both were unstamped and one source; at boot the second artifact's load already had the first ahead of it and refused the pair.

- FROM: the two records were one source, and a masked column is never compared inside one source, so both loaded and the row was rewritten on every load (pair 3: on every new organization).
- TO: the later record is refused without comparing the values (the cross-package rule of #42086, ruling 7868097295). The refusal names both sources (a package by its id, the other as a dataset no package is stamped on) and the column, and never shows a value.

Fix, as for two config apps: let one source own the record, or remove the column from the later record.
