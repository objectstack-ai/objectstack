---
'@objectstack/knowledge-turso': patch
'@objectstack/service-settings': patch
---

fix(knowledge-turso)!: the `turso_url` knowledge setting holds an address alone, and the token goes in its own field

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) `turso_url` is a setting an operator saves, not a metadata key; no authorable key, accepted metadata value or public export changes, and no stored row is rewritten -->

**BREAKING** accept-set narrowing of the `knowledge.turso_url` setting. A URL with userinfo, a fragment, or a query parameter other than `tls` and `cache` is refused when it is saved, with `400 SETTINGS_VALIDATION` naming the Auth token field, `turso_auth_token`. "Test connection" refuses it too, and its answer does not repeat the URL.

- **`OS_KNOWLEDGE_TURSO_URL`** is held to the same rule: such a value is not in force, and the knowledge store answers `SERVICE_UNAVAILABLE` saying so rather than open another database. Set `OS_KNOWLEDGE_TURSO_AUTH_TOKEN` for the token and leave the variable with the address.
- **A URL saved before this release** still opens. The boot logs one warning asking for both fields to be saved again.
- **`@objectstack/service-settings`**: the log line for an `OS_*` override that does not match its setting's declared `pattern` now gives the value's length and no longer prints the value.
