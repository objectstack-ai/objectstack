---
'@objectstack/skills': patch
---

docs(skills): the data, query and UI skills say what four merged changes do

Clause-②: no
Metadata-protocol: none

Four places in the published skills were behind the server and the console. Nothing an author can write changes.

- **A sort by an option field** (`objectstack-query` trap 5, `objectstack-ui` list views § Sorting). A sort on a `select` or `radio` field follows the declared option order, and `desc` reverses it. A value no option lists, then an empty one, come last in both directions. `$gt` and `$lt` still compare the stored code, so such a sort is paged by `offset`.
- **Record depth** (`objectstack-data` § Access depth, in `SKILL.md` and `rules/security.md`). `readScope` and `writeScope` are read post by post: a `unit` or `unit_and_below` depth applies in the unit of the assignment, a `writeScope` counts only where the post's own sets, a direct grant or `everyone` also grant a write on the object, and `org`, View All and Modify All ignore the unit. The section names the three ways to give a depth where it is needed.
- **A dynamic default on a create form** (`objectstack-data` `SKILL.md` and `rules/field-types.md`). The skill said a create form does not show one. The console's create form shows the ones it can work out as it opens: `'current_user'` on a `user` field, and a CEL default such as `today()` or a date counted from another field. `'NOW()'`, CEL `now()` and an expression that reads what only the server knows stay empty until the save.
- **Roll-ups and seeds** (`objectstack-data` `rules/relationships.md` § Roll-up Summaries, `references/seeds.md` § Relationship references). An update of a child recomputes a `summary` only when it can move it, and any other update leaves the parent unwritten, so logic that must run on every line edit goes on the line's own object. A seed names a `lookup`, `master_detail`, `user` or `tree` reference by its natural key, and a tree parent may come after its child.

Three eval cases follow: the query skill gains a case on a paged sort by a `select` field, the data skill gains a case on the unit of a post, and the data skill's case on a `current_user` default no longer expects the create form to open empty.

Seven skill files grow, each by the measured remainder: their token ceilings move by 55, 55, 109, 123, 220, 37 and 36 tokens.
