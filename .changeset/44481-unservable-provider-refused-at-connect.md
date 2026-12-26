---
'@objectstack/service-automation': patch
---

fix(service-automation): a connector its provider can never serve says so before an administrator connects it

Clause-②: no
Metadata-protocol: none

A plugin can register a connector provider without saying that it asks the per-dispatch credential handle (`registerConnectorProvider(…, { credentialHandle: true })`). An `oauth2` `authorization_code` connector on such a provider is held degraded and never called, but the connection door still answered "not connected" and let an administrator sign in at the vendor for nothing.

`GET` and `POST /api/v1/automation/connectors/:name/connection`, and the vendor's callback, now refuse such a connector with `400 VALIDATION_ERROR` and the same reason the connector is held with. A connection stored for it earlier is still read, and `DELETE` still removes it.

The built-in `rest`, `openapi` and `mcp` providers ask the handle and are not affected. A plugin author whose provider reads `ConnectorProviderContext.credentialHandle` on every request registers it with `{ credentialHandle: true }`.
