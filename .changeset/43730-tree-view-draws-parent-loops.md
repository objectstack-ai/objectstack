---
'@object-ui/plugin-tree': patch
'@object-ui/plugin-form': patch
'@object-ui/fields': patch
---

fix(ui): the tree view shows every record it counts, and a tree field's picker no longer offers the record itself

Clause-②: no
Metadata-protocol: none

When stored records are each other's parent (A under B while B is under A), the tree view showed neither them nor anything below them, while its footer still counted them. One record of such a loop now stands at the top level, the first in the list's order, and the others nest under it, so each record can be opened and its parent corrected.

On an edit form, the picker of a `tree` field no longer lists the record being edited. It still lists the records below it. Editing a `tree` field directly in a grid or on a record page is unchanged and still lists the record itself. A plain lookup to the same object is unchanged too.

In the full record picker, a `lookupFilters` entry that only leaves one record out by its id (`id`, `ne`) no longer adds an "Id" box to the filter panel. The entry still applies.

The server still accepts a save that makes a record its own ancestor.
