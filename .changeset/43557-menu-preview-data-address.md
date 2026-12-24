---
'@object-ui/app-shell': patch
---

Clause-②: no
Metadata-protocol: none

The address preview of a menu item in Studio's app designer shows `{data}`, `{current_user_id}` and `{current_org_id}` as written (#43557). An item that opens the record its own data source names (`recordId: '{data}'`) used to show `#`, as if it led nowhere, and the other two were shown percent-encoded.
