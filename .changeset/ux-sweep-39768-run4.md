---
'@object-ui/app-shell': patch
---

fix(app-shell): a delegated security admin is not offered Add or Remove on a position outside their scope

Clause-②: no
Metadata-protocol: none

The Setup position page's holders section offered Add and Remove on every position, and the server's delegated-administration gate refused each one outside the caller's scope (`DELEGATION_SCOPE_VIOLATION`). It now reads the caller's own `my-delegable-scope` report, as the permission set page's holders section does since #34741: where the report names delegated scopes and the position is not among its `assignablePositions`, the holders are listed with no Add and no Remove. A tenant-level administrator, a caller holding no delegated scope, and a missing, loading or failed report keep the controls; the server still decides.
