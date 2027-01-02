/**
 * CEL dialect engine — wraps `@marcbachmann/cel-js` with the ObjectStack
 * stdlib, bounded execution limits, and result coercion.
 *
 * Why a thin wrapper:
 *
 *  - cel-js returns `BigInt` for ints. The kernel and CRM expect plain
 *    numbers, so we coerce at the boundary.
 *  - cel-js parses dotted names as receiver-typed methods; we register
 *    `now()`, `today()`, `daysFromNow()` as bare functions and let `os.*`
 *    refer to context data only (see {@link buildScope}).
 *  - Bounds (`maxAstNodes`, `maxDepth`, …) are enforced spec-wide so
 *    third-party plugins can't ship runaway predicates.
 */

import { Environment, EvaluationError, ParseError, TypeError as CelTypeError } from '@marcbachmann/cel-js';
import type { ASTNode } from '@marcbachmann/cel-js';
import type { Expression } from '@objectstack/spec';

import { printCel } from './cel-printer';
import { certainDecimalFault, holdsWholeThenDecimal, registerNumberEqualities } from './certain-decimal-fault';
import { wholeValueSpan } from './computed-date-span';
import { optionalArgumentFault } from './optional-argument';
import {
  DATE_TEXT_REACHES, holdsLengthOfTime, registerDateTextEquality, registerDateTextOrdering, registerDateTextSubtraction,
  WHOLE_VALUE_IS_LENGTH_OF_TIME,
} from './date-text-equality';
import type { DateTextReading } from './date-text-equality';
import { buildScope, registerBoundStdLib, registerNumericCoercions, registerStdLib } from './stdlib';
import type { MixedNumberReading, PermissionBinding, StdLibBinding } from './stdlib';
import type { DialectEngine, EvalContext, EvalResult } from './types';
import { WorkCalendarUnresolvedError } from './work-calendar';
import type { CelRootsRefusalCode, ExpressionRefusal } from './expression-refusal';

/**
 * Default execution bounds. Picked conservatively — every metadata-authored
 * expression we've seen is well under these. If you hit them, the expression
 * is too complex for a CEL formula and should move to a hook/action body
 * (`ScriptBody { language: 'js' }`, the L2 sandboxed surface).
 */
export const DEFAULT_LIMITS = {
  maxAstNodes: 256,
  maxDepth: 32,
  maxListElements: 64,
  maxMapEntries: 64,
  maxCallArguments: 16,
} as const;

/**
 * The `Environment` options EVERY ObjectStack CEL evaluation is built with.
 *
 * Named rather than inlined so the stdlib drift pin
 * (`cel-stdlib-drift.test.ts`) can construct the *same* environment it
 * measures. A pin that hand-rebuilt a lookalike would keep passing after these
 * options changed underneath it — measuring an environment nothing evaluates
 * in, which is the exact failure mode the pin exists to prevent.
 *
 * Not re-exported from `index.ts`: package-internal seam, not public API.
 */
export const CEL_ENV_OPTIONS = {
  unlistedVariablesAreDyn: true,
  enableOptionalTypes: true,
  limits: DEFAULT_LIMITS,
} as const;

/** Whose text cel-js is handed: the author's own, or one a rewrite of this file made of it. */
type TextOrigin = 'authored' | 'rewritten';

const originOf = (text: string, authored: string): TextOrigin => (text === authored ? 'authored' : 'rewritten');

/**
 * The bounds a text is judged by (#46989). The author's text gets
 * {@link DEFAULT_LIMITS}. A rewritten one gets the depth the rewrites can add to it
 * and nothing else, so no formula is refused for a wrapper its author did not write.
 *
 * ⚠️ That is no way past the author's bound, on one condition: nothing rewrites the
 * author's text before it has parsed as `authored`. {@link rewriteTree} hands back
 * the text it was given when that fails, and the rewrites for one row run only once
 * the text has run. So a text that differs from the author's was made from one that
 * fits. ⛔ Never call the author's text `rewritten`.
 *
 * How much the rewrites add: each level of the author's text holds one expression,
 * and `dyn(…)` goes around a level's expression at most twice, once beside `null`
 * ({@link rewriteNullableTernary}) and once as a typed operand
 * ({@link withComparisonsByValue}). `date(…)` and `double(…)` go around a field read
 * alone, once. {@link printCel} writes no bracket the author did not need.
 */
const LIMITS_OF = {
  authored: DEFAULT_LIMITS,
  rewritten: { ...DEFAULT_LIMITS, maxDepth: 3 * DEFAULT_LIMITS.maxDepth + 1 },
} as const;

/**
 * Build the evaluation `Environment` — cel-js's own global registrations plus
 * {@link registerStdLib} and {@link registerNumericCoercions}.
 *
 * Exported (package-internal; NOT in `index.ts`) so the stdlib drift pin reads
 * the authoritative environment through the same constructor the engine uses
 * ({@link buildEnvReading}, which also builds the shared evaluation environment).
 *
 * `permissionBinding` is the acting subject plus its effective object
 * permissions and held system capabilities, pinned for this one evaluation
 * (see `PermissionBinding`). Every caller that is not evaluating —
 * `compile()`, the drift pin, the function-existence oracle — omits it, and
 * that is exactly right: it changes what `can` / `hasCapability` ANSWER, never
 * whether they EXIST, so the set of registered
 * names is identical with and without it and a publish-time verdict can never
 * disagree with the runtime about which names resolve.
 */
export function buildEnv(
  now: () => Date,
  timezone = 'UTC',
  permissionBinding?: PermissionBinding,
): Environment {
  const pinned: StdLibBinding = { now, timezone, permissionBinding };
  return buildEnvReading(() => pinned);
}

/**
 * The one constructor behind {@link buildEnv} and the shared evaluation
 * environment: the same options and the same registrations, with the stdlib
 * reading its `now`, timezone, permission binding and option labels through
 * `read`. `mixed` is what the type check says of a whole number with a decimal:
 * only {@link leftOperandReading} and {@link compileEnv} ask for another than
 * the default.
 */
function buildEnvReading(
  read: () => StdLibBinding, mixed?: MixedNumberReading, origin: TextOrigin = 'authored',
): Environment {
  const env = new Environment({ ...CEL_ENV_OPTIONS, limits: LIMITS_OF[origin] });
  return registerNumericCoercions(registerBoundStdLib(env, read), mixed);
}

/**
 * What the shared evaluation environment's stdlib answers from outside any
 * evaluation: no permission binding, so `can` / `hasCapability` refuse exactly
 * as an environment built without one does. No function of that environment
 * runs outside `celEngine.evaluate`, which always sets its own binding.
 */
const UNBOUND: StdLibBinding = { now: () => new Date(), timezone: 'UTC', permissionBinding: undefined };

/**
 * The binding of the evaluation now running on an {@link EvaluationReading}, or
 * {@link UNBOUND} when none is.
 *
 * `celEngine.evaluate` saves it, sets its own and restores the saved one in a
 * `finally`, so a nested evaluation and a thrown one both leave the outer
 * binding exactly as it was, and no binding outlives its evaluation.
 *
 * Every evaluation runs to completion inside `evaluate`: cel-js goes
 * asynchronous only for a function registered as async, and this environment
 * registers none. A Promise-valued scope value is refused (`Unsupported type:
 * Promise`, a `runtime` fault), so no continuation ever reads the slot later.
 */
let activeBinding: StdLibBinding & { readonly dateText?: DateTextReading } = UNBOUND;

/** An evaluation environment with the programs parsed on it. */
interface EvaluationReading {
  readonly env: Environment;
  readonly programs: Map<string, ReturnType<Environment['parse']>>;
}

/** One reading of formulas: an environment for each {@link TextOrigin}, built on first use. */
type Reading = (origin: TextOrigin) => EvaluationReading;

function newReading(mixed?: MixedNumberReading): Reading {
  const built: Partial<Record<TextOrigin, EvaluationReading>> = {};
  const dateText = () => activeBinding.dateText;
  const isDateText = (text: string) => coercionFor(text, 'temporal') === 'date';
  return (origin) => (built[origin] ??= {
    env: [registerDateTextEquality, registerDateTextOrdering, registerDateTextSubtraction].reduce(
      (env, register) => register(env, dateText, isDateText), buildEnvReading(() => activeBinding, mixed, origin),
    ),
    programs: new Map(),
  });
}

/**
 * The evaluation environment, built once and reused by every
 * `celEngine.evaluate` (#24536). Building the stdlib per evaluation was most
 * of an evaluation's cost.
 *
 * Sharing it is sound because a cel-js `Environment` keeps no per-evaluation
 * state: each evaluation gets its own `RootContext`, the parser resets its
 * input and limit counters at the start of every parse, and what the registry
 * caches (type declarations, overload resolution) is keyed on types, never on
 * values. What did vary per evaluation, the stdlib's `now`, timezone,
 * permission binding and option labels, is read from {@link activeBinding}.
 */
const evaluationReading = newReading();

/**
 * The second reading (#46986): a whole number with a decimal is typed by its left
 * operand, as every formula was typed before. Built on first use, and asked only
 * where the first reading faults ({@link runLeftOperandReading}) or the compile
 * check refuses ({@link compileCel}).
 *
 * The first reading types that result by its value, so `(100 - record.n) * 2`
 * and `100 - record.n == 93` answer. But a few shapes answer only because
 * `1 + record.x` counts as a whole number: a day offset, a text or list
 * position, a list or a condition with a whole number beside it. They keep their
 * answer here (pinned in `numeric-coercions.test.ts`).
 */
const leftOperandReading = newReading('by-left-operand');

/**
 * How the programs of an {@link EvaluationReading} are kept: keyed on the source
 * `env.parse` was handed (#24536), at most this many.
 *
 * With the environment built once, parsing and type-checking were most of what
 * an evaluation still cost, and one source is evaluated once per row. A cel-js
 * program is the parse-once, evaluate-many form of `env.evaluate`.
 *
 * ⚠️ A program is NOT free of evaluation state. cel-js keeps per-run state on
 * the AST itself:
 *  - a comprehension (`exists`, `all`, `exists_one`, `map`, `filter`) keeps
 *    its iteration context on the AST (`args.iterCtx`), and `cel.bind` keeps
 *    its binding context there too (`bindCtx`). Each run re-parents that
 *    overlay to its own scope (`OverlayContext.reuse`), and every variable the
 *    step reads goes through that parent;
 *  - a function call writes its arguments' RUNTIME types into the AST's
 *    `argTypes` on every call, and then reads them back to pick an overload.
 *
 * In sequential use each of these is overwritten before it is read, so a
 * cached program answers exactly as a fresh parse would. Two runs of ONE AST
 * at once do not: a run re-entered from inside its own comprehension (a scope
 * getter that evaluates the same source for another subject) would re-parent
 * the outer run's overlay, and the outer run would read the inner run's
 * `current_user` and `record`. So a program serves one run at a time
 * ({@link runningPrograms}). A cached program also keeps its last
 * evaluation's scope (the `RootContext` its overlays point at, and their
 * `iterValue` / `accuValue`) reachable until the next evaluation of that
 * source, bounded by the cache's size.
 *
 * The key is the source AFTER the rewrites (`rewriteTemporalEquality`,
 * `rewriteNullableTernary`, the overload retry's `rewriteFaultedOperands`), so a
 * rewrite that depends on the row's values is part of the key, never applied
 * from another row. Nothing invalidates an entry: every entry belongs to the
 * one environment, whose registrations never change after it is built. The two
 * {@link TextOrigin}s of a reading keep programs of their own, so a deep text the
 * engine wrote never answers for an author's formula of the same bytes. Bounded
 * like `temporalRewriteCache`, oldest entry out first. A source that does
 * not parse is never stored; it is reparsed, and refused, every time.
 */
const EVALUATION_PROGRAM_CACHE_MAX = 500;

/**
 * The programs with a run in progress. A run that finds its source's cached
 * program here, which is a nested evaluation of the same source, parses a
 * private one instead, so no AST is ever run twice at once. Runs are
 * synchronous (see {@link activeBinding}), so a run is over when the program
 * returns or throws.
 */
const runningPrograms = new Set<ReturnType<Environment['parse']>>();

/** Evaluate `source` on `reading` through its cached program. */
function runProgram({ env, programs }: EvaluationReading, source: string, scope: Record<string, unknown>): unknown {
  let program = programs.get(source);
  if (program === undefined) {
    program = env.parse(source);
    if (programs.size >= EVALUATION_PROGRAM_CACHE_MAX) {
      const first = programs.keys().next().value;
      if (first !== undefined) programs.delete(first);
    }
    programs.set(source, program);
  } else if (runningPrograms.has(program)) {
    return env.parse(source)(scope);
  }
  runningPrograms.add(program);
  try {
    return program(scope);
  } finally {
    runningPrograms.delete(program);
  }
}

/**
 * The "never faults" BASELINE: the namespace roots the strict check env
 * declares, so that a `record`-scoped CEL site is never faulted for merely
 * NAMING one. ⛔ It is NOT any surface's accept set — membership here is not a
 * claim that a surface BINDS the root, and a root this list declares can be
 * unbound, and so unresolvable, at any individual evaluation site.
 *
 * The PER-SURFACE verdict lives in `@objectstack/lint`, never here:
 * `fieldRuleRootIssue` answers "may THIS surface reference this root?" for the
 * field-level `*When` surface, against that surface's own closed set
 * `FIELD_RULE_BOUND_ROOTS` (`record` / `previous` / `parent`). Ask that pair
 * whenever the question names a surface. A root this list declares and that
 * surface does not bind — `data` is the standing example (#17409) — is the two
 * answers doing their separate jobs, ⛔ not a disagreement to repair by editing
 * this list.
 *
 * Declared so that member access (`record.foo`) and any arithmetic/comparison on
 * a root both defer to runtime — the strict env faults ONLY on an *undeclared*
 * top-level identifier, i.e. a bare field reference. Generous on purpose: an
 * unknown root is a missed catch, a missing root is a false positive that would
 * break the build, so we err toward declaring more.
 *
 * ⚠️ The CEL type each env declares them AS is not uniform, and the difference is
 * load-bearing rather than incidental. {@link buildScopedEnv} — the declaredness
 * oracle — declares them `dyn`, because only `dyn` delivers BOTH halves of the
 * sentence above; `map` delivered member access and faulted the comparison, and
 * #16412 measured what that cost (see {@link firstUndeclaredReference}). The
 * type-soundness envs keep them `map`: there a root is a container the check
 * deliberately declines to reason through, and the typed struct on
 * `record`/`previous`/`input` is what carries the field types.
 *
 * ## Why this list is PUBLISHED (#6713)
 *
 * Exported for the same reason as {@link collectCelRootIdentifiers} and
 * {@link firstUndeclaredReference}: a surface that binds a CLOSED set of roots
 * has to name the roots it does NOT bind, and that complement is
 * `SCOPE_ROOTS` minus its own allowlist. `@objectstack/lint`'s field-level
 * `*When` gate is exactly such a surface — it binds `record` / `previous` /
 * `parent` and nothing else — and it used to carry a hand-written DENYLIST of
 * three roots instead. A denylist structurally cannot track this list: every
 * root added here (`current_user` arrived in commit e9b526597) is silently unreported at
 * that surface until somebody remembers to copy it over, and #6713 measured 21
 * roots sitting in that gap.
 *
 * Consuming the list is NOT the same as consuming {@link firstUndeclaredReference}
 * and the difference is load-bearing. The strict env also declares CEL's own
 * TYPE names (`int`, `string`, `bool`, `type`, `map`, …), so
 * `type(record.x) == string` reports `string` as a root that "resolves" —
 * legitimate CEL a declaredness oracle cannot tell apart from an unbound
 * namespace. Membership of THIS list can.
 */
export const SCOPE_ROOTS = [
  'record', 'previous', 'input', 'output', 'os', 'vars', 'variables',
  'automation', 'context', 'args', 'item', 'env', 'user', 'step', 'result',
  'trigger', 'event', 'payload', 'data', 'params', 'config', 'settings',
  // UI action / predicate context (ActionEngine, renderers): the current
  // record plus ambient globals exposed to `visible`/`disabled` predicates.
  'ctx', 'features',
  // Master-detail inline grids inject the header record as `parent` for a
  // child field's `readonlyWhen`/`requiredWhen` predicate (ADR-0036, #1581).
  'parent',
  // Approval-node `expression` approvers (#3447 P2): the record's LIVE state
  // at node entry — bound only in that evaluation site, alongside `trigger`
  // (the submit-time snapshot) and `vars`. Declared here so the strict lint
  // env doesn't misread `current.x` as a bare field reference.
  'current',
  // ADR-0068 D1's CANONICAL user root, and the last one this list was missing
  // (commit e9b526597). `buildScope` mounts the same `EvalUser` object under
  // `current_user` / `user` / `ctx.user` / `os.user` whenever the evaluation
  // carries a user, and this package already told the rest of the platform so:
  // `introspectScope` lists `current_user` among the roots it hands an author,
  // and `checkRoleCatalog`'s four position-membership regexes all lead with it.
  // Only this list disagreed — so the one spelling ADR-0068 calls canonical was
  // the one spelling the strict env read as a BARE FIELD, while its two aliases
  // (`user`, `ctx`) passed. One package, two accounts of the same root.
  'current_user',
] as const;

/*
 * Why widening this list is the safe direction, and where the narrow verdict
 * lives instead (commit e9b526597).
 *
 * This list is a "never faults" BASELINE, not a per-surface contract —
 * `SCOPE_ROOTS`'s own doc-comment opens by saying exactly that, and every entry
 * is generous by construction. A
 * surface that binds a CLOSED set of roots does not express that by hoping the
 * baseline omits the others; it says so at the surface, through
 * `collectCelRootIdentifiers` (that helper reads the AST and is completely
 * independent of this list — see the approval-node approvers in #3447 P2, and
 * `@objectstack/lint`'s field-level `*When` gate for `current_user`).
 *
 * That matters here because field- and section-level `visibleWhen` genuinely do
 * NOT bind `current_user` (#6146, measured at both ends: `evalFieldPredicate`
 * binds `record` + `previous` + `parent` and nothing else). Before commit e9b526597 that
 * surface's rejection came out of this list's omission as a SIDE EFFECT, and it
 * showed: the diagnostic was the generic bare-field one, so it prescribed
 * "Write `record.current_user`" — a shape that binds on no layer at all. A
 * verdict that belongs to one surface now reads as that surface's own rule,
 * with that surface's own prescription.
 */

/**
 * A `record`-scoped environment (`unlistedVariablesAreDyn: false`) for detecting
 * bare field references. It reuses the real stdlib so function calls don't fault;
 * only undeclared *variables* do. Built once — `parse`/`check` do not mutate it.
 */
function buildScopedEnv(knownFields: readonly string[], origin: TextOrigin = 'authored'): Environment {
  const env = new Environment({
    unlistedVariablesAreDyn: false,
    enableOptionalTypes: true,
    limits: LIMITS_OF[origin],
  });
  registerStdLib(env, () => new Date(0));
  // Roots are `dyn`, NOT `map`, for exactly the reason `knownFields` are (below)
  // and the doc-comment on {@link SCOPE_ROOTS} already claims: member access,
  // arithmetic and comparison on a root must all defer to runtime, so that the
  // ONLY thing this env faults on is an undeclared top-level identifier.
  //
  // `map` delivered the member half and not the other two (#16412): `map` has no
  // `==` / `<` / `+` overload, so `data == 'x'` — a root, or an object field
  // sharing a root's name, in an ordinary comparison — faulted `no such
  // overload` HERE while compiling clean in the permissive env, where the same
  // names are `dyn`. Because cel-js's checker reports exactly ONE error, that
  // fault took the first slot and every undeclared reference behind it in the
  // same source went unjudged: `firstUndeclaredReference` answered `null`, the
  // value that also means "every reference is rooted", and four consuming rules
  // published the source clean. The two environments now agree about these
  // names, so the class cannot arise rather than being compensated for
  // downstream.
  //
  // ⛔ This does NOT weaken the check: `dyn` is undeclared-identifier-neutral —
  // it changes what is legal ON a declared root, never whether an UNdeclared
  // name faults. The `knownFields` loop below has always relied on that.
  for (const root of SCOPE_ROOTS) {
    try { env.registerVariable(root, 'dyn'); } catch { /* duplicate — ignore */ }
  }
  // `knownFields` are declared as `dyn` so they (and member/arith/compare on
  // them) never fault — only a genuinely-undeclared top-level identifier does.
  // Empty for a record-scope site (any bare field is a bug); the trigger
  // object's fields for a flattened flow condition (only a NON-field bare ref —
  // a typo or flow variable — is then interesting).
  for (const field of knownFields) {
    try { env.registerVariable(field, 'dyn'); } catch { /* duplicate / reserved — ignore */ }
  }
  return env;
}

// Roots-only env reused for the common record-scope check (no per-call rebuild).
const recordScopeEnvs: Partial<Record<TextOrigin, Environment>> = {};
function recordScopeEnv(origin: TextOrigin): Environment {
  return (recordScopeEnvs[origin] ??= buildScopedEnv([], origin));
}

/**
 * In a `record`-scoped CEL site — a `Field.formula` or an object validation
 * predicate — the evaluation scope binds only the `record`/`previous`/… *namespaces*
 * (no field flattening). A bare top-level identifier like `amount` or `status`
 * is therefore an unknown variable: the expression faults with `Unknown
 * variable: <name>` instead of reading the field, and the site's fault rule
 * decides the outcome — a formula reads null, a predicate is refused, locked,
 * hidden or skipped (#1928, the class behind #1927's broken formulas). Returns the
 * first such bare reference, or `null`.
 *
 * Acts ONLY on cel-js's `Unknown variable: X` fault, so it cannot false-positive
 * on arithmetic/comparison overloads — and it must NOT be applied to flow /
 * automation conditions, where the record's fields ARE flattened to top-level
 * and bare references are correct.
 *
 * ## The false-NEGATIVE side of that narrowing (#16412)
 *
 * The paragraph above states which error this helper cannot make. It does not
 * state that it makes neither, and it does not: cel-js's checker hands back
 * exactly ONE error, so when the FIRST one is of another class every undeclared
 * reference behind it in the same source goes unjudged and the answer is
 * `null` -- the same value that means "every reference is rooted". A `null`
 * here is "nothing was reported", never "the source is clean", and a caller
 * that needs the stronger reading does not get it from this helper.
 *
 * The masking is POSITIONAL, not name-keyed: the masked name is not the one
 * that triggered the first error, so excluding the trigger's own name does not
 * reach it.
 *
 * ⚠️ {@link celEngine.compile} is not a gate against this, so a caller that
 * only reaches here on a clean compile is not protected by that gate. `compile`
 * type-checks in the PERMISSIVE env ({@link CEL_ENV_OPTIONS},
 * `unlistedVariablesAreDyn: true`), so a source can compile clean and still
 * fault HERE.
 *
 * ## What is CLOSED, and what is still open (#16412)
 *
 * ⭐ CLOSED — the {@link SCOPE_ROOTS} class. It was by far the wider of the two
 * reachable ones: a root, or an object field sharing a root's name (`data`,
 * `config`, `result`, `item`, `event`, `input`, `user`, …), used as the operand
 * of an operator with no `map` overload. {@link buildScopedEnv} declared those
 * roots `map` while the permissive env left them `dyn`, and that DISAGREEMENT
 * was the whole mechanism; the roots are now `dyn` in both, so the class cannot
 * arise. Measured on this env, before → after:
 *
 *     data == 'x' && status == 'q'   null -> "status"    the class, closed
 *     status == 'q' && data == 'x'   "status"            unchanged, the control
 *
 * ⛔ STILL OPEN — every OTHER first-error class, and the mechanism above is
 * untouched for them. Two are reachable from authored input:
 *
 *  - a CEL TYPE name (`type`, `string`, `int`, …) in that same position. CEL
 *    itself declares those names, so no declaration this package controls can
 *    move them; `type == 'grid' && status == 'q'` still answers `null`. Pinned
 *    per NAME by `@objectstack/lint`'s `visibility-bare-identifier` suite, while
 *    the masking it causes is source-wide.
 *  - `has()` handed a non-select argument (`has(status) && other == 'x'`), which
 *    faults `has() invalid argument`. `@objectstack/lint`'s
 *    `validate-visibility-predicates` masks `has(…)` spans at its own call site
 *    (#16118) and that mask stays load-bearing; no other consumer has one.
 *    The page/view door now REPORTS the argument itself, under
 *    `visibility-predicate-has-argument` (#25281); on every other surface
 *    `validateExpression`'s compile pass refuses it. Neither changes what this
 *    helper answers: a `has()` first error still masks the references behind
 *    it here. A select whose receiver is an index or a call (`has(a[0].b)`) is
 *    NOT in this class: the spec admits it, and {@link rewriteIndexedHas}
 *    lowers it before this check runs (#25267).
 *
 * ⇒ A `null` from this helper is still "nothing was reported", never "the
 * source is clean". ⛔ Do not close the remaining classes by widening the regex
 * onto the overload message: that false positive is precisely what the
 * narrowing buys off (`type(record.x) == string` is legitimate CEL). Reporting
 * past the first error needs a re-check loop over a neutralised source, or a
 * checker entry that returns more than one error -- cel-js 8.0.0 has none, its
 * `TypeCheckResult` carries a single `error` -- and either one changes what
 * every consuming rule reports. That is a design decision, not a patch.
 */
