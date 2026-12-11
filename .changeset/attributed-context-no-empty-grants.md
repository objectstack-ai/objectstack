---
'@objectstack/service-automation': patch
'@objectstack/plugin-approvals': patch
---

Clause-②: no
Metadata-protocol: none

An elevated write made for a named person no longer carries empty `positions` / `permissions` beside that person's id, so a `runAs: 'user'` hook the write fires resolves the person's own grants instead of the member baseline the empty arrays used to leave it on. The write itself is authorized exactly as before.

- Connector connection writes (connect, reconnect, revoke) also name the connection's organization, so the hook runs on the person's grants in that organization, with its members as peers. The organization scopes the write at the driver too; every row it addresses is already that organization's.
- An approval decision made through an emailed action link names the request's organization the same way, as the status mirror already did.
- Connector credential writes and the flow activation ledger write belong to no organization, so there the hook resolves the person's organization-less envelope: no organization-scoped position or permission set, the person alone as peer, and platform standing where the person holds it.

Hand-built contexts follow the same rule: carried arrays are kept as they are, even empty ones; leave them off, and name the organization as `tenantId`, to have the person's grants in it resolved.
