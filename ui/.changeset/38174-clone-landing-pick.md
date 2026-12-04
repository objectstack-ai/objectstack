---
'@object-ui/app-shell': patch
---

feat(app-shell): "New similar" on a permission set offers the writable packages when the copy has nowhere to land (objectstack#38174)

The clone door now refuses a copy with no package to land in (`422 WRITABLE_PACKAGE_REQUIRED`, ADR-0070 D1): a set authored in no package, or a set a kernel package ships. The clone dialog shows that refusal in the server's words with one button per package the administrator can write (the package list's own `writable` verdict); choosing one sends the clone again with that package as the body's `package`. Nothing is chosen for the administrator, and with no writable package the server's sentence, which says to create one, stands alone.

Clause-②: no
Metadata-protocol: none
