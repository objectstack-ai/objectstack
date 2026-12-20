---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): an unreadable access adjustment row can be read, deleted and replaced, as the boot log says

Clause-②: no
Metadata-protocol: none

When the stored body of an app's access adjustment row (`object_extension`, `position_extension` or `permission_extension` in the app's paired `.custom` package) cannot be read, the boot serves the row closed and its log tells the administrator to repair or delete it (ADR-0168 D4.7). The doors that read the row's body now let them:

- `GET /api/v1/meta/TYPE` and `GET /api/v1/meta/TYPE/NAME` answer 200 and serve the row as its target (`extend`) with a `_diagnostics` verdict (`valid: false`, code `unreadable_body`) that names why it cannot be read, what is served meanwhile and where it is repaired. Nothing of the stored body is served. They answered 503 "the metadata store could not be read".
- The list read registers the row closed, as the boot does: the object `private`, the position distributing no set, the permission set granting nothing. Never the app's value.
- `DELETE /api/v1/meta/object_extension/NAME?package=PAIR` removes an unreadable row and the app's value comes back (it answered 503). For `position_extension` and `permission_extension` the generic delete answers the Setup refusal (400) instead of 503: only Setup writes those rows.
- `PUT /api/v1/security/object-default-visibility/OBJECT` replaces an unreadable row with the value, or deletes it for the app's value (it answered 500 with the JSON parser's message). The position and permission-set adjustment doors (`PUT /api/v1/security/positions/NAME/adjustment`, `PUT /api/v1/security/permission-sets/NAME/adjustment`) replace or restore an unreadable row; they answered 503.
- A Setup write of the same value the corrupted row held replaces its bytes; it used to be taken as unchanged and left the row unreadable.

A stored row of any other type whose body does not parse still fails the read as before.
