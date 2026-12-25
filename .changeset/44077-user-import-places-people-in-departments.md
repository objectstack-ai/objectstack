---
'@objectstack/plugin-auth': patch
---

feat(plugin-auth): the bulk user import places each person in the business unit their row names

Clause-②: yes (widening)
Metadata-protocol: none

`POST /api/v1/auth/admin/import-users` now takes a `business_unit` column. Its cell holds the code or the name of an active business unit of the organization the people join, and the import adds the person to that unit after the user lands. Before, the column was dropped and named in `summary.ignoredColumns`, unless an installed package adds a `sys_user` field named `business_unit`: that field keeps the column and is saved as before, and the import then reads no department from the file.

- The code is tried first, then the name. A value that several active units carry is `ambiguous` and nothing is written; `rows[].error` lists the codes of units that share a name, when an earlier problem on the row has not taken that sentence. The match is exact.
- A row names one unit. A person who belongs to two takes two imports, the second with `mode: 'upsert'`: a file that names one person twice is refused on those rows, as before.
- The import does not say which unit is a person's primary one: the first unit they join in the organization is, as when Setup adds them. It changes no membership a person already has.
- A unit that is switched off is refused, and the row says so. An active unit with the same code or name is taken instead.
- The membership is written under the importing administrator's own access, so the standard permissions decide, and an external member is refused as in Setup.
- The row's `positions` are held in that unit (`sys_user_position.business_unit_id`). A row that names no unit writes them with no unit, as before. A row whose unit was not assigned gets no position either. A position the person already holds keeps the unit it has.
- A problem with the unit never costs the row its user.

The answer gains, additively:

- `rows[].businessUnit`: `{ businessUnit?, outcome, code?, cause? }`, where `outcome` is `assigned`, `already_assigned`, `unresolved`, `ambiguous`, `unreadable` or `refused`, and `code` is the refusal's own error code. `cause` is `business_unit_switched_off`, on a unit refused because it is switched off.
- `rows[].positions[].businessUnit`: `{ id, code?, name? }`, the unit the person now holds the position in. Absent when they hold it with no unit.
- `rows[].positions[].outcome` can also be `held_elsewhere`: the person already holds the position in another unit than the one the row names. `summary.positions` counts it under `alreadyAssigned`.
- `rows[].positions[].cause`: `business_unit_not_assigned`, on a `refused` position that was not written because the row's unit was not assigned.
- `summary.businessUnits`: `{ assigned, alreadyAssigned, unresolved, ambiguous, refused }`. An `unreadable` cell counts under `unresolved`. Zeros on a dry run, which places nobody.

In a multi-organization deployment, `already_assigned` for a position now means held in the organization the rows join. Before, holding it in another organization was reported as held, and the position was not assigned.

A host that mounts the import without `createGrant` creates the users as before and reports each named unit `refused` with `NOT_IMPLEMENTED`.
