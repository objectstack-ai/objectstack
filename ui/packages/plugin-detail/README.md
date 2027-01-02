# @object-ui/plugin-detail

DetailView plugin for ObjectUI - A comprehensive detail page component with field grouping, tabs, related lists, and action buttons.

## Features

- **Field Grouping/Sections**: Organize fields into logical sections with titles
- **Collapsible Sections**: Make sections collapsible to save space
- **Tab Navigation**: Organize content into tabs for better UX
- **Related Lists**: Display related records (e.g., contacts for an account) —
  authored as a `record:related_list` block, ⛔ not as a `detail-view` `related`
  array, which is retired (objectui#7997; see **RelatedList** below)
- **Action Buttons**: Edit, Delete, and custom action buttons
- **Readonly/Edit Mode**: Toggle between view and edit modes
- **Back Navigation**: Built-in back button with customizable behavior
- **Loading States**: Skeleton loading for async data
- **Custom Headers/Footers**: Flexible customization options

## Installation

```bash
pnpm add @object-ui/plugin-detail
```

## Usage

### Two ways to reach a data source

`detail-view` needs a data source to load a record, and there are two ways to
give it one. They are equivalent, and an explicit prop wins when both are
present:

```tsx
import { SchemaRenderer, SchemaRendererProvider } from '@object-ui/react';
import { DetailView } from '@object-ui/plugin-detail';
import type { DataSource } from '@object-ui/types';

declare const dataSource: DataSource;

// 1. Injected by an ancestor — the pattern the rest of the family uses, and the
//    one to reach for when a page renders several data-bound blocks.
const viaProvider = <SchemaRendererProvider dataSource={dataSource}>
  <SchemaRenderer schema={{ type: 'detail-view', objectName: 'account', resourceId: '42' }} />
</SchemaRendererProvider>;

// 2. Handed to one placement — what `<DetailView dataSource={…} />` has always
//    taken, and what the examples below use.
const viaProp = <DetailView schema={{ type: 'detail-view', objectName: 'account', resourceId: '42' }} dataSource={dataSource} />;
```

Route 1 is new as of objectui#5378: this block used to read the adapter from its
prop ONLY, while its siblings `object-grid` and `object-form` read it from
context only, so a page could satisfy one of them or the other and never both.
Nothing that worked before changed — route 2 is unaffected — and a block that
resolves neither now renders a **No data source resolved** panel naming itself
and the object it was about to read, instead of an empty shell.

Note the record id is `resourceId` here. `object-form`'s is `recordId`; the two
blocks do not share that key.

### The provenance footer belongs to the record page

`RecordMetaFooter` is the one-line "Created … Updated …" summary of a record's
audit fields. A standalone `DetailView` draws it under its body. On a
`type: 'record'` page the footer is the PAGE's: the page host draws it once for
the record, whatever the number of `record:details` nodes the page carries, and a
`record:details` node that reads the page's record draws none of its own. So a
page with two nodes shows the line once, and a node whose sections are all
hidden draws nothing. The console's record page (`RecordDetailView` in
`@object-ui/app-shell`) draws it at the page foot.

