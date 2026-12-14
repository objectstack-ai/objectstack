---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): a sharing rule moved to another organization through the `/data` door is refused when its `user` recipient is not a member there

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) a rule moved to an organization its user is not a member of grants that user nothing there; stored rows are untouched and stay editable, so there is nothing for an upgrader to migrate -->

Who sees it: a non-system write of `sys_sharing_rule` that changes the rule's `organization_id`, possible on a deployment whose organizations form a group, or on one with no organization wall: `PATCH /api/v1/data/sys_sharing_rule`, an import, a batch or predicate update, or a user-context automation.

- **Before:** the recipient guard judged an update only when it changed the `user` recipient. An update that changed only `organization_id`, or a full-form save that moved the rule and sent the same user again, was stored without asking whether that user is a member of the organization the rule moves to. The moved rule granted that user nothing.
- **Now:** such an update is judged in the organization it moves the rule to, and a user who is not a member there is refused with `400 VALIDATION_FAILED` under `recipient_id`, the sentence an update onto that user already got. Nothing is stored. An update that keeps both the stored recipient and the stored organization is still not judged, so a rule whose user has since left can still be switched off or edited otherwise. An `organization_id` that is null or empty is not a move.

**BREAKING** for a caller that moves a `sys_sharing_rule` row to another organization outside the system context while its `user` recipient is not a member of that organization: it answered 2xx and stored a rule that granted nothing; it answers 400 `VALIDATION_FAILED` and stores nothing. With no organization wall, moving a rule whose user no longer exists is refused the same way.
The fix for a caller: point the rule at a member of the organization it moves to in the same write, or move it with a recipient that resolves there.
