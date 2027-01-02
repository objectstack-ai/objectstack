/**
 * @objectstack/formula
 *
 * Canonical expression engine for ObjectStack. CEL (Common Expression
 * Language) is the default dialect; `js` and `cron` are dispatched to
 * dedicated plugin engines.
 *
 * @see docs/adr/0032-unified-expression-layer.md — "one CEL language"
 * @see ROADMAP.md M9 "Expression Unification"
 */

export { ExpressionEngine, getEngine, hasDialect, register } from './registry';
export { celEngine, DEFAULT_LIMITS } from './cel-engine';
// #3447 P2 — root-identifier extraction for closed-root evaluation sites
// (approval `expression` approvers): lint and the runtime pre-check share this
// one helper so what they accept can never drift.
export { collectCelRootIdentifiers } from './cel-engine';
export type { CelRootIdentifiersResult } from './cel-engine';
// #6128 — the strict-environment "does this identifier resolve?" oracle, the
// same one `validateExpression` gives its `record`-scoped bare-ref verdict from.
// Published for the same reason as `collectCelRootIdentifiers` above: a lint
// rule whose surface declares a DIFFERENT root set (`@objectstack/lint`'s
// view/page visibility gate binds `current_user` / `page` on top of
// SCOPE_ROOTS) needs this exact answer, and the alternative — rebuilding a
// strict `Environment` in the consumer — is the private-front-end mistake
// #4812 removed from that very package. One oracle, one answer to "what
// resolves", whichever surface is asking.
export { firstUndeclaredReference } from './cel-engine';
// #6713 — the namespace-root baseline itself. A surface binding a CLOSED set of
// roots must name the ones it does NOT bind, and that complement is this list
// minus the surface's own allowlist; a hand-copied denylist in the consumer
// cannot track additions here (21 roots were sitting in that gap when
// `@objectstack/lint`'s field-level `*When` gate was measured). Note the
// declaredness oracle above cannot substitute: it also declares CEL's TYPE
// names, so `type(record.x) == string` resolves `string` — legal CEL that
// membership of this list separates from an unbound namespace and the oracle
// does not.
export { SCOPE_ROOTS } from './cel-engine';
// #4812 — the canonical parse-to-AST entry. Any consumer that needs the AST of
// an authored CEL source takes it from here, so "what parses" has exactly ONE
// answer across build, lint and runtime. Building a private `new Environment()`
// instead silently opts out of the platform's rewrite AND its bounds.
export { parseCelToAst } from './cel-engine';

/**
 * Print a CEL AST back to surface syntax — the inverse of `parseCelToAst`, and
 * the lossless recovery path for an `ast`-only envelope that #15811's
 * evaluated-slot narrowing refuses. `null` when the value is not a CEL AST this
 * platform can round-trip.
 */