export function firstUndeclaredReference(
  source: string,
  knownFields: readonly string[] = [],
): string | null {
  if (typeof source !== 'string' || !source.trim()) return null;
  try {
    const env = knownFields.length === 0
      ? recordScopeEnv('authored')
      : buildScopedEnv(knownFields);
    // #25267 — judged in the form the engine checks, so an indexed `has()`
    // receiver is not a first error that masks every reference behind it.
    const result = env.parse(rewriteIndexedHas(source)).check?.() as
      | { valid: boolean; error?: { message?: string } }
      | undefined;
    if (result && result.valid === false) {
      const m = /Unknown variable:\s*([A-Za-z_$][\w$]*)/.exec(result.error?.message ?? '');
      if (m) return m[1];
    }
  } catch {
    // Parse/other faults are the syntax checker's job (celEngine.compile); this
    // helper only reports the undeclared-variable case.
  }
  return null;
}

/**
 * The distinct top-level identifiers (namespace roots) a CEL expression
 * references — `current.x + vars.step.y` → `['current', 'vars']`, a bare
 * `amount > 100` → `['amount']`. Member names and function names are not
 * identifiers and are never reported.
 *
 * Built for evaluation sites that expose a CLOSED set of roots (#3447 P2:
 * approval-node `expression` approvers allow only `current`/`trigger`/`vars`).
 * Such a site must reject any other root BEFORE evaluating: the runtime env is
 * `unlistedVariablesAreDyn: true`, so an out-of-contract root (`record.x`, a
 * bare field) would otherwise evaluate to `null` and silently produce an empty
 * result instead of an error. Both the lint rule and the runtime pre-check
 * consume this one helper so the two can never drift.
 *
 * Returns `{ ok: false }` with the classifier's message when the source does
 * not parse — callers surface that as a config error, not an empty root set.
 * The failure also carries a refusal `code` and its `params`
 * (`expression-refusal.ts`), for a consumer that renders its own words
 * instead of the English `error`.
 */
export function collectCelRootIdentifiers(source: string): CelRootIdentifiersResult {
  if (typeof source !== 'string' || !source.trim()) {
    return { ok: false, error: 'expression is empty', code: 'empty-expression', params: {} };
  }
  try {
    // Same nullable-ternary rewrite as compile/evaluate so "what parses" agrees
    // across build, lint, and runtime (#3306).
    const text = rewriteNullableTernary(source);
    const compiled = compileEnv(originOf(text, source)).parse(text);
    const roots = new Set<string>();
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) { for (const child of node) walk(child); return; }
      if (!isCelNode(node)) return; // member/function-name strings, literals
      if (node.op === 'id' && typeof node.args === 'string') { roots.add(node.args); return; }
      // Member access: only the receiver can hold identifiers — `args[1]` is the
      // member NAME, which must not be reported as a root.
      if (node.op === '.' && Array.isArray(node.args)) { walk(node.args[0]); return; }
      walk(node.args);
    };
    walk(compiled.ast);
    return { ok: true, roots: [...roots] };
  } catch (err) {
    const classified = classifyError(err);
    const detail = classified.ok === false ? classified.error.message : String(err);
    return { ok: false, error: detail, code: 'cel-parse-failed', params: { detail } };
  }
}

/**
 * What {@link collectCelRootIdentifiers} answers: the roots, or a refusal
 * whose `error` is the English reason and whose `code` / `params` say the
 * same thing for a consumer that renders its own words.
 */
export type CelRootIdentifiersResult =
  | { ok: true; roots: string[] }
  | ({ ok: false; error: string } & ExpressionRefusal<CelRootsRefusalCode>);

/**
 * A parsed CEL AST node, re-exported so a consumer can name the type this
 * package already hands it without importing `@marcbachmann/cel-js` itself.
 *
 * The alias is not cosmetic. {@link lowerCelAst} has always *taken* a cel-js
 * `ASTNode` while the type stayed unexported, so every caller that wanted to
 * hold an AST had to reach past this package to the parser — which is precisely
 * how a second, differently-configured parse entry gets built (#4812). Prefixed
 * `Cel` to match the package's other CEL-domain public names
 * (`CelFilterCompileResult`, `collectCelRootIdentifiers`, `isPushdownableCel`);
 * bare `ASTNode` would be ambiguous in a package that also owns the cron and
 * template dialects.
 */
export type CelAstNode = ASTNode;

/**
 * The canonical parse env, shared with {@link celEngine.compile} (#24536) —
 * {@link buildEnv}'s `unlistedVariablesAreDyn`, `enableOptionalTypes`,
 * {@link DEFAULT_LIMITS} and stdlib — and built once because `parse` neither mutates the environment nor depends on the
 * `now()` it was given (the same reasoning `recordScopeEnv` already relies on).
 * The parity suite pins the equivalence against a freshly-built env, so this
 * memo cannot silently drift away from `compile`.
 */
const canonicalParseEnvs: Partial<Record<TextOrigin, Environment>> = {};

/**
 * {@link canonicalParseEnvs}, each built on first use, with the typing `at-compile`.
 *
 * Why the compile check types `double OP int` as a decimal and the evaluation as
 * `dyn` (#46986). The decimal is right, and `daysFromNow(1.5 - 1)` has no answer
 * on any row: with `dyn` it would be published. But where a number arrives as
 * text, the evaluation runs the formula again with `double(record.x)` in it
 * ({@link rewriteFaultedOperands}), and `double(record.x) * 2 == 8` is refused
 * once the left side counts as a decimal: the row would lose its answer. No
 * verdict of this environment reaches {@link celEngine.evaluate}.
 */
function compileEnv(origin: TextOrigin): Environment {
  const pinned: StdLibBinding = { now: () => new Date(0), timezone: 'UTC', permissionBinding: undefined };
  return (canonicalParseEnvs[origin] ??= buildEnvReading(() => pinned, 'at-compile', origin));
}

/** {@link compileEnv} with the typing `as-decimal`, for {@link certainDecimalFault} alone. */
function decimalEnv(origin: TextOrigin): Environment {
  return (decimalEnvs[origin] ??= registerNumberEqualities(buildEnvReading(() => UNBOUND, 'as-decimal', origin)));
}
const decimalEnvs: Partial<Record<TextOrigin, Environment>> = {};

/**
 * Parse a CEL source to its AST through the **canonical** front end — the one
 * answer in this repo to "what parses" (#4812).
 *
 * Every other entry point in this package (`compile`, `evaluate`,
 * {@link collectCelRootIdentifiers}) reaches the parser through the same three
 * things, and so does this one:
 *
 *  1. {@link rewriteNullableTernary} — the #3306 `cond ? value : null` rewrite,
 *     so the AST a consumer analyses is the AST the runtime will execute, not
 *     the shape the author happened to type;
 *  2. {@link DEFAULT_LIMITS} — the platform's bounds. A source over
 *     `maxAstNodes` / `maxDepth` / `maxListElements` does **not** parse here,
 *     because it does not parse anywhere else on the platform either;
 *  3. the registered stdlib and `unlistedVariablesAreDyn: true` env.
 *
 * A consumer that built its own `new Environment(...)` instead got a different
 * answer to (2) in particular — it would happily parse, and then reason about,
 * a predicate `compile()` rejects outright. That is not a hypothetical: it is
 * what `@objectstack/lint`'s null-guard pass did until #4812.
 *
 * Returns `null` — never throws — when the source is empty or does not parse,
 * so a caller whose job is *not* to adjudicate syntax can skip it in one line
 * and leave the verdict to the gate that owns it (`validateExpression`, which
 * reports both the syntax fault and the bounds fault with a message written for
 * self-correction).
 *
 * This is `parse` only, deliberately **not** `parse + check`: `compile()` is the
 * entry that also type-checks. A caller that wants the AST of an expression
 * which parses but does not type-check (a great many predicates over `dyn`
 * operands) must not be denied it, and a caller that wants the type verdict
 * should ask `compile()` for it. The parity suite pins both halves of that
 * asymmetry so neither side drifts.
 */
export function parseCelToAst(source: string): CelAstNode | null {
  const parsed = parseCelToAstWithReason(source);
  return parsed.ok ? parsed.ast : null;
}

/**
 * The inverse of {@link parseCelToAst}: print a CEL AST back to surface syntax.
 *
 * This is the lossless half of the #15811 migration. Every EVALUATED expression
 * slot in the spec now composes `EvaluatedExpressionInputSchema`, so an
 * `{ dialect: 'cel', ast }` envelope carrying no `source` is refused at the
 * door — and the author of such an envelope needs a `source` back. For CEL the
 * platform HAS a printer (`printCel` in `cel-printer.ts`, which this package
 * uses for its own rewrites too), so that recovery is mechanical rather than a
 * re-authoring job. `cron` and `template` have no AST at all, so the question
 * does not arise for them; ADR-0087's structured TODO covers every case this
 * function answers `null` to.
 *
 * ⚠️ Lossless is claimed about MEANING, not bytes. `printCel` re-renders from
 * the parse tree, so it normalises what the grammar does not distinguish —
 * measured: single-quoted string literals come back double-quoted
 * (`record.p == 'x'` → `record.p == "x"`), and redundant parentheses that the
 * parser dropped do not come back. A caller that needs the author's original
 * bytes cannot get them from an AST; a caller that needs a `source` the engine
 * evaluates identically can.
 *
 * Returns `null` — never throws — on anything that is not a CEL AST this
 * platform can round-trip, so a caller can fall back to the hand-migration path
 * in one line. Three ways to earn that `null`, and the third is the one that
 * matters: `printCel` refuses the value (it throws `Unknown AST operation` on
 * a non-AST, which is how an opaque `ast` an author hand-wrote is caught); the
 * printed text is blank; or the printed text does not parse back through
 * {@link parseCelToAst} — the platform's own bounded parser, the same one every
 * other entry point in this package reaches. That last check is what makes
 * "lossless" a reading rather than a claim: a source this platform cannot parse
 * is not a source it can evaluate, whatever the printer produced.
 */
export function printCelAst(ast: unknown): string | null {
  if (ast === null || typeof ast !== 'object') return null;
  let printed: unknown;
  try {
    printed = printCel(ast);
  } catch {
    return null;
  }
  if (typeof printed !== 'string' || printed.trim().length === 0) return null;
  return parseCelToAst(printed) === null ? null : printed;
}

// ---------------------------------------------------------------------------
// The reason-carrying sister entrance (#6132)
// ---------------------------------------------------------------------------

/** A key of {@link DEFAULT_LIMITS} — the platform bounds a source can overrun. */
export type CelLimitKey = keyof typeof DEFAULT_LIMITS;

const CEL_LIMIT_KEYS = Object.keys(DEFAULT_LIMITS) as readonly CelLimitKey[];

/** How far past a {@link DEFAULT_LIMITS} bound a source actually reaches. */
export interface CelBoundsOverrun {
  /**
   * WHICH bound was exceeded — `maxAstNodes` / `maxDepth` / `maxListElements` / …
   * `null` only if cel-js reports a limit fault this package cannot name (see
   * {@link limitKeyOf}); a guessed key would send the author to shorten the
   * wrong axis, so the honest answer is "we know it was a bound, not which".
   */
  limit: CelLimitKey | null;
  /** The platform's value for that bound, i.e. what the source had to stay under. */
  limitValue: number | null;
  /**
   * What the source itself measures on that axis: the smallest value of
   * `limits[limit]` under which it parses, every OTHER bound lifted, so the
   * number is cel-js's own accounting rather than a second implementation of
   * it. `null` when the measurement was capped (see {@link CEL_BOUNDS_MEASURE_CAP_FACTOR})
   * or is not being taken — a bounds *refusal* never measures, because
   * measuring means re-parsing a source we have just decided is too big.
   */
  measured: number | null;
  /**
   * cel-js's own one-line summary — `Exceeded maxAstNodes (256)`. Taken from
   * `ParseError#summary`, NOT `#message`: the latter is
   * `formatErrorWithHighlight`'s rendering, which interpolates the author's own
   * source line (the #6223 hazard).
   */
  summary: string;
}

/**
 * The verdict {@link parseCelToAstWithReason} returns — the same three-way
 * answer {@link classifyCelFault} already grades a thrown fault into, made
 * available to a caller that has to ACT differently on `bounds` than on
 * `parse`, rather than collapsing both to `null`.
 */
export type CelParseResult =
  | { ok: true; ast: CelAstNode }
  /** Empty / whitespace-only source. Not a fault — "no expression". */
  | { ok: false; kind: 'empty'; message: string }
  /** A syntax fault. `message` is cel-js's rendered message, verbatim. */
  | { ok: false; kind: 'parse'; message: string }
  | {
      ok: false;
      kind: 'bounds';
      /** cel-js's rendered message, verbatim — same string `parse` carries. */
      message: string;
      /** WHICH bound, and by how much. */
      overrun: CelBoundsOverrun;
      /**
       * The AST an otherwise-identical but **unbounded** parse yields, when the
       * caller asked for it (`{ admitOverLimit: true }`) — the 17.0.0-rc.x
       * grace window's input, and nothing else's. `null` otherwise.
       */
      unboundedAst: CelAstNode | null;
    };

export interface ParseCelToAstOptions {
  /**
   * Also perform the unbounded parse and hand back its AST + the measured
   * overrun. **Only** the 17.0.0-rc.x pushdown grace window sets this (see
   * `cel-pushdown-limits.ts`); it is what lets that window keep compiling a
   * predicate the platform's bounds refuse, while still naming the bound. It
   * disappears with the grace window at v17 GA.
   *
   * Off by default, deliberately: an unbounded parse of a source we have just
   * measured as over-budget is work proportional to the source, so a caller
   * that only wants the verdict must not pay for it.
   */
  admitOverLimit?: boolean;
}

/**
 * How far above the exceeded bound {@link measureOverrun} will search before it
 * gives up and reports `measured: null`. Bounds the diagnostic's own cost:
 * without a cap, describing a pathological source means parsing it at whatever
 * size it happens to be.
 */
export const CEL_BOUNDS_MEASURE_CAP_FACTOR = 64;

/**
 * The canonical env with ONE bound lifted, used only to measure an overrun.
 * Configured identically to {@link canonicalParseEnvs} in every other respect —
 * same stdlib, same `unlistedVariablesAreDyn`, same `enableOptionalTypes` — so
 * "the smallest bound this source parses under" is a fact about the source and
 * not about a second, differently-shaped front end.
 */
function buildProbeEnv(limits: Record<string, number>): Environment {
  const env = new Environment({
    unlistedVariablesAreDyn: true,
    enableOptionalTypes: true,
    limits: limits as unknown as typeof DEFAULT_LIMITS,
  });
  return registerNumericCoercions(registerStdLib(env, () => new Date(0), 'UTC'));
}

/** Every bound lifted out of the way except `key`, which is set to `value`. */
function probeLimits(key: CelLimitKey, value: number): Record<string, number> {
  const limits: Record<string, number> = {};
  for (const k of CEL_LIMIT_KEYS) limits[k] = Number.MAX_SAFE_INTEGER;
  limits[key] = value;
  return limits;
}

function parsesUnder(source: string, key: CelLimitKey, value: number): boolean {
  try {
    buildProbeEnv(probeLimits(key, value)).parse(source);
    return true;
  } catch {
    return false;
  }
}

/**
 * The smallest `limits[key]` under which `source` parses — i.e. what the source
 * measures on that axis, in cel-js's own units.
 *
 * Measured rather than computed. cel-js decrements each counter at its own call
 * sites (`Parser#node` for `maxAstNodes`, three separate recursion points for
 * `maxDepth`, …), and `maxDepth` in particular counts parenthesised recursion
 * that leaves no AST node behind — so a node-walk over the parsed tree would
 * report `3` for a 60-deep parenthesis nest. Asking the parser is the only way
 * the number in the WARN means what it says.
 *
 * Exponential probe from the exceeded bound, then binary search: `O(log n)`
 * parses, capped at {@link CEL_BOUNDS_MEASURE_CAP_FACTOR}× the bound.
 */
