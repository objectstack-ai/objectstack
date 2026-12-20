---
'@objectstack/runtime': minor
---

fix(runtime)!: the packages of an additive multi-package artifact reach the seed loader with their own package ids, so a clash between two of them is judged as two packages

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: not-required (already-registered seed-key-repeated-record-refused) same rule id and same refusal family as #42086; this change only gives an additive artifact's datasets the package stamp that rule already reads -->

An additive artifact (a flattened top level beside `packages[]`, which `composeStacks` emits when an input has no manifest or the bodies do not reproduce the flattened half) seeds from its top-level copies. Registration stamps `_packageId` onto each package body's copy and never onto the top level, so every package of a built additive artifact reached the seed loader as one unstamped source. A clash between two of its packages (one object, one key, two values) was refused as a clash inside one package, and never named as two packages the way two config apps are.

`AppPlugin` now gives each top-level dataset the registration envelope of the package body dataset it is a copy of, matched by what the author wrote. The boot load and the per-organization replay of a built additive artifact now name both packages, and the earlier package's value stays, as for two config apps. A top-level dataset that no package body carries stays unstamped, as before. The artifact itself is read, not written.

**BREAKING** (narrowing): a masked column (`secret`, `password`) that two packages of one additive artifact set on the same seed key.

- FROM: the two packages were one source, and a masked column is never compared inside one source, so both records loaded and the row was rewritten on every boot and every new organization.
- TO: the later package's record is refused without comparing the values (the cross-package rule of #42086, ruling 7868097295). The refusal names both packages and the column, and never shows a value.

Fix, as for two config apps: let one package own the record, or remove the column from the later package's record.
