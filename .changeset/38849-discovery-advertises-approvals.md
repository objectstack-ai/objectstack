---
'@objectstack/metadata-protocol': patch
'@objectstack/rest': patch
---

fix(discovery): `routes.approvals` is advertised exactly when the approvals doors serve

Clause-②: no
Metadata-protocol: none

The discovery document now fills the declared `routes.approvals` key when the request's kernel has an `approvals` service, and leaves it out when it has none. That is the same check the approvals doors make: each one answers `501 NOT_IMPLEMENTED` when no approvals service is present. The REST discovery endpoint reports the base it mounted the doors on, so a deployment with a moved `apiPath` or an environment-scoped request reads its own base back, not the `/api/v1` default. Before this change no producer ever filled the key, so a client could not learn from discovery that a deployment runs no approvals service. The SDK still falls back to `/api/v1/approvals` when the key is absent, as before.
