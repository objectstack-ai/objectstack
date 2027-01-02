// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { ConformanceRow } from '@objectstack/verify';
//
// ADR-0058 D7 — Expression Surface Conformance ledger.
//
// The durable encoding of the ADR-0058 audit: ONE classification per expression-
// holding declaration across the spec. Every surface is in exactly one honest
// state, names its evaluator/compiler site, declares its fail-policy (ADR-0058
// D5), and — for the security-critical COMPILE surfaces — references a proof.
//
// `mode` is a property of the surface (ADR-0058 D6): RLS `using`/`check` and the
// sharing `condition` are COMPILE (pushdown via the canonical
// @objectstack/formula compiler); everything else is INTERPRET (per-record, via
// the celEngine). There is NO silent fallback from compile to interpret.
//
// The companion test (`expression-conformance.test.ts`) RE-DISCOVERS every
// expression-declaring field in `packages/spec/src` (plus the RLS
// `using`/`check` string predicates) and asserts each is `covers`-ed by exactly
// one row. A NEW expression surface that nobody classified — the #1887 class of
// "declared-but-unwired predicate" — breaks the build. Discovery is by SCHEMA
// NAME (`EXPRESSION_INPUT_SCHEMAS` in that file), so a slot narrowed onto its
// own schema must register that schema there or it drops out of the scan.
//
// That promise covers all three dialects only as of #15027. The roster listed
// `ExpressionInputSchema` and `SettingsVisibilityInputSchema` and nothing else,
// so the 12 positions typed `CronExpressionInputSchema` /
// `TemplateExpressionInputSchema` could never match — this ledger reported a
// complete classification while carrying zero `cron` and zero `template` rows.
// The claim above was FALSE for two whole dialects, and read as true, which is
// the failure a ratchet is supposed to make impossible.
//
// Since #17630 the name no longer has to be at the HEAD of the declaration. It
// used to: a roster schema mounted anywhere but immediately after `field:` was
// invisible, INCLUDING with its name literally on the line, and this ledger
// reported a complete classification over five such positions (three union
// members, two behind one file-local alias const). Discovery now matches a
// roster name by IDENTITY anywhere on a line, attributes it to the `field:` it
// mounts, and resolves file-local aliases. THREE limits survive, and they are
// worth knowing before trusting a green run:
//
//   1. A slot typed with a schema nobody registered AND that is not a
//      file-local alias of a registered one — an independently defined schema,
//      the way `SettingsVisibilityInputSchema` was before it joined the roster.
//      Structural, not spent: no text scan can recognise a schema it has never
//      been told about.
//   2. Alias resolution is FILE-LOCAL. An EXPORTED alias of a roster member
//      used in ANOTHER file is invisible — `shared/expression.zod.ts`
//      `PredicateInputSchema` (`= ExpressionInputSchema`) is one today, latent
//      rather than live: measured at `a26a114d7`, its only identity hits are
//      its own definition, its `z.input` type and the barrel re-export, so it
//      types no slot anywhere.
//   3. Attribution is textual and positional, not syntactic. A roster schema
//      reached through a call the scan cannot follow — passed as an argument to
//      a generic factory, spread out of another object — has no `field:` above
//      it to attribute to. The companion test refuses to DROP such a hit (see
//      its unattributed-hits pin), so this limit surfaces as a hard failure
//      rather than as silence; that is the whole difference from the state
//      #17630 found.
//
// The OTHER limit is spent as of #15500. A ratchet key was `file:field`, so
// several declarations of one field name in one file shared a single row and
// one classification silently spoke for all of them — including pairs that were
// opposites, like the server-enforced `FieldSchema.requiredWhen` gate and the
// `InlineGridColumnSchema.requiredWhen` cell whose own describe says nothing on
// the write path reads it. Keys are `file:Schema.field` now, and a key shared by
// two declaring POSITIONS is a hard test failure rather than a silent merge —
// see the `discoverDeclarations` docblock. The rows split out by that change are
// `cel-select-option-visible`, `cel-inline-grid-cell` and
// `cel-field-group-section`.

export type ExprMode = 'compile' | 'interpret';
/**
 * What a surface is ACTUALLY evaluated as — deliberately not the spec's
 * `ExpressionDialect` enum. `js` outlives its retirement from that enum
 * (#3278), and `settings-visibility` never was in it: the settings manifest
 * `visible` slots carry a closed hand-rolled grammar with its own evaluator
 * (#7169 / #7327). A ledger that could only spell the three declared dialects
 * would have to record the settings slot as `cel`, which is the exact
 * misclassification it exists to surface.
 */
export type ExprDialect = 'cel' | 'cron' | 'template' | 'js' | 'settings-visibility';
export type ExprState = 'enforced' | 'experimental' | 'removed';
/**
 * ADR-0058 D5 fail-policy tiers, plus the one state D5 has no tier for.
 *
 * The four D5 tiers each describe what an EVALUATOR does when the expression is
 * bad. `unevaluated` is the fifth member because some slots have no evaluator at
 * all: nothing reads the value, so the honest answer to "what happens when the
 * expression is bad" is "nothing happens", and every one of the four would be a
 * stronger claim than the row can support.
 *
 * That is not a hypothetical shortfall — it is what the rows carrying it were
 * doing before this member existed. `compile-error` claimed the Zod parse was
 * the refusal (true as far as it goes, and weaker than it reads: the parse
 * judges the value's SHAPE and never its grammar, so it is a refusal every row
 * in this ledger shares), and `fail-closed` claimed a RUNTIME refusal on a slot
 * whose own `enforcement` cell said `(no runtime consumer yet)`. On a
 * security-flavoured row that second one reads as a security guarantee, which
 * is the borrowing with a consequence past legibility.
 *
 * ⛔ `unevaluated` is NOT a synonym for `experimental`, and NOT a tier for "not
 * measured here". `cel-inline-grid-cell` is `experimental` and stays
 * `fail-soft-log`: its enforcement cell names an evaluator it could not reach
 * (the objectui renderer, outside this checkout) and reports a MEASURED write
 * path on which nothing refuses. An absence this checkout cannot establish is
 * not an absence this ledger may assert — that is the invented cell the ledger
 * exists to prevent, in the other direction. The companion test pins the
 * distinction so the new word cannot be borrowed the way the old ones were:
 * see `NAMES_RUNTIME_EVALUATOR` / `DECLARES_NO_EVALUATOR` there.
 */
export type FailPolicy = 'compile-error' | 'fail-closed' | 'fail-soft-log' | 'throw' | 'unevaluated';

export interface ExprSurface extends ConformanceRow {
  dialect: ExprDialect;
  mode: ExprMode;
  failPolicy: FailPolicy;
  /** Runtime evaluator / compiler site (ConformanceRow.enforcement, required here). */
  enforcement: string;
  /** `file:Schema.field` surfaces (relative to packages/spec/src) this row classifies — the ratchet keys. */
  covers: string[];
}

