---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol)!: a save naming no package never rewrites a published item a disabled package hides

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes; what narrows is one save request naming no package, where the row it would write is hidden by a disabled package, and it has no rewritten form -->

**BREAKING** narrowing of the publish-mode save (`saveMetaItem` with no `packageId`, REST `PUT /api/v1/meta/:type/:name` with no `?package=`). No switch restores the old behaviour.

The reads and the lists show nothing for such a name, but the save rewrote the hidden row and answered success. It is now refused `409 RESOURCE_CONFLICT`, writes nothing and names no package:

- **The row belongs to the disabled package**, for a type the registry does not read by package (`view`, `action`, `position`, `translation`, `doc`, `form`, `capability`, `object` and others). The message asks for the package to be named. Types read by package (`app`, `dashboard`, `flow` and others) already refused this.
- **A row of no package is stored beside the disabled package's own row**, for every type, `skill`, `flow` and `permission` included. The message asks for the package to be enabled first, because naming it does not reach that row. `app`, `page` and `dashboard` already refused this.

Unchanged: `package` items, which a disable never hides; a save that names its package; a save beside an enabled package's row, which still writes that row; and the environment's own item with no disabled package's row beside it.

To write the disabled package's row, name the package (`?package=` on the REST door, `packageId` in process) or enable it.
