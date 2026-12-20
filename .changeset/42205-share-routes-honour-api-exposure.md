---
'@objectstack/rest': patch
---

fix(rest): the record-sharing routes refuse an object closed to the API, as every other `/data` route does

Clause-②: no (narrowing)
Metadata-protocol: none

`GET` and `POST /api/v1/data/{object}/{id}/shares` and `DELETE /api/v1/data/{object}/{id}/shares/{shareId}` now ask the object's API exposure before they reach the sharing service. An object declaring `enable.apiEnabled: false` answers `404 OBJECT_API_DISABLED` on all three, and an object whose `enable.apiMethods` leaves the operation out answers `405 OBJECT_API_METHOD_NOT_ALLOWED`. Listing a record's grants asks `get`; granting and revoking ask `update`, the operation the change-owner routes ask. The same gate refuses a grant or revoke on `sys_api_key` from a caller an API key admitted with `403 PERMISSION_DENIED`, the answer every other `/data` write gives it. The refusals come in this family's nested error envelope (`error.code`, with `error.details.object` and, on a 405, `error.details.allowed`), like its other refusals. Before this, the three routes answered for a closed object while the object's own record routes refused it. `openapi.json` no longer documents the three routes for an object that refuses them.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, public export or stored row changes; what narrows is the record-sharing routes' answer for an object whose author already closed it to the API, a request with no rewritten form -->