export const EXPRESSION_SURFACE: ExprSurface[] = [
  // ── COMPILE (pushdown) — security-critical; canonical-compiler-reachable + proven ──
  {
    id: 'rls-using',
    summary: 'RLS `using` read / pre-image predicate',
    dialect: 'cel', mode: 'compile', state: 'enforced', failPolicy: 'fail-closed',
    enforcement: 'plugin-security/rls-compiler.ts → @objectstack/formula compileCelToFilter (legacy SQL bridged); AND-injected by security-plugin computeRlsFilter + service-analytics read-scope-sql',
    covers: ['security/rls.zod.ts:RowLevelSecurityPolicySchema.using'],
    proof: 'packages/qa/dogfood/test/rls-fixture.dogfood.test.ts',
  },
  {
    id: 'rls-check',
    summary: 'RLS `check` write post-image validation (ADR-0058 D4)',
    dialect: 'cel', mode: 'compile', state: 'enforced', failPolicy: 'fail-closed',
    enforcement: 'plugin-security/security-plugin.ts step 3.6 → compileCelToFilter + @objectstack/formula matchesFilterCondition',
    covers: ['security/rls.zod.ts:RowLevelSecurityPolicySchema.check'],
    proof: 'packages/plugins/plugin-security/src/security-plugin.test.ts',
  },
  {
    id: 'sharing-condition',
    summary: 'sharing-rule `condition` → criteria_json (ADR-0058 D3: compiled from the authored CEL, a faithful lowering rather than a divergent hand-written filter)',
    dialect: 'cel', mode: 'compile', state: 'enforced', failPolicy: 'fail-closed',
    enforcement: 'plugin-sharing/declared-sharing-rules.ts celToFilter → compileCelToFilter; matched by sharing-rule-service findMatchingRecords',
    covers: ['security/sharing.zod.ts:CriteriaSharingRuleSchema.condition'],
    proof: 'packages/plugins/plugin-sharing/src/sharing-rule.test.ts',
  },
  {
    id: 'assignment-load',
    summary: 'assignment-rule entry `load` → the filter a `least_loaded` member\'s open rows are counted by (ADR-0142 D5)',
    dialect: 'cel', mode: 'compile', state: 'enforced', failPolicy: 'fail-closed',
    enforcement: 'objectql/assignment-rules.ts route → @objectstack/formula compileCelToFilter, ANDed with the member\'s owner_id and the row\'s organization_id in the engine count',
    covers: ['automation/assignment-rule.zod.ts:AssignmentRuleEntrySchema.load'],
    proof: 'packages/objectql/src/ownership-queue.test.ts',
    note: 'Not a security surface: it decides who is handed a row, never who may read one. It is COMPILE because the count is a pushdown query, and `fail-closed` describes what a `load` the compiler cannot lower does: the row parks in the queue with a warning, never a count over every row. Nothing before the runtime asks whether the compiler can lower it (the schema only requires `load` beside `least_loaded`).',
  },

  // ── INTERPRET (per-record) — classified, fail-soft per ADR-0058 D5 ──
  {
    id: 'cel-validation',
    summary: 'object validation predicate (condition / when)',
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'fail-soft-log',
    enforcement: '@objectstack/formula celEngine (interpret) via the validation runner',
    covers: ['data/validation.zod.ts:ScriptValidationSchema.condition', 'data/validation.zod.ts:CrossFieldValidationSchema.condition', 'data/validation.zod.ts:ConditionalValidationSchema.when'],
  },
  {
    id: 'cel-hook',
    summary: 'hook gate condition',
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'fail-soft-log',
    enforcement: '@objectstack/formula celEngine (interpret) via the hook runner',
    covers: ['data/hook.zod.ts:HookSchema.condition'],
  },
  {
    id: 'cel-agent-trigger',
    summary: 'agent background trigger `trigger.condition`, CEL over `record` / `previous` of the write-back object\'s saved row (ADR-0165 D1)',
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'fail-soft-log',
    enforcement: '@objectstack/trigger-record-change AgentRecordTrigger.conditionHolds → AutomationEngine.evaluateCondition (interpret) over the roots RecordChangeTrigger.conditionRoots builds; a condition that faults at a save (or has no evaluator) answers false, hands nothing to the dispatcher and is logged with its source',
    covers: ['ai/agent.zod.ts:AgentSchema.condition'],
    proof: 'packages/triggers/trigger-record-change/src/agent-record-trigger.test.ts',
    note: 'The key names the NESTED `trigger.condition`: discovery attributes a slot to the top-level schema it sits in, so `AgentSchema.condition` is this one position (no other `condition` in that schema). Before the runtime, the CEL is parsed at publish, package build and install by validateExpression(\'predicate\') in @objectstack/lint validate-ai-agent-authoring (pinned by its test, at `agents[0].trigger.condition` on the runtime door too); the schema shape (bare non-blank string or `{ dialect: \'cel\', source }`, blank refused) is pinned by packages/spec/src/ai/agent-trigger.test.ts. The proof cited pins the runtime half: a faulting condition hands nothing over and is logged; a holding one hands over once.',
  },
  {
    id: 'cel-assignment-criteria',
    summary: 'assignment-rule entry `criteria`, matched against the row being inserted (ADR-0142 D5)',
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'fail-soft-log',
    enforcement: '@objectstack/formula ExpressionEngine.evaluate (interpret) over `record`, in objectql/assignment-rules.ts matches; a fault is warned once per entry and the entry does not match',
    covers: ['automation/assignment-rule.zod.ts:AssignmentRuleEntrySchema.criteria'],
    proof: 'packages/objectql/src/ownership-queue.test.ts',
  },
  {
    id: 'cel-formula',
    summary: 'computed / formula field expressions',
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'fail-soft-log',
    enforcement: '@objectstack/formula celEngine (interpret)',
    // kernel/feature.zod.ts:expression was covered here until the orphaned
    // FeatureFlagSchema module was removed (zero runtime consumers once its
    // capabilities-descriptor home went, #3605).
    // shared/mapping.zod.ts:expression went the same way at #5552: it was the
    // `javascript` member of FieldMappingTransform, and the whole five-member
    // union was retired under ADR-0049 (no runtime executed any of them). The
    // surface it named no longer exists in source, so the cover is deleted
    // rather than re-pointed — and the summary drops "+ mapping expressions"
    // with it, since nothing on that side is left to interpret.
    covers: [
      'data/field.zod.ts:FieldSchema.expression',
    ],
  },
  {
    id: 'cel-field-rule',
    summary: 'FIELD-level conditional rules (Field.requiredWhen / readonlyWhen / visibleWhen)',
    // `fail-soft-log` remains the tier for this row: a predicate that is BROKEN
    // on the record (undeclared key, null overload, parse fault) is logged and
    // skipped, on all three slots. One case is carved out and is not
    // representable in the D5 enum — a `readonlyWhen` naming a scope root the
    // write path could not bind (`parent` with no master-detail header) is held
    // LOCKED rather than waved through (#4889, ADR-0058 addendum). The carve-out
    // is inside the same evaluator and the same surface, so it does not split
    // into a second row.
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'fail-soft-log',
    enforcement: '@objectstack/formula celEngine (interpret) — console (objectui) + server (rule-validator `readonlyWhen` strip binds `record`/`previous`, plus the master-detail header as `parent`)',
    covers: [
      'data/field.zod.ts:FieldSchema.requiredWhen',
      'data/field.zod.ts:FieldSchema.readonlyWhen',
      'data/field.zod.ts:FieldSchema.visibleWhen',
    ],
  },
  {
    // #22227 — the deadline's settle predicate (objectui#11815 ruling D). A row
    // of its own rather than a fourth `cel-field-rule` cover: that row names
    // the evaluators of its three slots, and this one has its own, the
    // console's `isDeadlineSettled`. It was `experimental` / `unevaluated`
    // until objectui#11815 landed that reader; re-stated in #26727.
    id: 'cel-field-deadline-settled',
    summary: "a date / datetime deadline's settle predicate (Field.settledWhen) — display only",
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'fail-soft-log',
    enforcement:
      'console (ui/) isDeadlineSettled (core/evaluator/deadlineSettled.ts) → evalRowPredicate → evalFieldPredicate (core/evaluator/fieldRules.ts) → @objectstack/formula celEngine (interpret), evaluated per record with the row bound as `record`, by every host that draws a date cell beside a row (grid, list, gallery, kanban, tree, the record detail sections and the approval snapshot); the verdict reaches the date / datetime cell as `deadlineSettled`, and a settled deadline paints no overdue wording and no overdue colour. A predicate that faults is logged once per predicate text (warnPredicateFailure, fieldRules.ts: no `warnOnError` is passed, so evalRowPredicate takes the evalFieldPredicate route) and answers NOT settled, so the deadline shows as it does without the key. Display only: nothing on the write path reads it. Judged at authoring by lint\'s field-rule pass (`validate-expressions.ts`) as `visibleWhen` is',
    covers: ['data/field.zod.ts:FieldSchema.settledWhen'],
  },
  {
    // #36806 — the console hand lock's predicate. A row of its own rather than
    // a fourth `cel-field-rule` cover, for the three reasons that row cannot
    // speak for it: its evaluator is the console's hand-lock verdict, not the
    // server rule-validator; a fault LOCKS the field (`fail-closed`), where
    // that row is `fail-soft-log`; and no server reads it at all. The server
    // lock is `readonlyWhen`, classified by `cel-field-rule`.
    // #37402 — the object level of the same lock (`ObjectSchema.uiReadonlyWhen`)
    // is a second cover, not a row of its own: it runs through the same verdict
    // (`effectiveUiReadonlyWhen` folds it in as the default of every field that
    // declares no hand lock of its own), with the same record binding, the same
    // fail-closed answer and the same authoring check.
    id: 'cel-field-ui-readonly-when',
    summary: "the console hand lock (Field.uiReadonlyWhen, and the object's whole-record ObjectSchema.uiReadonlyWhen) — UI only, fails closed",
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'fail-closed',
    enforcement:
      'console (ui/) resolveFieldRuleState (core/evaluator/fieldRules.ts) → resolveFieldLockState → evalFieldPredicate (both in @objectstack/formula, field-hand-lock.ts and field-predicate.ts; core imports the first and re-exports only evalFieldPredicate) → @objectstack/formula celEngine (interpret) — called directly by the edit dialog and the grid cell, and through the one verdict fieldReadOnlyByHand (@objectstack/formula field-hand-lock.ts, re-exported by core/evaluator/handLock.ts) everywhere else — evaluated per existing record with the row bound as `record` (plus `previous` and the host predicate scope), by the hosts that let a person edit a stored record: the edit dialog (which also refuses submit while the predicate faults), the record page (inline edit, highlight chip, save bar, stage path), grid cells and the line-item grid\'s stored rows, kanban drag, calendar drag, the Gantt\'s writes and the timesheet cell. A create is not judged. A predicate that faults answers LOCKED (UI_READONLY_WHEN_FAULTED = true), because nothing behind it judges the write. UI only: no server evaluates it, and an API or automation write is not refused by it; the server lock is `readonlyWhen`. Judged at authoring by lint\'s field-rule pass (`validate-expressions.ts`) as `readonlyWhen` is. The object\'s `uiReadonlyWhen` is the default predicate of every field that declares no hand lock of its own (`uiReadonly: true` or a `uiReadonlyWhen`): folded in by effectiveUiReadonlyWhen (@objectstack/formula field-hand-lock.ts) and judged by the same verdict on the same hosts, faulting LOCKED likewise; lint checks the object slot at `object \'NAME\' uiReadonlyWhen` the same way',
    covers: ['data/field.zod.ts:FieldSchema.uiReadonlyWhen', 'data/object.zod.ts:ObjectSchemaBase.uiReadonlyWhen'],
    proof: 'ui/packages/core/src/evaluator/__tests__/handLock-36806.test.ts',
  },
  {
    // Split out of `cel-field-rule` by #15500. Both keys used to be spelled
    // `data/field.zod.ts:visibleWhen` and were therefore ONE ratchet key, so
    // this per-OPTION predicate was classified by the row describing the
    // FIELD-level one. The ledger had already made exactly this distinction on
    // the action-param side (`cel-action-param-option-visible`, "a SEPARATE row
    // from `cel-ui` because the evaluator differs"); the field side never got
    // it, because discovery could not hand the ratchet a second key to be
    // unclassified about. The server-side enforcement itself is objectui#2284.
    id: 'cel-select-option-visible',
    summary: 'choice-field per-option gating (SelectOption.visibleWhen) — the one visibility predicate the SERVER also enforces',
    // `fail-closed` since #22402 (ruling A): ADR-0137 D2 reaches this gate on
    // the write path, the enforcement point (ADR-0124 D1). The render side the
    // console evaluates stays fail-open by D3 — an option offered — which is
    // UX, not the gate this row classifies.
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'fail-closed',
    enforcement:
      'objectql/src/validation/rule-validator.ts per-option enforcement → `ExpressionEngine.evaluate` against the merged `record` + `previous` + `current_user`, re-evaluated ON WRITE for the PICKED value(s) of a written select/multiselect/radio/checkboxes field: a clean FALSE pushes an `invalid_option` field error and the write is refused. Unchanged persisted values are left alone. A predicate that cannot be evaluated (an undeclared key, an unbound root or member, a read through a reference, a computed key or receiver, a `can` with no permission data) REFUSES the write too (ADR-0137 D2): the field-rule `rule_violation` envelope with `constraint.reason: \'unevaluable\'` and `constraint.rule: \'visibleWhen\'`, naming the option, the field and the fault. One fault is admitted, logged with reason `no-acting-user`: a system write with no acting user whose predicate reads the acting user, where the gate has nobody to ask about. The console evaluates the same predicate to hide the option, which is UX only: a caller can still submit a hidden value, which is why the server re-checks',
    covers: ['data/field.zod.ts:SelectOptionSchema.visibleWhen'],
    proof: 'packages/objectql/src/validation/rule-validator.option-visibility.test.ts',
  },
  {
    // Split out of `cel-field-rule` by #15500 — the pair that made the card.
    // `InlineGridColumnSchema.requiredWhen` and `FieldSchema.requiredWhen` were
    // one key, so one row classified a server-enforced transition gate and a
    // cell flag together, and the row described only the field story. A
    // declared-but-unwired predicate that says so IN ITS OWN describe string
    // was invisible to the ledger built to surface exactly that class.
    id: 'cel-inline-grid-cell',
    summary: 'inline-grid COLUMN cell predicates (InlineGridColumn.readonlyWhen / requiredWhen) — presentation-side copies of the child field rules',
    dialect: 'cel', mode: 'interpret', state: 'experimental', failPolicy: 'fail-soft-log',
    enforcement:
      'NOT MEASURED IN THIS REPO. `InlineGridColumnSchema` has zero consumers outside `packages/spec/src` (measured 2026-09-05), and the evaluator its own describe names — the objectui inline-grid renderer, per row with the row as `record` and the master-detail header as `parent` — is in the sibling repo, which is not in this checkout',
    covers: [
      'data/field.zod.ts:InlineGridColumnSchema.readonlyWhen',
      'data/field.zod.ts:InlineGridColumnSchema.requiredWhen',
    ],
    note: "EXPERIMENTAL, and deliberately NOT `enforced`: the same posture as `template-title-format`, for the same reason — marking a row `enforced` on a second-hand reading is the invented cell this ledger exists to prevent. What IS measured here is the write path, and it is the point of the split: `requiredWhen` on a column is PRESENTATION ONLY by its own describe — \"this flags the cell inline-invalid in the grid; nothing on the write path reads it ... declaring the requirement here alone enforces nothing\" — while `Field.requiredWhen` (row `cel-field-rule`) is a server-enforced transition gate refused by `evaluateValidationRules`. The server-enforced contract for a grid cell is the CHILD FIELD's own rule, which hydration copies onto an identity-only column; the `parent` binding in `cel-field-rule`'s enforcement is the master-detail header bound for a DETAIL OBJECT's fields, not for these column declarations. Re-state as `enforced` when someone measures the objectui grid site, or as `removed` under ADR-0049 if the presentation copies are retired.",
  },
  {
    // Not a cover of `cel-inline-grid-cell`: that question is asked for each
    // cell and binds the line, this one once for the grid and binds the header.
    id: 'cel-inline-grid-column-in-view',
    summary: 'inline-grid COLUMN visibility (InlineGridColumn.visibleWhen): does the grid have this column',
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'fail-soft-log',
    enforcement:
      'console (objectui) `ui/packages/fields/src/widgets/columnsInView.ts` `columnIsAway`, read by the line grid and by the pick of a line\'s full form: asked once for the whole grid through `evalFieldPredicate` with only `parent` bound, the document header as edited. BUILD-TIME GATE: lint/validate-expressions.ts `judgeGridColumns` refuses a read of `record`, of any root but `parent`, of an unknown header field, or through a reference',
    covers: ['data/field.zod.ts:InlineGridColumnSchema.visibleWhen'],
    proof: 'ui/packages/fields/src/widgets/GridField.columnVisibleWhen-46538.test.tsx',
    note: 'Presentation only, not a data mask: it decides which columns the grid draws, and a line that holds a value keeps its column. `fail-soft-log` because a fault, or a header that has not been read, SHOWS the column, so a value is never taken out of view by a question nobody could answer. While a column is away its own required rules flag no cell; the child field\'s rules still hold on the write path.',
  },
  {
    id: 'cel-ui',
    // "+ submit predicates" left this summary with #9249: `element:form.onSubmit`
    // was the one submit predicate here, and the whole element retired.
    summary: 'UI visibility / routing predicates',
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'fail-soft-log',
    enforcement: 'console (objectui) SchemaRenderer + server celEngine (interpret)',
    covers: [
      // data/object.zod.ts:visibleOn (fieldGroups group-level CEL visibility)
      // was removed by ADR-0085 §3 — declared but never consumed anywhere
      // (enforce-or-remove, ADR-0049). Re-add the row when the key returns
      // WITH an enforcement path.
      'ui/action.zod.ts:ActionParamSchema.visible',
      'ui/app.zod.ts:BaseNavItemSchema.visible',
      // ADR-0089: `visibleWhen` is the canonical conditional-visibility key on
      // page components and view form sections/fields. The deprecated aliases
      // `visibility` (page) and `visibleOn` (view) retired at 18 (#23543 F4):
      // each is a retiredKey() tombstone now, no ExpressionInputSchema member
      // left in source, so their covers are deleted rather than re-pointed.
      'ui/page.zod.ts:PageComponentSchema.visibleWhen',
      // [#22228] The conditional formatting rule's `condition`. Declared inline
      // in `ListViewSchema` (`ui/view.zod.ts:ListViewShapeSchema.condition`)
      // until it moved to its own module so a field definition could mount the
      // same element. ONE declaring position, TWO mounts, and this row speaks
      // for the position: the list view's row rule (and the `object-grid` /
      // `object-kanban` blocks that reuse that member) is what objectui
      // evaluates today. The second mount, `FieldSchema.conditionalFormatting`
      // (a field's cell rule, scope `value` + `record`), has NO evaluator yet:
      // its reader is objectui's cell renderer, its own card after the spec
      // publishes. Its CEL is judged at authoring by lint's field walk
      // (`validate-expressions.ts`), a reader of the source, not an evaluator.
      // The position is this ledger's unit, so the field mount cannot carry a
      // row of its own; the liveness ledger's `field.json` row
      // `conditionalFormatting` (`planned`) is where its state is recorded.
      'shared/conditional-formatting.zod.ts:ConditionalFormattingRuleSchema.condition',
      'ui/view.zod.ts:FormFieldBaseSchema.visibleWhen', 'ui/view.zod.ts:FormSectionSchema.visibleWhen',
      // `ui/component.zod.ts:onSubmit` (element:form's submit CEL) sat here
      // until #9249 retired the whole `element:form` element under ADR-0049
      // (no renderer ever shipped, so nothing ever evaluated the predicate).
      // The key is a retiredKey() tombstone now — no ExpressionInputSchema
      // member left in source — so the cover is deleted rather than
      // re-pointed, the mapping.zod.ts:expression (#5552) way.
      // Conditional tabs (framework#2606): `page:tabs` item-level visibility.
      // Canonical ADR-0089 `visibleWhen` from day one (no deprecated alias on
      // this new surface). Interpreted by the objectui page:tabs renderer to
      // omit the whole tab (header + panel) when FALSE.
      'ui/component.zod.ts:PageTabsProps.visibleWhen',
      // `system/settings-manifest.zod.ts:visible` used to sit here. It never
      // belonged: this row's dialect is `cel` and its enforcement is the
      // SchemaRenderer + celEngine, and the settings slot is evaluated by
      // neither. Split out as `settings-visibility` in #7327.
    ],
  },
  {
    id: 'settings-visibility',
    summary: 'settings-manifest `visible` — specifier + whole-manifest gating (a closed non-CEL grammar)',
    // The one row in this ledger whose dialect is NOT one of the spec's three.
    // That is the finding, not an oversight: the slot was typed
    // `ExpressionInputSchema` — which labels its contents CEL — while its only
    // two evaluators read a small hand-rolled grammar. Measured in #7169 over
    // the 94 bundled predicates: routing them through CEL breaks 93 (`===` and
    // `!==` are not CEL operators at all), so the maintainer's 2026-08-10
    // ruling moved the DECLARATION rather than the evaluator. Classifying this
    // `cel` under `cel-ui` would restate here the exact claim #7327 removed
    // from the schema.
    dialect: 'settings-visibility', mode: 'interpret', state: 'enforced', failPolicy: 'fail-closed',
    enforcement:
      'service-settings `evaluateVisibility` (visibility-eval.ts), called from `SettingsService.validatePatch` — a closed grammar: single root `data`, one-level member access, `|| && !`, `=== !== == != >= <= > <`, parens, and string/number/bool/null literals, optionally `${…}`-wrapped, as a bare string or a `{dialect, source}` envelope. Fail-closed: a predicate outside the grammar REFUSES the save (SettingsValidationError, HTTP 400) instead of skipping the specifier — `visible` gates every other check on the key (`required`, `options`, `pattern`, `valueDomain`, the value window), so skipping it switched all of them off at once. The console evaluates the same string client-side through `new Function(...)`. The spec DECLARES that same grammar (`SettingsVisibilityInputSchema`) rather than CEL, so it is refused at publish/parse too',
    covers: ['system/settings-manifest.zod.ts:SpecifierSchema.visible', 'system/settings-manifest.zod.ts:SettingsManifestSchema.visible'],
    // Proof is the producer/consumer pin rather than a runtime fixture: the
    // failure mode this surface actually has is the two sides disagreeing about
    // what parses, which is what that file measures — over the real bundled
    // corpus and an in/out-of-grammar table.
    proof: 'packages/services/service-settings/src/settings-visibility-declaration.pin.test.ts',
  },
  {
    id: 'cel-action-param-option-visible',
    summary: "action param option-list per-option gating (params[].options[].visibleWhen, the same per-option key a field's option list declares)",
    // Same key, same evaluator and same binding environment as the per-option
    // `visibleWhen` on a FIELD's option list — which is why it is `cel`,
    // `interpret` and `fail-soft-log` like `cel-field-rule` rather than
    // fail-closed: `evalFieldPredicate` is called with `fallback: true`, so a
    // broken predicate leaves the option OFFERED instead of silently deleting a
    // choice the author never meant to remove. It is a SEPARATE row from
    // `cel-ui` because the evaluator differs: `cel-ui`'s surfaces hide an
    // element through the SchemaRenderer, this one narrows an option LIST
    // inside the field widgets.
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'fail-soft-log',
    enforcement: 'console (objectui) ActionParamDialog → paramToField → SelectField / MultiSelectField / RadioField / CheckboxesField → useCascadingOptions → resolveCascadingOptions (core/evaluator/optionRules.ts) → evalFieldPredicate → @objectstack/formula celEngine (interpret), evaluated per OPTION against the live param bag + current_user; a value no longer offered is dropped from the param. UI gating only — `enforceActionParams` (ADR-0104 D2) validates the submitted value against the declared option VALUES and does not evaluate this predicate, so access-control gating must also be enforced by the action body / permissions',
    covers: ['ui/action.zod.ts:ActionParamSchema.visibleWhen'],
    note: 'A slot is keyed by its schema and its name, so this cover also stands for the param\'s OWN `visibleWhen` (#47671), a second position with another evaluator and a server half: the next row states it.',
  },
  {
    id: 'cel-action-param-condition',
    summary: "action param asked for / required by what is entered in the dialog (params[].visibleWhen, params[].requiredWhen)",
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'fail-closed',
    enforcement:
      'one judge, `judgeActionParamConditions` (@objectstack/formula, `action-param-conditions.ts`), over the submitted values as `record` plus `current_user` (id, positions, isPlatformAdmin, organizationId). Server: `enforceActionParams` (runtime/action-execution.ts) before the action runs, for REST, the console and an agent alike: a value for a param that is not asked for is refused, a required one that is missing is refused. Console: `askedActionParams` (app-shell ActionParamDialog) and `askedBulkParams` (plugin-grid resolveBulkActions) ask the same function. BUILD-TIME GATE: lint/action-param-conditions.ts',
    covers: ['ui/action.zod.ts:ActionParamSchema.requiredWhen'],
    proof: 'packages/runtime/src/action-param-conditions-47671.test.ts',
    note: 'The two keys fault in opposite directions (ADR-0137). `visibleWhen` ASKS for the param on a fault (D3), so no value is lost to a broken condition, and a static `required` then holds. `requiredWhen` refuses the submit and names the param (D2), which is the `fail-closed` above.',
  },
  {
    id: 'cel-bulk-action-visible',
    summary: "selection-bar bulk action per-record eligibility (bulkActionDefs[].visible)",
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'fail-closed',
    enforcement: 'console (objectui) partitionBulkRows (plugin-grid/bulkEligibility.ts) → evalRowPredicate → @objectstack/formula celEngine (interpret), evaluated ONCE PER SELECTED RECORD with that record bound: the button is offered when at least one selected record passes, and the run covers only those — the rest are reported as skipped in the dialog. Faults hide the record (fallback:false, warnOnError) rather than acting on one the predicate was written to exclude; UI gating only, write enforcement stays with permissions/hooks',
    // Reached the ledger in #4457, not #3067: the key existed and was evaluated
    // all along, but it lived inside `bulkActionDefs: z.array(z.record(z.any()))`,
    // so the conformance walk had no declared surface to see. Typing the def is
    // what made it visible — which is the argument for typing it in one line.
    covers: ['ui/bulk-action.zod.ts:BulkActionDefSchema.visible'],
  },
  {
    // Split out of `cel-row-crud-visible` by #15500. Both were spelled
    // `data/object.zod.ts:visibleWhen`, so ONE key covered them and the row
    // describing built-in row Edit/Delete buttons silently classified the
    // field-GROUP section predicate too. The card listed this pair as
    // "unmeasured"; measuring it made a fourth genuinely-different collapse.
    id: 'cel-field-group-section',
    summary: 'field-group SECTION visibility (ObjectFieldGroup.visibleWhen, ADR-0085 §5) — hides the whole group, header included',
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'fail-closed',
    enforcement:
      "spec/src/data/field-group-layout.ts `deriveFieldGroupLayout` (ADR-0085 §5) is the measurable seam in this repo: it reads the group's `visibleWhen` and passes it through VERBATIM onto the derived section (bare CEL string or Expression envelope, unnormalized). The predicate itself is evaluated by the console (objectui) form renderer's section-gating contract against the record in scope — FALSE, or a faulting predicate, hides the WHOLE group including its header. Fail-CLOSED is what separates this row from `cel-ui`, whose form-view section/field predicates fault OPEN",
    covers: ['data/object.zod.ts:ObjectFieldGroupSchema.visibleWhen'],
  },
  {
    id: 'cel-row-crud-visible',
    summary: 'built-in row Edit/Delete per-record visibility (RowCrudActionOverride.visibleWhen)',
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'fail-closed',
    enforcement: 'console (objectui) RowActionMenu BuiltinRowActionItem + data-table DataTableBuiltinRowActionItem → useRowPredicate → @objectstack/formula celEngine (interpret); FALSE/fault hides the row button (UI gating only — write enforcement stays with permissions/hooks)',
    covers: ['data/object.zod.ts:RowCrudActionOverrideSchema.visibleWhen'],
  },
  {
    id: 'cel-row-crud-disabled',
    summary: 'built-in row Edit/Delete per-record disabling (userActions.{edit,delete}.disabledWhen)',
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'fail-soft-log',
    enforcement: 'console (objectui) RowActionMenu BuiltinRowActionItem + data-table DataTableBuiltinRowActionItem → useRowPredicate → @objectstack/formula celEngine (interpret); TRUE renders the button disabled, a fault leaves it enabled (server hooks are the real boundary)',
    covers: ['data/object.zod.ts:RowCrudActionOverrideSchema.disabledWhen'],
  },

  // ── FIRST CLASSIFICATIONS from #17630 ─────────────────────────────────────
  // Discovery was anchored to the HEAD of the declaration, so a roster schema
  // used as a union member or behind a file-local alias const was invisible
  // even with its name literally on the line. The three rows below and
  // `cel-declared-unwired-observability` are FIRST classifications of five
  // positions this ledger reported a complete classification over. Nothing
  // about what any of them DOES changed: the widening is a scan change, and
  // all five accept the two non-evaluable envelopes (an `ast`-only envelope, a
  // whitespace-only `source`) exactly as they did before it.
  {
    id: 'cel-action-visible',
    summary: 'registered action visibility (Action.visible) — per record/user/features gating of whether the action is offered at all',
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'fail-closed',
    // Three halves are MEASURED IN THIS REPO and named first; the evaluator
    // itself is objectui's, named as such rather than as something this
    // checkout ran.
    enforcement:
      'PRODUCER, measured here: spec/src/kernel/public-auth-features.ts `lowerRequiresFeature` writes this very slot at parse time — `requiresFeature: X` lowers to `{dialect:"cel", source:"features.X == true"}` (`!= false` for default-on), AND-composed into an author\'s own `visible`, and refuses to compose with `visible: false` or with an `ast`-only envelope. BUILD-TIME GATE, measured here: lint/validate-expressions.ts `checkAction` validates the predicate against the `record` scope on every declared action and reports a bare field ref as a build error. EVALUATOR: console (objectui) `ActionEngine.getActionsForLocation` → @objectstack/formula celEngine (interpret), per the objectui evaluator hand-off recorded in packages/console/CHANGELOG.md — evaluated against the record the CLIENT already fetched, which is SPARSE (a list row carries only the view\'s projected columns and no materialization step exists on that path, and the ruling that decided it defers making the binding total). A predicate that faults aborts at key resolution and the action is simply not offered, indistinguishable from the predicate having said no, and nothing logs it — fail-CLOSED, the opposite polarity to a form field/section predicate, stated as such in content/docs/protocol/objectui/{actions,concept}.mdx',
    covers: ['ui/action.zod.ts:actionObject.visible'],
    note: 'The ratchet key names `actionObject`, not `ActionSchema`, because the key is mechanically the file, the enclosing column-0 declaration and the field, and `ActionSchema` is `lazySchema(() => actionObject().refine(…))` — the fields live in the `actionObject` factory. Kept mechanical on purpose: re-keying to the exported schema name would move coverage on rows nobody is reading the diff of, which is the granularity lesson the companion test\'s collision assertion was built from. `visible` is UI gating, NOT authorization — the button is gone, the route is not; an action gated for access-control reasons declares `requiredPermissions` (ADR-0066 D4, dual-surface) instead. ⛔ NOT MEASURED HERE: the renderer itself, which is in the sibling repo objectui and not in this checkout — the fail-closed face is this repo\'s own documented contract for the surface, not a run this ledger performed.',
  },
  {
    // objectstack#41010 re-classified this row from `fail-soft-log` to
    // `fail-closed`. The soft face it used to state rested on the console
    // CHANGELOG entries for objectui#3842 / #3848 / #3849, which are about an
    // EMPTY `disabled: ''` (no gate), not a faulting one. The closed face is
    // the Rider 1 ruling of objectui#4421 ("permission-shaped bindings are
    // fail-closed while the permissions payload has not loaded"), carried out
    // per KEY rather than as a `can()` special case by objectui#11212 (record
    // header) and objectui#11242 (row menu, data table, runner re-check).
    // Tracker anchors stay out of the strings below (`check:doc-authoring`).
    id: 'cel-action-disabled',
    summary: 'registered action disabling (Action.disabled) — the action stays on screen and is refused',
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'fail-closed',
    enforcement:
      'Same declaration site, same alias type and same evaluator as `cel-action-visible` — console (ui/) action surfaces → @objectstack/formula celEngine (interpret) — and the same build-time gate: lint/validate-expressions.ts `checkAction` checks it whenever it is not a plain boolean. A predicate that FAULTS answers `true` on every surface that draws a registered action, which on this key means DISABLED, and is reported once: the record header (`PageHeaderActions` `resolveDisabled` → `evalHeaderPredicate` with `fallback: true`, components/renderers/layout/containers.tsx), the grid row menu and its inline buttons (`useRowPredicate` with `fallback: true` and `warnOnError`, plugin-grid/components/RowActionMenu.tsx), the data-table row action, and the declared actions bar (`useCondition` without `throwOnError`, whose fault answers `true`, app-shell/views/DeclaredActionsBar.tsx). The shared runner then refuses the run ("Action is disabled", core/actions/ActionRunner.ts). An absent or blank `disabled` is still no gate: only a DECLARED predicate that cannot be evaluated takes the fallback. fail-CLOSED, in the same direction as a faulting `visible` hiding the action',
    covers: ['ui/action.zod.ts:actionObject.disabled'],
    proof: 'ui/packages/app-shell/src/providers/__tests__/currentUserCan-disabledLegs-11242.render.test.tsx',
    note: 'Why closed: the ruling on permission-shaped bindings ("fail-closed while the permissions payload has not loaded — the opposite of the predicate default — or the first-paint leak reappears") was carried out per KEY, not as a `can()` special case, so any `disabled` that faults greys the action out, whatever the reason. The CHANGELOG entries this row used to cite ("is no longer greyed out forever") are about an EMPTY `disabled: \'\'`, which no longer counts as a gate; they never said anything about a faulting one. Kept a separate row from `cel-action-visible` even though both now fail closed, because the two keys close in opposite literal directions (a fault HIDES on `visible`, DISABLES on `disabled`) and one classification would have to describe both. Unlike `cel-row-crud-disabled`, the built-in row Edit / Delete `disabledWhen`, which keeps its documented fail-soft face. Measured here: the ui half is in this checkout and its suites pin the fault face with a predicate that faults on an unbound root, on the record header (app-shell/providers/__tests__/currentUserCan-failClosed-11212.render.test.tsx) and on the row menu, the data-table row action and the runner re-check (the proof file). ⛔ NOT MEASURED HERE: the declared actions bar, which was read, not run.',
  },
  {
    // The key arrived with #27946 (spec half); the console half that draws it is #28242.
    id: 'cel-action-pressed',
    summary: 'registered action pressed state (Action.pressed) — the per-reader toggle face of a button, drawn as aria-pressed',
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'fail-soft-log',
    enforcement:
      'Same declaration site and same build-time gate as `cel-action-visible`: `EvaluatedExpressionInputSchema` normalizes a bare string to `{dialect:"cel",source}` and refuses a boolean literal, an `ast`-only envelope and a blank source, and lint/validate-expressions.ts `checkAction` checks it against the `record` scope on every declared action, as a served-row site where a block the object declares under `attachedOnRead` resolves. EVALUATOR: two console (objectui) surfaces, both on @objectstack/formula celEngine (interpret) against the record the client fetched — the record header (`PageHeaderActions` `pressedFor`, through `evalRowPredicate` with `fallback: false` and `warnOnError`) and the declared actions bar (`DeclaredActionButton` `useDeclaredActionPressed`, through `useCondition` with `throwOnError`, the binding its `visible` uses). TRUE draws `aria-pressed="true"` and the pressed face; a predicate that FAULTS answers `false` and is reported once, so the button is drawn unpressed and stays runnable',
    covers: ['ui/action.zod.ts:actionObject.pressed'],
    note: 'Display only by contract — it never gates, greys or routes the action — so a fault refuses nothing: the predicate\'s effect (the pressed face) is dropped and the fault is logged, which is `fail-soft-log`, not `fail-closed`. The unpressed face is also the one that never claims the reader acted. Split from `cel-action-visible` / `cel-action-disabled` for the collision rule those two were split on: one row cannot state three fault faces. A menu item (the header overflow, the bar\'s override menu) draws no pressed state at all. Measured here: the ui half is in this checkout and its suites pin the TRUE / FALSE / fault faces on both surfaces.',
  },
  {
    // The key arrived spec-first (card 39182); the console dialogs that draw it are the console half of card 39045.
    id: 'cel-action-notice-visible',
    summary: "registered action notice condition (Action.notices[name].visible) — whether the confirm or param dialog the action opens draws that notice",
    dialect: 'cel', mode: 'interpret', state: 'experimental', failPolicy: 'unevaluated',
    enforcement:
      'PARSE, measured here: `notices` mounts the file-local `ActionConditionInputSchema` (the alias `visible` and `disabled` mount) through `actionNoticesSchema` (ui/action-notices.ts), so a bare string normalizes to `{dialect:"cel",source}` and an `ast`-only envelope or a blank source is refused; the key itself is refused on an action that opens no confirm or param dialog. BUILD-TIME GATE, measured here: lint/validate-expressions.ts `checkAction` checks each notice\'s non-boolean `visible` against the `record` scope the action\'s own `visible` is checked in, as a served-row site (`action notice visible`). NO EVALUATOR FOUND: no console dialog reads the key yet',
    covers: ['ui/action.zod.ts:actionObject.notices'],
    note: 'Display only by contract: a notice gates, greys and routes nothing, and the action runs and answers the same with or without it. `experimental` / `unevaluated` until the console half of card 39045 draws the notices in the param and confirm dialogs, which re-classifies this row with its evaluator and its fault face; the liveness row `action.notices` flips to `live` with it. The ratchet key names the `notices` map, not its `visible` leaf, because the condition schema is handed into the notice factory as an argument and the scan attributes the hit to the `field:` it is written under.',
  },
  {
    // The key arrived spec-first (card 28022); the console landing redirect reads it (card 28450).
    id: 'cel-app-landing',
    summary: "app per-audience landing predicate (AppLandingEntry.visible) — the first entry whose predicate holds names the navigation entry the app opens on",
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'fail-soft-log',
    enforcement:
      'EVALUATOR: the console (objectui) app-root landing, `resolveDeclaredLandingRoute` called from `AppRootLanding`, which asks each entry in order with the navigation `visible` evaluator `useNavMemberGates` builds (`evaluateNavigationVisibility` over the shell scope `buildExpressionScope` binds: `current_user` and its `user` / `ctx.user` / `os.user` aliases, and `features`; no `data`). A predicate that faults, a root outside that scope included, is reported once and its entry passed over; the next entry is asked, and with none left the app opens on its first navigation item by `order`. PARSE: `EvaluatedExpressionInputSchema` normalizes a bare string and refuses an `ast`-only envelope and a blank source, and `checkAppLandingItems` (on `AppSchema` and on objectui\'s `AppComponentSchema`) refuses a `data` read and an `item` naming no openable navigation entry of the app',
    covers: ['ui/app.zod.ts:AppLandingEntrySchema.visible'],
    note: 'Re-classified from `experimental` / `unevaluated` when the console redirect landed (the domain:ui half of the letter-A ruling); the liveness row `app.landing` flipped to `live` with it. `fail-soft-log` because the predicate decides only where a reader opens, never what they may reach (each navigation entry keeps its own gates): a fault passes the entry over, loud once in the console, and the landing falls back as it would with no match. ⛔ NOT MEASURED HERE: the renderer, which is under ui/ and not run by this suite; its pin is `ui/packages/app-shell/src/console/__tests__/AppContent.declaredLanding-28450.test.tsx`.',
  },
  {
    id: 'cel-record-alert-visible',
    summary: '`record:alert` banner visibility (RecordAlertProps.visible) — the one record component whose PROPS carry a real predicate',
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'fail-closed',
    enforcement:
      'BUILD-TIME GATE, measured here: lint/page-envelope-audit.ts door 3 parses `ComponentPropsMap["record:alert"]` and is the only one of its three doors that reaches `properties.visible` — doors 1 and 2 walk past it because `PageComponentSchema.properties` is `z.record(z.unknown())`. EVALUATOR: the console (objectui) record:alert renderer, `toPredicateInput` + `useCondition` — the same pipeline as every action button — against the record page scope (`record`, the `os.*` identity namespace, `objectName`, `features`). An empty record (page still loading) hides the banner, and a predicate that THROWS hides it too, the same face as action visibility: fail-CLOSED, stated in content/docs/protocol/objectui/record-alert.mdx. The platform\'s own sys_user page is the live specimen',
    covers: ['ui/component.zod.ts:RecordAlertProps.visible'],
    note: 'A SEPARATE row from `cel-ui` on purpose, on both axes that row fixes at once: `cel-ui` is `fail-soft-log` (its form-view section/field predicates fault OPEN) and its evaluator is the SchemaRenderer, while this one faults closed through the record:alert renderer. ⚠️ And the honest limit, measured here: because `PageComponentSchema.properties` is an opaque bag served verbatim, a predicate authored in `properties` on a raw `Page` object literal never reaches `ExpressionInputSchema`\'s transform at all — a bare string there stays on the console\'s LEGACY JS evaluator, which has no `has()`, and only an explicit `{dialect:"cel"}` envelope routes to CEL. So the SCHEMA declares the CEL contract this row records while the page path can still deliver the legacy one; the platform\'s sys_user page carries that reading at its own declaration site and gates on the component-NODE `visibleWhen` instead. ⛔ NOT MEASURED HERE: the renderer, which is in objectui and not in this checkout.',
  },
  // #20371 — the `action:*` page-component rows. Each renderer evaluates its own
  // `visible` / `disabled` off the hoisted `properties` bag, AND `SchemaRenderer`'s
  // node gate evaluates the same hoisted keys first, so every surface below has
  // two evaluation legs; the row states what the COMPOSITION does to a predicate
  // that faults. Split by KEY, `visible` and `disabled`, on the collision rule
  // `cel-action-visible` / `cel-action-disabled` were split on: the two close
  // in opposite literal directions (a fault HIDES on one, GREYS OUT on the
  // other). `visible` was split by renderer too while `action:icon` /
  // `action:group` left a faulting block drawn; the comment over its row says
  // how that ended. What follows is how the `disabled` row was read, and how
  // the `visible` rows were first read:
  // Read (not run) at the `.objectui-sha` pin `dd3f7e1be356` (re-read there
  // 2026-09-28; first read at `f8a9d0fb0596`, and across that hop the node-gate
  // evaluators and `useCondition` are code-identical, so every fault face below
  // stands and only line numbers moved): the renderers are `components/src/renderers/action/action-{button,menu,icon,group}.tsx`,
  // `useCondition` is `react/src/hooks/useExpression.ts:200-244`, the node gate's
  // two legs are `react/src/SchemaRenderer.tsx` `evaluateVisibilityPredicate`
  // (:1157) and `evaluateEnablementPredicate` (:1247, :1879-1891). Tracker anchors
  // kept out of the strings below (`check:doc-authoring`): the node gate's fault
  // report is objectui#6038 (visibility legs) and objectui#6445 (enablement legs);
  // the empty-`disabled` fix (no gate, not a fault) is objectui#3842.
  {
    // objectstack#41032 folded the `cel-action-block-visible-soft` row into this
    // one. That row classified `action:icon` / `action:group` as
    // `fail-soft-log`, read at the pin above: the two renderers evaluated
    // `visible` WITHOUT `throwOnError`, the node gate answered a fault with the
    // evaluator's fail-soft `true`, and a faulting block stayed drawn.
    // objectui#11212 gave both renderers the `throwOnError` leg `action:button`
    // / `action:menu` already had, and objectui#13299 made the node gate
    // withhold a node whose declared predicate faults, so the four blocks state
    // ONE face on both legs and the collision rule no longer separates them.
    // RUN, not read, on objectstack `main` at `b54702327d0`: each of the four
    // blocks rendered with a faulting `visible` (an unbound root), as a
    // `{dialect:"cel"}` envelope and as a bare string, through `SchemaRenderer`
    // (both legs) and on a direct renderer mount (the renderer leg alone),
    // beside an ungated companion: hidden in all sixteen renders, the companion
    // drawn in each.
    // Tracker anchors stay out of the strings below (`check:doc-authoring`).
    id: 'cel-action-block-visible-closed',
    summary: '`action:button` / `action:menu` / `action:icon` / `action:group` page-block visibility (props `visible`) — the block is not rendered when the predicate is FALSE',
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'fail-closed',
    enforcement:
      'BUILD-TIME GATE, measured here: lint/page-envelope-audit.ts door 3 parses `ComponentPropsMap["action:button" | "action:menu" | "action:icon" | "action:group"]`, the one door that reaches `properties.visible`. EVALUATOR, two legs, each closed on a fault: (1) SchemaRenderer node gate `evaluateVisibilityPredicate` on the hoisted value, page scope — a DECLARED predicate that faults answers `false` (`visibilityFaultOutcome`), so the node is withheld before its renderer mounts, and the fault is REPORTED once in every build; (2) the renderer\'s own `useCondition(toPredicateInput(schema.visible), recordData, { throwOnError: true, label })` against the host-bound row, in all four renderers (components/renderers/action/action-{button,menu,icon,group}.tsx) — a fault returns `false` and warns once per label and predicate (react/hooks/useExpression.ts `useCondition`), and the block returns null. The legs AND, and either one alone hides, so a faulting predicate HIDES the block: fail-CLOSED, the face `cel-action-visible` records for a registered action',
    covers: [
      'ui/component.zod.ts:ActionButtonPropsSchema.visible',
      'ui/component.zod.ts:ActionMenuPropsSchema.visible',
      'ui/component.zod.ts:ActionIconPropsSchema.visible',
      'ui/component.zod.ts:ActionGroupPropsSchema.visible',
    ],
    proof: 'ui/packages/app-shell/src/providers/__tests__/currentUserCan-failClosed-11212.render.test.tsx',
    note: 'Separate from `cel-action-visible` (a registered object action, keyed by `name` in `actions[]`, drawn by `ActionEngine`) because this slot is a PAGE component\'s props bag drawn through `SchemaRenderer`. ONE row for the four blocks because they state one face: `action:icon` / `action:group` used to evaluate this key WITHOUT `throwOnError` and leave a faulting block drawn, and had a `fail-soft-log` row of their own for it; they pass `throwOnError` now, and the node gate withholds a declared predicate that faults, so no leg shows on a fault. On the page path only the node gate\'s report prints, because the renderer never mounts; on a direct mount the renderer\'s own report prints. A literal `false` on `action:group` / `action:menu` is honoured by the node gate, not by the renderer, whose own check is a truthiness test: mounted directly those two draw, while `action:button` / `action:icon` hide. A bare string is CEL on both legs, the envelope\'s shorthand: a bare `has(…)` predicate held and drew the block, and a bare `===` faulted as CEL and hid it. So the bare-string limit this row used to record (a bare string on the page path reaching the LEGACY evaluator) does not hold for this key; `cel-action-block-disabled` and `cel-action-member-visible` still cite it from here, and those slots were not re-measured. An envelope is carried through the config-bag loops intact (`preservePredicateEnvelope`). Measured here: the ui half is in this checkout, and every statement above about a fault, a literal or a bare string was RUN on all four blocks, through `SchemaRenderer` and on a direct mount. The suites pin the two legs apart: the renderer leg on `action:icon` and on the `action:group` host in the proof file (an unloaded `current_user.can` and an unbound root), and on `action:button` and `action:icon` in components/renderers/action/__tests__/action-record-predicate-root.test.tsx; the node-gate leg in react/__tests__/SchemaRenderer.nodeVisibilityFailClosed-13299.test.tsx. None of those three mounts one of these blocks through `SchemaRenderer` with a faulting `visible`: the composition was run for this row, not pinned.',
  },
  {
    id: 'cel-action-block-disabled',
    summary: '`action:button` / `action:icon` page-block disabling (props `disabled`) — the button stays on screen and cannot be pressed while the predicate is TRUE',
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'fail-closed',
    enforcement:
      'BUILD-TIME GATE, measured here: lint/page-envelope-audit.ts door 3 parses `ComponentPropsMap["action:button" | "action:icon"]`. EVALUATOR, two legs, both un-negated: (1) SchemaRenderer node gate `evaluateEnablementPredicate` on the hoisted `disabled` (SchemaRenderer.tsx:1879-1891), forwarded as the `disabled` prop — a fault answers `evaluateCondition`\'s fail-soft `true`, which on this leg means GREYED OUT, and is REPORTED in every build (SchemaRenderer.tsx:1247-1274); (2) the renderer\'s own `useCondition(toPredicateInput(schema.disabled), recordData)` (action-button.tsx:130 + :370-376, action-icon.tsx:102 + :257-263), the same `true` on a fault. The legs OR, so a faulting predicate leaves the button DISABLED: the action is refused, fail-CLOSED',
    covers: [
      'ui/component.zod.ts:ActionButtonPropsSchema.disabled',
      'ui/component.zod.ts:ActionIconPropsSchema.disabled',
    ],
    note: 'The same `fail-closed` face as `cel-action-disabled` on a registered action: the renderers measured here answer a faulting `disabled` with `true`, and on an un-negated enablement leg that `true` greys the control out — SchemaRenderer.tsx:1258-1265 states exactly that asymmetry ("on the negated visibility legs that means SHOWN, here it means GREYED OUT"). The objectui empty-`disabled` fix is about an EMPTY `disabled: \'\'`, which `hasDeclaredVisibilityGate` / `hasDeclaredPredicate` now treat as no gate, not about a faulting one. ⚠️ Scope consequence worth knowing: the node-gate leg evaluates at PAGE scope, so a row-scoped `record.*` predicate that does not resolve there faults and greys the button out whatever the row says. Same bare-string limit as `cel-action-block-visible-closed`. ⛔ NOT MEASURED HERE: the renderers were read at the pin, not run.',
  },
  // The S-final stage of #21464: each `action:group` / `action:menu` MEMBER took
  // a closed shape that carries the block rows' own `visible` / `disabled`
  // predicate (`actionContainerMemberShape`). A member is drawn and gated by its
  // container ITSELF, never through `SchemaRenderer`, so each surface below has
  // ONE evaluation leg — the container's — and no node gate. Read (not run) at
  // the `.objectui-sha` pin `2e818d0b51ec`; the renderers
  // `components/src/renderers/action/action-{group,menu}.tsx`,
  // `react/src/hooks/useExpression.ts` and
  // `core/src/evaluator/ExpressionEvaluator.ts` are byte-identical at objectui
  // `main` `2abec3a96`.
  {
    id: 'cel-action-member-visible',
    summary: '`action:group` / `action:menu` member visibility (a member\'s `visible`) — the member is not drawn when the predicate is FALSE',
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'fail-closed',
    enforcement:
      'BUILD-TIME GATE, measured here: lint/validate-component-props.ts parses `ComponentPropsMap["action:group" | "action:menu"]`, whose `actions` element declares the slot. EVALUATOR, one leg: the container\'s own `useCondition(toPredicateInput(action.visible), recordData, { throwOnError: true, label })` against the host-bound row — action-group.tsx:81-86 (`useMemberVisible`, read by both display modes, :114 and :205) and action-menu.tsx:78-85 (`useMenuActionVisible`, read by the item :104 and by the auto-trigger :187) — where a fault returns `false` and warns once per label and predicate (useExpression.ts:216-238), and the member returns null (action-group.tsx:138, :212; action-menu.tsx:121): fail-CLOSED. No node-gate leg: a member is drawn by its container, never through SchemaRenderer',
    covers: ['ui/component.zod.ts:actionContainerMemberShape.visible'],
    note: 'Separate from `cel-action-block-visible-closed`, which classifies a BLOCK\'s own `visible` (two legs, the node gate among them), and from `cel-action-visible`, a registered object action drawn by `ActionEngine`. Same bare-string limit as `cel-action-block-visible-closed`: the member rides the opaque `properties` bag verbatim, so a bare string reaches the LEGACY evaluator and only a `{dialect:"cel"}` envelope routes to CEL. ⛔ NOT MEASURED HERE: the renderers were read at the pin, not run.',
  },
  {
    id: 'cel-action-member-disabled',
    summary: '`action:group` / `action:menu` member disabling (a member\'s `disabled`) — the member stays on screen and cannot be pressed while the predicate is TRUE',
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'fail-closed',
    enforcement:
      'BUILD-TIME GATE, measured here: lint/validate-component-props.ts parses `ComponentPropsMap["action:group" | "action:menu"]`, whose `actions` element declares the slot. EVALUATOR, one leg, un-negated: the container\'s own `useCondition(toPredicateInput(action.disabled), recordData)` WITHOUT `throwOnError` — action-group.tsx:119 + :159-165 (an inline button) and :208 + :219-223 (a dropdown item), action-menu.tsx:108 + :132-136 — where a fault answers `evaluateCondition`\'s fail-soft `true` (ExpressionEvaluator.ts:416-437), which on this leg means DISABLED: the member is drawn and refuses the press, fail-CLOSED. A faulting bare string is silent on this leg (no `onFault` is passed); a faulting `{dialect:"cel"}` envelope is reported through `evalFieldPredicate`',
    covers: ['ui/component.zod.ts:actionContainerMemberShape.disabled'],
    note: 'The `cel-action-block-disabled` face on a container member, without its node-gate leg, and closed for the same reason as `cel-action-disabled`: a `true` on an un-negated enablement leg greys the control out. The legacy `enabled` fallback the containers also read is a NEGATED leg the member shape refuses by name, so it classifies nothing here. Same bare-string limit as `cel-action-member-visible`. ⛔ NOT MEASURED HERE: the renderers were read at the pin, not run.',
  },
  // The S-forms stage of #21464: the `object-form` / `object-master-detail-form`
  // page blocks took a closed inline form field (`customFields`, and a
  // section's inline entry) with its own option, and a section shape of their
  // own, each declaring the form's predicates. Read (not run) at the
  // `.objectui-sha` pin `2e818d0b51ec`; every file cited below is byte-identical
  // at objectui `main` `fd060f076`.
  {
    id: 'cel-form-block-field-rule',
    summary: '`object-form` page-block inline field rules and section visibility (an inline field\'s visibleWhen / readonlyWhen / requiredWhen, a section\'s visibleWhen)',
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'fail-soft-log',
    enforcement:
      'BUILD-TIME GATE, measured here: lint/validate-component-props.ts parses `ComponentPropsMap["object-form" | "object-master-detail-form"]`, the rows that declare these slots. EVALUATOR: console (objectui) form renderer `renderFormField` (components/src/renderers/form/form.tsx:2732-2758) → `resolveFieldRuleState` (core/src/evaluator/fieldRules.ts:435-504) → `evalFieldPredicate` → @objectstack/formula celEngine (interpret), against the live form record + `previous` + the host predicate scope (`current_user`). A section reaches the same evaluator through its divider row: plugin-form `projectSectionDivider` carries the section\'s `visibleWhen` onto the row (ObjectForm.tsx:1716-1720), and a hidden divider hides the fields it claims (form.tsx:1649-1690). A predicate that faults answers the rule\'s fault constant — shown, not read-only, not required (fieldRules.ts:347-349) — and warns once per predicate source: fail-SOFT-LOG, the face `cel-ui` records for the form view\'s own field and section predicates. UI only: no object field declares these predicates, so nothing on the write path reads them',
    covers: [
      'ui/component.zod.ts:buildObjectFormRuntimeField.visibleWhen',
      'ui/component.zod.ts:buildObjectFormRuntimeField.readonlyWhen',
      'ui/component.zod.ts:buildObjectFormRuntimeField.requiredWhen',
      'ui/component.zod.ts:buildObjectFormSection.visibleWhen',
    ],
    note: 'Separate from `cel-ui`, which classifies the FORM VIEW\'s field and section `visibleWhen` with the same evaluator and the same fault face, because these are a page block\'s own declarations and include `readonlyWhen` / `requiredWhen`, which `cel-ui`\'s visibility summary does not describe; and separate from `cel-field-rule`, whose OBJECT-field rules the server also enforces on write. ⛔ NOT MEASURED HERE: the renderer was read at the pin, not run.',
  },
  {
    id: 'cel-form-block-option-visible',
    summary: '`object-form` page-block inline option gating (an inline field\'s options[].visibleWhen)',
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'fail-soft-log',
    enforcement: 'console (objectui) form renderer (components/src/renderers/form/form.tsx:2934-2944) and the option widgets SelectField / MultiSelectField / RadioField / CheckboxesField → useCascadingOptions → resolveCascadingOptions → resolveVisibleOptions (core/src/evaluator/optionRules.ts:97-110) → evalFieldPredicate → @objectstack/formula celEngine (interpret), per OPTION against the live form record + the host predicate scope, with fallback TRUE: a faulting predicate leaves the option OFFERED and warns. UI gating only — an inline option binds no object column, so the rule validator that re-checks an OBJECT field\'s option on write (`cel-select-option-visible`) never sees it',
    covers: ['ui/component.zod.ts:buildObjectFormRuntimeOption.visibleWhen'],
    note: 'The `cel-action-param-option-visible` shape — the option widgets narrowing a list — on a page block\'s inline field, and a separate row from `cel-form-block-field-rule` because the evaluator path differs. ⛔ NOT MEASURED HERE: the renderer and the widgets were read at the pin, not run.',
  },
  {
    id: 'cel-flow',
    summary: 'flow / loader branching + filter predicates',
    dialect: 'cel', mode: 'interpret', state: 'enforced', failPolicy: 'throw',
    enforcement: '@objectstack/formula celEngine (interpret) via the automation runtime',
    covers: [
      'automation/flow.zod.ts:FlowEdgeSchema.condition',
      // `automation/sync.zod.ts:condition` (custom validation predicates on
      // the L1 "Simple Sync" DataSyncConfig) left with the whole file in
      // #4738 — the L1 layer was narrative-only, so no engine ever evaluated
      // that predicate. Connector-attached sync (`ConnectorSchema.syncConfig`)
      // declares no CEL surface to re-point this cover at. It did declare a
      // cron one — `syncConfig.schedule` — invisible to discovery when that
      // was written, classified by `cron-declared-unwired` from #15027, and
      // retired under ADR-0049 at #16320 (nothing ever evaluated it).
      // `kernel/metadata-loader.zod.ts:filter` (on MetadataLoadOptions and
      // MetadataExportOptions) was removed with the rest of that file's
      // zero-consumer duplicate envelope family in #4411. The surviving
      // `system/metadata-persistence.zod` copies of those options never
      // declared a `filter` — so no loader predicate was ever evaluated
      // through this surface, and there is nothing to re-point at.
    ],
  },

  // ── CRON dialect (#15027) ─────────────────────────────────────────────────
  // Discovery was blind to `CronExpressionInputSchema` until the roster in the
  // companion test grew, so every row below is a FIRST classification, not an
  // update. Each `enforcement` names what was actually found by walking out
  // from the declaration; where the walk found no evaluator, the row says so
  // and takes a non-`enforced` state rather than borrowing a neighbour's.
  {
    id: 'cron-job-schedule',
    summary: 'declarative background-job cron schedule (CronSchedule.expression)',
    dialect: 'cron', mode: 'interpret', state: 'enforced', failPolicy: 'throw',
    // The lowering seam and its containment are #4567; croner, not cron-parser,
    // is the library behind the adapter.
    enforcement:
      'runtime/job-schedule.ts `toBoundaryJobSchedule` — the authoring→boundary seam: it lowers the parsed `{dialect:"cron",source}` envelope to the bare cron string the adapter takes, and THROWS naming the job on a non-cron dialect, an AST-only envelope, or a missing/blank source. Called from runtime/app-plugin.ts `start`; the boundary value reaches service-job/cron-job-adapter.ts `CronJobAdapter.schedule` → **croner** `Cron` (db-job-adapter.ts routes the cron variant there and persists the shape onto sys_job). The throw is CONTAINED at the call site, deliberately and visibly: AppPlugin catches per job, logs `Background job FAILED TO SCHEDULE — it will never run` at ERROR with the `jobScheduleFailuresTotal` counter, then reports the failed count — boot continues and the job does not run. Cron SYNTAX is not judged on this path at all: `toBoundaryJobSchedule` only checks dialect/source shape, and a syntactically invalid pattern throws later inside croner, into the same catch',
    covers: ['system/job.zod.ts:CronScheduleSchema.expression'],
    proof: 'packages/runtime/src/job-schedule.test.ts',
    note: 'The ONE cron slot in the spec with a measured evaluator. `@objectstack/formula` cronEngine is NOT on this path — it has zero consumers outside packages/formula, and the five other cron slots once declared beside this one (the former `cron-declared-unwired` row: export schedules, flow schedule state, connector sync, cache warmup, DR backup/test) never reached it either; they were retired under ADR-0049 as declared-but-never-evaluated.',
  },
  // `cron-knowledge-refresh` sat here until the `knowledge_source` type's
  // admission retired its one position, `ai/knowledge-source.zod.ts`
  // `KnowledgeRefreshPolicySchema.cron` (ADR-0161 K6, #37304: nothing ever
  // scheduled it; the key is a tombstone that names its migration).
  // `cron-declared-unwired` sat here until #16320 retired every position it
  // covered under ADR-0049 (the #15954 ruling, decision batch #56, option A —
  // retire — per family): `api/export.zod.ts` `ScheduledExportSchema.cronExpression`
  // / `ScheduleExportRequestSchema.cronExpression`, `automation/execution.zod.ts`
  // `ScheduleStateSchema.cronExpression`, `integration/connector.zod.ts`
  // `DataSyncConfigSchema.schedule`, `system/cache.zod.ts` `CacheWarmupSchema.schedule`,
  // and `system/disaster-recovery.zod.ts` `BackupConfigSchema.schedule` /
  // `DisasterRecoveryPlanSchema.schedule` (the DR `testing` block). Each key was
  // DELETED OUTRIGHT — no `retiredKey()` tombstone, no D2 conversion and no D3
  // semantic entry (maintainer ruling 2026-09-10 on the retirement PR) — so there is
  // no `CronExpressionInputSchema` member left at any of the seven, discovery (by
  // roster name) no longer sees them and every cover would read STALE; the row is
  // deleted rather than re-pointed, the `mapping.zod.ts:expression` (#5552) /
  // `element:form.onSubmit` (#9249) way. What the row recorded — PARSE ONLY, no
  // evaluator found for any of the five keys, `failPolicy: 'unevaluated'` — became
  // the retirement's reason, stated at each deletion site in the schema source; it
  // reaches no ADR-0087 entry, because the ruling registered none. The two cron rows
  // above are the whole cron dialect now: one evaluated slot, one
  // experimental-by-design.

  // ── TEMPLATE dialect (#15027) ─────────────────────────────────────────────
  {
    // The apparent owner was #14797 (closed completed), delivered by PR #14819.
    id: 'template-prompt',
    summary: 'AI prompt-template system/user prompts (PromptTemplate.system, .user) — `{{var}}` interpolation',
    dialect: 'template', mode: 'interpret', state: 'experimental', failPolicy: 'unevaluated',
    enforcement:
      'PARSE ONLY — `TemplateExpressionInputSchema` refuses a blank/non-string, non-envelope value and normalizes to `{dialect:"template",source}`; NO EVALUATOR FOUND. `PromptTemplateSchema` has no consumer outside packages/spec (measured 2026-09-04), so nothing interpolates the `{{var}}` holes and nothing checks that the declared `variables` match them',
    covers: [
      'ai/model-registry.zod.ts:PromptTemplateSchema.system',
      'ai/model-registry.zod.ts:PromptTemplateSchema.user',
    ],
    // Ruling: #15954 (decision batch #56, option B for the template family). The tracker ids live
    // here, not in the string: `note` is runtime prose (check:doc-authoring, cross-package prose-id leg).
    note: 'EXPERIMENTAL — declared prompt templates with no runtime evaluator (ADR-0049), and MARKED as such at the declaration under the marking ruling (option B: this pair is marked, NOT retired). Both positions this row covers — `PromptTemplateSchema.system` and `PromptTemplateSchema.user` — now carry the `[EXPERIMENTAL — not enforced]` prefix in their own `.describe()`, stating that no runtime renders or executes the template today, so an author reading the generated reference page gets the same verdict this row records instead of having to find this ledger. The marking is PROSE ONLY: `.user` remains REQUIRED (no `.optional()`) and `.system` keeps the `.optional()` it already had — optionalising or retiring a required key is parse-breaking and is its own card. Ownership was checked before classifying rather than assumed: the card that appeared to own these keys is closed as completed, and its delivered diff (`d355c361157`) touched exactly one file, `skills/objectstack-ai/SKILL.md` — it corrected a prose clause that called these keys CEL, and never owned a ledger row. No open card owns them.',
  },
  {
    id: 'template-title-format',
    summary: 'object record-title template (Object.titleFormat, deprecated → nameField per ADR-0079)',
    dialect: 'template', mode: 'interpret', state: 'experimental', failPolicy: 'unevaluated',
    enforcement:
      'PARSE ONLY in this repo — `TemplateExpressionInputSchema` refuses a blank/non-string, non-envelope value. The KEY has a build-time reader that is NOT an evaluator: lint/validate-record-title.ts `validateRecordTitle` (wired into authoring-rules.ts, run by `os build` / `os lint` / the MCP authoring surface) reports every declaration as `title-format-retired`, an advisory WARNING steering the author to `nameField` — it reads that the key is present and never looks at the template text. The server-side title resolver deliberately does NOT read it: spec/src/data/display-name.ts `objectTitleCompleteness` / `resolveRecordDisplayName` resolve `nameField` then the `displayNameField` alias then a derivation, and ADR-0079 states the reason (render-only; the server can neither return nor query it)',
    covers: ['data/object.zod.ts:ObjectSchemaBase.titleFormat'],
    note: 'EXPERIMENTAL, and the state is a deliberate split between two questions. `packages/spec/liveness/object.json` classifies the KEY `live` with the note "objectui ({{record.field}} interpolation)" — that ledger asks whether anything READS the key, and the answer is yes. THIS ledger asks what EVALUATES the expression and under which fail policy, and the only interpolation site named is in the sibling repo objectui, which is not in this checkout: ⛔ NOT measured here, so it is not written into `enforcement` as if it had been. Marking the row `enforced` on a second-hand reading is exactly the invented cell this ledger exists to prevent; marking it `removed` would contradict a governed ledger that measured more than I could. Re-state as `enforced` when someone measures the objectui site — or as `removed` when ADR-0079 retires the key.',
  },
  {
    // #24798 (ruling B, the spec half): `confirmText` became a `template` slot over a closed scope.
    id: 'template-bulk-confirm-text',
    summary: 'list-view bulk action confirm sentence (BulkActionDef.confirmText) — `{{ count }}` and `{{ <param> }}` template holes over a closed scope',
    dialect: 'template', mode: 'interpret', state: 'experimental', failPolicy: 'unevaluated',
    enforcement:
      'PARSE ONLY in this repo — `ui/bulk-action.zod.ts` types the slot with `templateExpressionInput` (the input `TemplateExpressionInputSchema` takes, with refusals prescribing `{{ count }}`), normalizing a bare string to `{dialect:"template",source}` and, for 18.x, still accepting a blank string as written. NO EVALUATOR FOUND here: the sentence is drawn by the console\'s bulk dialog in the sibling objectui repo, not in this checkout, and filling its holes is the renderer half of the ruling. At build and at the publish gate `validateStackExpressions` judges it — `closedScopeTemplateRefusal` over the roots `bulkConfirmTemplateRoots(def)` declares (`count` and the def\'s params by name), then `validateExpression(\'template\', …)` — and every finding is an ERROR: `objectstack validate` / `compile` fail and the publish gate answers 422, while the parse still accepts what it accepted (a blank string included), so a stored view keeps loading until its next save',
    covers: ['ui/bulk-action.zod.ts:BulkActionDefSchema.confirmText'],
    note: 'EXPERIMENTAL until the console fills the holes. The spec half declares the slot, its closed scope and the display-value rule a param hole renders; the console half — the dialog rendering the slot through the formula template engine, `count` first and the param roots second — lands in objectui, and this row is re-stated as `enforced` with the fail policy that renderer has once it is measured there. Until then a hole reaches the screen as literal text, as it did before the slot was typed.',
  },
  // #24814 (ruling A): an action's copy — `confirmText`, `successMessage`, `errorMessage` — became a
  // `template` slot over the closed scope the console's runner binds, on a registered action
  // (`actionObject`, which `InlineActionSchema` picks) and on the three page action rows.
  {
    id: 'template-action-confirm-text',
    summary: 'action confirm sentence (Action.confirmText, and the page action rows\' `confirmText`) — `{{ record.* }}` holes, and `{{ params.* }}` beside static values',
    dialect: 'template', mode: 'interpret', state: 'enforced', failPolicy: 'fail-soft-log',
    enforcement:
      'PARSE, measured here: `ui/action-copy-template.ts` `actionCopyTemplateSlot` around `templateExpressionInput`, built at each declaring file, normalizes a bare string to `{dialect:"template",source}`, keeps a blank string as written and (on `Action`) the inline locale map. BUILD-TIME GATE, measured here: lint/validate-action-copy-templates.ts `actionCopyTemplateIssues`, run by `validateStackExpressions` at `objectstack validate` / `compile` and the publish gate (`action`, `object` and `page` writes), judges each sentence with `closedScopeTemplateRefusal` over `actionConfirmTemplateRoots(action)` and then `validateExpression(\'template\', …)` — every finding an ERROR (the publish gate answers 422), a `${…}` token in a sentence with no `{{ }}` hole included. EVALUATOR: console (objectui) `ActionRunner.confirmMessage` → `fillTemplateHoles` → @objectstack/formula `templateEngine.evaluate` over `record` (the dispatched row, else the context record) and `params` (the static values), read in the `ui/` tree (`ui/packages/core/src/actions/ActionRunner.ts`); a sentence the engine refuses is shown as written, an unbound hole prints empty, and a sentence with no `{{ }}` hole is shown as written, a `${…}` token in it included',
    covers: [
      'ui/action.zod.ts:actionObject.confirmText',
      'ui/component.zod.ts:ActionButtonPropsSchema.confirmText',
      'ui/component.zod.ts:ActionIconPropsSchema.confirmText',
      'ui/component.zod.ts:actionContainerMemberShape.confirmText',
    ],
    note: 'Soft on both faces — a refused sentence reads as written and an unbound root as a blank fragment — which is why the doors name both ahead of time. Refused at the doors, not at the parse: each such sentence parsed while the key was a plain string, so a stored one keeps loading until its next save. ⛔ NOT MEASURED HERE: the runner was read at the pin, not run, and the `-log` half of `fail-soft-log` (no log line was found on either face).',
  },
  {
    id: 'template-action-success-message',
    summary: 'action success toast (Action.successMessage, and the page action rows\' `successMessage`) — `{{ result.* }}` and `{{ record.* }}` holes',
    dialect: 'template', mode: 'interpret', state: 'enforced', failPolicy: 'fail-soft-log',
    enforcement:
      'PARSE and BUILD-TIME GATE: the same as `template-action-confirm-text`, over `ACTION_SUCCESS_TEMPLATE_ROOTS` (`result`, then `record`). EVALUATOR: console (objectui) `ActionRunner.composeSuccessMessage` → `fillTemplateHoles` → @objectstack/formula `templateEngine.evaluate` over `result` (the payload the handler answered) and `record`, read in the `ui/` tree; `outcomeMessages[outcome]` outranks it, a blank sentence falls to the runner\'s default text, and a sentence with no `{{ }}` hole is shown as written, a `${result.*}` token in it included',
    covers: [
      'ui/action.zod.ts:actionObject.successMessage',
      'ui/component.zod.ts:ActionButtonPropsSchema.successMessage',
      'ui/component.zod.ts:ActionIconPropsSchema.successMessage',
      'ui/component.zod.ts:actionContainerMemberShape.successMessage',
    ],
    note: 'The platform\'s own sentences (`sys_invitation` / `sys_member` / `sys_organization` / `sys_user` `invite_user`, the nine `sys_approval_request` decisions) were converted from `${result.*}` to `{{ result.* }}` on the same change. `outcomeMessages` is NOT this row: it is `template-action-outcome-message`. ⛔ NOT MEASURED HERE: the runner was read at the pin, not run, and the `-log` half of `fail-soft-log`.',
  },
  // #27948 (ruling A, step 2): the param dialog's copy (`description`, each param's `helpText`)
  // and each `outcomeMessages` entry joined the family, over the roots of the key each stands beside.
  {
    id: 'template-action-dialog-copy',
    summary: 'action param dialog copy (Action.description, ActionParam.helpText) — `{{ record.* }}` holes',
    dialect: 'template', mode: 'interpret', state: 'enforced', failPolicy: 'fail-soft-log',
    enforcement:
      'PARSE and BUILD-TIME GATE: the same as `template-action-confirm-text`, over `actionConfirmTemplateRoots(action)` (`record`; a registered action\'s `params` is the input list, which binds nothing); `helpText` takes no inline locale map. EVALUATOR: console (objectui) `ActionRunner` hands the param-collection handler the action and params with each envelope reduced to its text (`dialogCopyOf`) and an `interpolate` (`dialogCopyFiller`) that fills a `{{ }}` sentence through `fillTemplateHoles` → @objectstack/formula `templateEngine.evaluate` over `record` and static `params`, read in the `ui/` tree (`ui/packages/core/src/actions/ActionRunner.ts`); a sentence with no `{{ }}` hole keeps the transitional `${…}` reading, so stored copy written before the migration reads as before',
    covers: [
      'ui/action.zod.ts:actionObject.description',
      'ui/action.zod.ts:ActionParamSchema.helpText',
    ],
    note: 'Refused at the doors, not at the parse: a `${…}` sentence parsed while the keys were plain strings, so a stored one keeps loading until its next save. ⛔ NOT MEASURED HERE: the runner was read in the `ui/` tree\'s pins, not run against a server, and the `-log` half of `fail-soft-log`.',
  },
  {
    id: 'template-action-outcome-message',
    summary: 'action per-outcome success toast (Action.outcomeMessages entries) — `{{ result.* }}` and `{{ record.* }}` holes',
    dialect: 'template', mode: 'interpret', state: 'enforced', failPolicy: 'fail-soft-log',
    enforcement:
      'PARSE and BUILD-TIME GATE: the same as `template-action-success-message`, per entry, at `outcomeMessages.<outcome>`, over `ACTION_SUCCESS_TEMPLATE_ROOTS` (`result`, then `record`). EVALUATOR: console (objectui) `ActionRunner.composeSuccessMessage` picks the entry the answer\'s `outcome` names (its envelope reduced to its text) and fills a `{{ }}` sentence through `fillTemplateHoles` over `result` and `record`, read in the `ui/` tree; a blank entry falls to `successMessage`, and a sentence with no `{{ }}` hole keeps the transitional `${result.*}` reading',
    covers: ['ui/action.zod.ts:actionObject.outcomeMessages'],
    note: 'The platform\'s own entries (the invite actions\' `sent` / `link_only`, the role change\'s `permission_set_granted`) were converted from `${result.*}` to `{{ result.* }}` on the same change. ⛔ NOT MEASURED HERE: the runner was read in the `ui/` tree\'s pins, not run against a server, and the `-log` half of `fail-soft-log`.',
  },
  {
    id: 'template-action-error-message',
    summary: 'page action row failure toast (the rows\' `errorMessage`) — a `template` slot that binds no root',
    dialect: 'template', mode: 'interpret', state: 'experimental', failPolicy: 'unevaluated',
    enforcement:
      'PARSE ONLY in this repo — the rows type the key with the same `template` slot as `template-action-confirm-text`, over `ACTION_ERROR_TEMPLATE_ROOTS`, which is EMPTY. NO EVALUATOR FOUND: the console\'s action runner shows an authored `errorMessage` as written (its envelope\'s `source`) and fills no hole, read at the pinned `.objectui-sha`. At build and at the publish gate the action copy pass names every hole and every `${…}` / `{…}` token in it as literal text, an ERROR',
    covers: [
      'ui/component.zod.ts:ActionButtonPropsSchema.errorMessage',
      'ui/component.zod.ts:ActionIconPropsSchema.errorMessage',
      'ui/component.zod.ts:actionContainerMemberShape.errorMessage',
    ],
    note: 'EXPERIMENTAL until a scope is ruled for the failure toast. `Action.errorMessage` (the registered action\'s) is NOT typed: it stays an `I18nLabel`, outside this family by the ruling, so it declares no expression surface.',
  },
  {
    id: 'template-notify-content',
    summary: 'flow `notify` node inline content (NotifyConfig.title, .message) — `{{ }}` template holes rendered per run by the formula template engine',
    dialect: 'template', mode: 'interpret', state: 'enforced', failPolicy: 'throw',
    enforcement:
      'service-automation/builtin/notify-node.ts `execute`: `parseNodeConfig` parses the RAW config against `NotifyConfigSchema` first, and the parse normalizes a bare string to `{dialect:"template",source}` and refuses a single-brace `{token}` left from the 17.x dialect (`flow-text-slot-template.ts`, ADR-0032 D3); then `renderTextSlot(cfg.title?.source, variables)` and the same for `message` — builtin/template.ts `renderTextSlot` → `@objectstack/formula` `templateEngine.evaluate` over `textTemplateScope(variables)` (each flow variable a root, a dotted node-output key nested), which fills `{{ path }}` / `{{ path | formatter }}` holes only. The rendered text goes out as `payload.title` / `payload.body` through the messaging service `emit`. On a fault: a malformed value (not a string or a template envelope, a blank bare string, a foreign-dialect envelope, an envelope with no non-blank `source`, a single-brace token) is refused by that parse as a guard (`refuseNode`), so the run fails at the node and no `fault` edge routes it; a hole that does not compile (logic, an unknown formatter, unbalanced delimiters) THROWS `FlowTextTemplateError`, a marked guard refusal, failing the run the same way; and a `title` that renders empty fails the node (`notify: title is required`). NOT a throw: a hole whose path resolves to nothing renders as empty text with no log, so a `message` goes out with the gap. `registerFlow` and `os validate` (`expression-invalid`, error) refuse a single-brace token with its hole spelling and compile every hole (`validateExpression(\'template\', …)`), so a flow that registers is one whose text slots compile; `os validate` also warns on an unknown `{{ record.x }}` head (`validate-flow-template-paths`)',
    covers: [
      'automation/io-node-config.zod.ts:NotifyConfigSchema.title',
      'automation/io-node-config.zod.ts:NotifyConfigSchema.message',
    ],
    proof: 'packages/services/service-automation/src/builtin/notify-template-slots.test.ts',
    note: 'The renderer is `@objectstack/formula` templateEngine since protocol 18 (ADR-0032 D3) — the `{{ }}` dialect the messaging/email renderers also read — through `renderTextSlot`, the one text renderer a screen `title` / `description` and a refusing `end` `message` share. `throw` is the ADR-0058 D5 flow tier and describes the faults the cell names as refusals; the silent half (an unresolved hole rendering empty) is stated in the cell rather than rounded into the tier.',
  },
  {
    id: 'cel-advanced-policy',
    summary: 'advanced security / versioning policy conditions',
    dialect: 'cel', mode: 'interpret', state: 'experimental', failPolicy: 'unevaluated',
    enforcement: '(no runtime consumer yet)',
    covers: [
      'kernel/plugin-security-advanced.zod.ts:PluginPermissionSchema.condition',
      'kernel/plugin-versioning.zod.ts:MultiVersionSupportSchema.condition',
    ],
    note: 'EXPERIMENTAL — declared policy conditions with no runtime evaluator yet (ADR-0056 D8 / ADR-0049 tracking). This row is why `unevaluated` was minted: it carried `fail-closed` — a RUNTIME refusal — while its own `enforcement` cell said `(no runtime consumer yet)`, so on a security-flavoured row the ledger read as a security guarantee over a slot nothing evaluates. `fail-closed` here was the one borrowing with a consequence past legibility, and spreading it to the other four unwired rows was refused for that reason.',
  },
];
