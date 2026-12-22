---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): Setup replaces every access adjustment row that cannot be read, not only one that does not parse

Clause-②: no
Metadata-protocol: none

An app's stored access adjustment row (`object_extension`, `position_extension` or `permission_extension` in the app's paired `.custom` package) cannot be read when its body does not parse, is not an object, or names no target (no `extend`). It is served closed until it is repaired or deleted (ADR-0168 D4.7), and its message sends the administrator to Setup. The doors now treat all three the same, with or without a stored `checksum`:

- `PUT /api/v1/security/object-default-visibility/OBJECT` replaces a row whose body names no target with a complete one (it answered 422 `INVALID_METADATA`), and `DELETE /api/v1/meta/object_extension/OBJECT?package=PAIR` removes it.
- A Setup save of the value the row held before it was damaged replaces the row. For a body that parses but cannot be read, the object, position and permission-set doors answered 200 and left the damaged row stored.
- An unparseable row stored without a `checksum` is read, deleted and replaced as a stamped one is; those doors answered 500 or 503. Its version is the hash of its stored bytes.
- An unparseable pending draft no longer fails the draft read (`?state=draft`) or the Setup save with 500, and a draft can be saved while the published row is unreadable.
- Publishing a pending draft that cannot be read answers 422 `INVALID_METADATA` and changes nothing. For `position_extension` and `permission_extension` it answered 200 when the published row could not be read either.

Replacing a row that cannot be read stores the target and the value set in Setup, and nothing else of the damaged body: an `object_extension` row's added fields and arrangement are saved again in Studio. Earlier saved versions stay in the item's history.

A stored row of any other type whose body does not parse still fails the read as before.
