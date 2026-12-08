---
'@objectstack/plugin-security': patch
'@objectstack/platform-objects': patch
---

fix(plugin-security, platform-objects)!: a business unit that still anchors a position assignment or a pending invitation is not deleted

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) One shipped object field, `sys_user_position.business_unit_id`, gains `deleteBehavior: 'restrict'`, a key every lookup was always free to set, and plugin-security registers one `beforeDelete` hook on `sys_business_unit`; the help text of that field and of `sys_invitation.business_unit_id` says what blocks the delete. No spec key, authorable spelling, export, type or stored shape is added, removed or renamed, and no stored row or column is read or rewritten, so `objectstack migrate meta` has nothing to rewrite. What narrows is the accept set of one delete: a business unit that still anchors a position assignment or a pending, unexpired invitation is refused where it was accepted. The other categories are closed on facts: both packages publish (not unpublished); no ADR-0087 id covers either field (not already-registered or registered); and the change is metadata on shipped objects plus a runtime hook, not an interface, a type, a member or an export (not runtime-interface-only, type-surface-only, runtime-export-retired or runtime-member-retyped). -->

**BREAKING** (the delete of a business unit that anchors position assignments or pending invitations is refused). It ships as `patch`: this is not a metadata-protocol change (`Metadata-protocol: none`).

Who sees it: an administrator deleting a business unit (`sys_business_unit`) in Setup or through `DELETE /api/v1/data/sys_business_unit/:id`.

- **FROM:** the delete answered `200` and silently cleared the unit from every position assignment anchored on it (`sys_user_position.business_unit_id`) and every invitation placing its invitee in it (`sys_invitation.business_unit_id`). The assignments became unanchored, which only a tenant administrator may then change, so the unit's delegated administrator could no longer revoke them; a pending invitation lost its placement, and its invitee joined with none of the positions the issuer chose.
- **TO:** while the unit anchors any position assignment, the delete answers `409 DELETE_RESTRICTED` from the engine, naming the blocking object (`dependentObject: 'sys_user_position'`) and, where the caller may read those rows, how many (`dependentCount`), as a unit with child units already is. While it anchors a pending invitation that has not expired, the new plugin-security `beforeDelete` hook refuses in the same shape (`dependentObject: 'sys_invitation'`, `dependentCount` under the same disclosure rule). The unit, its assignments and its invitations are left exactly as they were. Both fields' help text says what blocks the delete.
- **Unchanged:** a unit with no assignments and no pending, unexpired invitations deletes as before. Accepted, declined, canceled and expired invitations do not block the delete, and the delete clears their unit (`set_null`) as before. `organization_id` on all three objects keeps `set_null`.
- **Fix:** before deleting a business unit, reassign its position assignments to another unit or end them, and cancel its pending invitations (or move them to another unit, or let them expire), then delete.
