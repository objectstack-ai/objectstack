---
'@objectstack/driver-sql': patch
---

fix(driver-sql): a call that names a tenant reaches an external table whose organization column `external.columnMap` renames

Clause-②: no
Metadata-protocol: none

An external object can map its organization field to a remote column of another name, for example `columnMap: { TENANT_CODE: 'organization_id' }`. The tenant predicate named the field, not that column, so every read, update and delete that carried a `tenantId` was refused with `INVALID_FILTER` (400) or failed. The predicate now names the mapped column, and the call answers the rows of its tenant.

- An object without a `columnMap` sends the same statement as before.
- When the remote table has no column for the organization field, the call is still refused. It is never answered without the tenant predicate.
