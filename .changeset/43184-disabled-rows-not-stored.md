---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol)!: while an enabled package holds a name, a request that names no package answers as if a disabled package's rows and drafts were not stored

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes and no stored row is rewritten; what changes is which stored row or draft six kinds of request naming no package mean beside a disabled package's, and they have no rewritten form -->

A disabled package holds no name (ADR-0150 D3). The reads followed that already, but the save, the draft save, the per-item publish, the draft discard and the delete still counted the disabled package's stored rows and drafts, and those of its paired `.custom` package. So beside an enabled package's item, most of these requests answered `409 RESOURCE_CONFLICT`, some naming the disabled package, and which one was refused could depend on which row was loaded first.

Now, while an enabled package holds the name (it ships the item, or stores a published row of it), these requests, the draft read, the preview and the draft layer of `/layers` leave those rows and drafts out. The disabled package's rows and drafts are never written, published or removed by such a request, and they are back when the package is enabled.

**Now accepted, FROM `409 RESOURCE_CONFLICT`:**

- a save, a draft save, a publish, a discard or a delete that means the enabled package's row or draft, or one stored under no package;
- a delete beside a row stored under no package: it removes the enabled package's row, which the read serves.

With two or more enabled packages the request is still refused, and the message names the enabled ones only.

**BREAKING**, no switch restores the old behaviour. For a request that names no package:

- **A publish or a discard where only the disabled package, or its `.custom` package, has a draft.** FROM `409`, or publishing or removing that draft or one stored under no package that no read showed, TO `404 NO_DRAFT` for the publish and "no pending draft" for the discard.
- **A discard where the enabled package and no package both have a draft.** FROM removing the one stored under no package, or `409`, TO removing the enabled package's, the one the draft read shows.
- **A save of an `action` whose body names an object only disabled packages use the name on**, while an enabled package uses the name on another object. FROM changing the row stored under no package there, which the list leaves out, TO `409 RESOURCE_CONFLICT`. A draft of no package on such an object is no longer read, published or discarded either.
- **A draft read whose version was `null`**, because the draft save was refused, gives the draft's version where that save is now accepted.

FROM a request that names no package TO one that names the package it means: `?package=` on the REST door, `packageId` in process.

Unchanged: every request while no package is disabled, or while every package holding the name is; every request that names its package; a rollback; a `position` or a `capability`, whose one definition per name a disabled package keeps (`422 NAMESPACE_CONFLICT`); an `object` and a `package` item; and an enabled package that has only a draft of a name a disabled package stores a published row of.