A host that mounts `RecordContextProvider` itself renders `RecordMetaFooter`
once, where its page ends, with the record as `data` and the object definition
as `objectSchema`. A host that draws a highlight strip also passes
`drawnHighlightFields`, the fields that strip actually draws: the meta line
leaves the owner out only when that list carries `owner_id`, so a shorter strip
(a phone's record header) never hides the owner from both places. Without it,
the footer takes the object's declared `highlightFields` as the strip. An object
that declares `owner_id` with `hidden: true` has no owner in the footer. A `record:details` node with a `dataSource` binding (below)
shows a record the page does not, so it keeps its own footer.

### Record blocks without a record page (`dataSource`)

`record:details`, `record:highlights` and `record:quick_actions` show the record
their record context carries: on a `type: 'record'` page, the page's record. On
any other page, the spec's per-element `dataSource` binding supplies it — the
block reads the FIRST row of the bound set by the binding's `sort`, under the
caller's own identity:

```json
{
  "type": "record:highlights",
  "properties": { "fields": ["name", "environment_type"] },
  "dataSource": { "object": "sys_environment", "sort": [{ "field": "created_at", "order": "desc" }], "limit": 1 }
}
```

No row draws the block's authored `emptyState` when it declares one, and its
no-record state when it does not. `record:quick_actions` runs the object's
declared actions against the bound row's id. The binding resolves as on
every bound block (a named `view`, an AND-combined `filter`, its `sort`), and the
row is re-read when a write to its object is announced. Declare `limit: 1`:
`objectui validate` warns on a record block whose binding does not. See
[**Per-element data binding on a page**](https://objectstack.ai/docs/frontend/data-source#per-element-data-binding-on-a-page-datasource)
in the data-source guide. `record:related_list`'s `dataSource` is
different: it binds the rows the list shows.

`emptyState` is the spec's empty-state shape, the one `object-grid` takes:
`{ title, message, icon, link }`. It goes in `properties`, beside the block's
other keys:

```json
{
  "type": "record:details",
  "properties": {
    "fields": ["region"],
    "emptyState": {
      "title": "No production environment",
      "message": "Create one from the environments page.",
      "icon": "server",
      "link": { "label": "Open environments", "url": "/environments" }
    }
  },
  "dataSource": { "object": "sys_environment", "limit": 1 }
}
```

It is drawn in the block's place only when the binding's read settles with no
row. A read the server refuses as forbidden counts as no row. It is not drawn
while the read loads, in place of the error a failed read shows, when a row is
there, or on a block with no `dataSource`. `icon` is a Lucide name. `title` and
`message` are plain strings or inline locale maps, resolved against the display
locale. `link` is followed as a `url` action. Leave `title` out and the heading
reads "Record not found". Leave `emptyState` out and the block keeps its own
no-record state: "Record not found" on `record:details`, nothing on
`record:highlights`, and the empty bar on `record:quick_actions`.

A related list's PARENT record has a binding of its own, `parentDataSource` in
its `properties` (the spec row's member). It is read by the same one-record
rule — the first row by `sort`, re-read when its object is written — and the
list draws that record's children:

```json
{
  "type": "record:related_list",
  "properties": {
    "objectName": "sys_member",
    "relationshipField": "environment_id",
    "parentDataSource": { "object": "sys_environment", "sort": [{ "field": "created_at", "order": "desc" }], "limit": 1 }
  }
}
```

No row draws a notice in the block's place, never an empty list. Without the
key, the parent is the record page's record.

### A section heading that counts a field's values (`count`)

A `record:details` section can show how many values a multi-value field holds
on the current record. `count.field` names the field, and the heading writes the
`{{ count }}` hole where the number goes (`@objectstack/spec` 18,
`RecordDetailsProps.sections[].count`):

```json
{
  "type": "record:details",
  "properties": {
    "sections": [
      {
        "name": "tagging",
        "label": "{{ count }} tags",
        "count": { "field": "tags" },
        "fields": ["tags"],
        "collapsible": true,
        "defaultCollapsed": true
      }
    ]
  }
}
```

With three tags selected the heading reads `3 tags`, collapsed or not. An absent
or empty value counts 0, and a field the viewer may not read counts as absent.
The hole is filled after the heading is translated, so each locale of an inline
label map and a translated `objects.<object>._sections.<name>.label` write the
same `{{ count }}`. `count` changes the heading only: with `hideEmpty` on (the
default), a section whose fields are all empty is still absent. The spec refuses
`count` beside `group`, on a section without `label`, and on a label with no
hole. A section without `count` prints its heading as written.

### Empty fields and empty sections (`hideEmpty`)

A section that still has a filled field and enough empty ones folds the empty
rows behind a **Show N empty fields** row; the reader can reveal them and fold
them back. No authored value changes this.

A section whose fields are ALL empty is decided by `hideEmpty`. On
`record:details` it defaults to on, and such a section renders nothing at all.
`hideEmpty: false` keeps it, which a brand-new record needs:

```json
{ "group": "narrative", "hideEmpty": false }
```

In read-only mode a kept all-empty section draws its heading plus one
**Show N empty fields** row, the same fold a partly-filled section uses, and
not one placeholder row per field. In edit mode it draws every field as an
editable row. On `detail-view` and the `detail-section` node no default is
resolved, so an omitted key keeps the section the same way, and only `true`
hides it.

A `record:details` body, on an authored record page as on the default one,
does not give each kept all-empty section a card of its own: it names them all
in ONE line that closes the body — **Deal Narrative · Notes & Next Steps · 2
empty sections · Expand** — and expanding that line draws each in its place as
above. Sections with a value draw as before, their own **Show N empty fields**
row included.

Elsewhere (`detail-view`), when every section of a body is empty and at least
two are kept, the body draws ONE **Show N empty fields** row for all of them.
Revealing it draws each section folded on its own.

Neither fold applies in edit mode, which draws every section, nor on a print
page, where every declared row prints, empty ones included, with no toggle.

`record:details` leaves out the field the page heading shows as the record's
title, so a reader sees it once. While the record is edited in place that field
is an input where the layout puts it, for a reader who may edit it. A title that
cannot be edited there (no write grant, read-only, an auto-number, a formula)
stays in the heading only, and so does one the page hides with `hideFields`; one
the `record:highlights` strip holds is edited in the strip.

### Basic Example

```tsx
import { DetailView } from '@object-ui/plugin-detail';

function ContactDetail() {
  return (
    <DetailView
      schema={{
        type: 'detail-view',
        title: 'Contact Details',
        data: {
          name: 'John Doe',
          email: 'john@example.com',
          phone: '+1234567890',
          company: 'Acme Corp',
        },
        fields: [
          { name: 'name', label: 'Full Name' },
          { name: 'email', label: 'Email' },
          { name: 'phone', label: 'Phone' },
          { name: 'company', label: 'Company' },
        ],
        showBack: true,
        showEdit: true,
        showDelete: true,
      }}
    />
  );
}
```

### With Sections

```tsx
import { DetailView } from '@object-ui/plugin-detail';

declare const accountData: Record<string, unknown>;

const accountDetail = <DetailView
  schema={{
    type: 'detail-view',
    title: 'Account Details',
    sections: [
      {
        title: 'Basic Information',
        icon: '📋',
        fields: [
          { name: 'name', label: 'Account Name' },
          { name: 'industry', label: 'Industry' },
          { name: 'website', label: 'Website' },
        ],
        columns: 2,
      },
      {
        title: 'Address',
        collapsible: true,
        defaultCollapsed: false,
        fields: [
          { name: 'street', label: 'Street' },
          { name: 'city', label: 'City' },
          { name: 'state', label: 'State' },
          { name: 'zipcode', label: 'Zip Code' },
        ],
        columns: 2,
      },
    ],
    data: accountData,
  }}
/>;
```

### With Tabs

```tsx
import { DetailView } from '@object-ui/plugin-detail';

declare const navigate: (url: string) => void;
declare const deleteAccount: (id: string) => void;

const accountDetail = <DetailView
  schema={{
    type: 'detail-view',
    title: 'Account: Acme Corp',
    objectName: 'accounts',
    resourceId: '12345',
    fields: [
      { name: 'name', label: 'Account Name' },
      { name: 'industry', label: 'Industry' },
    ],
    tabs: [
      {
        key: 'details',
        label: 'Details',
        icon: '📄',
        content: {
          type: 'detail-section',
          fields: [
            { name: 'description', label: 'Description' },
            { name: 'employees', label: 'Employee Count' },
          ],
        },
      },
      {
        key: 'activity',
        label: 'Activity',
        badge: '12',
        // `record:activity` — the registered Activity Timeline block. Reachable
        // under that exact key and no other; see the note below the block.
        // Its inputs go in `properties`, as the spec declares them.
        content: {
          type: 'record:activity',
          properties: { limit: 20, showCompleted: false },
        },
      },
    ],
    showEdit: true,
    showDelete: true,
  }}
  onEdit={() => navigate('/accounts/12345/edit')}
  onDelete={() => deleteAccount('12345')}
  onBack={() => navigate('/accounts')}
/>;
```

A tab's `content` is an **SDUI node**, not a private vocabulary: `DetailTabs`
renders it with `<SchemaRenderer schema={toRenderableSchema(tab.content)} />`,
so `content.type` is resolved by the component registry and an unregistered
name paints the `Unknown component type` panel (**OBJUI-001**) instead of a
component. Author only types this repository registers.

Two things about the Activity tab above are worth copying rather than guessing
(objectui#8114 — it previously taught `type: 'activity-timeline'`, which
nothing registers):

- **The key is `record:activity`, with the namespace spelled out.** The
  registration in `src/index.tsx` passes the bare name under
  `{ namespace: 'record', skipFallback: true }`, and `skipFallback` is what
  stops the bare name from also being claimed globally — so `record:activity`
  resolves and `activity` resolves to nothing. `activity` is additionally a tab
  **key** in the example above; the two are unrelated.
- **The node declares the feed's filters, not the feed.** Its inputs (`limit`,
  `showCompleted`, `types`, `filterMode`, …) go in its `properties` bag, and
  the block finds its own feed: a mounted discussion context, or a self-fetch
  from `sys_activity` scoped to the record `useRecordContext` binds. Both need
  a record host; a bare `<DetailView>` like the one above mounts neither, so
  there the tab draws the block's empty state ("No activity recorded"). Under
  a record host, such as the console's record page, the same node draws that
  record's activity. `items` (with its `loading` flag) is the host's feed
  slot, not a key of this node: `@object-ui/types` refuses it by name, and
  `data` is not a key this block reads.

See **The `record:activity` block** in the plugin-detail guide for its declared
inputs (`types`, `limit`, `filterMode`, `showCompleted`, …).

## Schema

The DetailView component accepts a `DetailViewSchema`, declared in
`@object-ui/types`. Import it rather than re-typing it — every key below is
checked against that declaration, so this example cannot drift from the package:

```typescript
import type { DetailViewSchema } from '@object-ui/types';

const schema: DetailViewSchema = {
  type: 'detail-view',
  title: 'Account Details',
  objectName: 'accounts',
  resourceId: '12345',
  api: '/api/accounts/12345',
  data: undefined,
  // Field name whose value becomes the header title; `title` is the fallback.
  primaryField: 'name',
  // Field values rendered as badges beside the header title.
  summaryFields: ['industry', 'website'],
  layout: 'vertical',
  columns: 2,
  // See the examples above for the shapes these three carry.
  sections: [],
  fields: [],
  tabs: [],
  actions: [],
  // The view's own heading (title, follow-star, copy-id chip); drawn unless
  // `false`. `record:details` sets it from its own `showHeader`.
  showHeader: true,
  showBack: true,
  backUrl: '/accounts',
  showEdit: true,
  editUrl: '/accounts/12345/edit',
  showDelete: true,
  deleteConfirmation: 'Delete this account?',
  loading: false,
  header: { type: 'text', label: 'Custom header' },
  footer: { type: 'text', label: 'Custom footer' },
};
```

### `summaryFields` and non-scalar values

A summary chip is a single-line pill, and it formats `currency`, `date`,
`datetime`, `percent` and the option families itself. Any other value it can
render as text it renders as text.

A **`percent`** chip is formatted by `@object-ui/fields`' `formatPercent` — the
same call the list cell makes — so one stored value reads the same beside the H1
as it does in a list: scaled at the storage the field declares (the spec's
`percentScaleOf`: a fraction unless the field declares a `max` above 1, read
through `percentCellScale` in `@object-ui/fields`, never guessed from the
value), rounded to the width `resolveFieldScale` (`@objectstack/spec/data`)
resolves for the field — its declared `scale`, or the protocol's own width for
a percent that declares none, which every percent face reads (objectui#9843) —
and rendered through the display locale's own percent affix rather than an
appended sign. A stored `1234.5` on a field declaring `max: 100` therefore
reads `1,235%` in an `en` session, and a stored `1` on a field declaring no
`max` reads `100%`; both carry the locale's own affix and marks elsewhere. Which stored values that convention moves, and
what each reads in both places, is re-derived by
`src/__tests__/summaryChip.percentConvention-9167.test.tsx` rather than listed
here. The chip's bar keeps the unrounded magnitude, as the list cell's bar does.

An **object** value — an expanded lookup payload, an address, a location, a
file — is drawn by that field's own cell renderer, so the chip shows what the
same value shows everywhere else on the page: the referenced record's name, the
formatted postal line, the coordinates, the file name.

Fifteen field kinds are the exception, because their renderer does not fit a
pill: the option families draw a badge (which would nest inside the chip's own),
`user` draws an avatar, `image` / `avatar` / `signature` draw an image and no
text at all, and `boolean` / `toggle` / `date` / `datetime` / `repeater` draw a
"No value" face for a value the chip only exists because the page called
filled. Those keep a text chip, carrying `@object-ui/fields`' shared value
coercion — the record's name where the object has one, and `[Object]` where it
does not. The set and the measurement behind it are
`src/summaryChipRenderers.ts`.

## Components

### RecordDetailPanel

The record overlay's **payload**, with no shell of its own: one
`InlineEditProvider` session wrapping `DetailView` plus the record-level
`InlineEditSaveBar`, and the `objectSchema` → typed-field derivation that feeds
them.

Every list-type renderer (`ObjectGrid`, `ObjectTree`, `ObjectGantt`,
`ObjectKanban`, `ObjectCalendar`, and since objectui#13458 `ListView`,
`ObjectGallery`, `ObjectMap`, `ObjectTimeline`) mounts this component through
`NavigationOverlay` from `@object-ui/components`, so an authored
`navigation.mode: 'drawer'` means the same thing on every view type
(objectui#9299; `modal`, `split` and `popover` were retired by
objectstack#26677). ⛔ Do not re-wrap it in a shell of
your own — that is exactly the fork this component exists to remove.

```tsx
import { NavigationOverlay } from '@object-ui/components';
import { RecordDetailPanel } from '@object-ui/plugin-detail';
import { useNavigationOverlay } from '@object-ui/react';
import type { DataSource } from '@object-ui/types';

declare const dataSource: DataSource;
declare const objectSchema: { fields?: Record<string, unknown> };
declare function saveField(field: string, value: unknown): Promise<void>;
declare function deleteRecord(): Promise<void>;

function ContactsOverlay() {
  const navigation = useNavigationOverlay({
    navigation: { mode: 'drawer' },
    objectName: 'contacts',
  });

  return (
    <NavigationOverlay
      {...navigation}
      title="Record Detail"
    >
      {(record) => (
        <RecordDetailPanel
          record={record}
          objectName="contacts"
          recordId={String(record.id)}
          dataSource={dataSource}
          objectSchema={objectSchema}
          onFieldSave={saveField}
          onDelete={deleteRecord}
          onClose={navigation.close}
        />
      )}
    </NavigationOverlay>
  );
}
```

Omit `onFieldSave` for a strictly read-only panel; omit `onDelete` for no
delete action.

**Capability is handler presence, not a boolean.** A caller that omits
`onFieldSave` gets a read-only panel and one that omits `onDelete` gets no
delete action — which is what lets a row locked through a renderer's `lockField`
open read-only without the panel knowing what a lock is.

**…and a handler is a wiring, not a grant.** The inline edit is the `recordEdit`
row of the affordance-to-grant map in `@object-ui/core` (objectui#12082), the row
the record page reads for the same in-place edit: the object's policy (read off
the `objectSchema` you pass), the effective API operation set and the caller's
**update** grant. When it is closed the panel opens no inline-edit session, as if
`onFieldSave` were absent; each field still asks its own field question. The
delete action is `DetailView`'s own `recordDelete` read. With no permission
provider mounted both read open.

`RECORD_OVERLAY_DEFAULT_WIDTH` is exported alongside it and is the single code
home of the default overlay width repo-wide. ⛔ Do not re-spell the literal at a
call site.

### RecordDetailDrawer

The same payload in the drawer shell — a published convenience wrapper that
delegates to `NavigationOverlay` in `mode="drawer"`. It no longer owns a
`Sheet`, a drag-resize implementation, or a chrome header of its own
(objectui#9299).

A width a user had already dragged is persisted by the shell under
`ov:drawer-width:<objectName>`; a width left by the retired implementation under
`objectui.drawerWidth.<objectName>` is read once, moved forward and removed, so
existing widths carry over rather than reset.

### DetailSection

Renders a group of fields with optional collapsing.

### DetailTabs

Tab navigation for organizing content into different views.

### RelatedList

Displays related records in list, grid, or table format.

> **Retired: `DetailViewSchema.related`** (objectui#7997, ADR-0049
> enforce-or-remove). Author a `record:related_list` block instead.
>
> Until objectui#7997 a `detail-view` node could carry its own `related` array,
> and this README taught it. That array is retired under ADR-0049
> enforce-or-remove (maintainer ruling 2026-09-10). It was a second entry to a
> capability `@objectstack/spec` already governs — the protocol declares no
> `DetailView` schema at all — so it mirrored nothing and drifted from the
> renderer it fed: it typed `columns` as `TableColumn` objects while the
> renderer also accepted bare field names. Authoring it is now **refused by
> name** on both the TypeScript and the JSON face, ⛔ not silently ignored.
>
> Nothing about the rendered result changed: both entries always went through
> the `RelatedList` component documented here. Only the second door closed.
>
> ```tsx
> import { SchemaRenderer } from '@object-ui/react';
>
> const contacts = (
>   <SchemaRenderer
>     schema={{
>       type: 'record:related_list',
>       properties: {
>         objectName: 'contact',
>         relationshipField: 'account_id',
>         title: 'Contacts',
>         columns: ['name', 'email', 'phone'],
>       },
>     }}
>   />
> );
> ```
>
> ⚠️ `columns` is an array of **field-name strings**, which is what the protocol
> declares (`RecordRelatedListProps.columns`). The header comes from the related
> object's field `label` and the cell from the field's type, so a label rename
> reaches the list for free — the hand-spelled `{ accessorKey, header }` form the
> retired array taught froze both. `relationshipField` names the field on the
> related object pointing back at this record, and replaces the retired form's
> `api` endpoint.
>
> ⚠️ The block reads the parent record from the record page's `RecordContext`,
> so author it on a record page. Placed anywhere it cannot resolve a parent id
> it scopes to nothing and renders an empty list — which is also what the
> retired `related` form did whenever it declared `api` without a
> `referenceField`.


Related lists are **paged by default**: the `record:related_list` renderer
applies the spec default `limit` of **5** when the node doesn't declare one
(`@objectstack/spec` `RecordRelatedListProps.limit`, "Number of records to
display initially"), so a child collection of any size renders as pages with
Previous/Next controls instead of one flat dump. On the auto-fetch path the
component asks the server for **one page at a time** (`$top`/`$skip`) and
reads the collection size from `QueryResult.total` (falling back to a
`hasMore` estimate), so large child tables never ship wholesale to the
browser. A user column sort becomes a server `$orderby` (ordering stays
global across pages), and the node's `sort` prop seeds the initial order.
Because that `$orderby` names a flat field, two kinds of column cannot survive
the trip. A **relational column** (`lookup` / `master_detail` / `user` / `tree`)
would order the collection by the stored foreign-key id while its cells show
related-record names (`objectui#3096`); a **`formula` column** has no
materialized column to order by at all — silently unordered rows under a `200`
before `objectstack#6994`, a `400 INVALID_SORT` after it (`objectui#3950`). So on
the windowed path neither offers a sort affordance, at either of this card's two
sort entry points: the embedded table's column headers, and the button row a
`list` card keeps because it has no headers. In client mode the sort key is the
value the cell shows — the label this list already resolved, the formula result
the server hydrated — so the affordance stays and orders by that.
Passing `data` directly keeps the historical client-side slicing, and typing
in the opt-in filter box temporarily falls back to the full-fetch client
pipeline (the contains-filter sweeps the columns the list shows, which no
generic server filter can express).

A `password` / `secret` column draws `••••••`, and the list flags it
`masked` on the table it renders (objectui#10657), so the table never copies it
on Ctrl+C / Cmd+C, shows it as a tooltip, sorts by it from its header, or sizes
it by its value. The rule is `isMaskedFieldType()` from `@object-ui/fields`,
read over the column's authored `type` and the object's field type, so an
authored `type: 'text'` over a `secret` field keeps the flag. While the object
definition is still loading, or after its read failed, the list cannot tell
which columns are masked, so it flags every one and draws every cell it would
draw from that definition as the mask, never as text; it keeps doing so when
the read failed (objectui#10657). A column with a `cell` of your own draws what
your `cell` returns.

The list's own filter box and sort read the same flag (objectui#10728). The
opt-in filter box matches a term against the columns the list shows that are
not masked, so a masked value, and a field no column shows, never keeps a row.
A masked column gets no sort button on a `list` card, and a sort by it is
refused (including one the embedded table asks for, which a server-paged list
would send as `$orderby`). In a list that sorts in the browser, a sort set on a
column before it was flagged also stops ordering the rows. While the definition
is loading, or after its read failed, every column is flagged: the filter box
keeps no row and no sort button is offered. Not covered: on a server-paged
list, an authored `sort` naming a masked field is still sent to the server as
`$orderby`, and so is a sort the user set on a column before that column was
flagged, with each page the list fetches, until the user sorts by another
column. The column is flagged after the sort only when the `columns` or the
object of a list already on screen change; `record:related_list` sets both
once per block.

A list that authors `columns` sends a **`$select` projection** on its
auto-fetch (`objectui#10186`), the one `ListView` and `ObjectGrid` already send
(`objectui#6898`). It asks for the authored columns that pass the same gates the
column layer draws through (redaction, the parent key, field-level security),
plus `id`, the `$expand` roots, and, once the child schema has loaded, the
fields the row predicates read (the child object's `userActions` Edit/Delete
overrides, its actions, and the host's row actions), plus the mobile card
gallery's cover field when declared and readable. A column the principal
cannot read is dropped once the permission answer has loaded; a request sent
before that answer can still carry it, the same deferral `ObjectGrid` has.
If every authored column is denied, the list asks for `id` and its predicate
operands, not for everything. On a backend that honours `$select`, rows then
carry only the projected fields, so the opt-in filter box above sweeps those.
A list **without** authored `columns` derives them from `highlightFields` or
the field walk, and both choose by the emptiness of the rows fetched. That list sends no projection, and its column layer alone keeps a
denied field off screen. Against ObjectStack's server the projection is defence
in depth, because the server already strips denied fields from every row.

The node's `filter` (spec `RecordRelatedListProps.filter`, "additional filter
criteria") narrows the list beyond the parent relationship: it is
**AND-combined** with the parent-relationship condition, never substituted for
it, so a related list stays scoped to the record it appears on and an additional
criterion can only ever narrow that set. That condition is **not one fixed
spelling** — it is compiled to match the relationship field's ARITY on the
child object (`objectui#7299`). A single-valued relationship gets the equality
form `{ [relationshipField]: parentId }`; a multi-valued one gets the membership
form `{ [relationshipField]: { $contains: parentId } }`, because the stored
value is an array of ids and equality would ask whether the whole array *is* one
id. The arity verdict is `@objectstack/spec/data`'s own `isMultiValueField`,
never a rule this package keeps locally. Authors write `filter` in the spec's own
vocabulary (`[{ field, operator, value }]`); a `dataSource` binding's composed
filter (component AND saved view AND binding) lands on the same key. Both are
lowered to ObjectQL through the repo's single filter sink, so no second dialect
appears.

**A third producer writes that same key: the relationship itself.** A `lookup` /
`master_detail` field may declare `relatedListFilter` (added to `@objectstack/spec`
in objectstack#8704 / PR #8955 — see this package's own `@objectstack/spec`
dependency in `package.json` for the version in use), a canonical Query-DSL
`FilterCondition` such as
`{ status: { $ne: 'deleted' } }`. `RecordDetailView` derives the record page's
related lists from the relationship graph and carries that value onto this node's
`filter`, so an auto-derived page honours it without anyone authoring a page
(objectui#4664). It is an authored constraint, not a user-editable suggestion —
it never becomes a filter-bar row — and it lands on the existing key rather than
a new one, so all three producers share one read site and one lowering.

The **tab badge honours the same composed filter**. `page:tabs` auto-derives a
Related tab's count from the `record:related_list` nodes underneath it, and that
probe reads this node's `filter` and composes it with the parent scope through
the same `mergeFilterNodes` sink the row query uses — one value, sent twice. That
is what keeps the badge from saying 7 above a list showing 3; it is normative in
the spec key's own contract text, not a nicety. Counts are cached per
(object, relationship, parent, **scope**), so a filtered and an unfiltered probe
over the same relationship never badge each other. On the legacy raw-URL fallback path (no `dataSource` adapter, where the
query language is `filter[<field>]=<value>` and cannot carry an operator) a
declared filter is refused with a console explanation rather than dropped —
answering with more rows than the metadata asked for is the failure this key's
wiring exists to remove.

On the record page, a related list opened as its own **tab** is the child
object's full list (objectstack#35892). Its first row is the list's tile and
name on the left and its add button on the right (next paragraph); its second row is the list page's
own condition row (`plugin-list`'s `ListConditionsBlock`, which the record page
hands in through `RelatedListConditionsSlotContext`, since that package depends
on this one; a host that supplies none gets no condition row): **Sort** and **Filter**, with no view switch, no
view settings and no search. The table is the list page's grid: the column
menu, cell editing where the reader may edit the child object, row selection
with the floating bulk bar, and the footer row, whose calculations cover every
matching row. Rows load as the page scrolls; there is no pager and no "Open in
list". The tab title counts every child; the footer counts the rows the filter
keeps. Whatever the reader changes there (sort, filter, footer calculations)
lasts while they stay on the record, across its tabs and its drawer, and is
gone after a reload or on another record. **Discard** appears once something
changed and puts the tab back; nothing is saved. Column widths and order are
kept by the grid in the reader's browser, as on the list page. A header sort,
column widths or order that an earlier version remembered in the reader's
record-page preference no longer apply. A tab whose child object is grouped
by status draws no footer row.

A long-text column of a related list (`textarea`, `markdown`, `html`,
`richtext`) is sized after the other columns: it takes the width they leave,
at least 200 px, or the width its values need where that is less, and its
cells show at most two lines. This holds for the tab and for a list in the
page's body, with nothing to set. A width the reader
dragged wins, and so do a `width` and a `wrap` set on a column of a
`record:related_list` block. An object's list page keeps every column at its
estimated width, on one line.

The relationship decides that tab's add button when the page authored no `add`.
A plain `lookup` child gets **New** as the button, and a **⋮** beside it holds
**Link existing** (a picker of the child records with no parent yet, re-parented
as one batch) and **Import**, each only where it is offered; with no New to
offer, **Link existing** is the button (objectstack#45922). A `master_detail`
child with a catalog gets the same header, and its picker in the ⋮ is **Add**,
which lists the catalog and creates a row for each pick (objectstack#45272). The
catalog is the child's one other required `lookup`, and only while that lookup
has no default and every other required field fills itself. A `master_detail`
child without one gets **New**; its Import stays a button of its own, as it does
beside an authored `add`, which stays the button. That is from the width of a tablet up. On a phone **New** is
the one button of every related list that offers it, and **Add** and **Import**
are in the **⋮** (objectstack#46831).

The **Add** affordance renders only where every link in its chain is available:
a spec-valid `add.picker.object` *and* a `dataSource`. The picker dialog and the
add callback both required the adapter already, so without it the button used to
render and do nothing at all when clicked — visible in hosts that supply no
`RecordContext` (Studio designer previews, context-free embeds).

…and only where the caller may make the write it ends in (objectui#12082). With
a `linkField` the picked records become link rows of the list's own object: the
**create** grant there, the `relatedNew` row of the affordance-to-grant map in
`@object-ui/core`. Without one the picked record is re-parented: the **update**
grant on `add.picker.object`, the `relatedRowEdit` row. The remove that the
`record:related_list` renderer falls back to when an `add` config is present and
no host handed over a delete reads the list object's `relatedRowDelete` row, the
row the host's own delete reads, so it never puts back a delete the host
withheld. With no permission provider mounted these read open.

The `record:related_list` renderer is automatically gated on the current
user's object-level `read` permission for the child object: when the
permission system (`@object-ui/permissions`) is loaded and denies read,
the whole section renders nothing — no header, no empty grid, no "New"
button that would be rejected server-side. With no `PermissionProvider`
mounted (Studio designer, standalone embeds) the gate stays open.

**Import** stands beside New wherever the list draws it (objectstack#42538): the
header, the table's own empty row, the opened tab, the line a stack of empty
lists folds to, and a panel's ⋯ menu. The host offers it by giving the list an
`onImport` handler in `RelatedRecordActionsContext`, and greys it with
`importDisabled`; the list decides nothing itself. The record page gives one
where the child object's own list page offers Import and an imported row would
be linked to this parent.

A page author withdraws **New** and **Import** from one related list by authoring
`actions: []` on its `record:related_list` node — the author's choice of no
actions on that list, the generic create form included. Use it where the
children must be created through a process (a renewal through its flow, a
version through upload). It holds per list, whatever the child object's
`userActions.create` or `userActions.import` says; every list that does not
author `[]` keeps the host's verdict. A non-empty `actions` list leaves New and
Import as they were, and the row affordances (View, Edit, Delete) are not governed by this key.

```json
{
  "type": "record:related_list",
  "properties": { "objectName": "contract", "relationshipField": "renewed_from", "actions": [] }
}
```

### Comments: author avatar, reply focus, mention menu

Every comment and reply in `RecordActivityTimeline` leads with
`CommentAuthorAvatar`: the author's 20 px image, or their initials on the round
disc the person chips draw (`getPersonInitials` from `@object-ui/fields`).
`ThreadedReplies` takes `focusReplyOnOpen`: each time its reply input opens it
expands the replies and puts the caret in the input, so a host whose input opens
behind its own Reply button lets the reader type straight away. In
`RichTextCommentInput`, the `@` mention menu opens under the caret, or above it
when the window has no room below.

### InlineEditSaveBar & InlineFieldInput

Two ways into an edit, one write path:

- **A field edited in place** (objectstack#36475): on the default record
  page's field list — the full page, the side preview, a phone, the wide
  page's pinned column — a click on an editable value (or its pencil) opens
  `FieldInPlaceEditor` over that value alone. The other fields stay values and
  no save bar is drawn. The editor is the list cell's (`FieldEditWidget` with
  `inCell`): Enter or a click elsewhere saves, a multi-line text saves on
  Cmd/Ctrl+Enter, Esc discards and writes nothing, an unchanged value writes
  nothing; a single select, a date, a record or a person opens its panel at
  once and saves on the pick; a check flips and saves on the click. A refused
  save keeps the editor open with the typed value and the server's reason
  under the field. An address opens in a layer up to 28rem wide, with the
  parts its `requiredParts` lists marked. Offered where the record context can write the record the
  page shows; elsewhere the click enters the whole-record session below.
  A `markdown`, `html` or `richtext` value opens `LongContentEditorPanel`
  instead (objectstack#40011): a panel of its own size with Write | Preview
  (Preview is the type's read renderer, so HTML is sanitized as on the page),
  Expand to the fullscreen editor dialog (the editor fills it down to the
  footer), and Cancel / Save in a footer. Esc over a changed value asks
  "Discard changes?" first. `richtext` is written in its formatted editor
  (`RichTextField`), with a "Source" toggle for the raw HTML in place of Write |
  Preview (objectstack#40012). Each type's faces are a row of
  `LONG_CONTENT_FACES`.
  A `password`, `secret` or container row (`object`, `grid` and their
  aliases) the reader may change offers "Edit in form" instead
  (objectstack#40011): `isEditInFormDetailFieldType` picks the types, and the
  click calls the host's `RecordFormOpenerContext`, which opens the record
  form at that field. No editor opens on the page and the edit state draws no
  input for these rows.
- **The whole record** (#2407): the header's Edit, and on a page an author
  laid out a double-click on a field (or its hover pencil), stages edits into
  ONE shared draft (`InlineEditProvider` from `@object-ui/react`), committed by
  `<InlineEditSaveBar>` as a single atomic OCC-guarded update.
  Every field the page showed keeps its cell (objectstack#42944): a section
  draws those first, in the same order and column count, and the empty fields
  it had left out after them, in authored order. The split is taken when the
  edit starts and held until it ends, so typing or clearing a value moves
  nothing. With the empty fields shown, the section keeps the authored order.
  Each row draws its label above the input, as the record form does.
  A field group's and a field's `visibleWhen` is judged on the values being
  edited, as the record form judges it: `record` is the edited record with its
  formulas computed over it, `previous` the saved one (objectstack#45513). Pick
  the status that admits a section and the section is there to fill in before
  Save; change it back and the section is gone. The save writes what
  `draftToWrite` (exported here) keeps of the draft: a value typed into a field
  its own rule has hidden again is left out, and so is a member of a hidden
  group that changes nothing, so a required field that was never filled in and
  is hidden again does not refuse the save. What the reader changed on the
  record is still written: a stored value emptied before its field was hidden
  (a required field refuses it), and a changed value in a hidden group. A host that saves the shared draft itself passes it through
  `draftToWrite` first.

The in-place editor saves through the same `<InlineEditSaveBar>`, in a session
of the field's own: `face="field"` draws no bar and binds no window
shortcuts (its 409 and required-fields dialogs only), and `saveRef` hands the
host its save, called with the draft to write. Default `face` is `"bar"`.
Polish shipped in #2572:

- **Editors**: `InlineFieldInput` routes every field type to the same widget
  the form uses — including `number` / `currency` / `percent` (numeric
  keyboard, `min`/`max`/`step` from metadata, fraction↔percent conversion) and
  reference pickers, which receive `$expand`-ed record objects as-is so the
  display name renders without a hydration re-fetch.
  `compact` draws a file field as one upload button, for a host that gives the
  input one cell of a field grid, as `DetailSection` does.
- **Keyboard shortcuts**: while the session is active, **Esc** cancels (open
  popovers/dialogs keep owning Escape for "close") and **Cmd/Ctrl+Enter**
  saves; both respect the in-flight `saving` and `locked` states.
- **Approval lock**: hosts pass `locked` / `lockedHint` to the save bar and
  gate `InlineEditProvider.canEdit` when the record is approval-locked, so a
  locked record hides its edit affordances instead of rejecting at Save.
- **Approval band & recall** (#6464): the band reads `approvalPending` /
  `approvalProgress` from the same provider, and offers its **Recall** button
  only where the click can succeed. Recall is the submitter's lever — the
  server authorizes it on submitter identity and refuses everyone else — so
  hosts that resolve approvals pass `InlineEditProvider.approvalIsSubmitter`.
  It is tri-state on purpose: `false` withdraws the button from a resolved
  non-submitter, `true` keeps it, and **omitting it leaves the button exactly
  as it was** — a host that resolves no approval identity is unchanged rather
  than losing its submitter's only unlock lever. It gates the affordance only;
  the recall endpoint remains the authority on who may actually recall.
- **Answered approvals read** (#12220): a host whose approvals read answered
  (a 2xx) passes `InlineEditProvider.approvalReadAnswered`. Its `locked` /
  `approvalPending` are then the whole answer, and the band stops falling back
  to the record's `approval_status` column: a composition without the
  approvals service answers the read with an empty list and enforces no lock,
  so a stale `pending` in the column no longer shows a lock with nothing to
  recall. Omitting it keeps the column fallback exactly as before. Hosts and
  the band decide through one rule, `resolveApprovalLock` from
  `@object-ui/react`.

## A field's change history

Each field of the object on the record page has a history button beside its
value, shown on hover and on keyboard focus like the copy button. In a list,
right-clicking a cell of a field the object declares adds **Change history**
to the row's menu. Both open the same small card in place
(`FieldHistoryButton`, `FieldHistoryPopover`, both drawing `FieldHistoryCard`):

- only that field's changes on that record: who, when, and old → new in the
  reader's words (an option by its label, an empty side as the word for empty),
  newest first, ten at a time with **Load more**;
- for a field never changed, **No changes recorded** with who created the
  record and when.

The card reads the record's activity rows (`sys_activity`), the rows the
activity stream draws, and keeps those that changed the field. The server
serves each row's changes narrowed to the reader, so a value the reader may not
read never reaches the browser, and a field the reader may not read
(`checkField(object, field, 'read')`) offers no history at all. Nor does a
field whose old → new values are not recorded (`resolveFieldHistory` from
`@objectstack/spec/data`: `fieldHistory: false` on the field,
`enable.fieldHistory: false` on the object, a credential field, or a media or
JSON-like type that does not opt in with `fieldHistory: true`), and nor do the
platform's own record columns (`id`, `created_at`, …).

The rows are read by record, fifty at a time: a query naming a change column
is refused for a reader withheld any field of the object, so the field is never
part of the query. Opening the card reads at most four batches
(`FIELD_HISTORY_SCAN_BATCHES_PER_LOAD`), and each **Load more** at most four
more. When they hold no change of the field and older rows remain, the card
says **No changes in the recent activity** and offers **Load more** to read on;
it says **No changes recorded** only once every row has been read.

## Links

- 📚 [Documentation](https://objectstack.ai/docs/frontend/plugins/plugin-detail)
- 📦 [npm package](https://www.npmjs.com/package/@object-ui/plugin-detail)
- 📝 [Changelog](./CHANGELOG.md)
- 🐛 [Report an issue](https://github.com/objectstack-ai/objectui/issues)
- 🤝 [Contributing Guide](https://github.com/objectstack-ai/objectstack/blob/main/CONTRIBUTING.md)
- 🗺️ [Roadmap](https://github.com/objectstack-ai/objectstack/blob/main/ROADMAP.md)

## One record page, laid out by its width

The synthesized default record page (`buildDefaultPageSchema`, and a slotted
page that keeps the default tab strip) is laid out by the width of the view it
occupies — the full page, the split pane, the overlay drawer, the maximized
pane, a phone — by one rule, never by the viewport:

| Where, and how wide | Layout |
|---|---|
| A full page whose content is at least 744 px wide (`RECORD_PAGE_PIN_MIN_WIDTH`: a 320 px left column, a 24 px gap, 400 px of tabs), with at least one other tab, and no field group placing a related table among the fields | The details pinned to a left column, 400 px by default, one field a row; beside it the tab row without the details, open on its first tab. Each side scrolls on its own |
| Anywhere else: a narrower page, a drawer, a pane, a phone, or a page that places a related table among its fields | The tab row with the details as its first tab (「详情」, Details), the open tab drawn the full width. The details take one field a row, except on a full page whose details are its only tab: up to three field columns there |

No width draws a right column of summary panels any more. Each tab's count
carries what a panel said, and the reader's ⊟ (`rightColumn`) and `rail` are
ignored. `tier` (`recordPageTierFor`) is still taken and stamped on the page as
`data-record-page-tier`, but the layout above is decided by the page
content's own measured width.

Wherever the details take one field a row, a row is the label left in a 112 px
column and the value beside it. A wide field (`textarea`, `markdown`, `html`,
`richtext`, `grid`, or `file` / `image` declared `multiple: true` — the fields
`isWideDetailField` spans across a full row) draws its label above the value
instead, and the value takes the column's whole width. A click on the value
still edits it. A `markdown`, `html` or `richtext` body draws its `h1`–`h3`
one step smaller than `prose-sm` (18 / 16 / 14 px); they stay heading elements,
so a `?section=` link still finds them.

An object that declares `pinOverview: false` (`ObjectSchema.pinOverview`) is
never pinned: the host passes the key to `RecordPageColumns` as its
`pinOverview` prop on the desktop full page, and that page keeps the details
as its first tab, open by default, their fields laid out by width in up to
three columns, at any width and also when the details hold a related table. A
drawer, a pane and a phone draw the same either way (the host does not pass
the key on a phone). `recordPagePinsDetails` takes the same value as its
optional fourth argument.

An object's `fieldTabs` (`ObjectSchema.fieldTabs`) draws named field groups as
tabs of their own: `buildDefaultPageSchema` takes their sections out of the
overview and places one `fields:<key>` tab per entry right after it, before
every related and built-in tab (`fieldTabPlacement`), and
`buildDefaultPageColumns` hands them to `RecordPageColumns` as
`columns.fieldTabs`. The laid-out page draws a tab whose groups are drawn on
this record (a group's `visibleWhen` is judged where the tab row is built, on the edited
values while the record is edited),
gives each tab its own empty-field row, draws a one-group tab without its
group's heading, and offers no move or hide on it. They count as other tabs
for the pin. `fieldTabIdOfField` names the tab a field sits in, which the host
opens for a cited `?section=`.

On a pinned page the left column narrows on its own to leave the tabs 400 px,
never below 320 px; under that the page is no longer pinned and the details
become its first tab again. The divider between the column and the tabs is a
separator: drag it, or move it with ← → (Home / End to either end); a
double-click puts the column back to the default. The width is the host's to
keep — `detailsWidth` and `onDetailsWidthChange`, per reader and per object in
the console — and a double-click keeps the default there too.

A tab row closes the record header (`RecordTabRow`): 「详情」 (Details) where
the details are not pinned, then one tab per related list in the reader's
arrangement, then Attachments, Approvals, and 动态 (Activity) last, each with
its count. 动态 is left out for an object that switches off all three of its
sources (`enable.feeds` and `enable.activities` false, `enable.trackHistory`
not true), since that stream would be empty. A tab is its panel's whole face: choosing it draws the full list
(every column, paging, sort, inline edit) or the full stream below the row,
with the header unchanged, and the URL carries it
(`?related=<object>.<field>`, `?related=timeline`); 「详情」 or Esc returns
where the details are a tab. The row shows as many tabs as its own width
fits, measured on every resize, and folds the rest into 「+N ▾」, which lists
them with their counts and ends with the hidden lists' tabs. The details tab
(where there is one), at least one more tab and the active tab are always on
the row.

The 动态 tab is one stream of the discussion, the activity and, with
`enable.trackHistory`, the field changes, with All / Activity / Discussion
chips and a Changes chip while the record shows its field history (the host's
`RecordFieldHistoryContext`; it holds the audit's field changes with their
before and after values, and every activity event, `created` and `updated`
included, sits under Activity; one action that wrote both an activity row and
an audit entry is one row, its before and after values on it), and paging.

The related tabs load their counts first and their rows on demand. Every
related list the page places, the ones the reader hid included, is counted in
one request set when the record opens, and the tab row draws its counts from
it: a tab shows no number while its count is unknown, and a count of 0 mutes
the tab's label instead of drawing a number. A write to a child list counts it
again. A related list reads its rows only when its tab is open (on a pinned
page the first tab of the row is open from the start), and then draws the full
list. The details never wait for the counts. `RecordPageColumns` takes
`relatedFieldsOf`, the child objects' field definitions the host already
holds, so the counts read no child schema first; `prefetchRelatedCounts` and
`relatedCountTargetsIn` warm another record's counts, which the console's
drawer does for the records `↑` / `↓` would show next.

One header (title, stage tag, actions) serves every layout, and
the page description stays the tabbed one: its blocks are read off it by each
tab's stable `value` (`buildDefaultPageColumns`), so Studio's page-create
seed, a slotted page and the running page never disagree, and no metadata key
or node type says "columns". An authored record page (`kind: 'full'`) is drawn
as authored at every width, and so is a page whose strip the partition cannot
read; `?tab=` addresses those strips. A slotted page keeps the synthesized
strip, so it takes the layout above.

A host wires it with four exports:

```tsx
import * as React from 'react';
import { SchemaRenderer } from '@object-ui/react';
import { RecordPageColumns, buildDefaultPageColumns, buildDefaultPageSchema, useRecordPageTier } from '@object-ui/plugin-detail';
import type { ObjectDefLike } from '@object-ui/plugin-detail';

declare const objectDef: ObjectDefLike;

export function RecordPage() {
  // The element the record page occupies, measured for the tier.
  const [root, setRoot] = React.useState<HTMLDivElement | null>(null);
  const page = buildDefaultPageSchema(objectDef);
  // `null` until the first reading lands, so nothing is drawn for that one commit.
  // Pass `enabled: false` for an authored page, which is drawn as authored.
  const tier = useRecordPageTier(root, { enabled: true });
  const columns = buildDefaultPageColumns(page);
  return (
    <div ref={setRoot}>
      {columns ? (
        // `fullPage`: a full page, which may pin the details to a left column;
        // a drawer or a pane leaves it out and keeps the details as a tab.
        tier === null ? null : <RecordPageColumns tier={tier} columns={columns} fullPage />
      ) : (
        <SchemaRenderer schema={page} />
      )}
    </div>
  );
}
```

## The record's comment panel

On the desktop the record's comments are a panel of their own, beside the
record rather than inside 动态 (objectstack#36075). `CommentsPanel` draws 「评论」
and ✕ at its top, the threads oldest first (a thread's replies fold to
「N 条回复」 and open in place, with a reply box under them), and the comment box
docked at its foot. Each comment's actions sit in one row at its top right while
the pointer is over it (`CommentHoverActions`): Reply, an emoji, ✓ (resolve, on
a thread's first comment) and More with Edit and Delete. Edit and Delete are
offered on the viewer's own comments. On other people's, Delete needs
`moderatesComments` on the `DiscussionContext` (the console sets it on the
explain engine's definite allow of a by-id update of the record, the server's
rule for moderating another member's comment), and Edit needs it together with
`updatesOthersComments` (the console sets that on the explain engine's definite
allow of an `update` of one comment the viewer did not write: the platform's
row floor lets most members update only their own rows). Read both three-state
with `useRecordVerdict`. `CommentsButton` is the header's switch: the comments icon
with the number of unresolved threads.

Resolved threads (objectstack#36071 stores them): where the rows carry a
`resolved` (`FeedItem.resolved`, set by the host from `is_resolved`), ✓ hands
`onResolveComment(id, true)`, and a resolved thread leaves the list. ✓ is on a
thread the viewer started (`authoredByViewer` on its first comment), and on
anyone's only where the host sets `updatesOthersComments`. The filter
menu at the panel's top right holds 「显示已解决」 (a resolved thread then shows
「已由 X 解决」, and its ✓ reopens it) and 「只看我参与的」 (threads the viewer
started, replied in or is mentioned in, from `authoredByViewer` and
`mentionsViewer`). The filter is held while the panel is open and not stored.
Where the rows carry no `resolved`, there is no ✓ and no menu, and the count is
every thread. `filterCommentThreads`, `unresolvedThreadCount` and
`threadInvolvesViewer` are the rules, exported.

Every part reads the record's discussion off the host's `DiscussionContext`
(`useRecordComments`) and offers each write exactly where the host hands it, so
the panel needs no props beyond `onClose`. Where it sits and how wide is the
host's to decide; the console's record page gives it 380 px beside the record
from a 1280 px window, over the record's right edge in a narrower one. The
console's record drawer (the side preview) draws no panel and no icon: the
comments are the full page's (objectstack#36225). While the host wraps the
page in `RecordCommentsInPanelContext` (value `true`; the console does so on
the full page and in the drawer alike), the default page's 动态
stream draws the system entries alone: no comment rows, no All / Activity /
Discussion chips (the Changes chip stays, a toggle), no comment box, and its
count leaves the comments out.

The pieces are exported one by one (`CommentThread`, `CommentItem`,
`CommentComposer`, `buildCommentThreads`, and #36070's `CommentAuthorAvatar`) for a surface that
lays them out another way, such as a phone's comment page.

### The phone's comment page

`CommentsPage` (objectstack#36076) is that other layout: a full-screen page
(`role="dialog"`, fixed over the host's page) that reads the same
`useRecordComments`. Props: `threadId` (`null` for the list, else a thread's
first comment's id), `onOpenThread(id)`, `onBack()`, `backLabel` (what the
list's 「‹」 returns to) and `onEngage` (a press begins on a comment, when the
host may ask what the actions take; the 500 ms hold covers the answer). The list draws each thread with
`CommentThread mode="summary"`; a thread draws `mode="page"`, its comment and
every reply with no reply box of its own, since the page docks one
`CommentComposer layout="phone"` at its foot (a new comment in the list, a reply
in a thread, each its own draft). The page follows the on-screen keyboard
through `visualViewport`. A long press of 500 ms that travels under 10 px, or
the context menu, raises `CommentActionSheet` with the comment's
`CommentItemActions`, the same object `renderActions` hands the desktop's hover
row, so the gates are the thread's. The sheet follows them while it is up:
`CommentThread` takes `heldId` and reports the held comment's current actions to
`onHeldActions` whenever what they offer changes, so an answer that lands after
the hold adds its rows. `RichTextCommentInput` takes
`layout="phone"`: the toolbar under the text, at touch size, with no preview and
no shortcut hints. The console mounts the page from `?comments=` on the phone's
record page (`RECORD_COMMENTS_PARAM`).

```tsx
import * as React from 'react';
import { CommentsButton, CommentsPanel, useRecordComments } from '@object-ui/plugin-detail';

export function RecordCommentsSwitch() {
  const [open, setOpen] = React.useState(false);
  const { count } = useRecordComments();
  return (
    <>
      <CommentsButton count={count} pressed={open} onPressedChange={setOpen} />
      {open && <CommentsPanel onClose={() => setOpen(false)} />}
    </>
  );
}
```

### The list page's comments column (`ViewCommentsPanel`)

`ViewCommentsPanel` (objectstack#39085) is the comment threads of many
records, for a list page: a host reads them (the console through the data
source's `queryCommentThreads`, the platform's
`POST /api/v1/comments/threads/query`) and hands them in as
`ViewCommentThreadItem`s, newest first, with the state of that read. It is
presentational and reads no `DiscussionContext` of its own.

- `threads`, `state` (`loading`, `ready`, `denied`, `failed`, `unscoped` for a
  list filter that cannot be sent, `unavailable` for a server without the
  read), `onRetry`.
- `filter` / `onFilterChange`: the same `CommentsFilterMenu` as the record's
  panel. Not drawn for `denied`, `unscoped` or `unavailable`.
- `hasMore`, `loadingMore`, `loadMoreFailed`, `onLoadMore`: 「加载更多」, which
  says Retry after a failed page.
- `objectIcon` and `onOpenRecord(recordId)`: the record row of each card; its
  name is a button that opens the record and expands nothing.
- `expandedIds`, `onExpand(id)` and `renderExpanded(thread)`: the card, or its
  「N 条回复」, asks to expand; an expanded card draws whatever the host
  renders for it under the record row. The console renders the record's live
  discussion there, a `DiscussionContextProvider` around `CommentThread
  mode="expand"`, so its actions are the record page's.
- `mentionLabels`: names the cards highlight whole (`@Anna Lee`), longest
  first; any other `@word` after a space is highlighted as one word.
  `splitCommentMentions(text, labels)` is that cut, exported for other
  surfaces.
- `onClose`: ✕, and Esc inside the column.

There is no comment box: a new thread starts on the record.

## Reference Rail on an authored page

The "Reference Rail" is a right-hand column of summary cards for related
collections, drawn by the `record:reference_rail` component. The synthesized
default page never emits it: each related list it places is a tab of its own
on the record's tab row, with its count (see *One record page, laid out by its
width* above). The
`buildDefaultPageSchema` options that used to opt into the rail
(`showReferenceRail`, `hideReferenceRail`, `hideRelatedTab`) and the `rightRail`
slot were removed with the other surface hints ADR-0085 does not admit
(objectstack#27055), so the rail's one route is an authored node.

An authored `Page` places it in an `aside` region after the `main` region:

```ts
const asideRegion = {
  name: 'aside',
  width: 'small',
  components: [
    {
      type: 'record:reference_rail',
      id: 'opp_reference_rail',
      properties: {
        entries: [
          { objectName: 'quote',                 relationshipField: 'opportunity', title: 'Quotes',     limit: 3 },
          { objectName: 'opportunity_line_item', relationshipField: 'opportunity', title: 'Products',   limit: 3 },
          { objectName: 'task',                  relationshipField: 'related_to_opportunity', title: 'Open Tasks', limit: 3 },
        ],
      },
    },
  ],
};
```

The `entries` go in the node's `properties` bag, as the example shows: that
bag is the contract, and `objectui validate` refuses a flat `entries` written
on the node itself, naming `properties.entries`.

## License

Apache-2.0 — see [LICENSE](./LICENSE).
