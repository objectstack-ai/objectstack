---
'@object-ui/app-shell': patch
---

fix(app-shell): Studio names each picklist, position and permission-set adjustment by the item it extends, and says Setup changes the Setup-written ones

Clause-②: no
Metadata-protocol: none

Studio's lists of a shared picklist's added options (`picklist_extension`), a position's adjustments (`position_extension`) and a permission set's adjustments (`permission_extension`) named every row "—" and linked it to `…/(unnamed-N)`. These items are stored under the extended item's name, with `extend` and no `name` or `label`. Each type now uses `extend` as its identity key, as `object_extension` already did. A row shows and opens the picklist, position or set it extends, the search box matches it, and the column is headed by that item's type ("Picklist", "Position", "Permission Set") instead of "Object".

On a position's or permission set's adjustments, which only Setup writes, the read-only reason on the header badge and on the item page's banner said "switch to or create a writable package to edit", even on the app's writable pair. It now says "Read-only · Open in Setup", the words of the strip above the page.
