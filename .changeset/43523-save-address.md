---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): with an app switched off, the customization the read shows can be saved with the version the read gave

Clause-②: no
Metadata-protocol: none

A dashboard, a report or an email template that one package ships, and that a second package stored its own item of the same name for, could not be edited dependably once the second package was disabled. Which way it failed depended on whether the shipping package was registered before or after the stored rows were loaded.

- **The `version` is the one of the row that a save naming no package writes.** With the shipping package registered first, `GET /meta/:type/:name` and its `?layers=true` form gave the version of the disabled package's hidden row beside the environment's content, and a save sending it back in `If-Match` was refused `409 METADATA_CONFLICT` every time. They now give the version of the environment's customization, or of the shipping package's own customization where one is stored, and `null` where neither is.
- **That save edits the customization the read shows.** With the shipping package registered last, the save created a second customization, bound to the shipping package, beside the environment's one, which stayed stored and no longer showed. It now edits the environment's one, as it did in the other order.
- **A draft read gives `version: null` where the draft save is refused.** While the disabled package holds the name, a draft save naming no package is refused `409 RESOURCE_CONFLICT`; the read of the environment's draft gave that draft's version all the same.

Over the same stored rows, no save, delete or publish that was accepted is now refused. One sequence answers differently, with the shipping package registered last: the save above used to create that package's own row, and a draft save naming no package was accepted after it. The row is no longer created, so that draft save is refused `409 RESOURCE_CONFLICT`, as it is before the save and in the other order. After that save, publishing a draft the shipping package already had stored is refused too, as in the other order: `409 RESOURCE_CONFLICT`, or `404 NO_DRAFT` when it is the only draft of the name. Both requests are accepted when they name the shipping package in `?package=`.

While no package that holds the name is switched off, nothing changes, and an `action` answers as before in every case.
