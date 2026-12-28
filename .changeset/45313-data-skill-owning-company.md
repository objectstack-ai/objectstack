---
'@objectstack/skills': patch
---

docs(skills): the data skill teaches the company of a document made from another document, and one position in several units

Clause-②: no
Metadata-protocol: none

**The company a record belongs to.** `skills/objectstack-data` now says that the platform writes a new record's company into its own column `owning_company_id`, that an object whose records are made from another document lists its lookups to it in `owningCompany: { inheritFrom: ['sales_order', 'contract'] }`, in the order they are asked, and that an object extension adds a lookup of its own with `{ field, before }` or `{ field, after }`. With the key left out, an invoice that a person types takes the company of its master, where it is the detail of exactly one and that record has a company, and otherwise the company of its owner, most often the person who types it. Its order is not asked. The skill also says what is refused: a field named `owning_company_id`, and a `master_detail` in the list. The company is recorded on the record; no permission reads it.

**One position in several units.** The record-depth rule of the same skill said that one person holds a position once, and advised a second position for the other unit. It now says once per unit, and names the same position in the other unit as one of the three ways to give a position's depth where it is needed.

No file of the skill grew. Each addition is paid in its own file by a cut.

Most of what was cut is stated in another place of the skill. `references/examples-objects.md` no longer repeats the hook example and the description of a hook `body`: they are in `references/data-hooks.md`, where the skill's entry sends a reader for hooks. `rules/relationships.md` states the roll-up backfill once, writes the two delete behaviors in the sentence above them in place of a table, and keeps "no `many_to_many` field type exists" under the junction pattern, without a heading of its own. The lead-in of its permission set example is shorter and still says that in TypeScript the example is the argument of `definePermissionSet(...)`.

Three things were cut and are stated nowhere else in the skill:

- the sample of what a search request expands to (`?search=apollo` expands to `name $contains 'apollo' OR project_name $contains 'apollo'`, one scan of one table on every driver). The rule beside it stays: a search reads the queried object's own columns.
- the example beside each delete behavior: Invoice → Line Items for `cascade`, Department → Employees for `restrict`. What each behavior does stays.
- the advice to declare a summary together with its object where that is possible. What stays is what happens otherwise: a summary declared after its parent rows exist reads empty on them until a child write moves it, and a migration fills it in.
