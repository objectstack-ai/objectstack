---
'@object-ui/plugin-list': patch
'@object-ui/app-shell': patch
---

fix(plugin-list, app-shell): Reset and "Clear filters" keep keyboard focus on the list, and the whole row of the field picker picks the field

Clause-②: no
Metadata-protocol: none

- **Reset, "Clear filters" and "Clear search"** on a list page go away together with what they remove, and keyboard focus fell to the page: the next Tab started at the top. Focus now goes to the Filter control of the list's toolbar, on a desktop and on a phone. Saving a changed list into its view does the same. Focus that a person has put somewhere else in the meantime stays there.
- **The field list of Filter and Sort** picked a field only on its icon and name; a click or tap on the rest of the line did nothing. The whole line picks it now, at every width.
