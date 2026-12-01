// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The full reasoning behind an author-time rule, kept out of its finding.
 *
 * A finding is printed by `os validate`, `os build` and `os dev` on every run,
 * so it carries one verdict sentence (`message`) and one fix (`hint`) and
 * nothing more. Everything an author needs only once — what the rule counts,
 * what it deliberately does not, why it exists, where its boundaries are —
 * lives here instead, keyed by rule id, and `os explain <rule-id>` prints it.
 * The CLI's `rule:` line names that command for exactly the rule ids this
 * table holds, so the pointer is never printed for a rule that has nothing to
 * show.
 *
 * ⛔ One copy. The text below is not repeated in the rule's message or hint,
 * and a rule's message does not paraphrase it: an author who wants the "why"
 * runs the command. One deliberate overlap: a functional-completeness verdict
 * (`@objectstack/spec/kernel`'s `FUNCTIONAL_COMPLETENESS_RULES`) still names
 * the runtime site that makes it true, because ADR-0078 §6 keeps that
 * citation in the finding's own message.
 *
 * ## Why this module imports nothing
 *
 * It is published as its own entry, `@objectstack/lint/rule-explanations`, as
 * well as from the root barrel, because the CLI's finding printer reads it on
 * every command that prints a finding, and that printer is deliberately not a
 * rule-engine import: loading the root barrel costs about half a second (every
 * rule module and `@objectstack/spec` with it), which `os explain object` and
 * every other command would otherwise pay. So the keys are the rule ids
 * spelled as literals, and a list a rule computes from data (the roots a scan
 * reads) is written out here — `rule-explanations.test.ts` holds each key to a
 * rule id constant some rule file exports (or to an id in the completeness
 * predicate's `FUNCTIONAL_COMPLETENESS_RULES`, whose rules live in
 * `@objectstack/spec`, or to its exact list of the ids `@objectstack/cli`
 * produces, which the CLI's own test fires from their producers because the
 * CLI depends on this package) and each such list to the rule's own constant,
 * so neither can drift from the rule it explains.
 *
 * Adding an entry: key it by the rule's id, write `covers` so that it
 * completes the sentence "`os explain <id>` for …", and move the long text out
 * of the rule in the same edit. The id must not equal an `os explain` schema
 * name — the command resolves one positional against both, and the CLI pins
 * the two sets disjoint.
 */

/** The long-form explanation of one author-time rule. */
export interface RuleExplanation {
  /** The rule id this explains — the `rule` of every finding it covers. */
  rule: string;
  /**
   * A short noun phrase that completes "`os explain <id>` for …" on the CLI's
   * `rule:` line, e.g. `what counts as a consumer`.
   */
  covers: string;
  /** The reasoning, one paragraph per entry, in reading order. */
  paragraphs: readonly string[];
}

const FIELD_NO_CONSUMERS_EXPLANATION: RuleExplanation = {
  rule: 'field-no-consumers',
  covers: 'what counts as a consumer',
  paragraphs: [
    'A declared field is CONSUMED when something in this stack reads or displays it: a view column, ' +
      'an inline grid column, a form section, a page binding, a flow node, a dataset or cube member, a ' +
      'dashboard widget, a formula, a validation, a hook or an action that names it; a row-level ' +
      'security predicate (`rowLevelSecurity[].using` / `.check`, or an object\'s `defaultRowScope`) that ' +
      'filters or checks rows by it; a field permission\'s row condition (`fields[...].when`), judged on ' +
      'the row a write touches; the ' +
      'line-position field an inline grid stamps on drag-reorder and orders its lines by; a declared field ' +
      'group (`group` naming one of the object\'s `fieldGroups`) that places it on the synthesized ' +
      'layout; or a seed or import mapping that matches on it (`externalId` / `upsertKey`). One such ' +
      'site is enough: a field that is only drawn is the ordinary state of most fields, not a defect.',
    'A CARRIER names a field without reading it, so it does not count: a translation label, a seed ' +
      'value, an import-mapping target, a field-level permission grant (the `<object>.<field>` key of a ' +
      'permission set\'s `fields`), a flow that only WRITES it, an ' +
      '`inlineColumns` entry on a relationship field no field group of its parent places (no grid is ' +
      'drawn), or a dataset or cube member path the analytics door refuses (a hop or column that does ' +
      'not resolve, or a join the dataset\'s `include` does not declare).',
    'The verdict on the warning is `inert` when no site of any kind names the field, and ' +
      '`carrier-only` when only carriers do — then the `fix:` line names the first carrier site and counts ' +
      'the rest, because removing the declaration means cleaning them too (each one names the field). ' +
      'Verdicts are per object: a consumer of the same field name on another object does not cover this ' +
      'declaration.',
    'Never reported, because the platform reads them without an authored consumer: a system column ' +
      'the registry injects (when the object re-declares it), the record\'s title field, and a ' +
      '`master_detail` field (the relationship is consumed by being declared). Fields an ' +
      '`objectExtensions` entry adds are not judged, and a stack that declares no consumer root at ' +
      'all (objects only) is skipped: its consumers are declared elsewhere.',
    'To fix it, give the field a consumer — a view column, a form section, a page binding, a ' +
      'formula, a validation, a flow node, a dataset dimension, or a `group` naming one of the ' +
      'object\'s declared `fieldGroups` so the synthesized layout draws it — or remove the ' +
      'declaration together with any carrier sites the warning lists.',
    'The rule is advisory and stays a warning: a consumer can legitimately live outside the stack — ' +
      'an API client, a hook or package this stack does not carry, a Studio-authored view. Ignore ' +
      'the warning for such a field.',
    // Held equal to `CONSUMER_ROOTS` / `CARRIER_ROOTS` by `rule-explanations.test.ts`.
    'Roots scanned: objects, views, pages, apps, flows, dashboards, reports, datasets, actions, hooks, ' +
      'jobs, emailTemplates, agents, tools, skills, apis, webhooks, sharingRules, analyticsCubes ' +
      '(consumers) · translations, data, mappings, permissions (carriers). Test fixtures are never ' +
      'scanned: the rule reads metadata, not a repository, so a field that only a test reads is ' +
      'reported.',
  ],
};

const SECURITY_OWD_UNSET_EXPLANATION: RuleExplanation = {
  rule: 'security-owd-unset',
  covers: 'why the baseline must be declared',
  paragraphs: [
    'Every custom object declares its organization-wide default, `sharingModel` (OWD): the ' +
      'record-level baseline that every permission set\'s object grant is read against. An object ' +
      'that declares none still runs — the runtime fails CLOSED to \'private\' (ADR-0090 D1) — and ' +
      'this rule refuses it anyway, because the baseline must be an authored decision, not an ' +
      'accident of a default.',
    'The shape it guards: an object with no `sharingModel`, granted ordinary read/write by a ' +
      'permission set, let that grant read and edit every other user\'s records. Failing closed is ' +
      'the runtime\'s half of the fix; declaring the value is the author\'s half, so the next reader ' +
      'of the object sees the decision instead of inferring it from a default.',
    'The values, for internal users: \'private\' — the owner plus explicit shares (the recommended ' +
      'default); \'public_read\' — everyone reads, the owner writes; \'public_read_write\' — everyone ' +
      'reads and writes; \'controlled_by_parent\' — access derives from the master record (a ' +
      'master-detail child).',
    'An external object with no provable owner is the exception to that recommendation. On a writable ' +
      'binding (`external.writable: true`) the remote row carries no `owner_id` or `created_by` the platform can read, so on \'private\' every ' +
      'member edit is refused, and where the object carries `owner_id` a member reads no row at all ' +
      '(`os explain security-external-owner-unmapped`). There the fix line names that rule\'s two ways out ' +
      'instead: \'public_read_write\' with a `beforeUpdate` hook that decides who may edit, or the ownership ' +
      'column (`owner_id`, or `created_by` on an object without one) declared in `fields` and returned by ' +
      'the driver, after which \'private\' or \'public_read\' admits edits by the user that column names. ' +
      'A read-only external binding (`external.writable` not `true`, or a datasource declared with ' +
      '`external.allowWrites: false`) whose `owner_id` no declared field or `external.columnMap` entry names ' +
      'is told to declare \'public_read\' instead: no member writes it, and on \'private\' a member reads none ' +
      'of its rows. An external object whose owner is provable (a declared field, or on a read-only binding ' +
      'a `columnMap` entry onto `owner_id`) keeps the usual fix line.',
    'System objects (`isSystem: true`, or a name starting with `sys_`) are not judged: the platform ' +
      'owns their posture.',
  ],
};

// ── Functional completeness (ADR-0078) ──────────────────────────────────────
// The verdicts live in `packages/spec/src/kernel/functional-completeness.ts`;
// each names the runtime site that makes it true, and the measured reading
// behind it is written out below. A mechanism corrected there is corrected
// here in the same edit.

const FIELD_SUMMARY_WITHOUT_OPERATIONS_EXPLANATION: RuleExplanation = {
  rule: 'field/summary-without-operations',
  covers: 'why a summary field needs summaryOperations',
  paragraphs: [
    'A `summary` field is a roll-up over child records, and `summaryOperations` says which child ' +
      'object, which child field and which function to roll up. Without it the engine\'s summary ' +
      'index skips the field (`engine.ts` — `if (!d.summaryOperations) continue`), so it computes ' +
      'nothing: it reads 0/null everywhere, and anything derived from it is stuck at 0.',
    'Nothing else notices: the field parses, publishes and is served, and every authoring surface ' +
      'reports success. This is the shape ADR-0078 was written for — metadata that is valid and uses ' +
      'only live properties, yet is dead because it omits the sibling config its consumer needs.',
    'To fix it, declare `summaryOperations` with the child object, the child field and the function ' +
      '(the `fix:` line shows `sum`), or remove the field.',
  ],
};

const FIELD_FORMULA_WITHOUT_EXPRESSION_EXPLANATION: RuleExplanation = {
  rule: 'field/formula-without-expression',
  covers: 'why a formula field needs an expression',
  paragraphs: [
    'A `formula` field computes its value from `expression`. The engine builds its formula plan ' +
      'only from fields that have one (`engine.ts` — `if (def?.type === \'formula\' && ' +
      'def.expression)`), so a formula with no `expression` never computes: the field is ' +
      'permanently empty, while parsing and publishing both succeed.',
    'To fix it, write the expression (the `fix:` line shows the shape, reading other fields through ' +
      '`record`), or remove the field.',
  ],
};

const FIELD_RELATIONSHIP_WITHOUT_REFERENCE_EXPLANATION: RuleExplanation = {
  rule: 'field/relationship-without-reference',
  covers: 'why a relationship field needs a reference',
  paragraphs: [
    'A `lookup` or `master_detail` field is a relationship, and `reference` names the object it ' +
      'points at. With no `reference` it is a relationship to nowhere: `$expand` silently skips it ' +
      '(`engine.ts` — `if (!referenceObject) continue`), and the record picker has no object to ' +
      'search, so the column stores raw ids that never resolve.',
    'A `user` field is not judged: its target is implicitly `sys_user`. To fix it, declare ' +
      '`reference` with the name of the target object.',
  ],
};

const FIELD_CHOICE_WITHOUT_OPTIONS_EXPLANATION: RuleExplanation = {
  rule: 'field/choice-without-options',
  covers: 'why a choice field needs options',
  paragraphs: [
    'A `select` or `radio` field with no `options` is a choice with nothing to choose, and it fails ' +
      'twice: the form control is empty, AND server-side value validation is disabled — ' +
      '`record-validator.ts` skips the check when the allowed list is empty — so any value writes ' +
      'through the API. That is an error.',
    'A `picklist` reference is an option source too: the served field carries the shared list\'s ' +
      'options, so `picklist` naming a declared list satisfies the rule as well as an `options` list.',
    'A `checkboxes` field with no `options` renders zero checkboxes. The validator\'s multi-value ' +
      'branch tolerates it as free-form (the `multiselect` tags mode), so it is a warning, not an ' +
      'error — but a checkbox group is almost never meant to be free-form: declare the boxes, or use ' +
      '`multiselect` if free-form tags were the intent.',
    'A `multiselect` with no `options` is not judged: `record-validator.ts` accepts it as free-form ' +
      'tags by design.',
  ],
};

const VIEW_LAYOUT_WITHOUT_BINDING_EXPLANATION: RuleExplanation = {
  rule: 'view/layout-without-binding',
  covers: 'what each view type renders without its block',
  paragraphs: [
    'Seven list-view types read their layout from a config block named after the type: `kanban`, ' +
      '`calendar`, `gantt`, `timeline`, `map`, `tree` and `timesheet`. A view of one of them with no ' +
      'block parses and publishes clean, but the surface the author asked for is not the one that ' +
      'renders. What renders instead differs by type, as read from the renderer below; the rule is a ' +
      'warning on all seven.',
    '`calendar`: no date axis, and the renderer does not invent one. objectui\'s `ListView.tsx` ' +
      'calendar branch forwards only the bindings the view declared, so `getCalendarConfig` ' +
      '(`ObjectCalendar.tsx`) resolves `null` and the view renders its "Calendar configuration ' +
      'required" refusal screen instead of records — on any object, not just on one that happens to ' +
      'lack a field. Declare `calendar.startDateField`, the block\'s one required key; the event title ' +
      'resolves through the ADR-0079 record display-name chain when `titleField` is omitted.',
    '`gantt`: the `ListView.tsx` gantt branch forwards only the bindings the view declared, so ' +
      '`getGanttConfig` (`ObjectGantt.tsx`) resolves `null` without both dates and the view renders ' +
      'its "Gantt configuration required" refusal screen instead of tasks, on any object. Declare ' +
      '`gantt.startDateField`, `gantt.endDateField` and `gantt.titleField`, the three keys ' +
      '`GanttConfigSchema` requires; `progressField` and `dependenciesField` are optional and stay ' +
      'unbound when omitted.',
    '`timeline`: the `ListView.tsx` timeline branch forwards a start date only when the view ' +
      'declared one, so `ObjectTimeline.tsx` resolves no date field and renders its "Timeline date ' +
      'axis required" refusal instead of records, on any object. Only the title has a renderer ' +
      'default (`name`); the date axis never does. Declare `timeline.startDateField` and ' +
      '`timeline.titleField`, the two keys `TimelineConfigSchema` requires.',
    '`map`: no coordinate binding, and the renderer does not guess one. The `ListView.tsx` map ' +
      'branch forwards only the keys the view declared, and `ObjectMap.tsx` no longer guesses ' +
      '`location` / `latitude` / `longitude` field names, so its `hasCoordinateBinding` gate fails ' +
      'and the view renders its "Map configuration required" refusal instead of markers, plotting ' +
      'nothing on any object. The gate treats a declared block exactly as an absent one, so a `map` ' +
      'block that binds neither form is reported too. Declare `map.locationField`, or both ' +
      '`map.latitudeField` and `map.longitudeField` (half a pair is not a binding); ' +
      '`ListMapConfigSchema` requires neither form, so this warning is where the requirement is stated.',
    '`kanban` and `tree`: the renderer falls back to literal default field names, which works only ' +
      'if the object happens to declare them; on any other object the view renders empty while ' +
      'authoring reports success. For `tree` a block is not the whole story either: every `tree` key ' +
      'is optional, and a tree with no resolvable parent pointer renders flat — that is ' +
      '`view/tree-without-parent-field`.',
    '`timesheet`: objectui\'s `ListView.tsx` timesheet branch hands the block to `ObjectTimesheet` ' +
      '(`@object-ui/plugin-timesheet`) as declared, and its `resolveTimesheetConfig` resolves `null` ' +
      'without all three keys, so the view renders its "Timesheet configuration required" screen ' +
      'instead of a grid, on any object. Declare `timesheet.rowFields`, `timesheet.dateField` and ' +
      '`timesheet.valueField`, the three keys `TimesheetConfigSchema` requires.',
    'A `gallery` view is not judged: no `gallery` key is required, and its fallback mis-titles ' +
      'cards rather than emptying the view.',
  ],
};

const VIEW_TREE_WITHOUT_PARENT_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'view/tree-without-parent-field',
  covers: 'how a tree view finds its parent pointer',
  paragraphs: [
    'A `tree` view nests each record under its parent, so it needs a parent pointer: ' +
      '`tree.parentField`, or a field the renderer can auto-detect on the bound object (objectui ' +
      '`ObjectTree.tsx` — `detectParentField`). Auto-detection accepts a `tree` field with no ' +
      '`reference` or with one naming this object, or a `lookup` / `master_detail` whose `reference` ' +
      'is this object.',
    'When `parentField` is undeclared and the bound object has none of those, auto-detection finds ' +
      'nothing and `buildForest` makes every record a root at depth 0. The view renders FLAT, not ' +
      'empty: a complete, correct-looking table with an expand slot that never opens, while ' +
      'authoring reports success.',
    'The rule fires only when both halves fail, so a view that renders correctly by auto-detection ' +
      'is never warned about; it stays silent when the stack does not declare the view\'s object. To ' +
      'fix it, declare `tree.parentField`, or add a self-referencing field to the object.',
  ],
};

const VIEW_ROW_COLOR_WITHOUT_COLORS_EXPLANATION: RuleExplanation = {
  rule: 'view/row-color-without-colors',
  covers: 'how a grid colours its rows',
  paragraphs: [
    'A grid\'s `rowColor` colours each row from a field\'s value: `field` says which value to look ' +
      'up, and the `colors` map says which colour each value gets — the map does the colouring. With ' +
      'no `colors` map the grid\'s row-className resolver returns before it reads a record (objectui ' +
      '`useRowColor.ts` — `if (!config?.field || !config.colors) return undefined`), so every row ' +
      'keeps the default background while parsing and publishing report success.',
    'An empty `colors: {}` is the same dead shape spelled out: it passes that guard and then matches ' +
      'no value. To turn row colouring off, omit the `rowColor` block or leave the toolbar toggle ' +
      '`userActions.rowColor` off.',
    'Each value in the map is a colour NAME from the resolver\'s own vocabulary (`red`, `blue`, ' +
      '`slate`, …) or a complete Tailwind background class (`bg-red-200`). A hex parses, publishes and ' +
      'silences this rule while still colouring nothing — that is `view/row-color-unresolvable-value`.',
    'Only `grid` views are judged: the other list-view types never read `rowColor`, so a `colors` ' +
      'map would not make them colour anything.',
  ],
};

const VIEW_ROW_COLOR_UNRESOLVABLE_VALUE_EXPLANATION: RuleExplanation = {
  rule: 'view/row-color-unresolvable-value',
  covers: 'which colour values a grid can resolve',
  paragraphs: [
    'objectui\'s `useRowColor.ts` resolves a `rowColor.colors` value in `colorToClass`: a ' +
      '`bg-`-prefixed literal is handed through untouched, and anything else is lower-cased, trimmed and ' +
      'looked up in the resolver\'s own closed vocabulary of colour NAMES, returning `undefined` for ' +
      'everything else. Tailwind v4 has no runtime, so no class can be fabricated from a hex.',
    'A map holding such values CLEARS the `!config.colors` guard, so ' +
      '`view/row-color-without-colors` goes quiet — and every row still keeps its default background ' +
      'while parsing and publishing report success. A hex is the obvious value to copy, because a ' +
      'select field\'s own option colours are hexes; the warning lists each offending entry with its ' +
      'value so the author does not have to re-read the map.',
    'The rule judges a value\'s SHAPE, not the vocabulary: a value that is neither `bg-`-prefixed nor ' +
      'a bare alphabetic word once lower-cased and trimmed cannot be a colour name, whatever the ' +
      'vocabulary holds. So it never reports a value the renderer would resolve (`RED` and a padded ' +
      '`red` resolve), and a misspelled name such as `chartreuse` passes it. Whether a `bg-…` class was ' +
      'actually compiled into the stylesheet is not judged.',
    'To fix it, write a colour name (`red`, `blue`, `slate`, …) or a complete Tailwind background ' +
      'class (`bg-red-200`).',
  ],
};

const WEBHOOK_WITHOUT_TRIGGERS_EXPLANATION: RuleExplanation = {
  rule: 'webhook/without-triggers',
  covers: 'why an empty trigger list is not an off switch',
  paragraphs: [
    'A webhook fires on the record events its `triggers` name. With none, the auto-enqueuer drops it ' +
      'while building its subscription cache (`auto-enqueuer.ts` — `if (triggers.size === 0) … return ' +
      'null`), and there is no manual fire path to reach it either: `webhook.zod.ts` records that the ' +
      '`api` trigger was removed because "no manual fire path exists — the only webhook HTTP surface ' +
      're-queues already-failed deliveries". So it never fires on any path.',
    'The webhook still materializes into `sys_webhook`, looks armed in Setup, and delivers nothing. ' +
      'An empty `triggers: []` is judged the same as an omitted list.',
    'To disable a webhook use `isActive: false`; an empty `triggers` is not an off switch, just a ' +
      'dead one. To fix it, name the events it should fire on.',
  ],
};

// ── Dashboard widget bindings (`validate-widget-bindings.ts`) ──────────────
// A widget is bound to a semantic dataset (ADR-0021) and selects its
// dimensions and measures by name; these entries hold what each verdict about
// that binding no longer says.

const WIDGET_LEGACY_ANALYTICS_UNRENDERABLE_EXPLANATION: RuleExplanation = {
  rule: 'widget-legacy-analytics-unrenderable',
  covers: 'why the legacy analytics keys render nothing',
  paragraphs: [
    'The ADR-0021 single-form cutover removed the inline analytics shape — `categoryField`, ' +
      '`valueField`, `xAxisField`, `yAxisFields`, `aggregate`, `aggregation`, `rowField` and ' +
      '`columnField`. The dashboard renderer reads a widget\'s data only through its semantic dataset ' +
      '(`dataset`, `dimensions`, `values`, rendered by DatasetWidget), so a legacy key is dead ' +
      'wherever it appears.',
    'This id is the error case: the legacy keys are the widget\'s only data wiring — no `dataset`, ' +
      'no `object`, no inline `data` (top-level or under `options`) — so the widget has no data at all ' +
      'and renders nothing. When a data source is present the widget still renders and the legacy ' +
      'keys are only ignored noise; that is the suppressible warning `widget-legacy-analytics-shape`.',
    'To fix it, bind a semantic dataset and select fields by name: `dataset`, `dimensions` and ' +
      '`values` (pivot rows and columns come from `dimensions`, cell values from `values`).',
  ],
};

const WIDGET_LEGACY_ANALYTICS_SHAPE_EXPLANATION: RuleExplanation = {
  rule: 'widget-legacy-analytics-shape',
  covers: 'why the legacy analytics keys are ignored',
  paragraphs: [
    'The ADR-0021 single-form cutover removed the inline analytics shape — `categoryField`, ' +
      '`valueField`, `xAxisField`, `yAxisFields`, `aggregate`, `aggregation`, `rowField` and ' +
      '`columnField`. Dataset-bound widgets render through DatasetWidget, which reads only the ' +
      'semantic dataset: pivot rows and columns come from `dimensions`, cell values from `values`. ' +
      'These inline keys are a no-op.',
    'This id is the warning case: the widget also has a data source (`dataset`, `object`, or inline ' +
      '`data`, top-level or under `options`), so it still renders and the legacy keys are only ignored ' +
      'noise. With no data source the widget renders nothing, and that is the error ' +
      '`widget-legacy-analytics-unrenderable`.',
    'On the schema-parsed paths (`compile`, `validate`) the strict widget schema refuses these keys as ' +
      'a parse error before this rule runs; the rule is the steer on the raw-config paths (`lint`, ' +
      '`doctor`).',
    'To fix it, delete the legacy keys and select fields by name through the widget\'s dataset. ' +
      'Suppress with `suppressWarnings: [\'widget-legacy-analytics-shape\']` if the keys are ' +
      'intentional.',
  ],
};

const DASHBOARD_FILTER_FIELD_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'dashboard-filter-field-unknown',
  covers: 'how a dashboard filter reaches every widget',
  paragraphs: [
    'A dashboard-level filter — the built-in `dateRange` (on `created_at` unless `dateRange.field` ' +
      'says otherwise) or a `globalFilters` entry — is ANDed into EVERY bound widget\'s analytics ' +
      'query. The field it lands on in one widget is the effective field: the filter\'s own field, ' +
      'unless the widget re-targets it with `filterBindings` or opts out with ' +
      '`filterBindings: { NAME: false }`.',
    'When the effective field is not a column of the widget\'s dataset object, the query addresses a ' +
      'column that does not exist and the widget fails at query time. That is a broken query, not ' +
      'advice, so the rule is an error. A dotted field (`account.signed_at`) is resolved hop by hop on ' +
      'the object graph and the verdict names the hop that failed; a bare name is judged against the ' +
      'object\'s authored and registry-injected columns.',
    'How the widget came to carry the filter decides the fix: an explicit `filterBindings` target is ' +
      'a typo to correct, an inherited default is one the widget may opt out of. Not reported: a ' +
      'widget that opts out, an object this stack does not define, and an object with no readable ' +
      'field map (an ADR-0015 external object, an introspected datasource).',
    'A re-target may be a field of the dataset\'s object or a `relationship[.relationship].field` ' +
      'path. Every hop of such a path must be a relationship field (lookup, master_detail, user or ' +
      'tree; ADR-0021 derives every join from the object graph, so there is no ON clause to write), ' +
      'and its prefix must be declared in the dataset\'s `include` ' +
      '(`dashboard-filter-field-not-included` otherwise). The verdict\'s "Did you mean" names the ' +
      'nearest field of the object the miss landed on.',
  ],
};

const DASHBOARD_FILTER_BINDING_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'dashboard-filter-binding-unknown',
  covers: 'which keys a widget\'s filterBindings may name',
  paragraphs: [
    'A widget\'s `filterBindings` maps a dashboard filter\'s NAME to one of the widget\'s own fields ' +
      '(re-target) or to `false` (opt out). The names a widget may bind are the ones its dashboard ' +
      'declares: each `globalFilters` entry under its `name` (its `field` when `name` is omitted), and ' +
      'the reserved name `dateRange` when the dashboard declares `dateRange`.',
    'The runtime reads a binding by looking up each declared filter\'s name, so a key that names no ' +
      'declared filter is never read. A misspelled opt-out leaves the widget scoped by the filter it ' +
      'was meant to ignore, and a misspelled re-target leaves the filter on its default field. Either ' +
      'way the widget counts different rows than the author wrote, with nothing on the page to say so, ' +
      'which is why the rule is an error and is not suppressible.',
    'To fix it, rename the key to a declared filter name (the finding names the nearest one), declare ' +
      'the filter on the dashboard, or delete the entry. A `dateRange` key is reported the same way ' +
      'only when the dashboard declares neither `dateRange` nor a `globalFilters` entry named `dateRange`: ' +
      'either one is a declared filter under that name, and with neither there is nothing for it to bind.',
  ],
};

const DASHBOARD_FILTER_FIELD_NOT_INCLUDED_EXPLANATION: RuleExplanation = {
  rule: 'dashboard-filter-field-not-included',
  covers: 'why a filter\'s relationship prefix must be included',
  paragraphs: [
    'ADR-0021 joins ONLY the relationship paths a dataset declares in `include`. A dashboard filter ' +
      'lands in the same `runtimeFilter` slot as a widget\'s own filter, and the compiler\'s ' +
      '`assertDeclared` never sees a `runtimeFilter`, so there is no runtime door in front of this ' +
      'check: an effective field that resolves on the object graph but whose prefix is not declared ' +
      'compiles to no join, and the column is out of the query\'s reach.',
    'The filter is ANDed into EVERY bound widget\'s analytics query, so the whole board renders ' +
      'empty, not one tile.',
    'To fix it, add the prefix to the dataset\'s `include` (declaring `a.b` implicitly includes `a`), ' +
      'filter on a field of the dataset\'s own object, or opt the widget out with ' +
      '`filterBindings: { NAME: false }`.',
  ],
};

/**
 * What an unprovisioned anchor is — the cause half of every read-side anchor
 * id (`dashboard-filter-field-unprovisioned`, `react-chart-field-unprovisioned`,
 * `sort-field-unprovisioned`, `searchable-field-unprovisioned`,
 * `page-field-unprovisioned`, `flow-template-field-unprovisioned`,
 * `ai-context-field-unprovisioned`).
 * The rule files share its verdict clause, `unprovisionedAnchorVerdict()`, or
 * its long form, `unprovisionedAnchorCause()`.
 */
const UNPROVISIONED_ANCHOR_CAUSE =
  'The registry injects system columns — the ownership and audit anchors such as `owner_id`, ' +
  '`created_at` and `created_by` — into objects. On an ADR-0015 external object the remote ' +
  'database owns the schema, so the platform registers these anchors without provisioning a ' +
  'column: the name resolves, but no storage stands behind it.';

/**
 * The three ways out of an unprovisioned anchor, which the one-line `fix:` of
 * the converted anchor ids (`unprovisionedAnchorFix()`) names without the how:
 * `sort-field-unprovisioned`, `searchable-field-unprovisioned`,
 * `react-chart-field-unprovisioned`, `dashboard-filter-field-unprovisioned`,
 * `page-field-unprovisioned`, `flow-template-field-unprovisioned`,
 * `ai-context-field-unprovisioned` and the hook,
 * action and flow-node write-anchor ids write it out.
 */
const UNPROVISIONED_ANCHOR_REMEDY =
  'To fix it, check the remote table. If it really carries the column, declare it in the object\'s ' +
  'own `fields`, mapped to the remote column through the external binding\'s `columnMap`, so the name ' +
  'resolves to a column you vouch for. If it does not, drop the reference, or opt the object out of ' +
  'the injection: `ownership: \'none\'` for the ownership anchors, `systemFields: { audit: false }` ' +
  'for the audit family.';

const DASHBOARD_FILTER_FIELD_UNPROVISIONED_EXPLANATION: RuleExplanation = {
  rule: 'dashboard-filter-field-unprovisioned',
  covers: 'why a filter on an unprovisioned anchor matches nothing',
  paragraphs: [
    UNPROVISIONED_ANCHOR_CAUSE,
    'A dashboard filter whose effective field lands on such an anchor is ANDed into the widget\'s ' +
      'analytics query and can never match a real value: on SQLite it silently degrades to ' +
      'constant-false and the widget renders empty (HTTP 200, zero rows, no error).',
    'Only a leaf that resolved BECAUSE it is injected is judged — an author-declared column of the ' +
      'same name is one the author vouches for — and a dotted path ending on an external object is ' +
      'judged too. The rule is a warning, not an error, because it cannot see the remote table, only ' +
      'that the platform provisions no storage. Opt the widget out with ' +
      '`filterBindings: { NAME: false }`, or suppress with ' +
      '`suppressWarnings: [\'dashboard-filter-field-unprovisioned\']` if the remote schema resolves ' +
      'the column some other way.',
    UNPROVISIONED_ANCHOR_REMEDY,
  ],
};

const WIDGET_FILTER_FIELD_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'widget-filter-field-unknown',
  covers: 'what an unresolved widget filter key does',
  paragraphs: [
    'A widget\'s own `filter` is ANDed into its dataset query as `runtimeFilter`. A key that names no ' +
      'column either widens the scope (the condition is dropped) or empties it, and the widget ' +
      'renders successfully either way: nothing reports the miss.',
    'Each key is resolved on the object graph against the dataset\'s object — a dotted ' +
      '`relationship.field` path hop by hop, a bare name against the authored and registry-injected ' +
      'columns, then against the dataset\'s dimensions, which the dataset query binds through each ' +
      'dimension\'s field — and the verdict names the hop that failed. A bare key naming one of the ' +
      'dataset\'s measures is refused with its own message: a filter compares each row before ' +
      'aggregation, so the dataset query would compare the measure\'s raw column (or no column at ' +
      'all, for a count, derived or duration measure), never the aggregated value. ' +
      'This rule judges the KEYS; `filter-token-unknown` judges the values in the same subtree. ' +
      'Not reported: an object this stack does not define, or one with no readable field map.',
    'To fix it, filter on a field of the dataset\'s object, on a dimension of the dataset, or on a ' +
      '`relationship[.relationship].field` path: every hop must be a relationship field ' +
      '(lookup, master_detail, user or tree; ADR-0021 ' +
      'derives every join from the object graph), and the prefix must be declared in the dataset\'s ' +
      '`include` (`widget-filter-field-not-included` otherwise). The verdict\'s "Did you mean" names ' +
      'the nearest field of the object the miss landed on.',
  ],
};

const WIDGET_FILTER_FIELD_NOT_INCLUDED_EXPLANATION: RuleExplanation = {
  rule: 'widget-filter-field-not-included',
  covers: 'why a filter key\'s relationship prefix must be included',
  paragraphs: [
    'ADR-0021 joins ONLY the paths a dataset declares in `include`, and the compiler\'s ' +
      '`assertDeclared` never sees a `runtimeFilter`, so an undeclared prefix has no runtime door in ' +
      'front of it: no join is compiled, the column is out of the query\'s reach, and the widget ' +
      'renders empty.',
    'To fix it, add the prefix to the dataset\'s `include` (declaring `a.b` implicitly includes `a`), ' +
      'or filter on a field of the dataset\'s own object.',
  ],
};

const WIDGET_SORTBY_UNSELECTED_EXPLANATION: RuleExplanation = {
  rule: 'widget-sortby-unselected',
  covers: 'why sortBy must name a column the widget selects',
  paragraphs: [
    '`options.sortBy` is lowered into the dataset selection\'s `order`, whose key must name a ' +
      'dimension or measure this widget selects — the contract `DashboardWidgetOptionsSchema.sortBy` ' +
      'states. A key that does not is either dropped in favour of the implicit ordering, silently, or ' +
      'refused by the executor (`resolveOrdering` throws `DATASET_INVALID`). Both lose the order the ' +
      'author wrote, and the first loses it in silence.',
    'Ordering is applied to the query RESULT, so it can only name a column that result carries: a ' +
      'name the dataset declares but this widget does not select is not in the result. The fix for ' +
      'that case is a `values` or `dimensions` entry, not a spelling correction.',
    'Judged against the AUTHORED `dimensions` and `values` arrays. An entry there that does not ' +
      'resolve is `widget-dimension-unknown` or `widget-measure-unknown`\'s finding and is not ' +
      'reported twice.',
  ],
};

const CHART_FIELD_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'chart-field-unknown',
  covers: 'why chartConfig binding keys are ignored',
  paragraphs: [
    'On a dataset-bound widget the dashboard renderer derives every chart binding from the widget\'s ' +
      '`dimensions` and `values`. An authored axis `field` — `chartConfig.xAxis.field` or ' +
      '`chartConfig.yAxis[].field` — is stripped by `axisPresentation`, so the x-axis stays bound to ' +
      'the widget\'s first dimension and the y-axis bindings stay derived from its values.',
    'For `chartConfig.series` the renderer derives one series per selected measure and matches an ' +
      'authored entry BY NAME, so an entry naming no selected measure pairs with no series and the ' +
      'presentation on it (mark, colour, stack, axis side) lands on nothing.',
    'Each is a silent no-op, not a query that fails, so the rule is a warning. A field that already ' +
      'names an entry of the widget\'s selection is not reported, and a selection entry that does not ' +
      'resolve is `widget-dimension-unknown` or `widget-measure-unknown`\'s error.',
    'To fix it, delete the key: `chartConfig.xAxis`, `chartConfig.yAxis` and `chartConfig.series` are ' +
      'refused on a dataset-bound widget (ADR-0021). Post-cutover data is keyed by the dataset\'s ' +
      'measure NAME, not the base column. Suppress with `suppressWarnings: [\'chart-field-unknown\']` ' +
      'if the inert key is intentional.',
    'What replaces each key: the x-axis is the widget\'s first `dimensions` entry; the y-axis ' +
      'bindings come from `values`, one entry per mark; series membership follows `values` (and a ' +
      'second `dimensions` entry to split). A measure named by a refused key that the dataset declares ' +
      'but the widget does not select is plotted by adding it to `values`. ' +
      'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.',
  ],
};

const CHART_MEASURES_MISSING_EXPLANATION: RuleExplanation = {
  rule: 'chart-measures-missing',
  covers: 'what a chart with no measures renders',
  paragraphs: [
    'A dataset widget whose `values` list is empty never runs a query: the renderer returns its ' +
      'authoring placeholder, "Pick measures (values) for this dataset widget." (`DatasetWidget.tsx`), ' +
      'before any widget-family branch, so no chart is drawn at all.',
    'This id is the chart family\'s; `widget-measures-missing` is the same shape on a single-value or ' +
      'tabular widget. A chart with no measures is reported once, here, even when it also selects no ' +
      'dimensions: the placeholder returns before the renderer ever tests for dimensions. A chart ' +
      'family still needs a dimension to plot against (`chart-dimensions-missing`).',
    'To fix it, select at least one measure of the dataset by name in `values` (the `fix:` line ' +
      'names up to three the dataset declares). Suppress with ' +
      '`suppressWarnings: [\'chart-measures-missing\']` while the widget is still being authored.',
  ],
};

const WIDGET_MEASURES_MISSING_EXPLANATION: RuleExplanation = {
  rule: 'widget-measures-missing',
  covers: 'what a KPI or table widget with no measures renders',
  paragraphs: [
    'The same short-circuit as `chart-measures-missing`, on every declared widget type outside the ' +
      'chart family: with `values` empty the renderer returns the authoring placeholder "Pick measures ' +
      '(values) for this dataset widget." before any query runs. A single-value widget (`metric`, ' +
      '`kpi`, `gauge`, `solid-gauge`, `bullet`) loses the one KPI number the tile exists to show; a ' +
      'tabular one (`table`, `pivot`) loses its grid.',
    'Such a widget needs no `dimensions`, so measures are the whole fix: select at least one measure ' +
      'of the dataset by name in `values` (the `fix:` line names up to three the dataset declares). ' +
      'Suppress with `suppressWarnings: [\'widget-measures-missing\']` while the widget is still being ' +
      'authored.',
  ],
};

const CHART_DIMENSIONS_MISSING_EXPLANATION: RuleExplanation = {
  rule: 'chart-dimensions-missing',
  covers: 'why a chart with no dimensions draws one number',
  paragraphs: [
    'The renderer\'s `isMetric` test is `METRIC_TYPES.has(widgetType) || dimensions.length === 0`, so ' +
      'a chart-family widget that selects measures but no dimensions draws a single KPI number instead ' +
      'of its declared chart. The number is real, so nothing looks broken — the declared chart family ' +
      'is simply gone.',
    'To fix it, plot the chart against a dataset dimension (`dimensions`; the `fix:` line names up to ' +
      'three the dataset declares), or, if a single value IS what the tile should show, declare it as ' +
      'a `metric` or `kpi` widget so the type matches what renders. Suppress with ' +
      '`suppressWarnings: [\'chart-dimensions-missing\']`.',
  ],
};

const TABLE_COUNT_ONLY_EXPLANATION: RuleExplanation = {
  rule: 'table-count-only',
  covers: 'why a count-only table renders one summary row',
  paragraphs: [
    'A `table` or `pivot` widget bound to a dataset runs an analytics query: rows are the groups of ' +
      'its `dimensions`, cells the aggregates of its `values`. With no dimensions and only count ' +
      'measures (a derived measure is never counted as one), there is nothing to group by, so the ' +
      'widget renders a single summary row — not a per-record list.',
    'A flat record listing is not an analytics dataset. Model it as an object-bound ListView ' +
      '(ADR-0017) surfaced through app navigation, and use a `metric` widget on the dashboard if only ' +
      'the count is needed. If a single-row table is intentional, add an explicit dimension or ' +
      'suppress with `suppressWarnings: [\'table-count-only\']`.',
    'Not reported: a widget that selects a dimension, selects no measures (`widget-measures-missing`), ' +
      'or names a measure the dataset does not declare (`widget-measure-unknown`).',
  ],
};

// ── Dataset references (`validate-dataset-references.ts`) ──────────────────

const DATASET_INCLUDE_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'dataset-include-unknown',
  covers: 'why an include entry must be a relationship',
  paragraphs: [
    'Joins are COMPILED from a dataset\'s `include` (ADR-0021): each entry must be a traversable ' +
      'relationship path — a lookup, master_detail, user or tree field, up to three hops (ADR-0071). An entry that ' +
      'resolves to nothing, or to a field that is not a relationship, produces no join at all, so ' +
      'every dimension or measure written against that prefix addresses nothing. ADR-0021 derives ' +
      'every join from the object graph, so an entry names a relationship field and never an ON clause.',
    'Resolution is the shared object graph\'s, injected columns included: `owner_id` reads as the ' +
      'lookup it is and joins, `created_at` reads as a datetime and does not. Not reported: a dataset ' +
      'whose base object this stack does not define or cannot read the fields of.',
    'To fix it, declare a relationship that exists on the join chain from the dataset\'s object, or ' +
      'drop the entry. Declaring `a.b` implicitly includes `a`. The verdict\'s "Did you mean" names the ' +
      'nearest field of the object the entry was resolved on.',
  ],
};

const DATASET_FIELD_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'dataset-field-unknown',
  covers: 'what an unresolved field path does to the query',
  paragraphs: [
    'A dimension\'s or measure\'s `field` is compiled into the analytics query as written, so a path ' +
      'that names no column addresses one that does not exist: the surface renders successfully with ' +
      'empty or wrong numbers, and nothing reports the miss. A dimension bound to such a column cannot ' +
      'group by anything; a measure bound to one cannot aggregate anything.',
    'Dashboards and reports bind a dataset\'s dimensions and measures by name, and that consumer end ' +
      'is already guarded (`widget-dimension-unknown`, `widget-measure-unknown`), so this was the quiet ' +
      'hole one level down: every binding resolves, the board renders, and the numbers are wrong. The ' +
      'rule is an error for that reason.',
    'Paths are resolved on the shared object graph — a dotted `relationship.field` path hop by hop — ' +
      'and the verdict names the hop that failed and, when one is close, the nearest declared field ' +
      '("Did you mean"). Not reported: an object this stack does not define, ' +
      'an object with no readable field map (an ADR-0015 external object, an introspected ' +
      'datasource), and a registry-injected system column, which is real at runtime.',
  ],
};

const DATASET_FIELD_NOT_INCLUDED_EXPLANATION: RuleExplanation = {
  rule: 'dataset-field-not-included',
  covers: 'why a relationship prefix must be in include',
  paragraphs: [
    'ADR-0021 joins ONLY the relationship paths a dataset declares in `include`. A dimension, measure ' +
      'or filter path that resolves on the object graph but whose prefix was never declared compiles ' +
      'to no join, so the column is out of the query\'s reach however real it is.',
    'The path is still compiled into the analytics query as written, so it addresses a column that ' +
      'does not exist: the surface renders successfully with empty or wrong numbers, and nothing ' +
      'reports the miss.',
    'To fix it, add the prefix to `include` (declaring `a.b` implicitly includes `a`), or bind the ' +
      'position to a field on the dataset\'s own object.',
  ],
};

const DATASET_FILTER_FIELD_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'dataset-filter-field-unknown',
  covers: 'what an unresolved filter key does',
  paragraphs: [
    'A filter KEY — on the dataset\'s scope `filter` or on a measure\'s `filter` — that names no ' +
      'column either widens the scope (the condition is dropped) or empties it (the engine compares a ' +
      'missing column). The path is compiled into the analytics query as written, so the surface ' +
      'renders successfully with empty or wrong numbers, and nothing reports the miss.',
    'All three authored filter shapes are walked — a condition object, `{ field, operator, value }` ' +
      'rules and `[field, op, value]` triples — so a filter written one way is not judged while another ' +
      'is skipped. This rule judges the KEYS; `filter-token-unknown` judges the values in the same ' +
      'position.',
  ],
};

// ── Security posture (`validate-security-posture.ts`) ──────────────────────

const DATASET_MEMBER_NO_VOCABULARY_EXPLANATION: RuleExplanation = {
  rule: 'dataset-member-no-vocabulary',
  covers: 'what a member with no synonyms and no description loses',
  paragraphs: [
    'A dataset member (a measure or a dimension) carries its business vocabulary in two optional keys: ' +
      '`synonyms`, the words a person types for it in a question, and `description`, one or two sentences ' +
      'saying what it is in business terms. When an assistant is asked a business question it matches the ' +
      'words of the question against each member\'s `name`, `label` and `synonyms`, and reads the ' +
      '`description` to choose between members and to explain the number it returns.',
    'A member that declares neither answers only to its own name and label. A person who asks for ' +
      '"revenue" where the measure is labelled "Total Amount", or who asks in another language, matches ' +
      'nothing, and the assistant falls back to a plain object query: a number no dataset governs, for a ' +
      'metric this dataset does govern. Every check stays green and every dashboard still draws, so nothing ' +
      'else reports the loss.',
    'Reported once per member that has neither key. A `synonyms` list with at least one non-blank word, or a ' +
      'non-blank `description` (a string, or an inline locale map with one non-blank value), is enough to ' +
      'silence it; writing both is the complete form.',
    'To fix it, write the words a person types, in the language your users ask in. Synonyms are matched and ' +
      'never translated, so every language goes in the one list (`synonyms: [\'revenue\', \'sales\', \'营收\']`), ' +
      'and a list is not keyed by locale. Write the `description` as a plain business definition, what the ' +
      'number counts and what it leaves out, never as an instruction to a model; it is display text and is ' +
      'translated like `label`.',
    'One word names one member: within a dataset a synonym may not equal another member\'s name, label or ' +
      'synonym, compared with case, width, spacing, `_` and `-` folded, and the dataset schema refuses one ' +
      'that does. Give the shared word to the member people most often mean by it.',
    'The rule is advisory and stays a warning, at `os validate`, `os build`, `os lint` and on the save ' +
      'response of the metadata publish door. A dataset that only feeds charts, and that nobody asks ' +
      'questions of, loses nothing by leaving both keys out.',
  ],
};

const SECURITY_CBP_AMBIGUOUS_RELATION_EXPLANATION: RuleExplanation = {
  rule: 'security-controlled-by-parent-ambiguous-relation',
  covers: 'why a controlled_by_parent object takes exactly one master',
  paragraphs: [
    'A `controlled_by_parent` object derives every row\'s record-level access from a master record. ' +
      'ADR-0055 §1 names that master by exactly one `master_detail` field declared `required: true`, ' +
      'with a `reference` to the master object.',
    'With two or more such fields the declaration does not say which master governs the rows, and the ' +
      'platform derives none: every read is DENIED and every write is refused with 422 INVALID_METADATA, ' +
      'exactly as for an object with no master at all. Picking one by field declaration order — what ' +
      'the runtime once did — would let a cosmetic reordering of the schema move a security boundary to ' +
      'another object. System objects are judged too: the ambiguity is a property of the document.',
    'To fix it, keep `master_detail` on the ONE master this object\'s rows belong to, and declare every ' +
      'other parent as a `lookup` field. `ObjectSchema.create()` makes every `master_detail` on such an ' +
      'object required, so a second parent declared as `master_detail` is always a second master.',
  ],
};

const SECURITY_CBP_NO_RELATION_EXPLANATION: RuleExplanation = {
  rule: 'security-controlled-by-parent-no-relation',
  covers: 'why the object is unusable without a master',
  paragraphs: [
    'A `controlled_by_parent` object says its access comes from its master. ADR-0055 §1 names that ' +
      'master by exactly one `master_detail` field declared `required: true`, with a `reference` to the ' +
      'master object, or, as amended, with no such field, by the object\'s ONLY `master_detail` declared ' +
      '`required: false`, an optional master (a detail row with an empty master reference is read by its ' +
      'owner and by View All on the detail). Nothing else names it: a `master_detail` that declares no ' +
      '`required`, one declared `required: false` beside another, and a required `lookup` derive no access.',
    'Both runtime halves refuse an object without one: every read is DENIED, and every write is refused ' +
      'with 422 INVALID_METADATA — as a metadata defect rather than a permission denial — so the object ' +
      'is unusable rather than merely locked down. System objects are judged too, because the runtime ' +
      'refusal does not exempt them.',
    'To fix it, declare the master relation this object is derived from: a `master_detail` field with a ' +
      '`reference` and `required: true` (a lookup to the master becomes that field; a detail is deleted ' +
      'with its master unless it declares `deleteBehavior: \'restrict\'`). An object with no master decides ' +
      'its own baseline — and so does one whose rows must outlive their parent, which is not a detail: ' +
      '\'private\' (the owner plus explicit shares), \'public_read\' or \'public_read_write\'.',
  ],
};

const SECURITY_CBP_OWNER_POLICY_WITHOUT_OPT_IN_EXPLANATION: RuleExplanation = {
  rule: 'security-controlled-by-parent-owner-policy-without-opt-in',
  covers: 'why a detail policy keyed on the caller cannot admit',
  paragraphs: [
    'A `controlled_by_parent` detail derives its record access from its master (ADR-0055). On a write, ' +
      'the master gate asks for EDIT access to the master row, and the detail\'s own row-level policies ' +
      'compose with that answer as an AND: they can take rows away from a caller the master gate admits, ' +
      'and they can never add one. So an `update` policy that keys a field on the caller — ' +
      '`owner_id == current_user.id` — narrows the callers who may edit the master to the row\'s owner, ' +
      'and admits nobody who merely reads the master. For a row whose owner is not a master editor ' +
      '(the common case: the person a task or an obligation is assigned to reads the account or the ' +
      'contract) the policy is dead, and the write is refused by the master gate as if it were absent.',
    'The opt-in `sharing: { controlledByParent: { ownerMayEdit: true } }` on the detail is what changes ' +
      'the gate\'s answer (ADR-0055 §3 as amended): the owner of a detail row — its `owner_id`, the ' +
      'platform\'s injected per-record owner — updates that row by id with READ access to the master, ' +
      'and the detail\'s own policies then decide as authored. Everyone else, and every insert, delete, ' +
      'multi-row update and on-behalf-of write, still needs edit access to the master. The opt-in ' +
      'reads the stored `owner_id` and nothing else, and only on a detail that carries that column ' +
      '(`ownership: \'user\'`, the default; never `\'business_unit\'`, `\'org\'` or `\'none\'`). So the ' +
      'rule prescribes the opt-in only for a policy that keys the caller on `owner_id` there. A policy ' +
      'keyed only on another user field — `owner == current_user.id`, where `owner` is the detail\'s own ' +
      'accountable-person field — stays a narrowing with or without the opt-in, and the rule says so in ' +
      'both states instead of prescribing an opt-in that would not admit that user.',
    'The second opt-in, `sharing: { controlledByParent: { writeRequiresMasterRead: true } }`, makes READ ' +
      'access to the master the gate\'s question for every write of the detail: insert, update and delete, ' +
      'by anyone the detail\'s own permissions admit. On such a detail a policy keyed on the caller no longer ' +
      'narrows master editors; it decides among everyone who reads the master, as authored, whichever user ' +
      'field it keys. So the rule is not reported there. It is refused beside `ownerMayEdit: true`, which ' +
      'it already covers.',
    'This is a warning, not an error: a narrowing can be meant (only the owner among the master\'s ' +
      'editors may update), and no runtime door refuses the shape. To fix a policy keyed on `owner_id`, ' +
      'declare the opt-in on the detail when the owner is meant to write with read on the master, or ' +
      'drop the policy when the master gate alone is the intended rule. To fix a policy keyed on another ' +
      'user field, keep the accountable person in `owner_id` (the column the master gate compares the ' +
      'caller against) and key the policy on it, or drop the policy. The opt-in is refused by the parse ' +
      'on an object whose `sharingModel` is not `controlled_by_parent`, so it cannot be declared where ' +
      'nothing reads it.',
  ],
};

const SECURITY_CBP_MASTER_REFERENCE_HIDDEN_EXPLANATION: RuleExplanation = {
  rule: 'security-controlled-by-parent-master-reference-hidden',
  covers: 'why a hidden master reference still decides a detail write',
  paragraphs: [
    'A `controlled_by_parent` detail derives its record access from its master (ADR-0055). Creating, ' +
      'editing or deleting a detail row needs edit access to the master record its master reference names ' +
      '(read access, on a detail that declares `writeRequiresMasterRead`), and the platform reads that reference from the stored row, whatever the writer may read. So a ' +
      'permission set\'s `readable: false` on the master reference hides the field from the set\'s holders ' +
      'and does not take it out of the decision: the master it names still decides whether each holder may ' +
      'write the row.',
    'What the field-level security does change is the refusal. A writer who can read the master reference ' +
      'is told which master\'s edit access the write needs and which check refused it. A writer who cannot ' +
      'read it gets the same `403 PERMISSION_DENIED` with a generic sentence, "no edit permission on the ' +
      'parent record of this detail" ("no read permission" where read is the question), which names no master object, no master record and no check. The ' +
      'writer has no way to tell from the refusal which record to ask for access to.',
    'Reported for each permission set whose own entry for the master reference reads `readable: false` (an ' +
      'omitted `readable` is `true`), on a detail this stack declares with one master. The set\'s own ' +
      '`readable: false` binds beside any object-wide bit the set holds: View All and Modify All cast no ' +
      'field vote, and a set\'s own row beats its own `viewAllFields`.',
    'This is a warning, not an error: hiding the reference is legal and no door refuses it. To fix it, make ' +
      'the reference readable (`readable: true`, or delete the entry) when the set\'s holders should see why ' +
      'a write is refused. Keep it hidden when a generic refusal is what is meant.',
  ],
};

const SECURITY_SYNCED_PRIVATE_UNREADABLE_EXPLANATION: RuleExplanation = {
  rule: 'security-synced-private-unreadable',
  covers: 'why members read no row of a private synced object',
  paragraphs: [
    'A pull writes the rows of a `managedBy: \'synced\'` object with no person owner: the run is the ' +
      'attribution, never an owner (ADR-0153 D4). On `sharingModel: \'private\'` record sharing shows a ' +
      'member the rows they own plus the rows a share grants them, so with no share a member whose ' +
      'permission set grants `allowRead` lists no row at all. Members never write a synced object ' +
      'whatever the model says.',
    'A sharing rule grants read on the object when its `object` names it, it is not `active: false`, and ' +
      'its `accessLevel` is `read` or `edit` (absent reads as `read`). Any recipient and any `condition` ' +
      'count. A condition that does not lower grants nothing at runtime, and that is reported on the rule ' +
      'itself (`os explain sharing-rule-unlowerable-condition`), not here.',
    'There are two ways out. Declare `sharingModel: \'public_read\'` (recommended): every member who ' +
      'holds `allowRead` reads the pulled rows. Or keep \'private\' and declare a sharing rule that grants ' +
      'read to the members who should see the rows.',
    'Not judged here: an object with no `sharingModel` (that is the `security-owd-unset` error, whose fix ' +
      'line for a synced object names the same two ways out), any model other than \'private\', and a ' +
      'permission set\'s read depth (`readScope: \'org\'`, `viewAllRecords`), which also reaches owner-less ' +
      'rows. A sharing rule another installed package declares is not visible to this stack; if one ' +
      'grants read, ignore the warning.',
  ],
};

const SECURITY_EXTERNAL_OWNER_UNMAPPED_EXPLANATION: RuleExplanation = {
  rule: 'security-external-owner-unmapped',
  covers: 'why members cannot write an external object',
  paragraphs: [
    'Before a member updates or deletes one record, the platform runs two row-level checks. Record ' +
      'sharing, on a `private` or `public_read` object that carries an `owner_id` column, asks for the ' +
      'row\'s `owner_id` and admits the owner (widened by write depth, an `edit` share or Modify All ' +
      'Data). The platform ownership floor, `created_by` equal to the caller, stays in force unless record ' +
      'sharing admits the write or the object declares `sharingModel: \'public_read_write\'`.',
    'The registry adds `owner_id` and `created_by` to an external object as it does to every object, but ' +
      'the remote database owns the table and the platform creates no column for either. So the remote row ' +
      'answers no `owner_id` (record sharing refuses) and no `created_by` equal to the caller (the floor ' +
      'refuses). A member whose permission set grants `allowEdit` is refused every edit and every delete ' +
      'with 403 `PERMISSION_DENIED` (404 on `private`, where reads are scoped by the same owner and no row is ' +
      'in reach), unless an app-authored row-level policy admits the row; otherwise only ' +
      'an administrator can write. An object with no `sharingModel` is ' +
      'judged as \'private\', the value the runtime falls back to.',
    '`ownership: \'none\'` (or `\'org\'`, `\'business_unit\'`) is not a way out: without `owner_id` record ' +
      'sharing stops judging the row, and the floor\'s `created_by` check refuses the same write. Turning ' +
      'the audit columns off (`systemFields.audit: false`) does not help either: the floor then has no ' +
      'column to compare and refuses every row.',
    'There are two ways out. Declare `sharingModel: \'public_read_write\'`: every member who holds ' +
      '`allowEdit` may then edit, and a `beforeUpdate` hook decides who really may. Or serve the column ' +
      'the check reads: declare `owner_id` in `fields` and have the driver return the remote owner under ' +
      'that name, so the owner edits and deletes the row and other members are refused. A built-in SQL ' +
      'driver does that through `external.columnMap` (remote column to `owner_id`); `columnMap` is applied ' +
      'by those drivers, not by the engine, so a plugin driver must return the field itself. Declaring ' +
      'the field matters for reads too: the platform\'s own `owner_id`, with no field or `columnMap` entry ' +
      'naming it, proves no owner, so on `private` a member reads no row at all. On an object without ' +
      '`owner_id`, declare `created_by` the same way instead, ' +
      'so the creator writes the row.',
    'A `columnMap` entry for the column without a declared field is reported too, with its own wording: ' +
      'it serves the check on a built-in SQL driver and does nothing on a plugin driver, and the ' +
      'declaration is what holds on both.',
    'Deletes are not opened by `public_read_write`: that model opens edits, and the floor keeps deletes ' +
      'to the row\'s `created_by`. On an external object that column has no storage either, so member ' +
      'deletes stay refused unless the driver returns `created_by` or an authored policy or share grants them.',
    'The rule judges only a writable binding (`external.writable: true`, on a datasource this stack does ' +
      'not declare with `external.allowWrites: false`) on a model that keys writes to ' +
      'an owner (`private`, `public_read`, or none on a custom object). `controlled_by_parent` is not judged: ' +
      'the master record\'s gate decides its writes. It is a warning, not an error: the stack is valid and ' +
      'an administrator can still write.',
  ],
};

const SECURITY_FLS_UNKNOWN_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'security-fls-unknown-field',
  covers: 'how the runtime resolves a field-permission key',
  paragraphs: [
    'The runtime resolves a field-permission (FLS) key by stripping its object prefix and looking the ' +
      'remainder up as a column (`PermissionEvaluator.getFieldPermissions`). A remainder no column ' +
      'answers to contributes nothing, so the key matches NOTHING: the masking it declares never ' +
      'enforces, and the field it was meant to cover stays as readable and as editable as the ' +
      'object-level grant leaves it — for every holder of the set. Nothing reports that at runtime.',
    'Unlike an unqualified key (`security-fls-unqualified-key`) this one looks correct in review, and ' +
      'it is exactly what a field rename leaves behind; an empty remainder is what a half-finished edit ' +
      'leaves. A key with more dots is judged on its whole remainder, because FLS keys address columns, ' +
      'never joins. The columns are the object\'s as the registry serves it: the fields it declares and ' +
      'every field an `objectExtensions` entry adds to it, from any package of the same artifact.',
    'Not judged: an object this stack does not define, an object with no readable field map, and a ' +
      'registry-injected system column, which is real and addressable. To fix it, point the key at a ' +
      'field the object declares, or delete the entry: an entry that cannot match is not protection, ' +
      'and if the field was renamed the mask has been off since that rename. If the masking is still ' +
      'wanted, renaming the key is the fix; the `fix:` line names the nearest declared or injected ' +
      'column when one is close, rather than listing the object\'s fields.',
  ],
};

const SECURITY_MASTER_DETAIL_UNGRANTED_EXPLANATION: RuleExplanation = {
  rule: 'security-master-detail-ungranted',
  covers: 'why a detail object needs its own CRUD grant',
  paragraphs: [
    'A master-detail child derives its RECORD-level access from the master (ADR-0055 ' +
      '`controlled_by_parent`), but object-level CRUD is a SEPARATE gate that is never derived: a ' +
      'permission set that grants the master and forgets the child denies role-bound non-admin users ' +
      '(403) before the parent-derived access is ever consulted — the silent "can\'t submit the ' +
      'subtable" trap.',
    'A child is an object with a master_detail field, or a `controlled_by_parent` object that resolves ' +
      'its master the way the runtime does (its one required master_detail). The rule is a warning, and it ' +
      'stays silent when the stack authors no permission sets or a `\'*\'` wildcard grant covers every ' +
      'object; one set granting the child while another forgets it is out of scope.',
    'To fix it, grant the object in at least one permission set that already grants its master — ' +
      'allowRead, allowCreate and allowEdit. A table no role should ever touch is named `sys_*` or set ' +
      '`isSystem: true`.',
  ],
};

const SECURITY_WILDCARD_VAMA_EXPLANATION: RuleExplanation = {
  rule: 'security-wildcard-vama',
  covers: 'why the \'*\' entry cannot carry View All / Modify All',
  paragraphs: [
    'A permission set\'s `\'*\'` entry applies to every object, and `viewAllRecords` / `modifyAllRecords` ' +
      '(View All / Modify All Data) are the superuser bypass of ADR-0066: they skip read-side and write-side ' +
      'row-level security on every object whose posture permits it. Together they make a package-authored ' +
      'superuser over the whole deployment, objects other packages own included. Only the platform\'s own ' +
      'admin set may combine the two, and it lives outside every package, so the rule is an error on any ' +
      'set a stack authors.',
    '`viewAllFields` on the `\'*\'` entry is reported the same way. It is the field half of the same superuser: ' +
      'a read vote on every field of every object, other packages\' objects included, so a field another ' +
      'package hides with `readable: false` is read by every holder of the set that also reaches the object. ' +
      'The organization boundary refuses to distribute such a set as it refuses the two record bits, and the ' +
      'platform\'s own admin set carries it on its wildcard. On an object entry the bit is not reported here.',
    'An app needs no wildcard of its own: platform admins already reach every installed package\'s objects ' +
      'through that platform set. An app-level admin (`crm_admin`, say) is an ordinary set that names the ' +
      'objects it needs and that the customer binds to a position of their own choosing (ADR-0090 D9), ' +
      'because "who runs this app" and "who runs the platform" are rarely the same people.',
    'To fix it, enumerate the objects the set really needs, with `viewAllRecords` / `modifyAllRecords` only ' +
      'on the entries where the bypass is meant (and `viewAllFields` on the entries whose every field the set ' +
      'should read), or drop the flags from the `\'*\'` entry.',
  ],
};

const SECURITY_MODIFY_ALL_DELETE_WITHHELD_EXPLANATION: RuleExplanation = {
  rule: 'security-modify-all-delete-withheld',
  covers: 'why Modify All cannot withhold delete, and what can',
  paragraphs: [
    '`modifyAllRecords` (Modify All Records) is the write bypass for edit, delete and transfer, as ' +
      'Salesforce\'s Modify All is. The permission evaluator grants delete on the bypass bit before it reads ' +
      '`allowDelete`, so `allowDelete: false` beside it is never enforced: the holder deletes every record ' +
      'while the stored set says they cannot.',
    'The schema refuses the pair at `objects.<object>.allowDelete`, so `os validate`, `os build`, ' +
      '`defineStack` and a metadata save stop before this rule runs. The rule reaches the doors that do not ' +
      'parse first: `os lint` on a raw object-literal config, and a direct call of `validateSecurityPosture`.',
    'To fix it, decide what the set means. If it should delete every record, delete `allowDelete` (an entry ' +
      'that sets `modifyAllRecords: true` and omits it parses to `allowDelete: true`). If it should edit records ' +
      'it does not own and delete none, remove `modifyAllRecords`, keep `allowEdit: true` and ' +
      '`allowDelete: false`, and grant the edit with a `criteria` sharing rule with `accessLevel: \'edit\'` ' +
      'shared with the position that holds the set. An edit share opens update and never delete (ADR-0111 D3). ' +
      'The object needs an owner field and an owner-write default (`private` or `public_read`), and the ' +
      'rule\'s `condition` must be a field predicate every row satisfies, such as `record.id != \'\'`: a literal ' +
      '`true` lowers to an empty filter, which the sharing service never serves.',
  ],
};

const SECURITY_CROSS_SET_FIELD_REOPEN_EXPLANATION: RuleExplanation = {
  rule: 'security-cross-set-field-reopen',
  covers: 'why a field one set hides is still read through another set',
  paragraphs: [
    'Field permissions from every set a caller holds are merged as a union, with no deny. A set that holds ' +
      '`viewAllFields` on an object votes `readable: true` on every field of it, including fields added ' +
      'later. So when one set hides a field (`readable: false`), a caller who also holds a second set with ' +
      '`viewAllFields` on the object reads the field. The first set still reads as protecting the field, and ' +
      'nothing refuses the pair, which is why an author takes the field to be hidden.',
    '`viewAllRecords` (View All) and `modifyAllRecords` (Modify All) are not reported: they widen which ' +
      'records a caller reaches and cast no vote on any field, so they re-open nothing. `viewAllFields` never ' +
      'votes an edit, so an edit lock beside it binds and is not reported either.',
    'The bit is read the way the runtime reads it: the second set\'s own entry for the object when it has ' +
      'one, otherwise its `\'*\'` entry, as a lookup and never a merge. Inside one set the specific row beats ' +
      'the general bit: a second set whose own row declares the field `readable: false` beside its ' +
      '`viewAllFields` casts no read vote on it, so it is not reported.',
    'What is not reported: a field that declares `requiredPermissions` (ADR-0066 D3), because that AND-gate ' +
      'is applied after the merge and no set\'s bit opens it to a caller without the capabilities; a key on ' +
      'an object this stack does not define, or naming a field the object does not declare; and any field ' +
      'judged by its name. The rule reads only the declared two-set shape.',
    'This is a warning, not an error: the pair is legal and no door refuses it. To fix it, decide what the ' +
      'second set means. If it should not read the field, drop `viewAllFields` from its entry, or give it its ' +
      'own `readable: false` row on the field, which binds beside the bit. A field that must stay hidden from ' +
      'everyone without a capability, such as a salary or an ID number, is protected on the field itself: ' +
      'declare `requiredPermissions` on it (ADR-0066 D3), and add a `maskingRule` where a partial value is ' +
      'needed, so the rule no longer depends on which sets a caller holds.',
  ],
};

const SECURITY_UPDATE_POLICY_NO_CHECK_EXPLANATION: RuleExplanation = {
  rule: 'security-update-policy-no-check',
  covers: 'why a caller-keyed update policy should declare a check',
  paragraphs: [
    'A row-level policy with no `check` also admits new rows the ownership floor admits; declare `check` to ' +
      'bound what an update may write. The write check is decided per operation across the applicable policies ' +
      '(ADR-0058 D4). When none of them declares `check`, each applicable policy\'s `using` stands in as its ' +
      'check and they are OR-combined, and the platform\'s ownership floor (`owner_only_writes`, ' +
      '`created_by == current_user.id`) joins that OR wherever the write\'s pre-image gate kept it. So an ' +
      '`update` or `all` policy whose `using` is `owner_id == current_user.id` admits a written row whose ' +
      '`owner_id` is the caller, and also one whose `created_by` is the caller. The same holds for any other ' +
      'caller column the policy keys, an assignee for example. Changing `owner_id` itself needs the transfer ' +
      'grant (`allowTransfer` or `modifyAllRecords`) whatever the check says.',
    'Declaring `check` changes the composition for every caller the policy applies to: when any applicable ' +
      'policy declares `check`, only the declared checks decide, OR-combined. The USING-only siblings and the ' +
      'ownership floor take no part in the check, so a creator who is not the owner loses update unless a ' +
      '`check` admits them. Decide which callers an update should admit, and write exactly that as the `check`.',
    'The finding is `info` tier: the composition is the published one and no door refuses a policy without ' +
      '`check`. `--strict` promotes warnings and never an `info` finding, so neither `os lint --strict` nor ' +
      '`os validate --strict` fails on it. A policy keyed on `created_by` alone is not reported, ' +
      'because on the new row its `using` admits exactly whom the floor admits. Each policy is judged as ' +
      'declared: whether a sibling policy declares `check` for a given caller depends on the sets and ' +
      'positions that caller holds, which the authored metadata does not settle.',
  ],
};

const SECURITY_ROLLUP_SOURCE_UNREADABLE_EXPLANATION: RuleExplanation = {
  rule: 'security-rollup-source-unreadable',
  covers: 'why a roll-up shows child data its reader cannot read',
  paragraphs: [
    'A `summary` field is a column stored on the parent. The engine recomputes it after every child write, ' +
      'as the system and over the whole child collection, so the value is a property of the parent, never of ' +
      'one reader\'s view of the children. On read the column answers only to the parent field\'s own ' +
      'field-level security. A permission set that cannot read the child object, the aggregated child field, ' +
      'or a child field the roll-up\'s `filter` tests therefore still reads the roll-up: the sum, average, ' +
      'minimum, maximum or count of child values it cannot read one by one.',
    '"Can read" is judged as the runtime decides it, through three gates. The object grant: the set\'s own ' +
      'entry for the object, otherwise its `\'*\'` entry, which covers a private object only with View All ' +
      'or Modify All. The field entry: `readable: false` hides the field, whatever object-wide bit the set ' +
      'holds; a set with no entry for a field reads it. The capability gate: an object\'s ' +
      '`requiredPermissions` (the list, or the `read` bucket of the per-operation map) and a field\'s ' +
      '`requiredPermissions` refuse the read unless the set\'s `systemPermissions` hold every listed ' +
      'capability. View All and Modify All do not lift the capability gate, so a set holding them on the ' +
      'child is still reported for a gated child object or field.',
    'Reported for each permission set and each summary field the set can see: it reads the parent object ' +
      'and the summary field through all three gates. A set that cannot see the column is not reported. A ' +
      '`count` reads no value, so its `field` is not judged; the fields its `filter` tests are. Only the ' +
      'top-level keys of a `filter` are judged: a dotted key reads through a lookup into another object and ' +
      'is not. A child object this stack does not define is not judged. Each set is judged on its own: a ' +
      'holder of two sets reads what their union grants, capabilities included.',
    'This is a warning, not an error: the pair is legal and is often meant, such as an order total shown to ' +
      'staff who may not see line costs. If the value should not be visible to the set, hide the summary ' +
      'column for it with `fields: { \'<object>.<summary>\': { readable: false } }`. That entry hides the ' +
      'column from every holder of the set, and a co-held set with no entry for the column does not restore ' +
      'it, because only sets that declare an entry vote in the field merge (`viewAllFields` on the parent in ' +
      'a co-held set does restore it); to keep the column for some holders, declare `readable: true` on it ' +
      'in the sets they hold. If the set may see the child data, grant the read on the child instead.',
    'If the pair is meant, say so on the set: `fields: { \'<object>.<summary>\': { readable: true, ' +
      'rollupSourceUnreadableReason: \'<why holders of this set read the total>\' } }`. That one finding, ' +
      'for this set and this column, is then reported as a note that quotes the reason, so `--strict` passes ' +
      'and a reviewer still sees the pair and why it stands. Another set reading the same column, another ' +
      'column of the same set and the row-scope note are judged as before. The runtime does not read the key, ' +
      'but the entry that carries it is an ordinary declaring entry and votes `readable: true` in the field ' +
      'merge: on a set that had no entry for the column, adding one restores the column for holders whose ' +
      'other sets mask it. A blank reason, or a reason beside `readable: false`, is refused.',
  ],
};

const SECURITY_ROLLUP_SOURCE_ROW_SCOPED_EXPLANATION: RuleExplanation = {
  rule: 'security-rollup-source-row-scoped',
  covers: 'why a roll-up counts child rows its reader cannot see',
  paragraphs: [
    'A `summary` field is recomputed as the system over the whole child collection and, on read, answers ' +
      'only to the parent field\'s own field-level security. Row-level security on the child narrows which ' +
      'child rows a reader sees, not what the roll-up adds up, so a reader whose rows are scoped still reads ' +
      'a total, count or extreme taken over every child row of the parent.',
    'Reported as a note when the permission set can see the summary column and reads the child object, the ' +
      'aggregated field and the fields the roll-up\'s `filter` tests, and its reads of the child meet a row ' +
      'policy: one of its own `rowLevelSecurity` entries that applies to a read of the child (not ' +
      '`enabled: false`, `object` the child or `\'*\'`, `operation` `select` or `all`) with a `using` ' +
      'predicate, or, when it carries no such entry, the child\'s `defaultRowScope`. A set holding View All ' +
      'or Modify All on the child skips row security only where the runtime lets it: a private child, a ' +
      'child with tenancy off, or an auth-managed one. On any other child its policies still narrow its ' +
      'rows and are reported. Only the policy\'s presence is judged, never its predicate: whether a ' +
      'predicate admits every row a parent\'s roll-up reads depends on the data. A policy that lists ' +
      '`positions` narrows the rows of those holders only, and the note names them. Record sharing ' +
      '(`sharingModel`, `readScope`) is not read.',
    'If the roll-up should not be visible to the narrowed reader, hide the summary column for the set with ' +
      '`fields: { \'<object>.<summary>\': { readable: false } }`. That entry hides it from every holder of the ' +
      'set, and a co-held set with no entry does not restore it; declare `readable: true` on it in the sets ' +
      'whose holders should keep it. If the total over every row is meant, nothing needs to change.',
  ],
};

const SECURITY_OWD_ALIAS_EXPLANATION: RuleExplanation = {
  rule: 'security-owd-alias',
  covers: 'which sharing values are retired or misplaced',
  paragraphs: [
    'ADR-0090 D4 retired three OWD spellings: \'read\' (now \'public_read\'), \'read_write\' and ' +
      '\'full\' (both now \'public_read_write\'). The runtime fails CLOSED to \'private\' on a value it ' +
      'does not know, so an object meant to be readable or writable org-wide is neither, with no notice ' +
      'on the read path.',
    '\'public\' is not an OWD value and never was, so nothing retired it: it is legal on the ' +
      'neighbouring keys \'access\' (its \'default\') and \'publicSharing\' (its \'allowedAudiences\'), ' +
      'just not on \'sharingModel\'. Its fix-it offers \'public_read_write\'.',
    'The parsed doors refuse these values at the schema enum before this rule runs; it reaches the ' +
      'unparsed ones — `os lint` on a raw config, a direct call of the rule.',
  ],
};

const SECURITY_DELEGATION_MISSING_REASON_EXPLANATION: RuleExplanation = {
  rule: 'security-delegation-missing-reason',
  covers: 'why a delegation needs a reason',
  paragraphs: [
    'ADR-0091 D3 makes the reason mandatory on every delegation, for the dual audit trail: ' +
      '`granted_by` records the writer, `delegated_from` the authority source, and `reason` why. The ' +
      'runtime delegation gate rejects a delegation without one; this rule moves the failure to ' +
      'authoring.',
    'Judged on `sys_user_position` seed rows only: `delegated_from` is not declared on ' +
      '`sys_user_permission_set`, whose engine refuses it as an undeclared field.',
  ],
};

// ── Visibility predicates (`validate-visibility-predicates.ts`) ────────────
// The console renders an element whose predicate cannot evaluate as if it had
// none (it falls OPEN); every entry below is a way to reach that outcome.

const VISIBILITY_ROOT_MISLAYERED_EXPLANATION: RuleExplanation = {
  rule: 'visibility-root-mislayered',
  covers: 'which root each surface binds',
  paragraphs: [
    'ADR-0089 D3 binds a different root on each layer. A runtime view or page surface binds the live ' +
      'record as `record`, plus `current_user` (and page state as `page.VAR` on a page component); a ' +
      'metadata-editing form — a `*.metadata-form.ts` module or a schema-bound form view — binds the row under ' +
      'edit as `data`.',
    'A predicate rooted at the other layer\'s namespace never matches, and the element renders ' +
      'unconditionally. The rule is a warning rather than an error because the root is at least a ' +
      'namespace some surface binds.',
  ],
};

const VISIBILITY_PREDICATE_OVER_BUDGET_EXPLANATION: RuleExplanation = {
  rule: 'visibility-predicate-over-budget',
  covers: 'why an oversized predicate never evaluates',
  paragraphs: [
    'The canonical CEL front end enforces the platform\'s parse budgets (`maxAstNodes`, ' +
      '`maxListElements` and the rest). A predicate that is valid CEL but overruns one is refused, so it ' +
      'can never evaluate, and the console falls OPEN: the element renders unconditionally and looks ' +
      'exactly like one with no predicate at all. Failing open is the console\'s settled behaviour, so ' +
      'this error is the only signal.',
    'It is a SIZE fault, not a dialect mistake, so re-spelling the predicate will not fix it. Collapse ' +
      'a long `record.f == \'a\' || record.f == \'b\'` chain into one `record.f in [\'a\', \'b\']`, which is ' +
      'far fewer AST nodes (`maxListElements` is 64, so a very large set needs the next option), or ' +
      'precompute the heavy part into a formula or roll-up field and test that one field. The finding ' +
      'does not echo the predicate; its `path` locates it.',
    'Logic genuinely this large is not element visibility: compute it once on the record rather than ' +
      're-deriving it in every predicate that needs it.',
    'An app navigation entry\'s `visible` is judged the same way, and there the cost is the opposite ' +
      'one: the console\'s navigation gate falls CLOSED, so an entry whose predicate is over budget is ' +
      'hidden from every viewer, its author included. A navigation entry binds no `record`, so the ' +
      'rewrite is a smaller predicate over the viewer: collapse a chain of `\'a\' in current_user.positions` ' +
      'tests into one `current_user.positions.exists(p, p in [\'a\', \'b\'])`, or gate the entry on one ' +
      'permission check such as `current_user.can(\'OBJECT\', \'read\')`.',
  ],
};

const VISIBILITY_PREDICATE_SYNTAX_EXPLANATION: RuleExplanation = {
  rule: 'visibility-predicate-syntax',
  covers: 'why a predicate that does not parse is an error',
  paragraphs: [
    'Visibility predicates are bare CEL. A predicate the canonical front end does not parse can never ' +
      'evaluate, and the console falls OPEN: the element renders unconditionally and looks exactly like ' +
      'one with no predicate at all (failing open is the console\'s settled behaviour). Every other ' +
      'predicate surface already gates a syntax fault (ADR-0032), so this one does too.',
    'An app navigation entry\'s `visible` is judged the same way, and there the cost is the opposite ' +
      'one: the console\'s navigation gate falls CLOSED, so an entry whose predicate does not parse is ' +
      'hidden from every viewer, its author included. Only whether it parses is judged on a navigation ' +
      'entry (a size overrun is `visibility-predicate-over-budget`): it binds `current_user`, `user`, ' +
      '`features` and the rest of the shell\'s roots rather than `record`, so the reference checks a page ' +
      'predicate gets do not apply to it.',
    'Spellings from other languages do not parse: write `==` (not `===`), `!=` (not `!==` or `<>`), ' +
      '`&&` (not `and`), `||` (not `or`), `!` (not `not`). A predicate that is flawless CEL but too ' +
      'large is `visibility-predicate-over-budget` instead.',
  ],
};

const VISIBILITY_PREDICATE_UNKNOWN_FUNCTION_EXPLANATION: RuleExplanation = {
  rule: 'visibility-predicate-unknown-function',
  covers: 'what a call to an unregistered function does',
  paragraphs: [
    'The predicate parses, so nothing else reports it, and it faults the moment it is evaluated. On a ' +
      'view or page surface the console falls OPEN and the element renders unconditionally, exactly ' +
      'like one carrying no predicate at all. On an action surface — evaluated with ' +
      '`throwOnError: true` — it falls CLOSED and the action disappears for EVERY user, including one ' +
      'who holds the grant, leaving one deduped `console.warn` as the only signal.',
    'The finding quotes the engine\'s own wording and offers no "did you mean": the nearest name is ' +
      'often an unrelated function. It is a NAME fault, so re-spelling the predicate will not fix it. ' +
      'The callable names advertised for authoring are the `functions` list `introspectScope` returns ' +
      '(`CEL_STDLIB_FUNCTIONS`); pick one of those, or precompute the value into a formula field on the ' +
      'object and test that field.',
  ],
};

const VISIBILITY_PREDICATE_HAS_ARGUMENT_EXPLANATION: RuleExplanation = {
  rule: 'visibility-predicate-has-argument',
  covers: 'what `has()` accepts as its argument',
  paragraphs: [
    'CEL defines the macro in one form, `has(e.f)`: a presence test on field `f` of whatever `e` ' +
      'evaluates to, where `f` is a plain field name written after a dot. Any other argument — a name ' +
      'alone (`has(status)`), an index as the last step (`has(record.items[0])`), a call, a literal or ' +
      'an operator — is refused by the engine as `has() invalid argument` on every evaluation, whatever ' +
      'the record holds. On a view or page surface the console then falls OPEN and the element renders ' +
      'unconditionally, exactly like one carrying no predicate at all.',
    'Write the test the definition admits: `has(record.status)` or `\'status\' in record` for a field ' +
      '(`data` instead of `record` on a metadata-editing form), and `size(record.items) > 0` to ask whether ' +
      'a list has a first element. `has()` over a selection whose receiver is indexed or called, such as ' +
      '`has(record.items[0].name)`, is accepted.',
  ],
};

const VISIBILITY_PAGE_VARIABLE_UNDECLARED_EXPLANATION: RuleExplanation = {
  rule: 'visibility-page-variable-undeclared',
  covers: 'which page variables a page predicate can read',
  paragraphs: [
    'On a page component `page` holds the page\'s own variables and nothing else: the console seeds it ' +
      'from the page\'s `variables` declarations, and the only things that write it — an element bound ' +
      'by a declaration\'s `source`, and a dashboard\'s filter bar — write declared names. So ' +
      '`page.NAME` for a `NAME` no declaration carries is never there: the predicate cannot evaluate and ' +
      'the console falls OPEN, rendering the element unconditionally.',
    'It is an error on every authoring door — `os validate`, `os build`, `os lint` and the page save ' +
      'door (Studio, REST, MCP), including a draft\'s diagnostics and its publish. Declare the variable ' +
      'in the page\'s `variables`, or correct the name to one the page declares (names are compared ' +
      'exactly, case included). A predicate that reads through an index (`page[\'x\']`) is not judged.',
  ],
};

const VISIBILITY_BARE_IDENTIFIER_EXPLANATION: RuleExplanation = {
  rule: 'visibility-bare-identifier',
  covers: 'why every value is read through a namespace',
  paragraphs: [
    'On a visibility surface values are bound under a namespace — `record` and `current_user` on a ' +
      'runtime view or page (plus `page.VAR` on a page component), `data` on a metadata-editing form — ' +
      'and never flattened to top level. A bare identifier, or a path through a namespace no binding ' +
      'provides, resolves to nothing, so the predicate can never evaluate and the console falls OPEN: ' +
      'the element renders unconditionally and looks exactly like one with no predicate at all ' +
      '(failing open is the console\'s settled behaviour).',
    'There is no reading of the metadata under which it was going to work, so the rule is an error. ' +
      'One position is exempt: a bare word on the right of `==` or `!=` on a metadata-editing form, ' +
      'which the console parses as a literal (a path there is `predicate-rhs-path-shaped`\'s finding).',
  ],
};

// ── Record writes (the body, flow-node and readonly write rules) ────────────
// Three surfaces write a record's fields by name: an L2 (`language: 'js'`)
// hook body, an L2 action body, and the `fields` map of a flow
// `create_record` / `update_record` node. Three families of rules ask the same
// questions of all three — does the field exist (`validate-hook-body-writes.ts`,
// `validate-action-body-writes.ts`, `validate-flow-node-writes.ts`), does it
// have storage, and is it writable through this channel
// (`validate-readonly-{flow,hook,action}-writes.ts`) — so the reasoning they
// share is written ONCE, as the constants below that every entry it explains
// references, and the families cannot drift apart. The rule files share their
// verdict clauses the same way.

/** Why the engine refuses a write that names an undeclared field — the three undeclared-field ids. */
const DECLARED_FIELD_DOOR =
  'The engine\'s declared-field door judges every caller-supplied write payload against the object\'s ' +
  'declared fields and refuses a key the object does not declare: INVALID_FIELD / 400, identically on ' +
  'every driver, before any statement is built. The whole payload is refused, so the correctly named ' +
  'fields beside the bad key never land either. The refusal arrives at run time, on whichever record ' +
  'first exercises the write and far from the line that made the mistake, which is why the rule ' +
  'reports it at author time, naming the field, the object and the write. Declared includes every field ' +
  'an `objectExtensions` entry of the same artifact adds to the object, which the registry serves.';

/** The cause and the consequence of writing an unprovisioned anchor — the three anchor ids. */
const UNPROVISIONED_ANCHOR_WRITE: readonly string[] = [
  'The registry injects system columns — the ownership anchors `owner_id` and `organization_id`, the ' +
    'audit family — into every object. On an ADR-0015 external object the remote database owns the ' +
    'schema, so the platform registers these anchors without provisioning a column: the name resolves, ' +
    'but no storage stands behind it.',
  'A write naming such an anchor can never land. The anchor exists only in the registered schema, which ' +
    'is what carries it PAST the write-path validator that refuses an undeclared name outright ' +
    '(INVALID_FIELD); the remote database is what rejects it. On a SQL remote that is an untyped driver ' +
    'error (`no such column`) that aborts the whole statement, so the correctly named fields of the same ' +
    'payload never land either; on a schemaless remote the key is persisted into a column no read ' +
    'surface returns.',
  'Only a name that resolved BECAUSE it is injected is judged: an author-declared column of the same ' +
    'name maps a remote column the author vouches for and is never reported. The finding is a warning ' +
    'because the rule cannot see the remote table, only that the platform provisions no storage for the ' +
    'anchor.',
];

/** What a body that does not parse leaves unchecked — the two body-source ids. */
const BODY_PARSE_FAILURE: readonly string[] = [
  'The body is parsed — never executed, never type-checked — so its writes can be checked. A body with ' +
    'a syntax error is only partially recovered by the parser, so the write set the checks read comes ' +
    'from that recovered tree: a write in the part the parser could not read is judged by no rule.',
  'It is reported rather than skipped because the body would otherwise come back with nothing to ' +
    'report — the same silence the undeclared write itself has at run time, this time wearing the ' +
    'checker\'s badge. It is a warning: it says what the checker could read, not a second syntax verdict.',
];

/** The static `readonly` strip — the flow and hook static-readonly ids. */
const READONLY_STATIC_STRIP =
  'The engine strips every static `readonly: true` field from a caller-supplied write payload, on ' +
  'UPDATE and on INSERT alike, unless the write runs in a system context. The strip is silent: the call ' +
  'or step still reports success, the rest of the payload lands, and on INSERT the column falls back to ' +
  'the field\'s `defaultValue`; only a run-time warning naming the dropped field records it. `readonly` ' +
  'governs the end-user and API surface, not trusted system writers, so a system context is the ' +
  'intended channel for maintaining such a field.';

/** The conditional `readonlyWhen` strip — the three readonlyWhen ids. */
const READONLY_WHEN_STRIP: readonly string[] = [
  'A `readonlyWhen` field is locked per record. On an UPDATE the engine strips it from the ' +
    'caller-supplied payload wherever its predicate is TRUE for the record being written over, and a ' +
    'bulk update strips it from every matched row once any one of them is locked. The strip is silent, ' +
    'so whether the write lands depends on the record\'s state, which is why the finding is a warning.',
  'Unlike the static `readonly` strip, the conditional lock is NOT waived by a system context, so ' +
    'elevation is no workaround. A value a `beforeUpdate` hook derives is not caller-supplied and does ' +
    'land, even on a locked record. An INSERT is never judged: there is no prior record for the ' +
    'predicate to read, and the engine runs no conditional strip there.',
];

/** How a flow CRUD node's `fields` map reaches the engine — the two flow readonly ids. */
const FLOW_FIELDS_CALLER_PAYLOAD =
  'A `create_record` or `update_record` node hands its `fields` map to the engine as a caller-supplied ' +
  'payload, under the flow\'s run identity: `runAs`, which defaults to \'user\'.';

/** How a hook body's `ctx.api` write reaches the engine — the two hook readonly ids. */
const HOOK_API_CALLER_PAYLOAD =
  'A hook\'s `ctx.api` is a scoped handle over the TRIGGERING operation\'s context, so on every ' +
  'non-system trigger a `ctx.api.object(NAME).update / updateById / insert(…)` payload is an ordinary ' +
  'caller-supplied one.';

const HOOK_BODY_WRITE_UNKNOWN_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'hook-body-write-unknown-field',
  covers: 'why an undeclared field write is refused',
  paragraphs: [
    'A hook body writes a record\'s fields through two channels, and both reach the same door. A ' +
      '`ctx.input.NAME = …` write mutates the triggering record: the sandboxed script runs clean, the ' +
      'value is copied back onto the record payload unfiltered, and the declared-field door runs a ' +
      'second time over the payload the `before*` hooks produced. A ' +
      '`ctx.api.object(NAME).insert / update / updateById(…)` write is a second, nested engine call: ' +
      '`ctx.api` is a scoped handle on the running engine, so its payload arrives as an ordinary CALLER ' +
      'write.',
    DECLARED_FIELD_DOOR,
    'What fails depends on the channel. A `ctx.input` write takes the triggering record write down with ' +
      'it: the record is never written, and the refusal names the field far from the body that wrote it. ' +
      'A `ctx.api` write lands nothing, and its refusal escapes the body and fails the operation that ' +
      'triggered the hook.',
    'A `ctx.input` write is judged against the hook\'s target objects, and a multi-target hook is ' +
      'reported only when the field is missing on every one of them: the body may branch per object. ' +
      'What the parser cannot pin down is skipped silently — a dynamic object name, an `object: \'*\'` ' +
      'hook\'s input, a target another package declares — because a false positive costs an advisory ' +
      'rule more than a miss. The rule stays a warning: it reads the body through a parser, never by ' +
      'running it.',
    'Only the literal write shapes in `HOOK_BODY_WRITE_PATTERNS` are checked: a computed key, a spread ' +
      'and an aliased `ctx.input` are not, so a clean run does not prove every write lands. The warning ' +
      'never blocks a build. The `fix:` line suggests the nearest declared or system column when one is ' +
      'close.',
  ],
};

const HOOK_BODY_WRITE_UNPROVISIONED_ANCHOR_EXPLANATION: RuleExplanation = {
  rule: 'hook-body-write-unprovisioned-anchor',
  covers: 'why a write to an unprovisioned anchor never lands',
  paragraphs: [
    ...UNPROVISIONED_ANCHOR_WRITE,
    'On a hook body both write channels are judged. A `ctx.input` write is judged against the hook\'s ' +
      'target objects, and a multi-target hook is reported only when the anchor is unprovisioned on ' +
      'every one of them: the body may branch per object, so an anchor that is real on one target is a ' +
      'legitimate write there. A `ctx.api.object(NAME)` write is judged against the object it names.',
    UNPROVISIONED_ANCHOR_REMEDY,
  ],
};

const HOOK_BODY_SOURCE_UNPARSEABLE_EXPLANATION: RuleExplanation = {
  rule: 'hook-body-source-unparseable',
  covers: 'what an unparseable body leaves unchecked',
  paragraphs: [
    ...BODY_PARSE_FAILURE,
    'The gating readonly rule on the same body (`hook-api-update-readonly-field`) skips an unparseable ' +
      'body rather than guess at what the unread part wrote, so this finding is the one that describes ' +
      'the problem.',
  ],
};

const ACTION_BODY_WRITE_UNKNOWN_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'action-body-write-unknown-field',
  covers: 'why an undeclared field write is refused',
  paragraphs: [
    'An action body persists records only through `ctx.api`: ' +
      '`ctx.api.object(NAME).insert({ … })`, `.update({ id, … })` or `.updateById(id, { … })` for one record, ' +
      '`.upsert(…)` or `.updateMany(…)`, the leaves the sandbox installs that carry fields. `ctx.api` is a ' +
      'scoped handle on ' +
      'the running engine, so the payload arrives as an ordinary CALLER write. An action\'s `ctx.input` ' +
      'is its params bag, validated against the action\'s own `params`, so it is never resolved against ' +
      'fields.',
    DECLARED_FIELD_DOOR,
    'The nested write lands nothing, and its refusal escapes the body and fails the action. Hook bodies ' +
      'get the same check (`hook-body-write-unknown-field`) through the same extractor, so the two rules ' +
      'judge the same write shape the same way.',
    'Only the literal write shapes in `ACTION_BODY_WRITE_PATTERNS` are checked — today the ' +
      '`ctx.api.object(NAME)` call with a literal payload — so a clean run does not prove every write ' +
      'lands, and the `ctx.input` shapes are excluded because an action\'s input is its params bag. The ' +
      'warning never blocks a build. The `fix:` line suggests the nearest declared or system column when ' +
      'one is close.',
  ],
};

const ACTION_RECORD_WRITE_DISCARDED_EXPLANATION: RuleExplanation = {
  rule: 'action-record-write-discarded',
  covers: 'why an assignment to the record snapshot is discarded',
  paragraphs: [
    'The runtime hands an action body a plain snapshot of the record as `ctx.record` and never writes it ' +
      'back: the handler returns the body\'s value and applies nothing to the record. So ' +
      '`ctx.record.NAME = …` changes a copy that dies with the sandbox, whether or not NAME is a declared ' +
      'field, and the action still returns success. The snapshot stays read-only by design: an action\'s ' +
      'write channel is `ctx.api`.',
    'This is its own rule id rather than a case of `action-body-write-unknown-field` on purpose: ' +
      'reporting only the undeclared half would imply that a write to a declared field persists, the ' +
      'false completion the rule exists to stop.',
    'It is reported only when the write is provably dead: `ctx.record` never leaves the body as a ' +
      'value. Handed to anything — an argument, an assignment, a spread, a return — the snapshot may be ' +
      'a payload under construction, so every write in that body is skipped. An alias ' +
      '(`const r = ctx.record`) counts as an escape; a property read does not. The warning never blocks ' +
      'a build.',
  ],
};

const ACTION_BODY_SOURCE_UNPARSEABLE_EXPLANATION: RuleExplanation = {
  rule: 'action-body-source-unparseable',
  covers: 'what an unparseable body leaves unchecked',
  paragraphs: [
    ...BODY_PARSE_FAILURE,
    'The readonly rule on the same body (`action-api-update-readonly-when-field`) skips an unparseable ' +
      'body rather than guess at what the unread part wrote, so this finding is the one that describes ' +
      'the problem.',
  ],
};

const ACTION_BODY_DOES_NOT_COMPILE_EXPLANATION: RuleExplanation = {
  rule: 'action-body-does-not-compile',
  covers: 'the wrapper an action body is compiled in',
  paragraphs: [
    'An action body is not a script of its own. The runtime pastes `body.source` into the body of ' +
      '`(async (input, ctx) => { … })` and calls it with the action\'s params and its context, so the ' +
      'statements share a scope with two parameters the author never wrote. A source that is valid on its ' +
      'own can fail to compile there, and then every run of the action fails, on every door, before any ' +
      'statement runs.',
    'The common case is declaring a parameter again: `const input = ctx.input || {}` or `let ctx = …` is a ' +
      'redeclaration, a SyntaxError. Read the params as `input` (they are also `ctx.input`), or give the ' +
      'local another name. `var input = …` is not a redeclaration and compiles.',
    'The rule compiles the body inside the same expression the runtime builds, from the same function, ' +
      'with this host\'s JavaScript engine and without running it. The runtime\'s engine is QuickJS. ' +
      'The two agree on redeclarations, grammar and strict-mode errors, and on almost every ' +
      'regular-expression pattern: an unterminated group, nothing to repeat, a class range out of order, ' +
      'a back-reference to a group the pattern does not name, a Unicode property name neither knows and an ' +
      'incomplete quantifier are refused by both, so they are refused here like any other compile error. ' +
      'Measured against Node 22\'s V8, the two differ on two pattern constructs, duplicate named capture ' +
      'groups and modifier groups (`(?i:…)`), and on three Unicode property names, `IDS_Unary_Operator`, ' +
      '`Modifier_Combining_Mark` and the script `Katakana_Or_Hiragana` (with their aliases): Node 22 ' +
      'refuses them and QuickJS runs them, so such a pattern is reported as a warning rather than refused (a ' +
      'later Node that accepts them reports nothing). A property name is judged by this host\'s Unicode ' +
      'tables; on a host whose tables are older than the measured Unicode 17.0, every property name it ' +
      'refuses is a warning. A literal that never closes on its line, or whose flags ' +
      'are not a flag set, is refused: QuickJS refuses it too. Syntax the host accepts and QuickJS does ' +
      'not is not caught here; at run time such an action answers a 500 that names the action and the ' +
      'compile error.',
  ],
};

const ACTION_BODY_WRITE_CAPABILITY_UNDECLARED_EXPLANATION: RuleExplanation = {
  rule: 'action-body-write-capability-undeclared',
  covers: 'the grant a script action body\'s writes need',
  paragraphs: [
    'A script action body runs in the QuickJS sandbox with only the capabilities its `body.capabilities` ' +
      'lists (none by default). The sandbox installs the `ctx.api` write leaves (`insert`, `update`, ' +
      '`updateById`, `delete`, `updateMany`, `deleteMany`, `upsert`) behind `api.write`, and a call the ' +
      'body was not granted throws at the call site: the action answers `403 INSUFFICIENT_PRIVILEGES` ' +
      'every time it reaches the call, and nothing is written.',
    'The rule reads the body\'s source with comments, strings and template literals blanked, and finds ' +
      'a write leaf called through `ctx.api` (with `?.` allowed), through a local bound once to `ctx.api` ' +
      '(`const api = ctx.api`, or `api` destructured from `ctx`), or through a handle bound once to ' +
      '`.object(…)` (`const repo = ctx.api.object(\'x\'); repo.update(…)`). Each of those is also read ' +
      'off a local bound once to `ctx` itself (`const c = ctx; c.api.object(…)`). It does not parse or run ' +
      'the body: the runtime save door may load no parser. A write spelled another way is not found, ' +
      'which leaves the author where the sandbox would.',
    'To fix it, add `\'api.write\'` to the action\'s `body.capabilities` (Studio\'s action inspector ' +
      'draws the list), or remove the write. A body `os build` lowers from a handler gets the grant ' +
      'inferred from the same shapes, so a handler is not refused by its own build.',
  ],
};

/**
 * [#37815] The two ids beside `action-body-write-capability-undeclared`: every
 * other sandbox gate on an action body, and every gate on a hook body. One
 * paragraph set, worded per kind.
 */
const BODY_GATES_PARAGRAPH =
  'The sandbox gates these calls, each behind its own token: the `ctx.api.object(…)` read leaves (`find`, ' +
  '`findOne`, `count`, `aggregate`) behind `api.read`, the write leaves behind `api.write`, ' +
  '`ctx.api.transaction(…)` behind `api.transaction`, `ctx.log.debug|info|warn|error(…)` behind `log`, ' +
  '`ctx.crypto.randomUUID()` behind `crypto.uuid`, `ctx.email.send(…)` behind `email.send` and ' +
  '`ctx.activity.append(…)` behind `activity.append`. A call the body was not granted throws at the call site ' +
  'with `403 INSUFFICIENT_PRIVILEGES`.';
const BODY_GATES_READING =
  'The rule reads the body\'s source with comments, strings and template literals blanked, and finds a gated ' +
  'call on the `ctx` member itself (with `?.` allowed), on a local bound once to it (`const log = ctx.log`, or ' +
  '`log` destructured from `ctx`), or, for the `ctx.api.object(…)` leaves, on a handle bound once to ' +
  '`.object(…)`; each of those also off a local bound once to `ctx` itself (`const c = ctx; c.log.info(…)`). ' +
  'It does not parse or run the body: the runtime save door may load no parser. A call spelled ' +
  'another way is not found, which leaves the author where the sandbox would.';

const ACTION_BODY_CAPABILITY_UNDECLARED_EXPLANATION: RuleExplanation = {
  rule: 'action-body-capability-undeclared',
  covers: 'the grant an action body\'s other gated calls need',
  paragraphs: [
    'A script action body runs in the QuickJS sandbox with only the capabilities its `body.capabilities` ' +
      'lists (none by default). ' + BODY_GATES_PARAGRAPH + ' The action answers that refusal every time it ' +
      'reaches the call. A write without `api.write` has its own id, `action-body-write-capability-undeclared`.',
    BODY_GATES_READING,
    'To fix it, add the token the message names to the action\'s `body.capabilities` (Studio\'s action ' +
      'inspector draws the list), or remove the call. An action body the build lowered from an inline ' +
      '`target` function is judged the same way: its grant is the one the build inferred from its calls.',
  ],
};

const HOOK_BODY_CAPABILITY_UNDECLARED_EXPLANATION: RuleExplanation = {
  rule: 'hook-body-capability-undeclared',
  covers: 'the grant a hook body\'s gated calls need',
  paragraphs: [
    'A hook body runs in the same QuickJS sandbox as an action body, with only the capabilities its ' +
      '`body.capabilities` lists (none by default). ' + BODY_GATES_PARAGRAPH + ' A hook body also has ' +
      '`ctx.title(FIELD)`, which reads the related record and needs `api.read`; `ctx.title()` with no argument ' +
      'needs no token. Under the hook\'s default `onError: \'abort\'` the refusal aborts the write that ran it.',
    BODY_GATES_READING,
    'To fix it, add the token the message names to the hook\'s `body.capabilities`, or remove the call. A hook ' +
      'body is never granted `email.send`, because a message cannot be taken back if the write that runs the ' +
      'hook rolls back: remove the `ctx.email.send` call and send the mail from an action, a job or a flow. ' +
      'A hook body the build lowered from an inline `handler` is judged the same way: its grant is the one the ' +
      'build inferred from its calls.',
  ],
};

const SEED_RECORD_UNKNOWN_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'seed-record-unknown-field',
  covers: 'which keys a seed record may carry',
  paragraphs: [
    'The seed load writes each record through the engine\'s insert, keys as authored. The insert door ' +
      'refuses a key the object does not declare, and the load runs in partial mode, so that record is ' +
      'dropped while the rest land: the build and the publish read as passed, and the first sign is a ' +
      '`[Seeder] … dropped record(s)` line at boot.',
    'A key is accepted when the engine\'s door accepts it: a field of the object as served (fields an ' +
      'object extension adds count), a system column the platform injects on that object (the owner, ' +
      'tenant and audit columns, unless the object opts out), or one of the columns every table carries ' +
      '(`id`, `created_at`, `updated_at`). A seed `columns` key that names none of them is refused too: ' +
      'its policy governs nothing, and the column it was meant for keeps the `always` default. A dataset ' +
      'whose object is not known, or whose object has no field map, is not judged.',
    'To fix it, spell the key as the field it means, declare the field on the object, or remove the ' +
      'key. `defineSeed` refuses such a key when it runs; this rule asks the same of a plain ' +
      '`data: [{ object, records }]` entry and of a seed saved at the runtime save door.',
  ],
};

const LIST_VIEW_KANBAN_GROUP_FIELD_UNCATEGORICAL_EXPLANATION: RuleExplanation = {
  rule: 'list-view-kanban-group-field-uncategorical',
  covers: 'which fields a kanban board can draw its lanes from',
  paragraphs: [
    'A kanban board draws its lanes from the options of the field named by `groupByField`. A field with no ' +
      'options gets lanes from the values on the cards the board has loaded instead: a lookup gets one lane ' +
      'per record it names, a boolean gets two. For a text, number or date field that means one lane per ' +
      'distinct value, often one per card, no lane for a value no loaded card holds (so no card can be ' +
      'dragged there), and no lanes at all while the list is empty. A multi-valued field (`multiselect`, ' +
      '`checkboxes`, `tags`, or a `multiple` select or reference) puts a card holding several values in one ' +
      'lane named by all of them together.',
    'A warning: every card still renders and a drag still writes the lane\'s value, so the board groups, but ' +
      'not into lanes anyone chose. Judged on a list view whose `type` is `kanban`, against the group field\'s ' +
      'declaration. Not judged: a dotted `groupByField`, one that names no field (`list-view-field-unknown`), ' +
      'and a field whose type is not readable.',
    'To fix it, group the board by a single-valued `select` field (one lane per option), a boolean or a ' +
      'lookup; or show the field in a grid instead of board lanes. A stored, single-valued field (text, ' +
      'number, date) can be a grid grouping. A multi-valued field, a JSON-stored field (`json`, `address`, ' +
      '`composite` and the like) or a `formula` field can only be a grid column: the engine refuses to group ' +
      'a list by one (`400 INVALID_FIELD`), so a grid grouping on it opens on an error.',
  ],
};

const LIST_VIEW_FILTER_FIELD_VIRTUAL_EXPLANATION: RuleExplanation = {
  rule: 'list-view-filter-field-virtual',
  covers: 'why a list view cannot filter on a formula field',
  paragraphs: [
    'A `formula` field is computed when a record is read and has no stored column. The engine therefore ' +
      'refuses every query whose filter names one (`400 INVALID_FIELD`), rather than answering with no ' +
      'records in both directions. A list view whose own `filter`, or a `userFilters.tabs[]` preset, keys on ' +
      'a formula sends that query on every open: the view shows the error and no records.',
    'An error, so the publish is refused and `os validate` and `os build` fail. Judged at an undotted filter ' +
      'key that resolves on the bound object; a dotted key whose head is a formula is `list-view-field-dotted`. ' +
      'The filter bar\'s field list (`userFilters.fields`) is not judged: it offers a field, it does not filter.',
    'To fix it, filter on the stored fields the formula reads, or keep the value in a stored field written ' +
      'when its sources change and filter on that; or remove the condition.',
  ],
};

const DASHBOARD_WITHOUT_WIDGETS_EXPLANATION: RuleExplanation = {
  rule: 'dashboard-without-widgets',
  covers: 'why a dashboard needs a widget',
  paragraphs: [
    'A dashboard with `widgets: []` parses and publishes, and opens on its header over an empty canvas: the ' +
      'renderer draws no empty state for it, so a user reaching it from navigation sees nothing and is told ' +
      'nothing.',
    'A warning at every door (`os validate`, `os lint`, `os build` and the runtime publish door): the shape ' +
      'breaks no request, and the platform\'s own create steps write `widgets: []` and fill it afterwards ' +
      '(Studio, the spec\'s dashboard create seed, and `os generate dashboard`).',
    'To fix it, add a widget bound to a dataset, or remove the dashboard and any navigation entry that ' +
      'opens it.',
  ],
};

const APP_NAVIGATION_EMPTY_EXPLANATION: RuleExplanation = {
  rule: 'app-navigation-empty',
  covers: 'why an app needs a navigation entry',
  paragraphs: [
    'The console opens an app on its first navigation entry. An app with no entry, in `navigation` or in any ' +
      '`areas[].navigation` (a `separator`, or a `group` with nothing under it, counts as nothing), opens on ' +
      'the "no access" empty state, for every member and for its author.',
    'A warning: Studio may save a new app before its first entry, and another package may contribute the ' +
      'entries (`navigationContributions`). Contributions this stack makes into the app are counted. Runs on ' +
      'the runtime `app` door as on `os validate`, `os lint` and `os build`.',
    'To fix it, add an entry that opens an object, a page, a dashboard or a report, or remove the app.',
  ],
};

const OBJECT_UNREACHABLE_FROM_NAVIGATION_EXPLANATION: RuleExplanation = {
  rule: 'object-unreachable-from-navigation',
  covers: 'when an object is reachable from the app shell',
  paragraphs: [
    'An object is reachable when some app\'s navigation, or navigation the stack contributes into another ' +
      'package\'s app, names it in a `type: \'object\'` entry. The finding says only that no navigation ' +
      'entry opens the object\'s list; it does not say no user can reach a record some other way.',
    'A warning, on `os validate`, `os lint` and `os build` only: the verdict reads every app and object of ' +
      'the stack, which the runtime door\'s per-write snapshot does not carry. Not judged: a stack with no ' +
      'app and no contributed navigation; an object with a `master_detail` field, or one another object ' +
      'names in `relatedLists` (it shows on its parent\'s record page); an object a page names when a ' +
      '`type: \'page\'` entry opens that page; and an object whose `enable.apiEnabled` is `false`.',
    'To fix it, add a `type: \'object\'` entry for it to an app\'s navigation, or name it in its parent ' +
      'object\'s `relatedLists`.',
  ],
};

const OBJECT_WITHOUT_VIEW_EXPLANATION: RuleExplanation = {
  rule: 'object-without-view',
  covers: 'what an object opened from navigation shows with no view',
  paragraphs: [
    'An object a navigation entry opens as a list (an entry with no `recordId`), with no `listViews` entry ' +
      'and no `views` item bound to it, ' +
      'opens on an "All records" tab the console builds itself: the name field followed by `highlightFields`, ' +
      'or by the first five fields in declared order, with no filter, sort or grouping and no other tab.',
    'A warning, on `os validate`, `os lint` and `os build` only, for the reason `object-unreachable-from-' +
      'navigation` gives. Judged only for objects navigation opens, the one place that list is shown.',
    'To fix it, declare the list users should see: a `listViews` entry on the object, or a `views` entry ' +
      'bound to it.',
  ],
};

/** Shared by the hook and job compile rules: the two bodies run in one wrapper. */
const CTX_BODY_COMPILE: readonly string[] = [
  'The rule compiles the body inside the same expression the runtime builds, from the same function, ' +
    'with this host\'s JavaScript engine and without running it, and reads the failure the way ' +
    '`action-body-does-not-compile` does: a regular-expression pattern Node 22 refuses as a duplicate ' +
    'named capture group, a modifier group or a Unicode property name only QuickJS knows ' +
    '(`IDS_Unary_Operator`, `Modifier_Combining_Mark`, `Katakana_Or_Hiragana`) is a warning, because the ' +
    'runtime\'s QuickJS runs it; ' +
    'every other compile failure, every other pattern failure and a literal that never closes or whose ' +
    'flags are not a flag set included, is refused. Syntax the host accepts and QuickJS does not is not ' +
    'caught here; at run time such a body fails with a sentence that names it and the compile error.',
];

const HOOK_BODY_DOES_NOT_COMPILE_EXPLANATION: RuleExplanation = {
  rule: 'hook-body-does-not-compile',
  covers: 'the wrapper a hook body is compiled in',
  paragraphs: [
    'A hook body is not a script of its own. The runtime pastes `body.source` into the body of ' +
      '`(async (ctx) => { … })` and calls it with the hook\'s context, so the statements share a scope with ' +
      'a parameter the author never wrote. A source that is valid on its own can fail to compile there, and ' +
      'then every run of the hook fails before any statement runs.',
    'The common cases are declaring the parameter again (`const ctx = …`, `let ctx`), declaring any name ' +
      'twice with `let` / `const`, and grammar errors. Use `ctx` as it is, or give the local another name ' +
      '(`const input = ctx.input || {}`).',
    ...CTX_BODY_COMPILE,
    'The parse check on the same body (`hook-body-source-unparseable`) uses a parser, which reports no ' +
      'redeclaration and no other early error, so it passes most bodies this rule refuses.',
  ],
};

const JOB_BODY_DOES_NOT_COMPILE_EXPLANATION: RuleExplanation = {
  rule: 'job-body-does-not-compile',
  covers: 'the wrapper a job body is compiled in',
  paragraphs: [
    'A job body runs in the hook\'s wrapper, `(async (ctx) => { … })`: a job has no input to hand in, so ' +
      '`ctx` is its whole surface. A source that is valid on its own can fail to compile there, and then ' +
      'every scheduled run of the job fails before any statement runs.',
    'The common cases are declaring the parameter again (`const ctx = …`, `let ctx`), declaring any name ' +
      'twice with `let` / `const`, and grammar errors. Use `ctx` as it is, or give the local another name ' +
      '(`const api = ctx.api`).',
    ...CTX_BODY_COMPILE,
  ],
};

const ACTION_BODY_WRITE_UNPROVISIONED_ANCHOR_EXPLANATION: RuleExplanation = {
  rule: 'action-body-write-unprovisioned-anchor',
  covers: 'why a write to an unprovisioned anchor never lands',
  paragraphs: [
    ...UNPROVISIONED_ANCHOR_WRITE,
    'On an action body only the `ctx.api.object(NAME)` write is judged: an action\'s `ctx.input` is its ' +
      'params bag, not a record, and its `ctx.record` is a snapshot the runtime never writes back ' +
      '(`action-record-write-discarded`).',
    UNPROVISIONED_ANCHOR_REMEDY,
  ],
};

const FLOW_NODE_WRITE_UNKNOWN_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'flow-node-write-unknown-field',
  covers: 'why an undeclared field write is refused',
  paragraphs: [
    'A `create_record` or `update_record` node hands its `fields` map to the data engine directly — the ' +
      'flow executor calls the engine\'s insert or update, not the metadata API — so the map arrives as an ' +
      'ordinary caller payload.',
    DECLARED_FIELD_DOOR,
    'The node folds the refusal into a step failure, so the run fails. On `create_record` the row is ' +
      'never created at all, so every later node that expected the new record\'s id is working from a ' +
      'record that does not exist.',
    'This rule gates where the hook and action body rules advise: nothing here is parsed — the key and ' +
      'the object name are both literal metadata — so a finding is a certainty. Not judged: a templated ' +
      'object name (resolved from flow variables at run time), a non-literal `fields` map, a dotted key ' +
      '(a nested path the document drivers forward verbatim) and an object another package declares. ' +
      '`runAs` is not consulted: no run identity conjures a column.',
  ],
};

const FLOW_NODE_WRITE_UNPROVISIONED_ANCHOR_EXPLANATION: RuleExplanation = {
  rule: 'flow-node-write-unprovisioned-anchor',
  covers: 'why a write to an unprovisioned anchor never lands',
  paragraphs: [
    ...UNPROVISIONED_ANCHOR_WRITE,
    'On a flow the `fields` map of a `create_record` or `update_record` node is judged against the ' +
      'node\'s literal object name. This finding is a warning where the node\'s undeclared-field finding ' +
      'is an error: that one is a certainty about this stack, this one is a claim about a remote schema ' +
      'the build cannot see.',
    UNPROVISIONED_ANCHOR_REMEDY,
  ],
};

const FLOW_UPDATE_READONLY_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'flow-update-readonly-field',
  covers: 'why a readonly field write is silently dropped',
  paragraphs: [
    FLOW_FIELDS_CALLER_PAYLOAD,
    READONLY_STATIC_STRIP,
    'A `runAs: \'system\'` flow bypasses the static strip and legitimately maintains readonly fields ' +
      '(users cannot edit them, automation does), so it is never reported here; the same flow is still ' +
      'judged for `readonlyWhen` fields, whose lock elevation does not waive. A `create_record` on a ' +
      'platform-internal object (an engine-owned, append-only or better-auth bucket, or a `sys_` name) ' +
      'is not judged: the engine runs no create-side strip there. The rule gates because a literal ' +
      'field name against a declared `readonly: true` is a certain no-op.',
    'So if automation is meant to maintain the field, declare the flow `runAs: \'system\'`; otherwise ' +
      'remove the field from the node. Seeding a readonly column at create time is a SYSTEM act, so a ' +
      '`create_record` has a third route: stamp the value in a `beforeInsert` hook on the object, because a ' +
      'hook-assigned key is the hook\'s write, not a caller-supplied one, and survives the strip.',
    'Elevation has one limit where a person starts the flow. A button, an action, an endpoint or the ' +
      'trigger route does not let a user start an `autolaunched`, `record_change` or `schedule` flow ' +
      'declared `runAs: \'system\'`: it answers 403 `PERMISSION_DENIED`, because those types start on ' +
      'their own trigger or from a parent flow\'s `subflow` node. So for a flow a user starts from a ' +
      'button, the elevated routes are a `screen` or `api` flow declared `runAs: \'system\'` (it admits ' +
      'whoever holds the capabilities its `requiredPermissions` names), or a user-run flow whose ' +
      '`subflow` node calls the elevated flow, which then writes as the system.',
  ],
};

const FLOW_UPDATE_READONLY_WHEN_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'flow-update-readonly-when-field',
  covers: 'why a readonlyWhen field write may not land',
  paragraphs: [
    FLOW_FIELDS_CALLER_PAYLOAD,
    ...READONLY_WHEN_STRIP,
    'So a `runAs: \'system\'` flow is judged here like any other, and the verdict names the run ' +
      'identity it was judged under. Only `update_record` is judged.',
    'To fix it, derive the value in a `beforeUpdate` hook on the record\'s own object, or make sure the ' +
      'node only targets records whose `readonlyWhen` predicate is FALSE; otherwise remove the field from ' +
      'the `update_record` node. The warning never blocks a build.',
  ],
};

const FLOW_UPDATE_SUMMARY_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'flow-update-summary-field',
  covers: 'why a roll-up summary field write is dropped',
  paragraphs: [
    FLOW_FIELDS_CALLER_PAYLOAD,
    'A roll-up `summary` field is computed by the engine from its child records, so the engine treats it ' +
      'as `readonly: true` on create and on update whether or not the field declares it. A value a ' +
      'non-system write sends for it is dropped, the rest of the write lands, the step still reports ' +
      'success and the drop is reported as `readonly`; under `strictReadonlyWrites` the whole write is ' +
      'refused. A created record starts the column as if no child record existed: `0` for `count` and ' +
      '`sum`, empty for `min`, `max` and `avg`.',
    'Reported as a warning, so it never blocks a build. A roll-up that declares `readonly: true` is ' +
      'reported as `flow-update-readonly-field` instead, which does. A `runAs: \'system\'` flow writes the ' +
      'column and is not reported, and neither is a create on a platform object, which the create-side ' +
      'strip does not judge.',
    'To fix it, remove the field from the node: the engine recomputes the value whenever a child record ' +
      'is created, changed or deleted. To change what it adds up, change the child records or the ' +
      'roll-up\'s `summaryOperations`.',
  ],
};

const HOOK_API_UPDATE_READONLY_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'hook-api-update-readonly-field',
  covers: 'why a readonly field write is silently dropped',
  paragraphs: [
    HOOK_API_CALLER_PAYLOAD,
    READONLY_STATIC_STRIP,
    'Never reported, because it never reaches the strip: a hook that declares `runAs: \'system\'` (its ' +
      '`ctx.api` gets a system context, so the write lands and the triggering user is still stamped on ' +
      'the record), and a `ctx.input.NAME = …` stamp in the record\'s own `beforeInsert` / `beforeUpdate` ' +
      'hook, a server value rather than a caller\'s, which survives the strip. The rule keys on the write ' +
      'channel, not the field, so that correct stamp is never touched. `ctx.api.sudo()` is no way out ' +
      'from a body: `sudo()` lives on the in-process scoped context and is not marshalled into the ' +
      'sandbox, so calling it is a TypeError at run time.',
    'Seeding a readonly column at create time is a SYSTEM act, so the two routes are the remedy whichever ' +
      'verb the body calls: `runAs: \'system\'` on this hook, or the own-hook stamp — on an update the ' +
      'recommended shape, since a value automation maintains belongs on the record\'s own hook. Otherwise drop ' +
      'the field from the payload, or drop `readonly: true` from the field.',
    'The rule gates because both halves are declared in this stack: the field\'s `readonly` and the ' +
      'body\'s literal `ctx.api` write. `id` in an update payload is the write\'s address, not a field ' +
      'write, and is not judged; a body that does not parse is skipped, and its ' +
      '`hook-body-source-unparseable` finding describes the problem.',
  ],
};

const HOOK_API_UPDATE_READONLY_WHEN_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'hook-api-update-readonly-when-field',
  covers: 'why a readonlyWhen field write may not land',
  paragraphs: [
    HOOK_API_CALLER_PAYLOAD,
    ...READONLY_WHEN_STRIP,
    'Neither `runAs: \'system\'` nor `ctx.api.sudo()` helps: a system context does not waive the ' +
      'conditional lock, and `sudo()` is not marshalled into the sandbox in any case (calling it from a ' +
      'body is a TypeError at run time).',
    'So derive the value in a `beforeUpdate` hook on the record\'s own object, or make sure the call only ' +
      'targets records whose `readonlyWhen` predicate is FALSE; otherwise drop the field from the ' +
      'payload. The warning never blocks a build.',
  ],
};

const ACTION_API_UPDATE_READONLY_WHEN_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'action-api-update-readonly-when-field',
  covers: 'why a readonlyWhen field write may not land',
  paragraphs: [
    'An action body\'s `ctx.api` runs elevated by design, in a system context. That exempts its writes ' +
      'from the STATIC `readonly` strip — a `readonly: true` field written there lands, so this surface ' +
      'has no static-readonly rule — but NOT from the conditional one.',
    ...READONLY_WHEN_STRIP,
    'Only `ctx.api.object(NAME).update / updateById(…)` is judged. `ctx.record` is not a write surface ' +
      '(`action-record-write-discarded` owns that shape), and `id` in an update payload is the write\'s ' +
      'address, not a field write.',
    'Elevation is no way out here: the body already runs system-elevated and the lock still applies, so ' +
      '`ctx.api.sudo()` changes nothing. So derive the value in a `beforeUpdate` hook on the record\'s own ' +
      'object, or make sure the call only targets records whose `readonlyWhen` predicate is FALSE; ' +
      'otherwise drop the field from the payload. The warning never blocks a build.',
  ],
};

// ── Row-level security and sharing rules (the two enforceability rules) ─────
// Two security surfaces are compiled to a row filter rather than interpreted:
// an RLS policy's `using` / `check` (`validate-rls-predicate-enforceability.ts`)
// and a declared sharing rule's `condition`
// (`validate-sharing-rule-enforceability.ts`). Both rules ask the runtime's own
// compiler whether a predicate lowers, and both judge a lowered field-to-field
// comparison by the declared field map, so the reasoning they share is written
// ONCE below and every entry it explains references it. The rule files share
// their verdict clauses the same way.

/** How the runtime treats an RLS predicate it cannot compile — every id that drops a policy. */
const RLS_UNCOMPILABLE_DROP =
  '`RLSCompiler` compiles every RLS predicate to a row filter at request time and DROPS a policy whose ' +
  'predicate it cannot compile. One WARN line — "has an uncompilable predicate … and was DROPPED (no ' +
  'enforcement)" — is the only signal, and nothing else reports it at authoring time. The runtime fails ' +
  'CLOSED, which is why such a policy is survivable; it reads as an authorization and behaves as a refusal.';

/**
 * What a dropped `using` does, for both sources a policy has: a permission
 * set's `rowLevelSecurity[]` and an object's `defaultRowScope` (#24452), which
 * the security plugin's row-policy collection applies alone, only when the
 * held sets carry no row policy for the object and operation. The INSERT
 * half: the ADR-0058 D4 write check takes its set from `writeCheckPolicies`,
 * so when no applicable policy for the insert declares a `check`, every
 * applicable policy's `using` is compiled as its check. Measured through the real `SecurityPlugin` on an `insert` and an
 * `all` policy, for all three kinds of drop (an unlowerable shape, an
 * unresolved `current_user.*`, an undeclared column): with nothing else
 * compiling in that set, every single-record insert is refused (403); with
 * another applicable policy's `using` compiling, that one alone decides; with a
 * declared `check` beside it, the declared check alone decides.
 */
const RLS_DROPPED_USING =
  'A dropped `using`: when it is the only applicable policy for that object and operation, `compileFilter` ' +
  'returns the `RLS_DENY_FILTER` sentinel instead, which is AND-ed onto the where clause, so every select / ' +
  'update / delete on the object matches ZERO rows and the object disappears for every holder of the ' +
  'permission set that carries the policy. An object\'s `defaultRowScope` is applied only when the caller\'s ' +
  'permission sets carry no row policy for that object and operation, so it is always the only applicable ' +
  'policy: a dropped default makes the object disappear for every caller it applies to, and a caller whose ' +
  'permission set carries its own row policy for the object is not affected. When other policies also apply, ' +
  'which only a permission set\'s policy can meet, this one just vanishes from the OR and grants none of the ' +
  'access it appears to. ' +
  'On an `insert` or `all` policy the same `using` is also the single-record INSERT check ' +
  'whenever no applicable policy for the insert declares a `check` (ADR-0058 D4): when nothing else in that set ' +
  'compiles, every single-record insert it governs fails with `PermissionDeniedError`; when another policy\'s ' +
  '`using` compiles, that one alone decides the insert.';

/**
 * What a dropped `check` does. The write check OR-combines the declared checks
 * of all the applicable policies for the operation, so a dropped `check` is a
 * blanket refusal only when no other declared `check` in that set compiles
 * (measured: beside a compiling declared `check`, that one alone decided;
 * beside a USING-only sibling, every single-record insert was refused, because
 * a USING-only sibling takes no part once any policy declares a `check`).
 */
const RLS_DROPPED_CHECK =
  'A dropped `check`: on the ADR-0058 D4 write path it leaves the post-image `check` as the `RLS_DENY_FILTER` ' +
  'sentinel, which no record can satisfy, so every single-record insert and by-id update the policy governs ' +
  'fails with `PermissionDeniedError`: the policy reads as a write rule and behaves as a blanket refusal. That ' +
  'holds when no other applicable policy for the operation declares a `check` that compiles; when one does, ' +
  'that `check` alone decides and this one contributes nothing.';

/** A comparison with a column that holds a list or an object — both rules' list-holding arm. */
const LIST_HOLDING_COMPARISON =
  'A column that holds a list or an object — one declared with a structured JSON type such as `json` or ' +
  '`address`, or a multi-value field such as `multiselect`, `tags` or a lookup flagged `multiple: true` — is ' +
  'not one comparable value, on either side of a field-to-field comparison, so the platform refuses the ' +
  'comparison instead of evaluating it. The compiler accepts it, because it knows the predicate\'s text and not ' +
  'the object\'s field types; the rule judges it by the declared type, as driver-sql does.';

/** A comparison across comparison classes — both rules' cross-class arm. */
const CROSS_CLASS_COMPARISON =
  'Two columns are compared only within one comparison class — the class decides how their stored values ' +
  'order and equal, and across classes SQL and the in-memory evaluator answer differently — and a file field ' +
  'or a formula field has no class at all: no row filter can compare a file field with another column, and a ' +
  'formula field has no stored column a row filter can read. So the platform defines no comparison between ' +
  'such columns. The classification is the spec\'s (`crossFieldComparisonVerdict`), the one driver-sql applies.';

/**
 * The comparison classes with the declared types each holds — both rules'
 * cross-class arm, which used to print this listing on its `fix:` line.
 * `validate-rls-predicate-enforceability.test.ts` holds it to
 * `CROSS_FIELD_CLASS_LISTING`, which the rule reads off the spec's class table.
 */
const CROSS_CLASS_LISTING =
  'Compare a field only with a field of the same comparison class: a number only with a number (`number`, ' +
  '`currency`, `percent`, `rating`, `slider`, `progress`, `summary`); text only with text (`text`, `textarea`, ' +
  '`email`, `url`, `phone`, `password`, `secret`, `markdown`, `html`, `richtext`, `code`, `color`, `signature`, ' +
  '`qrcode`, `autonumber`, `select`, `radio`, `lookup`, `master_detail`, `user`, `tree`); a boolean only with a ' +
  'boolean (`boolean`, `toggle`); a date only with a date (`date`); a datetime only with a datetime ' +
  '(`datetime`); a time of day only with a time of day (`time`). A file field and a formula field cannot be ' +
  'compared with another column at all. If the two columns do hold comparable values, one of them is declared ' +
  'with the wrong type: fix the declaration, not the predicate.';

const RLS_PREDICATE_UNPARSEABLE_EXPLANATION: RuleExplanation = {
  rule: 'rls-predicate-unparseable',
  covers: 'why a predicate that does not parse is dropped',
  paragraphs: [
    'An RLS predicate is CEL (ADR-0058 D1). Before parsing, a legacy SQL bridge rewrites the historic subset ' +
      'it covers — a bare `=` to `==` and `IN` to `in`, never inside a quoted literal — and everything else must ' +
      'already be CEL: SQL `AND` / `OR` / `LIKE`, a subquery or a stray operator does not parse.',
    'So combine with `&&` / `||` rather than SQL `AND` / `OR`, negate with `!`, and use `startsWith` / ' +
      '`endsWith` / `contains` rather than `LIKE`. A subquery has no CEL spelling at all: RLS cannot join ' +
      '(ADR-0055), so pre-resolve the set into a membership key the runtime exposes ' +
      '(`FIELD in current_user.KEY`, ADR-0105 D11) or denormalise the value onto this object.',
    RLS_UNCOMPILABLE_DROP,
    RLS_DROPPED_USING,
    RLS_DROPPED_CHECK,
    'A predicate that is flawless CEL but too large for a platform parse bound is `rls-predicate-over-budget` ' +
      'instead: the runtime refuses both the same way, and the fix differs.',
  ],
};

const RLS_PREDICATE_OVER_BUDGET_EXPLANATION: RuleExplanation = {
  rule: 'rls-predicate-over-budget',
  covers: 'why an oversized predicate is dropped',
  paragraphs: [
    'The compiler parses a predicate under the platform\'s CEL bounds (`maxAstNodes` 256, `maxDepth` 32, ' +
      '`maxListElements` 64 and the rest) and refuses one that overruns a bound exactly as it refuses a syntax ' +
      'error — on purpose, because the runtime\'s only decision is whether to drop the policy. This rule tells ' +
      'the two apart because the fix differs: there is no syntax or dialect error to correct, so the predicate ' +
      'must get smaller. The finding names the bound and its value; its `path` locates the predicate.',
    'So make it smaller, or move the work off the predicate. (1) Collapse a long `field == a || field == b || …` ' +
      'chain into a single `field in [a, b, …]`, which is far fewer AST nodes (`maxListElements` is 64, so a very ' +
      'large set needs option 2). (2) Pre-resolve the set into a membership key the runtime exposes and test ' +
      '`field in current_user.<key>` (ADR-0105 D11) — one comparison whatever the set size. (3) Denormalise a ' +
      'repeated sub-expression onto this object as a formula/rollup field and test that single column. (4) Split ' +
      'a TOP-LEVEL `||` across several `rowLevelSecurity` policies: applicable policies are OR-ed, so that is ' +
      'equivalent — but never split a top-level `&&` this way, which would WIDEN access rather than preserve it. ' +
      'Logic genuinely this large is not a row filter: move it to a hook or action body ' +
      '(`ScriptBody { language: \'js\' }`, the L2 sandboxed surface).',
    RLS_UNCOMPILABLE_DROP,
    RLS_DROPPED_USING,
    RLS_DROPPED_CHECK,
  ],
};

const RLS_PREDICATE_UNENFORCEABLE_EXPLANATION: RuleExplanation = {
  rule: 'rls-predicate-unenforceable',
  covers: 'what a predicate the runtime cannot enforce does',
  paragraphs: [
    'An RLS predicate is compiled to a row filter (ADR-0056 D4), so only the pushdown subset lowers. A ' +
      'function call (`size(…)`, `has(…)`), arithmetic, a ternary, a related-record path, a list literal under ' +
      '`==` / `!=` or the bare `current_user` root used as a value is outside it, and the compiler refuses it. ' +
      'The finding quotes the verdict half of the compiler\'s own refusal. It judges both places a row policy ' +
      'is declared, which the runtime compiles alike: a permission set\'s `rowLevelSecurity` entry and an ' +
      'object\'s `defaultRowScope`, whose `path` starts at `objects[N].defaultRowScope`. It judges a ' +
      'membership key\'s `filter` the same way (`objects[N].membershipKeys.KEY.filter`), with the declaring ' +
      'object as its target: see `os explain rls-predicate-membership-key-target` for what a membership key is.',
    'The lowerable subset is: `==` `!=` `>` `<` `>=` `<=`, `in`, `&&` `||` `!`, `== null` / `!= null`, and the ' +
      'string methods `startsWith` / `endsWith` / `contains` — over SINGLE-column field paths (ADR-0058 D2), ' +
      'compared against a literal or a `current_user.*` value. Three traps in particular: (1) a function call — ' +
      '`size(record.tags) > 0`, `has(record.x)` — is correct in an object VALIDATION rule, which is INTERPRETED, ' +
      'and wrong here, where the predicate is COMPILED to a filter; write the null test as `field != null`. ' +
      '(2) A related-record path (`record.account.region`) is a join, which the compiler refuses by design ' +
      '(ADR-0055) — denormalise the value onto this object (a formula/rollup field) and test that column. ' +
      '(3) Arithmetic on a column (`amount * 2 > 100`) never lowers — precompute it into a field, or compare the ' +
      'column against the literal directly.',
    RLS_UNCOMPILABLE_DROP,
    // The two key lists are held equal to the rule's per-key probe types by the rule's test.
    'A predicate can pass that shape check and still be refused for the TYPE of the value a `current_user` ' +
      'reference holds on every request. The kernel resolves the membership sets `accessible_org_ids`, ' +
      '`org_user_ids`, `positions` and `queues` as LISTS and `email`, `id` and ' +
      '`organization_id` as one value each, and `current_user` alone is the whole caller context object. A ' +
      'list under `==` / `!=` or handed to a string method, one value on the right of `in`, or the whole ' +
      'context object where one value or one set belongs is refused on EVERY request, so `RLSCompiler` drops ' +
      'the policy on every request. The ' +
      'shape check passes, so the "uncompilable predicate" WARN is never logged; the only signal is a ' +
      'per-request "DENY (fail closed)" WARN, emitted only when nothing else applicable compiles. A refusal that ' +
      'depends on WHICH caller asks — a constant comparison such as `current_user.email == \'ops@acme.com\'` — is ' +
      'not reported: no single probe can stand for every request.',
    'Each holding breaks one rule. `==` / `!=` compare ONE value and a string method takes ONE string, so a ' +
      'membership set is tested with `in` — "one of these" is `x in set`, "none of these" is `!(x in set)`. `in` ' +
      'tests membership in a SET, so one value is compared with `==` / `!=`. And `current_user` is the caller ' +
      'context, not a value: name the key that holds what you mean. The `fix:` line rewrites the first site the ' +
      'fault lands on and counts the rest; every site admits the same rewrite. A site also admits a second one: a ' +
      'string method can be passed ONE of the one-value keys above instead of a set, and a set is named by one of ' +
      'the membership keys above, or by an app-staged §7.3.1 set (`field in current_user.<key>`).',
    'The same per-request drop, with the same signal, follows a lowered comparand the platform\'s shared filter ' +
      'check refuses — a `null` list member or a `null` ordering bound, which no two backends agree on: ' +
      '`RLSCompiler` runs that check on every compiled policy filter before any backend sees it.',
    '`null` has no place inside a list or opposite an ordering operator — the platform refuses both in every ' +
      'filter it is sent, because no two backends agree on what they match. Test for no value with `== null` and ' +
      'for a value with `!= null`. A list that keeps other members either keeps matching a missing value ' +
      '(`(field in [...] || field == null)`, the `fix:` line\'s rewrite) or drops the `null` member; an ordering ' +
      'bound of `null` becomes `!= null` (has a value) or `== null` (has none), or a real bound.',
    RLS_DROPPED_USING,
    RLS_DROPPED_CHECK,
    LIST_HOLDING_COMPARISON,
    'A row filter compares one value with one value, so it cannot test membership in a list another column ' +
      'holds: compare with a single-valued column, or with a literal or a `current_user` value — "one of these ' +
      'values" is `record.status in [\'open\', \'pending\']` or `record.owner in current_user.org_user_ids` — or ' +
      'move the condition into a validation rule or a hook.',
    CROSS_CLASS_COMPARISON,
    CROSS_CLASS_LISTING,
    'To keep the rule without a second column, compare with a literal or a `current_user` value, test a file ' +
      'field with `!= null`, or store the value you mean in a field of the right type and compare that — or move ' +
      'the condition into a validation rule or a hook.',
    'Such a comparison is not dropped; it is refused where it runs. On a `using`, every read the policy scopes ' +
      'is refused on the SQL drivers (`INVALID_FILTER` / 400: driver-sql refuses the comparison by the columns\' ' +
      'declared types), and every by-id update or delete it scopes fails closed (`PERMISSION_DENIED` / 403). On ' +
      'a `check` — and on the `using` of an `insert`, `update` or `all` policy whenever no applicable policy for ' +
      'that operation declares a `check` (ADR-0058 D4), where the `using` is the write check — the in-process ' +
      'write check refuses the comparison too (`INVALID_FILTER` / 400) and stores nothing: against a list-holding ' +
      'column every single-record insert and by-id update whose record holds a list or an object there, across ' +
      'two classes every insert or update it judges.',
    'Last, the `using` of a `select` or `all` policy — the object\'s row-level READ SCOPE — is judged by the ' +
      'engine\'s own filter admission, which reads what the object\'s fields ARE: a text operator aimed at a ' +
      'number field, a date field compared with a value its storage cannot read, a filter on a formula field or ' +
      'a `{placeholder}` string (judged with no caller, so it never resolves) is refused there. The finding ' +
      'quotes the engine\'s verdict with its code and status. The analytics face hands the read scope to this ' +
      'same admission before it runs a query, so every analytics query over the object that this policy scopes ' +
      'is refused. Each clause earns one finding: the engine judges only a clause every earlier check left clean.',
    'What the engine refuses, it refuses for a reason the `fix:` line names in one line: a text operator ' +
      '(`startsWith` / `endsWith` / `contains`) runs only on a field that holds a string, and a date or datetime ' +
      'field only against a value its storage can read. A `{…}` placeholder is saved-filter syntax, and an RLS ' +
      'predicate does not use it: the predicate is CEL, and the caller\'s values are the `current_user` keys ' +
      '(accessible_org_ids, email, id, org_user_ids, organization_id, positions, queues).',
  ],
};

// This text was rewritten once, and why it was wrong is worth keeping: it said
// the field half had TWO directions — fail-closed in the leading position
// `extractTargetField` recognises, fail-OPEN everywhere else — and credited the
// WRITE leg's fail-closed to that same safety net. The runtime now judges
// column existence on the COMPILED predicate, inside `RLSCompiler.compileFilter`,
// which the read layer and the ADR-0058 D4 write gate both pass through, so a
// miss fails CLOSED everywhere, on both clauses; and `computeWriteCheckFilter`
// never had an `extractTargetField` net — which is why a negated `check` miss
// PERMITTED the write until the compiler-side guard landed.
const RLS_PREDICATE_UNKNOWN_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'rls-predicate-unknown-field',
  covers: 'what a policy naming a missing column does',
  paragraphs: [
    'The predicate lowers, but a column it names is not declared on the policy\'s object — most often what a ' +
      'column RENAME leaves behind. `RLSCompiler` judges column existence on the COMPILED predicate, so the ' +
      'position and the polarity it is written in make no difference: a leading `field ==`, a negation ' +
      '(`field != x`, `!(field == x)`, `!(field in [...])`) and any arm after the first all lower to the same ' +
      'tree and all DROP the policy at request time, with one WARN line as the only signal.',
    RLS_DROPPED_USING,
    'The object then disappears not because its readers were denied, but because the narrowing they were ' +
      'granted names a column that is not there.',
    RLS_DROPPED_CHECK,
    'On a runtime older than that compiled-predicate guard a `check` miss failed OPEN rather than closed: the ' +
      'write path had no field-existence check at all, so a negated miss was satisfied VACUOUSLY by the ' +
      'post-image and PERMITTED exactly the writes the policy was written to refuse, on every driver. Fix the ' +
      'name rather than relying on either behaviour.',
    'So point the predicate at a column the object really declares — the verdict\'s "Did you mean" names the ' +
      'nearest one — or delete the policy if the narrowing is gone: a policy naming a column that does not exist ' +
      'is not protection. If the field was RENAMED, this policy has been wrong since that rename, so check which ' +
      'runtime it ran on before you judge the blast radius. If the value was meant to live on another object, ' +
      'RLS cannot join to it (ADR-0055) — denormalise it onto the policy\'s object (a formula/rollup field) and ' +
      'test that column instead.',
  ],
};

const RLS_PREDICATE_UNKNOWN_USER_VARIABLE_EXPLANATION: RuleExplanation = {
  rule: 'rls-predicate-unknown-user-variable',
  covers: 'which current_user values a predicate can read',
  paragraphs: [
    // Held equal to `RESERVED_RLS_MEMBERSHIP_KEYS` by the rule's test.
    'The kernel-resolved `current_user` keys are exactly accessible_org_ids, email, id, org_user_ids, ' +
      'organization_id, positions, queues. The only other keys that can EVER appear are §7.3.1 membership sets, which ' +
      'the runtime stages as ARRAYS and which are therefore usable only as `field in current_user.KEY`. A key ' +
      'outside that list in a scalar position — compared with `==` / `!=` / `<` / `>` or handed to a string ' +
      'method — can therefore never be supplied by any request.',
    'Of the kernel keys, `current_user.organization_id` is the tenant, `current_user.id` the acting user ' +
      'and `current_user.email` their unique address. A key meant as an app-resolved set is either declared ' +
      'on its roster object (`membershipKeys`) or staged into `ExecutionContext.rlsMembership` by an ' +
      '`IRlsMembershipResolver` that DECLARES it in its `keys`, and can then only be tested with `in` ' +
      '(`FIELD in current_user.KEY`), never compared with `==`: the runtime stages membership sets as arrays ' +
      'and never as scalars. A declared key compared with `==` is `rls-predicate-unenforceable`, as a kernel ' +
      'list key is: the rule knows it holds a list.',
    'The compiler answers `unresolved-variable` for it in EVERY position — including under `!` and in a ' +
      'trailing `||` arm — so `RLSCompiler` DROPS the policy at request time, and one WARN line is the only ' +
      'signal.',
    RLS_DROPPED_USING,
    'The object then disappears not because its readers were denied, but because the narrowing they were ' +
      'granted resolves to nothing.',
    RLS_DROPPED_CHECK,
    'An unknown key in a membership position (`field in current_user.KEY`) is not reported by `os validate`, ' +
      '`os build` or `os lint`: there it is indistinguishable from a key a self-hosted resolver the CLI cannot ' +
      'see owns. The runtime publish gate (the Studio, REST and MCP save door) knows the deployment\'s ' +
      'registered resolver and every object\'s `membershipKeys`, so there such a key is reported when no ' +
      'kernel key, declaration or resolver owns it: nothing can stage it, and every policy reading it drops.',
    'A membership key\'s `filter` may not read any `current_user` value at all. The security plugin resolves ' +
      'the key with no caller values bound, so a filter reading one never compiles, the key never resolves, ' +
      'and every policy reading the key matches no rows. Keeping the filter to the roster object\'s own ' +
      'columns is also what keeps one key from being built from another.',
  ],
};

/** What a declared membership key is and how it resolves — the opening of every membership-key entry. */
const MEMBERSHIP_KEY_RESOLUTION =
  'A membership key (`ObjectSchema.membershipKeys`) is declared on a roster object X: `current_user.KEY` is ' +
  'the distinct values of its `valueField` (F) on the rows of X whose `userField` (U) is the signed-in user ' +
  'and on which its optional `filter` holds, read once per request by the platform itself, inside the ' +
  'caller\'s organization wall. A policy then tests a record against the set: `supplier in ' +
  'current_user.portal_supplier_ids`. Every miss fails closed: the key stays unresolved, every policy ' +
  'reading it is dropped, and the records it was meant to grant are not readable.';

const MEMBERSHIP_KEY_USER_FIELD_INVALID_EXPLANATION: RuleExplanation = {
  rule: 'membership-key-user-field-invalid',
  covers: 'which column a membership key matches the user on',
  paragraphs: [
    MEMBERSHIP_KEY_RESOLUTION,
    'The read matches U against ONE user id, the caller\'s. So U must be a column of X that holds one user: ' +
      'a `user` field, or a `lookup` or `master_detail` field to `sys_user`, not flagged `multiple: true`. A ' +
      'column X does not have makes the read fail; a text column, or a reference to another object, holds ' +
      'values that are not user ids, so the key resolves to the wrong rows or none; a multi-user column ' +
      'cannot equal one id. A column the platform injects (`owner_id`, `created_by`) is a column of X and is ' +
      'judged by its injected definition.',
    'U is judged on the object as it runs: an `objectExtensions` entry that replaces the column is folded in ' +
      'first, by the registry\'s own merge order. A column two packages write at the same deciding priority is ' +
      'not judged, because registration order picks the winner.',
  ],
};

const MEMBERSHIP_KEY_VALUE_FIELD_INVALID_EXPLANATION: RuleExplanation = {
  rule: 'membership-key-value-field-invalid',
  covers: 'which column a membership key collects',
  paragraphs: [
    MEMBERSHIP_KEY_RESOLUTION,
    'The set holds F\'s values, and a policy compares it with a column that references the same object, or ' +
      'with `id` on that object. So F must be a reference column of X: `lookup`, `master_detail` or `user`. A ' +
      'multi-valued one is allowed, and its values are flattened. F may also be `id`, X\'s own primary key: the ' +
      'set is then the caller\'s own rows of X, "the records I am" (an `employee` roster\'s ' +
      '`my_employee_ids`), compared with a column that references X, such as a leave request\'s `employee`. A ' +
      'column X does not have makes the read fail; any other type holds values no policy can compare with a ' +
      'record. F may not be U\'s column: the schema refuses that, because the set would hold only the ' +
      'caller\'s own user id.',
    'F is judged on the object as it runs, an `objectExtensions` entry that replaces it folded in first.',
  ],
};

const MEMBERSHIP_KEY_DECLARED_TWICE_EXPLANATION: RuleExplanation = {
  rule: 'membership-key-declared-twice',
  covers: 'why one membership key has one roster object',
  paragraphs: [
    MEMBERSHIP_KEY_RESOLUTION,
    'Key names share one namespace across the deployment. When two objects declare the same key, the ' +
      'platform cannot tell which roster defines it, so neither declaration resolves and the request that ' +
      'meets it logs an error. `defineStack` and `composeStacks` refuse the pair inside one stack; the ' +
      'runtime save door also sees the objects already deployed, so it refuses a declaration of a key a live ' +
      'object declares. Rename one of the keys, or remove one declaration.',
  ],
};

const MEMBERSHIP_KEY_RESOLVER_COLLISION_EXPLANATION: RuleExplanation = {
  rule: 'membership-key-resolver-collision',
  covers: 'why a declared key may not be a resolver key',
  paragraphs: [
    MEMBERSHIP_KEY_RESOLUTION,
    'A deployment can also register a code resolver (`IRlsMembershipResolver`, ADR-0105 D11) that stages ' +
      'the keys it lists in `keys`. One key has one owner: when a declaration and the resolver both claim it, ' +
      'the platform takes neither value, every policy reading the key matches no rows, and the boot logs an ' +
      'error naming both owners. Only the runtime save door knows the registered resolver, so `os validate`, ' +
      '`os build` and `os lint` do not judge this. Rename the declared key, or drop it from the resolver.',
  ],
};

const RLS_PREDICATE_MEMBERSHIP_KEY_TARGET_EXPLANATION: RuleExplanation = {
  rule: 'rls-predicate-membership-key-target',
  covers: 'what a membership key can be compared with',
  paragraphs: [
    MEMBERSHIP_KEY_RESOLUTION,
    'The set holds ids of the object F references; call it T (`sys_user` for a `user` field, and the ' +
      'declaring object X itself when F is `id`, the caller\'s own rows of X). A policy can ' +
      'only find those ids in a column that references T, or in the `id` of T itself. Tested against a ' +
      'reference to another object, against a column that is not a reference, or against the `id` of another ' +
      'object, the set never matches: `x in KEY` matches no row, and `!(x in KEY)` matches every row. Neither ' +
      'is the policy that was written. The compiler accepts the comparison, because it knows the predicate ' +
      'and not what the declaration collects; the rule reads the declaration.',
    'So test the key against the column that references T — on a purchase order whose `supplier` is a lookup ' +
      'to the supplier object, `supplier in current_user.portal_supplier_ids`; on a leave request whose ' +
      '`employee` is a lookup to an employee roster declaring `my_employee_ids` with `valueField: \'id\'`, ' +
      '`employee in current_user.my_employee_ids` — or against `id` when the policy is on T itself. A key ' +
      'whose declaring object is not in the stack, or that two objects declare, ' +
      'is not judged here.',
  ],
};

/** What happens to a declared sharing rule whose `condition` does not lower — the two condition ids. */
const SHARING_RULE_SKIPPED =
  'A declared sharing rule\'s `condition` is compiled where enforcement reads the rule from the registry: ' +
  '`createDeclaredSharingRuleSource` lowers it to a static `criteria` filter with no variables bound. A ' +
  'condition that does not lower is not degraded, partially applied or deferred — the rule is SKIPPED: ' +
  'enforcement never serves it, no `sys_record_share` grant is ever materialised, and the only signal is one ' +
  'WARN line in the log, once per process. An unlowerable condition is never served as a permissive match-all ' +
  '(ADR-0049), so the rule is declared and grants nothing.';

/** Why a grant on the rule's anchor object can be refused outright — the two anchor ids. */
const SHARING_INERT_GRANT =
  '`SharingRuleService.reconcile` hands each matched record to `SharingService.grant`, whose ' +
  '`assertNotInertGrant` pre-flight (ADR-0111 D7) refuses, with SHARING_NOT_ENABLED, a grant no access gate ' +
  'would ever consult. The refusal fails the rule\'s boot backfill and no `sys_record_share` row is ever ' +
  'written. The boot WARN it leaves appears only for a rule whose criteria matched at least one record, so a ' +
  'rule that matches nothing is just as dead and says nothing — which is why the anchor is judged here, on ' +
  'the declaration.';

const SHARING_RULE_UNLOWERABLE_CONDITION_EXPLANATION: RuleExplanation = {
  rule: 'sharing-rule-unlowerable-condition',
  covers: 'why a condition the runtime cannot evaluate grants nothing',
  paragraphs: [
    'A `condition` outside the pushdown subset — a function call such as `has(…)` (correct in an object ' +
      'validation, which is interpreted, and wrong here, where the condition is compiled), arithmetic, a ' +
      'ternary or a related-record path — does not lower. The finding quotes the compiler\'s own refusal.',
    'The lowerable subset is: `==` `!=` `>` `<` `>=` `<=`, `in`, `&&` `||` `!`, `== null` / `!= null`, and the ' +
      'string methods `startsWith` / `endsWith` / `contains` — over SINGLE-column `record.<field>` paths ' +
      '(ADR-0058 D2). Two traps in particular: `has(record.x)` is correct in an object VALIDATION rule, which is ' +
      'INTERPRETED, and wrong here, where the condition is COMPILED — write the null test as ' +
      '`record.x != null`; and a related-record path (`record.account.region`) is a join, which the compiler ' +
      'refuses by design (ADR-0055) — denormalise the value onto this object (a formula/rollup field) and test ' +
      'that column, or share the related object instead.',
    SHARING_RULE_SKIPPED,
    LIST_HOLDING_COMPARISON,
    'A row filter compares one value with one value, so it cannot test membership in a list another column ' +
      'holds: compare with a single-valued column, or with a literal — "one of these values" is ' +
      '`record.status in [\'open\', \'pending\']` — or keep the value the rule keys on in a single-valued ' +
      'field and compare with that.',
    CROSS_CLASS_COMPARISON,
    CROSS_CLASS_LISTING,
    'To keep the rule without a second column, compare with a literal — "one of these values" is ' +
      '`record.status in [\'open\', \'pending\']` — or test a file field with `!= null`.',
    'Such a comparison lowers, so the rule IS served to enforcement, but every criteria query it runs ' +
      'is refused on the SQL drivers (`INVALID_FILTER` / 400: driver-sql refuses the comparison by the ' +
      'columns\' declared types), and `SharingRuleService` reads a refused query as matching no record. No ' +
      '`sys_record_share` grant is ever materialised, at boot or on any later write, and the only signal is a ' +
      'WARN line in the server log. The rule is declared and grants nothing.',
    'A condition that does not parse is not reported here: the expression rule gates the same field with a ' +
      'message written about syntax.',
  ],
};

const SHARING_RULE_RUNTIME_VARIABLE_CONDITION_EXPLANATION: RuleExplanation = {
  rule: 'sharing-rule-runtime-variable-condition',
  covers: 'why a sharing condition cannot read current_user',
  paragraphs: [
    'A criteria sharing rule is MATERIALISED: its registry read compiles one static `criteria` filter per rule and the ' +
      'evaluator writes `sys_record_share` rows from it, so there is no "current user" at compile time and the ' +
      'compiler refuses a `current_user.*` read.',
    SHARING_RULE_SKIPPED,
    'The fix is a different mechanism, not a different spelling, and which one depends on the anchor object\'s ' +
      '`sharingModel`, because the security layers are AND-composed (`getReadFilter` = RLS AND ' +
      'controlled-by-parent AND sharing) and an AND term can only REMOVE rows — it can never add one back.',
    'On `public_read` / `public_read_write` the sharing layer imposes nothing on reads (`buildReadFilter` ' +
      'constrains `private` only), so an RLS policy on a permission set (`rowLevelSecurity[].using`, where ' +
      '`current_user.*` IS resolved) is the right mechanism there: it NARROWS an open baseline, the direction ' +
      'AND can express.',
    'On `private` — including a CUSTOM object that declares no `sharingModel`, which resolves to `private` ' +
      '(ADR-0090 D1) — that same policy CANNOT work: the sharing layer has already withheld the row, and AND-ing ' +
      'a predicate onto it can only withhold more, so the policy lints clean, passes every gate and grants ' +
      'nothing.',
    'The two doors that widen a `private` object for a non-admin principal both key on WHO OWNS the row or on ' +
      'an explicit share row, never on a property of the record: the ADR-0057 D1 depth scopes (`readScope` / ' +
      '`writeScope` on the object permission — `own` | `own_and_reports` | `unit` | `unit_and_below` | `org`), ' +
      'which widen the owner-match to `owner_id IN (…)`; and a `sys_record_share` row, which on this path only a ' +
      'criteria sharing rule writes — this rule. So keep the rule for the part of the predicate that is a ' +
      'property of the RECORD (e.g. `record.stage == \'closed_won\'`) and name the audience through ' +
      '`sharedWith`, which is what the `fix:` line says.',
    'If the audience is genuinely record-relative ("the owner\'s manager", "this record\'s approver"), no ' +
      'mechanism expresses it today: `sharedWith` recipients resolve tenant-wide, so reaching for `position` ' +
      'shares every matched row with EVERY holder of that position (the skip-level, the manager two teams over) ' +
      '— an over-broad grant, not the narrower one you meant. That is a known gap in the platform, not ' +
      'something a different spelling of this rule can close: leave the grant unauthored rather than widening ' +
      'it, and ask for record-relative sharing recipients.',
  ],
};

const SHARING_RULE_OBJECT_NOT_SHAREABLE_EXPLANATION: RuleExplanation = {
  rule: 'sharing-rule-object-not-shareable',
  covers: 'why a rule on a public object reaches externals only',
  paragraphs: [
    'Sharing only ever WIDENS an organization-wide default (OWD) baseline, and for the people who work in the ' +
      'organization a public baseline has nothing left to widen. An object\'s effective sharing model is ' +
      '`public` when it declares `sharingModel: \'public_read_write\'`, or when it declares none and is a ' +
      'system object (`isSystem: true` or a `sys_` name), which ADR-0090 D1 resolves to public. A custom object ' +
      'with no `sharingModel` resolves to private and is not reported.',
    'An EXTERNAL member of the organization (`sys_member.role` exactly `external`: a supplier\'s or a ' +
      'customer\'s portal user) is different. Its baseline on every object is the rows it owns, so a share is ' +
      'how it reaches a record of a public object. `SharingService.grant` therefore admits a grant on such an ' +
      'object for a recipient who is an external member of the record\'s organization, and its ' +
      '`assertNotInertGrant` pre-flight (ADR-0111 D7) refuses everyone else with SHARING_NOT_ENABLED: "\'OBJECT\' ' +
      'has a public sharing model, so a share row on it is consulted only for an external member". The rule\'s ' +
      'pass writes rows for the external recipients it expands to, skips the internal ones, and says so in one ' +
      'line (`note` on the evaluate result, and one log line per pass).',
    'Measured for an internal reader: `buildReadFilter` returns `null` on such an object — NO record-level ' +
      'filter at all — so every member already reads every row, and for them the rule advertises a restriction ' +
      'that does not exist. That is why this is advice and not an error: it is right when the rule\'s audience ' +
      'is external, and only half of what it says when the audience includes staff.',
    'To act on it, decide which half is wrong. If the audience is external — the rule hands a supplier the ' +
      'records it should see — keep it. If the ACCESS is right for staff and the rule names staff, the staff ' +
      'half is dead metadata: narrow the recipients (ADR-0049 enforce-or-remove). If only the named audience ' +
      'should reach these records, staff included, the object\'s OWD is the defect: set ' +
      '`sharingModel: \'private\'` (the owner plus explicit shares) or `\'public_read\'`, and the rule enforces ' +
      'for everyone. Do not re-home the rule onto another public object; that moves the inertness instead of ' +
      'removing it.',
  ],
};

const SHARING_RULE_OBJECT_CONTROLLED_BY_PARENT_EXPLANATION: RuleExplanation = {
  rule: 'sharing-rule-object-controlled-by-parent',
  covers: 'why a rule on a detail object grants nothing',
  paragraphs: [
    'A master-detail DETAIL (`sharingModel: \'controlled_by_parent\'`) has no record-level access of its own: ' +
      'its visibility is DERIVED from its master (ADR-0055), so it holds no shares to widen.',
    SHARING_INERT_GRANT,
    'Here the refusal reads "\'OBJECT\' is controlled by its parent (master-detail); share the master record ' +
      'instead", and the recipients the rule names get whatever the MASTER grants them — which may be nothing. ' +
      'The grant is declared and does not exist.',
    'To fix it, move the rule onto the MASTER object (the one the detail\'s master_detail field names) and ' +
      'share that: the detail rows follow. If the detail is meant to carry a record-level baseline of its ' +
      'own, that is a different decision: change its `sharingModel` to \'private\' (the owner plus explicit ' +
      'shares) or \'public_read\', and the rule becomes enforceable where it stands.',
  ],
};

// ── Flow trigger readiness (the never-fire family) ──────────────────────────
// `validate-flow-trigger-readiness.ts`: five ids whose verdict is settled by a
// contract this repository ships, so no installed package can make the flow
// fire. The engine's routing chain, the record-trigger grammar, the
// time-relative partition and the publish-gate reach are shared, so each is
// written ONCE below and referenced by every entry that needs it. The rule
// file shares its verdict clause the same way (`NEVER_FIRES`).

/** How the engine picks a flow's trigger — the routing chain every flow id reads. */
const FLOW_TRIGGER_ROUTING =
  'The automation engine picks a flow\'s trigger from its start node in one fixed chain ' +
  '(`resolveTriggerBinding`): a `triggerType` starting with \'record-\' routes to the record-change ' +
  'trigger (an array-form `triggerType` holding such a token is routed there too, to be refused); a ' +
  '`config.timeRelative` that is an object routes to the time-relative sweep; a `config.schedule` or ' +
  '`type: \'schedule\'` to the schedule trigger; `type: \'api\'` or `triggerType: \'api\'` to the inbound ' +
  'api trigger. Every test in the chain is a literal string or `typeof` check with no registry lookup, so ' +
  'no installed package can teach the engine a new token, and a flow that matches none of them is a ' +
  'manual flow.';

/** The record trigger's closed token grammar — the two triggerType ids. */
const RECORD_TRIGGER_GRAMMAR =
  'The record-change trigger maps a token to ObjectQL hook events only on the grammar ' +
  'record-{before,after}-{create,insert,update,delete,write}: `insert` is a synonym for `create`, and ' +
  '`write` fires on create OR update in one flow. Any other token maps to no hook event, and there is no ' +
  '"any change" token.';

/** The routing predicate that splits the two time-relative ids. */
const TIME_RELATIVE_PARTITION =
  'The engine routes a flow to the time-relative sweep only when `config.timeRelative` is present and ' +
  '`typeof` says \'object\' (arrays and dates included). The two time-relative ids partition the key\'s ' +
  'values along that predicate, so exactly one of them can fire on a descriptor: ' +
  '`flow-time-relative-descriptor-invalid` for a routed value the descriptor schema refuses, ' +
  '`flow-time-relative-descriptor-unroutable` for a value the engine never routes.';

/** Where the never-fire family gates, and what the runtime door judges — every flow error id. */
const FLOW_GATE_REACH =
  'The finding is an error, so it fails `os validate` and `os build`, and the runtime publish gate ' +
  'refuses an active flow write that carries it. That gate judges only the flow being written, against ' +
  'the findings the stored stack already had, so a dead flow already stored never blocks another flow\'s ' +
  'save; what is refused is the dead flow\'s own publish.';

const FLOW_NODE_UNREACHABLE_EXPLANATION: RuleExplanation = {
  rule: 'flow-node-unreachable',
  covers: 'why an unreached node never runs and what reaches it',
  paragraphs: [
    'A flow run starts at the start node and follows edges: the engine executes a node, then the edges ' +
      'out of it. A top-level node no edge path from the start node leads to is never executed, while the ' +
      'flow still parses, registers and reports itself as configured, so nothing tells the author the step ' +
      'is dead.',
    'A run starts at the FIRST start node, so a second start node is reported too, with a different cure: ' +
      'delete the extra start node rather than wiring an edge into it, and wire what followed it from a ' +
      'node that runs.',
    'Every edge type counts as a path: default, conditional, fault and back. A `boundary_event` node is ' +
      'reached by attachment to its host node rather than by an edge, so it and the nodes only it leads to ' +
      'are not judged. Nodes inside a region body (`loop`, `parallel`, `try_catch` and the rest) are not ' +
      'judged here either: a region is a single-entry acyclic graph, which the region validator already ' +
      'holds, so every node in it is reached. A flow with an edge whose endpoint names no node is not ' +
      'judged: the flow parse refuses that edge first. A flow with no start node is not judged here either: ' +
      'the parse accepts it, and `flow-start-node-missing` names it.',
    'The rule lives in lint rather than in the flow parse because the metadata save door parses every ' +
      'save, drafts included: a designer that deletes a node and leaves its successor unwired must still ' +
      'be able to save the draft. The draft stores with the finding in its diagnostics, and publish ' +
      'refuses it.',
    FLOW_GATE_REACH,
  ],
};

const FLOW_START_NODE_MISSING_EXPLANATION: RuleExplanation = {
  rule: 'flow-start-node-missing',
  covers: 'why a flow with no start node never runs and what to add',
  paragraphs: [
    'A flow run begins at the flow\'s first `start` node and follows edges from there; nothing else ' +
      'schedules a top-level node. A flow whose top-level `nodes` hold no node of type `start` can ' +
      'therefore never run: every trigger and every explicit run would be refused with ' +
      '`FLOW_NO_START_NODE`, and the automation engine refuses to register the flow at all, so the stored ' +
      'row reads `registration: refused`.',
    'The cure is one node: add a node with `type: \'start\'` to the top-level `nodes` and an edge from it ' +
      'to the first step. A record-change or schedule flow declares its trigger in that node\'s `config`.',
    'Only a flow with no start node is reported. A flow with more than one registers and runs from the ' +
      'first, and `flow-node-unreachable` names each extra start node. Region bodies (`loop`, `parallel`, ' +
      '`try_catch` and the rest) are entered at their single entry node, not at a start node, so they are ' +
      'not judged.',
    'The rule lives in lint rather than in the flow parse because the metadata save door parses every ' +
      'save, drafts included: a designer draft may hold no start node mid-edit and must still save. The ' +
      'draft stores with the finding in its diagnostics, and a live save and a publish refuse it.',
    FLOW_GATE_REACH,
  ],
};

const FLOW_AFTER_SAVE_INLINE_RETRY_EXPLANATION: RuleExplanation = {
  rule: 'flow-after-save-inline-retry',
  covers: 'why an after-save flow may not retry an inline callout',
  paragraphs: [
    'A flow whose start node runs it after a record change (`record-after-create`, `-update`, `-delete`, ' +
      '`-insert` or `-write`) runs inside the save: the record-change trigger waits for the run before the ' +
      'save answers. An `http` or `connector_action` node calls an outside system inline, so when that system ' +
      'is down and the node is retried, the user\'s save waits through every attempt and every backoff delay ' +
      '(a three-retry ladder held one save for 8.8 seconds). The automation engine refuses to register such a ' +
      'flow, so the stored row reads `registration: refused`.',
    'Two things retry a node inline: a `try_catch` whose `retry.maxRetries` is 1 or more re-runs its `try` ' +
      'region, at any depth, and `errorHandling.strategy: \'retry\'` re-runs the whole flow. The `catch` ' +
      'region of a `try_catch` is not retried by that node.',
    'The cure for `http` is `durable: true`. Where a messaging HTTP outbox is wired, the request is queued ' +
      'there and retried in the background with its own backoff and dead-letter, so the save does not wait. ' +
      'Where none is wired, a run on the save path sends it once in the background, unretried, and does not ' +
      'wait for it either; a failure is logged and the request is lost.',
    'A `connector_action` has no background path. Remove the retry around it, or run the flow on demand or ' +
      'on a schedule instead of after the save. An `http` node with `durable: true` fits only a call that ' +
      'needs no credential, because a credential must not go in an `http` node\'s url or headers.',
    'Not judged: a before-trigger flow, a scheduled, API or manual flow, and an inline call nothing retries. ' +
      'A `subflow` / `map` node\'s callee is another flow, which may register later, so this rule does not ' +
      'read it; the automation engine declines to arm a flow whose callee retries an inline call ' +
      '(`unboundCause: retried_callout_in_subflow`).',
    FLOW_GATE_REACH,
  ],
};

const FLOW_TIME_RELATIVE_DESCRIPTOR_INVALID_EXPLANATION: RuleExplanation = {
  rule: 'flow-time-relative-descriptor-invalid',
  covers: 'why a refused timeRelative descriptor never binds',
  paragraphs: [
    TIME_RELATIVE_PARTITION,
    'The time-relative trigger safeParses the descriptor against `TimeRelativeTriggerSchema` ' +
      '(`@objectstack/spec/automation`) when it binds, and a descriptor the schema refuses is not bound: ' +
      'the sweep is never installed, so the flow declares a time-relative trigger and then never runs. ' +
      'Before this rule the only trace was one warn in the server log at bind time — a channel an ' +
      'authoring loop never reads.',
    'The rule asks that same schema; it restates none of the descriptor\'s contract. The verdict quotes ' +
      'the schema\'s own words for ONE issue — an unrecognized key first, since its rename usually ' +
      'explains the others (a misspelled `field` is also the missing `dateField`) — and counts the rest; ' +
      'the bind-time warn prints the whole list. Each issue is quoted to its verdict: the key or value ' +
      'that is wrong, and the schema\'s rename when it has one.',
    'Two keys the schema answers with a prescription rather than a rename, because each is real one ' +
      'layer out: `schedule` is a sibling of `timeRelative` on the START node\'s `config`, not a key ' +
      'inside it (omitting it means daily at 08:00 UTC), and `runAs` is a FLOW-level key: a sweep has no ' +
      'trigger user, so declare `runAs: \'system\'` beside `nodes` and `edges`.',
    'A descriptor that satisfies `TimeRelativeTriggerSchema` binds, because it is the same schema the ' +
      'trigger safeParses at bind time; an unrecognized key names the declared key it was probably meant to ' +
      'be. The descriptor\'s keys are listed in content/docs/references/automation/time-relative-trigger.mdx.',
    FLOW_GATE_REACH,
  ],
};

const FLOW_TIME_RELATIVE_DESCRIPTOR_UNROUTABLE_EXPLANATION: RuleExplanation = {
  rule: 'flow-time-relative-descriptor-unroutable',
  covers: 'why a non-object timeRelative is never routed',
  paragraphs: [
    TIME_RELATIVE_PARTITION,
    'A `config.timeRelative` that is a string, a number, a boolean or a function — `\'daily\'` is the ' +
      'usual one, a cadence written into the descriptor slot — is never routed to the sweep, so the ' +
      'descriptor schema never sees it and the sweep is never installed. A node\'s `config` is an open ' +
      'slot, so the scalar parses everywhere, and nothing at any layer says a word: not the schema, not ' +
      'the engine, not even the one bind-time warn a descriptor that IS an object gets when it is refused.',
    FLOW_TRIGGER_ROUTING,
    'What follows depends on the rest of the start node, so the verdict names it. When the node also ' +
      'declares a trigger the engine does route — a record-change token, a `config.schedule` cadence, the ' +
      'api trigger — the flow fires on THAT trigger\'s terms (once per firing, with no record on the ' +
      'context) instead of once per matching record, and the descriptor is silently dropped. When nothing ' +
      'else declares a trigger the flow binds to nothing and never fires.',
    'A descriptor is an object: `{ object, dateField, and exactly one of withinDays | offsetDays }`, plus ' +
      'an optional `filter` and `maxRecords`. HOW OFTEN the sweep runs is the sibling key ' +
      '`config.schedule` on the same start node, which means daily at 08:00 UTC when omitted, so it is ' +
      'usually left out. The descriptor is `TimeRelativeTriggerSchema`, documented in ' +
      'content/docs/references/automation/time-relative-trigger.mdx.',
    FLOW_GATE_REACH,
  ],
};

const FLOW_TIME_RELATIVE_OBJECT_MISMATCH_EXPLANATION: RuleExplanation = {
  rule: 'flow-time-relative-object-mismatch',
  covers: 'why a time-relative start may not name a second object',
  paragraphs: [
    'A time-relative run binds the object its descriptor sweeps, `config.timeRelative.object`, and ' +
      'nothing else. The engine\'s binding resolver reads that key first, and the time-relative trigger ' +
      'finds the rows of that object whose date field falls in the window, then launches one run per row ' +
      'with the row as `record` and that object as the run\'s object, which is also the object a declared ' +
      '`expand` is read from. No part of the run reads the start node\'s `config.objectName`.',
    'The checks do read it. When the start names an `objectName`, the flow\'s conditions are typed ' +
      'against that object\'s fields, at `os validate`, at the runtime publish gate and in the engine\'s ' +
      'registration pass, so a start naming another object than the one it sweeps is checked against ' +
      'records its runs never hold. Measured both ways: a condition reading a field only the named object ' +
      'declares passes every check and fails every run (`No such key` for `record.FIELD`, `Unknown ' +
      'variable` for a bare name), while a correct read of a field of the swept object is refused as an ' +
      'unknown field on the named object.',
    'Remove `config.objectName`, or set it to the swept object. Either way nothing the run does changes, ' +
      'and the conditions are checked against the record each run holds: a field the swept object does not ' +
      'declare is refused, and a type mismatch fails the publish, as on a record-triggered flow.',
    'Not reported: a start whose `objectName` equals `timeRelative.object` or that names none; a start ' +
      'whose `triggerType` routes the flow to the record-change trigger (a `record-` token, or an array ' +
      'holding one), because that trigger binds `objectName` and the descriptor is never swept; and a ' +
      'descriptor whose `object` is not a string, which `flow-time-relative-descriptor-invalid` refuses.',
    'The finding is an error, because the start node alone settles it and nothing installed changes which ' +
      'object the run binds: it fails `os validate` and `os build`, and the runtime publish gate refuses an ' +
      'active flow write that carries it. That gate judges only the flow being written, against the ' +
      'findings the stored stack already had, so a stored flow that names two objects keeps being served ' +
      'and never blocks another flow\'s save; what is refused is its own publish, until its start names ' +
      'one object.',
  ],
};

const FLOW_TRIGGER_UNROUTABLE_EXPLANATION: RuleExplanation = {
  rule: 'flow-trigger-unroutable',
  covers: 'why a record_change flow with no record token never fires',
  paragraphs: [
    FLOW_TRIGGER_ROUTING,
    'A flow that declares `type: \'record_change\'` has stated its intent, so a start node whose ' +
      '`triggerType` is off that chain (`onCreate`, `on_update`, an empty string) or absent altogether is ' +
      'a defect, not a manual flow: the engine routes it to no trigger, the flow is demoted to a manual ' +
      'one, and it never fires. A plugin cannot rescue it — triggers are registered by the RESOLVED type, ' +
      'and this flow never resolves one.',
    'Nothing names it at run time. The unbound-flow audit resolves the same binding and skips the flow ' +
      'as "manual — nothing to bind", so neither the boot warning nor the startup summary lists it; the ' +
      'only trace is the banner\'s flow count being one higher than its bound count.',
    RECORD_TRIGGER_GRAMMAR,
    'Not reported: a `record_change` flow that ALSO declares something the engine routes ' +
      '(`config.schedule`, `triggerType: \'api\'`) — it binds and fires, on the wrong trigger\'s terms, ' +
      'which is a different defect. A flow that really is launched by hand or from a screen declares ' +
      '`type: \'autolaunched\'` or `\'screen\'`, which have no trigger to be missing.',
    FLOW_GATE_REACH,
  ],
};

const FLOW_TRIGGER_UNKNOWN_EVENT_EXPLANATION: RuleExplanation = {
  rule: 'flow-trigger-unknown-event',
  covers: 'which record trigger tokens fire',
  paragraphs: [
    RECORD_TRIGGER_GRAMMAR,
    'A token that starts with \'record-\' but is off that grammar — a typo (`record-after-updated`), a ' +
      'phase-less noun (`record-change`), a bad phase (`record-during-update`) — is still routed to the ' +
      'record-change trigger, which maps it to no hook event: the flow binds and never fires, with one ' +
      'bind-time warn in the server log as the only trace.',
    'An array-form `triggerType` (`[\'record-after-create\', \'record-after-delete\']`) is a multi-event ' +
      'shape the engine does not support: a start node takes one trigger event, so the flow binds to ' +
      'nothing and never fires. For "created or updated" use `record-after-write`; any other combination ' +
      'is one flow per event. Multi-event arrays are deferred until two independent projects need a ' +
      'combination other than created-or-updated.',
    FLOW_GATE_REACH,
  ],
};

const FLOW_API_TRIGGER_SECRET_MISSING_EXPLANATION: RuleExplanation = {
  rule: 'flow-api-trigger-secret-missing',
  covers: 'why an inbound api flow needs a secret',
  paragraphs: [
    'An inbound api hook is armed only with a per-flow secret that every post is HMAC-verified against ' +
      '(ADR-0041): the `x-objectstack-signature` header carries `t=<unix seconds>,v1=<hex>`, where the hex ' +
      'is the HMAC-SHA256 of `<t>.<raw body>` under the secret, and the door refuses a `t` more than 300 ' +
      'seconds from its own clock, so a captured post stops verifying. A usable secret is a string that is ' +
      'not blank after trimming, on the start node\'s `config.secret`; absent, blank and non-string are one ' +
      'verdict.',
    'A flow that ships in a package names its secret instead of carrying it: `config.secretRef` holds the ' +
      'name the deployment fills (an environment variable of that name in the open tier, or the entry the ' +
      'host\'s credential resolver serves), never in the platform\'s `OS_` namespace and never beside a ' +
      'literal `secret`. The engine reads the name at every post, so the value never appears in the ' +
      'definition or the repository; a post that arrives while the name resolves to nothing is answered ' +
      '503, never verified against nothing.',
    'The automation engine refuses to register a flow bound to the api trigger without one — a ' +
      'hardcoded check in `registerFlow`, before any trigger is consulted and whatever the flow\'s ' +
      '`status` — and the trigger refuses to arm it, so the flow never receives a post. The `/automation` ' +
      'write doors answer 400, and a boot skips the flow with a warning.',
    'Which flows bind the api trigger is the engine\'s answer, not a reading of `type`: the chain ranks a ' +
      'record token, a time-relative descriptor and a schedule ahead of `api`, so a `type: \'api\'` flow ' +
      'whose start node also carries one of those is bound to THAT trigger and needs no secret. The ' +
      'verdict names which declaration binds the flow; the secret\'s value is never printed, only its type.',
    'At the runtime publish gate a signed flow\'s ordinary edit arrives without its secret, because the ' +
      'read path withholds it; the gate passes the positions the stored secret will be restored to, and ' +
      'the rule reads those as present. A secretless api flow is refused there.',
    'A flow that is only ever started explicitly and never receives inbound posts is `type: ' +
      '\'autolaunched\'`, with no `triggerType: \'api\'` on its start node: that flow binds no api trigger ' +
      'and needs no secret.',
  ],
};

const FLOW_API_TRIGGER_SIGNATURE_UNUSABLE_EXPLANATION: RuleExplanation = {
  rule: 'flow-api-trigger-signature-unusable',
  covers: 'why a hook with a broken sender signature admits nothing',
  paragraphs: [
    'An inbound api hook may declare how a third-party sender signs its posts, in its start node\'s ' +
      '`config.signature`: the header the sender writes its digest in, `hmac-sha256`, `hex` or `base64`, and ' +
      'what is signed, the raw body (`signs: \'body\'`, as DocuSign Connect signs it) or `<t>.<raw body>` ' +
      '(`signs: \'timestamp.body\'`, a Stripe-style `t=…,v1=…` header). The key is the one ' +
      '`config.secretRef` names, never a literal. A declared scheme REPLACES the `x-objectstack-signature` ' +
      'check for its hook: the hook has that one verifier and never reads the platform header.',
    'The finding means the declaration is present and the spec refuses it: an unknown algorithm or ' +
      'encoding, a reserved header name, a timestamped scheme without its elements, no `config.secretRef`, ' +
      'or a literal `config.secret` beside it. The verdict names the key the spec refuses at; the flow ' +
      'parse prints the refusal itself in full.',
    'A broken declaration never falls back to `x-objectstack-signature` and is never admitted unsigned. The ' +
      'automation engine\'s flow parse refuses the flow at registration, and a trigger handed it anyway ' +
      'refuses every post to its hook with the one `401 INVALID_SIGNATURE` every unverified post gets, so ' +
      'the flow never receives a post. Fix the declaration, or remove `config.signature` to verify ' +
      '`x-objectstack-signature` under the hook\'s secret.',
    'A usable declaration is ready: the hook verifies the sender\'s header under the named key, a ' +
      'timestamped scheme inside the same 300-second window `x-objectstack-signature` has, a body-only ' +
      'scheme with no replay window because the sender signs no time.',
    FLOW_GATE_REACH,
  ],
};

// `flow-trigger-unknown-object` lives in the same rule file but is not one of
// the five: its verdict depends on packages a build cannot see, so it warns —
// except under a package closure the runtime publish gate states, where the
// snapshot is that closure and the id refuses.

const FLOW_TRIGGER_UNKNOWN_OBJECT_EXPLANATION: RuleExplanation = {
  rule: 'flow-trigger-unknown-object',
  covers: 'why an unknown trigger object warns, and when it refuses',
  paragraphs: [
    'A record-triggered flow binds an ObjectQL hook filtered to the exact name in its start node\'s ' +
      '`config.objectName`, and a time-relative sweep queries the exact name in `config.timeRelative.object`. ' +
      'Names match exactly — `app_candidate`, not `candidate` — so when no object answers to that name the ' +
      'flow never fires, or the sweep matches nothing, and the runtime says nothing about it.',
    'The rule asks whether this stack defines the object, counting the objects of the packages its ' +
      'manifest declares in `dependencies` when the artifact carries them. One it does not define may be ' +
      'declared by another installed package, which a build of this stack cannot see, so the finding is a ' +
      'warning and can be ignored when such a package declares the object; a `sys_` name is a platform object and is ' +
      'not judged. Of the findings that say a flow never fires, it is the only one that stays advisory: ' +
      'the others are settled by contracts this repository ships. At the runtime publish gate a write that ' +
      'names no package gets it as a save advisory, judged against the live object registry.',
    'A write into a package is judged against that package\'s closure instead: its own objects, the objects ' +
      'of the packages its manifest declares in `dependencies`, and platform objects. An object outside it ' +
      'is one the package never declared it may reference, and nothing it installs puts the object in ' +
      'reach until its manifest declares the dependency, so there the finding is an error and the publish ' +
      'is refused, the verdict the dataset and view doors give the same reference. Declare a dependency on ' +
      'the package that defines the object, or trigger the flow on an object inside the closure. A `sys_` ' +
      'name is not judged there either, a draft save is not gated, and a stored flow is judged at its next ' +
      'publish.',
  ],
};

// `flow-input-unknown-object` (#29442) shares the rule file, the hedge and the
// closure split with `flow-trigger-unknown-object` above; what differs is the
// position it reads and what a wrong name costs.

const FLOW_INPUT_UNKNOWN_OBJECT_EXPLANATION: RuleExplanation = {
  rule: 'flow-input-unknown-object',
  covers: 'why an unknown start-input object warns, and when it refuses',
  paragraphs: [
    'A flow input may declare that its value is the id of a record of a named object, with `objectName` on ' +
      'the variable. The start doors load such an input from exactly that name in the caller\'s own ' +
      'scope before the run exists, so a name no object answers to refuses every start that supplies ' +
      'the input. Names match exactly — `app_candidate`, not `candidate`. Every door that starts the flow ' +
      'by name enforces the declaration.',
    'The rule asks whether this stack defines the object, counting the objects of the packages its ' +
      'manifest declares in `dependencies` when the artifact carries them. One it does not define may be ' +
      'declared by another installed package, which a build of this stack cannot see, so the finding is a ' +
      'warning and can be ignored when such a package declares the object; a `sys_` name is a platform ' +
      'object and is not judged. A start that omits the input is not affected, so this is not a verdict that the flow ' +
      'never runs.',
    'A write into a package is judged against that package\'s closure instead: its own objects, the objects ' +
      'of the packages its manifest declares in `dependencies`, and platform objects. An object outside it ' +
      'is one the package never declared it may reference, so there the finding is an error and the publish ' +
      'is refused, the verdict `flow-trigger-unknown-object` gives a trigger object. Declare a dependency on ' +
      'the package that defines the object, or name an object inside the closure. A `sys_` name is not ' +
      'judged there either.',
  ],
};

// ── Validation rules that compile at publish time ───────────────────────────
// `validate-rule-compilability.ts` and `validate-rule-schema-formats.ts`: the
// write path's fail-open skip and the runtime's ajv environment are shared,
// so each is written ONCE below. The compile verdicts share their closing
// clause in the rule file (`SKIPPED_ON_EVERY_WRITE`).

/** What the write path does with a rule whose artifact does not compile — the two compile ids. */
const VALIDATION_RULE_FAIL_OPEN =
  'On the write path (`rule-validator.ts`), `checkFormat` builds a `format` rule\'s `regex` with ' +
  '`new RegExp(rule.regex)` and `checkJsonSchema` compiles a `json_schema` rule\'s `schema` with ajv, ' +
  'each inside a `try/catch` whose catch logs "… — skipped" and returns no error. A rule whose artifact ' +
  'does not compile is therefore declared, listed in the metadata and in every listing of what protects ' +
  'the object, and enforces nothing on any record, forever; one WARN line in the server log is the only ' +
  'trace. Both artifacts are static, so the rule refuses them before they ship. Rules nested in a ' +
  '`conditional`\'s `then` / `otherwise` are judged too: they reach the same checks.';

/** The ajv the runtime compiles with, mirrored by the gate — the two `json_schema` ids. */
const RUNTIME_AJV_ENVIRONMENT =
  'The runtime compiles every `json_schema` rule with one shared ajv: `new Ajv({ allErrors: true, ' +
  'strict: false })` plus the `ajv-formats` plugin. The gate builds the same environment (its test pins ' +
  'both halves against `rule-validator.ts`), so it never invents a verdict the runtime does not share: ' +
  '`strict: false` lets an author\'s vendor keywords through, and `ajv-formats` registers the format ' +
  'names and the `formatMinimum` / `formatMaximum` keywords.';

const VALIDATION_RULE_REGEX_UNCOMPILABLE_EXPLANATION: RuleExplanation = {
  rule: 'validation-rule-regex-uncompilable',
  covers: 'what the write path does with a regex that does not compile',
  paragraphs: [
    VALIDATION_RULE_FAIL_OPEN,
    'The pattern is compiled exactly as `checkFormat` compiles it — `new RegExp(source)`, no flags — and ' +
      'the verdict quotes the engine\'s reason; the `fix:` line quotes the source. The source is a STRING, ' +
      'so a backslash in it is written twice in TypeScript.',
    'To fix it, escape a literal `(`, `[` or `\\`: in TypeScript source that is `\\\\(`, `\\\\[` and ' +
      '`\\\\\\\\`, and a pattern such as `^\\d{2}-\\d{7}$` is written `\'^\\\\d{2}-\\\\d{7}$\'`. A rule that only ' +
      'checks a common shape can drop `regex` and name a `format` instead: ' +
      // Held equal to `FormatValidationSchema`'s `format` enum by the rule's test.
      '`email`, `url`, `phone` or `json`.',
  ],
};

const VALIDATION_RULE_JSON_SCHEMA_UNCOMPILABLE_EXPLANATION: RuleExplanation = {
  rule: 'validation-rule-json-schema-uncompilable',
  covers: 'what the write path does with a schema ajv refuses',
  paragraphs: [
    VALIDATION_RULE_FAIL_OPEN,
    RUNTIME_AJV_ENVIRONMENT,
    'Under `allErrors: true` a schema that fails ajv\'s metaschema lists every violation; the verdict ' +
      'quotes the first, which names the offending keyword, and counts the rest.',
    'Each schema is compiled on a fresh instance, so a duplicate `$id` between two deployed rules — an ' +
      'outcome that depends on which schema the runtime happened to compile first — is not judged here. ' +
      'A misspelled `format` name compiles in both environments; that is ' +
      '`validation-rule-json-schema-unknown-format`\'s verdict, not this one\'s.',
    'To fix it, correct the keyword the verdict names. The usual offenders: `type` must be one of ' +
      '`null`, `boolean`, `object`, `array`, `number`, `string` or `integer` (or an array of those), ' +
      '`required` an array of strings, and every `$ref` must resolve. A vendor keyword is fine, because ' +
      'the runtime runs `strict: false`; a MALFORMED standard keyword is not.',
  ],
};

const VALIDATION_RULE_JSON_SCHEMA_UNKNOWN_FORMAT_EXPLANATION: RuleExplanation = {
  rule: 'validation-rule-json-schema-unknown-format',
  covers: 'why an unregistered format name enforces nothing',
  paragraphs: [
    RUNTIME_AJV_ENVIRONMENT,
    'Under `strict: false` an unregistered `format` name is not an error: ajv logs ' +
      '`unknown format "NAME" ignored in schema at path …` once at compile time and DROPS the keyword — in ' +
      'the write path and at the publish gate alike. The schema compiles, the rule ships and runs on every ' +
      'write, its other keywords (`type`, `required`) are enforced, and this constraint is enforced on no ' +
      'record, ever. The record is ACCEPTED, the silent direction, so nothing downstream reports the gap.',
    'The rule\'s registered names are read off a live instance of that ajv, never a list written into the ' +
      'rule, so it follows `ajv-formats` across an upgrade. Names are case-sensitive and hyphenated ' +
      '(`date-time`, not `datetime`); the `fix:` line names the nearest registered one.',
    // Held equal to `registeredFormatNames()` by `validate-rule-schema-formats.test.ts`.
    'The registered names (the default `ajv-formats` set, the one `rule-validator.ts` registers so that a ' +
      '`format` is enforced on every write): binary, byte, date, date-time, double, duration, email, float, ' +
      'hostname, int32, int64, ipv4, ipv6, iso-date-time, iso-time, json-pointer, json-pointer-uri-fragment, ' +
      'password, regex, relative-json-pointer, time, uri, uri-reference, uri-template, url, uuid.',
    'If you meant a constraint ajv has no format for, express it with `pattern` instead: a regex is ' +
      'enforced, an unknown format name is not.',
    'Only positions JSON Schema defines as subschemas are walked (`properties`, `items`, `$defs`, ' +
      '`allOf` / `anyOf` / `oneOf`, `if` / `then` / `else` and the rest), because those are the places ' +
      'ajv applies the keyword; a `format` inside `default`, `const`, `enum` or `examples` is data. A ' +
      'non-string `format` is the compile gate\'s refusal (`validation-rule-json-schema-uncompilable`), ' +
      'not this rule\'s.',
  ],
};

// ── Dataset and cube members the analytics doors refuse ─────────────────────
// `validate-dataset-measure-aggregates.ts`: two ids on one walk. What a
// JSON-stored column is, the cube leg and the shared skips are written ONCE.

/** What "JSON-stored" means — both ids. Held to the spec's three type sets by the rule's test. */
const JSON_STORED_COLUMN =
  'A JSON-stored column is a structured-JSON type — json, composite, repeater, record, location, ' +
  'address, vector — or a multi-value field: an inherently multi option type (multiselect, checkboxes, ' +
  'tags), or a multi-capable type (select, radio, lookup, user, file, image) flagged `multiple: true`. ' +
  'The same multi-capable type without the flag stores one value.';

/** Where the rule reads its columns, and what it never judges — both ids. */
const ANALYTICS_MEMBER_WALK =
  'Dataset measures and dimensions name their column with `field`; authored cubes (`analyticsCubes`) ' +
  'name it with a member\'s `sql`, resolved the way the analytics door resolves it — a hop the cube ' +
  'declares a join for reaches that join\'s object, any other hop is walked on the object graph ' +
  '("joined object" in the verdict), and the row wildcard `\'*\'` names no column. Never judged: an ' +
  'object this stack does not define or that has no readable field map, a path that does not resolve ' +
  '(`dataset-field-unknown` reports it), a leaf with no declared type, and, for a measure, an aggregate ' +
  'outside the table\'s vocabulary. At the runtime publish gate a `dataset` write carries no `analyticsCubes`, so ' +
  'the cube leg speaks on the CLI doors.';

const MEASURE_AGGREGATE_FIELD_TYPE_REFUSED_EXPLANATION: RuleExplanation = {
  rule: 'measure-aggregate-field-type-refused',
  covers: 'which aggregates each field type accepts',
  paragraphs: [
    'A measure pairs an aggregate with a column, and the aggregate × field-type compatibility table ' +
      '(`AGGREGATE_FIELD_TYPE_COMPATIBILITY`, `@objectstack/spec/data`) decides which pairs are coherent. ' +
      'For a refused pair the number a backend returns is a property of the SQL dialect rather than of the ' +
      'data: SQLite coerces a `datetime` column\'s stored text by its leading digits, so `avg` over it ' +
      'returns the average YEAR with no error and no log, while another backend has no such function and ' +
      'fails at query time.',
    // Held equal to `AGGREGATE_FIELD_TYPE_COMPATIBILITY` by `validate-dataset-measure-aggregates.test.ts`.
    'The table\'s rows: `count` accepts every type, because it reads no value; `count_distinct` every ' +
      'type but the JSON-stored ones; `sum`: number, currency, rating, slider, progress, summary, ' +
      'boolean, toggle; `avg`: number, currency, percent, rating, slider, progress, summary, boolean, ' +
      'toggle; `min` and `max`: number, currency, percent, rating, slider, progress, summary, date, ' +
      'datetime, time, boolean, toggle.',
    'So the fix is a field of an accepted type, or an aggregate the field\'s declaration accepts. A ' +
      'quantity that must be added up or averaged has to be STORED as a numeric field and aggregated as ' +
      'one. The time BETWEEN two `datetime` fields of a record is not an aggregate over either one: it is ' +
      'a `duration: { from, to, unit }` measure (`measure-duration-field-type-refused`).',
    // Held equal to `VIRTUAL_FIELD_AGGREGATE_REMEDY` (`@objectstack/spec/data`) — the `fix:` line, and
    // the compile leg's remedy, for this pair — by `validate-dataset-measure-aggregates.test.ts`.
    'A `formula` field stores no value, whatever its `returnType` says, so `sum`, `avg`, `min` and `max` ' +
      'over one have no column to read, and a count substituted for the total is a plausible wrong ' +
      'number. A field of the formula\'s return type (`number` for a day count) carrying the same ' +
      '`expression` is stored: the engine computes it from the row every write stores and stores the ' +
      'result, so it aggregates like any field of that type. Two limits: rows stored before the field ' +
      'gained its `expression` hold no value until each is written again or `os migrate stored-expressions ' +
      '--apply` fills them, so a total over them reads low; and the expression is evaluated at the write, ' +
      'so one reading the clock or the current user keeps the value it had then. Its fix line reads: ' +
      'Computed on read, the field stores no value: make it a field of its return type with the same ' +
      '`expression` (computed and stored on write) and aggregate that. Counting records is a different ' +
      'question.',
    JSON_STORED_COLUMN,
    'The per-type row cannot see `multiple: true`, so `count_distinct` over a multi-capable field ' +
      'flagged that way is refused by the declaration: the value is a list stored as JSON, and ' +
      '`count_distinct` compares values for equality, which no two backends do alike for JSON — one ' +
      'counts every row apart, one compares the serialized text, another has no equality for the type ' +
      'and fails at query time.',
    'The same pair is refused later by the doors the member reaches: a dataset\'s by its compile ' +
      '(`400 DATASET_INVALID`), a cube\'s by the analytics door when a query names the measure ' +
      '(`400 INVALID_FIELD`). This rule makes the same refusal where the author is standing. A dotted ' +
      'path is judged on the leaf\'s own declaration, which the compile leg cannot see.',
    ANALYTICS_MEMBER_WALK,
    'Its advisory neighbour `measure-aggregate-incoherent` judges whether a number MEANS anything, so ' +
      '`sum` over a `percent` field is reported by both: an advisory about meaning, and this refusal ' +
      'about the contract.',
  ],
};

const DIMENSION_JSON_STORED_FIELD_REFUSED_EXPLANATION: RuleExplanation = {
  rule: 'dimension-json-stored-field-refused',
  covers: 'why analytics does not group by a JSON-stored column',
  paragraphs: [
    'A dimension is a GROUP KEY: a dataset dimension compiles to a cube dimension whose `sql` is its ' +
      '`field`, and a query that selects it groups by that column. The analytics door refuses a grouped ' +
      'member whose column is JSON-stored with `400 INVALID_FIELD`, before any SQL is built, because a ' +
      'JSON value is no group key the SQL dialects share: one groups each serialized value apart, another ' +
      'refuses the statement. Every report, dashboard or query that selects the dimension gets that ' +
      'refusal instead of an answer, and no selection of it is served as a group.',
    'For a structured-JSON column, store the part of the document you group on in a field of its own ' +
      'and point the dimension at that field. For a multi-value field, filter by one member instead of ' +
      'grouping: a record query on the field\'s object with `where { FIELD: { $contains: VALUE } }` ' +
      'counts or lists the records that hold VALUE, one query per member.',
    JSON_STORED_COLUMN,
    ANALYTICS_MEMBER_WALK,
  ],
};

const DIMENSION_VIRTUAL_FIELD_REFUSED_EXPLANATION: RuleExplanation = {
  rule: 'dimension-virtual-field-refused',
  covers: 'why analytics does not group by a formula field',
  paragraphs: [
    'A dimension is a GROUP KEY: a dataset dimension compiles to a cube dimension whose `sql` is its ' +
      '`field`, and a query that selects it groups (or date-buckets) by that column. A virtual field, a ' +
      '`formula`, is computed on read and never stored, whatever its `returnType`: no driver materialises ' +
      'a column for it, so there is nothing to group by. Every analytics face refuses such a group with ' +
      '`400 INVALID_FIELD` at `groupBy.N`, and the dataset compile refuses a dataset declaring one over its ' +
      'own object with `400 DATASET_INVALID`, so no report, dashboard or query is ever served from it. ' +
      'Before those refusals the group key reached the driver as a column that does not exist, or an ' +
      'engine that aggregates in memory put every row into one null group while the answer looked served.',
    'Denormalise the value: make it a stored field of its own on the object, of the formula\'s ' +
      '`returnType` (`number`, `text`, `boolean`, `date`, `currency` or `percent`) and carrying the same ' +
      '`expression`, which the engine computes and stores on every write, and point the dimension at that ' +
      'stored field. ' +
      'This rule makes the same ' +
      'refusal where the author is standing. A dotted path is judged on the leaf\'s own declaration.',
    ANALYTICS_MEMBER_WALK,
  ],
};

const MEASURE_DURATION_FIELD_TYPE_REFUSED_EXPLANATION: RuleExplanation = {
  rule: 'measure-duration-field-type-refused',
  covers: 'which fields a duration measure measures between',
  paragraphs: [
    'A duration measure, `duration: { from, to, unit }` on a dataset measure, aggregates the time from one ' +
      'field to another on the same record: `avg`, `min`, `max` or `sum` of `to` minus `from`, as a number ' +
      'of `unit`s (seconds, minutes, hours or days). The time between two INSTANTS is the same number on ' +
      'every backend, so both fields must be declared `datetime`. A `date` is a calendar day and a `time` ' +
      'a wall clock, neither one an instant; a `text` holding ISO strings or a number holding epoch values ' +
      'is no instant the database knows, and each SQL family would read it its own way.',
    'So the fix is a `datetime` field of the dataset\'s own object in each slot, by its bare name. A ' +
      'record missing either instant takes no part in the aggregate, and a `to` earlier than its `from` ' +
      'counts as a negative duration.',
    'The dataset compile refuses the same column later, with `400 DATASET_INVALID` when a query is built. ' +
      'This rule makes the same refusal where the author is standing. A name the object does not declare ' +
      'is `dataset-field-unknown`\'s finding, and a field with no declared type is not judged.',
  ],
};

// ── React page props (`validate-react-page-props.ts`) ───────────────────────
// Two ids forward `@objectstack/spec`'s own refusal of a chart prop. The
// verdict quotes it to its head — the key or value, and the schema's rename
// (`schemaRefusalHead()`); the shape note below is shared, and each entry
// names the keys its schema answers with a prescription instead.

/** How a forwarded chart-prop refusal is quoted — the two `<ObjectChart>` schema ids. */
const CHART_PROP_REFUSAL =
  'The prop is judged by PARSING its `@objectstack/spec/ui` schema, never by a second copy of its rules, ' +
  'so the vocabulary, the refinements and the unknown-key handling all arrive from the spec. Only a ' +
  'fully static literal is judged: a value built at run time is unknowable here, not wrong. The verdict ' +
  'quotes the schema\'s refusal to its verdict — the key or value that is wrong, and the schema\'s ' +
  'rename when it has one — and leaves out the sentence on why the key used to be dropped silently.';

const REACT_CHART_DRILLDOWN_INVALID_EXPLANATION: RuleExplanation = {
  rule: 'react-chart-drilldown-invalid',
  covers: 'what an ObjectChart drillDown block accepts',
  paragraphs: [
    '`<ObjectChart drillDown={{…}}>` is checked against `ChartDrillDownSchema`, a closed shape. Until it ' +
      'was closed every key inside it, right or wrong, reached the renderer unchecked, and a misspelling ' +
      'was simply ignored at click time.',
    CHART_PROP_REFUSAL,
    'Keys the schema answers with a prescription rather than a rename, because each is real on another ' +
      'surface: `drilldown` (all lowercase) is `ReportSchema.drilldown`, a boolean on a summary or matrix ' +
      'report, while the chart\'s is `drillDown` and takes an object; `mode` is objectui\'s ' +
      '`object-data-table` drill key, and a chart drill is always the filtered-list kind, so delete it; ' +
      '`report` is a metric or pivot widget capability `<ObjectChart>` does not read; `view` and `sort` ' +
      'are declared by objectui\'s renderer-side type and read by no renderer, so delete them.',
  ],
};

const REACT_CHART_AGGREGATE_INVALID_EXPLANATION: RuleExplanation = {
  rule: 'react-chart-aggregate-invalid',
  covers: 'what an ObjectChart aggregate accepts',
  paragraphs: [
    '`<ObjectChart aggregate={{…}}>` is checked against `ChartAggregateSchema`, a closed shape whose ' +
      '`groupBy` is a bare field name or a closed `{ field, dateGranularity?, alias? }`. Until both were ' +
      'closed an undeclared key was dropped at parse: `groupby` for `groupBy` degraded the chart to a ' +
      'single ungrouped point, `fn` for `function` fell back to the default, and `dateGranularty` for ' +
      '`dateGranularity` cost the date bucketing, all with `build` and `validate` green.',
    CHART_PROP_REFUSAL,
    'When no form of a union matches, the verdict keeps the forms whose complaint is about the value\'s ' +
      'content and drops one whose only complaint is that the whole value is another type — for an object, ' +
      'the bare-field-name form\'s "expected string" — unless every form says only that.',
    'Keys the schema answers with a prescription rather than a rename, because each is real one layer ' +
      'out: on the aggregate, `dateGranularity` and `alias` go inside the structured `groupBy`, `filter` ' +
      'and `objectName` are props of the chart itself, and `measures` is the dataset path\'s (an inline ' +
      'aggregate is one function over one field); inside `groupBy`, `function` belongs on the aggregate ' +
      'and a nested `groupBy` is the one you are already in.',
    'Every refusal the schema, the published react-blocks type and objectui\'s renderer agree on is an ' +
      'error. An absent `groupBy` is a warning, and it is a tolerance, not a supported shape: the ' +
      'aggregate returns one ungrouped row and the chart plots a single point; a single number belongs ' +
      'in an object-metric block. It stays a warning rather than an error only because promoting it is its ' +
      'own step.',
  ],
};

const REACT_CHART_FIELD_UNPROVISIONED_EXPLANATION: RuleExplanation = {
  rule: 'react-chart-field-unprovisioned',
  covers: 'why a chart over an unprovisioned anchor shows nothing',
  paragraphs: [
    UNPROVISIONED_ANCHOR_CAUSE,
    'An `<ObjectChart>` aggregate whose `field` or `groupBy` names such an anchor reads a column that ' +
      'is empty on every row: grouping by it puts every row into one empty bucket, and aggregating it ' +
      'yields nothing. The query does not fail, so the chart renders and says nothing true.',
    'Only a name that resolved BECAUSE it is injected is judged: an author-declared column of the same ' +
      'name maps a remote column the author vouches for and is never reported. The finding is a warning ' +
      'because the rule cannot see the remote table, only that the platform provisions no storage for ' +
      'the anchor.',
    UNPROVISIONED_ANCHOR_REMEDY,
  ],
};

const REACT_BLOCK_NEEDS_RECORD_CONTEXT_EXPLANATION: RuleExplanation = {
  rule: 'react-block-needs-record-context',
  covers: 'why a record block renders empty on a react page',
  paragraphs: [
    'The `record:*` blocks — `<RecordDetails>`, `<RecordHighlights>`, `<RecordRelatedList>`, ' +
      '`<RecordActivity>` and the rest, or `<Block type="record:…">` — render the record that a record ' +
      'page puts in context. A `kind:\'react\'` page never mounts that context, so the block renders ' +
      'empty however it is bound: the renderer does not read its `objectName` or `recordId`.',
    'They were withdrawn from the react tier for that reason, and the finding is an error because no ' +
      'binding makes the block render. A component the page declares itself under the same name ' +
      'shadows the injected one and is not judged. The `fix:` line names the block\'s react-tier ' +
      'replacement, or a record page.',
    'On a react page the record is ordinary React state, so the replacement binds it itself: ' +
      '`<ObjectForm>` by its own `objectName` / `recordId` props, `<ListView>` with the parent binding ' +
      'as an ordinary filter, and a strip or a stage bar by reading the record with ' +
      '`useAdapter().findOne` and laying it out in JSX.',
  ],
};

const REACT_PAGE_SOURCE_UNPARSEABLE_EXPLANATION: RuleExplanation = {
  rule: 'react-page-source-unparseable',
  covers: 'what a react source that does not parse leaves unchecked',
  paragraphs: [
    'A `kind:\'react\'` page\'s source is parsed with TypeScript — never executed — so its component ' +
      'contract can be checked: props, field bindings, chart aggregates. A source with syntax errors is ' +
      'only partially recovered, and the checks read that recovered tree, so a problem in the part the ' +
      'parser could not read is reported by no rule.',
    'It is a warning, not a second syntax verdict. The syntax verdict on a react page is ' +
      '`react-page-syntax`\'s, which transpiles the source with Sucrase, the parser that actually compiles it, ' +
      'and the two parsers accept different sets: an octal literal such as `0755` parses in Sucrase and ' +
      'not in TypeScript, and `with (o) {}` the other way round. Erroring here would fail builds the ' +
      'platform\'s own transpiler accepts.',
  ],
};

// ── List-view sort and search fields (the SORT and SEARCH axes) ─────────────
// `validate-sortable-fields.ts` and `validate-searchable-fields.ts` resolve a
// list view's `sort` and `searchableFields` against one object index, so the
// two axes share their surfaces, their skips and their storage fact.

/** Which declarations the two axes judge, and where they stop (both write it out). */
const LIST_VIEW_FIELD_SKIPS =
  'Not judged, so a miss is never a false finding: an object this stack does not define (it may ' +
  'come from another package), an object with no authored field map (an ADR-0015 external object ' +
  'or an introspected datasource), and a registry-injected system column such as `created_at`, ' +
  'which exists at runtime but is never in authored `fields` — whose one question, on an external ' +
  'object, is the matching `*-unprovisioned` warning\'s.';

/**
 * The storage fact behind the two virtual-entry ids (`sort-field-unsortable`,
 * `searchable-field-unsearchable`). The rule files share its verdict clause,
 * `virtualFieldClause()`.
 */
const VIRTUAL_FIELD_STORAGE =
  'A `formula` field\'s value is computed on read and never stored, so no driver materializes a ' +
  'column for it. Virtuality is judged by the spec\'s storage predicate (`isVirtualSearchField`, ' +
  '`SEARCH_VIRTUAL_TYPES`: `formula` alone), the one the REST ingress and the engine read, so the ' +
  'linter and the runtime cannot disagree. `summary` and `autonumber` are not judged: they are ' +
  'stored (the engine maintains the one and assigns the other), and the spec\'s ' +
  '`COMPUTED_VALUE_TYPES` that groups them with `formula` is the write contract, not a storage ' +
  'fact.';

/** What a list view's `searchableFields` becomes at request time (the three search ids). */
const SEARCH_FIELDS_ECHO =
  'A list view\'s `searchableFields` narrows the object\'s searchable set (ADR-0061): clients echo ' +
  'it verbatim as the `$searchFields` override on every toolbar search, and the REST ingress ' +
  '(`assertSearchFieldsAreSearchable`) refuses an entry outside the object\'s allowed set with ' +
  '`400 INVALID_FIELD` — the whole toolbar search, for every role. A `<ListView searchableFields>` ' +
  'prop on a react page is judged by the same core. The object\'s own `searchableFields` is the ' +
  'canonical set.';

const SORT_FIELD_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'sort-field-unknown',
  covers: 'why an unknown sort field breaks the whole view',
  paragraphs: [
    'A list view\'s `sort` is the ORDER BY its FIRST fetch carries. A name that is not a field of ' +
      'the bound object is refused at the REST ingress (`assertSortFieldsExist`), not dropped: every ' +
      'load of the view answers `400 INVALID_SORT`, and the cause is an authoring typo made long ' +
      'before. `ListViewSchema.sort` types the name as a bare string, so the parse cannot see it.',
    'The name is judged on its HEAD segment, as the ingress gate judges it, so the two agree about ' +
      'which names are unknown; a dotted name with a known head passes here and is refused at request ' +
      'time, because `sort` reaches only the object\'s own columns.',
    'Walked: an object\'s built-in `listViews`, a `defineView` aggregate\'s `list` and `listViews`, a ' +
      'flattened list overlay (a `views[]` entry with `viewKind: \'list\'`, the shape ' +
      '`PUT /api/v1/meta/view` carries) and a ViewItem record\'s `config`. A report\'s ordering, a ' +
      'dashboard widget\'s `sortBy` and flow nodes have no field-name sort to judge here.',
    LIST_VIEW_FIELD_SKIPS,
  ],
};

const SORT_FIELD_UNSORTABLE_EXPLANATION: RuleExplanation = {
  rule: 'sort-field-unsortable',
  covers: 'why a formula or `sortable: false` field cannot sort',
  paragraphs: [
    VIRTUAL_FIELD_STORAGE,
    'Measured before the runtime refused it: an ORDER BY over a formula returned \'asc\' and \'desc\' ' +
      'in byte-identical row order, carrying the very values it was asked to order by, unordered, ' +
      'under a success. Both runtime doors now refuse it with `400 INVALID_SORT` — the REST ingress ' +
      '(`assertSortFieldsExist`) and the engine (`assertOrderByIsMaterializable`) — so the declaration ' +
      'breaks the view\'s first fetch, and every fetch after it.',
    'A stored field whose author declared `sortable: false` is refused the same way at the REST ingress ' +
      '(`400 INVALID_SORT`, "a field that declares `sortable: false`"), though a column stands behind it: ' +
      'the key says what the platform offers, so the list header and the Sort picker do not offer it and ' +
      'the Data API does not perform it. Both verdicts are the served sortability projection\'s ' +
      '`sortable: false`, which this rule reads, so it and the door agree. A list view\'s sort and every ' +
      'stored page sort (a block\'s `sort` or `dataSource.sort`, a list page\'s `interfaceConfig.sort`, an ' +
      'app page\'s `record.sort`) are judged. Sort by another field, or remove `sortable: false`.',
    LIST_VIEW_FIELD_SKIPS,
  ],
};

const SORT_FIELD_UNPROVISIONED_EXPLANATION: RuleExplanation = {
  rule: 'sort-field-unprovisioned',
  covers: 'why sorting by an unprovisioned anchor loses the order',
  paragraphs: [
    UNPROVISIONED_ANCHOR_CAUSE,
    'Measured on a federated object over a real remote table: the ORDER BY reaches the driver, finds ' +
      'no column and is dropped, so \'asc\' and \'desc\' return byte-identical row order under a 200 ' +
      'while the same query on a real column reverses. Unlike the two other sort ids nothing refuses ' +
      'it — the REST ingress and the engine judge only `formula` — so the view\'s first fetch and every ' +
      'fetch after it answer in an arbitrary order, which `limit` / `offset` then slice into an ' +
      'arbitrary page.',
    'Only an undotted name that resolved BECAUSE it is injected is judged: an author-declared column ' +
      'of the same name is one the author vouches for, and a dotted sort name is refused by the ' +
      'ingress gate on its own. The rule is a warning because it cannot see the remote table, only ' +
      'that the platform provisions no storage.',
    UNPROVISIONED_ANCHOR_REMEDY,
  ],
};

/**
 * [#32449] The table's rows in words — shared by the two authoring surfaces
 * whose declarations reach the engine's `aggregate` door (an `object-grid`'s
 * `aggregations`, a list view's column summaries). Written by hand from
 * `AGGREGATE_FIELD_TYPE_COMPATIBILITY`: the rules' tests check that its key
 * facts are present, not that its type lists equal the table's.
 */
const AGGREGATE_PAIR_ROWS =
  'Before that door, the same pair answered a number that depends on the backend: `sum` over a text ' +
  'field read `0`, `sum` over a `datetime` added the years on SQLite, and PostgreSQL had no such ' +
  'function. `sum` accepts number, currency, rating, slider, progress, summary, boolean and toggle; ' +
  '`avg` the same plus percent; `min` and `max` the numeric types, date, datetime, time, boolean and ' +
  'toggle (an extreme of a date is the earliest or latest value, drawn as the field draws it) — never ' +
  'text, option values or references, whose order is collation-dependent. `count_distinct` accepts ' +
  'every type except the JSON-stored ones (json, composite, repeater, record, location, address, ' +
  'vector, multiselect, checkboxes, tags) and a field declared `multiple: true`, whose values no two ' +
  'backends compare alike; `count` accepts every type.';

const GRID_AGGREGATION_FIELD_TYPE_REFUSED_EXPLANATION: RuleExplanation = {
  rule: 'grid-aggregation-field-type-refused',
  covers: 'why a grouped grid cannot aggregate that field that way',
  paragraphs: [
    'An `object-grid` block\'s `aggregations` (`[{ field, type }]`) are the per-group numbers a grouped ' +
      'grid draws in its group headers, answered by ONE aggregate query on the server. The engine\'s ' +
      '`aggregate` door asks the aggregate × field-type table (`AGGREGATE_FIELD_TYPE_COMPATIBILITY`, ' +
      '`@objectstack/spec/data`) about every pair and refuses one it refuses with `400 INVALID_FIELD`, so ' +
      'such an aggregation breaks the grid\'s grouped load, and every load after it. A grid handed its ' +
      'rows (`data.provider: \'value\'`) groups them in the browser instead and draws a figure the pair ' +
      'cannot mean, `0` for a text sum; the declaration is refused either way.',
    AGGREGATE_PAIR_ROWS,
    'The fix is a field of a type the function accepts, or a function the field accepts. A `formula` ' +
      'field stores no value, whatever its `returnType`, so a total over it has to be STORED, and its fix ' +
      'line reads: Computed on read, the field stores no value: make it a field of its return type with the ' +
      'same `expression` (computed and stored on write) and aggregate that. Counting records is a ' +
      'different question. The block is bound by its `dataSource.object`, else ' +
      '`properties.objectName`; an object this stack does not define, a field that does not resolve, a ' +
      'dotted path, a field two packages define at the same priority, and a field with no declared ' +
      'type (or one outside `FieldType`) are not judged here.',
  ],
};

const SEARCHABLE_FIELD_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'searchable-field-unknown',
  covers: 'what a stale searchableFields entry does',
  paragraphs: [
    '`searchableFields` is an array of bare strings on the object and on a list view, so the parse ' +
      'never checks that an entry resolves. The engine tolerates a stale one — `resolveSearchFields` ' +
      'filters the declaration down to fields that exist — and that tolerance hides it: with some ' +
      'entries stale, search scans a narrower set than declared and a record that should match does ' +
      'not; with every entry stale, resolution falls through to the AUTO-DEFAULT set, which the ' +
      'author never wrote.',
    SEARCH_FIELDS_ECHO,
    'A dotted entry is judged too, unlike in other field rules: search matches the field map by exact ' +
      'string, so `owner_id.name` is dropped exactly like a typo.',
    LIST_VIEW_FIELD_SKIPS,
  ],
};

const SEARCHABLE_FIELD_UNSEARCHABLE_EXPLANATION: RuleExplanation = {
  rule: 'searchable-field-unsearchable',
  covers: 'which searchableFields entries the runtime refuses',
  paragraphs: [
    SEARCH_FIELDS_ECHO,
    // Held equal to `SEARCHABLE_TEXTUAL_TYPES` + `SEARCHABLE_ENUM_TYPES`, and its flag exclusions to
    // `SEARCH_FLAG_EXCLUDED_TYPES`, by the rule's tests.
    'The allowed set is computed by the function the ingress and the engine consult ' +
      '(`resolveSearchFieldResolution`): the object\'s declared `searchableFields` when it declares ' +
      'them, otherwise the AUTO-DEFAULT set — its text-like columns (text / email / phone / url / ' +
      'autonumber / textarea / markdown / select), never a system/audit column or a hidden field, plus ' +
      'every field the object marks `searchable: true`, of any type but `secret` / `password` / ' +
      '`vector`. A `lookup` or `master_detail` column stores only the referenced record\'s id, so the ' +
      'default never picks it and marking it `searchable: true` scans that id, never the title: to ' +
      'search by the related record\'s title, mirror it onto a stored text field and declare that. ' +
      'Declaring `searchableFields` on the object chooses its set explicitly (a field\'s own ' +
      '`searchable` is then not read), and a ' +
      'view then narrows that set, never widens it (ADR-0061). The verdict quotes at most three names ' +
      'of a declared set.',
    VIRTUAL_FIELD_STORAGE,
    'A formula entry is refused on EVERY surface, the object\'s own set included — the REST ingress ' +
      'answers `400 INVALID_FIELD`, the same answer a stale entry gets: measured, it ' +
      'matched 0 rows on driver-memory, and 0 rows with no error on driver-sql. Otherwise, apart ' +
      'from a credential entry, the object\'s own `searchableFields` is existence-only: its declared ' +
      'branch scans any stored column, so a json or lookup column declared there is a narrow choice ' +
      'the engine executes, not a finding. A system column outside the allowed set is not judged ' +
      'either: its runtime metadata is registry-owned and invisible here.',
    'A `secret` or `password` entry is refused on EVERY surface as well, the object\'s own set ' +
      'included. The engine leaves every credential column out of the set a search scans (ADR-0100), ' +
      'an author-declared one included, and says nothing: a declaration naming one scans a narrower ' +
      'set than written, and one naming only credential fields falls through to the AUTO-DEFAULT ' +
      'set. A list view naming one is refused with `400 INVALID_FIELD` when the object\'s set is the ' +
      'auto-default, which never admits a credential type; when the object declares the entry, the ' +
      'REST ingress admits it and the engine withholds it, so a view naming only credential fields ' +
      'searches the object\'s whole set. Credential types are judged by the spec\'s ' +
      '`isCredentialFieldType`, the predicate the engine\'s credential collector reads, with no ' +
      'better-auth exemption: the read mask spares a better-auth `password`, the search withhold ' +
      'does not. An error, as a formula entry is: the entry can never match, and the narrowing is ' +
      'otherwise silent. The one fix is to drop it — mirroring the value onto a searchable column ' +
      'would publish what the withhold protects.',
  ],
};

const SEARCHABLE_FIELD_UNPROVISIONED_EXPLANATION: RuleExplanation = {
  rule: 'searchable-field-unprovisioned',
  covers: 'why searching an unprovisioned anchor matches nothing',
  paragraphs: [
    UNPROVISIONED_ANCHOR_CAUSE,
    'Existence says yes — the anchor is a registry-injected column — so the entry survives into the ' +
      'resolved allow-list. On a list view it is echoed as the `$searchFields` override, so every ' +
      'toolbar search on the list scans a column that is empty on every record: it reads as search ' +
      'coverage and matches nothing. On the object\'s own set, search scans it on every record and ' +
      'never matches, so the searchable set is narrower than it declares — and if it is the only ' +
      'entry that resolves, the set scans nothing at all.',
    'Only a name that resolved BECAUSE it is injected is judged: an author-declared column of the ' +
      'same name is one the author vouches for. The rule is a warning because it cannot see the ' +
      'remote table, only that the platform provisions no storage.',
    UNPROVISIONED_ANCHOR_REMEDY,
  ],
};

// ── Metadata-form predicate paths (`validate-predicate-path-refs.ts`) ───────
// A metadata-editing form's `visibleWhen` predicate, judged against the schema
// of the metadata type the form edits; the three ids share the scope.

/** Which predicates the three ids judge, and the oracle they ask (all three). */
const PREDICATE_FORM_SCOPE =
  'Judged: the `visibleWhen` predicates on a metadata-editing form — a `views[]` ' +
  'form, its default `form` or a `formViews` entry whose data source is `{ provider: \'schema\', ' +
  'schemaId }` — on its sections and fields, nested repeater rows included, where `data` is rebound ' +
  'to the ROW. A path is resolved against the Zod schema of the metadata type the form edits ' +
  '(`getMetadataTypeSchema(schemaId)`, the entry `saveMetaItem` validates the saved row against), ' +
  'never asked of CEL. A form bound to an ObjectQL object (`record.*`) is not judged: lookup ' +
  'traversal, injected columns and formula outputs leave that set open, and an error-level gate ' +
  'over an open set refuses good metadata.';

/** What a predicate that resolves to nothing does in the console (the two resolution ids). */
const PREDICATE_FAIL_OPEN =
  'A reference that resolves to nothing makes the predicate unevaluable, and the console\'s ' +
  'evaluator then fails OPEN — its settled behaviour: the element renders unconditionally, ' +
  'pixel-identical to one carrying no predicate at all, so nothing tells the author the condition ' +
  'is dead.';

const PREDICATE_PATH_UNRESOLVED_EXPLANATION: RuleExplanation = {
  rule: 'predicate-path-unresolved',
  covers: 'how a predicate path is resolved, and where it stops',
  paragraphs: [
    PREDICATE_FAIL_OPEN,
    'Every reference must resolve against the schema the form edits. A `data.`-rooted path is walked ' +
      'segment by segment through that schema; the first segment it does not declare at that point is the ' +
      'verdict, and the `fix:` line names the nearest declared key, or up to twelve of the keys declared ' +
      'there. The syntax rules cannot see this: `data.tpye == \'formula\'` parses, is rooted, and is ' +
      'rooted on the right root.',
    PREDICATE_FORM_SCOPE,
    'Where the walk stops — a missed catch, never a false error: a scope that is not key-bearing (a ' +
      'record map\'s values, `unknown`, `any`, an array reached by `.`), below which nothing is ' +
      'judged; a record map\'s KEY segment (`data.fields.acme` accepts any `acme`); index access ' +
      '(`data.x[\'y\']`); a predicate that does not parse (`visibility-predicate-syntax` reports it); ' +
      'and a `schemaId` that resolves to no schema.',
  ],
};

const PREDICATE_PATH_UNROOTED_EXPLANATION: RuleExplanation = {
  rule: 'predicate-path-unrooted',
  covers: 'why a bare schema key in a form predicate never matches',
  paragraphs: [
    'A metadata-editing form binds the row under edit as `data`, at every depth — inside a repeater ' +
      '`data` is the ROW, still spelled `data`: there is no implicit row scope — and never flattens its ' +
      'values to top level. A bare identifier that IS a key of the edited schema is that key with its ' +
      'root dropped: it resolves to nothing.',
    PREDICATE_FAIL_OPEN,
    'Narrower than `visibility-bare-identifier` on purpose: the schema-key membership makes the ' +
      'verdict unambiguous, and it reaches an identifier CEL itself declares, such as `type`, which ' +
      'the strict CEL checker reports as an overload rather than an unknown variable. Not reported: a ' +
      'comprehension-macro variable (`data.tags.all(t, …)`), and a word used only as the bare right ' +
      'operand of `==` / `!=`, which is `predicate-rhs-path-shaped`\'s literal slot.',
    PREDICATE_FORM_SCOPE,
  ],
};

const PREDICATE_RHS_PATH_SHAPED_EXPLANATION: RuleExplanation = {
  rule: 'predicate-rhs-path-shaped',
  covers: 'why the right side of == or != is a literal',
  paragraphs: [
    'The metadata-admin evaluator resolves the LEFT side of `==` / `!=` as a path and hands the RIGHT ' +
      'side to its literal parser, which returns anything it does not recognise as a literal ' +
      'verbatim. So `data.a == data.b` compares `data.a` against the string "data.b": it is FALSE ' +
      'however equal the two values are — an `==` written this way hides the element on every row — ' +
      'and `data.a != data.b` is correspondingly TRUE. The supported subset is `path == \'literal\'` ' +
      'and `path != \'literal\'`, nothing wider, and the evaluator says so only in a development build.',
    'Two severities under one id. A dotted chain is an error: nobody writes one meaning its text, so ' +
      'there is no reading under which it worked. A bare word (`status == active`) is a warning: it ' +
      'compares as the text today, which is usually what was meant, but it is outside the subset and ' +
      'breaks when this surface moves to the real CEL evaluator, where a bare `active` is an ' +
      'undeclared reference.',
    'The bare word also reads as a `data.` root someone dropped, so the finding carries both ' +
      'readings and the `fix:` line names both spellings: quote the word (`== \'active\'`), which is ' +
      'what the surface renders today and so changes no behaviour, or move the field to the LEFT with a ' +
      'literal on the right (`data.active == \'yes\'`). Adding the root in place (`== data.active`) ' +
      'is not one of them: it is a path on the right, this id\'s error arm, parsed as the literal string ' +
      '"data.active" and so FALSE on every row. There is no spelling that compares two paths here. For ' +
      'that one position `visibility-bare-identifier` and `predicate-path-unrooted` stand down, so the ' +
      'author gets one prescription rather than three contradicting ones.',
    'The right-hand grammar is the console\'s own path-shaped-literal pattern, so the producer and the ' +
      'renderer refuse and warn about the same set; `true`, `false`, `null`, numbers and quoted strings ' +
      'are literals and never reported. The check asks about a POSITION, not a resolution, so it runs ' +
      'even where the form\'s schema is unknown.',
  ],
};

// ── List-view bulk dispatch (`validate-action-dispatch-contract.ts`) ────────

const ACTION_DISPATCH_CONTRACT_MISMATCH_EXPLANATION: RuleExplanation = {
  rule: 'action-dispatch-contract-mismatch',
  covers: 'how the two bulk wirings call an action',
  paragraphs: [
    'A selection can run one declared action two ways, and they hand the same body OPPOSITE input. ' +
      'The action placed at `selection` is `execution: \'perRecord\'`: the renderer ' +
      'promotes the action to a def and dispatches it ONCE PER selected row, each call carrying that ' +
      'row\'s `recordId` and no `_selectedIds`. A `bulkActionDefs` entry with ' +
      '`execution: \'aggregate\'` dispatches ONCE for the whole selection, with every selected id in ' +
      '`params._selectedIds` and no `recordId`.',
    'Wired against its declaration, a body misreads its input in silence: one written for the ' +
      'aggregate call reads `_selectedIds` as `undefined` on every per-row call, falls through to its ' +
      'single-record branch and reports success for one row of the selection; one written per record ' +
      'finds no `recordId` on the single aggregate call and throws its own "nothing selected", which ' +
      'reads like a selection bug rather than a wiring one.',
    'Nothing refuses it at runtime: `recordId` and `_selectedIds` are both builtin action params ' +
      '(ADR-0104), so the strict params gate admits either bag, and no single parse sees both ends — ' +
      'an aggregate def lives on the view, the declaration on the action. The verdict names both contracts ' +
      'because the fix is a choice between them.',
    'To fix it, pick the contract the body is actually written for and make both ends say it: change the ' +
      'action\'s `execution` to the wiring\'s when the body was written for the wiring, or rewire it ' +
      '(the `selection` location or the view\'s def) to the declaration when it was written for the declaration. If the two wirings are both wanted, ' +
      'they are two actions: one call and N calls have different side effects, which is why the platform ' +
      'will not silently unify them.',
    'Not reported: an action that declares no `execution` (undeclared is not defaulted to either ' +
      'contract; the ADR-0087 migration `action-bulk-dispatch-contract-undeclared` derives ' +
      'declarations where a wiring is unambiguous); a name declared with different contracts, or ' +
      'declared in one place and undeclared in another, anywhere in the stack\'s one action namespace; ' +
      'an `update` / `delete` def or a hand-inlined `actionDef`; and a name that resolves to no action ' +
      '(`action-name-undefined`).',
  ],
};

// ── Page component types (`validate-component-types.ts`) ────────────────────

const COMPONENT_TYPE_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'component-type-unknown',
  covers: 'which component types the platform vocabulary closes',
  paragraphs: [
    '`PageComponentSchema.type` accepts a standard component type or any string, so an arbitrary ' +
      'string parses — on purpose: plugin widgets (`mcp:connect-agent`), kebab SDUI blocks (`flex`, ' +
      '`page-header`) and dot shapes (`custom.widget`) depend on that open arm. What it also ' +
      'swallowed was a typo inside the spec\'s OWN namespaces: `global:serch` validated clean on every ' +
      'authoring command, and the console drew the component-placeholder scaffold in front of the end ' +
      'user.',
    'So a `type` inside a namespace the standard vocabulary populates (derived from the enum, never ' +
      'restated) must be a type the spec answers for — an enum member, a `ComponentPropsMap` row or a ' +
      'registered string-arm type — and the verdict names the closest declared spellings. A type ' +
      'outside those namespaces is untouched. It was an error from birth because the in-repo page ' +
      'corpus was measured clean first. A source-authored (`kind: \'react\'`) page is not walked.',
    'A custom component registered by your own plugin belongs in its own namespace (`my-plugin:…`), so it ' +
      'cannot be mistaken for platform vocabulary: a reserved namespace is closed to it.',
    'A RETIRED type (`RETIRED_PAGE_COMPONENT_TYPES`) is reported by exact name, before the namespace ' +
      'check, because a retirement can take its namespace with it: `user:profile` was the `user:` ' +
      'namespace\'s only member. The verdict quotes the head of the retirement\'s prescription and the ' +
      '`fix:` line its "delete the …" sentence; the page cannot validate or publish while the node is ' +
      'present. The whole prescription — what replaces the type, or that nothing does — is the parse door\'s ' +
      'refusal of the same name, which `os validate` and `os build` print, and the kept ' +
      '`ComponentPropsMap` row carries it too: one copy, never restated here.',
  ],
};

// ── Page component props and print pages (`validate-component-props.ts`, `validate-print-page-blocks.ts`) ──

const COMPONENT_PROPS_INVALID_EXPLANATION: RuleExplanation = {
  rule: 'component-props-invalid',
  covers: 'why a page component\'s props are refused',
  paragraphs: [
    'A page component\'s `properties` is an untyped bag at the parse, and the renderer spreads whatever ' +
      'it carries. Each type\'s typed props schema is its row in `ComponentPropsMap` ' +
      '(`@objectstack/spec/ui`), and this rule judges the bag against that row: a value the schema ' +
      'rejects is refused at the value\'s own path, and the verdict carries the schema\'s own account of ' +
      'what it expected. A key the schema does not declare at all is `component-props-unknown-key`\'s ' +
      'finding, not this one.',
    'It is an error on every authoring door — `os validate`, `os build`, `os lint` and the metadata ' +
      'save door (Studio, REST, MCP), judged page by page — so the stack does not pass and the page does ' +
      'not save until its props are ones the schema accepts. A stored page keeps loading and serving: ' +
      'only its next save is judged.',
    'The fix belongs to the PAGE in almost every case: write the value the verdict asks for. Correct ' +
      'the schema instead only when the component really does honour what is written — then the ' +
      'declaration is what is wrong, and the change makes the declaration and the renderer agree.',
    'Two verdicts of this id carry their own fix. A RETIRED key is refused with its retirement\'s ' +
      'prescription, and the fix is the rename or removal it names, never a schema change: the props ' +
      'schema keeps a retired key only to refuse it, so re-declaring it would undo the retirement. And a ' +
      'block that reads its records from the node-level `dataSource` binding (`element:record_picker`, ' +
      '`element:number`, `element:repeater`) must name its object there — `dataSource: { object: NAME }`, ' +
      'a sibling of `type`, not a key inside `properties`, where a flat `object` is retired and read by ' +
      'nothing.',
  ],
};

const PRINT_PAGE_BLOCK_UNPRINTABLE_EXPLANATION: RuleExplanation = {
  rule: 'print-page-block-unprintable',
  covers: 'which blocks a print page may hold',
  paragraphs: [
    'A page that declares `print` is a document, and a document prints only what it draws in full. So ' +
      'every block in it, at any depth — every region, a container\'s `children`, a card\'s `footer`, a ' +
      'tab or accordion panel — must come from the printable block subset the spec declares ' +
      '(`PRINTABLE_PAGE_COMPONENT_TYPES`, `@objectstack/spec/ui`). The subset is an allow list: a type ' +
      'the platform vocabulary does not declare at all, such as a plugin widget or an SDUI layout block, ' +
      'is refused too, because nothing answers for how it prints.',
    // Held equal to `PRINTABLE_PAGE_COMPONENT_TYPES` (`@objectstack/spec/ui`) by the rule's test.
    'The printable blocks: `page:section`, `page:card`, `page:footer`, `record:details`, ' +
      '`record:highlights`, `record:line_items`, `element:text`, `element:image`, `element:divider`, ' +
      '`element:definition-list`, `element:repeater`, `element:number`, `object-metric`.',
    'Every other declared type is refused for one of three reasons, and the verdict names the one for ' +
      'the block it reports: the block draws a window of its rows (a page, a `limit`, the nodes a viewer ' +
      'expanded), so a printed copy carries only part of the data; it lays itself out to the screen ' +
      '(docked panels, boards, canvases sized to the viewport); or it has no printable content of its ' +
      'own (a control, an input, shell chrome, a panel switcher, per-viewer state). A retired type is ' +
      'refused by name at the parse and reported by `component-type-unknown`, not here.',
    'It is an error on every authoring door — `os validate`, `os build`, `os lint` and the metadata ' +
      'save door (Studio, REST, MCP) — so the page does not validate or save until the block is ' +
      'replaced with a printable one or removed. A page that is not a document should not declare ' +
      '`print`: delete the declaration and the subset no longer applies.',
  ],
};

// ── Page variables (`validate-page-variables.ts`) ───────────────────────────

const PAGE_VARIABLE_NAME_DUPLICATE_EXPLANATION: RuleExplanation = {
  rule: 'page-variable-name-duplicate',
  covers: 'why a page variable name may be declared only once',
  paragraphs: [
    'A page variable is page-local state that predicates read as `page.NAME` and an element writes ' +
      'through its `source` binding. The console seeds the page\'s variable store from the declarations ' +
      'in order, so a second declaration of the same name silently replaces the first: the first one\'s ' +
      '`type` and `defaultValue` are gone, and nothing says so.',
    'It is an error on every authoring door — `os validate`, `os build`, `os lint` and the page save ' +
      'door (Studio, REST, MCP), including a draft\'s diagnostics and its publish. Rename one of the two ' +
      'or remove the duplicate. A stored page keeps loading and serving; only its next save is judged.',
  ],
};

const PAGE_VARIABLE_NAME_EMPTY_EXPLANATION: RuleExplanation = {
  rule: 'page-variable-name-empty',
  covers: 'why a page variable needs a name',
  paragraphs: [
    'A page variable is reached only by its name: predicates read it as `page.NAME`, and an element ' +
      'writes it through its `source` binding. A declaration whose name is empty or blank can be neither ' +
      'read nor written, so it is a declaration that does nothing while looking like one that works.',
    'It is an error on every authoring door — `os validate`, `os build`, `os lint` and the page save ' +
      'door (Studio, REST, MCP), including a draft\'s diagnostics and its publish. Name the variable or ' +
      'remove the entry.',
  ],
};

const PAGE_VARIABLE_DEFAULT_TYPE_EXPLANATION: RuleExplanation = {
  rule: 'page-variable-default-type',
  covers: 'which `defaultValue` each page variable type admits',
  paragraphs: [
    'A page variable starts with its `defaultValue`, or with its type\'s empty value when the default ' +
      'is omitted: `\'\'` for `string` and `record_id`, `0` for `number`, `false` for `boolean`, `{}` ' +
      'for `object`, `[]` for `array`. A default of another kind — `defaultValue: "abc"` on a `number` ' +
      'variable — is seeded as written, so every predicate that reads it compares the wrong kind of ' +
      'value while the declaration claims otherwise.',
    'Admitted: a string for `string` and `record_id`, a finite number for `number`, `true` or `false` ' +
      'for `boolean`, a plain object for `object`, an array for `array`, and `null` for any type ' +
      '("no value yet"). A variable with no `type` is a `string` variable, as the schema defaults it.',
    'It is an error on every authoring door — `os validate`, `os build`, `os lint` and the page save ' +
      'door (Studio, REST, MCP), including a draft\'s diagnostics and its publish. Fix the default, omit ' +
      'it, or declare the type the default really has.',
  ],
};

const PAGE_VARIABLE_SOURCE_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'page-variable-source-unknown',
  covers: 'what a page variable `source` must name',
  paragraphs: [
    'A page variable\'s `source` is the `id` of the component that writes it — a record picker or a ' +
      'text input on the same page. The console binds the writer by comparing that `id` exactly, so a ' +
      '`source` no component on the page carries binds nothing: no element ever writes the variable, ' +
      'and it keeps its default for as long as the page is open while the author believes it is fed.',
    'It is an error on every authoring door — `os validate`, `os build`, `os lint` and the page save ' +
      'door (Studio, REST, MCP), including a draft\'s diagnostics and its publish. Set `source` to the ' +
      'writer\'s `id` (components nested inside a container count), give the writer that `id`, or drop ' +
      '`source` when nothing on the page writes the variable. A page authored as `source` code ' +
      '(`kind: \'react\'` or `\'html\'`) is not judged, because its components live in the code.',
  ],
};

// ── Filter comparands (`validate-preset-comparands.ts`) ────────────────────

const FILTER_PRESET_COMPARAND_EXPLANATION: RuleExplanation = {
  rule: 'filter-preset-comparand',
  covers: 'where a date-range preset name is understood',
  paragraphs: [
    'The 13 dashboard date-range presets (`last_30_days`, `this_quarter`, …) are real names only in ' +
      'the dashboard date-filter positions — `dateRange.defaultRange` and a date global filter\'s ' +
      '`defaultValue` — where the console lowers them to `{date-macro}` bounds before any query. As a ' +
      'bare filter comparand nothing resolves them: a declared `date` / `datetime` field refuses the ' +
      'query at the engine (`INVALID_FILTER`, 400), and any other column compares the literal string. ' +
      'Measured before the refusal: `$gte "last_30_days"` answered 200 with 0 rows where ' +
      '`{30_days_ago}` found 38.',
    'Two arms. An ordering position — `$gt` / `$gte` / `$lt` / `$lte`, a `$between` endpoint, and ' +
      'their infix and view-rule spellings — is refused on any column: an ordered comparison against a ' +
      'preset name has no legitimate reading. An equality or membership position — bare, `$eq` / ' +
      '`$ne`, `$in` / `$nin` and their spellings — is refused only on a declared `date` / `datetime` ' +
      'field, because a picklist column may store a value named like a preset. A bare value is ' +
      'reported under the operator it lowers to, `$eq`.',
    'The fix is the preset\'s `{date-macro}` window, which the verdict names — ' +
      '`{ $between: [START, END] }`, its first day through its last, and a rolling preset\'s last day ' +
      'is `{today}` — or an ISO date. The schema ' +
      'door refuses the Mongo-shape ordering positions too, with the whole explanation in its ' +
      'refusal; this rule also reaches view filter rules and filter-array triples, which no condition ' +
      'parse touches, and is the one door for the equality arm.',
    'Not judged: a filter no ancestor binds to an object, an object or dataset the stack does not ' +
      'declare, a `time` field, and a field the object does not declare (the `*-filter-field-unknown` ' +
      'rules\' finding).',
  ],
};

// ── Filter placeholders (`validate-filter-tokens.ts`) ──────────────────────

const FILTER_TOKEN_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'filter-token-unknown',
  covers: 'which placeholders a filter value resolves',
  paragraphs: [
    'A filter value travels as JSON, so a user- or time-scoped filter writes a placeholder that is ' +
      'resolved just before the query: `{ owner_id: \'{current_user_id}\', created_at: { $gte: ' +
      '\'{week_start}\' } }`. Only a whole-string placeholder counts (`{token}`, or `${token}`); a value ' +
      'that merely contains braces is left alone.',
    // The context tokens and the period keys are held equal to `CONTEXT_TOKENS` and
    // `PERIOD_KEY_TOKENS` (`@objectstack/spec/data`) by the rule's test.
    'Three vocabularies resolve in a filter value. The context tokens: `{current_user_id}`, ' +
      '`{current_org_id}`. The date macros: the instants `{today}`, `{yesterday}`, `{tomorrow}` and ' +
      '`{now}`; the start and end of the current, last or next week, month, quarter or year ' +
      '(`{current_quarter_start}`, `{last_year_end}`), with bare aliases for the current period ' +
      '(`{week_start}`, `{month_end}`); and counted offsets in minutes, hours, days, weeks, months or ' +
      'years (`{30_days_ago}`, `{2_weeks_from_now}`). The period keys: `{current_iso_week}`, the ' +
      'current ISO week\'s key such as `2026-W47`, which is text, not a date, for a field that stores ' +
      'ISO week keys.',
    'Anything else does not resolve: the data engine refuses the query (`FILTER_TOKEN_UNKNOWN`, 400) ' +
      'rather than compare the placeholder as a literal string, so the surface never shows the data the ' +
      'filter meant. The rule makes that an error at build time, where an author — or an AI correcting ' +
      'from `os validate` — sees it before anyone opens the surface. A near miss spelled the way ' +
      'another part of the platform spells it (`{current_user}`, `{user_id}`, ' +
      '`{current_organization_id}`) gets a "Did you mean" naming the token meant. A literal value that ' +
      'really looks like a placeholder cannot be filtered on: rename the value.',
    'The record-context token `{record_id}` is the id of the record a `type: \'record\'` page shows, ' +
      'so it resolves only in a filter on a component of such a page. Every other surface this rule ' +
      'walks — list views and the rest of an object definition, dashboard widgets, reports, datasets, ' +
      'apps, and `home`, `app`, `utility` and `list` pages — has no record in context, and there the ' +
      'server refuses the query rather than count every record or none. Move the filter onto a record ' +
      'page\'s component, filter on a concrete id, or scope to the signed-in user with ' +
      '`{current_user_id}`.',
    'Walked: the `filter`, `filters` and `runtimeFilter` subtrees of dashboards, objects, views, ' +
      'reports, datasets, pages and apps. Not walked: navigation `recordId` and `params`, which resolve ' +
      'the app-context selector vocabulary, not a filter\'s.',
  ],
};

// ── Approval approvers (`validate-approval-approvers.ts`) ───────────────────

/**
 * How an operator populates `sys_user.manager_id` — the `manager` arm's
 * remedy, which its `fix:` line printed whole until it became one line. The
 * measurement behind each graded route is the docblock above `MANAGER_ONLY_FIX`
 * in `validate-approval-approvers.ts`; this is the one printed copy.
 */
const MANAGER_ONLY_REMEDY =
  'sys_user.manager_id is not a profile column — the data API\'s managed-update whitelist is ' +
  '{name, image, locale} and the column is readonly on the user form, so it is never populated by ' +
  'editing the user in the Console. It has a dedicated admin operation instead: a platform admin ' +
  'uses Set Manager (Setup → Users, from the user\'s row menu or record header) or POSTs ' +
  '{ userId, managerId } to /api/v1/auth/admin/set-user-manager, with managerId set to null ' +
  'to clear the link.';

/** The routes an operator can actually take, GRADED — the paragraph after {@link MANAGER_ONLY_REMEDY}. */
const MANAGER_ONLY_ROUTES =
  'That endpoint is the route this platform gives you, and it refuses a link that would make a ' +
  'user their own manager, close a cycle, run past the chain depth cap, or point across an ' +
  'organization boundary. For many users at once, the admin bulk import ' +
  '(POST /api/v1/auth/admin/import-users) reads a manager_id column holding the manager\'s ' +
  'email address, or phone number where phone sign-in is enabled — someone in the same file or ' +
  'an existing user — and links each row once every row in the file exists, through those same ' +
  'refusals; a link it cannot make is reported on that row\'s manager result and never fails the ' +
  'user it imported. The column is also written by a seed, or by any other system-context ' +
  'write, which bypasses the managed-update whitelist. SCIM provisioning populates it too, for an ' +
  'active user a SCIM directory holds and only from the connection that provisioned that user\'s ' +
  'profile: the Enterprise User \'manager\' attribute, whose value is the manager\'s SCIM resource ' +
  'id, is written onto the column on a SCIM create, replace or patch that names the attribute, ' +
  'through those same refusals. A write that does not name it leaves the column as it is, and an ' +
  'id that names no existing user the connection provisioned is served and leaves the column unchanged. ' +
  'Where a SCIM directory holds an identity, the admin operation refuses it, the import\'s ' +
  'manager_id column included, leaving that directory the one surface that authors its manager. Any other directory sync ' +
  'populates it only through a provisioning path your own deployment supplies. An identity that ' +
  'only signs in through SSO, with no SCIM directory behind it, is set through the admin ' +
  'operation like any other. Or declare onEmptyApprovers: \'fallback\' on the node, with a ' +
  'fallbackApprovers list: an empty manager rung then opens the request on those people instead ' +
  'of on the organization\'s administrators, which needs no write to the column at all.';

const APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY_EXPLANATION: RuleExplanation = {
  rule: 'approval-approvers-may-resolve-empty',
  covers: 'why an all-group or all-manager slate can stall',
  paragraphs: [
    'An approval node opens its request on the people its approvers expand to at runtime. When ' +
      'EVERY approver on the node routes to a group whose membership is runtime data — a ' +
      '`position`, a `team`, a `department` or a `queue` — and none is staffed, no person the node names can ' +
      'act. Under the default `onEmptyApprovers: \'admin_rescue\'` the request then opens on the ' +
      "organization's administrators (the people holding its organization-admin capability) " +
      'instead, and under the default `lockRecord: true` the record stays locked until one of them ' +
      'decides. Declare `onEmptyApprovers: \'fallback\'` with a `fallbackApprovers` list to name who ' +
      'decides instead; only an organization with no administrator leaves the request on an empty ' +
      '`pending_approvers` slate, for a platform administrator\'s override. An approver of any ' +
      'other type on the node is a non-group route, so a mixed slate is not judged.',
    'The `manager` arm reaches the same empty slate with a cause the flow cannot repair. ' +
      '`{ type: \'manager\' }` resolves from `sys_user.manager_id` of the user the record names ' +
      '(the field `value` names, else the owner), and returns nobody where that column is unset; a ' +
      'static check cannot read that column, so this does not assert the slate IS empty — it reports ' +
      'that nothing else on the node can approve if it is. The arm fires only when the whole slate ' +
      'is `manager` rungs, so no node draws both arms, and a slate mixing groups and `manager` is ' +
      'silent.',
    'One fact in the stack silences the `manager` arm: a seed row of `sys_user` carrying a ' +
      'non-empty `manager_id`, which shows the stack populates the column. Declaring ' +
      '`onEmptyApprovers: \'fallback\'` does not silence it, because a `fallbackApprovers` list can ' +
      'itself resolve to nobody, which a static check cannot see either. The runtime publish gate ' +
      'carries no seeds, so a Studio publish of a manager-only flow draws the advisory however the ' +
      'users are wired.',
    'Both arms are `info`: staffing and the manager column are runtime data a linter cannot see, so ' +
      'the rule flags the SHAPE, and an `info` finding never blocks a build or a publish.',
    'For the group arm: make sure at least one target is always staffed, or add a guaranteed-staffed ' +
      'approver entry, e.g. { type: \'org_membership_level\', value: \'owner\' }, or declare ' +
      'onEmptyApprovers: \'fallback\' with a fallbackApprovers list to name who decides when the ' +
      'groups come back empty.',
    MANAGER_ONLY_REMEDY,
    MANAGER_ONLY_ROUTES,
    'For either arm, a slate that still names no one opens on the organization\'s administrators under ' +
      'the default `onEmptyApprovers: \'admin_rescue\'` (the first paragraph), and declaring ' +
      '`onEmptyApprovers: \'fallback\'` with a `fallbackApprovers` list names who decides instead.',
  ],
};

const APPROVAL_APPROVER_NOT_MEMBERSHIP_TIER_EXPLANATION: RuleExplanation = {
  rule: 'approval-approver-not-membership-tier',
  covers: 'what an org_membership_level approver resolves against',
  paragraphs: [
    '`org_membership_level` — and `role`, its deprecated spelling — resolves against the ' +
      'better-auth org-membership tier a member holds (`sys_member.role`), never against positions. ' +
      'The vocabulary is closed and framework-owned (ADR-0108): the tiers the verdict lists are ' +
      'read from `@objectstack/spec`\'s `BUILTIN_MEMBERSHIP_ROLES`, and a value is compared ' +
      'case-insensitively.',
    'After ADR-0090 D3 renamed `sys_role` to `sys_position`, an approver authored as ' +
      '`{ type: \'role\', value: \'sales_manager\' }` finds no member row: the expansion falls back ' +
      'to the `role:sales_manager` literal, a slot no one can act on. A slate that names no one ' +
      'else is decided by the node\'s `onEmptyApprovers`, as any empty slate is. A business role is ' +
      'always a position, resolved through `sys_user_position`.',
    'A warning, not an error: the runtime keeps its literal fallback rather than refusing the node. ' +
      'When the value is not a tier, this finding is reported instead of ' +
      '`approval-approver-type-deprecated` on the same approver: the bad value is the more serious ' +
      'defect, and its fix (`position`) differs from the deprecation\'s (`org_membership_level`).',
  ],
};

const APPROVAL_EXPRESSION_INVALID_EXPLANATION: RuleExplanation = {
  rule: 'approval-expression-invalid',
  covers: 'what an expression approver may read',
  paragraphs: [
    // The three roots are held to the spec's `APPROVER_EXPRESSION_ROOTS` by the rule's test.
    'An `expression` approver resolves its people from runtime data: its `value` is bare CEL, with ' +
      'no `{…}` template braces, evaluated at node entry over three roots. `current.*` is the ' +
      'record\'s live state at node entry; `trigger.*` is the submit-time snapshot; `vars.*` holds the ' +
      'flow\'s variables, an upstream node\'s output included (for example ' +
      '`vars.get_reviewers.record.owner_id` or `vars.approval_lead.picked_departments`). The result — ' +
      'a user id, a comma-separated list or an array, or ids re-expanded per `resolveAs` — is the ' +
      'approver slate.',
    'The runtime rejects an expression that is empty, does not parse, or reads any other root, and ' +
      'fails the node at entry: the CEL environment would resolve an unknown root as `dyn`, so it ' +
      'would evaluate to null and leave a silently empty slate, and the pre-check fails the node ' +
      'loudly instead. So each is an error here, on the CLI and at the runtime publish gate alike.',
    '`record` and `previous` are deliberately not bound at an approval node. Everywhere else on the ' +
      'platform (flow conditions, hooks) `record` means the record at event time, and reusing it here ' +
      'would silently alias one of two times. Write `current.FIELD` for the live value at node entry ' +
      'or `trigger.FIELD` for the submit-time snapshot; `vars.previous` carries the pre-update row.',
    '`resolveAs` means something only on an `expression` approver: it says how the resolved values ' +
      'become people (`user`, the default, or `department`, `position` or `team`, expanded through the ' +
      'same lookups those approver types use). On any other type it does nothing, so it is reported ' +
      'as dead config at `info`: remove it, or make the approver an expression.',
  ],
};

const APPROVAL_EXPRESSION_NO_EMPTY_POLICY_EXPLANATION: RuleExplanation = {
  rule: 'approval-expression-no-empty-policy',
  covers: 'what each empty-slate policy does',
  paragraphs: [
    'A node with an `expression` approver resolves people from runtime data, so an empty result is ' +
      'far likelier than for a static approver type: a field nobody has written yet mid-flow, or an ' +
      'upstream output that came back empty. The rule asks the node to SAY what an empty slate should ' +
      'do rather than inherit the default silently.',
    // The four policies are held to the spec's `onEmptyApprovers` enum by the rule's test.
    'The policies, in `onEmptyApprovers`: `admin_rescue`, the default — the request opens on the ' +
      'organization\'s administrators, and only a privileged admin can act; `fail` — the node fails ' +
      '(its fault edge, or the run), for a slate that can only be empty through a configuration bug; ' +
      '`auto_approve` — the request is skipped and the run continues down the `approve` edge with ' +
      '`output.autoApproved = true`, which waves the record through; `fallback` — the request opens on ' +
      'the people a sibling `fallbackApprovers` list names instead, and a fallback that itself resolves ' +
      'to nobody degrades to `admin_rescue`.',
    'Advisory (`info`): declaring the default explicitly silences it, and an `info` finding never ' +
      'blocks a build or a publish.',
  ],
};

// ── Record titles (`validate-record-title.ts`) ──────────────────────────────

const TITLE_FORMAT_RETIRED_EXPLANATION: RuleExplanation = {
  rule: 'title-format-retired',
  covers: 'why titleFormat is retired, and what replaces it',
  paragraphs: [
    'ADR-0079 makes a record\'s title a structural invariant: every object resolves one primary ' +
      'title from a real field, the one `nameField` points at (`displayNameField` is its deprecated ' +
      'alias), or one derived from the object\'s fields. `titleFormat` is a render-only template: the ' +
      'server can neither return the title it draws nor query by it, the shared title predicate ' +
      '(`objectTitleCompleteness`) never reads it, and an explicit `nameField` takes precedence over it.',
    'For a single-field title, set `nameField` to that field. A composite title that must be queried ' +
      '(matched by an import, sorted, searched) is a stored computed field: a non-formula field, such as ' +
      'a `text` field, that declares an `expression`, which the engine computes and stores on every ' +
      'write; point `nameField` at it. A formula with `returnType: \'text\'` is title-eligible too and ' +
      'stays legal for a title shown for display only: its value is computed on read and stored nowhere, ' +
      'so a sort by it is refused, search never reaches it, and an import cannot match a lookup cell ' +
      'against it. Then drop `titleFormat`: an object definition that declares it is refused at the ' +
      'metadata save gate (an active save, a draft promotion, a restore) and by `os validate`, ' +
      '`os build` and `os lint`.',
    'An error, not a warning, though the schema still parses the key: a stored object that carries it ' +
      'keeps loading and reading, and is refused only when it is next saved or validated. A draft ' +
      'save passes; its publish is refused.',
  ],
};

const TITLE_UNRESOLVABLE_EXPLANATION: RuleExplanation = {
  rule: 'title-unresolvable',
  covers: 'how a record title resolves, and its fallback',
  paragraphs: [
    // The eligible types are held to the spec's `TITLE_ELIGIBLE_TYPES` by the rule's test.
    'A record\'s title resolves from the object\'s `nameField` pointer (or the deprecated ' +
      '`displayNameField`), else by derivation from a title-eligible field: a `text`, `textarea`, ' +
      '`email`, `url`, `markdown`, `html` or `richtext` field, or a `formula` whose `returnType` is ' +
      '`text`, a field named like a title (`name`, `title`, `subject`, …) first. This finding means ' +
      'neither exists: no pointer and nothing to derive one from (`objectTitleCompleteness` answers ' +
      '`none`), so records have no meaningful name.',
    'A warning, not an error: the runtime still auto-provisions a primary and falls back to a stable ' +
      '`Record #ID` floor, so a green build never ships a title-less object. An explicit title is far ' +
      'more useful to every surface that names the record.',
  ],
};

/** What `validate-record-page-header.ts` cannot read (both of its entries write it out). */
const RECORD_PAGE_HEADER_LIMITS =
  'What it cannot see: an action\'s `visible` / `enabled` predicates and the user\'s permissions, which can ' +
  'hide the first action on one record and not another; actions another installed package attaches to the ' +
  'object, which the standard page draws and this stack does not declare; and the served declaration order ' +
  'itself, estimated as the object\'s own `actions` and then the stack\'s `actions` bound to it by ' +
  '`objectName`, in source order. So it can miss a disagreement, and can name one the runtime would hide. A ' +
  'header naming an action this stack does not declare on the object is not judged. Print pages, slotted ' +
  'pages, html and react pages, and record pages bound to no declared object are not judged either.';

const RECORD_PAGE_HEADER_TITLE_DIFFERS_EXPLANATION: RuleExplanation = {
  rule: 'record-page-header-title-differs',
  covers: 'why one record shows two titles',
  paragraphs: [
    'An object\'s hand-written full record page (`type: \'record\'`, `kind: \'full\'`) is drawn on the ' +
      'desktop full page only. On a phone, in the side drawer a list opens, in a split pane and in an ' +
      'interface page\'s preview the record draws the platform\'s standard page, built from the object, and ' +
      'that page titles the record by the object\'s name field (`nameField`, else the derived title field), ' +
      'the name every list, search result and lookup shows too. A `page:header` `title` that is anything but ' +
      'exactly that field\'s `{field}` token titles the same record differently on the full page.',
    'The title has one declaration point, the object. Delete the header\'s `title` (it then derives from ' +
      'the record), or change `nameField` to rename the record everywhere. A header that should read ' +
      'differently on every surface belongs in a `kind: \'slotted\'` page\'s `header` slot, which the ' +
      'standard page draws everywhere. A warning: the page renders as written.',
    RECORD_PAGE_HEADER_LIMITS,
  ],
};

const RECORD_PAGE_HEADER_ACTIONS_DIFFER_EXPLANATION: RuleExplanation = {
  rule: 'record-page-header-actions-differ',
  covers: 'why one record shows two primary buttons',
  paragraphs: [
    'Both record headers sort their actions with one rule: `order` ascending (unset is 0), then ' +
      '`variant: \'primary\'`, then their incoming order; the primary button is the first action declaring ' +
      '`variant: \'primary\'`, else the first button. The incoming order is where the two pages differ: the ' +
      'full page takes it from the header\'s `actions` list, the standard page (phone, drawer, preview) from ' +
      'the object\'s action declaration order, and the standard page draws every action placed at ' +
      '`record` or `record_page`, listed or not. This finding means the two give a different primary ' +
      'button, or the listed actions in a different order.',
    'The order has one declaration point, the actions. Give each an `order` (lower first) and the main one ' +
      '`variant: \'primary\'`, and both pages sort alike; the header\'s list then only chooses which actions ' +
      'the full page draws. A warning: the page renders as written.',
    RECORD_PAGE_HEADER_LIMITS,
  ],
};

// ── Data-model rules (`data-model-rules.ts`) ───────────────────────────────
// The three ADR-0120 uniqueness ids run on `os validate` and `os build` as
// registry entries and on `os lint` through `lintDataModel`; the sweep ids
// below are `lintDataModel`'s own.

/** The ADR-0120 scope words, as the two uniqueness spellings read them (both write it out). */
const UNIQUE_SCOPE_WORDS =
  'ADR-0120 gives uniqueness two scope words: `\'organization\'`, one holder per organization, and ' +
  '`\'global\'`, installation-wide. On a FIELD, bare `unique: true` is the positional synonym of ' +
  '`\'organization\'` and stays valid; on a declared INDEX the same spelling states no scope, and ' +
  'is judged as `\'global\'`.';

/** Where the `lintDataModel` sweep ids are reported (each entry writes it out). */
const DATA_MODEL_SWEEP_REACH =
  'Reach: `os lint` and the metadata-generation rubric run this rule, and nothing else does — it ' +
  'is not an `os validate` / `os build` rule and does not run at the metadata save door, so its ' +
  'severity moves `os lint`\'s exit code and the rubric\'s score, never a publish verdict.';

const UNIQUE_LEGACY_ORGANIZATION_COMPOSITE_EXPLANATION: RuleExplanation = {
  rule: 'unique/legacy-organization-composite',
  covers: 'what a hand-written organization composite enforces',
  paragraphs: [
    'A declared unique index that lists the organization column itself — `organization_id`, or the ' +
      'object\'s `tenancy.tenantField` — is the hand-written per-organization composite that ' +
      'predates the scope vocabulary (ADR-0120 S6). It reads as "unique per organization" but ' +
      'materializes as a plain composite, and SQL UNIQUE is NULL-distinct: it enforces nothing on a ' +
      'row whose organization column is NULL — every row a 17.x single-organization deployment ' +
      'wrote. Since ADR-0131 D9 a new row carries its organization wherever the organization object ' +
      'is registered, so what the gap still admits there is that residue; a composition that ' +
      'registers no organization object still writes rows whose organization column is NULL.',
    'Respelled `unique: \'organization\'`, the NULL rows become one bucket ' +
      '(`COALESCE(organization_id, \'__global__\')`) that is unique among themselves, which is what ' +
      'closes the hole. The respelling keeps `fields` exactly as they are: the driver makes the listed ' +
      'organization column NULL-safe in place rather than prepending a second organization key part, ' +
      'so `[organization_id, email]` then really is "one email per organization".',
    'Opting in is a physical tightening. It surfaces as a `recreate_index` drift op gated by the ' +
      'duplicate pre-flight probe (ADR-0120 D4), so pre-existing duplicate NULL-organization rows ' +
      'block it with a report rather than failing a boot.',
    'Advisory, and never auto-fixed (ADR-0120 D5c): the legacy spelling stays valid indefinitely ' +
      'and forces no drift, and opting in is a real physical tightening that goes through the D4 ' +
      'ceremony, because rows the void constraint admitted may still be there. Not reported: ' +
      '`unique: \'organization\'` itself, and a unique on the organization column alone, which is ' +
      'not a composite.',
  ],
};

const UNIQUE_UNSCOPED_DECLARED_INDEX_EXPLANATION: RuleExplanation = {
  rule: 'unique/unscoped-declared-index',
  covers: 'why a declared unique index must state its scope',
  paragraphs: [
    'Bare `unique: true` on a declared index states no scope (ADR-0120 D5a). It built the index ' +
      'over exactly its `fields` — installation-wide — while reading like "unique per ' +
      'organization", so on an organization-scoped object a value one organization holds refused ' +
      'the same value in every other. The rule fires on the spelling alone, with no tenancy ' +
      'inference: `organization_id` is kernel-injected at registration, so a guess from the ' +
      'authored fields would be wrong half the time.',
    UNIQUE_SCOPE_WORDS,
    'Protocol 18 refuses the spelling (ADR-0120 D7) through two channels. The schema ' +
      '(`IndexSchema.unique`) refuses it at every door that parses — `os validate`, `os build`, ' +
      '`ObjectSchema.create` and the runtime save door — and this rule refuses it where nothing ' +
      'parses: `os lint`, which judges the normalized stack. Stored metadata that still carries it ' +
      'converts to `unique: \'global\'`, which builds the same physical index.',
    'Either word is a complete fix. `\'global\'` keeps the index exactly as bare `true` built it; ' +
      '`\'organization\'` makes the driver prepend the NULL-safe organization key part at ' +
      'registration, so each organization may hold the value once. ' +
      'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.',
  ],
};

const UNIQUE_DOUBLE_DECLARATION_EXPLANATION: RuleExplanation = {
  rule: 'unique/double-declaration',
  covers: 'how a field unique and an index unique combine',
  paragraphs: [
    'One column carries both a field-level `unique` and a declared single-column unique index, and ' +
      'the two are judged in the scope vocabulary (ADR-0120 D5b), from the two spellings alone with ' +
      'no tenancy inference.',
    UNIQUE_SCOPE_WORDS,
    'Different scopes CONTRADICT: the installation-wide index is physically stricter and wins, so ' +
      'the per-organization constraint can never be tripped and one of the two declared intents is ' +
      'silently dead. The same scope on both sides is REDUNDANT — the same index declared twice — ' +
      'and dropping one gives the intent a single home.',
    'Either way the fix leaves one spelling. Installation-wide uniqueness is `unique: \'global\'`, on ' +
      'the field or on the declared index; per-organization uniqueness is `unique: \'organization\'`, ' +
      'preferably field-level on the column, or on the declared index.',
    'A composite declared index is not judged here: listing the organization column is the legacy ' +
      'organization spelling, `unique/legacy-organization-composite`\'s question. Advisory: the ' +
      'stack is well-defined, and the cost is an intent that never takes effect.',
  ],
};

const RELATIONSHIP_MASTER_DETAIL_REQUIRED_EXPLANATION: RuleExplanation = {
  rule: 'relationship/master-detail-required',
  covers: 'why a master_detail reference must be required',
  paragraphs: [
    'A detail record cannot exist without its master, so a `master_detail` reference should be ' +
      '`required: true`. On most objects nothing at runtime refuses a detail saved without one, so ' +
      'there the rule is a warning.',
    'On a `sharingModel: \'controlled_by_parent\'` object it is an error. Such an object derives ALL ' +
      'of its record access through the master reference (ADR-0055), and the derived read filter — ' +
      '`masterFK IN (accessible master ids)` — never matches an empty master, so a detail saved ' +
      'without one is readable by nobody and refused on every later write. Record validation never ' +
      'checks a field that is not `required`, and skips `readonly` and `system` fields before its ' +
      'required check, so on the three shapes reported — `required` absent, or false beside another ' +
      '`master_detail`, ' +
      '`required: true` with `readonly: true`, and `required: true` with `system: true` — the ' +
      'security gate (`assertControlledByParentWrite`) is the only thing refusing such an insert.',
    'One spelling passes: the object\'s ONLY `master_detail`, declared `required: false`, is an ' +
      'optional master (ADR-0055 §1 as amended). A detail row with an empty master reference is read ' +
      'by its owner (`owner_id`) and by a holder of View All on the detail, by nobody else; a row ' +
      'that names a master is read through it as before. (The security gate still refuses a write ' +
      'that leaves the reference empty.) `readonly` or `system` on it is ' +
      'still reported. An omitted `required` is reported on every `master_detail`: the spec parse ' +
      'reads the parsed `false` and admits it as the optional master, while `ObjectSchema.create()` ' +
      'forces it to `true`, so one source would mean two things. Write `required: true` (every detail ' +
      'names its master) or `required: false` (a detail may name none).',
    'Every `master_detail` field of such an object is judged, not only the one the runtime resolves ' +
      'as the master: that is the scope `ObjectSchema.create()` enforces when it forces an omitted ' +
      '`required` to `true` and refuses an explicit `required: false` beside another `master_detail`. ' +
      'The spec parse also refuses every shape that leaves the object without exactly one writable ' +
      'master, so `os validate`, `os build` and the save door stop there; a shape on a second, ' +
      'non-required `master_detail` beside the master is this rule\'s report alone. One finding per ' +
      'field, located at its first defect.',
    DATA_MODEL_SWEEP_REACH,
  ],
};

/**
 * Where R13 runs since it became a gate — `lintSummaryRollups`, on all three
 * commands and the runtime publish gate's `object` writes.
 */
const ROLLUP_GATE_REACH =
  'Reach: `os validate`, `os build`, `os lint` and the metadata write door\'s publish gate (an ' +
  'object saved active, or a draft published) all refuse it. A draft save is still stored, and its ' +
  '`_diagnostics` reads `valid: false` with this finding until it is fixed. A stored object already ' +
  'in violation keeps loading; it is refused at its next publish.';

const ROLLUP_NON_NUMERIC_AGGREGAND_EXPLANATION: RuleExplanation = {
  rule: 'rollup/non-numeric-aggregand',
  covers: 'which child field a roll-up function can aggregate',
  paragraphs: [
    'A `summary` field persists its roll-up\'s answer, and its value contract is a finite number: ' +
      '`summary` is a member of the spec\'s `NUMERIC_VALUE_TYPES`. `min` and `max` answer with a ' +
      'value of the CHILD field\'s own type, and the engine stores the driver\'s answer verbatim, so ' +
      'an ordinary "latest shipment" roll-up — `max` over a `datetime` child — computes an instant ' +
      'into a number column. Their accepted children are the numeric value types and the boolean ones, ' +
      'which aggregate as numbers on every backend. This is deliberately not the analytics aggregate ' +
      'table, which accepts a temporal `min` / `max` because a dataset measure RETURNS its answer to ' +
      'the caller instead of storing it.',
    '`sum` and `avg` always answer a number, but the engine computes every roll-up with an aggregate ' +
      'query, and its aggregate door refuses each pair the analytics aggregate table refuses — `sum` ' +
      'or `avg` over a `text`, option, reference, temporal or `formula` child, and `sum` over a ' +
      '`percent` (a rate does not add). On a roll-up that refusal comes after the child write has ' +
      'committed, on every create, update and delete of the child, so a client is told a write failed ' +
      'that succeeded. Their accepted children are exactly that table\'s rows.',
    'Judged: `min`, `max`, `sum` and `avg` — `count` reads no value off the field. Silent when the ' +
      'child field does not resolve, or the child object does not resolve in this stack (another ' +
      'package, a partial load, or an install that writes the parent before its child): a rule that ' +
      'cannot answer does not block.',
    ROLLUP_GATE_REACH,
  ],
};

const FIELD_EMBEDDED_SUB_FIELDS_EXPLANATION: RuleExplanation = {
  rule: 'field/embedded-sub-fields',
  covers: 'why a composite or repeater field has no sub-fields',
  paragraphs: [
    'On an object field, `composite` and `repeater` are untyped JSON containers of CMS lineage (a ' +
      'Strapi component, an ACF group or repeater): the value is stored as JSON on the parent row, ' +
      'and `FieldSchema` has no member that declares its inner keys. So nothing gives a row its ' +
      'labels, per-column types, options, required flags or translations, nothing validates one, ' +
      'and nothing — a flow included — can address a single row. Declaring `fields`, `subFields` ' +
      'or `columns` on one promises a typed list the platform does not build.',
    'A list that needs typed columns is a child object: its own fields carry the types, labels, ' +
      'options and validation, and a `master_detail` field on it points back at the parent. The ' +
      'parent\'s record page lists the children as a related list, and a field group on the parent whose ' +
      '`relatedList` names the child edits them as an inline grid on the parent\'s form. Each row then has a record identity ' +
      'that a lookup, a roll-up or a flow can reach. Keep a `composite` / `repeater` only for JSON ' +
      'whose shape the platform does not need to know.',
    'Not judged: a form view\'s `fields` sub-rows and the metadata forms Studio renders — those are ' +
      'other schemas that do declare sub-rows.',
    'Reach: the strict field schema refuses all three keys at the parse with this same route, so ' +
      '`defineStack`, `os validate`, `os build` and the metadata save door never hand such a field ' +
      'to this rule. It fires only on the doors that never parse — `os lint` on a raw object-literal ' +
      'config, `defineStack(x, { strict: false })`, and the metadata-generation rubric beside its own ' +
      'schema verdict — where without it the key would ride unnamed to `os build`.',
  ],
};

const FIELD_MISSING_VALUE_DOMAIN_EXPLANATION: RuleExplanation = {
  rule: 'field/missing-value-domain',
  covers: 'which field names read as a standard code',
  paragraphs: [
    'A `text` field declares `valueDomain` to hold one standard code, and the record write path then ' +
      'refuses any value outside it: `iso_4217_currency` admits `USD` but not `Dollar`, ' +
      '`iso_3166_alpha2` admits `CN` but not `China`, `iana_time_zone` admits `Asia/Shanghai` but ' +
      'not `Beijing time`. Without it the field stores any text, and every later match, join or ' +
      'conversion across apps starts with cleaning that text.',
    'Names judged, as the whole field name compared case-insensitively: `currency`, `currency_code` ' +
      '(`iso_4217_currency`); `country`, `country_code` (`iso_3166_alpha2`); `time_zone`, `timezone`, ' +
      '`tz` (`iana_time_zone`). Not judged: any other name, a field that already declares a ' +
      '`valueDomain`, and any type but `text` — a `select` takes its values from its options, and ' +
      '`valueDomain` is declared on `text` only.',
    'A warning, never an error: `os validate`, `os build` and the metadata save door are unchanged. A ' +
      '`--strict` run (`os lint --strict`) fails on every warning, this one included; there is no per-rule ' +
      'switch, so a strict CI step fails until the field declares the domain. Declaring it does not re-read ' +
      'rows that already hold free text: only a later write that carries a non-member is refused.',
    DATA_MODEL_SWEEP_REACH,
  ],
};

const FIELD_OPTION_COLOR_RENDERS_NEUTRAL_EXPLANATION: RuleExplanation = {
  rule: 'field/option-color-renders-neutral',
  covers: 'which option colours a badge paints',
  paragraphs: [
    'A select option is coloured if and only if its author declares `color`; no colour is derived from ' +
      'the option\'s value. The option badge (a select value in a list cell, a record page, a kanban ' +
      'card, a grid group header, a filter chip) paints exactly two spellings: one of the nine palette ' +
      'families `gray`, `red`, `orange`, `yellow`, `green`, `blue`, `indigo`, `purple`, `pink`, ' +
      'lowercase as written; or a hex of three or six digits after a `#` (`#a855f7`), which the badge ' +
      'paints as that exact colour. Any other value renders the same neutral grey as an option with no ' +
      'colour, and nothing on the page says the colour was not used.',
    'Judged as not painted: other colour names (`teal`, `amber`, `sky`), a family in another case ' +
      '(`Red`), a hex with no `#` or with alpha digits (`#a855f7cc`), and `rgb(…)` / `hsl(…)`. Other ' +
      'surfaces read the same value differently: a chart series, a gantt bar and a timeline marker hand ' +
      'it to the browser as a CSS colour, so `teal` paints there; a calendar event paints a family, a ' +
      'hex (alpha included) and `rgb(…)` / `hsl(…)`, and its default colour for any other name. The ' +
      'badge is where an option\'s colour is seen most, so this rule judges the badge\'s reading.',
    'The fix line names the spelling the value already points at when there is one (the lowercase ' +
      'family, the hex with its `#`, the hex without its alpha digits); otherwise it names the families ' +
      'and the hex form. It never picks a family for a colour name: choosing the colour is the author\'s ' +
      'decision.',
    'Judged: the inline `options` of every object field and of the fields object extensions add, and ' +
      'the options of picklists and picklist extensions. An empty or blank `color` declares nothing and ' +
      'is not judged.',
    'A warning, never an error: `SelectOption.color` stays a free string. It runs on `os validate`, ' +
      '`os build` and `os lint`, and at the metadata save door on `object` and `object_extension` ' +
      'writes, where it rides back with the saved response as an advisory and refuses nothing; a write ' +
      'is charged only with a colour it declares. Picklists are not saved through that door, so they ' +
      'are judged on the CLI alone. `os lint --strict` fails on every warning, this one included.',
  ],
};

const RELATIONSHIP_DELETE_BEHAVIOR_EXPLANATION: RuleExplanation = {
  rule: 'relationship/delete-behavior',
  covers: 'what deleting a master does to its details',
  paragraphs: [
    'On a `master_detail` field the engine resolves every `deleteBehavior` except `restrict` — an ' +
      'unset one included — to `cascade`: deleting the master deletes its details. Declaring the ' +
      'value states that choice where a reader can see it: `cascade` accepts it, and `restrict` ' +
      'refuses to delete a master that still has details.',
    '`set_null` is not a choice here. A detail cannot outlive its master — a nulled master reference ' +
      'would orphan it — so an authored `deleteBehavior: \'set_null\'` on a `master_detail` is ' +
      'refused at the parse. Where children must survive their parent, the relationship is a ' +
      '`lookup`, not a `master_detail`.',
    DATA_MODEL_SWEEP_REACH,
  ],
};

// ── AI agent authoring (`validate-ai-agent-authoring.ts`) ──────────────────

/**
 * The platform agent roster and its aliases (all three ids). The aliases are
 * held to the rule's own table by its tests, which run the rule on each.
 */
const PLATFORM_AGENT_ROSTER =
  'The kernel ships exactly two agents, `ask` and `build`, and the surface the user is in binds one ' +
  '(ADR-0063 §2). Their retired spellings — `data_chat` for `ask`, `metadata_assistant` for ' +
  '`build` — are registered one way in the alias registry at plugin init: resolution only, kept ' +
  'for old bookmarks and persisted `agent_id`s, never separate records, and the agent catalog ' +
  'shows each agent once under its canonical name.';

/** How an app reaches the platform agents without an agent of its own — the two agent ids it fixes. */
const SKILLS_ATTACH_BY_SURFACE =
  'A capability or persona an app wants from an agent is authored as skills: a skill attaches to the ' +
  'platform agent (`ask` or `build`) by `surface` affinity, not through a custom agent or a custom ' +
  '`defaultAgent` value, so the skills a stack declares reach the agent that serves their surface.';

const DEFAULT_AGENT_LEGACY_ALIAS_EXPLANATION: RuleExplanation = {
  rule: 'default-agent-legacy-alias',
  covers: 'why a retired agent alias is the wrong spelling',
  paragraphs: [
    PLATFORM_AGENT_ROSTER,
    'So an aliased `defaultAgent` is not broken: it resolves, and the app gets the agent it meant. ' +
      'What is wrong is the spelling in the artifact, and it is also the weaker pin: resolution ' +
      'depends on the owning package\'s in-process alias registration having run, which the ' +
      'canonical id does not. A warning for that reason, and an id of its own beside ' +
      '`default-agent-outside-roster`, because an alias resolves and an unknown name does not.',
  ],
};

const DEFAULT_AGENT_OUTSIDE_ROSTER_EXPLANATION: RuleExplanation = {
  rule: 'default-agent-outside-roster',
  covers: 'what an app\'s defaultAgent resolves against',
  paragraphs: [
    PLATFORM_AGENT_ROSTER,
    '`app.defaultAgent` is resolved against those two names and their aliases only. An unrecognized ' +
      'name is not rejected: it silently falls back to the platform default at runtime (ADR-0063 ' +
      '§1), so the pin has no effect and the value drifts from what actually serves the app.',
    'The key is a plain snake_case identifier in the schema, so any value parses, validates and ' +
      'builds. The check is a warning rather than a schema enum on purpose: narrowing the key is a ' +
      'breaking authoring change ADR-0063 already walked back once.',
    SKILLS_ATTACH_BY_SURFACE,
  ],
};

const AGENT_AUTHORING_WITHDRAWN_EXPLANATION: RuleExplanation = {
  rule: 'agent-authoring-withdrawn',
  covers: 'why a stack-declared agent never runs',
  paragraphs: [
    PLATFORM_AGENT_ROSTER,
    'ADR-0063 §2 withdrew tenant and app-package custom agents: third parties extend the platform ' +
      'by authoring skills. The runtime enforces it on both paths — `listAgents()` filters ' +
      'non-platform records out of the catalog and `loadAgent()` refuses them — so a stack-authored ' +
      'agent 404s on chat and cannot be pinned through `app.defaultAgent`: it parses, validates and ' +
      'ships as inert metadata.',
    'A declaration named after a platform agent — `ask`, `build`, or an alias of one — is a ' +
      'different case: it shadows the platform\'s record, which the runtime serves for that name ' +
      'while ignoring this one, so the declaration has no effect and drifts from the platform\'s ' +
      'definition.',
    'A warning, not an error: the platform\'s own packages legitimately author agent records, and ' +
      'the rule cannot tell a platform package from an app package by reading the stack alone — the ' +
      'runtime is what gates. Not a schema refinement either: an existing stack must keep parsing ' +
      '(ADR-0078).',
    SKILLS_ATTACH_BY_SURFACE,
    'Everything an agent carries that a skill does not is persona text, so the useful parts of its ' +
      '`instructions` move into the skills\' own instructions. The skills the agent references ' +
      'already carry its capability, so nothing is lost by dropping the persona.',
  ],
};

// ── View references (`lint-view-refs.ts`) ──────────────────────────────────

const VIEW_REF_NAV_VIEW_MISSING_EXPLANATION: RuleExplanation = {
  rule: 'view-ref-nav-view-missing',
  covers: 'how a navigation viewName is resolved',
  paragraphs: [
    'An app navigation entry\'s `viewName` names a list view of its object, and an unresolvable name ' +
      'does not fail: the console falls back to the object\'s default view, else its first list ' +
      'view, and keeps the entry\'s authored label and icon. The sidebar reads correctly while ' +
      'opening the wrong view, `os validate` and `os build` stay green, and renaming a list view ' +
      'silently degrades every entry that points at it; the console\'s only signal is a ' +
      'browser-console warning.',
    'The name is matched the way the console\'s `resolveViewId` matches it, in all three ' +
      'directions: the exact id, a short name retried as `OBJECT.NAME`, and a qualified name ' +
      'retried with the `OBJECT.` prefix stripped. `all` is not special-cased: it resolves only ' +
      'when the object declares it. A name that resolves to a FORM view of the object is still ' +
      'reported, because the object\'s view switcher never offers one. The verdict quotes at most ' +
      'three of the object\'s list views.',
    'An error, because it fires only when this stack declared a non-empty list-view namespace for ' +
      'the object. Skipped: an object this stack does not declare or contributes no expandable list ' +
      'view for, an entry carrying `requiresObject` (another package provides the object), an ' +
      'interpolated name, and an entry with `recordId` (the schema ignores `viewName` there). A view ' +
      'saved at runtime is invisible to any author-time pass.',
  ],
};

const VIEW_KEY_COLLISION_EXPLANATION: RuleExplanation = {
  rule: 'view-key-collision',
  covers: 'what a renamed view key does to its references',
  paragraphs: [
    'List and form views share one `OBJECT.KEY` namespace when a view container is expanded. A ' +
      'colliding key is renamed — `OBJECT.KEY` becomes `OBJECT.KEY_2` — so the registry key stays ' +
      'unique, and every reference to the requested name resolves to the OTHER view: a ' +
      '`type: \'form\'` action target and a navigation `viewName` alike.',
    'A warning, not an error: the rename alone breaks something only when the name is referenced, ' +
      'and a reference that lands on the wrong kind of view is reported on its own, by ' +
      '`view-ref-form-target-kind` or `view-ref-nav-view-missing`.',
  ],
};

// ── Chart bindings (`validate-chart-bindings.ts`) ──────────────────────────

/** Which chart surfaces the two ids judge, and which they leave alone (both write it out). */
const CHART_BINDING_SURFACES =
  'Judged on the chart surfaces the dashboard rule does not reach: a report\'s own selection ' +
  '(`rows`, `columns`, `values`) and its chart, a list-view chart, and a dataset-bound page chart ' +
  'component. Not judged: the react `ObjectChart` block, which is object-bound and keyed by raw ' +
  'field names (`validate-react-page-props` judges it), and the chart of a `joined` report or of a ' +
  'report block, which no renderer draws (their own selections are judged).';

const CHART_MEASURE_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'chart-measure-unknown',
  covers: 'which chart positions bind a measure, per surface',
  paragraphs: [
    'Post-ADR-0021 a dataset query\'s result rows are keyed by MEASURE NAME (`sum_amount`), not by ' +
      'the base field (`amount`). A position that names a raw field instead of a declared measure ' +
      'still renders, and the series it feeds comes back empty.',
    'At a QUERY position the name is a binding, and an unknown one is an error: a report\'s ' +
      '`values` and its chart\'s `yAxis` (the embedded report chart queries `chart.xAxis` × ' +
      '`chart.yAxis` itself), a list-view chart\'s `values`, and a page chart\'s `values`.',
    'At a PRESENTATION position the renderer does not bind the name, so an unknown one is a ' +
      'warning: a report `chart.series[]` entry is a per-measure display-name override, paired with ' +
      'the derived series whose key it equals and ignored when it names no declared measure; a page ' +
      'chart\'s `series[]` is replaced wholesale by one derived entry per selected measure; and a ' +
      'page chart\'s `yAxis[].field` keeps its slot (the count turns on a secondary axis) and its ' +
      'scale, while the plotted columns come from `values`.',
    'So at a presentation position the fix is the name or nothing: `series[].name` selects WHICH ' +
      'derived series a label and its presentation land on and cannot add, remove or re-point one ' +
      '(membership belongs to the dataset selection), and `yAxis[]` carries presentation only — title, ' +
      'min/max, position, gridlines. None of these surfaces carries a `suppressWarnings` key, so ' +
      'correcting the name or dropping the entry is the only way to clear the advisory. The fix line ' +
      'names the nearest declared measure ("Did you mean") rather than listing the dataset\'s measures.',
    CHART_BINDING_SURFACES,
  ],
};

const CHART_AXIS_NOT_SELECTED_EXPLANATION: RuleExplanation = {
  rule: 'chart-axis-not-selected',
  covers: 'which selection a chart position is measured against',
  paragraphs: [
    'The entry sits at a PRESENTATION position — a report `chart.series[]` override, or a page ' +
      'chart\'s `series[]` or `yAxis[].field` — and names a measure the dataset declares but the ' +
      'chart does not select. No series is derived for it, so the entry lands on nothing and the ' +
      'chart drawn is unaffected. Advisory: the selection may legitimately be widened at runtime. A ' +
      'query position is never reported: it IS the selection, or the query itself.',
    'The selection is per surface. On a page chart it is `values`, the measure set the query asks ' +
      'for. On a report it is the chart\'s own `chart.yAxis`: the embedded chart queries its ' +
      '`chart.xAxis` dimension (and its `chart.seriesBy` split, when set) × that one measure and, ' +
      'without a split, derives ONE series, while `report.values` is the ' +
      'selection of the table beneath it. So a report\'s `chart.yAxis` is never reported — a chart ' +
      'cannot fail to select what it queries — and a `chart.series[].name` override lands only when ' +
      'it names `chart.yAxis`. With `chart.seriesBy` set the chart derives one series per value of ' +
      'that dimension, so an override names a value, which no static check can see, and is not ' +
      'judged. The verdict quotes at most three names of the selection.',
    CHART_BINDING_SURFACES,
  ],
};

// ── Dashboard header actions (`validate-dashboard-action-refs.ts`) ──────────

/** Which dashboard surface the two ids judge, and which targets they leave alone (both write it out). */
const DASHBOARD_HEADER_ACTION_SCOPE =
  'Judged: a dashboard\'s `header.actions[]`, the one dashboard surface that draws an action ' +
  'button, over the whole stack (a single published item cannot see the actions and pages it ' +
  'would resolve against, so the runtime publish gate does not run it). The per-widget ' +
  '`actionUrl`, `actionType` and `actionIcon` were retired in `@objectstack/spec` 17 — no ' +
  'renderer ever drew a per-widget button — so the parse refuses them by name. Not judged: an ' +
  'interpolated target (`${…}`), resolved by the renderer at click time, and a `flow` or `api` ' +
  'target, which resolves against the automation engine or is an opaque endpoint.';

const DASHBOARD_ACTION_TARGET_UNDEFINED_EXPLANATION: RuleExplanation = {
  rule: 'dashboard-action-target-undefined',
  covers: 'what a script or modal header-action target must name',
  paragraphs: [
    'A header action names its target in `actionUrl`, a free string the schema cannot check, so ' +
      'a target defined nowhere parses and ships. The button renders, and on click it does ' +
      'nothing (`script`) or the runtime refuses the dispatch (`modal`): a dangling reference, the ' +
      'shape ADR-0049 rules out for a declared reference. An error, so `os validate` and ' +
      '`os build` fail.',
    'A `script` target must name a defined action: a `stack.actions` entry or an entry of any ' +
      'object\'s `actions`, by `name`. A `modal` target must name a declared page (`stack.pages`), ' +
      'and only a page: the runtime resolves a string modal target against page metadata and ' +
      'refuses everything else, so a defined action name, a bare object name and the retired ' +
      '`VERB_OBJECT` convention (`create_opportunity` for object `opportunity`) are all reported. ' +
      'To open an object\'s form, use `actionType: \'form\'` with an `OBJECT.VIEW` form-view target.',
    DASHBOARD_HEADER_ACTION_SCOPE,
  ],
};

const DASHBOARD_ACTION_ROUTE_UNRESOLVED_EXPLANATION: RuleExplanation = {
  rule: 'dashboard-action-route-unresolved',
  covers: 'how a url header-action route is resolved',
  paragraphs: [
    'A `url` target — and a header action with no `actionType`, which the renderer treats as ' +
      '`url` — is a relative in-app path. Every `COLLECTION/NAME` pair in it is checked, for the ' +
      'collections `apps`, `objects`, `reports`, `dashboards`, `pages` and `views` (singular or ' +
      'plural), and each name this stack does not register is reported on its own, so a bad app ' +
      'name at the head of a path does not hide a bad dashboard name at its tail. A view is ' +
      'routable by a view container\'s name or by an object\'s name (its default view).',
    'A warning, not an error: route resolution depends on the app context, and a path may be ' +
      'served by another installed package or by a host or console route. Skipped: an external URL ' +
      '(`http(s)://` or `//`), a path that does not start with `/`, and an opaque route with no ' +
      'recognised collection segment anywhere in it.',
    DASHBOARD_HEADER_ACTION_SCOPE,
  ],
};

// ── Empty filter shapes (`validate-empty-combinators.ts`) ──────────────────

/**
 * The identity table both ids rest on (both write it out). The rule derives
 * its row-set words from `reduceFilterVerdict`; `validate-empty-combinators.test.ts`
 * holds this sentence to the same reduction.
 */
const EMPTY_FILTER_IDENTITIES =
  'Every backend reduces an empty shape to its boolean identity through one shared reduction ' +
  '(`reduceFilterVerdict` in `@objectstack/spec/data`): `{ $and: [] }` and `{}` reduce to TRUE ' +
  'and match EVERY row; `{ $or: [] }` and `{ $not: {} }` reduce to FALSE and match NO row. The ' +
  'asymmetry is why each finding\'s fix is per shape: a generic "empty filter" reading teaches ' +
  'the wrong fix half the time.';

/**
 * What both ids judge and what they leave alone (both write it out). The
 * filter keys are held to `FILTER_KEYS` by `validate-empty-combinators.test.ts`.
 */
const EMPTY_FILTER_SCOPE =
  'Judged: a filter literal written in the metadata, under a `filter`, `filters`, ' +
  '`runtimeFilter`, `relatedListFilter`, `filterBy` or `lookupFilters` key anywhere in a ' +
  'dashboard, object, view, report, dataset, page, app or flow (a CRUD node\'s filter included). ' +
  'The runtime is unchanged — a stack that ignores the finding runs exactly as before — and a ' +
  'filter a producer builds while serving a request never enters the metadata, so a read scope ' +
  'whose disjuncts loop down to zero keeps failing closed. Not judged: `{ FIELD: {} }` (a field ' +
  'with zero operators, another rule\'s refusal), a non-array `$and` / `$or` or non-object ' +
  '`$not` operand (the schema and the drivers refuse those by name), the array filter form, and ' +
  'an absent `filter` key, which is the canonical spelling of "no filter".';

const FILTER_EMPTY_COMBINATOR_EXPLANATION: RuleExplanation = {
  rule: 'filter-empty-combinator',
  covers: 'what an empty combinator matches, and why it is refused',
  paragraphs: [
    EMPTY_FILTER_IDENTITIES,
    'So `$and: []` constrains nothing while it reads as a filter; `$or: []` renders the surface ' +
      'permanently empty and, on a read scope, hides every row (fail-closed by design: an empty ' +
      'disjunction never opens a read scope to the whole table); and `$not: {}` matches NO row, ' +
      'the opposite of the "no filter" an empty operand looks like. An error: no reading of the ' +
      'literal behaves as written, and a literal empty combinator is not an authoring surface.',
    'To express "no filter", DELETE the key — an absent `filter` and a filter that reduces to TRUE run ' +
      'identically, and only the absent key says so to the next reader (and to the next AI author that ' +
      'copies this metadata). If you really do want a predicate that selects nothing, ' +
      '`{ <field>: { $in: [] } }` is the declared spelling for it (an empty `$in` list matches nothing, on ' +
      'every backend) — it says so where an empty combinator only implies it. A PROGRAMMATIC producer that ' +
      'loops to zero operands keeps the runtime identity unchanged — this rule judges only what is written in ' +
      'the metadata.',
    EMPTY_FILTER_SCOPE,
  ],
};

const FILTER_EMPTY_NODE_EXPLANATION: RuleExplanation = {
  rule: 'filter-empty-node',
  covers: 'what an empty filter node matches where it stands',
  paragraphs: [
    EMPTY_FILTER_IDENTITIES,
    'An empty node is TRUE wherever it stands. As the whole filter it matches EVERY row, exactly ' +
      'as if the key were absent, so a filter is declared and enforces nothing. As a branch of ' +
      '`$or` it is a TRUE disjunct, which ABSORBS the disjunction, so every branch beside it is ' +
      'dead (a compiler that dropped the branch instead would silently narrow the scope to the ' +
      'branches that survive, which is why the runtime absorbs). As a branch of `$and` it is the ' +
      'AND identity and contributes no condition, indistinguishable from a branch whose condition ' +
      'was lost in an edit. An error: no reading of the literal behaves as written.',
    'To express "no filter", DELETE the key — an absent `filter` and a filter that reduces to TRUE run ' +
      'identically, and only the absent key says so to the next reader (and to the next AI author that ' +
      'copies this metadata). If you really do want a predicate that selects nothing, ' +
      '`{ <field>: { $in: [] } }` is the declared spelling for it (an empty `$in` list matches nothing, on ' +
      'every backend). Otherwise delete the empty branch, or write the condition it was meant to carry.',
    EMPTY_FILTER_SCOPE,
  ],
};

// ── List-view field references (`validate-list-view-field-refs.ts`) ────────

/** Why a dotted name is judged by its head only (both ids write it out). */
const LIST_VIEW_HEAD_ONLY =
  'A list view declares no ADR-0021 `include`, so it compiles no joins: a dotted name in it is ' +
  'judged by its HEAD segment, and its hops are never walked — walking them would bless ' +
  '`owner.name` on a surface whose query doors (projection, filter and sort) all refuse a ' +
  'dotted path by name. A head that does not resolve is `list-view-field-unknown`; a head that ' +
  'resolves, at a position whose name reaches a query door, is `list-view-field-dotted`.';

const LIST_VIEW_FIELD_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'list-view-field-unknown',
  covers: 'what a dangling list-view field reference costs',
  paragraphs: [
    // The positions are held to `listViewWalkedPositions()` by the rule's test.
    'Every field a list view names must be a field of its bound object: its `columns` (and a ' +
      'column\'s `summary` and `prefix`), `hiddenFields`, `fieldOrder`, ' +
      '`grouping` (and a grouping level\'s `orderBy`), `rowColor` and `userFilters`, the keys of its `filter` and of each ' +
      '`userFilters.tabs[].filter`, and every binding inside a `kanban`, `calendar`, `gantt`, ' +
      '`timeline`, `gallery`, `map`, `tree` or `timesheet` block. Nothing resolves the name at render time: the ' +
      'view renders successfully with a blank, empty or wrong result, and nothing else reports the ' +
      'miss. The verdict\'s "Did you mean" names the nearest field the object declares.',
    'An error where the miss changes what the view returns or collapses what it lays out — for ' +
      'example, a filter key, user filter or gantt quick filter matches no record; a column is sent as the ' +
      'projection, where the REST ingress answers `400 INVALID_FIELD`; a grouping level\'s `orderBy` ' +
      'is an operand of the group header query, which the data door refuses the same way; a `kanban.groupByField` ' +
      'collapses every card into one lane; a required date field of a `gantt`, `calendar` or ' +
      '`timeline` leaves nothing to place; a map with no coordinate field plots no marker; a ' +
      '`tree.parentField` flattens the tree; a `gantt.lockField` unfreezes every row and a ' +
      '`gantt.objectField` stops every bar opening its record, and every `timesheet` binding is written ' +
      'into each record a typed cell creates. A warning where one decoration ' +
      'drops and the rest renders — an optional colour, title, tooltip or cover binding, or a stale ' +
      '`hiddenFields` or `fieldOrder` entry, which hides or orders nothing.',
    LIST_VIEW_HEAD_ONLY,
    'Not judged: an object this stack does not define, an object with no readable field map (an ' +
      'external or introspected schema), a hop through a registry-injected system column, a list ' +
      'view bound to a provider other than `object`, and the positions other rules own: `sort` ' +
      '(`sort-field-unknown`), `searchableFields` (`searchable-field-unknown`), the `chart` ' +
      'bindings, action names and `conditionalFormatting` predicates. An ' +
      'unresolvable binding skips the whole list view on `os validate`, `os build` and `os lint`, so one ' +
      'typo yields one finding; the runtime save door refuses it once instead, as `list-view-object-unknown` ' +
      'or, for a write into a package, `list-view-object-outside-closure`.',
  ],
};

const LIST_VIEW_FIELD_DOTTED_EXPLANATION: RuleExplanation = {
  rule: 'list-view-field-dotted',
  covers: 'which list-view positions refuse a dotted path, and why',
  paragraphs: [
    LIST_VIEW_HEAD_ONLY,
    'Only a position whose name reaches a query door is judged, each by that door\'s own verdict. ' +
      'Projection: `columns[]` is sent as the query\'s `$select`, and both doors refuse every ' +
      'dotted entry whatever its head (`assertProjectionHasNoDottedPaths` on the engine boundary, ' +
      '`assertProjectionFieldsExist` at the REST ingress, both `400 INVALID_FIELD`), so the view\'s ' +
      'FIRST fetch is refused, not rendered.',
    'Filter: the view\'s `filter`, its `userFilters.tabs[].filter` and ' +
      '`userFilters.fields` are judged by the head\'s class, through the classifier the door ' +
      'itself uses (`classifyDottedFilterHead`). A relation head stores the related record\'s id, ' +
      'not an embedded document; a virtual head is computed on read, so no driver materialises a ' +
      'column; a scalar head stores a single value, with nothing beneath it. No backend serves such ' +
      'a path, so the predicate could only match zero records, and the query is REFUSED ' +
      '(`assertFilterIsMaterializable` and the REST ingress, `400 INVALID_FIELD`) rather than ' +
      'answered with an empty list. A structured or JSON head, an array (`multiple: true`) head, a ' +
      'file head and an unreadable head are served by the door, so they are not reported.',
    'Aggregate: a grouping level\'s `orderBy` is the operand of the `min` / `max` node the group ' +
      'header query orders its groups by. The header query compiles no join, so the data door\'s ' +
      'ingress refuses every dotted operand whatever its head (`assertAggregationFieldsExist`, ' +
      '`400 INVALID_FIELD`), and the grouped view renders no group. A grouping level\'s `field` on a grid ' +
      '(a list view whose `type` is `grid` or absent) is one `groupBy` column of that same query, and the ' +
      'engine groups by the object\'s own fields by their bare names, 0 hops deep: a dotted name the object ' +
      'does not declare is refused whatever its head or leaf (`assertGroupByTargetsAreStored`, ' +
      '`400 INVALID_FIELD`), so `account.name` is refused exactly as `account.tags` is.',
    'The ways out are the doors\' own. At a projection position, name the whole column and read ' +
      'into its value in the client, or read the related record with `expand`; at a filter position, ' +
      'filter on a column of the bound object itself; at a grouping level whose head is a single-valued ' +
      'relation, group by that relation itself, one group per related record. At any of them, denormalise ' +
      'the value onto the bound object — a stored field, written when the source changes — and name that.',
    'Not judged, because each is read client-side out of the fetched row, where a dotted path ' +
      'walks an embedded record: `gantt.quickFilters[].field`, `gantt.tooltipFields[]`, every ' +
      'renderer binding. The grouping of every kind but a grid is not judged either, for another reason: ' +
      'no door fails that view. A kanban board\'s one grouped count read is refused and absorbed, and the ' +
      'board and the gallery read the name as a flat key of the row, walking no path, so a dotted name ' +
      'there groups nothing. `sort` keeps its own rule. Always an error: every judged position is ' +
      'refused outright by its door.',
  ],
};

const LIST_VIEW_GROUP_ORDER_UNORDERABLE_EXPLANATION: RuleExplanation = {
  rule: 'list-view-group-order-unorderable',
  covers: 'which fields a grouping level can order its groups by',
  paragraphs: [
    'A grouping level\'s `orderBy` orders its groups by another field\'s value — a period label in time ' +
      'order by its period start. The group header query carries that value per group: the smallest ' +
      '(`min`) for `order: asc`, the largest (`max`) for `desc`. So the field must be one `min` and `max` ' +
      'order the same way on every backend: the aggregate × field-type table (`AGGREGATE_FIELD_TYPE_COMPATIBILITY` ' +
      'in `@objectstack/spec/data`) accepts the numeric, temporal and boolean classes.',
    'It refuses every other type, among them the string classes — text, option values, references and ' +
      '`autonumber` — because two backends order strings by two collations, the virtual `formula`, which ' +
      'stores no column, and the file, structured and vector types. The engine\'s aggregate door (`engine.aggregate`) asks ' +
      'the same table, so such an `orderBy` gets the grouped view\'s header query refused ' +
      '(`400 INVALID_FIELD`) and no group renders. To order text labels, store each label\'s rank in a ' +
      'number field and order by that. Over a `formula`, order by a stored field of its return type ' +
      'carrying the same `expression` (a `date` field for a date formula), and the fix line reads: ' +
      'Computed on read, the field stores no value: make it a field of its return type with the same ' +
      '`expression` (computed and stored on write) and aggregate that. Counting records is a different ' +
      'question.',
    'Not judged: a level whose `orderBy` names its own grouping field (it compiles no node), a field with no ' +
      'declared type, and a declared type outside `FieldType` — the aggregate door judges neither. A name ' +
      'that resolves to nothing is `list-view-field-unknown`; a dotted one is `list-view-field-dotted`.',
  ],
};

const LIST_VIEW_GROUP_FIELD_UNGROUPABLE_EXPLANATION: RuleExplanation = {
  rule: 'list-view-group-field-ungroupable',
  covers: 'which fields a grid list view can be grouped by',
  paragraphs: [
    'A grid list view sends its grouping to the engine as one aggregate: each grouping level\'s `field` is one ' +
      '`groupBy` column of the group header query. The engine refuses to group by three kinds of field ' +
      '(`400 INVALID_FIELD`), before any database is asked: a multi-valued field (`multiselect`, `checkboxes`, ' +
      '`tags`, or a `multiple` select or reference), a JSON-stored field (`json`, `address`, `composite` and the ' +
      'like), and a `formula` field, which is computed on read and stores no column. A grid grouped by one saves ' +
      'and publishes, then opens on that error and renders no group.',
    'An error, so the publish is refused and `os validate` and `os build` fail. The verdict asks the same spec ' +
      'predicates the engine asks, so it refuses exactly the three storage classes the engine refuses. A dotted ' +
      'name is refused by the engine on another ground, reported as `list-view-field-dotted`. Judged on a list view ' +
      'whose `type` is `grid` or absent (the default is `grid`); any other kind is not judged, because none was ' +
      'measured to send its grouping to the engine: a gallery groups the cards it fetched, and a kanban board ' +
      'keeps drawing its cards when its grouped count read is refused. Not judged either: a name that resolves ' +
      'to nothing (`list-view-field-unknown`) and a field whose type is not readable.',
    'To fix it, show the field as a grid column, or group by a stored single-valued field: a single-valued ' +
      '`select`, a boolean, a single-valued lookup, or a text, number or date field.',
  ],
};

const LIST_VIEW_SUMMARY_FIELD_TYPE_REFUSED_EXPLANATION: RuleExplanation = {
  rule: 'list-view-summary-field-type-refused',
  covers: 'which functions a column summary can apply to its field',
  paragraphs: [
    'A list column\'s `summary` is answered on the server, by two aggregate queries: the group header ' +
      'query of a grouped view (one number per group) and the footer\'s whole-set query of a paged grid. ' +
      'Both lower the summary through `COLUMN_SUMMARY_AGGREGATION`: `count_unique` to `count_distinct`, ' +
      '`sum`, `avg`, `min` and `max` by name. The field is `summary.field` on the object form, else the ' +
      'column\'s own `field`. The engine\'s `aggregate` door asks the aggregate × field-type table ' +
      '(`AGGREGATE_FIELD_TYPE_COMPATIBILITY`, `@objectstack/spec/data`) about every pair and refuses one ' +
      'it refuses with `400 INVALID_FIELD`, so the grouped view renders no group and the footer falls ' +
      'back to the page\'s figure, labelled as the page\'s. An ungrouped view whose rows fit one page ' +
      'sends neither query and computes its footer in the browser, where such a pair can still show a ' +
      'whole-set figure (`count_unique` over a multi-select counts distinct lists); once the set ' +
      'outgrows the page or the view is grouped, that figure becomes the page\'s or no group at all, ' +
      'so the declaration is refused whatever the row count.',
    'An `object-grid` page component\'s `properties.columns` carry the same column entry, and a paged ' +
      'grid asks the same footer whole-set query of their summaries, so a grid column\'s `summary` is ' +
      'judged the same way, under this id, and refused when the page is saved. The grid is bound by its ' +
      '`dataSource.object`, else `properties.objectName`; its grouped header numbers come from its ' +
      '`aggregations` (`grid-aggregation-field-type-refused`), not from the column summaries.',
    'A board\'s lane foot statistic, `kanban.summary`, is judged under this id too: a `sum`, `avg`, `min` or ' +
      '`max` is answered by one grouped aggregate over every record of each lane, so the pair is the table\'s ' +
      'row for that function over the field\'s declaration, and a refused pair is reported at ' +
      '`kanban.summary`, as is any of the four over a field of the boolean class (`boolean`, `toggle`), which ' +
      'the board does not aggregate. `count` and `none` compare no value. A refused pair draws no figure at ' +
      'the lane\'s foot.',
    AGGREGATE_PAIR_ROWS,
    'The yes / no counts of a boolean column, `count_true` and `count_false`, lower to `SUM(field)` ' +
      '(booleans aggregate as numbers, so the sum is the number of true cells) and `COUNT(field)`. The ' +
      'door accepts that sum over a number too, where it is a total rather than a count, so these two ' +
      'members are judged by the spec\'s member × field-type table (`COLUMN_SUMMARY_FIELD_TYPES`) and ' +
      'refused, under this id, over anything but a `boolean` or `toggle` field. A null cell is neither ' +
      'true nor false: it is counted by `count_empty`.',
    'The fix is a field of a type the function accepts (`summary: { type, field }` aggregates another ' +
      'field), or a summary the field accepts: `count`, or a filled / empty count, takes any field. ' +
      'A `formula` field stores no value, whatever its `returnType`, so a total over it has to be ' +
      'STORED, and its fix line reads: Computed on read, the field stores no value: make it a field of its ' +
      'return type with the same `expression` (computed and stored on write) and aggregate that. Counting ' +
      'records is a different question. Not judged: ' +
      '`none`, `count` and the four filled / empty members, which compare no value; a field that does ' +
      'not resolve (`list-view-field-unknown`); a dotted name; and a field with no declared type or one ' +
      'outside `FieldType`, which the door does not judge either.',
  ],
};

const LIST_VIEW_KANBAN_LANE_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'list-view-kanban-lane-unknown',
  covers: 'why each kanban lane must name a group field option',
  paragraphs: [
    'A kanban board\'s `lanes` lists the lanes it draws, in order, as stored option values of the field ' +
      'named by `groupByField`. The board puts each card in the lane whose id equals the card\'s value for ' +
      'that field, and a card whose value matches no lane goes to the `Uncategorized` lane.',
    'So a lane spelled as no option has (`inprogress` for `in_progress`, or a label such as `In Progress`) is ' +
      'a lane no card can land in, and every card carrying the value it was meant to name lands in ' +
      '`Uncategorized` instead: the board draws the wrong lanes and puts the wrong cards in them. An error, so ' +
      'the publish is refused and `os validate` and `os build` fail.',
    'Judged against the group field\'s own inline `options`. Not judged: a group field whose options come from a ' +
      'shared `picklist` (its options are the list\'s plus its extensions\'), a group field with no inline ' +
      '`options` (a `boolean` or a lookup, whose lanes are values rather than options), and a `groupByField` ' +
      'that names no field, which is `list-view-field-unknown`.',
    'To fix it, write the option\'s stored `value`, not its label, or drop the entry. To keep cards off the ' +
      'board, filter the view: `lanes` chooses lanes, it does not filter records.',
  ],
};

const LIST_VIEW_KANBAN_LANE_REPEATED_EXPLANATION: RuleExplanation = {
  rule: 'list-view-kanban-lane-repeated',
  covers: 'why a kanban board lists each lane once',
  paragraphs: [
    'Each `kanban.lanes` entry is the id of one lane. A value listed twice draws two lanes with the same id, ' +
      'so a card carrying that value has two lanes to fall into and a drop has two targets with one name.',
    'Reported at the second entry, with or without the bound object: the rule needs no field map. An error, so ' +
      'the publish is refused and `os validate` and `os build` fail. To fix it, delete the repeated entry.',
  ],
};

const LIST_VIEW_CHART_DATASET_FOREIGN_OBJECT_EXPLANATION: RuleExplanation = {
  rule: 'list-view-chart-dataset-foreign-object',
  covers: 'why a list view\'s chart must chart the object the list lists',
  paragraphs: [
    'A list view\'s `chart` names a dataset, and the dataset declares its own base `object`. The chart ' +
      'draws that object\'s records: the list view hands the dataset query the dataset name, its ' +
      'dimensions and its measures and nothing else, so neither the list\'s object nor its filter reaches ' +
      'the query. A chart bound to a dataset over another object therefore plots that other object\'s ' +
      'records under this object\'s list, and nothing on the screen says so.',
    'A dataset whose `include` reaches the list\'s object through a relationship is refused too. ' +
      '`include` lists to-one relationships from the dataset\'s base object, so it adds columns to group ' +
      'by and never a second set of rows: a dataset over opportunities that includes their account still ' +
      'counts opportunities. The two object names must be equal.',
    'An error, so the publish is refused (`422`) and `os validate` and `os build` fail. Not judged: a ' +
      'draft save, a dataset that resolves to nothing (`chart-dataset-unknown`), a dataset that declares no ' +
      '`object`, and a list view whose own binding does not resolve.',
    'To fix it, bind a dataset declared over the list\'s object, or move the chart to a list view of the ' +
      'dataset\'s object, or to a dashboard, where a widget names its dataset without a list object.',
  ],
};

/** Which keys a list view's binding is read from, and what stays unjudged (both binding ids write it out). */
const LIST_VIEW_BINDING_SCOPE =
  'One finding per list view, at the key the binding was read from: the view\'s `object`, or a list ' +
  'view\'s own `data.object` where it sets one. The view\'s field references stay unjudged while the ' +
  'binding does not resolve, so a wrong name is reported once per list view rather than once per ' +
  'position. Not judged: a draft save, and a stored view until its next save — the door judges ' +
  'writes only.';

const LIST_VIEW_OBJECT_OUTSIDE_CLOSURE_EXPLANATION: RuleExplanation = {
  rule: 'list-view-object-outside-closure',
  covers: 'what a package closure holds, and why the view refuses',
  paragraphs: [
    'A view written into a package at the runtime save door is judged against that package\'s ' +
      'closure, never the whole deployment: the package\'s own objects, the objects of the packages its ' +
      'manifest declares in `dependencies`, platform objects, and tenant-authored objects that carry no ' +
      'package. The declared `dependencies` bound what the package MAY reference, so a list view bound ' +
      'to an object outside that closure is not resolvable by declaration — whether the object belongs ' +
      'to a package the manifest never declared or exists nowhere at all, because the closure is all ' +
      'the door can see.',
    'An error, so the publish is refused (`422`): it is the verdict the dataset door gives a base ' +
      'object outside the same closure (`object-reference-unknown`). Judging the view\'s field ' +
      'references against an object the package may not reference would judge the package against the ' +
      'wrong set; declaring the dependency puts the object, and the field judgement with it, inside the ' +
      'closure.',
    LIST_VIEW_BINDING_SCOPE,
    'To fix it, declare a dependency on the package that defines the object in the `dependencies` of ' +
      'the written package\'s manifest, or bind the view to an object inside the closure; when the name ' +
      'is a typo, the verdict names the nearest object in reach. A write that names no package is ' +
      'judged against the whole collection instead (`list-view-object-unknown`), and `os validate`, ' +
      '`os build` and `os lint` judge neither: a stack there is one app, and an unresolved binding may ' +
      'be a dependency package\'s object the stack does not carry.',
  ],
};

const LIST_VIEW_OBJECT_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'list-view-object-unknown',
  covers: 'why the save door can say an object exists nowhere',
  paragraphs: [
    'A view written at the runtime save door with no package named (an overlay write) is judged ' +
      'against the whole collection the deployment serves: every installed package\'s objects, enabled ' +
      'or not, the platform\'s, and the objects saved at run time — the same merge the object metadata ' +
      'listing answers from. Nothing narrows it, so a list view bound to an object missing from it is ' +
      'bound to an object that exists nowhere: there is no other package for it to come from.',
    'An error, so the publish is refused (`422`): left in, the view would be stored with none of its ' +
      'field references checked and fail only when it renders. The nearest object name rides the ' +
      '`fix:` line, never the verdict, so a stored view\'s verdict does not change when an unrelated ' +
      'write creates an object with a similar name.',
    LIST_VIEW_BINDING_SCOPE,
    'To fix it, bind the view to an object that exists, or save the object before you publish the ' +
      'view. Not judged: a write into a package, which is judged against that package\'s closure ' +
      'instead (`list-view-object-outside-closure`); an empty collection, which means the host supplied ' +
      'none, because no deployment serves zero objects; and `os validate`, `os build` and `os lint`, ' +
      'where a stack is one app and an unresolved binding may be a dependency package\'s object the ' +
      'stack does not carry, so the list view is skipped and the binding left to the object-reference ' +
      'checks.',
  ],
};

// ── Translation bundles (`validate-translation-references.ts`, `validate-translatable-sections.ts`) ──

/** How a bundle key is read at all (the two reference ids write it out). */
const TRANSLATION_LOOKUP =
  'The resolver never walks a bundle: it derives each key from the metadata it is rendering — an ' +
  'object\'s field, a view\'s `name`, an option\'s stored `value` — and looks that key up. A key ' +
  'the metadata never derives is read by nothing, and the string it was written for renders in ' +
  'the source locale while every neighbouring label resolves, so the app looks translated and ' +
  'the one hole reads as a styling quirk rather than a missing translation.';

const TRANSLATION_TARGET_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'translation-target-unknown',
  covers: 'what each translation key may name, and why it gates',
  paragraphs: [
    TRANSLATION_LOOKUP,
    'An error, not a warning: an orphan key is not inert, it is misleading. Grepping its id ' +
      'returns a confident-looking hit in every locale — to a reviewer and to an AI author alike — ' +
      'long after the field, view, section or navigation entry it was written for was deleted. The ' +
      'forward half of the same parity, a declared surface with no translation, already fails, so ' +
      'the two halves gate alike.',
    'The verdict names the nearest declared name when one is close ("Did you mean"), and the fix ' +
      'line names the remedy only, without listing what is declared; what each key may name follows.',
    'Under `objects.OBJECT` (an object this stack, or a sibling package of the same artifact, ' +
      'defines): `fields.FIELD` a declared field, fields an `objectExtensions` entry of the same ' +
      'artifact adds included (a system column, `_id`, `name` and `space` are never reported); `_views.VIEW` a view\'s `name`, not its label — the runtime keys a nameless ' +
      'default `list` `default`, never `list`; `_sections.KEY` a ' +
      '`fieldGroups[].key`, a named form-view section or a named `record:details` section — a ' +
      'section is translatable only through a stable name; `_tabs.TAB` a filter-preset tab that a ' +
      'page over the object declares in `interfaceConfig.userFilters.tabs` (a list view\'s own ' +
      '`tabs` has no renderer); `_validations.RULE` a rule in the object\'s `validations[]`, whose ' +
      '`message` otherwise stays in its source locale beside platform refusals in the caller\'s ' +
      'locale; `_actions.ACTION` an action of that object or a `stack.actions` entry bound to it.',
    '`globalActions.ACTION` an object-less action: an action bound to an object is read from ' +
      '`objects.OBJECT._actions.ACTION` and never from `globalActions`. `apps.APP` an app this ' +
      'stack declares or contributes into, and `apps.APP.navigation.ID` a navigation item `id` it ' +
      'declares or contributes; under an app this stack only contributes into ' +
      '(`manifest.navigationContributions`), the contributed ids alone, because the app\'s own ' +
      'entries are declared and translated by the package that owns it. A platform app a stock ' +
      'runtime serves (`setup`, `account`) resolves too and its navigation ids are not judged: the ' +
      'runtime applies the key over the served app, whose items come from the plugins the ' +
      'deployment composes. `dashboards.DASH` a ' +
      'dashboard, `.widgets.ID` a widget `id` on it, and `.actions.URL` a header action\'s ' +
      '`actionUrl`, not its label. `picklists.LIST` a picklist\'s `name` that a package of this ' +
      'stack declares. `positions.NAME` a position\'s `name` that a package of this stack ' +
      'declares, or an audience anchor (`everyone`, `guest`); `permissions.NAME` a permission ' +
      'set\'s `name` that a package of this stack declares. `reports.NAME` a report\'s `name` that ' +
      'a package of this stack declares. `books.BOOK` a doc book\'s `name` that a package of this ' +
      'stack declares, or a package id (its implicit book), and `.groups.KEY` a group `key` that ' +
      'book declares, not its label. `mappings.MAPPING` an import mapping\'s `name` that a ' +
      'package of this stack declares.',
    // The terminal toast keys are held to `FLOW_TERMINAL_MESSAGE_KEYS` by the rule's test.
    '`flows.FLOW` a flow\'s machine `name`; `.successMessage` / `.errorMessage` a toast the flow ' +
      'itself authors (a bundle cannot add one); `.screens.NODE` the `id` of a `type: \'screen\'` ' +
      'node at any depth, loop, parallel and try/catch regions included; `.screens.NODE.description` ' +
      'a screen that authors `config.description`; `.screens.NODE.fields.FIELD` a ' +
      '`config.fields[].name` on that screen — an OBJECT-FORM screen (`config.objectName`) declares ' +
      'none, and its input labels live under `objects.OBJECT.fields`; `.refusals.NODE` the `id` of ' +
      'an `end` node declaring `outcome: \'refused\'`.',
    'Under an action entry: `params.PARAM` a declared param `name`; `outcomeMessages.OUTCOME` an ' +
      'outcome the action\'s own `outcomeMessages` declares; `resultDialog.title`, `.description` ' +
      'and `.acknowledge` an action that declares a `resultDialog` at all; ' +
      '`resultDialog.fields.PATH` the literal `path` of a declared dialog field, dots included; ' +
      '`preflight.fields.PATH` the literal `path` of a declared preflight field, dots included; ' +
      '`resultDialog.columns.PATH.COLUMN` and `preflight.columns.PATH.COLUMN` a `format: \'table\'` ' +
      'field\'s literal `path`, then the literal `path` of one of its `columns`. A ' +
      'bundle translates what the action declares and cannot add an outcome or a dialog.',
    'Not judged: a platform object in the registry, an object this stack only extends through ' +
      '`objectExtensions[]`, and a picklist it only extends through `picklistExtensions[]` — the ' +
      'owner\'s declaration is not visible from here, so the whole subtree ' +
      'is skipped (a platform-prefixed name that no platform package, official plugin or cloud ' +
      'runtime object registers is reported on the object key alone). `messages`, ' +
      '`validationMessages`, `settings`, `settingsCommon` and `metadataForms` ' +
      'are keyed by code and by the platform, with no universe to resolve against, and a misspelled ' +
      'leaf attribute (`labl:`) is a schema-shape question.',
  ],
};

const TRANSLATION_OPTION_KEY_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'translation-option-key-unknown',
  covers: 'how option translations are keyed',
  paragraphs: [
    TRANSLATION_LOOKUP,
    'An option translation is keyed by the option\'s stored `value` — read as text, so `1` for a ' +
      'number value and `true` for a boolean — never by its display label and never by a variant ' +
      'spelling (`direct_mail`, not `Direct Mail` or `direct-mail`). A key that matches an ' +
      'option\'s label is reported with the value to rename it to; any other key with the nearest ' +
      'declared value.',
    'Judged on four surfaces, each against the one option list its resolver walks: an object ' +
      'field\'s `options`; an action param\'s inline `options` (a param that references a `field` ' +
      'and declares no inline list takes the field\'s list when the dialog renders, so its keys are ' +
      'not judged); a flow screen field\'s own `options`; and a picklist\'s `options` together with ' +
      'those its `picklistExtensions[]` entries add, which every field referencing the list ' +
      'inherits. A map under something that declares no options at all is read by nothing.',
    'A warning, where `translation-target-unknown` is an error: a mis-keyed option names ' +
      'something real, so its fix is a rename, not a deletion.',
  ],
};

const TRANSLATION_SECTION_NAME_MISSING_EXPLANATION: RuleExplanation = {
  rule: 'translation-section-name-missing',
  covers: 'why a section with no name cannot be translated',
  paragraphs: [
    'A section heading is translated through `objects.OBJECT._sections.NAME.label`, and every ' +
      'renderer keys the heading off `section.name` (form, modal form and `record:details` alike), ' +
      'so a section with a `label` and no `name` has no key a bundle can carry: its heading renders ' +
      'the authored label in EVERY locale.',
    'No other gate sees it. The object is translated, so every neighbouring label resolves and ' +
      'the hole is invisible; `translation-target-unknown` has no key to report as an orphan; and ' +
      'the i18n coverage report walks `sections[].name`, so a nameless section contributes nothing ' +
      'to walk and coverage reads complete.',
    'Why the renderer does not fall back to a key slugified from the label: that would fossilise ' +
      'a second contract (`_sections.SLUG_OF_LABEL`) beside the declared one, and the slug would ' +
      'move the day anyone edits the heading text. The defect is at the producer, so this rule is ' +
      'where the producer hears about it. For the same reason the name the `fix:` line suggests is a ' +
      'suggestion to write down, never a key derived from the label: the renderers look the heading ' +
      'up by name only, so renaming the heading later cannot break the lookup.',
    'A warning: the section is real and renders, and only its heading stays in the source locale. ' +
      'Judged only on an object that some `stack.translations` bundle carries a node for (a ' +
      'monolingual stack owes nobody a section name), and only on the array form of `sections`: a ' +
      'name-keyed map supplies the name from its key, and a `fieldGroups` section is keyed by ' +
      '`fieldGroups[].key`. Surfaces: a view container\'s `sections`, its default `form` and every ' +
      '`listViews.*` / `formViews.*` sub-container, on stack views and on views embedded in an ' +
      'object, and `record:details` sections anywhere in a page\'s component tree.',
  ],
};

// ── App navigation (`validate-nav-access.ts`, `validate-nav-object-servability.ts`, `validate-nav-target-refs.ts`) ──

/**
 * Why an object nav entry's grant and its servability are two findings (both
 * object-entry ids write it out).
 */
const NAV_INDEPENDENT_CONDITIONS =
  'Whether anyone is GRANTED read on a nav entry\'s object (`nav-object-ungranted`) and whether the ' +
  'object can SERVE a list at all (`nav-object-unservable`) are independent conditions, so each has ' +
  'its own finding: no permission on the entry or the object makes an API-disabled object listable, ' +
  'and an object that serves lists still refuses a caller no permission set grants read. Gating the ' +
  'entry with `requiredPermissions` or `visible` answers neither: those gate whether the entry is ' +
  'shown, not the object\'s grant or its `enable` block.';

const NAV_OBJECT_UNGRANTED_EXPLANATION: RuleExplanation = {
  rule: 'nav-object-ungranted',
  covers: 'which grants count, and why it only warns',
  paragraphs: [
    'Navigation and permissions are separate metadata, each valid on its own, so an app can put an ' +
      'object in its navigation that no permission set grants read on. The entry renders, and ' +
      'opening it fails permission-denied for every principal except one holding the platform\'s ' +
      'built-in wildcard admin set: it works when you browse as an administrator and breaks for the ' +
      'users the app ships permission sets for.',
    // The read bits and the walked containers are held to the rule by its test.
    'Read is judged through the stack\'s access matrix (ADR-0090 D6), folded across `allowRead`, ' +
      '`viewAllRecords` and `modifyAllRecords`; a wildcard grant (`objects: { \'*\': { allowRead: ' +
      'true } }`, the shape the platform\'s own admin set uses) covers every object. Walked: every ' +
      '`type: \'object\'` entry of each app\'s `navigation` and each area\'s `navigation`, nested ' +
      '`children` included. An object several entries expose is reported once.',
    NAV_INDEPENDENT_CONDITIONS,
    'A warning, not an error: a grant can legitimately live outside this stack — a permission set ' +
      'another installed package ships, a platform default, or an org-level assignment made after ' +
      'install. Not judged: a platform-provided object (`sys_user`, …), whose package ships its own ' +
      'permission sets; an object this stack does not define, whose grants are not this stack\'s to ' +
      'make; and a stack that declares no permission sets at all, whose permissions are managed ' +
      'elsewhere.',
  ],
};

const NAV_OBJECT_UNSERVABLE_EXPLANATION: RuleExplanation = {
  rule: 'nav-object-unservable',
  covers: 'why the entry cannot serve a list to anyone',
  paragraphs: [
    'An object nav entry opens a list of the object it names, and that object\'s own `enable` block ' +
      'decides whether the REST surface answers a `list` at all: `enable.apiEnabled: false` answers ' +
      '404 `OBJECT_API_DISABLED`, and an `enable.apiMethods` whitelist that does not grant `list` (an ' +
      'empty one denies everything) answers 405 `OBJECT_API_METHOD_NOT_ALLOWED`. `apiEnabled` is ' +
      'judged first, whatever the whitelist says. Both are pure functions of `enable` ' +
      '(`canServeApiOperation` in `@objectstack/spec/data`) with no user and no request in them, so ' +
      'the entry is dead for every user, platform administrators included.',
    'The server prunes such an entry from the served `/meta` payload, so a user never sees a menu ' +
      'row that cannot work, and without this rule the author would watch the entry vanish from the ' +
      'running app with no signal anywhere. The verdict names the `enable` key that condemns the ' +
      'entry, because the fix may belong at either end: remove the entry, or make the object ' +
      'listable, unless it is API-disabled on purpose (several platform objects hold credential ' +
      'material), in which case the entry is the mistake.',
    NAV_INDEPENDENT_CONDITIONS,
    // The walked containers are held to the rule by its test.
    'An error, unlike `nav-object-ungranted`: `enable` is declared on the object, in this stack, and ' +
      'only objects this stack declares are judged, so when the rule fires it has read the whole of ' +
      'the evidence. Walked: every `type: \'object\'` entry of each app\'s `navigation` and each ' +
      'area\'s `items` and `navigation`, nested `children` included. Not judged: an object this stack ' +
      'does not declare (its `enable` block is not visible from here), an interpolated target ' +
      '(`${…}`), whether the object exists at all, and an entry of any other type.',
  ],
};

const NAV_TARGET_UNRESOLVED_EXPLANATION: RuleExplanation = {
  rule: 'nav-target-unresolved',
  covers: 'which check this stands in for, and why it only warns',
  paragraphs: [
    // The three entry types and their collections are held to the rule by its test.
    'A `page`, `report` or `dashboard` nav entry names its target in `pageName`, `reportName` or ' +
      '`dashboardName`, resolved against the stack\'s `pages`, `reports` or `dashboards`. ' +
      '`defineStack`\'s own cross-reference check validates the same three, but each only when its ' +
      'collection is non-empty (`pageNames.size > 0`, `reportNames.size > 0`, ' +
      '`dashboardNames.size > 0`), so a stack that declares none of a kind has that check switched ' +
      'off: precisely the state of a stack where the target was never written. When the collection ' +
      'is non-empty, `defineStack` refuses the name first; this rule is what speaks when that check ' +
      'switched itself off, and the verdict says so.',
    'The entry renders in the sidebar and resolves to nothing when clicked. A warning, not an ' +
      'error: an object name resolves against a curated registry of platform objects, but no such ' +
      'registry exists for pages, reports or dashboards, so "unresolved" cannot be told apart from ' +
      '"provided by a package this stack cannot see". If another package provides the target, the ' +
      'warning is expected.',
    'Walked: each app\'s `navigation` and each area\'s `items` and `navigation`, nested `children` ' +
      'included; an interpolated target (`${…}`) resolves at render time and is skipped. Not ' +
      'judged: an `action` entry (`action-name-undefined` owns it), a `component` entry (an ' +
      'unregistered one renders its own named diagnostic at run time), a `url` entry (external by ' +
      'definition) and an `object` entry (`defineStack` refuses an unknown one unless it carries ' +
      '`requiresObject`).',
  ],
};

// ── Object field-name lists (`validate-object-field-refs.ts`) ──────────────

const OBJECT_FIELD_REF_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'object-field-ref-unknown',
  covers: 'which field-name lists are judged, against which object',
  paragraphs: [
    'Every field name an object writes in one of its own field-name lists, and every name one of ' +
      'its fields writes in a field-level list, must name a field of the object that list ' +
      'addresses. The schema cannot judge one (each is a bare string) and every consumer degrades ' +
      'quietly, so a miss surfaced only when a user opened a page or a picker, or never. An error, ' +
      'on the CLI and at the runtime publish gate alike: the reference is parsed, unmarked and ' +
      'silently inert (ADR-0078), and a misspelling is refused loudly at authoring.',
    // The positions are held to the rule by its test, each fired.
    'Object-level: `highlightFields` (the default list columns, record cards, previews, the hover ' +
      'card and the record picker each skip the entry and render one field short); ' +
      '`publicSharing.redactFields` (the redaction fails OPEN: records served through a share link ' +
      'still carry the field, and a misspelled entry is indistinguishable from one never written); ' +
      'and `indexes[].fields` (the SQL driver skips the WHOLE index at sync, logged at error, ' +
      '`os migrate plan` reports it unbuildable, and the object keeps serving, so a `unique` index ' +
      'is then unenforced until the name is fixed). The retired `compactLayout` spelling is read at the ' +
      '`highlightFields` position on the raw `os lint` path; the parse refuses it.',
    'Field-level, each against the object its reader addresses: `relatedListColumns` against the ' +
      'object that owns the field (the related list on the parent\'s detail page lists that ' +
      'object\'s rows); `lookupColumns` and `lookupFilters[].field` against the REFERENCED object ' +
      '(the record picker\'s columns and the filter on its query); `dependsOn` against the owning ' +
      'object (the form gates this field until that one has a value, and a field the record does ' +
      'not have never gets one, so it stays gated for good) and, through `param` or the bare name, ' +
      'against the referenced object ' +
      '(the picker scopes its candidates by that key). The referenced object is judged only on ' +
      '`lookup`, `master_detail` and `user` fields, the types that render the picker, except for the ' +
      '`dependsOn` filter key, which is also judged on a `tree` field, since an import scopes a tree ' +
      'cell by it too; a bare ' +
      '`dependsOn` name that misses on the owning object is reported once, there. The `dependsOn` ' +
      'filter key is refused too when it names a field of the referenced object computed on read, ' +
      'such as a `formula`: the engine cannot filter on it, so every picker query the entry scopes is ' +
      'refused and an import of the column fails every lookup (point it at a stored field holding ' +
      'the same value).',
    'On those picker fields a `lookupFilters[].value.$record` path is judged too, against the record ' +
      'being edited: a field of the object that owns the picker field, or at most one relationship hop ' +
      'from it (a ' +
      'relationship field of that object, then a field of the object it references, as in ' +
      '`account.cb_market`). The picker is declared to swap that value into its query and to leave ' +
      'an entry out while the value is empty, so a path the record does not have would drop the filter ' +
      'without a word. A miss names the segment: an unknown head, ' +
      'a hop through a field that is not a relationship, a leaf the referenced object lacks, or a ' +
      'second hop. A path that names real fields is refused too when it reads a list: a path through or ' +
      'to a multi-valued field (one flagged `multiple: true`, or a `multiselect`, `checkboxes` or `tags` ' +
      'field), or a multi-valued leaf behind one hop, because the comparand is one ' +
      'value under a scalar operator. A `$record` nested inside a literal value is not a reference and is not judged.',
    'A summary field\'s `summaryOperations.filter` is judged against the CHILD object ' +
      '`summaryOperations.object` names: the engine ANDs it with the parent-FK match and runs it as the ' +
      'query on that child, so every key (inside `$and` / `$or` / `$not` groups) is a field of the child. ' +
      'That query refuses what it cannot serve, and each refusal makes every child write answer a roll-up ' +
      'recompute failure (the row is still written) while the summary keeps a stale value. So the rule ' +
      'refuses a key the child lacks; a dotted key such as `account.status` (write the nested one-level ' +
      'form `{ account: { status: VALUE } }` instead); a field computed on read, such as a `formula` ' +
      '(denormalise it onto the child as a stored field); and, beneath a relation, a key the related ' +
      'object lacks, a dotted key or a second relation holding a condition of its own.',
    'Two scalar pointers of the object are judged too: the record title pointer `nameField` (and ' +
      'its deprecated alias `displayNameField`; a name the two share is reported once, at the alias), ' +
      'whose miss titles every record by its id, and each `activityMilestones[].field`, whose miss ' +
      'never transitions, so the milestone never fires. Each reader takes the name as a record key, so ' +
      'a column the platform injects on the object (`id`, `created_at`, `owner_id` on an owned object) ' +
      'is a correct name.',
    '`lookupColumns`, `dependsOn`, `indexes[].fields` and the two scalar pointers are read verbatim (a ' +
      'picker column key, a record key, a physical column), so a dotted name there is one name no field ' +
      'carries; the ' +
      'other positions resolve a relationship path. Not judged: an object this stack does not ' +
      'define, an object with no readable field map (`external`, an introspected schema), a ' +
      'registry-injected system column (resolved per object, so `owner_id` resolves on an owned ' +
      'object and misses under `ownership: \'none\'`), and the positions other rules own: ' +
      '`searchableFields` (`searchable-field-unknown`), list views (the list-view rules) and the ' +
      '`stageField` role pointer (`semantic-role-field-unknown`).',
    'The verdict names the nearest field of the addressed object when one is close ("Did you mean"), ' +
      'and the fix line names the position\'s remedy only, without listing that object\'s fields.',
  ],
};

// ── Related-list names (`validate-related-list-refs.ts`) ───────────────────

const RELATED_LIST_REF_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'related-list-ref-unknown',
  covers: 'what a related-list entry may name',
  paragraphs: [
    'An object names its related lists in two places: `relatedLists`, the business order of its ' +
      'record page\'s related lists, and a field group\'s `relatedList`, which places one list\'s table ' +
      'in the record body. Each name must match an INBOUND relationship: a `lookup` or ' +
      '`master_detail` field of a child object whose `reference` is this object. A bare child name ' +
      'matches every such field of that child; `object.field` matches that one FK, which is how to ' +
      'pick one when a child points at this object more than once.',
    'A name that matches nothing places nothing, silently: the record page keeps its derived order ' +
      'and the group draws no table. So it is an error, the verdict `defineStack` gives on ' +
      '`os validate` and `os build`, and at the runtime publish gate, which runs no `defineStack`. ' +
      'The audit and ownership FKs (`created_by`, `updated_by`, `owner_id`) never become a related ' +
      'list, so they are not names an entry may use.',
    'A child the stack does not declare is judged only where the stack is everything the host ' +
      'serves: at the publish gate with no package closure in force. Under a closure, and on the ' +
      'CLI, such a child may belong to another package, so this rule does not judge it; on the ' +
      'CLI `defineStack` does, against the artifact\'s packages.',
  ],
};

const RELATED_LIST_GROUP_NOT_BODY_EXPLANATION: RuleExplanation = {
  rule: 'related-list-group-not-body',
  covers: 'which related list a field group may place',
  paragraphs: [
    'A field group\'s `relatedList` places one related list\'s table among the field sections of the ' +
      'record\'s details column. It may place a list whose FK declares `relatedList: \'primary\'` (a body ' +
      'table with or without a group), or a `master_detail` FK that declares no `relatedList`, which is a ' +
      'tab of the record page until a group names it and then a body table at the group, inlined in the ' +
      'parent\'s entry form too. Every other list is a tab (`relatedList: true`, or a `lookup` with no ' +
      '`relatedList`), or hidden (`relatedList: false`), and a group cannot place it.',
    'A group naming a side card or a hidden list draws nothing at the group, silently, so it is an ' +
      'error, the verdict `defineStack` gives on `os validate` and `os build` and the runtime publish ' +
      'gate gives too. A bare child name names every FK of that child, so it is refused when any of ' +
      'them is not a body table. The fix is on the relationship (mark it `relatedList: \'primary\'`), ' +
      'in the name (`object.field` for the one FK that is a body table), or removing the group\'s ' +
      '`relatedList`.',
    'Judged on the children this rule can see, the same ones `related-list-ref-unknown` judges: a ' +
      'child outside the stack (another package\'s object) is not judged here.',
  ],
};

const RELATED_LIST_COLUMN_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'related-list-column-unknown',
  covers: "the columns a relatedLists entry may name",
  paragraphs: [
    'A `relatedLists` entry may be written `{ list, label, columns }` to give that related list its own ' +
      'title and columns on the parent object. The columns are field names of the CHILD object, the one ' +
      'whose rows the list shows, exactly as the child FK\'s `relatedListColumns` names them; they win over ' +
      'that key wherever the list is drawn.',
    'A column that is no field of the child draws an empty column, silently, so it is an error on ' +
      '`os validate`, `os build` and at the runtime publish gate. Judged against every child the entry ' +
      'names whose fields this rule can see (the authored fields and the registry-injected columns); a ' +
      'child outside the stack is not judged here.',
    'An object extension\'s list placement (`place: [{ list, columns }]`) carries its columns the same way, ' +
      'and they are judged the same way, against the child the placement names.',
  ],
};

const RELATED_LIST_ATTACHMENTS_OFF_EXPLANATION: RuleExplanation = {
  rule: 'related-list-attachments-off',
  covers: "'sys_attachment' in relatedLists without files enabled",
  paragraphs: [
    "`'sys_attachment'` in `relatedLists` places the record page's attachments tab. The tab is drawn only " +
      'for an object that enables files (`enable.files: true`), the same gate the server enforces on ' +
      'attachment rows, so on an object without files the entry places nothing.',
    'A warning, not an error: the entry is not wrong in itself and becomes live the moment the object ' +
      "turns files on. Enable files to show the tab, or remove `'sys_attachment'`.",
  ],
};

const RELATED_LIST_STREAM_PART_EXPLANATION: RuleExplanation = {
  rule: 'related-list-stream-part',
  covers: 'a relatedLists entry naming a part of the activity stream',
  paragraphs: [
    "The record page draws activities, the discussion and field changes as ONE stream, whose tab " +
      "`relatedLists` names `'sys_activity'`. `'sys_comment'` and `'sys_audit_log'` are parts of that " +
      'stream, not tabs of their own, so an entry naming one places nothing.',
    "A warning, prescribing `'sys_activity'`. Which parts the stream shows is still the object's own " +
      'switches (`enable.feeds`, `enable.activities`, `trackHistory`).',
  ],
};

const EXTENSION_PLACEMENT_NOT_APPLIED_EXPLANATION: RuleExplanation = {
  rule: 'extension-placement-not-applied',
  covers: 'an object extension placement the target does not arrange',
  paragraphs: [
    "An object extension's `place` arranges what the extended object declares: a list placement applies when " +
      'it declares `relatedLists`, a group or field placement when it declares `fieldGroups`. Where it declares ' +
      'none, its automatic arrangement stays: the list shows in the automatic tab order and the field among the ' +
      'fields, after the object\'s own. Nothing is dropped.',
    "A list entry's `label` and `columns` are not applied either. To title the list and choose its columns on " +
      "every parent, write `relatedListTitle` / `relatedListColumns` on the child object's lookup field.",
    'A warning: the placement applies, unchanged, once the extended object declares its tab list or groups. ' +
      'This check sees the extended object only when it is in the same stack; the boot log names the same ' +
      'placement wherever the object comes from.',
  ],
};

const EXTENSION_PLACEMENT_ANCHOR_MISSING_EXPLANATION: RuleExplanation = {
  rule: 'extension-placement-anchor-missing',
  covers: 'an object extension placement whose anchor is missing',
  paragraphs: [
    "A placement's `after` / `before` names a tab, group or group member of the extended object. One the " +
      'object does not have (and no extension of it in the stack places) puts the item at the end of the tabs ' +
      '(before the approvals and activity-stream tabs), of the groups, or of the group. A field placed in a ' +
      'group the object does not have shows among the ungrouped fields.',
    'A warning: the item still shows. Name an anchor the object has, or drop the anchor to place the item at ' +
      'the end on purpose.',
  ],
};

// ── Object-name references (`validate-object-references.ts`) ────────────────

/** The sites judged — both object-reference ids. */
const OBJECT_REFERENCE_SITES =
  'Judged: the object names no other rule resolves, each a plain string the schema ships as ' +
  'written: a `lookup`, `master_detail` or `user` field\'s `reference`; a view container\'s own ' +
  '`object`; an action param\'s `reference` and `objectOverride`; a dashboard global filter\'s ' +
  '`optionsFrom.object`; a dataset\'s base `object`; a nav entry\'s `requiresObject`, with ' +
  'the `objectName` of an entry that carries one; and the object a seed dataset (`data[].object`), a ' +
  'flow `get_record` / `create_record` / `update_record` / `delete_record` / object-form `screen` node ' +
  '(`config.objectName`) or a standalone action (`objectName`) is bound to, where an object the stack ' +
  'extends (`objectExtensions`) also resolves. Interpolated names (`${…}`) resolve at render ' +
  'time and are skipped.';

/** The resolution ladder — both object-reference ids. Held to `PLATFORM_OBJECT_PREFIXES` by the rule's test. */
const OBJECT_REFERENCE_LADDER =
  'Each name climbs one ladder: it resolves when this stack, or a package in the same artifact ' +
  '(`packages[]`, ADR-0130 D4), defines it, or when it is a known platform object ' +
  '(`PLATFORM_PROVIDED_OBJECT_NAMES` in `@objectstack/spec/system`, the objects the platform\'s ' +
  'packages, official plugins and cloud runtime register). An unresolved name with no platform ' +
  'prefix is `object-reference-unknown`, an error. An unresolved name WITH a platform prefix ' +
  '(`sys_`, `cloud_`, `ai_`) is `object-reference-unregistered-platform`: no package we know of ' +
  'registers it, but a third-party package still might, so a warning is the honest ceiling.';

/** What a miss costs, per site — both object-reference ids. Held to the rule's sites by its test. */
const OBJECT_REFERENCE_MISS_COST =
  'What a miss costs, per site. A relationship field: the record picker has no object to query, ' +
  '`$expand` has nothing to resolve, and the form renders a relationship control that can never ' +
  'resolve a value. A view container: the runtime indexes a container\'s views by this key ' +
  '(`getViewsByObject()` / `GET /meta/view?object=`), so none of its views appears for any object. An ' +
  'action param\'s `reference`: the picker degrades to a raw record-id text input. Its ' +
  '`objectOverride`: the param inherits its type and options from a field on that object, so it is ' +
  'left untyped. A dashboard filter\'s options source: the dropdown renders an always-empty filter. A ' +
  'dataset\'s base object: a dataset is the FROM of every report and dashboard widget bound to it ' +
  '(ADR-0021), so every one of them queries nothing. A nav entry\'s `requiresObject`: the entry is ' +
  'hidden unless the object is registered, so a typo hides it for good, and it suppresses the nav ' +
  'cross-reference check that would have caught the target; the gated `objectName` is exempt from ' +
  'the build-time check, so it is verified only here. A seed dataset: the seed load finds no object ' +
  'and loads none of its records. A flow node: when no installed package defines the object either, ' +
  'the step asks the engine for an object that is not there and fails the run every time it executes. ' +
  'A standalone action: it registers against no object, so no list or record page carries it.';

const OBJECT_REFERENCE_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'object-reference-unknown',
  covers: 'how an object name resolves, and what a miss costs',
  paragraphs: [
    // The sites are held to the rule by its test, each fired.
    OBJECT_REFERENCE_SITES,
    OBJECT_REFERENCE_LADDER,
    'An error: a stack\'s own objects are namespace-prefixed and present, so an unprefixed name that ' +
      'resolves nowhere has no legitimate elsewhere. Nothing reports the miss at run time.',
    // [#35143] The flow-node split, as `flow-trigger-unknown-object` draws it.
    'One site is split by what the run can see. A flow node\'s `config.objectName` is a warning on ' +
      '`os validate`, `os build` and `os lint`: a package the stack declares in `dependencies` may define ' +
      'the object, and a build cannot see that package\'s objects, so the step may well run. At the ' +
      'runtime save door it is an error: a write into a package is judged against that package\'s ' +
      'closure, and a write that names no package against every object the deployment serves, so a ' +
      'name outside either exists nowhere the run can reach. A stack that defines no object at all is ' +
      'not judged at the seed, flow-node and action sites, nor is a door write when the host hands ' +
      'over no objects.',
    OBJECT_REFERENCE_MISS_COST,
    'To fix it, point the reference at an object this stack or its artifact defines, or at a platform ' +
      'object by its full name (the platform user object is `sys_user`, not `user`). The verdict names ' +
      'the nearest defined object when one is close; a view container written with an object\'s short ' +
      'name in a namespaced package is told the prefixed spelling.',
    // [#27827] The closure case, so the explanation does not contradict the
    // fix line the save door prints under one (ADR-0141 D1).
    'A dataset written into a package at the runtime save door is judged against that package\'s ' +
      'closure instead of one stack: the package\'s own objects, the objects of the packages its ' +
      'manifest declares in `dependencies`, platform objects, and tenant-authored objects that carry ' +
      'no package. A base object outside it, whether it belongs to a package the manifest never ' +
      'declared or exists nowhere at all, is refused with the fix the flow and view doors print for ' +
      'the same closure: declare a dependency on the package that defines the object in the ' +
      '`dependencies` of the written package\'s manifest, or point the dataset at an object inside the ' +
      'closure. A write that names no package, and `os validate`, `os build` and `os lint`, state no ' +
      'closure and print the fix above.',
  ],
};

const OBJECT_REFERENCE_UNREGISTERED_PLATFORM_EXPLANATION: RuleExplanation = {
  rule: 'object-reference-unregistered-platform',
  covers: 'how an object name resolves, and why this rung only warns',
  paragraphs: [
    // The sites are held to the rule by its test, each fired.
    OBJECT_REFERENCE_SITES,
    // The prefixes are held to `PLATFORM_OBJECT_PREFIXES` by the rule's test.
    OBJECT_REFERENCE_LADDER,
    'If nothing provides the name at run time, the reference resolves to nothing and fails ' +
      'silently, at a cost each site spells out below. A guess by prefix alone cannot tell `sys_user` ' +
      '(real) from `sys_approval_process` (removed when approval became a flow node, ADR-0019), which is ' +
      'why the ladder reads the registry.',
    OBJECT_REFERENCE_MISS_COST,
    'So check the spelling against the object the providing package registers (the approval request ' +
      'object is `sys_approval_request`); if a third-party package genuinely provides the name, the ' +
      'warning is expected.',
  ],
};

// ── Capability references (`validate-capability-references.ts`) ───────────

const CAPABILITY_REFERENCE_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'capability-reference-unknown',
  covers: 'where a capability may come from, and why it only warns',
  paragraphs: [
    'A `requiredPermissions` entry names a capability the caller must hold. It is a free string, so ' +
      'a typo (`mange_users` for `manage_users`) parses and fails CLOSED at run time: the gate denies ' +
      'its callers, the safe direction, and nothing tells the author the capability exists nowhere.',
    // The three sources are held to the rule by its test, each one silencing it.
    'A capability is known when it is a built-in platform capability, when the stack or any package ' +
      'of the artifact it is built into declares it with `defineCapability` (`stack.capabilities`, ' +
      'ADR-0066 D1), or when a permission set there grants it through `systemPermissions` (granting ' +
      'declares it). A sibling package\'s grant counts because the runtime counts it: a caller holds ' +
      'the grants of every set it holds, whichever package declared the set. A seed row is no source: ' +
      'no runtime reader consults one, so ship the capability with `defineCapability` instead. ' +
      '`systemPermissions` itself is never reported: it is the declaration side.',
    // The positions are held to the rule by its test, each fired.
    'Judged at every position the key is declared: an object\'s `requiredPermissions` (the array ' +
      'form, or each operation of the per-operation map), each field\'s, each object action\'s and ' +
      'each top-level action\'s, each flow\'s, an app\'s and each of its nav entries (through `navigation`, ' +
      '`areas`, `tabs`, `children` and `items`), a view\'s (its own, its `config`\'s, its default ' +
      '`list`\'s and each `listViews` entry\'s, on views and on objects), a dashboard\'s, and a book\'s ' +
      '`audience.systemPermission`, the same gate on a manual\'s pages.',
    'A warning, not an error: the lint reads every package of the artifact being built, but it ' +
      'cannot see the capabilities other installed packages declare, and the reference fails closed ' +
      'anyway, so a dangling one is almost certainly a typo to surface, not a build to break. If ' +
      'another installed package declares the capability, the warning is expected: leave the ' +
      'reference as it is.',
  ],
};

// ── Object list view mode (`validate-list-view-mode.ts`) ─────────────────────

const LIST_VIEW_FILTERS_IN_VIEWS_MODE_EXPLANATION: RuleExplanation = {
  rule: 'list-view-filters-in-views-mode',
  covers: 'why page filter controls do nothing on an object view',
  paragraphs: [
    'An object\'s list views render in "views" mode: the ViewTabBar owns navigation, one segmented ' +
      'tab per named `listViews` entry. Two page filters-mode controls collide with it and are ignored ' +
      'there (ADR-0047): `quickFilters`, and `userFilters` with `element: "tabs"` or a `tabs` list.',
    'To fix it, pick what the control was for. Named presets on the object are `listViews` entries, ' +
      'each one a tab of the bar; value chips over a field are `userFilters` with `element: ' +
      '"dropdown"`, which an object view does allow; and quick filters or a filters-mode tab strip ' +
      'belong on a page list (InterfaceListPage, "filters" mode), where no ViewTabBar is drawn.',
  ],
};

// ── Liveness ledgers (`lint-liveness-properties.ts`) ─────────────────────────

const LIVENESS_LEDGER_UNREADABLE_EXPLANATION: RuleExplanation = {
  rule: 'liveness-ledger-unreadable',
  covers: 'why a missing liveness ledger switches warnings off',
  paragraphs: [
    'A metadata type\'s author warnings about declared-but-inert properties are read from its ' +
      'liveness ledger, the `TYPE.json` file `@objectstack/spec` ships in its `liveness/` directory. ' +
      'When that file is missing, or does not parse as a ledger, every such warning for the type is ' +
      'switched off, and this finding is reported once per run for the type.',
    'This is a packaging fault in the platform, not an authoring error: nothing in the metadata being ' +
      'linted caused it, and the rule\'s silence about that type means nothing until it is fixed. ' +
      'Reinstall or repair `@objectstack/spec` so its `liveness/` directory ships intact.',
  ],
};

// ── Page field bindings (`validate-page-field-bindings.ts`) ──────────────────

const PAGE_FIELD_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'page-field-unknown',
  covers: 'how a page binding names a field',
  paragraphs: [
    'A page component binds fields by name, and each name must match one of the bound object\'s ' +
      'declared fields (declared includes fields an `objectExtensions` entry of the same artifact ' +
      'adds), or a system field, exactly: a misspelt or renamed field resolves to nothing, ' +
      'at the cost the message names.',
    'To fix it, correct the name (the `fix:` line names the nearest declared field when one is ' +
      'close) or add the field to the object. Not judged here: a dotted relationship path ' +
      '(`account.name`), which the query engine resolves, and an object this stack does not define.',
  ],
};

const PAGE_SECTION_COUNT_NOT_MULTI_VALUE_EXPLANATION: RuleExplanation = {
  rule: 'page-section-count-not-multi-value',
  covers: 'which fields a section heading can count',
  paragraphs: [
    'A section heading\'s `{{ count }}` counts the values of the field the section is bound to. On a ' +
      'single-value field it can only ever read 0 or 1: a number that looks like a count and is not one.',
    'A multi-value field is `multiselect`, `checkboxes` or `tags`, or a `select`, `lookup`, `user`, ' +
      '`file` or `image` field declared with `multiple: true`. Count one of those; to show a single ' +
      'value, list the field in the section\'s `fields` instead. Not reported: a dotted relationship ' +
      'path, or a field whose type this stack cannot resolve.',
  ],
};

const PAGE_FIELD_UNPROVISIONED_EXPLANATION: RuleExplanation = {
  rule: 'page-field-unprovisioned',
  covers: 'why a page binding on an unprovisioned anchor is blank',
  paragraphs: [
    UNPROVISIONED_ANCHOR_CAUSE,
    'A page component that binds such an anchor reads a column that holds nothing, at the cost the ' +
      'message names for its position: a display binding renders blank on every record, a query ' +
      'predicate can never match a real value (on SQLite it degrades to constant-false and the ' +
      'surface reads as "there is no data"), and a field a section heading counts reads 0 on every ' +
      'record. A `kind: \'react\'` page\'s blocks are judged the same way, under the same id.',
    'Only a name that resolved BECAUSE it is injected is judged — an author-declared column of the ' +
      'same name is one the author vouches for — and a dotted relationship path is not judged. The rule ' +
      'is a warning in every position, the query one included, where a genuinely missing field is an ' +
      'error: it cannot see the remote table, only that the platform provisions no storage.',
    UNPROVISIONED_ANCHOR_REMEDY,
  ],
};

/**
 * What a section's `group` reference is, the half the two section-group ids
 * (`page-section-group-unknown`, `form-section-group-unknown`) share. Their
 * one-line `fix:` comes from one helper, `checkSectionGroupRefs()`.
 */
const SECTION_GROUP_REFERENCE: readonly string[] = [
  'A layout section may name one of its object\'s declared field groups instead of listing its ' +
    'members: `{ group: \'contact_info\' }`. The section then inherits its members and presentation ' +
    'from the object\'s `fieldGroups` entry with that key (ADR-0085 §5). A section either names a ' +
    'group or enumerates `fields`, never both, so a key that matches no declared group leaves it with ' +
    'no members, and the whole section silently does not render.',
  'The key is judged against the groups the bound object DECLARES (`fieldGroups[].key`), not the ' +
    'ones the layout derives: a declared group no visible field joins is a different question. An ' +
    'object this stack does not define is not judged. The rule is a warning: the section is missing ' +
    'on screen, and no query reads the key.',
  'To fix it, correct the key (the `fix:` line names the nearest declared group when one is close), ' +
    'or declare the group on the object — `fieldGroups: [{ key, label }]` — and set `group` to that ' +
    'key on each field that belongs in it: membership is declared on the FIELD, never on the group. ' +
    'An object with no field groups yet can take the members as the section\'s `fields` list instead.',
];

const PAGE_SECTION_GROUP_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'page-section-group-unknown',
  covers: 'how a page section inherits a field group',
  paragraphs: [
    ...SECTION_GROUP_REFERENCE,
    'On a page the reference is a `record:details` section\'s `group`, resolved against the object ' +
      'the component binds (its `dataSource.object`, then `properties.object`, then the binding it ' +
      'inherits from its container, then the page\'s `object`).',
  ],
};

const FORM_SECTION_GROUP_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'form-section-group-unknown',
  covers: 'how a form section inherits a field group',
  paragraphs: [
    ...SECTION_GROUP_REFERENCE,
    'On a form view the reference is a section\'s `group`, in `sections` and in the legacy `groups` ' +
      'alias alike, resolved against the object the form binds (its own `objectName`, `object` or ' +
      '`data.object`, else its container\'s, else the container\'s list binding).',
  ],
};

const FORM_VIEW_INTERNAL_NOT_LOADED_EXPLANATION: RuleExplanation = {
  rule: 'form-view-internal-not-loaded',
  covers: 'why an internal create or edit form no longer loads',
  paragraphs: [
    'The Console\'s record create and edit surfaces — the create dialog, the full-page create, a create ' +
      'or edit an action opens, and the edit dialog — lay a record out by its object\'s field groups ' +
      '(`fieldGroups`) and follow the rules declared on its fields: `required`, `requiredWhen`, ' +
      '`visibleWhen`, `readonlyWhen`, and `showOnCreate` for a field a create should not ask for. They no ' +
      'longer load an object\'s internal form view, so its sections, tabs, wizard steps, subforms, ' +
      '`modalSize`, `buttons`, `layout` and `defaults` steer nothing.',
    'The forms reported are the ones those surfaces used to load: a view container\'s default `form`, ' +
      'its `formViews.default` and `formViews.create`, and a stored form view item that is the default ' +
      '(`isDefault`) or is named `<object>.create`. A form shared publicly (`sharing.enabled: true`) keeps ' +
      'loading at its own link and is never reported; neither is a form view under any other name, which ' +
      'an action of type `form` opens by that name. Nor is a default or create form that an action of type ' +
      '`form` opens by name: its `target` equals the name the form is served under (`<object>.form` for a ' +
      'container\'s default form, `<object>.create` for its `formViews.create`), so it keeps loading there.',
    'The rule is a warning: the declared form still parses, installs and runs, and changes nothing. To ' +
      'clear it, move the sections into the object\'s field groups, put each required and show/hide rule ' +
      'on its field (a create-time default goes on the field\'s `defaultValue`), and delete the form.',
  ],
};

// ── Form items (`validate-form-items.ts`, ADR-0159) ───────────────────────────

const FORM_PUBLIC_ADDRESS_TAKEN_EXPLANATION: RuleExplanation = {
  rule: 'form-public-address-taken',
  covers: 'why two forms cannot share one public address',
  paragraphs: [
    'A public form answers at `/forms/<slug>`, the slug its `sharing.publicLink` names. Two forms on one ' +
      'address answer one of them, and nothing says which: the anonymous doors take the first form that ' +
      'is open there, so a second form can take over an address an administrator thinks is closed.',
    'A form HOLDS an address while its `sharing.publicLink` names it, switched on or off: a form that ' +
      'keeps its link with `enabled: false` or `allowAnonymous: false` still holds it, so a successor on ' +
      'the same address is refused until the retired form\'s link is cleared. The forms read are every ' +
      'authored `form` item and every form an old `view` shape carries (a container\'s `form`, a ' +
      '`formViews` entry, a `viewKind: \'form\'` item), under the names they are served as.',
    'Only an authored `form` left OPEN on a held address is refused; a closed form is never refused, and ' +
      'two old-shape forms on one address keep today\'s behaviour. The runtime `form` write door refuses ' +
      'the same save with `409 FORM_ADDRESS_TAKEN`. To clear it, give the form another public link, or ' +
      'clear the link of the form that holds the address.',
  ],
};

const FORM_CONSUMER_LESS_EXPLANATION: RuleExplanation = {
  rule: 'form-consumer-less',
  covers: 'what counts as a consumer of a form',
  paragraphs: [
    'A `form` item is a named form with a consumer (ADR-0159 D1): a public link (`sharing.publicLink`), ' +
      'or an action of `type: \'form\'` whose `target` is the form\'s name. A form with neither is reached ' +
      'by nothing: it installs and steers nothing. A record create or edit form is not a `form` item; it ' +
      'is the object\'s `fieldGroups`.',
    'Not raised for an item that declares `overrides`: an override with no link over a base form that has ' +
      'a consumer is what keeps that address closed, and removing it would re-open the base\'s form. The ' +
      'rule is a warning. To clear it, give the form a public link, open it from an action of type `form`, ' +
      'or remove it.',
  ],
};

const FORM_OBJECT_OUTSIDE_CLOSURE_EXPLANATION: RuleExplanation = {
  rule: 'form-object-outside-closure',
  covers: 'which objects a form may bind',
  paragraphs: [
    'A `form` item submits into the one object its `object` names (ADR-0159 D2). Under a stated package ' +
      'scope that object must be inside the package\'s closure: its own objects, the objects of the ' +
      'packages its manifest declares in `dependencies`, and platform objects — the closure a list view\'s ' +
      'object is judged against. A form bound outside it installs into a deployment where the object may ' +
      'not exist, and its public submit has nowhere to write.',
    'To clear it, bind the form to an object inside the closure, or declare a dependency on the package ' +
      'that ships the object.',
  ],
};

const FORM_OBJECT_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'form-object-unknown',
  covers: 'why a form must bind an object that exists',
  paragraphs: [
    'A `form` item submits into the one object its `object` names (ADR-0159 D2). Judged against the whole ' +
      'collection a runtime write is judged against, the object exists nowhere in the deployment, so the ' +
      'form has nothing to render and its submit nothing to write into.',
    'To clear it, bind the form to an object that exists, or save the object before you publish the form.',
  ],
};

// ── Flow template paths (`validate-flow-template-paths.ts`) ───────────────────

const FLOW_TEMPLATE_FIELD_UNPROVISIONED_EXPLANATION: RuleExplanation = {
  rule: 'flow-template-field-unprovisioned',
  covers: 'why a template hole on an unprovisioned anchor is empty',
  paragraphs: [
    UNPROVISIONED_ANCHOR_CAUSE,
    'A `{{ record.<anchor> }}` hole in a flow node\'s text — a notify title or body, an http body — on ' +
      'a flow triggered by such an object renders from the flow record, where the anchor carries no ' +
      'value: the hole renders an empty string on every run, and nothing reports it.',
    'Only the trigger root is judged: the injected columns are read off the start node\'s object, and ' +
      'a flow variable a `get_record` node binds has no counterpart. A CRUD node\'s `filter` operand is ' +
      'a value slot, not a template, and is not scanned. The rule is a warning because it cannot see ' +
      'the remote table, only that the platform provisions no storage.',
    UNPROVISIONED_ANCHOR_REMEDY,
  ],
};

const FLOW_TEMPLATE_LOOKUP_TRAVERSAL_EXPLANATION: RuleExplanation = {
  rule: 'flow-template-lookup-traversal',
  covers: 'why a lookup hop in a template renders empty',
  paragraphs: [
    'A flow record carries a relationship field (`lookup`, `master_detail`, `user` or `tree`) as its ' +
      'foreign-key id, a scalar, not as the related record, so a `{{ record.<lookup>.<field> }}` hole ' +
      'walks `.<field>` on a string id and renders an empty string at run time, with no error. The same ' +
      'holds for a record a `get_record` node reads into a flow variable. A trailing numeric segment ' +
      '(`{{ record.target_channels.0 }}`) indexes a `multiple` lookup and is not a hop, and a sub-path ' +
      'on any other field type is left alone.',
    'On the trigger root the start node can opt in: `config.expand` names relations (a string or a ' +
      'list), and the engine re-reads the triggering record with those relations expanded, one hop ' +
      'deep, as the run\'s identity, so the related object\'s record and field access rules apply as ' +
      'the run. A hop through a relation named there resolves and is not reported.',
    '`config.expand` is the start node\'s opt-in and covers the trigger record alone: a record read ' +
      'into a flow variable is never expanded, so the `fix:` line on a variable root does not ' +
      'prescribe it.',
    'To fix it, reference the foreign-key id itself (`{{ record.<lookup> }}`), project the related ' +
      'value onto this object with a formula field and reference that, read the related record with a ' +
      '`get_record` node and reference its fields, or — on the trigger root — add the relation to the ' +
      'start node\'s `config.expand`. The rule is a warning: the run completes, with a blank where the ' +
      'value should be.',
  ],
};

// ── Flow reference syntax (`lint-flow-patterns.ts`) ──────────────────────────

/** Where a flow node reads `{{ }}`, shared by the two wrong-syntax entries. */
const FLOW_TEXT_SLOTS =
  'Double-brace `{{ }}` is the template dialect of a flow\'s text slots only: a notify `title` / ' +
  '`message` / `actionUrl`, an http `url` and `headers` values, a screen `title` / `description`, an ' +
  '`end` `message`.';

/** The literals and every other config value, shared by the two wrong-syntax entries. */
const FLOW_LITERALS =
  'A node\'s literals (a notify `sourceObject`, `actorId` and `payload`; an http `method`, `durable`, ' +
  '`timeoutMs` and `signingSecret`) and every config value outside the text and value slots are read as ' +
  'written: neither `{var}` nor `{{ }}` resolves there, and nothing evaluates a reference, braced or ' +
  'bare. A brace token in a literal is refused at `objectstack validate` and `registerFlow`, and in ' +
  '`signingSecret`, whose secret the flow credential store may hold, by the executor\'s parse. Write ' +
  'the value itself.';

/** What the spelling on the `fix:` line does not show, shared by the two wrong-syntax entries. */
const FLOW_CEL_CAVEATS =
  'Two CEL facts the spelling does not show. CEL refuses an absent variable or key where the template ' +
  'wrote nothing, so guard one that may be absent with `has()`, a step at a time from `vars`, which ' +
  'holds only the variables the run has bound: `has(vars.a) && has(vars.a.b) ? vars.a.b : null`, which ' +
  'writes (or, to a callee, hands) `null` where the template wrote nothing. And text with holes is one ' +
  'CEL concatenation: wrap a hole that is not a string in `string(…)`, and one that may be null in ' +
  '`coalesce(…, \'\')`, because CEL refuses `+ null`.';

/** A CRUD node's filter operand, shared by the two wrong-syntax entries. */
const FLOW_FILTER_OPERAND =
  'A filter operand envelope is evaluated before the query. One that evaluates to `null` refuses the ' +
  'node, because an absent condition does not narrow a query, it widens it; so where the value may be ' +
  'absent, route around the node with a `decision` rather than guarding it.';

/** Where an envelope at the string's place would not evaluate, shared by the two wrong-syntax entries. */
const FLOW_NO_ENVELOPE_POSITIONS =
  'Where an envelope at the string\'s own place would not evaluate, the `fix:` line names none. A ' +
  'string inside an object or list literal is stored as the object it spells, so compute the whole ' +
  'value as one CEL envelope that builds a CEL map or list literal with this string\'s spelling at its ' +
  'place (wrap each entry in `dyn(…)` where literal and computed values mix). A legacy `assignment` ' +
  'shape (the `assignments: [{ variable, value }]` array, or variables written as the config\'s own ' +
  'keys) evaluates nothing, so move the assignments into the canonical `assignments: { … }` map and ' +
  'write the envelope there.';

const FLOW_DOUBLE_BRACE_INTERPOLATION_EXPLANATION: RuleExplanation = {
  rule: 'flow-double-brace-interpolation',
  covers: 'where `{{ }}` is a template, and what replaces it',
  paragraphs: [
    FLOW_TEXT_SLOTS + ' Anywhere else in a node\'s config a `{{ }}` renders nothing: the string is stored ' +
      'or sent as the literal text it spells.',
    'A value slot (a record write\'s `fields`, an `assignment` value, a filter operand, a callee\'s ' +
      'input map, a screen\'s prefill or record id, an http `body`) reads a CEL value envelope, ' +
      '`{ dialect: \'cel\', source: \'…\' }`, and no template: the value-slot refusal reads a `{{ }}` ' +
      'string\'s outer braces as literal text, so the build refuses it, and the spelling that refusal ' +
      'gives keeps the braces as text. The `fix:` line names the value-slot judge\'s own spelling of ' +
      'the holes the string means instead: each `{{ x }}` hole is the CEL path `x`.',
    FLOW_NO_ENVELOPE_POSITIONS,
    FLOW_CEL_CAVEATS,
    FLOW_FILTER_OPERAND,
    FLOW_LITERALS,
  ],
};

const FLOW_BARE_DOLLAR_REFERENCE_EXPLANATION: RuleExplanation = {
  rule: 'flow-bare-dollar-reference',
  covers: 'how a bare `$` reference is written in each slot',
  paragraphs: [
    'A bare `$name.path` in a flow node\'s config is never resolved: it is stored or sent as the ' +
      'literal text it spells. How to write the reference depends on the slot the string sits in.',
    'In a text slot (where `{{ }}` is the template; `os explain flow-double-brace-interpolation` ' +
      'lists them) it becomes a hole, `{{ $error.message }}`, when the flow engine binds its `$` root. ' +
      'A hole over any other `$` name is refused: a variable the flow binds itself (a declared ' +
      'variable, an `assignment` target, an `outputVariable`, a `try_catch` `errorVariable`) is ' +
      'written without the `$`, and any other value is computed into a variable with an `assignment` ' +
      'node and written `{{ v }}`.',
    'In a value slot (a record write\'s `fields`, an `assignment` value, a filter operand, a ' +
      'callee\'s input map, a screen\'s prefill or record id, an http `body`) the reference is the CEL ' +
      'value envelope the spec\'s value-slot judge spells for the `{…}` token it names, and the ' +
      '`fix:` line carries that spelling: a `$` root the engine binds reads as that variable ' +
      '(`$error.message` is `vars["$error"].message`), and any other `$` root names the flow\'s own ' +
      'variable, written without the `$` (`$source.id` is `source.id`).',
    'The run user, `$User.Id`, is `current_user.id`. In a flow that can run without a user (a ' +
      'schedule, or a record change made by a system write) `current_user` is `null` and that read ' +
      'fails the run, so write `current_user != null ? current_user.id : null` there; the guarded form ' +
      'writes `null` where the template wrote nothing, which on `update_record` clears a stored value ' +
      'the template left alone. In a text slot, compute it into a variable with an `assignment` node ' +
      '(`assignments: { v: { dialect: \'cel\', source: \'current_user.id\' } }`) and write `{{ v }}`. ' +
      'Any other `$User` path never resolved: `current_user` carries only `id`, `positions`, ' +
      '`organizationId` and `isPlatformAdmin`, so read the user record by `current_user.id` with a ' +
      '`get_record` node (`objectName: \'sys_user\'`) and read the field off its `outputVariable`.',
    FLOW_NO_ENVELOPE_POSITIONS,
    FLOW_CEL_CAVEATS,
    FLOW_FILTER_OPERAND,
    FLOW_LITERALS,
  ],
};

// ── Flow anti-patterns (`lint-flow-patterns.ts`) ─────────────────────────────

/** The minimal `catch` region, shared by the two containment entries; its `fix:` lines spell the same region. */
const FLOW_MINIMAL_CATCH =
  'A `catch` region cannot be empty: its `nodes` is `.min(1)`, so `catch: {}` and `catch: { nodes: [] }` are ' +
  'both refused by the parse. The shortest handler that works is one bare `assignment` node with no `config`, ' +
  '`catch: { nodes: [ { id: \'handled\', type: \'assignment\', label: \'Handled\' } ] }`; the region\'s `edges` ' +
  'may be omitted, and so may the `try_catch` node\'s `errorVariable`, which defaults to `$error`.';

/** Where the containment pattern is written out, shared by the two containment entries. */
const FLOW_CONTAINMENT_DOCS =
  'The pattern is written out in content/docs/automation/flows.mdx §"Per-iteration containment".';

const FLOW_LOOP_BODY_UNCONTAINED_EXPLANATION: RuleExplanation = {
  rule: 'flow-loop-body-uncontained',
  covers: 'why a loop body needs its own `try_catch`',
  paragraphs: [
    'A node counts as one that can fail when its executor can end a run for a reason not knowable at ' +
      'authoring time (an absent row, a refused write, a 500, a connector outage, a child flow that died): ' +
      '`get_record`, `create_record`, `update_record`, `delete_record`, `http`, `notify`, ' +
      '`connector_action`, `script`, `subflow`, `map` and `approval`. A node type outside that list, a ' +
      'plugin\'s included, is not judged.',
    'Containment is judged by ancestry, not depth: a `try_catch` anywhere between the loop and the node ' +
      'contains it, a `parallel` branch is walked through, and a nested `loop` is judged on its own, so each ' +
      'node is reported once, against its innermost loop. A `try_catch` with no `catch` counts as containment ' +
      'here, because `flow-try-catch-without-catch` reports it and names the missing key. A `loop` with no ' +
      '`body` (the legacy flat-graph form) is not judged.',
    FLOW_MINIMAL_CATCH + ' Measured with that handler, a 5-item sweep whose 3rd item fails processes all 5 ' +
      'items and the run completes.',
    'A loop that is meant to stop at its first failure is a legitimate reading, so this is a warning and ' +
      'never fails a build. ' + FLOW_CONTAINMENT_DOCS,
  ],
};

const FLOW_TRY_CATCH_WITHOUT_CATCH_EXPLANATION: RuleExplanation = {
  rule: 'flow-try-catch-without-catch',
  covers: 'why a `try_catch` with no `catch` contains nothing',
  paragraphs: [
    'Reported wherever the node sits, at any depth of the flow. A `catch` that is present but malformed is ' +
      'refused by the parse itself, with the schema\'s own message, so it is not reported here. Inside a ' +
      '`loop` body, `flow-loop-body-uncontained` counts any enclosing `try_catch` as containment, so a ' +
      'catch-less one is reported once, here, where the missing key can be named.',
    FLOW_MINIMAL_CATCH,
    'If failing loudly is the intent, a `try_catch` with only `try` (and optionally `retry`) is a legitimate ' +
      'retry-then-fail shape, so this is a warning and never fails a build. ' + FLOW_CONTAINMENT_DOCS,
  ],
};

const FLOW_MULTI_WRITE_UNFILTERED_EXPLANATION: RuleExplanation = {
  rule: 'flow-multi-write-unfiltered',
  covers: 'when a bulk write is bounded by nothing',
  paragraphs: [
    'A filter carries no condition when the key is absent, when it is `{}`, or when the Filter Protocol\'s ' +
      'identity reduction (the one the SQL, MongoDB and memory drivers execute) resolves it to true, such as ' +
      '`{ $and: [] }`; a filter the reduction cannot resolve is not reported. Only `multi: true` itself ' +
      'declares bulk intent: a `multi: \'true\'` string is refused by the parse.',
    'The worked example is examples/app-showcase `showcase_inquiry_purge`, whose bulk delete is bounded by ' +
      'a predicate. If emptying or rewriting the whole object really is the intent, keep the node: ' +
      '`multi: true` is how a flow declares bulk intent, and the engine admits a whole-object write declared ' +
      'that way, so this is a warning, not a gate, and the run-time path stays open.',
    'Distinct from the run-time erased-condition guard, which REFUSES this node at run time when a condition ' +
      'you WROTE evaluated to nothing: that guard is keyed on "a written condition is gone" and deliberately ' +
      'not on "the filter is empty", which is the fact this rule judges at authoring time.',
  ],
};

const FLOW_MULTI_UPDATE_MOVES_STORED_INPUT_EXPLANATION: RuleExplanation = {
  rule: 'flow-multi-update-moves-stored-input',
  covers: 'a multi update that moves a stored expression input',
  paragraphs: [
    'A stored computed field is any field but a `formula` that declares an `expression`: the engine computes it ' +
      'from the row each write stores. A predicate update (`multi: true`) is one statement that writes one patch ' +
      'to every matched row, and it is never split into single-row writes, so the computed value can be stored ' +
      'only when it is the same on every matched row. When the patch moves an input to values that compute ' +
      'differently on different rows, the whole update is refused with `VALIDATION_FAILED` and nothing is written.',
    'The shape that always works reads the rows, loops and updates each by id: a `get_record` with the same ' +
      'filter and a `limit` above 1 bound to an `outputVariable`, a `loop` over that list, and inside the loop ' +
      'an `update_record` with `filter: { id: item.id }` (the loop\'s `iteratorVariable`) and no `multi`. Each row ' +
      'is then computed from its own stored row. Wrap the loop body in a `try_catch` if one refused row should ' +
      'not end the sweep.',
    'An input is a field the `expression` reads as `record.FIELD`, or through a reference field, or through ' +
      'another stored field that reads it. Setting a stored field itself is not reported: its value is computed, ' +
      'never taken from the patch. This is a warning, not a gate: a patch that sets the inputs to values that ' +
      'compute the same result on every matched row is stored, and which case a run meets depends on its rows.',
  ],
};

const FLOW_DECISION_INCLUSIVE_OVERLAP_EXPLANATION: RuleExplanation = {
  rule: 'flow-decision-inclusive-overlap',
  covers: 'when an inclusive decision runs more than one branch',
  paragraphs: [
    'An edge-branched decision is exclusive by default: with `mode` omitted, the first out-edge whose ' +
      'condition holds, in declaration order, wins, and an `isDefault: true` edge runs only when none did. ' +
      'Keep `mode: \'inclusive\'` only where running every matching branch is the intent. The rule cannot ' +
      'prove the conditions disjoint over CEL, so it is a warning and never fails a build.',
    'Counted over conditioned out-edges only: a `fault` edge is error routing, and an `isDefault` edge opens ' +
      'only when nothing else did, so one conditioned edge beside a default is not reported (there the two ' +
      'modes cannot differ).',
    // Named as the bare command, the way descriptive prose names it: a quoted
    // `--from N` marker is judged as a prescription by the spec class pin
    // `shared/retired-key-migrate-sentence.test.ts`, and this is not one.
    'A flow authored against protocol major 17 and converted by `os migrate meta` carries ' +
      '`mode: \'inclusive\'` wherever two or more conditioned out-edges left a decision (the ' +
      '`flow-decision-mode-inclusive-explicit` conversion writes it so the run does not change ' +
      'silently): delete it where the branches partition.',
  ],
};

const FLOW_APPROVAL_REVISE_TARGET_NOT_SERVICE_OWNED_EXPLANATION: RuleExplanation = {
  rule: 'flow-approval-revise-target-not-service-owned',
  covers: 'why the revise window is an `approval_revise` node',
  paragraphs: [
    'The revise window is ended by `POST /api/v1/approvals/requests/:id/resubmit`, not by a signal, so a ' +
      '`waitEventConfig` on it has nothing to wait for: drop it when retyping the node.',
    'ADR-0044 D3 originally said `wait` here; its 2026-07-28 amendment reversed that, because a `wait` is ' +
      'resumable by anyone with the run id, while the run-resume route continues a pause on a service-owned ' +
      'node type only through the service that owns it. `sendBack` refuses any other target before it ' +
      'changes anything, which is why this fails the build.',
    'The whole loop: the `revise` edge reaches the `approval_revise` node, whose resubmit edge returns to ' +
      'the approval marked `type: \'back\'`, and `maxRevisions` bounds it. examples/app-showcase ' +
      '`showcase_budget_approval` is the reference shape.',
  ],
};

const FLOW_TIME_RELATIVE_ANTIPATTERN_EXPLANATION: RuleExplanation = {
  rule: 'flow-time-relative-antipattern',
  covers: 'why a date equality on a record trigger misfires',
  paragraphs: [
    'Reported on a `record-*` trigger whose start condition puts a time function (`daysFromNow`, `daysAgo`, ' +
      '`today`, `now`, `date`, `datetime`) beside `==` or `!=`, on either side. Range comparisons (`>=`, ' +
      '`<=`) are not reported: they are the building block of the correct shape. A `schedule` trigger is not ' +
      'judged.',
    'The robust shape is a daily sweep. Declared, it is a `schedule` flow whose start node carries a ' +
      '`config.timeRelative` descriptor (the object, the date field, and `withinDays` or `offsetDays`): it is ' +
      'swept daily and runs once per record whose date falls in the window. Hand-written, it is a daily ' +
      '`schedule` flow whose `get_record` filters the date field with a range (`$gte` / `$lt`), never an ' +
      'equality (`os explain flow-date-equality-filter`).',
    'Either way the run has no trigger user, so a sweep that reads or writes records declares ' +
      '`runAs: \'system\'` (`os explain flow-runas-unscoped`).',
  ],
};

const FLOW_DATE_EQUALITY_FILTER_EXPLANATION: RuleExplanation = {
  rule: 'flow-date-equality-filter',
  covers: 'why a date filter needs a window, not an equality',
  paragraphs: [
    'Reported for a field bound directly to a time-function value (an implicit equality), or through `$eq` ' +
      'or `$in`, inside `$and` / `$or` too. Range operators (`$gte`, `$gt`, `$lte`, `$lt`) and `$ne` are the ' +
      'correct shape and are never reported.',
    'A one-day window, `{ $gte: daysFromNow(N), $lt: daysFromNow(N+1) }`, matches the whole day, and ' +
      'abutting windows tile the timeline, so with several tiers wrapped in `$or` each row matches exactly ' +
      'once.',
    'A T-minus rule can declare the sweep instead: a `schedule` flow whose start node carries a ' +
      '`config.timeRelative` descriptor with `offsetDays` runs once per record on each offset day.',
  ],
};

const FLOW_RUNAS_UNSCOPED_EXPLANATION: RuleExplanation = {
  rule: 'flow-runas-unscoped',
  covers: 'why a flow with no trigger user runs as `system`',
  paragraphs: [
    '`runAs` is enforced (ADR-0049, ADR-0073 D5): `\'user\'`, the default when none is declared, scopes each ' +
      'data operation to the triggering user\'s grants, and with no trigger user the runtime refuses the ' +
      'operation rather than run it unscoped. A schedule, time-relative or api trigger provably resolves no ' +
      'user, so a flow with a data node anywhere in it, a `loop` body included, can never complete; that is ' +
      'why this fails the build. A flow with no data node is not reported.',
    '`runAs: \'system\'` makes the elevation explicit: the run reads and writes every record. Except behind an ' +
      'anonymous door: publish refuses `system` on a flow that an `authRequired: false` endpoint of type ' +
      '`flow` triggers (ADR-0138 D2b); serve that caller through an authenticated endpoint, the flow\'s ' +
      'signed inbound hook, or a public form.',
    'A record-change flow fired by a write that carried no user meets the same refusal, but whether a write ' +
      'carries a user is not knowable at authoring time, so that case is refused at run time only.',
  ],
};

const FLOW_DECISION_MODE_INVALID_EXPLANATION: RuleExplanation = {
  rule: 'flow-decision-mode-invalid',
  covers: 'which `mode` a decision takes',
  paragraphs: [
    'With `mode` omitted, an edge-branched decision is exclusive: the first out-edge whose condition holds, ' +
      'in declaration order, wins. `mode: \'inclusive\'` takes every out-edge whose condition holds. A ' +
      '`conditions` list is first-match on its own and takes no `mode`, so a legal `mode` beside a non-empty ' +
      '`conditions` list is refused as well: it would be accepted and never read.',
    'The finding is the spec\'s own `DecisionConfigSchema` issue, and `registerFlow` refuses this flow with ' +
      'the same sentence, so it can never arm; that is why this fails the build. Fix the node in the flow ' +
      'definition.',
  ],
};

const FLOW_DECISION_UNCONDITIONAL_BRANCH_EXPLANATION: RuleExplanation = {
  rule: 'flow-decision-unconditional-branch',
  covers: 'how a decision gates its out-edges',
  paragraphs: [
    'An out-edge is gated by a `condition`, by `isDefault: true` (taken only when no sibling condition ' +
      'matched, the BPMN default flow), or by a `label` the decision selects through a matching ' +
      '`config.conditions[].label`. Declare the branching one way and one way only.',
    'If the unconditional fan-out is what you meant, drop `type: \'decision\'` and use the node it already ' +
      'behaves as. Both shapes stay warnings: one guarded and one unconditional out-edge is a legal "maybe ' +
      'notify, always continue" fan-out, and an all-unconditional decision is that same fan-out under a ' +
      'mis-chosen node type.',
    'Not reported here: a decision routing by `config.conditions[]` labels alone has declared its branching ' +
      'on the node, and a declared label no out-edge carries is `flow-branch-label-unmatched`. A `fault` edge ' +
      'is error routing and never counts as a branch.',
  ],
};

const FLOW_ERROR_LABEL_NOT_FAULT_EXPLANATION: RuleExplanation = {
  rule: 'flow-error-label-not-fault',
  covers: 'which failures a `fault` edge routes',
  paragraphs: [
    'Only runtime failures route through a `fault` edge. A guard refusal (a filter token that resolved to ' +
      'nothing, a missing required config key, an unscoped run) stays fatal by design and must be fixed in ' +
      'the metadata, not handled.',
    'The labels read as an error path are `error`, `fault`, `failure`, `failed`, `catch`, `on_error`, ' +
      '`onerror` and `on error`, compared trimmed and case-insensitively. Not reported: an edge that is ' +
      'already `type: \'fault\'`, an edge with a `condition`, and an edge out of a `decision`, `approval`, ' +
      '`screen` or `try_catch` node, which picks its out-edge by label, so the label is load-bearing there.',
  ],
};

const FLOW_BRANCH_LABEL_UNMATCHED_EXPLANATION: RuleExplanation = {
  rule: 'flow-branch-label-unmatched',
  covers: 'how a decision label selects its out-edge',
  paragraphs: [
    'Labels are compared trimmed and case-insensitively. Use one mechanism per decision, never both: ' +
      '`config.conditions[]` with an out-edge whose `label` matches each declared branch, or branching on the ' +
      'out-edges themselves (a `condition` per branch plus `isDefault: true` on the fallback).',
    'No reading of this metadata routes what it says, on any run, and the run completes green having taken ' +
      'the wrong path, so this fails the build. A stored flow authored before the rule still reaches run ' +
      'time, where the engine warns when it meets the shape.',
  ],
};

// ── Name-bound action references (`validate-action-name-refs.ts`) ──────────

const ACTION_NAME_UNDEFINED_EXPLANATION: RuleExplanation = {
  rule: 'action-name-undefined',
  covers: 'which surfaces bind an action by name, and how it resolves',
  paragraphs: [
    // The surfaces are held to the rule by its test, each fired.
    'These surfaces bind an action by NAME rather than by its `locations`, each through a plain ' +
      'string the schema cannot check: a list view\'s `rowActions` and each ' +
      '`bulkActionDefs` entry with `execution: \'aggregate\'` (on a view\'s default `list`, each ' +
      '`listViews` entry, and an object\'s own `listViews`); a `record:quick_actions` component\'s ' +
      '`actionNames`; a `record:alert` call-to-action (`action.actionName`); a `page:header`\'s ' +
      '`actions`; a `record:related_list`\'s `actions`; an `action` nav entry\'s ' +
      '`actionDef.actionName`; and an `object` nav entry\'s deep-link `runAction`.',
    'A name resolves when any action in the stack carries it: a `stack.actions` entry or an entry ' +
      'of any object\'s `actions`. The runtime ships no built-in action names (`list` and ' +
      '`record_row` are locations, not actions), so a name that resolves nowhere is dead: most ' +
      'surfaces draw a button that does nothing when clicked, the alert drops its call-to-action ' +
      'without a word, and the header draws no button, with only a browser-console warning. An ' +
      'error: there is no cross-package escape to soften it with, and an action another installed ' +
      'package contributes is the one legitimate miss.',
    'To fix a miss, define the action — a `stack.actions` entry or an entry of the object\'s `actions` — ' +
      'placed where the surface looks for it, or remove the reference. A `page:header` draws only actions ' +
      'placed at `record` or `record_page`, so a header action needs one of the two in its ' +
      '`locations`; an aggregate `bulkActionDefs` entry and an alert\'s call-to-action place an action ' +
      'by name, with no `locations` entry.',
    // The drawn locations are held to the rule by its test, over every location.
    'A `record:related_list` is the exception, and resolves the way its renderer does: against the ' +
      'RELATED object\'s own actions (written on it, or a `stack.actions` entry bound to it by ' +
      '`objectName`), never the page\'s object or a global action, and only an action placed at a ' +
      'location the list draws (`list` as a header button, `record`, `record_row` and `record_related` ' +
      'as a row-menu item): naming it in `actions` is not a placement. An id that misses either test ' +
      'draws no button, only a refusal notice above the list. So define the action on the related ' +
      'object (in its `actions`, or in `stack.actions` with `objectName` naming it) with one of those ' +
      'locations, or name one of the related object\'s own actions; ignore the error only if another ' +
      'installed package binds the action to that object. A related object this stack does not ' +
      'define is not judged: its actions live in another package.',
    'Not judged elsewhere: whether a view\'s action belongs to the view\'s own object, and whether ' +
      'it declares the location the surface filters on. Both are real but distinct questions, and ' +
      'only the related list answers them itself.',
  ],
};

// ── Import mapping targets (`validate-mapping-target-fields.ts`) ───────────

const MAPPING_TARGET_FIELD_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'mapping-target-field-unknown',
  covers: 'what an import mapping target may name',
  paragraphs: [
    'An import mapping\'s `fieldMapping[].target` names the field of its `targetObject` a column ' +
      'is written into. The import endpoint refuses a mapping with a target it cannot write before ' +
      'any row, on the dry run and the commit alike (`INVALID_FIELD`), so the mapping imports ' +
      'nothing; this rule reports the same target when the mapping is written, so the author meets ' +
      'the refusal at `os validate` rather than at the first import. An error: no reading of the ' +
      'mapping behaves as written.',
    'One verdict, two doors: what a target may name is decided by `unknownImportMappingTargets` ' +
      '(`@objectstack/spec/data`), which the import endpoint calls too, so the two never disagree ' +
      'about a name. A target may name a field the object declares (fields an `objectExtensions` ' +
      'entry merges into it included, from this stack or a sibling package of the same artifact), a ' +
      'column the platform provisions on it (`id`, `owner_id`, `organization_id`, the audit ' +
      'family), or a declared PART of a compound field (`mailing_address.street`): the endpoint ' +
      'assembles the parts one row maps into the field\'s one value.',
    'Refused besides a name that is no field: a part the field\'s value does not declare, a dotted ' +
      'target on a field with no parts (a dotted target never traverses a reference: map the column ' +
      'to the reference field with transform `lookup`, which resolves the cell\'s display text to a ' +
      'record id), and a part of a field the same mapping also writes whole (one row carries one ' +
      'value for a field, so the two collide). Not judged: a mapping whose `targetObject` this ' +
      'stack does not define, an object with no readable field map, and fields plugin code injects ' +
      'at run time, which the import endpoint still judges.',
  ],
};

// ── Mapping connector source (`validate-mapping-connector-source.ts`) ─────

const MAPPING_CONNECTOR_SOURCE_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'mapping-connector-source-unknown',
  covers: 'what a mapping\'s connector source may name',
  paragraphs: [
    'A mapping\'s `connectorSource.connector` names the connector a sync pulls its records from. ' +
      'The pull reads only a declared instance, a `connectors[]` entry, never a connector a plugin ' +
      'registers in code, and only one whose `provider` is `rest` or `openapi`. Any other name is ' +
      'refused on every pull: a `job` whose `pull` names the mapping is still scheduled, and every run ' +
      'records a failed job run that writes nothing. This rule reports the name at `os validate`.',
    'It names what the stack can tell the name is: a datasource (a `datasources[]` entry is a ' +
      'database connection, not a connector), a connector of another provider or a provider-less ' +
      'catalog descriptor, or nothing at all, with the nearest declared rest or openapi connector ' +
      'when one is close.',
    'A warning, not an error: the automation plugin also materializes connectors other installed ' +
      'packages declare and connector rows a Studio publish stores, and one package\'s lint sees ' +
      'neither, so a name it cannot resolve may still resolve at run time. This stack\'s own ' +
      'connectors and those of sibling packages in the same artifact are judged.',
  ],
};

// ── View container shape (`validate-view-containers.ts`) ───────────────────

const VIEW_CONTAINER_SHAPE_EXPLANATION: RuleExplanation = {
  rule: 'view-container-shape',
  covers: 'what the stack views collection carries',
  paragraphs: [
    'The stack\'s `views:` collection carries view CONTAINERS (`defineView`): `{ list, form, ' +
      'listViews, formViews }`, every slot optional. A container with none of them set is ' +
      'schema-valid, the loader expands no view from it, and the Console renders nothing for it ' +
      '(no switcher entry).',
    'A flat list-view object (`{ name, type, columns, data }` where the slots belong) and a ViewItem ' +
      'record (`viewKind` with `config`) are single views, not containers. `ViewSchema` is strict, ' +
      'so `defineStack` refuses either by name, and the registration loop refuses them too ' +
      '(`isViewContainerShaped`, 422 `INVALID_METADATA`): the stack schema, this rule and the loop ' +
      'hold `views:` to one container-only contract. This rule needs no parsed stack, so it speaks ' +
      'on the doors the parse never reaches: `os lint` on a raw config, ' +
      '`defineStack(config, { strict: false })` and direct API callers.',
    '`viewItems:` is the machine-assembled channel for non-container view artifacts in a ' +
      'runtime-assembled manifest (a package export, an environment artifact), never an authoring ' +
      'surface: the stack schema types it `never`, and a hand-authored one is reported here for the ' +
      'doors that do not parse. A standalone view is authored through the metadata door (Studio or ' +
      '`PUT /api/v1/meta/view`), not in stack source.',
  ],
};

// ── Source-tier page styling (`validate-page-source-styling.ts`) ────────────

const PAGE_SOURCE_CLASSNAME_TAILWIND_EXPLANATION: RuleExplanation = {
  rule: 'page-source-className-tailwind',
  covers: 'why Tailwind classes in page source produce no CSS',
  paragraphs: [
    'A `kind: \'html\'` or `\'react\'` page\'s `source` is runtime metadata, and the ' +
      'Console\'s Tailwind build scans only the renderer\'s own source, never an authored page string. ' +
      'So a Tailwind `className` in page source produces no CSS (ADR-0065): it styles the page only by ' +
      'coincidence, when the class happens to be one the renderer already ships.',
    'On a react page, style with an inline `style={{…}}` object that uses the theme\'s tokens as ' +
      '`hsl(var(--token))` — `color: \'hsl(var(--foreground))\'`, `background: \'hsl(var(--card))\'` — ' +
      'so the page follows the theme. Render a drawer or a modal through ' +
      '`ObjectForm` with `formType="drawer"` or `formType="modal"` rather than a hand-rolled overlay.',
    'On an html page, lay out with the components\' structured props (`flex` with `direction` and ' +
      '`gap`, `grid` with `columns`) and add CSS through a JSON style object, ' +
      '`style={{"color":"hsl(var(--foreground))"}}`.',
    'A warning: the page still renders, without the styling the classes asked for. The verdict counts ' +
      'the `className` attributes in the source.',
  ],
};

// ── Interface page visualizations (`validate-page-visualization-bindings.ts`) ──

const PAGE_VISUALIZATION_WITHOUT_BINDING_EXPLANATION: RuleExplanation = {
  rule: 'page/visualization-without-binding',
  covers: 'how a list page binds each visualization it allows',
  paragraphs: [
    'An interface `list` page whitelists visualizations in `appearance.allowedVisualizations`, and ' +
      'its config is a closed shape with no per-visualization binding key: it cannot say which field ' +
      'supplies a calendar\'s date (ADR-0047 leaves those bindings on the object\'s view). So the ' +
      'renderer takes the binding from the view `interfaceConfig.sourceView` names (its `calendar:` ' +
      'block, say), else DERIVES it from the source object\'s fields, and this rule asks the same ' +
      'question at authoring time. `sourceView` is the one schema-legal channel for a binding on this ' +
      'door.',
    // Held to `OBJECTUI_DERIVATION_PREDICATES` by the rule's test.
    'The derivation, first matching field in declaration order, hidden and system fields skipped: ' +
      'kanban `groupByField` from a field typed select / multiselect / radio / enum / boolean, then ' +
      'a name matching /status|stage|state|priority|category|kind/i; calendar and timeline ' +
      '`startDateField` from a field typed date / datetime / time, then a name matching ' +
      '/date|due|start|end|deadline|schedule/i (a view\'s `calendar:` block also binds the ' +
      'timeline); gallery `coverField` from a field typed image / file / attachment / avatar / ' +
      'photo; gantt from two distinct date / datetime / time fields, a start and an end; map ' +
      '`locationField` from a field typed location / geo / geolocation / geopoint / point, then a ' +
      'name matching /location|address|geo|coords?|place|venue/i.',
    'An error when the unbound visualization LEADS `allowedVisualizations`: it becomes the page\'s ' +
      'forced view type, so every visitor lands on the renderer\'s "configuration required" refusal ' +
      'screen. A warning otherwise: the type is filtered out of the visualization switcher SILENTLY, ' +
      'while the switcher still appears (it is shown on the whitelist\'s length), with no message at ' +
      'build time or at run time.',
    'To fix it, point `interfaceConfig.sourceView` at a list view of the source object that declares the ' +
      'visualization\'s block (`sourceView: \'VIEW_KEY\'`), give the object a field the derivation finds ' +
      '(the `fix:` line names the type half; the name fallback above also binds), or drop the visualization ' +
      'from `appearance.allowedVisualizations`.',
    'Not judged: a page that is not `type: \'list\'` or carries no `interfaceConfig`; an object this ' +
      'stack does not define, or one with no readable field map; `grid`, which needs no binding, and ' +
      '`chart`, `tree` and any other value the renderer derives nothing for; and a `sourceView` ' +
      'naming no view this stack declares, which the runtime may still hydrate from a stored body. ' +
      'The derivation is a hand-carried mirror of the renderer\'s, so a change on the renderer\'s ' +
      'side can make this rule wrong in either direction until the mirror follows it.',
  ],
};

// ── Flow credential literals (`lint-flow-credential-literals.ts`) ──────────

const FLOW_CREDENTIAL_LITERAL_EXPLANATION: RuleExplanation = {
  rule: 'flow-credential-literal',
  covers: 'which positions are judged, and where a credential goes',
  paragraphs: [
    // The positions and the region kinds are held to the rule by its test, each fired.
    'A flow definition is served, as authored, to every member who can read flows, and three ' +
      'positions in it are open on that read path: an `http` node\'s `config.headers` entries, the ' +
      'query parameters of an `http` node\'s `config.url`, and a node\'s `connectorConfig.input`, ' +
      'walked to every depth (an array element is judged under its parent\'s key). The read ' +
      'projection that withholds the spec\'s DECLARED credential slots cannot withhold a value here ' +
      'without also breaking the round trip of every ordinary value, so a literal credential in one ' +
      'of them is readable by all of those members. Every node is judged, including one nested in a ' +
      '`try_catch`, `loop` or `parallel` region, because the read path serves it the same way.',
    'The supported home for an outbound credential is a declarative connector, whose ' +
      '`auth.credentialRef` names a secrets-layer reference resolved at boot (an environment ' +
      'variable in the open tier) and never stored in metadata (ADR-0097 §3), called from a ' +
      '`connector_action` node. The fix line routes by shape, to a variant the connector auth schema ' +
      'really has: a header credential to `bearer` or a header `api-key`, a query-string key to ' +
      '`api-key` with `paramName`. The schema\'s other kinds also take their secret only as a ' +
      '`credentialRef`, but none is a home a literal moves into by shape: `oauth2` (grant ' +
      '`authorization_code` or `client_credentials`) and `app-credential` (vendor `feishu`, ' +
      '`dingtalk` or `wecom`) carry a grant whose token the server obtains per dispatch through the ' +
      'built-in `rest`, `openapi` and `mcp` providers (an `authorization_code` instance once an ' +
      'administrator connects it); on a provider that does not ask the credential handle such an ' +
      'instance is held degraded and calls no upstream; `signed` signs each ' +
      'request with its key. A credential in `connectorConfig.input` is dropped instead, ' +
      'because the connector authenticates through its own `auth`. No variant carries a secret in a ' +
      'url path, so a url path is not judged and no fix line promises one.',
    // [#22161] What the fix line stopped saying. The variants are held to the
    // spec's connector auth schema by the rule's test.
    'The `connectors:` entry also names a `provider` (\'rest\' for a plain HTTP API). A Basic pair is ' +
      '`auth: { type: \'basic\', username, credentialRef }`, and `username` is no secret. The connector guide ' +
      'is content/docs/automation/connectors.mdx.',
    'Always a warning, and nothing is refused: the predicate is a heuristic (a value under a name ' +
      'that reads as a credential, or a value that opens with an auth scheme), so a key named ' +
      '`token` can hold something that is not a secret, and a false positive costs a line of ' +
      'reading, never a blocked save. A `{variable}` template is not a literal and draws nothing. ' +
      'The finding names where the value sits and never the value itself, because it travels into ' +
      'CI logs, the runtime gate\'s server log line and the save response.',
  ],
};

// ── Connector credential literals (`lint-connector-credential-literals.ts`) ──

const CONNECTOR_CREDENTIAL_LITERAL_EXPLANATION: RuleExplanation = {
  rule: 'connector-credential-literal',
  covers: 'which connector maps are judged, and where a credential goes',
  paragraphs: [
    // The four maps are held to the rule and to the connector redactor by the rule's test.
    'A declarative connector entry carries four maps a provider sends upstream as written: ' +
      '`providerConfig.headers`, `providerConfig.defaultHeaders` (the `rest` provider), ' +
      '`providerConfig.transport.headers` (an `mcp` http transport) and `providerConfig.transport.env` ' +
      '(an `mcp` stdio transport). The metadata read path withholds each of them whole, because one ' +
      'entry of a map cannot be told from another, but withholding answers the read only: a literal ' +
      'credential in one of them is still stored in metadata, carried by every build artifact and ' +
      'source checkout of the stack, and rotated only by editing metadata.',
    'The supported home for an outbound credential is the connector\'s own `auth`, whose ' +
      '`credentialRef` names a secrets-layer reference resolved when the instance materializes (an ' +
      'environment variable in the open tier) and never stored in metadata (ADR-0097 §3). The `rest` ' +
      'provider and an `mcp` http transport send the resolved credential themselves, so a header ' +
      'literal moves by shape: an `Authorization` bearer value to `auth: { type: \'bearer\', credentialRef }`, ' +
      'a key header to `{ type: \'api-key\', headerName, credentialRef }`, a Basic pair to ' +
      '`{ type: \'basic\', username, credentialRef }`.',
    'A stdio MCP server takes the same `auth`, and `providerConfig.transport.credentialEnv` names the ' +
      'environment variable the `mcp` provider hands the resolved credential to the server in, so an env ' +
      'literal moves to `auth: { type: \'bearer\', credentialRef }` plus `credentialEnv: \'VARIABLE_NAME\'`, ' +
      'and the env entry is dropped. Without `credentialEnv` a stdio transport does not apply `auth` at ' +
      'all, so the env finding names both keys. The connector guide is content/docs/automation/connectors.mdx.',
    // Both route findings are held to the rule by its test.
    'Two more findings sit on that route. A stdio `mcp` entry that declares a `bearer`, `api-key` or `basic` ' +
      '`auth` and no `credentialEnv` is reported at `auth`: the reference is still resolved, and a missing one ' +
      'still degrades the instance, but the provider hands the credential to a stdio server only in the variable ' +
      '`credentialEnv` names, so without it the credential reaches nothing and nothing else says so. Add the key, ' +
      'or drop `auth` when the server takes no credential. And `credentialEnv` holds a variable name that is ' +
      'served on every metadata read, so a value there that reads as a credential (it opens with an auth scheme, ' +
      'or carries a run of 16 or more letters and digits that switches between the two at least four times, as a ' +
      'generated token does) is reported at that key. A conventional name such as `REPO_MCP_TOKEN` never draws.',
    'Always a warning, and nothing is refused: the predicate is a heuristic (a value under a name ' +
      'that reads as a credential, or a value that opens with an auth scheme), so a key named ' +
      '`token` can hold something that is not a secret, and a false positive costs a line of ' +
      'reading, never a blocked save. A `{variable}` template is not a literal and draws nothing. ' +
      'The finding names where the value sits and never the value itself, because it travels into ' +
      'CI logs, the runtime gate\'s server log line and the save response.',
  ],
};

// ── AI agent ↔ skill ↔ tool references (`validate-ai-surface-affinity.ts`, `validate-ai-tool-references.ts`) ──

const AI_SKILL_SURFACE_MISMATCH_EXPLANATION: RuleExplanation = {
  rule: 'ai-skill-surface-mismatch',
  covers: 'how an agent and its skills must share a surface',
  paragraphs: [
    // The defaults and the `both` arm are held to the rule by its test.
    'An agent binds one product surface, `ask` or `build` (ADR-0063 §1), and a skill declares the ' +
      'surface it belongs to: `ask`, `build` or `both` (ADR-0063 §3). A skill attaches only to an ' +
      'agent of its own surface, and `both` attaches to either (ADR-0064 §3). Each side defaults to ' +
      '`ask` when its `surface` is absent, as the runtime defaults it.',
    'The runtime treats a mismatch as a fast load error: `resolveActiveSkills()` throws on the ' +
      'first incompatible binding, so an agent carrying one fails at chat time with a 500, after the ' +
      'stack parsed, validated and deployed cleanly. Both sides are declared in the same stack, so ' +
      'the contradiction is provable statically, and this is an error with no false positive by ' +
      'construction.',
    'Judged: each name in an agent\'s `skills` that resolves to a skill this stack declares. A name ' +
      'that resolves to no declared skill is skipped, not reported: kernel skills (`schema_reader`, ' +
      'the `ask` and `build` bundles) are registered at run time and invisible to a static read, so ' +
      'resolving names against `stack.skills` alone would flag every one of them.',
    'To fix it, move the skill to an agent of its own surface, or change the skill\'s `surface` to the ' +
      'agent\'s. Declare `surface: \'both\'` only for a genuinely shared, read-only capability, since ' +
      'a `both` skill attaches to an agent of either surface.',
  ],
};

const AI_SKILL_TOOL_UNRESOLVED_EXPLANATION: RuleExplanation = {
  rule: 'ai-skill-tool-unresolved',
  covers: 'how a skill tool name resolves, and why it only warns',
  paragraphs: [
    // The four sources and the wildcard are held to the rule by its test, each one silencing it.
    'A `skill.tools` entry resolves, in order, against the stack\'s own `stack.tools` names; ' +
      '`PLATFORM_PROVIDED_TOOL_NAMES` (`@objectstack/spec/system`), the tools the cloud AI runtime ' +
      'registers at boot; `MCP_DOOR_TOOL_NAMES` (same module), every tool the MCP door registers ' +
      '(its record, file, action, federation and dataset tools), only for a skill offered over MCP: ' +
      'a door tool no cloud package registers, such as `run_action` or `read_file`, is absent from an ' +
      'in-product turn, so a skill kept out of MCP (`mcpPrompt: false`) is still reported for naming ' +
      'one, by a verdict that says the name resolves over MCP only; and the materialised action tools, ' +
      'one `action_<name>` per declarative action in `stack.actions` or any object\'s `actions` ' +
      '(ADR-0109: the default path declares no tool record at all). A trailing-wildcard entry ' +
      '(`action_*`, `crm_*`) resolves when any member of that universe starts with its prefix.',
    // The headless paths are held to the rule by its test, each one materialising.
    'An action materialises as a tool only when it opts in, `ai.exposed: true` with an ' +
      '`ai.description` (ADR-0011) of at least 40 characters, which the model reads, and has a headless ' +
      'path: a declarative `operation: \'update\'`, a `script` action with a target or a body, or an ' +
      '`api` or `flow` action with a target. A `url`, `modal` or `form` action is UI-only and stays ' +
      'human-driven by design: that is a legitimate answer, not a gap, and the skill\'s instructions can ' +
      'recommend the UI action instead. Naming ' +
      '`action_<name>` for an action that exists but never materialises is its own verdict with its ' +
      'own fix (opt it in, or drop the reference), because it is a different mistake from naming a ' +
      'tool that exists nowhere.',
    // Held equal to `PLATFORM_TOOL_FAMILY_PREFIXES` by the rule's test.
    'Family prefixes materialised by the runtime: action_. A materialised tool needs no tool record ' +
      '(the ADR-0109 default path), so backing a name means declaring the action, or referencing a ' +
      'platform tool by its registered name; otherwise remove the name and the instructions that mention ' +
      'it. To run an app action, bind `action_<name>` (or `action_*`) rather than `run_action`: the MCP ' +
      'door serves that entry through `run_action`, and the in-product agents call the action tool itself. ' +
      'Ignore the warning only if a runtime plugin outside the platform registry provides the name.',
    // Held to the rule by its test: the verdict fires for the ask product's tools the door lacks, on a projected skill only.
    'A name that resolves can still cost the skill its MCP prompt. The MCP door offers a skill that has ' +
      '`instructions` only on a connection that serves every tool its `tools` names, and the `ask` product\'s ' +
      'data tools missing from `MCP_DOOR_TOOL_NAMES` (`aggregate_data`, `query_data`, `visualize_data`) are ' +
      'served by no MCP connection, so a skill offered over MCP that binds one is withheld from every ' +
      '`prompts/list`; that is its own verdict, naming the tool. Bind only tools both doors serve, or set ' +
      '`mcpPrompt: false` when the skill is written for the in-product agents.',
    'The runtime drops an unresolved name without a word, so the skill\'s instructions promise a ' +
      'capability the agent cannot call, and the assistant improvises or fails when asked to use it. ' +
      'A warning, not an error (ADR-0078\'s advisory-first ratchet): a runtime plugin outside the ' +
      'platform registry can register tools no static read can see, and the runtime tolerates ' +
      'unresolved names on purpose, since a skill may be authored before its tools exist. Judged ' +
      'over the whole stack by `os validate`, `os lint` and `os build`, never at the runtime publish ' +
      'gate, whose per-write snapshot carries neither `stack.tools` nor `stack.actions`.',
  ],
};

// ── Managed-object API methods (`validate-managed-api-methods.ts`) ─────────

const MANAGED_API_METHOD_UNAFFORDABLE_EXPLANATION: RuleExplanation = {
  rule: 'object/managed-api-method-unaffordable',
  covers: 'why an advertised write verb needs its affordance',
  paragraphs: [
    // The verb table is held to `MANAGED_WRITE_VERB_AFFORDANCE` by the rule's test.
    'A managed object (`managedBy` set) resolves its affordances from its bucket\'s default row and ' +
      'its own `userActions` (ADR-0092, ADR-0103), and each generic write verb in ' +
      '`enable.apiMethods` needs one: `create` needs `create`, `update` and `upsert` need `edit`, ' +
      '`delete` and `purge` need `delete`. Reads are never affordance-gated. The verdict comes from ' +
      'the shared predicate `checkManagedApiMethodAffordances` (`@objectstack/spec/data`), the same ' +
      'call objectql\'s registry makes at registration, so the two never disagree about a verb.',
    'The registry strips each refused verb at registration and logs a warning, so the declaration ' +
      'advertises an API surface the object does not serve, and the only trace is a boot-log line ' +
      'read after an incident. Boot stays warn-and-strip on purpose, so a metadata typo cannot kill ' +
      'a control-plane boot; this rule refuses the same contradiction where the author is: at every ' +
      'CLI door, judged before the parse, and at the runtime publish gate for an `object` write.',
    'One finding per object, not per verb: several refused verbs on one object are one mistake and ' +
      'one edit. The fix line offers both ways out: drop the verbs, or open the affordance, and only ' +
      'for a write a user context may really perform, once the guard that enforces it exists ' +
      '(ADR-0092 D4: an affordance never ships ahead of its guard).',
    'On a `synced` object `userActions` cannot open a write at all (ADR-0153 D4: the parse refuses ' +
      'it), so the fix line offers only the removal, and a write goes through a declared action ' +
      '(ADR-0153 D5).',
  ],
};

// ── Organization-axis red lines (`validate-org-axis-red-lines.ts`) ─────────

/** What ADR-0105 D6 protects — both org-axis ids. */
const ORG_AXIS_RED_LINES =
  'ADR-0105 makes the organization tree a reporting and grouping dimension, never a permission ' +
  'hierarchy, and D6 draws two red lines to keep it so: no permission inheritance along the ' +
  'organization tree (`org-axis-permission-inheritance`), and business-unit trees stay inside one ' +
  'organization (`org-axis-cross-org-bu-grant`).';

const ORG_AXIS_PERMISSION_INHERITANCE_EXPLANATION: RuleExplanation = {
  rule: 'org-axis-permission-inheritance',
  covers: 'why access never walks the organization tree',
  paragraphs: [
    ORG_AXIS_RED_LINES,
    'An RLS policy (`using` or `check`) or a sharing rule (`condition` or `sharedWith`) that reads ' +
      '`parent_organization_id` builds a second permission hierarchy beside the business-unit tree. It ' +
      'would not grant what it appears to either: a Layer-1 policy cannot widen the engine\'s Layer 0 ' +
      'wall, which it sits behind.',
    'Cross-organization visibility comes from MEMBERSHIP: under the `group` tenancy posture the Layer 0 ' +
      'wall is `organization_id IN accessible_org_ids`, so a user who should see several organizations is ' +
      'made a member of each (ADR-0105 D2). For a hierarchy INSIDE one organization, use the business-unit ' +
      'tree: `unit_and_subordinates` sharing, or a depth scope anchored on `sys_user_position`.',
    'An error: it mirrors a real enforcement property, the Layer 0 wall\'s independence, so the failure ' +
      'moves from a rule that silently grants nothing to an authoring fix.',
  ],
};

const ORG_AXIS_CROSS_ORG_BU_GRANT_EXPLANATION: RuleExplanation = {
  rule: 'org-axis-cross-org-bu-grant',
  covers: 'why business-unit trees stay inside one organization',
  paragraphs: [
    ORG_AXIS_RED_LINES,
    'This is the second line: business-unit trees stay inside one organization. ' +
      '`sys_business_unit` is org-scoped, and every business-unit mechanism (`unit_and_subordinates` ' +
      'sharing, `adminScope` delegation, depth scopes) resolves within one organization.',
    // The recipients and both opt-out spellings are held to the rule by its test.
    'A sharing rule whose `sharedWith` recipient is `business_unit` (that unit\'s members) or ' +
      '`unit_and_subordinates` (that unit plus every descendant unit), on an object that opted out ' +
      'of tenancy (`tenancy.enabled: false`, or `systemFields.tenant: false`), has no organization ' +
      'column to scope against: the grant reaches every organization\'s rows, the ' +
      'cross-organization business-unit tree the ADR rejected, arrived at by accident.',
    'The other recipients are the sanctioned way to share a platform-global object (ADR-0066): ' +
      '`user`, `team` and `position` expand flat, `field` reads the users a column on the record ' +
      'itself names, and a `queue` is a work-distribution list whose declared members are positions, ' +
      'so none of them walks a business-unit tree here (a queue an organization staffs with a unit ' +
      'resolves that unit through the same org-predicated resolver at runtime). A platform-global catalog everyone ' +
      'should read wants an organization-wide default of `public_read`, not a business-unit grant. ' +
      'An error: it mirrors a real enforcement property, the org-predicated business-unit resolver, ' +
      'so the failure moves from a silent wrong answer to an authoring fix.',
  ],
};

// ── Retired permission residue (`validate-retired-permission-residue.ts`) ──

const PERMISSION_RETIRED_LIFECYCLE_RESIDUE_EXPLANATION: RuleExplanation = {
  rule: 'permission-retired-lifecycle-residue',
  covers: 'why a retired default is accepted, and why it is flagged',
  paragraphs: [
    // The keys and their residue value are held to the rule by its test.
    '`allowRestore` and `allowPurge` were removed from object permissions in `@objectstack/spec` 17 ' +
      '(ADR-0049). The parse still accepts each at its retired default, `false`, as inert residue ' +
      'and strips it without a word, because real built artifacts carry that residue once per ' +
      'permission entry and a notice per occurrence would be a storm; every other value is refused ' +
      'at the parse, with the prescription attached.',
    'The loud channels for a retired key miss one author: TypeScript\'s `never` reaches only typed ' +
      'sources (`definePermissionSet`), and the ADR-0087 D2 conversion that `os migrate meta` runs ' +
      'speaks only when someone runs it, never on the load path. So a JSON or YAML author who writes ' +
      'the key at its residue value gets a clean parse, no signal, and a line that grants nothing. ' +
      'This rule is that missing signal, judged on the raw authored stack before the parse, where ' +
      'the residue is still attributable to a line somebody wrote.',
    'A warning: the line is harmless, only dead. The fix line is the "Delete the key" sentence of the ' +
      'retirement\'s own prescription, read from the tombstone on `ObjectPermissionSchema` and cut, never ' +
      'retyped, so the parse-time refusal and this finding never word it differently. Deleting the key opens ' +
      'nothing: the key granted nothing when it was retired, and the recycle bin\'s `restore` and `purge` ' +
      'operations are granted by their own keys, `allowRestoreOwnDeleted` and `manageRecycleBin` ' +
      '(ADR-0148); `os migrate meta` lists the mechanical edits for existing sources. Judged at every ' +
      'CLI door and at the runtime publish gate for a `permission` write.',
  ],
};

// ── Seed datasets (`validate-seed-state-machine.ts`) ──

// ── Context packs (`validate-ai-context.ts`) ──

const AI_CONTEXT_PACK_SILENCE =
  'A warning, not a refusal: the pack loads and reads what resolves. `get_record_context` takes a name ' +
  'the published definition lacks out of its plan and says nothing about it (ADR-0160 D3), so a caller ' +
  'never learns what the author got wrong — which is why the author hears it here.';

const AI_CONTEXT_OBJECT_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'ai-context-object-unknown',
  covers: 'why a context pack must name objects the stack defines',
  paragraphs: [
    'A context pack (`aiContexts`, ADR-0160) names a root `object` and the child objects of its `related` ' +
      'lists. An object this stack does not define is read by nobody: a pack rooted on it is never selected ' +
      'for a record the app has, and a related list on it is never read.',
    'Name an object the stack defines (check the spelling), or remove the entry. A `sys_*` object is the ' +
      'platform\'s and is not judged here.',
    AI_CONTEXT_PACK_SILENCE,
  ],
};

const AI_CONTEXT_FIELD_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'ai-context-field-unknown',
  covers: 'why each field a context pack lists must exist on its object',
  paragraphs: [
    'A pack lists the root\'s `fields`, each related list\'s `fields`, and a `body.field`; a related list\'s ' +
      '`where` and `orderBy` name fields too. A name the object does not define is left out of every answer: ' +
      'the assistant reads less about the record than the pack says. In a `where` or `orderBy` the whole list ' +
      'is left out, since a filter or an order is never read with one of its fields removed.',
    'Defined means declared in the object\'s `fields` or injected by the platform: the system columns it ' +
      'adds without the author declaring them (`owner_id`, `created_at`, `created_by` and the rest) are ' +
      'fields of the published definition `get_record_context` reads, so a pack naming one is not reported. ' +
      'A column the platform does not inject on that object is still unknown: for example `owner_id` ' +
      'under `ownership: \'org\'`, or any of them under `systemFields: false`. On an ' +
      '`external` object an injected column resolves but has no storage; that is ' +
      '`ai-context-field-unprovisioned`.',
    AI_CONTEXT_PACK_SILENCE,
  ],
};

const AI_CONTEXT_FIELD_UNPROVISIONED_EXPLANATION: RuleExplanation = {
  rule: 'ai-context-field-unprovisioned',
  covers: 'why a context pack reads nothing of an external anchor',
  paragraphs: [
    UNPROVISIONED_ANCHOR_CAUSE,
    'A context pack naming such an anchor reads a column that holds nothing, at the cost the message ' +
      'names for its position: in the root\'s or a related list\'s `fields` the answer carries it empty on ' +
      'every record; as `body.field` the answer carries no body; in a related list\'s `where`, or as the ' +
      'reference field that links the list to its root, the condition can never match a real value (on ' +
      'SQLite it degrades to constant-false) and the list reads no rows; in its `orderBy` the order finds ' +
      'no column, so the list is read in an arbitrary order and its row cap keeps an arbitrary slice.',
    'Only a name that resolved BECAUSE it is injected is judged: an author-declared column of the same ' +
      'name is one the author vouches for. A name the object does not define at all is ' +
      '`ai-context-field-unknown`. A warning, because the rule cannot see the remote table, only that the ' +
      'platform provisions no storage.',
    UNPROVISIONED_ANCHOR_REMEDY,
    AI_CONTEXT_PACK_SILENCE,
  ],
};

const AI_CONTEXT_RELATED_LINK_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'ai-context-related-link-unknown',
  covers: 'how a related list of a context pack finds its rows',
  paragraphs: [
    'A related list reads the child records whose reference field points at the root record, one level ' +
      'deep. `field` names that reference field; omitted, the child\'s one reference field to the root is ' +
      'used. A `field` that is not such a reference, a child with none, or a child with several and no ' +
      '`field`, leaves the list unread.',
    'Name the child\'s reference field to the root in `field`.',
    AI_CONTEXT_PACK_SILENCE,
  ],
};

const AI_CONTEXT_BODY_NOT_LONG_TEXT_EXPLANATION: RuleExplanation = {
  rule: 'ai-context-body-not-long-text',
  covers: 'which fields a context pack may read as a body',
  paragraphs: [
    'A pack\'s `body` is the one long-text field read whole, as an outline of its headings, or one section by ' +
      'anchor. Only `textarea`, `markdown`, `html` and `richtext` fields are read as a body; any other field ' +
      'named there is not read, and the answer carries no body.',
    'Name a long-text field as the body, or list the field in `fields` instead.',
    AI_CONTEXT_PACK_SILENCE,
  ],
};

const AI_CONTEXT_SORT_FIELD_UNSORTABLE_EXPLANATION: RuleExplanation = {
  rule: 'ai-context-sort-field-unsortable',
  covers: 'which fields may order a related list of a context pack',
  paragraphs: [
    'A related list\'s `orderBy` runs in the one query that reads the list. A field the object does not offer as ' +
      'a sort, a formula (computed on read, no column to order by) or a field whose author declared ' +
      '`sortable: false`, is refused by the record doors (`INVALID_SORT`), so `get_record_context` leaves the whole ' +
      'list out of every answer rather than read it in another order.',
    'Order the list by a field that is offered as a sort, or remove the field from `orderBy`.',
    AI_CONTEXT_PACK_SILENCE,
  ],
};

// ── Knowledge sources (`validate-knowledge-source.ts`) ──

const KNOWLEDGE_SOURCE_DOORS =
  'Judged by `os validate`, `os build` and `os lint`, and at the runtime publish gate for a ' +
  '`knowledge_source` write (Studio, the metadata API, MCP), with the same rule id and message, except that an ' +
  'object verdict at the gate names the remedy its author has. An error ' +
  'refuses the publish (ADR-0161 K4): a source over a missing object has nothing to index, a missing field ' +
  'indexes no text for that member, and a gated object is never searched for a caller the service judges.';

const KNOWLEDGE_SOURCE_OBJECT_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'knowledge-source-object-unknown',
  covers: 'why a knowledge source must name an existing object',
  paragraphs: [
    'A knowledge source (`knowledgeSources`, ADR-0161 K4) indexes the records of one object, `source.object`. ' +
      'An object nothing defines has no records, so the source is built empty and every search over it ' +
      'answers nothing, with no error anywhere.',
    'Defined means an object of this stack, of a package in the same artifact (`packages[]`), or, at the ' +
      'publish gate, an object the host serves. On the command line a platform object a known package ' +
      'registers (`sys_user`) is not judged when the stack does not carry its definition, and a name with a ' +
      'platform prefix that no known package registers is a warning, because a third-party package may still ' +
      'provide it. At the publish gate with no package stated, the source is judged against every object the ' +
      'host serves, so either one is an error there when the host does not serve it, worded for the ' +
      'organization\'s author: name an object the organization has, or install the package that provides it. ' +
      'When the publish gate states the package\'s closure (the package, the packages its manifest declares ' +
      'in `dependencies`, and platform objects), the closure keeps every `sys_` object the host serves, so a ' +
      '`sys_` name the host does not serve, known or not, is an error with no dependency to declare. A known ' +
      'platform object of another prefix (`cloud_`, `ai_`) is not judged there, because the closure keeps such ' +
      'an object only when its definition marks it a system object; any other object outside the closure is ' +
      'reported with the remedy to declare the dependency.',
    'On the command line a package the manifest declares in `dependencies` but the artifact does not carry ' +
      'is out of sight: its objects cannot be read there. So while the manifest declares such a dependency, ' +
      'an object the stack does not define is a warning, which clears when that dependency defines it (the ' +
      'publish gate judges the source against the package\'s closure, which holds the dependency\'s objects). ' +
      'With no such dependency it is an error, which clears only by naming an object that exists.',
    KNOWLEDGE_SOURCE_DOORS,
  ],
};

const KNOWLEDGE_SOURCE_FIELD_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'knowledge-source-field-unknown',
  covers: 'why each listed field must exist on the object',
  paragraphs: [
    'A source lists the fields whose text becomes each document (`source.content`) and the fields projected ' +
      'into a hit\'s metadata (`source.metadataFields`). A name the object does not define reads nothing on ' +
      'every record: the document is built without that text, or the metadata without that value.',
    'Defined means declared in the object\'s `fields` (an object extension of the same stack included) or ' +
      'addressable without a declaration: `id`, which the driver provisions, and the system columns the ' +
      'platform injects (`owner_id`, `created_at` and the rest) are read like any field. An object whose ' +
      'definition carries no readable field map is not judged.',
    KNOWLEDGE_SOURCE_DOORS,
  ],
};

const KNOWLEDGE_SOURCE_OBJECT_NOT_SEARCHABLE_EXPLANATION: RuleExplanation = {
  rule: 'knowledge-source-object-not-searchable',
  covers: 'why the API must serve the object for search',
  paragraphs: [
    'A knowledge search is a search over the object\'s records, so the knowledge service searches a source ' +
      'only when the API exposure serves its object for `search`: the decision `canServeApiOperation` in ' +
      '`@objectstack/spec/data` answers, the one every door serving object rows asks. `enable.apiEnabled: ' +
      'false` refuses it. So does an `enable.apiMethods` list that does not grant `list`, from which search ' +
      'derives (`search` itself is a retired list value the parse strips), or one that grants `list` beside ' +
      '`enable.searchable: false`. With no `apiMethods` list, `searchable: false` does not refuse it.',
    'To clear it, keep `enable.apiEnabled` true and, where the object declares `enable.apiMethods`, include ' +
      '`list` with `enable.searchable` not false; or index another object.',
    'This gate needs no caller, so it is judged here. The gates that need one (the object\'s package is not ' +
      'disabled, and the author may query every field the source serves) are asked when the source is saved, ' +
      'as its author.',
    KNOWLEDGE_SOURCE_DOORS,
  ],
};

const KNOWLEDGE_SOURCE_SYSTEM_OBJECT_NOT_AI_READABLE_EXPLANATION: RuleExplanation = {
  rule: 'knowledge-source-system-object-not-ai-readable',
  covers: 'why a system object source must opt into AI reads',
  paragraphs: [
    'A system object (a `sys_` name) is indexed and searched only when its own definition opts into AI reads ' +
      'with `enable.aiReadable: true`, the posture the MCP record tools take (`isAiReadExposed` in ' +
      '`@objectstack/spec/data`). The objects that store serialized metadata bodies are never opened, ' +
      'whatever they declare.',
    'The declaration belongs to the system object\'s author, not to the source: index a business object, or a ' +
      'system object that declares it.',
    KNOWLEDGE_SOURCE_DOORS,
  ],
};

const KNOWLEDGE_SOURCE_FIELD_NEVER_INDEXED_EXPLANATION: RuleExplanation = {
  rule: 'knowledge-source-field-never-indexed',
  covers: 'why a credential-class or internal field is skipped',
  paragraphs: [
    'Embedding is egress: the text of every listed field is sent to the embedding provider and kept in an ' +
      'index outside the row store. So the index never carries a credential-class field (a `secret`, or a ' +
      '`password` the platform masks on read) or a field declared `internal: true`, even when the source ' +
      'names it (ADR-0161 K5). The member is skipped, and the documents read less than the list says.',
    'A warning, not a refusal: the rest of the source is indexed. Remove the member from `content` or ' +
      '`metadataFields`. Judged by `os validate`, `os build` and `os lint`, and at the runtime publish gate ' +
      'for a `knowledge_source` write, where it rides the advisories.',
  ],
};

const KNOWLEDGE_SOURCE_DOCUMENT_BY_NOT_PARENT_LINK_EXPLANATION: RuleExplanation = {
  rule: 'knowledge-source-document-by-not-parent-link',
  covers: 'why a document unit must be a single parent link',
  paragraphs: [
    'A source\'s `documentBy` names its document unit: the field that links each indexed record to the parent ' +
      'record it is part of, such as the policy a clause belongs to. Record-level search then answers one hit ' +
      'per parent instead of one per record, read from the parent value each passage carries in its metadata.',
    'So the field must be a single-valued parent link: declared by the object, a `lookup` or `master_detail` ' +
      'field (a `user` field names a person, not a document), with a target the platform can read (its ' +
      '`reference`), not `multiple: true` (a record that names several parents belongs to no one document), and ' +
      'neither credential-class nor `internal`, because the index never stores such a field. It must also be ' +
      'listed in `metadataFields`; the schema refuses it otherwise.',
    'To clear it, name the lookup or master_detail field that points at each record\'s parent record, or remove ' +
      '`documentBy`. The same rule refuses the source when it is saved through the metadata API.',
    KNOWLEDGE_SOURCE_DOORS,
  ],
};

// ── Assignment rules (`validate-assignment-rules.ts`) ──

const ASSIGNMENT_RULE_USER_TARGET_EXPLANATION: RuleExplanation = {
  rule: 'assignment-rule-user-target',
  covers: 'why an assignment rule should not name a user id',
  paragraphs: [
    'An assignment rule routes each inserted row of its object that is still unowned after the ' +
      '`beforeInsert` hooks have run (ADR-0142 D5). An entry whose `assignTo` is `{ type: \'user\' }` ' +
      'writes that user id as the row\'s owner. A user id is one organization\'s data, and a ' +
      'package declares metadata for every organization it is installed into (ADR-0086 D1): in any ' +
      'other organization the id names nobody, and the row it routes is owned by no member there.',
    'Route to a queue instead. A declared queue\'s members are positions, which each organization ' +
      'staffs with its own people, and the entry can pick one of them (`round_robin`, ' +
      '`least_loaded`) or park the row in the queue for a member to claim.',
    'A warning, not a refusal: the rule loads, and in the one organization the id belongs to it ' +
      'routes as written.',
  ],
};

const ASSIGNMENT_RULE_QUEUE_UNSTAFFED_EXPLANATION: RuleExplanation = {
  rule: 'assignment-rule-queue-unstaffed',
  covers: 'why an empty declared queue parks every row it is sent',
  paragraphs: [
    'An entry that targets a queue picks from the queue\'s members in the row\'s organization, or ' +
      'parks the row in the queue when it declares no strategy. A queue this stack declares with ' +
      'no member at all is staffed only by an organization\'s own `sys_queue_member` rows, which ' +
      'are runtime data: until an organization adds members, every row the entry matches is parked ' +
      'unowned, and the engine logs the empty pool once per rule.',
    'Declare at least one member on the queue (`{ type: \'position\', value: \'<position name>\' }`). ' +
      'The rule cannot read runtime membership, so a queue that organizations staff themselves may be ' +
      'intended; a target this stack does not declare is an organization\'s own queue and is not judged.',
    'Advisory (`info`): the shape mirrors `approval-approvers-may-resolve-empty`, and the engine never ' +
      'refuses an insert on a rule\'s account.',
  ],
};

const SEED_VALUE_OUTSIDE_STATE_MACHINE_EXPLANATION: RuleExplanation = {
  rule: 'seed-value-outside-state-machine',
  covers: 'which states a seeded value may name',
  paragraphs: [
    'Seed writes are exempt from the `state_machine` validation rule: a curated seed records ' +
      'established facts, so a record may be born mid-lifecycle (a `completed` project, a ' +
      '`closed_won` opportunity) without the entry guard refusing it. The exemption also skips the ' +
      'machine\'s check that a value is a state at all, and a field-level `select` catches only a ' +
      'value outside its `options`, so a typo on a free-text state field, or a valid option that is ' +
      'no declared state, lands silently.',
    // The three sources of the declared set are held to the rule by its test, each one silencing it.
    'So a seeded value need not be an initial state, but it must be a state the machine DECLARES: ' +
      'the union of its `initialStates`, the keys of its `transitions` map and every transition ' +
      'target. The verdict names the first three declared states in alphabetical order and counts ' +
      'the rest. The exemption lets a seed be born mid-lifecycle; it is not a licence to write an ' +
      'unknown state.',
    'Not judged: an absent or empty value, a value that is not a plain string (an unresolved ' +
      'expression envelope, a number), and a `state_machine` rule that declares no state at all. A ' +
      'warning: a curated value the machine does not know is suspicious, not necessarily wrong.',
  ],
};

// ── Semantic-role provenance (`validate-semantic-roles.ts`) ────────────────

const SEMANTIC_ROLE_FIELD_UNPROVISIONED_EXPLANATION: RuleExplanation = {
  rule: 'semantic-role-field-unprovisioned',
  covers: 'why an injected anchor on an external object is blank',
  paragraphs: [
    'An object\'s semantic roles point into its own field map (ADR-0085): `stageField` (stage ' +
      'detection) and each `highlightFields` entry (the default list columns, record cards, ' +
      'previews, the hover card and the record picker). A pointer at a system column the registry injects ' +
      '(`owner_id`, `created_by`, `organization_id` and the rest) resolves on every object that gets ' +
      'the column, so naming one is legitimate.',
    // The external arm, the local twin and the declared column are held to the rule by its test.
    'An `external` object (ADR-0015) is the exception: the platform registers the injected anchors, ' +
      'but the remote schema owns the table and no column backs them, so a role pointing at one ' +
      'drives its consumers off a column that is blank on every record. A column the author declares ' +
      'in the object\'s own `fields` (mapped through the external binding\'s `columnMap`) is the ' +
      'author\'s and never reported.',
    'Existence and provenance are separate questions: whether an entry names a field at all is ' +
      '`object-field-ref-unknown` at `highlightFields` and `semantic-role-field-unknown` at ' +
      '`stageField`, and this rule asks only about the storage behind a name that resolves. A ' +
      'warning, like the other semantic-role rules: every consumer degrades to an empty value and ' +
      'nothing breaks.',
  ],
};

// ── Action placement (`validate-action-locations.ts`) ───────────────────────

const ACTION_NO_PLACEMENT_EXPLANATION: RuleExplanation = {
  rule: 'action-no-placement',
  covers: 'where an action can be placed',
  paragraphs: [
    'An action renders at a location only if it DECLARES that location: every console renderer reads ' +
      'the one predicate. An action that omits `locations`, and that no view places by name, parses, ' +
      'publishes and is listed in Setup, and no user can ever click it — the ADR-0078 shape of a ' +
      'declaration that renders nothing.',
    // Held equal to `ACTION_LOCATIONS` (`@objectstack/spec/ui`) by the rule's test.
    'The locations an action can declare: `list`, `record`, `record_page`, `record_row`, ' +
      '`record_related`, `record_section`, `selection`. `selection` is the selection bar a grid shows ' +
      'once rows are selected (an action that only makes sense over a selection has no single-record ' +
      'location). A list view can also place an action by NAME: an aggregate `bulkActionDefs` entry or ' +
      'a name in `rowActions` counts as placement.',
    '`locations: []` is the documented headless shape and is never reported: the action stays callable ' +
      'over REST, MCP and AI and keeps its capability gate, params contract and audit trail while ' +
      'claiming no UI surface. ADR-0110 D3 refuses an undeclared handler, so a headless declaration is ' +
      'the legal way to expose such an action; only a MISSING key is unstated placement.',
    'A warning, not an error: a view in another installed package can place the action by name. The ' +
      'rule asks only whether anyone placed the action; whether a declared location is one a renderer ' +
      'serves, and whether a name resolves (`action-name-undefined`), are other rules\' questions.',
  ],
};

// ── Dashboard widget options (`validate-dashboard-widget-options.ts`) ───────
// The id is `@objectstack/sdui-parser`'s diagnostic code: the rule forwards that
// package's check unchanged, and the SDUI save gate emits the same code.

const UNCONSUMED_WIDGET_OPTION_EXPLANATION: RuleExplanation = {
  rule: 'unconsumed-widget-option',
  covers: 'which widget options a renderer reads',
  paragraphs: [
    'A widget\'s `options` bag is declared open (the spec\'s `DashboardWidgetOptionsSchema` passes ' +
      'extra keys through), so any key parses, validates and publishes, including one no renderer ' +
      'reads. Every spec-legal widget renders through the dataset-bound path, whose read set is the ' +
      'warning\'s list, so a key outside it styles nothing and the widget renders as if it were absent. ' +
      'Open extras stay open; they stop being silent. The rule is a warning, at this door as at the ' +
      'SDUI save gate, which runs the same check under the same code.',
    'Presentation has declared homes instead: a number\'s face is the dataset measure\'s `format` and ' +
      '`currency`, a tile\'s accent is the widget\'s `colorVariant`, and a chart\'s look is the ' +
      'widget\'s `chartConfig`. `format` and `thresholds` in `options` are the keys most often ' +
      'believed to work; both draw this warning.',
    'Not reported: a widget with no `dataset` (a legacy inline form), one in the legacy `component` ' +
      'format, an expression-valued `options`, and a widget carrying ' +
      '`suppressWarnings: [\'unconsumed-widget-option\']`, which is how a key with a genuine consumer ' +
      'outside the renderer says so in metadata.',
  ],
};

// ── Rule ids `@objectstack/cli` produces ────────────────────────────────────
// The CLI's own checks, which `os explain` reads from this one table. The CLI
// depends on this package, so their id constants cannot be imported here:
// `rule-explanations.test.ts` lists these ids, and the CLI's
// `test/explain-rule-id.test.ts` fires each one from its producer.

// `packages/cli/src/lint/hook-body-lowering.ts` (`os lint`).

const HOOK_BODY_NOT_LOWERABLE_EXPLANATION: RuleExplanation = {
  rule: 'hook-body/not-lowerable',
  covers: 'what lowering needs and how to bundle on purpose',
  paragraphs: [
    'A hook handler or an action `target` written as an inline function is lowered by `os build` ' +
      'into a metadata-only `body`, which the runtime evaluates in a sandbox with no module scope. When ' +
      'the function names something that sandbox does not have, the extractor refuses it and the build ' +
      'ships the function through the bundled runtime module instead, and still exits 0.',
    'The handler keeps working, so behaviour does not change; the deployment shape does: the app is ' +
      'no longer shippable as pure metadata. This rule is the `error` that says so, so a gate that runs ' +
      '`os lint` can fail on it, while `os build` keeps accepting the bundle.',
    'The remedy depends on the name, and the `fix:` line names the one that applies. A module-scope ' +
      'const, helper or import can be inlined into the handler or reached through `ctx`. A global the ' +
      'Node host provides and the sandbox does not, such as `Intl`, cannot be inlined at all: keep the ' +
      'check in a string handler ref, or move it to a validation rule.',
    'If a bundled closure is what you want, say so and this rule stays silent: give the hook an ' +
      'explicit `body`, or move the function into the top-level `functions:` map and reference it by ' +
      'name (`handler: \'fn_name\'`). Neither is lowered to a metadata body.',
    'The rule calls the extractor `os build` calls, on the same input, so it reports exactly the ' +
      'handlers the build bundles; `os build --strict-body` makes each one a build failure.',
  ],
};

const HOOK_BODY_BUNDLED_FALLBACK_EXPLANATION: RuleExplanation = {
  rule: 'hook-body/bundled-fallback',
  covers: 'what the sandbox cannot run',
  paragraphs: [
    'Some constructs can never run in the sandbox a metadata-only body is evaluated in: network, ' +
      'module and process access, dynamic code, a member only the in-process host provides (such as ' +
      '`sudo()`, a repository\'s `create()` or `ctx.submitted`), or a hook parameter list the build ' +
      'cannot rebind to `ctx`. A handler that uses one is refused by the ' +
      'extractor and shipped through the bundled runtime module, where it runs in-process.',
    'That is the designed fallback, so this rule is a `warning`, never an error: writing such a ' +
      'construct is choosing a bundled closure. The app is not pure metadata while the handler is ' +
      'bundled.',
    'The verdict quotes the first clause of the extractor\'s refusal. `os build` prints the whole ' +
      'refusal line for every bundled handler, with the remedy it names, and `os build --strict-body` ' +
      'prints the full diagnostic and makes a missing body fatal.',
    'To ship the handler as metadata instead, remove the construct the refusal names; a network call ' +
      'becomes a Connector recipe. To keep the bundle, nothing is required.',
  ],
};

const HOOK_BODY_UNPARSEABLE_EXPLANATION: RuleExplanation = {
  rule: 'hook-body/unparseable',
  covers: 'what an unparseable handler means',
  paragraphs: [
    'The extractor found no function body it could judge: the handler\'s source text is not a single ' +
      'arrow function or named function expression it can parse. This is a limit of the instrument, ' +
      'not a verdict about the handler: it does not mean a bundled closure was chosen, and whether the ' +
      'body could ship as pure metadata is undetermined.',
    '`os build` still ships the handler through the bundled runtime module, so it keeps working. ' +
      'Rewriting it as a single arrow function or named function expression lets the extractor judge it.',
    'It is reported under its own rule, never as `hook-body/bundled-fallback`, whose verdict asserts ' +
      'that the body uses something the sandbox cannot provide.',
  ],
};

const HOOK_BODY_EXTRACTION_FAILED_EXPLANATION: RuleExplanation = {
  rule: 'hook-body/extraction-failed',
  covers: 'what an extractor failure means',
  paragraphs: [
    'The extraction instrument itself threw while reading the handler, with an error that is not one ' +
      'of its refusals. Like `hook-body/unparseable`, this is not a verdict about the handler: nothing ' +
      'is known about whether its body could ship as pure metadata.',
    '`os build` still ships the handler through the bundled runtime module. The verdict quotes the ' +
      'first line of the thrown error, and `os build --strict-body` prints it whole; an extractor that ' +
      'throws on an ordinary handler is a defect in the instrument.',
    'It is kept apart from `hook-body/unparseable` on purpose: a broken instrument and a limited ' +
      'instrument are different events.',
  ],
};

// `packages/cli/src/utils/collect-docs.ts` (`os build`, `os validate`, `os lint`).

const DOCS_UNCOLLECTED_DIRECTORY_EXPLANATION: RuleExplanation = {
  rule: 'docs/uncollected-directory',
  covers: 'where package docs are read from',
  paragraphs: [
    'Package docs are collected from `src/docs/*.md` (ADR-0046 §3.2) and, in an artifact that declares ' +
      '`packages[]`, from the `docs/` directory inside whichever directory under `src/` a package ' +
      'answers to, at no fixed depth (ADR-0130 D4). Markdown files in a `docs/` directory that neither ' +
      'reads are not ' +
      'collected: they are absent from the artifact\'s `docs[]` and from every book that includes ' +
      'them, while the build still succeeds. This warning names them, because a build that keeps none ' +
      'of an author\'s docs and says nothing is the defect.',
    'A directory answers to a package when its name is the package\'s `id` or the last dot-separated ' +
      'segment of that `id`. Neither the package\'s display `name` nor its `namespace` resolves one: ' +
      'packages of one artifact may share a namespace (ADR-0130 D1).',
    'The collector never guesses. A directory that names no package, one that names more than one, ' +
      'and a package that answers to more than one docs directory are each reported and collected from ' +
      'nowhere.',
    'To fix it, keep one docs directory per package and name it after the package (two packages need ' +
      'distinct ids, and their last segments must differ too); or move the files into `src/docs/` — doc ' +
      'names carry the package namespace prefix, so packages do not collide there; or declare the docs ' +
      'inline as `defineStack({ docs })` on the package that owns them; or delete them if they are not ' +
      'package docs. A stack with no `packages[]` reads `src/docs/` only.',
  ],
};

const DOCS_DUPLICATE_NAME_EXPLANATION: RuleExplanation = {
  rule: 'docs/duplicate-name',
  covers: 'why a doc name may appear once',
  paragraphs: [
    'Within one package, inline `defineStack({ docs })` entries and `src/docs/*.md` files share one ' +
      'set of doc names, and a name may appear in it once.',
    'Across the packages of one artifact the same name is refused too, as authoring hygiene: doc names ' +
      'carry the package namespace prefix, but packages of one artifact may share a namespace ' +
      '(ADR-0130 D1), so the prefix does not keep two packages\' docs apart. The runtime keys a packaged ' +
      'doc by package and name (ADR-0048), so this is a refusal of the authored artifact, not of a ' +
      'registration collision.',
    'To fix it, rename one of the two docs, and its `src/docs/*.md` file with it.',
  ],
};

const DOCS_NAV_TARGET_EXPLANATION: RuleExplanation = {
  rule: 'docs/nav-target',
  covers: 'what a doc navigation item can open',
  paragraphs: [
    'A navigation item of `type: \'doc\'` opens a book (`book`) or a single page (`doc`) of this ' +
      'package, and one whose target names nothing the package has is refused. It is judged in app ' +
      '`navigation`, `areas[].navigation` and `manifest.navigationContributions`, during the docs ' +
      'step, because that is where the docs read from `src/docs/*.md` join the artifact.',
    '`book` resolves against the books declared in `books`, on the stack and on each package body, ' +
      'and against a package id, which opens that package\'s implicit book. `doc` resolves against the ' +
      'docs the package carries: the filename stem of a `src/docs/*.md` file, or an entry declared in ' +
      '`docs`. The item and app are named by the finding\'s path.',
    'The verdict names the nearest existing name when one is close. To fix it, correct the name, or ' +
      'open the other kind of target: remove `doc` and open the whole book with `book`, or remove ' +
      '`book` and open a single page with `doc`.',
  ],
};

const DOCS_FRONTMATTER_TAGS_EXPLANATION: RuleExplanation = {
  rule: 'docs/frontmatter-tags',
  covers: 'how doc tags are read',
  paragraphs: [
    'A doc\'s frontmatter `tags:` is what a book group\'s `include: { tag }` matches. The reader ' +
      'understands two YAML spellings and no others: an inline list (`tags: [tutorial, beginner]`) or a ' +
      'block of `- item` lines under `tags:`. Anything else under the key, such as a bare scalar, an ' +
      'unterminated inline list, a key with nothing under it, nested or mapping items, a block scalar or ' +
      'a quoted item containing a comma, is reported instead of half-read, and the doc is collected ' +
      'without tags.',
    'Tags belong to the doc, not to one translation, so they are read from the base file only: a ' +
      'locale variant (`NAME.LOCALE.md`) that declares `tags:` is reported and its tags are not ' +
      'collected. Move them to the base file.',
    'Reported, never dropped: a tag that silently fails to parse leaves a book group rendering empty ' +
      'with nothing saying why.',
  ],
};

// `packages/cli/src/utils/picklist-references.ts` (`os build`, `os validate`).

const PICKLIST_REFERENCE_UNVERIFIED_EXPLANATION: RuleExplanation = {
  rule: 'picklist-reference-unverified',
  covers: 'why a picklist reference is not judged',
  paragraphs: [
    'A field\'s `picklist` and a picklist extension\'s `extend` name a shared option list. `os ' +
      'validate` and `os build` resolve them the way the runtime does (ADR-0150 D3). A field\'s ' +
      '`picklist` resolves from the package that declares the field: its own `picklists`, then the ' +
      'packages its manifest declares as dependencies, transitively, plus every `sys` package. A sibling ' +
      'package of the same artifact counts only when it is declared. An extension\'s `extend` resolves ' +
      'against the one package of the stack that holds the list. A name that resolves to no list, only ' +
      'to lists held outside the declaring package\'s declared dependencies, or to two holders, is ' +
      'refused as `picklist-reference-unknown`.',
    'When the package that declares the reference depends on a package this stack does not carry, the ' +
      'list could live there, and this command cannot read it: `manifest.dependencies` maps package ids ' +
      'to version ranges the installer resolves, and nothing maps such an id to a file the CLI could ' +
      'open. So the reference gets this notice instead of a refusal: it is not judged, and the notice ' +
      'never gates a run, not even under `--strict`.',
    'If one of the named dependencies declares the list, nothing is wrong. Otherwise declare the list ' +
      'in this stack, declare a dependency on the package of this stack that holds it, or correct the ' +
      'name. A reference saved at runtime through Studio or the REST ' +
      'metadata API is not judged here.',
  ],
};

/**
 * Every rule explanation this package ships, keyed by rule id. `os explain
 * <rule-id>` reads this table and nothing else.
 */
// ── Report date range (`validate-report-date-range.ts`) ──────────────────────

const REPORT_DATE_RANGE_SHARED_PARAGRAPHS: readonly string[] = [
  'A report\'s `dateRange` is a period over ONE dimension of the dataset the report binds, and that ' +
    'dimension must declare `type: \'date\'`: the analytics compiler types exactly those as time ' +
    'dimensions, and any other dimension, `type` absent included, as a string axis that cannot carry a ' +
    'date window. A dimension over a date column that does not say `type: \'date\'` is not a date ' +
    'dimension.',
  'Name it in `dateRange.dimension`. When `dimension` is omitted, the dataset\'s one `type: \'date\'` ' +
    'dimension is used; a dataset that declares none, or two or more, is an error naming what it found, ' +
    'because the period would otherwise apply to no column, or to one nobody chose. That is the rule a ' +
    'dashboard\'s omitted `compareTo.dimension` follows.',
  'The report schema parses without the dataset, so it checks only the shape of `dateRange`; this rule ' +
    'is the dataset-aware half and runs on `os validate`, `os build` and when a report is published. Not ' +
    'judged here: a report whose `dataset` resolves to nothing (`chart-dataset-unknown` reports that ' +
    'once), and a `joined` report, whose `dateRange` the schema refuses.',
];

const REPORT_DATE_RANGE_DIMENSION_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'report-date-range-dimension-unknown',
  covers: 'which dimension a report date range applies to',
  paragraphs: REPORT_DATE_RANGE_SHARED_PARAGRAPHS,
};

const REPORT_DATE_RANGE_DIMENSION_NOT_DATE_EXPLANATION: RuleExplanation = {
  rule: 'report-date-range-dimension-not-date',
  covers: 'what makes a dataset dimension a date dimension',
  paragraphs: REPORT_DATE_RANGE_SHARED_PARAGRAPHS,
};

const REPORT_DATE_RANGE_DIMENSION_AMBIGUOUS_EXPLANATION: RuleExplanation = {
  rule: 'report-date-range-dimension-ambiguous',
  covers: 'how an omitted date range dimension is resolved',
  paragraphs: REPORT_DATE_RANGE_SHARED_PARAGRAPHS,
};

const REPORT_DATE_RANGE_DIMENSION_NONE_EXPLANATION: RuleExplanation = {
  rule: 'report-date-range-dimension-none',
  covers: 'how an omitted date range dimension is resolved',
  paragraphs: REPORT_DATE_RANGE_SHARED_PARAGRAPHS,
};

// ── Report runtime filter (`validate-report-runtime-filter.ts`) ─────────────

const REPORT_FILTER_FIELD_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'report-filter-field-unknown',
  covers: 'what an unresolved report filter key does',
  paragraphs: [
    'A report\'s `runtimeFilter` is ANDed into its dataset query, exactly as a dashboard widget\'s own ' +
      '`filter` is. The dataset query refuses a key it cannot bind, so a report whose filter names a ' +
      'field its dataset\'s object lacks shows every reader a "Dataset query failed" panel instead of ' +
      'numbers. On a `joined` report the report-level `runtimeFilter` is merged into every block\'s ' +
      'query, so it is judged against each block\'s dataset, and each block\'s own filter against its ' +
      'own.',
    'Each key is judged as `widget-filter-field-unknown` judges a widget filter key — a dotted ' +
      '`relationship.field` path hop by hop, a bare name against the authored and registry-injected ' +
      'columns, then against the dimensions of the bound dataset, which the dataset query binds ' +
      'through each dimension\'s field; a bare key naming a measure of the dataset is refused with its ' +
      'own message, as the twin refuses it. Not reported: a `dataset` that resolves to ' +
      'nothing (`chart-dataset-unknown` reports that once), an object this stack does not define, or ' +
      'one with no readable field map.',
    'To fix it, filter on a field of the dataset\'s object, on a dimension of the dataset, or on a ' +
      '`relationship[.relationship].field` path whose prefix the dataset\'s `include` declares. The ' +
      'verdict\'s "Did you mean" names the nearest field of the object the miss landed on.',
  ],
};

// The pairing rule lives in `@objectstack/spec/kernel`'s `customization-package.ts`
// (`customizationNamespace`, `MAX_CUSTOMIZATION_BASE_NAMESPACE_LENGTH`,
// `CUSTOMIZATION_NAMESPACE_SUFFIX`); `rule-explanations.test.ts` holds the
// numbers and the suffix written below to those constants.
const NAMESPACE_NO_CUSTOMIZATION_PAIR_EXPLANATION: RuleExplanation = {
  rule: 'namespace-no-customization-pair',
  covers: 'why a long namespace leaves a package uncustomizable',
  paragraphs: [
    'A package\'s paired customization package holds its installers\' changes to it (ADR-0146). The ' +
      'first time an installer customizes an installed package, the platform creates `<id>.custom` ' +
      'beside it, with the package\'s namespace followed by `_custom` as its namespace. A manifest ' +
      'namespace is at most 20 characters and `_custom` takes 7, so a namespace of 14 characters or more ' +
      'has no pair namespace: the door that creates the pair refuses the package, and its installers can ' +
      'never customize it. (A package an installer authored in Studio is writable and is customized ' +
      'directly; the pair exists for a package provided by code or installed as an app.)',
    'The pair namespace is never shortened to fit. Truncating or hashing it would be a second spelling ' +
      'of the pair\'s namespace that nothing could check the pair\'s declarations against, so the only ' +
      'remedy is the package\'s own namespace.',
    'Nothing fails when such a package is built or installed: the refusal arrives on an installer\'s ' +
      'first customization, long after the namespace has shipped. By then shortening it is no small ' +
      'edit, because the namespace is the prefix of every object name, so every table name and REST path ' +
      'of the package carries it. The warning is printed while renaming is still a source edit.',
    'Judged: the namespace of each package one install delivers, which is each `packages[]` body of a ' +
      'multi-package artifact, or the top-level `manifest` of a single package (an artifact\'s own ' +
      'wrapper manifest is not a package). Not judged: a package that is itself a pair (an id ending in ' +
      '`.custom`), whose namespace is a pair namespace and is never paired again; a package that declares ' +
      'no namespace; and a namespace the manifest grammar refuses for another reason (an uppercase ' +
      'letter, a leading digit), which `os validate` refuses with the grammar\'s own sentence.',
    'It stays a warning: the package builds, installs and runs, and only its customization is refused, ' +
      'so a package nobody is meant to customize may keep its namespace. To fix it, shorten ' +
      '`manifest.namespace` to 13 characters or fewer and rename the object names it prefixes to match.',
  ],
};

// The verdict is `validateControlFlow` from `@objectstack/spec/automation`, the
// call the automation engine's `registerFlow` makes; the rule file holds no copy.
const FLOW_REGION_SHAPE_INVALID_EXPLANATION: RuleExplanation = {
  rule: 'flow-region-shape-invalid',
  covers: 'what makes a flow region one the engine registers',
  paragraphs: [
    'A `loop` body, each `parallel` branch and a `try_catch` try or catch region is a small graph of its ' +
      'own (ADR-0031). The automation engine runs it from its one entry node to its one exit node, so when ' +
      'it registers a flow it refuses a region that has more than one entry or exit, or a cycle, at any ' +
      'depth, and a `parallel` with fewer than two branches. A refused flow is not registered: the server ' +
      'logs a warning at boot and runs without it, so its trigger never fires.',
    'The rule asks the engine\'s own question: each flow is parsed with the flow schema and handed to the ' +
      'same region check the engine runs when it registers the flow, and the message is the engine\'s ' +
      'refusal behind the flow\'s name. Like the engine it reports a flow\'s first malformed region, so a ' +
      'flow with two may need two fixes. A flow the flow schema refuses cannot be judged and is reported ' +
      'as such, with the schema\'s issues. The server asks it too, when a flow is saved active or a draft ' +
      'is published, of the flow with its legacy spellings converted to the current ones: the body the ' +
      'engine registers.',
    'Not judged: a cycle in the flow\'s top-level graph, outside any region. The engine refuses that too, ' +
      'with a check this rule cannot reach.',
    'To fix a multi-exit region, add one node every exit of the region leads to; to fix a cycle, remove ' +
      'the edge that leads back; give a `parallel` a second branch or replace it with its one branch.',
  ],
};

const STORED_EXPRESSION_CROSS_RECORD_INPUT_EXPLANATION: RuleExplanation = {
  rule: 'stored-expression-cross-record-input',
  covers: 'why a stored expression that reads another record drifts',
  paragraphs: [
    'A field that is not a `formula` and declares an `expression` is a stored computed field: the engine ' +
      'computes the expression from the row each write stores, on every insert and every update by id, and ' +
      'stores the result in the column, which is what lets a `summary`, a dataset or a report total it, and ' +
      'an import match a record by it. A `formula` field is the other kind: it has no column and is computed ' +
      'on every read.',
    'A stored expression may read one relationship hop, `record.employee.daily_hours`, and the write reads ' +
      'that value from the related record, as the writer, when it computes. Nothing computes the row again ' +
      'when the related record changes: there is no list of the rows that read it, and the platform does not ' +
      'recompute rows across records. The stored value keeps what the related record held at this record\'s ' +
      'last write, and every total over it drifts, with no fault and no log. So the build and the object save ' +
      'door warn where the expression is written. A warning, not a refusal: a stored title that reads the ' +
      'owner\'s name is sometimes meant (an import matches a record by its stored title), and the drift can be ' +
      'repaired. A `--strict` run (`os lint --strict`, `os validate --strict`) fails on every warning, this ' +
      'one included; there is no per-rule switch, so a strict CI step fails until the field takes one of the ' +
      'ways forward below.',
    'Counted: a read through a reference field of the object as the registry serves it, at one hop or more, ' +
      'by any spelling the engine resolves (`record.a.b`, `record.?a.?b`, `record[\'a\'].b`): a `lookup`, ' +
      '`master_detail`, `user` or `tree` field the object declares, one an object extension adds, and a ' +
      'reference column the registry injects (`owner_id`, `created_by`, `updated_by`, each a `lookup` to ' +
      '`sys_user`). Not counted: a read of the reference itself (`record.employee`) or of its `id` ' +
      '(`record.employee.id`), which is the value this row stores, and a read through a field that is not a ' +
      'reference (an object or JSON value is part of this row). A `formula` field reading the same hop is not ' +
      'judged: it is computed on every read, so it never goes stale.',
    'Three ways forward. To read the current value, make the field a `formula`: it is current on every read, ' +
      'but a `formula` cannot be totalled. To keep a stored copy current, make it a snapshot field written by a ' +
      'flow on the related object that runs when the value changes and updates the records that point at it. ' +
      'To repair stored values that have drifted, run `os migrate stored-expressions --object OBJECT --field ' +
      'FIELD --changed --apply`, which writes every row of that object whose stored value of that field ' +
      'differs from its expression (it needs the database URL). The scope picks the rows, not the fields: ' +
      'the apply is a write, so each row it writes recomputes every stored field of that row, and a field ' +
      'of the same object reading the clock moves to the time of the run on those rows. Unscoped, ' +
      '`--changed` writes every row in the database whose stored value differs, and one reading the clock ' +
      'always differs. Without `--apply` the command is a dry run: it counts those rows and writes nothing.',
  ],
};

const STORED_EXPRESSION_VOLATILE_INPUT_EXPLANATION: RuleExplanation = {
  rule: 'stored-expression-volatile-input',
  covers: 'which inputs a stored expression keeps from the write',
  paragraphs: [
    'A field that is not a `formula` and declares an `expression` is computed when the record is written, ' +
      'and the result is stored until the next write of that record. A `formula` field carrying the same ' +
      'expression is computed again on every read. For an expression over the record\'s own fields the two ' +
      'agree; for one that reads an input that changes without a write, they do not.',
    'Counted, as the engine binds them for a stored expression: the clock, through `now()`, `today()`, ' +
      '`daysFromNow()` and `daysAgo()`, so the stored value is the date or time of the last write; the acting ' +
      'user, under any of its four spellings `current_user`, `user`, `ctx.user` and `os.user` (an index ' +
      'spelling such as `os[\'user\']` included), so the stored ' +
      'value is about the user who last wrote the record, not the one reading it; and the acting user\'s ' +
      'permissions, through `can()` and `hasCapability()`, so it holds the writer\'s permission at that write. ' +
      'Not counted: `os.org`, the writer\'s organization, which is the record\'s own; and `label()`, which ' +
      'reads the declared option labels for a stored value, never the reader\'s locale.',
    'A warning, as a read of another record is: a value of the moment of the write is sometimes what is meant (who last ' +
      'changed the record), and the build and the save door both pass it. A `--strict` run (`os lint ' +
      '--strict`, `os validate --strict`) fails on every warning, this one included. A `formula` field reading ' +
      'the same inputs is not judged.',
    'To show the current value, make the field a `formula` (current on every read, but not summable). To keep ' +
      'a stored value current as time passes, recompute it with a scheduled flow that updates the records. ' +
      '`os migrate stored-expressions --changed --apply` recomputes such a value to the time of the run: ' +
      'unscoped, on every row; scoped with `--object` and `--field` to another field, on every row of that ' +
      'object the repair writes, since a write recomputes every stored field of its row.',
  ],
};

const FIELD_LABEL_DUPLICATE_EXPLANATION: RuleExplanation = {
  rule: 'field-label-duplicate',
  covers: 'which fields and which labels are compared',
  paragraphs: [
    'Every surface that draws an object\'s fields names a column by its label: the list grid\'s header, the ' +
      'kanban card\'s field line, the form\'s caption, the export and import columns. Two visible fields with one ' +
      'label are two columns a person cannot tell apart, and editing one reads as editing the other. The common ' +
      'case is a field added beside a platform field it duplicates, such as a `user` field labelled like the ' +
      '`owner_id` column the platform adds to every user-owned object (served as "Owner" in English and under ' +
      'its translated label in other languages).',
    'Compared: the fields the object serves, that is its own fields plus every `objectExtensions` field of the ' +
      'same stack, and the columns the platform injects on it (`owner_id` and the `created_*` / `updated_*` ' +
      'audit columns; the organization, business-unit and queue columns are hidden). A field you declare under ' +
      'one of those names replaces the injected column. A field with `hidden: true` is not compared, and a field ' +
      'with no label is drawn under its unique name and is not compared either.',
    'Labels are compared as a reader is served them, trimmed, otherwise exactly: once as written, and once per ' +
      'locale, for every locale a `translations` bundle of the stack carries and every locale the platform ' +
      'translates the injected columns into (`en`, `zh-CN`, `ja-JP`, `es-ES`). The second set needs no bundle: ' +
      'a reader in one of those languages sees the injected columns translated while your untranslated field ' +
      'keeps the label you wrote, so a field labelled "负责人" clashes with `owner_id` for a `zh-CN` reader only, ' +
      'and the finding names that locale.',
    'An error at `os build`, `os validate`, `os lint` and the metadata publish door. At the door a write of ' +
      'another object is never refused for a clash a stored object carries, while saving the object itself is ' +
      'refused until its clash is fixed. An `object_extension` publish is refused for a clash the fields it ' +
      'adds create on the object it extends, two of its own fields included, judged on that object as it will be served, and never for one ' +
      'the object already carried, nor for what is left of one after the extension took a field out of it. ' +
      'Nothing on the boot path runs the rule, so an installed app keeps ' +
      'loading. To fix it, give each ' +
      'visible field its own label (in the translation bundle too, when only a translation clashes; the publish ' +
      'door reads no bundle, the build does), set ' +
      '`hidden: true` on the field readers should not see, or drop the duplicate and use the platform\'s column.',
  ],
};

// ── Change Owner cascades that can never run (`validate-transfer-cascades.ts`) ──

/** What every transfer-cascade id shares: where the verdict comes from and why it refuses. */
const TRANSFER_CASCADE_SHARED =
  'A `transferBehavior: \'cascade\'` on a lookup or master_detail field asks a Change Owner of the ' +
  'referenced (parent) record to move the records here that point at it, and that the parent\'s previous ' +
  'owner holds, to the new owner too. The Change Owner endpoint re-judges every relationship on every call ' +
  'and offers only the ones that can act, so nothing wrong happens at run time; but a declaration it never ' +
  'offers is a key nothing honours (ADR-0049), and the author would never be told. The verdicts come from ' +
  'the same spec predicates the endpoint reads (`resolveUserActionTransfer`, ' +
  '`transferCascadeIneligibilityReason`, `apiExposureDenialReason` in `@objectstack/spec/data`), on the ' +
  'objects as the registry serves them, every object extension\'s fields folded in. An object this stack ' +
  'does not declare cannot be judged, on either side of the relationship, and is skipped.';

/**
 * Where these ids run, and what the field parse already refuses. The runtime publish gate crossing is
 * follow-up #37397; the number stays in this comment, since an author is shown the text and it carries no
 * tracker number (`rule-explanations.test.ts`, `pnpm check:doc-authoring`).
 */
const TRANSFER_CASCADE_SCOPE =
  'Judged by `os validate`, `os build` and `os lint`, not yet at the runtime publish gate (its objects are ' +
  'served definitions carrying the injected owner_id, which the eligibility predicate reads; crossing ' +
  'waits on a measurement). The field parse refuses the other shapes with their own prescription: ' +
  '`transferBehavior` off a lookup or master_detail field, `\'cascade\'` on a multi-value reference or ' +
  'on a reference to a `sys_` object; and `ObjectSchema` refuses a cascade on a field the object declares ' +
  'itself when the object cannot take one. Those are not reported again here.';

const TRANSFER_CASCADE_PARENT_WITHOUT_CHANGE_OWNER_EXPLANATION: RuleExplanation = {
  rule: 'transfer-cascade-parent-without-change-owner',
  covers: 'why a cascade needs a parent that offers Change Owner',
  paragraphs: [
    TRANSFER_CASCADE_SHARED,
    'The cascade runs inside a Change Owner of the parent and nowhere else, and the endpoint refuses the ' +
      'whole call on an object that does not offer the action. A parent does not offer it when it is not ' +
      'structurally eligible (ownership `business_unit`, `org` or `none`, any `managedBy`, ' +
      '`systemFields: false`, an `owner_id` declared readonly, an external object with no provable owner) or ' +
      'when its `userActions.transfer` is off, by the author or by the `controlled_by_parent` default. The ' +
      'message names which; where the parent can be changed to offer the action, the reason ends with that ' +
      'change. Otherwise the fix is on the field: set it to `none` or remove it.',
    TRANSFER_CASCADE_SCOPE,
  ],
};

const TRANSFER_CASCADE_EXTENSION_CHILD_INELIGIBLE_EXPLANATION: RuleExplanation = {
  rule: 'transfer-cascade-extension-child-ineligible',
  covers: 'why an extension field cannot cascade onto this object',
  paragraphs: [
    TRANSFER_CASCADE_SHARED,
    'A cascade moves the records of the object that declares the field, by the same Change Owner action, ' +
      'so that object must offer the action itself: structurally eligible, not a `controlled_by_parent` ' +
      'detail (its access already follows its master), and its `userActions.transfer` not off. `ObjectSchema` ' +
      'refuses a cascade on a field the object declares itself, but a field an object extension ' +
      '(`objectExtensions[].fields`) adds never passes through that parse, so this rule judges it on the ' +
      'extended object. An extension\'s `fieldPatches` cannot carry `transferBehavior` at all: a patch sets ' +
      'display properties only, and its schema refuses the key.',
    TRANSFER_CASCADE_SCOPE,
  ],
};

const TRANSFER_CASCADE_CHILD_UPDATE_UNEXPOSED_EXPLANATION: RuleExplanation = {
  rule: 'transfer-cascade-child-update-unexposed',
  covers: 'why a cascading object must serve update',
  paragraphs: [
    TRANSFER_CASCADE_SHARED,
    'The cascade reads and writes the child\'s rows as a second object of the call, each move the caller\'s ' +
      'own update, so the child is asked its own declared API exposure for `update`, the operation the data ' +
      'route judges. An object with `enable.apiEnabled: false`, or an `enable.apiMethods` list that does not ' +
      'grant update, is left out of the cascades Change Owner offers. Either open update on the child or set ' +
      'the field to `none`.',
    TRANSFER_CASCADE_SCOPE,
  ],
};

// ── Publish-time refusals of metadata that parses and does nothing ──────────
// (`validate-flow-node-executors.ts`, `lint-flow-patterns.ts`,
// `validate-inert-object-declarations.ts`, `validate-action-object-binding.ts`)

const FLOW_NODE_TYPE_NO_EXECUTOR_EXPLANATION: RuleExplanation = {
  rule: 'flow-node-type-no-executor',
  covers: 'which node types a flow may use',
  paragraphs: [
    'A flow node\'s `type` is an open name: plugins contribute node types, so the schema cannot list them and ' +
      'refuses only the retired callout names. A node typed after anything the deployment does not run — most ' +
      'often an AI author\'s own tool name, such as `query_records` for a read — parses and publishes, and then ' +
      'every run that reaches it fails with NO_EXECUTOR.',
    'The rule judges against the node types the deployment\'s automation engine runs, and only once the engine ' +
      'has declared that vocabulary closed, at the end of boot. Before that a plugin can still add a type, so ' +
      '"no executor" would be a verdict the boot can contradict. The CLI commands therefore judge nothing here: ' +
      'which plugins a deployment loads is not part of the stack. The publish door of a running server judges ' +
      'every node, region bodies included, and its message lists the types that deployment runs.',
  ],
};

const FLOW_APPROVAL_DECISION_UNROUTED_EXPLANATION: RuleExplanation = {
  rule: 'flow-approval-decision-unrouted',
  covers: 'how an approval decision picks its branch',
  paragraphs: [
    'An approval node continues down the out-edge whose `label` is exactly `approve` or `reject`, matching the ' +
      'decision. A decision that no edge claims is not an error at run time: the engine falls back to every ' +
      'out-edge, so the approving and the rejecting branch both run on the same decision.',
    'So both labels must be on an out-edge, spelled exactly: `Approve`, `approved` or a translated label is ' +
      'another label. An approval with no out-edge at all simply ends the flow and is not reported, and a ' +
      '`fault` edge routes failures rather than decisions, so it is not counted. A `revise` edge (send back ' +
      'for revision) is checked by the `flow-approval-revise-*` rules.',
  ],
};

// #35143 — the second batch of publish-time flow checks.

const FLOW_TRIGGER_OBJECT_MISSING_EXPLANATION: RuleExplanation = {
  rule: 'flow-trigger-object-missing',
  covers: 'what a record-change start with no object watches',
  paragraphs: [
    'A record-change start (`triggerType: \'record-…\'`) names the object it watches in `config.objectName`. ' +
      'With none, the trigger registers its hook with no object target, and the data engine reads an absent ' +
      'target as every object. So the flow is not idle: it starts on a write to any object, with that row as ' +
      '`record`, and its conditions and steps read fields that row usually does not have.',
    'A blank name (`\'\'` or spaces) is refused too, for the opposite reason: the data engine refuses to ' +
      'register a hook on an empty object name, so the trigger is never bound and the flow never starts.',
    'An error: the start node alone settles it. Name the object whose records should start the flow.',
  ],
};

const FLOW_CONDITION_OPTION_LABEL_EXPLANATION: RuleExplanation = {
  rule: 'flow-condition-option-label',
  covers: 'why flow conditions and filters use option values',
  paragraphs: [
    'A select field stores the option\'s `value`, never its `label`. A flow that compares the field with a ' +
      'quoted label (`record.stage == \'Closed Lost\'` where the option is ' +
      '`{ value: \'closed_lost\', label: \'Closed Lost\' }`) never matches a record, or matches every record ' +
      'for `!=`, and the run still reports success.',
    'The rule reads every place a flow compares the field: a record-change start condition, an edge ' +
      '`condition`, a `decision` branch\'s `expression`, and the `filter` of a `get_record`, `update_record` or ' +
      '`delete_record` step or of a time-relative sweep. A flow filter reaches the data engine as written and ' +
      'is never translated from label to value, so the read finds nothing, the update or delete changes ' +
      'nothing, and the branch is never taken.',
    'In a condition, reported only when the label is the comparand of that field: `F == \'L\'`, ' +
      '`F != \'L\'`, `\'L\' == F`, or a member of `F in [...]`. `F` is the trigger record\'s field, read bare or ' +
      'as `record.F` / `previous.F`, or a field of the row a single-row `get_record` step bound to its ' +
      '`outputVariable` (`deal.F`). A variable that something else in the flow also binds is not judged: ' +
      'which row it holds is decided by the run.',
    'In a filter, reported when the label is the field\'s plain equality, its `$eq` / `$ne` operand or a ' +
      'member of its `$in` / `$nin` list, at the top level or under `$and` / `$or` / `$not`. A related ' +
      'object\'s field, an ordering or text operator, and a string carrying a brace (a template such as ' +
      '`{current_user_id}`) are not judged. To find rows that still hold a label on purpose, for a clean-up ' +
      'after the options changed, write the operand as a CEL value envelope (`{ dialect: \'cel\', source }`): ' +
      'it is not judged.',
    'Everywhere, a label quoted elsewhere, such as the comparand of another field, is not reported, and a ' +
      'label that is also some option\'s value never is. Fields whose options come from a shared picklist are ' +
      'not judged: the stack does not hold that list.',
  ],
};

const FLOW_TIME_RELATIVE_SHADOWED_EXPLANATION: RuleExplanation = {
  rule: 'flow-time-relative-shadowed',
  covers: 'which trigger wins on a start with both',
  paragraphs: [
    'The engine picks one trigger per flow, in a fixed order: a `record-*` `triggerType` first, then a ' +
      '`config.timeRelative` descriptor, then a schedule. A start node carrying both a `record-*` token and a ' +
      'descriptor is therefore a record-change flow: the date sweep is never installed, and the flow runs only ' +
      'when someone writes a record.',
    'Keep the one you mean: remove `triggerType` for the date sweep, or remove `timeRelative` for the ' +
      'record-change trigger.',
  ],
};

const FLOW_TIME_RELATIVE_KEY_MISPLACED_EXPLANATION: RuleExplanation = {
  rule: 'flow-time-relative-key-misplaced',
  covers: 'where a sweep reads its filter and cap',
  paragraphs: [
    'A time-relative sweep reads `filter` and `maxRecords` from inside its descriptor ' +
      '(`config.timeRelative.filter`, `config.timeRelative.maxRecords`). The start node\'s own `config` ' +
      'hands the sweep only its `schedule` and `condition`, so a `filter` written beside the descriptor ' +
      'narrows nothing (the flow runs for every record in the window, including those the filter meant to ' +
      'skip), and a `maxRecords` there caps nothing.',
    'Reported only when the descriptor does not carry the same key itself. Move the key inside the descriptor.',
  ],
};

const FLOW_TIME_RELATIVE_DATE_FIELD_INVALID_EXPLANATION: RuleExplanation = {
  rule: 'flow-time-relative-date-field-invalid',
  covers: 'what field a sweep can run on',
  paragraphs: [
    'A sweep selects the records whose `dateField` falls in a window of days, as a range query on that ' +
      'column. A field the swept object does not have, or one that is not a `date` or `datetime` field, ' +
      'matches no record, so the flow never runs.',
    'Judged only when this stack declares the swept object; an object it does not declare is ' +
      '`flow-trigger-unknown-object`\'s. The platform\'s own timestamp columns (`created_at`, `updated_at`) ' +
      'count as datetime fields.',
  ],
};

const FLOW_SCHEDULE_TIMEZONE_MISSING_EXPLANATION: RuleExplanation = {
  rule: 'flow-schedule-timezone-missing',
  covers: 'which zone a cron hour runs in',
  paragraphs: [
    'A cron schedule fires at its hour in the zone `timezone` names, and with none it fires in UTC. An ' +
      'author who wants "every day at 9" for a team in another zone, and writes `0 9 * * *` with no zone, gets ' +
      '09:00 UTC; one who converts the hour to UTC by hand records the conversion nowhere, so the next reader ' +
      'takes the converted hour for the intended one.',
    'A warning: UTC may be the intent. Name the zone the hour is meant in, ' +
      '`{ type: \'cron\', expression: \'0 9 * * *\', timezone: \'Asia/Shanghai\' }`, or write `timezone: \'UTC\'` ' +
      'to say so. Read on schedule flows and on a time-relative sweep\'s cadence.',
  ],
};

const FLOW_SUBFLOW_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'flow-subflow-unknown',
  covers: 'how a subflow step finds the flow it calls',
  paragraphs: [
    'A `subflow` or `map` step runs another flow by the name in `config.flowName`. When no flow has that ' +
      'name, the step fails on every run, and every run of the calling flow fails with it.',
    'On the CLI it is a warning: another installed package may ship the called flow, which this stack ' +
      'cannot see. At publish it is an error, judged against every flow the deployment holds: every ' +
      'installed package\'s flows (a disabled package\'s too), the stored flows in every state (a draft ' +
      'counts), the flows published in the same batch or installed in the same package, and the flows the ' +
      'automation engine holds. Save the called flow first, then publish the one that calls it.',
  ],
};

const FLOW_NODE_WRITE_UNKNOWN_OPTION_EXPLANATION: RuleExplanation = {
  rule: 'flow-node-write-unknown-option',
  covers: 'what a flow may write to a select field',
  paragraphs: [
    'A select field stores one of its options\' values. The record validator refuses a write of anything ' +
      'else (`invalid_option`), and a flow\'s create or update step hands its `fields` to that validator like ' +
      'any caller, so the step fails the run. The usual cause is the option\'s label written where its value ' +
      'belongs (`stage: \'Closed Lost\'` for `closed_lost`).',
    'Only literal values are judged; a CEL value envelope is evaluated at run time. Fields whose options come ' +
      'from a shared picklist, and `readonly` fields, are not judged.',
  ],
};

const FLOW_NODE_WRITE_DATE_HELPER_TEXT_EXPLANATION: RuleExplanation = {
  rule: 'flow-node-write-date-helper-text',
  covers: 'how a flow computes a date it writes',
  paragraphs: [
    'A plain string in a flow\'s `fields` is written as the text it spells. `due: \'today()\'` writes the ' +
      'seven characters `today()` to a date field, which the record validator refuses (`invalid_date`), so the ' +
      'step fails the run. A date helper is evaluated only inside a CEL value envelope: ' +
      '`{ dialect: \'cel\', source: \'isoDate(today())\' }` for a date, `isoDatetime(now())` for a datetime, ' +
      '`isoDate(daysFromNow(7))` for a day offset.',
  ],
};

const FLOW_CREATE_UPDATE_PAIR_EXPLANATION: RuleExplanation = {
  rule: 'flow-create-update-pair',
  covers: 'one rule written as two flows',
  paragraphs: [
    'Two record-change flows on the same object, one started after create and one after update, that run ' +
      'the same steps are one rule written twice. The copies drift the first time only one of them is edited. ' +
      'One flow with `triggerType: \'record-after-write\'` runs on both events; on the create run `previous` ' +
      'is null, so its condition must allow that.',
    'A warning: both copies run as written. Judged on the CLI, where the stack holds both flows.',
  ],
};

const FLOW_HTTP_TIMEOUT_MISSING_EXPLANATION: RuleExplanation = {
  rule: 'flow-http-timeout-missing',
  covers: 'why an http node needs a timeout',
  paragraphs: [
    'The `http` node arms a timer only when `config.timeoutMs` is a positive number (`0` arms none), and the ' +
      'engine races a node against its node-level `timeoutMs` only when that is positive. With neither, the call ' +
      'waits for as long as the transport does: an endpoint that never answers holds the run, and a flow ' +
      'triggered by a record save holds that save with it. A `durable: true` node is not reported: it hands the ' +
      'request to the HTTP outbox and does not wait on the endpoint.',
    'A warning, not an error: the run is held, not lost, and a slow endpoint may be expected. Set `timeoutMs` to ' +
      'the longest answer the flow should wait for, in milliseconds.',
  ],
};

const STATE_MACHINE_NO_INITIAL_STATES_EXPLANATION: RuleExplanation = {
  rule: 'state-machine-no-initial-states',
  covers: 'why a state machine needs an entry guard',
  paragraphs: [
    'A `state_machine` validation\'s `transitions` judge UPDATES: from this state, a record may move to those. ' +
      'Nothing in them judges an insert, and a select field accepts any of its options on create, so without ' +
      '`initialStates` a record can be created already `approved` or `done` and skip the whole process. An ' +
      'empty `initialStates` list is the same as none: the engine reads it as no entry contract.',
    '`initialStates` lists the states a record may be created in, and the server refuses an insert in any ' +
      'other. Seed rows are exempt from the machine on purpose, so curated sample data can start mid-process. ' +
      'A machine with `active: false` is not run, so it is not reported; nor is one whose `events` leave out ' +
      '`insert`, because the engine never runs it on create and would never read its `initialStates`.',
  ],
};

const ACTION_NO_OBJECT_BINDING_EXPLANATION: RuleExplanation = {
  rule: 'action-no-object-binding',
  covers: 'which actions need an objectName',
  paragraphs: [
    'Every action location is a surface of an object: its list toolbar, a list row, a record\'s header, menu, ' +
      'related list or section. A standalone action reaches them only through `objectName`, which folds it into ' +
      'that object\'s actions and keys its dispatch. Without it the action registers under the global scope and ' +
      'the button it declares renders nowhere. The handler itself still runs when called: an object-less action ' +
      'answers every object\'s action route, so only the placement is lost.',
    'An action written inside an object\'s own `actions` is bound by that object and is never reported. An ' +
      'action with no UI surface at all declares `locations: []`; one that omits `locations` is ' +
      '`action-no-placement`\'s question.',
  ],
};

export const RULE_EXPLANATIONS: Readonly<Record<string, RuleExplanation>> = Object.freeze({
  [FIELD_NO_CONSUMERS_EXPLANATION.rule]: FIELD_NO_CONSUMERS_EXPLANATION,
  [SECURITY_OWD_UNSET_EXPLANATION.rule]: SECURITY_OWD_UNSET_EXPLANATION,
  [FIELD_SUMMARY_WITHOUT_OPERATIONS_EXPLANATION.rule]: FIELD_SUMMARY_WITHOUT_OPERATIONS_EXPLANATION,
  [FIELD_FORMULA_WITHOUT_EXPRESSION_EXPLANATION.rule]: FIELD_FORMULA_WITHOUT_EXPRESSION_EXPLANATION,
  [FIELD_RELATIONSHIP_WITHOUT_REFERENCE_EXPLANATION.rule]: FIELD_RELATIONSHIP_WITHOUT_REFERENCE_EXPLANATION,
  [FIELD_CHOICE_WITHOUT_OPTIONS_EXPLANATION.rule]: FIELD_CHOICE_WITHOUT_OPTIONS_EXPLANATION,
  [VIEW_LAYOUT_WITHOUT_BINDING_EXPLANATION.rule]: VIEW_LAYOUT_WITHOUT_BINDING_EXPLANATION,
  [VIEW_TREE_WITHOUT_PARENT_FIELD_EXPLANATION.rule]: VIEW_TREE_WITHOUT_PARENT_FIELD_EXPLANATION,
  [VIEW_ROW_COLOR_WITHOUT_COLORS_EXPLANATION.rule]: VIEW_ROW_COLOR_WITHOUT_COLORS_EXPLANATION,
  [VIEW_ROW_COLOR_UNRESOLVABLE_VALUE_EXPLANATION.rule]: VIEW_ROW_COLOR_UNRESOLVABLE_VALUE_EXPLANATION,
  [WEBHOOK_WITHOUT_TRIGGERS_EXPLANATION.rule]: WEBHOOK_WITHOUT_TRIGGERS_EXPLANATION,
  [WIDGET_LEGACY_ANALYTICS_UNRENDERABLE_EXPLANATION.rule]: WIDGET_LEGACY_ANALYTICS_UNRENDERABLE_EXPLANATION,
  [WIDGET_LEGACY_ANALYTICS_SHAPE_EXPLANATION.rule]: WIDGET_LEGACY_ANALYTICS_SHAPE_EXPLANATION,
  [DASHBOARD_FILTER_FIELD_UNKNOWN_EXPLANATION.rule]: DASHBOARD_FILTER_FIELD_UNKNOWN_EXPLANATION,
  [DASHBOARD_FILTER_FIELD_NOT_INCLUDED_EXPLANATION.rule]: DASHBOARD_FILTER_FIELD_NOT_INCLUDED_EXPLANATION,
  [DASHBOARD_FILTER_BINDING_UNKNOWN_EXPLANATION.rule]: DASHBOARD_FILTER_BINDING_UNKNOWN_EXPLANATION,
  [DASHBOARD_FILTER_FIELD_UNPROVISIONED_EXPLANATION.rule]: DASHBOARD_FILTER_FIELD_UNPROVISIONED_EXPLANATION,
  [WIDGET_FILTER_FIELD_UNKNOWN_EXPLANATION.rule]: WIDGET_FILTER_FIELD_UNKNOWN_EXPLANATION,
  [WIDGET_FILTER_FIELD_NOT_INCLUDED_EXPLANATION.rule]: WIDGET_FILTER_FIELD_NOT_INCLUDED_EXPLANATION,
  [WIDGET_SORTBY_UNSELECTED_EXPLANATION.rule]: WIDGET_SORTBY_UNSELECTED_EXPLANATION,
  [CHART_FIELD_UNKNOWN_EXPLANATION.rule]: CHART_FIELD_UNKNOWN_EXPLANATION,
  [CHART_MEASURES_MISSING_EXPLANATION.rule]: CHART_MEASURES_MISSING_EXPLANATION,
  [WIDGET_MEASURES_MISSING_EXPLANATION.rule]: WIDGET_MEASURES_MISSING_EXPLANATION,
  [CHART_DIMENSIONS_MISSING_EXPLANATION.rule]: CHART_DIMENSIONS_MISSING_EXPLANATION,
  [TABLE_COUNT_ONLY_EXPLANATION.rule]: TABLE_COUNT_ONLY_EXPLANATION,
  [DATASET_INCLUDE_UNKNOWN_EXPLANATION.rule]: DATASET_INCLUDE_UNKNOWN_EXPLANATION,
  [DATASET_FIELD_UNKNOWN_EXPLANATION.rule]: DATASET_FIELD_UNKNOWN_EXPLANATION,
  [DATASET_FIELD_NOT_INCLUDED_EXPLANATION.rule]: DATASET_FIELD_NOT_INCLUDED_EXPLANATION,
  [DATASET_FILTER_FIELD_UNKNOWN_EXPLANATION.rule]: DATASET_FILTER_FIELD_UNKNOWN_EXPLANATION,
  [DATASET_MEMBER_NO_VOCABULARY_EXPLANATION.rule]: DATASET_MEMBER_NO_VOCABULARY_EXPLANATION,
  [SECURITY_CBP_AMBIGUOUS_RELATION_EXPLANATION.rule]: SECURITY_CBP_AMBIGUOUS_RELATION_EXPLANATION,
  [SECURITY_CBP_NO_RELATION_EXPLANATION.rule]: SECURITY_CBP_NO_RELATION_EXPLANATION,
  [SECURITY_CBP_OWNER_POLICY_WITHOUT_OPT_IN_EXPLANATION.rule]: SECURITY_CBP_OWNER_POLICY_WITHOUT_OPT_IN_EXPLANATION,
  [SECURITY_CBP_MASTER_REFERENCE_HIDDEN_EXPLANATION.rule]: SECURITY_CBP_MASTER_REFERENCE_HIDDEN_EXPLANATION,
  [SECURITY_EXTERNAL_OWNER_UNMAPPED_EXPLANATION.rule]: SECURITY_EXTERNAL_OWNER_UNMAPPED_EXPLANATION,
  [SECURITY_SYNCED_PRIVATE_UNREADABLE_EXPLANATION.rule]: SECURITY_SYNCED_PRIVATE_UNREADABLE_EXPLANATION,
  [SECURITY_FLS_UNKNOWN_FIELD_EXPLANATION.rule]: SECURITY_FLS_UNKNOWN_FIELD_EXPLANATION,
  [SECURITY_MASTER_DETAIL_UNGRANTED_EXPLANATION.rule]: SECURITY_MASTER_DETAIL_UNGRANTED_EXPLANATION,
  [SECURITY_WILDCARD_VAMA_EXPLANATION.rule]: SECURITY_WILDCARD_VAMA_EXPLANATION,
  [SECURITY_MODIFY_ALL_DELETE_WITHHELD_EXPLANATION.rule]: SECURITY_MODIFY_ALL_DELETE_WITHHELD_EXPLANATION,
  [SECURITY_UPDATE_POLICY_NO_CHECK_EXPLANATION.rule]: SECURITY_UPDATE_POLICY_NO_CHECK_EXPLANATION,
  [SECURITY_ROLLUP_SOURCE_UNREADABLE_EXPLANATION.rule]: SECURITY_ROLLUP_SOURCE_UNREADABLE_EXPLANATION,
  [SECURITY_ROLLUP_SOURCE_ROW_SCOPED_EXPLANATION.rule]: SECURITY_ROLLUP_SOURCE_ROW_SCOPED_EXPLANATION,
  [SECURITY_OWD_ALIAS_EXPLANATION.rule]: SECURITY_OWD_ALIAS_EXPLANATION,
  [SECURITY_DELEGATION_MISSING_REASON_EXPLANATION.rule]: SECURITY_DELEGATION_MISSING_REASON_EXPLANATION,
  [VISIBILITY_ROOT_MISLAYERED_EXPLANATION.rule]: VISIBILITY_ROOT_MISLAYERED_EXPLANATION,
  [VISIBILITY_PREDICATE_OVER_BUDGET_EXPLANATION.rule]: VISIBILITY_PREDICATE_OVER_BUDGET_EXPLANATION,
  [VISIBILITY_PREDICATE_SYNTAX_EXPLANATION.rule]: VISIBILITY_PREDICATE_SYNTAX_EXPLANATION,
  [VISIBILITY_PREDICATE_UNKNOWN_FUNCTION_EXPLANATION.rule]: VISIBILITY_PREDICATE_UNKNOWN_FUNCTION_EXPLANATION,
  [VISIBILITY_PREDICATE_HAS_ARGUMENT_EXPLANATION.rule]: VISIBILITY_PREDICATE_HAS_ARGUMENT_EXPLANATION,
  [VISIBILITY_PAGE_VARIABLE_UNDECLARED_EXPLANATION.rule]: VISIBILITY_PAGE_VARIABLE_UNDECLARED_EXPLANATION,
  [VISIBILITY_BARE_IDENTIFIER_EXPLANATION.rule]: VISIBILITY_BARE_IDENTIFIER_EXPLANATION,
  [HOOK_BODY_WRITE_UNKNOWN_FIELD_EXPLANATION.rule]: HOOK_BODY_WRITE_UNKNOWN_FIELD_EXPLANATION,
  [HOOK_BODY_WRITE_UNPROVISIONED_ANCHOR_EXPLANATION.rule]: HOOK_BODY_WRITE_UNPROVISIONED_ANCHOR_EXPLANATION,
  [HOOK_BODY_SOURCE_UNPARSEABLE_EXPLANATION.rule]: HOOK_BODY_SOURCE_UNPARSEABLE_EXPLANATION,
  [ACTION_BODY_WRITE_UNKNOWN_FIELD_EXPLANATION.rule]: ACTION_BODY_WRITE_UNKNOWN_FIELD_EXPLANATION,
  [ACTION_RECORD_WRITE_DISCARDED_EXPLANATION.rule]: ACTION_RECORD_WRITE_DISCARDED_EXPLANATION,
  [ACTION_BODY_SOURCE_UNPARSEABLE_EXPLANATION.rule]: ACTION_BODY_SOURCE_UNPARSEABLE_EXPLANATION,
  [ACTION_BODY_DOES_NOT_COMPILE_EXPLANATION.rule]: ACTION_BODY_DOES_NOT_COMPILE_EXPLANATION,
  [ACTION_BODY_WRITE_CAPABILITY_UNDECLARED_EXPLANATION.rule]: ACTION_BODY_WRITE_CAPABILITY_UNDECLARED_EXPLANATION,
  [ACTION_BODY_CAPABILITY_UNDECLARED_EXPLANATION.rule]: ACTION_BODY_CAPABILITY_UNDECLARED_EXPLANATION,
  [HOOK_BODY_CAPABILITY_UNDECLARED_EXPLANATION.rule]: HOOK_BODY_CAPABILITY_UNDECLARED_EXPLANATION,
  [SEED_RECORD_UNKNOWN_FIELD_EXPLANATION.rule]: SEED_RECORD_UNKNOWN_FIELD_EXPLANATION,
  [LIST_VIEW_KANBAN_GROUP_FIELD_UNCATEGORICAL_EXPLANATION.rule]: LIST_VIEW_KANBAN_GROUP_FIELD_UNCATEGORICAL_EXPLANATION,
  [LIST_VIEW_FILTER_FIELD_VIRTUAL_EXPLANATION.rule]: LIST_VIEW_FILTER_FIELD_VIRTUAL_EXPLANATION,
  [DASHBOARD_WITHOUT_WIDGETS_EXPLANATION.rule]: DASHBOARD_WITHOUT_WIDGETS_EXPLANATION,
  [APP_NAVIGATION_EMPTY_EXPLANATION.rule]: APP_NAVIGATION_EMPTY_EXPLANATION,
  [OBJECT_UNREACHABLE_FROM_NAVIGATION_EXPLANATION.rule]: OBJECT_UNREACHABLE_FROM_NAVIGATION_EXPLANATION,
  [OBJECT_WITHOUT_VIEW_EXPLANATION.rule]: OBJECT_WITHOUT_VIEW_EXPLANATION,
  [HOOK_BODY_DOES_NOT_COMPILE_EXPLANATION.rule]: HOOK_BODY_DOES_NOT_COMPILE_EXPLANATION,
  [JOB_BODY_DOES_NOT_COMPILE_EXPLANATION.rule]: JOB_BODY_DOES_NOT_COMPILE_EXPLANATION,
  [ACTION_BODY_WRITE_UNPROVISIONED_ANCHOR_EXPLANATION.rule]: ACTION_BODY_WRITE_UNPROVISIONED_ANCHOR_EXPLANATION,
  [FLOW_NODE_WRITE_UNKNOWN_FIELD_EXPLANATION.rule]: FLOW_NODE_WRITE_UNKNOWN_FIELD_EXPLANATION,
  [FLOW_NODE_WRITE_UNPROVISIONED_ANCHOR_EXPLANATION.rule]: FLOW_NODE_WRITE_UNPROVISIONED_ANCHOR_EXPLANATION,
  [FLOW_UPDATE_READONLY_FIELD_EXPLANATION.rule]: FLOW_UPDATE_READONLY_FIELD_EXPLANATION,
  [FLOW_UPDATE_READONLY_WHEN_FIELD_EXPLANATION.rule]: FLOW_UPDATE_READONLY_WHEN_FIELD_EXPLANATION,
  [FLOW_UPDATE_SUMMARY_FIELD_EXPLANATION.rule]: FLOW_UPDATE_SUMMARY_FIELD_EXPLANATION,
  [HOOK_API_UPDATE_READONLY_FIELD_EXPLANATION.rule]: HOOK_API_UPDATE_READONLY_FIELD_EXPLANATION,
  [HOOK_API_UPDATE_READONLY_WHEN_FIELD_EXPLANATION.rule]: HOOK_API_UPDATE_READONLY_WHEN_FIELD_EXPLANATION,
  [ACTION_API_UPDATE_READONLY_WHEN_FIELD_EXPLANATION.rule]: ACTION_API_UPDATE_READONLY_WHEN_FIELD_EXPLANATION,
  [RLS_PREDICATE_UNPARSEABLE_EXPLANATION.rule]: RLS_PREDICATE_UNPARSEABLE_EXPLANATION,
  [RLS_PREDICATE_OVER_BUDGET_EXPLANATION.rule]: RLS_PREDICATE_OVER_BUDGET_EXPLANATION,
  [RLS_PREDICATE_UNENFORCEABLE_EXPLANATION.rule]: RLS_PREDICATE_UNENFORCEABLE_EXPLANATION,
  [RLS_PREDICATE_UNKNOWN_FIELD_EXPLANATION.rule]: RLS_PREDICATE_UNKNOWN_FIELD_EXPLANATION,
  [RLS_PREDICATE_UNKNOWN_USER_VARIABLE_EXPLANATION.rule]: RLS_PREDICATE_UNKNOWN_USER_VARIABLE_EXPLANATION,
  [RLS_PREDICATE_MEMBERSHIP_KEY_TARGET_EXPLANATION.rule]: RLS_PREDICATE_MEMBERSHIP_KEY_TARGET_EXPLANATION,
  [MEMBERSHIP_KEY_USER_FIELD_INVALID_EXPLANATION.rule]: MEMBERSHIP_KEY_USER_FIELD_INVALID_EXPLANATION,
  [MEMBERSHIP_KEY_VALUE_FIELD_INVALID_EXPLANATION.rule]: MEMBERSHIP_KEY_VALUE_FIELD_INVALID_EXPLANATION,
  [MEMBERSHIP_KEY_DECLARED_TWICE_EXPLANATION.rule]: MEMBERSHIP_KEY_DECLARED_TWICE_EXPLANATION,
  [MEMBERSHIP_KEY_RESOLVER_COLLISION_EXPLANATION.rule]: MEMBERSHIP_KEY_RESOLVER_COLLISION_EXPLANATION,
  [SHARING_RULE_UNLOWERABLE_CONDITION_EXPLANATION.rule]: SHARING_RULE_UNLOWERABLE_CONDITION_EXPLANATION,
  [SHARING_RULE_RUNTIME_VARIABLE_CONDITION_EXPLANATION.rule]: SHARING_RULE_RUNTIME_VARIABLE_CONDITION_EXPLANATION,
  [SHARING_RULE_OBJECT_NOT_SHAREABLE_EXPLANATION.rule]: SHARING_RULE_OBJECT_NOT_SHAREABLE_EXPLANATION,
  [SHARING_RULE_OBJECT_CONTROLLED_BY_PARENT_EXPLANATION.rule]: SHARING_RULE_OBJECT_CONTROLLED_BY_PARENT_EXPLANATION,
  [FLOW_NODE_UNREACHABLE_EXPLANATION.rule]: FLOW_NODE_UNREACHABLE_EXPLANATION,
  [FLOW_START_NODE_MISSING_EXPLANATION.rule]: FLOW_START_NODE_MISSING_EXPLANATION,
  [FLOW_AFTER_SAVE_INLINE_RETRY_EXPLANATION.rule]: FLOW_AFTER_SAVE_INLINE_RETRY_EXPLANATION,
  [FLOW_TIME_RELATIVE_DESCRIPTOR_INVALID_EXPLANATION.rule]: FLOW_TIME_RELATIVE_DESCRIPTOR_INVALID_EXPLANATION,
  [FLOW_TIME_RELATIVE_DESCRIPTOR_UNROUTABLE_EXPLANATION.rule]: FLOW_TIME_RELATIVE_DESCRIPTOR_UNROUTABLE_EXPLANATION,
  [FLOW_TIME_RELATIVE_OBJECT_MISMATCH_EXPLANATION.rule]: FLOW_TIME_RELATIVE_OBJECT_MISMATCH_EXPLANATION,
  [FLOW_TRIGGER_UNROUTABLE_EXPLANATION.rule]: FLOW_TRIGGER_UNROUTABLE_EXPLANATION,
  [FLOW_TRIGGER_UNKNOWN_EVENT_EXPLANATION.rule]: FLOW_TRIGGER_UNKNOWN_EVENT_EXPLANATION,
  [FLOW_API_TRIGGER_SECRET_MISSING_EXPLANATION.rule]: FLOW_API_TRIGGER_SECRET_MISSING_EXPLANATION,
  [FLOW_API_TRIGGER_SIGNATURE_UNUSABLE_EXPLANATION.rule]: FLOW_API_TRIGGER_SIGNATURE_UNUSABLE_EXPLANATION,
  [FLOW_TRIGGER_UNKNOWN_OBJECT_EXPLANATION.rule]: FLOW_TRIGGER_UNKNOWN_OBJECT_EXPLANATION,
  [FLOW_INPUT_UNKNOWN_OBJECT_EXPLANATION.rule]: FLOW_INPUT_UNKNOWN_OBJECT_EXPLANATION,
  [VALIDATION_RULE_REGEX_UNCOMPILABLE_EXPLANATION.rule]: VALIDATION_RULE_REGEX_UNCOMPILABLE_EXPLANATION,
  [VALIDATION_RULE_JSON_SCHEMA_UNCOMPILABLE_EXPLANATION.rule]: VALIDATION_RULE_JSON_SCHEMA_UNCOMPILABLE_EXPLANATION,
  [VALIDATION_RULE_JSON_SCHEMA_UNKNOWN_FORMAT_EXPLANATION.rule]: VALIDATION_RULE_JSON_SCHEMA_UNKNOWN_FORMAT_EXPLANATION,
  [MEASURE_AGGREGATE_FIELD_TYPE_REFUSED_EXPLANATION.rule]: MEASURE_AGGREGATE_FIELD_TYPE_REFUSED_EXPLANATION,
  [DIMENSION_JSON_STORED_FIELD_REFUSED_EXPLANATION.rule]: DIMENSION_JSON_STORED_FIELD_REFUSED_EXPLANATION,
  [DIMENSION_VIRTUAL_FIELD_REFUSED_EXPLANATION.rule]: DIMENSION_VIRTUAL_FIELD_REFUSED_EXPLANATION,
  [MEASURE_DURATION_FIELD_TYPE_REFUSED_EXPLANATION.rule]: MEASURE_DURATION_FIELD_TYPE_REFUSED_EXPLANATION,
  [REACT_CHART_DRILLDOWN_INVALID_EXPLANATION.rule]: REACT_CHART_DRILLDOWN_INVALID_EXPLANATION,
  [REACT_CHART_AGGREGATE_INVALID_EXPLANATION.rule]: REACT_CHART_AGGREGATE_INVALID_EXPLANATION,
  [REACT_CHART_FIELD_UNPROVISIONED_EXPLANATION.rule]: REACT_CHART_FIELD_UNPROVISIONED_EXPLANATION,
  [REACT_BLOCK_NEEDS_RECORD_CONTEXT_EXPLANATION.rule]: REACT_BLOCK_NEEDS_RECORD_CONTEXT_EXPLANATION,
  [REACT_PAGE_SOURCE_UNPARSEABLE_EXPLANATION.rule]: REACT_PAGE_SOURCE_UNPARSEABLE_EXPLANATION,
  [SORT_FIELD_UNKNOWN_EXPLANATION.rule]: SORT_FIELD_UNKNOWN_EXPLANATION,
  [SORT_FIELD_UNSORTABLE_EXPLANATION.rule]: SORT_FIELD_UNSORTABLE_EXPLANATION,
  [SORT_FIELD_UNPROVISIONED_EXPLANATION.rule]: SORT_FIELD_UNPROVISIONED_EXPLANATION,
  [GRID_AGGREGATION_FIELD_TYPE_REFUSED_EXPLANATION.rule]: GRID_AGGREGATION_FIELD_TYPE_REFUSED_EXPLANATION,
  [SEARCHABLE_FIELD_UNKNOWN_EXPLANATION.rule]: SEARCHABLE_FIELD_UNKNOWN_EXPLANATION,
  [SEARCHABLE_FIELD_UNSEARCHABLE_EXPLANATION.rule]: SEARCHABLE_FIELD_UNSEARCHABLE_EXPLANATION,
  [SEARCHABLE_FIELD_UNPROVISIONED_EXPLANATION.rule]: SEARCHABLE_FIELD_UNPROVISIONED_EXPLANATION,
  [PREDICATE_PATH_UNRESOLVED_EXPLANATION.rule]: PREDICATE_PATH_UNRESOLVED_EXPLANATION,
  [PREDICATE_PATH_UNROOTED_EXPLANATION.rule]: PREDICATE_PATH_UNROOTED_EXPLANATION,
  [PREDICATE_RHS_PATH_SHAPED_EXPLANATION.rule]: PREDICATE_RHS_PATH_SHAPED_EXPLANATION,
  [ACTION_DISPATCH_CONTRACT_MISMATCH_EXPLANATION.rule]: ACTION_DISPATCH_CONTRACT_MISMATCH_EXPLANATION,
  [COMPONENT_TYPE_UNKNOWN_EXPLANATION.rule]: COMPONENT_TYPE_UNKNOWN_EXPLANATION,
  [COMPONENT_PROPS_INVALID_EXPLANATION.rule]: COMPONENT_PROPS_INVALID_EXPLANATION,
  [PRINT_PAGE_BLOCK_UNPRINTABLE_EXPLANATION.rule]: PRINT_PAGE_BLOCK_UNPRINTABLE_EXPLANATION,
  [PAGE_VARIABLE_NAME_DUPLICATE_EXPLANATION.rule]: PAGE_VARIABLE_NAME_DUPLICATE_EXPLANATION,
  [PAGE_VARIABLE_NAME_EMPTY_EXPLANATION.rule]: PAGE_VARIABLE_NAME_EMPTY_EXPLANATION,
  [PAGE_VARIABLE_DEFAULT_TYPE_EXPLANATION.rule]: PAGE_VARIABLE_DEFAULT_TYPE_EXPLANATION,
  [PAGE_VARIABLE_SOURCE_UNKNOWN_EXPLANATION.rule]: PAGE_VARIABLE_SOURCE_UNKNOWN_EXPLANATION,
  [FILTER_PRESET_COMPARAND_EXPLANATION.rule]: FILTER_PRESET_COMPARAND_EXPLANATION,
  [FILTER_TOKEN_UNKNOWN_EXPLANATION.rule]: FILTER_TOKEN_UNKNOWN_EXPLANATION,
  [APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY_EXPLANATION.rule]: APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY_EXPLANATION,
  [APPROVAL_APPROVER_NOT_MEMBERSHIP_TIER_EXPLANATION.rule]: APPROVAL_APPROVER_NOT_MEMBERSHIP_TIER_EXPLANATION,
  [APPROVAL_EXPRESSION_INVALID_EXPLANATION.rule]: APPROVAL_EXPRESSION_INVALID_EXPLANATION,
  [APPROVAL_EXPRESSION_NO_EMPTY_POLICY_EXPLANATION.rule]: APPROVAL_EXPRESSION_NO_EMPTY_POLICY_EXPLANATION,
  [TITLE_FORMAT_RETIRED_EXPLANATION.rule]: TITLE_FORMAT_RETIRED_EXPLANATION,
  [TITLE_UNRESOLVABLE_EXPLANATION.rule]: TITLE_UNRESOLVABLE_EXPLANATION,
  [RECORD_PAGE_HEADER_TITLE_DIFFERS_EXPLANATION.rule]: RECORD_PAGE_HEADER_TITLE_DIFFERS_EXPLANATION,
  [RECORD_PAGE_HEADER_ACTIONS_DIFFER_EXPLANATION.rule]: RECORD_PAGE_HEADER_ACTIONS_DIFFER_EXPLANATION,
  [UNIQUE_LEGACY_ORGANIZATION_COMPOSITE_EXPLANATION.rule]: UNIQUE_LEGACY_ORGANIZATION_COMPOSITE_EXPLANATION,
  [UNIQUE_UNSCOPED_DECLARED_INDEX_EXPLANATION.rule]: UNIQUE_UNSCOPED_DECLARED_INDEX_EXPLANATION,
  [UNIQUE_DOUBLE_DECLARATION_EXPLANATION.rule]: UNIQUE_DOUBLE_DECLARATION_EXPLANATION,
  [RELATIONSHIP_MASTER_DETAIL_REQUIRED_EXPLANATION.rule]: RELATIONSHIP_MASTER_DETAIL_REQUIRED_EXPLANATION,
  [ROLLUP_NON_NUMERIC_AGGREGAND_EXPLANATION.rule]: ROLLUP_NON_NUMERIC_AGGREGAND_EXPLANATION,
  [RELATIONSHIP_DELETE_BEHAVIOR_EXPLANATION.rule]: RELATIONSHIP_DELETE_BEHAVIOR_EXPLANATION,
  [FIELD_EMBEDDED_SUB_FIELDS_EXPLANATION.rule]: FIELD_EMBEDDED_SUB_FIELDS_EXPLANATION,
  [FIELD_MISSING_VALUE_DOMAIN_EXPLANATION.rule]: FIELD_MISSING_VALUE_DOMAIN_EXPLANATION,
  [FIELD_OPTION_COLOR_RENDERS_NEUTRAL_EXPLANATION.rule]: FIELD_OPTION_COLOR_RENDERS_NEUTRAL_EXPLANATION,
  [DEFAULT_AGENT_LEGACY_ALIAS_EXPLANATION.rule]: DEFAULT_AGENT_LEGACY_ALIAS_EXPLANATION,
  [DEFAULT_AGENT_OUTSIDE_ROSTER_EXPLANATION.rule]: DEFAULT_AGENT_OUTSIDE_ROSTER_EXPLANATION,
  [AGENT_AUTHORING_WITHDRAWN_EXPLANATION.rule]: AGENT_AUTHORING_WITHDRAWN_EXPLANATION,
  [VIEW_REF_NAV_VIEW_MISSING_EXPLANATION.rule]: VIEW_REF_NAV_VIEW_MISSING_EXPLANATION,
  [VIEW_KEY_COLLISION_EXPLANATION.rule]: VIEW_KEY_COLLISION_EXPLANATION,
  [CHART_MEASURE_UNKNOWN_EXPLANATION.rule]: CHART_MEASURE_UNKNOWN_EXPLANATION,
  [CHART_AXIS_NOT_SELECTED_EXPLANATION.rule]: CHART_AXIS_NOT_SELECTED_EXPLANATION,
  [DASHBOARD_ACTION_TARGET_UNDEFINED_EXPLANATION.rule]: DASHBOARD_ACTION_TARGET_UNDEFINED_EXPLANATION,
  [DASHBOARD_ACTION_ROUTE_UNRESOLVED_EXPLANATION.rule]: DASHBOARD_ACTION_ROUTE_UNRESOLVED_EXPLANATION,
  [FILTER_EMPTY_COMBINATOR_EXPLANATION.rule]: FILTER_EMPTY_COMBINATOR_EXPLANATION,
  [FILTER_EMPTY_NODE_EXPLANATION.rule]: FILTER_EMPTY_NODE_EXPLANATION,
  [LIST_VIEW_FIELD_UNKNOWN_EXPLANATION.rule]: LIST_VIEW_FIELD_UNKNOWN_EXPLANATION,
  [LIST_VIEW_FIELD_DOTTED_EXPLANATION.rule]: LIST_VIEW_FIELD_DOTTED_EXPLANATION,
  [LIST_VIEW_GROUP_ORDER_UNORDERABLE_EXPLANATION.rule]: LIST_VIEW_GROUP_ORDER_UNORDERABLE_EXPLANATION,
  [LIST_VIEW_GROUP_FIELD_UNGROUPABLE_EXPLANATION.rule]: LIST_VIEW_GROUP_FIELD_UNGROUPABLE_EXPLANATION,
  [LIST_VIEW_SUMMARY_FIELD_TYPE_REFUSED_EXPLANATION.rule]: LIST_VIEW_SUMMARY_FIELD_TYPE_REFUSED_EXPLANATION,
  [LIST_VIEW_CHART_DATASET_FOREIGN_OBJECT_EXPLANATION.rule]: LIST_VIEW_CHART_DATASET_FOREIGN_OBJECT_EXPLANATION,
  [LIST_VIEW_KANBAN_LANE_UNKNOWN_EXPLANATION.rule]: LIST_VIEW_KANBAN_LANE_UNKNOWN_EXPLANATION,
  [LIST_VIEW_KANBAN_LANE_REPEATED_EXPLANATION.rule]: LIST_VIEW_KANBAN_LANE_REPEATED_EXPLANATION,
  [LIST_VIEW_OBJECT_OUTSIDE_CLOSURE_EXPLANATION.rule]: LIST_VIEW_OBJECT_OUTSIDE_CLOSURE_EXPLANATION,
  [LIST_VIEW_OBJECT_UNKNOWN_EXPLANATION.rule]: LIST_VIEW_OBJECT_UNKNOWN_EXPLANATION,
  [TRANSLATION_TARGET_UNKNOWN_EXPLANATION.rule]: TRANSLATION_TARGET_UNKNOWN_EXPLANATION,
  [TRANSLATION_OPTION_KEY_UNKNOWN_EXPLANATION.rule]: TRANSLATION_OPTION_KEY_UNKNOWN_EXPLANATION,
  [TRANSLATION_SECTION_NAME_MISSING_EXPLANATION.rule]: TRANSLATION_SECTION_NAME_MISSING_EXPLANATION,
  [NAV_OBJECT_UNGRANTED_EXPLANATION.rule]: NAV_OBJECT_UNGRANTED_EXPLANATION,
  [NAV_OBJECT_UNSERVABLE_EXPLANATION.rule]: NAV_OBJECT_UNSERVABLE_EXPLANATION,
  [NAV_TARGET_UNRESOLVED_EXPLANATION.rule]: NAV_TARGET_UNRESOLVED_EXPLANATION,
  [OBJECT_FIELD_REF_UNKNOWN_EXPLANATION.rule]: OBJECT_FIELD_REF_UNKNOWN_EXPLANATION,
  [RELATED_LIST_REF_UNKNOWN_EXPLANATION.rule]: RELATED_LIST_REF_UNKNOWN_EXPLANATION,
  [RELATED_LIST_GROUP_NOT_BODY_EXPLANATION.rule]: RELATED_LIST_GROUP_NOT_BODY_EXPLANATION,
  [RELATED_LIST_COLUMN_UNKNOWN_EXPLANATION.rule]: RELATED_LIST_COLUMN_UNKNOWN_EXPLANATION,
  [RELATED_LIST_ATTACHMENTS_OFF_EXPLANATION.rule]: RELATED_LIST_ATTACHMENTS_OFF_EXPLANATION,
  [RELATED_LIST_STREAM_PART_EXPLANATION.rule]: RELATED_LIST_STREAM_PART_EXPLANATION,
  [EXTENSION_PLACEMENT_NOT_APPLIED_EXPLANATION.rule]: EXTENSION_PLACEMENT_NOT_APPLIED_EXPLANATION,
  [EXTENSION_PLACEMENT_ANCHOR_MISSING_EXPLANATION.rule]: EXTENSION_PLACEMENT_ANCHOR_MISSING_EXPLANATION,
  [OBJECT_REFERENCE_UNKNOWN_EXPLANATION.rule]: OBJECT_REFERENCE_UNKNOWN_EXPLANATION,
  [OBJECT_REFERENCE_UNREGISTERED_PLATFORM_EXPLANATION.rule]: OBJECT_REFERENCE_UNREGISTERED_PLATFORM_EXPLANATION,
  [CAPABILITY_REFERENCE_UNKNOWN_EXPLANATION.rule]: CAPABILITY_REFERENCE_UNKNOWN_EXPLANATION,
  [LIST_VIEW_FILTERS_IN_VIEWS_MODE_EXPLANATION.rule]: LIST_VIEW_FILTERS_IN_VIEWS_MODE_EXPLANATION,
  [LIVENESS_LEDGER_UNREADABLE_EXPLANATION.rule]: LIVENESS_LEDGER_UNREADABLE_EXPLANATION,
  [PAGE_FIELD_UNKNOWN_EXPLANATION.rule]: PAGE_FIELD_UNKNOWN_EXPLANATION,
  [PAGE_SECTION_COUNT_NOT_MULTI_VALUE_EXPLANATION.rule]: PAGE_SECTION_COUNT_NOT_MULTI_VALUE_EXPLANATION,
  [PAGE_FIELD_UNPROVISIONED_EXPLANATION.rule]: PAGE_FIELD_UNPROVISIONED_EXPLANATION,
  [PAGE_SECTION_GROUP_UNKNOWN_EXPLANATION.rule]: PAGE_SECTION_GROUP_UNKNOWN_EXPLANATION,
  [FORM_SECTION_GROUP_UNKNOWN_EXPLANATION.rule]: FORM_SECTION_GROUP_UNKNOWN_EXPLANATION,
  [FORM_VIEW_INTERNAL_NOT_LOADED_EXPLANATION.rule]: FORM_VIEW_INTERNAL_NOT_LOADED_EXPLANATION,
  [FORM_PUBLIC_ADDRESS_TAKEN_EXPLANATION.rule]: FORM_PUBLIC_ADDRESS_TAKEN_EXPLANATION,
  [FORM_CONSUMER_LESS_EXPLANATION.rule]: FORM_CONSUMER_LESS_EXPLANATION,
  [FORM_OBJECT_OUTSIDE_CLOSURE_EXPLANATION.rule]: FORM_OBJECT_OUTSIDE_CLOSURE_EXPLANATION,
  [FORM_OBJECT_UNKNOWN_EXPLANATION.rule]: FORM_OBJECT_UNKNOWN_EXPLANATION,
  [FLOW_TEMPLATE_FIELD_UNPROVISIONED_EXPLANATION.rule]: FLOW_TEMPLATE_FIELD_UNPROVISIONED_EXPLANATION,
  [FLOW_TEMPLATE_LOOKUP_TRAVERSAL_EXPLANATION.rule]: FLOW_TEMPLATE_LOOKUP_TRAVERSAL_EXPLANATION,
  [FLOW_DOUBLE_BRACE_INTERPOLATION_EXPLANATION.rule]: FLOW_DOUBLE_BRACE_INTERPOLATION_EXPLANATION,
  [FLOW_BARE_DOLLAR_REFERENCE_EXPLANATION.rule]: FLOW_BARE_DOLLAR_REFERENCE_EXPLANATION,
  [FLOW_LOOP_BODY_UNCONTAINED_EXPLANATION.rule]: FLOW_LOOP_BODY_UNCONTAINED_EXPLANATION,
  [FLOW_TRY_CATCH_WITHOUT_CATCH_EXPLANATION.rule]: FLOW_TRY_CATCH_WITHOUT_CATCH_EXPLANATION,
  [FLOW_MULTI_WRITE_UNFILTERED_EXPLANATION.rule]: FLOW_MULTI_WRITE_UNFILTERED_EXPLANATION,
  [FLOW_MULTI_UPDATE_MOVES_STORED_INPUT_EXPLANATION.rule]: FLOW_MULTI_UPDATE_MOVES_STORED_INPUT_EXPLANATION,
  [FLOW_DECISION_INCLUSIVE_OVERLAP_EXPLANATION.rule]: FLOW_DECISION_INCLUSIVE_OVERLAP_EXPLANATION,
  [FLOW_APPROVAL_REVISE_TARGET_NOT_SERVICE_OWNED_EXPLANATION.rule]: FLOW_APPROVAL_REVISE_TARGET_NOT_SERVICE_OWNED_EXPLANATION,
  [FLOW_TIME_RELATIVE_ANTIPATTERN_EXPLANATION.rule]: FLOW_TIME_RELATIVE_ANTIPATTERN_EXPLANATION,
  [FLOW_DATE_EQUALITY_FILTER_EXPLANATION.rule]: FLOW_DATE_EQUALITY_FILTER_EXPLANATION,
  [FLOW_RUNAS_UNSCOPED_EXPLANATION.rule]: FLOW_RUNAS_UNSCOPED_EXPLANATION,
  [FLOW_DECISION_MODE_INVALID_EXPLANATION.rule]: FLOW_DECISION_MODE_INVALID_EXPLANATION,
  [FLOW_DECISION_UNCONDITIONAL_BRANCH_EXPLANATION.rule]: FLOW_DECISION_UNCONDITIONAL_BRANCH_EXPLANATION,
  [FLOW_ERROR_LABEL_NOT_FAULT_EXPLANATION.rule]: FLOW_ERROR_LABEL_NOT_FAULT_EXPLANATION,
  [FLOW_BRANCH_LABEL_UNMATCHED_EXPLANATION.rule]: FLOW_BRANCH_LABEL_UNMATCHED_EXPLANATION,
  [ACTION_NAME_UNDEFINED_EXPLANATION.rule]: ACTION_NAME_UNDEFINED_EXPLANATION,
  [MAPPING_TARGET_FIELD_UNKNOWN_EXPLANATION.rule]: MAPPING_TARGET_FIELD_UNKNOWN_EXPLANATION,
  [MAPPING_CONNECTOR_SOURCE_UNKNOWN_EXPLANATION.rule]: MAPPING_CONNECTOR_SOURCE_UNKNOWN_EXPLANATION,
  [VIEW_CONTAINER_SHAPE_EXPLANATION.rule]: VIEW_CONTAINER_SHAPE_EXPLANATION,
  [PAGE_SOURCE_CLASSNAME_TAILWIND_EXPLANATION.rule]: PAGE_SOURCE_CLASSNAME_TAILWIND_EXPLANATION,
  [PAGE_VISUALIZATION_WITHOUT_BINDING_EXPLANATION.rule]: PAGE_VISUALIZATION_WITHOUT_BINDING_EXPLANATION,
  [FLOW_CREDENTIAL_LITERAL_EXPLANATION.rule]: FLOW_CREDENTIAL_LITERAL_EXPLANATION,
  [CONNECTOR_CREDENTIAL_LITERAL_EXPLANATION.rule]: CONNECTOR_CREDENTIAL_LITERAL_EXPLANATION,
  [AI_SKILL_SURFACE_MISMATCH_EXPLANATION.rule]: AI_SKILL_SURFACE_MISMATCH_EXPLANATION,
  [AI_SKILL_TOOL_UNRESOLVED_EXPLANATION.rule]: AI_SKILL_TOOL_UNRESOLVED_EXPLANATION,
  [MANAGED_API_METHOD_UNAFFORDABLE_EXPLANATION.rule]: MANAGED_API_METHOD_UNAFFORDABLE_EXPLANATION,
  [ORG_AXIS_PERMISSION_INHERITANCE_EXPLANATION.rule]: ORG_AXIS_PERMISSION_INHERITANCE_EXPLANATION,
  [ORG_AXIS_CROSS_ORG_BU_GRANT_EXPLANATION.rule]: ORG_AXIS_CROSS_ORG_BU_GRANT_EXPLANATION,
  [PERMISSION_RETIRED_LIFECYCLE_RESIDUE_EXPLANATION.rule]: PERMISSION_RETIRED_LIFECYCLE_RESIDUE_EXPLANATION,
  [AI_CONTEXT_OBJECT_UNKNOWN_EXPLANATION.rule]: AI_CONTEXT_OBJECT_UNKNOWN_EXPLANATION,
  [AI_CONTEXT_FIELD_UNKNOWN_EXPLANATION.rule]: AI_CONTEXT_FIELD_UNKNOWN_EXPLANATION,
  [AI_CONTEXT_FIELD_UNPROVISIONED_EXPLANATION.rule]: AI_CONTEXT_FIELD_UNPROVISIONED_EXPLANATION,
  [AI_CONTEXT_RELATED_LINK_UNKNOWN_EXPLANATION.rule]: AI_CONTEXT_RELATED_LINK_UNKNOWN_EXPLANATION,
  [AI_CONTEXT_BODY_NOT_LONG_TEXT_EXPLANATION.rule]: AI_CONTEXT_BODY_NOT_LONG_TEXT_EXPLANATION,
  [AI_CONTEXT_SORT_FIELD_UNSORTABLE_EXPLANATION.rule]: AI_CONTEXT_SORT_FIELD_UNSORTABLE_EXPLANATION,
  [KNOWLEDGE_SOURCE_OBJECT_UNKNOWN_EXPLANATION.rule]: KNOWLEDGE_SOURCE_OBJECT_UNKNOWN_EXPLANATION,
  [KNOWLEDGE_SOURCE_FIELD_UNKNOWN_EXPLANATION.rule]: KNOWLEDGE_SOURCE_FIELD_UNKNOWN_EXPLANATION,
  [KNOWLEDGE_SOURCE_OBJECT_NOT_SEARCHABLE_EXPLANATION.rule]: KNOWLEDGE_SOURCE_OBJECT_NOT_SEARCHABLE_EXPLANATION,
  [KNOWLEDGE_SOURCE_SYSTEM_OBJECT_NOT_AI_READABLE_EXPLANATION.rule]: KNOWLEDGE_SOURCE_SYSTEM_OBJECT_NOT_AI_READABLE_EXPLANATION,
  [KNOWLEDGE_SOURCE_FIELD_NEVER_INDEXED_EXPLANATION.rule]: KNOWLEDGE_SOURCE_FIELD_NEVER_INDEXED_EXPLANATION,
  [KNOWLEDGE_SOURCE_DOCUMENT_BY_NOT_PARENT_LINK_EXPLANATION.rule]: KNOWLEDGE_SOURCE_DOCUMENT_BY_NOT_PARENT_LINK_EXPLANATION,
  [ASSIGNMENT_RULE_USER_TARGET_EXPLANATION.rule]: ASSIGNMENT_RULE_USER_TARGET_EXPLANATION,
  [ASSIGNMENT_RULE_QUEUE_UNSTAFFED_EXPLANATION.rule]: ASSIGNMENT_RULE_QUEUE_UNSTAFFED_EXPLANATION,
  [SEED_VALUE_OUTSIDE_STATE_MACHINE_EXPLANATION.rule]: SEED_VALUE_OUTSIDE_STATE_MACHINE_EXPLANATION,
  [SEMANTIC_ROLE_FIELD_UNPROVISIONED_EXPLANATION.rule]: SEMANTIC_ROLE_FIELD_UNPROVISIONED_EXPLANATION,
  [ACTION_NO_PLACEMENT_EXPLANATION.rule]: ACTION_NO_PLACEMENT_EXPLANATION,
  [UNCONSUMED_WIDGET_OPTION_EXPLANATION.rule]: UNCONSUMED_WIDGET_OPTION_EXPLANATION,
  [HOOK_BODY_NOT_LOWERABLE_EXPLANATION.rule]: HOOK_BODY_NOT_LOWERABLE_EXPLANATION,
  [HOOK_BODY_BUNDLED_FALLBACK_EXPLANATION.rule]: HOOK_BODY_BUNDLED_FALLBACK_EXPLANATION,
  [HOOK_BODY_UNPARSEABLE_EXPLANATION.rule]: HOOK_BODY_UNPARSEABLE_EXPLANATION,
  [HOOK_BODY_EXTRACTION_FAILED_EXPLANATION.rule]: HOOK_BODY_EXTRACTION_FAILED_EXPLANATION,
  [DOCS_UNCOLLECTED_DIRECTORY_EXPLANATION.rule]: DOCS_UNCOLLECTED_DIRECTORY_EXPLANATION,
  [DOCS_DUPLICATE_NAME_EXPLANATION.rule]: DOCS_DUPLICATE_NAME_EXPLANATION,
  [DOCS_NAV_TARGET_EXPLANATION.rule]: DOCS_NAV_TARGET_EXPLANATION,
  [DOCS_FRONTMATTER_TAGS_EXPLANATION.rule]: DOCS_FRONTMATTER_TAGS_EXPLANATION,
  [PICKLIST_REFERENCE_UNVERIFIED_EXPLANATION.rule]: PICKLIST_REFERENCE_UNVERIFIED_EXPLANATION,
  [REPORT_DATE_RANGE_DIMENSION_UNKNOWN_EXPLANATION.rule]: REPORT_DATE_RANGE_DIMENSION_UNKNOWN_EXPLANATION,
  [REPORT_DATE_RANGE_DIMENSION_NOT_DATE_EXPLANATION.rule]: REPORT_DATE_RANGE_DIMENSION_NOT_DATE_EXPLANATION,
  [REPORT_DATE_RANGE_DIMENSION_AMBIGUOUS_EXPLANATION.rule]: REPORT_DATE_RANGE_DIMENSION_AMBIGUOUS_EXPLANATION,
  [REPORT_DATE_RANGE_DIMENSION_NONE_EXPLANATION.rule]: REPORT_DATE_RANGE_DIMENSION_NONE_EXPLANATION,
  [REPORT_FILTER_FIELD_UNKNOWN_EXPLANATION.rule]: REPORT_FILTER_FIELD_UNKNOWN_EXPLANATION,
  [NAMESPACE_NO_CUSTOMIZATION_PAIR_EXPLANATION.rule]: NAMESPACE_NO_CUSTOMIZATION_PAIR_EXPLANATION,
  [FLOW_REGION_SHAPE_INVALID_EXPLANATION.rule]: FLOW_REGION_SHAPE_INVALID_EXPLANATION,
  [STORED_EXPRESSION_CROSS_RECORD_INPUT_EXPLANATION.rule]: STORED_EXPRESSION_CROSS_RECORD_INPUT_EXPLANATION,
  [STORED_EXPRESSION_VOLATILE_INPUT_EXPLANATION.rule]: STORED_EXPRESSION_VOLATILE_INPUT_EXPLANATION,
  [FIELD_LABEL_DUPLICATE_EXPLANATION.rule]: FIELD_LABEL_DUPLICATE_EXPLANATION,
  [TRANSFER_CASCADE_PARENT_WITHOUT_CHANGE_OWNER_EXPLANATION.rule]: TRANSFER_CASCADE_PARENT_WITHOUT_CHANGE_OWNER_EXPLANATION,
  [TRANSFER_CASCADE_EXTENSION_CHILD_INELIGIBLE_EXPLANATION.rule]: TRANSFER_CASCADE_EXTENSION_CHILD_INELIGIBLE_EXPLANATION,
  [TRANSFER_CASCADE_CHILD_UPDATE_UNEXPOSED_EXPLANATION.rule]: TRANSFER_CASCADE_CHILD_UPDATE_UNEXPOSED_EXPLANATION,
  [FLOW_NODE_TYPE_NO_EXECUTOR_EXPLANATION.rule]: FLOW_NODE_TYPE_NO_EXECUTOR_EXPLANATION,
  [FLOW_APPROVAL_DECISION_UNROUTED_EXPLANATION.rule]: FLOW_APPROVAL_DECISION_UNROUTED_EXPLANATION,
  [FLOW_HTTP_TIMEOUT_MISSING_EXPLANATION.rule]: FLOW_HTTP_TIMEOUT_MISSING_EXPLANATION,
  [FLOW_TRIGGER_OBJECT_MISSING_EXPLANATION.rule]: FLOW_TRIGGER_OBJECT_MISSING_EXPLANATION,
  [FLOW_CONDITION_OPTION_LABEL_EXPLANATION.rule]: FLOW_CONDITION_OPTION_LABEL_EXPLANATION,
  [FLOW_TIME_RELATIVE_SHADOWED_EXPLANATION.rule]: FLOW_TIME_RELATIVE_SHADOWED_EXPLANATION,
  [FLOW_TIME_RELATIVE_KEY_MISPLACED_EXPLANATION.rule]: FLOW_TIME_RELATIVE_KEY_MISPLACED_EXPLANATION,
  [FLOW_TIME_RELATIVE_DATE_FIELD_INVALID_EXPLANATION.rule]: FLOW_TIME_RELATIVE_DATE_FIELD_INVALID_EXPLANATION,
  [FLOW_SCHEDULE_TIMEZONE_MISSING_EXPLANATION.rule]: FLOW_SCHEDULE_TIMEZONE_MISSING_EXPLANATION,
  [FLOW_SUBFLOW_UNKNOWN_EXPLANATION.rule]: FLOW_SUBFLOW_UNKNOWN_EXPLANATION,
  [FLOW_NODE_WRITE_UNKNOWN_OPTION_EXPLANATION.rule]: FLOW_NODE_WRITE_UNKNOWN_OPTION_EXPLANATION,
  [FLOW_NODE_WRITE_DATE_HELPER_TEXT_EXPLANATION.rule]: FLOW_NODE_WRITE_DATE_HELPER_TEXT_EXPLANATION,
  [FLOW_CREATE_UPDATE_PAIR_EXPLANATION.rule]: FLOW_CREATE_UPDATE_PAIR_EXPLANATION,
  [STATE_MACHINE_NO_INITIAL_STATES_EXPLANATION.rule]: STATE_MACHINE_NO_INITIAL_STATES_EXPLANATION,
  [ACTION_NO_OBJECT_BINDING_EXPLANATION.rule]: ACTION_NO_OBJECT_BINDING_EXPLANATION,
  [SECURITY_CROSS_SET_FIELD_REOPEN_EXPLANATION.rule]: SECURITY_CROSS_SET_FIELD_REOPEN_EXPLANATION,
});

/** The explanation for `rule`, or `undefined` when the rule has none. Exact id match. */
export function explainRule(rule: string): RuleExplanation | undefined {
  return Object.prototype.hasOwnProperty.call(RULE_EXPLANATIONS, rule) ? RULE_EXPLANATIONS[rule] : undefined;
}
