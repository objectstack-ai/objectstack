---
'@object-ui/app-shell': patch
'@objectstack/runtime': patch
---

feat(setup): the access overview sets who sees each object's records by default

Clause-②: no
Metadata-protocol: none

Setup → Access Overview now reads the "who sees records by default" column from the object default visibility door (`GET /security/object-default-visibility`) for an administrator who holds metadata management, and each row whose object takes an adjustment offers **Change**. The dialog lists the three values (only the owner; everyone can see, the owner edits; everyone can see and edit), marks the current one and the app's, and says what the change does. A widening says so, says that external members and guests are not affected, and saves only after an explicit confirmation, sent as `confirmWidening`; when the door asks for that confirmation itself, the dialog shows its confirm step instead of the server's sentence. The page writes the one key through `PUT /security/object-default-visibility/:object` and nothing else.

An adjusted object is marked **Adjusted** with the app's value beside it and **Restore app default**, applied in place without a reload. The door restores without a confirmation, so a restore that widens says on the link that members will see more records. An object that takes no adjustment says why instead of offering a change: a detail follows its master (the link moves to the master's row), an object with no owner field is controlled with permission sets, a platform object cannot be changed. A caller without metadata management sees the values and no picker. Under the `isolated` or `group` tenancy posture the door refuses the read to an organization's administrator, and the page says in one sentence that only the platform operator can change it.

The default-visibility door is now reachable over HTTP: `@objectstack/runtime` mounts `GET /api/v1/security/object-default-visibility`, `GET …/:object` and `PUT …/:object`, which answered `404 ENDPOINT_NOT_FOUND` before.

The dialog has no change-note field yet. No prop or metadata changed. Nothing to migrate.
