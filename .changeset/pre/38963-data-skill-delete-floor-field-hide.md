---
'@objectstack/skills': patch
---

docs(skills): the objectstack-data security rule says where Modify All lifts the delete floor, and that hiding a field keeps the object read

Clause-②: no
Metadata-protocol: none

`skills/objectstack-data/rules/security.md`, two bullets. No platform behaviour changes.

- **Deletes.** `allowDelete` removes only rows the caller created. `writeScope: 'org'` or `modifyAllRecords: true` widens that only on a `private` or `public_read` object with `ownership: 'user'`. On a `public_read_write` object neither does: a role holding Modify All is still refused 403 on rows others created, and an authored `delete` row policy in its set is what admits them (it does on any object). Each `cascade` child is authorized as the caller too: it needs `allowDelete` on the child and passes the child's own row rule (a `public_read_write` child needs its own `delete` policy; a `controlled_by_parent` child needs edit access to the master row). The bullet carries one example for each shape, and the gloss on `viewAllRecords` / `modifyAllRecords` no longer reads "super-user": it names this exception.
- **Hiding one field.** A role that must not read one field keeps `allowRead` on the object and takes a `fields` row (`'department.budget': { readable: false }`). Leaving the object out of the set hides every record of it from the role.
