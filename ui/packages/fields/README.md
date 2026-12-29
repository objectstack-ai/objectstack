# @object-ui/fields

The standard field library and registry for Object UI.

## Features

- 📚 **Standard Fields** - Implementation of all ObjectStack protocol fields (Text, Number, Date, Lookup, etc.)
- 🔌 **Plugin System** - `registerFieldRenderer` registers custom renderers, or overrides standard ones.
- 🛠 **Helpers** - Utilities for schema mapping, validation, and expression evaluation.

## Installation

```bash
npm install @object-ui/fields
```

## Field Registry

The Field Registry is the core mechanism that allows decoupling view components from specific field implementations.

### Registering a Custom Field

You can override standard fields or add new ones:

```tsx
import { registerFieldRenderer, type CellRendererProps } from '@object-ui/fields';
import type { FC } from 'react';

// Your own renderer — anywhere in your app; it takes the standard props bag.
declare const MyCustomColorPicker: FC<CellRendererProps>;

// ⚠️ `color` is a SHIPPED type (`ColorSwatchCellRenderer`), and `getCellRenderer`
// reads the registry BEFORE the standard map — so this call OVERRIDES the
// built-in renderer. To ADD a type instead, register a name nothing ships.
registerFieldRenderer('color', MyCustomColorPicker);
```

### Using Standard Fields

View components use `getCellRenderer` to resolve the correct component for a field type.

```tsx
import { getCellRenderer, resolveCellRendererType, type CellRendererProps } from '@object-ui/fields';

const MyGridCell = ({ field, value, row }: CellRendererProps & { row: Record<string, unknown> }) => {
  // Resolve the renderer KEY first, then the renderer. A field's declared
  // `type` is not always the renderer's key: a textual field carrying a
  // format hint (`Field.text({ format: 'phone' })`) resolves to the richer
  // renderer, and one declaring a widget with a read cell of its own
  // (`widget: 'object-ref'`, `widget: 'recipient-picker'`) resolves to that
  // cell. Passing `field.type` raw skips that mapping and draws such a
  // column as bare text, silently. Resolving first is never worse: with no
  // hint the resolver returns the declared `type` unchanged.
  const Renderer = getCellRenderer(resolveCellRendererType(field));
  // `dependentValues` is the row, for a cell whose value only means something
  // beside a sibling column: a `recipient-picker` face reads the row's
  // `recipient_type` from it. Without it, that face draws the stored text.
  return <Renderer field={field} value={value} dependentValues={row} />;
};
```

This package registers the `object-ref` and `recipient-picker` keys with the stored
text as their default face, and `recipient-kind`, a sharing rule's recipient type, with
the option's badge. The console draws that type under the name its form gives it, which
also depends on the row's `recipient_expand_as` (`readsUnitFromRecord`). A host that can read the referenced lists registers faces
that name the value under the same keys (`registerFieldRenderer`); the console's live in
`@object-ui/app-shell`. They name a value as the edit widgets do, through the kind table
and the spellings this package publishes for it: `RECIPIENT_RECORD_KINDS`,
`RECIPIENT_REGISTRY_KINDS`, `FIELD_RECIPIENT_TYPE`, `recipientCandidateLabel`,
`objectRefOptionLabel` and the shared `UnresolvedReferenceMark` drawing.

## Standard Field Types

Supported types out of the box:

- **Basic**: `text`, `textarea`, `number`, `boolean`
- **Format**: `currency`, `percent`
- **Date**: `date`, `datetime`, `time`
- **Selection**: `select`, `lookup`, `master_detail`
- **Contact**: `email`, `phone`, `url`
- **Media**: `file`, `image`
- **System**: `formula`, `summary`, `auto_number`

### `richtext`: the formatted editor

