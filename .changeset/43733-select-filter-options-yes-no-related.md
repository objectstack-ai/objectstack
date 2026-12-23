---
"@object-ui/plugin-dashboard": patch
---

Clause-②: no
Metadata-protocol: none

A dashboard's global filter declared as `select` with neither `options` nor `optionsFrom` offered only "All" in two cases. Bound to a yes/no field it now offers Yes and No. Bound to a field of a related object by a dotted path (`account.region`) it now offers the options that field declares.
