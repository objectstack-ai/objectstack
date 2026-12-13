---
'@objectstack/metadata-protocol': patch
'@objectstack/spec': patch
---

fix(metadata-protocol): a package's own stored item no longer stands in another package's registry slot

Clause-②: yes (widening)
Metadata-protocol: none

One accept-set arm widens: with `crm` disabled, the action read naming no package (`GET /api/v1/meta/action/X`) answered `null` and now answers `hr`'s item. Nothing it accepted before is refused.

Ruling 7666203447 on #34402 (ADR-0150 D2/D10, ADR-0146 D2), the registry-slot part. Package `hr` stores its own item `X` while `crm`, a package `hr` has no claim on, ships `X`. The reads already serve `hr`'s row at `hr`'s address. The boot and save hydration still laid the row into the registry by name for action, hook, webhook, connector, analytics_cube, tool, skill, ai_context, knowledge_source and agent, so it stood in `crm`'s slot.

FROM → TO, for those ten types, live and after a restart, in every install and save order:

- `GET /api/v1/meta/TYPE/X?package=crm`, `crm`'s entry in `GET /api/v1/meta/TYPE`, and the runtime's read of `crm`'s item: `hr`'s body → `crm`'s shipped item.
- The registry: `crm`'s slot held `hr`'s row and the holders named `crm` alone → `hr`'s row stands in `hr`'s own slot, and the holders name `crm` and `hr`.
- With `crm` disabled, the action read naming no package: `null` → `hr`'s item. It served `hr`'s item under `crm`'s envelope, and the served face then withheld it as a disabled package's item. A package's own item now wears no other package's envelope.

The other seven types (flow, permission, mapping, app, page, dataset, book) already kept `crm`'s item at `crm`'s address and are unchanged. A row the reads decline, bound to a package that neither ships the name nor is a shipper's customization pair (a co-owner's, a dependent's row of an overridable type, a declared override the reads do not serve, or a row of a package with no namespace or one the registry does not list), was registered by name too, so it stood in `crm`'s slot the same way. It is now not registered, as a declined package-less row already was (#32568). For the ten types, `?package=crm` and the runtime serve `crm`'s item where they served that row's body. The row's own address, the read naming no package and the boot census answer as before. A shipper's own row, a shipper's pair's row, a `flow`'s tenant row and a `permission` row register as before. An own item's row keeps its tenant provenance: no package's envelope is grafted onto it.

The migration entry `stored-row-of-an-unrelated-package-is-its-own-item` now says what these reads answered before (the row's body, for the ten types) and drops its interim "not yet" sentence.
