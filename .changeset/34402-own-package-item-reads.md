---
'@objectstack/metadata-protocol': patch
'@objectstack/metadata-core': patch
'@objectstack/objectql': patch
'@objectstack/spec': patch
---

fix(metadata-protocol)!: a package's own item of a name another, unrelated package ships is read at its own address

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: registered stored-row-of-an-unrelated-package-is-its-own-item -->

**BREAKING** accept-set narrowing of the read that names no package, for a name an installed package ships while an unrelated package stores an item of the same name. That read (`GET /api/v1/meta/TYPE/NAME`, `/layers`, `/published` and the in-process item and execution reads with no `packageId`) now answers `409 RESOURCE_CONFLICT` (reason `ambiguous-in-environment`), naming both packages in `details.candidates`, where it answered the shipper's item. No switch restores the old behaviour. The fix is to name the package: `GET /api/v1/meta/TYPE/NAME?package=SHIPPER` for the shipped item.

Ruling 7666203447 on #34402 (ADR-0150 D2, ADR-0146 D2): outside a package's dependency closure, two packages each keep their item of a name under their own package id. For the 16 sealed package-scoped types a package can store (flow, action, hook, webhook, mapping, connector, app, page, dataset, analytics_cube, book, tool, skill, ai_context, knowledge_source, and `agent` since ADR-0164 D1 opened it to runtime authoring), the managed seal judged a stored row by its name alone. So package `hr`'s own item `X` was declined as an overlay of package `crm`'s shipped `X`: `?package=hr` served nothing, `hr`'s list left it out, and the boot census (`metadata_sealed_overlay_unserved`) told the operator to delete it.

FROM → TO, for a row of such a package (it ships none of the name, is no shipper's `.custom` pair, declares a namespace that differs from every shipper's, is not a name the platform requests by its bare spelling, does not depend on a shipper when the type is one a declared override applies to, and its body declares no `overrides`), in both registration orders and after a restart:

- `GET /api/v1/meta/TYPE/NAME?package=hr`, `/layers?package=hr` and the execution read at `hr`: `item: null` → the row.
- `GET /api/v1/meta/TYPE?package=hr`: not listed → listed. `GET /api/v1/meta/TYPE`: the shipper's item only → both items.
- The read naming no package: the shipper's item (or, for a type whose registry slot the row shadows, the row) → `409` naming both.
- The boot census: names the row for deletion → silent.

Kept as before (the controls): a shipper's own row, its pair's row, a row of a package sharing the shipper's namespace, a row of a package that declares no namespace or that the registry does not list (or beside a shipper that declares none; an item a stack of several packages holds itself is judged in the namespace the stack declares, see the changeset `44079-own-item-beside-a-stacks-item`), a package-less row, a row declaring `overrides`, and a dependent's row of a type a declared override applies to are judged exactly as before by the reads, except a declined `flow` row bound to a package that neither ships the name nor is a shipper's pair: its own address served its body and now serves no item, and the read naming no package now serves the shipper's flow where it refused naming both (see the changeset `41341-declined-flow-row-no-holder`); for action, hook, webhook, connector, analytics_cube, tool, skill, ai_context, knowledge_source and agent, the registry no longer holds the ones they decline that are bound to a package which neither ships the name nor is a shipper's pair; a shipper's own row and its pair's row stay registered (see the changeset `34402-own-package-item-slot`). `permission` was already read per package (#34224).

The registry slot is judged the same way: see the changeset `34402-own-package-item-slot`. The save, publish and delete doors, and the item's face, are judged the same way too: see the changeset `34402-own-package-item-seal`.

The migration entry `stored-row-of-an-unrelated-package-is-its-own-item` supersedes the first arm of `stored-row-of-a-non-holder-under-two-holders` for such a row: keep it, do not delete it.
