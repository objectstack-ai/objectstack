---
"@object-ui/plugin-list": patch
"@object-ui/app-shell": patch
---

Clause-②: no
Metadata-protocol: none

When a list view is filtered by a field that the person may not use, whether their permissions close it or the object definition they are served leaves it out, the chip of that filter reads "Field not available" and shows no field name, no operator and no value. The filter still applies, and saving something else in the view keeps it. In a view of their own the person can remove it, from the chip, from the filter panel and on a phone. In a shared view it stays locked, as the other filters of the view are, and while an administrator designs the shared view the chip names the field. Saving a view of their own keeps a stored sort on such a field, however the list was opened. A filter on a deleted or mistyped field reads the same way to a person who does not see the whole definition; who does, an administrator or a designer, still reads its name. While the list is still reading the definition, a filter chip holds its place and says nothing.
