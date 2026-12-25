# List, Kanban & Gantt Views

- [Configuring a List View](#configuring-a-list-view) · [The `defineView` container](#the-defineview-container-viewts-file-shape) · [Data Source](#data-source-data)
- [Columns](#columns) · [Column Features](#column-features) · [Filtering](#filtering) · [Sorting](#sorting) · [Grouping](#grouping)
- [End-User Quick Filters](#end-user-quick-filters-userfilters-adr-0047) · [Toolbar Search](#toolbar-search-searchablefields-adr-0061)
- [Configuring Kanban Views](#configuring-kanban-views)
- [Configuring Gantt Views](#configuring-gantt-views)
- [Forms](#forms) · [Master-Detail Forms](#master-detail-forms-parent--child-line-items)

## Configuring a List View

### The `defineView` container (`*.view.ts` file shape)

Views ship **inside a `defineView` container** — one per object, aggregating
the default `list` and named `listViews`. The loader
expands it into `<object>.<key>` view items.

<!-- os:check -->
```typescript
import { defineView } from '@objectstack/spec';

const data = { provider: 'object' as const, object: 'support_case' };

export const CaseViews = defineView({
  list: { label: 'All Cases', type: 'grid', data, columns: ['subject', 'status'] },
  listViews: {
    open: { label: 'Open', type: 'grid', data, columns: ['subject', 'status'],
      filter: [{ field: 'status', operator: 'equals', value: 'open' }] },
  },
});
```

> **Never export a bare flat view object** (`{ name, label, type, columns }`
> at top level): nothing registers.

### Data Source (`data`)

```typescript
data: { provider: 'object', object: 'support_case' }
data: { provider: 'value', items: [...] }
```

> A view never calls an API: an API read is a page element's `dataSource` binding.

### Columns

```typescript
columns: ['subject', 'status', 'priority', 'owner_id', 'due_date']
columns: [
  { field: 'subject', link: true, width: 300 },
  { field: 'status', width: 120, align: 'center' },
  { field: 'due_date', sortable: true, summary: 'min' },
  { field: 'account.industry' },
]
```

Only a grid draws a dotted column; a board or a gallery card shows nothing for it. It is read-only:
one field of the record a single-valued `lookup` or `master_detail` points at, one hop, never a
user's field or another reference. It takes no `sortable`, `summary` or `link`; `sort` and
`rowColor` take no dotted name. Its package sets `manifest.engines.protocol` to `'^19.1.0'`; install
compares majors only, so a 19.0 platform installs it and the list fails: upgrade the platform first.

### Column Features

| Property | Purpose |
|:--|:--|
| `field` | Field name (snake_case) — **required** |
| `label` | Display label override |
| `width` | Pixel width |
| `align` | `left` / `center` / `right` |
| `hidden` | Hide by default (user can show) |
| `pinned` | Freeze column: `left` / `right` |
| `sortable` | Allow sorting |
| `resizable` | Allow resizing |
| `link` | The primary navigation link |
| `summary` | Footer aggregation: `count`, `sum`, `avg`, `min`, `max`, etc. |

6–8 visible columns is plenty (`hidden` the rest); the name/subject column
carries `link: true`.

A `select` badge is coloured only when its option declares `color` (`{ value: 'won', label: 'Won',
color: 'green' }`): `gray`, `red`, `orange`, `yellow`, `green`, `blue`, `indigo`, `purple`, `pink`
or a `#` hex. Any other option renders neutral.

**Inline editing is on by default**, under the permission gate: a user who may
`update` the object edits a cell in place. A list read-only by nature (a log, an audit trail, a history, a report
roll-up) declares
`userActions: { editInline: false }`.

### Filtering

`filter` is a list whose elements must **all** match. An element is a rule
`{ field, operator, value }` or an any-of group `{ or: [rule, ...] }` that
matches when **any** of its rules does:

```typescript
filter: [
  { or: [
    { field: 'status', operator: 'equals', value: 'open' },
    { field: 'priority', operator: 'equals', value: 'urgent' },
  ] },
  { field: 'owner_id', operator: 'equals', value: '{current_user_id}' },  // the record owner (objectstack-data § Relationship Patterns)
]
```

Operators (no others): `equals`, `not_equals`, `contains`,
`not_contains`, `icontains`, `starts_with`, `ends_with`, `greater_than`, `less_than`,
`greater_than_or_equal`, `less_than_or_equal`, `in`, `not_in` (list values),
`is_empty`, `is_not_empty`, `is_null`, `is_not_null`, `before`, `after`, `between` (`[min, max]`).

A rule compares two stored fields:
`{ field: 'left_to_deliver', operator: 'greater_than', value: { $field: 'on_order' } }`, with
`equals`, `not_equals`, the four orderings, `before` or `after`. Both are the list's
object's and of one kind (a date and a datetime are two); a formula, a list or a file as
`$field` is refused (`filter-field-comparison-refused`), a related record's by the schema. Nothing is
converted: compare home amounts or base quantities. An ordering never matches where
either field is empty.

A group holds flat rules only and never `or: []`; `$or`,
`any` / `anyOf`, `logic` / `conditions` on a rule are refused naming this shape.
The Console builder saves its OR toggle as one group and edits a filter that is
exactly one group; a group beside other elements applies, but the builder shows
it read-only.

### End-User Quick Filters (`userFilters`, ADR-0047)

`filter` is the always-on base criteria; `userFilters` is the filter bar the
user combines at runtime:

```typescript
userFilters: {
  element: 'dropdown',  // 'dropdown' | 'tabs' ('toggle' is deprecated)
  fields: [
    { field: 'status' },  // options/labels inferred from field def
    { field: 'priority', showCount: true },
  ],
},

appearance: { allowedVisualizations: ['grid', 'kanban', 'gallery'] },  // one entry = locked, no switcher
```

- Every `field` MUST exist on the source object — reference diagnostics
  (`_diagnostics`) flag unknown fields; treat `valid: false` as a failed write.
- **A list view has no `tabs` key** — it was removed (a parse error). Each named preset is a `listViews`
  entry, rendered as a tab in the object's saved-view switcher.
- **On an object list view (`*.view.ts` `list` / `listViews`), only
  `element: 'dropdown'` (value chips) is allowed — `tabs` is page-only**, a
  parse error.
- **Omit `userFilters` when unsure: a clean toolbar.**
- `userFilters: { element: 'dropdown' }` (no `fields`) is shorthand:
  the renderer fills the field list from the object's select/boolean fields.

### Toolbar Search (`searchableFields`, ADR-0061)

The toolbar's search box scans a set the **object** owns. A list view's
`searchableFields` **narrows** that set for this one list.

<!-- os:check -->
```typescript
import type { ListView } from '@objectstack/spec/ui';

const triage: ListView = {
  type: 'grid',
  data: { provider: 'object', object: 'support_case' },
  columns: ['case_number', 'subject', 'status'],
  searchableFields: ['case_number', 'subject'],
};
```

The allowed set is the object's `searchableFields`, verbatim, or its auto-default
without one: **objectstack-data → Search Fields**. Query side: **objectstack-query → Full-Text Search**.

#### ⛔ One bad entry 400s EVERY search on that list

| What you write on the view | `os validate` | Toolbar search at runtime |
|:--|:--|:--|
| a subset of the allowed set | clean | scans exactly those columns |
| key omitted | clean | scans the object's full allowed set |
| `searchableFields: []` | clean | **identical to omitting it**: it scans MORE than `["subject"]` would |
| a renamed / mistyped column, or a dotted path (`account_id.name`) | `searchable-field-unknown` | `400 INVALID_FIELD` |
| a real column outside the allowed set, or a virtual `formula` column | `searchable-field-unsearchable` | `400 INVALID_FIELD` |

To remove the search box: `userActions: { search: false }` on the list.

### Sorting

```typescript
sort: [{ field: 'priority', order: 'desc' }, { field: 'created_at', order: 'asc' }]  // `order` is required
```

A single-value `select` / `radio` field sorts in its declared option order, so
declare stages in pipeline order; `desc` reverses it. Values no option lists,
then empty ones, come last either way. A multi-value field sorts by what it
stores.

### Grouping

`grouping.fields[]` nests levels, outermost first. A `select` level keeps its
option order; others sort by label.
`orderBy` orders a level's groups by a number, date or boolean field of the
same object instead — text or a select is refused
(`list-view-group-order-unorderable`). On a grid (the default `type`) a
level's `field` is a stored single-valued field of the object: a
multi-valued (`multiselect`, `checkboxes`, `tags`, `multiple: true`),
JSON-stored (`json`, `address`, …) or `formula` field is refused at validate and
publish (`list-view-group-field-ungroupable`; show it as a column).
A dotted path (`account.name`) is refused there, at a gallery's levels and at
a kanban's first level, its swimlane (`list-view-field-dotted`): group by the
lookup `account` itself, a group per related record under its title.
A level's `label` is its heading in this view (default: the field's label),
`nullLabel` the empty group's (default: the console's empty word): I18nLabels
(string or inline locale map), display only (same groups and counts), drawn
by the grid view:

```typescript
grouping: { fields: [
  { field: 'stage' },
  { field: 'period_label', orderBy: 'period_start', order: 'desc' },
  { field: 'account', label: 'Customer', nullLabel: 'No customer' },
] },
```

## Configuring Kanban Views

Board settings nest under `kanban:` — there is **no
top-level `groupBy`**; the top-level `columns` stays required.

<!-- os:check -->
```typescript
import type { ListView } from '@objectstack/spec/ui';

const board: ListView = {
  type: 'kanban',
  data: { provider: 'object', object: 'project_task' },
  columns: ['title', 'owner_id', 'priority'],
  kanban: {
    groupByField: 'status',
    lanes: ['todo', 'in_progress', 'review'],
    summary: { type: 'sum', field: 'estimate_hours' },  // each lane's foot statistic
    showFieldLabels: false,  // default true: cards name each field
    hideEmptyFields: false,  // default true: cards drop an empty field
    columns: ['title', 'owner_id', 'priority'],  // fields shown on each card
    cardFooter: { comments: true, attachments: true },
  },
  sort: [{ field: 'priority', order: 'desc' }],
};
```

> Group by a single-valued `select`, boolean or lookup: a text, number or date
> field or a multi-valued one warns `list-view-kanban-group-field-uncategorical`.

> `lanes` chooses the lanes and their order, not the records: a record whose
> value is unlisted lands in `Uncategorized`, so filter the view to keep records
> off the board. Omit it to draw every option in its own order; a value that is
> not one of the field's inline options, or listed twice, fails `os validate`.

> `summary.type`: `none`, `count`, or `sum` / `avg` / `min` / `max` of a `field`, computed by the
> query over every record of the lane, lanes over a lookup field included. Omit
> `summary` to keep the older `summarizeField`'s sum, or no statistic without it.
> `cardFooter` takes those two members only: `comments` counts the record's open
> top-level threads, `attachments` its files (shown only with `enable.files` on the object).

### Adding a board, calendar, gallery or gantt beside the list

"Add a kanban (calendar / gallery / gantt) view" means a NEW `listViews` entry
— its key encodes the kind or purpose (`status_kanban`, `timeline_gantt`: the
key a nav item's `viewName` names). Never satisfy an add by retyping `list`
(or an existing named view) to `type: 'kanban'`: nothing refuses it and the
original is gone. Change a view's kind in place only when the request says to
convert or replace THAT view.

**A board over a field added in the same change opens empty.** Adding a field
writes nothing into existing rows, so when `kanban.groupByField` is a `select`
created in this change every existing record lands in the trailing
`Uncategorized` lane: one empty lane per option, under a non-zero record
count. That is the renderer's fallback, not lost data, and the
hand-over says so, not "the board is ready": (a) old rows
are all in the last `Uncategorized` lane, scroll right; (b) dragging a card
out of it onto a real lane writes the field, or edit them from the list; (c) a
runtime-token (`current_user`) or CEL `defaultValue` is applied on INSERT, but
on a SQL datasource a LITERAL `defaultValue` becomes the added column's
DEFAULT, so the existing rows read it and land in its lane. The same is
owed when an existing list is converted into a board over a just-added field.

## Configuring Gantt Views

Timeline settings nest under `gantt:`;
`startDateField` / `endDateField` / `titleField` are required in it.

<!-- os:check -->
```typescript
import type { ListView } from '@objectstack/spec/ui';

const timeline: ListView = {
  type: 'gantt',
  data: { provider: 'object', object: 'project_task' },
  columns: ['name', 'owner_id', 'status'],  // left-pane tree columns
  gantt: {
    startDateField: 'start_date',
    endDateField: 'end_date',
    titleField: 'name',  // bar label
    progressField: 'progress',  // 0–100 fill
    dependenciesField: 'depends_on',  // FS dependency arrows
    parentField: 'parent',  // builds the summary-bar tree
  },
};
```

Rows with children (or `type: 'summary'`) are **summary bars**: dragged as a
group, **no resize handles**. Leaf tasks resize unless `locked: true`.

## Forms

**An object's New and Edit forms are not `form` items.** The dialogs, the
full-page form (`editMode: 'page'`) and an action's create or edit are
built from the object's fields, sectioned by `fieldGroups` in array order,
following each field's rules (`visibleWhen`, `readonlyWhen`,
`requiredWhen`: objectstack-data → Conditional Field Rules). Authored there:

- `collapse: 'collapsed'` on a `fieldGroups` entry folds a rarely filled section.
- A "stepped" form is these sections in order (a `form` item: `type: 'wizard'`),
  before any `kind: 'react'` wizard page.
- `showOnCreate: false` leaves a field off every create surface; edit,
  the record page and lists keep it. Beside `required: true` it is refused,
  whatever its `defaultValue`: keep it on create, or make it `requiredWhen`.
- Dialog size and columns are derived, never authored:
  [Record Presentation](./navigation.md#record-presentation--surface-width--columns-are-auto-derived).

**A form is a `form` item in the stack's `forms:`** (`defineForm`,
`*.form.ts`). Something opens it: a
`sharing.publicLink`, or an action of `type: 'form'` whose
`target` is its name. With neither, `os validate` warns `form-consumer-less`.

<!-- os:check -->
```typescript
import { defineForm } from '@objectstack/spec';

export const WebToLead = defineForm({
  name: 'crm_lead.web_to_lead',  // OBJECT.KEY: the prefix equals `object`
  object: 'crm_lead',
  sections: [{ group: 'contact_info', columns: 2 }],
  // public: GET /api/v1/forms/contact-us, POST …/submit
  sharing: { enabled: true, allowAnonymous: true, publicLink: 'contact-us' },
});
```

- The body is at the top level. `viewKind`, `config` and `data` are refused:
  a form is bound with `object`.
- `type`: `simple` (stacked, the default), `tabbed` (a tab per
  section) or `wizard` (a step per section, each listing `fields`, never
  `{ group }`). A form draws no child lines.
- A form left open on a public address another form holds is refused, naming
  both (`form-public-address-taken`; a save answers `409 FORM_ADDRESS_TAKEN`).
  A form holds its address while `publicLink` names it, switched on or off:
  clear the retired form's link.
- A field the object requires with no default must not sit under a
  `visibleWhen` that reads the user (`current_user`, `user`, `ctx`, `os`), on
  its section or its own `{ field, visibleWhen }` entry: a user it hides from
  cannot create the record, so it is refused
  (`form-required-in-gated-section`). Move it where neither gates it, drop the
  predicate (field-level security withholds data), fill it (`defaultValue`,
  the form's `defaults`) or drop `required`; `requiredWhen` cannot read the user.
- Translate under `forms.NAME`: `.label`, `.title`, `.description`,
  `.submitBehavior.*`, `.sections.SECTION.*`; a section with no key there
  reads `objects.OBJECT._sections.SECTION`.
- ⛔ Never author a form inside a view (a container's `form:` or `formViews`,
  a `viewKind: 'form'` item). Move one an action opens, or with a `publicLink`
  or `overrides`, to `forms:`; delete only the rest.

## Master-Detail Forms (parent + child line items)

To enter a record **with its child line items** and save them
**atomically**, prefer, in order:

1. **A parent field group naming the child.** In the DATA
   MODEL: `fieldGroups: [{ key: 'lines', label: 'Lines',
   relatedList: 'invoice_line' }]` (`initialRows: N`: New opens on N blank
   lines, grid only). The parent's standard New/Edit forms then draw the children
   there and save them in one `/api/v1/batch`. A parent or child declaring
   `enable.apiMethods` must list `'bulk'`, or that save is refused; a child
   without it also gets no Add and no bulk delete on its related tab, batch
   writes too. The group's `inlineEdit` (`'grid'`, the default, or `'form'`), `formColumns`
   and `tableColumns`:
   **objectstack-data → Relationships → Inline Editing**.

2. **`object-master-detail-form` page block.** Only for
   free-form layouts: `details: [{ childObject }]`.

**Line-item grid behaviors (`grid` mode).** Computed columns, catalog
typeahead auto-fill and persisted drag-reorder are derived from the DATA
MODEL (Inline Editing, above). A totals line and the Subtotal → Tax → Total
stack are drawn only where declared, never derived: the placing group's
`amountField`, or that page block entry's `amountField`. Authored
on this side: a trailing **ghost** row always exists, so never add an
"Add line" button (typing in the ghost materialises a row; an
untouched one is never persisted; a record-header action that inserts a priced
line is [Actions](./actions.md)); `autofill: false` opts one column out of the typeahead copy;
and that page block's `taxRateField` overrides which parent field drives the totals.
