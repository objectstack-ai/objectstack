---
'@objectstack/plugin-security': patch
'@objectstack/plugin-auth': patch
---

feat(plugin-security,plugin-auth)!: accepting an invitation puts the person in the business unit it names

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: updated here

Accepting an invitation that names a business unit now writes the `sys_business_unit_member` row, with or without positions. The unit becomes the person's primary one when they have no primary unit in that organization; a person who has one keeps it. Before, acceptance wrote only the position assignments, and an invitation that named a unit and no position placed nobody.

The membership is written right after the organization membership, not in one transaction with it. When it fails, the person stays a member of the organization, and one `error` log line names the invitation, the person, the unit and every reason; before, a failed placement was a `warn`. Nothing retries it: add what is missing by hand.

**BREAKING** An invitation that names a unit and no position is now checked when it is issued, by the rule that already applies to one with positions. A platform administrator may name any unit of the invitation's organization, an organization administrator a unit of their own organization, and a delegated administrator a unit inside the subtree of a scope that grants `manageAssignments`. Any other unit is refused with `403 INVITE_PLACEMENT_OUTSIDE_ISSUER_SCOPE`, and a deployment without `@objectstack/plugin-security` answers `403 INVITE_PLACEMENT_UNSUPPORTED`. It is judged again on acceptance, on the authority the issuer holds then, which an invitation with positions is not: invitations with a unit alone that were issued before this version were never checked, and a stored one does not say which kind it is. When that no longer covers the unit, the person joins the organization without the unit, and the same error is logged. ADR-0105 D8.

**BREAKING** An invitation, with or without positions, is refused with the same `403` when its unit does not exist, is switched off (`active: false`), or belongs to another organization than the one the invitation is for. Acceptance refuses such a placement too, for an invitation already pending: the person joins the organization without the unit and its positions. Before, a platform administrator could name another organization's unit, and anyone who may invite into a unit could name one that is switched off.

Fix: name an active unit of the invitation's organization that you administer, or leave `businessUnitId` out of the invitation.

For code that calls `@objectstack/plugin-security` directly: `DelegatedAdminGate` gains `assertUnitPlacement`, the `gate` given to `createInvitationPlacementService` must have it, and `readPlacementIntent`, like `readInvitationPlacementIntent` of `@objectstack/plugin-auth`, now answers an intent with `positions: []` for a row that names a unit and no position.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key or accepted metadata value changes, the TypeScript surface that changes is the invitation-placement seam between two platform packages, and no stored row is rewritten; what narrows is which unit an invitation may name -->