export { printCelAst } from './cel-engine';
export type { CelAstNode } from './cel-engine';
// #6132 — the reason-carrying sister entrance. Same front end, same verdict,
// but it says WHICH of the platform's bounds a source blew instead of
// collapsing "over budget" and "not valid CEL" into the same `null`. A caller
// that REFUSES on a refusal (the RLS/sharing pushdown path does, fail-closed)
// needs the difference to tell the author what to fix.
export { parseCelToAstWithReason } from './cel-engine';
export type {
  CelBoundsOverrun,
  CelLimitKey,
  CelParseResult,
  ParseCelToAstOptions,
} from './cel-engine';
export { cronEngine } from './cron-engine';
export {
  templateEngine,
  TEMPLATE_FORMATTERS,
  MAIL_TEMPLATE_FORMATTERS,
  formatValue,
  // Whether a hole reads a variable bound under a name, and the plain name a raw
  // text makes: one copy, read by `@objectstack/lint` and Studio's name boxes.
  exampleTemplateReadableName,
  isTemplateReadableName,
  toTemplateReadableName,
  judgeHoleFormatter,
  CURRENCY_ARGUMENT_RULE,
  // `option:object.field`, a mail template's own formatter: the rule sentence
  // and the parse of its argument.
  OPTION_ARGUMENT_RULE,
  optionFieldReference,
  // An `option` hole with no label table for its `object.field` is refused
  // with this sentence by every renderer, never printed as stored.
  optionTableRefusal,
  currencyCodePath,
  currencyCodeValueRefusal,
  // A `currency` hole with no argument formats in the tenant default currency the
  // caller supplies; with none, every renderer refuses it with this sentence.
  currencyDefaultRefusal,
} from './template-engine';
export type {
  OptionFieldReference,
  OptionLabelTable,
  TemplateHoleDialect,
  TemplateHoleGrammarRefusal,
  TemplateHoleGrammarRule,
} from './template-engine';
// The mail template hole grammar — one copy, read by `@objectstack/plugin-email`'s
// renderer, the placement judge below and `@objectstack/lint`'s grammar rule.
export { mailHolePattern, parseMailHole, judgeMailHoleGrammar, optionObjectUnregisteredPlatform } from './mail-hole-grammar';
export type { ParsedMailHole, MailHoleGrammarFinding, MailHoleGrammarOptions } from './mail-hole-grammar';
// #25189 — where a hole may sit in a mail template's HTML face (ruling
// 6335348115 on #25082, F1 A2 / F3 C2). Here because both readers already
// depend on this package and on nothing else they share: `@objectstack/lint`'s
// authoring rule, and `@objectstack/plugin-email`'s built-in template pin,
// which also holds this grammar to the renderer's.
export {
  judgeMailHtmlHoles,
  MAIL_HTML_SUPPORTED_PLACEMENTS,
  MAIL_HTML_PLACEMENT_LABELS,
  MAIL_HTML_SUPPORTED_SHAPES,
} from './mail-html-hole-placement';
export type { MailHtmlHole, MailHtmlHolePlacement, MailHtmlHoleJudgeOptions } from './mail-html-hole-placement';
export { registerStdLib, buildScope, registerPermissionPredicate, registerCapabilityPredicate, declaresOptions, declaresOptionsOnceServed, isUnparseableDate } from './stdlib';
export type { PermissionBinding } from './stdlib';
// objectui#4421 / batch #147 — the permission predicate's data door,
// `toEvalPermissions`, is served by `@objectstack/formula/eval-permissions`, NOT
// by this entry. It parses with `EffectiveObjectPermissionSchema`, and a static
// import of `@objectstack/spec/security` here is an edge a browser bundle follows
// whether or not anything calls the function (#40029): it put that subpath and
// zod's schema graph on the console's first load. `main-entry-spec-edges.test.ts`
// holds this entry's import graph to that. ⛔ No re-export here, not even a
// deprecated one: it would put the edge back.
// #18682 — relationship traversal in predicates. The static half: which
// reference fields an authored predicate reads through, and which shapes cannot
// be served as written. Published because two layers ask the same question and
// must get the same answer: `@objectstack/lint` reports the conflicting shapes
// to the AUTHOR, and ObjectQL's `checkPredicate` refuses them again in the
// ENGINE — independently, because no runtime package imports lint, so metadata
// authored through Studio, written straight to `sys_metadata` or produced by an
// agent never meets the author-side check (ADR-0124: a client-side direction is
// never the whole answer). The engine also uses the hop list to preload exactly
// the named related fields before evaluation. A second implementation of the
// analysis in either consumer is how the two accepted sets fork.
export {
  analyzeRelationshipTraversals,
  findTraversalConflicts,
  DEFAULT_TRAVERSAL_ROOT,
} from './relationship-traversal';
export type {
  RelationshipTraversalAnalysis,
  TraversalConflict,
  TraversalConflictKind,
  TraversalSubject,
} from './relationship-traversal';
// [#33100] The order an object's formulas are computed in, and the formulas
// on a cycle — one answer for the engine's read plan and the authoring lint.
export { formulaReadOrder, formulaCycleMessage } from './formula-read-order';
export type { FormulaReadOrder } from './formula-read-order';
export { resolveSeed, resolveSeedRecord } from './seed-eval';
export { normalizeExpression, normalizeExpressionTree } from './normalize';
// ADR-0058 — canonical CEL → FilterCondition pushdown compiler (one AST,
// two backends). Replaces the regex/celToFilter front-ends in plugin-security
// and plugin-sharing; honours ADR-0055 (no subquery / no cross-object traversal).
export { compileCelToFilter, isPushdownableCel, lowerCelAst } from './cel-to-filter';
export type { CelFilterCompileResult, CelFilterCompileOptions, CelFilterFailReason, CelFilterFieldTypes } from './cel-to-filter';
// #6132 — the dated switch governing what the pushdown path does with a
// predicate that overruns `DEFAULT_LIMITS`: compile-and-WARN during 17.0.0-rc.x,
// refuse (⇒ `RLS_DENY_FILTER`) from v17 GA. See `cel-pushdown-limits.ts` for the
// one line that moves at GA.
export { CEL_PUSHDOWN_LIMITS_MODE, celPushdownLimitsMode, setCelPushdownLimitsModeForTests } from './cel-pushdown-limits';
export type { CelPushdownLimitsMode } from './cel-pushdown-limits';
export { __resetPushdownLimitWarnings } from './cel-to-filter';
// ADR-0056 D4 / ADR-0058 D1 — the RLS predicate shape gate and its legacy
// SQL→CEL bridge. Hoisted out of plugin-security in #4983 so the runtime that
// enforces the predicate and the authoring gate that rejects it share ONE
// definition: `@objectstack/lint` may depend on this package and never on a
// runtime, so the alternative was forking the bridge, whose `=`/`IN` boundary
// conditions ARE the red/green line.
export { isSupportedRlsExpression, sqlPredicateToCel } from './rls-predicate';
export { matchesFilterCondition } from './matches-filter';
// #20355 — the write check's comparison-class rule: the spec's cross-field
// classification, judged over a filter against the object's declared columns,
// and the reader a caller uses to log the refused comparison server-side.
export { crossFieldClassRefusalCarriedBy, findCrossFieldClassRefusal } from './matches-filter';
export type { CrossFieldClassRefusal, MatchesFilterOptions } from './matches-filter';
// #13594 — the function-EXISTENCE verdict, isolated from the rest of what
// cel-js's `check()` has an opinion about. Published for the same reason as
// `firstUndeclaredReference` above and under the same discipline: the answer to
// "does the environment register this name?" is the environment's to give, the
// environment is package-internal (`buildEnv`), and the alternative — a consumer
// keying a gate on the advertised `CEL_STDLIB_FUNCTIONS` catalog — was measured
// to refuse 37 names that resolve and evaluate today. `@objectstack/lint`'s
// view/page visibility gate is the first consumer (maintainer ruling, director
// batch #21, 2026-08-31). Existence ONLY: a registered name called with the
// wrong arguments, or in the wrong call position, is not reported here.
export { firstUnknownFunctionCall } from './unknown-function';
export type { UnknownFunctionCall } from './unknown-function';
// ADR-0032 — shared validator + introspection (one validator for build,
// registration, and the agent-callable validate_expression tool).
export { validateExpression, introspectScope, expectedDialect, inferExpressionType, nearestName, CEL_STDLIB_FUNCTIONS } from './validate';
// [#36237] The `list-equality` refusal one relationship hop away, for the
// caller that resolves hop targets (`@objectstack/lint`): the hint describes
// the root object's fields only.
export { findHopListEquality } from './validate';
// The one list-membership prescription, per site: the `list-equality`
// refusal's rewrite and the Studio condition builder both spell membership
// with it, so the two cannot disagree on a site.
export { listMembershipSource } from './validate';
export type { ListSubjectRead } from './validate';
export type { FieldRole, ExprInput, ExprSchemaHint, ExprFaultOutcome, ExprValidationError, ExprValidationResult, InferredValueType } from './validate';
// #22727 — the declaration authoring stamps onto a formula field (its
// `returnType`, and for a provably-money result its currency), `inferFormulaReturn`,
// is served by `@objectstack/formula/formula-return`, NOT by this entry: it reads
// `CurrencyConfigSchema`, and a static `@objectstack/spec/data` import here is the
// same first-load edge as the one above (#40029). ⛔ No re-export here. The types
// carry no edge and stay.
export type { FormulaReturnDeclaration, FormulaSourceField } from './formula-return';
// ADR-0144 D5 — the home-amount conversion arithmetic: the engine's write-time
// home projection (`@objectstack/objectql`) and the form's live "≈ home amount"
// preview read this one copy, so the number a form shows before save is the
// number the engine stores.
export { toScaledDecimal, divideToPlaces, formatScaledDecimal, documentDateOf } from './home-amount-arithmetic';
export type { ScaledDecimal } from './home-amount-arithmetic';
// ADR-0158 U7 R2 — the base-quantity conversion arithmetic, on the same exact
// decimals: the engine's write-time projection reads this one copy.
export { baseQuantityByFactor, baseQuantityByRatio, unitRatioFactor, UNIT_FACTOR_PLACES } from './base-quantity-arithmetic';
// ADR-0157 — the working-calendar arithmetic: the calendar service
// (`@objectstack/objectql`) and the working-day formula functions count with
// this one copy, through the one daylight-saving rule. The codes, the column
// names and the `WorkCalendar` shape are `@objectstack/spec/data`'s.
export {
  WorkCalendarUnresolvedError,
  WorkCalendarNotMaintainedError,
  WorkCalendarInvalidError,
  isWorkCalendarRefusal,
  parseWorkPeriods,
  buildWorkCalendar,
  exceptionDayOf,
  calendarDayOf,
  workingPeriodsOn,
  isWorkingDay,
  isWorkingTime,
  addWorkingDays,
  workingDaysBetween,
  addWorkingHours,
} from './work-calendar';
// ADR-0157 D4 — the working-day formula functions: their names, and which
// calendars an expression names, so a caller resolves those calendars before
// it evaluates (`EvalContext.workCalendars`).
export { WORKING_DAY_FUNCTIONS, workCalendarsNotLoadedMessage } from './working-day';
export type { WorkingDayFunction } from './working-day';
export { callsWorkingDayFunction, workingDayCalendarNeeds, computedCalendarCodeMessage } from './working-day-needs';
export type { WorkingDayCalendarNeeds, WorkingDayCodeField } from './working-day-needs';
// The closed set of refusal codes `validateExpression` and
// `collectCelRootIdentifiers` carry beside their English message, with the
// typed params each message interpolates — so a localized author surface keys
// its own catalogue rows to a code instead of translating our sentence.
export { EXPRESSION_REFUSAL_CODES } from './expression-refusal';
export type {
  CelFieldRole,
  CelRootsRefusalCode,
  ExprValidationCode,
  ExpressionRefusal,
  ExpressionRefusalCode,
  ExpressionRefusalParams,
  ExpressionSourceKind,
} from './expression-refusal';
// Ruling 「5395 A」 (objectstack-ai/cloud#5395) — the field-lock verdict and
// the field-rule predicate evaluator it runs through, moved here from
// `@object-ui/core` (which re-exports every name) so a server that links this
// package and no UI package — the in-app assistant writing a record for a
// person — judges `readonly` / `readonlyWhen` / `uiReadonly` /
// `uiReadonlyWhen` (field and object level) with the console's one verdict.
export {
  fieldReadOnlyByHand,
  fieldStaticallyReadOnlyByHand,
  fieldHasConditionalHandLock,
  effectiveUiReadonlyWhen,
  fieldLockPredicates,
  resolveFieldLockState,
} from './field-hand-lock';
export type { FieldHandLockDef, ObjectHandLockDef, FieldHandLockContext, FieldLockFaults } from './field-hand-lock';
export {
  evalFieldPredicate,
  isBlankPredicateText,
  isUnevaluablePredicate,
  UNEVALUABLE_PREDICATE_REASON,
} from './field-predicate';
export type { FieldRulePredicate, FieldPredicateDiagnostic } from './field-predicate';
// objectstack#47671 — which params an action asks for, given what was entered:
// one reading for the console's two param dialogs and the server's param check.
export { judgeActionParamConditions } from './action-param-conditions';
export type {
  ActionParamConditionUser,
  ActionParamConditionVerdict,
  ConditionalActionParam,
} from './action-param-conditions';
export {
  SUBJECT_PERMISSIONS,
  SUBJECT_CAPABILITIES,
  bindSubjectPermissions,
  subjectPermissionsOf,
  bindSubjectCapabilities,
  subjectCapabilitiesOf,
} from './subject-permissions';
export type { SeedValue, SeedPrimitive } from './seed-eval';
export type { DialectEngine, EvalContext, EvalResult, EvalError, EvalPermissions, EvalSystemPermissions, EvalOptionLabels, EvalWorkCalendar, EvalWorkCalendars } from './types';
