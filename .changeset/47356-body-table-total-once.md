---
'@object-ui/plugin-detail': patch
---

fix: a record with a total under its child table asks the server for that total once

Clause-②: no
Metadata-protocol: none

- **Opening a record:** the total under a child table was asked twice with the same request, once beside the rows and again when they arrived. It is asked once. The figure was right before and is the same now.
- **After a line is added or deleted, and on moving to another record:** the same second request is gone there too. The total is still asked again after every such change, after an edited line, and when the list's filter changes.
