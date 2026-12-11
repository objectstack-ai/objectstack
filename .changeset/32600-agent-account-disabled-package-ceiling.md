---
'@objectstack/plugin-security': patch
---

fix(plugin-security)!: an AI service account is refused a disabled package's set or position above the agent ceiling

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and no stored row is rewritten; what narrows is the grant door's answer to moving a disabled package's ceiling-breaching set or position onto an AI service account, a write with no rewritten form -->

The refusal that keeps a set above the agent ceiling off an AI service account (ADR-0151 D3) now judges a disabled package's sets and positions on their definitions. Before, the security catalog serves none of a disabled package's items, so the refusal read such a set as absent and admitted an update that moved a person's grant of it, or their assignment of the package's position, onto an AI service account. That update is now refused, `400 VALIDATION_FAILED` with `invalid_value` at `permission_set` or `position`, naming the set and what in it breaches, as it is while the package is enabled.

A disabled package's set grants nothing while the package is off, and the clamp at evaluation still holds once it is enabled again; what was missing is the loud answer at assignment. A person's grants and a set within the ceiling move as before.
