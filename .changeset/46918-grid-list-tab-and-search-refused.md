---
'@objectstack/lint': minor
'@objectstack/spec': patch
---

fix(lint)!: a page is refused when a grid list's tab filter or search field names a field the object lacks, where the list reads by it (`page-field-unknown`)

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none (no published skill states the grade of these two settings)

<!-- adr-0087: registered page-grid-tab-and-search-field-unknown-refused -->

**BREAKING** accept-set narrowing at the page save (Studio, REST `PUT /api/v1/meta/page/NAME`, MCP) and in `os validate` / `os build` / `os lint`. It concerns a `list-view` page block drawn as a grid (`type` is `grid` or left out).

- **Before.** These settings gave a warning, the page saved, and the people who used it met an error.
- **Refused now** (`page-field-unknown`, error; the save answers `422 INVALID_METADATA`), because the server refuses the list's read:
  - In a grid with a `grouping`: the filter of any `userFilters.tabs[]` with `userFilters.element: 'tabs'`, and `searchableFields`. The list shows an error in place of its records when the tab is opened, or at the first search.
  - In a grid without a `grouping`, with `userFilters.element: 'tabs'`: the filter of the tab the list opens on, which is the `isDefault` tab, or the first tab when `showAllRecords` is `false`. The list shows no tabs there, but it is filtered by that one and shows an error on opening.
- **Still a warning**, because nothing reads by them: every other tab of a grid without a `grouping`, and its `searchableFields`; `searchableFields` of a grid with `userActions.search: false`; the tabs of a grid whose `element` is `dropdown`, `toggle` or left out.
- **Not changed.** Every other layout. A stored page keeps loading; only its next save is judged. A field the object has is accepted everywhere.

**What an author does.** FROM `searchableFields: ['titel']` TO `searchableFields: ['title']`, and FROM `filter: [{ field: 'statsu', … }]` TO `filter: [{ field: 'status', … }]`: name a field the object declares (the message names the nearest one), or add the field to the object.
