---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol)!: beside a disabled package's stored row, the by-name read no longer depends on load order where at most one enabled package holds the name

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes; what narrows is the answer of by-name reads naming no package, and of the delete and the draft discard that act on what they serve, where a disabled package's stored row holds the name, and they have no rewritten form -->

**BREAKING** for a by-name read that names no package, its `/layers` view and `_env`, for the draft read and the preview, and for the delete and the draft discard that name no package, where a disabled package holds the name through a stored row. No switch restores the old behaviour. Lists are unchanged here (the changeset `46317-shipped-item-beside-disabled-row` changes the list beside a disabled package's row).

The list already left a disabled package's items out. The by-name read could answer something else, depending on which stored row was loaded first:

- **One enabled package holds the name through a stored row too.** For a type the registry does not read by package (`view`, `translation`, `position`, `capability`, `doc`, `form`), FROM no item (`404`), or the row stored under no package, unless the enabled package's row was loaded first. TO the enabled package's item.
- **The same for an `action`**, also where the packages bind the name to different objects or the enabled package ships it in code. The environment's own action, on an object no package's action of that name uses, still answers first.
- **Two or more disabled packages hold the name, no enabled one does, and a row is stored under no package.** For every type except `object` and `package`, FROM that row, when it was loaded first. TO no item (`404`), as beside one disabled package. A save there was already refused.
- **An `object` the environment defines, loaded before a disabled package's stored object of the same name.** FROM the disabled package's object. TO the environment's own object, the one the list shows.

A delete that names no package follows, and removes nothing where it now answers `409 RESOURCE_CONFLICT`. FROM removing the row, TO that refusal:

- A row stored under no package beside two or more disabled packages' rows, which the read no longer serves (the third case). It already answered so when that row was not loaded first. In the first two cases the delete removes the enabled package's row, the one the read serves (changeset `43184-disabled-rows-not-stored`).
- The environment's own `object`, loaded first, while two or more disabled packages also store the name and no enabled one does. Beside one disabled package it was refused already.

To remove the row stored under no package, first delete each package's row by naming that package (`?package=`, which works while the package is disabled), then send the delete again. Enabling the packages is not enough: the delete then answers `409` naming them, or removes the package's row where only one package stores the name. To remove one package's row, name that package.

Three more requests that name no package follow the read, where one enabled package holds the name through a stored row, or ships the `action` in code, beside a disabled package's stored row:

- **The draft read (`?state=draft`) and the preview (`?preview=draft`)** show the enabled package's draft. FROM the draft stored under no package, no draft for an `action` it ships in code, or `409 RESOURCE_CONFLICT` where the disabled package's paired `.custom` package stores a draft too. With no draft of the enabled package, the `.custom` package's draft is no longer shown: TO `404 NO_DRAFT`, and the published item in the preview. The enabled package's own `.custom` package may store a draft and no published row of the name. FROM that draft, or `409 RESOURCE_CONFLICT` where the enabled package has a draft too, TO the same answers: the enabled package's draft, else `404 NO_DRAFT` and the published item in the preview. This is what the same reads answer with no disabled package's row stored; an `action` the enabled package ships in code and stores no row of is not covered. To read a `.custom` package's draft, name that package. A draft stored under no package is still shown where the enabled package has none, and also where it has one, if it ships the item in code and the only other published row is stored under no package.
- **The draft discard**, except for an `action` the enabled package ships in code, no longer removes a draft stored under no package while the enabled package has a draft too. FROM removing it, TO removing the enabled package's draft, the one the draft read shows (changeset `43184-disabled-rows-not-stored`). Send the discard again to remove the other.
- **The save** writes the enabled package's row where the disabled package's paired `.custom` package stores a row too. FROM `409 RESOURCE_CONFLICT`, TO that save, and no other row changes. A `position` or a `capability` is refused `422 NAMESPACE_CONFLICT` instead, as it is with no `.custom` row. Where the enabled package's own `.custom` package stores a published row, nothing changes: the save is still refused `409`, naming both. What the reads answer there is in the changeset `44158-stored-row-out-of-the-shippers-slot`.

Unchanged: the delete naming no package of an `action` an enabled package ships in code (`403 NOT_OVERRIDABLE`); every read and list while no package is disabled, except those of a shipped `form` the changeset `44158-stored-row-out-of-the-shippers-slot` names; a read that names its package, and a read of a name two or more enabled packages hold, a paired `.custom` package counted, except as listed above and in the changesets `44158-stored-row-out-of-the-shippers-slot` and `46317-shipped-item-beside-disabled-row`; an object whose name belongs to a disabled package (`404 OBJECT_PACKAGE_DISABLED`); and the stored rows, which are served again once their package is enabled.
