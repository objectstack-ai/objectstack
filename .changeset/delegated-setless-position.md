---
'@objectstack/plugin-security': patch
---

fix(plugin-security)!: a delegated administrator no longer staffs a position that carries no permission set

Clause-②: no (narrowing) — a delegated administrator neither assigns, edits nor removes an assignment of a position that carries no permission set, and an edit that changes an assignment's position is judged on both positions. Nothing is widened: no export, error code or status is added.
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and no export of the package entry changes: a position with no permission set stays valid, and its stored assignments keep working as they did. There is nothing for a migration to rewrite and no tombstone. -->

**BREAKING** accept-set narrowing in the delegated-administration gate (`@objectstack/plugin-security`), only for a delegated administrator writing a position assignment.

A delegated administrator's scope lists the permission sets it may hand out. A position that carries no permission set, such as one that only routes approvals, is covered by no such list, so the gate now refuses a delegated administrator's `sys_user_position` insert, update, restore or removal for it with `403 DELEGATION_SCOPE_VIOLATION`. An invitation placement on such a position is refused the same way when it is issued. `GET /api/v1/security/my-delegable-scope` leaves these positions out of `assignablePositions` for a delegated administrator.

An update that changes the position of a stored assignment is now judged on the stored position as well as the new one, as removing that assignment already is.

Unchanged: tenant-level and organization administrators, self-service delegation of duty, and every position that carries at least one permission set on the scope's allowlist.

Have a tenant-level or organization administrator assign these positions and remove their holders. If a delegated administrator should staff one, give the position a permission set and add that set to the scope's `assignablePermissionSets`.
