---
"@object-ui/app-shell": patch
---

fix(record page): a line that starts an approval locks the open record page

Clause-②: no
Metadata-protocol: none

When adding, editing or deleting a line in a related list moved a rolled-up amount past the point where an approval starts, the record page showed the new amount but still offered Edit, New and the row menus, and only a reload showed that the record was in approval. The page now reads the approval state again when a related record is written, as it already did for a write to the record itself: the approval tag appears and the locked buttons go away at once. A line change that starts no approval changes nothing on the page.
