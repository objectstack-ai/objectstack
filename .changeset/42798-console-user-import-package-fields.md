---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(app-shell): the user import screen offers the fields a code package adds to Users, and says what was not saved

Clause-②: yes (widening)
Metadata-protocol: none

The mapping step of the Users import now offers the fields an installed package adds to Users, when they are writable and the person importing may edit them. Before, only the screen's fixed list could be mapped, so such a column could not be imported.

The result step gains two lists. One names each imported user for whom an added field, a position or the manager was refused, with the reason; until now a refused position or manager on an imported user was not shown on the screen at all. The other names the columns the import did not save and how many rows held a value in them. Both read what `POST /api/v1/auth/admin/import-users` answers, and neither appears on a server that does not report them.

A field added through the interface is offered as well, because a served field does not say who added it. The import does not save it, and the result step names it.
