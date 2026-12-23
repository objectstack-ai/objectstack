---
'@objectstack/lint': minor
---

fix(lint)!: a page block whose column or filter names a field its object lacks is refused by `os validate` and at the page save, and a block setting only the renderer looks up is a warning (`page-field-unknown`)

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up owed — content/docs/deployment/validating-metadata.mdx (§5, the page field references)

<!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed or renamed: every block property keeps its shape and meaning, and the build and the page publish door now give an unknown field there the verdict a page sort already gets. A refused name never showed a record (the server answered the block's read 400 INVALID_FIELD), so there is no rewrite that keeps what the author meant; the author names a real field, and the refusal names the nearest one. -->

**BREAKING** accept-set narrowing at the page save (Studio, REST `PUT /api/v1/meta/page/NAME`, MCP) and in `os validate` / `os build` / `os lint`.

- **Before.** A page with a grid column, a list filter or a metric field that its object does not have saved without a word, and the block then showed an error in place of its records.
- **Refused now** (`page-field-unknown`, error; the save answers `422 INVALID_METADATA`), because the server refuses the block's read:
  - `object-grid`: `columns`, `fields`, `filter`, `searchableFields`, `grouping`, a total in `aggregations` under a grouping, a column's `summary.field`
  - `object-metric`: `aggregate.field`, `aggregate.groupBy`, `filter`, `drillDown.columns`
  - `list-view`: `columns`, `filter`, and what its own layout reads by: `grouping` (grid), `kanban.groupByField`, `calendar.startDateField` / `endDateField`, `timesheet.dateField`, `searchableFields` and the tab filters
  - `filter` on `object-kanban`, `object-calendar`, `object-gantt`, `object-map`, `object-tree` and `object-timeline`; `element:number` `field`
  - `record:related_list` `columns`, `filter`, `relationshipField`, the picker's `filter` and `parentDataSource.filter`; `record:line_items` `filter`, `relationshipField`; `record:reference_rail` `relationshipField`
  - a node's `dataSource.filter`, a list page's `interfaceConfig` `columns`, `filterBy` and tab filters, and an app page's `record.filter`
- **A warning now**, because the block still draws: board lanes and card fields, calendar, gantt, map, tree and timeline bindings, form fields and prefill values, line columns, highlights and the like. A page save returns these as advisories, in the reader's language. The warnings `os validate` already gave for `record:highlights`, `record:details` and `record:path` come back at the save too.
- **Not judged.** A relationship path (`account.name`), a system column such as `created_at`, rows written into the page or read from an API, a control a form defines inline, and an object the stack or the package does not carry.
- **Not changed.** A stored page keeps loading; only its next save is judged. A `kind: 'react'` page's blocks keep the grades they had.

**What an author does.** FROM `columns: ['title', 'statsu']` TO `columns: ['title', 'status']`: name a field the object declares (the message names the nearest one), or add the field to the object.
