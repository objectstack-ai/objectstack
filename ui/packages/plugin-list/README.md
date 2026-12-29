# @object-ui/plugin-list

ListView plugin for ObjectUI - A unified view component with view type switching, filtering, sorting, and view configuration persistence.

## Features

- **View Type Switching**: Switch between Grid, Kanban, Gallery, Calendar,
  Timeline, Gantt, Map, Chart and Tree views
- **View Persistence**: Automatically saves user's view preference
- **Integrated Search**: Full-text search across records
- **Filtering**: Advanced filter UI (expandable filter panel)
- **Sorting**: Sort by any field, toggle ascending/descending
- **Flexible Configuration**: Configure available view types per object
- **Custom Templates**: Support for custom view options per view type

## Visual density defaults (renderer-only, metadata always wins)

The toolbar and cell renderers are tuned for low visual noise on dense tables:

- **Unified toolbar row**: view tabs (`schema.tabs`), user filters and tool
  buttons share a single bordered row. The previous stacked rows (`tabs` /
  `description` / `toolbar`) are collapsed into one separator line.
- **One View settings popover by default**: the list's settings sit in one
  **View settings** popover (objectstack#35878) — the view's name, its
  columns (drag to reorder, hide, add) and, each only where the host offers
  it, Layout (the visualization switcher), Group, Row height and Row color,
  with Save, Restore defaults and Export in its footer. The compact toolbar
  draws no Refresh button; Refresh is a wide-toolbar button.
  Its trigger counts the settings that differ from the view's own. Each
  control saves what its own toolbar button saves; the panel stores nothing
  of its own. A view that sets `compactToolbar: false` gets one toolbar
  button per control instead (objectui#12423).
- **Flat user-filter pills**: `userFilters` (dropdown mode, which a block
  without an `element` takes too) render as ghost
  text + count. Active state is shown via `text-foreground font-medium`
  rather than a filled / bordered pill. A field with `showCount` lists each
  option's record count over the whole filtered set, as if the field itself
  had no choice made. The counts are asked of the data source
  (`queryGroupHeaders`), never taken from the page on screen: while they load,
  when the read fails, over a source without that method, and on a
  multi-value field, no count is shown.
- **Quiet active state for tool buttons**: filter / group / sort / color /
  density / search no longer paint a `bg-primary/10 border` block when
  active — they switch to `text-foreground font-medium` and rely on the
  trailing count for emphasis.
- **Dot-style select/status cells (opt-in)**: the cell renderer supports
  `appearance: 'dot'` to render `● label` instead of a filled badge for
  high-density tables. **This is opt-in** — by default select/status
  cells render as filled badges in both list and detail views, keeping
  visual consistency across views. Set `appearance: 'dot'` on the field
  (or column) in metadata when you want the lighter style.

## Installation

```bash
pnpm add @object-ui/plugin-list
```

## Usage

### Basic Example

```tsx
import { ListView } from '@object-ui/plugin-list';

function ContactsView() {
  return (
    <ListView
      schema={{
        type: 'list-view',
        objectName: 'contacts',
        viewType: 'grid',
        columns: ['name', 'email', 'phone', 'company'],
        sort: [{ field: 'name', order: 'asc' }],
      }}
    />
  );
}
```

### Grouping Records (Airtable-style)

Group rows in grid/gallery views by one or more fields. Two equivalent shapes
are supported on the schema:

Spec-compliant: a structured `GroupingConfig` (multi-level, with per-field
options).

```tsx
import { ListView } from '@object-ui/plugin-list';

<ListView
  schema={{
    type: 'list-view',
    objectName: 'tasks',
    viewType: 'grid',
    columns: ['title', 'status', 'assignee'],
    grouping: {
      fields: [
        { field: 'status', order: 'asc', collapsed: false },
        { field: 'assignee', order: 'asc', collapsed: true },
      ],
    },
  }}
/>
```

Each entry may also carry `label`, a heading drawn beside every group's value,
and `nullLabel`, the name of the group with no value; each is a string or an
inline locale map. The grid's group headers, the gallery's section headers and
the kanban's swimlanes (which take the entry that names the swimlane field) all
draw them. Without them the grid shows the field's label and "Empty", the gallery
the value alone and "(empty)", and the kanban the value alone and "Uncategorized".

Shorthand: a single field name, the shape the visual view-config UI emits. It is
normalized internally into the `GroupingConfig` above — an alternative to the
block before it, never a second view rendered beside it.

```tsx
import { ListView } from '@object-ui/plugin-list';

<ListView
  schema={{
    type: 'list-view',
    objectName: 'tasks',
    viewType: 'grid',
    columns: ['title', 'status'],
    groupBy: 'status',
  }}
/>
```

When both are present, `grouping` wins. End users can also add or remove
grouping fields at runtime via the Group toolbar button. Every such edit, in
the Display panel's Group section or in the wide toolbar's Group panel
(Clear included), fires `onGroupingChange` with the spec `GroupingConfig`, or
with `undefined` when the grouping is cleared. A changed `schema.grouping` that
the list re-reads does not fire it: that value came from the host
(objectui#11860).

A grouped **grid** is grouped on the server: over a data source that answers
the group header query (`dataSource.queryGroupHeaders`), `ListView` hands the
grid its own fetch, and the group set, every group count and each group's
rows come from the query (see *Grouping is server-side* in the
`@object-ui/plugin-grid` README). A toolbar search is handed to that grid too,
with the view's `searchableFields`: the grid puts the term on the group header
query and on every group's row query, so only the groups holding matches are
shown and each count is its matching rows (objectui#11021). `ListView` sends no
row query of its own for that grid (objectstack#42687): its empty state, its
error panel and its busy marks follow what the grid tells it, and its Refresh
and `refreshTrigger` ask the grid's queries again. The csv / json file it writes
itself (a data source with no `exportDownload`) reads the view's window when the
reader exports.

Over a data source that declares no `queryGroupHeaders`, `ListView` does not
fetch a window and group it — every count would be a page slice, and groups
past the window would be missing. It shows an error naming
`queryGroupHeaders` in place of the grid instead, fetches no rows, and keeps
the toolbar, so removing the grouping there lifts it (objectui#10881). Rows
handed in whole (`data` as an array, or `{ provider: 'value', items }`) are
still grouped in the browser, exactly.

### With Multiple View Types

Each view type's configuration is a block of that name at the top level of the
schema: `kanban`, `calendar`, `gallery`, `timeline`, `gantt`, `map`, `chart`,
`tree`. Each block is `@objectstack/spec`'s own list-view block, and an unknown
key in it is refused by name.

```tsx
import { ListView } from '@object-ui/plugin-list';

<ListView
  schema={{
    type: 'list-view',
    objectName: 'deals',
    viewType: 'kanban',
    columns: ['name', 'amount', 'stage', 'close_date'],
    kanban: {
      groupByField: 'stage',
      columns: ['name', 'amount'],
      titleField: 'name',
    },
    calendar: {
      startDateField: 'close_date',
      titleField: 'name',
    },
    // A chart binds a semantic-layer dataset and selects its dimensions and
    // measures by name (ADR-0021).
    chart: {
      chartType: 'bar',
      dataset: 'deal_pipeline',
      dimensions: ['stage'],
      values: ['total_amount'],
    },
  }}
/>
```

A stored view may also carry the same blocks in a legacy `options` bag
(`options.kanban`, …), which the platform's view write door judges key by key
with the same block schemas. `ListView` reads it under the top-level block, which
wins per key. Author the top-level blocks.

### With Callbacks

```tsx
import { ListView } from '@object-ui/plugin-list';

<ListView
  schema={{
    type: 'list-view',
    objectName: 'tasks',
    columns: ['title', 'status', 'priority'],
  }}
  onViewChange={(view) => console.log('View changed to:', view)}
  onSearchChange={(search) => console.log('Search:', search)}
  onSortChange={(sort) => console.log('Sort:', sort)}
  onFilterChange={(filters) => console.log('Filters:', filters)}
  onGroupingChange={(grouping) => console.log('Grouping:', grouping)}
/>
```

### Host slot: `toolbarLeading`

A host can draw its own node at the start of the list toolbar row, before the
user-filter chips, with the `toolbarLeading` prop. The node sits in a
`min-w-0 flex-1` wrapper, so it gets the width the right-hand controls leave.
This is a React prop for the host app, not a schema key: list metadata cannot
set it. Without it the toolbar row is unchanged. The console uses it to put its
saved-view tabs on the same row as Filter, Sort, Display and Search.

```tsx
import { ListView } from '@object-ui/plugin-list';

function MyViewTabs() {
  return <nav aria-label="Views">…</nav>;
}

<ListView
  schema={{ type: 'list-view', objectName: 'tasks', columns: ['title', 'status'] }}
  toolbarLeading={<MyViewTabs />}
/>
```

### Host prop: `rowAdornment`

A host can draw a node beside each row's title in the grid with the
`rowAdornment` prop: a function called with the row record that returns a React
node, or `null` for none. The list hands it to the grid as the grid's own
`rowAdornment` (see `@object-ui/plugin-grid`), which places it in the cell of
the object's declared name field when a column shows it, else in the first
shown column. Only the grid is handed it: the board, calendar and the other
visualizations, and the compact posture, draw no title cell for it. This is a
React prop for the host app, not a schema key: list metadata cannot set it.
Without it every row is unchanged. The console uses it on Setup → Users on a
cloud-managed environment, to mark a user who holds no permission set beyond
the baseline.

### Host prop: `onEffectiveFilterChange`

A host that reads past the rows on show with the list's own scope passes
`onEffectiveFilterChange`. The list calls it with the filter it applies: the
view's `filter`, the Filter panel's conditions, the filter bar's choices and a
queue's conditions, ANDed exactly as its own read sends them as `$filter`
(`{ kind: 'filter', filter }`, `filter` `undefined` when nothing narrows the
list). It reports on every layout, a grid, a board or a calendar alike, unlike
`onFindParamsChange`, which a board answers with `null`. The search box is not
a filter and is not in it, nor is a calendar's date window. A filter the list
cannot lower (a malformed authored filter) is reported as
`{ kind: 'unlowerable' }`, never as no filter, so a host never widens its read
to every record. It is called once the object's definition has loaded and then
only when the filter changes by content; nothing is built while the prop is
absent. It is a React prop for the host app, not a schema key. The console's
list page passes it while its comments column is open (objectstack#39085), to
read the comment threads of the records the list scopes.

### Host prop: `rowOpensRecord`

A host whose `onRowClick` opens nothing for these rows passes
`rowOpensRecord={false}`. The list hands it to the view it draws, as that
view's own `rowOpensRecord`:

- the grid (see `@object-ui/plugin-grid`) draws its record-link cells as plain
  text and its row context menu offers no Open; on a phone its row cards draw no
  pointer and no hover wash;
- the gallery's cards draw no pointer and no hover lift;
- the board's cards (see `@object-ui/plugin-kanban`) draw no pointer; a card
  that cannot be dragged either is no control (no `button` role, no tab stop,
  no hover lift).

The click still reaches `onRowClick` on every face, and row and card actions
stay. No other view type is handed it. This is a React prop for the host app,
not a schema key: list metadata cannot set it. Without it every row and card is
unchanged. The console passes `false` for a view authored
`navigation: { mode: 'none' }` and for a list-only object (objectstack#33317,
objectstack#33548).

### Host prop: `viewDefaults`

A host that stores the user's own hidden fields or density and lays that
preference over `hiddenFields` / `rowHeight` in `schema` passes the view's own
values in `viewDefaults`. The Display control's trigger count and its "Reset to
view default" then compare these two settings against the view, not against
`schema`, and the reset writes the view's values back through the doors the
controls write through (`onHiddenFieldsChange`, `schema.onDensityChange`), so
the stored preference follows. This is a React prop for the host app, not a
schema key: list metadata cannot set it.

When it is passed, its members are the whole baseline: an absent `hiddenFields`
means the view hides nothing, and an absent `rowHeight` means the default
density. Without it nothing changes: `schema` is taken as the view's own. The
console passes it on the object list page, where it persists both settings per
user.

```tsx
import { ListView } from '@object-ui/plugin-list';

// The view hides `amount`; the user has since hidden `stage` as well.
<ListView
  schema={{ type: 'list-view', objectName: 'deals', hiddenFields: ['amount', 'stage'] }}
  viewDefaults={{ hiddenFields: ['amount'] }}
  onHiddenFieldsChange={(hidden) => console.log('Hidden:', hidden)}
/>
```

### Host props: the unsaved layout and row colour (`onRowColorChange`)

A host that keeps the reader's layout and row colour as an unsaved change
(the console's list draft) wires `onViewChange` and `onRowColorChange`.
`onRowColorChange` is called with the colour rule a pick in the toolbar's row
colour panel puts in force, or `null` for "none" (Clear, or the None entry);
it is called for a pick only, never at mount, for a reset or for a prop
change. The host lays the reader's choice into `schema.viewType` /
`schema.rowColor` when the list mounts again, and passes the view's own in
`viewDefaults.viewType` / `viewDefaults.rowColor`, so the Display control's
count and the `layout` / `rowColor` parts of `onPersonalizationChange` are
judged against the view. Like `viewDefaults.grouping`, each is read only when
its key is present. These are React props for the host app, not schema keys.

```tsx
import { ListView } from '@object-ui/plugin-list';

// The view colours nothing; the reader picked a colour by `stage`.
<ListView
  schema={{ type: 'list-view', objectName: 'deals', viewType: 'grid', rowColor: { field: 'stage' } }}
  viewDefaults={{ viewType: 'grid', rowColor: undefined }}
  onViewChange={(view) => console.log('Layout:', view)}
  onRowColorChange={(rowColor) => console.log('Row colour:', rowColor)}
/>
```

### Host props: `addedFields` and `onAddedFieldsChange`

A host that lets a reader add fields to their own list wires
`onAddedFieldsChange`. The Hide Fields popover (the toolbar's and the Display
panel's section) then lists, after the view's columns, every other field of the
object the reader may read and the definition does not mark `hidden`, unticked.
Ticking one calls `onAddedFieldsChange` with the whole new list of added names;
the host keeps it as the reader's own and appends those fields to
`schema.columns`, naming them in `addedFields`, so unticking an added column
takes it off the list instead of hiding it.

View settings → Add column also offers the fields of a record that a lookup
points at. The callback then hands over a dotted name, the lookup and the
related field: `account.industry`. It is not one of the object's own fields, so
do not look it up among them. Append it to `schema.columns` and name it in
`addedFields` like any other. The Hide Fields popover does not offer these
fields.

These are React props for the host app, not schema keys: list metadata cannot
set them. Without `onAddedFieldsChange` the popover lists the view's columns
alone. The console wires both on the object list page, where the added fields are
part of the list's unsaved draft: Save keeps them in a view, Discard drops them.

```tsx
import { ListView } from '@object-ui/plugin-list';

// The view declares `name` and `amount`; the reader has added `owner`.
<ListView
  schema={{ type: 'list-view', objectName: 'deals', columns: ['name', 'amount', 'owner'] }}
  addedFields={['owner']}
  onAddedFieldsChange={(added) => console.log('Added:', added)}
/>
```

When the related object no longer has such a field, a reader who holds
`manage_metadata` sees the column with "(field no longer exists)" after its
name, in its header and in the field lists, and can take it off. A reader the
server says does not hold it is shown no such column: the server leaves a field
they may not read out of the definition too, so the list cannot tell them which
of the two it is. Where the server reports no capabilities, the column stays,
empty and unmarked.

A host with a field picker of its own draws those related fields with
`useRelatedFieldGroups(groups, query, testId)`, the hook this list's picker uses:
it holds which lookups are open and what a search finds, and gives the button
that opens a lookup, the block under it and the heading over the search results.
The host draws the rows. `useRelatedFieldChoices` of `@object-ui/plugin-grid`
says which fields to offer.

### Filtering by a field of a related record

The filter panel offers the fields View settings → Add column offers for a
lookup, by the same rule: one hop over a lookup that holds one record, and only
fields the reader may read. It leaves out two kinds the server does not filter
by: a formula field, and every field of an object whose `enable` closes its
list. A formula field of the list's own object is left out as well; a condition
already held on one keeps its chip and can be removed.

The row the panel edits, and `onFilterChange` hands over, names the field by its
path: `{ field: 'account.industry', operator: 'in', value: ['technology'] }`.
The query sends the nested form the server reads,
`['account', '=', { industry: { $in: ['technology'] } }]`; a dotted name on the
wire is refused. A view's own filter is read in either spelling and shown in the
same words.

### A condition that compares two fields

A condition's `value` can name another field of the record,
`{ $field: 'on_order' }`. Its chip names both fields by their labels, "Left to
deliver: Greater than On order", in the view's own filter and in the reader's.
The panel shows the second field: the operator can change to another one that
compares two fields, "Compare with a value" takes the second field out, and the
condition can be removed. No control picks a second field.

"Is not", "does not contain" and "is empty" leave out the records whose lookup
is empty, so the panel says so and offers "Show only records with no Account" as
a condition of its own. A condition whose related field was deleted, or is
hidden from this reader, is marked and left out of the query, and the list says
so. Both cases read the same. When the server refuses a condition because the
related object is closed or its package is disabled, the list names the lookup
whose condition to remove. When it refuses one on a field of the list's own
object, a formula field in an old address or a stored view, the list names that
field, also where a card or a block only shows it. If the list also sorts, groups
or bounds its records by the field, it says that the query was refused. No
refusal of a field the object has offers a retry: the same query would be
refused again.

A password or secret field is offered "Is empty" and "Is not empty" only: the
server compares its value with nothing. A condition already held with another
operator keeps its chip and can be removed.

A column header's menu in the grid opens the panel on that column's field with
"Filter by this column", a related column's included, exactly where the panel
offers the field. It is there for the list's own columns too, and reads nothing
until it is picked.

`lowerRelatedConditions` in `@object-ui/core` is the function that turns the
paths into the nested form, for a host that builds its own query from the rows.

### Host props: `page` and `onPageChange`

A host that keeps the reader's page itself passes `page`, a whole number from
1 up. The page is then controlled: the list reads it on every render and keeps
no page of its own, and every move is a call to `onPageChange` that the host
answers by passing the new value back. The list still decides when the page
moves: the pager, back to page 1 when the object, filters, sort, search,
grouping, page size or view change, and to the last reachable page when a load
comes back empty past the end. A move to the page already shown calls nothing.
Only the paged grid reads it; the other views fetch one window and draw no
pager. These are React props for the host app, not schema keys. Without `page`
the list keeps its page itself and starts at 1, and `onPageChange` only reports
the move. The console keeps the page in the address, so Back from a record
opened as a full page and a copied link land on it. A reload opens page 1.

```tsx
import { useState } from 'react';
import { ListView } from '@object-ui/plugin-list';

function TaskList() {
  const [page, setPage] = useState(1);
  return (
    <ListView
      schema={{ type: 'list-view', objectName: 'tasks', columns: ['title', 'status'] }}
      page={page}
      onPageChange={setPage}
    />
  );
}
```

### The condition row for another host: `ListConditionsBlock`

A host that draws a child object's rows itself gets the list page's condition
row as `ListConditionsBlock` (objectstack#35892). The record page's related tab
is one: `@object-ui/plugin-detail` sits below this package, so it cannot import
the block, and the record page hands it in through `plugin-detail`'s
`RelatedListConditionsSlotContext`. It is the same `ConditionChipRow`,
`SortPanel` and `FilterPanel` with the same field lists, and no view switch,
view settings or search. It is a host element, not a registered node type: it is
controlled, and every input is a React prop.

```tsx
import { useState } from 'react';
import type { FilterBuilderRowGroup, SortItem } from '@object-ui/components';
import { ListConditionsBlock } from '@object-ui/plugin-list';

const NO_FILTER: FilterBuilderRowGroup = { id: 'root', logic: 'and', conditions: [] };

export function QuoteConditions({ quoteDefinition }: { quoteDefinition: { fields?: Record<string, unknown> } }) {
  const [sort, setSort] = useState<SortItem[]>([]);
  const [filterGroup, setFilterGroup] = useState<FilterBuilderRowGroup>(NO_FILTER);
  const [, setFilter] = useState<unknown[] | undefined>(undefined);
  const changed = sort.length > 0 || filterGroup.conditions.length > 0;
  const discard = () => { setSort([]); setFilterGroup(NO_FILTER); setFilter(undefined); };
  return (
    <ListConditionsBlock
      objectName="quote"
      objectDef={quoteDefinition}
      shownFields={['name', 'amount', 'status']}
      sort={sort}
      onSortChange={setSort}
      filters={filterGroup}
      onFiltersChange={(group, filterNode) => { setFilterGroup(group); setFilter(filterNode); }}
      onDiscard={changed ? discard : undefined}
    />
  );
}
```

`onFiltersChange` hands back the group the panels edit and the query node the
list page would send for it (`undefined` = no filter). **Discard**
(`ConditionDiscardButton`, the list page's own) is drawn at the row's end while
`onDiscard` is passed. Labels fold to icons when the row is narrow.

## Schema

The ListView component accepts a `ListViewSchema`, exported from
`@object-ui/types`. That type is derived from the package's zod schema — which
itself derives from `@objectstack/spec` — so it cannot drift from the protocol.
This page therefore annotates an example *against* the shipped type instead of
restating it as a second hand-written interface: every key below is re-checked
on every commit, and a shape the type stops accepting fails here rather than
misleading a reader.

```typescript
import type { ListViewSchema } from '@object-ui/types';

const view: ListViewSchema = {
  type: 'list-view',
  objectName: 'tasks',
  viewType: 'grid',
  // Spec-canonical column list. The legacy `fields` alias is still accepted on
  // input (stored view metadata carries it) and folded into `columns` by
  // `normalizeListViewSchema` — but nothing reads it, so emit `columns`.
  columns: ['title', 'status', 'assignee'],
  filters: [['status', '=', 'open']],
  sort: [{ field: 'title', order: 'asc' }],
  // One block per view type, at the top level. A grid has no block of its own:
  // its settings are the top-level keys above.
  kanban: { groupByField: 'status', columns: ['assignee'], titleField: 'title' },
  calendar: { startDateField: 'due_date', titleField: 'title' },
  chart: { chartType: 'bar', dataset: 'task_status', dimensions: ['status'], values: ['total_amount'] },
};

// `columns` also accepts ListColumn objects in place of the field-name strings.
const richColumns: ListViewSchema['columns'] = [
  { field: 'title', label: 'Title', width: 200 },
];

// The view-type vocabulary, written as a record keyed by the shipped union so
// this list cannot go stale: a value added to or removed from
// ListViewSchema['viewType'] fails this block.
const viewTypes: Record<NonNullable<ListViewSchema['viewType']>, string> = {
  grid: 'Rows and columns',
  kanban: 'Cards grouped into columns',
  gallery: 'Card grid',
  calendar: 'Records on a month / week calendar',
  timeline: 'Records bucketed on a date axis',
  gantt: 'Bars over a project timeline',
  map: 'Records at their geographic coordinates',
  chart: 'Aggregated bar / line / pie / area chart',
  tree: 'Hierarchical parent-child rows',
  timesheet: 'Editable row × weekday entry grid',
};

export { view, richColumns, viewTypes };
```

## Empty state

When the `grid` or `gallery` visualization has no record to show, the view
draws its `emptyState` (the spec's `EmptyState`): a Lucide `icon`, a `title`, a
`message` and one `link: { label, url }` the user follows, such as the how-to
page that explains what belongs in the list (objectui#12270). A member left out
keeps the localized default copy; `title`, `message` and the link's `label`
each take a string or an inline locale map, resolved against the display
locale.

The link is followed as a `type: 'url'` action through the action runner, so it
opens what such an action opens: an in-app path (`/…` or `./…`) in place, an
`http(s)://` address as the runner opens an external target, and `mailto:` in
place. The runner refuses anything else at the click and reports it. The link
is drawn beside the add-record action when the view's `addRecord` block offers
one; the two are separate, and either, both or neither may be drawn.

```typescript
import type { ListViewSchema } from '@object-ui/types';

const emptyTasks: ListViewSchema = {
  type: 'list-view',
  objectName: 'tasks',
  viewType: 'grid',
  columns: ['title'],
  emptyState: {
    title: 'No open tasks',
    message: 'Tasks assigned to you appear here.',
    icon: 'inbox',
    link: { label: 'How tasks are assigned', url: '/docs/tasks' },
  },
};

export { emptyTasks };
```

A list page (`interfaceConfig` of a `type: 'list'` page) may declare its own
`emptyState` of the same shape. The page's own block wins, whole, over the one
its source view declares, on every visualization; the source view's is the
fallback when the page declares none.

## Page size and fetch batch

A list view asks the server for one window of records. When
`pagination.pageSize` is not declared, what that window is depends on whether
the view pages:

- **The grid view pages on the server.** The window is one page, and the
  grid's pager turns it. Its size is the default `@objectstack/spec` declares
  for `pagination.pageSize`; the list reads it from the spec rather than
  keeping a number of its own.
- **Every other view does not page** — kanban, gallery and the rest. (A grouped
  grid asks for its own groups and pages each group's rows.) The window is one fetch batch of **100** records, and records
  past it are not reachable; the record-count bar says so when the batch comes
  back full. It is a fetch size, not a page size, so it does not follow the
  spec's display default.
- **The calendar view fetches the days it shows.** With a start date bound
  (`calendar.startDateField`), the window is the calendar's visible days on
  that field (and on `calendar.endDateField` when one is bound, so a span that
  runs into the month is fetched), plus the records with no start date, which
  the calendar lists as unscheduled. The list walks that window in steps of the
  same fetch batch of 100 until it is exhausted, so every record of the month
  is drawn, and stops at the platform's non-grid ceiling of 2,000 records with
  a note under the calendar naming both numbers. Moving to a month the fetched
  window does not cover fetches that month. The calendar reports the days it
  draws through its `onVisibleRangeChange` callback (objectui#12081).

A declared `pagination.pageSize` sizes the window on every view but the
calendar, as before. With no declared size, switching between the grid view and
another view changes the window, so the list fetches again.

## On a page — `data` and `type`

A `list-view` node on a page is written in `@objectstack/spec`'s list view
spelling: `data` says where its records come from, and `type` says which kind of
list it is. On a metadata page both sit in the node's `properties`. The node's
own `type` stays `list-view`, because it is the key the page renderer looks the
component up by:

```json
{
  "type": "list-view",
  "properties": {
    "data": { "provider": "object", "object": "deal" },
    "columns": ["name", "amount"],
    "kanban": { "groupByField": "stage" }
  }
}
```

That node draws a grid of `deal` records: without `properties.type` the list is
a grid, the spec's default kind. Add `"type": "kanban"` to the same `properties`
and it draws a kanban over `deal`, grouped by `stage`. A `type` that names no
kind this list draws is a grid too. `data` may also hand the list its rows
(`{ "provider": "value", "items": [...] }`).

A page node's own `objectName` and `viewType` are **not read**. The page
renderer removes them before the list sees the node, and logs one warning per key
naming what to write instead. A node that names its object only as `objectName`
therefore names no object, and the list draws a hint in its place: "No object
named: set data.object or dataSource.object." Converting page nodes stored in
the old spelling is the platform's job (an ADR-0087 conversion in
`@objectstack/spec`); this renderer does not read them back. `ListView`'s own
React props (the `ListViewSchema` examples above) are a separate surface and
still spell the two `objectName` and `viewType`.

`objectui validate` judges a page `list-view` node in this spelling. Its record
source is `properties.data` or a bound `dataSource.object`, and a node with
neither is refused at `properties.data`. `objectName` and `viewType` are refused
by name, on the node or in `properties`, each naming what to write instead
(`properties.data`, `properties.type`). A `properties.type` that names no kind a
list view draws is refused, and so is a list view prop such as `columns` written
on the node itself rather than in `properties`.

## On a page — `requiredPermissions`

One more key of the spec's list view row acts on a page `list-view` node. It
sits in `properties`:

```json
{
  "type": "list-view",
  "properties": {
    "data": { "provider": "object", "object": "deal" },
    "columns": ["name", "amount"],
    "requiredPermissions": ["sales.view_pipeline"]
  }
}
```

**`requiredPermissions`** names the capabilities the viewer must **all** hold,
the names permission sets grant through `systemPermissions`. It gates the node
the way it gates the record blocks (`record:details`, `record:highlights`,
`record:related_list`). A viewer missing one sees the notice "Insufficient
permissions to view list." (`role="status"`) in place of the list, and no
records are queried. An empty list, or no key, is no gate. A permission
provider that reports no capabilities at all leaves the list shown; the server
stays the authority. Only the page node reads this key: the object list page
draws `ListView` itself, and the server gates the views it serves.

`addRecord` draws an Add button. `position` places it: `"top"` (the toolbar),
`"bottom"` or `"both"`. `mode` and `formView` are not read.

The spec row declares `enabled` default `true` and `position` default
`"bottom"`. The renderer does not apply those defaults: it draws the button only
for an explicit `enabled: true`, and places an absent `position` at the top.
objectui#13099 owns that gap; until it lands, write both keys.

```json
{
  "type": "list-view",
  "properties": {
    "data": { "provider": "object", "object": "deal" },
    "addRecord": { "enabled": true, "position": "top" }
  }
}
```

On a page node the click calls the `onCreate` a `RelatedRecordActionsContext`
provider (`@object-ui/react`) serves for the listed object, resolved with
`{ objectName }` and no `relationshipField`. The console's page host serves the
create the object list's New opens: the record-form overlay, or the full-page
create route for an object whose `editMode` is `page`. With no such provider,
for a viewer who may not create, or for a create the object greys, the button
is not drawn, rather than drawn with no action. A host that passes `ListView`'s
own `onAddRecord` prop keeps it; the console's object list passes its header
New's create. `ListView` itself draws no Add button for a host that passes no
`onAddRecord`.

`sharing` does nothing on a page node yet: it draws a Share button with no
action, because the spec declares none for it. It is not a published input.

## Page binding — `dataSource` (referencing a saved view by name)

On a metadata page, a `list-view` component can also bind its data through the
spec's per-element data source (`PageComponentSchema.dataSource`,
`ElementDataSourceSchema`) instead of naming its object in `data` and inlining
the view's configuration. A bound `dataSource.object` outranks `data`:

```json
{
  "type": "list-view",
  "dataSource": { "object": "account", "view": "hot", "limit": 10 }
}
```

`view` names a **saved view** of that object — either one embedded in the object
definition (`listViews`) or one created in the UI (the metadata overlay an
adapter serves from `listViews()`). Its `columns`, `filter`, `sort`, page size
and view kind are applied to the render, so a page no longer has to keep a second
copy of a view's configuration in sync with the view itself. Both the short key
(`hot`) and the qualified id (`account.hot`) resolve.

**Precedence.** `dataSource.*` keys are authoritative — the author wrote them on
this placement, and they beat the component's own same-named key. Values that
come from the named view are a *baseline*: a key written on the component itself
is more specific than the view it points at, so the component's key wins
(an empty `columns: []` counts as "not authored"), and a kind written as
`properties.type` beats the view's kind. `filter` is the exception —
the spec calls `dataSource.filter` "additional filter criteria", so the
component's filter, the view's filter and the binding's filter all AND together.
A binding can narrow what the view selects, never widen it.

**An unresolvable `view` is an error, not an empty table.** If the named view
does not exist, the block renders a configuration error listing the object's
actual views, and issues no query. It deliberately does not fall back to the
object's default view: that would turn a typo into a silently *wider* answer on a
page that still looks like it works.

## Compact posture in a narrow page region — `compact`

`ListViewProps` has an optional host prop, `compact`. It is a React prop, not a
schema key: nothing in `@objectstack/spec` declares a posture, and an author
never writes one. The `list-view` page block sets it. It reads
`usePageRegionPosture()` from `@object-ui/components` and passes
`compact` when the answer is `'compact'`, which means the page region the block
sits in is narrower than half the page (an `aside` or `sidebar` rail beside
`main`).

With `compact`, the list draws:

- a header with the list's title (its `label`, else the object's label) and
  the record count;
- one row per record: the view's first visible column, with the second visible
  column muted on a line below; a click on a row opens the record the way a grid
  row does.

It does not draw the toolbar, the view tabs, the `#` row-number column, the
pager or the record-count bar.

The prop applies only to a paged grid, the view whose rows `ListView` fetches
a page of. A board, a calendar or a grouped grid keeps its own rendering. When
`compact` is absent (unknown widths, the object list page and every other host),
the list renders exactly as before; a wide region passes `capped` instead (below).

### "View all"

Under its rows the compact list draws a "View all" link (`list.viewAll`) to the
rest of the list. The host builds the destination: the `list-view` block asks
the host's `listHref` / `openList` on `RelatedRecordActionsContext`
(`@object-ui/react`) for the object it reads, naming the saved view the block
binds with `dataSource.view` when it binds one. Without a bound view the link
goes to the object's own list. The block's own `filter`, `columns` and `sort`
are never handed over, so they never reach the URL; the header count stays the
answer to what the block shows.

The link is a real anchor: a plain left click navigates in the app through
`openList`, and a modifier click (a new tab) follows the href. A host that
publishes no `listHref`, or answers `null`, gets no link. An empty list draws
no link either.

## Capped posture in a wide page region — `capped`

`ListViewProps` has a second posture prop, `capped`, a host prop for the same
reason `compact` is one. The `list-view` page block passes it when
`usePageRegionPosture()` answers `'full'`: the page region it sits in is half the
page or wider (`main`, a full-width region).

With `capped`, the list draws:

- its first rows only: the query's window (`$top`) is the authored
  `pagination.pageSize`, where a page block's `dataSource.limit` lands, and 5
  (`CAPPED_LIST_DEFAULT_LIMIT`) when none is stated;
- a short table of the view's first four visible columns
  (`CAPPED_LIST_MAX_COLUMNS`), fixed to the block's width, so the rest are
  dropped, not scrolled. A view with no declared columns draws the object's
  `highlightFields` led by its name field, else each record's display name;
- under the rows, a "View all N" link (`list.viewAllCount`) to the same
  destination as the compact list's "View all".

It does not draw the toolbar, the view tabs, the `#` row-number column, the
pager or the record-count bar. Like `compact`, it applies only to a paged grid;
`compact` wins when both are passed.

### The tab badge — `onTotalChange`

`onTotalChange(total)` is called with the number of records the list's query
matched each time a load settles with a different answer. The `list-view` page
block hands it the reporter `usePageTabCountReporter()` from
`@object-ui/components` returns inside a `page:tabs` panel, so the tab's badge
says how many records its list holds. `page:tabs` mounts a tab holding a list
block while it is inactive (hidden), so the badge is there before the tab is
opened; a tab with an authored `count` is not mounted early.

A host that mounts the block with its own `onTotalChange` hears the count as
well: the block calls both, so the dashboard drill (which hands the count to
the record page it opens, for its 「N of M」) and the tab badge each get it.

A list that declines its total (objectstack#39270) — an ungrouped grid with
no declared `pagination`, which loads as it scrolls, whose view declares
`showRecordCount: false` — never calls `onTotalChange`: it asks the server
for no count, and the rows it has loaded are not one. It calls
`onTotalDeclined()` instead, once per settled load, so a host that held a
count from an earlier view drops it (the console's record drawer and record
page then step through the loaded rows with no 「N / M」). The tab badge gets
no number.

### The query behind the rows — `onFindParamsChange`

`onFindParamsChange(findParams)` is called with the params of the read that
drew the rows `onRowsChange` reports (filter, sort, search, select and the
window) each time that query settles with a different answer. It is answered
where `onRowsChange` answers with rows, a paged grid that draws the rows it
fetched; any other kind answers `null`. A host re-issues it to read past the
page drawn: the dashboard drill reads the ids of its whole result with it, so
the record page it opens steps through every record the drill matched. A host
prop, never a schema key.

## Export

The Export entry (the wide toolbar's button and the Display panel's footer) is
offered when the view declares `exportOptions` and three things allow it: the
view's `allowExport` and `operations.export` are not `false`, and the object's
resolved export verdict is open. That verdict is
`isObjectExportOffered(objectDef, effectiveApiOperations)` from
`@object-ui/core`: the object's `userActions.exportCsv` over its
`managedBy` default, ANDed with the caller's effective `export` API operation.
An object that sets `userActions.exportCsv: false` therefore gets no Export
entry in any of its formats (CSV, XLSX, JSON); one that does not set it keeps
the entry, since every `managedBy` bucket defaults it on. The setting hides the
entry and is not a permission: who may export is the permission set's
`allowExport`. It covers the download of the object's data only: a Gantt view's
PNG and PDF export of the chart it draws is not gated by it.

### Host prop: `exportGrantLink`

A host that knows where the export right is given, and that this reader may give
it, passes `exportGrantLink={{ href, onClick }}`. Where the view offers a format
and only the caller's export grant is missing, the list then draws Export
disabled, with the reason and that link. A host that passes `toolbarTrailing`
draws the export itself, as described below, and reads the same link from
`state.export.grantLink`, whose `formats` is then empty. It never appears for an object or view that switched
export off, or for an object whose API serves no list. This is a React prop, not
a schema key; without it such a reader gets no Export entry. The console passes
Setup's permission sets to a user who may edit them.

### Host prop: `toolbarTrailing`

`toolbarTrailing(tools, state)` draws the toolbar's right end: `tools` is the
list's search, and `state.export` is the list's export door, `{ formats, run,
busy, error, grantLink? }`, absent where the reader is offered no export. From
the `sm` breakpoint up, the host draws that door and the View settings panel
offers no export of its own, so the toolbar holds one. Below `sm` the state
carries no door, and View settings keeps the export entries, as it does in a
list whose host passes no `toolbarTrailing`. The console's object page draws the
door as its Import / Export menu.

### Host prop: `fieldCreation`

A host whose reader may create a field of the listed object passes `fieldCreation`:
`label` and `note` for the fixed row that ends "Add column", `onStart()` asked when it
is pressed (`false` keeps the reader where they are), and `renderForm({ close })`, the
host's form, drawn in place of the column list. `atTableEnd` also draws a "+" after the
table's last column, which opens the same list, and `columnMarks` is what a column's
header carries after its label, by field name; such a column is also tinted. This is a React prop, not a schema key;
without it nothing is offered, and a phone's list never offers it.

### Host prop: `fieldEditing`

Beside it, `fieldEditing` ends the menu of a column's header with an entry that edits the
column's field: `label` and `note` for the entry, `offers(field)` for the columns it is on,
`onStart()` asked when it is pressed (`false` opens nothing), `closeLabel` for its close button, and `renderForm({ field, close })`,
the host's form, opened under the header. A phone's list never offers it.

## Sorting (and why relational columns are not offered)

The toolbar sort becomes a server `$orderby` on the **flat field name**, so the
sort key is whatever that field stores. For a relational field
(`lookup` / `master_detail` / `user` / `tree`) that is the foreign-key **id**,
while the column shows the related record's name — the rows would come back in
an order with no visible relation to the column ("sorting is broken", from the
user's side). The server cannot order by the related name without a join, and
`objectstack#4256` settled that it will not add one.

So the sort picker withholds relational fields and says so. To sort by a related
record's name, denormalize that name onto this object as a **stored field,
written when the source changes**, then sort by that field — the remedy the
server's own refusal prescribes, in the same words the sort panel's hint uses.

**Not a formula field.** A formula value is computed on read, so no driver
materializes a column behind it, and since `objectstack#6994` the server answers
a sort that names one with a hard `400 INVALID_SORT` (before that it degraded
silently: the rows came back in an arbitrary order under a `200`, `asc` and
`desc` identical). The picker withholds formula fields for the same reason
(`objectui#4243`), so there is no formula column here to sort "like any other
text column" — the column you sort is the stored one the denormalization writes.

A field the view's CURRENT sort already uses stays listed under both rules —
relational ones labelled `(by ID)` — so existing view metadata round-trips
instead of silently losing its sort, and a sort the server would refuse can
still be edited away in the picker that otherwise hides its field.

Column-header sorting inside the grid follows the **same two rules**, because a
header click is a server `$orderby` as well whenever the grid is showing one
window of a larger collection (`objectui#3106`) — not a client-side reorder of
the loaded rows. So on that path a relational or formula column carries no
clickable header either (`objectui#3950`); offering one would have been the same
illusion through a different control.

Where the sort really does stay in the browser — inline `data` — both kinds of
header stay live and order by the value the cell shows: the resolved label for
a relational column, the server-hydrated result for a formula one (see
`getSortValue` in `@object-ui/core`).

## View Persistence

The ListView automatically persists the user's view type preference in localStorage using the key `listview-{objectName}-view`.

## Links

- 📚 [Documentation](https://objectstack.ai/docs/frontend/plugins/plugin-list)
- 📦 [npm package](https://www.npmjs.com/package/@object-ui/plugin-list)
- 📝 [Changelog](./CHANGELOG.md)
- 🐛 [Report an issue](https://github.com/objectstack-ai/objectui/issues)
- 🤝 [Contributing Guide](https://github.com/objectstack-ai/objectstack/blob/main/CONTRIBUTING.md)
- 🗺️ [Roadmap](https://github.com/objectstack-ai/objectstack/blob/main/ROADMAP.md)

## License

Apache-2.0 — see [LICENSE](./LICENSE).
