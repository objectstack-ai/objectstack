---
'@objectstack/skills': patch
---

docs(skills): the data, UI and automation skills teach where a child's table sits as the parent's layout, and three behaviours that ship alongside it

Clause-②: no
Metadata-protocol: none

The skills still told an AI author to place a child's table from the child's relationship field (`relatedList: 'primary'`) and to title it there (`inlineTitle`, `relatedListTitle`, `inlineColumns`). Those keys are on their way out, and the skills now teach the parent's side, which already works: a field group of the parent names the child (`fieldGroups[].relatedList`), the group's `label` heads the grid, and a `relatedLists` entry's `label` names the tab. Nothing an author can write changes, and metadata written the old way keeps working until the keys retire.

- **`objectstack-data` `rules/relationships.md`.** § Inline Editing opens with the rule "where a child's table sits is the parent's layout, never a key on the child's field" and one example. It names three shipped behaviours: a field tab may name the placing group, which draws the table in that tab so the record page keeps its details | tabs layout; `initialRows` on a placing group opens the New form on that many blank lines (a grid only: a child entered through a per-row form starts empty), and untouched ones are not saved; a grid's total is drawn only where the placing group's `amountField` declares it, never derived from the child's columns. § Detail-page related lists teaches `relatedLists[].label` and the bare `'*'` entry.
- **`objectstack-ui` `rules/list-views.md`, § Master-Detail Forms.** Names `initialRows`, and says the totals line and the Subtotal, Tax, Total stack are drawn only where declared (the placing group's `amountField`, or the page block entry's).
- **`objectstack-ui` `rules/record-page.md`.** A field tab may name a group that places a child; the lifted refusal is gone from the refused list.
- **`objectstack-automation` `references/state-machines-and-approvals.md`.** The approval-lock line no longer names `relatedList: 'primary'`.

Three eval cases are added (two in `objectstack-data`, one in `objectstack-ui`). `relatedListColumns` stays in the data skill until its replacement ships, and the i18n skill's `inlineTitle` / `relatedListTitle` keys are not yet removed.
