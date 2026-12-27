---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a deleted object extension or picklist extension can be rolled back into the package it was deleted from

Clause-②: yes (widening)
Metadata-protocol: none

Add a field to an app's object, or a value to its picklist, in your own writable package, then delete that extension by mistake. A rollback to a saved version (`POST /api/v1/meta/object_extension/:name/rollback`, or `picklist_extension`) now puts it back into the package it was deleted from, and the field or the value is served at once. Before, no request could undo the delete: a rollback naming no package answered `400` and said to name one, and a rollback naming it answered `400` and said to leave it out.

Send the rollback without `package`. The version says which package it belongs to, and the answer's `message` names that package. If two packages extended the same object or list and both extensions were deleted, each version goes back into its own package.

While the package cannot take the extension back, the rollback is refused, the message says what to do, and nothing is written. It names the package, except a disabled one:

- not installed any more: `422 WRITABLE_PACKAGE_REQUIRED`;
- read-only: `422 WRITABLE_PACKAGE_REQUIRED`;
- disabled: `409 RESOURCE_CONFLICT`.

These answered `400 VALIDATION_ERROR` before.

Unchanged: a name two packages still extend is refused `409`; while one package's extension is stored, another package's version answers `404`; a version saved before the package was recorded, and a rollback that names a package, answer `400`.
