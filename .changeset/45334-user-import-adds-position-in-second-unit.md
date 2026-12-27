---
'@objectstack/plugin-auth': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(plugin-auth): the bulk user import gives a person a position they already hold in a second business unit

Clause-②: no
Metadata-protocol: none

`POST /api/v1/auth/admin/import-users` now adds a row's position in the business unit the row names when the person holds that position only in other units. So a file that lists a shared manager in East, and a second import with `mode: 'upsert'` that lists the same person in South, leave two assignments. The assignments the person has are not touched, and importing the same file again adds nothing.

- **A row that names no business unit** is as before: a position the person holds in any unit is `already_assigned`. An assignment without a unit would widen their access.
- **A position the person holds with no unit** is not added in the row's unit. It is `already_assigned`, and the row says so.
- **Who may do it.** The assignment is written under the importing administrator's own access, as before. One who may not assign the position in that unit is refused on the row, and nothing is written.
- **`rows[].positions[].businessUnit`** names the row's own unit when the person holds the position there, whatever else they hold.
- **An upgraded database that still has the old key** (one assignment of a position per person in an organization) refuses the second unit. The row's position is then `held_elsewhere`, counted under `summary.positions.refused`, and `rows[].error` says that whoever runs the system has to run `os migrate apply`. The import wizard says the same in every language the Console ships.
