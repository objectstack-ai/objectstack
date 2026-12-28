---
'@objectstack/plugin-security': patch
'@objectstack/plugin-auth': patch
'@objectstack/platform-objects': patch
'@objectstack/spec': patch
---

fix(plugin-security,plugin-auth)!: an invitation that names positions and no business unit gives the positions

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill teaches invitation placement

`POST /organization/invite-member` with `positions` and no `businessUnitId` answered 200 and repeated the positions, and after the person accepted they held none of them. The positions are now assigned on acceptance, without a unit, as an assignment made in Setup without a business unit is stored. Their permissions apply at once, also to a person in no unit yet; only record access that follows business units is counted from the units the person belongs to.

**BREAKING** Such an invitation is now checked when it is issued, by the rule for making that assignment by hand. An administrator of the platform or the organization may send it, the latter only with positions inside the organization boundary. A delegated administrator assigns inside a subtree only, so theirs is refused with `403 INVITE_PLACEMENT_OUTSIDE_ISSUER_SCOPE`; a deployment without `@objectstack/plugin-security` answers `403 INVITE_PLACEMENT_UNSUPPORTED`. Before, each was accepted and its positions were dropped.

It is checked again on acceptance, on the authority the issuer holds then. That is the first check for an invitation sent before this version: when its issuer may make the assignment, the person now gets the positions; otherwise they join the organization without them, and one `error` log line names the invitation, the person, the positions and the reason.

Fix: name a business unit you administer, or leave `positions` out of the invitation.

Creating a position under a name that such a pending invitation carries is now refused with `409 RESOURCE_CONFLICT`, as for an invitation that names a unit.

For code that calls the packages directly: `businessUnitId` of the intent that `readPlacementIntent` and `readInvitationPlacementIntent` answer, and that the `invitation-placement` service takes, is `string | null`. In `@objectstack/spec` only the comments on the two error codes change. In `@objectstack/platform-objects` the description AI assistants read for the invite actions no longer says that positions need a unit; it advises naming one.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key or accepted metadata value changes, the TypeScript surface that changes is the invitation-placement seam between two platform packages, and no stored row is rewritten; what narrows is who may send an invitation with positions and no unit -->
