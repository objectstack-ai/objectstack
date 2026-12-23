---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol)!: a write naming no package never lands on a disabled package's hidden draft

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes, and the one public type touched, `SysMetadataEngine`, only gains an optional member (`registry`); what narrows is where three draft writes naming no package land when the name's draft belongs to a disabled package, which the draft reads already withhold and which has no rewritten form -->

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
- **With the environment's own published row beside the disabled package's own**, every type, those read by package included (`skill`, `permission`, `email_template`, `webhook` and others): the draft save and the discard are refused `409 RESOURCE_CONFLICT`, the save also where the package has no draft yet. The reads serve the environment's item there, but no write naming no package can draft it until the package is enabled; before, that save wrote the package's hidden draft instead.
- **With a draft of no package beside the disabled package's own published row**, for a type not read by package: the draft save is refused `409 RESOURCE_CONFLICT`, where it moved that draft into the disabled package. The draft read still serves the draft and the discard still removes it.
- **Where an enabled package holds the name with no stored row**:
  - the discard is refused `409 RESOURCE_CONFLICT` for `position` and `form` shipped in code;
  - the draft save is refused `409 RESOURCE_CONFLICT` for the types read by package whose save was accepted there (`dashboard`, `report`, `email_template`), where the item is not a managed package's. A managed package's item was already refused `403 NOT_OVERRIDABLE`.

"Every type" above leaves out `package` items: a disable hides none of them from the reads, so their drafts are written, discarded and published as before.

Unchanged: every draft of an enabled package, and every write that names its package. The per-item publish naming no package still makes a disabled package's lone draft live in two cases (#43328): for a type not read by package, with no published item or only that package's own; and for an `app`, `page` or `action` whose name an enabled package ships in code. It also still promotes a draft of no package into a disabled package's published row, for a type not read by package (#43328).

To write the disabled package's draft, name the package (`?package=` on the REST door, `packageId` in process) or enable it.
