---
"@objectstack/spec": patch
---

Messages and examples of a query name the platform's user object `sys_user`, not `user`.

Clause-②: no
Metadata-protocol: none

The refusal of a retired `joins` key and of a `{ field, fields, alias }` entry in `fields`, the two protocol 17 upgrade entries for them, and the examples on `QueryAST`, `EngineQueryOptions` and the hook API showed `expand: { owner_id: { object: 'user', … } }` or `api.object('user')`. No object has that name: an `expand` entry that says it is read as if it named none, and a hook that says it finds no object. They now say `sys_user`. The description of `having` says that it is applied before the groups are ordered and cut. Nothing is accepted or refused differently.
