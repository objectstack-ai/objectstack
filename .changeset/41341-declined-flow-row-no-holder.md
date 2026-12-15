---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol)!: a package's shipped flow keeps running when another package stores a declined flow row of the same name

Clause-②: yes (narrowing) — the shipped flow arms and the bare read serves it (widening), and the declined bound flow row's own address (`?package=` that package), which served the row's body, now serves no item (measured by the thread: 10 of 10 cells, 5 classes × 2 orders); BREAKING, Tier H
Metadata-protocol: none

<!-- adr-0087: not-required (already-registered stored-row-of-an-unrelated-package-is-its-own-item) the entry #41163 registered covers the declined bound rows; this PR extends that arm to the flow type -->

**BREAKING** a stored flow row that the own-item verdict declines is no longer served at its own package's address. The row is bound to a package that neither ships the name nor is a shipper's customization pair: a co-owner of the shipper's namespace, a package depending on it, a package that declares no namespace, a package the registry does not list, or a row declaring `overrides` that the reads do not serve. `GET /api/v1/meta/flow/X?package=PKG`, where PKG is the row's package, served the row's body and now answers no item. No switch restores the old behaviour. The fix: delete the row, or re-author it as its package's own item (a package with no claim on the shipper, under ruling A on #34402), or as the shipper's pair's declared override (`overrides: { package, basedOn }` in the `.custom` package).

Package `crm` ships a flow `X`. A second package stores such a flow row named `X`. Every other package-scoped type already left a declined row like this out of the registry; a flow row was still registered by name under its own package, so the registry counted that package as a second holder of `X`.

FROM → TO, measured after a cold restart (the boot pull, `kernel:ready` and a `metadata:reloaded` re-sync), in both package registration orders:

- Armed: nothing (the bare name `X` was refused naming `crm` and the row's package, so `crm`'s shipped flow stopped running on its trigger) → `crm`'s flow, which runs on its trigger.
- The registry's holders of `X`: `crm` and the row's package → `crm`.
- The bare name `X` with no caller package, in the engine (`getFlow('X')`) and in the protocol read naming no package (`GET /api/v1/meta/flow/X`): the two-holder refusal (`RESOURCE_CONFLICT`, 409) naming both → `crm`'s flow.
- `GET /api/v1/meta/flow/X?package=PKG`: the declined row's body → no item.

Unchanged: `?package=crm` and the execution view serve `crm`'s flow; the declined row is not armed and stays stored at rest; the boot census (`metadata_sealed_overlay_unserved`) still names it, and is now the only boot line that does. A package's own flow (a package with no claim on `crm`) is still armed in its own slot beside `crm`'s, and two packages that each ship `X` still refuse the bare name naming the two.

Not measured: the same row met live, without a restart. Installing `crm` after the row was registered, or uninstalling `crm` in the running process, re-hydrates no flow row, so the registry answers what it answered before the transition until the next restart.
