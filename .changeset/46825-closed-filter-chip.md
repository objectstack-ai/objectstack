---
"@object-ui/plugin-list": patch
"@object-ui/app-shell": patch
---

Clause-②: no
Metadata-protocol: none

When a list view is filtered by a field that the person may not use, the chip of that filter reads "Field not available" and shows no field name, no operator and no value. The filter still applies, and saving something else in the view keeps it. In a view of their own the person can remove it, from the chip, from the filter panel and on a phone. In a shared view it stays locked, as the other filters of the view are, and while an administrator designs the shared view the chip names the field.
