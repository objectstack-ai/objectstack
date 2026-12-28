---
'@objectstack/plugin-auth': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(plugin-auth): the bulk user import no longer reports a position assignment that has ended as held

Clause-②: yes (widening)
Metadata-protocol: none

`POST /api/v1/auth/admin/import-users` read which positions a person has without their dates. So an assignment that had ended answered `already_assigned`, nothing was written, and the person stayed without the position. The dates are now read as every permission check reads them, and `rows[].positions[].cause` says what the import found:

- **`position_assignment_ended`**, on a `refused` position with no `code`: the person had the position before, and that assignment has ended. It is counted under `summary.positions.refused`, `businessUnit` names the unit it was in, and the import does not renew it. Change its Valid Until date to give the position again.
- **`position_assignment_not_started`**, on an `already_assigned` position: the assignment starts at a later date. Nothing is added.
- **`later_step_failed`**, on an `assigned` position: the assignment is stored and the person holds it, but a step that ran after the write (a record hook) failed. `code` is that failure's own. Before, the position was reported `refused`.

An assignment that ended with no business unit no longer keeps the person from the position in the unit the row names: it is added there. `outcome` has no new value. A position in force still answers `already_assigned`.

When the read of what a user holds fails, that row's positions are `refused` with the failure's code and nothing is written for them. The request goes on, so the other rows and the temporary passwords are still in the answer.

The import wizard says each of the three in every language the Console ships.
