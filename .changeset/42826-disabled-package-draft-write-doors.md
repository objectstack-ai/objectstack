---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol)!: a write naming no package never lands on a disabled package's hidden draft

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, public export or stored row changes; what narrows is where three draft writes naming no package land when the name's draft belongs to a disabled package, which the draft reads already withhold and which has no rewritten form -->

**BREAKING** narrowing of the draft save, the draft discard and the per-item publish, for a request that names no package. No switch restores the old behaviour.

The draft reads withhold a disabled package's draft, but these writes still reached it: the save overwrote it, the discard removed it and the publish made it live in the disabled package. Where a disabled package holds the name's only draft:

- **Beside the environment's own published item** (a row of no package), every type:
  - the draft save (`mode: 'draft'`) writes the environment's own draft and leaves the package's as it was;
  - the discard (`state: 'draft'`) answers that there is no pending draft and removes nothing;
  - the per-item publish answers `404 NO_DRAFT`.
- **With no published item, or only the disabled package's own**, for a type the registry does not read by package (`view`, `action`, `position`, `translation`, `doc`, `form`, `capability`, `object` and others):
  - the draft save is refused `409 RESOURCE_CONFLICT` and writes nothing, also where the package has a published row and no draft yet;
  - the discard is refused `409 RESOURCE_CONFLICT` and removes nothing.

  Types read by package (`app`, `page`, `dashboard` and others) already refused both.
- **Where an enabled package ships the name in code** (`position`, `form`): the discard is refused `409 RESOURCE_CONFLICT`.

Unchanged: every draft of an enabled package, and every write that names its package. The per-item publish naming no package still makes a disabled package's lone draft live in two cases: for a type not read by package, with no published item or only that package's own; and for an `app`, `page` or `action` whose name an enabled package ships in code.

To write the disabled package's draft, name the package (`?package=` on the REST door, `packageId` in process) or enable it.
