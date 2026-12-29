---
'@objectstack/lint': minor
'@objectstack/spec': patch
---

fix(lint)!: a page is refused when a tree list's tab filter, or the link field of a master-detail form that edits a record, names a field the object lacks (`page-field-unknown`)

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none (no published skill states the grade of these two settings)

<!-- adr-0087: registered page-tree-tab-and-edit-form-link-unknown-refused -->

**BREAKING** accept-set narrowing at the page save (Studio, REST `PUT /api/v1/meta/page/NAME`, MCP) and in `os validate` / `os build` / `os lint`.

- **Before.** Both settings gave a warning, the page saved, and the people who opened it met an error.
- **Refused now** (`page-field-unknown`, error; the save answers `422 INVALID_METADATA`), because the server refuses the block's read:
  - `userFilters.tabs[].filter` of a `list-view` with `type: 'tree'`. The list shows an error in place of its records, on opening when the tab is the default one.
  - `details[].relationshipField` of an `object-master-detail-form` with `mode: 'edit'` and a `recordId`. The form shows "Failed to load line items" in place of its lines.
- **Still a warning.** `details[].relationshipField` of a form that creates (no `mode: 'edit'`, or no `recordId`): it reads no lines, and only a save with lines in it fails.
- **Not changed.** A stored page keeps loading; only its next save is judged. A field the object has is accepted in both.

**What an author does.** FROM `relationshipField: 'invoce'` TO `relationshipField: 'invoice'`, and FROM `filter: [{ field: 'statsu', … }]` TO `filter: [{ field: 'status', … }]`: name a field the object declares (the message names the nearest one), or add the field to the object. A `relationshipField` can also be left out: the form finds the child's reference to the parent by itself.
