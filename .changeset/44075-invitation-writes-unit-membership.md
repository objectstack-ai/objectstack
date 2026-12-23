---
'@objectstack/plugin-security': minor
'@objectstack/plugin-auth': minor
---

feat(plugin-security,plugin-auth)!: accepting an invitation puts the person in the business unit it names

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill teaches invitation placement

Accepting an invitation that names a business unit now writes the `sys_business_unit_member` row, with or without positions. The unit becomes the person's primary one when they have no primary unit in that organization; a person who has one keeps it. Before, acceptance wrote only the position assignments, and an invitation that named a unit and no position placed nobody.

The membership is written right after the organization membership, not in one transaction with it. When it fails, the person stays a member of the organization and the failure is logged, as for positions. Running it again writes no second row.

**BREAKING** An invitation that names a unit and no position is now checked when it is issued, by the rule that already applies to one with positions. A platform administrator may name any unit, an organization administrator a unit of their own organization, and a delegated administrator a unit inside the subtree of a scope that grants `manageAssignments`. Any other unit is refused with `403 INVITE_PLACEMENT_OUTSIDE_ISSUER_SCOPE`, and a deployment without `@objectstack/plugin-security` answers `403 INVITE_PLACEMENT_UNSUPPORTED`. ADR-0105 D8.

Fix: name a unit you administer, or leave `businessUnitId` out of the invitation.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or public export changes, and no stored row is rewritten; what narrows is which unit an invitation without positions may name when it is issued -->
