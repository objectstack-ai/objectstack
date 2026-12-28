---
'@object-ui/types': patch
'@object-ui/core': patch
'@object-ui/i18n': patch
'@object-ui/plugin-grid': patch
'@object-ui/app-shell': patch
---

fix(ui): a bulk action refused because ticked records are gone says how many

Clause-②: yes (widening) — widened face: one optional member, `recordNotFound`, on `ActionResult` (@object-ui/types) and `ActionResponseOutcome` (@object-ui/core), and one new key, `grid.range.selectedMissing`, in every catalogue of the lazy `grid-range` namespace of @object-ui/i18n
Metadata-protocol: none

- An action that runs once for all ticked records is refused whole when one of them no longer exists. The result window said "This record does not exist, or you do not have access to it", without saying which. It now says how many of the ticked records are gone. Closing the window reads the list again and keeps the other ticks, as before, so one more press runs the action for the rest.
- The records are counted with the person's own rights. A record that only moved to another page, or left the list's filter, is not counted. When the count is not known, and on any other refusal, the window reads as before.
- `ActionResult.recordNotFound` is `true` on a failed script or flow action whose refusal carried the code `RECORD_NOT_FOUND`.
