---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a refusal of a request that names no package no longer gives the id of a disabled package

Clause-②: no
Metadata-protocol: none

A disabled package holds no name for a request that names no package (ADR-0150 D3), and the reads do not show its items. But many refusals of such a request still gave the id of the disabled package, or of its paired `.custom` package, in the message or in a field. Some also gave a remedy that did not work: they said to declare an override of a package that was disabled.

Now such a refusal says "a disabled package", and says to enable that package first (`PATCH /api/v1/packages/:id/enable`) or to name the package. `GET /api/v1/packages` shows which packages are disabled. Where an enabled package holds the name too, that package is named, and a list of holders names the enabled ones and counts the others. This covers:

- `403 NOT_OVERRIDABLE` on a save, a draft save, a publish, a delete and a rollback of an item a disabled package ships, or of an override stored in its `.custom` package;
- `403 ITEM_LOCKED` on the publish of the disabled package's draft: the error has no `packageId` field there;
- `404 NO_DRAFT` on a publish, and `404 VERSION_NOT_FOUND` on a rollback to a version the disabled package wrote;
- `409 RESOURCE_CONFLICT` where two packages hold the name, on every one of these requests: on a rollback, `details.candidates` lists only the holders the message names, so it can be shorter than the count in the message, or empty;
- `409 RESOURCE_CONFLICT` on the save of an `action` on another object, and on the rollback of a deleted object extension or picklist extension;
- `422 OBJECT_OVERLAY_PACKAGE_MISMATCH`, and the `400 VALIDATION_ERROR` of a list view stored over a form.

No status, no code and no accepted request changes. The shorter `details.candidates` is not a narrowing: it corrects a list that named a package holding no name for such a request (ADR-0150 D3, note of 2026-12-18), and removes no capability a caller could rely on.

Unchanged texts: every refusal while no package is disabled; a request that names a package; the reads, except the history and the diff (`46211-history-and-diff-name-no-disabled-package`) and `/layers` (`46317-shipped-item-beside-disabled-row`); `422 NAMESPACE_CONFLICT`, which still names the holder; the list of writable packages in `422 WRITABLE_PACKAGE_REQUIRED`; and a `.custom` package whose disabled base does not hold the name, which is a holder like any other.
