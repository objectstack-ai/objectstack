---
"@objectstack/plugin-sharing": patch
---

A sharing rule takes effect for record writes on every server.

To settle the grants on records that are already stored, evaluate the rule (`POST /api/v1/sharing/rules/:idOrName/evaluate`) or restart a server: each start goes over every stored rule.

Clause-②: no

Metadata-protocol: none
