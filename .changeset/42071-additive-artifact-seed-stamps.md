---
'@objectstack/runtime': patch
---

fix(runtime): the packages of an additive multi-package artifact reach the seed loader with their own package ids

Clause-②: no
Metadata-protocol: none

An additive artifact (a flattened top level beside `packages[]`, which `composeStacks` emits when an input has no manifest or the bodies do not reproduce the flattened half) seeds from its top-level copies. Registration stamps `_packageId` onto each package body's copy and never onto the top level, so every package of a built additive artifact reached the seed loader as one unstamped source. A clash between two of its packages (one object, one key, two values) was refused as a clash inside one package, and never named as two packages the way two config apps are.

`AppPlugin` now gives each top-level dataset the registration envelope of the package body dataset it is a copy of, matched by what the author wrote. The boot load and the per-organization replay of a built additive artifact now name both packages, the earlier package's value stays, and the masked-column rule for two packages applies, as it does for two config apps. A top-level dataset that no package body carries stays unstamped, as before. The artifact itself is read, not written.
