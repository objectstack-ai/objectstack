# @object-ui/plugin-grid

Grid plugin for Object UI - Advanced data grid with sorting, filtering, and pagination.

## Features

- **Data grid** — enterprise-grade grid over one ObjectQL object
- **Sorting** — per column (`ListColumn.sortable`), with an initial `sort` order
- **Filtering & search** — a metadata `filter` on the query, plus a toolbar search
  over `searchableFields`
- **Pagination** — `pagination: { pageSize, pageSizeOptions }`
- **Row selection** — `selection: { type: 'single' | 'multiple' }`
- **Inline editing** — `editable`, persisted through the host's data source

## Installation

```bash
pnpm add @object-ui/plugin-grid
```

Then import the stylesheet this package publishes, after the base sheets. It is a
supplement — compiled against the `@object-ui/components` theme with that sheet's
rules subtracted — so the order matters, and without it the grid renders with no
themed styling at all ([#4929](https://github.com/objectstack-ai/objectui/issues/4929)):

```css
/* src/index.css */
@import "tailwindcss";
@import "@object-ui/components/style.css";
@import "@object-ui/fields/style.css";
@import "@object-ui/plugin-grid/style.css";
```

## Usage

### Registration is a side effect of the import

There is no registration call to make. Importing the package entry once runs the
three `ComponentRegistry.register(…)` calls in `src/index.tsx`, and from then on
the schema types below resolve:

```typescript
// In your app entry point (e.g., App.tsx or main.tsx)
import '@object-ui/plugin-grid';

// The data grid is `object-grid`, and it queries an object — see below for why
// this is not `type: 'grid'`. Its props go in the node's `properties` bag.
const schema = {
  type: 'object-grid',
  properties: {
    objectName: 'users',
    columns: ['name', 'email']
  }
};
```

### The schema types this package claims

`register(type, component, { namespace })` publishes `namespace:type`, and — unless
`skipFallback` is set — the bare `type` as a back-compat fallback
(`packages/core/src/registry/Registry.ts:194`, fallback at `:226-240`). So the
two calls in `src/index.tsx` claim exactly these keys:

| `register(…)` call | Namespaced key | Bare fallback |
| --- | --- | --- |
| `('object-grid', ObjectGridRenderer, { namespace: 'plugin-grid' })` | `plugin-grid:object-grid` | `object-grid` |
| `('grid', ObjectGridRenderer, { namespace: 'view', skipFallback: true })` | `view:grid` | **none** — `skipFallback: true` |

The `import-wizard` node key is RETIRED (objectui#10859 batch 8): no schema
produced it, and `objectui validate` refused it at `type`. `ImportWizard` is still
exported, and `@object-ui/app-shell` mounts it directly (the object view's import
flow, and a related list's).

**A value the opener already knows** goes in `fixedValues` (objectstack#42538).
A related list's Import passes the parent this way: every row is sent with it,
the mapping step does not ask for the field, and the downloaded template leaves
its column out. A file that carries the column anyway is checked against it. An
empty cell, or one naming the same record (by `value`, or by a text in
`accepts`), imports; a row naming another is refused with a sentence that names
the row, and is not sent.

**Every row the wizard names** has the number the file shows beside it in Excel:
the header is counted, and so is a blank row. `onComplete` hands the host another
count: `errors[].row` is the position among the data rows, from 1, as the server
answers it.

```tsx
import type { ComponentProps } from 'react';
import { ImportWizard } from '@object-ui/plugin-grid';
import type { DataSource } from '@object-ui/types';

export function ImportContacts({ account, fields, dataSource, onClose }: {
  account: { id: string; name: string };
  /** The contact fields a file may fill, `account` among them. */
  fields: ComponentProps<typeof ImportWizard>['fields'];
  dataSource: DataSource;
  onClose: () => void;
}) {
  return (
    <ImportWizard
      open
      onOpenChange={(open) => { if (!open) onClose(); }}
      objectName="contact"
      fields={fields}
      dataSource={dataSource}
      fixedValues={[{ field: 'account', value: account.id, label: account.name, accepts: [account.name] }]}
    />
  );
}
```

**Bare `grid` is deliberately not ours.** `skipFallback: true` on the second call
keeps this plugin from claiming it, because `grid` belongs to the CSS Grid *layout*
container in `@object-ui/components`
(`src/renderers/layout/grid.tsx:50`), whose schema type is `GridSchema` in
`@object-ui/types` (`src/layout.ts:202` — `columns` there is a **column count**,
not a column list). A schema written as `{ type: 'grid', columns: [...] }` therefore
renders that layout container, not this data grid. Use `object-grid`, or `view:grid`
when you want the namespaced spelling.

### Registering the renderer under your own key

If you need the data grid under an additional key, register the exported renderer
directly — that is what a "manual registration" is here:

```typescript
import { ObjectGridRenderer } from '@object-ui/plugin-grid';
import { ComponentRegistry } from '@object-ui/core';

ComponentRegistry.register('my-grid', ObjectGridRenderer, {
  namespace: 'my-app',
  label: 'My Grid',
  category: 'plugin',
});
```

### Exports

The complete public surface:

```typescript
import {
  ObjectGrid,
  ObjectGridRenderer,
  VirtualGrid,
  SplitPaneGrid,
  ImportWizard,
  InlineEditing,
  RecordPointerCell,
  FormulaBar,
  GroupRow,
  RowActionMenu,
  BulkActionBar,
  formatActionLabel,
  inferColumnType,
  parseSpreadsheetFile,
  parseClipboardTable,
  useCellClipboard,
  useColumnSummary,
  useGradientColor,
  useGroupReorder,
  useGroupedData,
  useRowColor,
} from '@object-ui/plugin-grid';

import type {
  ObjectGridComponentProps,
  ObjectGridColumnState,
  ObjectGridExternalPaginationProps,
  ObjectGridProps, // deprecated alias of ObjectGridComponentProps (objectui#4650)
  VirtualGridProps,
  VirtualGridColumn,
  SplitPaneGridProps,
  ImportWizardProps,
  ImportResult,
  InlineEditingProps,
  RecordPointerCellProps,
  RecordPointerSource,
  FormulaBarProps,
  GroupRowProps,
  RowActionMenuProps,
  BulkActionBarProps,
  GroupEntry,
  UseGroupedDataResult,
  AggregationType,
  GroupAggregationConfig,
  AggregationResult,
  CellRange,
  UseCellClipboardOptions,
  UseCellClipboardResult,
  GradientStop,
  UseGradientColorOptions,
  UseGroupReorderOptions,
  UseGroupReorderResult,
  ColumnSummarySetting,
  ColumnSummaryType,
  ColumnSummaryResult,
} from '@object-ui/plugin-grid';
```

`RecordPointerCell` is the face a `referenceVia` pointer column draws: given an
(object name, record id) pair and a data source, it names the record by its
display name (a choice name field as its option's label in the reader's
language), batching every cell's read into one `find` per object. A page
that lists such pairs outside a grid (the Console's audit log) draws the same
face.

The *schema* types are not here — they live in `@object-ui/types`
(`ObjectGridSchema`, `ListColumn`), because the schema is the shared authoring
contract rather than this package's component API.

## Schema API

### Grid

An authored grid node takes its props in its `properties` bag, whose members are
`@objectstack/spec`'s `ComponentPropsMap['object-grid']` row (`ObjectGridProps`):
one required `objectName` — or the node's `dataSource` binding naming the object —
and keys drawn from the list this package **declares** as its authoring surface
(`GRID_QUERY_INPUTS` in `src/index.tsx`) — the same list that feeds the designer
panel and the generated `sdui-intrinsics.d.ts`, so what is authorable here is what
the renderer reads. `objectui validate` judges the bag against that row and
refuses a prop written flat on the node by name, naming where it goes
(`Did you mean objectName → properties.objectName?`), as the spec's own page
component does (objectui#11276). `SchemaRenderer` hoists the bag onto the node
before the grid runs, so `ObjectGridSchema` (`@object-ui/types`) is the node as the
grid reads it — and the type of `<ObjectGrid>`'s `schema` prop.

```typescript
import type { ObjectGridBlockNode } from '@object-ui/types';
import type { ObjectGridProps } from '@objectstack/spec/ui';

const grid: ObjectGridBlockNode = {
  type: 'object-grid',
  properties: {
    objectName: 'users',
    columns: ['name', 'email'],
    sort: [{ field: 'created', order: 'desc' }],
    pagination: { pageSize: 20 },
    selection: { type: 'multiple' },
  } satisfies ObjectGridProps,
};
```

| Key (in `properties`) | Type | Notes |
| --- | --- | --- |
| `objectName` | `string` (**required**) | The object queried. There is no `object`. |
| `columns` | `string[] \| ListColumn[]` | Field names or column objects — see below. |
| `label` | `I18nLabel` | Table caption and export title. |
| `description` | `I18nLabel` | One line of help text above the grid — see `description` and `emptyState` below. |
| `emptyState` | `EmptyState` (`@objectstack/spec/ui`) | `{ title?, message?, icon?, link? }`, drawn in place of an empty table — see below. |
| `filter` | `ViewFilterRule[]` | Lowered to `$filter`. |
| `sort` | `[{ field, order }]` | Initial order; a header click replaces it. |
| `pagination` | `PaginationConfig` | `{ pageSize?, pageSizeOptions? }` — **strict**, and its presence is what enables paging. |
| `searchableFields` | `string[]` | A non-empty list is what enables the toolbar search. |
| `data` | `ViewData` | Bypasses the object query — see [Inline data](#inline-data). |
| `selection` | `SelectionConfig` | `{ type: 'none' \| 'single' \| 'multiple' }`. |
| `rowActions` / `bulkActions` | `string[]` | **Names** of actions, not definitions. |
| `editable` | `boolean` | Inline editing — see [Inline Editing](#inline-editing). `singleClickEdit` is retired (objectstack#36270). |
| `keyboardNavigation` | `boolean` | Arrow keys move focus between cells, and the cells are one Tab stop — see [Keyboard navigation](#keyboard-navigation). Always on when the grid renders editable. |
| `navigation` | `NavigationConfig` | What a row click does, `{ mode: 'drawer' \| 'page' \| 'new_window' \| 'none', … }`; a block written without `mode` opens the drawer. |
| `operations` | `object` | Toggles the built-in CRUD/export/import affordances, e.g. `{ delete: false }`. |
| `rowHeight`, `frozenColumns`, `resizable`, `reorderableColumns`, `showColumnTypeIcons`, `rowColor`, `conditionalFormatting`, `aggregations`, `exportOptions` | | The rest of the declared surface. (`className` is a base prop: it stays on the node, beside the bag.) |
| `grouping` | `GroupingConfig` | Row grouping — **server-side**: group set, counts and aggregations come from the query, rows are paged per group; see [Grouping is server-side](#grouping-is-server-side). |

**There is no `sortable`, `filterable`, `onRowClick`, `onSelectionChange`,
`onCellChange`, `onRowSave` or `object` on this schema.** The
booleans do not exist at all; the four `on*` names are **component props**
(`ObjectGridComponentProps`), which no metadata document can carry — see
[Row callbacks are component props](#row-callbacks-are-component-props).

#### `description` and `emptyState`

Two keys the grid honours (objectui#11068). The upstream protocol's `object-grid`
row declares both (objectstack#20694), so both are bag members and both are in
`GRID_QUERY_INPUTS` (objectui#11227):

- `description` — one line of help text drawn above the grid. A string, or an
  inline locale map resolved against the display locale the way `label` is.
- `emptyState: { title?, message?, icon?, link? }` — the list view's own
  empty-state shape (`EmptyState`), drawn **in place of** an empty table: a
  Lucide `icon`, a `title` (default: the table's own "No results found"), a
  `message` (default: none) and one `link: { label, url }` the user follows
  (default: none; objectui#12270). `title`, `message` and the link's `label`
  each take a string or an inline locale map, resolved against the display
  locale; a map with no usable entry keeps that member's default, and a link
  whose label resolves to no text is not drawn. The link is followed as a
  `type: 'url'` action through the action runner, so it opens what such an
  action opens: an in-app path (`/…` or `./…`) in place, an `http(s)://`
  address as the runner opens an external target, and `mailto:` in place; the
  runner refuses anything else at the click and reports it. It is not drawn when
  a term typed into the grid's own server-side search box is what emptied it —
  the table and its search box stay, so the term can be cleared. Leave the key
  out and an empty grid draws the table's own empty row, as before.

```json
{
  "type": "object-grid",
  "properties": {
    "objectName": "contacts",
    "description": "Everyone you work with",
    "emptyState": {
      "title": { "en": "No contacts yet", "fr": "Aucun contact" },
      "message": "Add one to get started",
      "icon": "users",
      "link": { "label": "How contacts work", "url": "/docs/contacts" }
    }
  }
}
```

Written flat on the node, either key is refused by name and pointed at the bag
(`description` → `properties.description`), as the spec's own page component
refuses it. Until the row declared `description`, this page told you to write it
on the node; that is now the refused spelling.

`keyboardNavigation`, the third key objectstack#20694 added to the row, is
honoured too (objectui#11068) and is in `GRID_QUERY_INPUTS` — see
[Keyboard navigation](#keyboard-navigation). The row's own description may still
carry the `[EXPERIMENTAL — not enforced]` marker it was published with before this
build; the installed row (`ComponentPropsMap['object-grid']`) is the place to read
its current text.

`name`, `placeholder`, `rowSpecActions` and `bulkSpecActions` are **retired** on
this node (objectui#11068): nothing ever read them, and both faces of
`@object-ui/types` refuse them by name. Write `id` or `label`,
`emptyState: { message }`, `rowActions` and `bulkActions` instead.

### Column Definition

A column is either a **field name** (`'name'`) or a `ListColumn` object. `ListColumn`
is declared by `@objectstack/spec/ui` (`ListColumnSchema`) and re-exported from
`@object-ui/types`; it is the type of `ObjectGridSchema['columns']`, so it is the
same column vocabulary the saved-view metadata uses.

| Key | Type | Meaning |
| --- | --- | --- |
| `field` | `string` (**required**) | The field this column reads. There is no `accessorKey`. |
| `label` | `string \| Record<string, string>` | Header text, or an inline locale map. There is no `header`. |
| `width` | `number` | Column width in pixels. |
| `align` | `'left' \| 'center' \| 'right'` | Cell alignment. |
| `hidden` | `boolean` | Hidden by default, revealable in the column chooser. |
| `sortable` | `boolean` | Allow sorting on this column. |
| `resizable` | `boolean` | Allow dragging this column's width. |
| `wrap` | `boolean` | Wrap long cell text instead of eliding it. |
| `type` | `string` | Override the rendered cell type instead of inferring it from the field. |
| `pinned` | `'left' \| 'right'` | Freeze the column to one edge. |
| `summary` | `ColumnSummary \| { type; field? }` | Footer aggregation — see [Column Summaries](#column-summaries). |
| `prefix` | `{ field: string; type?: 'text' \| 'badge' }` | Render a second field inline before the value. |
| `link` | `boolean` | Render the value as a link to the record. |
| `action` | `string` | Run a named action when the cell is clicked. |

`ListColumnSchema` is a **strict** Zod object, so an unknown key is rejected rather
than ignored — a column is spelled this one way.

```typescript
import type { ListColumn } from '@object-ui/types';

const columns: ListColumn[] = [
  { field: 'name', label: 'Full Name', width: 200, sortable: true, pinned: 'left', link: true },
  { field: 'stage', type: 'select', prefix: { field: 'health', type: 'badge' }, wrap: true },
  { field: 'amount', type: 'currency', align: 'right', summary: 'sum', resizable: true },
  { field: 'owner_id', label: { en: 'Owner', 'zh-CN': '负责人' }, hidden: true, action: 'reassign' },
];
```

### Column Summaries

A column can declare a footer aggregation with `summary`, either as a shorthand
string or as an object that aggregates a different field than the one displayed:

```json
{
  "columns": [
    { "field": "name", "summary": "count_filled" },
    { "field": "amount", "type": "currency", "summary": "sum" },
    { "field": "owner", "summary": { "type": "count_unique", "field": "owner_id" } }
  ]
}
```

The accepted values are `ColumnSummarySchema` from `@objectstack/spec`:

| `summary` | Footer shows | Reads |
|---|---|---|
| `none` | nothing — the column opts out | — |
| `count` | number of rows | every row |
| `count_filled` | rows whose cell is non-empty | raw values |
| `count_empty` | rows whose cell is empty | raw values |
| `count_unique` | distinct non-empty values | raw values |
| `percent_filled` | share of rows that are non-empty | raw values |
| `percent_empty` | share of rows that are empty | raw values |
| `count_true` | rows whose boolean cell is true (Yes) — boolean / toggle only | raw values |
| `count_false` | rows whose boolean cell is false (No); an empty cell is neither — boolean / toggle only | raw values |
| `sum` | total | numeric values |
| `avg` | mean | numeric values |
| `min` | smallest | numeric values |
| `max` | largest | numeric values |

#### The resident footer row and its calculation menu

A host that passes `residentSummaryRow` gets the footer row on a flat table
even when no column declares a `summary`: the record count in its first cell,
each column's calculation, if any, under it, drawn as the calculation's name in
the secondary text colour and the figure in the normal one (`Sum 1,234.00`).
A grouped grid and the phone's card list draw no such row; the grid reports
whether it drew one through `onResidentSummaryRowChange`.

A host that also passes `onColumnSummaryPick(field, summary)`
(wire it only for a reader who may change the view) turns each cell into a
menu of the calculations the column's field type allows — `sum`/`avg` on
numbers and amounts, `min`/`max` on numbers and dates (named Earliest and
Latest on a date), Count of Yes / Count of No first on a boolean, the count
family on any field, the current one ticked and
None last. `summaryPickFields` limits the menu to the columns the host can
save (the console passes the columns the view itself declares); the other cells
draw their figure only. The grid draws a pick at once; the host saves it as the
column's `summary` and hands the view back, or answers `false` (or a promise of
it) when it did not, and the grid takes the pick back.

A cell counts as empty when it is `null`, `undefined`, `""` or an empty array,
so an unset multi-select or lookup reads as empty rather than as a filled `[]`.

The count and percent families read raw cell values, so they work on text,
select and lookup columns. `sum`/`avg`/`min`/`max` need numeric values (numeric
strings are parsed) and render nothing when the column has none.

A `currency` or `percent` column formats its `sum`/`avg`/`min`/`max` in that
unit. Counts stay plain cardinalities and percentages carry their own `%`, so
`count_unique` on a currency column reads `Unique: 3`, not `$3.00`.

The unit comes from the column's `type`, or its object field's. Every other
formatting hint (`currency`, `defaultCurrency`, `currencyConfig`, `precision`,
`scale` and `max`) is read off the object field only, the way the list cell
reads it. `ListColumnSchema` declares none of them, so a column that carries one
does not change the footer (objectui#11588).

A `percent` column's aggregate takes both halves of the percent rule from the
same place the list cell above it does — the storage its field declares for
the fraction-vs-points scaling (the spec's `percentScaleOf`: a fraction unless
the field declares a `max` above 1, read through `percentCellScale` in
`@object-ui/fields`, never guessed from the value), and the session locale's
own percent convention for the sign — so the footer and the cells never read
under two conventions. On a column whose field declares `max: 100`, a sum of
`1234.5` renders `Sum: 1,235%` in `en`, `Sum: 1.235 %` in `de-DE` (no-break
space before the sign) and `Sum: %1.235` in `tr-TR`, where the sign goes in
front of the number (objectui#9269); on a fraction-stored column a sum of `1`
renders `Sum: 100%`. The width
is what `resolveFieldScale` in `@objectstack/spec/data` resolves for the field:
its declared `scale`, or, when it declares none, the protocol's own width for a
percent — the answer the list cell, the record header's summary chip and the
percent edit widget read too, so an undeclared percent shows one width on every
face (objectui#9843). It is never the field's `precision` (objectui#9295).

A `number` column's aggregate reads the same resolver. A declared `scale` is a
fixed width (`Sum: 1.50`); a `number` declaring none has no fixed width, and the
footer rounds the computed result to the most decimal places any of the values
it was computed from carried — an average of `1`, `2`, `2` reads `Avg: 2`, and a
sum of `0.1` and `0.2` reads `Sum: 0.3` (objectstack#19628, objectui#9843). A
column with no `type` keeps the plain widths it always had.

**Which rows the figures describe (objectui#12081).** The footer is drawn
beside the count of the matched set, so its figures are that set's. When the
grid holds every matched row (rows handed in whole, or one page that holds every
match) they are computed from those rows. When the grid holds one page of a
larger set — it pages on the server, or a host such as `ListView` hands it one
page with `manualPagination`, `rowCount` and `findParams` — it asks the data
source for the whole set's figures in ONE aggregate query through
`queryGroupHeaders`, with no `groupBy`: the query behind the rows (its filter,
search and search fields), without its page, sort or projection. Turning the
page or sorting asks nothing; a refresh or a write to the object asks again.
A grid whose columns declare no summary that maps to an aggregate (none at
all, only `none`, or only unknown members) has no footer and asks nothing.
These figures are the server's, so "empty" means a stored `null`. The answer is
used only when its row count equals the count the grid shows. Otherwise the
footer shows the page's figure and says so: `Sum (this page): 32,500`. That is
the case when the data source has no `queryGroupHeaders`, refuses the query or
answers without one row, when the query carries a key this read cannot repeat,
and when the count shown is an estimate. The platform's paged count under a
search is one.

The footer row renders only when at least one column resolves to a summary — a
view whose columns are all `none` (or carry no `summary`) has no footer.

## Examples

Every example below checks its bag with `satisfies ObjectGridProps` (the spec's
row type), which is the point: an un-annotated `const schema = { … }` type-checks
no matter what is written in it, so a snippet that carries no annotation cannot
tell you whether its keys are real.
And note the `type` — `object-grid`, never `grid`. Bare `grid` renders the CSS Grid
*layout container* from `@object-ui/components`
([above](#the-schema-types-this-package-claims)), which is how a copied example ends
up leaking `columns="[object Object]"` into the DOM instead of drawing a table
(objectui#4787).

### Basic Grid

```typescript
import type { ObjectGridBlockNode } from '@object-ui/types';
import type { ObjectGridProps } from '@objectstack/spec/ui';

const schema: ObjectGridBlockNode = {
  type: 'object-grid',
  properties: {
    objectName: 'users',
    columns: [
      { field: 'name', label: 'Name', width: 200, sortable: true },
      { field: 'email', label: 'Email' },
      { field: 'role', label: 'Role' },
      { field: 'status', label: 'Status', type: 'select' },
    ],
    sort: [{ field: 'name', order: 'asc' }],
    pagination: { pageSize: 20 },
  } satisfies ObjectGridProps,
};
```

Sorting is declared **per column** (`ListColumn.sortable`) — there is no top-level
`sortable` switch, and none is needed: a column is sortable by default, so the key
is there to turn one off.

### Inline data

A grid normally queries `objectName`. To render fixed rows instead — demos,
fixtures, tests — give it a `ViewData` with the `value` provider. The rows go
under `items`; a bare array is the deprecated `staticData` spelling.

```typescript
import type { ObjectGridBlockNode } from '@object-ui/types';
import type { ObjectGridProps } from '@objectstack/spec/ui';

const schema: ObjectGridBlockNode = {
  type: 'object-grid',
  properties: {
    objectName: 'users',
    columns: [
      { field: 'name', label: 'Name' },
      { field: 'email', label: 'Email' },
    ],
    data: {
      provider: 'value',
      items: [
        { id: 1, name: 'John Doe', email: 'john@example.com', status: 'Active' },
        { id: 2, name: 'Jane Smith', email: 'jane@example.com', status: 'Active' },
      ],
    },
  } satisfies ObjectGridProps,
};
```

### Cell appearance

A column does not carry a render function. What it can say is which **cell type**
to use and how to decorate the value — the same vocabulary the saved-view metadata
uses, so a grid authored by hand and one authored in the designer render alike.

```typescript
import type { ListColumn } from '@object-ui/types';

const columns: ListColumn[] = [
  { field: 'status', type: 'select' },
  { field: 'amount', type: 'currency', align: 'right', summary: 'sum' },
  { field: 'name', link: true, prefix: { field: 'health', type: 'badge' } },
  { field: 'owner_id', action: 'reassign' },
];
```

`link: true` renders the value as a link to the record and `action: 'reassign'`
runs a named action on click — that is the metadata form of the "Actions column"
a render function used to be written for. A genuinely custom cell **renderer** is
a component-layer concern: `VirtualGridColumn.cell` on `VirtualGrid`, a React prop,
not an authoring key.

Once the grid has loaded its object schema, a `password` or `secret` field draws a
mask (`••••••`), and the grid withholds its raw value on these paths: Ctrl+C / Cmd+C on the cell copies nothing, the cell has no
tooltip, it never enters inline edit, the table's CSV export and the grid's own
client export (CSV and JSON, used when the data source has no server export) leave
it out, the mobile card draws it through its cell, and it cannot be a grouping key
(a grouping entry on it is ignored with a console warning). The grid decides this
with `isMaskedFieldType()` from `@object-ui/fields` and passes it to the table as the
column's `masked` flag (see the data table's "Masked columns"). A column `type`
authored over such a field (`type: 'text'` on a `secret` field) cannot lift the
refusal, though such a cell then draws the value as the text it was told to be.

The table also leaves such a column out of its client-side search, disables its sort,
and sizes it from its header rather than its values (objectui#10657, which folded
objectui#10658).

Before the object schema has loaded — on the host-fetched path (rows handed down as
`data`), the rows paint first — an untyped view column is **withheld**: it draws the
mask, never its value as text, and every path above treats it as masked (a grouping
entry on it is ignored, without a warning, until the schema is in). It stays withheld
when the schema read fails. A column that authors its own `type` draws from it
meanwhile. The record panel a row opens under overlay navigation draws every value as
the mask in that window too.

A host that already holds the object's definition passes its `fields` to the grid as
the `objectFields` prop, beside the `data` it fetched, and the grid answers from them
until its own read lands, so there is no such window; `ListView` does this
(objectui#10657, which folded objectui#10706). `objectFields` is a runtime prop only:
an `objectFields` key authored in the schema never reaches the grid.

Not covered:

- The server-streamed export (`exportDownload`) sends the masked columns as before
  and relies on the server's masking.
- The client JSON export writes an expanded lookup record whole, so a credential
  field of the related object is not pruned.

### Selectable Grid

```typescript
import type { ObjectGridBlockNode } from '@object-ui/types';
import type { ObjectGridProps } from '@objectstack/spec/ui';

const schema: ObjectGridBlockNode = {
  type: 'object-grid',
  properties: {
    objectName: 'users',
    columns: ['name', 'email'],
    selection: { type: 'multiple' },
    // `deactivate` is an action the `users` object declares.
    bulkActions: ['delete', 'deactivate'],
  } satisfies ObjectGridProps,
};
```

`selection.type` is the canonical spelling; the boolean `selectable` is a
deprecated legacy alias, read only when `selection` is absent. Declaring bulk
actions auto-enables multi-select, so the two keys agree by construction.

Selected rows get one bar floating at the bottom centre of the grid
(`BulkActionBar`, objectstack#35678): the count and ×, up to three labelled
actions and the rest under More (Delete last), and "Select all N" when every
loaded row is selected and more match. × or Esc clears the selection. The bar
floats above the summary row, and the grid keeps room after its last row so
that row scrolls clear of it. A host that draws the object list page registers
its page column with `useListPageScope(element)`: there rows draw no actions of their
own, and one selected record offers that record's actions in the bar.

To react to a selection in React, pass the `onRowSelect` **component prop** —
see [Row callbacks are component props](#row-callbacks-are-component-props).

### Grid with Pagination

```typescript
import type { ObjectGridBlockNode } from '@object-ui/types';
import type { ObjectGridProps } from '@objectstack/spec/ui';

const schema: ObjectGridBlockNode = {
  type: 'object-grid',
  properties: {
    objectName: 'users',
    columns: ['name', 'email'],
    pagination: { pageSize: 10, pageSizeOptions: [10, 20, 50, 100] },
  } satisfies ObjectGridProps,
};
```

`PaginationConfig` is a **strict** object of exactly `pageSize` and
`pageSizeOptions` — there is no `showSizeChanger`, and none is needed: the pager
always carries a rows-per-page picker, and `pageSizeOptions` only replaces the
choices it offers with your own.

With no `pageSize` declared, every page the grid shows — the server-paged table,
the table over inline `data`, the grouped view's page of groups, and a group's
own page of rows — uses the default `@objectstack/spec` declares for
`pagination.pageSize`; the grid reads it from the spec rather than keeping a
number of its own. Declare `pagination.pageSize` to choose the count yourself.
A window of rows the grid groups in the browser, because the server does not
group it, is not a page: undeclared, it is a fixed fetch batch of the grid's
own, and it does not follow the display default.

### Grouping is server-side

`grouping` is answered by the **server**, not by bucketing the records the
browser happens to hold (objectui#7189, maintainer ruling A). The set of groups
and every number in a group header — the count and any per-group aggregation —
are properties of the query; the rows inside a group are paged.

A grouped grid that fetches its own rows asks its data source for the group
headers — the query `@objectstack/spec/ui`'s `compileListViewGroupQuery`
compiles, sent through `dataSource.queryGroupHeaders` (the ObjectStack adapter
posts it to `POST /data/:object/query`) — and then pages each **open** group's
rows with that group's own query (`compileListViewGroupRowsQuery`: the view's
filter AND the group's key, `limit` / `offset` per group). So:

- Every group appears, with its **true size**, whatever the page size and
  whatever order the rows are stored in — a store of 186 records over five
  units renders five headers reading 86/61/31/7/1.
- A group larger than the page gets its **own pager**, and turning it asks the
  server for that group's next page, so every record is reachable.
- A collapsed group costs no row query at all.
- `aggregations` are computed by the same header query, over the group's whole
  row set.
- Multi-level grouping asks one header query per level, so an outer header's
  numbers are that level's own (an average is never an average of averages).
- A `lookup` / `master_detail` / `user` grouping key is the referenced record's
  id on the wire; the grid labels it from the referenced record.

When a `ListView` hosts the grid (the console's list views) over a data source
that answers the group header query, it hands a grouped grid its own fetch and
the view's effective filter, rather than a window of rows. The `hostedFetch` prop
carries what passes between the two (objectstack#42687): `reloadKey`, the host's
refresh signal, asks the header query and every open group's rows again, and
`onLoadChange` tells the host how the grid's load stands (`loading`,
`refreshing`, `ready`, `empty`, or `failed` with its error). It is a runtime
prop, never authored metadata.

`onRowGroupsChange` tells a host the rows each open group shows, once every open
group's page has answered and never one group at a time, so a host that reads
something per report reads it once.

**Rows handed in whole** (`data: { provider: 'value', items }`, or a host's
whole result set) are grouped where they are, in the browser: nothing was
withheld, so the grouping is exact. The grid takes rows a host hands it to be
the whole set — unless that host declares them one page of more
(`manualPagination`, `onPageChange` and a `rowCount` above the rows it
handed). A grouped grid refuses such a window with an error saying grouping
needs every record; hand the rows in whole, or let the grid fetch them.

**Everything else needs the group header query** (objectui#10881). Over a data
source that declares no `queryGroupHeaders`, a grouped grid that fetches its
own rows does not group a page of them — every count would be a page slice,
and a group whose records all fall past the page would be missing. It shows an
error naming `queryGroupHeaders` instead, and asks for no rows. A `ListView`
makes the same refusal before it mounts such a grid. To group, implement
`queryGroupHeaders` on the data source, or hand the rows in whole.

A **search** term the grid queries with goes on the group header query and on
every group's row query, as one pair (`search` / `searchFields`, which the
header query declares beside `where`): the headers count the
searched rows, and the rows under them are those rows (objectui#11021). The
term is the one typed into the grid's box, or the one a host hands down as the
`search` prop: a host that passes `search` owns the term even where the grid
fetches for itself. That is how a `ListView` hands its toolbar search to the
grid that groups for it, with the view's `searchableFields` on the grid's node.

## Integration with Data Sources

**The adapter is not a schema key.** A schema is a serialisable document; a live
adapter is an object with methods, so it cannot travel in one. The grid reads its
adapter from React context — `useSchemaContext()` at `src/index.tsx:80` — which the
host installs once, above the whole tree:

```tsx
import { SchemaRendererProvider, SchemaRenderer } from '@object-ui/react';
import { createObjectStackAdapter } from '@object-ui/data-objectstack';
import '@object-ui/plugin-grid';
import type { ObjectGridBlockNode } from '@object-ui/types';
import type { ObjectGridProps } from '@objectstack/spec/ui';

const dataSource = createObjectStackAdapter({
  baseUrl: 'https://api.example.com',
  token: 'your-auth-token',
});

const schema: ObjectGridBlockNode = {
  type: 'object-grid',
  properties: {
    objectName: 'users',
    columns: [
      { field: 'name', label: 'Name' },
      { field: 'email', label: 'Email' },
      { field: 'created', label: 'Created', type: 'datetime' },
    ],
    filter: [{ field: 'status', operator: 'equals', value: 'active' }],
    searchableFields: ['name', 'email'],
    pagination: { pageSize: 20 },
  } satisfies ObjectGridProps,
};

export const App = () => (
  <SchemaRendererProvider dataSource={dataSource}>
    <SchemaRenderer schema={schema} />
  </SchemaRendererProvider>
);
```

The object comes from `objectName`; there is no `object` key. Filtering is the
metadata `filter` (lowered to `$filter`) and search is `searchableFields` (lowered
to `$searchFields`) — a non-empty list is what puts the search box in the toolbar.

> A top-level `dataSource` **does** mean something on a schema node, but it is not
> this: it is the spec's element **binding** (`PageComponentSchema.dataSource`,
> objectstack#6953) — a descriptor such as `{ object: 'users', view: 'my_view' }`,
> resolved by `useElementDataSource`
> (`packages/react/src/hooks/useElementDataSource.ts:139`) and mapped onto this
> grid's keys by the gate at `src/index.tsx:88`. Handing that slot a live adapter is
> rejected on purpose: the predicate refuses any value carrying a `find` method
> (`packages/core/src/data-scope/element-data-source.ts:131`), so an adapter written
> there is silently ignored rather than mistaken for a binding. Pass adapters
> through the provider above; see the spec for the binding's own surface.

## Features

### Sorting

Columns sort by default. `sortable` is a **per-column** key, used to turn a column
off; the grid-level `sort` declares the order the grid opens with.

```typescript
import type { ObjectGridBlockNode } from '@object-ui/types';
import type { ObjectGridProps } from '@objectstack/spec/ui';

const schema: ObjectGridBlockNode = {
  type: 'object-grid',
  properties: {
    objectName: 'users',
    sort: [{ field: 'created', order: 'desc' }],
    columns: [
      { field: 'name', label: 'Name' },
      { field: 'email', label: 'Email', sortable: false },
    ],
  } satisfies ObjectGridProps,
};
```

### Filtering and search

There is no per-column filter key. A grid narrows its query two ways: a `filter`
baked into the metadata, and a toolbar search over the fields named in
`searchableFields`.

```typescript
import type { ObjectGridBlockNode } from '@object-ui/types';
import type { ObjectGridProps } from '@objectstack/spec/ui';

const schema: ObjectGridBlockNode = {
  type: 'object-grid',
  properties: {
    objectName: 'users',
    filter: [
      { field: 'status', operator: 'equals', value: 'active' },
      { field: 'created', operator: 'after', value: '2026-01-01' },
    ],
    searchableFields: ['name', 'email'],
    columns: ['name', 'email', 'status'],
  } satisfies ObjectGridProps,
};
```

### Row Actions

`rowActions` and `bulkActions` are lists of **action names** — the actions
themselves live in the object's action set, so the same action behaves identically
wherever it is offered. They are `string[]`, not inline definitions with callbacks.

Each name must name an action the object declares; `'edit'` and `'delete'` are the
built-in exceptions. A name the object does not declare draws nothing: no row-menu
entry and no selection-bar button, and in development the console logs one warning
naming it. That includes a misspelling and an action a disabled package withholds,
which the server leaves out of the object. A runner handler registered under a bare
name is not a declaration and does not bring the entry back.

```typescript
import type { ObjectGridBlockNode } from '@object-ui/types';
import type { ObjectGridProps } from '@objectstack/spec/ui';

const schema: ObjectGridBlockNode = {
  type: 'object-grid',
  properties: {
    objectName: 'users',
    columns: ['name', 'email'],
    // `deactivate` is an action the `users` object declares.
    rowActions: ['deactivate', 'edit', 'delete'],
    selection: { type: 'multiple' },
    bulkActions: ['delete', 'deactivate'],
  } satisfies ObjectGridProps,
};
```

Edit and Delete also fold the server's verdict on each row: `writeScope`,
sharing rules and row-level security can refuse a record the object grant
allows. The grid asks for that verdict (`POST /api/v1/security/explain`, one
batch per operation for the rows on the page) when a row's actions are first
reached for — a pointer or the focus on the actions cell, or a row menu opening
— and never on the list's first paint. Until the answer lands every row keeps
the object-level verdict, and an open menu shows Edit and Delete inert; an item
the answer refuses then goes. A failed or missing answer keeps the object-level
verdict.

### Row callbacks are component props

`onRowClick`, `onRowSelect`, `onCellChange`, `onRowSave`, `onEdit`,
`onDelete`, `onBulkDelete` and `onAddRecord` are React props on
`ObjectGridComponentProps` — they are functions, so no metadata document can hold
them, and writing one into a schema does nothing at all: the grid builds the inner
table's handlers itself and never reads any of these eight off the schema.

The one callback the grid does read off the schema is `onNavigate`, declared on
`ObjectGridSchema` for programmatic callers only. It is a function value too, so
it is no more authorable than the eight — it is deliberately absent from the
manifest and the designer panel, and prefer passing it as a prop
(objectui#5234, maintainer ruling of 2026-08-19).

```tsx
import { ObjectGrid } from '@object-ui/plugin-grid';
import type { ObjectGridComponentProps } from '@object-ui/plugin-grid';

export const Grid = (props: ObjectGridComponentProps) => (
  <ObjectGrid
    {...props}
    onRowClick={(record) => console.log('Row clicked:', record)}
    onRowSelect={(rows) => console.log('Selection changed:', rows)}
  />
);
```

Note `onRowSelect` — the prop that reports a selection change is spelled that way;
there is no `onSelectionChange` on this component.

The declarative alternative, which *is* metadata and survives a round trip through
storage, is `navigation`: `{ mode: 'drawer' | 'page' | 'new_window' | 'none' }`
decides what a row click does without any host code.

### Withholding a row's Edit or Delete

`operations` and the `onEdit` / `onDelete` wiring are GRID-level: they decide
whether the generic Edit / Delete entries exist at all, identically for every
row. When the refusal belongs to one RECORD — a system field a designer may not
drop — use `rowOperations`, a component prop called with a row record that
answers for that row alone. Mounting `<ObjectGrid>` directly hands it the node as
it reads it, so its `schema` prop is the flat `ObjectGridSchema`, with no bag:

```tsx
import { ObjectGrid } from '@object-ui/plugin-grid';
import type { ObjectGridSchema } from '@object-ui/types';

const schema: ObjectGridSchema = {
  type: 'object-grid',
  objectName: 'field_definition',
  columns: ['name', 'label', 'type'],
};

export const FieldList = ({ isSystem }: { isSystem: (name: string) => boolean }) => (
  <ObjectGrid
    schema={schema}
    onEdit={(record) => console.log('edit', record)}
    onDelete={(record) => console.log('delete', record)}
    rowOperations={(record) => ({ delete: !isSystem(String(record.name)) })}
  />
);
```

It speaks the same `update` / `delete` vocabulary as the authored `operations`
block, and it is an **intersection**, never a union: `false` withholds the
entry, while `true`, an omitted member, and a `null` / `undefined` return all
leave the grid's own verdict alone. Nothing it returns can re-open what the
object's lifecycle bucket, its `userActions`, the server's effective operations,
the principal's grant or the record-level verdict already closed — and a grid
that passes no `rowOperations` renders exactly as it did before the prop
existed.

Prefer this over refusing inside the callback. A refusal that runs after the
click ships a button that is drawn as available and then does nothing, which is
indistinguishable from a broken build (objectui#8674).

### A node beside a row's title

A host that has something to say about one record, next to its name, passes
`rowAdornment`: a component prop called with a row record that returns a React
node, or `null` for none. The grid draws it in the cell of the object's
declared `nameField` when a column shows that field, else in the first shown
column (never in the row actions), and beside the card's title in the card
view. It is drawn after the cell's own content and never in place of it, so
the value, its link and its mask stay as they were. A grid that passes no
`rowAdornment` renders exactly as it did before the prop existed. It is a host
prop, not a schema key: list metadata cannot set it.

```tsx
import { ObjectGrid } from '@object-ui/plugin-grid';
import type { ObjectGridSchema } from '@object-ui/types';

const schema: ObjectGridSchema = {
  type: 'object-grid',
  objectName: 'sys_user',
  columns: ['name', 'email'],
};

export const UserList = ({ needsAccess }: { needsAccess: (id: string) => boolean }) => (
  <ObjectGrid
    schema={schema}
    rowAdornment={(record) => (needsAccess(String(record.id)) ? <span>Not authorized</span> : null)}
  />
);
```

The console's Setup → Users list on a cloud-managed environment uses it to mark
a user who holds no permission set beyond the baseline (objectui#13330).

### What titles a card

On a phone, and wherever a host asks for the card view, each row is a card. Its
title is the object's declared `nameField`, whether or not a column shows it, or
the field a host names with `cardTitleField`. A title field that points at a
record is drawn as that record's name, and a choice field as its option's label
in the reader's language, as the table cell draws them. When the object has no name of its
own (it declares none, or its name field is `id`), the first shown column titles
the card, drawn as its table cell is, and is not repeated below; an `id` column
counts last, so it titles the card only when nothing else is shown. Such a title
holds no link or button of its own, so a tap on it opens the record: a phone
number, an email, a web address or rich text is the stored text, and a file or
an image is its name. A checkbox or a switch on a card carries its field's label.

### What a card shows under its title

A card follows the grid's own columns, the ones the table shows and in the same
order: the first money column is the amount at the card's lower right, the
object's status field, when a column shows it, is the chip, and the next three
other columns are the line under the title. To change a card, order the
columns. A hidden, masked or unreadable column is never on it, and the column
that titles the card is not repeated. A date, or a date and time, carries its
field's label on every card, since alone it does not say which date it is.

A grid that declares no columns takes its card from the object's
`highlightFields`, read the same way. An object that declares none of those
keeps the first two shown columns. A host may name the fields itself with
`cardFields`, as a related list does with the columns its relationship declares.

### Rows that open nothing

A host that owns the row click (`onRowClick`) and knows that it opens nothing
for these rows passes `rowOpensRecord={false}`. The grid then draws its
record-link cells (the first column, and any column authored `link: true`) as
plain text, with no anchor and no ARIA link semantics, and the row's right-click menu
offers no Open or Open in new tab; the row's actions stay. The row click still
reaches `onRowClick`, so anything else the host does with it is unchanged.
On a phone, where the grid draws each row as a card, the card draws no pointer
and no hover wash, and its "⋮" stays (objectstack#33548). Absent (or `true`),
every row is drawn as before. It is a host prop, not a
schema key: list metadata cannot set it. The console passes `false` for a view
authored `navigation: { mode: 'none' }` and for an object whose data API serves
no single-record read (objectstack#33317).

### A cell's own menu items

Right-clicking a data cell opens the row's context menu in two sections
(objectstack#36289). Above a separator, the cell's own items: **Copy**,
**Paste**, **Clear**, then **Change history** (below). Under it, the row's
items, unchanged: Open, Open in new tab and the row's actions. A right-click
off a data cell (the selection cell, the row's "⋮" cell) opens the row's
section only.

- **Copy** writes the cell's value to the clipboard, as Ctrl/Cmd+C on the
  selected cell does. A choice is copied by its label, a percent with its sign
  (`25%`), a date and time on the page's clock, and a lookup by the
  name its cell shows. A choice whose label would be read back as another option
  is copied by its value. A masked cell copies nothing, so it is unavailable there.
- **Paste** reads the clipboard and writes it into the cell as a paste on the
  selected cell does: the same conversion, the checks the cell's editor makes
  (required, length, range, the email and URL shape) and the same save. Text
  the column cannot read, or a value the checks refuse, is not saved and the
  cell says why. When the browser will not hand the clipboard over, the cell
  says so and names Ctrl/Cmd+V. It is offered on text, email,
  URL, phone, figures (a rating, a slider and a progress bar too), days and times,
  choices and yes/no, and unavailable on any other type: a lookup, a person, a
  file, rich text, a structured value such as an address.
- **Clear** empties the cell and saves it, as Backspace on the selected cell
  does. It is unavailable on a required field and on a yes/no field.
- Paste and Clear are unavailable on a cell the reader may not edit: a
  read-only or calculated field, a grid that is not editable, a record the
  reader may not update.

Pasted text is read by the rules the file import reads a cell with, apart from
the differences listed under the table:

| Field | Read | Not read |
|:--|:--|:--|
| Figures | `2300.5`, `2,300.50`, `$2,300.50`, `¥5,600`, `(500)` as minus 500 | `2.300,50`, `12 pcs` |
| Percent | `25%` and `25`, both 25% | `a quarter` |
| Date, date and time | `2027-01-07`, `2027/1/7`, `2027.1.7`, `20270107`, `2027年1月7日`, then `09:30` after any but `20270107` | `1/7/2027`, `7 Jan 2027`: which part is the month depends on the reader |
| Choice | an option by its value or its label, in the reader's language or as declared, in any case | a word that names no option |
| Several choices | options separated by a comma, `;` or `、` | a list with one word that names no option |
| Yes/no | `true`, `yes`, `1`, `是`, and `false`, `no`, `0`, `否` | any other word |
| Time | `9:00`, `09:00`, `09:00:30` | `9am`, `09:00Z` |

A cell differs from an imported file in these points:

- **A percent is in percentage points**, as the cell shows it: `25` and `25%` are
  25%, and `0.25` is 0.25%. The import stores the number the file holds, so a file
  for a field that stores a fraction holds `0.25`.
- **A day without a clock, in a date and time cell,** is midnight on the page's
  clock; the import takes it as midnight UTC. A date and time with a zone, in a
  date cell, is the day the page shows it on; the import takes the UTC day.
- **Read here and not by the import:** `2027.1.7`, `2027年1月7日` and `9:00`. A file
  needs `2027.01.07` and `09:00`, and takes a clock after the `-` and `/` forms
  only. A choice in double quotes, `"Berlin, Mitte"`, is one choice here.
- **Read by the import and not here:** a whole number past 9,007,199,254,740,991,
  and a date and time with a zone in a time cell.

`data-table` hands these to the host's `renderRowContextMenu` as
`context.cell` (`copy`, `paste`, `clear`, each absent where the table refuses
it), beside `context.column`. A grid that offers no row action and no
selection opens the menu for a cell only when the cell can be changed or has a
change history; otherwise the browser's own menu stays.

### A cell's change history

Right-clicking a cell of a field the object declares adds **Change history**
to the row's context menu, when the grid's data source can read activity
(`find`), the field's changes are recorded with their values
(`resolveFieldHistory` from `@objectstack/spec/data`) and the reader may read
the field. Choosing it opens
`@object-ui/plugin-detail`'s `FieldHistoryPopover` at that point: that
record's changes of that field, newest first, ten at a time, or **No changes
recorded** with who created the record. `data-table` names the cell's column to
the host's `renderRowContextMenu` as `context.column`.

### Inline Editing

Enable inline cell editing for quick updates:

```typescript
import type { ObjectGridBlockNode } from '@object-ui/types';
import type { ObjectGridProps } from '@objectstack/spec/ui';

const schema: ObjectGridBlockNode = {
  type: 'object-grid',
  properties: {
    objectName: 'users',
    columns: [
      { field: 'id', label: 'ID' },
      { field: 'name', label: 'Name' },
      { field: 'email', label: 'Email' },
      { field: 'status', label: 'Status', type: 'select' },
    ],
    editable: true,
  } satisfies ObjectGridProps,
};
```

`editable` is the only switch: it is a grid-level flag, and edits persist through
the host's data source (`dataSource.update`) with no callback to wire. A grid that
renders editable (`editable` set and the viewer allowed to edit the object) selects
a cell first, and each committed cell is saved on its own, with no "Save All"
(objectstack#36270). A grid that renders read-only keeps its click-to-open row.
`singleClickEdit` is retired: `@objectstack/spec` refuses it, and `os migrate meta`
deletes it from existing sources.

**Inline Editing Features:**
- **Select, then edit**: a click selects a cell; double-click, `Enter`, `F2` or
  typing opens its editor
- **Keyboard shortcuts**:
  - Press `Enter` while editing to save the cell
  - Press `Escape` to cancel editing
- **Per-field read-only**: which cells open is decided by the **field definition**,
  not by a column key — a field marked `readonly`, and computed/binary field types
  (formula, autonumber, file, …), never open an editor
  (`isFieldInlineEditable` in `src/inline-edit-options.ts`). There is no
  `editable` key on `ListColumn`.
- **Rich text edits in a panel**: a `markdown`, `html` or `richtext` cell opens
  the record form's text box in a panel under the cell (Enter is a new line,
  Ctrl/Cmd+Enter saves, Escape discards, a click outside saves); the cell keeps
  showing its value and the row its height.
- **Visual feedback**: the selected cell is ringed
- **Automatic focus**: the editor takes the caret, after the value, when editing
  begins

**Use Cases:**
- Quick data corrections
- Batch data entry
- Spreadsheet-like editing experience
- Real-time updates with backend synchronization

### Keyboard navigation

`keyboardNavigation` turns the grid's data cells into one roving Tab stop, on the
WAI-ARIA grid pattern (objectui#11068):

```json
{
  "type": "object-grid",
  "properties": {
    "objectName": "users",
    "columns": ["name", "email", "status"],
    "keyboardNavigation": true
  }
}
```

- **One Tab stop.** Tab reaches the cells once — on the cell that last held
  focus, or the first cell of the first row — and the next Tab moves past them.
  A widget a cell renders (the record link, a row's action menu, a selection
  checkbox) keeps its own Tab stop.
- **Arrow keys** move focus one cell; **Home** / **End** go to the first / last
  cell of the row, and **Ctrl+Home** / **Ctrl+End** to the first / last cell of
  the page. At an edge, focus stays put.
- **Editing.** On an editable grid, Enter still opens the focused cell, and an
  open cell's editor keeps every key. An edit ended with Enter or Escape hands
  focus back to its cell, so the arrows carry on from there.
- **Default.** Always on when the grid renders editable — the authored
  `editable` *and* the viewer's permission to update the object, the same value
  inline editing obeys — because that grid selects a cell first and moves the
  selection with these keys; `false` does not turn it off there
  (objectstack#36270). A read-only grid keeps every cell its own Tab stop unless
  you write `true`.
- While it is on, the table is exposed to assistive technology as a `grid`. A
  grouped grid navigates within each group's table; the mobile card layout has
  no cells and is unaffected.

### A range of cells

Drag, Shift+click or Shift+arrow selects a rectangle of the drawn rows and columns
(objectstack#45404). Ctrl/Cmd+C copies it as rows and columns a spreadsheet lines
up; a pasted value fills it, a pasted block goes in by position; Backspace clears
it. Cells that cannot take their value keep the one they have and are marked, one
message says how much changed and why the rest did not, and one Undo takes the whole
paste back. The grid writes through the data source's `updateRecords`, each record
with its own changes and version, or one `update` per record where the adapter has
none. A grid with `onRowSave` selects and copies a range only. The behaviour in
full: `content/docs/frontend/plugins/plugin-grid.mdx`, "A range of cells".

### Owning persistence: `onRowSave`

There is one editing model. Every grid that renders editable is select-first and
saves each committed cell on its own (objectstack#36270); the staged model it
replaced — click-to-edit, a pending-changes bar, "Save All" and the batch handler
`onBatchSave` — is retired (objectstack#35827), and so is the host's way back into
it, `cellSelection={false}`. `cellSelection` takes only `true` now: it asks for the
select-first model on a grid that renders read-only. An editable grid needs no prop:

```tsx
import { ObjectGrid, type ObjectGridComponentProps } from '@object-ui/plugin-grid';

declare const dataSource: NonNullable<ObjectGridComponentProps['dataSource']>;

export const ProductsGrid = () => (
  <ObjectGrid
    dataSource={dataSource}
    schema={{
      type: 'object-grid',
      objectName: 'products',
      columns: [
        { field: 'sku', label: 'SKU' },
        { field: 'name', label: 'Name' },
        { field: 'price', label: 'Price', type: 'currency', align: 'right' },
        { field: 'stock', label: 'Stock', type: 'number', align: 'right' },
      ],
      editable: true,
    }}
  />
);
```

Left alone, each committed cell is written through the host's data source. A React
host that needs to own persistence supplies `onRowSave` as a **component prop** — and
because it is a prop, it takes the adapter from the host's own scope rather than from
anything in the schema. It is called once per commit, with every edit that record
still holds:

```tsx
import type { ObjectGridComponentProps } from '@object-ui/plugin-grid';

type Persistence = Pick<ObjectGridComponentProps, 'onRowSave'>;

const persistence = (
  dataSource: NonNullable<ObjectGridComponentProps['dataSource']>,
): Persistence => ({
  onRowSave: async (rowIndex, changes, row) => {
    await dataSource.update('products', row.id, changes);
  },
});
```

**Upgrading from the staged model:** drop `cellSelection={false}`; move a batch
`onBatchSave(allChanges)` handler to a per-record `onRowSave(rowIndex, changes, row)`,
or drop it and let the grid write through its data source.

- **A commit made while its record is still saving** is sent once that save is
  over, also when the save is refused or the list has been left meanwhile.
- **A refused save keeps the edit**: the cell keeps what was typed and says the
  server's reason; the record's next commit sends it again together with the new
  cell, as one update.
- **A concurrent write is refused, not overwritten**: the default save sends the
  row's `updated_at` as `If-Match`, and an editable grid asks for that column even
  when no column shows it. A row someone else saved after it was read answers
  `409`, which opens the record page's conflict dialog (Reload latest, Overwrite
  anyway, Cancel).
- **An `onRowSave` of your own guards its write itself**: send the version of
  `startedOn ?? row` as `ifMatch`. The fourth argument, `startedOn`, is the row the
  edit began on, handed over only when the grid has read a newer one since. When that
  newer row is from a save of your own, send the version of `row`.
- **Each edit stays on its record**: edits are kept by the record's `id`, not by row
  position, so a re-read in a new order draws and saves every edit on the record it
  was typed on.

### Export

The toolbar's Export menu (offered when the schema declares `exportOptions`) and
the table's own CSV button (`operations.export: true`) are both offered only
while the object's resolved export verdict is open:
`isObjectExportOffered(objectSchema, effectiveApiOperations)` from
`@object-ui/core`, which is the object's `userActions.exportCsv` over its
`managedBy` default, ANDed with the caller's effective `export` API operation.
An object that sets `userActions.exportCsv: false` gets neither entry, in any
format; one that does not set it keeps them, since every `managedBy` bucket
defaults it on. `operations.export: false` on the schema closes them too. The
setting hides the entries and is not a permission: who may export is the
permission set's `allowExport`.

## TypeScript Support

The schema and column types come from `@object-ui/types`; this package exports the
*component* types. `ObjectGridSchema` types the component's `schema` prop — the
node as the grid reads it, after `SchemaRenderer` hoists an authored node's
`properties` bag onto it — so its keys sit flat here.

```typescript
import type { ObjectGridSchema, ListColumn } from '@object-ui/types';
import type { ObjectGridComponentProps } from '@object-ui/plugin-grid';

const nameColumn: ListColumn = {
  field: 'name',
  label: 'Full Name',
  sortable: true
};

const grid: ObjectGridSchema = {
  type: 'object-grid',
  objectName: 'users',
  columns: [nameColumn],
  pagination: { pageSize: 20 }
};

// Row callbacks are COMPONENT props, not schema keys.
const gridProps: ObjectGridComponentProps = {
  schema: grid,
  // TWO parameters (objectui#9357). The second is the modifier payload the grid
  // forwards from the DOM click — read `metaKey` / `ctrlKey` / `button` to
  // implement Cmd/Ctrl/middle-click yourself. It is optional in both
  // directions: a one-parameter handler like the one below stays valid.
  onRowClick: (record) => console.log('Row clicked:', record)
};

// The same prop, taking the payload:
const gridPropsWithModifiers: ObjectGridComponentProps = {
  schema: grid,
  onRowClick: (record, event) => {
    if (event?.metaKey || event?.ctrlKey || event?.button === 1) {
      window.open(`/users/${record.id}`, '_blank');
      return;
    }
    console.log('Row clicked:', record);
  }
};
```

`ObjectGridProps` is a deprecated alias of `ObjectGridComponentProps` and denotes the
same type; `@objectstack/spec/ui` owns the name `ObjectGridProps` for the *authored*
props document of the `object-grid` element (objectui#4650).

## Links

- 📚 [Documentation](https://objectstack.ai/docs/frontend/plugins/plugin-grid)
- 📦 [npm package](https://www.npmjs.com/package/@object-ui/plugin-grid)
- 📝 [Changelog](./CHANGELOG.md)
- 🐛 [Report an issue](https://github.com/objectstack-ai/objectui/issues)
- 🤝 [Contributing Guide](https://github.com/objectstack-ai/objectstack/blob/main/CONTRIBUTING.md)
- 🗺️ [Roadmap](https://github.com/objectstack-ai/objectstack/blob/main/ROADMAP.md)

## License

Apache-2.0 — see [LICENSE](./LICENSE).
