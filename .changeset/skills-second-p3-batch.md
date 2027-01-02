---
'@objectstack/skills': patch
---

docs(skills): phone search, new unique rules, `handlerReads`, append-only inserts, `increment` and `sys_user`

Clause-②: no
Metadata-protocol: none
Skills-docs: updated here

Text only. The behaviour is on the platform already.

- `objectstack-query`: `search` matches a `phone` field by its digits on a SQL driver. The refusal of `$like` in `having` is no longer quoted in words it does not use.
- `objectstack-data`: a new unique rule over records that repeat the key is refused, and `force` does not lift it. PostgreSQL, MySQL, SQLite and Turso take `increment`.
- `objectstack-ui`: how to settle the build warning on a handler that names a hidden field.
- `objectstack-automation`: a flow or job adds rows only to an append-only object its own app owns.
- Examples name the user object `sys_user`, not `user`.
