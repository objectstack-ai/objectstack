---
'@objectstack/core': patch
'@objectstack/plugin-security': patch
---

perf(security): the access overview and the permission-set list ask the database fewer questions, and say where their time goes

Clause-②: no
Metadata-protocol: none

`GET /api/v1/security/access-overview` read the activation ledger once for every position, one after the other, so its time grew with the number of positions. It now reads the ledger once for all of them. The read behind "who may act on this object" (`ISecurityService.describeObjectAccess`) had the same loop and has the same fix.

The organization-wide position-assignment reads behind the overview, `GET /api/v1/meta/permission?include=usage` and `GET /api/v1/meta/position?include=grants` now name the columns they use. They no longer look up each holder's name for a record title nobody reads, which saves one more statement each.

The answers are unchanged, and a read that fails still refuses the whole answer.

Both reads now report one `Server-Timing` member per step, when the request's timing is collected: `access-catalog`, `access-holders`, `access-sets`, `access-objects` and `access-exceptions` for the overview; `usage-reach` and `usage-adjustments` for the permission-set list.
