---
'@object-ui/app-shell': patch
'@object-ui/components': patch
'@object-ui/fields': patch
'@object-ui/i18n': patch
'@object-ui/plugin-kanban': patch
'@object-ui/plugin-list': patch
---

fix(ui): a copy of a shared view staged on an unsaved field keeps its layout

Clause-②: no
Metadata-protocol: none

- "Save as my view", while a shared view is changed in Design mode so that it stands on a field not saved yet, stores the layout the view has instead of a board without a lane, which was refused, or with lanes of the other field.
- Only the entries that name such a field are left out of the copy. A sort or a filter beside them stays, also when its value or direction is spelled like the field.
- The board lane of an option removed from its field takes no card and offers neither "New" nor "Hide column", and a copied line starts without such an option: the server refused all of them.
- "Visible columns" of a board counts and lists a removed option's lane when the view lists it itself.
- "Move left" and "Move right" are not offered where a column would cross the pinned ones, where they changed nothing, nor in the Studio Records tab of a read-only package, where they ordered the columns in that browser alone.
- In Chinese, the bar lists the fields created or changed without a pair of quotes around the whole list.
- After a change of names in one language alone, the bar says that readers in that language see it, no longer that everyone does.
