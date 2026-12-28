---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol)!: while an enabled package holds a name, a request that names no package answers as if a disabled package's rows and drafts were not stored

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes and no stored row is rewritten; what changes is which stored row or draft six kinds of request naming no package mean beside a disabled package's, and they have no rewritten form -->

A disabled package holds no name (ADR-0150 D3). The reads followed that already, but the save, the draft save, the per-item publish, the draft discard and the delete still counted the disabled package's stored rows and drafts, and those of its paired `.custom` package. So beside an enabled package's item, most of these requests answered `409 RESOURCE_CONFLICT`, some naming the disabled package, and which one was refused could depend on which row was loaded first.

Now, while an enabled package holds the name (it ships the item, or stores a published row of it), these requests, the draft read, the preview and the draft layer of `/layers` leave those rows and drafts out. The disabled package's rows and drafts are never written, published or removed by such a request, and they are back when the package is enabled.

**Now accepted, FROM `409 RESOURCE_CONFLICT`:**

- a save, a draft save, a publish, a discard or a delete that means the enabled package's row or draft, or one stored under no package (a publish of such a draft could also answer `404 NO_DRAFT`);
- a delete beside a row stored under no package: it removes the enabled package's row, which the read serves.

With two or more enabled packages the request is still refused, and the message names the enabled ones only.

**BREAKING**, no switch restores the old behaviour. A request that names no package, beside an enabled holder, now gets the answer it gets with the disabled package's rows and drafts removed from the store, with one exception in the list below. Where that differs from a request accepted before:

- **A publish or a discard where only the disabled package, or its `.custom` package, has a draft.** FROM `409`, or publishing or removing that draft or one stored under no package that no read showed, TO `404 NO_DRAFT` for the publish and "no pending draft" for the discard.
- **A save or a discard that two enabled holders answer for.** Beside a disabled package's row, a save of an `app`, `page`, `dashboard` or `skill` that an enabled package and its own `.custom` package both store, and a save of an `action` that two enabled packages hold, FROM changing one of the two rows, TO `409 RESOURCE_CONFLICT` naming the two, as with nothing disabled. The same for a discard of a draft stored under no package there: FROM removing it, TO `409`.
- **A save, draft save or publish of an item one enabled package ships in code, where the only published rows are the disabled package's or its `.custom` package's.** It is stored for the enabled package, never under no package, so this is the one state whose answers differ from those without the disabled package's rows. A draft save, FROM a refusal, TO storing the enabled package's draft. A publish of a draft stored under no package, FROM a refusal, TO publishing it into the enabled package (an item that takes no runtime edit is still refused `403`). The discard, the draft read and the preview take the same draft: the enabled package's, else the one stored under no package. A draft that only a third package has is not it: name that package.
- **The save in that state** was stored for the enabled package before too, but two cases change. Where the enabled package's own `.custom` package customizes the item, FROM storing a row for the enabled package, TO `403 NOT_OVERRIDABLE`, as with nothing disabled. Where the disabled package's `.custom` package stores a row of a `view` too, FROM changing that hidden row, TO storing one for the enabled package.
- **A discard where the enabled package and no package both have a draft.** FROM removing the one stored under no package, or `409`, TO removing the enabled package's, the one the draft read shows.
- **A save of an `action` whose body names an object only disabled packages use the name on**, while an enabled package uses the name on another object. FROM changing the row stored under no package there, which the list leaves out, TO `409 RESOURCE_CONFLICT`. A draft of no package on such an object is no longer read, published or discarded either.
- **A draft read whose version was `null`**, because the draft save was refused, gives the draft's version where that save is now accepted.

FROM a request that names no package TO one that names the package it means: `?package=` on the REST door, `packageId` in process.

Unchanged: every request while no package is disabled, or while every package holding the name is; every request that names its package; a rollback; a `position` or a `capability`, whose one definition per name a disabled package keeps (`422 NAMESPACE_CONFLICT`); an `object` and a `package` item; and an enabled package that has only a draft of a name a disabled package stores a published row of.
