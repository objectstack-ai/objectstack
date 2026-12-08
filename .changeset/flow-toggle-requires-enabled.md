---
'@objectstack/runtime': patch
---

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable metadata key, value or metadata type changes and no published interface gains or loses a member; the published spec contract already required `enabled` and the SDK already sends it, only the running REST door stops accepting a body without it -->

**BREAKING** for a caller of `POST /api/v1/automation/:name/toggle` that sends an empty body, no body or `null`: that request used to switch the flow on and now answers `400 VALIDATION_FAILED` naming `enabled` (`required`), and the flow is not touched. Send `{ "enabled": true }` to switch it on (`{ "enabled": false }` to switch it off), as `client.automation.toggle` already does.

- **Unchanged.** A body carrying `enabled: true` or `enabled: false`, and the SDK's `client.automation.toggle(name, enabled)`. The `_activation` doors for actions, positions and permissions follow the same rule in this release (see the activation switch's own note).
