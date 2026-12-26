---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol)!: the by-name read beside a disabled package's stored row answers what the list answers, whichever row was loaded first

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes; what narrows is the answer of by-name reads naming no package, and of the delete that acts on the row they serve, where a disabled package's stored row holds the name, and they have no rewritten form -->

**BREAKING** for a by-name read that names no package, its `/layers` view and `_env`, and for the delete that names no package, where a disabled package holds the name through a stored row. No switch restores the old behaviour. Lists and saves are unchanged.

The list already left a disabled package's items out. The by-name read could answer something else, depending on which stored row was loaded first:

- **One enabled package holds the name through a stored row too.** For a type the registry does not read by package (`view`, `translation`, `position`, `capability`, `doc`, `form`), FROM no item (`404`), or the row stored under no package, unless the enabled package's row was loaded first. TO the enabled package's item.
- **The same for an `action`**, also where the packages bind the name to different objects or the enabled package ships it in code. The environment's own action, on an object no package's action of that name uses, still answers first.
- **Two or more disabled packages hold the name, no enabled one does, and a row is stored under no package.** For every type except `object` and `package`, FROM that row, when it was loaded first. TO no item (`404`), as beside one disabled package. A save there was already refused.
- **An `object` the environment defines, loaded before a disabled package's stored object of the same name.** FROM the disabled package's object. TO the environment's own object, the one the list shows.

A delete that names no package follows, and removes nothing where it now answers `409 RESOURCE_CONFLICT`. FROM removing the row, TO that refusal:

- A row stored under no package that the read no longer serves (the first three cases, except an `action` the enabled package ships in code). It already answered so when that row was not loaded first.
- The environment's own `object`, loaded first, while two or more disabled packages also store the name and no enabled one does. Beside one disabled package it was refused already.

Enable the package, then send the delete again, or name the package whose row it should remove.

Unchanged: the delete naming no package of an `action` an enabled package ships in code (`403 NOT_OVERRIDABLE`); every read and list while no package is disabled; a read that names its package; a read of a name two or more enabled packages hold; an object whose name belongs to a disabled package (`404 OBJECT_PACKAGE_DISABLED`); and the stored rows, which are served again once their package is enabled.
