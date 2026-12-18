---
'@objectstack/metadata-protocol': minor
'@objectstack/runtime': minor
'@objectstack/cloud-connection': minor
---

feat(metadata-protocol): an installed app object's default visibility moves only through Setup

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — no skill under `skills/**` teaches the `sharingModel` of an object extension; the Setup door that sets it ships in this same release

<!-- adr-0087: registered object-extension-sharing-model-setup-door-only -->

The `sharingModel` of an `object_extension` row in an app's paired `.custom` package (the customer's default visibility of the app's object, new in this release) now moves only through the Setup door, `PUT /security/object-default-visibility/:object` (Setup → Access overview), which confirms a wider value, records the change and reconciles the object's sharing rules.

Every other door that writes or removes one such row refuses, `400 VALIDATION_ERROR` with `issues[0].path` `sharingModel`, a body whose `sharingModel` differs from the one the published row of the same package holds, and writes nothing:

- the metadata save, draft and publish alike (a draft is compared with the published row);
- the draft publish (`publishMetaItem`, and the package publish that promotes drafts);
- a restore of an earlier version (rollback and revert);
- the delete of the published row;
- the revert of a package commit that created the row (`revertCommit`, and `rollbackToPackageCommit` through it): the item goes into `failed[]` with the same sentence, the row stays, and the revert answers `success: false`.

Deleting the whole pair package is not one of these doors: it removes the customer's own package with every adjustment in it, rows included, as a deliberate removal. Whether that delete should confirm the objects it widens, or reconcile their sharing rules afterwards, is follow-up #42040.

The question is equality: a body that leaves the key out removes it (a save replaces the row whole), and a tighter value is refused as well as a wider one. A body carrying the published value unchanged passes, which is what Studio sends when it saves the row it read; a buffer opened before a Setup change is refused with the instruction to reload.

The pair install (`POST /api/v1/marketplace/install-local`) judges every object extension of the object's pair before it writes anything: an entry whose value differs from the value the pair installed here holds for the object refuses the whole install (`422 VALIDATION_ERROR`, one row per object in `details.refusals`), naming the objects. Fix: set each object's default visibility in Setup → Access overview to the value the package carries, then install it again.

`ObjectStackProtocolImplementation#writeObjectDefaultVisibility` is the Setup door's one write of the key (the pair's pending draft and published row, deleted when left empty), through the save and delete doors, so each write leaves its history and audit rows.