A `richtext` field is edited as formatted text with one toolbar row (bold,
italic, strikethrough, H2, H3, bulleted and numbered lists, quote, inline code,
link, clear formatting), built on TipTap and loaded in its own chunk when a
form first draws such a field. The editor writes only elements the read sanitizer keeps, and is
seeded with the sanitizer's output. A stored value with markup it cannot keep
opens in the source editor with a notice, so opening and saving drops nothing;
opening never writes. Paste keeps basic formatting and drops images.
Ctrl/Cmd+Enter is left to the host, unprevented, so a host that saves on it
does. `markdown` and `html` keep the source editor. `RichTextField` and
`RichTextSourceField` take `fill` for a host that gives the editor a box to
fill (the record page panel's fullscreen dialog); otherwise it is
`rows`-sized.

### `type="number"` widgets: what is announced and what is not

`NumberField`, `CurrencyField`, `PercentField` and `GeolocationField` all render
a native `type="number"` input, so the **browser** decides what the box accepts.
They share one reading of that, in `widgets/numberBadInput.tsx`:

- **Announced.** When the browser reports `validity.badInput` — the box is
  holding text it cannot convert, e.g. a typed `1e`, which Chromium keeps
  DISPLAYING while `.value` reads `''` — the control is marked `aria-invalid`
  and draws a `Not saved: …` message, reusing objectui#6716's refusal shape.
  Both a change arm and a blur arm are wired, because pasting into an empty box
  never moves `.value` and so fires no React change event at all. The sentence
  resolves through the `fields.number.badInput` locale key (objectui#8148), so
  it follows the reader's language; the example numeral each box quotes is the
  widget's own and is interpolated rather than translated.
- ⚠️ **Not announced, and not announceable.** Entries the browser silently
  **truncates**: `1.2.3` stores `1.23`, `0x10` stores `10`. The characters are
  discarded as they arrive, before any handler here runs, so no widget-side
  guard can refuse them. Recovering them would mean abandoning `type="number"`
  and with it the mobile numeric keyboard and the `min`/`max`/`step` spinner
  (objectui#2572).

⛔ Silence therefore means "the browser read *something*", never "the value is
correct". User-facing wording lives in
[the fields guide](https://objectstack.ai/docs/frontend/fields). The measured browser vs
happy-dom matrix is in `src/__tests__/numberInputBrowserReadings.ts`.

### Quantities with a unit (`unitConfig`)

A `number` field declaring `unitConfig` (ADR-0158) is drawn as a quantity by `NumberCellRenderer` and by
`NumberField`'s read-only branch, through one component, `QuantityText`, so a cell and a read-only form show
one quantity identically. The pieces:

- `useQuantityUnit(field, record, value?)` resolves the unit: the code (`fixed`, the row's `unitField`, or a
  `code`-mode field's own value), its label and its display decimal places, reading `sys_unit` and
  `sys_standard_unit_setting` through the `SchemaRendererContext` data source once per adapter. A refused
  read leaves the code bare.
- `QuantityFace` draws a quantity in a unit the caller already knows and reads nothing. The shared-record page
  uses it: its server names the unit, because its visitor may not read the units.
- `formatQuantity(value, field, unit, locale)` is the one formatter. It returns `{ text, number, unit,
  hidden }`; `hidden` says the stored value has more places than are shown. The field's `scale` caps the
  unit's places.
- The resolution itself (`resolveQuantityUnit`, `pickRowForOrganization`, `shownQuantityUnitReads`) is
  pure and lives in `@object-ui/core`.

A cell or widget only sees a `record`-mode quantity's code when its host hands it the row
(`dependentValues`). The grid, list, board, tree, hover card, detail, form, record picker, approval,
dashboard record and timesheet hosts do. `quantityUnitCellCensus-44732.test.ts` lists every direct call
of `getCellRenderer` and how it carries the unit; a new caller is declared there.

A host draws a unit code field by its unit's name too, whether the field declares `unitMode: 'code'` or a
quantity of the same object points at it: `withObjectUnitCode(field, name, objectFields)` in `@object-ui/core`
answers which, and hands the cell, or its editor, a field that says so.

A unit code field is chosen, not typed: `TextField` draws `UnitCodeField`, a searchable picker over
`unitPickerOptions` (the organization's non-retired units, then the standard codes, by name and limited to
the `unitDimension`), for a `text` field declaring `unitMode: 'code'` and for the `unitField` a quantity on
the same object points at (a record form, a list cell, the record page and the fill-in dialog ask
`withObjectUnitCode` of all the object's fields, a read-only quantity included; a standalone `form` stamps the
pointers of its own fields with `withUnitCodePointer`). It stores the code; read-only,
it shows the unit's name. The line grid's cell opens the same list (`UnitCodeList`) under the cell, on a click,
Enter or a typed letter, for the same fields: `@object-ui/plugin-form` carries the child field's `unitConfig`
onto its column.

### Rendering form field widgets outside the form

The full widget surface is exported for consumers that render field widgets
outside a record form (ADR-0059):

- `FORM_FIELD_TYPES` — the frozen list of every type the form can render.
- `resolveFormWidgetType(type)` — resolves any field-type spelling to its
  widget key (spec aliases like `toggle`/`json`/`secret` included; unknown
  types fall back to `text`, mirroring the form).
- `getLazyFieldWidget(type)` — the widget wrapped in `React.lazy` (cached per
  type; render inside `<Suspense>`), sharing the same loaders `registerField`
  uses so nothing is bundled eagerly.

The app-shell `ActionParamDialog` uses these to render declared action params
through the exact same widgets as the object form — with a drift test pinning
param support ⊇ form support.

### The grid cell editor's face (`inCell`, `inCellAlign`, `onCommit`)

`FieldEditWidget` forwards three optional host keys of `FieldWidgetComponentProps`
to the widget it draws. `inCell` asks for the face a list grid's cell editor
needs: a select, multi-select, radio or checkboxes field draws a searchable
list of its options that is open from the start, a tags field the same list of
this record's tags (plus an "Add" row for new text), a date opens its calendar (with today, tomorrow, next
week and clear picks) while its text stays typeable, a time opens the browser
picker, and a colour offers swatches. `onCommit` is the host's "write the last
`onChange` value and close", which the date picker calls after a day or a quick
pick and the in-cell colour face after a swatch.
A host that passes neither gets the form faces unchanged; `ObjectGrid` passes
both.

`inCellAlign` (`'start' | 'end'`) is the side a number, currency or percent
`inCell` face types its figure on, so the editor keeps the alignment of the
value it replaces. `ObjectGrid` passes `end` for a column that lines its
figures up on the right; a host that passes nothing, such as the record page's
in-place editor, gets `start`.

Each row of that option list draws its option as the read face draws it, an
`OptionBadge` in the colour the option declares (neutral when it declares
none), with the check on the right of a selected row. A multi-value list opens
with the options already chosen first, then a separator, then the rest; that
order is taken when the list opens and does not move while rows are toggled.
`OptionBadge` is exported for any host that draws an option outside these
widgets:

```tsx
import { OptionBadge } from '@object-ui/fields';

<OptionBadge label="Closed won" color="green" />; // a family name, a hex, or nothing
```

`inCell` also unlocks the rich-content types (`markdown`, `html`, `richtext`):
they stay in `INLINE_EXCLUDED_FIELD_TYPES` and `hasFieldEditWidget` answers
`false` for them, so every other host keeps them out, while
`hasInCellPanelEditWidget(type)` answers `true` and `FieldEditWidget` draws the
form's rich-text source box for them (`RichTextSourceField`, loaded lazily)
when the host asks for the cell face; `richtext` is edited as source there too,
not in the formatted editor the form draws for it. The list grid edits only in its select-first model, and it opens the box
in a panel under the cell, where Enter is a new line, Ctrl/Cmd+Enter saves, Esc
discards and a click outside saves; the cell keeps showing its value. A table
with no select-first host edits nothing, rich text included.

### Resolving declared action params

An action param is declared either inline (`name` + `type`) or field-backed
(`field`, plus `objectOverride` when the field lives on another object). Before
a dialog can render one, it has to be resolved against the object's field
definitions. This package holds the one resolver for that, shared by the
record page's action dialog (`@object-ui/app-shell`) and the selection bar's
bulk dialog (`@object-ui/plugin-grid`):

```ts
import {
  resolveActionParams,
  withKnownObjects,
  type RawActionParam,
  type ResolveActionParamsContext,
} from '@object-ui/fields';

type KnownObject = ResolveActionParamsContext['objects'][number];

// The object definitions the caller renders, and the ones the session's
// metadata store holds (`useMetadata().objects` from `@object-ui/react`).
declare const callerObjects: KnownObject[];
declare const storeObjects: KnownObject[];

const params: RawActionParam[] = [
  { field: 'crm_campaign', objectOverride: 'crm_campaign_member' }, // field-backed
  { name: 'note', type: 'textarea', label: 'Note' }, // inline
];

const resolved = resolveActionParams(params, {
  objectName: 'crm_lead', // the owner when a param names no objectOverride
  objects: withKnownObjects(callerObjects, storeObjects), // the caller's defs win by name
  fieldLabel: (_objectName, _fieldName, fallback) => fallback,
  locale: 'en',
});
// resolved[0] takes its type, label and `referenceTo` from the
// `crm_campaign_member.crm_campaign` field definition; resolved[1] is as declared.
```

- `resolveActionParam(param, ctx)` / `resolveActionParams(params, ctx)` — a
  field-backed param inherits the field's type, label, options, placeholder,
  help text, default, picker config and control settings (see
  `borrowedFieldSettings`). Inline keys on the param override the field. A param whose field is not in `ctx.objects` comes back with
  `unresolvedField: '<object>.<field>'`, and both dialogs refuse it rather than
  drawing an input.
- `withKnownObjects(supplied, stored)` — unions two object lists by `name`,
  the caller's first.
- `missingParamOwners(params, objectName, held)` — the names of the objects the
  params borrow fields from that are not in `held`: what a dialog asks for by
  name before it resolves, so a param works in an app that does not list the
  object.
- `borrowedFieldSettings(source)` — the field settings a param keeps because
  they change what its control stores, accepts or shows: `min`, `max`, `scale`,
  `step`, `minLength`, `maxLength`, `rows`, `language`, `currencyConfig`,
  `unitConfig`, `valueDomain`. A dialog that maps a resolved param onto a widget
  field copies them with this function. A param that names a `type` of its own,
  different from the field's, takes none of them, except that one number type
  drawn as another keeps `min`, `max`, `scale` and `step`. A percent field with `max: 100` stores a
  typed 13 as 13; without its `max` the widget would store 0.13.
- `resolveParamWidgetType(type)` — the param-type fold (`checkbox`,
  `reference`, `datetime-local` aliases) onto `resolveFormWidgetType`.
- `RESOLVED_ONLY_PARAM_KEYS` — keys of the resolved shape an author may not
  write on a param (`referenceTo`, `displayField`, …), each with the fix the
  resolver's dev warning prints.
- Types: `RawActionParam`, `RawActionParamOption`, `ResolveActionParamsContext`.

### A field's help line

`fieldHelpText(field)` is the one read of the help line a field draws under its
control. The record form (`@object-ui/plugin-form`) and a field-backed action
param both use it, so the two cannot disagree:

```ts
import { fieldHelpText } from '@object-ui/fields';

fieldHelpText({ inlineHelpText: 'Shown under the control', description: 'About the field' });
// → 'Shown under the control'
fieldHelpText({ inlineHelpText: '', description: 'About the field' });
// → 'About the field' (an empty string reads as absent)
```

It reads `@objectstack/spec`'s `inlineHelpText`, then `description`. It does
not read `help`: the spec refuses that key on a field, and an objectstack
server on spec 17.7.0 or later serves a field's translated help text on
`description`.

### Enumerating the CELL renderer registry

`listCellRendererTypes()` is the read-side twin of `FORM_FIELD_TYPES`: every
field type `getCellRenderer` resolves to a renderer **of its own**, as opposed
to the `TextCellRenderer` fallback every other spelling lands on.

⚠️ It is a **function**, not a frozen constant, and the difference is
load-bearing. `registerFieldRenderer` is published, so the cell registry can
grow after this module is evaluated; a constant would be a snapshot taken at
import time. Consumers that reason about "all registered cell types" — the two
censuses in `@object-ui/fields` and `@object-ui/plugin-detail` that measure what
every type draws — reconcile their tables against this reading so a newly
registered type fails them by name instead of slipping past a frozen
population (objectui#8734).

### Asking whether a cell is masked

`isMaskedFieldType(type)` answers whether a cell of that field type is drawn
as a mask (`••••••`) instead of its value. It is the read-side twin of
`isInlineExcludedFieldType()`, and a consumer that acts on a cell's value asks
it rather than keeping its own list. The detail page's copy affordance in
`@object-ui/plugin-detail` is one such consumer: it refuses to copy a masked
row (objectui#8686). `MASKED_FIELD_TYPES` is the declared set behind it,
`password` and `secret`. The standard cell of each member draws the mask, and
the predicate answers `true` for it. Like `listCellRendererTypes()`, the
answer is a live reading of the cell registry taken when you call it, and,
with nothing overridden at runtime, it agrees with what `getCellRenderer`
resolves for every type that function lists. To add a masked type, register
the package's own mask under it with
`registerFieldRenderer('api_token', getCellRenderer('password'))`, while
`password` still resolves to the shipped mask. The predicate then answers
`true` with no change to the declared set, and the detail page refuses to copy
that row. Overriding a declared type with one of this package's own renderers
makes the predicate answer `false`, since none of them is the mask, and the
cell draws what that renderer draws: after
`registerFieldRenderer('password', TextCellRenderer)` the cell shows the value
and the detail row copies again. Overriding a declared type with a component
of your own keeps the declared answer, `true`, because the package cannot
tell whether an opaque component hides the value, so it errs toward
withholding it. Your own component under an undeclared type answers `false`.
Spellings are matched raw, the way `getCellRenderer` looks them up:
`field:password` renders in the clear and is not masked.

The mask itself is exported as `MaskedCellRenderer` (objectui#10657). A table
that cannot type a column yet, because its object's field types are still
loading or their read failed, draws that column WITHHELD with it rather than as
text: `object-grid`, the related list and `object-data-table` do. It is the
shipped mask, not whatever is registered for `password` at the time, and its
`field` prop is optional because it reads only whether a value is present.
`registerFieldRenderer('api_token', MaskedCellRenderer)` masks a type the same
way the `getCellRenderer('password')` form above does.

```tsx
import { MaskedCellRenderer } from '@object-ui/fields';

const withheldCell = (value: unknown) => <MaskedCellRenderer value={value} />;
```

### Polymorphic pointer pairs (`referenceVia`)

A `text` field that declares `@objectstack/spec`'s `referenceVia` is the id half
of a two-column pointer pair: its value is a record id of the object that the
sibling column it names holds, on the same row (`sys_approval_request.record_id`
with `referenceVia: 'object_name'`, or `sys_activity.source_id` with
`referenceVia: 'source_object'`). The target changes per row, and a cell
renderer gets one value and no row, so the pair is resolved by the caller that
holds the row (objectui#12045):

- `resolveRecordPointer(field, row, optionsOf?)` is the one place the rule
  lives. It returns `{ objectName, recordId }` (a `RecordPointer`) for a `text`
  field with a non-empty `referenceVia` whose row fills both halves, and `null`
  otherwise.
- When the field also declares `referenceDeletedWhen: { field, value }` (the
  platform's assertion that it deleted the target, objectui#12489) and the row's
  sibling `field` holds `value`, the pair carries `deletedLabel`: that option's
  label from `optionsOf(field)`, the options the caller draws `select` cells
  with. A face draws it as a tombstone and reads and links nothing; the default
  face draws it in place of the record id.
- `RECORD_POINTER_CARD_TYPE` is the registry key a resolved pair is drawn with,
  the pair as the renderer's `value`. This package registers a default under it
  that draws the record id as text, so nothing changes for a host that does not
  register a face. `@object-ui/app-shell` registers its record preview card
  there.

The record details grid in `@object-ui/plugin-detail` is the call site today;
list cells are not one yet.

```tsx
import { getCellRenderer, resolveRecordPointer, RECORD_POINTER_CARD_TYPE } from '@object-ui/fields';

function PointerValue({ field, row }: { field: { name: string; type: string; referenceVia?: string }; row: Record<string, unknown> }) {
  const pointer = resolveRecordPointer(field, row);
  if (!pointer) return <>{String(row[field.name] ?? '')}</>;
  const Face = getCellRenderer(RECORD_POINTER_CARD_TYPE);
  return <Face value={pointer} field={{ name: field.name, type: 'text' }} />;
}
```

### Where file, image and avatar uploads go (`UploadProvider`)

The file, image and avatar widgets upload through the adapter the nearest
`UploadProvider` holds, which `useUpload()` reads. Mount it above every place
those widgets render, dialogs included. An app on an ObjectStack server uses
`createObjectStackUploadAdapter` from `@object-ui/data-objectstack`:

```tsx
import type { ReactNode } from 'react';
import { UploadProvider } from '@object-ui/fields';
import { createObjectStackUploadAdapter } from '@object-ui/data-objectstack';

declare const App: () => ReactNode;

const adapter = createObjectStackUploadAdapter({ baseUrl: 'https://api.example.com' });

<UploadProvider adapter={adapter}>
  <App />
</UploadProvider>
```

Any other destination is an object with a `name` and an `upload(file, options)`
method, typed by `UploadAdapter` from `@object-ui/types` (this package
re-exports it with `UploadOptions` and `UploadResult`). With no provider
mounted, `useUpload()` falls back to a local adapter that keeps the file in a
`blob:` URL and stores nothing. The widgets refuse that result: it carries no
`sys_file` id, so the pick shows an "upload did not complete" error and the
field stores nothing.

### File upload in one cell

`FileField` draws a full-size dropzone. With `compact` it draws one **Upload**
button instead, for a host that gives the field one cell among others: the
record page's edit state passes it (objectstack#42944). A file dropped on the
button or on the file list under it is still uploaded, and the camera button,
progress, errors and file list are the same.

### File uploads in line-item grids

`GridField` (the master-detail line-items grid) supports `type: 'file'` columns:
the cell renders a compact upload button plus removable file chips (thumbnails
for images) instead of degrading to a text input, so users can attach a receipt
or photo per row without opening the row form (objectui#2360). Columns accept
`accept?: string[]` and `multiple?: boolean`; uploads run through the same
`UploadProvider` pipeline as the full-size `FileField` (the compact control is
exported as `FileCell`). Auto-derived subform columns map `file`/`image`/
`avatar` fields to file columns instead of dropping them.

### The buttons of a line in line-item grids

Open row, Duplicate row and Remove row stand at the grid's end edge. While the
grid is wider than its box they stay there and the columns scroll beneath them;
while columns remain past that edge a rule and a shadow mark it. A cell reached
with Tab is scrolled clear of them.

### Cell panels in line-item grids

`GridField` stays a typing-first grid: a text, number, currency, time or date
cell is a live input the user types into on arrival, and Enter moves to the
same column of the next line (on the last line it adds one). What opens a panel
opens it under the cell, over the table, and the row keeps its height:

- **Select** — the cell shows the option label. A click, Enter, Space, F2 or
  Alt+ArrowDown opens a searchable option list under it; a typed letter opens it
  with that letter as the search. A pick writes the value and closes the list;
  Esc closes it and writes nothing; Tab moves on to the next cell.
- **Date and date-time** — the browser's own control stays in the cell, typed
  into as before, and the calendar opens under the cell when the cell is
  entered, with Today, Tomorrow, Next week and Clear. A day writes the value (a
  date-time keeps its time of day) and the cell keeps the focus.
- **Address** — the cell shows the address on one line, and the panel holds the
  record form's own address inputs. A click, Enter, Space, F2 or Alt+ArrowDown
  opens it. Tab moves from input to input and leaves for the next cell after the
  last; Enter or a click outside writes the address as one object; Esc writes
  nothing. A part the child field lists in `requiredParts` carries the mark, and
  Enter with one left blank keeps the panel open and says which. A cell whose
  address lacks one is marked, and its message names the missing parts.
- **Text** — while the cell has the focus and its text is longer than the
  column, the input floats right over the neighbouring cells instead of
  scrolling its text out of sight.
- **Esc in a cell** takes back what this visit to the cell changed (the whole
  line returns to what it held when the cell was entered) and stops there: a
  form open in a dialog keeps its dialog. A cell whose panel is open hands Esc
  to the panel. Adding, removing, duplicating or moving a line ends the visit,
  so Esc never writes a removed or shifted line over the one now at that
  position.

### Registry-name pickers (`position-ref`, `permission-ref`)

A `text` field that stores the machine name of one registry item declares
`widget: 'position-ref'` or `widget: 'permission-ref'` (resolved as
`field:<widget>`). The widget lists that registry through the data source's
`listMetadataItems(type)`, shows each item's label beside its name, and writes
the name only. A stored name the loaded registry lacks stays, flagged *not
found*. `position-ref` leaves out the audience anchors (the spec's
`AUDIENCE_ANCHOR_POSITIONS`: `everyone`, `guest`), because the server refuses
an anchor as a grant target; a stored anchor still shows as its own option.
When the adapter cannot list a registry, the list is empty, or the
load fails, it is a text box that takes the typed name (a failure is shown with
its cause). See
[the fields guide](https://objectstack.ai/docs/frontend/fields).

### Multi-value selects

A `select` field declared `multiple: true` selects zero-or-more values (spec
allows `multiple` on `select`). `SelectField` delegates to the multi-value chip
picker (the same widget the `multiselect` type uses) and stores a `string[]`.
Delegating inside `SelectField` — rather than at a type-resolution layer — means
every surface that renders the `select` widget (the object form, the inline grid
editor, and the app-shell `ActionParamDialog`) gets multi-select identically,
with no per-surface drift. Both single- and multi-value selects resolve
per-option `visibleWhen` cascading and `dependsOn` gating through the same
[`useCascadingOptions`](./src/widgets/useCascadingOptions.ts) hook, so the
offered chips narrow (and now-invalid selections are pruned) exactly as the
single dropdown does.

### Cascading & role-gated select options

`select`, `multiselect`, `radio`, and `checkboxes` options support a per-option
`visibleWhen` CEL predicate (offered only when TRUE, evaluated against the live
record + `current_user`) and a field-level `dependsOn`. Together they drive
dependent selects (country → province → city) and role-gated options with no
bespoke matrix — the same primitives dependent lookups use. All of these widgets
resolve this through the shared [`useCascadingOptions`](./src/widgets/useCascadingOptions.ts)
hook, which wraps the pure `resolveCascadingOptions` helper in `@object-ui/core`
(also used by the form renderer's inline pre-filter, so gating and filtering
never drift). While a `dependsOn` parent is empty the control is gated; a parent
change re-filters the list and clears a now-invalid value (scalar `select` /
`radio` drop the value; multi-value `multiselect` / `checkboxes` prune just the
offered-out entries).
An option whose `label` is blank (the empty string is a legal label; an absent one is
not) displays its `value` instead of an empty row, on the editable and the read-only
path alike — every read site across these widgets shares the one
`optionDisplayLabel` helper in `@object-ui/core` (objectui#9230).
Client-side hiding is UX only — gate authorization-sensitive values on the
server too. See
[the `select` field type](https://objectstack.ai/docs/data-modeling/field-types#select).

## Links

- 📚 [Documentation](https://objectstack.ai/docs/frontend/fields)
- 📦 [npm package](https://www.npmjs.com/package/@object-ui/fields)
- 📝 [Changelog](./CHANGELOG.md)
- 🐛 [Report an issue](https://github.com/objectstack-ai/objectui/issues)
- 🤝 [Contributing Guide](https://github.com/objectstack-ai/objectstack/blob/main/CONTRIBUTING.md)
- 🗺️ [Roadmap](https://github.com/objectstack-ai/objectstack/blob/main/ROADMAP.md)

## License

Apache-2.0 — see [LICENSE](./LICENSE).
