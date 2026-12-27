---
'@objectstack/skills': patch
---

docs(skills): the data skill teaches the company of a document made from another document, and one position in several units

Clause-②: no
Metadata-protocol: none

**The company a record belongs to.** `skills/objectstack-data` now says that the platform writes a new record's company into its own column `owning_company_id`, that an object whose records are made from another document lists its lookups to it in `owningCompany: { inheritFrom: ['sales_order', 'contract'] }`, in the order they are asked, and that an object extension adds a lookup of its own with `{ field, before }` or `{ field, after }`. An AI author who left the key out built an invoice that belongs to the company of the person who types it, not to the company of its order. The skill also says what is refused: a field named `owning_company_id`, and a `master_detail` in the list. The company is recorded on the record; no permission reads it.

**One position in several units.** The record-depth rule of the same skill said that one person holds a position once, and advised a second position for the other unit. It now says once per unit, and names the same position in the other unit as one of the three ways to give a position's depth where it is needed.

No file of the skill grew. Each addition is paid in its own file by text that another place of the skill states: `references/examples-objects.md` no longer repeats the hook example and the description of a hook `body` (they are in `references/data-hooks.md`, where the skill's entry sends a reader for hooks) nor the sample of how a search expands; `rules/relationships.md` states the roll-up backfill once, shortens the lead-in of its permission set example, drops the example column of the delete table and keeps "no `many_to_many` field type exists" under the junction pattern, without a heading of its own.
