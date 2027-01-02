// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The reference-integrity suite — one entry point for the rules that answer
 * "does this name resolve to anything?" (issue #3583, assessment §5 D5).
 *
 * ## Why this exists
 *
 * These rules were wired **by hand** into each CLI entry point that runs them.
 * `os validate`, `os lint` and `os compile` each grew their own import list and
 * their own call site, so landing a rule meant remembering three places — and
 * the assessment's §2.2 already named the resulting drift as the enemy: the
 * same stack, checked by a different rule subset depending on which command
 * the author happened to run.
 *
 * The suite makes the next rule's wiring a ONE-LINE edit here, and makes the
 * question "which rules run on this path?" answerable by reading one list.
 *
 * ## What belongs in it
 *
 * A rule belongs here when it resolves a NAME written in metadata against the
 * things a stack actually declares — objects, actions, fields, measures,
 * permissions, translation keys. That is the family the HotCRM audit found
 * shipping broken: every instance parsed, validated, and failed silently at
 * runtime because nothing checked that the name pointed at anything.
 *
 * `validateFlowTemplatePaths` is a member for exactly that reason: a
 * `{record.<field>}` token is a field name written in metadata, resolved
 * against the bound object's declared fields. It was wired by hand into
 * `os validate` alone — the drift this suite exists to end — so `os lint` and
 * `os compile` accepted a flow the runtime refuses. Its findings carry BOTH
 * severities (see that module: a filter-position miss gates, every other
 * position advises), which is why the suite's contract is severity-agnostic.
 *
 * `validateSearchableFields` is a member on the same reading, one layer in: an
 * ADR-0061 `searchableFields` entry is a field name written in metadata,
 * resolved against the object's own declared fields. It gates (`error`) because
 * the engine's tolerance for a stale entry — silently filtering it out — either
 * narrows the searched set below what the object declares or, once every entry
 * is stale, falls through to the auto-default and searches a set the author
 * never wrote. See that module for why the other field-existence rules stay
 * advisory and this one does not.
 *
 * `validateSortableFields` is the same reading one axis over (#9257): a list
 * view's `sort` names a field, resolved against the object's declared fields.
 * It gates for a stronger reason than its search sibling — the engine has no
 * tolerance to describe here. An unknown sort name is refused at the REST
 * ingress (`assertSortFieldsExist`, #6994) and a `formula` one by the engine
 * itself (`assertOrderByIsMaterializable`, #7095), both `400 INVALID_SORT`; and
 * because a view's declared sort is its FIRST fetch, the refusal is the whole
 * view failing to load, every time, from an authoring typo made long before.
 *
 * `validateListViewFieldRefs` completes that pair (#14107): the two members
 * above judge ONE list-view axis each (`sort`, `searchableFields`), and every
 * OTHER field-naming position on the same record — `columns`, filter keys,
 * `grouping`, `rowColor`, `userFilters`, `filterableFields`, `hiddenFields`,
 * `fieldOrder`, and every binding inside the kanban / calendar / gantt /
 * timeline / gallery / map / tree blocks — was resolved by nothing at all. It
 * carries BOTH severities, like `validateFlowTemplatePaths`: a position whose
 * miss empties or mis-selects the view's data gates, one whose miss drops a
 * decoration advises.
 *
 * `validatePageVisualizationBindings` is the charter's question with the
 * resolution target one level up (#14073): an interface page's
 * `appearance.allowedVisualizations` entry names a RENDERER, and
 * `InterfacePageConfigSchema` carries no per-visualization binding key for the
 * author to fill in — so the binding is either derived from the source
 * object's declared fields (objectui's own `InterfaceListPage` derivation,
 * mirrored) or supplied by the list view the page names through `sourceView`.
 * An entry that resolves to neither renders NOTHING: leading the whitelist it
 * becomes the forced view type and every visitor gets the renderer's
 * "configuration required" refusal screen (`error`); anywhere else it is
 * dropped from the switcher without a word (`warning`). Both severities, like
 * the two members above, and the same three skips.
 *
 * Rules that check SHAPE rather than reference (view containers, responsive
 * styles, seed replay safety, seed state machines, seed/security posture) stay
 * out — they answer a different question and have their own call sites.
 *
 * ## The runtime-publish axis (#9313)
 *
 * The suite is one `AUTHORING_RULES` entry, and the runtime publish gate
 * dispatches that entry by the written item's type (`runtimeTypes` on the
 * entry: `flow` since #4463 P1, `view` since #9313). Which MEMBERS judge a
 * given per-write snapshot is the suite's own, finer axis —
 * `ReferenceIntegrityRule.runtimeTypes`, default `['flow']` — because the
 * snapshot deliberately carries only the measured context collections
 * (objects / permissions / books / datasets, and [#32666] on an object write
 * the written package's flows and hooks, which only a member declaring
 * `subjects` sees, on the gate's separate subject pass), and a member resolving against
 * any other collection would read every reference into it as dead. The CLI
 * commands ignore the axis entirely: a whole-stack run is always the full
 * suite.
 *
 * ## Known remaining asymmetry
 *
 * `os doctor` runs only `validateWidgetBindings` and is NOT converted here: it
 * is an environment health check (node version, config presence, circular
 * lookups), not an authoring gate, so adopting the suite there is a product
 * decision about what `doctor` is for — not a wiring cleanup. It is named here
 * so the gap stays visible instead of being rediscovered.
 */

import { validateFormObjectBindings } from './validate-form-items.js';
import { validateObjectReferences } from './validate-object-references.js';
import { validateSearchableFields } from './validate-searchable-fields.js';
import { validateSortableFields } from './validate-sortable-fields.js';
import { validateListViewFieldRefs } from './validate-list-view-field-refs.js';
import { validateObjectFieldRefs } from './validate-object-field-refs.js';
import { validateRelatedListRefs } from './validate-related-list-refs.js';
import { validateExtensionPlacement } from './validate-extension-placement.js';
import { validateActionNameRefs } from './validate-action-name-refs.js';
import { validateRowTableActionRefs } from './validate-row-table-action-refs.js';
import { validateActionDispatchContract } from './validate-action-dispatch-contract.js';
import { validatePageFieldBindings } from './validate-page-field-bindings.js';
import { validatePageObjectBindings } from './validate-page-object-bindings.js';
import { validatePageVisualizationBindings } from './validate-page-visualization-bindings.js';
import { validateChartBindings } from './validate-chart-bindings.js';
import type { DatasetReadRefusal } from './validate-widget-bindings.js';
import { validateReportDateRange } from './validate-report-date-range.js';
import { validateReportUserFilters } from './validate-report-user-filters.js';
import { validateReportRuntimeFilters } from './validate-report-runtime-filter.js';
import { validateDatasetReferences } from './validate-dataset-references.js';
import { validateMappingTargetFields } from './validate-mapping-target-fields.js';
import { validateMappingUpsertKeys } from './validate-mapping-upsert-key.js';
import { validateMappingConnectorSources } from './validate-mapping-connector-source.js';
import { validateNavAccess } from './validate-nav-access.js';
import { validateCallerWriteUngranted } from './validate-caller-write-ungranted.js';
import { validateDeciderWriteUngranted } from './validate-decider-write-ungranted.js';
import { validateNavTargetRefs } from './validate-nav-target-refs.js';
import { validateNavObjectServability } from './validate-nav-object-servability.js';
import { validateTranslationReferences } from './validate-translation-references.js';
import { validateTranslatableSections } from './validate-translatable-sections.js';
import { validateFlowTemplatePaths } from './validate-flow-template-paths.js';
import { validateAiSurfaceAffinity } from './validate-ai-surface-affinity.js';
import { validateAiToolReferences } from './validate-ai-tool-references.js';
import { validateAiAgentAuthoring } from './validate-ai-agent-authoring.js';
import { validateHookBodyWrites } from './validate-hook-body-writes.js';
import { validateHookConditionTraversals } from './validate-hook-condition-traversals.js';
import { validateActionBodyWrites } from './validate-action-body-writes.js';
import { validateFlowNodeWrites } from './validate-flow-node-writes.js';
import { validateFlowReadSorts } from './validate-flow-read-sorts.js';
import { validateFlowCalledInputs } from './validate-flow-called-inputs.js';
import { validateNotifyEmailFieldRecipients } from './validate-notify-email-field-recipients.js';
import { validateReadonlyFlowWrites } from './validate-readonly-flow-writes.js';
import type { StoredObjectExtension } from './object-graph.js';
import { validateApprovalClosedStates } from './validate-approval-closed-states.js';
import { validateApprovalOutcomeNotice } from './validate-approval-outcome-notice.js';
import { validateReadonlyHookWrites } from './validate-readonly-hook-writes.js';
import { validateReadonlyActionWrites } from './validate-readonly-action-writes.js';
import { validateReactPageProps } from './validate-react-page-props.js';

export type ReferenceIntegritySeverity = 'error' | 'warning' | 'info';

/**
 * The shape every rule in the suite already returns. Declared here so callers
 * can hold one type instead of a six-way union.
 */
export interface ReferenceIntegrityFinding {
  /**
   * `error` = the reference is dead; `warning` = it may resolve elsewhere, or the miss is inert;
   * `info` = the target is out of this run's sight, so the reference was not checked. Fails no run.
   */
  severity: ReferenceIntegritySeverity;
  /** Diagnostic rule id (stable; used by allowlists and docs). */
  rule: string;
  /** Human-readable location. */
  where: string;
  /** Config path. */
  path: string;
  /** What is wrong. */
  message: string;
  /** How to fix it. */
  hint: string;
}

/** One member of the suite. `name` is the exported function's name — the id a wiring test can assert on. */
export interface ReferenceIntegrityRule {
  name: string;
  /**
   * [#9313] The runtime-publish per-write snapshot types this member judges.
   *
   * The suite is ONE entry in `AUTHORING_RULES`, and that entry's
   * `runtimeTypes` says which WRITES dispatch the suite at the runtime publish
   * gate. This field is the finer axis the entry cannot express: which MEMBERS
   * are safe to judge that per-write snapshot. The two axes differ because the
   * snapshot is partial by design (`RuntimeStackContext` carries objects /
   * permissions / books / datasets — plus [#32666] the written package's flows
   * and hooks on an object write, judged only by the members declaring them in
   * {@link ReferenceIntegrityRule.subjects} — and nothing else): a member that resolves
   * against a collection the snapshot does not carry would not go quiet — it
   * would report every reference into that collection as dead. Measured on the
   * `view` widening: `validateActionNameRefs` resolves the action names in
   * `views[].list` / `views[].listViews.*` against `stack.actions`, which no
   * per-write snapshot carries, so crossing it with the suite would refuse a
   * legitimate CONTAINER view write for every stack-level action it names —
   * a false 422 on the only door a Studio tenant has (on a FLATTENED overlay
   * it has no rung, so the same crossing would be a silent no-op instead;
   * measured both ways, `runtime-gate.view-writes.test.ts`).
   *
   * ABSENT = `['flow']`, the surface the whole suite has run on since #4463 P1.
   * The default is deliberately the frozen historical surface, never "all":
   * widening a member onto another type is an explicit declaration here plus
   * its own false-positive measurement (#4716's budget), exactly the
   * discipline `runtimeTypes` gives registry entries. CLI commands ignore this
   * field entirely — all members always run there (see
   * {@link validateReferenceIntegrity}).
   */
  runtimeTypes?: readonly string[];
  /**
   * [#32666] The context collections this member judges as SUBJECTS — entries
   * the written item can break without touching them (`RuntimeStackContext.flows`
   * on an object or a permission-set write, `RuntimeStackContext.hooks` on an
   * object write). The runtime gate withholds those collections from its
   * ordinary pass and judges them in a separate subject pass, which runs only
   * the members declaring them (see {@link ReferenceIntegrityRunOptions.subjectPass}),
   * so no other rule of the door ever reads a carried subject. ABSENT = none.
   */
  subjects?: readonly string[];
  /**
   * `ctx` is the same {@link ReferenceIntegrityRunOptions} `validateReferenceIntegrity`
   * received — optional because most members read only `stack`; the two hook
   * write-set members (#16546) read `ctx.loweredHookRefs`.
   */
  run: (stack: Record<string, unknown>, ctx?: ReferenceIntegrityRunOptions) => ReferenceIntegrityFinding[];
}

/** The runtime snapshot types a member judges when it declares none. */
const DEFAULT_MEMBER_RUNTIME_TYPES: readonly string[] = ['flow'];

/**
 * Every reference-integrity rule, in the order their findings are reported.
 *
 * ADDING A RULE: append it here and it runs on `validate`, `lint` and
 * `compile` at once. Do not re-wire the commands. It joins the runtime
 * publish gate on the DEFAULT member surface (`flow` snapshots only, #9313) —
 * widening it to another write type is a `runtimeTypes` declaration on the
 * member plus that type's own false-positive measurement, never automatic.
 */
export const REFERENCE_INTEGRITY_RULES: readonly ReferenceIntegrityRule[] = [
  // [#19143] `dataset` joins the frozen `['flow']` default on this member, for
  // ONE rung: `datasets[].object`, the dataset's base object (#14105). That
  // rung lives here rather than beside the dataset field checks precisely
  // because the reference is an object NAME and needs this rule's curated
  // `PLATFORM_PROVIDED_OBJECT_NAMES` ladder — the platform's own
  // `system.datasets.ts` declares five datasets over `sys_*` objects, three of
  // which live in packages a narrower stack cannot see, and a local
  // "not in this stack ⇒ error" check would report all five. The ladder is
  // exactly what makes the crossing safe: it resolves against `stack.objects`,
  // which every per-write snapshot carries, so there is no
  // missing-collection false-positive channel, and its other rungs (views,
  // pages, apps, nav) find no such collection on a dataset snapshot and
  // contribute nothing — rungs that are ABSENT, not rungs that read dead.
  // MEASURED before crossing, through the door's own shape (per-write snapshot,
  // evaluated differentially as `runtime-gate.ts` does), over every dataset
  // shipped in this monorepo: 11 datasets (platform-objects 5 over `sys_*`,
  // showcase 4, crm 1, todo 1) against 52 platform objects plus each app's own
  // — 0 findings, precision 1.0. The zero is a fact about the corpus AND the
  // door: `rulesRun` read 2 on every one, and the same harness's synthetic
  // probe is refused (`runtime-gate.dataset-writes.test.ts` makes it permanent).
  //
  // [#27827] It reads `packageScope` the way `validateListViewFieldRefs` below
  // does: under a stated closure the snapshot's `objects` are that closure, so
  // a base object missing from it is outside what the package declared it may
  // reference, and the `object-reference-unknown` fix line is the closure
  // prescription the flow and view doors print (declare the dependency,
  // ADR-0141 D1). Absent — the CLI, or a write that names no package — the
  // rule prints the hint it always did. The verdict and severity do not move.
  //
  // [#35143] `action` joins: the member now resolves the object a standalone
  // action (`objectName`) is bound to, and the action write is the door that
  // binding arrives through (Studio, REST `/meta`, an MCP/AI author). Safe for
  // the reason above: the binding resolves against `stack.objects`, which every
  // per-write snapshot carries, and the member's other rungs find no such
  // collection on an action snapshot. A flow node's `config.objectName` rides
  // the `flow` door the member already gates. `seed` does not join: the save
  // door already refuses a seed over an object nothing resolves (#34864), with
  // a draft of the object in the same package accepted and the publish
  // promotion and restore doors left to the load, which a snapshot of served
  // objects cannot reproduce. A seed dataset's `object` is judged on the CLI.
  //
  // [#46695] `object_extension` joins, for the written entry's own fields: a
  // lookup, master-detail or roll-up it adds must point at an object the
  // deployment holds. The gate states the names of the whole collection, so an
  // object outside the package's closure is not mistaken for a missing one.
  // `object` still does not join: an unmanaged install saves the objects of a
  // package one at a time, and two of them may point at each other.
  {
    name: 'validateObjectReferences',
    runtimeTypes: ['flow', 'dataset', 'action', 'object_extension', 'object'],
    // [#35143] `wholeCollection` as the list-view member states it (#24668):
    // a gated write that names no package is judged against everything the
    // host serves, so the flow-node site refuses there; the CLI advises.
    run: (stack, ctx) =>
      validateObjectReferences(stack, {
        ...(ctx?.packageScope
          ? { packageScope: ctx.packageScope }
          : ctx?.runtimeWriteType !== undefined
            ? { wholeCollection: true }
            : {}),
        ...(ctx?.runtimeWriteType === 'object_extension'
          ? {
              extensionWrite: {
                ...(ctx.deploymentObjectNames !== undefined ? { deploymentObjectNames: ctx.deploymentObjectNames } : {}),
                ...(ctx.undeclaredFieldTargets !== undefined ? { undeclaredTargets: ctx.undeclaredFieldTargets } : {}),
                ...(ctx.liveObjectExtension !== undefined ? { live: ctx.liveObjectExtension } : {}),
              },
            }
          : {}),
        // [#46730] An object write: its own fields' targets, and no other site.
        ...(ctx?.runtimeWriteType === 'object' && ctx.writtenObject !== undefined
          ? {
              objectWrite: {
                ...ctx.writtenObject,
                ...(ctx.deploymentObjectNames !== undefined ? { deploymentObjectNames: ctx.deploymentObjectNames } : {}),
                ...(ctx.undeclaredFieldTargets !== undefined ? { undeclaredTargets: ctx.undeclaredFieldTargets } : {}),
              },
            }
          : {}),
      }),
  },
  // [#9313] `runtimeTypes` gains `view` on this member and its sort sibling:
  // both judge a LIST VIEW's field references, and a standalone list view is
  // written through `PUT /api/v1/meta/view` — the only door a Studio tenant or
  // an MCP/AI author has. Their walks read the flattened overlay shape that
  // door carries (see each rule's `views[]` self rung), and they resolve only
  // against `stack.objects`, which the per-write snapshot DOES carry — so the
  // crossing has no missing-collection false-positive channel. Measured over
  // the shipped view corpus before crossing (0 refusals; population in the
  // #9313 PR).
  // [#15495] `object` joins the two above — the SAME member, the surface it
  // was already reading. Its first rung walks `objects[].searchableFields`
  // (the canonical set, ADR-0061) and `objects[].listViews.*.searchableFields`
  // (each narrowing of it), and both live on the OBJECT — the artifact
  // Studio's app builder actually mints. #15254 crossed the suite ENTRY onto
  // the object write door for its object-level sibling; this member's own
  // declaration is what makes it judge the snapshot that arrives there, and
  // without it the door read an object's `searchableFields` with nothing at
  // all, exactly the asymmetry that card closed one key over.
  //
  // Safe for the #9313 reason, unchanged by the new type: this member resolves
  // only against `stack.objects`, the one collection every per-write snapshot
  // carries, so it has no missing-collection false-positive channel. Its
  // `views[]` rungs simply find no `stack.views` on an object snapshot and
  // contribute nothing — a rung that is absent, not a rung that reads dead.
  //
  // MEASURED before crossing, on the shipped object corpus, through the door's
  // own shape (`RuntimeStackContext`, per-write, `stack.objects` only,
  // evaluated differentially as `runtime-gate.ts` does): 116 objects — every
  // `*.object.ts` under `packages/` and `examples/` (platform-objects 48,
  // showcase 24, plugins 19, services 12, crm 6, metadata-core 5, todo 1,
  // qa 1) — carrying 5 `searchableFields` entries across the object and
  // list-view sets. 0 findings, so 0 false positives: precision 1.0. The zero
  // is a fact about the corpus AND the rule: the same sweep's synthetic probe
  // (one entry naming a field the object does not have) is refused with
  // `searchable-field-unknown` at `error`, and the door controls in
  // `runtime-gate.object-writes.test.ts` are that probe made permanent.
  { name: 'validateSearchableFields', runtimeTypes: ['flow', 'view', 'object'], run: validateSearchableFields },
  // [#9257] The same reading, one axis over: a list view's `sort` is a field
  // name written in metadata, resolved against the object's declared fields. It
  // gates (`error`) because the runtime does not tolerate a bad one at all —
  // `assertSortFieldsExist` (#6994) and `assertOrderByIsMaterializable` (#7095)
  // both answer `400 INVALID_SORT` — and a view's sort is its FIRST fetch, so
  // the refusal is the whole view, on every load, traced to nothing.
  //
  // [#30023] `page` joins: since the projection's `author-declared` verdict
  // the member also walks every stored PAGE sort (element `dataSource.sort`, a
  // block's own `sort`, `interfaceConfig.sort`, `record.sort`) and judges it
  // by the sortability projection. [#30093] It also asks each page sort
  // existence (`page-field-unknown`, `error`) and provenance
  // (`page-field-unprovisioned`, `warning`), which `validatePageFieldBindings`
  // does not read, so the page door refuses an unknown page sort field too.
  // It resolves only against
  // `stack.objects`, which the per-write page snapshot carries, so it has no
  // missing-collection false-positive channel — the #9313 reason, one write
  // type over.
  //
  // [#30095] `object` joins, on the #15254 note's terms (below, at
  // `validateObjectFieldRefs`) and its own measurement. Its first rung walks
  // `objects[].listViews.*.sort`, a list view that lives on the OBJECT, the
  // artifact Studio's app builder mints; before this the object door read that
  // sort with nothing, so an object whose list view sorts by a field it
  // declares `sortable: false` (or a `formula`, or a name it does not have)
  // saved green and that list view answered `400 INVALID_SORT` on every load,
  // while `os validate` refused the same body. Its two list-view siblings
  // crossed in #15495; this member was held back for its own adjudication (the
  // note at `validateListViewFieldRefs` says so), and this is it.
  //
  // Safe for the #9313 reason, unchanged by the new type: it resolves only
  // against `stack.objects`, the collection every per-write snapshot carries,
  // so there is no missing-collection false-positive channel. Its `views[]`
  // and `pages[]` rungs find no such collection on an object snapshot and
  // contribute nothing — rungs that are ABSENT, not rungs that read dead.
  //
  // ⚠️ A REFUSAL narrowing, like #15254's: an object republished with a list
  // view sort the list door refuses is now refused (422) rather than stored.
  // The gate's differential keeps it honest in the one direction that matters
  // (#4463 D4): a STORED sibling already in violation is never charged to this
  // write. MEASURED before crossing, on the shipped object corpus, through the
  // door's own shape (`runRuntimeAuthoringRules`, type `object`, the other
  // objects as context): 127 objects, every `*.object.ts` under `packages/`
  // and `examples/`, 45 of them carrying 102 built-in list views with 113 sort
  // keys — 0 findings, precision 1.0. The zero is a fact about the corpus AND
  // the rule: the same sweep's synthetic probe (a list view sorting by a
  // `sortable: false` field) is refused with `sort-field-unsortable` at
  // `error`, and the door controls in `runtime-gate.object-writes.test.ts`
  // are that probe made permanent.
  { name: 'validateSortableFields', runtimeTypes: ['flow', 'view', 'page', 'object'], run: validateSortableFields },
  // [#14107] The REST of the same list view's field surface. The two members
  // above own `sort` and `searchableFields`; every OTHER field-naming position
  // on a list view — `columns`, filter keys, `grouping`, `rowColor`,
  // `userFilters`, `filterableFields`, `hiddenFields`, `fieldOrder` and every
  // binding inside the kanban / calendar / gantt / timeline / gallery / map /
  // tree blocks — was resolved by nothing, on both `os validate` and `os
  // build`. Placed directly after its two siblings because the three walk the
  // identical rungs (an object's `listViews`, a `defineView` aggregate's
  // `list` / `listViews`, and the two standalone `views[]` shapes the
  // `PUT /api/v1/meta/view` door carries), so a rung added to one is read
  // against the other two.
  //
  // `runtimeTypes` gains `view` for exactly the #9313 reason its two siblings
  // did, and the reason is a property of the SNAPSHOT rather than a
  // convenience: this member resolves only against `stack.objects`, which the
  // per-write snapshot does carry, so it has no missing-collection
  // false-positive channel. The standalone list view a Studio tenant or an
  // MCP/AI author writes goes through that door and no CLI, so a
  // build-time-only rule would never reach the author who made the typo.
  // [#15495] `object` joins it for the same reason and on the same evidence as
  // its search sibling above: the FIRST rung this member walks is an object's
  // built-in `listViews`, and an object is what the click path authors. The
  // three siblings walk identical rungs by construction (the note above this
  // member says so), so crossing the field axes without this one would have
  // left the object door judging a list view's search set and not its columns.
  //
  // Same missing-collection argument, and it is this member's own reason for
  // crossing onto `view` restated one surface in: it resolves only against
  // `stack.objects`. MEASURED over the same 116-object corpus and the same
  // per-write differential: 105 built-in list views on 40 objects, 666
  // field-naming positions judged (`columns`, filter keys, `grouping`,
  // `rowColor`, `userFilters`, `filterableFields`, `hiddenFields`,
  // `fieldOrder` and the kanban / calendar / gantt / timeline / gallery / map
  // / tree bindings), 0 findings — precision 1.0 — against a synthetic probe
  // column that IS refused (`list-view-field-unknown`, `error`).
  //
  // `validateSortableFields`, the third sibling, is deliberately NOT crossed
  // here: it measured equally clean (0 findings over the same corpus) but its
  // crossing is its own adjudication with its own non-vacuity control, and
  // this card was scoped to the two axes its title names.
  // [#30095] That adjudication is made: see the member's own note above.
  //
  // [#24563] A member that reads `packageScope` (#27827: so does
  // `validateObjectReferences` above, for its fix line only). Under a package
  // closure the snapshot's `objects` are that closure (ruling #9612), so a
  // binding missing from it is outside what the package declared it may
  // reference, or nowhere at all — and the member's skip 1 used to read that as
  // "another package's object" and judge nothing. It now refuses the binding
  // instead (`list-view-object-outside-closure`, `error`: the verdict the
  // dataset door gives an out-of-closure base object under the same closure,
  // and [#24669] the one the flow door gives an out-of-closure trigger object,
  // from its own rule outside this suite). The
  // missing-collection argument above is unchanged: the binding is judged
  // against `stack.objects`, the collection every per-write snapshot carries,
  // and the gate states the scope only when it narrowed that collection.
  //
  // [#24668] And the other half of that sentence: a runtime write with NO
  // closure in force is judged against the whole collection the host serves
  // (`RuntimeStackContext.objects`: registry plus stored rows, unnarrowed), so
  // a binding missing from it exists nowhere, and the member refuses it
  // (`list-view-object-unknown`, `error`) — stated as `wholeCollection`.
  // `runtimeWriteType` is the signal because the gate sets it on every gated
  // write and the CLI commands never do, and `packageScope` is absent exactly
  // when the gate narrowed nothing (one predicate, `packageScopeInForce`). The
  // CLI keeps skip 1: its stack is one app, and an unresolved binding there
  // may be a dependency package's object.
  {
    name: 'validateListViewFieldRefs',
    runtimeTypes: ['flow', 'view', 'object'],
    run: (stack, ctx) =>
      validateListViewFieldRefs(
        stack,
        ctx?.packageScope
          ? { packageScope: ctx.packageScope }
          : ctx?.runtimeWriteType !== undefined
            ? { wholeCollection: true }
            : undefined,
      ),
  },
  // [ADR-0159 D2] A `form`'s `object`, judged where a list view's is: under
  // the stated closure, or against the whole collection of a runtime write.
  {
    name: 'validateFormObjectBindings',
    runtimeTypes: ['flow', 'form'],
    run: (stack, ctx) =>
      validateFormObjectBindings(
        stack,
        ctx?.packageScope
          ? { packageScope: ctx.packageScope }
          : ctx?.runtimeWriteType !== undefined
            ? { wholeCollection: true }
            : undefined,
      ),
  },
  // [#15254] The same question, one surface IN: the field-name lists the
  // OBJECT itself carries (`highlightFields`, `publicSharing.redactFields`),
  // which the three list-view members above do not walk because they are not
  // on a list view. Placed directly after them because it completes the same
  // sweep — every field name an object or its built-in views write down.
  //
  // `runtimeTypes` is `['flow', 'object']` — the FIRST member of this suite to
  // name `object`, and `flow` for the floor the suite keeps. [#15495] It is no
  // longer the only one: the two field-existence members above now name it as
  // well, each on its own corpus measurement, so `object` is a surface with a
  // roster rather than a single crossing (pinned by name in
  // `runtime-gate.object-writes.test.ts`).
  //
  // It names `object` because that is the point of the member: Studio's app
  // builder mints no `view` items at all, so the list-view members have
  // nothing to inspect on the only artifacts the click path authors. What it
  // authors is the OBJECT. The crossing carries the #9313 property that makes
  // it safe — this member resolves only against `stack.objects`, the
  // collection the per-write snapshot does carry, so it has no
  // missing-collection false-positive channel. [#20432] Most of its names
  // resolve against the object's OWN field map, but the picker keys a lookup
  // field carries (`lookupColumns`, `lookupFilters[].field`, the filter half
  // of `dependsOn`) address the REFERENCED object: that object is judged when
  // the snapshot's `objects` carries it, and an object it does not carry is
  // `unknowable` — never a miss — so the channel stays closed.
  //
  // It names `flow` because EVERY member of this suite does — the #4463 P1
  // surface is the floor the member axis was never meant to narrow, and
  // `runtime-gate.view-writes.test.ts` pins it as an invariant over the whole
  // roster rather than a preference per member. Worth being plain about what
  // it buys here: on a flow snapshot the objects are CONTEXT, present in the
  // baseline and the candidate alike, so anything this member could raise
  // there cancels in the gate's differential (#4463 D4 — a stored object
  // already in violation is never charged to someone else's write). So it
  // adds a pass, not a verdict. That is the right trade against being the
  // first member to leave the floor.
  //
  // It does NOT name `view`, and that IS an argued omission: the `crossed`
  // list in that same test is written out precisely so each view crossing is
  // argued, and this member judges no list view. A view write cannot change
  // an object's own field-name lists.
  { name: 'validateObjectFieldRefs', runtimeTypes: ['flow', 'object'], run: validateObjectFieldRefs },
  // [#27069] The same object, one question across: the names it gives its
  // related lists (`relatedLists[i]`, `fieldGroups[i].relatedList`) must match
  // an inbound lookup / master_detail field of a child. `defineStack` refuses
  // a miss on the CLI; this member is the object door's copy of that verdict,
  // because the door runs no `defineStack` and the object parse cannot judge a
  // cross-object name.
  //
  // `object` for that reason, `flow` for the floor. It resolves only against
  // `stack.objects` (and `objectExtensions`), the collection every per-write
  // snapshot carries, so a child the snapshot holds is judged on its fields.
  // A child it does NOT hold is refused only on the whole collection (the
  // #24668 reading `validateListViewFieldRefs` takes, same predicate): under a
  // package closure a downstream child that points in is outside the closure
  // by construction, and on the CLI `defineStack` judges it with the
  // artifact's scope. MEASURED over the shipped object corpus: the two keys
  // are new and no shipped object declares either, so 0 findings; the door
  // controls in `runtime-gate.object-writes.test.ts` are the lit probe.
  // [#27478] The same member refuses a field group naming a relationship that
  // is not a body table (`related-list-group-not-body`), on the same children;
  // a write of the child that turns a placed body table into a side card is
  // refused too, the finding being new on the stored parent. Same census: 0.
  // `object_extension` too: an extension's placing groups (`fieldGroups`,
  // `place[].group`, the `.custom` arrangement Studio's layout editor writes)
  // are judged with the extended object as parent. The written entry is the
  // sole member of the snapshot's `objectExtensions` (its own stack key), and
  // the children resolve against `objects`, which every snapshot carries, so
  // no context collection is added; a finding on the written entry is never
  // cancelled by the baseline, which carries no entry. `extensionWrite` keeps
  // a stored object's own finding, whose sentence the written entry's fields
  // can respell, off the write (the option's docblock).
  {
    name: 'validateRelatedListRefs',
    runtimeTypes: ['flow', 'object', 'object_extension'],
    run: (stack, ctx) => {
      const options = {
        ...(ctx?.runtimeWriteType !== undefined && !ctx?.packageScope ? { wholeCollection: true } : {}),
        ...(ctx?.runtimeWriteType === 'object_extension' ? { extensionWrite: true } : {}),
      };
      return validateRelatedListRefs(stack, Object.keys(options).length > 0 ? options : undefined);
    },
  },
  // [#35901] The same object's tabs and groups, one question on: where an
  // object extension's `place` will not land as written (the object declares
  // no tab list or groups, or an anchor it does not have). Warnings only: the
  // registry merge still places the item, and the boot log names it too.
  // Default `runtimeTypes`: it reads `objectExtensions`, which a per-write
  // object snapshot does not carry.
  { name: 'validateExtensionPlacement', run: validateExtensionPlacement },
  { name: 'validateActionNameRefs', run: validateActionNameRefs },
  // [#41401] One name-bound surface the member above does not walk: the object
  // action a `row-table` row action runs (`rowActions[].action`), resolved
  // against the object the entry names. Same rule id, own member, because it
  // reads `stack.objects` ALONE: that is the collection every per-write snapshot
  // carries, so `page` can join the `flow` floor without the missing-collection
  // channel that keeps `validateActionNameRefs` off the door.
  //
  // The door reading is a `warning` (`ctx.runtimeWriteType`, as
  // `validateTranslationReferences` reads it below), never a 422: a batch
  // publish, a package copy or an import writes a page while the standalone
  // action it names can still be waiting in the same batch, on no served object.
  {
    name: 'validateRowTableActionRefs',
    runtimeTypes: ['flow', 'page'],
    run: (stack, ctx) =>
      validateRowTableActionRefs(stack, ctx?.runtimeWriteType !== undefined ? { runtimeWriteType: ctx.runtimeWriteType } : undefined),
  },
  // [#17319] The same action name, one question on: `validateActionNameRefs`
  // asks whether the name a list view's selection bar writes resolves to an
  // action at all; this member asks whether the WIRING it resolves through
  // matches the dispatch contract that action declares its body was written
  // for. Placed directly after it so the two report together — a dead name
  // first, then a live name delivered the wrong input shape.
  //
  // NO `runtimeTypes`, i.e. the frozen `flow` default, and for the same reason
  // the member above it takes the default: it resolves against `stack.actions`,
  // which no per-write snapshot carries. The failure it would take on a `view`
  // crossing is the gentler one (this member returns early on an empty
  // declaration map, so it would go silent rather than refuse), but a member
  // that is structurally unable to judge the snapshot has no business being
  // dispatched on it.
  { name: 'validateActionDispatchContract', run: validateActionDispatchContract },
  // [#44030] `page` joins. A block's column or filter naming a field its object
  // lacks makes the server refuse the block's read (`400 INVALID_FIELD`), and
  // the page door said nothing: the page saved green and drew an error. The
  // member reads `stack.objects` alone, which the per-write page snapshot
  // carries, so it has no missing-collection channel, and an object outside the
  // snapshot stays unjudged. Its warnings (a name only the renderer looks up)
  // return as the save's advisories, those on `record:highlights` and
  // `record:details` included. Its two errors on a section heading's
  // `count.field` (`page-field-unknown`, `page-section-count-not-multi-value`)
  // are advisories there too, off `ctx.runtimeWriteType`: that section draws, so
  // only a page whose read breaks is refused. MEASURED before crossing, through the door's own
  // shape, on the pages this repository ships (69 pages, 466 components, 152
  // objects as context): 0 findings. The zero is the corpus', not a rule that
  // reads nothing: with every object's fields renamed the same sweep gives 467.
  {
    name: 'validatePageFieldBindings',
    runtimeTypes: ['flow', 'page'],
    run: (stack, ctx) =>
      validatePageFieldBindings(stack, ctx?.runtimeWriteType !== undefined ? { runtimeWriteType: ctx.runtimeWriteType } : undefined),
  },
  // [#44031] The object itself. The member above leaves a block alone when the
  // snapshot does not carry its object, so a page showing an object its package
  // never declared was stored unjudged. Same two statements of the snapshot as
  // `validateListViewFieldRefs` reads, and the same reason `page` is safe: it
  // resolves against `stack.objects` alone, which the page snapshot carries.
  // MEASURED before crossing, on the pages this repository and HotCRM ship (42
  // pages, 117 platform objects as context), written with and without their
  // package and through `os validate`'s two runs: 0 findings. With every object
  // renamed the same sweep gives 74.
  {
    name: 'validatePageObjectBindings',
    runtimeTypes: ['flow', 'page'],
    run: (stack, ctx) =>
      validatePageObjectBindings(
        stack,
        ctx?.packageScope
          ? {
              packageScope: ctx.packageScope,
              ...(ctx.deploymentObjectNames !== undefined ? { deploymentObjectNames: ctx.deploymentObjectNames } : {}),
            }
          : ctx?.runtimeWriteType !== undefined
            ? { wholeCollection: true }
            : undefined,
      ),
  },
  // [#14073] The same page, one question out. `validatePageFieldBindings`
  // above resolves the field NAMES an interface page writes; this member
  // resolves the BINDING behind each visualization the page whitelists —
  // `appearance.allowedVisualizations` names a renderer, and the page surface
  // has no key to bind it with, so the binding is either derived from the
  // source object's fields (objectui's `InterfaceListPage` derivation,
  // mirrored) or supplied by the view the page names through `sourceView`.
  // Squarely the charter's question with the resolution target one level up:
  // the whitelist entry is a name written in metadata whose binding must
  // resolve against what the stack declares (the object's fields, that view's
  // blocks) or it renders nothing.
  //
  // NO `runtimeTypes`, i.e. the frozen `flow` default, and deliberately: it
  // resolves against `stack.pages` and `stack.views`, neither of which the
  // per-write snapshot carries, so crossing it onto `view` writes would report
  // every page-door binding as unresolvable. Its page-typed sibling above
  // takes the default for the same reason.
  { name: 'validatePageVisualizationBindings', run: validatePageVisualizationBindings },
  // [#19542] `runtimeTypes` gains `report` under the ADR-0049 ruling. On a
  // report write this member is the subject-reader: it opens with
  // `recordsOf(stack.reports)` and resolves that report's own `dataset` /
  // `rows` / `columns` / `values` and its chart's axes against
  // `stack.datasets` — the one collection this resolution needs and the one
  // the per-write snapshot already carries (#7529), so it has no
  // missing-collection false-positive channel.
  //
  // [#26847] `view` and `object` join for the same reason. A list-view chart
  // (`views[].list` / `listViews`, the flattened overlay, the ViewItem
  // `config`, and an object's own `listViews`) binds `dataset` + `dimensions`
  // + `values` and resolves against `stack.datasets` ALONE — the collection
  // the snapshot carries — so the door refuses an unknown dataset
  // (`chart-dataset-unknown`), dimension or measure (`chart-dimension-unknown`
  // / `chart-measure-unknown`) the way `os validate` already does. The walk's
  // report, page and dashboard surfaces read collections a view or object
  // snapshot does not carry, so on those writes they find nothing: they are
  // empty there, never dangling. ⛔ Still NOT `dashboard` or `page`: on those
  // writes the surfaces the rule walks are the subject, and their sibling
  // rules own them.
  //
  // ⚠️ REFUSAL widenings, like #15254's and #19143's: a report, view or object
  // published with a dangling chart binding is now refused (422) rather than
  // stored silently. Each was MEASURED over the shipped corpus at the door's
  // own snapshot shape before crossing — `report`: 9 reports (showcase 4,
  // todo 5), 0 findings; `view` / `object`: every view and every object with
  // `listViews` in the four example apps and platform-objects, of which two
  // list views chart (showcase `task` and `project`), 0 findings. A lit
  // synthetic probe is refused at each door.
  {
    name: 'validateChartBindings',
    runtimeTypes: ['flow', 'report', 'view', 'object'],
    run: (stack, ctx) =>
      validateChartBindings(stack, ctx?.datasetReadRefusals ? { datasetReadRefusals: ctx.datasetReadRefusals } : {}),
  },
  // [#26548] The same report, one key on: `dateRange.dimension` resolved
  // against the bound dataset's `type: 'date'` dimensions (named, or the ONE
  // candidate when omitted). Directly after its sibling because the two read
  // the same `stack.reports` against the same `stack.datasets`, and this one
  // skips a dataset that resolves to nothing — the sibling's
  // `chart-dataset-unknown` reports that typo once.
  //
  // `report` joins the `['flow']` default for the sibling's reason, unchanged:
  // `stack.datasets` is the one collection it resolves into and the per-write
  // report snapshot carries it, so there is no missing-collection
  // false-positive channel. The publish door is the only door a Studio or
  // MCP/AI author has, and a window the renderer cannot apply should be
  // refused there, not stored. A refusal widening on a NEW key only: MEASURED
  // over the shipped report corpus (showcase 4, todo 5) before crossing — no
  // report declares `dateRange`, so 0 findings by construction, and the door
  // test's lit probes are refused (`runtime-gate.inert-type-writes.test.ts`).
  { name: 'validateReportDateRange', runtimeTypes: ['flow', 'report'], run: validateReportDateRange },
  // [#46446] The same report, the filters it gives its reader: each
  // `userFilters.dimensions` name resolved to a dimension of the bound dataset
  // and on to the type of the field it reads, which must point to records.
  //
  // `report` joins the `['flow']` default for its siblings' reason: the two
  // collections it resolves into, `stack.datasets` and `stack.objects`, are both
  // carried by the per-write report snapshot, and a field this snapshot cannot
  // type is skipped, so a partial snapshot manufactures no refusal. A refusal on
  // a NEW key only: the one shipped report that declares `userFilters` (the
  // showcase's `showcase_quantity_by_product`) has 0 findings, and the door
  // test's lit probes are refused
  // (`runtime-gate.inert-type-writes.test.ts`).
  { name: 'validateReportUserFilters', runtimeTypes: ['flow', 'report'], run: validateReportUserFilters },
  // [#29900] The same report, its `runtimeFilter` KEYS: each resolved on the
  // bound dataset's object graph by `judgeDatasetFilterKeys`, the judgement the
  // dashboard twin `widget-filter-field-unknown` runs on a widget's own
  // `filter` (a dimension name of the dataset is accepted too: the dataset door
  // binds a bare key through the cube's members first). Without it a report
  // whose filter names a field the object lacks published 200 and every reader
  // got "Dataset query failed", while the identical key on a widget was refused.
  //
  // `report` joins the `['flow']` default for its siblings' reason: the two
  // collections it resolves into, `stack.datasets` and `stack.objects`, are both
  // carried by the per-write report snapshot (`RuntimeStackContext`), and its
  // skips (a dataset that resolves to nothing, an object this snapshot does not
  // carry, one with no readable field map, a registry-injected column) keep a
  // partial snapshot from manufacturing a refusal. A refusal NARROWING: MEASURED
  // over the shipped report corpus before crossing (see the PR), with lit
  // probes refused at the door (`runtime-gate.inert-type-writes.test.ts`).
  { name: 'validateReportRuntimeFilters', runtimeTypes: ['flow', 'report'], run: validateReportRuntimeFilters },
  // [#14105] One level BELOW the two members above it. `validateChartBindings`
  // and `validateWidgetBindings` resolve a presentation's binding against the
  // dataset (#7529/#8902); this one resolves the DATASET's own references —
  // `include[]`, `dimensions[].field`, `measures[].field` and filter KEYS —
  // against the object graph. Placed here so the family reports top-down: a
  // board proven to point at a real dataset, then that dataset proven to point
  // at real columns. Its base-object sibling is `validateObjectReferences`
  // (rung ①, and the reason this member skips a dataset whose object does not
  // resolve rather than repeating the typo once per position).
  //
  // [#19143] `dataset` joins the frozen `['flow']` default, and this member is
  // the reason the card exists: the rule judges positions ON the dataset
  // document, its own module states the failure mode it prevents as a surface
  // that «renders successfully with empty or wrong numbers», and until the
  // `dataset` type was mapped at the gate a runtime dataset write dispatched
  // nothing at all. It resolves against `stack.objects` and `stack.datasets` —
  // both carried by a per-write snapshot — so the crossing has no
  // missing-collection false-positive channel, and its three documented skips
  // (an object this stack does not define, one with no readable field map, a
  // registry-injected system column) are what keep a partial snapshot from
  // manufacturing a refusal. Crossed TOGETHER with its base-object sibling
  // `validateObjectReferences` on #7220's reading, never one without the other.
  { name: 'validateDatasetReferences', runtimeTypes: ['flow', 'dataset'], run: validateDatasetReferences },
  // [#20150] An import mapping's `fieldMapping[].target`, resolved against its
  // `targetObject`'s fields — the charter's question on the one field-naming
  // surface a mapping carries. The verdict is the spec's
  // `unknownImportMappingTargets`, the same function the import door refuses
  // with, so this member and that door cannot disagree about a name. It gates:
  // the door refuses such a mapping before any row, so it imports nothing.
  //
  // NO `runtimeTypes`, i.e. the frozen `flow` default: it reads
  // `stack.mappings`, which no per-write snapshot carries, so on a flow
  // snapshot it finds no mapping and contributes nothing. Judging a `mapping`
  // write at the runtime publish gate would be its own crossing, with its own
  // measurement; at runtime the import door already refuses the mapping.
  { name: 'validateMappingTargetFields', run: validateMappingTargetFields },
  // [#45166] The same mapping's `upsertKey`, against the same fields and the
  // targets it writes. It gates, and judges no runtime write, for the reasons
  // above: the import door refuses such a key before any row.
  { name: 'validateMappingUpsertKeys', run: validateMappingUpsertKeys },
  // The mapping's other name: `connectorSource.connector`, resolved against the
  // `connectors[]` entries (this stack's and its sibling packages') whose
  // provider a pull reads through, rest or openapi. It advises: the connector
  // universe also holds other installed packages' and Studio-published
  // connectors, which no single package's lint sees (the reason
  // `validateAiToolReferences` below advises). NO `runtimeTypes`, for the reason
  // its sibling above gives: no per-write snapshot carries `stack.mappings`.
  { name: 'validateMappingConnectorSources', run: validateMappingConnectorSources },
  { name: 'validateNavAccess', run: validateNavAccess },
  // The access matrix's second join, after navigation: an action that writes
  // AS THE CALLER (`operation: 'update'`, or a `type: 'flow'` action whose
  // flow runs `runAs: 'user'`) on an object no set its invokers can hold
  // grants the verb on. Advisory, for the reason `validateNavAccess` is. NO
  // `runtimeTypes`, i.e. the frozen `flow` default: it reads `stack.actions`,
  // which no per-write snapshot carries, so on a flow snapshot it finds no
  // action and contributes nothing.
  { name: 'validateCallerWriteUngranted', run: validateCallerWriteUngranted },
  // The same join for the flows the member above leaves out: an approval flow
  // that runs as the person, whose submitter or approver holds no grant for a
  // record a step writes. Advisory for the same reason. A `flow` write judges
  // the written flow; a `permission` write judges the written package's live
  // flows, carried as subjects, because taking a right away from a set breaks a
  // flow nobody touches, and the differential charges it only with what it
  // adds. Both read `stack.positions`, which the host states on those two
  // writes (`runRuntimeAuthoringRules`' `servedPositions`); without it an
  // approver named by position is judged as one the metadata does not resolve.
  {
    name: 'validateDeciderWriteUngranted',
    runtimeTypes: ['flow', 'permission'],
    subjects: ['flows'],
    run: validateDeciderWriteUngranted,
  },
  // Nav targets that are NOT object names — page/report/dashboard. Restores the
  // coverage `defineStack`'s own cross-reference block switches off whenever the
  // stack declares none of that collection (`pageNames.size > 0 && …`), which is
  // exactly the state a stack is in when the target was never written.
  // `action` is deliberately absent (validateActionNameRefs owns it) and so is
  // `component` (an unregistered ref renders a named diagnostic, not silence).
  { name: 'validateNavTargetRefs', run: validateNavTargetRefs },
  // [#17063] `validateViewPageRefs` stood HERE — the `{ type: 'page', pageName }`
  // reference one surface over from the nav twin, on a `type: 'page'` list view.
  // It was retired with the mount it resolved (ADR-0049 enforce-or-remove,
  // maintainer ruling 2026-09-09 「撤」): a list view can no longer carry
  // `pageName` at all, so there is no reference left to resolve. It was the only
  // member whose `runtimeTypes` reached for `stack.pages`, and the live page
  // universe left `RuntimeStackContext` in the same change — the widening and
  // its retirement are one edit each, in the direction the runtime-gate docblock
  // describes. The nav twin (`validateNavTargetRefs`, above) is untouched.
  // [#7912] The THIRD question about a nav entry, after "does the target
  // resolve?" (above) and "is it granted?" (`validateNavAccess`): can the
  // destination serve at all? An object's own `enable` block can make its list
  // answer 404/405 for every persona, and no gate authorable on the entry
  // expresses that — which is how #7544's dead row survived review for a year.
  // The server now prunes such an entry from the `/meta` payload; the
  // maintainer ruling of 2026-08-12 makes THIS the mandatory companion, so the
  // prune is never silent to the author who wrote the row.
  { name: 'validateNavObjectServability', run: validateNavObjectServability },
  // [#38623] `runtimeTypes` gains `translation`: a translation item saved over
  // the metadata API (Studio, REST `/meta`, an MCP/AI author) was published
  // `valid` while `os validate` refused the same orphan key. At that door the
  // rule takes its save-door reading off `ctx.runtimeWriteType`, the signal
  // the members above read for `wholeCollection`: it
  // judges only the families the per-write snapshot carries — `objects.<name>`
  // (not under a package closure), its `fields` (with inline `options`),
  // `_validations`, `_milestones`, and `permissions.<name>` — and reports at
  // `warning`, so the finding is an advisory on the save answer and never a
  // 422. Every other family (apps and their navigation among them) resolves
  // into a collection no snapshot carries and is not judged at the door.
  // MEASURED before crossing on `examples/app-showcase`'s bundle at the door's
  // own snapshot: the unrestricted rule reports 85 orphans the whole stack does
  // not; the judged families report 0 of 287 keys, as on the whole stack.
  // The member hands its run context straight through: the rule reads
  // `runtimeWriteType` and `packageScope` off it (`TranslationReferenceOptions`).
  { name: 'validateTranslationReferences', runtimeTypes: ['flow', 'translation'], run: validateTranslationReferences },
  // The same family from the other end (#5417). Its sibling above asks "does
  // this bundle key resolve?"; this one asks "is there a key at all?" — a form
  // section authored with a `label` and no `name` renders a heading that
  // `_sections` (keyed by name) can never address, so neither the orphan check
  // nor the coverage walk can see it. A reference that cannot be written is
  // still a reference question, and warning-only on its own reading — NOT on
  // its sibling's any more: `translation-target-unknown` gates, because an
  // orphan key is a confident-looking grep hit for a surface that no longer
  // exists. Here the surface is real and present; only its heading stays in the
  // source locale, so nothing is misdescribed and nothing breaks.
  { name: 'validateTranslatableSections', run: validateTranslatableSections },
  { name: 'validateFlowTemplatePaths', run: validateFlowTemplatePaths },
  { name: 'validateAiSurfaceAffinity', run: validateAiSurfaceAffinity },
  // [#19542, #19527] NO `runtimeTypes`, i.e. the frozen `flow` default — and
  // `skill` stays outside the runtime publish door BY DESIGN: cross-item
  // reference resolution belongs to the whole-stack rule (ruling `5791822697`
  // on #19527, letter B). `ai-skill-tool-unresolved` is a verdict of
  // `os validate` / `os lint` / `os build` and the door NEVER emits it. The
  // governing text is ADR-0109 Decision §3: `skill.tools[]` reference
  // integrity is decided by THIS member over the WHOLE stack, at warning
  // severity, because a runtime plugin outside the registry stays statically
  // invisible and the runtime deliberately tolerates unresolved names.
  //
  // This member does read the written skill as its subject
  // (`recordsOf(stack.skills)`, findings pathed `skills[si].tools[ti]`), so on
  // paper it could cross. What rules it out is the UNIVERSE it resolves into.
  // `collectToolUniverse` unions `PLATFORM_PROVIDED_TOOL_NAMES` ∪
  // `stack.tools` ∪ the materialised action family from `stack.actions` and
  // every object's `actions`, and a skill offered over MCP (`mcpPrompt` not
  // `false`) also resolves `MCP_DOOR_TOOL_NAMES`, the door's own tools. A
  // per-write snapshot carries `objects` — so an
  // object-level `action_<name>` resolves — but NEITHER `tools` NOR `actions`,
  // and no snapshot can carry a tool a runtime plugin registers. So at this
  // door the member has no truthful `unresolved` verdict at all: only its
  // CLEAN answers are reliable.
  //
  // ⚠️ The reading, measured on the SHIPPED corpus rather than synthetically:
  // `app-showcase` declares exactly one AI-exposed action,
  // `showcase_portfolio_snapshot`, and it exists at stack level only (todo's
  // six are mirrored under `objects[].actions`, so those resolve; crm has
  // none). A skill naming `action_showcase_portfolio_snapshot` would be
  // advised `ai-skill-tool-unresolved` on the door's snapshot while the same
  // member over the whole showcase stack answers `[]`, and the advisory would
  // reach `SaveMetaItemResponseSchema.advisories`, which Studio renders. That
  // is the reason pin — the LIT case in
  // `runtime-gate.inert-type-writes.test.ts` — not a wait state.
  //
  // ⛔ Not a hold-out awaiting a wider snapshot. The ruling rejected carrying
  // `actions` / `tools` in `RuntimeStackContext` + `CONTEXT_STACK_KEYS`: that
  // costs an indexed read on EVERY gated write, the hot `object` / `flow`
  // doors included, and still leaves the plugin limb false — a narrower false
  // advisory, not a true one. `skill` has no `TYPE_TO_STACK_KEY` row either,
  // so the two absences are CONSISTENT and the gate dispatches nothing for it.
  // With no rule to run, `skill` is not a runtime-gated type under the wiring
  // guard's invariant (「every runtime-gated metadata type maps to a stack
  // key」), so that invariant asks no row of it; a row with no declaring rule
  // is the inert mapping-ahead-of-its-rules shape `runtime-gate.ts` refuses,
  // and inventing a rule to give the door something to run is refused by the
  // same ruling. `runtime-gate.inert-type-writes.test.ts` holds both absent.
  { name: 'validateAiToolReferences', run: validateAiToolReferences },
  { name: 'validateAiAgentAuthoring', run: validateAiAgentAuthoring },
  // Field names WRITTEN by an L2 hook body (`ctx.input.x = …`,
  // `ctx.api.object('y').update({ x })`), resolved against the target object's
  // declared fields — the write-side counterpart of validateFlowTemplatePaths'
  // read-side membership (#4271). Lazy: only a hook that actually carries a
  // `language:'js'` body loads the TypeScript parser.
  { name: 'validateHookBodyWrites', run: (stack, ctx) => validateHookBodyWrites(stack, ctx) },
  // The same check on the other surface that carries a `HookBodySchema` body:
  // action bodies, run by the same sandbox. Only the `ctx.api` write family
  // carries over — an action's `ctx.input` is its params bag, not a record
  // (see that module's ledger). Lazy on the same terms.
  //
  // The first member here to emit more than one rule id (`validateReactPageProps`
  // below is the other, and carries the most). Besides resolving `ctx.api`
  // writes against declared fields (`action-body-write-unknown-field`), it
  // reports a `ctx.record` write that can reach nothing
  // (`action-record-write-discarded`, #4345) — not a resolution question, so
  // by the charter above it does not belong in the suite. It rides along
  // anyway because it falls out of the SAME parse of the SAME source: a
  // separate member would parse every action body twice to say two things
  // about one walk, and hand-wiring it into the CLI instead is exactly the
  // drift this suite exists to end — which `validateReadonlyFlowWrites` was
  // the standing proof of, until it joined the suite below.
  { name: 'validateActionBodyWrites', run: validateActionBodyWrites },
  // The third surface that writes a record field set: a flow `update_record`
  // node's `config.fields`. Same question as the two rules above, but the map
  // is structural metadata rather than parsed JS, so a finding is a certainty
  // and gates (`error`) — see that module for why, and why the docs' long-
  // standing "prefer a flow node, it's checked" advice was the least true of
  // the three until it landed.
  { name: 'validateFlowNodeWrites', run: validateFlowNodeWrites },
  // The same node family's READ half: a `get_record` node's `sort` names
  // fields of the object it reads. The engine refuses a sort by a name the
  // object lacks, so the node fails on every run that reaches it: it gates.
  // The `flow` default covers the publish door.
  { name: 'validateFlowReadSorts', run: validateFlowReadSorts },
  // A record's id a `subflow` or `map` step hands on, against the object the
  // called flow names for that input. A warning; the `flow` default covers the
  // publish door.
  { name: 'validateFlowCalledInputs', run: validateFlowCalledInputs },
  // [ruling 6377731715, letter B] A `notify` node's email-field recipient,
  // `{ emailField }`, names a field of the triggering record whose address is
  // the recipient — resolved here against the trigger object's declared
  // fields, and refused unless it is `email`-typed. A literal name against a
  // literal object, so it gates; the `flow` default covers the publish door.
  { name: 'validateNotifyEmailFieldRecipients', run: validateNotifyEmailFieldRecipients },
  // The OTHER question about that same `config.fields` map: not "does this
  // field exist?" but "is it writable?" — a `runAs:'user'` update_record
  // writing a static-`readonly` field is stripped by the engine and the step
  // still reports success (#2948/#3425). It walks the identical map the rule
  // above walks, so the two splitting call sites was never defensible: hand-
  // wired into `validate` and `compile` only, it left `os lint` PASSING a flow
  // `os validate` refuses — and this one gates, so the divergence shipped a
  // build the other command would have stopped. Joining the suite is the whole
  // fix; the two hand-wired call sites are deleted with it (#4345 follow-up).
  //
  // [#32666] `runtimeTypes` gains `object`, as `validateObjectFieldRefs` above
  // has it, and for the reverse of the order the flow write judges: a live
  // `runAs:'user'` flow writes `status`, then the OBJECT makes `status`
  // readonly. The flow is untouched, so its own write never runs again, and
  // the object write was the one place left to say so. On an object write the
  // host carries the written package's live flows as judged subjects
  // (`RuntimeStackContext.flows`), and the gate's differential charges the
  // object write only with the findings it ADDS — a flow already broken on the
  // tenant sits in the stored universe and cancels. MEASURED over the shipped
  // corpus: 0 findings on any object write (the PR carries the census).
  // `flow` for the floor, unchanged. `subjects: ['flows']` is what lets it, and
  // only it, see the carried flows: the gate's subject pass runs the members
  // declaring a subject and nothing else.
  {
    name: 'validateReadonlyFlowWrites',
    runtimeTypes: ['flow', 'object'],
    subjects: ['flows'],
    run: validateReadonlyFlowWrites,
  },
  // [ADR-0162 D5, Execution item 7; #37766 N45, maintainer ruling 7253749311,
  // option D] An approval that could not show itself in progress on a field its
  // object closes on is refused at authoring, at every door, by the one judge
  // the approval's first request also asks (`@objectstack/metadata-core`,
  // `approval-opening.ts`). The same two writes as the member above, for the
  // same two reasons: a `flow` write judges the written flow against the live
  // objects; an `object` write that starts to close on an approval's field
  // judges the written package's live flows, carried as subjects, and the
  // differential charges it only with the gaps it adds.
  {
    name: 'validateApprovalClosedStates',
    runtimeTypes: ['flow', 'object'],
    subjects: ['flows'],
    run: validateApprovalClosedStates,
  },
  // [#45895] An approval step that leaves the outcome notice to its flow, where
  // no step behind that edge can tell anybody. Advisory. NO `runtimeTypes`,
  // i.e. the frozen `flow` default: it reads `stack.flows` alone, and no other
  // write changes what a flow sends.
  { name: 'validateApprovalOutcomeNotice', run: validateApprovalOutcomeNotice },
  // [#41954] The hook half of the reverse order `validateReadonlyFlowWrites`
  // judges: a live hook's `condition` reads `record.x.name`, then the OBJECT
  // makes `x` a reference. The hook is untouched, so its own write never runs
  // again, and every write that sets `x` aborts. On an object write the host
  // carries the written package's live hooks as judged subjects
  // (`RuntimeStackContext.hooks`). `object` alone, and only on the subject
  // pass: everywhere else (the CLI commands, a `hook` write)
  // `validateStackExpressions` reports the same finding on the same hooks.
  {
    name: 'validateHookConditionTraversals',
    runtimeTypes: ['object'],
    subjects: ['hooks'],
    run: validateHookConditionTraversals,
  },
  // [commit 36d287803] The SAME question as the member above, on the surface that had no
  // answer for it: a hook body's `ctx.api.object('x').update({ readonlyField })`.
  // A hook's `ctx.api` is a ScopedContext over the TRIGGERING operation's
  // context, so on a non-system trigger the engine strips the key and the call
  // still returns success — the flow rule's silent no-op, reached through JS
  // instead of through `config.fields`.
  //
  // It gates for the flow member's reason and NOT for its neighbour
  // `validateHookBodyWrites`': both halves of the judgement are declared in
  // THIS stack (the field's `readonly`, the body's literal `ctx.api` update),
  // so the finding does not depend on a package the build cannot see. What it
  // must never touch is the `ctx.input` stamp — a before-hook writing a
  // `readonly` field is CORRECT and widely used, because the strip drops only
  // caller-supplied values (#5591) — so the rule keys on the write CHANNEL,
  // and both directions are pinned in its tests.
  { name: 'validateReadonlyHookWrites', run: (stack, ctx) => validateReadonlyHookWrites(stack, ctx) },
  // [#13770] The THIRD write surface, and the one place the family's answer
  // differs. An action body's `ctx.api` is `createContext({ ...ec, isSystem:
  // true })` — elevated by design (#3914) — so the engine's STATIC readonly
  // strip, which runs only under `!opCtx.context?.isSystem`, is skipped and a
  // `readonly:true` write LANDS here. The conditional strip is not skipped
  // (`isSystem` is explicitly not an exemption for it, #9107 LOCK 2), so what
  // this member reports is exactly one shape: a `readonlyWhen` field written
  // through a literal `ctx.api` update, which silently does not land on records
  // whose predicate is TRUE. It advises rather than gates for the reason the
  // flow and hook siblings advise on the same shape — the outcome depends on
  // the ROW, not on anything this stack declares.
  //
  // `ctx.record` is excluded from its match set entirely, and that exclusion is
  // the rule's load-bearing decision rather than an omission: an action's
  // `ctx.record` is a dead snapshot the runtime never writes back, so no strip
  // is ever consulted and a readonly verdict there would be false on every
  // occurrence. `action-record-write-discarded` already owns that shape and
  // states its real reason.
  { name: 'validateReadonlyActionWrites', run: validateReadonlyActionWrites },
  // The `kind:'react'` page surface. Every prop a react block binds BY FIELD
  // NAME is resolved against the object it names (#4340) — `<ListView columns>`,
  // `<ObjectForm fields>`, `<Block type="element:…">` through the SAME
  // `COMPONENT_FIELD_SPECS` table `validatePageFieldBindings` walks one surface
  // over, plus `<ObjectChart>`'s aggregate/axes (#3701/#3729) and
  // `searchableFields` (#4329). Squarely the charter's question, on the surface
  // where it had no answer at all.
  //
  // It also carries `react-block-needs-record-context` (#4413) — a BINDING
  // question rather than a resolution one: the `record:*` family reads its
  // record from a record page's context, so on THIS surface the binding does
  // not exist at all and the props the contract published for it were read by
  // no renderer. This rule used to resolve those props' field names against
  // the object they named — lint standing guard over a binding that never ran.
  // It rejects the blocks now, out of the same parse.
  //
  // It was hand-wired into `os validate` ALONE, so `os lint` and `os compile`
  // accepted a react page whose every field binding was stale — including the
  // gating ones (a missing required binding, a filter position naming no field:
  // the predicate can never match and the list comes back empty). That is
  // `validateReadonlyFlowWrites`' divergence again, one surface over, and it is
  // the reason this entry exists rather than a fourth hand-wiring.
  //
  // Like `validateActionBodyWrites` above, it emits ids that are not resolution
  // questions — `react-prop-missing-required` and `react-prop-typo` are shape,
  // and by the charter belong outside. They ride along for the same reason: they
  // fall out of the SAME TypeScript parse of the SAME page source, and splitting
  // them into a second member would parse every react page twice to say two
  // things about one walk. Lazy on the same terms as the hook/action body rules
  // — only a page that is actually `kind:'react'` loads the compiler.
  { name: 'validateReactPageProps', run: validateReactPageProps },
];

/**
 * Options for {@link validateReferenceIntegrity}.
 *
 * Declared as the suite's own type rather than importing
 * `AuthoringRuleContext` from `authoring-rules.ts` — the suite predates the
 * registry and the registry imports the suite, so the dependency must keep
 * pointing that way. The registry's context is assignable to this shape by
 * construction (`runtimeWriteType` spells the same key on both).
 */
export interface ReferenceIntegrityRunOptions {
  /**
   * [#9313] The singular metadata type of the per-write snapshot being judged,
   * when the caller is the runtime publish gate. Set by `runtime-gate.ts` for
   * every gated write; ABSENT on the three CLI commands and every whole-stack
   * caller, which run all members unconditionally.
   */
  runtimeWriteType?: string;
  /**
   * [#32666] Set by the runtime gate on its SUBJECT pass only: run just the
   * members declaring a {@link ReferenceIntegrityRule.subjects} collection.
   * Spells the same key as `AuthoringRuleContext.subjectPass`.
   */
  subjectPass?: boolean;
  /**
   * [#16546] `hooks[*].handler` ref strings whose metadata `body` was minted
   * by `lowerCallables` from the author's inline `handler` function — spells
   * the same key as `AuthoringRuleContext.loweredHookRefs` (see this
   * interface's own header on why the two types stay separate). Read by
   * `validateReadonlyHookWrites` / `validateHookBodyWrites` to redirect their
   * `path` at the key the author actually wrote.
   */
  loweredHookRefs?: ReadonlySet<string>;
  /**
   * [#24563] The package closure the runtime publish gate narrowed
   * `stack.objects` to — spells the same key as
   * `AuthoringRuleContext.packageScope`. Present only when a closure was in
   * force; ABSENT on the CLI commands and on a write that names no package.
   * Read by `validateListViewFieldRefs`, `validatePageObjectBindings` and
   * `validateRelatedListRefs`, which read its absence beside a set
   * `runtimeWriteType` as the whole collection (#24668), and by `validateObjectReferences`, whose
   * `object-reference-unknown` fix line names the dependency declaration
   * under it (#27827).
   */
  packageScope?: { readonly packageId: string; readonly dependencies: readonly string[] };
  /**
   * [#44031] On a page, object extension or object write, every object name the
   * deployment holds; spells the same key as
   * `AuthoringRuleContext.deploymentObjectNames`. Read by
   * `validatePageObjectBindings` and, for the fields the write carries
   * (#46695, #46730), by `validateObjectReferences`.
   */
  deploymentObjectNames?: ReadonlySet<string>;
  /**
   * [#46731] On those two writes, the objects a field may not point at, each
   * with the package that defines it; spells the same key as
   * `AuthoringRuleContext.undeclaredFieldTargets`.
   */
  undeclaredFieldTargets?: ReadonlyMap<string, string>;
  /**
   * [#48246] The datasets the written item newly binds and its reader is
   * refused; spells the same key as `AuthoringRuleContext.datasetReadRefusals`.
   * Read by `validateChartBindings`.
   */
  datasetReadRefusals?: ReadonlyMap<string, DatasetReadRefusal>;
  /**
   * [#46695] On an object extension write, the extension that is live today;
   * spells the same key as `AuthoringRuleContext.liveObjectExtension`. Read by
   * `validateObjectReferences`.
   */
  liveObjectExtension?: StoredObjectExtension;
  /**
   * [#46730] On an object write, the object written and what is live in its
   * place; spells the same key as `AuthoringRuleContext.writtenObject`. Read
   * by `validateObjectReferences`.
   */
  writtenObject?: { readonly name: string; readonly live?: { readonly fields?: unknown } };
}

/**
 * Run every reference-integrity rule over a stack. Returns the concatenated
 * findings (empty = clean). Pure: no I/O, safe on both the schema-parsed stack
 * and the raw/normalized config the `lint` path carries.
 *
 * [#9313] When `options.runtimeWriteType` is set — the runtime publish gate
 * judging one write's snapshot — only the members declaring that type run
 * (see {@link ReferenceIntegrityRule.runtimeTypes}). Whole-stack callers pass
 * no options and keep the full suite, byte-identically.
 */
export function validateReferenceIntegrity(
  stack: Record<string, unknown>,
  options?: ReferenceIntegrityRunOptions,
): ReferenceIntegrityFinding[] {
  const findings: ReferenceIntegrityFinding[] = [];
  const writeType = options?.runtimeWriteType;
  for (const rule of REFERENCE_INTEGRITY_RULES) {
    if (writeType !== undefined
      && !(rule.runtimeTypes ?? DEFAULT_MEMBER_RUNTIME_TYPES).includes(writeType)) continue;
    // [#32666] The subject pass judges the carried subjects and nothing else.
    if (options?.subjectPass === true && !(rule.subjects && rule.subjects.length > 0)) continue;
    findings.push(...rule.run(stack, options));
  }
  return findings;
}
