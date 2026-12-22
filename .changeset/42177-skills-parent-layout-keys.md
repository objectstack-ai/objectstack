---
'@objectstack/skills': patch
---

docs(skills): a placed child table's columns, form factor, totals column and titles are taught on the parent, where 19.1 reads them

Clause-②: no
Metadata-protocol: none
Skills-docs: this change is the skills text itself

Protocol 19.1 retires five layout keys of a child's `lookup` / `master_detail` field: `inlineEdit`, `inlineColumns`, `inlineAmountField`, `inlineTitle` and `relatedListTitle`. The published skills taught them. They now teach where each lives on the parent:

- **`objectstack-data`** (`rules/relationships.md`). The parent's field group that places the child (`fieldGroups[].relatedList`) carries `inlineEdit` (`'grid'`, the default, or `'form'`), `formColumns` (the entry columns), `tableColumns` (the read columns) and `amountField` (the child column the form totals). The section no longer describes a form factor picked from the child's shape: an omitted `inlineEdit` is the grid. It names the retired keys once, as refused, with the command that moves them: `os migrate meta --from 19.0` for sources, `os migrate meta --stored --apply` for stored rows.
- **`objectstack-data`** (`rules/validation.md`). The option-label rule's list of judged predicates names the placing group's `formColumns` in place of the relationship's `inlineColumns`.
- **`objectstack-i18n`**. The key map drops `fields.FIELD.inlineTitle` and `fields.FIELD.relatedListTitle`. A placed table's heading translates at the parent's `_sections.GROUP.label`, a related list's title at the parent's `_relatedLists.LIST.label`; a `relatedLists` entry with no `label` shows the child's plural label.
- **`objectstack-ui`** (`SKILL.md`, `rules/list-views.md`). The line-items trap and the master-detail forms section point at the group's keys.

The eval cases that expected a retired key (the grid's total, the grid's translated heading, a related list's fallback title) now expect the parent's key. No file grows: each edited skill file measures what it measured before.
