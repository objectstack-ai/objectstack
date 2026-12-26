# @object-ui/plugin-form

## 19.1.0

### Minor Changes

- 05a5cfc: feat(spec,ui): a field group that places a related list declares how many blank lines it starts with on the create form
  
  Clause-②: yes (widening: a new optional key on `ObjectFieldGroupSchema` and on the `object-master-detail-form` details entry)
  Metadata-protocol: added
  
  **The key.** A `fieldGroups` entry with `relatedList` takes `initialRows`, a whole number of at least 1. The parent's create form then opens that table with as many blank lines, so a sales order starts with a line ready to fill instead of "No items yet" and an Add click. It is refused at `fieldGroups[i].initialRows` on a group without `relatedList`, and absent means no starting lines, as before.
  
  **How a starting line behaves.** It is the line Add makes: every column empty, the child object's static defaults over them, and untouched until someone edits a cell. An untouched line is not saved and its empty required cells are not flagged; the save's notice counts it with the other blank lines it skipped. The edit form shows the stored lines and adds none. A table drawn as a list with a per-row form (`inlineEdit: 'form'`) starts empty, and the count is capped at the collection's `maxRows`. After "create another", the next record opens on its starting lines again.
  
  **The block entry.** The `object-master-detail-form` details entry gains the same `initialRows`, with the same meaning; the console fills it from the placing group, and a page author can write it on the block. `@object-ui/types`' `ObjectFormSchema.subforms` entries carry it too.
  
  **Studio.** The object metadata form's field-group repeater offers it as an Initial Rows row, labelled and explained in every translated locale.
  
  Nothing changes for metadata that does not write the key.
- ea8651b: fix(plugin-form): the inline grid draws a totals line only where the metadata declares one
  
  Clause-②: no
  Metadata-protocol: semantic
  
  <!-- adr-0087: registered inline-grid-total-only-where-declared -->
  
  **BREAKING** FROM a line grid that totals a column the metadata never named TO a total drawn only where `amountField` names the column. Metadata that relied on the guess still parses, and its forms lose the total, with the Subtotal / Tax / Total block on a parent that has a `tax_rate` field. `os migrate meta --from 19.0` lists each such grid with the path to edit and the column 19.0 summed.
  
  The line grid of a master-detail child (the New / Edit form and the record page's body table in its edit state) used to sum a column nobody named: a computed numeric column, else one named `amount`, `total`, `subtotal`, `line_total`, `line_amount` or `net_amount`, else the last currency column, else the last numeric one. A grid of quantities or unit prices could show their sum as if it were the amount owed. That guess is gone. A totals line, and the Subtotal / Tax / Total stack under it, is drawn only where it is declared: `amountField` on the parent's field group that places the child (`fieldGroups[].relatedList`), or `amountField` on a page's master-detail entry. With neither, no total is drawn.
  
  The `object-master-detail-form` schema's `details[].amountField` documented default changes with it in `@objectstack/spec` (minor: an entry with no `amountField` no longer gets a derived total), and its description now states the same rule: a running total is drawn only where it is declared, and nothing is derived from the grid's columns.
  
  The record page's body table now also honours the placing group's `amountField`: it sums the declared column where it used to sum the guessed one.
  
  To keep a total you see today, declare the column it sums on the parent's field group that places the child:
  
  ```ts
  fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'invoice_line', inlineEdit: 'grid', amountField: 'amount' }],
  ```
- 5cebb41: feat(plugin-form): a placed child's rows are edited in a grid unless its relationship writes `inlineEdit: 'form'`
  
  Clause-②: yes (an absent key's meaning changes: auto-pick → grid)
  Metadata-protocol: semantic
  
  A child that a field group of its parent places in the parent's form (`fieldGroups[].relatedList`) is edited in that form as an editable line-item grid or as a list whose rows open the child's full form. The relationship's `inlineEdit` chooses: `'grid'` or `'form'`.
  
  Until now, with `inlineEdit` left out, the console picked the form factor from the child's fields: one long-text, JSON or address field, two file or image fields, or more than eight editable fields switched the parent's entry grid to the per-row form. Adding a ninth field or a notes field to a child changed the parent's form with nothing in the metadata saying so. Now a placed child with no `inlineEdit` is always the grid, and the per-row form is drawn only where `inlineEdit: 'form'` is written. A `textarea` is a grid cell, and a grid row still opens the child's full form when that form has fields the cells leave out (rich text, JSON), so no field becomes uneditable.
  
  To keep the per-row form for a child that used to get it without a declaration, write `inlineEdit: 'form'` on its relationship field. `os lint` now suggests a declaration (`relationship/placed-child-form-factor`, a suggestion that never fails a run) on a placed child with long-text or JSON fields and no `inlineEdit`. The same holds where a page's `object-master-detail-form` block names the child in `details[]` without an `inlineMode`: it reads the relationship's `inlineEdit`, and absent is the grid. Every child the shipped examples place declares its form factor and is unchanged: the line-item children (invoice, expense and opportunity lines) declare `inlineEdit: 'grid'`, and the showcase's task, which the "New Project + Tasks" page drew as the per-row form without a declaration, now declares `inlineEdit: 'form'`.
  
  The Studio field form's help text for `inlineEdit`, the refusal a boolean `inlineEdit` meets, the `os migrate meta --from 18` guidance and the field reference docs now all say the same thing: left out, `inlineEdit` is `'grid'`, whatever the child's fields. `@objectstack/platform-objects` ships the Studio's translated `inlineEdit` help text, which changes the same way in every locale.
- 88ea89f: feat(spec,ui): a field group that places a related list declares its table's columns, its form's columns, its form factor and its totals column
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  **The keys.** A `fieldGroups` entry with `relatedList` takes four new optional keys, each refused at `fieldGroups[i].<key>` on a group without `relatedList`:
  
  - `tableColumns`: the columns of the table the group places on the record page, as field names of the child (`['product', 'quantity', 'amount']`). The table draws them; the list's tab keeps the `relatedLists` entry's `columns`. They win over that entry's `columns` and the child relationship field's `relatedListColumns` for the table.
  - `formColumns`: the columns of the grid the parent's create and edit forms draw for the child, the same strict, name-keyed columns the child relationship field's `inlineColumns` takes. They win over `inlineColumns`.
  - `inlineEdit`: `'grid'` or `'form'`, how the parent's forms edit the child. It wins over the relationship field's `inlineEdit`; with neither, the grid.
  - `amountField`: the child column the grid totals, on the parent's forms and on the record page's edit state. It wins over the relationship field's `inlineAmountField`; with neither, no total.
  
  A key the group leaves out falls back to the relationship field's key, so nothing changes for metadata that does not write the new keys. The layout `columns` refusal on a placing group now points at `tableColumns`.
  
  **Why on the group.** Where a child's table sits, and how it is shown and entered, is the parent's layout. The group is chosen over the `relatedLists` entry because naming a group-placed child in `relatedLists` also gives it a tab, so a table kept deliberately tab-less had no home for its columns. Entry columns and reading columns are two sets because order, quote and invoice lines are entered with other columns than they are read with.
  
  **Served schema.** The placing group's `tableColumns`, `formColumns` and `amountField` name fields of the child, so they are judged against what the caller may read on the child, not on the parent: a caller denied a field of the parent is still served a child column of the same name. A caller denied a field of the child is served the table and form columns without that field, without a form column computed from it, and without a column condition that reads it, and is not served an `amountField` naming it; a list left empty is not served at all, and when the caller's access to the child cannot be determined none of the three is served. Where a key is not served, the forms and the record page use the child relationship field's own key, which is served with the same field removed.
  
  **Studio.** The object metadata form's field-group repeater offers Table Columns, Form Columns, Inline Edit and Amount Field rows.
  
  The relationship-field keys these replace (`inlineColumns`, `inlineEdit`, `inlineAmountField`, and `relatedListColumns` for a placed table) are retired in this same release, so nothing in 19.1 falls back to them: the parse refuses them, and `os migrate meta --from 19.0` moves or deletes each value, as their own entries say.
- 4d00ac5: feat(spec, plugin-form)!: a master-detail entry that sets `totalField` must name the child column it sums in `amountField`
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered master-detail-amount-field-defaulted -->
  
  **BREAKING** accept-set narrowing of the `record:line_items` props and of an `object-master-detail-form` detail entry (`details[]`). `totalField` is the PARENT field the line sum is saved to and `amountField` the CHILD column summed. An entry that set `totalField` with no `amountField` used to sum the child column named `amount`, a column chosen by its name: a child with no such column saved 0 to the parent, with nothing to say so. Only a total the metadata states is summed now, so both entries refuse `totalField` without `amountField` at parse, with a prescription naming `amountField`, and the published JSON Schema carries the same rule (`dependentRequired`). The renderers (`LineItemsPanel`, `MasterDetailForm`) read `amountField` alone: given an entry without it, they save the lines, write no parent total, draw no grid footer for it, and say so in the console. On a detail entry the child's `inlineAmountField` does not stand in for `amountField` when the entry sets `totalField`.
  
  - **Upgrade impact.** A page source that sets `totalField` alone fails `os validate` / `os build` / `os lint` with the prescription. Stored and built pages are rewritten on load by the conversion `master-detail-amount-field-defaulted`, which writes the column the renderer summed, so totals are unchanged: `amount` on a `record:line_items`, and on a detail entry `amount` or the `inlineAmountField` the child's relationship field declares. A detail entry whose column depends on a child object the converted document does not carry is left as stored and reported as a TODO, because writing `amount` there could move a total off a declared column. A stored page row converts with the stored object and `object_extension` rows of its state beside it, so such an entry stays a TODO there only where its child is not one of those rows (a code-defined object, among others) or the rows do not prove the column. The React `ObjectForm` block's `subforms` prop is JSX, which no parse judges: an entry there that sets `totalField` alone now writes no parent total.
  
  Fix: add `amountField` naming the numeric child column to sum, or delete `totalField` to save the lines without a parent total. To keep today's total:
  
  ```ts
  // FROM
  { type: 'record:line_items', properties: { childObject: 'invoice_line', relationshipField: 'invoice', columns: [{ name: 'amount' }], totalField: 'total_amount' } }
  // TO
  { type: 'record:line_items', properties: { childObject: 'invoice_line', relationshipField: 'invoice', columns: [{ name: 'amount' }], totalField: 'total_amount', amountField: 'amount' } }
  ```
  
  On a detail entry whose child's relationship field declares `inlineAmountField`, name that column instead of `amount`. `os migrate meta --from 19.0` lists the entry `master-detail-amount-field-defaulted`.
- 17281cc: A create form that sits in a page is cleared after it saves, and links to the new record. Such a form (`object-form` with `mode: 'create'`) used to keep every value after Create, beside a live button: a second click wrote the same record again. Now the form is empty again with its default values, and a line in it reads `Created “…”.` with a View link to the record. The line stays until the next entry is started. A double click writes one record, and a refused save keeps every value. So does Create pressed while a file still uploads, which writes nothing; with `resetOnSuccess: true` or `submitBehavior: { kind: 'continue' }` that press used to empty the form.
  
  Each page now has its own form: text typed on one page is no longer in the form of the next page opened from the menu.
  
  This is the new default for a form that says nothing about what follows a save. A form that declares `submitBehavior`, `resetOnSuccess` or `navigateOnSuccess` does what it did before. To keep the saved values on the page, declare `resetOnSuccess: false`.
  
  The line takes the place of the "Created" toast; an authored `successMessage` is still toasted. A reader who may not read the object's records gets the line without the link. Dialogs, drawers, edit forms, public forms, and any host that passes `onSuccess` or `submitHandler` are unchanged, and so are forms with child rows.
  
  Clause-②: no
  Metadata-protocol: semantic
- 93b76a3: A create form that sits in a page and is laid out as tabs or as a wizard is cleared after it saves, and links to the new record, as the flat form does. Such a form (`object-form` with `mode: 'create'` and `formType: 'tabbed'` or `'wizard'`) used to keep every value after Create, beside a live button: a second click wrote the same record again, and the tabbed form said nothing at all. Now it is empty again with its default values, on its first tab or step, and a line in it reads `Created “…”.` with a View link to the record. A double click writes one record. A refused save, or Create pressed while a file still uploads, keeps every value. The same holds for a long flat form that a phone draws as steps.
  
  This is the new default for a form that says nothing about what follows a save. A wizard that declares `submitBehavior`, `resetOnSuccess` or `navigateOnSuccess` does what it did before. A tabbed form reads neither `submitBehavior` nor `navigateOnSuccess`, before or after this change, so it is cleared when it declares one. To keep the saved values on the page, declare `resetOnSuccess: false`.
  
  The line takes the place of the wizard's "Created" toast. An authored `successMessage` is still toasted, now in a tabbed form too. Dialogs, drawers, edit forms, public forms, any host that passes `onSuccess` or `submitHandler`, and forms with child rows are unchanged.
  
  Clause-②: yes (widening)
  Metadata-protocol: semantic
- fc8da51: feat(ui): a lookup cell in a line grid honours the `{ $record }` entries of `lookupFilters`, read from the line being edited
  
  Clause-②: yes (widening)
  Metadata-protocol: semantic
  
  A lookup field can filter its candidates by the record being edited, for example a quote line's special price limited to the line's product: `{ field: 'product', operator: 'eq', value: { $record: 'product' } }`. The record form did that; a line grid left the entry out, so the same field offered every special price in the grid. A lookup cell of a line grid now resolves its `{ $record }` entries as the form does.
  
  - **Where.** The lines of a master-detail entry form, a record page's body table in its edit state, and `record:line_items`. The record the entry reads is the line, not the parent.
  - **Cells not saved yet count.** When the cell an entry reads changes, the picker asks again with the new value. A value picked before stays in the cell, as on the record form.
  - **One lookup hop** (`{ $record: 'product.family' }`) follows the same rule. The hop's row is read when the picker is first opened, so opening a page with many lines sends no extra request. A hop reads the stored row; a path through the line's relationship to its parent reads the parent on screen (see the entry for #45389).
  - **An empty cell** leaves the entry out, as on the record form.
  - **A line started with Add** holds its cells and the child object's static defaults. A copy of a line holds what its source held, except in a column the user may not edit.
  - **While a hop is read**, an open list says "Loading". This holds on the record form too, where the list used to say "no options" until the hop had answered.
  - **`@objectstack/spec`.** The descriptions of `lookupFilters` and of an entry's `value` name the line grid beside the record form. No key and no shape changes.
  
  Nothing to migrate. A field that already declares a `{ $record }` entry offers fewer candidates in the lookup cells of a line grid than before: the ones that fit the line.
- 17c7dd1: feat(ui): the title of a `record:line_items` block can be written per language (#44946)
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  `title` on a `record:line_items` block now takes the label type that `record:related_list.title` takes: plain text, or one text per language, such as `{ en: 'Invoice lines', 'zh-CN': '发票明细' }`. The panel shows the reader's language. Plain text is drawn as before, and a block with no title still reads the localized "Line Items".
  
  <!-- adr-0087: not-required (no-migration-prescription) every title that was valid stays valid and keeps its meaning -->
- dba742f: feat(ui): a lookup cell of a line is limited by the header it is entered under, as the header stands on screen
  
  Clause-②: yes (widening)
  Metadata-protocol: semantic
  
  An order line can limit its special price to the order's customer: `{ field: 'customer', operator: 'eq', value: { $record: 'order.customer' } }`. The line read the stored order. A line that was not saved yet offered every special price, and a saved line kept offering those of the old customer until the new one was saved.
  
  - **The header counts as it stands on screen.** A path through the line's relationship to its parent reads the parent with its changes not saved yet, on a saved line and on one started with Add. When the value changes, the picker asks again. While it is empty, the entry is left out. This holds for the lines of a master-detail entry form (a new record included) and a line's full form there, for a record page's body table in its edit state, and for `record:line_items`.
  - **`+ New` in such a picker** opens with the header's value filled in, as it does for a value of the line itself.
  - **`record:line_items` starts a new line on the child object's static defaults**, as the entry form and the record page's body table do. A default of a field the panel draws no column for counts in a filter too. A line that only holds defaults is not saved.
  - **Add line in the Edit form of a parent with lines** follows a changed lookup or multi-value field of the parent at once, when the child's `create.visibleWhen` reads it.
  - **What is not read.** A `record:line_items` whose parent is not the page's own record does not hold that parent: a saved line reads it as stored, and a new line leaves the entry out.
  - **`@object-ui/components`** adds `FormLiveValuesContext`: a host that provides it is handed the values the form below it holds, at the start and after each change.
  - **`@object-ui/fields`** adds `withLineHeader` and `headerFieldsRead`, for a host that edits lines under a header of its own.
  - **`@objectstack/spec`.** The descriptions of `lookupFilters` and of an entry's `value` say what a line reads of its parent. No key and no shape changes.
  
  Nothing to migrate. A field that already declares a path to the parent offers fewer candidates on a new line than before: the ones that fit the header.
- 0538da3: feat(spec,ui): a details section can draw its pictures large, and a read-only lines table can leave itself out when it has no line
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  Two optional keys, for the screen and for a printed page alike. A page that writes neither is drawn as before.
  
  - **`imageSize: 'large'`** on a section of `record:details` draws every picture of its `image` and `signature` fields, whole, two beside each other over the full width of the section. Omitted or `'small'`, a field keeps its thumbnail: at most three pictures and "+N", cropped to squares. An `avatar` field is not affected.
  - **`hideEmpty: true`** on `record:line_items` leaves the block out, its title included, once its lines were read and there is none. While they load, and when they could not be read, the block is drawn. It needs `readonly: true` beside it and is refused without it, because an editable table holds the Add button for the first line.
  
  ```ts
  { type: 'record:details', properties: { sections: [{ fields: ['pictures'], imageSize: 'large' }] } }
  { type: 'record:line_items', properties: { childObject: 'erp_check', relationshipField: 'inspection', columns: [{ name: 'what' }], readonly: true, hideEmpty: true } }
  ```

### Patch Changes

- 038c0ac: refactor(ui): the body-table error marks and the selector that reads them are exported, so a rename on one side fails a test
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `@object-ui/plugin-form` now exports `BODY_TABLE_ROW_ERROR_ATTR` and `BODY_TABLE_ERROR_ATTR`, the two attributes `RecordBodyTableEditor` draws on the reasons a refused save lists under a body table, and draws them by those names. `@object-ui/plugin-detail` now exports `BODY_TABLE_ERROR_SELECTOR`, the selector a record page uses to find those reasons when it opens the tab that holds one. A test in `@object-ui/app-shell` pins the selector to the two names. Nothing a user sees changes; the attribute names and the selector string are unchanged. The selector is not built from the exported names; the app-shell pin is what ties the two.
- 4bdc4d4: perf(ui): the remaining ui value imports of zod-free spec helpers read `@objectstack/spec/browser-safe`, and a lint guard keeps them there
  
  Clause-②: no
  Metadata-protocol: none
  
  - **ui imports switched.** Every ui source file that value-imported a name `@objectstack/spec/browser-safe` serves from another spec entry (`@objectstack/spec`, `/ui`, `/data`, `/kernel`, `/shared`) now takes exactly those names from `./browser-safe`; its other spec imports stay where they were, and a declaration left holding only types became `import type`. Same objects, so no behaviour changes. The console's app shell is among them and ships in `@object-ui/console`.
  - **Guard.** The ui lint config refuses such an import in ui source (tests and stories excepted). The name lists are derived from `packages/spec/src/browser-safe/index.ts` when the config loads, never copied, and a type-only import is never refused.
  - No schema, parse, accepted value, default or refusal text changes.
- 83b3d03: perf(ui): the console's packages read zod-free spec helpers from `@objectstack/spec/browser-safe`
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **New on `@objectstack/spec/browser-safe`** (re-exports only, each already declared in a zod-free module and the same object its home subpath serves): `isCustomizationPackage`; the field value-type families `BOOLEAN_VALUE_TYPES`, `SINGLE_OPTION_TYPES`, `CALENDAR_DATE_TYPES`, `CLOCK_TIME_TYPES`, `COMPUTED_VALUE_TYPES`, `FILE_REFERENCE_TYPES`, `INSTANT_TYPES`, `STRING_VALUE_TYPES`; `isExtensionFieldName`, `BASE_FIELD_DISPLAY_WHITELIST`, `resolveFieldHistory`; `BUILTIN_MEMBERSHIP_ROLE_OPTIONS`; `PAGE_TEMPLATE_OPEN_GRID`, `EXPRESSION_BINDABLE_TEXT_KEYS`, `formExplicitlyWithdraws`; `recordChangeTriggerHookEvents`; `getMetadataCreateSeed`; `isPublicFormServedField`; and the list-view grouping helpers `compileListViewGroupRowsQuery`, `COLUMN_SUMMARY_AGGREGATION`, `LIST_VIEW_GROUP_COUNT_ALIAS`, `columnSummaryAlias`, `columnSummaryNodeFunctions`, with the `QueryInput` type the last of them returns a query of. The entry's built graph still links no `zod`.
  - **ui imports switched.** 160 ui source files whose every spec value import is served by `./browser-safe` now take those values from it (type imports stay on their home subpaths as `import type`). Same objects, so no behaviour changes; a file no longer reaches a protocol subpath's schema graph through a plain helper.
  - No schema, parse, accepted value, default or refusal text changes.
- 49a5c8c: feat(console): a first working calendar no longer starts from an empty form
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Creating a working calendar in Setup → Working Calendars now gets three helpers:
  
  - **Fill standard week** under Monday fills Monday to Friday with 09:00-18:00 in one click. Saturday and Sunday are left as they are. The weekdays are never filled in on their own: a calendar saved with a blank weekday still treats it as a day off, for the form and for every API, seed and import writer alike.
  - **Code** is filled from the name while you have not typed a code of your own, for example "China Standard" gives `china_standard`. A name with characters outside the code's alphabet, such as a Chinese name, fills nothing, and you type the code yourself.
  - **Maintained From / Through** open on the current year, 1 January to 31 December. Within 60 days of the year's end the range runs to the end of next year instead, so a new calendar does not appear under "Needs Maintenance" on the day it is made.
  
  Editing a saved calendar is unchanged.
  
  **Holidays & Workday Swaps** (`sys_work_calendar_exception`) is now named as Setup's menu names it, instead of "Calendar Exception". Its Calendar field now offers to create a calendar from the picker, so an organization entering its first holiday can make the calendar in place.
  
  For authors of custom forms: two field widget hints are new, `work-calendar-code` and `work-calendar-week`. Both are drawn as a plain text box everywhere except a create form, and nothing stored or accepted by the server changes.
- 63416b1: Clause-②: no (no published schema key added; ADR-0035's existing split is honoured, not widened)
  Metadata-protocol: none
  
  A child table entered on a parent's New or Edit form is now headed with what names it instead of the fixed "Line Items" (「明细行」). With no authored title (the child FK's `inlineTitle`), the heading is the label of the parent field group that places the table (`fieldGroups[].relatedList`), else the child object's plural label (its label when it declares none), both read the way the form's section navigation and the record page's related list already read them. "Line Items" stays only for a table nothing names. The record page's line-items panel block keeps its own default. (objectstack#41075)
- 2b031ff: Clause-②: no (a renderer default for one field type; no published key)
  Metadata-protocol: none
  
  An `address` field now takes the whole row on derived New and Edit forms, the way a `textarea` does, instead of one cell of a two-, three- or four-column grid where its five inputs stacked into a tall, narrow block beside empty cells. The detail view gives it the whole row too, so a record reads the address at the same width in view and edit. Inside the field, street keeps its own row and city, state, postal code and country sit four across once the field is wide (two by two when it is narrow, as before); input ids, order, values and labels are unchanged. An authored `span` or `colSpan` still wins. `location` and `geolocation` keep one cell: their editors are coordinate inputs and buttons and draw no map. The `FormFieldSchema.span` description in `@objectstack/spec` now names `address` among the types `'auto'` gives the full column count; no key, value or shape changes. (objectstack#41097)
- 0d1ff1d: feat(spec)!: a relationship field's `inlineEdit`, `inlineColumns` and `inlineAmountField` retire; the parent's placing field group carries them as `inlineEdit`, `formColumns` and `amountField`
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: #42177
  
  <!-- adr-0087: registered field-inline-grid-keys-to-placing-group, field-inline-grid-keys-to-placing-group-retired -->
  
  **BREAKING** FROM `field.inlineEdit` / `field.inlineColumns` / `field.inlineAmountField` on a `lookup` or `master_detail` field TO `fieldGroups[].inlineEdit` / `fieldGroups[].formColumns` / `fieldGroups[].amountField` on the parent's field group that places the child (`relatedList`). How the parent's form edits a child is the parent's layout, not the relationship's (ruling 7732150933 on #41407), and since 19.0 a child reaches the parent's form only through such a group, so the three keys move there. Each value moves unchanged. No switch restores the field keys.
  
  - **Refused.** The three field keys are `retiredKey()` tombstones: authoring one fails `tsc` and the parse, with a prescription naming the group key, at `os validate`, `os build` and `os lint`. They were removed in `@objectstack/spec` 19.1.0.
  - **Conversion** (protocol 19, `field-inline-grid-keys-to-placing-group`, applied after `master-detail-amount-field-defaulted` so that entry still reads a child's `inlineAmountField`; `os migrate meta --from 19.0`, stored rows and built artifacts): on a relationship whose parent is in the stack, each value moves onto the group the served parent draws for the child (a `.custom` extension's `fieldGroups`, else the parent's own, else an extension's `place[].group`). Where that group already declares the key, the field's value is deleted and the group's stands. Where no group places the child, the form never inlined it, so the key is deleted with a notice that names the group to add. Where the parent is not in the stack, a source keeps the key and reports a TODO; a built artifact deletes it with a notice naming the group key to write. On a field that is not a relationship, the keys are deleted.
  - **Stored rows** (`applyConversionsToStoredItems`, new in `@objectstack/spec`): the doors that read every stored object row together convert them as one batch, so a stored child row's values land on its stored parent row's placing group (same environment, same state, any package). The boot hydration (`@objectstack/metadata-protocol` `loadMetaFromDb`) and the metadata service's plural read (`@objectstack/metadata` `DatabaseLoader`) serve the moved values without writing; `os migrate meta --stored --apply` re-saves both rows. A one-row read (a single item's read, a Studio edit) still deletes the child's keys with a notice, so run the stored pass before editing such a child in Studio. Where the parent has no placing group, or is not a stored row, the keys are deleted with a notice. Where a bare `relatedList: '<child>'` names two relationships of the child, the first one's values move and the second one's notice names both.
  - **Readers.** `attachInlineSubforms` (app shell), `deriveDetail` / `MasterDetailForm` / `RecordBodyTableEditor` (plugin-form), `defineStack`'s identity-only column check and the lint's field-consumer, option-label and form-factor rules read the placing group only. A stored field value is no longer read beside a group. `MasterDetailForm` reads the parent's field groups off the schema its header form already loads.
  - **Studio.** The field form no longer offers the three keys; the object form's field-group repeater offers `formColumns`, `inlineEdit` and `amountField`, and their help no longer names a relationship-field fallback (all 11 locales).
  - **Lint.** `columns` on a field names the placing group's `formColumns` in its hint. A placing group's `formColumns` and `amountField` are judged and credited against the child.
  - **Tests and comments only.** `@object-ui/types` retypes the grid field's `columns` to the spec's `InlineGridColumn`; `@object-ui/fields`, `@objectstack/metadata-core` and `@objectstack/platform-objects` change comments, translations and tests; `@objectstack/cli` and `@objectstack/scenarios` change tests and the lint corpus only. The FLS classification and the SQL driver's column map keep the three keys, because a stored body may still carry them until it is converted.
  
  Fix: move each value onto the parent's field group whose `relatedList` names the child:
  
  ```ts
  // FROM — on the child object
  fields: { invoice: { type: 'master_detail', reference: 'invoice', inlineEdit: 'grid', inlineColumns: [{ name: 'product' }, { name: 'quantity' }], inlineAmountField: 'amount' } }
  // TO — on the parent object
  fieldGroups: [{ key: 'lines', label: 'Line Items', relatedList: 'invoice_line', inlineEdit: 'grid', formColumns: [{ name: 'product' }, { name: 'quantity' }], amountField: 'amount' }]
  ```
  
  `os migrate meta --from 19.0` lists the entry `field-inline-grid-keys-to-placing-group`.
- 9c40ffc: feat(spec)!: a relationship field's `relatedListTitle` and `inlineTitle` retire; the titles are the parent's `relatedLists` entry `label` and the placing field group's `label`
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: #42177
  
  <!-- adr-0087: registered field-title-keys-to-parent, field-title-keys-to-parent-retired -->
  
  **BREAKING** FROM `field.relatedListTitle` / `field.inlineTitle` on a `lookup` or `master_detail` field TO the parent's layout: the `label` of the parent's `relatedLists` entry `{ list, label }` titles the related list, and the `label` of the parent's field group that places the child (`relatedList`) heads the placed table. A child's title on the parent's page is the parent's layout, not the relationship's (ruling 7732150933 on #41407). The translation keys move with them: `objects.<child>.fields.<field>.relatedListTitle` → `objects.<parent>._relatedLists.<list>.label`, and `.inlineTitle` → `objects.<parent>._sections.<group>.label`. No switch restores the field keys.
  
  - **Refused.** Both field keys, and both `FieldTranslationSchema` keys, are `retiredKey()` tombstones: authoring one fails `tsc` and the parse, with a prescription naming the parent key, at `os validate`, `os build` and `os lint`. They were removed in `@objectstack/spec` 19.1.0.
  - **Conversion** (protocol 19, `field-title-keys-to-parent`; `os migrate meta --from 19.0`, stored rows and built artifacts):
    - `relatedListTitle` becomes the `label` of the parent's entry for the list (`list` is the child, or `<child>.<field>` when the child has several relationships to the parent). Where the parent declares no `relatedLists`, the entry is written with `'*'` after it, so every other list keeps its place. A bare entry becomes `{ list, label }`; an entry that already has a `label` keeps it. Where the parent lists other entries but no `'*'` and not this list, the list shows no tab: a source keeps the key and reports a TODO (list it or drop the title), and a built artifact or stored row deletes it with a notice. Two such lists still draw without a tab, and both lose the title, headed by the child's plural label instead: a table a field group of the parent places, and a list another package brings.
    - `inlineTitle` becomes the `label` of the field group that places the child **only when that group holds the table alone**. When the group also holds fields, its label heads those fields and the table, so it stands and the `inlineTitle` is dropped with a notice. Where no group places the child, the form never inlined it, and the key is deleted.
    - A translation string moves to the parent key, unless that key already holds a string of its own (which stands). Where `inlineTitle` replaced a group's label, the group's old string translated the old label, so the moved string replaces it. A string whose title was deleted is deleted. In sources, a parent outside the stack keeps the key and reports a TODO; a built artifact deletes it with a notice.
  - **Stored rows** (`applyConversionsToStoredItems`): object rows convert as one batch, as in 19.1's grid-key move. A stored translation row now converts with the stored object rows of its `state` beside it, so its strings land on the parent's keys. The boot hydration (`@objectstack/metadata-protocol` `loadMetaFromDb`) and the metadata service's plural read (`@objectstack/metadata` `DatabaseLoader`) serve the moved strings without writing. `os migrate meta --stored --apply` re-saves the rows. A one-row read or save of a translation row still deletes the strings with a notice, so run the stored pass first.
  - **Paired `.custom` arrangement** (`@objectstack/objectql` `applyCustomArrangement`, ADR-0146 D10 amended): a `.custom` `relatedLists` entry that shows a list and has no `label` of its own now keeps the `label` the replaced entry for that exact list had (the owner's, or a placement's), so a title the conversion moved onto the owner's entry still shows under the arrangement. Only `label` is carried; a hidden entry carries nothing, and a bare child name over an owner `child.field` entry carries nothing (the served list would not be the translated one), so that case still loses the title. This also keeps an owner label authored before 19.1, which a bare arrangement entry used to drop. The lint's `_relatedLists` orphan rule and `os i18n extract` fold the same way.
  - **Readers.** The i18n resolver no longer overlays either field key. The record page reads a related list's title from the parent's entry (`deriveRelatedLists`), and the app shell no longer copies the FK's `inlineTitle` onto a placed table (`MetadataProvider`): the placing group's section heads it. `os i18n extract` / `os i18n check` walk neither field key, and the save door's translated-echo restore no longer treats them as field slots.
  - **Studio.** The field form no longer offers the two keys (all 11 locales). The object form's `relatedLists` entries and field-group repeater carry the titles.
  - **Tests and comments only.** `@object-ui/plugin-form` changes a comment. `@objectstack/cli` changes tests and the lint corpus. `@objectstack/platform-objects` drops the two form rows' translations. The FLS classification and the SQL driver's column map keep both keys, because a stored body may still carry them until it is converted.
  
  Fix: move each title onto the parent:
  
  ```ts
  // FROM — on the child objects
  fields: { account: { type: 'lookup', reference: 'account', relatedListTitle: 'Open Invoices' } }       // invoice
  fields: { invoice: { type: 'master_detail', reference: 'invoice', inlineTitle: 'Line Items' } }        // invoice_line
  // TO — on the parents
  relatedLists: [{ list: 'invoice', label: 'Open Invoices' }, '*']                                       // account
  fieldGroups: [{ key: 'lines', label: 'Line Items', relatedList: 'invoice_line', inlineEdit: 'grid' }]  // invoice
  ```
- bcf1c62: fix(plugin-form, fields): a starting line nobody edited no longer counts in the master-detail subtotal, the grid footer total or the stored total
  
  Clause-②: no
  Metadata-protocol: none
  
  A create form's seeded blank lines (`initialRows`) start on the child's defaults and are skipped by the save until edited. When the amount column carried a non-zero default, those lines were still added to the on-screen subtotal and to the parent `totalField` written in the batch, so the stored total disagreed with the lines actually saved. `sumRows` now skips a line still marked untouched, the same rule the save applies, at every caller (the form's totals stack, its create-time `totalField`, and the line-items panel's rollup).
  
  The grid's footer total (`sumColumn`, drawn under the declared total column) skips the same untouched lines, so on a form with no totals stack the footer matches what the save writes.
- d095f51: fix(plugin-form): a master-detail New or Edit dialog is wide enough for its line-items grid
  
  Clause-②: no
  Metadata-protocol: none
  
  A New or Edit dialog that draws a record together with its line items (a form with `subforms`, such as an invoice and its lines) took its width from the header fields alone, at most 1024px. The line-items grid keeps a minimum width per column and scrolls sideways below it, so at common desktop widths (1280 and 1440) the last columns of a typical line grid sat past the dialog's right edge; on platforms whose scrollbars are drawn only while scrolling, nothing showed that they were there. On the showcase invoice, the line Amount column read "Amou".
  
  Where the author declared no `modalSize`, this dialog is now up to 1152px wide, still 1rem inside the window on each side. Every column of the showcase invoice's line grid now shows at 1280 and 1440. A narrower window, the phone sheet, and a grid wider still keep the grid's sideways scroll. An authored `modalSize` is drawn as written, maximize still fills the window, and a dialog without line items is unchanged.
- bcef343: fix(ui): a lookup cell in an inline child grid honours the child field's `lookupFilters` and `allowCreate`
  
  Clause-②: no
  Metadata-protocol: none
  
  On a parent form whose child collection is edited as a grid (`inlineEdit: 'grid'`), a lookup cell's picker used to ignore the child field's `lookupFilters` and `allowCreate: false`: it listed every record of the target object and offered "+ New". The same field on the record form honoured both. Now the cell's picker sends the field's filters with its candidate query, the browse-all dialog uses the same filters, and "+ New" follows `allowCreate`. This holds whether the grid's columns are derived from the child object or authored as `inlineColumns`. An authored lookup column that points at another object than the field's target does not take the field's filters.
  
  A `{ $record }` entry in `lookupFilters` reads the line being edited (objectstack#44929). While the value it names is empty, the entry is left out of the cell's query and the other entries still apply.
  
  Nothing to migrate.
- 86e3be6: feat(console): a control-plane host can show times in each viewer's own time zone
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A host that serves `viewerTimeZone: true` in `GET /api/v1/runtime/config` makes the Console render every instant in the viewer's browser time zone instead of the zone `GET /api/v1/auth/me/localization` answers. It is meant for the cloud control plane, which has no workspace time zone and whose customers span zones. Currency and locale stay the served ones, and a `{today}` the Console itself resolves follows the zone shown. Values that must match the server keep the organization's zone, which `useLocalization()` now also answers as `organizationTimezone`: the zone a create form pre-fills in a required time-zone field, and the day an exchange-rate preview uses.
  
  No other host changes: without the key, a workspace or environment Console renders in the workspace's time zone, else the deployment's default, as before. The `datetime` display contract in `@objectstack/spec` now names this one exception. `@object-ui/app-shell` exports `isViewerTimeZoneDeclared()`.
- afd853c: fix(spec, rest, ui): a form with child rows no longer overwrites a newer save without a version check
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  An operation of the cross-object batch (`POST /api/v1/batch`) may now carry `expectedVersion`, the token the single-record door takes as `If-Match` or a body `expectedVersion` (typically the `updated_at` the client read). Update and delete only. Every token of the batch is compared the way that door compares it, before the first operation runs, against the record as it stood when the batch began, so a line write that recomputes its header's roll-up is never a conflict for the header written after it. A stale token refuses the whole batch with `409 CONCURRENT_UPDATE`, carrying `currentVersion`, `currentRecord` and `failedOperation`, and nothing in the batch is written. An empty or blank token, or one on an operation that addresses a record the same batch creates, is refused `400 VALIDATION_FAILED`, and a token on a create is refused by the schema. Each record the caller can read is locked from that comparison until the batch commits, so of concurrent batches holding the same version one commits and the others are refused; on a database without row locks (the in-memory and MongoDB drivers) the comparison is only a read before the write, and both may commit. Operations without a token run as before. A client that already sent an `expectedVersion` key on a batch operation, which the server used to strip and ignore, now has it judged; an older server still strips it and writes unguarded. A JSON `null` token is refused `400`, where the single-record door reads a body `null` as no token. The check is `ObjectStackProtocolImplementation.assertRecordVersion`, the version check of `updateData` / `deleteData` on its own; a protocol without it refuses a versioned batch `501` rather than write it unguarded.
  
  The master-detail form (a record with child rows, in every form layout) now sends each update and delete with the version of the record as the form read it, and the version its own last save returned once it has saved. A stale save opens the same "Save conflict" dialog the other record forms open: Keep editing leaves the form and its draft as they were; Overwrite sends the batch again with the version the 409 named. Before, the stale save answered 200 and replaced the other user's change, with a success toast. `BatchTransactionOperation` gains the optional `expectedVersion`, and the client-side batch emulation forwards it as each write's `ifMatch`.
- f4c32f6: Object lists and record pages download much less schema code before their first paint (objectstack#42813)
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **Console**: a list or record page no longer waits for the `zod` schemas that only a later step needs. A list waits for the schemas its address is checked with only when the address or its draft carries a filter, sort or grouping. The schema that checks a redirect after a form is submitted loads at the submit, and the one that reads a bulk action's per-row answer loads with that answer. Each check reads the same schema as before. The permission schema, and the view and expression schemas it reaches, still load on every page.
  - **`@object-ui/plugin-form`**: if the schema that checks an authored redirect cannot load after a record was saved, the form reports the redirect as refused. The record stays saved.
  - **`@object-ui/plugin-grid`**: if the schema that reads a bulk action's per-row answer cannot load, the result says the answer could not be read. It is never shown as a full success.
  - **New on `@objectstack/spec/browser-safe`** (each the same object its home subpath serves; the entry still links no `zod`):
    - `headingsOf`, `stripBodyTags` and `BodyHeading`
    - `canServeApiOperation`, `resolveInjectedSystemColumns`, `isInlineRowFormOffered`, `platformProvisionsStorage` and `isAggregateCompatibleWithFieldType`
    - `resolveUserActionTransfer`, `expandViewContainer`, `deriveColumnSummary`, `isColumnSummaryCompatibleWithFieldType` and `listViewGroupOrderColumn`
    - `EXPLAIN_BATCH_MAX_RECORD_IDS`, `SECTION_HEADING_COUNT_HOLE`, `SECTION_GROUPS_REMAINDER`, `isSectionGroupsRemainder`, `bulkConfirmTemplateRoots` and `BULK_CONFIRM_COUNT_ROOT`
    - the types `InjectedSystemColumnName`, `InjectedSystemColumnPlan` and `UserActionTransferResolution`
  - **New names**, on their home subpath and on `browser-safe`:
    - `CLOCK_TIME_VALUE_PATTERN` (`/data`), the pattern a `time` value is judged by
    - `isSnakeCaseIdentifier` (`/shared`), which answers what `SnakeCaseIdentifierSchema` answers
    - `LIST_VIEW_DECLARED_KEYS` (`/ui`), the keys `ListViewSchema` declares
    - `LIST_VIEW_DEFAULT_PAGE_SIZE` (`/ui`), the default of `pagination.pageSize`
    - `RECORD_QUICK_ACTIONS_LOCATIONS` (`/ui`), the values of `RecordQuickActionsLocationSchema`
  - No schema, accepted value, default or refusal text changes.
- 66e358a: fix(console): an open dialog keeps what was typed when the session renews, and opens at its final width
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  An open create or edit dialog could go blank while someone was typing in it. When any API answer carried a renewed session token, the console read the session again, treated the unchanged person as a new one, reloaded their organization list and redrew the whole page, so the dialog came back empty. A renewal for the same person now leaves the page as it is. A person whose fields changed, or a different person, is still taken as before.
  
  The New and Edit dialogs, and a create or edit an action opens, also opened narrow and widened a moment later on any object with more than six fields, because the dialog counted its fields only after reading the object's definition. The console already holds that definition when it opens the dialog and now hands it over, so the dialog has its final width from the first paint. `ModalForm` gains an optional `objectDef` prop for this; a host that does not pass it sees no change. No metadata changed. Nothing to migrate.
- efe1d9f: fix(plugin-form, components, fields): the wizard form's step buttons and a filter value's remove button are 44 px tap targets on a phone, and a disabled tags field keeps its tags
  
  Clause-②: no
  Metadata-protocol: none
  
  Below the `sm` width, the Cancel, Back, Next and submit buttons of a wizard form are 44 px high. In the filter builder's list of values (the `in` and `not in` operators on a field with no options), the button that removes a value can be tapped in an area of 44 by 44 px that lies over no other control, a value is drawn 32 px high and shortens its text rather than stick out of the box, and the input is 44 px high with 16 px text. From `sm` up these sizes do not change.
  
  A `tags` field that is disabled no longer changes at any width: its remove buttons are disabled and dimmed, and Backspace, Enter, a comma and leaving the input write nothing. Text typed before the field was disabled stays in the input.
- b925968: fix(plugin-form): a stale save of a record page's line grid asks before it overwrites
  
  Clause-②: no
  Metadata-protocol: none
  
  When two people edited the same line in the line grid of a record page (`record:line_items`), the second save replaced the first person's value and reported success. The second save now opens the Save conflict dialog, with **Keep editing** and **Overwrite**, as the record form's save does.
  
  - Every changed or removed line is checked against the version the grid read, or the version its own last save returned.
  - A `totalField` total is checked against the version of the page's record. When the grid's parent is not the page's record, the total is written unchecked, as before.
  - **Keep editing** writes nothing and keeps the edited lines.
- a2c00fb: fix(core,plugin-form): Overwrite in the save-conflict dialog over the client batch emulation re-keys only the stale record and does not write the same changes twice
  
  Clause-②: no
  Metadata-protocol: none
  
  On a data source without a transactional batch, a form with child rows is saved by running each write in turn (`emulateBatchTransaction`). When one of those writes was refused as stale, choosing **Overwrite** sent the whole batch again with every version token dropped: the writes that had already landed ran a second time, and a second stale record in the same save was overwritten without a dialog.
  
  - **`@object-ui/core`.** The emulation's refusal now names the failing operation in `details.failedOperation` (`{ index, object }`), the same place and shape a refused server batch uses, and lists in `details.committedOperations` (`{ index, result }`) the operations that ran and stay written: every update and delete before the refusal, and a create whose rollback delete failed.
  - **`@object-ui/plugin-form`.** `saveBatchWithOcc` re-keys only the refused operation to the version the conflict named, keeps every other operation's token, and leaves out what is already written, so a second stale record opens a second dialog. The result is still index-aligned with the operations the caller passed, and a write that landed before **Keep editing** is remembered, so the next save from the same form does not meet it as a conflict.
- 1b49687: fix(plugin-form): saving only the lines of a record leaves its header as stored
  
  Clause-②: no
  Metadata-protocol: none
  
  Editing a record together with its child rows (an invoice and its lines) and saving only a line also wrote every header field as the form first read it. A header value another person had changed in the meantime went back to the old one. Such a save now writes the lines alone.
  
  - A header field is written only when the user changed it.
  - A `totalField` total is written only when it differs from the stored total.
  - A save with nothing changed sends no request and closes as saved.
  - `onSuccess` always receives the header record. When a save that closes the record wrote its header last, it used to receive the first line's result.
  - A save that did change the header is still checked against the version the form read, and a stale one still opens the Save conflict dialog.
- ec24f6b: Clause-②: yes (widening)
  Metadata-protocol: none
  
  A save made while the environment is still starting says so, and keeps what was typed (objectstack#43218).
  
  - When the server answers a save with its declared "starting, nothing was executed" answer (`503` with `retryable: true` and `retryAfterSeconds`), the form stays open with every value, the save button is offered again, and a warning in the form reads: "The environment is starting up, so this save was not submitted. Everything you entered is still here. Click "Save" again in a moment." It names the form's own button ("Create", "Submit"). Nothing is sent again by itself.
  - The same is said by record forms, form pages, a record page's edit mode, a field edited in place, a line items panel, a list cell, and the fill-in dialog for required fields.
  - A save that got no answer (a dropped connection, a timeout), a plain `503` and every other refusal read as before: the server may have written those, or gave its own reason.
  - New in `@object-ui/react`: `isNotExecutedAnswer(error)` tells that answer apart, and `notExecutedSaveMessage(error, t, { button })` returns the sentence, or `null` for any other failure. A custom save surface can ask it about the error of its write before its own error handling.
- aa6879e: fix(plugin-form): on a phone, a wizard form's step buttons stay inside the form in every language
  
  Clause-②: no
  Metadata-protocol: none
  
  Below the `sm` width, the step counter of a wizard form stands on a line of its own above the buttons. When Cancel, Back and Next are together wider than the form, Back and Next move to the line under Cancel, and a button whose text is longer than a line wraps it. Before, in German, French, Spanish and Portuguese the Next button was cut off at the screen's edge and the page scrolled sideways. From `sm` up nothing changes.
- 7a0d99f: fix(app-shell): a stale save of a record page asks before it overwrites another person's change
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  When two people edited the same record with **Edit** on its record page, the second save replaced the first person's change and reported success. The second save now opens the Save conflict dialog, with **Keep editing** and **Overwrite**, as the record form's save does.
  
  - The record is checked against the version the page showed when the first field was changed, and each changed or removed line against the version its table read. One stale record or line stops the whole save, and nothing is written.
  - **Keep editing** keeps every edit. Leaving with **Cancel** after that reads the page again, so it shows the other person's change.
  - A record or line whose object keeps no `updated_at` is saved unchecked, as before.
  - `@object-ui/plugin-form` now exports `useOccSave` and `masterDetailBaseRecords`, the guarded save its forms use, for a host that saves a record itself.
- b7655d7: fix(ui): the tree view shows every record it counts, and a tree field's picker no longer offers the record itself
  
  Clause-②: no
  Metadata-protocol: none
  
  When stored records are each other's parent (A under B while B is under A), the tree view showed neither them nor anything below them, while its footer still counted them. One record of such a loop now stands at the top level, the first in the list's order, and the others nest under it, so each record can be opened and its parent corrected.
  
  On an edit form, the picker of a `tree` field no longer lists the record being edited. It still lists the records below it. Editing a `tree` field directly in a grid or on a record page is unchanged and still lists the record itself. A plain lookup to the same object is unchanged too.
  
  In the full record picker, a `lookupFilters` entry that only leaves one record out by its id (`id`, `ne`) no longer adds an "Id" box to the filter panel. The entry still applies.
  
  The server still accepts a save that makes a record its own ancestor.
- f29e1e2: feat(ui): Duplicate in a record page's More menu opens the create form filled from that record
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A record page's More menu now holds "Duplicate". It opens the object's ordinary create form with the record's values in it, and nothing is stored until Create is pressed. A line at the top of the form names the source record, says which state field started over, and lists what is not copied (child records and attachments).
  
  The copy carries every field the create form asks for, assignee and dates included, with these exceptions: a unique field is left empty, a field a `state_machine` validation governs returns to its create-time value, and numbers, formulas, roll-ups, read-only and system fields are left to the server. A field the person may not read, a password, a secret or a masked value is never carried. Files are carried as references, and the server gives the new record its own copy. A saved copy opens on its own page.
  
  Duplicate is offered where New is, to a person who may create records of the object, and not on an object that sets `enable.clone` to `false`. The clone endpoint (`POST /api/v1/data/:object/:id/clone`) is unchanged.
  
  Additive exports and keys: `isStateMachineField` and the `recordDuplicate` affordance row in `@object-ui/core`, an optional `notice` on `ModalFormSchema` in `@object-ui/plugin-form`, and five `form.duplicate*` texts in every language pack.
- cb1c7ec: fix(plugin-form): in a right-to-left language, a wizard form's progress line and arrows follow the page's direction
  
  Clause-②: no
  Metadata-protocol: none
  
  In Arabic, the line between two steps of a wizard form now joins them. Before, it started on the outer side of a step, ran to the edge of the card and stopped short of the next step. The arrow in Next now points left and the arrow in Back points right, and the space beside an icon, a step's label and the step counter is on the correct side. Left to right nothing changes.
- 84ee428: fix(plugin-form): on the desktop, the progress line of a wizard form runs beside the names of its steps, not through them
  
  Clause-②: no
  Metadata-protocol: none
  
  The line that joins two steps started beside the step's circle and ran behind the step's name, so the name of a finished step looked crossed out. The line now starts after the name and ends at the next step's circle, left to right and right to left. When the steps do not fit beside each other, the row wraps instead of running out of the form, a Chinese or Japanese name is not broken between its characters, a name on two lines starts at its circle, and the circles stay round. On a phone, where the names are hidden, nothing changes.
- aaebe54: fix(ui): dialogs, selects, tabs, menus, the phone back arrow and `US$` read right to left in Arabic
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  In the Arabic console:
  
  - The close button of a dialog and a side sheet sits at the end of the title's line. It covered the title's first word.
  - Select fields, tabs with everything inside them, menus, sub-menus, radio groups and sliders read right to left, and the arrow keys move the way the page reads. A language change reaches them without a reload.
  - The back arrow in the phone headers of a list, a record and the comments page points right.
  - A money value and a money field show `US$`, not `$US`, and so for every symbol that starts with Latin letters (`CA$`, `CN¥`). The text on screen holds one invisible left-to-right mark after the symbol; stored values, exports and the cell copy do not.
  
  A left-to-right console looks the same as before.
  
  `@object-ui/components` exports `TextDirectionProvider`. An app that mounts its own `I18nProvider` puts it once, right inside that provider; without it the Radix controls stay left to right, as before.
  
  `@object-ui/core` and `@object-ui/i18n` export `keepCurrencySymbolOrder(text)`, for code that formats money with `Intl` itself. `formatDisplayNumber` and `formatCurrency` already apply it, and it changes right-to-left money text only.
- f6b59e6: The description of `resetOnSuccess` now says what a form does when the key is left out. A create form placed in a page clears after a save and shows a line naming the new record, unless it declares `submitBehavior` or `navigateOnSuccess` (a tabbed form reads neither, so it clears then too); `resetOnSuccess: false` keeps the saved values. The text also says which forms do not read the key: a `formType` 'drawer' or 'modal' form, and a React `ObjectForm` with `subforms`, which clears after every create. The text changed in the page component schema, the React `ObjectForm` block contract, the component manifest and the references generated from them. No behaviour changed.
  
  Clause-②: no
  Metadata-protocol: none
- 75748cd: fix(ui): in Arabic, the icons of the list, board, view and comment menus stand on the right side of their text
  
  Clause-②: no
  Metadata-protocol: none
  
  In the Arabic console:
  
  - The icons in the menus of a list row, a list cell, a board lane, a view tab and a comment stand at the row's edge with the same gap to the label as in English.
  - The tick of the default view stands at the far end of its row, and the magnifier of the view manager at the start of its search box.
  - The toolbar of a comment opens at the far end of the comment, clear of the author's name.
  - A view tab keeps its padding and the gap to its menu button on the right sides.
  
  A left-to-right console looks the same as before.
- 88f5e50: fix(plugin-form): a page's cleared create form with child rows no longer stores a record of its defaults
  
  Clause-②: no
  Metadata-protocol: none
  
  A create form with child rows that sits in a page (`object-master-detail-form`) clears itself after a save. A press on
  Create in the cleared, untouched form now writes nothing: before, when the header required no field, it stored a second
  record that held only the defaults. One line above the fields names the new record and links to it, in place of the
  "Created" toast, until the next entry is started in the header or in the rows, as the plain, tabbed and wizard forms
  already do. A form whose host passes `onSuccess`, and an edit form, are unchanged.
- bece3e3: fix(ui): closing a record form returns keyboard focus to the control that opened it
  
  Clause-②: no
  Metadata-protocol: none
  
  After Escape, the close button, Cancel or a save, a record form in a dialog or a side drawer left focus on the page body, and the next Tab started at the top of the page. It now returns to the control that opened the form:
  
  - a form opened from a menu returns to the menu's button, and one opened from a picker returns to the picker's field;
  - when that control is no longer on the page, focus goes to its nearest control;
  - a save that opens another page or the new record's drawer does not pull focus back.
  
  An action's dialog that is replaced, while it is open, by one of another shape (centred by side, or side by centred) now also returns focus to the control that opened the first one.
- 5448a40: fix(console): a record locked by its status is labelled "Locked" and no longer "Closed"
  
  Clause-②: no
  Metadata-protocol: none
  
  An object that declares `closedStates` can lock a document in any status, such as a confirmed order. The Console labelled that record "Closed", which people read as a status it does not have. The label now says "Locked". Its tooltip, the greyed Edit, the notice on an edit form and the reason a list cell gives all say that the record can't be changed or deleted in its current status, as the server's refusal does. All eleven languages are changed. The translation keys (`detail.lockedClosed`, `detail.lockedClosedTooltip`, `grid.readOnlyReason.closedLocked`) keep their names, so a deployment's own translation of them still wins.
- e394e45: fix(ui): six page blocks drop a disabled package's withheld field instead of erroring
  
  Clause-②: no
  Metadata-protocol: none
  
  When an admin switches OFF a package that adds a field to an object, the server withholds that field: any read that names it answers `400 INVALID_FIELD`. The data views (grid, kanban, calendar, gantt, map, timeline, list) already prune the withheld field from their read and show the "left out" notice. Six page blocks did not — they named the field on the wire and drew a raw error box:
  
  - **`object-metric`** (`ObjectMetricWidget`) and **`element:number`** — the aggregate's filter is pruned of withheld fields before the read; the notice names what was left out. When the aggregate's own field is the withheld one, the block shows the notice sentence in place of the number.
  - **`object-tree`** (`ObjectTree`) — the query filter, column filters and cell filters drop withheld fields; the notice is drawn above the tree. When the parent (hierarchy) field is withheld, the tree shows the notice in its place.
  - **`record:related_list`** (`RecordRelatedListRenderer`) and **`record:line_items`** (`LineItemsPanel`) — the panel's own filter and its columns drop withheld fields; the notice names them. When the master-detail relationship field the panel is built around is withheld, the panel shows the notice in its place rather than reading.
  - **`record:reference_rail`** — a rail entry whose relationship field is withheld shows the notice on its card and issues no read for it; the other entries load as before.
  
  Dropping a withheld field from a filter does widen the result set — the clause that named it no longer narrows the read — so a block can show MORE records than before; the notice is what makes that widening visible, telling the reader a filter was dropped rather than letting rows appear unexplained. A withheld field is never silently ignored. The notice reuses `WithheldFieldsNotice`, and the field comes back when the package is enabled.
- 6b330f7: fix(ui): a unit cell in a document's line grid is the unit picker, not a box for the raw code
  
  Clause-②: no
  Metadata-protocol: none
  
  A unit code column of an editable line grid (a `text` child field declaring `unitConfig: { unitMode: 'code' }`, or the `unitField` a `record`-mode quantity of the same child object names) now offers the searchable unit list the record form already had: the organization's own units and the standard codes, by name in the reader's language, within the declared `unitDimension`. It stores the code and shows the unit's name; the read-only table and the at-a-glance line list show the name too. The cell keeps typing-first entry: Tab in, type letters of the name or the code, Enter to pick, Tab on. A code, or a unit's exact name, pasted into the cell is written as the code; text that names no unit opens the list searching for it. A stored code the list no longer offers stays shown until another is picked. Nothing is authored for this: the column takes the child field's declaration.
- 96e9a0e: fix(ui): in Arabic, more icons, counts and notes keep their gap on the side of the text beside them
  
  Clause-②: no
  Metadata-protocol: none
  
  In the Arabic console, in 153 more source files:
  
  - The gap between an icon and its label lies between the two. It lay on the icon's other side.
  - A count, a time or a button that belongs at the end of its row stands there, and so does the person's own message in the chat.
  - The line and the indent of a nested list in these files are on the side the page is read from.
  - A switch that is on keeps its thumb inside the track, now on the left. The thumb left the track to the right. Studio's two on/off switches for flows draw their own thumb and are not changed.
  
  Some screens still have the old gaps; a later change turns those. A left-to-right console looks as before.
- 016dc43: feat(ui): a new-record form shows the defaults it can work out, and keeps them current
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A field whose `defaultValue` is a CEL expression, such as `today()` or a date counted from another field, used to stay empty on a new-record form until the record was saved. The form now shows the value as it opens and works it out again each time a field it reads changes, so what the person sees is what the save stores. The day is the organization's, not the browser's.
  
  - It applies to every create surface: the page, drawer, modal, tabbed and wizard forms, the header and the lines of a master-detail form, and new rows of a record page's line table. Edit forms do not change.
  - A value a person typed or cleared is never replaced, and a value filled by a lookup's `lookupAutofill` wins over the computed default.
  - The computed default of a line's field that the person may not set is stored by the server: the form shows it where the person may read it and does not send it, so it is never the reason a save is refused.
  - Showing a default does not make the form dirty, and a line that holds nothing but computed defaults is still blank: it is not written and no total counts it.
  - A default the form cannot work out, `NOW()` and `now()` included, stays empty with "Set automatically when saved.", as before.
  
  New exports: `evaluateExpressionDefault` and the types `ExpressionDefaultAnswer` and `ExpressionDefaultScope` from `@object-ui/core`, `ComputedDefaultsContext` and the types `ComputedDefaultsSource` and `ComputedDefaultsForm` from `@object-ui/components`, and `HOST_FILLED_CELLS`, `hostFilledCells`, `COMPUTED_CELLS` and `holdsNoInput` from `@object-ui/fields`.
- 5d92428: A create form with steps saves when a rule reads a field nobody has touched
  
  Clause-②: no
  Metadata-protocol: none
  
  A `visibleWhen` that read an optional field the person had left alone stopped
  the last step of a create wizard: the untouched field had no key in the record,
  the rule failed to evaluate, and Create was refused with "The visibleWhen rule
  could not be evaluated", although the rule was right. A `requiredWhen` in the
  same position was not judged at all. The wizard now judges both as the one-page
  form does, while it draws a step and when it checks the whole form before
  saving: an untouched yes/no field of any of its steps reads as "no", unless the
  server fills it on save, and every other untouched field reads as empty.
  
  - The reading is for the rules only. An untouched field of a step the person did
    not open is still left out of the save, and a lookup still fills it.
  - A yes/no field ticked on one step keeps its tick when the person goes Back and
    then Next. It used to be lost, while typed text was kept.
  - A rule that is really broken, such as one naming a field the form does not
    have, is still refused and named. An edit wizard is unchanged.
  - After a server refusal that names a field drawing no input (a `hidden` one, or
    one in a section that is still folded), the next submit goes through. It used
    to be held.
- 7c35bb7: In a right-to-left language such as Arabic, the left and right keys and the edges you drag work the way the page reads: the tiles of "All apps", a dashboard's cards, the rows of a Gantt chart, a form's fields in Studio, a carousel, the width of the chat panel, of Studio's right-hand panel and of a table's columns, and a swipe over the calendar. The switches of Studio's flows keep their thumb inside the track, the fade of a tab row is on the side with more tabs, and code, commands and error details keep their left-to-right order. A date range in a list's filter line is now written with a dash instead of an arrow, in every language. In Studio, the Align list of a text block has a first entry, Default, that takes a chosen side away. Everything else in left-to-right languages looks and works as before.
  
  Clause-②: no
  Metadata-protocol: none
- 30643f2: In a right-to-left language such as Arabic, more of the console keeps its spacing on the side it is read from: icons stand clear of their labels, counts and buttons move to the end of their row, a search box keeps its room under the magnifier, and the dots of an approval's history sit on their line. Pages in left-to-right languages look the same as before.
  
  Clause-②: no
  Metadata-protocol: none
- f3f8060: fix(ui): a line saves without the fields the person may not edit
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A person whose permission set lets them read a line's column but not edit it could not save a document with a new line. The line was sent with that column in it, empty or on its default, and the server refuses a write that names such a field, so the whole document was refused with it.
  
  - **A new line** now sends only the fields the person may set on a new record, and **a changed line** only those they may edit, by the rule the form above the lines already follows. The server fills the default of a field left out.
  - This holds for the form that creates or edits a parent with its lines, for a `record:line_items` block and for the line tables in the edit state of a record page.
  - **Picking a record in a line** no longer fills a cell the person may not edit, such as the price of the picked product. The save leaves that field out, so the filled cell showed a price and a total the line did not get. A cell the form's author locked is still filled for a person who may edit the field.
  - **Duplicating a line** no longer copies the value of a column the person may not edit. The copy holds there what a new line holds, and its computed cells are worked out again.
  - **The link to the parent** is always sent on a new line.
  - **New optional member:** `BodyTableSnapshot.perms` in `@object-ui/plugin-form`, the person `buildRecordEditBatch` asks about. Without it the lines are sent as before.
- 9237d30: fix(ui): the record page waits for a file that is still uploading before it saves
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  On a record page, Save stayed on while a file or image was still uploading. The record was then saved without
  the file, or the edit closed with nothing saved, and no message said so. Save now waits for the upload, as the
  record forms already did: it is off, reads "Uploading…", and the page says "Wait for the upload to finish before
  saving." A keyboard save is refused the same way, and Cancel and Esc still work. This holds for the header's Save
  in the edit state, the save bar, a single field edited in place (a click elsewhere keeps the editor open) and
  the record overlay.
  
  A file uploading in a line of a line-items table now holds Save too, on the record page and in the record forms
  that edit a record with its lines.
  
  After Cancel, a file already on its way keeps uploading. On a page with line tables, Edit is off until it
  finishes and says "A file is still uploading. You can edit when it finishes."
  
  `@object-ui/fields` exports the shared gate (`useUploadGate`, `UploadGateProvider`, `UploadInFlightNotice` and
  the type `UploadGate`). A host that mounts its own `InlineEditProvider` with an `InlineEditSaveBar` wraps both in
  `InlineEditUploadGateProvider` from `@object-ui/plugin-detail` to get the same hold; `useInlineEditUploadGate`
  reads it.
- 94f1e0d: fix(ui): the Save conflict dialog shows the other person's save time in the workspace's time zone
  
  Clause-②: no
  Metadata-protocol: none
  
  When two people save the same record, the dialog's "Their save" line was formatted in the browser's time zone, so it could stand hours away from the times on the page behind it. It now reads in the workspace's time zone, in the same form as a date and time cell (`Dec 24, 2026 4:22 pm`). A version that carries no zone mark is read as UTC, as the server reads it, instead of as the browser's local time.
- ff5d97f: fix(ui): line tables, the parent form and `record:details` leave out a field the reader is not served
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A field guarded by its own `requiredPermissions` is taken out of the object definition and the records of a reader without that capability. `record:line_items`, `record:details` and the form that edits a parent with its lines drew it all the same: empty, under the raw field name, on a print page and on a screen page. They now leave it out, as a list does.
  
  - **Total of a line table.** When the reader may not read the `amountField`, the table draws no total line, and the parent form draws no document totals. Before, they read 0. This also holds for a field a permission set closes with `readable: false`, and for the line table in the edit state of a record page.
  - **Saved total.** When such a reader saves lines in a block or a form with a `totalField`, the parent's field keeps its value. Before, 0 was written over it.
  - **A computed column** whose `expr` reads a refused field shows the value stored on the line, locked, and is not worked out again. Without a stored value the reader may read, it is left out.
  - **A wrong field name** is still drawn for a reader who is served the whole definition (`studio.access`, `setup.access` or `manage_metadata`), and `os validate` still reports it. Other readers no longer see the empty field.
  - **New export:** `@object-ui/core` exports `servedFieldTest`, the rule all of them ask, and its `ServedFieldsPrincipal` type.
- 5ac5d59: fix(console): the assistant, the app pages and the embeddable form speak the reader's language
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  These texts were written in English for everyone. They now come in every language the console ships. They are fetched when one of the three is first on the page, so the console's first page does not grow. A component used without a language provider keeps its English.
  
  - **Assistant.** The line under a running answer, the headings of a tool call's payload, how many sources an answer used, and what became of a decision on a waiting action: being sent, approved, rejected and why, refused, or failed. A message the server wrote is still shown as it is.
  - **Create and edit app pages.** The messages after a save, a draft and a refused name, the page of an app that is not there or cannot be read, and the example title, logo and row buttons of the wizard.
  - **Embeddable form.** Every line around the fields, the refusals and the thank-you page, wherever the form's author wrote no `texts` of their own. The author's text still wins.
  
  For hosts of `@object-ui/plugin-chatbot`: a `ToolDecisionState` can carry the new optional `sentence`, which says which of the card's own sentences to draw in place of `message` (`useHitlInChat` sets it beside every English `message` it writes, and its messages are unchanged). A host that writes its own `message` into a copy of such a decision leaves `sentence` out of the copy. `ToolInput` and `ToolOutput` take an optional `heading`.
  
  Some English changes with it: one source is counted in the singular ("Used 1 source"), a decision handed in without a message reads "Approving…", "Rejecting…", "Approved — action executed." or "Rejected.", a tool call with nothing to decide says "This call has no action waiting for a decision.", and the embeddable form's thank-you title reads "Thank you!" and its button "Submitting…".
  
  On a narrow screen the wizard's buttons wrap onto a second row instead of leaving the card, and the embeddable form's footer no longer squeezes its link and its icons.
  
  Three translations from the change before this one read more naturally: two German sentences (the hint of a new filter tab, a related list the reader may not see) and the Chinese words for an empty signature.
  
  Nothing to migrate.
- aae4032: fix(plugin-form): the lines edited on a record's page have the columns the field group declares
  
  Clause-②: no
  Metadata-protocol: none
  
  A field group that places a child list can declare the columns of its line grid (`fieldGroups[].formColumns`). The New and Edit forms drew them. After **Edit** on the record's own page the same lines had columns derived from the child object instead. They now have the declared ones there too, with everything an entry says: the choice of columns, their order, `label`, `width` and `autofill: false`.
  
  - **A pick no longer copies over a declaration.** With `autofill: false` on a lookup column, choosing a record leaves the line's other cells alone, as in the form.
  - **Total of a formula column.** When the declared `amountField` is a formula field and `formColumns` lists it, the column is drawn, the total stands under it, follows an edit of the cells it is computed from and counts a new line. Before, the total stood under the first column and kept the stored sum.
  - **A field the group does not list** is no longer a cell of that table. Its stored value is kept on save.
  - **`object-master-detail-form` and the `subforms` of an `ObjectForm` block:** an entry that writes no `columns` now takes the `formColumns` of the parent's field group that places the same child, as it already took the group's `amountField`. An entry that writes its own `columns` is unchanged, and so is a group without `formColumns`.
- 1bd9587: fix(ui): a record page's actions wait while it holds unsaved changes or a save is under way
  
  Clause-②: yes (widening) — `@object-ui/react` exports the page's unsaved-changes state and the hold its action surfaces read
  Metadata-protocol: none
  
  An app's action on a record page (Submit, Approve, …) stayed pressable beside changes nobody had saved, and ran on the record as it was stored. It is now off, with the reason, from the first change until the page has saved or cancelled, and while a save is still on its way, a single grid cell's included. This covers the header buttons, its `⋯`, the phone's bottom bar, the command palette, `record:quick_actions`, the call to action of `record:alert`, the approval buttons, and `action:*` / `element:button` blocks placed on the page. An action that only opens an address, a list's row actions, and the page's own Edit, Save and Cancel are not held.
  
  `record:line_items` now tells the page about lines typed and not saved: leaving the page asks first, and so does Edit.
- f2fc0d5: fix(ui): a line table shows a number with the decimals of its field and a percent with its sign
  
  Clause-②: no
  Metadata-protocol: none
  
  A line table (`record:line_items`, the lines of a parent form, the line table of a record page) wrote every number with three decimals at most and a percent without its sign. A printed order showed the price `1,234.568` for a stored `1234.56789`, and the discount `2`. The table now writes the text a list writes for the same field, on the page, on paper and in an editable cell that is not being typed in.
  
  - **Decimals.** The `scale` of the field decides: `1,234.56789` with `scale: 5`. A field with `scale: 0` is written without a thousands separator (`1234`), as in a list; `useGrouping: true` on the field brings it back. A number field without a `scale` shows every decimal it holds.
  - **Percent.** `2%` for a field with `max: 100`, `7.5%` for a share stored as `0.075`. A share is typed in percent points in the table too (`7.5`), as in the record form; the stored value stays a share. Before, `0.075` was typed.
  - **Total.** The total under a number column has the decimals of that column.
  - **Typing a zero after the point.** `1.05` typed into a number or money cell of a line became `15`. It stays `1.05`.
- 0ef3f59: Clause-②: no
  Metadata-protocol: none
  
  An edit form with line items takes no line before the saved ones have loaded. *Add line* used to work at once, and the first read then replaced the rows, so a line typed on a slow connection disappeared without a word.
  
  - While the lines load, the grid says "Loading…" and *Add line* is disabled. The grid no longer says "No items yet" about lines that were not read, and the subtotal, tax and total show "—" instead of 0.
  - When the read fails, the form says "Failed to load line items" and offers Retry, instead of an empty grid.
  - A save made while the lines load, or after their read failed, writes the header alone. It used to write 0 over a stored total that is summed from the lines.
  - When the form moves to another record, the lines of the record before are not shown or saved under it, and a row editor open on one of them closes.
  - Lines that have loaded are not replaced over an unsaved edit when the form's line-item configuration is resolved again.
  
  A create form reads no lines and works as before.
- bbec728: fix(ui): the total of an order's lines is their exact sum, so the order can be saved
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A form that writes the sum of its lines into a field of the parent (`totalField`) added them in binary. Three lines of `71.05`, `720` and `1451851.84` gave `1452642.8900000001`, and a total field with two decimals refused the whole save, although every amount and the total on the screen were right.
  
  The total is now the exact sum, with as many decimals as the amount that has the most. This holds for the line table of a record page, for a parent form with its lines, for the subtotal over several collections and for the total under the table. The total is not rounded to the scale of its field: an amount with too many decimals is still refused.
  
  `@object-ui/fields` exports the sum as `decimalSum(values)`.
- 0ecf406: A field that is "set on create, then fixed" (`readonlyWhen` true) can be filled in on a new line of a line grid.
  
  The grid judged `readonlyWhen` on every row, so the field was locked on a line that was not saved yet. If the field was also required, the line could not be saved at all. The grid now judges `readonlyWhen` on stored lines only, whatever the rule reads, the same way the server and the record form judge it. A line is new when it has no stored id, and a duplicated line is new. This holds in the parent's form and in the grid on a record page.
  
  A stored line stays locked as before, also right after its first save. `requiredWhen` and `visibleWhen` are read as before. A column the person may not write stays locked on every line, a new one too, and so does a computed amount whose inputs the person may not read.
  
  A rule that reads the parent, such as `parent.status == 'paid'`, no longer locks a line that is being added. To refuse new lines under a closed parent, use a validation on the child object, or `closedStates` on the parent.
  
  Clause-②: no
  Metadata-protocol: none
- 65198d8: fix(ui): the total under a line table is right when its amount is not one of the columns shown
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A field group can name the amount to add up (`amountField`) and leave it out of the columns it lists (`formColumns`). When that amount was a formula, such as quantity times price, the form did not work it out: a new order showed a total of 0 under its first column and stored 0 in the parent's `totalField`, and an edited order kept its old total.
  
  - **The amount is worked out on every edit, shown or not.** This holds in the New and Edit forms, in the lines of a record page's edit state and in a `record:line_items` panel. It also covers an amount behind the column chooser, and an amount that reads another formula that is not shown.
  - **The total says what it adds.** When the amount has no column, the total stands in one cell across the table with the amount's label beside it, for example "Total · Line amount". An amount that is shown keeps its total under its own column.
  - **A line edited in its full form** moves the total too, whether the amount is a column or not. It kept the stored amount before.
  - A formula the table cannot work out itself, such as one that calls a function or reads a field of a linked record, keeps the amount the server stored when it is not shown. A reader who is not served a field the amount is worked out from sees the stored amount as well.
  
  Nothing to migrate: no metadata key changes, and stored metadata is read as before.
  
  `GridField` / `LineItemsField` in `@object-ui/fields` take an optional `offGridColumns`: columns worked out on each line and not drawn. `isRowArithmetic(expression)` says whether a line can work an expression out from its own cells.
- e166359: Clause-②: no
  Metadata-protocol: none
  
  A `record:line_items` table takes no line until the saved ones were read. When the first read failed, the table used to stand empty and editable, and saving one new line replaced the document's stored total with that line's amount.
  
  - When the first read fails, "Failed to load line items" with a Retry button stands in the table's place, with the server's words when it answered. *Save* is off, and neither lines nor their total are written.
  - The same holds for a panel that moves to another record whose read fails, and for a panel with no data source to read with.
  - When a request got no answer, the browser's own text ("Failed to fetch") is no longer shown.
  
  A record without lines, and a failed re-read over lines that were read, behave as before.
- 3024efe: fix(ui): a line table shows an address, a location or a composite as a list does
  
  Clause-②: no
  Metadata-protocol: none
  
  A line table (`record:line_items`, or the lines of a master-detail form) wrote `[object Object]` for a column over a field that stores an object. It did so on the screen, on paper, and as the text of the cell's edit box, where typing put a text in the place of the object.
  
  - **The cell reads as the list's cell for the same field.** An address is one line of text in the order of the reader's language, a location its coordinates, a composite its labelled values, a repeater its count, a JSON value its text, a video or an audio file its name.
  - **In edit the cell is read-only**, an empty one too: the grid has no editor for a value of several parts. Such a value is changed on the line's own record.
  - **On paper** the whole text prints, and coordinates stay in one piece while the table fits.
  
  Text, number, date, select, lookup, file and unit columns are unchanged.
- 3963479: Clause-②: no
  Metadata-protocol: none
  
  A save that the server refuses on a record page now shows the sentence the server wrote for the person, in their language, as the New and Edit forms do for the same refusal. Before, the page showed the server's text for developers, for example `Field write denied: not permitted to edit [employee] on showcase_expense_report`. This holds after Edit, with body tables on the page and without, and for one field changed in place on the page or in the record's side preview. Reasons that the server names for a field or a line, and a refusal that carries no such sentence, read as before. (objectstack#45163)
- f59fee4: A form with steps saves what the one-page form saves when an answer is hidden or a pick finds nothing
  
  Clause-②: no
  Metadata-protocol: none
  
  - **An answer that a later change hides is cleared on every step.** A person
    filled a field on step 2, went back, changed the answer its `visibleWhen`
    reads, and jumped past step 2: the value was still saved, from a field they no
    longer saw. The change now clears it at once and names it in the notice, as on
    the one-page form. This holds for create and edit wizards.
  - **A value in a field that was never shown stays.** Walking through its step
    used to clear it: a default on a create, a stored value on an edit.
  - **A lookup pick that finds a yes/no field empty no longer holds the save.** It
    wrote `null`, a rule such as `!record.vip` could not be evaluated on it, and
    Create was refused although the rule was right. The pick now answers "no", the
    value the form opens such a field at. A later pick still fills it, and a field
    the server fills on save is still left to the server.
  - On a create form of any layout, a yes/no field that holds `null` reads as "no"
    in the form's rules.
  - A change made on a step is kept when another step is opened from the step list
    and draws a yes/no field nobody has answered. It used to be put back.
  - The value of a field whose `visibleWhen` reads a formula is no longer cleared
    at the moment the form finishes loading the object's formulas.
- f81046c: fix(ui): Save on a line-items block waits for a file that is still uploading
  
  Clause-②: no
  Metadata-protocol: none
  
  A `record:line_items` block on a record page has its own Save. It stayed on while a file in a line was still
  uploading, so the line was saved without the file and no message said so. Save on the block now waits for the
  upload, as the record forms and the page's own Save already do: it is off, reads "Uploading…", and the block says
  "Wait for the upload to finish before saving." When the upload ends or fails, Save is on again.
- edcbfba: fix(plugin-form): a document total is the total of what its lines store, also for a person who may not edit every field of the lines
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  For a person whose field permissions refuse an edit on one field of the lines, the line grid could show and save a total that the stored lines do not add up to. Now:
  
  - Picking a record never fills a field the person may not write, whether the grid draws that field, keeps it in the column chooser or does not list it. **Duplicate** follows the same rule.
  - An amount the grid works out, and the person may not write, keeps its stored value on the line and in the total. An amount the server works out itself (a field with an `expression`) still follows the line as it is typed.
  - **Duplicate** gives a full copy to a person who may add lines and not edit them. A copy is a new line, so it asks the right to create.
  
  For a person with all rights nothing changes.
  
  New and optional for code that mounts the grid itself: `GridField` takes a `fieldAccess` prop, of the new exported type `LineFieldAccess`, and `computeRow` takes it as a last argument. Without it the grid works as before.
- c6169be: fix(plugin-form): picking a record in a form no longer fills a field the person may not edit
  
  Clause-②: no
  Metadata-protocol: none
  
  - **What changes.** A lookup with `lookupAutofill` fills other fields of the record from the one that was picked. The record form also filled a field the person may read but not edit (field permission `editable: false`). The screen showed the value, the save left it out, and nothing said so. That field now stays as it was. This covers a pick, a pick whose record has no value for the field, the record a create form opens with, and a field the form does not show.
  - **Where.** Every record form: the page, dialog, drawer, tabbed, wizard and master-detail forms, on create and on edit.
  - **What stays.** The other fields of the same pick still fill. A field that only the author locked, in the form's layout or by `readonlyWhen`, is still filled. A person who may edit every field sees no change.
  - **Amounts.** When the person may not edit the record's currency, a picked amount is judged in the currency the record keeps, not in the one the pick would have written.
- 60d46f3: fix(fields): a file that finishes uploading in a line no longer changes the other lines
  
  Clause-②: no
  Metadata-protocol: none
  
  A file picked in a line of an editable line grid reaches the line when its upload ends, and the person goes on working in the meantime. The file now goes to the line it was picked in, wherever that line stands by then, and every other change stays: text typed in the meantime, a second file, a line removed, or lines read again after someone else saved. If the line is gone, the file is not written anywhere. Before, a line removed during the upload could leave the file on the line below it, or on a new line of its own.
  
  On a record page, a file still uploading when the lines are discarded is discarded with them. When the page or a form with lines moves on to another record during an upload, the lines of the record it left are no longer drawn, and saved, under the new one.
- 4d6a521: fix(ui): a save with more changed lines than the server takes says so in the user's language
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A record and its lines are saved as one `POST /batch`, all or nothing, and the server takes 200 operations in one by
  default. Saving more answered `400 BATCH_TOO_LARGE`, and the screen showed the server's English line "Batch too large:
  201 records (max 200)". It now says how many changes the save holds, how many one save takes, that nothing was saved,
  that everything entered is still there, and what to do next, in each of the Console's languages.
  
  The same sentence is shown by the line table on a record page (`record:line_items`), by the record form with line
  items, and by a record page in its edit state. The save is still refused as one unit: it is never sent in parts, so
  a document is not left half saved. The numbers are the server's own.
  
  `@object-ui/react` exports `saveTooLargeMessage(error, t)`, which returns the sentence for that refusal and `null`
  for any other error.
- a01dbb3: fix(ui): the related lists of a record page beside the chat show what the assistant changed
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  When the assistant added, changed or removed a related record and left the record on screen alone, the page beside the chat kept its old related lists until a reload. When the assistant's turn ends, the page now compares what it shows with what the server holds, and refreshes the parts that differ: a related list, the number on a closed tab, a card of the reference rail, a line grid. The other parts stay as they are, and a turn that changed nothing moves nothing on the page.
  
  The page asks its record and its related lists in one request, the one it opens with. A list the reader sorted, filtered or scrolled on, and a line grid, send their own query again to compare.
  
  New public surface, all additive:
  
  - `@object-ui/react`: `useRelatedReader(reader)`, with which a part of a record page that shows related records lets the page ask whether it still shows what the server holds; `RelatedReadersContext` and `createRelatedReaders()`, the page's side of it; `sameRelatedRows(shown, read)`, which tells whether two answers show the same list. The types are `RelatedReader`, `RelatedReaders` and `RelatedRows`.
  
  Nothing to migrate.
- 1076dc3: fix(ui): comments, attachments, tab numbers and list totals beside the chat show what the assistant changed
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  When the assistant left the record itself alone, some parts of the record page beside the chat still kept their old content until a reload. When the assistant's turn ends, these now follow too:
  
  - comments, activity and attachments, which come with the one request the page already sends;
  - the number on a closed tab whose list has a filter of its own or comes from a list view, counted again;
  - the totals under a related list with more rows than the page has loaded, asked for again;
  - a related list, a card of the reference rail or a line grid that failed to load, tried once more.
  
  A turn that changed nothing still moves nothing on the page. The comment panel also drops a comment that was deleted meanwhile, when it reads again.
  
  New public surface, all additive:
  
  - `@object-ui/components`: `RelatedCountStore.recount(...)` counts a related list again and keeps the number on screen until the answer lands; `RelatedCountStore.isReading(...)` tells whether a read of that list is out.
  - `@object-ui/react`: `readAgain(object?)` of `RelatedReaders` can ask only the parts that show a list of `object`.
  
  Nothing to migrate.
- 4350385: fix(plugin-form): a new line of `record:line_items` shows its computed defaults, a line added in its full form starts on its fixed ones, and that form asks the right to create
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **Record page line table (`record:line_items`)**: a new line shows each default it can work out from an expression, such as a fee counted from the quantity, and works it out again as the line is typed. Before, the cell stayed empty and the server filled it on save, so the stored total of the parent missed it. A computed default of a field the person may not set is shown and counted too where the person may read it, and is not sent: the server fills it.
  - **A line added in its full form** starts on the child object's fixed defaults, as a line added in the grid does. Before, the default of a field the person may not set was missing from the line and from the total that was saved.
  - **The full form of a new line asks the right to create** the child object, and the full form of a stored line asks the right to edit it. Before, both asked the right to edit, so a person who may add lines and not edit them found every field locked. As in any create form, a state field offers its initial states there, and fields the server works out are not drawn.
  - **Saving a stored document while the full form of a line just added is open and nothing is typed in it** keeps that line, so what is applied afterwards lands on it.
  
  A default never replaces what a person typed or cleared, and showing one does not make the line table unsaved. Stored lines keep their blanks.
- b3d02b5: feat(ui): an administrator edits a column's field from its header menu
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - The menu of a column's header moves the column: "Move left", "Move right". For an administrator who may author metadata it ends with "Edit field": name, description, options and default, kept in Design mode until "Save" and written for everyone. An installed app's field changes its texts alone, in its customization. A name typed over a translation is that language's.
  - An option removed stays on the field under a `visibleWhen` that is never met, `false` or `false && (…)` around its own: records that hold it keep its value, name and color, it is offered to nobody and is no default. Added back, it has its own condition again. A line-item table names it on the line that holds it alone, and a board whose lanes are the field's options draws its lane while a card is in it.
  - A record form and an inline editor no longer clear a value whose option was removed from the field. One the option's own condition hides is cleared as before.
  - A column header shows the field's description on hover.
  - `ListView` takes an optional `fieldEditing`; `GridFieldAuthoring` takes `columnMenuEntry` and `columnLabels`; `GridHeaderMenuProvider` takes `describeColumn`.
  - `@object-ui/core` exports `isOptionWithdrawn`, `withdrawnOptionCondition`, `offeredOptionCondition` and `removedChoices`; `isValueStillOffered` takes the authored options as an optional third argument.
- 219f9b5: fix(ui): every entry that adds a line under a parent reads the child's `create.visibleWhen` against that parent
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A child object's `userActions.create.visibleWhen` hid New on a related list under a parent it is false for, such as a closed order, while the other ways to add a line stayed. These now ask the same question of the same parent record:
  
  - Add on a related list, when a pick creates a row of the list (`linkField`). An Add that moves an existing record under the parent is an edit and is unchanged.
  - Add and Duplicate in a line table edited on the record page, in a `record:line_items` block, and in the Edit form of a parent with lines, which reads the parent as it stands in the form. Existing lines stay editable and removable. A create form has no saved parent and is unchanged.
  - New on a related list's View All page, which also reads `create.disabledWhen` against the record the list was opened from. The record is read only when the child declares such a condition.
  
  An object that declares no `create` condition behaves as before. The server's own rules are unchanged: this decides what is offered.
  
  New on `@object-ui/core`: `relatedCreateVisible`, `evalCreatePredicate` and the type `CreatePredicateParent`, which New, Add and the line tables call. New on the View All page reads the same rule through its page's own hook.
- 29b95a0: fix(ui): an open line holds the save of its document, line totals count a default the person may not set, and typing in one header field no longer changes how the others are read
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **Save waits for the open line.** With values typed in a line's full form and not applied yet, the document's Save used to lose them: the form was reset to the stored line, or closed with the page. Save now writes nothing in that case, on a new and on a stored document: the line stays open as typed, and a sentence above the button says to choose Apply or Cancel there first. Opening another line and pressing Add wait for it too; both used to drop what was typed. In a tabbed form the tab that holds the line is marked. An open line nobody changed holds nothing.
  - **The open form stays with its line.** When an earlier line was removed or the lines were moved, Apply wrote what was typed on another line, or on none, and Cancel of a new line could take another one out. The form now goes with its line, and closes when its line is removed.
  - **Line totals count a computed default the person may not set.** A new line shows such a value and counts it in its amount and in the total, on screen and stored, in the record form and in `record:line_items`. It is still not sent: the server fills the field. A computed default that an amount reads and no column shows is counted too; it is sent only for a person who may set that field. A person who may not read the field sees neither it nor an amount built on it, as before.
  - **One reading of the header.** After the first keystroke in the header of an Edit form with lines, a percent of 10% was read as 10 instead of 0.1, a checkbox never set as "no", and an empty date as empty text. Lines could lock or unlock because of typing in an unrelated field. The lines now read each header field as it is stored, changed only by the person's own edit of it. On a new document a field nobody filled reads as empty from the start, so a line column that is required unless the header says otherwise is marked without a keystroke in the header first.
  - **Tax of a percent field.** The tax line under the totals read a tax rate stored as 0.1 as 0.1% until the first keystroke. It is 10% from the start.
- 0089770: fix(ui): a percentage that ends on a half is rounded up, never shown a tenth too low
  
  Clause-②: no
  Metadata-protocol: none
  
  A share of 23 out of 80 is 28.75 %, and at one decimal it read `28.7%`. It now reads `28.8%`, half away from zero, as every other number is rounded. The fraction was multiplied by 100 in binary, which gives 28.749999999999996, and rounded after that. The scaling now moves the decimal point of the number as it is written, so it is exact.
  
  - **`@object-ui/core`**: `percentDisplayValue` and `formatMeasure`: report and dashboard tables, totals and figures, the report's export, and the value axis of a chart over a percentage.
  - **`@object-ui/fields`**: the percent cell and the percent field. The field's box shows a stored 0.07 as `7`; it showed `7.000000000000001`.
  - **`@object-ui/plugin-grid`**: the footer's "percent filled" and "percent empty", and the text a copied percent cell puts on the clipboard.
  - **`@objectstack/spec`**: `deriveColumnSummary` answers `percent_empty` as the empty count divided by the count. `1 − percent_filled` left a rest: 77 of 80 filled gave 0.03749999999999998. Its meaning is the same.
  - **`@object-ui/plugin-dashboard`**: the change against the period before. A fall that ends on a half is rounded by its size, as a rise is: down 57.5 % reads 58 %. A change too small to show as a whole percent keeps its direction: up 0.4 % showed as down 0 %.
  - **`@object-ui/plugin-form`**: the fill rate of a form's analytics.
  
  A value that is really below the half, such as 28.7499 %, still reads `28.7%`.
- c5fa22f: fix(plugin-form): a line added in its full form before the line object's schema is read still gets its fixed defaults
  
  Clause-②: no
  Metadata-protocol: none
  
  In a master-detail form whose lines are entered in their full form, a line added in the first moment, before the schema of the line object had arrived, never got the object's fixed defaults. For a field the person may not set, the line and the total then missed the value the server stores. The defaults are now put on the line when its form is applied.
- 6f54769: feat(ui): an address column of a line grid is filled in on the line
  
  Clause-②: no
  Metadata-protocol: none
  
  An `address` column of an inline line grid was read-only, so a line with a required address could not be completed in the grid. The cell now opens the record form's address inputs in a panel under it. Tab moves between the inputs, Enter or a click outside writes the address, and Esc writes nothing.
  
  Where the field declares `requiredParts`, the panel marks those inputs, and a cell whose address lacks one is marked with a message that names the missing parts.
  
  A location, a composite and other values of several parts stay read-only in the grid.
- 18b5d5e: fix(plugin-form): a line's full form no longer asks for the parent, and opening it no longer makes the page jump
  
  Clause-②: no
  Metadata-protocol: none
  
  In a master-detail form, the full form of a line with no declared form fields showed the required link to the parent. On a new parent there is no record to pick, so the line could not be applied. The form now leaves that link out, and the save writes it as before.
  
  Opening that form while one of its field widgets was still loading hid the whole form for a moment, drew its tables anew and lost the scroll place. Now only the line's own card waits, and the card scrolls into view when it opens.
- acb1fef: An amount in a line table is shown in its own line's currency. Where each line states its currency itself (`currencyMode: 'record'` with a `currencyField` on the same record), a `record:line_items` table and the line table of a form put the home currency's sign on every line, so 1,200 yen read and printed as `$1,200.00`. The sign and the decimals now follow the line, for a stored amount, a formula and a roll-up; an amount with no currency, or whose currency the reader may not see, shows no sign. An amount with a `fixed` currency shows that one. The total under lines in several currencies is one sum for each currency instead of one mixed sum. The Subtotal, Tax and Total under a form's lines no longer carry the home currency's sign when every column of the lines is typed and their amounts are in another currency.
  
  Clause-②: no
  Metadata-protocol: none
- 0f52bbb: fix(ui): what is typed in a line's full form stays with its line, also among like lines and beside an edit of the same line in the grid
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **Like lines.** In a collection that numbers its lines, with two unsaved lines alike in every cell, removing or moving the line that was open in its full form left the form on the other one, and Apply wrote what was typed there. The form now goes with its own line, and closes when that line is removed.
  - **A cell of the open line edited in the grid.** It used to reset the open form, so what was typed there and not applied was gone. The form now takes the new cell value and keeps what was typed; a field typed in the form keeps the typed value.
  - **Tab marks.** In a tabbed form, letting go of an open line that held the save no longer clears the mark of a tab the last save was refused on.
  - `@object-ui/components` exports `FormKeepsInputContext`, a host slot of the `form` renderer: with `true`, a change of the form's opening values keeps the fields the person changed. The default is `false`, as before.
- e894ea4: fix(plugin-form): a line's lookup column takes several records where its field does, and a line added early still gets its fixed defaults
  
  Clause-②: no
  Metadata-protocol: none
  
  In a line grid, the column of a lookup field with `multiple: true` took one record only, and a line that already held two showed the word `undefined`. The column now takes several records, as the field does on the child's own form, whether the column is derived or listed by name. A column that declares its own `type` still supplies its own `multiple`.
  
  In a master-detail form, a line added in the first moment, before the schema of the line object had arrived, never got the object's fixed defaults, so an amount built on one, and the total, stayed 0. Each cell still empty now takes its default once the schema is there. What a person typed meanwhile is kept, and a line nobody typed in is still not saved.
- d30abea: In a right-to-left language such as Arabic, a side drawer (a record opened over a list, the inbox, a chart's records, Studio's history) now opens from the left, the end of the page, and the menu on a phone opens from the right. The slide, the edge you drag to change a drawer's width, the swipe that opens the phone menu and the short notices that keep clear of an open drawer follow. A drawer whose `side` or `drawerSide` you wrote as left or right stays on that side in every language. Left-to-right languages look and work as before.
  
  Clause-②: no
  Metadata-protocol: none
- 75a4ac5: feat(console): a document saved over a lost connection is not saved twice, and the form says where the save stands
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **A lost answer.** Where discovery declares `idempotentBatch`, the console asks once more by itself under the same key and shows "Confirming whether it was saved". If there is still no answer, the form stays filled and its button reads "Check again". The same save goes out again, also after an edit, and one document is stored. If every edit was taken back, the form reads the document again instead. Closing a dialog or drawer form before that, with Cancel too, first says that the document may already be saved. That stays so when the next attempt is refused, for example because it is too large: a refusal does not say what became of the attempt before it. On any other server nothing is repeated, as before.
  - **Already saved.** When an earlier attempt turns out to be stored without the latest changes, the form says so and offers "Open saved version", which opens that record.
  - **Not now, or too much.** A save refused because others are saving is sent once more after the time the server names (10 seconds at most), then says so. A save that is too large for one transaction says that it was not saved, and to save it with fewer lines first.
  - **Everywhere a batch is saved:** forms with line items, the line items panel, adding to a related list, a position's members and the personal exceptions of a permission set. The last three close or re-read after an attempt, so they get a new key each time, read their list again and say to look there.
  - **For authors of a data source or a form.** `DataSource.batchTransaction(operations, { save, onConfirming })`, `newRepeatableSave()`, `isSaveNotConfirmed()` and `isSaveAlreadyStored()` in `@object-ui/core`, and `saveOutcomeMessage()` in `@object-ui/react`. `SaveNotConfirmedError.canAskAgain` is `false` when the server stopped storing one save per key, so that sending again can no longer tell. A data source that ignores the options works as before. A form's `onSuccess` gets `{ openSaved: true }` as its second argument when the person asked for the saved version.
  - A `501` from a server that had declared atomic batches makes the console read discovery again. It saves row by row only when the server no longer declares them, and never a save that may already be stored.
- 7fdd5e5: feat(plugin-form): a record form draws a `referenceVia` pointer pair as the record it names, and an editor can clear it
  
  Clause-②: no
  Metadata-protocol: none
  
  A record form drew a pointer pair, such as a task's or a note's primary record (`object_name` + `record_id`, with `record_id` declaring `referenceVia: 'object_name'`), as two raw text boxes holding an object's machine name and a record id. It now draws the id half with the same record face the record page's details grid uses, and does not draw the object half as a box of its own. An editor clears the pair with one control, and the save writes both halves empty, so a primary record's "both or neither" rule holds; a read-only form, or a caller who may not edit either half, sees the record with no clear control. Every pair an object declares is drawn this way, in every record form layout (simple, sectioned, tabbed, wizard, modal and drawer). A field whose author chose a `widget` keeps it. Picking a record is not part of this change.
- 7de5b37: fix(plugin-form): a record form draws the unit picker for a unit field that only a read-only quantity names
  
  Clause-②: no
  Metadata-protocol: none
  
  A `text` field that a quantity's `unitConfig.unitField` names is a unit code field, and a record form draws it as the unit picker. When the quantity was `readonly: true`, the create and edit pages drew a plain text box instead, so a person had to know that kilometres are `KMT`, and a wrong word was refused only when saving. The form asked only the fields it draws, and it does not draw a read-only quantity. Every record form layout (simple, sectioned, tabbed, wizard, modal and drawer) now asks all of the object's fields, as lists and the record page already do. The read-only quantity stays off the form, and a unit field beside a quantity that can be typed is drawn as before.
- 23d9680: fix(app-shell): lines saved from a record page over a lost connection are not saved twice
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **The edit state of a record page** is one save until it is confirmed, as a form is. Where discovery declares `idempotentBatch`, a Save whose answer was lost goes out again under the same key, also after an edit, and each line is stored once. The page says where the save stands in the reader's language, as a notice and not as a refusal, and the header's Save reads "Check again".
  - **Already saved.** When an earlier attempt turns out to be stored without the latest changes, the page says so and the button reads "Open saved version": it reads the record again and saves nothing. Cancel after an attempt nobody could confirm reads the record again too.
  - **The dialog of positions nobody holds** says to check the list when an assignment could not be confirmed.
  - **For a person who uses a screen reader**, "Confirming whether it was saved" can be read out, in the forms too: its live region is in the accessibility tree before the text is.
  - On a server without `idempotentBatch` nothing is repeated, as before.
  - **For authors of a form.** `useRepeatableSave()`, `SaveConfirming` and the type `SaveStep` are exported from `@object-ui/plugin-form`.
- 98f5dbd: feat(plugin-form): an editor picks a `referenceVia` pointer pair's record with one search across objects
  
  Clause-②: no
  Metadata-protocol: none
  
  A record form drew an empty pointer pair, such as a task's or a note's primary record (`object_name` + `record_id`, with `record_id` declaring `referenceVia: 'object_name'`), as an empty value an editor could not fill. It now offers a picker: one search box over the records of every searchable object, each result labelled with its object and grouped by it. The results are global search's (the same read the command palette and the search page use), so only records the user can read are offered. Choosing one sets both halves of the pair in one change, the form draws the chosen record, and the save writes both. Clearing a pair now also writes both halves in one change. A read-only form, or a caller who may not edit either half, gets no picker. Every pair an object declares works this way.
- Updated dependencies [4c6923d]
- Updated dependencies [11a513d]
- Updated dependencies [815d00e]
- Updated dependencies [b08059b]
- Updated dependencies [3342d36]
- Updated dependencies [815d00e]
- Updated dependencies [f2a3ef3]
- Updated dependencies [101585b]
- Updated dependencies [c584bcc]
- Updated dependencies [a173a3c]
- Updated dependencies [a173a3c]
- Updated dependencies [3240c8a]
- Updated dependencies [a26d685]
- Updated dependencies [53fc00b]
- Updated dependencies [e46c261]
- Updated dependencies [f281490]
- Updated dependencies [70e4759]
- Updated dependencies [90e9e2b]
- Updated dependencies [259b4e6]
- Updated dependencies [4848a6c]
- Updated dependencies [7461a1b]
- Updated dependencies [d5966cd]
- Updated dependencies [5556b4c]
- Updated dependencies [f21e44d]
- Updated dependencies [c75e85c]
- Updated dependencies [66e3236]
- Updated dependencies [02487c5]
- Updated dependencies [2477b84]
- Updated dependencies [d156225]
- Updated dependencies [d64c775]
- Updated dependencies [49ebb32]
- Updated dependencies [0c7959c]
- Updated dependencies [c26b3c6]
- Updated dependencies [f18a1b8]
- Updated dependencies [79606e5]
- Updated dependencies [7b8072c]
- Updated dependencies [2bc14ef]
- Updated dependencies [e4e6a8b]
- Updated dependencies [aba2bd7]
- Updated dependencies [26ecc96]
- Updated dependencies [547ad54]
- Updated dependencies [3625b39]
- Updated dependencies [259b4e6]
- Updated dependencies [3c36c35]
- Updated dependencies [2052180]
- Updated dependencies [d5bf219]
- Updated dependencies [2cf6526]
- Updated dependencies [c668f87]
- Updated dependencies [be76641]
- Updated dependencies [4907260]
- Updated dependencies [e4a88c2]
- Updated dependencies [312b9ef]
- Updated dependencies [37ac366]
- Updated dependencies [8053007]
- Updated dependencies [662dcf5]
- Updated dependencies [c4da115]
- Updated dependencies [6f1a5ad]
- Updated dependencies [37a76a9]
- Updated dependencies [65a3ada]
- Updated dependencies [ccce3f1]
- Updated dependencies [2a74566]
- Updated dependencies [8863221]
- Updated dependencies [0516b23]
- Updated dependencies [306f882]
- Updated dependencies [4f02fdf]
- Updated dependencies [6b8f044]
- Updated dependencies [d9d5023]
- Updated dependencies [62c7d13]
- Updated dependencies [1a53139]
- Updated dependencies [95aea0d]
- Updated dependencies [1645420]
- Updated dependencies [e616fe4]
- Updated dependencies [db8ee02]
- Updated dependencies [a844a80]
- Updated dependencies [7b46174]
- Updated dependencies [9f815db]
- Updated dependencies [e79431a]
- Updated dependencies [0a131f8]
- Updated dependencies [9b7cedc]
- Updated dependencies [82404a7]
- Updated dependencies [6a0b696]
- Updated dependencies [7e91033]
- Updated dependencies [c8142d6]
- Updated dependencies [bf96088]
- Updated dependencies [35b28d6]
- Updated dependencies [35b28d6]
- Updated dependencies [812132f]
- Updated dependencies [942e6de]
- Updated dependencies [942e6de]
- Updated dependencies [942e6de]
- Updated dependencies [adff987]
- Updated dependencies [f4df3a1]
- Updated dependencies [adff987]
- Updated dependencies [c8dbaa8]
- Updated dependencies [49eff8a]
- Updated dependencies [d4ff527]
- Updated dependencies [4bdc4d4]
- Updated dependencies [83b3d03]
- Updated dependencies [ba75be8]
- Updated dependencies [c828771]
- Updated dependencies [41a591b]
- Updated dependencies [52311bb]
- Updated dependencies [a17f8bd]
- Updated dependencies [54774e8]
- Updated dependencies [465d011]
- Updated dependencies [6ad334a]
- Updated dependencies [9dadb5b]
- Updated dependencies [5762ff4]
- Updated dependencies [6122d95]
- Updated dependencies [3018e1d]
- Updated dependencies [da28b1c]
- Updated dependencies [63c1d06]
- Updated dependencies [07f2676]
- Updated dependencies [4871475]
- Updated dependencies [ae81901]
- Updated dependencies [0fff1bb]
- Updated dependencies [49a5c8c]
- Updated dependencies [c1e522c]
- Updated dependencies [ba0b78a]
- Updated dependencies [e4763ed]
- Updated dependencies [e3095d5]
- Updated dependencies [0214814]
- Updated dependencies [d1e10d1]
- Updated dependencies [1ae9f34]
- Updated dependencies [7d8a50a]
- Updated dependencies [df9fddd]
- Updated dependencies [1555f9c]
- Updated dependencies [142f598]
- Updated dependencies [bb7c9d5]
- Updated dependencies [0c76034]
- Updated dependencies [b943379]
- Updated dependencies [3660fd5]
- Updated dependencies [e351710]
- Updated dependencies [95b6441]
- Updated dependencies [2aabcde]
- Updated dependencies [f6d2af5]
- Updated dependencies [a9f5739]
- Updated dependencies [c579b87]
- Updated dependencies [8d116fc]
- Updated dependencies [877dec7]
- Updated dependencies [160e342]
- Updated dependencies [b2ba440]
- Updated dependencies [cd1ebf5]
- Updated dependencies [db1cb3f]
- Updated dependencies [0dce3b2]
- Updated dependencies [ce61bd0]
- Updated dependencies [473dc1c]
- Updated dependencies [9cec8fd]
- Updated dependencies [896a77f]
- Updated dependencies [b39923a]
- Updated dependencies [b6832cf]
- Updated dependencies [307f74f]
- Updated dependencies [2a744ef]
- Updated dependencies [b3f4664]
- Updated dependencies [e637572]
- Updated dependencies [d656f97]
- Updated dependencies [b9c24da]
- Updated dependencies [17268d4]
- Updated dependencies [7ce8156]
- Updated dependencies [103c54b]
- Updated dependencies [83697e6]
- Updated dependencies [7e95101]
- Updated dependencies [590963f]
- Updated dependencies [b2c2d2a]
- Updated dependencies [0302b6c]
- Updated dependencies [bd0b854]
- Updated dependencies [bd0b854]
- Updated dependencies [d4ffd37]
- Updated dependencies [5c30fb5]
- Updated dependencies [2f0afd3]
- Updated dependencies [752363f]
- Updated dependencies [baf4e8c]
- Updated dependencies [2616903]
- Updated dependencies [65705a2]
- Updated dependencies [6cb499d]
- Updated dependencies [c678858]
- Updated dependencies [d6ea164]
- Updated dependencies [bdda6cc]
- Updated dependencies [e7d8393]
- Updated dependencies [3918944]
- Updated dependencies [7a16dad]
- Updated dependencies [c3fb445]
- Updated dependencies [0fb3ab7]
- Updated dependencies [e01dbc4]
- Updated dependencies [0a52984]
- Updated dependencies [23085e9]
- Updated dependencies [3e3199c]
- Updated dependencies [2b031ff]
- Updated dependencies [8799680]
- Updated dependencies [5edf1d2]
- Updated dependencies [5edf1d2]
- Updated dependencies [16d12a6]
- Updated dependencies [b33faa7]
- Updated dependencies [b86b000]
- Updated dependencies [7bce322]
- Updated dependencies [1be6a09]
- Updated dependencies [4d8be2c]
- Updated dependencies [c266f88]
- Updated dependencies [1fd9f3a]
- Updated dependencies [ffe79a2]
- Updated dependencies [43d8b41]
- Updated dependencies [a509018]
- Updated dependencies [da58113]
- Updated dependencies [7a1efc8]
- Updated dependencies [c8cc0ae]
- Updated dependencies [b547023]
- Updated dependencies [b9e6c45]
- Updated dependencies [e9c44f7]
- Updated dependencies [f24b710]
- Updated dependencies [1e528d0]
- Updated dependencies [dc0caa1]
- Updated dependencies [a1a6ef7]
- Updated dependencies [29f54dd]
- Updated dependencies [05a5cfc]
- Updated dependencies [f28aecc]
- Updated dependencies [8c1b17e]
- Updated dependencies [13b3c0b]
- Updated dependencies [ea8651b]
- Updated dependencies [a8e3037]
- Updated dependencies [a8e3037]
- Updated dependencies [cb7760f]
- Updated dependencies [6ec77ca]
- Updated dependencies [f6406c8]
- Updated dependencies [f53f5a6]
- Updated dependencies [049557b]
- Updated dependencies [038dc88]
- Updated dependencies [5cebb41]
- Updated dependencies [c979ba5]
- Updated dependencies [da53019]
- Updated dependencies [0aaa3a4]
- Updated dependencies [0d1ff1d]
- Updated dependencies [9c40ffc]
- Updated dependencies [88ea89f]
- Updated dependencies [171530a]
- Updated dependencies [5ea6c4c]
- Updated dependencies [bcf1c62]
- Updated dependencies [476ab74]
- Updated dependencies [7ad933a]
- Updated dependencies [da5a795]
- Updated dependencies [94650e7]
- Updated dependencies [94650e7]
- Updated dependencies [94650e7]
- Updated dependencies [a9ed809]
- Updated dependencies [d6991bd]
- Updated dependencies [b03a7df]
- Updated dependencies [e4697e9]
- Updated dependencies [4d00ac5]
- Updated dependencies [84cf907]
- Updated dependencies [74f3d3a]
- Updated dependencies [0403382]
- Updated dependencies [5092b5b]
- Updated dependencies [c027080]
- Updated dependencies [6abe06b]
- Updated dependencies [a8521bb]
- Updated dependencies [2b81ead]
- Updated dependencies [63c5587]
- Updated dependencies [d9fd5a4]
- Updated dependencies [2db81e2]
- Updated dependencies [7949539]
- Updated dependencies [470e10d]
- Updated dependencies [0bcb6f3]
- Updated dependencies [9ecb5f4]
- Updated dependencies [1360a4b]
- Updated dependencies [3b060da]
- Updated dependencies [7a981f7]
- Updated dependencies [3e477bd]
- Updated dependencies [f63dcab]
- Updated dependencies [509c0a0]
- Updated dependencies [60780c1]
- Updated dependencies [9b4e347]
- Updated dependencies [c37597b]
- Updated dependencies [f825ae5]
- Updated dependencies [f1b75cc]
- Updated dependencies [fe1c39d]
- Updated dependencies [ee18ed0]
- Updated dependencies [110694e]
- Updated dependencies [b35a9d6]
- Updated dependencies [099fb6a]
- Updated dependencies [fab77af]
- Updated dependencies [6231c90]
- Updated dependencies [67aaba9]
- Updated dependencies [07e90f6]
- Updated dependencies [476f386]
- Updated dependencies [161d77f]
- Updated dependencies [98b8f4f]
- Updated dependencies [6231c90]
- Updated dependencies [842cb5c]
- Updated dependencies [a60e32d]
- Updated dependencies [048f5b5]
- Updated dependencies [7b32597]
- Updated dependencies [f157d8d]
- Updated dependencies [bcef343]
- Updated dependencies [71b10e5]
- Updated dependencies [70e3c41]
- Updated dependencies [bd997fc]
- Updated dependencies [585275d]
- Updated dependencies [ed6e7b7]
- Updated dependencies [007b1a9]
- Updated dependencies [4b1f58d]
- Updated dependencies [e7b5f35]
- Updated dependencies [7df350d]
- Updated dependencies [8ad74a9]
- Updated dependencies [78608f8]
- Updated dependencies [5cfa297]
- Updated dependencies [c4ade50]
- Updated dependencies [1e587b6]
- Updated dependencies [2441a7a]
- Updated dependencies [9e0685d]
- Updated dependencies [9619945]
- Updated dependencies [b69b98c]
- Updated dependencies [7501e72]
- Updated dependencies [8750ca1]
- Updated dependencies [6b7df39]
- Updated dependencies [bca373b]
- Updated dependencies [808b276]
- Updated dependencies [b376cc8]
- Updated dependencies [7b4cafc]
- Updated dependencies [11cb717]
- Updated dependencies [f5a9bd6]
- Updated dependencies [f2883d1]
- Updated dependencies [dd3c79a]
- Updated dependencies [d5665c3]
- Updated dependencies [dba4d70]
- Updated dependencies [103b16a]
- Updated dependencies [d6e63a6]
- Updated dependencies [f0f255d]
- Updated dependencies [6b56f3e]
- Updated dependencies [de3050b]
- Updated dependencies [ceb4163]
- Updated dependencies [c245405]
- Updated dependencies [5042ee7]
- Updated dependencies [e684348]
- Updated dependencies [76a5e67]
- Updated dependencies [f86f67b]
- Updated dependencies [092fcd5]
- Updated dependencies [f15fe5b]
- Updated dependencies [945a6b7]
- Updated dependencies [746a64b]
- Updated dependencies [d7f7290]
- Updated dependencies [7658dc8]
- Updated dependencies [cc8a0d8]
- Updated dependencies [660744d]
- Updated dependencies [d05e5fb]
- Updated dependencies [4bfc1f4]
- Updated dependencies [a77f7aa]
- Updated dependencies [2849019]
- Updated dependencies [cb8da87]
- Updated dependencies [0c5bab1]
- Updated dependencies [d802299]
- Updated dependencies [c1e90ad]
- Updated dependencies [287ecd6]
- Updated dependencies [da69403]
- Updated dependencies [37fee99]
- Updated dependencies [4c89bcd]
- Updated dependencies [89effc9]
- Updated dependencies [4502342]
- Updated dependencies [91337af]
- Updated dependencies [5db01f4]
- Updated dependencies [a186d68]
- Updated dependencies [9b3088c]
- Updated dependencies [71a6fcc]
- Updated dependencies [b19ac40]
- Updated dependencies [d343cb9]
- Updated dependencies [496d06a]
- Updated dependencies [52555a2]
- Updated dependencies [f93119d]
- Updated dependencies [c3fb445]
- Updated dependencies [458ccfb]
- Updated dependencies [cf5c08e]
- Updated dependencies [d6c2382]
- Updated dependencies [58b9d31]
- Updated dependencies [f9cc2a8]
- Updated dependencies [e5aabf5]
- Updated dependencies [afdcdac]
- Updated dependencies [014117c]
- Updated dependencies [641bbc0]
- Updated dependencies [7206756]
- Updated dependencies [3bdcd8d]
- Updated dependencies [8f5b22f]
- Updated dependencies [86e3be6]
- Updated dependencies [a24493b]
- Updated dependencies [7f47c10]
- Updated dependencies [e2c2a52]
- Updated dependencies [f301adc]
- Updated dependencies [fea154e]
- Updated dependencies [ae2251f]
- Updated dependencies [96bca2c]
- Updated dependencies [25393fa]
- Updated dependencies [c230c02]
- Updated dependencies [4e088bf]
- Updated dependencies [55f0059]
- Updated dependencies [8674aba]
- Updated dependencies [c4b4e28]
- Updated dependencies [ed8bd91]
- Updated dependencies [582782b]
- Updated dependencies [00459f8]
- Updated dependencies [e32ed74]
- Updated dependencies [8eeee52]
- Updated dependencies [d4f6018]
- Updated dependencies [05fd5b7]
- Updated dependencies [eee52ca]
- Updated dependencies [0bddcb5]
- Updated dependencies [c2033b3]
- Updated dependencies [66abe4e]
- Updated dependencies [05ebd63]
- Updated dependencies [dc975f3]
- Updated dependencies [a8aaf76]
- Updated dependencies [1ea3c26]
- Updated dependencies [e0cb389]
- Updated dependencies [b62c970]
- Updated dependencies [afd853c]
- Updated dependencies [deffbf0]
- Updated dependencies [863ee04]
- Updated dependencies [b7c549c]
- Updated dependencies [0d137ee]
- Updated dependencies [3970890]
- Updated dependencies [19b4de6]
- Updated dependencies [ca6ec40]
- Updated dependencies [a783a25]
- Updated dependencies [1f1b2db]
- Updated dependencies [72f96be]
- Updated dependencies [74ee189]
- Updated dependencies [fb94413]
- Updated dependencies [f4c32f6]
- Updated dependencies [82b78c3]
- Updated dependencies [3c31cb5]
- Updated dependencies [17ba366]
- Updated dependencies [88d7dbc]
- Updated dependencies [9979d54]
- Updated dependencies [b2322c1]
- Updated dependencies [dc42ca6]
- Updated dependencies [ae0cffa]
- Updated dependencies [bb80438]
- Updated dependencies [84f3cac]
- Updated dependencies [2371607]
- Updated dependencies [7e1a1d0]
- Updated dependencies [1fe112f]
- Updated dependencies [2694b60]
- Updated dependencies [b3682da]
- Updated dependencies [9065a76]
- Updated dependencies [a5b1b38]
- Updated dependencies [4f69ba1]
- Updated dependencies [78a47ce]
- Updated dependencies [9fbe29b]
- Updated dependencies [395e6f6]
- Updated dependencies [208f4e7]
- Updated dependencies [00f9c42]
- Updated dependencies [efe1d9f]
- Updated dependencies [feee648]
- Updated dependencies [66889f8]
- Updated dependencies [6d8238a]
- Updated dependencies [ac4e11f]
- Updated dependencies [3c63b09]
- Updated dependencies [ce6206c]
- Updated dependencies [b689d34]
- Updated dependencies [8bd5d5f]
- Updated dependencies [aef95d2]
- Updated dependencies [0358dd3]
- Updated dependencies [87a283c]
- Updated dependencies [03e7db2]
- Updated dependencies [32e225c]
- Updated dependencies [bf2df78]
- Updated dependencies [4b8ffc9]
- Updated dependencies [95d9711]
- Updated dependencies [677b3be]
- Updated dependencies [b1824e5]
- Updated dependencies [4bf052c]
- Updated dependencies [062f668]
- Updated dependencies [367769f]
- Updated dependencies [92e2394]
- Updated dependencies [44a1375]
- Updated dependencies [5f34098]
- Updated dependencies [614322a]
- Updated dependencies [1e6c3e8]
- Updated dependencies [5ee600a]
- Updated dependencies [a2c00fb]
- Updated dependencies [e5cc244]
- Updated dependencies [10f8e9b]
- Updated dependencies [ec24f6b]
- Updated dependencies [4f6c233]
- Updated dependencies [29916c0]
- Updated dependencies [8c5666a]
- Updated dependencies [cc0f275]
- Updated dependencies [31f5b10]
- Updated dependencies [4b342a9]
- Updated dependencies [758efbb]
- Updated dependencies [1488b8e]
- Updated dependencies [e09b596]
- Updated dependencies [a64c7de]
- Updated dependencies [648304f]
- Updated dependencies [f0f18a8]
- Updated dependencies [3894020]
- Updated dependencies [8890abb]
- Updated dependencies [4972935]
- Updated dependencies [e4f4935]
- Updated dependencies [4dd48ec]
- Updated dependencies [6ef57c3]
- Updated dependencies [9d3f04e]
- Updated dependencies [885d761]
- Updated dependencies [5216d15]
- Updated dependencies [487fc60]
- Updated dependencies [4cb9b3f]
- Updated dependencies [b85dbe4]
- Updated dependencies [8337d07]
- Updated dependencies [0caacc9]
- Updated dependencies [81803f3]
- Updated dependencies [c813b5f]
- Updated dependencies [97684d7]
- Updated dependencies [11090b8]
- Updated dependencies [342db2c]
- Updated dependencies [f0812d9]
- Updated dependencies [a76e012]
- Updated dependencies [a6861cc]
- Updated dependencies [64b5f1f]
- Updated dependencies [708e3d5]
- Updated dependencies [80c88bc]
- Updated dependencies [5113048]
- Updated dependencies [c043a79]
- Updated dependencies [0bd7f02]
- Updated dependencies [88c26d7]
- Updated dependencies [40c91db]
- Updated dependencies [cfa291a]
- Updated dependencies [a935603]
- Updated dependencies [a3285a8]
- Updated dependencies [996b87e]
- Updated dependencies [693f29e]
- Updated dependencies [f5eb61f]
- Updated dependencies [ef2bcaa]
- Updated dependencies [e31f0d0]
- Updated dependencies [7ecd1bd]
- Updated dependencies [03cd218]
- Updated dependencies [69e3681]
- Updated dependencies [bd2873e]
- Updated dependencies [5df8614]
- Updated dependencies [4caf21e]
- Updated dependencies [b7655d7]
- Updated dependencies [60f46a9]
- Updated dependencies [21b4e54]
- Updated dependencies [86fe3b8]
- Updated dependencies [5574993]
- Updated dependencies [5d83780]
- Updated dependencies [4f8503d]
- Updated dependencies [84e8da9]
- Updated dependencies [7e8d62c]
- Updated dependencies [15bd69c]
- Updated dependencies [af74c0e]
- Updated dependencies [87ff483]
- Updated dependencies [f29e1e2]
- Updated dependencies [17281cc]
- Updated dependencies [502e36c]
- Updated dependencies [c09d011]
- Updated dependencies [3f09aa6]
- Updated dependencies [e3c9022]
- Updated dependencies [b32b214]
- Updated dependencies [40cd543]
- Updated dependencies [a4dd9a2]
- Updated dependencies [772a91c]
- Updated dependencies [d25f662]
- Updated dependencies [dc9c3ef]
- Updated dependencies [4d55b0a]
- Updated dependencies [5204657]
- Updated dependencies [d5e607e]
- Updated dependencies [7cc2127]
- Updated dependencies [e079194]
- Updated dependencies [d5185e9]
- Updated dependencies [aaebe54]
- Updated dependencies [baa7130]
- Updated dependencies [d59b415]
- Updated dependencies [0855a71]
- Updated dependencies [177d11c]
- Updated dependencies [73d3aac]
- Updated dependencies [92147f5]
- Updated dependencies [a22879d]
- Updated dependencies [246e1eb]
- Updated dependencies [fbbf451]
- Updated dependencies [63063ea]
- Updated dependencies [f6b59e6]
- Updated dependencies [a7cd740]
- Updated dependencies [9427c0e]
- Updated dependencies [d7d4a4d]
- Updated dependencies [eac60f3]
- Updated dependencies [54e88d4]
- Updated dependencies [07dc478]
- Updated dependencies [ad418b6]
- Updated dependencies [c4d1431]
- Updated dependencies [e3af294]
- Updated dependencies [90bd287]
- Updated dependencies [110d6b7]
- Updated dependencies [2642b60]
- Updated dependencies [8a6c80b]
- Updated dependencies [73c5566]
- Updated dependencies [088cf57]
- Updated dependencies [481226f]
- Updated dependencies [bca2629]
- Updated dependencies [2a41584]
- Updated dependencies [0f8e0ca]
- Updated dependencies [aecc79e]
- Updated dependencies [4ab4b00]
- Updated dependencies [166fd66]
- Updated dependencies [08b775b]
- Updated dependencies [9034380]
- Updated dependencies [ef36863]
- Updated dependencies [17cede1]
- Updated dependencies [43ae7ad]
- Updated dependencies [70ad9bd]
- Updated dependencies [59c24ef]
- Updated dependencies [94840c9]
- Updated dependencies [cbc872e]
- Updated dependencies [c040c39]
- Updated dependencies [ffb6be5]
- Updated dependencies [cb0254f]
- Updated dependencies [6d8c585]
- Updated dependencies [791d80c]
- Updated dependencies [23be5a2]
- Updated dependencies [5793467]
- Updated dependencies [9ed97b4]
- Updated dependencies [e1f7c94]
- Updated dependencies [ed1a11b]
- Updated dependencies [8d14ae9]
- Updated dependencies [9890078]
- Updated dependencies [fe1dc02]
- Updated dependencies [6c6b627]
- Updated dependencies [5448a40]
- Updated dependencies [e21a7a8]
- Updated dependencies [e394e45]
- Updated dependencies [6b330f7]
- Updated dependencies [d13c413]
- Updated dependencies [3a7166e]
- Updated dependencies [1afb2f9]
- Updated dependencies [74e9da4]
- Updated dependencies [6b79e2c]
- Updated dependencies [f0b1db5]
- Updated dependencies [c4fed06]
- Updated dependencies [785186a]
- Updated dependencies [c8334ee]
- Updated dependencies [411ea66]
- Updated dependencies [f355c0b]
- Updated dependencies [d2a348a]
- Updated dependencies [96e9a0e]
- Updated dependencies [29396c0]
- Updated dependencies [3dcc5fc]
- Updated dependencies [b00e06f]
- Updated dependencies [1b28f12]
- Updated dependencies [dcd610b]
- Updated dependencies [78bdff6]
- Updated dependencies [960b871]
- Updated dependencies [77b9c1c]
- Updated dependencies [eb9a15b]
- Updated dependencies [51016a3]
- Updated dependencies [3c29e75]
- Updated dependencies [1f8ae50]
- Updated dependencies [1f8ae50]
- Updated dependencies [de56ea8]
- Updated dependencies [93b6c79]
- Updated dependencies [94b3081]
- Updated dependencies [fbdf1f0]
- Updated dependencies [ad231d5]
- Updated dependencies [84f7bb5]
- Updated dependencies [aa74450]
- Updated dependencies [6c463cc]
- Updated dependencies [016dc43]
- Updated dependencies [c558a51]
- Updated dependencies [30c2eb5]
- Updated dependencies [636929d]
- Updated dependencies [4769c7a]
- Updated dependencies [f530f22]
- Updated dependencies [14a5c9d]
- Updated dependencies [ce992d8]
- Updated dependencies [c23098c]
- Updated dependencies [4c6936e]
- Updated dependencies [e0c2230]
- Updated dependencies [5d92428]
- Updated dependencies [7c35bb7]
- Updated dependencies [30643f2]
- Updated dependencies [ea93364]
- Updated dependencies [1c690f9]
- Updated dependencies [7fa69ef]
- Updated dependencies [7fa69ef]
- Updated dependencies [fc2ef30]
- Updated dependencies [08b245e]
- Updated dependencies [1b80e58]
- Updated dependencies [fd8f314]
- Updated dependencies [e6e5da5]
- Updated dependencies [b5a02a9]
- Updated dependencies [f3f8060]
- Updated dependencies [6416d84]
- Updated dependencies [9237d30]
- Updated dependencies [566ec43]
- Updated dependencies [9655cdc]
- Updated dependencies [412c4ec]
- Updated dependencies [a16825c]
- Updated dependencies [6fae3be]
- Updated dependencies [1325e14]
- Updated dependencies [8f83b2e]
- Updated dependencies [eb64894]
- Updated dependencies [9aac550]
- Updated dependencies [3eb45cc]
- Updated dependencies [8504339]
- Updated dependencies [f8eef33]
- Updated dependencies [3da872c]
- Updated dependencies [b835b1f]
- Updated dependencies [f64bbce]
- Updated dependencies [0b554e2]
- Updated dependencies [efe525e]
- Updated dependencies [f7490c0]
- Updated dependencies [c4df167]
- Updated dependencies [295d24c]
- Updated dependencies [aea20fe]
- Updated dependencies [aea20fe]
- Updated dependencies [5998194]
- Updated dependencies [ff5d97f]
- Updated dependencies [944c69e]
- Updated dependencies [e3edde2]
- Updated dependencies [e93e5da]
- Updated dependencies [5ac5d59]
- Updated dependencies [c6a8b5e]
- Updated dependencies [656b4c1]
- Updated dependencies [f13a7c2]
- Updated dependencies [8e75fe2]
- Updated dependencies [6f8921c]
- Updated dependencies [ee008ba]
- Updated dependencies [08eb3a3]
- Updated dependencies [2481f9e]
- Updated dependencies [1bd9587]
- Updated dependencies [493297b]
- Updated dependencies [7a55063]
- Updated dependencies [977fdce]
- Updated dependencies [f2fc0d5]
- Updated dependencies [fdcb011]
- Updated dependencies [f2bc30a]
- Updated dependencies [0248820]
- Updated dependencies [f773048]
- Updated dependencies [388f73c]
- Updated dependencies [33c3a35]
- Updated dependencies [fc8da51]
- Updated dependencies [17c7dd1]
- Updated dependencies [b4b3fb8]
- Updated dependencies [adc8bc4]
- Updated dependencies [ef788eb]
- Updated dependencies [2e991bc]
- Updated dependencies [d5b8664]
- Updated dependencies [82b545b]
- Updated dependencies [6434c8a]
- Updated dependencies [2ccfb14]
- Updated dependencies [f82b0ec]
- Updated dependencies [de7094d]
- Updated dependencies [5810116]
- Updated dependencies [6bed16d]
- Updated dependencies [fcdeae8]
- Updated dependencies [727fbf1]
- Updated dependencies [70d523f]
- Updated dependencies [d0f2958]
- Updated dependencies [558f355]
- Updated dependencies [96eda54]
- Updated dependencies [f34e5d5]
- Updated dependencies [bbec728]
- Updated dependencies [63e1601]
- Updated dependencies [993031a]
- Updated dependencies [0ecf406]
- Updated dependencies [84366d7]
- Updated dependencies [65198d8]
- Updated dependencies [93afcf2]
- Updated dependencies [9aee2ff]
- Updated dependencies [bde4f09]
- Updated dependencies [2449f54]
- Updated dependencies [52b2a5f]
- Updated dependencies [a04f8f0]
- Updated dependencies [9d3cc77]
- Updated dependencies [3024efe]
- Updated dependencies [ef43bf2]
- Updated dependencies [81f6e74]
- Updated dependencies [a19eb90]
- Updated dependencies [0bbceef]
- Updated dependencies [f59fee4]
- Updated dependencies [aac8660]
- Updated dependencies [dbf85d6]
- Updated dependencies [6d64f5b]
- Updated dependencies [e8fa0c2]
- Updated dependencies [0ae426c]
- Updated dependencies [5e8adf4]
- Updated dependencies [0b65c35]
- Updated dependencies [63a5c35]
- Updated dependencies [9822696]
- Updated dependencies [12ae40f]
- Updated dependencies [b689ef7]
- Updated dependencies [288686b]
- Updated dependencies [edcbfba]
- Updated dependencies [cc200cc]
- Updated dependencies [441e6ff]
- Updated dependencies [4ed816a]
- Updated dependencies [17b8548]
- Updated dependencies [3c266d4]
- Updated dependencies [60d46f3]
- Updated dependencies [11a7f80]
- Updated dependencies [4d6a521]
- Updated dependencies [a01dbb3]
- Updated dependencies [8d9aaa0]
- Updated dependencies [dba742f]
- Updated dependencies [30fc2db]
- Updated dependencies [3666405]
- Updated dependencies [94405d0]
- Updated dependencies [257d2b9]
- Updated dependencies [f8a9cc7]
- Updated dependencies [3416b8f]
- Updated dependencies [6022bc6]
- Updated dependencies [7e4bd05]
- Updated dependencies [28417c3]
- Updated dependencies [9a9b120]
- Updated dependencies [5f2f43f]
- Updated dependencies [1076dc3]
- Updated dependencies [8464273]
- Updated dependencies [c8815bc]
- Updated dependencies [eff7a8b]
- Updated dependencies [cce5f1d]
- Updated dependencies [47c7996]
- Updated dependencies [0a446dd]
- Updated dependencies [11ecb86]
- Updated dependencies [7ee0352]
- Updated dependencies [017c5ab]
- Updated dependencies [017c5ab]
- Updated dependencies [e2e1167]
- Updated dependencies [d8c67a5]
- Updated dependencies [b3d02b5]
- Updated dependencies [ad93d41]
- Updated dependencies [6d44f72]
- Updated dependencies [6f64f7d]
- Updated dependencies [62d626a]
- Updated dependencies [3ebd94c]
- Updated dependencies [1db8920]
- Updated dependencies [f5ef024]
- Updated dependencies [6998c85]
- Updated dependencies [8b5c059]
- Updated dependencies [728082e]
- Updated dependencies [219f9b5]
- Updated dependencies [a55f8a1]
- Updated dependencies [db556c6]
- Updated dependencies [a64ee51]
- Updated dependencies [29b95a0]
- Updated dependencies [0089770]
- Updated dependencies [0538da3]
- Updated dependencies [277ca22]
- Updated dependencies [8b483f5]
- Updated dependencies [be3fde5]
- Updated dependencies [8b513a1]
- Updated dependencies [3715283]
- Updated dependencies [655b00b]
- Updated dependencies [f8bd78b]
- Updated dependencies [4c00cd9]
- Updated dependencies [9a8401c]
- Updated dependencies [3920095]
- Updated dependencies [103cf20]
- Updated dependencies [6a5061d]
- Updated dependencies [93c2c77]
- Updated dependencies [23b7133]
- Updated dependencies [6f54769]
- Updated dependencies [acb1fef]
- Updated dependencies [0f52bbb]
- Updated dependencies [8b34a70]
- Updated dependencies [e1418c1]
- Updated dependencies [f90de7a]
- Updated dependencies [efb89e7]
- Updated dependencies [fc4dffa]
- Updated dependencies [1381b97]
- Updated dependencies [ab763bc]
- Updated dependencies [04a9123]
- Updated dependencies [d312da9]
- Updated dependencies [fef7709]
- Updated dependencies [7ba7692]
- Updated dependencies [26ffcb1]
- Updated dependencies [d0ecc3b]
- Updated dependencies [db9f817]
- Updated dependencies [26ffcb1]
- Updated dependencies [1061c61]
- Updated dependencies [d30abea]
- Updated dependencies [b1c9ff5]
- Updated dependencies [dcbc9a6]
- Updated dependencies [7591791]
- Updated dependencies [11a2fd0]
- Updated dependencies [3775622]
- Updated dependencies [45648b8]
- Updated dependencies [a07b84c]
- Updated dependencies [a775911]
- Updated dependencies [0b23774]
- Updated dependencies [0b23774]
- Updated dependencies [75a4ac5]
- Updated dependencies [9bf5f38]
- Updated dependencies [a214433]
- Updated dependencies [617d557]
- Updated dependencies [8654050]
- Updated dependencies [9f0cd25]
- Updated dependencies [a26f3ff]
- Updated dependencies [83f3f17]
- Updated dependencies [b9bcc37]
- Updated dependencies [3d8ac4f]
- Updated dependencies [f0c3a97]
- Updated dependencies [058ab49]
- Updated dependencies [0e91235]
- Updated dependencies [bbc8b00]
- Updated dependencies [e5cd574]
- Updated dependencies [a9cdefb]
- Updated dependencies [bc14365]
- Updated dependencies [cda8802]
- Updated dependencies [6a318a2]
- Updated dependencies [4b50c2e]
- Updated dependencies [daf50bb]
- Updated dependencies [67f673c]
- Updated dependencies [e448052]
- Updated dependencies [c21e757]
- Updated dependencies [73cc7be]
- Updated dependencies [27342ed]
- Updated dependencies [b40fe0f]
- Updated dependencies [f981e0e]
- Updated dependencies [b67adf0]
- Updated dependencies [13d304a]
- Updated dependencies [3af3191]
- Updated dependencies [fdb397f]
- Updated dependencies [b3ed5a8]
- Updated dependencies [5df8614]
- Updated dependencies [e15f44a]
- Updated dependencies [e7eedf7]
- Updated dependencies [33e8b13]
- Updated dependencies [ebb175a]
- Updated dependencies [f740ce0]
- Updated dependencies [cb3f246]
- Updated dependencies [1162f53]
- Updated dependencies [a8c5383]
- Updated dependencies [16bd86f]
- Updated dependencies [acf6297]
- Updated dependencies [90a72b3]
- Updated dependencies [43e8d62]
- Updated dependencies [a48a98a]
- Updated dependencies [ca6b61b]
- Updated dependencies [46015a9]
- Updated dependencies [3965282]
- Updated dependencies [27a0c43]
- Updated dependencies [9f96835]
- Updated dependencies [3979923]
- Updated dependencies [93c070a]
- Updated dependencies [d338539]
- Updated dependencies [df50f34]
- Updated dependencies [89315ce]
- Updated dependencies [f6708fb]
- Updated dependencies [98f5dbd]
- Updated dependencies [ed51ad9]
- Updated dependencies [1ce16e4]
- Updated dependencies [9ee5116]
- Updated dependencies [f50bca4]
- Updated dependencies [9247715]
- Updated dependencies [274f3a2]
- Updated dependencies [15428bd]
- Updated dependencies [844f2b3]
- Updated dependencies [f19fe6d]
- Updated dependencies [d5a63a5]
- Updated dependencies [09cf707]
- Updated dependencies [c2eeb93]
- Updated dependencies [06b8015]
- Updated dependencies [66889f8]
- Updated dependencies [78a35e7]
- Updated dependencies [d6fa595]
- Updated dependencies [5097ce0]
- Updated dependencies [a11c438]
- Updated dependencies [1a9e484]
- Updated dependencies [cd578a2]
- Updated dependencies [101f479]
- Updated dependencies [e28c864]
- Updated dependencies [0186f13]
- Updated dependencies [fe2471e]
- Updated dependencies [5b83b84]
- Updated dependencies [ba58c95]
- Updated dependencies [32be872]
- Updated dependencies [85ff3dc]
- Updated dependencies [9fa80d8]
- Updated dependencies [e7945d2]
- Updated dependencies [742f100]
- Updated dependencies [7ba9931]
- Updated dependencies [15428bd]
- Updated dependencies [5ba727d]
- Updated dependencies [63e4a8c]
- Updated dependencies [6698810]
- Updated dependencies [ee0802f]
  - @objectstack/spec@19.1.0
  - @object-ui/core@19.1.0
  - @object-ui/i18n@19.1.0
  - @object-ui/react@19.1.0
  - @object-ui/components@19.1.0
  - @object-ui/types@19.1.0
  - @object-ui/fields@19.1.0
  - @object-ui/permissions@19.1.0

## 19.0.0

### Minor Changes

- c7174c3: fix(record-page): business dates read as dates, Save is the edit state's primary button, a new detail line starts on its defaults, and the tabs follow the header with no blank band
  
  Clause-②: yes (widening)
  Metadata-protocol: semantic
  
  Four things on the record page.
  
  **Dates.** A `date` field that declares no `format` read as a relative phrase on the record page ("6 days ago", "Tomorrow") while the list beside it wrote the date ("Nov 13"), so the reader had to work the day out. The record page's field sections and its highlights strip now write the date itself, with its year, as the list's columns do; the relative phrase (an overdue deadline's "Overdue 5d" included) is the date's tooltip, and a deadline past due still reads red. A declared `format`, `'relative'` included, still wins. A `datetime` field already read as an absolute date there (its cell's default face is the compact one, never the relative phrase), and is now pinned to stay so. The record footer's created and modified times keep their relative wording, and card surfaces (kanban, gallery) are unchanged. `@object-ui/fields`' cell props gain `absoluteDate`, read by the `date` cell.
  
  **Edit-state buttons.** In the record page's edit state, Cancel drew as the filled primary button and Save as an outline one, so the hand fell on the button that throws the edit away. Save is now the one filled button, after Cancel, the order a form's footer uses. `page:header` now makes a host button declaring `variant: 'primary'` the primary over the page's own actions, in the place the host gave it; no other host button declares one, so every other header is unchanged.
  
  **New detail lines.** A line added to a master-detail table in the record page's edit state started blank, so a required column with a default (a status that defaults to "Pending") read red although the save then stored the default. A new line now starts on the child object's static defaults, the values a create form seeds; a default the server resolves at insert (`NOW()`, a CEL expression) is left to the server. A new line's empty required cell reads red only after a save was refused, with the server's reason listed under the table; a stored line is flagged as before. A line added and never edited, holding only its defaults, is still skipped at save like a blank one; once the user edits a cell of it, it is input and is saved, even when every value they typed equals a default. `LineItemsField` gains `newRowValues` and `newRowRequiredShown`; a line its Add starts on `newRowValues` carries the `UNTOUCHED_NEW_ROW` mark (a symbol key no payload carries) until its first edit, and `isBlankRow` reads that mark. `@object-ui/fields` exports `UNTOUCHED_NEW_ROW` and `isUntouchedNewRow`. A host that passes neither prop sees no change. The save request and its transaction are unchanged.
  
  **The band above the tabs.** The record page's scroller and its column layout each padded their top by 24px on a desktop, so a 48px empty band stood between the header and the tab row. The scroller now pads only its sides and bottom, and the column layout keeps a 12px top on every width, so the tabs follow the header at the gap the rest of the page uses; on a phone the title block keeps 16px to the tabs. The print chrome and the approval actions bar that render above the columns keep their own top margin, and an authored page the page renderer draws keeps its own top padding. Side padding is unchanged.
- 6db1dc2: feat: the form's line-item table edits people, multi-select, tags, check and rating cells the way the main list does
  
  Clause-②: yes (widening)
  Metadata-protocol: semantic
  
  `InlineGridColumnSchema.type` (a relationship field's `inlineColumns`, a form view's `subforms[].columns`, and the page blocks that carry the same column) accepts five more cell types, each spelled as its namesake field type: `user` (people), `multiselect`, `tags`, `boolean` (check) and `rating`. The column also takes an optional `max`, the star count of a `rating` cell (default 5).
  
  In the line-item table:
  
  - A `user` cell opens the main list's person picker under the cell: a searchable list with recent people and Clear; a pick writes and closes. `multiple` holds several people.
  - A `multiselect` cell holds several of its options and a `tags` cell holds free-form tags. Each opens its searchable list under the cell; a click outside or Tab writes what was picked, Esc writes nothing. A list emptied in the cell writes `null`, as a cleared multi-value field stores, so a line whose only value was removed is still a blank line. A `tags` cell takes no `options`.
  - A `boolean` cell is a checkbox: a click or Space toggles it and writes `true` / `false`.
  - A `rating` cell draws its stars; a click on a star, or a digit key on the cell, sets it, and 0 clears it.
  - Read-only and list-mode cells show people by name, a rating as its stars, a multi-select's option labels, and a check cell as the session's yes/no word.
  
  Visible change on existing forms: a column the table derives from a child field (no `type` written) now follows that field. A `boolean` / `toggle` field becomes a checkbox instead of the yes/no select, and it writes `true` / `false` instead of the strings `'true'` / `'false'` (the server reads both the same). A `rating` field becomes stars instead of a number box. `user`, `multiselect`, `checkboxes` and `tags` fields get their own cells instead of a plain text box that took a typed user id or a single option. A column that writes its `type` is unchanged, a `type: 'select'` column over a boolean field included. Which derived columns are visible by default is unchanged.
  
  The field-level security scrubber classifies the column's new `max` key as kept (a number, never a field name).
- 8da2b7e: fix(fields): a lookup pick no longer copies an amount into a field in another currency; the field stays empty and the form says why
  
  Clause-②: yes (narrowing) — a cross-currency price copy that happens today stops and the line is left empty with a stated reason (ruled B); widened: three new `@object-ui/i18n` `lookup.autofill*` keys in every locale pack, new `@object-ui/fields` exports from `lookupAutofill.ts` (`planDeclaredLookupAutofill`, `crossCurrencyRefusal`, `amountCurrencyOf`, `pickedAmountCurrencyOf`, `withheldAutofillMessage`, `withLookupAutofillTargets`, `readLookupAutofillTargets`, `LOOKUP_AUTOFILL_TARGETS_KEY` and their types), an optional second argument on `onSelectRecord`, an optional trailing `currency` parameter on `declaredLookupAutofillPatch` and `lookupAutofillPatch`, and the optional `columnFields` prop on `GridField`
  Metadata-protocol: semantic
  
  <!-- adr-0087: not-required (no-migration-prescription) No schema key, accepted value or metadata type is added, removed or renamed, and nothing stored is rewritten: what moved is what a pick copies in the browser. The fix for an author is in the body: the price on a line in another currency is entered by hand. -->
  
  **BREAKING** for forms and line-item grids that relied on a pick copying an amount across currencies. On a EUR invoice, picking a product whose price is in the home currency used to copy the number as euros (a $100 product became a €100 line). Nothing converted it. Now the price is not copied: the cell or field stays empty, and a note under the line (in a grid) or under the lookup (in a form) names the picked amount with its currency and the currency of the field, so the price can be entered by hand. The other fields of the same pick (a description) still fill.
  
  **The rule.** It applies to the grid's same-named copy (the column key `autofill`), to the grid's declared `lookupAutofill` pairs, and to the record form's declared pairs, on a pick and on a create form's opening fill:
  
  - an amount is a `currency` field or a `formula` returning `currency`; a `number` carries no currency and copies as before;
  - both sides in the home currency (neither declares one) copy as before, also when no home currency is configured;
  - otherwise the value copies only when both sides name the same known code: a `fixed` code, the code the record holds, or the code its `master_detail` parent holds (ADR-0144 D2 as amended), with the home currency counting as its configured code;
  - a field that follows a record's currency while that record holds none yet is not filled, and the note says no currency is chosen yet.
  
  Nothing is converted at any rate, and no build-time check is added: the line's currency is known only while the form is open.
  
  **`@objectstack/spec`.** The describes of `FieldSchema.lookupAutofill` and of the inline grid column key `autofill` state the rule.
  
  **`@object-ui/fields`.** `planDeclaredLookupAutofill` returns the writes and the withheld values of a pick; `declaredLookupAutofillPatch` and `lookupAutofillPatch` keep returning the writes alone. `LookupField` hands a host that owns the pick (`onSelectRecord`) the referenced object's field map as a second argument. `GridField` takes `columnFields`, the child field behind each currency column, so a `fixed` code or a code on the line decides that column's currency as on the record form.
  
  **`@object-ui/plugin-form`.** The record form stamps the definitions of a lookup's `lookupAutofill` targets on the lookup's field metadata, each with the name the form shows for it, so the lookup can read each target's currency and names it as the form does. The line-item hosts hand their grid each currency column's child field.
  
  **`@object-ui/i18n`.** Three new `lookup.autofill*` sentences, in every locale pack.

### Patch Changes

- 3446f23: fix(plugin-form): a section navigation jump in a grouped record dialog scrolls only the form, so the dialog keeps its title, navigation and footer in place
  
  Clause-②: no
  Metadata-protocol: none
  
  In a record dialog with grouped sections, clicking the navigation entry of a short last section used to scroll the dialog box itself: the title and the section navigation moved out of the top of the dialog, a blank area opened below the footer, and nothing could scroll it back, so the user had to close the dialog and lose what they had typed. Two things made that possible, and both are fixed:
  
  - The jump scrolled the section heading with an element `scrollIntoView`, which also scrolls every scrollable ancestor, the dialog's clipped (`overflow: hidden`) box included. It now scrolls only the heading's own scroller (the form's body, or the window for a full-page form) with `scrollTo`, keeping the heading's scroll margin.
  - The dialog's form body is now `relative`, so the hidden native inputs a checkbox or a select mounts beside its control are clipped by the form body and scroll with it, instead of overflowing the dialog box.
  
  The highlight rule, section folding and the required-field counts are unchanged. Nothing to migrate.
- 1aac465: fix(plugin-form): the wizard's final-submit gate judges a `visibleWhen` that reads a formula on the computed value
  
  Clause-②: no
  Metadata-protocol: none
  
  `WizardForm` re-checks every declared field when it submits, including the fields on steps the user skipped. The simple form's mobile stepper submits through the same check. That check now computes the object's `formula` fields over the record being written before it judges field rules, the same way the form renderer does (`planObjectFormulas`, ADR-0113). Before, it used the formula value from the last read. So after an edit that moved a required field out of its `visibleWhen`, the wizard still demanded the field even though the server does not require it. After an edit that moved the field into its `visibleWhen`, the wizard sent the save without the field and the server refused it.
  
  The `visibleWhen` of a field that reads a formula the form cannot compute is handled as the step forms handle it: the field counts as shown and keeps its `required` flag. The plan is built from the object schema the wizard already reads. When that read fails, or no data source is given, the gate judges the record as it holds it, as before.
- df81f4c: feat: working calendars in Setup — `sys_work_calendar` and `sys_work_calendar_exception` (ADR-0157, part two of two)
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  Not released alone; pair #35641/#35642. The first half, #35641 (the calendar service and its arithmetic), is merged; this half ships in the same release as it, with the working-day formula functions (#35356) and the approval escalation's working-time clock (#35357), ADR-0157 D4.
  
  - **Two platform objects** (`@objectstack/platform-objects`). `sys_work_calendar` holds a calendar's `code` (unique per organization, snake_case), `name`, required IANA `timezone`, `is_default` (one per organization), the required `maintained_from` .. `maintained_through` span its holidays are entered for, and one period column per weekday (`monday_periods` … `sunday_periods`, `HH:mm-HH:mm` periods separated by commas, blank for a day off). `sys_work_calendar_exception` holds dated overrides: `calendar`, `date`, `kind` (`off`, no periods; `on`, that date's full periods), `periods` and `note`, one row per calendar and date. Both are organization data an administrator keeps, audited, like `sys_exchange_rate`; a package may seed rows under the existing seed contract and name a calendar by code. Their names join the platform object name list (`@objectstack/spec`).
  - **Setup.** Two entries under Exchange Rates: Working Calendars (with a Needs Maintenance list of every calendar whose maintained span ends within 60 days) and Calendar Exceptions, whose list page imports a year of holidays from a file; the `calendar` column names a calendar by its code or name. Labels and help text ship in all eleven locales.
  - **Time zone on create** (`@object-ui/plugin-form`, ADR-0157 D7). A create form opens a required time-zone field that declares no default (`valueDomain: 'iana_time_zone'`) on the organization's time zone, as it opens a record-currency field on the organization's currency; the user can change it. A create that leaves the calendar's `timezone` out takes the same zone on the server. An optional time-zone field, where blank means "take the parent's", is not prefilled.
  - **Refusal wording** (`@objectstack/objectql`). The refusal of a create that marks a calendar the default in another organization no longer assumes the writer is working in an organization.
  - **A calendar stays in its organization** (`@objectstack/objectql`). An update that changes the organization of a calendar or of an exception date is refused with `400 VALIDATION_FAILED` on `organization_id` (`invalid_value`), before any read and for every writer, system writes included. To have a calendar in another organization, create it there. An edit that leaves `organization_id` out or repeats the stored one is judged as before; a predicate update is judged row by row, and one matched row whose organization would change refuses it.
  - **An exception date names a calendar of its own organization** (`@objectstack/objectql`). On a create, and on an update that carries `calendar`, the calendar is read by id in the exception's organization; when it is not there, the write is refused with `400 VALIDATION_FAILED` on `calendar` (`invalid_value`). A calendar of another organization and an id that names no calendar get the same refusal, word for word. The import door is judged the same way, row by row.
  - **Organization ownership** (`@objectstack/cli`). Both objects are organization-owned; an exception reaches its organization through its calendar.
- 6a35635: feat(console): Change Owner on the record page, in a list's selection bar, and beside the read-only owner of the edit form
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A record whose object offers Change Owner now shows a **Change Owner** action in its page header. The action appears only where three things hold: the object can have its owner changed (it has a per-person owner that is not pinned read-only), the object's `userActions.transfer` switch is on, and the server's explain engine allows this user to transfer this record. A `controlled_by_parent` detail offers the action only once its author turns the switch on. Objects with `ownership: 'none'`, `managedBy` objects and `sys_*` objects never offer it, even to a platform admin.
  
  The action opens one dialog. You pick the new owner under the object's own label for its owner field. Where the object has an ownership queue, you can pick a queue instead. You can also ask that the new owner be notified. The dialog sends the change through `data.changeOwner` for one record and `data.changeOwnerMany` for several. Picking the record's current owner is refused in the dialog with the reason shown. A bulk change ends with a report: how many records moved, how many already had that owner, how many did not move, and each row that did not move with the server's own reason.
  
  A list's selection bar offers **Change Owner** for the selected rows, where the object's switch is on and the explain engine allows this user to transfer the object's records (one question per object, not per row, asked once a selection is open rather than when the list opens). The rows of such an object take a selection even when the user has no bulk Delete and the view authors no bulk actions, so the entry can be reached at all; where the verdict refuses, the bar draws no Change Owner. The server judges every row again. Rows that the switch's `visibleWhen` excludes are left out of the request, and the dialog says how many were left out.
  
  The Console's edit form now shows the owner, read-only, above the form's fields, with Change Owner beside it when it is offered. The owner field is still not part of what the form saves. Forms embedded outside the Console are unchanged: the owner line appears only where a host mounts `FormOwnerLineContext` (exported from `@object-ui/plugin-form` and `@object-ui/plugin-form/core`).
  
  New public surface, all additive:
  
  - `@object-ui/plugin-grid`: `ObjectGrid` takes two new optional props, `onBulkChangeOwner` (wiring it makes the rows selectable and adds the entry) and `bulkChangeOwnerOffered` (`false` holds the entry back while the rows stay selectable); the package exports the action name `CHANGE_OWNER_BULK_ACTION`.
  - `@object-ui/plugin-list`: `ListView` takes and forwards both props.
  - `@object-ui/plugin-form`: new exports `FormOwnerLine`, `FormOwnerLineProps`, `FormOwnerLineContext`, `FormOwnerActionTarget` and `FormOwnerLineHost`; `@object-ui/plugin-form/core` exports `FormOwnerLineContext`, `FormOwnerActionTarget` and `FormOwnerLineHost`.
  - `@object-ui/plugin-detail`: `RecordOperation` gains `'transfer'`, so `useRecordVerdict` and `seedRecordVerdict` accept it.
  - `@object-ui/i18n`: every console locale gains `grid.changeOwner` and the `console.changeOwner.*` block.
- 98b3f87: fix(plugin-form): a grouped record dialog's section bar is a jump bar, not tabs: it is hidden when the sections fit, and a click marks the section it jumped to
  
  Clause-②: no
  Metadata-protocol: none
  
  A create or edit dialog for an object with field groups and no authored form layout draws every group stacked, with a row of group names above them. That row is a jump bar: a click scrolls the form to the group. It was drawn as underlined tabs, so users expected a click to switch the content, and when every group fit the dialog a click had nothing to scroll and only the highlight moved, which looked like tabs that do not work.
  
  - The bar is drawn as jump links (a `#` glyph and a pill per group), not as underlined tabs.
  - The bar is hidden while every group fits the dialog body, and comes back when the content outgrows it (a group unfolding, a field appearing, a smaller window). The dialog header keeps its separator when the bar is hidden.
  - A click marks the heading of the group it jumped to for a moment, so a jump to a group already in view still shows where it went.
  
  The same rules apply to the full-page form's section bar. An authored `tabbed` layout keeps its tab strip, which switches the content as before; collapsed groups, the highlight rule and the error counts are unchanged. Nothing to migrate.
- ec24363: fix(fields): the inline line grid draws no blank entry row beside "Add line", and each column header shows its field's help
  
  Clause-②: no
  Metadata-protocol: none
  
  The inline line grid of a master-detail form always drew an empty line under the lines, directly above the "Add line" button. It had no copy or remove action and was never saved, so users read it as a broken line they could not delete. The grid no longer draws it: a grid with lines shows exactly its lines, and an empty grid says "No items yet — click "Add line" to begin." The keyboard path that line carried stays: "Add line" moves focus into the line it adds, and Enter in the last line adds a line and moves to the same column in it. An empty required grid that the form refused still draws one entry line, so the field's failure stays on the cells a user types into.
  
  Each column header now shows its field's help as an info icon beside the label. The help appears on hover and on keyboard focus, and it is the icon's accessible name. The text is what the record form shows under the same field: `inlineHelpText`, else `description`, from the child object's definition as the server serves it, so help written by another package's `objectExtensions.fieldPatches` and the reader's language both apply. `GridField` takes the texts as a new `columnHelp` prop, and `columnHelpByField` builds them from a child object's fields. The master-detail form, the line-items panel and the record-body table editor pass them.
  
  What does not change: what a save sends, the `allowAdd` / `allowDelete` / `maxRows` behaviour, and every metadata key, value and default. A master-detail entry whose relationship and every column type are authored loads no child schema, so its headers show no help, as it has no lookup autofill.
- 1e018d6: feat: edit a record and its line tables together, and lock a record's lines while an approval locks the record
  
  Clause-②: no
  Metadata-protocol: none
  
  **A locked record's lines are locked too.** While a record is held by an approval that locks it, writes to its master-detail child rows are refused with `RECORD_LOCKED` (409), the same answer a write to the record itself gets: inserting a row under it, updating or deleting one of its rows, and moving a row into it or out of it (both ends of a reparent are checked). A multi-row write that touches any such row is refused as a whole, and a row whose parent cannot be read is refused when the parent object has a locking approval the writer's run does not own. The approval's own exemptions carry over: system writes and the flow run that opened the approval still write. The refusal names the record by its object's label ("This Opportunity is locked while an approval is in progress, …"). Lookup children are not affected. `@objectstack/plugin-approvals` binds the new `bindDetailRowLockHook` beside the record lock it already binds.
  
  **`@object-ui/plugin-form` exports the record-page body-table editor.** `RecordBodyTableEditor` draws a master-detail body table as editable lines (the `LineItemsField` grid, with the child columns, field permissions and add / remove rules the master-detail form uses) for a host's edit session (`RecordEditSessionContext`). `buildRecordEditBatch` folds a record's field changes and every table's lines into one batch (the `buildMasterDetailEditBatch` diff, table by table), and `attributeRecordEditRefusal` places a refused batch's reasons on the record's field or on the line whose write carried the refused field.
  
  **`@object-ui/i18n`** adds `detail.bodyTableRow`, `detail.bodyTablesReadOnlyBulk` and `detail.discardInlineEditsMessage` to every built-in pack.
  
  **`@object-ui/plugin-detail`** exports `RecordBodyTableEditorSlotContext`: while a host provides it, a `record:related_list` whose relationship id (`CHILD_OBJECT.FK_FIELD`) is in the slot's set draws the host's element in its place instead of the read-only list. The record page's edit state draws its body-table editors through it; no new node type is registered.
  
  In the console, Edit on a record page that draws master-detail body tables now opens the page's edit state: the fields become inputs, the body tables editable lines, and one Save writes all of it in one batch. Per-field inline edit stays on every record page, those included, and saves the record alone through its save bar. One mode runs at a time: the edit state offers no per-field inline edit, and pressing Edit while inline changes are unsaved first asks whether to discard them.
- 6b51822: fix(ui): the entry form draws a group-placed master-detail table at its field group
  
  Clause-②: no
  Metadata-protocol: none
  
  A master-detail child that a field group of the parent places (`fieldGroups[].relatedList`) is now drawn at that group in the parent's create and edit forms, where the record page draws it, instead of below all of the record's fields:
  
  - A form laid out from the parent's field groups draws the table after the sections of the groups declared before the placing group and before the ones declared after it.
  - The form's section bar stops at the table too, between the sections around it.
  - A tabbed form gives it a tab of its own at that position, labelled with the group's label. A wizard master-detail form is drawn as the simple form, as before, and places it the same way.
  - A form whose sections name no field group, and a child no group places (a form view's own `subforms`), keep the table below the record's fields, as before.
  
  The table is the same one: its rows still save with the record in one batch, an expanded row's editor opens beside it, and the document totals stay at the foot of the form. No metadata changes.
- 32409a9: fix(form): a new detail line on a master-detail create / edit form starts on the child's defaults, does not read red before a save is tried, and a line added and left untouched is skipped with a notice on the form and the record page
  
  Clause-②: no
  Metadata-protocol: none
  
  On a parent object's create or edit form, a line added to a detail table started blank, so a required column with a default (a status that defaults to "Pending") read red at once although saving would store the default. The record page's edit state already started its new lines on their defaults; the form now does the same.
  
  **New lines on the form.** A new line starts on the child object's static defaults, the values a create form of the child seeds, whether it is added with Add or with Enter on the last line. A default the server resolves at insert (`NOW()`, a CEL expression) is left to the server. A new line's empty required cell reads red once a save of the form was tried, not the moment the line appears; a stored line is flagged as before. A line added with Add and then applied from the row editor is the user's input and is saved.
  
  **A line added and left untouched** (maintainer ruling, card comment 7056413638: 「跳过并提示未保存」). A line Add started on its defaults that nobody edited holds only those defaults. It is still not written, and the save now says so: once the save lands, the form and the record page's edit state show "1 blank line was not saved" (or "N blank lines were not saved"), also when the host supplies its own save confirmation. Such a line never reads red, before or after a refused save, since there is nothing in it to fix; once the user edits any of its cells it is input, saved and flagged like any other new line. On an edit form that stays open after saving, the skipped line leaves with the save, as it does on the record page. A line the user typed into and then cleared is blank and is skipped as before, without the notice. The pack key is `form.lineItems.untouchedNotSaved`, in every built-in locale.
  
  **Seeding context.** The defaults on both the form and the record page's edit state are now read with the session facts a create form uses: a child field defaulted to the acting user starts on that user, and the organization's currency and time zone seed the fields they seed on a create form. With no known user that field starts empty and the server fills it, as before.
- 035a12c: feat(ui): every modal dialog draws one lighter surface, short create and edit dialogs are one narrow column, and a create dialog can stay open for the next record
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  What a user sees:
  
  - Behind a dialog the page is only slightly dimmed (10% in light mode) and no longer blurred, so it stays readable. The dialog is a white card (the raised grey in dark mode) with a hairline edge and a translucent outer ring, a 12px corner, and anything inside it drawn at the shared 40px control height (`h-10`: inputs, select triggers, default and icon buttons, and any other `h-10` element such as a 40px avatar) one step smaller, 32px from the `sm` breakpoint up; the phone sheet keeps its 44px touch targets. Confirmation dialogs, the required-fields prompt and the record create and edit dialog all share it.
  - The create and edit dialog's title is 16px and follows the object's icon, and its padding is 20px.
  - A dialog that lays out at most six fields and declares no `columns` (not on the form, not on any section) draws one field per row in the narrow `lg` size (672px); six is the maintainer's choice (ruling of record 7061696632 on objectstack-ai/objectstack#35980). This reverses the at-least-two-columns default such a dialog drew before. Seven fields or more, any declared `columns`, an authored `modalSize` or a maximized dialog lay out as before.
  - The console's list 「New」 dialog (and a related list's child create) has a 「Create more」 switch. With it on, a save keeps the dialog open on an empty form with focus on the first field, and the list behind refreshes; with it off, a save closes the dialog and opens the new record as before. The switch is remembered per object in this browser.
  - ⌘↵ (Ctrl+Enter on other platforms) saves the create and edit dialog, and the Save button shows the keycaps. A master-detail dialog (a record with line items) takes neither the shortcut nor 「Create more」.
  
  What a developer sees (`Clause-②: yes (widening)`, additions only):
  
  - `ModalFormSchema.createMore?: boolean` offers the switch on a `create` dialog that a host mounts itself (the `object-form` renderer's `formType: 'modal'` keeps it off), and `ModalFormSchema.onSuccess` receives a second argument, `{ createMore: true }`, when the dialog stays open. A host that passes neither sees no change.
  - New i18n key `form.createMore` in every locale.
  - The console's global `[role="dialog"]` corner rule and the blurred overlay on dialogs are gone; the look lives in `@object-ui/components` (`src/lib/dialog-surface.ts`), reached from the `dialog` and `alert-dialog` primitives through declared Shadcn patches. The card carries the `dialog-surface` class, which the console's shared floating-surface shadow skips; a host stylesheet that adds its own shadow to `[role="dialog"]` should skip it too. Popovers and the bottom drawer keep their rounded corners by their own containers; side drawers are unchanged.
  
  Nothing to migrate.
- baf2678: fix(ui): a placed line table's row editor is a form of its own, and a refused line marks its tab
  
  Clause-②: no
  Metadata-protocol: none
  
  Two fixes to a master-detail entry form whose field group places the line table:
  
  - Opening a line's row editor no longer draws the editor's form inside the placed table's wrapper form. The markup is valid again, and React no longer logs "form cannot be a descendant of form" in development. The editor's inputs still belong to the editor's own form.
  - In a tabbed form, a save the server refuses on a line marks the tab that holds the lines, the way a refused header field marks its own tab. A refusal is on the lines when the server names a line's operation as the failed one, or names a field that only the lines write. The mark clears when the next save gets past validation.
- 6c7c6db: feat(ui): the console's pages set text in two sizes, 14 and 12, and two weights, 400 and 500
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Two sizes.** Body text, list cells, field values, inputs, menu items, toolbar controls and buttons are 14px (`text-sm`); field labels, column headers, counts, timestamps, hints and chip text are 12px (`text-xs`). The hard-coded 13px is gone from the console's runtime pages, and the 10px, 11px and other odd sizes there are 12px. The in-cell editor is 14px, like the cell it edits.
  - **Two weights.** Record names, tabs, buttons, section titles and column headers are 500 (`font-medium`); body text is 400. Weight 600 and 700 stay only on page and dialog titles 18px and larger. `DropdownMenuLabel` is weight 500 through a declared local patch on the Shadcn primitive (`dropdown-menu-label-medium-weight` in `ui/scripts/shadcn-local-patches.mjs`), so it survives a registry sync.
  - **Not changed:** Studio and metadata administration internals, the settings pages, developer tools, phone-only layouts, avatar initials, authored markdown and SDUI heading typography, the docs reader's prose size, and the shape of coloured option badges (still pills).
  - A list column with no declared width measures its content, so it grows with the 14px text; a column whose width a view or a user set keeps that width and shows about 8% fewer characters before it truncates.
- 0628e08: perf(fields): the line-item grid's body loads on first use, and the console's first load no longer carries it
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The line-item grid (the `grid` field and the line items of a master-detail form) was the largest field widget in the console's first-load bytes, though only a form with line items draws it. Its body now loads the first time a grid is drawn, or earlier, when a form that draws line items mounts.
  
  - **The same two components.** `GridField` and `LineItemsField` keep their names and their props. They now render the grid's body once it has loaded; a grid mounted before that shows a small busy placeholder until it arrives. A grid mounted after the body loaded renders it directly, and a grid that showed the placeholder draws the body once it arrives and never remounts it on a later render, so its rows and focused cell stay.
  - **One new export, `preloadGridField()`.** It starts loading the body ahead of the first grid. It is safe to call often, its promise settles once the body has loaded, and it never rejects: a failed load is reported by the grid that needs it, through the nearest error boundary.
  - **The record forms wait for it.** `MasterDetailForm` and the record page's line-item editor derive a grid's columns from the child object's schema, and now show those columns only once the body has loaded as well, so on a form's first open the grid never shows the placeholder. `LineItemsPanel` starts the load when it mounts.
  - **The helpers stay where they were.** `evalArith`, `computeRow`, `lookupAutofillPatch`, `columnHelpByField`, `UNTOUCHED_NEW_ROW`, `isUntouchedNewRow` and the `GridColumn`, `ColumnCurrencies` and `ColumnHelp` types are exported as before and load with the package.
  - **The console loads it on demand.** The console's build puts the grid's body in a chunk of its own (`fields-grid`), loaded on demand, so its first load is about 6 KB (gzip) smaller.
  - **The liveness ledger points at the helper's new file.** In `@objectstack/spec`, the evidence path for `lookupAutofill` in the field liveness ledger now names `widgets/GridField.ts`, where `lookupAutofillPatch` lives; the verdict does not change.
  
  A host that renders `GridField` or `LineItemsField` itself and needs the grid in its first render calls `preloadGridField()` earlier and waits for it, as the record forms do. No metadata key, value or default changes.
- 4f19091: fix(fields): a lookup pick that keeps an amount says so over a filled field too, a create form's opening fill no longer waits for ever on a parent it cannot read, and a pick that fills a currency code and an amount in it copies both
  
  Clause-②: no
  Metadata-protocol: none
  
  Three follow-ups to the cross-currency pick rule (a pick copies an amount only into a field in the same currency). Nothing is converted, and no metadata changes.
  
  - **A pick over a filled amount says why it kept it.** When a pick would replace an amount that already holds a value (a re-pick in a line-item grid, or a declared pair with `overwrite: true`) and the picked amount is in another currency, the earlier value stays and the note now shows there too, ending "Unit Price still holds its earlier value." Before, the note showed only over an empty field, so the earlier product's price sat under the new product with nothing said. The note goes away once somebody edits the field.
  - **The opening fill of a create form no longer waits for ever.** A form opened with a lookup already holding a record (a related list's New, a URL prefill) fills its declared targets from it. When an amount there follows the currency of a parent the record names, the fill waited for that parent's read and never ran if the read failed, the data source cannot read single records (`findOne`), or the form names no parent object. Now the wait ends when the read answers, fails or cannot run: the other targets (a description) fill, and the amount is left empty with the note "the currency here could not be read".
  - **A pick that fills a code field and its amount together copies both.** An amount that follows the record's own code field (`currencyMode: 'record'`) is now judged against the line or record with the same pick's write to that code field applied, in the line-item grid and in the record form. Picking a product that carries `currency_code: EUR` and a price in it onto a fresh line now fills the code and the price, where the price was withheld with a "no currency is chosen" note beside the code the same pick had just written.
  
  Also in `@object-ui/fields`: new exports `declaredPickWrites`, `judgePickWrites`, `withheldStillStands` and the type `PickWrite`; `AmountCurrency` gains the kind `unread`, `WithheldAutofill` the reason `targetCurrencyUnread` and the optional `held` (the value a target kept); `amountCurrencyOf` takes an optional third argument, the pick's own writes; `AutofillCurrencyContext.targetCurrency` is handed them as an optional second argument. In `@object-ui/i18n`: two new `lookup.*` sentences, `autofillCurrencyUnread` and `autofillKept`, in every locale pack. In `@object-ui/plugin-form`: the record-form stamp's documentation lists the hosts the rule reaches; no behaviour changes there.
- 021524c: feat(spec,ui): a field can be read-only by hand at the console while actions, imports, the API and flows keep writing it (`uiReadonly` / `uiReadonlyWhen`)
  
  Clause-②: yes (widening: two new optional authorable keys `Field.uiReadonly` and `Field.uiReadonlyWhen`)
  Metadata-protocol: added
  Skills-docs: follow-up #37405
  
  A status column that only moves through actions, or a field an integration fills, used to have no honest declaration: `readonly: true` also strips every client write, so the action, the import and the API lost the field too. Fields now carry two lock tiers:
  
  | | server lock: no client writes | hand lock: no person edits at the console |
  |:--|:--|:--|
  | always | `readonly` | `uiReadonly` |
  | conditional | `readonlyWhen` | `uiReadonlyWhen` (CEL, the same scope as `readonlyWhen`) |
  
  - **`uiReadonly: true` / `uiReadonlyWhen`.** These console surfaces lock the field: the create and edit dialogs (the field is left off them and out of the payload they submit, so a create from the console lands on the field's `defaultValue`, and a `required` field therefore needs one), the record page's inline edit and stage path, the highlight-strip chip, grid inline edit and its multi-row save, kanban drag between columns grouped by the field, calendar drag, and the line-item grid (a `uiReadonly` child field is not a derived column, and an authored column over it is locked; a `uiReadonlyWhen` one locks its cell per row). The Gantt, the timesheet cell, the kanban swimlane drag and the in-app assistant do not read the keys yet. The engine never reads either key, so REST, import, declarative and script actions, and flows write the field, and the object's validations (a `state_machine`, for one) judge each write.
  - **`uiReadonlyWhen` is judged on an existing record only** (the create dialog does not read it, nor does a new line-item row), over the host's predicate scope on every surface. Grids and list views fetch the operands of a shown or dragged field's lock predicates. A predicate that cannot be evaluated LOCKS the field (no server judges the hand lock), the edit dialog refuses to submit until it is fixed, and `os validate` checks it as it checks `readonlyWhen`.
  - **Refused: `uiReadonly: true` beside `readonly: true`** (at `['uiReadonly']`, at every door that parses a field: `defineStack`, `os validate`, metadata save). Keep one: `readonly` when no client may write the field, `uiReadonly` when people at the console may not. `uiReadonlyWhen` beside `readonlyWhen` is accepted.
  - **Kanban: a `readonly` lane field no longer drags.** The board read no field lock before, so a card grouped by a `readonly` field could be dragged and its PATCH was silently stripped. The board now reads both locks.
  - **`@object-ui/core` exports the one verdict:** `fieldReadOnlyByHand(def, record?, context?)`, `fieldStaticallyReadOnlyByHand(def)`, `fieldHasConditionalHandLock(def)`. `resolveFieldRuleState` takes `uiReadonlyWhen` in its rules and `uiReadonly` in its statics. The import wizard's target mapping and the Studio/designer reads stay on the raw `readonly`.
  - **MCP `describe_object`** reports `uiReadonly` and `uiReadonlyWhen` as their own keys where set (never folded into `readonly`, which tells an agent to leave the field out of a write), on the HTTP and the stdio transport, and the tool description names them.
  - **Censuses and Studio.** The FLS reference scrub classifies both keys (`@objectstack/metadata-core`: `uiReadonly` kept, `uiReadonlyWhen` an expression position). A caller denied a field the `uiReadonlyWhen` reads is served the field with `uiReadonly: true` in place of the predicate, so the lock never opens for them. The Studio field form offers both rows beside Read-only and Read-only when, with their labels and help translated in every metadata-forms locale pack (`@objectstack/platform-objects`).
- 8a0d77b: fix(app-shell): a related list offers no + New when the create form would drop its link to the parent
  
  Clause-②: yes (widening) — one new member on the @object-ui/plugin-form package entry, createKeepsField; nothing removed or renamed
  Metadata-protocol: none
  
  A record page's related list no longer offers + New for a child whose relationship field back to the parent is one the create form will not save (`readonly`, computed, server-owned, or closed to the caller on create). The record used to be created without the link, so it never appeared in the list it was created from. Creating the child from its own list is unchanged. Related lists keyed by the record owner (relationship field `owner_id`) also stop offering + New, because the create form sends `owner_id` only when the user changes it, so a pre-linked owner was never saved either. `@object-ui/plugin-form` exports `createKeepsField`, the create form's own outbound filter asked about one field, which the related list reads.
- c279520: feat(plugin-form): the object's whole-record hand lock (`uiReadonlyWhen`) holds here
  
  Clause-②: yes (widening: one new optional authorable key, `ObjectSchema.uiReadonlyWhen`)
  Metadata-protocol: added
  
  An object's `uiReadonlyWhen` is the hand lock of every field that declares none of its own: the create and edit dialogs' form fields and the line-item grid's columns carry the EFFECTIVE hand-lock predicate (a field's own, else the object's; a child field's own, else the child object's), through the one verdict of `@object-ui/core`. The wizard's final-submit required re-check does not judge the hand lock on a CREATE wizard (as the form renderer does not), so an object lock TRUE over a new record's values cannot skip that check. Writes outside the console are unchanged.
- fbcfdfb: fix(console): the named-form page (`/forms/NAME`) sizes each field from its `span`, not only its `colSpan`
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A form field with `span: 'full'` now takes the whole row of its section, and with the default `span: 'auto'` a textarea, markdown, html or rich-text field, or a file or image field whose object field declares `multiple: true`, takes the whole row too. An authored `colSpan` still wins over that default, clamped to the section's column count. The page used to read `colSpan` alone, so these fields rendered one cell wide. The width comes from the same resolver the record form uses; `@object-ui/plugin-form` now exports `resolveColSpan` from both the package root and the side-effect-free `@object-ui/plugin-form/core` subpath, so the console can reach it without loading the form renderers.
- 50b4bf8: perf(console): the first load no longer downloads spec schemas the Console never reads, nor the whole form package
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The Console's first load (the chunks every page fetches before it can draw) is 97,612 bytes smaller gzipped: 1,899,348 across 123 chunks, from 1,996,960 across 124 on `main`.
  
  - **`@objectstack/spec`.** The build now marks each module-scope initializer it cannot otherwise prove side-effect free (a spread of another schema's shape, an `.extend()` / `.pick()` chain, a table derived from a schema) as droppable, so a bundler that tree-shakes leaves out the ones an application never reads, together with the schema graphs they hold. Initializers that write into an object that already exists (`Object.assign(Existing, …)`, `Object.defineProperty(Existing, …)`) are never marked. Nothing changes for code that reads an export: every export that is used evaluates exactly as before. `TRANSLATABLE_METADATA_TYPES` is now built from a plain list of names instead of from the translator table, so reading it no longer keeps every metadata translator.
  - **`@object-ui/plugin-form`.** One new export on the published `@object-ui/plugin-form/core` subpath, `createKeepsField` (the same function the package root already exports); nothing is removed or renamed, and the package root exports the same names as before. This is the widening the `Clause-②` line names; `@objectstack/spec`'s public surface does not change.
  - **`@object-ui/app-shell`.** The record page's related-record actions read `createKeepsField` from `@object-ui/plugin-form/core`, so the form package is no longer part of the first load.
  - **`@object-ui/console`, `@objectstack/console`.** The Console's `plugin-form-core` chunk group also claims `createKeepsField`, so it lands with the other side-effect-free form helpers; the Console build `@objectstack/console` ships carries the smaller first load.
  
  Nothing to migrate.
- 5314575: fix(console): a named or public form lays its sections out by the form view's own `columns`, as its Setup preview does
  
  Clause-②: no
  Metadata-protocol: none
  
  - A form view's `columns` (the form body's column count) was drawn by the Setup preview and ignored by the published form: `/forms/:name` and `/f/:slug` read only each section's `columns`, defaulting to two. A form saved with `columns: 3` and undeclared sections previewed three across and published two across; a form with `columns: 1` and a `columns: 2` section previewed one column and published two.
  - The form page now resolves each section's fields per row through `@object-ui/plugin-form`'s `sectionedGridLayout`, the rule the Setup canvas, the record dialog and the record form already share: the form view's `columns` is the grid width and caps a section's count, and a section that declares none takes the form's count. A form view without `columns` draws exactly as before.
  - `@object-ui/plugin-form`: `sectionedGridLayout` and its `SectionedGridLayout` type are exported from the package root and from `/core`, and the layout gains `sectionColumns(declared)`, the count one section draws, for a host that draws each section on a grid of its own.
- f4d6bc5: fix(plugin-form): a `repeater` field on `span: 'auto'` takes the whole row again, on the record form and on `/forms/NAME`
  
  Clause-②: no (layout only; an author could already set `span: 'full'`)
  Metadata-protocol: none
  
  The spec's form field `span` docblock lists `repeater` among the types that take the whole row by default. A repeater used to get there through the wide line-items widget it mapped to; since it moved to the JSON editor that `json`, `composite` and `record` also use, both form renderers gave it one cell. The default width now reads the object field's own type, so a repeater is wide and those three types stay one cell. The Studio form designer's canvas asks the same rule, so it lays a repeater out as the form does. An authored `colSpan` still wins. The named-form page passes the object field's type to the shared resolver, as it already passed `multiple`. The spec docblock's stale "through the `field:grid` widget" clause now says how the width is decided.
- 6e8f663: feat(chatbot)!: the build chat's frontend is retired — the plan, change, build-result and handoff cards, their detectors and the props that fed them are removed
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (runtime-export-retired @object-ui/plugin-chatbot#detectDraftResult, @object-ui/plugin-chatbot#detectProposedPlan, @object-ui/plugin-chatbot#detectProposedChanges, @object-ui/plugin-chatbot#detectBuilderHandoff, @object-ui/plugin-chatbot#detectBuiltAppPackage, @object-ui/plugin-chatbot#detectAuthoringVerdict, @object-ui/plugin-chatbot#detectReplayOutcome, @object-ui/plugin-chatbot#buildProgressFromDraftReview, @object-ui/plugin-chatbot#DraftReview, @object-ui/plugin-chatbot#ProposedPlan, @object-ui/plugin-chatbot#ProposedChanges, @object-ui/plugin-chatbot#BuilderHandoff, @object-ui/plugin-chatbot#ReplayOutcome, @object-ui/plugin-chatbot#PublishOutcome, @object-ui/plugin-chatbot/core#PublishOutcome, @object-ui/plugin-chatbot#FloatingChatbotProps.autoPublishDrafts, @object-ui/plugin-chatbot#FloatingChatbotProps.builderHandoffOpenLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.builderHandoffSupersededTitle, @object-ui/plugin-chatbot#FloatingChatbotProps.builderHandoffTitleLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.changesAppliedLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.changesApplyingLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.changesConfirmedLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.changesConfirmHintLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.changesConfirmLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.changesConfirmMessage, @object-ui/plugin-chatbot#FloatingChatbotProps.changesDraftedLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.changesFailedLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.changesTitleLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.changeVerbLabels, @object-ui/plugin-chatbot#FloatingChatbotProps.designBuiltAppLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.fetchPendingDraftCount, @object-ui/plugin-chatbot#FloatingChatbotProps.getArtifactAction, @object-ui/plugin-chatbot#FloatingChatbotProps.nextStepsLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.onBuildMaterialized, @object-ui/plugin-chatbot#FloatingChatbotProps.onBuildResult, @object-ui/plugin-chatbot#FloatingChatbotProps.onDesignBuiltApp, @object-ui/plugin-chatbot#FloatingChatbotProps.onDiscardDrafts, @object-ui/plugin-chatbot#FloatingChatbotProps.onDraftArtifacts, @object-ui/plugin-chatbot#FloatingChatbotProps.onOpenBuilder, @object-ui/plugin-chatbot#FloatingChatbotProps.onOpenBuiltApp, @object-ui/plugin-chatbot#FloatingChatbotProps.onPlanApprovalPendingChange, @object-ui/plugin-chatbot#FloatingChatbotProps.onPreviewDraft, @object-ui/plugin-chatbot#FloatingChatbotProps.onPreviewDraftApp, @object-ui/plugin-chatbot#FloatingChatbotProps.onPublishDrafts, @object-ui/plugin-chatbot#FloatingChatbotProps.onReviewDraft, @object-ui/plugin-chatbot#FloatingChatbotProps.onReviewDrafts, @object-ui/plugin-chatbot#FloatingChatbotProps.openBuiltAppLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.planAdjustLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.planAnswerMessage, @object-ui/plugin-chatbot#FloatingChatbotProps.planApproveDefaultsMessage, @object-ui/plugin-chatbot#FloatingChatbotProps.planApproveHintLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.planApproveLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.planApproveMessage, @object-ui/plugin-chatbot#FloatingChatbotProps.planAssumptionsLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.planBuildingLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.planBuildNewAppMessage, @object-ui/plugin-chatbot#FloatingChatbotProps.planBuiltLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.planDeferredLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.planExtendExistingMessage, @object-ui/plugin-chatbot#FloatingChatbotProps.planExtendLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.planQuestionsLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.planReadyLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.planTitleLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.previewDraftLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.publishDraftsLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.publishedLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.publishFromShellBar, @object-ui/plugin-chatbot#FloatingChatbotProps.resolveAppLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.resolveFieldLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.resolveFieldTypeLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.resolveObjectLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.subscribeMetadataRefresh, @object-ui/plugin-chatbot#FloatingChatbotProps.toolReviewLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.verifiedLabel, @object-ui/plugin-chatbot#ChatbotEnhancedToolInvocation.builderHandoff, @object-ui/plugin-chatbot#ChatbotEnhancedToolInvocation.draftReview, @object-ui/plugin-chatbot#ChatbotEnhancedToolInvocation.proposedChanges, @object-ui/plugin-chatbot#ChatbotEnhancedToolInvocation.proposedPlan, @object-ui/plugin-chatbot#ChatbotEnhancedToolInvocation.replayOutcome, @object-ui/plugin-chatbot#ChatbotEnhancedMessage.blueprintProgress, @object-ui/plugin-chatbot#ChatbotEnhancedMessage.buildProgress, @object-ui/plugin-chatbot#ChatbotLabels.designingPlanHints, @object-ui/plugin-chatbot#ChatbotLabels.designingPlanLabel) the retired operands are functions, types, component props and chat-message fields of the published chat package entries; no packages/spec schema, no registered node type, no ADR-0087 conversion surface and no stored shape names them, so there is nothing for `objectstack migrate meta` to rewrite, and a host still using one is told by its own compiler -->
  
  **BREAKING** for a host that imports any export or passes any prop listed below. The console's chat (the dock and the full page `/ai/ask`) and Studio keep working; what goes is the code that drew the build conversation: the "Proposed plan" card, the change card, the build-result checklist and publish line, the builder handoff, the Build Doctor drawer, the pending-drafts bar, the spreadsheet import bar and Studio's copilot panel. An old `/ai/build/…` address still lands on the ask chat.
  
  `publishHealthFromResponse` and `PublishHealth` stay at both entry points of `@object-ui/plugin-chatbot`; the preview's Publish all still reads them.
  
  In `@object-ui/app-shell`, `ConversationsSidebar` no longer takes `includeAskConversations`: the sidebar lists the active agent's conversations. Delete the prop where a host passes it.
  
  `@object-ui/core`, `@object-ui/plugin-grid` and `@object-ui/plugin-form` carry comment and test edits only, which drop references to the deleted build-chat code. They change no behaviour.
  
  ## What leaves, and what to write instead
  
  Every name below leaves `@object-ui/plugin-chatbot`; `PublishOutcome` also leaves `@object-ui/plugin-chatbot/core`. `ChatbotEnhancedProps` loses the same 59 props as `FloatingChatbotProps`, and the seam types `SeamToolInvocation` and `SeamChatMessage`, with `ObjectChatMessage` built on them, lose the same fields as `ChatbotEnhancedToolInvocation` and `ChatbotEnhancedMessage`; the fix for those is the same deletion.
  
  | FROM | TO |
  |:--|:--|
  | `detectDraftResult`, `detectProposedPlan`, `detectProposedChanges`, `detectBuilderHandoff`, `detectBuiltAppPackage`, `detectAuthoringVerdict`, `detectReplayOutcome` | delete the import; a tool result is read as plain output, and a pending approval still through `detectPendingApproval` |
  | `buildProgressFromDraftReview` | delete the call; nothing draws a build panel any more |
  | `DraftReview`, `ProposedPlan`, `ProposedChanges`, `BuilderHandoff`, `ReplayOutcome`, `PublishOutcome` | delete the type import |
  | `FloatingChatbotProps.onBuildMaterialized`, `FloatingChatbotProps.onBuildResult`, `FloatingChatbotProps.onDesignBuiltApp`, `FloatingChatbotProps.onDiscardDrafts`, `FloatingChatbotProps.onDraftArtifacts`, `FloatingChatbotProps.onOpenBuilder`, `FloatingChatbotProps.onOpenBuiltApp`, `FloatingChatbotProps.onPlanApprovalPendingChange`, `FloatingChatbotProps.onPreviewDraft`, `FloatingChatbotProps.onPreviewDraftApp`, `FloatingChatbotProps.onPublishDrafts`, `FloatingChatbotProps.onReviewDraft`, `FloatingChatbotProps.onReviewDrafts` | delete the handler; the chat raises no build event any more |
  | `FloatingChatbotProps.builderHandoffOpenLabel`, `FloatingChatbotProps.builderHandoffSupersededTitle`, `FloatingChatbotProps.builderHandoffTitleLabel`, `FloatingChatbotProps.changesAppliedLabel`, `FloatingChatbotProps.changesApplyingLabel`, `FloatingChatbotProps.changesConfirmedLabel`, `FloatingChatbotProps.changesConfirmHintLabel`, `FloatingChatbotProps.changesConfirmLabel`, `FloatingChatbotProps.changesConfirmMessage`, `FloatingChatbotProps.changesDraftedLabel`, `FloatingChatbotProps.changesFailedLabel`, `FloatingChatbotProps.changesTitleLabel`, `FloatingChatbotProps.changeVerbLabels`, `FloatingChatbotProps.designBuiltAppLabel`, `FloatingChatbotProps.nextStepsLabel`, `FloatingChatbotProps.openBuiltAppLabel`, `FloatingChatbotProps.planAdjustLabel`, `FloatingChatbotProps.planAnswerMessage`, `FloatingChatbotProps.planApproveDefaultsMessage`, `FloatingChatbotProps.planApproveHintLabel`, `FloatingChatbotProps.planApproveLabel`, `FloatingChatbotProps.planApproveMessage`, `FloatingChatbotProps.planAssumptionsLabel`, `FloatingChatbotProps.planBuildingLabel`, `FloatingChatbotProps.planBuildNewAppMessage`, `FloatingChatbotProps.planBuiltLabel`, `FloatingChatbotProps.planDeferredLabel`, `FloatingChatbotProps.planExtendExistingMessage`, `FloatingChatbotProps.planExtendLabel`, `FloatingChatbotProps.planQuestionsLabel`, `FloatingChatbotProps.planReadyLabel`, `FloatingChatbotProps.planTitleLabel`, `FloatingChatbotProps.previewDraftLabel`, `FloatingChatbotProps.publishDraftsLabel`, `FloatingChatbotProps.publishedLabel`, `FloatingChatbotProps.resolveAppLabel`, `FloatingChatbotProps.resolveFieldLabel`, `FloatingChatbotProps.resolveFieldTypeLabel`, `FloatingChatbotProps.resolveObjectLabel`, `FloatingChatbotProps.toolReviewLabel`, `FloatingChatbotProps.verifiedLabel` | delete the label or message; the card that read it is gone |
  | `FloatingChatbotProps.autoPublishDrafts`, `FloatingChatbotProps.fetchPendingDraftCount`, `FloatingChatbotProps.getArtifactAction`, `FloatingChatbotProps.publishFromShellBar`, `FloatingChatbotProps.subscribeMetadataRefresh` | delete the prop; the build panel that read it is gone |
  | `ChatbotEnhancedToolInvocation.builderHandoff`, `ChatbotEnhancedToolInvocation.draftReview`, `ChatbotEnhancedToolInvocation.proposedChanges`, `ChatbotEnhancedToolInvocation.proposedPlan`, `ChatbotEnhancedToolInvocation.replayOutcome` | stop reading or setting the field; the mapper no longer lifts it out of a tool result |
  | `ChatbotEnhancedMessage.blueprintProgress`, `ChatbotEnhancedMessage.buildProgress` | stop reading or setting the field; no message carries build progress any more |
  | `ChatbotLabels.designingPlanHints`, `ChatbotLabels.designingPlanLabel` | delete the label; the plan-design wait is gone |
  
  The one-line fix: delete every import, prop and field named above. Keeping one fails `tsc` after the upgrade, because none of them is declared any more.
- 5064289: fix(console): a closed row in a grid reads as closed, not as in approval, and a save that closes a master writes its lines first
  
  Clause-②: no
  Metadata-protocol: none
  
  The grid and the line grid now ask the data layer's one lock read (`POST /api/v1/data/{object}/locks`, on the first cell or row selection) for the edit and delete affordances of a row, and word the reason from its `lockReason`. They no longer ask the approvals lock read for this.
  
  - A closed row (`lockReason: 'closed_state'`, its own state or its master's) opens no cell editor, and the cell says "This record is closed, so it can't be changed." Its row menu offers neither Edit nor Delete, for either `lockSource`. A row that is closed and also held by an approval reads as closed.
  - A row held by an approval behaves as before: its own approval keeps Delete, and a line of a held master does not.
  - The answer is read above the caller's field permissions, so a reader who may not see the state field still gets the closed wording.
  - A master-detail edit save that sets a closing state on the header (a value its object lists in `closedStates`) writes every line first and the header last, in one batch, so the save is not refused against the record it is closing. A save that does not close keeps the header first.
  - New string `grid.readOnlyReason.closedLocked` in every console locale.
  
  The grid's lock read is gated on the `data` route in discovery, not on the approvals service, and makes the same number of requests as before. The record page is unchanged here.
- fa345c4: fix(plugin-form): a parent's whole-record hand lock locks its inline master-detail lines in the edit form
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The master-detail edit form now reads the parent object's `uiReadonlyWhen` (the whole-record hand lock) over its lines too. While it holds over the parent record, a person adds, duplicates, removes or reorders no line, the per-row editor is not offered, and every line cell is locked unless its child field declares a hand lock of its own (`uiReadonly: true` or a `uiReadonlyWhen`), which then judges that cell instead — the same override the object level already reads. So a child field whose own `uiReadonlyWhen` is the constant `false` keeps that one cell editable on a confirmed order; `uiReadonly: false` is not such a declaration. A create is not judged. A fully configured entry (typed columns and the relationship field, so no child schema is read) has every line cell locked while the parent lock holds. REST, import, action and flow writes are unchanged: nothing on the server reads either key.
  
  New export `childLinesOpenUnderParentHandLock`, from the package root and from `@object-ui/plugin-form/core`: whether a child object's lines can still be edited under a locked parent (some child field owns a hand lock that is not static).
- e32d173: fix(plugin-form): a create wizard's final-submit required check no longer judges a field's server lock `readonlyWhen`
  
  Clause-②: no
  Metadata-protocol: none
  
  On a CREATE wizard the final-submit gate now drops a field's `readonlyWhen`, as the form renderer already does on a create (ADR-0163, "The server lock": a conditional lock is not judged on a create). Before, a `readonlyWhen` that was TRUE over the new record's values made the gate skip that field's required check, so the wizard sent a create with the required field empty and the person met the server's refusal after the last step instead of the field's own required mark. An EDIT wizard still judges the lock: a locked field is not demanded.
- ade59c0: fix(plugin-form): a parent's whole-record hand lock locks the record page's line panels too
  
  Clause-②: no
  Metadata-protocol: none
  
  The record page has two hand surfaces over a document's lines besides the edit form: the `record:line_items` panel, and the body-table editor its edit state draws. Both now read the parent object's `uiReadonlyWhen` (the whole-record hand lock), as the edit form already does. While it holds over the parent record, a person adds, duplicates, removes or reorders no line there, and every line cell is locked unless its child field declares a hand lock of its own (`uiReadonly: true` or a `uiReadonlyWhen`), which then judges that cell instead. So a child field whose own `uiReadonlyWhen` is the constant `false` keeps that one cell editable on a confirmed order; `uiReadonly: false` is not such a declaration. The panel judges the lock when the record page it sits on is its parent; until that record's row has loaded, its lines stay locked. The edit state judges the record as the user has it in the open edit. REST, import, action and flow writes are unchanged: nothing on the server reads either key.
- 444dce6: fix(console): the record edit dialog opens locked with the closed sentence on a closed record
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The widening: the exported `lockedBy` prop of `RecordFieldAccessScopeProps` (`@object-ui/permissions`) and of `ModalFormProps` (`@object-ui/plugin-form`) accepts `'closed'` beside `'approval'`.
  
  The console's full-record edit dialog now opens read-only on a closed record (one of its object's `closedStates` holds, its own or its master's, ADR-0162). It says "This record is closed, so it can't be changed." (the record page's sentence, `detail.lockedClosedTooltip`) and offers no Save. Before, it opened editable and the server's refusal of the save was the user's first notice.
  
  - The dialog reads the closed state from the data lock the record page reads (`recordClosedByLock` on `useRecordApprovals`). It sends no request of its own: on a record page it uses the page's answer.
  - A record that is closed and also held by an approval reads as closed, as on the record page. A record held only by an approval reads as before.
  - `RecordFieldAccessScope`, `ModalForm` and `RecordFieldAccessForForm` accept `lockedBy: 'closed'` beside `'approval'`. The scope refuses the row's update with the new reason `record-closed`, and `closedFormAffordance` answers it as the new `'closed'` affordance, which `closedForRecord` treats like `'approval'` (no Save).
- 571b494: fix(console): the record page's edit-state save writes a closing header after its lines
  
  Clause-②: no
  Metadata-protocol: none
  
  On a record page in its edit state, a Save that edits the body-table lines and also sets the record to a state its object lists in `closedStates` now writes every line first and the record's update last, in the same one batch. Before, the record's update went first, the line writes then met a closed record, and the whole save was refused. A Save that does not close the record keeps the record's update first, as before. This is the order the master-detail form already uses (ADR-0162 D4).
  
  `buildRecordEditBatch` takes the object's `closedStates` as a new optional fifth argument (`{ closedStates }`), the same option `buildMasterDetailEditBatch` takes. Callers that pass nothing get the old order. Find the record's operation by its owner (`{ kind: 'parent' }`), not by index 0: a closing update is the last operation.
- 9804d81: feat(plugin-detail): a password, secret or container field on the record page opens the record form at that field
  
  Clause-②: yes
  Metadata-protocol: none
  
  Who sees it: anyone who may change a `password`, `secret` or container field (`object`, `grid`, and their `composite`, `record` and `repeater` spellings) on a record page.
  
  What changes:
  - The row now shows **Edit in form** on hover and on keyboard focus.
  - The button opens the same record form as the header's Edit. The form scrolls to that field and puts focus on it.
  - If the object declares that field's section collapsed, the section is drawn open.
  
  What stays the same:
  - No editor opens on the page. The form is still the only place these values are written.
  - On a page with body tables, the header's Edit enters the edit state, and that state still draws no input for these rows. The button still opens the form there.
  - The button shows only while the header's Edit is offered and can be pressed.
  
  API surface:
  - `@object-ui/plugin-detail` exports `RecordFormOpenerContext` and the `RecordFormOpener` type.
  - `@object-ui/plugin-form`'s `ModalForm` takes `focusField`, and `@object-ui/plugin-form` exports `watchNamedFieldFocus`.
  - `RecordDetailView`'s `onEdit` gets `{ focusField }` as a third argument.
  - New locale key `detail.editInForm` in all 11 packs.
- Updated dependencies [2fa5aec]
- Updated dependencies [18cba2c]
- Updated dependencies [1a55571]
- Updated dependencies [c7478b3]
- Updated dependencies [1332e2c]
- Updated dependencies [bcb7e7f]
- Updated dependencies [0296d97]
- Updated dependencies [8236d9b]
- Updated dependencies [1d28405]
- Updated dependencies [b02484e]
- Updated dependencies [7a3f86c]
- Updated dependencies [80ff391]
- Updated dependencies [52a2398]
- Updated dependencies [b503291]
- Updated dependencies [a0b4ecf]
- Updated dependencies [f38a3ca]
- Updated dependencies [5b32625]
- Updated dependencies [d6d9645]
- Updated dependencies [23cefa0]
- Updated dependencies [5f48cb0]
- Updated dependencies [1cbcf46]
- Updated dependencies [6123f2b]
- Updated dependencies [1c05546]
- Updated dependencies [38f702c]
- Updated dependencies [42b4d09]
- Updated dependencies [22e1089]
- Updated dependencies [4ffe9d3]
- Updated dependencies [e606bab]
- Updated dependencies [9670e99]
- Updated dependencies [8455490]
- Updated dependencies [c3fb37a]
- Updated dependencies [c2a3e61]
- Updated dependencies [b38e133]
- Updated dependencies [34f7078]
- Updated dependencies [f796089]
- Updated dependencies [8f49499]
- Updated dependencies [b68f9ae]
- Updated dependencies [2e9e1ac]
- Updated dependencies [c9b3f7a]
- Updated dependencies [8e46424]
- Updated dependencies [8896822]
- Updated dependencies [f4dbcc2]
- Updated dependencies [9c29d73]
- Updated dependencies [74cd5b6]
- Updated dependencies [dc53d4a]
- Updated dependencies [4d5cfa9]
- Updated dependencies [0739dee]
- Updated dependencies [ad15579]
- Updated dependencies [0b539b6]
- Updated dependencies [bb76b8c]
- Updated dependencies [89364b4]
- Updated dependencies [dfc6bbf]
- Updated dependencies [97b9d1e]
- Updated dependencies [0f29688]
- Updated dependencies [5ecf937]
- Updated dependencies [eed422e]
- Updated dependencies [2df9691]
- Updated dependencies [bfd6b6b]
- Updated dependencies [55020c3]
- Updated dependencies [f19e6c6]
- Updated dependencies [feb9b79]
- Updated dependencies [b7d2474]
- Updated dependencies [50f85e9]
- Updated dependencies [6f2bd4f]
- Updated dependencies [99a0e4f]
- Updated dependencies [a9b36ef]
- Updated dependencies [9f352e8]
- Updated dependencies [a8fddca]
- Updated dependencies [c0716ed]
- Updated dependencies [7bd5d28]
- Updated dependencies [cf4d9b2]
- Updated dependencies [fd471d3]
- Updated dependencies [1b2cd80]
- Updated dependencies [d9bc148]
- Updated dependencies [9062756]
- Updated dependencies [c42a045]
- Updated dependencies [d33183a]
- Updated dependencies [d578952]
- Updated dependencies [cdb327f]
- Updated dependencies [6ffa816]
- Updated dependencies [6ffa816]
- Updated dependencies [09ba0c7]
- Updated dependencies [7702f09]
- Updated dependencies [05e0eb8]
- Updated dependencies [b863d2b]
- Updated dependencies [c890070]
- Updated dependencies [e75a528]
- Updated dependencies [5bd7257]
- Updated dependencies [5dd856f]
- Updated dependencies [5dd856f]
- Updated dependencies [58d00db]
- Updated dependencies [3819afe]
- Updated dependencies [be2df75]
- Updated dependencies [61722e9]
- Updated dependencies [f6902e9]
- Updated dependencies [df81f4c]
- Updated dependencies [ed906d5]
- Updated dependencies [3d6dea2]
- Updated dependencies [e6fa510]
- Updated dependencies [99ece3c]
- Updated dependencies [285ad8d]
- Updated dependencies [bfd1049]
- Updated dependencies [2495486]
- Updated dependencies [16a96ac]
- Updated dependencies [6a35635]
- Updated dependencies [9212119]
- Updated dependencies [cda16d4]
- Updated dependencies [9b3227f]
- Updated dependencies [fe75349]
- Updated dependencies [f4de1de]
- Updated dependencies [dab4712]
- Updated dependencies [141a826]
- Updated dependencies [8145424]
- Updated dependencies [53c9575]
- Updated dependencies [83a79e6]
- Updated dependencies [dda665f]
- Updated dependencies [98b3f87]
- Updated dependencies [7411f9b]
- Updated dependencies [e114324]
- Updated dependencies [f71d488]
- Updated dependencies [f44758b]
- Updated dependencies [ccded86]
- Updated dependencies [f7b172f]
- Updated dependencies [a0b01fa]
- Updated dependencies [ec24363]
- Updated dependencies [5d2ce34]
- Updated dependencies [ab04434]
- Updated dependencies [59392ed]
- Updated dependencies [74a15cb]
- Updated dependencies [e01b8be]
- Updated dependencies [238661f]
- Updated dependencies [d96c878]
- Updated dependencies [c99156e]
- Updated dependencies [c8e9bec]
- Updated dependencies [7ee7a61]
- Updated dependencies [72d19c4]
- Updated dependencies [b0c624a]
- Updated dependencies [9b6db73]
- Updated dependencies [1e018d6]
- Updated dependencies [6d86b43]
- Updated dependencies [bae933b]
- Updated dependencies [a3a74f2]
- Updated dependencies [f98f18c]
- Updated dependencies [74d3d83]
- Updated dependencies [401eb44]
- Updated dependencies [29f1280]
- Updated dependencies [eb7ad70]
- Updated dependencies [227a16a]
- Updated dependencies [de25d58]
- Updated dependencies [598a34d]
- Updated dependencies [0585797]
- Updated dependencies [811858c]
- Updated dependencies [fac1e7d]
- Updated dependencies [4609c48]
- Updated dependencies [8500ee7]
- Updated dependencies [a6607c7]
- Updated dependencies [c00be39]
- Updated dependencies [1c87956]
- Updated dependencies [5345905]
- Updated dependencies [fe19096]
- Updated dependencies [4fb7169]
- Updated dependencies [d953558]
- Updated dependencies [af566c2]
- Updated dependencies [f909734]
- Updated dependencies [81f2ff8]
- Updated dependencies [cedc094]
- Updated dependencies [c9b0a23]
- Updated dependencies [f51578e]
- Updated dependencies [6b360ab]
- Updated dependencies [c7174c3]
- Updated dependencies [78f7160]
- Updated dependencies [bb1c55d]
- Updated dependencies [1d7015a]
- Updated dependencies [d7c257e]
- Updated dependencies [40e22f1]
- Updated dependencies [5a68b57]
- Updated dependencies [5dbcc02]
- Updated dependencies [7de1bad]
- Updated dependencies [bc9ace2]
- Updated dependencies [d6be99d]
- Updated dependencies [0a1b69c]
- Updated dependencies [2e07e61]
- Updated dependencies [643fe3b]
- Updated dependencies [0a3dd40]
- Updated dependencies [dea68e9]
- Updated dependencies [b113178]
- Updated dependencies [138faaa]
- Updated dependencies [411fe24]
- Updated dependencies [6b51822]
- Updated dependencies [f3c9d42]
- Updated dependencies [48c732c]
- Updated dependencies [52fb30c]
- Updated dependencies [8807dcb]
- Updated dependencies [8df7bf2]
- Updated dependencies [170ca48]
- Updated dependencies [d33bf5a]
- Updated dependencies [9ed18a5]
- Updated dependencies [ad3d04f]
- Updated dependencies [236c804]
- Updated dependencies [c261a7c]
- Updated dependencies [c261a7c]
- Updated dependencies [58570d8]
- Updated dependencies [76cb366]
- Updated dependencies [32409a9]
- Updated dependencies [f548bdc]
- Updated dependencies [e72f2aa]
- Updated dependencies [9f6f306]
- Updated dependencies [c757e07]
- Updated dependencies [a5a5312]
- Updated dependencies [c1b35c3]
- Updated dependencies [9a98a46]
- Updated dependencies [96b66ca]
- Updated dependencies [8c8ff0f]
- Updated dependencies [27e414b]
- Updated dependencies [eb53d63]
- Updated dependencies [dda5e74]
- Updated dependencies [f2a990b]
- Updated dependencies [035a12c]
- Updated dependencies [33d0169]
- Updated dependencies [a23164e]
- Updated dependencies [f3d0a9f]
- Updated dependencies [6aacad9]
- Updated dependencies [8aed508]
- Updated dependencies [a60740a]
- Updated dependencies [8c5a81e]
- Updated dependencies [43580a3]
- Updated dependencies [cc05e60]
- Updated dependencies [dc10b3b]
- Updated dependencies [dca608a]
- Updated dependencies [baf2678]
- Updated dependencies [13d1e95]
- Updated dependencies [15b7f51]
- Updated dependencies [c297dff]
- Updated dependencies [1cd4762]
- Updated dependencies [81c68b3]
- Updated dependencies [6db1dc2]
- Updated dependencies [9ae874a]
- Updated dependencies [3ae62ac]
- Updated dependencies [6c7c6db]
- Updated dependencies [eebb893]
- Updated dependencies [493ad09]
- Updated dependencies [78437e2]
- Updated dependencies [751e839]
- Updated dependencies [ed4d322]
- Updated dependencies [eb683b8]
- Updated dependencies [3543b51]
- Updated dependencies [4ab2c82]
- Updated dependencies [04f9861]
- Updated dependencies [c30ce97]
- Updated dependencies [c06dac7]
- Updated dependencies [e605773]
- Updated dependencies [0628e08]
- Updated dependencies [713545f]
- Updated dependencies [cbd582f]
- Updated dependencies [031325d]
- Updated dependencies [1705ec9]
- Updated dependencies [b7fe94a]
- Updated dependencies [a2dc858]
- Updated dependencies [a6756a2]
- Updated dependencies [b3bcfef]
- Updated dependencies [aad35e6]
- Updated dependencies [0b2118f]
- Updated dependencies [ad65d82]
- Updated dependencies [71e02ff]
- Updated dependencies [cb5a975]
- Updated dependencies [92e0475]
- Updated dependencies [d12ac84]
- Updated dependencies [5e8e243]
- Updated dependencies [4099ef2]
- Updated dependencies [6a73185]
- Updated dependencies [ad92dfd]
- Updated dependencies [bb89b2d]
- Updated dependencies [8da2b7e]
- Updated dependencies [740720c]
- Updated dependencies [6e643cc]
- Updated dependencies [7c9b22b]
- Updated dependencies [9742142]
- Updated dependencies [f3a8a13]
- Updated dependencies [96b7975]
- Updated dependencies [e8b494a]
- Updated dependencies [bbc7e03]
- Updated dependencies [27895d7]
- Updated dependencies [543585d]
- Updated dependencies [7e89bc6]
- Updated dependencies [70194ff]
- Updated dependencies [42e4096]
- Updated dependencies [a10422d]
- Updated dependencies [1a2a8a9]
- Updated dependencies [24366ff]
- Updated dependencies [f2ef7d8]
- Updated dependencies [0002eaf]
- Updated dependencies [7a5ae65]
- Updated dependencies [17dbea4]
- Updated dependencies [ff60149]
- Updated dependencies [ee651ce]
- Updated dependencies [dad9b55]
- Updated dependencies [d076975]
- Updated dependencies [70d07fd]
- Updated dependencies [73f2cf4]
- Updated dependencies [8a741ab]
- Updated dependencies [60e79ed]
- Updated dependencies [3cf6a44]
- Updated dependencies [561fe12]
- Updated dependencies [5fecc22]
- Updated dependencies [595844b]
- Updated dependencies [6cfa758]
- Updated dependencies [4f19091]
- Updated dependencies [e377918]
- Updated dependencies [f722411]
- Updated dependencies [28588d0]
- Updated dependencies [3b58921]
- Updated dependencies [9c283a1]
- Updated dependencies [c45dd80]
- Updated dependencies [48c5484]
- Updated dependencies [52971ff]
- Updated dependencies [06c3e5a]
- Updated dependencies [2da2979]
- Updated dependencies [cb2d6aa]
- Updated dependencies [d463c46]
- Updated dependencies [ad50d61]
- Updated dependencies [50bfbb8]
- Updated dependencies [f26469a]
- Updated dependencies [7501d0c]
- Updated dependencies [4ef1ea9]
- Updated dependencies [58b513a]
- Updated dependencies [acf3b33]
- Updated dependencies [41dd132]
- Updated dependencies [45ef94e]
- Updated dependencies [d7411fa]
- Updated dependencies [c6075a7]
- Updated dependencies [cd51dbb]
- Updated dependencies [3f568c1]
- Updated dependencies [573a376]
- Updated dependencies [5c2d5cf]
- Updated dependencies [cbc06ff]
- Updated dependencies [43916f3]
- Updated dependencies [f590f3e]
- Updated dependencies [9fa05c6]
- Updated dependencies [ed0edb1]
- Updated dependencies [a10987a]
- Updated dependencies [8f141a2]
- Updated dependencies [d24e4ab]
- Updated dependencies [f66340a]
- Updated dependencies [fed637c]
- Updated dependencies [f77d078]
- Updated dependencies [4997cae]
- Updated dependencies [7e1b2b9]
- Updated dependencies [3110de5]
- Updated dependencies [1948c5f]
- Updated dependencies [0e83fe0]
- Updated dependencies [37c9ccb]
- Updated dependencies [7a7ab47]
- Updated dependencies [c23e556]
- Updated dependencies [08f4bad]
- Updated dependencies [c3a4a30]
- Updated dependencies [70f454a]
- Updated dependencies [9f84e5f]
- Updated dependencies [368deee]
- Updated dependencies [6156fdd]
- Updated dependencies [8644ce7]
- Updated dependencies [0d6589d]
- Updated dependencies [c54aa57]
- Updated dependencies [53257a5]
- Updated dependencies [8aecf6d]
- Updated dependencies [5f741ed]
- Updated dependencies [b4c99b8]
- Updated dependencies [115d387]
- Updated dependencies [e0050ba]
- Updated dependencies [14f4d8f]
- Updated dependencies [8ddadc1]
- Updated dependencies [183ed23]
- Updated dependencies [08bf7d2]
- Updated dependencies [a03bc4e]
- Updated dependencies [a56e1da]
- Updated dependencies [a56e1da]
- Updated dependencies [27ee984]
- Updated dependencies [4d4ec16]
- Updated dependencies [d763ee7]
- Updated dependencies [8018e00]
- Updated dependencies [844218f]
- Updated dependencies [8cce05b]
- Updated dependencies [0d727b7]
- Updated dependencies [ff0d1f1]
- Updated dependencies [1f1cd21]
- Updated dependencies [b1c41e5]
- Updated dependencies [ea1b70a]
- Updated dependencies [10321fa]
- Updated dependencies [021524c]
- Updated dependencies [4f7d6f7]
- Updated dependencies [b848b47]
- Updated dependencies [129e637]
- Updated dependencies [13f5466]
- Updated dependencies [ff6f976]
- Updated dependencies [47ed85d]
- Updated dependencies [0819cab]
- Updated dependencies [97e0f93]
- Updated dependencies [c8d4b90]
- Updated dependencies [00aa574]
- Updated dependencies [69c3dc4]
- Updated dependencies [d95d34f]
- Updated dependencies [76eea0f]
- Updated dependencies [62692b7]
- Updated dependencies [8695703]
- Updated dependencies [84b1e0c]
- Updated dependencies [151e812]
- Updated dependencies [49c6bf3]
- Updated dependencies [4ed453d]
- Updated dependencies [6210a08]
- Updated dependencies [81c1ae9]
- Updated dependencies [51b67f1]
- Updated dependencies [66452df]
- Updated dependencies [4f9a3f8]
- Updated dependencies [00dd362]
- Updated dependencies [1cda7ea]
- Updated dependencies [bac4864]
- Updated dependencies [8c29b81]
- Updated dependencies [a68b475]
- Updated dependencies [c75453e]
- Updated dependencies [1e96009]
- Updated dependencies [4fb03eb]
- Updated dependencies [ff04943]
- Updated dependencies [ab91323]
- Updated dependencies [fbb62e1]
- Updated dependencies [43ae80e]
- Updated dependencies [5078f2f]
- Updated dependencies [57445a6]
- Updated dependencies [01967c3]
- Updated dependencies [0212714]
- Updated dependencies [15d2766]
- Updated dependencies [5078f2f]
- Updated dependencies [1f3e9f6]
- Updated dependencies [8b1841f]
- Updated dependencies [012f0a1]
- Updated dependencies [dedc16c]
- Updated dependencies [305fe60]
- Updated dependencies [227e952]
- Updated dependencies [e91149e]
- Updated dependencies [422df61]
- Updated dependencies [06c1f54]
- Updated dependencies [489d9fe]
- Updated dependencies [c349576]
- Updated dependencies [706c8c6]
- Updated dependencies [c063734]
- Updated dependencies [c0dd417]
- Updated dependencies [0439a04]
- Updated dependencies [517e415]
- Updated dependencies [0f2778c]
- Updated dependencies [5bf7242]
- Updated dependencies [f92d271]
- Updated dependencies [6ddb97b]
- Updated dependencies [2af9729]
- Updated dependencies [adb65d1]
- Updated dependencies [adb65d1]
- Updated dependencies [adb65d1]
- Updated dependencies [e68d23b]
- Updated dependencies [fce6f78]
- Updated dependencies [3d4f423]
- Updated dependencies [d7f299c]
- Updated dependencies [f9fda2a]
- Updated dependencies [91138ec]
- Updated dependencies [9981f27]
- Updated dependencies [87af66e]
- Updated dependencies [3801775]
- Updated dependencies [40570d6]
- Updated dependencies [3c617a2]
- Updated dependencies [f42afe7]
- Updated dependencies [f339060]
- Updated dependencies [40914bd]
- Updated dependencies [2a6f26a]
- Updated dependencies [ddd5941]
- Updated dependencies [b7dee0e]
- Updated dependencies [68250f6]
- Updated dependencies [6161010]
- Updated dependencies [fd462c5]
- Updated dependencies [d15e439]
- Updated dependencies [6831e04]
- Updated dependencies [efaafe3]
- Updated dependencies [875ae40]
- Updated dependencies [1de73c0]
- Updated dependencies [8316d3d]
- Updated dependencies [da50177]
- Updated dependencies [6cc6177]
- Updated dependencies [fe0473d]
- Updated dependencies [7e9c50c]
- Updated dependencies [6f82fd0]
- Updated dependencies [5cf9941]
- Updated dependencies [5cf9941]
- Updated dependencies [5f34d65]
- Updated dependencies [8fe4eaf]
- Updated dependencies [204356a]
- Updated dependencies [59571b2]
- Updated dependencies [84a27e7]
- Updated dependencies [7939732]
- Updated dependencies [0ad44a3]
- Updated dependencies [c94191d]
- Updated dependencies [dbc1765]
- Updated dependencies [ebac615]
- Updated dependencies [2d18ba8]
- Updated dependencies [6361b99]
- Updated dependencies [c2f8bff]
- Updated dependencies [d58bf7a]
- Updated dependencies [dbe0716]
- Updated dependencies [3550665]
- Updated dependencies [98b17fe]
- Updated dependencies [148c6eb]
- Updated dependencies [68b2430]
- Updated dependencies [bebc2cf]
- Updated dependencies [ffa9559]
- Updated dependencies [bbb4ad3]
- Updated dependencies [8d60333]
- Updated dependencies [db46566]
- Updated dependencies [276174a]
- Updated dependencies [0a71cde]
- Updated dependencies [c279520]
- Updated dependencies [c279520]
- Updated dependencies [c385d3b]
- Updated dependencies [038ccf5]
- Updated dependencies [2776e88]
- Updated dependencies [c3da753]
- Updated dependencies [4e10d4b]
- Updated dependencies [4111380]
- Updated dependencies [061e342]
- Updated dependencies [9a65a48]
- Updated dependencies [079edad]
- Updated dependencies [9b99640]
- Updated dependencies [712df42]
- Updated dependencies [33a0d4f]
- Updated dependencies [083e040]
- Updated dependencies [c2bfa3e]
- Updated dependencies [579b857]
- Updated dependencies [68aa1be]
- Updated dependencies [d92684a]
- Updated dependencies [50b4bf8]
- Updated dependencies [3eb778d]
- Updated dependencies [91875c7]
- Updated dependencies [1bc265f]
- Updated dependencies [39fafc0]
- Updated dependencies [c573d28]
- Updated dependencies [ee2ffca]
- Updated dependencies [b1490f2]
- Updated dependencies [44ccf94]
- Updated dependencies [1dbf19a]
- Updated dependencies [7d6742a]
- Updated dependencies [14badad]
- Updated dependencies [f4d6bc5]
- Updated dependencies [6e8f663]
- Updated dependencies [6e8f663]
- Updated dependencies [3e87d7b]
- Updated dependencies [f07d63a]
- Updated dependencies [709a087]
- Updated dependencies [fd9ac00]
- Updated dependencies [54dc93a]
- Updated dependencies [3c53b85]
- Updated dependencies [56c9cae]
- Updated dependencies [eb03564]
- Updated dependencies [5df10ec]
- Updated dependencies [2980483]
- Updated dependencies [1028438]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [7b68db9]
- Updated dependencies [5064289]
- Updated dependencies [67d87f3]
- Updated dependencies [c826e8a]
- Updated dependencies [8fbae19]
- Updated dependencies [e50ab8f]
- Updated dependencies [21ad7c5]
- Updated dependencies [d2caaec]
- Updated dependencies [0a3ea67]
- Updated dependencies [319b06f]
- Updated dependencies [b620c4b]
- Updated dependencies [7870900]
- Updated dependencies [1f97fce]
- Updated dependencies [8361dfc]
- Updated dependencies [3ffa92d]
- Updated dependencies [0b87f12]
- Updated dependencies [2db5c6c]
- Updated dependencies [9609c13]
- Updated dependencies [4af32b9]
- Updated dependencies [cd10d6a]
- Updated dependencies [3df181b]
- Updated dependencies [bb13a30]
- Updated dependencies [da08375]
- Updated dependencies [32dc5d8]
- Updated dependencies [b316afa]
- Updated dependencies [d1139f9]
- Updated dependencies [8b47659]
- Updated dependencies [86ce7a3]
- Updated dependencies [d769237]
- Updated dependencies [ce51400]
- Updated dependencies [d528ebc]
- Updated dependencies [49c09ed]
- Updated dependencies [fea0712]
- Updated dependencies [9cbb41b]
- Updated dependencies [ccdfe62]
- Updated dependencies [7e4df28]
- Updated dependencies [eec2bc3]
- Updated dependencies [08a1a89]
- Updated dependencies [8db60b1]
- Updated dependencies [3d1de0b]
- Updated dependencies [f9c6f92]
- Updated dependencies [a145e24]
- Updated dependencies [d59478f]
- Updated dependencies [6e2a8f2]
- Updated dependencies [a7f7f3f]
- Updated dependencies [7b90456]
- Updated dependencies [34daac1]
- Updated dependencies [03f39cc]
- Updated dependencies [03f39cc]
- Updated dependencies [898b056]
- Updated dependencies [887f4de]
- Updated dependencies [9603893]
- Updated dependencies [9da8804]
- Updated dependencies [cf4d9b2]
- Updated dependencies [216524a]
- Updated dependencies [bc31d45]
- Updated dependencies [d9c5f45]
- Updated dependencies [c665d05]
- Updated dependencies [d95948d]
- Updated dependencies [ea82c96]
- Updated dependencies [0124851]
- Updated dependencies [d994002]
- Updated dependencies [7971d24]
- Updated dependencies [a549983]
- Updated dependencies [3fbcce2]
- Updated dependencies [ba2d960]
- Updated dependencies [945334e]
- Updated dependencies [4fd11b9]
- Updated dependencies [28c2fe8]
- Updated dependencies [714124a]
- Updated dependencies [b29b77a]
- Updated dependencies [f4d02e6]
- Updated dependencies [f19ee34]
- Updated dependencies [91fc398]
- Updated dependencies [c1fb1fe]
- Updated dependencies [dee7531]
- Updated dependencies [a5fe764]
- Updated dependencies [d042837]
- Updated dependencies [af457fe]
- Updated dependencies [c35318c]
- Updated dependencies [babd67f]
- Updated dependencies [62eecbc]
- Updated dependencies [e542b7b]
- Updated dependencies [0d68ce2]
- Updated dependencies [4b57756]
- Updated dependencies [0346b57]
- Updated dependencies [f13adae]
- Updated dependencies [e6b424b]
- Updated dependencies [8338d07]
- Updated dependencies [58695bb]
- Updated dependencies [94b3463]
- Updated dependencies [5704d13]
- Updated dependencies [d316627]
- Updated dependencies [f576dee]
- Updated dependencies [643519b]
- Updated dependencies [e130fd4]
- Updated dependencies [9e0ca91]
- Updated dependencies [3872243]
- Updated dependencies [147f389]
- Updated dependencies [d7d4605]
- Updated dependencies [0b30bb6]
- Updated dependencies [c8b1dbb]
- Updated dependencies [f950e92]
- Updated dependencies [fc198b2]
- Updated dependencies [44d0f88]
- Updated dependencies [d38006b]
- Updated dependencies [1095535]
- Updated dependencies [dbf6d27]
- Updated dependencies [951cd61]
- Updated dependencies [c69722e]
- Updated dependencies [51a31e0]
- Updated dependencies [aca32d2]
- Updated dependencies [7f72b49]
- Updated dependencies [a294369]
- Updated dependencies [3af1b4b]
- Updated dependencies [301a378]
- Updated dependencies [b9292dd]
- Updated dependencies [d79520c]
- Updated dependencies [d78a817]
- Updated dependencies [4374517]
- Updated dependencies [fb32a1c]
- Updated dependencies [84d209d]
- Updated dependencies [77d1564]
- Updated dependencies [444dce6]
- Updated dependencies [1a3eb7f]
- Updated dependencies [1fe9c62]
- Updated dependencies [1f92981]
- Updated dependencies [dc4a2cd]
- Updated dependencies [93e0354]
- Updated dependencies [ee43199]
- Updated dependencies [3dfffef]
- Updated dependencies [cef9a80]
- Updated dependencies [f7c791f]
- Updated dependencies [53ca731]
- Updated dependencies [3818f27]
- Updated dependencies [06d5dff]
- Updated dependencies [0c45d66]
- Updated dependencies [b98173c]
- Updated dependencies [c19307a]
- Updated dependencies [b706ec6]
- Updated dependencies [1f95c61]
- Updated dependencies [1e0063f]
- Updated dependencies [1536c07]
- Updated dependencies [08255e0]
- Updated dependencies [93a189f]
- Updated dependencies [69061e8]
- Updated dependencies [599a005]
- Updated dependencies [6a3e3ac]
- Updated dependencies [1a66d75]
- Updated dependencies [2b06762]
- Updated dependencies [f32b7d6]
- Updated dependencies [724b369]
- Updated dependencies [9743edf]
- Updated dependencies [c9ea363]
- Updated dependencies [8c023b2]
- Updated dependencies [cf90b4b]
- Updated dependencies [1b8349f]
- Updated dependencies [291563f]
- Updated dependencies [d07ece7]
- Updated dependencies [6b2e596]
- Updated dependencies [c99c8a5]
- Updated dependencies [ad4984f]
- Updated dependencies [37a2151]
- Updated dependencies [5c00c57]
- Updated dependencies [f00ab66]
- Updated dependencies [eb947b6]
- Updated dependencies [bb2c500]
- Updated dependencies [05e97de]
- Updated dependencies [531d132]
- Updated dependencies [91954d3]
- Updated dependencies [31a291a]
- Updated dependencies [dee265e]
- Updated dependencies [6aa7b9f]
- Updated dependencies [bc67b32]
- Updated dependencies [d7ac4ab]
- Updated dependencies [4868231]
- Updated dependencies [5c2a41a]
- Updated dependencies [79d7153]
- Updated dependencies [726956e]
- Updated dependencies [801dda1]
- Updated dependencies [9e6a192]
- Updated dependencies [bbc6411]
- Updated dependencies [c335a23]
- Updated dependencies [64188fb]
- Updated dependencies [3787cb6]
- Updated dependencies [526d87e]
- Updated dependencies [8f241d4]
- Updated dependencies [d6508b1]
- Updated dependencies [91d5e9b]
- Updated dependencies [09a1d7b]
- Updated dependencies [3c0e8b4]
- Updated dependencies [4494911]
- Updated dependencies [5f55f96]
- Updated dependencies [54e71e9]
- Updated dependencies [3e83ef2]
- Updated dependencies [6477f39]
- Updated dependencies [0b9a11b]
- Updated dependencies [e57fb78]
- Updated dependencies [d582996]
- Updated dependencies [44cf0fc]
- Updated dependencies [e15e96e]
- Updated dependencies [4b7826d]
- Updated dependencies [42bf4c9]
- Updated dependencies [c8bfac1]
- Updated dependencies [f61773f]
- Updated dependencies [d11b7fd]
- Updated dependencies [1177710]
- Updated dependencies [789893a]
- Updated dependencies [8d081ed]
- Updated dependencies [259cc46]
- Updated dependencies [fcfe54b]
- Updated dependencies [b92c9b8]
- Updated dependencies [ec3df88]
- Updated dependencies [c0724ea]
- Updated dependencies [14de0ff]
- Updated dependencies [347998b]
- Updated dependencies [5796b9b]
- Updated dependencies [6e07cd8]
- Updated dependencies [458575c]
- Updated dependencies [fcdb79d]
- Updated dependencies [fb26c1c]
- Updated dependencies [9979315]
- Updated dependencies [6e9dd28]
- Updated dependencies [73bb48c]
- Updated dependencies [8fdb82a]
- Updated dependencies [538565c]
- Updated dependencies [7642f26]
- Updated dependencies [2475dac]
- Updated dependencies [1224c54]
- Updated dependencies [b88d069]
- Updated dependencies [ef4e8c5]
- Updated dependencies [c9a2c40]
- Updated dependencies [2affdcd]
- Updated dependencies [cadf919]
- Updated dependencies [715cb7f]
- Updated dependencies [0632f7e]
- Updated dependencies [7017e4e]
- Updated dependencies [8e8b136]
- Updated dependencies [38dc0b5]
- Updated dependencies [8b98deb]
- Updated dependencies [40bc109]
- Updated dependencies [c5e4900]
- Updated dependencies [aa37e2d]
- Updated dependencies [2f640d9]
- Updated dependencies [b9be251]
- Updated dependencies [ec852d7]
- Updated dependencies [b37e2a0]
- Updated dependencies [b4fe7d7]
- Updated dependencies [b8b7727]
- Updated dependencies [9d033b7]
- Updated dependencies [43b0afa]
- Updated dependencies [3d1482a]
- Updated dependencies [04c6bb7]
- Updated dependencies [7e7f128]
- Updated dependencies [c8bd98f]
- Updated dependencies [ac67006]
- Updated dependencies [b1df2c9]
- Updated dependencies [1265a30]
- Updated dependencies [4bdc776]
- Updated dependencies [a817739]
- Updated dependencies [478d982]
- Updated dependencies [111b057]
- Updated dependencies [28ed967]
- Updated dependencies [d89b4a4]
- Updated dependencies [b0478d0]
- Updated dependencies [adfb29e]
- Updated dependencies [51ec127]
- Updated dependencies [10023a6]
- Updated dependencies [e913b3b]
- Updated dependencies [14fce1d]
- Updated dependencies [b9183ea]
- Updated dependencies [08f57e2]
- Updated dependencies [3591ecf]
- Updated dependencies [6eb313c]
- Updated dependencies [04bd17a]
- Updated dependencies [c385d91]
- Updated dependencies [e4ac351]
- Updated dependencies [4e8b349]
- Updated dependencies [e5d395d]
- Updated dependencies [39f28e8]
- Updated dependencies [a7886d3]
- Updated dependencies [7b7b4c0]
- Updated dependencies [81c37c2]
- Updated dependencies [9804d81]
- Updated dependencies [af545ea]
- Updated dependencies [d4e6020]
- Updated dependencies [296c0e9]
- Updated dependencies [860fa47]
- Updated dependencies [01503f8]
- Updated dependencies [95469b0]
- Updated dependencies [eb7cce2]
- Updated dependencies [5d570e0]
- Updated dependencies [cf4d9b2]
- Updated dependencies [784e769]
- Updated dependencies [1602a49]
- Updated dependencies [a660413]
- Updated dependencies [57bffa6]
- Updated dependencies [cf323ff]
- Updated dependencies [59afb6c]
- Updated dependencies [af29db1]
- Updated dependencies [40b59f0]
- Updated dependencies [03e32b3]
- Updated dependencies [33a4274]
- Updated dependencies [b82e007]
- Updated dependencies [48f8bd4]
- Updated dependencies [c39a23b]
- Updated dependencies [3fd287b]
- Updated dependencies [04a5aaf]
- Updated dependencies [c0f7d0e]
- Updated dependencies [5c80f89]
- Updated dependencies [00347b5]
- Updated dependencies [b4077a5]
- Updated dependencies [2c9ddde]
- Updated dependencies [b5b76c3]
- Updated dependencies [6642e7a]
- Updated dependencies [58c5982]
- Updated dependencies [92fef93]
- Updated dependencies [7692477]
- Updated dependencies [1fa1195]
- Updated dependencies [809c0d5]
- Updated dependencies [0ef4264]
- Updated dependencies [727ac98]
- Updated dependencies [5e48ee7]
- Updated dependencies [bc3a0ac]
- Updated dependencies [a071255]
- Updated dependencies [01e2725]
- Updated dependencies [a5e49ac]
- Updated dependencies [5d8d69d]
- Updated dependencies [b89f1b5]
- Updated dependencies [da7c559]
- Updated dependencies [e8740c5]
- Updated dependencies [66c854d]
- Updated dependencies [4a1e898]
- Updated dependencies [793e077]
- Updated dependencies [5baf187]
- Updated dependencies [98a4b0c]
- Updated dependencies [372ce7c]
- Updated dependencies [398a798]
- Updated dependencies [3aa008d]
- Updated dependencies [57357ab]
- Updated dependencies [04eba3d]
- Updated dependencies [69dd4b0]
- Updated dependencies [fd06b7a]
- Updated dependencies [69dd4b0]
- Updated dependencies [7d3b8d6]
- Updated dependencies [15f8357]
- Updated dependencies [378c955]
- Updated dependencies [56fa31b]
- Updated dependencies [babd660]
- Updated dependencies [0defe10]
- Updated dependencies [5fbb899]
- Updated dependencies [7d50dc8]
- Updated dependencies [425b0ab]
- Updated dependencies [595e9cb]
- Updated dependencies [20d025f]
- Updated dependencies [64b278e]
- Updated dependencies [695b9db]
- Updated dependencies [39e9a82]
- Updated dependencies [9c5fb3e]
- Updated dependencies [dabe860]
- Updated dependencies [5a0bb8d]
- Updated dependencies [abb5449]
- Updated dependencies [d5be690]
- Updated dependencies [d280de9]
- Updated dependencies [f9dd033]
- Updated dependencies [6296909]
- Updated dependencies [660e7cd]
  - @objectstack/spec@19.0.0
  - @object-ui/i18n@19.0.0
  - @object-ui/fields@19.0.0
  - @object-ui/types@19.0.0
  - @object-ui/core@19.0.0
  - @object-ui/components@19.0.0
  - @object-ui/react@19.0.0
  - @object-ui/permissions@19.0.0

## 18.6.0

### Patch Changes

- 571cf90: perf(console): the first load stops downloading the form and view packages; `@object-ui/plugin-form/core` and `@object-ui/plugin-view/core` publish their pure helpers without registering anything
  
  Clause-②: yes (widening) — two new published `exports` subpaths, `@object-ui/plugin-form/core` and `@object-ui/plugin-view/core`, join what the packages accept; nothing is removed or renamed, and the package roots export the same names as before
  Metadata-protocol: none
  
  `@object-ui/plugin-form` and `@object-ui/plugin-view` register their renderers with `ComponentRegistry` when their root entry is evaluated, and each root reaches every surface of its package. A host that imported one pure helper from the root therefore kept the whole package. Each package now publishes a `/core` subpath that registers nothing:
  
  - `@object-ui/plugin-form/core`: `filterSystemFields`, `isAutoGeneratedFieldType`, `isWideFieldType`, `inferColumns`, `containerGridColsFor`, `resolveInlineMode`, `omitServerResolvedDefaults`, `optionListDefault`, `resolveSectionGroupReferences`, `useInitialFieldFocus`, and the parameter types they take (`InlineMode`, `FieldDefaultsSchemaLike`, `OptionListFieldLike`, `ResolveSectionGroupsOptions`).
  - `@object-ui/plugin-view/core`: `deriveRecordSurface`, `deriveRecordFlowSurface`, `overlayWidthFor`, `toFilterGroup`, `deriveFieldOptions`, `isImageLikeField`, `isGeoLikeField`, `pickPreferredField`, `KANBAN_GROUP_PREFERRED`, `PRIMARY_DATE_PREFERRED`, `END_DATE_PREFERRED`, and the types `RecordSurface`, `RecordFlowSurface`, `FieldOption`.
  
  The same names stay exported from each package root, unchanged; nothing to migrate. The subpath ships ESM only (`import`), as `@object-ui/plugin-chatbot/core` does.
  
  The console (`@object-ui/console`, and the shell it draws, `@object-ui/app-shell`) takes these helpers from the subpaths, draws the global record form, the action modal's form and a flow's object-form screen through `lazy()`, and registers the tags the two packages register (`object-form`, `view:form`, `embeddable-form`, `object-master-detail-form`, `record:line_items`, `object-view`, `view:simple`, `view-switcher`, `filter-ui`, `sort-ui`) as lazy stubs with the namespaces those registrations declare. Neither package is downloaded on the first load any more; each loads, and registers once, the first time a form or a view is drawn. What every page draws is unchanged; the first record form or action form opened in a session waits for the form chunk before it shows.
- 2c296cf: feat(fields): the lookup picker reads `{ $record }` lookupFilters values from the record being edited and sends `orEmpty`
  
  Clause-②: no
  Metadata-protocol: none
  
  A `lookupFilters` entry may compare a candidate column with a value of the record being edited, written `{ $record: 'quote_date' }` or, one lookup hop away, `{ $record: 'account.cb_market' }`, and may add `orEmpty: true` so a candidate whose column is null also matches. The schema has accepted both since the previous release; the lookup picker now honours them.
  
  - **The value.** Before the candidate query leaves the browser, the picker puts the value the reference names in its place: the quick-select popover, the table picker and the search-first people picker all send it. A one-hop path reads the lookup's target row once per id, its hop fields alone, unless the record already holds that row expanded. The query waits for that read and goes out once, with the value in it.
  - **An empty value.** While the referenced value is empty (null, unset, an empty string, or an unset hop lookup) or cannot be read (the hop's row or field does not come back, no object is named for the hop, or the host has no single-row reader), the entry is left out, the rule an unset `dependsOn` parent follows. A reference that was never resolved is never sent.
  - **Re-query.** Changing a referenced field re-queries the open picker once, with the new value. Changing any other field of the record does not.
  - **orEmpty.** An entry with `orEmpty: true` is sent as an `$or` of its comparison and a null match on the same column. Several such entries each keep their own alternative.
  - **Record forms opt in.** `ObjectForm` and authored form sections stamp such a lookup as drawn for a single record being edited, naming the object each hop's lookup points at (`withRecordBeingEdited`, exported from `@object-ui/fields`), through the spec's `referenceTargetOf`, so a hop through a `user` field, whose target the type fixes, resolves too. The picker resolves `{ $record }` only on that stamp. Any other host, such as a bulk action dialog that hands the widget its sibling parameters, leaves every `{ $record }` entry out. A bulk action parameter cannot claim the stamp by writing it: the bulk dialog never carries `recordBeingEdited` from a parameter onto its widget.
  - **Spec.** The `value`, `orEmpty` and `lookupFilters` describes on `FieldSchema` lose their `[PLANNED — not enforced]` markers and say what the picker does. The no-record example now names a bulk action over selected rows in place of a filter panel, which reads no `lookupFilters`.
  
  Literal entries and `dependsOn` query exactly as before.
- 0241df4: fix(plugin-form): a `record:line_items` or master-detail column that names only a `formula` field formats the value the way the formula declares it, so a `returnType: 'currency'` formula prints money instead of the bare number
  
  Clause-②: no
  Metadata-protocol: none
  
  A line-items column written as `{ name: 'total_price' }` takes its type from the child field. For a `formula` field it used to map `type: 'formula'` itself, which falls through to a plain text column, so a formula declaring `returnType: 'currency'` printed `157780` on screen and on a printed quote, where its record page and a column authored with `type: 'currency'` print `157,780`.
  
  The column now takes the type the formula's VALUE is declared as, read the way the formula's own table cell reads it: `returnType: 'currency'` gives a currency column, `number` a number column, `date` a date column, `boolean` a Yes / No select, `text` a text column. A `summary` field that declares its currency is a currency column. A formula with no `returnType`, and a summary that declares no currency, hydrate as before (text). The column stays computed and read-only, and a column that declares its own `type` keeps it. A currency column resolves its currency the way every currency column in the grid does.
  
  Nothing to migrate: a column that worked around this with `type: 'currency'` keeps working, and the key can now be dropped.
- dc54c60: fix(plugin-form): a record form's inline members resolve `{ $record }` lookupFilters, and only a record form can opt a lookup in
  
  Clause-②: no
  Metadata-protocol: none
  
  A lookup field's `lookupFilters` entry `{ $record: 'quote_date' }` (or one hop away, `{ $record: 'account.cb_market' }`) resolves in a record form, whatever its layout. Until now that held only for fields generated from the object schema.
  
  - **Inline members.** A `customFields` member and a self-describing inline section entry are fields of the record being edited too. A record form now stamps every field it draws in the one step every layout draws through (`gateFormFields`), after the members are merged and the sections expanded. Their `{ $record }` entries resolve like a generated field's. Before, they were left out of the candidate query.
  - **Only the form says so.** The picker honours only a stamp `withRecordBeingEdited` issued. A `recordBeingEdited` key written as data opts nothing in: on a standalone form's field, an action's parameter, or anywhere else, it is ignored and the `{ $record }` entry is left out. A record form also drops an authored `recordBeingEdited` from the fields it draws before it writes its own.
  
  Fields generated from the object schema, literal entries and `dependsOn` query exactly as before.
- 119c82c: fix(plugin-form): the master-detail Save bar stays in view, and closing a master-detail dialog with unsaved input asks first
  
  Clause-②: no
  Metadata-protocol: none
  
  A form with inline sub-tables (`subforms`) drew its Cancel and Save buttons after the last field and the last line, so in a dialog, a drawer or on the record page a long form had to be scrolled to the end before it could be saved.
  
  - **The action bar is pinned.** `MasterDetailForm` keeps its own Cancel and Save (ADR-0035 Decision §6), and the bar now sticks to the bottom edge of whatever scroll frame hosts the form: the dialog body, the drawer, the record page. The test ids `md-form-cancel` and `md-form-submit` are unchanged.
  - **Closing asks before it discards.** The master-detail arm of `ModalForm` closed on Escape, a backdrop click or the X with the typed values and edited lines gone. It now goes through the same "Discard changes?" confirmation, and the same page-unload prompt, as a form without sub-tables. Input counts when it is in the header fields, in the lines (a change the save would write; a blank line does not count) or in the open row editor. `DrawerForm` already routed its close through the guard, and now hears the master-detail form's input too. The explicit Cancel button still closes at once, and a successful save clears the guard.
  
  Nothing changes in how the form saves (one atomic `/api/v1/batch`), and no prop or type is added to the package's exports.
- dc66d33: feat(plugin-form): the form dialog's header has a maximize / restore button, like the record drawer's, and remembers the choice per object
  
  Clause-②: no
  Metadata-protocol: none
  
  A create or edit dialog could not be made bigger: a long form, or a form with line items, stayed in a dialog capped at 90% of the window height. The dialog header now has the record drawer's maximize button (the same icon, size and labels, "Maximize" / "Restore size"), just before the close (X) button.
  
  - **Maximize** widens the dialog to the `full` size (95% of the window width) and makes it fill 95% of the window height. The form body scrolls inside the dialog.
  - **Restore size** puts the dialog back to its declared or inferred size.
  - The form stays open the whole time. Typed values, the unsaved-changes prompt on close, and line items added in a form with `subforms` are all kept.
  - Both dialog kinds have the button: a plain form and a form with `subforms` (line items).
  - A maximized dialog with no declared `columns` uses the `full` column count, so a form with sixteen or more fields shows four per row.
  - The choice is remembered per object in the browser's local storage. The next dialog for that object opens the same way. Other objects are not affected.
  - On a phone the dialog already fills the screen, so the button is shown from the `sm` breakpoint up only.
  
  No metadata changes. An authored `modalSize` is still the size the dialog opens with until the user maximizes it.
- b1da9f5: feat(plugin-form): a sectioned form shows its sections as a navigation strip; a click scrolls to the section, and a section with errors carries the count
  
  Clause-②: yes (widening — one @object-ui/components export + new @object-ui/i18n locale keys; no FormSchema or spec key)
  Metadata-protocol: none
  
  The new export is `FormSectionNavContext` with its `FormSectionNavItem` / `FormSectionNavSink` types; the new locale keys are `form.sectionNav` and `form.sectionNavErrors`. Nothing that worked before is refused.
  
  A create or edit dialog whose form is stacked in sections now shows one entry per visible section between the title and the scrolling body; a full-page sectioned form shows the same strip above its sections, sticky at the top of the page. A click scrolls to the section, unfolding it first when it is collapsed, and the entry of the section in view is highlighted while the form scrolls. When a submit is refused, each entry shows how many fields in its section need fixing, and the count drops as the fields are fixed.
  
  The strip appears only with two or more visible sections. A section hidden by its `visibleWhen` is not listed. A tabbed form keeps its tab strip and gets no section strip. Nothing is configured: no form, section or field key turns it on or off.
  
  For hosts: the `form` renderer reports the section headings it draws, with each section's error count, to a sink provided through `FormSectionNavContext`; each heading row now carries a stable `id` and a `data-form-section` attribute naming its section.
- fecd2e9: feat(plugin-form): a form dialog with no declared `columns` spreads a field-heavy form to three columns, and to four in a `full` dialog
  
  Clause-②: no
  Metadata-protocol: none
  
  A record dialog whose form declares no `columns` drew every form two fields per row, however many fields it had. On a wide screen a long business form left most of the dialog empty. The dialog now picks its column count from the number of fields it shows:
  
  - **Up to eight fields:** two per row, as before.
  - **Nine or more fields:** three per row, in the standard dialog sizes.
  - **Sixteen or more fields in a `full` dialog** (`modalSize: 'full'`): four per row.
  
  The bounded `xl` dialog stops at three because its field area is already wider than the four-column breakpoint. Columns still follow the dialog's real width, so a narrow dialog and a phone show one column. Sections and the object's field groups that declare no `columns` get the same count. Long text, rich text, markdown, html and inline grid fields still take a whole row.
  
  A declared `columns`, including `1`, is drawn as written, on the form and on each section. The dialog's inferred size (`lg` or `xl`) is unchanged. Full-page, tabbed and wizard forms are unchanged: a section with no `columns` still draws two per row there.
  
  If your forms declare `columns: 2` only to keep the old dialog layout, you can remove it to get the wider layout.
- a8aa6ab: feat(plugin-form): a `file` / `image` field whose object field declares `multiple: true` takes the whole row in the form auto-layout
  
  Clause-②: no
  Metadata-protocol: none
  
  The form auto-layout now widens a multi-file field the way the detail view already does. A `file` or `image` field whose object field declares `multiple: true` takes the whole row by default, in every host that lays out a form: the form dialog (flat, sectioned, and the object's field groups), the full-page `ObjectForm` (flat and sectioned), `TabbedForm` and `WizardForm`. In a three- or four-column dialog its file names are no longer cut short, and its thumbnails no longer wrap inside one cell.
  
  - **Single files stay one cell.** A `file` or `image` field without `multiple: true` keeps one cell, as before. A single file is one short name or one thumbnail.
  - **The author's width wins.** An authored `span: 'full'` or `colSpan` is drawn as written. A multi-image field the author gives `colSpan: 1` stays in one cell.
  - **Only the object field is read.** The rule reads `multiple` from the object field's own declaration, the same reading the detail view uses. `multiple` on any other type (a multi-value select, a multi lookup) changes nothing.
  
  **The spec text says the same.** The `FormField.span` description in `@objectstack/spec` now names a `file` / `image` field whose object field declares `multiple: true` among the types `'auto'` sizes to the full column count, and says an authored `colSpan` still wins over that default (`colSpan: 1` keeps such a field in one cell). Description text only: the key, its values and its default are unchanged.
  
  No metadata key is added and no export changes. `isWideFieldType` still answers on the type alone.
- 13e0305: fix(console): under draft preview, the New record form draws a field that exists only in the draft, disabled, and never writes it
  
  Clause-②: no
  Metadata-protocol: none
  
  Under `?preview=draft` the console reads metadata from the draft overlay, so the New record page and the global New/Edit modal listed a field the draft adds. Its definition, though, came from the adapter's published `getObjectSchema`, which does not declare it, so the form dropped it. In draft preview both surfaces now hand the form a data source that answers the published object definition plus each field only the draft declares, with its draft definition and the marker `_draftOnly: true`; the form draws such a field disabled and does not require it (its draft `required` / `requiredWhen` are dropped from that copy, so a required draft field cannot make the save refuse), and the data source leaves it out of the record a create or update sends, so neither a value nor its declared default is written. The data door validates against the published object, and preview keeps the data plane untouched (ADR-0037 Phase 1). Outside preview the form gets the adapter itself, so the published path is unchanged and still reads each object document once. A draft list column on a draft-only field is not covered here.
  
  `@object-ui/plugin-form`: `ObjectForm` and the shared object-schema field mapping draw a field carrying `_draftOnly: true` disabled, and a form view restating `required` over such a field does not make it required. `_draftOnly` is an underscore-private convention between the console and this package, never an authoring key; nothing new is exported.
- 6e2838c: fix(plugin-form): the master-detail record dialog keeps its Save bar at the dialog's bottom, and the form section navigation follows a scroll that lands inside its click hold
  
  Clause-②: no
  Metadata-protocol: none
  
  **Save bar.** A record dialog whose form carries an inline sub-table (`subforms`) drew the master-detail form's Save bar as a sticky box inside the dialog's body scroller. A sticky box stops at its scroller's content edge, so the bar floated above the dialog's bottom by the scroller's bottom padding, and rose further as the body scrolled past the form's own end. The dialog now hands the form a frame of fixed height: the form scrolls its body in a box of its own and draws the bar as the row below it, outside the scrolled content. From the bar's bottom to the dialog's bottom is now the dialog's padding at every scroll position, maximized too — the same distance as the footer of a dialog without a sub-table. The form still owns its Save (ADR-0035 Decision §6), the close guard is unchanged, and the drawer and the record page keep the sticky bar.
  
  **Section navigation.** After a click on a section entry, the navigation holds the highlight for 800 ms so the jump does not light up every section it passes. A scroll that landed inside that hold was never measured, so a refused submit right after a jump left the highlight on the clicked section while the form showed its first error. The navigation now measures once more when the hold ends. At the bottom of a short tail, where several headings are in view, the section the click picked keeps the highlight.
- Updated dependencies [e53e02e]
- Updated dependencies [1f923d7]
- Updated dependencies [64c4285]
- Updated dependencies [0e2ead3]
- Updated dependencies [b1efa37]
- Updated dependencies [ffa6db1]
- Updated dependencies [c493adb]
- Updated dependencies [84e6bbb]
- Updated dependencies [69783b7]
- Updated dependencies [bb17350]
- Updated dependencies [3372da0]
- Updated dependencies [a061708]
- Updated dependencies [c59198f]
- Updated dependencies [fb3d1ff]
- Updated dependencies [2068e03]
- Updated dependencies [5c7e448]
- Updated dependencies [de3538c]
- Updated dependencies [5326028]
- Updated dependencies [f7b2d02]
- Updated dependencies [bb3c163]
- Updated dependencies [d635555]
- Updated dependencies [0ac112f]
- Updated dependencies [c934631]
- Updated dependencies [b019048]
- Updated dependencies [63e47fe]
- Updated dependencies [b005638]
- Updated dependencies [a78781a]
- Updated dependencies [e5c2d76]
- Updated dependencies [db3bbd3]
- Updated dependencies [9f32c0f]
- Updated dependencies [109a903]
- Updated dependencies [2539ad9]
- Updated dependencies [98a4449]
- Updated dependencies [fdfccbf]
- Updated dependencies [fa1fb6f]
- Updated dependencies [d10f652]
- Updated dependencies [ba03d5e]
- Updated dependencies [3e49033]
- Updated dependencies [1078c73]
- Updated dependencies [6091b64]
- Updated dependencies [61ded62]
- Updated dependencies [75ab117]
- Updated dependencies [071323e]
- Updated dependencies [39fa82b]
- Updated dependencies [41ff7c3]
- Updated dependencies [aab8b31]
- Updated dependencies [e0670b9]
- Updated dependencies [50d655f]
- Updated dependencies [3a08833]
- Updated dependencies [0e2e4f5]
- Updated dependencies [b4eea88]
- Updated dependencies [bef80d3]
- Updated dependencies [e0670b9]
- Updated dependencies [8436f67]
- Updated dependencies [9e6fee1]
- Updated dependencies [52ec26f]
- Updated dependencies [c2cabce]
- Updated dependencies [4c0cf65]
- Updated dependencies [31eb2ae]
- Updated dependencies [6fb3d0c]
- Updated dependencies [2c296cf]
- Updated dependencies [fa9d695]
- Updated dependencies [d9c4b62]
- Updated dependencies [8c6ddc5]
- Updated dependencies [5a75579]
- Updated dependencies [1bf90a0]
- Updated dependencies [27c0b20]
- Updated dependencies [6a7403b]
- Updated dependencies [04e7b90]
- Updated dependencies [3b1307e]
- Updated dependencies [842637a]
- Updated dependencies [227ae36]
- Updated dependencies [1177058]
- Updated dependencies [dc54c60]
- Updated dependencies [a8e794f]
- Updated dependencies [d57d6ee]
- Updated dependencies [bdd5176]
- Updated dependencies [22bf910]
- Updated dependencies [2b267b7]
- Updated dependencies [371e5f1]
- Updated dependencies [11e0441]
- Updated dependencies [f23c71e]
- Updated dependencies [4240719]
- Updated dependencies [6302c2c]
- Updated dependencies [7b3e955]
- Updated dependencies [518baca]
- Updated dependencies [066177b]
- Updated dependencies [6c7d730]
- Updated dependencies [ddab49d]
- Updated dependencies [1538596]
- Updated dependencies [21d84a8]
- Updated dependencies [4fb8790]
- Updated dependencies [b86331d]
- Updated dependencies [a1082f3]
- Updated dependencies [f02f4f6]
- Updated dependencies [e2d3514]
- Updated dependencies [e95210d]
- Updated dependencies [26cab15]
- Updated dependencies [e9f65a3]
- Updated dependencies [13c62a6]
- Updated dependencies [77b42a1]
- Updated dependencies [4db3750]
- Updated dependencies [2e29287]
- Updated dependencies [8bc0808]
- Updated dependencies [e61af97]
- Updated dependencies [b1da9f5]
- Updated dependencies [a931063]
- Updated dependencies [14619f5]
- Updated dependencies [e47c1cb]
- Updated dependencies [758bbe7]
- Updated dependencies [99bd220]
- Updated dependencies [13057ce]
- Updated dependencies [a8aa6ab]
- Updated dependencies [9cf74ae]
- Updated dependencies [81ea504]
- Updated dependencies [c81f498]
- Updated dependencies [4bdbdac]
- Updated dependencies [3bbda33]
- Updated dependencies [d656d62]
- Updated dependencies [6c1f9b3]
- Updated dependencies [e05445e]
- Updated dependencies [90f2b1c]
- Updated dependencies [b633afe]
- Updated dependencies [0584eb5]
- Updated dependencies [94c9491]
- Updated dependencies [fff0ad0]
- Updated dependencies [65ec3c5]
- Updated dependencies [4aeeca5]
- Updated dependencies [aa0fde3]
- Updated dependencies [421f180]
- Updated dependencies [2fcc9cf]
- Updated dependencies [7b7272f]
- Updated dependencies [cb7d514]
- Updated dependencies [743308b]
- Updated dependencies [97cd541]
- Updated dependencies [2487242]
- Updated dependencies [4443014]
- Updated dependencies [343c49c]
- Updated dependencies [6d2db1d]
- Updated dependencies [92a5cac]
- Updated dependencies [db1a05c]
- Updated dependencies [d4b2a75]
- Updated dependencies [ad9b74b]
- Updated dependencies [3c535ee]
- Updated dependencies [59defa0]
- Updated dependencies [e2a4c66]
- Updated dependencies [c37e47a]
- Updated dependencies [a6c2b83]
- Updated dependencies [1354d2a]
- Updated dependencies [a2bb7d5]
  - @object-ui/i18n@18.6.0
  - @objectstack/spec@18.6.0
  - @object-ui/core@18.6.0
  - @object-ui/types@18.6.0
  - @object-ui/components@18.6.0
  - @object-ui/fields@18.6.0
  - @object-ui/permissions@18.6.0
  - @object-ui/react@18.6.0

## 18.5.0

### Patch Changes

- de476f1: fix(console): the fields no declared field group claims render under their own "Other" heading after the declared groups, on the record page, the record drawer and the form arms (#33229)
  
  Clause-②: yes (widening) — `@object-ui/i18n` adds the pack key `common.ungroupedSection` in every shipped locale ("Other" / 「其他」). Nothing is removed or renamed. `@object-ui/plugin-form` changes what its form arms draw, not its exports: the adapter that gains the heading argument (`deriveFieldGroupSections`) is internal to the package.
  Metadata-protocol: none
  
  `deriveFieldGroupLayout` (`@objectstack/spec/data`, ADR-0085 §5) ends an object's grouped layout with a keyless bucket holding every visible field no declared group claims. It exists only after at least one declared group. The Console drew it with no heading, so its fields read as members of the group above it, and when that group was collapsed they looked like its hidden contents.
  
  - **Record page and record drawer** (`RecordDetailView`, the same view embedded in the drawer and the split pane): the bucket's primary section is a titled card headed with the translated `common.ungroupedSection`; long-form fields still drop into "More details" after it.
  - **Forms** (`ObjectForm`, `ModalForm`, `DrawerForm`, on the no-sections field-group fallback): the bucket gets a divider row headed the same way, so the one row rule draws it as its own section.
  - **Unchanged:** an object that declares no field groups (no grouping applies, the layout is flat, no heading is added); a page or form view that authors its own sections; the spec, which keeps the bucket keyless. The heading is a presentation default the Console owns, not an authorable key.
- Updated dependencies [f229dfd]
- Updated dependencies [322ded7]
- Updated dependencies [f4cafd5]
- Updated dependencies [c747cf0]
- Updated dependencies [30e364e]
- Updated dependencies [f530d25]
- Updated dependencies [605d712]
- Updated dependencies [f31f784]
- Updated dependencies [7ffbb1a]
- Updated dependencies [89d7bef]
- Updated dependencies [51ceb43]
- Updated dependencies [d635599]
- Updated dependencies [548f8ff]
- Updated dependencies [16e3486]
- Updated dependencies [d38ceba]
- Updated dependencies [6538ba4]
- Updated dependencies [9673030]
- Updated dependencies [84c66d3]
- Updated dependencies [6c5d31f]
- Updated dependencies [f5121e8]
- Updated dependencies [b462444]
- Updated dependencies [82838e8]
- Updated dependencies [61ed314]
- Updated dependencies [40c73a8]
- Updated dependencies [2c98485]
- Updated dependencies [ba32e79]
- Updated dependencies [9317833]
- Updated dependencies [8ed2b89]
- Updated dependencies [1f8ce6e]
- Updated dependencies [c312b26]
- Updated dependencies [a9da547]
- Updated dependencies [5b2ec82]
- Updated dependencies [3e19223]
- Updated dependencies [1b878e7]
- Updated dependencies [6482c08]
- Updated dependencies [6222ecb]
- Updated dependencies [4c32b96]
- Updated dependencies [12d090d]
- Updated dependencies [728be58]
- Updated dependencies [1fd5d8a]
- Updated dependencies [26b5994]
- Updated dependencies [0ba30eb]
- Updated dependencies [27d042f]
- Updated dependencies [4dbcbdd]
- Updated dependencies [09da8c7]
- Updated dependencies [53f5a4c]
- Updated dependencies [d574341]
- Updated dependencies [bc50d11]
- Updated dependencies [de476f1]
- Updated dependencies [0be91f0]
- Updated dependencies [df9fe94]
- Updated dependencies [8f9eb3d]
- Updated dependencies [1da43fe]
- Updated dependencies [6ff3eee]
- Updated dependencies [8b53cc8]
- Updated dependencies [b392ff7]
- Updated dependencies [489ef5f]
- Updated dependencies [020ce3d]
- Updated dependencies [ee627c6]
- Updated dependencies [6446935]
- Updated dependencies [53b3544]
- Updated dependencies [3cbf1f2]
- Updated dependencies [89defde]
- Updated dependencies [f06f064]
- Updated dependencies [06e53a7]
- Updated dependencies [5604aeb]
- Updated dependencies [f64c0f9]
- Updated dependencies [dd291b8]
- Updated dependencies [e997113]
- Updated dependencies [615c67f]
- Updated dependencies [67274ac]
  - @objectstack/spec@18.5.0
  - @object-ui/i18n@18.5.0
  - @object-ui/fields@18.5.0
  - @object-ui/components@18.5.0
  - @object-ui/react@18.5.0
  - @object-ui/core@18.5.0
  - @object-ui/permissions@18.5.0
  - @object-ui/types@18.5.0

## 18.4.0

### Patch Changes

- 2e33533: feat(ui): a home-currency amount shows the rate and document date it was converted at
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A `record`-mode amount that declares `currencyConfig.homeAmount` (ADR-0144 D5) has its home field filled by the server when the record is saved. That home field now draws as a read-only amount in the organization's home currency, with the line "Converted at RATE on DATE" taken from the record's own rate and document-date fields, or "In the home currency (rate 1)" when the amount was already in the home currency. This holds on the record page and on authored form sections (the record dialog, the drawer and an inline `ObjectForm`), where it used to be a disabled number box with no currency symbol. A form laid out automatically still leaves readonly fields out, the home field included.
  
  `@object-ui/i18n` adds `homeAmountSourceOf`, `withHomeAmountSource`, `readHomeAmountSource`, `HOME_AMOUNT_SOURCE_KEY` and the `HomeAmountSource` type, plus two locale keys in every pack: `fields.currencyHome.convertedAt` and `fields.currencyHome.homeCurrency`. `@object-ui/fields` exports `HomeAmountHint`.
  
  The Studio field editor gains the three `homeAmount` pickers under `record` mode (home amount field, document date, rate field), listing only the fields the spec accepts for each. Re-picking an amount's currency code field no longer deletes its `homeAmount`.
- c580081: fix(ui): the console form page Edit, the kanban drop prompt and the Edit wizard judge a field's `requiredWhen` as the engine does, a transition gate against the stored record
  
  Clause-②: no
  Metadata-protocol: none
  
  - **`@object-ui/console` form page (`/forms/:name?recordId=`):** an Edit no longer refuses a record that already sits inside a `requiredWhen` gate without the value (for example a contract activated before its signed-copy rule existed). The field shows no required marker there, and an unrelated edit saves, as REST `PATCH` already accepts. Still refused: the edit that moves a record into the gate without the value, and clearing the value of a record that held it. A create form enforces as before.
  - **`@object-ui/plugin-kanban` drop prompt:** dropping a card no longer asks for a field the engine lets rest. A record already inside the gate without the value moves between columns with no dialog; a drop that moves a compliant record into the gate still asks for the value first.
  - **`@object-ui/plugin-form` Edit wizard:** the final submit's cross-step check no longer refuses a record that already sits inside a `requiredWhen` gate without the value; it asks `requiredWhenRestsOnStoredRecord` about the record as first read. The record reaches only that stored-record check, so a `visibleWhen` reading `previous` is still unevaluable at that check, as before. Moving a compliant record into the gate is still refused, and a Create wizard enforces as before.
  
  All three read the stored-record verdict `resolveFieldRuleState` already returns (`requiredWhenAtRest`, or its exported check `requiredWhenRestsOnStoredRecord`); no second rule.
- 8e5fabe: fix(app-shell): after Setup → Datasources syncs objects, the dialog links each new object and names the two steps left: add it to an app, and grant access
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **The result.** When a Sync run creates at least one object, the dialog stays open on the result instead of closing behind a toast: the count line, one link per created object (label, with the name beside it when they differ) that opens the object under the app the page is in, and the two steps left before people can use it, adding it to an app and granting access in a permission set. A run that creates nothing closes the dialog as before. Refused tables are still reported in the error toast.
  - **The widening.** Four new `studio` namespace rows in `@object-ui/i18n` (en and zh): `engine.datasource.syncNextStepsOne`, `engine.datasource.syncNextSteps`, `engine.datasource.syncNextStepApp` and `engine.datasource.syncNextStepAccess`.
  - **Form labels.** A declared field with no `label` is drawn in the form under its name with the first letter capitalised and underscores as spaces (`part_no` → `Part no`), the rule the list already draws it under, so one field reads the same in both. An authored label is unchanged.
- 8b0fbb8: fix(app-shell,fields,plugin-form,plugin-gantt,plugin-grid,components,console): record pages, forms, drawers and preview cards draw a served object label as served
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Now.** The record page (its title, breadcrumbs, related-list titles, delete and access-denied copy), the record form page and the console's create/edit dialog (title, save toast, way back to the list), the record drawer, the record preview card, the hover card over a lookup, a record-pointer cell, an object-ref cell, the closed-form notice, the gantt name column, the page header's record chrome, a form view's heading, the AI dock's surface chip, the Activity row and the report index name an object by the label the server served, as given. The server has already translated it, by its label order for an overridden item, so a `.custom` object extension's rename is kept over the base package's translation. Before, the served label reached the client's catalog lookup only as its fallback, so the base package's translation of the old name won on these surfaces after the list and header were fixed.
  - **Unchanged.** When no label is served, the catalog key is asked first and the machine name (or its humanized form) stays the last resort, as before. An unedited object shows the same text as before, because the server serves the catalog's translation for it. Related lists and reference rails that only know an object's name, and the packaged-actions table (its object list is read without the session's language), still look the name up in the catalog. English is unchanged.
- 5268f50: fix(plugin-form): the warning for a `scale` on a currency inline grid column names the currency's CLDR fraction digits
  
  Clause-②: no
  Metadata-protocol: none
  
  The console warning for an inline grid column that renders as `currency` and carries `scale` repeats the spec's refusal, which now says "the currency's CLDR fraction digits (2 for USD, 0 for JPY, 3 for KWD) decide how the cell displays the amount" instead of naming the ISO 4217 minor unit. Words only: the same columns are reported, and the column still renders at its currency's digits.
- 6be71ab: fix(ui): a stored field carrying an `expression` is read-only on every write surface, as a formula is
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **Before.** A non-`formula` field with an `expression` (for example a `currency` amount computed from quantity times unit price) is computed by the engine on every write, so a client-sent value never stands. The record form still drew it as an editable input, a list grid offered an editable cell, the record page offered inline edit, and the import wizard offered it as a column to write. The save then replaced what the user typed, with no message.
  - **Now.** Such a field is computed exactly as a `formula` is. The auto-layout create form leaves it out. The auto-layout edit form, and an authored form section on create or edit, draw its type's read face (the formatted value, no input), and the edit save does not send it. A list grid cell, the record page's details body, its highlight strip and its path stage offer no editor. The import wizard offers it only as a match key, as it does a `readonly` field, and the spreadsheet import bar does not offer it. The value itself is unchanged: the engine computed it before and still does.
  - **The widening.** `@object-ui/core` exports `isExpressionComputedField(def)`. It answers whether an object field carries a non-empty `expression`, either a bare CEL string or the `source` of the `{ dialect, source }` envelope, which is the spec's own reading. Every gate above asks it alongside its type list. Nothing is removed or renamed.
- 8ce5827: fix(fields, plugin-form): the permission-set picker lists one option per package that provides a set's name, and a grant's New form saves the package picked
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A permission set is identified by its package and its name, and the registry serves one item per package that provides a name. The `permission-ref` picker listed them by name alone, so two packages' sets of one name were two identical options, and a grant could not say which one it meant.
  
  - **Now.** Where more than one package provides a permission set's name, the picker lists one option per provider, each naming it: "Sales User (sales_user) · package com.acme.crm", or "… · defined in this environment" for the environment's own set. On a permission-set grant's New form, picking a package's set saves its package in the grant's package column beside the name. Picking the environment's set, or a name only one package provides, saves the name alone, as before.
  - **Where a form cannot name the package** (editing a grant, whose package the server re-stamps by its own rule, and an action input that takes a set's name only), a package's option is listed but cannot be picked, and a note under the picker says why. The environment's own set can still be picked. The picker never chooses between packages by their order.
  - **Shown values.** A stored name more than one package provides is shown as the set its grant's package column names. Without one it is shown as the environment's own set, or, where two packages provide it and none is named, as naming none.
  - **Unchanged.** A name one provider serves is listed, saved and shown exactly as before, with no note, on every form. The relationship pickers keep their autofill on every form, and every other widget gets no new prop. Every other read-only column, every other object's, and every edit are still stripped from the save. The server still judges the package: an insert naming a package that does not provide the set is refused.
  - **The widening.** `DataSource.listMetadataItems` (`@object-ui/types`) may answer an optional `packageId` on each item: the package it was served under, verbatim. `ObjectStackAdapter` (`@object-ui/data-objectstack`) answers it from the item's `_packageId`, and an item served without one reads as before. `@object-ui/fields` exports `PERMISSION_SET_GRANT_COLUMNS`, the grant's name and package columns, and `@object-ui/plugin-form` exports nothing new. `@object-ui/i18n` adds four `fields.registryRef.*` strings in every locale.
- 5c0f113: fix(fields, plugin-form): the permission-set picker refuses an option it cannot address by itself, knows a grant by its object, and the list cell labels a set by its package
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Edges the permission-set picker still had once two packages provide one permission-set name (after #32770):
  
  - **A disabled option.** The picker now refuses an option this form cannot address by itself. It no longer relies on the dropdown not letting it be clicked. Such a click writes nothing.
  - **Which form is a grant's.** The picker treats a column as the grant's permission-set column only on a permission-set grant's form. The form now tells the picker which object it edits. A `permission_set` column on another object, or a field no record form stamped, lists a package's option without letting it be picked, as an action input does.
  - **A seeded package.** A permission-set grant's New form no longer opens with a package already filled in, whoever supplied it (a prefill, a duplicated record). The save only writes a package the user picked, so a seeded one showed a choice the save did not keep. The form now shows the name as the server will read it, and a package the user picks is saved as before.
  - **Option keys.** A package's option is keyed by the name and package as a pair, so no stored value can share its key.
  - **The list and detail cell.** Where more than one package provides a name and the row carries the grant's package column, the cell shows the label of the set that row names. Where the row names none of them, it shows the bare name.
  - **Unchanged.** A name one provider serves is listed, saved and shown exactly as before. An edit form, every other object's form, and every other seeded field are unchanged. The server still judges every write. The save keeps the package under exactly the same conditions as before.
  - **The widening.** `@object-ui/fields` exports `withFormObject` and `FORM_OBJECT_KEY`. The record form uses them to stamp the object it edits on a `permission-ref` field. `@object-ui/plugin-form` exports nothing new. No translated string is added.
- b232220: fix(plugin-form): the modal and drawer record forms save the package of a permission-set holder the user picked on a New form
  
  Clause-②: no
  Metadata-protocol: none
  
  Where two packages provide one permission-set name, a permission-set grant's New form lets the user pick which package's set to grant, and saves that package beside the name. The full-page, tabbed and wizard forms already did. The modal and drawer forms showed the pick and then saved the name alone, so the server read the grant without the package the user chose. They now save it under exactly the same conditions as the other forms: on a New form only, for the grant object only, and only when the user changed it from what the form opened with. The server still judges every write.
  
  A package picked on an open New form now stays with the name it was picked for. If the app re-fills the open form with another permission set (a new prefill while the form stays open), the form used to keep the earlier package beside the new name: it showed that package as the new name's holder and saved the two together, so the grant could go to a package the user never chose for that name. Now, while the permission-set field is on screen, the package is cleared when the name changes any way other than the user's own pick, so the form shows the new name as the server will read it and saves the name alone. This applies to the full-page, tabbed, modal and drawer forms. The wizard form ignores a re-fill, as before, and closing and reopening a form already started clean. One case is not covered: if the section that holds the permission-set field is hidden while the form is re-filled and then shown again, the form keeps the earlier package beside the new name.
  
  A name one provider serves, an edit form, and every other object's form are unchanged. No export and no translated string is added.
- 767f110: fix(ui): a child amount that follows its parent's currency draws in the parent's currency
  
  Clause-②: no
  Metadata-protocol: none
  
  A `record`-mode amount on a master-detail child may name its parent's code field, `currencyField: 'invoice.currency_code'` (ADR-0144 D2 as amended). The console now draws such an amount in the parent's currency, symbol and fraction digits, on every surface that shows it: the object grid and list view (the read expands the `master_detail` even when no column shows it), the record form and detail view, a related list on the parent's page (cells and the totals line), and the line grid of the master-detail form and the record page's line-items panel (and the master-detail totals). Two lines under one parent read its currency; lines under two parents read each their own. A parent with no code yet shows no symbol, never the tenant's.
  
  A sibling-pointer amount (`currencyField: 'currency_code'`) keeps reading the row's own code, and now also does so in a grid or list that does not show the code column (the read carries the code field) and in a related list (the cell receives its row).
  
  A roll-up `summary` that declares its currency (ADR-0144 D6 as amended) draws as money in the parent record's currency, in the table cell and on the form.
  
  `@object-ui/i18n` reads the parent path in `resolveFieldCurrency` and exports `recordCurrencyPath`, `recordCurrencyReadField`, `withFollowedParent` and the `RecordCurrencyPath` type. `@object-ui/fields` exports `withFollowedParentObject`, `FOLLOWED_PARENT_OBJECT_KEY` and the `ColumnCurrencies` type, and `GridField` takes `columnCurrencies`.
  
  The Studio currency picker offers the parent code fields reached through the object's `master_detail` fields, as `relation.field`, and a stored path reads as the pick; its hint says so.
- 20c7073: fix(plugin-form): the master-detail inline grid takes its line-position field from `@objectstack/spec`
  
  `deriveDetail` now asks `deriveInlineGridSortField` from `@objectstack/spec/data` for the child field the grid stamps on drag-reorder and orders the lines by, and the renderer's own copy of the sort-position names is gone. The spec's names and rule are the ones the renderer used (the first child field, in field-map order, named `position`, `sort_order`, `sequence`, `line_no`, `line_number` or `sort`), so no grid changes behaviour: the grid columns, the row form and the line-position field now read one list, and the `field-no-consumers` lint rule credits the same field the grid reads.
  
  Clause-②: no
  Metadata-protocol: none
- Updated dependencies [96b5dab]
- Updated dependencies [7da99b7]
- Updated dependencies [85d9264]
- Updated dependencies [3214615]
- Updated dependencies [d0512c2]
- Updated dependencies [4261169]
- Updated dependencies [8b90442]
- Updated dependencies [8fefefd]
- Updated dependencies [7a5f73e]
- Updated dependencies [8fefefd]
- Updated dependencies [b5fd350]
- Updated dependencies [ac5d0ce]
- Updated dependencies [2cf269f]
- Updated dependencies [604a2b3]
- Updated dependencies [e396095]
- Updated dependencies [f810c34]
- Updated dependencies [7a5f73e]
- Updated dependencies [2e33533]
- Updated dependencies [2a32bd4]
- Updated dependencies [ba875d2]
- Updated dependencies [bb61872]
- Updated dependencies [4211f50]
- Updated dependencies [a1d243e]
- Updated dependencies [7d0b47c]
- Updated dependencies [9728ab1]
- Updated dependencies [8aa2e91]
- Updated dependencies [c17719d]
- Updated dependencies [b90a6f7]
- Updated dependencies [e8dc483]
- Updated dependencies [bcdb1db]
- Updated dependencies [9ebca94]
- Updated dependencies [1e6f542]
- Updated dependencies [140d8ce]
- Updated dependencies [699ebd8]
- Updated dependencies [b379262]
- Updated dependencies [7945a3b]
- Updated dependencies [4c2cd29]
- Updated dependencies [4be8a2e]
- Updated dependencies [471add3]
- Updated dependencies [b5eb61d]
- Updated dependencies [97e4249]
- Updated dependencies [9037b13]
- Updated dependencies [c2be734]
- Updated dependencies [e3b56b2]
- Updated dependencies [9049be2]
- Updated dependencies [a52761f]
- Updated dependencies [6db9198]
- Updated dependencies [e8afd1e]
- Updated dependencies [bd65cb6]
- Updated dependencies [217ba78]
- Updated dependencies [cde492d]
- Updated dependencies [eee4149]
- Updated dependencies [f3a52d3]
- Updated dependencies [d59a1eb]
- Updated dependencies [af3451b]
- Updated dependencies [3a27208]
- Updated dependencies [f0ad1f7]
- Updated dependencies [03be565]
- Updated dependencies [7e9fa4b]
- Updated dependencies [bc8945f]
- Updated dependencies [42afac7]
- Updated dependencies [0c666c3]
- Updated dependencies [38717d3]
- Updated dependencies [a9fb14b]
- Updated dependencies [6f095b9]
- Updated dependencies [ac890f5]
- Updated dependencies [5f80129]
- Updated dependencies [0c7e95a]
- Updated dependencies [aa57c76]
- Updated dependencies [fc869c2]
- Updated dependencies [fef212b]
- Updated dependencies [c8e6d38]
- Updated dependencies [d99cd3b]
- Updated dependencies [dc51811]
- Updated dependencies [b77c160]
- Updated dependencies [09720e2]
- Updated dependencies [b6caa14]
- Updated dependencies [a77c2e9]
- Updated dependencies [25fea77]
- Updated dependencies [ea5807e]
- Updated dependencies [d3f23d2]
- Updated dependencies [ff12aed]
- Updated dependencies [6c48d48]
- Updated dependencies [3da9a4c]
- Updated dependencies [4be9734]
- Updated dependencies [bff5ba2]
- Updated dependencies [bb86ff9]
- Updated dependencies [31260ca]
- Updated dependencies [ef2ad31]
- Updated dependencies [2046d21]
- Updated dependencies [18870c9]
- Updated dependencies [243eba1]
- Updated dependencies [fa9c0aa]
- Updated dependencies [5174603]
- Updated dependencies [f6faf75]
- Updated dependencies [fd749a4]
- Updated dependencies [d9d42d4]
- Updated dependencies [6a70821]
- Updated dependencies [9d939c5]
- Updated dependencies [d4a8439]
- Updated dependencies [69c7cd6]
- Updated dependencies [25e1c1a]
- Updated dependencies [6a8f415]
- Updated dependencies [56cac5e]
- Updated dependencies [47226e6]
- Updated dependencies [c7d1367]
- Updated dependencies [f5aaa0b]
- Updated dependencies [0005fec]
- Updated dependencies [2d6402c]
- Updated dependencies [77c203a]
- Updated dependencies [8293c74]
- Updated dependencies [648089d]
- Updated dependencies [10ecafd]
- Updated dependencies [b6f4c0e]
- Updated dependencies [b4f4781]
- Updated dependencies [042efb7]
- Updated dependencies [48231b0]
- Updated dependencies [0d54279]
- Updated dependencies [8e5fabe]
- Updated dependencies [ac56acf]
- Updated dependencies [a91409c]
- Updated dependencies [ab12a3b]
- Updated dependencies [2b35374]
- Updated dependencies [29702d5]
- Updated dependencies [a839020]
- Updated dependencies [a7b8876]
- Updated dependencies [7b10a30]
- Updated dependencies [8b0fbb8]
- Updated dependencies [4dde0ae]
- Updated dependencies [590724f]
- Updated dependencies [38d416f]
- Updated dependencies [d2e2f6f]
- Updated dependencies [b55d6ab]
- Updated dependencies [aad1603]
- Updated dependencies [ad2393f]
- Updated dependencies [5bca14f]
- Updated dependencies [a058413]
- Updated dependencies [7145bf3]
- Updated dependencies [55d9dd4]
- Updated dependencies [af8aab1]
- Updated dependencies [062236c]
- Updated dependencies [a59d00a]
- Updated dependencies [4bf9a2d]
- Updated dependencies [d996c38]
- Updated dependencies [0c9aa82]
- Updated dependencies [49c8568]
- Updated dependencies [47c457b]
- Updated dependencies [4564d6f]
- Updated dependencies [f2ea193]
- Updated dependencies [5268f50]
- Updated dependencies [5268f50]
- Updated dependencies [5268f50]
- Updated dependencies [7b2e557]
- Updated dependencies [115a43a]
- Updated dependencies [a30c4f4]
- Updated dependencies [0cba0ce]
- Updated dependencies [c893b3d]
- Updated dependencies [677d542]
- Updated dependencies [9bdeed2]
- Updated dependencies [c1da957]
- Updated dependencies [3479c33]
- Updated dependencies [000a4c0]
- Updated dependencies [f4d9c09]
- Updated dependencies [c77dd17]
- Updated dependencies [ebe0a98]
- Updated dependencies [9038187]
- Updated dependencies [f108e6d]
- Updated dependencies [40eaae7]
- Updated dependencies [45916c9]
- Updated dependencies [b2ce250]
- Updated dependencies [5cb7d7e]
- Updated dependencies [b631573]
- Updated dependencies [78d4fe9]
- Updated dependencies [78eb352]
- Updated dependencies [a0b40f2]
- Updated dependencies [6ddf827]
- Updated dependencies [d9d3eb7]
- Updated dependencies [2ce2646]
- Updated dependencies [bd1b768]
- Updated dependencies [468e0c1]
- Updated dependencies [6106b73]
- Updated dependencies [0f920b9]
- Updated dependencies [0f920b9]
- Updated dependencies [33bc8ae]
- Updated dependencies [ed4b832]
- Updated dependencies [b70d9aa]
- Updated dependencies [1c66988]
- Updated dependencies [584f7b8]
- Updated dependencies [065bba7]
- Updated dependencies [d8d0791]
- Updated dependencies [66b17a3]
- Updated dependencies [f5e23e2]
- Updated dependencies [a1afbb9]
- Updated dependencies [150f740]
- Updated dependencies [42eb126]
- Updated dependencies [3f61e4f]
- Updated dependencies [8cf1fd0]
- Updated dependencies [51992df]
- Updated dependencies [a5cb4f1]
- Updated dependencies [3c1eb63]
- Updated dependencies [d57be87]
- Updated dependencies [2b752f1]
- Updated dependencies [c0068ed]
- Updated dependencies [7fe019f]
- Updated dependencies [1f37085]
- Updated dependencies [534a287]
- Updated dependencies [71d094c]
- Updated dependencies [8b16445]
- Updated dependencies [9a63ecb]
- Updated dependencies [8c75f83]
- Updated dependencies [3aa0b42]
- Updated dependencies [82e6da1]
- Updated dependencies [acfc86c]
- Updated dependencies [eff90af]
- Updated dependencies [18ed2db]
- Updated dependencies [39aa3f6]
- Updated dependencies [ce965cf]
- Updated dependencies [f88ca70]
- Updated dependencies [f67f3b3]
- Updated dependencies [76e4c2c]
- Updated dependencies [1ff1d45]
- Updated dependencies [47bc621]
- Updated dependencies [efbe1a0]
- Updated dependencies [2c6b936]
- Updated dependencies [46ec2ec]
- Updated dependencies [2d1a76b]
- Updated dependencies [3b7219e]
- Updated dependencies [e728d7a]
- Updated dependencies [3fed8ce]
- Updated dependencies [907fdca]
- Updated dependencies [f25414e]
- Updated dependencies [75d7fb1]
- Updated dependencies [41106b5]
- Updated dependencies [8aaa69f]
- Updated dependencies [ef4af73]
- Updated dependencies [7e697ff]
- Updated dependencies [d9a232f]
- Updated dependencies [2b3e3eb]
- Updated dependencies [0cd594b]
- Updated dependencies [8beac67]
- Updated dependencies [f56354c]
- Updated dependencies [5f84ef0]
- Updated dependencies [fdfcc7a]
- Updated dependencies [e627eaa]
- Updated dependencies [6be71ab]
- Updated dependencies [c8223fb]
- Updated dependencies [3224545]
- Updated dependencies [26d30d7]
- Updated dependencies [3684d18]
- Updated dependencies [3684d18]
- Updated dependencies [ac8fede]
- Updated dependencies [60996d4]
- Updated dependencies [2715a09]
- Updated dependencies [6180c87]
- Updated dependencies [bc41e01]
- Updated dependencies [52ffd5a]
- Updated dependencies [f6b8985]
- Updated dependencies [93ff5dd]
- Updated dependencies [c7dd505]
- Updated dependencies [016ec88]
- Updated dependencies [94019a6]
- Updated dependencies [60f8149]
- Updated dependencies [01559b8]
- Updated dependencies [8075338]
- Updated dependencies [93f0d43]
- Updated dependencies [c7dc143]
- Updated dependencies [7d4fcb6]
- Updated dependencies [4c928f5]
- Updated dependencies [171cf6d]
- Updated dependencies [f75466c]
- Updated dependencies [a127a45]
- Updated dependencies [49bc3be]
- Updated dependencies [ff04ad8]
- Updated dependencies [36b216b]
- Updated dependencies [84aabea]
- Updated dependencies [b96d492]
- Updated dependencies [ed95466]
- Updated dependencies [91d88ec]
- Updated dependencies [f714b0a]
- Updated dependencies [ba8e993]
- Updated dependencies [0a81d2a]
- Updated dependencies [1368536]
- Updated dependencies [cc8c4b0]
- Updated dependencies [88282a7]
- Updated dependencies [d074c28]
- Updated dependencies [de6d893]
- Updated dependencies [33c3b5e]
- Updated dependencies [326453e]
- Updated dependencies [f1d1f6c]
- Updated dependencies [a03cf66]
- Updated dependencies [90106d6]
- Updated dependencies [26f4e6d]
- Updated dependencies [6ff08b0]
- Updated dependencies [f09517e]
- Updated dependencies [2ae811e]
- Updated dependencies [1216abf]
- Updated dependencies [4820ea2]
- Updated dependencies [e336a33]
- Updated dependencies [4d9ac62]
- Updated dependencies [e47da23]
- Updated dependencies [c04aa29]
- Updated dependencies [f0f729e]
- Updated dependencies [1af8253]
- Updated dependencies [c4b6160]
- Updated dependencies [be0c0a2]
- Updated dependencies [c54d60c]
- Updated dependencies [8a3eeef]
- Updated dependencies [101adaf]
- Updated dependencies [6219588]
- Updated dependencies [6cec006]
- Updated dependencies [245afc1]
- Updated dependencies [ee230a2]
- Updated dependencies [a888c5c]
- Updated dependencies [967822a]
- Updated dependencies [9ae8291]
- Updated dependencies [fa1134c]
- Updated dependencies [4f1de9f]
- Updated dependencies [8c77203]
- Updated dependencies [386891e]
- Updated dependencies [d094752]
- Updated dependencies [6aa95dc]
- Updated dependencies [6cde924]
- Updated dependencies [9891065]
- Updated dependencies [870ce55]
- Updated dependencies [5b1fe45]
- Updated dependencies [c54a23d]
- Updated dependencies [9af0766]
- Updated dependencies [fd63747]
- Updated dependencies [1a6c330]
- Updated dependencies [1ff2c7f]
- Updated dependencies [8ce5827]
- Updated dependencies [5c0f113]
- Updated dependencies [0b23b2a]
- Updated dependencies [b232220]
- Updated dependencies [fc45328]
- Updated dependencies [04c35f0]
- Updated dependencies [a596c03]
- Updated dependencies [ccaee99]
- Updated dependencies [8004529]
- Updated dependencies [152b53c]
- Updated dependencies [3a83b53]
- Updated dependencies [e003ebb]
- Updated dependencies [6739719]
- Updated dependencies [9dbcc1f]
- Updated dependencies [19f9053]
- Updated dependencies [133f75a]
- Updated dependencies [f84205b]
- Updated dependencies [d0fbe11]
- Updated dependencies [eca7cd2]
- Updated dependencies [eca7cd2]
- Updated dependencies [cf4b9bf]
- Updated dependencies [cf4b9bf]
- Updated dependencies [614e831]
- Updated dependencies [767f110]
- Updated dependencies [767f110]
- Updated dependencies [341448e]
- Updated dependencies [14754c7]
- Updated dependencies [766a5df]
- Updated dependencies [6303e74]
- Updated dependencies [e1dac19]
- Updated dependencies [136eba4]
- Updated dependencies [44a030b]
- Updated dependencies [21510bb]
- Updated dependencies [0fd363d]
- Updated dependencies [f127b04]
- Updated dependencies [d6b88f1]
- Updated dependencies [4123865]
- Updated dependencies [6ffe37e]
- Updated dependencies [63a470a]
- Updated dependencies [b463ec6]
  - @object-ui/components@18.4.0
  - @object-ui/core@18.4.0
  - @object-ui/fields@18.4.0
  - @object-ui/react@18.4.0
  - @object-ui/types@18.4.0
  - @object-ui/i18n@18.4.0
  - @objectstack/spec@18.4.0
  - @object-ui/permissions@18.4.0

## 18.3.0

### Minor Changes

- 2d05cd4: fix(ui): a form view's `layout: 'horizontal'` draws each label beside its field, a tabbed form keeps it, and the form page draws `type: 'tabbed'` as tabs (#26843)
  
  Clause-②: no
  Metadata-protocol: semantic
  
  A form view's `layout: 'horizontal'` reached every console form but drew nothing different, and the form page ignored `type: 'tabbed'`:
  
  - **`layout: 'horizontal'`** now places each field's label in a fixed column beside its control from the `sm` breakpoint up; below `sm` (a phone) the field stays stacked, label above control, as `vertical` draws it. The description and validation message stay under the control. `vertical`, and a form view with no `layout`, draw exactly as before. Before, the form renderer read the key only to align its action row.
  - **A tabbed form** (`type: 'tabbed'`) now keeps an authored `layout: 'horizontal'` on every tab. It used to draw its fields `vertical` whatever the form view said.
  - **The form page** (`/forms/:name`, and the public `/f/:slug`) now draws a `type: 'tabbed'` form view as one tab per section: `defaultTab` opens first, `tabPosition` places the strip, and a section hidden by its `visibleWhen` draws no tab. A submit carries every section's fields, the closed tabs' included, and a submit refused for a missing field opens the tab that holds it. A tabbed form view with a single section draws it stacked, as before. The page also draws `layout: 'horizontal'` rows. Before, it drew every section stacked and every label above its field.
- 6af79c1: fix(console): every console form entry point renders the form view's `buttons`, `layout` and `defaults`, and a tabbed form with subforms opens on its `defaultTab` (#26843)
  
  Clause-②: no
  Metadata-protocol: semantic
  
  A form view's `buttons`, `layout` and `defaults` saved and published, but the console set its own values over them, depending on which entry point opened the form:
  
  - **The full-page record form** (`/new`, `/record/:id/edit`) and **the New / Edit dialog** set `showSubmit: true`, their own submit and cancel labels and `layout: 'vertical'`, so an authored `buttons.submit.label`, `buttons.*.show: false` or `layout: 'horizontal'` did nothing. Both now read them from the form view the flow selects. An authored label may be a per-locale map. The New dialog also ignored `defaults`; a create there now opens with them.
  - **`defaults` and the host's own opening values merge per field.** A URL prefill, a parent pre-link or a seeded calendar day still wins for the fields it names, and the form view's `defaults` fill the rest. Before, a create carrying any prefill dropped `defaults` entirely. An edit never reads `defaults`.
  - **The form page** (`/forms/:name`, and the public `/f/:slug`) never read `buttons` or `defaults`. An authored submit or cancel label now shows, `show: false` removes the button (the public form still draws no Cancel), and a create opens with `defaults`, over the object's own field defaults and under a `?prefill_` param.
  - **A tabbed form with subforms** opened on its first tab with the strip on top. `ObjectForm` now hands `defaultTab` / `tabPosition` (and `layout`) through `MasterDetailForm` to the header form. The modal's tabbed layout reads both keys, and its subforms arm now renders the header tabbed instead of stacked.
  - **A hidden Cancel on a master-detail form** (`showCancel: false`, or `buttons.cancel.show: false`) is no longer drawn: the action bar draws Cancel only when it is handed `onCancel`, and both form arms now hand none.
  
  `buttons.reset` and the drawer keys (`drawerSide` / `drawerWidth`) are not covered: no console entry point draws a reset button or opens a form view as a drawer.
- 2655ebd: feat(spec)!: a form view's `buttons` block holds `submit` and `cancel` only; `buttons.reset` is retired, because no form ever drew a reset button
  
  Clause-②: no (narrowing)
  
  Metadata-protocol: narrowed (`FormViewSchema.buttons.reset` is a tombstone)
  
  <!-- adr-0087: registered form-view-buttons-reset-removed, ui-form-view-buttons-reset-retired -->
  
  **BREAKING** accept-set narrowing on the form view surface (`@objectstack/spec`), ADR-0049 enforce-or-remove.
  
  The console draws a form's Submit and Cancel buttons on every entry point (the form page, the New and Edit dialogs, the record form page, master-detail forms). None of them drew a reset button, and `buttons.reset.label` was never read. The one renderer fold that read `buttons.reset.show` passed it to ObjectForm's clear-after-save flag, so `show: true` emptied the form after a successful save instead of adding a button.
  
  - **FROM → TO.** `buttons: { submit, cancel, reset }` → `buttons: { submit, cancel }`. No button replaces it: Cancel leaves the form without saving. `reset.show: true` used to clear the form after each save on ObjectView and the record form page; a converted form no longer clears after a save. A form that should clear after a save declares `submitBehavior: { kind: 'continue' }`, which ObjectForm and the console form page honour.
  - **The one-line fix.** Delete `buttons.reset`. `os migrate meta --from 17` lists the edit for existing sources, and `--write` applies it. A stored `sys_metadata` row is converted when it is read (the `form-view-buttons-reset-removed` conversion), so a form view saved with the key keeps loading.
  - **What the parse says.** "`view.form.buttons.reset` was removed in @objectstack/spec 18.3.0 (ADR-0049) — no form ever drew a reset button, and its label was never read. …", at every form view door (a view's `form` and `formViews.*`, a form view item record, a flattened form overlay) and at `defineStack` as `STACK_SCHEMA_INVALID` / 422. TypeScript rejects the key at the authoring site.
  - **Unchanged.** `buttons.submit` and `buttons.cancel` parse and render as before.
  
  The renderer (`@object-ui/plugin-form`, `@object-ui/types`): `ObjectForm` no longer folds `buttons.reset.show` onto `showReset`, and the `ObjectFormSchema.buttons` mirror (type and zod) drops `reset`. The flat `showReset` prop itself is unchanged.
- a33fce2: feat(spec,plugin-form)!: `ObjectForm` lays a form out and no longer picks its container; the `object-form` block drops `formType: 'split'` and `SplitForm` retires, while the block keeps opening `drawer` and `modal` forms itself
  
  Clause-②: no (narrowing)
  
  Metadata-protocol: narrowed (the `object-form` block's `formType` refuses `split`; its `splitDirection`, `splitSize`, `splitResizable` and `sections[].pane`, the `object-master-detail-form` block's `sections[].pane`, and `FormViewSchema.splitDirection`, are tombstones)
  
  <!-- adr-0087: not-required (already-registered form-view-presentation-types-removed, ui-form-view-type-layout-only) 18.3.0 is unreleased, so this change widens those two entries in place: the conversion now strips splitDirection and reaches object-form page blocks, four new RETIRED_KEYS_BY_MAJOR rows record the tombstoned keys, and the D3 entry names the block -->
  
  **BREAKING** accept-set narrowing on the `object-form` page block and the form view (`@objectstack/spec`), and a removed export (`@object-ui/plugin-form`). ADR-0050, the renderer half of #27155.
  
  The model: a form's `formType` says how it lays out its sections. Where it opens is the caller's. On the `object-form` block the caller is the block itself, so `drawer` and `modal` stay there as the two containers the block opens; `split` drew two panes and had no other reader, so it leaves with its renderer.
  
  - **FROM → TO (block).** `formType: 'split'` → `formType: 'tabbed'` (one tab per section) or delete the value for `simple`; delete each section's `pane` and the block's `splitDirection` / `splitSize` / `splitResizable`. To edit child records beside the parent, use an `object-master-detail-form` block. `formType: 'drawer'` and `formType: 'modal'` are unchanged. The `object-master-detail-form` block's parent `sections` share the shape, so delete each section's `pane` there too.
  - **FROM → TO (form view).** `splitDirection` on a form view → delete it. It joins `splitSize` and `splitResizable`, which left in the same release.
  - **The one-line fix.** Delete the retired value and keys. `os migrate meta --from 17` lists the edits for existing sources, and `--write` applies them. A stored page or view row is converted when it is read (the `form-view-presentation-types-removed` conversion now reaches `object-form` page blocks, the section `pane` of `object-master-detail-form` blocks, and `splitDirection` too), so a block saved with `split` keeps loading as a `simple` form.
  - **What the parse says.** `formType: 'split'` is refused by name with its prescription ("'split' was removed from the `object-form` `formType` enum in @objectstack/spec 18.3.0 (ADR-0050) — …"); each tombstoned key is refused on every `formType`. TypeScript rejects each at the authoring site.
  - **`@object-ui/plugin-form`.** `ObjectForm` renders the `simple`, `tabbed` and `wizard` layouts only; a `formType` of `drawer` or `modal` on a node handed straight to `<ObjectForm>` now renders the inline form, and the host opens its own drawer or dialog around it (the console's New and Edit dialogs already mount `ModalForm` themselves). The registered `object-form` block routes `drawer` and `modal` through the new internal `ObjectFormContainer`, which hands the node to `DrawerForm` or `ModalForm` as before. `SplitForm`, `SplitFormProps` and `SplitFormSchema` are no longer exported, and the block no longer publishes the `splitDirection`, `splitSize` and `splitResizable` inputs. FROM `import { SplitForm } from '@object-ui/plugin-form'` → TO a `TabbedForm`, or the `form` renderer's `fieldPanes` for a host that composes panes itself.
  - **`@object-ui/types`.** `ObjectFormSchema.formType` is `'simple' | 'tabbed' | 'wizard' | 'drawer' | 'modal'`, and its `splitDirection` / `splitSize` / `splitResizable` are the spec's tombstones by reference; the section `pane` member is gone.
  - **Console.** Studio's page-block inspector no longer offers `Split` for an `object-form` (its `engine.inspector.pageBlock.option.formType.split` string is removed from `@object-ui/i18n`), the record page passes no split keys, and a view whose `type` is not one of the three form layouts is no longer taken for a form (`@object-ui/console`).
  - **Supersedes one line of the form view `type` entry (#27155).** That entry says `splitDirection` stays declared; in this release it leaves too.
  - **Unchanged.** `drawerSide`, `drawerWidth`, `modalSize` and `modalCloseButton` keep their readers: the block's drawer and modal containers. The enforce-or-remove question for `drawerSide` / `drawerWidth` on form views stays on #27153.

### Patch Changes

- a260556: fix(types,core,components,plugin-form)!: `FormField` drops its open index signature, and a form-view field's `immutable` locks the control once the record exists
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (runtime-interface-only ui/packages/types/src/form.ts#FormField, ui/packages/core/src/validation/server-owned-value.ts#FieldWithDeclaredDefault) Two published TypeScript interfaces each lose their open index signature and nothing else: no member is removed or renamed, no metadata key, accepted value, export or error code moves, the zod mirror `FormFieldSchema` and the strict authoring face are unchanged, and `objectstack migrate meta` has nothing to rewrite. The affected party is a TypeScript consumer, reached by its own compiler (excess-property error naming the undeclared key). -->
  
  **BREAKING** type-surface narrowing, compile-time only.
  
  - **`@object-ui/types`.** `FormField` no longer ends in `[key: string]: any`. A key no member declares — a misspelling included — is now a compile error on a fresh `FormField` literal, as it already was on every node type since `BaseSchema` closed. The declared members are unchanged, and so are the zod mirror `FormFieldSchema` and the strict face `StrictAnyComponentSchema`, which already refused undeclared keys.
  - **`@object-ui/core`.** `FieldWithDeclaredDefault`, the parameter type of `isServerOwnedValue`, drops its `[key: string]: unknown` signature, so a `FormField` value is assignable to it. It still reads only `field.defaultValue`.
  - **`@object-ui/components`.** The form renderer types the field's raw metadata carrier as `Record<string, unknown> | FormField` (the stashed object field, else the field config itself), instead of reading the config through the signature.
  - **`@object-ui/plugin-form`.** The host-written `group` key (copied from the object field for the field-group fallback) and the section-divider disclosure keys (`collapsible`, `collapsed`, `onToggle`) are typed on package-local hand-off types instead of riding the signature.
  
  **Fix (`@object-ui/plugin-form`).** A form-view field declaring `immutable: true` (spec `FormField.immutable`, "editable on create, locked once the record exists") is now drawn disabled when the form edits an existing record, and stays editable on a create form. It used to be copied onto the runtime field as `immutable`, which no renderer reads, so an edit form left the control editable.
  
  What to do: nothing if your `FormField` literals use only declared keys. Otherwise the compiler names each undeclared key on the literal that carries it (an excess-property error): correct a misspelling to the declared member, or, for a key only your host writes and reads, type it on a local intersection such as `FormField & { group?: string }` where its producer and reader live.
- 4daad78: docs: the README's Contributing Guide and Roadmap links point at the ObjectStack repository (objectstack#26080)
  
  Every package README linked its "Contributing Guide" and "Roadmap" to `CONTRIBUTING.md` and `ROADMAP.md` in the archived `objectstack-ai/objectui` repository. Those documents now live at the root of `objectstack-ai/objectstack`, which is where the links point; the `@object-ui/console` README's roadmap links move there too. No code, export or behaviour changes.
  
  Clause-②: no
  Metadata-protocol: none
- 6866e2e: fix(plugin-form): the record form's edit dialog disables only the fields the server locks on that record
  
  Clause-②: no
  Metadata-protocol: none
  
  An edit form for a stored record (`ModalForm`, the console's edit dialog; `ObjectForm` and every layout beneath it; `DrawerForm`) now asks the data source for that record's field projection and answers its field locks from it, through `RecordFieldAccessScope`. A field locked only from `approved` onward is live on a draft and locked on an approved row, in what the form draws and in what its save sends. The form asks again after a write to the record or a re-read of it, so a save that approves the row locks the field again. Create forms, `view` forms and data sources without `getRecordFieldAccess` behave as before. Row-level write scope is not part of the answer: on a row the caller may read but not write, the fields stay open and the server refuses the save, as before.
- b5e4ce6: fix(plugin-form): the record edit dialog draws a record the caller may read but not write as read-only, says why, and offers no Save
  
  Clause-②: no
  Metadata-protocol: none
  
  On a record shared to the caller for reading only (sharing, ownership or row-level security), or held by a pending approval that locks it, the console's edit dialog used to open with every field live; the user filled it in and the server refused the save as a whole. The dialog now asks the server about the row itself:
  
  - **The row's verdict.** `RecordFieldAccess` (`@object-ui/types`) carries the record projection's `writable`, which `DataSource.getRecordFieldAccess` already passes through. Below `RecordFieldAccessScope` (`@object-ui/permissions`), `writable: false` refuses `write` on every field of the record and `check(object, 'update')` with the reason `record-not-writable`; `read`, `create`, other objects and other records keep the enclosing answer, and an object grant the provider already refuses keeps its own reason. `writable: true` and an absent `writable` (an older server) change nothing.
  - **The approval lock.** The projection leaves out the approvals record lock, which the server judges on the values a save sends. `RecordFieldAccessScope` takes `lockedBy: 'approval'` for a lock the host reads, answered the same way with the reason `record-locked-by-approval`, and `ModalForm` takes the same `lockedBy` prop. The console's edit dialog passes it from the approvals read and rule the record page uses.
  - **What the form draws.** Every field gate (`gateFormFields`, the outbound write gate, the record page's inline edit) reads the scoped answer with no call-site change. `closedFormAffordance` reports `record` or `approval` for such a row, the form's notice says "You don't have permission to edit this record. The fields are read-only." (new key `form.noPermissionToEditRecord` in every pack) or the record page's approval-lock sentence, and `ModalForm` and `DrawerForm` offer no Save on it.
- 7587fd4: docs(ui): package homepages and README links point at objectstack.ai/docs; objectui.org is retired
  
  Clause-②: no
  Metadata-protocol: none
  
  The ObjectUI documentation site at objectui.org is retired. Its pages now live in the ObjectStack docs, mostly under [User Interface](https://objectstack.ai/docs/frontend). Every `@object-ui/*` package's `homepage` and README links now go to the matching page there, and the old objectui.org addresses answer with a permanent redirect to the same page. The `description` fields spell the product name "ObjectUI". The `@objectstack/skills` bundle's ObjectUI skill links to the same pages. Nothing else changes in what these packages ship.
- 1ed3360: feat(ui): a `record`-mode currency amount shows each record's own currency; the code field is an ISO 4217 select pre-filled with the organization currency; Studio edits the mode and the pointer (ADR-0144 D2, D6, D8 rule 4)
  
  Clause-②: no
  Metadata-protocol: none
  
  An amount declaring `currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' }` now renders in the currency its record's `currency_code` holds, on every face that holds the record:
  
  - **Cells and widgets.** `resolveFieldCurrency(field, tenantDefault, record)` takes the record in scope as an optional third argument. Under `record` mode it reads only that record's code field; no record, or a blank code, resolves to no currency, so the amount shows as a plain number and never in the tenant default. `dynamic` and `fixed` fields resolve exactly as before. The list cell, the form and inline amount box (symbol, decimals and spinner step follow the selected code), formula cells returning `currency`, the record page's summary chips, the dashboard table and record drawer, and Gantt tooltips all pass the record. `recordCurrencyField(field)` names the pointer.
  - **The code field.** A `text` field declaring `valueDomain: 'iso_4217_currency'` renders a searchable select instead of a free-text box, grouped "Available" (the organization currency, then rated currencies, then the codes the object's records already hold) and "All currencies (ISO 4217)". It offers only codes the value domain accepts. The form reads the used codes once per object, with one grouped query, and hands them to the field on its own metadata (`usedCurrencyCodes`); a data source without grouped queries offers home + the record's own code. The rated group is empty until the exchange-rate table ships. The picker itself is `CurrencyCodePicker` in `@object-ui/components`.
  - **Filters.** In the list's filter builder, a condition on a `record`-mode amount gains a required currency picker, defaulting to the organization currency, and the filter reads `amount op X AND code = C`: the code condition is a second row of the same group, so stored filters keep their shape. A group holding such a pair stays on AND (under OR the pair would split), and a stored OR group says so. Presence checks (`is null`, `is empty`, …) need no currency.
  - **Create forms.** A code field that a `record`-mode amount points at opens pre-filled with `localization.currency`, as a value the user submits; a declared `defaultValue` and the caller's record win, and nothing is seeded while the setting is unset.
  - **Totals.** The grid footer draws no sum, average, minimum or maximum for a `record`-mode amount (its rows are in different currencies); counts stand. A group header keeps those aggregates only when the grid is grouped by the amount's code field. Consolidated totals belong to the home field, a `dynamic` amount that totals as before.
  - **Dataset answers.** A grouped analytics answer over a `record`-mode amount marks its measure column with `currencyField`, the result column holding each row's code. The dashboard `table` widget, the report table (and its export) and the Studio dataset preview format each row in that row's currency; a row without a code, and the totals row, show a plain number. `measureCellCurrency(field, row)` in `@object-ui/core` is the one read. Columns without `currencyField` format exactly as before.
  - **Studio.** A currency field (or a formula returning `currency`) gains a currency section: the mode (dynamic, fixed, record), the fixed code, and under `record` a `currencyField` picker listing the object's ISO 4217 code fields, with "Create currency field", which adds `currency_code` (`text`, `valueDomain: 'iso_4217_currency'`, required) and points the amount at it.
  
  ⛔ Not released alone: this ships in the same release as `currencyMode: 'record'` itself and its aggregate refusals.
- 0d45c0e: fix(ui): a wizard form keeps `layout: 'horizontal'`, and the form page draws `type: 'wizard'` as steps (#27224)
  
  Clause-②: no
  Metadata-protocol: none
  
  A wizard form view (`type: 'wizard'`) dropped two things it declares:
  
  - **A wizard form** now keeps an authored `layout: 'horizontal'` on every step, drawing each label beside its field from the `sm` breakpoint up, as simple and tabbed forms already do. It used to draw its fields `vertical` whatever the form view said. `vertical`, and a form view with no `layout`, draw exactly as before.
  - **The form page** (`/forms/:name`, and the public `/f/:slug`) now draws a `type: 'wizard'` form view as one step per section, the way the app's wizard form does: a step indicator (hidden by `showStepIndicator: false`), **Next** checks the current step's required fields before the next step opens, **Back** is always free, a later step opens from the indicator once completed or under `allowSkip`, and the last step's **Submit** carries every step's fields. A submit refused for a missing field opens the step that holds it and marks it in the indicator. A wizard form view with a single section draws it stacked, as before. Before, the page drew every section stacked on one page with no steps.
- 9c51314: fix(plugin-form): an ObjectForm block's `showReset` draws the Reset button it declares, instead of clearing the form after every save
  
  Clause-②: yes (widening)
  
  Metadata-protocol: none (the `object-form` block's `showReset` key and its spec text, "Show the reset button", are unchanged; the renderer now does what that text says. The two new keys are on `@object-ui/types`' `FormSchema`, the renderer-internal `form` node that `@objectstack/spec` does not declare)
  
  `showReset` on the `object-form` block is declared "Show the reset button", but the renderer passed it to the form's clear-after-save flag. So `showReset: true` drew no button and emptied the form after each successful save, and `showReset: false` did nothing.
  
  - **FROM → TO.** `showReset: true` now draws a Reset button beside Cancel and Save. Pressing it puts the form back to the values it opened with (the record being edited, or the create defaults) and saves nothing. A save no longer clears the form because of `showReset`. A form that should clear after a save declares `submitBehavior: { kind: 'continue' }`, or `resetOnSuccess: true` on a create form.
  - **Where the button is drawn.** The simple form (flat or sectioned), the tabbed form, and the drawer and modal footers. The wizard and the master-detail form have their own action bars and draw no Reset button yet.
  - **`@object-ui/types`.** `FormSchema` (the `form` node) gains two optional keys: `showReset`, which draws the button in the form's action bar, and `resetLabel`, its label (default: the session language's "Reset"). The `form` node also restores its opening values on a `reset` event, so a footer outside the form can reach it with a `type="reset"` button that names the form's `id`.
- 03069ca: Clause-②: yes (widening: @object-ui/i18n gains the public export recordSaveMessage; no accept set moves)
  Metadata-protocol: none
  
  A record saved from an `object-form` block's drawer or modal (`formType: 'drawer' | 'modal'`, including `<ObjectForm formType="drawer">` on a React page) now gets the record-named success toast the console's record dialogs give, such as `Task "Fix login" updated` or `Task "Write release notes" created`. A record with nothing nameable keeps the object-label toast, and a declared `successMessage` is used as written. The toast comes before the author's `onSuccess`, so a page whose `onSuccess` only closes the overlay and reloads its list needs no change. A host that mounts `DrawerForm` / `ModalForm` itself, and a form with a `submitHandler`, keeps owning its feedback and is not toasted twice. `@object-ui/i18n` adds `recordSaveMessage(t, { label, objectDef, saved, mode })`, the one builder of that message, which the console's record dialog and record page now share.
- f40b777: Clause-②: yes (widening: `@object-ui/app-shell` exports `InvitationLinkHint` and `@object-ui/plugin-form` exports `useInitialFieldFocus`; no accept set moves)
  Metadata-protocol: none (platform object metadata only, no authorable key: `sys_invitation.status` options gain display labels, with `rejected` read as "Declined"; the role param of the four `invite_user` actions, `sys_member.add_member` and `sys_member.update_member_role` gains one shared `helpText`; `sys_invitation.resend_invitation` gains a `description` and carries its email and role over from the row; `sys_member.update_member_role` gains a `description` naming the member; the `expired` invitations list projects `role`)
  
  The Invitations screens read more clearly and behave more predictably. Invitation statuses show as labels (Pending, Accepted, Declined, Expired, Canceled) instead of raw values. Every role picker that grants an organization role explains each role on its own line, and Change Role names the member it changes. Resend is a confirmation that names the invitee and keeps the invitation's email and role, instead of an editable form. The workspace's cancel dialog dismisses with "Keep invitation".
  
  The console's action dialogs check an email or URL param before anything runs and mark a malformed value on its field. They open on their first editable field instead of Cancel, and closing one returns focus to the control that opened it: an action button that was disabled while its action ran, a row menu's trigger, or the first opener when a param dialog hands over to a result dialog. This applies to every action that uses the param, confirm and result dialogs.
  
  The sign-in page tells a visitor to open their invitation link where sign-up is by invitation only. After accepting an invitation, the page says the user joined the organization and as which role, and Continue enters it.
- 72b08ee: docs(skills): hand-written inventory counts are deleted; the names and the source of truth stay
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** `objectstack-data` counted its field types ("49") in SKILL.md and in `rules/field-types.md`, and its lifecycle events ("8") in SKILL.md and `references/data-hooks.md`; `objectstack-automation` counted its built-in node types ("20"); `objectui/README.md` counted its plugins ("18"); `objectui/guides/schema-expressions.md` counted the formula registry ("30 functions"); `objectstack-query` counted the aggregate functions ("six"). No gate reads any of those numbers against the tree, so each one goes wrong the moment the inventory moves, and a wrong count misleads the reader more than no count.
  - **Now.** The numbers are gone; every enumeration that taught something (the node-type tables, the plugin names, the function table, the aggregate names) stays, and each page still points at the file or schema that is the source of truth. Deletion only: every touched file shrinks under its unchanged token ceiling.
  - The same deletion in shipped READMEs and one shipped source comment: `@objectstack/spec` (a `//` comment in `src/kernel/metadata-plugin.zod.ts`, which ships), `@objectstack/metadata` (README), and the `@object-ui/*` READMEs of i18n, plugin-grid, components, fields, types, plugin-form and console. No schema, key or behaviour changes.
- 5e2f386: fix(plugin-form): a sectioned `object-form` clears after a save when it declares `submitBehavior: { kind: 'continue' }` or `resetOnSuccess`, as the flat form does
  
  Clause-②: no
  Metadata-protocol: none
  
  A "save and add another" form declares `submitBehavior: { kind: 'continue' }`, or `resetOnSuccess: true` on a create form. When the form's fields were grouped into sections (explicit `sections`, or sections derived from the object's field groups), the form kept the saved record's values after the save, so the next entry started from them and could be saved as a near-duplicate. The flat form already cleared. Both now read one shared rule: `continue` clears, `resetOnSuccess` clears a create form when no `submitBehavior` is declared, and a form that declares neither keeps its values.
- 5e1342a: fix(plugin-form): a create form offers a `state_machine`-governed select only the machine's `initialStates`, so no option on it ends in `invalid_initial_state`
  
  Clause-②: no
  Metadata-protocol: none
  
  An object's `state_machine` validation can declare `initialStates`, the values a new record may be created in; the server refuses an insert with any other value (`invalid_initial_state`). Create forms used to offer every option of that select anyway, so a user picking, say, `active` on the showcase "New Project + Tasks" form learned only from the refusal after submit that `planned` was the one value allowed.
  
  Now every create form layout (the in-page form, the master-detail header, the drawer, the dialog, the tabbed and wizard forms) offers such a select only its `initialStates`, through the same field gate that already narrows an edit form to the moves from the stored value. Two rules hold:
  
  - A machine that declares no `initialStates`, or that is `warning`/`info`, inactive or update-only, leaves the create form's options unconstrained, exactly where the server does not police the insert.
  - The value the form opens with (a seeded `default: true` option or the caller's pre-fill) stays offered even outside `initialStates`, so the form never silently drops what it was handed; the server's refusal still names it.
  
  `@object-ui/core` gains `stateMachineInitialValues(objectSchema, fieldName)`, the insert-side sibling of `stateMachineNextValues`.
- ba5c754: fix(plugin-form): a drawer or modal `object-form` save that answers warnings shows one toast, the record-named message carrying them
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A save from an `object-form` block with `formType: 'drawer'` or `'modal'` that succeeded with advisory warnings (a warning-severity validation rule, for example) showed two toasts: the record-named success one and the write-warning channel's own "Saved — with warnings". The record page and the Console's record dialogs already showed one. The container now does the same: while it is open it claims the answer warnings of the write it makes (its record's update, or a create of its object), and its save toast carries them on the warning variant, one per line, whether the message is the record-named one or a declared `successMessage`. A write the container did not make keeps the channel's toast, and so does a container with a `submitHandler`, which writes nothing itself.
  
  - **`@object-ui/react`**: new exports `claimAnswerWarnings`, `parkAnswerWarnings`, `answerWarningLines`, `toastRecordSave` and the types `AnswerWarningsEvent`, `AnswerWarningScope`, `AnswerWarningClaim` and `RecordSaveSink`. They are the one claim registry every record save surface and the write-warning channel share, moved here from `@object-ui/app-shell`, where they were internal, so `@object-ui/plugin-form` can reach them.
  - **`@object-ui/app-shell`**: the write-warning channel, the record page and the record dialogs read the claim from `@object-ui/react`. Their behaviour is unchanged.
- ea1751b: feat(fields): a lookup pick fills the fields its `lookupAutofill` declares, in the record form and in the line-item grid
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `FieldSchema.lookupAutofill` (`[{ target, source, overwrite? }]` on a single-value `lookup` / `master_detail`) now has its reader. Picking a record writes each declared `target` of the record being edited from the picked record's `source` — a quote line's `unit_price` from the picked product's `list_price` — before save, where a server hook used to be the only filler.
  
  - **The overwrite rule is the spec's.** Without `overwrite: true` a pick fills a target only while it is empty or still holds the value an earlier pick in the same form (or grid row) filled in; a value the user typed, or one the record already stored, stays. A pair declaring `overwrite: true` replaces the target on every pick. A `source` the picked record does not carry (a field the reader may not read is not served) writes nothing.
  - **Record form.** `LookupField` applies the pairs on every single-value pick path: the dropdown, the keyboard, quick-create and the browse-all dialog. The form renderer hands it a new widget prop, `onAutofill(patch)`, which writes the targets as edits of the form (`setValue`, dirty), so the filled values are saved with the record.
  - **Line-item grid.** `GridField` takes the child object's pairs through a new host prop, `lookupAutofill` (lookup field name → pairs, built with the new `lookupAutofillByField`), which `MasterDetailForm` and `LineItemsPanel` pass from the child schema they load. The column key `autofill` is unchanged and still governs only the same-named copy; a declared pair applies whatever it says and takes its target out of that copy, so one target has one writer per pick. A pick from the grid's browse-all dialog now reaches the grid once, with its record, so both copies run on that path too.
  - **Types.** `LookupFieldMetadata.lookupAutofill` is declared by reference to the spec. New exports from `@object-ui/fields`: `declaredLookupAutofillPatch`, `lookupAutofillByField`, `LookupAutofillPair`, `LookupAutofillByField`; `lookupAutofillPatch` takes an optional fourth argument carrying the declared pairs.
  - **Liveness.** The `lookupAutofill` row of `@objectstack/spec`'s field ledger moves from `planned` to `live`, citing these readers.
  
  A master-detail collection whose relationship and every column are authored loads no child schema, so its grid fills only the same-named copy.
- b1e1dcf: feat(console): a save's toast shows the notice a hook set on the write, still one toast per write
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A create or update answer can carry a `notice`: one message a hook on the write set for the person who made it, such as "Sent to your manager for approval". The Console now shows it. The record form's save toast (the record dialog, its child-form task and the full-page form), the `object-form` drawer and modal, and the grid's inline-edit saves (the per-row save and "Save All") keep their own message as the title and show the notice under it. The toast stays a success when the notice is the only news, and moves to the warning variant, with the notice leading the lines, when the answer also carried warnings. A write no save surface reports itself, such as the record page's inline edit Save bar, gets one toast from the write-warning channel instead: an info toast with the notice as the hook wrote it, or the notice leading the "Saved — with warnings" lines.
  
  - **`@object-ui/data-objectstack`**: `WriteWarningEvent` gains an optional `notice`, read off the single-record create and update answers. The event is now also emitted when the notice is the answer's only news. What `create` and `update` resolve is unchanged.
  - **`@object-ui/react`**: new type `RecordSaveFeedback` (`warnings`, optional `notice`). `AnswerWarningClaim.take` returns it, `AnswerWarningsEvent` gains `notice`, and `toastRecordSave` takes it as its third argument. These exports have not been released yet, so no released signature changes.
- 2dbc774: fix(plugin-form): a keystroke in a master-detail header is no longer dropped while the page has other work pending
  
  Clause-②: no
  Metadata-protocol: none
  
  A master-detail form (`object-master-detail-form`, `MasterDetailForm`) could lose what the user typed into a header field. The form host listens to the header's `input` events to feed the line grids' `parent` record, and that listener runs before React has passed the keystroke to the header form. Its state update ran at sync priority, so the browser flushed it right there together with any default-priority work the page had pending, such as a fetch that had just answered. That render drew the header input again with its old value, React then saw no change, and the keystroke never reached the form. The field showed the text for a moment and went blank, and Create was refused with "is required" for a field the user had filled.
  
  The line grids now take the header edit as a transition, which the browser does not flush at that point, so the header form always reads the keystroke first. The lines still follow the header: a `readonlyWhen: "parent.status == 'paid'"` cell locks as soon as the header says paid.
- 67c2e3a: fix(plugin-form): a form section naming a field the object does not have draws no control
  
  Clause-②: no
  Metadata-protocol: none
  
  A form view section that names a field the object does not declare (a typo, or a field deleted later) used to draw a live text box labelled with the raw name on the `tabbed`, `wizard`, `drawer` and `modal` layouts. Whatever the user typed there was never saved: the record save writes only declared fields, so the value was dropped behind a successful save. Those layouts now draw nothing for such a name, which is what the `form-field-unknown` lint already says ("never renders on the form") and what the default (`simple`) layout already did.
  
  A `customFields` member or a self-describing inline field (one carrying its own `name`) is still drawn, as before. A form with no object schema at all, such as one mounted without a data source whose `submitHandler` owns the write, keeps its bare input for a named field: there is no object to call the name unknown. A section whose every field is unknown is left empty, and each layout treats it as it already treats an empty section.
  
  Fix the field name in the form view, or add the field to the object, to bring the control back.
- 39951d2: fix(fields, plugin-form): the create and edit form's controls reach a 44 px touch target at phone width
  
  Clause-②: no
  Metadata-protocol: none
  
  Below the `sm` breakpoint (640 px) the field widgets a create or edit form draws now carry the same `min-h-[44px] sm:min-h-0` touch floor the form renderer's built-in controls already did. That covers the text, email, phone, URL, number, currency and percent inputs, the percent slider's hit area, the select trigger and its options, the lookup trigger with its clear, browse-all, search and quick-create controls, the record picker's search and filter buttons, the date picker's input, clear and calendar buttons, a 44 px calendar day, and the line-item grid's cells, row buttons and add-line button, and the file field's take-photo and per-file remove buttons. The modal, drawer and master-detail form footers' buttons do the same. From `sm` up every control keeps its previous height. No prop, export or metadata key changes.
- db6b408: fix(plugin-form): an edit `ModalForm` whose record does not exist shows the record not-found state instead of an empty editable form
  
  Clause-②: no
  Metadata-protocol: none
  
  `DataSource.findOne` answers `null` for a record that does not exist (the ObjectStack adapter maps the server's 404 to it). The edit dialog seeded its form with `{}` from that answer, so the console's `?form=ID` overlay for a deleted or unknown record opened a blank form with an enabled Update button, and the 404 surfaced only after submit. The dialog now draws the console's record not-found state ("Record not found", the same copy the record page shows) with no fields and no footer, both on the first read and when a background re-read finds the record deleted. Create, and an edit of a record that exists, are unchanged.
- c92ae76: fix(plugin-form): an edit `DrawerForm`, `TabbedForm` or `WizardForm` whose record does not exist shows the record not-found state instead of an empty editable form
  
  Clause-②: no
  Metadata-protocol: none
  
  `DataSource.findOne` answers `null` for a record that does not exist (the ObjectStack adapter maps the server's 404 to it). The drawer, tabbed and wizard form layouts seeded their form with `{}` from that answer, so editing a deleted or unknown record opened a blank form with an enabled Update button, and the 404 surfaced only after submit. They now draw the record not-found state ("Record not found", the same copy the record page and the `ModalForm` overlay show) with no fields and no submit, both on the first read and when a background re-read finds the record deleted. All four record form layouts draw that state from one shared private component. Create, and an edit of a record that exists, are unchanged.
- 28f036f: fix(plugin-form): an edit `ObjectForm` in its default layout whose record does not exist shows the record not-found state instead of an empty editable form
  
  Clause-②: no
  Metadata-protocol: none
  
  `DataSource.findOne` answers `null` for a record that does not exist (the ObjectStack adapter maps the server's 404 to it). The default `object-form` layout seeded its form from that answer, so editing a deleted or unknown record opened a blank form with an enabled Update button, and the 404 surfaced only after submit. It now draws the record not-found state ("Record not found", the same copy the record page and the modal, drawer, tabbed and wizard forms show) with no fields and no submit, both on the first read and when a background re-read finds the record deleted. Create, and an edit of a record that exists, are unchanged.
- Updated dependencies [ea025d3]
- Updated dependencies [0ea90c7]
- Updated dependencies [dbf7e04]
- Updated dependencies [2302b92]
- Updated dependencies [a9f654e]
- Updated dependencies [b49b752]
- Updated dependencies [3e195be]
- Updated dependencies [7990fb0]
- Updated dependencies [3bfb357]
- Updated dependencies [f486e9c]
- Updated dependencies [3eeb81d]
- Updated dependencies [8a12a17]
- Updated dependencies [4d8095b]
- Updated dependencies [8a12a17]
- Updated dependencies [8a12a17]
- Updated dependencies [c59b1bf]
- Updated dependencies [8a12a17]
- Updated dependencies [4b59358]
- Updated dependencies [f708cf2]
- Updated dependencies [4485536]
- Updated dependencies [500bc9d]
- Updated dependencies [94e29cd]
- Updated dependencies [49b5059]
- Updated dependencies [9ff8154]
- Updated dependencies [6e5f909]
- Updated dependencies [d8a9cc5]
- Updated dependencies [b53d9f3]
- Updated dependencies [a260556]
- Updated dependencies [8eeb3b3]
- Updated dependencies [607d3bb]
- Updated dependencies [3cc4563]
- Updated dependencies [4daad78]
- Updated dependencies [4f05de4]
- Updated dependencies [95f818d]
- Updated dependencies [b3f7344]
- Updated dependencies [d90657b]
- Updated dependencies [ff26bc4]
- Updated dependencies [21a13f1]
- Updated dependencies [c8ed4c9]
- Updated dependencies [c68869c]
- Updated dependencies [162f668]
- Updated dependencies [43714ca]
- Updated dependencies [63e3873]
- Updated dependencies [9bf6598]
- Updated dependencies [a89074a]
- Updated dependencies [319d6fa]
- Updated dependencies [d9bf777]
- Updated dependencies [bb91ae8]
- Updated dependencies [47b6392]
- Updated dependencies [8222fa8]
- Updated dependencies [785a7c3]
- Updated dependencies [d434481]
- Updated dependencies [f9f27a0]
- Updated dependencies [6866e2e]
- Updated dependencies [6866e2e]
- Updated dependencies [a90163d]
- Updated dependencies [02b1392]
- Updated dependencies [c26d643]
- Updated dependencies [dc9d1ff]
- Updated dependencies [74db43e]
- Updated dependencies [13e85be]
- Updated dependencies [13dc413]
- Updated dependencies [a20824f]
- Updated dependencies [eab4bba]
- Updated dependencies [bd504f5]
- Updated dependencies [38490db]
- Updated dependencies [e438a55]
- Updated dependencies [2205863]
- Updated dependencies [a122269]
- Updated dependencies [9fab076]
- Updated dependencies [74801d1]
- Updated dependencies [74801d1]
- Updated dependencies [17b5152]
- Updated dependencies [34c2407]
- Updated dependencies [7414fc8]
- Updated dependencies [031d97a]
- Updated dependencies [0c47e87]
- Updated dependencies [e01edb2]
- Updated dependencies [da46b2a]
- Updated dependencies [aeb9cf0]
- Updated dependencies [f79fa74]
- Updated dependencies [b358e79]
- Updated dependencies [5374967]
- Updated dependencies [8a218fc]
- Updated dependencies [1539aad]
- Updated dependencies [e1bfde3]
- Updated dependencies [cdd9f0a]
- Updated dependencies [fc92c62]
- Updated dependencies [3fe9d25]
- Updated dependencies [e9e344a]
- Updated dependencies [5ec398d]
- Updated dependencies [a8ee8a2]
- Updated dependencies [ee2aaf0]
- Updated dependencies [7eb613c]
- Updated dependencies [1986d25]
- Updated dependencies [2ecf6a7]
- Updated dependencies [fbe344b]
- Updated dependencies [8074feb]
- Updated dependencies [354dfcd]
- Updated dependencies [d887aa9]
- Updated dependencies [39fd5fb]
- Updated dependencies [4049efa]
- Updated dependencies [2d05cd4]
- Updated dependencies [5866877]
- Updated dependencies [ff648d7]
- Updated dependencies [27e4d65]
- Updated dependencies [2fe4a74]
- Updated dependencies [6aba7cb]
- Updated dependencies [0892156]
- Updated dependencies [81b4599]
- Updated dependencies [d7df639]
- Updated dependencies [c13ef04]
- Updated dependencies [6eaf404]
- Updated dependencies [79ed6f7]
- Updated dependencies [40320f1]
- Updated dependencies [49d652e]
- Updated dependencies [0fb0dda]
- Updated dependencies [0fb0dda]
- Updated dependencies [69df290]
- Updated dependencies [e3470ed]
- Updated dependencies [9ac5ae5]
- Updated dependencies [c082af6]
- Updated dependencies [9dacccf]
- Updated dependencies [6dbff8e]
- Updated dependencies [829fcf2]
- Updated dependencies [fd73f2b]
- Updated dependencies [eef8373]
- Updated dependencies [ee29ac3]
- Updated dependencies [c63ce2a]
- Updated dependencies [12b5aec]
- Updated dependencies [8b1740a]
- Updated dependencies [b88519e]
- Updated dependencies [e5b5c5b]
- Updated dependencies [ec66ac0]
- Updated dependencies [10f27b6]
- Updated dependencies [fe9e856]
- Updated dependencies [d4ff1a0]
- Updated dependencies [ae16687]
- Updated dependencies [b5e4ce6]
- Updated dependencies [7587fd4]
- Updated dependencies [efdf11a]
- Updated dependencies [2655ebd]
- Updated dependencies [14e9685]
- Updated dependencies [48bffe3]
- Updated dependencies [0cd578f]
- Updated dependencies [a33fce2]
- Updated dependencies [385aa12]
- Updated dependencies [8bb2c31]
- Updated dependencies [8d79bbd]
- Updated dependencies [b8f4acc]
- Updated dependencies [4145210]
- Updated dependencies [194e66c]
- Updated dependencies [57c51aa]
- Updated dependencies [3604371]
- Updated dependencies [1ed3360]
- Updated dependencies [73b7270]
- Updated dependencies [6762dd9]
- Updated dependencies [556f323]
- Updated dependencies [b445807]
- Updated dependencies [6abcb72]
- Updated dependencies [7735d1d]
- Updated dependencies [0c8c27e]
- Updated dependencies [273137d]
- Updated dependencies [9c51314]
- Updated dependencies [86edcaf]
- Updated dependencies [16d151b]
- Updated dependencies [10755db]
- Updated dependencies [ad3a640]
- Updated dependencies [fbaacfe]
- Updated dependencies [dbf576b]
- Updated dependencies [f0857d2]
- Updated dependencies [6b125a7]
- Updated dependencies [49a078e]
- Updated dependencies [062a232]
- Updated dependencies [7f80732]
- Updated dependencies [d770b15]
- Updated dependencies [ad2c286]
- Updated dependencies [9462d8a]
- Updated dependencies [4fa4f2c]
- Updated dependencies [b223072]
- Updated dependencies [e199adf]
- Updated dependencies [76b4ae4]
- Updated dependencies [ddbd08e]
- Updated dependencies [7614f8f]
- Updated dependencies [0368504]
- Updated dependencies [6663a66]
- Updated dependencies [03069ca]
- Updated dependencies [4c5023a]
- Updated dependencies [c63e998]
- Updated dependencies [34dc09b]
- Updated dependencies [fbb8bec]
- Updated dependencies [c47f5eb]
- Updated dependencies [aad9ad5]
- Updated dependencies [a552e86]
- Updated dependencies [efa2915]
- Updated dependencies [aa874c8]
- Updated dependencies [d220b9b]
- Updated dependencies [e7dda2c]
- Updated dependencies [9ab75ee]
- Updated dependencies [144702c]
- Updated dependencies [9324232]
- Updated dependencies [e0aed00]
- Updated dependencies [0561a98]
- Updated dependencies [4278c3b]
- Updated dependencies [e35db83]
- Updated dependencies [50d05cb]
- Updated dependencies [af6ca00]
- Updated dependencies [0ac6dab]
- Updated dependencies [9e4f1cf]
- Updated dependencies [5da3a8c]
- Updated dependencies [75ecaf4]
- Updated dependencies [f40b777]
- Updated dependencies [d07e8d1]
- Updated dependencies [637cfc6]
- Updated dependencies [72b08ee]
- Updated dependencies [3d2da4f]
- Updated dependencies [ad030d8]
- Updated dependencies [bf74607]
- Updated dependencies [3d2da4f]
- Updated dependencies [55a1feb]
- Updated dependencies [bf658d1]
- Updated dependencies [bf658d1]
- Updated dependencies [bf658d1]
- Updated dependencies [a7af1c1]
- Updated dependencies [3702be4]
- Updated dependencies [022e2d0]
- Updated dependencies [c1b52de]
- Updated dependencies [277275a]
- Updated dependencies [4a5396b]
- Updated dependencies [9d29223]
- Updated dependencies [7538f27]
- Updated dependencies [8a1f467]
- Updated dependencies [21c4bdd]
- Updated dependencies [2c683cf]
- Updated dependencies [2f2c6b9]
- Updated dependencies [5c083e8]
- Updated dependencies [86c9d53]
- Updated dependencies [bfdaba4]
- Updated dependencies [a5d7098]
- Updated dependencies [8441a01]
- Updated dependencies [0027c4a]
- Updated dependencies [0027c4a]
- Updated dependencies [c5d51f0]
- Updated dependencies [684f2f6]
- Updated dependencies [869fa76]
- Updated dependencies [74aae1e]
- Updated dependencies [2b4b970]
- Updated dependencies [e063a87]
- Updated dependencies [7811c3f]
- Updated dependencies [946395d]
- Updated dependencies [755e285]
- Updated dependencies [07585bf]
- Updated dependencies [2695de7]
- Updated dependencies [0a4b0fb]
- Updated dependencies [b373263]
- Updated dependencies [d3b0a40]
- Updated dependencies [5e1342a]
- Updated dependencies [a68430a]
- Updated dependencies [6da8c3c]
- Updated dependencies [fec60e0]
- Updated dependencies [c0f9fdb]
- Updated dependencies [2e20454]
- Updated dependencies [88d6020]
- Updated dependencies [1ea3fe9]
- Updated dependencies [3e0fd7a]
- Updated dependencies [f552fa8]
- Updated dependencies [b339465]
- Updated dependencies [e15a87c]
- Updated dependencies [dc4755c]
- Updated dependencies [4793aa4]
- Updated dependencies [25b8ef3]
- Updated dependencies [4799600]
- Updated dependencies [3a054cb]
- Updated dependencies [f934a41]
- Updated dependencies [0c64014]
- Updated dependencies [13d85bb]
- Updated dependencies [a7bdac4]
- Updated dependencies [a7bdac4]
- Updated dependencies [c3842ac]
- Updated dependencies [916531a]
- Updated dependencies [916531a]
- Updated dependencies [7e3822c]
- Updated dependencies [f91ab5a]
- Updated dependencies [7e3822c]
- Updated dependencies [3cc45cc]
- Updated dependencies [3a2f4c0]
- Updated dependencies [5b7dbb8]
- Updated dependencies [8d36669]
- Updated dependencies [3ba5206]
- Updated dependencies [e26cf9a]
- Updated dependencies [6e0b16a]
- Updated dependencies [7c3cc88]
- Updated dependencies [9b1dc99]
- Updated dependencies [f3fe660]
- Updated dependencies [3739d8d]
- Updated dependencies [f4a8eed]
- Updated dependencies [8f36f6b]
- Updated dependencies [80a9f99]
- Updated dependencies [11a7f96]
- Updated dependencies [9f13ee8]
- Updated dependencies [b357250]
- Updated dependencies [75c2658]
- Updated dependencies [35f2055]
- Updated dependencies [fb4e0bb]
- Updated dependencies [7d846b5]
- Updated dependencies [fc5d509]
- Updated dependencies [71de060]
- Updated dependencies [0afb1b2]
- Updated dependencies [6fd87b7]
- Updated dependencies [d359857]
- Updated dependencies [3238750]
- Updated dependencies [86dc686]
- Updated dependencies [f23e051]
- Updated dependencies [aaa5c1d]
- Updated dependencies [bed8306]
- Updated dependencies [04c8930]
- Updated dependencies [91e4652]
- Updated dependencies [001c04b]
- Updated dependencies [ef777b8]
- Updated dependencies [be25e2d]
- Updated dependencies [8ce974c]
- Updated dependencies [2d3aa8c]
- Updated dependencies [85a1b9d]
- Updated dependencies [361ea24]
- Updated dependencies [ba5c754]
- Updated dependencies [be646ed]
- Updated dependencies [0fd2d08]
- Updated dependencies [69c39b1]
- Updated dependencies [488b3ed]
- Updated dependencies [501c864]
- Updated dependencies [7eda096]
- Updated dependencies [ea1751b]
- Updated dependencies [3fd4d6b]
- Updated dependencies [a00f335]
- Updated dependencies [b1e1dcf]
- Updated dependencies [700ec85]
- Updated dependencies [8bceb6a]
- Updated dependencies [9da2f4b]
- Updated dependencies [8771726]
- Updated dependencies [ef0f6a1]
- Updated dependencies [9eaa209]
- Updated dependencies [ac09e7b]
- Updated dependencies [768ec4b]
- Updated dependencies [4bc963c]
- Updated dependencies [ba0084e]
- Updated dependencies [a8d2fd7]
- Updated dependencies [462935d]
- Updated dependencies [0ecc2c4]
- Updated dependencies [d6e0967]
- Updated dependencies [519089e]
- Updated dependencies [16e7a80]
- Updated dependencies [61de599]
- Updated dependencies [bede9de]
- Updated dependencies [044d201]
- Updated dependencies [12333ba]
- Updated dependencies [82b29fe]
- Updated dependencies [e7a6cc7]
- Updated dependencies [e7a6cc7]
- Updated dependencies [8c3f9d9]
- Updated dependencies [4d278c9]
- Updated dependencies [76bf6c5]
- Updated dependencies [76bf6c5]
- Updated dependencies [1a95c74]
- Updated dependencies [d5da45b]
- Updated dependencies [5114b0e]
- Updated dependencies [3694d3b]
- Updated dependencies [d62d973]
- Updated dependencies [e62dcc5]
- Updated dependencies [5e879ea]
- Updated dependencies [1404938]
- Updated dependencies [9182ff6]
- Updated dependencies [272fec0]
- Updated dependencies [693e100]
- Updated dependencies [7253344]
- Updated dependencies [da6f0ce]
- Updated dependencies [0c1829a]
- Updated dependencies [7fa9873]
- Updated dependencies [bc02a77]
- Updated dependencies [0aaad18]
- Updated dependencies [67103cc]
- Updated dependencies [36fa4ff]
- Updated dependencies [c594e1c]
- Updated dependencies [e170d42]
- Updated dependencies [f5a400a]
- Updated dependencies [7b293c4]
- Updated dependencies [3fb74b6]
- Updated dependencies [d3175d5]
- Updated dependencies [70aa4c7]
- Updated dependencies [b399cb8]
- Updated dependencies [a9782b3]
- Updated dependencies [8196881]
- Updated dependencies [8d208a4]
- Updated dependencies [5493b88]
- Updated dependencies [663b7c0]
- Updated dependencies [c708de6]
- Updated dependencies [50df124]
- Updated dependencies [3cb8553]
- Updated dependencies [70943dd]
- Updated dependencies [794e71c]
- Updated dependencies [3e05ed1]
- Updated dependencies [2081a5e]
- Updated dependencies [892eb66]
- Updated dependencies [2cba2eb]
- Updated dependencies [839aae5]
- Updated dependencies [bf03ebb]
- Updated dependencies [2c3574c]
- Updated dependencies [1335c6b]
- Updated dependencies [bdb19ca]
- Updated dependencies [d8c611d]
- Updated dependencies [ec0316e]
- Updated dependencies [8bb2417]
- Updated dependencies [946a173]
- Updated dependencies [c88467d]
- Updated dependencies [2ac698b]
- Updated dependencies [462b4f9]
- Updated dependencies [138dacf]
- Updated dependencies [7f4258f]
- Updated dependencies [1ac1c24]
- Updated dependencies [97ca257]
- Updated dependencies [b889c40]
- Updated dependencies [104cd1a]
- Updated dependencies [f1d795b]
- Updated dependencies [b3d1415]
- Updated dependencies [ea150b7]
- Updated dependencies [636432c]
- Updated dependencies [078e581]
- Updated dependencies [18e4ac1]
- Updated dependencies [51058ef]
- Updated dependencies [8c93af7]
- Updated dependencies [f125ce4]
- Updated dependencies [b16ee8b]
- Updated dependencies [bbfccbd]
- Updated dependencies [86d0a8c]
- Updated dependencies [d089dac]
- Updated dependencies [3557366]
- Updated dependencies [29c70ca]
- Updated dependencies [b5e7ba5]
- Updated dependencies [1e4841a]
- Updated dependencies [38a278b]
- Updated dependencies [bb82da1]
- Updated dependencies [85ea12f]
- Updated dependencies [e9fb529]
- Updated dependencies [7b55ea9]
- Updated dependencies [eed73a3]
- Updated dependencies [39951d2]
- Updated dependencies [46e2400]
- Updated dependencies [6dda0ce]
- Updated dependencies [b95b1ef]
- Updated dependencies [d8b7ef4]
- Updated dependencies [276ca30]
- Updated dependencies [5901871]
- Updated dependencies [2771575]
- Updated dependencies [57cde8c]
- Updated dependencies [0e0ddac]
- Updated dependencies [53dda03]
- Updated dependencies [ba1f164]
- Updated dependencies [20f052d]
- Updated dependencies [f2bf293]
- Updated dependencies [32b9c6b]
- Updated dependencies [9467a1b]
- Updated dependencies [18a7f60]
- Updated dependencies [5780fa4]
- Updated dependencies [4e0ff3e]
- Updated dependencies [e5a24dd]
- Updated dependencies [8b65633]
- Updated dependencies [c268b72]
- Updated dependencies [2f380dd]
- Updated dependencies [d68d129]
- Updated dependencies [28d0dbb]
- Updated dependencies [5651647]
- Updated dependencies [a20dcae]
- Updated dependencies [5d46f43]
- Updated dependencies [c9aaee9]
- Updated dependencies [3d6f230]
- Updated dependencies [7eb0b19]
- Updated dependencies [8e6ab05]
- Updated dependencies [e756782]
- Updated dependencies [aee9c47]
- Updated dependencies [0e75081]
- Updated dependencies [45b4922]
- Updated dependencies [31204d1]
- Updated dependencies [ec2f5d5]
- Updated dependencies [2c881fb]
- Updated dependencies [1bdf674]
- Updated dependencies [86d36e9]
- Updated dependencies [5f99582]
- Updated dependencies [63f962f]
- Updated dependencies [df8d020]
- Updated dependencies [6f09464]
- Updated dependencies [772b356]
- Updated dependencies [4008e62]
- Updated dependencies [b64bb72]
- Updated dependencies [b861525]
- Updated dependencies [6903c93]
- Updated dependencies [4b06a54]
- Updated dependencies [ebbb5b8]
- Updated dependencies [3ab9136]
- Updated dependencies [a81b7cb]
- Updated dependencies [eeb3117]
- Updated dependencies [a5fcd06]
- Updated dependencies [56076fd]
- Updated dependencies [fdb9a07]
- Updated dependencies [57958aa]
- Updated dependencies [59775a0]
- Updated dependencies [cd65eb7]
- Updated dependencies [744211f]
- Updated dependencies [87956dc]
- Updated dependencies [3482f3d]
- Updated dependencies [a6a369e]
- Updated dependencies [9dd93d0]
- Updated dependencies [0b2b309]
- Updated dependencies [b824a66]
- Updated dependencies [5c4e752]
- Updated dependencies [4ab2e7e]
- Updated dependencies [589049b]
- Updated dependencies [10e4a77]
- Updated dependencies [d0f308c]
- Updated dependencies [7f328cd]
- Updated dependencies [69dbb3c]
- Updated dependencies [e9e31e9]
- Updated dependencies [4dc41e6]
- Updated dependencies [eb05ea2]
- Updated dependencies [aeeb13f]
- Updated dependencies [4985dde]
- Updated dependencies [a7e6e07]
- Updated dependencies [55a4898]
- Updated dependencies [b62463f]
- Updated dependencies [f87239a]
- Updated dependencies [2ae8c89]
- Updated dependencies [a4daa85]
- Updated dependencies [72877bc]
- Updated dependencies [99c0696]
- Updated dependencies [b64980a]
- Updated dependencies [2a0f0b7]
- Updated dependencies [bbb98c4]
- Updated dependencies [118bee4]
- Updated dependencies [1bb9536]
- Updated dependencies [2bf71ce]
- Updated dependencies [c1af99c]
- Updated dependencies [14208f2]
- Updated dependencies [99a6a78]
- Updated dependencies [99a6a78]
- Updated dependencies [1a8ba3f]
- Updated dependencies [1a8ba3f]
- Updated dependencies [3ac22c9]
- Updated dependencies [ceef714]
- Updated dependencies [b388cfe]
- Updated dependencies [6bc7643]
- Updated dependencies [672bda0]
- Updated dependencies [3e54f99]
- Updated dependencies [710c2da]
- Updated dependencies [5d759b1]
- Updated dependencies [847e424]
- Updated dependencies [64bc7fa]
- Updated dependencies [86aaff3]
- Updated dependencies [ddab8b9]
- Updated dependencies [e41642d]
- Updated dependencies [ff784ef]
- Updated dependencies [3d2e8fd]
- Updated dependencies [165bc50]
- Updated dependencies [cd49bd5]
- Updated dependencies [cfd237f]
  - @objectstack/spec@18.3.0
  - @object-ui/fields@18.3.0
  - @object-ui/i18n@18.3.0
  - @object-ui/react@18.3.0
  - @object-ui/components@18.3.0
  - @object-ui/types@18.3.0
  - @object-ui/core@18.3.0
  - @object-ui/permissions@18.3.0

## 18.2.0

### Minor Changes

- 9a0af4e: **BREAKING** Object UI's changes from its 18.1.0 release to the day it moved into this repository, released here as one entry. They are objectui commits `a3c0da9`..`9e1fe03`, the release commit to the freeze. Their 65 changesets came across with the code under `ui/.changeset/`, which `changeset version` does not read, so this entry carries them into the release. Each of those 65 files stays in `ui/.changeset/` unchanged, as the full record of its change. Five of the changes are breaking retirements; each has a paragraph below and points at the file that holds its migration table.
  
  <!-- adr-0087: not-required (no-migration-prescription) The five retirements below shipped in objectui before it merged into this repository, and each one is an `@object-ui/*` surface: a renderer node type and its schema (`html`), a widget source member (`module`), exports nothing read, three providers that duplicated `@object-ui/react` and `@object-ui/app-shell` names, and nine `@object-ui/types` schema keys. None is an `@objectstack/spec` key, object definition or stored shape, so the ADR-0087 registries in `packages/spec` have no entry to write and `objectstack migrate meta` has nothing to rewrite. objectui had no conversion registry; each old spelling is refused by name, at validation or by the compiler, and each change ships its own migration in the original changeset this entry points to, which is why this entry does not restate them (maintainer ruling 28 = B on objectstack#25831). -->
  
  ### The raw-HTML `html` node type is retired (objectui#13449, PR #13475)
  
  `@object-ui/components` no longer registers `html` or `ui:html`, `@object-ui/core` drops it from the public blocks, and `@object-ui/types` no longer exports `HtmlSchema`. Its renderer wrote the authored string into the page with no sanitiser. A page that still names the node draws the unknown-component panel, and `objectui validate` refuses `type: "html"` by name. The `html` field type is a different layer and stays. Migration: `ui/.changeset/13449-retire-html-renderer.md`.
  
  ### The `module` widget source is retired (objectui#13450, PR #13473)
  
  `WidgetRegistry` no longer loads a widget's code from a URL at runtime, and `@object-ui/types` no longer exports `WidgetSourceModule`. That loader was a runtime dynamic import and needed `unsafe-eval` under a strict content security policy. A manifest that still declares the `module` source is refused before anything is fetched, with a message that names both replacement sources. Migration: `ui/.changeset/13450-retire-widget-module-source.md`.
  
  ### Nine zero-consumer modules are retired and the runner is private (objectui#13453 part 1, PR #13506)
  
  `@object-ui/core` drops the fluent schema builders and the drag-and-drop, keyboard and sharing protocol bridges. `@object-ui/react` drops `useFocusTrap`, `useFocusReturn`, `useRovingFocus`, `usePageTransition`, `useSchemaPersistence` and `createLocalStorageAdapter`. `@object-ui/collaboration` drops `LiveCursors`. The test-only reset helpers are no longer on the package roots of `@object-ui/core`, `@object-ui/app-shell`, `@object-ui/types` and `@object-ui/plugin-detail`. Nothing in ObjectUI read any of them. `@object-ui/runner` is now private. Details: `ui/.changeset/13453-core-retire-dead-modules.md`, `13453-react-retire-dead-hooks.md`, `13453-collaboration-retire-live-cursors.md` and `13453-test-helpers-off-barrels.md`.
  
  ### The providers trio is retired (objectui#13453 part 2, PR #13507)
  
  `@object-ui/providers` no longer exports `DataSourceProvider` / `useDataSource`, `MetadataProvider` / `useMetadata` or `ThemeProvider` / `useTheme`. They duplicated names that `@object-ui/react` and `@object-ui/app-shell` publish with different implementations. `UploadProvider` and the upload adapters are unchanged. Migration: `ui/.changeset/13453-providers-retire-trio.md`.
  
  ### Nine duration keys carry their unit in their name (objectstack#25762, PR #13515)
  
  Nine keys on `carousel`, the three chatbot nodes, `ActionSchema`, `ActionSchema.retry`, `toast`, `tooltip`, `hover-card` and `report` now end in `Ms` or `Seconds`. The value and its unit do not change. An old key is refused at its own path with a message that names the new key, and its TypeScript member is `never`. Migration table: `ui/.changeset/25762-duration-keys-carry-unit.md`.
  
  ### Also in this range
  
  - Every package's `react` / `react-dom` peer range is `^19.0.0` (was `^18.0.0 || ^19.0.0`): a React 18 host is no longer supported (objectui#13465, PR #13481).
  - The `react-pages` capability (`kind: 'react'` pages) now defaults to off in `@object-ui/core`; a host turns it on. The Console sets zod's `jitless` before any module runs, so zod no longer probes for `eval` (PR #13526).
  - An invalid `gantt` block is refused with each schema issue named, instead of drawn (objectui#13459, PR #13490). An action's `confirmText` or `successMessage` with no template hole is shown exactly as written (objectui#13476, PR #13482).
  - A record section whose fields are all empty folds into one "Show N empty fields" row (objectui#13386, PR #13483). The list, gallery, map and timeline record preview mounts `RecordDetailPanel` (PR #13486).
  - Bulk actions keep each failed record's id and reason, and refresh the bound list once per run (objectui#13442, PR #13474). The AI build chat's plan card says how the build will land (objectui#12724, PR #13508). Assistant answers render text and charts in stream order (objectui#13492, PR #13500).
  - Inline locale-map labels and descriptions on reports and pages show in the viewer's language (objectui#13470, #13488; PRs #13487, #13501). Positions show by label in a permission set's assigned users (objectui#13477, PR #13493). The translation preview draws the `positions` and `permissions` groups (objectui#13478, PR #13485). Calendar events with a lookup `titleField` show the record's display name (PR #13480). Unlabeled datasource enum selects get readable option labels (objectui#13353, PR #13499).
  - More console pages are translated (objectui#13460, PRs #13489, #13503). Icon-only buttons have accessible names and clickable controls are keyboard-reachable (objectui#13461, PR #13494).
  - Every published package declares `sideEffects` (objectui#13464, PR #13495). One `react` 19.3.0 line and one `zod` `^4.6.5` range across the packages, and single-copy pins for `@ai-sdk/react`, `ai` and `better-auth` (objectstack#25685, #25727; PRs #13472, #13496, #13512).
  - Tooling and test-only changes for the merge, which publish nothing: workspace-root readers and test assumptions (objectstack#25723, #25733; PRs #13484, #13498) and warm test imports (objectstack#25763, PR #13513).
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed

### Patch Changes

- 4f48d2b: feat(ui): an edit form's `state_machine` select offers only the moves the server accepts
  
  Clause-②: yes
  Metadata-protocol: none
  
  A record whose `status` is governed by an error-severity `state_machine` validation used to offer every option in the edit form, and the server refused the invalid ones only after submit, without naming the allowed next states. The form now offers the persisted value plus the states the machine declares as its next moves.
  
  - **`@object-ui/core`:** new export `stateMachineNextValues(objectSchema, fieldName, currentValue)`. It returns the set of values a field may move to from its persisted value, or `null` for "don't constrain". It narrows only where the server refuses: rules with `severity: 'error'` (the default), `active` not `false`, and `events` covering `update` (the default covers it). A from-state the transition map does not declare stays unconstrained, and several applicable rules on one field intersect. It is a read of the declared transition map for choice controls, not a client-side rule engine.
  - **`@object-ui/plugin-form`:** `gateFormFields` takes an optional `previousValues` (the persisted record) and narrows each single-value select governed by such a machine, on both the entry's own `options` and its `field.options`. Every layout passes its persisted record: the simple, modal, drawer, tabbed, split and wizard forms. The from-state is the stored row, never the live form value. A create form is unconstrained, and the current value always stays offered. Options outside the reachable set are left out rather than drawn disabled.
  - **`@object-ui/plugin-grid`:** `stateMachineNextValues` is now re-exported from `@object-ui/core`. The grid's inline editor therefore stops narrowing on a `warning` / `info` machine, an inactive one, or one whose `events` leave out `update`. The server never refuses those moves, so the editor now offers every option for them.
- 3993793: fix(plugin-form): a `{ group }` form section no longer warns that it "also declares `collapsible`, `collapsed`" when its author wrote neither
  
  Clause-②: no
  Metadata-protocol: none
  
  `@objectstack/spec` gives a form section's `collapsible` and `collapsed` a default of `false`, so every parsed section carries both, and it refuses them beside `group` only when they are `true`. The console's form renderer reported any value at all, so every `{ group }` section of a parsed form logged the group-owned-key warning once per page and told the author to move keys they never wrote to the object's `fieldGroups`. The renderer now reads those two keys the way the spec does: `true` beside `group` is still reported (a programmatic caller that skips the spec's parse), while `false` or absent is not. `name`, `label`, `description` and `visibleWhen` are still reported on any value.
  
  What to do: nothing. If you moved `collapsible` / `collapsed` off a `{ group }` section because of this warning, no metadata change was needed.
- 6ea429d: chore(ui): every ui package whose `test` script calls `vitest` now declares `vitest` as a devDependency, so `pnpm --filter @object-ui/PKG test` runs from the repository root
  
  Clause-②: no
  Metadata-protocol: none
  
  The package `test` scripts run `vitest run --root ../.. packages/PKG/`. A pnpm script resolves its binaries from the package's own `node_modules/.bin` and the workspace root's, and vitest was installed only under `ui/node_modules/.bin`, so 24 of the 41 ui packages with a `test` script failed with `vitest: not found` from both the repository root and `ui/`. Each of them now declares `vitest: ^4.1.10`, the range `ui/package.json` and the other 17 packages already declare; the lockfile resolves every new entry to the snapshot those packages already use, so no package gains a copy. Nothing a consumer installs changes: only the `devDependencies` field of the published `package.json` moves.
- Updated dependencies [384bb7b]
- Updated dependencies [fc4ac58]
- Updated dependencies [a0fac02]
- Updated dependencies [ab0bc89]
- Updated dependencies [42d9fe8]
- Updated dependencies [2af790f]
- Updated dependencies [cc10e74]
- Updated dependencies [8654435]
- Updated dependencies [888d686]
- Updated dependencies [f6ba134]
- Updated dependencies [b77bb37]
- Updated dependencies [f1ddace]
- Updated dependencies [9993165]
- Updated dependencies [557973d]
- Updated dependencies [49653f9]
- Updated dependencies [6021b5e]
- Updated dependencies [7cd2ebf]
- Updated dependencies [4bcc4df]
- Updated dependencies [47af3dd]
- Updated dependencies [07586f5]
- Updated dependencies [fa44dd2]
- Updated dependencies [0c81694]
- Updated dependencies [4034f47]
- Updated dependencies [52f3f51]
- Updated dependencies [d727348]
- Updated dependencies [80f267d]
- Updated dependencies [5e113b3]
- Updated dependencies [493a6c4]
- Updated dependencies [d65cbb6]
- Updated dependencies [f00e8d5]
- Updated dependencies [d1663ba]
- Updated dependencies [2163e80]
- Updated dependencies [b00fc55]
- Updated dependencies [dd5e355]
- Updated dependencies [e2a4b6a]
- Updated dependencies [934810c]
- Updated dependencies [3446d43]
- Updated dependencies [436d284]
- Updated dependencies [dc71845]
- Updated dependencies [6d9d3ef]
- Updated dependencies [be531f6]
- Updated dependencies [f0b33ee]
- Updated dependencies [9ca36b1]
- Updated dependencies [39a78b1]
- Updated dependencies [9a0af4e]
- Updated dependencies [dfaad4d]
- Updated dependencies [c8cb510]
- Updated dependencies [c7aa9cd]
- Updated dependencies [326a559]
- Updated dependencies [054652b]
- Updated dependencies [9c3097e]
- Updated dependencies [326a559]
- Updated dependencies [4f7e041]
- Updated dependencies [326a559]
- Updated dependencies [7bbc0b9]
- Updated dependencies [cc378e9]
- Updated dependencies [c86c823]
- Updated dependencies [ef025fe]
- Updated dependencies [326a559]
- Updated dependencies [1bbb7bf]
- Updated dependencies [e843b5b]
- Updated dependencies [4f48d2b]
- Updated dependencies [9598405]
- Updated dependencies [0b76a1f]
- Updated dependencies [9494dd8]
- Updated dependencies [8061f33]
- Updated dependencies [617f27e]
- Updated dependencies [f00cbe3]
- Updated dependencies [9f16f16]
- Updated dependencies [b3ed6c8]
- Updated dependencies [b029c90]
- Updated dependencies [495fa07]
- Updated dependencies [0e7be7e]
- Updated dependencies [b727956]
- Updated dependencies [3b480e0]
- Updated dependencies [af13616]
- Updated dependencies [14b5597]
- Updated dependencies [6ea429d]
- Updated dependencies [4548ba3]
- Updated dependencies [0489214]
- Updated dependencies [6a2866a]
- Updated dependencies [48a9d9d]
- Updated dependencies [57ab06b]
- Updated dependencies [3a2d38c]
- Updated dependencies [17f8217]
- Updated dependencies [5e7cf63]
- Updated dependencies [6e47e16]
  - @objectstack/spec@18.2.0
  - @object-ui/components@18.2.0
  - @object-ui/react@18.2.0
  - @object-ui/i18n@18.2.0
  - @object-ui/types@18.2.0
  - @object-ui/core@18.2.0
  - @object-ui/fields@18.2.0
  - @object-ui/permissions@18.2.0

## 18.1.0

### Patch Changes

- Updated dependencies [8556295]
- Updated dependencies [cd14d8e]
- Updated dependencies [8701f1e]
- Updated dependencies [5235d6d]
- Updated dependencies [8e649da]
- Updated dependencies [7c405b7]
- Updated dependencies [0093b2c]
- Updated dependencies [813c3d9]
- Updated dependencies [3aafc0d]
- Updated dependencies [601c406]
- Updated dependencies [b911ebb]
- Updated dependencies [0d12e95]
- Updated dependencies [ff77cfc]
- Updated dependencies [49a536d]
- Updated dependencies [241cb78]
- Updated dependencies [404ccae]
- Updated dependencies [ec627ab]
- Updated dependencies [0f4adc3]
- Updated dependencies [fa31856]
- Updated dependencies [8e90779]
- Updated dependencies [f1a4b08]
- Updated dependencies [7f60e9d]
- Updated dependencies [d9aff15]
- Updated dependencies [4eeb174]
- Updated dependencies [afcf654]
- Updated dependencies [2c3dc72]
- Updated dependencies [cee3bc5]
- Updated dependencies [2958f17]
- Updated dependencies [a78608f]
- Updated dependencies [1d178e0]
- Updated dependencies [2c4e5f5]
- Updated dependencies [6fb31dc]
- Updated dependencies [fbb4b23]
- Updated dependencies [f3044f7]
- Updated dependencies [c8f8b10]
- Updated dependencies [ad74e98]
  - @object-ui/types@18.1.0
  - @object-ui/components@18.1.0
  - @object-ui/fields@18.1.0
  - @object-ui/i18n@18.1.0
  - @object-ui/react@18.1.0
  - @object-ui/permissions@18.1.0
  - @object-ui/core@18.1.0

## 18.0.0

### Major Changes

- 6f3299f: objectui moves to major 18, following `@objectstack/*` from 17 to 18 (objectui#12334). objectui's major is not a count of its own breaking changes: it tracks the major of the `@objectstack/spec` its packages depend on, so that the same major means compatible across the two projects. These packages already declare `@objectstack/*` on the 18 line (objectui#12030), so every package in the fixed release group crosses to 18 together. It is the one `major` that rule admits: objectui's own breaking changes ship as `minor`, described in their entries.
  
  The 18 line is released from Changesets pre mode on the `next` tag (`.changeset/pre.json`), as `@objectstack/*` 18 is: these releases are `18.0.0-next.N` on the npm `next` dist-tag, and they do not move `latest`. The first `18.0.0` on `latest` comes when `@objectstack` 18 is generally available and this repository leaves pre mode.
  
  What a consumer must do to take it is in the `@objectstack/*` 18 entry of this release (objectui#12030): move its own `@objectstack/*` packages to the 18 line at the same time.

### Minor Changes

- 902ebab: The `record:line_items` registration no longer declares `childObject` required,
  so the page compile accepts a node whose `dataSource` binding names the child
  object (objectui#11569).
  
  `@objectstack/spec`'s `record:line_items` row leaves `childObject` optional,
  because the node's `dataSource` binding can supply it, and the renderer agrees:
  `dataSource.object` lands on `childObject` before the panel reads the node. The
  registration still declared `required: true`, and the page compile reads the
  registration, so a bound node with no `childObject` of its own was refused with
  `missing-required-prop` and the save failed.
  
  **Clause-②: yes (widening)** — a `record:line_items` node that names its child object
  through `dataSource.object` and sets no `childObject` now compiles and saves. A
  node that names its child object in neither place also compiles now: the panel
  shows its configuration hint naming `childObject` and loads nothing, as it did
  before when such a node reached it. `relationshipField` and `columns` are still
  required. The published `childObject` input now carries a description that says
  the binding can supply it.
- fd060f0: The `object-form`, `view:form`, `embeddable-form` and
  `object-master-detail-form` registrations no longer declare `objectName`
  required, so the page compile accepts a node whose `dataSource` binding names the
  object, and a form that names its object in neither place shows a hint instead of
  a form with no fields (objectui#11605).
  
  `@objectstack/spec`'s `object-form` and `object-master-detail-form` rows leave
  `objectName` optional, because the node's `dataSource` binding can supply it;
  `embeddable-form` has no spec row, and the binding doc says a bound node needs no
  `objectName` of its own. Each renderer agrees: `dataSource.object` lands on
  `objectName` before the form reads the node. The registrations still declared
  `required: true`, and the page compile reads them, so a bound form with no
  `objectName` of its own was refused with `missing-required-prop` and the save
  failed.
  
  **Clause-②: yes (widening)** — an `object-form`, `view:form`, `embeddable-form`
  or `object-master-detail-form` node that names its object through
  `dataSource.object` and sets no `objectName` now compiles and saves. A node that
  names its object in neither place also compiles now, and shows "No object named:
  set objectName or dataSource.object." where it used to draw a field-less card, a
  public form that could not submit, or an empty parent form. An `object-form`
  or `view:form` whose fields are declared inline shows no hint and renders as
  before: non-empty `customFields`, or `sections` whose every field is an inline
  field, the target-less collector the `tabbed`, `wizard`, `split`, `drawer` and
  `modal` variants render. `formId` on `embeddable-form` and `details` on
  `object-master-detail-form` are still required. The published `objectName`
  inputs now carry a description that says the binding can supply them.
- 9dfaca6: The default (`simple`) `object-form` draws a self-describing inline section entry, as the `tabbed`, `wizard`, `split`, `drawer` and `modal` forms already did (objectui#11615). Before, the default form resolved every section entry against its parent field pool and skipped an inline `{ name, … }` entry whose name the pool did not hold. The same section drew that entry on every other form type and drew nothing for it on `simple`, apart from a console warning when the object declared the name.
  
  **Clause-②: yes (widening, with one break for TypeScript readers).** Authored input is only widened: nothing either package accepted before is refused now. Code that READS `ObjectFormSection.fields` can break at compile time, described under "Breaking for TypeScript readers" below.
  
  - `@object-ui/types`: `ObjectFormSection.fields` is `(string | SpecFormFieldInput | FormField)[]`. The new arm is the form view's `{ field, … }` entry, and it is `@objectstack/spec`'s `FormFieldInput` by reference, not a copy. The form already drew that entry. Before, a TypeScript author could not annotate it, because `FormField` requires `name` and types `field` as an object. The zod mirror is unchanged: a section's `fields` entry is still `z.any()` there.
  - `@object-ui/plugin-form`, layout types: the section `fields` of the five layout configs is `NonNullable<ObjectFormSection['fields']>`, by reference. Those configs are `FormSectionConfig` (tabbed), `WizardStepConfig`, `SplitFormSectionConfig`, `DrawerFormSectionConfig` and `ModalFormSectionConfig`, reached through the exported `TabbedFormSchema`, `WizardFormSchema`, `SplitFormSchema`, `DrawerFormSchema` and `ModalFormSchema`. Each of these layouts already drew the `{ field }` entry. Before, their types refused it, and `ObjectForm` passing an authored section to them would no longer compile once the section type named the entry.
  - `@object-ui/plugin-form`, section drawing: on `simple`, an entry that names itself is drawn as it stands, whatever the field pool holds. Such an entry is an object whose `field` is not a string and whose `name` is a string. This is the existing `isInlineFieldDef` predicate that the submit-target rule already reads. It does not require `type`: the spec's inline arm makes `type` optional, and the other five forms draw a typeless entry as the default input.
  - `@object-ui/plugin-form`, inline collector: a `simple` form with no data source and no `submitHandler`, whose sections list only inline entries, is now a self-contained collector, as on the other five forms. It opens on `initialValues` / `initialData`, and its `onSuccess` receives the collected values. Before, that form drew no fields and refused the submit. Its submit carve-out now reads the shared `hasInlineFieldSource`.
  
  **Breaking for TypeScript readers of `ObjectFormSection.fields`** (still `minor`: objectui's major follows the `@objectstack` family major, so its own breaks ship as `minor` and are stated here). A consumer that narrowed an entry with `typeof entry === 'string' ? entry : entry.name` compiled while every object entry was typed as an inline `FormField`. It no longer compiles: `Property 'name' does not exist on type 'FormFieldInput | FormField'`. The read was already wrong at runtime for a `{ field }` entry, where it gave `undefined`. Remedy: name an entry by its arm. The string is the name itself, the `{ field }` entry names its field by `field`, and the inline entry names it by `name`. `@object-ui/plugin-form` now exports `sectionEntryName(entry)`, which applies exactly that rule and returns `undefined` for an entry that names nothing. It sits beside `resolveSectionGroupReferences`, whose result it reads. The repo's own reader, an app-shell test over that resolver's result, is respelled this way.
  
  **What stays refused or warned.**
  
  - A field name and a `{ field }` entry still resolve against the pool on `simple`. A name the pool does not hold is still dropped, and still warned about once when the object declares it, because top-level `fields` and `sections` still intersect (objectui#9884).
  - An inline entry with no `name` is malformed and is still not drawn on `simple`.
  - A form with no data source and no `submitHandler` still refuses its submit with `DataSource is required for form submission (inline mode not configured)` unless every section entry is inline. One name or `{ field }` entry among inline ones is enough to refuse, on all six forms.
  
  **Behaviour change for an existing schema.** On `simple`, an inline entry whose name the object declares but top-level `fields` leaves out used to be dropped with the intersection warning. It is now drawn as its own definition, with no warning, as on the other five forms. With a data source, its value is still written only if the object declares the field. As on every form, a key the object does not declare is stripped from the write.
- 2312bd9: A page that declares `print` now prints as a document, and a record page bound to such a page offers a Print action (objectui#11958, the objectui half of the print-page ruling on objectstack#8346, M1, zero server).
  
  - **The print stylesheet.** `PageRenderer` mounts a stylesheet built from the page's `print` declaration, only for a page that declares it. Every rule sits inside `@media print`, so the page on screen is drawn as before. `paperSize` and `orientation` set `@page { size }` (A4 and portrait when omitted). `margins` set one `@page` margin per declared side, in millimetres. `pageNumbers` prints "page / pages" in the bottom-right margin. `repeatHeader` and `repeatFooter` repeat the page's own `header` and `footer` regions on every sheet. `repeatTableHeaders` (on when omitted) repeats a table's column headings on every sheet it runs onto. `avoidBreakInside` keeps each block of a region whole on one sheet when it fits. Only the print page reaches paper: the console chrome and the record view's own panels around the page are hidden, and the page runs onto as many sheets as it needs.
  - **The printable blocks print whole.** On a print page, `record:line_items` no longer cuts lines off at its row cap in silence: when the child object has more lines than the cap (500 unless `limit` is set), the panel draws the cap's lines and the shared row-ceiling note under them, naming both numbers when the server reports a total. A collapsible `record:details` section draws open, because a closed section never reaches paper. Off a print page both blocks behave as before.
  - **The record page's Print action.** When the record page bound to a record declares `print`, the record view shows a Print button that opens the browser's print preview of that page.
  - **New exports from `@object-ui/react`:** `PrintPageProvider`, `usePrintPage` and `PrintPageContext`. `usePrintPage()` returns the enclosing page's `print` declaration, or `null` outside a print page.
  - The source comments that described PDF export as declined now say where a printable document lives: a page that declares `print`.
- c5406c2: Depend on the `@objectstack/*` 18 prerelease line (objectui#12030).
  
  Every `@objectstack/*` range these packages declare in `dependencies` or `peerDependencies` moves from `^17.x` to `^18.0.0-next.0`, the `next` prerelease of `@objectstack/*` 18 (raised to `^18.0.0-next.1` by objectui#12370 before release).
  
  **Breaking for consumers:** an install that resolves `@objectstack/spec` (or `@objectstack/client`, `@objectstack/formula`, `@objectstack/lint`) 17.x no longer satisfies these ranges. A consumer must move its own `@objectstack/*` packages to the 18 line, starting with `18.0.0-next.1` (objectui#12370), at the same time as it takes this release.
  
  **objectui's own surface moves with it:**
  
  - `element:record_picker`'s registration stops publishing the `object`, `filter`, `sort` and `limit` inputs, which spec 18 retires; a JSX page that writes one now gets `unknown-prop`.
  - The `CapabilityMultiSelectField` widget's curated capability set (`@object-ui/fields`) follows spec 18: `manage_mailboxes` in, `manage_org_presentation` out.
  - `element:number` and `element:repeater` nodes that bind no object are accepted, as spec 18's row and `PageComponentSchema` accept them; the two `ELEMENT_*_OBJECT_REQUIRED` refusals are gone.
  
  **Retired with the spec:** `@objectstack/spec` 18 tombstones `object-grid`'s `defaultFilters` and refuses it by name, and `ObjectGrid` and `ObjectView` stop reading it (`table.defaultFilters` on an `object-view` included). A view that still carries it renders unfiltered: rename the key to `filter`, whose value is the same rule array.
- 923504f: The record form draws a field's `inlineHelpText` under its control, and no longer reads a field's `help` (objectui#12213).
  
  `@objectstack/spec`'s `FieldSchema` declares `inlineHelpText` ("Help text displayed below the field in forms"), and Studio's object field inspector writes it. `ObjectForm`'s field builder and `fromObjectSchema` both built a field's help line from `help`, then `description`, and never read `inlineHelpText`, so help text typed in Studio never appeared on the record form. Flow screens already drew it.
  
  - FROM `field.help || field.description` → TO `field.inlineHelpText || field.description`
  
  The two builders now share one read (`fieldHelpText`, exported by `@object-ui/fields`), so the flat, sectioned and tabbed forms cannot drift apart. The line is the control's accessible description, drawn under it, where flow screens draw it. An empty `inlineHelpText` reads as absent, so the field's description still shows. A `file` or `image` field's size hint follows the help text as before.
  
  ## ⚠️ BREAKING, priced as minor under the fixed group's version policy
  
  Translated field help on the record form needs an objectstack server on `@objectstack/spec` 17.7.0 or later (objectstack-ai/objectstack `bab76850c`, objectstack-ai/objectstack#21956). `FieldSchema` refuses `help` as an authoring key, and its one producer was a server on spec 17.6.0 or earlier, whose translator put a field's translated description on the served field's `help` key. 17.7.0 serves that text on `description`, which the form reads. Against an older server, a field's help line shows its `description` as the server stores it, untranslated, and a field whose only help is a served `help` key shows no help line. Fix: run the server on spec 17.7.0 or later, within the same major. (The bump is `minor` by this repo's release model: objectui's major follows the `@objectstack` family major, and its own breaking changes ship as `minor` with the breaking semantics stated here.)
- ff9df88: Depend on `@objectstack/*` `18.0.0-next.1` (objectui#12370).
  
  Every `@objectstack/*` range these packages declare moves from `^18.0.0-next.0` to `^18.0.0-next.1`; the console and the runner bundle `18.0.0-next.1`. A consumer moves its own `@objectstack/*` packages to `18.0.0-next.1` with this release.
  
  **Accept sets that narrow with it.** `@object-ui/types` validates page action rows and view data bindings through the spec's own rows, so its faces (`safeValidateSchema` and `StrictAnyComponentSchema`) now refuse what `18.0.0-next.1` refuses. Each was accepted on `18.0.0-next.0`:
  
  - `onSuccess` on an `action:button` / `action:icon` row, or an `action:group` / `action:menu` member, whose executor is the `url`, `navigation`, `modal`, `flow` or `form` built-in, or that has no executor at all. Write the hop on an `api` or `script` action (or a host handler name), or drop it.
  - `onSuccess` beside `operation: 'update'`, and an `onSuccess` block carrying a key outside `{ navigate, openIn }`.
  - `actionType: 'navigation'` on a row (and `type: 'navigation'` on a container member): write `'url'`.
  - A `url` executor's `target` that is not openable, judged on the executor the runner runs, including a row whose `name` selects it.
  - A view `data` binding with `provider: 'api'`: bind the object or static rows; an API call is the page element's binding.
- 7b5e558: **A record dialog with no authored layout opens bounded, and draws two fields per row wherever no `columns` is declared** (objectui#12521). Three defaults of `ModalForm` change. None reaches a setting the author declared.
  
  - **Size.** A dialog with no `modalSize` derived its width from its inferred column count, and three or more columns derived `full` (95vw). It now derives `lg` or `xl` from the grid it renders and its field count, and never `full`. `inferModalSize` returns `'lg'` for one column and `'xl'` for two or more. An authored `modalSize`, `'full'` included, is used as written.
  - **Flat grid.** A dialog whose form declares no `columns` and draws no sections inferred one to four columns from its field count. It now lays out at two columns from the container's `@md` tier up and one below it, so the phone sheet is unchanged. Every field takes one cell, so fields of one kind share one width. A wide kind (textarea, rich text, markdown, html, an inline grid) and a `span: 'full'` field take the whole row. The object's `fieldGroups` fallback lays out the same way.
  - **Section density.** In a form that declares no `columns`, a section that declares none draws two fields per row from `@md`, whatever the other sections declare. Beside a `columns: 3` section it draws two per row on the 12-track grid of objectui#12548, where before it filled three; with no section declaring any, the grid is two wide. A declared count, `1` included, is drawn as written, and a form-level `columns` still sets an undeclared section's count. Until `@objectstack/spec` drops `FormSectionSchema.columns`' `default(1)` (objectstack-ai/objectstack#23740), the spec's parse writes `columns: 1` into every section that omits it, so a section from an authored stack arrives declared and draws one column, as before.
  - **What does not move.** A declared form `columns`, a declared section `columns` and a field's `colSpan` / `span` render the same grid classes as before. `inferColumns`, and the page form, drawer and detail view that read it, are unchanged. A host that passes a `modalSize` of its own keeps it.
- 611566b: A form view field's `visibleOn` is no longer read when sections are normalized (`normalizeSectionField`, used by `ObjectForm`, `ModalForm` and the record form page) (objectui#12654). `@objectstack/spec` 18 retires the form view field's `visibleOn` as a `retiredKey` tombstone naming `visibleWhen` (objectstack#23543 F4), so the field's `visibleWhen` is the one view-level predicate carried onto the runtime field.
  
  What a raw schema loses: a form view section entry `{ field: 'x', visibleOn: 'PREDICATE' }` that did not pass through the spec's parse no longer hides the field; write `visibleWhen`. A runtime `FormField` (an inline field object with its own `name`) keeps its `visibleOn` slot: that is the runtime field's view-level gate, a different key, and it is unchanged.
  
  What is unaffected: form views served by an ObjectStack runtime. They already arrive with `visibleWhen`: the spec's parse folds the old key through the 18 pre-releases, and spec 18's stored-row rehydration rewrites a row stored with it.
- 684f22e: A section entry written as a bare field name no longer reads the object field's `visibleOn` when sections are normalized (`normalizeSectionField`, used by `ObjectForm`, `ModalForm` and the record form page) (objectui#12719). The spec's object `FieldSchema` declares no `visibleOn`: an object field's visibility predicate is `visibleWhen`, which the shorthand already carries onto the runtime field as its field-level rule.
  
  Clause-②: no (narrowing). The shorthand stops honouring an object field's `visibleOn` (it was copied into the runtime field's view-level `visibleOn` slot), and starts reading nothing new.
  
  What a raw schema loses: an object schema handed straight to the form, whose field carries `visibleOn: 'PREDICATE'`, no longer hides that field where a section lists it by name; write `visibleWhen` on the object field. What is unaffected: object schemas served by an ObjectStack runtime, which the spec's strict `FieldSchema` parse never lets carry `visibleOn`; a form view field's `visibleWhen`; and a runtime `FormField`'s own `visibleOn` slot.
- 32b492b: Line-item grids read a boolean column's options and a file cell's text in the session language (objectui#12924). Under a zh-CN session, a master-detail or `record:line_items` grid showed English in two places: the two options of a column derived from a `boolean` or `toggle` child field (`Yes` / `No`, in the editable picker and in the per-row form's list), and a file cell's text (`N files` for a cell holding several files, `File` for a file with no name). Both now come from the language packs, and English reads as before.
  
  - **Boolean options.** The labels are the session's word for each value, from `useBooleanValueLabel` (`@object-ui/fields`), which reads `common.yes` / `common.no`, the keys read-only booleans already use. The stored values are unchanged: `'true'` and `'false'`. `MasterDetailForm` and `LineItemsPanel` call the hook and pass it to the derive functions. Both re-label the options when the session's words change, so a catalogue that lands after the child schema, or a language switch, reaches them without re-reading the lines.
  - **File text.** `GridField` reads the count from `detail.fileCount`, the plural family the file cell renderer already uses, so each language gets its own plural forms (Russian `few` / `many`, for example). The name of a nameless file comes from `fields.file.fileFallback`. The per-row form's list cell and the read-only table both show these words.
  
  No language-pack key is added.
  
  BREAKING (`@object-ui/plugin-form`), for a caller of the exported `deriveDetail` or `deriveColumns`: both now require `booleanLabel`, a function that names a boolean value in the session language. Pass `useBooleanValueLabel()` from `@object-ui/fields`: `deriveDetail(childObject, childSchema, parentObjectName, { booleanLabel })`, and `deriveColumns(childSchema, { booleanLabel })`. There is no default, because an English default would label the options in English for a session in any other language. (The bump is `minor` by this repo's release model: objectui's major follows the `@objectstack` family major, and its own breaking changes ship as `minor` with the breaking semantics stated here.)
  
  Clause-②: no (narrowing)
- b9e1887: Publish `optionListDefault` (and its parameter type `OptionListFieldLike`) from the package entry: the reading of an option list's `default: true` that create forms seed from (objectui#11914). The console's public form page (`/f/:slug`) now seeds a field's option-list default through it, so a required select whose options mark a default opens on that option and submits it, instead of refusing the submit on the client (objectui#13049).
  
  Console: on a public form, a select whose options mark `default: true` (and that declares no `defaultValue`) now opens with that option selected, so an untouched submit sends it instead of failing with "Required: FIELD".

### Patch Changes

- 15f6702: `deriveColumns`, the default columns of a master-detail inline grid whose author listed none, now takes which columns it draws, their order and which of them are `defaultHidden` from `@objectstack/spec`'s `deriveInlineGridColumns`, and its visible budget from the spec's `DEFAULT_MAX_INLINE_GRID_COLUMNS` (objectui#11345). The rule is the spec's now, so objectstack's `field-no-consumers` lint credits exactly the columns this grid draws.
  
  The output does not change. The signature is the same, and each column's label, cell type, options, lookup target, conditional rules and computed expression are still built from the child field here, including a plain text column for a field whose definition is falsy. The module-level `DEFAULT_MAX_INLINE_COLUMNS` constant, which the package entry never exported, is removed.
  
  `@object-ui/plugin-form` raises its `@objectstack/spec` floor from `^17.0.0` to `^17.6.0`, because its published entry now imports `deriveInlineGridColumns` and `DEFAULT_MAX_INLINE_GRID_COLUMNS`, which the spec first exports in 17.6.0.
- 3f0b0cd: The per-row expand form of an inline master-detail collection now takes both of its rules from `@objectstack/spec` (objectui#11428), as the collection's grid columns already do. `deriveFormFields`, the form's fields when its author listed none, returns the spec's `deriveInlineRowFormFields` answer, and `MasterDetailForm` offers a row the form when the spec's `isInlineRowFormOffered` says so. The rules are the spec's now, so objectstack's `field-no-consumers` lint credits exactly the fields this form draws.
  
  The output does not change. `deriveFormFields` keeps its signature and returns the same names in the same order, and a row is offered the form exactly when it was before: always in `form` mode, and in `grid` mode only when the form has more fields than the grid has columns. How each named field renders is still decided here.
  
  `@object-ui/plugin-form` raises its `@objectstack/spec` floor from `^17.6.0` to `^17.7.0`, because its published entry now imports `deriveInlineRowFormFields` and `isInlineRowFormOffered`, which the spec first exports in 17.7.0.
- c0862c1: `@objectstack/spec` 17.7.0 retires `sortField` on an `object-master-detail-form` `details` entry (objectstack-ai/objectstack#21589), so `objectui validate` now refuses an entry that writes it, at that member, with the spec's retired-key message (objectui#11717). The form never read it: the line-position field is derived from the child object (objectui#11070). The `details` registration description and the `MasterDetailDetailConfig` docblock now say so. The type is unchanged: it already left the key off.
- e06365c: fix(components): fields that belong to no field group no longer render under the last group's heading (objectui#11777)
  
  On an object where some fields join a declared `fieldGroups` entry and the rest join none, the create and edit forms drew the ungrouped fields straight on under the last group's heading, in the same grid and even in the same row as that group's last field, so they read as its members. The Studio form designer shows those fields apart, in their own trailing area.
  
  The form renderer now ends a section's field grid where the section's heading stops claiming fields. The fields after it start a block of their own below a rule, with no heading and no placeholder title. Ungrouped fields keep their place after the groups, and a section without a heading that follows a titled one is set apart the same way. Every stacked form layout gets this: the default form, `formType: 'modal'` and `formType: 'drawer'`, with sections derived from `fieldGroups` or listed explicitly. A form with no groups, a form whose every field is in a group, collapse and a group's `visibleWhen` render as before.
- ccddd11: A create form preselects the option a field's option list marks `default: true` (objectui#11914).
  
  A `select` field that declares no `defaultValue` but marks one option `default: true` opened on the "Select an option" placeholder in every object-form container, the console's create dialog included. The server stores the marked option when a create omits the field, so the objectstack tutorial's Create Ticket form showed Priority and Status empty and could not be submitted until the user picked the values the metadata had already chosen.
  
  The create form now reads the option list the way the server's insert path does:
  
  - only when the field declares no `defaultValue`. A field-level default, static or runtime, always wins, and the option flag is then not seeded;
  - a single-valued field takes the first marked option;
  - a multi-valued field (`multiselect`, or `select` with `multiple: true`) takes every marked option, as an array.
  
  A value the caller seeds or the user picks still wins. Edit forms are unchanged: they show the stored record.
  
  Nothing is added to the package entry: no export, prop or type member.
- 023f00d: A create form asks its fields the create question, so a role that may create
  records but not edit them can fill and submit the form (objectui#12082). Every
  console affordance that offers a write now reads the grant it exercises from
  one map.
  
  **The defect.** A create form gated each field on `checkField(object, field,
  'write')`, whose fallback for a field the permission set does not mention is
  the object's `allowEdit`. Under a grant of `allowCreate: true, allowEdit: false`
  every field of the create form rendered disabled, the outbound filter stripped
  every field from the body, and the save posted an empty record that the server
  refused for its required fields — while the server accepts the same create.
  
  **The server's insert rule, which the create question follows.** The server's
  field-level write step refuses a write that names a field whose explicit
  field-level entry has `editable: false`; a field with no entry passes it, and
  object admission decides the operation (`allowCreate` for an insert,
  `allowEdit` for an update). So a create-form field now reads its explicit entry
  when there is one and the object's create grant when there is none. A field the
  permission set marks `editable: false` stays disabled and out of the body.
  
  **Clause-②: yes (widening)**
  
  - `@object-ui/core` exports the affordance-to-grant map: `AFFORDANCE_GRANTS`
    (one row per affordance: the CRUD-affordance bit it needs, the object grant it
    exercises and, for an affordance that offers fields, the field question it
    asks), `resolveAffordance` (managed-object policy ∧ the server's effective API
    operation set ∧ the caller's grant, with the row's `userActions` predicates
    surfaced only when all three allow it), `resolveFieldAffordance`,
    `formFieldsAffordance`, and their types (`ConsoleAffordance`,
    `FieldAffordance`, `AffordanceGrant`, `FieldAffordanceGrant`,
    `AffordanceGrantRow`, `AffordanceGrantPrincipal`, `FieldAffordancePrincipal`,
    `AffordanceSource`, `AffordanceVerdict`).
  - `@object-ui/permissions`: `checkField`'s action accepts `'create'` beside
    `'read'` and `'write'`. `MePermissionsProvider` answers it from the explicit
    field entry when there is one and from `allowCreate` otherwise; the
    role-based `PermissionProvider` answers it as it answers `'write'`.
  
  **Behaviour, by package.** With no permission provider mounted every grant
  still reads open, as before.
  
  - `@object-ui/plugin-form`: every `ObjectForm` layout's fields and outbound
    filter ask the question of the form's mode (create or edit). The form-wide
    lock, with its "You don't have permission to …" notice, also engages when the
    caller's object grant for the form's mode is denied, not only when the
    managed-object policy or the effective API operation set closes it. A
    create-mode `MasterDetailForm`'s line cells ask the create question of the
    child object, since every line there is a new record.
  - `@object-ui/app-shell`: the record page's Edit and Delete (and the record
    body's in-place editing) read the caller's update / delete grant; they read
    none before. The import wizard's write targets ask the create question, so a
    caller offered Import keeps every field the insert accepts. List New / Import,
    the related lists and the Attachments panel read the map with the verdicts
    they had.
  - `@object-ui/fields`: a lookup's "Create new" reads the create grant (and the
    managed-object policy and operation set) of the object the field references;
    it read no grant before.
  - `@object-ui/plugin-grid`: row Edit / Delete, in-place editing, the template
    download and the add-record row read the map; the add-record row now also
    honours the object's managed-object policy and effective `create` operation.
  - `@object-ui/plugin-detail`: `record:details` in-place editing reads the
    caller's update grant; the detail header's object gate adds the effective
    operation set.
  - `@object-ui/plugin-list` and `@object-ui/console`: bulk Delete, the
    inline-edit toggle and the profile page's language field read the map with
    the verdicts they had.
- 7525045: More write affordances read the affordance-to-grant map, so a caller without the
  grant is no longer offered a write the server then refuses (objectui#12082, leg A
  of the write-census backlog). No row is added: each reuses the row of the same
  verb on the same object.
  
  - **The record overlay's inline edit** — the overlay the calendar, the kanban and
    the gantt open on a record (`RecordDetailPanel`) — reads the `recordEdit` row,
    the row the record page reads for the same in-place edit: the object's policy,
    the effective API operation set and the caller's update grant. A closed row
    opens no inline-edit session, as an absent `onFieldSave` already did. Each
    field still asks its own field question, as since objectui#12103.
  - **The gantt's in-chart writes** read `rowEdit` (a bar's drag, resize and
    progress, its title edited in place, and its dependency links) and `rowDelete`
    (a row's Delete). A closed row withholds the handler the chart draws the
    affordance from, the way `readOnly` and `lockField` already do.
  - **A grid's bulk field update** (a `bulkActionDefs` entry with `operation:
    'update'`) reads `rowEdit`, as its bulk delete reads `rowDelete`: a closed row
    removes the button from the selection bar, and with it the dialog, its undo
    and its retry. `custom` operations are unchanged.
  - **A master-detail form's line grids** read `relatedNew` (Add, the entry row
    and Duplicate) and `relatedRowDelete` (Remove) on the CHILD object, as a
    line-items panel does. Remove asks the delete grant on an edit form only: a
    create form's lines are drafts, and a removed one is never a server delete.
  - **A line-items panel** now hands its child object's schema to those two rows,
    so the child's own policy (`managedBy`, `userActions`) is read too.
  - **The AI build panel's spreadsheet import** (`ExcelImportBar`) reads the
    `listImport` row of the object it imports into, as the list page's Import
    does: without it, Import is disabled for that object.
  
  With no permission provider mounted every one of these reads open, as before.
- 5af42db: Five write affordances that read no grant at all now read the affordance-to-grant
  map, so a caller without the grant is no longer offered a write the server then
  refuses (objectui#12082, the card's remainder).
  
  - **`object-view`'s New** (the toolbar button of the SDUI `object-view` node)
    reads the `listNew` row, as the console's list pages already did: the
    object's policy, the effective API operation set and the caller's create
    grant, on top of the node's `showCreate` / `operations.create` toggles.
  - **The calendar's quick-create** (an empty-day click, or a time-range drag in
    the week / day grid) reads the new `calendarQuickCreate` row, and
    **drag-to-reschedule** reads the new `calendarReschedule` row. A closed row
    withholds the handler the calendar grid draws the affordance from: no dialog
    on a day click, no range drag, no draggable event. A host-supplied
    `onDateClick` / `onEventDrop` is handed through unchanged.
  - **The kanban card move** reads the new `kanbanCardMove` row. A closed row
    draws the cards as not movable and hands the board no mover, so no drop
    reaches the write.
  - **A line-items panel's add and remove** (`record:line_items`) read the
    `relatedNew` and `relatedRowDelete` rows on the CHILD object, the same rows a
    related list reads for the same two writes. Add covers the Add button, the
    entry row and Duplicate; remove covers the per-row Remove.
  
  With no permission provider mounted every one of them reads open, as before.
  
  **Clause-②: yes (widening).** `AFFORDANCE_GRANTS`, exported from
  `@object-ui/core`, gains three rows: `calendarQuickCreate` (create),
  `calendarReschedule` (update) and `kanbanCardMove` (update), and with them the
  `ConsoleAffordance` union that `resolveAffordance` accepts. Nothing is removed or
  renamed. The other four packages change behaviour only.
- 5330038: Console rendering fixes from the HotCRM browser pass (objectui#12110):
  
  - **Grid:** a view column's authored `label` is the header. It used to lose to the field's translated label whenever the app bundle translated the field.
  - **Form:** a field `widget` that names no registered component falls back to the field type's renderer, as the spec's `widget` description says. A `rating` field declaring `widget: 'star_rating'` now draws the star widget instead of a text box. A built-in control name (`input`, `textarea`, …) and the native password and email inputs still render as before.
  - **Cells:** a `rating` value draws stars out of the field's `max` (5 by default) in list, detail and related-list cells, instead of a bare number.
  - **Reference rail:** a related row is named by its object's declared `nameField`, and the rail refetches in place when the record, a related object or everything is invalidated. A record action with `refreshAfter: true` therefore refreshes the rail too.
  - **Gantt:** the task list, the tooltip and the drag previews show a date's year when it is not the current year.
  - **Approvals drawer:** a `position:` approver shows the position's label, from the console's position registry, instead of a truncated id. The headline figure prefers the object's declared `currency` field and never shows a zero from a field matched only by its name.
  - **Public form:** a form with no title of its own is headed by its object's label, not the object's API name.
- d2500d8: A form field declares `step` and `className` on both faces, so the strict authoring face stops telling authors to remove two keys that work. A built-in form branch now joins an entry's `className` with its own classes, and the form renderer's own number input derives its step, so `ObjectForm` no longer writes `step: 'any'` (objectui#12130).
  
  These were the last two keys the form-field channel census (`form-field-channel-census-12130.test.tsx` in `examples/schema-catalog/test/`) listed as read and undeclared with the question open. Each is measured through the real `SchemaRenderer`, with and without the key, in `form-field-channel-effects-12130.test.tsx` beside it.
  
  - **`step`, declared by reference to `@objectstack/spec`'s `FieldSchema.step`:** a number. The `number` widget and the form renderer's own number input put it on the `<input>`; the `slider` widget steps by it.
  - **The form renderer's own number input (`@object-ui/components`).** The built-in `input` branch, and the default branch for an unregistered widget, draw a native number input under `inputType: 'number'`. Its step now follows the `number` widget's rule, read off the field's metadata: an explicit `step` wins, else `10^-scale`, else `any`. Before, it took only a `step` written on the entry, and with none the input kept HTML's step of 1, which refuses decimals. An entry with `inputType: 'number'` and neither `step` nor `scale` now accepts decimals. On an `ObjectForm` field drawn by that input (`widget: 'input'`), a `step` the object field declares now wins over `scale`, as it always did in the `number` widget.
  - **`ObjectForm` (`@object-ui/plugin-form`) no longer writes `step`** onto the number, currency and percent fields it builds. It wrote `10^-scale`, or `'any'` with no `scale`, and the spec's numeric `step` refuses `'any'`. Both routes `objectFormNumericStep-9574.test.tsx` measures render the same steps as before, and that pin passes unchanged.
  - **`className`, declared as a string:** the classes of the element the field's type renders. That is the control on a built-in branch, the element a registered field widget renders, or a `section-divider` row's divider. It is never the field row; a field's width is `colSpan` / `span`. Some widgets draw no class from it, and most read-only displays draw none.
  - **Built-in branches merge it (`@object-ui/components`).** The `input`, `textarea`, `checkbox` and `switch` branches and the unregistered-widget default used to let an entry's `className` replace their own classes, which dropped the touch-target height and the read-only tint. They now join the two with `cn`, as the built-in `select` already did, so a conflicting utility in `className` still wins.
  - **TypeScript.** `FormField` gains both members. `step` is `number`, so assigning `'any'` is now a compile error.
  - **zod (`@object-ui/types/zod`).** WIDENS on the strict authoring face (`StrictAnyComponentSchema`): both keys used to be refused with `unrecognized_keys`, and now parse, `step` as a number. NARROWS on the tolerant face (`safeValidateSchema`), where both keys used to be stripped unjudged. `step: 'any'` was accepted and dropped there, and is now refused at `fields[].step`. A non-string `className` is now refused too. The face is flat: both keys are accepted on every field type.
  
  BREAKING (`@object-ui/types`), for a document whose form field carries `step: 'any'` or a non-number `step`, or a non-string `className`: it no longer validates on the tolerant face. Delete `step: 'any'` (a number input with no `step` and no `scale` already steps by `any`), or write a number. (The bumps are `minor` by this repo's release model: objectui's major follows the `@objectstack` family major, and its own breaking changes ship as `minor` with the breaking semantics stated here.)
  
  **Clause-②: yes (narrowing)**: the two declared keys widen the strict face's accept set. Typing `step` as the spec's number narrows the tolerant face, from accepting `step: 'any'` (stripped) to refusing it at `fields[].step`.
- b231607: The flat `ObjectForm`'s file-size hint now reads the spec's `maxSize`, and it is shown in the session language (objectui#12156).
  
  A `file` or `image` field that declares a size limit gets a size-limit hint appended to its description. The form read the limit as `max_size`, a spelling the spec's `FieldSchema` refuses by name, so metadata the server serves never carried it and the hint never appeared. It now reads `maxSize`, the spelling the file and image widgets already enforce, and no longer reads `max_size`.
  
  The hint's words were an English literal ("Max size: …"). Once the hint started to appear, a session in any other language would have shown that English beside a translated form. The words now come from the `form.maxFileSize` pack key in the session language. The number and unit are still formatted the same way ("10.0 MB"). A host with no i18n provider still sees the English sentence.
- 6c437b0: A record's Edit form saves the owner the user changes or clears (objectui#12205). The form dropped `owner_id` from every save, so a reassignment or a clear made in the Edit dialog never reached the server: Save answered as if it had saved, the dialog closed, and the record kept its old owner. When the owner was the only change, the update carried every other field unchanged and no owner.
  
  An edit now sends `owner_id` when, and only when, its value differs from the record the form loaded: a new owner is sent as its id, and a cleared owner as `null`. This applies to the modal, drawer and page Edit forms, and to the tabbed, split and wizard layouts. The server stays the authority: a role without the transfer grant is refused, and the form shows that refusal as its error and stays open.
  
  Unchanged:
  
  - An owner the user did not touch is still never sent, so a save from a role without the transfer grant is not refused for echoing it back (objectui#10108). This holds for a save with nothing changed, and for any save where the form has no loaded record to compare against.
  - A create never sends the owner.
  - The caller's field-level security, and an object that declares its owner read-only, still keep the owner off the wire.
  - The business-unit and tenant columns (`owning_business_unit_id`, `organization_id`, `tenant_id`) and the audit columns are still never sent, even when they differ.
  - A form laid out automatically still renders no owner input.
  - The master-detail form's batch still sends no owner, for the header record as well as its lines. An owner changed in a master-detail header is therefore still not saved.
  
  Nothing is added to the package entry: no export, prop or type changes.
  
  Clause-②: no
- 10aba37: The record form stops reading a field's snake_case `visible_on`. A field's visibility is `visibleWhen`, the key `@objectstack/spec`'s `FieldSchema` declares (objectui#12242).
  
  `ObjectForm`'s object-field builder and the sectioned forms' name-string entries read `visible_on` beside `visibleWhen` and carried it onto the runtime field as a view-level gate. The spec refuses `visible_on` by name and suggests `visibleWhen`, and `BaseFieldMetadata` now refuses it, so the read retires with no alias.
  
  - FROM `visibleWhen` plus the `visible_on` gate → TO `visibleWhen` alone, carried as before.
  
  A predicate written under `visible_on` now gates nothing and is not reported. Write it as `visibleWhen`; a CEL predicate keeps the same text.
- f0532d8: Saving a master-detail edit form no longer rewrites the position of lines the
  user did not touch (objectui#12286).
  
  The edit form read each collection's lines with no sort, so its line grid drew
  them in whatever order the server returned, and the grid stamped every line's
  index into the child's sort field (`position`, `sort_order`, …) on any change.
  Editing one cell of one line therefore saved a new position onto its untouched
  siblings, swapping their stored order and bumping their `updated_at`.
  
  - `MasterDetailForm` now reads the lines ascending by the child's derived sort
    field, the record id breaking ties, so the grid opens in stored order.
  - The line grid (`field:grid` with a `sortField`) renumbers only when a row is
    added, removed, duplicated or moved. A cell edit leaves every row's position
    as it was, so lines whose stored positions are tied, empty or gapped are not
    renumbered by an edit either.
  
  Editing one line's field now sends exactly one update, and moving a line sends
  only the lines whose position changed. The `GridFieldMetadata.sortField`
  description says when the grid stamps the field.
- fc211e8: A New form now saves the owner the user picks (objectui#12359). When the form's layout shows Owner, the user could pick a user and see that user's chip. The create request still carried no `owner_id`, so the server saved the record under the creator, answered 201 and showed no error.
  
  Every create writer in the package now sends `owner_id` when the user picked an owner that differs from the value the form opened with. The six writers are `ModalForm`, `DrawerForm`, and the simple, tabbed, split and wizard layouts of `ObjectForm`. They read the same admission objectui#12205 gave the Edit form. An owner the form was seeded with and the user left alone is still not sent. That covers the acting user from a `current_user` default and an owner in the caller's initial values. The caller's field-level security and an owner the object declares `readonly` still refuse it. The client does not decide whether the caller may assign another owner. The server judges the pick: an insert that names another user is refused without the transfer grant (`allowTransfer` or `modifyAllRecords`), and the form shows that refusal as its error.
  
  Not published: nothing changes on the package entry. No export, prop or type member is added or removed.
- 5f8ecf6: A sectioned create or edit form draws every section at its own `columns` count per row, whatever the other sections declare (objectui#12548).
  
  `@objectstack/spec` `FormSectionSchema.columns` is a per-section count, but all of a form's sections share one field grid, sized by the widest section, and each field spanned `Math.round(grid / sectionColumns)` cells of it. A section whose count did not fit that grid drew the wrong number per row. A `columns: 2` section beside a `columns: 3` one spanned 2 of 3 cells, so it drew one field per row and left the right third empty. A `columns: 3` section beside a `columns: 4` one spanned 1 of 4 cells, so it drew four per row.
  
  `ModalForm`, `ObjectForm`, `SplitForm`, `TabbedForm` and `WizardForm` now share one rule:
  
  - When every section's count is 1 or the grid's own width, the form keeps the grid and spans it always had, class for class.
  - Otherwise the field grid is 12 tracks wide from `@md` (`grid-cols-1 @md:grid-cols-12`). Each field spans 12 / 6 / 4 / 3 twelfths of the row for a 1 / 2 / 3 / 4-column section. `span: 'full'` and wide widgets take the row, and an authored `colSpan` counts its section's columns.
  
  The form renderer draws a twelfths `colSpan` with the step ladder each count has on its own grid: at most two per row at `@md`, three at `@2xl` and four at `@4xl`. Below `@md` the form stays one column.
  
  No type, prop or export changes. A form with no section `columns` is unchanged.
- 0081cdc: Opening a collapsed section in a record dialog no longer takes the whole console off screen (objectui#12559).
  
  The field widgets `@object-ui/fields` registers load on demand: a type's code is fetched the first time a form draws it. Nothing inside the modal form caught that wait, so it landed on the host's nearest loading boundary. In the console's record create and edit dialog that is the boundary around the whole console, because the dialog mounts beside the pages rather than inside one. Opening a collapsed section whose fields used a type not loaded yet, for example a currency or address field, swapped the whole console, dialog included, for the loading screen until the code arrived. The full-page form hid only its page.
  
  The modal form now owns that wait: the dialog keeps its header and footer, its body shows a placeholder until the widget's code arrives, and the form underneath keeps its state, so the section the user opened is open and everything typed elsewhere is kept. Nothing is added to the package entry: no export, prop or type member.
- 96fa4b9: A form section that declares no `columns` now draws two fields per row from the container's `@md` width (one below it) on every page form host — `ObjectForm`, `SplitForm`, `TabbedForm` and `WizardForm` — as the record dialog already did (objectui#12592). Before this, `ObjectForm` sized it by field count and the other three drew it one per row, or at the widest declared count. `@objectstack/spec` no longer defaults a section's `columns` to `1`, so this reaches every section an author left undeclared, a field-group section included. The rule lives once, in the shared sectioned-form layout, and a declared `columns` (`1` included) is drawn as written.
  
  Clause-② reading: no. Only how many columns an undeclared section draws changes; no published type, prop, export, schema read or pack key changes, and the ruling on objectui#12521 makes an undeclared density the renderer's choice by available width.
- 85e8961: An `lg` or `xl` `ModalForm` dialog keeps a 1rem gutter on each side of the window from `sm` (640px) up (objectui#12593).
  
  The two sizes are bounded at 672px (`lg`) and 1024px (`xl`), but the dialog took the full width of any window narrower than that, at x = 0, with no margin. Since every field-heavy create or edit in the console opens `lg` or `xl`, a laptop or tablet window between 640px and 1056px drew those dialogs edge to edge. Both sizes now read one shared width, the window less 2rem, under their own max width, so the dialog is centred with an equal gutter. On a window wider than the max width plus 2rem each size is exactly as wide as before.
  
  Unchanged: the `sm`, `default` and `full` sizes, the full-screen sheet below `sm`, and the dialog's height rules. Nothing is added to the package entry: no export, prop, type member or `modalSize` value.
- 726d8c9: Every wide centred dialog keeps a 1rem gutter on each side of the window from `sm` (640px) up, by one shared class (objectui#12603).
  
  `@object-ui/components` adds one export, `DIALOG_VIEWPORT_GUTTER` (`sm:w-[calc(100%-2rem)]`): the gutter `ModalForm` introduced for its `lg` and `xl` sizes (objectui#12593), promoted so every wide dialog reads the same value. A dialog that raises its cap with `sm:max-w-2xl` or wider writes this constant beside the cap.
  
  Dialogs that ran edge to edge between `sm` and their max width and now keep the gutter:
  
  - the action modal's `lg` and `xl` sizes (`xl` is what a `type: 'modal'` action with a page target and no size opens at);
  - the action parameter dialog with a long parameter list, the flow runner's object-form or long screen step, and the CEL test-run dialog;
  - the full-screen text editor dialog, the image lightbox and the import wizard.
  
  The record picker reads the same class under every width rung; it kept a `95vw` margin of its own before, so between `sm` and its cap it is now the window less 2rem instead. `ModalForm` reads the shared export instead of its private copy, with no change in output.
  
  Unchanged: sheets, the phone sheet below `sm`, the `full` size (`95vw`), and every dialog's width on a window wider than its max width plus 2rem.
- 54e79f9: `record:line_items` fills an untyped column from the child object's field (objectui#12854, the objectui half of objectstack-ai/objectstack#24140).
  
  A column listed only by `name` was headed by the bare field name and edited as plain text, on screen and on a print page. The panel now passes its columns through `hydrateColumns`, the function the master-detail form already uses: a column without a `type` takes its `label`, `type` and `options` (and the field's `required`, lookup reference and formula) from the child object's field. The child schema is the one the panel already loads, which the object-metadata endpoint serves in the session locale, so a heading translates the same way a master-detail grid's does.
  
  An authored `label` or `type` still wins, and a column whose field the child object does not declare renders as before. Nothing is added to the package entry: no export, prop, type member or language-pack key.
- 1e6d83b: Data-bound blocks title their "data source could not be resolved" panel in the page's language (objectui#12920, the family of objectui#12910). The panel shows when a block's `dataSource.view` names a view its object does not have. Each block's title now reads `@object-ui/i18n` through `useObjectTranslation`, with the `en` pack's value as the inline default, so a page with no `I18nProvider` draws the same English it drew before.
  
  - **Plugin blocks.** `object-calendar`, `object-chart`, `object-metric`, `object-pivot`, `detail-view`, `record:related_list`, `object-form`, `embeddable-form`, `object-master-detail-form`, `record:line_items`, `object-gantt`, `object-grid`, `object-kanban`, `list-view`, `object-map` and `object-timeline` read one `element.KIND.sourceUnresolved` key per block kind. `object-metric` reads `element.number.sourceUnresolved`, the key `element:number` already reads for the same sentence. The three forms share `element.form.sourceUnresolved`. `record:related_list`'s panel for a failed `parentDataSource` read reads `element.relatedList.parentUnreadable` ("This related list’s parent record could not be read").
  - **`@object-ui/react` panel defaults.** `ElementDataSourceErrorPanel` with no `title` reads `element.component.sourceUnresolved`, and `NoDataSourcePanel` with no `title` reads `element.component.noDataSource`. A passed `title` still wins, an empty string included. Props and markup do not change.
  
  Clause-②: yes
  
  The new keys in `@object-ui/i18n` widen its exported `TranslationKeys`. No prop, input or export of these packages changes.
- fb85637: A field group whose `visibleWhen` cannot be evaluated is now hidden, header and members, on the form and on the record detail page (objectui#13055).
  
  `@objectstack/spec` declares `ObjectFieldGroupSchema.visibleWhen` fail-closed: "the whole group (header included) is shown only when TRUE, else hidden (fail-closed)". Until now both surfaces failed open. A group whose predicate had a parse error, named an unknown field or root, or failed to evaluate was drawn in full, with only a console warning.
  
  - **Form.** Every layout now hides the group: simple, tabbed, split, drawer, modal, and the console's form page. This holds whether the group comes from the object's `fieldGroups` fallback or from a `{ group }` section reference. Members of a group hidden this way behave as they do under a FALSE predicate: their values still submit and their client-side validation is skipped.
  - **Record detail page.** `record:details` hides the group's section.
  - **Diagnostic.** The one-time warning still fires, and now names the default taken: `safe default (false)` and "the group is hidden".
  - **What stays fail-open.** An authored form-view section's own `visibleWhen` still faults open, as `FormSectionSchema.visibleWhen` declares. So do a field's own `visibleWhen`, `readonlyWhen` and `requiredWhen` (ADR-0137 D3), and every other predicate slot. A well-formed predicate gates exactly as before.
  
  How the direction reaches the renderer: a form-view section's predicate and a field group's predicate arrive at the form renderer in the same slot, a `section-divider` row's (or a tab's) `visibleWhen`. So the direction travels with the predicate. `@object-ui/types` declares one runtime hand-off key, `visibleWhenFault?: 'hidden' | 'shown'`, on `ObjectFormSection`, `FormField` (`section-divider` rows only) and `FormFieldTab`, and mirrors it on the zod faces. `deriveFieldGroupSections` stamps `'hidden'` beside a group's predicate. Every layout carries it next to `visibleWhen`, and the form renderer reads it as the fault fallback. Absent means today's fail-open. It is not an authoring key: the spec's strict `FormSectionSchema` refuses it in authored metadata.
- bc98626: A master-detail edit form now applies its line rules to the header record however late that record loads (objectui#13062).
  
  A line column's `readonlyWhen` / `requiredWhen` rule that reads `parent.*` was evaluated against a copy of the header form read from the page at mount and 120, 360 and 800 ms after it. When the header record loaded later than that, `parent` stayed empty. A stored paid invoice then opened with its `readonlyWhen: parent.status == 'paid'` line cells editable until the user changed a header field.
  
  The line grids now take the header's own record when the header's read returns, and the user's header edits apply over it as they are made. A status change still locks or unlocks the cells at once. The timers are gone. A create form starts from its prefilled values (`initialValues` / `initialData`).
  
  Nothing is added to the package entry: no export, prop or type member.
- 9eb1479: Keyboard access to the console: a "Skip to content" link, and record dialogs that open on their first field (objectui#13130).
  
  - **Skip to content.** The console shell's first Tab stop is now a "Skip to content" link. It stays out of sight until it is focused. Activating it moves focus to the element that holds the page, so the next Tab reaches the page's first control without walking the app bar and every sidebar entry. It moves focus without writing a hash into the URL. Its text is the new `console.skipToContent` key in all ten language packs.
  - **Create/Edit dialogs open on their first editable field.** `ModalForm`'s dialog opened with focus on its Close button (the master-detail dialog on one of its buttons), never on a field. Its body (the object schema, the record on edit, and the field widgets) loads after the dialog opens, so when the dialog took focus no field was there yet. While the body loads, the dialog now keeps focus on itself. When the fields arrive, focus moves to the first field that can be edited, skipping disabled and read-only ones. If the user has already moved focus to another control, focus stays there. This covers both of `ModalForm`'s dialogs: the flat form and the master-detail form.
  
  No export, prop or schema key is added.
- ab4e4d7: Record drawers open on their first field (objectui#13219), as record dialogs do since objectui#13130.
  
  `DrawerForm`'s panel opened with focus on its Close button (the master-detail drawer on its Cancel button), never on a field. The object schema, and on edit the record, are read after the drawer opens, so when the drawer took focus no field was there yet. While the body loads, the drawer now keeps focus on its own panel. When the fields arrive, focus moves to the first field that can be edited, skipping disabled and read-only ones. If the user has already moved focus to another control, focus stays there. This covers both of the drawer's bodies: the form and the master-detail form.
  
  No export, prop or schema key is added.
- a29f615: A record drawer stays open on its first open (objectui#13238). On the first open in a page session, the drawer's body is drawn for the first time once the record is read, and its field widgets' code is still loading, so that render waits. The drawer had no place of its own to wait, so the wait was handed to the page's: in the console, the whole page was replaced by the loading screen, and when it came back a `kind:'react'` page that hosted the drawer was rebuilt and lost its own state, closing the drawer it had opened a second or two earlier. The drawer now waits inside its own sheet, as the record dialog already does: the header stays, the body shows a placeholder until its fields can be drawn, focus stays in the sheet and moves to the first field when it lands, and the page behind is never hidden. Escape, the Close button and a click outside still close the drawer.
  
  Nothing is added to the package entry: no export, prop or type member.
- ff128e3: Opening a collapsed form section keeps keyboard focus on its header the first time too (objectui#13246).
  
  The first time a section opens, the widget code for its fields can still be loading. In the record dialog (`ModalForm`), that wait hid the whole dialog body, and the header the user had just pressed with it. The browser then dropped focus from the hidden header, and focus came back to the dialog itself, so the next Tab started again at the dialog's first field. The record drawer (`DrawerForm`) had no wait of its own: the same toggle hid everything under the host's nearest loading boundary, the drawer included. Later toggles were not affected, because the widget code was already loaded.
  
  Both forms now open and close a section as a React transition. While the section's widgets load, the form stays on screen as it was. The header keeps focus, the section opens when its fields can be drawn, and the next Tab reaches the section's first field. The dialog keeps its own loading placeholder for every other wait, such as the first draw of its body after the record loads.
  
  Nothing is added to the package entry: no export, prop or type member.
- Updated dependencies [18d7b48]
- Updated dependencies [172acc3]
- Updated dependencies [f0496bd]
- Updated dependencies [c4c506b]
- Updated dependencies [9db9ff3]
- Updated dependencies [c096f03]
- Updated dependencies [d92b2a1]
- Updated dependencies [92f4e2b]
- Updated dependencies [b10c68e]
- Updated dependencies [bdc9049]
- Updated dependencies [e8c0b96]
- Updated dependencies [b92329c]
- Updated dependencies [2e818d0]
- Updated dependencies [fd060f0]
- Updated dependencies [fd060f0]
- Updated dependencies [8b14aec]
- Updated dependencies [2abec3a]
- Updated dependencies [9dfaca6]
- Updated dependencies [c000398]
- Updated dependencies [73b5d77]
- Updated dependencies [7b17705]
- Updated dependencies [fc3c2cc]
- Updated dependencies [f9f4a62]
- Updated dependencies [848ba0e]
- Updated dependencies [57d82cb]
- Updated dependencies [de96f3d]
- Updated dependencies [9ca3cac]
- Updated dependencies [c910630]
- Updated dependencies [ce464d9]
- Updated dependencies [e6dcd85]
- Updated dependencies [96fcf30]
- Updated dependencies [7a2c60b]
- Updated dependencies [055d350]
- Updated dependencies [834c559]
- Updated dependencies [22b503c]
- Updated dependencies [9fc68aa]
- Updated dependencies [d50f724]
- Updated dependencies [17acfbb]
- Updated dependencies [6be0f7a]
- Updated dependencies [db4cb6b]
- Updated dependencies [89cc738]
- Updated dependencies [c0862c1]
- Updated dependencies [c0862c1]
- Updated dependencies [c0862c1]
- Updated dependencies [c0862c1]
- Updated dependencies [c0862c1]
- Updated dependencies [c0862c1]
- Updated dependencies [ded4494]
- Updated dependencies [d172f63]
- Updated dependencies [4c0de52]
- Updated dependencies [a80fef7]
- Updated dependencies [3bf8894]
- Updated dependencies [e06365c]
- Updated dependencies [3035948]
- Updated dependencies [1e1f09e]
- Updated dependencies [455c646]
- Updated dependencies [f34e877]
- Updated dependencies [f34e877]
- Updated dependencies [f34e877]
- Updated dependencies [9844bbf]
- Updated dependencies [cef0eee]
- Updated dependencies [7ebff39]
- Updated dependencies [054fd84]
- Updated dependencies [5275d1f]
- Updated dependencies [7241a81]
- Updated dependencies [74add0c]
- Updated dependencies [aaba865]
- Updated dependencies [f1781be]
- Updated dependencies [5ab2f19]
- Updated dependencies [fbad078]
- Updated dependencies [45d5853]
- Updated dependencies [4f4fc03]
- Updated dependencies [2312bd9]
- Updated dependencies [6d5eb34]
- Updated dependencies [c5406c2]
- Updated dependencies [c5406c2]
- Updated dependencies [d99b731]
- Updated dependencies [2571a3e]
- Updated dependencies [a368ccb]
- Updated dependencies [2a48bd4]
- Updated dependencies [8a55f0c]
- Updated dependencies [c7b30bd]
- Updated dependencies [20c6d35]
- Updated dependencies [417e245]
- Updated dependencies [69bca0a]
- Updated dependencies [023f00d]
- Updated dependencies [158c75d]
- Updated dependencies [7525045]
- Updated dependencies [5af42db]
- Updated dependencies [ce991bd]
- Updated dependencies [3c0f806]
- Updated dependencies [1071393]
- Updated dependencies [5f75cfa]
- Updated dependencies [29b9949]
- Updated dependencies [6757a93]
- Updated dependencies [b7cd5c8]
- Updated dependencies [5330038]
- Updated dependencies [2498a07]
- Updated dependencies [898bd2c]
- Updated dependencies [c9fc10b]
- Updated dependencies [dc6d28e]
- Updated dependencies [c0c2f79]
- Updated dependencies [0665c3b]
- Updated dependencies [d2500d8]
- Updated dependencies [e723f58]
- Updated dependencies [82bb1d5]
- Updated dependencies [f3d5408]
- Updated dependencies [b231607]
- Updated dependencies [b231607]
- Updated dependencies [466a219]
- Updated dependencies [466a219]
- Updated dependencies [6fb281d]
- Updated dependencies [54159d3]
- Updated dependencies [fa778e6]
- Updated dependencies [334f0cf]
- Updated dependencies [c08c933]
- Updated dependencies [92f979d]
- Updated dependencies [c4dd707]
- Updated dependencies [c4dd707]
- Updated dependencies [7578323]
- Updated dependencies [a491b64]
- Updated dependencies [38bb373]
- Updated dependencies [923504f]
- Updated dependencies [5b45c0d]
- Updated dependencies [923504f]
- Updated dependencies [5c2982a]
- Updated dependencies [97e7d4e]
- Updated dependencies [5d3f437]
- Updated dependencies [10aba37]
- Updated dependencies [5d3f437]
- Updated dependencies [51c661e]
- Updated dependencies [7af0ab3]
- Updated dependencies [b434f5f]
- Updated dependencies [9f282ef]
- Updated dependencies [fd4872f]
- Updated dependencies [f0532d8]
- Updated dependencies [cea429b]
- Updated dependencies [3092aca]
- Updated dependencies [82e5f53]
- Updated dependencies [d81e460]
- Updated dependencies [8106db1]
- Updated dependencies [068a540]
- Updated dependencies [ca45c6d]
- Updated dependencies [093d55b]
- Updated dependencies [b64fda3]
- Updated dependencies [a8051d6]
- Updated dependencies [72594f2]
- Updated dependencies [524136e]
- Updated dependencies [2b06a91]
- Updated dependencies [6f3299f]
- Updated dependencies [065a1cf]
- Updated dependencies [f2b17c6]
- Updated dependencies [52d6194]
- Updated dependencies [23bf859]
- Updated dependencies [1c72d77]
- Updated dependencies [789cb16]
- Updated dependencies [2b4d3f1]
- Updated dependencies [d75f212]
- Updated dependencies [37db09f]
- Updated dependencies [ff9df88]
- Updated dependencies [70e843f]
- Updated dependencies [caac3b2]
- Updated dependencies [a2225f9]
- Updated dependencies [5c4deb5]
- Updated dependencies [a8e5b73]
- Updated dependencies [d9d9d98]
- Updated dependencies [c950345]
- Updated dependencies [21f9577]
- Updated dependencies [044f231]
- Updated dependencies [f8267df]
- Updated dependencies [023087f]
- Updated dependencies [9b82ced]
- Updated dependencies [3821a3a]
- Updated dependencies [3eb3ec1]
- Updated dependencies [92c2a69]
- Updated dependencies [518a8e3]
- Updated dependencies [646caea]
- Updated dependencies [1ffd6a2]
- Updated dependencies [5f8ecf6]
- Updated dependencies [7d0c174]
- Updated dependencies [8ed7e5a]
- Updated dependencies [6c4d00d]
- Updated dependencies [db8ce2f]
- Updated dependencies [726d8c9]
- Updated dependencies [f0e760a]
- Updated dependencies [a5bb7ac]
- Updated dependencies [f78efdd]
- Updated dependencies [8a8bcf3]
- Updated dependencies [f74638c]
- Updated dependencies [278bc29]
- Updated dependencies [ef71a09]
- Updated dependencies [8614705]
- Updated dependencies [619e3f7]
- Updated dependencies [ca7a4c3]
- Updated dependencies [c9e6742]
- Updated dependencies [f62b6ff]
- Updated dependencies [608033b]
- Updated dependencies [c6b7d82]
- Updated dependencies [611566b]
- Updated dependencies [efa9cb4]
- Updated dependencies [d66d7e8]
- Updated dependencies [15d8ca6]
- Updated dependencies [378896d]
- Updated dependencies [9d857c9]
- Updated dependencies [670ea10]
- Updated dependencies [ff215d9]
- Updated dependencies [71243db]
- Updated dependencies [a8add5c]
- Updated dependencies [33ee9de]
- Updated dependencies [4839f5c]
- Updated dependencies [a23e804]
- Updated dependencies [c7462e7]
- Updated dependencies [36e2f7b]
- Updated dependencies [ac59073]
- Updated dependencies [44cb469]
- Updated dependencies [e058d76]
- Updated dependencies [c999d4c]
- Updated dependencies [8df2608]
- Updated dependencies [5483297]
- Updated dependencies [ed43c79]
- Updated dependencies [260ef71]
- Updated dependencies [655e897]
- Updated dependencies [655e897]
- Updated dependencies [020d178]
- Updated dependencies [8d80845]
- Updated dependencies [69a408f]
- Updated dependencies [d2b21a1]
- Updated dependencies [5ff64ef]
- Updated dependencies [64acb7e]
- Updated dependencies [4ff5b6b]
- Updated dependencies [473e5a0]
- Updated dependencies [b279016]
- Updated dependencies [bb6c38c]
- Updated dependencies [26323c4]
- Updated dependencies [9753811]
- Updated dependencies [2727527]
- Updated dependencies [3da39ae]
- Updated dependencies [bc281f4]
- Updated dependencies [d637be3]
- Updated dependencies [2cfdc99]
- Updated dependencies [2cfdc99]
- Updated dependencies [8523e81]
- Updated dependencies [1e6d83b]
- Updated dependencies [1e6d83b]
- Updated dependencies [32b492b]
- Updated dependencies [6058bf8]
- Updated dependencies [c219165]
- Updated dependencies [a7ae252]
- Updated dependencies [fb501bc]
- Updated dependencies [30083da]
- Updated dependencies [7f9cc37]
- Updated dependencies [b7fe09e]
- Updated dependencies [025130c]
- Updated dependencies [76f91f8]
- Updated dependencies [ea34d9b]
- Updated dependencies [8aa8e3e]
- Updated dependencies [024b7b6]
- Updated dependencies [cb80001]
- Updated dependencies [909c64e]
- Updated dependencies [9e7e1a5]
- Updated dependencies [2493e85]
- Updated dependencies [d0b9648]
- Updated dependencies [46dbf32]
- Updated dependencies [a928aaa]
- Updated dependencies [47508f3]
- Updated dependencies [61ed5ad]
- Updated dependencies [1b94d50]
- Updated dependencies [6f877f1]
- Updated dependencies [988aa9f]
- Updated dependencies [1ce0711]
- Updated dependencies [fb85637]
- Updated dependencies [9f1dd79]
- Updated dependencies [df71568]
- Updated dependencies [d11174a]
- Updated dependencies [2d8a8b7]
- Updated dependencies [cbac9d7]
- Updated dependencies [5129caa]
- Updated dependencies [9eb1479]
- Updated dependencies [74e37aa]
- Updated dependencies [961b69f]
- Updated dependencies [52907d7]
- Updated dependencies [f466b0a]
- Updated dependencies [673a71c]
- Updated dependencies [616df65]
- Updated dependencies [f48a4d5]
- Updated dependencies [58798ec]
- Updated dependencies [8803ca5]
- Updated dependencies [e70c21d]
- Updated dependencies [4b92c5a]
- Updated dependencies [06be396]
- Updated dependencies [3650d94]
- Updated dependencies [7c05f21]
- Updated dependencies [8cd4db4]
- Updated dependencies [daeb77f]
- Updated dependencies [eb4552e]
- Updated dependencies [3c3115e]
- Updated dependencies [55e90fd]
- Updated dependencies [9b75509]
- Updated dependencies [b13ea3c]
- Updated dependencies [d7e9e9a]
- Updated dependencies [cf62edf]
- Updated dependencies [0253416]
- Updated dependencies [5d77c09]
- Updated dependencies [3fd8625]
- Updated dependencies [1473757]
- Updated dependencies [d73d987]
- Updated dependencies [12ff256]
- Updated dependencies [35a2b59]
- Updated dependencies [26b0bd2]
- Updated dependencies [26b0bd2]
- Updated dependencies [d328698]
- Updated dependencies [d328698]
- Updated dependencies [d328698]
- Updated dependencies [b4e0787]
- Updated dependencies [53ee2f8]
- Updated dependencies [088e0f7]
- Updated dependencies [78b07f4]
- Updated dependencies [0df67f2]
- Updated dependencies [f962cdc]
- Updated dependencies [b403bb3]
- Updated dependencies [8a25fee]
- Updated dependencies [4016370]
- Updated dependencies [12dc7b4]
  - @object-ui/types@18.0.0
  - @object-ui/components@18.0.0
  - @object-ui/core@18.0.0
  - @object-ui/i18n@18.0.0
  - @object-ui/react@18.0.0
  - @object-ui/fields@18.0.0
  - @object-ui/permissions@18.0.0

## 17.7.0

### Minor Changes

- e686f4d: A record form can no longer be saved while an upload is still in flight (objectui#10166).
  
  A `file` / `image` value only becomes its fileId once the presigned upload settles. Until
  now a record form had no notion of upload state at all, so a Save pressed during that
  window wrote the record WITHOUT the attachment — and reported success. The user picked the
  file, saw it listed and saved; there was no error, no warning, and the record looked saved.
  Whoever noticed did so later, looking at a record that should have a file and does not.
  
  `onUploadingChange` (ADR-0059) already carried the signal, and had exactly one consumer,
  `ActionParamDialog`. It could not have a second: that prop is per-widget, and a record form
  hands a `fields` array to the `form` node renderer and never touches a widget, so there is
  no point in the chain where it can attach a callback — and its upload controls can sit
  inside a section, a tab or a line-items subform.
  
  `@object-ui/fields` therefore publishes the AGGREGATION beside the prop: `useUploadingScope`
  (the host's "is anything below me uploading") and `UploadingScopeProvider`.
  `useUploadingSignal` — also exported now, for widgets authored outside this repo — feeds
  both sinks from the one call it already made, so the per-widget prop and the scope cannot
  disagree, and a host that mounts no provider is unaffected. A widget that unmounts
  mid-upload releases its slot, so a collapsing section cannot wedge Save shut.
  
  Nesting CHAINS rather than shadows: an inner scope gates its own Save AND reports itself to
  the scope above. The direction is forced by `MasterDetailForm`, whose Save persists parent
  and children in one batch while its rows are edited by nested `ObjectForm`s — a gate that
  saw only the parent's uploads would refuse nothing while a child's attachment was in flight
  and would still read as coverage.
  
  Every submit owner in `@object-ui/plugin-form` is gated: `ObjectForm`, `ModalForm`,
  `DrawerForm`, `SplitForm`, `TabbedForm`, `WizardForm`, `MasterDetailForm`, and
  `EmbeddableForm` through the `ObjectForm` it hosts. While an upload is in flight each
  refuses the submit (which is also the keyboard-submit guard), labels Save "Uploading…", and
  renders the reason as a sentence — `form.uploadInFlight`, new in all ten locale packs. The
  hosts that own their Save button — `ModalForm`, `DrawerForm`, `MasterDetailForm`, and
  `WizardForm`'s final step — disable it as well; the flat `ObjectForm`, `SplitForm` and
  `TabbedForm` paths submit through the `form` node renderer in `@object-ui/components`, which
  exposes no per-button disable, so there the refusal plus the label and the notice are what
  the user meets.
  
  `WizardForm` is gated on its FINAL commit only. Moving between steps writes nothing, so
  `Next` is deliberately untouched — but note that leaving a step unmounts its widgets, so an
  upload in flight is released by the unmount and its value never reaches the record. That
  loss predates this change and is not addressed by it.
- d5cb261: fix(plugin-form): `customFields` members render inside explicit `sections` on the drawer, modal, tabbed, wizard and split arms
  
  The registered description of `object-form.customFields` is one sentence for
  every `formType`: "Field definitions merged over the set generated from object
  metadata." With explicit `sections`, an `object-form` with `formType: 'drawer'`,
  `'modal'`, `'tabbed'`, `'wizard'` or `'split'` (and a `DrawerForm`, `ModalForm`,
  `TabbedForm`, `WizardForm` or `SplitForm` mounted directly) built every field a
  section names from the object schema alone, so a member naming that field was
  dropped: its label, its `required` and the rest of its definition never reached
  the form. The default arm already drew the member.
  
  Those five arms now take a section field's definition from the member naming
  it, through the same lookup the default arm's merge uses; a field no member
  names is built from the object schema as before. This holds for a bare field
  name and for a spec `{ field }` entry, whose own overrides still apply on top
  of the member. Over a member, the widget changes only when the entry restates
  `type`. A section naming a field that only a member supplies now renders that
  member, where it used to render a plain text input labelled with the field
  name. A member that no section lists is still not drawn when `sections` are
  given, as on the default arm. `TabbedFormSchema`, `WizardFormSchema` and
  `SplitFormSchema` now declare `customFields`, as `DrawerFormSchema` and
  `ModalFormSchema` already did.
  
  Unchanged: the rules for what a section entry may override, which still differ
  between the default arm and the other five.
- 37140f4: refactor(plugin-form)!: retire the `form-analytics` node type key (objectui#10859, batch 8 phase 2b)
  
  **BREAKING (authoring):** the plugin no longer registers `form-analytics` (and with it `plugin-form:form-analytics`). `objectui validate` refused a `form-analytics` node at `type`, and nothing in this repository, its examples or objectstack authored it. A node authored `type: "form-analytics"` now renders the "Unknown component type" panel. `FormAnalytics` stays a named export.
  
  Migration:
  
  - `{ "type": "form-analytics", "formId": …, "formTitle": …, "metrics": … }` → mount `FormAnalytics` directly with the same three props.
  
  **Clause-②: yes** — a registration leaves the runtime (narrowing), released as `minor` with this banner.
- 8aa68b1: A master-detail form whose `title`, `submitText` or `cancelText` is a per-locale map now shows the viewer's language instead of crashing or toasting "[object Object] saved" (objectui#10935).
  
  **What it was.** `@objectstack/spec` types these three members of `object-master-detail-form` as `I18nLabel`, a plain string or an inline per-locale map such as `{ en: 'Purchase order', 'zh-CN': '采购单' }`, and objectui's validator accepts such a map in the node's `properties` (objectui#10927). `MasterDetailForm` read all three raw. `submitText` and `cancelText` are Button children, so a map threw "Objects are not valid as a React child" and took the form down. A map `title` went into the built-in edit-save toast as "[object Object] saved".
  
  **What changed, in observable terms.**
  
  - Each of the three is resolved with `pickLocalized` against the active UI language (`useObjectTranslation().language`), the source `ObjectMetricWidget` resolves its own `I18nLabel` members against. A map shows the entry for the viewer's language, then falls back the way `pickLocalized` does.
  - A plain string renders exactly as authored.
  - With nothing authored, this change leaves the defaults as they were: 'Create' or 'Save' on the Save button, 'Cancel' on the Cancel button, and 'Created' or 'Saved' in the built-in save toast. objectui#11039 moves those defaults, and the " saved" the toast puts after an authored `title`, into the locale packs, so they follow the session language.
  - On the two buttons, an authored empty string, or a map with no string entry, now shows the default. An authored empty string used to render an empty button; a map with no string entry used to throw as a React child.
  - The parent `ObjectForm` is handed the resolved `title` string, the `string` its `ObjectFormSchema.title` declares.
  - The block's registration declares both arms for the three keys, `type: ['string', 'object']`, with descriptions that teach the per-locale map. The manifest built from `ComponentRegistry.getPublicConfigs()` therefore no longer makes `validateTree` report `type-mismatch` on a locale map for these keys. A value that matches neither arm, such as a number, is still reported.
  
  **Types.** `MasterDetailFormSchema.title`, `.submitText` and `.cancelText` widen from `string` to `I18nLabel` (from `@object-ui/types`), matching the spec row. Code that writes these members compiles unchanged. Code that reads one of them and uses it as a `string` no longer compiles: resolve it first, for example with `pickLocalized` from `@object-ui/i18n`.
  
  **Clause-②: yes** — three members of `MasterDetailFormSchema`, which the package entry exports, widen from `string` to `I18nLabel`, and the registration's `inputs` for the same three keys widen from `'string'` to `['string', 'object']`. Nothing that was accepted before is refused now.
- 19f484f: `FormulaFieldMetadata` declares `@objectstack/spec`'s `expression` in place of `formula`, and three readers of a lookup's display pointer read the spec's `displayField` alone (objectui#11070, round 6). Both retired spellings go at once, with no alias.
  
  - **Types.** `FormulaFieldMetadata.formula` is removed. `FormulaFieldMetadata.expression` is `FieldSchema`'s `expression` by reference: a CEL source string, or the spec's `{ dialect, source, … }` envelope. Nothing in ObjectUI read the removed member through the type. `FieldSchema` refuses `formula` by name on every field type, with a rename hint to `expression`.
  - **Form payloads.** `sanitizeFormData` (`@object-ui/plugin-form`) no longer treats a `formula` key as a "computed" flag. Every `type: 'formula'` field is still dropped from the payload by its type, as before. Only a field of some other type that carries `formula` changes: its value is now sent like any writable field's. The spec refuses such a definition at publish, so a served one cannot carry it.
  - **Display pointer.** `deriveColumns` and `hydrateColumns` (`@object-ui/plugin-form`, the master-detail grid columns), `ObjectChart`'s group-by labels (`@object-ui/plugin-charts`) and the action-param resolver (`@object-ui/app-shell`) read `displayField`, then `reference_field`. None of them reads `display_field` any more.
  - **A fix for spec-spelled lookups in master-detail grids.** `deriveColumns` and `hydrateColumns` read `display_field || reference_field` before, with no `displayField` leg. A lookup that declared only `displayField`, which is the spec's spelling, got no display pointer on its grid column. It now gets one.
  
  A definition served through `ObjectStackAdapter.getObjectSchema` or `MetadataProvider` loses nothing: the ingestion pass (objectui#7650) stamps a stored `display_field` onto `displayField` before any of these readers sees it. Measured with a lookup carrying `display_field: 'title'` served through `ObjectStackAdapter.getObjectSchema`: the master-detail column (`deriveColumns` and `hydrateColumns`), the chart's axis label and the action param all resolve the `title` column before and after this change.
  
  ## ⚠️ BREAKING, priced as minor under the fixed group's version policy
  
  TypeScript that writes `formula` on a `FormulaFieldMetadata` no longer compiles (an excess-property error naming the key). Rename it to `expression` and write the formula in CEL against the record, for example `record.quantity * record.unit_price`.
  
  At runtime, a lookup whose display pointer is spelled only `display_field` loses it wherever the ingestion pass does not run first. Measured before and after this change, on a lookup with `display_field: 'title'` handed to the readers directly:
  
  - **`deriveColumns` / `hydrateColumns` with a `childSchema` that did not come through the ingestion pass** (an external caller, or a master-detail form whose `DataSource` is not `ObjectStackAdapter`): the column's `displayField` was `title`. It is now absent.
  - **`ObjectChart` on a `DataSource` other than `ObjectStackAdapter`**, grouped by that lookup: the axis label came from the `title` column. It now comes from the `name` column, the generic fallback.
  - **The action-param resolver, when a host passes its own unfolded `objects`** (for example through `RecordDetailView`'s `objects` prop): the lookup param's `displayField` was `title`. It is now absent.
  
  The same lookups spelled `displayField` resolve the `title` column in all three after this change. Before it, the chart and the action param already did, and the master-detail columns did not (the fix above).
  
  **Fix:** spell the pointer `displayField`, or serve the definition through `ObjectStackAdapter`.
- 0a3e540: The grid field's `sort_field` is declared, and a master-detail detail's sort field is derived only (objectui#11070, round 9).
  
  `GridField` stamps each row with its index in the field `sort_field` names, on every change, so the order a drag-reorder leaves is saved with the rows. It read that key while no face declared it. Its one producer is `MasterDetailForm`, which hands the grid the sort field `deriveDetail` picks from the child object: the first of its fields named `position`, `sort_order`, `sequence`, `line_no`, `line_number` or `sort`. A detail could also override that pick with an authored `sortField`, which nothing wrote in either repository and no spec key carries.
  
  - **`sort_field` is declared (`@object-ui/types`).** `GridFieldMetadata` declares `sort_field?: string`, documented as the CHILD field stamped with each row's index. `GridField` now reads its config as `GridFieldMetadata` alone, so every key it reads is declared there (`@object-ui/fields`; no runtime change).
  - **The authored override is retired (`@object-ui/plugin-form`).** `MasterDetailDetailConfig` no longer has a `sortField` member, and `MasterDetailForm` no longer reads one. The sort field the grid receives is the derived one, carried on the form's internal per-detail state.
  
  **Clause-②: yes (narrowing).** The published `GridFieldMetadata` face widens by one optional member. The published `MasterDetailDetailConfig` face narrows by one member, and what `MasterDetailForm` honours narrows with it.
  
  ## ⚠️ BREAKING, priced as minor under the fixed group's version policy
  
  - **TypeScript.** A `MasterDetailDetailConfig` literal that writes `sortField` is a compile error. Fix: delete it. The sort field comes from the child object; name the child's position field `position` (or another of the names above) so the derivation finds it.
  - **Rendering.** A detail written with `sortField` (through a cast, or in a document the compiler never saw) renders as if the key were absent. On a detail the form derives, the grid stamps the child's sort-named field; on a fully configured detail (relationship field set and every column typed), which loads no child schema, the grid stamps none.
- f61dab1: `reference` is now the only spelling ObjectUI writes or reads for a relational field's target object (objectui#11070, round 4, under the objectui#6837 ruling: 「objectui不是前端的项目吗？后端的元数据只要对，前端按协议执行就行了呀」).
  
  - **Types.** `LookupFieldMetadata`, `MasterDetailFieldMetadata` and `DetailViewField` (with its zod mirror `DetailViewFieldSchema`) declare `reference` and no longer declare `reference_to`. On the two field metadata types the member is typed by reference to `@objectstack/spec`'s `FieldSchema.reference`. `@object-ui/plugin-form`'s `FieldDefaultsSchemaLike` drops its `reference_to` member the same way.
  - **Readers.** `LookupField`, `UserField`, `LookupCellRenderer`, `UserCellRenderer`, the inline editor's reference fallback, the form's `current_user` seeding and the inline-subform parent lookup read `reference` alone.
  - **Emitters.** Every in-repo producer that builds a field definition or a widget `field` prop writes `reference`: the action-param dialog (`paramToField`), the bulk-action dialog, the record detail page, drawer, footer, related list and synthesised page, the gallery card, the form's section-field override and the flow designer's reference picker. The grid's and the dashboard's relational copy sets carry `reference` and no longer copy `reference_to`.
  - **Ingestion.** `normalizeFieldReferenceKeys` (behind `ObjectStackAdapter.getObjectSchema` and `MetadataProvider`) still folds a legacy `reference_to` / `referenceTo` onto `reference` when `reference` is absent, and still warns in dev. It no longer stamps `reference_to` onto every relational definition, and it still never drops or overwrites a key.
  
  `@objectstack/spec`'s `FieldSchema` refuses `reference_to` by name, and objectstack#13847 rewrites stored ones on the serve path and in `os migrate meta`, so a definition served by an ObjectStack backend is unaffected.
  
  ## ⚠️ BREAKING for a host that hands `reference_to` to the widgets directly
  
  The type change is a compile error for TypeScript that writes `reference_to` on `LookupFieldMetadata`, `MasterDetailFieldMetadata` or `DetailViewField`: rename it to `reference`.
  
  At runtime the break reaches exactly one kind of host: one that serves object definitions spelling the target only as `reference_to` through a `DataSource` other than `ObjectStackAdapter`, or that passes such a definition straight into `LookupField`, `UserField` or a cell renderer. Those definitions never pass the ingestion fold. Measured with an object-bound lookup field on `ObjectForm` and a lookup column on `ObjectGrid`, both fed by a hand-written `DataSource` whose `getObjectSchema` returns `{ type: 'lookup', reference_to: 'account' }`:
  
  - before this change, opening the picker queried `account` and the cell resolved the record's name;
  - after it, the picker has no object to query (no `find` call is made) and the cell shows the raw id beside the unresolved-reference marker.
  
  The same definition served through `ObjectStackAdapter.getObjectSchema` still works, before and after: the fold adds `reference`, the picker queries `account`, the cell resolves the name, and the dev warning names the field. **Fix:** spell the target `reference` in the definition your `DataSource` serves.
  
  ⚠️ **Dated note, 2026-09-30 — the break reaches more than the paragraph above states — objectui#11070.** Two corrections from the contract review of this change, appended rather than edited in; neither changes what ships.
  
  - "The break reaches exactly one kind of host" above is too narrow. Host code that read `reference_to` off a definition after ingestion — from `ObjectStackAdapter.getObjectSchema()` or `useMetadata().objects` — also loses that key, because the ingestion pass no longer stamps it (the **Ingestion** bullet above states the fact, and `reference_to` was never a declared member of those definitions). **Fix:** read `reference`.
  - The measured break above is a `lookup` field's. A `user` field handed a `reference_to`-only definition directly does not end at "no query": `UserField` falls back to `sys_user`, so its picker queries `sys_user` rather than the object `reference_to` named. **Fix:** spell the target `reference` there too.
  
  The text above is kept as the reading of this change.
- dd5ff19: The text-family field types and every length reader use `@objectstack/spec`'s own `minLength` / `maxLength`, and the snake_case `min_length` / `max_length` are retired at once, with no alias (objectui#11070, the text-family round). Two switches nothing read, `auto_compute` and `auto_update`, are retired too.
  
  - **Types.** `TextFieldMetadata` and `TextareaFieldMetadata` declare `minLength` and `maxLength`; `MarkdownFieldMetadata`, `HtmlFieldMetadata`, `RichtextFieldMetadata`, `EmailFieldMetadata` and `UrlFieldMetadata` declare `maxLength`. Each is `FieldSchema`'s member by reference, and each replaces the snake_case member the type declared before. `FormulaFieldMetadata.auto_compute` and `SummaryFieldMetadata.auto_update` are removed: nothing in ObjectUI read either.
  - **Readers.** The form renderer's built-in `input`, `textarea` and fallback branches, the form's validation rules (`buildValidationRules`), `TextAreaField`, `RichTextField`, `EmbeddableForm`'s default long-text cap and `ObjectForm`'s length forwarding read `maxLength` / `minLength` alone. The built-in branches no longer strip a `max_length` key off the element: nothing reads it, so it is treated like any other undeclared key.
  - **Dashboard.** `ObjectDataTable` and `RecordDetailDrawer` no longer copy a lookup's `display_field` onto their internal cell meta. The lookup cell has read the display pointer as `displayField` since objectui#7155, so nothing changes on screen.
  
  `FieldSchema` refuses `min_length`, `max_length`, `auto_compute` and `auto_update` by name, so no spec-compliant producer writes them. A definition served through `ObjectStackAdapter.getObjectSchema` or `MetadataProvider` is unaffected even if it was stored with a snake_case length: the ingestion pass folds `max_length` / `min_length` onto `maxLength` / `minLength` before any reader sees it. Measured with an object-bound `textarea` field declaring `max_length: 111` on `ObjectForm`, served through `ObjectStackAdapter`: the editor has `maxlength="111"` and a `0/111` counter before and after this change.
  
  ## ⚠️ BREAKING, priced as minor under the fixed group's version policy
  
  The type change is a compile error for TypeScript that writes `min_length`, `max_length`, `auto_compute` or `auto_update` on one of these types (an excess-property error naming the key). Rename the first two to `minLength` / `maxLength`, and delete the other two.
  
  At runtime, a length spelled only `max_length` or `min_length` now applies nowhere the ingestion fold does not run first. Measured before and after this change:
  
  - **A hand-authored `form` document handed straight to the renderer.** A built-in `input` field with `max_length: 5` and a `textarea` field with `max_length: 7` rendered `maxlength="5"` and `maxlength="7"`. They now render no `maxlength`, and the element carries `max_length` as an inert attribute, as it would any key the renderer does not read. The same fields spelled `maxLength` render identically before and after.
  - **An object definition served to `ObjectForm` by a `DataSource` other than `ObjectStackAdapter`.** A `textarea` field with `max_length: 111` had `maxlength="111"` and a `0/111` counter; it now has neither. The same field spelled `maxLength` is unchanged.
  - **Submit-time validation.** `buildValidationRules` on a field carrying only `max_length: 9` / `min_length: 2` produced `maxLength` and `minLength` rules; it now produces no rules.
  - **`EmbeddableForm`.** A custom `textarea` field carrying `max_length: 40` used to opt out of the default cap and got no `maxLength`; it now gets the 5000-character long-text default.
  
  **Fix:** spell the bounds `maxLength` / `minLength`.
- 17dc167: `object-form.layout` publishes only `vertical` and `horizontal`. This is objectui#11168 slice 3 and delivers objectui#7759 group C. `@objectstack/spec` 17.5.0 retired `inline` and `grid` from the form layout enum (objectstack#20221). The authored `object-form` arm, which reads the spec row by reference, already refused both. The registration still published them, so the page validator passed values `objectui validate` refuses.
  
  ⚠️ This narrows a published input. Measured through the real `SchemaRenderer` before the change, `inline` and `grid` rendered byte-identical to `vertical` on the simple, tabbed, wizard and split layouts. Nothing that rendered is lost. A stored document carrying either value is refused at authoring; write `vertical` (the default) or `horizontal`. The fixed group ships the change as `minor`.
  
  The fold that mapped `inline` / `grid` to `vertical` is retired with them, in `ObjectForm` (simple, drawer and modal routes), `DrawerForm` and `ModalForm`. `layout` now passes through unfolded, and an absent `layout` still draws as `vertical`.
- 072b7e8: `record:line_items` now publishes every key of its `@objectstack/spec` 17.6.0
  row (objectui#11536). Each key was decided by measuring it through
  `SchemaRenderer` and the block's registration, per the objectui#11111 ruling:
  declare what the panel honours, leave out what it does not. All ten keys the
  row added over the registration move the panel, so all ten are declared.
  
  Newly published, so the SDUI manifest, the JSX intrinsics and the page
  validator accept them instead of reporting `unknown-prop`:
  
  - `parentId` and `recordId`: the parent record whose lines are loaded and
    saved. `parentId` outranks `recordId`, and both outrank the record the page
    shows.
  - `parentObject`: the parent object the line total is written to on Save,
    together with `totalField`. It outranks the object of the record the page
    shows.
  - `title`: the panel heading, a plain string.
  - `readonly`: lines are shown without editing (no Save, no row actions).
  - `minRows` / `maxRows`: Remove row is disabled at the floor; Add line and
    Duplicate row are disabled at the cap.
  - `filter`, `sort` and `limit`: the additional criteria (AND-combined behind
    the parent relationship, never replacing it), the load order and the row
    cap (default 500), each read as a top-level key as well as through a
    `dataSource` binding.
  
  Nothing changes at runtime: the panel already read every one of these keys.
- 9c74902: Retire the form-view section `className` / `gridClassName` reads (objectstack#13626,
  maintainer ruling 2026-09-01, director decision batch C).
  
  **Breaking, deliberately.** A `className` or `gridClassName` authored on a form-view
  section no longer has any effect. Before this change an authored `gridClassName`
  reached the section's field-grid `<div>` and an authored `className` reached the
  section wrapper / divider header; both are now dropped at the renderer.
  
  The two keys sit on the SDUI-only side of the authorable boundary: `@objectstack/spec`
  deliberately does not declare either on the form-view/section surface (its
  `component.zod.ts` says so in as many words) and the authorable-surface ledger carries
  no entry for them. The renderer nevertheless reached them off the parsed view through
  `as any` at seven sites — the boundary declared on one side and crossed on the other,
  with the two repos each deliberate and in opposite directions.
  
  Declaring the keys instead was weighed and **not** adopted: it would formally invite
  free Tailwind strings into authored metadata, the exact class the boundary exists to
  keep out — and per ADR-0065 / ADR-0080 (rev. 2026-06-30) utility classNames in runtime
  metadata are never scanned by the build-time Tailwind, so they silently produce no CSS
  anyway. Declaring them would have published a styling surface whose most obvious use
  does nothing. If per-view styling becomes a real product need it gets an explicit
  controlled token surface, not two leaked keys.
  
  **Migration.** Nothing in the measured corpora has to change. A census across the
  objectstack corpus, this repo's corpus, and the hotcrm application found **zero**
  authored uses of either key on a form-view section (201 authored section nodes reached,
  0 carrying either key). If you author them in your own metadata, move the styling to
  the host application's own CSS, or to the form ROOT `className` — which is a different
  key on a different node and is **unaffected** by this change.
  
  Six sites in `ObjectForm` (the tabbed / wizard / split / drawer / modal section maps and
  the stacked section-divider) and one in `DrawerForm` (its own divider) stop copying the
  keys. The omission is pinned behaviourally across all seven arms rather than by a source
  grep, because `ObjectFormSection` still declares both keys — so a later uncast
  `className: s.className` would type-check and silently restore consumption.
- 636b236: `navigateOnSuccess` is relative-only, escapes the interpolated id, and is deprecated in favour of `submitBehavior`
  
  The url contract for this key was undeclared: it was same-origin-guarded (so a same-origin
  ABSOLUTE value was accepted), it interpolated `{id}` / `{recordId}` without escaping the
  substituted value, and nothing said which of those was intended. The maintainer ruled it on
  2026-08-17: `navigateOnSuccess` is the pre-ruling ancestor of the `submitBehavior` family
  rather than a second dialect, so as a compat alias it runs under the semantics
  objectstack#7496 ruled for that family.
  
  **Relative paths only.** A same-origin absolute such as `https://own-host/record/{id}` is
  now refused like any other out-of-contract value, rather than accepted and navigated at
  browser level. The destination is authored metadata, which is exactly where an address
  somebody else chose gets copied in. Cross-origin and protocol-relative values were already
  refused and still are; every relative shape that worked before still works.
  
  **The interpolated id is URL-escaped.** `/r/{id}` with an id of `a/b c` resolved to
  `/r/a/b c`, silently growing a path segment, and a template of `{id}` let the id become the
  whole destination. The substituted value now goes through `encodeURIComponent`, so a token
  is a value in the path and never a way to add path structure. The template is the author's
  and is untouched — only the id, which is data read off the written record, is escaped.
  
  Both halves are needed and neither implies the other: relative-only is a rule about where a
  destination starts, so it cannot see structure injected further along; escaping runs only on
  the substituted value, so it cannot see an absolute the author wrote out.
  
  This can only narrow what is reachable. Every destination the key now accepts is a relative
  reference, and a relative reference cannot carry an authority, so it was already accepted by
  the same-origin guard this replaces — no value that was refused is now followed. With every
  accepted destination relative, the browser-level `window.location.assign` fallback at both
  call sites became unreachable and was removed; an accepted destination goes to the injected
  navigation seam, and the absent-seam fallback inside the shared hook is unchanged.
  
  **Deprecation.** `navigateOnSuccess` is marked `@deprecated` in favour of `submitBehavior`,
  which already takes precedence over it and carries the richer `{{record.field_name}}`
  interpolation. The `{id}` / `{recordId}` dialect keeps working for forms that already
  declare it — the ruling converges the documentation and the semantics, not the spelling.
- 7a72422: Publish the create-payload rule from `@object-ui/plugin-form`'s entry, so a
  second form renderer can call it instead of composing it by hand
  (objectui#6059).
  
  Newly importable from `@object-ui/plugin-form` — two functions, nothing else:
  
  ```typescript
  import { omitServerResolvedDefaults, isRequiredInForm } from '@object-ui/plugin-form';
  ```
  
  - `omitServerResolvedDefaults(values, objectSchema)` — drop the keys a CREATE
    payload must leave to the producer: a field whose declared `defaultValue` is a
    runtime instruction (`NOW()` / `current_user`, or a CEL envelope) and whose
    submitted value is empty. `ObjectQL.applyFieldDefaults` resolves a declaration
    only for a field that arrives absent or null, so submitting a blank stores
    `''` and silently defeats it. **Create-only** — the caller keeps the mode gate.
  - `isRequiredInForm(field, isCreateForm)` — the `required` a form should
    enforce, given the mode. Published as the pair's other half on purpose:
    excusing a server-owned field from `required` and then submitting the key
    anyway is not half a fix, it is no fix.
  
  Both are pure functions over plain data (no React, no registry). The rest of
  `schemaDefaults.ts` — `seedCreateValues`, `schemaDefaultValues`,
  `isSeedableDefault`, `isCreateFormMode`, `SeedContext` — stays module-private,
  and `isRuntimeDefault` stays `@object-ui/core`'s to publish.
  
  No behaviour change. The console's `FormPage` now calls the published helper
  instead of composing `isRuntimeDefault` + `isMissingForRequired` locally; its
  create payload is decided identically before and after, pinned against the
  deleted implementation over the full matrix of default shapes, value spellings
  and both modes.
- 5173a5e: ⚠️ **Behaviour change: `current_user` predicates that have been doing nothing on
  the console form routes and in the wizard's submit gate now TAKE EFFECT.** Read
  this before upgrading if any of your form metadata gates on the session user.
  
  objectui#6010 bound the host predicate scope on the five authored-predicate call
  sites in the components form renderer, so `current_user` (plus the ADR-0068
  `user` / `ctx.user` / `os.user` aliases) resolves on `visibleWhen` / `visibleOn`
  there. Two other authored-predicate evaluators were still passing `undefined`
  for that argument, so the same authored text meant two different things
  depending on which surface opened the form (objectui#6110):
  
  - **`apps/console`'s form renderer**, on the authed internal route
    `/forms/:name`. The internal route is a runtime record surface by ADR-0089
    D1's own words (*"runtime record surfaces bind `record` + `current_user`"*),
    and its `visibleWhen` metadata is the same `*.view.ts` FormView the
    object-view chain renders — so a role gate authored once behaved differently
    depending on which route opened the form.
  - **`WizardForm`'s submit-time required re-check** (`missingRequiredByStep`),
    the gate that re-checks the whole declared field set at final submit because
    `allowSkip` can jump past a step. Its docstring promises *"the same verdict
    from all three rather than a second, divergent dialect"*, and since #6010 it
    was the divergent one.
  
  **Why nobody noticed, and why the fix is felt as a change.** `visibleWhen` fails
  OPEN: a field on screen is what you get when the predicate resolves TRUE, when
  the scope was never bound so the predicate faulted, *and* when the predicate is
  broken. Those worlds were indistinguishable, so an app that authored a
  `current_user` gate saw the field render and had no way to tell the rule was
  inert. After this change the predicate is evaluated for real, and fields and
  sections that have always been visible will disappear for the users the rule
  excludes. `requiredWhen` fails the other way (CLOSED), so a `current_user`
  requiredWhen that has been silently not applying will now start holding submits.
  
  In the wizard the change is a fix in the user's favour as well: a required field
  the wizard HID from this user was still counted as visible by the submit gate,
  so the submit was refused on a control the submitter could neither see nor fill
  in.
  
  **Before upgrading**, audit any `visibleWhen` / `visibleOn` / `requiredWhen` in
  your form-view and object metadata that names `current_user`, and confirm each
  predicate says what you actually want evaluated against `record` +
  `current_user`.
  
  **The public anonymous form `/f/:slug` is deliberately unchanged.** It is
  mounted outside `ProtectedRoute` so an anonymous visitor can submit it, there is
  no authenticated principal, and no provider is mounted above it — so its scope
  is empty and a `current_user` predicate authored on a public form still faults
  and still fails open, exactly as before. Nothing new is declared to say so: the
  two routes are told apart by which component mounts them.
  
  `@object-ui/app-shell` exports `buildExpressionUser`, the `ExpressionProvider`
  user normalisation, so every console surface that mounts the provider publishes
  the same `current_user` shape rather than re-deriving it.
- 971d387: ⚠️ **Behaviour change: an authored `FormSection.visibleWhen` that has been doing nothing
  will now START HIDING SECTIONS.** Read this before upgrading if any of your metadata
  authors a section predicate.
  
  `@objectstack/spec` declares `FormSection.visibleWhen` and this repo's spec bridge maps it
  through, but every plugin-form layout renders a section header as a virtual
  `section-divider` pseudo-field and none of them copied the predicate onto it. On the
  object-view chain — the create/edit modal, the drawer, the split form, and the full-page
  record form — the key was declared, mapped, carried, and then dropped one hop before
  anything could evaluate it. The section rendered unconditionally, with no diagnostic
  (objectui#6111).
  
  **Why nobody noticed, and why the fix is felt as a regression.** `visibleWhen` fails OPEN:
  a section that renders is what you get when the predicate resolves TRUE, when the predicate
  never arrives, *and* when the predicate faults. Those three worlds were indistinguishable,
  so an app that authored a section predicate saw its section render and had no way to tell
  that the rule was inert. Every such app has been running with the rule switched off, and
  some will have been authored — or simply grown used to — that state. After this change the
  predicate is evaluated for real, and sections that have always been visible will disappear
  for the users the rule excludes.
  
  This is the intended ADR-0089 contract being delivered, not a new capability: the key was
  already declared, already documented, and already honoured by the console form renderer.
  The object-view chain was the one that silently ignored it.
  
  **Before upgrading**, audit any `sections[].visibleWhen` in your form-view metadata and
  confirm each predicate says what you actually want, evaluated against `record` +
  `current_user`. A predicate that was written speculatively, or left behind after a rework,
  now takes effect.
  
  **Measured scope of the hide.** The predicate gates the section's HEADER row. The renderer
  treats `section-divider` as presentational and holds no association between it and the
  fields that follow it, so a false predicate removes the heading and the section's fields
  keep rendering. The console renderer (`apps/console`) drops the whole `<section>`, fields
  included. That divergence is real, is pinned honestly by this change's tests rather than
  implied away, and is filed separately — it needs a renderer-side grouping contract, not
  another line in a layout.
  
  Two hops were dropping the key and both are repaired: `ObjectForm` rebuilds each section
  key by key when it delegates to Split/Drawer/Modal (and `ModalForm`'s own `groups` map does
  it again), so a key those maps did not copy never reached the layout at all; and the six
  `section-divider` synthesis sites across the four layout files.
  
  `@object-ui/types` gains the matching `ObjectFormSection.visibleWhen` declaration.
- 5ef9c4f: The section grouping contract (objectui#6236, maintainer ruling 2026-08-27): a
  `section-divider` row may now CLAIM its member fields — `FormField.fields: string[]`, the
  same membership shape `FormFieldTab.fields` / `FormFieldPane.fields` already model — and
  the form renderer then gates the WHOLE group on the divider's own visibility verdict
  (`visibleWhen` / `visibleOn` / legacy `condition`).
  
  Before this, one authored `FormSection.visibleWhen` meant two different things: the
  console renderer drops the whole `<section>` (heading and fields), while the plugin-form
  chain's renderer treated `section-divider` as a purely presentational row and hid only
  the HEADING, leaving the section's fields rendering (measured in objectui#6111, which
  pinned that honestly rather than implying a guarantee it did not deliver).
  
  Ruled semantics, now pinned in `section-grouping-6236.test.tsx`:
  
  - **Visibility decides what is DRAWN and nothing else** (console precedent, 2026-08-22
    ruling after #5594) — a hidden section's values still submit.
  - **A hidden section's fields skip client-side validation** — a user is never blocked by
    an error pointing at a control they cannot see (the objectui#6110 defect shape); the
    server-side contract remains the loud floor for genuinely-required data. A section
    hiding mid-session also clears its members' stale errors, the way a field's own false
    predicate already did.
  - **A divider without a claim keeps the old contract** (its predicate gates only the
    heading), so existing schemas are untouched.
  
  Both halves ride the mechanism the field-level predicate already uses (return `null`;
  react-hook-form keeps the value and skips the unmounted control), so field-level and
  section-level visibility cannot drift apart. The zod mirror (`FormFieldSchema`) declares
  the key with the same scope note.
  
  `@object-ui/plugin-form` wires the producer half: all six `section-divider` synthesis
  sites (ObjectForm's stacked simple path, ModalForm's sectioned and derived-fieldGroup
  paths, DrawerForm's sectioned and derived-fieldGroup paths, SplitForm's panes) now stamp
  the membership claim onto the divider they emit, from the RESOLVED member list — so an
  authored `FormSection.visibleWhen` finally hides the whole section on the object-view
  chain, matching the console renderer. The #6111 honest pin (`measured scope`) flipped
  accordingly: it now pins heading-and-fields hiding together, and every per-layout DENIED
  row asserts the claimed member as well as the heading. The derived-fieldGroup sites carry
  the claim for uniformity but stay fail-open — the spec `fieldGroups` vocabulary has no
  section-predicate slot to author. The tabbed arm's predicate slot (objectui#6237) is
  designed to reuse this same grouping contract.
- 46f0bb4: The tabbed arm of the grouping contract (objectui#6237, same maintainer ruling as
  objectui#6236): `FormFieldTab` gains the predicate slot the ruling named —
  `visibleWhen?: string | { dialect?: string; source: string }` — so a section rendered as
  a TAB PANEL (`ModalForm` `contentLayout: 'tabbed'`) can finally carry an authored
  `FormSection.visibleWhen`. The tabbed layout synthesises no `section-divider` at all, so
  the #6236 membership-claim mechanism had nothing to stamp the predicate onto and no slot
  to copy it into; the predicate was silently dropped one hop before evaluation (measured
  in objectui#6237's card).
  
  The form renderer evaluates the tab's predicate with the same record assembly the
  field-level rules use (`ruleRecord` / `previousRecord` / host predicate scope, #6010),
  fail-open, and when FALSE draws neither the tab's trigger nor its panel. Not drawing the
  panel unmounts the claimed fields through the exact mechanism a field's own false
  predicate uses, so the ruled hidden-group semantics are inherited rather than
  re-implemented, and are pinned in `fieldtab-visiblewhen-6237.test.tsx`:
  
  - **Visibility decides what is DRAWN and nothing else** — a hidden tab's values still
    submit.
  - **A hidden tab's fields skip client-side validation** — a user is never blocked by an
    error pointing at a control they cannot see; the server-side contract remains the loud
    floor for genuinely-required data (#2959's trap, answered the same way for tabs as for
    sections). A tab hiding mid-session clears its members' stale errors.
  - **Deterministic re-selection**: a predicate hiding the ACTIVE tab activates the user's
    pick if still visible, else the declared default, else the first visible tab — never an
    empty panel — and the user's pick is restored the moment its tab is re-admitted.
  - **No mid-interaction collapse**: whether the tabbed arm engages stays judged on the
    DECLARED tabs, so a predicate hiding one of two tabs filters the strip (and hides the
    tab's fields) instead of collapsing the modal into the stacked layout under the user's
    cursor. With every tab hidden the strip is omitted; unclaimed fields still render.
  - **A tab without the key keeps the pre-#6237 contract** (always drawn), so existing
    schemas are untouched.
  
  `@object-ui/plugin-form` wires the producer half: `ModalForm`'s tabbed synthesis site now
  copies the section's `visibleWhen` onto the tab it emits, and the #6111 layout matrix
  gains the tabbed-modal rows (direct and via `ObjectForm` delegation). `TabbedForm` /
  `WizardForm` still declare no section predicate in their own section configs — those arms
  remain open on objectui#6237.
- 2da6441: `formType: 'tabbed'` now honours an authored section `visibleWhen` (objectui#6237).
  
  The tabbed arm of the one grouping contract ruled 2026-08-29 (option A). Before
  this, an authored `FormSection.visibleWhen` was dropped on the tabbed route
  while `split` / `drawer` / `modal` and the flat layout all honoured it — the key
  never reached a renderer at all, so it did nothing.
  
  `TabbedForm` already synthesised the renderer's `fieldTabs`, which is the same
  machinery the `modal` + `contentLayout: 'tabbed'` arm runs on. The predicate was
  simply dropped at three points on the way there, and all three now carry it:
  `ObjectForm`'s tabbed section map, `FormSectionConfig` (which declared no such
  key), and `TabbedForm`'s `fieldTabs` synthesis.
  
  Because the arm reaches the existing evaluator, the three ruled semantics are
  inherited rather than re-implemented beside it: a hidden tab's values still
  submit, its fields skip client-side validation (so a required field on a hidden
  tab cannot block a submit invisibly — objectui#2959's defect through a new
  door), a predicate hiding the ACTIVE tab re-selects deterministically instead of
  drawing an empty panel, and arm engagement stays structural on the DECLARED
  tabs so a predicate cannot collapse the strip mid-interaction.
  
  Two boundaries are deliberate:
  
  - A single-section tabbed form never engages the tab arm, so it degrades to the
    untabbed layout's own predicate mechanism — a chrome-less `section-divider`
    claiming its members by name. Existing single-section forms are unchanged; the
    gate is emitted only where a predicate was actually authored.
  - Wizard STEPS still do not take a predicate, and now say so in the type:
    `WizardStepConfig` omits the key, because a step predicate is a different
    contract (step-boundary reactive against the ruled live-record reactivity, and
    needing navigation and final-gate semantics none of this machinery supplies).
    `ObjectForm` continues to report that gap at runtime for untyped JSON.
- a29ae2d: A form-view section can reference a declared field group instead of copying its
  members (objectstack#13855, objectui#7051 — the view-level half; the
  `record:details` half shipped as objectui#8497).
  
  `@objectstack/spec` 17.3.0 declares two ways for a `form.sections[]` entry to give
  itself members: enumerate `fields`, or point `group` at one of the object's declared
  `fieldGroups` and inherit that group's membership **and** its presentation. Nothing on
  this renderer read `group`, and the omission was not a no-op:
  
  - on the default `simple` layout an authored `{ group: 'contact_info' }` threw
    `Cannot read properties of undefined (reading 'map')` out of the section loop in
    `SimpleObjectForm`'s own body — above the JSX it returns, so no per-section error
    boundary could contain it — and **blanked the entire form**, taking every
    well-formed sibling section with it;
  - on `tabbed` / `split` / `drawer` / `modal` the section silently rendered nothing;
  - on `wizard` it rendered an empty step.
  
  `ObjectForm` now resolves the reference **once**, above its routing fork, so all six
  layouts inherit it: a `{ group }` section renders the members that group declares, in
  the order and with the label, description and collapse state the object declares them
  with. Resolution goes through `deriveFieldGroupLayout` (ADR-0085 §5) via this
  package's existing single adapter — the same code path the no-sections field-group
  fallback already used, so authoring a group by reference and letting the fallback
  derive it produce the same section by construction. No assembly rule is
  re-implemented here.
  
  The object definition is fetched only when a section actually authors `group`, so a
  form that does not use the reference form issues no additional request and takes no
  new path.
  
  Diagnostics rather than silence, for the shapes the spec door cannot see (programmatic
  SDUI callers): a `group` naming no declared group renders nothing and is reported once
  on the console (`@objectstack/lint` owns it as `form-section-group-unknown`); a
  group-owned presentation key restated beside `group` is ignored — the spec grants no
  override semantics — and reported; `group` on a wizard step is refused and reported,
  because a step has no slot for the `collapse` / `visibleWhen` a group carries.
  
  Also in this change: `@object-ui/types`' `ObjectFormSection` declares `group` and makes
  `fields` optional, so the spec-legal shape finally compiles for a TypeScript author;
  and the shared field-group adapter now carries the group's `description` and
  `visibleWhen` onto the section it derives — both are keys the assembler emits and
  `ObjectFormSection` declares, and a key-by-key rebuild that drops one is how a declared
  group's presentation goes missing.
- 2d3fe73: Publish the parameter types of the entry's own exported functions, so a consumer can
  name what it must pass (objectui#7324).
  
  `ChildObjectSchemaLike` and `FieldDefaultsSchemaLike` are now exported from
  `@object-ui/plugin-form`. They are **type-only** additions — no runtime name is added
  to the entry, which is pinned.
  
  **Why `minor`, not `patch`.** Nothing breaks and no behaviour changes, but two names
  join the published surface of a published package. Additions are `minor` in this repo,
  and a new public export is the kind of addition a consumer's lockfile-pinned range
  should be able to see.
  
  **What was wrong.** Five exported derive functions (`deriveDetail`, `deriveColumns`,
  `deriveFormFields`, `findRelationshipField`, `resolveInlineMode`) take a `childSchema`,
  and the exported `omitServerResolvedDefaults` takes an `objectSchema` — and neither
  parameter type reached the entry. A host with its own form renderer (the reason
  objectui#6059 published `omitServerResolvedDefaults` in the first place) has to hold
  that schema in a variable or a prop, and could not annotate it. Structural typing means
  such a host still compiled by writing the shape out by hand, so the cost was not a hard
  failure but a producer-owned shape restated in every consumer, invisible to every gate
  until the producer's shape moved. The package README carried exactly that restatement,
  and now imports the real name instead.
  
  **Renamed at the declaration site first, deliberately.** Both types were called
  `ObjectSchemaLike`, in two files, and they are **not** the same type: the defaults one
  pins the four field members its rule reads (`defaultValue`, `type`, `reference`,
  `reference_to`), while the child one leaves a field value as `any` because the derive
  functions read much more of it. Measured with `tsc`, they are mutually assignable
  **only** through that `any` — replace it with `unknown` and the child → defaults
  direction fails (TS2322) — so re-exporting either under the shared name would have put
  a name on the public surface that already meant something else two files over, with
  nothing in the name to say which. Neither old name was reachable from outside the
  package (the package `exports` map has a single `.` entry and the entry never re-exported
  them), so the rename is not a break for any consumer.
  
  **Not** `@object-ui/types`' `ObjectSchemaMetadata`: measured, it requires `name`,
  requires a `type` on every field, and has no `reference_to` member — while
  `isCurrentUserSeedField` honours both `reference` and `reference_to` on purpose. Adopting
  it would have narrowed what these functions accept and dropped one of the two honoured
  spellings, not widened anything.
  
  ⚠️ **Dated note, 2026-09-30 — `FieldDefaultsSchemaLike` pins three members now — objectui#11070.** "the four field members its rule reads (`defaultValue`, `type`, `reference`, `reference_to`)" and "honours both `reference` and `reference_to`" above held when this change landed. Later in this same release objectui#11070 (round 4) retired `reference_to` there: `isCurrentUserSeedField` reads the target as `reference` alone, and the published type no longer carries a `reference_to` member. `.changeset/11070-reference-to-round4.md` states what ships; the text above is kept as the reading of this change.
- 9a853f2: Retire the legacy string `sort` clause: one spelling, the array
  (objectui#8221) — `convertSortToQueryParams` now REFUSES `"name desc"` with a
  diagnostic naming `[{ field: 'name', order: 'desc' }]`, instead of lowering it.
  
  **BREAKING for `@object-ui/core` consumers — scored `minor`, not `major`, per
  AGENTS.md 版本号策略** (every package is in one fixed group, so a `major` here
  would carry all 39 off the `@objectstack` major this repo is pinned to). The
  breaking semantics are stated below rather than encoded in the version.
  
  Director ruling, decision batch #77 (2026-09-07), option B. Three faces
  disagreed about one key: `@object-ui/core` implemented the string clause
  on purpose (`sort-query.ts`, docblock and all), `content/docs/plugins/plugin-map.mdx`
  taught it as `sort?: string | SortConfig[]`, and the html tier answered
  `type-mismatch` for it because all seven `sort` registrations publish
  `type: 'array'` alone — while `@objectstack/spec` refuses the string outright on
  `element-record-picker`. Option A (per-block string arms) was rejected by name:
  it would make one key mean different things on different blocks.
  
  **What moves.** `convertSortToQueryParams(sort)` narrows from
  `string | QuerySortEntry[]` to `QuerySortEntry[]`, and the three declarations
  that published a string arm narrow with it — `ObjectGridSchema.sort`,
  `ObjectMapSchema.sort` and `ObjectGanttSchema.sort`, in the TypeScript face AND
  in the zod mirror, together, because a narrowing that left `z.string()` in the
  mirror is the declared-vs-enforced split this change exists to close. The local
  `sort` declarations on `LineItemsPanel`, `ObjectTimeline` and
  `deriveRelatedLists`'s ListView input narrow the same way.
  
  **What a string does now.** Types are erased, so the signature stops a string
  only at compile time; authored JSON and stored `sys_metadata` rows still reach
  the sink carrying `"name desc"`. Such a value is REFUSED — the query carries no
  `$orderby` — and `console.error` names the array form, quotes what arrived and
  states the consequence, once per spelling. A silent `undefined` was the one
  outcome the ruling ruled out.
  
  **Measured consequences you may see.** A related list that inherited its child
  object's default list-view sort in the legacy spelling stops inheriting it (the
  console says so). `@objectstack/spec@17.3.0` still ACCEPTS the string on
  `ListViewSchema.sort` and on `RecordRelatedListProps.sort`, so such metadata is
  still spec-legal today; the spec-side pull-back is its own card. Two surfaces
  are deliberately untouched, because they are a DIFFERENT string dialect that
  never reaches this sink: `record:related_list`'s `'field'` / `'-field'` form,
  normalized by `RelatedList.normalizeSortSpec`, and `ListView.parseSortConfig`,
  which reads the platform view record the spec still blesses.
  
  Docs teach the array only: `content/docs/plugins/plugin-map.mdx`,
  `content/docs/plugins/plugin-view.mdx` and `packages/plugin-view/README.md`.
- 6fda1a9: Render a form section that REFERENCES a field group on the console's form page,
  and publish the resolver that does it (objectui#8641).
  
  `@objectstack/spec` 17.3.0 lets a `form.sections[]` entry declare its members
  either way — enumerate `fields`, or point `group` at one of the object's declared
  `fieldGroups` (objectstack#13855, ADR-0085 §5). `apps/console`'s `FormPage` has
  its own section builder, on none of `@object-ui/plugin-form`'s code path, and it
  read `sec.fields ?? []` and `sec.label` — neither of which a `{ group }` section
  carries. Measured in the DOM on both routes before the fix: the `<section>` was
  emitted with its border and padding and then stood **empty** — no heading, no
  inputs, no diagnostic — so a submitter saw a blank card where the group's fields
  belong. The same silent-drop class objectui#7051 closed on the `plugin-form`
  chain, at the third consumer.
  
  Newly importable from `@object-ui/plugin-form` — one function and the options
  type its signature requires, nothing else:
  
  ```typescript
  import {
    resolveSectionGroupReferences,
    type ResolveSectionGroupsOptions,
  } from '@object-ui/plugin-form';
  ```
  
  - `resolveSectionGroupReferences(sections, { objectName, formType, objectDef })`
    — replace every `{ group: 'x' }` section with the section that group declares
    (label, members, description, collapse state), leaving everything else
    untouched. With no reference in the list it returns its input **by identity**,
    so it cannot perturb an existing form and is safe inside a `useMemo`. An
    unresolvable reference yields an empty section, never a dropped one, and is
    reported once naming the object and the key.
  
  `hasSectionGroupReference`, `resetSectionGroupReports`, `GROUP_OWNED_SECTION_KEYS`
  and `SECTION_LAYOUT_KEYS` stay module-private, pinned as the withheld set.
  
  ⛔ No assembly rule is re-implemented on the console side: declared order, the
  empty-group drop, the ungrouped trailing bucket and the collapse / `visibleWhen`
  passthrough all reach it from `deriveFieldGroupLayout` through this package's one
  adapter — the same code path `ObjectForm` resolves through — which is why the
  resolver is exported rather than the derivation being read a second time.
  
  `ObjectSchemaPayload` in the console now carries `fieldGroups`, and its internal
  `/meta/object/:name` loader copies the key: that rebuild is key by key, so an
  uncopied key is gone before the builder can see it.
  
  No behaviour change for any form that does not author `group`.
- 804831c: A render-time filter refusal now renders a named "this view's filter is malformed" state instead of throwing out of render (objectui#9050).
  
  `convertFiltersToAST` refuses eleven authored shapes with a `FilterOperatorError`, and
  `toFilterNode` delegates to it from four call sites that are not on the wire path:
  `RelatedList`, `LineItemsPanel` and `ObjectGrid` read it from a render-time `useMemo`
  (where a throw is a render error, with no `classifyLoadError` to turn it into "the
  filter is malformed"), and `ObjectGrid`'s deprecated `defaultFilters` leg reads it
  inside the load effect, which caught the refusal but reported it under "Error loading
  grid" over the converter's English paragraph.
  
  What changes:
  
  - `@object-ui/core` gains `toFilterNodeSafely`, whose result is a UNION — `{ ok: true,
    node }` or `{ ok: false, refusal }`. The refusal is deliberately NOT representable as
    `undefined`: `undefined` means "no filter", i.e. every row, which is the silently
    unconstrained query objectui#9001 closed. A caller must narrow before it can build a
    query.
  - `FilterOperatorError` now carries `operator` and `field` as data, and
    `filterRefusalSubject` picks the token a diagnostic names. The eleven messages
    deliberately share no idiom, so recovering that token by pattern would be a twelfth
    dialect. `operator` is the spelling the AUTHOR wrote, never a canonical form
    substituted for it; it is absent on exactly the two arms that judge a comparand
    written with no operator in it, where `field` is the only handle.
  - The three render-time readers keep the refusal as a value, send nothing, and render a
    state that names the operator. The subtree around them is unaffected — on the
    schema-rendered path a `SchemaErrorBoundary` already contained the throw, so what is
    new there is the DIAGNOSIS in place of a generic "Component failed to render"; mounted
    directly, which every one of these components supports through its package entry,
    there was no boundary at all and the throw reached the host.
  - `view.malformedFilter` is added to all ten locale packs and to the three affected
    `createSafeTranslation` tables.
  
  ⛔ Not changed: which shapes convert. The converter's accept set is byte-identical —
  this is a delivery change, not an acceptance one. Where the protocol's own parse accepts
  an input this layer refuses, that gap is the protocol's to close and is filed against
  `@objectstack/spec` rather than papered over here.
  
  ⚠️ **Dated note, 2026-09-27 — one more refusal carries no operator — objectui#9164.**
  Later in this same release `convertFiltersToAST` also refuses an empty operator map that
  is all a filter says (`{ a: {} }`). Its `FilterOperatorError` carries `field` and no
  `operator`, like the two comparand arms, so `filterRefusalSubject` names the field and
  the three render-time readers show the malformed-filter state for it. The counts above
  (eleven shapes, two arms without an operator) are this change's reading. The rest of this
  entry is kept as the reading of this change; the objectui#9164 entry states the new
  refusal.
- 87af769: **BREAKING** — a record id is a **string** wherever metadata names one, and on the last
  `DataSource` door (objectui#9511). An authored `recordId: 42` / `resourceId: 42` no longer
  validates.
  
  **FROM** `string | number` **TO** `string`, on both published faces of three authorable keys
  and on `DataSource.findOne`:
  
  ```jsonc
  // before — accepted
  { "type": "detail", "resourceId": 42 }
  // after — refused at parse, with the repair named in the message
  { "type": "detail", "resourceId": "42" }
  ```
  
  **What an author sees, in business terms.** If you write a record id as a bare number today,
  your metadata stops validating the moment you upgrade, and the error tells you what to write:
  quote it. `42` becomes `'42'`. ⛔ **Nothing converts for you, in either direction** — that is
  deliberate, not an omission. The platform is not guessing whether your `42` meant the string
  `'42'` or something else; a host whose primary keys are numeric does the conversion once, at
  its own adapter boundary, so every author, every caller and every adapter downstream sees one
  shape. The wire traffic for such a host was already `'42'` on `update` (objectui#9333) and on
  `delete` / `bulkUpdate` / `bulkDelete` (objectui#9712); this change makes `findOne` agree
  instead of being the one door that disagreed.
  
  **The three authorable keys, each on BOTH faces.** `ObjectFormSchema.recordId`
  (`objectql.ts` + `zod/objectql.zod.ts`), `DetailViewSchema.resourceId` (`views.ts` +
  `zod/views.zod.ts`) and `DetailSchema.resourceId` (`crud.ts` + `zod/crud.zod.ts`). ⚠️ The
  `crud` pair is **`DetailSchema`**, not `DetailViewSchema`, and it reaches the same renderer —
  not by symbol but by data flow: `plugin-detail` registers the `'detail'` node type onto
  `DetailView`. A read that follows TypeScript symbols alone finds two keys and is incomplete.
  
  ⭐ **The declaration alone would not have been enough, and this is the reusable part.** A
  TypeScript declaration does not run at parse time. The hand-written zod mirror is the only
  face in this repository that can refuse an authored number, so narrowing the declaration
  without the mirror would have shipped `declared !== enforced` on a published surface — and
  `zod-mirror-parity.test.ts` would have stayed GREEN through it, because that instrument
  asserts a mirror accepts everything its declaration declares and a mirror left WIDER passes.
  Both faces moved together for that reason.
  
  **Disposition: an ADR-0087 D2 narrowing that ships `minor` with this banner, ⛔ not a
  tombstone and ⛔ not an npm `major`.** The key stays declared and writable; only its accept
  set narrows, so there is no `never` member and no `retirementTombstone()`. Pre-GA, a
  metadata-facing break ships `minor` carrying the `**BREAKING**` banner and its ADR-0087
  disposition — the level is not the carrier of breaking-ness during the window, the banner and
  this line are (ADR-0087, amended 2026-09-13). `major` is refused outright here anyway: all
  publishable packages sit in one `fixed` group pinned to the `@objectstack` major
  (AGENTS.md §版本号策略, enforced by `scripts/check-changeset-no-major.mjs`).
  
  ⚠️ **No live conversion entry ships with this.** A D2 conversion table lives in
  `@objectstack/spec`, and these three keys are objectui's own vocabulary rather than spec keys,
  so there is no table here to add a row to; the repair is also lossless and mechanical in a way
  a table would not improve (`42` to `'42'`). An author is given the prescription at the point
  of refusal instead. Recorded rather than left silent, because ADR-0087's post-GA ladder does
  require a live entry and this is the pre-GA spelling of the same obligation.
  
  **The accept set moved in exactly ONE direction, measured — 45 documents across the three
  mirrors, parsed on this branch and on the merge base:**
  
  | reading | count |
  | --- | --: |
  | GREEN to RED | **9** — the three keys x integer / negative / float, and nothing else |
  | **RED to GREEN** | **0** |
  | verdict unchanged | 36 |
  | refusals carrying the prescription | **9 / 9** |
  
  Controls on the same instrument and corpus: **lit** — `title: 42` / `objectName: 42`, keys
  that were string-only before this change, still refuse with `invalid_type`; a wrong `type`
  literal still refuses; **green** — the key absent, `'42'`, `'rec_1'` and `''` all still parse;
  **red-both (21 rows)** — object, array, boolean and `null` at the same key were refused before
  and are refused now, which is the half of the corpus that shows nothing was loosened while the
  number arm was removed.
  
  **Delivery surface — where the refusal does and does not arrive.** PARSE-TIME on the mirror
  (`@object-ui/types/zod`, so `objectui validate` and any consumer calling `safeParse`) and
  COMPILE-TIME on the declaration (`tsc`). ⚠️ As with every other key on these mirrors, the
  runtime render path does not parse through them, so a rendered document is not where this
  arrives.
  
  ⚠️ **Dated note, 2026-09-25 — `objectui check` does not deliver this refusal —
  objectui#10524.** This entry first listed `objectui check` on the parse-time side. `check` is
  an advisory sweep: it never parses against the schema a file whose root carries a structural key (`children`,
  `className`, `body`, …), it lists a file with none of those keys by name when the file does
  not validate, and it exits non-zero on unreadable JSON only. The refusal is
  `objectui validate`'s.
  
  **Consequential narrowings, all compiler-forced by the door above.** `DrawerForm`,
  `ModalForm`, `SplitForm`, `TabbedForm` and `WizardForm` each declare their own `recordId` and
  hand it straight to `findOne`; `ObjectForm` builds all five from the authorable
  `ObjectFormSchema`, so they move together or the refusal simply relocates onto the hand-off
  site. Two more fell out of the same narrowing and are named because they are NOT obvious:
  
  - `@object-ui/plugin-grid` — `BulkActionDialogProps.dataSource` hand-restates `findOne`. It
    declares it as a **property**, not a method, so it is checked contravariantly where the
    interface's own method declarations are bivariant. ⇒ this is the one shape in the tree where
    narrowing the protocol reddens a consumer rather than passing it by, and that file's own
    comment had already predicted it.
  - `@object-ui/plugin-view` — `ObjectView.buildFormSchema` asserted an untyped record bag's id
    as `string | number | undefined`. The assertion now states the protocol. ⛔ Deliberately not
    `String(...)`: a reader-side coercion is the option the ruling refused.
  
  **Ruling.** Director batch #195 item 1, letter **A**, maintainer 「同意」 2026-09-20, standing
  on batch #136 item 5 letter **B**. **B** (leave the fifth door wide and document the asymmetry
  as deliberate) and **C** (convert at each reader) were both refused — C by name, because eight
  conversion sites contradict the rule's own aim that the conversion live in one typed place.
  
  **Pins.** `data-source-id-surface-9511.test.ts` gains the `findOne` rows it previously and
  deliberately withheld, plus an absence row so the retired "this door is held open" prose
  cannot return. `authorable-record-id-string-9511.test.ts` is new and pins the parse half —
  the refusal, its prescription, the string spellings, and both control directions.
  
  ⚠️ **The ruling's execution note asks for the `KnownDrift` / mirror-parity ledger rows to
  shrink in the same change; that is an instruction over an EMPTY SET.** Measured in
  `zod-mirror-parity.test.ts`: `resourceId` appears **0** times and `recordId` **1**, and that
  one hit is prose about an `onNavigate` signature rather than a ledger row. There is nothing to
  shrink, and it is said here so the next reader does not go looking for rows that never existed.
- 63bf47d: `object-form`'s two seed keys now merge PER MEMBER. `initialData` is registered as
  the "alternate spelling of `initialValues` … read FIRST", and every presentation
  arm implemented that by choosing between the two as WHOLE OBJECTS —
  `schema.initialData || schema.initialValues`. `||` tests the object and never its
  size, and `{}` is truthy, so the two ways an author loses data were:
  
  - an EMPTY `initialData` — the shape a `?? {}` producer hands over when it has
    nothing to contribute — blanked a populated `initialValues` completely; and
  - a PARTIAL `initialData` naming one member dropped every other `initialValues`
    member, including the ones it said nothing about.
  
  Neither produced a warning, a diagnostic or an empty state: the form simply
  opened blank where it used to open seeded.
  
  ⚠️ **Behaviour change.** A page that used an empty or partial `initialData` to
  BLANK a form now gets the merge its description promised — `initialData` wins per
  member, `initialValues` supplies the rest. A page relying on the blanking must
  stop authoring `initialValues` on that node, or author the blank members
  explicitly (an explicit `null` member is still a value, not an absence).
  
  One shared `resolveInitialRecord(schema)` replaces the expression at every read
  site across every presentation arm — the flat form, Modal, Drawer, Tabbed, Split,
  Wizard and the master-detail parent form, which inherits it. Both read shapes go
  through it, and both keep the object schema's declared `defaultValue`s under the
  authored record — the sectioned arms at seed time through
  `seedCreateValues(objectSchema, …, ctx)`, the flat form one composition later at
  render. Neither layers an inline `customFields` member's own `defaultValue`, which
  is read from object metadata only. Each site is pinned rather than assumed.
  
  Registration descriptions are unchanged in substance; the two that quoted the
  deleted `||` expression now state the per-member precedence instead.
- 5a311a3: `object-form.customFields` now MERGES over the metadata-generated field set, as its
  registered description always promised (objectui#9778, maintainer ruling 2026-09-18,
  director seat batch #161 item 5).
  
  **Behaviour change, deliberately.** Hosts that used `customFields` as a full
  replacement now see the metadata-generated members too. Before this change a
  non-empty `customFields` replaced the generated set outright and the object's schema
  was never even fetched; the registration has always described the other thing —
  "Field definitions merged over the set generated from object metadata. With inline
  definitions and no data source, this becomes the only field source." The per-member
  merge the prose describes already existed as code in `ObjectForm` — the
  `customFields?.find((f) => f.name === name)` lookup inside the metadata branch — and
  was unreachable, because that branch ran only when `customFields` was absent or
  empty, i.e. only when the lookup had nothing to find.
  
  The merge takes three directions, one pinned case each in
  `objectFormCustomFieldsMembers-8071.test.tsx`:
  
  - **override** — a member naming a declared field supplies that field's whole
    definition, in the generated set's position, inheriting nothing from it;
  - **keep** — a declared field no member names still renders, from object metadata;
  - **append** — a member naming a field the metadata never declares is added after
    the generated set, in authored order.
  
  **Unchanged where there is nothing to merge over.** With no data source (or no
  `objectName`) there is no generated set, so the members remain the only field
  source — the registration's second sentence, and the shape `EmbeddableForm` uses,
  which deliberately passes no data source once inline members are present. An object
  the adapter cannot describe now falls back to that same members-only source rather
  than replacing a form that used to render with an error panel.
  
  **Migration.** ⛔ No "replace mode" option is added: a host that wants a bespoke set
  declares its own form. Two routes exist for a host that wants exactly its member
  list against an object that HAS metadata, both through the existing `fields`
  whitelist, which narrows the generated set the members merge over (measured):
  `fields: []` leaves the members as the whole set, and `fields: ['customer']` renders
  that one generated field plus the members. Authors who intended the documented merge
  all along need to change nothing.
- 8813335: `object-form`: one rule for section divider rows on the default, modal and drawer layouts,
  and there a section's own settings apply whether or not it has a heading (objectui#9849 step
  two, director ruling letter E). The split, tabbed and wizard layouts are not changed.
  
  Before this change, the default, modal and drawer layouts gave four different answers for a
  section with no `label`. Some drew no row, some drew a row carrying only the blurb, and some
  drew a full row. Whether the section's `visibleWhen` predicate and its `collapsed` /
  `collapsible` pair were honoured depended on which of those answers the layout gave.
  There is now one rule:
  
  - A section's `visibleWhen` predicate gates its fields on these three layouts, heading or not. A
    section with a `description` and no `label` on the default layout used to show its fields
    even when its predicate was false. That group is now hidden, like a titled one.
  - The divider row is drawn when the section has a `label` or a `description`. With a
    `description` alone it is the blurb-only row (no heading, just the blurb). The drawer's
    explicit `sections` path used to push a row for every section; it follows the same rule now.
  - The collapse control sits on that row. A blurb-only row can now collapse its section: on the
    default layout, `collapsed: true` on a section with a `description` and no `label` used to be
    ignored. It now starts closed, and clicking the blurb opens it.
  - A section that declares `collapsible` or `collapsed` but has neither a `label` nor a
    `description` has no row to hold the control. It renders open, and a console warning says
    so: "collapsible section has no heading or description to carry its control". Its fields
    are never hidden without a control.
  - The modal layout now honours `collapsible` / `collapsed`, both for explicit `sections`
    (`ModalFormSectionConfig` gains the two members) and for sections derived from the
    object's `fieldGroups`. Before, it ignored both and always drew every field. A modal with
    `contentLayout: 'tabbed'` and more than one explicit section draws tabs, which do not
    collapse, so that case is unchanged; with a single section, or with sections derived from
    `fieldGroups`, it renders stacked and honours the pair.
- 3c9fca3: Create forms pre-fill the `current_user` defaultValue token with the acting user (#5683). `PermissionContextValue` gains `userId` (from `/me/permissions`; `null` = unknown), and the create-form seeding resolves `defaultValue: 'current_user'` on `user` / `lookup→sys_user` fields to that id — the same value the engine stamps at insert, so the pre-fill is a preview of the server's own resolution, not a second default contract. Unknown user (no provider / anonymous / role-based provider) seeds nothing and keeps the omit-and-let-the-engine-resolve behavior. `NOW()` and CEL defaults stay server-owned.
- ebce5a3: `object-grid` / `object-form` / `detail-view` resolve their data source the same way, and a block that resolves none says so
  
  The three object-bound blocks disagreed about how the data-source adapter reached
  them. `object-grid` and `object-form` were registered through wrappers that read
  it from `SchemaRendererProvider` context; `detail-view` was registered as the raw
  component, which reads a React `dataSource` prop. `SchemaRenderer` itself reads
  only context, so the two wirings were mutually exclusive: measured with correct
  keys in every cell, provider wiring gave the grid `find` 1 and the detail view
  `findOne` 0, and prop wiring gave exactly the reverse. Neither reported anything.
  
  All three now resolve the adapter through one rule — an explicit `dataSource`
  prop first, the provider context second. This is additive: `detail-view` keeps
  its prop form (and direct `<DetailView dataSource={…} />` callers are untouched),
  `object-form` gains a prop form it did not have, and `object-grid` no longer
  throws `useSchemaContext must be used within a SchemaRendererProvider` when a
  page has no provider.
  
  And the silence is over. A block in this family that resolves no adapter renders
  a **No data source resolved** panel naming the block, the object it was about to
  read, and the ancestor that injects the adapter — instead of a header-only grid,
  a field-less form card, or nothing at all. The check is opt-in per block, so a
  placement with inline rows, inline `customFields`, an inline record or an `api`
  endpoint is untouched.
  
  New from `@object-ui/react`: `useResolvedDataSource`, `NoDataSourcePanel`,
  `noDataSourceMessage`, and a `requiresDataSource` prop on `ElementDataSourceGate`.

### Patch Changes

- 142fdfd: fix(plugin-form): `customFields` merges on the drawer and modal arms too
  
  The registered description of `object-form.customFields` is one sentence for
  every `formType`: "Field definitions merged over the set generated from object
  metadata." The default arm has merged since objectui#9778, but an `object-form`
  with `formType: 'drawer'` or `'modal'` (and a `DrawerForm` / `ModalForm` mounted
  directly) still REPLACED the generated fields with the members, so the same key
  meant two different things depending on the arm.
  
  All three arms now resolve the members through one rule: a member naming a
  declared field is that field's whole definition, in its position; a declared
  field no member names still renders; a member naming nothing declared is
  appended after the generated set, in authored order. With no data source the
  members remain the only field source.
  
  `customFields` also no longer switches off the object's `fieldGroups` fallback
  or the modal's auto-layout (and so its auto-sized width), matching the default
  arm: the groups are derived over the merged field set.
  
  ⚠️ Behaviour change for authors who relied on the drawer or modal replacing the
  generated set: the object's other fields now appear alongside the members. To
  narrow the generated set, list the fields to draw in the `fields` whitelist, as
  on the default arm; the members are drawn either way.
- e026e15: A form no longer emits the columns the server owns, and a master-detail batch sends only the cells the user changed (objectui#10108).
  
  **Clause-②: no** — nothing an author writes changes, and no export moves. `SERVER_OWNED_FIELD_NAMES` is module-scoped inside the package (the package publishes `.` only, from `index.tsx`, which does not re-export `sanitize`), so this is a change to what the client PUTS on the wire, not to the package's face.
  
  **What it was.** The write-side roster in `sanitize.ts` and the render-side roster in `autoLayout.ts` were two hand-written copies of the same list, and they drifted. The render copy had learned to drop `owner_id`; the write copy never did. A form therefore showed the user business inputs only, and sent back every ownership and audit column it had read — `owner_id`, `owning_business_unit_id`, `created_by`, `updated_by` — while dropping `created_at` and `organization_id` from the same payload, because those two happened to be in the write copy.
  
  That is not a cosmetic difference. The platform refuses a write to a system-managed ownership column unless the caller holds the transfer grant, and it cannot tell a round-trip of the value it just served from an attempted ownership transfer. Echoing an UNCHANGED `owner_id` back was therefore a 403 for every role without that grant — and a master-detail save commits as one atomic batch, so one echoed column on one row refused the parent and every sibling row with it. The roles this blocked are the line-entry roles the feature exists for, which by definition do not hold the transfer grant.
  
  **What changed, in observable terms.**
  
  - One roster now serves both readings, so a form never writes a field it refuses to render. The unified list adds `owning_business_unit_id`, `company_id`, `space`, `_id`, `__v`, `created`, `modified`, `modified_by` and the camelCase spellings of the ownership FKs to BOTH sides. ⚠️ If an auto-laid-out form in your app was rendering one of those as an editable input, it no longer does, and no form writes one.
  - `sanitizeFormData` also refuses any field the object schema marks `system: true`, whatever it is called — so the next column the platform injects does not need an edit here to be refused.
  - A master-detail edit batch sends only the cells that differ from the loaded snapshot, and a row where nothing moved produces no operation at all (it used to be rewritten in full on every save). The comparison resolves everything it cannot settle towards SENDING, so a real edit is never dropped: `1000` and `'1000'` read as different, and a snapshot that does not show a row already linked still gets its FK re-asserted.
  - The lifecycle bookkeeping columns (`locked`, `instance_state`, `deleted`, `is_deleted`) are deliberately NOT in the roster — they are plausibly author-writable, and adding them on the strength of the pattern alone would silently drop a value a form was asked to persist.
- 80c5412: A form no longer submits — nor offers — a field the CALLER may read but not edit.
  
  **Clause-②: no** — no exported symbol is added, removed, renamed or retyped, no key on a published payload moves, and no accept set is relaxed. `sanitizeFormData` gains an optional third argument and `fieldWriteGate` / `applyFieldPermissions` are new, but `@object-ui/plugin-form` publishes `.` only, from `index.tsx`, which re-exports neither module — measured on the built `dist/index.d.ts`, where neither name appears. `LookupField`'s props are unchanged. What moves is what the client PUTS on the wire and which controls it draws.
  
  **What it was.** The platform refuses a write to a field the caller's permission set marks `editable: false`, and it cannot tell a round-trip of the value it just served from an attempted write. A form echoing an UNCHANGED `score` back is therefore a 403 for the whole save, even when the user touched only a field they *are* allowed to edit — so the standard edit form was unusable for any role with a field-level restriction on it. The list view's inline grid succeeded on the same record for the same user, because it sends only the changed cell.
  
  The verdict that answers 「may this caller edit this field」 already existed and one path already used it: `checkField(object, field, 'write')` in `@object-ui/permissions`, reading the server's `/me/permissions` grant. What had gone wrong is that each form container spelled its own COPY of the strip and of the render pass, and the family had drifted — the same defect class as objectui#10108, one layer up. Measured on one record with one permission set: the simple form and the modal withheld `score` while the drawer sent it, and the drawer rendered it as a live input while the other two rendered it disabled. One family, three answers; the third container carried neither half.
  
  **What changed, in observable terms.**
  
  - The field-level verdict now arrives at the ONE outbound filter as a predicate (`sanitizeFormData`'s `canEdit`), instead of as a strip loop written out after each container's call. ⚠️ `DrawerForm` previously sent every displayed field regardless of the caller's field permissions; it no longer does. `ObjectForm` and `ModalForm` already withheld the refused field, and still do — their loops were correct, they were just copies.
  - The render pass is likewise one function for all three containers. ⚠️ `DrawerForm` previously drew a field the caller may read but not edit as a live input; it now draws it read-only and disabled, exactly as the other two already did. A field the caller may not READ is dropped, also as before.
  - Both halves stay fail-open with no `PermissionProvider` / `MePermissionsProvider` mounted, unchanged: a standalone form, a designer preview and a guest surface have no resolvable principal, and the server still enforces.
  - A lookup's selected chip no longer offers its remove ✕ when the field is disabled. ⚠️ This is how BOTH refusals reach the widget — a field the object declares `readonly` is folded into `disabled` by the form's section builder, and a field the permission set refuses is marked disabled by the pass above — so a reporter could previously clear a master-detail parent the server would then refuse to unset. The trigger and the browse button were already disabled; the chip's ✕ was the one control the gate had missed. The chips themselves stay: the value is readable, only the affordance goes.
  
  **Deliberately not here.** Submitting only DIRTY fields is objectui#10156, filed with its own risk argument (a false CLEAN silently drops a user's edit and returns 200). Naming the refused field in the 403 instead of the generic console message is owned by the producing side.
- 2dd4d3f: An edit form now writes only the fields that changed (objectui#10156).
  
  **Clause-②: no.** No exported symbol, type or prop changes. `@object-ui/plugin-form` publishes `.` only, from `index.tsx`, and `index.tsx` re-exports neither `sanitize` nor `masterDetailTx`. After a build, `dist/index.d.ts` names none of the new helpers. The change is in what the client sends, and ⚠️ in what a host `submitHandler` receives in edit mode (see below).
  
  **Before.** A master-detail child row already sent only the cells that differed from its loaded snapshot (objectui#10108). The other two edit payloads did not. The plain record edit `PATCH` and the parent operation of a master-detail batch sent every sanitized field on every save, including fields the user never touched. With the concurrency guard, a `409` followed by **Overwrite** therefore rewrote every field, not only the ones this user changed.
  
  **What changed, in observable terms.**
  
  - In edit mode, `ObjectForm`, `ModalForm` and `DrawerForm` compare their save with the record they read through `findOne`, and write only the fields that differ. The parent operation of a master-detail batch follows, because its header is a simple `ObjectForm`.
  - There is one comparison, shared with the master-detail child rows. It sends anything it cannot prove unchanged. `null` and `undefined` count as the same value. `null` and `''` are different. So are `5` and `'5'`, a lookup id and its expanded object, a `Date` and a date string, and two objects whose keys come in a different order. A field the form changed by itself after the read, such as a cascade clear, is sent.
  - A save with nothing changed still sends the full sanitized payload. It stays a real request, with the same concurrency guard and a real server record for `onSuccess`.
  - A form that did not read the record itself still sends every field. That covers a create, a record supplied as `initialData`, and inline `customFields`.
  - After a successful save, the form counts the fields it just wrote as saved. A form that stays open compares its next save with the record as it is now. Changing a field back to its first-read value is therefore still sent.
  - The concurrency guard is unchanged by this rule. The update carries `ifMatch` = the `updated_at` the form read (after a save, a form that stays open sends the `updated_at` that save returned instead, objectui#10565), and a `409` still offers **Keep editing** or **Overwrite**. **Overwrite** now resends only the changed fields.
  - ⚠️ A host `submitHandler` on an edit form receives the payload the form would have written. That is the changed fields, or the full sanitized payload when nothing changed. A host that needs the whole record must read it itself. In this repository, only `MasterDetailForm` passes a `submitHandler` to an edit form. Its header form receives the changed fields. Its row editor has no `recordId`, so it still receives every value.
  - The JSDoc of `ObjectFormSchema.submitHandler` in `@object-ui/types`, and its copies on `ModalFormSchema` and `DrawerFormSchema`, now say what an edit-mode handler receives.
  
  **Not covered at this change.** The `tabbed`, `wizard` and `split` variants had save paths of their own and still sent every value they held. That included a master-detail header laid out `tabbed`, and a simple form whose mobile `stepper` option shows it one step at a time through the wizard.
  
  ⚠️ **Dated note, 2026-09-25 — those variants have since been covered — objectui#10563.** Later in this same release the `tabbed`, `wizard` and `split` save paths, the `stepper` route and a master-detail header laid out `tabbed` write through the same sequence as the simple form: the same strip, and on an edit the same comparison against the record they read. The rest of this entry is kept as the reading of this change; the objectui#10563 entry states what those layouts now send.
- b809375: A `record:line_items` grid no longer offers a cell the CALLER may read but not edit (objectui#10163).
  
  **What it was.** `80c54122e` taught the record-form containers to render a field the caller's permission set marks `editable: false` as disabled, through one shared render pass. The line-items panel stayed outside that pass: it read `readonly` and nothing else, so on the same page the same column rendered as a live, editable cell — inviting an edit the server refuses.
  
  **What changed, in observable terms.**
  
  - The panel's columns now go through the same render pass the form containers use, adapted to the grid: a column the caller may read but not edit renders its cells locked (on loaded rows and on the entry row alike), and a column the caller may not read is omitted, exactly as the forms omit such a field. Columns the caller may edit are unchanged.
  - Adding and removing lines are unchanged: they still follow the panel's `readonly`.
  - With no permission provider mounted the grid is exactly as before — every cell editable. That fail-open posture is objectui#10161's and is not moved here; the server still enforces.
  
  **Clause-②: no** — no exported symbol is added, removed, renamed or retyped. The new column adapter lives in a module `@object-ui/plugin-form`'s entry does not re-export. No authored key changes meaning and no accept set is relaxed.
  
  **Not in this entry.** The master-detail form's own child grid (`object-master-detail-form`) is covered by the companion objectui#10163 entry.
- 6099dd8: A master-detail form's child grid no longer offers a cell the CALLER may read but not edit (objectui#10163).
  
  **What it was.** The companion objectui#10163 entry routed the `record:line_items` panel's columns through the render pass the record-form containers share. The master-detail form's own child grid (`object-master-detail-form`) renders through the same line-items widget and read no field-level permission, so a child column the caller's permission set marks `editable: false` rendered as a live, editable cell — inviting an edit the server refuses.
  
  **What changed, in observable terms.**
  
  - Each child collection's columns now go through that same pass: a child column the caller may read but not edit renders its cells locked (on loaded rows and on the entry row alike), and a child column the caller may not read is omitted, exactly as the line-items panel does. Columns the caller may edit are unchanged.
  - With no permission provider mounted the grid is exactly as before — every cell editable. That fail-open posture is objectui#10161's and is not moved here; the server still enforces.
  - The per-row "expand to full form" editor is unchanged: it is a record form and already rendered through the form containers' pass.
  
  **Clause-②: no** — no exported symbol is added, removed, renamed or retyped, and no prop changes. No authored key changes meaning and no accept set is relaxed.
- a04b06d: A wizard no longer writes a record without a file whose upload was still running when the user
  pressed Next (objectui#10180).
  
  To reproduce: pick a file on a wizard step, press Next before the upload finishes, then press
  Create on the last step before the upload settles. The record was written WITHOUT the attachment
  and the wizard reported success.
  
  The upload itself was never cancelled. `FileField` and `ImageField` do not abort an upload
  when their step unmounts, and when it finishes the value still reaches the form. What went
  missing was the upload's REPORT. A widget publishes "an upload is in flight" as its own
  React state, so leaving the step unmounted the widget and ended the report while the
  upload kept running. The final-commit gate objectui#10166 put on the wizard then read
  "nothing uploading": Create was enabled and labelled "Create", and pressing it in that
  window wrote the record before the file arrived.
  
  `FileField` and `ImageField` in `@object-ui/fields` now also hold the enclosing uploading
  scope for the upload's own lifetime; `FileCell`, the line-item grid cell, does not. The hold
  is taken when the upload starts and released once the upload settles, whether or not the
  widget is still mounted: after the value has been handed to the form when it succeeds, and
  on a failure too. While a file from an earlier step is still uploading, the wizard gives the
  same answer objectui#10166's gate gives for any other in-flight upload. Create reads
  "Uploading…" and is disabled, the wizard shows the reason it already gives, and a submit
  that reaches it anyway is refused, not queued. A Create pressed once the upload settles
  writes the record with the file. `Next` is not gated, and no new element or message is
  introduced: the label and the reason are the ones objectui#10166 added.
  
  No exported symbol, prop or type changes. `useUploadingScope().anyUploading` now stays
  true until an upload that `FileField` or `ImageField` started inside the scope has settled,
  instead of going false when that widget unmounts. A widget that publishes only through the
  exported `useUploadingSignal` still releases its report when it unmounts, as before, so an
  upload such a widget leaves running after it unmounts is not visible to the scope. A hold
  can last only as long as its upload is unsettled, which is the same limit a mounted widget's
  report already has.
- 88a4ef6: fix(plugin-form): `DrawerForm` no longer paints an editable form before the record it edits has loaded
  
  Opening an edit drawer showed the form empty and editable while the record read
  was still in flight, and when the record arrived it replaced whatever had been
  typed there — the value was gone from the screen and from the save, with no
  warning. The drawer already refused this when switching from one record to
  another; it now refuses it on the first load too, keeping its loading state
  until the record read lands.
  
  `DrawerForm` builds its fields and reads its record in two effects that both run
  when the object schema arrives. The field-building effect used to end the
  loading state unconditionally; it now leaves that to the record read whenever
  one is outstanding.
- 6ea68e6: fix(plugin-form): the default `object-form` layout draws a section's members in the order the section lists them, and applies each section entry's overrides
  
  With explicit `sections` and no `formType`, `ObjectForm` resolved each
  section's members with a name filter over the form's field list. The members
  came out in the order of that list (top-level `fields`, or the object's own
  field order), not in the order the section wrote them, and a section entry
  written as a spec `FormFieldSchema` object (`{ field: 'note', label: …,
  required: true }`) kept only its `visibleOn`, `colSpan` and `span`. Every other
  override was dropped without a warning. An authored `required: true` was
  therefore not enforced, and `label`, `readonly`, `hidden`, `helpText`,
  `placeholder`, `options`, `min` / `max`, `widget` and `visibleWhen` did nothing.
  The `drawer`, `modal`, `tabbed`, `wizard` and `split` layouts already honoured
  all of them, so the same `sections` block laid out differently depending on
  `formType`.
  
  The default layout now builds sections the way the other five do. Members
  render in the section's order, and every entry override applies: `required`
  refuses an empty submit, and `visibleWhen` hides the member until the record
  satisfies it. Two things stay as they were. First, a section member that the
  top-level `fields` does not list is still dropped, with its console warning,
  because the two keys intersect. Second, at this change the form's own field
  definition remains the starting point for an override, so an override does not
  lift a managed object's field lock, and field-level security still hides or
  locks each member. The same fix reaches `object-master-detail-form`, whose
  parent form renders through this layout.
  
  ⚠️ **Dated note, 2026-09-25 — the managed-object field lock no longer rides the form's own field definition — objectui#10612.**
  Later in this same release the lock moved out of this layout's field generator
  into the one field-gate step every layout draws its fields through, after the
  section builder and together with field-level security. An override still does
  not lift the lock, but the reason is now that the lock is applied after the
  override, on every layout, rather than that it rides the definition the
  override starts from. The rest of this entry is kept as the reading of this
  change.
- e0f8202: The `tabbed`, `wizard` and `split` form layouts now write what the simple form writes (objectui#10563).
  
  **Clause-②: no.** No exported symbol, type or prop changes. The shared sequence lives in an internal module that `index.tsx` does not re-export. The change is in what the client sends, and ⚠️ in what a host `submitHandler` receives from these layouts (see below).
  
  **Before.** The simple form, `ModalForm` and `DrawerForm` strip a save before sending it, and on an edit they send only the fields that differ from the record they read (objectui#10108, `80c54122e`, objectui#10156). `TabbedForm`, `SplitForm` and `WizardForm` did neither. An edit sent every value the form held: `id`, `owner_id`, `created_by`, `updated_at`, formula columns, and fields the caller's field-level security refuses. The server answered with a `403` or an unknown-field refusal. A create seeded with a whole record, such as a copy of an existing one, posted those columns too. A simple form whose mobile `stepper` option shows it one step at a time renders through `WizardForm`, so it had the same defect.
  
  **What changed, in observable terms.**
  
  - In edit mode, the `tabbed`, `wizard` and `split` layouts and the `stepper` route write only the fields that differ from the record they read with `findOne`. They use the same comparison as every other layout. A save with nothing changed still sends the full stripped payload, with the same concurrency guard.
  - On every save, create or edit, these layouts drop the fields a form never writes. That means server-owned columns, computed, formula and read-only columns, keys the object does not declare, and fields the caller's field-level security refuses. A field whose name is on the server-owned roster, such as `owner`, is not written even when an object declares it as an ordinary field. The other layouts already worked this way.
  - A field the caller may read but not edit now renders disabled on these layouts, as on the others, also when a section names it by a bare string. Before, it rendered as a live input. With the strip above, a value typed there would have been dropped while the save reported success.
  - After a save succeeds, a form that stays open compares its next save with the record as it now is.
  - ⚠️ A host `submitHandler` on one of these layouts now receives, in edit mode, the payload the form would have written. That is the changed fields, or the full stripped payload when nothing changed. A master-detail header laid out `tabbed` therefore sends only its changed fields in the parent operation, as a `simple` header already did.
  - With inline `customFields`, the object definition is not used for the strip, as on the simple form. An inline member may name a field the object does not declare, and its value is still sent.
  - An empty field whose runtime default the server resolves is left out of the payload whenever the form has no persisted record: `mode: 'create'`, or no `recordId`. That is the rule the simple form and the seeding of these layouts already use. Before, these layouts left it out only when `mode` was `create`.
  - The JSDoc of `ObjectFormSchema.submitHandler` in `@object-ui/types` no longer lists these layouts as exceptions. The copies on `TabbedFormSchema`, `SplitFormSchema` and `WizardFormSchema` now say what an edit-mode handler receives.
- cc07476: A master-detail edit form that stays open after a save no longer re-creates the line items it just created, re-deletes the ones it just deleted, or drops a line cell changed back to its first-read value (objectui#10564).
  
  **Clause-②: no.** No exported symbol, type or prop changes. The change is in what the form's next save sends.
  
  **Before.** The form diffed every save against the child rows it read when it opened. A host that keeps the form mounted after a save (an `onSuccess` that does not navigate away) therefore got:
  
  - a second copy of a line the first save created, because that row never learned its id and was created again on the next save;
  - a second `delete` of a line the first save had already deleted;
  - a lost edit when a line cell was changed, saved, and changed back to its first-read value: the second save sent no line operation and still reported success, and the server kept the first save's value.
  
  **What changed, in observable terms.**
  
  - After a successful edit save, the rows that save created take the ids the batch returned for them, and the collection's baseline takes on what the save wrote. The next save compares with the lines as they now stand. This is the same rule the parent record already followed after a save (objectui#10156).
  - A save that fails advances nothing, neither the parent nor the lines, so a retry still sends every operation.
  - The lines take no input while a save is in flight (objectui#10631), so nothing typed during a save can separate a line the save created from its id.
  - Create mode is unchanged: a successful create still clears the lines and the header for the next entry.
- f99f9cd: An edit form that stays open no longer meets the conflict dialog over its own earlier save (objectui#10565).
  
  **Clause-②: no.** No exported symbol, type or prop changes. The change is in which `ifMatch` an edit save sends.
  
  **Before.** Every edit layout (the simple form, `modal`, `drawer`, `tabbed`, `split` and `wizard`) sent `ifMatch` = the `updated_at` of the record it read with `findOne`, on every save. None of them refreshes that record after a save. The first save moves the stored `updated_at`, so the second save from the same open form sent a version the server no longer held. A server that enforces `ifMatch` answered `409 CONCURRENT_UPDATE`, and the user was offered **Keep editing** or **Overwrite** over a conflict with their own first save.
  
  **What changed, in observable terms.**
  
  - After a save lands, the next save of the same record from the same open form sends the `updated_at` that save returned, for every layout. The **Overwrite** retry counts as a save, so the save after it sends the version the overwrite returned.
  - A genuine conflict still answers `409`: if someone else saves the record between two saves, the dialog still opens.
  - If the form reads the record again and gets a different `updated_at`, the new read's token is sent.
  - A record read without an `updated_at` is still saved without `ifMatch`. When a data source's `update` resolves without an `updated_at`, the next save sends the read's token, as before.
  - What a save writes is unchanged: an edit still sends only the fields that differ from the record the form read (objectui#10156).
- 4a3d500: `object-form` in edit mode re-reads its record when the data-invalidation bus (`notifyDataChanged` from `@object-ui/react`) reports a change to that record, its object, or everything (objectui#10572). The re-read is gated on pristine: an untouched form refreshes in place without remounting, while a form holding unsaved input keeps both the typed values and the version token its edit started from, so a real conflict still surfaces at save. One held re-read is replayed once the edit is saved or the form returns to pristine. A change to another record of the object reads nothing.
- 41dcbd5: Every `object-form` layout now locks a managed object's fields, as the simple form does (objectui#10612).
  
  **Clause-②: no.** No exported symbol, type or prop changes. The shared step lives in `fieldWriteGate.ts`, an internal module that `index.tsx` does not re-export. What changes is which inputs the `drawer`, `modal`, `tabbed`, `split` and `wizard` layouts draw enabled.
  
  **Before.** ADR-0092 D4 locks a form on a managed object: when the object's CRUD affordance for the form's mode is closed, every field is disabled. The affordance comes from the object's `managedBy` bucket, its `userActions` opt-in (`create` on a create form, `edit` on an edit form) and the server's effective API operations. Only the simple form applied this lock, inside its own field generator. The `drawer`, `modal`, `tabbed`, `split` and `wizard` layouts drew live inputs on, for example, a `managedBy: 'better-auth'` object with no `userActions.create`, and the server then refused the save. The layouts disagreed with each other on the same object for the same user.
  
  **What changed, in observable terms.**
  
  - The `drawer`, `modal`, `tabbed`, `split` and `wizard` layouts, flat or sectioned, now disable every field of an object whose affordance for the form's mode is closed. This covers a managed bucket that does not open the mode, and any object whose `create` or `update` the server's effective API operations deny. The simple form did this already.
  - The lock and field-level security now run as one step that every layout calls on the fields it has resolved. A field the caller may not read is dropped, and a field they may read but not edit is locked, on every layout, as before.
  - ⚠️ On the simple form, an inline `customFields` member, and a section entry already written as a full field definition, are now locked with the rest of a managed object's fields. The lock used to be set only on the fields the simple form generated from the object, so those two escaped it.
  - The lock sets `disabled` only, as it did on the simple form, and the submit button stays on screen on every layout. The server's write guard is still what refuses the write. The notice that explains the lock, and the wizard's disabled Next, come with objectui#11000.
- 5c61e52: A master-detail form no longer takes input into its lines, or sends a second batch, while its save is in flight. A slow save can no longer write the same records twice, or leave the lines it created without their ids (objectui#10631).
  
  **Clause-②: no.** No exported symbol, type or prop changes. The line-item grids are given the `disabled` prop they already had.
  
  **Before.**
  
  - Save re-armed 1.5 s after it was clicked, whatever the batch was doing. With a batch slower than that, a second click sent a second batch built from the same baseline. In edit mode the lines that save created were created twice; in create mode the whole document, parent and lines, was.
  - The lines stayed editable during the save. A line the save creates takes the id the batch returns for it only while it is still the row object the batch was built from, and a grid with a sort field (a child field named `position`, `sort_order`, `sequence`, `line_no`, `line_number` or `sort`) replaces every row object on any change. One keystroke in such a grid during the save left every line the save created without its id, and the next save deleted and re-created all of them.
  - A save started by submitting the header form without the Save button (an implicit submission, when the header has a single text input) left Save and the lines enabled, and a second such submit sent a second batch.
  
  **What changed, in observable terms.**
  
  - Save stays disabled and reads "Saving…" until the batch succeeds or fails. A failed batch re-enables it, and the refusal is shown as before. The 1.5 s release is kept for a submit that never reaches the batch, such as a header that fails validation, so Save is never left stuck.
  - While a save is in flight every line-item grid is disabled: no cell takes input, and there is no empty trailing row, add, duplicate, remove or reorder. An open row editor ("expand to full form") is disabled too, "Apply" included. Both take input again once the save has settled.
  - A header-form submit that arrives while a batch is in flight is refused and sends nothing. The host's `onError` hears of it, and the save that is running keeps Save disabled until its own outcome.
  - The header fields stay editable during the save. In edit mode an edit made there is kept and sent by the next save; in create mode the header still clears for the next entry once the create lands.
  - The `record:line_items` panel's grid is disabled while its own save is in flight. That panel reloads its rows once the save lands, so a line edited in the meantime used to be overwritten by the reload, with the panel reading clean.
- 1ea21c4: fix(plugin-form): `ModalForm` no longer paints an editable form before the record it edits has loaded
  
  Opening an edit modal showed the form empty and editable while the record read
  was still in flight. When the record arrived it replaced whatever had been
  typed, and the save that followed sent the whole record with its original
  values. The value was gone from the screen and from the save, with no warning.
  The modal now keeps its loading state until the record read lands, as the edit
  drawer has done since objectui#10190.
  
  `ModalForm` builds its fields and reads its record in two effects that both run
  when the object schema arrives. The field-building effect used to end the
  loading state unconditionally. It now leaves that to the record read whenever
  one is outstanding, through the same check the drawer uses, which both
  containers now share.
- f9c06ef: Every data node that sends its own authored `filter` into a query now resolves the spec's context tokens first (objectui#10666). With `filter: [['owner', '=', '{current_user_id}']]` these nodes used to send the literal token; they now send the signed-in user's id, and `{current_org_id}` resolves to the active organization:
  
  - `object-calendar`, `object-map` and `object-tree`, on both the object query and the inline (`provider: 'value'`) query;
  - `object-gantt`, `object-kanban` and `object-timeline`;
  - `record:related_list` and `record:line_items`, where the node's own filter is combined with the parent-record condition;
  - the `element:repeater`, `element:number` (both the `aggregate` filter and the `find` fallback) and `element:record_picker` page elements.
  
  `list-view`, `object-grid` and `object-gallery` already did this, and are unchanged.
  
  **New in `@object-ui/react`: `useResolvedFilter(filter, scope)`.** Pass it a node's authored filter and `useFilterScope()`. It resolves the filter through `@object-ui/core`'s shared `resolveFilterPlaceholders` and holds the result: re-rendering with an equal filter (even one rebuilt inline on every render) hands back the same value, so a fetch effect keyed on it does not run again, while a structurally different filter or a change of signed-in user or organization resolves again. A filter with no token to resolve is handed back as the value you passed in. The hold is the one `list-view` and `object-gallery` used privately; `plugin-list` now imports it from here, and no second copy remains in that package.
  
  What changes for an app:
  
  - A filter with no placeholders reaches the query as before, unchanged.
  - Nodes that re-queried whenever the host rebuilt an equal filter inline (`object-calendar`, `object-gantt`, `object-kanban`, `object-map`, `object-tree`) no longer issue those redundant queries.
  - Date macros such as `{today}` in these nodes' own filters are now resolved in the browser's local time, as they already are for `list-view`, `object-grid` and `object-view`. Before, they reached the server as literals, and the server resolved them in the tenant's time zone.
  
  `@object-ui/types`: the `filter` docblocks on `ObjectMapSchema`, `ObjectTreeSchema`, `ObjectGanttSchema`, `ObjectCalendarSchema`, `ObjectKanbanSchema`, `ObjectChartSchema` and `ObjectGallerySchema` (and the matching zod descriptions) no longer say the filter is forwarded verbatim; they say its context tokens are resolved first. No type changes.
- ee6f6c6: fix(plugin-form): the line-items panel clears its load error when a later load commits rows (objectui#10682, objectui#10683)
  
  The `record:line_items` panel (`LineItemsPanel`) shows one banner, written by a
  failed load and by a failed save. Only the start of a save cleared it, so after
  a failed load the banner stayed over the rows a later load drew, and after a
  failed save it stayed over the rows a later load put in place of the edits it
  was about. Now only the current load writes that banner. When it commits rows it
  clears the banner, whether it holds a failed load's message or a failed save's.
  A load that fails shows its own failure instead. A load that another has
  superseded (another parent record, say, while it was in flight) neither raises
  the banner nor clears it. This is the rule objectui#10578 set for `ObjectGantt`:
  the error is cleared when the current load commits, never when a load starts.
- b526480: fix(plugin-form): a failed read no longer keeps a record form on its error screen after a later read of the same kind succeeds (objectui#10682)
  
  Every layout `ObjectForm` routes to (its default layout, `DrawerForm`,
  `ModalForm`, `SplitForm`, `TabbedForm` and `WizardForm`) reads the object
  schema and then the record before it draws, and shows its error screen ahead of
  the form whenever a load error is set. Both reads wrote that one error and
  nothing ever cleared it. After one failed read, a later read that succeeded
  still wrote its values, but the form stayed on the error screen until it
  remounted. Since objectui#10572 the default layout also re-reads its record in
  place when the data-invalidation bus reports a change to that record, to its
  object as a whole, or to everything, and holds that re-read while the form has
  unsaved input. So one failed background re-read was enough.
  
  Each form now keeps the failure of each read apart and shows the error screen
  while either is set. A read's failure is cleared when a later run of the same
  read commits. A record read that succeeds clears an earlier record failure and
  never a schema failure: after a failed schema read, a record read can only run
  over a schema read earlier, for another object or data source. This is the rule
  objectui#10578 set for `ObjectGantt`, applied per read. Only the current run of each read writes its failure, so a superseded
  read can neither clear the current failure nor raise its own over the current
  values. The error is not cleared when a read starts; it stays until that read
  commits.
  
  A failed background re-read is still reported: no form has a silent mode, so it
  shows the error screen rather than keeping the last good values, and the next
  re-read that succeeds takes the screen back.
- bf14b64: fix(plugin-form): the line-items panel commits only the answer to its current load, a save only to the parent it was issued for, and holds a same-parent reload while it has unsaved edits (objectui#10712)
  
  The `record:line_items` panel (`LineItemsPanel`) loads its rows again whenever
  the parent record or a load input changes. When a load was superseded by a
  newer one while it was in flight (the host moved the panel to another parent,
  say), its answer still landed. Landing last, it replaced the current parent's
  lines (since objectui#10740 the rows it brought were refused as another
  parent's, so the current lines were gone either way); landing first, it ended
  the loading state and drew the grid while the current load was still pending.
  Now a superseded load commits nothing: not the rows, not the end of the loading
  state.
  
  The panel's save reloaded the rows through the `load` it captured when Save was
  clicked. A save that landed after the panel had moved to another parent
  re-read the old parent, its lines were then committed into the new parent's
  panel (and, since objectui#10740, refused there behind the placeholder), and
  its failure was written over the new parent's panel. Now a save reloads only
  while the parent it saved is still on screen, reading the panel's current
  inputs (sort, limit, filter) rather than the ones captured at the click, and a
  save whose parent has left the screen neither re-reads nor reports.
  
  A change to a load input other than the parent (sort, limit or filter) re-read
  the rows while the author had unsaved lines, and the read's commit discarded
  those lines with no signal. Now, as the default record form already does for
  its own background re-read, the panel holds such a change while it has unsaved
  edits for the current parent: no read is issued, the edited lines stay drawn
  and saveable, and the next read that runs (the post-save reload, a parent move,
  or the commit of a same-parent read that was in flight) carries the change.
  While a change is held, the grid shows the rows under the previous sort, filter
  or limit until the panel saves, with no signal. A change while the panel is
  clean, a parent move, and a change of adapter or child object still read as
  before. No prop, export or schema key changes.
- 4345558: fix(plugin-form): a record form keeps what its current read committed when an earlier read lands late (objectui#10712)
  
  Every layout `ObjectForm` routes to (its default layout, `DrawerForm`,
  `ModalForm`, `SplitForm`, `TabbedForm` and `WizardForm`) reads the object
  schema and then the record before it draws. When the form is pointed at
  another record or object while a read is in flight, that earlier read is
  superseded, but two of its writes still landed:
  
  - The default layout and `WizardForm` wrote a superseded record read's values
    over the current record's. If the previous record's answer landed last, the
    form showed the previous record's values under the new record id. If it
    landed first, it ended the loading state while the current read was still
    pending. The other four layouts already ignored such an answer.
  - All six layouts wrote a superseded object-schema read over the current one.
    After an `objectName` or data-source change, the previous object's schema
    could land last, and the current record was then drawn against the previous
    object's fields. A superseded schema read that failed also ended the loading
    state while the current one was pending, on the four layouts whose failure
    branch ends it.
  
  Now a superseded read commits nothing: not the values, not the schema, and not
  the end of the loading state. Each read's failure is still reported only by
  its current run, as objectui#10682 set. No prop, export or schema key changes.
- 704e05b: fix(plugin-form): every `object-form` layout re-reads its record on the data-invalidation bus (objectui#10715)
  
  `object-form` in edit mode re-reads its record when the data-invalidation bus
  (`notifyDataChanged` from `@object-ui/react`) reports a change to that record,
  its object, or everything, gated on pristine (objectui#10572). Until now only
  the default layout did. With `formType` set to `drawer`, `modal`, `split`,
  `tabbed` or `wizard`, the form kept the record as first read: after a change
  another writer announced on the bus, `findOne` stayed at one call on each of
  the five, while the default layout read again.
  
  The five layouts now read the bus by the default layout's rule, which is stated
  once in the package: a pristine form re-reads in place, without remounting; a
  form holding unsaved input keeps the typed values and the version token its
  edit started from, and replays one held re-read once the edit is saved or the
  form returns to pristine; a change to another object, or to another record of
  the object, reads nothing; a create form reads nothing. The re-read runs
  through each layout's own record read, so a re-read a later one has superseded
  commits nothing (objectui#10712).
  
  Two layouts have state of their own. A wizard also holds the re-read while a
  step submitted with Next carries an answer not yet saved, so a re-read never
  discards it, and a re-read never moves the wizard off its current step. A
  closed drawer or modal reads while closed and opens on the fresh values, with
  no further read on open. No prop, export or schema key changes.
- cf00ea8: fix(plugin-form): a wizard goes back to its loading state when it is pointed at another record (objectui#10726)
  
  When a mounted `WizardForm` in edit mode was given another `recordId`, it kept
  drawing the previous record while the new record was read. The previous
  record's values stayed on the current step and could be edited, so anything
  typed in that window was typed into the previous record's values while the form
  already stood for the new record.
  
  The wizard now does what `DrawerForm`, `ModalForm`, `SplitForm` and
  `TabbedForm` already do: a change of record takes it back to the loading state
  until the new record's answer lands. Only a change of record does this. A
  wizard whose record read runs again for the same record, for example because
  the caller rebuilt `initialValues`, stays on screen. A create wizard never goes
  back to loading.
  
  The current step, the completed-step marks and the step error marks carry over
  a record change, as before. No step draws a value of the previous record once
  the new record lands, since every step reads its values from the new record's
  answer. No prop, export or schema key changes.
- 0896838: fix(plugin-form): the line-items panel neither draws nor saves the lines it holds for another parent record (objectui#10740)
  
  The `record:line_items` panel (`LineItemsPanel`) holds one set of rows, replaced
  when a load commits. When the host moved the panel to another parent record
  without a remount and that parent's load failed, the previous parent's lines
  stayed on screen, edits included, drawn editable with Save enabled; Save then
  wrote them under the new parent's id, moving another record's lines to it. A load
  that declined for the new parent (a refused filter) drew the decline's own notice
  but left the same Save enabled over the same held rows.
  
  Now the panel records which parent its held rows belong to, wherever the rows are
  written: a load's commit, or an edit made before any load settled. While that
  parent is not the current one, no held line is drawn (after a failed load a
  placeholder stands where the grid would be, under the failure's banner; after a
  refused-filter decline that filter's own notice stands there, as before; after a
  lost-adapter decline the placeholder stands alone), the Save button is off, and a
  save sends nothing. A load for the current parent that commits
  takes the grid back. Unchanged: a load for the new parent that succeeds replaces
  the rows as before, and a re-load of the same parent that fails keeps the
  author's unsaved edits drawn, editable and saveable under that parent.
- b32e7de: fix(fields): a currency grid column's width is its currency's minor unit, never an authored `scale`; a hydrated currency column's `scale` is reported (objectui#10783)
  
  The line-item grid (`GridField` / `LineItemsField`) no longer reads `scale` on a
  `currency` column. The currency's ISO 4217 minor unit decides both the width a
  computed amount is stored at and the places the cell shows: whole yen for JPY,
  two places for USD, three for KWD, whatever `scale` the column carries.
  `@objectstack/spec` 17.5.0 refuses `scale` on an inline grid column that
  declares `type: 'currency'` (ruling B on objectstack-ai/objectstack#19629,
  ruling 乙 on objectstack-ai/objectstack#19910), and the grid now matches it.
  `scale` on a `number` column is unchanged.
  
  A column that declares no `type` and takes `currency` from its child field, such
  as `inlineColumns: [{ name: 'amount', scale: 2 }]` over a currency `amount`
  field, still passes the spec, which cannot see the child field's type. The
  master-detail form's column hydration now reports such a `scale` on the console,
  once per column, naming the column and the child object, instead of leaving it
  unread in silence. It reports a declared currency column that carries `scale`
  too, because a form view's `subforms[].columns` is not judged by the spec. The
  column still renders, at its currency's minor unit; delete the key.
  
  **Behaviour change** for a currency column with an authored `scale`: a computed
  amount is stored and shown at the currency's minor unit instead of at that
  `scale`. A JPY tenant's column with `scale: 2` used to show `¥1,234.57` and now
  shows `¥1,235`.
- ed76b1b: fix(plugin-report,plugin-form): a dataset report and an authored-parent `record:line_items` panel re-read on the data-invalidation bus
  
  The one fetch every dataset report presentation runs through (the tabular and
  summary table, the matrix, the embedded chart, each joined block) now names the
  `useDataInvalidation` nonce for the dataset's base object, the object the
  query's answer names. So a write declared on the bus (`notifyDataChanged`, as a
  page action over raw HTTP does) re-reads a `report` / `spec-report` block in
  place: the rows on screen stay drawn until the answer replaces them, where
  before the block dropped back to "Running report…". The `spec-report` a
  drill-down drawer opens for `drillDown.report` re-reads the same way. A report
  whose answer names no object does not subscribe. A re-read that fails shows the
  error in place of the rows and keeps listening, so the next such write re-reads
  the report; a first load that fails, or a new selection, listens to nothing
  until an answer names its object.
  
  The child-row read of `record:line_items` now names the nonce for its child
  object, so a panel with an authored `parentId` / `recordId` (one a stored page
  holds with no record context) re-reads its lines after such a write. A re-read
  of the lines on screen keeps the grid drawn, taking no input until the answer
  lands. While the panel holds unsaved edits the re-read is held, and the save's
  reload carries it, as for any other re-read of this panel.
  
  Before, both refreshed after such a write only when their host remounted them,
  and `PageView` is about to stop doing that (objectui#10519).
  
  ⚠️ **Dated note, 2026-10-02 — `spec-report` is retired — objectui#11440.**
  Later in this same release `@object-ui/plugin-report` stopped registering `spec-report`, an alias of
  `report`, and the drill-down drawer renders `drillDown.report` as `{ type: 'report', report }`. So
  "a `report` / `spec-report` block" above now reads a `report` block, and "The `spec-report` a
  drill-down drawer opens" reads the `report` node it opens; both re-read the same way.
  `.changeset/11440-retire-spec-report.md` states what ships. The rest of this entry is kept as the
  reading of this change.
- de1b879: fix(plugin-form,components): an edit-mode `object-master-detail-form`'s detail lines and `element:record_picker`'s options re-read on the data-invalidation bus
  
  An `object-master-detail-form` in edit mode now reads the bus for each detail
  collection's child object: a write declared there (`notifyDataChanged`, as a
  page action over raw HTTP does), or an unscoped `'*'`, re-reads that
  collection's lines in place, and the rows and the baseline the next save diffs
  against move together. A collection only re-reads for its own child object. The
  header already re-read through its own form. While a collection holds lines the
  user has changed since they were last read or saved (compared the way the save
  compares rows, with the link to the parent set aside), or while the row editor
  ("Open row") is open on it, its re-read is held. It runs once, when the row
  editor is closed and either the lines have been changed back or this form's
  save has landed. A line typed while a re-read is in flight, in the grid or in
  the row editor, is kept, and the re-read is held behind it; an open row editor
  is never reset by a re-read. A re-read that fails keeps the lines on screen.
  `object-form` with `subforms`, which renders the same form, re-reads the same
  way.
  
  `element:record_picker` now re-reads its options when the bus reports a write to
  the object it queries. The re-read keeps the control enabled over the options on
  screen (no "Loading…") and never touches the bound page variable. If the bound
  record is no longer among the options, the variable keeps its value and the
  control shows no label until a later read offers that record again.
  
  Before, both refreshed after such a write only when their host remounted them,
  and `PageView` is about to stop doing that (objectui#10519).
- e3782d2: docs(plugin-form): the README's authored `object-form` examples write their props in the `properties` bag (objectui#10859, batch 4)
  
  The multi-step and metadata-route examples now author `{ "type": "object-form", "properties": { … } }`, the spelling `@objectstack/spec`'s `ComponentPropsMap['object-form']` row declares and `objectui validate` now requires. The example that mounts `WizardForm` directly keeps the flat `schema` prop: a component mounted without `SchemaRenderer` receives the node as the renderer reads it after the hoist. No runtime change.
- 9b85600: An `object-form` whose `title`, `description`, `submitText`, `cancelText`, `nextText`, `prevText` or `successMessage` is a per-locale map now shows the viewer's language instead of failing to render (objectui#10993).
  
  **What it was.** `@objectstack/spec` types these seven members of `object-form` as `I18nLabel`: a plain string or an inline per-locale map such as `{ en: 'Save order', 'zh-CN': '保存订单' }`. `ObjectForm` handed all seven raw to the presentation its `formType` picked, and every presentation that displays one renders it as a React child. A map therefore threw "Objects are not valid as a React child", and the node rendered `Component "form" failed to render` instead of a form.
  
  **What changed, in observable terms.**
  
  - `ObjectForm` resolves the seven with `pickLocalized` against the active UI language (`useObjectTranslation().language`), once, before it picks a presentation. So the simple, tabbed, split and wizard forms, the drawer and modal presentations, and the master-detail route all receive the entry for the viewer's language, with the fallback chain `pickLocalized` applies.
  - A plain string renders exactly as authored. With nothing authored, every presentation shows the default label it showed before.
  - A map with no string entry resolves to nothing, so the presentation's default label shows.
  - `object-view`'s `form` slot takes `ObjectFormSchema`'s keys, so its `form.title` and `form.description` are `I18nLabel` too. `ObjectView` draws its own drawer and modal header around the form, and it now resolves both the same way, against the same UI language, where it used to read them raw.
  - The `object-form` registration declares both arms for the seven keys, `type: ['string', 'object']`, with descriptions that teach the per-locale map. The manifest built from `ComponentRegistry.getPublicConfigs()` therefore no longer makes `validateTree` report `type-mismatch` on a locale map for these keys. A value that matches neither arm, such as a number, is still reported.
  
  **Types.** In `@object-ui/types`, `ObjectFormSchema.title`, `.description`, `.submitText`, `.cancelText`, `.nextText`, `.prevText` and `.successMessage` widen from `string` to `I18nLabel`, matching the spec row. The zod mirror's `title`, `description`, `submitText`, `cancelText` and `successMessage` widen from `z.string()` to the spec's `I18nLabelSchema`, by reference, so `safeValidateSchema` accepts a locale map on them; a number is still refused at the member. `nextText` and `prevText` stay unmirrored, as before. Code that writes these members compiles unchanged. Code that reads one of them off an `ObjectFormSchema` and uses it as a `string` no longer compiles: resolve it first, for example with `pickLocalized` from `@object-ui/i18n`.
  
  **Clause-②: yes** — seven members of the exported `ObjectFormSchema` type, and five members of its zod mirror, widen from a string to `I18nLabel`, and the registration's `inputs` for the seven keys widen from `'string'` to `['string', 'object']`. Nothing that was accepted before is refused now.
  
  **Correction, 2026-09-30 (objectui#6152).** The **Types** paragraph above says `nextText` and `prevText` stay unmirrored. That was true when this change was written, and it no longer is: objectui#6152 (PR #11125) mirrors both, by the same reference to the spec's `I18nLabelSchema`, so `safeValidateSchema` now judges them as it judges the other five: a locale map is accepted, and a number is refused at the member.
- 2eaf5be: `WizardForm`'s own chrome now reads the locale packs (objectui#10999). The
  default Cancel, Back, Next, Submitting, Create and Update labels, the
  "Step x of y" counter, the step indicator's label for a step that declares no
  `label`, the indicator's accessible name, and the notice on a step with no
  fields were English literals, so a wizard in a zh session showed `Cancel`,
  `Step 1 of 3` and `Next` beside a Chinese UI. They now resolve through the
  wizard's existing `createSafeTranslation` hook, the way the rest of
  plugin-form's chrome does.
  
  An authored `cancelText`, `prevText`, `nextText` or `submitText` still renders
  exactly as authored, in every locale: only the defaults are localized, and the
  four keys stay plain strings.
  
  Five of the strings reuse keys the packs already carried: `common.cancel`,
  `common.next`, `form.create`, `form.update`, and `form.stepOf`, a key that
  `pnpm check:i18n-dead-keys` listed as read by nothing until now. Five are new
  under `wizard.` in all ten packs: `back`, `submitting`, `stepFallback`,
  `progressLabel` and `emptyStep`. The wizard gets its own `back` rather than
  `common.back` because zh words a wizard's step back ("previous step", the term
  `grid.import.back` and `grid.bulk.back` already use) differently from a page's
  back ("return").
  
  The zh value of `form.stepOf` gains the spaces around its numbers that the zh
  pack's other position counters, such as `table.pageInfo` and
  `detail.recordOf`, already carry.
  
  **One rendered English string changes**: the final button's in-flight label was
  typed with three ASCII full stops and is now `Submitting…` with the typographic
  ellipsis, because it is a pack value now and `ellipsis-glyph-3878.test.ts`
  holds every pack value to U+2026. Every other English default renders the same
  text as before.
- bf7ab35: A record form whose fields are all locked because the user may not create (or
  edit) records of its object now says so (objectui#11000). The ADR-0092 D4 lock
  disables every field when the object's affordance for the form's mode is
  closed: the object's `managedBy` bucket keeps it closed, or the server's
  effective API operation set for the user lacks `create` (or `update` on an edit
  form). Until now nothing on the form said why, and a wizard's Next stayed
  enabled.
  
  - Every form layout that draws the lock (the default form, `drawer`, `modal`,
    `tabbed`, `split` and `wizard`) renders one notice above the fields, such as
    "You don't have permission to create Project records. The fields are
    read-only." It names the object by its label, translated when the app's
    locale bundle translates it, and names `create` on a create form or `edit` on
    an edit form. It is announced as a status (`role="status"`).
  - The notice reads the same verdict the lock does, so it appears exactly when
    every field is locked for that reason. A field locked on its own (one the
    user may read but not edit, or one declared `readonly`) shows no notice.
  - A wizard does not walk a user who cannot submit through its steps: while the
    lock holds, Next and the final submit button are disabled, and the step
    indicator does not jump forward even with `allowSkip`. Cancel and Back stay
    usable, and every step is still shown. A user whose affordance is open sees
    no change.
  - Two keys are new in the `form` namespace of all ten packs:
    `noPermissionToCreate` and `noPermissionToEdit`, each with an `{{object}}`
    placeholder.
  
  The lock itself is unchanged, and so is the Save button of the non-wizard
  layouts.
- 51c2949: The form family's own feedback chrome now reads the locale packs (objectui#11039). The default success toast, the thank-you heading, the loading line, the load-failure heading and the default submit and cancel labels were English literals, so a zh session saw `Created`, `Thanks!`, `Loading form...` and `Error loading form` beside a Chinese UI. They now resolve through the i18n catalogue, the way `WizardForm`'s footer has since objectui#10999.
  
  **What moved.**
  
  - `@object-ui/plugin-form`, across the presentations `object-form` routes to:
    - The success toast when no `successMessage` is authored: `form.created` after a create, `form.saved` after an edit (the default arm and `WizardForm`), and `MasterDetailForm`'s built-in save toast, whose "… saved" after an authored `title` is `form.savedNamed`.
    - The note that rides that toast when a declared `navigateOnSuccess` was refused: `form.navigateRefused`. The submitter reads it, as the toast's description.
    - The thank-you heading when a `thank-you` submit behaviour declares no `title` (the default arm and `WizardForm`): `publicForm.thankYouTitle`.
    - The loading line of the default arm, `TabbedForm`, `SplitForm`, `WizardForm` and `DrawerForm`: `publicForm.loading`.
    - The heading of the load-failure panel in those five and `ModalForm`: `form.errorLoading`.
    - The default submit label, `form.create` or `form.update`, in the default arm, `TabbedForm`, `SplitForm`, `DrawerForm` and `ModalForm`; the default Cancel of `DrawerForm` and `ModalForm`, `common.cancel`; and `MasterDetailForm`'s default Save, Create and Cancel, `common.save`, `form.create` and `common.cancel`.
  - `@object-ui/console`: the form page (`/f/:slug` and `/forms/:name`) reads its loading line from `common.loading`, its success toast from `form.submitted`, and its default thank-you heading and message from `publicForm.thankYouTitle` and `publicForm.thankYouMessage`, through the `I18nProvider` that `main.tsx` mounts above every console route.
  - `@object-ui/i18n`: six keys are new under `form.` in all ten packs: `created`, `saved`, `savedNamed` (`{{title}}`), `submitted`, `errorLoading` and `navigateRefused`. The three `publicForm.` keys were already in all ten packs with nothing reading them (`pnpm check:i18n-dead-keys` listed them as confirmed dead), and say the same thing. The zh value of `publicForm.thankYouTitle` ends with a full-width exclamation mark instead of an ASCII one.
  
  **Authored values still win.** An authored `successMessage`, `submitText` or `cancelText`, a plain string or a per-locale map, and a `thank-you` behaviour's own `title` and `message`, render as authored in every locale. Only the defaults are localized. No schema key is added, renamed or retyped.
  
  **Three English strings change their rendered text**, because each is now the value of a key whose English differs from the old literal:
  
  - the loading line, `Loading form...` with three ASCII full stops, is now `Loading form…` with the typographic ellipsis;
  - the thank-you heading, `Thanks!`, is now `Thank you!`, in the default arm, `WizardForm` and the form page;
  - the form page's default thank-you message, `Your submission has been received.`, is now `Your submission has been received successfully.`
  
  Every other English default renders the same text as before. With no i18n provider mounted, plugin-form's forms still render English from their defaults tables, which `pnpm check:i18n-keys` holds byte-identical to the `en` pack.
- 559a2e2: fix(plugin-form): `object-form`'s `modalCloseButton: false` hides the modal's close button
  
  An author can now hide the close (X) button of a modal form. `modalCloseButton`
  was declared on `ObjectFormSchema` and on the `object-form` registration, and
  `ObjectForm`'s modal route forwarded it, but `ModalForm` never read it: `false`
  still drew the X, with no effect and no error. `ModalForm` now honours it on both
  of its dialog arms (the flat form and the `subforms` master-detail form). Only an
  explicit `false` hides the button; unset and `true` keep it. With the X hidden the
  modal still closes on Escape, and on the Cancel action when that is shown.
  
  `@object-ui/components`: `MobileDialogContent` gains an optional `showCloseButton`
  prop, default `true`, named after upstream Shadcn's `DialogContent` prop of the
  same purpose. `false` leaves the close button out of the DOM. Existing callers are
  unchanged. The component's exported props type gains this one optional member,
  which is why this package takes a minor bump.
- 55a12a8: The grid field reads each field-level key under the one spelling `GridFieldMetadata` declares (objectui#11070, round 8).
  
  `GridFieldMetadata` declared `allow_reorder` and the docs taught it, while `GridField` read `reorderable`, so `allow_reorder: false` still drew a drag handle on every row. The widget also read its footer total under three spellings, and read four keys that no face declared. Each key now has one spelling, and that spelling is declared and read:
  
  - **Reorder (`@object-ui/fields`).** `GridField` reads `allow_reorder`. `allow_reorder: false` removes the drag handles. The undeclared `reorderable` is no longer read; this round's census found no writer of it in either repository.
  - **Total (`@object-ui/types`, `@object-ui/fields`).** `GridFieldMetadata` declares `total_field`, the one spelling the grid reads. It names the CHILD column summed into the footer, which is the spec's `amountField` (`inlineAmountField` on a `master_detail` field, `subforms[].amountField` on a form view). It is not the spec's `totalField`, the parent field a master-detail save writes the sum to. The `amount_field` and `amountField` reads beside it are retired: the same census found nothing writing either into the grid's config.
  - **`add_label` (`@object-ui/types`).** Declared. `MasterDetailForm` writes it from a detail's `addLabel`, and it labels the grid's Add button.
  - **`allow_duplicate` and `show_line_numbers` (`@object-ui/fields`)** are retired under ADR-0049. No face declared either, and the census found no producer of either. The behaviour their defaults gave stays: each row offers a duplicate action whenever rows can be added, and the line-number column always shows.
  - **`sort_field` is unchanged.** `MasterDetailForm` still writes it from a detail's `sortField`, which is derived from the child object when not authored. The spec declares no inline sort-field key, so it stays read and undeclared, named in one place in `GridField`.
  - **`record:line_items` total (`@object-ui/plugin-form`).** The panel shows its grid's footer total whenever `amountField` names the column to sum, the way `MasterDetailForm` already did. It used to show it only when `totalField` was also set.
  
  `GridField` now types its config reads as `GridFieldMetadata`, so a read of a key the type does not declare fails to compile.
  
  **Clause-②: yes (narrowing).** The published `GridFieldMetadata` face widens by two optional members, `total_field` and `add_label`. What the grid honours narrows: five keys it used to read are no longer read.
  
  ## ⚠️ BREAKING, priced as minor under the fixed group's version policy
  
  - **Rendering.** A grid field written with `reorderable`, `amount_field`, `amountField`, `allow_duplicate` or `show_line_numbers` renders as if that key were absent. Fix: write `allow_reorder: false` to turn off drag reordering, and `total_field` to name the summed column. To turn off the duplicate action, turn off adding with `allow_add: false`; there is no switch for the line-number column.
  - **Behaviour.** `allow_reorder: false` now removes the drag handles; before, it was ignored. A `record:line_items` panel with `amountField` and no `totalField` now shows the footer total of that column.
  - **TypeScript.** A `GridFieldMetadata` literal carrying any of the five retired keys was already a compile error, and still is.
  
  **Note, 2026-10-01 (objectui#11070 round 9, shipping in this same release).**
  The `sort_field` bullet above no longer holds. `GridFieldMetadata` now declares
  `sort_field`, so `GridField` reads no undeclared key, and a detail's `sortField`
  is no longer authored: `MasterDetailDetailConfig` has no such member, and
  `MasterDetailForm` hands the grid the sort field it derives from the child
  object. See `11070-grid-sort-field-round9`.
- 54997ff: fix(console,plugin-form,i18n): the public form page and the master-detail form chrome speak the user's language
  
  objectui#11039 moved the form family's feedback chrome onto the locale packs and
  left two halves behind, both still English inside a Chinese UI.
  
  The console form page (`/f/:slug`, `/forms/:name`) rendered its action chrome from
  literals: the submit button's `Submit`, its in-flight `Submitting…` and
  `Uploading…`, the `Redirecting…` line of a pending redirect, and the frame of the
  `Required: …` refusal. They now read `publicForm.submit`, `publicForm.submitting`,
  `fields.file.uploading` (the key every other form's in-flight Save label already
  reads), and two new keys, `publicForm.redirectPending` and
  `publicForm.requiredFields`. The refusal is one key with a `{{fields}}` hole and
  its labels are joined with the pack's own list separator, so the colon, its
  spacing and the word order belong to the locale.
  
  `plugin-form` had the same literals in the master-detail form: `Loading columns…`,
  the `Subtotal` / `Tax (N%)` / `Total` stack, the row editor's `Line item — row N`
  title with its `Apply` and `Close`, the in-form collection's `Add`, and the Save
  button's `Saving…`; in `ModalForm`, the sr-only description of a master-detail
  dialog; and in `ObjectForm`, the hint under a field the caller may read but not
  write. They now read the pack (new keys under `form.masterDetail` and
  `form.deniedDescription`, plus the existing `detail.add`, `detail.saving` and
  `common.close`), in all ten packs.
  
  Only defaults move. An authored value still wins everywhere it did: a collection
  `title` and `addLabel`, a dialog `description`, a field `description`, an authored
  field label inside the refusal. English output is byte-identical to the literals.
- 3fa1938: The `object-master-detail-form` registration's `fields` description no longer calls that key "the submitted set" (objectui#11114).
  
  The sentence told an author, or an AI authoring metadata, that the parent field pool bounds what Save writes. It does not, and it was never meant to: `fields` bounds what the parent form DRAWS and edits, and on a create the parent leg of the atomic batch is the drawn fields plus any parent value seeded through `initialValues` (or its alternate spelling `initialData`), drawn or not. The description now says exactly that, and adds that a seed for an undeclared, server-owned, computed or read-only field is still stripped, as on any save.
  
  Text only. The description is a declared input of a public-tier block, so it reaches the published `sdui.manifest.json`; no input, type, default or accepted value moves, and no runtime behaviour changes. The parent leg is deliberately not filtered to `fields`: that would silently drop author-seeded values, which is how a hidden parent key reaches a record.
- 385ebc5: fix(plugin-form,fields,i18n): the record page's line-items panel and the line-items grid speak the user's language
  
  Under a Chinese session the record page's `record:line_items` panel still
  rendered some of its chrome in English. Its default title read `Line Items` and
  its button read `Save` / `Saving…`. The line-items grid (`GridField`) read
  `Add line` on its Add button, `No items yet — click “Add” to begin.` in list
  mode, and `No items` when read-only.
  
  They now read the locale packs. The button reuses `common.save` and
  `detail.saving`, and the empty text names `detail.add`. Four new keys are added
  to all ten packs: `form.lineItems.title`, `fields.grid.addLine`,
  `fields.grid.noItems` and `fields.grid.noItemsAddHint`.
  
  Only the defaults move. An authored `title` or `add_label` still wins, and an
  authored `add_label` is also the label the empty text names. English output is
  byte-identical to the literals these replace, with or without an i18n provider.
- 1923d35: fix(plugin-form): the master-detail form's Subtotal / Tax / Total show the amount's currency, not a hard-coded yen sign (objectui#11132)
  
  The document totals stack under a master-detail form's line items printed a
  literal `¥` in front of every amount, whatever the amount field's currency or the
  tenant's. A USD tenant's invoice read `¥1,234.50` under lines in dollars.
  
  The stack now resolves its currency through `resolveFieldCurrency`, the one
  precedence every currency face shares: the amount field's fixed currency
  (`currencyConfig` with `currencyMode: 'fixed'`), else the tenant's default
  currency. The field definition is the one the form already loads from the child
  object to derive or hydrate its columns. The amount is `Intl`'s currency format in
  the display locale, so:
  
  - the sign sits where the locale puts it: `$1,234.50` in English, `1.234,50 $` in
    German;
  - the decimal places are the currency's own: two for USD and EUR, none for JPY
    (a JPY tenant's stack read `¥1,234.50` and now reads `¥1,235`), three for KWD;
  - the digits still follow the display locale, as objectui#9909 made them.
  
  With no currency known, or when the stack adds entries whose amounts resolve to
  different currencies, the lines are plain numbers at two places with no sign.
  
  A fully configured detail entry (relationship field and every column typed) loads
  no child schema, so its amount field's own currency is not read and the stack
  shows the tenant's currency for it.
- 263dcd7: fix(plugin-form): a master-detail child with authored inline columns derives its sort field and amount field, so line order persists and the total shows (objectui#11144)
  
  A master-detail child whose relationship field declares `inlineColumns` lost two
  things in the parent's form. A line created or dragged into a new order carried no
  `position`, so the order was gone after save. And unless the relationship also
  declared `inlineAmountField`, no running total rendered: neither the grid's own
  total nor the Subtotal / Tax / Total stack.
  
  Such a detail reaches the form with a relationship field and an authored column
  set, and that path only filled in the column types from the child object. The sort
  field (a `position`-, `sort_order`- or similarly named field on the child) and the
  amount field were picked only for details without authored columns, and nothing
  else supplies them: the spec has no inline sort-field key.
  
  A detail with authored columns now takes both from the same derivation as every
  other detail, while keeping its own columns, order and labels. The amount field is
  picked from the authored columns by the rule a derived grid already uses. An
  authored `inlineAmountField` (or a detail's own `amountField` / `sortField`) still
  wins over the derived one.
  
  **Note, 2026-10-01 (objectui#11070 round 9, shipping in this same release).**
  A detail's own `sortField` no longer wins, because it is no longer read:
  objectui#11070 round 9 retired that member of `MasterDetailDetailConfig`. The
  derived sort field is the only one. An authored `inlineAmountField` (or a
  detail's own `amountField`) still wins over the derived amount field.
- a8c5509: fix(plugin-form,fields,i18n): the line-items panel, the grid field and the master-detail heading finish speaking the user's language
  
  Under a Chinese session the rest of the line-items chrome still rendered in
  English. The record page's `record:line_items` panel read `Loading…`, `Save the
  record first to add line items.`, `This record’s line items have not been
  loaded.`, the `Failed to load line items` / `Failed to save line items`
  fallbacks and its no-`childObject` hint. The line-items grid (`GridField`) read
  its footer `Total`, its column chooser's `Columns` / `Optional columns`, the
  computed cell's `Computed` tooltip and its row actions. A master-detail
  collection with no `title` was headed `Line Items`.
  
  They now read the locale packs. Reused keys: `common.loading`, `table.columns`,
  `form.masterDetail.total` (the footer), `view.dragToReorder` (the drag handle)
  and `form.lineItems.title` (the master-detail heading). New keys, in all ten
  packs: `form.lineItems.saveRecordFirst`, `form.lineItems.notLoaded`,
  `form.lineItems.loadFailed`, `form.lineItems.saveFailed`,
  `form.lineItems.noChildObject`, `fields.grid.optionalColumns`,
  `fields.grid.computed`, `fields.grid.openRow`, `fields.grid.duplicateRow` and
  `fields.grid.removeRow`.
  
  Each row action now has one key, read by both its `aria-label` and its `title`.
  The English kept for each is the accessible name it already had:
  
  - open the row in the full form: `Open row` (the tooltip was `Open full form`);
  - duplicate the row: `Duplicate row` (the tooltip was `Duplicate line`);
  - remove the row: `Remove row` (no tooltip, as before);
  - the drag handle: `Drag to reorder`.
  
  Only the defaults move. An authored collection `title` still wins, and so does
  a failure message the server sent. Apart from the two tooltips above, English
  output is byte-identical to the literals these replace, with or without an i18n
  provider.
- c2a8d23: fix(fields,plugin-form,i18n): the line-items grid's required-cell text and the master-detail form's config hints read the locale packs
  
  Under a Chinese session two parts of the line-items family still rendered in
  English. The line-items grid (`GridField`) named a required, empty cell as the
  column label followed by ` is required`. That text is the plain cell's tooltip
  and the `error` the lookup and file cells take. A master-detail collection that
  could not be resolved showed one of three English configuration hints: no
  `childObject`, a child schema that failed to load, or no lookup or
  master_detail field linking the child to the parent.
  
  They now read the locale packs. The grid cells reuse `validation.required`
  (`{{field}} is required`), with the column label in `{{field}}`: the sentence
  the form renderer already shows for a required field. The three hints read
  new keys in all ten packs: `form.masterDetail.noChildObject`,
  `form.masterDetail.schemaUnavailable` and
  `form.masterDetail.noRelationshipField`. Property names (`childObject`,
  `relationshipField`) and object names stay code elements and are never
  translated.
  
  English output is byte-identical to the literals these replace, with or
  without an i18n provider.
- 58da8ae: A blank gate predicate is diagnosed on the three paths that still drew it in
  silence, and objectui's two gate mirrors whose protocol key refuses a blank now
  refuse it too (objectui#11262, ADR-0137 D4 and D1). **No drawn verdict moves:** a
  blank gate is still "no gate".
  
  **Diagnosed, verdict unchanged (`@object-ui/core`, `@object-ui/plugin-form`).**
  ADR-0137 D4 says a blank gate predicate is "diagnosed, never a silent `true`".
  objectui#8069 diagnosed the `{ dialect: 'cel' }` route; three paths stayed silent,
  and each now reports through that same guard (`evalFieldPredicate`'s `[blank]`
  report, deduped per blank text and locator):
  
  - `ExpressionEvaluator.evaluateCondition`'s legacy path: a bare `''`, a
    whitespace-only string, and an envelope without `dialect` whose `source` is
    blank. These are the values `SchemaRenderer`'s visibility legs pass through
    raw. The answer is still `true` in every mode, `throwOnError` included. A
    caller that passes `onFault` receives the `[blank]` reason there; every other
    caller gets the built-in warning. A blank on either route lands on one dedupe
    key, so `''` and `{ dialect: 'cel', source: '' }` print one line.
  - `evalRowPredicate`: a bare blank string returned the caller's fallback before
    anything could say so. It now takes the route its blank-envelope twin already
    took, with the same fallback and the same report (labelled on the
    `warnOnError` route).
  - `sectionFields`' `attachVisibility` (every sectioned `object-form` arm): a
    blank view-level predicate is still dropped, so the field draws with no gate,
    and the drop is reported, naming the field. A runtime field that already
    carries its own blank `visibleOn` keeps it. The form renderer reports that one
    when it evaluates it.
  
  **Refused at authoring (`@object-ui/types`, minor, a narrowing).** The protocol
  declares an option's `visibleWhen` and a form view field's `visibleWhen` /
  `visibleOn` as `EvaluatedExpressionInputSchema`, which refuses a blank predicate
  (since `@objectstack/spec` 17.5.0). objectui's `SelectOptionSchema.visibleWhen`
  and `FormFieldSchema.visibleOn` override those keys to keep objectui's wire, and
  they still accepted `''`, whitespace and a blank envelope `source`. Both now
  refuse them at the key, with the protocol's own sentence, through the check the
  field-rule triad already carries. The accepted shape is unchanged: the same wire
  options, by reference, and the parsed value is the authored one.
  
  `BaseSchema`'s `visible` / `hidden` / `disabled` have no protocol counterpart,
  so a blank there still parses and is only diagnosed.
- dbd1081: The top-level `fields` input descriptions of `object-form`, `view:form`,
  `embeddable-form` and `object-master-detail-form`, and the `console.warn` a
  top-level `fields` member that resolves to no field name draws, no longer say
  that a `{ name }` object member "is tolerated" (objectui#11550). Each still says
  that the members are bare field names, and the warning still names the right
  spelling: a bare field-name string, or an entry in `sections[].fields`.
  
  Write top-level `fields` members as bare field-name strings, for example
  `"fields": ["name", "email"]`. A per-field override (`colSpan`, a label) goes on
  a `sections[].fields` entry instead.
  
  Behaviour is unchanged. A `{ name }` member already stored in a form view still
  reads at render, and the member that resolves to no name is still skipped with
  the same warning; only the wording that taught `{ name }` as an authoring
  spelling is gone.
- 39f4309: Published typings from every `vite-plugin-dts` package now carry an explicit extension on
  every relative specifier, and a type error in the declaration build now fails the build
  instead of being printed and ignored (objectui#5439, objectui#5483).
  
  **Consumers on `moduleResolution: nodenext` or `node16` may see NEW type errors, and that
  is the fix working.** These packages re-export mostly through NAMED re-exports —
  `export { useObjectChat } from './useObjectChat'`. TypeScript could not follow the
  extensionless hop, but it still DECLARED the name, so the symbol resolved to a silent
  `any`. Nothing errored; consumers simply got no types. With the extension emitted, the
  symbol carries its real type, and any call site that was relying on the `any` now type
  checks for the first time. This is the mode that produced the 21 residual `TS7006` on
  `@object-ui/app-shell` reported against objectui#5365 — a type hole that opened quietly,
  unlike objectui#5365's own `export * from './ui'` packages where the same defect surfaced
  immediately as `TS2305: has no exported member`.
  
  410 extensionless relative specifiers across 19 packages were emitted before this change;
  the count is now 0 in all 22 packages that build typings through `vite-plugin-dts`.
  `@object-ui/fields` was already clean — its sources write explicit `.js` specifiers — and
  is wired so it stays that way.
  
  The second half changes no emitted output today: 22/22 packages built green unmodified, so
  making the declaration step's exit code honest turns nothing red. It changes what a FUTURE
  regression does — print and exit 0, versus fail the build.
- 3e853c9: Let a producer-marked refusal reach the drag-write surfaces (objectui#5902).
  
  The kanban card-move toast, the calendar drag-to-reschedule toast and the OCC
  conflict dialog each substituted a generic string for a refusal the producer had
  marked as user-facing (`userMessage`), so a user was told "Save failed" where the
  application author had written a sentence addressed to them. All three now read
  the marking through the shared `declaredUserMessage` reader, which covers both
  places the adapter boundary parks it — the typed member on
  `ConcurrentUpdateError` and the details bag on `DataApiValidationError`.
  
  Nothing unmarked changes: the reader answers `null` for it, so every existing
  generic substitution — including the localized "not authorized" message that
  keeps raw server diagnostics away from end users — still governs unmarked
  refusals exactly as before.
  
  The two toasts substitute; the conflict dialog augments. Its description also
  explains what the destructive "Overwrite" button does, which is affordance copy
  that surface owns rather than a refusal message, so the marking leads and that
  paragraph stays.
- 17ccec9: `object-master-detail-form` declines to fetch a detail collection whose child object it never resolved, instead of calling `getObjectSchema(undefined)`.
  
  `childObject` is REQUIRED on `MasterDetailDetailConfig` and is what every downstream read is keyed
  on — `deriveDetail(d.childObject, …)`, the child-schema cache, and the FK scope of each child
  fetch. But a detail entry reaches the renderer straight off an authored schema, so a malformed one
  arrives with the key `undefined`, and the resolve effect asked the data layer for it anyway.
  Measured: mounting the block with a detail entry that carries no `childObject` issued
  `getObjectSchema(undefined)` — a real backend receives a query for an object literally named
  `undefined`, and whatever it returns becomes the console's problem.
  
  The resolve effect now skips such an entry and warns, leaving it in place so the grid card shows
  its config hint and the row-state array stays index-matched. This is the choice `RelatedList`
  already makes for the same class of missing key (*"has no referenceField/parentId — refusing to
  fetch all rows"*), and the sibling child-schema-cache effect in this same component already spelled
  it `.filter(Boolean)`; the three now agree. A detail collection that names its child object fetches
  exactly as before.
- c9a7252: `record:line_items` declines to fetch the child schema of a panel whose child object it never resolved, instead of calling `getObjectSchema(undefined)`.
  
  `childObject` is declared `required: true` on the block's registry entry and typed `string` on
  `LineItemsPanelSchema`, but nothing enforces either — `inputs[].required` is designer metadata, and
  the block has no spec schema — so a node reaches the renderer straight off an authored schema with
  the key `undefined`, and the child-schema effect asked the data layer for it anyway. Measured:
  mounting the block through the registry with `childObject` unset issued
  `getObjectSchema(undefined)`, and a real backend receives a query for an object literally named
  `undefined`. The effect's `.catch` then turned the answer into a null child schema, so the visible
  outcome was a silently unsanitized child grid rather than an error.
  
  The effect now declines and warns, naming the key and what to set it to, and clears the cached child
  schema so a later save is never sanitized against a previous object's fields. This is the choice
  `RelatedList` already makes for the same class of missing key (*"has no referenceField/parentId —
  refusing to fetch all rows"*), and the one `object-master-detail-form` makes on this exact key. A
  panel that names its child object fetches exactly as before.
- 5f19b92: `record:line_items` declines to LOAD OR WRITE the rows of a panel whose child object it never resolved, instead of calling `find(undefined, …)` — the sibling site of the child-schema decline, in the same component.
  
  `LineItemsPanel` read `schema.childObject` at two sites. The first now declines; the row load still
  asked the data layer to `find` an object literally named `undefined`, scoped by
  `{ [relationshipField]: parentId }`. `load` guarded the *data source* and the *parent id* — the two
  things `RelatedList` calls "can I scope this query" — but not the *object being queried*.
  
  Declining that fetch is not enough on its own, and this is the part worth reading: `load` owns
  `loading`, and the panel branched `loading ? "Loading…" : !parentId ? "Save the record first…" :
  <grid>`. So the moment the fetch declined, an unresolvable panel with a parent id bound fell to the
  third branch and showed an **empty editable grid with an Add button, over an object that does not
  exist** — a worse outcome than the fetch it replaced. Measured on the pre-fix component: one
  keystroke in the grid's always-present ghost row materialised a row, which enabled Save, which
  reached `batchTransaction([{ object: undefined, action: 'create', data: { qty: 3, invoice: 'inv-1' } }])`.
  The bad *read* was one keystroke away from a bad *write*.
  
  An unresolvable panel therefore gets its own render branch — a config hint naming `childObject` and
  what to set it to, following the precedent `object-master-detail-form` set for this exact key and
  `AdvancedChartImpl`'s refusal placeholders. It is checked ahead of `loading`, because nothing is
  pending: the schema itself already says the panel can never resolve, so there is no honest moment at
  which "Loading…" is true. `save` takes the same one-line guard, for the one route the render branch
  cannot close — a schema edited to drop `childObject` while rows are already dirty.
  
  A panel that names its child object loads, renders and saves exactly as before.
- e0b289d: An authored section `visibleWhen` on `formType: 'tabbed'` or `formType: 'wizard'` now
  **reports** that the layout cannot honour it, instead of being silently dropped
  (objectui#6237).
  
  `ObjectForm` rebuilds each section key by key when it delegates to a layout, so a key
  the map does not copy never reaches a renderer at all. Three of those maps copy
  `visibleWhen` (`split` / `drawer` / `modal`, objectui#6111) and the flat arm carries it
  on the `section-divider` pseudo-field — but the `tabbed` and `wizard` maps copy nothing,
  so an author writing the key on those two arms watched it do exactly nothing, with no
  signal anywhere. That silence is the defect this ships against.
  
  The two arms now log a warning naming the layout and the sections whose predicate is
  being dropped, through one shared message builder so they cannot drift apart.
  
  **This changes no rendering behaviour** — the predicate is still not evaluated on those
  arms. It is the interim half of a maintainer ruling (2026-08-29) that the real repair is
  a **design** task: one renderer-side section/group contract with a predicate slot,
  designed once for every layout arm (tabbed / TabbedForm / WizardForm / flat) rather than
  patched arm by arm. The ruling requires the diagnostic to land first, so the gap stops
  being invisible while that contract is designed.
  
  Deliberately silent on the arms that work, so the warning stays worth reading:
  
  - `split` / `drawer` / `modal`, and the flat layout — all honour a section `visibleWhen`.
  - `ModalForm` with `contentLayout: 'tabbed'` — honours it through the real
    `FormFieldTab.visibleWhen` slot that landed in objectui#6619. "Tabbed" names two
    different things on this card; only `formType: 'tabbed'` (`TabbedForm`) is inert.
  - A master-detail parent, which re-enters `ObjectForm` through its own parent schema —
    the report is left to that inner pass, where the real layout is decided (a
    master-detail `wizard` parent renders `simple`, which honours the key). Reporting at
    both would double-report the tabbed parent and false-report the wizard one.
  
  No authorable key is added anywhere: declaring `visibleWhen` on a type whose renderer
  ignores it is the defect this card family exists to close, and the shared
  `FormSectionConfig` that `WizardForm` uses for its steps makes that trap concrete.
- 3b9c774: Split `WizardStepConfig` off `FormSectionConfig`, and correct the section-predicate
  support table (objectui#6237, maintainer ruling 2026-08-30).
  
  `WizardForm` typed its steps as `Omit<FormSectionConfig, 'visibleWhen'>` — a
  subtraction from the TabbedForm section type, which is the predicate-CARRYING
  type. That defended the one key it named and left the mechanism open: every key
  added to `FormSectionConfig` reached a wizard step by default, so the next
  predicate in the same family (`readonlyWhen` / `requiredWhen`, already this
  package's field-level vocabulary) would have handed the wizard a silent slot its
  renderer does not read — the declared-but-unenforced shape the ruling split the
  types to stop.
  
  `WizardStepConfig` is now declared independently in `WizardForm.tsx`, which is
  simply what `SplitFormSectionConfig`, `ModalFormSectionConfig` and
  `DrawerFormSectionConfig` already do: each layout owns its group shape, documents
  `className` / `gridClassName` in its own terms, and declares `visibleWhen` only
  where its renderer honours it. The derivation flips from subtractive to additive
  — a key is authorable on a wizard step only if someone writes it there.
  
  No behaviour change and no key added or removed: `WizardStepConfig` exports the
  same key set it already had, and `visibleWhen` on a wizard step literal was, and
  remains, a compile error. What is new is that it stays one for the whole
  predicate family, pinned by a type-level assertion that fails the build if any
  `*When` key ever appears on the step type.
  
  Documentation repair in the same stroke: the support table in the README and in
  `content/docs/plugins/plugin-form.mdx` still said `formType: 'tabbed'` sections
  drop the predicate. That stopped being true when the tabbed arm landed — the row
  now reads **Yes**, the surrounding prose no longer claims two inert arms or a
  diagnostic that fires for `tabbed`, and the wizard row stays **No**, which is
  still exactly true.
- 1c19722: `object-master-detail-form` now renders a config hint naming `childObject` for a detail
  collection whose child object never resolved, instead of `Loading columns…` forever
  (objectui#6360).
  
  `MasterDetailForm` already declines to fetch the schema of such a detail (objectui#5940)
  and returns the entry unresolved, which is correct — asking the data layer for an object
  literally named `undefined` is what that guard removed. But the decline is precisely the
  guarantee that the entry's columns can never arrive, and the render branch it fell into
  read `!d.columns?.length ? <p>Loading columns…</p>`. The author was shown a
  spinner-shaped message that was permanently, unfixably wrong, and that never named the
  key they had to set.
  
  The `!d.childObject` case now takes its own branch, checked **before** the columns arm
  because nothing is pending — there is no first paint where "loading" is honest. The copy
  and structure are `LineItemsPanel`'s, which took the same branch for the same key in
  objectui#6194 / PR #6359; the two components had been disagreeing about what an author
  sees for the identical authoring mistake, and the weaker of the two was the one that read
  as the precedent. The hint carries its own `data-testid` (`md-detail-no-child-object`).
  
  Two source comments — at the decline itself and at the resolver's `catch` — asserted that
  "the grid card shows a config hint". They were false, and following them cost a reader a
  run of the component. The first is now true and says so. The second is **corrected rather
  than made true**: a detail whose schema fetch *threw* does name a child object, so it
  skips the new branch and still lands on `Loading columns…`. Distinguishing that from
  "still in flight" needs per-entry error state the resolver does not keep, so it is filed
  as objectui#6372 and the comment now points at it instead of promising a hint that is not
  rendered there.
  
  No spec or schema change: `childObject` is already REQUIRED on `MasterDetailDetailConfig`.
  This is renderer-side reporting of an authoring error that the type system cannot catch,
  because a detail entry reaches this renderer straight off an authored JSON schema.
- faa863d: `MasterDetailForm` gives every detail collection a per-entry record carrying its own
  identity and its own resolution status, closing two defects that both came from the same
  absence (objectui#6372, objectui#6371).
  
  `resolvedDetails` was a plain `MasterDetailDetailConfig[]` with no per-entry metadata, so
  both *what happened to this entry* and *which entry is this* were inferred from the
  entry's position in the array. One record answers both, which is why they land together —
  either one alone would have reshaped this structure and the second would then have
  rewritten the first.
  
  **objectui#6372 — a detail whose schema fetch threw sat on "Loading columns…" forever.**
  The resolver's `catch` returned the entry unchanged, and an entry with no `columns` is how
  *still in flight* is represented too, so the two states were indistinguishable and the
  render branch showed the same spinner-shaped message for both. For the failed one it never
  ended: the fetch is not retried, so nothing could ever replace it. Entries now carry a
  resolution status, and a failed one renders a refusal placeholder naming the child object
  whose schema could not be loaded (shaped on `AdvancedChartImpl`'s refusal placeholders —
  `role="status"`, because a refusal is a state, not an alert). Measured before the fix
  rather than read from source: a detail whose `getObjectSchema` rejects rendered
  `<p>Loading columns…</p>`.
  
  The thrown error is no longer discarded. The bare `catch` threw away the whole diagnosis,
  so whoever debugged this had neither a message nor a stack; the decline arm next to it has
  warned since objectui#5940, and this arm now matches it and passes the error object
  through.
  
  ⭐ The fetch and the derive are caught **separately**, because they are different failures
  with different truths to tell. A schema that loads fine and then yields no relationship
  field is a configuration error, and calling it a load failure would be false. That arm's
  render is deliberately unchanged; only its error stops being swallowed.
  
  **objectui#6371 — a declined entry had no identity across a reorder.** There was no
  duplicate-key collision: the map index is unique among siblings by construction, so two
  declined details keyed as `undefined-0` and `undefined-1`, distinct. The real defect is
  that for a declined entry the data half of that key is `undefined`, leaving position as
  the entry's whole identity — and the row-state store was addressed the same way, seeded
  once at mount and never re-synced when the authored config changed. Reordering or removing
  an entry therefore handed a collection a different collection's rows.
  
  Entries now carry an id synthesized once from the incoming config: the child object for a
  named collection, and the authored position for a declined one, which has no other
  identity to offer. Row state is keyed by that id, so a collection can only ever read its
  own slot. Three reads were affected, not the one the report named:
  
  - the grid value, which showed the wrong collection's rows;
  - the document **subtotal** reducer, so a reorder did not merely mis-associate a grid, it
    mis-computed the total;
  - the batch payload on save, which read
    `details.filter(d => d.relationshipField).map((d, i) => state[i])` — after the filter `i`
    indexed the filtered array while the row state was indexed against the full one, so a
    declined entry above a real collection shifted every read below it by one and that
    collection's rows were **silently dropped from the transaction**. Data loss on save, not
    a display defect.
- fd814d6: `MasterDetailForm` shows a config hint naming `relationshipField` for a detail collection
  whose child schema **loaded fine but could not be derived from**, instead of a permanent
  `Loading columns…` (objectui#6394).
  
  This is the third and last arm of the same resolver to be closed. `deriveDetail` throws
  when no lookup/`master_detail` field on the child object references the parent — a
  configuration error whose remedy is a key the author writes. The `catch` returned the
  entry unresolved, so it fell through to `!d.columns?.length ? <p>Loading columns…</p>`,
  and that message never ended: the derive is not retried, so those columns could never
  arrive. Same unbounded-wait-shown-as-a-spinner family as objectui#5940 / objectui#6188 /
  objectui#6194 / objectui#6360 / objectui#6372.
  
  The entry now carries `status: 'underivable'`, and the renderer gives it a branch of its
  own that names both ends of the relationship it could not find and the key to set:
  
  > Could not work out how `po_line` links to `purchase_order`: no lookup or master_detail
  > field on it references the parent. Set `relationshipField` on this collection to the
  > field that holds the parent record.
  
  ⛔ Deliberately **not** objectui#6372's refusal placeholder, which states the schema could
  not be loaded — false for a schema that loaded fine. The two failures keep separate copy
  because they have different remedies: one is "check the object exists and reload", this one
  is "set this key". The thrown error is still logged with its stack (objectui#6372), since
  the placeholder shows the author the key rather than the raw message.
  
  Behaviour is unchanged for the other two arms and for a detail that is genuinely still
  fetching — that one keeps `Loading columns…`, where the message is true.
- 3beef6d: The spec's `dataSource` element binding is now DECLARED by the blocks that read
  it, so the html tier stops reporting the one working saved-view spelling as
  `unknown-prop` (objectui#6678).
  
  `PageComponentSchema.dataSource` — `{ object, view, filter, sort, limit }` — is
  the one spelling that resolves a saved view for an object-bound block. It works,
  and it drew the identical `unknown-prop` warning as the two spellings that do
  nothing (`viewName`, `view`), because `validateTree` looks a prop up in the
  block's declared `inputs` and no registration declared this key. On the tier
  built to accept AI-authored pages, where the diagnostic IS the contract, the
  only signal pointed away from the key that works.
  
  Adopting the maintainer ruling of 2026-08-29 — option B **in the injection
  form**:
  
  - `ELEMENT_DATA_SOURCE_INPUT` is the single declaration, in `@object-ui/core`
    beside the binding's own semantics; `Registry.register` emits it for any
    registration whose renderer passed through the new `elementDataSourceBlock()`
    seam. One mechanism, one copy — not a hand-kept declaration per block, which is
    the shape that drifts and that a new block forgets. The seam lives in
    `@object-ui/core` and is re-exported by `@object-ui/react` beside
    `ElementDataSourceGate` for discoverability; call sites take the core import,
    because a registration runs at module scope and this repo's suites partially
    mock `@object-ui/react`.
  - Seventeen renderers, in thirteen files across twelve packages, reach the seam
    and now publish the key to the save gate, the parser whitelist, the generated
    JSX authoring types and the block list. The card named nine blocks; the tree
    also has `plugin-grid`, `plugin-timeline`, two further `plugin-form` blocks and
    `element:record_picker` — nothing was hand-listed, so the mechanism covered
    them. `element:record_picker` consumes the gate's HOOK and status panels rather
    than the wrapper tag (its object lives under `properties`), and was found by a
    render probe rather than by reading sources.
  - `dataSource` on a block that does NOT read it (`flex`, `card`) still reports
    `unknown-prop`. Adding the key to `sdui-parser`'s `BASE_PROPS` was refused for
    exactly this reason — that set mirrors `BaseSchema`, and silencing the key
    everywhere would make the diagnostic lie in the other direction.
  - New `check:element-data-source-declaration` fails any source that consumes the
    gate without reaching the seam, so a block added tomorrow cannot forget.
  
  Behaviour of the binding itself is unchanged — this is a declaration, not a
  resolution change. The saved view still resolves its columns, and an
  unresolvable `view` still fails loudly rather than widening to the object's full
  scope.
  
  The spec/registry parity gates (repo-wide and the `record:related_list` per-block
  pin) now derive their accepted set from the WHOLE node contract rather than from
  `ComponentPropsMap[type]` alone. `PageComponentSchema` accepts and keeps
  `dataSource` on a page-component node — it is a node-level key, a sibling of
  `type` and `className`, not a per-block prop — so the gates' previous complaint
  was measurably wrong. Derived from the spec, not exempted, and both still
  discriminate against an invented key.
- ecd9cb2: Wizard view v1, the objectui half (Card R, objectui#6985) — alignment + pins for the
  ruled `type: 'wizard'` tightening (objectstack#13622 D1–D8, maintainer ruling
  2026-08-31; spec half PR objectstack#13733).
  
  The renderer was already aligned: `WizardStepConfig` carries no predicate/collapse
  keys (objectui#6237's ruled split), the wizard route drops-and-reports an authored
  step `visibleWhen`, and `allowSkip` has been navigation-freedom-not-validation-
  exemption since #2959. This card lands the residue:
  
  - **metadata-admin view create seeds one starter step for a wizard** (app-shell
    `anchors.ts`): the create body used to emit `sections: []` for every form type,
    which for `type: 'wizard'` is exactly the shape the tightened spec refuses at
    parse (D7 — a stepless wizard silently rendered as a plain simple form). Same
    seed-the-required-shape move the flow anchor makes for its `type` enum
    (objectui#2326). Other form types keep the bare `[]` — only the wizard variant
    refuses emptiness.
  - **`@object-ui/types` TSDoc states the ruled wizard boundary** where the shared
    section/form types restate the form-view family: `ObjectFormSection.visibleWhen`
    / `collapsible` / `collapsed` name the wizard drop + spec-door refusal;
    `ObjectFormSchema.sections` states sections-ARE-steps and array-order-is-step-
    order; `allowSkip` states the D4 semantics. Type SHAPES are unchanged — the
    spec's own ruled mechanism is a parse-time refinement over the single shared
    section schema (D2 option A), which these types mirror at the type level.
  - **Consumer-side behaviour pins** (`wizardRuledSemantics-6985.test.tsx`): the
    wizard-inert step keys are dropped, never honoured (a denying `visibleWhen`
    does not remove a step; `collapsible`/`collapsed: true` produce no collapse
    affordance, with a positive control on the affordance probe); the empty-steps
    wizard's measured degradation to a simple form is pinned as the shape the spec
    door now refuses (one-step wizards stay legal — no arity floor); array order
    is step order (with a reversed-array control).
  - **Installed-spec door pins** (`wizardSpecDoor-6985.test.ts`), gated on a
    capability probe of the installed `FormViewSchema` rather than a version
    string: the post-Card-S half (refusal messages, prescriptions, the authored-
    `false` collapse boundary, the wizard-scoped control) activates by itself on
    the lockfile bump that brings the tightening in; until then the pre-tightening
    half records the 17.2.x accept-set it measured. `steps:` is pinned refused on
    every spec line.
  
  No teaching material — the objectstack#13337 / objectstack#13267 fence lifts only after both halves land;
  docs changes here are TSDoc/comments only.
- 3ed3eec: fix(plugin-form,plugin-list,plugin-view,react): read `SchemaRendererContext` as declared, not through a cast to `any` (objectui#7209)
  
  Six reads of the renderer context erased its type. Five cast at the read —
  `useContext(SchemaRendererContext as React.Context<any>)` in the
  `embeddable-form` and `object-master-detail-form` bridges, in `ListViewBlock`
  and in `useResolvedDataSource`, and the same cast spelled with a bare
  `Context<any>` in `useElementDataSource` — and the `object-view` renderer's
  module re-declared the imported context as a `React.Context<any>`. Through
  that cast a read of a member the context does not declare compiled clean,
  which is how the phantom `ctx.formValues ?? ctx.data` channel retired by
  objectui#7206 went unnoticed. Each of these reads now sees `SchemaRendererContextType` as
  `@object-ui/react` declares it, so such a read is a compile error on the day it
  is written.
  
  No runtime behaviour changes. Removing the casts surfaced no read of an
  undeclared member; it surfaced two places where the declared `null` ("no
  adapter bound") met a prop that does not admit it:
  
  - `embeddable-form` handed that `null` to `EmbeddableForm`'s optional
    `dataSource`. It now collapses it to `undefined`, as
    `object-master-detail-form` already did; `EmbeddableForm` only ever tests the
    adapter for truthiness, so the two absences behave the same.
  - `object-view` / `view` hand it to `ObjectViewProps.dataSource`, which is
    declared required and stays so (objectui#7842). That one value now carries a
    narrow, commented assertion instead of the whole context being erased; the
    value passed is the same as before.
  
  The published signatures of `useResolvedDataSource` and `useElementDataSource`
  do not move.
- 7dedec6: A master-detail form no longer ends on a screen asserting both a failure and a success
  (objectui#7345).
  
  `MasterDetailForm` raised its two save outcomes — `handleSaved`'s confirmation and
  `handleError`'s refusal — under sonner's auto-generated ids, so nothing held a handle on
  the previous attempt's toast. A save the server refused left its error toast on screen,
  and when the user corrected the input and saved again inside that toast's lifetime the
  confirmation landed *beside* the refusal, exactly the objectui#7252 defect on a renderer
  that fix did not touch.
  
  Both outcomes now travel under one stable per-form id (`React.useId()`-scoped, the same
  spelling the form renderer and the console's `FormPage` publish under), and each save
  attempt retires the previous attempt's toast before it starts:
  
  - with no host `onSuccess` (SDUI / embedded hosts), the confirmation supersedes the
    refusal instead of stacking beside it;
  - with a host `onSuccess` (the console), where the built-in confirmation is deliberately
    skipped, the dismissal is what retires the refusal — otherwise it stood over a save
    that had succeeded.
  
  Toast durations are unchanged: this is about supersession, not lifetime.
- 0809f8a: Fix a refused master-detail save showing the same refusal twice (objectui#7354).
  
  `MasterDetailForm`'s `handleError` toasted the write's error message under its own
  sonner id, and the parent `<ObjectForm>` then re-threw the same error, which surfaced
  in the form renderer's own catch (`packages/components/.../renderers/form/form.tsx`)
  and toasted it AGAIN under a different, independently-generated `form-outcome:<id>`.
  Two raisers reported one refusal.
  
  `handleError` now only releases the save guard and forwards the error to the host's
  own `onError` (if supplied) for bookkeeping — it no longer toasts. Display is left to
  the form renderer's catch, which every `submitHandler` host already shares and which
  already extracts a better message (permission-aware, honours the author-marked
  `userMessage`) than the raw `err.message` this callback showed.
- c6198c2: **Breaking for authored metadata:** `ComponentInput.label`, `ComponentInput.defaultValue` and
  `ComponentInput.advanced` are RETIRED on both faces (objectui#7493 item ① and objectui#7781;
  maintainer ruling A of 2026-09-06, immediate, no deprecation window; ADR-0049 enforce-or-remove).
  They are the three keys the manifest serializer does not forward, and nothing read them on any
  publication or consumption path.
  
  No manifest ever published them, so no consumer could ever have read them. `sdui-parser`'s
  serializer (`packages/sdui-parser/src/index.ts`) forwards exactly seven keys per input — `name`,
  `type`, `of`, `required`, `enum`, `binding`, `description` — so a value authored under any of the three
  never reached `sdui.manifest.json`, the generated JSX `.d.ts`, or a diagnostic; its boundary type
  has no slot for them; the registry's data-source seam reads `name` only; and neither the designer
  nor the app-shell inspectors consult registry `inputs` at all. A structural census over every
  `inputs:` array in the repository (re-measured on this change's merge-base, `name` 951 and `type`
  951 as the controls) counted the writes: `label` 908, `defaultValue` 245, `advanced` 9 — written on
  nearly every registration, read by nothing.
  
  FROM → TO, per key — all three **TOMBSTONED, not removed**, because the route was measured on
  the built face before it was chosen: `ComponentInputSchema` is a non-strict `z.object`, and an
  undeclared key parses GREEN and is silently STRIPPED, so a deletion would have swallowed 1,162
  authored values in silence. The tombstone is what makes the refusal loud and by name.
  
  - `label?: string` → `label?: never` on the interface, `retirementTombstone()` on the Zod mirror.
    Migration: delete the key. An input is identified by its `name` on every path that reaches it;
    nothing ever rendered a label for it.
  - `defaultValue?: any` → `defaultValue?: never` / `retirementTombstone()`. Migration: delete the
    key. The renderer's own fallback read IS the default; tell the author about it in `description`,
    which IS published. (Tightening the type to `unknown` was ruled out: it closes no error class,
    since nothing reads the value.)
  - `advanced?: boolean` → `advanced?: never` / `retirementTombstone()`. Migration: delete the key.
    No designer surface ever hid an "advanced" input; there is nothing to write instead.
  
  The retirement kit: `?: never` on `ComponentInput` (`packages/types/src/base.ts`), so authoring one
  is a `tsc` error at the registration site; `retirementTombstone()` on `ComponentInputSchema`
  (`packages/types/src/zod/base.zod.ts`), so an authored value is REFUSED at parse time with
  `code: 'invalid_type'`, the key named in the issue `path`, and the migration note as the message
  (one string, both channels). Pinned in
  `packages/types/src/__tests__/component-input-retired-keys-7493.test.ts`, which also holds a
  tree-scoped absence census over every `inputs:` array under `packages/**` and `apps/**`.
  
  Accept-set change, stated plainly for reviewers: a document that sets any of the three keys on a
  `ComponentInput` used to parse GREEN (the value was then dropped by the serializer) and now parses
  RED. Every in-repo authoring site — 1,199 keys across 110 registration files, the three standalone
  `ComponentInput[]` arrays and the two named input arrays `tsc` found included — is deleted in the same change, as the ruling's split rule
  requires; the `WidgetRegistry` seam no longer copies the widget-manifest values onto the synthesized
  `ComponentInput` (they fed nothing), and the data-source declaration `ELEMENT_DATA_SOURCE_INPUT`
  drops its `label`. The patch entries on the other packages record exactly that: their registrations
  stop authoring inert keys, with no runtime or published-manifest change.
  
  The nine test files that read `defaultValue` off a registration were re-pinned against the
  renderer's ACTUAL default (its own fallback read, or the `defaultProps` it ships) instead of the
  declaration that went away; two assertions that only restated the shadow default were dropped with
  the reason on the line.
  
  The in-repo zero is what was measured. Whether anything OUTSIDE this repository writes these keys
  is not measurable from here (the objectui#5674 limit); converting such a write from a silent drop
  into a named refusal is exactly what the tombstones buy. `WidgetInput`'s own `label` /
  `defaultValue` / `advanced` (the widget-manifest face) stay declared and writable — nothing has
  ruled on that face; that it now has no reader either is recorded as objectui#7911.
- af9e957: fix(types,components,plugin-form,console,core): a faulted `visibleWhen` refuses the submit, naming the field and the rule; a blank field rule is refused; blank gates are diagnosed (objectui#8069)
  
  ⚠️ **User-visible, and a narrowing.** A form whose field `visibleWhen` cannot be
  evaluated — a typo in a column name, a syntax error, an unbound root — used to
  render the field (fail-open) and submit as if the rule had said "show". It now
  still renders the field, and **refuses the submit** with a message that names
  the field and the rule (`form.visibleWhenFaulted`). This is ADR-0137 D2 as
  ruled for objectui#8069 (Q1 = B, one judge per rule): no server evaluates a
  field's `visibleWhen`, so its fail-open render direction (D3) was a silent grant
  — a field the working rule would have hidden, drawn, edited and written. The
  refusal applies on the record form renderer (`form.tsx`, every `ObjectForm`
  layout), the console's `/forms/:name` and `/f/:slug` page, and the wizard's
  cross-step gate at final submit.
  
  - `requiredWhen` / `readonlyWhen` are **unchanged on the client**: the server
    evaluates both and refuses a faulted one itself (ADR-0137 D2), and the form
    renderer shows that field-attributed refusal beside the input.
  - **Accepted residuals:** a `visibleWhen` reading `previous` cannot be
    evaluated on a CREATE form, so such a form is refused on every submit; and
    the wizard's cross-step gate binds no `previous` in either mode, so the same
    rule is refused at the final submit of an EDIT wizard too.
  - A **blank** field rule (`''`, whitespace, an envelope whose `source` is
    blank) is a fault, not "no rule" (ADR-0137 D2). A STORED blank `visibleWhen`
    is refused at submit on the same three paths; a stored blank `requiredWhen` /
    `readonlyWhen` is the server's to refuse.
  
  ⚠️ **Narrowing (`@object-ui/types`): `FormFieldSchema` refuses a blank field
  rule at parse.** `visibleWhen`, `readonlyWhen` and `requiredWhen` on a form
  field now refuse a predicate that is blank after trimming, with the spec's own
  sentence (`EVALUATED_EXPRESSION_SOURCE_REQUIRED`) — ADR-0137 D1, the same
  refusal `@objectstack/spec` makes on `FieldSchema`. The accepted SHAPE is
  unchanged (a string or `{ dialect?, source }`, `ExpressionWireSchema`'s own
  arms): only the blank value is taken out. A blank GATE — `BaseSchema`'s
  `visible` / `hidden` / `disabled`, a form field's view-level `visibleOn`, an
  option's `visibleWhen` — still parses and is still read as "no gate".
  
  **Added (`@object-ui/core`):** `resolveFieldRuleState` returns `faults` beside
  its three verdicts — the per-rule fault report the submit paths read, filled
  from the same evaluation — and its type, `FieldRuleFaults`, is exported.
  **Added (`@object-ui/i18n`):** the `form.visibleWhenFaulted` key in all ten
  packs.
  
  **Diagnosed, no verdict changed (ADR-0137 D4):** a blank CEL gate reaching
  `ExpressionEvaluator.evaluateCondition`, and a blank gate folded to "no gate" by
  `hasDeclaredPredicate`, now each report once through the same `[blank]` channel
  field-rule faults use. Both verdicts (objectui#3850 / #3960) are unchanged,
  `throwOnError` included.
- c03d03b: An authored `max_length` on a rich-content field is now VISIBLE, not only enforced at
  submit (objectui#8438).
  
  **The defect.** `markdown`, `html` and `richtext` are three registry keys served by ONE
  widget, `RichTextField`. That widget read `maxLength` / `max_length` nowhere, while
  `buildValidationRules` — which has no field-type gate — compiled the same key into a
  react-hook-form rule for every field. So a cap authored on any of the three was enforced
  when the form was submitted and invisible before then: no native stop, no character
  counter, nothing named in `aria-describedby`. The person was told the limit only after
  writing the text, which is the worst of the three possible orderings.
  
  **The fix, and where it is NOT.** The card was filed as "`richtext` is missing from
  `ObjectForm`'s maxLength guard and `EmbeddableForm`'s `DEFAULT_MAX_LENGTH`". Re-measured,
  neither list could have carried the cap:
  
  - `ObjectForm`'s guard writes `formField.maxLength`, but a registered widget's metadata
    carrier is `formField.field` — a different object. Ablating that assignment entirely
    changed no rendered attribute, for any of the four types it names. It is left in place
    (it is live for the other form-field producer) with the measurement recorded at the site.
  - `EmbeddableForm`'s `DEFAULT_MAX_LENGTH` did deliver 5000 for `markdown` and `html`, and
    `RichTextField` then dropped it unread.
  
  ⇒ The cap was lost for **all three** rich-content keys, not for `richtext` alone.
  `RichTextField` now dual-reads `maxLength ?? max_length` off its metadata carrier — the
  same read `TextAreaField` has carried since framework#1878 §3 — and forwards it to the
  native stop, the `CharacterCount` counter and the `aria-describedby` wiring, on both the
  inline surface and the fullscreen dialog.
  
  **What changes for you.** A `markdown`, `html` or `richtext` field that already declares
  `max_length` (or the spec-canonical `maxLength`) now shows a counter and stops typing at
  the cap, where before it silently accepted the overflow and failed on submit. A field with
  no authored cap is unchanged. In `EmbeddableForm`, a public form's `richtext` field is now
  capped at the 5000-character long-text default like its two siblings, instead of accepting
  unbounded input.
  
  **New export.** `@object-ui/fields` publishes `RICH_TEXT_FIELD_TYPES` (and the
  `RichTextFieldType` union), the key set of the widget's display table, so consumers stop
  hand-writing the list. `EmbeddableForm`'s cap table is derived from it. This answers the
  list question objectui#4831 raised and its fix declined to remove — the root cause behind
  objectui#4250, objectui#4831 and this card: a hand-written list that stops at two of one
  widget's three registry keys can no longer omit the third, because it no longer names one.
  
  ⚠️ **Dated note, 2026-09-30 — the widget reads `maxLength` alone — objectui#11070.** Later in this same release objectui#11070 (its text-family round) retired the snake_case `max_length`: `RichTextField` reads `maxLength` only, not `maxLength ?? max_length`, and `MarkdownFieldMetadata`, `HtmlFieldMetadata` and `RichtextFieldMetadata` declare `maxLength` in its place. So "a field that already declares `max_length` … now shows a counter" above holds for `maxLength` only; a ceiling that reaches the widget spelled `max_length` gets no stop and no counter. `.changeset/11070-text-family-round5.md` states what ships; the text above is kept as the reading of this change.
- 8fda009: `object-form`'s top-level `fields` (and its `form` / `view:form` alias and
  `object-master-detail-form`'s parent `fields`) now emit a named
  `console.warn` when a member resolves to no field name, instead of silently
  dropping it (objectui#8738 route 1, ruled after route 2 landed in a prior
  release).
  
  Top-level `fields` reads only bare field-name strings (`{ name }` tolerated)
  — a different vocabulary from `sections[].fields`, which also accepts the
  spec `FormFieldSchema` object (identity key `field`, e.g.
  `{ field: 'note', colSpan: 2 }`). Moving one of those objects into a
  top-level `fields` array resolves to no name and used to vanish without a
  word; it is now reported once per distinct offender via `console.warn`,
  naming the skipped shape and the vocabulary difference, modelled on
  `sectionFields.ts`'s existing `warnOnMixedVocabulary`.
  
  The render outcome is unchanged — the member is still dropped, not resolved;
  this is a diagnostic-only addition, not a lenient fallback. `form` /
  `view:form` (the same `ObjectFormRenderer`) and `object-master-detail-form`'s
  parent `fields` (routed through the same `SimpleObjectForm` read path via
  `ObjectForm`) inherit the warning for free; both registrations' `description`
  now also document the vocabulary (objectui#8847).
- fd9bf26: `object-form`'s top-level `fields` input now documents its member vocabulary
  (objectui#8738, route 2 of 2 — route 1, a diagnostic `console.warn`, was a
  separate ruling still pending when this was written; it landed 92 minutes
  later, see the dated note below).
  
  The registration declared `{ name: 'fields', type: 'array' }` with no
  description, so an author had nowhere to read that this key's members are
  **bare field names** — a different vocabulary from `sections[].fields`, which
  also accepts the spec `FormFieldSchema` object (identity key `field`, e.g.
  `{ field: 'note', colSpan: 2 }`). Moving one of those objects to the top-level
  `fields` resolves to no name and is skipped by `SimpleObjectForm`
  (`ObjectForm.tsx`) and by `buildFlatFields` (`flatFields.ts`, shared by the
  drawer/modal presentations). Behaviour is unchanged by this entry; it only adds
  the description text an author would need to avoid the drop before writing it.
  
  ⚠️ Dated correction, so the original reading is not taken for the behaviour of
  the release this publishes into. As written — `fd9bf26df0`, 2026-09-09T14:28:48Z
  — that drop was SILENT: no throw, no warning, no empty-state. That reading was
  true for 92 minutes. `8fda009057` (objectui#8859, route 1 of the same card) put
  a de-duplicated `console.warn` at both named read sites at 2026-09-09T16:00:31Z,
  so the drop is no longer silent. What did NOT change: the member is still
  skipped, and there is still no throw and no empty-state.
- 60e1f80: `embeddable-form`'s top-level `fields` input now documents its member
  vocabulary (objectui#8847, the last of the registrations #8738 opened — the
  same trap already documented on `object-form`, `form` / `view:form`, and
  `object-master-detail-form`'s parent `fields`).
  
  The registration declared `{ name: 'fields', type: 'array' }` with no
  description, so an author had nowhere to read that this key's members are
  **bare field names** — a different vocabulary from `sections[].fields`, which
  also accepts the spec `FormFieldSchema` object (identity key `field`, e.g.
  `{ field: 'note', colSpan: 2 }`). `EmbeddableForm` passes `config.fields`
  straight through to `<ObjectForm>` with no `sections`, so it renders through
  the same `SimpleObjectForm` read path as `object-form`; moving one of those
  objects into `embeddable-form`'s `fields` resolves to no name and is silently
  skipped. Behaviour is unchanged — this only adds the description text, and
  records (measured, not assumed) that this surface already inherits the
  `console.warn` route 1 (objectui#8738/#8859) added at that same read site.
- 72d6587: A record id is a `string` everywhere in the published types, as
  `@objectstack/spec` has always declared it. Three published declarations that
  admitted `number` no longer do.
  
  ⚠️ **BREAKING if your code hands a numeric primary key to any of these three:**
  
  - **`RecordContextValue.recordId`** (`@object-ui/react`) — the value
    `useRecordContext()` gives you is now a `string`, never a `number`.
  - **`DataSource.update`'s `id` parameter** (`@object-ui/types`) — a call that
    passes a `string | number` is now a type error. Adapters that *implement*
    `DataSource` are unaffected (see Migration).
  - **`TransactionOperation.id`** (`@object-ui/core`) — the operation record you
    hand to `TransactionManager.recordOperation()` must carry a `string` id. If
    you build that object from a numeric key, convert it where you build it. This
    type is exported from the package root, so this is a breaking change for
    `@object-ui/core` consumers in its own right, not just a knock-on.
  
  Ships as `minor` per the launch-window convention: objectui's
  `major` is a cross-repo pin to `@objectstack`'s so that "same major means
  compatible" holds across the two repos
  (`scripts/check-changeset-no-major.mjs`), and objectui's own breaking changes
  ship as `minor` with the break named where it lands — this entry is the channel
  that carries it.
  
  ## What changed
  
  - `RecordContextValue.recordId` (`@object-ui/react`) was
    `string | number | null | undefined`; it is now `string | null | undefined`.
  - `DataSource.update`'s `id` parameter (`@object-ui/types`) was
    `string | number`; it is now `string`.
  - `TransactionOperation.id` (`@object-ui/core`) was `string | number`; it is now
    `string`. Its sibling `BatchTransactionOperation.id` was already a `string`,
    so the two operation records finally agree.
  - `LineItemsPanel` (`@object-ui/plugin-form`) drops the type assertion
    objectui#9304 left on its parent id. That assertion was the only thing making
    the context declaration and `buildMasterDetailEditBatch(parentId: string)`
    meet; the declaration now does it, so the evidence is discharged.
  
  ## Why the protocol, and not a wider consumer type
  
  `@objectstack/spec` declares a record id as `z.string()` on every record door —
  get, update, delete and the batch operation. A consumer type may not be wider
  than the protocol: a declaration that admits `number` promises callers something
  the wire never carries, and the promise is kept only by an assertion at the far
  end, which is what this card was filed about.
  
  ## Internal consumers repaired at the same time (no public contract moves)
  
  Narrowing an interface **parameter** never reaches implementors — TypeScript
  compares method parameters bivariantly, so an adapter that still declares
  `id: string | number` keeps satisfying `DataSource`. It reaches **callers**. A
  full local type-check of every workspace type-check program found exactly six,
  in three packages, and each was red because a further declaration one layer in
  was itself wider than the protocol. All three are narrowed here, types only, with
  no runtime change and no coercion added at any call site:
  
  - `UserPreferenceRecord.id` and the `cachedRowId` it feeds
    (`@object-ui/data-objectstack`) are `string`. Module-local, not published —
    these rows are read back off the protocol, so the union was a claim the wire
    never makes.
  - `resolveRecordId`'s return type (`@object-ui/plugin-grid`) is
    `string | undefined`. Module-local, not published — it annotates `any`-typed
    row data, so the union was an assertion rather than a measurement.
  
  ## Migration — no `String(...)` at your call sites
  
  `RecordContextProvider` still **accepts** `string | number | null | undefined`
  and narrows it once, itself. A host that mounts a record with a numeric primary
  key therefore changes nothing: the conversion is paid at that injection
  boundary, typed, in one place. Consumers of `useRecordContext()` read a
  `string`.
  
  `DataSource` implementors are unaffected — TypeScript compares method parameters
  bivariantly, so an adapter that still declares `id: string | number` continues
  to satisfy the interface. What changes is the **caller** side: a call that passes
  a `string | number` to `dataSource.update` is now a type error. A backend whose
  primary keys are numeric maps them at its own adapter boundary rather than
  pushing the union through every caller.
  
  For `TransactionOperation`, the same rule applies one level up: build the
  operation record with a `string` id. If the id arrives from a numeric-keyed
  backend, convert it in your adapter — the one place that knows the backend's key
  type — rather than at each `recordOperation()` call. Nothing about this change
  alters what is sent over the wire; only the declarations moved.
- 6df9141: `ObjectForm`'s numeric `step` now follows `scale` (decimal places), not `precision`
  (total digit count) — objectui#9574.
  
  `@objectstack/spec` declares the two members apart: `precision` is "Total digits
  (non-negative integer)", `scale` is "Decimal places (non-negative integer)". The
  auto-generated form field derived its step from `precision`, so a `decimal(10, 0)`
  field — ten total digits, ZERO decimal places — was handed `step` `1e-10` instead of
  `1`, and a `decimal(10, 2)` got `1e-10` instead of `0.01`. `NumberField` states the
  same rule verbatim one layer down and already moved; this is the producer one layer up
  catching up with it.
  
  Two further consequences of the same expression:
  
  - **`scale: 0` is honoured.** The test is `typeof field.scale === 'number'`, not
    truthiness — a declared zero means "steps by 1", and the spec's own example of a
    `scale: 0` field is an ordinal integer.
  - **An undeclared `scale` now resolves to `step="any"`, not to no attribute at all.**
    An absent `step` is HTML's default of 1, which marks every decimal `:invalid` and
    blocks the submit — a granularity the author never declared. This matches
    `NumberField`'s tail for the same case.
  
  **Where the change is observable.** The registered `field:*` widgets do not read this
  key: their metadata carrier is the raw object-schema field, their DOM whitelist does
  not forward `step`, and each derives its own — measured by deleting the assignment
  outright and re-rendering, which left every `<input>` on that route byte-identical. The
  key IS read on the renderer's unregistered-widget fallback, where a field whose declared
  `widget` names a component the app never registered has its leftover props spread onto
  the `<input>`; there the producer's step is the granularity the browser enforces. Both
  routes are pinned side by side in `objectFormNumericStep-9574.test.tsx`.
  
  `percent` is covered by the same expression it was always covered by, and moves from
  `10^-precision` to `10^-scale`. What `scale` means for a percent field that stores a
  0–1 fraction — stored decimals, which is what the record validator enforces, or
  displayed percentage points, which is the landed display convention — is open at
  objectui#9810 and is not decided here.
- 99c4eb8: `object-form`: a section that declares `collapsed: true` is now collapsible — the
  disclosure control is installed whether or not `collapsible` is also written
  (objectui#9780, maintainer ruling 2026-09-18, letter A).
  
  The grouped layout read `collapsed` for the section's initial state
  unconditionally, but installed the toggle only for a section that also declared
  `collapsible`. The two are independent members and every declaration face accepts
  either alone, so `collapsed: true` written by itself — the most natural spelling of
  "collapsed by default" — rendered a permanently closed section: its fields were out
  of the DOM and nothing on the page could bring them back, with no error, warning or
  degradation.
  
  `collapsible: true` on its own is unchanged (open, toggle present), and
  `collapsible: false` together with `collapsed: true` resolves the same way the
  ruling states: collapsed wins and the toggle is present. A section declaring
  neither member is untouched. Nothing is refused that was accepted before — the
  accept set is unchanged and only behaviour widens, so no author can lose anything
  they could previously depend on.
- 19d1f24: fix(plugin-form): the drawer arm hands a section's `description` to the divider it already draws
  
  An `object-form` rendered as `formType: 'drawer'` dropped its sections'
  `description`, and it dropped it one layer LATER than the default layout did.
  `ObjectForm`'s drawer map copies the key onto `DrawerFormSectionConfig` — which
  has always declared it — and `DrawerForm`'s own `section-divider` pushes then
  rebuilt the row key by key without it. So the author wrote the key correctly,
  the first layer passed it correctly, and the last layer did not take it. The
  sibling member `label` arrived in the same call, so a titled section with a
  blurb rendered the title and silently ate the blurb.
  
  Both of that file's pushes dropped it and both are repaired: the
  explicit-sections one (the shape a form view authors) and the
  derived-fieldGroups one (the fallback the drawer takes when the object's own
  metadata declares `fieldGroups` and the host passes no sections). One key copied
  onto each push; nothing else in the renderer moved.
  
  ⛔ No gate was widened. The condition that decides whether a divider row is
  drawn at all also decides the ADR-0089 section predicate and the objectui#6236
  membership claim that gates the whole group, so it is a ruling about other keys.
  The derived push keeps its heading gate untouched, and a derived group with no
  heading still draws no divider and still drops its blurb. ⚠️ The
  explicit-sections push, by contrast, was ALREADY unconditional, so once the key
  is copied a drawer section carrying a `description` and no heading renders the
  blurb alone — where the default layout draws nothing for the same member. That
  is a consequence of copying the key, not of touching the gate, and it is pinned
  as a reading.
  
  The drawer arm's behaviour here was watched by nothing before this change. It
  now has its own pin, `drawerFormSectionDescription-9834`, covering both routes a
  host can take into `DrawerForm` — through the real `ObjectForm` with
  `formType: 'drawer'`, and mounted directly — plus the derived-fieldGroups push,
  an absence control and the ungated-push reading above.
  `objectFormSectionMembers-8071` carried a sentence about which arms render a
  blurb for a headingless member, which this change makes false; it is corrected
  in the same change, as is the member-pin ledger entry for `object-form.sections`
  in `registry-inputs-spec-parity`, whose prose describes the behaviour being
  repaired. No published behaviour of `@object-ui/console` changes.
- 8f37c4e: Render a headingless section's `description` in the default (grouped) form layout
  (objectui#9835, maintainer ruling 2026-09-18, letter B).
  
  A form section that authored a `description` and neither `name` nor `label` lost its
  blurb on the default layout — the one a section-carrying `object-form` gets when it
  declares no `formType`. That layout pushes its `section-divider` row only for a member
  that yields a heading, so a member with no heading had nothing to carry the blurb on.
  The `split`, `modal`, `wizard` and `tabbed` arms all rendered it, so one authored
  section rendered differently depending only on which arm the host chose.
  
  Such a member now gets a **blurb-only** row: it carries the `description` and nothing
  else. In particular it does **not** carry the ADR-0089 `visibleWhen` predicate, the
  objectui#6236 membership claim that gates the whole group, or the
  `collapsed` / `collapsible` pair. Widening the heading gate instead (the obvious
  one-line fix) was considered and refused: that same condition implements those three
  semantics, so widening it would let an untitled section's predicate hide its group and
  let an untitled `collapsed: true` remove its fields from the DOM with no control to
  bring them back — a decision about two other keys, taken while fixing a blurb.
  
  **What changes for authors.** A section with a `description` and no title now shows
  that text on every layout arm instead of four out of five. Nothing else moves: a titled
  section renders exactly as before, and an untitled section's `visibleWhen`, `collapsed`
  and `collapsible` keep doing exactly what they did (nothing) on this layout.
- 58d65c5: `object-form`: a drawer section that declares `collapsed: true` can be opened again. The
  drawer now resolves `collapsed` / `collapsible` the way the default layout does
  (objectui#9849 step one, which converges the collapse rules onto objectui#9780).
  
  The drawer's explicit `sections` path read `collapsed` for the section's initial state
  unconditionally, but installed the disclosure control only for a section that also wrote
  `collapsible`. So `formType: 'drawer'` with `collapsed: true` written alone (the most
  natural spelling of "collapsed by default") drew a permanently closed section. Its fields
  were out of the DOM and nothing on the page could bring them back. The default layout
  stopped doing this under objectui#9780. The drawer still did, and its derived-`fieldGroups`
  path spelled the same two keys a third way.
  
  All three paths now use one resolution:
  
  - `collapsed: true` implies `collapsible`, so the control is installed.
  - `collapsible: false` together with `collapsed: true` resolves in favour of `collapsed`,
    with the control present.
  - `collapsible: true` alone is unchanged: the section is open and has the control.
  - A section declaring neither member is untouched.
  - A section is collapsed only while its row is on the page to carry the control. A drawer
    section with no heading and no description therefore keeps its fields open instead of
    hiding them behind nothing.
  
  Nothing is refused that was accepted before. The accept set is unchanged. The sections
  that render differently are ones whose fields could not be reached, plus two edge cases:
  
  - A section that shares its key with a collapsible sibling is no longer hidden by that
    sibling's toggle.
  - A drawer section that was declared `collapsed` at mount, and whose declaration is later
    removed, now follows the declaration until the user toggles it. It used to stay closed.
- 509f8ed: The section-configuration → `section-divider` projection is one path, and a modal form
  built from an object's own `fieldGroups` metadata now renders each group's authored
  `description` (objectui#9849).
  
  Six pushes across `ObjectForm`, `ModalForm` and `DrawerForm` each rebuilt the divider row
  key by key. A key one of them forgot was invisible to the author, because its siblings on
  the same section arrived in the same call — the same failure carded three times running
  for one key (objectui#9779 default arm, objectui#9834 drawer arm, and this card's modal
  derived push, the last site still dropping it). A modal form that passes no `sections` and
  leans on the object's declared `fieldGroups` drew each group's heading and silently ate
  the blurb its author wrote.
  
  All six sites now go through one projection, so the key set is copied once: the blurb, the
  ADR-0089 `visibleWhen` predicate, the objectui#6236 membership claim, the collapse pair
  and the row's span. A key added there is added for every arm at once, and a key dropped
  there is dropped for every arm at once — which is what makes the loss visible instead of
  silent.
  
  **What changes for authors.** A `fieldGroups`-derived group renders its `description` in a
  modal form, as it already did in a drawer and on the default layout. Nothing else moves:
  every arm's gate, its collapse resolution and its predicate handling are unchanged, and
  each arm hands its own resolutions to the shared projection rather than inheriting
  another's.
- 76f1543: `object-master-detail-form`'s `fields` registration no longer claims to be
  "Ignored when `sections` is given", and a section member the top-level `fields`
  excludes is now reported instead of vanishing (objectui#9884).
  
  The declaration was the wrong half, ruled from the tree rather than from the
  principle. One `SimpleObjectForm` renders this block's parent form and
  `object-form` alike — `MasterDetailForm`'s `parentSchema` memo literally builds
  a `{ type: 'object-form', ... }` node and renders it through a directly
  imported `<ObjectForm>` — and the three sibling `fields` registrations
  (`object-form`, `form`, `embeddable-form`) all declare the key as the field
  selection with no such exemption, with `objectFormFieldsMembers-8071` pinning
  it as one. Honouring the exemption would have falsified three declarations to
  satisfy one, and it would have done so on a pool that is not only the layout:
  `fields` builds the parent field set that also feeds create defaults, the
  `initialValues` merge and the values a submit carries.
  
  So the rendered outcome is unchanged and the intersection stands: the parent
  field pool is built from `fields` first, and each section resolves its members
  against that pool. What changed is that the loss is audible.
  `warnSectionMemberExcludedByFields` (`sectionFields.ts`, beside the two
  warnings objectui#8738 and objectui#3090 added) names the section, the member
  and the two keys that collided, once per distinct pair, whenever a member the
  object really declares is dropped for the sole reason that `fields` omits it —
  including the expensive case where it was the section's last surviving member
  and the section disappears with its heading. A member the object never declares
  at all is deliberately NOT recruited into this warning: it resolves to nothing
  whether or not `fields` is authored, which is a different silence with a
  different remedy.
  
  The `object-master-detail-form.sections` member pin moves in the same change
  rather than after it: its sharp row keeps the two DOM assertions objectui#8071
  slice 15 wrote, and gains the warning legs plus a firing control and a leg
  keeping the warning off the other silence. Nothing in it was relaxed.
  
  The member-pin ledger moves with it. `apps/console`'s registry-inputs parity
  suite carried the old reading in two prose passages — the
  `object-master-detail-form.sections` entry quoting the retired sentence and
  recording the drop as having no diagnostic and the finding as not acted on, and
  the slice-15 narrative repeating the quote. Both now state the ruling. That file
  is a test and releases nothing: `@object-ui/console` ships no source from it, so
  this declaration covers `@object-ui/plugin-form` alone.
  
  Refs objectui#9884, objectui#8071.
- a78cd37: Dates and numbers across the console and the plugins format in the session's
  display locale instead of the machine's (objectui#9909).
  
  Every one of these faces handed `Intl` — directly, or through a formatter called
  without one — either no locale tag or an explicit `undefined`, which is not "the
  user's locale": it is the locale of the machine the browser runs on, which is
  neither of this repository's two locale channels.
  A German or Spanish session therefore read, beside a translated label, a date or
  an amount grouped and decimal-marked the machine's way — and an amount with
  inverted separators does not read as unformatted, it reads as a different
  number. They now go through `useDisplayLocale()` (tenant regional default, then
  the active UI language, then `'en'`), and a plain helper takes that tag from its
  caller. The surfaces:
  
  - **`@object-ui/fields`** — `GridField`'s numeric and currency cells (list mode
    and computed columns) and both total cells. The same cell helper's date branch
    already used the display locale, so a single grid row read two conventions at
    once.
  - **`@object-ui/plugin-charts`** — ISO-date x-axis ticks, compact y-axis ticks,
    the single-value face, spec `format` strings and the tooltip value.
  - **`@object-ui/app-shell`** — the organization invitations, members and
    accept-invitation dates; marketplace version dates; the AI conversation row's
    older-than-a-week date and its tooltip; the build-debug token count; the
    record approvals timeline; and the metadata-admin audit, history, external
    datasource snapshot, schema-browser row estimate, flow-run start and job
    next-fire faces. The audit, history and flow-run panels format these in the
    DISPLAY locale, not in the `locale` prop they take for their UI strings
    (`AuditPanel` defaults that prop to `'en-US'`; `HistoryPanel` and
    `FlowRunsPanel` leave it optional).
  - **`@object-ui/console`** — the approvals inbox's timestamp tooltips, amounts
    and payload summary; the audit log's timestamp column; the flow runs table and
    its run detail.
  - **`@object-ui/components`** — the export dialog's record counts and the debug
    panel's event times.
  - **`@object-ui/plugin-form`** — the analytics submission count, the
    master-detail subtotal / tax / total stack and the edit-conflict dialog's
    "their save" time.
  - **`@object-ui/plugin-chatbot`** — the approvals inbox's past-30-days date and
    the times stamped on local-mode chat messages (the user's and the
    auto-response).
  - **`@object-ui/plugin-dashboard`** — the record-count badge, and the currency
    and date-format branches of `renderFieldValue`, which was handed the display
    locale and spent it only on its percent branch.
  - **`@object-ui/plugin-grid`** — the record-detail panel's inferred currency
    value and the mobile card's amount line, siblings of date cells already on the
    display locale.
  - **`@object-ui/plugin-designer`** — `VersionHistory`'s version times.
  
  A host that mounts one of the components that newly read the display locale with
  NO `I18nProvider` now gets react-i18next's once-per-module `NO_I18NEXT_INSTANCE`
  notice in the console on the first such mount; the faces still render, in the
  channel's `'en'` last resort, and mounting an `I18nProvider` (as the console
  does) avoids the notice.
  
  **Additive API** (nothing that compiled before stops compiling):
  
  - `@object-ui/types`: `ValidationContext` gains an optional `locale`. At this
    change, the `@object-ui/core` validation engine prints the `date_min` /
    `date_max` bound in it; omitted, `Intl` follows the runtime default, as
    `formatDisplayNumber` already declares for a caller with no locale in hand.
  
    ⚠️ **Dated note, 2026-09-25 — that engine (`ValidationEngine`) is removed from
    `@object-ui/core` by a later change; `ValidationContext.locale` stays declared in
    `@object-ui/types`, and at that change nothing in `@object-ui/core` reads it —
    objectui#7659.**
  
    ⚠️ **Dated note, 2026-09-27 — `ValidationContext` itself is removed from
    `@object-ui/types` by a later change, with the rest of the Phase 3.5
    validation types it belonged to, so the `locale` member this entry adds no
    longer exists — objectui#10719.**
  - `@object-ui/plugin-report`: `exportReport`, `exportAsHTML` and `exportAsPDF`
    take a trailing optional `locale` for the exported file's "Generated:" time,
    and `LiveExportOptions` gains an optional `locale` that `exportWithLiveData`
    forwards. Omitted, the time uses the display channel's own last resort
    (`'en'`), never the machine's locale. `ReportViewer` passes the session's
    display locale. The locale is deliberately NOT a `ReportExportConfig` member:
    that type is authored report metadata, and a display locale belongs to the
    session.
  
  **One census, repository-wide.** `plugin-detail`'s machine-locale census pin
  (objectui#9786) is now a single test, `machineLocaleCensus-9909.test.ts` in
  `@object-ui/i18n`, covering every workspace package whose manifest depends on
  `@object-ui/i18n`. It refuses any call site that passes nothing, `undefined`,
  the `'default'` pseudo-tag (a subtag no locale data answers, so `Intl` resolves
  it to the machine's locale) or a hard-coded tag, unless the site is declared
  with its reason — for example the `catch` fallback for a tag `Intl` itself
  rejected, or an ISO formatter feeding `<input type="date">`. Each declared site
  is counted exactly, so deleting one without its entry is refused too. The
  per-package pin it replaces is deleted. The runtime tripwire that observes the
  argument each locale-taking call (`Intl` constructors, `Date` and `Number`
  `toLocale*`) actually receives moved into the private `@object-ui/test-support`
  package, and every surface above is pinned with it: the same data under two
  declared locales must render differently, NO locale-taking call may receive the
  machine's locale (nothing, `undefined` or `'default'`), and the surface's own
  calls must receive the declared tag. A call carrying another declared tag, such
  as the `'en'` of the session's UI language, is tolerated by design: only the
  machine's locale is the defect.
- 9f7e846: Refuse a row cap the contract already refuses before it reaches `$top`, at the
  LAST read point in the repo that still forwarded one — `record:line_items`
  (objectui#9925).
  
  This panel spelled its row cap as a bare `schema.limit ?? DEFAULT_LINE_ITEMS_LIMIT`.
  `??` rejects only `null` and `undefined`, so a value the contract refuses was not
  nullish and survived as a real fetch window: it reached the adapter as `$top: 0`,
  the panel asked the server for nothing, and the empty line-items grid named no
  cause. A negative went out the same way, and a non-integer became a fractional
  window.
  
  The read now goes through one resolver, mirroring the shape objectui#9853 landed
  on `ObjectGrid`, objectui#9897 repeated on `ListView`, and objectui#9925 landed on
  `object-kanban`, `object-timeline` and `record:reference_rail` — one resolver at
  every entry is what keeps the answer single. A refused value is dropped, this
  panel's own default is used, and one `console.warn` names the block, the child
  object and the value. The warning is conditional and deduped: an absent `limit`
  and a usable one both stay silent, and one declaration warns once rather than
  once per render.
  
  This closes BOTH entrances into the panel, which is why the repair is at the read
  point. The panel reads one key, and two authoring shapes fill it: a `dataSource`
  binding lowers a named view's `pagination.pageSize` into `schema.limit`, and a
  panel with no binding at all carries the authored `limit` straight through. A
  repair at the lowering layer would close only the first.
  
  Refusing this is not a renderer choosing a meaning. `@objectstack/spec` declares
  the element data source `limit` a binding lowers into this key a positive integer
  (`z.number().int().positive().optional()`), and so is the `pagination.pageSize`
  of a named view that fills it.
  
  ⛔ No fallback literal changed: the panel keeps the `500` it already documented.
  ⛔ No shared helper was extracted — a shared home would be `@object-ui/core`,
  which is objectui#9928's package and out of this card's face.
- fb336df: Move `lucide-react` from `^1.31.0` to `^1.43.0` in every package that declares it, and
  repair what the jump breaks, so icons resolved from a STRING keep drawing a glyph.
  
  Measured once against the installed 1.43.0 artifact when this change was made; nothing in
  the repository re-derives these readings. Across the jump lucide removes no runtime export,
  no public type name and no `lucide-react/dynamic.mjs` name, and every name this repository
  imports from `lucide-react` resolves. Exactly one key leaves the runtime `icons` record:
  `Trash2`, retired in favour of `trash`.
  
  What a user sees change:
  
  - Icons the lazy icon seam draws (`resolveIcon`, objectui#9251) get their path data again.
    lucide 1.43.0 icon modules export their path data inside `__iconData` and no longer
    export `__iconNode`; the seam now reads both. Reading only `__iconNode` against 1.43.0
    leaves every such glyph an empty box, with nothing thrown or logged.
  - `DetailView`'s delete action and three schema-catalog examples spell their icon
    `trash`, not `trash-2`, so they keep resolving. The glyph is unchanged: 1.43.0's `trash`
    path data is byte-identical to the `trash-2` path data of 1.31.0 and 1.35.0. Anything
    that already authored `trash` now draws that same artwork, because lucide moved it under
    the `trash` name; a few other glyphs were also redrawn upstream.
  - Icons imported as COMPONENTS carry lucide 1.43.0's own classes: one class per declared
    alias (a spinner renders `class="lucide lucide-loader-circle lucide-loader-2 ..."`), and
    no longer the class lucide used to derive from the PascalCase key where that differs
    (`ArrowDown01` no longer carries `lucide-arrow-down01`). The canonical
    `lucide-<icon name>` class is still there, so a `.lucide-loader-circle` selector still
    matches.
  - Icons resolved from a STRING through the seam keep the classes they had: `lucide`, the
    canonical `lucide-<icon name>` class and the key-derived class. They do not carry
    lucide's per-alias classes. That is a maintainer ruling (objectui#8941, option C): the
    alias list lives only inside each lazily loaded icon module, and it was not moved into
    the eager name list. A selector that targets an alias class matches a component-imported
    icon and not a string-resolved one. This also dates the example in the objectui#9251
    entry: `trash-2` no longer resolves as a string, so no seam-drawn glyph carries
    `lucide-trash2 lucide-trash-2`; a digit-bearing name that still resolves, such as
    `arrow-down-0-1`, carries `lucide-arrow-down01 lucide-arrow-down-0-1`.
- 425762e: `object-master-detail-form` declares `formType` as a closed vocabulary instead of a bare `string`.
  
  The block declared `formType` as `type: 'string'` while the sibling `object-form` declared the
  same key as an `enum`, and both funnel into the renderer that switches on those variant names. A
  value outside the vocabulary therefore matched no branch and fell through to the flat field list
  with no diagnostic — measured, a `formType` of `'wizzard'` renders the parent half with its
  authored sections silently gone.
  
  The declared set is `simple | tabbed`, measured against the master-detail composition rather than
  copied from the sibling's six: `drawer` and `modal` host the parent half in a portal dialog outside
  the master-detail container, so its single bottom Save bar has no form to submit; `wizard` mounts
  only the current step's fields and turns that Save bar into a `Next`; `split` renders inline but
  persists through `dataSource.create` instead of the atomic batch.
  
  Authoring-surface only. The manifest, the JSX-page compiler and the save gate now report an
  out-of-vocabulary value as `invalid-enum`; rejection at publish time remains `@objectstack/spec`'s.
- 584eeca: The record dialog now draws a `form.sections[].group` section (objectui#11542).
  
  A form view section can declare its members by pointing `group` at one of the
  object's `fieldGroups` (the reference form of objectstack#13855). `ObjectForm`
  resolved that form, but `ModalForm` did not, and the console's More actions ›
  Edit / New dialog and action-opened modals mount `ModalForm` directly with the
  form view's sections as authored. A `{ group }` section therefore reached the
  dialog with no fields and was dropped: a tabbed form view showed no tab for the
  group, a stacked one showed no header, and the fields only that group carries
  could not be edited in the dialog.
  
  `ModalForm` now resolves its sections through `resolveSectionGroupReferences`,
  the same resolver `ObjectForm` uses, against the object schema it already
  loads. The group's section is drawn with the group's label and members in both
  content layouts, its members pass the same field-level security gate as
  enumerated fields, and an unknown group renders nothing and is reported once,
  as it is on `ObjectForm`. A section list that uses no `group` reaches the
  dialog unchanged.
- 83ec618: `README.md`'s "Not a `FormField` key" table said a field-level `className` is
  "read on exactly one pseudo-field, `type: 'section-divider'`". That quantifier
  holds only for the renderer's *explicit* read — `className={fp.className}` on
  the `section-divider` branch of
  `packages/components/src/renderers/form/form.tsx`. The same renderer forwards
  every key it did not destructure, and `className` is not among the names taken
  off the field config, not among the ones `stripRendererOnlyProps` removes, and
  so rides `{...fieldProps}` into `renderFieldComponent`, whose built-in `input`
  branch spreads it onto `<Input>`. A field-level `className` therefore lands
  visibly on ordinary built-in controls, and a reader taking "exactly one"
  literally concludes the opposite of what the code does (objectui#5131).
  
  The cell now describes the contract rather than the reader count: an undeclared
  key still rides the props spread down to whichever component the field resolves
  to, nothing in the contract promises that, and a registered widget honours it
  only if it happens to spread its leftover props — the wording the docs site
  already ships, so the two sources agree again. The advice in the row is
  unchanged and was never wrong (`span` / `colSpan` for width,
  `FormSchema.fieldContainerClass` for the grid), and the explicit
  `section-divider` read is kept, now named as explicit.
  
  This is a documentation fix to a file `plugin-form` publishes to npm, which is
  why it carries a version: the npm landing page only picks up the correction on a
  release. No behaviour, export, type, or `dist` byte changes.
- 4d963a2: fix(plugin-form): `object-form`'s default layout hands a section's `description` to the divider it already draws
  
  An `object-form` that declares `sections` and no `formType` renders through
  `SimpleObjectForm`'s grouped branch, which rebuilds each section key by key into
  a virtual `section-divider` row. That rebuild copied `label`, the ADR-0089
  `visibleWhen`, the objectui#6236 membership claim and the collapse pair — and
  not `description`. The key was therefore dropped on the layout an author reaches
  by default, while `SectionDivider` (the very component the row renders as) has
  always drawn a blurb and the `tabbed` / `wizard` / `split` / `modal` rebuilds all
  copied one. Its sibling `label` on the same member arrived, so a titled section
  with a blurb rendered the title and silently ate the blurb.
  
  Measured on this branch, arm by arm, through the real renderer: `tabbed`,
  `wizard`, `split` and `modal` render it; the default layout and `drawer` did
  not. Only the default layout is changed here — the `drawer` miss is a separate
  defect and is handed back as a finding rather than fixed under this card.
  
  The boundary that did NOT move: the divider row exists only for a member that
  yields a heading (a `name` or a `label`), so a member carrying a `description`
  and neither of those still draws no divider and still drops its blurb. That gate
  also decides the section predicate and the membership claim, so widening it is a
  ruling about other keys, not this one.
  
  `objectFormSectionMembers-8071`'s sixth row pinned the drop as behaviour; it is
  rewritten onto the new behaviour in this same change, plus a row pinning the
  boundary above. `registry-inputs-spec-parity`'s member-pin ledger entry for
  `object-form.sections` described the old row in prose and is corrected with it —
  no published behaviour of `@object-ui/console` changes.
- 43ca9d5: `SimpleObjectForm`: consult a declared `submitHandler` before the inline-fields carve-out
  
  `ObjectFormSchema.submitHandler` is documented as handing the collected values to the host INSTEAD of calling `dataSource.create` / `dataSource.update`, so a form that declares it has a submit target with or without an adapter. `SimpleObjectForm.handleSubmit` nevertheless opened with the inline-fields carve-out (`hasInlineFields && !dataSource`), which returned before the persistence chain: a host that had declared it owns the write was never asked, and `onSuccess` confirmed a write that never happened (measured `onSuccess 1 / submitHandler 0`).
  
  The carve-out now fires only when no `submitHandler` is declared, and the "no submit target" refusal moved into the persistence chain after the seam — the shape the five variant renderers already use, reusing their shared refusal from `submitTarget.ts` rather than a private copy. A form with inline fields and no seam is unchanged: its `onSuccess` is still the write.
- bd09957: fix(form): a whole-row field now spans the whole row at **every** breakpoint tier, not only the widest
  
  The form's column count is resolved per tier by container queries
  (`grid-cols-1 @md:grid-cols-2 @2xl:grid-cols-3` is three column counts on one
  screen), but the renderer emitted a single col-span class for the widest tier
  that reached the target. A field authored `span: 'full'` — the spelling
  `@objectstack/spec` declares as «whole row at any column count» and tells
  authors to prefer — therefore took 1 of 2 cells at the middle tier, rendering
  pixel-identical to authoring nothing at all (measured in Chromium at 285px of
  a 586px grid). It now emits one class per multi-column tier, each clamped to
  that tier's column count: `@md:col-span-2 @2xl:col-span-3`.
  
  ⚠️ **Existing forms will look different at intermediate container widths** —
  that is the fix. A field that was silently narrow in a modal or drawer now
  occupies the full row there, as its metadata always asked. Narrowest and
  widest tiers are unchanged, and a `colSpan` smaller than the grid is
  unchanged. Layouts hand-tuned around the old behaviour should be re-checked at
  modal width.
- ba306e3: Honour the declared `submitHandler` seam in every form variant, not just the simple one.
  
  `ObjectFormSchema.submitHandler` is documented as the seam a host uses to own persistence: the form validates and hands the collected values over instead of calling `dataSource.create` / `dataSource.update`. `ObjectForm` forwarded the key into every variant it routes to, but only `SimpleObjectForm` read it — `TabbedForm`, `WizardForm`, `SplitForm`, `DrawerForm` and `ModalForm` persisted directly.
  
  **Behaviour change on a persistence path.** A master-detail parent half rendered `tabbed` (or `split`) now commits through the atomic `batchTransaction` together with its child collections, instead of writing the parent independently through `dataSource.create`. Previously the child leg was never attempted on those layouts: the parent was committed alone, the entered line items were silently discarded, no compensation ran, and a success toast confirmed the save. A failing child leg now leaves no committed parent, on every layout that renders the parent half inline.
  
  `WizardForm` additionally skips its own default success toast / redirect arms when a `submitHandler` is present, matching `ObjectForm`, so a host that owns the write also owns the outcome.
  
  The `object-master-detail-form.formType` vocabulary is unchanged and stays `simple | tabbed`.
- 26a2238: `navigateOnSuccess` now honours a mounted host, and says so when its destination is refused
  
  `ObjectForm` and `WizardForm` consume `navigateOnSuccess` through
  `resolveSuccessNavigate`, and both arms travelled to an accepted destination with a bare
  `window.location.assign`. A rooted path such as `/apps/x/o/record/{id}` assigned that way
  resolves against the ORIGIN root, so under a host mounted at a sub-path (the framework CLI
  configures one for every embedded deployment) an authored in-app destination left the
  application. Both arms now route an app-relative destination through the injected
  navigation seam both components already held for `submitBehavior.url`, so a mounted host's
  basename is applied. With no host seam the behaviour is byte-for-byte what it was — a host
  with no router has no basename, so origin-rooted resolution is already correct there. A
  same-origin ABSOLUTE destination also keeps browser-level navigation: the seam's declared
  input is an application-relative path, and an author who spelled out a whole address asked
  for that address.
  
  A declared `navigateOnSuccess` whose destination is refused — a mistyped value, or a written
  record carrying no usable id — used to produce a success toast identical to the one a form
  with no `navigateOnSuccess` produces, so the navigation failed with nobody told. That toast
  now carries a note that the declared navigation did not happen, and the template the author
  wrote is logged for them. The write genuinely succeeded, so this stays a success rather than
  becoming an error state.
  
  Which destinations are ACCEPTED is unchanged: the same-origin guard, the `{id}` /
  `{recordId}` dialect and the unescaped interpolation are the subject of an open contract
  question and are deliberately untouched here.
- 5d79faf: Variant forms refuse a submit that has nowhere to go, instead of reporting success
  
  `TabbedForm`, `WizardForm`, `SplitForm`, `DrawerForm` and `ModalForm` each opened
  `handleSubmit` with `if (!dataSource) { await schema.onSuccess?.(data); return data; }`
  — a success signal emitted without consulting a declared `submitHandler` and without
  persisting anything. Through `MasterDetailForm`, whose parent schema declares both
  `submitHandler: submitViaBatch` and `onSuccess: handleSaved`, that produced a success
  toast and, in create mode, a form reset clearing values nobody wrote.
  
  All five now answer the question the same way `SimpleObjectForm` and the `object-form`
  element gate already do. A form has a submit target when it has a `dataSource` or a
  declared `submitHandler`; with neither, the one legitimate shape is inline fields —
  a non-empty `customFields`, or `sections` whose fields are all inline runtime
  `FormField` objects — whose `onSuccess` is the write. Anything else throws
  `DataSource is required for form submission (inline mode not configured)`, which
  reaches `schema.onError` and is rethrown. A declared `submitHandler` is consulted
  first, so a host that owns the write is never bypassed for want of an adapter it
  never needed.
- Updated dependencies [7b10bef]
- Updated dependencies [97abedc]
- Updated dependencies [b46c58f]
- Updated dependencies [a507334]
- Updated dependencies [ad694ac]
- Updated dependencies [6f96fca]
- Updated dependencies [afb2284]
- Updated dependencies [3ac2de8]
- Updated dependencies [0aacecc]
- Updated dependencies [63f4f92]
- Updated dependencies [777fca2]
- Updated dependencies [c131d9e]
- Updated dependencies [5f00ff4]
- Updated dependencies [c9e073a]
- Updated dependencies [0361d6b]
- Updated dependencies [7b395d8]
- Updated dependencies [0879812]
- Updated dependencies [8cedb0d]
- Updated dependencies [162621b]
- Updated dependencies [4c6f549]
- Updated dependencies [80c5412]
- Updated dependencies [6cc910b]
- Updated dependencies [061f5e8]
- Updated dependencies [2dd4d3f]
- Updated dependencies [e686f4d]
- Updated dependencies [212c451]
- Updated dependencies [a04b06d]
- Updated dependencies [4ab4f1b]
- Updated dependencies [b57107d]
- Updated dependencies [e3ea4f9]
- Updated dependencies [65f1e8d]
- Updated dependencies [1f8ef0a]
- Updated dependencies [bb5d4ee]
- Updated dependencies [dc666f7]
- Updated dependencies [3335767]
- Updated dependencies [8b1f066]
- Updated dependencies [af243c1]
- Updated dependencies [cff4b77]
- Updated dependencies [31938f0]
- Updated dependencies [961ceaa]
- Updated dependencies [f3f4e4c]
- Updated dependencies [a05c350]
- Updated dependencies [1dbb993]
- Updated dependencies [2b5f509]
- Updated dependencies [808f339]
- Updated dependencies [6cf5999]
- Updated dependencies [274e14a]
- Updated dependencies [8c10f4f]
- Updated dependencies [90dac98]
- Updated dependencies [6096f20]
- Updated dependencies [544aca2]
- Updated dependencies [ea02938]
- Updated dependencies [a14fb23]
- Updated dependencies [ae98f1d]
- Updated dependencies [f98eddf]
- Updated dependencies [ce6bd99]
- Updated dependencies [a5b08c9]
- Updated dependencies [86982ac]
- Updated dependencies [8c929e6]
- Updated dependencies [cdefa2a]
- Updated dependencies [2fc2a24]
- Updated dependencies [0961d5e]
- Updated dependencies [9d25b9b]
- Updated dependencies [6276478]
- Updated dependencies [5e67837]
- Updated dependencies [ff14e29]
- Updated dependencies [9b28151]
- Updated dependencies [64563a9]
- Updated dependencies [1a5003f]
- Updated dependencies [09ab32b]
- Updated dependencies [8acc51b]
- Updated dependencies [ea9d17f]
- Updated dependencies [45362a3]
- Updated dependencies [2a943bf]
- Updated dependencies [111fa4c]
- Updated dependencies [93a689d]
- Updated dependencies [4357a27]
- Updated dependencies [e5f4343]
- Updated dependencies [3261e64]
- Updated dependencies [f5178a2]
- Updated dependencies [2ad3671]
- Updated dependencies [39bf246]
- Updated dependencies [8740e86]
- Updated dependencies [d22b37b]
- Updated dependencies [8c0e550]
- Updated dependencies [fde4caf]
- Updated dependencies [caf0ed0]
- Updated dependencies [1daf477]
- Updated dependencies [3d614ea]
- Updated dependencies [a7df45f]
- Updated dependencies [6c2f3c5]
- Updated dependencies [fb13e85]
- Updated dependencies [c2d8659]
- Updated dependencies [6516320]
- Updated dependencies [98b1a7c]
- Updated dependencies [e0f8202]
- Updated dependencies [ac2d6f1]
- Updated dependencies [9fbbb17]
- Updated dependencies [c3a26cc]
- Updated dependencies [a66e58e]
- Updated dependencies [d89492c]
- Updated dependencies [9a5f998]
- Updated dependencies [1c5ee33]
- Updated dependencies [9327397]
- Updated dependencies [17cc3a3]
- Updated dependencies [a9c5ea0]
- Updated dependencies [02e6d36]
- Updated dependencies [4758b33]
- Updated dependencies [4758b33]
- Updated dependencies [4758b33]
- Updated dependencies [f905090]
- Updated dependencies [3cd6c5e]
- Updated dependencies [5bb855d]
- Updated dependencies [9c78ebe]
- Updated dependencies [12809a5]
- Updated dependencies [9c78ebe]
- Updated dependencies [12809a5]
- Updated dependencies [7afc81d]
- Updated dependencies [f9c06ef]
- Updated dependencies [5ad3b88]
- Updated dependencies [f9d772b]
- Updated dependencies [bf14b64]
- Updated dependencies [4345558]
- Updated dependencies [97b6c21]
- Updated dependencies [26ca2ad]
- Updated dependencies [41ae65b]
- Updated dependencies [baac95a]
- Updated dependencies [13220af]
- Updated dependencies [29b45f6]
- Updated dependencies [39b8d51]
- Updated dependencies [17b323e]
- Updated dependencies [b956e69]
- Updated dependencies [b32e7de]
- Updated dependencies [ff94a12]
- Updated dependencies [33e58d8]
- Updated dependencies [256b4c9]
- Updated dependencies [97672ba]
- Updated dependencies [c5ec15c]
- Updated dependencies [fec3b1a]
- Updated dependencies [b8e0941]
- Updated dependencies [0c50f18]
- Updated dependencies [1dae95a]
- Updated dependencies [e32dae1]
- Updated dependencies [d0c0c7f]
- Updated dependencies [30b11ad]
- Updated dependencies [4aebea0]
- Updated dependencies [f976774]
- Updated dependencies [3d6badf]
- Updated dependencies [25cb364]
- Updated dependencies [a60539b]
- Updated dependencies [de1b879]
- Updated dependencies [c6678b1]
- Updated dependencies [0638322]
- Updated dependencies [e3782d2]
- Updated dependencies [db0beb2]
- Updated dependencies [997ce38]
- Updated dependencies [ae0b9d3]
- Updated dependencies [ad1785c]
- Updated dependencies [3b469c8]
- Updated dependencies [990a2d6]
- Updated dependencies [990a2d6]
- Updated dependencies [1c84036]
- Updated dependencies [1c84036]
- Updated dependencies [6650259]
- Updated dependencies [4f8b7f8]
- Updated dependencies [9e6619f]
- Updated dependencies [f6ae5e2]
- Updated dependencies [eb97ce6]
- Updated dependencies [7343376]
- Updated dependencies [b2683a2]
- Updated dependencies [dded788]
- Updated dependencies [b45d463]
- Updated dependencies [54a7830]
- Updated dependencies [f3135a4]
- Updated dependencies [b5696d3]
- Updated dependencies [3f9d926]
- Updated dependencies [e978ed5]
- Updated dependencies [6a7f24e]
- Updated dependencies [b3c96d6]
- Updated dependencies [8d0ca91]
- Updated dependencies [c30c8dd]
- Updated dependencies [244d516]
- Updated dependencies [deca847]
- Updated dependencies [ac15833]
- Updated dependencies [ac15833]
- Updated dependencies [e2dffc9]
- Updated dependencies [328abeb]
- Updated dependencies [dd0d78f]
- Updated dependencies [24d3e65]
- Updated dependencies [95a7c8d]
- Updated dependencies [e227156]
- Updated dependencies [cc4e476]
- Updated dependencies [92970c4]
- Updated dependencies [d570eaa]
- Updated dependencies [4b742f4]
- Updated dependencies [42687ba]
- Updated dependencies [6cd8f66]
- Updated dependencies [24a0f14]
- Updated dependencies [797a30f]
- Updated dependencies [b4075c0]
- Updated dependencies [9b85600]
- Updated dependencies [e327c89]
- Updated dependencies [2eaf5be]
- Updated dependencies [bf7ab35]
- Updated dependencies [99878d8]
- Updated dependencies [3c13675]
- Updated dependencies [63ab761]
- Updated dependencies [0eb9f36]
- Updated dependencies [ae582b7]
- Updated dependencies [51c2949]
- Updated dependencies [a4b017e]
- Updated dependencies [8732846]
- Updated dependencies [559a2e2]
- Updated dependencies [db11afd]
- Updated dependencies [154075a]
- Updated dependencies [582edef]
- Updated dependencies [19f484f]
- Updated dependencies [0a78a20]
- Updated dependencies [615346d]
- Updated dependencies [75dcc81]
- Updated dependencies [55a12a8]
- Updated dependencies [edfcf5a]
- Updated dependencies [0a3e540]
- Updated dependencies [c021b35]
- Updated dependencies [f61dab1]
- Updated dependencies [b0a05dd]
- Updated dependencies [dd5ff19]
- Updated dependencies [54997ff]
- Updated dependencies [81f8498]
- Updated dependencies [a782fa7]
- Updated dependencies [1d6a23d]
- Updated dependencies [0645133]
- Updated dependencies [76e9df0]
- Updated dependencies [0ecaa7d]
- Updated dependencies [b24f93a]
- Updated dependencies [6158e4c]
- Updated dependencies [cff8641]
- Updated dependencies [c27b575]
- Updated dependencies [84b275c]
- Updated dependencies [0e6e76b]
- Updated dependencies [bf43afa]
- Updated dependencies [385ebc5]
- Updated dependencies [3a0e7ab]
- Updated dependencies [858eafb]
- Updated dependencies [a8c5509]
- Updated dependencies [c2a8d23]
- Updated dependencies [0ffc423]
- Updated dependencies [3cc4fe5]
- Updated dependencies [cd5b19a]
- Updated dependencies [cd5b19a]
- Updated dependencies [17dc167]
- Updated dependencies [20d23be]
- Updated dependencies [20d23be]
- Updated dependencies [2e3da72]
- Updated dependencies [1263e40]
- Updated dependencies [e6bc087]
- Updated dependencies [9419df1]
- Updated dependencies [8bab157]
- Updated dependencies [a7557a7]
- Updated dependencies [7d074ba]
- Updated dependencies [6158e4c]
- Updated dependencies [6158e4c]
- Updated dependencies [52aad5c]
- Updated dependencies [18d1a0a]
- Updated dependencies [7fed09d]
- Updated dependencies [c1763e5]
- Updated dependencies [58da8ae]
- Updated dependencies [a8b9889]
- Updated dependencies [138ad45]
- Updated dependencies [138ad45]
- Updated dependencies [5262f7d]
- Updated dependencies [6aa029b]
- Updated dependencies [2124d04]
- Updated dependencies [be52115]
- Updated dependencies [770cc5b]
- Updated dependencies [1a88ce2]
- Updated dependencies [a1a44d6]
- Updated dependencies [e0a9c67]
- Updated dependencies [5638529]
- Updated dependencies [5638529]
- Updated dependencies [d0fba91]
- Updated dependencies [c476be0]
- Updated dependencies [c82ff39]
- Updated dependencies [6c3da53]
- Updated dependencies [31987bd]
- Updated dependencies [3c3ce15]
- Updated dependencies [063119f]
- Updated dependencies [e100589]
- Updated dependencies [304f611]
- Updated dependencies [e46ee77]
- Updated dependencies [f9c8c4e]
- Updated dependencies [6e9c8d2]
- Updated dependencies [9547063]
- Updated dependencies [3f6efd6]
- Updated dependencies [52c95a1]
- Updated dependencies [55d18c6]
- Updated dependencies [c4ab6d0]
- Updated dependencies [0e9058b]
- Updated dependencies [c4ab6d0]
- Updated dependencies [5988b6b]
- Updated dependencies [6158e4c]
- Updated dependencies [00ccdf7]
- Updated dependencies [9d9ed54]
- Updated dependencies [6007dd4]
- Updated dependencies [4a1adb7]
- Updated dependencies [4a1adb7]
- Updated dependencies [4a1adb7]
- Updated dependencies [185b7a0]
- Updated dependencies [50c73fe]
- Updated dependencies [ca3de72]
- Updated dependencies [83e3f83]
- Updated dependencies [401611b]
- Updated dependencies [2c0ddf2]
- Updated dependencies [4abc0aa]
- Updated dependencies [f560ded]
- Updated dependencies [2b188fa]
- Updated dependencies [b654d4e]
- Updated dependencies [f68e0a0]
- Updated dependencies [aea682a]
- Updated dependencies [fcdc8ec]
- Updated dependencies [2d576e4]
- Updated dependencies [8366acc]
- Updated dependencies [95e58a3]
- Updated dependencies [9d7419b]
- Updated dependencies [fc7db05]
- Updated dependencies [9ed8d0f]
- Updated dependencies [c73cdb5]
- Updated dependencies [6f5719e]
- Updated dependencies [d0097af]
- Updated dependencies [432882b]
- Updated dependencies [64dae8e]
- Updated dependencies [b06e374]
- Updated dependencies [06a8af5]
- Updated dependencies [6a91586]
- Updated dependencies [a04d7c6]
- Updated dependencies [5ccc500]
- Updated dependencies [f3c2bb0]
- Updated dependencies [978507b]
- Updated dependencies [778138e]
- Updated dependencies [9801765]
- Updated dependencies [9cebfca]
- Updated dependencies [460575f]
- Updated dependencies [d796c8d]
- Updated dependencies [594704f]
- Updated dependencies [d3995fe]
- Updated dependencies [1b1d772]
- Updated dependencies [d88e20f]
- Updated dependencies [2d7304d]
- Updated dependencies [636b236]
- Updated dependencies [4172589]
- Updated dependencies [d6d8fb9]
- Updated dependencies [64d624d]
- Updated dependencies [053fdc8]
- Updated dependencies [41b7ce3]
- Updated dependencies [ae476b8]
- Updated dependencies [39f4309]
- Updated dependencies [95bad12]
- Updated dependencies [d2fb6ef]
- Updated dependencies [7cd3987]
- Updated dependencies [ee3b878]
- Updated dependencies [e304a4e]
- Updated dependencies [fda49e5]
- Updated dependencies [490d9a9]
- Updated dependencies [fc62bb4]
- Updated dependencies [41df893]
- Updated dependencies [0cba1b7]
- Updated dependencies [00f3eb5]
- Updated dependencies [1ec291c]
- Updated dependencies [453dbaa]
- Updated dependencies [95f8704]
- Updated dependencies [f8cdbf2]
- Updated dependencies [69a2163]
- Updated dependencies [24e027e]
- Updated dependencies [2c3cd1b]
- Updated dependencies [e176053]
- Updated dependencies [e30ed15]
- Updated dependencies [90665e0]
- Updated dependencies [8d3a529]
- Updated dependencies [5ac2e2c]
- Updated dependencies [194fae1]
- Updated dependencies [7e19d03]
- Updated dependencies [b08b7eb]
- Updated dependencies [1e946c9]
- Updated dependencies [546ddf7]
- Updated dependencies [864154e]
- Updated dependencies [b023625]
- Updated dependencies [75bd83d]
- Updated dependencies [44d075b]
- Updated dependencies [40c479a]
- Updated dependencies [971d387]
- Updated dependencies [ee851c3]
- Updated dependencies [6414dfd]
- Updated dependencies [a8d5c71]
- Updated dependencies [905b21f]
- Updated dependencies [88e9109]
- Updated dependencies [2c45966]
- Updated dependencies [db3a600]
- Updated dependencies [3a3db76]
- Updated dependencies [0d723a3]
- Updated dependencies [0c95d3d]
- Updated dependencies [3e4fa2c]
- Updated dependencies [b5b928a]
- Updated dependencies [6fd2cf7]
- Updated dependencies [5fa06c4]
- Updated dependencies [52a43de]
- Updated dependencies [195052f]
- Updated dependencies [e4559d1]
- Updated dependencies [2c71482]
- Updated dependencies [129bcc5]
- Updated dependencies [a26b9e4]
- Updated dependencies [5ef9c4f]
- Updated dependencies [46f0bb4]
- Updated dependencies [06b82b8]
- Updated dependencies [8ec11e1]
- Updated dependencies [6f81384]
- Updated dependencies [22ba927]
- Updated dependencies [8631c32]
- Updated dependencies [f8c70f4]
- Updated dependencies [5d3a2d1]
- Updated dependencies [8f1d995]
- Updated dependencies [b362c1b]
- Updated dependencies [f9c34df]
- Updated dependencies [dddb942]
- Updated dependencies [00c665e]
- Updated dependencies [29754cf]
- Updated dependencies [d7de534]
- Updated dependencies [3c2b6f7]
- Updated dependencies [6e88630]
- Updated dependencies [b84dc18]
- Updated dependencies [ac8abb0]
- Updated dependencies [9d86e1d]
- Updated dependencies [3a5817f]
- Updated dependencies [99a3c2d]
- Updated dependencies [5961030]
- Updated dependencies [f24de8b]
- Updated dependencies [c8ea8af]
- Updated dependencies [9602dc8]
- Updated dependencies [3190414]
- Updated dependencies [4e480f5]
- Updated dependencies [38a123c]
- Updated dependencies [299102e]
- Updated dependencies [30c73cd]
- Updated dependencies [830ed58]
- Updated dependencies [d7acad6]
- Updated dependencies [45a9aeb]
- Updated dependencies [713db46]
- Updated dependencies [c71e14d]
- Updated dependencies [bf3a03c]
- Updated dependencies [cb55718]
- Updated dependencies [748494b]
- Updated dependencies [5967be0]
- Updated dependencies [831be72]
- Updated dependencies [29cb85b]
- Updated dependencies [3e028c8]
- Updated dependencies [d0889e2]
- Updated dependencies [ce503e5]
- Updated dependencies [f20dcf0]
- Updated dependencies [12402a9]
- Updated dependencies [aff3d7a]
- Updated dependencies [4ca30d0]
- Updated dependencies [7a5da14]
- Updated dependencies [fff9645]
- Updated dependencies [9c3b7ce]
- Updated dependencies [2c1c967]
- Updated dependencies [9486ac6]
- Updated dependencies [9486ac6]
- Updated dependencies [4d5f9b4]
- Updated dependencies [d6ceb8d]
- Updated dependencies [dc4365c]
- Updated dependencies [e321d52]
- Updated dependencies [969ba84]
- Updated dependencies [98188c2]
- Updated dependencies [4c68077]
- Updated dependencies [7977ff9]
- Updated dependencies [3beef6d]
- Updated dependencies [06b8c42]
- Updated dependencies [46b9bc9]
- Updated dependencies [f46bd39]
- Updated dependencies [b98352a]
- Updated dependencies [b76ca67]
- Updated dependencies [45ac2cb]
- Updated dependencies [b97790a]
- Updated dependencies [dbd5194]
- Updated dependencies [7c9b044]
- Updated dependencies [e552c31]
- Updated dependencies [d47de51]
- Updated dependencies [3fe6463]
- Updated dependencies [b392674]
- Updated dependencies [4f3a1e2]
- Updated dependencies [31ab372]
- Updated dependencies [846889b]
- Updated dependencies [2acd8e1]
- Updated dependencies [7b90231]
- Updated dependencies [26896c6]
- Updated dependencies [67fc3b0]
- Updated dependencies [8579e34]
- Updated dependencies [d57db5d]
- Updated dependencies [33a3b3c]
- Updated dependencies [b87f15b]
- Updated dependencies [045d20b]
- Updated dependencies [a2d2515]
- Updated dependencies [c18d099]
- Updated dependencies [0caacca]
- Updated dependencies [adb2a86]
- Updated dependencies [03380aa]
- Updated dependencies [4562ea5]
- Updated dependencies [3619792]
- Updated dependencies [3561bd2]
- Updated dependencies [bf97b98]
- Updated dependencies [320374d]
- Updated dependencies [b0d308d]
- Updated dependencies [b458300]
- Updated dependencies [40f34b4]
- Updated dependencies [bd0376d]
- Updated dependencies [8063bcb]
- Updated dependencies [b74a859]
- Updated dependencies [d4493fd]
- Updated dependencies [240b80f]
- Updated dependencies [77cb489]
- Updated dependencies [bfaa158]
- Updated dependencies [777e5c6]
- Updated dependencies [0c386dd]
- Updated dependencies [39d69ad]
- Updated dependencies [9e37d9b]
- Updated dependencies [5ad86dd]
- Updated dependencies [16a725f]
- Updated dependencies [4dfdcc3]
- Updated dependencies [6a449fc]
- Updated dependencies [446d93d]
- Updated dependencies [ecd9cb2]
- Updated dependencies [f08bcd9]
- Updated dependencies [98d4108]
- Updated dependencies [0e3b3be]
- Updated dependencies [a29ae2d]
- Updated dependencies [220c18d]
- Updated dependencies [00d3f09]
- Updated dependencies [4388f71]
- Updated dependencies [0b1ac58]
- Updated dependencies [c93b4d5]
- Updated dependencies [c1fe272]
- Updated dependencies [3cab570]
- Updated dependencies [8ad218d]
- Updated dependencies [3e41187]
- Updated dependencies [5f78953]
- Updated dependencies [639114c]
- Updated dependencies [639114c]
- Updated dependencies [1490691]
- Updated dependencies [e8e4c4d]
- Updated dependencies [1f31d3a]
- Updated dependencies [d1842ab]
- Updated dependencies [78ca238]
- Updated dependencies [d8ec8d6]
- Updated dependencies [351eb31]
- Updated dependencies [866cd1d]
- Updated dependencies [20c04b2]
- Updated dependencies [01c9023]
- Updated dependencies [48c19bd]
- Updated dependencies [a6d8b8d]
- Updated dependencies [4b5bb95]
- Updated dependencies [b652514]
- Updated dependencies [adbda1b]
- Updated dependencies [adbda1b]
- Updated dependencies [8952395]
- Updated dependencies [e2b3826]
- Updated dependencies [0348bc9]
- Updated dependencies [e8c553b]
- Updated dependencies [2e32ed4]
- Updated dependencies [554e647]
- Updated dependencies [3ed3eec]
- Updated dependencies [7c3df8f]
- Updated dependencies [a4514e8]
- Updated dependencies [db3896c]
- Updated dependencies [b9f5ff1]
- Updated dependencies [e75f4c9]
- Updated dependencies [19f1639]
- Updated dependencies [4704aa4]
- Updated dependencies [47547d0]
- Updated dependencies [1bee5d0]
- Updated dependencies [858cd72]
- Updated dependencies [cfc9b6d]
- Updated dependencies [554f2b6]
- Updated dependencies [72f55c9]
- Updated dependencies [26e06d7]
- Updated dependencies [669d71b]
- Updated dependencies [ed27d7c]
- Updated dependencies [52c8cf7]
- Updated dependencies [2ceb43a]
- Updated dependencies [7cdd2b9]
- Updated dependencies [52c8cf7]
- Updated dependencies [3399704]
- Updated dependencies [71a4a53]
- Updated dependencies [7bf244b]
- Updated dependencies [f0bb9fa]
- Updated dependencies [81a2eb1]
- Updated dependencies [caa0cd3]
- Updated dependencies [caa0cd3]
- Updated dependencies [20cb8db]
- Updated dependencies [25c7d58]
- Updated dependencies [00d2fa6]
- Updated dependencies [77b2a18]
- Updated dependencies [c6198c2]
- Updated dependencies [721d1e0]
- Updated dependencies [c2f0f48]
- Updated dependencies [1237ae4]
- Updated dependencies [2f61238]
- Updated dependencies [51eb515]
- Updated dependencies [c354ce5]
- Updated dependencies [8fe8e5c]
- Updated dependencies [feac439]
- Updated dependencies [9ae871d]
- Updated dependencies [efbd566]
- Updated dependencies [2a5bf45]
- Updated dependencies [9587fc9]
- Updated dependencies [e62c44e]
- Updated dependencies [daf9d57]
- Updated dependencies [23b9958]
- Updated dependencies [c15d7ec]
- Updated dependencies [5d0876c]
- Updated dependencies [f7ace0a]
- Updated dependencies [b041b9c]
- Updated dependencies [ce2aaef]
- Updated dependencies [544ecba]
- Updated dependencies [2ce2612]
- Updated dependencies [bc640ec]
- Updated dependencies [1e215c4]
- Updated dependencies [da6e191]
- Updated dependencies [3e377c9]
- Updated dependencies [a3eb5d0]
- Updated dependencies [4ce14f1]
- Updated dependencies [aef97e5]
- Updated dependencies [2af1fa7]
- Updated dependencies [c14d3a0]
- Updated dependencies [a137d0c]
- Updated dependencies [caf477f]
- Updated dependencies [f6375da]
- Updated dependencies [967e5d8]
- Updated dependencies [c907a9c]
- Updated dependencies [a4611b3]
- Updated dependencies [20316ba]
- Updated dependencies [d3499b3]
- Updated dependencies [91f9276]
- Updated dependencies [309c75e]
- Updated dependencies [c9f9bae]
- Updated dependencies [18897a4]
- Updated dependencies [8b7ea39]
- Updated dependencies [a915064]
- Updated dependencies [dcbf0b2]
- Updated dependencies [52cac38]
- Updated dependencies [93fea2e]
- Updated dependencies [1422a92]
- Updated dependencies [d05fe17]
- Updated dependencies [a480f79]
- Updated dependencies [f08d1a8]
- Updated dependencies [64a252d]
- Updated dependencies [786bc91]
- Updated dependencies [75fca96]
- Updated dependencies [7ca6ddd]
- Updated dependencies [f1cd290]
- Updated dependencies [5a41ce7]
- Updated dependencies [8d50bc2]
- Updated dependencies [604476d]
- Updated dependencies [d1bebb0]
- Updated dependencies [95bf128]
- Updated dependencies [335abea]
- Updated dependencies [edea22a]
- Updated dependencies [0f5cadf]
- Updated dependencies [4f9f1ee]
- Updated dependencies [66e8b2a]
- Updated dependencies [aa083cd]
- Updated dependencies [12b5992]
- Updated dependencies [b93e245]
- Updated dependencies [c842594]
- Updated dependencies [290de37]
- Updated dependencies [e1c27e4]
- Updated dependencies [8c8da45]
- Updated dependencies [8cd8eb5]
- Updated dependencies [f52a9d7]
- Updated dependencies [cf1d29e]
- Updated dependencies [1bd79c8]
- Updated dependencies [af9e957]
- Updated dependencies [b1030c7]
- Updated dependencies [c974edf]
- Updated dependencies [ad852b6]
- Updated dependencies [6778809]
- Updated dependencies [3a3dd28]
- Updated dependencies [7fb22a1]
- Updated dependencies [ad66d79]
- Updated dependencies [0758bd8]
- Updated dependencies [ee4d19f]
- Updated dependencies [496d31d]
- Updated dependencies [7ed9808]
- Updated dependencies [0ea7054]
- Updated dependencies [ac0e39a]
- Updated dependencies [9a853f2]
- Updated dependencies [cb847fd]
- Updated dependencies [ee70287]
- Updated dependencies [3e98e13]
- Updated dependencies [a695f50]
- Updated dependencies [fc32921]
- Updated dependencies [4eaa835]
- Updated dependencies [8f9d87a]
- Updated dependencies [b1777ae]
- Updated dependencies [24845c4]
- Updated dependencies [6f864cf]
- Updated dependencies [24d1edd]
- Updated dependencies [645087c]
- Updated dependencies [33f4a19]
- Updated dependencies [6e9a3d4]
- Updated dependencies [4a292d2]
- Updated dependencies [5323168]
- Updated dependencies [841dd2b]
- Updated dependencies [3014fc0]
- Updated dependencies [dacb402]
- Updated dependencies [846cec0]
- Updated dependencies [91facae]
- Updated dependencies [b38014e]
- Updated dependencies [474797d]
- Updated dependencies [704e695]
- Updated dependencies [a407bd6]
- Updated dependencies [317dbce]
- Updated dependencies [309728c]
- Updated dependencies [c03d03b]
- Updated dependencies [aa08d7e]
- Updated dependencies [3a43a15]
- Updated dependencies [868e825]
- Updated dependencies [f76f436]
- Updated dependencies [ce45a03]
- Updated dependencies [421544b]
- Updated dependencies [fb01022]
- Updated dependencies [e9d9212]
- Updated dependencies [ecfb693]
- Updated dependencies [639ca9d]
- Updated dependencies [2152962]
- Updated dependencies [abc1b18]
- Updated dependencies [81a51db]
- Updated dependencies [67749c7]
- Updated dependencies [507b61b]
- Updated dependencies [512c84b]
- Updated dependencies [c300267]
- Updated dependencies [fb3a101]
- Updated dependencies [d4733f2]
- Updated dependencies [7c9145f]
- Updated dependencies [1570eac]
- Updated dependencies [f391ede]
- Updated dependencies [f5cfbbd]
- Updated dependencies [f5cfbbd]
- Updated dependencies [8b532cb]
- Updated dependencies [64c3cdd]
- Updated dependencies [4d65991]
- Updated dependencies [c42554e]
- Updated dependencies [3e71b26]
- Updated dependencies [b89583b]
- Updated dependencies [70c4523]
- Updated dependencies [555b4ec]
- Updated dependencies [64f1cf1]
- Updated dependencies [da5e4f6]
- Updated dependencies [1ccfc23]
- Updated dependencies [542718f]
- Updated dependencies [7f27bc5]
- Updated dependencies [0a174f3]
- Updated dependencies [676f677]
- Updated dependencies [f95b140]
- Updated dependencies [541ce4e]
- Updated dependencies [6479086]
- Updated dependencies [d79f525]
- Updated dependencies [d1865d2]
- Updated dependencies [88a629d]
- Updated dependencies [cdd2542]
- Updated dependencies [ab77513]
- Updated dependencies [55ba3ff]
- Updated dependencies [3ecc369]
- Updated dependencies [f1190b0]
- Updated dependencies [561abef]
- Updated dependencies [ef52001]
- Updated dependencies [6a4680b]
- Updated dependencies [c3a4273]
- Updated dependencies [abf710d]
- Updated dependencies [093af32]
- Updated dependencies [1bd1be7]
- Updated dependencies [d234fa9]
- Updated dependencies [adf5812]
- Updated dependencies [0eaed83]
- Updated dependencies [e36acd4]
- Updated dependencies [5058336]
- Updated dependencies [2f6b2bf]
- Updated dependencies [2028b31]
- Updated dependencies [63601ab]
- Updated dependencies [c372b29]
- Updated dependencies [152f0a7]
- Updated dependencies [8693b85]
- Updated dependencies [e82dad1]
- Updated dependencies [58b7b3d]
- Updated dependencies [84defab]
- Updated dependencies [681d3f1]
- Updated dependencies [969d4f2]
- Updated dependencies [f3bc481]
- Updated dependencies [b79aac2]
- Updated dependencies [93fc0e7]
- Updated dependencies [a4b723f]
- Updated dependencies [2b10ca0]
- Updated dependencies [7db4a81]
- Updated dependencies [19a0b0e]
- Updated dependencies [526fc11]
- Updated dependencies [f8e3e9a]
- Updated dependencies [b9d47ec]
- Updated dependencies [3b6bc69]
- Updated dependencies [6214db6]
- Updated dependencies [6732df4]
- Updated dependencies [fe9e0d0]
- Updated dependencies [63fb72c]
- Updated dependencies [804831c]
- Updated dependencies [279e48e]
- Updated dependencies [8700d6d]
- Updated dependencies [8db2a0f]
- Updated dependencies [689953a]
- Updated dependencies [30443fb]
- Updated dependencies [8d3dbb2]
- Updated dependencies [efc1c9c]
- Updated dependencies [da45e6b]
- Updated dependencies [7533465]
- Updated dependencies [835f0f3]
- Updated dependencies [6d5db7b]
- Updated dependencies [a9d97be]
- Updated dependencies [ed35b44]
- Updated dependencies [9ba7e9c]
- Updated dependencies [729e851]
- Updated dependencies [96919a4]
- Updated dependencies [345e24a]
- Updated dependencies [20b507a]
- Updated dependencies [2e471dc]
- Updated dependencies [6748587]
- Updated dependencies [be50942]
- Updated dependencies [775e079]
- Updated dependencies [7e8b3c0]
- Updated dependencies [53374dc]
- Updated dependencies [f6fb83f]
- Updated dependencies [2049b03]
- Updated dependencies [2bf34f7]
- Updated dependencies [15b33ae]
- Updated dependencies [7cbc724]
- Updated dependencies [4a94c38]
- Updated dependencies [7098eed]
- Updated dependencies [3df7c5c]
- Updated dependencies [fb91ac9]
- Updated dependencies [fb91ac9]
- Updated dependencies [641fb55]
- Updated dependencies [8524372]
- Updated dependencies [7cbefa5]
- Updated dependencies [72d6587]
- Updated dependencies [a272a4f]
- Updated dependencies [55f39ee]
- Updated dependencies [0ce32d5]
- Updated dependencies [0970a0e]
- Updated dependencies [e427e9c]
- Updated dependencies [bbc9dc3]
- Updated dependencies [02f1813]
- Updated dependencies [1ef89c0]
- Updated dependencies [ba0b61a]
- Updated dependencies [ba0b61a]
- Updated dependencies [ac716ff]
- Updated dependencies [e05553c]
- Updated dependencies [f0f3cd5]
- Updated dependencies [ab856ed]
- Updated dependencies [f0f2046]
- Updated dependencies [20f3e65]
- Updated dependencies [bbba098]
- Updated dependencies [87af769]
- Updated dependencies [3be720e]
- Updated dependencies [43c0d17]
- Updated dependencies [c3df43a]
- Updated dependencies [d16d0e9]
- Updated dependencies [bbe57fd]
- Updated dependencies [272a530]
- Updated dependencies [1779e8d]
- Updated dependencies [9aa2a57]
- Updated dependencies [f7fcc2c]
- Updated dependencies [f0f4d6c]
- Updated dependencies [4128188]
- Updated dependencies [b253c4e]
- Updated dependencies [78a9c67]
- Updated dependencies [2e97c8c]
- Updated dependencies [4a7ef0d]
- Updated dependencies [4598f6d]
- Updated dependencies [dea17b4]
- Updated dependencies [89bb77a]
- Updated dependencies [06611e4]
- Updated dependencies [44152c4]
- Updated dependencies [3939545]
- Updated dependencies [66abbde]
- Updated dependencies [dc3893d]
- Updated dependencies [1bbaa16]
- Updated dependencies [6ee259a]
- Updated dependencies [7649f43]
- Updated dependencies [e708426]
- Updated dependencies [3b6d53b]
- Updated dependencies [e22fa12]
- Updated dependencies [1560d46]
- Updated dependencies [276d174]
- Updated dependencies [2982ed9]
- Updated dependencies [741864f]
- Updated dependencies [a8198de]
- Updated dependencies [0c789a4]
- Updated dependencies [05a49f2]
- Updated dependencies [b234a84]
- Updated dependencies [a78cd37]
- Updated dependencies [5ea623e]
- Updated dependencies [4d7d322]
- Updated dependencies [5eabe86]
- Updated dependencies [ca5d671]
- Updated dependencies [32bf2d6]
- Updated dependencies [ff0c384]
- Updated dependencies [af4fb29]
- Updated dependencies [c698a81]
- Updated dependencies [ff5ef1c]
- Updated dependencies [befd40c]
- Updated dependencies [9a97800]
- Updated dependencies [6bca0e4]
- Updated dependencies [81c0bc4]
- Updated dependencies [3c76801]
- Updated dependencies [60500cb]
- Updated dependencies [2fcefb9]
- Updated dependencies [77f846a]
- Updated dependencies [bc5870c]
- Updated dependencies [b55a346]
- Updated dependencies [065bba7]
- Updated dependencies [f760064]
- Updated dependencies [dd19463]
- Updated dependencies [6791717]
- Updated dependencies [8ea3bee]
- Updated dependencies [100547e]
- Updated dependencies [3a58149]
- Updated dependencies [6d1c155]
- Updated dependencies [d7573b3]
- Updated dependencies [bf3edfe]
- Updated dependencies [2c8474c]
- Updated dependencies [6ce89da]
- Updated dependencies [0e05aac]
- Updated dependencies [ae61ad4]
- Updated dependencies [5aed9e4]
- Updated dependencies [83c77dc]
- Updated dependencies [3c9fca3]
- Updated dependencies [18a8e7d]
- Updated dependencies [e7957ab]
- Updated dependencies [f7e34ca]
- Updated dependencies [e719ebd]
- Updated dependencies [516583b]
- Updated dependencies [f9e4f91]
- Updated dependencies [6ef48b1]
- Updated dependencies [58be55e]
- Updated dependencies [fa429cf]
- Updated dependencies [ed8df3e]
- Updated dependencies [fe76ece]
- Updated dependencies [8b446f5]
- Updated dependencies [8e74b27]
- Updated dependencies [7102b20]
- Updated dependencies [8ebd57f]
- Updated dependencies [968dc1e]
- Updated dependencies [9a1fb41]
- Updated dependencies [617707a]
- Updated dependencies [c40f3b8]
- Updated dependencies [58770f3]
- Updated dependencies [aefe428]
- Updated dependencies [485f096]
- Updated dependencies [7357447]
- Updated dependencies [199d31b]
- Updated dependencies [b655a9d]
- Updated dependencies [a865c73]
- Updated dependencies [3e01cb5]
- Updated dependencies [7138bc1]
- Updated dependencies [cef27e2]
- Updated dependencies [4e8622b]
- Updated dependencies [dffd752]
- Updated dependencies [06973aa]
- Updated dependencies [50798f3]
- Updated dependencies [6a576c9]
- Updated dependencies [105f3c5]
- Updated dependencies [3ccd9e8]
- Updated dependencies [689b979]
- Updated dependencies [c70f865]
- Updated dependencies [e546222]
- Updated dependencies [fd13f52]
- Updated dependencies [d7bd274]
- Updated dependencies [98c3a74]
- Updated dependencies [fffa30d]
- Updated dependencies [e4e9557]
- Updated dependencies [7a28e1e]
- Updated dependencies [ebce5a3]
- Updated dependencies [fb336df]
- Updated dependencies [4dc80d0]
- Updated dependencies [9d9040d]
- Updated dependencies [20e317c]
- Updated dependencies [0fce2ef]
- Updated dependencies [42df928]
- Updated dependencies [0e2ddd4]
- Updated dependencies [b7479ab]
- Updated dependencies [9850c6e]
- Updated dependencies [de570cc]
- Updated dependencies [b2ea297]
- Updated dependencies [5b5a5c3]
- Updated dependencies [14582b8]
- Updated dependencies [51e144e]
- Updated dependencies [19cbf10]
- Updated dependencies [b6e83be]
- Updated dependencies [ab92940]
- Updated dependencies [a691c0b]
- Updated dependencies [0b1326d]
- Updated dependencies [1e66879]
- Updated dependencies [c5200f0]
- Updated dependencies [af3861f]
- Updated dependencies [2609812]
- Updated dependencies [515f171]
- Updated dependencies [1f4e029]
- Updated dependencies [4f14ad7]
- Updated dependencies [258d264]
- Updated dependencies [cac64b3]
- Updated dependencies [4bb940b]
- Updated dependencies [8033ad1]
- Updated dependencies [fa140b8]
- Updated dependencies [71cba28]
- Updated dependencies [190fbd0]
- Updated dependencies [c00bf28]
- Updated dependencies [93127bd]
- Updated dependencies [f2158ec]
- Updated dependencies [759606e]
- Updated dependencies [fd8dace]
- Updated dependencies [72ffc34]
- Updated dependencies [a51fa0c]
- Updated dependencies [51f3d8d]
- Updated dependencies [bf28341]
- Updated dependencies [78cbdb5]
- Updated dependencies [b7543a9]
- Updated dependencies [6c6cee7]
- Updated dependencies [42887e0]
- Updated dependencies [f1690d4]
- Updated dependencies [83fe6e7]
- Updated dependencies [d1ab06f]
- Updated dependencies [38a9568]
- Updated dependencies [f90b8fb]
- Updated dependencies [91783c4]
- Updated dependencies [982885d]
- Updated dependencies [dba7d84]
- Updated dependencies [ca39427]
- Updated dependencies [bd09957]
- Updated dependencies [5a07e67]
- Updated dependencies [2d36552]
- Updated dependencies [45d8288]
- Updated dependencies [b2437a7]
- Updated dependencies [f157423]
- Updated dependencies [7a90afd]
- Updated dependencies [eddc1dd]
- Updated dependencies [490f482]
- Updated dependencies [27308c5]
- Updated dependencies [8689166]
- Updated dependencies [c9327c9]
- Updated dependencies [920165d]
- Updated dependencies [9101be5]
- Updated dependencies [f53a8d0]
- Updated dependencies [30266cf]
- Updated dependencies [968dc1e]
- Updated dependencies [57f9b07]
- Updated dependencies [3c73d99]
- Updated dependencies [d91aed9]
- Updated dependencies [ed71d9e]
- Updated dependencies [7776fc2]
- Updated dependencies [e76634c]
- Updated dependencies [c86185e]
- Updated dependencies [fb96ecb]
- Updated dependencies [1170ed1]
- Updated dependencies [92814db]
- Updated dependencies [4d73b07]
  - @object-ui/react@17.7.0
  - @object-ui/core@17.7.0
  - @object-ui/types@17.7.0
  - @object-ui/i18n@17.7.0
  - @object-ui/components@17.7.0
  - @object-ui/fields@17.7.0
  - @object-ui/permissions@17.7.0

## 17.6.0

### Minor Changes

- 8c0d52e: A form's ruled `submitBehavior.url` redirect can now be performed by the HOST, so a destination stays inside a console mounted at a sub-path (objectui#4989 defect 4).
  
  `ObjectForm` and `WizardForm` accept a relative in-app path and used to travel to it with `window.location.assign`. A rooted path resolves against the ORIGIN there, so under a mounted host — `<BrowserRouter basename="/_console">`, which the framework CLI configures for every embedded deployment — an authored `/thanks` left the application. The destination was correct and the navigation was wrong, and a published renderer cannot fix that alone: only the host knows its mount.
  
  **New: `HostNavigationContext` (`@object-ui/react`).** A host offers its own navigate; a renderer uses it when it is there:
  
  ```tsx
  import { HostNavigationProvider } from '@object-ui/react';
  import { useNavigate } from 'react-router-dom';
  
  function Bridge({ children }) {
    const navigate = useNavigate();
    return (
      <HostNavigationProvider value={{ navigate: (to, o) => navigate(to, { replace: o?.replace ?? false }) }}>
        {children}
      </HostNavigationProvider>
    );
  }
  ```
  
  `@object-ui/app-shell`'s `ConsoleShell` now mounts that bridge above every console route, so the console's own routes, and its basename, are what a post-submit redirect resolves against — and the redirect becomes an SPA transition instead of a full page load.
  
  **Nothing changes for a host that wires nothing.** With no provider the behaviour is byte-for-byte what it was: one `window.location.assign` of the resolved path after the declared `delayMs`. A host with no router has no basename, so origin-rooted resolution is already right there — the seam changes what a MOUNTED host gets and nothing else. `useHostNavigation()` outside a provider answers `{ navigate: undefined }` and never throws.
  
  Two mechanisms were weighed and rejected by the ruling, recorded so they are not re-proposed. **Reading React Router's context when a router happens to be present** is implicit, and unavailable anyway: a React context is a module-instance object, so reading the host's means importing `react-router` into the renderer — which `@object-ui/plugin-form` declares in none of its dependency fields, whose published build externalises every bare specifier, and which two real consumers (`apps/site`, `packages/plugin-view`) do not install. **Requiring `react-router` as a peer** is the honest version of the same thing and costs the package its property of dropping into any React application.
  
  What the host takes on by supplying a navigate: the destination becomes a client-side transition, so an in-app path with no matching route renders the host's not-found instead of a full page load. That is the host's routing table to answer for, which is why the choice is the host's. The contract verdict is unchanged either way — a destination `@objectstack/spec` refuses is refused identically with or without a seam, so an injected navigate can never launder a value the authoring door rejects.
  
  `navigateOnSuccess` is a different declared key with its own open contract question (objectui#5034) and is deliberately untouched here.

### Patch Changes

- 9b20dea: Fix: a `drawer` form with no `sections` now renders the object's declared
  `fieldGroups` as sections, matching `ObjectForm` and `ModalForm`.
  
  `deriveFieldGroupSections` had exactly two call sites in the repo —
  `ObjectForm` and `ModalForm` — so the same object, with the same metadata,
  rendered one section per declared group in the modal create dialog and one
  ungrouped flat list in the drawer. The author who laid the groups out in the
  object designer saw them honoured on two surfaces out of three.
  
  `DrawerForm` now runs the same fallback the modal does: gated on "no explicit
  `sections`, no `customFields`", over the same auto-layout-filtered field list
  (system fields dropped, auto-generated fields dropped in create mode), with the
  flat path's inferred column count carried onto the grouped layout. A curated
  `sections` list from a form view still wins, and an object whose fields join no
  declared group keeps its flat layout untouched. A derived group declaring
  ADR-0085 `collapse` renders as a collapsible header, like an authored one.
- 469b604: Fix: a `drawer` form with no `sections` now honours the object's field-level
  conditional rules (`visibleWhen` / `readonlyWhen` / `requiredWhen`) and field
  `group`.
  
  `ModalForm` and `DrawerForm` each carried their own copy of the "object-schema
  field to runtime FormField" loop for the no-sections case, and the drawer's
  copy had fallen behind: it stopped at `multiple`, so the ADR-0036 predicates
  never reached the runtime field and `resolveFieldRuleState` had nothing to
  resolve. A hidden field rendered anyway, a frozen field stayed editable (with
  the server then dropping the write), and a conditionally-required field never
  blocked the submit.
  
  Both containers now build that list through one shared `buildFlatFields`, which
  resolves each field through the same `fromObjectSchema` the sectioned path uses
  — so the next field-mapping fix lands once and reaches every container.
- d7be3bd: `EmbeddableForm`'s thank-you redirect stops being mount-blind: an in-app destination now goes through the host's injected navigate.
  
  The redirect ended in one unconditional `window.location.href = url`. That is
  right for the external destination this key deliberately admits, and wrong for
  the in-app one it equally admits: a rooted path such as `/thanks` assigned to
  `location.href` resolves against the ORIGIN root, so under a host mounted at a
  sub-path — the framework CLI configures one for every embedded deployment, and
  the console runs at basename `/_console` — the submitter landed outside the
  application, usually on the host's own 404. Nothing refused either half of that
  authoring, so the failure was silent. This is objectui#4989 defect 4 on the key
  that card explicitly did not cover, and it is fixed here through the seam
  objectui#5111 landed (`HostNavigationContext`, `@object-ui/react`).
  
  The destinations are now split by who can travel to them:
  
  - an **app-relative** destination (`/thanks`, `thanks`, `?ok=1`, `#done`) is
    handed to the host's navigate when a host supplied one, so a mounted host
    places it inside its mount; with no provider the behaviour is byte-for-byte
    what it was — a host with no router has no basename, so origin-rooted
    resolution is already correct there;
  - an **external** destination admitted by `allowedRedirectHosts` keeps
    browser-level navigation **unconditionally**. This is the seam's own declared
    input contract, not a conservatism: `HostNavigationValue.navigate` documents
    `to` as an application-relative path, "never an absolute URL", because a host
    navigate is a client-side router transition. Since a relative reference cannot
    carry an authority, the seam is now structurally incapable of being handed a
    cross-origin URL.
  
  A same-origin **absolute** URL — the one shape those two arms do not name — also
  keeps browser-level navigation. Routing it through the seam would mean rewriting
  the author's full address into a path a mounted router then places at a
  different address; an author who spelled out the whole address asked for that
  address.
  
  Not changed, deliberately: `isRedirectUrlSafe` and `allowedRedirectHosts` —
  WHICH destinations are followed. That acceptance set (same-origin OR the
  author's allowlist) is this key's own contract, a refused destination reaches
  neither the seam nor the browser, and objectstack#7496's relative-only ruling
  belongs to `submitBehavior.url` and is not imported onto this key. The wait's
  ownership (objectui#5049) and the thank-you panel's copy (objectui#5073) are
  carried over unchanged: unmounting or pressing "Submit Another Response" still
  cancels a pending redirect, seam or no seam.
- a954b48: A public form's thank-you countdown ("Redirecting in {{seconds}} seconds…") now
  actually counts down, instead of rendering a number once and leaving it frozen
  for the whole wait.
  
  All ten locale packs document `publicForm.redirecting`'s `{{seconds}}` as "the
  remaining seconds", but `EmbeddableForm` computed it exactly once — at the render
  that first shows the thank-you panel — from `pendingRedirect.delayMs`, and never
  touched it again. On the 3 second default delay, a submitter saw a fully static
  "Redirecting in 3 seconds…" for the entire wait (objectui#5083).
  
  The number is now owned by a per-second `setInterval`, on the same ownership
  model PR #5070 established for the redirect wait itself: an effect keyed on the
  accepted destination (`pendingRedirect`), cancelled on unmount and on
  `handleReset`'s `Submit Another Response` — the exact regression surface
  objectui#5049 fixed for the navigation timer, restated here rather than
  reintroduced. The interval also stops itself once it reaches 0, rather than
  ticking indefinitely past a wait that has already ended.
  
  Nothing about WHICH destinations are followed or refused changes
  (`isRedirectUrlSafe` / `allowedRedirectHosts`, objectui#4989), and neither does
  the navigation wait's own ownership (objectui#5049 / PR #5070) — this is the
  display only.
- bda9b12: A public form's thank-you panel no longer promises a redirect its own guard just
  refused, and the `texts.redirectBlocked` string can finally reach a screen.
  
  `EmbeddableForm` decided whether to redirect from `isRedirectUrlSafe` /
  `allowedRedirectHosts`, but the panel's copy was keyed on something else: whether
  a `thankYouPage.redirectUrl` had been *authored* (objectui#5073). An author who
  declared a cross-origin destination without allowlisting its host therefore got a
  submitter who was told `Redirecting in 3 seconds…` and was then never redirected.
  The guard did its job; the screen contradicted it. That screen is the terminal
  state of a public form, so nothing came after to correct the impression.
  
  On the same path, the `texts.redirectBlocked` string the refusal set was
  unreachable in every locale. It was recorded with `setError(...)`, whose banner
  lives in the form branch — and `setSubmitted(true)` has already run one statement
  earlier, so the component is showing the thank-you branch, which renders no error
  at all. That was the only assignment of the key anywhere; pressing
  `Submit Another Response` cleared it rather than showing it.
  
  Both now follow the verdict:
  
  - The countdown renders on `pendingRedirect` — the destination that was actually
    accepted — and reads its seconds from the delay captured with it, so the
    displayed wait is the wait being served. A refused destination, and the
    honeypot's silent fake-success (which accepts no destination either), simply
    omit the line.
  - A refused destination renders `texts.redirectBlocked` in the thank-you panel
    when the author declared it — the case the key exists for, in the author's own
    words to the public. Undeclared means silence; the author keeps the existing
    `console.warn`, which is the channel for the person who can fix the
    declaration.
  
  Which destinations are refused is unchanged: `isRedirectUrlSafe` and
  `allowedRedirectHosts` are untouched, as is the timer ownership introduced for
  objectui#5049. Nothing was ever at risk in the data — the write succeeds before
  any of this — the harm was a false statement on the confirmation screen and a
  shipped, translated string no user could see.
- e354dd0: A public form's thank-you redirect no longer outlives the form that armed it, and
  "Submit Another Response" now cancels it.
  
  `EmbeddableForm` armed the `thankYouPage.redirectUrl` wait with a bare
  `setTimeout` inside the submit handler: the handle was not stored, nothing cleared
  it, and no part of the component owned it (objectui#5049). Two consequences, and
  the second needs no unmount at all:
  
  - For the whole of the delay a full-page navigation was pending that survived the
    form being taken off screen — an embed removed by the host page, a route change,
    a re-keyed subtree. With `redirectDelay` unset that window is the 3000 ms
    default, so this was the normal state of every submit on this surface rather
    than an edge authoring; the thank-you panel says as much out loud with
    `Redirecting in {{seconds}} seconds…`.
  - Under `allowMultiple`, `Submit Another Response` only flipped `submitted` back
    to false while the pending navigation kept ticking. The component invited the
    submitter into a fresh form and then, about three seconds later, threw the whole
    page away while they were typing the next response.
  
  The wait now lives in an effect keyed on the accepted destination, with a
  `clearTimeout` cleanup, so unmounting cancels it; and `handleReset` drops the
  destination, so pressing `Submit Another Response` cancels it too. The button
  offers the submitter a fresh form, and that offer cannot be honoured alongside
  discarding the page a moment later. This is the same move `ObjectForm` /
  `WizardForm` (objectui#5033) and `apps/console`'s `FormPage` already made for
  their own copies of this defect.
  
  Nothing else changed. Which destinations are followed and which are refused is
  still decided by the same `isRedirectUrlSafe` / `allowedRedirectHosts` guard, on
  the same line as before — only who owns the wait changed. The delay is captured
  together with the destination at the moment the write is accepted, so a host
  re-rendering with a different `redirectDelay` mid-wait cannot restart the pause
  under the submitter. The countdown copy is untouched. No data was ever at risk:
  the write has already succeeded before the wait begins, so the harm was a
  surprising navigation — and, on the `allowMultiple` path, the loss of what the
  submitter had just re-typed.
- f68018d: A form's declared redirect delay no longer outlives the form that armed it.
  
  `ObjectForm` and `WizardForm` consumed `submitBehavior: { kind: 'redirect' }` by
  arming the `delayMs` wait with a bare `setTimeout` inside the submit handler. The
  handle was not stored, nothing cleared it on unmount, and no part of the component
  owned it — so for the whole of the declared delay there was a pending full-page
  navigation that survived the form being taken off screen (objectui#5033). A
  submitter who dismissed the modal or drawer variant after the confirmation, who
  clicked an in-app link, or whose host re-keyed the subtree for its own reasons was
  pulled away from wherever they had gone by a timer belonging to a form that no
  longer existed. The longer the authored delay, the wider that window — and a
  non-trivial delay is the intended authoring, since `delayMs` exists so the
  confirmation is readable before the redirect.
  
  The wait now lives in an effect keyed on the accepted destination, with a
  `clearTimeout` cleanup, so unmounting cancels it. This is the same move
  `apps/console`'s `FormPage` already made for its own copy of this defect.
  
  `delayMs` semantics are unchanged: the pause is still a pause, an unset value is
  still "go now" (a zero timer, exactly as the in-handler version scheduled it), and
  which destinations are followed or refused is untouched — the contract verdict
  that decides WHETHER to navigate is the same one, only WHEN it happens is now
  owned by the component. The delay is captured together with the destination at the
  moment the write is accepted, so a host re-rendering with a different `delayMs`
  mid-wait cannot restart the pause under the submitter. Nothing was ever at risk of
  being lost: the write has already succeeded before the wait begins, so the harm
  was a surprising navigation, not a corrupted record.
- 375efb4: Publish the authoring surfaces of the four GA `object-*` blocks
  
  `object-form`, `object-grid`, `object-master-detail-form` and `object-metric`
  each honoured far more keys than they declared as registry `inputs`. An author —
  very often an AI author — who wrote one of the undeclared keys got an
  `unknown-prop` report from `sdui-parser` on a key that works, while the designer
  panel and the generated `sdui-intrinsics.d.ts` denied it existed.
  
  68 keys are now declared with descriptions written to teach correct authoring:
  `object-form` +20 (record binding, button labels, post-submit behaviour, mobile
  overrides), `object-grid` +21 (sorting, pagination, grouping, selection, row and
  bulk actions, navigation, export), `object-master-detail-form` +10, and
  `object-metric` +14 (formatting, comparison, drill-down). No renderer behaviour
  changes — this documents what already shipped, so the manifest, the generated
  `.d.ts`, the designer panel and the renderers finally agree.
  
  Ten of `object-grid`'s spec-declared keys are deliberately NOT published:
  its own `@deprecated` legacy spellings (`fields`, `staticData`, `selectable`,
  `pageSize`, `showSearch`, `showPagination`, `defaultSort`, `defaultFilters`,
  `resizableColumns`, `title`). The renderer keeps reading them so existing
  documents render, but recommending a deprecated alias as new authoring surface
  would harden it into a second dialect. Each canonical replacement — `columns`,
  `data`, `selection`, `pagination`, `searchableFields`, `sort`, `filter`,
  `resizable`, `label` — is declared, and each carries a description naming the
  legacy spelling it supersedes.
- 800f455: fix(fields): grid columns are keyed by the declared `name`, so spec-compliant grid metadata renders populated cells
  
  `GridField` declared its own column interface keyed by `field` and read
  `c.field` at every site (`key=`, `row[…]`, the blank row, cell writes, the
  column chooser, the running-total lookup), while the published
  `GridColumnDefinition` in `@object-ui/types` — and the grid documentation, and
  the `fields-grid` catalog examples — declare the key as `name`. Metadata
  authored against the published type therefore rendered a grid with the correct
  row count and every cell empty, plus a React "unique key" warning per column.
  
  The renderer now reads the declared `name`, and the master-detail derivation
  (`deriveColumns` / `hydrateColumns` / `pickAmountField`) produces and consumes
  the same key. There is deliberately **no** `col.field ?? col.name` alias: one
  spelling at the producer (AGENTS.md #0.1).
  
  **Breaking for `field`-keyed columns.** Grid / line-item / master-detail
  subform columns spelled `{ field: 'amount' }` must be re-spelled
  `{ name: 'amount' }`. This affects author-supplied `columns` on the `grid`
  field, `record:line_items`, `object-master-detail-form` details and a
  relationship field's `inlineColumns`. Auto-derived columns (no explicit
  `columns` block) need no change. List-view and `object-grid` columns are a
  different contract (`ListColumn`) and keep their own `field` key.
- 3b03704: `mobile.fullscreenLongText` now reaches fields the spec spells `richtext` (objectui#4831).
  
  `ObjectForm` is the one and only producer of the `mobile_fullscreen` flag: when a form
  sets `mobile: { fullscreenLongText: true }` it stamps that flag onto the metadata of
  every long-text field, and the widget renders an expand affordance plus a full-height
  editing dialog from it. The list of types it stamped was four hand-written literals —
  `textarea`, `field:textarea`, `field:markdown`, `field:html` — and `field:richtext` was
  not among them.
  
  `richtext` is the name `@objectstack/spec`'s `FieldType` gives this type; `markdown` and
  `html` are the other two, and all three are registry keys on ONE widget, `RichTextField`,
  which has read the flag since objectui#3301. So the consumer side was complete and two of
  the widget's three keys were stamped: a field authored exactly as the spec prescribes
  (`type: richtext`) rendered the rich-text editor with no expand button, on a form whose
  `mobile` documentation promises "textarea/rich-text get an expand button". `markdown` and
  `html` beside it worked. This is the same hole objectui#4250 found in this package's
  `WIDE_FIELD_TYPES`, which is why the twin set already lists `richtext` and this one did
  not.
  
  Adding the missing key is the whole change; no other type's behaviour moves, and a form
  that has not opted in still stamps nothing.
- 958d757: The plugin-form documentation-site page now teaches the `validation` shape the
  form renderer actually reads, so a copied example validates instead of only
  looking as though it does.
  
  `content/docs/plugins/plugin-form.mdx` carried the same two defects
  `packages/plugin-form/README.md` did before it was rewritten (objectui#5075 /
  objectui#5118): the README half was fixed and the documentation-site mirror was
  not touched.
  
  `### Form Field` redeclared a local `interface FormField` whose `validation` was
  `ValidationRule[]`. No `ValidationRule` type exists in this repository under any
  spelling, and `validation` is not an array — it is `FieldValidationRules`
  (`packages/types/src/form.ts`), an object keyed by rule name. The block also
  listed `defaultValue` and `className`, neither of which is a declared member of
  `FormField`, and marked `type` and `label` required when `name` is the only
  required key of the 23. The section no longer declares a local interface at all
  — a hand-written `interface` in a documentation snippet compiles nowhere, which
  is how it drifted this far — and references the declared keys instead, each one
  measured against the renderer's read points.
  
  `### Form with Validation` authored the array to match, and that spelling fails
  silently rather than loudly. The only reader of the key spreads it into the rule
  object handed to react-hook-form (`const rules: any = { ...validation }`,
  `packages/components/src/renderers/form/form.tsx:1652`); spreading an array
  produces numeric keys, react-hook-form recognises none of them, and every rule
  is dropped without an error. Measured against the real renderer: the old snippet
  submits a two-character username under `minLength: 3` with no message shown,
  while the rewritten one blocks it. The example is now annotated `FormSchema`, so
  the array spelling is a compile error (TS2559) rather than a runtime surprise,
  and a JSON variant is given alongside it for metadata authoring.
  
  Three facts a reader could previously only discover by experiment are now
  stated: `validation.required` supplies the required *message* while `required` /
  `requiredWhen` on the field decide whether it is required; there is no `email`
  rule name, an email check is a `pattern`; and a hand-authored `pattern` has to
  carry a RegExp, because react-hook-form applies a pattern only when its value is
  `instanceof RegExp` — it is the object-metadata path (`buildValidationRules`)
  that compiles a declared string into one.
  
  The two `DOC_TYPE_EXEMPTIONS` entries this page held in
  `scripts/check-doc-component-types.mjs` are deleted with it. They exempted
  `minLength` / `maxLength` as "ValidationRule discriminants under a field's
  `validation[]`" — a reason whose every clause was the fiction being removed —
  and without them the gate now fails if the array spelling returns.
- bfb64ee: `plugin-form` README: the "Integration with Data Sources" section now teaches the adapter's real path instead of two keys no form renderer reads.
  
  The section taught backend wiring as two keys on a form schema — `dataSource`
  (the adapter itself) and `resource: 'users'` — on an un-annotated
  `const schema = { … }`. Neither key is read anywhere on either form route:
  
  - **`dataSource`** is *discarded* by the basic form. The renderer reads its
    adapter off `SchemaRendererContext`
    (`packages/components/src/renderers/form/form.tsx:1004`) and passes it down per
    field (`:2061`); a same-named key arriving on the schema or props is dropped by
    the discard destructures at `form.tsx:304` and `:2168`, so it reaches neither a
    widget nor the DOM.
  - **`resource`** is declared on neither `FormSchema` nor `ObjectFormSchema`. The
    key exists in the protocol, but on `CRUDSchema` (`packages/types/src/crud.ts`,
    `type: 'crud'`); no form renderer reads it under any spelling.
  
  Both survived compilation because `FormSchema` and `ObjectFormSchema` extend
  `BaseSchema`, which declares `[key: string]: any` — so an invented key is never a
  type error, merely never read. A reader who copied the block got a form that did
  not connect to a backend, with nothing reported: what appeared to work was the
  hand-written `onSubmit` closure, which genuinely runs (the renderer awaits it at
  `form.tsx:1428`) using the adapter its *closure* captured, entirely independently
  of the two keys beside it.
  
  The section is rewritten around the real mechanism: the adapter is injected once
  by `SchemaRendererProvider` and travels on context, the metadata route uses
  `object-form` with its required `objectName` + `mode`, and the TypeScript route
  is a bare `form` whose `onSubmit` owns persistence. Both examples now carry real
  type annotations (`ObjectFormSchema` / `FormSchema`) in line with the rest of the
  file — an un-annotated object literal type-checks whatever is written in it. A
  closing note records the one thing a top-level `dataSource` *does* mean on a
  schema node: the spec's element binding (`{ object }`, objectstack#6953), which
  explicitly rejects a live adapter (`element-data-source.ts:131` refuses any value
  carrying a `find` method).
  
  Documentation only — no source, type or behavior change. This also removes a
  self-contradiction inside the same README, whose "Registering a component under
  your own key" section already stated the rule correctly ("never a `dataSource` —
  that travels on `SchemaRendererContext`").
- e09f9e8: Docs only: `packages/plugin-form/README.md`'s Schema API and Examples now spell
  the keys the form renderers actually read (objectui#5075). Three connected
  drifts, judged against the build product's `dist/index.d.ts` under `strict`:
  
  - **`validation` was written as an ARRAY** of `{ type, value, message }` entries
    in three places. The real key is `FormField.validation?: FieldValidationRules`
    — an OBJECT keyed by rule name (`required`, `minLength`, `maxLength`, `min`,
    `max`, `pattern`, `validate`). The array form is worse than a type error,
    because its runtime failure is SILENT: the only reader spreads the value into
    the rule object handed to react-hook-form (`const rules: any = { ...validation }`,
    `packages/components/src/renderers/form/form.tsx:1652`), and spreading an array
    into an object literal yields numeric keys (`{ '0': …, '1': … }`).
    react-hook-form's field validator reads exactly `required`, `maxLength`,
    `minLength`, `min`, `max`, `pattern`, `validate`, `valueAsNumber` off its
    descriptor, so every documented rule was dropped with nothing thrown — a form
    copied from this README looked validated while validating nothing. The rewrite
    also records two facts a reader could not have guessed: `validation.required`
    supplies the required MESSAGE only (presence is decided by the field's own
    `required` / `requiredWhen`), and a hand-authored `pattern.value` must be a
    RegExp, since react-hook-form only applies a pattern whose value
    `instanceof RegExp` and it is the object-metadata path (`buildValidationRules`)
    that compiles a declared string into one.
  
  - **`type: 'multi-step-form'` is registered nowhere**, and `steps` is not a key
    on any form schema — so the whole "Multi-Step Form" example rendered the
    unknown-component placeholder, with the fields inside `steps` never read. The
    example is replaced by the two real entry points: an `object-form` with
    `formType: 'wizard'`, whose steps are its `sections` (this is what
    `ObjectForm` routes to `WizardForm`), and the exported `WizardForm` itself
    with inline section fields and no data source — the shape closest to what the
    old snippet was reaching for. No new schema type was registered to make the
    old spelling true.
  
  - **The `FormField` reference block declared a local `interface FormField`**,
    which type-checks whatever it says because it is unrelated to the real type.
    Five of its rows were wrong (`type` and `label` are OPTIONAL; `validation` is
    the object above; `defaultValue` and `className` are not declared keys — the
    form-level `defaultValues` and `span` / `colSpan` / `fieldContainerClass` are),
    it named a `ValidationRule` type that exists nowhere in the repo, and it listed
    7 of the real 23 keys. The block is now a key table over the real declaration,
    with `FormSchema`'s own keys beside it, and both examples are annotated with
    their real types — the annotation is the point: `FormField` and `BaseSchema`
    both declare `[key: string]: any`, so an un-annotated `const schema = { … }`
    accepts any invented key and a nonexistent key is never a compile error.
  
  No renderer behaviour changes, and no capability, export or type was added to
  make an example true.
- 03e5f97: `packages/plugin-form/README.md`: three assertions about this package's export
  surface were false, and the export names are now taken from the built
  `dist/index.d.ts` (TS compiler API `checker.getExportsOfModule`) with every
  TypeScript block compiled against those same declarations under `strict`.
  
  - **`formComponents`** — fiction, and not a name that could be corrected: there
    is no aggregate component map on the surface at all, so the "Manual
    Registration" section described a mechanism that does not exist. Copying it got
    `undefined` and threw on `Object.entries(undefined)`. It is replaced by what
    actually happens: registration is a side effect of importing the entry, whose
    six `ComponentRegistry.register(...)` calls claim
    `plugin-form:object-form`, `view:form`, `plugin-form:embeddable-form`,
    `plugin-form:form-analytics`, `plugin-form:object-master-detail-form` and
    `record:line_items` — the two `skipFallback: true` calls being why bare `form`
    and bare `line_items` are *not* taken over. The section also lists the real
    export surface, and shows the thing the old snippet was reaching for: putting
    an exported component on a schema type of your own, with the caveat that the
    package's own registered renderers are internal wrappers that first resolve
    `dataSource` from `SchemaRendererContext`.
  - **`FormSchema` / `FormField`** — real types imported from the wrong package.
    Both are protocol types declared in `@object-ui/types` (`src/form.ts`); this
    package imports them and does not re-export them, so the documented import was
    a `TS2305` pair. Only the import path changed — no re-export was added to make
    the old path true, since widening a package's public surface is a contract
    change and not a documentation fix. The section now also points at the form
    types that *are* on this entry (`TabbedFormSchema`, `WizardFormSchema`,
    `ModalFormSchema`, …).
  - **`isRuntimeDefault` "(re-exported here)"** — the create-defaults section
    claimed the predicate is re-exported by this package. It is re-exported by
    `src/schemaDefaults.ts` for internal use only, never from the entry, and the
    package publishes just the `"."` export — so `import { isRuntimeDefault } from
    '@object-ui/plugin-form'` is another `TS2305`. The parenthetical now says where
    the re-export actually lives.
  
  No code, types or runtime behaviour change — the diff is one README plus this
  changeset. It declares a patch because `README.md` is in the package's published
  `files`, so the correction reaches npm with the next release.
- ae804ec: `ObjectForm` and `WizardForm` now consume a declared `submitBehavior: { kind: 'redirect' }` the way objectstack#7496 ruled it (objectui#4989): the destination is a **relative** path, `{{record.field_name}}` tokens are substituted from the record the submit just wrote and URL-escaped as the redirect is built, and a destination outside the contract is **refused on screen** instead of being dropped in silence.
  
  Both call sites previously read the value through `isSameOriginUrl` — resolve against `window.location.href`, compare origins — and navigated when that answered yes. That is not an open redirect (a cross-origin destination never reached the navigation) but it diverged from the ruled contract three ways, all fixed here:
  
  - **An out-of-contract destination was dropped in silence.** When the guard answered no the `if` simply did not fire: no toast, no error, no confirmation. The write had already succeeded, so the submitter was left facing a still-filled form with no feedback about what happened — and the obvious next move, submitting again, wrote a second record. A refusal now shows the spec's own author-facing prescription in an alert beside the confirmation that the record WAS written, toasts it, and replaces the filled form so there is nothing left to resubmit. Silence is the one outcome the ruling's consumer half rules out.
  - **A same-origin ABSOLUTE url was followed**, where the contract is relative-only — so this renderer accepted a spelling the authoring door refuses, which is how a rejected spelling stays alive in a corpus. The verdict is no longer restated here at all: `resolveSubmitRedirect` asks `@objectstack/spec`'s own `FormViewSchema` at the moment of use, so an absolute URL, a protocol-relative `//host`, a backslash, a whitespace or control-character smuggle, a malformed token or a document-relative path is refused with the spec's own wording — and a later widening of the ruling is followed by the version pin rather than by an edit here.
  - **`{{record.field_name}}` tokens were never substituted**, so an authored `/thanks?ref={{record.id}}` navigated with the literal braces in the query. Substitution now happens where the ruling assigns it — when the redirect is built — from the values as submitted with whatever the DataSource answered layered on top, and every interpolated value goes through `encodeURIComponent`, so a token is a value in the path and never a way to add path structure.
  
  `delayMs` semantics are unchanged. `navigateOnSuccess` is a different declared key with its own dialect and its own open contract question, and is deliberately untouched; `isSameOriginUrl` survives because that key still needs it.
  
  **Escalated rather than guessed at, and since ruled:** this change left a ruled in-app path handed to a browser-level navigation, which resolves it against the origin root, so under a host mounted at a sub-path the destination still left the app (objectui#4989 defect 4). Applying the mount means learning it, and every mechanism available to a published renderer package changes its contract. The maintainer ruled the mechanism on 2026-08-17 — an optional injected navigation seam — and it ships in the same release; see the `plugin-form-injected-navigation-4989` changeset for what a host now supplies and what a host that supplies nothing still gets.
- d971e51: A create form no longer deadlocks on a `requiredWhen` field that also declares a runtime `defaultValue`.
  
  `#4069` ruled that in **create** mode a field whose `defaultValue` is a runtime
  instruction the server resolves per insert (`NOW()` / `current_user`, or a CEL
  Expression envelope) is producer-owned: the control is deliberately left empty
  and the key is omitted from the payload, because `ObjectQL.applyFieldDefaults`
  resolves the declaration only for a field that arrives absent or null. That was
  implemented on the STATIC `required` flag.
  
  The conditional spelling was not covered. `requiredWhen` is resolved one layer
  downstream, in the form renderer, against the live record — so a predicate
  resolving TRUE on a create form put the requirement straight back: the control
  was still empty by design, the submit was refused, and the user had nothing
  sensible to type.
  
  Both spellings now behave identically on a producer-owned field. A
  `requiredWhen` predicate is a claim about the value at rest in a given state,
  and `NOW()` / `current_user` resolve at insert regardless of state, so the
  producer's guarantee covers the conditional claim by the same argument that
  covers the unconditional one. An author who really means "the user must supply
  this in this state" has a natural spelling for it: do not declare the default.
  
  The suppression lands in the single evaluator both layers read,
  `resolveFieldRuleState` — the same verdict that draws the required marker and
  the one the submit-time check consults — so a field can never lose its asterisk
  while still refusing the write. The classifier that answers "is this value the
  producer's to supply" moved down to `@object-ui/core`
  (`isRuntimeDefault` / `isServerOwnedValue`, re-exported from
  `@object-ui/plugin-form`) so the renderer, the wizard's cross-step gate and the
  create-form field builders all read one implementation rather than three.
  
  **Edit mode is unchanged.** Defaults do not re-apply to an existing record, so
  on a persisted row the token was already resolved at insert and blanking the
  column is a real removal: `requiredWhen` enforces there exactly as authored.
  Fields with no declared default, and fields whose default is a static literal
  (which IS seeded into the control), are also unaffected in both modes.
- 2165d88: Rename four component-props types off the names `@objectstack/spec` starts owning in
  17.0.0, keeping the old spellings as deprecated aliases. No behaviour changes and no
  importer breaks.
  
  `@objectstack/spec/ui` exports `ObjectCalendarProps`, `ObjectFormProps`, `ObjectGridProps`
  and `ObjectKanbanProps` from 17.0.0, where each is the AUTHORED props document of the
  matching element — a serialisable authoring surface (`z.input< typeof
  ObjectGridPropsSchema >`). The same-named interfaces here are the RENDERERS' props: a live
  `dataSource`, records pre-fetched by a parent, and the host callbacks. Two different things
  under one word, so the local ones are renamed rather than derived, following the split this
  repo already made for `PageHeaderProps` -> `PageHeaderComponentProps` and the
  `Record*ComponentProps` family in `@object-ui/types`:
  
  | package | new name | old name |
  |---|---|---|
  | `@object-ui/plugin-calendar` | `ObjectCalendarComponentProps` | `ObjectCalendarProps` |
  | `@object-ui/plugin-form` | `ObjectFormComponentProps` | `ObjectFormProps` |
  | `@object-ui/plugin-grid` | `ObjectGridComponentProps` | `ObjectGridProps` |
  | `@object-ui/plugin-kanban` | `ObjectKanbanComponentProps` | `ObjectKanbanProps` |
  
  Every old name is still exported from its package barrel as a `@deprecated` alias denoting
  the SAME type, pinned per package by `spec-symbol-4650.test.ts`, so existing imports keep
  compiling. New code should use the `ComponentProps` spelling.
  
  `@object-ui/app-shell` carries no API change: its `SECRET_MASK` — the ADR-0100 credential
  read mask, which 17.0.0 moves into `@objectstack/spec/data` — is renamed to
  `OBJECTUI_SECRET_MASK` at its declaration in `views/metadata-admin/widgets.tsx`. That
  constant is package-internal and is not re-exported from the barrel, so nothing published
  changes; the rename exists so the local copy cannot be read as the spec's own definition
  while this repo is still pinned below the release that exports it.
- Updated dependencies [88085e3]
- Updated dependencies [69251bf]
- Updated dependencies [57e668f]
- Updated dependencies [516663d]
- Updated dependencies [41ac1b7]
- Updated dependencies [1eaf0a1]
- Updated dependencies [a09bc33]
- Updated dependencies [460c4d0]
- Updated dependencies [0ae27f7]
- Updated dependencies [2533ec5]
- Updated dependencies [78c0f9a]
- Updated dependencies [bbe8b86]
- Updated dependencies [8477be5]
- Updated dependencies [279fb13]
- Updated dependencies [2e82ab2]
- Updated dependencies [ad07b65]
- Updated dependencies [41f498b]
- Updated dependencies [ef0d150]
- Updated dependencies [f34226e]
- Updated dependencies [564b605]
- Updated dependencies [e1d4251]
- Updated dependencies [40d3a33]
- Updated dependencies [8b9dc62]
- Updated dependencies [1184192]
- Updated dependencies [a2a9747]
- Updated dependencies [65e88e6]
- Updated dependencies [a1609a6]
- Updated dependencies [53f23bc]
- Updated dependencies [c4533dc]
- Updated dependencies [be60815]
- Updated dependencies [37f6844]
- Updated dependencies [93de4f6]
- Updated dependencies [2b50261]
- Updated dependencies [384f30d]
- Updated dependencies [ac600e5]
- Updated dependencies [97fba31]
- Updated dependencies [232f61a]
- Updated dependencies [d374caf]
- Updated dependencies [5673576]
- Updated dependencies [c1ef923]
- Updated dependencies [911ceaa]
- Updated dependencies [98eab36]
- Updated dependencies [af5e292]
- Updated dependencies [3fbbea1]
- Updated dependencies [0bffb18]
- Updated dependencies [800f455]
- Updated dependencies [5458414]
- Updated dependencies [3241559]
- Updated dependencies [7f96b10]
- Updated dependencies [167ec42]
- Updated dependencies [616a2a5]
- Updated dependencies [6c68b13]
- Updated dependencies [0046d8f]
- Updated dependencies [f1d4748]
- Updated dependencies [bea374e]
- Updated dependencies [b1119ec]
- Updated dependencies [5607092]
- Updated dependencies [9f23d2b]
- Updated dependencies [578e025]
- Updated dependencies [af025ee]
- Updated dependencies [d109a4d]
- Updated dependencies [598c89a]
- Updated dependencies [4a0bd17]
- Updated dependencies [b8b9af4]
- Updated dependencies [d8b9259]
- Updated dependencies [31676be]
- Updated dependencies [8c0d52e]
- Updated dependencies [aff10e2]
- Updated dependencies [70a774b]
- Updated dependencies [9ce096f]
- Updated dependencies [e05db88]
- Updated dependencies [7458a41]
- Updated dependencies [ad13d63]
- Updated dependencies [5ffcc14]
- Updated dependencies [d971e51]
- Updated dependencies [97abb24]
- Updated dependencies [deb157a]
- Updated dependencies [9c60144]
- Updated dependencies [e7747f1]
- Updated dependencies [d2ce342]
- Updated dependencies [9695da7]
- Updated dependencies [ac2f332]
- Updated dependencies [a777058]
- Updated dependencies [75444e3]
- Updated dependencies [58b8346]
- Updated dependencies [2d0bd16]
- Updated dependencies [a9e17b4]
- Updated dependencies [b8ce7dc]
- Updated dependencies [dad51e5]
- Updated dependencies [1c9c342]
- Updated dependencies [787c738]
- Updated dependencies [8396656]
- Updated dependencies [dbbd38a]
- Updated dependencies [61556dc]
- Updated dependencies [8871c14]
- Updated dependencies [93fe362]
- Updated dependencies [dfc6975]
- Updated dependencies [3cf4de0]
- Updated dependencies [c9dc811]
- Updated dependencies [144ef9b]
- Updated dependencies [138ab04]
- Updated dependencies [a0b9e91]
- Updated dependencies [99bd015]
- Updated dependencies [21e4585]
  - @object-ui/types@17.6.0
  - @object-ui/fields@17.6.0
  - @object-ui/i18n@17.6.0
  - @object-ui/react@17.6.0
  - @object-ui/components@17.6.0
  - @object-ui/core@17.6.0
  - @object-ui/permissions@17.6.0

## 17.5.0

### Patch Changes

- ae10a01: Console chrome reaches the bundle — the list switcher, the aggregate footer, the dialog a11y fallbacks and the whole Settings namespace screen stop being English on non-English consoles

  Six strings on the two screens a user looks at most were hardcoded English literals rather than bundle lookups, so they stayed English on every non-English console with nothing an app could author to change them. They are not object, field, view or action labels — no key in `TranslationData` reaches them — while the console's own bundle already ships zh-CN, ja-JP, es-ES, de, fr, pt, ru, ko and ar and translates hundreds of neighbouring strings. Omissions from an otherwise complete bundle, not a missing capability.

  **Two of the six needed no new keys at all, which is the more interesting half.** The list-view mode switcher named its nine visualizations from a private `VIEW_LABELS` table while `console.objectView.viewType*` — the same nine words — had been resolved through the bundle by the create-view picker for months; the switcher now reads those keys, so the picker's 「画廊」 and the switcher's 「画廊」 cannot drift apart in nine languages. The create/edit dialog's close button is the remainder of a fix that already landed: objectstack#5505 routed the `sr-only` close label through `common.close` for the two Shadcn-synced primitives, but `MobileDialogContent` is a hand-written wrapper outside that regeneration zone with its own close button, and it is exactly what `ModalForm` renders — so the dialog the report measured was the one place still announcing "Close" in English.

  The aggregate footer is the one the original report singled out: the **number** was already locale-formatted and the **prefix** was a hardcoded `Avg: ` / `Sum: `. All eleven aggregation kinds now take their prefix from `grid.summary.*`, and the label/value join is its own key rather than a `': '` baked into the renderer — the separator is translatable content, so zh sets a fullwidth colon and fr the French space-before-colon. The numbers are untouched. The form dialog's `sr-only` description fallback joins the packs too; it is clipped, not visible, so the only way an app could displace it was to author a `description` and thereby put a visible subtitle on every dialog.

  **The Settings namespace screen converts as one unit.** `SettingsView` routed zero framing copy through i18n — save/failure toasts, the env-lock and crypto refusals, the load-error card, the empty-route state, the navigation buttons, the unsaved-changes save bar — while its immediate sibling `SettingsHub`, in the same directory, resolved everything through `t('console.settingsHub.*')`. A zh-CN admin read correctly translated field labels sitting inside an English save bar, because `useSettingsLabel` translates a namespace's authored content but reaches none of the chrome around it. All of it now resolves through a `console.settingsView.*` namespace placed beside the hub's, including the crypto-refusal strings that objectui#4579 deliberately left in English rather than leave one translated string among a dozen literals.

  The save-bar counter was an English plural rule executing in every locale (`change` plus an `s` when the count exceeds one). It is now a real i18next plural family — base key plus `_one` and `_other` in all ten packs — not the `(s)` spelling translated nine ways. The base key is the load-bearing part: i18next asks `Intl.PluralRules` for the one suffix a language needs and, finding no such slot, falls back to English, so without it Russian would read English at counts 2-20 and Arabic at 2-99. Russian and Arabic take the "noun: {count}" form their packs already use for this exact reason, and the counter is verified rendering in-language at 1, 2 and 5.

  The Beta badge reuses the hub's existing key rather than minting a twin, and the refusal messages interpolate their subject through the bundle instead of concatenating a translated word onto an English prefix.

- c32a8a1: `richtext` fields are placed like the long-form fields they are — four layout sets stopped spelling the type three ways the spec rejects

  `@objectstack/spec` spells the WYSIWYG type `richtext`, one word, and **rejects** `rich_text` and `rich-text`: both exist only as typo keys in the spec's own `suggestFieldType` table, so `FieldSchema` refuses a field declared with either. Four sets that place fields by matching the RAW type string carried nothing else — `SKIP_TYPES` in the related list spelled it `rich_text`, both `WIDE_FIELD_TYPES` and `SECONDARY_FIELD_TYPES` spelled it `rich-text` — so each set was inert for the only spelling a producer can emit, and every one of them named the type it was failing to handle.

  For a real `richtext` field that meant: it was auto-derived into a related-list column, it never spanned the full row in a multi-column detail section or form (unlike `markdown` and `html` sitting right beside it in the same sets), and it stayed in the dense primary section of the record page instead of dropping into "More details". All four move together — half of them would have left the detail page and the form disagreeing about the same field, which is worse than the uniform gap.

  The dead spellings are dropped rather than kept alongside the live one: the alias table is the single place aliases belong, and a set that carries both invites the next drift. The pins are derived from the spec's own `FieldType` vocabulary instead of enumerated, so a member that stops being a real type name fails by name — replacing an assertion that was green only because the set contained the string it asked about.

  `markdown` joins `richtext` and `html` in the related list's `SKIP_TYPES`, on a measurement rather than on the assumption that it renders raw. It does not: markdown and richtext both render through `MarkdownCellRenderer`, formatted and sanitized. The reason none of the three works in a table is that the formatted output is block-level — a heading, paragraphs, a list — inside a single-line truncating cell, so a document shows as one clipped heading with the rest invisible. `textarea` stays derived for the same reason read the other way: it renders as plain truncated text, which is a useful column. Author-declared columns are untouched — this set only filters the zero-config auto-derive walk.

- Updated dependencies [0e67b53]
- Updated dependencies [ceccdcf]
- Updated dependencies [d6e5124]
- Updated dependencies [debad27]
- Updated dependencies [dc2aa3e]
- Updated dependencies [ee66e2e]
- Updated dependencies [e2e6360]
- Updated dependencies [ee26e65]
- Updated dependencies [5900ac5]
- Updated dependencies [932cbcd]
- Updated dependencies [734d186]
- Updated dependencies [f650253]
- Updated dependencies [3d9769a]
- Updated dependencies [8f85f8b]
- Updated dependencies [d0c3b26]
- Updated dependencies [3fc2971]
- Updated dependencies [aca27fa]
- Updated dependencies [dde7283]
- Updated dependencies [f7c6430]
- Updated dependencies [4dadf0d]
- Updated dependencies [ae10a01]
- Updated dependencies [0f21348]
- Updated dependencies [d2e2caf]
- Updated dependencies [92876f0]
- Updated dependencies [f279deb]
- Updated dependencies [4b70d28]
- Updated dependencies [eb7f586]
- Updated dependencies [e901131]
- Updated dependencies [ebb4e0e]
- Updated dependencies [3a9021e]
- Updated dependencies [d9d3463]
- Updated dependencies [2a40f69]
- Updated dependencies [bec3e14]
- Updated dependencies [613b167]
- Updated dependencies [b4d3c22]
- Updated dependencies [1f9b905]
- Updated dependencies [8f60d73]
- Updated dependencies [cb13400]
- Updated dependencies [828549a]
- Updated dependencies [e1ade8f]
- Updated dependencies [bc64bfe]
- Updated dependencies [abb0f81]
- Updated dependencies [38ab505]
- Updated dependencies [3e19fe7]
- Updated dependencies [bb58d1d]
- Updated dependencies [433ff9f]
- Updated dependencies [5cc847c]
- Updated dependencies [e7663f2]
- Updated dependencies [fa21254]
- Updated dependencies [33c32bf]
- Updated dependencies [66fb4fa]
- Updated dependencies [b953a97]
- Updated dependencies [d7f3e30]
- Updated dependencies [6d641c9]
- Updated dependencies [7e4f0e5]
- Updated dependencies [a84385b]
- Updated dependencies [45e1949]
- Updated dependencies [92250d6]
- Updated dependencies [c1d939f]
- Updated dependencies [58bebf6]
- Updated dependencies [36310dc]
- Updated dependencies [52d878a]
- Updated dependencies [405e808]
- Updated dependencies [49ae9f4]
- Updated dependencies [a3ae404]
- Updated dependencies [bfdf3d4]
- Updated dependencies [bb68488]
- Updated dependencies [c0f9a4b]
- Updated dependencies [b1e42d0]
- Updated dependencies [2459a3e]
- Updated dependencies [ac853ce]
- Updated dependencies [fa51109]
- Updated dependencies [d6aa172]
- Updated dependencies [fe52a04]
- Updated dependencies [d46f9b8]
- Updated dependencies [3f5f87c]
- Updated dependencies [2fea4d2]
- Updated dependencies [f5e1143]
- Updated dependencies [7f1cb33]
- Updated dependencies [f148a64]
- Updated dependencies [bb68488]
- Updated dependencies [2e3b0c0]
- Updated dependencies [9461dd3]
- Updated dependencies [78fa331]
- Updated dependencies [47f551b]
- Updated dependencies [31ab1ac]
- Updated dependencies [0082db8]
- Updated dependencies [ab04728]
- Updated dependencies [5bf09fd]
- Updated dependencies [06915b0]
- Updated dependencies [ff84b05]
  - @object-ui/i18n@17.5.0
  - @object-ui/react@17.5.0
  - @object-ui/components@17.5.0
  - @object-ui/core@17.5.0
  - @object-ui/fields@17.5.0
  - @object-ui/types@17.5.0
  - @object-ui/permissions@17.5.0

## 17.4.0

### Minor Changes

- ecae400: Retire the `capability-multiselect` field widget name, which existed only on the docs-site registration path and which nothing ever stamped (objectui#3308, ADR-0049 enforce-or-remove)

  `field:capability-multiselect` was registered by `registerFields()` and only there. That function's sole caller is the docs site, so the key never existed on the live path (`registerAllFields()`, run at module import, iterates `fieldWidgetMap` — which never listed it). A field authored with `widget: 'capability-multiselect'` therefore resolved to nothing in every real application, while the comment above the registration described it as usable from a record form: a code comment promising a capability that does not exist, which is the worst direction for a metadata renderer AI-authored apps read as authority.

  Nothing stamped the hint either. ADR-0056 P1 stamps `permission-facet-link` on all six `sys_permission_set` facets — `system_permissions` included — through the single `ObjectStackAdapter.getObjectSchema` choke point, and P2 put the capability editor in Studio. The widget name was a leftover from an intermediate iteration of that rollout.

  Removed, with a tombstone at each site:

  - `@object-ui/fields` — the `field:capability-multiselect` registration and the comment that advertised it. **Breaking in name only**: the key was unreachable outside the docs site, so no application could have resolved it. A field still carrying the hint now degrades to its declared `type` renderer, the defined behavior for an unregistered widget.
  - `@object-ui/plugin-detail` — `InlineFieldInput`'s `widget === 'capability-multiselect'` branch, the hint's last honoring surface. Leaving one consumer for a name no producer emits and no form resolves is the same declared-vs-enforced split, inverted. The sibling `permission-facet-link` branch is untouched and pinned.
  - `@object-ui/components` — the dead `capability-multiselect` entry in the form renderer's `DATA_SOURCE_FIELD_TYPES` set, which could never match a resolvable widget.
  - `@object-ui/plugin-form` — a comment naming `capability-multiselect` as the widget stamped onto `sys_permission_set.system_permissions`; it names `permission-facet-link` now, which is what is actually stamped.

  `CapabilityMultiSelectField` itself is **unchanged and still exported**: Studio's `PermissionMatrixEditor` imports and renders it directly, which is ADR-0056 P2's design. Only the widget name is retired — the component is not a registry field widget and its doc comment now says so.

  `registerFields()` is also **kept**, with its `@deprecated Use registerAllFields() instead` note corrected. The two are not interchangeable: it registers `createFieldRenderer(widget)`, which synthesizes the label, description and the local `value`/`onChange` state that lets a bare field node (`{ type: 'currency', label: 'Amount' }`) render standalone in the docs demos. Retiring it needs a decision about where that demo chrome goes; the note now records that instead of implying a drop-in replacement.

- 1bd6faa: fix(fields,plugin-form): stop the inline child grid from collapsing `datetime`/`time` columns onto the `date` control

  `deriveMasterDetail`'s `fieldTypeToColumnType` mapped `date`, `datetime` and `time` onto the single `date` grid column type, and `GridField` renders that as `<input type="date">`. The consequence was not cosmetic: that control emits a bare `YYYY-MM-DD` on change, so a user who merely re-picked the **day** of a `datetime` cell silently wrote the record's time component out of existence — a `14:30` became midnight with no warning and no undo.

  `GridColumn['type']` now carries `'datetime'` and `'time'` alongside `'date'`, and each renders its own control with its own read/write adapter:

  - `datetime` → `<input type="datetime-local">`, read through `toDateTimeInputValue` and written back through `fromDateTimeInputValue`, so the stored shape stays ISO-8601 and read and write share one basis (the contract `DateTimeField` already follows, objectui#3127).
  - `time` → `<input type="time">`, round-tripping the stored zone-less `HH:mm[:ss]` verbatim.
  - `date` → unchanged.

  The read-only surfaces are fixed with it. `displayText()` and the read-only table both fell through to `String(value)` and printed the raw stored ISO on screen (`2026-06-17T00:00:00.000Z`); each temporal type now formats as itself — a day for `date`, day + local time for `datetime`, the wall clock for `time`. That could not be fixed before the type collapse was undone, because with one column type the renderer had no way to know which of the two to show.

  Authors writing explicit grid `columns` can now declare `type: 'datetime'` / `type: 'time'`; previously those spellings were not part of the exported union.

### Patch Changes

- 8497579: A required field whose `defaultValue` is a runtime token is submittable from a create form

  `@objectstack/spec` lets a field's `defaultValue` be a runtime _instruction_
  rather than a value — the `DEFAULT_VALUE_TOKENS` family (`'NOW()'`,
  `'current_user'`) or a CEL Expression envelope. The server resolves those per
  insert, in `ObjectQL.applyFieldDefaults`, for any field that arrives absent or
  null, which is why a create form must leave them empty: seeding the literal text
  `NOW()` into a datetime input and submitting it suppresses the very resolution
  the declaration asked for.

  Correct for an optional field. Combined with `required: true` it deadlocked:

  ```ts
  remind_at: Field.datetime({ required: true, defaultValue: 'NOW()' }),
  ```

  the control opened empty, the client-side required rule refused the submit, and
  there was nothing sensible for the user to type — the declaration had already
  said what the value is, and omitting the field is exactly what makes the server
  supply it. Same shape as the `required` + static-default case, one layer down.

  In **create** mode a runtime `defaultValue` now suppresses the client-side
  `required` rule, and the field is omitted from the payload. The producer
  guarantees the value at insert, so the field is not "missing" — it is
  server-owned. `required: true` alongside a runtime default is coherent authoring
  (storage-level required, producer-guaranteed), not an authoring error.

  Both halves matter. Suppressing the rule alone would have been half an answer: a
  rendered control registers with the form whether or not anything seeded it, so
  an untouched runtime-default field still reached the payload as `undefined` — or
  as `''` once anything focused it. `undefined` is invisible to a
  `JSON.stringify` inspection while remaining a KEY a data source may translate
  into an explicit column write, and `''` is neither absent nor null, so it stores
  a blank and defeats the declaration outright.

  Three boundaries came with it, each pinned in both directions:

  - **Create only.** An edit form shows a persisted row, where the token was
    resolved at insert; blanking a required column there is a real removal and is
    still refused.
  - **Runtime defaults only.** A static literal default _is_ seeded into the
    control, so if the user clears it they have removed a value that was really
    there — `required` still fires.
  - **The rule, not the field.** A value the user does type is submitted normally
    and outranks the declared default. Only the "must not be empty" check is
    suppressed.

  Seeding and this rule read ONE predicate (`isRuntimeDefault`), so a form can
  never seed a field it also refuses to submit. The suppression also drops the
  required marker and `aria-required` for that field in create mode, since both
  are driven by the same boolean — the honest reading, as the user really is not
  required to provide the value. Surfacing what the server _will_ supply, as a
  non-authoritative preview, is a separate follow-up.

  Not extended to `requiredWhen` (the conditional-required CEL rule), which is
  resolved downstream in the form renderer against the live record.

- f0c9a90: Create forms now open with the object schema's declared `defaultValue`s

  A field declared `required: true, defaultValue: 'draft'` opened the console's
  create dialog with an empty select and a required marker: the user had to pick a
  value the system already knew, with every neighbouring option — some with side
  effects — one click away. `defaultValue` + `required` produced the worst create
  experience of any modelling choice, strictly worse than declaring no default.

  The server was never the problem. Omitting the field from a create request
  stores the declared default, because `ObjectQL.applyFieldDefaults` resolves it on
  insert. The gap was container-side: `ObjectForm` seeded its opening values from
  the object schema, and the five other object-form containers did not — their
  create branch set the form data to `initialData || initialValues || {}` and never
  looked at the schema. The console's create dialog is the global `<ModalForm>`,
  one of those five. Modal, Drawer, Tabbed, Split and Wizard now seed through one
  shared module (`schemaDefaults`), so a create form opens preselected and
  submittable.

  Three boundaries came with it, each pinned in both directions:

  - **Create only.** An edit form shows a persisted row as the server holds it.
    `ObjectForm`'s pass had been running in every mode, so a column the record
    leaves unset showed the default — arming a silent write of a value the user
    never chose on the next save of any other field. It is now gated on the same
    "no persisted record" test the data-fetch effect uses.
  - **Static defaults only.** A `defaultValue` may be an instruction the server
    resolves per insert — the `NOW()` / `current_user` runtime tokens
    (`DEFAULT_VALUE_TOKENS`) or a CEL Expression envelope. `ObjectForm` had been
    seeding those verbatim, which put the literal text `NOW()` into a datetime
    input and then submitted it as the field's value, suppressing the very
    resolution the declaration asked for (`applyFieldDefaults` only fills fields
    that arrive empty). Those are now left empty for the server.
  - **Callers still win.** `initialData` / `initialValues` outrank a schema
    default — a lookup prefill or a duplicate-record seed is the more specific
    instruction.

  Only the field-level `defaultValue` is honoured, not a select option's
  `default: true`, even though `@objectstack/spec`'s `SelectOptionSchema` declares
  that key: the insert path resolves `defaultValue` and nothing else, so seeding
  from option-level `default` would preselect values the server would never have
  applied — a UI-only second default contract.

- 5bfaabd: `PageComponentSchema.dataSource` now reaches every object-bound block, not just
  `list-view` — and `element:record_picker` stops discarding `view`
  (objectstack#6953).

  objectstack#5576 wired the spec's per-element data binding
  (`dataSource: { object, view?, filter?, sort?, limit? }`) to `list-view` and left
  the same declaration inert on every other page component. Two gaps remained, and
  both were silent:

  - **`element:record_picker` read four of the five keys and dropped `view`.** So
    `dataSource: { object: 'account', view: 'hot' }` — the spec's own example —
    built a picker over EVERY account instead of the rows the saved view selects.
    Nothing threw and nothing rendered an error; the option list was simply wider
    than what was authored, which also means a user could select a record the page
    said was out of scope.
  - **`object-grid` / `object-form` / `object-kanban` / `object-calendar` /
    `object-chart` / `object-metric` / `record:related_list` read none of it.**
    Each gates its fetch on its own `objectName`, and nothing mapped
    `dataSource.object` onto it, so a page written the way the spec documents
    rendered an empty grid / a field-less form / a board with no cards / an empty
    month / an empty chart / a static metric number — with no request and no
    diagnostic anywhere. Spec-valid metadata rendering nothing is the
    objectstack#4413 shape.

  Composition follows objectstack#5576's landed semantics unchanged on every block:
  a named saved view supplies the baseline, a key written on the component itself
  overrides it, an explicit binding key overrides both, `filter` AND-combines
  ("additional filter criteria" — a binding can narrow a view, never widen it), and
  a `view` name that does not resolve renders a configuration error instead of
  degrading to the object's full scope.

  - `@object-ui/react` — new `useElementDataSourceSchema(schema, mapping, dataSource?)`
    and `ElementDataSourceGate` apply a resolved binding to the schema keys a given
    block reads, plus `ElementDataSourceErrorPanel` / `ElementDataSourceLoadingPanel`
    for the two non-final states. One precedence table for all blocks rather than
    one copy per block — that copy is how "additional filter criteria" would have
    become two dialects.
  - A mapping names **only** keys its block genuinely reads. A composed value
    written onto a key the block ignores would be accepted and dropped, which is
    the defect being removed, one layer deeper — so a kanban's swimlane `columns`
    never receive a view's field list, and a block with no row cap leaves `limit`
    unmapped. The per-block coverage table, including two residual gaps that are
    named rather than papered over, is in `content/docs/guide/data-source.md`.

  No behaviour changes for a block that carries no `dataSource`: the binding-free
  path returns the schema by reference, so nothing remounts and nothing refetches.

- 022002a: `PageComponentSchema.dataSource` now reaches the remaining object-bound public
  blocks: `object-gantt` / `object-timeline` / `object-map` / `object-pivot` /
  `object-master-detail-form` / `embeddable-form` / `record:line_items`
  (objectstack#7121).

  objectstack#6953 wired the spec's per-element data binding
  (`dataSource: { object, view?, filter?, sort?, limit? }`) to the eight blocks it
  named and left the same declaration inert on these seven. Each gates its fetch on
  its own object key and nothing mapped `dataSource.object` onto it, so a page
  written the way the spec documents rendered an empty gantt / an empty timeline
  rail / a map with no markers / an empty cross-tab / a field-less form — with no
  request and no diagnostic anywhere. Spec-valid metadata rendering nothing is the
  objectstack#4413 shape.

  Composition follows objectstack#5576's landed semantics unchanged, through the
  shared `ElementDataSourceGate` (no change to it or to the resolution layer): a
  named saved view supplies the baseline, a key written on the component itself
  overrides it, an explicit binding key overrides both, `filter` AND-combines
  ("additional filter criteria" — a binding can narrow a view, never widen it), and
  a `view` name that does not resolve renders a configuration error on every one of
  these blocks instead of degrading to the object's full scope.

  Each block maps **only** the keys it genuinely reads, which for this batch means
  several keys stay deliberately unmapped rather than being parked somewhere
  plausible:

  - `object-gantt` and `object-map` take `object` / `filter` / `sort`; neither has a
    row cap or a field-list read site.
  - `object-pivot` takes `object` / `filter`; a cross-tab orders itself by its own
    row/column grouping and cannot be computed over a truncated page.
  - `object-timeline` takes `object` only — its fetch is
    `find(objectName, { options: { $top: 100 } })`, with no filter/sort read site
    at all, so a named view is error-checked and then contributes nothing.
  - `embeddable-form` and `object-master-detail-form` take `object` only (the
    parent object, in the master-detail case); a form that writes one record has no
    collection query for `filter` / `sort` / `limit` to narrow.
  - `record:line_items` takes `object` onto **`childObject`** — the collection it
    actually lists — and nothing else: its query is the parent FK plus a fixed
    `$top: 500`, and its `columns` are editable `GridColumn` objects rather than a
    field-name projection a view could supply.

  The per-block coverage table, including every residual gap named above, is in
  `content/docs/guide/data-source.md`.

  No behaviour change for a block that carries no `dataSource`: the binding-free
  path returns the schema by reference, so nothing remounts and nothing refetches.

- 6d762da: The five locale keys behind #3546's eight no-fallback `t()` call sites are now defined in all ten packs, so the built-in-view toasts, the activity-timeline source link, the wizard's required-field toast and the Gantt refresh button's accessible name are translated instead of falling back to English — or, on two surfaces, to the key itself (part of #3546).

  `scripts/check-i18n-call-site-keys.mjs` measured 258 keys that a `t()` call site asks for and no pack defines. These five were the subset with no working inline default: `console.objectView.cannotEditMetaView`, `console.objectView.cannotDeleteMetaView`, `detail.viewSource`, `gantt.toolbar.refresh` and `wizard.missingRequired`. Adding a `defaultValue` is deliberately not the fix — that mechanism is what kept all 258 invisible for months.

  **Two of the eight sites really did render the raw key**, and both go through a binding with nothing in front of i18next. `ObjectView.tsx` calls `useObjectTranslation()` directly, so five toasts read `console.objectView.cannotEditMetaView` / `cannotDeleteMetaView` on screen; the `|| 'Built-in views cannot be renamed.'` guards next to them were dead on every path, because i18next answers a miss with the key itself and a non-empty string never falls through `||`. Those four unreachable English strings are removed rather than repaired: one key served four call sites (rename / pin / set-as-default / configure), so the pack copy covers any change to a built-in view instead of naming one operation. `RecordActivityTimeline.tsx` fails the same way for a subtler reason — `useDetailTranslation` is `createSafeTranslation(..., 'detail.back')`, and because `detail.back` does resolve, the probe hands back i18next's `t` for every key and bypasses the defaults map wholesale, so `detail.viewSource` reached the user verbatim.

  **The other two sites were not rendering a raw key**, contrary to the issue's description, and are fixed here as the milder "English in all ten languages" class. `wizard.missingRequired` is its own hook's probe key, so the probe failed and `createSafeTranslation` correctly served its English default. `gantt.toolbar.refresh` goes through `useGanttTranslation`, which deliberately does not use `createSafeTranslation` and falls back per key — so the refresh button's `aria-label` was "Refresh", in English, never the key. Screen-reader users heard an English word rather than an identifier; a `zh` session now hears 刷新.

  Regression cover is provider-mounted on purpose: with no `I18nProvider` the defaults maps answer every one of these keys and the assertions pass while the console is broken, which is precisely the false-green the issue documents. For the two sites whose English output was already correct, `en` cannot discriminate before from after — the `zh` assertions are the ones that pin the fix.

- 11c1e71: Resolve a `select` field declared `multiple: true` to the `field:multiselect` widget, so the object form's visible label actually names the chip picker it renders (objectui#3986).

  `mapFieldTypeToFormType` keyed the widget id on the field's `type` string alone, so an object-schema `{ type: 'select', multiple: true }` picklist — a spec-legal, entirely ordinary shape — became `field:select`. `SelectField` then delegated to `MultiSelectField` on `config.multiple`, so the component that RENDERED was the chip picker while everything keyed on the widget id still answered for the single-value combobox. Above all the label-association declaration (`ComponentMeta.labelling`, objectui#3961), which the form renderer resolves per widget id: the host emitted `<label for>` at the chip row's wrapper `div`, where a `for` is inert — `HTMLLabelElement.control` returns `null`. Visually the field had a label; in the accessibility tree that label named nothing. Measured on the object-form path, `role=group` + accessible name went from 1 for a `multiselect`-typed field (fixed in objectui#3975) to 0 for this one.

  Declaring `select` itself `labelling: 'group'` was not available: a single-value select's trigger is a labelable `button[role=combobox]` whose `for` association works, and a bare `select` is a builtin the renderer resolves without consulting the registry at all. The fix is therefore at the producer — the widget id now carries the arity, so one place decides which widget renders and the declaration can no longer be addressed to a widget that is not rendering.

  - `mapFieldTypeToFormType(fieldType, config?)` takes an optional second argument — the rest of the field definition, of which only `multiple` is read. Existing single-argument calls are unchanged, and so is every type outside the new table: `select` is the only one whose `multiple` form is a different WIDGET. The spec's multi-capable set is larger (select / lookup / file / image, with `radio` on the select branch and `user` storing like `lookup`), but `LookupField`, `FileField` and `ImageField` each render both arities themselves, so their id — and their labelling declaration — is already right for either.
  - The four object-form producers pass the pair: `ObjectForm`, `DrawerForm`, `ModalForm`, and `sectionFields` (Tabbed / Wizard / Split / Drawer / Modal). In `sectionFields` the id is now computed once from the EFFECTIVE pair, after view-level overrides have merged, because `multiple` is itself a spec `FormField` key: a view restating only `multiple: true` over a single-value object field moves the widget too, and `multiple: false` moves it back.
  - `SelectField`'s `multiple` delegation is KEPT, not retired. Measured, it stays reachable from three entrances that never consult the alias map: the inline grid editor (`FieldEditWidget` finds `select` in its own table first), `ActionParamDialog` (`resolveFormWidgetType` returns `select` from `fieldWidgetMap` first), and hand-written SDUI addressing `field:select` by name with `multiple` on its metadata.

  Read-only rendering of these widgets is untouched (objectui#4005), as is the built-in `Select` branch (objectui#3976).

- 523be48: `object-timeline` and `record:line_items` now apply the filter / sort / row cap they are given, so a named `dataSource.view` narrows them instead of contributing nothing

  These were the two residual gaps in objectstack#7121's per-block coverage table
  (objectstack#7137). Both blocks are object-bound lists, both accepted the spec's
  per-element `dataSource` binding, and neither had a read site for `filter` or
  `sort` anywhere in its fetch:

  - `object-timeline`'s entire query was
    `find(objectName, { options: { $top: 100 } })`.
  - `record:line_items`' was the parent FK plus a fixed `$top: 500`.

  So `dataSource: { object, view: 'hot' }` resolved the view — a typo still reported
  a configuration error, it never degraded into an unfiltered query — and then
  dropped everything the view said. The rendered rows could be **wider than the view
  they named**, silently, which is exactly the class of mistake AI-authored metadata
  hides best: the page looks like it works. objectstack#7121 deliberately left the
  keys unmapped and recorded the gap rather than writing composed values onto schema
  keys nobody read; this closes it at the fetch instead.

  What each block now reads:

  - **`object-timeline`** — `$filter: schema.filter`,
    `$orderby: convertSortToQueryParams(schema.sort)`, and
    `$top: schema.limit ?? 100`, matching the form `object-gantt` / `object-map` /
    `object-calendar` already use. Its registry mapping gains
    `filter` / `sort` / `limit`; `columns` stays unmapped, because a timeline
    projects the fields its `timeline` config names.
  - **`record:line_items`** — the composed filter is **AND-combined** with the parent
    relationship condition through `mergeFilterNodes`, never substituted for it, the
    same way `record:related_list` composes its own since objectstack#7118: a
    line-items panel is always scoped to the record it sits on, so an _additional_
    criterion can only narrow this parent's children and can never surface another
    parent's rows. `sort` becomes the load order and `limit` the row cap (default
    500). `columns` stays unmapped — here they are `GridColumn[]` driving an editable
    grid, not a field-name projection, so a view's column list would be the wrong
    _shape_ rather than merely a wider answer.

  **Behaviour change worth knowing about:** the timeline's default window is now a
  real cap. `{ options: { $top: 100 } }` nested the limit under a key that is not a
  `QueryParams` field and that no adapter in this repo reads (`convertQueryParams`
  maps `params.$top`), so the intended window never reached the wire and a timeline
  over a large object fetched whatever the server chose to return. It is now sent as
  `$top`, and authorable via `limit` or a view's `pagination.pageSize`.

  `@object-ui/core` gains `convertSortToQueryParams`, the sort→`$orderby` lowering
  the three sibling blocks each inline privately. It is shared rather than copied
  twice more, and is slightly more faithful to the declared contract than those
  copies: a sort entry that omits `order` means ascending instead of being dropped
  (the string spelling `"amount"` already meant ascending in the same copies), and
  nothing orderable yields `undefined` rather than a truthy empty `{}`. Migrating
  the three existing copies onto it is objectstack#7148 and is not done here.

- Updated dependencies [794c497]
- Updated dependencies [993336f]
- Updated dependencies [f0a625a]
- Updated dependencies [b5980f4]
- Updated dependencies [8aad9fd]
- Updated dependencies [6719877]
- Updated dependencies [56ff091]
- Updated dependencies [0186cdc]
- Updated dependencies [7864f03]
- Updated dependencies [ea41a59]
- Updated dependencies [0cbdca8]
- Updated dependencies [d229dfa]
- Updated dependencies [ecae400]
- Updated dependencies [4bc6c23]
- Updated dependencies [d3e738a]
- Updated dependencies [c3b01a7]
- Updated dependencies [f5f8744]
- Updated dependencies [7ed3360]
- Updated dependencies [69becd2]
- Updated dependencies [5e52495]
- Updated dependencies [0fa5e4d]
- Updated dependencies [b750823]
- Updated dependencies [5bfaabd]
- Updated dependencies [e06810e]
- Updated dependencies [ab3ad4f]
- Updated dependencies [65bb513]
- Updated dependencies [c97a45e]
- Updated dependencies [b19162d]
- Updated dependencies [c2fd122]
- Updated dependencies [1bd6faa]
- Updated dependencies [ac2139c]
- Updated dependencies [b14ab3a]
- Updated dependencies [e24d767]
- Updated dependencies [8c60819]
- Updated dependencies [aca561a]
- Updated dependencies [e64a52e]
- Updated dependencies [844d17f]
- Updated dependencies [d8a0be4]
- Updated dependencies [48132f7]
- Updated dependencies [4dcd52a]
- Updated dependencies [42ae5c6]
- Updated dependencies [0ef9dfd]
- Updated dependencies [f4b97c8]
- Updated dependencies [1d723e3]
- Updated dependencies [0109f54]
- Updated dependencies [7e5bb5d]
- Updated dependencies [fbc23e0]
- Updated dependencies [6d762da]
- Updated dependencies [e6fdbdc]
- Updated dependencies [54233b1]
- Updated dependencies [c2ecbae]
- Updated dependencies [f9faa7d]
- Updated dependencies [97b63d7]
- Updated dependencies [6bb454a]
- Updated dependencies [11c1e71]
- Updated dependencies [523be48]
- Updated dependencies [7e2b7e9]
- Updated dependencies [33526fd]
- Updated dependencies [32413ec]
- Updated dependencies [c1e1e6b]
  - @object-ui/components@17.4.0
  - @object-ui/react@17.4.0
  - @object-ui/core@17.4.0
  - @object-ui/fields@17.4.0
  - @object-ui/i18n@17.4.0
  - @object-ui/types@17.4.0
  - @object-ui/permissions@17.4.0

## 17.3.0

### Minor Changes

- f44d872: `mobile.fullscreenLongText` finally reaches auto-generated long-text fields, and
  `mobile_fullscreen` gets one declared carrier (objectui#3245).

  FROM: `ObjectForm` stamped the flag onto the FormField itself
  (`{ ...f, mobile_fullscreen: true }`). TO: it stamps the flag onto the object the
  form renderer will actually forward to the widget as `field` — `f.field || f`,
  resolved exactly the way `renderFieldComponent` resolves it.

  **The flag's only legal carrier is the field metadata, and its only producer is
  `ObjectForm`.** That convention was already what the widget side assumed after
  objectui#3232/#3233 (`TextAreaField` reads `field.mobile_fullscreen` and nothing
  else, and `field` is the single metadata carrier); the producer was writing to a
  different object, so for auto-generated fields the two never met.

  What was broken, end to end: `ObjectForm` builds an auto-generated field as
  `type: 'field:textarea'` **and** stashes the object-field metadata on `.field`.
  The renderer forwards `field: field.field || field`, so the widget received the
  raw metadata — which never carried the flag — while the FormField-level copy was
  dropped by `stripRegisteredFieldProps`. Every entry point into `TextAreaField`
  therefore read `undefined` and the expand affordance never rendered. Only the
  hand-authored `customFields` path (no `.field` to shadow the FormField) ever
  worked, i.e. the feature was dead on the path virtually every form takes. Unit
  tests on both ends passed the whole time, because the break lived in the seam
  between them; this release adds the feature's first integration coverage — real
  `ObjectForm` → real form renderer → real `TextAreaField`, no mocks — which fails
  against the old producer and passes against the new one.

  `mobile_fullscreen` is now declared on `@object-ui/types`' `BaseFieldMetadata`,
  hence on every member of the `FieldMetadata` union that
  `FieldWidgetComponentProps.field` resolves to. It is deliberately **not** an
  `@objectstack/spec` property: nobody authors it on a field definition, it is a
  projection of the form-level `ObjectFormSchema.mobile.fullscreenLongText` setting
  onto the field metadata at render time. Declaring it removes the last untyped
  end of the chain — the producer's `as FormField` cast is gone — so the two sides
  can now disagree out loud instead of silently.

  The hand-authored `customFields` path keeps working unchanged, and keeps its own
  metadata: the flag is stamped on the FormField only when there is no `.field` to
  carry it. Synthesizing a `field` object in that case would light the affordance
  up while quietly replacing the field's `rows` / `placeholder` with defaults — the
  regression test pins that too.

- 30ae33a: `RichTextField` honours `mobile_fullscreen`, so `mobile.fullscreenLongText` is
  finally true of rich text too (objectui#3301).

  `ObjectFormSchema.mobile.fullscreenLongText` has always been documented as
  "textarea/rich-text get an expand button", and `ObjectForm` has always stamped
  `mobile_fullscreen` onto `field:markdown` / `field:html` fields to deliver it.
  Both of those types resolve to `RichTextField`, and that widget never read the
  flag: a producer with no consumer. Turning the setting on gave a phone user an
  expand affordance on their textareas and nothing at all on their markdown or
  HTML fields, with nothing anywhere reporting that half the feature was inert.

  FROM: `RichTextField` ignored the flag entirely (`grep fullscreen` over that
  file returned nothing). TO: it reads `field.mobile_fullscreen` — the same single
  metadata carrier `TextAreaField` reads, and nowhere else — and renders the same
  expand affordance and full-height editing dialog.

  **The affordance now has one implementation, not two.** One form-level setting
  should produce one behaviour, so the expand button, the dialog and the
  draft/commit semantics moved into a shared `FullscreenFieldEditor` that both
  widgets render; only the EDITOR is per-widget. A second hand-written copy of
  that state machine would be the same defect this release fixes, with an extra
  step — it drifts, and nothing reports the drift. The rich-text dialog hosts the
  widget's real editing surface (same format indicator, same editor), not a bare
  textarea, so whatever that editor grows into, both positions get it at once.

  Behaviour is identical across the two widgets and unchanged for
  `TextAreaField`: the dialog seeds its draft from the committed value at open
  time, keeps typing local (a react-hook-form field is not marked dirty by an
  edit the user may still cancel), commits once on "Done", and discards on
  "Cancel". Test ids follow the existing convention per widget —
  `richtext-fullscreen-toggle` / `-dialog` / `-input` / `-save` alongside the
  `textarea-*` ones, since a single form can contain both.

  There is deliberately no prop spelling of the flag and no `??` fallback chain in
  either widget. The field metadata is the one carrier (objectui#3233), so a
  misspelled or misplaced flag stays inert and visible rather than being quietly
  caught by a tolerant consumer.

  Also removes a dead type from the producer: `ObjectForm` stamped the flag on
  `'string-multiline'`, a string that `grep -rn` finds exactly once across both
  this repo and `objectstack` — that line itself. No producer emitted it, no
  registry key matched it, no widget read it. The remaining four stamped types
  (`textarea`, `field:textarea`, `field:markdown`, `field:html`) each have a real
  reader.

### Patch Changes

- a4cff5b: Conditional-rule predicates that fail to evaluate are no longer silent
  (objectstack#5149, appeal 2). `evalFieldPredicate` — the canonical funnel for
  `visibleWhen` / `readonlyWhen` / `requiredWhen`, view-level `visibleOn`, legacy
  `condition`, per-option `visibleWhen`, screen-field predicates and list
  conditional formatting — now logs **one `console.warn` per predicate text**
  when evaluation fails (parse error, unbound identifier, engine fault), carrying
  the predicate source, the engine's failure reason, and the field/rule locator
  the call site provides. Renderer call sites thread that locator
  (`visibleWhen of field 'amount'`), so a broken predicate identifies itself in
  the browser console instead of being indistinguishable from an absent one.

  Verdicts are unchanged: evaluation still fails open to the caller's safe
  default (flipping that default is objectstack#5149 appeal 1, tracked
  separately). Fault-probing callers (`evalRowPredicate`'s fail-closed path,
  `ExpressionEvaluator`'s `throwOnError`) opt out via the new
  `diagnostic.warn: false` and keep their own single diagnostic, so no broken
  predicate ever warns twice.

- Updated dependencies [18cd432]
- Updated dependencies [b7165ce]
- Updated dependencies [532cf8b]
- Updated dependencies [680080a]
- Updated dependencies [a7651e6]
- Updated dependencies [d915c47]
- Updated dependencies [b71fc92]
- Updated dependencies [65516ba]
- Updated dependencies [94c5b7c]
- Updated dependencies [ca0fa8f]
- Updated dependencies [34595eb]
- Updated dependencies [3889ffb]
- Updated dependencies [5781fb1]
- Updated dependencies [7e2406a]
- Updated dependencies [9e9e9a9]
- Updated dependencies [19b8c9b]
- Updated dependencies [56409c2]
- Updated dependencies [042e09d]
- Updated dependencies [7d08c3f]
- Updated dependencies [9cbcbf4]
- Updated dependencies [85c4c9c]
- Updated dependencies [fd54c3e]
- Updated dependencies [4eeb932]
- Updated dependencies [6fe485b]
- Updated dependencies [5c856ec]
- Updated dependencies [23018cc]
- Updated dependencies [53811d1]
- Updated dependencies [68b6a28]
- Updated dependencies [0554e88]
- Updated dependencies [d915c47]
- Updated dependencies [f44d872]
- Updated dependencies [28b2e65]
- Updated dependencies [509104a]
- Updated dependencies [825bbe3]
- Updated dependencies [6195841]
- Updated dependencies [5dd0127]
- Updated dependencies [06632e9]
- Updated dependencies [a415684]
- Updated dependencies [a4cff5b]
- Updated dependencies [175bd79]
- Updated dependencies [5af2852]
- Updated dependencies [34d9169]
- Updated dependencies [5881a2c]
- Updated dependencies [9bc3709]
- Updated dependencies [f833d3a]
- Updated dependencies [30ae33a]
- Updated dependencies [a6ec93d]
- Updated dependencies [2a9513d]
- Updated dependencies [49f7449]
- Updated dependencies [71be406]
- Updated dependencies [d22ae31]
- Updated dependencies [c7ed4c3]
- Updated dependencies [2409e1d]
- Updated dependencies [789fe3e]
- Updated dependencies [f789c3b]
- Updated dependencies [a321fa4]
- Updated dependencies [8d8094a]
  - @object-ui/core@17.3.0
  - @object-ui/fields@17.3.0
  - @object-ui/components@17.3.0
  - @object-ui/types@17.3.0
  - @object-ui/i18n@17.3.0
  - @object-ui/react@17.3.0
  - @object-ui/permissions@17.3.0

## 17.2.0

### Minor Changes

- 4a51e77: Stop declaring 14 symbols across ten packages under names `@objectstack/spec`
  owns (objectui#3161, objectstack#4115 batch 7 — the long tail, one or two
  entries per package). All ten packages leave the ledger, which drops from 17
  collisions across 11 packages to 3 across 1.

  **Renamed exports** — in every case the spec exports the same name for a
  _different_ thing, so the old name was a mis-description rather than a dialect:

  | package                    | was                                | now                                                  | what the spec's same-named export is                                                                                                       |
  | :------------------------- | :--------------------------------- | :--------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------- |
  | `@object-ui/fields`        | `FieldWidgetProps`                 | `FieldWidgetComponentProps`                          | the DECLARED field-widget plugin props contract (a zod object; `field.type` is the `FieldType` enum, `readonly`/`required` carry defaults) |
  | `@object-ui/layout`        | `PageHeaderProps`                  | `PageHeaderComponentProps`                           | the authored `page:header` node — a zod schema of `title`, `subtitle`, an icon NAME, `breadcrumb`, `actions: string[]`                     |
  | `@object-ui/layout`        | `Page`                             | `PageNodeRenderer`                                   | the authored page metadata DOCUMENT (`name`, `label`, `type`, `regions`)                                                                   |
  | `@object-ui/plugin-detail` | `ObjectFieldLike`                  | `ObjectDefFieldLike`                                 | the i18n duck type `translateObject` walks (`help`/`description`, plus `[key: string]: any`)                                               |
  | `@object-ui/plugin-grid`   | `ColumnSummaryConfig`              | `ColumnSummarySetting`                               | the OBJECT form of `ListColumn.summary` **only** — the local one was the whole union, shorthand included                                   |
  | `@object-ui/plugin-grid`   | `isMultiValueField`                | `hasMultiValueShape`                                 | the spec's classifier, which requires a def with a `type`; the local one is called with `undefined`                                        |
  | `@object-ui/collaboration` | `RealtimeConfig`                   | `RealtimeSubscriptionConfig`                         | the app's realtime DECLARATION (`enabled`, `transport`, `subscriptions[]`)                                                                 |
  | `@object-ui/plugin-charts` | `ChartConfig`                      | `ChartContainerConfig`                               | the authored chart document (`type`, `xAxis`, `series`, `showLegend`, …)                                                                   |
  | `@object-ui/plugin-form`   | `FormSection` / `FormSectionProps` | `FormSectionContainer` / `FormSectionContainerProps` | the authored form-section metadata (`name`, `pane`, `visibleWhen`, `fields`)                                                               |
  | `@object-ui/providers`     | `Theme`                            | `ThemePreference`                                    | a whole theme DOCUMENT (`name`, `label`, `colors`, `typography`)                                                                           |
  | `@object-ui/runner`        | `App` (default export)             | `RunnerApp`                                          | the authored application metadata type **and** the `App.create()` builder                                                                  |
  | `@object-ui/sdui-parser`   | `ValidationResult`                 | `ManifestValidationResult`                           | plugin-manifest validation (`{ valid, errors?, warnings? }`), exported from both `kernel` and `contracts`                                  |

  `ManifestValidationResult` follows the `<what was validated>Validation<Error|Result>`
  convention registered on objectstack#4115 (`@object-ui/core` took
  `SchemaNodeValidationResult` in batch 4). `PageHeaderComponentProps` deliberately
  reuses the name `@object-ui/app-shell` already chose for its own header props in
  batch 3, so one concept does not acquire two dialect names one package apart.

  **Now derived from the spec instead of hand-written:**

  - `@object-ui/fields` — `isFileIdToken` is re-exported from
    `@objectstack/spec/data`. The local copy was character-for-character identical
    to the spec's function while its comment said it "mirrors" it, so every
    behaviour test passed and only reference identity could tell the two apart.
    The regex is a wire decision: widening it server-side while a copy here kept
    the old bound would make every new id read as "not a reference", and the
    widget would submit the legacy inline blob to a backend expecting a reference.
  - `@object-ui/plugin-detail` — `FeedFilterMode` is re-exported from
    `@objectstack/spec/data`, in a file that already imported the sibling
    `FeedItemType` from the spec.
  - `@object-ui/plugin-grid` — the eleven-member aggregation union is now the
    spec's `ColumnSummary` enum, so the total `Record<ColumnSummaryType, string>`
    label map turns a member the spec adds into a compile error instead of a
    blank footer cell. `ColumnSummarySetting` is `NonNullable<ListColumn['summary']>`,
    i.e. whatever forms the spec itself accepts. `hasMultiValueShape` delegates to
    the spec's `isMultiValueField` rather than re-deriving it from
    `MULTI_OPTION_TYPES` / `MULTI_CAPABLE_TYPES`.
  - `@object-ui/providers` — `ThemePreference` is the spec's `ThemeMode` union
    plus the one legacy `'system'` spelling this provider still honours for stored
    preferences, read off the schema's own `_zod` carrier so the package takes no
    zod dependency.

  `@objectstack/spec` moves from `devDependencies` to `dependencies` in
  `@object-ui/fields` (it re-exports a runtime function) and `@object-ui/providers`
  (its public `.d.ts` now references the spec).

  Scored `minor`, not `major`, per this repo's fixed-group rule — objectui's major
  tracks `@objectstack`, so breaking changes of our own ship as minor with the
  semantics spelled out above (see AGENTS.md §版本号策略). A `major` here would carry
  all 39 packages of the fixed group to `18.0.0` and off objectstack's 17.x line.

### Patch Changes

- 335041c: Stop declaring 13 `@object-ui/core` symbols under names `@objectstack/spec` owns
  (objectui#3158, objectstack#4115 batch 4).

  **Breaking for importers of `@object-ui/core`** — seven exported names changed,
  because the spec exports the same name for a _different_ thing:

  | was                      | now                               | what the spec's same-named export actually is                                |
  | :----------------------- | :-------------------------------- | :--------------------------------------------------------------------------- |
  | `ChartSeries`            | `ChartSeriesBinding`              | the authored dataset-binding descriptor (a measure `name`, no `data`)        |
  | `ActionHandler`          | `ActionRunnerHandler`             | the SERVER-side objectql handler, `(ctx) => unknown`                         |
  | `PluginDefinition`       | `RegistryPluginDefinition`        | the platform PACKAGE manifest (`id`/`slug`/`staticPath`/install hooks)       |
  | `ValidationError`        | `SchemaNodeValidationError`       | plugin-manifest validation, keyed by `field`, no severity                    |
  | `ValidationResult`       | `SchemaNodeValidationResult`      | ditto, with both arrays optional                                             |
  | `defineView`             | `defineSystemView`                | the VIEW-DOCUMENT factory: parses a `ViewSchema`, returns a validated `View` |
  | `resolveCrudAffordances` | `resolveEffectiveCrudAffordances` | the object-level affordance matrix, with no notion of server API operations  |

  The other six keep their names and are now **imported from the spec** instead of
  re-declared: `StyleMap`, `ResponsiveStyles` (ADR-0065), `RowHeight`,
  `CONTEXT_TOKENS`, `CrudAffordances`, `RowCrudPredicates`.

  **The copies were live misdescriptions, not just duplicates.** Three said so in
  their own comments:

  - `CONTEXT_TOKENS` carried a note that the duplication was "temporary until the
    next coordinated release… because the installed `@objectstack/spec` predates
    that export". The installed spec (17.0.0-rc.0) exports it, and the copy was
    byte-identical — so it passed every value comparison and every behavioural
    test for the whole interval in which its stated reason was false.
  - `RowHeight` advertised itself as "the spec's `RowHeightSchema` vocabulary"
    while being a hand-written union. It happened to be correct; nothing would
    have caught the day it stopped being.
  - `managedBy.ts` described itself as a "UI-side mirror of the framework's
    `resolveCrudAffordances()`" and carried its own `DEFAULTS` table — a
    line-for-line copy of the spec's `CRUD_AFFORDANCE_DEFAULTS`, plus a copy of
    its override parser.

  `resolveEffectiveCrudAffordances` now **delegates** the bucket/`userActions` half
  to the spec's `resolveCrudAffordances()`, so the bucket table has exactly one
  definition on the platform. What stays objectui's is the part the spec has no
  notion of: intersecting that matrix with the server-resolved effective API
  operation set (#3391), so the UI never offers a button the server would 405 —
  and the name now says that instead of claiming to be the spec's function.

  Deriving `RowCrudPredicates` also **tightens** it: the local copy typed
  `visibleWhen`/`disabledWhen` as `unknown`, where the spec types them as
  `Expression | ExpressionInput`. That was imprecision, not a deliberate dialect.

- 5eaa861: `list-view` and `embeddable-form` get a data source on the registry path — their required `objectName` was binding to nothing (#3144).

  `SchemaRenderer` puts the data source on `SchemaRendererContext` and **never** injects it into
  component props. A component that reads `props.dataSource` therefore needs its registration to
  bridge the two. `object-form`, `object-kanban` and `object-calendar` each register a small
  renderer that does exactly that. These two did not:

  - `list-view` (and its `view:list` alias) registered the bare `ListView`, which reads
    `props.dataSource` — so its `getObjectSchema` effect returned immediately, nothing was ever
    fetched, and it rendered the `empty-state` "Nothing here".
  - `embeddable-form`'s renderer was `({ schema }) => <EmbeddableForm config={schema} />`, dropping
    the context entirely — so the read-only source it derives for its inner `ObjectForm` was never
    built, and its submit path (`if (dataSource) await dataSource.create(...)`) had nothing to call.

  Both declare `objectName` **required** in their registry `inputs`. A binding the protocol obliges
  an author to supply, that nothing on that path can consume, is objectstack#4413's shape one layer
  up — and the reason it went unnoticed is that the console never takes this path: it reaches
  ListView through `ObjectView`'s `renderListView` render-prop, which passes a data source itself.
  Broken on the registry/SDUI path, which is the path `sdui.manifest.json` describes and a
  `kind:'react'` page walks.

  Found by `apps/console/src/__tests__/public-block-binding-reach.test.tsx` (objectstack#4472), not
  by hand — that suite mounts every public block declaring an `objectName` under a recording
  `dataSource` and asserts the binding arrives. Its ledger carried these two as named debt; with the
  bridge in place the ledger's both-directions assertion **failed until the entries were deleted**,
  which is the mechanism working as designed. Only `record:related_list` remains, and legitimately
  (it needs a parent record id from `RecordContext` before it may fetch).

  An explicit `dataSource` prop still wins, so hosts passing their own are unaffected, and
  `ListViewRenderer` forwards refs so `ListViewHandle` still works through the registry.

- a8ad6c0: A required boolean must be savable in its UNCHECKED state — `false` and `0` are values.

  Reported against an AI-built task tracker whose 任务 object has a required
  `是否完成` boolean: the create form showed the switch OFF, answered "是否完成不能
  为空", and saved instantly once the switch was turned ON. The app could only ever
  create ALREADY-DONE tasks — the one state the control shows by default was the
  one value it refused to save (cloud#972).

  Two defects stacked, and either alone is enough to break it:

  **The `required` verdict read truthiness, not presence.** `@objectstack/spec`
  FieldSchema.required (ADR-0113) is "an insert must provide a NON-NULL value",
  and objectql's record validator implements exactly that. react-hook-form's
  built-in rule instead fails whenever `isBoolean(value) && !value` — its
  accept-the-terms checkbox heritage — silently redefining every required boolean
  as "must be TRUE", including a select whose chosen option value is `false`. It
  also disagreed the other way, letting a whitespace-only string through for the
  server to reject with a 400. The form renderer no longer hands RHF its own
  `required`: the check is now a `validate` entry keyed `required` (so the error
  still surfaces as `type: 'required'`, which the conditional-required cleanup
  keys on) backed by a new shared `isMissingForRequired` in `@object-ui/core`, a
  deliberate mirror of objectql `record-validator.isMissing` — `undefined`,
  `null`, blank-after-trim string, empty array. Deleting the inherited rule also
  stops a `required` that rode in on `validation` from outliving a `requiredWhen`
  that resolved to FALSE.

  **A boolean field held `undefined` while displaying "off".** A two-state control
  has no third state, but a field with no entry in `defaultValues` rendered an OFF
  switch backed by nothing: the create payload omitted the column (it lands null,
  which reads as unchecked but isn't) and the presence check above would still
  refuse it. The form renderer now folds `false` into `defaultValues` for every
  boolean-widget field the caller left unset — in `defaultValues` itself, not
  per-Controller, because that object is also the dirty-check baseline and what
  the defaults-reset window replays. Every surface gets it, including the
  modal/drawer create dialogs that start from a bare `{}`. An authored default
  (or a loaded record, `null` included) still wins.

  `WizardForm`'s cross-step gate had its own copy of the empty-value predicate; it
  now imports the shared one so it cannot drift from the per-field verdict. And
  the field-demo renderer read `schema.defaultValue || schema.value`, throwing
  away an authored default of `false` / `0` / `''` — same falsy-as-empty class,
  now `??`.

  Verified end to end on a local stack against the exact metadata shape
  `apply_blueprint` materializes (`{ type: 'boolean', required: true }`, no
  default): a 是否完成 = 否 task with 工时 = 0 now creates and persists as
  `{ hours: 0, is_done: false }`, turning the switch on still stores `true`, and a
  blank required text is still refused.

- Updated dependencies [4ae0ac4]
- Updated dependencies [696e3c1]
- Updated dependencies [bca45cc]
- Updated dependencies [a889e31]
- Updated dependencies [09d30a4]
- Updated dependencies [4bf612c]
- Updated dependencies [335041c]
- Updated dependencies [b414983]
- Updated dependencies [256f8cc]
- Updated dependencies [d9668a7]
- Updated dependencies [4b470b9]
- Updated dependencies [785b8a5]
- Updated dependencies [cb82705]
- Updated dependencies [f572849]
- Updated dependencies [4a51e77]
- Updated dependencies [f6e8d78]
- Updated dependencies [ea96284]
- Updated dependencies [d3584c6]
- Updated dependencies [a8ad6c0]
- Updated dependencies [444457c]
- Updated dependencies [850033c]
- Updated dependencies [022e4c3]
- Updated dependencies [009e25d]
- Updated dependencies [726b89c]
  - @object-ui/types@17.2.0
  - @object-ui/components@17.2.0
  - @object-ui/core@17.2.0
  - @object-ui/react@17.2.0
  - @object-ui/i18n@17.2.0
  - @object-ui/fields@17.2.0
  - @object-ui/permissions@17.2.0

## 17.1.0

### Minor Changes

- 38ca8be: refactor(fields): `requiredWhen` is the only required-predicate slot — drop the retired `conditionalRequired` alias

  `@objectstack/spec` 17 (objectstack#3855) **retired** `Field.conditionalRequired`,
  the long-deprecated alias of `requiredWhen`. ObjectUI carried a back-compat read
  for it in seven places; all of them are removed.

  The removal is safe because the spec did not merely _stop emitting_ the key — it
  made authoring it **fail loudly**. `retiredKey()` declares the key as
  `z.never()`, so:

  - `z.input` types it as `never` — writing it is a `tsc` error at the authoring site;
  - the parse **rejects** it (verified against `17.0.0-rc.0`), at both `FieldSchema`
    and `ObjectSchema`, with the prescription as the message:

    > `conditionalRequired` was removed in @objectstack/spec 17 (#3855) — use
    > `requiredWhen`. Rename the key; the value (a CEL predicate) is unchanged.
    > Run `os migrate meta --from 16` to rewrite it automatically.

  So spec-parsed metadata cannot carry the key — an object declaring it fails to
  load rather than loading with the rule silently dropped. Keeping a renderer-side
  `requiredWhen ?? conditionalRequired` would have re-created exactly the second
  de-facto contract the tombstone exists to prevent: the key would have kept
  working in the UI while being rejected everywhere else, hiding the producer's bug
  (AGENTS.md #0.1). "Backend-agnostic" (#1) does not argue for keeping it either —
  `conditionalRequired` is an ObjectStack-spec-ism, so the only producers that ever
  emit it are ObjectStack producers on ≤16, and the spec ships them a converter.

  Removed from:

  | package                  | site                                                                                                      |
  | :----------------------- | :-------------------------------------------------------------------------------------------------------- |
  | `@object-ui/types`       | the `conditionalRequired?:` member on `FormField`                                                         |
  | `@object-ui/core`        | the `??` fallback + rules-param member in `resolveFieldRuleState`                                         |
  | `@object-ui/components`  | three pass-throughs in the form renderer                                                                  |
  | `@object-ui/plugin-form` | `ObjectForm`, `ModalForm`, `sectionFields`, `deriveMasterDetail` (×2)                                     |
  | `@object-ui/app-shell`   | the field inspector's legacy read/auto-migrate, and the key's entry in `clientValidation`'s CEL lint list |

  **Studio authors lose nothing.** The object designer's draft validation parses
  against the spec's own `ObjectSchema`, so a draft carrying the key now surfaces
  the tombstone's rename prescription under the same `fields.<name>.conditionalRequired`
  path the CEL lint used to report — a better message than the inspector's silent
  auto-migration, and one the server agrees with. That behavior is pinned by a test.

  **Migrating:** rename the key to `requiredWhen` (the CEL value is unchanged), or
  run `os migrate meta --from 16`.

- 03bd53b: feat(form): `SplitForm` honours the spec's new `FormSection.pane`

  A split form's panel assignment was a hardcoded positional rule — first section
  left, everything else right. The rule was invisible in the metadata, so
  reordering sections silently moved them across the divider, and an author could
  not place two sections in the left pane at all.

  Sections now declare their panel: `pane: 'primary' | 'secondary'`
  (@objectstack/spec `FormSection.pane`, objectstack#4160). Placement follows the
  key, not the array position — reordering paned sections never changes the
  layout. Omitted keys keep the exact legacy rule (first section `primary`, rest
  `secondary`), so existing metadata renders unchanged.

  `ObjectForm`'s split dispatch copies the key through its per-key section mapping
  (the path that once silently dropped `visibleOn`), and `ObjectFormSection`
  declares it. The spec side rejects `pane` on non-split form types at parse, so
  the key can never be an accepted-but-ignored no-op.

### Patch Changes

- 7639a61: fix(form): the spec↔runtime form-field chokepoint stops dropping spec 17 vocabulary, and the validator stops contradicting the renderer — #3090

  `normalizeSectionField` — the one translation point between the spec's authored
  form-field shape (`field` = object-field reference) and the runtime shape
  (`name` = data path) — silently dropped four spec keys, worst of all the
  ADR-0089 **canonical** `visibleWhen` spelling while the deprecated `visibleOn`
  worked. Now:

  - view-level `visibleWhen` routes into the view-level slot (`visibleOn`) so it
    ANDs with the object-level rule instead of clobbering it, and the wizard's
    final-submit gate folds the same slot into its verdict (before, a required
    field the view itself hides could block submission from off-screen);
  - `dependsOn`, `keyField`, and `disclosure` carry through;
  - a behavioral parity gate walks the spec `FormFieldSchema` key set — a key the
    spec adds fails as unmapped, a key it retires fails as stale.

  `SelectOptionSchema` is now derived from `@objectstack/spec/data` by reference
  (it used to strip `color` — which `@object-ui/fields` renders — plus `default`
  and the per-option `visibleWhen` gate), with pinned divergences (`value`
  widened for UI forms, `visibleWhen` on the #2212 wire contract) and documented
  UI-only extensions (`disabled`, `icon`). `SelectOption` (TS) gains `color` and
  `default`.

  `FormFieldSchema` (the runtime vocabulary `objectui validate` enforces) now
  covers every key the `FormField` interface declares — `widget`, `dependsOn`,
  `hidden`, `readonly`, `visibleOn`/`visibleWhen`/`readonlyWhen`/`requiredWhen`,
  `span` — and `type` is optional, matching the interface. A typo'd predicate now
  fails loudly instead of being stripped; spec-shape fields (`{ field: … }`) are
  still rejected, pinning the two-layer boundary.

- 94e63ef: fix(form): the runtime `field` metadata slot is declared instead of smuggled, and importing the spec's FormField is a lint error — #3090

  `FormField.field` — the slot where object-bound form paths stash the resolved
  field-metadata **object** for widgets — rode through the index signature,
  undeclared, readable only via `as any`. Same key, different layer: in the spec
  form-view vocabulary `field` is a _string_ (the referenced object-field name),
  and the undeclared slot kept that pun latent. The slot is now declared
  (`field?: Record<string, any>`) with the invariant in its JSDoc: on a runtime
  FormField it is never a string — the authored string form ends at the
  `normalizeSectionField` chokepoint, and a tripwire test pins that across all
  three input shapes. Assigning a string is now a compile error; the `as any`
  casts at the read sites are gone.

  A `no-restricted-imports` tripwire bans importing `FormField`/
  `FormFieldSchema` from `@objectstack/spec/ui` inside this repo: the spec's
  FormField TYPE erases to `any` in its dist (objectstack#4171), so the
  misimport silently deletes type safety — tsc says nothing. The lint message
  names the two layers and the correct import. The drift-guard parity test is
  the one legitimate importer, exempted inline with its reason.

  Ledger: `FormField` and `FormFieldSchema` move from untriaged DEBT to ALLOW
  with the two-layer rationale written down (122 → 120).

- aeb0bd2: fix(form): a tabbed/split form honours the form view's own `columns`

  `FormView.columns` is a spec key, but only `ObjectForm`'s simple path and
  `ModalForm` read it. `TabbedForm` and `SplitForm` derived the grid width from the
  per-section `columns` alone, so a view declaring `columns: 3` rendered 3 columns
  in a modal and **single-column** as a tab or split — the same metadata laying out
  differently depending on which host picked it up.

  Both now resolve the grid the way the other hosts already did:

      explicit form `columns`  ??  widest section's `columns`  ??  1

  The two keys answer different questions and the precedence reflects that: the
  view's `columns` is how wide the grid is, a section's `columns` is how densely
  that section fills it (via per-field `colSpan`). `columns` is declared on
  `TabbedFormSchema` / `SplitFormSchema` accordingly — `ObjectForm` already spread
  it through, it was simply being dropped on arrival.

- c735bf7: fix(form): a spec-vocabulary field no longer crashes the standalone form, and every surface now says which vocabulary you meant — #3090

  Writing the regression test against the unfixed renderer proved the failure
  was worse than the assumed silent drop: a `{ field: 'x' }` entry (spec
  form-VIEW vocabulary) slipped past the `f?.name` guards into a
  react-hook-form Controller with `name === undefined` and crashed the whole
  standalone form on `name.split('.')`, with nothing naming the culprit entry.
  The renderer now partitions such entries out — the rest of the form renders —
  and surfaces them with an inline alert plus a console.error whose text is the
  fix instruction (rename to `name`, or use an object-bound form whose sections
  accept the spec shape).

  `objectui validate` grows the same boundary awareness: on failure, a
  `{ field: … }` entry in a standalone form gets a "likely cause" hint naming
  the real fix instead of the bare `invalid_union` — the previous message read
  as "bolt a `name` on", which converts spec metadata wrongly. On success,
  mixed-vocabulary entries (`name` + string `field`) get a warning: they
  validate, but the spec key is dead weight the renderer ignores.

  `normalizeSectionField` warns (once per site) when an authored section field
  mixes both identity keys — the spec branch derives the runtime name from
  `field`, so an authored `name` was silently overwritten.

- e339d60: fix(plugin-form): swapping `recordId` no longer leaves the previous record on screen

  `loading` in `ModalForm` / `DrawerForm` / `TabbedForm` / `SplitForm` was only ever
  set `true` once, by `useState(true)`, and thereafter only ever set `false`. A
  `recordId` change therefore re-entered the fetch effect **without** going back
  through the loading branch: the form stayed mounted showing — and accepting edits
  to — record A's values, with nothing indicating a different record had been asked
  for, until B's response landed and replaced them in place. Anything typed in that
  window read as A's on screen and would have been submitted against B.

  The same effect had no staleness guard either, so two overlapping reads landed in
  **completion** order rather than request order: ask for B then C, and a slow B
  arriving last left the form showing B while the caller had asked for C.

  Both are the same defect from the user's side — the form displays a record nobody
  asked for — so both are fixed:

  - a change of record re-enters the loading state before the read, so the previous
    record is off screen while the next one is in flight. Gated on the record
    actually changing: the effect also re-runs on `initialData`/`initialValues`
    identity churn (callers rebuild those objects every render), and flashing the
    loading state for that would thrash;
  - the effect's cleanup marks its read stale, so a response that is no longer the
    one being awaited is dropped instead of overwriting a newer record.

  `ObjectForm` already re-entered loading before its fetch, which is why this only
  ever reproduced on the four sectioned variants.

  **Also fixed, a consequence of the above:** hiding the form unmounts the inner
  renderer, and that renderer is the only thing that reports dirtiness via
  `onDirtyChange` — it gets no chance to report `false` on the way out. Without
  clearing the flag, the overlay's unsaved-input guards would stay armed for input
  belonging to a record no longer on screen: a plain refresh would prompt, and
  closing would offer to discard nothing.

- aa35561: fix(form): a split create/edit form no longer loses the panel you are not submitting from (#2153)

  `SplitForm` rendered one `SchemaRenderer` — one react-hook-form instance and one
  `<form>` element — **per section**, and its two groups of sections live in
  separate resizable panels. So each panel owned isolated form state: submitting
  from one panel's action bar sent only that section's fields and silently dropped
  everything the user had typed on the other side of the divider. Filling both
  panels and clicking Create persisted `{ subject }` alone.

  The same isolation killed cross-panel field rules: a `visibleWhen` in the right
  panel referencing a left-panel field never saw that field in its record, so the
  predicate faulted and failed **open** — the field the author meant to hide was
  always shown.

  Both panels are now ONE form. The panel group became a layout the form renderer
  owns, via a new `FormSchema.fieldPanes` (+ `fieldPanesOrientation`,
  `fieldPanesResizable`) that mirrors `fieldTabs` (#2959): the `<form>` wraps the
  whole `ResizablePanelGroup` and each pane holds only fields, which is what lets a
  single react-hook-form instance span the divider. Sections inside a pane render
  behind the inline `section-divider` header, each at its own declared column
  density within the form's shared grid.

  One more fix falls out of moving the panels into the renderer: `splitResizable:
false` now actually pins the divider. It previously only hid the grip — the
  separator stayed draggable, because nothing passed the panel library's
  `disabled`.

  Each pane is its own `@container`, so a multi-column section collapses to fewer
  columns as its panel is dragged narrower instead of overflowing.

- 3c1f321: fix(form): a tabbed/sectioned create-edit form no longer loses the tabs you are not looking at (#2959, #2153)

  The explicit-`sections` path rendered one `SchemaRenderer` — one react-hook-form
  instance and one `<form>` element — **per section**, all sharing the same
  `formId`. Two failures compounded:

  1. the footer submit button (`form={formId}`) can only be associated with the
     **first** of those forms, so section 2+ never reached the payload; and
  2. in the `tabbed` variant Radix unmounted the inactive panel, destroying that
     tab's form state outright.

  Reported flow (HotCRM, 3 tabs, required `description` on tab 3): fill tab 1 →
  submit → server 400 `description is required` → switch to tab 3, fill it →
  submit → the server now reports `subject; description; status; priority` **all**
  missing, because the second submit's body had lost every earlier value.

  `ModalForm` (stacked and `contentLayout: 'tabbed'`) and `TabbedForm` now render
  ONE form for all sections, matching `ObjectForm` / `DrawerForm`. Stacked sections
  use the existing inline `section-divider` header (which now also renders the
  section's `description`); tabbed sections go through a new
  `FormSchema.fieldTabs` (+ `defaultFieldTab`, `fieldTabsPosition`) that the form
  renderer distributes into **force-mounted** Radix panels — CSS-hidden rather
  than unmounted, since react-hook-form skips validation for unmounted fields,
  which is how a required field on a tab nobody opened used to sail past the
  client and come back as a server 400.

  Validation feedback now points at the tab: a rejected field activates its tab and
  every tab holding one is marked on its trigger, for client-side rules and server
  `fields[]` rejections alike.

- c0d0bc8: fix(form): a wizard with `allowSkip` no longer submits past the required fields you skipped

  `allowSkip` let the user jump to any step from the indicator, and
  `handleStepClick` did so without validating anything on the way. Since a wizard
  mounts ONE step at a time and react-hook-form only validates the fields currently
  **mounted**, a required field on a step nobody opened was never registered, never
  validated, and simply absent from the payload.

  Measured against the unfixed component — 3 steps, required `owner` on step 2,
  `allowSkip: true`, click step 3's indicator, fill it, hit Create:

      createCalls: 1
      payload:     { subject: 'S1', notes: 'S3' }   // `owner` missing entirely
      UI mentions "required": false                 // nothing said so

  So an invalid create went out and the client said nothing about why — #2959's
  validation half, wearing a wizard's clothes.

  The final submit now checks the WHOLE declared field set, and when something is
  outstanding it returns the user to the first step that has one, marks that step's
  indicator (`data-error="true"`, destructive circle + icon), names the fields in a
  toast, and sends nothing. Conditional rules are honoured: the check runs on the
  canonical `resolveFieldRuleState`, the same engine the form renderer and the
  server's rule-validator use, so a field hidden by `visibleWhen` or not yet
  required by `requiredWhen` is not demanded. The sequential path is unaffected —
  a forward jump is refused without `allowSkip`, so Next already validated each step.

  Also in `WizardForm`:

  - `FormView.columns` is now honoured (spec key, previously dropped): the grid
    width is the view's `columns`, else the step's own. Unlike the tabbed/split
    hosts there is no widest-section fallback — wizard steps never share a viewport,
    so each keeps its authored width.
  - the root gained `@container`. The step grid is sized with container queries, and
    without a container ancestor every `@md:`/`@2xl:` variant was inert — a step
    declaring 2 columns rendered single-column. Found by running it in a browser;
    the class was present all along, which is why asserting the class alone had
    missed it.

- Updated dependencies [62311b6]
- Updated dependencies [fc0272a]
- Updated dependencies [9e7349e]
- Updated dependencies [8864971]
- Updated dependencies [1cf0de7]
- Updated dependencies [752e18f]
- Updated dependencies [c785740]
- Updated dependencies [b41f401]
- Updated dependencies [19e9fa0]
- Updated dependencies [d61efd1]
- Updated dependencies [95b7214]
- Updated dependencies [7d9734d]
- Updated dependencies [6ae818e]
- Updated dependencies [9eb932b]
- Updated dependencies [746dd00]
- Updated dependencies [aebfa4f]
- Updated dependencies [38ca8be]
- Updated dependencies [3cb9646]
- Updated dependencies [68ef584]
- Updated dependencies [4952edf]
- Updated dependencies [7f0252e]
- Updated dependencies [c4d7b20]
- Updated dependencies [c769d3d]
- Updated dependencies [7639a61]
- Updated dependencies [94e63ef]
- Updated dependencies [c735bf7]
- Updated dependencies [02aef0c]
- Updated dependencies [6f29aa5]
- Updated dependencies [d21794c]
- Updated dependencies [c4db402]
- Updated dependencies [5319bf1]
- Updated dependencies [49e5671]
- Updated dependencies [2307b52]
- Updated dependencies [9a04d25]
- Updated dependencies [b5b97e2]
- Updated dependencies [f59f2c1]
- Updated dependencies [07de839]
- Updated dependencies [2a40b5e]
- Updated dependencies [df613fa]
- Updated dependencies [4874117]
- Updated dependencies [ad0183a]
- Updated dependencies [ce08d55]
- Updated dependencies [eb4b740]
- Updated dependencies [aecc934]
- Updated dependencies [5b084eb]
- Updated dependencies [aa1240a]
- Updated dependencies [2374a49]
- Updated dependencies [390c071]
- Updated dependencies [d10f526]
- Updated dependencies [2d5d594]
- Updated dependencies [ea7f477]
- Updated dependencies [379728f]
- Updated dependencies [7f23cd0]
- Updated dependencies [0ded602]
- Updated dependencies [24e0e0a]
- Updated dependencies [f8a95e5]
- Updated dependencies [3a6cf24]
- Updated dependencies [aa35561]
- Updated dependencies [03bd53b]
- Updated dependencies [3c1f321]
- Updated dependencies [a045a32]
- Updated dependencies [912496d]
- Updated dependencies [80edbd4]
- Updated dependencies [9867281]
  - @object-ui/core@17.1.0
  - @object-ui/components@17.1.0
  - @object-ui/react@17.1.0
  - @object-ui/types@17.1.0
  - @object-ui/i18n@17.1.0
  - @object-ui/permissions@17.1.0
  - @object-ui/fields@17.1.0

## 17.0.0

### Minor Changes

- f9bbddb: feat: gate detail/form edit & delete on the server's effective operation set (#3546)

  PR-4 (#3391) wired the **list/toolbar** surface (ObjectView Import, ListView /
  ObjectGrid Export) to the server-resolved effective API operation set
  (`/me/permissions` `apiOperations`, intersected via
  `resolveCrudAffordances(obj, effectiveApiOperations?)`). The **detail / form**
  surfaces still gated edit/delete on the bucket + `userActions` alone. This
  extends the same intersection to them, so the record page and its forms never
  offer an operation the server would 405.

  - **core** `isObjectInlineEditable(obj, effectiveApiOperations?)` gains the same
    optional second argument as `resolveCrudAffordances` — inline-edit is now
    additionally ANDed with the server allowing `update`.
  - **app-shell** `RecordDetailView` threads the object's effective operations into
    the synthesized Edit/Delete header actions and the record-body inline-edit
    gate (`canEdit`); `RelatedRecordActionsBridge` intersects each **child**
    object's Create/Edit/Delete handlers with that child's own effective set.
  - **plugin-detail** `record:details` ANDs its inline-edit affordance with the
    object's effective `update`.
  - **plugin-form** `ObjectForm`'s blanket managed-object field lock also engages
    when the server denies `update` (edit mode) / `create` (create mode).

  Backward-compatible: a missing effective set (unrestricted object, older
  backend, or no `PermissionProvider`) leaves the resolved affordance untouched —
  the bucket/`userActions` decision wins, exactly as today. Layers on top of the
  existing per-object `check('edit')` / `check('delete')` permission gates
  (intersection, never union).

### Patch Changes

- 6dee2cb: feat(form): consume spec-aligned FormView buttons/defaults in ObjectForm

  The authored `@objectstack/spec` FormViewSchema carries structured
  `buttons.{submit,cancel,reset}.{show,label}` and `defaults`, but the form
  renderer only read the flat renderer-invented `showSubmit`/`submitText`/
  `showCancel`/`cancelText`/`showReset`/`initialValues`. That left the two spec
  keys parsed-but-inert (ADR-0078) and stuck at `experimental` in the spec
  liveness ledger.

  `ObjectForm` now folds the structured shape down onto those flat props inside
  its existing normalization pass, so every entry path (ObjectView
  drawer/modal/page, RecordFormPage) honors it. An explicitly-set flat key still
  wins, so metadata authored against the deprecated flat keys is unchanged.
  `ObjectView` and `RecordFormPage` forward `buttons`/`defaults` from the spec
  form view. `ObjectFormSchema` gains the optional `buttons`/`defaults` fields.

  Refs objectstack-ai/objectstack#1894, objectstack-ai/objectstack#2998.

- 2f947e4: fix(page,field): consume the spec's `type`/`label`/`maxLength` keys (framework#1878 §3 naming-drift recheck)

  Three forward-drifts where objectui read a different key than the spec
  declares, so authoring the documented key silently no-oped:

  - **page `type` → `pageType`** (app-shell + components): `PageSchema` declares
    the page KIND as `type`, but `PageRenderer` reads `schema.pageType` and fell
    back to `'record'` — and nothing mapped between them. Every non-record page
    (`home`/`app`/`list`/`utility`) rendered with the record max-width, a wrong
    `data-page-type` attribute, and a suppressed header. `PageView` now passes
    `pageType` alongside the SchemaNode discriminator `type`.
  - **page `label` → `title`** (components): `PageSchema.label` is required but the
    region renderer read only `title`. Now dual-reads `title ?? label`, mirroring
    the fallback `DashboardRenderer` already uses. Coupled with the above — the
    header is gated on `pageType !== 'record'`, so both were needed for a title to
    appear.
  - **field `maxLength`/`minLength`** (plugin-form + fields): validation already
    dual-read these, but `ObjectForm`'s HTML-attribute pass and `TextAreaField`
    read `max_length` only, so a spec-authored `maxLength` gave no browser cap and
    no character counter. Both now dual-read, matching `buildValidationRules`.

  Verified in the browser against the showcase: `capability_map` (`type: 'home'`)
  now renders `data-page-type="home"`, the `home` max-width and its page title;
  record pages are unchanged.

- 662bdf9: fix(fls): wire the real per-caller FLS channel into import targets and grid
  columns; remove the never-populated `field.permissions` shape (objectstack#3661)

  The `permissions?: { read?, write?, edit? }` key on `@object-ui/types` field
  definitions (Phase 3.2.6) was declared-but-never-enforced: no producer in the
  stack ever populated it, so every guard reading it short-circuited to "allow".
  Per ADR-0049 enforce-or-remove, the shape is deleted and the three consumers
  now use the server-resolved `/auth/me/permissions` channel
  (`usePermissions().checkField`) — the same channel ObjectForm/ModalForm/ListView
  already enforce:

  - **ImportWizard target fields (app-shell `ObjectView`)**: the importable
    field set (and thus the downloadable CSV template's columns) now drops
    fields the caller cannot edit, instead of offering columns the server's
    FLS write gate would 403.
  - **ObjectGrid auto-derived columns**: columns the caller cannot read are
    dropped (same gate ListView applies), instead of a dead schema-shape check.
  - **ObjectForm**: the redundant dead guard in field generation is removed;
    the existing `applyFieldPerms` gate remains the real enforcement point.

  BREAKING CHANGE: `@object-ui/types` field definitions no longer accept a
  `permissions` key. It never carried data at runtime; consumers needing
  per-caller field-level permissions must use `@object-ui/permissions`
  (`MePermissionsProvider` + `useFieldPermissions`/`checkField`).

- dc7a798: fix(plugin-grid,plugin-form,plugin-designer,cli,vscode-extension): type-check the last five unchecked packages, and fix the two runtime bugs that hid there (#2919)

  Closes the remaining `DEBT` entries from the #2911 sweep. Each package gains
  `"type-check": "tsc --noEmit"` and loses its entry in
  `scripts/check-type-check-coverage.mjs`; coverage goes 36 -> 41 of 45 and
  outstanding errors 25 -> 5 (only #2916 `plugin-view` and #2918 `layout` remain).

  **Two of these were real bugs, not just type noise.**

  `@object-ui/cli` — `objectui validate` could never report a validation failure.
  `ZodError.errors` was removed in Zod 4 (the repo is on 4.4.3), so `.errors` read
  `undefined` and `.forEach` threw a `TypeError` that the enclosing `catch`
  reported as `✗ Error reading or parsing schema file: Cannot read properties of
undefined` — swallowing the very errors the command exists to print. Now reads
  `.issues`. Verified against the built CLI: an invalid schema now prints
  `1. Invalid input / Code: invalid_union` and exits 1.

  `@object-ui/plugin-grid` — grouping a grid by a boolean column showed the raw
  i18n key. `t('grid.booleanTrue', 'Yes')` asked for a key present in neither
  `GRID_DEFAULT_TRANSLATIONS` nor any locale bundle, and passed the English
  fallback as a bare second argument — which `createSafeTranslation`'s no-provider
  translator reads as an _options object_, so the fallback never applied and the
  header rendered the literal `grid.booleanTrue`. Switched to the `grid.yes` /
  `grid.no` keys the boolean cell renderer (`ObjectGrid.tsx`) and
  `BulkActionDialog` already use, with the fallback passed as `defaultValue`.
  Covered by a new regression test, confirmed to fail against the old code.

  The rest are type-only corrections that preserve runtime behaviour exactly:

  - **plugin-grid** `importParsers.ts` — `scorePair`'s `score`/`reason` moved into
    one `best` record. They were captured `let`s mutated only inside the `bump`
    closure, which TypeScript's control-flow analysis does not track, so it still
    believed `reason` was `'none'` at the type gate and flagged the comparisons as
    non-overlapping (TS2367). The gate — which stops a text column being mapped
    onto a number field — is unchanged; its two dedicated tests still pass.
  - **plugin-form** — `SectionFieldsContext.fieldLabel` now requires `fallback`,
    matching the `useSafeFieldLabel` producer in `@object-ui/i18n` (an omitted
    fallback could not satisfy the `=> string` return, and all four call sites
    already pass one). This one signature cleared six errors.
    `MasterDetailFormSchema.recordId` widens to `string | number`, matching
    `ObjectFormSchema` and the five envelopes that forward straight into it;
    it is narrowed with `String()` only at the batch-transaction boundary, whose
    `BatchTransactionOperation.id` is a string by protocol (the `isEdit` guard
    already proves it non-null there). `deriveMasterDetail`'s column sort gets an
    explicit `fillPriority` helper — `GridColumn.type` is optional, and a column
    without one keeps sorting at priority 5 exactly as the old
    `TYPE_FILL_PRIORITY[undefined] ?? 5` lookup put it.
  - **plugin-designer** — unused `index` parameter prefixed `_`, matching the
    `_entry` beside it.
  - **cli** — a stale `@ts-expect-error` removed; `viteConfig` is typed `any`, so
    the line it guarded had stopped erroring.
  - **vscode-extension** (`object-ui`) — migrated off `moduleResolution: "node"`,
    which is deprecated and stops working in TypeScript 7, to `node16` paired with
    `module: "node16"` (the package has no `"type": "module"`, so node16 resolves
    it as the CommonJS that tsup emits, and it gains the `exports`-map awareness
    node10 lacks). Its error count was under-reported as 1: that TS5107 config
    error masked four more. The package uses `console`/`Buffer` but sets
    `lib: ["ES2020"]` with no DOM and never declared `@types/node` — added, with an
    explicit `types: ["node", "vscode"]`.

  Also: `plugin-grid`, `plugin-form` and `plugin-designer` gain the `baseUrl` +
  `paths` override their type-checked plugin peers already carry, and `cli` an
  empty `paths`. Without it the inherited root `paths` point `@object-ui/*` at
  sibling `src/`, which is outside each project's `rootDir` and produces the ~104
  spurious TS6059 errors noted in #2915; workspace deps instead resolve through
  node_modules to built `.d.ts`, which `type-check`'s `dependsOn: ["^build"]`
  guarantees exist.

  Verified the gate genuinely covers all five rather than trusting the green:
  injecting a type error into each package makes `pnpm type-check --filter <pkg>`
  fail, which was impossible before this change.

- Updated dependencies [7b21891]
- Updated dependencies [0b3be01]
- Updated dependencies [3c4d935]
- Updated dependencies [4b1ed7d]
- Updated dependencies [4b60d2d]
- Updated dependencies [952b978]
- Updated dependencies [de5e40c]
- Updated dependencies [1a03af6]
- Updated dependencies [3e886eb]
- Updated dependencies [cfc675e]
- Updated dependencies [20df08c]
- Updated dependencies [1767124]
- Updated dependencies [8ecf5a6]
- Updated dependencies [af705b9]
- Updated dependencies [0502a7c]
- Updated dependencies [7b35e4b]
- Updated dependencies [8fb1295]
- Updated dependencies [e16ed2d]
- Updated dependencies [c6fd752]
- Updated dependencies [f9bbddb]
- Updated dependencies [dfd3705]
- Updated dependencies [c77108c]
- Updated dependencies [2735de6]
- Updated dependencies [697cda4]
- Updated dependencies [c19ac11]
- Updated dependencies [6dee2cb]
- Updated dependencies [e05f052]
- Updated dependencies [0502a7c]
- Updated dependencies [faad45e]
- Updated dependencies [09c6a17]
- Updated dependencies [c7cff19]
- Updated dependencies [ba73a02]
- Updated dependencies [cd09a7b]
- Updated dependencies [f1abf0e]
- Updated dependencies [f05b84e]
- Updated dependencies [9b4b952]
- Updated dependencies [341bfb5]
- Updated dependencies [2f947e4]
- Updated dependencies [7d46648]
- Updated dependencies [9b53d72]
- Updated dependencies [bb4aa25]
- Updated dependencies [75f1cdf]
- Updated dependencies [662bdf9]
- Updated dependencies [059a052]
- Updated dependencies [53642d4]
- Updated dependencies [8aae006]
- Updated dependencies [c6cfdf1]
- Updated dependencies [d147a13]
- Updated dependencies [c6aaed8]
- Updated dependencies [263f885]
- Updated dependencies [dc334da]
  - @object-ui/components@17.0.0
  - @object-ui/i18n@17.0.0
  - @object-ui/fields@17.0.0
  - @object-ui/react@17.0.0
  - @object-ui/types@17.0.0
  - @object-ui/core@17.0.0
  - @object-ui/permissions@17.0.0

## 16.1.0

### Minor Changes

- 62b9ab5: feat(data): unify master-detail saves behind `DataSource.batchTransaction`, isolate the non-atomic fallback in the adapter (#2679)

  Master-detail saves (`MasterDetailForm`, `LineItemsPanel`) now always persist
  through `dataSource.batchTransaction(operations)` — one ordered cross-object
  operation list, with `{ $ref: <op index> }` linking a child to a parent created
  in the same batch. The form no longer contains any client-side orchestration or
  best-effort compensation-delete; that atomicity anti-pattern is gone from the UI
  layer (framework #1604 / framework ADR-0034 item 4).

  - **`@object-ui/types`** — `batchTransaction?` is now a first-class (optional)
    method on the `DataSource` contract, typed via `BatchTransactionOperation` /
    `BatchRef`. Replaces the previous `(dataSource as any).batchTransaction`
    method-sniffing.
  - **`@object-ui/core`** — new `emulateBatchTransaction(dataSource, operations)`
    (sequential writes, `$ref` resolution, best-effort reverse-order compensation)
    and `runBatchTransaction(dataSource, operations)` (prefers the adapter's method,
    emulates otherwise). `ApiDataSource` / `ValueDataSource` implement
    `batchTransaction` via the emulation.
  - **`@object-ui/data-objectstack`** — `ObjectStackAdapter.batchTransaction` uses
    the server's atomic `POST /api/v1/batch`, prefers the typed
    `client.data.batchTransaction` SDK method when the installed client exposes it,
    and degrades to the client-side emulation ONLY when the endpoint is missing
    (404/405) or the runtime can't do transactions (501). Real errors (400/401/403/
    409/500) still surface. This is the isolated, tested home of the non-atomic
    fallback.
  - **`@object-ui/plugin-form`** — removed `applyDetail` / `createMany` /
    `ApplyDetailResult` from `masterDetailTx.ts`; `MasterDetailForm` and
    `LineItemsPanel` build ops and call `runBatchTransaction`. `LineItemsPanel`
    saves are now atomic on a capable backend, with the rollup folded into the same
    batch.

  No behavior change on a current ObjectStack backend (it has `/api/v1/batch`);
  older/limited backends keep a working — now clearly non-atomic — save path.

### Patch Changes

- 7cf4051: chore(deps): align every `@objectstack/*` dependency to `^16.0.0-rc.0`

  Bumps `@objectstack/spec` / `client` / `formula` / `lint` from `^15.1.1` to the
  `16.0.0-rc.0` pre-release across the workspace (root + `apps/console` +
  `apps/site` + all consuming packages). ObjectUI's own packages are already on
  major 16, so this closes the 15↔16 skew between ObjectUI and the `@objectstack`
  contract libraries (which publish in lockstep with `spec`).

  This is a dependency alignment, not a behavioral migration: the full workspace
  build (43/43) and the `@objectstack`-consuming package test suites
  (`core` / `app-shell` / `data-objectstack` / `plugin-form` / `types`) are green
  against `16.0.0-rc.0` with no source changes required.

  Practical effect: `@objectstack/client@16.0.0-rc.0` now ships
  `data.batchTransaction` (framework #3271), so `ObjectStackAdapter`'s feature
  detect (`typeof client.data.batchTransaction === 'function'`) routes
  master-detail cross-object saves through the typed SDK method instead of the
  raw `fetch('/api/v1/batch')` fallback — realizing the "verify SDK path" half of
  #2694. The raw-fetch branch stays as a defensive fallback (removal tracked in
  #2694).

- 0a3710b: **Finish the `managedBy` / `userActions` de-dup — one parser for the override shape (completes objectui#2712, framework#3343).** #2712 consolidated the bucket _union_ + affordance _set_ mirrors but left four surfaces still parsing the `userActions.{create,edit,delete}` override shape by hand. They now all route through the shared `@object-ui/core` policy, so no package re-implements the boolean / #2614-object-form parse locally.

  - **`@object-ui/core`** promotes the internal `normalizeOverride` to the exported **`normalizeUserAction(v, base)`** (the one parser) and adds **`userActionPredicates(v)`** for per-record CEL predicate extraction.
  - **`app-shell/utils/managedByEmptyState.ts`** — the writable-`system` create check and its local `EmptyStateUserActions` interface are replaced by `resolveCrudAffordances({ managedBy, userActions }).create`.
  - **`plugin-grid/rowCrudAffordances.ts`** — the local `isOptedOut` / `predicatesOf` helpers (and duplicated `RowCrudUserAction` / `RowCrudPredicates` types) fold into `normalizeUserAction`; the historical type names stay re-exported for compat.
  - **`plugin-detail/RelatedList.tsx`** — its inline `predicatesOf` fold into `userActionPredicates`.
  - **`plugin-form/ObjectForm.tsx`** — the hand-rolled `managedBy !== 'platform'` blanket lock + `userActions` unlock is replaced by the resolved affordance for the current mode (`edit` / `create`), the **same** `resolveCrudAffordances` contract the detail (`isObjectInlineEditable`) and grid surfaces use.

  Behavior-preserving for `platform` / `system` / `append-only` / `better-auth`, with one deliberate alignment: an admin-editable **`config`**-bucket object (e.g. `sys_webhook`, `sys_permission_set`) is now editable in `ObjectForm` — it was previously over-locked as "non-`platform`", while detail/grid already treated it as editable (`config` resolves `edit: true`). New unit coverage for the shared parser and the config / create-mode form gate; all existing affordance/edit-gate tests stay green.

- Updated dependencies [0318118]
- Updated dependencies [1c8935a]
- Updated dependencies [af1b0db]
- Updated dependencies [8b8b744]
- Updated dependencies [7cf4051]
- Updated dependencies [803558e]
- Updated dependencies [aefcf39]
- Updated dependencies [2e7d7f0]
- Updated dependencies [ef14f69]
- Updated dependencies [94d4876]
- Updated dependencies [1100a8b]
- Updated dependencies [7abe4cd]
- Updated dependencies [69fa5d1]
- Updated dependencies [549c67d]
- Updated dependencies [ebe6494]
- Updated dependencies [2b17339]
- Updated dependencies [31b77d4]
- Updated dependencies [6d4fbe6]
- Updated dependencies [0a3710b]
- Updated dependencies [f80aaf2]
- Updated dependencies [62b9ab5]
- Updated dependencies [14cb729]
- Updated dependencies [1629313]
- Updated dependencies [29c6040]
- Updated dependencies [faebac3]
- Updated dependencies [2331ac9]
- Updated dependencies [199fa83]
- Updated dependencies [eee4ded]
- Updated dependencies [3b2e4d9]
  - @object-ui/fields@16.1.0
  - @object-ui/i18n@16.1.0
  - @object-ui/core@16.1.0
  - @object-ui/types@16.1.0
  - @object-ui/react@16.1.0
  - @object-ui/components@16.1.0
  - @object-ui/permissions@16.1.0

## 16.0.0

### Minor Changes

- 9d4a429: fix(form+detail): keep single-file children as inline grids; drop non-spec `attachment` handling

  Two follow-ups to the upload-in-grid work (objectui#2360):

  - **#2654** — Now that `file`/`image`/`avatar` fields render a compact upload
    cell in the line-item grid, a child object with a _single_ such field no
    longer flips the smart `inlineEdit` default to a per-row form. `resolveInlineMode`
    splits the old `FORM_ONLY_TYPES`: truly form-only types (textarea / richtext /
    html / markdown / json / location / address) still tip to `form` on their own,
    while file-family types only tip when several rich fields pile up
    (`RICH_FIELD_FORM_THRESHOLD`, default 2). An explicit `inlineEdit` always wins.

  - **#2655** — `attachment` is not a `@objectstack/spec` field type (the spec
    media types are file/image/avatar/video/audio), so the renderer no longer
    models it: removed from `fieldTypeToColumnType`, the inline-mode heuristic, and
    `RelatedList`'s auto-column `SKIP_TYPES`. Contract-first cleanup — the renderer
    stops fossilizing a phantom type (AGENTS.md #0.1).

### Patch Changes

- 5534535: feat(grid): built-in row Edit/Delete honor per-record CEL predicates (#2614)

  The object's `userActions.edit` / `userActions.delete` now also accept an
  object form `{ enabled?, visibleWhen?, disabledWhen? }`. The predicates are
  evaluated per row on the canonical CEL engine (`useRowPredicate`, the same
  machinery custom row actions use): `visibleWhen` false → the built-in
  Edit/Delete item is not rendered for that row (fail-closed); `disabledWhen`
  true → rendered disabled (fail-soft). Wired through ObjectGrid's
  RowActionMenu and the data-table's row overflow menu (the related-list
  path), with the app-shell `crudAffordances` mirror kept in lockstep.
  Omitting the predicates (or using plain booleans) keeps today's behavior
  bit-for-bit; declared predicates evaluate only when a row's menu opens, so
  grid rendering cost is unchanged.

- Updated dependencies [d3e19ed]
- Updated dependencies [59d4fa9]
- Updated dependencies [4c7c47f]
- Updated dependencies [210806a]
- Updated dependencies [b4ef588]
- Updated dependencies [ca0f5f0]
- Updated dependencies [5534535]
- Updated dependencies [9b8f978]
- Updated dependencies [195a651]
- Updated dependencies [33b4995]
  - @object-ui/react@16.0.0
  - @object-ui/components@16.0.0
  - @object-ui/types@16.0.0
  - @object-ui/i18n@16.0.0
  - @object-ui/fields@16.0.0
  - @object-ui/core@16.0.0
  - @object-ui/permissions@16.0.0

## 15.0.0

### Patch Changes

- @object-ui/types@15.0.0
- @object-ui/core@15.0.0
- @object-ui/i18n@15.0.0
- @object-ui/react@15.0.0
- @object-ui/components@15.0.0
- @object-ui/fields@15.0.0
- @object-ui/permissions@15.0.0

## 14.1.0

### Minor Changes

- 579b24d: feat(fields+form+detail): file/image uploads in inline line-item grids (#2360)

  `Field.file` in a master-detail inline grid previously degraded to a plain text
  input (no `input[type=file]` on the page → no way to upload from the grid), and
  auto-derived subform / related-list columns silently dropped file fields.

  - **fields**: new `FileCell` — a compact upload control for grid cells (upload
    button + removable chips, image thumbnails), sharing the `UploadProvider`
    pipeline with the full-size `FileField` via an extracted `useFileUploads`
    hook. `GridField` supports `type: 'file'` columns (with `accept` /
    `multiple`), renders file names in list/readonly modes, and no longer falls
    back to a text `<Input>` for file columns.
  - **plugin-form**: `deriveColumns` / `hydrateColumns` no longer exclude
    `file`/`image`/`avatar` fields — they map to `file` columns and carry the
    field's `multiple` + `accept` (image fields default to `['image/*']`).
  - **plugin-detail**: auto-derived related-list columns no longer skip
    `file`/`image` fields — they render through the existing FileCellRenderer /
    ImageCellRenderer (file-name chip / thumbnail).

### Patch Changes

- Updated dependencies [82441e4]
- Updated dependencies [2efa9fd]
- Updated dependencies [0890fa7]
- Updated dependencies [2ded18c]
- Updated dependencies [e628d1f]
- Updated dependencies [5523fc4]
- Updated dependencies [887062c]
- Updated dependencies [579b24d]
- Updated dependencies [2b30583]
- Updated dependencies [2b30583]
- Updated dependencies [23d65c3]
- Updated dependencies [055e1d2]
- Updated dependencies [9e2d58f]
- Updated dependencies [dea65f7]
- Updated dependencies [f30ff68]
- Updated dependencies [073e7aa]
- Updated dependencies [3e8bf07]
- Updated dependencies [6c0135c]
- Updated dependencies [5b52624]
- Updated dependencies [4afb251]
- Updated dependencies [d5b1bc0]
- Updated dependencies [f94905d]
- Updated dependencies [2712fc1]
- Updated dependencies [f0f10f5]
  - @object-ui/i18n@14.1.0
  - @object-ui/fields@14.1.0
  - @object-ui/core@14.1.0
  - @object-ui/types@14.1.0
  - @object-ui/react@14.1.0
  - @object-ui/permissions@14.1.0
  - @object-ui/components@14.1.0

## 14.0.0

### Patch Changes

- Updated dependencies [443360a]
- Updated dependencies [c70bca7]
- Updated dependencies [86c69c3]
- Updated dependencies [05e56ca]
- Updated dependencies [a44e7b6]
- Updated dependencies [5971cc4]
- Updated dependencies [6a74160]
  - @object-ui/core@14.0.0
  - @object-ui/i18n@14.0.0
  - @object-ui/react@14.0.0
  - @object-ui/types@14.0.0
  - @object-ui/components@14.0.0
  - @object-ui/fields@14.0.0
  - @object-ui/permissions@14.0.0

## 13.2.0

### Patch Changes

- e492b9d: Permission sets — pure separation of **design** (Studio) and **assignment**
  (Setup), per ADR-0056 / epic #2398. A `sys_permission_set` used to render its six
  authorization facets in Setup as raw `[Object]` / JSON textareas, and only
  objects+fields were editable in Studio; this reworks both surfaces.

  **Setup (assign + read-only):**

  - The six facets (`object_permissions`, `field_permissions`, `system_permissions`,
    `row_level_security`, `tab_permissions`, `admin_scope`) now render read-only on
    the `sys_permission_set` record page as a compact summary (counts, or capability
    chips) plus a **“Design in Studio →”** deep-link into the structured editor
    (`/apps/:appName/metadata/permission/:setName`, env scope). No `[Object]`, no
    JSON — in the record view, inline edit, and the create/edit form. Implemented as
    a `permission-facet-link` field widget stamped onto the six fields via the single
    `ObjectStackAdapter.getObjectSchema` choke point and honored by DetailSection +
    the record form.
  - User assignment (add/remove via `sys_user_permission_set`) is surfaced directly
    on the Setup record page.

  **Studio (design every facet):** the permission matrix editor gains structured
  editors for the facets that were JSON-only —

  - **System Capabilities**: a multi-select over the live `sys_capability` registry
    (scope-grouped, labelled chips).
  - **Row-Level Security**: per-policy rows (object · operation · enabled) with CEL
    USING/CHECK.
  - **Tab Visibility**: per-tab `visible | hidden | default_on | default_off`.
  - **Delegated Admin Scope**: business-unit + subtree, manage-assignments /
    -bindings / author-env-sets toggles, and an assignable-permission-sets allowlist.
    Assignment was moved out of the editor (it is now a Setup act) — the editor is
    purely a design surface.

  Storage/types are unchanged; editors read/write the draft’s existing parsed
  fields and tolerate legacy JSON strings on load. Note: env-scope metadata saves of
  these facets do not yet project onto the queryable `sys_permission_set` data
  record the Setup summary reads, so a fresh Studio edit isn’t reflected in Setup’s
  read-only view until the projection refreshes — tracked as a framework follow-up
  (enforcement reads the authoritative metadata).

- 5da9905: fix(plugin-form): honor `userActions.edit` on managed objects instead of blanket-disabling every field (ADR-0092 D4)

  `ObjectForm` disabled every field on any non-`platform` lifecycle bucket
  (config / system / append-only / better-auth) — a defensive default from when
  those objects had no generic edit affordance at all. Now that an object can
  OPEN per-record editing via `userActions.{edit,create}` (framework ADR-0092 D4
  — e.g. `sys_user` exposing its `name`/`image` profile fields), the blanket
  lock lifts for the current mode when its affordance is `true`, and each
  field's own `readonly` flag decides. Managed buckets still default the
  affordance off, so an object that doesn't opt in is unchanged. The server-side
  identity write guard remains the real boundary; this is UX only.

- Updated dependencies [80901aa]
- Updated dependencies [53c40c2]
- Updated dependencies [e492b9d]
  - @object-ui/components@13.2.0
  - @object-ui/i18n@13.2.0
  - @object-ui/fields@13.2.0
  - @object-ui/react@13.2.0
  - @object-ui/types@13.2.0
  - @object-ui/core@13.2.0
  - @object-ui/permissions@13.2.0

## 13.1.0

### Patch Changes

- @object-ui/types@13.1.0
- @object-ui/core@13.1.0
- @object-ui/i18n@13.1.0
- @object-ui/react@13.1.0
- @object-ui/components@13.1.0
- @object-ui/fields@13.1.0
- @object-ui/permissions@13.1.0

## 13.0.0

### Patch Changes

- Updated dependencies [9e38270]
- Updated dependencies [ac04b76]
- Updated dependencies [619097e]
  - @object-ui/i18n@13.0.0
  - @object-ui/components@13.0.0
  - @object-ui/types@13.0.0
  - @object-ui/fields@13.0.0
  - @object-ui/react@13.0.0
  - @object-ui/core@13.0.0
  - @object-ui/permissions@13.0.0

## 12.1.0

### Patch Changes

- 195121a: Studio form designer + preview now match the runtime form's column density.

  The Data pillar's **Form → Layout** designer laid every section out in a fixed 2-column grid capped at `max-w-3xl`, and **Form → Preview** capped the real `ObjectForm` at `max-w-2xl`. So on a wide screen the studio showed at most 2 columns while the record the end user actually edits spreads to up to 4 — the design surface misrepresented the real layout.

  `ObjectFormDesigner` now derives its column count the same way the runtime form does (`inferColumns` over the object's editable field count, objectui#2578) and lays each section out with the shared container-query grid classes (`containerGridColsFor`) inside a per-section `@container`, so a field-heavy object reaches 4 fields per row on wide screens and collapses to one column when the panel is narrow. Wide widgets (textarea/markdown/html/…) span the full row, mirroring the form. Both the layout and preview canvases were widened to `max-w-6xl` so the container queries can actually reach 4 columns. `containerGridColsFor` is now exported from `@object-ui/plugin-form` as the single source of truth for these grid classes.

- Updated dependencies [6cbccf3]
- Updated dependencies [e1840bf]
- Updated dependencies [c31874d]
  - @object-ui/components@12.1.0
  - @object-ui/fields@12.1.0
  - @object-ui/i18n@12.1.0
  - @object-ui/types@12.1.0
  - @object-ui/react@12.1.0
  - @object-ui/core@12.1.0
  - @object-ui/permissions@12.1.0

## 12.0.0

### Minor Changes

- e4de456: Fix form section grouping inconsistencies found in a UX review of grouped forms:

  - **Unified section visual language.** `FormSection`'s Card-wrapped path (used by Modal/Split/Tabbed/Wizard forms) previously rendered as a nearly-invisible white-on-white card (same `bg-card` as the page background, distinguished only by a barely-visible shadow) with a duplicated, inconsistent header (different title size, and a collapse chevron positioned differently) versus the flat `SectionDivider` path used by simple/drawer forms. Both now share the same header treatment (`text-sm font-semibold`, inline-left chevron, bottom border), and the Card path gets a soft `bg-muted/40` tint so grouped sections are visually distinguishable without relying on shadow alone.
  - **`readonly` no longer renders as `disabled`.** A field marked `readonly` (statically or via `readonlyWhen`) was being folded into the `disabled` prop before reaching field widgets, so widgets with a dedicated readonly display (e.g. `EmailField`'s mailto link, `TextField`'s plain-text view) never received it — every readonly field just looked permanently disabled. `readonly` is now forwarded as its own prop; generic `input`/`textarea` fields get a distinct readonly style (`bg-muted/40`, no `cursor-not-allowed`) instead of the disabled look.
  - **Section `className`/`gridClassName` now flow through JSON schemas.** `ObjectFormSection` and the per-form-variant section configs (`ModalFormSectionConfig`, `SplitFormSectionConfig`, `FormSectionConfig`, `DrawerFormSectionConfig`) accept `className` (and `gridClassName` where applicable), wired through `ObjectForm`'s form-type dispatch into `FormSection`/`SectionDivider` — closing a gap where section wrappers couldn't be customized from schema despite `FormSection` itself already supporting it.

### Patch Changes

- Updated dependencies [226fde9]
- Updated dependencies [e36a9c7]
- Updated dependencies [e4de456]
- Updated dependencies [68e2d1c]
  - @object-ui/types@12.0.0
  - @object-ui/core@12.0.0
  - @object-ui/components@12.0.0
  - @object-ui/fields@12.0.0
  - @object-ui/permissions@12.0.0
  - @object-ui/react@12.0.0
  - @object-ui/i18n@12.0.0

## 11.5.0

### Patch Changes

- fae75e2: Fix two bugs verified still-present after #2254 claimed to resolve them (framework#2620 / framework#2616 Showcase UX pass, tracked in #2268):

  - **Wizard/form `submitBehavior: 'thank-you'` allowed duplicate resubmission.** #2254 fixed the spec-bridge dropping `submitBehavior` before it reached the renderer, so the configured toast message started appearing — but `WizardForm`'s last step and `ObjectForm`'s submit handler only ever called `toast.success(...)` for `thank-you`/`next-record`; the form stayed mounted and fully filled with its submit button re-enabled once the request settled, so a second click created a second record. Both components now track a terminal `submitted` state and, when set, replace the form with a confirmation panel (using the behavior's `title`/`message`, which were also never read before) — mirroring the pattern `apps/console/src/components/FormPage.tsx` already used for its own standalone forms.

  - **Command Center-style 3-up chart bands stayed collapsed to ~100-130px, and a dataset-bound chart's measure leaked its raw field name.**
    - `responsiveStyles` (and `style`) were declared on the page-spec `PageComponent` bridge input type but never copied onto the `SchemaNode` in `spec-bridge/bridges/page.ts::mapComponent()` — so a page author's ADR-0065 layout override (e.g. forcing `display: 'grid'` on a `type: 'flex'` band) never reached `SchemaRenderer`, and the node silently fell back to its default flex layout. Both fields are now mapped through.
    - `ObjectChart`'s dataset-bound fetch path (`schema.dataset` + `ds.queryDataset(...)`) discarded the response's `fields` array (which carries each measure's `label`, e.g. `{ name: 'task_count', label: 'Tasks' }`) before it ever reached `buildChartSeries()` — whose `fields` param already resolves this correctly (see `chart-series.test.ts`) — so the legend/tooltip always fell back to the raw field name. The fetched `fields` are now captured and threaded through.

- ec9c8ee: Fix master-detail record create: stop double success toast + localize the Cancel button.

  Objects with inline subforms (master-detail, e.g. a Lead with product line items)
  render `MasterDetailForm` inside `ModalForm`/`DrawerForm` instead of the plain
  footer, which exposed two mismatches with the host contract:

  - **Double success toast.** Flat `ObjectForm` delegates confirmation to the host
    when an `onSuccess` is supplied (skips its own default toast), but
    `MasterDetailForm.handleSaved` ALWAYS toasted `Created`/`Saved` AND ran
    `onSuccess`. In the console the host's `onSuccess` chains into the `crud_success`
    handler, which toasts a localized message — so create fired both `Created` and
    e.g. `线索创建成功`. `handleSaved` now only toasts as a fallback when no host
    `onSuccess` is provided, matching the `ObjectForm` contract; saves without a host
    handler stay non-silent.

  - **Hardcoded English `Cancel`.** The master-detail action bar wrote `Cancel` as a
    literal and accepted no `cancelText`, so the button stayed English while the
    submit button was localized (`submitText` was already forwarded).
    `MasterDetailForm` now takes `cancelText`, and `ModalForm`/`DrawerForm`/`ObjectForm`
    forward the host's localized label down the subforms branch.

  Adds regression tests: create with a host `onSuccess` fires no built-in toast (no
  double-confirm), and the Cancel button renders the host-supplied `cancelText`.

- 6c1ad9e: Record task flows open as derived overlays with lossless return (framework#2604, extends framework#2578).

  - **Create/Edit never route** — the global record form is URL-driven (`?form=new` / `?form=<id>`): browser Back closes the overlay with the origin (list scroll/filters, detail state) intact; field-heavy objects derive a full-screen modal (`modalSize:'full'`) via the new `deriveRecordFlowSurface` mirror in plugin-view, light ones keep the auto-sized modal. `editMode:'page'` opt-in unchanged.
  - **Save invariant** — _edit never moves you_ (origin refetches in place); _create lands on the new record's detail_ on its derived surface (drawer over the still-intact list for light objects, detail route for heavy), with `replace:true` so Back skips the transient form entry.
  - **Subtable child create/edit = overlay over the parent detail, never a route** — related-list New/Edit push `?form=…&formObject=<child>&formLink=<fk>:<parentId>`; the one global overlay pre-links the parent (refresh-safe), sizes to the CHILD object, and on save stays on the parent while only the child's related lists refetch. ModalForm now forwards `initialValues` into its master-detail (subforms) branch so pre-links survive for children with inline line items.

- Updated dependencies [544d8eb]
- Updated dependencies [6fffd3d]
- Updated dependencies [9255686]
- Updated dependencies [fae75e2]
- Updated dependencies [1072701]
  - @object-ui/i18n@11.5.0
  - @object-ui/react@11.5.0
  - @object-ui/components@11.5.0
  - @object-ui/types@11.5.0
  - @object-ui/fields@11.5.0
  - @object-ui/core@11.5.0
  - @object-ui/permissions@11.5.0

## 11.4.0

### Minor Changes

- 8bf6295: feat: adaptive record surface + semantic field span + responsive columns (framework#2578)

  Field-heavy objects (all metadata is AI-authored) now present themselves without
  any authored presentation config:

  - **Adaptive surface** — a record's create/edit/detail opens as a full page when
    the object is field-heavy, or a drawer when it is light. Derived from field
    count (`deriveRecordSurface`), not authored; mobile always pages. Wired into the
    app-shell ObjectView detail navigation (an authored view/object `navigation`
    still wins).
  - **Semantic field span** — `FormField.span` (`auto`/`full`) is a width primitive
    decoupled from the (per-surface derived) column count; legacy `colSpan` is
    clamped so it never overflows. `ObjectForm` now honours per-section `columns`
    and carries `span`/`colSpan` from section defs — fixes the bug where
    `type:'simple'` ignored `section.columns` and grouped fields rendered single
    column.
  - **Responsive columns** — `inferColumns` scales the column CAP with field count
    (≤3→1, ≤8→2, ≤15→3, 16+→4); the ACTUAL column count follows the form's real
    width via CSS container queries, so the same form goes 1→2→3→4 columns as a
    drawer widens or becomes a page.
  - **Runtime overlay width** — `NavigationConfig.size` bucket is resolved to a
    viewport-clamped width at runtime (`overlayWidthFor`); a pixel width is never
    authored (the author cannot know the client viewport).

- 144ab55: Consume the ADR-0085 object semantic roles from `@objectstack/spec@11.7.0`, retiring the per-surface hint dialects:

  - **Single-source fieldGroups derivation**: `plugin-form`'s `deriveFieldGroupSections` and `plugin-detail`'s `deriveFieldGroupDetailSections` are now thin adapters over the spec's `deriveFieldGroupLayout` (ADR-0085 §5) — forms, modals and detail pages render the SAME grouping from one implementation. The canonical `collapse: 'none' | 'expanded' | 'collapsed'` enum is honoured everywhere (deprecated `collapsible`/`collapsed` and `defaultExpanded` spellings still read for pre-11.7 metadata).
  - **`stageField` semantic role**: the detail stepper reads the top-level `stageField`; `stageField: false` now actually suppresses stage detection (previously the `false` handling was wired to the removed `detail.stageField` key, so spec-authored `false` fell through to the name heuristic).
  - **`highlightFields` rename**: default grid columns, card compact views, the detail highlight strip, child-record preview fields and interface-page default columns read the object's `highlightFields` (deprecated `compactLayout` spelling read as fallback for pre-11.7 metadata).
  - **Removed dead reads**: the never-spec-writable `objectDef.views.*` UI hints and the ADR-0085-removed `detail.*` block (`sections`, `sectionGroups`, `highlightFields`, `stageField`, `useFieldGroups`, `showReferenceRail`, `hideReferenceRail`, `hideRelatedTab`, `relatedLayout`) are no longer consulted. Per-page customization goes through an assigned Page schema (`record:reference_rail` remains available there as a renderer capability). `detail.renderViaSchema` survives only as the legacy-renderer kill-switch and is removed together with that path.

### Patch Changes

- c38d107: Fix view-level `FormField.visibleOn` (CEL) never taking effect (#2212).

  The spec ships `visibleOn` as an Expression object `{ dialect: 'cel', source }`
  (what the `P` template emits) or a bare string, but the whole chain dropped it:

  - `sectionFields.ts` / `ObjectForm.tsx` only accepted the bare-string shape and
    attached a dead `visible()` closure no renderer ever called — the Expression
    object shape was silently discarded.
  - The form renderer destructured `visibleOn` out of the field config and never
    evaluated it.
  - `RecordFormPage` dropped a `simple` form view's `sections` entirely, so
    page-mode create/edit fell back to the raw schema (every field, no authored
    selection/grouping) while the modal path honored the same view.
  - `ObjectForm`'s grouped-sections path matched section fields by name only,
    dropping per-field `visibleOn` overrides.

  `visibleOn` now flows through normalization verbatim (both wire shapes) and is
  evaluated reactively by the form renderer with the canonical expression engine
  (`evalFieldPredicate` — same engine, record scope, and fail-open semantics as
  field-level `visibleWhen`; both predicates must allow a field for it to show).
  Sectioned/flat normalization also copies field-level `visibleWhen` /
  `readonlyWhen` / `requiredWhen` rules it previously lost.

- 1e9145d: Hydrate widget types on hand-authored master-detail subform columns. A view can
  list a child grid's columns as bare `{ field, label }` (the common authoring
  form); previously such untyped columns were passed straight to the grid, so a
  `select` / `lookup` / `date` / `number` field silently rendered as a plain text
  cell. `MasterDetailForm` (and `deriveDetail`) now resolve each untyped column's
  `type` (plus `options` / `reference` / computed `expr`) from the child object's
  schema via the new `hydrateColumns` helper — a picklist becomes a dropdown, a
  lookup a record picker, a date a date input — while preserving the author's
  exact column set, order and labels. Columns that already declare a `type` are
  left untouched (the author's explicit choice still wins).
- Updated dependencies [8bf6295]
- Updated dependencies [1948c5b]
- Updated dependencies [bce581a]
- Updated dependencies [9cd9be1]
- Updated dependencies [5160832]
- Updated dependencies [69d6b94]
- Updated dependencies [c38d107]
- Updated dependencies [243a9ba]
- Updated dependencies [289be5b]
- Updated dependencies [7782698]
- Updated dependencies [19f2533]
- Updated dependencies [790558b]
- Updated dependencies [09e1b26]
- Updated dependencies [e84d64d]
  - @object-ui/types@11.4.0
  - @object-ui/components@11.4.0
  - @object-ui/fields@11.4.0
  - @object-ui/i18n@11.4.0
  - @object-ui/core@11.4.0
  - @object-ui/permissions@11.4.0
  - @object-ui/react@11.4.0

## 11.3.0

### Patch Changes

- Updated dependencies [d88c8ec]
- Updated dependencies [b7237bb]
- Updated dependencies [d23d6eb]
  - @object-ui/components@11.3.0
  - @object-ui/i18n@11.3.0
  - @object-ui/core@11.3.0
  - @object-ui/fields@11.3.0
  - @object-ui/react@11.3.0
  - @object-ui/types@11.3.0
  - @object-ui/permissions@11.3.0

## 11.2.0

### Patch Changes

- Updated dependencies [9e7a986]
- Updated dependencies [1311749]
  - @object-ui/components@11.2.0
  - @object-ui/core@11.2.0
  - @object-ui/fields@11.2.0
  - @object-ui/react@11.2.0
  - @object-ui/types@11.2.0
  - @object-ui/i18n@11.2.0
  - @object-ui/permissions@11.2.0

## 11.1.0

### Patch Changes

- Updated dependencies [6726a2b]
  - @object-ui/i18n@11.1.0
  - @object-ui/components@11.1.0
  - @object-ui/fields@11.1.0
  - @object-ui/react@11.1.0
  - @object-ui/types@11.1.0
  - @object-ui/core@11.1.0
  - @object-ui/permissions@11.1.0

## 7.3.0

### Patch Changes

- Updated dependencies [788dbf9]
  - @object-ui/fields@7.3.0
  - @object-ui/types@7.3.0
  - @object-ui/core@7.3.0
  - @object-ui/react@7.3.0
  - @object-ui/components@7.3.0
  - @object-ui/permissions@7.3.0

## 7.2.0

### Patch Changes

- 4aa8b84: fix(plugin-form): call `useRecordContext` unconditionally; drop impure render-time `Date.now()`

  `LineItemsPanel` wrapped `useRecordContext()` in a `try/catch`, which ESLint flagged
  as `react-hooks/rules-of-hooks` ("React Hook is called conditionally") — a genuine
  hook-order hazard if the `catch` ever fired part-way through render. `useRecordContext`
  returns `null` outside a `<RecordContextProvider>` and never throws, so the guard was
  dead code; it's now called unconditionally at the top level and the `null` case is
  handled by the existing optional chaining.

  Also clears a second pre-existing lint error: `EmbeddableForm` now seeds `mountedAtRef`
  from `0` instead of calling the impure `Date.now()` during render (the mount effect
  already overwrites it before any submit, so the anti-bot min-fill check is unchanged),
  fixing the react-compiler "Cannot call impure function during render" error. No
  behavior change.

- Updated dependencies [d23db5c]
  - @object-ui/types@7.2.0
  - @object-ui/components@7.2.0
  - @object-ui/fields@7.2.0
  - @object-ui/react@7.2.0
  - @object-ui/core@7.2.0
  - @object-ui/permissions@7.2.0

## 7.1.0

### Patch Changes

- aae8791: Flow Screen preview: render inline master-detail subforms (follow-up to #1944)

  The object-form mode of the Screen-node preview now renders inline master-detail
  child grids, matching runtime. `ScreenPreview` feeds the SAME enriched object
  list the runtime `FlowRunner` uses (`useMetadata().objects`, which derives
  `form.subforms` from `inlineEdit` relationships via `attachInlineSubforms`), so
  e.g. a `showcase_invoice` object-form step previews its **Line Items** grid
  (with live Subtotal/Tax/Total) — only fetched in object-form mode.

  To keep the preview non-persisting — consistent with the flat-field preview
  (disabled Submit) and the simple object-form preview (no Save) — `MasterDetailForm`
  now honours a `showSubmit` flag (default shown; backward-compatible) that
  `ObjectForm` forwards, so the preview hides the master-detail Save bar. Also drops
  a dead `e = formData` assignment in `ObjectForm` (lint `no-useless-assignment`).

- Updated dependencies [677f7ed]
- Updated dependencies [08c47da]
- Updated dependencies [a71be60]
- Updated dependencies [cb03bc3]
  - @object-ui/types@7.1.0
  - @object-ui/core@7.1.0
  - @object-ui/react@7.1.0
  - @object-ui/components@7.1.0
  - @object-ui/fields@7.1.0
  - @object-ui/permissions@7.1.0

## 7.0.0

### Minor Changes

- 5332639: feat(app-shell): render full object forms (incl. master-detail) in screen-flow wizard steps

  `FlowRunner` now renders an `object-form` screen step: when the paused screen
  carries `kind: 'object-form'`, it mounts the real `<ObjectForm>` for the named
  object (auto-routing to `MasterDetailForm` for inline child collections),
  prefilled from the step's `defaults`. The form persists itself (atomic
  master-detail batch), then resumes the run with the saved record id bound to the
  step's `idVariable`. `dataSource`/`objects` are threaded through all three
  `FlowRunner` mount points.

  Also fixes three pre-existing bugs this surfaced (each affects normal forms too):

  - **plugin-form**: `ObjectForm` now forwards `initialValues`/`initialData` when
    routing to `MasterDetailForm`, so prefilled header values are no longer
    dropped on master-detail create forms.
  - **fields**: `PercentField` treated values as `0–1` fractions (`value × 100`),
    so a `0–100` field (e.g. `probability` default `50`) rendered as `5000%` —
    exceeding `max=100`, which makes HTML5 constraint validation mark the field
    `:invalid` and silently block the whole form's submit. It now treats a field
    declaring `max > 1` as the `0–100` whole-number convention, matching the
    read-side formatter.
  - **data-objectstack**: `ObjectStackAdapter.batchTransaction` now sends
    `credentials: 'include'`, so master-detail batch saves authenticate under the
    console's cookie session (previously every batch save 401'd).

- 80c133c: Spreadsheet-style line-item grid editor.

  `GridField`'s editable grid mode is reworked into an enterprise line-item editor (the QuickBooks / Stripe / NetSuite pattern), generalised across every inline grid:

  - **Computed read-only columns** — a child field with an arithmetic `expression` (e.g. `amount = quantity * unit_price`) renders read-only, recomputes live as its inputs change, and writes the result back into the row so it persists and the running total reflects it. A small safe arithmetic evaluator (`+ - * / %`, parens, `record.<field>` refs; no `eval`) powers it.
  - **Trailing "ghost" row** — start-with-one + auto-append: typing in the ghost materialises a real row (index-stable, so focus/caret survive), so you keep entering lines without clicking "Add".
  - **Borderless click-to-focus cells** + role-based column widths (description flexes; qty/price/amount stay narrow).
  - **Keyboard navigation** — Enter / ArrowUp / ArrowDown move between rows in the same column.
  - Per-row "expand to full form" is gated to grids that omit fields (no redundant expand on thin lines).
  - `deriveColumns` surfaces a field `expression` as a computed column; the running-total column prefers the computed/last-currency column. Blank/ghost rows are filtered from the persisted batch (`isBlankRow`).

- d16566f: Atomic master-detail create via the cross-object transactional batch endpoint (ObjectStack #1604).

  When the server exposes the transactional batch endpoint, a NEW parent record and its child line items are now persisted in ONE server transaction — commit all or roll back all — instead of the previous client-orchestrated "create parent → create children → best-effort cleanup on failure" sequence.

  **`@object-ui/data-objectstack` — `ObjectStackAdapter.batchTransaction(operations)`**

  - New method posting `{ operations }` to `POST /api/v1/batch`. Operations run in one server transaction. A field value of `{ $ref: <earlier op index> }` resolves to that op's generated id, so a child can reference its parent created earlier in the same batch (master-detail FK). Throws `ObjectStackError('BATCH_ERROR')` on a non-2xx response.

  **`@object-ui/plugin-form`**

  - `MasterDetailForm` now detects `dataSource.batchTransaction` and, on a NEW parent, builds one atomic batch (parent at index 0, each child FK set to `{ $ref: 0 }`) via the new pure helper `buildMasterDetailBatch`. Client-side total rollups are merged into the parent payload before the batch. Edit mode and adapters without `batchTransaction` keep the existing client-orchestrated path.
  - `ObjectForm` gained a `submitHandler` hook: when supplied, the form validates and hands the collected values to the host instead of calling `dataSource.create` / `dataSource.update`. `MasterDetailForm` uses it to own the atomic parent+children write while the parent fields are still rendered by `ObjectForm`.

  **`@object-ui/types`**

  - `ObjectFormSchema.submitHandler?: (values) => any | Promise<any>` — typed override for host-owned persistence.

  Pairs with the framework-side ambient-transaction fix (ObjectQL `AsyncLocalStorage` transaction propagation) and the `/api/v1/batch` endpoint added in `@objectstack/rest`.

- 69510df: feat(master-detail): derive child columns + relationship FK from metadata

  A master-detail child collection can now be configured with **just the child
  object name** — the relationship FK and the editable grid columns are derived
  from the child object's schema (via `DataSource.getObjectSchema`), instead of a
  hand-authored columns block.

  ```ts
  // before: ~40 lines of columns + relationshipField
  details: [{ childObject: 'task', relationshipField: 'project', columns: [ ...12 lines... ] }]
  // after:
  details: [{ childObject: 'task' }]
  ```

  - `relationshipField` is auto-detected from the child's `master_detail`/`lookup`
    field that references the parent (master_detail preferred).
  - `columns` are derived from the child's fields, skipping system/audit fields,
    the back-reference FK, and non-editable types (formula/summary/autonumber/
    file/json/…); select options and lookup references carry through.
  - `amountField` (running-total source) defaults to the first numeric/currency
    column.
  - Any of these can still be set explicitly to override the derived defaults.
  - Save is gated until derivation resolves; new pure helpers
    (`deriveDetail`/`deriveColumns`/`findRelationshipField`) are unit-tested.

- b148daf: feat(master-detail): atomic EDIT via the cross-object batch endpoint

  Edit mode now persists the parent update together with its child line-item
  create/update/delete diffs in ONE server transaction (commit all or roll back
  all), matching what create already did. Previously only create used the atomic
  `/api/v1/batch` path; edit fell back to client-orchestrated writes with
  best-effort cleanup.

  - New pure helper `buildMasterDetailEditBatch(parentObject, parentId,
parentData, details)` — emits a parent `update` op (index 0) then diffs each
    child collection against its loaded snapshot into `create` / `update` /
    `delete` ops (children reference the known parent id directly, no `$ref`).
  - `MasterDetailForm` now treats `canBatch` as available whenever the data
    source exposes `batchTransaction` (create AND edit). `submitViaBatch` builds
    create-ops or edit-ops by mode; `onSuccess` → `handleSaved` ("saved" toast,
    no form reset in edit).

  The server `/api/v1/batch` handler already supports `update`/`delete` actions,
  and the adapter already forwards `action`/`id`, so this is a front-end change.
  Unit-tested (parent update + child create/update/delete diff); the create path
  remains verified by the live e2e.

- 90acb7f: Master-detail subform + lightweight list primitives (SDUI).

  - `MasterDetailForm` (`object-master-detail-form`): enter a parent record and its child line items together; client-orchestrated transactional create (parent → FK → bulk children → rollup → cleanup). Enterprise-convention layout (header on top, line grid, single Save bar at the bottom).
  - `LineItemsField` editable child grid (line numbers, right-aligned numerics, running total) and `LineItemsPanel` (`record:line_items`) for detail-page inline edit.
  - `element:definition-list` and `element:repeater` — lightweight, low-chrome list primitives for simple data.

- 00f8d2d: Master-detail form: live Subtotal / Tax / Total stack.

  `MasterDetailForm` now renders a right-aligned document totals stack under the line items when the parent form has a tax-rate field (`taxRateField`, default `tax_rate`): **Subtotal** (Σ line amounts) → **Tax** (header rate %) → **Total**, recomputed live as lines and the rate change. The header rate is read via scoped event delegation on the form host (no coupling into `ObjectForm` internals). When the stack is shown, the per-grid footer total is subsumed.

- 300d755: feat(form): inline master-detail in a plain ObjectForm via `subforms`

  `ObjectFormSchema` gains a `subforms` array. When set, a regular `object-form`
  renders as a master-detail form — the object's own fields on top, an editable
  grid per child collection below, persisted together in one atomic transaction —
  without a bespoke `object-master-detail-form` page.

  ```ts
  { type: 'object-form', objectName: 'expense_claim',
    subforms: [{ childObject: 'expense_line' }] }   // FK + columns auto-derived
  ```

  Each subform needs only `childObject` (relationship FK and columns are derived
  from the child object's metadata; override with `relationshipField`/`columns`).
  This is the config-driven, page-less way to express master-detail entry — a form
  view can declare its child collections directly.

- 18728c1: Master-detail entry: lighter layout, compact lookup cells, persisted line order.

  - **De-framed line-item section** — the subform no longer double-frames the grid in a `Card` (border + `p-6`); it renders as a light label + the grid's own bordered table, reclaiming the width the line table needs.
  - **Compact lookup cells** — `LookupField` gains a `compact` mode (used by grid cells): the selected value shows inline in a borderless single-line trigger instead of a chip stacked above a separate "Select…" button.
  - **Persisted drag-reorder** — `deriveMasterDetail` detects a sort field (`position`/`sort_order`/…), excludes it from the editable columns/row-form, and threads it as the grid's `sort_field` so reordering stamps `row[position] = index` and survives a reload.

- 8426db7: feat(form): standard New/Edit modal renders form-view subforms (Tier 0)

  The console's standard create/edit record modal now renders inline child
  collections when the object's form view declares `subforms` — master-detail
  entry with **no bespoke page**, persisted as one atomic transaction.

  - `ModalForm` (and the create/edit modal in app-shell `AppContent`) detects
    `subforms` and renders `MasterDetailForm` inside the dialog (it owns its Save
    bar; the modal footer is suppressed); on success the modal closes + refreshes.
  - `AppContent` sources `subforms` from the object's default form view
    (`form.subforms` / `formViews.default.subforms`).
  - `ModalFormSchema` gains `subforms`.

  With this, declaring `formViews.default.subforms: [{ childObject }]` is enough
  to make an object's standard New/Edit screen a master-detail form — completing
  the config-driven master-detail story (Tier 0 → derive everything from the
  relationship + child metadata).

### Patch Changes

- ddbe4a2: B2 step 3: client-side field-level conditional rules (`visibleWhen` / `readonlyWhen` / `requiredWhen`). The form renderer now evaluates these CEL predicates reactively against the live record and gates each field's visibility, read-only state, and required-ness accordingly. Evaluation delegates to the canonical `@objectstack/formula` `ExpressionEngine` — the _same_ dialect the server enforces (`requiredWhen` in the rule-validator, `readonlyWhen` in `stripReadonlyWhenFields`) — so the UX and the persisted verdict always agree. New core helpers `evalFieldPredicate` / `resolveFieldRuleState` (zero-React, fail-open). `FormField` gains `visibleWhen` / `readonlyWhen` / `requiredWhen` (+ deprecated `conditionalRequired` alias), and `ObjectForm` carries them through from object metadata.
- 2d47e94: B2 follow-ups (A): field conditional rules in inline grids + submit-time enforcement.

  - **Grids**: a line-item column's `readonlyWhen` / `requiredWhen` CEL rule is now honored per row — `deriveMasterDetail` carries the props onto the `GridColumn` and `GridField` evaluates them against each row via `resolveFieldRuleState` (a `readonlyWhen`-TRUE cell locks; a `requiredWhen`-TRUE empty cell flags inline-invalid). Rules are row-scoped (`record.*`); the core helpers gained an optional `scope` (and `GridField` a `contextRecord` prop) so a future header-driven lock can bind `parent.*` — that wiring is deferred (it needs the master-detail header's re-renders isolated).
  - **Submit enforcement**: `requiredWhen` already drove react-hook-form's `required` rule, so submit is blocked with a field error when the predicate is TRUE and the value is empty. Added a reactive cleanup so a stale _required_ error clears when the predicate flips FALSE (and all errors clear when a field is hidden by `visibleWhen`).

- f6044fa: feat(form): subforms in DrawerForm + full-page record form (Tier 0 everywhere)

  Completes config-driven master-detail across all standard create/edit entry
  points (after the modal in the previous change):

  - `DrawerForm` now hosts `MasterDetailForm` inside the drawer when the schema
    declares `subforms` (its own Save bar; closes + refreshes on success).
  - `RecordFormPage` (full-page New/Edit) sources `subforms` from the object's
    form view, so the full-page form renders inline child collections too.
  - `ObjectForm`'s subforms shortcut now defers to the drawer/modal variants for
    those formTypes (so they keep their envelope), and only renders the
    master-detail form directly for inline/simple forms.

  Declaring `formViews.default.subforms: [{ childObject }]` now yields a
  master-detail experience in the modal, drawer, AND full-page form — no bespoke
  page anywhere.

- ad8ade6: feat(components): metadata-derived field locators on generated forms (ADR-0054 Phase 4)

  The form renderer now emits a stable `data-testid="field:{objectName}.{field}"`
  (plus `data-field`) on every field wrapper, derived from the form's `objectName`
  and each field's name — closing the locator gap at the source so every generated
  form (`ObjectForm`/`ModalForm`/`DrawerForm`/`SplitForm`/`WizardForm`) inherits
  testable fields with zero per-app work (ADR-0054 C4). `FormSchema` gains an
  optional `objectName`; the object prefix is omitted (`field:{field}`) when a form
  has none. `FormItem` now accepts `data-*` attributes.

- 3870c20: feat(forms): declarative `navigateOnSuccess` + `resetOnSuccess` on object-form

  Rounds out declarative success behavior for metadata-only forms (which can't
  pass an `onSuccess` function), complementing `successMessage`:

  - **`navigateOnSuccess`** — after a successful create/update, navigate here.
    Supports `{id}`/`{recordId}` interpolation from the saved record and is
    same-origin-guarded; takes precedence over the toast (landing on the record
    is the confirmation).
  - **`resetOnSuccess`** — after a successful create, reset the form for another
    entry (the wizard returns to a cleared step 1). Ignored when navigating.

  Wired in both ObjectForm and WizardForm via a small shared `successBehavior`
  helper (kept dependency-free to avoid an EmbeddableForm import cycle).

- b88c560: feat(forms): declarative `successMessage` on object-form

  Metadata-only forms (a wizard/object-form authored as JSON) cannot pass an
  `onSuccess` function, so the post-create/update feedback was a fixed
  "Created"/"Saved" toast. `ObjectFormSchema` now accepts `successMessage`, which
  ObjectForm and WizardForm use for the default success toast when no `onSuccess`
  handler is supplied. Falls back to "Created"/"Saved".

- 7913390: fix(master-detail): never silent on save — feedback, reset, and a duplicate-submit guard

  `MasterDetailForm`'s "Create" submitted successfully but gave **no feedback**: no toast, no form reset, no navigation. A successful create looked broken, and re-clicking created duplicate records.

  - On success: a `toast.success`, and on create the form clears (line items reset + parent `<ObjectForm>` remounts) ready for the next entry. A page-supplied `onSuccess` still runs afterwards (e.g. to navigate).
  - On failure (validation / network / atomic rollback): a `toast.error` surfaces the message instead of failing silently.
  - In-flight guard: the Create button shows "Saving…" and is disabled while a submit is running, preventing duplicate submissions, with a safety release if client-side validation blocks the submit.
  - `@object-ui/components` now re-exports `toast` (alongside `Toaster`) from its sonner wrapper.

  Tests: two new `MasterDetailForm` tests assert success → toast + form clear, and failure → error toast.

- 514f426: fix(master-detail): reliable submit + stable e2e hooks

  Fixes the "click Create, nothing happens" report, surfaced by a new live browser
  e2e harness that drives the form with real input.

  - **MasterDetailForm `handleSave`** now triggers the button-less parent form's
    submit from a deferred macrotask and re-queries the live `<form>` inside it.
    Calling `requestSubmit()` synchronously inside the click handler (right after
    the `setSaving` state update) intermittently dropped the nested submit event,
    so react-hook-form's `onSubmit` never ran and the click appeared to do nothing
    — only the occasional click got through. Deferring makes it fire every time.
  - **Stable `data-testid`s** so automation/e2e can drive the widgets
    deterministically (Radix Select + react-hook-form cannot be driven by
    synthetic DOM events): `select-trigger-{field}` / `select-option-{value}`
    (SelectField), `lookup-trigger-{field}` (LookupField), `line-items-add`
    (GridField), `md-form-submit` / `md-form-cancel` (MasterDetailForm).

- 586a027: B2 follow-up (#1581): parent-scoped conditional rules in inline grids — "paid invoice → lock lines". `MasterDetailForm` now binds the live header record to every line-item grid as `parent`, so a column's `readonlyWhen` / `requiredWhen` CEL rule can react to the header (e.g. `parent.status == 'paid'` locks quantity / unit price / product when the invoice is paid). The line grids + document totals moved into a dedicated `<MasterDetailLines>` child that owns the scraped header record, so a header edit re-renders only the lines and never resets the header `ObjectForm`'s react-hook-form state mid-edit; the scrape is deduped by value to avoid needless churn. (`@object-ui/fields`' `GridField.contextRecord` and column-rule derivation already existed — this wires the last link.)
- 9aac2b8: feat(form): modal forms can host a tabbed layout (modal + tabbed composes)

  `ModalForm` rendered sections as a flat vertical stack — a modal create/edit
  form could never be tabbed, because `formType` (one field) couldn't be both
  `modal` (container) and `tabbed` (layout). Per ADR-0050 (additive first), the
  modal container now accepts a `contentLayout` ('simple' | 'tabbed'): when
  `tabbed`, sections render as tabs inside the dialog. The console record
  New/Edit modal (`AppContent`) forwards the default form view's layout, so a
  `type:'tabbed'` form view now renders tabbed in the modal too — not just on the
  full-page route (#1762). Non-breaking; `FormView.type` enum unchanged.

  Refs objectstack-ai/objectstack#1890, ADR-0050

- 650bd1f: fix(forms/dashboard/related-list): four business-facing rendering fixes found while QA-ing a showcase workspace

  - **plugin-form / WizardForm**: a multi-step `object-form` with `formType: 'wizard'` posted an empty/partial body on submit, so the server rejected every required field. Two causes: (1) the footer Next/Create buttons bypassed the inner form and submitted the wizard's own (never-collected) `formData`; (2) the create-mode data-seeding effect re-ran on `dataSource`/`objectSchema` identity churn and reset `formData` to `{}` mid-wizard. Now the buttons submit the inner form natively (`<form id>` + `type="submit"`, which validates each step and collects values via `getValues()`), and the create seed is made idempotent.
  - **plugin-dashboard / DashboardRenderer**: chart widgets rendered as empty cards (recharts logged `width(-1) height(-1)`) because the positioned grid used `auto-rows-min`, collapsing any widget with no intrinsic height. The explicit-columns grid now uses `gridAutoRows: minmax(5rem, auto)` so spanned chart rows get a real height while tables can still grow.
  - **plugin-detail / RelatedList**: auto-derived related-list columns led with system audit fields (`created_at`, `updated_at`, …) for child objects without a name/title field, pushing business columns past the column cap. System audit fields are now sorted last.
  - **plugin-form / ObjectForm + WizardForm**: a successful create/update gave no feedback for metadata-only pages (which can't pass an `onSuccess` function). They now show a default `toast.success('Created'/'Saved')` when no `onSuccess` handler is supplied (guarded so a `submitHandler` host like MasterDetailForm never double-toasts).

- Updated dependencies [5976ba3]
- Updated dependencies [a00e16d]
- Updated dependencies [eaccefd]
- Updated dependencies [f7f325d]
- Updated dependencies [c12986e]
- Updated dependencies [71d7ce0]
- Updated dependencies [053c948]
- Updated dependencies [ddbe4a2]
- Updated dependencies [2d47e94]
- Updated dependencies [9049bbe]
- Updated dependencies [6c0c92c]
- Updated dependencies [cb2fdb1]
- Updated dependencies [c3749eb]
- Updated dependencies [6cfa330]
- Updated dependencies [ad8ade6]
- Updated dependencies [d54346c]
- Updated dependencies [5332639]
- Updated dependencies [3870c20]
- Updated dependencies [2eb3096]
- Updated dependencies [b88c560]
- Updated dependencies [bd398df]
- Updated dependencies [66ed3ad]
- Updated dependencies [c6445b6]
- Updated dependencies [80c133c]
- Updated dependencies [5e1b838]
- Updated dependencies [d16566f]
- Updated dependencies [90acb7f]
- Updated dependencies [7913390]
- Updated dependencies [514f426]
- Updated dependencies [1394e34]
- Updated dependencies [e95cc25]
- Updated dependencies [abe8ebc]
- Updated dependencies [300d755]
- Updated dependencies [bd8b054]
- Updated dependencies [4eb9cb6]
- Updated dependencies [7c239fd]
- Updated dependencies [858ad94]
- Updated dependencies [2270239]
- Updated dependencies [db8cd00]
- Updated dependencies [18728c1]
- Updated dependencies [8d1195d]
  - @object-ui/core@7.0.0
  - @object-ui/components@7.0.0
  - @object-ui/react@7.0.0
  - @object-ui/types@7.0.0
  - @object-ui/fields@7.0.0
  - @object-ui/permissions@7.0.0

## 6.2.3

### Patch Changes

- @object-ui/types@6.2.3
- @object-ui/core@6.2.3
- @object-ui/react@6.2.3
- @object-ui/components@6.2.3
- @object-ui/fields@6.2.3
- @object-ui/permissions@6.2.3

## 6.2.2

### Patch Changes

- Updated dependencies [a66f788]
  - @object-ui/react@6.2.2
  - @object-ui/components@6.2.2
  - @object-ui/fields@6.2.2
  - @object-ui/types@6.2.2
  - @object-ui/core@6.2.2
  - @object-ui/permissions@6.2.2

## 6.2.1

### Patch Changes

- @object-ui/types@6.2.1
- @object-ui/core@6.2.1
- @object-ui/react@6.2.1
- @object-ui/components@6.2.1
- @object-ui/fields@6.2.1
- @object-ui/permissions@6.2.1

## 6.2.0

### Patch Changes

- @object-ui/react@6.2.0
- @object-ui/components@6.2.0
- @object-ui/fields@6.2.0
- @object-ui/types@6.2.0
- @object-ui/core@6.2.0
- @object-ui/permissions@6.2.0

## 6.1.0

### Patch Changes

- Updated dependencies [991b62d]
  - @object-ui/core@6.1.0
  - @object-ui/types@6.1.0
  - @object-ui/components@6.1.0
  - @object-ui/fields@6.1.0
  - @object-ui/react@6.1.0
  - @object-ui/permissions@6.1.0

## 6.0.4

### Patch Changes

- @object-ui/types@6.0.4
- @object-ui/core@6.0.4
- @object-ui/react@6.0.4
- @object-ui/components@6.0.4
- @object-ui/fields@6.0.4
- @object-ui/permissions@6.0.4

## 6.0.3

### Patch Changes

- @object-ui/types@6.0.3
- @object-ui/core@6.0.3
- @object-ui/react@6.0.3
- @object-ui/components@6.0.3
- @object-ui/fields@6.0.3
- @object-ui/permissions@6.0.3

## 6.0.2

### Patch Changes

- @object-ui/types@6.0.2
- @object-ui/core@6.0.2
- @object-ui/react@6.0.2
- @object-ui/components@6.0.2
- @object-ui/fields@6.0.2
- @object-ui/permissions@6.0.2

## 6.0.1

### Patch Changes

- @object-ui/types@6.0.1
- @object-ui/core@6.0.1
- @object-ui/react@6.0.1
- @object-ui/components@6.0.1
- @object-ui/fields@6.0.1
- @object-ui/permissions@6.0.1

## 6.0.0

### Patch Changes

- @object-ui/types@6.0.0
- @object-ui/core@6.0.0
- @object-ui/react@6.0.0
- @object-ui/components@6.0.0
- @object-ui/fields@6.0.0
- @object-ui/permissions@6.0.0

## 5.4.2

### Patch Changes

- @object-ui/types@5.4.2
- @object-ui/core@5.4.2
- @object-ui/react@5.4.2
- @object-ui/components@5.4.2
- @object-ui/fields@5.4.2
- @object-ui/permissions@5.4.2

## 5.4.1

### Patch Changes

- @object-ui/types@5.4.1
- @object-ui/core@5.4.1
- @object-ui/react@5.4.1
- @object-ui/components@5.4.1
- @object-ui/fields@5.4.1
- @object-ui/permissions@5.4.1

## 5.4.0

### Patch Changes

- Updated dependencies [3a8c754]
  - @object-ui/types@5.4.0
  - @object-ui/components@5.4.0
  - @object-ui/core@5.4.0
  - @object-ui/fields@5.4.0
  - @object-ui/permissions@5.4.0
  - @object-ui/react@5.4.0

## 5.3.2

### Patch Changes

- @object-ui/types@5.3.2
- @object-ui/core@5.3.2
- @object-ui/react@5.3.2
- @object-ui/components@5.3.2
- @object-ui/fields@5.3.2
- @object-ui/permissions@5.3.2

## 5.3.1

### Patch Changes

- @object-ui/types@5.3.1
- @object-ui/core@5.3.1
- @object-ui/react@5.3.1
- @object-ui/components@5.3.1
- @object-ui/fields@5.3.1
- @object-ui/permissions@5.3.1

## 5.3.0

### Patch Changes

- @object-ui/types@5.3.0
- @object-ui/core@5.3.0
- @object-ui/react@5.3.0
- @object-ui/components@5.3.0
- @object-ui/fields@5.3.0
- @object-ui/permissions@5.3.0

## 5.2.1

### Patch Changes

- @object-ui/types@5.2.1
- @object-ui/core@5.2.1
- @object-ui/react@5.2.1
- @object-ui/components@5.2.1
- @object-ui/fields@5.2.1
- @object-ui/permissions@5.2.1

## 5.2.0

### Patch Changes

- Updated dependencies [de0c5e6]
- Updated dependencies [9997cae]
- Updated dependencies [b2d1704]
- Updated dependencies [6c3f018]
- Updated dependencies [d912a60]
- Updated dependencies [87bc8ff]
- Updated dependencies [3ebba63]
- Updated dependencies [e919433]
- Updated dependencies [a8d12ec]
- Updated dependencies [70b5570]
- Updated dependencies [aa063db]
- Updated dependencies [d9c3bae]
- Updated dependencies [d1442e3]
- Updated dependencies [7c7400a]
  - @object-ui/types@5.2.0
  - @object-ui/core@5.2.0
  - @object-ui/react@5.2.0
  - @object-ui/fields@5.2.0
  - @object-ui/components@5.2.0
  - @object-ui/permissions@5.2.0

## 5.1.1

### Patch Changes

- Updated dependencies [8955b9c]
  - @object-ui/components@5.1.1
  - @object-ui/fields@5.1.1
  - @object-ui/types@5.1.1
  - @object-ui/core@5.1.1
  - @object-ui/react@5.1.1
  - @object-ui/permissions@5.1.1

## 5.1.0

### Minor Changes

- c0b236f: Platform detail/form polish:
  - **Auto-section grouping**: When an object has no authored `views.form.sections`, the detail page now splits fields into a primary section and a collapsible "More details" section based on a field-type/name heuristic (textarea / markdown / description / notes / remarks). Eliminates the wall-of-fields layout on objects without explicit detail metadata.
  - **FormSection card chrome**: `FormSection` now accepts `showBorder`. Defaults to `true` for titled sections (Card wrapper) and `false` for untitled sections (flat). Same auto-default already applied to `DetailSection`.
  - **Origin breadcrumb**: Navigating from a list/kanban into a record now records the source view; the detail page shows a `← <view label>` back-link above the page header.
  - New i18n key `detail.sectionMoreDetails` (en + zh-CN).

### Patch Changes

- Updated dependencies [bd8447d]
- Updated dependencies [fbd5052]
- Updated dependencies [d51a577]
- Updated dependencies [d1ec6a2]
- Updated dependencies [cf30cc2]
- Updated dependencies [5b80cfd]
- Updated dependencies [d548d6b]
  - @object-ui/components@5.1.0
  - @object-ui/react@5.1.0
  - @object-ui/types@5.1.0
  - @object-ui/core@5.1.0
  - @object-ui/fields@5.1.0
  - @object-ui/permissions@5.1.0

## 5.0.2

### Patch Changes

- a311e22: Fix EmbeddableForm rendering no inputs on the public-form path. When the
  caller passes a `fields: string[]` list (e.g. the response from
  `GET /api/v1/forms/:slug`) the inner `ObjectForm` now receives a
  read-only wrapper of the data source — preserving `getObjectSchema()`
  so it can materialise widgets, while neutralising mutating ops so all
  backend writes still go through `EmbeddableForm.handleSubmit` (and its
  consent / honeypot / min-fill / redirect / payload-sanitisation gates).
  - @object-ui/components@5.0.2
  - @object-ui/fields@5.0.2
  - @object-ui/react@5.0.2
  - @object-ui/types@5.0.2
  - @object-ui/core@5.0.2
  - @object-ui/permissions@5.0.2

## 5.0.1

### Patch Changes

- @object-ui/types@5.0.1
- @object-ui/core@5.0.1
- @object-ui/react@5.0.1
- @object-ui/components@5.0.1
- @object-ui/fields@5.0.1
- @object-ui/permissions@5.0.1

## 5.0.0

### Patch Changes

- Updated dependencies [8930b15]
- Updated dependencies [95b6b21]
- Updated dependencies [ddb08a7]
- Updated dependencies [765d50f]
- Updated dependencies [927187a]
- Updated dependencies [bae8ba8]
- Updated dependencies [8435860]
- Updated dependencies [bb2ea48]
- Updated dependencies [b14fe09]
- Updated dependencies [a7bef6e]
- Updated dependencies [74962b0]
- Updated dependencies [3154334]
- Updated dependencies [fa4c2cb]
- Updated dependencies [7213027]
  - @object-ui/components@5.0.0
  - @object-ui/react@5.0.0
  - @object-ui/types@5.0.0
  - @object-ui/fields@5.0.0
  - @object-ui/core@5.0.0
  - @object-ui/permissions@5.0.0

## 4.8.0

### Patch Changes

- @object-ui/types@4.8.0
- @object-ui/core@4.8.0
- @object-ui/react@4.8.0
- @object-ui/components@4.8.0
- @object-ui/fields@4.8.0
- @object-ui/permissions@4.8.0

## 4.7.0

### Patch Changes

- @object-ui/types@4.7.0
- @object-ui/core@4.7.0
- @object-ui/react@4.7.0
- @object-ui/components@4.7.0
- @object-ui/fields@4.7.0
- @object-ui/permissions@4.7.0

## 4.6.0

### Patch Changes

- Updated dependencies [3ee436d]
  - @object-ui/components@4.6.0
  - @object-ui/fields@4.6.0
  - @object-ui/types@4.6.0
  - @object-ui/core@4.6.0
  - @object-ui/react@4.6.0
  - @object-ui/permissions@4.6.0

## 4.5.0

### Patch Changes

- 6b6afd1: ModalForm / SplitForm / WizardForm now honor field-level `visibleOn` (CEL
  expression on inline fields) and `visible_on` (object schema mirror) inside
  their section-mode rendering. Previously only flat-field forms via ObjectForm
  respected the expression; section-mode dropped it so conditional fields
  always rendered.
- Updated dependencies [ab5e281]
- Updated dependencies [d714e85]
- Updated dependencies [6b6afd1]
- Updated dependencies [aa7855f]
- Updated dependencies [170d89f]
  - @object-ui/types@4.5.0
  - @object-ui/fields@4.5.0
  - @object-ui/components@4.5.0
  - @object-ui/core@4.5.0
  - @object-ui/permissions@4.5.0
  - @object-ui/react@4.5.0

## 4.4.0

### Patch Changes

- Updated dependencies [63eb66d]
- Updated dependencies [2bd45af]
  - @object-ui/fields@4.4.0
  - @object-ui/components@4.4.0
  - @object-ui/types@4.4.0
  - @object-ui/core@4.4.0
  - @object-ui/react@4.4.0
  - @object-ui/permissions@4.4.0

## 4.3.1

### Patch Changes

- Updated dependencies [6b683c8]
  - @object-ui/components@4.3.1
  - @object-ui/fields@4.3.1
  - @object-ui/react@4.3.1
  - @object-ui/types@4.3.1
  - @object-ui/core@4.3.1
  - @object-ui/permissions@4.3.1

## 4.3.0

### Patch Changes

- Updated dependencies [4e7bc1b]
- Updated dependencies [8442c05]
  - @object-ui/components@4.3.0
  - @object-ui/fields@4.3.0
  - @object-ui/react@4.3.0
  - @object-ui/types@4.3.0
  - @object-ui/core@4.3.0

## 4.2.1

### Patch Changes

- @object-ui/types@4.2.1
- @object-ui/core@4.2.1
- @object-ui/react@4.2.1
- @object-ui/components@4.2.1
- @object-ui/fields@4.2.1

## 4.2.0

### Patch Changes

- @object-ui/components@4.2.0
- @object-ui/fields@4.2.0
- @object-ui/react@4.2.0
- @object-ui/types@4.2.0
- @object-ui/core@4.2.0

## 4.1.0

### Patch Changes

- @object-ui/types@4.1.0
- @object-ui/core@4.1.0
- @object-ui/react@4.1.0
- @object-ui/components@4.1.0
- @object-ui/fields@4.1.0

## 4.0.12

### Patch Changes

- @object-ui/types@4.0.12
- @object-ui/core@4.0.12
- @object-ui/react@4.0.12
- @object-ui/components@4.0.12
- @object-ui/fields@4.0.12

## 4.0.11

### Patch Changes

- @object-ui/components@4.0.11
- @object-ui/fields@4.0.11
- @object-ui/react@4.0.11
- @object-ui/types@4.0.11
- @object-ui/core@4.0.11

## 4.0.10

### Patch Changes

- @object-ui/types@4.0.10
- @object-ui/core@4.0.10
- @object-ui/react@4.0.10
- @object-ui/components@4.0.10
- @object-ui/fields@4.0.10

## 4.0.9

### Patch Changes

- @object-ui/types@4.0.9
- @object-ui/core@4.0.9
- @object-ui/react@4.0.9
- @object-ui/components@4.0.9
- @object-ui/fields@4.0.9

## 4.0.8

### Patch Changes

- @object-ui/components@4.0.8
- @object-ui/fields@4.0.8
- @object-ui/react@4.0.8
- @object-ui/types@4.0.8
- @object-ui/core@4.0.8

## 4.0.7

### Patch Changes

- Updated dependencies [7c9b85c]
  - @object-ui/core@4.0.7
  - @object-ui/react@4.0.7
  - @object-ui/components@4.0.7
  - @object-ui/fields@4.0.7
  - @object-ui/types@4.0.7

## 4.0.6

### Patch Changes

- 89ae109: Fix click navigation and required-FK form rendering

  - **plugin-grid**: ObjectGrid's `getSelectFields()` now always includes `id` in
    the SELECT projection. Previously, when a view configured `columns` without
    `id`, the SQL driver stripped it from results, and row-click handlers silently
    no-oped because `record.id` was undefined.
  - **plugin-form / fields**: Master-detail fields now render as a single-value
    lookup picker (`LookupField`) in create/edit forms instead of a one-to-many
    related-list widget. From the child-side, master-detail is the FK to the
    parent record and is typically NOT NULL — it must appear in forms. Prior
    behavior dropped it via the auto-layout exclusion list, which caused server
    errors like "NOT NULL constraint failed: contact.account" when users tried
    to create child records.

- Updated dependencies [89ae109]
- Updated dependencies [925051d]
- Updated dependencies [1b6dc64]
  - @object-ui/fields@4.0.6
  - @object-ui/components@4.0.6
  - @object-ui/types@4.0.6
  - @object-ui/core@4.0.6
  - @object-ui/react@4.0.6

## 4.0.5

### Patch Changes

- 1dc6061: fix(build): inline dynamic imports in library outputs

  Library `vite build --lib` outputs were emitting separate code-split chunks
  (`rolldown-runtime-*.js`, `LookupField-*.js`, etc.) when source files used
  `React.lazy()` / dynamic `import()`. When consumer apps re-bundled these
  multi-file dists, the library's per-chunk rolldown-runtime collided with the
  consumer's own runtime, causing "TypeError: i is not a function" at runtime
  when lazy components tried to register themselves (e.g. TextField in
  `@object-ui/fields` after 4.0.4).

  Adding `output.inlineDynamicImports: true` to all `@object-ui/*` library vite
  configs forces a single `dist/index.js` per package, which lets consumer
  bundlers handle the library as an opaque ESM module without identifier
  mismatches across chunks.

  Affected packages: components, fields, layout, plugin-aggrid, plugin-ai,
  plugin-calendar, plugin-charts, plugin-chatbot, plugin-dashboard,
  plugin-designer, plugin-detail, plugin-editor, plugin-form, plugin-gantt,
  plugin-grid, plugin-kanban, plugin-list, plugin-map, plugin-markdown,
  plugin-report, plugin-timeline, plugin-view, plugin-workflow.

- Updated dependencies [1dc6061]
  - @object-ui/components@4.0.5
  - @object-ui/fields@4.0.5
  - @object-ui/types@4.0.5
  - @object-ui/core@4.0.5
  - @object-ui/react@4.0.5

## 4.0.4

### Patch Changes

- d2b6ece: fix: externalize all bare imports in library builds

  Library builds (vite lib mode) now externalize every non-relative import instead of bundling third-party CJS dependencies into the published dist. This avoids inlined `require("react")` / `require("react-dom")` calls that cause `Calling \`require\` for "react" in an environment that doesn't expose the \`require\` function` runtime errors when consumer apps re-bundle the published dist.

  Specifically fixes:

  - `@object-ui/plugin-dashboard` no longer inlines `react-grid-layout` (and its transitive `react-draggable` / `react-resizable` CJS bundles). `react-grid-layout` is now declared as a peer dependency so consumers install a single ESM-friendly copy.
  - `@object-ui/components`, `@object-ui/plugin-calendar`, `@object-ui/plugin-charts`, `@object-ui/plugin-designer` no longer inline `react-i18next` / `i18next` / `use-sync-external-store` CJS shims.
  - All plugin packages now use a unified `external: (id) => !/^[./]/.test(id) && !id.startsWith(__dirname)` rule, ensuring future additions of CJS deps are automatically externalized.

- Updated dependencies [d2b6ece]
  - @object-ui/components@4.0.4
  - @object-ui/fields@4.0.4
  - @object-ui/types@4.0.4
  - @object-ui/core@4.0.4
  - @object-ui/react@4.0.4

## 4.0.3

### Patch Changes

- 4be43e2: **Page-mode record forms (`editMode: 'page'`).** New per-object metadata flag that opts a record's create/edit form into a dedicated full-screen route (`/apps/:appName/:objectName/new`, `/apps/:appName/:objectName/record/:recordId/edit`). Two new declarative actions `navigate_create` and `navigate_edit` open these routes from JSON action buttons. Default modal behavior is preserved for objects that do not set `editMode`.

  **`@object-ui/plugin-list` & `@object-ui/plugin-detail`: `ComponentRegistry` singleton fix.** Both plugins' Vite configs now mark all `@object-ui/*` packages as external so each plugin no longer bundles its own private copy of `@object-ui/core`. Cross-plugin component lookups now resolve correctly from the same singleton registry. `plugin-list` dist shrank from multi-MB to 67 kB (gzip 16 kB); `plugin-detail` to 124 kB (gzip 28 kB).

  **`@object-ui/app-shell` `CreateViewDialog` churn fix.** `existingSet` is now memoised on the joined string key of `existingLabels` rather than the raw array reference, preventing the name-suggest `useEffect` from re-firing on every parent render.

  **CI fixes.** `ReportViewer` conditional-formatting test now accepts both `rgb(...)` and hex color representations. `ObjectView` i18n mocks rewritten to mirror the real hook shapes (`useObjectTranslation`, `useObjectLabel`).

- Updated dependencies [4be43e2]
  - @object-ui/types@4.0.3
  - @object-ui/core@4.0.3
  - @object-ui/react@4.0.3
  - @object-ui/components@4.0.3
  - @object-ui/fields@4.0.3

## 4.0.1

### Patch Changes

- @object-ui/types@4.0.1
- @object-ui/core@4.0.1
- @object-ui/react@4.0.1
- @object-ui/components@4.0.1
- @object-ui/fields@4.0.1

## 4.0.0

### Patch Changes

- Updated dependencies
  - @object-ui/types@4.0.0
  - @object-ui/components@4.0.0
  - @object-ui/core@4.0.0
  - @object-ui/fields@4.0.0
  - @object-ui/react@4.0.0

## 3.4.0

### Patch Changes

- de881ef: Mobile UX round 3 — Form: sticky save bar, fullscreen long-text editor, and auto-stepper for long forms on small viewports.

  **`@object-ui/types`** — `ObjectFormSchema.mobile` (new) lets a single form opt into all three behaviours:

  ```ts
  {
    type: 'object-form',
    objectName: 'leads',
    mode: 'create',
    mobile: {
      stickyActions: true,        // pin Submit/Cancel to bottom on phones
      stepper: 'auto',            // long forms render one field per step
      stepperMinFields: 8,        // …but only past this many fields
      stepperFieldsPerStep: 1,    // … (default 1)
      fullscreenLongText: true,   // textarea fields get an "expand" affordance
    },
  }
  ```

  `FormSchema.mobileStickyActions` (new) is the lower-level escape hatch — applied automatically when `mobile.stickyActions` is set on `ObjectFormSchema`.

  **`@object-ui/plugin-form`** — `ObjectForm` now:

  - propagates `mobile.fullscreenLongText` to every textarea/markdown/html field as `mobile_fullscreen: true`,
  - sets `mobileStickyActions` on the inner form schema and adds `pb-20` padding so content isn't covered by the fixed bar,
  - when `mobile.stepper === true` (or `'auto'` + `useIsMobile()` + > `stepperMinFields` fields), routes the flat field list through the existing `WizardForm` with synthetic single-field "steps" — keeping per-step validation and the existing `Next`/`Back`/`Submit` flow.

  **`@object-ui/components`** — the registered `form` renderer adds:

  - a `mobileStickyActions` opt-in that turns the action row into a `position: sticky; bottom: 0` bar on small viewports, and
  - an inline `FullscreenTextarea` wrapper used when no field-package widget is registered, providing the same expand-button + edit-dialog UX so the feature works even in lighter setups.

  **`@object-ui/fields`** — `TextAreaField` ships the actual fullscreen UX: a top-right `Maximize2` button opens a near-fullscreen `Dialog` containing a full-height `Textarea` with a draft-then-commit save model (Cancel reverts).

  All three behaviours are off by default — existing forms render unchanged.

- Updated dependencies [a2d7023]
- Updated dependencies [f1ca238]
- Updated dependencies [de881ef]
  - @object-ui/components@3.4.0
  - @object-ui/fields@3.4.0
  - @object-ui/types@3.4.0
  - @object-ui/core@3.4.0
  - @object-ui/react@3.4.0

## 3.3.2

### Patch Changes

- @object-ui/types@3.3.2
- @object-ui/core@3.3.2
- @object-ui/react@3.3.2
- @object-ui/components@3.3.2
- @object-ui/fields@3.3.2

## 3.3.1

### Patch Changes

- Updated dependencies [b429568]
  - @object-ui/components@3.3.1
  - @object-ui/fields@3.3.1
  - @object-ui/types@3.3.1
  - @object-ui/core@3.3.1
  - @object-ui/react@3.3.1

## 3.3.0

### Patch Changes

- @object-ui/types@3.3.0
- @object-ui/core@3.3.0
- @object-ui/react@3.3.0
- @object-ui/components@3.3.0
- @object-ui/fields@3.3.0

## 3.2.0

### Patch Changes

- @object-ui/types@3.2.0
- @object-ui/core@3.2.0
- @object-ui/react@3.2.0
- @object-ui/components@3.2.0
- @object-ui/fields@3.2.0

## 3.1.5

### Patch Changes

- @object-ui/react@3.1.5
- @object-ui/components@3.1.5
- @object-ui/fields@3.1.5
- @object-ui/types@3.1.5
- @object-ui/core@3.1.5

## 3.1.4

### Patch Changes

- @object-ui/types@3.1.4
- @object-ui/core@3.1.4
- @object-ui/react@3.1.4
- @object-ui/components@3.1.4
- @object-ui/fields@3.1.4

## 3.1.3

### Patch Changes

- @object-ui/types@3.1.3
- @object-ui/core@3.1.3
- @object-ui/react@3.1.3
- @object-ui/components@3.1.3
- @object-ui/fields@3.1.3

## 3.1.2

### Patch Changes

- @object-ui/types@3.1.2
- @object-ui/core@3.1.2
- @object-ui/react@3.1.2
- @object-ui/components@3.1.2
- @object-ui/fields@3.1.2

## 3.1.1

### Patch Changes

- Updated dependencies
  - @object-ui/types@3.1.1
  - @object-ui/components@3.1.1
  - @object-ui/core@3.1.1
  - @object-ui/fields@3.1.1
  - @object-ui/react@3.1.1

## 3.0.3

### Patch Changes

- @object-ui/types@3.0.3
- @object-ui/core@3.0.3
- @object-ui/react@3.0.3
- @object-ui/components@3.0.3
- @object-ui/fields@3.0.3

## 3.0.2

### Patch Changes

- @object-ui/types@3.0.2
- @object-ui/core@3.0.2
- @object-ui/react@3.0.2
- @object-ui/components@3.0.2
- @object-ui/fields@3.0.2

## 3.0.1

### Patch Changes

- Updated dependencies [adf2cc0]
  - @object-ui/react@3.0.1
  - @object-ui/components@3.0.1
  - @object-ui/fields@3.0.1
  - @object-ui/types@3.0.1
  - @object-ui/core@3.0.1

## 3.0.0

### Minor Changes

- 87979c3: Upgrade to @objectstack v3.0.0 and console bundle optimization
  - Upgraded all @objectstack/\* packages from ^2.0.7 to ^3.0.0
  - Breaking change migrations: Hub → Cloud namespace, definePlugin removed, PaginatedResult.value → .records, PaginatedResult.count → .total, client.meta.getObject() → client.meta.getItem()
  - Console bundle optimization: split monolithic 3.7 MB chunk into 17 granular cacheable chunks (95% main entry reduction)
  - Added gzip + brotli pre-compression via vite-plugin-compression2
  - Lazy MSW loading for build:server (~150 KB gzip saved)
  - Added bundle analysis with rollup-plugin-visualizer

### Patch Changes

- Updated dependencies [87979c3]
  - @object-ui/types@3.0.0
  - @object-ui/core@3.0.0
  - @object-ui/react@3.0.0
  - @object-ui/components@3.0.0
  - @object-ui/fields@3.0.0

## 2.0.0

### Major Changes

- b859617: Release v1.0.0 — unify all package versions to 1.0.0

### Patch Changes

- Updated dependencies [b859617]
  - @object-ui/types@2.0.0
  - @object-ui/core@2.0.0
  - @object-ui/react@2.0.0
  - @object-ui/components@2.0.0
  - @object-ui/fields@2.0.0

## 0.3.1

### Patch Changes

- Maintenance release - Documentation and build improvements
- Updated dependencies
  - @object-ui/types@0.3.1
  - @object-ui/core@0.3.1
  - @object-ui/react@0.3.1
  - @object-ui/components@0.3.1
  - @object-ui/fields@0.3.1