function measureOverrun(source: string, key: CelLimitKey, limitValue: number): number | null {
  const cap = limitValue * CEL_BOUNDS_MEASURE_CAP_FACTOR;
  let hi = limitValue * 2;
  while (hi <= cap && !parsesUnder(source, key, hi)) hi *= 2;
  if (hi > cap) return null;
  // It parses at `hi` and (by construction) not at `lo`. Narrow to the boundary.
  let lo = hi / 2;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (parsesUnder(source, key, mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** Read the exceeded bound's key out of cel-js's structured limit fault. */
function limitKeyOf(err: ParseError): CelLimitKey | null {
  // `summary` is `Exceeded ${limitKey} (${limit})`, built by `Parser#limitExceeded`
  // from a fixed set of keys — the author's source never reaches it (that is
  // `message`, via `formatErrorWithHighlight`). We still validate the capture
  // against `DEFAULT_LIMITS` rather than trusting the shape, so a cel-js that
  // rephrases the sentence degrades to "we know it was a bounds fault, not which
  // bound" instead of inventing a limit name.
  const key = /^Exceeded (\w+) /.exec(err.summary ?? '')?.[1];
  return key && (CEL_LIMIT_KEYS as readonly string[]).includes(key) ? (key as CelLimitKey) : null;
}

/**
 * {@link parseCelToAst}, but it says WHY it refused (#6132).
 *
 * `parseCelToAst` collapses "this is not valid CEL" and "this is valid CEL that
 * is over the platform's budget" into the same `null`, which is right for a
 * caller whose job is not to adjudicate syntax. It is wrong for a caller whose
 * job is to *report* the refusal: the RLS / sharing pushdown path fails closed
 * on a refusal, and "your policy was rejected: parse error" for a predicate
 * that is perfectly well-formed but 431 AST nodes long sends the author
 * hunting for a typo that does not exist. This entrance names the bound
 * (`maxAstNodes` / `maxDepth` / `maxListElements` / …), the platform's value
 * for it, and what their source actually measures.
 *
 * The verdict is graded by the SAME {@link classifyCelFault} the engine's
 * `compile` / `evaluate` use — error class plus structured `code`, never prose
 * (#6223). A `bounds` verdict here and a `bounds` verdict from
 * `celEngine.compile()` are therefore the same judgement of the same fault,
 * which is the property `cel-parse-reason.test.ts` pins.
 */
export function parseCelToAstWithReason(
  source: string,
  opts: ParseCelToAstOptions = {},
): CelParseResult {
  if (typeof source !== 'string' || !source.trim()) {
    return { ok: false, kind: 'empty', message: 'empty expression' };
  }
  // The #3306 rewrite is part of the canonical front end, so it happens before
  // the parse whose verdict we are reporting — and the measurement below probes
  // the SAME rewritten source, so the number describes what actually parsed.
  const rewritten = rewriteNullableTernary(source);
  try {
    // A wall-clock-free `now()` — the stdlib is registered for parse-time shape
    // only and is never called on this path.
    return { ok: true, ast: compileEnv(originOf(rewritten, source)).parse(rewritten).ast };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (classifyCelFault(err) !== 'bounds') return { ok: false, kind: 'parse', message };
    const parseErr = err as ParseError;
    const limit = limitKeyOf(parseErr);
    const summary = parseErr.summary ?? message.split('\n')[0];
    if (!limit) {
      // A bounds fault we cannot NAME — unreachable on cel-js 8.0.0, where
      // `Parser#limitExceeded` always phrases it `Exceeded <key> (<n>)`, but a
      // rephrasing upstream has to degrade honestly. Still reported as `bounds`
      // (the class is not in doubt) and never as a syntax fault, which is the
      // exact mislabel this entrance exists to stop — but with `limit: null`
      // rather than a guessed key, and with no AST to admit, so the pushdown
      // path fails closed on it in either position of the switch.
      return {
        ok: false,
        kind: 'bounds',
        message,
        overrun: { limit: null, limitValue: null, measured: null, summary },
        unboundedAst: null,
      };
    }
    const limitValue = DEFAULT_LIMITS[limit];
    let unboundedAst: CelAstNode | null = null;
    let measured: number | null = null;
    if (opts.admitOverLimit) {
      try {
        unboundedAst = buildProbeEnv(probeLimits(limit, Number.MAX_SAFE_INTEGER)).parse(rewritten).ast;
        measured = measureOverrun(rewritten, limit, limitValue);
      } catch {
        // Unbounded still refuses ⇒ a second, non-`limit` bound or a fault the
        // bounded parse never got far enough to raise. No AST to admit.
        unboundedAst = null;
      }
    }
    return { ok: false, kind: 'bounds', message, overrun: { limit, limitValue, measured, summary }, unboundedAst };
  }
}

/**
 * The result type cel-js's type-checker infers for a `value`/`predicate`
 * expression — its raw CEL type name (`'int'`, `'double'`, `'string'`, `'bool'`,
 * `'google.protobuf.Timestamp'`, `'dyn'`, …) — or `null` when the expression does
 * not type-check. Reuses the SAME record-scoped, stdlib-registered env as
 * {@link firstUndeclaredReference}: namespace roots (`record`, `previous`, …) and
 * `knownFields` are both declared `dyn`, so both `record.<field>` and bare
 * `<field>` references resolve while every stdlib call carries its declared
 * return type.
 *
 * Deliberately conservative. A member access (`record.amount`) or a bare field is
 * `dyn`, and an operator over two `dyn` operands stays `dyn` (cel-js cannot prove
 * it numeric), so `record.a + record.b` — which could be string concatenation —
 * infers `dyn`, not a number. A typed literal or a stdlib return DOES pin the
 * type, so the common computed-number formulas resolve concretely:
 * `daysBetween(start_date, end_date) + 1` → `int`, `amount * 0.1` → `double`. A
 * caller keying off a concrete numeric type therefore never mis-classifies an
 * ambiguous formula.
 */
export function inferCelType(source: string, knownFields: readonly string[] = []): string | null {
  if (typeof source !== 'string' || !source.trim()) return null;
  // #25267 — typed in the form the engine checks (an indexed `has()` is `bool`).
  return inferTextType(rewriteIndexedHas(source), source, knownFields);
}

/**
 * {@link inferCelType} of the whole text the compile check reads, a value beside
 * `null` relaxed too. Package-internal: `inferFormulaReturn` asks it.
 */
export function inferPublishedType(source: string, knownFields: readonly string[]): string | null {
  return inferTextType(publishedText(source, publishReach(source)), source, knownFields);
}

function inferTextType(text: string, authored: string, knownFields: readonly string[]): string | null {
  try {
    const origin = originOf(text, authored);
    const env = knownFields.length === 0 ? recordScopeEnv(origin) : buildScopedEnv(knownFields, origin);
    const result = env.parse(text).check?.() as
      | { valid?: boolean; type?: unknown }
      | undefined;
    if (!result || result.valid === false) return null;
    return typeof result.type === 'string' ? result.type : null;
  } catch {
    // Parse/other faults mean we cannot prove a type — the conservative `null`.
    return null;
  }
}

/** @deprecated use {@link firstUndeclaredReference} with no fields. */
export function detectBareReference(source: string): string | null {
  return firstUndeclaredReference(source);
}

/**
 * The CEL type a field is declared as for the Tier-4 type-soundness check
 * (#1928). Deliberately coarse: only genuinely-scalar fields whose *misuse
 * always faults the runtime* are pinned to a concrete type; everything the
 * runtime rescues stays `dyn` and can therefore never fault.
 *  - `string`/`bool` — text/boolean fields; arithmetic/ordering against a number
 *    faults (unless a text value happens to be numeric) → advisory warning.
 *  - `timestamp` — `date`/`datetime` fields; ARITHMETIC against a number always
 *    nulls at runtime (`date − date + 1`, `today() + 30`, #3306) → hard error.
 *    Ordering against a date or text, equality and concatenation of a date
 *    field are runtime-tolerated and never flagged; ordering against a NUMBER
 *    faults on every row (`options.dateOrdering` of {@link firstTypeMismatch}).
 *  - `double` — [#40560] a number field (`NUMERIC_VALUE_TYPES`), which every
 *    read door hands out as a JS number. Never part of the default typing:
 *    `validate.ts` types number fields `double` only to ask
 *    {@link firstTypeMismatch} for a date ordered against a number field
 *    (`record.due_date > record.amount`), and keeps that answer alone.
 *  - `int` — the same number field, asked only where the `double` typing
 *    found no date ordering: a branch pair that unifies the field with an int
 *    literal (`record.done ? record.amount : 0`) faults the check on the
 *    ternary under `double`, before the ordering is reached.
 * See {@link firstTypeMismatch}.
 */
export type FieldCelType = 'string' | 'bool' | 'timestamp' | 'double' | 'int' | 'dyn';

/** The cel-js type name a {@link FieldCelType} declares in a typed env. */
function celTypeName(t: FieldCelType): string {
  return t === 'timestamp' ? 'google.protobuf.Timestamp' : t;
}

/**
 * What a typed env declares a `date`/`datetime` field (`timestamp`) as:
 *  - `timestamp` — a `google.protobuf.Timestamp`: the type-soundness typing of
 *    {@link firstTypeMismatch}, whose date-arithmetic verdict reads it;
 *  - `date-text` — the text the runtime holds, as {@link DATE_TEXT_CEL_TYPE}
 *    with the OPERATORS the evaluator answers on it
 *    ({@link registerDateTextOverloads}): {@link firstDateTextVerdict};
 *  - `text` — that text as a plain `string`, so every CALL resolves exactly as
 *    the evaluator resolves it on a string, with the same operator answers
 *    declared on `string` ({@link registerDateTextAnswersOnString}):
 *    {@link firstDateTextCall}.
 */
type TemporalTyping = 'timestamp' | 'date-text' | 'text';

/** CEL types produced by date subtraction / temporal fns — arith on these nulls. */
export const DATE_CEL_TYPES = new Set(['google.protobuf.Timestamp', 'google.protobuf.Duration']);
/** Numeric CEL types — the RHS that turns date arithmetic into a runtime fault. */
const NUMERIC_CEL_TYPES = new Set(['int', 'uint', 'double']);
/** Arithmetic operators (excludes ordering `< > <= >=`, which dates tolerate). */
const ARITH_OPS = new Set(['+', '-', '*', '/', '%']);

/**
 * Concrete types the soundness env pins — each needs a `== null` overload below.
 * `double` / `int`: [#40560] a number field the date-number pass types.
 */
const NULL_GUARD_TYPES = ['string', 'bool', 'double', 'int', 'google.protobuf.Timestamp', 'google.protobuf.Duration'];

/**
 * cel-js has no `<scalar/message> == null` overload, so a `record.<field> != null`
 * guard faults the typed check for any pinned field — and because `check()` reports
 * only its FIRST error, that fault MASKS a real arithmetic fault later in the same
 * expression (the ubiquitous `guard ? <date arith> : null` shape, #3306). Register
 * no-op `== null` overloads (this env is check-only, never evaluated; `!=` desugars
 * to `==`) so the guard type-checks and the real fault surfaces. `==`/`!=` are never
 * flagged themselves ({@link UNSOUND_OVERLOAD_RE} excludes them), so this only
 * unmasks — it can never introduce a false positive.
 */
function registerNullComparisons(env: Environment): void {
  for (const t of NULL_GUARD_TYPES) {
    try { env.registerOperator(`${t} == null`, () => false); } catch { /* already/invalid — ignore */ }
    try { env.registerOperator(`null == ${t}`, () => false); } catch { /* already/invalid — ignore */ }
  }
}

/** The scalar types {@link registerHeterogeneousEqualities} pairs with each other. */
const EQUALITY_SCALAR_TYPES = [
  'string', 'bool', 'int', 'uint', 'double', 'bytes', 'google.protobuf.Timestamp', 'google.protobuf.Duration',
];

/**
 * [#38959] The same unmasking as {@link registerNullComparisons}, for an
 * equality between two different scalar types (`record.due_date ==
 * record.title`, `record.title == 5`). cel-js's checker faults on it and
 * `check()` reports only that FIRST fault, which {@link UNSOUND_OVERLOAD_RE}
 * excludes, so every operator after it went unjudged:
 * `record.due_date == record.title && record.due_date < record.notes` checked
 * clean while `record.due_date < record.notes` alone keeps the #32595 verdict.
 * The runtime answers such an equality (`false`, or the text comparison a date
 * field's text takes part in), so a no-op `bool` overload for each ordered pair
 * (`!=` desugars to `==`) lets the check reach what follows, and judges nothing
 * itself. `extra` adds a type of the env's own ({@link DATE_TEXT_CEL_TYPE}) to
 * the pairs; a pair the env already declares is left as it is.
 */
function registerHeterogeneousEqualities(env: Environment, extra: readonly string[] = []): void {
  const types = [...EQUALITY_SCALAR_TYPES, ...extra];
  for (const a of types) {
    for (const b of types) {
      if (a === b) continue;
      try { env.registerOperator(`${a} == ${b}: bool`, () => false); } catch { /* already/invalid — ignore */ }
    }
  }
}

/**
 * A `no such overload` fault for an ARITHMETIC (`+ - * / %`) or ORDERING
 * (`< > <= >=`) operator, with the two operand types captured. Equality
 * (`==` / `!=`) is intentionally excluded: cel-js's checker faults on a
 * heterogeneous equality (`string == int`) but the runtime evaluates it
 * cleanly to `false` — so a fault there is NOT a runtime failure and must not
 * warn. Linear (no nested quantifiers) — no ReDoS. Operand types are `[\w.]+`
 * (e.g. `string`, `int`, `google.protobuf.Timestamp`); the operator token is
 * punctuation, so the two never overlap.
 */
export const UNSOUND_OVERLOAD_RE = /no such overload:\s*([\w.]+)\s*(<=|>=|<|>|\+|-|\*|\/|%)\s*([\w.]+)/;

/** #3306 — an {@link UNSOUND_OVERLOAD_RE} fault that is date/duration ARITHMETIC against a number. */
function isDateArith(m: RegExpExecArray): boolean {
  return ARITH_OPS.has(m[2])
    && ((DATE_CEL_TYPES.has(m[1]) && NUMERIC_CEL_TYPES.has(m[3]))
      || (NUMERIC_CEL_TYPES.has(m[1]) && DATE_CEL_TYPES.has(m[3])));
}

/** The ordering operators — the comparisons a date field's text answers string-lex. */
const ORDERING_OPS: ReadonlySet<string> = new Set(['<', '<=', '>', '>=']);

/**
 * An {@link UNSOUND_OVERLOAD_RE} fault that is a date/duration ORDERED
 * (`< <= > >=`) against a number (`due_date > 5`). The runtime holds a date
 * field as its text, and no overload orders text, a Timestamp or a Duration
 * against a number: the evaluator faults on every row (`no such overload:
 * dyn<string> > int`), null included, and the string-hydration retry cannot
 * rescue it because a date's text is never numeric.
 */
function isDateNumberOrdering(m: RegExpExecArray): boolean {
  return ORDERING_OPS.has(m[2])
    && ((DATE_CEL_TYPES.has(m[1]) && NUMERIC_CEL_TYPES.has(m[3]))
      || (NUMERIC_CEL_TYPES.has(m[1]) && DATE_CEL_TYPES.has(m[3])));
}

/**
 * The field a node reads, when it is a plain field reference at this scope:
 * `record.<f>` / `previous.<f>` / `input.<f>`, and in a flattened condition the
 * bare `<f>` too. `null` for anything else.
 */
function typedFieldRef(node: unknown, scope: 'record' | 'flattened'): { name: string; written: string } | null {
  const path = scopePath(node);
  if (!path) return null;
  if (path.length === 1) return scope === 'flattened' ? { name: path[0], written: path[0] } : null;
  if (path.length === 2 && (path[0] === 'record' || path[0] === 'previous' || path[0] === 'input')) {
    return { name: path[1], written: `${path[0]}.${path[1]}` };
  }
  return null;
}

/**
 * The equality operators. [#38959 remainder (b), ruling 7382070606 option A]
 * The #32595 walk keeps none of them, except for the flow value envelope's
 * stand-down ({@link comparesDateTextAgainstUndeclared}'s `keepEqualities`).
 */
const EQUALITY_OPS: ReadonlySet<string> = new Set(['==', '!=']);

/**
 * [#32595] Whether `source` ORDERS (`<` `<=` `>` `>=`) a date field's text
 * against a counterpart no declared text names. The {@link DATE_TEXT_CEL_TYPE}
 * overload table, the #28944 changelog ("Date comparisons (`<`, `==`, against
 * a literal, against `today()`)") and ADR-0053 Phase 1 §3 name a date field
 * ordered against another date field, a text LITERAL, a Timestamp or `null`.
 * Any other text-valued counterpart — a text field, read directly or through a
 * ternary, a concatenation, `upper(…)`, `string(…)`, `isoDate(today())` — is
 * named by none of them, so the ordering keeps the type-mismatch verdict the
 * Timestamp typing gave it.
 *
 * [#38959 remainder (b), ruling 7382070606 option A] An EQUALITY (`==` /
 * `!=`) is never kept: a date or datetime field equated with a text field or
 * a computed text validates wherever it is written, alone or beside any other
 * shape. The run answers it (a heterogeneous equality evaluates, as
 * {@link UNSOUND_OVERLOAD_RE} states), so the verdict #32595 gave orderings
 * does not reach it. `keepEqualities: true` keeps them as before, for the flow
 * value envelope's stand-down alone (`throughEquality: false`,
 * {@link firstTypeMismatch}): a mismatch it finds stands that check down, so
 * dropping one would refuse a value that registers today. Each operand's
 * type is read off `env` (the date-text typing the caller confirmed against)
 * by checking that operand on its own. [#38959] An operand that reads a
 * variable an enclosing macro binds (`all`, `exists`, `exists_one`, `map`,
 * `filter`) proves nothing on its own
 * — in a flattened condition it checks as `dyn`, in record scope not at all —
 * so the variable is read as what it ranges over: an element of the macro's
 * receiver, `receiver[0]`, checked in the same env. `[due_date,
 * record.borrow_date].exists(d, d > '2026-01-01')` orders a date field's text
 * against a text literal, as `due_date > '2026-01-01'` does, and the runtime
 * answers it; `[due_date].exists(d, d > title)` orders it against a text
 * field and keeps the verdict, as `due_date > title` does. Where that element
 * does not check (the receiver is no list the env can type), the comparison
 * keeps the verdict, as before. A `dyn` counterpart that is not such a
 * variable (a flow variable) is not judged here: the Timestamp typing never
 * faulted on it. Unparseable ⇒ `true`: keep what the check said.
 *
 * `macroElements: false` keeps the typing before #38959 (a comparison reading
 * a macro variable keeps the verdict): the flow value envelope's stand-down
 * gate asks for it, so its answer is the one it gave before (see
 * {@link firstTypeMismatch}'s `options`).
 *
 * The FIRST kept comparison in source order is the one reported: the walk
 * stops there (`record.due_date < record.notes && record.due_date >
 * record.title` names `<` and `record.notes`). With `keepEqualities` that is
 * the first kept comparison of EITHER kind, an ordering or an equality, so an
 * equality ahead of an ordering is the one reported there
 * (`record.due_date == record.title && record.due_date < record.notes` names
 * `==`); without it no equality is kept, so only orderings are reported.
 *
 * [#40520] `counterparts` says which undeclared counterparts are judged. A
 * NUMBER is no text: a date field's text ordered against one (`record.due_date
 * > 5`) faults on every row ({@link isDateNumberOrdering}), it is not a text
 * comparison the run answers. `'text'` keeps every undeclared counterpart but
 * a number, and `'number'` keeps a number alone, so a caller that serves the
 * date-number ordering (`options.dateOrdering` of {@link firstTypeMismatch})
 * asks for each on its own. `'any'` (the default) keeps both, as before, for
 * the callers that do not serve it (record scope, the flow value envelope).
 */
function comparesDateTextAgainstUndeclared(
  source: string,
  env: Environment,
  macroElements = true,
  scope: 'record' | 'flattened' = 'record',
  keepEqualities = false,
  counterparts: 'any' | 'text' | 'number' = 'any',
): KeptDateTextComparison | null {
  let ast: unknown;
  try {
    ast = env.parse(checkedText(source)).ast;
  } catch {
    return {};
  }
  /** The CEL type `node` checks to on its own, or `undefined` when it does not check. */
  const typeOf = (node: unknown): string | undefined => {
    try {
      const r = env.parse(printCel(node)).check?.() as
        | { valid?: boolean; type?: unknown }
        | undefined;
      return r && r.valid !== false && typeof r.type === 'string' ? r.type : undefined;
    } catch {
      return undefined;
    }
  };
  const isTextLiteral = (node: unknown): boolean =>
    isCelNode(node) && node.op === 'value' && typeof node.args === 'string';
  /** The counterparts the declared texts name for a date field's text. */
  const declared = (node: unknown, type: string | undefined): boolean =>
    type === DATE_TEXT_CEL_TYPE || type === 'google.protobuf.Timestamp' || type === 'dyn'
    || isTextLiteral(node) || isNullLiteral(node);
  /** A macro (`list.exists(x, …)`): `rcall` [name, receiver, [variable, …body]] — its parts, or `null`. */
  const macroOf = (v: CelNode): { receiver: unknown; name: string | null; body: unknown[] } | null => {
    const args = v.args;
    if (v.op !== 'rcall' || !Array.isArray(args) || args.length !== 3 || !Array.isArray(args[2])
      || !COMPREHENSION_MACRO_NAMES.has(String(args[0]))) return null;
    const [variable, ...body] = args[2] as unknown[];
    const name = isCelNode(variable) && variable.op === 'id' && typeof variable.args === 'string' ? variable.args : null;
    return { receiver: args[1], name, body };
  };
  /**
   * [#38959] `node` with each read of a macro-bound variable in `bound`
   * replaced by the element it ranges over (`bound`'s value), and whether any
   * was. A macro inside `node` that binds the same name shadows it there.
   */
  const substitute = (node: unknown, bound: ReadonlyMap<string, CelNode>): { node: unknown; read: boolean } => {
    if (bound.size === 0) return { node, read: false };
    if (Array.isArray(node)) {
      const parts = node.map((child) => substitute(child, bound));
      return { node: parts.map((p) => p.node), read: parts.some((p) => p.read) };
    }
    if (!isCelNode(node)) return { node, read: false };
    if (node.op === 'id') {
      const element = typeof node.args === 'string' ? bound.get(node.args) : undefined;
      return element ? { node: element, read: true } : { node, read: false };
    }
    const macro = macroOf(node);
    if (macro?.name && bound.has(macro.name)) {
      const inner = new Map(bound);
      inner.delete(macro.name);
      const receiver = substitute(macro.receiver, bound);
      const body = substitute(macro.body, inner);
      const args = node.args as unknown[];
      return {
        node: { ...node, args: [args[0], receiver.node, [(args[2] as unknown[])[0], ...(body.node as unknown[])]] },
        read: receiver.read || body.read,
      };
    }
    const args = substitute(node.args, bound);
    return args.read ? { node: { ...node, args: args.node }, read: true } : { node, read: false };
  };
  /** Whether `node` reads one of the macro-bound names in `bound`, an inner rebinding included (the typing before #38959). */
  const readsBound = (node: unknown, bound: ReadonlyMap<string, CelNode>): boolean => {
    if (Array.isArray(node)) return node.some((child) => readsBound(child, bound));
    if (!isCelNode(node)) return false;
    if (node.op === 'id') return typeof node.args === 'string' && bound.has(node.args);
    return readsBound(node.args, bound);
  };
  /**
   * An element of the list `receiver` computes: `receiver[0]`. [#39105 item 1]
   * A list LITERAL whose every element is a text literal ranges over text
   * literals, so its element is one (its first): `['2026-01-01'].exists(x,
   * due_date > x)` orders the date's text against a text literal, as
   * `due_date > '2026-01-01'` does, and the run answers it. `receiver[0]`
   * would check to `string`, a text VALUE, and keep the verdict.
   */
  const elementOf = (receiver: unknown): CelNode => {
    if (isCelNode(receiver) && receiver.op === 'list' && Array.isArray(receiver.args) && receiver.args.length > 0
      && receiver.args.every(isTextLiteral)) return receiver.args[0] as CelNode;
    return { op: '[]', args: [receiver, { op: 'value', args: 0n }] };
  };
  // [#38959 item 4] The comparison that keeps the verdict is reported, so the
  // operator, operands and counterpart named are its own, never the Timestamp
  // typing's first fault elsewhere in the source (`'Due: ' + record.due_date
  // == 'x' && record.due_date < record.title` names `<`, not `+`).
  let kept: KeptDateTextComparison | null = null;
  const keep = (comparison: KeptDateTextComparison): void => {
    kept = comparison;
  };
  /** The comparison operators judged here: the orderings, and the equalities only where asked. */
  const judged = (op: string): boolean => ORDERING_OPS.has(op) || (keepEqualities && EQUALITY_OPS.has(op));
  /** A side's type as the Timestamp typing spells it: a date field's text is a Timestamp there. */
  const spelled = (t: string | undefined): string =>
    t === DATE_TEXT_CEL_TYPE ? 'google.protobuf.Timestamp' : t ?? 'dyn';
  const visit = (v: unknown, bound: ReadonlyMap<string, CelNode>): void => {
    if (kept) return;
    if (Array.isArray(v)) { for (const child of v) visit(child, bound); return; }
    if (!isCelNode(v)) return;
    if (judged(v.op) && Array.isArray(v.args) && v.args.length === 2) {
      // Without `macroElements` a macro variable proves nothing, as before #38959.
      if (!macroElements && bound.size > 0 && readsBound(v.args, bound)) { keep({ operator: v.op }); return; }
      const [sa, sb] = (v.args as unknown[]).map((operand) => substitute(operand, bound));
      const [a, b] = [sa.node, sb.node];
      const [ta, tb] = [typeOf(a), typeOf(b)];
      // A macro variable whose element does not check proves nothing: keep the verdict.
      if ((sa.read && ta === undefined) || (sb.read && tb === undefined)) {
        if (counterparts === 'number') return;
        keep({ operator: v.op, operands: `${spelled(ta)} ${v.op} ${spelled(tb)}` });
        return;
      }
      const dateFirst = ta === DATE_TEXT_CEL_TYPE && !declared(b, tb);
      const otherSide = dateFirst ? tb : ta;
      // [#40520] A number counterpart is judged only where `counterparts` asks for it.
      const counted = counterparts === 'any'
        || (counterparts === 'number') === (otherSide !== undefined && NUMERIC_CEL_TYPES.has(otherSide));
      if (counted && (dateFirst || (tb === DATE_TEXT_CEL_TYPE && !declared(a, ta)))) {
        const [other, otherType] = dateFirst ? [b, tb] : [a, ta];
        // The counterpart is named only where it is a text field read; a
        // computed text (`isoDate(today())`, `upper(…)`) or a macro's element
        // is no reference to parse.
        const read = otherType === 'string' ? typedFieldRef(other, scope) : null;
        // [#40520] Against a number, the date side is what the verdict names.
        const subject = counterparts === 'number' ? typedFieldRef(dateFirst ? a : b, scope) : null;
        keep({
          operator: v.op,
          operands: `${spelled(ta)} ${v.op} ${spelled(tb)}`,
          ...(read ? { counterpart: read.written } : {}),
          ...(subject ? { subject: subject.written } : {}),
        });
        return;
      }
    }
    const macro = macroOf(v);
    if (macro) {
      visit(macro.receiver, bound);
      if (!macro.name) { visit(macro.body, bound); return; }
      const inner = new Map(bound);
      inner.set(macro.name, elementOf(substitute(macro.receiver, bound).node));
      visit(macro.body, inner);
      return;
    }
    visit(v.args, bound);
  };
  visit(ast, new Map());
  return kept;
}

/**
 * [#38959 item 4] The comparison {@link comparesDateTextAgainstUndeclared}
 * found keeping the #32595 verdict, as written: its `operator`, its
 * `operands` spelled as the Timestamp typing spells them, and `counterpart`,
 * the text field read it orders the date against (`record.title`, `title`),
 * present only where the counterpart is one. Every member is absent where no
 * comparison is reported (an unparseable source keeps the verdict unnamed).
 */
interface KeptDateTextComparison {
  readonly operator?: string;
  readonly operands?: string;
  readonly counterpart?: string;
  /**
   * [#40520] With `counterparts: 'number'`, the date field read ordered
   * against the number, as its member spelling (`record.due_date`, bare
   * `due_date`), where the date side is one.
   */
  readonly subject?: string;
}

/**
 * The CEL macros that bind a variable over a list's items (`list.exists(x, …)`).
 * Package-internal (not re-exported from the entry): `validate.ts`'s
 * list-equality pass reads the same set, so a name a macro binds is read alike.
 */
export const COMPREHENSION_MACRO_NAMES: ReadonlySet<string> = new Set(['all', 'exists', 'exists_one', 'map', 'filter']);

/**
 * A typed environment for the soundness check. Each field carries a concrete
 * CEL type (`string`/`bool`) or `dyn`, so cel-js's checker faults an
 * arithmetic/ordering operator applied across incompatible types. The `scope`
 * mirrors how the authoring site binds fields:
 *  - `'record'`    → `record.<field>` member access, via a typed struct on the
 *                    `record`/`previous`/`input` namespaces (formula fields,
 *                    validations, action/hook/sharing predicates).
 *  - `'flattened'` → bare `<field>` top-level variables (flow / automation
 *                    conditions). Unlisted identifiers stay `dyn`
 *                    (`unlistedVariablesAreDyn: true`) so a flow variable never
 *                    faults — only a typed field misused does.
 *
 * Memoized on its inputs ({@link TYPED_ENV_CACHE}): the env is a pure function
 * of them and every caller only parses and checks against it.
 *
 * Package-internal, as the other names `temporal-operands.ts` takes from here
 * ({@link DATE_CEL_TYPES}, {@link UNSOUND_OVERLOAD_RE}, {@link offendingField},
 * {@link offendingRecordRead}): none is re-exported from the entry.
 */
export function buildTypedEnv(
  fieldCelTypes: Readonly<Record<string, FieldCelType>>,
  scope: 'record' | 'flattened',
  temporal: TemporalTyping = 'timestamp',
  /**
   * [#29959] Flattened scope only: the field types to type `record.<field>` /
   * `previous.<field>` with. Absent, those roots stay `map` (dyn members). It
   * is a map of its own, not `fieldCelTypes`, because a bare name a flow
   * variable holds is left out of the bare typing while `record.<name>` still
   * reads the field.
   */
  recordRootTypes?: Readonly<Record<string, FieldCelType>>,
  /**
   * [#38959] Declare an equality between two different scalar types
   * ({@link registerHeterogeneousEqualities}), so the check reaches the
   * operators after one. Off, such an equality is the check's first fault and
   * masks them, as before.
   */
  throughEquality = false,
): Environment {
  const key = JSON.stringify([scope, temporal, fieldCelTypes, recordRootTypes ?? null, throughEquality]);
  const cached = TYPED_ENV_CACHE.get(key);
  if (cached) {
    // Least-recently-used order: a hit moves to the young end.
    TYPED_ENV_CACHE.delete(key);
    TYPED_ENV_CACHE.set(key, cached);
    return cached;
  }
  const env = createTypedEnv(fieldCelTypes, scope, temporal, recordRootTypes, throughEquality);
  TYPED_ENV_CACHE.set(key, env);
  if (TYPED_ENV_CACHE.size > TYPED_ENV_CACHE_LIMIT) {
    TYPED_ENV_CACHE.delete(TYPED_ENV_CACHE.keys().next().value as string);
  }
  return env;
}

/**
 * [#34756] The typed check envs {@link buildTypedEnv} has built, keyed on its
 * inputs, least recently used first.
 *
 * Building one was not cheap: each registered the whole stdlib, the null
 * comparisons and the temporal overloads one signature at a time (since #45950
 * that part is prepared once, {@link TYPED_ENV_BASES}). The runtime authoring gate runs
 * the expression passes over the WHOLE stack on every metadata publish, and
 * each expression asks for up to three of these envs. Measured on the
 * showcase (one object publish): 903 builds for 97 distinct inputs, about
 * 0.5 s of the publish request on an idle box, before this cache.
 *
 * Sharing an env is sound because nothing registers on one after it is built:
 * every caller only `parse`s and `check`s against it, and neither changes
 * what the env declares. ⛔ A new caller that registers on the returned env
 * would leak that declaration into every later check with the same inputs —
 * build a fresh one with {@link createTypedEnv} instead.
 *
 * Bounded so a long-lived process that sees many distinct field maps keeps a
 * fixed footprint; the limit sits well above the distinct inputs one gate
 * pass over the showcase asks for (97).
 */
const TYPED_ENV_CACHE = new Map<string, Environment>();
const TYPED_ENV_CACHE_LIMIT = 512;

/**
 * [#45950] The part of a typed check env no field map changes: the stdlib, the
 * null comparisons, the temporal overloads and, with `throughEquality`, the
 * mixed-type equalities. Registering them is nearly all of what building an
 * env costs, so each combination is prepared once and {@link createTypedEnv}
 * clones it. The combinations are few, so this map is not bounded.
 *
 * ⛔ Never declare anything on a base after it is stored. cel-js refuses it once
 * the base has been cloned, and what a clone declares stays on the clone.
 */
const TYPED_ENV_BASES = new Map<string, Environment>();

function typedEnvBase(
  scope: 'record' | 'flattened',
  temporal: TemporalTyping,
  throughEquality: boolean,
): Environment {
  const key = `${scope}|${temporal}|${throughEquality}`;
  const prepared = TYPED_ENV_BASES.get(key);
  if (prepared) return prepared;
  const env = new Environment({
    unlistedVariablesAreDyn: scope === 'flattened',
    enableOptionalTypes: true,
    // Every caller parses a {@link checkedText}, which has judged the author's own.
    limits: LIMITS_OF.rewritten,
  });
  registerStdLib(env, () => new Date(0));
  registerNullComparisons(env);
  if (temporal === 'date-text') registerDateTextOverloads(env);
  else if (temporal === 'text') registerDateTextAnswersOnString(env);
  if (throughEquality) registerHeterogeneousEqualities(env, temporal === 'date-text' ? [DATE_TEXT_CEL_TYPE] : []);
  TYPED_ENV_BASES.set(key, env);
  return env;
}

/**
 * The text the typed checks read `source` in: the one the compile check reads.
 * Their environments ({@link typedEnvBase}) leave a rewritten text its room, so an
 * author's text past {@link DEFAULT_LIMITS} is refused here. ⚠️ THROWS then, as
 * parsing it did: each caller answers that as it answers any text that does not parse.
 */
export function checkedText(source: string): string {
  const text = publishedText(source, publishReach(source));
  if (text === source && !fitsAsWritten(source)) throw new Error('over DEFAULT_LIMITS as written');
  return text;
}

/** True when `source` parses at {@link DEFAULT_LIMITS}. Remembered per source, oldest out first. */
function fitsAsWritten(source: string): boolean {
  const known = authoredFits.get(source);
  if (known !== undefined) return known;
  let fits = true;
  try {
    compileEnv('authored').parse(source);
  } catch {
    fits = false;
  }
  if (authoredFits.size >= AUTHORED_FITS_MAX) authoredFits.delete(authoredFits.keys().next().value as string);
  authoredFits.set(source, fits);
  return fits;
}
const authoredFits = new Map<string, boolean>();
const AUTHORED_FITS_MAX = 500;

/** {@link buildTypedEnv}'s uncached body: a fresh env for these inputs. */
function createTypedEnv(
  fieldCelTypes: Readonly<Record<string, FieldCelType>>,
  scope: 'record' | 'flattened',
  temporal: TemporalTyping,
  recordRootTypes: Readonly<Record<string, FieldCelType>> | undefined,
  throughEquality: boolean,
): Environment {
  // `temporal` picks what a `date`/`datetime` field is declared as — see
  // {@link TemporalTyping}.
  const typeName = (t: FieldCelType): string =>
    t !== 'timestamp' || temporal === 'timestamp' ? celTypeName(t)
    : temporal === 'date-text' ? DATE_TEXT_CEL_TYPE
    : 'string';
  // Everything but the field declarations is on the prepared base (#45950).
  const env = typedEnvBase(scope, temporal, throughEquality).clone();
  if (scope === 'flattened') {
    if (recordRootTypes) {
      // [#29959] A flow run binds the record it was handed as `record` too
      // (`seedRunVariables`), beside the flattened bare names, so
      // `record.<field>` is the same value as the bare `<field>` and is typed
      // the same: the `record`-scope struct, on `record` and `previous`.
      const fields: Record<string, string> = {};
      for (const [name, t] of Object.entries(recordRootTypes)) fields[name] = typeName(t);
      try { env.registerType('OsRecordScope', { fields }); } catch { /* invalid field name — ignore */ }
      for (const root of ['record', 'previous']) {
        try { env.registerVariable(root, 'OsRecordScope'); } catch { /* duplicate — ignore */ }
      }
    }
    for (const root of SCOPE_ROOTS) {
      try { env.registerVariable(root, 'map'); } catch { /* duplicate — ignore */ }
    }
    // Fields are bound bare at top level; a name that collides with a root
    // (unlikely) is skipped by the duplicate guard.
    for (const [name, t] of Object.entries(fieldCelTypes)) {
      try { env.registerVariable(name, typeName(t)); } catch { /* duplicate / reserved — ignore */ }
    }
    return env;
  }
  const fields: Record<string, string> = {};
  for (const [name, t] of Object.entries(fieldCelTypes)) fields[name] = typeName(t);
  try { env.registerType('OsRecordScope', { fields }); } catch { /* invalid field name — ignore */ }
  // The record namespaces carry the typed struct; every other root stays a
  // `map` (dyn members) so a reference through it never faults.
  for (const root of ['record', 'previous', 'input']) {
    try { env.registerVariable(root, 'OsRecordScope'); } catch { /* duplicate — ignore */ }
  }
  for (const root of SCOPE_ROOTS) {
    try { env.registerVariable(root, 'map'); } catch { /* already typed above / duplicate — ignore */ }
  }
  return env;
}

/**
 * The first field reference in `source` whose declared CEL type matches
 * `celType` — best-effort attribution of an overload fault to the offending
 * field. In `'record'` scope it looks for `record.<field>` (or `previous.`/
 * `input.`); in `'flattened'` scope for a bare `<field>` not preceded by a dot.
 * Returns `null` if none is found.
 */
export function offendingField(
  source: string,
  fieldCelTypes: Readonly<Record<string, FieldCelType>>,
  celType: FieldCelType,
  scope: 'record' | 'flattened',
  fault?: FaultSpan,
): string | null {
  // [#39105 N6] The field at the faulting operator first, as {@link offendingRecordRead}.
  for (const text of faultFirst(source, fault)) {
    for (const [name, t] of Object.entries(fieldCelTypes)) {
      if (t !== celType) continue;
      // Word-bounded so `amount` does not match `amount_total`; in flattened
      // scope the leading lookbehind excludes a member ref like `previous.amount`.
      const re = scope === 'flattened'
        ? new RegExp(`(?<![\\w$.])${name}(?![\\w$])`)
        : new RegExp(`(?:record|previous|input)(?:\\.\\??${name}(?![\\w$])|\\[\\s*\\??\\s*(['"])${name}\\1\\s*\\])`);
      if (re.test(text)) return name;
    }
  }
  return null;
}

/**
 * [#29959] `fieldCelTypes` without `names` — the bare typing of a flattened
 * condition whose run binds those names as variables, which win over the
 * field (see {@link firstTypeMismatch}'s `bareShadowed`).
 */
function withoutNames(
  fieldCelTypes: Readonly<Record<string, FieldCelType>>,
  names: ReadonlySet<string>,
): Record<string, FieldCelType> {
  const out: Record<string, FieldCelType> = {};
  for (const [name, t] of Object.entries(fieldCelTypes)) if (!names.has(name)) out[name] = t;
  return out;
}

/**
 * [#29959, #34662] A `record.` / `previous.` read spelled member-wise — the gate
 * of every verdict of {@link firstTypeMismatch}'s flattened record-root pass.
 * [#38959] An index read alone opens that pass too
 * ({@link RECORD_ROOT_DATE_TEXT_READ_RE}), for the text/boolean mismatch only:
 * date arithmetic against a number stays the date-text family's there, and an
 * ordering of a date field against a text field, which the runtime answers,
 * stays unjudged. `validate.ts` asks the date-text family over a mismatch
 * graded a warning, so the mismatch stands no date-text refusal down.
 */
export const RECORD_ROOT_READ_RE = /(?<![\w$.])(?:record|previous)\s*\./;

/**
 * [#35295] The gate of `validate.ts`'s flattened record-root date-text pass: a
 * `record.` / `previous.` read spelled member-wise or by index
 * (`record['borrow_date']`, `previous["due_date"]`). The typed env types the
 * index read as the member read and the run hands both the same text, so the
 * date-text verdicts reach both spellings. [#38959] It opens
 * {@link firstTypeMismatch}'s record-root pass too, for the text/boolean
 * mismatch ({@link RECORD_ROOT_READ_RE} says which verdicts).
 */
export const RECORD_ROOT_DATE_TEXT_READ_RE = /(?<![\w$.])(?:record|previous)\s*[.[]/;

/**
 * [#29959] The `record.<field>` / `previous.<field>` read of a field of
 * `celType` in a flattened condition, as written — what
 * {@link firstTypeMismatch}'s record-root pass names. `null` when no such read
 * is spelled member-wise (an index read, say), so the message names no field.
 * [#35295] With `indexReads` (the date-text pass, which
 * {@link RECORD_ROOT_DATE_TEXT_READ_RE} opens to the index spelling, and
 * [#38959] the text/boolean mismatch pass, whichever read opened it) an index
 * read (`record['due_date']`) is named too, by its member spelling
 * (`record.due_date`) — as {@link typedFieldRef} names it for a call — never as
 * the bare name its quoted key would otherwise match.
 */
export function offendingRecordRead(
  source: string,
  fieldCelTypes: Readonly<Record<string, FieldCelType>>,
  celType: FieldCelType,
  indexReads = false,
  fault?: FaultSpan,
): { field: string; root: 'record' | 'previous' } | null {
  // [#39105 N6] The read at the faulting operator first: the field table's
  // order would name another read of the same type elsewhere in the source
  // (`previous.notes > 5 && record['title'] == 'x'` faults on `previous.notes`).
  for (const text of faultFirst(source, fault)) {
    for (const [name, t] of Object.entries(fieldCelTypes)) {
      if (t !== celType) continue;
      // [#39105 item 2] The optional index (`record[?'title']`) is an index read too.
      const index = indexReads ? `|\\s*\\[\\s*\\??\\s*(['"])${name}\\2\\s*\\]` : '';
      const m = new RegExp(`(?<![\\w$.])(record|previous)(?:\\.\\??${name}(?![\\w$])${index})`).exec(text);
      if (m) return { field: name, root: m[1] as 'record' | 'previous' };
    }
  }
  return null;
}

/**
 * [#39105 N6] Where the type check met its fault: the faulting node's span in
 * the source it parsed. Recorded by {@link firstTypeMismatch}'s check per
 * answer, and only where that source is the one written (no rewrite moved a
 * position), so a span always indexes `source` itself.
 */
type FaultSpan = { readonly start: number; readonly end: number };

/** The texts to look for a faulting read in: the faulting node's own span first, then the whole source. */
function faultFirst(source: string, fault: FaultSpan | undefined): string[] {
  return fault && fault.start >= 0 && fault.end <= source.length && fault.start < fault.end
    ? [source.slice(fault.start, fault.end), source]
    : [source];
}

/**
 * Tier-4 type-soundness (#1928): detect a `record`-scoped expression that
 * type-checks structurally but faults a runtime operator overload because a
 * text (`string`) or boolean (`bool`) field is used with an arithmetic or
 * ordering operator against a number. Such an expression evaluates to `null`
 * at runtime (unless the text value happens to be numeric), so it is surfaced
 * as a NON-blocking warning.
 *
 * Soundness (the ADR-0032 design law — never flag what the runtime tolerates):
 *  - Number / currency / percent fields are declared `dyn`, because the runtime
 *    rescues every mixed case for them — `registerOperator` for `double`×`int`
 *    arithmetic and the string-hydration retry for numeric strings — so they can
 *    never fault here.
 *  - `date`/`datetime` fields are `timestamp`, but ONLY ARITHMETIC (`+ − * / %`)
 *    against a NUMBER is flagged (#3306): `date − date + 1`, `date + n`, `today()
 *    + 30` all null at runtime and never recover (a date string is not numeric,
 *    so hydration can't rescue it). Ordering (`date < today()` → Timestamp<Timestamp
 *    overload; `date < "2026-01-01"` → runtime string-lex), equality (excluded by
 *    {@link UNSOUND_OVERLOAD_RE}), and concatenation (`"Due: " + date` → runtime
 *    string+string) are all runtime-tolerated, so they are never flagged. Two
 *    date fields (`date − date` → Duration, `date + date` → runtime string concat)
 *    also aren't flagged HERE — only date/duration paired with a NUMBER. This
 *    typing declares a date field a Timestamp, which the runtime never holds;
 *    {@link firstDateTextVerdict} re-checks what this passes with the field
 *    declared as its text, and catches `date − date` there (#28944).
 *  - Equality (`==` / `!=`) is excluded ({@link UNSOUND_OVERLOAD_RE}): a
 *    heterogeneous equality is runtime-safe.
 *
 * Returns the operand types, the faulting operator, the concrete operand CEL
 * type, the (best-effort) offending field, and a `category` — `'date-arith'`
 * (a hard error: always nulls) vs `'type-mismatch'` (an advisory string/bool
 * warning) — or `null` when type-sound.
 *
 * `scope` selects how fields are bound: `'record'` (default) for
 * `record.<field>` sites; `'flattened'` for bare-field flow/automation
 * conditions.
 *
 * `bareShadowed` (flattened scope only, #29959): names the run binds BEFORE it
 * flattens the record's fields — a flow's declared variables and node ids.
 * `seedRunVariables` seeds those first and the flattening skips a bound name,
 * so a bare read of one holds the variable, not the field: it stays `dyn`
 * here. `record.<name>` still reads the field and stays typed.
 *
 * `options.macroElements` (default `true`, #38959): a macro variable ordered
 * against a date field's text is typed as an element of the list it ranges
 * over. `false` keeps the answer this gave before #38959 — such a comparison
 * keeps its mismatch — for a caller that reads a mismatch as its cue to stand
 * down (the flow value envelope's date-text check, `validate.ts`), so that
 * caller's verdict does not move with the widening.
 *
 * `options.throughEquality` (default `true`, #38959): an equality between two
 * different types (`record.due_date == record.title`, `record.title == 5`) no
 * longer ends the check ({@link registerHeterogeneousEqualities}), so a
 * mismatch after it is found as it is without it:
 * `record.due_date == record.title && record.due_date < record.notes` keeps the
 * #32595 verdict `record.due_date < record.notes` keeps. `false` keeps the
 * answer this gave before, for the flow value envelope's stand-down (as
 * `macroElements`), so no value that registers or publishes today is passed
 * by a mismatch the earlier typing never found; with it, and only with it, the
 * #32595 walk still keeps an equality of a date field with a text counterpart
 * as a mismatch, as it did before #38959 remainder (b), so the stand-down's
 * answer does not move either (`record.due_date < '2026-01-01' &&
 * record.due_date == record.title ? isoDate(…) : 'x'` registers as before).
 *
 * `options.dateOrdering` (default `false`): a date/duration ORDERED against a
 * number ({@link isDateNumberOrdering}) answers `category: 'date-ordering'`,
 * in every spelling. Off, such a fault answers `null`, as it always has, so a
 * caller's verdicts do not move until it serves the category: the code and
 * grade it is served under are not settled here.
 */
export function firstTypeMismatch(
  source: string,
  fieldCelTypes: Readonly<Record<string, FieldCelType>>,
  scope: 'record' | 'flattened' = 'record',
  bareShadowed?: ReadonlySet<string>,
  options: { readonly macroElements?: boolean; readonly dateOrdering?: boolean; readonly throughEquality?: boolean } = {},
): TypeMismatch | null {
  return typeMismatchIn(source, fieldCelTypes, scope, bareShadowed, options, options.throughEquality ?? true);
}

/** A finding of {@link firstTypeMismatch}. */
type TypeMismatch = NonNullable<ReturnType<typeof typeMismatchIn>>;

/** {@link firstTypeMismatch}'s body, with or without reaching past an equality between two types. */
function typeMismatchIn(
  source: string,
  fieldCelTypes: Readonly<Record<string, FieldCelType>>,
  scope: 'record' | 'flattened',
  bareShadowed: ReadonlySet<string> | undefined,
  options: { readonly macroElements?: boolean; readonly dateOrdering?: boolean },
  throughEquality: boolean,
): {
  operator: string;
  operands: string;
  celType: FieldCelType;
  field: string | null;
  /**
   * [#29959, #34946] Set when a flattened condition's mismatch (`type-mismatch`
   * or `date-arith`) is a `record.<field>` / `previous.<field>` read.
   */
  root?: 'record' | 'previous';
  /**
   * `date-ordering`: a date/duration ordered against a number
   * ({@link isDateNumberOrdering}) — it faults on every row, as `date-arith`
   * does, in every spelling: the bare name, `record.<field>`,
   * `record['<field>']` and a macro variable ranging over the field.
   */
  category: 'date-arith' | 'date-ordering' | 'type-mismatch';
  /**
   * [#38959] Set when the `type-mismatch` is the ordering of a date field's
   * text against a text counterpart no declared text names (#32595,
   * {@link comparesDateTextAgainstUndeclared}): the verdict stands, but the
   * run answers that comparison as a text comparison and does not fault, so
   * `validate.ts` serves it under its own code (`date-text-ordering`), not a
   * `type-mismatch*` sentence that says the expression faults.
   */
  dateTextOrdering?: true;
  /**
   * [#38959 item 4] With `dateTextOrdering`, the comparison that keeps the
   * verdict, as written — its operator, its operands and its text counterpart
   * ({@link KeptDateTextComparison}). `operator`, `operands` and `field` above
   * are the Timestamp typing's first fault, which a mixed source need not
   * place on that comparison (`'Due: ' + record.due_date == 'x' &&
   * record.due_date < record.title` faults first on `+`), and `field` keeps the
   * grade it gives (#30025), so the sentence reads this instead.
   */
  ordering?: KeptDateTextComparison;
} | null {
  if (typeof source !== 'string' || !source.trim()) return null;
  // An all-`dyn` record can never fault an overload — skip the parse entirely.
  // [#40542] A number field typed for the date-number pass (`double` / `int`)
  // can fault against `today()` with no date field declared.
  if (!Object.values(fieldCelTypes).some((t) => t !== 'dyn')) return null;
  /** The faulting overload `source` meets in `env`'s typing, or `null`. */
  const unsoundOverload = (env: Environment): RegExpExecArray | null => {
    // A null-guarded numeric branch (`cond ? n : null`) faults cel-js's ternary
    // unifier *before* the check reaches an inner date-arith overload; rewrite it
    // first (same pass the runtime uses) so the real fault surfaces (#3306).
    const parsed = checkedText(source);
    const result = env.parse(parsed).check?.() as
      | { valid?: boolean; error?: { message?: string; node?: { start?: unknown; end?: unknown } } }
      | undefined;
    if (!result || result.valid !== false) return null;
    const m = UNSOUND_OVERLOAD_RE.exec(result.error?.message ?? '');
    // [#39105 N6] Where the fault is, when the parsed source is the one written.
    const node = result.error?.node;
    if (m && parsed === source && typeof node?.start === 'number' && typeof node.end === 'number') {
      faultSpans.set(m, { start: node.start, end: node.end });
    }
    return m;
  };
  /** [#39105 N6] The faulting node's span of each answer {@link unsoundOverload} gave, where known. */
  const faultSpans = new WeakMap<RegExpExecArray, FaultSpan>();
  /** The text/boolean operand type of a faulting overload, or `null`. */
  const textOrBool = (m: RegExpExecArray): FieldCelType | null =>
    m[1] === 'string' || m[1] === 'bool' ? (m[1] as FieldCelType)
    : m[3] === 'string' || m[3] === 'bool' ? (m[3] as FieldCelType)
    : null;
  const bareTypes = scope === 'flattened' && bareShadowed && bareShadowed.size > 0
    ? withoutNames(fieldCelTypes, bareShadowed)
    : fieldCelTypes;
  /**
   * [#32595] A text/boolean mismatch against a Timestamp or a Duration may be
   * the Timestamp typing's alone: it declares a date field a Timestamp, and
   * the runtime holds the field's text, so `"Due: " + record.d` and
   * `record.d < "2026-01-01"` check as `string + Timestamp` /
   * `Timestamp < string` here and evaluate to the concatenation and the
   * string-lex comparison there — the shapes this function's docblock, the
   * {@link DATE_TEXT_CEL_TYPE} overload table and ADR-0053 Phase 1 §3 declare
   * the runtime answers. Re-checked with the field declared as that text
   * ({@link registerDateTextOverloads}):
   *  - a text/boolean mismatch there is the verdict — `record.x < today()`
   *    still faults; one the date text takes part in (`bool + DateText`) keeps
   *    the Timestamp spelling it has always been reported in;
   *  - none ⇒ `null`, the mismatch was the typing's, and the date-text check
   *    the caller runs next judges the rest — except an ORDERING of a date
   *    field against a TEXT field (`record.x < record.start_time`), which no
   *    declared text names: it keeps the verdict it had.
   * `recordRoots` is the flattened record-root pass's typing (#29959).
   * [#38959] `keepUndeclared: false` drops that last exception: the
   * record-root pass opened by an index read alone
   * ({@link RECORD_ROOT_DATE_TEXT_READ_RE}) does not take it, so
   * `record['due_date'] > record['title']`, which the runtime answers, keeps
   * the verdict it had before the index spelling reached this pass (clean).
   * [#38959] `keptOrdering` records that the last answer was that exception:
   * the mismatch kept is the ordering, not a fault the run meets.
   */
  let keptOrdering = false;
  let kept: KeptDateTextComparison | null = null;
  /** [#40520] The date field read a date-number ordering found there orders, as written, or `null`. */
  let numberSubject: string | null = null;
  const confirmAgainstDateText = (
    m: RegExpExecArray,
    recordRoots?: Readonly<Record<string, FieldCelType>>,
    keepUndeclared = true,
  ): RegExpExecArray | null => {
    keptOrdering = false;
    kept = null;
    numberSubject = null;
    if (!DATE_CEL_TYPES.has(m[1]) && !DATE_CEL_TYPES.has(m[3])) return m;
    const dateTextEnv = buildTypedEnv(bareTypes, scope, 'date-text', recordRoots, throughEquality);
    const r = unsoundOverload(dateTextEnv);
    if (r && textOrBool(r)) return r[1] === DATE_TEXT_CEL_TYPE || r[3] === DATE_TEXT_CEL_TYPE ? m : r;
    const macroElements = options.macroElements ?? true;
    if (options.dateOrdering) {
      // [#40520] What the date text leaves standing may be a date ordered
      // against a number (`record.due_date < '2026-01-01' && record.due_date >
      // 5`): it faults on every row, so it is that verdict, spelled as the
      // Timestamp typing spells it alone, never the #32595 text ordering. A
      // macro variable over the field (`[record.due_date].exists(d, d > 5)`)
      // checks as `dyn` here, so the walk finds that one.
      const asTimestamp = (t: string): string => (t === DATE_TEXT_CEL_TYPE ? 'google.protobuf.Timestamp' : t);
      const ordering = (operands: string | undefined): RegExpExecArray | null => {
        const n = operands ? UNSOUND_OVERLOAD_RE.exec(`no such overload: ${operands}`) : null;
        return n && isDateNumberOrdering(n) ? n : null;
      };
      const walked = comparesDateTextAgainstUndeclared(
        source, dateTextEnv, macroElements, scope, !throughEquality, 'number',
      );
      const found = ordering(walked?.operands)
        ?? (r ? ordering(`${asTimestamp(r[1])} ${r[2]} ${asTimestamp(r[3])}`) : null);
      if (found) {
        numberSubject = walked?.subject ?? null;
        return found;
      }
    }
    kept = keepUndeclared
      ? comparesDateTextAgainstUndeclared(
        source, dateTextEnv, macroElements, scope, !throughEquality, options.dateOrdering ? 'text' : 'any',
      )
      : null;
    keptOrdering = kept !== null;
    return keptOrdering ? m : null;
  };
  try {
    const timestampTyped = unsoundOverload(buildTypedEnv(bareTypes, scope, 'timestamp', undefined, throughEquality));
    const m = timestampTyped && !isDateArith(timestampTyped) && textOrBool(timestampTyped)
      ? confirmAgainstDateText(timestampTyped)
      : timestampTyped;
    if (m) {
      const operator = m[2];
      const operands = `${m[1]} ${operator} ${m[3]}`;
      // #3306 — date/duration ARITHMETIC against a number: always nulls, hard error.
      if (isDateArith(m)) {
        // [#40820] A record read ordered against a number ahead of a bare
        // date's arithmetic (`record.due_date > 5 && due_date + 1 > 0`): the
        // bare typing leaves the record read `dyn` and meets the `+`. The
        // record-root typing meets the `>` the run faults on first, as the
        // all-root and all-bare spellings answer it. The mirror of the branch
        // below.
        if (options.dateOrdering && scope === 'flattened' && RECORD_ROOT_READ_RE.test(source)) {
          const rootTyped = unsoundOverload(buildTypedEnv(bareTypes, 'flattened', 'timestamp', fieldCelTypes, throughEquality));
          if (rootTyped && !isDateArith(rootTyped) && isDateNumberOrdering(rootTyped)) {
            const read = offendingRecordRead(source, fieldCelTypes, 'timestamp', true, faultSpans.get(rootTyped));
            return {
              operator: rootTyped[2], operands: `${rootTyped[1]} ${rootTyped[2]} ${rootTyped[3]}`,
              celType: 'timestamp', category: 'date-ordering',
              field: read?.field ?? offendingField(source, bareTypes, 'timestamp', 'flattened', faultSpans.get(rootTyped)),
              ...(read ? { root: read.root } : {}),
            };
          }
        }
        return {
          operator, operands, celType: 'timestamp', category: 'date-arith',
          field: offendingField(source, bareTypes, 'timestamp', scope, faultSpans.get(m)),
        };
      }
      // A date/duration ORDERED against a number faults on every row too.
      if (options.dateOrdering && isDateNumberOrdering(m)) {
        // [#40542] A bare date in arithmetic against a record read
        // (`due_date + record.amount > 0`): the bare typing leaves the record
        // read `dyn`, reads `dyn + Timestamp` as a Timestamp and meets the `>`.
        // The record-root typing meets the `+` the run faults on first.
        if (scope === 'flattened' && RECORD_ROOT_READ_RE.test(source)) {
          const rootTyped = unsoundOverload(buildTypedEnv(bareTypes, 'flattened', 'timestamp', fieldCelTypes, throughEquality));
          if (rootTyped && isDateArith(rootTyped)) {
            const read = offendingRecordRead(source, fieldCelTypes, 'timestamp', false, faultSpans.get(rootTyped));
            return {
              operator: rootTyped[2], operands: `${rootTyped[1]} ${rootTyped[2]} ${rootTyped[3]}`,
              celType: 'timestamp', category: 'date-arith',
              field: read?.field ?? offendingField(source, bareTypes, 'timestamp', scope, faultSpans.get(rootTyped)),
              ...(read ? { root: read.root } : {}),
            };
          }
        }
        // [#40520] Found past what the date text answers: named by the ordering's own date read.
        // `as`: set inside `confirmAgainstDateText`, which control-flow narrowing does not see.
        const found = numberSubject as string | null;
        const subject = found !== null && !found.includes('.') ? found : null;
        return {
          operator, operands, celType: 'timestamp', category: 'date-ordering',
          field: subject ?? offendingField(source, bareTypes, 'timestamp', scope, faultSpans.get(m)),
        };
      }
      // #1928 — text/boolean field in arithmetic/ordering against a number: warning.
      const celType = textOrBool(m);
      if (!celType) return null;
      return {
        operator, operands, celType, category: 'type-mismatch',
        field: offendingField(source, bareTypes, celType, scope, faultSpans.get(m)),
        ...(keptOrdering ? { dateTextOrdering: true as const, ordering: kept ?? {} } : {}),
      };
    }
    // [#29959] A flattened condition reads the same field as `record.<field>`
    // (and `previous.<field>`), which the bare typing above leaves `dyn`. A
    // second pass types those roots too, for the verdicts the bare name gets
    // here: the text/boolean mismatch, and (#34946) date/duration arithmetic
    // against a number — `record.due_date + 1` faults on the field's text on
    // every run exactly as `due_date + 1` does. Either names the read as
    // written (`root`). The date-text family reaches the roots through
    // `validate.ts`'s record-root pass (#34662), asked only where this answers
    // null (#36377).
    // [#38959] An index read (`record['title']`) opens this pass too: the typed
    // env types it as the member read and the run hands both the same value,
    // so `record['title'] > 5` faults on every run as `record.title > 5` does
    // and takes its text/boolean mismatch. Where no member read opens the
    // pass, an index read takes that verdict and only that one: date
    // arithmetic against a number stays the date-text family's (which reaches
    // the index spelling under its own code, #35295), and an ordering of a
    // date field against a text field, which the runtime answers, stays
    // unjudged (`keepUndeclared`). `validate.ts` asks the date-text family
    // over a mismatch graded a warning, so opening this pass stands no
    // date-text refusal down (#38959).
    if (scope !== 'flattened') return null;
    const memberRead = RECORD_ROOT_READ_RE.test(source);
    if (!memberRead && !RECORD_ROOT_DATE_TEXT_READ_RE.test(source)) return null;
    const rootTyped = unsoundOverload(buildTypedEnv(bareTypes, 'flattened', 'timestamp', fieldCelTypes, throughEquality));
    if (rootTyped && isDateArith(rootTyped)) {
      if (!memberRead) return null;
      const read = offendingRecordRead(source, fieldCelTypes, 'timestamp', false, faultSpans.get(rootTyped));
      return {
        operator: rootTyped[2], operands: `${rootTyped[1]} ${rootTyped[2]} ${rootTyped[3]}`,
        celType: 'timestamp', category: 'date-arith',
        field: read?.field ?? null,
        ...(read ? { root: read.root } : {}),
      };
    }
    // A date ordered against a number: the date-text family does not judge an
    // ordering, so the index spelling (`record['due_date'] > 5`) takes this
    // verdict here as the member spelling does, named by its member spelling.
    // [#40662 L2 N2] Where only the number is a record read (`due_date >
    // record.amount`), the date is the bare name, named as `due_date > 5` is.
    if (options.dateOrdering && rootTyped && isDateNumberOrdering(rootTyped)) {
      const read = offendingRecordRead(source, fieldCelTypes, 'timestamp', true, faultSpans.get(rootTyped));
      return {
        operator: rootTyped[2], operands: `${rootTyped[1]} ${rootTyped[2]} ${rootTyped[3]}`,
        celType: 'timestamp', category: 'date-ordering',
        field: read?.field ?? offendingField(source, bareTypes, 'timestamp', 'flattened', faultSpans.get(rootTyped)),
        ...(read ? { root: read.root } : {}),
      };
    }
    const r = rootTyped && textOrBool(rootTyped) ? confirmAgainstDateText(rootTyped, fieldCelTypes, memberRead) : null;
    // [#40520] The date text answered what masked it, and left a date ordered
    // against a number standing: that verdict, named as it is alone.
    if (options.dateOrdering && r && isDateNumberOrdering(r)) {
      const [root, field] = (numberSubject as string | null)?.split('.') ?? [];
      const read = (root === 'record' || root === 'previous') && field
        ? { root, field } as const
        : offendingRecordRead(source, fieldCelTypes, 'timestamp', true, faultSpans.get(r));
      return {
        operator: r[2], operands: `${r[1]} ${r[2]} ${r[3]}`,
        celType: 'timestamp', category: 'date-ordering',
        field: read?.field ?? null,
        ...(read ? { root: read.root } : {}),
      };
    }
    const celType = r ? textOrBool(r) : null;
    if (!r || !celType) return null;
    // Either spelling is named, also where a member read opened the pass:
    // `record['title'] > 5 && record.status == 'open'` names `record.title`.
    // Not for the kept ordering of a date against a text field, which the run
    // answers: the name is what proves the read a record's under
    // `bareNamesUnproven` (#30025), and an index read takes no part in that
    // verdict (#32595, which stands; item 4 of #38959 gave it its own code,
    // `date-text-ordering`), so only a member read is named there, as before
    // #38959, and `record.due_date > record['title']` keeps the warning grade
    // it had.
    const read = offendingRecordRead(source, fieldCelTypes, celType, !keptOrdering, faultSpans.get(r));
    return {
      operator: r[2], operands: `${r[1]} ${r[2]} ${r[3]}`, celType, category: 'type-mismatch',
      field: read?.field ?? null,
      ...(read ? { root: read.root } : {}),
      ...(keptOrdering ? { dateTextOrdering: true as const, ordering: kept ?? {} } : {}),
    };
  } catch {
    // A parse/other fault is the syntax checker's job (celEngine.compile); this
    // helper only reports a clean type-soundness verdict.
    return null;
  }
}

/**
 * The CEL type a `date` / `datetime` field is declared as by
 * {@link firstDateTextVerdict}: what the runtime actually holds for it. Every
 * read door hands a `Field.date` out as its `YYYY-MM-DD` text and a
 * `Field.datetime` as its canonical ISO-8601 instant text (the SQL driver folds
 * every dialect's storage to that text, ADR-0053 D-F1), so in an evaluated
 * expression the operand is a string, never a Timestamp. A named type rather
 * than plain `string` because the evaluator treats this text differently from a
 * text field's: it coerces it to a date where the other operand is a Timestamp
 * (`rewriteFaultedOperands`), which a text field's value never gets.
 */
const DATE_TEXT_CEL_TYPE = 'DateText';
const DURATION_CEL_TYPE = 'google.protobuf.Duration';

/**
 * Declare, for the check-only env, the overloads the evaluator ANSWERS on a
 * date field's text — and only those, so every other operator on it faults the
 * check exactly where it faults the evaluator (measured on cel-js 8.0.0 through
 * `celEngine.evaluate` over `{ d: '2026-11-01', at: '2026-11-01T10:00:00.000Z' }`):
 *  - ordering against another date field or a text literal → string-lex, and
 *    against a Timestamp → the text operand is coerced to a date: `bool`;
 *  - equality against the same → `bool` (equality never faults);
 *  - a Timestamp minus the text, or the text minus a Timestamp → the text
 *    operand is coerced to a date, and the answer is a `Duration`;
 *  - `+` with text, or with another date field's text → string concatenation.
 * NOT declared, because the evaluator faults on them and the field reads null:
 * the text minus the text (`record.end_date - record.start_date`, either kind),
 * the text with a number (`record.d + 1`), with a Duration
 * (`record.d - duration('24h')`) and a Timestamp plus the text.
 * Handlers are no-ops: this env is checked, never evaluated.
 */
function registerDateTextOverloads(env: Environment): void {
  const T = DATE_TEXT_CEL_TYPE;
  const TS = 'google.protobuf.Timestamp';
  const declare = (signature: string): void => {
    try { env.registerOperator(signature, () => null); } catch { /* already/invalid — ignore */ }
  };
  try { env.registerType(T, { fields: {} }); } catch { /* already registered — ignore */ }
  for (const op of ['<', '<=', '>', '>=', '==']) {
    for (const other of [T, TS, 'string']) {
      declare(`${T} ${op} ${other}: bool`);
      if (other !== T) declare(`${other} ${op} ${T}: bool`);
    }
  }
  declare(`${T} == null: bool`);
  declare(`null == ${T}: bool`);
  declare(`${TS} - ${T}: google.protobuf.Duration`);
  declare(`${T} - ${TS}: google.protobuf.Duration`);
  declare(`${T} + ${T}: string`);
  declare(`${T} + string: string`);
  declare(`string + ${T}: string`);
}

/**
 * [#32595] The operator answers {@link registerDateTextOverloads} declares on
 * a date field's text against a Timestamp, declared on plain `string` for the
 * `text` typing ({@link TemporalTyping}), whose env types ONLY the date fields
 * (every other field is `dyn`), so these reach a date field's text and the
 * string-valued expressions computed from it, and no text field. The
 * text-against-text answers (`+`, ordering, equality) are cel-js's own string
 * overloads, and the shapes the evaluator faults on stay undeclared, as there.
 * Without them the first operator the check meets on the field would mask the
 * call {@link firstDateTextCall} is asking about.
 */
function registerDateTextAnswersOnString(env: Environment): void {
  const TS = 'google.protobuf.Timestamp';
  const declare = (signature: string): void => {
    try { env.registerOperator(signature, () => null); } catch { /* already/invalid — ignore */ }
  };
  for (const op of ['<', '<=', '>', '>=', '==']) {
    declare(`string ${op} ${TS}: bool`);
    declare(`${TS} ${op} string: bool`);
  }
  declare(`${TS} - string: google.protobuf.Duration`);
  declare(`string - ${TS}: google.protobuf.Duration`);
}

/**
 * A verdict of the date-text check ({@link firstDateTextVerdict}):
 *  - `fault` — arithmetic on a date field's text that the evaluator cannot
 *    answer, so the expression faults and the field reads null;
 *  - `type` — the expression checks clean, and `type` is the CEL type it
 *    computes (`google.protobuf.Duration` for `today() - record.start_date`).
 * `root` is set on the flattened record-root pass (`recordRootTypes`, #34662)
 * when `field` is named by its `record.<field>` / `previous.<field>` read.
 */
export type DateTextVerdict =
  | {
      readonly kind: 'fault'; readonly operator: string; readonly operands: string; readonly field: string | null;
      readonly root?: 'record' | 'previous';
    }
  | { readonly kind: 'type'; readonly type: string; readonly field: string | null; readonly root?: 'record' | 'previous' };

/**
 * #28944 — type-check `source` with every `date`/`datetime` field declared as
 * the text the runtime holds ({@link DATE_TEXT_CEL_TYPE}), not as the Timestamp
 * {@link firstTypeMismatch} declares it.
 *
 * The Timestamp typing reads `record.end_date - record.start_date` as a legal
 * `Duration`, so it is blind to the two shapes that cannot produce a value: the
 * evaluator faults on the subtraction of two date texts (the field reads null),
 * and `today() - record.start_date` evaluates to a `Duration`, which a field
 * serialises as `{}`. Declared as what it is, the first faults this check
 * exactly where it faults the evaluator, and the second's computed type is
 * `Duration`; the caller words both. Nothing is matched in the source text.
 *
 * It answers only what the Timestamp typing passes: the caller asks
 * {@link firstTypeMismatch} first, so a shape that check already refuses (the
 * `… + 1` of `(record.end_date - record.start_date) + 1`) keeps its words.
 *
 * Returns `null` when the source does not parse, or the check faults on
 * anything other than arithmetic with a date field's text — that is another
 * check's to report, and this one never guesses.
 *
 * [#34662] `recordRootTypes` (flattened scope only) types a flow condition's
 * `record.<field>` / `previous.<field>` reads as well, the record-root pass
 * {@link firstTypeMismatch} runs for the text/boolean mismatch: the field is
 * then named by its root read (`root`) wherever one is spelled member-wise.
 *
 * `options.throughEquality` (default `true`, #38959): an equality between two
 * different types (`record.title != 5`, `record.title == record.due_date`)
 * no longer ends the check ({@link registerHeterogeneousEqualities}), so the
 * date-text arithmetic after it is found as it is without it:
 * `record.title != 5 && record.due_date - record.borrow_date > duration('1h')`
 * keeps the verdict the subtraction alone keeps. `false` keeps the answer this
 * gave before, for the flow value envelope (as {@link firstTypeMismatch}'s
 * option of the same name), so no value that registers or publishes today is
 * refused by a fault the earlier typing never reached.
 *
 * `options.wholeValue` (default `false`, #47562): `source` is the whole value of a
 * field, so a length of time the check has no type for is found too
 * ({@link wholeValueSpan}), and answers as the same subtraction of two fields does.
 */
export function firstDateTextVerdict(
  source: string,
  fieldCelTypes: Readonly<Record<string, FieldCelType>>,
  scope: 'record' | 'flattened' = 'record',
  recordRootTypes?: Readonly<Record<string, FieldCelType>>,
  options: { readonly throughEquality?: boolean; readonly wholeValue?: boolean } = {},
): DateTextVerdict | null {
  if (typeof source !== 'string' || !source.trim()) return null;
  const rootTypes = scope === 'flattened' ? recordRootTypes : undefined;
  try {
    const env = buildTypedEnv(fieldCelTypes, scope, 'date-text', rootTypes, options.throughEquality ?? true);
    const program = env.parse(checkedText(source));
    const result = program.check?.() as
      | { valid?: boolean; type?: unknown; error?: { message?: string } }
      | undefined;
    if (!result) return null;
    const read = rootTypes ? offendingRecordRead(source, rootTypes, 'timestamp', true) : null;
    const named = read
      ? { field: read.field, root: read.root }
      : { field: offendingField(source, fieldCelTypes, 'timestamp', scope) };
    if (result.valid !== false) {
      const span = options.wholeValue && result.type !== DURATION_CEL_TYPE ? wholeValueSpan(program.ast, DATE_TEXT_CEL_TYPE) : null;
      if (span === 'texts') {
        return { kind: 'fault', operator: '-', operands: `${DATE_TEXT_CEL_TYPE} - ${DATE_TEXT_CEL_TYPE}`, ...named };
      }
      if (span) return { kind: 'type', type: DURATION_CEL_TYPE, ...named };
      return typeof result.type === 'string' ? { kind: 'type', type: result.type, ...named } : null;
    }
    const m = UNSOUND_OVERLOAD_RE.exec(result.error?.message ?? '');
    if (!m || !ARITH_OPS.has(m[2]) || (m[1] !== DATE_TEXT_CEL_TYPE && m[3] !== DATE_TEXT_CEL_TYPE)) return null;
    return { kind: 'fault', operator: m[2], operands: `${m[1]} ${m[2]} ${m[3]}`, ...named };
  } catch {
    // A parse/other fault is the syntax checker's job (celEngine.compile).
    return null;
  }
}

/**
 * cel-js's code for a CALL no overload accepts — `isoDate(string)`,
 * `string.getFullYear()` — raised by the checker and the evaluator alike
 * (`found no matching overload for 'isoDate(string)'`). Read off the error's
 * structured `code`, never its prose ({@link classifyCelFault}'s rule).
 */
const CEL_NO_MATCHING_OVERLOAD_CODE = 'no_matching_overload';

/**
 * A verdict of {@link firstDateTextCall}: the call as written, the date field
 * it is handed as written, and the call rewritten with that field parsed by
 * `date(…)` first — for `timestamp(<date-only field>)`, `date(…)` in place of
 * the call, with `shift`, the whole-day shift that keeps the result a date
 * (`isoDate(addDays(<field>, N))`).
 */
export interface DateTextCall {
  readonly call: string;
  readonly reference: string;
  readonly rewrite: string;
  readonly shift?: string;
}

/**
 * #32595 — the first call in `source` that is handed a `date`/`datetime`
 * field directly and that no overload accepts on the text the runtime holds
 * for it, judged with every such field declared as a plain `string` (the
 * `text` typing of {@link TemporalTyping}).
 *
 * The Timestamp typing hands `isoDate(record.start_time)` the
 * `google.protobuf.Timestamp` `isoDate` asks for, so it checks clean, while
 * the SQL driver's read doors (ADR-0053 D-F1, the {@link DATE_TEXT_CEL_TYPE}
 * docblock) and every JSON write hand the field to the evaluator as its text:
 * there it answers `found no matching overload for 'isoDate(string)'` on every
 * row whose value reaches the call, null included, so a formula reads null
 * and a fail-closed rule refuses the write. (A date-time that arrives as a JS
 * `Date` — a server-side writer, a MongoDB read — evaluates; the `date(…)`
 * rewrite the verdict prescribes reads the same value on both.) Declared as
 * what it is, the call faults this check exactly where it faults the
 * evaluator, and a call the evaluator answers on a string (`size(record.d)`,
 * `record.d.startsWith('2026')`, `date(record.d)`) checks clean. `isoDate`
 * refusing text "at build when the argument's type is known" is its published
 * contract (`stdlib.ts`); this is where the build knows it.
 *
 * Each call that reads a date field directly — as an argument, or as a
 * method's receiver — is checked on its own, so a fault elsewhere in the
 * expression cannot mask it, and it is the verdict only when the same call
 * with each such field wrapped in `date(…)` checks clean: the rewrite the
 * message prescribes is proven, not guessed. Only the date fields are typed;
 * every other field stays `dyn`. Returns `null` when the source does not
 * parse or no call qualifies: anything else is another check's to report.
 *
 * [#34363] One call checks clean on the text and still faults on it:
 * `timestamp(<field>)`, the string overload, handed a `date` field
 * (`dateOnlyFields`, by name). Its text is `YYYY-MM-DD`, and `timestamp()`
 * parses only a full RFC 3339 instant: the evaluator answers `timestamp()
 * requires a string in ISO 8601 format` on every row, and `timestamp(null)`
 * finds no overload. A `datetime` field's text IS such an instant, so it is
 * not asked. There is no `timestamp(google.protobuf.Timestamp)` overload to
 * wrap the field for, so the rewrite is `date(<field>)` in place of the call,
 * and `shift` carries the whole-day shift the stdlib teaches,
 * `isoDate(addDays(<field>, N))`, which reads the date text as it is.
 *
 * [#34662] `recordRootTypes` (flattened scope only): a flow condition's
 * `record.<field>` / `previous.<field>` reads are typed with these, as
 * {@link firstDateTextVerdict}'s record-root pass types them, and a root read
 * qualifies by them alone (an `input.<field>` read then does not qualify: a
 * flow does not bind `input` to the row the types describe). Absent, every
 * reference is judged by `fieldCelTypes`, exactly as before.
 */
export function firstDateTextCall(
  source: string,
  fieldCelTypes: Readonly<Record<string, FieldCelType>>,
  scope: 'record' | 'flattened' = 'record',
  dateOnlyFields: ReadonlySet<string> = new Set(),
  recordRootTypes?: Readonly<Record<string, FieldCelType>>,
): DateTextCall | null {
  if (typeof source !== 'string' || !source.trim()) return null;
  const textTyping = (types: Readonly<Record<string, FieldCelType>>): Record<string, FieldCelType> =>
    Object.fromEntries(Object.entries(types).map(([name, t]) => [name, t === 'timestamp' ? 'timestamp' : 'dyn']));
  const dateFields = textTyping(fieldCelTypes);
  const rootDateFields = scope === 'flattened' && recordRootTypes ? textTyping(recordRootTypes) : undefined;
  /** The date-text typing a reference is judged by: its root's, on the record-root pass. */
  const typingOf = (written: string): Record<string, FieldCelType> | undefined => {
    if (!rootDateFields) return dateFields;
    const root = written.includes('.') ? written.slice(0, written.indexOf('.')) : undefined;
    return root === undefined ? dateFields : root === 'record' || root === 'previous' ? rootDateFields : undefined;
  };
  const isDate = (name: string, types: Record<string, FieldCelType> | undefined): boolean =>
    types?.[name] === 'timestamp';
  const any = [dateFields, rootDateFields].some((types) => types && Object.values(types).includes('timestamp'));
  if (!any) return null;
  const anyDateOnly = [...dateOnlyFields].some((name) => isDate(name, dateFields) || isDate(name, rootDateFields));
  try {
    const env = buildTypedEnv(dateFields, scope, 'text', rootDateFields);
    const parsed = env.parse(checkedText(source));
    // The whole expression checking clean is the common case: nothing to find,
    // unless a date-only field can reach `timestamp()`, which checks clean.
    const wholeFaulted = (parsed.check?.() as { valid?: boolean } | undefined)?.valid === false;
    if (!wholeFaulted && !anyDateOnly) return null;
    /** The check of one printed sub-expression: `true` clean, else the fault's code. */
    const checkOf = (node: unknown): true | string | undefined => {
      const r = env.parse(printCel(node)).check?.() as
        | { valid?: boolean; error?: { code?: unknown } }
        | undefined;
      if (!r) return undefined;
      return r.valid !== false ? true : typeof r.error?.code === 'string' ? r.error.code : undefined;
    };
    const dateRef = (node: unknown): string | null => {
      const ref = typedFieldRef(node, scope);
      return ref && isDate(ref.name, typingOf(ref.written)) ? ref.written : null;
    };
    let verdict: DateTextCall | null = null;
    const visit = (v: unknown): void => {
      if (verdict) return;
      if (Array.isArray(v)) { for (const child of v) visit(child); return; }
      if (!isCelNode(v)) return;
      // `call`: [fn, [arg…]] · `rcall`: [fn, receiver, [arg…]]
      const args = v.args;
      const operands: unknown[] | null =
        v.op === 'call' && Array.isArray(args) && Array.isArray(args[1]) ? [...(args[1] as unknown[])]
        : v.op === 'rcall' && Array.isArray(args) && args.length === 3 && Array.isArray(args[2])
          ? [args[1], ...(args[2] as unknown[])]
          : null;
      // [#34363] `timestamp(<date-only field>)`: clean on the text, faults on it.
      if (v.op === 'call' && Array.isArray(args) && args[0] === 'timestamp' && operands?.length === 1) {
        const ref = typedFieldRef(operands[0], scope);
        if (ref && isDate(ref.name, typingOf(ref.written)) && dateOnlyFields.has(ref.name)) {
          const rewrite = wrapInDate(operands[0] as CelNode);
          if (checkOf(rewrite) === true) {
            verdict = {
              call: printCel(v),
              reference: ref.written,
              rewrite: printCel(rewrite),
              shift: `isoDate(addDays(${ref.written}, N))`,
            };
            return;
          }
        }
      }
      const reference = operands?.map(dateRef).find((r): r is string => r !== null);
      if (wholeFaulted && reference && checkOf(v) === CEL_NO_MATCHING_OVERLOAD_CODE) {
        // A fresh node around the same operands, each date field wrapped in `date(…)`.
        const wrap = (node: unknown): unknown => (dateRef(node) ? wrapInDate(node as CelNode) : node);
        const list = args as unknown[];
        const copy: CelNode = v.op === 'rcall'
          ? { op: 'rcall', args: [list[0], wrap(list[1]), (list[2] as unknown[]).map(wrap)] }
          : { op: 'call', args: [list[0], (list[1] as unknown[]).map(wrap)] };
        if (checkOf(copy) === true) {
          verdict = {
            call: printCel(v),
            reference,
            rewrite: printCel(copy),
          };
          return;
        }
      }
      visit(args);
    };
    visit(parsed.ast);
    return verdict;
  } catch {
    // A parse/other fault is the syntax checker's job (celEngine.compile).
    return null;
  }
}

/** The CEL type name of a Timestamp, as a function declaration spells its return. */
const TIMESTAMP_CEL_TYPE = 'google.protobuf.Timestamp';

/**
 * [#38135] The global functions whose every overload the engine's own
 * environment DECLARES as returning a Timestamp: `today`, `now`, `daysFromNow`,
 * `daysAgo`, `addDays`, `addMonths`, `date`, `datetime`, the working-day pair
 * `addWorkingDays` / `addWorkingHours`, and cel-js's built-in `timestamp`.
 *
 * Read off `getDefinitions()` of an environment built by the one constructor the
 * engine evaluates on, never kept by hand. Both rewrites that coerce a date
 * field's `YYYY-MM-DD` text to meet a Timestamp ask this set through
 * {@link isTimestampCall}: the ADR-0032 §1c ordering retry ({@link operandKind})
 * and the #3183 equality rewrite ({@link rewriteTemporalCallEquality}). Each used
 * to keep its own list (`today` / `now` / `daysFromNow` / `daysAgo`, the retry
 * adding `date` / `datetime`), so a field compared with `addDays(today(), 30)`
 * faulted on every run under `<` and answered a silent `false` under `==`, while
 * the same comparison with `daysFromNow(30)` evaluated. A function registered
 * later with a Timestamp return joins both rewrites with no edit here.
 *
 * A name with ANY overload returning something else is left out: the AST names
 * the function, not the overload, so such a call cannot be proved a Timestamp.
 * Built on first use, as the shared evaluation environment is.
 */
let timestampReturningFns: ReadonlySet<string> | undefined;
export function timestampReturningFunctions(): ReadonlySet<string> {
  if (timestampReturningFns) return timestampReturningFns;
  const returns = new Map<string, boolean>();
  const defs = buildEnvReading(() => UNBOUND).getDefinitions().functions;
  for (const fn of defs) {
    if (fn.receiverType !== null) continue;
    returns.set(fn.name, (returns.get(fn.name) ?? true) && fn.returnType === TIMESTAMP_CEL_TYPE);
  }
  timestampReturningFns = new Set([...returns].filter(([, ts]) => ts).map(([name]) => name));
  return timestampReturningFns;
}

/** A cel-js AST node is `{ op, args }`; `args` is a node[], or a leaf string. */
type CelNode = { op: string; args: unknown };

function isCelNode(v: unknown): v is CelNode {
  return typeof v === 'object' && v !== null && typeof (v as CelNode).op === 'string';
}

/**
 * How far a rewrite of this file walks (#46987):
 *  - `every` — into every child of a node: what a formula is read as;
 *  - `listed` — only into what a node's `args` lists directly, as the rewrites
 *    did before: never the operand of `!` or of unary minus (`args` is that node),
 *    nor the arguments of a call or a method (a list inside `args`). A date behind a
 *    relation or in a list row stays unread there too ({@link isFieldRead}, #47119).
 *
 * `listed` stays for one promise, that no formula loses what it had. The compile
 * check reads a formula at `every` only where it refuses it at `listed`
 * ({@link publishReach}), and {@link celEngine.evaluate} asks `listed` last, for a
 * row on which the formula read at `every` faults.
 */
type Reach = 'every' | 'listed';
type RewriteCache = Readonly<Record<Reach, Map<string, string>>>;

/** The parts of `node` a walk enters; {@link walkCel} skips what is no node (a member or function name). */
function childrenOf(node: CelNode, reach: Reach | 'args'): readonly unknown[] {
  if (reach !== 'every' && !Array.isArray(node.args)) return [];
  // A call's arguments are a list inside `args`, a map's entries are pairs.
  return [node.args].flat(reach === 'listed' ? 1 : 2);
}

const NO_NAMES: ReadonlySet<string> = new Set();

/**
 * What a {@link walkCel} does at each node: `enter` before the node's children,
 * `leave` after them. Either may change the node in place, and the children
 * entered are those `enter` left. `bound` holds the names a macro around the node
 * binds (`v` in `list.exists(v, …)` and `cel.bind(v, …)`): such a name is no
 * field, whatever the record holds under it.
 */
interface CelVisitor {
  readonly enter?: (node: CelNode, bound: ReadonlySet<string>) => void;
  readonly leave?: (node: CelNode, bound: ReadonlySet<string>) => void;
}

/** The one walk of the rewrites below, over `node` and what is under it. */
function walkCel(
  node: unknown, reach: Reach | 'args', visitor: CelVisitor, bound: ReadonlySet<string> = NO_NAMES,
): void {
  if (!isCelNode(node)) return;
  visitor.enter?.(node, bound);
  const macro = macroBinding(node);
  const inner = macro ? new Set([...bound, macro.name]) : bound;
  for (const child of childrenOf(node, reach)) {
    walkCel(child, reach, visitor, macro?.body.includes(child) ? inner : bound);
  }
  visitor.leave?.(node, bound);
}

/** The name a macro call binds, and the arguments that read it, or null: no other call binds one. */
function macroBinding(node: CelNode): { name: string; body: readonly unknown[] } | null {
  if (node.op !== 'rcall') return null;
  const [macro, receiver, [variable, ...rest]] = node.args as [string, unknown, unknown[]];
  if (!isCelNode(variable) || variable.op !== 'id') return null;
  const name = variable.args as string;
  if (COMPREHENSION_MACRO_NAMES.has(macro)) return { name, body: rest };
  // `cel.bind(name, value, body)`: the value is read outside the binding.
  const isBind = macro === 'bind' && isCelNode(receiver) && receiver.op === 'id' && receiver.args === 'cel';
  return isBind ? { name, body: rest.slice(1) } : null;
}

/**
 * True when `node` is a global call that returns a Timestamp (`today()`,
 * `addDays(today(), 30)`, `date("2026-06-20")`, …) — see
 * {@link timestampReturningFunctions}.
 */
function isTimestampCall(node: unknown): boolean {
  return isCelNode(node) && node.op === 'call'
    && Array.isArray(node.args) && typeof node.args[0] === 'string'
    && timestampReturningFunctions().has(node.args[0]);
}

/**
 * True when `node` reads a field, the reading {@link rewriteTemporalCallEquality}
 * wraps: any {@link scopePath}, so a date behind a relation (`record.acc.due`) or in
 * a list row (`record.items[0].due`) counts as `record.due` does (#47119). A name in
 * `bound` ({@link walkCel}) is none. At `listed` only what counted before does:
 * `record.<f>`, `previous.<f>` and a bare `<f>` (flattened flow scope).
 */
function isFieldRead(node: unknown, bound: ReadonlySet<string>, reach: Reach): node is CelNode {
  const path = scopePath(node, bound);
  if (!path || reach === 'every' || path.length === 1) return path !== null;
  return path.length === 2 && (node as CelNode).op === '.' && (path[0] === 'record' || path[0] === 'previous');
}

/** Wrap an AST field-reference node in a `date(...)` call (the stdlib coercion). */
function wrapInDate(node: CelNode): CelNode {
  return { op: 'call', args: ['date', [node]] };
}

/**
 * `source` with `rewrite` applied to its tree, or `source` itself where `rewrite`
 * changes nothing or `source` does not parse (compile() and evaluate() report that).
 *
 * The text keeps every bracket of the author ({@link printCel}), so a formula that
 * has no answer as written is refused in it too, in the words it gets without the
 * rewrite (#46989). It can be deeper than the author's, and has its own bound for
 * that: {@link LIMITS_OF}, which also says why `origin` has to be right.
 */
function rewriteTree(source: string, origin: TextOrigin, rewrite: (ast: unknown) => boolean): string {
  let ast: unknown;
  try {
    ast = recordScopeEnv(origin).parse(source).ast;
  } catch {
    return source;
  }
  if (!rewrite(ast)) return source;
  return printCel(ast);
}

/**
 * True when `source`, a text the rewrites are done with, parses within the bounds
 * and type-checks. {@link celEngine.evaluate} asks it which {@link Reach} to run.
 *
 * Asked of {@link leftOperandReading} alone, so the {@link Reach} does not depend
 * on the first reading. Remembered per text, oldest out first: it is asked per row,
 * and only once a rewrite changed the author's text, so that one fits
 * ({@link LIMITS_OF}).
 */
function isAcceptedCel(source: string): boolean {
  const known = acceptedCel.get(source);
  if (known !== undefined) return known;
  let accepted = false;
  try {
    accepted = leftOperandReading('rewritten').env.parse(source).check?.()?.valid !== false;
  } catch { /* It does not parse: refused. */ }
  if (acceptedCel.size >= ACCEPTED_CEL_MAX) acceptedCel.delete(acceptedCel.keys().next().value as string);
  acceptedCel.set(source, accepted);
  return accepted;
}
const acceptedCel = new Map<string, boolean>();
const ACCEPTED_CEL_MAX = 500;

/**
 * #3183 — rewrite each `<field> ==/!= <temporal>()` (either operand order) so the
 * FIELD operand is coerced with `date(...)`. A `Field.date` reads back as a
 * `YYYY-MM-DD` string and cel-js equality never matches a string against the
 * Timestamp that `today()` etc. return, so the bare comparison silently misses;
 * `date(record.d) == today()` compares two Timestamps and matches on the calendar
 * day. The counterpart is any call {@link isTimestampCall} proves a Timestamp
 * (#38135: `addDays(today(), 1)`, `date("2026-06-20")` and `timestamp(…)` too,
 * which this arm once missed and answered a silent `false` on). The rewrite is:
 *   - **per-occurrence** — only the operand paired with a temporal call is wrapped,
 *     so `record.d == "2026-06-20" || record.d == today()` keeps the string-literal
 *     comparison intact while fixing the temporal one (no field-wide trade-off);
 *   - **type-blind-safe** — `date()`/`toDate` degrades gracefully (an already-`Date`
 *     datetime field passes through; a non-date string / null → `Invalid Date` →
 *     the comparison stays `false`, exactly as today), so no field-type info is
 *     needed and a currently-correct result is never worsened;
 *   - **idempotent** — `date(record.d)` is a `call`, not a field ref, so it is not
 *     re-wrapped.
 *
 * Returns the (possibly rewritten) source. Only reserializes when a rewrite
 * actually happened — the ~99% case that needs no rewrite evaluates the original
 * source untouched. Memoized per source string; a parse fault returns the source
 * unchanged (compile()/evaluate() report it).
 *
 * This arm is a pure function of the SOURCE, which is why it is memoized under
 * the source alone. The Date-valued-BINDING arm (#7168) cannot be — see
 * {@link rewriteTemporalEquality}.
 */
function rewriteTemporalCallEquality(source: string, reach: Reach): string {
  if (typeof source !== 'string' || !source.trim()) return source;
  const cached = temporalRewriteCache[reach].get(source);
  if (cached !== undefined) return cached;
  // Cheap gate: a rewrite needs an equality operator AND a Timestamp-returning call.
  const gated = (source.includes('==') || source.includes('!='))
    && [...timestampReturningFunctions()].some((fn) => source.includes(fn));
  if (!gated) { rememberRewrite(reach, source, source); return source; }

  // `authored` serves a lowered `has()` too: {@link rewriteIndexedHas} adds no level.
  const out = rewriteTree(source, 'authored', (ast) => {
    let changed = false;
    walkCel(ast, reach, {
      enter: (node, bound) => {
        if ((node.op !== '==' && node.op !== '!=') || !Array.isArray(node.args) || node.args.length !== 2) return;
        const args = node.args as unknown[];
        const [left, right] = args;
        // Wrap the field operand paired with a Timestamp-returning call. Guard `isFieldRead`
        // so we never wrap a literal, another call, or an arithmetic sub-tree.
        if (isTimestampCall(left) && isFieldRead(right, bound, reach)) { args[1] = wrapInDate(right); changed = true; }
        else if (isTimestampCall(right) && isFieldRead(left, bound, reach)) { args[0] = wrapInDate(left); changed = true; }
      },
    });
    return changed;
  });
  rememberRewrite(reach, source, out);
  return out;
}

/** Bounded memo, per {@link Reach}, of source → temporal-equality-rewritten source (#3183). */
const temporalRewriteCache: RewriteCache = { every: new Map(), listed: new Map() };
const TEMPORAL_REWRITE_CACHE_MAX = 500;
function rememberRewrite(reach: Reach, source: string, rewritten: string): void {
  const cache = temporalRewriteCache[reach];
  // Simple FIFO cap — expression sources are few and long-lived; this only guards
  // against an unbounded set of one-off dynamic strings.
  if (cache.size >= TEMPORAL_REWRITE_CACHE_MAX) {
    const first = cache.keys().next().value;
    if (first !== undefined) cache.delete(first);
  }
  cache.set(source, rewritten);
}

/**
 * A `==`/`!=` occurrence whose verdict depends on the SCOPE and not on the
 * source: BOTH operands name a scope path, so which one (if either) holds a
 * Date at evaluation time is unknowable from the AST. See
 * {@link bindingEqualityCandidates}.
 */
type BindingEqualityCandidate = { readonly a: readonly string[]; readonly b: readonly string[] };

/**
 * Every `<path> ==/!= <path>` occurrence in `source`, as the two scope paths.
 *
 * This is the part of the #7168 analysis that IS a pure function of the source,
 * so it is parsed once per source and memoized — which is what keeps the
 * scope-aware arm off the hot path. A source with no such occurrence (a literal
 * comparison, an arithmetic operand, no equality at all) can never need the
 * binding rewrite, and that verdict is final for every row.
 */
function bindingEqualityCandidates(source: string): readonly BindingEqualityCandidate[] {
  const cached = bindingEqCandidateCache.get(source);
  if (cached !== undefined) return cached;
  const out: BindingEqualityCandidate[] = [];
  // Cheap gate first: no equality operator, no candidate — and no parse.
  if (source.includes('==') || source.includes('!=')) {
    try {
      // `rewritten`: this finds candidates and rewrites nothing.
      const ast = recordScopeEnv('rewritten').parse(source).ast;
      walkCel(ast, 'every', {
        enter: (node, bound) => {
          if ((node.op !== '==' && node.op !== '!=') || !Array.isArray(node.args) || node.args.length !== 2) return;
          const a = scopePath(node.args[0], bound);
          const b = scopePath(node.args[1], bound);
          if (a && b) out.push({ a, b });
        },
      });
    } catch {
      // A parse fault is compile()/evaluate()'s to report; no candidates here.
      out.length = 0;
    }
  }
  rememberCandidates(source, out);
  return out;
}

/** Bounded memo of source → its {@link BindingEqualityCandidate}s (#7168). */
const bindingEqCandidateCache = new Map<string, readonly BindingEqualityCandidate[]>();
function rememberCandidates(source: string, candidates: readonly BindingEqualityCandidate[]): void {
  if (bindingEqCandidateCache.size >= TEMPORAL_REWRITE_CACHE_MAX) {
    const first = bindingEqCandidateCache.keys().next().value;
    if (first !== undefined) bindingEqCandidateCache.delete(first);
  }
  bindingEqCandidateCache.set(source, candidates);
}

/**
 * True when this occurrence is the #7168 shape **in this scope**: one side holds
 * a `Date` and the other an ISO-8601 temporal string. Both conditions are read
 * off the values in hand — never off a static type, which under
 * `unlistedVariablesAreDyn` says nothing.
 */
function isDateBindingPair(c: BindingEqualityCandidate, scope: Record<string, unknown>): boolean {
  const va = resolveScopePath(scope, c.a);
  const vb = resolveScopePath(scope, c.b);
  return (vb instanceof Date && coercionFor(va, 'temporal') === 'date')
    || (va instanceof Date && coercionFor(vb, 'temporal') === 'date');
}

/**
 * #7168 — wrap the ISO-string operand of a `<path> ==/!= <path>` whose
 * counterpart is a **Date-valued binding**, so the comparison is Timestamp vs
 * Timestamp instead of string vs Timestamp.
 *
 * Same three-condition discipline as {@link rewriteFaultedOperands}, and the
 * middle one is what keeps the fix from becoming the mirror-image defect:
 *  1. the operand is a scope path — never a literal, a call, or an arith
 *     sub-tree, so its value is readable before deciding;
 *  2. the counterpart is a `Date` **in this scope** — not a temporal call (the
 *     {@link rewriteTemporalCallEquality} arm owns that), not a `date(...)`
 *     call, not a date-shaped string;
 *  3. this operand's own value is an ISO-8601 temporal string that parses
 *     ({@link coercionFor}).
 *
 * Condition 3 is load-bearing and deliberately strict. `date()` is `toDate` —
 * `new Date(String(v))` — so wrapping unconditionally would coerce operands that
 * are not dates at all, and JS date parsing is lenient enough to invent
 * equalities: `"5"` and `"05"` are different strings but BOTH parse to
 * 2001-05-01, turning a correct `false` into a silent `true`. Requiring an
 * ISO-8601 string leaves every non-date comparison exactly as it answers today.
 *
 * Deliberately NOT covered: a date-ONLY string (`"2026-06-20"`) against a Date
 * carrying wall-clock time (`2026-06-20T14:33:00Z`) stays `false`. `date()`
 * parses, it does not truncate to a calendar day, and those two operands are
 * genuinely different instants. Truncating both sides to a day would make
 * `record.dt == previous.dt` a day-granularity comparison — the same
 * silent-wrong-answer defect pointing the other way.
 *
 * Returns the source as it is when no operand qualifies.
 */
function rewriteDateBindingEquality(
  source: string, origin: TextOrigin, scope: Record<string, unknown>, reach: Reach,
): string {
  return rewriteTree(source, origin, (ast) => {
    let changed = false;
    walkCel(ast, reach, {
      enter: (node, bound) => {
        if ((node.op !== '==' && node.op !== '!=') || !Array.isArray(node.args) || node.args.length !== 2) return;
        const args = node.args as unknown[];
        for (const side of [0, 1] as const) {
          const path = scopePath(args[side], bound);
          if (!path) continue;
          const counterpartPath = scopePath(args[1 - side], bound);
          if (!counterpartPath) continue;
          if (!(resolveScopePath(scope, counterpartPath) instanceof Date)) continue;
          if (coercionFor(resolveScopePath(scope, path), 'temporal') !== 'date') continue;
          args[side] = wrapInCall('date', args[side] as CelNode);
          changed = true;
        }
      },
    });
    return changed;
  });
}

/**
 * The temporal-equality rewrite: coerce a date-string field operand so `==`/`!=`
 * against a Timestamp compares instants instead of silently never matching.
 *
 * Two arms, layered so they compose on one expression:
 *  - **temporal CALL** counterpart (#3183) — `record.due == today()`. A pure
 *    function of the source, memoized per source string;
 *  - **Date-valued BINDING** counterpart (#7168) — `record.due == previous.due`
 *    where `previous.due` arrived from the driver as a `Date` and `record.due`
 *    from a JSON payload as `"2026-06-20"`. Same logical field, same instant,
 *    and the comparison answered a silent `false` — `{ ok: true, value: false }`,
 *    no fault, no log line. Runs only when a `scope` is supplied.
 *
 * Why the second arm needs the scope, and why it is NOT memoized under the
 * source: a binding's runtime type is not in the AST. `record.due` and
 * `previous.due` are the same shape whether either holds a `Date`, a string, or
 * null, and under `unlistedVariablesAreDyn` the static type says nothing either.
 * The verdict is therefore a property of the ROW, not of the expression — so
 * caching it under the source key would apply row 1's verdict to row 2. What IS
 * cached per source is the *analysis* ({@link bindingEqualityCandidates}): the
 * occurrences whose verdict could depend on a scope at all. Sources without one
 * — the overwhelming majority — take the memoized static path and never reparse.
 */
export function rewriteTemporalEquality(
  source: string, scope?: Record<string, unknown>, reach: Reach = 'every',
): string {
  const out = rewriteTemporalCallEquality(source, reach);
  if (!scope) return out;
  const candidates = bindingEqualityCandidates(out);
  if (candidates.length === 0) return out;
  if (!candidates.some((c) => isDateBindingPair(c, scope))) return out;
  return rewriteDateBindingEquality(out, originOf(out, source), scope, reach);
}

/** True when `node` is the CEL `null` literal (`{ op: 'value', args: null }`). */
function isNullLiteral(node: unknown): boolean {
  return isCelNode(node) && node.op === 'value' && node.args === null;
}

/** True when `node` is already a `dyn(...)` call — so the wrap is idempotent. */
function isDynCall(node: unknown): boolean {
  return isCelNode(node) && node.op === 'call'
    && Array.isArray(node.args) && node.args[0] === 'dyn';
}

/** Wrap a branch in `dyn(...)` so a concrete-typed branch unifies with `null`. */
function wrapInDyn(node: CelNode): CelNode {
  return { op: 'call', args: ['dyn', [node]] };
}

/**
 * #3306 — make the blessed null-guard idiom `cond ? <value> : null` compile and
 * evaluate. cel-js's ternary type-unifier requires both branches to share a type,
 * and a concrete `int`/`double`/`string` branch does NOT unify with `null` — so
 * even `true ? 5 : null` faults *"Ternary branches must have the same type"* and
 * the whole formula silently evaluates to null. But a `Field.formula` is inherently
 * nullable — `guard ? value : null` is the canonical "compute value, else blank"
 * shape (and the catalog blesses both ternary and `== null`). We restore it by
 * wrapping the non-null branch in `dyn(...)`: `dyn(x)` returns `x` unchanged at
 * runtime and only relaxes its STATIC type to `dyn`, which unifies with `null`.
 *
 * The rewrite is:
 *   - **null-only** — fires ONLY when exactly one ternary branch is a `null`
 *     literal, so a genuine mismatch (`cond ? "a" : 5`) is left to error as before;
 *   - **value-preserving** — `dyn(x)` never changes the runtime value, and the
 *     wrapped branch's own sub-expression is still type-checked (an inner
 *     date-arith fault still surfaces — the soundness gate relies on this);
 *   - **idempotent** — a branch already `dyn(...)` (or itself `null`) is not
 *     re-wrapped, and nested ternaries are handled by the recursive walk.
 *
 * Returns the (possibly rewritten) source; only reserializes when a rewrite
 * actually happened. Memoized; a parse fault returns the source unchanged.
 */
export function rewriteNullableTernary(
  source: string, authored = source, reach: Reach = publishReach(authored),
): string {
  if (typeof source !== 'string' || !source.trim()) return source;
  const origin = originOf(source, authored);
  const cache = nullableTernaryCache[origin][reach];
  const cached = cache.get(source);
  if (cached !== undefined) return cached;
  // Cheap gate: a rewrite needs a ternary AND a `null` literal branch.
  if (!source.includes('?') || !source.includes('null')) {
    rememberNullableRewrite(cache, source, source);
    return source;
  }
  const out = rewriteTree(source, origin, (ast) => relaxNullBranches(ast, reach));
  rememberNullableRewrite(cache, source, out);
  return out;
}

/** The tree step of {@link rewriteNullableTernary}, in place; true when it wrapped a branch. */
function relaxNullBranches(ast: unknown, reach: Reach): boolean {
  let changed = false;
  walkCel(ast, reach, {
    enter: (node) => {
      if (node.op !== '?:' || !Array.isArray(node.args) || node.args.length !== 3) return;
      const args = node.args as unknown[];
      const left = args[1];
      const right = args[2];
      // Exactly one branch is `null` → wrap the other so the pair unifies to `dyn`.
      // Skip when the non-null branch is already `dyn(...)` or itself a null literal.
      if (isNullLiteral(right) && !isNullLiteral(left) && isCelNode(left) && !isDynCall(left)) {
        args[1] = wrapInDyn(left); changed = true;
      } else if (isNullLiteral(left) && !isNullLiteral(right) && isCelNode(right) && !isDynCall(right)) {
        args[2] = wrapInDyn(right); changed = true;
      }
    },
  });
  return changed;
}

/** Bounded memo, per {@link TextOrigin} and {@link Reach}, of source → null-guard-rewritten source (#3306). */
const nullableTernaryCache: Readonly<Record<TextOrigin, RewriteCache>> = {
  authored: { every: new Map(), listed: new Map() },
  rewritten: { every: new Map(), listed: new Map() },
};
const NULLABLE_TERNARY_CACHE_MAX = 500;
function rememberNullableRewrite(cache: Map<string, string>, source: string, rewritten: string): void {
  if (cache.size >= NULLABLE_TERNARY_CACHE_MAX) {
    const first = cache.keys().next().value;
    if (first !== undefined) cache.delete(first);
  }
  cache.set(source, rewritten);
}

/**
 * #25267 — make `has()` over a selection whose receiver is not a plain name
 * (`has(data.environments[0].storage.usedMb)`, `has(lookup(x).y)`) type-check
 * and evaluate, as the CEL spec defines it: `has(e.f)` is a presence test on
 * field `f` of whatever `e` evaluates to, and `e` may be any expression.
 *
 * cel-js 8.0.0's `has()` macro walks the selection chain back to its root and
 * refuses the argument (`has() invalid argument`) unless that root is an
 * identifier — so an index or a call anywhere in the chain faulted every time
 * it was checked or run, while a page's `visibleWhen` (whose publish gate
 * parses but does not type-check) published clean and failed open.
 *
 * The call is lowered to `e.?f.hasValue()`. That is the CEL spec's own
 * definition of optional field selection (`e.?f` is `optional.of(e.f)` when
 * `has(e.f)`, else `optional.none()`), so the two are the same test, and cel-js
 * evaluates the receiver `e` exactly as `has()` does: an absent key on the way
 * to the last selection still faults (`No such key`), only the last one answers
 * `false`. `cel-has-indexed-receiver.test.ts` pins the two forms against each
 * other over every value kind.
 *
 * The rewrite is:
 *   - **narrow** — it fires ONLY on a `has()` whose argument is a `.` selection
 *     rooted in something other than an identifier. `has(record.a.b)` is left to
 *     cel-js, and so is every argument the spec itself refuses: a bare name
 *     (`has(status)`) or an index as the LAST step (`has(a[0])`) still faults
 *     `has() invalid argument`;
 *   - **applied where cel-js type-checks** — `evaluate`, `compile` and the
 *     checker-backed helpers ({@link firstUndeclaredReference},
 *     {@link inferCelType}, the overload-fault probe), which are the only places
 *     the macro's refusal can arise. The parse-only front end
 *     ({@link parseCelToAst}) keeps the authored `has(…)` call, which parses
 *     already, so an AST consumer that keys on a `has()` call still finds it;
 *   - **idempotent** — the lowered form carries no `has()` call to lower again.
 *
 * Returns the (possibly rewritten) source; only reserializes when a rewrite
 * actually happened. Memoized; a parse fault returns the source unchanged.
 */
export function rewriteIndexedHas(source: string, reach: Reach = publishReach(source)): string {
  if (typeof source !== 'string' || !source.trim()) return source;
  const cached = indexedHasCache[reach].get(source);
  if (cached !== undefined) return cached;
  // Cheap gate: a rewrite needs a `has(` call.
  if (!HAS_CALL_RE.test(source)) {
    rememberIndexedHasRewrite(reach, source, source);
    return source;
  }
  const out = rewriteTree(source, 'authored', (ast) => {
    let changed = false;
    // Children first, so a `has()` nested inside a lowered receiver is lowered too.
    // Before #46987 this rewrite missed only the operand of `!` and of unary minus.
    walkCel(ast, reach === 'every' ? reach : 'args', {
      leave: (node) => {
        const selection = indexedHasSelection(node);
        if (!selection) return;
        node.op = 'rcall';
        node.args = ['hasValue', { op: '.?', args: selection.args }, []];
        changed = true;
      },
    });
    return changed;
  });
  rememberIndexedHasRewrite(reach, source, out);
  return out;
}

/** A `has(` call, spaced or not, not the tail of a longer name or a member call. */
const HAS_CALL_RE = /(^|[^\w$.])has\s*\(/;

/**
 * The argument of `node` when it is a `has()` call {@link rewriteIndexedHas}
 * lowers — a `.` selection whose chain of `.` / `.?` steps ends in something
 * other than an identifier — or `null`.
 */
function indexedHasSelection(node: CelNode): CelNode | null {
  if (node.op !== 'call' || !Array.isArray(node.args) || node.args[0] !== 'has') return null;
  const callArgs: unknown = node.args[1];
  if (!Array.isArray(callArgs) || callArgs.length !== 1) return null;
  const selection: unknown = callArgs[0];
  if (!isCelNode(selection) || selection.op !== '.' || !Array.isArray(selection.args)) return null;
  let root: unknown = selection.args[0];
  while (isCelNode(root) && (root.op === '.' || root.op === '.?') && Array.isArray(root.args)) {
    root = root.args[0];
  }
  return isCelNode(root) && root.op !== 'id' ? selection : null;
}

/** Bounded memo, per {@link Reach}, of source → indexed-`has()`-lowered source (#25267). */
const indexedHasCache: RewriteCache = { every: new Map(), listed: new Map() };
const INDEXED_HAS_CACHE_MAX = 500;
function rememberIndexedHasRewrite(reach: Reach, source: string, rewritten: string): void {
  const cache = indexedHasCache[reach];
  if (cache.size >= INDEXED_HAS_CACHE_MAX) {
    const first = cache.keys().next().value;
    if (first !== undefined) cache.delete(first);
  }
  cache.set(source, rewritten);
}

/** Coerce cel-js's BigInt-flavored return into spec-friendly JS values. */
function coerce(value: unknown): unknown {
  if (typeof value === 'bigint') {
    // BigInt → number when safe, else string to avoid silent truncation.
    if (value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER)) {
      return Number(value);
    }
    return value.toString();
  }
  if (Array.isArray(value)) return value.map(coerce);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = coerce(v);
    return out;
  }
  return value;
}

/**
 * A string that is *entirely* a JS number literal: optional sign, integer
 * and/or fractional part, optional exponent. Deliberately strict — `"5.0"`,
 * `"250000.00"`, `"-3"`, `"1e3"` match; `"5px"`, `"0x10"`, `" "`, `""`,
 * `"1,000"`, `"v2"` do not.
 */
// The fractional part is a single optional `(?:\.\d*)?` group anchored by the
// literal `.` — never the ambiguous `\d+\.?\d*`, whose adjacent unbounded
// quantifiers (`\d+\d*` when the dot is absent) backtrack polynomially on long
// digit runs (CodeQL ReDoS). This matches the same strings without the hazard.
const NUMERIC_STRING_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/**
 * A string that is an ISO-8601 date (`"2026-06-20"`) or date-time
 * (`"2026-06-20T08:15:35.244Z"`, `"2026-06-20 08:15"`, `"...+02:00"`). Strict
 * and anchored — no nested unbounded quantifiers, so no ReDoS hazard (every
 * sub-group is bounded or a single `\.\d+`). `Field.date` / `Field.datetime`
 * serialize to these; cel-js compares them as `string` and faults against the
 * `google.protobuf.Timestamp` returned by `today()` / `now()` / `daysFromNow()`.
 */
const ISO_TEMPORAL_STRING_RE =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

/**
 * cel-js's code for the operand-type fault this engine accommodates. Raised
 * from `lib/operators.js` when a comparison or arithmetic operator sees a
 * `string` on one side and a number on the other, and phrased
 * `no such overload: dyn<string> >= int`.
 */
const CEL_NO_SUCH_OVERLOAD_CODE = 'no_such_overload';

/**
 * Whether a fault is the one ADR-0032 §1c accommodates — numeric and date
 * fields that serialize as strings (`Field.rating` → `"5.0"`, `Field.currency`
 * → `"250000.00"`, `Field.date` → `"2026-06-20"`) tripping a cel-js operand
 * overload in flow conditions / formulas (#1530, #1534) even though the schema
 * and the build-time validator treat them as numeric / temporal.
 *
 * Read off the error CLASS and its structured `code`, never off its prose —
 * the same rule {@link classifyCelFault} follows one function below, and for a
 * sharper reason than symmetry (#6679). This predicate was the last
 * message-text read in this file that armed behaviour after #6223 / PR #6677,
 * and the phrase it matched is reachable from a **native** throw: our own
 * `matches()` stdlib binding is `new RegExp(String(re)).test(...)`, so an
 * uncompilable pattern escapes cel-js unwrapped as a `SyntaxError` echoing the
 * pattern verbatim — `Invalid regular expression: /no such overload(/`. The
 * pattern can come from the source or, via `matches(record.name, record.re)`,
 * from a row.
 *
 * That armed the retry on a fault ADR-0032 §1c never claimed, and the
 * consequence is not cosmetic: when hydration lets the expression
 * short-circuit around the throwing call, the retry *succeeds* and returns a
 * value where the fault was the right answer, so two expressions differing
 * only in whether a regex literal contains the phrase disagree about whether
 * they fault at all. Pinned both ways in `cel-overload-retry-trigger.test.ts`.
 */
function isNumericOverloadError(err: unknown): boolean {
  return err instanceof EvaluationError && err.code === CEL_NO_SUCH_OVERLOAD_CODE;
}

/**
 * The operators that RAISE on a string-versus-number/Timestamp operand pair
 * instead of answering one. This membership is the entire basis of the §1c
 * rescue below — for these operators a mixed pair cannot have produced an
 * answer, so rewriting the operand cannot change one.
 *
 * Measured per operator on cel-js 8.0.0 (#7098), against an int literal, a
 * number-valued field, a `today()` Timestamp and a Date-valued field:
 *
 *  - `<` `<=` `>` `>=` `+` `-` `*` `/` `%` — **fault**, every shape:
 *    `no such overload: dyn<string> >= int`. Listed. A date's text beside a
 *    Timestamp no longer comes here for an ordering ({@link registerDateTextOrdering})
 *    or a subtraction ({@link registerDateTextSubtraction}), but where a row is asked again.
 *  - `==` `!=` — **answer**, `false` / `true`. CEL equality is defined across
 *    types, so `record.s == 5` over `{ s: "5" }` is a clean `false`, not a
 *    fault. DELIBERATELY ABSENT: coercing an equality is exactly the defect
 *    this function closes — the author's string equality already had an answer.
 *    The separate problem that a `Field.date` string never equals a Timestamp is
 *    owned by {@link rewriteTemporalEquality}, which wraps it statically and
 *    per-occurrence on the CLEAN path, where the two sides are known from the
 *    source rather than guessed from an unrelated conjunct's fault, and by
 *    {@link registerDateTextEquality} for an operand whose value only the run knows.
 *  - `in` — **answers** too (`"7" in [1, 7]` is a clean `false`). Absent for the
 *    same reason, and a date's text is {@link registerDateTextEquality}'s there too.
 */
const COERCIBLE_OPS: ReadonlySet<string> = new Set([
  '<', '<=', '>', '>=', '+', '-', '*', '/', '%',
]);

/** What an operand will actually BE at evaluation time — see {@link operandKind}. */
type OperandKind = 'number' | 'temporal' | 'string' | 'unknown';

/**
 * The scope path a node names, or null when it names none: `record.n` →
 * `['record','n']`, a bare `status` (the flattened flow scope) → `['status']`,
 * and `record.items[0].price` / `record["n"]` → the same walk through a CONSTANT
 * index. Null for everything else — a call, an arithmetic sub-tree, a variable
 * bound by a comprehension (`bound`, see {@link walkCel}) — which is what keeps the
 * rewrite below to operands whose runtime value we can actually read before deciding.
 */
function scopePath(node: unknown, bound: ReadonlySet<string> = NO_NAMES): string[] | null {
  if (!isCelNode(node)) return null;
  if (node.op === 'id' && typeof node.args === 'string') return bound.has(node.args) ? null : [node.args];
  if (node.op === '.' && Array.isArray(node.args) && node.args.length === 2) {
    const [base, member] = node.args;
    if (typeof member !== 'string') return null;
    const head = scopePath(base, bound);
    return head ? [...head, member] : null;
  }
  if (node.op === '[]' && Array.isArray(node.args) && node.args.length === 2) {
    const [base, index] = node.args;
    if (!isCelNode(index) || index.op !== 'value') return null;
    const key = index.args;
    if (typeof key !== 'string' && typeof key !== 'bigint' && typeof key !== 'number') return null;
    const head = scopePath(base, bound);
    return head ? [...head, String(key)] : null;
  }
  return null;
}

/** Resolve a {@link scopePath} against the scope; `undefined` when any hop is absent. */
function resolveScopePath(scope: Record<string, unknown>, path: readonly string[]): unknown {
  let cur: unknown = scope;
  for (const seg of path) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur;
}

/** The {@link OperandKind} of a concrete runtime value. */
function valueKind(v: unknown): OperandKind {
  if (typeof v === 'number' || typeof v === 'bigint') return 'number';
  if (v instanceof Date) return 'temporal';
  if (typeof v === 'string') return 'string';
  return 'unknown';
}

/**
 * What the operand will actually be when cel-js evaluates it — read off the
 * literal, off the known return type of a stdlib call, or (for a scope path) off
 * the value ALREADY IN HAND in this scope. Reading the scope rather than the
 * static type is what makes the "this comparison provably faulted" test exact
 * under `unlistedVariablesAreDyn`, where every field is statically `dyn`.
 *
 * `unknown` is the safe answer and the common one: an arithmetic sub-tree, a
 * comprehension variable, an absent key. An `unknown` counterpart licenses no
 * rewrite on this reading alone; {@link rewriteFaultedOperands} may still read
 * its value off the scope ({@link evaluatesToTimestamp}).
 */
function operandKind(node: unknown, scope: Record<string, unknown>, bound: ReadonlySet<string>): OperandKind {
  if (!isCelNode(node)) return 'unknown';
  if (node.op === 'value') return valueKind(node.args);
  // #38135 — every call the environment declares a Timestamp, `addDays(today(), 30)` included.
  if (isTimestampCall(node)) return 'temporal';
  if (node.op === 'call' && Array.isArray(node.args) && typeof node.args[0] === 'string') {
    const fn = node.args[0];
    if (fn === 'double' || fn === 'int' || fn === 'uint') return 'number';
    return 'unknown';
  }
  const path = scopePath(node, bound);
  if (!path) return 'unknown';
  const resolved = resolveScopePath(scope, path);
  return resolved === undefined ? 'unknown' : valueKind(resolved);
}

/**
 * The coercion this operand needs to meet `counterpart`, or null when it is not
 * one ADR-0032 §1c rescues: entirely-numeric literals → `double(…)` (#1534) and
 * ISO-8601 date / date-time strings → `date(…)` (#1530). Strings that are
 * neither — a zip like `"02134"`, free text — return null and the original loud
 * fault is preserved, exactly as before.
 *
 * The coercion must MATCH the counterpart: a numeric string opposite a Timestamp
 * (or an ISO string opposite a number) is a genuine mismatch, not a §1c
 * serialization artifact, and is left to fault.
 */
function coercionFor(value: unknown, counterpart: OperandKind): 'double' | 'date' | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (counterpart === 'number' && NUMERIC_STRING_RE.test(trimmed)) {
    return Number.isFinite(Number(trimmed)) ? 'double' : null;
  }
  if (counterpart === 'temporal' && ISO_TEMPORAL_STRING_RE.test(trimmed)) {
    return Number.isNaN(Date.parse(trimmed)) ? null : 'date';
  }
  return null;
}

/** Wrap an AST node in a one-argument stdlib call (`double(x)` / `date(x)`). */
function wrapInCall(fn: string, node: CelNode): CelNode {
  return { op: 'call', args: [fn, [node]] };
}

/** Evaluates an AST sub-tree in the scope and binding of the faulted evaluation; throws as the program does. */
type SubtreeEvaluator = (node: CelNode) => unknown;

/**
 * #39104 — true when `node` evaluates, in the faulted evaluation's own scope, to
 * a Timestamp. {@link operandKind} reads a counterpart off the AST, so a
 * Timestamp it cannot name statically stayed `unknown`, and a date field's text
 * opposite it was never coerced: `(c ? now() : today()) - record.d`,
 * `(now() + duration('1h')) - record.d` and `[now()][0] - record.d` faulted on
 * every row, while `now() - record.d` evaluated. Reading the value instead
 * answers every spelling the same way. CEL has no side effects, so the
 * counterpart is the same Timestamp when the retry evaluates it. A sub-tree that
 * faults, or answers anything but a Timestamp (`null` from the `dyn()` ternary's
 * other branch included), stays `unknown`, and the original fault is kept.
 */
function evaluatesToTimestamp(
  node: unknown, evaluateSubtree: SubtreeEvaluator | undefined, bound: ReadonlySet<string>,
): boolean {
  if (!evaluateSubtree || !isCelNode(node)) return false;
  // On its own, a macro's variable would be read as the scope's entry of that name.
  let readsBound = false;
  walkCel(node, 'every', { enter: (n) => { if (n.op === 'id' && bound.has(n.args as string)) readsBound = true; } });
  if (readsBound) return false;
  try {
    return evaluateSubtree(node) instanceof Date;
  } catch {
    return false;
  }
}

/**
 * #7098 — coerce the operands that PROVABLY faulted, and only those.
 *
 * The predecessor of this function hydrated the whole scope and re-ran the
 * expression, on a docblock claim that "it can never change a comparison that
 * already evaluated cleanly". That claim was false and load-bearing: the retry
 * knows only that the WHOLE expression faulted, so rewriting the scope
 * re-interprets every OTHER comparison too. `record.n >= 4 && record.s == "5.0"`
 * over `{ n: "7", s: "5.0" }` faults on the first conjunct, hydrates BOTH fields,
 * and answers `false` — the author's deliberate string equality was `true` in
 * evaluation 1, and nothing reports that it was overruled.
 *
 * So the rewrite is now **per-occurrence**, the same discipline
 * {@link rewriteTemporalEquality} already documents ("no field-wide trade-off"),
 * and one step stricter — it is per operand POSITION, so a field compared to an
 * int in one conjunct and to a string literal in another keeps both answers.
 *
 * An operand is rewritten only where all three hold, which together make the
 * docblock's guarantee true by construction rather than by assertion:
 *  1. the operator is one of {@link COERCIBLE_OPS} — no string↔number/Timestamp
 *     overload exists, so a mixed pair cannot have produced an answer;
 *  2. the counterpart is a number or a Timestamp *in this scope*, established by
 *     {@link operandKind} against the values in hand, not by static type — or,
 *     where that reading is `unknown` (a ternary, a sum, an index), a Timestamp
 *     its own evaluation in this scope answers ({@link evaluatesToTimestamp},
 *     #39104);
 *  3. this operand's own value is a §1c serialization artifact
 *     ({@link coercionFor}).
 *
 * The walk rewrites the children before their parent (#39104), so a counterpart
 * is evaluated with its own faulted operands already coerced:
 * `(record.due < today() ? now() : today()) - record.picked_up_at` evaluates.
 *
 * Returns the rewritten source, or null when no operand qualifies — in which
 * case the caller preserves the original loud error rather than guessing. That
 * is the deliberate trade: shapes the walk cannot read (a comprehension
 * variable, a computed index) now FAULT where they were once silently rescued,
 * because a silent rescue of an operand we cannot prove faulted is precisely the
 * defect this closes.
 */
function rewriteFaultedOperands(
  source: string,
  scope: Record<string, unknown>,
  reach: Reach,
  evaluateSubtree?: SubtreeEvaluator,
): string | null {
  let ast: unknown;
  try {
    // It ran and faulted on an operand, so it parsed within its own bound.
    ast = recordScopeEnv('rewritten').parse(source).ast;
  } catch {
    return null;
  }
  let changed = false;
  walkCel(ast, reach, {
    leave: (node, bound) => {
      if (!COERCIBLE_OPS.has(node.op) || !Array.isArray(node.args) || node.args.length !== 2) return;
      const args = node.args as unknown[];
      for (const side of [0, 1] as const) {
        const operand = args[side];
        const path = scopePath(operand, bound);
        if (!path) continue;
        const value = resolveScopePath(scope, path);
        let counterpart = operandKind(args[1 - side], scope, bound);
        // #39104 — asked only for an ISO text operand, the one a Timestamp coerces.
        if (counterpart === 'unknown' && coercionFor(value, 'temporal') === 'date'
          && evaluatesToTimestamp(args[1 - side], evaluateSubtree, bound)) counterpart = 'temporal';
        if (counterpart !== 'number' && counterpart !== 'temporal') continue;
        const fn = coercionFor(value, counterpart);
        if (!fn) continue;
        args[side] = wrapInCall(fn, operand as CelNode);
        changed = true;
      }
    },
  });
  return changed ? printCel(ast) : null;
}

/**
 * cel-js's code for a bounds violation. Raised **only** from the parser
 * (`Parser#limitExceeded`, one call site per limit key), so it always arrives as
 * a {@link ParseError} and must be read before the ParseError → `parse` rule
 * below — otherwise every `maxAstNodes` / `maxDepth` overrun would be reported
 * as a syntax fault.
 */
const CEL_LIMIT_EXCEEDED_CODE = 'limit_exceeded';

/**
 * The evaluate-time cel-js codes that describe the EXPRESSION rather than the
 * DATA, and therefore stay `type` instead of falling to `runtime`.
 *
 * The membership test is "would this fault reproduce on every input?". At
 * evaluate time cel-js runs its checker with `isEvaluating: true`
 * (`Environment#evaluate` → `#evalTypeChecker`, built as
 * `new TypeChecker(opts, true)`), so *every* fault — including the ones the
 * checker raises — arrives as an {@link EvaluationError}. The phase therefore
 * cannot separate the two, and the code has to.
 *
 * Exactly one code qualifies on cel-js 8.0.0, measured per code (#6223):
 * `unknown_variable` means the ROOT identifier the expression names is not
 * bound in this scope at all — a property of the expression against the call
 * site's contract, not of any row. `@objectstack/objectql`'s `cel-fault`
 * already gives it its own author advice ("the field is fine; the thing you
 * hung it off isn't available here").
 *
 * Deliberately NOT here, each with the reason:
 *  - `no_such_key` — a record may carry a key on one row and not the next, so
 *    it is a fact about the data. `cel-fault` gives it its own sentence too.
 *  - `no_such_overload` — this is ADR-0032 §1c, the string-serialized numeric /
 *    date field (`record.rating >= 4` where `rating` is `"5.0"`). Data.
 *  - `int_conversion_error` / `uint_conversion_error` /
 *    `double_conversion_error` — cel-js phrases these as `int() type error: …`,
 *    which is what put them on `type` before #6223. Converting a value that
 *    cannot convert is a data fault; the word "type" in the prose was the only
 *    reason they were graded otherwise.
 *  - `no_matching_overload` — genuinely ambiguous: it covers both an unknown
 *    function (`PRIOR(x)`) and a known one called with the wrong runtime types
 *    (`size(record.x)` on a scalar). Under `unlistedVariablesAreDyn` the second
 *    is data-dependent, so it stays `runtime` — which is also its verdict
 *    before #6223, i.e. this is not a re-grade. The unknown-function case is
 *    already caught earlier and louder: {@link celEngine.compile} reads
 *    `check()`'s `{ valid: false }` and answers `type` at build time (#1877).
 *  - `heterogeneous_list_element`, `invalid_index_type`,
 *    `invalid_comprehension_range`, `invalid_condition_type`,
 *    `invalid_logical_operand` — all "this VALUE has the wrong type", decided
 *    against the row, not against the source.
 */
const CEL_DECLARATION_CODES: ReadonlySet<string> = new Set(['unknown_variable']);

/**
 * Grade a cel-js fault off the error **class** it was thrown as and its
 * structured `code` — never off its prose. Returns `undefined` for anything
 * that is not a cel-js error.
 *
 * Why not the message (#6133, #6223): `classifyError` used to decide between
 * `parse` / `type` / `runtime` / `bounds` by regex-matching the error text, and
 * cel-js embeds the **author's own source line** in `message` (see
 * `formatErrorWithHighlight` in `lib/errors.js`). The text being matched is
 * therefore text the author writes. `kind` is not an internal field — it is
 * interpolated verbatim into the author-facing rejection text (`objectql`'s
 * `rule-validator` / `cel-fault`) and into the REST error body's `reason` — so
 * the author is told which of *their* mistakes this was, by a rule their own
 * field names can flip. Measured on cel-js 8.0.0, one `no such overload`
 * evaluation fault, four field names, one wrong answer per polluted name:
 *
 * ```text
 * record.status        > 1  ->  runtime   (right)
 * record.parse_status  > 1  ->  parse     (wrong — "your expression is broken")
 * record.syntax_mode   > 1  ->  parse     (wrong)
 * record.type_code     > 1  ->  type      (wrong)
 * ```
 *
 * #6133 / PR #6202 closed the ParseError arm this way and left `type` /
 * `runtime` on the keyword table pending a per-code audit. #6223 is that audit,
 * and it deletes the table outright: see {@link CEL_DECLARATION_CODES} for the
 * evaluate-time verdicts and {@link classifyError} for why nothing is left for
 * a keyword to decide.
 *
 * There is deliberately no `TypeError` arm. cel-js's `TypeError` is raised only
 * by the non-evaluating `TypeChecker` (`createError = isEvaluating ?
 * evaluationError : typeError`), which runs only inside `Environment#check` —
 * and that method catches it and *returns* `{ valid: false, error }` rather
 * than throwing. So a cel-js `TypeError` can never reach a `catch` block here;
 * an arm for it would be dead code. The check-time `TypeError → type` mapping
 * does exist, in {@link celEngine.compile}, where that returned object is read.
 */
function classifyCelFault(err: unknown): 'parse' | 'bounds' | 'type' | 'runtime' | undefined {
  if (err instanceof ParseError) {
    return err.code === CEL_LIMIT_EXCEEDED_CODE ? 'bounds' : 'parse';
  }
  if (err instanceof EvaluationError) {
    return CEL_DECLARATION_CODES.has(err.code) ? 'type' : 'runtime';
  }
  return undefined;
}

/**
 * Resolve a thrown fault into the {@link EvalError} the caller reports.
 *
 * Everything that is not a cel-js error faulted *while evaluating* and carries
 * no structured contract at all — our own stdlib bindings, a caller-supplied
 * `os.*` API, a native JS throw — so `runtime` is the honest answer and the
 * only one. It is not a fallback worth "improving" with a keyword table: the
 * residual arm was never dormant, and its prose is author- and *data*-
 * controlled through our own `matches()` binding, which hands cel-js a native
 * `SyntaxError` whose message echoes the pattern (measured, #6223):
 *
 * ```text
 * matches(record.name, "type(")                  ->  type    (was)
 * matches(record.name, "Exceeded maxAstNodes(")  ->  bounds  (was)
 * matches(record.name, "unexpected(")            ->  parse   (was)
 * matches(record.name, record.re)                ->  type    (was) — from a ROW
 * ```
 *
 * All four are one native regex-compilation failure, i.e. `runtime`.
 */
function classifyError(err: unknown, located = false): EvalResult<never> {
  const message = err instanceof Error ? err.message : String(err);
  const kind = classifyCelFault(err) ?? 'runtime';
  const pos = located ? celFaultRange(err) : undefined;
  // ADR-0157 D2: the code is data of one record, so a reporter tells two of them apart.
  const unknownCalendar = err instanceof WorkCalendarUnresolvedError && err.reason === 'not_found' ? err.calendar : undefined;
  return { ok: false, error: { kind, message, ...(pos ? { pos } : {}), ...(unknownCalendar !== undefined ? { unknownCalendar } : {}) } };
}

/** A cel-js error object — the three classes that carry a structured `code` and `range`. */
function isCelFault(err: unknown): err is ParseError | EvaluationError | CelTypeError {
  return err instanceof ParseError || err instanceof EvaluationError || err instanceof CelTypeError;
}

/**
 * The source range a cel-js fault points at (#27904): `ParseError#range` /
 * `TypeError#range` / `EvaluationError#range`, UTF-16 offsets into the text
 * cel-js read, `end` exclusive. `undefined` when the fault carries none
 * (`expression_must_be_string`, a non-cel-js throw) — ⛔ never a guessed `0`.
 *
 * The offsets are into the text cel-js READ. Every caller passes `located`
 * only when that text is the author's source byte for byte; a source the
 * #3306 / #25267 rewrites reserialized is read as different text, and a range
 * into it would point the author at characters they never wrote.
 */
function celFaultRange(err: unknown): { start: number; end: number } | undefined {
  if (!isCelFault(err)) return undefined;
  const range = err.range;
  if (!range || !Number.isInteger(range.start) || !Number.isInteger(range.end)) return undefined;
  return { start: range.start, end: range.end };
}

/**
 * cel-js's own structured code for a fault (#27904) — the parser's
 * (`unexpected_token`, `expected_token`, `unexpected_character`,
 * `unterminated_string`, …) or the checker's (`no_such_overload`, …). Read off
 * the error object, never off its prose (the #6223 rule {@link classifyCelFault}
 * follows); `undefined` for anything that is not a cel-js error.
 */
function celFaultCode(err: unknown): string | undefined {
  if (!isCelFault(err)) return undefined;
  return typeof err.code === 'string' && err.code ? err.code : undefined;
}

/**
 * What {@link compileCel} answers: the {@link DialectEngine.compile} verdict,
 * and beside it the engine's own fault code when it refused.
 *
 * Package-internal — `validateExpression` reads `celCode` into the
 * `invalid-cel` refusal's params. Not on {@link EvalError}: that type reaches
 * callers that put it into logs and error bodies, where a second `code` beside
 * an ADR-0112 `error.code` would read as one.
 */
export interface CelCompileOutcome {
  readonly result: EvalResult<unknown>;
  /** cel-js's code for the fault ({@link celFaultCode}); absent on success or when it named none. */
  readonly celCode?: string;
}

/**
 * {@link celEngine.compile}, keeping the fault's cel-js code (#27904).
 * `celEngine.compile` is this with the code dropped, so the two can never
 * disagree about a verdict.
 */
export function compileCel(source: string): CelCompileOutcome {
  return compileText(source, publishedText(source, publishReach(source)));
}

/** What the compile check reads of `source`: the rewrites `evaluate` runs too, but the ones for a date's text. */
function publishedText(source: string, reach: Reach): string {
  return rewriteNullableTernary(rewriteIndexedHas(source, reach), source, reach);
}

/**
 * The {@link Reach} at which the compile check and the checks beside it read
 * `source`: `every` only where the text at `listed` is refused. So a formula that
 * was accepted is judged as before, and one that is accepted only at `every`
 * (a condition with `null` inside another one, `!has(record.rows[0].q)`) is judged
 * in the text that is evaluated. Remembered per source, oldest out first.
 */
function publishReach(source: string): Reach {
  const known = publishReaches.get(source);
  if (known !== undefined) return known;
  const listed = publishedText(source, 'listed');
  const reach = listed === publishedText(source, 'every') || compileText(source, listed).result.ok ? 'listed' : 'every';
  if (publishReaches.size >= PUBLISH_REACHES_MAX) publishReaches.delete(publishReaches.keys().next().value as string);
  publishReaches.set(source, reach);
  return reach;
}
const publishReaches = new Map<string, Reach>();
const PUBLISH_REACHES_MAX = 500;

/**
 * The verdict on a source the type check accepted. An untyped parameter lets an
 * optional value through that check, and the call then faults on every row, so it
 * is refused here (#48015). `ownText`: the checker read the author's own text.
 */
function acceptedUnlessOptional(ast: unknown, ownText: boolean): CelCompileOutcome {
  const fault = optionalArgumentFault(ast);
  if (!fault) return { result: { ok: true, value: ast } };
  const { message, pos } = fault;
  return { result: { ok: false, error: { kind: 'type', message, ...(ownText && pos ? { pos } : {}) } } };
}

/** The verdict on `parsed`, the text `source` was rewritten to. */
function compileText(source: string, parsed: string): CelCompileOutcome {
  const origin = originOf(parsed, source);
  try {
    // The canonical parse env (#24536): parsing and checking neither mutate
    // it nor call the stdlib, so one environment serves every compile.
    const env = compileEnv(origin);
    // #3306 — accept the null-guard idiom `cond ? <value> : null`, which cel-js's
    // ternary unifier otherwise rejects (`int`/`double`/`string` ≠ `null`). Same
    // rewrite the runtime uses, so build and eval agree on what is valid.
    // #25267 — and `has()` over an indexed receiver, lowered the same way.
    const compiled = env.parse(parsed);
    // Surface check errors eagerly. cel-js's `check()` returns a
    // `TypeCheckResult` object (`{ valid, type?, error? }`) — NOT an array —
    // so the type fault (including `found no matching overload for 'PRIOR(dyn)'`
    // when a condition calls an UNKNOWN function) only surfaces when we read
    // `valid === false`. The previous `Array.isArray(...)` guard never matched
    // an object, so unknown-function predicates type-checked clean and were
    // silently accepted by `objectstack build` / `registerFlow`, then no-op'd
    // the flow at runtime (#1877). Reading the documented shape closes that.
    const checkResult = compiled.check?.();
    // #47061 — `'N-' + 3 * 1.5` is accepted, and no row has an answer.
    const certain = checkResult?.valid && holdsWholeThenDecimal(compiled.ast)
      ? certainDecimalFault(decimalEnv(origin), parsed) : null;
    if (certain || checkResult?.valid === false) {
      // #46986 — either typing may accept; refused by both, the words are this one's.
      const second = certain ? null : leftOperandReading(origin).env.parse(parsed);
      if (second?.check?.()?.valid) return acceptedUnlessOptional(second.ast, parsed === source);
      const fault = certain ?? checkResult?.error;
      const message = fault?.message ?? 'expression failed type checking';
      // #27904 — the range only when the checker read the author's own text.
      const pos = parsed === source ? celFaultRange(fault) : undefined;
      const celCode = celFaultCode(fault);
      return {
        result: { ok: false, error: pos ? { kind: 'type', message, pos } : { kind: 'type', message } },
        ...(celCode ? { celCode } : {}),
      };
    }
    return acceptedUnlessOptional(compiled.ast, parsed === source);
  } catch (err) {
    const celCode = celFaultCode(err);
    return {
      result: classifyError(err, parsed === source),
      ...(celCode ? { celCode } : {}),
    };
  }
}

/**
 * One pass of an evaluation: how far its rewrites walk, and whether it tried a
 * text that depends on that ({@link rewriteFaultedOperands},
 * {@link runLeftOperandReading}). If not, a pass over the same text at the other
 * {@link Reach} ends the same way.
 */
interface EvaluationPass {
  /** The formula as its author wrote it, which says a text's {@link TextOrigin}. */
  readonly authored: string;
  readonly reach: Reach;
  changed: boolean;
}

/**
 * Run `source` on `reading`, with ADR-0032 §1c's one retry for fields stored as
 * text.
 *
 * String-serialized fields make CEL raise `no such overload`: numeric fields
 * (`rating` → `"5.0"`, `amount` → `"250000.00"`) on `record.rating >= 4`
 * (#1534), and date/datetime fields (`end_date` → `"2026-06-20"`) on
 * `now() - record.end_date` (#1530), since cel-js reads the raw string beside the
 * `google.protobuf.Timestamp` from `now()` etc. (An ordering and a subtraction
 * of the two answer without this retry: {@link registerDateTextOrdering},
 * {@link registerDateTextSubtraction}.) Coerce those operands —
 * and ONLY those — and retry ONCE. #7098: the coercion is per operand POSITION, not scope-wide, so a comparison that already evaluated
 * cleanly is never re-interpreted; the scope itself is never rewritten, so a
 * numeric-looking string RETURNED by the expression keeps its type too. When no
 * operand provably faulted, or the retry still cannot type-check, the original
 * loud error is reported.
 */
function runWithTextOperands(
  reading: Reading, source: string, scope: Record<string, unknown>, pass: EvaluationPass,
): unknown {
  try {
    return runProgram(reading(originOf(source, pass.authored)), source, scope);
  } catch (err) {
    if (!isNumericOverloadError(err)) throw err;
    // #39104 — a counterpart the AST cannot name a Timestamp is read off its own
    // value, in this scope and binding (uncached: a sub-tree).
    const coercedSource = rewriteFaultedOperands(source, scope, pass.reach, (node) =>
      reading('rewritten').env.parse(printCel(node))(scope));
    if (coercedSource === null) throw err;
    pass.changed = true;
    try {
      return runProgram(reading('rewritten'), coercedSource, scope);
    } catch {
      // Hydration did not resolve it — surface the original fault, not the
      // retry's, so the message reflects what the author actually wrote.
      throw err;
    }
  }
}

/** The two readings differ only over the result of one of these operators. */
const ARITHMETIC_RE = /[-+*/%]/;

/**
 * The answer of {@link leftOperandReading} for a row on which the first reading
 * faulted, or null when it has none either (#46986).
 *
 * Decided per ROW, because a branch the row does not reach cannot fault. So that
 * a formula does not mean one thing on this row and another on the next, it is
 * read with {@link withComparisonsByValue} first: then it answers as the first
 * reading does wherever both answer. The formula as it stands is asked last,
 * and answers a row only where the right comparison leads to a real fault: that
 * row keeps the answer it always had. Only at `listed`: a row that had no answer
 * must not get one from the wrong comparison.
 */
function runLeftOperandReading(
  source: string, scope: Record<string, unknown>, pass: EvaluationPass,
): { raw: unknown } | null {
  if (!ARITHMETIC_RE.test(source)) return null;
  const byValue = withComparisonsByValue(source);
  if (byValue !== source) pass.changed = true;
  for (const text of pass.reach === 'listed' ? new Set([byValue, source]) : [byValue]) {
    try {
      return { raw: runWithTextOperands(leftOperandReading, text, scope, pass) };
    } catch { /* The caller reports the first reading's fault. */ }
  }
  return null;
}

/** The calls whose answer depends on the type its operand is read as, not on its value. */
const TYPE_READING_CALLS: ReadonlySet<string> = new Set(['int', 'string', 'type']);

/**
 * `source` with `dyn(…)` around what {@link leftOperandReading} types as a whole
 * number, wherever that type and not the value would decide the answer: beside
 * `==` / `!=` (cel-js compares two whole numbers strictly, so `1 + 4.0 == 5` was
 * false) and in {@link TYPE_READING_CALLS}. Remembered per source, oldest out first.
 */
function withComparisonsByValue(source: string): string {
  const known = byValueSources.get(source);
  if (known !== undefined) return known;
  let out = source;
  try {
    const program = leftOperandReading('rewritten').env.parse(source);
    // Refused: there are no types to read, and no answer either.
    if (program.check?.()?.valid && wrapTypedInts(program.ast)) out = printCel(program.ast);
  } catch { /* It does not parse. */ }
  if (byValueSources.size >= BY_VALUE_SOURCES_MAX) byValueSources.delete(byValueSources.keys().next().value as string);
  byValueSources.set(source, out);
  return out;
}
const byValueSources = new Map<string, string>();
const BY_VALUE_SOURCES_MAX = 500;

/** The in-place walk of {@link withComparisonsByValue}, on a checked tree: true when it wrapped anything. */
function wrapTypedInts(node: unknown): boolean {
  if (Array.isArray(node)) return node.map(wrapTypedInts).some(Boolean);
  if (!isCelNode(node)) return false;
  const changed = wrapTypedInts(node.args);
  const operands = node.op === '==' || node.op === '!=' ? node.args
    : node.op === 'call' && TYPE_READING_CALLS.has((node.args as [string])[0]) ? (node.args as [string, unknown])[1]
    : null;
  if (!Array.isArray(operands) || !operands.some(isTypedInt)) return changed;
  operands.forEach((operand, i) => { operands[i] = wrapInDyn(operand as CelNode); });
  return true;
}

/** True when the type check read `node`, which is not a literal, as a whole number. */
function isTypedInt(node: unknown): boolean {
  return isCelNode(node) && node.op !== 'value'
    && (node as { checkedType?: { name?: string } }).checkedType?.name === 'int';
}

export const celEngine: DialectEngine = {
  dialect: 'cel',

  compile(source: string): EvalResult<unknown> {
    return compileCel(source).result;
  },

  evaluate<T = unknown>(expr: Expression, ctx: EvalContext): EvalResult<T> {
    if (expr.dialect !== 'cel') {
      return {
        ok: false,
        error: { kind: 'dialect', message: `celEngine cannot evaluate dialect '${expr.dialect}'` },
      };
    }
    const source = expr.source;
    if (typeof source !== 'string' || source.length === 0) {
      // AST-only inputs: cel-js does not currently expose a public API to
      // re-execute a parsed AST without re-serializing. `source` is the
      // canonical persisted form and is what this engine evaluates, so an
      // envelope carrying only `ast` has no evaluable form here and is
      // reported as such rather than run.
      return {
        ok: false,
        error: { kind: 'parse', message: 'AST-only evaluation not yet supported; persist `source`' },
      };
    }

    // One instant for the call: a second reading must see the clock of the first.
    let instant: Date | undefined;
    const now = () => ctx.now ?? (instant ??= new Date());
    // #27904 — the text cel-js read, so a fault's range is reported only when
    // that text is the author's source (see `celFaultRange`).
    let readSource: string | undefined;
    let isLengthOfTime = false;
    try {
      // Scope FIRST: `can` is answered about the acting subject by IDENTITY, and
      // the subject is the canonical `EvalUser` object `buildScope` mints. The
      // binding therefore has to be made from the scope, not beside it —
      // rebuilding a lookalike user here would give `current_user.can(…)` a
      // receiver that is equal to the bound one and not the same as it.
      const scope = buildScope(ctx);
      const outer = activeBinding;
      const binding = {
        now,
        timezone: ctx.timezone ?? 'UTC',
        permissionBinding: {
          subject: scope.current_user,
          permissions: ctx.permissions,
          systemPermissions: ctx.systemPermissions,
        },
        optionLabels: ctx.optionLabels,
        workCalendars: ctx.workCalendars,
      };
      // One run of the formula. It reads a date's text as `dateText` says.
      const run = (dateText: DateTextReading): unknown => {
        activeBinding = { ...binding, dateText };
        // #3183 — coerce a date-field operand compared with `==`/`!=` against a
        // temporal function (`date(record.d) == today()`), so a `Field.date` string
        // matches the Timestamp instead of silently never equalling it. No-op (and
        // no reserialize) for any source without such a comparison.
        // #7168 — `scope` extends that to a Date-valued BINDING counterpart
        // (`record.due == previous.due`, `previous` hydrated by the driver): the
        // runtime type of a binding is not in the AST, so this arm is decided per
        // row against the values in hand. Non-date operands are untouched.
        // #3306 — then relax the null-guard idiom `cond ? <value> : null` so a
        // nullable numeric/string formula evaluates instead of faulting cel-js's
        // ternary unifier. #25267 — and lower `has()` over an indexed receiver,
        // which cel-js's macro refuses, to the spec-equivalent `e.?f.hasValue()`.
        // All rewrites are no-ops for sources that don't need them.
        const textAt = (reach: Reach): string => rewriteNullableTernary(
          rewriteTemporalEquality(rewriteIndexedHas(source, reach), scope, reach), source, reach,
        );
        const answer = (text: string, pass: EvaluationPass): unknown => {
          try {
            return runWithTextOperands(evaluationReading, text, scope, pass);
          } catch (err) {
            // Past a bound: no reading has room for it, and none may make some.
            if (classifyCelFault(err) === 'bounds') throw err;
            const second = runLeftOperandReading(text, scope, pass);
            // The author's fault is the first reading's, whatever the second one said.
            if (!second) throw err;
            return second.raw;
          }
        };
        const evalSource = textAt('every');
        const pass: EvaluationPass = { authored: source, reach: 'every', changed: false };
        const answerAsListed = (): unknown => answer(textAt('listed'), { authored: source, reach: 'listed', changed: false });
        if (evalSource !== source && !isAcceptedCel(evalSource) && isAcceptedCel(textAt('listed'))) {
          // Refused with the wrappers around the deeper calls, and accepted without.
          readSource = textAt('listed');
          return answerAsListed();
        }
        readSource = evalSource;
        try {
          return answer(evalSource, pass);
        } catch (err) {
          // #47111 — first ask the same text with the comparison as it was: below.
          if (dateText.decided) throw err;
          // #46987 — a row that faults now keeps the answer it had ({@link Reach}).
          if (!pass.changed && textAt('listed') === evalSource) throw err;
          try { return answerAsListed(); } catch { throw err; }
        }
      };
      try {
        let raw: unknown;
        let fault: { readonly err: unknown; readonly source: string | undefined } | undefined;
        for (const reach of DATE_TEXT_REACHES) {
          const dateText: DateTextReading = { reach, decided: false };
          try {
            raw = run(dateText);
            // #47500 — no field holds a length of time. Where the text of a date was read for
            // one, the row is asked as before too: a date field answers, a computed date faults.
            isLengthOfTime = reach === 'subtraction' && dateText.decided && holdsLengthOfTime(raw);
            if (isLengthOfTime) continue;
            break;
          } catch (err) {
            // #47111, #47316, #47410, #47500 — a date that is read now can lead to a branch that
            // faults. Such a row is asked as before, and keeps the answer it had. Where it
            // had none, the first fault is told: it is the one past the comparisons that
            // are right.
            fault ??= { err, source: readSource };
            if (dateText.decided) continue;
            readSource = fault.source;
            throw fault.err;
          }
        }
        return { ok: true, value: coerce(raw) as T };
      } finally {
        activeBinding = outer;
      }
    } catch (err) {
      const failed = classifyError(err, readSource === source);
      if (!isLengthOfTime || failed.ok) return failed;
      // On the first line: it is the one that a log and a refused save carry.
      const message = failed.error.message.replace(/^.*/, (line) => `${line}; ${WHOLE_VALUE_IS_LENGTH_OF_TIME}`);
      return { ok: false, error: { ...failed.error, message } };
    }
  },
};
