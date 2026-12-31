---
"@objectstack/service-automation": patch
---

fix(service-automation): on a cloud-managed deployment, a connector with no credential names only the step its administrator can take

A connector whose credential has no value says why. On a cloud-hosted environment that reason told the reader to set a server environment variable, add its name to `OS_CONNECTOR_ENV_CREDENTIALS`, or use the host's credential resolver, none of which an administrator there can do. It now names only Setup → Integrations & Developer → Connector Credentials, and the `PUT` route behind that page.

A self-hosted deployment reads the same words as before.

Clause-②: no
Metadata-protocol: none
