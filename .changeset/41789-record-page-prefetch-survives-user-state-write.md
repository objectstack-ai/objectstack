---
'@object-ui/data-objectstack': patch
'@object-ui/app-shell': patch
---

fix(console): stepping to the next record opens from its prefetched page after a record open's recent-items write

Clause-②: no
Metadata-protocol: none

In a record drawer or the record pane, the previous and next records' pages are asked ahead so a step opens with no request. Three things threw that work away:

- **A write to the per-user UI state store dropped every held record page.** `ObjectStackAdapter` dropped all record page payloads, prefetched or on the wire, on any write. A write to `sys_user_preference` (favourites, recent items and the like) no longer does, unless the page's request names that store (its own page, or a page listing it as a related list). Every other write still drops them.
- **The recent-items write raced the page it records.** A debounced user-state write (`createDebouncedFlush`) now waits, once its delay is up, until the page's own requests have gone quiet (at most 8 s), so it no longer shares a slow link with the record being opened. An explicit flush still writes at once.
- **A neighbour prefetched before the object list loaded was asked with a stale request.** The page's history source is known only once the object list naming `sys_audit_log` arrives; the step then asked a different request than the one prefetched. The neighbours are now asked again when the page's stream parts change, with the request their open sends.

Nothing an author can write changes.
