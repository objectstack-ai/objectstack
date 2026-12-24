---
'@objectstack/spec': patch
'@objectstack/objectql': patch
'@objectstack/driver-memory': patch
'@objectstack/plugin-security': patch
---

feat(driver-memory,objectql): "take 3 if there are 3" works on the in-memory driver

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: none: the option is taught in `objectstack-data` in the last pull request of this card; until then this note and the type's doc comment are the reference.

`engine.update` with `increment` answered `501 NOT_IMPLEMENTED` on the in-memory driver. `InMemoryDriver` now has `incrementById()` and declares `supports.atomicIncrement`, so development and tests without a database get the bounds and answers of the databases: all or nothing, `409 INCREMENT_OUT_OF_BOUNDS` past a bound, an empty field refused, decimals exact.

One limit is the driver's own: a transaction that is undone there takes back what every caller wrote since it began, their increments included. The engine opens one around an update of an object that has an update hook. So with a hook, callers at the same time can be served more than there is. Test that case on a database.

MongoDB is not covered. It answers `501 NOT_IMPLEMENTED` as before, with nothing written.

Two refusals of `increment` say more than they did, on every driver:

- A `beforeUpdate` hook that changes the number, or moves the write to another transaction, was refused with a plain error. The refusal now carries the code `ERR_HOOK_MOVED_INCREMENT`. The hook needs the fix, not the caller.
- A caller who may not read the field got a `userMessage` about fields they may not edit. It now says that the request adds to or takes from a field they do not have access to. The code (`PERMISSION_DENIED`), the status (403) and `message` are unchanged.
