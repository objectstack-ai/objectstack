---
'@objectstack/plugin-security': patch
---

fix(plugin-security)!: a delegated administrator's position assignment is held to its target user as well as its unit

Clause-②: no (narrowing) — a delegated administrator's position assignment is judged on the user it is given to, and an edit that moves it on both users, as a direct grant already is, so an assignment to a user outside the delegate's subtree is refused. Nothing is widened: no export, error code or status is added.
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and no export of the package entry changes: a position assignment keeps its shape and meaning, and stored assignments keep granting as they did. There is nothing for a migration to rewrite and no tombstone. -->

**BREAKING** accept-set narrowing in the delegated-administration gate (`@objectstack/plugin-security`), only for a delegated administrator writing a position assignment.

A delegated administrator (a holder of an `adminScope`) assigns positions inside its business-unit subtree. The gate now holds a `sys_user_position` insert, update or restore to the documented rule on both sides: the row's `business_unit_id` names a unit of the subtree, and the row's user sits inside the subtree through one of the user's own business units, as a direct `sys_user_permission_set` grant's user already must. An update that moves an assignment to another user is judged on both users. Any other target user is answered `403 DELEGATION_SCOPE_VIOLATION`, with one answer whether or not the user exists or can be read by the caller.

Unchanged: tenant-level and organization administrators, self-service delegation of duty, invitation placement, and the removal of an assignment, which is judged on its unit alone.

If a delegate should assign a position to someone new to its subtree, add the person to one of its business units first (`sys_business_unit_member`, which an organization administrator may write), or invite them with a placement. An accepted placement writes the assignments and no unit membership, so the delegate can remove those assignments, and can edit them or add others once the person is in one of its units.
