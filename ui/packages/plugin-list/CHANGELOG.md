# @object-ui/plugin-list

## 19.1.0

### Minor Changes

- eff7a8b: feat(spec,lint): a view's filter can compare two fields of the record
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  Skills-docs: follow-up #44628
  
  A filter rule's `value` can name another stored field of the same record, so a list shows the records where the two differ in the way the rule says. The query engine already compares two columns; the rule had no way to ask for it, and an app kept a third field in step by an automation instead.
  
  ```ts
  // more is left to deliver than is already on order
  filter: [{ field: 'left_to_deliver', operator: 'greater_than', value: { $field: 'on_order' } }]
  ```
  
  - **`@objectstack/spec`.** Accepted with `equals`, `not_equals`, `greater_than`, `less_than`, `greater_than_or_equal`, `less_than_or_equal`, `before` and `after`, wherever a view filter rule is written: a list view's `filter`, an any-of group, a preset tab, a page block's filter. A view of an AI solution blueprint (`BlueprintView.filters`) is the exception and refuses it. A page filter stored in the old condition form that compares two fields is now rewritten into this rule by the protocol 18 conversion, with the same meaning; it used to be left as stored and reported. The name is a bare field name; a dotted path, a list of fields and `addDays` are refused with a sentence of their own. New exports: `ViewFilterFieldReferenceSchema`, `ViewFilterFieldReference`, `VIEW_FILTER_FIELD_COMPARISON_OPERATORS` and `isViewFilterFieldReference`.
  - **`@objectstack/lint`.** The named field is judged like every filter field (`list-view-field-unknown`, `page-field-unknown`). `filter-field-comparison-refused` (error) refuses two fields the query engine cannot compare (a number with a text, a formula on either side), two amounts that are not in one currency and two quantities that are not in one unit: the comparison converts nothing. For an amount or a quantity kept in each record's own currency or unit, the hint names `currencyConfig.homeAmount` or `unitConfig.baseQuantity`; for two fixed codes, or a fixed currency against the organization's, it says to declare both the same way or to store one side converted.
  - **`@objectstack/metadata-protocol`.** A preset tab that names a second field the object lacks is reported on the served view. A field removal or type change names the filter rules that compare the field with another; on a type change such an entry of `stillShownBy` carries no `operator`, because the pair is what stops comparing.
  - **`@object-ui/core`.** A list held in memory no longer matches an ordering between two fields when either is empty, as the server answers (`null` used to count as 0). A filter that names a field of a disabled package as its second field is left out of the read, as one that names it first already was.
  - **`@object-ui/components`, `@object-ui/plugin-list`.** The filter bar's pickers read such a value as nothing picked. An amount kept in each record's own currency gets no "currency is" condition beside such a rule.
  - **`@object-ui/app-shell`.** A filter read from a link, from the list's draft or from a personal view is judged by the second field too, as it already was by the first.
  
  A record where either field is empty never matches an ordering, so give a number that starts empty a default of 0. A user who may not read either field is refused the list, as with any filter. The Console's filter panel shows such a rule and does not offer to write one. Nothing that was accepted before is refused, and nothing needs migrating.

### Patch Changes

- 02487c5: fix(ui): views whose filter, sort or date binding names a field a disabled package withholds load their records
  
  Clause-②: yes
  Metadata-protocol: none
  
  When a package that adds a field to an object is disabled, the served object leaves the field out and lists it under `_withheldFields`, and the data API refuses any read that names it (`400 INVALID_FIELD`). A view saved while the package was on can still name that field. Before, such a view failed: a calendar whose filter, sort or start date named the field showed an error instead of events, and a standalone kanban, gallery, gantt, timeline, map or grid whose authored filter or sort named it showed no records; a grid's export failed the same way.
  
  Each of these views now reads its records without the comparisons and sort entries that name a withheld field, and keeps the rest of its filter and sort. A calendar whose start or end date field is withheld reads without a date window on that field, and a calendar that opens on its first or next record (`initialDate: first_record` / `next_record`) opens on today when its start date field is withheld. A list view whose kanban lane, calendar, gallery, timeline, gantt or map binding names a withheld field says so in its notice line, as it already did for the filter and sort. A gantt search leaves the withheld field out of its search fields; when every search field it names is withheld, it sends the term without search fields, so the server searches its default fields. A kanban asked to page its lanes whose lane field is withheld reads its records in one query instead of one query per lane. The view's saved definition is not changed: enabling the package again brings the field back into every read.
  
  `@object-ui/core` exports the helpers the views share: `withoutWithheldFilterFields`, `withoutWithheldSort`, `omitFilterFieldsNamed` and `viewBindingFieldRefs`. No prop or metadata changed. Nothing to migrate.
- 3625b39: fix(lint)!: refuse a kanban or gallery list view grouped by a dotted path
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: follow-up owed — skills/objectstack-ui/rules/list-views.md
  
  <!-- adr-0087: registered publish-refuses-kanban-gallery-grouping-by-a-dotted-path -->
  
  `list-view-field-dotted` now also judges a `kanban` list view's first grouping level (its swimlane) and every grouping level of a `gallery` list view, in `os validate` / `build` and at the runtime publish gate. Both views read the grouping name as a flat key of each fetched record, so a dotted name such as `account.name` dropped every card into one "Uncategorized" swimlane or one "(empty)" group, with no warning. A grid of the same grouping was already refused (#38654); the three kinds now agree. Group by the lookup itself (`account`) instead.
  
  A grouping name with an empty head (`.name`) is now refused on a grid too, as the engine already refused it.
  
  A gallery grouped by a lookup now names each group by the referenced record (and keys it by the record's id) instead of drawing one "[object Object]" group.
- adff987: feat(spec): more zod-free `data` helpers on `@objectstack/spec/browser-safe`; the console reads its `data` helpers there
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **New on `@objectstack/spec/browser-safe`.** `emptyGroupValueFor`, `CONTROLLED_BY_PARENT_MASTER_INVALID`, `controlledByParentMasterOf`, `provisionPrimary`, `EXTENSION_FIELD_SUFFIX`, `readFieldGroupMembership`, `isVirtualSearchField`, `PLAIN_TEXT_READING_OF_TYPE`, `fieldValuePlainText`, `htmlToPlainText` and `markdownToPlainText`, with their parameter and result types. Each is the same object `@objectstack/spec/data` serves, and the entry's built graph still links no `zod`.
  - **`isAggregateCompatibleWithFieldType`** builds its "every field type" rows from `FIELD_TYPES`, the array `FieldType` is built from, instead of `FieldType.options`, so its module no longer imports the field schema. The rows list the same types. It is still served from `@objectstack/spec/data` only for now.
  - **The console** reads those helpers, and the ones the entry already served, from `@objectstack/spec/browser-safe` wherever a first-load module imported them from `@objectstack/spec/data`. The field type lists in the picklist binding, the object field editor and `ACTION_PARAM_FIELD_TYPES` come from `FIELD_TYPES`; `ACTION_PARAM_FIELD_TYPES` is now that array itself, with the same members, and keeps its published type `ActionParamFieldType[]`.
  - No schema, parse, accepted value, default or refusal text changes.
- d4ff527: perf(ui): the console's first load reads the `system` and `kernel` names and the client's value imports through `@objectstack/spec/browser-safe`
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **`system/i18n-resolver.ts` is zod-free.** Its page-component walk now reads `PAGE_COMPONENT_SLOT_POSITIONS`, a frozen list in the new `ui/page-component-slot-positions.ts` that a test pins equal to `pageComponentSlotPositions()` (the zod derivation stays the authority; `conversions/walk.ts` reads the same list). The resolver's first-load names (`translateFlow`, `resolveMetadataFormLabels`, `resolveBundleLocale`, `resolveLocaleAmong`, `resolveFlowApprovalStepLabel`, `resolveFlowScreenFieldOptions`, `FLOW_SCREEN_FIELD_COPY_KEYS`, `TRANSLATABLE_METADATA_TYPES`, with the `FlowScreenFieldLike` and `FlowScreenFieldOptionLike` types) are re-exported on `./browser-safe`.
  - **Kernel names on `./browser-safe`:** the address grammar (`ENVIRONMENT_ADDRESS_SEGMENT`, `NAMESPACE_PATTERN`, `NAMESPACE_POSITION_LITERALS`), `customizationNamespace`, `isOverridableMetadataType`, `FIELD_SUMMARY_WITHOUT_OPERATIONS`, `checkFieldCompleteness`, `listMetadataCreateSeedTypes`, and three new zod-free names: `isManifestPackageId` (the manifest `id` pattern as a predicate, pinned to `ManifestSchema.shape.id` over a corpus), and `METADATA_PROTECTION_FIELD_KEYS` / `OVERRIDE_DECLARATION_FIELD_KEYS` (frozen key lists, each pinned equal to its zod shape's keys).
  - **`WELL_KNOWN_CAPABILITY_KEYS`** now lives in the zod-free `api/well-known-capability-keys.ts` (pinned to `WellKnownCapabilitiesSchema.shape`); `./api` re-exports the same object, and `./browser-safe` serves it too.
  - **`@objectstack/client`** takes its spec values (`isFilterAST`, `WELL_KNOWN_CAPABILITY_KEYS`, the address grammar, the data-event type lists) from `./browser-safe`; its other spec imports are `import type`. The realtime event schemas stay a static `./api` import for now.
  - **ui:** first-load readers of `./system` and `./kernel` take those values from `./browser-safe`. The override-declaration parse in the Studio loads `OverrideDeclarationSchema` on demand, so `overrideDraftBody` and the in-place metadata save body are now async (every caller awaits them).
  - No schema, parse, accepted value, default or refusal text changes.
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
- 465d011: fix(plugin-sharing): the "In a queue" filter list is worked out from assignment rules only, so `/auth/me/permissions` no longer reads every object that can hold queued records
  
  Clause-②: no
  Metadata-protocol: none
  
  `GET /api/v1/auth/me/permissions` carries `objectsUsingQueues`: the objects on which the Console's list toolbar offers the **In a queue** toggle. The Console's first screen waits on this response. It used to name an object when an active assignment rule routes its new records into a queue, or when a record of the object sits in a queue now. The second half cost one query per object that has the platform `queue` column, eight at a time. An organization with queues and 80 such objects paid about 80 extra queries and 10 extra store rounds on every Console load.
  
  The answer now comes from assignment rules only: the organization's own `sys_assignment_rule` rows, and the declared rules the activation ledger leaves on. The two reads it makes run side by side, in one store round, however many objects the stack has.
  
  What changes for users: an object that no assignment rule routes into a queue, and whose records are only moved into a queue by hand, no longer shows the **In a queue** toggle. To get it back, add an active assignment rule that routes the object's records into a queue. The response keeps the same keys and types. `hasAnyQueue` is unchanged.
  
  `@objectstack/spec`: the description of `MePermissionsAuthenticatedResponseSchema.objectsUsingQueues` and the `IOwnershipQueueService.objectsUsingQueues` contract text now state the rules-only answer. No schema shape changes.
  
  `@object-ui/permissions` and `@object-ui/plugin-list`: the doc comments on `PermissionContextValue.objectsUsingQueues` and on the exported `objectUsesQueues` now state the rules-only answer. `@objectstack/plugin-hono-server`: the comment on the `/auth/me/permissions` route states it too. `@objectstack/verify`: its end-to-end test pins that an object whose records are only moved into a queue by hand is not named. No code path changes in these four packages.
- a9f5739: feat(console): a person who may delete only their own records is offered Delete on them
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A permission set that grants `allowDeleteOwn` and not `allowDelete` let its holders delete the records they own, and the Console showed them no Delete. It shows it now, on those records and on no other:
  
  - **The record page** offers Delete on a record the person owns, as before with the server's own answer for that record. The delete goes to the recycle bin and the message offers Undo to a person who may restore what they deleted.
  - **A list and a related list** offer it in the menu of the person's own rows. The list asks the server for the owner of each row even where no column shows it.
  - **The bulk Delete** acts on the person's own records among the selected ones, and says before it runs how many are not theirs and will be skipped; where none is theirs it says only that and cannot be run. Over "select all matching" it stays in the bar, off, with the reason. The tooltip that gives the reason of any action that is off now wraps, where a long one was cut off in that bar.
  
  Two repairs that also reach a person with `allowDelete`: Undo on a record page brings the page back with its Edit and Delete, where both stayed away until a reload; and the dialog of a bulk Delete that skips records is titled and run by "Delete" in the reader's language, not by the English word and "Run", and says "2 records will be deleted." with what is skipped under the list of records.
  
  Which records offer Delete does not change for a person with `allowDelete`. No Delete comes from this grant on a detail object that its master controls, or on an object whose records have no `owner_id`.
  
  For developers: `@object-ui/core` exports `ownRowDeleteOf`, `deletesOwnRowsOnly` and `ownRowDeleteField`, the one answer all of these read. `data-table` reads a host-supplied `isRowDeletable(row)`, which can only take the row Delete away. It is a function and so has no form in metadata: a `data-table` node that authors `isRowDeletable` is now refused by that name, where the key was ignored before. The sentences are the new keys `grid.bulk.skippedNotOwned`, `grid.bulk.confirmDelete` and `grid.bulk.deleteNotOverAll`, in all eleven languages.
- c0f588e: fix(plugin-list): a gallery grouped by a lookup names each group by the target's nameField, and an address or other structured cell is no longer an empty group
  
  Clause-②: no
  Metadata-protocol: none
  
  A gallery view grouped by a lookup now reads the referenced object's definition and names each group the way the lookup's own cell, the kanban swimlanes and the grouped grid name it: the lookup's `displayField`, then the target object's declared `nameField`. Before, a target that names its records by a field outside the usual name keys (`code`, say) showed the record id as the group heading.
  
  Only a reference field's cell is grouped as a referenced record now. A structured value of another field type, such as an address, used to fold every card into the "(empty)" group; it now groups by its value and the heading draws it with the field's own display (an address reads `1 Main St, Springfield`). Cards with no value still group under "(empty)".
- c678858: fix(ui): a standalone view says when it leaves out a filter or sort on a field a disabled package withholds
  
  Clause-②: yes
  Metadata-protocol: none
  
  While a package that adds a field to an object is disabled, a view reads its records without the filter comparisons and sort entries that name that field, because the data API refuses the name. A list view already says so in a notice line above its records. A kanban, calendar, gallery, gantt, timeline, map or grid placed on its own (a page or dashboard element) left them out silently, so it showed more records than its filter selects, or in a different order, and nothing on screen said why.
  
  Each of these views now draws the list view's notice line, in the same words, naming the fields its own read left out; a kanban also names a lane field it cannot page on. The line is not drawn when the package is enabled, and not drawn by a view whose records come from a list view, which draws its own. What the view reads is unchanged.
  
  `@object-ui/core` exports `withheldNamesLeftOut` (the withheld names a read leaves out of a filter, sort and other references) and `NO_WITHHELD_NAMES_LEFT_OUT`; `@object-ui/components` exports `WithheldFieldsNotice`. No prop or metadata changed. Nothing to migrate.
- d6ea164: feat(console): members delete their own tasks and notes through the owner's delete doors
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A member holds no delete permission on tasks and notes, so the console offered them no Delete on a task or note they wrote. It now offers Delete on the member's own tasks and notes and sends it to the owner's delete door, `DELETE /api/v1/work/tasks/:id` or `/api/v1/work/notes/:id`. This applies to the record page's menu, a list row's menu and the list's selection. Another member's row still offers no Delete, and the door refuses it if it is asked anyway. A caller who has the delete permission deletes through the data door as before, and so does everyone on any other object. The confirmation says the delete cannot be undone, which is true: these rows never enter the recycle bin.
  
  What is added, with nothing existing removed or re-typed:
  
  - `@objectstack/client`: `client.work.tasks.delete(id)` and `client.work.notes.delete(id)`. Each resolves to `{ id, deleted: true }`. A refusal rejects with the door's `code` and `httpStatus`: `PERMISSION_DENIED` / 403 for another member's row, and `RECORD_NOT_FOUND` / 404 for a row the caller cannot read. The `WorkApi`, `WorkOwnRowDoor` and `WorkRowDeleteResult` types are exported.
  - `@object-ui/core`: the affordance-to-grant map adds the rows `recordDeleteOwn`, `rowDeleteOwn` and `listBulkDeleteOwn`, each asked of the create grant. It also adds `OWN_ROW_DELETE_DOORS`, `resolveOwnRowDelete` and `ownsOwnRowDoorRow`. `recordDelete.run` takes an optional `deleteOwn` dependency, which sends every row of the request through the door.
  - `@object-ui/app-shell`, `@object-ui/plugin-grid` and `@object-ui/plugin-list` read these rows; their public exports do not change.
- d606018: fix(ui): a kanban keeps its lane totals, and standalone views name every field they leave out, while a package whose field they use is disabled
  
  Clause-②: no
  Metadata-protocol: none
  
  While a package that adds a field to an object is disabled, the data API refuses any read that names the field. A kanban placed on its own (a page or dashboard element) asked its lane totals and swimlane counts with its full filter, so when the filter named such a field those reads were refused and the lanes showed no totals. They now leave that comparison out, as the board's own record read already does, and a board whose lane field is withheld asks for no lane totals.
  
  The notice line a standalone kanban, calendar, gallery, gantt, timeline or map draws now also names a withheld field the view itself is bound to (a calendar's or timeline's start date, a map coordinate, a gallery cover, a kanban's card fields and similar), and a gantt or grid names a withheld field in its `searchableFields`, as the list view's notice already does. The view's saved definition is not changed: enabling the package again brings everything back.
  
  No prop or metadata changed. Nothing to migrate.
- 7006365: Clause-②: no
  Metadata-protocol: none
  
  A list's phone card now shows the name of a person or record in its body lines and title when the view shows no column for that field. The card reads the object's highlight fields and its name field whether or not a column shows them, but the list only asked the server to resolve the references among its shown columns, so a task's assignee on the "Assigned to Me" list read as a raw user id with the unresolved marker. Both the list's fetch and the grid's own fetch now resolve those fields as well. A reference the reader is not allowed to see still shows the restricted face, not the id.
- 92bdd8e: fix(ui): a grouped list sends no flat row query, and reads the comment counts once per page of groups
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A list view grouped by a field asks the server for its groups and for one page of rows per open group. It sent two more kinds of request that nothing on screen needed. `ListView` first sent the flat query of the same view and mounted the grid only after that answered, then drew none of its rows. And the comment dots asked for the counts again each time one more group's rows arrived. With five groups that answer at different times, the list now sends the group query, five row pages and one comment-count read. The row pages and the group query are unchanged, and so is every request of an ungrouped list and of a board.
  
  `ListView` now takes its empty state, its error panel and its busy marks for such a list from the grid's own answer. The toolbar's Refresh and `refreshTrigger` now ask the groups and their rows again; before, they repeated only the flat query, so a grouped list did not change. The csv / json file the list writes itself, over a data source with no `exportDownload`, reads its rows when the reader exports.
  
  `ObjectGrid` gains the optional runtime prop `hostedFetch` for a host that leaves the fetch to the grid: a refresh signal, and a callback that tells how the load stands. `onRowGroupsChange` is now called once every open group's page has answered, instead of once per group. Nothing to migrate.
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
- fdbdb4a: fix(plugin-list): the counts in a list's filter dropdown cover the whole filtered set, not the loaded page
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  With `userFilters.fields[].showCount`, each option's count was taken from the rows on screen. With 8 open and 4 shut records and a page size of 5, the dropdown said Open 3, Shut 2. It now says Open 8, Shut 4.
  
  - **Where the number comes from.** Each counted field asks the data source for one grouped count (`queryGroupHeaders`) under the filter and search the list itself sends, leaving out the field's own choice. A field without `showCount` asks nothing. A page turn or a sort asks nothing again; a filter change, a refresh or a write to the object does.
  - **When there is no count.** While the counts load, when the read is refused or fails or its answer is cut, over a data source without `queryGroupHeaders`, and on a multi-value field, the options are listed with no number. No number is ever shown for part of the set.
  - **`UserFilters` used on its own.** `UserFiltersProps` gains the optional `optionCounts`: counts by field name, then by option value. `data` is now read as every row the filters choose from, before any of them applies. A host that passes one page of rows there should pass `optionCounts` instead.
- b2322c1: Four small faults of a list, from the 19.1.0 release check (#42846).
  
  - The footer of a `progress` column reads as its cells do: a sum, average, minimum or maximum has its percent sign ("Avg: 47%"), on a page and over the whole set.
  - A filter on a yes/no field that holds a value which is neither, such as `maybe`, is shown as it was written, on its chip and in the filter panel. The chip said "No", and the panel drew the row as unfilled.
  - The question before deleting the view a list opens on says so, and names the view the list opens on instead for everyone who has not pinned another. Nothing is made the default. The new sentence is `console.objectView.deleteDefaultViewConfirm`, in every language pack.
  - "Add view" says that the new view takes the open view's own filter and sort: the box "Include the current filters and sort" is offered for them too, on by default, not only for unsaved ones. With the box off the new view has neither, and a quick filter that the open view turns on by itself starts off.
  
  Clause-②: yes (widening)
  Metadata-protocol: none
- 1395075: fix(ui): the metric drill and the list's filter tags read a bare day as the organization's day
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Metric drill.** Opening the records behind a number that compares with an earlier period listed its date range twice in the filter bar when the range is on a date-time field and the organization is not on UTC. The two forms of the range are now compared in the organization's time zone, so it is listed once. The records do not change.
  - **Filter tags.** A bare day on a date-time field was shown as its midnight, so a range that ends with the whole of December 24 read "≤ Dec 24, 2026, 12:00 AM". The tag now shows the day, "≤ Dec 24, 2026". Under equals, not equals, in and not in, the server compares a bare day with midnight UTC, and the tag now shows that moment in the display time zone.
- aef95d2: fix(ui): kanban swimlanes and gallery sections draw a grouping level's own heading and empty-group word
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A `grouping.fields[]` entry's `label` and `nullLabel` were drawn by the grid only. A kanban now draws `label` beside each swimlane's title and `nullLabel` as the title of the swimlane of cards with no value, and a gallery draws both in its section headers, each level its own. Both take a string or an inline locale map. For example `{ field: 'client_id', label: 'OAuth client', nullLabel: 'No client' }`. A view that sets neither key looks as it did: the value alone, "Uncategorized" on a kanban and "(empty)" in a gallery. The groups, their order and their counts do not change.
  
  `@object-ui/core` exports the resolver the three surfaces share: `groupingLevelLabel`, `groupingLevelEmptyLabel`, `groupingLevelOf` and the type `GroupingLevelText`.
- 0358dd3: fix(ui): a time typed in a list filter is the time the page shows
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A filter on a date-time field stored the clock a person typed with no time zone, and the server reads such a text as UTC. In a Shanghai workspace a filter from 12:30 AM started at 8:30 AM, so the list missed rows of the typed range and showed rows outside it. The filter then named a third time, read on the browser's clock.
  
  - **New filters.** The filter panel and the advanced filter store the instant of the time typed, in the workspace's time zone. The list, its record pages and the filter now name one time.
  - **Saved filters.** A filter saved with no zone is sent exactly as it was saved and returns the same rows. It now shows the time the server has always used for it, in the workspace's zone, so its text can change. Enter the time again to filter by the time you meant.
  - **Changing the field of a filter row.** A date-time value moved to a date field becomes the day it was shown on.
  
  `@object-ui/core` exports `zonelessDateTimeAsUtc`: it reads a date-time text that has no zone as UTC, the way the server does, and hands every other value back.
- 5dc4db3: fix(ui): both ends of a custom range fit the list filter panel
  
  Clause-②: no
  Metadata-protocol: none
  
  In the filter panel of a list, the second input of a custom date-time range ran past the panel's edge on a desktop and was cut off on a phone. On a desktop a date range ran past it too. The two inputs now share a line only when both fit; otherwise each takes a line of its own. A time range, and a date range on a phone, look as before.
- 8337d07: Clause-②: yes (widening)
  Metadata-protocol: none
  
  User filters saved without a control style now show in the list. A view that names filter fields and leaves the control style empty draws the dropdown filters, with their per-option counts and the author's default values; before, the list showed no filter at all. In Studio, a control style left empty now reads "dropdown (default)", the style the list uses.
- 429374e: fix(ui): a time field's filter no longer offers Today and This week
  
  Clause-②: no
  Metadata-protocol: none
  
  In the filter panel of a list, a field that holds only a time of day was offered Today, This week, This month and Last 30 days. Picking one put a pair of dates onto the time field. The panel now offers such a field only its two times. A saved filter that already holds one of these choices still shows it and can be removed. Date and date-time fields are offered the same choices as before.
- 49ab13d: "Add record" on a list page, and Edit in its record drawer, now work. On a page of type List whose settings switch "Add record" on, the button was drawn and a click did nothing; it now opens the create form of the page's object, the one the object's own list opens. Edit in the drawer a row opens did nothing either, on a list page and on an object's data page; it now opens the record's edit form over the drawer. An object whose `editMode` is `page` goes to its full-page form in both cases. After a save the list and the open record show the new values.
  
  On a phone, where the list draws one row of chips in place of its toolbar, "Add record" (top position) was missing; it is now a "+" chip after Search. An object's own list draws no such chip: its page already has a round "+" button on a phone.
  
  "Add record" is drawn only for a reader who may create a record of that object, and is withheld when the object's `userActions.create` hides or disables its New.
  
  `ListView` (`@object-ui/plugin-list`) no longer draws an Add record button, in the toolbar, under the list or in the empty state, when its host passes no `onAddRecord`. A host that renders `ListView` itself with `addRecord: { enabled: true }` and no handler loses a button that did nothing: pass `onAddRecord` to keep it.
  
  Clause-②: no
  Metadata-protocol: none
- 60f46a9: fix(ui): a table that sorts the rows it holds sorts a select or radio column in the order of its options
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The server sorts a `select` or `radio` field in the order its options are declared. The console still sorted by the stored code wherever it orders rows it already holds, so one priority column could read Low, Medium, High, Urgent on a list and High, Low, Medium, Urgent on a dashboard table.
  
  These now follow the declared order too, reversed when descending, with a value the options no longer list and then an empty one last in both directions:
  
  - a table over rows it holds: a grid with inline rows or with groups it builds itself, and the dashboard's `object-data-table`;
  - a related list that is not read page by page;
  - the sections of a gallery grouped by such a field.
  
  A `data-table` column that lists `options` sorts in the order of that list. Other columns sort as before.
  
  New public surface, all additive: `@object-ui/core` exports `compareByOptionOrder`, `optionRanksOf`, `singleChoiceOptions` and the type `OptionRanks`.
- bb8411f: fix(ui): changing a list filter from "Today" to your own dates no longer closes the panel after the first date
  
  Clause-②: no
  Metadata-protocol: none
  
  A filter opened from its label on a desktop keeps the label and the open panel while its value is unfinished. Half a range filters nothing, so the filter was taken off the list at the first date, and its label took the panel with it before the second date could be typed. The label is now dashed and names the missing date ("Due: between Dec 1, 2026 – …") until both are in, and the filter keeps its place among the others. The same holds for a list whose last option is unticked and for a text that is cleared. Closing the panel with one date only removes the filter.
- a4dd9a2: feat(ui): a list column that names a field of the related record is requested through its lookup, so it no longer fails the list
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `<lookup>.<field>` (`customer.industry`) names one field of the record a lookup points at. `os validate` refuses it on a list column, and this change leaves that verdict alone. What changes is what the console asks the server for when a column has the form.
  
  Before, the dotted name went into the request as written, the data API refused it, and the whole list showed an error. Now every surface that builds a request from a column list (list view, grid and its groups, kanban and gallery cards, related lists, dashboard tables) asks for the lookup, selected and expanded, and never sends the dotted name. Such a column is not offered as a sort, asks the server for no footer calculation, and is dropped with its lookup when the reader may not read the lookup. An export asks for the related column itself.
  
  A dotted column that starts at a field which cannot be followed (a list of records, a person, a structured value) or that crosses two relationships is left out of the request instead of failing it. A list without a dotted column sends the same request as before.
  
  `@object-ui/core` exports the reader the surfaces share: `parseRelatedColumn`, `columnRequestField`, `columnRequestFields` and the type `RelatedColumn`. `buildExpandFields` reads through it too. Nothing to migrate.
- 772a91c: feat(plugin-grid): a list column that shows a field of the related record says when that field no longer exists
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **To a person who may edit lists** (they hold `manage_metadata`), a column such as `account.segment` whose field was deleted or renamed on the related object is headed "Account › Segment (field no longer exists)", in the list, in the short list of a page block and in the field lists, in every console language. A phone card draws no empty field, so it shows neither the column nor the words. They can hide or remove it there.
  - **To anybody else** the column is not drawn. The server leaves a field a person may not read out of the definition it serves them, so the console cannot say whether the field is gone or withheld, and it says neither. Before, the column stood empty under a name made from the field's machine name.
  - Where the server does not report the person's capabilities, nothing changes. A field a switched-off package adds is not called gone, and neither is the related record's `id`.
  
  **For hosts:** `RelatedColumnFace` of `@object-ui/plugin-grid` gains `header(own?)`, the header a list draws for the column, by the view's own label when it gives one.
- d25f662: feat(plugin-grid): a list column can show a field of the related record
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  Skills-docs: follow-up owed — #44059
  
  A list view that names a field of a related record as a column (`account.industry` on a deal list) now draws it. Before, the column was requested and its cells showed a dash.
  
  - **Header**: both labels in the reader's language, 「Account › Industry」, unless the column carries its own label.
  - **Cell**: drawn by the related field's own type: option colour and translation, date, percent, an amount in the related record's currency. It is read-only: no editor, no paste, no fill. The column menu shows both sort entries disabled, with the reason.
  - **Blanks**: an empty field and a missing related record draw the usual empty cell. A related record the reader may not read says "No access". The server answers a deleted record's id the same way, so a lookup that still names a deleted record says "No access" too.
  - **Permissions**: a reader who may not read the lookup, the related field or the related object gets no such column.
  - **Phone cards, and the compact and short lists of a page block**, draw the column too. On a phone card a related number or amount stands under its label, and never in the card's amount slot, which stays the record's own.
  - **Refresh**: saving the related record in the console reads the list again in place.
  
  An export leaves out a column whose related field no longer exists and names it where the list draws it, as it does the columns the reader may not export; every other related column is in the file under its own header (#43831).
  
  New for hosts: `TableColumn` takes `cellValue`, a reader for a value that does not stand on the row under `accessorKey`, and `sortDisabledReason`. `useDataInvalidation` takes a list of object names. `@object-ui/core` exports `readRelatedCell` and `relatedColumnTargets`, and `RelatedColumn` carries `target`. `@object-ui/plugin-grid` exports `useRelatedColumns`, `RelatedColumnCell`, `relatedCellValue` and `relatedRecordRefused`.
- dc9c3ef: feat(plugin-list): add a field of the related record from the list's column picker
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  Skills-docs: follow-up owed — #44059
  
  In a list's **View settings → Add column**, a lookup's row now opens to the fields of the record it points at, and one click adds one as a column (「Account › Industry」). A search finds these fields too, under 「Fields of related records」. The column is kept as every other added column is: in the list's unsaved changes until the reader saves the view, their own views included. Hiding it takes it off again.
  
  - Offered are the fields the reader may read, through a lookup the reader may read. A field that is a reference itself, a field its object declares hidden, and a lookup that holds several records or points at a user are not offered.
  - The related objects' definitions are read when the reader opens the picker, not with the list.
  - **Color by field** no longer lists a related column: it never coloured a row.
  
  Two cell saves on one row in quick succession, the first of them a new related record, no longer show "No access" in the related columns until the list has read the row again.
  
  The wide toolbar (`compactToolbar: false`) keeps its short tick list and does not offer related fields.
  
  New for hosts: `@object-ui/plugin-grid` exports `useRelatedFieldChoices`. `ListView`'s `onAddedFieldsChange` can now hand over a dotted name (`account.industry`), which the host appends to `schema.columns` like any other.
- 4d55b0a: feat(rest, ui)!: the export of a list carries its related columns
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) no authorable metadata key or stored row changes; what narrows is the `fields` parameter of one request door, and the names it refuses now gave a column that was empty in every row, so there is no rewritten form to prescribe -->
  
  **BREAKING** `/data/:object/export` refuses a dotted name in `fields` that is no related column, such as a misspelt field, a lookup of several records or a path of two relationships: `400 INVALID_FIELD`, which names it. It answered 200 with a column that was empty in every row. For a name that is not declared, the 400 goes to a caller who may read every field of the object it is looked up on (the related object for a field, the exported one for a lookup); everybody else gets an empty column. No switch restores the old behaviour. Fix: leave the name out of `fields`, or correct it to `<lookup>.<field>`.
  
  `GET` and `POST /data/:object/export` take `<lookup>.<field>` in `fields`: one field of the related record, such as `fields=name,account.industry`. The form is the one a list column takes: a `lookup` or `master_detail` that holds one record and does not point at a user, then a declared field of that record which is not itself a reference.
  
  - **csv and xlsx** head the column with both labels in the language of the request (`Account › Industry`) and write the value as the related field's own type is written: option labels, dates, yes / no words, and the option colour in xlsx. **json** carries it under its dotted name.
  - **A related record the caller may not read leaves the cell empty**, exactly as an empty value does (`null` in json).
  - **Any other dotted name answers `400 INVALID_FIELD`**, as above, before any row is written, and names it in `error.details.column`. So does `<lookup>.id`, unless the related object declares an `id` field of its own.
  - **A name this caller may not see is answered like a name that is not there** (ADR-0106), a lookup and a related field alike: with an empty column. In csv and xlsx it is headed by the lookup's label, or its name in words where the caller may not read the lookup, then by the field's name in words (`account.tax_no` gives `Account › Tax no`); json carries the name as written. Where the security service gives no answer on what the caller may read, the name counts as one the caller may not see. Where the service raises a fault instead, the request fails, with `503 SERVICE_UNAVAILABLE` and no file; a fault that the service itself answers as a no gives the empty column.
  - **A related column needs the export permission of its own object.** A caller who may read the related object but not export it is refused the whole file, before the first byte, with the door's own `403 EXPORT_NOT_PERMITTED`; the answer names the object and the column (`object`, `column`). The column it names is always one the caller may read. The lookup column itself, which writes the related record's name, needs nothing more than before.
  - **An object whose own API settings switch its export off gives no related column either.** With `enable.apiEnabled: false`, or `enable.apiMethods` that leave the export out, the file is refused with the answer a direct export of that object gives (`404 OBJECT_API_DISABLED`, `405 OBJECT_API_METHOD_NOT_ALLOWED`), and the answer names the column.
  
  The data routes ask the API key rule of every object name in the address.
  
  The export button of a list and of a grid sends the related columns the list shows; before, the file carried the lookup in their place. An export that names no related column is unchanged. These columns are left out of the file, and a notice names them:
  
  - columns of an object the user may read but not export, or whose export is switched off;
  - a column whose field the related object no longer declares, or whose field is a reference itself;
  - a dotted column that is no related one: its first half is not declared, holds several records or points at a user, or it crosses two relationships. Such a column was sent and came back empty, or was dropped without a word.
  
  When no column is left, no file is made and the list says why. A column whose related object the list has not read yet is sent; the file then has it, empty when there is nothing to show, or a refusal of it is said in the reader's language.
  
  An export that fails after being run from the "Import / Export" menu of a list is now said on a toast: the menu has closed by then, so its message was not seen.
  
  `@object-ui/core` exports `columnExportFields`, the columns a list hands the export door and the ones it leaves out, by why; `columnsLeftOutText`, which says that in the reader's words; `relatedColumnRefused`, which reads it off the door's refusal; `EXPORT_NOTICE_MS`, how long the notice stays; and the types `RelatedExportPermissions`, `RelatedFieldKnown` and `RelatedColumnsLeftOut`.
- 27754b1: feat(studio): a list view's column editor offers the fields of the related record
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  In Studio, **Add field** on a list view now works as **Add column** in the list does: a lookup's row opens to the fields of the record it points at, a search finds them under "Fields of related records", and one click adds one as a column (「Account › Industry」). It is saved as `{ field: 'account.industry' }`, the text the list itself saves.
  
  - The column editor and the column's panel name such a column as the list heads it. The panel offers label, width, alignment, wrap and pin. A stored sort, summary or link setting, which `os validate` refuses on such a column, stays visible until the author takes it off.
  - Only a grid offers these fields. The pickers of a board, the other list types and a report are unchanged.
  - A setting added to one column of a list that stores plain names now turns the other names into column objects too. The mixed list was refused on save.
  
  New for hosts: `@object-ui/plugin-list` exports `useRelatedFieldGroups`, with the types `RelatedFieldGroup` and `FieldListItem`, for a host that draws the fields of related records in a picker of its own.
- 5204657: feat(ui): a list asks for the related fields it shows, not for whole related records
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A list with a customer column brought the whole customer record for every row. The table now asks each related record for its id, its name, a person's picture, the currency code an amount takes from its parent, and the related columns the list shows. Names, pictures, currency signs and group headers stay as they are.
  
  - **One read per object**: the fields are worked out per related object, not per column. An owner, a creator and an editor ask for the same fields, so the server still reads the user object once.
  - **Whole records, as before**, until the related object's definition has loaded, when that definition does not say how a record is named, and when the server refuses one of the fields by name. The board, calendar, map, gallery, timeline, Gantt and tree views ask for whole records too; leaving the table for one that draws the same rows reads them once more.
  
  New public surface, all additive: `QueryParams` takes `$expandFields` (`{ account: { object: 'account', fields: ['id', 'name'] } }`) beside `$expand`, and `DataSource` an optional `peekObjectSchema(objectName)`, the definition when it is in hand. A data source that knows neither is asked, and answers, as before. `ObjectStackAdapter` sends such a read to `POST /data/:object/query`. `@object-ui/types` exports `ExpandedRecordFields`; `@object-ui/core` exports `relatedReadFields`, `carriesRelatedFields` and `definitionsInHand`, and the type `RelatedReadFieldsInput`.
- a1d7189: fix(ui): a list's filter and sort panels have touch-high controls on a phone, and keyboard focus stays with the filters when one goes away
  
  Clause-②: no
  Metadata-protocol: none
  
  On a phone, these controls of a list's filter, sort and field panels are 44 px high: the relative dates, the date boxes, the options, the text and number boxes, yes and no, the operator's button, the back arrow, the search and rows of the field list with their handle and hide button, the two sort directions, and the line that opens the advanced step. They were 24 to 32 px. Wider screens are unchanged.
  
  When a filter goes away, keyboard focus moves to the filter that took its place, else to the last one, else to the button that adds a filter. It fell to the page, so the next Tab started at the top. This holds for a label's ×, for a filter closed before its value was complete, for Discard in a related list, and for Remove in the phone's filter sheet.
  
  A filter's label with keyboard focus now has the ring of the buttons beside it, and the row no longer cuts that ring off at the top and bottom.
- 3d5aebf: fix(plugin-list, app-shell): Reset and "Clear filters" keep keyboard focus on the list, and the whole row of the field picker picks the field
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Reset, "Clear filters" and "Clear search"** on a list page go away together with what they remove, and keyboard focus fell to the page, on a phone back to its top. Focus now goes to the Filter control of the list's toolbar, on a desktop and on a phone. Saving a changed list into its view does the same. Focus that a person has put somewhere else in the meantime stays there.
  - **The field list of Filter and Sort** picked a field only on its icon and name; a click or tap on the rest of the line did nothing. The whole line picks it now, at every width.
- 17cede1: fix(ui): in Arabic, the icons, notes and texts of the lookup list, the phone's list panels, the swimlane heads, the access pages and the package page stand on the right side of their text
  
  Clause-②: no
  Metadata-protocol: none
  
  In the Arabic console:
  
  - A lookup field's list has its magnifier at the start of the search box, clear of the typed text.
  - On a phone, the rows of the filter panel start on the right.
  - On a board with swimlanes, the count and the total of a column keep their gap to its name, and the arrow of a closed lane points where the reading goes.
  - On the access overview and the permission set pages, table heads stand over their column, and a note such as "adjusted" keeps its gap to the text before it.
  - The icons of the package page's menus and buttons keep the same gap to the label as in English.
  
  A left-to-right console looks the same as before.
- 75748cd: fix(ui): in Arabic, the icons of the list, board, view and comment menus stand on the right side of their text
  
  Clause-②: no
  Metadata-protocol: none
  
  In the Arabic console:
  
  - The icons in the menus of a list row, a list cell, a board lane, a view tab and a comment stand at the row's edge with the same gap to the label as in English.
  - The tick of the default view stands at the far end of its row, and the magnifier of the view manager at the start of its search box.
  - The toolbar of a comment opens at the far end of the comment, clear of the author's name.
  - A view tab keeps its padding and the gap to its menu button on the right sides.
  
  A left-to-right console looks the same as before.
- 59c24ef: fix(ui): every panel that rises from the bottom of a phone takes the keyboard focus when it opens
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  On a phone or in a narrow window these panels opened with the focus still on the button behind them, so Tab walked the covered page and a screen reader stayed there: the lookup field's list, a list's sort, filter and view panels, the comment actions, the `filter-ui` drawer and the record form of an object view.
  
  - **Opening:** the panel itself takes the focus. No field does, so no on-screen keyboard comes up by itself; Tab goes to the first control and stays inside.
  - **Closing:** the focus goes back to the button that opened the panel, unless the chosen action opened something that takes it, as Edit on a comment does. This holds for a panel opened from an entry of a menu, and for one in which a field focused itself. A button that is gone is replaced by its nearest neighbour.
  
  New export of `@object-ui/components`: `FocusedDrawerContent`, drawn in a `Drawer` in place of `DrawerContent`. It takes the same props but `onOpenAutoFocus` and `onCloseAutoFocus`, which it answers itself. `DrawerContent` is unchanged.
- c4fed06: fix(ui): a unit reads by its name, not its code, in every list, phone card and record page
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **An organization's own unit shows its name in a related list and on the record page.** A page that loads the record's organization together with the record drew the unit's code (`BOX_12`, or `15.00 JIN1` beside a quantity). It now draws the name (`Box of 12`, `15.00 Jin`). The unit always comes from the record's own organization: another organization's unit with the same code is never shown in its place.
  - **The unit field beside a quantity shows its name.** A quantity with `unitMode: 'record'` reads its unit from another field of the record. That field had no unit setting of its own, so a list or a record page drew `KGM` next to `8.40 kilogram`. It now draws `kilogram`, as the form does. A field that declares its own `unitConfig` is unchanged.
  - **Phone cards.** The cards a related list draws on a phone, and the line under the title of a record page on a phone, show the unit's name. A quantity on those cards now shows its unit too (`8.40 kilogram`, where the card drew `8.40`), as the table does.
  - **What stays the same.** A retired unit and a code nobody knows still show the code. Sorting, filtering, inline editing, copying and exporting still use the stored code.
  - **New in `@object-ui/core`.** `withObjectUnitCode(field, name, objectFields)` returns the field as a unit code field when a quantity of the same object points at it, for code that draws a field itself.
- 785186a: fix(ui): a list beside the chat shows what the assistant changed, without a reload
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  When the assistant changed a record of the list beside the chat, the list kept the old value until the page was loaded again. Now the list reads its rows once when a turn is over, or when a write approved in the chat or on the approvals page has run. The rows stay on screen while it reads, and only a row that differs is drawn again, so scroll position, selected rows and an unsaved cell edit stay. A turn that changed nothing moves nothing; grouped lists, paged boards and Gantt charts, which read for themselves, show their usual refresh state for a moment. A browser tab nobody looks at reads once when the reader is back.
  
  If the assistant changed the row whose cell is being edited, that row stays as it was until the edit is over, its save and any question on the way included, also when it no longer matches the list's filter. Saving asks about the conflict instead of writing over the assistant's change: a cell save is now guarded by the version of the row the edit began on, whatever the list has read since.
  
  New public surface, all additive:
  
  - `@object-ui/core`: `ActionWrite`, handed to every `subscribeActionWrites` listener. `announceActionWrite({ reread: true })` asks lists on screen to read again; with no argument it means what it meant.
  - `@object-ui/react`: `useRereadAsked`, and `OpenRowEditsContext`, `createOpenRowEdits` (`OpenRowEdits`), by which a table tells its list which rows have an edit under way.
  - `@object-ui/types` and `@object-ui/plugin-grid`: `onRowSave`, of a `data-table` and of `ObjectGrid`, is handed a fourth argument, `startedOn`, when the table has taken a newer row since the edit began. A handler that guards its own write sends the version of `startedOn ?? row`, or of `row` when that newer row is from its own save.
  - `@object-ui/components`: `confirmCommit` of a table's `cellSelection` is handed the row the edit began on as a fourth argument.
- f355c0b: fix(ui): in Arabic, an arrow points the way the person moves, and the left and right keys follow it
  
  Clause-②: no
  Metadata-protocol: none
  
  In the Arabic console:
  
  - The arrow icons for back, previous, next and "from, to", and the chevron of a closed group, point to the side the page reads to. They pointed the other way. An arrow written as a text character, such as "old → new" in a record's history, stays as it was. One rule in `@object-ui/app-shell/styles.css` and `@object-ui/components/style.css` turns them; a page that loads neither sheet keeps its arrows as they were.
  - The left and right keys move to the cell, tab, record or file on that side: in a table, on the tab row of a record, between records and in the file preview.
  - Dragging the edge of a record's details column outward makes it wider. It made it narrower.
  - The heads of the compact list stand over their columns.
  
  A left-to-right console looks and works as before.
- 96e9a0e: fix(ui): in Arabic, more icons, counts and notes keep their gap on the side of the text beside them
  
  Clause-②: no
  Metadata-protocol: none
  
  In the Arabic console, in 153 more source files:
  
  - The gap between an icon and its label lies between the two. It lay on the icon's other side.
  - A count, a time or a button that belongs at the end of its row stands there, and so does the person's own message in the chat.
  - The line and the indent of a nested list in these files are on the side the page is read from.
  - A switch that is on keeps its thumb inside the track, now on the left. The thumb left the track to the right. Studio's two on/off switches for flows draw their own thumb and are not changed.
  
  Some screens still have the old gaps; a later change turns those. A left-to-right console looks as before.
- 30c2eb5: fix(ui): a unit reads by its name on board cards, compact lists, hover cards, trees and header chips
  
  Clause-②: no
  Metadata-protocol: none
  
  - **The unit's name in five more places.** A board card, the compact list, a record's hover card, the tree and the chips beside a record's title printed the unit's code (`KGM`, `BOX_12`). They now print its name (`kilogram`, `Box of 12`), as a list and the record page do, also for a field that a quantity of the same object points at with `unitField`.
  - **A quantity there shows its unit.** A quantity with `unitMode: 'record'` drew a bare `8.40` in these places. It now draws `8.40 kilogram`.
  - **Whose unit.** The unit comes from the record's own organization. Another organization's unit with the same code is never shown in its place: the code stays.
  - **What stays the same.** A retired unit and a code nobody knows still show the code. Sorting, filtering and copying still use the stored code. A board column's total is unchanged.
- 7c35bb7: In a right-to-left language such as Arabic, the left and right keys and the edges you drag work the way the page reads: the tiles of "All apps", a dashboard's cards, the rows of a Gantt chart, a form's fields in Studio, a carousel, the width of the chat panel, of Studio's right-hand panel and of a table's columns, and a swipe over the calendar. The switches of Studio's flows keep their thumb inside the track, the fade of a tab row is on the side with more tabs, and code, commands and error details keep their left-to-right order. A date range in a list's filter line is now written with a dash instead of an arrow, in every language. In Studio, the Align list of a text block has a first entry, Default, that takes a chosen side away. Everything else in left-to-right languages looks and works as before.
  
  Clause-②: no
  Metadata-protocol: none
- 30643f2: In a right-to-left language such as Arabic, more of the console keeps its spacing on the side it is read from: icons stand clear of their labels, counts and buttons move to the end of their row, a search box keeps its room under the magnifier, and the dots of an approval's history sit on their line. Pages in left-to-right languages look the same as before.
  
  Clause-②: no
  Metadata-protocol: none
- ea93364: In a right-to-left language such as Arabic, text starts on the right in more places: menu entries stand beside their icons, and so do names in lists and buttons. A written arrow ("old → new", previous and next article, "View all") points the way the person reads, a note behind a name keeps its gap, the line between two panes is on the side where they meet, and code keeps its left-to-right order. Pages in left-to-right languages look the same as before.
  
  Clause-②: no
  Metadata-protocol: none
- 412c4ec: fix(ui): a board's lane totals a quantity only inside one unit, and names the unit
  
  Clause-②: no
  Metadata-protocol: none
  
  - **A lane of one unit names it.** The total of a lane (`kanban.summarizeField`) over a quantity with `unitMode: 'record'` was a bare number (`32.50`). It now shows the unit's name (`32.50 kilogram`), also when no card shows the quantity.
  - **A lane of more than one unit shows no total.** The lane added 20 jin, 12.5 jin and 6.8 kilogram to `39.30`. It now leaves the total out, as a list's footer does. The same holds for a lane where a quantity names no unit.
  - **The statistic at a lane's foot.** `kanban.summary` with `sum`, `avg`, `min` or `max` over such a quantity drew nothing, because the server refuses a figure over mixed units. It now draws the figure of each lane of one unit.
  - **Counts on a board over a lookup field.** On such a board that totals a quantity of this kind, the same refusal also took the lanes' record counts. They are back.
  - **Amounts in each record's own currency.** An amount with `currencyMode: 'record'` follows the same rule: `$30.00` on a lane of one currency, no total on a lane of several.
  - **What stays the same.** A quantity with a fixed unit, a plain number and an amount in one currency total as before.
- 656b4c1: fix(console): lists, field controls and record pages say in the reader's language what they said in English
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  These texts were written in English for everyone. They now come from the language packs, in every language the console ships. A component used without a language provider keeps its English.
  
  - **Lists.** Naming, adding and removing a filter tab, a filter bar with no field, the bar of selected records outside the grid, the row height button, the names of the cells of an import preview, the gallery's loading line, and the notice of a list the reader may not see.
  - **Field controls.** Location, signature, QR code, tags, picked people and capabilities, the default title of the record picker, and the word a list cell shows for a stored vector or grid. The read-only QR code button now reads "Show QR code", as the editable one was already named. The two buttons of the location control wrap on a narrow screen, where the longer German words ran out of the card.
  - **Record pages.** The notices of a block the reader may not see, an empty history, the count of fields a new record filled in, and the send button of a reply.
  - **Pages around them.** A block that failed to draw or is still loading, an action that failed without a reason, the dismiss button of a notification, a shared record's banner, and the login sentence for an email domain with no SSO provider. `LoginForm` takes that sentence as the new optional label `ssoNoProviderText`, and shows it in place of the server's English answer for such a domain.
  - **Studio.** The words around an item's history, layers, details drawer, type actions, Quick Find and filter bar editor, in Chinese. Studio itself speaks English and Chinese, so other languages read English there, as in the rest of Studio.
  
  Some English changes with it:
  
  - The row height button writes "Compact" and "Extra tall" instead of the stored `compact` and `extra_tall`.
  - A block or a page that is still loading reads "Loading…" without its technical name, the gallery reads "Loading records…", and loading lines end in `…` instead of three dots.
  - The bar of selected records reads "3 selected" as the grid's does, and one character of a QR code is counted in the singular.
  - A gallery record opens under the title "Record Detail" instead of "Gallery Item", and the record picker is titled "Select record" instead of "Select Record".
  - An action chain that failed without a reason reads "Action failed" instead of "Chain failed".
  - In Studio, the lock badge no longer names a decision record, and the button of the details drawer reads "Open full page".
  
  Nothing to migrate.
- 267a228: fix(ui): a list that declares its own empty text says "no matching records" when the reader's search or filter finds nothing
  
  Clause-②: no
  Metadata-protocol: none
  
  A list view can declare an `emptyState`. Its text was drawn over any empty list, also one the reader had just emptied with a search or a filter, so a reader who mistyped a word in a to-approve list read that nothing waits for them while something did.
  
  While the reader's own search or filter is applied, the list now draws what a list without a declared `emptyState` draws: "No matching records", the line about the current filters or search, and the button that clears them. None of the declared title, message, icon and link is drawn then. With no search or filter of the reader's, the declared empty state is drawn as before, also when what the view itself brings leaves the list empty: its own `filter`, the filter chips or the tab it turns on by default, or the filter rows of an unchanged saved view.
  
  A list that declares no `emptyState` and is emptied by its view's default chips or tab, or by an unchanged saved view's rows, now says that no records match the view's filter, or that nothing is the reader's yet when that filter names the reader. Until now it told the reader to adjust or clear filters they had not set. Nothing to migrate.
- f773048: feat(plugin-list, app-shell): a list tells an administrator why Export is off, and where to turn it on
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Exporting needs its own permission, and no built-in permission set grants it. An administrator of a new environment therefore found no Export on any list, and nothing said why. Now, where a list would offer Export and only that permission is missing, a user who may edit permission sets sees Export disabled, with one line that says so and a link to Setup's permission sets. It appears in the object list page's Import / Export menu and in the view settings of the object list page and the data page.
  
  Who may export does not change, and neither do the export route's answers. A user who may not edit permission sets, an object with `userActions.exportCsv: false`, a view with no export format, and an object whose API serves no list all look as before.
  
  For a host that draws `ListView` itself, the new optional prop `exportGrantLink` (`{ href, onClick }`, type `ExportGrantLink`) hands the list that link, and `ListExportDoor` carries it back as `grantLink`, with `formats` empty. Without the prop nothing changes. The language packs gain `list.exportGrantNeeded` and `list.openPermissionSets`.
- b3575e8: fix(ui): gallery section headings read as option labels, and each grouping level sorts in its own direction
  
  Clause-②: no
  Metadata-protocol: none
  
  A gallery grouped by a select or radio field now heads each section with the option's label, translated for the reader, instead of the stored code: "In Progress", not `in_progress`. A code the options no longer list shows as it is, and an empty value keeps its present word. Sections are still keyed by the stored code, so they stay in the same place.
  
  A gallery grouped by several fields now sorts level by level, each level in its own `order`, as the grid does. Before, every level followed the first level's direction, so Descending on the second level had no effect.
- 92dbe68: Clause-②: no
  Metadata-protocol: none
  
  A list's condition chip names the person when the filtered `user` field names no
  `reference`. The chip printed the person's raw id, because the list handed on the
  target as written and a `user` field may leave it out. `conditionCandidatesOf`
  now reads the target from the spec's own rule, as the value picker and forms do:
  a `user` field points at `sys_user`. An app that added `reference: 'sys_user'`
  to get the name can leave it or drop it.
- d30e8a2: fix(ui): the data page and the gallery open a record in a new tab
  
  Clause-②: no
  Metadata-protocol: none
  
  On an object's data page, a Ctrl, Cmd or middle click on a record's name opens the record in a new tab, with the console's base path. It used to open in the same tab or do nothing. On a gallery card, a middle click opens what a Ctrl click opens; it used to do nothing. Where the host publishes a record's address, the card's title is now a real link, so the browser's own menu offers the new tab as well. A plain click opens the record as the view is set up, as before.
- bde4f09: Clause-②: yes (widening)
  Metadata-protocol: none
  Skills-docs: none — no published skill teaches the operators of the console's filter panel; the package READMEs and `plugin-view.mdx` do and are updated here
  
  The filter of a list offers "is empty" and "is not empty" only for a password or secret field, in both filter panels, on the phone and from "Filter by this column". A condition that compares the value of such a field, as "contains" does, made the list fail to load, because the server refuses it. "Is null" and "is not null", which the advanced panel offered too, did work; "is empty" and "is not empty" cover them. A condition already held with another operator keeps its chip and can be removed.
  
  Every other editor that takes its operators from the shared filter builder (a dataset's filter, a sharing rule's criteria, a flow's condition rows) offers the same two on such a field, so that the offer is one everywhere; the server does not refuse the others in a sharing rule or a flow. What is stored keeps working. A dataset filter stored with a null check on such a field now opens in Source instead of as rows, and a flow condition stored with another operator, as "contains", opens as a formula.
  
  A list whose own condition the server refuses, on a formula, password or secret field in an old address or a stored view, now names that condition by the field's label and says to remove it, in every language of the console (new message `list.loadErrorConditionRefusedMessage`), also where a board, a gallery or a calendar shows the field, or the field is hidden from the panel. Where the list also sorts, groups or bounds its records by the field, it says that the query was refused, without naming the condition. In neither case does it say any more that the object does not have the field, or offer a retry that could not help.
  
  A list filtered through a related object of a disabled package names the lookup whose condition to remove, and no longer offers a retry.
- f37c9ff: fix(ui): a gallery grouped by a yes/no field heads its sections Yes and No, not true and false
  
  Clause-②: no
  Metadata-protocol: none
  
  A gallery grouped by a yes/no field now heads each section with the word the grid's group heading draws for the same value, in the reader's language: "Yes" and "No", 「是」 and 「否」. Before, the headings read `true` and `false` in every language. The sections stay in the same place, and an empty value keeps its present word.
- c8815bc: feat(ui): the Console shows a filter that compares two fields by both labels
  
  Clause-②: yes (widening) — widened face: one new key, `filterBuilder.compareWithValue`, in `@object-ui/i18n` (its TranslationKeys and all eleven locale packs)
  Metadata-protocol: none
  
  A view's filter can compare a field with another field of the record, `value: { $field: 'on_order' }`. The Console's condition row and filter panels drew such a value as `[object Object]`, or left the condition unnamed. They now read it.
  
  - **The condition row, on a computer and on a phone.** A chip names both fields by their labels, "Left to deliver: Greater than On order", for the view's own condition and for the reader's. The operator is always named, so on a choice field the second label does not read as a choice. Pointing at a condition's chip now shows its full text, which a narrow chip cuts.
  - **The filter builder and the quick filter panel.** The second field is shown by its label. The operator list holds only the operators that compare two fields; an edit of the other conditions keeps the comparison. "Compare with a value" takes the second field out and leaves the row an empty value, and the condition can be removed. When the first field is changed, the second one stays if the two still compare, else the row starts empty.
  - **The list behind a dashboard or report number.** A widget filter that compares two fields is a chip the reader can change or remove, like the widget's other conditions. It was an unnamed one.
  - **`@object-ui/i18n`.** A new key `filterBuilder.compareWithValue` in every locale pack.
  
  No control picks a second field: such a rule is written in the view's source.
- d8c67a5: fix(ui): a copy of a shared view staged on an unsaved field keeps its layout
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - "Save as my view", while a shared view is changed in Design mode so that it stands on a field not saved yet, stores the layout the view has instead of a board without a lane, which was refused, or with lanes of the other field. A board picked and copied at once, on such a field or on none, is stored with the lane field a board of the object draws by itself; it was refused too.
  - A view of one's own made from a view that holds a board's settings without card fields, and of another type, leaves them out instead of being refused.
  - Only the entries that name such a field are left out of the copy. A sort or a filter beside them stays, also when its value or direction is spelled like the field.
  - The board lane of an option removed from its field takes no card and offers no "New", and a copied line starts without such an option: the server refused all three. Nor does the lane offer "Hide column", which did nothing.
  - "Visible columns" of a board counts and lists a removed option's lane when the view lists it itself.
  - "Move left" and "Move right" are not offered where a column would cross the pinned ones, where they changed nothing, nor in the Studio Records tab of a read-only package, where they ordered the columns in that browser alone.
  - In Chinese, the bar lists the fields created or changed without a pair of quotes around the whole list.
  - After a change of names in one language alone, the bar says that readers in that language see it, no longer that everyone does.
- b3d02b5: feat(ui): an administrator edits a column's field from its header menu
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - The menu of a column's header moves the column: "Move left", "Move right". For an administrator who may author metadata it ends with "Edit field": name, description, options and default, kept in Design mode until "Save" and written for everyone. An installed app's field changes its texts alone, in its customization. A name typed over a translation is that language's.
  - An option removed stays on the field under a `visibleWhen` that is never met, `false` or `false && (…)` around its own: records that hold it keep its value, name and color, it is offered to nobody and is no default. Added back, it has its own condition again. A line-item table names it on the line that holds it alone, and a board whose lanes are the field's options draws its lane while a card is in it.
  - A record form and an inline editor no longer clear a value whose option was removed from the field. One the option's own condition hides is cleared as before.
  - A column header shows the field's description on hover.
  - `ListView` takes an optional `fieldEditing`; `GridFieldAuthoring` takes `columnMenuEntry` and `columnLabels`; `GridHeaderMenuProvider` takes `describeColumn`.
  - `@object-ui/core` exports `isOptionWithdrawn`, `withdrawnOptionCondition`, `offeredOptionCondition` and `removedChoices`; `isValueStillOffered` takes the authored options as an optional third argument.
- 6d44f72: feat(ui): a list can offer creating a field at the end of "Add column"
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - `ListView` takes an optional `fieldCreation`: "Add column" then ends with a fixed row that opens the host's form in place, the table can end with its own "+", and a column's header can carry a mark. Without it a list is as before.
  - `GridFieldAuthoring` takes an optional `markedColumnClassName`, laid on the header and the cells of a column with a mark.
  - `GridFieldAuthoring` takes an optional `onAddColumnFrom`, asked in place of `onAddColumn` with the table's "+" itself, so a host can place what it opens against it.
  - `PopoverAnchor` and `fieldTypeIcon` are exported.
  - `@object-ui/i18n` has a `list-fields` namespace, the words of creating a field on a list, fetched only where a page asks for it.
  - Design mode can save fields created on a list: added to the object, or to an installed app's customization, before anything that shows them. A name taken since is refused. The bar says what is not saved.
- 6f64f7d: feat(ui): an administrator creates a field from the list it is missing on
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - "Add column" on a list ends with "New field" for an administrator who may author metadata. It turns on Design mode and opens a form in place: name, description, type and options.
  - The column is drawn at once, marked "Not saved". "Save" writes the field first, then the view; "Cancel" drops both. An installed app's field is stored in its customization, and its own package is not written.
  - With one of your own views open, everyone gets the field and the column goes into your view.
  - A name the object already has is refused, and a field the list does not show can be shown instead.
  - On the generated "All records" list of an object without a view, creating a field also keeps that list as a shared view: the columns it showed and the new one.
- 8b513a1: feat(rest,plugin-list,plugin-grid): an export holds every record of the list, up to 1,000,000, each of them once, and the list says so when it holds fewer
  
  Clause-②: yes (narrowing) — an export whose file would be larger than 150 MB, which `limit=50000` over wide records could be, is answered `413 PAYLOAD_TOO_LARGE` and no file is made; and on a deployment with a row budget (`OS_DATA_QUERY_ROW_BUDGET`) an export of more records than the budget, unless its `limit` is within the budget, is answered `400 QUERY_ROW_BUDGET_EXCEEDED`, where it could get its first 10,000 or 50,000 rows. The published surface also widens: an export without `limit` holds 1,000,000 rows where it stopped at 10,000, a larger `limit` counts up to that number, and the exports named at the end are new.
  Metadata-protocol: none
  Skills-docs: updated here — content/docs/api/data-api.mdx, content/docs/api/error-catalog.mdx, content/docs/protocol/kernel/error-handling.mdx, content/docs/ui/views.mdx; no file under skills/** teaches the size of an export
  
  <!-- adr-0087: not-required (no-migration-prescription) no metadata an author writes changes and no stored row is rewritten: the limit bounds the file one export request makes, and the caller asks for fewer rows or columns -->
  
  **BREAKING** for a caller whose export makes a file larger than 150 MB: that request is now answered `413 PAYLOAD_TOO_LARGE` instead of a file.
  
  - **Who moves.** A person or a program that exports so many wide records: about 50,000 of 3 KB each. An explicit `limit` up to 50,000 got the whole file before. Without `limit` the file held the first 10,000 rows and nothing said that others were missing; now it is every row or the refusal. Export in parts, by a `filter` that matches fewer records, or name fewer columns in `fields`. The list and the grid of the Console say the same in the language of the user. There is no setting that raises the limit.
  - **On a deployment that sets `OS_DATA_QUERY_ROW_BUDGET`**, an export of more records than the budget is now refused with `400 QUERY_ROW_BUDGET_EXCEEDED`, unless its `limit` is within the budget. Two such exports got a short file before, without a word: one without `limit`, on a budget of 10,000 or more, its first 10,000 rows; and one with a `limit` above 50,000, on a budget of 50,000 or more, its first 50,000. Export by a `filter`, or name a `limit` within the budget. A source that gives no count, such as some OData services, is also refused at exactly as many records as the budget; and when the first read of its export already reaches the budget, the file ends there and does not say that others are missing.
  
  A list of 12,000 records was exported as a file of 10,000 rows, and nothing said that 2,000 were missing.
  
  - **`GET` and `POST /api/v1/data/:object/export` without `limit`** now write every matching row, up to 1,000,000 (`EXPORT_MAX_ROWS`). They stopped at 10,000 before, and an explicit `limit` at 50,000. A caller of the API that relies on the old number writes `limit=10000`. A file of up to 10,000 rows is byte for byte the one of before; only its `X-Export-Limit` header says 1000000. A workbook of more rows has no option colours, as it had none with a larger `limit`.
  - **One file holds at most 150 MB.** It waits in the memory of the server until it is complete, and a million rows of thirty columns with long texts are 3 GB. The door stops reading at the limit.
  - **Records that are added while the file is written repeat no others.** After the first page the server lists the ids of all matching records once, in the order of the file, and then reads the records by id. It read them page by page before, and each record added in front moved the pages by one: 120,000 records read that way held 7,800 of them twice. A record that is deleted meanwhile, or no longer matches, is left out. Records that carry no `id` for the caller, and those of an object with an `external` binding, are read page by page as before.
  - **A deployment with a maximum page size** keeps its exports: the reads stay within `OS_DATA_MAX_PAGE_SIZE`, also where it is below the 500 rows of one read, which refused every export before.
  - A large export is faster where the ids are listed in one read, on a deployment without read limits: read the old way, 120,000 rows as csv take 23 seconds, and now 5.
  - **The list and the grid say both numbers** after the download when the file holds fewer records than match, for example: "The exported file holds 500 of 12,000 records. To export the others, filter the list and export again." They say it for the 1,000,000, for a view's own `maxRecords`, and for `streaming: false`, which writes only the rows that are loaded.
  - **A read that fails while the file is written answers its error.** The answer was a 200 with the rows so far that never ended, and the list went on exporting for ever. The server's log line for such an export names the status that was sent.
  - **A grid that stands on a page of its own exports what it shows.** Its file held every record in the order of the view, also after a search in its own box or a click on a column header. Now the search and that order go with the export.
  - The text of `exportOptions.maxRecords` says what 0 or absent means: every matching record, up to the most one file holds.
  
  New: `EXPORT_MAX_ROWS` in `@objectstack/spec/api` and `@objectstack/spec/browser-safe`; `exportRowLimit`, `exportedFewerText` and `exportTooLarge` in `@object-ui/core`; the texts `view.exportFewerRecords` and `view.exportTooLarge` in `@object-ui/i18n`.
- 4cc9fda: fix(plugin-list): the result of a bulk action that empties an object list stays until it is closed
  
  Clause-②: no
  Metadata-protocol: none
  
  On an object list page, a bulk action on the last records of a list lost its result dialog as soon as the list was
  read again: the list drew its empty state in the grid's place, and the dialog went with the grid. Nobody could read
  which records failed, or press Retry. The dialog now stays, over the empty state, until the person closes it. It also
  stays while the list is read again, and over the error panel when that read fails. The same holds for a list grouped
  on the server, and for a grid that loads its own records (a related list, a page block) when the read after the run
  fails. A list that is empty from the start draws its empty state as before.
- 340ad9c: fix(list): a toolbar filter on a field that holds several values shows the matching records instead of an error
  
  Clause-②: no
  Metadata-protocol: none
  
  Picking a person or a record on a list's toolbar filter, on a field that holds several people, records or options, asked the server for "equals". The server refuses that on such a field, so the list showed an error. The list now asks for the records that hold the picked value, or any of the picked values.
  
  A view saved from such a list keeps the condition in that form, shown in its Filter row. A view that already holds "is any of" on such a field opens too, whether the condition is the view's own or a row of its filter panel. Nothing to migrate.
- b67adf0: feat(list): a column header's menu filters the list by that column
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The menu a column header opens on an object's list page has a new entry, "Filter by this column". It opens the filter panel on the values of that column's field. A column that shows a field of the related record, such as "Account › Industry", has it, and so has a column of the list's own object; before, the menu could only sort and hide. The Records tab of an object in Studio has it too, and there the button that opens the menu is now called "Sort, filter and hide".
  
  The entry is there where the filter panel offers the field. So it is left out for a formula field, for a field of an object the data API does not list, where a view turns the filter off (`userActions.filter: false`), and on a phone. Where the reader already filters by the column, it opens that condition, and no second one is added. A condition of the view's own, the chip with the lock, cannot be changed here: beside it the entry starts one of the reader's. Escape gives focus back to the column header.
  
  The filter panel no longer offers a formula field of the list's own object; it already left out one of a related record. The server refuses such a condition, and the whole list with it, so every pick ended in a list that did not load. The advanced panel, the phone's panel and the filter of a related list on a record page do the same. A condition already held on such a field keeps its chip and can be removed.
  
  A list whose filter the server refuses because of a computed field of a related record names the one condition that field is in. Before, it named every lookup that leads to the same object. Where the lookup leads back to the listed object, such as "Parent", the list now names that condition too; before, it said that the object does not have the field.
  
  New for hosts: `ObjectGrid` takes `onColumnFilter`, which answers the action for a column or `undefined`, and hands it to `data-table` in the key of the same name on `DataTableSchema`. It is a function a host supplies, not metadata: the validated schema refuses it by name, as it does `onColumnHide`. `RelatedColumnFace` carries `offered` and `shortLabel`. Nothing to migrate.
- 3af3191: feat(list): a list can be filtered by a field of the related record, such as "Account › Industry is Technology"
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The filter panel now offers the fields of the record a lookup points at, the ones "Add column" offers, under the lookup's name. Two kinds are left out, because the server does not filter by them: a formula field, and the fields of an object whose records the data API does not list. The operators and the values to pick are those of the related field. This holds for the list page, on a phone too, and for the related lists on a record page.
  
  "Is not", "does not contain" and "is empty" leave out the records whose lookup is empty. The panel says so, and offers the records with no related record as a condition of its own.
  
  The address of an object's list, and of its data page, carries such a condition, so an opened link, Back and a view a person saved for themselves show it as they do a condition on the list's own field, and it can be changed and saved again. Before, the address and the personal view dropped it.
  
  Three answers of the server have words of their own now. When more than 1,000 related records match, the list says which lookup's condition to narrow. When the database cannot answer such a filter, it says to remove the condition. When the related object is closed to the data API, it says that, and names the lookup whose condition to remove; before, it said that the listed object was not available. The same goes for a condition on a formula field of the related record. In all of these the filter stays open to change.
  
  When a condition uses a related field that was deleted, or that the reader may not see, the list opens without that condition, says so, and marks it so it can be removed. Before, the list showed an error. A view's own filter that reaches a related record through an operator is now shown in words.
  
  An `object-view`, which Studio's preview of a view is drawn by, sends such a condition the same way. It waits for the object's fields before it asks for the records; a view without such a condition asks as before.
  
  `@object-ui/core` exports the functions that read and write such a condition: `relatedConditionRow`, `lowerRelatedConditions`, `relatedConditionPaths`, `comparesDottedName` and `omitRelatedConditions`.
  
  The server's `400 INVALID_FILTER` for those two answers carries `details` beside its sentence: `reason` (`relation_filter_limit` or `relation_filter_unsupported`), `field`, the reference field the request named, and `limit`. `@objectstack/types` exports the reader, `relationFilterRefusal`. Code, status and sentence are unchanged. Nothing to migrate.
- fdb397f: feat(ui): going back from a record to its list shows the last rows at once
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Going back from a record to its list shows the last rows at once, at the same scroll position, and reads the list again behind them. Before, the list came back empty and loaded from the start.
  
  An edit, an inline edit, a bulk edit or a delete made in the same tab is already in those rows; a write whose effect on them is not known (a server action or a flow, whether or not it asks for a refresh, an import, a related record) drops them, and the list loads as before. So does a write that leaves no row to show. With no connection the last rows stay, under a line that says they could not be refreshed, with Retry. A refused read, another account, another organization and five minutes all drop them. The flat table and its phone cards are covered; grouped tables, boards, calendars and the other layouts load as before.
  
  New public surface, all additive:
  
  - `@object-ui/types`: `DataSource.heldListReads` (`HeldListReads`, with `HeldListAsk`, `HeldListAnswer` and `HeldListMark`). `ObjectStackAdapter` implements it, and a data source without it keeps today's behaviour.
  - `@object-ui/core`: `subscribeActionWrites` and `announceActionWrite`. `ActionRunner` announces every action that ran on the server, and the flow dialog every step it sent.
  
  A column figure under the rows now has its currency from the first frame.
- 3181bcd: fix(list): a view saved from a list opens on the records that were on screen: toolbar filters, a removed grouping and a row colour are kept
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A filter picked on a list's toolbar chips was named as an unsaved change, but "Save as my view" did not store it, so the saved view showed every record. The chips' values are now conditions of the saved view, shown in its Filter row, where the reader can change or remove them. The same holds for "Save to this view" and for the "In a queue" toggle. On a shared view updated in design mode the row shows them as locked conditions, as it does every condition of a shared view; a default chip on screen at that moment becomes one of them. A relative date stays relative.
  
  Two more changes the same save lost are kept: a grouping the reader removed no longer comes back, and a row colour picked or cleared in the View settings menu is stored. And a filter condition left unsaved on a view, then gone when the view is opened again, is no longer stored by the next save.
  
  A chip the view itself turns on is no longer named as an unsaved change. Clearing one now is, and a view saved after that does not turn it on again.
  
  `ListView` gains one optional host property, `onToolbarFiltersChange`, which reports the conditions the toolbar's quick filters add to the view. Existing hosts need no change. Nothing to migrate.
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
- Updated dependencies [149c4cb]
- Updated dependencies [ea79a94]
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
- Updated dependencies [038c0ac]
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
- Updated dependencies [564d8c1]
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
- Updated dependencies [efee40a]
- Updated dependencies [b943379]
- Updated dependencies [3660fd5]
- Updated dependencies [e351710]
- Updated dependencies [95b6441]
- Updated dependencies [2aabcde]
- Updated dependencies [9da2e1e]
- Updated dependencies [f6d2af5]
- Updated dependencies [a9f5739]
- Updated dependencies [c579b87]
- Updated dependencies [8d116fc]
- Updated dependencies [0cb0179]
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
- Updated dependencies [e7bb065]
- Updated dependencies [307f74f]
- Updated dependencies [2a744ef]
- Updated dependencies [b3f4664]
- Updated dependencies [ba3541a]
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
- Updated dependencies [d606018]
- Updated dependencies [3918944]
- Updated dependencies [7a16dad]
- Updated dependencies [c3fb445]
- Updated dependencies [0fb3ab7]
- Updated dependencies [7006365]
- Updated dependencies [e01dbc4]
- Updated dependencies [0a52984]
- Updated dependencies [23085e9]
- Updated dependencies [3e3199c]
- Updated dependencies [2b031ff]
- Updated dependencies [8799680]
- Updated dependencies [5edf1d2]
- Updated dependencies [5edf1d2]
- Updated dependencies [c026b92]
- Updated dependencies [16d12a6]
- Updated dependencies [b33faa7]
- Updated dependencies [b86b000]
- Updated dependencies [7bce322]
- Updated dependencies [1be6a09]
- Updated dependencies [4d8be2c]
- Updated dependencies [c266f88]
- Updated dependencies [9405c19]
- Updated dependencies [1fd9f3a]
- Updated dependencies [ffe79a2]
- Updated dependencies [fde89f6]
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
- Updated dependencies [673116b]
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
- Updated dependencies [f5fbdc9]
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
- Updated dependencies [3b87790]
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
- Updated dependencies [5acb0c1]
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
- Updated dependencies [78f9776]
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
- Updated dependencies [c4219db]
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
- Updated dependencies [542cad5]
- Updated dependencies [641bbc0]
- Updated dependencies [7206756]
- Updated dependencies [3bdcd8d]
- Updated dependencies [ea4f68f]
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
- Updated dependencies [44f7ebc]
- Updated dependencies [d4f6018]
- Updated dependencies [05fd5b7]
- Updated dependencies [eee52ca]
- Updated dependencies [0bddcb5]
- Updated dependencies [c2033b3]
- Updated dependencies [66abe4e]
- Updated dependencies [92bdd8e]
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
- Updated dependencies [27e6408]
- Updated dependencies [fbdc7e2]
- Updated dependencies [b2322c1]
- Updated dependencies [dc42ca6]
- Updated dependencies [9ee11f3]
- Updated dependencies [ae0cffa]
- Updated dependencies [c07cc44]
- Updated dependencies [bb80438]
- Updated dependencies [84f3cac]
- Updated dependencies [2371607]
- Updated dependencies [810b0a1]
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
- Updated dependencies [05862f4]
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
- Updated dependencies [c876b20]
- Updated dependencies [5f34098]
- Updated dependencies [6ece3c6]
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
- Updated dependencies [7430353]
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
- Updated dependencies [73b1846]
- Updated dependencies [c6c2519]
- Updated dependencies [60f46a9]
- Updated dependencies [21b4e54]
- Updated dependencies [86fe3b8]
- Updated dependencies [5574993]
- Updated dependencies [5d83780]
- Updated dependencies [4f8503d]
- Updated dependencies [96aa58c]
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
- Updated dependencies [c492f82]
- Updated dependencies [17cede1]
- Updated dependencies [75748cd]
- Updated dependencies [43ae7ad]
- Updated dependencies [70ad9bd]
- Updated dependencies [59c24ef]
- Updated dependencies [94840c9]
- Updated dependencies [cbc872e]
- Updated dependencies [c040c39]
- Updated dependencies [ffb6be5]
- Updated dependencies [cb0254f]
- Updated dependencies [4df4d5b]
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
- Updated dependencies [f70d090]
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
- Updated dependencies [9e7787f]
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
- Updated dependencies [7808e32]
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
- Updated dependencies [dd42fd6]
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
- Updated dependencies [851cd74]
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
- Updated dependencies [4f1e653]
- Updated dependencies [9aee2ff]
- Updated dependencies [bde4f09]
- Updated dependencies [2449f54]
- Updated dependencies [52b2a5f]
- Updated dependencies [a04f8f0]
- Updated dependencies [9d3cc77]
- Updated dependencies [3024efe]
- Updated dependencies [3963479]
- Updated dependencies [ef43bf2]
- Updated dependencies [81f6e74]
- Updated dependencies [a19eb90]
- Updated dependencies [0bbceef]
- Updated dependencies [f59fee4]
- Updated dependencies [aac8660]
- Updated dependencies [dbf85d6]
- Updated dependencies [6d64f5b]
- Updated dependencies [3c314a6]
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
- Updated dependencies [bd6ece3]
- Updated dependencies [b12aad1]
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
- Updated dependencies [fd6356e]
- Updated dependencies [11ecb86]
- Updated dependencies [7ee0352]
- Updated dependencies [017c5ab]
- Updated dependencies [017c5ab]
- Updated dependencies [7b45a49]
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
- Updated dependencies [5054946]
- Updated dependencies [8b5c059]
- Updated dependencies [728082e]
- Updated dependencies [219f9b5]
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
- Updated dependencies [fcb51ad]
- Updated dependencies [9a8401c]
- Updated dependencies [3920095]
- Updated dependencies [103cf20]
- Updated dependencies [6a5061d]
- Updated dependencies [93c2c77]
- Updated dependencies [23b7133]
- Updated dependencies [6f54769]
- Updated dependencies [4815983]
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
- Updated dependencies [3e77fec]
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
- Updated dependencies [8368826]
- Updated dependencies [4cc9fda]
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
- Updated dependencies [d7e797b]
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
- Updated dependencies [84b3355]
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
  - @object-ui/plugin-grid@19.1.0
  - @object-ui/react@19.1.0
  - @object-ui/components@19.1.0
  - @object-ui/types@19.1.0
  - @object-ui/fields@19.1.0
  - @object-ui/plugin-detail@19.1.0
  - @object-ui/permissions@19.1.0
  - @object-ui/mobile@19.1.0

## 19.0.0

### Minor Changes

- f98f18c: feat: an object's `userActions.exportCsv: false` hides the console's Export entry
  
  Clause-②: yes
  Metadata-protocol: semantic
  
  `userActions.exportCsv` on an object now does what the Studio object form says it does. Set to `false`, the console offers no Export entry for downloading that object's data, in any of its formats (CSV, XLSX, JSON):
  
  - the object grid hides its toolbar Export menu, and the table's own CSV button that `operations.export: true` turns on;
  - the list view hides Export in both toolbar forms, the wide toolbar's button and the Display panel's export footer;
  - a dataset report hides its Export control when the dataset's base object sets it.
  
  A view's export of the picture it draws is not covered: a Gantt view's PNG and PDF buttons stay.
  
  Every surface reads one verdict, the new `isObjectExportOffered(objectSchema, effectiveApiOperations)` from `@object-ui/core`: the authored `exportCsv` over the object's `managedBy` default, ANDed with the caller's effective `export` API operation. Before this change the grid's toolbar menu, the list view and the report read the effective operation but not the object's bit, and the grid's table CSV button read neither half (only `operations.export`), so `exportCsv: false` changed nothing. Export is a read, so the verdict is not a row of `AFFORDANCE_GRANTS` and asks no `can(object, verb)`: the caller's export grant reaches the console through the effective `export` operation, which the server derives from `list` and `allowExport`.
  
  An object that does not author the key keeps its Export entries, since every `managedBy` bucket still defaults `exportCsv` to `true` (ADR-0103), with one change: the grid's table CSV button (`operations.export: true`) now also follows the effective `export` operation, as the toolbar menu beside it already did. So a viewer whose effective operations exclude `export` no longer sees that button, even on an object that authors nothing. The setting hides the entry and is not a permission: no export request is refused because of it, and who may export is still the permission set's `allowExport`. The report reads the base object's definition through the report's data source, and a report whose source cannot serve one keeps its Export control.
  
  The spec's `exportCsv` description and the Studio form's help text now say this; the form's English help text bundle in `@objectstack/platform-objects` is regenerated to match, and the translated locales keep their wording. The liveness ledger grades `userActions.exportCsv` `live`, so an authored `exportCsv: true` no longer raises the `liveness-dead-property` warning at `os lint` / `os validate`. Nothing needs migrating.
- 811858c: feat(list): a list's cells are selected by a click and edited by a double-click, Enter or typing, with no inline-edit toggle
  
  Clause-②: yes (widening)
  Metadata-protocol: semantic
  Skills-docs: none — `skills/objectstack-ui/rules/list-views.md` already teaches that inline editing is on by default for a user who may update the object, with `userActions: { editInline: false }` as the opt-out, which the list page now does with no toggle; no skill teaches the toggle or a single-click edit.
  
  **The list page (`ListView`) has no inline-edit mode and no toggle.** Its grid is editable in place wherever the reader may update the object and the view does not declare `userActions.editInline: false`; a view's boolean `inlineEdit` still folds into that switch, so `inlineEdit: false` reads off and `inlineEdit: true` reads on. Before, a view that declared neither opened read-only with an "Edit inline" toggle in the toolbar and in the Display menu, the mode lasted for the session, and a click on a cell edited it. Both toggles are gone, and `ListViewProps.onInlineEditChange` is deprecated and never called; the console stops passing it.
  
  **The select-first cell model** (`data-table`, behind the new `GridCellSelectionProvider` in `@object-ui/components`; `ObjectGrid` mounts it when its host passes the new `cellSelection` prop, and `ListView` passes it for every `object-grid` view it draws, on the hosts listed below):
  
  - A click selects a cell (a ring around it) and neither edits it nor opens the record. A link the cell draws (the name, a lookup, a phone or an email) keeps its own click. A touch tap opens the record and never edits in place.
  - Double-click, Enter or F2 edits, keeping the value with the caret at its end; typing a character replaces the value with it (a picker or a date opens instead); Backspace or Delete clears the cell and saves at once, and a required field keeps its value and says it is required (objectstack#36023).
  - While editing, Enter commits and stays on the cell (objectstack#36023), Tab and Shift+Tab commit and move right and left, Escape cancels and keeps the cell selected; in a multi-line editor Enter is a new line and Ctrl/Cmd+Enter commits. Commits are the grid's staged edits, saved by the row's Save and Save All as before.
  - On the selected cell the arrows and Tab move the selection, Space opens the record (a checkbox cell flips and commits instead, as a second click on it does), Ctrl/Cmd+C copies, Ctrl/Cmd+V converts the text to the field's type and commits it, and Escape clears the selection.
  - An input method's composition is kept whole: keys pressed while composing, and the 229 Enter Safari raises after it, never commit, cancel or move, and a composition started on a selected cell opens the editor with the composed text. This guard applies to every `data-table` editor.
  - A cell that opens no editor says why on the cell: the field is read-only, calculated or not editable in a list, the reader may not edit the field, these records or this record, the view turned editing off, or the record is locked by an approval. The approval lock is read from the approvals service's per-record lock when a cell of the row is selected, through the record page's rule (`resolveApprovalLock`); until it answers, the row's `approval_status` stands in only where the view fetches that column, which a view that authors its columns does only when a column, a row predicate or a grouping names it.
  
  Every grid a `ListView` draws has this model, because `ListView` passes `cellSelection` to each `object-grid` view: the console's object list pages, interface list pages, the object data page (`/apps/:app/:object/data`), the Studio Data pillar's records artboard, and every `list-view` block, whether an SDUI page node or a `ListView` on a `kind: 'react'` page; a grid no `ListView` draws mounts no provider and keeps its click-to-edit (`singleClickEdit`) and click-to-open behaviour unchanged: an authored `object-grid` node, `ObjectView`'s own grid (the `object-view` block, or a host that passes no `renderListView`), a related list, a dashboard table, the record picker and the designer's grids.
  
  On every `ListView` grid (the select-first model) the table's trailing edit column, which holds a changed row's Cancel and Save, is drawn only while a row has changes, so the list at rest ends on its last data column. `@object-ui/core` exports `resolveAffordanceGrant`, the grant half of `resolveAffordance`, which the list cell's read-only reason reads.
  
  New locale keys, in every pack: `table.cellReadOnly` and `grid.readOnlyReason.*` (nine reasons). No key is removed: `list.inlineEditShort` and `list.inlineEditLabel`, the toggle's words, stay in every pack, though the list no longer draws the toggle.
- d6be99d: feat(console)!: an object's list opens a record one way — the name opens the page, the hover icon opens the side panel; `navigation.mode` is deprecated
  
  Clause-②: yes (narrowing)
  Metadata-protocol: semantic
  
  <!-- adr-0087: not-required (runtime-export-retired @object-ui/components#NavigationOverlayProps.maximizable, @object-ui/plugin-list#ListViewProps.recordOpen) the retired operands are a prop of the drawer component and a host prop of the list, in published ui package entries; no packages/spec schema, no registered node type, no ADR-0087 conversion surface and no stored shape names them, so there is nothing for `objectstack migrate meta` to rewrite -->
  
  **BREAKING** for a host that passed `NavigationOverlay` its `maximizable` prop or passed `ListView` a `recordOpen` choice. The maintainer ruled one way to open a record from an object's list, with no setting (「这样就不需要任何设置」), and deprecated `navigation.mode` (「废弃」).
  
  On a Console object list the record's name now opens the full record page, and the icon shown beside the name while the row is hovered (「在侧边打开」 / "Open in side panel") opens the record in the drawer over the list. There is no setting to choose between them: the Display menu's 「打开记录：抽屉 / 整页」 section and the browser-kept preference behind it are gone. A touch screen has no hover, so there the name opens the page. A ⌘/Ctrl or middle click on the name still opens the page in a new tab.
  
  The drawer is a card floating 8 px clear of the window's top, right and bottom edges, rounded and shadowed. Its full-width "maximize in place" state is gone (a reload lost it, and the full page is the wide face): the bar's one ⤢ opens the full page. The page's 「收为抽屉」 / "Collapse to drawer" hop is gone with it.
  
  A page the list opens remembers the list in its history entry (`location.state.from`): the list's URL (view, filters, sort, search, grouping, page), its view's name, the rows it showed and, new here, the count its query matched (`total`). A reload of the tab keeps it, and going back to that URL restores the list's scroll position. A page opened any other way carries none.
  
  `navigation.mode` (`NavigationConfigSchema.mode`) is deprecated on an object's list (`@deprecated`, `[DEPRECATED]` describe; ADR-0087 D3 semantic entry `navigation-mode-record-open-deprecated`). The key stays in the shape and every value still parses, so existing metadata loads. On an object's list (a list view, an object's `listViews`) `drawer`, `page` and `new_window` change nothing: a view that declares one behaves as a view that declares nothing. `none` keeps "rows open nothing", because a read-only list that started opening records would be a regression nobody chose; prefer `navigation: { preventNavigation: true }`. `navigation.openNewTab: true` stays live: on an object's list the record's name then opens the full page in a new tab, and the list stays. A page's blocks that carry `navigation` (a list block, the timeline, an embedded view) still honour `drawer`, `page` and `new_window` as before: keep the key there.
  
  The i18n keys `list.recordOpen`, `list.recordOpenDrawer`, `list.recordOpenPage`, `list.optionsMenu.recordOpenAlwaysPage`, `detail.collapseToDrawer` and `console.objectView.openAsPage` are removed from every pack, and `console.objectView.openInSidePanel` is added.
  
  What leaves, and what to write instead:
  
  - FROM `NavigationOverlayProps.maximizable` TO nothing, in the components package: the drawer has no full-width state. Fix: delete `maximizable`; the drawer's ⤢ opens the full page.
  - FROM `ListViewProps.recordOpen` TO nothing, in the list plugin: the Display menu has no Open records section. Fix: delete `recordOpen`; the list opens a record one way.
- 73f2cf4: feat(kanban): the board's own 视图设置, a lane header 「+」 and 「⋯」, and a lane statistic and card toggles on `KanbanConfig`
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  `KanbanConfigSchema` gains three optional keys, none with a default; a view that declares none of them renders as before:
  
  - `summary` — a lane statistic drawn at the foot of each lane (`KanbanLaneSummary`): `{ type: 'count' }`, or `{ type: 'sum', field }` of a number field over the cards the lane has loaded, not every record of the lane; `{ type: 'none' }` shows nothing. It takes precedence over `summarizeField`. A sum over a lane holding more cards than were loaded says so (「仅已加载的卡片」). The whole-lane sum, and average, minimum and maximum, wait for a server lane read (#36520).
  - `showFieldLabels` — absent means `true`: a card names each field beside its value; `false` draws the values alone.
  - `hideEmptyFields` — absent means `true`: a card leaves out an empty field; `false` keeps its line.
  
  On a board, the view settings show the lane field, which lanes show and in what order, the card fields (order, hide, add), the two card toggles and the lane-foot statistic, in place of the table's columns, group, row height and row colour. Each change applies at once and is held as the list's draft until Save. Each lane header gets 「+」 (a new record with the lane prefilled; an empty lane also gets a 「+ New」 row) and 「⋯」 (collapse, kept in this browser; hide). Hiding a lane moves its cards into 「未分类」, as `kanban.lanes` (#28211) always has, and the menu and the lanes list say so. The lane field picker offers select and radio fields; collapse is kept per reader, object and view. The Console now relays the view's `kanban.lanes`, which it used to drop, and both producers of the board node (`ListView` and `ObjectView#generateViewSchema`) relay the three new keys. `ObjectKanban` takes the host's `laneMenu` request (`KanbanLaneMenuRequest`). `@objectstack/lint` walks `kanban.summary.field` and refuses a `sum` over a field that is no number, a yes / no field included (`list-view-summary-field-type-refused`). Saving a board whose view declares no `kanban` block stores the lane field the board draws with the changed keys.
- f722411: feat(kanban): a card footer with each record's open comment threads and attachments (`kanban.cardFooter`)
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  `KanbanConfigSchema` gains one optional key with no default; a view that does not declare it renders as before, and reads nothing more:
  
  - `cardFooter: { comments?: boolean, attachments?: boolean }` — the counts each card shows at its foot. `comments: true` shows how many of the record's comment threads are open (top-level and not resolved), the number the record page's comments icon shows with two exceptions: a reply whose parent was deleted is not counted (the record page shows it as a thread of its own), and a comment written before the record pair (`object_name` + `record_id`) existed is not counted until `os migrate comment-parent-pair --apply` has stamped it (the record page reads by `thread_id`). `attachments: true` shows how many files are attached to the record. A count of zero draws nothing. An unknown member is refused by name, so a later foot item is one more member.
  
  Each count is read once for the whole board, in one grouped read per counted object over the cards the board has loaded, never one read per card, and under the reader's permissions: `sys_comment` grouped by `record_id`, asked only on an object whose discussion is on (`enable.feeds`), and `sys_attachment` grouped by `parent_id`, asked only on an object that takes files (`enable.files`). A refused read draws no count. A cut answer (the door's default page size, `OS_DATA_DEFAULT_PAGE_SIZE`) is never read as the whole set: the reader asks again, still grouped, over the cards the answer did not name, up to `MAX_COUNT_ROUNDS` (20) reads in all; a card still unnamed after that draws no count. The counts are asked again when the board reloads and when a comment or an attachment is written (the data-invalidation bus), and a card already counted keeps its count while a new set of cards is asked. The record Attachments panel now announces an upload and the uploader's own delete on that bus, since both go through the storage route rather than the data source; the record page announces a thread resolved or reopened (the resolution door) and a member's delete of their own comment (the own-comment door) the same way. The reader is shared in `@object-ui/plugin-detail` (`useRecordCounts`, with `askRecordCounts` and its bound `MAX_COUNT_ROUNDS`, `compileCommentCountQuery`, `compileAttachmentCountQuery` and `readRecordCounts`), so a list row can use it next.
  
  On a board, 视图设置 offers 「显示评论数」 and 「显示附件数」 beside the two card toggles, each only where the object has that count; both start off. Both producers of the board node (`ListView` and `ObjectView#generateViewSchema`) and the Console relay the key.
- acf3b33: feat(spec)!: actions that act on many records are placed at `selection`; the object's `actionLayout.selection` orders the selection bar, and a list view's `bulkActions` is retired
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered view-bulk-actions-to-action-selection -->
  
  **BREAKING** for metadata that lists bulk actions on a list view:
  
  - **`view.list.bulkActions` / `object.listViews.*.bulkActions` is refused at parse** (and authoring it is a `tsc` error). FROM `list: { bulkActions: ['mark_done', 'recalc'] }` TO `locations: [..., 'selection']` on the actions `mark_done` and `recalc`; when the order the lists gave is not the default (by `order`, then declaration order), also `actionLayout: { selection: { pinned: [...], more: [...] } }` on the object. Fix: run `os migrate meta --from 18` to list the edits; `--write` applies the ones it can prove (strip the key, add `'selection'`, write the arm), and hands back as a TODO an object whose lists disagree on order or need an arm on an object the stack does not declare. A list that names `delete` (the grid's built-in bulk Delete) keeps its view's Delete: on a view with authored `bulkActionDefs`, which switch the built-in Delete off, the conversion adds a `{ name: 'delete', operation: 'delete' }` def.
  - **Multi-select now shows the same actions on every grid view of an object**: every action placed at `selection`, in the arm's order. A view's own `bulkActionDefs` lead the bar while the object sets no `actionLayout.selection`; with the arm set only its `pinned` names are buttons, and the defs lead the bar's 「More」 (an authored def claims its name). Where the conversion writes the arm, a view's defs move from the bar's buttons to its 「More」. A view that listed none of them now draws them too. The built-in bulk Delete follows the object's delete permission, not a view's list: a grid draws it wherever the object allows a delete, on every view with no `bulkActionDefs`, and a view with authored defs draws it only through a `{ name: 'delete', operation: 'delete' }` def; `actionLayout.selection.pinned: []` moves it, and every other action, into the bar's 「More」. **This is a change** (maintainer ruling 7268555255, accept and declare): a view whose list named actions but not `delete`, with no defs, used to hide the built-in Delete and now draws it for anyone the object lets delete. Measured: `showcase_field_zoo`'s `default` and `gated_columns` views (administrators only), and in HotCRM `crm_lead` `all_leads` and `crm_contact` `all_contacts` (Sales Manager and System Administrator). `os migrate meta --from 18` names each such view in a notice.
  - **`@object-ui/types` `ListViewSchema.bulkActions` is `never`**, and the `list-view` block's `bulkActions` input is removed. The `object-grid` block's own `bulkActions` / `batchActions` props are unchanged.
  - **A `record:quick_actions` bar's own `location` does not take `selection`.** The bar accepts the same set as before this change (`record_page`, `record_row`, `record_related`, `record_section`, `list`); `location: 'selection'` is refused at parse with a prescription naming those single places, because the selection bar belongs to the grid. Studio's location dropdown and the published SDUI manifest offer the same set.
  - **An action written on a page component does not take `selection` either.** `action:button` / `action:icon` `locations`, an `action:group` member's `locations` and the group's own `location` filter (`PageComponentActionLocationSchema`) accept every action location but `selection`, refused at parse with a prescription naming the places they take: such an action runs once, with no selection. The `action:group` registration in the SDUI manifest offers the same set.
  - **`action-dispatch-contract-mismatch`** now judges an action placed at `selection` (one dispatch per selected record) against its declared `execution`; an action placed at `selection` that declares `execution: 'aggregate'` is refused, with the fix "move it from `selection` to an aggregate `bulkActionDefs` entry".
  
  The retirement kit: the tombstone's prescription (parse and `tsc`), the protocol-19 conversion `view-bulk-actions-to-action-selection`, the `RETIRED_KEYS_BY_MAJOR` entries `ui/ListView:bulkActions` and `ui/ObjectListView:bulkActions`, and the semantic entry `view-bulk-actions-declared-on-the-action`. A stored `view` row arrives without its object's actions, so the conversion leaves it as stored and reports a TODO; sources and package artifacts that carry the actions beside the views are rewritten.
- 8f141a2: feat(kanban): a lane's sum, average, minimum and maximum cover every record of the lane, computed in the query
  
  Clause-②: yes
  Metadata-protocol: semantic
  Skills-docs: follow-up #36422 (skills/objectstack-ui/rules/list-views.md teaches the board lane summary, now including avg / min / max)
  
  A stored `kanban.summary` of type `sum` now totals every record in the lane (computed in the query) instead of the loaded cards; where the board cannot ask the server, no figure is drawn.
  
  A board's lane foot statistic, `kanban.summary`, now takes `{ type: 'avg' | 'min' | 'max', field }` beside `none`, `count` and `sum`, and every one of `sum`, `avg`, `min` and `max` covers all of the lane's records:
  
  - **One grouped aggregate, no fetch-then-add.** The board asks ONE aggregate over its own query — its filter and its host's search, grouped by the lane field — through the data door a grouped list view's headers already ride (`DataSource.queryGroupHeaders`, `POST /data/:object/query`). A lane longer than its page (50 records) shows the whole lane's figure; the "loaded cards" label is gone. Records with no lane value, and records in a value that is no lane, are folded into the trailing "Uncategorized" lane. A lane with no record shows `0` for a sum and no figure for the other three; a lane that holds records but that the answer has no group for (the door can cut the group rows under a deployment's default page size) shows no figure rather than `0`. A whole answer needs the door to hand back that the rows were cut: follow-up #36870.
  - **Under the reader's permissions.** The platform runs the aggregate with the reader's row filter, and refuses an aggregate over a field the reader may not read; the board asks nothing for such a field, and a refused read draws no figure.
  - **No figure rather than a partial one.** A data source without `queryGroupHeaders`, or a filter the read cannot repeat, draws no `sum` / `avg` / `min` / `max` figure. Over cards a host hands to the board, a `sum` is still added up on the board and the other three draw nothing. Known gap, follow-up #36871: the list view hands a board whose lanes it cannot know before the query (lanes over a lookup field, a view with grouping) its fetched page, so there `sum` totals that page, unmarked.
  - **`@objectstack/lint`** judges `avg`, `min` and `max` the way it judges `sum` (`list-view-summary-field-type-refused`): the aggregate × field-type table's row for that function over the field's declaration, less the boolean class, which it now reads from the spec (`BOOLEAN_VALUE_TYPES`) instead of listing `boolean` and `toggle` itself. The list view's lane-statistic picker reads the same class, and now offers and names `avg` (Average), `min` (Minimum) and `max` (Maximum) over the number fields it offers for `sum`; the locale packs carry the three names and drop the retired loaded-cards label.
  
  A stored `sum` keeps its key and its field; what it draws is now the whole lane's total where it drew a total over the loaded cards before, and no figure over a data source that cannot answer the lane read.
- c3da753: feat(ui): the field hand lock (`uiReadonly` / `uiReadonlyWhen`) holds on the Gantt, the timesheet cell, the calendar quick-create and the palette prefill
  
  Clause-②: no
  Metadata-protocol: semantic
  
  A field a person may not edit by hand (`uiReadonly: true`, or `uiReadonlyWhen` true over the record) now stays locked on the console surfaces that still wrote it:
  
  - **Gantt.** A bar's drag and edge resize, the progress handle, the title and dates edited in place, the auto-schedule and the conflict reschedule, undo and redo, and a drawn dependency link all read the one verdict of `@object-ui/core` (`fieldReadOnlyByHand`) over the stored record, with the shell's predicate scope. A write that would change a locked field is refused: nothing is sent, the bar goes back and a toast gives the read-only reason. A locked field the write only echoes back (an in-place title edit carries the dates and progress too) is dropped from the write, so the rest still saves. A field locked on every record also closes the gesture before it starts: a move closes when either date is locked, a resize only when both are (the locked edge is refused on the write), and the progress handle and the link tool close with their own field.
  - **Timesheet.** A cell whose record's value field is locked by hand is drawn read-only, so it cannot be edited or cleared. A row, date or value field locked on every record closes the create, so the empty cells and **Add row** are not offered.
  - **Calendar quick-create.** A click on an empty day or a range drag no longer writes a field locked by hand on every record. Where the title or a date field the dialog writes is locked, the gesture opens the full create form instead (a locked date field is not prefilled there). A required locked field is left out of the dialog's write so the server applies its `defaultValue`; one with no default sends the gesture to the full form too.
  - **Command palette.** The create-as prefill skips a field that is `uiReadonly`, as it already skipped a `readonly` one; a create is judged by the static half only, as the create dialog judges it.
  - **List view.** A kanban board whose block names no `groupByField` takes the object's lifecycle field as its lanes; the operands of that field's lock predicates are now read with the rows too, so a card drag is judged over the whole record.
  
  A kanban drag on the swimlane layout writes only the lane (column) field, never the swimlane field; that is now pinned.
  
  Not yet covered: the in-app assistant acting for a person. Its writes run in the AI service, which does not read the hand lock, and the field descriptions now say so. Every other console surface a person edits through honours the hand lock, and the `uiReadonly` / `uiReadonlyWhen` descriptions and the MCP `describe_object` guidance say that. Writes through the API, import, actions and flows are unchanged: only the server lock (`readonly` / `readonlyWhen`) binds them.
- d07ece7: feat(plugin-list, plugin-audit): a scroll-loading list view that hides its record count no longer asks for the total, and the audit log opens without counting the ledger
  
  Clause-②: yes (widening) — one new optional host prop, `onTotalDeclined?: () => void`, on `@object-ui/plugin-list`'s `ListView` (`ListViewProps`); `onTotalChange` keeps its `(total: number) => void` signature; nothing removed or narrowed
  Metadata-protocol: semantic
  
  `showRecordCount: false` now also stops the count where nothing on screen reads it. An ungrouped grid view with no declared `pagination` loads as it scrolls; when that view also declares `showRecordCount: false`, the list view sends the declined total (`count=false`). The server then skips the `count(*)` it otherwise runs over the whole filtered table beside every window, and the list pages on "the last window came back full". On a large table the list opens at the speed of one window of rows.
  
  - A view that hides its count but keeps a numbered pager (declares `pagination`) still asks for the total, which its pager needs.
  - A grouped grid, and a list shown in a page region's compact or capped posture, still ask for it.
  - On the declined path no surface prints the rows loaded so far as a record count:
    - the grid footer's summary row prints no 「Count N」, asks the server for no whole-set figure (that query would scan the set the list declined to count), and labels each declared figure (sum, average, …) as over the rows on screen, `Sum (this page)`; once the last window is in, the loaded rows are the set and the footer reads as before;
    - `ListView` never calls `onTotalChange` on the declined path; it calls the new optional `onTotalDeclined()` once per settled load instead, so a host drops a count an earlier view gave it (a page tab's badge gets no number);
    - the record drawer and the record page a declined list opens step ↑ ↓ through the loaded rows with no 「N / M」 counter (the page's `from` state carries `totalUnknown: true` in place of a total).
  
  `sys_audit_log`: every declared list view (`recent`, `writes_only`, `auth_events`, `record_views`, `config_changes`, `all_events`) declares `showRecordCount: false` and no longer declares `pagination`. Setup → Audit log loads as it scrolls, with no "N records" figure and no page numbers; `all_events` loads in windows of the default page size instead of 100. Opening the audit log no longer reads every ledger row for a total (measured at 1.7 s cold on 200k rows on SQLite, with every other request stalled meanwhile; the window itself is a few milliseconds).
  
  The standalone audit page (`/system/audit-log`) pages on the row past its window and never read the total; it now declines it too.
  
  To get the old behaviour on your own view, keep `showRecordCount` unset (or `true`), or declare `pagination`.
- 42bf4c9: feat(plugin-list): a list view that declares no `exportOptions` offers export
  
  Clause-②: no
  Metadata-protocol: semantic
  
  A list view used to offer its Export entry only when the view declared `exportOptions`, so most lists offered Import and no Export. A list view now reads an absent `exportOptions` as the empty block: the toolbar's Export button, the Display panel's export entries and the page bar's Import / Export menu offer the default formats, `csv` and `json`. `xlsx` is offered where a view lists it in `formats` and the server stream delivers it, as before. A declared block behaves as before.
  
  Who may export is unchanged. The permission set's `allowExport` grant reaches the list through the object's effective `export` operation (`/me/permissions` `apiOperations`): a user whose permission sets do not grant it sees no Export entry on any list, and the server refuses the export request.
  
  To keep a view without export, declare `exportOptions: { formats: [] }` on it. To take export off every view of an object, set the object's `userActions.exportCsv: false`.
  
  An `object-grid` page component that names an object reads an absent `exportOptions` the same way: it offers `csv` and `json` by default, and `xlsx` only where it lists it in `formats`. Declare `exportOptions: { formats: [] }` on it to turn its export off.
  
  The upgrade guide carries the change as the semantic entry `list-view-export-on-by-default`.

### Patch Changes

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
- f71d488: feat(fields): a quantity displays with its unit's label and display decimal places in grid, form and detail (ADR-0158 R1 display)
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  A `number` field that declares `unitConfig` now draws its unit beside the number on every face: grid and list cells, the record page (sections, highlights, the quick-look panel, related lists), and the form, both read-only and beside the edited box. A `fixed` quantity shows its one unit; a `record` quantity shows the unit its row's code field holds, and the list, grid and related-list reads fetch that field (and the row's organization) even when no column shows it. A `text` field declaring `unitConfig: { unitMode: 'code' }` shows the code's label.
  
  - A standard code (`KGM`, `H87`, …) shows the platform's name for it in the reader's locale; an organization code shows its `sys_unit` label. `@objectstack/spec` now exports the English base name of every standard code, `STANDARD_UNIT_NAMES` and `standardUnitName(code)`, beside `STANDARD_UNITS`. `@objectstack/platform-objects` serves each locale's names through the i18n service, as `messages.standardUnit<CODE>` in every platform bundle, and a reader without a translation falls back to the English base.
  - Decimal places: a standard code takes its organization's `sys_standard_unit_setting` row, an organization code its `sys_unit.decimal_places`. The row is the record's own organization's, never merely the first one returned. The field's `scale` is the ceiling (ADR-0158 L4). The number is drawn at that fixed width, rounded half away from zero (ADR-0158 Open item 6, ruled A): `1.5` beside a unit of 0 places reads `2`. Only the display rounds; nothing is rounded at write, and footers, exports and the API keep the exact value.
  - A retired organization unit, and a unit whose row the reader may not read (an external member holds no `sys_unit` read), show the bare code, never an error.
  - One resolver (`resolveQuantityUnit` in `@object-ui/core`) and one formatter (`formatQuantity` in `@object-ui/fields`) serve every face.
  - `@object-ui/types`: `unitConfig` is now an authorable key on `FormField` and `FormFieldSchema` (by reference to the spec's `FieldSchema.unitConfig`, beside `currencyConfig`), so `objectui validate` accepts it on a hand-authored form field. The tolerant face now checks its value against the spec's `UnitConfigSchema`, where before it passed as an unknown key. On the form face the `number` widget reads it, and on a `text` field `unitMode: 'code'` makes the text widget the unit picker.
  - A unit code field is chosen, never typed (ADR-0158 Open item 8): a `text` field declaring `unitMode: 'code'`, and the `unitField` a `record` quantity on the same form points at, draw a searchable picker (`UnitCodeField`) of the organization's non-retired units and the standard codes, each by name and restricted to the declared `unitDimension`. It stores the code; read-only, it shows the unit's name. `@object-ui/core` exports the option list (`unitPickerOptions`) and the pointer helpers (`quantityUnitCodePointers`, `withUnitCodePointer`, `declaresUnitCode`).
- 9e02112: fix(plugin-list): a list page reads its first page once on a cold load, also when the view definitions arrive after the first read
  
  Clause-②: no
  Metadata-protocol: none
  
  Opening a list no longer sends the same first-page request twice when the saved view definitions answer after the list has already started reading: a host that hands over an equal view again (a fresh `data` block of the same content) no longer re-arms the read. A real change still reads again: the view's filter or sort, a view switch, or the reader's own filter or sort.
- e01b8be: feat(console): the list page's frame — a 44px page bar, a 40px view bar, a denser grid and per-column totals in the grid's own last row
  
  Clause-②: no
  Metadata-protocol: none
  
  The object list page is redrawn around two bars and a denser grid (objectstack#35548, the first card of the list-page epic):
  
  - **Page bar, 44px.** The object's icon in one colour and its name on the left; ⋮ and 「+ 新建」 on the right. The object's description, Import and Favorite moved into ⋮.
  - **View bar, 40px.** The view switcher is one trigger on the left, reading the view type's icon, the view name, the record count and a caret (the count beside the name returns, after objectstack#34603 removed it). 「筛选」「排序」「选项」 are text buttons on the right beside the search icon, and open the same panels as before; below `sm` they stay icons. The kanban and every other view type draw the same two bars. An empty condition row under the bar takes no height.
  - **Grid.** A 32px header and 33px default rows, 13px on the header, the cells and the bar buttons, faint row lines, no rule after the first column, and the frozen-column shadow only once the grid scrolls sideways. The row ⋮ trigger is 24px so it fits the row. Lookup values read as small chips, money and number columns (a money formula with `returnType: 'currency'` among them) align right with tabular digits, and select labels keep their colour at lower saturation.
  - **Totals.** Column summaries are drawn as the table's own last row, each figure under its column (so they line up at any width and are never covered by pinned columns), led by 「计数 N」; the separate footer line and its doubled colon are gone.
  
  `DataTableSchema` gains one host-only runtime slot, `summaryRow` (`{ lead?, cells }`), which `ObjectGrid` fills; like `rowGroups`, the zod face refuses it by name, so it is not authorable. New locale keys: `list.options`, `grid.summary.countLead`.
- 238661f: feat(list): the list's options panel is a menu of second levels, and the view dropdown creates a view in place
  
  Clause-②: no
  Metadata-protocol: none
  
  **The options panel (选项) is a menu.** Each row names a setting on the left and shows its current value on the right, and opens a second level: the view name, Layout, Fields (「已显示 N 个」), Grouping, Row color, Row height (紧凑 / 标准 / 宽松), and More (how records open, row numbers, inline edit). On a phone a Sort row is added, as before. The Layout level lists every layout the view offers as one choice each, at any count. The Fields level is the list's shared field list (the one 筛选 and 排序 open), as the view's field manager: a search box on top; the shown fields are listed in their order, can be dragged (or moved with the arrow keys) and hidden by their eye, and the hidden fields sit below, where one click shows a field again or adds a readable field the view does not list. Only fields the reader may read are offered. The footer reads 「恢复默认」 and 「刷新」, and — on one of the reader's own views that differs from what it stores — 「保存」 beside 「恢复默认」, which writes the list on screen into that view (as the 「已个性化」 marker's 保存 does); in the console 「恢复默认」 is the marker's reset, dimmed while there is nothing to restore. The view name at the top is renamed in place by the view's owner, or by an admin on a saved shared view; opening the menu does not put the cursor in it. Fields reorders the grid's columns through the same state a header drag writes, and Row height on a gallery picks its card size by name; every icon button has a name; the developer note under Open records is gone. These settings stay the reader's own preference, stored as before.
  
  **The view dropdown** keeps its search and lists one row per view, led by its type's icon, with the reader's own views (我的视图) and the shared views in groups of their own; a long name wraps instead of being cut. 「添加视图」 at the bottom turns the dropdown into a create card (the separate 「另存为我的视图」 entry and its name dialog are folded into it; the full Create View dialog stays reachable from 「管理视图」): a name, the view type (with icons), the one field the type needs (kanban: the group field; calendar: the date field), 「包含当前的筛选和排序」 while the list holds unsaved conditions (on by default), and — for a reader who may create shared views — a personal / shared switch. The one field a type needs defaults to one the list shows (a kanban groups by 阶段 on a list that shows it, not by a hidden status-like field). 「创建」 creates one of the reader's own views by default and opens it; a shared view goes through the existing draft-and-publish door unchanged. No machine name is asked for: a unique one is generated from the name. A kanban or gallery created this way lists the view's columns as its card fields, as the add-view door does.
  
  The fields count label (`list.optionsMenu.fieldsShown`) is a count family in every pack. Keys no surface reads any more are dropped from every pack: `list.recordOpenNote`, `list.recordOpenDeclaredPage`, `view.switcher.all` and `view.switcher.saveAsMyView`.
- d96c878: feat(list): the object list page has no Actions column; a selection swaps the page bar, and a list with no declared pagination loads as it scrolls
  
  Clause-②: no
  Metadata-protocol: none
  
  - **No Actions column on the list page.** The list's rows carry no control: no Actions column and no "⋮" at the row end, on hover or at rest. A row's actions are reached by selecting it or by right-clicking it. Grids outside a list page (related lists, page blocks, the record drawer) keep their Actions column and their bottom bulk bar.
  - **Selection in the page bar.** Ticking rows swaps the page bar to 「对象名 / 已选 N 条」, Cancel, and the actions for what is selected: one record shows its own row actions, two or more show the bulk actions. The first two are buttons (in the order the actions are declared, by their `order`), the rest are behind "⋮", and Delete is never a button. Cancel, or clearing the selection, brings the page bar back. The bottom bulk bar no longer floats over the list on the list page.
  - **Context menu.** In a row's menu (its context menu, and the "⋮" where one is still drawn) Delete is the last item, after a separator, in the danger colour; a selection's menu closes with its destructive actions the same way.
  - **Checkboxes.** The whole leading cell toggles a row, and Shift extends the selection over the rows between the last toggled row and this one.
  - **Scroll loading.** A grid list view that declares no `pagination` draws no pager: it loads 50 rows and the next 50 as the list nears its end, and shows the match total beside the view name. With every loaded row ticked, the page bar offers 「选择全部 M 条」 (capped at 5000 as before). Opening a record on its own page and coming back returns to the same place in the list. A view that declares `pagination` keeps its pager. Footer totals are still computed by the server over every matching record.
- 598a34d: Clause-②: no
  Metadata-protocol: none
  
  fix(list): the list page lines up on one 16px left edge; the checkbox column is 40px at any width; no row numbers
  
  The list page drew five different left edges, and on a list with more columns than fit, the selection column was squeezed to the checkbox's own 16px, flush against the left of the page. Now the page bar's object icon, the view bar's view icon, the header's select-all box, every row's checkbox and the footer's record count all start 16px in, and the selection column is 40px (16px in, the 16px box, 8px before the first column) on a list that scrolls sideways, on one that fits, and after scrolling sideways and back. The view bar's last text trigger ends 16px in, where the page bar's button ends.
  
  The grid no longer draws row numbers unless a host asks for them (`showRowNumbers`): each row's leading cell is its checkbox, shown at rest rather than on hover. This applies to every grid, the list page, related lists and the designers' grids among them. The list page's Options menu no longer offers a 行号 (Row numbers) switch, the 「已个性化」 (Personalized) marker no longer names row numbers, and `ListView` drops its `defaultRowNumbers` host prop; the `list.rowNumbers` and `console.objectView.personalizedParts.rowNumbers` keys leave every language pack.
  
  A non-selectable grid with a row click drew a hover 「打开 ›」 (Open) button in its row-number cell; with row numbers off by default that button now appears only where a host opts into row numbers. Clicking the row, and Cmd/Ctrl-clicking it, still open the record.
  
  Removed from `@object-ui/plugin-list`'s exports:
  - `ListViewProps.defaultRowNumbers`: `<ListView defaultRowNumbers={…}>` → delete the prop. Row numbers are off by default; a grid host that wants them passes `showRowNumbers` to `ObjectGrid`.
  - `'rowNumbers'` in `ListPersonalizationPart`: an `onPersonalizationChange` handler or a label map keyed on it → drop that entry; the list no longer reports it. A grid whose authored columns all fail to resolve now says it renders "NO data columns" in its console diagnostic, since it no longer draws a row-number column.
- fac1e7d: feat(list): a list cell saves the moment it is committed, and Space types into the selected cell
  
  Clause-②: yes (widening) — new members on the `@object-ui/react` package entry: `createOwnWrites`, `OwnWritesContext`, `useOwnWrites` and the `OwnWrites` type, and an optional third parameter on `useDataInvalidation`; three new `table.*` keys in every `@object-ui/i18n` locale (`cellSaving`, `cellSaved`, `openRecordToFinish`); nothing removed or renamed
  Metadata-protocol: none
  
  In a grid that mounts `GridCellSelection` (the select-first grid every `ListView` draws), a committed cell edit is now saved at once, as one update for that record:
  
  - **No save bar, no row Save/Cancel column, no amber row.** The cell shows a small spinner while the save runs and a check mark once it landed.
  - **Only that row is redrawn**, from the record the write answered with, so a value a server hook rewrote shows as stored. The list is not read again, though the write is still announced to every other reader (the record's detail pane, related lists, counts): the grid holds the record in the list's `OwnWritesContext` registry for the length of its write, and `ListView` lets that one write go by. So a row whose new value would sort it elsewhere stays where it is until the next load (refresh, sort, filter or page change). The counts on group headers, read with the rows, follow on the next load too; the footer's whole-set summary is its own reader and still refreshes on the write.
  - **A refused save keeps the typed value** and shows the server's reason on the cell. Esc puts the stored value back. Later edits on the same row are sent together with the refused one as one update. When the reason names a field the list does not show (a rule that needs another field), the notice offers to open the record.
  - **The 409 conflict dialog is unchanged.** The next save on a row sends the version the previous save answered.
  - **Space** on a selected cell now types a space and opens its editor, as any other key does. A two-state (boolean) cell still flips. The record opens from the title link or a touch tap; the "Space opens the record" key added in #35747 is gone, so a master-detail page opens its pane only that way too.
  
  `@object-ui/react` adds that registry: `createOwnWrites()`, `OwnWritesContext` / `useOwnWrites()`, and `useDataInvalidation(objectName, recordId, ownWrites)`, which skips a change naming a held record.
  
  Grids without `GridCellSelection` keep the staged save bar and its batch save unchanged.
  
  New `table.*` strings in every locale: `cellSaving`, `cellSaved`, `openRecordToFinish`.
- f909734: feat(ui): a resident footer row on list tables, where a reader who may change the view picks each column's calculation
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A list's table view now always ends in one footer row, aligned with the columns and held at the bottom of the table: the record count in its first cell, and under each column its calculation, if any, written as the calculation's name in the secondary text colour and the figure in the normal one, with a space and no colon (`Sum ¥1,234,500`). A `min` / `max` over a date reads Earliest / Latest. The list's own "N records" line at the foot of the page is gone from a table that draws this row; the data-cap notice stays there. A grouped table, the phone's card list and every other view type are unchanged.
  
  A reader who may change the open view clicks a cell to pick the column's calculation from one menu that lists what the field type allows (sum and average on numbers and amounts, earliest and latest on dates, the counts on any field), the current one ticked and None last. The console saves it as the column's `summary` on the view, and nothing else of the reader's layout. On a personal view it is saved at once and stays drawn. On a shared view the console saved, a reader who may edit it saves it as a draft through the view settings' own save: the draft save reloads the list, which then draws the published view again, so the pick shows for a moment and is drawn again, for every reader, once the draft is published. Until #35932, each pick's draft is built on the published view, so a second pick before Publish replaces the first in the draft: only the latest pick is published. The menu is offered on the columns the view itself declares; a column the reader added for themselves and a view that declares no columns draw the figures with no menu. A pick that is not saved is taken back, with the refusal said (a view a read-only package ships is refused this way: its changes go to the package's customization). A reader who may not change the view sees the figures and no menu.
  
  New host props, all optional and never authored metadata: `ObjectGrid` takes `residentSummaryRow`, `onColumnSummaryPick(field, summary)` (answer `false` to have the pick taken back), `summaryPickFields` and `onResidentSummaryRowChange(drawn)`; `ListView` takes `onColumnSummaryPick` and `columnSummaryPickFields`. `ColumnSummaryResult` gains `name` and `text`, the two halves of its `label`. `@object-ui/i18n` adds the `grid.summary` keys `earliest`, `latest`, `pageName`, `calculate`, `none`, `menuPercentEmpty` and `menuPercentFilled` in every pack.
- 06faee5: fix(list): a list opened from a record shows its condition once, by name
  
  Clause-②: no
  Metadata-protocol: none
  
  A list opened from a record's related tab (「↗」) now shows its condition once, as the data page's own 「Filtered by」 tag: the list under it still filters on the condition but no longer repeats it as a locked chip printing the record's raw id beside a second 「Reset」. Where a list does lock a lookup condition (a saved view filtered on a lookup), the chip names the record it points at — and so does the reader's own lookup filter chip — keeping the id only when the name cannot be read. The condition row's 「Reset」 is drawn only while the reader has something of their own to reset (a filter they added, a sort they changed); it is no longer drawn disabled.
  
  `ListView` takes a host prop, `hostDrawnConditionFields`: the fields whose conditions in `schema.filter` the host draws as its own tags. The list keeps filtering on them and draws no locked chip for them. It is not a schema key.
- dea68e9: fix(plugin-list): a list's column header opens a menu and keeps a multi-level sort; a sort chip opens the sort panel
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  On a list page (the grid `ListView` draws), a click on a column header no longer sorts at once. It opens the column menu: sort ascending, sort descending, hide the column (a column that does not sort offers hide alone). Enter, Space or ArrowDown on the focused header opens the same menu, the arrows move through it, Enter chooses, and Esc shuts it without touching the sort. With no sort or a single level, the column picked in the menu replaces the sort; with two levels or more it becomes the first level, the other levels keep their order after it, and a column already in the sort moves up with the picked direction. No level is dropped. The ↑1 / ↓2 marks on the headers are unchanged.
  
  A sort chip under the view bar no longer reverses its direction on a click: it opens every sort level in one panel. Each level row in the sort builder now has a handle; dragging it, or ArrowUp / ArrowDown on the focused handle, reorders the levels.
  
  New public surface, all additive: `GridHeaderMenuProvider` and `useGridHeaderMenu` from `@object-ui/components` (a host opts a data-table into the header menu; without it a header click sorts as before, so related lists, dashboard tables and every other host keep click-to-sort); the `headerMenu` runtime prop on `ObjectGrid`; and the `sortBuilder.reorder` key in every `@object-ui/i18n` locale. The column menu itself is now a menu (`role="menu"` entries, keyboard reachable) wherever it opens, including a right-click on a header and the design host's caret.
- b113178: feat(list): the list page's toolbar is two rows: 「Object / View ▾ · View settings … Search · New · ⋮」 and a resident condition row
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The console's object list drew three rows above the table: the object's name with ⋮ More and New, the view bar with Filter N, Sort N, Options and search, and a condition row that appeared only once a sort or filter was set. It now draws two:
  
  - The view bar starts with the object's icon and name, 「/」 and the view switcher, then 「View settings」. Its right end is the search, the page's toolbar actions, New, and ⋮ More last at the right edge. While rows are selected the right end shows what the selection offers, and ⋮ More keeps its place and its icon (⋮, also in the selection face).
  - The Filter N and Sort N buttons are gone from the bar. The condition row is always there: with nothing set it shows dashed 「Sort」 and 「Filter」 buttons; a sort of any number of levels is one chip, 「Sorted by X」 with 「+N」 for the further levels, which opens the sort panel; each filter is its own chip with ×, followed by 「+」. The row's right end is 「Personalized」 and 「Reset」 while the list differs from its view. The table no longer moves down when the first condition is set.
  - 「Options」 is renamed 「View settings」 and sits beside the view name. Its first level shows the content itself: the view's name, the shown columns (drag to reorder, the eye to hide) and 「+ Add column」, then Layout, Group, Row height and Row color where offered, and Save, Restore defaults and export in its footer. The More level and its inline edit switch, and Refresh, are gone.
  - As the list narrows, 「View settings」 folds to its icon first, then the word 「Personalized」 goes, then 「Reset」 folds to its icon. The condition row stays one line and scrolls sideways.
  
  For hosts of `ListView`: two optional host props, `toolbarTrailing(tools)` (the bar's right end, given the list's search) and `conditionRowEnd` (the condition row's right end, drawn in place of the row's own Reset). A host that passes neither gets the search alone at the bar's end and the row's own Reset.
- 411fe24: feat(list): a phone's object list gets its own top row, one row of pills, and bottom-sheet sort, filter and view panels that apply on 「✓」
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  At phone width (below `sm`) the console's object list changes its containers, not its content:
  
  - The app bar's row becomes the page's own: 「‹」, the object's icon and name, and 「⋮ More」 at the right. The app pill, the page title, the search, the bell and the avatar are not drawn while the list is on screen (the phone has them in the bottom bar and on the app's home). 「⋮ More」 offers 「Select」 (only on a card list whose rows take more than one tick), the object's description, Import and the favorite.
  - Below it, one row of pills: the view switcher, Sort and Filter with a count of what is in force, and Search, which expands into a field in place. There is no condition row on a phone.
  - Sort, Filter, the view switcher and View settings open as bottom sheets. The sort and filter sheets edit a copy: 「✓」 applies it through the same write the desktop chips use, 「×」 drops it. The sort sheet lists each level on two lines (field over direction) with a handle a finger can drag (or ArrowUp / ArrowDown moves), a ⋯ menu per level (change field, direction, remove) and 「Add sort」. The filter sheet lists the conditions, each with a ⋯ menu (edit, remove), and shows a sentence and 「Add filter」 when there are none. A view whose filter is an 「or」 group says it uses an advanced filter and is changed on a computer. View settings keeps its desktop content and applies as before. 「✓」 on an untouched copy writes nothing. While the on-screen keyboard is up, a sheet stands on it (it reads `visualViewport`), so its 「✓」 and the focused field stay in view.
  - A long press on a card starts selecting with that card ticked, as 「Select」 in 「⋮ More」 does with none; a tap then ticks or unticks a card, and unticking the last ends it. The selection shows in the list's floating selection bar, which after 「Select」 reads 「0 selected ×」 until a card is ticked. The 「+」 create button is not drawn while selecting. A card is also a keyboard control: Enter opens it, and while selecting Enter or Space toggles it.
  
  New exports and props:
  
  - `@object-ui/plugin-list`: `PhonePanelSheet`, `useListPhonePanels`, `PHONE_CHIP`, `PHONE_CHIP_ACTIVE` and the types `PhonePanelSheetProps`, `ListPhonePanels`.
  - `@object-ui/plugin-grid`: `requestListSelection`, `useListPageSelecting` and `useListPageSelectable` (would 「Select」 open a selection in this page's list); `BulkActionBar` takes `open` (show 「0 selected ×」 with no actions while a host's selection is open and empty).
  
  `@object-ui/app-shell` changes no public export: the page's top row is an internal store (`PhonePageBarProvider`, mounted by `ConsoleLayout`).
- 8807dcb: feat(ui): a record page's related tab is the child object's full list
  
  Clause-②: yes (widening) — a new export `ListConditionsBlock` (`@object-ui/plugin-list`, the condition row as a host element, not a registered node type) and its `ListConditionsHostProps`; a new slot `RelatedListConditionsSlotContext` and its `RelatedListConditionsProps` (`@object-ui/plugin-detail`), which the record page fills (`@object-ui/app-shell`); new exports `ConditionDiscardButton` and its type `ConditionDiscardButtonProps` (`@object-ui/plugin-list`) and `withHeaderSortPick` (`@object-ui/core`); new i18n keys in every `@object-ui/i18n` locale pack (`listConditions.chips.discard`, `listConditions.chips.discardHint`, `detail.relatedNoMatches`, `detail.deleteRowsTitle`, and the count family `detail.deleteRowsConfirmation` with its plural slots `_zero`, `_one`, `_two`, `_few`, `_many`, `_other` as each pack needs them); nothing removed or renamed
  Metadata-protocol: none
  
  On a record page, a related list opened as its own tab now works like the object's list page:
  
  - The first row names the child list (its tile and title) on the left and keeps **+ Add** on the right. The **Open in list** button is gone.
  - The second row is the list page's own condition row: **Sort** (several levels) and **Filter**, with no view switch, view settings or search. On a narrow tab or in the drawer their labels fold to icons.
  - The table is the list page's grid: the column menu, cell editing as on the list page wherever the reader may edit the child object, row selection with the floating bulk bar (bulk delete asks once, deletes the selection in one batch call where the data source has one, and says how many rows went and how many did not), and the footer row, whose calculations cover every matching row, not just the loaded ones. A tab grouped by status draws no footer row.
  - Rows load as the page scrolls instead of in pages.
  - The tab title still counts every child; the footer counts the rows the filter keeps.
  - What the reader changes (sort, filter, footer calculations) lasts while they stay on the record, for that reader only, across its tabs and between its page and its drawer, and is gone after a reload or on another record. **Discard** appears once something changed and puts the tab back; there is no Save. The list page's Discard and this one are one button.
  
  Upgrade note: the header sort and the column widths and order that an earlier version remembered for a related tab in a reader's record-page preference (`sys_user_preference`) no longer apply: the tab opens in its declared order, and its column widths and order are now kept in the reader's browser, as the list page's are, so they start from the default once. Nothing stored is deleted. The default sort and columns of every related list are unchanged.
  
  `@object-ui/core` adds `withHeaderSortPick`, the list page's rule for how a header sort joins an existing multi-level sort, now shared with the related tab. `@object-ui/app-shell`'s list Discard is drawn by `ConditionDiscardButton`; it looks and behaves as before.
- 9ed18a5: fix(ui): danger colours render red in both themes, and light danger text clears 4.5:1
  
  Clause-②: no
  Metadata-protocol: none
  
  - The grid and list views' export-error line, and the Markdown caution alert's border and title, set their colour to a bare `var(--destructive)`. That variable holds an HSL triplet, not a colour, so the browser dropped the declaration and the text rendered in the inherited colour. The export-error line now uses the `text-destructive` utility and the caution alert reads `hsl(var(--destructive-text, var(--destructive)))`. The Markdown theme's heading anchors, quote and meta tokens and blockquote border and background had the same defect with other theme variables and now wrap them in `hsl()` too.
  - The flow preview's invalid-edge stroke and arrowhead paint with the danger text colour, so they stay readable on the dark theme.
  - The light theme now sets its own `--destructive-text`, red-700 (`#b91c1c`, `0 73.7% 41.8%`), so `text-destructive` reads at 6.47:1 on white instead of 3.76:1. `--destructive`, the brand red used for button and badge fills, is unchanged. The same value is in the stylesheet that `objectui init` generates.
  - A theme's `error` colour applied through the theme engine still sets `--destructive`, and now also derives a danger text colour for each mode from it (same hue, lightness moved until it reads at 4.5:1 on that mode's surfaces), written as `--destructive-text-light` and `--destructive-text-dark`. The shipped stylesheets read those into `--destructive-text` in their light and dark blocks, so a custom red drives danger text and stays readable in both modes. A host stylesheet that overrides `--destructive` by hand should set `--destructive-text` beside it in each mode.
- 9f6f306: fix(console): Hide column in the column-header menu is a list draft, like the eye in View settings
  
  Clause-②: yes (widening) — one new optional runtime slot `DataTableSchema.onColumnHide(columnKey)` (refused by name on the zod mirror, like `onColumnsReorder`) and one new optional `ObjectGrid` prop `onColumnHide(field)`; nothing removed or renamed
  Metadata-protocol: none
  
  On a Console object list, picking "Hide column" in a column header's menu hid the column inside the table only: nothing above the table heard of it, so the list drew neither Discard nor Save and only a reload brought the column back. The same choice made with the eye in View settings was already a draft.
  
  The table now reports the hidden column to its host (`DataTableSchema.onColumnHide`, supplied by `ObjectGrid` from its new `onColumnHide` prop), and `ListView` writes it through the same writer as the hide-fields eye: the host hears it on `onHiddenFieldsChange` (the Console holds it in the list's draft, so Discard brings the column back and Save keeps it hidden), and a column the reader added leaves their added fields, as unticking it does. A table with no host handler hides the column in its own state, as before.
- c757e07: feat(console): a change on a list is a draft, with Discard and Save
  
  Clause-②: yes (widening) — new `console.objectView.draft.*` keys in every `@object-ui/i18n` locale pack (`discard`, `discardTitle`, `save`, `heading`, `partSeparator`, `saveToView`, `saveAsMyView`, `copyName`, `saved`); nothing removed or renamed
  Metadata-protocol: none
  
  On a Console object list, a header sort, a filter change, grouping, the search, Hide Fields, an added field and a column drag apply at once and are now a draft: they are kept nowhere. They used to be saved at once into the reader's own list preference (`sys_user_preference`, key `ui.list.<object>`) and followed them to every device.
  
  - While the list holds a draft, **Discard** and **Save** sit at the end of the condition row, where the 「Personalized · Reset to view」 marker was. On a narrow list or a phone they fold into one **Save** whose menu also holds Discard.
  - **Save** names what is unsaved and offers **Save to this view** (on a view of the reader's own) and **Save as my view**, which asks a name first (the view's name with "copy"), saves the draft as a new view of the reader's own and opens it. Either says "Saved", and the buttons go while the conditions stay.
  - **Discard** puts the list back as its view declares it and removes the list's `uf_*` parameters from the address bar.
  - Where the reader may not save (no personal view can be created or updated), both faces are Discard alone.
  - The draft survives opening a record (as a page or in the side panel) and coming back. Opening another view or object, or reloading the list's page, drops it. A reload of another page does not drop the state an in-app link to a list carries.
  - Column widths, the row height and the views' order are not a draft. They are still remembered for the reader in the same `ui.list.<object>` row.
  
  Upgrade note: a sort, filter, search, column order, hidden column or added column that an earlier Console stored in a reader's `ui.list.<object>` row no longer applies; the list opens as its view declares it. Nothing stored is deleted by this change; a later column-width change rewrites that row's column state with the widths alone. A reader who wants such a list kept saves it as a view of their own.
  
  Saving into a shared view, and saving the Display panel's layout and row colour, are not offered yet. `@object-ui/plugin-list` changes only its README, which now describes added fields as part of the draft. No metadata key, value or default changes.
- c1b35c3: feat(console): Save to this view on a shared view asks once, then saves and publishes it; the layout and row colour are part of a list's draft
  
  Clause-②: yes (widening) — new `console.objectView.draft.*` keys in every `@object-ui/i18n` locale pack (`saveToViewConfirmTitle`, `saveToViewConfirm`, `saveToViewConfirmButton`, `savedForEveryone`, `pendingDraft`); `@object-ui/plugin-list` `ListView` gains the optional host prop `onRowColorChange` and two optional `viewDefaults` members, `viewType` and `rowColor`; nothing removed or renamed
  Metadata-protocol: none
  
  On a Console object list, **Save to this view** is now offered on a shared view to a reader who may edit it (an administrator, on a stored view whose package takes saves). It asks once ("everyone who uses this view will see these changes"), then saves the view and publishes it in the same step, so other readers see it on their next read, and says "Saved, visible to everyone". The options menu's Save does the same.
  
  - When the view already has unpublished changes (a draft saved from the view settings, by anyone), nothing is written: the Console says so and points to the view settings to publish or discard that draft first. The draft write is sent with the first-write pin (`If-None-Match: *`), so the server refuses it when a draft is pending; that draft is never published on someone else's behalf. A publish the server refuses discards the draft the save wrote.
  - The reader's row height and column widths are never written into a shared view: it keeps its own.
  - The Display panel's layout and row colour are part of the list's draft: they survive opening a record and coming back, and both Save to this view and Save as my view keep them (a layout switch retypes the saved view). Discard puts back the view's own.
  
  `@object-ui/plugin-list`: `ListView` reports a pick in its row colour panel through the new optional host prop `onRowColorChange` (the rule in force, or `null` for none), never at mount or for a reset. A host that lays the reader's layout or row colour into `schema` passes the view's own in `viewDefaults.viewType` / `viewDefaults.rowColor`, and the `layout` / `rowColor` parts and the Display count are judged against them; each is read only when its key is present. Without them nothing changes.
  
  No metadata key, value or default changes. The view settings panel and the footer calculation still save a shared view as a draft that the view settings publish.
- 8c5a81e: fix(plugin-list): Refresh alone no longer draws the Display entry in the default list toolbar
  
  Clause-②: no
  Metadata-protocol: none
  
  The default (Display) list toolbar has no Refresh button, yet `userActions.refresh` still counted as a reason to draw the toolbar's Display entry. On a non-grid view (kanban, calendar and the rest) whose other Display controls were all off, the entry opened a panel holding only its footer. Refresh no longer counts, so such a view draws no Display entry. The wide toolbar (`compactToolbar: false`) still draws Refresh as before, and `userActions.refresh: false` still takes it off there.
  
  `@objectstack/spec`: the `userActions.refresh` description now says the toggle governs only the wide toolbar's Refresh button and changes nothing in the default toolbar. The view form's hint for the key says the same, and `@objectstack/platform-objects` ships it as the English help text in the metadata-forms bundle; the other locales keep their existing translations. Only the description text changed: the key, its type and its default are the same.
- dca608a: feat(grid): on the list page a lookup chip opens its record in the side drawer, and a lookup cell has an edit button
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  On the console's list page, a single click on a lookup chip (a record of another object, such as a contact's account) now opens that record in the side drawer over the list. This replaces, for lookup chips on that page, the earlier change in this release where a plain click on a lookup chip only selected its cell. The list stays where it was: closing the drawer leaves its scroll position and the selected cell as they were. The drawer's address carries the record and its object (`?recordId=…&recordObject=…`), so a reload keeps it open and Back closes it, as with the name cell's "Open in side panel" icon. A click beside the chips only selects the cell. A cell of several chips opens the chip that was clicked; Ctrl/Cmd+Enter on the selected cell opens the first one in the drawer; Ctrl/Cmd-click still opens the record's page in a new tab.
  
  A lookup cell now draws an edit (pencil) button while the pointer is over it and while it is selected. It opens the cell's editor, as a double-click or Enter does, and it is not drawn when the cell cannot be edited (no permission, a read-only field, a locked record). It takes the place of the open button a selected cell shows.
  
  A chip naming a person (an owner, a creator: a lookup to `sys_user`) keeps the behaviour it had: a single click only selects the cell, and it opens from the open button or Ctrl/Cmd+Enter. Email, phone and URL cells and the name column are unchanged. On a phone every record still opens as its page.
  
  For hosts: `ListView` and `ObjectGrid` take a new runtime prop, `openReferencedRecord(objectName, recordId)`, that opens such a record in the host's place; `GridCellSelection` gains an optional `referenceCells` member (`isReferenceColumn`, `openRecord`), exported with its type `GridReferenceCells` from `@object-ui/components`. A host that passes neither keeps the previous behaviour, where a chip only selects its cell. `ReferencedRecordLink`'s anchor now carries `data-record-object` and `data-record-id`.
- 3ae62ac: feat(ui): one 8px corner for every control, a white content area beside a light grey sidebar, and badges at weight 500
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Controls share one corner, 8px.** Buttons, inputs, selects, toolbar controls, menus and tab lists are `rounded-md`, which the console theme now sets to 8px (it was 12px, derived from the 14px card corner). What sits inside one of them, a tab trigger in its list or a menu row, is `rounded-sm`, 6px. Cards keep their 14px corner, and dialogs, popovers and drawers keep theirs.
  - **Chips follow.** A lookup chip in a list cell (it was 4px), a person or record chip in a form's lookup field and its selection tray, and the list's Sort, Filter and condition chips (they were pills) take the same 8px corner. Coloured option badges stay pills.
  - **The content area is white.** The console's `--background` is white instead of the grouped grey, so a list, a record page, a kanban board and the top bar sit on white. The sidebar is the one light grey surface beside it, with its hairline border; in the dark theme the content area is the darkest step and the sidebar one step lighter.
  - **Badges are weight 500.** `Badge` was `font-semibold` (600), outside the console's two text weights; it is `font-medium` (500). This is a declared local patch on the Shadcn primitive (`badge-medium-weight` in `ui/scripts/shadcn-local-patches.mjs`), so it survives a registry sync.
- 6c7c6db: feat(ui): the console's pages set text in two sizes, 14 and 12, and two weights, 400 and 500
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Two sizes.** Body text, list cells, field values, inputs, menu items, toolbar controls and buttons are 14px (`text-sm`); field labels, column headers, counts, timestamps, hints and chip text are 12px (`text-xs`). The hard-coded 13px is gone from the console's runtime pages, and the 10px, 11px and other odd sizes there are 12px. The in-cell editor is 14px, like the cell it edits.
  - **Two weights.** Record names, tabs, buttons, section titles and column headers are 500 (`font-medium`); body text is 400. Weight 600 and 700 stay only on page and dialog titles 18px and larger. `DropdownMenuLabel` is weight 500 through a declared local patch on the Shadcn primitive (`dropdown-menu-label-medium-weight` in `ui/scripts/shadcn-local-patches.mjs`), so it survives a registry sync.
  - **Not changed:** Studio and metadata administration internals, the settings pages, developer tools, phone-only layouts, avatar initials, authored markdown and SDUI heading typography, the docs reader's prose size, and the shape of coloured option badges (still pills).
  - A list column with no declared width measures its content, so it grows with the 14px text; a column whose width a view or a user set keeps that width and shows about 8% fewer characters before it truncates.
- 1705ec9: feat(console): the list page's top reads the object's row, the view bar, then the condition row; 「Import / Export」 and 「New Account」 end the view bar
  
  Clause-②: yes (widening): `@object-ui/plugin-list` exports `ListExportDoor` and `ListToolbarTrailingState` and calls `toolbarTrailing` with a second argument; `@object-ui/i18n` adds `console.objectView.newObject` and `console.objectView.importExport`
  Metadata-protocol: none
  
  An object's list page draws three rows above its table again:
  
  - **The object's row** — the console `PageHeader` in its list posture: the object's icon and plural name, ended by the shell's top-right button group where the shell turns it on. It carries none of the page's acts.
  - **The view bar** — the view switcher and 视图设置 on the left; the search, 「Import / Export」, the authored list toolbar actions, 「New Account」 and ⋮ More on the right. The view bar no longer leads with the object's name.
  - **The condition row** — the sort and filter chips, and Discard / Save while the list holds a draft, as before.
  
  「Import / Export」 holds Import and one entry per export format the reader may use. ⋮ More keeps the object's description and the favorites entry; Import is no longer in it. While the list is narrower than 896px, 「Import / Export」 folds into ⋮ More; below 768px the search keeps its icon alone, without the active keyword. The 视图设置 panel keeps its export entries. The create button names what it creates (`console.objectView.newObject`, 「New {{object}}」, in every locale). A phone's list header is unchanged.
  
  `@object-ui/plugin-list`: `ListView`'s `toolbarTrailing` host prop is now called with a second argument, `ListToolbarTrailingState`, whose `export` is the list's export door (`ListExportDoor`: the formats, `run`, `busy`, `error`), absent where the list offers no export. Both types are exported. A host that reads only the first argument is unchanged.
- 4099ef2: fix(list): "Add group field" asks which field, and offers only fields that can group
  
  Clause-②: yes (widening) — `@object-ui/components`'s `GroupingEditor` gains the optional props `askFieldOnAdd`, `fieldOptionsLoading` and `fieldLabel`, and its `labels` the optional `noFields`; `@object-ui/i18n` gains the key `list.noGroupableFields` in every locale; nothing removed or renamed
  Metadata-protocol: none
  
  On a list, 「添加分组字段」 / "Add group field" used to group at once by the list's first column, usually the record's name, so every record became a group of its own. Now, in the toolbar's Group panel and in the view settings menu's Group level alike:
  
  - It adds no field by itself and does not group. The field dropdown opens, and the list is grouped once a field is picked there. Closing the dropdown without a pick leaves the list as it was.
  - The dropdown lists only the fields that can group: single select or radio (a status is one), tick (boolean or toggle), person, and linked record (lookup, master-detail, tree), each single-valued. Text, number, date and multi-select fields are not offered. The list's columns come first in the reader's column order, then the object's other groupable fields the reader may read, business fields before system ones such as the record owner. Created by and updated by are offered only when the view shows them as a column.
  - With no field that can group, the button is drawn disabled and says why: 「没有可以用来分组的字段」 / "No field here can group the list".
  - Until the object's field types are read, the button is disabled without a reason. When no definition can be read at all, every column is offered, as before.
  - A view already grouped by another kind of field keeps showing that grouping, and its level can still be changed or removed.
  - A second level follows the same rule among the fields no level uses yet.
  - The grouping is still a part of the list's draft: **Discard** and **Save** appear, and nothing is written.
  
  `@object-ui/components`: with `askFieldOnAdd`, `GroupingEditor`'s "Add group field" opens a row whose field dropdown is already open and writes the level only on a pick. With no `fieldOptions` it draws the button disabled, explained by `labels.noFields`, or without a reason while `fieldOptionsLoading`. `fieldLabel(field)` labels a level whose field `fieldOptions` does not carry. Without these props the editor behaves as before.
- 5fecc22: feat(console): Change Owner's queue picker searches the server, so a queue past the first 200 can be found and picked; a non-grid list says bulk Change Owner is in the grid
  
  Clause-②: no
  Metadata-protocol: none
  
  The Change Owner dialog's queue target used to read `sys_queue` once, capped at 200 rows, into a plain dropdown with no search, so an organization with more queues could not pick the rest. It now picks the queue the way the person tab picks a person: with the shared lookup picker over `sys_queue`, which reads one page at a time when it is opened and sends the typed term to the server as its search. The picker shows the queue's label and sends its `name`, which is what the Change Owner endpoint's `queue` takes. Nothing the endpoint accepts changes.
  
  Bulk Change Owner lives in the grid's selection bar, and kanban, calendar, gallery, timeline, gantt, map and tree layouts select no rows. On those layouts, a reader the grid would offer bulk Change Owner to (the object offers the action and the object-level transfer verdict allows it) now sees one muted line above the list: "To change the owner of several records at once, switch to a grid view." The list view's `onBulkChangeOwner` documentation says the same.
  
  `@object-ui/i18n`: adds `console.changeOwner.gridOnly` to every locale pack and removes the four keys the old queue dropdown read and nothing reads any more: `console.changeOwner.noClient`, `console.changeOwner.queuesLoading`, `console.changeOwner.queuesFailed` and `console.changeOwner.noQueues`.
- 89d9608: fix(plugin-list): a condition chip names an operator only the advanced filter panel writes in that panel's own words, never by its id
  
  Clause-②: no
  Metadata-protocol: none
  
  A list or drill dialog whose conditions carry `is_not_null`, `is_null`, `greater_than`, `less_than`, `not_equals`, `icontains` or `ends_with` used to show the operator id on its chip ("Deal Value: is_not_null"). The chip, and the quick filter's operator choice, now read the advanced panel's word for it in every language ("Deal Value: Is not null", "金额：不为 null"). Any other operator spelling the chip cannot word is shown as "Condition" instead of its id; a view filter's comparison symbol (`>=`, `=`) still reads as written. A chip with no value no longer ends in a space.
- 58b513a: **Shipped in 19.0.0-next.2**, whose CHANGELOG missed this entry; listed here one prerelease late.
  
  feat(spec)!: an action's `locations` say what it acts on, not the part of the page it sits in
  
  **BREAKING** (19.0.0): `ACTION_LOCATIONS` is `list`, `record`, `record_page`, `record_row`, `record_related`, `record_section`. The four words that named a part of a page are retired: `list_toolbar`, `list_item`, `record_header` and `record_more`. `record` is new: the action acts on one record, so it is drawn on the record page's header and in each list row's menu. Which actions are buttons and in what order stays the object's `actionLayout`.
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: follow-up #37895
  
  <!-- adr-0087: registered action-locations-acted-on -->
  
  A replacement with a registered conversion, so `yes (narrowing)` as on main's precedents (`.changeset/pre/37086-define-metadata-form-rename.md`, `.changeset/pre/37304-knowledge-source-governed-type.md`). Narrowed: the four retired words are refused wherever a location is read. Widened in the same change: the four newly accepted values `list`, `record`, `record_page` and `record_row` at the same positions; the new `@object-ui/types` export `actionFoldedIntoMenu`; and eight new `@object-ui/i18n` Studio keys for the location labels (en, zh), which replace the eight keys of the retired words.
  
  FROM → TO (each action is drawn in exactly the places it was drawn before):
  
  - `locations: ['list_toolbar']` → `locations: ['list']`.
  - `locations: ['list_item']` → `locations: ['record_row']`.
  - `locations: ['record_header']` or `['record_more']` → `locations: ['record_page']`.
  - `record_header` or `record_more` beside `list_item` → `locations: ['record']`.
  - `locations: ['record_more']` without `record_header` (the action lived only in the record header's ⋯ menu) → `locations: ['record_page'], component: 'action:menu'`. The fold is the action's `component`, the key that already sends an action into an action bar's overflow menu.
  - A component's single `location` (`record:quick_actions`, `action:group`, `action:bar`): `list_toolbar` → `list`, `list_item` → `record_row`, `record_header` → `record_page`.
  
  An old word is refused at authoring with the word to write instead. `os migrate meta --from 18 --write` rewrites sources (ADR-0087 conversion `action-locations-acted-on`, retired from the load path from day one, as every protocol-19 entry). Stored items (`applyConversionsToStoredItem`, `os migrate meta --stored`) and built artifacts replay the same conversion. It leaves a TODO, and changes nothing, where no lossless rewrite exists: a `record_more`-only action also on `list_toolbar` that does not already carry `component: 'action:menu'` (the list toolbar folds `action:menu` too); an action at `record_header` with an authored `component: 'action:menu'` (the record page header folded it into its ⋯ menu while a `record:quick_actions` bar at `record_header` drew it as a button, and `record_page` has one state for both); a component whose `location` is `record_more`; and an `action:group` at `record_header` with a `record_more`-only member. A site left as stored keeps its old word, which a protocol-19 runtime matches to no surface: that action or block is drawn nowhere until it is rewritten by hand. The protocol-19 upgrade guide carries the same step as the semantic entry `action-locations-page-parts-retired`.
  
  Also in this change:
  
  - `@object-ui/types`: `actionRendersAt` reads `record` as covering `record_page` and `record_row`. The new `actionFoldedIntoMenu(action)` answers whether an action is folded into the ⋯ (`component: 'action:menu'`). `arrangedHeaderActions` pins and unpins through `component` and no longer writes locations.
  - `@object-ui/components`: the record `page:header` routes every folded action to its ⋯ menu, and every other `record_page` action takes the inline budget, as `record_header` actions did.
  - `@object-ui/plugin-detail`: `record:quick_actions` defaults to `record_page` and leaves folded actions out at that location, as it left out `record_more`-only ones. The related list reads `record` as a row action.
  - `@object-ui/core`, `@objectstack/runtime`: the record-scoped checks (`isRecordScopedAction`, `requiresRecord`) accept `record`.
  - `@objectstack/lint`: the record-page header, related-list and action-layout rules read the new words.
  - Studio: the action inspector, the `record:quick_actions` location dropdown and the action preview offer `record` and draw the fold as "record_page · ⋯".
  - `@objectstack/platform-objects`, the examples and every other package: declarations and prose rewritten to the new words. The packages listed as `patch` change comments, test fixtures or authoring copy, except three that ship rewritten words: `@objectstack/plugin-approvals` and `@objectstack/service-datasource` (their declared actions' `locations`) and `@object-ui/layout` (a location literal it passes at runtime).
  
  Not moved: #37895 (the `skills/**` teaching of the new words; Blocked-by this change).
- 43916f3: fix(plugin-list): a list's locked chip for a condition on a related record's field names the field and the value, instead of reading `[object Object]`
  
  Clause-②: no
  Metadata-protocol: none
  
  A view filter that compares one field of a related record, the nested-relation form `{ crm_account: { industry: 'technology' } }`, now reads as one locked chip on the path `crm_account.industry`: 「Account › Industry: Technology」. The form is read as written and as lowered to `['crm_account', '=', { industry: 'technology' }]`, the shape a dashboard or report drill on a relationship-path dimension hands its list. Before, that chip read the lookup's label and `[object Object]`.
  
  - The lookup's name is its label in the list's own field list. The related field's name and its option labels come from the related object's definition, translated as the list translates its own fields (`fields.<object>.<field>`, `fieldOptions.<object>.<field>.<value>`). Where a label is missing, the raw name shows.
  - The row reads the related object's definition once per related object, only while such a chip is shown, through the host's data source.
  - A nested condition the chip cannot say as one equality (several fields, an operator, a deeper relation) reads as the view's own condition (「View filter」), never as `[object Object]`.
  - Every console locale gains `listConditions.chips.relationPath`.
  
  The chip stays locked: the list cannot edit a related-record condition.
- 4034a6d: fix(plugin-dashboard): a record opened from a drill counts and steps through the drill's whole result
  
  Clause-②: yes (widening) — one additive member, `ListViewProps.onFindParamsChange` (`@object-ui/plugin-list`); nothing is removed or renamed
  Metadata-protocol: none
  
  A record opened from a dashboard or report drill showed 「1 of N」 and stepped ↑ ↓ only over the rows the drill's list had drawn on its page, so a drill that matched 40 records and drew 20 let the reader walk 20. The `list-view` page block handed its own `onTotalChange` (the tab badge's count) to the list after the host's, so the drill never heard the count; it now hands the count to both. The list now also reports the query behind the rows it draws (`onFindParamsChange`, a host prop answered where `onRowsChange` answers with rows), and the drill re-issues that query for record ids alone, with the same filter, sort and search, when the count exceeds the rows drawn or the rows drawn are a later page. The record page is handed every record the drill matched, in the drill list's order, up to 1,000, and the count it matched, so its counter says where the record sits in the whole drill and ↑ ↓ walk all of it. A read that fails, a record past the first 1,000, or a result that changed under the list keeps the rows drawn as the step set, as before.
- f46ce5b: feat(plugin-list): a board's lane field picker offers lookup, user, master-detail and tree fields
  
  Clause-②: no
  Metadata-protocol: none
  
  A board's 视图设置 → lane field picker now offers a single-valued lookup, user, master-detail or tree field next to the select and radio fields it already offered. Choosing one draws a lane per referenced record, titled by its name, and a drag writes the new reference: choosing the owner gives one lane per owner, and dragging a card changes its owner. A field that holds several references is still not offered, and a boolean or text field is not offered either.
- c54aa57: feat(console): the report builder adds 「+ Filter」 under the data source — a report filter on the bound dataset, drawn into the preview at once and kept on Save
  
  Clause-②: yes (widening) — a new optional `filter` slot on `ReportBuilder` (`@object-ui/plugin-report`), two exports from `@object-ui/plugin-list` (`conditionCandidatesOf`, `conditionOptionsOf`, and the `ConditionCandidateField` type), and four new `@object-ui/i18n` keys (`report.builder.source.addFilter`, `filterAdvanced`, `filterLoading`, `filterNoFields`) in all 11 locales; no spec, schema or server change
  Metadata-protocol: none
  
  - **The filter** (`@object-ui/app-shell`): under the data source, 「+ Filter」 opens the same condition editor the dataset designer uses, over the fields of the dataset's object (their translated labels, a select's options, a lookup's record picker; hidden fields are not offered). Each condition is written into the report's `runtimeFilter`, the preview redraws with it at once, and Save keeps it; removing the last condition removes the key. Switching the data source clears the filter.
  - **The fields offered** leave out virtual (formula) fields: the dataset door refuses a filter on one, so a report filtered on it could be saved and then fail for every viewer.
  - **A filter with `$and` beside other conditions** (`{ $and: [...], amount: {...} }`, or with `$not`) is no longer read as editable rows by the shared filter bridge, so neither the report builder nor the dataset designer opens it where the next edit would drop the conditions beside the `$and`; it keeps the panel / source editor, unchanged.
  - **Which reports open in the builder:** a dataset report with a saved filter now opens in the builder when its filter is one the builder can edit (field conditions joined by AND); a filter it cannot edit (an OR, a nested group, two operators on one field) keeps the report inspector panel, as before. A filter that turns out not to be editable once the fields are read is shown as kept and saved unchanged.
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
- 6210a08: fix(kanban): a list view board whose lanes come from a lookup field shows each lane's whole sum, average, minimum and maximum, not one page's
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A list view board whose lanes it cannot know before the query (lanes over a lookup field) is handed one page of records. Its lane statistic (`kanban.summary`) used to add up that page under the name of the lane's total, and drew no average, minimum or maximum at all although the view settings offer them.
  
  - **`@object-ui/plugin-list`**: the list view now hands that board the query of its page too: the node's `filter` is the effective filter its own fetch sent, and a new host prop, `laneStatisticQuery`, carries its search term and fields and its refetch signal (Refresh, `refreshTrigger`, a declared write).
  - **`@object-ui/plugin-kanban`**: a board handed its cards with `laneStatisticQuery` asks the lane read a board that queries its own cards asks: one grouped aggregate (`DataSource.queryGroupHeaders`) over every record of each lane. `sum`, `avg`, `min` and `max` are the whole lane's figures; a source without that door, a refused read or a cut answer draws no figure, never the page's. A board handed its cards without their query (records handed in whole) still adds up a `sum` over them and draws none of the other three.
  - **`@objectstack/spec`**: the `KanbanConfig.summary` description drops the "known gap" sentence and says what such a board draws.
  - **What widens:** `ObjectKanbanComponentProps` (exported by `@object-ui/plugin-kanban`) gains the optional `laneStatisticQuery?: KanbanLaneStatisticRequest`. Every existing caller is unchanged.
  
  This supersedes the "known gap" line of #36857's note (follow-up #36871) for the list view board whose lanes come from a lookup field: that board's `sum`, `avg`, `min` and `max` now cover every record of each lane.
- 81c1ae9: fix(i18n): the compact toolbar hint says the same thing in every language
  
  Clause-②: no
  Metadata-protocol: none
  
  The `compactToolbar` hint in Studio was reworded in English to say that the compact toolbar draws no Refresh button, so `userActions.refresh` governs only the wide toolbar. The ten translated hints (ar, de, es-ES, fr, ja-JP, ko, pt-BR, ru, zh-CN, zh-Hant) and the console's zh-CN overlay still carried only the old first sentence. They now carry the whole hint.
  
  Each translation names the popover by its own locale's label for the "View settings" button (`list.viewSettings`).
  
  The `compactToolbar` jsdoc in `@object-ui/types` and the `@object-ui/plugin-list` README describe the View settings popover as it is: the view's name, its columns, and Layout, Group, Row height and Row color where offered, with Save, Restore defaults and Export in its footer. Neither lists Refresh there any more: Refresh is a wide-toolbar button only. The view liveness ledger's `userActions` note points at the current `toolbarFlags` lines.
  
  Text only: no schema, key or behaviour change.
- 63ab479: fix(plugin-list): the board's lane statistic picker offers a minimum and a maximum over date, date-time and time fields
  
  Clause-②: no
  Metadata-protocol: none
  
  The 视图设置 「Column summary」 level on a kanban view now lists, for each function, the fields the aggregate × field-type table (`isAggregateCompatibleWithFieldType` in `@objectstack/spec/data`) accepts for that function, the same verdict `@objectstack/lint` gives `kanban.summary`. Before, every function offered the `sum` row's number fields. So `min` and `max` now also offer date, date-time and time fields, and `avg`, `min` and `max` offer a percent field. `sum` is unchanged. A formula or a true / false field is still offered under none. The board already computes a date's minimum or maximum in its lane read and draws it at the lane's foot through the date field's own cell renderer, in the face the field's `format` declares.
- 706c8c6: fix(plugin-list): a gallery card labels and formats a formula or summary column whose result is a number, an amount or a percentage
  
  Clause-②: yes
  Metadata-protocol: none
  
  A gallery card, which is also how a phone draws a related list's rows, now gives a `formula` or `summary` column the same treatment as a stored number when its result is a number, an amount or a percentage: the field's label before the value, and the format the related-list table gives the same field. A `returnType: 'currency'` formula reads `Total 12,000.00` on the card, as it does in the table. Before, it read a bare `12,000` beside `Unit price 6,000.00`, so the reader could not tell what the figure was. A summary declaring its `currencyConfig` reads as money in the same way. A formula whose result is text stays unlabeled, as a text field does.
  
  The card's field builder now hands the cell `returnType` and `currencyConfig`, the two declarations the related-list table's builder already hands it. A plain `currency` field with a fixed `currencyConfig` therefore also shows its own currency on a card instead of the tenant default.
  
  `@object-ui/fields` exports `resolveFormulaValueType(field, value)`, the rule the formula cell uses to choose how it draws a result. The formula cell now calls it, and so does the card's label decision, so the two cannot disagree.
- 0f2778c: fix(plugin-list, components): browser Back to a scroll-loaded list restores the rows and the position it left, as the record page's close button does
  
  Clause-②: no
  Metadata-protocol: none
  
  A list that loads as it scrolls keeps its position and the rows it held under a key naming the list's address. Two things stopped browser Back from returning there when the record drawer had been open over the list:
  
  - The key carried the drawer's `recordId` and `recordObject` parameters. The drawer opens over the list without remounting it, so a record opened while the drawer was open left a history entry carrying the drawer. Back returned to that address, missed the kept position and showed the first window at the top. The close button returns to the list without the drawer and found it. A list that first mounted under an open drawer lost its position on every return. The key now leaves out those two parameters; every other address parameter still keys the list.
  - On that return the drawer reopened and scrolled its record's row into view over the restored position. A list that returns to a kept position now says so on its root (`data-list-kept-position`), and there the drawer's first record is not scrolled into view. A row click, a step to another record, or a deep link with no kept position scrolls the open row into view as before.
- 95734fe: fix(plugin-list): a date condition's value reads as a date in the viewer's language
  
  Clause-②: no
  Metadata-protocol: none
  
  A list condition chip on a date field printed the stored value as written, so a
  drilled dashboard bucket read 「创建时间：≥ 2026-10-01T00:00:00.000Z」 in a zh-CN
  session. Every condition row (the reader's chips and the view's locked chips) now
  formats a date-family value by the field's type through the console's one date
  display path (`formatDate` / `formatDateTime` from `@object-ui/core`), in the
  display locale: a `date` field shows the day with its year (an instant at UTC
  midnight shows that calendar day in every zone), a `datetime` field shows the
  date and time in the display zone, and a `time` field or an unreadable value is
  shown as written. The filter the list sends is unchanged.
- 6361b99: fix(console): data-page filter chips name lookup records and say booleans in the reader's language; filter-condition sentences use translated labels
  
  Clause-②: yes (widening) — three new members on the `@object-ui/plugin-list` package entry, `useLookupValueNames` (with its `LookupValueName` and `NamedCondition` types); nothing removed or renamed
  Metadata-protocol: none
  
  On the bare data page (`/:objectName/data?filter[...]`), the page a dashboard drill's "Open in list" lands on, two kinds of filter chip still showed the stored comparand. A chip on a lookup field showed the related record's id; it now shows that record's name, read the way the list's own condition chips read it (the target's records by id, named by the lookup's `displayField`, else the target's name field), and keeps the id while the read is in flight, when it fails, or when it names nothing. A chip on a boolean (`filter[field][bool]=true|false`) showed `= true` / `= false`; it now shows the filter builder's true / false words in the reader's language (in zh-CN, `= 是`). A "not in" chip on a select field draws each member as the option's translated label, as the "in" chip does.
  
  The read-only sentence a field declaring `widget: 'filter-condition'` draws (a sharing rule's criteria, for one) now says the object's translated field and option labels, the way a record page draws the same field, and keeps the authored label where the app bundle has none.
  
  `@object-ui/plugin-list` adds `useLookupValueNames` (with its `LookupValueName` and `NamedCondition` types) to its public entry, a new export: the read the list's condition chips use to name lookup records, so a host drawing its own chips over the same object names a record the same way.
- c279520: feat(plugin-list): the object's whole-record hand lock (`uiReadonlyWhen`) holds here
  
  Clause-②: yes (widening: one new optional authorable key, `ObjectSchema.uiReadonlyWhen`)
  Metadata-protocol: added
  
  An object's `uiReadonlyWhen` is the hand lock of every field that declares none of its own: the list view's `$select` fetches the operands of the object's whole-record lock for every field it edits in place, through the one verdict of `@object-ui/core`. Writes outside the console are unchanged.
- 9957484: Clause-②: no
  Metadata-protocol: none
  
  Phone list cards now follow the object's `highlightFields`. When an object declares them, a card's amount is the first of those fields that draws as money, and its subtitle is the next three, in that order, with empty values dropped and each number, currency or percent part under its field label (`Quantity 2 · Sales Price ¥6,000.00 · Discount % 10.00%`). The view's column order no longer decides the card, so an order line that declares `highlightFields: ['total_price', 'quantity', 'unit_price', 'discount']` shows its line total bottom right while its wide table keeps its columns. A highlighted field no column shows is drawn too: the grid's own fetch, the list page's fetch and the related list's fetch now ask for the object's `highlightFields` beside its name field, through the same field-level security gate.
  
  This changes the phone card of every object that declares `highlightFields` and shows its fields in a different order, or shows more than two of them: review an object's `highlightFields` order if its phone list now reads differently. An object without `highlightFields` keeps the column-order card. Nothing changes on desktop tables, apart from the fetch asking for the highlighted fields.
- 830ff8b: Clause-②: no
  Metadata-protocol: none
  
  A kanban board under a list view whose lanes come from the data (a lookup or text lane field) now shows the view's full record count in its footer, the same count its lanes add up to. Before, the footer counted only the first page handed to the board ("25 records" plus "Showing first 25 records") while the lanes counted every record (70). The "Showing first N" line now appears only on boards that draw only the first page's lanes (number, boolean or date lane fields, declared lanes, swimlanes, or a source with no grouped read).
- b98173c: feat(console): a comments column on the list page, with the threads of the records the view shows
  
  Clause-②: yes (widening) — new optional members and exports only: `DataSource.queryCommentThreads` and the `CommentThreadsQueryRequest` / `CommentThreadsQueryResponse` types on `@object-ui/types`; `ListView`'s `onEffectiveFilterChange` host prop and the `ListEffectiveFilter` type on `@object-ui/plugin-list`; `ViewCommentsPanel`, `splitCommentMentions` and their types on `@object-ui/plugin-detail`; nothing removed or renamed
  Metadata-protocol: none
  
  An object's list page now has a comments icon in its header, on a grid and on a board, where the object's discussion is on (`enable.feeds` not `false`). A press opens a 380 px column at the page's right and the list narrows to make room; ✕ or Esc closes it, and the browser remembers whether it was left open.
  
  The column lists the comment threads on the records the view shows, newest first: the view's saved filter together with the filters the reader has set on the list and not saved. The search box does not narrow it. The server runs the filter as the reader's own read, so someone who may read fewer records sees fewer threads. Each card names the record (which opens it the way a row does), who wrote the first comment and when, its text with mentions highlighted, and 「N 条回复」 with the latest repliers' faces; 「加载更多」 reads the next page. A card opens its thread in place, with reply, resolve and reopen, reactions, edit and delete as the record page offers them; there is no box for a new thread. The filter menu holds 「显示已解决」 (off) and 「只看我参与的」. The column reads again when the view, its filter or a toggle changes and when a comment is written, and reads nothing while closed. It says so when the reader may not read the comments, when the read failed (with a retry), when the list's filter cannot be sent, and when the server does not answer the threads read (`POST /api/v1/comments/threads/query`).
  
  For React hosts: `ObjectStackAdapter.queryCommentThreads(request)` calls that read; `ListView`'s `onEffectiveFilterChange` reports the filter the list applies, on every layout (`{ kind: 'filter', filter }`, or `{ kind: 'unlowerable' }` for a filter it cannot lower); `ViewCommentsPanel` draws the column from threads its host reads.
- 9cd8e52: feat(plugin-grid): an object table that declares no `exportOptions` offers export
  
  Clause-②: no
  Metadata-protocol: semantic
  
  An `object-grid` used to draw its Export menu only when it declared `exportOptions`. A grid over an object now reads an absent `exportOptions` the way a list view does: as the empty block, offering the default formats, `csv` and `json`. `xlsx` is offered where the grid lists it in `formats` and the server stream delivers it, as before. A declared block behaves as before, and a grid that names no object still offers export only when it declares the block.
  
  Who may export is unchanged. The permission set's `allowExport` grant reaches the grid through the object's effective `export` operation: a user whose permission sets do not grant it sees no Export entry, and the server refuses the export request. To keep a table without export, declare `exportOptions: { formats: [] }` on it; to take export off every surface of an object, set the object's `userActions.exportCsv: false`.
  
  The platform's own screens that compose a grid declare `exportOptions: { formats: [] }` on the grid they build, so none gains an Export entry: the list page's grid (whose list toolbar keeps the one export door), the enlarged related list tab, the Studio metadata lists, the object manager, the field designer and the console's row-action dev page.
- b0478d0: feat(app-shell): skeletons the content lands into — a page skeleton, the grid skeleton in the list page's frame, the list's first load in the same rows, one pulse, and an honest slow-load line
  
  Clause-②: no
  Metadata-protocol: none
  
  - A page route's skeleton (the route slot, the boot frame and the page's own hold) is a page header over one wide column of two cards, no longer the record-detail skeleton.
  - The grid skeleton is drawn in the frame of an object's list page: the page bar, the view bar and the condition row at the list's heights, then a header row and body rows of the grid's row height. On its first load in the grid view the list draws those same table rows below its real bars, so the grey rows turn into the grid's rows in place instead of a second loader at other offsets. A later reload, and a first load in another view, keep the stack of rows they drew before.
  - Every route skeleton, the boot frame's chrome and the list's loader pulse through the one `Skeleton` primitive: one keyframe, one duration, one opacity range. The list's loader no longer fades its rows with its own opacities.
  - A route skeleton still up after about 10 seconds says so in a quiet line under it: "Still loading", or "Loading slowly, retrying…" only while the data adapter reports that it is in its retry window (`reconnecting`). Once that window is spent (`error`), the skeleton gives way to an error state with Retry, which reloads the page. New `console.routeLoad.*` strings in every locale pack.
  - A home skeleton (greeting, a row of app tiles, two list cards) is drawn on the workbench home: the boot frame, the route slot and the landing redirect into it draw it, and so does the workbench home's module while it loads, where a "Loading workbench home…" line used to be. An app's root, whose landing entry its URL does not name, keeps the grid skeleton.
- 378c955: feat(plugin-list): the list's Filter and Sort open the shared field list, and the conditions show as chips under the view bar
  
  Clause-②: no
  Metadata-protocol: none
  
  The toolbar's Filter opens a searchable field list (the fields the view shows first, a type icon on each), then the values by field type; every pick applies at once. Sort opens the same list with the direction on top. Under the view bar, the condition row shows the sort chips first (click to reverse, drag or Alt+Arrow to reorder, × to remove), then the view's own conditions as locked chips, then the reader's filter chips, 「Add filter」 and 「Reset」, which puts the filter and sort back to the view as saved. A column header click shows up there as a sort chip. The full FilterBuilder and SortBuilder stay one click away, behind 「Advanced filter」 and 「All sort levels」. The FilterBuilder no longer draws its 「Where」 label: `filterBuilder.where` is retired from the locale packs, and `listConditions.sort.advanced` is added. No filter storage format, `uf_*` parameter or server sort changes.
- 56fa31b: fix(ui): a multi-select field's list filter offers 「包含 / 不包含」 instead of operators the server refuses
  
  Clause-②: no
  Metadata-protocol: none
  
  Filtering a list by a multi-value field (`multiselect`, `checkboxes`, `tags`, or a `select` / `lookup` / `user` with `multiple: true`) now offers contains, does not contain, is empty and is not empty, and the query runs, where it used to offer equals and is any of, which the server answers with `400 INVALID_FILTER`. A structured-JSON field (`json`, `address`, …) offers is empty / is not empty. A saved filter that already holds a refused operator still loads and shows it, so it can be changed. `FilterBuilder` fields accept `multiple`, and `jsonColumnFilterOperators` / `operatorsForField` are exported from `@object-ui/components`.
- 9c5fb3e: fix(components, plugin-list): the sort builder and the phone sort sheet word a number, percent, progress or currency direction as size
  
  Clause-②: no
  Metadata-protocol: none
  
  A sort level on a numeric field read "A → Z" / "Z → A" in the sort builder (the list's "All sort levels" panel) and in the phone sort sheet's levels, while a date read "Oldest → Newest". Numeric, percent, progress, currency, rating and boolean levels now read "Low → High" / "High → Low" (zh: 「小 → 大」 / 「大 → 小」), date, datetime and time levels read as time, and text keeps the alphabet, on both surfaces. The words come from the `listConditions.sort.*` rows every locale already carries.
  
  What else a reader sees change:
  
  - The four `sortBuilder.ascending`, `sortBuilder.descending`, `sortBuilder.oldestFirst` and `sortBuilder.newestFirst` rows are no longer read by either surface; the rows stay in the packs. A host that overrode them to reword a sort direction now overrides `listConditions.sort.alphabet_asc` / `alphabet_desc` / `time_asc` / `time_desc` (and `size_asc` / `size_desc` for numbers) instead.
  - Because the words now come from `listConditions.sort.*`, the date and text wording changes in some locales: Japanese and Korean dates read 「古い → 新しい」 / 「오래된 순 → 최신 순」 instead of 「古い順」 / 「오래된 순」, Russian dates read "Старые → Новые" instead of "Сначала старые", and Russian text reads "А → Я" instead of "A → Z".
  - Arabic: the `listConditions.sort.alphabet_asc` / `alphabet_desc` pair now reads "A → Z" / "Z → A". A run of two Latin letters stays left to right on a right-to-left page, so the old "A ← Z" showed ascending as Z to A.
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
- Updated dependencies [2b57044]
- Updated dependencies [80ff391]
- Updated dependencies [52a2398]
- Updated dependencies [b503291]
- Updated dependencies [a0b4ecf]
- Updated dependencies [f38a3ca]
- Updated dependencies [ee5fdc8]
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
- Updated dependencies [f2078e3]
- Updated dependencies [7702f09]
- Updated dependencies [05e0eb8]
- Updated dependencies [b863d2b]
- Updated dependencies [c890070]
- Updated dependencies [e75a528]
- Updated dependencies [5bd7257]
- Updated dependencies [5dd856f]
- Updated dependencies [5dd856f]
- Updated dependencies [34308dc]
- Updated dependencies [eb1f85d]
- Updated dependencies [58d00db]
- Updated dependencies [3819afe]
- Updated dependencies [be2df75]
- Updated dependencies [a5ddeb6]
- Updated dependencies [61722e9]
- Updated dependencies [0ce2598]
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
- Updated dependencies [b65488a]
- Updated dependencies [53c9575]
- Updated dependencies [83a79e6]
- Updated dependencies [dda665f]
- Updated dependencies [98b3f87]
- Updated dependencies [46ad134]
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
- Updated dependencies [d8b15b5]
- Updated dependencies [5345905]
- Updated dependencies [fe19096]
- Updated dependencies [4fb7169]
- Updated dependencies [d953558]
- Updated dependencies [af566c2]
- Updated dependencies [f909734]
- Updated dependencies [81f2ff8]
- Updated dependencies [cedc094]
- Updated dependencies [a03c3d4]
- Updated dependencies [c9b0a23]
- Updated dependencies [a8126d2]
- Updated dependencies [f51578e]
- Updated dependencies [65fddc8]
- Updated dependencies [6b360ab]
- Updated dependencies [d19d875]
- Updated dependencies [c7174c3]
- Updated dependencies [78f7160]
- Updated dependencies [bb1c55d]
- Updated dependencies [1d7015a]
- Updated dependencies [d7c257e]
- Updated dependencies [9972432]
- Updated dependencies [40e22f1]
- Updated dependencies [5a68b57]
- Updated dependencies [fddb9cb]
- Updated dependencies [5dbcc02]
- Updated dependencies [647eb92]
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
- Updated dependencies [cf45e4f]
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
- Updated dependencies [0d0ed81]
- Updated dependencies [8aed508]
- Updated dependencies [a60740a]
- Updated dependencies [1647fb3]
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
- Updated dependencies [3f7fdd0]
- Updated dependencies [6db1dc2]
- Updated dependencies [729b642]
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
- Updated dependencies [28749e3]
- Updated dependencies [c06dac7]
- Updated dependencies [b57f778]
- Updated dependencies [e605773]
- Updated dependencies [0628e08]
- Updated dependencies [370e14d]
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
- Updated dependencies [28ba01f]
- Updated dependencies [5e8e243]
- Updated dependencies [4099ef2]
- Updated dependencies [8466fca]
- Updated dependencies [e3054b4]
- Updated dependencies [6a73185]
- Updated dependencies [0d2bb8d]
- Updated dependencies [ad92dfd]
- Updated dependencies [bb89b2d]
- Updated dependencies [8da2b7e]
- Updated dependencies [740720c]
- Updated dependencies [6e643cc]
- Updated dependencies [7c9b22b]
- Updated dependencies [9742142]
- Updated dependencies [f3a8a13]
- Updated dependencies [a09816d]
- Updated dependencies [96b7975]
- Updated dependencies [e8b494a]
- Updated dependencies [bbc7e03]
- Updated dependencies [27895d7]
- Updated dependencies [543585d]
- Updated dependencies [7e89bc6]
- Updated dependencies [70194ff]
- Updated dependencies [42e4096]
- Updated dependencies [a10422d]
- Updated dependencies [dcc9b07]
- Updated dependencies [85a9954]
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
- Updated dependencies [2c5b90d]
- Updated dependencies [53733c1]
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
- Updated dependencies [e4e3bcf]
- Updated dependencies [ad50d61]
- Updated dependencies [87c7bba]
- Updated dependencies [50bfbb8]
- Updated dependencies [f26469a]
- Updated dependencies [7501d0c]
- Updated dependencies [4ef1ea9]
- Updated dependencies [cb909d7]
- Updated dependencies [9849846]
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
- Updated dependencies [03cb550]
- Updated dependencies [5f741ed]
- Updated dependencies [b4c99b8]
- Updated dependencies [115d387]
- Updated dependencies [e0050ba]
- Updated dependencies [2f8e8ba]
- Updated dependencies [14f4d8f]
- Updated dependencies [fa23941]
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
- Updated dependencies [a4902cc]
- Updated dependencies [dfdebfa]
- Updated dependencies [47ed85d]
- Updated dependencies [0819cab]
- Updated dependencies [97e0f93]
- Updated dependencies [c8d4b90]
- Updated dependencies [00aa574]
- Updated dependencies [69c3dc4]
- Updated dependencies [d95d34f]
- Updated dependencies [76eea0f]
- Updated dependencies [b3d953e]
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
- Updated dependencies [c48f06c]
- Updated dependencies [8c29b81]
- Updated dependencies [a68b475]
- Updated dependencies [c75453e]
- Updated dependencies [1e96009]
- Updated dependencies [4fb03eb]
- Updated dependencies [ff04943]
- Updated dependencies [ab91323]
- Updated dependencies [fbb62e1]
- Updated dependencies [43ae80e]
- Updated dependencies [6cfd04d]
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
- Updated dependencies [ebb4713]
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
- Updated dependencies [057cedf]
- Updated dependencies [fe0473d]
- Updated dependencies [7e9c50c]
- Updated dependencies [6f82fd0]
- Updated dependencies [5cf9941]
- Updated dependencies [5cf9941]
- Updated dependencies [5f34d65]
- Updated dependencies [8fe4eaf]
- Updated dependencies [204356a]
- Updated dependencies [d88c41e]
- Updated dependencies [59571b2]
- Updated dependencies [84a27e7]
- Updated dependencies [7939732]
- Updated dependencies [9e6533b]
- Updated dependencies [0ad44a3]
- Updated dependencies [c94191d]
- Updated dependencies [dbc1765]
- Updated dependencies [82a8510]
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
- Updated dependencies [77edd2a]
- Updated dependencies [9957484]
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
- Updated dependencies [878aebd]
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
- Updated dependencies [4b1be66]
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
- Updated dependencies [758cd97]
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
- Updated dependencies [9cd8e52]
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
- Updated dependencies [22d5eee]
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
- Updated dependencies [5b66451]
- Updated dependencies [6eb313c]
- Updated dependencies [04bd17a]
- Updated dependencies [c385d91]
- Updated dependencies [e4ac351]
- Updated dependencies [4e8b349]
- Updated dependencies [e5d395d]
- Updated dependencies [39f28e8]
- Updated dependencies [a7886d3]
- Updated dependencies [7b7b4c0]
- Updated dependencies [cfcbd0b]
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
- Updated dependencies [3dbe4fe]
- Updated dependencies [a660413]
- Updated dependencies [57bffa6]
- Updated dependencies [cf323ff]
- Updated dependencies [dcf643a]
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
- Updated dependencies [5315599]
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
  - @object-ui/plugin-detail@19.0.0
  - @object-ui/fields@19.0.0
  - @object-ui/plugin-grid@19.0.0
  - @object-ui/types@19.0.0
  - @object-ui/core@19.0.0
  - @object-ui/components@19.0.0
  - @object-ui/react@19.0.0
  - @object-ui/permissions@19.0.0
  - @object-ui/mobile@19.0.0

## 18.6.0

### Minor Changes

- 4240719: feat(ui): timesheet list view, an editable row × weekday entry grid
  
  Clause-②: yes (widening — new list view type `timesheet`, its `timesheet` block and the `VisualizationType` member; new locale keys)
  Metadata-protocol: added
  
  A list view can now be `type: 'timesheet'`. It pivots detail records into rows × the seven days of one week, and every cell is editable:
  
  ```ts
  type: 'timesheet',
  timesheet: {
    rowFields: ['project', 'task'], // 1–3 fields; one row per distinct combination
    dateField: 'work_date',         // date or datetime
    valueField: 'hours',            // number, currency or percent
  }
  ```
  
  - Typing into an empty cell creates a record carrying the row's field values, the day and the number. Changing a cell updates that record, and clearing it deletes the record. Each cell is one call on the record API, so hooks, validation rules and permissions judge it; a refusal stays on that cell with the server's message.
  - A cell holding several records shows their sum and is read-only.
  - The grid offers each write only to a caller who may make it (the affordance-to-grant map's `gridAddRow`, `listInlineEdit` with the value field's write permission, and `rowDelete`). A cell no granted write can change is read-only, and **Add row** needs the create grant. An interface page's list block relays the view's `timesheet` block.
  - The week starts on the viewer's locale first day, with previous / this / next navigation. Row, day and week totals are always shown.
  - **Add row** asks for the row field values first; typing a day then creates the record. The view's `filter` applies to the week's query.
  - A `timesheet` view with an incomplete block shows "Timesheet configuration required", and `os validate` warns with `view/layout-without-binding`. `view/list-view-field-refs` checks the three field names.
  
  The renderer is the new lazy package `@object-ui/plugin-timesheet` (`object-timesheet`), with its own lazy locale namespace `timesheet.*`. The view switcher, the create-view dialog and the Studio list-view type section offer the new type.

### Patch Changes

- d68f014: fix(plugin-list): on a phone the list toolbar keeps the view name readable
  
  Clause-②: no
  Metadata-protocol: none
  
  Below `sm`, the Console draws the list's view switcher at the start of the list toolbar (`toolbarLeading`). On one line with the filter chips, the 「In a queue」 toggle and the tool icons (44 px touch targets on a phone), the view name was cut to about one character: 「全部客户」 showed as 「全.」 at 375 px. With a leading node, the toolbar row now wraps below `sm`. The name keeps the row's width, and the chips, the toggle and the tools move to a second line when they no longer fit beside it, with the tools at the right edge. A name wider than the row ends in an ellipsis. Nothing scrolls the page sideways. From `sm` up, and in a list without a leading node, the toolbar is unchanged.
- 6c7d730: fix(ui): CSV files the Console builds in the browser start with a UTF-8 byte-order mark, so Excel shows Chinese and other non-ASCII text correctly
  
  Clause-②: no
  Metadata-protocol: none
  
  Excel reads a CSV file that has no byte-order mark in the computer's own code page, so Chinese names and other non-ASCII values opened as garbled text. The server export already writes the mark. Six Console downloads build their CSV in the browser and did not:
  
  - the list view's export when the data source cannot export on the server;
  - the grid's export in the same case;
  - the data table's Export CSV button;
  - a report's CSV export;
  - the bulk action's Download error CSV;
  - the temporary-password CSV after an identity import.
  
  All six now build their file with the new `csvBlob(text)` from `@object-ui/core`. It puts one mark (U+FEFF, the bytes EF BB BF) before the text and types the file `text/csv;charset=utf-8`. The core package also exports the mark as `UTF8_BYTE_ORDER_MARK`. The CSV import already removes one leading mark, so a downloaded file can still be imported again. The data table's file is now typed with `charset=utf-8` too.
- 0004e8d: fix(plugin-list): the list toolbar no longer offers the "In a queue" toggle on a view whose own filter pins `owner_id`
  
  Clause-②: no
  Metadata-protocol: none
  
  The "In a queue" toggle adds `owner_id is_empty` and `queue is_not_empty` to the list's query. On a view whose own filter already requires an owner, such as a "My records" view filtered by `owner_id equals {current_user_id}`, the two conditions contradict each other, so turning the toggle on always showed an empty list. The toggle is now withheld when the view's filter has a top-level AND condition on `owner_id` with `equals` (a non-empty value), `in` (a list of non-empty values) or `is_not_empty`. A condition inside an OR group does not count, because the other members of the group can still match unowned records.
  
  While the toggle is withheld it adds nothing to the query. If it was on when the user switched to such a view, it is turned off, so switching back to a view that offers it shows it off.
  
  Nothing changes on views without an owner condition, and no metadata or server behaviour changes.
- e61af97: feat: the list toolbar offers the "In a queue" toggle only on objects that actually use queues
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  Until now the toggle appeared on every list of an object with a user owner as soon as the organization had a single queue, although on most of those objects no record ever sits in a queue, so it could only return an empty list. It now appears only on an object where a queue can hold something:
  
  - a record of the object sits in a queue now (no owner, a queue set), or
  - an active assignment rule routes the object's new records into a queue: one of the organization's own rules, or a rule an installed package declares that is not switched off.
  
  Nothing is authored for this. The server works it out from the rules and the records.
  
  `GET /auth/me/permissions` carries the answer as a new field beside `hasAnyQueue`: `objectsUsingQueues`, a list of object names, declared in `MePermissionsAuthenticatedResponseSchema`. It names only objects the caller may read, and never a queue name or a count. It is empty when the organization has no queue, when no ownership-queue service is registered, and on the closed body. The ownership-queue service contract gains the optional method `objectsUsingQueues(organizationId)`, implemented by `@objectstack/plugin-sharing`. The method checks each owned object for one sitting record (`limit 1`) and reads the routing rules once. The route asks only when `hasAnyQueue` is true, so an organization with no queue pays nothing extra.
  
  **Migration.** `objectsUsingQueues` is required on the strict `MePermissionsAuthenticatedResponseSchema`. Code that builds a `MePermissionsAuthenticatedResponse` (a test fixture, a stub server) adds `objectsUsingQueues: []` beside `hasAnyQueue`. Code that parses a body from a server older than this release with the schema gets a parse failure for the missing key: parse with `.partial({ objectsUsingQueues: true })` or default it to `[]` until the server is upgraded. The console does not parse; it reads the field and treats its absence as "no object".
  
  The console reads the field from the payload it already loads once per session. A record that starts sitting in a queue on an object not listed yet shows the toggle from the next time the permissions are read. An answer without the field is treated as "no", the same way an unknown `hasAnyQueue` is.
- 90f2b1c: fix(console): every object route words an object you cannot open the same neutral way, and the list filter's empty state is translated
  
  Clause-②: no
  Metadata-protocol: none
  
  The server answers an object you cannot read exactly like a name that does not exist, so the console never tells them apart. But the sentence it drew still said the object does not exist. That sentence was spread over two keys: one for the list and data routes, and another, longer one for the record and create routes. All four routes now draw one key, `console.objectView.objectNotFoundDescription`, and it says what is true in both cases: "The object "NAME" does not exist, or you do not have access to it." It is translated in all eleven built-in languages (zh-Hans: 对象"NAME"不存在，或者您无权访问它。). `empty.objectNotFoundDescription` is retired from every pack. The list route's hint and the disabled-package sentence are unchanged.
  
  A list's dropdown filter for a field with no options showed a hard-coded English "No options", even in a Chinese console. It now reads the pack's `fields.options.empty` ("No options available", 暂无可选项), the same key the form's options empty state uses.
- 4aeeca5: fix(console): under draft preview, a list column on a field that exists only in the draft no longer makes the whole list fail
  
  Clause-②: yes (widening — one new @object-ui/i18n `list.*` key only; no exported prop, no typed interface member; the `_draftOnly` field marker is an internal undeclared key on an untyped value)
  Metadata-protocol: none
  
  Under `?preview=draft` a list view may show a column on a field the draft adds. The data door validates every `$select`, `$filter`, `$orderby` and `$searchFields` name against the published object, so that one column made it refuse the whole list query with `400 INVALID_FIELD`. In draft preview the console's list pages (the object view, `/:objectName/data` and interface list pages) now hand the list a data source whose `getObjectSchema` answers the published object definition plus each draft-only field, with its draft label and the marker `_draftOnly: true`, the published sortability projection kept. Outside preview they hand the list the adapter itself, unchanged. The data contract is unchanged: data reads never see a draft schema.
  
  `@object-ui/plugin-list`: `ListView` leaves a field marked `_draftOnly` out of `$select`, `$expand`, `$filter` and `$orderby` (and out of the `$searchFields` it sends with a search term, and a server export's fields), and out of the Filter panel and Sort picker. Its column is drawn empty under the field's draft label. A sort or filter that names such a field is left out of the request, and one line above the rows says so (`list.draftOnlyQueryDropped`). `_draftOnly` is an underscore-private convention between the console and this package, never an authoring key; nothing new is exported.
  
  `@object-ui/i18n`: new key `list.draftOnlyQueryDropped` in every locale.
- 2487242: fix(objectql, metadata-protocol, console): a list view column on a field a disabled package adds no longer fails the whole list
  
  Clause-②: yes (widening: the view save door accepts withheld names; one spec read-decoration member; one locale key; one optional security-service member, add-only)
  Metadata-protocol: none
  
  A package can add fields to another package's object. While that package is disabled, the platform leaves those fields out of the served object, and the data door refuses every request that names one (`400 INVALID_FIELD`, or `400 INVALID_SORT` for a sort). The owner's views still named the field, so a view with such a column, sort, filter, grouping level or searchable field failed for everyone. Saving the view (a rename, a pin, a Studio edit) was refused too (`422`, `list-view-field-unknown` / `sort-field-unknown`).
  
  - **The served object read names what is withheld.** `GET /api/v1/meta/object/:name` and the object list read carry `_withheldFields: { [field]: { packageId } }` when a disabled package withholds a field from the object. It is a read decoration (`METADATA_READ_DECORATIONS`), so the save door strips it, and the execution face and the layered editor read do not carry it. The registry gains `getWithheldExtensionFields(name)`.
  - **A caller who may not read a withheld field is not told it exists.** The object-schema projection (ADR-0106) keeps a `_withheldFields` entry only for a caller the security service admits. `ISecurityService` gains an optional member, `getMetadataReadableWithheldFields(object, context)`, which answers the withheld names the caller may read; `@objectstack/plugin-security` implements it from each field's stored definition: the permission set's field entry, the field's own `requiredPermissions`, the fallback set for a caller with no set, and the on-behalf-of delegator. A security service without the member, an `undefined` answer or a throw drops every entry. Each dropped entry moves the caller's ETag, so two callers who are told different things never share a `304`. A caller exempt from the projection (a platform admin, a system context) is served every entry, as before.
  - **The view save door judges a view against the stored object.** A `view` write is judged against the object with every disabled package's extension folded in (the new fold option `includeDisabledExtensions`). A withheld field is a real stored field, so the view saves and keeps its column and sort. A misspelled field is still refused. Other writes are still judged against the served object, so a page or flow that names a withheld field is still refused while the package is off. A served view's `_diagnostics` is judged against the same stored object, so it no longer warns `list-view-field-unknown` or `form-field-unknown` on a withheld name the save door accepts; a misspelled field still warns.
  - **The console leaves withheld names out.** The list view and the grid leave a withheld field out of `$select`, `$filter`, `$orderby`, `$searchFields` and `groupBy`, and do not draw its column. A line above the rows names it (`list.withheldFieldsLeftOut`). Nothing is written to the view or to the user's list preferences, and a sort the user saves keeps the withheld entry. Once the package is enabled, the column, the sort and the grouping come back without any write.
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
- Updated dependencies [159757a]
- Updated dependencies [e08aad7]
- Updated dependencies [6091b64]
- Updated dependencies [61ded62]
- Updated dependencies [75ab117]
- Updated dependencies [071323e]
- Updated dependencies [ea6de74]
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
- Updated dependencies [adccc24]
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
- Updated dependencies [22bcc76]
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
- Updated dependencies [046c224]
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
- Updated dependencies [646b13e]
- Updated dependencies [b86331d]
- Updated dependencies [a1082f3]
- Updated dependencies [f02f4f6]
- Updated dependencies [e2d3514]
- Updated dependencies [e95210d]
- Updated dependencies [26cab15]
- Updated dependencies [0d0a088]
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
- Updated dependencies [d83a275]
- Updated dependencies [e47c1cb]
- Updated dependencies [758bbe7]
- Updated dependencies [99bd220]
- Updated dependencies [13057ce]
- Updated dependencies [a8aa6ab]
- Updated dependencies [aa5a7d0]
- Updated dependencies [9c70c16]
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
- Updated dependencies [ab44198]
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
- Updated dependencies [2ce9c7f]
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
  - @object-ui/plugin-grid@18.6.0
  - @object-ui/plugin-detail@18.6.0
  - @object-ui/fields@18.6.0
  - @object-ui/permissions@18.6.0
  - @object-ui/react@18.6.0
  - @object-ui/mobile@18.6.0

## 18.5.0

### Patch Changes

- beff1fb: fix(plugin-grid, plugin-list, app-shell): a list row whose click opens nothing no longer looks clickable
  
  Clause-②: yes (widening) — `ObjectGridComponentProps` (published by `@object-ui/plugin-grid`) and `ListViewProps` (published by `@object-ui/plugin-list`) each gain one optional prop, `rowOpensRecord?: boolean`. Absent, every row renders as before. Nothing is removed or narrowed.
  Metadata-protocol: none
  
  **Rows that open nothing.** A list row opens nothing when its view is authored `navigation: { mode: 'none' }`, or when its object's data API serves no single-record read (a list-only object, such as the SCIM connection credentials in Setup). The grid still drew such a row's first column as a link, and its right-click menu still offered Open and Open in new tab, so a click that did nothing looked like a broken page. The Console's object list, object data page and interface list pages now tell the grid that these rows open nothing (`rowOpensRecord={false}`, handed through `ListView`): the first column, and any column authored `link: true`, show the value as plain text, and the right-click menu offers no Open items. The row's actions (`list_item`) stay in the row menu and the right-click menu. The row click itself still reaches the host, so a Cmd/Ctrl-click on a row of a view authored `none` still opens the record in a new tab, as before. Rows that open a drawer or a page are unchanged.
- bea3328: fix(plugin-grid, plugin-list, plugin-kanban, app-shell): cards whose click opens nothing no longer look clickable, and a view authored `navigation: { mode: 'none' }` opens no record on a Cmd/Ctrl or middle click
  
  Clause-②: yes (widening) — `ObjectGalleryProps` (published by `@object-ui/plugin-list`) and `ObjectKanbanComponentProps` (published by `@object-ui/plugin-kanban`) each gain one optional prop, `rowOpensRecord?: boolean`, the name `ObjectGridComponentProps` and `ListViewProps` already carry. Absent, every card renders as before. Nothing is removed or narrowed.
  Metadata-protocol: none
  
  **Cards that open nothing.** A list's rows open nothing when its view is authored `navigation: { mode: 'none' }`, or when its object's data API serves no single-record read (a list-only object). The grid already drew such rows plain on a desktop; its phone cards, the gallery's cards and the board's cards still drew a pointer and a hover lift, so a tap that did nothing looked like a broken page. `ListView` now hands its `rowOpensRecord` to the gallery and the board as well as the grid, and none of these faces draws a pointer or a hover lift for a card that opens nothing. A board card the reader may not drag is no control at all: no `button` role, no tab stop, no Enter/Space activation and no title hover. A board card the reader may drag keeps its grab cursor and its drag semantics. Card actions (the phone card's "⋮") stay, and the click still reaches the host.
  
  **No new tab on an authored `none`.** On the Console's object list a Cmd/Ctrl-click or a middle click on a row of a view authored `navigation: { mode: 'none' }` opened the record in a new tab, though the view declares no navigation. It now opens nothing, like a plain click. This supersedes the sentence in the `33317-row-opens-nothing-plain` note that says such a click "still opens the record in a new tab, as before". Rows that open a drawer or a page still open a new tab on a Cmd/Ctrl or middle click.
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
- Updated dependencies [f068cde]
- Updated dependencies [0be91f0]
- Updated dependencies [df9fe94]
- Updated dependencies [8f9eb3d]
- Updated dependencies [1da43fe]
- Updated dependencies [6ff3eee]
- Updated dependencies [beff1fb]
- Updated dependencies [8b53cc8]
- Updated dependencies [159dbe3]
- Updated dependencies [b392ff7]
- Updated dependencies [489ef5f]
- Updated dependencies [020ce3d]
- Updated dependencies [ee627c6]
- Updated dependencies [6446935]
- Updated dependencies [53b3544]
- Updated dependencies [3cbf1f2]
- Updated dependencies [bea3328]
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
  - @object-ui/plugin-grid@18.5.0
  - @object-ui/components@18.5.0
  - @object-ui/plugin-detail@18.5.0
  - @object-ui/react@18.5.0
  - @object-ui/core@18.5.0
  - @object-ui/mobile@18.5.0
  - @object-ui/permissions@18.5.0
  - @object-ui/types@18.5.0

## 18.4.0

### Minor Changes

- d3b2aaf: fix(plugin-list)!: a list's selection bar over a non-grid view (kanban, calendar, gallery, …) draws only actions the object declares, by the grid's own rule; an undeclared bare `bulkActions` name draws nothing and warns once in development (#30394)
  
  Clause-②: yes (narrowing) — `@object-ui/plugin-grid` exports `resolveBulkActions` and `useUndeclaredActionNamesWarning` (with the `ActionLabelResolver`, `NamedActionDef`, `UndeclaredActionNameKey`, `UndeclaredActionNamesAddress` and `UndeclaredActionNamesBasis` types) so `@object-ui/plugin-list` reuses the grid's fold and warning instead of a second copy; the warning's address gains an optional `component`, defaulting to `ObjectGrid`, so the grid's message is byte-identical.
  Metadata-protocol: narrowed
  Skills-docs: no move — `skills/**` teaches no handler-only bulk action name (searched for `bulkActions` examples); `content/docs/ui/**` already names only declared actions.
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema, export or stored row changes shape: `bulkActions` keeps its `string[]` form and meaning, and plugin-grid's new exports add, never retire. What narrows is the non-grid bar's draw set, back to the spec's own sentence (a bare name names an action the object declares). Whether an undeclared name was a misspelling or an action still to declare is a judgement about the view, so no rewrite derives the fix; the development warning names each name. -->
  
  - **Before.** The bar ListView draws itself for every view but the grid mapped each `bulkActions` member straight to a button, labelled by the humanized name, whether or not the object declared it. A name the object does not declare (a misspelling, or an action a disabled package withholds from the served object) showed a button that toasted "not executable" on click. The grid stopped drawing such names in #30169.
  - **Now.** The bar folds the names through the grid's `resolveBulkActions`: a name the object declares draws under that action's label (through the app's i18n bundle), the built-in `delete` keeps its own path and gate, and any other name draws nothing. In development the console logs one warning per list naming the key, the view and each name (`[ObjectUI] ListView bulkActions: kanban (objectName: …) — …`), the grid's own message. A bar with nothing left to draw is not shown.
  - **Remedy.** Declare the named action on the object, or remove the name from `bulkActions`. An action withheld by a disabled package needs nothing: it draws again when the package is enabled.

### Patch Changes

- 48b3ae6: refactor(plugin-list)!: retire three zero-consumer exports (the view switcher dropdown, the tab bar select and the conditional formatting wrapper)
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (runtime-export-retired @object-ui/plugin-list#ViewSwitcherDropdown, @object-ui/plugin-list#TabBarSelect, @object-ui/plugin-list#evaluateConditionalFormatting) the retired operands are two React components and a function that wraps `@object-ui/core`'s conditional formatting resolver; nothing in the workspace or in hotcrm imports any of them from the package entry, and no packages/spec schema, registered node type, conversion surface or stored shape names them, so there is nothing for `objectstack migrate meta` to rewrite -->
  
  **BREAKING** for a host that imports any of these three names from `@object-ui/plugin-list`. None had an importer anywhere in the workspace or in hotcrm, so the Console and every `@object-ui/*` package are unaffected. Every module stays in the package (`ListView` keeps rendering `ViewSwitcherDropdown`); only the entry stops publishing them. `ListView`, `ViewSwitcher`, `TabBar`, `UserFilters`, `normalizeFilterCondition`, `normalizeFilters`, `LIST_DEFAULT_TRANSLATIONS` and every exported type, `TabBarProps` included, stay exported unchanged.
  
  What leaves, and what to write instead:
  
  - FROM `ViewSwitcherDropdown` TO `ViewSwitcher`, or render `ListView`, which draws the dropdown itself.
  - FROM `TabBarSelect` TO `TabBar`, which takes the same `TabBarProps`.
  - FROM `evaluateConditionalFormatting` TO `resolveConditionalFormatting` from `@object-ui/core`, the function it wrapped: same arguments, result typed as `React.CSSProperties`.
- 8c1bf5b: fix(plugin-list): a stored view sort the platform refuses is no longer sent, so the list loads instead of failing; a column on a `sortable: false` field offers no sort when the grid sorts in the browser
  
  Clause-②: no
  Metadata-protocol: none
  
  **Visible behaviour change on a released page.** A list view whose stored `sort` (or a restored user sort) names a field the platform will not order by used to send that sort with its data request. The Data API answers such a sort `400 INVALID_SORT`, so the list showed its load error instead of its rows. Fields the platform refuses are the ones its sortability projection, served with the object's metadata, marks unsortable: a `formula` field today, and a field marked `sortable: false` once the platform honours that flag.
  
  - **`@object-ui/plugin-list`:** the list's data request, its server export and the kanban, calendar, timeline and gantt views (which fetch their own rows) now send the sort without the refused entries. The entries left keep their original order, and a sort with nothing refused in it is sent unchanged. The refused entry is still listed in the sort picker as removable only, as before, and the next sort the list saves leaves it out. With no projection served (an older platform, inline rows), the sort is sent as before.
  - **`@object-ui/plugin-grid`:** a column listed in a view's `columns` now reads its field's `sortable: false`, as columns derived from the object's fields already did. Where the grid sorts the rows it holds (inline rows), such a column no longer offers a sort click. A `formula` column keeps its sort click there, since the browser orders by the value the cell shows; where the sort is sent to the server, the platform's projection still decides, as before.
- 75a5c3e: fix(plugin-list): the list's sort picker no longer offers a field the object marks hidden, such as the queue column or the search index
  
  Clause-②: no
  Metadata-protocol: none
  
  **Visible behaviour change on a released page.** A list's 排序 / Sort picker offered every field of the object, including the injected system columns the platform marks `hidden: true` (the queue column, the `__search` companion shown as an untranslated "Search Index", `organization_id`). The Filter panel's field list already left those out; the sort picker now follows the same rule.
  
  - A field the object definition marks `hidden: true` is no longer listed in the sort picker, and "Add sort" never starts on one.
  - A view or saved sort that already orders by such a field keeps working: the field stays listed in that row as removable only (disabled), as the picker already does for an unreadable or refused field, so the row is not blank and can be removed.
  - A hidden lookup (such as `organization_id`) no longer raises the "relational fields cannot be sorted" hint under the rows, since the picker never offered it.
- 5f80129: fix(plugin-detail): a record page's related table offers Export only to a reader the list page offers it to, and an export refusal reads in the Console's language
  
  Clause-②: no
  Metadata-protocol: none
  
  - **`@object-ui/plugin-detail`: the related table asks the list page's question.** The enlarged related list (the record page's active tab) drew Export whenever its data source could export. It now also reads the child object's effective API operation set (`/me/permissions` `apiOperations`) through `usePermissions()`, the source the list page's `exportPermitted` reads, and draws no Export when that set leaves `export` out. A missing set keeps the button, as on the list page. A reader who may export still exports this relation's rows alone.
  - **Export refusals read in the Console's language.** When the export route still refuses (a 403, such as `EXPORT_NOT_PERMITTED`), the related table, the list page and the grid show the new `view.exportNotPermitted` sentence in the reader's language instead of the route's English text. Other export failures keep the server's sentence.
  - **`@object-ui/i18n`: `view.exportNotPermitted`** in all ten locale packs.
- eb6199b: feat(app-shell,plugin-list): a personal view's own conditions are Filter panel rows, and 保存 writes the panel back into that view
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Opening one of the reader's own views (My views) shows its conditions as ordinary rows in the Filter panel**, with the active count on the Filter control. They are the list's filter while they are there: not applied under the list a second time, and not a personalization. A stored filter the panel cannot hold (an any-of group beside other conditions), or one naming a field the object no longer declares or the reader cannot read, stays applied under the list, as for any other view.
  - **Editing those rows marks the list 已个性化, and the marker offers 保存 to that view** (for a reader allowed to update their views). 保存 replaces the row's `config` through the data API with the body Save as my view builds, so the stored `ListView` shape is unchanged and no key is added; the reader's temporary list state for the view is then cleared and the list opens on the saved view. Edits not saved stay the reader's temporary list state and are never written to the view. A panel the fold cannot write losslessly keeps the refusal Save as my view gives, and nothing is written.
  - **Save as my view now clears the view it came from**: that view's stored list state (sort, filters, column layout, density, hidden fields) and cached search term go, and the address being left loses its `uf_*` params, so the source no longer reads filtered or 已个性化 after the save.
  - Both saves read the Filter panel as the list reports it, not the address's copy, so an emptied panel saves as no filter.
  - `@object-ui/plugin-list`: `ListView`'s host prop `viewDefaults` accepts `filters`, the view's own conditions for a host that shows them as panel rows; the `filters` personalization part is then judged against them.
- dfafae8: feat(plugin-list): a reader can add any field they may read to their own list from the Hide Fields popover (#30077)
  
  Clause-②: no
  Metadata-protocol: none
  
  The Hide Fields popover on a Console object list (the toolbar's, and the Hide Fields section of the Display panel) listed only the columns the view already has, so a reader who wanted another field on their list had to ask an administrator to change the view for everyone. After the view's columns it now lists every other field of the object the reader may read, unticked: business fields first, then system fields such as Owner. A field the reader may not read is not offered, and neither is a field the object definition marks `hidden`. Ticking one adds it as a column of the reader's own list; unticking it takes it off again.
  
  The addition is the reader's personalization, stored beside their hidden fields in their `ui.list.<object>` preference row (`perView.<view>.addedFields`), never written into the view: another user sees the view's columns, and "Reset to view" drops it with the rest of the reader's list. While it is stored the list's Personalized marker names "Column layout". An added column is fetched and drawn like a declared one, and an added lookup field is expanded in the list read as a declared lookup column is.
  
  A column the view declares with no label of its own (a bare `{ field }` or field name) is now listed in the Hide Fields popover (and in the Group and Row color pickers, which share its list) under the object definition's field label, the label the grid's header shows, instead of under its machine name (`expected_revenue` now reads Expected Revenue); a column's own label and a translation still come first.
  
  It is offered wherever a Hide Fields choice is stored: a view that declares `columns`, and a saved view. On a system view or fallback tab that declares no columns the popover lists the view's columns alone, as before.
  
  For a `ListView` host: two new host props, `addedFields` (the names among `schema.columns` the reader added) and `onAddedFieldsChange` (the door that stores them). Without `onAddedFieldsChange` the popover is exactly what it was. No metadata key and no spec change.
- 6c30357: fix(plugin-list): a list's selection bar over a non-grid view (kanban, calendar, gallery, …) draws a declared bulk action only for a user who holds its `requiredPermissions` and only when its `visible` admits a selected record, through the grid bar's own gate (#30535)
  
  Clause-②: yes (widening) — `@object-ui/plugin-grid` exports `useBulkActionItems` (with the `BulkActionItems` and `LegacyBulkActionItem` types), the grid selection bar's gate, so `@object-ui/plugin-list` reuses it instead of a second copy.
  Metadata-protocol: none
  
  - **Before.** The bar ListView draws itself for every view but the grid folded `bulkActions` through the grid's `resolveBulkActions` and kept only each action's label. An action declaring `requiredPermissions` drew for every user, and one declaring `visible` drew for every selection, while the grid's bar hid both. A name repeated in `bulkActions` drew two buttons under one React key.
  - **Now.** The bar passes the resolved actions through `useBulkActionItems`, the hook the grid's bar and its right-click menu read: an action whose `requiredPermissions` the user does not hold is not drawn (unknown capabilities fail open, as on the grid), an action switched off is not drawn, and `visible` is evaluated once per selected record, drawing the action when at least one selected record passes. A repeated name draws one button. The development warning for an object whose schema could not be read now names the component it came from (`ListView` or `ObjectGrid`) instead of "the grid".
  - **Remedy.** Nothing to change in metadata. A user who should see a gated action needs the capability it declares.
- 733efbd: feat(plugin-list,app-shell): the console's object list keeps the page a reader turned to, in the address
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **`@object-ui/plugin-list`**: `ListView` gains two host props, `page` and `onPageChange`. Passing `page` makes the page controlled: the list reads it every render and asks for every move through `onPageChange` (the pager, the reset to page 1 when the object, filters, sort, search, grouping, page size or view change, and the clamp to the last reachable page when a load comes back empty past the end). A move to the page already shown calls nothing. Without `page` the list keeps its page itself, as before, and `onPageChange` only reports the move. Neither is a schema key.
  - **`@object-ui/app-shell`**: the console's object page keeps the list's page in the `uf__page` param of the list-state family (`LIST_PAGE_PARAM`, `parseListPageParam`), written with replace, so turning the page adds no history entry. Back from a record opened as a full page (the "Open as full page" arrow, a `page` object, a phone, where every record opens as a page and the card list turns the same page), a reload and a copied link all land on that page. Page 1 is no param, a value that is not a whole number from 1 up opens page 1, and "Reset to view" and the signed-out return link drop it with the rest of the list state. The page alone never makes an address read as a link that carries list state. The page's search-param writes now chain until the location moves, so a query change on page 2 and the reset to page 1 it causes no longer overwrite each other.
- f6b8985: fix(ui): a list refused with `400 INVALID_FIELD` names the field, and the column that asked for it
  
  Clause-②: yes (widening) — `@object-ui/i18n` gains two `list.*` keys (`loadErrorUnknownColumnMessage`, `loadErrorUnknownFieldMessage`) in every locale pack; the adapter's raw `$expand`/`$search` error gains a `details` member. Nothing that worked before is refused.
  Metadata-protocol: none
  
  A list view whose query the server refuses with `400 INVALID_FIELD` used to show only "This view's query was rejected". The rejected panel now reads the refused field from the answer's structured `details.field` (never from its sentence):
  
  - when the field is one of the view's columns, it names the column (its authored label, else the field name), the field and the object, and says an administrator needs to correct or remove the column;
  - otherwise it names the field and keeps the filter remedy.
  
  Every other 400, an `INVALID_FIELD` that names no field, and a refused search term keep the panel they had.
  
  `ObjectStackAdapter.find`'s raw `$expand`/`$search` branch now keeps the answer body on `err.details`, as `@objectstack/client` does (`details`, else `error.details`, else the whole body). Before, a view with a lookup column took that branch and lost the field.
- d094752: fix(plugin-list): the list's Group editors no longer offer a formula field, and a refused personal grouping falls back to the list without it
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The server refuses a group key that names a formula field (its value is computed on read, so no driver stores a column to group by). The list view's Group editors offered such a field anyway, and picking it turned the whole list into a load-error page that stayed there, because the Console keeps the reader's grouping in the URL.
  
  - Neither Group editor (the toolbar's Group panel and the Display panel's Group section) offers a field the object declares virtual. The judgement is the spec's `isVirtualSearchField`, the predicate the server's aggregate door calls. Hide fields and Row color still list the field.
  - A level of the reader's own grouping that names such a field (a URL grouping, an old link) is left out of the query. The list shows its rows grouped by the levels that remain, or ungrouped, with a notice above them and a "Remove from grouping" button that writes the grouping without that level.
  - A grouping the view itself declares is queried as declared, so the server's refusal still shows as the error panel: that is a defect in the view's metadata, for its author to fix.
  
  `@object-ui/i18n` gains two keys in every pack, `list.groupingUnstoredNotice` and `list.groupingUnstoredRemove`. The package entry exports `en` and `TranslationKeys = typeof en`, so the two keys widen that published surface; nothing is removed or renamed.
- 767f110: fix(ui): a child amount that follows its parent's currency draws in the parent's currency
  
  Clause-②: no
  Metadata-protocol: none
  
  A `record`-mode amount on a master-detail child may name its parent's code field, `currencyField: 'invoice.currency_code'` (ADR-0144 D2 as amended). The console now draws such an amount in the parent's currency, symbol and fraction digits, on every surface that shows it: the object grid and list view (the read expands the `master_detail` even when no column shows it), the record form and detail view, a related list on the parent's page (cells and the totals line), and the line grid of the master-detail form and the record page's line-items panel (and the master-detail totals). Two lines under one parent read its currency; lines under two parents read each their own. A parent with no code yet shows no symbol, never the tenant's.
  
  A sibling-pointer amount (`currencyField: 'currency_code'`) keeps reading the row's own code, and now also does so in a grid or list that does not show the code column (the read carries the code field) and in a related list (the cell receives its row).
  
  A roll-up `summary` that declares its currency (ADR-0144 D6 as amended) draws as money in the parent record's currency, in the table cell and on the form.
  
  `@object-ui/i18n` reads the parent path in `resolveFieldCurrency` and exports `recordCurrencyPath`, `recordCurrencyReadField`, `withFollowedParent` and the `RecordCurrencyPath` type. `@object-ui/fields` exports `withFollowedParentObject`, `FOLLOWED_PARENT_OBJECT_KEY` and the `ColumnCurrencies` type, and `GridField` takes `columnCurrencies`.
  
  The Studio currency picker offers the parent code fields reached through the object's `master_detail` fields, as `relation.field`, and a stored path reads as the pick; its hint says so.
- c23eafa: fix(plugin-list): the list's 在队列中 ("In a queue") filter is no longer offered on an external (federated) object
  
  Clause-②: no
  Metadata-protocol: none
  
  An ADR-0015 `external` object is served with the platform's injected `queue` column like any `ownership: 'user'` object, but the remote database owns its schema, so the column has no storage behind it and no row of that table can ever sit in a queue. `objectHasOwnershipQueue` now also requires `platformProvisionsStorage(objectDef)` from `@objectstack/spec/data`, so the toggle appears only on objects whose storage the platform provisions. Ordinary `ownership: 'user'` objects are unchanged.
- Updated dependencies [96b5dab]
- Updated dependencies [7da99b7]
- Updated dependencies [85d9264]
- Updated dependencies [3214615]
- Updated dependencies [d0512c2]
- Updated dependencies [4261169]
- Updated dependencies [8b90442]
- Updated dependencies [8fefefd]
- Updated dependencies [ffeda13]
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
- Updated dependencies [a4c3e73]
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
- Updated dependencies [6e68d8f]
- Updated dependencies [3461420]
- Updated dependencies [9049be2]
- Updated dependencies [a52761f]
- Updated dependencies [6db9198]
- Updated dependencies [e8afd1e]
- Updated dependencies [bd65cb6]
- Updated dependencies [df4c06e]
- Updated dependencies [217ba78]
- Updated dependencies [cde492d]
- Updated dependencies [eee4149]
- Updated dependencies [f3a52d3]
- Updated dependencies [d59a1eb]
- Updated dependencies [af3451b]
- Updated dependencies [3a27208]
- Updated dependencies [8c1bf5b]
- Updated dependencies [f68b47c]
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
- Updated dependencies [c1240a3]
- Updated dependencies [5fa9375]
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
- Updated dependencies [ff3f83b]
- Updated dependencies [25fea77]
- Updated dependencies [ea5807e]
- Updated dependencies [4128213]
- Updated dependencies [d3f23d2]
- Updated dependencies [ff12aed]
- Updated dependencies [6c48d48]
- Updated dependencies [f273c9f]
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
- Updated dependencies [cd7f785]
- Updated dependencies [a839020]
- Updated dependencies [a7b8876]
- Updated dependencies [7b10a30]
- Updated dependencies [8b0fbb8]
- Updated dependencies [d3b2aaf]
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
- Updated dependencies [6c30357]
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
- Updated dependencies [9003954]
- Updated dependencies [88282a7]
- Updated dependencies [d074c28]
- Updated dependencies [de6d893]
- Updated dependencies [33c3b5e]
- Updated dependencies [326453e]
- Updated dependencies [f1d1f6c]
- Updated dependencies [a03cf66]
- Updated dependencies [90106d6]
- Updated dependencies [26f4e6d]
- Updated dependencies [c6230f4]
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
- Updated dependencies [75102c8]
- Updated dependencies [d094752]
- Updated dependencies [6aa95dc]
- Updated dependencies [6cde924]
- Updated dependencies [9891065]
- Updated dependencies [870ce55]
- Updated dependencies [5fb79bc]
- Updated dependencies [5b1fe45]
- Updated dependencies [c54a23d]
- Updated dependencies [9af0766]
- Updated dependencies [28af544]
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
- Updated dependencies [8a0516c]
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
  - @object-ui/plugin-detail@18.4.0
  - @object-ui/react@18.4.0
  - @object-ui/types@18.4.0
  - @object-ui/i18n@18.4.0
  - @objectstack/spec@18.4.0
  - @object-ui/mobile@18.4.0
  - @object-ui/plugin-grid@18.4.0
  - @object-ui/permissions@18.4.0

## 18.3.0

### Minor Changes

- b53d9f3: refactor(types,plugin-calendar,plugin-gantt,plugin-list,plugin-view)!: the flat `object-calendar` and `object-gantt` field-mapping keys leave the published schemas; producers emit the `calendar` / `gantt` block (#25923)
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: not-required (no-migration-prescription) No `@objectstack/spec` key, object definition, stored row or stored shape moves: the spec's `ComponentPropsMap['object-calendar']` and `['object-gantt']` rows already refuse every key this change takes off `@object-ui/types`, so no metadata that the spec accepts carries them, and `objectstack migrate meta` has nothing to rewrite. What narrows is the `@object-ui/types` mirror of those rows: its TypeScript interfaces, its tolerant zod mirrors and, for `object-calendar`, the strict authoring face derived from them, which now refuses the five flat keys by name as the spec does. The affected party is a TypeScript author or a hand-written node, reached by the compiler and by `objectui validate`, and the renderers still read the flat spelling a host hands them. One drawing outcome moves: `getGanttConfig` validates a `gantt` block and never validated the flat spelling, so a pre-door stored view whose `options.gantt` carries a value the spec refuses now shows the refusal screen instead of drawing; that row is outside what the spec accepts, and its conversion belongs to the stored-row census of #25923, not to tolerance in a consumer. The other categories are closed on facts: the five packages publish (not unpublished); no ADR-0087 id covers this change (not registered or already-registered); and the narrowed symbols are zod-backed metadata shapes (not runtime-interface-only, type-surface-only or runtime-export-retired). -->
  
  `@object-ui/types` published, on `ObjectCalendarSchema` and `ObjectGanttSchema`, a flat spelling of the field mapping that the spec refuses on the node. A declared flat key is one the strict authoring face derives from, so `objectui validate` accepted the `object-calendar` spelling the spec refuses. The keys only the host writes now live on each renderer package's own hand-off type (ui/AGENTS.md Commandment #0.1), and the producers write the block.
  
  - **`@object-ui/types`**: `ObjectCalendarSchema` (TypeScript and zod) no longer declares `startDateField`, `endDateField`, `titleField`, `colorField` or `allDayField` flat; they are written in its `calendar` block. The `dateField` / `endField` tombstones stay and now prescribe `calendar.startDateField` / `calendar.endDateField`. `ObjectGanttSchema` no longer declares the 29 `GanttConfig` keys flat (`startDateField`, `endDateField`, `titleField`, `progressField`, `dependenciesField`, `colorField`, `viewMode`, `summaryExtent`, `interactions` and the rest), nor the legacy `dependencyField` alias or the `search` / `searchableFields` pair; they are written in its `gantt` block (the pair is not authored at all). `staticData`, `filter`, `sort`, `gantt` and the other node keys stay. For `object-gantt` the strict authoring face already refused every flat key (its arm is the `properties` bag), so the narrowing there is the published TypeScript and zod export.
  - **`@object-ui/plugin-calendar`**: `ObjectCalendarFlatFields` and `ObjectCalendarHandoff` type the flat read `getCalendarConfig` keeps for a host that mounts the renderer directly. The renderer is unchanged: the `calendar` block wins, and the flat spelling is read only without it.
  - **`@object-ui/plugin-gantt`**: `ObjectGanttFlatFields` (derived from `GanttConfig`, plus the alias and the search pair) and `ObjectGanttHandoff` type the flat read the same way. The renderer is unchanged.
  - **`@objectstack/spec`**: the `object-calendar` and `object-gantt` flat-key refusals no longer say `ObjectView` / `ListView` emit the flat spelling; they hand the binding off in the block, and the flat spelling is only a stored-document fallback the renderer still reads. The prescription itself is unchanged.
  - **`@object-ui/plugin-list`** and **`@object-ui/plugin-view`**: `ListView` and `ObjectView`'s `generateViewSchema` emit `calendar: { … }` and `gantt: { … }` on the node they build instead of the flat keys. They emit the block only where the renderer's flat branch drew: a calendar once `startDateField` is declared, a gantt once both dates are, with `titleField` floored at `'name'` as that branch floored it. A gantt binding carrying a value the spec's `GanttConfigSchema` refuses (a pre-door stored `options.gantt`, say) goes out nested too, and now shows the renderer's refusal screen where the unvalidated flat branch drew it.
  
  **BREAKING** for TypeScript code or hand-written nodes that write the flat keys on these two node types.
  
  - **Before.** `const node: ObjectCalendarSchema = { type: 'object-calendar', objectName: 'event', startDateField: 'start' }` compiled, and the `object-calendar` strict face accepted it.
  - **Now.** The flat key is a compile error, and `objectui validate` refuses it by name on `object-calendar` (it already did on `object-gantt`). A renderer handed a flat node by a host still draws it.
  - **Fix.** Move the keys into the block: FROM `{ type: 'object-calendar', startDateField: 'start', titleField: 'name' }` TO `{ type: 'object-calendar', calendar: { startDateField: 'start', titleField: 'name' } }`, and FROM `{ type: 'object-gantt', startDateField: 's', endDateField: 'e', progressField: 'p' }` TO `{ type: 'object-gantt', gantt: { startDateField: 's', endDateField: 'e', titleField: 'name', progressField: 'p' } }` (the `gantt` block requires `titleField`). Code that hands a flat node straight to `<ObjectCalendar>` or `<ObjectGantt>` types it as `ObjectCalendarProps['schema']` or `ObjectGanttProps['schema']`, which carry the flat keys.
- 8eeb3b3: feat(spec)!: retire the list view's `options` bag; stored bags fold onto the top-level blocks, and the renderers read the blocks alone (#25923)
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered list-view-options-bag-folded, ui-list-view-options-bag-folded -->
  
  A flattened list view overlay carried every per-kind block twice: as the top-level `kanban`, `calendar`, `gallery`, `timeline`, `gantt`, `map`, `tree` and `chart`, and again under a legacy `options` bag the top-level block won over per key. Each renderer re-implemented that merge. The bag is retired, and each block has one spelling.
  
  - **`@objectstack/spec`**: the list overlay's `options` is a removed-key tombstone. The view write door refuses a body that carries it, by name, with the prescription to move each `options.KIND` block to `KIND`. The ADR-0087 D2 conversion `list-view-options-bag-folded` folds a stored bag onto the top-level blocks before a row is served (the top-level value wins per key; for `chart`, whose block replaced the bag whole, a bag beside a block is dropped), and `os migrate meta --from 17` lists the same edits for a source. A bag it cannot fold (an `options.grid`, a non-object block, a bag on a form view) is left in place with a TODO. The D3 entry `ui-list-view-options-bag-folded` names what the fold cannot decide: the bag was judged with every key optional, so a folded block can still miss a key its block requires. The page `list-view` component row shares the tombstone.
  - **`@object-ui/types`**: `ListViewSchema.options` takes the spec's tombstone by reference, so every published door refuses a bag at `options` with the spec's text, and the TypeScript face has no bag. `NamedListView.options` is a `?: never` tombstone that names the top-level blocks. The dataset-chart filter refusal reads the `chart` block alone, and the page node's flat `options` is refused with the bag's own text rather than pointed at `properties.options`.
  - **`@object-ui/plugin-list`**: `ListView` reads each kind from its top-level block alone: the render branches, the capability gate, the projection and expand collectors and the fetch effect's dependencies no longer read `options`. The `list-view` registration publishes no `options` input.
  - **`@object-ui/app-shell`**: the object page relays each per-kind block at the top level of the list schema, held by value per block so an equal rebuild keeps its identity, and no longer forwards a stored bag. The interface page sends one `map` block (its derivation with the authored keys laid over) and no bag. The Studio view preview and the list-view inspector no longer fold a bag; the server does. `storedLegacyOptions` is removed.
  - **`@object-ui/plugin-view`**: the host list schema carries the active view's blocks at the top level instead of under `options`.
  - **`@object-ui/plugin-map`**: two development warnings name the view's `map` block instead of `options.map`.
  - **`@object-ui/console`, `@objectstack/rest`, `@objectstack/metadata-protocol`, `@objectstack/lint`**: test pins only (the registry parity row, the write door's refusal and served fold, and the lint finding), no runtime change.
  
  **BREAKING** for a list view body, a page `list-view` node or a `ListView` host that writes `options`.
  
  - **Before.** `{ type: 'kanban', columns: ['name'], options: { kanban: { groupByField: 'stage' } } }` was accepted at the view write door and drew a board laned on `stage`, and `ListView` read the bag beside the top-level blocks.
  - **Now.** The write door and every `@object-ui/types` door refuse `options` by name, and `ListView` reads no bag. A view already stored with one is served folded onto its top-level blocks and renders from them. On the object page those blocks now pass through the same relay defaults as a block written top-level (the kanban `titleField: 'name'` floor, for one), so a folded row can draw differently from its bag where the bag left such a key unset. No reachable source stores a bag (census: 0 rows), and `ObjectView.storedRowParity-10380` pins the folded rendering.
  - **Fix.** Move each block to the top level: `{ type: 'kanban', columns: ['name'], kanban: { groupByField: 'stage', columns: ['name'] } }`, keeping the top-level value where both set a key, and add any key the block requires that the bag never had (a kanban's `columns`, a gantt's `titleField`, a chart's `dataset` and `values`). A grid's settings are top-level keys of the view. Run `os migrate meta --from 17` for a source, with `--write` to apply the edits it can prove.
- 17b5152: feat(spec,ui)!: a record opens one way per object — `navigation.mode` keeps `drawer` (now the default), `page`, `new_window` and `none`; `modal`, `split` and `popover` are retired, and a list page's `recordAction` drops `modal`
  
  Clause-②: no (narrowing)
  
  Metadata-protocol: narrowed (`navigation.mode` refuses `modal`, `split` and `popover`; `interfaceConfig.recordAction` refuses `modal`; an omitted `navigation.mode` defaults to `drawer` instead of `page`)
  
  <!-- adr-0087: registered navigation-mode-overlay-values-removed, ui-record-open-overlay-modes-retired -->
  
  **BREAKING** accept-set narrowing and default change on the record-open surface (`@objectstack/spec`), with the console following it in the same release.
  
  The model, ruled by the maintainer: an object has one default way to open a record — the drawer, which expands to the full page (the same record page at two widths) — and `page` only for an object that declares it. A centred dialog and a popover were extra surfaces for the same record, and the side-by-side pane is each reader's own choice, not something an author fixes for every reader.
  
  - **FROM → TO.** `navigation.mode: 'modal'`, `'split'` or `'popover'` (on a list view, an object's `listViews` entry, or a page list block: `list-view`, `object-grid`, `object-kanban`, `object-calendar`, `object-map`, `object-gantt`, `object-tree`, `object-timeline`) → delete the value; the block takes the `drawer` default. `interfaceConfig.recordAction: 'modal'` → delete the value; the default is `drawer`. Declare `page` only for an object whose record should open as a full page.
  - **The one-line fix.** Delete the retired value. `os migrate meta --from 17` lists the edit for existing sources, and `--write` applies it. A stored `sys_metadata` row is converted when it is read (the `navigation-mode-overlay-values-removed` conversion), so a view saved from Studio with one of the three values keeps loading and opens the drawer.
  - **What the parse says.** Each retired value is refused by name with its prescription, for example "`navigation.mode: 'modal'` was removed in @objectstack/spec 18.3.0 (ADR-0087 D2) — …", at `defineStack` as `STACK_SCHEMA_INVALID` / 422. TypeScript rejects each at a `NavigationMode` position. A misspelt mode keeps zod's own message.
  - **The default.** A navigation block written without `mode` parses to `drawer` (it parsed to `page`). The console never honoured that `page` for a list with no navigation block, because it guessed the surface from the object's field count; that guess is retired too. A list of an object with no authored navigation opens a clicked record in the drawer, whatever its field count, and a mobile viewport still pages. An artifact or stored row that a released toolchain parsed carries the old `page` written out and keeps opening as a full page; delete it to take the drawer.
  - **The split pane.** It is now a reader's preference, read by the console's object page from the browser (`os:record-open-mode`, `drawer` or `split`, default `drawer`). It applies only to a record that opens in the drawer; an object or view that declares `page` keeps its declaration.
  
  The console (`@object-ui/*`): `useNavigationOverlay` defaults a block without `mode` to `drawer` and treats `drawer` as the one overlay mode. `NavigationOverlay` keeps the drawer face and the split face the console's object page draws from the preference; its `modal` and `popover` faces, the `popoverTrigger` / `popoverAnchorRef` props and the `useOverlayAnchor` export are removed, because no caller can reach them. The grid, kanban, calendar, gantt and tree renderers drop their `split` and `popover` plumbing. The registered `object-view` renderer opens records in the drawer (a page on a mobile viewport) instead of paging a field-heavy object. The Studio list-view inspector offers the four live modes, and the list page's `recordAction` the three live values.
  
  Migration for code that imported the removed component API: drop `popoverAnchorRef` / `popoverTrigger` from a `NavigationOverlay` call and any `useOverlayAnchor()` call; pass `mode="split"` with `mainContent` for a side-by-side pane.
- 104cd1a: spec(ui): a list view lets readers hide and show columns by default — `userActions.hideFields` defaults to `true`
  
  Clause-②: yes (widening)
  Metadata-protocol: semantic
  
  A declared default moves. A list view whose `userActions` block says nothing about `hideFields` now offers the Hide Fields control, so a reader can remove a column they do not need without the app author having to turn the control on.
  
  - **Before.** `UserActionsConfigSchema.hideFields` defaulted to `false`, and the list renderer drew the control only for an explicit `hideFields: true`. Generated apps and the CRM example never declared it, so their lists had no way to hide a column.
  - **Now.** The default is `true`, and the list renderer reads `hideFields !== false`, so the spec default and the renderer agree. A view with no `userActions` block parses with none, and the renderer reads the absent key as the new default.
  - **Interface pages.** A page `interfaceConfig.userActions` block that omits the key parses to `true` as well, and the interface page reads the same default: a page that omits the key, or has no `userActions` block, offers the control, and `hideFields: false` withholds it.
  - **Where the choice is kept** does not change. The control only subtracts from the columns the view draws. On a view that declares `columns`, or a saved view, the choice is stored on the reader's own list state and survives a reload for that reader only. On a system view that declares no `columns`, it lasts for the session. It never writes the shared view.
  - **To withhold the control**, write `userActions: { hideFields: false }`. Every authored `hideFields` parses exactly as before, and a non-boolean is still refused.
  - **Compiled artifacts.** A document that serialised an earlier parse (an `os compile` artifact) carries the old written `false` and keeps withholding the control. Recompile it, or delete the key.
  - **Upgrade path.** The ADR-0087 D3 semantic entry `list-view-hide-fields-default-on` carries the change to `os migrate meta` and the upgrade guide. The default change is declared in the build's default-change ledger. No key is added or removed.
- 85ea12f: feat(spec)!: a view no longer declares itself personal — `scope: 'personal'` and `sharing.type` are retired, because nothing ever restricted a view to one user
  
  Clause-②: no (narrowing)
  
  Metadata-protocol: narrowed
  
  Skills-docs: none — no file under `skills/**` teaches either declaration (a `git grep` of `skills/` finds no `scope: 'personal'` and no list-view `sharing.type`; its one `sharing` block is the public form link, which this does not touch); `content/docs/ui/audience-based-interfaces.mdx` now says data mode offers per-user list preferences, not personal views.
  
  <!-- adr-0087: registered view-personal-declarations-removed, ui-view-personal-declarations-retired -->
  
  **BREAKING** accept-set narrowing on the view surface (`@objectstack/spec`), ADR-0049 enforce-or-remove.
  
  A view item saved with `scope: 'personal'`, or a list view saved with `sharing: { type: 'personal' }`, was accepted and served, and every user who could read the object still saw it: both switcher read paths list every view bound to the object, and nothing read either declaration as a visibility rule. The console list toolbar, the one reader of `sharing.type`, then labelled the view "Personal view". Personal named views are ruled to be a user-owned record, not view metadata, and they do not reuse either key.
  
  - **FROM → TO.** `{ name, object, viewKind, scope: 'personal', … }` → `{ name, object, viewKind, … }` (omit `scope`, or write `shared` for a runtime-authored view). `list: { …, sharing: { type, lockedBy } }` (and `listViews.<key>`, an object's `listViews.<key>`, a list view item's `config`) → `list: { …, sharing: { lockedBy } }`.
  - **The one-line fix.** Delete `scope: 'personal'` and delete `sharing.type`, whatever value it holds. `os migrate meta --from 17` lists the edits for existing sources, and `--write` applies them. A stored `sys_metadata` row and an assembled artifact are converted when they are read (the `view-personal-declarations-removed` conversion), so a view saved with either declaration keeps loading and nothing a reader sees changes.
  - **What the parse says.** "`view.scope: 'personal'` was removed in @objectstack/spec 18.3.0 (ADR-0049 enforce-or-remove) — nothing ever restricted a `personal` view item to one user: …" at every door that reads a view item's `scope`, and "`view.list.sharing.type` was removed in @objectstack/spec 18.3.0 (ADR-0049 enforce-or-remove) — nothing enforced it: …" at every list-view door and at `defineStack` as `STACK_SCHEMA_INVALID` / 422. TypeScript rejects both at the authoring site.
  - **Residue.** `type: 'collaborative'`, the default a released toolchain wrote into every parsed `sharing` block, is accepted and stripped, so a view built before this release parses without an edit; `personal` is refused.
  - **Unchanged.** `scope: 'package'` and `scope: 'shared'`; `sharing.lockedBy`; a form view's public-link `sharing` block.
  - **Console.** The list toolbar no longer labels any view personal or shared; a view with `sharing.lockedBy` still shows "Locked by …". `normalizeListViewSchema` drops the legacy `sharing: { visibility, enabled }` pair instead of folding it onto the retired `type`, and the `list.sharingPersonal` / `list.sharingCollaborative` strings are gone from every locale.

### Patch Changes

- 2302b92: feat(console): ownership queues in the Console — a queue picker reading both sources, a Claim button the server decides, and an "In a queue" list filter
  
  Clause-②: no
  Metadata-protocol: none
  
  The server half of ownership queues shipped without a Console face. Now:
  
  - **Queue pickers list both sources.** The flow designer's approver Value for a `queue` approver, and a sharing rule's `queue` recipient, list the queues an installed app declares (`GET /api/v1/meta/queue`) together with the organization's own `sys_queue` records, one list by machine name, and store the name. The approver picker follows the binding the server publishes (`registry-and-data`); with no data adapter, or a server that publishes another binding, it keeps the text box.
  - **Claim.** A record sitting in a queue (no owner, a `queue` named) shows **Claim** in its header only when the explain engine's answer for a transfer of that record carries an admitting `queue_claim` rule; no answer means no button. Claim sends `{ owner_id: <self> }` through the normal update, and a lost race (`409 CONCURRENT_UPDATE`) is reported as "Someone else claimed this record first."
  - **In a queue.** A list of an object served with the injected `queue` column gains an **In a queue** toggle that narrows the fetch (and an export) to `owner_id` empty and `queue` set. Which of those rows come back is still the server's read filter.
  - **Docs.** A new authoring guide, *Queues and assignment rules*, covers declaring a queue and an assignment rule, the `load` requirement, what a parked record is and who sees it, how a claim is spelled, and that a queue is not a messaging audience; the approvals, sharing-rule and RLS pages link to it.
- ab0c5df: refactor(plugin-list): `ListView` reads its view blocks through `ListViewSchema` instead of a `(schema as any)` cast
  
  Clause-②: no
  Metadata-protocol: none
  
  The kanban, calendar, gallery, timeline, gantt, tree and chart blocks and `bulkActionDefs` are declared members of `ListViewSchema`, so `ListView` now reads them as typed members. The host-composed `rowActionDefs`, which the spec refuses on the list surface, is read through one narrow cast typed as the `object-grid` node declares it. Nothing a list view renders or fetches changes.
- d8a9cc5: refactor(plugin-calendar,plugin-gantt)!: the calendar and gantt renderers read their binding from the `calendar` / `gantt` block only; the flat fallback read is retired (#25923)
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No `@objectstack/spec` key, accepted value, stored row or stored shape moves. The spec's `ComponentPropsMap['object-calendar']` and `['object-gantt']` rows already refuse every flat key this change stops reading, `@object-ui/types` stopped declaring them in the earlier slice of #25923, and both producers in the console (`ListView` and `ObjectView`) already write the block, so no metadata the spec accepts reaches the retired read. A stored-row census over every metadata source this repository reaches (examples, apps, the console's shipped metadata, seeds, fixtures, platform-objects) found no stored view or node that writes the binding flat, so `objectstack migrate meta` has nothing to rewrite. What narrows is the drawing outcome for a host that mounts `ObjectCalendar` or `ObjectGantt` directly with a flat node: it now reaches the refusal screen. The `@objectstack/spec` half is prose only: the two refusals no longer say the renderer still reads the flat spelling. The other categories are closed on facts: the packages publish (not unpublished); no ADR-0087 id covers this change (not registered or already-registered); the narrowed type members are package-local hand-off types that neither package's entry exports (not type-surface-only or runtime-export-retired). -->
  
  `ObjectCalendar` and `ObjectGantt` kept a second, flat reading of their field binding for a host that mounts them directly with the keys written on the node. The spec refuses those keys on the node, `@object-ui/types` no longer declares them, and no producer writes them, so that read was a second dialect nothing should reach. It is retired.
  
  - **`@object-ui/plugin-calendar`**: `getCalendarConfig` reads the `calendar` block only. A node that writes `startDateField`, `endDateField`, `titleField`, `colorField` or `allDayField` flat, with no block, shows the "Calendar configuration required" screen, whose hint names the `calendar` block. The package-local `ObjectCalendarFlatFields` and `ObjectCalendarHandoff` types are gone, and `ObjectCalendarProps['schema']` is the published `ObjectCalendarSchema`.
  - **`@object-ui/plugin-gantt`**: `getGanttConfig` reads the `gantt` block only. A node that writes its `GanttConfig` keys flat, with no block, shows the "Gantt configuration required" screen, which now names the `gantt` block, and in development a warning names every flat key the chart did not read, with or without a block beside it. The legacy singular `dependencyField` is read nowhere (the spec spells it `dependenciesField`, inside the block). The package-local `ObjectGanttFlatFields` type is gone; `ObjectGanttProps['schema']` keeps the two search keys `ListView` writes at runtime, now on `ObjectGanttSearchFields`.
  - **`@objectstack/spec`**: the `object-calendar` and `object-gantt` flat-key refusals no longer say the renderer still reads the flat spelling. The prescription is unchanged: write the keys in the `calendar` / `gantt` block.
  
  **Supersedes, in the same release:** `25923-calendar-gantt-flat-keys-handoff.md` (the earlier slice of #25923) says the calendar and gantt renderers are unchanged and still read the flat spelling a host hands them, that `ObjectCalendarProps['schema']` and `ObjectGanttProps['schema']` carry the flat keys, and that the spec refusals call the flat spelling a fallback the renderer still reads. This change retires that read, so those sentences no longer hold: the renderers read the block only, the props types carry no flat binding key, and the refusals no longer say it.
  
  **BREAKING** for code that mounts `<ObjectCalendar>` or `<ObjectGantt>` with a flat node.
  
  - **Before.** `<ObjectGantt schema={{ type: 'object-gantt', objectName: 'task', startDateField: 's', endDateField: 'e' }} />` drew a chart, and the flat keys compiled against `ObjectGanttProps['schema']`.
  - **Now.** The flat keys are a compile error on the props type, and the node shows the configuration-required screen.
  - **Fix.** Write the binding in the block: `{ type: 'object-gantt', objectName: 'task', gantt: { startDateField: 's', endDateField: 'e', titleField: 'name' } }` (the `gantt` block requires `titleField`; the flat branch used to floor it at `'name'`), and `{ type: 'object-calendar', calendar: { startDateField: 'start' } }` for a calendar.
- 4daad78: docs: the README's Contributing Guide and Roadmap links point at the ObjectStack repository (objectstack#26080)
  
  Every package README linked its "Contributing Guide" and "Roadmap" to `CONTRIBUTING.md` and `ROADMAP.md` in the archived `objectstack-ai/objectui` repository. Those documents now live at the root of `objectstack-ai/objectstack`, which is where the links point; the `@object-ui/console` README's roadmap links move there too. No code, export or behaviour changes.
  
  Clause-②: no
  Metadata-protocol: none
- dc9d1ff: feat(plugin-list): a list block on a page caps its rows and ends with a "View all N" link; a tabbed list block caps each tab and badges each tab with its count
  
  Clause-②: yes
  Metadata-protocol: none
  
  A `list-view` block in a page region half the page or wider used to draw the whole object list: every row of its query, the toolbar, the `#` column, every column of the view and a horizontal scrollbar. It now draws a capped list:
  
  - **The rows.** At most `dataSource.limit` of them, the key every page element's data binding already declares, and 5 when the block states none. The cap is the query's own window (`$top`), so a capped block never fetches the rest.
  - **The columns.** The view's first four visible columns, in a table fixed to the block's width; the rest are dropped, not scrolled. A view that declares no columns draws the object's `highlightFields` led by its name field, else each record's display name.
  - **No object-list chrome.** No toolbar, view tabs, row-number column, pager or record-count bar. A click on a row opens the record, as a grid row does.
  - **The link.** Under the rows, 「View all N →」 (`list.viewAllCount`, new in all ten language packs) opens the object list on the block's bound view, the same destination the compact list's "View all" link opens.
  
  A region narrower than half the page keeps the compact list, and a list outside any page region (the object list page, a block with no page around it) keeps the full list.
  
  `page:tabs` now badges a tab holding `list-view` blocks with the number of records those blocks' own queries matched, summed with the `record:related_list` counts it already derives. Such a tab is mounted while inactive, hidden, so the badge is there before the tab is opened; a tab with an authored `count` keeps mounting on open only. Nothing an author writes changes. The published surface widens in three places, which is what `Clause-②: yes` declares: the i18n key `list.viewAllCount` in all ten packs; `usePageTabCountReporter`, a new export of `@object-ui/components`, the count channel a `page:tabs` panel opens to the blocks inside it; and `ListView`'s two new optional host props that use it, `capped` and `onTotalChange`.
- 5cc31c7: fix(plugin-list): the Display popover's Layout row folds its segments to icons when they would not fit
  
  Clause-②: no
  Metadata-protocol: none
  
  On a list that offers four layouts, the Layout row of the Display popover read 「布局 | 表格 | 看板 | 日历 | 时间线」 and broke each label onto two lines: the popover is a fixed width and the row shares it with its title. In English the labels are longer still.
  
  What changes:
  
  - The row now measures the width its segments need with every label shown against the width it has, in whatever locale is rendering. When they would not fit, every segment but the selected one shows its icon only. The selected segment keeps its label.
  - A folded segment keeps its accessible name and its tooltip (its `aria-label` and `title`), so it is still announced and still named on hover.
  - The fold is measured, not a count or a breakpoint: two layouts keep their labels, and the same row unfolds wherever it fits again.
  - Labels in the row no longer wrap, and the popover keeps its width.
  
  What to do: nothing. Nothing a view or object declares changes.
- 34c2407: feat(app-shell,components): the record drawer opens a related row or a lookup in place, one level at a time, and its bar names no object
  
  Clause-②: no
  Metadata-protocol: none
  
  The console's record drawer is one drawer (objectstack#26679):
  
  - **The bar.** Its left side is empty at the root: no object name and no "n / N" position. Its right side holds `↑` `↓` (previous / next through the level's sibling set, disabled at the ends; `↑` / `↓` and `k` / `j` while no text field, menu or grid has the keyboard), `⤢` (icon only) and `✕`. `NavigationOverlay` gains three optional props for it — `onBack`, `trail` and `stepper` — and keeps its title as the accessible name only, on every host.
  - **The root steps through the list.** `ListView` reports the rows it shows, in their order, through a new `onRowsChange` host prop (beside `onTotalChange`, answered by a paged grid; a board or a grouped grid reports no rows). The object page hands them to its drawer, so `↑` `↓` at the root move to the previous / next row, disabled at the first and the last.
  - **In place.** A related row, a lookup value or any record link inside the drawer opens that record in the same drawer and keeps the previous one on a stack. The bar shows `←` and the path (each ancestor returns to its level); `←` or `Esc` goes back one level, `Esc` at the root closes, `✕` closes the whole stack. `↑` `↓` one level down step through the rows the parent's related list showed, never across levels. Each level keeps its own `?tab=`. An object that declares `navigation.mode: 'page'` still opens its page.
  - **⤢ at any level** opens that record's page with the levels below it as its `?from=` trail, so its back link reads the record it was opened from; the page offers "Collapse to drawer", which returns to the drawer with the stack restored.
  - **On the record page**, a related row or a lookup opens its record in a drawer over the page, under the same rules.
  - **`data-table` inside a dialog.** A table drawn inside a dialog now opens its rows: the row click ignored every click with a dialog ancestor, so a related list inside a record drawer drew pointer rows that opened nothing. Only a dialog portalled out of the row (one that does not contain it) still stops the click.
  - **What a reload keeps.** The root stays `?recordId=` on an object list; the levels above it live in memory, so a reload shows the root record.
  
  Published-type additions, all optional: `RelatedRecordHandlers.onView` receives the ids of the rows on show as a third argument, and `RelatedList`'s `onRowClick` receives those rows as its third argument. The i18n packs gain `detail.collapseToDrawer` in all ten languages. In zh, the `⤢` label (`detail.openAsFullPage` and `console.objectView.expandToPage`, kept byte-identical) reads 整页打开.
- 7414fc8: feat(plugin-list,plugin-grid,i18n): the Display menu's Open records section — the reader's drawer | split preference, or the object's declared full page — and a host node beside each row's record link (#26681)
  
  Clause-②: no
  Metadata-protocol: none
  
  - **`@object-ui/plugin-list`**: `ListView` takes a `recordOpen` host prop and hands it to the Display menu (`ViewSettingsPopover`), which draws an Open records section after Layout. For a drawer-mode object it offers two segments, Drawer | Split, writing the reader's own preference through the host's `setPreference`, with a note that the choice is the reader's and that both expand to the full page. For an object or view that declares `navigation.mode: 'page'` it draws one read-only line instead; for `new_window` and `none`, nothing. A host that passes no `recordOpen` draws no section, so every other host is unchanged. It is a host prop, not a view key: no metadata is added, and the section neither counts toward the Display trigger's changed-settings count nor returns under "Reset to view default".
  - **`@object-ui/plugin-list`** and **`@object-ui/plugin-grid`**: `ListView` and `ObjectGrid` take a `recordLinkAdornment` host prop — a node drawn beside each row's record link, after the anchor and never inside it: beside the first column the view links (`link: true`), else beside the auto-linked primary field. `rowAdornment` is unchanged: it sits beside the row's title, which need not be where the record opens from. The console passes an "open as full page" arrow through it for a row that opens the drawer. Absent, the link cell is exactly the anchor it was.
  - **`@object-ui/i18n`**: the section's five `list.*` strings (`recordOpen`, `recordOpenDrawer`, `recordOpenSplit`, `recordOpenNote`, `recordOpenDeclaredPage`) and `console.objectView.openAsPage`, the tooltip of the console list's open-as-full-page arrow, in all ten packs.
- 5866877: fix(plugin-list): the list toolbar shows a view's sharing type and lock owner as read-only text instead of a Share button that did nothing
  
  Clause-②: no
  Metadata-protocol: none
  
  A list view declaring `sharing` drew a ghost "Share" button with no click handler: clicking it opened nothing and sent nothing, and `sharing.lockedBy` was never shown anywhere. No view-sharing control or endpoint exists for the button to open, so it is now a non-interactive indicator:
  
  - **The sharing type**, localized: "Personal view" for `type: 'personal'`, "Shared view" for `type: 'collaborative'`.
  - **The lock owner**, when `sharing.lockedBy` is set: a lock icon and "Locked by USER", with `lockedBy` rendered as written (the spec declares it a free string naming the user who locked the view configuration).
  - The tooltip carries both, so the narrow toolbar, which hides the text, still says them.
  
  New `list.*` keys `sharingPersonal`, `sharingCollaborative` and `sharingLockedBy` ship in all ten `@object-ui/i18n` locale packs and in the plugin's English defaults. The element keeps its `share-button` test id.
- 2140821: fix(ui): a calendar event and a gantt bar open the same record page a grid row opens in the console
  
  Clause-②: no
  Metadata-protocol: none
  
  In the console a calendar event or a gantt bar opened a second, smaller rendering of the record (the quick-look `RecordDetailPanel`), while a grid row or a kanban card of the same object opened the record page in the drawer, with the drawer stack and ⤢ to the full page. Now every view opens the record page:
  
  - **Calendar and gantt.** A host's `onRowClick` takes the click, as it already did on the kanban, the grid, the gallery, the map, the timeline and the tree. Before, both views let their own drawer outrank the host's handler, and the gantt's registration never forwarded one. The console's handler opens the record in the drawer, or on its page where the view or the object declares `page`. Before, a calendar view that declared `page` opened the quick-look drawer instead.
  - **The renderers' own drawer is the fallback.** A calendar or gantt that nobody hands a click (a standalone block, a list with no host handler, a host outside the console) still opens its own drawer, as before. `ListView` passes the two views its click router only when its own host routes record clicks, so a hostless list keeps that drawer instead of a click that opens nothing.
  - **Gantt registration.** `ObjectGanttRenderer` forwards a function-typed `onRowClick` and nothing else. An authored non-function value is dropped, and host `data` stays dropped.
  - **`RecordDetailPanel`** is unchanged apart from its docblock, which names it as the fallback and its later removal.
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
- f0857d2: fix(ui): four KPI tiles sit two across on a phone, a calendar's footer says its count is the loaded dates', and the record not-found page says the record may also be one you cannot read
  
  Clause-②: no
  Metadata-protocol: none
  
  Three console rows from a full HotCRM browser pass:
  
  - **A layout `grid` with a bare `columns` of 4 or more draws two tiles across on a phone** (below `sm`), then the authored count from `md`. A home page's KPI strip (`columns: 4` over `object-metric` tiles) took a row per tile and filled the first screen; it now reads as the dashboard's own phone layout for metric tiles. A bare 2 or 3 still stacks on a phone and pairs from `sm`, and an authored breakpoint object (`columns: { xs: 1, md: 4 }`) is drawn as written.
  - **A calendar view's footer says `N records loaded for these dates`.** The calendar fetches the window of dates it draws, so the footer's count is that window's records, not the view's total; it read "N records", the words a grid uses for the whole view. A grid, a board and a calendar over rows handed in whole keep "N records". New count family `list.calendarRecordCount` in all ten packs.
  - **The record not-found page says the record "does not exist, may have been deleted, or you may not have access to it".** The server answers a record the reader may not see the same as a missing one (`404 RECORD_NOT_FOUND`, so existence is never revealed), so the page cannot tell the two apart and now names both. `empty.recordNotFoundDescription` and `detail.recordNotFoundDescription` change in all ten packs.
- 5da3a8c: fix(plugin-list): a filter row with no value is not a filter, a date sort reads Oldest → Newest, a sort keeps one row per field, and an empty list says how to start
  
  Clause-②: yes (widening: `@object-ui/i18n` gains `list.clearSearch`, `sortBuilder.oldestFirst` and `sortBuilder.newestFirst` in all ten locales, and `SortBuilder`'s `fields` entries take an optional `type`; no accept set moves)
  Metadata-protocol: none
  
  - **Unfinished filter rows.** A filter-panel row with no value yet is no longer counted on the Filter badge, no longer turns the list into "No matching records", and is no longer handed to the host's `onFilterChange`, so the console does not store it as the user's list state and it does not come back after a reload. The panel still shows the row so it can be finished.
  - **Date sort direction.** The sort picker names a `date` or `datetime` field's direction "Oldest → Newest" / "Newest → Oldest" instead of "A → Z" / "Z → A". The list hands the picker each field's type.
  - **One sort row per field.** A field another sort row already orders by is unavailable in the other rows, "Add sort" starts on the first field no row holds, and it is disabled once every field has a row.
  - **Clear search.** The "No matching records" a search produced offers "Clear search".
  - **Create on an empty list.** An empty list offers Create whenever the host gives a create path and the user may create, without the view having to declare an inline `addRecord` block. An author's `addRecord: { enabled: false }` or `userActions.addRecordForm: false` still withholds it, and a view that declares the inline block keeps its Create as before.
- 277275a: feat(plugin-grid,plugin-list,app-shell,i18n): record pane v4 in the console — a record opens beside the list by default, ⤢ maximizes it in place on the same URL, and the full page opens only from the row's ↗ and the record header's ⋯ (#27545)
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  No metadata key is added, removed or read differently: every change is in how the console opens a record from a list, and in the reader's own preference. The mechanics (the split face, the non-modal drawer, maximize, the list's narrowed faces) shipped in the change before this one.
  
  - **`@object-ui/app-shell`**
    - The object page opens a record beside the list unless the reader prefers the drawer (Display menu); a reader who prefers the full page gets it from a row click. Below a 1000 px content area the pane is a non-modal drawer over the list.
    - The list is one element whatever the pane does, so it keeps its scroll. A click on another row swaps the pane's root record. The open row is tinted, follows ↑ ↓ and scrolls into view.
    - A `?recordId=` change (a row click, a step) re-renders none of the list: the router's setter and the list's handlers no longer change identity with the URL.
    - The bar's ⤢ maximizes the pane in place and no longer routes; nested levels share it. The full page opens from the row's ↗ and from the record header's `⋯`, whose last host item is 「Open as full page」. 「Collapse to drawer」 is drawn only on a page the ↗ opened.
    - A step keeps the record on screen until the next one arrives, and ↑ ↓ warm the related counts of both neighbours.
  - **`@object-ui/plugin-list`**
    - The Display menu's Open records section draws a third segment, Full page, when the host passes the new optional `recordOpen.selectPage`; a host that passes none sees two segments, as before, but now in the order Split | Drawer (it was Drawer | Split), since Split is the default. `recordOpen.preference`, an input the section only reads, also accepts `'page'`. `setPreference` still takes `'split' | 'drawer'`, so a host's setter keeps its type. The note says a record's ↗ always opens the full page.
    - Beside a record pane the record-count bar no longer prints the count (the console prints it under the list); the rest of the row stays.
  - **`@object-ui/plugin-grid`**: narrowed beside a pane, the row-actions column keeps its header's accessible name but draws no label, so it is only as wide as its ⋮.
  - **`@object-ui/i18n`**: `list.recordOpenPage` in all ten packs, and `list.recordOpenNote` reworded in all ten.
- 71de060: fix(plugin-calendar): a calendar opens on the date its `calendar.initialDate` declares
  
  Clause-②: yes
  Metadata-protocol: none
  
  `calendar.initialDate` is now read where `ObjectCalendar` seeds the date it opens on. Before, every calendar opened on today whatever the key said, so a renewals calendar whose records fall months ahead opened on an empty month.
  
  - **Absent:** today, as before.
  - **A wrapped date-macro token** (`{today}`, `{next_month_start}`, `{3_months_from_now}`, …): the date the token resolves to when the calendar opens, through the same `resolveDateMacros` resolver filter values use.
  - **`first_record` / `next_record`:** one extra one-row read — the view's filter, plus a present start date (`first_record`) or a start date on or after the start of today (`next_record`), sorted by the start field ascending, one row — and the calendar opens on that record's start date. A `date` start field is bounded as a calendar day, any other as the instant of local midnight. No qualifying record, or a failed read, opens on today.
  
  The calendar shows the month, week or day of its active mode that holds the date. The seed happens once, on mount: after it, the user's navigation owns the date, and an anchor answer that arrives after the user has navigated is discarded.
  
  Both producers of the `object-calendar` node — a list view's calendar branch (`ListView`) and `ObjectView`'s generated calendar view — now forward `initialDate` inside the node's `calendar` block; before, they forwarded the block's five field bindings by name and dropped it. The `[PLANNED — not yet rendered]` marker is gone from `CalendarConfigSchema.initialDate`'s description, which now reads one sentence per form, and the `calendar` registry input descriptions of `object-calendar` and `list-view`, plus the designer's `calendar` options type, list the key.
- 85a1b9d: feat(console): a kanban view's `kanban.lanes` now decides which lanes the board draws, and in what order
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `kanban.lanes` (an ordered list of the group field's stored option values) was declared in the spec but the Console did not read it yet, so a board still drew one lane per option. A task board that filters out completed tasks kept an always-empty `Completed` lane, and an author could not reorder lanes.
  
  - **The board draws the listed lanes, in the listed order.** Each lane is titled with its option's label, and a translated label still wins. A lane whose option is a `lost` lifecycle kind still starts collapsed. Without `lanes` the board is unchanged: one lane per option.
  - **Nothing is hidden.** A record whose value is not listed lands in the board's `Uncategorized` lane, both when the board groups loaded records and when it pages each lane on its own. To keep records off the board, filter the view.
  - **Both routes agree.** A list view and an `object-view` element hand the lanes to the board the same way.
  - **`@object-ui/core`**: new `kanbanDeclaredLanes(lanes, options)`, which turns a list view's `kanban.lanes` into the `object-kanban` node's `columns`.
  - **`@objectstack/spec`**: the liveness ledger records `kanban.lanes` as live.
- 700ec85: feat(console): a percent field with `percentDisplay: 'plain'` shows the percentage with no progress bar
  
  Clause-②: no
  Metadata-protocol: none
  
  `FieldSchema.percentDisplay` (`bar` or `plain`) was declared ahead of its renderer, so every percent field still drew a progress bar, including rates and probabilities such as an opportunity's win probability. The Console now reads it:
  
  - **The percent cell.** `PercentCellRenderer` in `@object-ui/fields` prints the formatted percentage alone when the field says `percentDisplay: 'plain'`. An absent key or `bar` keeps the bar beside the number, as before. The number itself is unchanged: same storage reading (`max`), same decimal places (`scale`), same locale.
  - **Every read-only host.** The list grid, the record page's fields and header chips, the quick-look panel, related lists and gallery cards all draw that one cell. Each builds the cell's field metadata key by key, so each now copies `percentDisplay` beside `useGrouping`: the grid's three configured-column paths, the detail enrichment key list (record page fields and header chips), the quick-look panel, the related list and the gallery card.
  - **The field form.** The field designer offers a `percentDisplay` select (Bar / Plain) on `percent` fields. Left untouched it writes nothing, and the field keeps the bar.
  - **The contract.** `percentDisplay`'s describe no longer says the Studio UI does not read it, and its liveness row is `live`, naming those relay sites.
  
  Nothing to migrate: a field that already says `plain` now shows it.
- 61de599: fix(plugin-list): the list toolbar offers the "In a queue" toggle only when the organization has at least one queue
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The "In a queue" toggle showed on every list of an owned object, because the platform adds the `queue` column to every such object. In an organization with no queue it could only ever return an empty list. It now appears when both of these hold:
  
  - **The object carries the platform's `queue` column**, as before.
  - **The session says the organization has a queue.** `GET /auth/me/permissions` answers `hasAnyQueue` (true when the organization has a declared queue or a `sys_queue` row). The console already reads that answer once per session, so opening a list sends no new request and reads no queue list.
  
  When the answer is unknown (no permission provider is mounted, the role-based `PermissionProvider` is used, or the session is anonymous), the toggle stays hidden. Turning the toggle on filters exactly as before, and the server's queue behaviour (claim, release, the read rule) does not change.
  
  `@object-ui/permissions`: `PermissionContextValue` gains one optional member, `hasAnyQueue?: boolean`. `MePermissionsProvider` sets it from the authenticated answer. It is `undefined` with no answer.
- 755794f: feat(console): on a grouped list or a kanban board, the record pane's counter and ↓ ↑ step within the opened record's group or lane, and the counter's tooltip names it
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A record opened from a grouped list (a contact list grouped by account) or from a board drew no 「3 / 21」 counter and no ↓ ↑ in its pane, so stepping to the next record meant closing the pane and clicking the next row. Now:
  
  - **The pane steps within the group.** The counter counts the rows of the opened record's group (a board: its lane), ↓ ↑ step through them in the order the list draws them, and the last row of a group has no ↓. The counter's tooltip names the group — 「Acme Corporation 中第 1 条，共 3 条」 — where an ungrouped list's names the view. A nested group is named by its path of headings. The record page opened from the row's ↗ steps the same way.
  - **Shown rows only.** A collapsed group or lane draws no rows and is not stepped through; a server-grouped group steps through the page of it on screen.
  - **An ungrouped list is unchanged**: its counter and tooltip are as before.
  
  Host channels, never authoring keys: `ObjectGrid` and `ObjectKanban` gain an optional `onRowGroupsChange` prop that reports the open groups (lanes) with their headings and rows (`ObjectGridRowGroup`, `KanbanLaneRows`), and `ListView`'s `onRowsChange` gains an optional second argument, `groups` (`ListViewRowGroup`), on a grouped grid and a board.
- b889c40: feat(plugin-list): a list emptied by a filter the reader applied offers "Clear filters" as its primary action
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A list whose own filter panel or "In a queue" toggle left it with no rows said to adjust or clear the filters, and its only button was "Add record", which creates a record while the list is filtered. Now:
  
  - **Filtered by the reader:** the empty state draws "Clear filters" as the primary button and "Add record" as the secondary one. A click removes the reader's whole query (the filter panel's conditions, the "In a queue" toggle and the search), so the toolbar's filter badge clears and the rows come back. The cleared panel group is emitted through `onFilterChange` like any panel edit, so a host that stores it stores the empty group.
  - **Searched only:** unchanged. "Clear search" sits beside the primary "Add record".
  - **Filtered by the view only:** no clear action. The view's declared filter is not the reader's, and "Clear filters" never removes it.
  - **User-filter chips** are not cleared by this action: each chip clears in place.
  
  `@object-ui/i18n` gains one string, `list.clearFilters` ("Clear filters"), in every locale pack.
- f67bbec: feat(plugin-list): a phone list offers Sort and its own search
  
  Clause-②: no
  Metadata-protocol: none
  
  Below the `sm` breakpoint the list toolbar used to draw only Filter and Display: Sort and the list-scoped search were hidden, and the only way to find a record by name was the global search. Now:
  
  - **Sort** rides in the Display panel below `sm`, the same Sort panel the toolbar's Sort popover draws, so the bar gains no button. Below `sm` the Display panel now takes the phone's width, as the Filter and Sort panels do. A toolbar with no Display panel (`compactToolbar: false`, or nothing else to display) keeps the Sort button on the bar at every width.
  - **Search** is an icon that expands into a field in place. Enter or Escape folds it back to the icon, which then shows the active keyword; the clear button empties the term and folds it.
  
  Both follow the same `userActions.sort` / `userActions.search` flags as the desktop toolbar, and a list whose search resolves to no field still draws none. Nothing a view declares changes.
- ea150b7: feat(ui)!: a record opened from a list opens in the drawer by default, and the split pane beside the list retires
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (runtime-export-retired @object-ui/components#RECORD_SPLIT_MIN_CONTENT_PX, @object-ui/components#RecordListFaceProvider, @object-ui/components#useRecordListFace, @object-ui/components#recordListFaceFor, @object-ui/components#RECORD_LIST_CARD_FACE_BELOW_PX, @object-ui/components#RECORD_LIST_NARROW_COLUMN_COUNT, @object-ui/components#RecordListFace) the retired operands are a React context provider, a hook, a helper, two constants and a type of the split pane's narrowed list face, in a published ui package's entry; no packages/spec schema, no registered node type, no ADR-0087 conversion surface and no stored shape names them (the split mode already left `NavigationModeSchema`), so there is nothing for `objectstack migrate meta` to rewrite -->
  
  **BREAKING** for a host that drew the split pane through `@object-ui/components`, read its narrowed list face, or passed the Display menu a `split` choice. The maintainer ruled 「默认改抽屉，分屏彻底退役，只留抽屉和整页」: a record opens in the drawer or as the full page, and the split pane is gone.
  
  - **The Console.** A row click on a drawer-mode object opens the record in the non-modal drawer over the list, which keeps its full width and every view column. A click on another row swaps the record, ↑ ↓ step through the list, the drawer drags from 360 px to 60% of the window, and ⤢ maximizes it in place. A view that declares `navigation.mode: 'page'` and a phone still open the full page. No metadata changes: `navigation.mode` keeps its values.
  - **The reader's preference.** The Display menu's 「打开记录」 (Open records) offers Drawer and Full page only. The preference under `os:record-open-mode` is `drawer` or `page`; a stored `split` is an unknown value and reads as the default, the drawer, with no compatibility read.
  - **`@object-ui/components`.** `NavigationOverlay` draws the drawer for `mode: 'drawer'` and no longer has a `split` face: `NavigationOverlayMode` is `page | drawer | new_window | none`. Over a `mainContent` list the drawer is non-modal and undimmed, as before, and the list keeps its full width. The open-row store stays (`ActiveListRecordProvider`, `useIsActiveListRecord`, `ActiveListRow`, `useScrollActiveListRecordIntoView`, `listRecordIdOf`). The split pane's 「Close panel」 label is no longer drawn; the drawer's ✕ is 「Close」.
  - **`@object-ui/plugin-grid`.** The grid no longer narrows to three columns or to compact card rows beside a record pane; it draws every view column.
  - **`@object-ui/plugin-list`.** `ListView`'s record-count bar always prints its count. The `recordOpen` host prop offers two choices: its `preference` is `'drawer' | 'page'`, its `setPreference` takes either, and its `selectPage` member is gone (pass `setPreference('page')`).
  - **`@object-ui/i18n`.** `list.recordOpenSplit` leaves all ten packs.
  
  What leaves, and what to write instead:
  
  - FROM `RECORD_SPLIT_MIN_CONTENT_PX` TO nothing: the drawer has no width floor to fall back from.
  - FROM `RecordListFaceProvider` TO nothing: no list is narrowed any more, so there is no face to publish.
  - FROM `useRecordListFace` TO nothing: a list under the drawer draws its full face; read `useIsActiveListRecord` for the open row.
  - FROM `recordListFaceFor` TO nothing.
  - FROM `RECORD_LIST_CARD_FACE_BELOW_PX` TO nothing.
  - FROM `RECORD_LIST_NARROW_COLUMN_COUNT` TO nothing.
  - FROM `RecordListFace` TO nothing.
  
  A host that passed `mode="split"` to `NavigationOverlay` passes `mode="drawer"` with the same `mainContent`. A host of the Display menu that passed `selectPage` drops it and lets `setPreference` receive `'page'`.
- 8c93af7: feat(plugin-list, app-shell): one "Personalized" marker beside the list title holds the one reset to the view
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **The marker.** While a reader's list differs from its view, the Console draws a **Personalized** marker beside the list title (in the page header, and beside the phone title as an icon alone). Opening it names what differs (filters, search, sort, grouping, column layout, hidden fields, density, layout, row color, row numbers, inline editing) and holds **Reset to view**, with a sentence saying what it covers and what it leaves alone. It is not configurable: no metadata key or option.
  - **The one reset.** It drops the active view's stored entry and the cached search term, removes the reader's whole `uf_*` family from the address bar (Filter panel, search, sort, grouping and every user-filter chip), and opens the list again, so a reload or Back does not bring the old list back. Not list state, so untouched: the record-open preference, pinned views and their order, favorites, and a "View all" link's `filter[...]` scope.
  - **Gone.** The header ⋯ entry "Reset view", and, on the Console list, the Display panel's "Reset to view default". The sort popover's reset and the Filter panel's "Clear all" stay: each puts back one control.
  - **`ListView` (`@object-ui/plugin-list`)** gains one optional host prop, `onPersonalizationChange(parts)`, reporting which parts of the list on screen differ from the view (`sort`, `filters`, `search`, `grouping`, `hiddenFields`, `density`, `layout`, `rowColor`, `rowNumbers`, `inlineEdit`; `columns` is in the part type for a host to add). With it the Display panel draws no reset of its own; without it nothing changes. `viewDefaults` also accepts `grouping`, the view's own grouping under one the host laid over it; a `viewDefaults` without that key leaves the grouping `schema` opened with as the view's.
  - **Copy (`@object-ui/i18n`).** New `console.objectView.personalized`, `personalizedHeading` and `personalizedParts.*` in all ten packs; `console.objectView.resetView` and `resetViewTitle` now label the marker's reset and say everything it covers. No key is removed.
- 02c9f98: fix(ui): a tree list view draws the view's authored empty state, and the tree's load failure is translated
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Empty tree views.** A list view shown as a tree now draws the same empty state as the grid and the gallery: the view's authored `emptyState` (title, message, icon, link) first, otherwise the localized "Nothing here yet" copy, with the same Create, Clear search and Clear filters actions. It used to draw the tree's generic "No data" line, so guidance authored on the view was lost on that layout. The list toolbar stays above it.
  - **Tree load failures.** A tree whose read fails shows the translated "Couldn't load records" title with the error's own message under it, in the alert panel the list uses, instead of the English line "Failed to load tree: …" on every page.
  
  No metadata key or option is added.
- cfe5d49: fix(plugin-list): a list view whose `sharing` sets `lockedBy` and no `type` shows its lock indicator
  
  Clause-②: no
  Metadata-protocol: none
  
  The list toolbar drew its read-only sharing indicator only when the view declared `sharing.type`. `ViewSharingSchema` defaults `type` to `collaborative`, and the served view carries the authored body without that default, so a view authored as `sharing: { lockedBy: 'admin@objectos.ai' }` showed no lock: other readers did not learn the view was locked.
  
  - **Now.** The indicator draws when `sharing` declares a `type` or a `lockedBy`; the lock keys on `lockedBy` alone. An absent `type` shows the spec's default type label ("Shared view"), read from `ViewSharingSchema` rather than restated in the renderer.
  - **Unchanged.** A view with `type` set renders as before, a `sharing` block with neither key shows nothing, and no key, value or copy changes.
- 7a221ac: feat(plugin-list): the list's empty-state "Clear filters" also clears the user-filter chips, so a list emptied by a chip alone offers it
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A list emptied by a user-filter chip alone (the quick-filter chips above the grid) said "No records match your current filters or search" and offered only "Add record": the chip kept its selection inside `UserFilters`, out of the list's reach. It now offers "Clear filters" as its primary action, as a list emptied by the filter panel or the "In a queue" toggle does, and one click clears the chips with the rest of the reader's query.
  
  - **`UserFilters` takes an optional `ref`** that receives a `UserFiltersHandle` (exported from `@object-ui/plugin-list`) while a dropdown or toggle bar is mounted. Its `clear()` empties every chip, author defaults included, exactly as pressing each chip's × would: `onFilterChange` receives no conditions, and `onSelectionsChange` reports every chip field with an empty selection, so a host that persists selections per field (the console's `uf_*` URL params) drops each one. The selection stays the bar's own state, and the bar is not remounted. A host that passes no ref gets the bar unchanged.
  - **Preset tabs are not cleared.** A tab is one of the view's presets, not a filter the reader added: tabs mode sets no handle, and a list a tab empties still offers no clear action.
  - No metadata key, option or copy changes.
- 46e2400: fix(ui): the list flow works at phone width — 44 px touch targets, panels inset from the screen edge, a pager on the card list, pull-to-refresh only at the top, and an active sort shown on the bar
  
  Clause-②: no
  Metadata-protocol: none
  
  Measured in a real browser at 375 and 390 px on the CRM and showcase examples. Every change below applies below the `sm` breakpoint only, so wider screens are unchanged, with two exceptions said where they occur.
  
  - **Touch targets.** The list bar's view switcher, Filter, Sort, Display and phone search (its field and Clear too) were 24 to 32 px. They are 44 px now. The same goes for the view switcher's menu (search, rows, star, pin, New view, Manage views), the Filter panel (field, operator, value, Remove, Add filter, Clear all, And/Or), the Sort builder, the Group editor and the Display panel's rows, switches and footer buttons. On a touch screen a view row's star and pin always show, because there is no hover to reveal them. This holds at every width on a touch screen, and a mouse still reveals them on hover.
  - **Panels.** The Filter, Sort and Display panels keep 16 px from both screen edges. They used to run flush against one edge.
  - **Whole labels.** A sort level and a filter condition give the field select its row's whole width, so a label such as "Last Modified At" is no longer cut to "Creat…" or "Accou…". The filter value field uses 16 px text, so iOS Safari does not zoom in when it is focused.
  - **Long lists.** Under server pagination, the phone's card list showed only the first page (50 of 403 records), with no way to reach the rest except search or filter. It now ends in a pager (First, Previous, page N of M, Next, Last) that turns the same page the table's pager does. It uses the table's existing words.
  - **Pull-to-refresh.** The list bound the gesture to its root, which never scrolls, so a downward drag halfway down the list (a reader scrolling back up) showed "Pull to refresh" and refetched. `usePullToRefresh` now starts a pull only when every scroll box between the touched node and the bound element is at its top. This applies at every width, wherever the hook is used.
  - **Back from a record a list opened.** On a phone a list row pushes the record's page and now marks the push as a related row does, so the page's 「‹」 goes back in the history to the list. Back after it then leaves the list instead of opening the record again. The 「‹」 still reads the object's plural. A phone answering a drawer link replaces the list and stays unmarked; desktop is unchanged.
  - **Active sort.** Below `sm` the Sort builder lives in the Display panel, so the bar used to show nothing once a list was sorted. While a sort is active, the bar now keeps the Sort trigger with its level count, which opens the builder. It steps aside while the phone search field is open.
  
  Nothing a view declares changes, and no public prop, package export or translation key is added.
- c2a5be0: fix(plugin-list): every export entry in the list's Display popover stays inside the panel
  
  Clause-②: no
  Metadata-protocol: none
  
  A list view that offers several export formats (for example CSV, XLSX and JSON) drew Refresh and one "Export as …" entry per format in a single footer group that could not wrap. At the popover's fixed width that group was wider than the panel, so the last entry ("Export as JSON") was clipped past its edge and, on a narrower window, off screen. The export entries now take a row of their own at the bottom of the footer, and that row wraps, so every format offered is visible and clickable; Reset and Refresh stay on the row above. Labels, export behaviour and the export permission gating are unchanged, and the popover keeps its width.
- 69dbb3c: feat(app-shell): the publish sheet speaks in the console's language, and a load error the server answered shows its code and sentence
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The Pending changes sheet now names an updated item's changed keys by the label the inspector gives them, in the console's language (a customized dashboard reads 「~ 显示名称」, not "~ Label"). It no longer lists the ADR-0146 override declaration (`overrides`) as a change. A new item is added whole, so it lists no key list and no 平台生成 group: it shows only the fields and flow nodes it brings, or "Publishing adds this item." An `object_extension` group reads as its translated name ("2 object extensions", 「对象扩展 2」). This widens the ten shipped packs by `preview.changes.detailNewItem` and the `preview.changes.typeCount.object_extension` count family.
  
  When a read fails and the server answered, the list page, the record page, the app page and the related list now show the server's sentence and code, for example 404 `OBJECT_NOT_FOUND` with "Object '…' is not registered". "Check your connection and try again" is only shown when no answer came back. All four share one rule, `answeredLoadFailure`, newly exported from `@object-ui/react`.
- 12aad14: fix(plugin-list, app-shell): "Reset to view default" clears the user's stored list setting instead of storing the view's value as their choice
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  In the console, a list's density, hidden fields and sort are the signed-in user's own preference. The Display control's "Reset to view default" and the sort popover's "Reset to view default" used to write the view's values back through the controls, so the console stored them as the user's choice: the user stayed on the old value after the view's author changed it, and the header ⋯ kept offering "Reset view".
  
  - **`ListView` gains `onRestoreViewDefaults(parts)`**, a host prop. When a host wires it, those two resets call it with the parts they returned to the view's own (`'sort'`, `'hiddenFields'`, `'rowHeight'`) and no longer call `onSortChange`, `onHiddenFieldsChange` or `schema.onDensityChange` for them. The list shows the view's sort and hidden fields at once; the density follows `schema.rowHeight` once the host clears it. Without the prop, the resets write through the controls exactly as before.
  - **`viewDefaults` gains `sort`.** A host that lays the user's own sort over the view's in `schema` hands the view's here, and the sort popover's reset compares against it and returns to it. As with the other two members, an absent `sort` in a passed `viewDefaults` means the view declares none.
  - **The console clears the stored parts.** The object page wires both: a reset removes those parts from the user's stored entry for the view (and the sort from the URL), and a view left with nothing is removed, so "Reset view" disappears with it. A deliberate choice is unchanged: removing every sort level (`sort: []`) or showing every column (`hiddenFields: []`) is still stored.
  - **Unchanged:** the other Display settings (layout, grouping, row color, row numbers, inline edit, gallery card size) reset as before.
- 64e5efd: fix(ui): a refused list or related-list read says "no access" and offers no Retry
  
  Clause-②: no
  Metadata-protocol: none
  
  - **List view.** A permission refusal (403) on a list read draws the no-access panel without the Retry button, the same way an object whose API is switched off already did: a retry re-reaches the same refusal. A network failure or a 5xx keeps Retry.
  - **Related list.** A related list the reader may not read draws a quiet, neutral line (`role="status"`, no destructive styling) with the list's no-access sentence, and no Retry. It no longer shows the generic action refusal ("You do not have permission to perform this action.") in red to someone who only opened the record. Other read failures are drawn as before.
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
- Updated dependencies [8c8c5b5]
- Updated dependencies [8a12a17]
- Updated dependencies [8a12a17]
- Updated dependencies [3fb1a24]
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
- Updated dependencies [b53322d]
- Updated dependencies [28804e8]
- Updated dependencies [21a13f1]
- Updated dependencies [c8ed4c9]
- Updated dependencies [c68869c]
- Updated dependencies [9f181af]
- Updated dependencies [2dd332d]
- Updated dependencies [162f668]
- Updated dependencies [43714ca]
- Updated dependencies [63e3873]
- Updated dependencies [9bf6598]
- Updated dependencies [a89074a]
- Updated dependencies [319d6fa]
- Updated dependencies [d9bf777]
- Updated dependencies [bb91ae8]
- Updated dependencies [47b6392]
- Updated dependencies [d31329f]
- Updated dependencies [8222fa8]
- Updated dependencies [785a7c3]
- Updated dependencies [d434481]
- Updated dependencies [f9f27a0]
- Updated dependencies [6866e2e]
- Updated dependencies [6866e2e]
- Updated dependencies [a90163d]
- Updated dependencies [02b1392]
- Updated dependencies [c26d643]
- Updated dependencies [94bab5a]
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
- Updated dependencies [0d07de2]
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
- Updated dependencies [8243694]
- Updated dependencies [2140821]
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
- Updated dependencies [2594f5b]
- Updated dependencies [efdf11a]
- Updated dependencies [2655ebd]
- Updated dependencies [14e9685]
- Updated dependencies [48bffe3]
- Updated dependencies [0cd578f]
- Updated dependencies [a33fce2]
- Updated dependencies [385aa12]
- Updated dependencies [8bb2c31]
- Updated dependencies [8d79bbd]
- Updated dependencies [1e8e529]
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
- Updated dependencies [359e935]
- Updated dependencies [5b17215]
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
- Updated dependencies [69991ff]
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
- Updated dependencies [ea74ebf]
- Updated dependencies [75ecaf4]
- Updated dependencies [f40b777]
- Updated dependencies [d07e8d1]
- Updated dependencies [637cfc6]
- Updated dependencies [72b08ee]
- Updated dependencies [3d2da4f]
- Updated dependencies [ad030d8]
- Updated dependencies [bf74607]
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
- Updated dependencies [c4cb5ec]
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
- Updated dependencies [310cb96]
- Updated dependencies [e7a6cc7]
- Updated dependencies [e7a6cc7]
- Updated dependencies [8c3f9d9]
- Updated dependencies [69dfac0]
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
- Updated dependencies [a364093]
- Updated dependencies [ec0316e]
- Updated dependencies [8bb2417]
- Updated dependencies [946a173]
- Updated dependencies [c88467d]
- Updated dependencies [2ac698b]
- Updated dependencies [462b4f9]
- Updated dependencies [138dacf]
- Updated dependencies [474b40e]
- Updated dependencies [7f4258f]
- Updated dependencies [1ac1c24]
- Updated dependencies [97ca257]
- Updated dependencies [b889c40]
- Updated dependencies [0be247c]
- Updated dependencies [104cd1a]
- Updated dependencies [6ada509]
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
- Updated dependencies [45e9b2f]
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
- Updated dependencies [b772078]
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
- Updated dependencies [9f7e408]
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
- Updated dependencies [2420778]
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
- Updated dependencies [64e5efd]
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
  - @object-ui/plugin-detail@18.3.0
  - @object-ui/i18n@18.3.0
  - @object-ui/react@18.3.0
  - @object-ui/components@18.3.0
  - @object-ui/types@18.3.0
  - @object-ui/core@18.3.0
  - @object-ui/mobile@18.3.0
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

- cc378e9: fix(plugin-list,plugin-grid): an empty list tells "no records you can see" and "nothing of yours yet" apart from "no records"
  
  Clause-②: no
  Metadata-protocol: none
  
  An empty list chose its copy from the user's query and the view's filter alone. A member who may read none of an object's records and may not create one was told "Nothing here yet / Create your first record to get started." beside no Create button, and every "my …" view (`owner` equals the current user) told someone who owns nothing "No records match this view's filter."
  
  - **No filter, no create grant.** When the permission answer has loaded and the caller does not hold the create grant (the `listNew` row of the affordance-to-grant map, the verdict the page's own New reads), the empty state reads "No records you can see" and asks the reader to contact an administrator. The add-record action is not drawn for that caller, even on a view that enables `addRecord`.
  - **A filter naming the signed-in user.** When the view's declared filter compares a field to the caller's own id (or still carries the `{current_user_id}` placeholder), the empty state reads "Nothing of yours yet", with the add-record action only under the create grant.
  - **Unchanged.** The first-run copy and action for a caller who may create, the user-query and view-filter copy, an authored `emptyState`, the 403 error panel, and every surface with no permission provider mounted.
  
  `ListView` (grid and gallery), the standalone `ObjectGallery` and `ObjectGrid`'s default empty state decide the same way. `@object-ui/i18n` gains `list.ownedNoneTitle`, `list.ownedNoneMessage`, `list.noneVisibleTitle` and `list.noneVisibleMessage` in all ten locale packs.
  
  What to do: nothing. A view that authors its own `emptyState` keeps it.
- 57ab06b: fix(components)!: the filter builder's list value holds the spec list's entries, so an `equals true` row switched to In is a rule the spec accepts
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (runtime-interface-only ui/packages/components/src/custom/filter-builder.tsx#FilterBuilderRow) A published runtime TypeScript interface of a React component with no metadata surface: no Zod schema, no spec declaration and no stored representation, so `objectstack migrate meta` has nothing to rewrite; the affected party is a TypeScript consumer, reached by its own compiler. -->
  
  **BREAKING** type-surface change, compile-time only. `FilterBuilderRow` is exported from `@object-ui/components`. Its `value` is now exactly `ViewFilterRule['value']` from `@objectstack/spec/ui`: the builder's own wider list member, which also admitted boolean entries, is gone. A writer that put a boolean into a list value no longer compiles.
  
  The defect it fixes: in the filter builder, a row `equals true` on a select column switched to In emitted `value: [true]`, and `ViewFilterRuleSchema` refuses a boolean list entry, so the builder produced a rule the spec rejects. A boolean carried into a list or a range is now written as its string spelling, so the same switch emits `["true"]`. That is the conversion the builder already made for a boolean that reaches a text column, and every column that offers a list operator is one. The option whose value is `"true"` stays ticked, because the list controls compare entries as strings.
  
  `UserFilters` (`@object-ui/plugin-list`) hands a lookup chip's selection to `LookupValuePicker` the same way. An authored `defaultValues` entry `true` on a lookup filter field used to reach the query beside a picked id as a boolean; it now arrives as `"true"`, still drawn as a chip the user can remove.
  
  **Migration.** Code that writes a list into a `FilterBuilderRow` value writes strings and numbers only. Write a boolean entry as its string spelling, the way the builder does, or keep the boolean as a scalar under `equals`. Code that reads `row.value` needs no change: a list it reads already holds only strings and numbers.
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
- Updated dependencies [411fc00]
- Updated dependencies [9c3097e]
- Updated dependencies [326a559]
- Updated dependencies [4f7e041]
- Updated dependencies [326a559]
- Updated dependencies [7bbc0b9]
- Updated dependencies [775a000]
- Updated dependencies [d98d3e2]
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
- Updated dependencies [f02e644]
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
  - @object-ui/plugin-detail@18.2.0
  - @object-ui/react@18.2.0
  - @object-ui/i18n@18.2.0
  - @object-ui/types@18.2.0
  - @object-ui/core@18.2.0
  - @object-ui/fields@18.2.0
  - @object-ui/mobile@18.2.0
  - @object-ui/permissions@18.2.0

## 18.1.0

### Minor Changes

- ff77cfc: On a cloud-managed environment (`features.cloudManaged: true` from `/auth/config`), the console says what the server already enforces. Setup → Users shows one line saying where people are invited (the organization, in the cloud) and marks a user who holds no permission set beyond the baseline as "Not authorized", read from their `sys_user_permission_set` and `sys_user_position` rows. The identity import entry is not offered, the organization members page shows a note instead of Invite member, and the recovery-password reminder does not show. With the flag absent or `false`, nothing changes.
  
  `AuthPublicConfig['features']` gains `cloudManaged`. `ObjectGrid` gains the `rowAdornment` host prop, a node drawn beside one row's title (the declared name field's cell, else the first shown column, and the card title in the card view), and `ListView` forwards its own `rowAdornment` to the grid.
  
  Clause-②: yes
  Metadata-protocol: none

### Patch Changes

- ad74e98: fix(plugin-list): the synthetic "All records" tab of a tabs-mode user-filter bar (`showAllRecords`) now reads its label from the new `list.userFilters.allRecords` i18n key, filled in every shipped locale (zh: 全部记录), instead of a hard-coded English string (objectui#13405). The tab's `__all__` id and behaviour are unchanged.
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
  - @object-ui/mobile@18.1.0

## 18.0.0

### Major Changes

- 6f3299f: objectui moves to major 18, following `@objectstack/*` from 17 to 18 (objectui#12334). objectui's major is not a count of its own breaking changes: it tracks the major of the `@objectstack/spec` its packages depend on, so that the same major means compatible across the two projects. These packages already declare `@objectstack/*` on the 18 line (objectui#12030), so every package in the fixed release group crosses to 18 together. It is the one `major` that rule admits: objectui's own breaking changes ship as `minor`, described in their entries.
  
  The 18 line is released from Changesets pre mode on the `next` tag (`.changeset/pre.json`), as `@objectstack/*` 18 is: these releases are `18.0.0-next.N` on the npm `next` dist-tag, and they do not move `latest`. The first `18.0.0` on `latest` comes when `@objectstack` 18 is generally available and this repository leaves pre mode.
  
  What a consumer must do to take it is in the `@objectstack/*` 18 entry of this release (objectui#12030): move its own `@objectstack/*` packages to the 18 line at the same time.

### Minor Changes

- fd060f0: The `list-view` and `view:list` registrations no longer declare `objectName`
  required, so the page compile accepts a node whose `dataSource` binding names the
  object, and a list that names its object in neither place shows a hint instead of
  an empty list (objectui#11605).
  
  `list-view` has no spec row. The binding doc says a node bound by
  `dataSource.object` needs no `objectName` of its own, and the schema validator
  counts the binding as a `list-view` record source. The renderer agrees:
  `dataSource.object` lands on `objectName` before the list reads the node. The
  registrations still declared `required: true`, and the page compile reads them,
  so a bound list with no `objectName` of its own was refused with
  `missing-required-prop` and the save failed.
  
  **Clause-②: yes (widening)** — a `list-view` (or `view:list`) node that names its
  object through `dataSource.object` and sets no `objectName` now compiles and
  saves. A node that names its object in neither place also compiles now, and the
  list shows "No object named: set objectName or dataSource.object." where it used
  to draw the "Nothing here yet" empty state. A list with inline `data` shows no
  hint and renders as before. The published `objectName` input now carries a
  description that says the binding can supply it.
- 834c559: An empty list's copy no longer contradicts the page it sits on (objectui#11687).
  
  An identity list (an object managed by the authentication provider) said its records are "not added by hand here", even beside an "Invite User" or "Register OAuth Application" button on the same page. The console now asks whether the page offers a way to add a row: its New button, or a toolbar action the page draws, judged by the same placement, capability and `visible` gates the toolbar applies. When it does, the identity copy is not used and the list shows its own empty state instead. When the toolbar action is hidden (for example a multi-organization-only Invite User in a single-organization deployment), the identity copy stays. The Teams list keeps its own copy, which already names its Create Team button.
  
  A list view emptied by its own declared filter said "No records match your current filters or search." when no filter or search had been applied. That message is now said only when the user applied a filter or a search. A view emptied by its own filter alone keeps the "No matching records" title and reads "No records match this view’s filter.", through a new `list.viewFilterNoMatchesMessage` key in all ten language packs and in `LIST_DEFAULT_TRANSLATIONS`. A list with no filter at all still gets the first-run copy.
- f34e877: Gallery cards and the compact list honour a deadline's `settledWhen` (objectui#11815): a done record's past due date reads neutral, an open one's reads "Overdue Nd" in red. Gallery cards now also read the field's declared `dueLike`, so a declared deadline reads overdue there at all.
- 75bacf9: A console object list's toolbar grouping is now in the URL, beside its Filter panel conditions, search term and sort, so a grouped list can be shared as a link or bookmarked (objectui#11860).
  
  `ListView` (`@object-ui/plugin-list`) has a new optional prop, `onGroupingChange`. It fires when the user changes the grouping in either grouping editor: the toolbar's Group panel (adding, changing or removing a level, or Clear) and the compact toolbar's View settings popover. The value is the `@objectstack/spec` `GroupingConfig` (`{ fields: [{ field, order, collapsed }] }`), the shape `schema.grouping` takes, or `undefined` when the grouping is cleared. It does not fire when the list re-reads a changed `schema.grouping` from its host. A host that does not pass it behaves as before.
  
  The console object page (`@object-ui/app-shell`) writes that value into a fourth `uf_` query parameter, `uf__group`, as JSON, and opens a list grouped by it:
  
  - **A URL that carries a grouping opens the list grouped that way**, over the grouping the view declares. A URL without one opens the view's declared grouping.
  - **Malformed or out-of-date groupings are dropped.** This applies to a value that is not valid JSON, a grouping or level the spec's `GroupingConfigSchema` rejects, and a field the object no longer has or the user may not read. The list still opens, and the dropped entry is removed from the address bar.
  - Each change replaces the current history entry. Clearing the grouping removes the parameter; the spec has no empty grouping, so a link to a view that declares a grouping cannot carry "no grouping". Switching to another view opens it on its own grouping. Opening or closing the Group panel leaves the URL unchanged.
  
  The grouping is written to the URL only: it is not stored on the view or in the per-browser filter memory.
  
  Also fixed on the console object page: a link's `uf__sort` now sorts the list on a view that declares a sort of its own. Before, the view's declared sort overrode it, so the link's sort showed in the address bar while the list stayed in the view's order.
- c5406c2: Depend on the `@objectstack/*` 18 prerelease line (objectui#12030).
  
  Every `@objectstack/*` range these packages declare in `dependencies` or `peerDependencies` moves from `^17.x` to `^18.0.0-next.0`, the `next` prerelease of `@objectstack/*` 18 (raised to `^18.0.0-next.1` by objectui#12370 before release).
  
  **Breaking for consumers:** an install that resolves `@objectstack/spec` (or `@objectstack/client`, `@objectstack/formula`, `@objectstack/lint`) 17.x no longer satisfies these ranges. A consumer must move its own `@objectstack/*` packages to the 18 line, starting with `18.0.0-next.1` (objectui#12370), at the same time as it takes this release.
  
  **objectui's own surface moves with it:**
  
  - `element:record_picker`'s registration stops publishing the `object`, `filter`, `sort` and `limit` inputs, which spec 18 retires; a JSX page that writes one now gets `unknown-prop`.
  - The `CapabilityMultiSelectField` widget's curated capability set (`@object-ui/fields`) follows spec 18: `manage_mailboxes` in, `manage_org_presentation` out.
  - `element:number` and `element:repeater` nodes that bind no object are accepted, as spec 18's row and `PageComponentSchema` accept them; the two `ELEMENT_*_OBJECT_REQUIRED` refusals are gone.
  
  **Retired with the spec:** `@objectstack/spec` 18 tombstones `object-grid`'s `defaultFilters` and refuses it by name, and `ObjectGrid` and `ObjectView` stop reading it (`table.defaultFilters` on an `object-view` included). A view that still carries it renders unfiltered: rename the key to `filter`, whose value is the same rule array.
- 5330afd: List views read an absent `userActions.editInline` as on, the v18 protocol default (objectui#12086, the consumer half of objectstack#22605). A list view is editable in place by default, under the permission gate that already exists, and `userActions: { editInline: false }` makes it read-only in place.
  
  **A list view that declares neither key.** The maintainer's v18 ruling flipped the spec's `ListViewSchema.userActions.editInline` from `.default(false)` to `.default(true)`. `ListView` (`@object-ui/plugin-list`) reads an absent `editInline` as on (`!== false`). A grid view that declares neither `userActions.editInline` nor `inlineEdit` offers the inline-edit toggle, on the wide toolbar and in the compact settings popover, and opens out of edit mode. The previous release offered it there too, reading an absent key as "defer to the host"; objectui#5144 read it off on unreleased `main` only, and its entry in this release states the default as on. The fold objectui#5144 added is unchanged.
  
  **Behaviour change: the ADR-0047 interface page (`@object-ui/app-shell`).** The page reads its config's `userActions.editInline` with the same default and hands it to `ListView` as the grid's edit mode, because the page wires no inline-edit toggle. A page that declares nothing now opens its grid editable in place; `editInline: false` keeps it read-only.
  
  **Unchanged.**
  
  - The permission gate. The toggle, the compact entry and the edit mode are offered only where the object is editable in place and the current principal holds `update` on it. A principal without the grant sees no toggle.
  - The `inlineEdit` fold (objectui#5144): `inlineEdit: true` reads on and opens the grid in edit mode, `inlineEdit: false` reads off, and an explicit `editInline` wins either way.
  - The console toggle stays session-only (objectui#5144, ruling E).
  
  **What to do.** A list whose records are read-only by nature (a log, an audit trail, a history, a roll-up) declares `userActions: { editInline: false }`. A view or overlay where an earlier console stored `inlineEdit: false` still reads off; declaring `userActions.editInline: true` brings the toggle back.
  
  Nothing is added to a package entry: no export, prop, type member or language-pack key. (The bump is `minor` by this repo's release model: objectui's major follows the `@objectstack` family major, and its own behaviour changes ship as `minor` with the semantics stated here.)
- 5c0846e: A page `list-view` node is written in `@objectstack/spec`'s list view spelling, `data` and `type`, and a metadata page reads `properties.type` as the list kind (objectstack-ai/objectstack#22444, ruling C; objectui#12099).
  
  - The `list-view` and `view:list` registrations publish `data` (the spec's `ViewData`, `{ provider: 'object', object }` naming the object) and `type` (the list kind) in place of `objectName` and `viewType`, in their `inputs` and in `list-view`'s `defaultProps`. Neither input is required: a `dataSource` binding can name the object, and an absent kind is a grid unless a bound saved view supplies one.
  - On a metadata page, `{ "type": "list-view", "properties": { "data": { "provider": "object", "object": "deal" }, "type": "kanban", "kanban": { … } } }` now draws a kanban over `deal`. Before, the page renderer never copied `properties.type` onto the node (the node's own `type` is the registry key), so every such list drew a grid. The node's own `type` stays `list-view`. A kind the node states outranks a bound saved view's kind.
  - **Breaking for page nodes in the old spelling:** a page node's own `objectName` and `viewType` are no longer read. Each logs one console warning naming what to write instead, and a node that names its object only as `objectName` draws the "no object named" hint, which now names `data.object`. Converting stored page nodes is the platform's job (an ADR-0087 conversion in `@objectstack/spec`); the renderer does not read them back. `ListView`'s React props (`ListViewSchema`) are unchanged and still spell the two `objectName` and `viewType`.
- b434f5f: An empty list draws its declared link, and a list page's own empty state wins over its source view's (objectui#12270).
  
  `@objectstack/spec` 18 gives the empty state (`EmptyStateSchema`) one optional `link: { label, url }`, and a list page's `interfaceConfig` an `emptyState` of its own with that shape. Both parsed and neither was drawn:
  
  - a list view's empty state (`ListView`, on its `grid` and `gallery` visualizations) and the `object-grid` block's authored empty state now draw the link, beside the add-record action where the view offers one;
  - a list page's own `interfaceConfig.emptyState` now wins, whole, over the one its source view declares, on every visualization; the source view's is the fallback when the page declares none.
  
  The link is followed as a `type: 'url'` action through the action runner, so it opens what such an action opens: an in-app path in place, an `http(s)://` address as the runner opens an external target, and `mailto:` in place. The runner refuses anything else at the click and reports it. The link's `label` takes a string or an inline locale map.
  
  `@object-ui/components` exports `EmptyStateLink`, the one component every empty state draws the link with.
  
  **Clause-②: yes (widening)** — the renderers start honouring two keys the spec declares (`emptyState.link`, `interfaceConfig.emptyState`), so what they draw widens. No existing key changes.
- 524136e: The view-level `provider: 'api'` data source is no longer read anywhere in objectui (objectui#12325). `@objectstack/spec` retires it (objectstack#23082, ADR-0049): a view binds its object (`provider: 'object'`) or static rows (`provider: 'value'`), and a metadata-declared API call is the page element's `dataSource` binding.
  
  Breaking, declared as `minor` per the version-alignment rule:
  
  - **`resolveDataSource`** (`@object-ui/core`) has no `api` arm. A block that still says `provider: 'api'` is an unknown provider and gets an unknown provider's answer (the fallback DataSource, else `null`); no `ApiDataSource` is built from its `read` / `write`. `ResolveDataSourceOptions` loses `fetch` and `defaultHeaders`, which only that arm read.
  - **`ViewDataProvider`** (`@object-ui/core`) has no `api` arm: such a config resolves with `Unknown data provider: api`. `ViewDataConfig` and `ResolvedData.provider` drop `'api'`, and `DataFetcher.fetchUrl`, which only that arm called, is removed.
  - **`useViewData`** (`@object-ui/react`) no longer keys on or threads anything for an `api` block.
  - **`ObjectGantt`** reads no `api` block: its `read` URL is never requested, and the chart answers it like any unknown provider. `ObjectCalendar` and `ObjectMap` drop their `api` branches, which only warned "not yet implemented".
  - **`ListView`** no longer stands down for a gantt view with an `api` block: it fetches the bound object like any other list.
  
  Unchanged: `ApiDataSource` stays a class for code that constructs it from an `ApiDataSourceConfig`, so the console's approvals inbox reads exactly as before.
- ff9df88: Depend on `@objectstack/*` `18.0.0-next.1` (objectui#12370).
  
  Every `@objectstack/*` range these packages declare moves from `^18.0.0-next.0` to `^18.0.0-next.1`; the console and the runner bundle `18.0.0-next.1`. A consumer moves its own `@objectstack/*` packages to `18.0.0-next.1` with this release.
  
  **Accept sets that narrow with it.** `@object-ui/types` validates page action rows and view data bindings through the spec's own rows, so its faces (`safeValidateSchema` and `StrictAnyComponentSchema`) now refuse what `18.0.0-next.1` refuses. Each was accepted on `18.0.0-next.0`:
  
  - `onSuccess` on an `action:button` / `action:icon` row, or an `action:group` / `action:menu` member, whose executor is the `url`, `navigation`, `modal`, `flow` or `form` built-in, or that has no executor at all. Write the hop on an `api` or `script` action (or a host handler name), or drop it.
  - `onSuccess` beside `operation: 'update'`, and an `onSuccess` block carrying a key outside `{ navigate, openIn }`.
  - `actionType: 'navigation'` on a row (and `type: 'navigation'` on a container member): write `'url'`.
  - A `url` executor's `target` that is not openable, judged on the executor the runner runs, including a row whose `name` selects it.
  - A view `data` binding with `provider: 'api'`: bind the object or static rows; an API call is the page element's binding.
- a2225f9: The console list page spends less of the screen on chrome (objectui#12423).
  
  - **Four controls on the list toolbar.** The bar now shows Filter, Sort, Display and Search. Display is the former "View settings" panel, opened by default on every list: a Layout row (the visualization switcher, when the list offers more than one), Group, Row color, Hide fields, Density, a Row numbers switch and an Edit inline switch, with Reset to view default, Refresh and Export in its footer. The Display button shows how many of these differ from the view's own settings, and Reset hands them all back. Each control still saves exactly what it saved before; Row numbers lasts for the session only and starts on. A view that sets `compactToolbar: false` keeps the old toolbar, one button per control.
  - **View tabs fit the width.** The view tab strip shows as many saved views as fit and folds the rest into the "N more" menu; `maxVisibleTabs` is now an optional cap on top of the width. A table view's tab is its name alone, other view types keep their icon, and the small filter, sort and default-view marks on tabs are gone. The current tab's menu still offers every action, and "Set as default" now shows which view is the default.
  - **Grid rows.** With selection on, the first cell of a row shows the row number and swaps to the checkbox on hover, on keyboard focus, on touch screens and on every row while any row is selected; the header keeps its select-all box. With row numbers off the cell is empty until hover. The row actions button appears on hover, on focus and on a selected row, and stays reachable by keyboard.
  - **One-row page header.** On desktop the list page header is a single row: icon, title, then the description, with the actions on the right. The favorite star is no longer in this header. Phones are unchanged.
  
  For integrators: `ObjectGrid` takes a `showRowNumbers` prop (on unless set to `false`); the `ViewTabBar` config's `showIndicators` is deprecated and draws nothing; the language packs gain `list.display`, `list.layout`, `list.rowNumbers` and `list.resetToViewDefault`, and drop `list.viewSettings`, `list.viewSettingsHint` and `list.recordEditingTitle`.
- d4bc81e: The console list page draws its saved-view tabs and the list's Filter, Sort, Display and Search controls on one row (objectui#12440).
  
  - **One row for tabs and tools.** From the `sm` breakpoint up, the view tab strip is no longer a bordered row of its own above the list: it sits at the left of the list toolbar, takes the width the four controls leave, and folds the views that do not fit into its "N more" menu. Its "+" add-view button comes with it. Below `sm` nothing changes: there is no tab strip, and the app bar's view switcher stays the phone's view control. A view the server refuses still shows the tabs on their own row, since no list (and so no toolbar) is drawn for it.
  
  For integrators: `ListView` takes a `toolbarLeading` React prop. A host node passed there renders first in the toolbar row's left group, before the user-filter chips, in a `min-w-0 flex-1` wrapper. It is a host prop, not a schema key. Without it the toolbar row is unchanged.
- c41ce3f: Setup draws one page header on every page: the `sys_*` record lists, the metadata-type pages, the settings pages and the component pages.
  
  - **One header, a Setup posture.** Inside the Setup app the console page header (`ConsolePageHeader`) puts the description on its own line under the title: a 32px icon tile, an 18px title with the page's kind chip after it, a 13px muted description, Refresh as an icon button and the primary action at the right. The title sits at the same place on every Setup page. Outside Setup the header keeps its one row. `ConsolePageHeader` takes three new optional props: `badge` (the kind chip after the title), `breadcrumb` (leading crumbs on the description line) and `refresh` (`{ onRefresh, label, busy? }`, drawn as one icon button before `actions`).
  - **Metadata-type pages under Setup** (Positions, Capabilities, Permission Sets and their siblings) drop the "All Metadata Types" breadcrumb and the Items / Filtered tiles. The count reads "18 items" in the description, the source select is a filter chip, the table takes the record list's row height and sentence-case headers, and the source column shows plain text with its explanation in a tooltip instead of a chip on every row. The same page outside Setup (the metadata directory, Studio's "Open in Setup" target) is unchanged.
  - **Record lists under Setup** open without the `#` row numbers. `ListView` takes a new host prop for this, `defaultRowNumbers` (default `true`); it is not a view key.
  - **Settings pages** keep their form and take the same header. "All settings" is now the first crumb of the header's description line instead of a button at the top of the form.
  - **Component pages** — Packages, Packaged automation, Approvals Inbox, Audit Log Browser and App Marketplace — draw their title row through the same header, with Refresh as its icon button.
- 8614705: A kanban under a list view puts every record of the view in its column, not the list's first page, and its cards carry the view's first columns (objectui#12619).
  
  Measured on HotCRM's 45 opportunities at Display › Layout › Kanban: the board drew 25 cards (the grid's Rows per page), the closed columns read 0, the footer read "Showing first 25 records. More data may be available.", and each card showed only the record's name.
  
  - **Each lane is its own query.** `ListView` no longer hands its board the rows it fetched for the grid. It hands it the view's query, and the board asks each lane for its first 50 records: the view's filter (toolbar filters and chips included) AND the lane value, in the view's sort, with the toolbar search. The lane's count in its header is the server's count from the same answer. A lane holding more shows **Load more** at its foot. One more query finds the records in no lane (a lane value that is none of the lanes, or empty) for the trailing Uncategorized lane. A refresh asks each lane again at the depth it was loaded to. Dragging a card between columns writes the lane value and asks for the required fields as before, and both lane counts follow the card.
  - **The list footer counts the view.** It shows the view's record count from the list's own query, with no "Showing first N records" line and no Rows per page picker on such a board.
  - **Which boards page their lanes.** A board whose lanes are known before the query (the lane field's options) and that draws no swimlanes. Any other board under a list view is handed the list's rows, as before. A standalone `object-kanban` keeps its one query, capped by `limit`.
  - **Cards carry the view's first columns.** With no `kanban.columns` of its own, a list view hands the board the view's next two columns past the card title, the lane field and the owner field, by field name. Before, a card drew no field lines from the view's columns. Below its name it showed at most a subtitle the board derives from the record where the record yields one (an amount and an account, say). On HotCRM's measured board it showed the name alone: that view's columns are `{ field }` entries, handed over whole, which the card read as field names and matched none. The kanban block's `columns` is the author's card list and is used whole.
  - **A card field is a line with its label.** Each card field now shows its label, muted, before its value. The label used to be a tooltip only. The card's reduced padding between its title and its first field line now holds at every breakpoint; from the `sm` breakpoint up it had widened back to the full padding.
  - **The owner's avatar.** When the object gives its records an owner (the spec's `ownership` model and `SystemFieldName.OWNER_ID`, read through `resolveInjectedSystemColumns`), each card shows the owner's avatar from the expanded owner record, as the viewer may read it.
  
  Public surface: `ObjectKanbanComponentProps` gains two optional host props, `lanePaging` (`{ search?, searchFields?, reloadKey? }`) and `ownerField`. Neither is an authoring key on the `object-kanban` node. `@object-ui/i18n` gains `kanban.loadMore` in every language pack.
- a8add5c: A list block in a page region narrower than half the page draws a compact list (objectui#12703).
  
  The page renderer measures each region against the page body and tells the region's blocks their posture: `compact` when the region is narrower than half the page (an `aside` or `sidebar` rail beside `main`), `full` otherwise. The measurement is the region's rendered width relative to the page, never the viewport, so the same `aside` is compact beside `main` and full once a narrow screen stacks it. Nothing is authored: `@objectstack/spec` declares no posture or `compact` key, and none is added.
  
  A `list-view` block in a compact region draws a header with its title and record count over two-line rows: the view's first visible column, with its second muted below. It draws no toolbar, no view tabs, no row-number column, no pager and no record-count bar. A click on a row opens the record the way a grid row does. A region half the page or wider, a region whose width is not known (server render, no `ResizeObserver`), and the object list page keep the full list unchanged. The compact list applies to a paged grid; a board, a calendar or a grouped grid keeps its own rendering.
  
  Published surface:
  
  - `@object-ui/components` exports `usePageRegionPosture()` and the type `PageRegionPosture` (`'compact' | 'full'`). The hook answers `null` outside a page region or before the width is known.
  - `@object-ui/plugin-list`'s `ListViewProps` gains the optional host prop `compact`. It is a React prop, never a schema key; absent, the list renders as before.
- 33ee9de: A `list-view` block drawn as a compact list in a narrow page region now shows a "View all" link under its rows (objectui#12703).
  
  - `@object-ui/react`: `RelatedRecordActionsValue` gains two optional members, `listHref(objectName, viewName?)` and `openList(objectName, viewName?)`. They address an object's list page, or one of its saved views, the way `recordHref` / `openRecord` address a record. A host that omits them is unchanged.
  - `@object-ui/app-shell`: a custom page supplies them. The routes are `/apps/APP/OBJECT/view/VIEW` for a block bound to a saved view (`dataSource.view`) and `/apps/APP/OBJECT` otherwise. The block's inline filter, columns and sort are never put in the URL.
  - `@object-ui/plugin-list`: the compact list draws the link only when the host answers a destination. It is a real anchor with in-app navigation on a plain click.
  - `@object-ui/i18n`: one new key, `list.viewAll`, in all ten packs.
- 1b88645: A list's user-filter chip no longer shows the raw field key while the object definition is loading (objectui#12890).
  
  A chip declared without a label (`userFilters.fields: [{ field: 'category' }]`) takes its name from the object definition. Until that definition arrived, the chip, its text-search placeholder, its person-picker search prompt and the deprecated toggle button all showed the machine key (`category`), which a zh-CN viewer then saw replaced by `分类`. While the definition is loading, these now show a skeleton (or no text) instead. Once it arrives the chip shows the field's translated label, as before. A chip with an authored `label` shows it throughout. If the loaded definition has no such field, the chip still falls back to the key.
  
  `UserFiltersProps` gains an optional `objectDefPending` flag, which `ListView` sets while it fetches the definition. A host that leaves it out gets the previous behaviour.
- b5153f4: The list toolbar's Display control compares hidden fields and density against the view's own value again (objectui#12949). On a console list, after a user hid a column (or changed the density) and reloaded, "Reset to view default" was disabled and the Display trigger counted nothing, although the list differed from the view. The console lays the user's stored choice over the view's value (objectui#12474), so the list compared that choice with itself. Now the reset is enabled whenever the user's hidden fields or density differ from the view's, the trigger count follows the same comparison, and pressing the reset writes the view's value back through the same doors the controls write through, so the user's stored preference follows, as Show all does.
  
  On a saved view that declares no `columns`, the view's own `hiddenFields` is never applied (objectui#12505), so the view hides nothing there: the reset returns to every drawn column.
  
  **Clause-②: yes (widening)**: the exported `ListViewProps` gains one optional member, `viewDefaults?: Pick<ListViewSchema, 'hiddenFields' | 'rowHeight'>`. A host that lays a user preference over those two schema keys passes the view's own values in it. When it is passed, its members are the whole baseline (an absent `hiddenFields` means the view hides nothing, an absent `rowHeight` means the default density). A host that does not pass it behaves exactly as before: `schema` is the view's own. No key is added to `ListViewSchema`, and no existing member changes type. `@object-ui/app-shell`'s object page passes it; its own exports do not change.
- a244a17: `list-view` publishes the keys of its `@objectstack/spec` row that the renderer honours on a page node (objectui#13047).
  
  The spec's `ComponentPropsMap` gained a `list-view` row in 18 (objectstack-ai/objectstack#22444): the list view's own `ListViewSchema`. The registration published six of its keys (`data`, `type`, `columns`, `filter`, `sort`, `options`). Every other key of the row was measured on a page node, authored in the node's `properties` and rendered through `SchemaRenderer` and this registration, and the 33 the renderer honours are now published in `inputs`, with the member shape the spec declares named in each description:
  
  - **The query:** `pagination`, `searchableFields`.
  - **Identity:** `label`, `description` (each a plain string or an inline locale map).
  - **The toolbar:** `userFilters`, `userActions`, `compactToolbar`, `appearance`, `exportOptions`, `allowPrinting`, `showRecordCount`, `emptyState`.
  - **The grid:** `hiddenFields`, `fieldOrder`, `rowHeight`, `resizable`, `selection`, `navigation`, `grouping`, `rowColor`, `conditionalFormatting`, `inlineEdit`, `rowActions`, `bulkActions`, `bulkActionDefs`.
  - **Each kind's own block:** `kanban`, `calendar`, `gantt`, `gallery`, `timeline`, `map`, `tree`, `chart`.
  
  `appearance.allowedVisualizations` narrows the kinds a view switcher offers, and a page node draws no switcher, so on a page it changes nothing; its description says so.
  
  Five keys of the row stay unpublished, because the renderer does not honour them on a page node: `name` and `requiredPermissions` are read by nothing there, `sharing` and `addRecord` each draw a button that does nothing there, and `filterableFields` is read as the Filter panel's field list, not as the quick-filter shorthand the row declares it to be.
  
  The `view:list` alias registers the same renderer and now publishes the same list. The descriptions of the six keys already published are filled in. Nothing changes at render time: no reader, export, prop or type member is added.
- b017621: A page `list-view` node now honours `requiredPermissions`, a key of the spec's list view row, and the registration publishes it (objectui#13074): the capabilities a viewer must all hold. A viewer missing one sees an insufficient-permissions notice in place of the list, the same notice the record blocks draw, and no records are queried. A provider that reports no capabilities still shows the list.
  
  `addRecord` and `sharing` stay unpublished. With `addRecord.enabled`, the Add button calls the `onCreate` a `RelatedRecordActionsContext` provider serves for the listed object, and is withheld, not drawn dead, where no provider serves one. `sharing`'s Share button has no action the spec declares.
- d11174a: A list's `addRecord` Add button opens the create form on a console page and on the console's object list (objectui#13089).
  
  - **Page `list-view` nodes.** The console's page host now serves the record-form create to a list that names no `relationshipField` and has no parent: a page `list-view` node. So `addRecord: { enabled: true }` draws its Add button, and a click opens the create form for the listed object. A related list whose parent did not resolve is still served nothing, so it draws no "+ New" that would open a child form linked to no parent. No Edit, Delete or row click is served to a list without a parent.
  - **`list-view.addRecord` is a published input** of the `list-view` and `list` registrations. `enabled` and `position` are read; `mode` and `formView` are not.
  - **The console's object list.** A saved view that declares `addRecord.enabled` used to draw an Add button whose click did nothing, also for a viewer who may not create. The button now opens the header New's create, and is withheld wherever that New is not offered or is greyed.
  - **`editMode: 'page'`.** A create linked to no parent, from the record-actions bridge, now opens an `editMode: 'page'` object's full-page create route, as the object list does, instead of the overlay.
  - **`ResolveRelatedRecordActionsInput`** (`@object-ui/react`) documents what an input without `relationshipField` asks for: an object-scoped list's handlers. No type or member changes.
- cbac9d7: The list view's Filter panel no longer narrows its field list to a per-view `filterableFields` whitelist (objectui#13118). `@objectstack/spec` 18 retires the list view's `filterableFields` (objectstack#24640, maintainer ruling C), and no per-view Filter-panel whitelist replaces it. The Filter panel offers every field the user may read, minus the fields the object marks `hidden: true`, which is what it already offered a view that declared no whitelist. A hidden field still appears when a condition the panel holds filters on it.
  
  - **`ListView`** (`@object-ui/plugin-list`) reads `filterableFields` nowhere. A stored view that still carries the key gets the same Filter-panel list as a view without it. The spec's conversion drops the key from stored and authored views, so no new source carries it.
  - **The relays** stop forwarding the key: the `object-view` delegation in `@object-ui/plugin-view` (from the named view, the host `views` entry and the node) and the object page in `@object-ui/app-shell` (from the active view). The `object-view` registration no longer publishes `filterableFields` as an input.
  - **`@object-ui/types`** declares `NamedListView.filterableFields` as a `?: never` tombstone, so a TypeScript author who writes the key on a named view is refused by name. `ObjectViewSchema.filterableFields` is deprecated and typed by reference to the list view's spec slot, the same slot its Zod mirror carries, so the `@objectstack/spec` pin bump that takes the retirement refuses it on both faces at once.
  
  BREAKING (`@object-ui/types`, `@object-ui/plugin-view`, `@object-ui/plugin-list`, `@object-ui/app-shell`), for a TypeScript caller or a view that passes `filterableFields`: the key no longer compiles on `NamedListView` (and on `ObjectViewSchema` from that pin bump on), and no renderer narrows the Filter panel to it. Delete the key. For a curated end-user filter bar, author `userFilters` on the list view, for example `userFilters: { element: 'dropdown', fields: [{ field: 'stage' }] }`. There is no replacement for a per-view Filter-panel whitelist: field-level read security decides which fields a user may filter on, and `hidden: true` on the object's field keeps a field out of the panel. (The bump is `minor` by this repo's release model: objectui's major follows the `@objectstack` family major, and its own breaking changes ship as `minor` with the breaking semantics stated here.)
  
  Clause-②: no (narrowing)
- 3c3115e: List views read `userActions.editInline` with the spec's default, on since objectstack-ai/objectstack#22605 (`editInline: z.boolean().default(true)`), and `editInline: false` is the opt-out. A view's `inlineEdit` folds into it, and the console's inline-edit toggle no longer writes to the view (objectui#5144).
  
  **The spec's default, read as declared.** The spec declares `userActions.editInline` with `.default(true)` (objectstack-ai/objectstack#22605): a list view is editable in place by default, under the permission gate, and `editInline: false` is the opt-out. The object-list toolbar used to read an absent `editInline` as "defer to the host", so every console grid offered the inline-edit toggle unless a view said `editInline: false`. The toolbar now reads it as the spec does. A grid view that declares neither `userActions.editInline` nor `inlineEdit` offers the inline-edit toggle, on the wide toolbar and in the compact settings popover, and opens out of edit mode. The flip of the default, and the interface page that reads it, are the objectui#12086 entry of this release.
  
  **The fold.** `normalizeListViewSchema` (`@object-ui/core`) now folds a boolean `inlineEdit` into `userActions.editInline`, the way it already folds the `show*` flags into the other toggles:
  
  - `inlineEdit: true` reads as `editInline: true`: the toggle is offered and the grid opens in edit mode;
  - `inlineEdit: false` reads as `editInline: false`: no toggle;
  - an explicit `userActions.editInline` wins over `inlineEdit`, in both directions;
  - a view with neither key reads on, the spec's default.
  
  `inlineEdit` stays on the folded view, because `ListView` opens the grid in edit mode from it. Nothing migrates stored views.
  
  **The console toggle is session-only (`@object-ui/app-shell`).** Both keys are the author's permission. The console's toolbar toggle used to store a user's edit mode in the view's `inlineEdit`; after the fold, switching it off would have taken the toggle away for good. It now writes nothing. The toggle switches edit mode for the session, and each load starts from the view's own `inlineEdit`. `ListView` still reports the toggle through `onInlineEditChange`.
  
  **A named view's `inlineEdit` keeps its precedence (`@object-ui/plugin-view`).** On a host's `renderListView`, `ObjectView` merges `userActions` from the node, the host's `views` entry and the active named view, the named view last. The named view's `userActions` now go through the same fold as the other two. So a named view's `inlineEdit` decides whether inline editing is offered ahead of a host entry's, as it already decided the edit mode.
  
  **What to do.** A list whose records are read-only by nature declares `userActions.editInline: false`. A view that declares `userActions.editInline: true` keeps the toggle offered whatever the user does with it. Two costs come with the session-only toggle:
  
  - the edit mode is not remembered across loads;
  - a view, or a personalization overlay, where the old toggle stored `inlineEdit: false` still reads off. That is existing data, and it is not migrated. Declaring `userActions.editInline: true` on the view brings the toggle back.
  
  Nothing is added to a package entry: no export, prop, type member or language-pack key.
- 0253416: feat(plugin-list)!: a chart list view binds only an ADR-0021 `dataset`; the legacy inline chart axes and their `name` / `value` floors are retired on every route (objectui#6152, round 15)
  
  Clause-②: no
  
  **Changed (breaking for a stored chart view that names no `dataset`).** Every door refuses the
  pre-ADR-0021 chart axes on a list view: `@objectstack/spec`'s chart block is a strict object of
  `chartType`, `dataset`, `dimensions` and `values`, and `@object-ui/types`, `objectui validate` and the
  platform's view write door judge by it, top-level and in the `options` bag. The renderers kept
  reading the axes, so a chart view stored before the doors closed still drew an inline aggregate, and
  a chart view that declared nothing was drawn from the invented fields `name` and `value`. They no
  longer do, on every route that did: `ListView`'s chart branch and its capability gate, the object
  page's chart view (`@object-ui/app-shell`) and `ObjectView`'s own views (`@object-ui/plugin-view`).
  
  | stored chart block (either nesting) | what renders now | write instead |
  | :--- | :--- | :--- |
  | `xAxisField` / `categoryField`, `yAxisFields` / `valueField`, `aggregation` (and, on the object page, `series` and `filter` on the block) | the chart's refusal: "Chart category axis required", in place of the chart; a view of another type no longer offers Chart in its view switcher | `chart: { dataset, values, dimensions }`, naming an ADR-0021 dataset of the object |
  | no binding at all on a view whose `viewType` is `chart` | the same refusal, where a chart grouped by `name` and counting `value` used to draw | the same dataset block |
  
  A dataset-bound chart renders as before. The refusal is `ObjectChart`'s own screen for an object-bound
  chart that names no category axis (objectui#8168); its remedy names that component's keys, not the
  list view's dataset block.
  
  **Not measured: production.** The census before this change (objectui#6152 round 13) found no writer
  and no stored row carrying these axes in any repository corpus a seat can reach, with positive
  controls; this repository's create-view dialog writes the dataset block. Stored view and page
  metadata in deployments was not measured. A row that carries the axes renders the refusal until it is
  re-saved with a dataset block.
  
  - `@object-ui/plugin-view`: an `ObjectView` kanban view no longer reads `kanban.conditionalFormatting`.
    The list view's kanban block does not declare it, and every door that judges the block refuses it
    by name; the view's own `conditionalFormatting` is the one place it is read. The development-only
    flat-key warning no longer names `dateField`, `groupBy`, `groupField`, `imageField` or
    `subtitleField`, which it told an author to move into a block that refuses them.
  - `@object-ui/app-shell`: the object page's development-only flat-key warning no longer names the
    twelve keys every per-kind block refuses (among them `groupField`, `imageField`, `cardFields`,
    `xAxisField`, `yAxisFields`, `aggregation` and `series`).
  - `@object-ui/plugin-charts`, `@object-ui/types`: comments only, where they said the list-view relays
    still read the legacy axes.
- 3fd8625: feat(plugin-list)!: the renderers stop reading the list-view keys every door refuses: the pre-#2231 aliases, `calendar.defaultView`, and the undeclared keys a per-kind block carries (objectui#6152, round 14)
  
  Clause-②: no
  
  **Changed (breaking for a stored view that carries a refused key).** Rounds 11 and 12 of
  objectui#6152 closed the doors: `@object-ui/types`, `objectui validate` and `@objectstack/spec`'s
  view write door refuse these keys on a list view's per-kind blocks, top-level and under the legacy
  `options` bag. The renderers kept reading them, so a view stored before the doors closed still
  rendered as written. They no longer read them, on every route that did: `normalizeListViewSchema`
  (`@object-ui/core`), which folded the four aliases onto their spec keys before anything else read
  the view, `ListView`, the object page's relay (`@object-ui/app-shell`), `ObjectView`'s own views
  (`@object-ui/plugin-view`) and `ObjectTimeline`. A stored view that carries one of these keys still renders, without what the key
  used to bind. Write the spec's key instead:
  
  | stored key (either nesting) | what renders now | write instead |
  | :--- | :--- | :--- |
  | `kanban.groupField` | lanes as for a view that names none: the object's declared lifecycle field (`status` on an `object-view` element's own views) | `kanban.groupByField` |
  | `kanban.cardFields` | cards show `kanban.columns`, or the view's own fields | `kanban.columns` |
  | `gallery.imageField` | no cover binding: `ObjectGallery` tries `image`, and the Gallery view is not offered | `gallery.coverField` |
  | `timeline.dateField`, and `calendar.dateField` read as a timeline axis | no timeline axis: the timeline's refusal names the keys to write, and the Timeline view is not offered | `timeline.startDateField` (or `calendar.startDateField`) |
  | `calendar.defaultView` | the calendar opens on its own default view | nothing on a list view: the initial mode is the `object-calendar` element's flat `defaultView` |
  | `kanban.swimlaneField` and any other undeclared kanban key | not drawn | nothing: the spec's kanban block has no swimlane |
  | `tree.titleField` | the tree labels by `name` | `tree.labelField` |
  | an undeclared key under `calendar`, `tree` or `gantt`, or anything under `options.grid` | not forwarded to the view | the block's declared key, or a top-level key of the view for a grid |
  
  The declared keys keep their route: `kanban.summarizeField`, `calendar.colorField` and
  `calendar.allDayField` are now read by name where the removed spreads used to carry them, and every
  `gantt` key the spec declares reaches the gantt through a typed table that `tsc` keeps total. A
  block key named like a node key (`objectName`, `filter`) can no longer override the node's own
  value. `ListView`'s projection collectors stop asking the server for the fields these keys named.
  
  **Not measured: production.** The census before this change (objectui#6152 round 13) found no
  writer and no stored row carrying these keys in any repository corpus a seat can reach, with
  positive controls; stored view and page metadata in deployments was not measured. A row that
  carries one of these keys renders as the table says until it is re-saved with the key on the
  right.
  
  Not in this change: the legacy chart axes (`chart.xAxisField`, `yAxisFields`, `categoryField`,
  `valueField`, `aggregation`), which `ListView` still reads until the next round on objectui#6152.
  
  - `@object-ui/core`: `normalizeListViewSchema` returns a view whose only legacy vocabulary is one of
    these nested aliases by reference, with the alias in place; it no longer removes it either.
  - `@object-ui/types`: the refusal messages of these keys no longer say a stored view still renders
    through the alias, and the kanban `groupBy` refusal no longer suggests the refused `groupField`.
  
  **Note added 2026-10-09 (objectui#6152 round 15):** the legacy chart axes are no longer read either.
  `ListView`, the object page and `ObjectView`'s own views read no `xAxisField`, `yAxisFields`,
  `categoryField`, `valueField` or `aggregation` on a chart block, so a chart view that names no
  `dataset` binds nothing and `ObjectChart` refuses it on screen; see
  `.changeset/6152-list-view-legacy-chart-retired.md`.
- c0c0a0d: The view switcher's views are typed as `@object-ui/core`'s `ListViewVisualization`, and this package no longer re-exports that union as `ViewType` (objectui#6349, batch 7). `@object-ui/types` publishes a different `ViewType`: the whole view-type vocabulary, which adds the `list` and `detail` categories to the nine visualizations the switcher draws. One exported name stood for two unions across the two packages.
  
  **Type change, breaking for some consumers.** `ViewType` is no longer exported from `@object-ui/plugin-list` (TS2305 on import). Import `ListViewVisualization` from `@object-ui/core` instead; it is the same nine-member union. The switcher's props keep their members, and `ListViewSwitcherProps['currentView']` names the same union (the props were renamed from `ViewSwitcherProps` in objectui#6349, batch 8).
  
  No runtime behaviour changes.
- d758f2f: The props of this package's view switcher are declared and exported as `ListViewSwitcherProps` instead of `ViewSwitcherProps` (objectui#6349, batch 8). `@object-ui/plugin-view` publishes a different `ViewSwitcherProps`: the props of its `view-switcher` renderer, which takes a `ViewSwitcherSchema` and host callbacks and is keyed on the whole `ViewType`. This package's switcher takes `currentView` and `availableViews`, keyed on `@object-ui/core`'s `ListViewVisualization`. One exported name stood for two props types across the two packages.
  
  **Type change, breaking for some consumers.** `ViewSwitcherProps` is no longer exported from `@object-ui/plugin-list`. Replace `import type { ViewSwitcherProps } from '@object-ui/plugin-list'` with `ListViewSwitcherProps`; the members (`currentView`, `availableViews`, `onViewChange`, `className`, `animated`) are unchanged. The compiler names the replacement (TS2724, "Did you mean 'ListViewSwitcherProps'?"). The `ViewSwitcher` and `ViewSwitcherDropdown` components keep their names.
  
  No runtime behaviour changes.

### Patch Changes

- 1e1f09e: The list filter builder starts on the view's first column, hides hidden fields, and offers one empty check where "empty" and "null" mean the same records (objectui#11810).
  
  - **Field list.** The list view's Filter panel no longer offers a field the object definition marks `hidden: true` (Organization, Owning Business Unit, the search index). Its fields follow the view's columns in the order the grid shows them, then the other business fields, then the system fields (created / modified / owner). A hidden field stays listed only when the view names it in `filterableFields`, or when a condition the panel already holds filters on it, so a restored filter still shows its field.
  - **"Add filter".** A new condition starts on the view's first visible column instead of the hidden Organization field.
  - **Empty checks.** On a column whose type cannot hold an empty value other than null (select, lookup, number, date and the other "null only" types of `@objectstack/spec`'s `expandEmptyOperator`), the operator list offers "Is empty" / "Is not empty" and no longer "Is null" / "Is not null": there they match the same records. Text columns and list-valued columns keep both pairs, and the operator list says how they differ ("Is empty" also matches blank text, or an empty list). A stored "Is null" condition on such a column still loads and shows as "Is null". Every `FilterBuilder` consumer gets this offer; what a row can hold (`operatorsForFieldType`) is unchanged.
  
  `@object-ui/i18n` gains two language-pack keys in all ten packs, `filterBuilder.emptyCheckHint.text` and `filterBuilder.emptyCheckHint.list`, which carry that hint. No export, prop or type member is added.
  
  `@object-ui/components` raises its `@objectstack/spec` floor from `^17.0.0` to `^17.5.0`, because its published entry now imports `expandEmptyOperator`, which the spec first exports in 17.5.0.
- bf376c5: A list view that shows a declared deadline but not the field its `settledWhen` reads now fetches that field, so a done record's past due date reads neutral instead of overdue (objectui#11815). A field the viewer may not read is still never requested; that deadline stays unsettled.
- 9844bbf: Grid inline edit marks a row modified only when a value really changed, draws one "Actions" column, and the "Edit inline" toggle reports its state (objectui#11816).
  
  - **A row is modified only by a real change.** The data table staged every committed cell edit, so clicking into a cell and out again showed "1 row modified · Cancel All · Save All (1)" for a row nobody had changed. An edit is now staged only when the value differs from the one the row loaded with. `null`, `undefined`, `''` and `[]` count as the same empty value, a number equals the decimal string that spells it (`5` and `'5'`), and a multi-value set equals the same set in another order. Staging the loaded value back removes the cell's edit, and the row is no longer counted as modified once none of its cells are.
  - **One "Actions" column.** With inline edit on, the trailing column that only holds a modified row's cancel and save buttons was headed "Actions" too, beside the grid's own row-menu column, and in larger type. When that column can only hold those buttons (the table is editable, has a save handler, and is given no row-menu handler), its header is now a pencil icon with the accessible name "Edit" (the existing `table.edit` key). A column that can hold a row menu keeps the "Actions" header, now in the same small muted type as the other column headers.
  - **The "Edit inline" toolbar toggle sets `aria-pressed`** to whether inline edit is on.
  
  No export, prop, type member or language-pack key is added.
- 2063f7a: Four plugin controls pick with the shared `Select`, the control the rest of the console picks with (objectui#11865, the plugins' single selects): `SharedViewLink`'s "Expires after", `ViewSettingsPopover`'s "Color by field", a `select` field of the kanban `InlineQuickAdd` form, and the grouped grid's "Rows per page".
  
  The four were browser-native selects, so they looked and behaved differently from the console's other dropdowns. They now use the shared Radix `Select`: the same trigger, dropdown and keyboard behaviour. The grouped grid's size picker is now drawn as the flat grid's pager draws its own.
  
  What they write is unchanged. Each option gives the same value as before: "Never" still generates a link with no expiry, "None" still clears the row-colour config, the quick-add placeholder still submits an empty string, and each page size still repaginates from page 1. Re-picking the current option writes nothing. The quick-add picker keeps the accessible name its label gave the native select and still takes the form's first focus. Its keys keep the form's contract: Enter on the closed picker still submits the form and Escape still cancels it; Space and the arrow keys open the list, and Enter or Escape inside the open list selects or closes it without submitting or cancelling the form.
  
  One display change: a value none of a picker's options carries now shows as itself. The native select showed its first option instead ("None" for a row-colour field, the placeholder for a quick-add value), which is not what the view or the form holds.
  
  **Clause-②: no.** No published face moves: the package entries export the same names, the four components take the same props, and no i18n key is added. What moves is the four controls' own markup, described above.
- 8f8f760: Three more controls pick with the shared `Select`, the control the rest of the console picks with (objectui#11865, the list view and the chatbot): `ListView`'s "Color by field" and its "Rows per page" selector (the fallback for views without a grid pager), and `ChatbotEnhanced`'s model picker.
  
  The three were browser-native selects, so they looked and behaved differently from the console's other dropdowns. They now use the shared Radix `Select`: the same trigger, dropdown and keyboard behaviour. "Color by field" now matches its twin in the compact toolbar's View settings popover, which made the same change earlier.
  
  What they write is unchanged. Each option gives the same value as before: "None" still clears the row-colour config, a field keeps the config's colours, each page size still reaches `onPageSizeChange` and refetches at that size, and each model still reaches `onModelChange` as its id. Re-picking the current option writes nothing. The model picker keeps its accessible name, the `model` label. A row-colour rule on a field the caller may not read still shows as "None" and is never offered.
  
  One display change: a value none of a picker's options carries now shows as itself. The native select showed its first option instead: "None" for a row-colour field outside the list's columns, the first size for a page size in force that is not one of the options (an undeclared size, for instance), and the first model for a selected model the environment no longer offers.
  
  **Clause-②: no.** No published face moves: the package entries export the same names, the two components take the same props, and no i18n key is added. What moves is the three controls' own markup, described above.
- 077d198: The list's Filter panel offers only the fields the user may read (objectui#11925). Its field list now asks the same field-level read check the list's columns already use, `checkField(objectName, field, 'read')` from the permission context, so a field the grid does not show to this user can no longer be chosen as a filter condition, and the two field lists cannot drift apart.
  
  - **Both sources pass the check.** The list is built from the object definition and, while that has no field map, from the view's declared columns. A field the user may not read is dropped from either.
  - **Nothing keeps an unreadable field listed.** Not the view's `filterableFields`, and not a condition the panel already holds.
  - **Nothing else changes.** While the permission answer has not loaded, the list is as before, the same way the column check defers. A user who may read every field sees the same list, in the same order. The `filterableFields` whitelist, the hidden-field rule and the ordering are unchanged, and so is the sort picker.
  
  **Clause-②: no** — no export, prop, type member or accepted input changes.
- e44f9bc: The list's Sort picker no longer offers a field the user may not read (objectui#11943). Choosing such a field sent a sort the server refuses, and the list went blank on "no access". The picker now asks the same field-level read check as the list's columns and its Filter panel, `checkField(objectName, field, 'read')` from the permission context. The Filter panel and the Sort picker share one predicate for it.
  
  - **A field the current sort already uses stays listed.** A stored or URL sort on an unreadable field still shows its row by name, so it can be removed. For now that field is also still offered in the picker's other rows. Listing it only as removable is a follow-up.
  - **Nothing else changes.** While the permission answer has not loaded, the list is as before, the same way the column check defers. A user who may read every field sees the same list, in the same order. A link field the user may not read no longer brings up the hint about link fields not being sortable. The Filter panel's list is unchanged.
  
  **Clause-②: no** — no export, prop, type member or accepted input changes.
- 4f4fc03: The list's Sort picker lists a field it keeps only for the current sort as removable, never as a new choice (objectui#11943).
  
  `SortBuilder`'s `fields` entries take an optional `disabled`. A disabled entry is drawn as an unavailable option in every row's dropdown and cannot be chosen by click or keyboard. A row whose field it already is still shows its label, and can be changed to another field or removed. "Add sort" seeds the first entry that is not disabled, and is disabled when every entry is. An entry without the flag behaves as before.
  
  `ListView` sets the flag on each field its Sort picker keeps only because the current sort names it: a field the user may not read, a field the platform refuses to order by, and a relational field listed as ordering by ID. Before this, a stored or URL sort on such a field left it choosable in the picker's other rows, and "Add sort" seeded it when it came first.
- 2312bd9: A page that declares `print` now prints as a document, and a record page bound to such a page offers a Print action (objectui#11958, the objectui half of the print-page ruling on objectstack#8346, M1, zero server).
  
  - **The print stylesheet.** `PageRenderer` mounts a stylesheet built from the page's `print` declaration, only for a page that declares it. Every rule sits inside `@media print`, so the page on screen is drawn as before. `paperSize` and `orientation` set `@page { size }` (A4 and portrait when omitted). `margins` set one `@page` margin per declared side, in millimetres. `pageNumbers` prints "page / pages" in the bottom-right margin. `repeatHeader` and `repeatFooter` repeat the page's own `header` and `footer` regions on every sheet. `repeatTableHeaders` (on when omitted) repeats a table's column headings on every sheet it runs onto. `avoidBreakInside` keeps each block of a region whole on one sheet when it fits. Only the print page reaches paper: the console chrome and the record view's own panels around the page are hidden, and the page runs onto as many sheets as it needs.
  - **The printable blocks print whole.** On a print page, `record:line_items` no longer cuts lines off at its row cap in silence: when the child object has more lines than the cap (500 unless `limit` is set), the panel draws the cap's lines and the shared row-ceiling note under them, naming both numbers when the server reports a total. A collapsible `record:details` section draws open, because a closed section never reaches paper. Off a print page both blocks behave as before.
  - **The record page's Print action.** When the record page bound to a record declares `print`, the record view shows a Print button that opens the browser's print preview of that page.
  - **New exports from `@object-ui/react`:** `PrintPageProvider`, `usePrintPage` and `PrintPageContext`. `usePrintPage()` returns the enclosing page's `print` declaration, or `null` outside a print page.
  - The source comments that described PDF export as declined now say where a printable document lives: a page that declares `print`.
- 164f02c: The list toolbar's hide-fields popover, Group editor and Row color select, and its user-filter chips, no longer offer a field the user may not read (objectui#11984). They now ask the same field-level read check as the list's columns, its Filter panel and its Sort picker. The compact toolbar's View settings popover offers the same three lists and asks it too.
  
  - **User-filter chips.** A chip on a field the user may not read is not shown, whether the author named the field or it was derived from the object definition: a value chosen on it is a filter the server refuses, and the list went blank. A chip whose field a selection already holds (the applied filter, or a selection the host restored) stays, so that filter can be cleared.
  - **Stored settings are kept.** A grouping level on such a field still shows, under the field's name, so it can be removed, and nothing offers that field as a new choice. A hidden-field entry or a row-color rule on such a field is not shown, counted or cleared in the editors, and stays as stored: "Show all" and every other edit keep it.
  - **Nothing else changes.** While the permission answer has not loaded, every list is as before, the same way the column check defers. A user who may read every field sees the same lists, in the same order.
  
  **Clause-②: no**: no export, prop, type member or accepted input changes.
- e616327: A quick-filter selection restored from the URL now applies when the list's dropdown chips come from the object definition (objectui#12001).
  
  `userFilters: { element: 'dropdown' }` with no `fields` fills its chips from the object definition, and that definition loads after the list mounts. The dropdown bar read the restored selection (`initialSelections`, which the console fills from `uf_*` URL params) only once, at mount, when it had no fields yet. So a shared link such as `?uf_status=open` opened the list unfiltered while the address bar still carried the filter.
  
  Now a field that appears after mount gets the same starting selection it would have had at mount: the author's default, then the restored value, converted to the option's value type, with a single-choice field kept to one value. The chip shows it and the query carries it. Each field gets this once, so a value the user picks or clears afterwards is not overwritten when the definition renders again. As with a restore at mount, the bar reports it through `onFilterChange` and does not call `onSelectionsChange`.
  
  A list with declared `fields` behaves as before. The `tabs` mode was measured and is not affected: its presets come from the view, not the definition. The deprecated `toggle` mode takes no restored selection in any list.
  
  No export, prop, type or language-pack key changes.
- 902fbe1: The list toolbar's field-list read check is rolled back to restore the console's first-load budget, and it re-lands with objectui#11984 after objectui#11939's reclaim.
- 16b9d44: A quick-filter value restored from the URL now gets its field's type once the object definition loads, when the field is declared without its type (objectui#12008).
  
  Values restored from the URL arrive as strings. The dropdown bar converts them to the option's value type: `'true'` to `true` for a boolean field, `'2'` to `2` for a numeric option. It did this once, at mount. A field declared without its type, such as `fields: [{ field: 'is_active' }]`, takes its type and options from the object definition, and that definition loads after the list mounts. So the bar converted the value before it knew the type. A shared link such as `?uf_is_active=true` then filtered on the string `"true"`, and the chip counted 1 with no box ticked.
  
  Now, the first time the definition changes a field's type or options, the bar converts that field's starting value once more: the restored value, or the author's default. The box is ticked and the query carries the typed value. A value the user has changed or cleared in the meantime is left as it is. A field declared with its type behaves as before. Nothing is emitted when the conversion changes nothing, so a select field with string options issues no extra query.
  
  The fix also lists every read the bar makes of the object definition and tests each one against a definition that loads late. The label, the i18n scope and the lookup picker already followed a late definition; the starting value's type was the only read that did not. The `tabs` mode and the deprecated `toggle` mode read nothing from the definition.
  
  No export, prop, type or language-pack key changes.
- 16c8810: A calendar view in a list draws every record of the days it shows, not the first 100 records of the object (objectui#12081 item 2).
  
  A list view's calendar used to draw the rows of the list's one unpaged fetch: the first 100 records of the object, with no date condition. A month holding more than 100 matching records was drawn from whichever 100 came first, and the rest never appeared. The only sign was the list's "Showing first 100 records" note. Measured on a contracts calendar with 122 records: up to 22 were never drawn.
  
  - **The list fetches the calendar's visible days.** The query selects the days on the calendar's start field, or, with an end field bound, every span that touches those days. It also selects the records with no start date, which the calendar counts as unscheduled. The view's own filter, the filter panel, the user filters and the search still narrow it.
  - **It walks the window in steps of the fetch batch.** Every request asks for at most 100 records, the same batch as before. The list keeps asking until the window is exhausted, so every record of the month is drawn. It stops at the platform's non-grid ceiling of 2,000 records. It then draws the first 2,000 and shows a note under the calendar naming both numbers, the note the standalone calendar already shows. The "Showing first 100 records" note no longer appears on a calendar.
  - **A declared page size no longer sizes a calendar's fetch.** On a calendar with a start date bound, every step is the fetch batch, whatever `pagination.pageSize` the view declares. A declared size still sizes the window of every other view, and of a calendar with no start date bound.
  - **The rows-per-page picker is no longer offered on such a calendar.** A page size changes nothing it draws. The other views that offer it keep it.
  - **Moving to another month fetches that month.** A move inside the window already fetched, such as switching to a week of the same month, fetches nothing. The calendar keeps drawing while the next window loads, and keeps the month it moved to.
  - **Unchanged:** the grid's paging and its requests, every other view's one fetch batch, and a calendar with no start date bound. A calendar rendered on its own, outside a list, still fetches as before.
  
  **Clause-②: yes (widening)** — `ObjectCalendarComponentProps` gains one optional member, `onVisibleRangeChange?: (range: { start: Date; end: Date }) => void`. `ObjectCalendar` calls it on mount and whenever navigation or a view change moves the days it draws. `start` is local midnight of the first day drawn and `end` local midnight of the day after the last. The `object-calendar` renderer forwards it from a host, like the other callbacks, only when the value is a function. Nothing else on either package entry changes: no export is added or removed, no existing member changes type, and no locale key is added.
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
- e723f58: Screen readers hear the names of more controls in the viewer's language (objectui#12145).
  
  These controls carried an English `aria-label`, so under a non-English locale a screen reader announced their names in English: the docs portal's loading spinner, the record form page's breadcrumb, the `Spinner` status region, a data table's row menu button, the `pagination` renderer's previous and next links, the image crop preview, the percent slider, the record picker's grid, the AI composer's send and stop button and an attachment's remove button, the designer's undo and redo buttons, minimap, version history and back button, a dismissible record alert's close button, the bulk-action bar, and the mobile view switcher. Each name now comes from the language packs. English names are unchanged, with two small exceptions: the spinner now reads "Loading…", and the pagination links read "Previous page" and "Next page", the same words the data table pager uses. Sighted use is unchanged.
  
  Added: eight language-pack keys in all ten packs: `help.loadingDocumentation`, `common.breadcrumb`, `table.rowActions`, `fields.image.cropPreview`, `fields.percent.slider`, `designer.canvasMinimap`, `designer.versionHistory` and `grid.bulkActions`. Every other name reuses a key that already holds the same words. The exported `en` pack, and so `TranslationKeys`, gains these eight members. `PromptInputAttachment` (exported through `AIElements`) takes an optional `removeLabel` prop that names its remove button; without it the button keeps its English name.
- 5dd583f: A gallery card whose title field is a lookup now shows the referenced record's name, not `[object Object]` (objectui#12188).
  
  The card title printed the title field's value as plain text. A lookup value read through `$expand` is the related record, so the title read `[object Object]`. This showed on a record page's related list at phone width, which draws its rows as these cards titled by the first column: the organization page's Members tab showed `[object Object]` where the desktop grid showed the user's name. It also showed on any gallery view whose title field is a lookup. A lookup id that was not expanded printed as the raw id.
  
  - A title field of type `lookup`, `master_detail`, `tree` or `user` now renders through the same cell renderer the grid and the card's own detail rows use. An expanded record shows its name. A bare lookup id is looked up and shows the record's name, as it does in the grid.
  - The card's tooltip and its letter tile read an expanded record's display name instead of `[object Object]`.
  - A plain text title is unchanged. The title text is now read the way the record's display name is read everywhere else: surrounding spaces are trimmed, and a value that is blank after trimming or is a list of values is not used as the title. Those cards fall back to the record's display name, as a card with an empty title field already did.
  
  Nothing is added to the package entry: no export, prop or type member.
- f5b66bf: An empty gallery draws the same empty state as an empty grid, translated, instead of "No items to display" in English (objectui#12217).
  
  `ObjectGallery` used to draw one hard-coded English line, "No items to display", whenever it had no records, in every locale. It also ignored the view's authored `emptyState`, because `ListView` drew its empty state only for the `grid` visualization and handed an empty gallery the empty list.
  
  - **Under `ListView`** (an object list or an interface list page shown as a gallery), the gallery now draws the grid's empty state. That is the view's authored `emptyState` (`title` and `message` resolved against the display locale, its `icon`) when there is one, and otherwise the localized default copy: the first-run message, or the no-matches message when the user's search or filters or the view's own filter emptied the list. The add-record action appears as it does on the grid.
  - **Standalone** (an `object-gallery` node, or `ObjectView`'s own gallery path), the gallery draws the same component with what it knows. That is the localized first-run copy, or the view-filter message when its own `filter` emptied its own query. The `object-gallery` node declares no `emptyState`, and the standalone gallery has no add-record control.
  
  The copy uses the `list.*` keys the grid already used, so every language pack already carries it. Nothing is added to the package entry: no export, prop, type member or language-pack key.
- 3092aca: A grid's inline-edit save no longer overwrites a concurrent write without a word (objectui#12292). The grid's default row save and "Save All" now send each row's `updated_at` as `If-Match`, the way the record forms and the record page's inline edit already do. A stale grid edit is refused with `409` instead of landing with a `200`. The refusal opens the same conflict dialog the record page opens (`ConcurrentUpdateDialog`, offering Reload latest, Overwrite anyway or Cancel). After a save, the row's next save sends the token of the record the server answered with, so saving the same row twice does not conflict with your own first save.
  
  The rows now carry that token. An inline-editable grid, and a list view in inline-edit mode, add `updated_at` to the query's `$select` even when no column shows it. Before, the token was missing from every row unless a column displayed it, so there was nothing to send.
  
  "Save All" reports each row on its own. A row that is refused (a conflict you cancel, a validation error) stays pending and flagged, and the rows that saved are cleared, not reported as failed and not sent again. Nothing the server accepted is rolled back.
  
  **Type change, additive.** `DataTableSchema.onBatchSave` may now resolve with `{ failed: Array<{ rowIndex, error }> }`, naming the rows that did not persist by the `rowIndex` they were handed. The table keeps and flags exactly those rows. A handler that resolves with nothing or rejects is read exactly as before, so existing handlers need no change.
- a311b6a: A list view tinted by a field that is not one of its columns now colours its rows (objectui#12376).
  
  `ListView` builds each request's `$select` from its columns plus the fields its view bindings, grouping and row predicates read. It did not add the row colour's field (`rowColor.field`), so a list whose `rowColor` named a field that was not a column fetched rows without it, and no row was tinted, with no error. The field is now requested, through the same gate as the other added fields: a field the viewer may not read, or one the object does not declare, is not requested.
  
  Nothing is added to the package entry: no export, prop or type member.
- 7a5f4c1: Studio Data pillar layout (objectui#12450, epic objectui#12446).
  
  - **Seven flat tabs.** Records, Form, Validations, Hooks, Actions, API and Settings sit in one underline tab row when the content column is 1000px or wider. Below that, the last five fold back into "Advanced ▾", whose trigger keeps its own name whichever panel is open. A container query on the content column decides the fold, so it also responds when the field inspector opens beside the column.
  - **Object header buttons.** The object header gains an Object settings button, which opens the Settings panel, and a More button. Add field moves from the header row into the More menu. It is also still in the grid's "+" column header and in the form designer.
  - **Records toolbar and grid.** The Records tab drops the framed card and the body padding around the list, so the toolbar, grid and footer run flush with the column. Its toolbar is the list's wide form: Hide fields, Filter, Group and Sort as labelled buttons, then Refresh, Search and Add record. There is no density control.
  - **List search button name.** The list toolbar's icon-only Search button now has an `aria-label`, like Refresh. When a keyword is active, its accessible name is "Search: KEYWORD" instead of the bare keyword.
- 3821a3a: List toolbar: the Filter, Export and Add record buttons keep an accessible name when they render icon-only below the `sm` breakpoint (objectui#12500). Each carries an `aria-label` from the same i18n key as its visible label. With filters active, the Filter button's name carries the count through the new `list.filterActive` key ("Filter, {{count}} active"), added to all ten locale packs.
- 3eb3ec1: The console's list toolbar no longer has a write into the shared view, and the data-source method that write used is retired (objectui#12504).
  
  **BREAKING:** `DataSource.updateViewConfig` is removed from `@object-ui/types`, and `ObjectStackAdapter.updateViewConfig` is removed from `@object-ui/data-objectstack`. The capability gate that only that method read goes with it: `ObjectStackAdapter.setSystemCapabilities`, the `systemCapabilities` option of the adapter constructor and of `createObjectStackAdapter`, `VIEW_CONFIG_CAPABILITY`, `ViewConfigPermissionDeniedError` and `isViewConfigPermissionDeniedError`. A class that implements `DataSource` and keeps an `updateViewConfig` method still compiles, but nothing calls the method any more; an object literal annotated as `DataSource` that carries it is refused as an unknown property. Code that calls `updateViewConfig` through a `DataSource` or an `ObjectStackAdapter`, or imports one of the gate names, no longer compiles. To change a view for everyone, save the view: `createView` / `updateView` on the data source, or the console's view editor, which writes through the runtime metadata seam.
  
  Since objectui#12418 and objectui#12474, the toolbar's sort, column layout, density and Hide Fields are each user's own list state, so the toolbar write had no caller. The view editor's explicit save is now the one write path to the shared view, and it is unchanged.
  
  Personalization rows that earlier consoles wrote into `/meta/view` stay readable: the overlay marker, `narrowPersonalizationOverlay` and `listViews()` exclusion still apply to them. Nothing new writes such a row.
  
  `@object-ui/i18n` drops `console.objectView.viewConfigPermissionDenied` from all ten packs. It was the toast the retired write raised when the gate refused it. The other packages change only in comments and tests that named the retired path.
- 646caea: The object list's chrome sits on fewer rows (objectui#12528).
  
  - **The view description no longer takes a row above the toolbar**, so the toolbar sits at one height with or without one. The console's view tab strip draws it on the active tab: as the tab's tooltip and as the header of its ▾ menu. `ViewTabItem` gains an optional `description` (already resolved, already gated on `appearance.showDescription`; `false` still shows it nowhere). A `ListView` with no host tab strip (the console below `sm`, any other host) draws it as an info control at the start of its toolbar row.
  - **The sort popover's standing note about linked columns is an info control** beside the popover's title, the note as its tooltip, instead of a paragraph that took about half the popover on every open. One line (`list.sortRelationalPicked`, in every locale pack) says that a linked column sorts by the stored ID, only while the current sort names one.
  - **One footer row on an aggregated list.** `ObjectGrid` gains an `onColumnSummaryChange` host prop: when it is passed the grid draws no summary row of its own and reports, in column order, what that row would draw. `ListView` passes it and draws the summaries at the right of its record-count row, truncated with the full text as their tooltip.
  
  **Clause-②: yes (widening).** Two optional members widen published types: `ViewTabItem.description` in `@object-ui/plugin-view` and `ObjectGridComponentProps.onColumnSummaryChange` in `@object-ui/plugin-grid`. Both are host props on React components, never authored metadata.
- 79c1996: The list toolbar's Display menu now closes once a layout is chosen (segmented or dropdown switcher), returning focus to the Display button, as Escape already does; the panel's toggles (row numbers, inline edit, density, hidden fields) keep it open (objectui#12621).
- 0171c24: The list toolbar draws Filter, Sort and Display as 28 px icon buttons at every width, on every list that mounts it: app object lists, Setup lists and related lists (objectui#12695). Filter shows a funnel, Sort the up-and-down arrows, and Display the sliders, which Filter used to draw. None of the three shows a text label any more; each count badge stays beside its icon and is the only text in the tool cluster, so the cluster takes less room beside the view tabs.
  
  Each button keeps its accessible name and now carries a tooltip with it: "Filter" (or "Filter, N active" with filters applied), "Sort" and "Display". Sort gets a name of its own, since the label it was named by is gone. The popovers, the search button and the add button are unchanged, and Sort still hides below the `sm` breakpoint as before.
- 99a0d3b: A list view's `date-range` user-filter chip draws the platform date picker on both bounds, and names them in the console's language (objectui#12784). It used to draw two native date inputs, which take their placeholder and digit order from the machine's locale, labelled with the English literals "From" and "To".
  
  - **How it gets there, with no new dependency.** Each bound resolves the `field:date` widget from `ComponentRegistry` at render time, the seam the list Filter panel and `filter-ui` use since objectui#12743. `@object-ui/fields` registers the picker there behind its lazy loader. With no `field:date` widget registered, a bound keeps the native input.
  - **The labels.** The bounds reuse the language packs' existing `filterBuilder.rangeStart` / `filterBuilder.rangeEnd` keys, which all ten packs already carry.
  - **The value written is unchanged.** Each bound writes `YYYY-MM-DD`, and the chip writes `[]` when both bounds are empty, so the list query gets the same `>=` / `<=` conditions as before.
  - **A typed day is applied.** The picker reads its text on blur and on Enter. A pointer press outside the bound while it holds focus blurs it first, so the text is read before the chip's popover closes on that press. Escape discards.
  
  Clause-②: no — no prop, export, dependency or language-pack key is added or removed.
- 1e6d83b: Data-bound blocks title their "data source could not be resolved" panel in the page's language (objectui#12920, the family of objectui#12910). The panel shows when a block's `dataSource.view` names a view its object does not have. Each block's title now reads `@object-ui/i18n` through `useObjectTranslation`, with the `en` pack's value as the inline default, so a page with no `I18nProvider` draws the same English it drew before.
  
  - **Plugin blocks.** `object-calendar`, `object-chart`, `object-metric`, `object-pivot`, `detail-view`, `record:related_list`, `object-form`, `embeddable-form`, `object-master-detail-form`, `record:line_items`, `object-gantt`, `object-grid`, `object-kanban`, `list-view`, `object-map` and `object-timeline` read one `element.KIND.sourceUnresolved` key per block kind. `object-metric` reads `element.number.sourceUnresolved`, the key `element:number` already reads for the same sentence. The three forms share `element.form.sourceUnresolved`. `record:related_list`'s panel for a failed `parentDataSource` read reads `element.relatedList.parentUnreadable` ("This related list’s parent record could not be read").
  - **`@object-ui/react` panel defaults.** `ElementDataSourceErrorPanel` with no `title` reads `element.component.sourceUnresolved`, and `NoDataSourcePanel` with no `title` reads `element.component.noDataSource`. A passed `title` still wins, an empty string included. Props and markup do not change.
  
  Clause-②: yes
  
  The new keys in `@object-ui/i18n` widen its exported `TranslationKeys`. No prop, input or export of these packages changes.
- b7fe09e: The list's quick-search box and the record pickers' type-ahead are no longer offered on an object whose search resolves to no field, and a refused search shows the server's message (objectui#12966, the console half of objectstack#24284).
  
  objectstack now answers a non-blank `search` over such an object with `400 INVALID_FIELD` (`param: 'search'`) instead of every row. The common shape is a junction object: two lookups and a composed formula title, with no `searchableFields` declared.
  
  - **The list toolbar** decides with the spec's `resolveSearchFieldResolution`, over the object definition with `internal: true` fields left out and the object's own `searchableFields`, the inputs the engine uses. When the set is empty the search box is not drawn, and a term restored at mount is not applied. Until the definition is read the box is drawn, as before; the list is loading for that read anyway, since its data fetch waits on it. A list whose data source serves no definition keeps the box. A view's `searchableFields` does not make such an object searchable: the server refuses that override outside the object's set.
  - **`RecordPickerDialog` and `LookupField`'s inline dropdown** draw no search box on a target whose set is empty. They still list the records, and the dialog still pages them. An unknown target schema keeps the box.
  - **A refused search** on a list now shows the server's sentence, which names the object and the two remedies, in place of the generic "query was rejected" copy. The record pickers already showed the server's message.
  
  Nothing is added to either package entry: no export, prop or type member.
- fe11eb1: A list view draws a `referenceVia` pointer column's record when its columns do not show the type half (objectui#13036).
  
  A pointer column (objectui#12608) resolves its record from the row: it reads the sibling field the column's `referenceVia` names. A list's `$select` asked for the shown columns and its other harvested fields, but never for that sibling, so a list showing `record_id` without `object_name` drew the raw record id. Both projection builders now ask for the sibling of every shown pointer column: `ListView`'s own fetch and the fetch a grid makes for itself, grouped or not. A sibling the viewer may not read, or one the object does not declare, is not asked for; such a row keeps the stored text, as a row whose sibling is blank does.
  
  Nothing is added to the package entry: no export, prop or type member.
- a57d80a: An ungrouped list view now asks for the object's declared `nameField` in its `$select`, so the bulk confirm step lists each record's name rather than `Record #ID` when no column shows that field. The field is fetched, not drawn, and goes through the same known-field and field-permission gates as the list's other harvested fields.
- f22b980: A list view fetches a shown column's declared `dependsOn` siblings, so a faced column can read them off the row (objectui#13214).
  
  A faced column reads its siblings from the row it draws: the `recipient-picker` face names a stored id by the row's `recipient_type`. A list's `$select` asked for the shown columns and its other harvested fields, but never for those siblings, so a list showing `recipient_id` without `recipient_type` drew the raw user id. Both projection builders now ask for every sibling a shown column's field names in `dependsOn`: `ListView`'s own fetch and the fetch a grid makes for itself, grouped or not. A column authored `hidden: true` pulls nothing; a sibling the viewer may not read, or one the object does not declare, is not asked for. Nothing is added to the view's columns.
  
  Nothing is added to the package entry: no export, prop or type member.
- 5d77c09: feat(types)!: a list view's legacy `options` bag is the `@objectstack/spec` list overlay's bag by reference, `ListViewTimelineConfig` is the list view's own `timeline` block, and `ListViewGalleryConfig` is retired (objectui#6152, round 12)
  
  Clause-②: no
  
  **Narrowed (breaking), `@object-ui/types`.** `@objectstack/spec`'s authoring list view declares no
  `options` bag. Its one home is the flattened list overlay on the view write door
  (`VIEW_METADATA_MEMBERS.listOverlay`), where it is a strict object of the eight kinds that name a
  block, each judged by its own list-view block with every key optional. `ListViewSchema.options` was
  a record of `any` with three named refusals, so `ListViewSchema`, `AnyComponentSchema`,
  `safeValidateSchema` (`objectui validate`), `StrictAnyComponentSchema` and the TypeScript
  `ListViewSchema['options']` accepted what that door refuses. It is now that member's own bag, taken
  by reference, with this package's `kanban`, `calendar`, `gallery` and `timeline` blocks in it, so
  each named refusal gives the same message under `options.KIND` as under the top-level `KIND`. What is
  refused now, and what to write instead:
  
  - A key that is not one of the eight kinds is refused with the spec's own `unrecognized_keys` at
    `options`. `options.grid` gets the spec's guidance: a grid has no per-kind block, so its settings
    (`columns`, `sort`, `filter`, …) are top-level keys of the view. Remove it.
  - An undeclared key in any kind (for example `options.kanban.swimlaneField`,
    `options.timeline.descriptionField`, `options.tree.titleField`, `options.chart.xAxisField`) is
    refused with the spec's own `unrecognized_keys` at that kind. Before this change it was kept and
    never examined.
  - `options.kanban.groupField` is refused by name: write `groupByField`.
  - `options.kanban.cardFields` is refused by name: write `columns`.
  - `options.gallery.imageField` is refused by name: write `coverField`.
  - `options.timeline.dateField` is refused by name: write `startDateField`.
  - `options.calendar.defaultView` is refused by name: the initial view mode is a member of the
    `object-calendar` element (its flat `defaultView`), not of a list view's calendar block.
  - `options.chart`'s legacy axes (`xAxisField`, `yAxisFields`, `categoryField`, `valueField`,
    `aggregation`) are refused: write the dataset-bound block, `chart: { dataset, dimensions, values }`.
  - A value of the wrong type (for example `options.kanban: 42`, or a number where a field name
    belongs) is refused at its path.
  
  The three refusals already in place (`options.kanban.groupBy`, objectui#8365;
  `options.calendar.dateField` / `endField`, objectui#8355) keep their messages, and now report
  `invalid_type` at the key, as the top-level blocks do, where they reported `custom`. Each kind is
  `.partial()`, as the spec's bag is: the renderer reads the bag as a per-key underlay of the top-level
  block, so a required member is not asked of it.
  
  **Changed, `@object-ui/types`.** `ListViewTimelineConfig` is `NonNullable<ListViewSchema['timeline']>`:
  the spec's list-view slot, strict and `.partial()`, with the legacy `dateField` refused by name
  (write `startDateField`). It was the spec's `TimelineConfig` plus `dateField?: string` and a string
  index signature of `any`, so a block with any key compiled.
  
  **Retired, `@object-ui/types`.** The `ListViewGalleryConfig` type export is gone. Nothing in this
  repository used it, and the spec has no element of that shape. Write the spec's `GalleryConfig`,
  which this package re-exports.
  
  **`@object-ui/app-shell`.** The object page's relay writes the spec's spellings into the bag it hands
  `ListView`: `options.kanban.columns` where it wrote `cardFields`, no `options.gallery.imageField`
  beside `coverField`, and no `options.timeline.descriptionField`. What renders does not change: the
  board reads `columns` for its cards, the gallery reads `coverField` first, and nothing drew the
  timeline's nested `descriptionField`.
  
  **`@object-ui/plugin-list`.** `ListView`'s capability gate also reads `options.gallery.coverField`, so
  a bag binding its cover under the spec's key offers the Gallery view; it read only the legacy
  `imageField` there. The README's examples author the top-level per-kind blocks and a dataset-bound
  chart, and no longer show the bag.
  
  **`@object-ui/plugin-timeline`.** `ObjectTimeline`'s nested `schema.timeline` prop takes the new
  `ListViewTimelineConfig`.
  
  What did not move: the renderers' reads. `ListView` still merges each `options.KIND` under the
  top-level block and still reads the legacy spellings, so a view stored before these doors closed
  renders as before; only authored metadata meets the refusal.
  
  **Note added 2026-10-09 (objectui#6152 round 14):** the renderers' reads have moved. `ListView`
  still merges each `options.KIND` under the top-level block, but it reads each kind's declared keys
  only: the legacy spellings, `options.grid` and the undeclared keys a bag carries are no longer read,
  so a view stored with one of them renders without what that key used to bind; see
  `.changeset/6152-list-view-readers-retired.md`. The legacy chart axes (`options.chart.xAxisField`
  and the rest) are still read until the next round on objectui#6152.
  
  **Note added 2026-10-09 (objectui#6152 round 15):** the legacy chart axes are no longer read, in the
  bag or at the top level: a chart block that names no `dataset` binds nothing, and `ObjectChart`
  refuses it on screen; see `.changeset/6152-list-view-legacy-chart-retired.md`.
- 26b0bd2: `ListViewProps.onFilterChange` and `ListViewProps.initialFilters` now name the advanced-filter group by `@object-ui/components`' new name for it, `FilterBuilderRowGroup` (it was exported as `FilterGroup`; objectui#6349, batch 12). The type is the same. Nothing you pass or receive changes shape, and the package entry's exported names are unchanged.
  
  No runtime behaviour changes.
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
  - @object-ui/mobile@18.0.0

## 17.7.0

### Minor Changes

- 57a2bc2: Retire the undeclared timeline `metaFields` reads in both packages (objectui#10222).
  
  The spec's `TimelineConfigSchema` is a strict object that declares no `metaFields` member and
  refuses one, yet `ObjectTimeline` read it (through an `as any` cast) to pick the chip fields
  beside each title, and `ListView` read it three times: two field collectors put the listed
  fields into `$expand` / `$select`, and the status / priority auto-projection was skipped when
  the list was present. All four reads are deleted.
  
  **Behaviour change:** a stored interface-page view carrying `options.timeline.metaFields` falls
  back to the default card labels (the built-in `status` / `priority` chips, limited to the fields
  the object declares), and the fields that list named are no longer fetched for it. No such view
  has been found; the stored rows are not censused. A timeline without the key renders and fetches
  exactly what it did before, because `ListView` now projects `status` / `priority` for every
  timeline view.
  
  `cardFields` stays the reserved spelling if authored timeline chip fields are ever asked for;
  nothing is declared.
- ae98f1d: A `chart` list view bound to a semantic `dataset` takes its scope from the dataset:
  a view filter on it is now refused at authoring, and its toolbar no longer offers
  filter controls (objectui#10327).
  
  The dataset shape of the list view's chart builds a node with no filter: the chart
  queries the dataset through `queryDataset` with its dimensions and measures, and a
  dataset's fields need not be the list object's. So a view filter written on such a
  view was accepted and silently dropped, and the chart drew unfiltered totals that
  read as filtered ones. The toolbar Filter builder and the filter chips reached only
  the list's own fetch of the object's rows, never the chart.
  
  **New refusal (`@object-ui/types`).** `ListViewSchema` refuses `filter` — and the
  legacy `filters` alias — on a view with `viewType: 'chart'` whose chart block (`chart`,
  or the legacy `options.chart` bag when no `chart` is declared) names a `dataset`. The
  issue is a `custom` one at the written key, and its message ends with the remedy: a
  dataset chart's scope is written in the dataset. An empty filter array, a chart bound
  to the list object, and a view of another kind that only offers a switch to a dataset
  chart are all still accepted.
  
  **Toolbar (`@object-ui/plugin-list`).** While a dataset-bound chart is on screen, the
  Filter builder and the `userFilters` chips are not rendered. A chart bound to the list
  object keeps both, because its node carries the effective filter.
  
  What an author sees change: a dataset chart view that declared a `filter` now fails
  validation with the remedy above instead of drawing unfiltered numbers. Put the scope
  in the dataset. No example, app or doc in this repository declared such a view; the
  search is on the pull request.
- 974760a: fix(plugin-list): a map list view requests the fields its markers are drawn from
  
  `ListView` builds its `$select` projection from the authored columns plus each
  view kind's per-row bindings. Kanban, calendar, gallery, timeline and gantt each
  had an arm there; the map had none, and the candidate keys named none of its
  bindings. A map view whose columns omit the location field therefore asked for
  `id` plus those columns, and on a backend that honours `$select` every row
  arrived without coordinates: a map with no markers, and no error.
  
  The request shape changes: a map view now also requests the fields `ObjectMap`
  reads off each row — `locationField`, or the `latitudeField` + `longitudeField`
  pair, plus `titleField` and `descriptionField`. They are read through the same
  resolver the map render branch and the view switcher already use (the spec's
  view-level `map` block merged per key over the `options.map` bag), so a bag value
  the view-level block shadows is not requested. A coordinate or title binding that
  names a lookup is also expanded, as the map's own fetch already does; the
  description binding is requested but not expanded, because the marker popup
  renders it as text and cannot draw an expanded record there.
  
  Every one of these fields passes the same checks as the other view bindings: a
  field the current user may not read is never requested, and a name the object
  does not declare is never sent.
- d0c0c7f: The list view's live query sends "Is empty" / "Is not empty" as the spec's `isempty` / `isnotempty` instead of an equality to `null` (objectui#10813). `@objectstack/spec` 17.6.0 and later lower that pair to `$empty`; an earlier reader lowers it to `$null`, as it does the saved view's `is_empty`.
  
  `convertFilterGroupToAST` resolved the pair to `[FIELD, '=', null]` / `[FIELD, '!=', null]`, a null-only test, before `mapOperator` was consulted. The same rule saved into the view is persisted as `is_empty`, which `@objectstack/spec` 17.6.0 lowers to `$empty` (objectstack#20446): so one filter panel answered two record sets, depending on whether the view had been saved. The pair now takes the value-less path like `is_null`, and `mapOperator` gains `isempty` / `isnotempty` arms. The node is `[FIELD, 'isempty', null]`; the spec discards the third slot.
  
  **What moves.** Nothing is stored by this path. Against a 17.6.0 or later server, on a text-like column a row holding `''` is now "empty", and on a multi-value column a row holding `[]` is, matching the server's per-type answer for the saved view. On a `provider: 'value'` list a row with no key at all is now "empty" too: the equality to `null` did not select it there.
- 244d516: A grouped grid over a data source that declares no `queryGroupHeaders` now
  **refuses grouping** instead of grouping a page of rows (objectui#10881,
  maintainer ruling F). Grouping is a property of the query (ruling A on
  objectui#7189): a data source that cannot answer the group header query cannot
  group, so the grid names the member it is missing rather than drawing counts it
  cannot know.
  
  - **`@object-ui/plugin-grid`** — a grouped `object-grid` that fetches its own
    rows over such a source renders an error panel naming `queryGroupHeaders`
    and issues no row query. It used to fetch one window and group it in the
    browser, so every group count was a page slice and a group whose rows all
    fell past the window was missing. Rows handed in WHOLE — a
    `data: { provider: 'value', items }` block, or a `data` prop from a parent
    view that declares no larger `rowCount` — are still grouped in the browser,
    exactly. A host that hands rows in while declaring them one page of more
    (the external-pagination props: `manualPagination`, `onPageChange` and a
    `rowCount` above the rows it handed) is now refused as well, with a sentence
    of its own: grouping needs every record. It used to have that page grouped as
    if it were whole.
  - **`@object-ui/plugin-list`** — `ListView` makes the same refusal, with the
    same sentence, in place of a grouped grid over such a source, and fetches no
    window for it. It used to fetch one window and hand it to the grid as
    `data`, which the grid grouped as if the rows were whole. Rows handed to
    `ListView` in whole are still handed to the grid.
  - **`@object-ui/i18n`** — two new keys, `grid.grouping.needsHeaderQuery` and
    `grid.grouping.needsWholeRows`, in all ten locale packs.
  
  The `Partial` marker described by the pending
  `7189-grouped-grid-partial-disclosure` entry is retired everywhere before any
  release carried it: its three `grid.grouping.partial*` strings, `GroupRow`'s
  `partialLabel` / `partialTitle` props and the notice above the group list are
  gone.
  
  **Breaking semantics (declared `minor` per this repo's version policy):** a
  grouped grid that fetches its own rows over a data source without
  `queryGroupHeaders` — `ApiDataSource`, `ValueDataSource`, or a host adapter —
  grouped the page it fetched in the last release, and now renders an error panel
  instead. So does a grouped grid view in `ListView` over such a source. So does
  a grouped grid handed rows by a host that declares them one page of more
  (`manualPagination`, `onPageChange` and a `rowCount` above the rows handed),
  whatever its data source. To keep grouping, either:
  
  - implement `queryGroupHeaders` on the data source (the ObjectStack adapter
    does), and let the grid fetch its own rows, or
  - hand the rows in whole (`data: { provider: 'value', items }`, or a `data`
    prop with no `rowCount` above it).
  
  Not changed here: while a toolbar search is active, `ListView` over a data
  source that answers the header query still hands a grouped grid its window,
  whose group counts are the window's, because the header query carries no
  search (objectstack#20358).
- e176053: Consolidate the seven lucide icon-name resolvers into one seam (objectui#5935).
  
  Seven modules resolved authored icon names into lucide's runtime `icons` record, each
  with its own copy of the logic: **three different tokenisers** (`split('-')` on five of
  them, `split(/[-_\s]/)` on one, `split(/[-_\s]+/)` on one) and the `Home` -> `House`
  rename on only **four** of the seven. The same authored name therefore rendered on one
  surface and not another — the sidebar-vs-action-bar disagreement objectui#5633 opened
  with. There is now one resolver, `resolveIcon`, exported from `@object-ui/components`,
  and the other six call it.
  
  **The tokeniser is `split(/[-_\s]+/)` with `Home` -> `House` applied universally, and it
  was measured rather than chosen.** Its regression set is empty three independent ways:
  against the authored population, against a maximally-pessimistic every-authored-name x
  every-surface cross-product, and against a bound-free differential over 8,298 spellings
  derived from all 1,767 live record keys — each with a discrimination control that fired
  in the same run. `split('-')` was **not** adoptable: it regresses 4,748 name-surface
  pairs in that last reading, stripping two surfaces of every snake_case and
  space-separated spelling they resolve today.
  
  **What changes for you — all of it widening, none of it removal.** No name that resolved
  before stops resolving: no key of lucide's record contains `_`, whitespace or `-`
  (measured: 0 of 1,767), so whenever the old narrow tokeniser produced a live key the
  wider one produces the same key. Sixteen name-surface pairs start resolving where they
  rendered a fallback or nothing before:
  
  - `layout_dashboard` and `building_2` (and every other snake_case or space-separated
    spelling) now resolve on the shared resolver, `ui:icon`, `ListView`'s empty state,
    `TabBar` and `ViewSwitcher` — they previously resolved only on the action preview and
    the related list.
  - `home` / `Home` now resolves on `RelatedList`, `ListView` and `TabBar`, which carried
    no rename map. `Home` is not a live record key, so this could only ever be a widening.
  
  **What does NOT change: what each surface draws when a name does not resolve.** The seam
  answers `name -> component`, returning `null`, and decides nothing else (maintainer
  ruling 2026-09-03 on objectui#5935). Every call site keeps its own fallback, visibly, at
  the call site: `ui:icon` keeps its `SquareDashed` placeholder and its warning
  (objectui#5631, untouched), `RelatedList` and `ListView` keep their `Inbox` glyph,
  `ActionPreview` keeps its three-character name chip, and the shared resolver, `TabBar`
  and `ViewSwitcher` keep `null`. A two-valued `onUnresolvable` parameter was ruled on and
  then dropped once the tree was measured to have four such behaviours rather than two: a
  lookup function is the wrong place to publish a presentation decision.
  
  `resolveIcon` is newly exported from `@object-ui/components`, which is the only surface
  this adds. `scripts/check-lucide-icon-record-names.mjs` is simplified in the same change:
  its census goes from seven sites to one, and its normalisation stops being a
  widest-common approximation of three disagreeing resolvers — so the under-reporting that
  gate disclosed at objectui#5932 is closed rather than merely bounded.
- 4ca30d0: Two widget prop types anchor their `schema` to exported schema types that extend
  `BaseSchema`, instead of hand-rolled inline literals with no `BaseSchema` in
  their ancestry (objectui#6576, maintainer ruling 2026-08-31 option A; folds
  objectui#6914).
  
  - `@object-ui/types` exports `ObjectGallerySchema` (`type: 'object-gallery'`)
    and `ObjectDataTableSchema` (`type: 'object-data-table'`), each `extends
    BaseSchema`, beside the other `Object*Schema` declarations, with zod mirrors
    of the same names under `@object-ui/types/zod`. `ObjectDataTableSchema`
    declares the two keys the widget was reading behind casts — `drillDown`
    (`DrillDownConfig`, at this change) and `onRowClick` — which no declaration
    carried before.
  
    ⚠️ **Dated note, 2026-09-25 — `drillDown` now takes the table's own shape —
    objectui#10685.** `ObjectDataTableSchema.drillDown` is
    `ObjectDataTableDrillDownConfig`, on both faces: `filter`, `maxRows` and
    `report` are refused by name, and `target` is `'drawer'` or `'dialog'`. None of
    the four was ever read by this block. The rest of this entry is kept as the
    reading of this change.
  - `@object-ui/plugin-list`: the published `ObjectGalleryProps.schema` is
    `ObjectGallerySchema`. Its accept set WIDENS — every `BaseSchema` member is
    writable (`visibleWhen`, a real base member, was a compile error on the
    literal) — and NARROWS in one place: `type` is now required and pinned to
    `'object-gallery'`. `data` stays `Record<string, unknown>[]`.
  - `@object-ui/plugin-dashboard`: `ObjectDataTableProps.schema` (not exported
    from the plugin index) is `ObjectDataTableSchema`. The literal's own
    `[key: string]: any` is gone, so a wrong-typed base member (`visible: 42`) and
    a wrong-shaped `drillDown` are refused, and `type` is pinned to
    `'object-data-table'` instead of bare `string`.
  
  Unchanged on both, stated plainly: an UNKNOWN key still compiles, because
  `BaseSchema`'s index signature is inherited (objectui#5155, open). No runtime
  behaviour changes; the widgets render exactly as before.
- 045d20b: Relationship-target readers resolve a lookup's target from `reference` alone,
  dropping the `reference_to` fallback arm (objectui#6837, half 2).
  
  Maintainer ruling, 2026-08-31, 原文照录: 「objectui不是前端的项目吗?后端的元数据只要
  对,前端按协议执行就行了呀」. Protocol normalization belongs on the SERVER; the front
  end just executes the protocol. objectstack#13847 landed the server half — a
  `field-reference-to-alias` conversion rewrites stored `reference_to` to
  `reference` on the serve path and in `os migrate meta`.
  
  `reference` is the only target spelling `@objectstack/spec`'s `FieldSchema`
  declares. Measured on the installed 17.2.0: it refuses `reference_to`,
  `referenceTo` and `target` with `unrecognized_keys`, each carrying its own
  "Did you mean -> `reference`?" rename, while a nonsense key gets the same
  refusal with NO rename hint and `reference` parses clean.
  
  ## ⚠️ BREAKING for a hand-written schema that spells `reference_to` — read this
  
  **This is a behaviour change for BYO consumers, and it is being stated rather
  than shipped silently.** ObjectUI is usable without an ObjectStack backend
  (`examples/byo-backend-console`), and a hand-written TypeScript schema passes
  through no zod door, so nothing rejects the legacy spelling at authoring time.
  
  **The break surface is narrower than "all BYO consumers", and this is the
  measurement rather than a blanket claim.** Two ingestion choke points stamp both
  snake_case keys from whichever spelling arrived — `MetadataProvider`'s type
  cache for metadata type `object`, and `ObjectStackAdapter.getObjectSchema`. Any
  def that passed either one already carries `reference` and is **completely
  unaffected**. What is affected is exactly:
  
  - **A `DataSource` implementation other than `ObjectStackAdapter`.**
    `getObjectSchema` is a required member of the published `DataSource`
    interface, and the readers call it on the generic `dataSource` (through
    `useSettledSchema` and directly), so a host adapter's object schema reaches
    them raw. Every in-repo example of one is on this path:
    `ApiDataSource`, `ValueDataSource`, `packages/types/examples/rest-data-source.ts`,
    `examples/byo-backend-console/src/mockDataSource.ts`,
    `packages/runner/src/lib/mockDataSource.ts`,
    `apps/site/app/components/galleryDataSource.ts`,
    `apps/console/src/sdui-workbench-preview.tsx`,
    `packages/plugin-grid/demo/bulk-actions.tsx`.
  
  **Measured on this tree, none of those eight emits a relationship target at all** —
  `reference_to` and `reference` are both zero in each, and
  `examples/byo-backend-console` carries no lookup or master_detail field
  anywhere (its only `reference` hits are a vite triple-slash directive and a
  tsconfig `references` array). The single in-repo producer that WAS on this
  surface, `packages/plugin-gantt/demo/main.tsx`, is fixed here at the producer.
  
  ⇒ **If you author object metadata by hand and spell a lookup's target
  `reference_to`, rename that key to `reference`.** Symptom if you do not: the
  target silently fails to resolve, and the affected surface degrades rather than
  erroring — a related list is not derived, a gantt quick filter falls back to the
  distinct values in the loaded rows instead of the referenced object's full
  domain, a tree stops auto-detecting its parent pointer, a lookup cell shows a
  raw id, a chart's group-by labels stay unresolved.
  
  The ingestion choke point now emits a **dev-mode warning** when a def arrives
  carrying only `reference_to` or `referenceTo` and no `reference`. It names the
  object, the field and the offending key, and points at this ruling. Stamping is
  deliberately unchanged, so nothing that worked stops working. It is memoised
  once per **(object name, field name, spelling, target value)** — every segment
  of that key is pinned, in both directions, in
  `reference-keys.legacyWarning-6837.test.ts`.
  
  ⛔ **This warning does NOT cover the break described above, and it is worth being
  exact about that rather than letting it read as mitigation.** It lives in
  `normalizeFieldReferenceKeys`, reachable only through
  `normalizeSchemaReferenceKeys`, which has exactly two production call sites —
  `MetadataProvider` (metadata type `object`) and
  `ObjectStackAdapter.getObjectSchema`. Both of those also STAMP the def, so the
  warning fires precisely where the def still resolves and nothing is broken. A
  hand-written schema served through any OTHER `DataSource` — the break surface —
  reaches a reader raw: it never passes through this code and produces **no
  warning at all**. On that path the failure is exactly as silent as before.
  A reader-side or shared-resolver diagnostic, which would cover it, remains open
  on objectui#6837.
  
  ⚠️ **Dated note, 2026-09-29 — the call-site count above has since moved —
  objectui#7650.** "exactly two production call sites" above held when this change landed
  (`045d20ba8`). Later in this same release objectui#7650 (PR objectui#8868) added a call
  on `MetadataProvider`'s by-name object-schema serve path. Re-measured for objectui#10979
  on `main` at `2eaf5be27`, `normalizeSchemaReferenceKeys` had three production call sites:
  two in `MetadataProvider`, on its list path and on its by-name path, and one in
  `ObjectStackAdapter.getObjectSchema`.
  `.changeset/7650-metadata-item-reference-canonicalisation.md` (PR objectui#8868) states
  what ships; the text above is kept as the reading of this change.
  
  ## What did NOT change
  
  **Every key these readers EMIT is byte-identical**, and that was verified
  mechanically over the whole diff rather than asserted. Eleven of the sixteen
  sites write a target onto a bag whose own contract spells it `reference_to` (or
  camelCase `referenceTo`): the six whose read and write share a line —
  `RecordDetailDrawer`, `RelatedList`, `buildDefaultPageSchema`, `ListView`,
  `FilterConditionField`, `resolveActionParams` — plus five more that read on one
  line and emit on another, and so are just as much emitters: `RecordDetailView`,
  `RecordMetaFooter`, `ObjectGallery`, `fieldEnrichment` (all `reference_to`) and
  `UserFilters` (`referenceTo`). Only the right-hand read narrowed anywhere; the
  emitted key is what its target contract declares, and renaming it would be a
  separate change.
  
  **Three readers were deliberately left alone.** `LookupCellRenderer`
  (`fields/src/index.tsx`), `LookupField` and `UserField` read `FieldMetadata` —
  ObjectUI's OWN contract, whose `LookupFieldMetadata` declares `reference_to` and
  never declares `reference`. They are fed by the emitters above and by published
  example schemas (`examples/schema-catalog/src/schemas/fields-lookup/*.json`), so
  narrowing them would break in-repo producers, and `plugin-grid`'s
  `relationalMetaCopySet.derivation.test.ts` re-derives its read set from exactly
  those three sources — where `reference_to` is recorded with verdict
  `adapter-stamped`. `DetailViewFieldSchema` is likewise untouched.
  
  ⚠️ **Dated note, 2026-09-30 — the stamp, the three readers and the emitted key have since moved — objectui#11070.** Later in this same release objectui#11070 (round 4) retired `reference_to` inside ObjectUI as well. `normalizeFieldReferenceKeys` now FOLDS a legacy `reference_to` / `referenceTo` onto `reference` and no longer stamps `reference_to`, so "Stamping is deliberately unchanged" and "stamp both snake_case keys" above no longer describe what ships. `LookupCellRenderer`, `LookupField` and `UserField` read `reference` only; `LookupFieldMetadata`, `MasterDetailFieldMetadata` and `DetailViewField` (with `DetailViewFieldSchema`) declare `reference`; and the emitters listed under "What did NOT change" write `reference`. A hand-written schema served through a `DataSource` other than `ObjectStackAdapter` that spells only `reference_to` therefore also loses the lookup picker's target and the read cell's name. `.changeset/11070-reference-to-round4.md` states what ships; the text above is kept as the reading of this change.
- bd0376d: Read `count` / `value` answers as the contract declares them at six more seams
  (objectui#6917, following objectui#5945 / #6726 / #6840 / #6839).
  
  **One precedence inversion, repaired without deleting the arm.**
  `@object-ui/fields`' lookup chip resolved fetch-on-demand rows with
  `result?.value || result?.data || []` — `value` AHEAD of `data`, the one rows
  member `QueryResult` (`@object-ui/types`) declares. A producer emitting both was
  resolved to the undeclared key. It now reads through `@object-ui/core`'s
  `extractRecords`, whose accepted set is identical (bare array, `data`, `value`)
  and whose order is the contract's. The `value` arm is **kept**: its own producer
  census measured eight live `find()` doubles emitting `{ value: [...] }` at this
  seam (3 plugin-kanban, 3 plugin-calendar, 2 plugin-grid), so deleting it would
  break them. Only the RANK was wrong.
  
  **Five dead arms deleted, each on its own measured zero.** Every module got its
  own census with the control sitting on the producer→consumer join, because
  objectui#6840's zero is seam-local and is not transferable — the same sweep read
  0 producers for `value` at one seam and 5 at another in a single pass.
  
  - `count` at the `DataSource.find()` seam — `plugin-detail`'s reference rail and
    `plugin-list`'s ListView. 0 of 592 `find()` producers emit `count`; controls
    `data` (312) and `total` (150) lit on the same pass. Both adapters'
    `normalizeQueryResult` already fold `count` into `total` below every consumer.
  - `value` at the `client.meta.getItems()` seam — `app-shell`'s help menu and the
    console's Public Forms and Flow Runs pages. **These three do not sit on the
    `DataSource.find()` seam at all**, so they were measured on their own join: 0
    of 28 `meta.getItems` producers emit `value`; control `items` (18) lit. The
    canonical readers of that envelope (`MetadataProvider.extractItems`,
    `MetadataService.getItems`) have never had a `value` arm either.
  
  No producer changes behaviour, because at these five sites there is no producer;
  what changes is that a non-conforming one is refused rather than silently
  absorbed (AGENTS.md #0.1).
  
  `QueryResult` is **not** widened to bless `count` or `value` — a published-type
  change and the maintainer's call, the floor objectui#6726, #6840 and #6839 all
  held. A producer that really speaks either belongs behind an adapter that folds
  it, which is what both adapters already do.
  
  One refusal pin per module, each keeping the live arms green beside the deleted
  one, and — where an inversion actually existed — a case feeding both members with
  different contents, the only input that can tell the two orders apart.
  
  Also repaired: two `plugin-grid` test doubles answered `{ value: [],
  '@odata.count': 0 }` while `ObjectGrid` reads `result.data` / `result.total`.
  Inert only while the arrays were empty; the first row put in one would have been
  silently dropped. Test-only.
- 2a7ac32: Calendar views no longer render on invented field names (objectui#7029; ruled on
  objectstack#13748, director batch #19, option A).
  
  A view that carried no `calendar:` block used to have a complete-looking calendar
  configuration synthesized for it. `ObjectCalendar` has always decided whether it
  has a usable configuration by asking whether a start-date binding is PRESENT, so
  the fabrication short-circuited its own refusal screen — "Calendar configuration
  required" — which existed all
  along and was simply unreachable. Measured on a leave-request object whose real
  fields are `start_date` / `end_date`: every record piled onto today's cell under
  titles resolved through the display-name chain. A plausible, fully wrong screen,
  with zero signal to the author.
  
  Three faces were fabricating, on two independent routes to the same renderer:
  
  - `app-shell/ObjectView` emitted `startDateField: 'due_date'` and
    `titleField: 'name'` into `options.calendar` for every object view;
  - `plugin-list/ListView`'s calendar branch floored the same two bindings at
    `'start_date'` / `'end_date'` one layer down;
  - `plugin-view/ObjectView.generateViewSchema` — the authored `object-view`
    element route, which bypasses `ListView` entirely — carried its own copy.
  
  All three now forward only what the author declared. This converges the calendar
  on the shape its siblings already had: `timelineViewOptions` (objectui#3129
  retired this very literal from the timeline axis), the kanban lane detector
  (ADR-0085, "never invents a field the object doesn't have"), and
  `defaultCalendarFromObject` (a binding, or nothing).
  
  **Behaviour change, loud over silent.** With no binding to forward, ADR-0047's
  capability gate stops offering the Calendar toggle to views that configured
  none, and a view forced onto the calendar renderer reaches the refusal screen
  instead of a wrong one. A view that happened to sit on an object carrying a real
  `due_date` field was rendering by luck; it now refuses until its `calendar:`
  block is written. Correctly configured calendars are unaffected — same fields,
  same render. The same deletion also stops the fabricated name from answering for
  the Timeline switcher, which accepts a calendar binding as a legitimate axis.
  
  The spec half — cross-field validation rejecting a half-written declaration at
  authoring time — is objectstack#13817. This half makes the runtime honest
  independent of which spec version the host pins.
- 5f4514f: Gantt views no longer render on invented date field names.
  
  The half PR #7062 fenced out and reported separately. A view that carried no
  `gantt:` block used to have a complete-looking date axis synthesized for it:
  all three faces floored `startDateField` at `'start_date'` and `endDateField`
  at `'end_date'` — field names no view had written and most objects do not
  carry.
  
  `ObjectGantt.getGanttConfig` takes its flat branch as soon as BOTH date props
  are present, so the fabricated pair short-circuited the renderer's own refusal
  screen — "Gantt configuration required. Please specify startDateField,
  endDateField, and titleField." — which existed all along and was simply
  unreachable from every route. The same fabrication answered ADR-0047's
  capability gate in `ListView.availableViews`, so the Gantt toggle was live on
  every object view in the product.
  
  ⚠️ The premise was MEASURED before anything was deleted, because #7029's
  mechanic is only correct where a refusal path exists and that had never been
  established for this renderer: on the unmodified tree, `ObjectGantt` REFUSES an
  absent binding — it does not render empty, and it does not throw.
  
  Three faces were fabricating, on two independent routes to the same renderer:
  
  - `app-shell/src/views/ObjectView.tsx` — the console object page. The inline
    branch becomes `ganttViewOptions`, the sibling of `calendarViewOptions` and
    `timelineViewOptions`: the declared block spread whole, title floored at
    `'name'`, no date field invented.
  - `plugin-list/src/ListView.tsx` — the render branch AND the capability gate.
  - `plugin-view/src/ObjectView.tsx` — `generateViewSchema`, the authored
    `object-view` element route, which bypasses `ListView` entirely.
  
  **What changes for an author.** A view that declared no gantt configuration is
  no longer offered the Gantt toggle, and one forced onto the renderer reaches
  the refusal screen instead of a plausible, fully wrong chart. A view that
  declared a binding is unaffected — the declared block is forwarded exactly as
  before, every spec key included.
  
  Also corrected: the objectui#3129 note at the top of `app-shell/ObjectView.tsx`
  certified the gantt branch below it as already using the safe two-rung shape.
  It did not. The note now states each sibling branch as measured, and says
  explicitly which fabrication REMAINS — the timeline `'created_at'` floor at the
  two plugin faces, which is routed to a ruling rather than settled
  per-face.
  
  Deliberately out of scope, and left in place: `progressField` / `dependenciesField`
  (not date axes, different absent-value semantics) and the timeline `'created_at'`
  posture conflict.
- 04a67b9: Retire the `'created_at'` timeline date-axis floors at both plugin faces
  (step ③ of the maintainer ruling 2026-09-01, 总监批 #28).
  
  **Breaking, deliberately.** A timeline view that declares **no** date axis anywhere no
  longer renders. `ListView`'s and `ObjectView`'s timeline branches used to hand
  `ObjectTimeline` a `startDateField` of `'created_at'` for such a view; both now forward
  a declared axis or no key at all, and the renderer shows its "declare a date axis"
  refusal instead.
  
  House posture, entered with the ruling: **日期轴永不虚构** — a date axis is never
  fabricated. This is the third and last step of a sequence the ruling ordered and forbade
  reordering: `ObjectTimeline` gained the refusal screen and lost its own internal
  `|| 'date'` floor first (objectui#7459), which by its own measurement changed nothing a
  user could see — precisely because these two faces still supplied a name. They are the
  supply.
  
  The floor was not a harmless default. `'created_at'` is a column nearly every object
  carries, so downstream it was indistinguishable from a real binding and could never
  resolve to nothing — while the `$select` projection is collected from the **declared**
  `timeline` / `options.timeline` blocks and never from this prop. An undeclared view was
  therefore given a timeline bound to a column the query had not requested, and every
  record bucketed into "No date": a screen that looks built, is wrong, and gives the
  author no signal. The ruling also explicitly replaced the written decision that stood on
  the deleted `ListView` line ("`created_at` stays the last resort for a view that
  declares no date axis anywhere") — it was a second, de-facto contract held at one face,
  on the very literal objectui#3129 had retired at the app-shell face.
  
  **Migration.** Declare the axis on the view: `timeline.startDateField` (spec-canonical),
  `timeline.dateField` (legacy alias), or a `calendar.startDateField` — objectui#3129
  established that a calendar binding is a legitimate timeline axis, and it still is. All
  three keep rendering exactly as before; only the *undeclared* case changes. A view that
  really did want records laid out by creation time says so in one key:
  `timeline: { startDateField: 'created_at' }`. The refusal names the accepted keys on
  screen, so an affected view reports its own fix.
  
  `titleField` is unaffected and keeps its `'name'` floor at both faces — it is not a date
  axis. So do gantt's `progressField` / `dependenciesField`, which the ruling scoped out
  for separate evaluation.
- 78ca238: `DataErrorState` accepts the icon props `DataEmptyState` already had, and `ListView`'s
  load-failure panel is now rendered by the error state instead of the empty state
  (objectui#7143; maintainer ruling 2026-09-01, director decision batch #27).
  
  `ListView` rendered its load FAILURE through `DataEmptyState` — the component named for
  the *empty* case — passing it a destructive icon, error copy and a retry action, while
  `DataErrorState`, in the same file and with the same layout, had no consumer anywhere in
  the repo. objectui#7132 closed the accessibility half of that collision (the panel now
  declares `role="alert"` over the empty state's `role="status"` default) and deliberately
  left the structural half alone: `DataErrorState` hardcoded its icon, so the swap was a
  props-surface question plus a visual change rather than a rename.
  
  **`@object-ui/components` — three additive optional props on `DataErrorState`**, mirrored
  from `DataEmptyState` in the same file rather than spelled a second way:
  
  - `icon?: React.ReactNode` — rendered above the title; falls back to the `AlertCircle`
    glyph the component has always drawn.
  - `showIcon?: boolean` (default `true`) — `false` omits the icon container entirely.
  - `iconWrapperClassName?: string` — REPLACES the wrapper's default class rather than
    merging with it, so `""` renders the icon raw. `DataEmptyState` resolves it with `??`
    against its own default and this does the same, against
    `flex size-10 items-center justify-center rounded-lg bg-destructive/10` — the destructive
    square `DataErrorState` already drew.
  
  Same names, same types, same default semantics as the empty state's; nothing existing on
  `DataErrorState` changed, and a call site that passes none of the three renders exactly
  what it rendered before. `illustration` and `action` were deliberately NOT mirrored — the
  ruling pins three props, and this component's retry affordance is already spelled
  `onRetry` / `retryLabel` (plus `children` for a call site that needs its own control).
  
  One non-prop addition rides along, called out rather than folded in: the icon wrapper now
  carries `data-slot="data-error-state-icon"`, mirroring the empty state's
  `data-empty-state-icon`. Without it the wrapper `iconWrapperClassName` governs has no
  name — untestable and unstylable — and migrating a call site off `DataEmptyState` would
  DROP that identifier rather than rename it.
  
  **`@object-ui/plugin-list` — the panel changes component identity, not pixels.** The call
  site passes the same custom icon through the new `icon` prop, the same
  `iconWrapperClassName="mb-3"`, the same title, and the same copy through `message` (the
  error state's spelling of `description`); its retry `<Button>` moves from `action` to
  `children`, which renders at the identical position. `role="alert"`, the
  `data-testid="list-error-state"` hook and `data-error-kind` are untouched. The whole
  rendered delta is two attributes:
  
  - the panel root's `data-slot` becomes `data-error-state` (was `data-empty-state`);
  - the icon wrapper's becomes `data-error-state-icon` (was `data-empty-state-icon`).
  
  Both are renames, not removals. Nothing in this repo styles or selects on either — no CSS
  rule and no test read them — so a stylesheet in a host app targeting
  `[data-slot="data-empty-state"]` to reach *this* panel is the only way to notice, and it
  should be reading `data-error-state` now. Every class on every node, and the glyphs
  themselves, are byte-identical: this is a visual no-op, deliberately, so the review the
  ruling asks for has a small thing to look at rather than a redesign.
- e2b3826: Grid grouping is now **server-side** (objectui#7189, maintainer ruling A): the
  set of groups and every number in a group header — the count and any per-group
  aggregation — come from the query, and the rows inside a group are paged by the
  server.
  
  Before, a grouped grid fetched one window and bucketed it in the browser, so
  both the group set and every header number were properties of the page. On a
  store of 186 records over five business units sized 86 / 61 / 31 / 7 / 1 with a
  100-row page it rendered **two** headers (86, 14) when the rows were stored
  contiguously and five page slices (31 / 31 / 30 / 7 / 1) when interleaved — and
  the records past the window were not on a second page, they were unreachable.
  The same store now renders five headers reading 86 / 61 / 31 / 7 / 1 in either
  order, and every record is reachable through its group's own pager.
  
  - **`@object-ui/types`** — `DataSource` gains an optional
    `queryGroupHeaders(resource, query)`: it answers the group header query
    `@objectstack/spec/ui`'s `compileListViewGroupQuery` compiles (an
    `EngineAggregateOptions`) with one header row per group. Presence is the
    capability; a source that cannot answer it leaves it undeclared.
  - **`@object-ui/data-objectstack`** — `ObjectStackAdapter.queryGroupHeaders`
    posts the compiled query verbatim to the existing `POST /data/:object/query`
    door and answers its `records`. It never degrades: a refusal throws, and a
    body without `records` is refused rather than read as "no groups".
  - **`@object-ui/plugin-grid`** — a grouped grid that fetches its own rows from a
    source declaring `queryGroupHeaders` asks for its headers (one compiled query
    per grouping level) and pages each **open** group's rows with the group's
    own compiled row query (`compileListViewGroupRowsQuery`: the view's filter AND
    the group key, `limit` / `offset` per group); a collapsed group costs no row
    query, `aggregations` are the header query's numbers, and a reference-typed
    grouping key is labelled from the referenced record. Such a grid's column
    sort is the server's, and it no longer shows the `Partial` marker: its counts
    are the query's own. Rows handed in whole are still grouped in the browser
    (exact), and a source with no header query still groups the page it fetched
    and still marks it partial.
  - **`@object-ui/plugin-list`** — `ListView` hands a grouped grid its own fetch,
    with the view's effective filter, when the data source can answer the header
    query, and draws no record-count bar over it. While a toolbar search is
    active it keeps hosting the rows as before: `$search` has no counterpart on
    the header query.
  
  **Breaking semantics (declared `minor` per this repo's version policy):**
  
  - A grouped grid over a capable source sends different requests: one header
    query per grouping level plus one row query per open group, instead of one
    window. A host that counted or mocked the single window sees the new shape.
  - `useGroupedData` takes an optional fifth argument (the server's header rows).
  - `GroupEntry` gains two REQUIRED members: `count` (the group's size — use it
    instead of `rows.length`, which is empty on a server-grouped grid) and
    `keyValues`. Code that only READS a `GroupEntry` is unaffected; code that
    CONSTRUCTS a `GroupEntry` literal no longer type-checks until it supplies
    both.
  - `AggregationResult.value` is `number | null`, `null` being what the server's
    aggregate answered over no values (rendered as a dash, never invented as 0).
  - `@object-ui/plugin-grid` and `@object-ui/data-objectstack` now require
    `@objectstack/spec` `^17.4.0`, the first release that ships the group-query
    compilers.
  
  This supersedes the last paragraph of the pending
  `7189-grouped-grid-partial-disclosure` changeset, which said server-side
  grouping was not built: it now is, and the `Partial` marker described there
  remains only for the data sources that cannot answer the header query.
  
  ⚠️ **Dated note, 2026-09-28 — a source with no header query now refuses
  grouping — objectui#10881.** Later in this same release two sentences above
  stopped describing the grid: that a source with no header query still groups
  the page it fetched and still marks it partial, and that the `Partial` marker
  remains for the data sources that cannot answer the header query. Maintainer
  ruling F retired both. Over such a source a grouped grid that fetches its own
  rows, and a `ListView` hosting a grouped grid, refuse grouping with an error
  naming `queryGroupHeaders`, and the marker is gone everywhere. Rows handed in
  whole are still grouped in the browser. The rest of this entry is kept as the
  reading of this change; the `10881-grouping-needs-header-query` entry states
  what ships.
- 4c2e1d7: Gantt views no longer hand the renderer invented `progress` / `dependencies`
  field names (objectui#7499).
  
  Flavour 3 of the card whose date-axis half landed as `5f4514f7b` — the half its 2026-09-01 ruling ordered carded
  separately and judged on its own terms, ⛔ explicitly forbidding the date-axis
  conclusion from being imported. Two faces floored the pair, and app-shell
  carries neither key (measured: `|| 'progress'` counts 0 there; the control that
  the zero is not a dead probe is that app-shell *does* floor `titleField` at
  `'name'`):
  
  - `plugin-list/src/ListView.tsx` — the `object-gantt` render branch.
  - `plugin-view/src/ObjectView.tsx` — `generateViewSchema`, the authored
    `object-view` element route, which bypasses `ListView` entirely.
  
  **The remedy is OMIT, not refuse — and the asymmetry against the date axis is
  exactly why the date-axis conclusion must not be imported.** A fabricated date
  axis has no legitimate twin: every bar lands on a column nobody declared, a
  whole-chart error, so refusal is right there. A fabricated `progress` /
  `dependencies` name yields a per-row `undefined`, which is indistinguishable
  from the legitimate and common case — most gantt rows have neither. Refusing
  would break that common case; fabricating manufactured a binding the author
  never wrote, whose failure was silent. Omission does neither.
  
  **What changes for an author.** A view that declares neither `progressField`
  nor `dependenciesField` now passes a config carrying neither key, instead of
  `'progress'` / `'dependencies'`. A view that declares one passes the author's
  value verbatim, exactly as before, through both the spec-canonical `gantt`
  block and the legacy `options.gantt` nesting.
  
  The only population whose behaviour actually changes is a schema carrying a
  column literally named `progress` or `dependencies` while NOT declaring the
  corresponding field key — those worked by accident, because the floor happened
  to match the column name. That population was measured across `examples/`,
  `content/docs/**`, the `packages/*/src` fixtures and all 528 JSON/YAML metadata
  files before anything was deleted: it is **empty**. The census and its
  blind-spot reading are in the PR.
  
  Nothing about the refusal screen moves: `ObjectGantt.getGanttConfig` gates on
  the two date fields alone, so deleting this pair cannot resurrect a config —
  `plugin-gantt/src/ObjectGantt.unconfiguredRefusal-7070.test.tsx` is the
  non-regression control and stays green.
  
  ⚠️ One consequence worth recording for objectui#6470, which is NOT touched
  here. `getGanttConfig`'s flat branch reads
  `schema.dependenciesField || schema.dependencyField`. While the floor was in
  place, `dependenciesField` was always truthy through these two faces, so the
  declared legacy singular alias `dependencyField` was unreachable via them —
  shadowed, not read. With the floor gone, a view that wrote `dependencyField`
  now resolves through the alias limb as its `@deprecated` contract already
  promises. No in-repo view declares it (measured: zero sites at either routed
  face), and the alias's own deprecation and retirement remain objectui#6470's
  question, deliberately left alone.
- d80447d: Stop inventing a gallery cover binding, and offer the view switcher only when it
  can switch (objectui#7547).
  
  **The object page no longer floors `gallery.imageField` at `'image'`.** It used
  to supply that key for every object view, declared or not. The screen damage was
  small — `ObjectGallery` collapses the cover area when no record yields a cover —
  but the key fed `ListView`'s ADR-0047 capability gate, which reads
  `options.gallery.imageField`, so **Gallery was offered on every object view that
  whitelisted it**, with nothing behind the toggle. `galleryViewOptions` now
  forwards the view's own declared block (both legacy cover spellings still
  cross-fill each other, and `titleField` keeps its `'name'` display floor) and
  emits no cover key when the view declared none. Same class and same route as
  objectui#7029 (calendar) and `5f4514f7b` (gantt dates).
  
  ⚠️ A view that whitelisted `gallery` without a `gallery:` block loses the Gallery
  toggle. That is the ADR-0047 rule working: it was only ever offered because this
  relay answered the gate on the author's behalf.
  
  **The visualization switcher is drawn for the resolved list, not the whitelist.**
  `showViewSwitcher` was computed from the LENGTH of
  `appearance.allowedVisualizations` — the whitelist BEFORE `ListView` intersects
  it with the capability gate — so a view whitelisting `['grid', 'timeline']` with
  no timeline block drew switcher chrome around a single Grid entry. The predicate
  now lives at the one site that holds both halves. Views whose whitelisted types
  all resolve are unaffected.
- 6712930: The two kanban adapters stop writing the retired `groupField` onto the
  `object-kanban` node they generate (objectui#7773). `groupBy` — the key the
  renderer actually reads — is unchanged and is now the only lane key emitted.
  
  **What was measured, on this branch's base (`a915064e`).** Both adapters emitted
  the key twice:
  
  ```
  packages/plugin-view/src/ObjectView.tsx:1362   groupField: groupBy,
  packages/plugin-list/src/ListView.tsx:2500     groupField: laneField,
  ```
  
  The `object-kanban` renderer never read it: `groupField` has ZERO hits anywhere
  under `packages/plugin-kanban/`, against a control of thirteen `schema.groupBy`
  read sites in `ObjectKanban.tsx` from the same query — so the zero is a reading,
  not a blind grep. The write was inert; the board grouped by `groupBy` and
  `groupField` rode along unread.
  
  **Why it is removed rather than tolerated.** objectui#7322 RETIRED
  `groupField` on this node on both published faces — `groupField?: never` on the
  TypeScript interface and a `retirementTombstone()` in the Zod mirror, which
  refuses an authored value BY NAME. So the adapters were producers emitting a
  node their own published contract rejects. That was harmless only because a
  generated node never reaches the mirror at runtime (`SchemaRenderer` runs the
  structural `validateSchema`, not `safeValidateSchema`) — but the CLI's
  `os check` / `os validate` DO run the mirror, so the identical node was already
  refused when authored by hand and admitted when generated. This closes that
  split.
  
  **What changes for a consumer.** Nothing on any documented path: the renderer's
  behaviour is byte-identical, because it never read the key. A host that
  registers its own `object-kanban` component and reads `props.schema.groupField`
  off the generated node now reads `undefined` — read `groupBy` instead, which
  carries the same value and always did. Graded `minor` rather than `patch` for
  exactly that narrowing, following the repo convention that objectui's own
  breaking changes ship as `minor` (AGENTS.md 版本号策略, mechanically enforced by
  `scripts/check-changeset-no-major.mjs`).
  
  **Who is NOT affected — the boundary is node-local.** Every VIEW-LEVEL
  `groupField` read is untouched and still live: it is a legacy alias of the
  spec's `groupByField` on the kanban *view config*, mapped by
  `normalize-list-view.ts`, and both adapters still resolve lanes through it
  (`ObjectView.tsx`'s `kanbanCfg.groupField ||`, `ListView.tsx`'s
  `groupByField || groupField`). Authoring `options.kanban.groupField` on a
  `list-view` or `object-view` keeps working exactly as documented in
  `packages/plugin-list/README.md`. `groupField` is dead only on the generated
  `object-kanban` NODE.
  
  The two tests that pinned the duplicate write are TURNED, not deleted — they now
  assert the key is absent, so restoring the write reddens them instead of being
  silently re-blessed by a missing assertion.
- edea22a: **BREAKING** — `SchemaRendererProvider`'s `dataSource` prop, and the context
  type every `useSchemaContext()` consumer reads back, are the published
  `DataSource` contract instead of `any`.
  
  **FROM** `dataSource={anything}` **TO** `dataSource={adapter}` — a `DataSource`
  from `@object-ui/types`, or `null` / `undefined` when the host has no adapter
  bound.
  
  ```ts
  // before — compiled, and failed at runtime on the first find()
  <SchemaRendererProvider dataSource={'not-an-adapter'}>
  // before — compiled, and no reader can do anything with it
  <SchemaRendererProvider dataSource={{}}>
  // after
  <SchemaRendererProvider dataSource={adapter}>       // a DataSource
  <SchemaRendererProvider dataSource={undefined}>     // "I have no adapter"
  ```
  
  Both sites are typed `DataSource | null | undefined` — the spelling
  `useSettledSchema` in this same package already used. The two absences are part
  of the contract, not a weakening of it: a Studio preview, a `kind:'react'` page
  rendered before the host's adapter connects, and a widget probe driving
  `apiFetch` alone all render with nothing bound, and every reader in the tree
  already guards for it. What the union refuses is everything that is not an
  adapter: a string, an empty object, a plain data bag, a partial adapter missing
  a required member.
  
  The measured cost, both halves, because the two `any`s have different blast
  radii (measured separately on `origin/main`, whole-repo type-check over the 33
  packages that depend on `@object-ui/react`):
  
  - the **context type** — the `any` that reaches every `useSchemaContext()`
    reader — reds **7 diagnostics at 7 sites in 4 packages**, all of them
    production code or a mocked module factory.
  - the **provider prop** — the injection points — reds **52 diagnostics at 27
    sites in 11 packages**, all but one of them test doubles.
  
  That ordering is the reverse of the prediction on the card: the context `any`
  was expected to be the expensive one because it infects the whole tree, and it
  is the cheap one, because every reader in the tree already guarded and none of
  them ever reached past `find` / `getObjectSchema`. The prop is the expensive
  one, because the injection points are overwhelmingly test doubles that were
  never complete adapters. The full accounting is on objectui#7912.
  
  Two runtime behaviours change, both in the "no adapter" direction and both
  strictly closer to what the surrounding code already intended:
  
  - `@object-ui/components`' `kind:'react'` page passed an empty object as its
    "no adapter yet" stand-in. An empty object is TRUTHY, so it walked past every
    `if (!dataSource)` guard written to catch exactly that state and failed later,
    at the call. It now passes the absent adapter itself, so the guard fires where
    it was meant to. The module-constant identity that stand-in existed for is
    preserved: `null` is a primitive, so the provider's memo is unaffected.
  - `@object-ui/plugin-calendar`, `@object-ui/plugin-gantt` and
    `@object-ui/plugin-kanban` collapse a `null` adapter from the context to
    `undefined` before handing it to their widget, whose prop declares the single
    spelling `dataSource?: DataSource`.
  
  Nothing else moves at runtime: no value flowing through this key changes, and
  no data path is touched. A TypeScript consumer outside this repo that handed
  this prop something other than an adapter now gets a compile error naming the
  key (TS2322 / TS2739 / TS2740), which is why the FROM/TO is spelled out above.
  
  Five `as any` reads of this context in `@object-ui/fields` are gone — they were
  redundant the moment the seam became honest — and `LookupField`'s local
  re-declaration of the imported context as a `Context` of `any`, which laundered
  its `dataSource` read while looking typed, is gone with them. Both directions of
  the contract are pinned against the real compiler in
  `SchemaRendererContext.dataSourceType.pin.test.ts`, and the card's planted
  documentation probe (a bare string in `packages/react/README.md`'s provider
  example) now fails `pnpm check:doc-snippets`, where it used to exit 0 with zero
  diagnostics.
  
  objectui#7912.
- fb82877: `ListViewProps.onSortChange` and `onFilterChange` are declared at the types they
  actually fire with, instead of `any`.
  
  Both were left `any` by the objectui#4528 sweep that named every other prop on
  this interface "at the type each one actually lands on". `dataSource?: any`
  carries its own written justification right there; these two carried none, which
  is what made this an oversight rather than a decision. The visible cost was that
  the package README's documented "With Callbacks" example compiled green on all
  four callbacks while only two of them were constrained by anything: assigning
  `view` or `search` to a `number` inside the block raised TS2322, and assigning
  `sort` or `filters` raised nothing at all.
  
  Each parameter was measured at the emit site rather than read off the
  declaration, and the two are asymmetric:
  
  - `onSortChange` now takes `SortItem[]`. Every emit in the component crosses one
    boundary, `emitSortChange`, and both of its legs carry that element type: the
    array handed in, and `filterPlatformSortableSort`'s return, which is generic in
    the element and so preserves whatever it is given. Normalized-vs-raw therefore
    does not move the type here, only whether platform-unsortable entries are still
    present.
  - `onFilterChange` now takes `FilterGroup`. Its one call site passes the toolbar
    `FilterBuilder`'s own `onChange` value straight through, beside a
    `setCurrentFilters` that is itself state of that type. It is deliberately NOT
    the filter AST `normalizeFilters` / `buildEffectiveFilter` speak — those run
    later on the query-building path and nothing they produce reaches this
    callback. A host receives the builder's group verbatim, which is what lets it
    round-trip back in through `initialFilters`.
  
  Both types were already exported from `@object-ui/components` and already
  imported by this file; nothing new is minted.
  
  Narrowing a callback parameter is contravariant, so the cost falls only on
  handlers that did something with the parameter that `any` alone allowed — a
  handler written `(sort: any) => ...` still compiles unchanged. The cost was
  measured across every in-repo consumer that passes either callback
  (`ObjectView`, in two places, and `InterfaceListPage`) plus every package that
  imports `ListView` at all (`@object-ui/app-shell`, `@object-ui/plugin-map`,
  `@object-ui/console`): all of them still type-check, and no handler needed
  touching. Out-of-repo hosts that destructure or index the parameter in ways only
  `any` permitted will now see a real error, which is the point.
- cb725e7: An unbound map now REFUSES; coordinates are never guessed (objectui#8169, maintainer
  ruling 2026-09-07, decision batch #67, option B).
  
  **Behaviour change, deliberately, with no staged window.** A map with no coordinate
  binding renders
  
  > Map configuration required — declare `map.locationField` or `map.latitudeField` + `map.longitudeField`
  
  in place of the map, instead of painting an empty one. The principle behind
  the 2026-09-01 date-axis ruling (date axes are never invented) and objectui#5953 (a marker title is never
  forged) now covers coordinates as well: bindings are never fabricated, and an unbound
  surface refuses.
  
  Three things moved together, because moving any one of them alone makes the tree worse:
  
  - `@object-ui/plugin-map` — `getMapConfig` loses its default branch, the one that
    returned the field names `latitude` / `longitude` / `location` / `description` when
    the author declared nothing, and `ObjectMap` gains the refusal state above. The
    refusal covers every branch, so a declared block that binds no coordinate field
    (`map: { titleField: 'name' }`) and a half pair (`latitudeField` with no
    `longitudeField`) refuse too — those used to render an empty map under the
    excluded-records notice.
  - `@object-ui/plugin-list` and `@object-ui/plugin-view` — the `locationField: … ||
    'location'` floor each flattener added on the way into the map is deleted. The
    flattened schema now carries exactly what the view declared.
  
  ⚠️ **Deleting the relay floors alone would have widened the guess, not closed it** —
  measured on the card. The floor forced `getMapConfig`'s flat branch, which returns
  `locationField` and no `latitudeField` / `longitudeField`, so dropping it on its own
  would have handed undeclared views the component's three-name default branch instead of
  one name, and records carrying real `latitude` / `longitude` columns would have *started*
  plotting on views that declared nothing.
  
  **Migration.** Declare the binding on any map view that relied on the old defaults:
  `map: { locationField: 'your_field' }`, or `map: { latitudeField, longitudeField }`. A
  record set carrying `latitude` / `longitude` (or `location`) columns no longer plots on a
  view that declared no map block — it shows the refusal, which names what to write.
  Interface pages are unaffected where the object actually has a location-typed field:
  `defaultMapFromObject` derives `locationField` from the object's own field list, which is
  a reading of declared metadata rather than a guess, and is unchanged.
- 31a0d05: Emit the spec-canonical kanban lane key from the object page, and teach the
  capability gate to recognize it (objectui#8193).
  
  `ObjectView` built the view-level kanban config it hands to `list-view` and wrote
  the deprecated alias `groupField` — never `groupByField`, the key
  `@objectstack/spec`'s `KanbanConfigSchema` actually declares — even though it
  already READ the canonical key first. Its sibling producer in the same package,
  `defaultKanbanFromObject` in `InterfaceListPage`, had migrated long before and
  left the reasoning next to itself ("that read-site now prefers the spec key, so
  one key is enough"); the twin was not carried along, so one producer surface
  spoke two vocabularies for one concept depending on which entry point you
  arrived through. `ObjectView` writes into `options.kanban`, which
  `normalizeListViewSchema`'s alias fold deliberately does not reach, so nothing
  corrected it downstream and the legacy spelling was what drove the lanes.
  
  The expression is now the exported `kanbanViewOptions`, the fifth member of the
  `timelineViewOptions` / `calendarViewOptions` / `ganttViewOptions` /
  `galleryViewOptions` family it had been the odd one out of.
  
  **`ListView`'s kanban capability gate changed with it, and had to.** The gate
  consulted the `options.kanban` bag for the LEGACY spelling only, so a producer
  writing the spec key into the bag was invisible to it while still rendering
  correctly — the render branch merges the bag and resolves
  `groupByField || groupField`, so the gate recognized strictly less than what
  renders. Measured before and after: a bag of `{groupBy, groupField}` offered
  Kanban and `{groupBy, groupByField}` did not, so shipping the producer change
  alone would have removed the Kanban toggle from every object view. The gate now
  reads both spellings out of the bag — the same one-question-two-sites repair
  objectui#5042 made for `map` and objectui#7544 for `chart`.
  
  **No alias READ was removed, and the alias is not retired.** Stored metadata
  still authors `groupField`, and every read site still resolves it; `ListView`
  already preferring the canonical key is precisely why the sibling producer could
  drop the alias write. What changed is only what this one face WRITES, plus one
  added rung on the gate.
  
  **Migration.** Nothing authored has to change. If you read
  `options.kanban.groupField` off the schema `ObjectView` produces, read
  `groupByField` (or both) instead — that bag now carries the spec spelling.
  
  The view-level `groupBy` in the same bag is untouched. It is not a spec key
  either — measured against the strict `KanbanConfigSchema`, which refuses it by
  name — but `ListView`'s projection collectors read it, so retiring it needs its
  own producer census and is filed as objectui#8213.
- 474797d: **BREAKING** — the calendar date aliases `dateField` and `endField` are retired
  at both faces (objectui#8355). They are now **declared refusals**: an authored
  value is rejected **by name**, at its own key path, pointed at `startDateField` /
  `endDateField`.
  
  **FROM** `calendar: { dateField, endField }` — accepted in silence, read by
  `ObjectCalendar`'s alias ladder — **TO** a by-name refusal at validation, with
  `startDateField` / `endDateField` as the only spellings that bind the axis.
  
  ```ts
  // before — parsed green, drew a calendar
  { type: 'list-view', objectName: 'task', calendar: { dateField: 'kickoff', endField: 'wrapup' } }
  // after  — refused at validation, naming the canonical keys
  { type: 'list-view', objectName: 'task', calendar: { startDateField: 'kickoff', endDateField: 'wrapup' } }
  ```
  
  **The refusal an author now meets**, verbatim from the arms' own messages (one
  string per arm feeds both the parse-time issue and the `.describe()` metadata):
  
  ```text
  Unrecognized key(s) on this calendar configuration: `dateField`. Did you mean
  `dateField` → `startDateField`? `dateField` and `endField` are the pre-#2231
  objectui spellings of the calendar date axis, retired at both faces by
  objectui#8355. `@objectstack/spec` spells the axis `startDateField` and
  `endDateField` only. ⚠️ This package accepted BOTH legacy spellings green until
  that retirement — they rode a `.passthrough()` straight through
  `safeValidateSchema` into `ListView`'s calendar branch, which flattened them onto
  the generated `object-calendar` node where the renderer's alias ladder read them.
  That ladder is gone, so the key is refused here instead of being kept and then
  ignored. Write `startDateField` for the event start. Kept rather than refused, an
  authored `dateField` binds nothing: the calendar falls through to "Calendar
  configuration required", a screen that names the canonical keys and never the key
  you wrote.
  ```
  
  ⚠️ **The consequence clause is per key, because the two spellings fail
  differently.** `endField` gets the same stem and this tail instead — measured on
  the renderer, not assumed:
  
  ```text
  …Write `endDateField` for the event end. Kept rather than refused, an authored
  `endField` fails even more quietly than its sibling: a calendar that also carries
  a start binding still DRAWS, and only the end of every event is silently dropped.
  ```
  
  On the flat node face the surface noun is `this object-calendar node`. ⚠️ **The
  element's own `calendar` container carries a different tail for `dateField`**,
  because it fails differently and was measured doing so: `getCalendarConfig` reads
  that container WHOLE, so a retired spelling there never reaches the refusal
  screen — the calendar mounts and simply places nothing, every record landing
  under "Unscheduled". `endField` keeps one clause, because it reads the same on
  both.
  
  ```text
  …Write `startDateField` for the event start. Kept rather than refused, an
  authored `dateField` fails without even reaching that refusal screen: this
  container is read WHOLE, so the calendar still mounts and simply places nothing —
  every record ends up under "Unscheduled" with no date to draw it on.
  ```
  
  **ADR-0087 disposition — D2 tombstone, no conversion entry and no migration
  prescription.** The keys stay DECLARED and unwritable rather than being deleted,
  which is the whole of the ruling: every calendar block here ends `.passthrough()`
  and `BaseSchema` does too, so a deleted key is not refused — it is KEPT
  unexamined and then ignored. Nothing in `@objectstack/spec` converts these two
  (the protocol never declared either: `CalendarConfigSchema` is a strict object of
  `startDateField` / `endDateField` / `titleField` / `colorField`, measured on the
  installed pin 17.4.0 with a nonsense-key control on the same call), so there is
  no ledger entry to register and no `objectstack migrate meta` step to ship. The
  channel that reaches an author is the validator, and it now names the key and the
  remedy on all five authoring surfaces this vocabulary has: a list view's
  `calendar` block and its legacy `options.calendar` twin, a named view's two
  nestings under `listViews`, the flat `object-calendar` node face, and that
  element's own `calendar` container. ⚠️ Stated as five surfaces rather than
  "every author" on purpose: a host that builds the node in TypeScript and hands it
  to `SchemaRenderer` never parses the mirror at all — `SchemaRenderer` runs the
  structural core validator, which is dev-only and names no key — so the compiler
  is that population's channel, not this one.
  
  ⚠️ **Dated note, 2026-09-28 — a named view's `options.calendar` nesting is no longer
  judged inside — objectui#7928.** Later in this same release `ObjectViewSchema.listViews`
  became the protocol's strict `ObjectListViewSchema` record, by reference, and that
  record refuses a named view's `options` bag whole (`unrecognized_keys` at
  `listViews.KEY`, naming `options`). So an alias written under
  `listViews.KEY.options.calendar` no longer draws an issue naming the key or the remedy.
  The named view's `calendar` block still does: the protocol refuses the alias there as an
  unrecognized key, and this entry's check adds the pointer at the key beside it. A stored
  body that `@object-ui/app-shell`'s `ViewPreview` relays has its `options.calendar` folded
  onto the `calendar` block first (`foldStoredListOptions`). The list view's two nestings
  and both `object-calendar` surfaces are unchanged; `calendar-date-alias-refusal-8355.test.ts`
  in `@object-ui/types` re-derives each surface. `.changeset/7928-listviews-by-reference-fold.md`
  (PR objectui#10821) states what ships; the text above is kept as the reading of this change.
  
  ⚠️ **Why this is `minor` and not `major`.** This repository forbids `major` in a
  changeset: the fixed release group's major tracks `@objectstack`'s, so any
  `major` here would push all of it off that cadence
  (`scripts/check-changeset-no-major.mjs` enforces it). objectui's own breaking
  changes ship as `minor` with the break spelled out, which is what this entry is.
  
  **What broke silently before, and why the two halves ship together.** An earlier
  attempt removed the renderer's alias ladder on its own. The producer kept
  spreading the authored block flat onto the generated `object-calendar` node, so
  the alias still arrived, nothing read it, and the author met a generic "Calendar
  configuration required" screen naming keys they had not written. A live authoring
  path stopped rendering with every gate green (recorded on objectui#8651). The
  refusal at the declaration is what turns that silence into a loud, by-name
  failure — so the ladder removal, the producer strip and the tombstones are one
  change and must stay one.
  
  **The four moving parts:**
  
  - `@object-ui/types` — `aliasKeyRefusal()` arms on the view-level `calendar`
    block, on the legacy `options.calendar` nesting (a check, since an open record
    declares no member — `custom` there, `invalid_type` at the declared slot), on
    the flat `object-calendar` node face, and on that element's own `calendar`
    container; plus a `.check()` on `ObjectViewSchema` for a named view's two
    nestings. `z.input` of each arm is `undefined`, so the TypeScript face carries
    `dateField?: never` / `endField?: never` and `tsc` refuses the key at the
    authoring site as well.
  - `@object-ui/plugin-calendar` — `getCalendarConfig` reads the declared
    spellings only; the `CalendarAliasRungs` cast target and both read sites are
    gone, and the config memo's dependency list loses the two entries with them.
  - `@object-ui/plugin-list` — the `calendar` branch destructures the two
    spellings out of the merged block and spreads only the remainder onto the node,
    exactly as the kanban branch strips its own stray `groupBy` (objectui#8365).
  - `@object-ui/plugin-view` — **the SECOND route**, and the reason this entry
    moved four packages rather than three. `generateViewSchema` runs when no host
    supplied `renderListView` — the authored `object-view` element — so a named
    view never passes through `ListView`. Its calendar branch spread the authored
    block raw, so removing the renderer's ladder turned a document that DREW into
    one that shows "Calendar configuration required" and nothing else. Measured end
    to end before the fix was written. It now strips the two spellings like its
    sibling, and the `ObjectViewSchema` check is what makes an authored alias loud
    there instead of mute.
  
  ⚠️ **`ObjectViewSchema.listViews` stays UNMIRRORED, and this entry does not
  change that.** That key waits on a maintainer decision about its VALUE TYPE —
  neither the spec's strict `ObjectListViewSchema` nor the local `NamedListView`
  can be the declared value without losing documented behaviour or enforcing 43
  unread members. A `.check()` decides none of it: it declares no value type, puts
  no key in the object's `shape`, requires no `columns`, and refuses neither an
  undeclared key nor the legacy `options` bag. It judges exactly the two spellings
  this entry retires, at the two nestings the producer merges — with pins on each
  of those non-effects.
  
  ⚠️ **Dated note, 2026-09-28 — `listViews` has since been mirrored — objectui#7928.** Later
  in this same release the maintainer's ruling A chose the value type this paragraph waits
  on: `ObjectViewSchema.listViews` is now `@objectstack/spec`'s own
  `ViewSchema.shape.listViews`, a record of the strict `ObjectListViewSchema`, by reference
  on both faces. It is in the object's `shape`, a named view needs `columns`, and the
  record refuses an undeclared key and the legacy `options` bag whole. The named-view check
  described here and in the `@object-ui/types` bullet above now reads the protocol's own
  refusal at `listViews.KEY.calendar` and adds the pointer at the key; it no longer walks
  the `options.calendar` nesting, so "a named view's two nestings" and "at the two nestings
  the producer merges" now hold for the `calendar` block only.
  `.changeset/7928-listviews-by-reference-fold.md` (PR objectui#10821) states what ships;
  the text above is kept as the reading of this change.
  
  ⛔ **Not a producer-side fold.** Normalising `dateField` to `startDateField` in
  `ListView` (option A) was put to the director seat and refused as the end state:
  it keeps a second spelling alive at the producer, which is the lenient alias
  AGENTS.md #0.1 names. The aliased view therefore produces **no** date binding,
  and the author is told why at the door instead.
  
  ⚠️ **Upstream's refusal suggests the wrong canonical key for `dateField`, and it
  is a typo-distance suggester rather than a declaration.** Re-derived by running
  the installed pin (`@objectstack/spec` 17.4.0), with controls in the same pass:
  `CalendarConfigSchema`'s `strictObject` options carry `surface` and `history` and
  no `aliases` entry, so the protocol declares nothing about either spelling. The
  "Did you mean `dateField` → `endDateField`?" an author meets is a fallback
  `findClosestMatches` Levenshtein suggestion budgeted `max(2, floor(len/3))`:
  `endDateField` is 3 edits from `dateField` and inside its budget of 3, while
  `startDateField` is 5 and outside it — and `endField`, budgeted 2, reaches
  nothing, which is why it and a nonsense control key both draw no suggestion at
  all. A one-character typo of the canonical key does resolve to `startDateField`,
  so the suggester is working as designed; it simply has no opinion to offer about
  a legacy alias.
  
  ⇒ **nothing upstream says `dateField` means the end of an event.** The hazard is
  author-facing rather than contractual: someone who copies that suggestion writes
  `endDateField` and binds the END of an event to the date they meant as the START,
  which every layer accepts. Every objectui read site folds this spelling onto the
  **start** — the retired ladder did, `normalizeListViewSchema`'s `timeline` fold
  does, `resolveTimelineDateBinding` documents it as "the pre-#2231 alias for
  `startDateField`", and this package has published "Deprecated alias for
  startDateField" for releases. So these arms name `startDateField` and a control
  pin holds that line. The remedy upstream needs is an explicit `aliases` (or
  `guidance`) entry for the two spellings so the suggester never answers for them;
  that is upstream's formatter, on upstream's card, and is not fixed here.
  
  ⛔ **The timeline alias is NOT retired by this change.** `timeline.dateField`
  stays a live, accepted alias with live consumers (`normalizeListViewSchema` folds
  it onto `startDateField`, `ObjectView` reads it, and app-shell pins that it still
  renders). The card's own boundaries put the map / gantt / timeline / kanban
  ladders on their own cards; a pin in `@object-ui/types` asserts the timeline
  spelling still parses green, so a later sweep has to say so rather than carrying
  it in silently.
  
  **Pinned** by `calendar-date-alias-refusal-8355.test.ts` (`@object-ui/types`, all
  five surfaces, the per-surface consequence split, the compile-time face, and the
  structural guard that `listViews` stays out of the object's `shape`),
  `ListView.calendarAliasRefused-8355.test.tsx` (`@object-ui/plugin-list`) and
  `ObjectView.calendarAliasRefused-8355.test.tsx` (`@object-ui/plugin-view`) — both
  reading the node their producer really emits through a spy registration, which is
  the only census that can see a key arriving through a spread — and the inverted
  ledger rows in `calendarUnionReads-8651.test.tsx` (`@object-ui/plugin-calendar`).
  
  ⚠️ **Dated note, 2026-09-28 — a named view now refuses `timeline.dateField`, and the
  shape guard is inverted — objectui#7928.** Later in this same release the protocol's
  strict named-view record refuses `timeline.dateField` on a named view as an unrecognized
  key; the `list-view` route still accepts it, and that route is the one the timeline pin
  reads. The structural guard in `calendar-date-alias-refusal-8355.test.ts` now asserts
  the opposite of "`listViews` stays out of the object's shape": `listViews` is a member
  of `ObjectViewSchema.shape`. `.changeset/7928-listviews-by-reference-fold.md` (PR
  objectui#10821) states what ships; the text above is kept as the reading of this change.
- 704e695: **A stray `groupBy` in a view's kanban config no longer overrides the lane, and on a `list-view` document is now refused by name.**
  
  `ListView`'s kanban branch destructured
  `columns`/`groupByField`/`groupField`/`cardFields`/`titleField` out of the merged
  kanban config and spread the **rest** *after* its own `groupBy: laneField`. A
  `groupBy` surviving in that bag therefore **overrode the lane the branch had just
  resolved**. Measured on a distinguishing fixture, not reasoned: with
  `options.kanban = { groupBy: 'LANE_FROM_STRAY_GROUPBY' }` against
  `kanban = { groupByField: 'LANE_FROM_CANONICAL' }`, the generated `object-kanban`
  node carried `groupBy: 'LANE_FROM_STRAY_GROUPBY'`. It read as latent only because
  the one producer that fed it wrote both spellings with the same value by
  construction; that producer was retired separately, and this closes the override
  itself.
  
  Two halves, per the maintainer's ruling (option B — a silent re-grouping was the
  fallback and was **not** taken):
  
  1. **The canonical lane wins.** `groupBy` joins the destructure, so the stray key
     can no longer reach the passthrough spread. A view that authored it now groups
     by whatever `groupByField` / `groupField` / the declared lifecycle field
     resolves.
  2. **The stray key is refused loudly, at the read door of the view.** This repo's
     `.passthrough()` `KanbanConfig` mirror (`@object-ui/types`) declares `groupBy`
     as a named alias refusal pointing at `groupByField`, in the same sentence
     shape `@objectstack/spec` already answers the sibling alias with — "Unrecognized
     key(s) on this kanban configuration: `groupBy`. Did you mean `groupBy` →
     `groupByField`?". The refusal lands on the `list-view` route: wherever
     `safeValidateSchema` validates a `list-view` document (objectui's own
     `objectui validate` runs it and prints the issue), and at the authoring site,
     where `tsc` refuses the declared `kanban.groupBy` (the inferred authoring face
     now carries `groupBy?: never`). The legacy `options.kanban` nesting — where the
     retired producer wrote, and so where stored views carry the key — takes the
     identical message through a check on that untyped bag. A named view's
     `listViews.KEY.kanban.groupBy` on an `object-view` document is not reached by
     this arm; objectui#10321 gives that route its own door, which refuses the key
     in either nesting with the same message.
  
  ⚠️ **Dated note, 2026-09-28 — a named view's `options.kanban` bag is refused whole —
  objectui#7928.** Later in this same release a named view became the protocol's strict
  `ObjectListViewSchema` record, by reference, which refuses its `options` bag by name
  (`unrecognized_keys` at `listViews.KEY`, naming `options`). So the objectui#10321 door no
  longer refuses the key "in either nesting with the same message": it still adds that
  message at `listViews.KEY.kanban.groupBy`, beside the protocol's own refusal of the key,
  and nothing reports `listViews.KEY.options.kanban.groupBy`. A stored body that
  `@object-ui/app-shell`'s `ViewPreview` relays has its `options.kanban` folded onto the
  `kanban` block first (`foldStoredListOptions`). The `list-view` route described above is
  unchanged, its `options.kanban` check included.
  `.changeset/7928-listviews-by-reference-fold.md` (PR objectui#10821) states what ships;
  the text above is kept as the reading of this change.
  
  **Breaking, in the sense worth stating explicitly** (shipped `minor`: this repo
  never declares `major`, and `.changeset/config.json` puts every package in one
  `fixed` group, so levels cannot be split). Two behaviours change for **stored
  data**, which is why this is not a patch:
  
  - a stored view authoring `kanban.groupBy` (either nesting) **re-points its lane**
    — it used to group by the stray key and now groups by the canonical binding, so
    its board may show different columns;
  - the same document, on the `list-view` route, now **fails validation** where it
    used to pass: any pipeline running `safeValidateSchema` over it (objectui's own
    `objectui validate` does) reports one issue naming the key and the replacement.
  
  Honouring `groupBy` as a declared alias was never an option here:
  `@objectstack/spec`'s `KanbanConfigSchema` is a strict object of
  `columns` / `groupByField` / `summarizeField` and refuses it by name — re-measured
  on the pinned 17.4.0 with both controls firing — so legalising it would be a spec
  change, not a renderer widening (AGENTS.md #0.1).
  
  `groupBy` on the generated `object-kanban` **node** is untouched: that is the live,
  canonical lane key `ObjectKanban` reads. Only the **view-level** kanban config
  spelling is refused. The `.passthrough()` itself is kept — an undeclared sibling
  key still rides through, which is pinned as a control.
- 3a9ab02: `list-view`: retire the legacy `title` alias from the export-filename read, and pin the
  `rowActionDefs` exemption at both of `ListView`'s read sites (objectui#8653, the
  objectui#8327 family's `plugin-list` card).
  
  **Two keys, two opposite exits — and the contract chose each one.**
  
  `title` — **retired.** `ListView` resolved its export filename through
  `schema.label || (schema as any).title`. `@objectstack/spec/ui`'s `ListViewSchema`
  refuses `title` **by name** (`unrecognized_keys: ['title']`) while
  `ObjectGridPropsSchema` **accepts** it; `packages/types` mirrors the platform contract
  rather than ruling over it, so declaring `title` on `ListViewSchema` would have made
  this repo accept what the platform save gate rejects. That asymmetry is also why
  objectui#6639 could take the *declare* branch for `ObjectGridSchema.title` one package
  over and this site could not. A parse-based census of `apps/ examples/ content/` and
  `packages/` found **zero** `list-view` nodes authoring `title`, so the retirement costs
  no author a filename. Over that same corpus the instrument reports **three**
  `object-grid` nodes carrying the key: **two authored** ones, both in
  `content/docs/api/schema-reference.md`, plus one that is not authored at all —
  `packages/plugin-view/src/ObjectView.tsx` composes `title: schema.table?.title` onto a
  grid node it builds, so it is a producer writing the key rather than an author
  declaring it. `ObjectGrid`'s own `title` reads are untouched — they remain declared,
  ruled and read.
  
  **Behaviour change, deliberate.** A list view authoring only `title` (no `label`) no
  longer contributes a view segment to the export filename; it exports as
  `<objectLabel|objectName>-<timestamp>.<ext>`. Migration: write `label`, which is the
  declared slot on both this repo's `ListViewSchema` and the platform's.
  
  **Bug fixed in the same expression.** The `as any` was laundering a second defect:
  `X || any` collapses the whole expression to `any`, so an inline locale-map `label`
  (`{ en: 'Quarterly Review', zh: '季度复盘' }` — the shape `BaseSchema.label` has
  published since objectui#4580's revised Q1) reached `sanitizeFileNameBase` **unresolved**
  and exported as `account-[object Object]-….csv`. The read now goes through the spec's
  own `resolveI18nLabel` against the display locale, the same resolver and argument order
  `ObjectGrid` already used at its twin site.
  
  `rowActionDefs` — **exempt, still read, and now pinned.** objectui#5091 ruled this
  producer-derived key NON-AUTHOR SURFACE for `object-grid` on 2026-08-19. The exemption
  extends to `ListView`: the platform refuses the key by name on **both** surfaces,
  `@object-ui/types` declares it on neither mirror, and the producer is the same one
  (`app-shell`'s `ObjectView` derives it from `objectDef.actions` filtered by
  `locations.includes('list_item')`; `plugin-view`'s composes the same key onto a
  `list-view` node). Both read sites now carry the ruling in a docblock, and a new pin
  asserts — at runtime, never by source grep — that the defs still reach the child
  `object-grid` node **and** that a field named only by a row action's `visible` CEL still
  reaches `$select`. Without that second half, deleting the read would have returned rows
  whose predicate operand was never selected: objectui#3501's fail-closed CEL fault
  arriving with a success receipt.
  
  No published type changed: neither key is declared on any face by this change.
- 502eb58: The row/card click props on the view components now declare the modifier
  payload they have always been invoked with (objectui#9357).
  
  `useNavigationOverlay`'s `handleClick` invokes the handler it is given with two
  arguments — the record, and an optional modifier payload (`metaKey` / `ctrlKey`
  / `button`) a host needs to implement Cmd/Ctrl/middle-click. objectui#9360 made
  the hook's own option say so. These components pass a host-supplied prop
  straight into that option, so the value a host writes against them is invoked
  with two arguments too — and every one of these props declared only the record.
  The payload was therefore invisible on the one line a host reads, exactly as it
  had been on the hook.
  
  Thirteen declarations across nine packages now name both parameters:
  
  - `ObjectGridComponentProps.onRowClick`
  - `ObjectKanbanComponentProps.onRowClick` (its sibling `onCardClick`, the other
    arm of the same fallback, already declared both)
  - `KanbanRendererProps.schema.onCardClick`
  - `ObjectCalendar`, `ObjectGantt`, `ObjectMap`, `ObjectTree`: `onRowClick`
  - `ObjectTimeline`: `onRowClick` and `onItemClick`, the two arms of one fallback
  - `ListView.onRowClick`
  - `ObjectGallery`: `onRowClick` and `onCardClick`, likewise two arms of one
  - `RelatedList.onRowClick`
  
  **Source-compatible, and with no refused class.** A one-parameter handler is
  still assignable to the widened signature, and a handler written against the
  widened signature was already assignable to the narrow one — its minimum
  argument count is still one. The second parameter is spelled `any` rather than
  `HandleClickModifiers`, which is the difference that matters for callers: the
  hook's own option names that interface and therefore refuses a handler whose
  second parameter is annotated narrower (objectui#9360 documents that class and
  the one-line remedy). These faces refuse nothing. A host that discovered the
  payload from the implementation and annotated it `React.MouseEvent` — which is
  what actually arrives — keeps compiling. `any` is also the spelling
  `ObjectKanbanSchema.onCardClick` already carries for this same payload
  (objectui#9341) and the one `BaseSchema`'s own `onClick` / `onChange` /
  `onSubmit` use, and it is forced on the published twins in `@object-ui/types`,
  which may not name a type that lives in a package depending on them.
  
  **Runtime behaviour is unchanged.** Nothing is newly called and nothing newly
  passes an argument; only the declarations move.
  
  Three declarations that share the name and the shape are deliberately NOT
  widened, because the value flowing through them is not invoked with the
  payload: `VirtualGrid.onRowClick`, whose second parameter is a row index;
  `ManageViewsDialog.onRowClick`, which receives a view id; and the `data-table`
  family (`DataTableSchema.onRowClick`, `ObjectDataTableSchema.onRowClick`),
  whose renderer invokes with one argument. Widening those would have declared a
  payload that never arrives.
- de5d400: A page size with nothing declared is now the one `@objectstack/spec` declares for
  `pagination.pageSize`, on every surface that has a pager; a fetch that has no
  pager keeps its own fetch batch, which does not follow it (objectui#9853).
  
  "Page size" now means one page, and only where there is a pager. The grid,
  the list and the board read the display default from the spec (`PaginationConfigSchema`)
  instead of keeping numbers of their own, so it is declared once, in the protocol.
  `@objectstack/spec` 17.5.0 declares **50**. The views that fetch one window and
  page nothing keep a fetch batch of their own, with the value they had, so no
  view loses records it could reach before.
  
  ⚠️ **Visible change where no page size is declared.** Measured on the renderer
  with `@objectstack/spec` 17.5.0. Declare `pagination: { pageSize: N }` (or, on a
  board, `limit`) to keep an old count:
  
  | surface (nothing declared) | before | after |
  |:--|--:|--:|
  | `object-grid` that fetches its own rows: rows per page, and the `$top` of each page fetch | 50 | 50 (unchanged) |
  | `object-grid` over inline `data`: rows per page | 10 | **50** |
  | grouped `object-grid`: groups per page | 10 | **50** |
  | grouped `object-grid` over a data source that groups on the server: rows per group page (`$top`) | 50 | 50 (unchanged) |
  | `list-view`, grid view (paged on the server): rows per page, and `$top` | 100 | **50** |
  | `list-view`, every view it does not page (kanban, calendar, gallery, timeline and the rest, and a grouped grid): the one fetch's `$top` | 100 | 100 (unchanged) |
  | `object-kanban` with no `limit`: the board's `$top` | 100 | 100 (unchanged) |
  
  What changed underneath:
  
  - **`@object-ui/plugin-grid`.** `ObjectGrid` falls back to the spec's display
    default on every page it shows, with no local number behind it: if a future
    spec stops declaring the default, the module throws at load instead of
    inventing one. The old "server window" constant is renamed
    `DEFAULT_FETCH_BATCH_SIZE` and keeps its value. Since grouping moved to the
    server, it is read only when the grid groups a window of rows in the browser
    because the server does not group it (a grouping key the principal may not
    read), and never as a page size. The grouped view's rows-per-page selector
    also lists the size in force when it is not one of its fixed steps.
  - **`@object-ui/plugin-list`.** `ListView` splits its undeclared fallback by
    whether the view pages. The grid view, which it pages on the server, falls
    back to the spec's display default. Every other view falls back to a fetch
    batch of 100, the value it had. A declared `pagination.pageSize` sizes the
    window on every view, as before. With no declared size, switching between the
    grid view and an unpaged view now changes the window, so the list fetches
    again: one request, whose `$top` is the fetch batch. That qualifies the
    objectui#10512 note in this same release, which says a switch into a dataset
    chart with no user filter set issues no new request: it still holds when a
    page size is declared. A refused page size still warns, and the warning names
    the fallback that view actually used.
  - **`@object-ui/plugin-kanban`.** The board's default `limit` is renamed from
    `DEFAULT_KANBAN_LIMIT` to `DEFAULT_KANBAN_FETCH_BATCH_SIZE` and stays 100. Its
    diagnostic for a refused `limit` now calls it the board's fetch batch.
  
  The display default follows the `@objectstack/spec` a host installs. A host
  that resolves an older spec gets that spec's default, on every surface alike.
  
  Released as `minor`, not `major`: this repository keeps its major aligned with
  `@objectstack/spec`, so the behaviour change is spelled out here instead.
- e2e8e68: **Behaviour change:** the spec's view-level `map` block on a list view is now read at
  runtime. `ListMapConfigSchema` (objectstack#9340) has been authorable and validated since
  the `@objectstack/spec` 17.1.0 pin — it flows into this repo's own `ListViewSchema` by
  reference — but nothing consumed it: `ListView`'s `case 'map'` forwarded only the legacy
  `schema.options.map` bag, so declaring `map: { titleField: 'title', locationField:
  'location' }` on a view changed nothing and marker titles fell back to the renderer's
  placeholder.
  
  The block now reaches `plugin-map` and drives every one of its seven reads — coordinate
  extraction, marker title and description, and the initial camera. Precedence follows the
  convention the sibling visualization blocks in the same file already set: the view-level
  block wins over `options.map`, per key, exactly as `kanban` / `calendar` / `gallery` /
  `timeline` / `gantt` each merge their spec config over the legacy bag. Both sources go
  through the existing objectui#5177 key whitelist, and the branch still emits the flat
  form, so `getMapConfig`'s objectui#5018 precedence rule ("neither flattener emits a `map`
  key at all") stays true.
  
  The visualization switcher had the same gap with a sharper consequence: the capability
  gate that decides which visualizations are offered also read `options.map` alone, so a
  view binding its coordinates in the spec block was filtered out of its own
  `appearance.allowedVisualizations` and fell back to `['grid']`. The gate now asks the same
  merged config the render seam forwards, so the two cannot disagree — including for a
  binding split across the two sources.
  
  `InterfaceListPage` (ADR-0047 interface pages) forwards the referenced view's `map` block
  for the same reason. It is passed alongside the auto-derived `options.map` rather than
  replacing it, so a partial authored block — `map: { titleField: 'title' }` — keeps the
  derived coordinate binding instead of dropping it.
  
  No defaults are introduced for `zoom` / `center`: an undeclared camera stays undeclared,
  so the fit-to-queried-records behaviour ruled in objectui#5000 is unchanged.
- ca39427: Derive `ViewType` from `@objectstack/spec` instead of re-declaring it
  
  `ViewType` and its zod face `ViewTypeSchema` were hand-written eleven-arm copies of
  the spec's list-view type vocabulary. `@objectstack/spec@17.3.0` added `page` and
  neither followed, so every structure keyed on them stayed total over the copy and
  compiled green while being incomplete — including the one whose doc comment promises
  that "a kind added to the union fails the build HERE". A spec-valid `type: 'page'`
  view was left unresolved and fell back to a grid with no error, no warning and no
  console line, while the published validator accepted it.
  
  Both faces now derive from `@objectstack/spec/ui` `ListView['type']`, and the
  renderer-side structures derive from that in turn:
  
  - `@object-ui/core` exports `ListViewVisualization` and `isListViewVisualization` —
    the visualizations `ListView` draws, which deliberately exclude `page` for the same
    reason the spec's own `VisualizationType` does (a `type: 'page'` view mounts a
    published page through `pageName` rather than drawing records).
  - A spec-valid but undrawable kind still falls back to a grid, but now warns once
    instead of degrading identically to a typo.
  
  Widened surfaces: `ViewType` / `ViewTypeSchema` gain `page`; `UnifiedViewType` gains
  `tree` (it had drifted); the `list-view` SDUI registry offers `chart` and `tree`,
  which the renderer has drawn for releases.
  
  ⚠️ Consumers holding an exhaustive `switch` or a total `Record<ViewType, …>` will
  now fail to compile until they account for `page`. That failure is the point of the
  change — it is the guarantee that was silently lost.
  
  ⚠️ **Dated note, 2026-09-29 — `page` left the vocabulary again in this same release — objectui#11073.**
  Later in this release this repository began resolving `@objectstack/spec` 17.5.0, which removed `type: 'page'` from the list-view vocabulary (ADR-0049 enforce-or-remove). Because `ViewType` and `ViewTypeSchema` are derived from the spec, as this change made them, they no longer carry `page`. A `type: 'page'` view is refused by name at parse rather than being "spec-valid", and the one-time "cannot draw" warning has no kind left to explain. The rest of this change stands: the vocabulary still follows the spec, now in the narrowing direction.
- 2d36552: Pins `@objectstack/spec`, `@objectstack/client`, `@objectstack/formula` and `@objectstack/lint` to `17.1.0`, and adapts the two consumer surfaces the new build moves.
  
  The pin itself is a lockfile refresh — every manifest already declared `^17.0.0`, which admits `17.1.0`, so no dependency range changed. All four move together: a split resolution is what produced the dual-version spec graph that reddened `check:spec-symbols` in this repo's history.
  
  **A `icontains` filter now reaches the driver as a filter.** `icontains` is a canonical `VIEW_FILTER_OPERATORS` member as of `17.1.0`, so an author can declare it on a `ViewFilterRule` and the spec validates it — but `@object-ui/data-objectstack`'s alias table had no row for it, and an unmapped operator is how this adapter shipped an unfiltered query before (objectstack#3948). It is an identity row like `contains`: `icontains` is itself a member of `VALID_AST_OPERATORS`, so the spelling the author writes is the spelling the AST takes, and no case-sensitivity is translated away. Declared rather than left to the table's `?? op` fall-through, on the rule its own parity test states — the AST gate accepting a spelling is not the driver compiling it into a `WHERE` clause.
  
  The same operator reaches the list view's own bridge: `@object-ui/plugin-list`'s `mapOperator` gains an explicit `icontains` arm. The emitted spelling is identical to the input, but the arm is written out rather than left to the `default` passthrough — `icontains` is its own member of `VALID_AST_OPERATORS`, so a raw passthrough is accepted *today*, and depending on that coincidence is what the bridge's own parity test records as how it once stopped discriminating.
  
  `@object-ui/core` adds `onSuccess` to its spec key inventory, so an author writing the key `17.1.0` now declares is no longer warned that it is unknown. That is a diagnostic statement only — the four declared action surfaces still drop the key before it reaches the runner, which is tracked separately.
  
  **A stored view filtering case-insensitively still shows that operator when it is reopened.** `@object-ui/plugin-view`'s canonical-to-builder table is keyed by `ViewFilterOperator`, so `17.1.0` adding `icontains` failed to compile rather than letting the operator reach the FilterBuilder as a raw spelling its dropdown cannot select. It maps to the builder's `containsCaseInsensitive` — the id that authors the spec's `$icontains` — and deliberately not to `contains`, which would quietly rewrite a case-insensitive filter into a case-sensitive one the next time the view was saved.
  
  **The page-editor palette keeps one entry per renderer.** `17.1.0` retires `element:filter` from `PageComponentType` and adds `record:discussion`, leaving the member count at 34 either side — so the swap is invisible to any count-based reading. The stale `element:filter` exclusion is dropped, and `record:discussion` is excluded because it is the *same renderer* as the already-offered `record:chatter`, not because it is unauthorable. Nothing the palette offers changes.
  
  **The console eager-closure ceiling is re-baselined, by maintainer ruling.** The release is roughly 930 KB larger uncompressed and nearly all of it lands in `vendor-objectstack-*.js`, which put the closure past a ceiling that was deliberately sized to catch a 89 KiB regression — the gate refused the bump, correctly. Raising it was escalated rather than taken locally, because gate-strength policy had been ruled the maintainer's; the ruling on objectui#5531 authorised the raise. `MAX_EAGER_CLOSURE_GZIP_BYTES` and the `BASELINE` it is derived from move together in one commit, keeping headroom at 2.00% and below the 91,136-byte regression size the gate must still catch. The gate's *sensitivity* is untouched: a repeat of that regression from the new baseline still fails. No behaviour ships from this file — it is CI policy, recorded here because the version it governs is the one this changeset publishes.

### Patch Changes

- 0427036: On a `gantt` list view, the toolbar's Filter control and the `UserFilters` chips now
  narrow the chart (objectui#10037).
  
  Both controls were offered on a gantt view and changed nothing the user could see.
  `ListView`'s own fetch applies the authored filter, the toolbar's filter group and the
  chips together, but the gantt chart does not draw those rows: it queries for itself —
  its registered renderer takes only the node's `schema` — and the node it was handed
  carried the authored `filter` alone.
  
  The gantt node now carries the same effective filter `ListView`'s own fetch sends, so the
  chart's query honours both controls. The value keeps its identity while its content is
  unchanged, so re-rendering the list does not re-query the chart. The row ceiling from
  objectui#7210 is untouched.
- af243c1: On `tree` and `chart` list views, the toolbar's Filter control and the `UserFilters`
  chips now narrow the view, and on a `gantt` list view the toolbar's Search box now
  narrows the chart (objectui#10250).
  
  These three views run their own query instead of drawing the rows `ListView` fetched.
  The tree and chart nodes carried only the authored `filter`, and the gantt node carried
  no search term, so each control changed `ListView`'s own fetch and nothing on screen.
  
  - The `tree` node and the object-bound `chart` node now carry the same effective filter
    `ListView`'s own fetch sends, as the `gantt` node has since objectui#10037. The value
    keeps its identity while its content is unchanged, so re-rendering the list does not
    re-query the view.
  - `ObjectGanttSchema` declares two optional keys, `search` and `searchableFields`.
    `ObjectGantt` sends `search` as `$search` and, only alongside a term,
    `searchableFields` as `$searchFields` — the pair a list's own query sends. A `gantt`
    list view writes both from its toolbar Search box and the view's `searchableFields`.
  
  Unchanged: the toolbar state still does not reach the query of a `chart` view bound to a
  semantic `dataset`, and the toolbar Search box still does not reach the `tree` or `chart`
  query. objectui#10326 stops offering that Search box on `tree` and `chart` views.
- fb7f38b: fix(plugin-list): a list view whose every authored column is denied by field-level security still sends a `$select`
  
  `ListView`'s `$select` builder drops the authored columns the principal cannot read. When that left no column, it returned no projection, so the request carried no `$select` key and asked the server for every field of the object, the denied ones included. An emptied column list was read as "no restriction", the reading objectui#7215 fixed on `$expand` (objectui#10275).
  
  The builder now asks whether the author declared any column, not whether any column survived the permission gate. An authored list that field-level security empties projects to `id` plus the fields the builder already adds through its FLS-gated routes (the platform columns every object carries excepted, as before): the `$expand` roots, the view bindings (kanban, calendar, gallery, timeline and gantt fields), the grid's grouping fields, and the operands of the row predicates (conditional formatting; the `visible` / `disabled` predicates and `recordIdField` of the row actions, the bulk actions and the object's declared actions; the object's `userActions` overrides). A denied operand is not added back. That is the shape `ObjectGrid` and `RelatedList` (objectui#10186) send.
  
  Graded as defence in depth: ObjectStack's server strips denied fields from every returned row (`FieldMasker`), so nothing leaked from that backend. The projection matters for a backend that does not strip.
  
  Unchanged: a list with no authored `columns` (absent or an empty array) still sends no projection, a partially-denied list projects its surviving columns as before, and nothing is filtered before the permission answer has loaded.
  
  Behaviour to know about: on a backend that honours `$select`, a list whose every column is denied now receives rows carrying only the projected fields, as a list with one readable column already did.
- 59636b3: On `tree` and `chart` list views, the toolbar no longer offers Search (objectui#10326).
  
  Both views draw what they query for themselves, and neither query carries a search
  term: the tree's own `find` sends its filter, its row ceiling and its expansions, and
  the chart's queries, aggregate or dataset, take no term at all. A term typed there
  changed `ListView`'s own fetch, behind the record count and the export, and nothing
  the view drew.
  
  - The Search control is not rendered while a `tree` or `chart` view is on screen,
    whatever the chart is bound to. An authored `userActions.search: true` does not bring
    it back on those views. Grid, kanban, calendar, gallery, timeline, map and gantt views
    keep it as before.
  - A term that is already set, whether the host restored it at mount through
    `initialSearchTerm` or the user typed it on another view before switching, is not
    applied to `ListView`'s own fetch or export while a `tree` or `chart` view is on
    screen. The term is kept rather than cleared: switching back to a view that offers
    Search applies it again, and `onSearchChange` is not called for the switch.
- 5e0af5a: `ListView` no longer strands a server-paginated grid on a page a write has emptied. When a refetch comes back with zero rows past page 1 and the server's `total` says the last page is lower, the pager steps back to that last page and fetches it, showing a loading state in between. Before, bulk-deleting every row of the last page (or a concurrent delete) left the list on that page with the first-run "no records yet" empty state, although earlier pages still had records. A write that leaves the current page non-empty keeps the page, and an object with no records still shows the first-run empty state on page 1.
- 6d1e77c: On a `chart` list view bound to a semantic `dataset`, a user filter that is already set
  no longer narrows `ListView`'s own fetch (objectui#10512).
  
  The toolbar withholds the Filter builder and the `userFilters` chips on such a view
  (objectui#10327), but a filter group the host restored at mount through
  `initialFilters`, or a group or chip set on another view before switching, was still
  applied to `ListView`'s own fetch of the object's rows. That fetch still runs on the
  chart and feeds the record-count bar, so the count was narrowed by a filter nothing on
  screen showed or could clear.
  
  - While a dataset-bound chart is on screen, `ListView`'s fetch and its export apply
    the view's own `filter` only; the toolbar's filter group and the chips are not sent.
  - The held state is kept rather than cleared: switching back to a view that offers the
    controls applies the same group again, and `onFilterChange` is not called for the
    switch.
  - A chart bound to the list object, and every other view, apply the toolbar's filter
    group and the chips as before. A switch into a dataset chart with no user filter set
    issues no new request.
- dddbc27: fix(plugin-list): list filters label a lookup's values by the `displayField` the object definition declares (objectui#10545)
  
  Once a list view's object definition loads, the filter builder's candidates and
  the toolbar's lookup filter read each lookup field's display field off that
  definition. They read `display_field`, then `reference_field`, and never
  `displayField`, the only one of the three `@objectstack/spec`'s `FieldSchema`
  declares. So a spec-compliant lookup's display field never reached the value
  picker, which fell back to its default, `name`.
  
  Both now read `displayField`, and only it. This is the same single spelling
  `@object-ui/plugin-grid` reads off a definition. `FieldSchema` refuses the other
  two: `display_field` with a rename to `displayField`, and `reference_field` with
  a pointer to `referenceVia`.
  
  Behaviour change: a field definition that carries only the refused
  `display_field` no longer sets the picker's display field, and neither does one
  that carries only `reference_field`. The picker falls back to `name`. A stored
  definition served through the ObjectStack adapter still works, because that
  adapter folds `display_field` onto `displayField` when the schema is loaded.
  A definition that reaches the list any other way, such as a host `DataSource`
  or an `objectDef` passed straight to `UserFilters`, needs `displayField`.
  
  The two readers also stop reading `id_field` as the lookup's id column.
  `FieldSchema` declares no id column for a lookup and refuses both `id_field` and
  `idField`, so the picker now always keys a lookup by `id`, its default. A
  definition that carried `id_field` used to make the picker match and emit that
  column's values instead.
  
  Also (objectui#10547): before a list view's object definition loads, the filter
  builder's candidates come from the view's declared `columns`, and that fallback
  no longer reads `options` off a list column. `ListColumnSchema` refuses the key
  with `unrecognized_keys`, so a spec-compliant view never carries it. A select
  field's options now reach the filter builder only from the object definition,
  once it loads, which is where they already came from after the load.
- 4a3d500: `list-view` re-reads its rows when the data-invalidation bus (`notifyDataChanged` from `@object-ui/react`) reports a change to the object it queries (objectui#10572). A write that bypasses the data source — a page action over raw HTTP, a flow, a server action — fires no `onMutation`, so a list on a page used to show it only when the whole page was remounted. The re-read keeps the list mounted; rows a host hands the list inline are still the host's to refresh.
- 9fbbb17: BREAKING (`@object-ui/components`): `RefreshIndicator`'s `ariaLabel` prop is now required and has no default. It used to default to the English literal "Refreshing", so the progress bar on every view that passed no name was announced in English to screen-reader users in every locale (objectui#10580). A `RefreshIndicator` rendered without `ariaLabel` now fails to type-check.
  
  (The bump is `minor` by this repo's release model: objectui's major follows the `@objectstack` family major, and its own breaking changes ship as `minor` with the breaking semantics stated here.)
  
  Migration: pass the bar's accessible name from your own translation layer, for example `ariaLabel={t('grid.refreshing')}`. The component renders the string you pass as the bar's `aria-label` and does not translate it.
  
  `ObjectGrid`, `ListView`, `ObjectChart` and `ObjectDataTable` now name their refresh bar in the active locale. The grid and the list read the `grid.refreshing` and `list.refreshing` keys their pull-to-refresh text already uses. The chart reads `chart.refreshing` and the dashboard data table reads `dashboard.refreshing`, both with no English literal behind them, so a host that renders either one with no i18next instance at all gets the key itself as the bar's name.
  
  `@object-ui/i18n`: new keys `chart.refreshing` and `dashboard.refreshing` in every built-in locale pack.
- 0c3f70a: A directly authored `object-grid` or `list-view` node resolves the spec's context tokens in its own filter (objectui#10607).
  
  `filter: [['owner', '=', '{current_user_id}']]` on an `object-grid` or `list-view` node authored
  straight into a page, not reached through `object-view`, went out on `$filter` as the literal
  token: neither package called `@object-ui/core`'s `resolveFilterPlaceholders`. Each now resolves
  the node's own filter once through that shared resolver, with the session scope the host provides
  through `useFilterScope` (the console shell mounts `FilterScopeProvider` from the signed-in user
  and the active organization). On `object-grid` that is `filter` and its deprecated alias
  `defaultFilters`: the resolved `filter` feeds the grid's query and its server-side export, and the
  resolved alias feeds the query when `filter` is absent. On
  `list-view` it is `filter`, and the resolved value feeds the list's query, the child view it
  renders, the self-querying views (gantt, tree, chart), the export and the empty-state copy.
  `object-view` has done this since objectui#10506; these two nodes, authored directly, had not.
  
  The relative-date macros (`{today}`, `{current_quarter_start}`, …) resolve in the same call, in
  the browser's local time, as on the other surfaces that call the resolver. Where they used to
  reach a backend that resolves them itself, as the ObjectStack server does in the tenant's
  configured `localization.timezone` (UTC by default), a browser whose local day differs from the
  server's day can now get a different day.
  
  A token the scope cannot resolve is left as written and the resolver warns once, which is the
  resolver's own rule, so the filter is never widened.
  
  The resolved value is held against its inputs: the authored filter, compared by structure, and the
  scope's three members (`currentUserId`, `currentOrgId`, `onUnresolved`), each compared on its own.
  A re-render that changes none of them does not refetch, including one that rebuilds an equal
  filter inline; a new signed-in user refetches with the new id. Date macros are therefore resolved
  once and held until the scope or the authored filter changes, and a refetch for another reason
  reuses the held value. `object-view` already hands these nodes a filter it has resolved
  (objectui#10506); resolving that value again changes nothing, because a resolved id or date no
  longer matches the placeholder pattern.
  
  On `object-grid`, the load effect now also refetches when the resolved `defaultFilters` changes (a
  new signed-in user, or an in-place edit of the alias). It read that alias without keying on it
  before.
- 02e6d36: Five more page blocks re-read when the data-invalidation bus (`notifyDataChanged` from `@object-ui/react`) reports a write to the object they read (objectui#10623). These blocks read neither `onMutation` nor the bus, so any write — through the data source or past it (a page action over raw HTTP, a flow, a server action) — showed only when something remounted them. Each fetch effect now names the `useDataInvalidation` nonce for its object; an unscoped change (`'*'`) matches too, and a change to another object does not.
  
  - `@object-ui/plugin-timeline`: `object-timeline` re-reads its rows; a canvas that already shows rows stays mounted while the re-read runs.
  - `@object-ui/plugin-list`: `object-gallery` re-reads its cards; collapsed groups stay collapsed.
  - `@object-ui/plugin-map`: `object-map` re-reads the markers it is showing without its loading placeholder, so the map stays mounted and the camera stays where the user left it. If that re-read fails, the last markers stay on the map and the failure is logged to the console, as `ObjectGantt`'s background refresh does. A changed query still shows the placeholder and re-fits the camera, even when a bus event arrives with it. Two older faults in the same fetch are fixed as well: a slow earlier answer can no longer overwrite a newer one, and a load that succeeds now takes the map off an earlier error screen.
  - `@object-ui/components`: `element:number` re-reads its aggregate and `element:repeater` its rows.
  
  Rows a host hands these blocks (`data`, `bind`, authored `items`, an inline `value` set) are still the host's to refresh; only the blocks' own queries follow the bus.
- 12809a5: `ListView` hands its grid the object's field types together with the rows, so the grid draws a `password` / `secret` column masked from its first paint (objectui#10657, which folded objectui#10706).
  
  `ListView` fetches the rows and hands them to `object-grid` as `data`, and those rows
  painted before the grid's own read of the object definition settled. In that window an
  untyped column over a `password` / `secret` field had no type: it drew the raw value, and
  since `object-grid` now withholds such a column instead, it would draw the mask for every
  untyped column until the read lands. `ListView` reads the object definition before it
  fetches the rows, so it now passes the definition's fields to the grid as `objectFields`
  with them, and the grid has no window at all. Only the grid view is handed it. When the
  definition could not be read, nothing is passed and the grid withholds on its own.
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
- c610990: A directly authored `object-gallery` node now resolves the spec's context tokens in its own `filter` (objectui#10666). With `filter: [['owner', '=', '{current_user_id}']]` the gallery used to send the literal token on `$filter`; it now sends the signed-in user's id, and `{current_org_id}` resolves to the active organization. The filter goes through `@object-ui/core`'s shared `resolveFilterPlaceholders`, against the scope `FilterScopeProvider` supplies, the same call `list-view` and `object-grid` have made since objectui#10607. The resolved value is held and compared by structure, so re-rendering with an equal filter issues no extra query, and a change of signed-in user queries again. A filter without placeholders reaches the query unchanged. A gallery rendered as a `list-view` child was already handed a resolved filter, and nothing changes for it.
  
  Date macros such as `{today}` in a directly authored gallery's filter are now resolved in the browser's local time, as they already are for `list-view`, `object-grid` and `object-view`. Before this change they reached the server as literals, and the server resolved them in the tenant's time zone.
- be0ad00: `list-view` re-reads its rows when a `conditionalFormatting` rule, a row action def or a bulk action def adds a field its predicates read (objectui#10689).
  
  The list puts each predicate operand of those three into `$select`, but its fetch effect did not re-run when any of them changed. So a rule added to a mounted list never had its field fetched, and the rule never matched. The effect now keys on the operand names by content, so an equal value in a new array, or a change the query cannot see such as a rule's colour, does not re-read.
- 256b4c9: A filter refused as malformed (`INVALID_FILTER`) no longer throws out of render or out of a click
  handler at the sites that merge filters there. That holds whether this layer's filter converter
  refused it or, at the drill seam, the spec's own `parseFilterAST`. Each site now surfaces the
  refusal the way its siblings already do (objectui#10789). The filter stays **refused**: nothing
  that was refused is accepted, and no site falls back to "no filter".
  
  - **`ElementDataSourceGate` / `useElementDataSource`** (`@object-ui/react`): the gate's merge of
    the component's `filter` with the composed binding, and the merge of a saved view's filter
    with the binding's own, lowered through the throwing converter inside render. A refused
    filter from either now makes the binding `missing` with a new optional `filterRefusal` on the
    result (`error` carries its message). The gate then draws, in place of the block, the
    malformed-filter notice the wrapped blocks draw: `view.malformedFilter`, naming the refused
    operator or field. `element:record_picker`, which reads the same hook, shows its
    configuration-error panel with the refusal.
  - **`PeoplePicker` / `RecordPickerDialog`** (`@object-ui/fields`): the recents merge and the
    dialog's `mergedFilter` lower through `toFilterNodeSafely`; a refusal is shown in the picker's
    existing error state and no query runs without the filter.
  - **Drill-downs** (`ObjectChart`, `ObjectPivotTable`, `DatasetWidget`, `DatasetReportRenderer`):
    a widget or report filter refused at the drill seam made the drill click throw. The converter
    refuses some (a spec `$not`, say). The spec's `parseFilterAST` refuses others, such as a scalar
    on a list operator in either dialect: `[['stage', 'in', 'won']]` or `{ stage: { $in: 'won' } }`.
    The drill is now not opened or emitted (never with the scope dropped), and the refusal is logged
    with `console.warn`, naming the operator. `composeDrillFilter` (`@object-ui/core`) now throws
    one refusal type: the spec's `INVALID_FILTER` error is re-raised as a `FilterOperatorError` with
    its message and the same `INVALID_FILTER` / 400 envelope, and any other error passes through
    unchanged.
  - **`ListView` export** (`@object-ui/plugin-list`): the server export builds its filter inside
    its `try`, so a refusal is named in the export menu instead of escaping the click.
  - **`convertFiltersToAST`** (`@object-ui/core`): an `$or` member that is the TRUE identity no
    longer stops the members after it from being read. `{ $or: [{}, { a: {} }] }` is now refused
    like `{ $or: [{ a: {} }, {}] }` already was, instead of answering TRUE (every row); a TRUE
    disjunct beside members that lower still absorbs its `$or`.
- d0ae5d0: fix(plugin-list,plugin-grid): a grouped list view under a toolbar search groups on the server, and each group counts all its matching rows
  
  A grouped list view whose data source answers the group header query hands
  the grid its own fetch, so the groups and their counts come from the server.
  A toolbar search used to take that back: the list view fetched one page of
  searched rows and the grid grouped that page in the browser, so once the
  matches outnumbered the page a group's count was the page's slice of it, and
  a group whose matches all fell past the page was missing.
  
  The list view now hands the grid its toolbar term (the grid's `search` prop)
  and the view's `searchableFields`, and the grid sends them on the group header
  query and on every group's row query. A searched grouped list view shows only
  the groups that hold matching rows, each counting all its matches, and
  clearing the search restores the unsearched groups.
  
  `ObjectGrid` now reads a host's `search` whenever one is passed, not only
  under host-driven paging: the host then owns the term, and the grid's own
  queries carry it. Turning grouping back on no longer asks for, or briefly
  shows, the groups of the query the grid held when it last grouped (a cleared
  search, or an old filter or sort). `@object-ui/plugin-grid` now declares
  `@objectstack/spec` `^17.5.0`, the release whose group header query takes a
  search.
- ae582b7: A number field's authored `useGrouping` now decides whether its value renders with thousands
  separators (objectui#11026). This is the renderer half of `FieldSchema.useGrouping`, the
  digit-grouping hint `@objectstack/spec` declares on a field.
  
  **What an author now controls.** Write `useGrouping` on a `number` field:
  
  - `useGrouping: false` renders the value with no separators, whatever its `scale`: a
    `scale: 2` code field reads `12345.50`, not `12,345.50`.
  - `useGrouping: true` groups it, even at `scale: 0`: a scale-0 headcount reads `2,026`, not
    `2026`. An authored `true` reaches `Intl.NumberFormat` as `useGrouping: true`, which means
    "always". So in a locale that leaves a four-digit number alone by default (es-ES, pl-PL),
    `1234` renders `1.234` / `1 234`.
  - Leave it out and nothing changes: a declared `scale: 0` still reads as an ordinal and renders
    ungrouped (a year reads `2026`), and any other number is grouped the locale's way.
  
  Before this change nothing in the console read the key, so the only way to drop the separators
  was `scale: 0`, and there was no way to keep them on a scale-0 count.
  
  **Where it applies.** List and grid cells, record detail sections and highlights, the record
  quick-look panel, related-record tables and gallery cards. Each of these builds a cell's field
  from the object's field definition key by key, and each now copies `useGrouping` next to
  `scale`. Kanban cards and the grid's auto-generated columns hand the cell the whole field
  definition, so they follow it too. The form's number input and the dashboard's record table
  read neither `scale` nor `useGrouping` for grouping, and are unchanged.
  
  **API (additive).**
  
  - `@object-ui/core`: `DisplayNumberFormatOptions` gains `useGrouping?: boolean`, and
    `shouldGroupDisplayNumber` takes it as an optional third parameter. An authored boolean
    answers first; with it unset, the existing `scale`/`currency` rules decide as before.
    `@object-ui/i18n` re-exports both names, so the same options reach it too.
  - `@object-ui/types`: `NumberFieldMetadata` declares `useGrouping`, typed from the spec's
    `FieldSchema.useGrouping`.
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
- 81f8498: objectui now resolves `@objectstack/*` 17.5.0 and `zod` 4.6.5, and follows every contract move that release makes (objectui#11073). `@objectstack/spec` 17.5.0 and `@objectstack/core` 17.5.0 require `zod ^4.6.1`, so objectui's own `zod` resolves to the same 4.6.5: two zod minors do not type-check against each other.
  
  ⚠️ Breaking in places, marked `minor` under this repo's version-alignment rule (a `major` in the fixed group would move all of it off the `@objectstack` major). Every narrowing below is the spec's own, and already reaches any consumer that resolves `@objectstack/spec ^17.5`.
  
  - `@object-ui/types`: declares `@objectstack/spec ^17.5.0` and `zod ^4.6.1`. A named list view's `pageName` and `tabs` are retired, as the spec retired them: typed `never` and refused by name at parse. `DashboardWidgetSchema` attaches the spec's two new checks (`checkDashboardWidgetStageOrder`, `checkDashboardWidgetMetricMeasureArity`), so a widget the spec refuses is refused here too. Where a strict object is an arm of a plain union, its unknown-key refusal is terminal again (the spec's own mechanism, needed under zod 4.6): the union answers with every arm instead of the one that failed only on unknown keys. That changes the error shape, never the verdict (measured on every objectui union). Two by-name named-view checks that can no longer run are retired; the spec's refusal answers those documents.
  - `@object-ui/core`: declares `@objectstack/spec ^17.5.0`. `page` leaves the list-view kinds the normalizer knows, as the spec removed `type: 'page'`. `isRefusedTextComparand` and `textComparandRefusalReason` are re-exported from `@objectstack/spec/data`, whose copies are byte-identical. `SPEC_ACTION_KEYS` lists `execution`, which `ActionSchema` now declares.
  - `@object-ui/data-objectstack`: declares `@objectstack/spec ^17.5.0`, up from `^17.4.0`. Its bundle carries `@object-ui/core`'s filter converter, which now takes `isRefusedTextComparand` and `textComparandRefusalReason` from `@objectstack/spec/data`. `@objectstack/spec` 17.4.0 exports neither, so the old range admitted a spec under which the shipped module names exports that are not there (objectui#5793's floor gate). Nothing moves at runtime in this repository, because the lockfile already resolves 17.5.0. `patch`, as the floor raise of objectui#10864 was.
  - `@object-ui/fields`: the percent and number `scale` clamp is gone, at the sunset its own test named. The spec now refuses a `scale` above 100 at the declaration, so the width a formatter cannot render no longer arrives, and every face passes the declared width through as it did before the clamp.
  - `@object-ui/components`: two module-local prop interfaces of the action renderers are renamed (`ActionButtonRendererProps`, `ActionIconRendererProps`), because the spec now exports the old names for its authored props. Neither is reachable through the package's exports map; only the shipped per-file declarations change.
  - `@object-ui/plugin-list`: the README's view-type example no longer lists the retired `page` kind.
  - `@object-ui/app-shell`: the flow designer follows 17.5.0 (maintainer ruling on objectui#11088, decision 2). A new `wait` node is seeded `waitEventConfig: { eventType: 'timer', timerDuration: 'PT1H' }`, because the spec now refuses a timer wait with no duration; the inspector shows the Duration at once and it can be changed. The decision form offers the spec's new `mode` (exclusive or inclusive), with no default declared because the spec applies none. The screen form's `mode` states `create` again, because the spec now applies that default. `minor` because the decision form gains a control.
  - `@object-ui/app-shell`: declares `@objectstack/spec ^17.5.0`, up from `^17.4.0`, and `zod ^4.6.1`, up from `^4.4.3`. The designer now states 17.5.0 behaviour. The screen form's declared `create` default equals a default the spec applies only since 17.5.0, and objectui#9109 requires the two to be equal, so a range that admitted 17.4.0 claimed more than the designer holds to. The resolved versions do not move.
  - `@object-ui/console`: the bundle inlines the 17.5.0 packages, so its client-side validation answers as the published 17.5.0 contract does. The flow preview sample's script nodes use the 17.5.0 script contract. The eager-closure budget is re-baselined for the release's growth, under the maintainer ruling on objectui#11088 (decision 1).
- b24f93a: A page now renders the accessible name an author declares in its `aria` bag, and the list view and the `record:*` blocks read the same bag through the one shared reader (objectui#11083).
  
  **The page root (a fix).** The spec's `PageSchema` declares `aria` as `AriaPropsSchema`, and `PageNodeSchema` mirrors it. The page renderer passed its wrapper only DOM attributes, so the `aria` object was dropped and `{ type: 'page', aria: { ariaLabel: 'Orders' } }` rendered no `aria-label` anywhere. The page's root element now carries:
  
  - `aria-label` from `ariaLabel`. A locale map (`{ en: 'Orders', 'zh-CN': '订单' }`) gives the entry for the display locale (`useDisplayLocale()`);
  - `aria-describedby` from `ariaDescribedBy`;
  - `role` from `role`.
  
  The page adds no default role, and a page that declares no `aria` renders the same DOM as before. The flat `ariaLabel` on the page node still reaches the root as before; when both spellings name the same attribute, the nested `aria` bag wins.
  
  **The list view and the `record:*` blocks (no visible change).** `ListView`'s list region and the `record:*` blocks' `useRecordAriaProps` used to map the nested bag themselves. Both now go through `resolveInlineAriaProps` from `@object-ui/react`, the reader the `element:*` blocks use, and keep only their own defaults: the list region's `region` role, and each block's default role, default name and the report of the refused `aria.label` spelling. One difference: an authored empty `role: ''` on a list view used to render an empty `role` attribute, and now falls back to `region`. The list view still reads `aria.live`, which objectui's `ListViewSchema` declares on top of the spec's bag.
- 6158e4c: An `object-grid` publishes `description` and `emptyState` now that `@objectstack/spec` 17.6.0
  declares them on its `object-grid` row, and `emptyState.title` / `.message` take an inline
  locale map on both the grid and the list view (objectui#11227).
  
  **`@object-ui/plugin-grid` (feature and fix).**
  
  - `description` and `emptyState` are in the grid's declared inputs, so the designer panel, the
    component manifest and the generated `sdui-intrinsics.d.ts` offer them, and the SDUI parser
    no longer reports an authored `emptyState` as `unknown-prop`. `description` declares both
    arms of the `I18nLabel` union, so a locale map on it is not a `type-mismatch`.
  - `emptyState.title` and `emptyState.message` are resolved against the display locale, as
    `label` and `description` are. Before, a locale map on either reached the empty-state
    component as an object, and the grid failed to render. A map with no usable entry keeps
    that member's default: the table's "No results found" heading, and no message line.
  - `keyboardNavigation`, the row's third 17.6.0 key, is not published. The spec marks it
    `[EXPERIMENTAL — not enforced]`, and nothing in the grid reads it yet.
  
  **`@object-ui/plugin-list` (fix).** A list view's authored `emptyState.title` and
  `emptyState.message` are resolved against the display locale. Before, a locale map on either
  was treated as absent, and the empty state drew the default copy in every locale. A plain
  string is drawn as before.
  
  **`@object-ui/types` (breaking for a reader of the text members, hence `minor`).**
  
  - `ObjectGridSchema.emptyState` is the spec's `EmptyState`, and the Zod twin takes the spec's
    `EmptyStateSchema` by reference. `title` and `message` are `string | I18nLabel`, `icon` stays
    a string, and an unknown member is still refused by name. A locale map on `title` or
    `message` now parses, and a value that is neither a string nor a map is refused at that
    member.
  - `NamedListView.emptyState` is `ListViewSchema['emptyState']`, the same spec type.
  - TypeScript code that reads `emptyState.title` or `.message` as a `string` no longer
    type-checks. Resolve the value first, for example with `resolveI18nLabel` from
    `@objectstack/spec/ui`.
  
  **Correction, 2026-10-03 (objectui#11068, the `keyboardNavigation` build).** The bullet above
  that says `keyboardNavigation` "is not published" and that "nothing in the grid reads it yet" is
  superseded. The grid honours the key, with arrow-key cell navigation that is on by default when
  the grid renders editable, and it is in the grid's declared inputs, so the designer panel, the
  component manifest and the generated `sdui-intrinsics.d.ts` offer it
  (`.changeset/11068-keyboard-navigation.md`).
- 4a1adb7: The list view's record-count bar reads the right noun form in every language at every count (objectui#11445): it passes `count` to the `list.recordCount` count family instead of choosing `list.recordCountOne` on `=== 1`, so Russian reads `2 записи` and Arabic uses its dual at 2. `LIST_DEFAULT_TRANSLATIONS` carries the family's `_one` / `_other` rows.
- f560ded: The gallery card's field bag now carries the field's `max`, the storage
  statement the percent cell reads through the spec's `percentScaleOf`
  (objectui#11475). Without it, a whole-stored `50` (`max: 100`) would read
  `5000%` on a card beside `50%` in the grid.
- 9801765: The selection bar's built-in **Delete** now honours `userActions.delete.visibleWhen`
  per selected record (objectui#4420). It used to read that key as a bare boolean — the
  object-level verdict only — so ticking a record the author's predicate excludes still
  offered the red Delete, and pressing it deleted the record the predicate was written to
  protect. The row kebab on the same screen hid its Delete correctly, so one declared key
  meant two different things on two surfaces.
  
  Ruled by the maintainer on 2026-08-17 (behaviour 1 of the card's three): **filter the
  operation and report the skipped**. The bar evaluates the predicate once per selected
  record, the delete runs over the allowed subset, and the excluded records are reported
  rather than silently dropped. The button itself is never hidden or disabled by the
  predicate — a mixed selection is not punished for one stray tick — and a selection where
  every row is excluded is a legible refusal rather than an unexplained absence.
  
  - `@object-ui/core` gains `partitionRowsByPredicate`, the set-shaped counterpart of
    `evalRowPredicate`: the fail-closed per-record fold a bulk gate needs, written once.
    A bulk gate evaluates N records in a loop, which is why it can never be a hook.
  - `@object-ui/plugin-grid`'s bulk bar routes an excluded selection through
    `BulkActionDialog`, whose existing `bulk-skipped-notice` slot reports the skipped
    count; a selection with nothing excluded keeps the consumer's own delete flow
    untouched. `resolveRowCrudAffordances` now also returns `objectDeletePredicates` —
    the bulk half of the same predicates, gated on the object verdict rather than on the
    row `onDelete` wiring. The dialog declines to run over zero records.
  - `@object-ui/plugin-list`'s non-grid bulk bar (kanban / calendar / gallery / …) filters
    the built-in `delete` to the eligible subset and states the skipped count inline.
  
  Custom bulk action ids are untouched: they route through the action runner carrying
  their own gates. This is a UI affordance — server enforcement was never the leak.
- 41b7ce3: **View configuration is explicitly org-wide, and its write path is now gated (objectstack#7494's
  ruling, maintainer 2026-08-12).** The `sort` / `hiddenFields` / `columnState` / `rowHeight` that a
  list toolbar persists were never per-user: they are one shared row on the view, so an ordinary user
  dragging a column or cycling density was re-styling that view for the entire organization. Nothing
  in the console said so, and nothing stopped it. A per-user scope stays parked (objectstack#7611,
  v18) and is deliberately not built here — which is precisely why the write has to be gated rather
  than narrowed: there is no second, private store for it to fall back to.
  
  `ObjectStackAdapter.updateViewConfig` now refuses when the session's **reported** ADR-0066 capability
  set does not contain `manage_metadata`, throwing the new `ViewConfigPermissionDeniedError`
  (`VIEW_CONFIG_PERMISSION_DENIED`, with `isViewConfigPermissionDeniedError` and the
  `VIEW_CONFIG_CAPABILITY` constant alongside it). The gate is the **first** statement in the method —
  before `connect()`, before the payload is assembled — so a refused call puts nothing on the wire.
  It is on the write rather than on the toolbar button on purpose: withholding the affordance would
  leave the method still accepting the call from anything else holding the adapter, whereas a gate on
  the write is inherited by every caller, present and future.
  
  `manage_metadata` is not a newly minted name. It is the capability this repo already treats as
  metadata-authoring authority — `HomePage`'s `AUTHORING_CAPABILITY`, the one the server itself
  refuses metadata writes without — and the gated write goes through `client.meta.saveItem`, the very
  same ADR-0005 metadata door, so this applies the authority the server is already applying instead of
  inventing a parallel one.
  
  **Unknown fails open, by doctrine.** A capability set that was never reported (a backend predating
  ADR-0066, or no permission provider mounted) is not a denial: the server enforces regardless, so a
  client-side refusal on missing data cannot protect anything and can only break a permitted user. A
  *reported* empty grant gates strictly. Hosts push the session's capabilities in with the new
  `setSystemCapabilities`; `ObjectView` wires it from `usePermissions()`.
  
  The refusal is also **said out loud**. `ObjectView`'s persist path previously swallowed every failure
  into `console.error`, which for a debounced toggle whose UI has already moved would have left the
  operator looking at a density they did not get; a denied write now raises a toast. And the "View
  settings" popover — where density and field visibility are actually changed — now states the scope
  before the operator acts: *"Grouping, color, density, and visible fields. Applies to everyone who
  uses this view."*, translated in all ten packs.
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
- b4393e5: The last three sort-axis consumers read the platform's per-column sortability signal instead
  of re-deriving it from the field's type (objectui#6108, inheriting objectstack#10235 ruling A
  through objectui#5729's landed contract). ListView's toolbar sort picker and both of
  RelatedList's sort entry points — the embedded table's column headers and the `data-list`
  sort-button row — now go through `isPlatformSortableField`, the same spelling the grid header
  adopted; their `UNMATERIALIZED_FIELD_TYPES` / `isUnmaterializedFieldType` re-derivations are
  deleted.
  
  The re-derivation was not wrong about `formula`: the platform computes its own projection from
  the same `@objectstack/spec` storage fact, which is why the drift went unnoticed across two
  cards. It parts company on everything the projection encodes as ABSENCE — an unknown name, a
  dotted path a caller can put in a related list's `columns`, an unprovisioned audit column —
  where a type read finds no field definition, answers "sortable", and offers a control the
  runtime meets with `400 INVALID_SORT`. It parts company again on any refusal that carries no
  `reason: virtual-type`, and it cannot follow the platform in the other direction either: a
  field the platform now DOES order by stays withheld forever on its type alone.
  
  Two behaviours are deliberately unchanged. The relational carve-out stays separate from the
  signal — the projection answers `sortable: true` for a `lookup` because the platform can order
  by the stored foreign key, while the UI withholds because that order means nothing beside a
  column of names — so a relational column does not get its sort back. And ListView's picker
  still lists a field the CURRENT sort already names, which is the only way to remove a sort the
  server refuses outright; that exception now covers platform-refused fields, not just formulas.
  
  A deployment that served no `sortability` key at all is a different case from "nothing is
  sortable": that branch keeps the type read as a compatibility floor, so behaviour on a backend
  older than objectstack#10235 (or an inline/mock data source) is byte-identical to before.
- bd2f56a: `ListView`'s toolbar sort picker no longer persists a sort the platform refuses to order by.
  
  The picker keeps a platform-refused field listed while the CURRENT sort names it
  (#6108). That exception is deliberate and stays: it is the only way a user can
  REMOVE a sort the server answers `400 INVALID_SORT` for — withholding the option
  unconditionally renders a blank row nobody can delete, and drops the sort silently
  on the next edit.
  
  What was wrong is that the picker rendered and emitted from the same array. Editing
  anything ELSE in that popover — adding a second sort key, resetting to the view's
  default — re-emitted the whole array with the refused entry still in it, and the
  host's `onSortChange` turned that into `persistViewPatch({ sort })`: a
  personalization PUT storing a refused column, written by a user who never touched
  that row. A view stored before the sortability signal existed therefore kept
  re-persisting its refused `$orderby` indefinitely.
  
  Every `onSortChange` this component emits — the builder, the column-header sort and
  "reset to default" — now crosses one boundary that drops what the served projection
  refuses, while `currentSort` keeps the array whole. So what the picker LISTS and
  what it PERSISTS are separate: the refused entry stays visible and removable,
  removing it persists the removal, and no write carries it. This is the separation
  #5729 already made at the grid seam (`ObjectGrid`'s `manualSort` /
  `manualOnSortChange` pair); the picker was the second door onto the same stored
  view state.
  
  Only under a served sortability projection (objectstack#10235 ruling A). `undefined`
  means NO SIGNAL SERVED — an older deployment, an inline/mock data source — not
  "nothing is sortable", and that branch is byte-identical in behaviour to before.
- babe956: `list-view` stops spelling "the author declared no columns" as an explicit empty
  projection (objectui#6598).
  
  A production `kind:'html'` page carried `<list-view objectName="opportunity">`
  with no `columns` and rendered the row count, the filter/group/sort toolbar and
  the index column — and **not one data column**, with no diagnostic anywhere.
  `ObjectGrid` derives default columns for exactly that case ("Default columns
  priority (when schema doesn't specify columns)"), and it never ran: the
  derivation is gated on `schema.fields` being ABSENT, `ListView` sent
  `fields: []`, and an empty array is truthy. `normalizeColumns` had already read
  the empty `columns` as unauthored, so the two keys disagreed about the same fact
  and the stricter reading won.
  
  `ListView` now asks whether the AUTHOR declared a projection — `columns` present
  and non-empty, after the legacy `fields` fold — and hands the child grid nothing
  at all when they did not, so the grid's own defaults apply.
  
  ⚠️ The predicate reads the authored value and never what survived filtering, and
  that distinction is load-bearing: when the author DID declare columns and the
  field gate removed every one of them, the empty projection is still sent.
  `ObjectGrid` re-applies FLS on its derived column path only, never on the
  explicit-columns path, so falling through to the derivation there would put
  fields on screen that the author never asked for and the principal may not read.
  
  Measured single-variable on the html tier: a bare
  `<object-grid objectName="opportunity" />` renders the object's default columns;
  the same object behind `<list-view>` rendered none. Pinned at the handoff
  (`ListView.unauthoredColumnProjection-6598.test.tsx`) and end to end over the
  real grid on a real html-kind page
  (`htmlTierListViewDefaultColumns-6598.test.tsx`).
  
  This is one half of the reported symptom. Which columns the defaults resolve to
  still depends on who owns the fetch — with a host like `ListView` fetching, the
  grid takes its inline-data branch and derives from the row payload's keys rather
  than from the object schema's policy (hidden and readonly system-managed fields
  dropped, `highlightFields` honoured). That precedence sits in
  `packages/plugin-grid` and is filed separately.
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
- 06b8c42: Re-key three more renderer effects onto the primitives they actually read,
  instead of the memoised object identity that produced them (objectui#6697 —
  the three census members from objectui#6592 that sit outside its
  `getDataConfig(schema)` family):
  
  - `RelatedList`'s collection fetch now depends on `defaultSortKey` /
    `filterKey` (the `JSON.stringify`-derived content strings the two memos are
    already keyed on) rather than on `defaultSortSpec` / `listFilterNode`.
  - `page:tabs`' related-count probe now depends on a serialised `probeKey`
    rather than on the `probeTargets` `Map`.
  - `ListView`'s data fetch now depends on the `expandFields` memo's own INPUTS
    — `schema.columns`, the alternate views' binding blocks and
    `objectDef?.fields`, all props and state a discard cannot move — rather than
    on the `expandFields` array the memo returns.
  
  `useMemo` carries no semantic guarantee — React is permitted to discard a memo
  cache and recompute even when its dependency array compares equal to the
  previous render — and all three factories return a FRESH value on every call
  (`normalizeSortSpec`/`toFilterNode` build a new array / a freshly lowered AST,
  the probe factory builds a new `Map`, `buildExpandFields` returns a new array
  in every branch). So each effect re-ran on a discard alone, with nothing an
  author or a caller controls having changed: an extra `dataSource.find` for the
  related collection, an extra `dataSource.find` for the list window, and a
  redundant re-probe of every tab's count. Keying on the primitives makes a
  cache discard a no-op and returns `useMemo` to being a pure optimisation.
  
  Severity is low and the fix is deliberately narrow: the observable was a
  redundant round trip, never incorrect data, so only the re-run condition
  moves — each effect body still reads the memoised value, and a genuine change
  still refetches exactly as before.
  
  The three take two routes on purpose — key on the nearest DISCARD-IMMUNE
  thing. `RelatedList`'s memos are keyed on exactly one primitive each, and
  `page:tabs`' probe memo is keyed on another MEMO's output (`items`), which is
  not discard-immune, so both take a content string. `ListView`'s memo is keyed
  on props and state, so it names those directly: a value key over
  `expandFields` would NOT have been content-equivalent there — `buildExpandFields`
  collapses the collected set down to the relation roots, while the effect body
  also builds `$select` from `schema.columns` and the view bindings — and it
  would have defeated objectui#4567's live-dependency pin, which ruled that
  "ListView's by-identity dependency is correct for a real column change" and
  put the identity stabilisation at the PRODUCER.
  
  One correction to the census card's account, measured while pinning it: for
  `page:tabs` the redundant probe costs nothing on the wire.
  `RelatedCountStore.fetch` returns the cached count as its first act and dedupes
  concurrent probes, so the extra work is the effect re-running, not an extra
  request.
- 4dfdcc3: `ListView` reads `exportOptions.streaming` without a cast (objectui#6956). The
  two `as any` reads — the `exportableFormats` server-availability check and
  `handleExport`'s server-eligibility gate — and the `'pdf'` in the bare-array
  fold's cast are gone: the `ListViewSchema` type now carries `streaming` and not
  `'pdf'`, because `@object-ui/types`' zod mirror binds the spec's `exportOptions`
  field by reference. No behaviour change: the same formats are offered,
  `streaming: false` still forces the client-side path, and the bare-array fold
  (`resolvedExportOptions`, a stored `['csv', 'xlsx']` folded to `{ formats }`)
  STAYS — nothing on the render path parses and `ObjectView` forwards a stored
  value verbatim, so the spec's parse-time lift never runs before this renderer
  and the fold is load-bearing rather than legacy. A `'pdf'` stored before the
  retirement still arrives as data and is still dropped from the export menu with
  the existing one-time warning.
- d1842ab: `DataEmptyState` now declares `role="status"` by default, so an empty result is
  distinguishable from a failed one on every surface that renders it
  (objectui#7132).
  
  This is the convergence half of the two rulings that landed as objectui#7063 and
  objectui#7064, both resting on objectstack#13848: uniform behaviour belongs to
  the platform, and per-surface compensation is the per-app tax being ruled
  against. Those two fixed their own surfaces deliberately and locally; this card
  measured whether the shared primitive should carry the property. It did not.
  
  **Measured, not assumed.** All the surfaces were rendered and their empty boxes
  read directly:
  
  | surface | `role` before |
  |---|---|
  | `DataEmptyState` bare default | *none* |
  | `plugin-list` empty list | *none* |
  | `plugin-list` load-error panel | *none* |
  | `plugin-detail` activity timelines | *none* |
  | `ui:empty` schema renderer | *none* |
  | `plugin-dashboard` `WidgetEmptyState` (#7063) | `status`, typed at the call site |
  | `plugin-kanban` empty board | `status`, typed at the call site |
  
  The sibling states in the same file had always declared themselves —
  `DataLoadingState` is `role="status"`, `DataErrorState` is `role="alert"` — and
  the empty state alone declared nothing. So the surfaces were not legitimately
  differing: the ones that wanted the property had each hand-typed the same line,
  and the ones that had not yet done so were silently missing it. That is one
  platform default, copied by hand, at package level.
  
  **It is a default, not a fixed attribute** — `role` is spread from props, so a
  call site keeps the last word. That is what makes this inert for the two ruled
  surfaces: both already pass `role="status"` explicitly and receive the identical
  attribute with or without it. Neither surface's behaviour changes.
  
  **One real defect fell out of the measurement.** `plugin-list` renders its load
  FAILURE through `DataEmptyState`, borrowing it for layout — so a 403 saying "You
  don't have access" and a young object saying "Nothing here yet" were the same
  node shape, with no role on either. That panel now declares `role="alert"`,
  which both fixes the pre-existing indistinguishability and stops the new default
  from announcing an outage as a routine status.
  
  Metric/KPI widgets are untouched: their carve-out (`rows.length === 0 &&
  !isMetric`) gates whether an empty state is rendered *at all*, upstream of this
  component, so a KPI still reads `0` rather than "no data".
- a6d8b8d: Fix: a grid grouped by a field it does not also show as a column no longer collapses
  every row into one `(empty)` group (objectui#7179).
  
  `$select` was built from the view's `columns` and nothing else, so a view declaring
  `grouping: { fields: [{ field: 'business_unit' }] }` on a field absent from its columns
  never asked the server for that field. It was `undefined` on every row by the time
  grouping ran, and the grouping label builder — correctly, for a genuinely empty value —
  answered `(empty)` for all of them. The result was one collapsible group holding every
  record, with no error, no warning and no empty state: a grid that looked like it grouped
  and did not, reading as "these records have no value for this field".
  
  The grouping fields are now unioned into the projection, at both places it is built —
  `ObjectGrid` when it fetches for itself, and `ListView` when it fetches and hands the
  rows down. Lookup grouping fields are unioned into `$expand` as well: a `select` that
  fetches a bare foreign key without populating it buckets by raw id instead of by name,
  which is a different wrong answer rather than a fix.
  
  Authors do not need to mirror a grouping field in `columns` any more. That was never
  required by `@objectstack/spec` — `grouping` is a sibling of `columns`, not a subset of
  it — and the neighbouring view kinds (kanban, gantt, timeline) already unioned their
  `groupByField` with no column needed. Refusing the configuration at author time was
  considered and rejected: it would make the grid the odd one out and reject working
  intent that the schema explicitly allows.
  
  The union is guarded, and the guard is as load-bearing as the fix. A `grouping.fields[]`
  entry carries a bare string that has never been through column validation, and some
  backends answer an unknown `$select` key with an empty result set rather than ignoring
  it. Unioned unguarded, a grouping field naming something the object does not declare
  would have turned this bug into a strictly worse one — no rows at all, equally silently.
  Grouping fields are therefore intersected with the object's declared fields and passed
  through the same field-level-security gate as columns and predicate operands before they
  reach the query.
- f626808: fix(app-shell,plugin-list): a list view's own `description` now reaches the screen
  
  A `description` authored on a per-list-view entry (`listViews.<viewName>.description`)
  was validated, built and served correctly, then silently never rendered. Two
  independent cuts, both fixed here:
  
  - **app-shell** — `ObjectView`'s `renderListView` relay copied ~46 keys off the
    active view onto the schema it hands `ListView` (`label`, `sort`, `filter`,
    `hiddenFields`, `inlineEdit`, `color`, `allowExport`, …) but had no rung for
    `description`, so the renderer could only ever see the object-level list's
    description and a per-view one was unreachable. It is relayed now, with the
    same two-rung shape as `label`. This is *not* the object's own
    `objectDef.description`, which stays the page header's subtitle.
  - **plugin-list** — `ListView` rendered `typeof description === 'string' ? … : ''`,
    a type test rather than a resolution. `ListViewSchema.description` is
    `I18nLabel`, so an inline locale map (`{ en, 'zh-CN' }`) — metadata the spec
    entitles an author to write — rendered a blank strip in every locale. It now
    resolves through the same shared helper the sibling `label` uses, and the
    visibility guard reads the resolved text, so a map with no usable entry drops
    the strip instead of reserving empty space for it.
  
  `appearance.showDescription: false` still suppresses the description in both arms.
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
- 5015fcf: A gantt list view no longer shows the record-count bar, because the bar describes a
  request that view does not draw (objectui#7210, half 1).
  
  `ListView` renders one record-count bar for every `viewType`: the row count, the
  "Showing first N records. More data may be available." warning that goes with its own
  `$top: pageSize` query, and a rows-per-page selector that re-issues that query. On grid,
  kanban, calendar, gallery, timeline and map the bar is accurate — those renderers draw
  the `data` `ListView` hands down.
  
  On `gantt` it is not. Measured, not inferred: the registered `object-gantt` renderer
  forwards no prop but `schema`, so the `data` prop never reaches the chart and
  `ObjectGantt` issues its own query — one that carries no `$top` at all. In a harness of
  18 rows with `pagination.pageSize: 6`, the chart drew all 18 while the bar under it read
  "6 records · Showing first 6 records. More data may be available." Because it is the
  only paging disclosure on the screen, a reader takes it as describing the chart; that
  reading already produced a wrong finding in an application repo, which cost a browser
  session to disprove. Authoring `pagination.pageSize` could not have fixed it either —
  the chart's request never carried a page size to begin with.
  
  Scoped to `gantt` alone. Every other surface keeps its bar unchanged, warning included;
  a kanban over the same result set still reports its page honestly.
  
  Not changed here, deliberately: the gantt's query still has no ceiling, and `ListView`
  still issues its own paged query for that view (its rows still drive the loading
  skeleton and load-error panel, `UserFilters`' option counts, and the client-side CSV /
  JSON export). Capping a non-grid view's fetch is an open maintainer decision — adding
  one would turn a complete schedule into a quietly truncated one — and this correction is
  right whichever way that lands.
- 67dadd6: FLS-gate the `$expand` projection at both build sites (objectui#7215).
  
  objectui#6898 closed field-level security on `$select`. `$expand` was left ungated at
  both projection sites — `ObjectGrid`'s own fetch and `ListView`'s `expandFields` memo —
  so a `lookup` / `master_detail` / `user` / `tree` field the current principal cannot
  read was still handed to the server for expansion. `$select` on a denied lookup asks for
  its bare foreign key; `$expand` on the same field asks the server to resolve it and
  return the related record, so the larger of the two disclosures was the ungated one.
  
  **Reproduced before it was fixed**, as failing tests at both sites, and the same leak
  reaches further on the `ListView` path: that builder's `$select` gate drops the denied
  column and then adds the expand roots back unconditionally, so the denied field walked
  back into `$select` as well. Gating the expansion closes both halves.
  
  **Grading, measured rather than assumed.** Against ObjectStack's own server this is
  defence-in-depth, exactly as objectui#6898 is: `plugin-security`'s
  `FieldMasker.maskRecord` deletes every unreadable key from each returned row, and
  objectql's expand path writes the resolved record back under that same key, so one
  statement removes the expanded object and the bare id alike; the expansion sub-read is
  itself gated (`__expandRead` takes the referenced object's full CRUD + RLS + FLS
  treatment). It is load-bearing for any backend that does not strip.
  
  **Nothing a permitted view did stops working.** The gate judges the OUTPUT of
  `buildExpandFields`, which is already a subset of the object's declared
  reference-bearing fields, so the "`checkField` answers false for an undeclared key"
  trap cannot be reached and derived / host-joined columns are untouched. An unanswered
  permission policy filters nothing. `buildExpandFields` itself is unchanged.
- ac257b3: FLS-gate the speculative half of `ListView`'s `$select` projection (objectui#7216).
  
  `ListView` builds `$select` from two populations and, until now, asked them different
  questions. The user-declared `columns` were passed through `perms.checkField(...)` by
  objectui#6898. Everything the builder adds ON TOP — the kanban / gantt / timeline /
  calendar / gallery field bindings, the timeline's auto-added `status` / `priority`
  badge fields, and the operands harvested from row-action and conditional-formatting
  predicates (objectui#3501) — went through `addSpeculative`, which intersected them
  against the object's declared fields and then added them unconditionally.
  
  The two gates it needed answer unrelated questions and neither substitutes for the
  other. The known-field gate keeps an **unknown** key out, because some backends answer
  an unknown `$select` key with an empty result set rather than ignoring it. The FLS gate
  keeps a **known but denied** key out, because sending it leaks the value at the server
  boundary even though the UI hides it. A field can be perfectly well-declared and still
  denied, and that was the case this path did not handle: a kanban grouped by a denied
  field, or a gantt bound to a denied date, still named it in the request.
  
  **Reproduced before it was fixed.** Eight of fourteen new pins fail on the unmodified
  tree, each reaching the denied field only through a view binding — a denied *column* has
  been dropped since objectui#6898, so a pin naming one would have proved nothing.
  
  The gate goes inside `addSpeculative` rather than at the five call sites, so every route
  into the speculative union is covered at once; gating call sites one at a time is how
  the asymmetry arose. It runs **after** the known-field intersection, the ordering
  objectui#7179 established: `checkField` answers false for an undeclared key, so asking
  it first would drop derived and computed bindings — and would be the reason they were
  dropped. The platform record columns (`created_at`, `owner_id`, the audit FKs) are
  carved out for the reason they already are elsewhere in this builder: every object
  carries them and none declares them, so no field policy mentions them and an FLS answer
  about them is always false. Without the carve-out a calendar bound to `created_at` would
  go blank for everybody.
  
  **Nothing a permitted view did stops working.** A permitted binding is still projected,
  an unanswered permission policy filters nothing, and the projection is rebuilt when the
  policy answers — pinned, because a gate that only runs before `/me/permissions` resolves
  is a dead gate that passes almost every test written for it.
  
  objectui#7179's `addGroupingField` wrapper is removed: its predicate was identical to
  the one now inside `addSpeculative`, and two spellings of one gate is the shape that
  lets them drift. That path keeps its behaviour and gains the FLS pin it never had.
- 2c878be: Honour a gantt view's authored `navigation` — forward it down the gantt
  view-schema path, and give the component a destination for the non-overlay
  modes (objectui#7334).
  
  **Leg 1, `@object-ui/plugin-list`.** `ObjectGantt` resolves
  `schema.navigation ?? { mode: 'drawer' }` and classifies four overlay modes
  (`drawer` / `modal` / `split` / `popover`). Nothing ever put `navigation` on the
  node it receives — `ListView`'s shared `baseProps` declares no such key and the
  `case 'gantt'` branch added only the data keys — so that fallback was the only
  branch ever taken. A gantt view authoring `navigation: { mode: 'page' }` (or
  `modal`, or `split`) opened a drawer instead, with no diagnostic. The key was
  already authorable and already read; this restores declared = enforced. No new
  authorable key is added.
  
  The key is forwarded on the `case 'gantt'` branch and deliberately **not** on
  the shared `baseProps`, because every other child view resolves this same
  question through the `onRowClick` that `baseProps` already carries:
  `ObjectGrid`, `ObjectGallery`, `ObjectKanban`, `ObjectMap`, `ObjectTimeline` and
  `ObjectTree` hand that callback to `useNavigationOverlay` unconditionally, and
  the hook gives an external `onRowClick` full priority over any `navigation` — so
  on `baseProps` the authored config would arrive there only to be outranked.
  `ObjectCalendar` is the one that would genuinely change behaviour: it mirrors
  gantt's `navIsOverlay ? undefined : onRowClick`, so an authored non-overlay mode
  would stop it suppressing the host handler. Gantt is the only branch where
  forwarding settles the question rather than splitting it, because its wrapper
  drops host props entirely (objectui#7210 / objectui#7222) and there is no
  `onRowClick` there to outrank anything.
  
  **Leg 2, `@object-ui/plugin-gantt`.** `ObjectGantt` now supplies its own
  `onNavigate`, so a click under an authored `page` or `new_window` actually
  reaches the record page. Leg 1 alone would have made `page` reachable and inert:
  `useNavigationOverlay`'s `page` branch calls `onNavigate` and returns with no
  fallback, this component supplied none, and its registration hands it no host
  `onRowClick` either — both carriers empty at once, turning an authored `page`
  from "a drawer opens, which is wrong" into "the click does nothing". The
  destination is the record-page href the component already computes for the
  drawer's full-page link, so the two cannot diverge; same-tab navigation uses the
  history plus `popstate` pair (matching `DashboardRenderer` and `PageHeader`),
  and `new_window` now opens the app-prefixed href rather than the hook's
  unprefixed fallback. No host prop is forwarded to the chart.
  
  A view that authors no `navigation` still gets **no** key and still opens its
  drawer, so the component's default is unchanged for every gantt in the product
  today; an authored `none` stays inert.
- 237e5b8: fix(plugin-list): stop re-issuing the identical records query on every visualization switch
  
  `ListView`'s fetch effect named `currentView` in its dependency list, so
  switching between Grid, Kanban, Calendar and the other visualizations re-ran it
  — but the query it builds never reads the current visualization. The only way a
  surface reaches the wire is the `$skip` of its window, and on page 1 that number
  is 0 for a flat grid and 0 for every other surface, so the re-issued request was
  byte-for-byte the one already on screen. A board reached through a view switch
  therefore cost two identical `GET /api/v1/data/<object>?top=…&select=…` round
  trips before its first paint.
  
  The effect is now keyed on the window itself (`fetchSkip`), and the two
  surface-shaped readings the fetch used to latch — the server total behind the
  grid's pager, and the row-cap banner's "…but the real total is known" half — are
  derived at render instead. Every re-fetch that changes the window is kept:
  turning the page still refetches, and leaving a paged grid from page 3 for a
  board that consumes the whole batch still refetches. What is gone is the
  round trip that changed nothing.
- d327b9c: FLS-gate the `$expand` projection at the seven remaining `buildExpandFields`
  call sites (objectui#7429).
  
  objectui#7215 / PR #7229 gated the two projection sites in its scope
  (`ObjectGrid`, `ListView`). objectui#7230 / PR #7428 gated four more
  (`ObjectCalendar`, `ObjectGantt`, `RecordDetailView`, `DetailView`). This
  closes the seven that were left: `ObjectKanban`, `ObjectTree`, `ObjectView`
  (the non-grid record-fetch effect), `ObjectMap`, `ObjectGallery`,
  `ObjectTimeline`, and the metadata-admin `PagePreview`'s record-binding fetch.
  
  **All seven pass no column list at all**, which makes every one of them the
  sharp shape: `buildExpandFields` reads an absent column list as "no column
  restriction" and falls back to **every declared relation on the object**,
  denied ones included. So each of these components asked the server to resolve
  the object's full relation set by default, not by configuration — the
  ordinary shape of each surface, not a corner of it.
  
  **`PagePreview` is the one site where the judged principal is not the page's
  eventual audience.** It calls the browser's own `fetch` with
  `credentials: 'include'` rather than `DataSource.find`, so it runs under
  whichever session is loading the Studio preview. Gating on that same session's
  `usePermissions()` is still the correct principal: it is exactly the request
  the browser is about to make, on its own credentials, regardless of who later
  opens the published page.
  
  **Reproduced before it was fixed**, as a failing test per site (and, for the
  two sites — `ObjectView`, `PagePreview` — where the gate was implemented
  before its test was run red, a reverse-verification: the gate was reverted,
  all four denial-and-set pins on each went red, and the two deferral/positive
  control pins stayed green, before the gate was restored).
  
  **Grading, measured rather than assumed** — the same reading objectui#6898,
  #7215 and #7230 recorded: against ObjectStack's own server this is
  defence-in-depth, not a live disclosure. `plugin-security`'s
  `FieldMasker.maskRecord` deletes every unreadable key from each returned row
  and objectql's expand path writes the resolved record back under that same
  key, so one statement removes the expanded object and the bare id alike; the
  expansion sub-read is itself gated (the referenced object's full CRUD + RLS +
  FLS treatment, objectstack#7626). It is load-bearing for any backend that does
  not strip, and the client-request side is real regardless.
  
  **Nothing a permitted view did stops working.** The gate judges each site's
  `buildExpandFields` OUTPUT, which contains only the object's declared
  reference-bearing fields, so the "`checkField` answers false for an
  undeclared key" trap cannot be reached. An unanswered permission policy
  filters nothing. `buildExpandFields` itself is unchanged.
  
  `@object-ui/permissions` is added to `dependencies` for `plugin-kanban`,
  `plugin-tree`, `plugin-map`, `plugin-timeline`, and `plugin-view` — the fifth
  one objectui#7429's own dependency count missed (it named four); `plugin-list`
  and `app-shell` already had it.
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
- fee1da5: `ListView` no longer reads relational keys off a list column while the object
  definition is still loading (objectui#7531).
  
  Until the definition arrives, the filter and sort candidates are built from the
  view's declared `columns`. That fallback used to read `reference_to` /
  `reference`, `display_field` / `reference_field` and `id_field` off each
  column. `ListColumnSchema` declares none of them in either casing, so a
  spec-compliant producer can never put one there, and the read only kept a
  second, undeclared route alive (AGENTS.md 0.1). The candidate now carries what
  a column declares; its relational target (`referenceTo`, `displayField`,
  `idField`) comes from the object definition once it loads, as it already did.
  
  Nothing changes for a spec-compliant view. A column that carried one of these
  keys anyway now gets the same pre-load candidate as a column without it: the
  filter's lookup value picker waits for the definition instead of taking the
  column's word for the target.
- 245c7b7: The list view's capability gate now resolves `chart` (objectui#7544).
  
  A `grid` list view that declared a complete `chart:` block and whitelisted
  `appearance.allowedVisualizations: ['grid', 'chart']` was never offered the Chart
  toggle. `availableViews` builds the resolvable set from each visualization's binding
  and intersects it with the whitelist (ADR-0047, whitelist ∩ resolvable); seven
  visualizations had a capability check there — kanban, gallery, calendar, timeline,
  gantt, map, tree — and `chart` had none, so the author's own whitelist was filtered
  down to nothing and the view fell back to `['grid']`. `chart` entered the offered set
  only through the "always allow switching back to the schema's own viewType" leg, i.e.
  only when the view was already `viewType: 'chart'`.
  
  Both halves were spec-legal and authorable the whole time: `chart` is a
  `VisualizationTypeSchema` switcher target and `chart:` is a list-view key
  (`ListChartConfigSchema`). Only the gate never asked. This is `map`'s objectui#5042 one
  visualization over, and is fixed the same way.
  
  **What now resolves.** A chart block that binds to names the author wrote: the ADR-0021
  shape (`dataset` plus at least one measure in `values`), or the legacy inline shape (a
  declared category — `xAxisField` / `categoryField` — together with a declared measure —
  `yAxisFields[0]` / `valueField`), in the view-level `chart` block or the legacy
  `options.chart` bag. A block that declares no binding stays unoffered: reaching the
  renderer with nothing declared lands on the legacy branch's invented `'name'` /
  `'value'` floor, and the switcher must not offer a route into it. That floor itself is
  unchanged here (objectui#7547).
  
  The gate and the `case 'chart'` render branch now read ONE resolver
  (`resolveListChartBinding`) rather than two copies of the condition, so they cannot
  drift about what a usable chart block is. `schema.chart` also joins the memo's
  dependency array, so a block that arrives on a later render is seen.
- 5a211b2: `ObjectGallery` waits for the object definition instead of querying twice
  (objectui#7903).
  
  It sat outside the set objectui#6482 converged on the shared settled-schema gate
  — `ObjectKanban`, `ObjectView`, `ObjectCalendar` and `ObjectTree` were named
  there, `ObjectGantt` was ask 2 of objectui#7225 and `ObjectTimeline` was
  objectui#7895 — and nothing marked it a deliberate exclusion. It still held the
  object definition in a local `useState` fed by its own metadata effect, and
  listed that definition in the record-fetch effect's dependency array.
  
  **User-visible.** Every object-bound gallery load issued **two** `find` calls
  instead of one: the first before the definition landed, with `buildExpandFields`
  seeing no fields and therefore carrying no `$expand` at all, and a second one
  after. The first paint was therefore a grid of cards rendered from raw
  foreign-key ids. After this change the gallery paints once, from a query that
  already carries its expansion.
  
  Measured on the component with an instrumented renderer, one mount per hold,
  `getObjectSchema` held 0/1/2/3/4/5/6/7/8/9/10/15/25/50/100 ms, with
  `ObjectCalendar` as a positive control in the same run: before, 2 `find` calls
  with expand sets `[null, ['owner']]` at every hold, the issue order always
  `schema:issued, find(unexpanded), schema:settled, find(expanded)`, two distinct
  painted states, 3 late writes into the card grid after the first paint, and a
  first-paint time flat at 3-7 ms across the whole sweep; after, 1 `find` carrying
  `['owner']`, one painted state, 0 late writes, and a first paint that tracks the
  hold (9 ms at +3, 15 ms at +10, 35 ms at +25, 106 ms at +100). The control read
  1 `find` carrying `['owner']` and a hold-tracking first paint both before and
  after.
  
  The cost this component was paying is a **two**-step paint, not the three-step
  one `ObjectCalendar` and `ObjectTimeline` each measured: those make `loading` an
  unconditional early return, so their re-run drops back to a placeholder in
  between, while this component's early return is `loading && !items.length` — the
  raw ids were replaced in place. Measured here rather than inherited from the
  matching shape, which is objectui#6482's own per-component standard.
  
  The resolution half is now `useSettledSchema` from `@object-ui/react`, which
  settles on **every** exit — no source, no `getObjectSchema`, no object name, and
  a read that threw alike. That is what makes the gate safe: the replaced effect
  returned without settling on all four, which cost nothing while nothing waited on
  it and would have held a gated query open forever. Pinned by
  `ObjectGallery.fetchGate-7903.test.tsx`, including a gallery whose adapter
  exposes no `getObjectSchema` and one whose definition read rejects — both still
  query, unexpanded.
  
  Two departures, each judged for this component rather than copied. Like
  `ObjectTimeline` and unlike `ObjectCalendar` / `ObjectGantt`, the metadata read
  is **not** disabled for a gallery whose records were authored inline: this
  component reads the definition on every path, for cell semantics and for ADR-0079
  card titles, not only to expand a query. And the gate window now holds the
  loading placeholder rather than showing "No items to display", which the two
  siblings get from their initial `loading` state and this one did not.
- abc1b18: Add `isEmptyValue` to `@object-ui/core` — the weakest common claim about "is
  this value empty": `null`, `undefined`, the empty string, the empty array, and
  never a fifth member (objectui#8496, director seat, decision batch #86).
  
  Five surfaces had each grown their own copy of those four members, and
  objectui#8481 was the third rediscovery of the same hole. They now call the
  shared floor and state their own answer against it: `record:details`'
  `hasCellValue` and `RelatedList` extend it with a trim, `BooleanCellRenderer`
  with every non-boolean, the date cells with every falsy scalar; `JsonCellRenderer`
  declines its `[]` member out loud (the array literal is drawn on purpose) and
  `FileCellRenderer` states "0 files" instead.
  
  Two visible fixes come with it: a gallery card and a kanban card holding an
  empty array in a card field now OMIT that field, as they already did for `null`,
  instead of drawing a labelled "No value" em-dash for it.
- c10bc4c: fix(plugin-list): `convertFilterGroupToAST` folds the operator, so a canonical value-less row emits its node instead of being dropped (objectui#9359)
  
  NOT cosmetic, and not a new defect: a filter row carrying the spec's canonical
  operator spelling QUERIED WITH NO FILTER AT ALL and returned every record,
  while the filter panel showed the condition applied. Nothing errored and the
  result set looked plausible.
  
  `convertFilterGroupToAST` read the row's operator RAW, against
  `VALUELESS_FILTER_BUILDER_OPERATORS` — the FilterBuilder's six camelCase
  dropdown ids. The completeness test it falls through to
  (`isFilterValueComplete`) DOES fold, through the spec's
  `normalizeFilterOperator`, to decide arity. So the two halves of one predicate
  spoke different vocabularies: a row spelled `is_null` missed the value-less
  short-circuit, landed on `scalar`, had its `value: ''` read as an unfinished
  row, and was dropped. Measured through the real converter on one `text` column:
  
      isNull   (dropdown id)   ->  ["title","isnull",null]
      is_null  (canonical)     ->  []                        <- the defect
      equals + value "acme"    ->  ["title","=","acme"]      <- control, fires
  
  WHO REACHES THIS READER — measured, not assumed. Its one production caller is
  `buildEffectiveFilter`, and the argument it converts is the list toolbar's own
  FilterBuilder group: live in the session, or restored per browser by
  `writeListFilterState`. Both carry the dropdown's camelCase ids, so the
  canonical spelling has no measured producer into this reader today. A SAVED
  view does NOT arrive here — its stored `ViewFilterRule[]` travels
  `schema.filter` into the base-filter argument of that same call and is lowered
  by `@object-ui/core`'s `toFilterNode` / `viewFilterRuleToNode`, which already
  folds: `{ field: 'closed_at', operator: 'is_null', value: '' }` lowers to
  `["closed_at","is_null",""]`, accepted by `isFilterAST`. So what is repaired is
  not a live saved-view outage. It is a reader that contradicted its OWN declared
  contract — the comment above it states it accepts both the FilterBuilder
  vocabulary and the `@objectstack/spec` `ViewFilterRule` vocabulary, and it
  dropped a COMPLETE row of the second one, emitting no filter rather than an
  error. A reader that drops a complete row is a defect whether or not today's
  saved-view path happens to pre-fold.
  
  This is the same failure objectui#4744 repaired for the dropdown's own
  spellings, reached by the other vocabulary. Both raw reads in this function now
  fold, as do the two `isEmpty` / `isNotEmpty` arms that resolve to a null
  comparison ahead of `mapOperator` — leaving those on literal ids would have
  fixed `is_null` and left `is_empty` emitting a different node from its twin,
  which is this defect rather than a repair of it. All four canonical spellings
  now emit exactly what their camelCase twins emit.
  
  **The exported set is unchanged, deliberately.** It states a fact about what the
  BUILDER'S DROPDOWN draws, and `app-shell`'s `foldFilterGroupToSpecRules`
  documents its own value-less set as that set PLUS the canonical spellings only
  that layer sees. Widening the export would have made that layer's deliberate
  compensation redundant by side effect, in a file nobody is editing. The defect
  was a reader that forgot to normalize its input, so the reader is what was
  repaired — the same shape the sibling repair used at the builder's value-input
  gate (objectui#9302). No published type or export changes, and no stored
  operator is rewritten: converting is not migrating.
  
  Which operator vocabulary should WIN is a separate, still-open question and is
  not decided here. The `contains` / `icontains` boundary is untouched and pinned:
  the fold this reader routes through maps neither onto the other.
  
  Superseded in this release by objectui#9306: the list toolbar's FilterBuilder
  now emits the protocol's canonical ids, so the canonical spelling IS a measured
  producer into this reader, and `VALUELESS_FILTER_BUILDER_OPERATORS` holds
  `is_empty`, `is_not_empty`, `is_null`, `is_not_null`, `exists` and `notExists` —
  its membership changed in this release by that change, still one id per
  operator. A group restored per browser carries whatever ids it was written
  with, so a group written before objectui#9306 can still reach this reader in
  camelCase. This reader is unchanged and answers both spellings alike: over the
  former dropdown ids and the ids they became (the list reader's leg of
  objectui#9306's census), every pair emits the same node except
  `containsCaseInsensitive`, which the toolbar never offered and which the builder
  folds onto `icontains` before a row leaves it. The vocabulary
  question this entry calls open is answered: the dropdown speaks the protocol's
  ids, and camelCase is the deprecated alias form.
  
  **Correction, 2026-10-03 (objectui#10813).** The two `isEmpty` / `isNotEmpty` arms that
  "resolve to a null comparison ahead of `mapOperator`" are gone in this release. The empty pair
  now takes the same value-less path as `is_null`, and `mapOperator` emits the spec's `isempty` /
  `isnotempty`, which the spec lowers to `$empty`; every spelling of the pair still emits one node
  (`.changeset/10813-list-view-empty-operator.md`).
- c1006ed: `ListView`'s record-detail overlay heading resolves an inline locale map.
  
  `ListViewSchema.label` is an `I18nLabel` — a plain string **or** an inline locale
  map such as `{ en: 'Accounts', 'zh-CN': '客户' }`. The `detailTitle` computation
  handed the raw member into the interpolation options of
  `detail.recordDetailWithLabel`, so a map-valued label reached the interpolator as
  an object and the heading rendered `[object Object] Detail`. That value is
  `NavigationOverlay`'s `title` prop, which objectui#3426 established is the visible
  heading of the record-detail drawer / modal / split / popover — so the corruption
  was on user-visible chrome, in every locale, on both interpolators (the i18next
  one and the provider-less fallback that stringifies with `String`).
  
  No compiler run could have named the site: `createSafeTranslation`'s options bag
  is declared as a record of `unknown`, which accepts the map without a diagnostic.
  Nothing but an executed assertion holds it, which is why the repair ships with
  pins on both interpolator legs.
  
  The label is now resolved through `resolveI18nLabel` on the same `displayLocale`
  this component already uses for the view label and the nested `aria` bag —
  **before** the truthiness test rather than inside the branch, because
  `resolveI18nLabel` answers `undefined` for a map with no usable entry and `''`
  for an empty entry, and both have to fall through to the `objectName` branch the
  way a missing label always did. Every object is truthy, so a resolution placed
  inside the branch cannot do that.
  
  Output for a string-valued `label` is unchanged, byte for byte, in every locale
  and with no provider mounted.
- a883ec2: fix(plugin-list): gallery cards now pass a field's declared `scale` to the shared cell renderer, so a number or percent field declaring `scale` renders padded (`25.00%`) exactly as Grid and Detail do, instead of unpadded (`25%`). (objectui#9575)
- f5e2fcb: Refuse a page size the contract already refuses before it reaches any of
  `ListView`'s six consumers of the resolved value, instead of forwarding it to
  the wire (objectui#9897).
  
  One authored `pagination.pageSize` is resolved once in this view and then feeds
  six places: the `$top` window it fetches, the `$skip` step that turns the page,
  the has-more gate behind the "showing first N" cap, the page size handed down to
  the child grid, the record cap printed in that banner, and the rows-per-page
  control's own displayed value. The resolution was a bare `??` chain, and `??`
  rejects only `null` and `undefined` — so an authored `pageSize: 0` was not
  nullish and survived as a real page size into all six.
  
  What the surviving value actually did, measured in the real renderer over a
  twelve-row fixture rather than inferred from the sibling repair: `$top: 0` went
  out on the wire, the data source was asked for nothing, nothing came back, and
  the view drew its EMPTY STATE — the child grid never rendered at all, so there
  was no table, no record-count bar and no pager, and nothing on screen named the
  cause. A negative left the same way (`$top: -10`). A non-integer is worse than
  silent: `25.5` reached the wire, became the child grid's page size, and turning
  the page asked for a fractional `$skip`; at a size below the row count the
  refused number was printed to the reader as the record cap ("showing first 2.5
  records").
  
  All of it now goes through one resolver, mirroring the shape objectui#9853
  landed on `ObjectGrid` — one resolver at every entry is what keeps the answer
  single. A value the contract refuses is dropped, this view's own default is
  used, and one `console.warn` on the channel this component already uses for
  "you declared it, the renderer dropped it" names the member and the value. The
  warning is conditional: an absent key and a usable page size both stay silent.
  The runtime choice is covered as well, not only the authored one — an author can
  put a refused number in `pageSizeOptions`, and picking it used to overwrite a
  perfectly good authored size.
  
  Refusing these is not this renderer choosing a meaning. `@objectstack/spec`
  declares the view pagination member a positive integer and its own suite pins
  the refusals under the names `should reject zero pageSize` and `should reject
  negative pageSize`; the `limit` this package's `ElementDataSourceMapping` lowers
  `pagination.pageSize` into is declared positive as well.
  
  The fallback literal is now a named constant. Whether it belongs next to
  `ObjectGrid`'s own three defaults is **not** decided here — changing it changes
  what every list with no authored `pagination` fetches, which is a product
  decision rather than an execution seat's, and it is handed back as a question on
  the issue.
- 3a54c39: Deliver an authored map `style` on the list-view and object-view paths (objectui#9950).
  
  `ObjectMapConfigSchema` declares `style` ("MapLibre style URL/spec (overrides the
  public demo default)"), and both view flatteners dropped it before the renderer ever
  saw it. A view authoring `map: { style: 'https://…/style.json' }` parsed green, nothing
  refused it, nothing warned, and the map rendered on MapLibre's **public demo tiles**.
  
  Each flattener's key whitelist is now a TOTAL spelling table,
  `FLAT_MAP_CONFIG_SPELLING`, mapping every key `ObjectMapConfigSchema` declares to the
  name the internal flat form uses for it. Every entry is the identity except `style`,
  which is delivered as `mapStyle`.
  
  `mapStyle`, not `style`, because the top-level `style` key is `BaseSchema.style` —
  inline CSS, legal on every node. Collapsing the two namespaces onto one key is the
  defect objectui#5177 closed and this change deliberately keeps closed: the flatten
  still never writes a top-level `style`. `mapStyle` is a declared member of
  `ObjectMapSchema` and is the first spelling `getMapConfig` reads
  (`schema.mapStyle || schema.map?.style`), so the authored style now reaches the
  renderer without inventing an undeclared transport key.
  
  An undeclared key in the `map` block still never reaches the product — that half of
  objectui#5177 is unchanged and pinned in both packages' `mapFlatten` suites.
  
  **Why the anti-drift pins did not catch this.** Both sites already pinned their hand
  list against the declaration, and both pins were green. They compared the list against
  `Object.keys(ObjectMapConfigSchema.shape).filter((key) => key !== 'style')` — the
  comparison set had the same key subtracted from it that the whitelist was missing, so
  the pin agreed with the omission. Those pins now measure the relation "every declared
  key is delivered, under its flat spelling" against the declaration read whole, and each
  suite carries a control that feeds the pre-fix whitelist to the same assertion and
  shows it rejected. The spelling table is additionally a `Record` over every
  `keyof ObjectMapConfig`, so a key added to the declaration fails `tsc` until it is
  given a flat spelling.
  
  **Migration.** None. Views that never authored `map.style` are byte-identical in
  behaviour; views that did now render with the style they declared instead of the
  public demo tiles.
- 15236e0: `list-view` harvests row-action predicate fields from the OBJECT's `userActions` block only — a view's toolbar policy can no longer shadow it.
  
  `userActions` names two different blocks. On a **view** it is toolbar policy —
  the spec's `UserActionsConfigSchema` (`sort`, `search`, `filter`, `refresh`,
  `rowHeight`, `addRecordForm`, `editInline`, `buttons`), which rejects `edit` by
  name. On an **object** it is the CRUD-predicate block (`edit` / `delete` /
  `create` carrying `visibleWhen` / `disabledWhen`, objectui#2614) — and that is
  the only shape `listViewPredicates` can read, since its loop skips every
  non-object value.
  
  `ListView` read the key view-first when building the `$select` projection
  (`(schema as any).userActions ?? (objectDef as any)?.userActions`). A view
  carrying a perfectly legal toolbar block therefore shadowed the object's CRUD
  predicates, the harvest found none, and the predicate's operand left the
  projection. CEL then faults on the absent key, fails closed, and the row
  Edit/Delete button disappears for everyone with nothing pointing at the
  projection — objectui#3501's failure, reached with a success receipt at every
  step.
  
  This is the sibling of the `plugin-grid` read site fixed in objectui#5426, and
  it was the worse of the two: `app-shell`'s `ObjectView` builds the view-level
  `userActions` it hands down as an object literal of two spreads, so the left
  operand was `{}` at worst — never nullish. The `??` never fell through, and the
  object's CRUD predicates were never consumed at all on that path, whether or
  not an author wrote any toolbar policy.
  
  The harvest now reads the object block only. Both `userActions` read sites in
  `ListView.tsx` carry a comment naming the collision, and
  `__tests__/ListView.userActionsCollision.test.tsx` pins each clause of it: the
  two shapes, a producer that manufactures the view one, the harvest's blindness
  to it, and the projection that must keep the object's operand with a toolbar
  block — or an empty block — present on the view.
  
  Toolbar policy itself is untouched — it was never read through this path.
- ec9fdaa: `ListView` now resolves the nested `aria.ariaLabel` against the audience's locale
  instead of casting it to a string (objectui#5134).
  
  `@objectstack/spec`'s `AriaPropsSchema` types `ariaLabel` as `I18nLabel` — a plain
  string **or** an inline locale map (`{ en: 'Accounts', 'zh-CN': '客户' }`). The only
  read site in this repo spread it into the DOM as
  `{ 'aria-label': schema.aria.ariaLabel as string }`, and `as string` is a cast, not a
  conversion: a map-valued label reached the DOM as `aria-label="[object Object]"`, which
  a screen reader announces as the list view's accessible name — in every locale. The
  read now goes through the spec's own `resolveI18nLabel` (the resolver four other
  in-repo read sites already use) against `useDisplayLocale()`.
  
  ⚠️ **Dated note, 2026-09-29 — the read-site count above does not re-derive —
  objectui#10979.** "the resolver four other in-repo read sites already use" above does not
  hold even at this change's own base. On the commit this change landed on (`e40b8579bd`),
  ten non-test source files already imported `@objectstack/spec`'s `resolveI18nLabel` (each
  as `resolveInlineI18nLabel`) and called it on 17 lines. Re-measured on `main` at
  `2eaf5be27`, fourteen non-test files besides `ListView` imported it, calling it on 27
  lines. The text above is kept as the reading of this change.
  
  Reachability, stated plainly: the path is **live but unexercised**. `I18nLabel` was a
  plain `string` through `@objectstack/spec` 17.0.0-rc.5, so no stored map-valued label
  predates rc.6, and no measured author writes one today — but map values are legitimate
  and arrive via API/import, so an imported list view carrying
  `aria: { ariaLabel: { en: …, 'zh-CN': … } }` is spec-valid metadata that renders a wrong
  accessible name. This is the map form working as declared, not a defect users are
  currently hitting.
  
  Behaviour on the string arm is byte-identical, including `''` (falsy before and after,
  so no attribute). One edge changes for the better: a map that matches no locale used to
  render `aria-label="[object Object]"` (`{}` is truthy) and now omits the attribute — an
  unnamed region beats a garbage-named one.
  
  The **flat** `schema.ariaLabel` is deliberately untouched: it carries a different
  vocabulary (objectui's keyed `{ key, defaultValue?, params? }` ref, resolved by
  `SchemaRenderer`'s `resolveKeyedI18nLabel`), and neither resolver accepts the other's
  shape.
- d6613a2: Two comment corrections in `ListView.tsx` (objectui#4559, objectui#4966). No runtime
  behaviour changes and the emitted bundle is byte-identical; the published `.d.ts` does
  change, which is why this is a `patch` rather than an empty frontmatter.
  
  **objectui#4559 — the sort rationale stopped prescribing a formula field.** The comment
  block above the `sortFields` memo still called a formula field "the supported
  alternative (… which sorts like any text column)". Since objectui#4294 the
  `list.sortRelationalHint` string in this same file says the opposite ("Not a formula
  field: it is virtual, so no column is stored for it and the server refuses to sort by
  one"), the memo underneath filters formula out via `UNMATERIALIZED_FIELD_TYPES`, and the
  server answers such a sort with `400 INVALID_SORT` (objectstack#6994). The parenthetical
  now names the remedy the hint, the server's refusal and the README already share — a
  stored field that denormalizes the name onto this object, written when the source
  changes. This was the last copy of the retired advice in the repo.
  
  **objectui#4966 — `formatActionLabel`'s docblock now sits above `formatActionLabel`.**
  It had drifted two declarations up, so the exported `parseSortConfig` carried two
  stacked leading comments and the helper carried none. This one was not cosmetic: because
  `parseSortConfig` is exported, `vite-plugin-dts` copied the misattributed block into
  `dist/ListView.d.ts`, so every consumer's editor hover and TypeDoc introduced the sort
  parser with a sentence about action labels. Moving the block removes it from the `.d.ts`;
  `formatActionLabel` is module-private, so its now-correct docblock does not appear there.
  It also matters to `scripts/check-spec-symbol-derivation.mjs`, whose rule 2 reads the
  comment block *attached* to a declaration — a misattributed docblock is the mechanism by
  which a claim gets scored against the wrong symbol. This block carries no spec-alignment
  phrase, so nothing fired today.
  
  No tests accompany this change and none could: both edits are comment-only, and there is
  no runtime behaviour to pin. The `.d.ts` delta was measured with the package's real
  `vite build` before and after, not asserted.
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
- 6c6cee7: A RETIRED field-type spelling is now refused — out loud, once — by every
  field-type predicate in the renderer, not just by the widget road
  (objectui#4914, maintainer ruling B of 2026-08-18).
  
  `@object-ui/fields` exports a single `isRetiredFieldType(t)` gate, and it runs
  ahead of six predicate faces that previously granted a retired spelling
  first-class treatment: the filter builder's operator buckets and its value
  control (`@object-ui/components`), the detail page's highlight-strip picker
  (`@object-ui/plugin-detail`), `normalizeFieldType` (`@object-ui/plugin-view`),
  the dashboard's `$expand` whitelist and `isLookupType`
  (`@object-ui/plugin-dashboard`), and the list toolbar's lookup-like filter
  control (`@object-ui/plugin-list`). Each one now fires the migration
  prescription on the console — once per spelling across all of them, never once
  per predicate — and then answers as it would for a spelling it does not
  recognise.
  
  This closes the whole CLASS rather than one word: the gate is quantified over
  `RETIRED_FIELD_TYPES`, so the next retirement covers all seven consumers on the
  day it lands. It is the shape objectui#4932 and objectui#4942 already
  established for the form and inline-edit roads.
  
  Measured before the change, and the reason the fix is a gate rather than a
  deletion: `owner` was not dead in these faces. `operatorsForFieldType('owner')`
  equalled the `user` bucket item for item, `computeLookupExpand` actively
  requested `$expand` for it, `isLookupType('owner')` was `true` alongside
  `reference`, and `normalizeFieldType('owner')` answered `'select'` exactly as
  `picklist` does. Deleting the members alone would have traded a visible
  contradiction for a SILENT degradation — a filter picker collapsing to a bare id
  box, `$expand` quietly stopping so cells show raw foreign-key ids — which is
  verbatim the failure mode `RETIRED_FIELD_TYPES`' own docblock exists to prevent.
  The gate keeps that fallback and adds the half that was missing: the author is
  told.
  
  The boundary question is answered on record: `owner` arriving through a
  backend-vocabulary normalizer is an authoring error to refuse loudly, not
  legitimate foreign input to tolerate. The open backend vocabulary those
  normalizers exist for is untouched — `reference`, `picklist`, `money`, `int`,
  `datetime_tz` and the rest are equally absent from the spec's closed `FieldType`
  and are equally unretired, so they classify exactly as before.
  
  `RETIRED_FIELD_TYPES`, `reportRetiredFieldType` and `resetRetiredFieldTypeReports`
  move to `@object-ui/core` and are re-exported from `@object-ui/fields`, so that
  package's published surface is unchanged apart from the newly ruled gate.
  `@object-ui/components` is a consumer of the gate and `@object-ui/fields`
  depends on it, so a single shared table could not live in `fields` — and a
  second copy would have meant a second dedupe set and two console lines for one
  spelling. No package gained a new dependency.
  
  A retired spelling never loses a stored value: `retypeFilterValue` is
  deliberately not gated, and the refused filter row stays operable rather than
  drawing a blank operator trigger.
- 42887e0: Repair five retired lucide icon spellings that reach a record-reading resolver, and pin
  the names against the runtime `icons` record so the next lucide bump goes red instead of
  silently blanking a glyph (objectui#5622).
  
  lucide retires a spelling by dropping it from its runtime `icons` record while KEEPING it
  as a deprecated named export. A retired name therefore still imports, still type-checks,
  and still renders wherever it is used as a COMPONENT — and resolves to `null` wherever it
  is used as a STRING, because every string lookup here reads that record. Nothing goes red
  either way. Measured against the installed `lucide-react@1.31.0` (1767 record entries) at
  implementation time.
  
  What a user sees change:
  
  - `DetailView`'s mobile Edit action (`icon: 'edit'` → `'square-pen'`) draws its icon
    again. Its items become an `action:bar` schema whose renderers resolve `icon` through
    `renderers/action/resolve-icon.ts`, so the touch-breakpoint edit affordance had been
    drawing a label with nothing beside it. `Edit === SquarePen`, so the glyph is unchanged.
  - The `ui:icon` renderer's own declared default (`'smile'` → `'face-slightly-smiling'`, in
    both the registration `icon` and the `name` input's `defaultValue`) resolves again: the
    designer palette entry's glyph was blank, and an `icon` dropped from that palette
    rendered nothing plus a `console.warn`. `Smile === FaceSlightlySmiling`, so the palette
    looks exactly as it did.
  - `plugin-list`'s `ViewSwitcher` moves `Grid` → `Grid3x3`, `BarChart3` → `ChartColumn`
    (both identical objects, no visual change) and `GanttChartSquare` → `ChartGantt`. The
    gantt one IS a glyph change: it matches the spelling the sibling `plugin-view` switcher
    landed in objectui#5586, so one view type no longer draws two different icons depending
    on which switcher is on screen.
  
  Four resolvability pins are added — in `plugin-detail`, `plugin-list`, `components` and
  alongside the `DeclaredActionsBar` fixtures. Each asserts `icons`-record MEMBERSHIP rather
  than resolvability, because every retired spelling repaired here is the SAME component
  object as its replacement (`Edit === SquarePen`, `Smile === FaceSlightlySmiling`,
  `Grid === Grid3x3`, `BarChart3 === ChartColumn`, `CheckCircle === CircleCheckBig`,
  `XCircle === CircleX` are all true): a pin that rendered the glyph, or reached for the
  export, would pass on the broken name. That is the blindness that let this ship.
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
- Updated dependencies [6ce001a]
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
- Updated dependencies [1cfdff8]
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
- Updated dependencies [0ee6e31]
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
  - @object-ui/mobile@17.7.0
  - @object-ui/permissions@17.7.0

## 17.6.0

### Minor Changes

- 0a73b51: `ObjectView` and `ListView` now flatten a view's `map` block through a
  whitelist instead of spreading the whole (untyped) block to the top level.
  
  Both `case 'map'` flatteners used to build the `object-map` schema with
  `...(options.map || {})` — a raw spread of an untyped bag
  (`NamedListView.options?: Record<string, any>`), so any key an author wrote in
  the `map` block reached the top level unfiltered. `ObjectMap`'s own
  `FlatMapConfigKeys = Omit<ObjectMapConfig, 'style'>` declares `style` OUT of
  this flat form (`style` is also `BaseSchema.style`, inline CSS legal on every
  node), so the two disagreed about the same shape. `style` was the live
  specimen: `map: { style: '<url>' }` reached the top level as a CSS-shaped
  `style` key it was never supposed to carry.
  
  Behavior narrowing, stated because it changes what reaches the flattened
  schema: a `map` block key that is not one of `ObjectMapConfig`'s declared
  flat keys (`latitudeField` / `longitudeField` / `locationField` / `titleField`
  / `descriptionField` / `zoom` / `center`) — including `style` — no longer
  reaches the top level of the flattened `object-map` schema. This closes a gap
  rather than removing working behavior: the pinned strict spec view schemas
  accept no `map` block at all today, so no author-facing surface could reach
  this path, and `ObjectMap` already stopped reading a top-level `style` as a
  map style (a dev warning names the correct spelling instead).
  
  The whitelist is DERIVED from `ObjectMapConfigSchema` (`@object-ui/types/zod`)
  rather than hand-listed, so the flatteners and the declaration cannot drift
  apart again — a key added to (or removed from) the schema reaches both
  flatteners without a second edit. `ObjectMap`'s own `FLAT_MAP_CONFIG_KEYS` is
  derived from the same schema for the same reason.
- f1d4748: Remove the retired `striped` / `bordered` / `virtualScroll` list-view surface
  
  objectstack#7176 retired `list.striped`, `list.bordered` and `list.virtualScroll`
  from the spec after measuring every objectui reader as pass-through: each one
  copied the key onward and no renderer ever applied it. objectui stops declaring,
  typing and forwarding them.
  
  Off the chain: the `@objectstack/spec` list-view bridge in `@object-ui/react`,
  `ListView`'s child-view props in `@object-ui/plugin-list`, both `ObjectView`
  relays (`@object-ui/plugin-view` and `@object-ui/app-shell`), the `ObjectGridSchema`
  and `NamedListView` declarations in `@object-ui/types` (interface and zod),
  `ObjectGrid.component.yml` in `@object-ui/components`, and the page-block
  inspector's `striped` / `bordered` toggles in the metadata-admin designer.
  
  Behaviour is unchanged: nothing read these keys, so nothing rendered differently
  for them. Stored view metadata that still carries one keeps validating — the keys
  are simply no longer relayed. `ListViewSchema` continues to take the spec's
  list-view fields by reference, so the protocol's own retirement tombstones
  arrive with the next `@objectstack/spec` bump and reject the keys at the
  authoring boundary. Restoring any of the three as live surface requires an
  implementation card filed first, per the ruling.
- b1119ec: Project every declared `recordIdField`, and refuse an action that names no record
  
  objectstack#8018. An `api` action declaring `recordIdParam` identifies the record
  it acts on by a row field — `recordIdField`, default `id`. The grid built
  `$select` from the listView columns, `id` and the predicate refs only, so an
  action keyed on any other field asked the server for everything except the key
  naming its own record. The row arrived without it, and the injection was skipped
  silently: the request went out anyway, minus the parameter. A backend reading a
  missing selector as "match nothing" then answers success for having changed
  nothing, so a record-scoped mutation reports success and does nothing.
  
  Two independent repairs, both in this change:
  
  - **Projection.** `listViewPredicates` (`@object-ui/core`) now also harvests
    `recordIdField` from `rowActionDefs`, `bulkActionDefs` and the object's
    `actions`, spelled as a synthetic `record.<name>` so the one existing harvester
    handles it. Both projection builders — `ObjectGrid` and `ListView` — read that
    function, so both gain the key with no call-site change. The existing guards
    still apply: a name the object does not declare, or one that is not a bare
    identifier, is dropped rather than put in `$select`, because an unknown key
    there is not ignored by every backend.
  - **Loud failure.** New `resolveRecordIdParamSeed` (`@object-ui/core`) is the one
    definition of "can this row identify the record?". `useConsoleActionRuntime`'s
    api handler now refuses the dispatch — `{ success: false, error }`, before the
    request — when the row lacks the key, or holds `null` for it. The two refusals
    are worded differently because they point at different repairs: an absent key
    is a projection or read-visibility problem, a null value is a data one. Falsy
    real values (`0`, `''`, `false`) are values and still dispatch.
  
  The second half is what closes the class rather than the common case: a row can
  lack the key for reasons projection cannot fix — a server-side read mask that
  strips the field regardless of `$select`, a partial payload, a field the
  principal cannot read.
  
  Behaviour change worth noting: an action that previously dispatched an
  under-specified request now fails visibly instead. That is the point — the old
  path could not report the failure it was causing.

### Patch Changes

- 516663d: RecordAttachmentsPanel no longer offers a Retry for an api-disabled `sys_attachment` read.
  
  `OBJECT_API_DISABLED` (404, `enable.apiEnabled: false`) and its sibling
  `OBJECT_API_METHOD_NOT_ALLOWED` (405, the operation is absent from
  `enable.apiMethods`) are pure functions of the object's metadata — no user, no
  session, no request body — so every retry of every persona re-fetches the
  identical refusal. Before this change both landed in `RecordAttachmentsPanel`'s
  `unavailable` state and offered a Retry that was guaranteed to change nothing,
  the same wrong advice `ListView`'s error panel already stops giving for list
  reads.
  
  The panel gains a fifth status, `api-unavailable`: no Retry button, and honest
  copy ("The attachments list is not available on this object.", new
  `detail.attachmentsApiUnavailable` key in all ten locale packs) instead of
  "We couldn't load the attachments for this record." The pre-existing `denied`
  (authorization) and `unavailable` (network/5xx/expired-session) states and
  their affordances are unchanged.
  
  `ListView.classifyLoadError` — the classifier that already separated this case
  into its own `api-disabled` kind for list views — is lifted out of
  `packages/plugin-list/src/ListView.tsx`'s module scope into
  `@object-ui/react` (`classifyLoadError`, `LoadErrorKind`), so both surfaces
  consume one classification instead of `RecordAttachmentsPanel` re-deriving it.
  `ListView`'s own behavior is unchanged — it now imports the function it
  previously defined locally. The classifier delegates its api-disabled check to
  `isApiAccessDeniedError` (`@object-ui/data-objectstack`), removing a second,
  independently-maintained copy of the same code list.
- a1609a6: Console list filters: a `between` range is submitted only when both bounds are filled, and six operator labels stop rendering as raw i18n keys.
  
  Two defects in the list-view filter panel (objectstack#8815), both in the Console
  render layer, with no workaround available downstream.
  
  **A half-filled range no longer refuses the whole view.** Picking a date column
  and 「介于」 draws two inputs — that part landed in objectui#3958 — but typing
  only one bound produced `["2024-01-01", ""]`, and both write paths read "is this
  row filled in?" with one shape-blind predicate (`null` / `''` / empty array).
  An array of length 2 passed it, so the empty bound went to the server, which
  refuses the query outright (`400 INVALID_FILTER`): the list showed
  「该视图的查询被拒绝」 and the filters the user had already applied stopped
  applying too. The saved-view fold persisted the same half-range, so the refusal
  came back on every later read of that view, for every user of it.
  
  The spec cannot intercept this — `ViewFilterRuleSchema` accepts
  `["2024-01-01", ""]` because it counts the two slots rather than what is in
  them, while refusing a scalar or a one-element array. Authoring validation is
  therefore green on exactly the shape that fails at query time, which makes not
  emitting it the producer's job. `@object-ui/components` now exports
  `isFilterValueComplete(operator, value)` — arity-aware, so a `pair` row needs
  both bounds — and the two consumers that had each kept a copy of the old
  predicate (`plugin-list`'s `convertFilterGroupToAST`, `app-shell`'s
  `foldFilterGroupToSpecRules`) read it instead. A half-filled range is now
  dropped exactly as a half-typed `equals` row already was: no filter, rather than
  a filter the server will reject. Bounds of `0` and `false` stay real bounds.
  
  **Six operator labels are translated in all ten locale packs.**
  `startsWith`, `endsWith`, `isNull`, `isNotNull`, `exists` and `notExists` were
  missing from every pack, so i18next resolved them to the raw key and the dropdown
  showed `filterBuilder.operators.isNull` beside translated entries. The
  component's own defaults table could not cover it: that table serves only the
  no-provider path, and the Console mounts a provider. The report named four —
  a `date` column's bucket offers the four nullness operators; a `text` column
  showed all six.
  
  Because the label key is built dynamically (`t(\`filterBuilder.operators.${op}\`)`),
  no existing gate could see the gap: the call-site checker classifies a template
  key as `missing-prefix` and only asks whether the prefix resolves, and
  cross-pack parity is satisfied when all ten packs are missing a key together.
  A new parity test pins the packs against `FILTER_BUILDER_OPERATORS` in both
  directions, so an operator added to the dropdown now fails loudly until every
  pack labels it.
- c1ef923: Grid and related-list column headers no longer offer a sort on a `formula` column.
  
  A `formula` value is computed on read: no driver materialises a column for it, so
  a server `$orderby` naming one has nothing to order by. That sort never worked.
  Until objectstack#6994 the platform did not say so — the response carried the very
  values it had been asked to order by, out of order, under a `200`, with ascending
  and descending byte-identical on a real SQL driver — and it now answers
  `400 INVALID_SORT`. So the header was wrong before the platform's refusal and is
  wrong after it, for the same reason: it offers a sort that cannot be performed.
  
  `ObjectGrid` withheld the affordance only from reference-bearing columns
  (objectui#3096). Unmaterialized types are a SECOND reason a server sort is
  impossible, not a different mechanism, so it now reads both — and so do the two
  sort entry points of a related list (the embedded table's headers and the
  sort-button row a `data-list` card keeps), which each derived that rule
  separately.
  
  Client-side sorting is deliberately unchanged. There the rows are all in the
  browser and the formula value is the one the server hydrated on read, so ordering
  by what the cell shows is honest — the same split the relational carve-out makes.
  A sort DECLARED in view metadata is also unchanged: it still goes out and is still
  refused by name, because silently dropping an author's declaration would hide the
  authoring error instead of surfacing it (the toolbar's sort picker keeps such a
  field listed for exactly that reason — it is the only way to remove it).
  
  The membership — `formula` alone — moved out of a private set in `ListView` into
  `@object-ui/core` (`UNMATERIALIZED_FIELD_TYPES` / `isUnmaterializedFieldType`),
  bound to `@objectstack/spec`'s own storage predicate so the renderer cannot drift
  from what the drivers actually store. It is deliberately narrower than the spec's
  write contract `COMPUTED_VALUE_TYPES`: a `summary` and an `autonumber` each get a
  real maintained column and sort correctly, and withholding their headers would
  have broken two affordances that work.
- 616a2a5: The list filter builder no longer offers `Is set` / `Is not set`, which its query dialects cannot express.
  
  **User-visible before/after.** The operator dropdown in the list toolbar's
  filter popover — and in the Studio view/tab/page filter inspectors, the dataset
  inspector and the generic `filter` config field — loses two rows: **"Is set"**
  and **"Is not set"**. The sharing-rule criteria builder (`FilterConditionField`)
  keeps both, unchanged. `Is null` / `Is not null` and `Is empty` / `Is not empty`
  are untouched everywhere and remain the way to filter on a missing value from
  the list.
  
  Nothing that worked stops working. Every save path behind those two rows was
  already broken, in three different ways depending on the surface:
  
  - **Live grid** — `ListView.mapOperator` had no row for either id, so its
    `default:` arm returned the id verbatim and the query went out as
    `['name', 'exists', 'x']`. `exists` is not a member of the spec's
    `VALID_AST_OPERATORS`, so `isFilterAST()` rejects the shape: an unfiltered
    read or a 400, never the filter the user asked for.
  - **Save as view** — `foldFilterGroupToSpecRules` normalizes through the spec's
    `normalizeFilterOperator`, which does not know the pair, and
    `ViewFilterRuleSchema`'s enum then refuses the rule.
  - **Dataset inspector** — `groupToCondition` has no row either and drops the
    condition silently, so the filter simply never applied.
  
  **Why withheld rather than mapped.** Measured on `@objectstack/spec`
  17.0.0-rc.6: neither `VIEW_FILTER_OPERATORS` nor `VALID_AST_OPERATORS` contains
  an existence operator, under any spelling — both sets have zero members matching
  `/exist/`. Only the MongoDB-style `FieldOperatorsSchema` criteria carries
  `$exists`, and that is precisely the dialect `FilterConditionField` writes, so
  the pair moves behind the existing `OPT_IN_OPERATORS` gate and that widget opts
  in. Collapsing them onto `isNotNull` / `isNull` was rejected: the builder
  already draws those as their own rows, the round trip is lossy (a saved
  `exists` reads back as `isNotNull`), and the spec's own note records `$exists` =
  has-value as still unsettled across drivers — `driver-memory`'s live mingo path
  and `driver-mongodb` read key-presence.
  
  **The class is now closed by an assertion, not by discipline.** objectui's three
  existing operator-parity guards all sweep spec vocabulary → objectui; none asked
  whether an id the dropdown draws is an id the consumer can persist, which is the
  direction that broke. `plugin-list`'s new
  `list-offered-operator-expressible-parity.test.ts` forces the set the list
  toolbar offers to **equal** the set its two dialects can express, in both
  directions — so an unexpressible operator cannot be offered, and an operator
  that becomes expressible upstream cannot stay needlessly withheld.
- dfc6975: Related-list "+ New" now honours `userActions.create` predicates, and the grid
  toolbar's inline-edit affordance is gated on `update` permission (objectui#4646,
  objectui#4647).
  
  Two declared-but-unenforced gaps on the same toolbar surface.
  
  **#4646 — `createPredicates` had a producer and no consumer.**
  `@objectstack/spec@17.0.0` widened `userActions.create` to
  `z.union([z.boolean(), RowCrudActionOverrideSchema])`, so `resolveCrudAffordances`
  emits `createPredicates` — and nothing in objectui read them, against roughly
  fifteen consumption sites apiece for `editPredicates` / `deletePredicates`. The
  symptom: a parent record entering a frozen state correctly greyed its children's
  row Edit/Delete while the related list's "+ New" stayed fully live, so the user
  filled in the whole child form to earn a server 409. The related-list toolbar now
  evaluates `visibleWhen` / `disabledWhen` **once against the host parent record**,
  per the spec docblock's binding for this key, on top of the existing
  `o.create ∧ can(child, 'create')` check. `visibleWhen` hides "+ New" and fails
  CLOSED; `disabledWhen` greys it and fails SOFT — the same evaluator, fail
  directions and hidden-vs-disabled split the record header already uses for
  edit/delete (objectui#4419 / PR #4515). A bare-boolean `userActions.create` is
  untouched: with no predicates there is nothing to evaluate.
  
  **#4647 — the inline-edit toggle was the one ungated affordance on its toolbar.**
  It rendered on "grid view ∧ the host wired `onInlineEditChange` ∧ not the compact
  toolbar", and every host wires that callback unconditionally. New and Import are
  hidden for an account without the grant and the bulk-delete entry on the same
  toolbar ANDs `can(obj, 'delete')`, but a read-only principal could flip inline
  edit, modify cells and press "Save all" to earn a server 403. It is now gated on
  the object's resolved edit affordance ∧ `can(object, 'update')`, mirroring that
  bulk-delete gate. The gate is applied at all three sites that carry this
  affordance — the wide toolbar's toggle, the compact toolbar's settings-popover
  entry (which previously had no gate at all, not even the callback), and the
  `editable` mode handed to the grid, so a stored view carrying `inlineEdit: true`
  can no longer drop a read-only principal into editable cells with no toggle to
  press.
  
  `ListViewSchema.userActions.editInline` is also consumed now: an explicit `false`
  withholds the affordance wholesale, which authors previously could not do.
  
  **Behaviour change for read-only users, stated plainly.** Where the UI used to
  offer inline editing and let the server refuse it, it now declines to offer the
  entry point at all. No data access changes — the server gate was and remains the
  enforcement boundary; this only stops the UI walking users into round-trips
  guaranteed to fail. Accounts *with* the grant see no change, and hosts with no
  `PermissionProvider` mounted (standalone embeds, the Studio designer) keep
  today's behaviour, since `can()` answers `true` there by design.
  
  One deliberate non-change: the absent case of `userActions.editInline` defers to
  the host's existing `inlineEdit` channel rather than enforcing the spec's
  `.default(false)`. Enforcing that default would remove the toggle from every
  stored console list view in one release, since nothing folds a legacy key into
  `editInline` and no existing view declares it. This follows the rule the
  surrounding toolbar-flag block already states for itself — defaults chosen to
  match what the flags have always done. `InterfaceListPage`, the key's other
  consumer, reads the absent case as OFF, because the ADR-0047 interface page has
  no such host channel to defer to.
- 138ab04: Fix a list filter that silently applied nothing when the first thing you picked was **Is null** or **Is not null**.
  
  Adding a filter seeds the row with no value, and changing the operator keeps it that way — which is correct for an operator that takes no value, since the panel draws no input for one. The live grid read that row as unfinished and dropped it: the filter appeared in the panel, the query went out without it, and every record came back with no error to explain it. Only `Is empty` / `Is not empty` were exempt; the builder renders six operators value-less.
  
  Which operators are complete without a value now has a single owner — `VALUELESS_FILTER_BUILDER_OPERATORS`, exported from `@object-ui/components` beside the code that decides it. The live grid and the saved-view fold both read it instead of keeping their own lists, so the two halves of one interaction can no longer disagree about whether a row is finished.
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
  - @object-ui/mobile@17.6.0

## 17.5.0

### Minor Changes

- 7084f7d: `DashboardRenderer` and `ListView` serve the props they declare — the index signature stops erasing them

  Both components declared a full props interface and neither was enforced. A `[key: string]: any` on `DashboardRendererProps` and `ListViewProps` puts `string` into `keyof Props`, so `'ref' extends keyof Props` is always true and React's `PropsWithoutRef` takes its `Omit` branch — and `Omit` over a type carrying a string index signature keeps only the index signature. Every declared property was dropped from the resolved type, on both sides: the render function received `{ [x: string]: any }` (so even `schema` was `any` inside the component), and every JSX call site was unchecked. Measured on the pre-fix source, `keyof ComponentProps<typeof DashboardRenderer>` was `string | number` and `ComponentProps<typeof DashboardRenderer>['onWidgetClick']` was `any`, while the interface went on declaring `(widgetId: string | null) => void`. `ListView` measured identically for `onRowClick`. This is objectui#4422 / PR #4438's trap in the two packages that issue left unswept.

  Graded **minor, not major**: the interfaces have always DECLARED these props; the index signature erased them from the resolved type. Restoring what the interface documents is a FIX to the published contract, not a contract break — no documented capability is removed, and `any`-typed accidental passthrough was never the documented surface. Nothing in either package's README or docs endorses relying on it.

  The props each component genuinely reads but never declared are now declared by name, at the type each one lands on: `dataSource` on both, plus `onAddRecord` / `onBulkAction` / `onPageSizeChange` / `onEdit` / `onDelete` / `onBulkDelete` on `ListView`. `DashboardRenderer`'s DOM pass-through keys are derived from `toDomProps`' whitelist constant itself, so the declaration and the runtime filter cannot drift — the "declare it and forward it by name" direction `@object-ui/core`'s `dom-props` doctrine asks for, rather than reopening the spread.

  Type-only: the emitted JS for both packages is byte-identical before and after (verified by sha256 on `dist/index.js` and `dist/index.umd.cjs`), and both packages' runtime suites are untouched and green.

  Three latent defects the erasure had been hiding are fixed with it, each surfaced by the repo-wide type-check: `DashboardWithConfig` typed its widget-select handler `(widgetId: string)` while `DashboardRenderer` calls `onWidgetClick(null)` to deselect; `InterfaceListPage` built a list schema whose `viewType` was a bare `string`; and `StudioDesignSurface` forwarded a `refreshKey` prop that no component in the chain declares or reads, so it was silently dropped. Per-package structural guards now pin the shape in both packages, covering the public `forwardRef` that takes its props whole — the spelling objectui#4438's `schema`-destructuring scan could not see.

- fe52a04: `rowHeightToDensityMode` answers only for the five spec row heights — the coerce-to-`comfortable` fallback is gone

  Two surfaces narrow a list view's `rowHeight` onto the renderer's three-step
  density vocabulary, and since objectui#4352 they answered differently for the
  same off-spec input: `@object-ui/react`'s spec bridge declined to answer, while
  `@object-ui/core`'s `rowHeightToDensityMode` rehabilitated anything unknown into
  `comfortable`. One metadata-driven system, two answers for one input
  (objectui#4440).

  The strict answer wins, per AGENTS.md #0.1: a renderer-side rehabilitation of
  off-spec metadata is a second de-facto contract, and one strict contract beats N
  dialects — a bad `rowHeight` gets fixed at the producer, where the schema already
  rejects it. The five mappings themselves are untouched (`compact`/`short` →
  `compact`, `medium` → `comfortable`, `tall`/`extra_tall` → `spacious`), and the
  table keeps its `Record< RowHeight, … >` typing, so a row height added upstream
  still fails the build here.

  **Breaking semantics, deliberately graded `minor`** (this repo never publishes
  `major` — its major tracks `@objectstack`). Two things change:

  - **Published type.** `rowHeightToDensityMode` is exported from
    `@object-ui/core`, and its return widens from `DensityMode` to
    `DensityMode | undefined`. A host assigning the result straight into a
    `DensityMode` now has to say what an off-spec row height should mean to it.
  - **Rendered output, for input the spec already rejects.** `ListView` — the one
    in-repo caller — used to render an off-spec `rowHeight` one step looser than an
    ABSENT one (`comfortable`, 40px rows, vs `compact`, 32px). It now renders it
    exactly like an absent one, `compact`, which is also `ObjectGrid`'s own default.
    A sweep of this repo, the `objectstack` example apps and one downstream app
    found zero authored off-spec values, and the legacy `densityMode` alias cannot
    produce one (`DENSITY_MODE_TO_ROW_HEIGHT` is typed
    `Record< DensityMode, RowHeight >`).

  Also closed while retiring the branch: the lookup guarded membership with `in`,
  which walks the prototype chain, so `rowHeight: 'toString'` returned
  `Object.prototype.toString` — a function — from something typed `DensityMode`. It
  is an own-property check now.

### Patch Changes

- ae10a01: Console chrome reaches the bundle — the list switcher, the aggregate footer, the dialog a11y fallbacks and the whole Settings namespace screen stop being English on non-English consoles

  Six strings on the two screens a user looks at most were hardcoded English literals rather than bundle lookups, so they stayed English on every non-English console with nothing an app could author to change them. They are not object, field, view or action labels — no key in `TranslationData` reaches them — while the console's own bundle already ships zh-CN, ja-JP, es-ES, de, fr, pt, ru, ko and ar and translates hundreds of neighbouring strings. Omissions from an otherwise complete bundle, not a missing capability.

  **Two of the six needed no new keys at all, which is the more interesting half.** The list-view mode switcher named its nine visualizations from a private `VIEW_LABELS` table while `console.objectView.viewType*` — the same nine words — had been resolved through the bundle by the create-view picker for months; the switcher now reads those keys, so the picker's 「画廊」 and the switcher's 「画廊」 cannot drift apart in nine languages. The create/edit dialog's close button is the remainder of a fix that already landed: objectstack#5505 routed the `sr-only` close label through `common.close` for the two Shadcn-synced primitives, but `MobileDialogContent` is a hand-written wrapper outside that regeneration zone with its own close button, and it is exactly what `ModalForm` renders — so the dialog the report measured was the one place still announcing "Close" in English.

  The aggregate footer is the one the original report singled out: the **number** was already locale-formatted and the **prefix** was a hardcoded `Avg: ` / `Sum: `. All eleven aggregation kinds now take their prefix from `grid.summary.*`, and the label/value join is its own key rather than a `': '` baked into the renderer — the separator is translatable content, so zh sets a fullwidth colon and fr the French space-before-colon. The numbers are untouched. The form dialog's `sr-only` description fallback joins the packs too; it is clipped, not visible, so the only way an app could displace it was to author a `description` and thereby put a visible subtitle on every dialog.

  **The Settings namespace screen converts as one unit.** `SettingsView` routed zero framing copy through i18n — save/failure toasts, the env-lock and crypto refusals, the load-error card, the empty-route state, the navigation buttons, the unsaved-changes save bar — while its immediate sibling `SettingsHub`, in the same directory, resolved everything through `t('console.settingsHub.*')`. A zh-CN admin read correctly translated field labels sitting inside an English save bar, because `useSettingsLabel` translates a namespace's authored content but reaches none of the chrome around it. All of it now resolves through a `console.settingsView.*` namespace placed beside the hub's, including the crypto-refusal strings that objectui#4579 deliberately left in English rather than leave one translated string among a dozen literals.

  The save-bar counter was an English plural rule executing in every locale (`change` plus an `s` when the count exceeds one). It is now a real i18next plural family — base key plus `_one` and `_other` in all ten packs — not the `(s)` spelling translated nine ways. The base key is the load-bearing part: i18next asks `Intl.PluralRules` for the one suffix a language needs and, finding no such slot, falls back to English, so without it Russian would read English at counts 2-20 and Arabic at 2-99. Russian and Arabic take the "noun: {count}" form their packs already use for this exact reason, and the counter is verified rendering in-language at 1, 2 and 5.

  The Beta badge reuses the hub's existing key rather than minting a twin, and the refusal messages interpolate their subject through the bundle instead of concatenating a translated word onto an English prefix.

- bb58d1d: i18n: the two search placeholders become pack values, and four values the packs served in English get translated

  **objectui#4375** — `ListView` and `LookupField` built their search placeholder as
  `t(key) + '...'`, so the ellipsis was a literal concatenated in code: it stayed ASCII
  in all ten locales on screens where objectui#3878 had converged everything else on
  U+2026, and no pack could opt out of it (sharpest in `ar`, where a left-to-right run
  was appended to right-to-left text). Both now read `table.search`, which is already
  the repo's search-input placeholder key — `data-table`, `RecordPickerDialog` and
  `PeoplePicker` render it too — and is translated with the right ellipsis in all ten
  packs. No new keys.

  **objectui#4376** — `list.loading` served the English `Loading records…` in eight of
  the nine translation packs (`zh` alone had translated it); `designer.undo` and
  `designer.redo` were English in all nine; `appDesigner.snakeCaseHint` in `ko`, `pt`,
  `ru` and `ar`. All translated, reusing each pack's own established vocabulary. A new
  pin (`untranslated-identity-4376.test.ts`) fails on any value byte-identical to `en`
  inside a non-Latin pack unless the key is on an explicit 22-entry allowlist.

- bb68488: An inline per-locale label now renders its locale's string at the thirteen read sites the `@objectstack/spec` 17.0.0-rc.6 bump exposed

  rc.6 widened `I18nLabel` from `string` to `string | Record<string, string>`, so an author may write `label: { en: 'Owner', 'zh-CN': '负责人' }` anywhere the spec accepts a display label. PR #4169 repaired eight such sites; these thirteen were invisible to it because the five packages involved build through vite/rolldown, so `turbo run build` never type-checks their sources — only `turbo run type-check` does. All thirteen are now resolved through a shared resolver against a real locale, and `turbo run type-check` is 78/78 with zero errors.

  | package                       | what an author can now write and see                                                    |
  | ----------------------------- | --------------------------------------------------------------------------------------- |
  | `@object-ui/layout`           | `NavigationArea.label` — the sidebar area switcher's button and its tooltip             |
  | `@object-ui/plugin-list`      | `ViewTab.label` — the inline pill row, and the mobile dropdown's trigger and menu items |
  | `@object-ui/plugin-dashboard` | `DashboardWidget.title` — the widget card heading and its `title` attribute             |
  | `@object-ui/plugin-designer`  | `DashboardWidget.title` — the widget card and the preview tile                          |
  | `@object-ui/app-shell`        | `ActionParam.label` **and** each `ActionParam.options[].label`                          |

  **Patch, not minor, in every case: no public surface changes meaning.** Every entry above is a read site that previously could only be reached with a value the type system rejected, so no caller's working code changes behaviour. `@object-ui/app-shell` is the only package with an exported-type change and it is purely additive on the authoring side — `RawActionParam.label` and `RawActionParam.options[].label` widen to `I18nLabel` (they accept strictly more), `ResolveActionParamsContext` gains an optional `locale`, and the new `RawActionParamOption` names the authoring shape that was previously spelled with the resolved one. What `resolveActionParams` **emits** is unchanged: `ActionParamDef.label` and its options' labels are still plain `string`s.

  Two consequences worth knowing:

  - **The dashboard designer's title input is deliberately read-only for a map-valued title.** Resolving a per-locale map into a single-line input and writing `e.target.value` back would collapse every other locale on the first keystroke, so the write is guarded and an inline map survives an unrelated edit-and-save round trip untouched — the same conservative branch #4169 took for `DashboardWidgetInspector`. What Studio should actually offer for authoring a per-locale label is objectui#4163 part 2, which is unclaimed and pending design.
  - **`@object-ui/layout` resolves at the spec's `en` default, not the viewer's language.** That package carries no i18n dependency by design (its whole i18n story is injection), and `AppSchemaRendererProps` exposes no locale to thread. The choice and what would change it are documented at the call site.

- 297534b: Align 43 inline `defaultValue` strings with the `en` pack, and make the call-site gate enforce it (objectui#3810)

  `t(key, { defaultValue: 'English text' })` only renders that text when i18next
  **misses** the key. Where the key exists in `packages/i18n/src/locales/en.ts` the
  pack value always wins, so the inline string is dead code — and 43 of those dead
  strings said something different from the sentence users actually read.

  `scripts/check-i18n-call-site-keys.mjs` (objectui#3530) now compares the two
  whenever a call site carries a literal `defaultValue` for a key `en` defines, and
  fails on any byte of difference. It is a hard rule with **no baseline**: the
  repo-wide census measured 43 sites in 19 files out of 851 literal inline defaults,
  and all 43 are aligned here, so there is no debt for a ratchet to hold. A
  `defaultValue` on a key that is _not_ yet in `en` stays legal — that transition
  runs for months (objectui#3546) and belongs to the existing `missing-key` rule,
  which keeps reporting it alone.

  Every fix moved the CALL SITE to the pack's wording. `en.ts` is untouched: its
  values are what users read today, and changing one would oblige the same change in
  the nine other packs (`scripts/check-i18n-en-drift.mjs`, objectui#3650). Six of the
  43 differed only in an ellipsis (`...` against U+2026) — invisible in review, which
  is how they survived three i18n gates that are each blind to this class by
  construction.

  The visible effect is confined to hosts that render these components with **no**
  `I18nProvider` and no initialised i18next instance. There, react-i18next's
  not-ready `t` returns the `defaultValue`, so the inline string was the rendered
  one; it now matches what a provider-backed app has always shown. Inside the
  console — provider mounted — nothing users see changes. The clearest converging
  examples: the workspaces screen was written as "Organizations" at nine call sites
  while every user has been reading "Workspaces"; the forgot-password success line
  was written as "If an account exists, a reset link has been sent." while the pack
  asserts "We've sent a password reset link to {{email}}."

- f8595a0: A list emptied by the view's own filter says "no records match", instead of inviting you to create your first record

  `ListView`'s empty state distinguishes "filtered to empty" from "truly empty (first run)", but the view's own declared `filter` did not count toward that decision — only the search term, the user-filter conditions and the toolbar's live filter group did. A view that returns nothing _because it is filtered_ therefore rendered the first-run copy over an object full of records.

  That is a small string, and it cost real triage time. In objectui#4155 a stored overlay filter had emptied a list, and the screen said "no data yet / create your first record" — so the report read as data loss or a permission problem, and the investigation went to the data and permission layers rather than to the view layer where the defect was. The same misread is available without any bug at all: a perfectly healthy view declaring `status not_in [archived, deleted]` over an object whose rows are all archived told the user the object was empty.

  The base `filter` now counts as an active query, in both at-rest shapes (an array of conditions, and the Mongo-style object form). No new copy — this only routes to the `list.noMatches` / `list.noMatchesMessage` strings that already exist in all ten locales, so there are no new keys to translate. An author-supplied `emptyState.title` / `emptyState.message` still wins over both branches, unchanged.

- 33c32bf: List sort: the picker stops borrowing the filter whitelist, and a header click is no longer a one-way door out of the view's declared sort

  `filterableFields` was applied to the single field set both toolbar builders read, so a whitelist authored for _filtering_ silently became the _sort_ whitelist too. A view could declare a two-level default sort — `plan_start_date` then `name` — and get a sort panel that offered neither field and rendered both of its rows blank: the declared sort worked on load and could then be neither reproduced nor modified, and there was no way to express "sortable but not offered as a filter condition" short of widening the filter builder as collateral. The whitelist now narrows the filter builder alone, which is the contract it was written for; the sort picker starts from every field the view can name and applies its own sortability rules.

  Those rules are about what the sort can honestly reach, so a second one joins the existing relational exclusion: a `formula` field is withheld. It has no materialised column, so ordering by one is refused by the server outright (objectstack `UNMATERIALIZED_SORT_TYPES`) — and it matters here precisely because the base set widened, since a formula field previously reached the picker only if someone had whitelisted it. The exclusion is `formula` alone and deliberately not the spec's `COMPUTED_VALUE_TYPES`: `summary` and `autonumber` are computed too, each gets a real maintained column, and both order correctly. Either rule keeps its existing escape hatch — a field the current sort already uses stays listed, which for a formula field is the only way to remove the offending row.

  One consequence worth naming: the hint explaining the relational omission used to be gated by the same whitelist. A view whitelisting only `status` showed a near-empty sort picker and no word about why; the withheld relational field now reaches the rule that withholds it, so the explanation appears with it.

  The second half is the way back. One column-header click replaces the whole sort array, so a view shipping a multi-level default lost it for the rest of the session — the declared `sort` behaved as an initial value only, recoverable just by reloading the page. The sort panel gains a **Reset to view default** control that restores the declared array whole: multi-level, in declared order, not merely cleared. It reads the view's declared sort through the same resolver the initial render already uses, so there is one answer to "what did this view declare". It is disabled while the active sort already matches that default, and absent entirely for a view that declares no sort — there is no default to return to, and clearing the sort under that label would be a second, differently-named way to do what removing the rows already does. The header click's own semantics are unchanged: it still replaces the array, it just no longer does so irreversibly.

- 7ffd616: fix(plugin-list): ListView hands the child grid the query behind the window it passes down

  ListView owns the fetch on the external-pagination path — it holds the filter,
  the search term and the sort, and it is the side that calls `dataSource.find`.
  The grid it hands the window to has a cross-page "select all N matching"
  escalation that RE-ISSUES that query to collect the whole match set, and with
  nothing handed down it replayed its own never-written params ref and so asked the
  server for the entire object, feeding unmatched records to bulk delete.

  The params object is now hoisted out of the `find` call — one object, one query,
  no reconstruction that could drift from what was actually asked — recorded past
  the stale-request guard so it is always the query that produced the rows on
  screen, and forwarded as `findParams` in the same handoff block as `rowCount`,
  `page` and `onPageChange`. No public API of `ListView` changes.

- 37cd8e4: `list-view` now reads its `dataSource` binding through the shared `ElementDataSourceGate` instead of a private copy of the precedence table

  objectstack#5576 landed the per-element `dataSource` binding on `list-view` by
  writing the precedence table — binding keys override the component's, a `view` is
  only a baseline, `filter` AND-combines rather than replaces, an authored-but-empty
  `columns` counts as unauthored, the row cap lands on `pagination.pageSize`, and
  `viewType` is taken only when the component declared none — inline in
  `ListViewBlock`. objectstack#6953 then needed the same table for the other eight
  object-bound blocks and lifted it into `@object-ui/react`
  (`useElementDataSourceSchema` / `ElementDataSourceGate`), deliberately not
  touching `ListViewBlock`: refactoring already-merged code inside a wiring PR
  would have been an out-of-scope regression surface.

  That left one table with two implementations — `list-view` on the private copy,
  every other block on the shared one. Nothing was wrong for a user today; the risk
  is the next person to change the rules changing one side, which is how the spec's
  "_additional_ filter criteria" becomes two dialects and a per-element filter
  quietly starts replacing a saved view's instead of narrowing it.

  `ListViewBlock` now contributes only what is genuinely its own — the names of the
  keys `ListView` reads:

  ```ts
  const LIST_VIEW_DATA_SOURCE: ElementDataSourceMapping = {
    columns: true,
    filter: true,
    sort: true,
    limit: "pagination.pageSize",
    viewType: true,
  };
  ```

  and the ~45-line `useMemo` mapping block is deleted, along with the block's
  hand-rolled error and loading panels (the shared
  `ElementDataSourceErrorPanel` / `ElementDataSourceLoadingPanel` render with the
  `list-view` testId prefix, so `list-view-datasource-error` and
  `list-view-resolving-view` are unchanged down to the byte, and the error heading
  is passed through as `errorTitle`).

  **No behaviour changes in either direction**, and that is the acceptance
  criterion rather than a hoped-for outcome: objectstack#5576's entire suite passes
  untouched, with no assertion edited — had any single case needed adapting, the
  two implementations would have been proven to disagree, which is a defect to
  re-grade rather than a refactor detail to absorb. New pins cover the mapping
  table key by key at the block/gate seam, plus the shared loading panel, which
  neither implementation had ever asserted.

- e076fd5: Inline-edit toggle reads "Edit fields" without an I18nProvider, matching every locale pack

  `DETAIL_DEFAULT_TRANSLATIONS` said `Edit fields inline` where all ten packs say
  `Edit fields`, so `InlineEditSaveBar`'s toggle announced two different names for one
  control — the map's on provider-less hosts (standalone embeds, the preview gallery),
  the pack's in the console. The pack wins; the map row now mirrors it byte for byte.

  The three ungated defaults maps (`plugin-detail`, `plugin-list`, `plugin-designer`) are
  now compared key-by-key against the `en` pack by a new gate, generalizing the
  collaboration-only precedent from objectui#3440. `LIST_DEFAULT_TRANSLATIONS` and
  `DESIGNER_DEFAULT_TRANSLATIONS` are exported for it, as `DETAIL_DEFAULT_TRANSLATIONS`
  and `COLLAB_DEFAULT_TRANSLATIONS` already were.

- a84385b: `NavigationConfig.mode` is optional — the type now says what the hook does

  `@object-ui/react` published a `NavigationConfig` that required `mode`, in front of a `useNavigationOverlay` that has always defaulted it. The declaration took the spec's authored config, `Omit`ted `mode`, and re-added it as `NonNullable< … >`; 140 lines below, the hook read `navigation?.mode ?? 'page'`. The type was strictly stricter than the implementation it fronted, and `'page'` is meaningful behaviour rather than a placeholder.

  The spec never asked for that. `NavigationConfigSchema` declares `mode: NavigationModeSchema.default('page')`, and a `.default()` lands on the authoring side as `| undefined` — so `navigation: { view: 'summary_view' }` is legal authored metadata that lets the mode default. `@object-ui/types` already re-exported the spec's own `NavigationConfig` unchanged, which meant one monorepo shipped two published types of the same name that disagreed about whether `mode` could be omitted.

  The alias is now the spec's authored config verbatim, with no divergence of its own:

  ```ts
  export type NavigationConfig = SpecAuthoredInput<
    typeof NavigationConfigSchema
  >;
  ```

  The cost of the old spelling was paid by callers. `ListView` carried `schema.navigation as NavigationConfig | undefined` for no reason except to get a valid spec-shaped value past the declaration; that assertion is deleted here, not replaced. A type in front of an implementation must not be stricter than the implementation — when it is, every caller pays in casts, and a cast is exactly the renderer-side workaround that belongs back at the producer.

  **Nothing changes at runtime.** `navigation?.mode ?? 'page'` is untouched, and the default is now pinned as observable behaviour (`useNavigationOverlay.modeDefault.test.tsx`) rather than only as a comment — the explicit modes, the `preventNavigation` and `none` short-circuits, the `onRowClick` priority, and the Cmd/Ctrl/middle-click and `new_window` branches are all pinned alongside it.

  **Why minor rather than patch**, from the measured `.d.ts`. Optional-izing a property is looser for writers and narrower for readers, so the grade turns on which role the published surface actually plays. In this package `NavigationConfig` occurs only in input positions — `useNavigationOverlay`'s `navigation?:` option and `resolveOverlayWidth`'s parameter — and never in a return type; the package consumes these values and never hands one back. For consumers the change is therefore purely permissive: every call that compiled before still compiles, and spec-shaped configs that previously needed an assertion now compile without one. That gained input shape is a real capability rather than an internal repair, which is more than a patch describes. The reader-side narrowing is real but secondary: code that imports the bare type, annotates its own value with it and reads `.mode` now sees `NavigationMode | undefined`. The in-repo census found exactly one such importer — `ListView` — and it imported the type only to write the assertion this change removes.

- dad805d: Six i18n keys no longer render as raw key strings on hosts with no `I18nProvider` (objectui#4396)

  `detail.saving`, `list.resetSortToDefault`, `appDesigner.widgetProperties`, `appDesigner.addWidget`, `appDesigner.modeEdit` and `common.delete` were read through `createSafeTranslation` without a row in their hook's defaults table and without an inline `defaultValue` at the call site — the only two fallbacks that path has. On a provider-less host (standalone embedding, the preview gallery, host apps that never mount a provider) `fallbackT` therefore returned the key itself, so users saw `detail.saving` in the inline-edit save button, `list.resetSortToDefault` on the sort popover's reset control, `appDesigner.widgetProperties` as the dashboard inspector heading, `appDesigner.addWidget` as its toolbar label, `appDesigner.modeEdit` as a button's accessible name, and `common.delete` on the designer's destructive confirm.

  Each key now has a row in its consumer hook's defaults table, byte-identical to the `en` pack value. No pack was edited, no key added, no call site changed.

- 7f1cb33: List sort: the relational hint stops recommending a formula field, the one type the server refuses to sort by

  The Sort panel withholds columns that link to another record and explains why, and the last sentence of that explanation named the remedy: _add a formula field holding it_. A formula field is exactly what the platform will not order by. The server keeps `UNMATERIALIZED_SORT_TYPES = new Set(['formula'])` and, since objectstack#6994, a sort naming one is a hard `400 INVALID_SORT` — before that it degraded silently, returning every row with `asc` and `desc` byte-identical. So an author who read the hint, followed it, and built a formula field arrived at a refusal; and since #4243 withheld formula fields from this very picker, at a field the panel does not offer either. Two doors, opposite advice, for one problem.

  The remedy sentence now names a **stored, denormalised field — written when the source changes** — and rules the formula field out in as many words: it is virtual, no column is stored for it, and the server refuses to sort by one. That is deliberately the server's own vocabulary rather than a third phrasing of the same fact: objectstack#6924 and objectstack#6994 settled on one wording across the refusal doors so an author refused twice is not sent two different ways, and this is the UI door of that same set. The first half of the hint — why relation columns are withheld at all — is unchanged.

  All ten locale packs move together, as `check:i18n-drift` requires of any `en` edit. The same sentence also lives in `plugin-list`'s provider-less fallback table, which is what renders when the component is used outside an `I18nProvider`; it is updated to match `en` byte for byte, because a pack-only reword would have left the retired advice on exactly the surface this fixes.

- 2e3b0c0: fix(list): an `OBJECT_API_DISABLED` list request renders an honest cannot-work state instead of the empty state

  A list pointed at an object whose `enable` block withholds the API rendered its ordinary
  empty state, so _"this page cannot work, and never could"_ reached the user as _"you have no
  records"_ (objectui#4408). The reported instance — `Setup › Advanced › Signing Keys`, whose
  `sys_jwks` declares `enable.apiEnabled: false` — could not load for any persona and said so
  to nobody. That is also why the upstream defect objectstack#7544 survived review for its
  whole life: a merely unpopulated page invites nobody to click through.

  The masking had two halves, in two packages, and neither package could see the other:

  - **`@object-ui/data-objectstack`** (minor — see the grading note below) — `find()` degraded
    **every** 404 into `{ data: [], total: 0 }` and memoised the resource, so the denial arrived
    at the surface as a successful empty result, indistinguishable from a genuinely empty
    object. The two `enable`-block denials are now let through instead: `OBJECT_API_DISABLED`
    (404) and `OBJECT_API_METHOD_NOT_ALLOWED` (405). The memo skips them too — absorbing one
    would have pinned the object to "empty" for the rest of the session.
  - **`@object-ui/plugin-list`** — the load-error panel gained an `api-disabled` kind. The 405
    half was never swallowed, so it already reached this panel, but classified as `network`:
    _"check your connection and try again"_ for a condition no retry can change. It now says
    the object is not exposed through the API, that this is a setting on the object rather than
    a permission, and it offers **no Retry** button, because every retry re-fetches the
    identical refusal.

  Both denials are pure functions of the object's metadata — no user, no permission, no
  context — so neither is transient or per-user, which is exactly the case where a silent empty
  state is most misleading. Discrimination is on the ADR-0112 `code`, never the status: a
  missing collection, a missing record and a disabled object are all 404.

  **A genuinely empty object still renders the ordinary empty state**, and a backend without an
  optional collection still degrades to empty — pinned in both directions, at the adapter, at
  the view, and once end-to-end over a real adapter and a real `ListView`.

  Also closes a code-propagation gap on the same path: `find()`'s raw `$expand`/`$search`
  branch bypasses `@objectstack/client` and hand-rolled its own error, stamping only `status`.
  It now carries the ADR-0112 envelope (`code` + `httpStatus`), so a denial arriving on the
  branch a list takes whenever it expands a lookup or runs a search is no longer anonymous.

  New strings: `list.loadErrorApiDisabledTitle` / `list.loadErrorApiDisabledMessage`, in the
  `en` pack and mirrored in the list defaults map.

  ## Grading note — why `@object-ui/data-objectstack` is **minor** and not patch

  Two independent reasons, either of which is sufficient under this repo's precedent
  (objectui#4403 / #4177, and #4485's grading of `@object-ui/core`'s `toDomProps` lift):

  1. **The emitted `.d.ts` grows two NEW exports.** `isApiAccessDeniedError(error: unknown):
boolean` and `API_ACCESS_DENIED_CODES` (the readonly tuple
     `['OBJECT_API_DISABLED', 'OBJECT_API_METHOD_NOT_ALLOWED']`) are added to the package's
     public surface. Additive surface growth is minor.
  2. **Observable behaviour on a published API moves.** `ObjectStackDataSource.find()` now
     **REJECTS** for the two `enable`-block denial codes where it previously **RESOLVED** with
     `{ data: [], total: 0 }`. No signature changed and nothing was removed, but a caller that
     relied on those two codes arriving as a successful empty result now receives a rejected
     promise carrying `code` + `httpStatus`, and must handle it.

  Deliberately unchanged, and still resolving to an empty result exactly as before: a bare 404
  with no code, `OBJECT_NOT_FOUND` (still memoised) and `RECORD_NOT_FOUND`. The behaviour move
  is scoped to the two denial codes named above and to nothing else.

  Not major: this follows AGENTS.md's version-alignment rule — objectui's major tracks
  `@objectstack`'s, so this repo's own breaking semantics are declared as minor with the change
  described in the body, which is what this note is.

- 31ab1ac: fix(print): `window.print()` produces a usable page, and the Print buttons say what they do

  The list, report and dashboard Print controls were bare `window.print()` calls with no
  print stylesheet, so the browser printed the whole console — sidebar, top bar, chat rail,
  toasts — with the data table clipped to a single viewport. With no label to the contrary
  they were being accepted against "export to PDF" requirements, which they have never been.

  - `@object-ui/app-shell/styles.css` gains a shared `@media print` block: it hides the shell
    chrome, prints the active content area full-width, releases the viewport-height flex chain
    so long tables paginate instead of clipping, repeats table headers on every sheet, and
    neutralises dark mode (which otherwise prints white-on-white). One sheet serves list,
    report and dashboard.
  - The list and report Print buttons carry a tooltip and accessible name stating that they
    open the browser's own print dialog and are not a PDF export (new `common.printDialogHint`,
    translated in all ten locale packs).
  - The dashboard's `export_dashboard_pdf` action no longer toasts "Preparing PDF export…" —
    it names the print dialog it actually opens (`dashboardActions.pdfPreparing` is replaced by
    `dashboardActions.printDialogOpening`).

  No control was removed and no headless detection was added. A real print/PDF primitive
  remains out of scope (`objectstack-ai/objectstack#1301`, closed NOT_PLANNED).

- ff84b05: Stop the report config panel being titled "Title", and the view-settings colour section "Color"

  Two call sites asked for a key whose value was written for a different slot, so the rendered copy was wrong (objectui#4118, surfaced by objectui#3810's census).

  `ReportConfigPanel` used `report.editor.title` for both its heading and the accessible name of its `role="complementary"` landmark. That key is the label of the report's Title _field_ — `report.editor.titlePlaceholder` ('e.g. Pipeline by Quarter') sits directly under it in the pack. So the panel was headed "Title", and a screen reader announced a complementary region named "Title", which says nothing about what the region is. A new `report.editor.panelTitle` ('Edit report' — what the call site's own dead fallback said before objectui#3810 aligned it to the pack) now names the panel, in all ten locale packs.

  `ViewSettingsPopover`'s colour section used `list.color`. On the wide toolbar `ListView` already uses both keys correctly for the two slots of this one feature: the compact `Paintbrush` button is `list.color` ('Color') and the panel it opens is headed `list.rowColor` ('Row Color'). This popover is that same panel on the collapsed/`compactToolbar` surface, so it now takes `list.rowColor` — an existing key, no pack change.

  No `en` value of an existing key changed; `scripts/check-i18n-en-drift.mjs` reports 0 en values changed, 1 key added.

## 17.4.0

### Minor Changes

- bd863fe: fix(timeline): the timeline binds to the date axis the view actually declares (#3129)

  A view whose date axis is bound under `calendar` was **offered** the Timeline
  visualization and then bucketed every record into "No date" — while the calendar
  rendered the very same field correctly. Two read-sites disagreed about what
  counts as a timeline binding:

  - `ListView`'s capability gate accepted `options.calendar.startDateField` as a
    timeline-resolvable axis; the render branch never read calendar config at all,
    so it fell through to its `created_at` last resort.
  - `app-shell`'s object page emitted `startDateField: 'due_date'` into
    `options.timeline` for **every** object view, declared or not. Downstream that
    is indistinguishable from a real binding, and because it is always present it
    shadowed the fallback entirely.

  `ListView` now resolves the axis once — `resolveTimelineDateBinding`, consumed by
  the capability gate and the render branch alike, reading spec key before legacy
  alias and `timeline` before `calendar` in both nestings — and the object page
  forwards only what the view declared. A declared `timeline.startDateField` still
  wins wherever both appear, and a view that declares no date axis anywhere keeps
  the historical `created_at` fallback.

  Observable rendering change (records move out of "No date" into real date
  buckets), hence `minor`.

### Patch Changes

- e06810e: `PageComponentSchema.dataSource` is now consumed instead of discarded — a
  `list-view` page component can reference a **saved view by name** for the first
  time, and writing the binding no longer breaks the component
  (objectstack#5576).

  The spec declares a per-element data binding on every page component —
  `dataSource: { object, view?, filter?, sort?, limit? }` — and objectui read none
  of it. `ViewDataProvider.resolveElementDataSource` forwarded
  `filter`/`sort`/`limit` and dropped `view` entirely, and had no caller outside its
  own test; nothing mapped `object` onto the `objectName` a list actually reads. So
  "reference a saved view by name" was published, validated and inert, and every
  page that wanted a saved view's columns/filter/sort had to inline a second copy of
  them — the drift the binding exists to remove.

  Writing the binding also **broke** the block, for a reason unrelated to `view`:
  `SchemaRenderer` spread the schema's `dataSource` metadata onto the component as a
  React prop, and that is the prop name the host uses to inject the data-source
  ADAPTER. The plain `{ object, view }` object shadowed the adapter, so the first
  `dataSource.find(…)` threw `dataSource.find is not a function` and `list-view`
  rendered "Couldn't load records" — a spec-compliant component failing next to
  identical ones that omitted the binding.

  - `@object-ui/react` — `SchemaRenderer` no longer spreads `schema.dataSource` as a
    prop (it is metadata, like `visibleWhen`); renderers read it off `schema`. An
    explicit React `dataSource` prop is unaffected. New
    `useElementDataSource(schema, dataSource?)` hook resolves a binding, fetching
    the named saved view from the object definition's `listViews` and the metadata
    overlay's `listViews()`.
  - `@object-ui/core` — new `isElementDataSourceConfig` / `collectSavedViews` /
    `resolveSavedView` / `composeElementDataSource`, and `resolveElementDataSource`
    now honours `view` through an optional `DataFetcher.fetchViews`, reporting an
    unresolvable view as an error instead of silently returning every record.
    `resolveViewId` moved here from `@object-ui/app-shell` (re-exported there) so
    one matcher serves both the object page and a page component.
  - `@object-ui/plugin-list` — `list-view` maps the binding onto the props
    `ListView` reads. `dataSource.*` keys are authoritative, view-supplied values
    are a baseline the component's own keys override, and `filter` AND-combines at
    every level (the spec calls the binding's filter "additional criteria"), so a
    binding can narrow a saved view but never widen it. A `view` name that does not
    resolve renders a configuration error naming the object's actual views and
    issues no query — it never falls back to the object's default view, because that
    turns a typo into a silently wider answer.

- aeb8424: List row Edit/Delete, bulk delete and related-list CRUD now run the caller's own permission, not just the object's API exposure (objectui#4096)

  The row kebab's built-in Edit/Delete rendered for every account, including ones
  the server answers `403 PERMISSION_DENIED` on. Clicking Edit opened a fully
  prefilled dialog that could only fail on save; Delete — a destructive entry —
  sat one click away from users who could never perform it.

  The gate intersected the object's resolved CRUD affordance with the server's
  effective API operation set (`/me/permissions` `apiOperations`, objectui#3720),
  and nothing else. `apiOperations` is the object's **API exposure surface** —
  "which verbs does this object publish" — and the spec's own describe text says
  so. It is principal-independent: the report measured two accounts with opposite
  `allowEdit`, 30 shared objects, and **30/30 identical** `apiOperations`. A gate
  made only of object-scoped layers therefore fails OPEN for every unprivileged
  caller, which is why the same screen carried three different answers to "may
  this user write this object": the toolbar's New was correctly hidden
  (`affordances.create && can(obj, 'create')`), the record header's Edit/Delete
  were correctly hidden (per-record write probe), and the row kebab was not.

  Four surfaces now AND the principal's own verdict — `can(obj, 'update' |
'delete')`, i.e. `/me/permissions` `allowEdit` / `allowDelete`, the toolbar's
  source — on top of the layers they already had:

  - the grid row kebab's built-in Edit/Delete (`resolveRowCrudAffordances` gained
    `permissionUpdate` / `permissionDelete`, filled at the `ObjectGrid` call site);
  - the grid's bulk-delete bar, which rides the same object-level delete verdict,
    so the row gate and the more destructive bulk entry move together;
  - the non-grid (kanban / calendar / gallery) bulk bar `ListView` renders itself;
  - the related-list Create/Edit/Delete on a child object
    (`RelatedRecordActionsBridge`), which had the same object-only gate.

  **This is a tightening of the intersection, not a swap.** Every existing layer
  stays: the ADR-0103 lifecycle bucket, `userActions.edit` / `delete`, and
  `apiOperations`. A permission grant cannot re-open what any of them closed, and
  none of them survives a permission denial.

  Fail-open is preserved where it is the deliberate contract: `usePermissions()`
  with no `PermissionProvider` answers `can: () => true`, so standalone embeds and
  hosts that ship no permission source keep their Edit/Delete exactly as before.
  Under `MePermissionsProvider` the semantics are the toolbar's, unchanged and now
  shared: an authenticated principal whose object is absent from
  `/me/permissions.objects` resolves fail-closed (objectui#2926 ④), an anonymous
  session keeps the permissive default, and children never render while the
  permission set is loading. Per-key absence is still permissive — an object entry
  without `allowEdit` reads as allowed.

  Server-side enforcement was already hard (403, DB unchanged), so this closes a
  UI-affordance gap rather than an authorization hole.

- cb5e32d: `UserFilters` preset tab buttons no longer submit an enclosing form; all six buttons declare `type="button"`

  An HTML `<button>` defaults to `type="submit"` inside a `<form>`, so a preset
  filter tab (`filter-tab-*`, tabs mode) submitted the enclosing form on every
  click. The three buttons objectstack#6952 named now declare `type="button"`
  explicitly — the dropdown chip trigger (`filter-badge-*`), the overflow trigger
  (`user-filters-more`) and the preset tab — joining the session-tab buttons that
  objectstack#5236 already declared it on.

  Only one of the three was actually at risk, and the difference is measured
  rather than assumed. The chip and the overflow trigger are
  `PopoverTrigger asChild` children, and Radix's `PopoverTrigger` renders
  `Primitive.button type="button"`; its Slot merges that onto a child declaring no
  `type` of its own, so both already rendered as `button`. Reverting the change
  confirms it: those two keep reading `button`, the plain preset tab button reads
  `null`. For the two triggers this therefore moves a contract out of an upstream
  implementation detail and into local source — the same reasoning objectui#3344
  wrote onto the Combobox trigger — while the preset tab is a real fix.

  Dormant rather than live: the only mount point today is `ListView`'s toolbar,
  which is not inside a form, so no shipped screen submitted anything. The new
  tests pin every rendered `UserFilters` button, in both modes, so a future button
  cannot land at the submit default and an upstream Radix change surfaces in this
  package's tests instead of in a user's form.

  The in-file comment claiming "a Radix trigger keeps the HTML default of `submit`"
  is corrected in passing — it is the inaccuracy that propagated into
  objectstack#6952's premise.

- cf5be4e: `userFilters` tabs: the `allowAddTab` button now adds a tab instead of doing nothing (objectstack#5236)

  The affordance `allowAddTab` renders had hover styling and `title="Add filter tab"` but no `onClick`, and `TabFilters` took no add-tab callback at all — a control that looked fully clickable and did nothing, which disguises "not implemented" as "a bug where clicking does nothing". That mattered more once objectstack#5073 promoted `allowAddTab` into the spec's `UserFiltersSchema`: the key became discoverable through JSON Schema, the Studio SchemaForm and the reference docs, so an author writing `allowAddTab: true` gets a declaration the runtime did not honour.

  Clicking it now opens a small naming popover (the same Popover primitive the filter chips and the "More" overflow already use). Confirming a name adds a tab to the same bar as the presets, carrying a snapshot of the conditions applied at that moment, and selects it. Session tabs also carry a remove affordance; authored presets deliberately do not, since those are metadata. Removing the active session tab re-selects the author's default with the same precedence the initial mount uses, so the bar is never left with no active tab while the removed tab's conditions stay applied.

  The new tab is **session-scoped, held in component state** — no `sys_metadata` write, no API call, no web storage, per ADR-0047 ("an end user's filter choices are session-scoped and never become metadata"). `sessionStorage` was available and deliberately not used: `UserFilters` receives no object or view identity, so any storage key it could invent would be shared by every list in the browser tab, surfacing one list's ad-hoc tabs on another's bar. Persistence beyond the mount, if ever wanted, belongs to the host that already owns the session channel for filter selections (`onSelectionsChange` mirrored into `uf_*` URL params) and can key it by view. The synthetic tab id is reported through `onSelectionsChange` like any other tab switch, so a host mirroring it into the URL hands it back on the next mount, where the existing id check finds no such tab and falls back to the author's default.

  No public API change: `UserFiltersProps` is untouched, and `allowAddTab: false` / an omitted `allowAddTab` still render no affordance at all.

## 17.3.0

### Patch Changes

- 978705c: Gallery covers now resolve the `coverField` value through its **file value
  shape** instead of assuming the field value _is_ a URL string, so an
  ADR-0104-conforming `image` value renders a cover again (objectui#3317).

  Since ADR-0104 D3 wave 2 the stored value of a `file`/`image`/`avatar`/
  `video`/`audio` field is an opaque `sys_file` id, which the read path expands
  in place into `{ id, name, size, mimeType, url }`. `ObjectGallery` read the
  value twice — `hasAnyCover` tested `typeof value === 'string'`, and each card
  did `item[coverField] as string` — so against a spec-correct object value the
  cover area collapsed for the whole gallery, and the card underneath it built
  an `<img src="[object Object]">`. The only values that ever rendered were the
  inline `data:` URIs and external links ADR-0104 retired, which is why this
  stayed invisible.

  ## What changed

  - Both reads now share one `resolveCoverUrl`, so the "does anything have a
    cover?" predicate and the per-card render can no longer disagree — that
    disagreement is what collapsed the area for records that did have a cover.
  - Shape handling is delegated to `readFileValues` from `@object-ui/fields`,
    the platform's existing single arbiter of file value shapes, rather than
    re-derived in the gallery. It accepts the expanded `{ url }` object, a
    legacy bare URL string (still valid during the dual-mode window), and a
    still-bare `sys_file` id — which resolves to the stable
    `/api/v1/storage/files/:id` endpoint instead of reaching `<img src>` as a
    raw opaque token. A value carrying no resolvable URL yields no cover, which
    collapses the area rather than emitting a broken `src`.
  - A `multiple` file field's first entry is used as the cover.

  The sibling paths that thread `coverField`/`imageField` around
  (`ListView`, `app-shell/ObjectView`, `plugin-view/ObjectView`) pass the field
  **name**, not the value, and needed no change.

- d915c47: Relation fields (`lookup` / `master_detail` / `user` / `tree`) are now usable in action and conditional-formatting predicates: they bind as the stored foreign key on every surface, and the fields a predicate reads are included in the query projection (#3501).

  Before this, one predicate over one relation field had four different fates, decided by things its author does not control. `$expand` **replaces** the id in place with the whole related record, and a view expands exactly the relations it shows as COLUMNS — so `record.owner == "U1"` was **true** where the column was absent, **false** where it was displayed, and a **fault** where the field was neither displayed nor projected (a list's `$select` was built from its columns alone, and CEL treats an absent key as a fault, not as null). A fault is fail-CLOSED on the row kebab and the selection bar and fail-OPEN on the lenient paths, so the same authoring mistake hid the button from everyone on one surface and showed it to everyone on the next, with nothing on screen to point at either. The server, meanwhile, only ever sees the id — so client and server could not agree, which is the one thing ADR-0036 / ADR-0058 exist to guarantee.

  Two changes close it. `toPredicateRecord` (new, `@object-ui/core`) collapses expanded relation values back to their ids when a record is bound for evaluation — driven by the object's own field types, not by sniffing for an `id` key, so a `json` field that happens to carry one is untouched. It is threaded through `evalRowPredicate` / `resolveConditionalFormatting` (via a new `fields` option), `useRowPredicate`, `partitionBulkRows`, and both `page:header` evaluators, with the object schema supplied by `ObjectGrid` / `ListView` / `ObjectKanban` / the record context. Kanban card formatting is threaded the same way, so a rule cannot match on the grid view of a list and silently never match on its board. Display is unaffected — a detail-page title still renders the related record's name, and the schema-only `kanban-ui` entry point (which has no object schema to offer) keeps using the payload verbatim. `collectPredicateFieldRefs` / `listViewPredicates` (new) harvest the `record.x` / `data.x` references out of a view's conditional formatting, row-action defs, bulk-action defs, promoted object actions and `userActions` overrides, and add them to `$select` — intersected with the object's declared fields plus the platform columns every object carries (`isProjectableField`), because an unknown key is not ignored by every backend. No `$expand` is added: a predicate wants the foreign key, which is what an unexpanded relation already is.

- 6195841: Localize the record-detail overlay heading that `ListView` and `ObjectGrid`
  build themselves (objectui#3426)

  #3423 gave `NavigationOverlay`'s `resolvedTitle` an i18n default
  (`detail.recordDetail`), but two hosts never let that default run: they
  string-built an English heading in TypeScript and passed it as the `title`
  prop, so a zh/ja/de session got a fully localized drawer with one English
  heading on it.

  - `packages/plugin-list/src/ListView.tsx` — `` `${schema.label} Detail` ``
  - `packages/plugin-grid/src/ObjectGrid.tsx` — the same template, plus a bare
    `'Record Detail'` literal for the no-label case

  Both are user-reachable, not dead defaults. `list-view` / `object-grid` are
  public page blocks and `navigation` is an authorable key on their schema, so a
  page that authors `navigation: { mode: 'drawer' }` opens exactly this overlay
  on row click. (`app-shell`'s `ObjectView` does suppress it — it passes its own
  `onRowClick`, which takes priority inside `useNavigationOverlay`, and renders
  its own overlay — but that is one host overriding a public block, not proof the
  branch is unreachable.)

  ## What changed

  Both call sites now key their heading instead of concatenating it:

  - a new `detail.recordDetailWithLabel` (`'{{label}} Detail'`) carries the
    object label through interpolation, so a pack whose qualifier trails the noun
    (`de`) or that needs a possessive particle (`ja`/`zh`) can write its own
    arrangement rather than inherit English word order;
  - the no-label branch reuses `detail.recordDetail` — the very key the overlay
    itself defaults to — so one heading on one control cannot drift into two
    translations.

  The new key is added to all ten locale packs and to each plugin's English
  defaults map (`LIST_DEFAULT_TRANSLATIONS` / `GRID_DEFAULT_TRANSLATIONS`), which
  is what `createSafeTranslation` falls back to with no `I18nProvider` mounted.

  English output is byte-identical in every branch (`Contacts Detail` /
  `Contacts Detail` / `Record Detail`), with and without a provider — pinned by a
  provider-less test file per plugin, kept separate because `initReactI18next`
  registers its instance as a module global that outlives `cleanup()`.

- d7f350a: `UserFilters` no longer carries its own operator table when it lowers a `ViewTab.filter` preset into an ObjectQL AST node. The private `specOperatorToAst` was the second hand-kept operator map in this package and it had drifted: it lowered `not_in` — the spec's OWN canonical spelling — and the legacy `nin` to the spaced `'not in'`, a spelling that appears in no spec vocabulary. `isFilterAST` refuses it, so clicking such a tab produced an empty list plus `400 INVALID_FILTER`. Measured against a real backend (published `@objectstack/*@17.0.0-rc.2` + app-showcase, on `showcase_task`): `$filter=[["status","not in",["done"]]]` returned `400 INVALID_FILTER`, while `[["status","not_in",["done"]]]` returned `200` with the same 8 records as the `["status","!=","done"]` baseline.

  Lowering is now purely structural — all 19 `VIEW_FILTER_OPERATORS` are already members of the wire's `VALID_AST_OPERATORS`, so nothing needs translating — with the spec's own `normalizeFilterOperator` as the single exit for the legacy spellings stored metadata still carries (`gt`, `eq`, `nin`, `notEquals`, …). That is the same exit the write side (`viewFilterFold`) and the saved-view fold in `@object-ui/core` already use, so the directions cannot drift into two dialects. An operator the spec does not know is passed through verbatim, so a misspelling still earns a loud `400` rather than being coerced into a valid filter.

  `before` and `after` are now passed through rather than rewritten to `<` and `>`. That was the one judgement call, and it was settled by measurement rather than assumption: on the same live backend the word and the symbol return identical status and identical record ids, on a `date` field and on a `datetime` field, in both directions — so the rewrite was a no-op and dropping it is a pure fix. The remaining 18 canonical operators were measured the same way and are likewise unchanged in what the server answers; `not_in` is the only one whose answer changes, from `400` to the correct rows. Tab presets given in the legacy already-lowered `filters: triplet[]` shape are untouched, as before.

## 17.2.0

### Minor Changes

- c5ccbd5: Stop declaring 12 `@object-ui/data-objectstack` / `@object-ui/plugin-chatbot` /
  `@object-ui/plugin-list` symbols under names `@objectstack/spec` owns
  (objectui#3160, objectstack#4115 batch 6). All three packages leave the ledger.

  **Breaking for importers of `@object-ui/data-objectstack`** — four exported
  names changed, because the spec exports the same name for a _different_ thing:

  | was                   | now                         | what the spec's same-named export actually is                                            |
  | :-------------------- | :-------------------------- | :--------------------------------------------------------------------------------------- |
  | `CacheStats`          | `MetadataCacheStats`        | the platform `ICacheService` counters (`keyCount`, `memoryUsage`)                        |
  | `MetadataSaveOptions` | `MetadataClientSaveOptions` | options for writing a metadata item to a **file** (`format`, `path`, `indent`, `atomic`) |
  | `SecurityPolicy`      | `SecurityManagerPolicy`     | the package supply-chain policy (`autoScan`, licences, code signing, sandbox)            |
  | `ValidationError`     | `DataApiValidationError`    | a plain `{ field, message, code? }` entry in a validation report                         |

  Each pair is disjoint or nearly so — `MetadataSaveOptions` and `SecurityPolicy`
  share not one key with the spec type whose name they wore — so none of them was
  a dialect to reconcile; they were four unrelated concepts squatting on spec
  names. `DataApiValidationError` follows the `<what was validated>Validation<Error|Result>`
  convention registered on objectstack#4115 (`@object-ui/core` took
  `SchemaNodeValidationError` in batch 4). Its **runtime** `name` deliberately
  stays `'ValidationError'`: `normaliseClientError` and `@object-ui/react`'s
  error-message helper both sniff `err.name`, so that string is a wire contract,
  not a symbol.

  **Breaking for importers of `@object-ui/plugin-chatbot`** — `PendingActionRow`
  and `PendingActionStatus` are now re-exported from `@objectstack/spec/contracts`
  instead of hand-transcribed, which narrows them. The copies had drifted three
  ways, and each drift had **disabled a compile-time check** rather than merely
  differed from one:

  - `status: PendingActionStatus | string` — a union with `string` absorbs the
    literals, so that annotation carried no information at all;
  - `[key: string]: unknown` — the objectstack#4075 mechanism: an index signature
    makes every structural comparison against the spec answer "identical", however
    far the copy has drifted;
  - `created_at` / `updated_at`, which the service contract does not carry and no
    consumer in this repo reads.

  **Breaking for importers of `@object-ui/plugin-list`** — `ViewTab` is derived from the spec's `ViewTabSchema`
  — from its **input** side, because `pinned` / `isDefault` / `visible` carry
  `.default()`s and this component is handed authored metadata, not parsed output.
  That removes a renderer-side tolerance the copy carried: `visible` accepted
  `string | boolean` and the tab bar compared it against the literal `'false'`, a
  spelling no producer emits. `label` also stops being required (the spec makes it
  optional; `name` is the identifier) and `filter` stops being `any`.

  `ListView` and `UserFilters` keep their names as declared dialects: both are the
  React **renderers** of the spec types whose names they share, and each takes that
  spec type as a prop (`ListViewProps.schema`, `UserFiltersProps.config`) rather
  than restating its shape. `Tool` and `MessageContent` in `plugin-chatbot` are
  vendored Vercel AI Elements / Shadcn primitives — upstream's component API, not
  objectui's authored surface — so the guard now skips that directory the same way
  it already skips `components/src/ui/`, with a test that fails if any file there
  stops carrying its vendor banner.

  Scored `minor`, not `major`, per this repo's fixed-group rule — objectui's major
  tracks `@objectstack`, so breaking changes of our own ship as minor with the
  semantics spelled out above (see AGENTS.md §版本号策略). A `major` here would carry
  all 39 packages of the fixed group to `18.0.0` and off objectstack's 17.x line.

- 5cb75b3: fix(timeline,list): the timeline honours `timeline.dateField`, not just `timeline.startDateField` (#3129)

  `dateField` is the pre-#2231 alias for `startDateField`. `@object-ui/types`
  declares it on the nested config (`ListViewTimelineConfig`), and both
  `ObjectView` read-sites (app-shell and plugin-view) resolve it — but the two
  read-sites that actually drive the axis did not:

  - `ObjectTimeline` consulted the alias only on the FLAT prop (`schema.dateField`),
    never on the nested `schema.timeline`.
  - `ListView` resolved it out of `options.timeline` but not out of the
    spec-canonical `schema.timeline` — including in the capability gate, so such a
    view could fail to offer the Timeline option at all.

  So a view authored as `timeline: { dateField: 'start_date' }` — the spec nesting
  with the legacy key — fell through to the caller's default (`created_at` /
  `due_date`). That field is normally absent from the `$select` projection, so
  every record came back without it and the timeline rendered all of them under
  **No date** — while the configured date was sitting in the row untouched. That
  also explains why widening the view's projection changed nothing: the projection
  already carried the right field; the renderer was reading a different one.

  Both read-sites now resolve the alias in the same precedence position they
  already use for `options.timeline.dateField`. The spec key still wins wherever
  both appear. Observable rendering change (records move out of "No date" into
  real date buckets), hence `minor`.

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

## 17.1.0

### Minor Changes

- d21794c: fix(list,i18n): a 400 from the server no longer reads as "check your connection"

  `classifyLoadError` was written because a 403 rendered the same
  "check your connection and try again" panel as a genuine outage — its own doc
  comment says users "were told to debug their network when the server had
  (correctly) denied them access." It made that distinction for 401 and 403 and
  then sent **everything else**, including 4xx, to the network branch.

  A **400** is the server saying it understood the request and will never accept
  it. Retrying resends the identical bad request, so "check your connection and
  try again" is advice that cannot work — the same mistake the function exists to
  prevent, one status code over.

  This became reachable from ordinary stored metadata with
  objectstack-ai/objectstack#4121: a `$filter` array that is not a filter AST is
  now rejected at the protocol with `400 INVALID_FILTER`, where it previously
  reached a driver (and, for a lone `['and']`, silently returned every row). A
  view saved with such a filter now answers 400 on every load.

  Adds a fourth classification, `rejected`, for `status === 400` and for the
  server's 400-class codes (`INVALID_FILTER`, `UNSUPPORTED_QUERY_PARAM`,
  `INVALID_QUERY`). Its copy points at the filter rather than the network, and
  says who can fix it when the view is saved that way. 403/401 keep priority, so a
  permission denial can never read as a bad request — pinned by a test.

  The two new strings are added to **all ten locale packs**, not just `en`: the
  neighbouring panels are translated, and `fallbackLng: 'en'` would have rendered
  this one in English beside them. The full-parity gate
  (`all-locales-key-parity.test.ts`) caught the pack I missed.

  Verified: 5 new tests — numeric status, error code without a status, a status
  embedded in the message text, and the 403/401 ordering guard. Reverting the
  branch fails four of them. `plugin-list` + `i18n`: **403 tests across 29 files**,
  green.

- c4db402: refactor(views): ListView's `aria` and `sharing` are the spec sub-shapes (#2890 scope A step 5)

  Last rename batch in the ListView vocabulary migration.

  **`aria`** is now the spec's `AriaPropsSchema`: `label` → `ariaLabel`,
  `describedBy` → `ariaDescribedBy`, folded at the ListView boundary like every
  other legacy key. Two things fall out of adopting the spec shape:

  - `role` becomes authorable. The list region hardcoded `role="region"`; it now
    reads `aria.role` and falls back to `region`.
  - `aria.live` stays as a documented local extension — it has no spec
    counterpart, and dropping it would silently disable a shipped capability.
    Promote it rather than growing that extension.

  **`sharing`** is now the spec's `ViewSharingSchema` (`{ type, lockedBy }`),
  imported by reference — the local four-key object is gone. The legacy pair folds
  in: `visibility` collapses onto the two ownership kinds the spec models (only
  `private` is `personal`; `team` / `organization` / `public` are all
  `collaborative`), and a bare `enabled: true` maps to `personal`, which is the
  badge the user already saw (the old title fell back to `'private'`).

  _Visible change_: the share badge's tooltip shows the spec ownership type, so a
  view authored with `visibility: 'team'` reads "Sharing: collaborative" instead
  of "Sharing: team". The four-value audience has no spec home and nothing but
  that tooltip consumed it; keeping a second audience enum alive would re-open the
  fork this issue closes.

  Also fixes the **spec bridge**, which was doing the opposite of its job: given a
  spec-shaped `sharing`, `transformListView` _downgraded_ it — inventing a legacy
  `visibility` audience and an `enabled` flag that the renderer then had to fold
  back. Both sides speak `ViewSharing` now, so it passes through.

  `conditionalFormatting` and `exportOptions` are deliberately **not** folded.
  Both objectui shapes are supersets carrying capability the spec cannot express —
  the `{ field, operator, value }` rule form, and `maxRecords` / `includeHeaders`
  / `fileNamePrefix`. Folding them onto the narrower spec shapes would delete
  working features; they want promotion upstream, not a rename.

- 5319bf1: feat(views): the list toolbar speaks one vocabulary — `userActions` (#2890 scope A step 3)

  The seven bare `show*` toolbar flags fold into the spec's `userActions`, and the
  renderer reads nothing else. `showDescription` folds into
  `appearance.showDescription` at the same boundary.

  | legacy                                                    | canonical                                                 |
  | :-------------------------------------------------------- | :-------------------------------------------------------- |
  | `showSearch` / `showSort` / `showFilters` / `showDensity` | `userActions.search` / `.sort` / `.filter` / `.rowHeight` |
  | `showGroup` / `showHideFields` / `showColor`              | `userActions.group` / `.hideFields` / `.rowColor`         |
  | `showDescription`                                         | `appearance.showDescription`                              |

  **The last three are new keys, and they close a capability hole rather than just
  renaming one.** `@objectstack/spec`'s `UserActionsConfigSchema` documents itself
  as "which interactive actions are available to users in the view toolbar — each
  boolean toggles the corresponding toolbar element on/off", and already carries
  `rowHeight` (objectui's `showDensity` under its spec name). Grouping, column
  visibility and row coloring are the same kind of toggle: the spec models all
  three as _configuration_ (`grouping`, `hiddenFields`, `rowColor`) but has no
  "may the user change it" switch for any of them.

  The consequence was visible in the product. With no `userActions` key to read,
  the two list surfaces **hardcoded opposite policies**: `InterfaceListPage` (the
  author-curated interface page) pinned all three OFF, `ObjectDataPage` pinned two
  ON — and an interface-page author could not turn grouping back on for end users
  at all. Both surfaces now express their policy as `userActions` defaults, which
  an author can override.

  Until the keys land in `@objectstack/spec`, `@object-ui/types` carries them as a
  documented `.extend()` on `UserActionsConfigSchema` (the same shape
  `ListColumnSchema` uses while waiting on objectstack#3761); it collapses into a
  plain re-export once they do. Note the spec schema is not `.strict()`, so before
  this an author writing `userActions: { group: false }` had it **silently
  stripped** — valid on parse, no effect at render.

  Defaults are unchanged and deliberately asymmetric, matching what these flags
  have always done: `search` / `sort` / `filter` / `rowHeight` / `group` are on
  unless turned off; `hideFields` / `rowColor` are off unless turned on. Making
  them uniform would grow two buttons on every existing view, so it is left as its
  own product decision rather than smuggled into a vocabulary migration.

  Also drops a dead relay in app-shell's `ObjectView`, which forwarded
  `showDescription` onto the node although `ListView` has only ever read
  `appearance.showDescription`.

- 24e0e0a: feat(components,grid,list): a column-header sort orders the whole list, not the page you can see — #3106

  Clicking a column header under server pagination sorted **the current page**.
  The user saw "sorted by this column" and got "these fifty rows are in order;
  page 2 starts over". The sort was real — its scope was not the one the screen
  implied — and it had no way out of `data-table` at all: the sort lived in two
  `useState`s with no callback, so the layer that issues the request could not
  see it even in principle.

  `DataTable` gains `manualSorting` + a controlled `sort` + `onSortChange`. In
  that mode it sorts nothing, reports what a header click asks for, and renders
  `sort` as the indicator — keeping **no** sort state of its own, because a
  private copy beside a controlled prop is the shape the defect had.

  `ObjectGrid` turns that into a `$orderby` in both of its server modes (its own
  fetch, and a parent-driven one), and `ListView` lands it in `currentSort` — the
  same state the toolbar's sort builder writes. One sort, two controls: that is
  what makes "does a header sort outrank the saved view's sort?" a non-question
  rather than a precedence rule someone has to remember.

  Three details that are decisions, not incidentals:

  - **A header click replaces the order** instead of appending to it, so the
    column under the cursor is the one the list is sorted by. Multi-key orders
    still come from the sort builder, and the headers render them numbered.
  - **It cannot ask for "no sort".** In client mode the third click clears, and
    that is meaningful there — the rows return to the order they arrived in.
    Across a server-paged collection there is no such order (objectstack#4363), so
    a header offering it would hand the user a worse lie than the one being fixed.
    Clearing stays with the sort builder, which can restore the view's default.
  - **Relational columns render no sort affordance** under server sorting. A
    `lookup` column shows a related record's name while `$orderby` can only order
    by the stored id (objectstack#4256) — the same reason #3096 removed them from
    the toolbar's sort picker. Client-side sorting keys off the rendered label, so
    those headers stay live there.

  Client-side tables are untouched: same three-state cycle, same local sort.

### Patch Changes

- 95b7214: fix(list,grid,detail,tree,core): every column resolver reads one key (#3104 PR2)

  PR1 (#3119) put a canonicalizing fold at ListView's ingestion boundary. This
  converges the 22 read sites themselves onto `columnIdentity()` from
  `@object-ui/core`, so a surface that is NOT downstream of that fold resolves
  the same identity anyway.

  That distinction is the user-visible part. A standalone `object-grid` node —
  authored directly on a page, with no `list-view` above it — never passed
  through `normalizeListViewSchema`. Its `getSelectFields` read `c.field` alone
  while the `ensureId` probe one line above read `f?.name || f?.field`, so a
  legacy `{ name: 'account' }` column reached `$select` as a literal `undefined`
  hole: the server never returned the field and every cell in that column came
  back empty. Same for `ObjectTree`, `RelatedList` and the `record:details` /
  `record:related_list` renderers.

  Converged:

  | Surface                                  | Was                                            | Now                                 |
  | ---------------------------------------- | ---------------------------------------------- | ----------------------------------- |
  | `ListView` ×9 + its 2 request builders   | `name \|\| fieldName \|\| field` vs `f?.field` | `columnIdentity()`                  |
  | `RelatedList` ×8                         | `accessorKey \|\| field \|\| name`             | `accessorKey \|\| columnIdentity()` |
  | `ObjectGrid`                             | name-first probe vs `c.field` projection       | `columnIdentity()`                  |
  | `ObjectTree`                             | `name \|\| fieldName \|\| field \|\| key`      | `columnIdentity() \|\| key`         |
  | `buildExpandFields`                      | `field ?? name ?? fieldName`                   | `columnIdentity()`                  |
  | `record-details` / `record-related-list` | `field \|\| name (\|\| key)`                   | `columnIdentity() (\|\| key)`       |

  `accessorKey` keeps its precedence in `RelatedList` — it is TanStack Table's
  column key, not ObjectStack metadata identity, and only the `field || name`
  tail was converged. `key` stays a tail fallback in `ObjectTree` and
  `record-related-list` for the same reason: it is a generic entry key.

  Two incidental fixes that TypeScript surfaced once the resolver stopped
  returning `any`: ListView's filter-field options and its hide-fields popover
  both built entries keyed `undefined` for a column with no resolvable identity.
  Those entries could never match a column; they are now dropped.

  **Inventory re-triage.** PR1 recorded 24 family members. Two were mis-classified
  and are reclassified here rather than converged — reading what they actually
  feed shows they are not column reads at all:

  - `ViewPreview.tsx` adapts a ViewItem **form** section to what `object-form`
    selects by (`field` → `name`) — the #3090 two-layer join.
  - `SchemaForm.tsx` renders an arbitrary metadata **array** into a popover
    summary and guesses at a display key; the entries are validations, actions,
    or whatever the JSON schema declares.

  So the family was 22, and it is now **0**. The ratchet asserts that, asserts
  each converged surface actually routes through the shared reader (a surface
  that dropped identity resolution instead of converging it goes red), and pins
  `accessorKey`'s precedence in `RelatedList`.

- 9eb932b: fix(console): three real-user console failures — 403 blamed on the network, ⌘K search capped at 8 objects, nav gating fields inert

  1. **List error panel classifies the failure** (`plugin-list`, `i18n`): a 403/401 from the data source used to render the same "check your connection" copy as a genuine outage, sending users to debug their network while the server was correctly denying access. The panel now classifies by `httpStatus`/`status`/`statusCode`, the `PERMISSION_DENIED`/`UNAUTHORIZED` error codes, or an `HTTP <status>` message prefix, and renders dedicated permission-denied / sign-in-required copy (all nine locales).

  2. **⌘K / full-page search scope is no longer truncated** (`react`): `maxObjectsQueried` caps the per-object fanout fallback, not the search scope — it used to slice the candidate pool itself, so the `objects` whitelist sent to the platform's `/api/v1/search` only ever named the first 8 nav objects. Which sidebar group came first decided which records were findable; everything later in the nav was unsearchable no matter what the user typed.

  3. **Nav gating fields finally gate** (`app-shell`): `evaluateVisibility` only evaluated `${…}` template strings, so the `{ dialect: 'cel', source }` envelopes the spec normalizes every authored `visible` predicate into fell through to a blanket "visible" — a constant-false predicate still rendered for everyone. It now delegates to `ExpressionEvaluator.evaluateCondition`, which routes CEL envelopes to the canonical `@objectstack/formula` engine. And the sidebars' `requiredPermissions` check treats a bare name as an ADR-0066 system capability (union of the user's permission-set `systemPermissions` from `/me/permissions`) — the same subset rule the server applies to `AppSchema.requiredPermissions` — instead of misreading it as `can(<name>, 'read')`, which had degraded `requiredPermissions` into a hide-from-everyone switch (admins included). The `object:action` form and the legacy object-read fallback keep working.

- 7f0252e: fix(list,data-objectstack,types): exporting a searched list no longer downloads the unsearched superset

  The server-streamed export mirrored the view's `filter` and `sort`, and the
  code comment claimed that made the file match the screen:

  > Mirrors the active view's filter + sort so the exported file matches what the
  > user sees.

  It mirrored one half. There was no way to carry the term a user had typed into
  the search box — `ExportDownloadRequest` had no field for one — so exporting
  during a search produced **more rows than the list showed**, in a file that
  looks authoritative, with nothing indicating the difference. The client-side
  fallback was always correct (it serializes the already-searched `data`); only
  the server path was wrong, and it is the one that handles xlsx.

  Same family as a dropped filter (objectstack#3948, objectstack#4181): a
  plausible answer that is quietly broader than the one asked for.

  - `ExportDownloadRequest` gains `search` / `searchFields`.
  - `ObjectStackAdapter.exportDownload` sends them as `search=` / `searchFields=`,
    trimming the term and omitting both when it is blank (`searchFields` alone
    means nothing).
  - `ListView` passes the active `searchTerm` and the view's `searchableFields`,
    and both are now in the export callback's dependency array — a stale closure
    would export the wrong row set.

  Requires a server with objectstack#4230. Older servers ignore unknown query
  params on this route, so they keep today's behaviour rather than erroring.

  **Also: the filter merge is no longer written twice.** The three filter sources
  (view filter, filter-panel group, per-field user filters) were merged by
  verbatim copies in the data fetch and in the export — two copies that must
  agree, deciding respectively what the user _sees_ and what they _download_.
  Both now call `buildEffectiveFilter`. This is a pure extraction: the copies did
  agree, and the four parity tests added for it pass against the old code too.
  They exist to keep it that way — the adapter's duplicated filter-shape check
  had already drifted apart unnoticed (#3072).

- c4d7b20: fix(view,list,core): a view's filter no longer disappears, or arrives as a predicate on columns that don't exist

  Sweeping the other `$filter` producers after #3078 turned up two live defects in
  `ObjectView`, which fetches its own data for calendar / kanban / gallery /
  timeline (grid delegates to `ObjectGrid`).

  **1. An object filter was dropped, and only for non-grid views.**
  `table.defaultFilters` is declared `Record<string, any>`, and the merge tested
  `baseFilter.length > 0` — `undefined > 0` for an object. So the filter vanished
  and the view returned **every record**. `ObjectGrid` assigns the same value
  straight to `params.$filter`, so one view definition filtered correctly as a
  grid and returned everything as a calendar.

  **2. Rule objects were spread into the `and`, not wrapped.**
  `['and', ...baseFilter, ...userFilter]` is only correct when the source is an
  array of AST nodes. `activeView.filter` is a spec `ViewFilterRule[]`, so
  spreading put bare rule objects where the AST expects nodes:

  ```js
  isFilterAST([
    "and",
    { field: "stage", operator: "eq", value: "won" },
    ["owner", "=", "me"],
  ]);
  // false → 400 since objectstack#4121
  parseFilterAST(same);
  // {$and:[{field:'stage',operator:'eq',value:'won'}, {owner:'me'}]}
  ```

  That second line is a predicate over three columns named `field`, `operator`
  and `value` — which don't exist.

  > **Correction.** The first version of this note said the spread was "reachable
  > whenever a view with a filter meets a user filter value". That was wrong for
  > `ObjectView`: the branch required a non-empty user filter, and nothing ever
  > wrote the state it was built from, so it could never run. The shape is
  > genuinely broken — a live server answers it with a 400 — and the adapter-level
  > defence added alongside is still warranted for any producer that emits it, but
  > **this particular site was dead code, not a live defect.** Defect 1 above was
  > live: it sat on the always-taken path. The dead machinery behind the wrong
  > claim is removed in a follow-up.

  New in `@object-ui/core`: `toFilterNode` normalizes one source (rule array / AST
  / MongoDB object) and `mergeFilterNodes` combines sources as siblings under one
  `and`. `ObjectView` and `ListView.buildEffectiveFilter` both use them, so the
  three filter shapes are reconciled in one place instead of by hand at each
  renderer.

  `ObjectStackAdapter` also now translates a bare rule object sitting directly
  under a logical node — the chokepoint defence for any producer still emitting
  the spread shape. Only rule-_shaped_ objects are touched; a child with no
  `field` is a genuine MongoDB condition and passes through untouched.

  **Correcting a comment shipped in #3078.** `buildEffectiveFilter` documented the
  dropped-object case as unreachable, "nothing in this repo produces one for a
  list view". That was wrong: `ObjectView` passes `mergedFilters` straight into
  that schema's `filter`, and its last fallback is `table.defaultFilters`. The
  case is now handled rather than explained away.

  Verified with 19 tests across the four packages; reverting each source file
  fails the ones that cover it. Emitted filters are asserted against the spec's
  own `isFilterAST` / `parseFilterAST`, including an executable pin on what the
  old spread shape produced.

- 2d5d594: fix(list,detail): sorting a lookup column no longer orders by an invisible key — #3096

  A relational column (`lookup` / `master_detail` / `user` / `tree`) never holds
  the string its cell shows: it holds the `$expand`-ed record, or a raw foreign-key
  id whose label was resolved separately. Every sort path took that raw value as
  its key, so the column of names came back in an order with no relation to the
  names — sorting looked broken, with nothing saying the key was something else.

  The two halves are fixed differently, because they can order by different things:

  - **Client-side sorts** (grid column headers, any `data-table`, a non-windowed
    related list) now key off the label the cell renders, via the new
    `getSortValue` / `compareSortValues` in `@object-ui/core` — which resolves an
    expanded record through `getRecordDisplayName` (ADR-0079), so the sort key and
    the lookup cell agree on which field names a record. This replaces two broken
    comparators: `a[col] < b[col]` is always false between two objects (the
    comparator collapsed to a constant and permuted the rows), and
    `String(a[col])` is `"[object Object]"` (every row compared equal, so the sort
    silently did nothing).
  - **Server `$orderby` sorts** cannot be fixed here — the key is the stored id by
    construction, and `objectstack#4256` settled that no relation join is coming.
    So those entry points stop offering the illusion: the ListView toolbar sort
    picker withholds relational fields and explains why (pointing at a formula
    field as the supported way to sort by a related name), and a windowed related
    list renders no sort button for them.

  A relational field the view's CURRENT sort already uses stays listed, labelled
  `(by ID)`, so view metadata authored or saved with such a sort round-trips
  instead of rendering a blank row and losing the sort on the next edit.

## 17.0.0

### Minor Changes

- 2735de6: feat: render the server's effective API operation set (#3391 PR-4)

  The frontend now consumes the per-object **effective API operation set** the
  server resolves (from `/me/permissions` `apiOperations`, framework #3391) —
  never the raw `apiMethods` — so Import/Export/New/Edit/Delete buttons match what
  the server will actually admit, and a 405 import refusal shows a dedicated
  message instead of silently falling back.

  - **core** `resolveCrudAffordances(obj, effectiveApiOperations?)` — new optional
    second argument intersects each affordance bit with its API operation
    (create/import→create/import, edit→update, delete→delete, exportCsv→export).
    Omitting it (old backend / no effective set) leaves affordances unchanged.
  - **permissions** — `/me/permissions` response carries per-object
    `apiOperations`; `PermissionContextValue.getObjectApiOperations(object)`
    exposes it (undefined when absent → callers keep current behavior); `check()`
    maps `import→allowCreate`, `export→allowRead`.
  - **app-shell** `ObjectView` intersects its toolbar affordances with the object's
    effective operations (Import); the platform-admin identity-import bypass is
    unaffected.
  - **plugin-list** `ListView` / **plugin-grid** `ObjectGrid` gate the Export
    button (and export handler) on effective `export`; `plugin-grid` gains the
    `@object-ui/permissions` workspace dependency.
  - **plugin-grid** `ImportWizard` — a 405 / `OBJECT_API_METHOD_NOT_ALLOWED`
    import refusal is detected by a new `isImportNotAllowed` predicate at every
    catch site (async, sync, dry-run) and STOPS with a dedicated
    `grid.import.notAllowed` message (10 locales + fallback dict) — it never falls
    back to the sync/legacy path (which 405s too), distinct from the 404
    route-absent fallback.

  Backward-compatible: a missing effective set (unrestricted object, older
  backend, or no permission provider) preserves the current default-allow
  behavior everywhere.

- ba45145: feat: gate list row Edit/Delete and bulk delete on the server's effective operation set (#3720)

  The **fourth** surface #3391 left open. The three earlier rounds — the toolbar
  (objectui#2823), detail/form (#3546, objectui#2832 + #2876) and related lists
  (#3546) — all route through `resolveCrudAffordances`. The main list's **row
  CRUD** does not: it has its own resolver (`plugin-grid`'s
  `resolveRowCrudAffordances`), so none of those rounds ever reached it.

  Its gate was `operations ?? { update: !!onEdit, delete: !!onDelete }` — and
  `ObjectView` wires `onEdit`/`onDelete` unconditionally while view JSON rarely
  declares `operations`, so it was effectively always-on. A caller whose effective
  set carried neither `update` nor `delete` still got the row kebab's Edit/Delete
  **and** the bulk delete, the most destructive affordance on the list.

  - **plugin-grid** `resolveRowCrudAffordances` now takes `managedBy` and
    `effectiveApiOperations` and resolves the object verdict through the shared
    `resolveCrudAffordances` policy — so the row gate is the SAME decision the
    toolbar, record header, form and related lists make. It also returns
    `objectCanDelete`, the object-level delete verdict that bulk delete gates on
    (bulk rides `onBulkDelete`, a different callback from the row `onDelete`).
  - **plugin-grid** `ObjectGrid` threads its existing `effectiveApiOps` — until
    now fed only to Export — into the row gate, and applies the delete verdict to
    bulk delete: the implicit `['delete']`, an author-declared
    `bulkActions: ['delete']`, and any `bulkActionDefs` entry with
    `operation: 'delete'`. A declared bulk action is a _wiring_ declaration, not a
    permission grant. Custom action ids and non-delete operations pass through
    untouched.
  - **plugin-list** `ListView`'s own bulk bar (the non-grid views — kanban /
    calendar / gallery; the grid path delegates to `ObjectGrid`) drops its
    built-in `delete` under the same verdict.

  Also closes the ADR-0103 gap on this chain: `rowCrudAffordances` documented the
  bucket lock as "applied upstream via the view's `operations.*`", but the
  all-open default meant it never was — an engine-owned `system` / `append-only` /
  `better-auth` object leaked a generic row Edit/Delete that the engine rejects
  (`assertEngineOwnedWriteAllowed`). Running the shared policy applies it, and a
  `userActions` opt-in still re-opens it (e.g. `sys_user`'s `edit`).

  Same semantics as the earlier rounds: **intersection, never union** — a server
  grant cannot re-open what the bucket or `userActions` closed, and a
  `userActions` opt-in cannot survive a server denial. A missing effective set
  (unrestricted object, older backend, or no `PermissionProvider`) preserves the
  current behavior.

- cd09a7b: refactor(views): ListView reads the spec-canonical `columns`, with legacy `fields` folded in one normalizer (#2890 scope A step 1)

  `ListViewSchema` has been derived from `@objectstack/spec/ui` since #2231, but
  the renderer still spoke objectui's own vocabulary for the same concepts. First
  rename closed: **`fields` → `columns`**.

  Legacy acceptance does not disappear — stored view metadata in user databases
  carries `fields` — but it now lives in exactly one place instead of being
  re-implemented per read-site:

  - **New `normalizeListViewSchema` (`@object-ui/core`)** folds `fields` into
    `columns` (canonical wins when both are present) and drops the legacy key, so
    a read-site that was missed fails loudly instead of quietly taking the legacy
    path. It also absorbs the `viewType` renderability default ListView applied
    inline. Non-mutating, idempotent, and returns its input by reference when
    there is nothing to fold, so ListView's downstream memos keep a stable
    dependency identity.
  - **`ListView` normalizes once at the component boundary**, before anything
    reads the schema. This is what guarantees the fold runs: nothing on the render
    path parses view metadata through zod (the zod schemas serve the CLI
    validator, the VS Code extension and tests), so a `z.preprocess` on
    `ListViewSchema` — spec-side or local — would never execute.
  - **Producers emit `columns`**: `ObjectView`'s `renderListView` payload,
    `ObjectDataPage`, `InterfaceListPage` and the `list-view` registry defaults
    had been _downgrading_ already-canonical `columns` config back to `fields`.

  Two latent inconsistencies go away with it: the filter builder's
  objectDef-not-loaded fallback now resolves `ListColumn.field` (it read only
  `name`/`fieldName`, so object-form columns produced unnamed filter entries), and
  the column list no longer depends on which of the two keys a host happened to
  emit.

  `fields` stays declared on `ListViewSchema` and in the drift guard's sanctioned
  set — it is still valid input, and `@objectstack/spec`'s `react-blocks.ts`
  sanctions it as the React-tier `<ListView fields>` prop — but it is input-only.

- f1abf0e: fix(views): ListView reads the spec-canonical `filter`, so a view's base filter reaches every visualization (#2890 scope A step 4)

  Third rename in the ListView vocabulary migration: **`filters` → `filter`**. Unlike
  the first two this closes a live bug, because the fork was asymmetric.

  `ListView` was the **only** surface in the repo reading `filters`. Every child
  view — `ObjectGrid`, `ObjectGallery`, `ObjectKanban`, `ObjectCalendar`,
  `ObjectGantt`, `ObjectMap`, `ObjectTree`, `ObjectChart` — reads `filter`, and
  `ListView` handed them `filters`. Wherever a child fetches its own rows instead
  of receiving `ListView`'s, the view's base filter was silently dropped:

  - **a `chart` list view aggregated the whole object.** The chart branch built an
    `object-chart` node with `filters:`; `ObjectChart` reads `schema.filter` and
    never read `filters`, so a chart view with a base filter charted unfiltered
    totals.
  - the same applied to any of the other view components rendered standalone from
    a list-view-shaped config.

  Conversely, a **spec-authored** list view — one carrying `filter`, which is what
  the spec says and what `runtime-metadata-persistence` and "Save as view" already
  persist — rendered **unfiltered** in `ListView`, because nothing read that key.

  The fold is a key rename only. Both keys carry an ObjectQL FilterNode array
  everywhere in objectui; every consumer passes the value straight to `$filter`.
  (The spec types `filter` as `ViewFilterRule[]` — `{field, operator, value}`
  objects — so objectui's field is typed from the spec but used as something else.
  That mismatch is real and left alone here: converting formats inside a
  vocabulary fold would change what reaches the data source.)

  Also collapses a duplicated computation in `app-shell`'s `ObjectView`, which
  computed the same effective filter **twice** — once as `filter` for the child
  views, once as `filters` for `ListView` — with the two copies subtly different
  (only one fell back to `listSchema.filter`; only the other ran token
  substitution over the URL filters). There is now one computation, keeping both
  behaviors.

  `filters` stays declared on `ListViewSchema` and in the drift guard's sanctioned
  set — stored views carry it and it is still valid input — but it is input-only.

- f05b84e: refactor(views): ListView resolves density from the spec-canonical `rowHeight` (#2890 scope A step 2)

  Second rename in the ListView vocabulary migration: **`densityMode` → `rowHeight`**,
  folded in the same `normalizeListViewSchema` that step 1 introduced.

  Unlike `fields`/`columns` this is not a pure alias — the two vocabularies are
  different sizes. The spec has five row heights (`compact`/`short`/`medium`/
  `tall`/`extra_tall`); ListView's toolbar offers three densities
  (`compact`/`comfortable`/`spacious`). Both directions now live in one place as
  `DENSITY_MODE_TO_ROW_HEIGHT` / `ROW_HEIGHT_TO_DENSITY_MODE`, chosen so a fold
  followed by a read is a round trip (`spacious` → `tall` → `spacious`), with the
  narrowing collapse (`short` → `compact`, `extra_tall` → `spacious`) stated once
  instead of being re-derived per call site.

  Two behavior fixes fall out of it:

  - **Precedence is no longer inverted.** `ListView` read `densityMode` _first_, so
    a view carrying both keys rendered the legacy value — backwards from every
    other legacy/canonical pair in the schema. The canonical key now wins.
  - **The toolbar stops re-seeding the legacy key.** `ObjectView`'s
    `onDensityChange` persisted `densityMode` into stored view metadata on every
    density toggle, so the legacy vocabulary kept regrowing underneath the
    migration. It persists `rowHeight` now.

  `densityMode` stays declared on `ListViewSchema` and in the drift guard's
  sanctioned set — stored views carry it and it is still valid input — but it is
  input-only.

### Patch Changes

- ab46110: fix(list): show the real match total in the record-count status bar under server pagination

  The Airtable-style record-count bar read `data.length`, but under server-side
  pagination (#2212) `data` is only the current page window — so a 158-row result
  paginated 100/page reported "100 条记录" on page 1 and "58 条记录" on page 2,
  never the true total. There was no other place to see how many records the
  query matched.

  The bar now shows the server's grand total (`serverTotal`) when known, falling
  back to `data.length` when the whole result set is in memory (non-paginated,
  grouped and non-grid views are unchanged — `serverTotal` is null there, so the
  count is identical to before). Browser-verified against the showcase contacts
  list: the bar reads "158 条记录" and stays stable across pages, and switching to
  grouped/other views correctly resets to the loaded count.

- 7d46648: fix(hooks): stop calling translation hooks inside try/catch (objectui#2879)

  Eleven call sites wrapped a React hook in `try`/`catch` to make it
  "provider-safe". `useObjectTranslation` and `useObjectLabel` already are — they
  read context optionally and fall back to react-i18next's global instance, and
  never throw. The `catch` bought nothing and cost correctness: a throw _after_
  the hook ran desyncs hook order on the next render, because React matches hooks
  positionally. objectui#2595/#2596 fixed exactly this in `@object-ui/i18n`'s
  `createSafeTranslation`; nine plugin-local re-implementations kept their own
  copy of the bug, and two more (`ObjectTimeline`, `ObjectView`) were found by the
  new lint rule below — `ObjectView` had even suppressed
  `react-hooks/rules-of-hooks` inline to keep it.

  - Six exact re-implementations now delegate to `createSafeTranslation`:
    `plugin-detail`, `plugin-timeline`, `plugin-list`, `plugin-calendar`,
    `plugin-grid`'s `ObjectGrid`, `plugin-designer`.
  - `components`' `data-table` also delegates; `createSafeTranslation` now
    returns `language` alongside `t` so consumers that localize dates don't need
    a second hook call. Purely additive.
  - `plugin-gantt` and `plugin-grid`'s `ImportWizard` keep their local hooks —
    they fall back _per key_, which a single-probe factory cannot express and
    which their comments justify (a host dictionary that covers common keys but
    lags on newer ones). Only the `try`/`catch` is removed.
  - `ObjectTimeline` and `ObjectView` call the hook directly and probe the
    returned value, mirroring `useSafeFieldLabel`.

  Adds `object-ui/no-try-catch-around-hook` (error) so a twelfth copy fails CI.
  It only matches `use*` names, accepts member calls solely on `React` (so
  `vi.useRealTimers()` is not a hook), and resets its try-depth inside nested
  functions (so `renderHook(() => useThing())` inside a `try` is fine) — both
  false positives were real code in this repo and are pinned in the rule's tests.

  `eslint-rules/**/*.test.js` matched no vitest project glob, so the local
  plugin's specs had never run in CI. They are now included; all three pass.

  `ObjectTimeline`'s test mock of `@object-ui/react` omitted `useObjectLabel` —
  the removed `try`/`catch` had been silently absorbing that gap. The mock is now
  complete.

- 8aae006: fix(views): the five per-view-type configs speak the spec vocabulary (#2231 phase 3)

  `kanban`/`calendar`/`gantt`/`gallery`/`timeline` on `ListViewSchema` were the last
  hand-written forks left after #2882 — and the fork was not cosmetic: objectui named
  the same concepts differently from `@objectstack/spec/ui`, and several read-sites
  only understood one of the two dialects. Two of those gaps were live bugs.

  **Kanban lanes ignored the spec key.** `ListView` gated the Kanban tab on
  `groupByField || groupField` but rendered lanes off `groupField` alone. A config
  authored with the spec key — which is exactly what the product's own
  `CreateViewDialog` emits — offered the tab and then grouped by whatever
  `detectStatusField()` guessed. The spec's `columns` (the fields shown on each card)
  was also spread onto the board verbatim, where `columns` means _lanes_, so
  `ObjectKanban` built lanes with `undefined` id and title. `columns` now maps to
  `cardFields` and the vocabulary keys are stripped from the passthrough.

  **Timeline lost every spec key in app-shell.** `ObjectView`'s `timeline` branch was
  a three-key whitelist while its `gallery`/`gantt` siblings had already been fixed to
  spread-first, so a stored `timeline: { startDateField, endDateField, groupByField,
colorField, scale }` arrived with only `titleField` and an axis pinned to the
  `'due_date'` fallback.

  Also: `plugin-view`'s `ObjectView` now reads `gallery.coverField` and
  `timeline.startDateField` (it only understood the legacy aliases), and the dead
  `gallery.subtitleField` is removed — three producers computed it and `ObjectGallery`
  never read it.

  The schema side now derives from the spec configs (`.partial()`, since the product
  authors partial configs and spec marks `columns`/`titleField`/`startDateField`
  required). `gantt` needed no local schema at all. The pre-#2231 names
  (`groupField`, `cardFields`, `imageField`, `dateField`) remain accepted as deprecated
  aliases so stored views keep validating; the spec key wins wherever both appear.
  `calendar.defaultView` stays local — it has no spec counterpart.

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
  - @object-ui/mobile@17.0.0

## 16.1.0

### Patch Changes

- ebe6494: chore(lint): clear the baseline lint errors in nine more packages (objectui#2713 Wave 2)

  Second wave of the #2713 lint-gate restoration (after #2730). These nine package
  lints were red at baseline on `main`, so their per-package `lint` gate could not
  catch new violations. Cleared every **error** (no behavior change; warnings out
  of scope):

  - **`react-hooks/rules-of-hooks`** (`i18n`, `plugin-grid`, `plugin-view`,
    `plugin-list`) — translation helpers (`useSafeFieldLabel`,
    `useRowActionTranslation`, `useViewLabel`, `useViewTabLabel`, `useMoreLabel`)
    wrapped a provider-safe hook (`useObjectTranslation`/`useObjectLabel`, which
    never throw) in try/catch; removed the wrapper (the same fix #2709 applied in
    fields). `plugin-kanban` `ObjectKanban` moved its `if (error)` early return
    below the `useCallback` so hooks run unconditionally. `collaboration`
    `__unsafe_usePresenceContext` keeps its deliberate danger-prefix name via a
    justified scoped disable.
  - **`react-hooks/static-components`** (`layout`, `plugin-list`, `plugin-report`)
    — dynamic-icon / registry lookups (`resolveIcon`, `useRegistryComponent`) are
    stable component references, not components created during render → scoped
    disable with justification. `plugin-charts` `TreemapCell` was a _genuine_
    inline component and is hoisted to module scope (it is purely props-driven).
  - **`no-irregular-whitespace`** (`plugin-grid` `ImportWizard`) — the literal
    U+FEFF BOM prepended to exported CSV/text blobs (so Excel detects UTF-8) is
    now written as the `﻿` escape: byte-identical at runtime, no literal
    irregular-whitespace character in source.
  - **`no-useless-assignment`** (`plugin-grid` `BulkActionDialog`) — dropped a
    dead `= null` initializer that the exhaustive `switch` (incl. `default`)
    overwrites before it is read.
  - **`no-unsafe-function-type`** (`plugin-view` `ViewTabBar`) — the dnd-kit
    render-prop `listeners` map is typed `Record<string, (...args: any[]) => void>`
    instead of bare `Function`.
  - **`no-require-imports`** (`plugin-kanban`, `plugin-view` tests) — hoisted
    `vi.mock` factories use an `async` factory with `await import('react')`.

## 16.0.0

### Patch Changes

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
  - @object-ui/mobile@16.0.0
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
- @object-ui/mobile@15.0.0

## 14.1.0

### Minor Changes

- dea65f7: Unify the list-view conditional tier onto the canonical CEL engine (#1584).

  Conditional formatting (list / grid / kanban) and row-action `visible` /
  `disabled` predicates are now evaluated by `@objectstack/formula`'s
  `ExpressionEngine` — the same engine the server uses — instead of the legacy
  JS-dialect `ExpressionEvaluator`, matching how `@objectstack/spec` already types
  these surfaces (`ExpressionInputSchema` / CEL). The whole platform now speaks one
  expression dialect (framework ADR-0058).

  - `@object-ui/core`: new `evalRowPredicate` + `resolveConditionalFormatting`
    helpers (next to `evalFieldPredicate`). One implementation of all three
    formatting rule shapes; dialect routing (a `{ dialect: 'cel' }` envelope is
    always CEL; a bare string is CEL unless it carries legacy-only syntax
    (`${…}` / `===` / `?.` / `.includes()`), which routes to the old engine with a
    one-time deprecation warning); the native `{ field, operator, value }` form is
    translated to CEL.
  - `@object-ui/react`: new `useRowPredicate` hook (canonical CEL, ambient
    predicate scope merged).
  - Consumers converged: `ListView.evaluateConditionalFormatting` (thin wrapper,
    export kept), `ObjectGrid` row styling (inline copy removed), kanban card
    styles, and the grid / data-table row-action menus. `plugin-view`'s kanban
    branch now forwards top-level `conditionalFormatting` (previously dropped).
  - Row-action `visible` fails **closed** (broken predicate → hidden + warn);
    `disabled` fails soft. The CEL `in` operator (and list membership) now work in
    row predicates — the legacy engine could not parse them.
  - The legacy `FormField.condition: { field, equals/notEquals/in }` is retired to
    a CEL translation (back-compat preserved); `FieldDesigner` migrated to
    `visibleWhen`.

  Fully back-compat: existing conditional-formatting rules, row-action predicates,
  and form `condition` metadata keep working (translated / routed as needed).

- f0f10f5: feat(kanban): default lane field honours the ADR-0085 `stageField` role

  Kanban views without an explicit `groupByField`/`groupField` hard-coded their
  lane field to the literal `'status'` (in both app-shell's ObjectView options
  and plugin-list's ListView fallback) — ignoring the object's declared
  lifecycle and even inventing a field the object doesn't have. The default now
  resolves through the shared `stageField` detector:

  1. explicit view config (unchanged, always wins);
  2. the object's `stageField` semantic role;
  3. `stageField: false` → **no default lanes** (the status-shaped field is
     declared non-linear; the board renders its empty state until the view
     picks a lane field explicitly);
  4. else the shared name/type heuristic (status / stage / state / phase by
     name, then status/stage by type) — never a nonexistent field.

  `detectStatusField` moved from `@object-ui/plugin-detail` to
  `@object-ui/types` (new export, with the `StatusFieldSource` input type) so
  plugin-list and app-shell share the exact semantics; plugin-detail re-exports
  it unchanged.

  Also fixes ListView's pre-existing rules-of-hooks error while touching the
  file: `useListFieldLabel` wrapped `useObjectLabel()` in try/catch (hook-order
  desync risk; the hook is provider-safe) — same fix as objectui#2595's
  `useFieldLabel`.

  Behavior change is limited to kanban views with no explicit lane field on
  objects that either declare `stageField` (now honoured), declare
  `stageField: false` (now suppressed), or have no status-shaped field at all
  (previously grouped by a nonexistent `status` into one "undefined" lane; now
  an honest empty state). Objects with a real `status` field — the common case —
  are unchanged.

### Patch Changes

- 4b0aee6: Fix: a view declaring its `sort` in the `@objectstack/spec` bare-string
  top-level form (`sort: "name desc"` — `ListViewSchema.sort` is
  `string | Array<{field, order}>`) crashed ListView with
  "schema.sort.map is not a function". Found by the spec/renderer
  shape-mismatch audit that followed the dashboard filter-options crash.
  Sort parsing is now a single normalized `parseSortConfig` (exported) that
  accepts the bare string, legacy `"field desc"` array entries, and
  `{ field, order }` objects, and returns `[]` for malformed entries instead
  of throwing. The `@object-ui/types` declaration already carried the union —
  only the implementation missed the string branch.

## 14.0.0

### Patch Changes

- 05e56ca: 导出/导入模板的下载文件名与内容本地化。

  **导出文件名**:CSV/Excel/JSON 导出下载不再是 `<对象名>.<扩展名>`(如 `contracts.csv`),改为「对象显示名-视图名-时间戳.扩展名」(如 `任务-In Progress-20260714-153045.xlsx`);`exportOptions.fileNamePrefix` 配置仍优先(且作为完整前缀,不再追加视图名)。视图名与对象名重复时自动省略;`@object-ui/core` 新增 `buildExportFileName(ext, { prefix, label, objectName, viewLabel }, now?)` 与 `sanitizeFileNameBase(raw)`,ObjectGrid 与 ListView 的所有导出路径(服务端流式与前端兜底)统一走它。app-shell/plugin-view 的 ObjectView 现将当前视图的显示标签写进传给 ListView 的 schema(`label`),使导出文件名能区分同一对象的不同保存视图。

  **导入模板**:「下载模板」修复两处英文漏出——示例行的 select/多选取值改为优先取选项**显示标签**(如 `准备中`)而非 ASCII slug(`prepare`,服务端导入两者都接受);模板文件名本地化为 `{{object}}-导入模板.csv`(新增 i18n key `grid.import.templateFileName`,英文回退 `{{object}}-import-template.csv`)。

- b66d8ee: The list toolbar search button now shows the active keyword inline (mirroring
  the Sort button's count badge). Previously a search term restored from
  localStorage after navigating away and back kept filtering the list while the
  search popover stayed collapsed — the only cue was a slightly darker magnifier
  icon, so users couldn't tell a keyword filter was still active. The keyword is
  rendered (truncated at 8rem) next to the magnifier whenever a search is active,
  and clicking it opens the popover pre-filled for editing or clearing.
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
  - @object-ui/mobile@14.0.0
  - @object-ui/permissions@14.0.0

## 13.2.0

## 13.1.0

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
  - @object-ui/mobile@13.0.0
  - @object-ui/permissions@13.0.0

## 12.1.0

## 12.0.0

### Patch Changes

- Updated dependencies [226fde9]
- Updated dependencies [e36a9c7]
- Updated dependencies [e4de456]
- Updated dependencies [68e2d1c]
  - @object-ui/types@12.0.0
  - @object-ui/core@12.0.0
  - @object-ui/components@12.0.0
  - @object-ui/fields@12.0.0
  - @object-ui/mobile@12.0.0
  - @object-ui/permissions@12.0.0
  - @object-ui/react@12.0.0
  - @object-ui/i18n@12.0.0

## 11.5.0

## 11.4.0

## 11.3.0

## 11.2.0

## 11.1.0

## 7.3.0

## 7.2.0

## 7.1.0

## 7.0.0

### Minor Changes

- 053c948: feat: ADR-0047 — interface pages, visualization switcher, and Airtable-parity filters

  End-user interface/list pages reach full rendering and authoring parity:

  - **Spec tabs + visualization switcher** — `ObjectView` now forwards
    `viewDef.tabs` (stored/served but never rendered) and `viewDef.appearance`
    (`allowedVisualizations` whitelist), turning on the dormant `ViewSwitcher` when
    more than one type is whitelisted; effective options = author whitelist ∩
    capability-resolvable types (kanban needs `groupBy`, calendar a date field, …).
    `ListView` accepts the canonical `ViewFilterRule[]` tab-filter shape.
  - **User filters** — render only when `userFilters` is explicitly configured;
    selections (dropdown values + active tab) mirror into `uf_*` URL params and
    restore on load, so filtered lists survive reload and are shareable.
  - **Toolbar polish** — the visualization switcher becomes a compact right-side
    "Grid ▾" dropdown inside the tool cluster (no extra row); filter tabs and
    dropdown filters are mutually exclusive.
  - **Studio authoring** — a usable, schema-driven interface-page inspector
    (collapsible sections honoured, array-of-enum → multi-select, a None/Tabs/
    Dropdown `filter-mode` selector where None maps to ABSENCE of `userFilters`),
    and the Design/Preview tabs render the live list via `InterfaceListPage`
    (including a non-empty grid when the source view is hollow).

- 4eb9cb6: feat(plugin-tree): add a `tree` / tree-grid object view type

  Renders a self-referencing object as an indented, expand/collapse tree-grid —
  the right view for arbitrary-depth hierarchies (business unit / org chart,
  category trees, BOMs, nested comments) that fixed-depth grouping can't express.
  New `@object-ui/plugin-tree` package (`object-tree`/`tree`), `tree` added to the
  `ViewType` union, and dispatch wired through plugin-list `ListView` +
  app-shell `ObjectView` (the console path).

### Patch Changes

- 053c948: fix(plugin-list): gate speculative `$select` fields by the object's real schema

  A list view auto-includes view-binding fields (kanban `groupBy`, calendar/gantt/
  timeline dates, gallery image, timeline status/priority) in `$select` so
  alternate view modes render populated. These were added unconditionally on the
  assumption that "the projection ignores unknown names" — but some backends
  (notably the cloud multi-tenant runtime) reject an unknown `$select` column with
  an EMPTY result set, so a single phantom field zeroed the whole list (an AI-built
  `product` view requesting `status`/`due_date`/`image` showed "no data" though
  rows existed). The speculative additions now go through `addSpeculative()`, which
  keeps only fields present in the object schema; user-declared columns and expand
  roots are untouched.

- db8cd00: feat(app-shell): global settle signal (window.\_\_objectui) + region aria-busy (ADR-0054 Phase 3)

  Adds a single machine-readable "is the app idle?" predicate (ADR-0054 C5). The
  data layer wraps the adapter's `fetch` to count in-flight requests, mirrored onto
  `window.__objectui` with live `idle` / `pendingRequests` getters plus `whenIdle()`
  and `subscribe()`. New `useSettleSignal()` React hook and lower-level exports
  (`getPendingRequests`, `subscribeSettle`, `whenIdle`, `withSettleSignal`,
  `installSettleSignalGlobal`). The list view and record-picker results regions now
  set `aria-busy` while fetching and `data-state="loading|idle"` for region-level
  waiting. Lets an automated (AI) driver wait for settle instead of hardcoding
  timeouts.

- Updated dependencies [5976ba3]
- Updated dependencies [a00e16d]
- Updated dependencies [eaccefd]
- Updated dependencies [f7f325d]
- Updated dependencies [c12986e]
- Updated dependencies [71d7ce0]
- Updated dependencies [053c948]
- Updated dependencies [89e113c]
- Updated dependencies [ddbe4a2]
- Updated dependencies [2d47e94]
- Updated dependencies [9049bbe]
- Updated dependencies [77cc6bb]
- Updated dependencies [6c0c92c]
- Updated dependencies [97c6831]
- Updated dependencies [cb2fdb1]
- Updated dependencies [c3749eb]
- Updated dependencies [c09f44e]
- Updated dependencies [6cfa330]
- Updated dependencies [ad8ade6]
- Updated dependencies [d54346c]
- Updated dependencies [5332639]
- Updated dependencies [3870c20]
- Updated dependencies [2eb3096]
- Updated dependencies [b88c560]
- Updated dependencies [0ad72a6]
- Updated dependencies [bd398df]
- Updated dependencies [3fa23a7]
- Updated dependencies [18d0339]
- Updated dependencies [66ed3ad]
- Updated dependencies [c6445b6]
- Updated dependencies [80c133c]
- Updated dependencies [5e1b838]
- Updated dependencies [59b6bbb]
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
- Updated dependencies [2f31406]
- Updated dependencies [18728c1]
- Updated dependencies [8d1195d]
  - @object-ui/core@7.0.0
  - @object-ui/components@7.0.0
  - @object-ui/react@7.0.0
  - @object-ui/i18n@7.0.0
  - @object-ui/types@7.0.0
  - @object-ui/fields@7.0.0
  - @object-ui/mobile@7.0.0
  - @object-ui/permissions@7.0.0

## 6.2.3

## 6.2.2

## 6.2.1

## 6.2.0

## 6.1.0

## 6.0.4

## 6.0.3

## 6.0.2

## 6.0.1

## 6.0.0

### Patch Changes

- @object-ui/types@6.0.0
- @object-ui/core@6.0.0
- @object-ui/i18n@6.0.0
- @object-ui/react@6.0.0
- @object-ui/components@6.0.0
- @object-ui/fields@6.0.0
- @object-ui/permissions@6.0.0
- @object-ui/mobile@6.0.0

## 5.4.2

## 5.4.1

## 5.4.0

## 5.3.2

## 5.3.1

## 5.3.0

## 5.2.1

## 5.2.0

### Minor Changes

- fe63b8c: Gallery cards now prefix numeric / currency / percent fields with their
  translated field label.

  The card layout in `ObjectGallery` previously dropped every label,
  relying on each cell renderer to be self-describing. That works for
  status badges, phone links, email links, and dates — but for bare
  numbers a row like `5,000,000 / 250` gives the user no clue whether
  those are revenue, headcount, pipeline value, or close-date.

  We now auto-prepend a small muted field label for the low-semantic
  renderer types (`number`, `currency`, `percent`, `integer`, `decimal`).
  Self-describing types are unchanged. The label is routed through the
  i18n field-label dictionary so authored objects with translated labels
  render consistently with the detail page.

### Patch Changes

- 87bc8ff: `DataEmptyState` (re-exported as `EmptyState`) is now the canonical
  platform primitive for "no records / no data" states. Two new props
  keep it flexible enough to absorb the hand-rolled variants that lived
  in `plugin-list`, `plugin-kanban`, and `plugin-dashboard`:

  - `showIcon?: boolean` — drops the icon container entirely. Used by the
    kanban board-level empty banner, which is a status banner rather than
    a true empty-state.
  - `iconWrapperClassName?: string` — overrides the default muted rounded
    square. Pass `""` to render the icon raw (used by `ListView`'s grid
    empty state, which uses a large standalone glyph).

  Adopters:

  - `plugin-list` (`ListView` grid empty-state) — preserves the existing
    large icon, title, message, add-record button and `data-testid`s,
    but delegates the structural markup to `DataEmptyState`.
  - `plugin-kanban` (board-level "all columns empty" banner) — keeps the
    dashed border + `role="status"` / `aria-live="polite"` semantics.
  - `plugin-dashboard` (`PivotTable` zero-rows branch) — keeps the
    custom 4-quad SVG icon and `pivot-empty-state` test id.

  No public-API change for consumers; the older inline markup is gone
  but the rendered output, translation keys, and test hooks are
  preserved.

- 50cdefd: Gallery cards no longer render a giant gradient letter placeholder when
  the configured `coverField` has no populated values anywhere in the
  dataset. Previously, simply declaring `gallery.coverField` would force
  the cover area on even when every record's image was null/empty, producing
  oversized 200×200 "C" / "A" letter blocks that dwarfed the actual card
  content (the Contact and Account card views in the CRM example were the
  most visible offenders).

  The configured-but-empty state now matches the unconfigured state:
  collapse the cover area, render a compact title-plus-fields card.
  When at least one record in the dataset has a cover image, the cover
  area still renders for all cards so heights stay consistent.

## 5.1.1

## 5.1.0

### Minor Changes

- 8fd863e: Platform highlight + list polish:
  - **deriveHighlightFields**: extended the preferred-field list (close_date, due_date, account, contact, …) and now skips fields whose declared type is not "highlight-friendly" (textarea, markdown, json, boolean, rich-text, etc.). Untyped legacy fields still pass through. Prevents long-form/structural fields from ending up in the highlight strip on objects with sparse metadata.
  - **ListView bulk-action labels**: bulk-action buttons now resolve their labels through `actionLabel(objectName, action, fallback)` so they pick up app-supplied translations under `_actions.<name>.label`, matching the detail-page page-header overflow menu. Falls back to the previous title-cased string when no resource is found.

## 5.0.2

## 5.0.1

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
  - @object-ui/i18n@5.0.0
  - @object-ui/react@5.0.0
  - @object-ui/types@5.0.0
  - @object-ui/fields@5.0.0
  - @object-ui/core@5.0.0
  - @object-ui/mobile@5.0.0
  - @object-ui/permissions@5.0.0

## 4.8.0

### Minor Changes

- 3a17c8d: Mobile UI: aggressive chrome reduction to match real mobile-app conventions.

  Real mobile CRMs (Salesforce, HubSpot, Notion, Linear) keep one row of
  chrome on phones: title + 1 primary action, plus content. We were
  shipping ~5 rows of toolbars + chips + tabs above the data. This commit
  hides the desktop-only chrome at the `<sm` breakpoint:

  - **ListView**: TabBar (view switcher), UserFilters chip row, quick-filters
    chip row, Sort button, list-scoped Search popover, and the
    (newly-added) mobile-only ViewSettingsPopover gear are all hidden on
    phones. Only the **Filter** icon survives on mobile — paired with the
    global ⌘K top-bar search, that is the entire mobile control surface.
  - **Kanban**: previous commit replaced verbose swipe text with a dot
    indicator; that stands.
  - **ObjectView page header**: the Import (CSV upload) button is hidden
    on mobile — CSV import is a desktop workflow.

  Net effect on a 390px viewport: ListView toolbar collapses from
  ~10 controls (5 chips + 5 icons) to a single Filter icon next to the
  title; the body of the page is reachable without scrolling past 3 rows
  of chrome.

  Desktop and tablet behavior is unchanged.

- 51e274a: feat(app-shell,plugin-list): mobile Airtable-style topbar + filter chip row

  Refactor mobile object-view layout to match the Airtable Interface
  pattern:

  - **AppHeader**: the mobile topbar's static page label is now a
    view-switcher dropdown (`<viewName> ▾`). Tapping opens a list of
    available views with icons + active-state checkmark. Falls back to
    plain text when only one view exists, or when the current page has
    no view-switching surface (Home, Settings, …).
  - **ObjectView**: drops the standalone mobile `sm:hidden` view-select
    row that previously lived between the desktop tab bar and the
    content area. View switching is now exposed exclusively via the
    topbar dropdown on mobile, eliminating the duplicated `object name`
    vs `view name` rows.
  - **ListView**: un-hides the `UserFilters` chip row on mobile.
    Single-line, horizontally scrollable, matches the Airtable Interface
    filter chip strip.
  - New lightweight `MobileViewSwitcherContext` provides a
    page → header data channel (no zustand dependency added).

  Net effect on mobile (390×844):

  ```
  ☰ 客户卡片 ▾                🔍 🔔 M    ← topbar
  类型 ▾  行业 ▾  是否活跃 ▾  更多 3 ▾  ⛛  ← chip row
  [content cards]                          ← content
                                    (+)    ← FAB
  [Leads | Accounts | Contacts | …]        ← bottom nav
  ```

- faba0e3: Mobile UX cleanup:
  - `app-shell/AppHeader`: hide the platform-logo, app-switcher pill, and
    intermediate path separators on mobile when inside an app route. The
    sidebar already exposes those affordances; the topbar now reads
    `☰ + page title + Search + Inbox + Avatar`.
  - `plugin-list`: replace the hidden mobile TabBar with a new compact
    `TabBarSelect` dropdown (current view name + chevron → menu of every
    view). Phone users keep view-switching without burning a row on chip
    pills. Desktop continues to render the inline TabBar.

## 4.7.0

### Minor Changes

- 186fb2b: Mobile UI optimization: declutter list & kanban on small screens.
  - **ListView toolbar** now auto-collapses HideFields / Group / Color / Density into a single settings gear at `<sm` breakpoints, even when `compactToolbar` is not enabled. Desktop behavior unchanged.
  - **Kanban board** replaces the verbose "← Swipe to navigate →" caption with a compact dot indicator that tracks which column is currently snapped into view. Hidden when there is only one column.

## 4.6.0

### Patch Changes

- 8f490ad: test(perms): add field-level permission negative tests for DetailView
  and ListView. Mounts each consumer inside a `PermissionProvider` that
  denies read on a specific field and asserts the field never reaches
  the rendered DOM (sections, top-level fields, summary chips,
  constructed list columns). Closes the automated half of the Sprint 3-A
  "Known limitations" — backend enforcement is still required, but the
  client-side defence-in-depth is now regression-tested.

## 4.5.0

### Patch Changes

- 22fa558: Clean up pre-existing TypeScript errors in `plugin-list` and tighten i18n:
  - Switch grouping-editor labels to `t(key, { defaultValue })` option form so i18next's strict types accept the literal fallback.
  - Add the missing `list.addGroup` / `list.collapsedByDefault` / `list.removeGroup` keys to en + zh locale bundles.
  - Drop the dead `currentView === 'list'` branch in `ListView` (local `ViewType` union has `'grid'`, never `'list'`).
  - Widen `UserFilters.resolveFields` `translateOptions` parameter from a generic `<T>` to the concrete option shape so it matches the `useObjectLabel` hook's signature.

## 4.4.0

## 4.3.1

### Patch Changes

- 5f4ac6e: perf(plugin-list): avoid allocating a new schema object every render when the viewType default is unneeded. Stabilizes the downstream `viewComponentSchema` memo so the child SchemaRenderer no longer reconciles on unrelated parent re-renders.

## 4.3.0

## 4.2.1

## 4.2.0

## 4.1.0

## 4.0.12

## 4.0.11

## 4.0.10

## 4.0.9

## 4.0.8

## 4.0.7

## 4.0.6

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

## 4.0.4

### Patch Changes

- d2b6ece: fix: externalize all bare imports in library builds

  Library builds (vite lib mode) now externalize every non-relative import instead of bundling third-party CJS dependencies into the published dist. This avoids inlined `require("react")` / `require("react-dom")` calls that cause `Calling \`require\` for "react" in an environment that doesn't expose the \`require\` function` runtime errors when consumer apps re-bundle the published dist.

  Specifically fixes:

  - `@object-ui/plugin-dashboard` no longer inlines `react-grid-layout` (and its transitive `react-draggable` / `react-resizable` CJS bundles). `react-grid-layout` is now declared as a peer dependency so consumers install a single ESM-friendly copy.
  - `@object-ui/components`, `@object-ui/plugin-calendar`, `@object-ui/plugin-charts`, `@object-ui/plugin-designer` no longer inline `react-i18next` / `i18next` / `use-sync-external-store` CJS shims.
  - All plugin packages now use a unified `external: (id) => !/^[./]/.test(id) && !id.startsWith(__dirname)` rule, ensuring future additions of CJS deps are automatically externalized.

## 4.0.3

### Patch Changes

- 4be43e2: **Page-mode record forms (`editMode: 'page'`).** New per-object metadata flag that opts a record's create/edit form into a dedicated full-screen route (`/apps/:appName/:objectName/new`, `/apps/:appName/:objectName/record/:recordId/edit`). Two new declarative actions `navigate_create` and `navigate_edit` open these routes from JSON action buttons. Default modal behavior is preserved for objects that do not set `editMode`.

  **`@object-ui/plugin-list` & `@object-ui/plugin-detail`: `ComponentRegistry` singleton fix.** Both plugins' Vite configs now mark all `@object-ui/*` packages as external so each plugin no longer bundles its own private copy of `@object-ui/core`. Cross-plugin component lookups now resolve correctly from the same singleton registry. `plugin-list` dist shrank from multi-MB to 67 kB (gzip 16 kB); `plugin-detail` to 124 kB (gzip 28 kB).

  **`@object-ui/app-shell` `CreateViewDialog` churn fix.** `existingSet` is now memoised on the joined string key of `existingLabels` rather than the raw array reference, preventing the name-suggest `useEffect` from re-firing on every parent render.

  **CI fixes.** `ReportViewer` conditional-formatting test now accepts both `rgb(...)` and hex color representations. `ObjectView` i18n mocks rewritten to mirror the real hook shapes (`useObjectTranslation`, `useObjectLabel`).

## 4.0.1

### Patch Changes

- @object-ui/types@4.0.1
- @object-ui/core@4.0.1
- @object-ui/i18n@4.0.1
- @object-ui/react@4.0.1
- @object-ui/components@4.0.1
- @object-ui/mobile@4.0.1

## 4.0.0

### Patch Changes

- Updated dependencies
  - @object-ui/types@4.0.0
  - @object-ui/components@4.0.0
  - @object-ui/core@4.0.0
  - @object-ui/mobile@4.0.0
  - @object-ui/react@4.0.0
  - @object-ui/i18n@4.0.0

## 3.4.0

### Patch Changes

- Updated dependencies [a2d7023]
- Updated dependencies [f1ca238]
- Updated dependencies [de881ef]
  - @object-ui/components@3.4.0
  - @object-ui/mobile@3.4.0
  - @object-ui/types@3.4.0
  - @object-ui/core@3.4.0
  - @object-ui/react@3.4.0
  - @object-ui/i18n@3.4.0

## 3.3.2

### Patch Changes

- @object-ui/types@3.3.2
- @object-ui/core@3.3.2
- @object-ui/i18n@3.3.2
- @object-ui/react@3.3.2
- @object-ui/components@3.3.2
- @object-ui/mobile@3.3.2

## 3.3.1

### Patch Changes

- Updated dependencies [b429568]
  - @object-ui/components@3.3.1
  - @object-ui/types@3.3.1
  - @object-ui/core@3.3.1
  - @object-ui/i18n@3.3.1
  - @object-ui/react@3.3.1
  - @object-ui/mobile@3.3.1

## 3.3.0

### Patch Changes

- @object-ui/types@3.3.0
- @object-ui/core@3.3.0
- @object-ui/i18n@3.3.0
- @object-ui/react@3.3.0
- @object-ui/components@3.3.0
- @object-ui/mobile@3.3.0

## 3.2.0

### Patch Changes

- @object-ui/types@3.2.0
- @object-ui/core@3.2.0
- @object-ui/i18n@3.2.0
- @object-ui/react@3.2.0
- @object-ui/components@3.2.0
- @object-ui/mobile@3.2.0

## 3.1.5

### Patch Changes

- Updated dependencies [cfe0596]
  - @object-ui/i18n@3.1.5
  - @object-ui/react@3.1.5
  - @object-ui/components@3.1.5
  - @object-ui/types@3.1.5
  - @object-ui/core@3.1.5
  - @object-ui/mobile@3.1.5

## 3.1.4

### Patch Changes

- @object-ui/types@3.1.4
- @object-ui/core@3.1.4
- @object-ui/i18n@3.1.4
- @object-ui/react@3.1.4
- @object-ui/components@3.1.4
- @object-ui/mobile@3.1.4

## 3.1.3

### Patch Changes

- @object-ui/types@3.1.3
- @object-ui/core@3.1.3
- @object-ui/i18n@3.1.3
- @object-ui/react@3.1.3
- @object-ui/components@3.1.3
- @object-ui/mobile@3.1.3

## 3.1.2

### Patch Changes

- @object-ui/types@3.1.2
- @object-ui/core@3.1.2
- @object-ui/i18n@3.1.2
- @object-ui/react@3.1.2
- @object-ui/components@3.1.2
- @object-ui/mobile@3.1.2

## 3.1.1

### Patch Changes

- Updated dependencies
  - @object-ui/types@3.1.1
  - @object-ui/components@3.1.1
  - @object-ui/core@3.1.1
  - @object-ui/mobile@3.1.1
  - @object-ui/react@3.1.1
  - @object-ui/i18n@3.1.1

## 3.0.3

### Patch Changes

- @object-ui/types@3.0.3
- @object-ui/core@3.0.3
- @object-ui/react@3.0.3
- @object-ui/components@3.0.3
- @object-ui/mobile@3.0.3

## 3.0.2

### Patch Changes

- @object-ui/types@3.0.2
- @object-ui/core@3.0.2
- @object-ui/react@3.0.2
- @object-ui/components@3.0.2
- @object-ui/mobile@3.0.2

## 3.0.1

### Patch Changes

- Updated dependencies [adf2cc0]
  - @object-ui/react@3.0.1
  - @object-ui/components@3.0.1
  - @object-ui/types@3.0.1
  - @object-ui/core@3.0.1
  - @object-ui/mobile@3.0.1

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
  - @object-ui/mobile@3.0.0

## 2.0.0

### Major Changes

- b859617: Release v1.0.0 — unify all package versions to 1.0.0

### Patch Changes

- Updated dependencies [b859617]
  - @object-ui/types@2.0.0
  - @object-ui/core@2.0.0
  - @object-ui/react@2.0.0
  - @object-ui/components@2.0.0

## 0.5.1

### Patch Changes

- Fixed ListView view preference persistence causing incorrect view rendering.
