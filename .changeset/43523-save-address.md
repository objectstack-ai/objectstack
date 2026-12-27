---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol)!: with an app switched off, the customization the read shows can be saved with the version the read gave

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes and no stored row is rewritten; what narrows is a first-write save, and a draft save or a publish that follows a save, each naming no package; none has a rewritten form -->

A dashboard, a report or an email template that one package ships, and that a second package stored its own item of the same name for, could not be edited dependably once the second package was disabled. Which way it failed depended on whether the shipping package was registered before or after the stored rows were loaded.

- **The `version` is the one of the row that a save naming no package writes.** With the shipping package registered first, `GET /meta/:type/:name` and its `?layers=true` form gave the version of the disabled package's hidden row beside the environment's content, and a save sending it back in `If-Match` was refused `409 METADATA_CONFLICT` every time. They now give the version of the environment's customization, or of the shipping package's own customization where one is stored, and `null` where neither is.
- **That save edits the customization the read shows.** With the shipping package registered last, the save created a second customization, bound to the shipping package, beside the environment's one, which stayed stored and no longer showed. It now edits the environment's one, as it did in the other order.
- **A draft read gives `version: null` where the draft save is refused.** While the disabled package holds the name, a draft save naming no package is refused `409 RESOURCE_CONFLICT`; the read of the environment's draft gave that draft's version all the same.

**BREAKING** narrowing of three requests that name no package: a published save sent as a first write, and a draft save and a per-item publish that follow a save. It needs a disabled package that stored its own item of the name, the environment's own customization of it, and the shipping package registered after the stored rows were loaded. No setting restores the old answer.

The save used to go to the shipping package, where no row was stored. It goes to the environment's customization now, which the read shows, so a save that asks for no stored row is refused, as in the other order:

- **a published save with `If-None-Match: *` or `?createOnly=true`**: FROM accepted, as a second customization bound to the shipping package, TO `409 METADATA_CONFLICT` with nothing written. Way out: read the item and save with the `version` the read gave.

The save also used to leave the shipping package's own row, and the next request met it. The row is no longer created, so the next request answers as it does without the save, and as in the other order:

- **save, then draft save**: FROM accepted, as a draft of the shipping package, TO `409 RESOURCE_CONFLICT`;
- **save, then publish of a draft the shipping package already had stored**: FROM accepted, TO `409 RESOURCE_CONFLICT`, or `404 NO_DRAFT` when it is the only draft of the name.

Way out: to draft or publish there, name the shipping package in `?package=`: both requests are then accepted in either order.

No other save, delete or publish that was accepted over the same stored rows is now refused. One that was refused changes its code: a publish that sends the version of the `?layers=true` form, with no draft stored, answered `404 NO_DRAFT` (a `doc`: `403 NOT_OVERRIDABLE`) and now answers `409 METADATA_CONFLICT`.

While no package that holds the name is switched off, nothing changes, and an `action` answers as before in every case.
