---
'@objectstack/plugin-auth': patch
---

feat(plugin-auth): the bulk user import saves the fields a code package adds to Users, and names the columns it did not take

Clause-②: yes (widening)
Metadata-protocol: none

`POST /api/v1/auth/admin/import-users` now saves a column that names a field an installed code package adds to `sys_user` through `objectExtensions`, on new and on existing users. Before, the value was dropped without a word.

The value is saved after the user lands, under the importing administrator's own access, so the standard permissions decide as they do when that user is edited: field permissions, `readonly`, `unique` and the object's validation. A refused field never costs the row its user. The answer gains, additively:

- `rows[].addedFields`: one entry per added field the row gave a value for, `{ field, outcome: 'saved' | 'refused', code? }`, where `code` is the refusal's own error code. `rows[].error` carries the sentence when it is free.
- `summary.addedFields`: `{ saved, refused }`. Zeros on a dry run, which saves nothing.
- `summary.ignoredColumns`: `[{ column, rows }]`, every column that held a value on a landed row and that the import did not take, on a dry run too. It names an unknown column, a platform column the import never writes (`banned`, for example), `image` and `locale` on a new user, and the `email` of a user matched by phone.

What the import writes to the platform's own columns does not change. A field added through the interface and a field of a disabled package are not saved, and are named in `ignoredColumns`. A host that mounts the import without `createGrant` creates the users as before and reports each added field `refused` with `NOT_IMPLEMENTED`.
