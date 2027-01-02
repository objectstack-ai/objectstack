// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#14107 — list-view field reference integrity] Every field a list view names
 * — its columns, its filter keys, its grouping, its row colour, its user
 * filters and every binding inside a `kanban` / `calendar` / `gantt` /
 * `timeline` / `gallery` / `map` / `tree` block — must name a field the bound
 * object actually has.
 *
 * ## The state this rule ends
 *
 * Measured on `@objectstack/cli` 17.2.0 against a real app, each mutation
 * applied on its own and confirmed on disk: `os validate` answered
 * `valid: true, warnings: []` and `os build` exited 0 with `✓ Build complete`
 * for a `columns[].field`, a `filter[].field`, a `grouping.fields[].field`, a
 * `kanban.groupByField` and a `gantt.startDateField` that named nothing on the
 * bound object. Re-measured on this branch's base (`origin/main`, both family
 * landings present) by running the whole reference-integrity suite and the
 * whole authoring-rule table over one mutated list view per position: every
 * position below reported NOTHING, with two exceptions that already have
 * owners and are excluded here — see "What this rule deliberately does NOT
 * own".
 *
 * ## Why a dangling list-view field reference is not merely inert
 *
 * The platform already ships the HARDER half of this check.
 * `view/layout-without-binding` (`packages/spec/src/kernel/
 * functional-completeness.ts`) warns when a binding block is **absent**,
 * on the reasoning that the renderer then falls back to literal default field
 * names and *the view renders empty while authoring reports success*. A block
 * that is PRESENT but names a field that does not exist reaches the identical
 * end state and, until this rule, got nothing. This is not a new category of
 * check; it is the same check, missing its easier case — the object is named
 * right there in `data.object`.
 *
 * ## Severity: two tiers, the `validateFlowTemplatePaths` precedent
 *
 * The suite's contract is severity-agnostic and one of its members already
 * carries both (`validate-flow-template-paths.ts`: a filter-position miss
 * gates, every other position advises). The line is the one
 * `validate-searchable-fields.ts` states for this whole family — *a consumer
 * that SKIPS an unknown name and renders the rest may be warned about; a
 * declaration that selects the wrong set, empties the surface or is refused
 * outright must not ship*:
 *
 *  - **`error`** — the miss changes what data the view returns, or collapses
 *    the layout it configures. A `filter` key that names nothing is compiled
 *    into the query as written and matches no record, so the list is an empty
 *    result indistinguishable from a true zero; the same for a user-filter
 *    field and a gantt quick filter. A `columns` entry is echoed by clients as
 *    the projection, where the REST ingress answers `400 INVALID_FIELD` for an
 *    unknown plain column (`assertProjectionFieldsExist`, #7532) — a refused
 *    first fetch, not a blank cell. A `kanban.groupByField` collapses every
 *    card into the uncolumned bucket; a `gantt` / `calendar` / `timeline`
 *    required date field leaves the renderer nothing to place, so the chart is
 *    blank; a map with no resolvable coordinate field plots no marker.
 *    [#18835] A third consequence belongs to this tier and the two sentences
 *    above did not name it: a binding whose job is to RESTRICT or to ROUTE,
 *    where the miss is read as "no restriction" / "no route" on every row.
 *    Nothing is missing from the picture — which is exactly why it gates: a
 *    `gantt.lockField` that resolves to nothing unfreezes every row the author
 *    declared view-only, and a `gantt.objectField` that resolves to nothing
 *    makes every row answer the renderer's synthetic-row test, so no bar in
 *    the chart opens anything. Both are the shape Prime Directive #10 names —
 *    a capability advertised in the metadata and not delivered by the runtime
 *    — and both are worse DECLARED than omitted, because each renderer guards
 *    its behaviour on the key's mere presence.
 *  - **`warning`** — the renderer drops one decoration and renders the rest:
 *    an optional colour / title / tooltip / cover binding, a stale
 *    `hiddenFields` entry that hides nothing, a stale `fieldOrder` entry that
 *    orders nothing.
 *
 * Every position in the card's measured table lands in the `error` tier, so
 * the rule fails `validate` AND `build` exactly where the card measured them
 * passing.
 *
 * ## Dotted paths — the HEAD segment is judged, hops are NOT walked
 *
 * The seam ({@link resolveFieldPath}) can walk `relationship.relationship.field`
 * hops, and its two other consumers do (#14105's dataset positions, #14148's
 * widget filter keys). This rule walks none, with ONE exception: a list
 * column, whose dotted form the console can request (the section "A related
 * column" below). Everywhere else the reason is the runtime:
 *
 *  - A list view compiles **no joins**. `ListViewSchema` declares no
 *    ADR-0021 `include`, so there is no declaration that could make a
 *    relationship prefix joinable — the clause that makes hop-walking
 *    meaningful at a dataset position has no counterpart here.
 *  - All three query axes a list view reaches **refuse** a dotted path by
 *    name. Projection: `assertProjectionFieldsExist` at the REST ingress
 *    (#7532) and `assertProjectionHasNoDottedPaths` on the engine's own
 *    boundary (#7589). Filter: the #8371 dotted-head door, "no backend serves
 *    the path, so the predicate can only match zero records". Sort:
 *    `assertSortFieldsExist`'s `unknown` > `dotted` > unmaterializable ladder
 *    (#6994).
 *
 * So walking hops at a filter key would BLESS `owner.name` where the door
 * refuses it, the fail-open direction the seam's own docblock reserves to the
 * caller's judgement ("this function answers EXISTENCE only"). Judging the
 * HEAD segment instead is the call `validate-sortable-fields.ts` (#9257)
 * already made on this same surface, for the same stated reason: linter and
 * ingress gate must agree about which names are "unknown" rather than
 * disagreeing on dotted paths.
 *
 * The result is strictly WIDER than the card's suggestion ("skip dotted
 * paths, as the chart rule already does"): a dotted path whose head resolves
 * to nothing (`ownr.name`) is reported here, where a skip would have passed
 * it.
 *
 * ## [#43828] A related column
 *
 * A list column's `field` may be `<lookup>.<field>`: one field of the record a
 * reference field of the bound object points at. The doors above still refuse
 * a dotted `select`; the console never sends one. It asks for the lookup,
 * selected and expanded, and reads the value off the related record
 * (`related-column.ts` in `@object-ui/core`, the one reader every surface that
 * builds a request from columns goes through). A console older than that
 * reader sends the name as written and its whole list fails, so a package
 * that uses the form names the platform version it needs in `engines`.
 *
 * {@link relatedColumnRefusal} holds the form, and the reader's own test of a
 * head is the same one. Refused, each by name:
 *
 *  - a head that is not a `lookup` or `master_detail`: a scalar, a structured
 *    JSON value, a `tree` (it points at the listed object itself);
 *  - a head that points at a user (a `user` field, or any reference to
 *    `sys_user`), whose fields a list does not offer;
 *  - a head that holds several records;
 *  - two hops, since one relationship is expanded;
 *  - a tail the related object does not declare, or that is itself a
 *    reference (its cell would hold an id).
 *
 * Not judged: the tail, when the related object is not in this stack or
 * declares no readable field map (skips 1 and 2, one object further); and the
 * whole form, when two packages define the head and neither wins.
 *
 * A related column also cannot carry `sortable: true`, a `summary` or
 * `link: true` ({@link RELATED_COLUMN_REFUSED_KEYS}): the first two are
 * answered over the list's own object, and the third opens the list's own
 * record. All of it was already refused under this id while every dotted
 * column was, so nothing stored is newly refused.
 *
 * A dotted name in `sort` is refused, by the rule that owns that key
 * (`validate-sortable-fields.ts`, #43970): the server does not sort by it
 * (`400 INVALID_SORT`). One at `rowColor.field` hears a `warning`: the grid reads
 * it as a flat key of the row, so it colours nothing, but the list opens with
 * every row in its place. #43970 decided to leave that one a warning, the grade
 * of every other dotted name that costs a decoration (below).
 *
 * [#44556] The positions only a board, a gallery, a tree, a calendar, a
 * timeline or a map draws hear the same `warning`: each reads the name as a
 * flat key of the row, so it shows nothing. So does a `columns` entry of a list
 * view no reader can open as a grid. The positions, what each renderer does and
 * the layout test are `list-view-flat-names.ts`.
 *
 * ## [#14282] The SECOND finding class — a dotted reference the doors REFUSE
 *
 * #14107 left one half unreported: a dotted path whose head DOES resolve
 * (`owner.name`, `title.x`). That is a larger accept-set narrowing whose
 * failure mode is the OPPOSITE one — a loud `400 INVALID_FIELD` on the first
 * fetch rather than the silent blank this rule's first class gates — so it
 * was filed as #14282 and ruled there rather than folded in. This is that
 * ruling, landed: {@link LIST_VIEW_FIELD_DOTTED}.
 *
 * The class is scoped by the DOOR, not by the position table. A list view
 * compiles no joins, but that alone does not make every dotted binding a
 * defect: some list-view positions are read CLIENT-SIDE out of the fetched
 * row, and those walk a dotted path perfectly well when the payload carries
 * an embedded record. So only the positions whose name reaches a query door
 * are judged, and each is judged by the door's OWN verdict:
 *
 *  - **Column** — `columns[]`. The projection doors refuse a dotted entry
 *    unconditionally, and the console does not send them one: it requests a
 *    related column through its lookup. So a column is judged by that form,
 *    not by the door — the section "A related column" above.
 *  - **Filter** — the view's own `filter`, its `userFilters.tabs[].filter`,
 *    and the position that DECLARES which names the end user may filter on
 *    (`userFilters.fields`; objectui folds the resulting conditions into the
 *    fetched query through `buildEffectiveFilter`). The second such position,
 *    `filterableFields`, retired in @objectstack/spec 18 and is no longer a
 *    field position here: it is reported by name instead — see
 *    {@link LIST_VIEW_KEY_RETIRED}. Here the door does NOT
 *    refuse everything: `assertFilterIsMaterializable` judges a dotted key
 *    only when `classifyDottedFilterHead` classifies its head as `relation`,
 *    `virtual` or `scalar`, and deliberately passes structured/JSON heads
 *    (the #8371 ruling's carve-out — live on memory and mongodb), array
 *    (`multiple: true`) heads, file heads and heads it cannot read. This rule
 *    therefore asks that SAME classifier — imported, never re-listed — so the
 *    linter cannot refuse at author time what the door serves at run time.
 *    [#43834] One dotted form never reaches that door: at the view's own
 *    `filter` the console writes `<lookup>.<field>` as a condition on the
 *    related record, so it is judged as a related column is
 *    ({@link relatedCondition}), and refused as before wherever another
 *    reader sends the stored filter itself ({@link storedFilterReaders}).
 *
 * Positions deliberately NOT in this class, each for a measured reason:
 *
 *  - **`gantt.quickFilters[].field`** — the card's own named exception, and
 *    the measurement went the other way. The spec describes it as "Record
 *    field / dot-path", and objectui's `ObjectGantt.tsx` applies these filters
 *    IN MEMORY over the already-fetched rows ("Apply the active filters in
 *    memory"), resolving each through a walker that splits on `.` and steps
 *    through the record object (`resolveFilterKey`). No query door is
 *    involved, so a dot-path here is served, not refused. Excluded, and
 *    pinned.
 *  - **`gantt.tooltipFields[]`** — the same measurement: read client-side
 *    through `resolvePath(record, fieldName)`, which walks dots. Excluded.
 *  - **Every other renderer binding** (the date, colour, grouping and summing
 *    scalars of `kanban` / `calendar` / `timeline` / `map` / `tree`,
 *    `hiddenFields`, `fieldOrder`, `columns[].summary.field`, `kanban.summary.field`,
 *    `columns[].prefix.field`, and `grouping.fields` on every kind but a
 *    grid). These reach no door this card measured. A
 *    dotted name at one of them is very likely still wrong — the gantt
 *    scalars, for instance, read `record[startDateField]` flat — but "likely
 *    wrong" is not the verdict a gate may invent (ADR-0072 D1), and the
 *    failure would be the SILENT class rather than this loud one. Recorded as
 *    a follow-up rather than guessed at here. [#38654] A grid's
 *    `grouping.fields[].field` was measured since: it reaches the aggregate
 *    door, and is judged in its own section below. [#43828] `rowColor.field`
 *    was measured since too, and warns. [#44556] So were the bindings that
 *    show a field: `list-view-flat-names.ts`.
 *
 * `sort[]` keeps its owner, `validate-sortable-fields.ts`, for every verdict.
 * [#43970] It refuses a dotted name whose head resolves under this section's id,
 * on a list view and on a stored page sort.
 *
 * A new rule id rather than a second use of the first one, per the family's
 * own convention: `validate-sortable-fields` ships `sort-field-unknown` /
 * `sort-field-unsortable` / `sort-field-unprovisioned`, and
 * `validate-searchable-fields` and `validate-dataset-references` do the same
 * — one id per finding CLASS, because `suppressWarnings: ['<rule-id>']` and
 * Studio's renderer filter on that string and must be able to name one class
 * without silencing the other.
 *
 * ## What this rule deliberately does NOT own
 *
 *  - **`sort[]`** — `validate-sortable-fields.ts` (#9257) owns it, on every
 *    one of the surfaces walked here, and adds a virtuality verdict this rule
 *    has no business restating. Re-measured on this base: a bad `sort[].field`
 *    already reports `sort-field-unknown`.
 *  - **`searchableFields[]`** — `validate-searchable-fields.ts` (#6674 /
 *    #4830) owns it, with a runtime-admissibility verdict on top of existence.
 *    Re-measured: a bad entry already reports `searchable-field-unknown`.
 *  - **`chart`** (`dataset` / `dimensions` / `values`) — those are ADR-0021
 *    dataset, dimension and measure NAMES, not fields on the bound object;
 *    `validateChartBindings` and `validateDatasetReferences` own that axis.
 *  - **`rowActions` / `columns[].action`** — action names,
 *    owned by `validateActionNameRefs`.
 *  - **`conditionalFormatting[].condition`** — a CEL predicate, owned by the
 *    expression rules.
 *    (`pageName` was here too until #17063 retired the `type: 'page'` view
 *    mount, `tabs[].view` until the list view's own `tabs` was retired, and
 *    `addRecord.formView` until #24692 retired it; a list view carries none of
 *    those references now.)
 *  - **The `data.object` binding itself** — `validateObjectReferences` owns
 *    object-name reference sites, with the curated cross-package severity
 *    ladder a local "not in this stack ⇒ error" would not have. When the bound
 *    object does not resolve, this rule skips the whole list view (skip 1
 *    below) so one typo yields one finding rather than one per position.
 *    TWO exceptions, both this rule's own and both at the runtime save door,
 *    where the snapshot's `objects` is a set the door can name: a binding
 *    judged under a package closure (the next section), and a binding judged
 *    against the whole collection (the section after it).
 *
 * ## [#24563] A binding outside the written package's closure is REFUSED
 *
 * At the runtime save door, a write into a package is judged against that
 * package's closure (ruling #9612, `RuntimePackageScope` in
 * `runtime-gate.ts`): the package's own objects, its declared dependencies',
 * platform/system objects and provenance-less overlay rows. Every other object
 * is dropped from the snapshot before any rule runs. Skip 1 then read such a
 * binding as "an object this stack does not define" and skipped the whole
 * list view — so a list view written into a package and bound to an object
 * the package never declared a dependency on (or to an object that exists
 * nowhere) was stored with every field reference unjudged: `200`, no
 * advisory, and an unknown `columns` field the overlay door refuses `422`.
 * And no other rule judged the binding there: `validateObjectReferences`
 * does not run on a `view` write.
 *
 * So when the gate states the closure it narrowed to
 * (`ListViewFieldRefOptions.packageScope`), an unresolvable binding is
 * reported here, once per list view, as
 * {@link LIST_VIEW_OBJECT_OUTSIDE_CLOSURE} — never skipped:
 *
 *  - **`error`**, so the save door refuses the publish-mode write (`422`):
 *    the package's declared `dependencies` bound what it MAY reference, so the
 *    binding is not resolvable BY DECLARATION. It is the verdict the dataset
 *    door already gives the same reference under the same closure
 *    (`object-reference-unknown` on `datasets[].object`), and [#24669] the
 *    one the flow door gives a trigger object outside the same closure
 *    (`flow-trigger-unknown-object`, an `error` there and only there). An
 *    object that exists nowhere lands on the same verdict, because the
 *    closure is all this snapshot can see. The
 *    door judges writes only: a stored row is judged at its next save, and a
 *    draft is never gated.
 *  - **The field positions stay unjudged** for that list view. Judging them
 *    against the whole collection would judge the package against objects
 *    ruling #9612 says it may not reference; the remedy the hint names —
 *    declare the dependency — is what puts the object, and with it the field
 *    judgement, inside the closure.
 *  - **Only under a stated closure.** The CLI commands pass no scope and keep
 *    skip 1 exactly as before: there an unresolved binding may come from
 *    another package, and `defineStack`'s cross-reference check and
 *    `validateObjectReferences` own it. A write that names no package passes
 *    no scope either; it is judged against the whole collection, which is the
 *    next section.
 *
 * Skip 2 is unchanged under a closure: an object that IS in the closure but
 * declares no readable field map is still unjudgeable, never a finding.
 *
 * ## [#24668] A binding that exists nowhere in the whole collection is REFUSED
 *
 * A runtime write that names no package (an overlay write, `PUT
 * /api/v1/meta/view/:name` with no `?package=`) is judged against the WHOLE
 * collection: the host hands the gate every object the deployment serves —
 * the registry's (every installed package's, enabled or not, and the
 * platform's) folded with the stored rows, the merge `GET /meta/object`
 * answers from — and nothing narrows it (`resolveWritePackageScope` answers
 * no closure). Skip 1 read an unresolvable binding there as "another
 * package's object", which is the CLI's question and not the door's: there is
 * no other package for it to come from. So the list view was stored with
 * every field reference unjudged — `200`, no advisory — and failed only at
 * render, while the same body written into a package is refused
 * `list-view-object-outside-closure` and a dataset over an unknown object is
 * refused `object-reference-unknown`.
 *
 * So when the caller states the snapshot is that whole collection
 * (`ListViewFieldRefOptions.wholeCollection`, which the reference-integrity
 * suite sets for a runtime write with no closure in force), an unresolvable
 * binding is reported here, once per list view, at the key the binding was
 * read from, as {@link LIST_VIEW_OBJECT_UNKNOWN}:
 *
 *  - **`error`**, so the save door refuses the publish-mode write (`422`) —
 *    the verdict the two doors above give. The door judges writes only: a
 *    stored row is judged at its next save, and a draft is never gated.
 *  - **The field positions stay unjudged**, as under a closure: there is no
 *    field map to judge them against.
 *  - **The nearest name is in the hint, never the message.** The gate's
 *    differential fingerprints `rule`, `where`, `path` and `message`, and the
 *    suggestion is computed over the snapshot's object names, which an
 *    `object` write changes by one. In the message, a stored object's list
 *    view bound to `crm_acount` would read differently in the candidate once
 *    an unrelated write creates `crm_account`, and that write would be
 *    refused for a finding it did not make.
 *  - **⛔ An EMPTY collection is not a whole one.** No deployment serves zero
 *    objects — the platform's own are always there — so an empty graph means
 *    the host supplied no universe, and the rule judges nothing, exactly as
 *    before.
 *  - **⛔ Never on the CLI.** `os validate` / `os build` / `os lint` do not
 *    state it: a stack there is one app, and an unresolved binding may be a
 *    dependency package's object the app's stack does not carry.
 *
 * A closure wins over the statement when both are given: it is the narrower
 * set, and its remedy (declare the dependency) is the one that applies.
 *
 * ## [#25786] `grouping.fields[].orderBy` — named, served, and orderable
 *
 * A grouping level's `orderBy` names the field whose value orders its groups.
 * Unlike the renderer bindings, it REACHES A DOOR: the group header query
 * (`compileListViewGroupQuery`) carries one `min` / `max` node over it, which
 * `engine.aggregate` executes. Three verdicts, each the door's own — two
 * doors, both `400 INVALID_FIELD`:
 *
 *  - **Existence** — {@link LIST_VIEW_FIELD_UNKNOWN}, `error`: the data
 *    door's ingress (`findData`'s `assertAggregationFieldsExist`) refuses an
 *    unknown operand, so the grouped view renders no group at all.
 *  - **A dotted path** — {@link LIST_VIEW_FIELD_DOTTED} at the `aggregate`
 *    axis: the header query compiles no join, and the same ingress gate
 *    refuses every dotted aggregation operand, whatever its head.
 *  - **Orderability** — {@link LIST_VIEW_GROUP_ORDER_UNORDERABLE}, `error`:
 *    the pair `min` / `max` × the field's declared type, asked of the spec's
 *    table (`isAggregateCompatibleWithFieldType`) exactly as the engine's
 *    aggregate door asks it, with the door's two non-verdicts kept — no
 *    declared type (the driver-provisioned `id`) and a type outside
 *    `FieldType` are not judged.
 *
 * A level whose `orderBy` names its own grouping field compiles no node, so
 * nothing is judged at `orderBy` there: the `field` position already judges
 * the name.
 *
 * ## [#38433] `grouping.fields[].field` — a field the engine does not group by
 *
 * {@link LIST_VIEW_GROUP_FIELD_UNGROUPABLE}, `error`. The grouping field is
 * one `groupBy` column of the same group header query, and `engine.aggregate`
 * refuses a `groupBy` over three classes of declared field, `400
 * INVALID_FIELD`, before any driver is asked:
 *
 *  - a multi-value field (`multiselect`, `checkboxes`, `tags`, a `multiple`
 *    select or reference) and a structured-JSON field (`json`, `composite`,
 *    `address`, …): `assertGroupByNamesNoJsonStoredField`, which asks the
 *    spec's `STRUCTURED_JSON_TYPES` and `isMultiValueField`;
 *  - a field computed on read (`formula`): `assertGroupByTargetsAreStored`,
 *    which asks the spec's `isVirtualSearchField`.
 *
 * So a grid list view grouped by one saves and publishes, then opens on that
 * error and renders no group. Judged on a `grid` and on a list view with no
 * `type` (the schema's default is `grid`) only, the kinds whose grouping is
 * sent as that query ({@link groupingReachesAggregate}); every other kind
 * (`kanban`, `gallery`, `calendar`, `timeline`, `gantt`, `map`, `chart`,
 * `tree`, `timesheet`) is not judged. The verdict asks
 * those same three predicates
 * ({@link groupByRefusedClass}, which the kanban hint above reads too), ⛔
 * never a type list of its own, so the linter refuses exactly the set the
 * engine refuses. Judged at an undotted name whose declaration resolves with
 * a readable type. Not judged here: an unknown name
 * ({@link LIST_VIEW_FIELD_UNKNOWN}), and a dotted name — the engine refuses
 * every dotted `groupBy` name on its own ground (a path, whatever the head
 * or the leaf), not by the storage class of the field it ends on, so this
 * verdict does not speak for it: the next section does.
 *
 * ## [#38654] A dotted `grouping.fields[].field` on a grid
 *
 * {@link LIST_VIEW_FIELD_DOTTED}, `error`, on the same kinds as the section
 * above ({@link groupingReachesAggregate}). `engine.aggregate` refuses a
 * `groupBy` entry naming a dotted name the object does not declare verbatim
 * (`assertGroupByTargetsAreStored`, `400 INVALID_FIELD`), whatever its head or
 * its leaf: a group key is one of the object's own columns by its bare name,
 * 0 hops deep, and the header query compiles no join. The verdict asks that
 * same condition, so `account.name` and `account.tags` are refused alike.
 * Judged where the head resolves; a head that resolves to nothing is
 * {@link LIST_VIEW_FIELD_UNKNOWN}. The fix line reads the head as the engine's
 * message does: a single-valued relation head can be grouped by itself, one
 * group per related record.
 *
 * [#38794] A `kanban` board's level 0 (its swimlane) and every level of a
 * `gallery` are judged by the same condition, with the same rule. No door
 * fails those views — the board's one grouped count read (`queryGroupHeaders`,
 * when its counts are windowed) is refused and absorbed — but both renderers
 * read the name as a FLAT key of the fetched row (`card[swimlaneField]`,
 * `item[field]`), walking no path, so every card lands in one empty group
 * (measured on the showcase: one "Uncategorized" swimlane, one "(empty)"
 * gallery group, no warning). Refusing there, rather than teaching the two
 * renderers to walk a path, keeps the three kinds agreeing with the engine:
 * the grid of the same grouping cannot walk it. The message names each kind's
 * own effect ({@link dottedGroupingEffect}). Calendar, timeline, gantt and map
 * do not read grouping, and a board reads no level past 0: those stay
 * unjudged. An empty head (`.name`) names no field and is refused on every
 * judged kind.
 *
 * ## [#32449] `columns[].summary` — a function the aggregate door refuses
 *
 * A column summary is not a renderer binding either: it reaches
 * `engine.aggregate` through two queries, both compiled off
 * `COLUMN_SUMMARY_AGGREGATION` (`@objectstack/spec/ui`), so a member lowers
 * to the same function on both — `count_unique` to `count_distinct`, `sum` /
 * `avg` / `min` / `max` by name:
 *
 *  - the GROUP HEADER query of a grouped view (`compileListViewGroupQuery`),
 *    one node per summary column;
 *  - the WHOLE-SET footer query of a paged grid (`useWholeSetSummary` in
 *    `@object-ui/plugin-grid`), the same nodes with no `groupBy`.
 *
 * The aggregated field is `summary.field` on the object form, else the
 * column's own `field` — the resolution both compilers apply. When the
 * engine's aggregate door refuses the pair it answers `400 INVALID_FIELD`, so
 * the grouped view renders no group and the footer falls back to the page.
 * An ungrouped view whose matched set fits one page sends neither query: its
 * footer is computed in the browser (`useColumnSummary`), where such a pair
 * may still draw a figure (`count_unique` over a multi-select, by value).
 * That figure lasts only while the set fits one page and the view is not
 * grouped, which is a property of the row count, not of the declaration, so
 * the declaration is refused all the same (seat ruling on this card, the
 * reading the value-provider grid took).
 * {@link LIST_VIEW_SUMMARY_FIELD_TYPE_REFUSED}, `error`, judged by the door's
 * own verdict (`aggregateAcceptsDeclaration`, `aggregate-pair-verdict.ts`: the
 * aggregate × field-type table through `isAggregateCompatibleWithFieldType`,
 * plus `isMultiValueField` for `count_distinct`) — ⛔ no second type list, so
 * `sum` over a `boolean` and `min` over a `date` pass, as they pass the door.
 *
 * [#32503] The same entry has a second carrier: an `object-grid` page
 * component's `properties.columns` declares this union by reference
 * (`ObjectGridPropsSchema.columns`), and the grid's footer asks the same
 * whole-set query of its summaries (`useObjectGridSummaries` →
 * `useWholeSetSummary`, `@object-ui/plugin-grid`). That carrier is walked by
 * `validateSortableFields` (`validate-sortable-fields.ts`), the member that
 * binds a page's `object-grid` to its object and reaches the page publish
 * door, and judged by this module's {@link columnSummaryRefusal}, under this
 * rule id.
 *
 * [#35702] The boolean yes / no counts `count_true` / `count_false` ride
 * `SUM(field)` (and `COUNT(field)`), which the door ACCEPTS over a number as
 * well — where it answers a total, not a count of true cells. So they are
 * judged by the spec's member × field-type table instead
 * (`COLUMN_SUMMARY_FIELD_TYPES` through `isColumnSummaryCompatibleWithFieldType`,
 * the boolean class only), under the same rule id: the footer would print a
 * total labelled as a count, with no refusal anywhere to say so.
 *
 * Not judged: `none`; `count` (fieldless, `COUNT(*)`); the four DERIVED
 * members (`count_filled` / `count_empty` / `percent_filled` /
 * `percent_empty`), which ride one `COUNT(field)` node and so compare no
 * value; a field that does not resolve (that is {@link LIST_VIEW_FIELD_UNKNOWN}
 * at `summary.field`, or at the column); a dotted name; and the door's own
 * non-verdicts — no declared type (`id`) or a type outside `FieldType`.
 *
 * ## [#26719] A chart bound to a dataset over ANOTHER object is REFUSED
 *
 * A list view's `chart` block names an ADR-0021 dataset, and the dataset
 * declares its own base `object`. The chart draws the rows of THAT object: the
 * list view hands `queryDataset` the dataset name, its dimensions and its
 * measures and nothing else (the list's filter has no door into that query,
 * objectui#10327). So a chart under `showcase_project`'s list bound to a
 * dataset over `showcase_task` plots tasks, labelled as a view of projects.
 * Measured at the runtime save door before this landed: such a view, written
 * into one package and bound to a dataset over another package's object, saved
 * and published `200` with no advisory.
 *
 * So when the bound object resolves and the chart's dataset is declared over a
 * different object, the list view is reported once, at `chart.dataset`, as
 * {@link LIST_VIEW_CHART_DATASET_FOREIGN_OBJECT}, `error`: the publish door
 * refuses it (`422`), and `os validate` / `os build` fail on it. The verdict
 * names the view (`where`), the dataset and both objects.
 *
 * **A dataset that reaches the view's object through a declared relation is
 * refused too.** `include` lists to-one relationships FROM the dataset's base
 * object, so a dataset over `crm_opportunity` that includes `account` still
 * counts and sums opportunities: the relation adds columns to group by, never
 * a second row set. Nothing maps the list's object onto the dataset either —
 * that mapping was refused (objectui#10327, option B). The equality of the two
 * object names is the one test that says the chart plots the rows the list
 * lists. Such a chart belongs on the list view of the dataset's own object, or
 * on a dashboard.
 *
 * Not judged here, each with an owner: a dataset that resolves to nothing
 * (`chart-dataset-unknown`), a dataset that declares no `object`, and a list
 * view whose binding does not resolve (skip 1 below, or the two binding
 * verdicts above). The package a dataset comes from is not judged: when its
 * object is the view's own, that object is already inside the written
 * package's closure.
 *
 * ## [#28018] `kanban.lanes` names option values, once each
 *
 * `kanban.lanes` chooses the lanes a board draws, in order, as stored option
 * values of `kanban.groupByField`. The spec states the grammar of each entry
 * and that the list is not empty; it cannot see the object, so the two rules
 * that need more are judged here.
 *
 *  - **A lane that is not an option** — {@link LIST_VIEW_KANBAN_LANE_UNKNOWN},
 *    `error`. The board buckets each card by its group value, so a lane
 *    spelled as no option has (`inprogress` for `in_progress`) is a lane no
 *    card can ever land in, while every card carrying the real value falls
 *    into the `Uncategorized` lane instead of its own: the board shows the
 *    wrong lanes and the wrong cards in them. Judged against the group
 *    field's own inline `options`.
 *  - **A lane listed twice** — {@link LIST_VIEW_KANBAN_LANE_REPEATED},
 *    `error`, at the second entry. Two lanes share one id, so a card with
 *    that value has two lanes to fall into and a drop has two targets with
 *    one name. Judged with no field map at all, before any skip below.
 *
 * Not judged: a group field whose options come from a shared `picklist` (its
 * option set is the list's plus every `picklistExtensions` entry, which a
 * stack snapshot need not carry whole), a group field with no inline
 * `options` (`boolean`, a lookup: their lanes are values, not options), and a
 * `groupByField` that resolves to nothing, which is `list-view-field-unknown`
 * at that key.
 *
 * ## [#35143] A board grouped by a field with no lanes of its own
 *
 * {@link LIST_VIEW_KANBAN_GROUP_FIELD_UNCATEGORICAL}, `warning`. The board
 * (`ObjectKanban.tsx` in objectui) draws its lanes from the group field's
 * declared `options`, else — a lookup, a boolean, anything else — from the
 * distinct values on the cards it has loaded (`lanesFromRecords`). For a
 * `select` / `radio`, a boolean or a single-valued reference that is a small,
 * fixed set. For any other field it is not: a text, number or date field
 * draws one lane per distinct value (often one per card), no lane exists for
 * a value no loaded card holds, so a card cannot be dragged to it, and an
 * empty board draws no lanes at all. A multi-valued field (`multiselect`,
 * `checkboxes`, `tags`, a `multiple` select or reference) puts a card holding
 * several values in one lane named by all of them together.
 *
 * Advisory, not refused: every card still renders and a drag still writes
 * the lane's value, so the board works as a grouping — it is the wrong one.
 * Judged only on a list view whose `type` is `kanban`, against the group
 * field's resolved declaration; a dotted `groupByField`, an unresolved one
 * (`list-view-field-unknown`) and a field whose type is not readable are not
 * judged.
 *
 * ## [#35143] A filter on a field computed on read
 *
 * {@link LIST_VIEW_FILTER_FIELD_VIRTUAL}, `error`. A `formula` field has no
 * stored column, so the engine refuses every query whose `where` names one
 * (`assertFilterIsMaterializable` in `@objectstack/objectql`, `400
 * INVALID_FIELD`): a list view whose own `filter`, or a `userFilters.tabs[]`
 * preset, keys on a formula opens on that error, every time, with no records.
 * Virtuality is the spec's storage predicate (`isVirtualSearchField`), the one
 * the engine's door asks. Judged at an undotted key whose head resolves; a
 * dotted key whose head is a formula is already {@link LIST_VIEW_FIELD_DOTTED}.
 * The filter-bar FIELD list (`userFilters.fields`) is not judged here: it
 * offers a field to filter on, it does not filter.
 *
 * ## [#45477] A filter that compares two fields
 *
 * A rule's `value` may name another field of the record (`{ $field: 'x' }`).
 * That name is judged like a filter key (it exists on the object), and the pair
 * by {@link FILTER_FIELD_COMPARISON_REFUSED}, `error`: the two are of one kind,
 * and two amounts or two quantities are in one currency or unit. The whole
 * judgement is `filter-field-comparison.ts`, shared with the page rule.
 *
 * ## Skips — the same three every field-existence rule in this package takes
 *
 * Resolution is {@link resolveFieldPath}'s and its `unknowable` verdicts are
 * never reported (ADR-0072 D1: one dead finding and authors stop trusting the
 * linter): an object this stack does not define, an object that declares no
 * readable field map (ADR-0015 `external`, datasource-introspected schemas),
 * and a hop THROUGH a registry-injected system column. A fourth skip is this
 * surface's own: a list view whose `data.provider` is not `object` binds to no
 * object graph at all, so none of its field names is resolvable here.
 *
 * [#16340] An injected column at the HEAD of a dotted filter key is not a skip
 * and never was — it resolves. What used to be missing was its TYPE, so
 * `classifyDottedFilterHead` read an unreadable head and this rule stayed
 * silent on `created_at.x` while `assertFilterIsMaterializable` refused it at
 * the door with the registry's own field map in hand. The graph now carries
 * the registry's definition for each injected column, so the two answer alike.
 * `id` remains unreadable — the DRIVER provisions the primary key and no
 * definition table describes it — and the door serves it, so this rule does too.
 */

import {
  BOOLEAN_VALUE_TYPES,
  FieldType,
  REFERENCE_VALUE_TYPES,
  STRUCTURED_JSON_TYPES,
  canServeApiOperation,
  classifyDottedFilterHead,
  isAggregateCompatibleWithFieldType,
  isMultiValueField,
  isVirtualSearchField,
  virtualFieldAggregateRemedy,
  type EnableLike,
} from '@objectstack/spec/data';
import {
  COLUMN_SUMMARY_AGGREGATION,
  COLUMN_SUMMARY_FIELD_TYPES,
  ListViewSchema,
  isColumnSummaryCompatibleWithFieldType,
  type ColumnSummary,
} from '@objectstack/spec/ui';

import {
  aggregateAcceptsDeclaration,
  declaredAs,
  isJudgeableAggregateType,
  refusedAggregateRemedy,
} from './aggregate-pair-verdict.js';
import { FILTER_FIELD_COMPARISON_REFUSED, fieldComparisonRefusal } from './filter-field-comparison.js';
import { walkFilterFieldKeys, type FilterFieldKey } from './filter-walk.js';
import { flatNameAdvisories } from './list-view-flat-names.js';
import { retiredKeyRemedy } from './validate-retired-permission-residue.js';
import {
  closureDependencyRemedy,
  ownDraftObjectWords,
  describeFieldPathVerdict,
  indexObjectGraph,
  isUnjudgeable,
  objectsAsServed,
  objectsWithoutTiedFields,
  recordsOf,
  resolveFieldPath,
  suggestName,
  type FieldPathVerdict,
  type GraphField,
  type ObjectGraph,
} from './object-graph.js';
import { isSourceAuthoredPage, walkPageComponents } from './page-walk.js';

/** A list-view field reference that resolves to no field on the bound object. */
export const LIST_VIEW_FIELD_UNKNOWN = 'list-view-field-unknown';

/**
 * [#24563] A list view, judged under a package closure, whose bound object is
 * not in that closure — see the section of that name on this module.
 */
export const LIST_VIEW_OBJECT_OUTSIDE_CLOSURE = 'list-view-object-outside-closure';

/**
 * [#24668] A list view, judged against the whole collection the runtime save
 * door serves, whose bound object exists nowhere in it — see the section of
 * that name on this module.
 */
export const LIST_VIEW_OBJECT_UNKNOWN = 'list-view-object-unknown';

/**
 * [#14282] A list-view field reference written as a DOTTED path at a position
 * whose name reaches a query door — where the door refuses it by name. See the
 * second-class section on this module for the scope and the measurements.
 */
export const LIST_VIEW_FIELD_DOTTED = 'list-view-field-dotted';

/**
 * [#25786] A grouping level whose `orderBy` names a field the group header
 * query cannot order by: `min` / `max` over its declared type is a pair the
 * aggregate × field-type table refuses — the string classes, whose order is
 * collation-dependent, and the virtual `formula` — so the engine's aggregate
 * door answers the grouped view's header query `400 INVALID_FIELD` and no
 * group renders. See the section of that name on this module.
 */
export const LIST_VIEW_GROUP_ORDER_UNORDERABLE = 'list-view-group-order-unorderable';

/**
 * [#38433] A grouping level of a `grid` list view whose `field` names a field
 * `engine.aggregate` does not group by — a multi-value, a structured-JSON or a
 * `formula` field — so the grid's group header query answers `400
 * INVALID_FIELD` and no group renders. See the section of that name on this
 * module.
 */
export const LIST_VIEW_GROUP_FIELD_UNGROUPABLE = 'list-view-group-field-ungroupable';

/**
 * [#38433] Does this list view's `grouping` reach `engine.aggregate`? Only a
 * `grid` sends it as the group header query (objectui's `ListView.tsx` asks
 * the header query only under `currentView === 'grid'`), and an absent `type`
 * is a grid: `ListViewSchema`'s `type` defaults to `'grid'`. Every other kind
 * reads `grouping` in the browser or not at all: a gallery buckets the cards
 * it fetched, a kanban board takes `grouping.fields[0]` as its swimlane
 * fallback and, when its one grouped count read is refused, keeps drawing its
 * cards with page counts, and calendar, timeline, gantt and map do not read
 * it. No other kind was measured to send it. So the grouping verdict is
 * judged on a grid alone.
 */
function groupingReachesAggregate(listView: AnyRec): boolean {
  return listView.type === undefined || listView.type === 'grid';
}

/**
 * [#38794] What a dotted `grouping.fields[].field` does to this list view, in
 * an author's words, or `null` where no renderer reads that level. A grid
 * sends it to `engine.aggregate`, which refuses it (#38654). A gallery buckets
 * its fetched cards by every level, and a kanban board takes level 0 as its
 * swimlane: both read the name as a FLAT key of the row (`item[field]`,
 * `card[swimlaneField]`), walking no path, so every card falls into one
 * empty group. The two doors agree with the engine's refusal rather than
 * walk a path the grid of the same view cannot. Calendar, timeline, gantt
 * and map do not read grouping; a board's levels past 0 are not read.
 */
function dottedGroupingEffect(listView: AnyRec, path: string): string | null {
  if (groupingReachesAggregate(listView)) {
    return "the engine groups by the object's own fields by name, so the grid's group header query answers 400 INVALID_FIELD and no group renders";
  }
  if (listView.type === 'gallery') {
    return 'the gallery reads it as a flat key of each card, walking no path, so every card lands in one "(empty)" group';
  }
  if (listView.type === 'kanban' && /\.fields\[0\]\.field$/.test(path)) {
    return 'the board reads its swimlane as a flat key of each card, walking no path, so every card lands in one "Uncategorized" swimlane';
  }
  return null;
}

/**
 * [#38433] Why `engine.aggregate` refuses a `groupBy` over a field with this
 * declaration, in an author's words, or `null` where it groups by it. The
 * engine's two doors' own spec predicates — `STRUCTURED_JSON_TYPES` and
 * `isMultiValueField` (`assertGroupByNamesNoJsonStoredField`), then
 * `isVirtualSearchField` (`assertGroupByTargetsAreStored`) — ⛔ never a type
 * list of this file's. Read by the grouping verdict and by the kanban hint,
 * which offers a grid grouping only where this answers `null`.
 */
function groupByRefusedClass(meta: { type?: string; multiple?: boolean } | undefined): string | null {
  const type = meta?.type;
  if (typeof type !== 'string') return null;
  if (STRUCTURED_JSON_TYPES.has(type)) return 'a JSON-stored field';
  if (isMultiValueField({ type, multiple: meta?.multiple === true } as never)) return 'a multi-valued field';
  if (isVirtualSearchField({ type } as never)) return 'a field computed on read';
  return null;
}

/**
 * [#32449] A column summary whose function the engine's aggregate door
 * refuses over the aggregated field's declaration — `sum` / `avg` over a
 * non-numeric field, `min` / `max` over a string-class or JSON-stored one,
 * `count_unique` over a JSON-stored one — so the grouped view's header query
 * and the footer's whole-set query answer `400 INVALID_FIELD`. See the
 * section of that name on this module.
 */
export const LIST_VIEW_SUMMARY_FIELD_TYPE_REFUSED = 'list-view-summary-field-type-refused';

/**
 * [#26719] A list view whose `chart` binds a dataset declared over another
 * object than the one the list view lists. See the section of that name on
 * this module.
 */
export const LIST_VIEW_CHART_DATASET_FOREIGN_OBJECT = 'list-view-chart-dataset-foreign-object';

/**
 * [#28018] A `kanban.lanes` entry that is not an option of the group field.
 * See the section of that name on this module.
 */
export const LIST_VIEW_KANBAN_LANE_UNKNOWN = 'list-view-kanban-lane-unknown';

/**
 * [#28018] A `kanban.lanes` value listed more than once. See the section of
 * that name on this module.
 */
export const LIST_VIEW_KANBAN_LANE_REPEATED = 'list-view-kanban-lane-repeated';

/**
 * [#35143] A `kanban` board grouped by a field that has no fixed set of lanes.
 * Advisory. See the section "A board grouped by a field with no lanes of its
 * own" on this module.
 */
export const LIST_VIEW_KANBAN_GROUP_FIELD_UNCATEGORICAL = 'list-view-kanban-group-field-uncategorical';

/**
 * [#35143] A list view filter — its own `filter` or a `userFilters.tabs[]`
 * preset — keyed on a field computed on read (`formula`), which the engine
 * refuses to filter by. See the section "A filter on a field computed on read"
 * on this module.
 */
export const LIST_VIEW_FILTER_FIELD_VIRTUAL = 'list-view-filter-field-virtual';

/** A path that resolves to a field computed on read. */
export type VirtualFieldPath = Extract<FieldPathVerdict, { kind: 'ok' }> & { meta: GraphField };

/**
 * [#35143, #44429] Does the path resolve to a field computed on read (the
 * spec's `isVirtualSearchField`, today `formula`)? A type the graph cannot read
 * answers `false`, as every storage question in this package does.
 */
export function resolvesToVirtualField(verdict: FieldPathVerdict | undefined): verdict is VirtualFieldPath {
  return verdict?.kind === 'ok' && isVirtualSearchField(verdict.meta as never);
}

/**
 * [#35143, #44429] What an author is told about a filter key that
 * {@link resolvesToVirtualField}. `refused` completes the sentence "so the
 * engine refuses …" for the surface that carries the filter.
 *
 * Shared by the list view rule and the dataset, widget and report filter
 * rules, so one mistake reads the same on all four. `namesake` is the field
 * path of a dataset dimension named as the key is: the dataset door reads a
 * key as the object's field first, so that path is what the author meant.
 */
export function virtualFilterKeyAccount(
  verdict: VirtualFieldPath,
  written: string,
  refused: string,
  namesake?: string,
): { message: string; hint: string } {
  const type = verdict.meta.type ?? 'formula';
  return {
    message:
      `filter key "${written}" is a \`${type}\` field of "${verdict.object}": it has no stored column, so the engine ` +
      `refuses ${refused}`,
    hint: namesake !== undefined
      ? `To filter by the dimension "${written}", write its path "${namesake}" as the key; to filter by the ` +
        `${type}, filter on the stored fields it reads`
      : 'Filter on the stored fields the formula reads, or keep the value in a stored field written when its ' +
        `sources change; or remove the "${written}" condition`,
  };
}

/**
 * [#35143] The field types a board can draw a fixed set of lanes from, when
 * the field holds one value: the options of a `select` / `radio`, the two
 * values of a boolean, and the records a single-valued reference names.
 */
const KANBAN_CATEGORICAL_TYPES: ReadonlySet<string> = new Set([
  'select',
  'radio',
  ...BOOLEAN_VALUE_TYPES,
  ...REFERENCE_VALUE_TYPES,
]);

/**
 * A list view that still carries a key `@objectstack/spec` retired — reported
 * BY NAME, with the tombstone's own prescription, never as a field reference.
 *
 * ## Why `os lint` needs it
 *
 * `retiredKey()` puts the refusal in the PARSE: `os validate` and `os build`
 * refuse such a list view with the prescription before any rule runs. `os
 * lint` never parses — it judges the `normalizeStackInput` output — and the
 * D2 conversion that strips the key is retired from the load path, so on a
 * non-`defineStack` source (JSON, YAML, a raw object) the key reaches this
 * rule as written. Until the key retired, this rule walked it as a field
 * position, so on that input `os lint` passed a list view the other two
 * commands refuse, or named a stale entry as an unknown FIELD rather than
 * naming the retirement. This finding is that missing channel: one `error`
 * per list view, at the key, whatever its value and whatever the binding
 * resolves to.
 *
 * ## The wording is READ, never retyped
 *
 * The prescription is the tombstone's published `description`
 * (`[REMOVED] <guidance>`) on `ListViewSchema`, the one wording the parse
 * raises too, so an author refused through either door is told the same
 * thing. The `hint` is its "Delete the key" sentence, cut by
 * {@link retiredKeyRemedy} exactly as the permission-residue rule cuts its
 * own. An unresolvable description yields NO finding rather than a hint this
 * module invented.
 *
 * ## Which keys
 *
 * {@link LIST_VIEW_RETIRED_KEYS_REPORTED} — the retired keys this rule used to
 * read as field positions. The other list-view tombstones were never field
 * positions here, so nothing in this rule ever gave them a wrong answer.
 */
export const LIST_VIEW_KEY_RETIRED = 'list-view-key-retired';

/**
 * The retired list-view keys reported by name (see {@link LIST_VIEW_KEY_RETIRED}).
 * `validate-react-page-props.ts` reads the same list for `<ListView>`'s props.
 */
export const LIST_VIEW_RETIRED_KEYS_REPORTED: readonly string[] = Object.freeze(['filterableFields']);

/** Strip the `[REMOVED] ` marker `retiredKey()` prefixes onto its guidance. */
const REMOVED_MARKER = /^\[REMOVED\]\s*/;

/**
 * The retirement's own prescription for a list-view `key`, read from the
 * tombstone's published description on `ListViewSchema`. `null` when the key
 * is not a tombstone there, or its description cannot be resolved.
 */
export function listViewRetiredKeyPrescription(key: string): string | null {
  const shape = (ListViewSchema as unknown as { shape?: Record<string, { description?: unknown }> }).shape;
  const described = shape?.[key]?.description;
  if (typeof described !== 'string' || !REMOVED_MARKER.test(described)) return null;
  const prescription = described.replace(REMOVED_MARKER, '').trim();
  return prescription.length > 0 ? prescription : null;
}

/**
 * The verdict head of a retirement prescription: its first clause, up to the
 * first ` — `, without the trailing period. Cut, never rewritten.
 */
export function retiredKeyVerdictHead(prescription: string): string {
  const dash = prescription.indexOf(' — ');
  const head = dash > 0 ? prescription.slice(0, dash) : prescription;
  return head.replace(/\.$/, '');
}

/**
 * Which query door a position's written name reaches, for the #14282 verdict.
 * `undefined` (the default for every position) means "no door this card
 * measured" — the position is judged for head existence only, exactly as
 * before.
 */
type DottedAxis = 'column' | 'filter' | 'aggregate' | undefined;

export type ListViewFieldRefSeverity = 'error' | 'warning';

export interface ListViewFieldRefFinding {
  /** See the two-tier note on this module. */
  severity: ListViewFieldRefSeverity;
  /** Diagnostic rule id. */
  rule: string;
  /** Human-readable location, e.g. `view "task" › list › kanban`. */
  where: string;
  /** Config path, e.g. `views[0].list.kanban.groupByField`. */
  path: string;
  /** What is wrong. */
  message: string;
  /** How to fix it. */
  hint: string;
}

/**
 * What the caller states about the snapshot it hands this rule.
 *
 * `packageScope` — [#24563] the package closure the runtime publish gate
 * narrowed `stack.objects` to (`RuntimePackageScope`), present only when one
 * was in force. Absent on the CLI commands and on a write that names no
 * package.
 *
 * `wholeCollection` — [#24668] `true` when `stack.objects` is the whole
 * collection the deployment serves: the runtime publish gate with no closure
 * in force. Absent on the CLI commands, which keep skip 1 as before. Ignored
 * when `packageScope` is given.
 */
export interface ListViewFieldRefOptions {
  packageScope?: {
    readonly packageId: string;
    readonly dependencies: readonly string[];
    /** [#47982] The package's own draft objects: `RuntimePackageScope.ownDraftObjects`. */
    readonly ownDraftObjects?: readonly string[];
  };
  wholeCollection?: boolean;
}

type AnyRec = Record<string, unknown>;
type Sev = ListViewFieldRefSeverity;

function isRec(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function strName(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/** Coerce a collection (array or name-keyed map) to an array of records. */
function asArray(v: unknown): AnyRec[] {
  if (Array.isArray(v)) return v as AnyRec[];
  if (v && typeof v === 'object') {
    return Object.entries(v as AnyRec).map(([name, def]) => ({ name, ...(def as AnyRec) }));
  }
  return [];
}

/**
 * The field-naming positions on a list view, grouped by the block they live
 * under (`''` = the list view's own top level).
 *
 * Declarative on purpose: the failure this whole family exists to end is a
 * position nobody remembered to walk, and a table can be read against
 * `ListViewShapeSchema` key by key. Each entry carries its own severity
 * because the tier is a per-position judgement (see the module note), not a
 * per-rule one.
 *
 *  - `scalars` — the key holds ONE field name.
 *  - `lists` — the key holds an array of bare field names.
 *  - `entries` — the key holds an array whose members are either a bare field
 *    name or a record with a `field` key (`columns`, `grouping.fields`,
 *    `userFilters.fields`, `gantt.tooltipFields`, `gantt.quickFilters`).
 */
interface BlockPositions {
  scalars?: Record<string, Sev>;
  lists?: Record<string, Sev>;
  entries?: Record<string, Sev>;
}

const POSITIONS: Record<string, BlockPositions> = {
  // ── The list view's own top level ──
  '': {
    // A stale `hiddenFields` / `fieldOrder` entry hides and orders nothing —
    // the inert case, warned rather than gated.
    lists: { hiddenFields: 'warning', fieldOrder: 'warning' },
    entries: { columns: 'error' },
  },
  grouping: { entries: { fields: 'error' } },
  // The colour drops and every row still renders.
  rowColor: { scalars: { field: 'warning' } },
  userFilters: { entries: { fields: 'error' } },
  kanban: {
    // `columns` here are the fields shown ON a card, not the board's columns:
    // a stale entry leaves one blank line on the card and the board renders.
    //
    // [#18565] `titleField` takes CALENDAR's level, not the level of the two
    // siblings that spell the key required. `KanbanConfigSchema` declares it
    // OPTIONAL (#16894, which copied `CalendarConfigSchema` for this exact key
    // and names `TimelineConfigSchema` / `GanttConfigSchema` — the two whose
    // rows below read `error` — as the siblings it deliberately does NOT
    // copy), and the board resolves a name no record carries through the
    // ADR-0079 display-name chain: measured in objectui `dda8f3815`,
    // `resolveKanbanTitleField` returns the written name, the card reads
    // `rec[titleField]`, finds nothing and falls to `getRecordDisplayName`.
    // Every card still renders, titled from a value the author did not ask
    // for — the warning tier's own case (one decoration dropped, the rest
    // rendered), where `groupByField` above is the error tier's (every card
    // collapses into one uncolumned lane).
    scalars: { groupByField: 'error', summarizeField: 'warning', titleField: 'warning' },
    lists: { columns: 'warning' },
  },
  calendar: {
    scalars: {
      startDateField: 'error',
      endDateField: 'warning',
      titleField: 'warning',
      colorField: 'warning',
      // [#18835] `allDayField` names a BOOLEAN field, and a declared one is
      // ABSOLUTE — the spec's own `⛔ No default field name` note. Measured in
      // objectui `dda8f3815`: `ObjectCalendar` maps every event with
      // `allDay: allDayField ? Boolean(record[allDayField]) : !endDate`, so a
      // name no record carries reads `undefined` on every row, `Boolean()`
      // answers false for all of them, AND the `!endDate` inference that would
      // have banded a dateless event is switched off by the key's mere
      // presence. Every event still renders and is still placed at its start:
      // what is lost is the all-day BAND, one decoration, which is this tier
      // and not `startDateField`'s (nothing to place at all). Not the error
      // tier's third consequence either — no restriction and no route rides on
      // it; a wrongly-banded event is still an event the user can click.
      allDayField: 'warning',
    },
  },
  gantt: {
    scalars: {
      startDateField: 'error',
      endDateField: 'error',
      titleField: 'error',
      progressField: 'warning',
      dependenciesField: 'warning',
      colorField: 'warning',
      parentField: 'warning',
      typeField: 'warning',
      baselineStartField: 'warning',
      baselineEndField: 'warning',
      groupByField: 'warning',
      assigneeField: 'warning',
      effortField: 'warning',
      // ── [#18835] Three of the ten objectui-lifted members (#15469) are
      // field bindings, and they share only their `.optional()`. Each is tiered
      // by what its own renderer does with a name no record carries, measured
      // in objectui `dda8f3815` (`plugin-gantt/src/ObjectGantt.tsx`).
      //
      // The stroke is opt-in and exceptional, and the renderer says so:
      // `borderColorRaw = borderColorField ? record[borderColorField] :
      // undefined` leaves `borderColor` undefined for every task, so every bar
      // keeps its fill and renders without an outline. `colorField`'s case,
      // eight rows up — one decoration dropped, the chart intact.
      borderColorField: 'warning',
      // ⛔ NOT a decoration: a declared WRITE GUARD that fails OPEN.
      // `locked: lockField ? !!record[lockField] : undefined` reads `undefined`
      // on every row and the drawer's `recLocked` falls the same way, so every
      // row the author froze becomes draggable, resizable, progress-draggable,
      // link-able, inline-editable and deletable — and the drag PERSISTS. The
      // chart looks perfect and the restriction the author declared is simply
      // not in force, which is the error tier's third consequence above.
      lockField: 'error',
      // The row's OWN object api name, and a miss takes the whole detail
      // surface with it: `isSyntheticRow` is `!!objectField &&
      // !String(rec[objectField] ?? '').trim()`, so a name no record carries
      // answers TRUE for every row. `onTaskClick` then never calls
      // `navigation.handleClick` and `renderRecordOverlay` returns null — no
      // bar in the chart opens a drawer or a detail page, uniformly and
      // silently. Strictly worse than omitting the key, which is what the
      // `!!objectField &&` guard exists to make safe.
      objectField: 'error',
    },
    // A quick filter is a FILTER: a stale one filters on a column that does
    // not exist and empties the chart.
    entries: { tooltipFields: 'warning', quickFilters: 'error' },
  },
  timeline: {
    scalars: {
      startDateField: 'error',
      titleField: 'error',
      endDateField: 'warning',
      groupByField: 'warning',
      colorField: 'warning',
    },
  },
  gallery: {
    scalars: { coverField: 'warning', titleField: 'warning' },
    lists: { visibleFields: 'warning' },
  },
  map: {
    // No resolvable coordinate ⇒ no marker is plotted at all.
    scalars: {
      latitudeField: 'error',
      longitudeField: 'error',
      locationField: 'error',
      titleField: 'warning',
      descriptionField: 'warning',
    },
  },
  tree: {
    // The parent pointer IS the hierarchy: a stale one flattens the tree.
    scalars: { parentField: 'error', labelField: 'warning' },
    lists: { fields: 'warning' },
  },
  timesheet: {
    // [#34382] Every key is the grid's binding, and every one is WRITTEN: a
    // typed cell creates a record carrying the row field values, the day and
    // the value. A stale date field places no record on a day (an empty
    // week); a stale value field sums nothing; a stale row field keys every
    // record to one blank row. Each new record then writes the stale name and
    // is refused at the door.
    scalars: { dateField: 'error', valueField: 'error' },
    lists: { rowFields: 'error' },
  },
};

/**
 * [#14282] The positions whose written name reaches a query DOOR, and which
 * door — the scope of {@link LIST_VIEW_FIELD_DOTTED}.
 *
 * Deliberately a SEPARATE table from {@link POSITIONS} rather than a third key
 * on `BlockPositions`: `POSITIONS` is the surface map (read key-by-key against
 * `ListViewShapeSchema`, and every field-naming key belongs in it), whereas
 * this is the much smaller set of positions whose runtime destination was
 * measured. Keeping them apart means a position added to the surface map does
 * NOT silently acquire a dotted verdict nobody measured — it defaults to
 * unjudged, the fail-open direction the seam and both doors document.
 *
 * `gantt.quickFilters` is the conspicuous absence and the card's named
 * exception: measured client-side, it ACCEPTS a dot-path. See the module note.
 */
const DOTTED_AXIS: Record<string, Record<string, DottedAxis>> = {
  '': { columns: 'column' },
  userFilters: { fields: 'filter' },
};

/** The door a position reaches, or `undefined` (unjudged for dotted paths). */
function dottedAxisAt(block: string, key: string): DottedAxis {
  return DOTTED_AXIS[block]?.[key];
}

/**
 * [#25786] The second field-naming key on a `grouping.fields[]` entry record,
 * beside its `field` — see the section of that name on this module. Its own
 * table rather than a `COLUMN_ENTRY_POSITIONS` row: those keys live one record
 * further down (`columns[].summary.field`), this one on the entry itself.
 */
const GROUPING_ENTRY_POSITIONS: Array<{ key: string; severity: Sev; axis: DottedAxis }> = [
  { key: 'orderBy', severity: 'error', axis: 'aggregate' },
];

/** `FieldType`'s members — the vocabulary the aggregate door judges, and nothing outside it. */
const FIELD_TYPES: ReadonlySet<string> = new Set(FieldType.options);

/**
 * [#32449] The `ColumnSummary` member an author writes for a table function —
 * the aggregate rows of `COLUMN_SUMMARY_AGGREGATION`, read backwards
 * (`count_distinct` is written `count_unique`; the fieldless `count` row is
 * `count`). A summary's fix line names members, never functions the schema
 * would refuse.
 */
const SUMMARY_MEMBER_BY_FUNCTION: ReadonlyMap<string, string> = new Map(
  (Object.entries(COLUMN_SUMMARY_AGGREGATION) as Array<[string, (typeof COLUMN_SUMMARY_AGGREGATION)[ColumnSummary]]>)
    .flatMap(([member, mapping]) => (mapping.kind === 'aggregate' ? [[mapping.function as string, member] as const] : [])),
);

/** The member that writes `fn` on a column summary (the function itself when no row maps it). */
function summaryMemberOf(fn: string): string {
  return SUMMARY_MEMBER_BY_FUNCTION.get(fn) ?? fn;
}

/**
 * [#32449, #32503] The refusal ONE `ListColumn` entry's `summary` earns over
 * the field it aggregates on `object`, or `undefined` when nothing is judged
 * or the aggregate door accepts the pair — see the section `columns[].summary`
 * on this module for what is judged and what is skipped.
 *
 * One verdict for every carrier of the entry: a list view's `columns`
 * ({@link validateListViewFieldRefs}) and an `object-grid` page component's
 * `properties.columns` (`validate-sortable-fields.ts`), which declares the
 * same union (`ObjectGridPropsSchema.columns` is `ListViewSchema.shape.columns`)
 * and whose footer asks the same whole-set query. Each caller places the
 * finding (rule {@link LIST_VIEW_SUMMARY_FIELD_TYPE_REFUSED}, `error`); the
 * words are this function's, so the two carriers cannot word one refusal two
 * ways.
 */
export function columnSummaryRefusal(
  column: Record<string, unknown>,
  graph: ObjectGraph,
  object: string,
): { message: string; hint: string } | undefined {
  const summary = column.summary;
  const member = typeof summary === 'string' ? summary : isRec(summary) ? summary.type : undefined;
  if (typeof member !== 'string' || !Object.prototype.hasOwnProperty.call(COLUMN_SUMMARY_AGGREGATION, member)) return undefined;
  const mapping = COLUMN_SUMMARY_AGGREGATION[member as ColumnSummary];
  // A member the spec restricts to some field types (the boolean yes / no counts) is judged by that table.
  const restricted = Object.prototype.hasOwnProperty.call(COLUMN_SUMMARY_FIELD_TYPES, member);
  // `none`, the fieldless `count` and the derived `COUNT(field)` members compare no value.
  if (!restricted && (mapping.kind !== 'aggregate' || mapping.fieldless)) return undefined;
  const field = strName(isRec(summary) && summary.field !== undefined ? summary.field : column.field);
  if (!field || field.includes('.')) return undefined;
  const verdict = resolveFieldPath(graph, object, field);
  if (!verdict || isUnjudgeable(verdict) || verdict.kind !== 'ok') return undefined;
  const fieldType = verdict.meta?.type;
  if (!isJudgeableAggregateType(fieldType)) return undefined;
  const shape = { type: fieldType, multiple: verdict.meta?.multiple === true };
  if (restricted) {
    if (isColumnSummaryCompatibleWithFieldType(member, fieldType)) return undefined;
    return {
      message:
        `summary "${member}" over "${field}" (${declaredAs(shape)}) is a true / false count, for a ` +
        'boolean or toggle field only: here it would print a total as a count',
      hint: `Point "${member}" at a boolean or toggle field, or count "${field}" with count_filled or count_empty.`,
    };
  }
  if (mapping.kind !== 'aggregate') return undefined;
  const fn = mapping.function;
  if (aggregateAcceptsDeclaration(fn, shape)) return undefined;
  return {
    message:
      `summary "${member}" over "${field}" (${declaredAs(shape)}) is refused by the aggregate door ` +
      '(400 INVALID_FIELD); a one-page browser footer is no exception',
    hint: refusedAggregateRemedy(fn, field, shape, summaryMemberOf),
  };
}

/**
 * [#36370] The field-naming position inside `kanban.summary`, the lane foot
 * statistic. Its own table rather than a `POSITIONS` row: the key lives one
 * record further down, as `columns[].summary.field` does. A stale name draws
 * nothing: the board finds no such field on the object, asks no lane read, and
 * every lane's foot goes blank, the statistic the author asked for gone without a word. The
 * `columns[].summary.field` level, not `summarizeField`'s.
 */
const KANBAN_SUMMARY_POSITIONS: Array<{ key: string; severity: Sev }> = [{ key: 'field', severity: 'error' }];

/**
 * [#36370, #36520] The aggregates a `kanban.summary` may name, each with what
 * a refused pair fails to compute. The board answers all four by one grouped
 * aggregate over every record of the lane, so a pair the aggregate door
 * refuses is a lane foot with no figure.
 */
const KANBAN_SUMMARY_AGGREGATES: Readonly<Record<string, string>> = {
  sum: 'totals no number',
  avg: 'averages no number',
  min: 'has no smallest value',
  max: 'has no largest value',
};

/**
 * [#36370, #36520] The refusal a `kanban.summary` of type `sum`, `avg`, `min`
 * or `max` earns over the field it aggregates on `object`, or `undefined` when
 * nothing is judged or the pair is accepted. The same verdict `columns[].summary`
 * asks ({@link columnSummaryRefusal}): the aggregate × field-type table's row
 * for that function over the field's declaration, less the spec's boolean
 * class (`BOOLEAN_VALUE_TYPES`), which the board does not aggregate. The lane
 * read is the server's aggregate, so the pair is judged by the door that
 * answers it. `count` and `none` compare no value.
 */
function kanbanSummaryRefusal(
  summary: Record<string, unknown>,
  graph: ObjectGraph,
  object: string,
): { message: string; hint: string } | undefined {
  const fn = typeof summary.type === 'string' && Object.prototype.hasOwnProperty.call(KANBAN_SUMMARY_AGGREGATES, summary.type)
    ? (summary.type as 'sum' | 'avg' | 'min' | 'max')
    : undefined;
  if (!fn) return undefined;
  const field = strName(summary.field);
  if (!field || field.includes('.')) return undefined;
  const verdict = resolveFieldPath(graph, object, field);
  if (!verdict || isUnjudgeable(verdict) || verdict.kind !== 'ok') return undefined;
  const fieldType = verdict.meta?.type;
  if (!isJudgeableAggregateType(fieldType)) return undefined;
  const shape = { type: fieldType, multiple: verdict.meta?.multiple === true };
  const lacks = KANBAN_SUMMARY_AGGREGATES[fn];
  const hint = `Aggregate a number field of "${object}", or count each lane's cards with \`summary: { type: 'count' }\`.`;
  // A true / false field the door would aggregate as 0 / 1 (a sum is then a
  // count of trues); the board's picker leaves the class out and so does this
  // verdict, read off the spec's class rather than a list of its own.
  if (BOOLEAN_VALUE_TYPES.has(fieldType)) {
    return {
      message:
        `summary "${fn}" over "${field}" (${declaredAs(shape)}) ${lacks}: the board aggregates the values of a number ` +
        'field, and a true / false field draws no figure at the lane\'s foot',
      hint,
    };
  }
  if (aggregateAcceptsDeclaration(fn, shape)) return undefined;
  return {
    message:
      `summary "${fn}" over "${field}" (${declaredAs(shape)}) ${lacks}: the aggregate door refuses ` +
      'the pair (400 INVALID_FIELD), so the lane\'s foot draws no figure',
    hint,
  };
}

/** The nested field positions inside one `columns[]` entry record. */
const COLUMN_ENTRY_POSITIONS: Array<{ block: string; key: string; severity: Sev }> = [
  // `summary` aggregates a column; a stale name aggregates nothing and the
  // footer shows a number for a column nobody asked about.
  { block: 'summary', key: 'field', severity: 'error' },
  { block: 'prefix', key: 'field', severity: 'warning' },
];

/**
 * [#18836] Every field-naming position the two declarative tables above make
 * this rule walk, as `block.key` — a bare key for the list view's own top
 * level, and `columns.<block>.<key>` for a position nested inside a `columns[]`
 * entry.
 *
 * DERIVED, never hand-written: `validate-list-view-field-refs.test.ts` asserts
 * that its own case tables cover exactly this set, so a position added to
 * {@link POSITIONS} with no row over there fails that assertion on the commit
 * that adds it. The floor it replaced counted the test table's own rows, which
 * a position added HERE never moves — the direction #18565 came in through.
 *
 * Deliberately NOT re-exported from the package barrel, and deliberately a
 * FUNCTION rather than a frozen const. Both halves were measured on this
 * branch, `pnpm --filter @objectstack/lint build`, grepping `dist/` with
 * `validateListViewFieldRefs` as the bright control:
 *
 *  - Barrel: `src/index.ts` re-exports this module by NAME (no `export *`), so
 *    an export added here reaches no published entry — 0 occurrences in the
 *    `export {}` clause of `dist/index.js`, 0 in the `__export` map of
 *    `dist/index.cjs`, and 0 in all six `.d.ts`/`.d.cts` files, against 1, 1
 *    and 2 for the control (whose own 0 in the four `runtime*.d.*` files is
 *    what those entries declare, not a dead instrument).
 *  - Const vs function: as `const X = Object.freeze([...])` esbuild kept the
 *    initializer as dead weight — 1 occurrence in each of `dist/index.js`,
 *    `dist/runtime.js` and both `.cjs` siblings. As the function below it is
 *    tree-shaken: 0 occurrences in all 14 `dist/` artifacts, and 10 of the 14
 *    are byte-identical to a build of this package from the pre-export source
 *    — the four JS bundles and all six type files.
 *  - ⛔ The other 4 DO move, and `files[]` ships `dist` whole, so the honest
 *    statement is not "nothing in dist changed": `index.js.map`,
 *    `index.cjs.map`, `runtime.js.map` and `runtime.cjs.map` differ in
 *    `mappings` and `names` only, with `sources` equal and this symbol absent
 *    from `names`. A line offset, not a surface — but a measured one.
 *
 * It names positions only — no severity, no shape — so reading it can never
 * stand in for reading the tables.
 *
 * The two filter walks further down (`listView.filter`,
 * `userFilters.tabs[].filter`) are deliberately absent: they are open code, not
 * table rows, so there is nothing HERE to derive them from. ⛔ Absent from this
 * list is not absent from the test's account of itself — the test declares those
 * two as an explicit list and asserts it exactly, because a row of theirs
 * deleted in silence is the one thing the row-counting floor this replaced did
 * cover.
 */
export function listViewWalkedPositions(): string[] {
  return [
    ...Object.entries(POSITIONS).flatMap(([block, spec]) =>
      [
        ...Object.keys(spec.scalars ?? {}),
        ...Object.keys(spec.lists ?? {}),
        ...Object.keys(spec.entries ?? {}),
      ].map((key) => (block === '' ? key : `${block}.${key}`)),
    ),
    ...COLUMN_ENTRY_POSITIONS.map(({ block, key }) => `columns.${block}.${key}`),
    ...GROUPING_ENTRY_POSITIONS.map(({ key }) => `grouping.fields.${key}`),
    ...KANBAN_SUMMARY_POSITIONS.map(({ key }) => `kanban.summary.${key}`),
  ];
}

/** The reference types a related column may start with. */
const RELATED_COLUMN_HEAD_TYPES: ReadonlySet<string> = new Set(['lookup', 'master_detail']);

/** The object holding user accounts: a lookup at it is refused like a `user` field. */
const USER_OBJECT = 'sys_user';

/** The audit log's object: its page reads the object's list views itself. */
const AUDIT_LOG_OBJECT = 'sys_audit_log';

/**
 * [#43828] Why a dotted column is not a RELATED COLUMN, or `undefined` when it
 * is one, or when this stack cannot tell. See the section "A related column"
 * on this module. `meta` is the head's own definition. Also asked by
 * `validate-field-consumers.ts`: a column refused here reads nothing.
 */
export function relatedColumnRefusal(
  graph: ObjectGraph,
  object: string,
  written: string,
  meta: GraphField | undefined,
  subject: string,
  position: 'column' | 'filter' = 'column',
): { message: string; hint: string } | undefined {
  const inFilter = position === 'filter';
  // Two packages define the head and neither wins here: its type is not known.
  if (meta === undefined) return undefined;
  const [head, tail, ...rest] = written.split('.');
  const denormalise = `denormalise the value onto "${object}" and name that`;
  const wholeColumn = `Show the whole column "${head}", or ${denormalise}`;

  if (meta.type === 'user' || meta.reference === USER_OBJECT) {
    return {
      message: `${subject} "${written}" reads a field of a user: "${head}" points at a person, whose fields a list column cannot show`,
      hint: wholeColumn,
    };
  }
  if (!meta.type || !RELATED_COLUMN_HEAD_TYPES.has(meta.type)) {
    const kind = meta.type ? `of type \`${meta.type}\`` : 'of no declared type';
    const why = meta.type && STRUCTURED_JSON_TYPES.has(meta.type) ? ', stored as one JSON value' : '';
    return {
      message: `${subject} "${written}" starts at "${head}", ${kind}${why}: a dotted column starts at a \`lookup\` or \`master_detail\``,
      hint: wholeColumn,
    };
  }
  if (isMultiValueField({ type: meta.type, multiple: meta.multiple === true } as never)) {
    return {
      message: `${subject} "${written}" starts at "${head}", a ${meta.type} that holds several records: a cell shows a field of one`,
      hint: wholeColumn,
    };
  }
  if (!meta.reference) {
    return {
      message: `${subject} "${written}" starts at "${head}", a ${meta.type} that names no object to read from`,
      hint: `Give "${head}" a \`reference\`, or ${denormalise}`,
    };
  }
  if (rest.length > 0) {
    return {
      message: `${subject} "${written}" crosses more than one relationship: a list ${position} follows one`,
      hint: `Name a field of "${meta.reference}" itself, or ${denormalise}`,
    };
  }
  if (!tail) {
    return {
      message: `${subject} "${written}" names no field after "${head}."`,
      hint: `Name a field of "${meta.reference}", or ${inFilter ? 'filter on' : 'show the whole column'} "${head}"`,
    };
  }

  const verdict = resolveFieldPath(graph, meta.reference, tail);
  // The related object is another package's, or declares no field map here.
  if (!verdict || isUnjudgeable(verdict)) return undefined;
  if (verdict.kind !== 'ok') {
    return {
      message: `${subject} "${written}" names no field of "${meta.reference}".${suggestName(tail, graph.get(meta.reference)?.names ?? [])}`,
      hint: `Name a field that exists on "${meta.reference}", or drop the ${inFilter ? 'condition' : 'column'}`,
    };
  }
  const tailType = verdict.meta?.type;
  if (tailType && REFERENCE_VALUE_TYPES.has(tailType)) {
    return {
      message: `${subject} "${written}" ends at a \`${tailType}\` field of "${meta.reference}", which holds a record's id, not a value to ${inFilter ? 'filter by' : 'show'}`,
      hint: `Name a field of "${meta.reference}" that is not a reference, or ${denormalise}`,
    };
  }
  return undefined;
}

/**
 * [#43828] What a related column cannot carry, each with what it would ask of
 * the server. `none` is the summary that asks for nothing.
 */
const RELATED_COLUMN_REFUSED_KEYS: ReadonlyArray<{
  key: 'sortable' | 'summary' | 'link';
  declared: (value: unknown) => boolean;
  because: string;
}> = [
  { key: 'sortable', declared: (v) => v === true, because: "a list sorts by its own object's fields only" },
  {
    key: 'summary',
    declared: (v) => (isRec(v) ? v.type !== 'none' : typeof v === 'string' && v !== 'none'),
    because: "a footer calculation runs over the list's own object only",
  },
  { key: 'link', declared: (v) => v === true, because: "the link opens the list's own record, not the related one" },
];

/**
 * [#14282] The message and hint for a dotted reference at a position whose
 * name reaches a query door, or `undefined` when the door itself leaves the
 * path unjudged.
 *
 * The wording deliberately borrows the DOORS' own sentences ("no backend
 * serves the path"; "denormalise the value onto '<object>' … and name that").
 * One vocabulary across the doors is a stated value of both refusals — an
 * author refused at author time and one refused at request time must not be
 * sent two different ways about one string.
 *
 * [#22161] The message is one verdict sentence; which positions reach which
 * door, how each door judges a head, and what is left unjudged are
 * `os explain list-view-field-dotted`.
 */
function describeDottedRefusal(
  axis: 'filter' | 'aggregate',
  written: string,
  head: string,
  object: string,
  meta: { type?: string; multiple?: boolean } | undefined,
  subject: string,
): { message: string; hint: string } | undefined {
  // [#22161] One remedy line per door, still in the doors' words ("denormalise
  // the value onto … and name that"); what a denormalised field is (stored,
  // written when the source changes) is `os explain list-view-field-dotted`.
  const denormalise = `denormalise the value onto "${object}" and name that`;

  if (axis === 'aggregate') {
    // No classification: the header query compiles no join, so the aggregate
    // door refuses every dotted operand by name (an unknown column).
    return {
      message:
        `${subject} "${written}" is a dotted path, so the group header query's aggregation refuses it ` +
        `and the grouped view's header query answers 400 INVALID_FIELD`,
      hint: `Order by a field of "${object}" itself, or ${denormalise}`,
    };
  }

  // The FILTER door judges by head class and deliberately serves the rest.
  const headClass = classifyDottedFilterHead(meta);
  if (headClass === null) return undefined;
  const type = meta?.type ? `\`${meta.type}\`` : 'an unreadable';
  const because =
    headClass === 'relation'
      ? "it stores the related record's id"
      : headClass === 'virtual'
        ? 'computed on read, never stored'
        : 'a single scalar value';
  return {
    message:
      `${subject} "${written}" is a dotted path whose head "${head}" is a ${type} field on ` +
      `"${object}" (${because}), so no backend serves the path (400 INVALID_FIELD)`,
    hint: `Filter on a column of "${object}" itself, or ${denormalise}`,
  };
}

/** What the server asks of a related object before it runs a condition on its records (`refuseUnservedRelationTarget`). */
const RELATED_CONDITION_OPERATION = 'list';

/**
 * [#43834] A key of a list view's own `filter` may be `<lookup>.<field>` where
 * a related column may: the list asks the server for the records whose related
 * record matches (the nested-relation form), never for the dotted name.
 *
 * Answers `'served'`, or what the author is told; `undefined` where the head is
 * no single-valued relationship, which stays the filter door's own verdict
 * ({@link describeDottedRefusal}). Refused beyond a related column: a tail
 * computed on read, which has no stored column on the related side either;
 * a related object whose records the data API does not list (`enableOf`), since
 * the server refuses the condition and with it the whole list; and every key of
 * a view whose filter `sentRawBy` sends as it is stored
 * ({@link storedFilterReaders}).
 */
function relatedCondition(
  graph: ObjectGraph,
  object: string,
  raw: unknown,
  sentRawBy: string | undefined,
  enableOf: ReadonlyMap<string, EnableLike | undefined>,
): 'served' | { message: string; hint: string } | undefined {
  const written = strName(raw);
  const [head, tail] = written?.split('.') ?? [];
  if (!written || !head || tail === undefined) return undefined;
  const from = resolveFieldPath(graph, object, head);
  const meta = from?.kind === 'ok' ? from.meta : undefined;
  if (!meta?.type || !RELATED_COLUMN_HEAD_TYPES.has(meta.type) || !meta.reference || meta.reference === USER_OBJECT) return undefined;
  if (isMultiValueField({ type: meta.type, multiple: meta.multiple === true } as never)) return undefined;

  const denormalise = `denormalise the value onto "${object}" and name that`;
  if (sentRawBy !== undefined) {
    return {
      message:
        `filter key "${written}" names a field of a related record, but ${sentRawBy} sends the view's filter as it is ` +
        'stored, and the server refuses a dotted name (400 INVALID_FIELD)',
      hint: `Filter on a column of "${object}" itself, or ${denormalise}`,
    };
  }
  const enable = enableOf.get(meta.reference);
  if (!canServeApiOperation(enable, RELATED_CONDITION_OPERATION)) {
    const switchedOff = enable?.apiEnabled === false;
    return {
      message:
        `filter key "${written}" reads "${meta.reference}", which the data API does not list ` +
        `(\`enable.${switchedOff ? 'apiEnabled` is false' : 'apiMethods` lacks `list`'}), so the server refuses the ` +
        `condition and the whole list with it (${switchedOff ? '404 OBJECT_API_DISABLED' : '405 OBJECT_API_METHOD_NOT_ALLOWED'})`,
      hint:
        `Filter on a column of "${object}" itself, or make "${meta.reference}" listable ` +
        `(${switchedOff ? '`enable.apiEnabled: true`' : '`list` in `enable.apiMethods`'}) unless it is closed on purpose`,
    };
  }
  const refusal = relatedColumnRefusal(graph, object, written, meta, 'filter key', 'filter');
  if (refusal !== undefined) return refusal;
  const end = resolveFieldPath(graph, meta.reference, tail);
  if (end?.kind === 'ok' && isVirtualSearchField(end.meta as never)) {
    return {
      message:
        `filter key "${written}" ends at a \`${end.meta?.type ?? 'formula'}\` field of "${meta.reference}": it has no ` +
        'stored column, so the server cannot filter by it',
      hint: `Filter on a stored field of "${meta.reference}" that it reads, or ${denormalise}`,
    };
  }
  return 'served';
}

/** The page blocks that hand a named view's filter to the list, which writes a related condition out. */
const LIST_BLOCK_TYPES: ReadonlySet<unknown> = new Set(['list-view', 'list']);

/** The opening tags of {@link LIST_BLOCK_TYPES} in a page written as source. */
const LIST_BLOCK_TAG = /<(?:list-view|ListView|list|List)\b[^>]*>/g;

/**
 * [#43834] Who reads a list view's stored `filter` outside the list, and sends
 * its keys to the server as they are written, in the words of a finding:
 *
 *  - the audit log page, which reads the views of `sys_audit_log`;
 *  - a page whose blocks take the view by name: each block but `list-view`
 *    lays the view's filter on its own query. So do a related list's
 *    `parentDataSource` and an app page's `record`. In a page written as
 *    source every object and view named is paired, since its blocks are not
 *    read one by one.
 *
 * A page is known only where it is in the same stack: a view written on its own
 * (the runtime save door) is judged without the pages that name it.
 *
 * [#45440] The subscription link of a `calendar` view is not one of them: it
 * asks the nested form the list sends (`comparisonReader` in plugin-auth's
 * `calendar-feed-source.ts`), so a calendar is judged as any other list view.
 */
function storedFilterReaders(stack: AnyRec): (object: string, name: string | undefined) => string | undefined {
  const bare = (object: string, name: string): string => (name.startsWith(`${object}.`) ? name.slice(object.length + 1) : name);
  const named = new Map<string, string>();
  asArray(stack.pages).forEach((page, i) => {
    if (!isRec(page)) return;
    const claim = (object: string | undefined, view: string | undefined): void => {
      if (object && view) named.set(`${object}\n${bare(object, view)}`, `page "${strName(page.name) ?? `#${i}`}"`);
    };
    const claimBinding = (binding: unknown): void => {
      if (isRec(binding)) claim(strName(binding.object), strName(binding.view));
    };
    if (isSourceAuthoredPage(page)) {
      const source = (strName(page.source) ?? '').replace(LIST_BLOCK_TAG, '');
      const literals = (key: string): string[] =>
        [...source.matchAll(new RegExp(`\\b${key}["']?\\s*:\\s*["'\`]([\\w.]+)["'\`]`, 'g'))].map((match) => match[1]!);
      for (const object of literals('object')) for (const view of literals('view')) claim(object, view);
      return;
    }
    claimBinding(page.record);
    for (const { component } of walkPageComponents(page, `pages[${i}]`)) {
      if (!LIST_BLOCK_TYPES.has(component.type)) claimBinding(component.dataSource);
      if (isRec(component.properties)) claimBinding(component.properties.parentDataSource);
    }
  });
  return (object, name) => {
    if (object === AUDIT_LOG_OBJECT) return 'the audit log page';
    return name === undefined ? undefined : named.get(`${object}\n${bare(object, name)}`);
  };
}

/**
 * Validate every list view's field references against the object graph.
 * Returns findings (empty = clean). Pure `(stack) => Finding[]`; no I/O, and
 * safe on both the schema-parsed stack and the raw config the `lint` path
 * carries.
 */
export function validateListViewFieldRefs(
  stack: AnyRec,
  options?: ListViewFieldRefOptions,
): ListViewFieldRefFinding[] {
  const findings: ListViewFieldRefFinding[] = [];
  if (!isRec(stack)) return findings;

  // [#30383] The objects as the registry serves them, every `objectExtensions`
  // field folded in: the graph and the option map below both read this, so a
  // column, filter key or `groupByField` naming a field a sibling package adds
  // resolves as it does at runtime.
  const servedStack = objectsAsServed(stack);
  // [#30608] Skip 2 is asked of the DECLARED object: one that declares no
  // readable field map (an introspected schema) stays `null`, unjudgeable,
  // when an extension adds to it, as the write, readonly and sort rules keep
  // it. The served graph alone reads such an object as having only the
  // extension's fields, and so refused every column naming one of its own.
  const declaredGraph = indexObjectGraph(stack);
  const graph: ObjectGraph = new Map(
    [...indexObjectGraph({ objects: servedStack.objects })].map(
      ([name, served]) => [name, declaredGraph.get(name) === null ? null : served] as const,
    ),
  );
  const scope = options?.packageScope;
  // [#24668] The whole collection, stated — and only without a closure, which
  // is the narrower set and wins.
  const whole = !scope && options?.wholeCollection === true;
  // [#24563] Under a stated closure an empty graph is still a verdict: every
  // object binding is then outside it, and is refused below. [#24668] An empty
  // WHOLE collection is not: no deployment serves zero objects, so it means
  // the host supplied no universe (see the section of that name).
  // The retired-key finding below does not depend on any field map, so an
  // empty graph only switches the field positions off.
  const noUniverse = graph.size === 0 && !scope;
  const filterSentRawBy = storedFilterReaders(stack);
  // [#43834] The `enable` of each object of this stack; any other object is not judged.
  const enableOf = new Map(recordsOf(stack.objects).map((obj) => [strName(obj.name) ?? '', obj.enable as EnableLike | undefined]));

  // [#26719] Each declared dataset's base object, by dataset name — what a
  // list view's `chart.dataset` is judged against. A dataset that declares no
  // object is absent here and so not judged.
  const datasetObjects = new Map<string, string>();
  for (const ds of recordsOf(stack.datasets)) {
    const name = strName(ds.name);
    const object = strName(ds.object);
    if (name && object) datasetObjects.set(name, object);
  }

  /**
   * [#26719] A list view's chart bound to a dataset over another object than
   * the one the list view lists — see the section of that name on this module.
   */
  const checkChartDataset = (listView: AnyRec, object: string, where: string, path: string): void => {
    const chart = listView.chart;
    if (!isRec(chart)) return;
    const dataset = strName(chart.dataset);
    if (!dataset) return;
    const datasetObject = datasetObjects.get(dataset);
    if (!datasetObject || datasetObject === object) return;
    findings.push({
      severity: 'error',
      rule: LIST_VIEW_CHART_DATASET_FOREIGN_OBJECT,
      where,
      path: `${path}.chart.dataset`,
      message:
        `chart binds dataset "${dataset}" over object "${datasetObject}", but this list view lists ` +
        `"${object}": the chart would plot "${datasetObject}" records under "${object}"`,
      hint: `Bind a dataset whose \`object\` is "${object}", or move the chart to a list view of "${datasetObject}" or to a dashboard`,
    });
  };

  /**
   * [#24563] One list view whose binding is not in the stated closure — see
   * the section of that name on this module. One finding per list view, at
   * the key the binding was read from.
   */
  const reportOutsideClosure = (
    closure: NonNullable<ListViewFieldRefOptions['packageScope']>,
    object: string,
    where: string,
    path: string,
  ): void => {
    const pkg = closure.packageId;
    // [#47982] The package's own object, still a draft: publish it, and no dependency is missing.
    const draft = ownDraftObjectWords(object, closure, 'view');
    if (draft) {
      findings.push({
        severity: 'error',
        rule: LIST_VIEW_OBJECT_OUTSIDE_CLOSURE,
        where,
        path,
        message: `binds object "${object}", ${draft.is}, so none of the view's field references are checked.`,
        hint: draft.hint,
      });
      return;
    }
    findings.push({
      // `error`: the save door refuses it — see the section of that name on
      // this module for why, and for the flow door's matching verdict.
      severity: 'error',
      rule: LIST_VIEW_OBJECT_OUTSIDE_CLOSURE,
      where,
      path,
      message:
        `binds object "${object}", which is outside package "${pkg}"'s closure (its own objects, the objects of ` +
        `the packages its manifest declares in \`dependencies\`, and platform objects), so none of the view's ` +
        `field references are checked.` +
        suggestName(object, graph.keys()),
      // [#27827] The one closure prescription the flow and dataset doors print too.
      hint: closureDependencyRemedy(object, pkg, 'bind the view to an object inside that closure'),
    });
  };

  /**
   * [#24668] One list view whose binding exists nowhere in the whole
   * collection — see the section of that name on this module. One finding per
   * list view, at the key the binding was read from; the nearest name rides
   * the hint so the differential's fingerprint does not move with the
   * snapshot's object names.
   */
  const reportUnknownObject = (object: string, where: string, path: string): void => {
    findings.push({
      severity: 'error',
      rule: LIST_VIEW_OBJECT_UNKNOWN,
      where,
      path,
      message:
        `binds object "${object}", which is not a published object of this deployment (no installed package, platform ` +
        `object or published object has that name; a draft does not count), so none of the view's field references ` +
        `are checked.`,
      hint:
        `Bind the view to an object that exists, or publish the object "${object}" before the view or together with it.` +
        suggestName(object, graph.keys()),
    });
  };

  /**
   * [#28018] The inline option values each object's fields declare, read from
   * the same served objects the graph indexes. A field with no non-empty
   * inline `options` array is absent: its lanes are not judged. [#30383] So is
   * a field two packages tie on: which definition's options win is
   * registration order.
   */
  const optionValues = new Map<string, Map<string, ReadonlySet<string>>>();
  for (const obj of objectsWithoutTiedFields(servedStack)) {
    const objName = strName(obj.name);
    if (!objName) continue;
    const byField = new Map<string, ReadonlySet<string>>();
    for (const field of recordsOf(obj.fields)) {
      const fieldName = strName(field.name);
      if (!fieldName || !Array.isArray(field.options)) continue;
      const values = new Set<string>();
      for (const option of field.options) {
        const value = isRec(option) ? strName(option.value) : undefined;
        if (value) values.add(value);
      }
      if (values.size > 0) byField.set(fieldName, values);
    }
    optionValues.set(objName, byField);
  }

  /**
   * [#28018] `kanban.lanes`, judged once a list view's bound object resolves:
   * every entry must be an inline option of `groupByField`. See the section of
   * that name on this module.
   *
   * It reads only the option map above, built from inline `options[].value`.
   * A future `FieldSchema` key that widens the inline options a `groupByField`
   * may carry must join that map, or a lane naming a widened option is
   * reported as unknown.
   */
  const checkKanbanLanes = (listView: AnyRec, object: string, where: string, path: string): void => {
    const kanban = listView.kanban;
    if (!isRec(kanban) || !Array.isArray(kanban.lanes)) return;
    const groupBy = strName(kanban.groupByField);
    if (!groupBy) return;
    const options = optionValues.get(object)?.get(groupBy);
    if (!options) return;
    kanban.lanes.forEach((lane, i) => {
      const written = strName(lane);
      if (!written || options.has(written)) return;
      findings.push({
        severity: 'error',
        rule: LIST_VIEW_KANBAN_LANE_UNKNOWN,
        where: `${where} › kanban`,
        path: `${path}.kanban.lanes[${i}]`,
        message:
          `lanes[${i}] "${written}" is not an option of "${object}.${groupBy}": no card lands in that lane, and ` +
          `cards with the option it meant fall into \`Uncategorized\`.` +
          suggestName(written, options),
        hint: `Write an option's stored \`value\` of "${object}.${groupBy}" (not its label), or drop the entry`,
      });
    });
  };

  /**
   * [#28018] A `kanban.lanes` value listed twice, reported at the second entry.
   * Needs no field map, so it runs before every skip.
   */
  const checkKanbanLaneRepeats = (listView: AnyRec, where: string, path: string): void => {
    const kanban = listView.kanban;
    if (!isRec(kanban) || !Array.isArray(kanban.lanes)) return;
    const firstAt = new Map<string, number>();
    kanban.lanes.forEach((lane, i) => {
      const written = strName(lane);
      if (!written) return;
      const first = firstAt.get(written);
      if (first === undefined) {
        firstAt.set(written, i);
        return;
      }
      findings.push({
        severity: 'error',
        rule: LIST_VIEW_KANBAN_LANE_REPEATED,
        where: `${where} › kanban`,
        path: `${path}.kanban.lanes[${i}]`,
        message:
          `lanes[${i}] "${written}" repeats lanes[${first}]: the board would draw two lanes with one id, so a card ` +
          `carrying that value has two lanes to fall into`,
        hint: `List each lane once: delete lanes[${i}]`,
      });
    });
  };

  /**
   * [#35143] A `kanban` board grouped by a field with no fixed set of lanes —
   * see the section "A board grouped by a field with no lanes of its own" on
   * this module. Once per list view, at `kanban.groupByField`.
   */
  const checkKanbanGroupField = (listView: AnyRec, object: string, where: string, path: string): void => {
    if (listView.type !== 'kanban' || !isRec(listView.kanban)) return;
    const groupBy = strName(listView.kanban.groupByField);
    if (!groupBy || groupBy.includes('.')) return;
    const verdict = resolveFieldPath(graph, object, groupBy);
    if (!verdict || verdict.kind !== 'ok' || !verdict.meta?.type) return;
    const { type, multiple } = verdict.meta;
    const multi = isMultiValueField({ type, multiple } as never);
    if (!multi && KANBAN_CATEGORICAL_TYPES.has(type)) return;
    // The grid remedy is offered only where it holds. A list view `grouping`
    // compiles to the group-header query the grid sends to `engine.aggregate`,
    // which refuses a `groupBy` over a multi-value or structured-JSON field
    // (`assertGroupByNamesNoJsonStoredField`) and over a virtual `formula`
    // field (`assertGroupByTargetsAreStored`), `400 INVALID_FIELD`. Those three
    // classes, read from the same spec predicates, get a grid column instead
    // (the verdict `list-view-group-field-ungroupable` gives such a grouping).
    const ungroupable = groupByRefusedClass(verdict.meta);
    const gridRemedy = ungroupable === null
      ? `show "${groupBy}" as a grid grouping`
      : `show "${groupBy}" as a grid column (a list cannot be grouped by ${ungroupable})`;
    findings.push({
      severity: 'warning',
      rule: LIST_VIEW_KANBAN_GROUP_FIELD_UNCATEGORICAL,
      where: `${where} › kanban`,
      path: `${path}.kanban.groupByField`,
      message: multi
        ? `"${object}.${groupBy}" is a multi-valued \`${type}\` field: a card holding several values falls into ` +
          'one lane named by all of them together'
        : `"${object}.${groupBy}" is a \`${type}\` field: the board draws a lane per distinct value on its loaded ` +
          'cards, none for a value no card holds, and none on an empty list',
      hint:
        `Group the board by a single-valued \`select\` (one lane per option), a boolean or a lookup, or ${gridRemedy}`,
    });
  };

  /**
   * Judge ONE written reference at one position.
   *
   * The HEAD segment is what is resolved — see the dotted-path note on this
   * module. `written` is carried into the message so the author reads back the
   * string they typed rather than the segment the rule judged.
   */
  const check = (
    raw: unknown,
    object: string,
    severity: Sev,
    where: string,
    path: string,
    subject: string,
    axis: DottedAxis = undefined,
  ): void => {
    const written = strName(raw);
    if (!written) return;
    const head = written.split('.')[0];
    if (!head) return;
    const verdict = resolveFieldPath(graph, object, head);
    if (isUnjudgeable(verdict) || !verdict) return;
    const account = describeFieldPathVerdict(verdict, head, subject);
    const dotted = head !== written;

    if (!account) {
      // The head resolves, so the FIRST class (#14107) has nothing to say.
      // The SECOND class (#14282) does, at the positions whose name reaches a
      // door — see the module note.
      if (!dotted || !axis) return;
      const meta = verdict.kind === 'ok' ? verdict.meta : undefined;
      // A dotted column is one the console can request (#43828), so it is
      // judged by its form; every other axis by its door's own refusal.
      const refusal =
        axis === 'column'
          ? relatedColumnRefusal(graph, object, written, meta, subject)
          : describeDottedRefusal(axis, written, head, object, meta, subject);
      if (!refusal) return;
      findings.push({
        // Always `error`, and not the position's own tier: the family's
        // severity line puts "refused outright" in the gating tier, and every
        // position in `DOTTED_AXIS` is refused outright by its door. (It
        // coincides with each of their declared tiers today; a position added
        // to that table with a `warning` tier would need this re-read.)
        severity: 'error',
        rule: LIST_VIEW_FIELD_DOTTED,
        where,
        path,
        message: refusal.message,
        hint: refusal.hint,
      });
      return;
    }

    findings.push({
      severity,
      rule: LIST_VIEW_FIELD_UNKNOWN,
      where,
      path,
      // [#22161] The shared field-path verdict, plus which written reference
      // it judged when that was dotted. What the miss costs at each position,
      // and why only the head is judged, are `os explain list-view-field-unknown`.
      message:
        account.message
        + (dotted ? ` (the head of "${written}"${axis === 'column' ? '' : ': a list view compiles no joins'})` : ''),
      // [#22161] The remedy alone: the verdict's "Did you mean" names the
      // nearest field, so the object's field list (`account.detail`) is not
      // echoed.
      hint: `Name a field that exists on "${object}", or drop the entry`,
    });
  };

  /**
   * [#25786] One `grouping.fields[]` entry's `orderBy` — see the section of
   * that name on this module: the shared existence and dotted verdicts at the
   * `aggregate` axis, then the orderability of the field's declared type.
   */
  const checkGroupOrder = (
    entry: AnyRec,
    position: (typeof GROUPING_ENTRY_POSITIONS)[number],
    object: string,
    where: string,
    path: string,
    subject: string,
  ): void => {
    const written = strName(entry[position.key]);
    // Ordering by its own grouping field compiles no node: nothing to judge here.
    if (!written || written === strName(entry.field)) return;
    check(written, object, position.severity, where, path, subject, position.axis);
    if (written.includes('.')) return;
    const verdict = resolveFieldPath(graph, object, written);
    if (!verdict || verdict.kind !== 'ok') return;
    const type = verdict.meta?.type;
    if (!type || !FIELD_TYPES.has(type)) return;
    const fn = entry.order === 'desc' ? 'max' : 'min';
    if (isAggregateCompatibleWithFieldType(fn, type)) return;
    findings.push({
      severity: 'error',
      rule: LIST_VIEW_GROUP_ORDER_UNORDERABLE,
      where,
      path,
      message:
        `${subject} "${written}" is a \`${type}\` field, and \`${fn}\` over it is refused by the aggregate door ` +
        `(400 INVALID_FIELD), so the grouped view's header query fails and no group renders`,
      hint:
        virtualFieldAggregateRemedy(fn, type) ??
        `Order by a numeric, date/time or boolean field of "${object}" (for a text label, a number field holding ` +
          `its rank), or remove \`${position.key}\``,
    });
  };

  /**
   * [#38654] A grid grouping level's dotted `field` — see the section of that
   * name on this module. The engine's own condition (`assertGroupByTargetsAreStored`):
   * a dotted name the object does not declare verbatim, refused whatever its
   * head or leaf. Judged only where the head resolves: a head that resolves to
   * nothing is already `list-view-field-unknown`, and an unjudgeable one stays
   * unjudged.
   */
  const checkGroupFieldDotted = (
    written: string,
    object: string,
    where: string,
    path: string,
    subject: string,
    effect: string,
  ): void => {
    if (graph.get(object)?.names.has(written)) return;
    const head = written.split('.')[0];
    if (!head) {
      // [#38794] An empty head (`.name`) names no field to walk from, and the
      // engine refuses it as it refuses every undeclared dotted name.
      findings.push({
        severity: 'error',
        rule: LIST_VIEW_FIELD_DOTTED,
        where,
        path,
        message:
          `${subject} "${written}" starts with a dot, so it names no field of "${object}"; ${effect}`,
        hint: `Group by a stored single-valued field of "${object}", named without a leading dot`,
      });
      return;
    }
    const verdict = resolveFieldPath(graph, object, head);
    if (!verdict || verdict.kind !== 'ok') return;
    // The engine's own reading of the head, for the remedy only: a
    // single-valued relation can be grouped by itself, one group per related
    // record; a multi-valued one cannot (`list-view-group-field-ungroupable`).
    const meta = verdict.meta;
    const relation = typeof meta?.type === 'string' && REFERENCE_VALUE_TYPES.has(meta.type);
    const single = relation && !isMultiValueField({ type: meta?.type, multiple: meta?.multiple === true } as never);
    findings.push({
      severity: 'error',
      rule: LIST_VIEW_FIELD_DOTTED,
      where,
      path,
      message:
        `${subject} "${written}" is a dotted path; ${effect}`,
      hint: single
        ? `Group by "${head}" itself (one group per related record), or denormalise the value onto "${object}" and name that`
        : `Group by a stored single-valued field of "${object}", or denormalise the value onto "${object}" and name that`,
    });
  };

  /**
   * [#38433] One `grouping.fields[]` entry's `field` — see the section of that
   * name on this module: a declared field `engine.aggregate` does not group by.
   */
  const checkGroupField = (
    listView: AnyRec,
    entry: AnyRec,
    object: string,
    where: string,
    path: string,
    subject: string,
  ): void => {
    const written = strName(entry.field);
    if (!written) return;
    if (written.includes('.')) {
      const effect = dottedGroupingEffect(listView, path);
      if (effect !== null) checkGroupFieldDotted(written, object, where, path, subject, effect);
      return;
    }
    if (!groupingReachesAggregate(listView)) return;
    const verdict = resolveFieldPath(graph, object, written);
    if (!verdict || verdict.kind !== 'ok') return;
    const refused = groupByRefusedClass(verdict.meta);
    if (refused === null) return;
    findings.push({
      severity: 'error',
      rule: LIST_VIEW_GROUP_FIELD_UNGROUPABLE,
      where,
      path,
      message:
        `${subject} "${written}" is ${refused} (\`${verdict.meta?.type}\`), which the engine does not group by: ` +
        "the grid's group header query answers 400 INVALID_FIELD and no group renders",
      hint: `Show "${written}" as a grid column, or group by a stored single-valued field of "${object}"`,
    });
  };

  /**
   * [#32449] One `columns[]` entry's `summary` — see the section of that name
   * on this module: the member's function over the aggregated field's
   * declaration, asked of the aggregate door's own verdict.
   */
  const checkColumnSummary = (column: AnyRec, object: string, where: string, path: string): void => {
    const refusal = columnSummaryRefusal(column, graph, object);
    if (refusal === undefined) return;
    findings.push({ severity: 'error', rule: LIST_VIEW_SUMMARY_FIELD_TYPE_REFUSED, where, path, ...refusal });
  };

  /**
   * [#43828] The keys of one RELATED column that ask the server for what it
   * serves over the list's own object only. Judged where the column itself is
   * well formed or not judgeable; a refused one already has its finding.
   * Returns whether the column's `field` is a dotted path at all.
   */
  const checkRelatedColumnKeys = (column: AnyRec, object: string, where: string, path: string): boolean => {
    const written = strName(column.field);
    if (!written || !written.includes('.')) return false;
    const verdict = resolveFieldPath(graph, object, written.split('.')[0]!);
    if (!verdict || verdict.kind !== 'ok') return true;
    if (relatedColumnRefusal(graph, object, written, verdict.meta, 'field') !== undefined) return true;
    for (const { key, declared, because } of RELATED_COLUMN_REFUSED_KEYS) {
      if (!declared(column[key])) continue;
      findings.push({
        severity: 'error',
        rule: LIST_VIEW_FIELD_DOTTED,
        where,
        path: `${path}.${key}`,
        message: `column "${written}" shows a field of the related record and cannot carry \`${key}\`: ${because}`,
        hint: `Remove \`${key}\` from the column, or denormalise the value onto "${object}" and name that`,
      });
    }
    return true;
  };

  /**
   * [#43828] A dotted name at `rowColor.field`: warned, not refused. The grid
   * reads it as a flat key of the row and colours nothing, and the list still
   * opens with every row. Judged where the head resolves: one that does not is
   * `list-view-field-unknown`.
   */
  const checkRowColorDotted = (listView: AnyRec, object: string, where: string, path: string): void => {
    const written = isRec(listView.rowColor) ? strName(listView.rowColor.field) : undefined;
    if (!written || !written.includes('.') || graph.get(object)?.names.has(written)) return;
    const verdict = resolveFieldPath(graph, object, written.split('.')[0]!);
    if (!verdict || verdict.kind !== 'ok') return;
    findings.push({
      severity: 'warning',
      rule: LIST_VIEW_FIELD_DOTTED,
      where,
      path: `${path}.rowColor.field`,
      message: `rowColor.field "${written}" is a dotted path: row colour reads the list's own fields only, so no row is coloured`,
      hint: `Colour by a field of "${object}" itself, or denormalise the value onto "${object}" and name that`,
    });
  };

  /**
   * [#44556] A dotted name a layout other than a grid reads as a flat key of
   * the row: warned, not refused. Judged where the head resolves, and never at
   * a column that already has a dotted finding of its own.
   */
  const checkFlatNames = (listView: AnyRec, object: string, where: string, path: string): void => {
    const readsFlat = (written: string): boolean =>
      !graph.get(object)?.names.has(written) &&
      resolveFieldPath(graph, object, written.split('.')[0]!)?.kind === 'ok';
    for (const { block, at, message, hint } of flatNameAdvisories(listView, object, readsFlat)) {
      const entry = `${path}.${at.replace(/\.field$/, '')}`;
      const told = findings.some(
        (f) => f.rule === LIST_VIEW_FIELD_DOTTED && (f.path === entry || f.path.startsWith(`${entry}.`)),
      );
      if (told) continue;
      findings.push({
        severity: 'warning',
        rule: LIST_VIEW_FIELD_DOTTED,
        where: block === '' ? where : `${where} › ${block}`,
        path: `${path}.${at}`,
        message,
        hint,
      });
    }
  };

  /**
   * Every position on ONE list view record. `bindingPath` is the key the
   * binding `object` was read from, where an unresolvable binding is reported;
   * `viewName` is the name the view is served under.
   */
  const checkListView = (
    listView: AnyRec,
    object: string | undefined,
    where: string,
    path: string,
    bindingPath: string,
    viewName: string | undefined,
  ): void => {
    if (!isRec(listView)) return;

    // ── A retired key, reported by name before any skip: its verdict does
    // not depend on the binding or on a field map (see LIST_VIEW_KEY_RETIRED).
    for (const key of LIST_VIEW_RETIRED_KEYS_REPORTED) {
      if (!Object.prototype.hasOwnProperty.call(listView, key)) continue;
      const prescription = listViewRetiredKeyPrescription(key);
      if (prescription === null) continue;
      findings.push({
        severity: 'error',
        rule: LIST_VIEW_KEY_RETIRED,
        where,
        path: `${path}.${key}`,
        message: `\`${key}\` is a retired list-view key: ${retiredKeyVerdictHead(prescription)}, so \`os validate\` and \`os build\` refuse this list view`,
        hint: retiredKeyRemedy(prescription),
      });
    }
    checkKanbanLaneRepeats(listView, where, path);
    if (noUniverse) return;

    // ── Skip 4 (this surface's own): a list view bound to a non-`object`
    // provider names no fields on any object graph.
    const data = listView.data;
    if (isRec(data)) {
      const provider = strName(data.provider);
      if (provider && provider !== 'object') return;
    }
    if (!object) return;

    // ── Skips 1 & 2, once for the whole list view ──
    // An unresolvable base object is `validate-object-references.ts`' finding;
    // resolving anything against it here would turn one typo into a finding
    // per position.
    // [#24563] Except under a stated package closure, where the base object
    // was dropped by the closure or exists nowhere: refused once, and the
    // positions stay unjudged (see the section of that name on this module).
    // [#24668] And against the stated whole collection, where it exists
    // nowhere: refused once the same way.
    if (!graph.has(object)) {
      if (scope) reportOutsideClosure(scope, object, where, bindingPath);
      else if (whole) reportUnknownObject(object, where, bindingPath);
      return;
    }
    // [#26719] Before skip 2: the chart's dataset is judged by its object's
    // NAME, so an object with no readable field map is judged too.
    checkChartDataset(listView, object, where, path);
    if (!graph.get(object)) return;
    // Bound to a `const` so the narrowing survives into the nested closures
    // below (a parameter's narrowing does not).
    const bound: string = object;

    for (const [block, spec] of Object.entries(POSITIONS)) {
      const host = block === '' ? listView : listView[block];
      if (!isRec(host)) continue;
      const hostPath = block === '' ? path : `${path}.${block}`;
      const hostWhere = block === '' ? where : `${where} › ${block}`;

      for (const [key, severity] of Object.entries(spec.scalars ?? {})) {
        check(host[key], bound, severity, hostWhere, `${hostPath}.${key}`, key);
      }

      for (const [key, severity] of Object.entries(spec.lists ?? {})) {
        const list = host[key];
        if (!Array.isArray(list)) continue;
        const axis = dottedAxisAt(block, key);
        list.forEach((entry, i) => {
          check(entry, bound, severity, hostWhere, `${hostPath}.${key}[${i}]`, `${key}[${i}]`, axis);
        });
      }

      for (const [key, severity] of Object.entries(spec.entries ?? {})) {
        const list = host[key];
        if (!Array.isArray(list)) continue;
        const axis = dottedAxisAt(block, key);
        list.forEach((entry, i) => {
          const entryPath = `${hostPath}.${key}[${i}]`;
          if (typeof entry === 'string') {
            check(entry, bound, severity, hostWhere, entryPath, `${key}[${i}]`, axis);
            return;
          }
          if (!isRec(entry)) return;
          check(entry.field, bound, severity, hostWhere, `${entryPath}.field`, `${key}[${i}].field`, axis);
          // [#25786] The keys a `grouping.fields[]` entry carries beside `field`.
          if (block === 'grouping' && key === 'fields') {
            checkGroupField(listView, entry, bound, hostWhere, `${entryPath}.field`, `${key}[${i}].field`);
            for (const nested of GROUPING_ENTRY_POSITIONS) {
              checkGroupOrder(entry, nested, bound, hostWhere, `${entryPath}.${nested.key}`, `${key}[${i}].${nested.key}`);
            }
            return;
          }
          // The nested positions a `columns[]` entry carries.
          if (block !== '' || key !== 'columns') return;
          for (const nested of COLUMN_ENTRY_POSITIONS) {
            const sub = entry[nested.block];
            if (!isRec(sub)) continue;
            check(
              sub[nested.key],
              bound,
              nested.severity,
              `${hostWhere} › ${key}[${i}].${nested.block}`,
              `${entryPath}.${nested.block}.${nested.key}`,
              `${nested.block}.${nested.key}`,
            );
          }
          // [#43828] A related column carries no summary at all, so its function is not judged.
          if (checkRelatedColumnKeys(entry, bound, hostWhere, entryPath)) return;
          // [#32449] The summary's function over the field it aggregates.
          checkColumnSummary(entry, bound, `${hostWhere} › ${key}[${i}].summary`, `${entryPath}.summary`);
        });
      }
    }

    checkRowColorDotted(listView, bound, where, path);
    checkFlatNames(listView, bound, where, path);
    checkKanbanLanes(listView, bound, where, path);
    checkKanbanGroupField(listView, bound, where, path);

    // [#36370, #36520] The lane foot statistic: the field it names, then the
    // `sum` / `avg` / `min` / `max` over that field's declaration.
    const kanbanSummary = isRec(listView.kanban) ? listView.kanban.summary : undefined;
    if (isRec(kanbanSummary)) {
      for (const { key, severity } of KANBAN_SUMMARY_POSITIONS) {
        check(kanbanSummary[key], bound, severity, `${where} › kanban.summary`, `${path}.kanban.summary.${key}`, `summary.${key}`);
      }
      const refusal = kanbanSummaryRefusal(kanbanSummary, graph, bound);
      if (refusal !== undefined) {
        findings.push({
          severity: 'error',
          rule: LIST_VIEW_SUMMARY_FIELD_TYPE_REFUSED,
          where: `${where} › kanban.summary`,
          path: `${path}.kanban.summary`,
          ...refusal,
        });
      }
    }

    // ── Filter KEYS: the view's own filter and the tab presets inside
    // `userFilters`. `walkFilterFieldKeys` handles all three authored filter
    // shapes (Mongo condition object, `{ field, operator, value }` rules,
    // `[field, op, value]` triples) so a filter authored one way is not judged
    // while another is silently skipped (#3574's own failure mode).
    //
    // The list view's OWN `tabs` is not walked: it is a `retiredKey` tombstone
    // on every list-view shape, and this rule judges the PARSED stack
    // (`input: 'parsed'` in the authoring-rule registry), where the key can
    // never arrive — the parse refuses it with its prescription first.
    // [#35143] A filter key naming a field computed on read — see the section
    // "A filter on a field computed on read" on this module. An undotted key
    // only: a dotted one is the dotted verdict's, judged by `check` above.
    const checkFilterVirtual = (raw: unknown, object: string, filterWhere: string, at: string): void => {
      const written = strName(raw);
      if (!written || written.includes('.')) return;
      const verdict = resolveFieldPath(graph, object, written);
      if (!resolvesToVirtualField(verdict)) return;
      findings.push({
        severity: 'error',
        rule: LIST_VIEW_FILTER_FIELD_VIRTUAL,
        where: filterWhere,
        path: at,
        ...virtualFilterKeyAccount(
          verdict,
          written,
          'the list\'s query (400 INVALID_FIELD) and the view opens on that error',
        ),
      });
    };

    // [#45477] The other half of a rule that compares two fields: the field its
    // `value` names exists, and the two may be compared. A formula on the left
    // is `checkFilterVirtual`'s, which says it once.
    const checkComparedWith = (field: string, comparedWith: FilterFieldKey['comparedWith'], filterWhere: string): void => {
      if (!comparedWith) return;
      check(comparedWith.field, bound, 'error', filterWhere, comparedWith.path, 'the field compared with', 'filter');
      if (resolvesToVirtualField(resolveFieldPath(graph, bound, field))) return;
      const refusal = fieldComparisonRefusal(graph, bound, field, comparedWith.field);
      if (!refusal) return;
      findings.push({
        severity: 'error',
        rule: FILTER_FIELD_COMPARISON_REFUSED,
        where: filterWhere,
        path: comparedWith.path,
        ...refusal,
      });
    };

    // [#43834] `related` judges a key on a field of a related record; only the
    // view's own filter has one, since a preset is sent as it is written.
    const checkFilter = (
      filter: unknown,
      filterWhere: string,
      filterPath: string,
      related?: (field: unknown) => ReturnType<typeof relatedCondition>,
    ): void => {
      if (filter === undefined || filter === null) return;
      walkFilterFieldKeys(filter, filterPath, ({ field, path: at, comparedWith }) => {
        checkComparedWith(field, comparedWith, filterWhere);
        const verdict = related?.(field);
        if (verdict === 'served') return;
        if (verdict !== undefined) {
          findings.push({ severity: 'error', rule: LIST_VIEW_FIELD_DOTTED, where: filterWhere, path: at, ...verdict });
          return;
        }
        check(field, bound, 'error', filterWhere, at, 'filter key', 'filter');
        checkFilterVirtual(field, bound, filterWhere, at);
      });
    };

    const sentRawBy = filterSentRawBy(bound, viewName);
    checkFilter(listView.filter, `${where} › filter`, `${path}.filter`, (field) => relatedCondition(graph, bound, field, sentRawBy, enableOf));

    const checkTabs = (tabs: unknown, tabsWhere: string, tabsPath: string): void => {
      if (!Array.isArray(tabs)) return;
      tabs.forEach((tab, i) => {
        if (!isRec(tab)) return;
        const name = strName(tab.name) ?? `#${i}`;
        checkFilter(tab.filter, `${tabsWhere}[${i}] "${name}" › filter`, `${tabsPath}[${i}].filter`);
      });
    };

    if (isRec(listView.userFilters)) {
      checkTabs(
        listView.userFilters.tabs,
        `${where} › userFilters.tabs`,
        `${path}.userFilters.tabs`,
      );
    }
  };

  /** A list view's own object binding: `data: { provider: 'object', object }`. */
  const listViewObject = (listView: AnyRec): string | undefined => {
    const data = listView.data;
    return isRec(data) ? strName(data.object) : undefined;
  };

  /**
   * [#24563] The key a list view's binding was read from: its own
   * `data.object` when it declares one, otherwise the fallback the caller
   * resolved the binding through.
   */
  const bindingPathOf = (listView: AnyRec, path: string, fallback: string): string =>
    listViewObject(listView) !== undefined ? `${path}.data.object` : fallback;

  // ── An object's built-in named list views ──
  // The same rungs `validate-searchable-fields` and `validate-sortable-fields`
  // walk, so the three field axes on this surface cannot cover different sets
  // of list views.
  const objects = asArray(stack.objects);
  for (let oi = 0; oi < objects.length; oi++) {
    const obj = objects[oi];
    if (!isRec(obj)) continue;
    const objName = strName(obj.name);
    const label = objName ? `object "${objName}"` : `objects[${oi}]`;
    if (!isRec(obj.listViews)) continue;
    for (const [key, lv] of Object.entries(obj.listViews)) {
      if (!isRec(lv)) continue;
      checkListView(
        lv,
        // A built-in list view belongs to its object; an inline `data.object`
        // may still retarget it (ADR-0047 allows the explicit binding).
        listViewObject(lv) ?? objName,
        `${label} › listViews.${key}`,
        `objects[${oi}].listViews.${key}`,
        bindingPathOf(lv, `objects[${oi}].listViews.${key}`, `objects[${oi}].name`),
        key,
      );
    }
  }

  // ── `defineView` aggregates, plus the two standalone `views[]` shapes the
  // `PUT /api/v1/meta/view` door carries and the runtime publish gate
  // snapshots. Recognisers mirrored from the sort/search twins, which carry
  // the full notes: the flattened list overlay (#9313, `viewKind: 'list'` with
  // no nested `config`) and the ViewItem record (commit f1b5ad39a, one level down
  // inside `config`).
  const views = asArray(stack.views);
  for (let vi = 0; vi < views.length; vi++) {
    const view = views[vi];
    if (!isRec(view)) continue;
    const viewLabel = strName(view.name) ?? strName(view.objectName) ?? `#${vi}`;
    // The aggregate's own binding is the fallback for a list view that
    // declares none — the same resolution order `validate-list-view-mode`
    // reads.
    const viewObject = strName(view.objectName) ?? strName(view.object);
    const viewObjectPath = strName(view.objectName) ? `views[${vi}].objectName` : `views[${vi}].object`;

    if (view.viewKind === 'list' && !isRec(view.config)) {
      checkListView(
        view,
        listViewObject(view) ?? viewObject,
        `view "${viewLabel}" (flattened list overlay)`,
        `views[${vi}]`,
        bindingPathOf(view, `views[${vi}]`, viewObjectPath),
        strName(view.name),
      );
    }

    if (view.viewKind === 'list' && isRec(view.config)) {
      checkListView(
        view.config,
        listViewObject(view.config) ?? viewObject,
        `view "${viewLabel}" (ViewItem record)`,
        `views[${vi}].config`,
        bindingPathOf(view.config, `views[${vi}].config`, viewObjectPath),
        strName(view.name),
      );
    }

    if (isRec(view.list)) {
      checkListView(
        view.list,
        listViewObject(view.list) ?? viewObject,
        `view "${viewLabel}" › list`,
        `views[${vi}].list`,
        bindingPathOf(view.list, `views[${vi}].list`, viewObjectPath),
        strName(view.list.name) ?? 'default',
      );
    }

    if (isRec(view.listViews)) {
      for (const [key, lv] of Object.entries(view.listViews)) {
        if (!isRec(lv)) continue;
        checkListView(
          lv,
          listViewObject(lv) ?? viewObject,
          `view "${viewLabel}" › listViews.${key}`,
          `views[${vi}].listViews.${key}`,
          bindingPathOf(lv, `views[${vi}].listViews.${key}`, viewObjectPath),
          key,
        );
      }
    }
  }

  return findings;
}
