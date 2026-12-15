---
'@objectstack/service-automation': patch
'@objectstack/metadata-protocol': patch
---

fix(service-automation): a package's flow keeps running when an unrelated package stores its own flow of the same name

Clause-②: yes (widening) — a package's own stored flow beside another package's shipped flow of the name is armed where nothing was, and @objectstack/metadata-protocol adds the export isOwnPackageItem
Metadata-protocol: none

Package `crm` ships a flow `X`. Package `hr`, which ships no flow `X` and has no claim on `crm`, stores its own flow `X`. Under ruling A on #34402 that row is `hr`'s own item: the reads serve it at `hr`'s address and the registry holds it in `hr`'s own slot, so two packages hold `X`.

FROM → TO, at the boot pull, at `kernel:ready` and after a `metadata:reloaded` re-sync, whichever package registers first:

- Armed: neither flow (the bare name is refused for a caller with no package, so the one-owner precedence armed nothing, and `crm`'s shipped flow stopped running on its trigger) → each flow in its own `(package, name)` slot; a record change runs both, each its own body.
- The bare name `X` with no caller package (for example `getFlow('X')`): no flow → the two-holder refusal (`RESOURCE_CONFLICT`, 409) naming `crm` and `hr`, the answer every other two-holder flow name gives. Address a flow by its package.

Judged as before: `crm` alone; a package-less row (shadowed by `crm`'s flow); and `crm`'s pair's row. A row the own-item verdict declines (a co-owner of `crm`'s namespace, a dependent of `crm`, a package with no namespace, an unlisted package, a row declaring `overrides`) is no holder of `X`: `crm`'s flow is armed alone and the row is not.

`@objectstack/metadata-protocol` exports `isOwnPackageItem`, the own-item verdict the reads and the registry hydration ask, so the automation boot pull and re-syncs arm by the same verdict.
