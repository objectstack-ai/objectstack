---
'@objectstack/metadata-protocol': patch
'@objectstack/spec': patch
---

fix(metadata-protocol)!: a package's own stored item no longer stands in another package's registry slot

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (already-registered stored-row-of-an-unrelated-package-is-its-own-item) the entry #41163 registered covers this surface; this PR edits it to name the registry-resolved bare doors and the declined bound rows -->

**BREAKING** accept-set narrowing of a name resolved over the registry's holders with no caller package, for action, hook, webhook, connector, analytics_cube, tool, skill, ai_context, knowledge_source and agent. When an installed package ships the name and an unrelated package stores its own item of it, the registry now counts both packages as holders. A door that resolves a bare name over those holders (for example the declared-webhook lookup behind webhook activation and redelivery) now refuses with the two-holder refusal (`ambiguous-in-environment`), where it answered the shipper's slot. No switch restores the old behaviour. The fix is to name the package. One arm widens: with `crm` disabled, the action read naming no package (`GET /api/v1/meta/action/X`) answered `null` and now answers `hr`'s item.

Ruling 7666203447 on #34402 (ADR-0150 D2/D10, ADR-0146 D2), the registry-slot part. Package `hr` stores its own item `X` while `crm`, a package `hr` has no claim on, ships `X`. The reads already serve `hr`'s row at `hr`'s address. Boot and save hydration still put the row into the registry by name for the ten types above, so it stood in `crm`'s slot.

FROM → TO, for those ten types, live and after a restart, in every install and save order:

- `GET /api/v1/meta/TYPE/X?package=crm`, `crm`'s entry in `GET /api/v1/meta/TYPE`, and the runtime's read of `crm`'s item: `hr`'s body → `crm`'s shipped item.
- The registry: `crm`'s slot held `hr`'s row and the holders named `crm` alone → `hr`'s row stands in `hr`'s own slot, and the holders name `crm` and `hr`. A bare name resolved over the holders with no caller package: `crm`'s slot → the two-holder refusal naming both.
- With `crm` disabled, the action read naming no package: `null` → `hr`'s item. It used to serve `hr`'s item under `crm`'s envelope, and the served face then withheld it as a disabled package's item. A package's own item now wears no other package's envelope.

Unchanged in the registry:

- mapping, app, page, dataset, book. An own item of these types is not registered, as before. Its reads answer it from its row, and the registry keeps `crm`'s item alone.
- flow and permission. Their holders already named both packages.

A copy of an own item left under another key by an earlier state is retired, so the live registry holds what a restart holds. That covers a copy registered by name before `crm` shipped the name, and a copy left in `hr`'s slot after `crm` was uninstalled.

A row the reads decline can be bound to a package that neither ships the name nor is a shipper's customization pair. That covers a co-owner's row, a dependent's row of an overridable type, a declared override the reads do not serve, and a row of a package with no namespace or one the registry does not list (an item a stack of several packages holds itself is judged in the namespace the stack declares and so is a holder of its own, not a declined row, see the changeset `44079-own-item-beside-a-stacks-item`). Such a row was registered by name too, so it stood in `crm`'s slot the same way. It is now not registered, as a declined package-less row already was not (#32568). For the ten types, `?package=crm` and the runtime serve `crm`'s item where they served that row's body: a deployment that relied on such a row loses its effect. Delete the row, or re-author it as the shipper's pair's declared override where the type takes one, or as its package's own item. For the ten types, the row's own address, the read naming no package and the boot census answer as before. For a declined `flow` row the boot census answers as before too, but its own address and the read naming no package do not: see the changeset `41341-declined-flow-row-no-holder`. These rows register as before: a shipper's own row, a shipper's pair's row, a package-less `flow` row and a `permission` row. A declined `flow` row bound to such a package is not registered either: the registry no longer counts its package as a holder of the name. An own item's row keeps its tenant provenance: no package's envelope is grafted onto it.

The migration entry `stored-row-of-an-unrelated-package-is-its-own-item` now says what these reads and doors answered before, and what a declined bound row's effect was. It drops its interim "not yet" sentence.
