---
'@objectstack/spec': minor
'@objectstack/runtime': patch
---

Clause-②: yes (narrowing)
Metadata-protocol: added
Skills-docs: none — no skill teaches the switch body, and every docs page that shows it already sends `{ "enabled": true | false }`

<!-- adr-0087: not-required (no-migration-prescription) the one key this adds, `enabled` on the new `ActivationRequest` schema, is a member of a REST request body, and no stored or authored metadata carries that body, so there is nothing for a conversion to rewrite: the one-line fix for a caller is below -->

**BREAKING** for a caller of the packaged-metadata switch doors, `POST /api/v1/actions/_activation/:object/:action` and `POST /api/v1/security/_activation/:type/:name` (positions, permission sets, declared sharing rules, webhooks, queues and assignment rules, and the addressed `webhook/:ns/:name` form), that sends an empty body, no body or `null`. That request used to switch the item ON and record it as the administrator's choice; it now answers `400 VALIDATION_FAILED` with one field row `{ field: 'enabled', code: 'required' }`, and nothing is switched. **Fix:** add `"enabled": true` to the body to switch the item on (`"enabled": false` to switch it off). The flow toggle, `POST /api/v1/automation/:name/toggle`, already follows this rule, so every switch door now refuses a request that does not say which way.

- **`@objectstack/spec`**: new `ActivationRequestSchema` (`@objectstack/spec/api`), the body both doors read: `{ enabled: boolean }`, closed, `enabled` required. Types `ActivationRequest` and `ActivationRequestParsed`.
- **`@objectstack/runtime`**: the shared activation body reader takes its member set from that schema and refuses a missing `enabled`, after both authority gates and before any lookup or write, as it already refused an unknown key or a non-boolean `enabled`.
- **Unchanged.** A body carrying `enabled: true` or `enabled: false`, and the Console, which always sends the key.
