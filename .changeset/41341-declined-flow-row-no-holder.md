---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a package's shipped flow keeps running when another package stores a declined flow row of the same name

Clause-②: yes (widening) — a package's shipped flow beside a same-named stored row of a package the own-item verdict declines (co-owner, dependent, no-namespace, unlisted, or a row declaring `overrides`) arms in its slot at the boot pull, `kernel:ready` and re-sync, where it armed at no step; the declined row stays unarmed
Metadata-protocol: none

Package `crm` ships a flow `X`. A second package stores a flow row named `X` that the own-item verdict declines: a co-owner of `crm`'s namespace, a package depending on `crm`, a package that declares no namespace, a package the registry does not list, or a row declaring `overrides` that the reads do not serve. Every other package-scoped type already left such a row out of the registry; a flow row was still registered by name under its own package, so the registry counted that package as a second holder of `X`.

FROM → TO, at the boot pull, at `kernel:ready` and after a `metadata:reloaded` re-sync, whichever package registers first:

- Armed: nothing (the bare name `X` was refused naming `crm` and the row's package, so `crm`'s shipped flow stopped running on its trigger) → `crm`'s flow, which runs on its trigger.
- The registry's holders of `X`: `crm` and the row's package → `crm`.
- The bare name `X` with no caller package (for example `getFlow('X')`): the two-holder refusal naming both → `crm`'s flow, as for `crm` alone.

Unchanged: the declined row is not armed and no read serves it; it stays stored at rest. A package's own flow (a package with no claim on `crm`) is still armed in its own slot beside `crm`'s, and two packages that each ship `X` still refuse the bare name naming the two.
