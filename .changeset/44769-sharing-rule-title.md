---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): a sharing rule and an assignment rule are titled by their display label, not their API name

Clause-②: no
Metadata-protocol: none

`sys_sharing_rule` and `sys_assignment_rule` declared `name`, the lowercase API name, as the record title, while both require a display label. Saving a rule in Setup therefore confirmed "Sharing Rule "west_region_tickets" created", and the record page and every place that names the record read the same machine name. Both objects now point their title at `label`, as `sys_queue` already does.

The API name stays visible and searchable: the All list of sharing rules and the list of assignment rules show it in a Name column after Active, the record page keeps it as a field, and search in every list matches it as before.
