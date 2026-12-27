---
'@object-ui/app-shell': patch
---

fix(console): an item's history shows an edit as an edit, and its audit log names people

Clause-②: no
Metadata-protocol: none

In Studio, an item's History no longer calls each edit of a published item "Created". An entry recorded as a creation is shown as an update when the entry before it left the item in place, so entries already stored read correctly too. An item made again after it was deleted still reads as created. Opening an entry shows the operation as it was recorded.

The Audit log tab shows the name of the person who made each change, as the Versions tab does, with the user id on hover. An id with no user behind it is shown as the id, marked unresolved. A change no user made still says `system`. No metadata changed. Nothing to migrate.
