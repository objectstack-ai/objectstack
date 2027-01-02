// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { RowLevelSecurityPolicy } from '@objectstack/spec/security';
import type { ExecutionContext } from '@objectstack/spec/kernel';
// The contract's own list of kernel-resolved context keys an app may never
// supply. Consumed — not redeclared — so this merge and `stageRlsMembership`'s
// resolver screen can never disagree about which keys are reserved.
import { RESERVED_RLS_MEMBERSHIP_KEYS } from '@objectstack/spec/contracts';
import { kernelQueuesOf } from './kernel-queue-membership.js';
import { rlsOperationForVerb } from './lifecycle-verb-rls-operation.js';
// [ADR-0056 D4 / ADR-0058 D1] `isSupportedRlsExpression` and `sqlPredicateToCel`
// used to be DEFINED in this file. #4983 hoisted them into `@objectstack/formula`
// — verbatim, behaviour-preserving — because `@objectstack/lint` must ask the
// SAME question at authoring time and may never import a runtime. This file is
// now a consumer of that one definition, exactly as the lint gate is; there is
// no second copy for the `=` / `IN` bridge to drift against.
import { compileCelToFilter, isSupportedRlsExpression, sqlPredicateToCel } from '@objectstack/formula';
import type { CelFilterFailReason } from '@objectstack/formula';
// [#20212] The platform's two shared comparand faces: the SAME functions the
// engine's `where` seam and analytics' read-scope guard call. Called on every
// compiled policy filter, never restated (see `judgeCompiledComparands`).
import { assertListComparandShapes, normalizeFilterComparandTypes } from '@objectstack/spec/data';
// [ADR-0053 D-D1, amended 2026-09-30 — #5930] The shared lowering, run on every
// compiled policy filter right after the two faces above
// (`judgeCompiledComparands`), so `using` and `check` hand their consumers the
// same lowered filter.
import { lowerFilterCondition, type FilterLoweringOptions } from '@objectstack/spec/data';
// [#21242] The number-comparand verdict the engine's `where` door consults
// (`@objectstack/objectql`'s `number-comparand-declared-type-door.ts`), read
// here from the same spec module — one verdict, one set of judged operators,
// one refusal sentence — and run on every compiled policy filter
// (`judgeCompiledComparands`).
import {
  NUMBER_COMPARAND_DOOR_LIST_OPERATORS,
  NUMBER_COMPARAND_DOOR_SCALAR_OPERATORS,
  filterSubtreeProvenanceOf,
  markFilterSubtreeProvenance,
  numberComparandDoorVerdict,
  numberComparandFieldVerdict,
  numberComparandRefusalMessage,
  type NumberComparandDoorFieldMeta,
} from '@objectstack/spec/data';
// [#21376] The boolean-comparand verdict the engine's `where` door consults
// beside the number one (`@objectstack/objectql`'s
// `boolean-comparand-declared-type-door.ts`), read from the same spec module —
// one verdict, one set of accepted spellings, one refusal sentence — and run in
// the same walk as the number arm (`judgeCompiledComparands`).
import {
  booleanComparandDoorVerdict,
  booleanComparandFieldVerdict,
  booleanComparandRefusalMessage,
  type BooleanComparandDoorFieldMeta,
} from '@objectstack/spec/data';
// [ADR-0139 D2 step 2] The RLS deny sentinel is declared ONCE, in the spec's
// `data` entry, because the engine recognises it by identity and cannot import
// this plugin. This file holds no second literal: it returns the spec's object
// and exports it under the name every consumer here already imports.
import { RLS_DENY_FILTER as SPEC_RLS_DENY_FILTER } from '@objectstack/spec/data';
// [#24164 ruling E′] An object's declared default row scope, recognised by
// identity so its compiled filter can say where it came from.
import { isObjectDefaultRowScopePolicy } from './object-default-row-scope.js';

/**
 * Why a policy's predicate produced no filter — the compiler's OWN answer,
 * carried instead of discarded.
 *
 * `compileCelToFilter` already returns `{ reason, detail }` on every refusal;
 * until #13639 `compileExpression` consumed `!ok` and threw the rest away one
 * line before the only place that could surface it. The extra member is this
 * file's own drop, which the compiler reports as a SUCCESS (`ok: true`) and
 * {@link isEmptyMembershipFilter} then refuses — same silent denial, so it
 * joins the same vocabulary rather than staying unnamed. `refused-comparand`
 * is the shared comparand faces' refusal of a compiled filter
 * ({@link judgeCompiledComparands}).
 */
type RlsDropReason = CelFilterFailReason | 'empty-membership' | 'unknown-field' | 'refused-comparand';

/** A dropped policy's cause: the compiler's reason plus its human `detail`. */
export interface RlsDropCause {
  reason: RlsDropReason;
  /** The compiler's `detail` — names the variable path, the member index, the bound. */
  detail: string;
}

/**
 * [#25866] {@link RLSCompiler.compileRowPredicate}'s answer: the ONE
 * predicate's filter, judged by the same field guard and comparand faces a
 * `check` clause passes, or the cause it produced none — which the caller
 * reads as "this row cannot be judged" and applies the entry as its lock.
 */
export type RlsRowPredicateOutcome =
  | { filter: Record<string, unknown>; cause?: undefined }
  | { filter: null; cause: RlsDropCause };

/** {@link RLSCompiler.compileExpressionOutcome}'s answer: the filter, or why there is none. */
type RlsCompileOutcome =
  | { filter: Record<string, unknown>; cause?: undefined }
  | { filter: null; cause: RlsDropCause };

/**
 * RLS User Context
 * Variables available for RLS expression evaluation.
 */
interface RLSUserContext {
  id?: string;
  /**
   * Active organization id for the request. RLS expressions reference
   * this as `current_user.organization_id`. Sourced from
   * `ExecutionContext.tenantId` (the runtime keeps the abstract
   * "tenant" name, but at the data/RLS layer the canonical column is
   * `organization_id` — see better-auth's organization plugin).
   */
  organization_id?: string;
  positions?: string[];
  /**
   * IDs of all users that share the active organization with the
   * current user (incl. self). Pre-resolved by the runtime so RLS can
   * scope identity tables like `sys_user` via
   * `id IN (current_user.org_user_ids)` without needing subquery
   * support in the compiler. This is the one well-known membership set;
   * arbitrary §7.3.1 sets arrive via `ExecutionContext.rlsMembership`
   * and are merged in under their own keys (see {@link RLSCompiler.compileFilter}).
   */
  org_user_ids?: string[];
  /**
   * [ADR-0105 D2] Every organization the caller holds a valid membership in —
   * the `group` posture's union org scope. RLS expressions reference it as
   * `<org column> IN (current_user.accessible_org_ids)`, whether that column is
   * `organization_id` or an app's own (`employer_org`, say).
   *
   * Sourced from `ExecutionContext.accessible_org_ids`, which the runtime
   * already computes for the Layer 0 tenancy wall. Like {@link org_user_ids}
   * this set is CORE-resolved and PRE-resolved — pre-resolved precisely so the
   * compiler needs no subquery support — and for the same reason it is
   * reserved: `RESERVED_RLS_MEMBERSHIP_KEYS` refuses it from an app's
   * `rlsMembership` bag, because a wall an app could redefine would not be a
   * wall.
   *
   * ⚠️ Reserving a key obliges someone to FILL it. Until commit 470746ae4 nobody did:
   * `packages/spec` declared the key's SHAPE (`accessible_org_ids?: string[]`)
   * and named core as its resolver, an app was refused from supplying it, and
   * this interface did not carry it — so every predicate naming it dropped out
   * and `RLS_DENY_FILTER` returned zero rows with no error raised. An empty
   * list is indistinguishable from "this user really has no data", which is how
   * that shape survived three green static gates.
   */
  accessible_org_ids?: string[];
  /**
   * [ADR-0142 D3] The machine names of the ownership queues the caller belongs
   * to in the active organization — what `owner_id == null && queue in
   * current_user.queues` reads. Kernel-resolved from the ownership-queue
   * service (`kernel-queue-membership.ts`) and reserved like the sets above:
   * `RESERVED_RLS_MEMBERSHIP_KEYS` refuses it from any `rlsMembership` bag,
   * so an app cannot seat a caller in a queue. Unresolved (no user, no
   * service, a failed read) it stays absent and the predicate fails closed.
   */
  queues?: string[];
  /**
   * The caller's unique, auth-enforced email. RLS expressions reference it as
   * `current_user.email` for human-readable, *seedable* owner scoping
   * (`owner = current_user.email`). Email is exposed because it is UNIQUE; the
   * user's display `name` is deliberately NOT exposed — names collide, and a
   * collision on an ownership predicate is an access-control leak.
   */
  email?: string;
  [key: string]: unknown;
}

/**
 * The declared-column set a compiled policy is judged against.
 *
 * Supplied by the caller because only the caller can resolve it (the plugin's
 * `getObjectFieldNames`, which prefers ObjectQL's live SchemaRegistry over the
 * boot-time metadata artifact). `undefined` means "not resolvable here", and a
 * compile with no guard behaves exactly as it did before the guard existed —
 * a schema that cannot be loaded must not manufacture denials.
 */
export interface RlsFieldGuard {
  /** Every column the object declares, exactly as `getObjectFieldNames` builds it. */
  declared: ReadonlySet<string>;
  /**
   * [ADR-0053 D-D1 item 7 — #5930] The columns the object declares as
   * `datetime`, read from the same declaration as {@link declared}. The shared
   * lowering's whole-day rule (a bare-day `$lte`, a `$between`) rewrites these
   * columns only, the scope `SqlDriver` holds — so a `date`, `time` or
   * non-temporal column reaches `using`'s drivers and `check`'s evaluator
   * byte-identical to before. Absent (no guard, or a caller that did not read
   * the types) means the seam cannot read the declared type, so the rule
   * applies TYPE-BLIND (item 7's second half — the engine's `where` seam reads
   * an object with no field map the same way): the drivers keep no copy of the
   * rule to fall back on, and on `Field.date` text `< next-day` orders exactly
   * as `<= day`. The NULL-polarity guards do not depend on it.
   */
  datetime?: ReadonlySet<string>;
  /**
   * [#21242] Each declared column as the spec's number-comparand verdict reads
   * it (its `type`, and a `formula`'s `returnType`), from the same declaration
   * as {@link declared}. A compiled policy comparand a NUMERIC column cannot be
   * compared with — a string the numeric grammar does not read, a boolean, a
   * `Date`, an array — is refused here as the engine's `where` door refuses
   * it (`INVALID_FILTER` / 400 there), and a numeric string is narrowed to its
   * number ({@link judgeCompiledComparands}). Absent, nothing is judged: the
   * door the engine runs for an object with no field map judges nothing
   * either.
   *
   * [#21376] The map records EVERY declared column (`security-plugin.ts`'s
   * `loadObjectFieldNames` writes each one, and leaves the class to the
   * verdict), so it is also the slice the spec's boolean-comparand verdict
   * reads — the same `type` / `returnType` pair (`BooleanComparandDoorFieldMeta`).
   * A comparand a BOOLEAN column cannot be compared with (`'yes'`, a number
   * other than `1` / `0` — whatever the verdict refuses) is refused here as the
   * engine's `where` door refuses it, and an accepted spelling is narrowed to
   * its boolean. Each verdict decides which columns it judges; the two classes
   * are disjoint.
   *
   * [#47569] It is also what says that a field standing alone in a predicate
   * (`active`, `!record.active`) is a yes/no field, so that it compiles to
   * `{ active: true }` / `{ active: false }`. Absent, or for a column of any
   * other type, such a predicate does not compile and its policy is dropped.
   */
  number?: ReadonlyMap<string, NumberComparandDoorFieldMeta>;
}

/** {@link judgeCompiledFields}' answer. */
type RlsFieldVerdict =
  | { ok: true }
  | { ok: false; detail: string };

/**
 * Every column a compiled {@link https://www.mongodb.com/docs Mongo-style}
 * FilterCondition NAMES — at any depth, in any polarity. `null` means the tree
 * contains a shape this walker does not model, which is a REFUSAL, not an
 * empty answer.
 *
 * ## Why the compiled filter and not the predicate text
 *
 * This is the whole point of the seam. A source-text matcher has to enumerate
 * the spellings of negation (`!=`, `!(…)`, `not in`, an arm after the first),
 * and the one it has not been told about is the one that gets through — which
 * is the defect one level over, not its repair. The compiled tree has no
 * spellings: `cel-to-filter.ts` lowers `!` to `$not`, `||` to `$or`, `&&` to
 * `$and`, and every column it names lands as a plain object key whatever
 * position the author wrote it in. Walking that is positional-agnostic by
 * construction, and it stays correct when the pushdown compiler learns a new
 * source form, because a new form still has to lower into this same shape.
 *
 * ## The rules, and where they differ from the ingress collector
 *
 * Two collectors already answer "which columns does this filter name" —
 * `collectFilterFieldKeys` (`@objectstack/metadata-protocol`) and
 * `collectFilterFieldNames` (`@objectstack/objectql`). This one keeps their
 * first rule verbatim and INVERTS their second, deliberately:
 *
 * - **`$and` / `$or` / `$not` are combinators, recursed into; a non-`$` key is
 *   a column.** Same as both.
 * - ⚠️ **Any OTHER `$`-prefixed key at NODE level REFUSES here** (`null`),
 *   where the ingress collectors skip it without descending. Their direction is
 *   right for a gate that must not invent 400s on caller input; it is wrong
 *   here, because the input is not caller input — it is THIS compiler's own
 *   output, which emits `$and` / `$or` / `$not` and nothing else at node level.
 *   An unmodelled combinator therefore means the tree grew a shape this guard
 *   has not been taught, and leaving the columns beneath it unexamined is
 *   precisely the fail-open this guard exists to close.
 * - **A field key's value is scanned only for `{ $field: … }` references** —
 *   the field-to-field comparison `cel-to-filter.ts` emits — which name a
 *   second real column. Other nested keys are a cross-object condition the RLS
 *   compiler refuses at lowering time (`classify` throws `unsupported` on any
 *   `.`-chain), so they cannot appear; they are ignored rather than refused so
 *   this walker never denies on a shape it merely does not produce.
 */
function collectRlsFilterColumns(
  node: unknown,
  out: Set<string> = new Set(),
  depth = 0,
): Set<string> | null {
  // A self-referential filter must not hang the read path. Unlike the ingress
  // collector — which returns what it has — overrunning the bound REFUSES,
  // because an unexamined subtree is an unguarded column.
  if (depth > 32) return null;
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return null;
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (key === '$and' || key === '$or') {
      if (!Array.isArray(value)) return null;
      for (const arm of value) {
        if (collectRlsFilterColumns(arm, out, depth + 1) === null) return null;
      }
      continue;
    }
    if (key === '$not') {
      if (collectRlsFilterColumns(value, out, depth + 1) === null) return null;
      continue;
    }
    if (key.startsWith('$')) return null;
    out.add(key);
    collectFieldReferences(value, out, depth + 1);
  }
  return out;
}

/** Collect `{ $field: 'other_column' }` right-hand references out of an operator bag. */
function collectFieldReferences(spec: unknown, out: Set<string>, depth: number): void {
  if (depth > 32 || spec === null || typeof spec !== 'object') return;
  if (Array.isArray(spec)) {
    for (const item of spec) collectFieldReferences(item, out, depth + 1);
    return;
  }
  for (const [key, value] of Object.entries(spec as Record<string, unknown>)) {
    if (key === '$field') {
      if (typeof value === 'string' && value !== '') out.add(value);
      continue;
    }
    collectFieldReferences(value, out, depth + 1);
  }
}

/**
 * Does every column this compiled policy names exist on the object?
 *
 * The security question underneath: a predicate naming a column the object does
 * not declare cannot narrow anything, and in a NEGATION-carrying position it
 * does not merely fail to narrow — it WIDENS, because a row that has no such
 * column satisfies "column != x" under the settled include-direction ruling
 * (`noValueSatisfiesNegation`, driver-memory / driver-mongodb). That ruling is
 * correct for an ordinary user query and is deliberately untouched; what is
 * wrong is lowering an undeclared column into a filter AT ALL from a policy
 * compiler. So the phantom is stopped here, before any matcher sees it.
 */
function judgeCompiledFields(
  filter: Record<string, unknown>,
  guard: RlsFieldGuard,
): RlsFieldVerdict {
  const named = collectRlsFilterColumns(filter);
  if (named === null) {
    return {
      ok: false,
      detail:
        'the compiled predicate contains a filter shape this guard does not model, so the columns it ' +
        `names could not be enumerated and the policy was refused rather than trusted (compiled to ${JSON.stringify(filter)})`,
    };
  }
  const missing = [...named].filter((column) => !guard.declared.has(column));
  if (missing.length === 0) return { ok: true };
  return {
    ok: false,
    detail:
      `the predicate names ${missing.length === 1 ? 'a column' : 'columns'} the object does not declare ` +
      `(${missing.map((m) => `"${m}"`).join(', ')}), so it cannot narrow anything; in a negation-carrying ` +
      'position it would instead WIDEN the policy to every row the tenant wall admits, so the policy was ' +
      'refused',
  };
}

/** {@link judgeCompiledComparands}' answer: the filter to enforce, or why there is none. */
type RlsComparandVerdict =
  | { ok: true; filter: Record<string, unknown> }
  | { ok: false; detail: string };

/**
 * [#20212] Does this compiled policy filter pass the platform's two shared
 * comparand faces, `assertListComparandShapes` and `normalizeFilterComparandTypes`
 * (`@objectstack/spec/data`)?
 *
 * The faces ARE the rule; this function only routes their answer. The engine
 * runs them on the caller's `where` inside `lowerWhereFilterArray`, BEFORE the
 * middleware chain composes this compiler's output onto `opCtx.ast.where`, so a
 * compiled policy filter reached the driver unjudged. A comparand the faces
 * refuse (the ruled null list member and null ordering bound among them)
 * therefore reached `driver-sql` as a three-valued `NOT IN (…, NULL)`, while
 * the `check` clause of the same policy was evaluated in-process by
 * `matchesFilterCondition`, which answers the same comparand another way: one
 * policy, a read that hid a row its own write check admitted.
 *
 * Judged HERE because this is the one seam both clauses compile through (the
 * read layer compiles `using`, the ADR-0058 D4 write gate compiles `check`,
 * analytics' `getReadFilter` compiles `using`), and because a refusal here can
 * take the existing per-request fail-closed route: the policy joins `deniedBy`
 * exactly as an unresolved variable or a list under `==` does. A judgement at
 * the engine's composed `where` could do neither: the write check never passes
 * it, and there a refusal could only be a 400 the caller cannot act on.
 *
 * [#21242] With the guard's declared column types ({@link RlsFieldGuard.number}),
 * a third face runs between those two: the spec's number-comparand verdict, the
 * one the engine's `where` door consults ({@link narrowPolicyComparands}).
 * A comparand a numeric column cannot be compared with is refused through the
 * same route, and a numeric string is narrowed to its number.
 *
 * [#21376] The same walk carries the boolean arm, as the engine's walk does:
 * the spec's boolean-comparand verdict, read off the same declared types. A
 * comparand a boolean column cannot be compared with (`'yes'`, `2`) is refused
 * through the same route, and `'true'` / `'false'`, `'1'` / `'0'` and `1` / `0`
 * narrow to the boolean each names. Before it ran, `record.flag != 'true'`
 * compiled to `{ flag: { $ne: 'true' } }`, which the read compared with the
 * stored `1` / `0` on SQLite and so kept EVERY row — the exclusion the author
 * wrote was not applied — and which the write check admitted for every row.
 *
 * Returns the faces' own filter (the type face narrows an exact-range `bigint`
 * copy-on-write and returns the same reference otherwise), then LOWERED by the
 * shared `lowerFilterCondition` (ADR-0053 D-D1, amended — #5930): this is the
 * RLS compile seam the amendment names, so the `$between` split, the whole-day
 * upper bound on the guard's `datetime` columns (on every column, type-blind,
 * when the guard carries no type set — {@link rlsLowering}) and the
 * NULL-polarity guards are applied here once, for `using` and `check` alike. A thrown value
 * without the ADR-0112 envelope (a string `code` and a numeric `status`) is not
 * a verdict about the filter, so it is re-thrown rather than dressed up as one.
 */
function judgeCompiledComparands(
  filter: Record<string, unknown>,
  lowering: FilterLoweringOptions,
  declaredFields?: ReadonlyMap<string, NumberComparandDoorFieldMeta>,
  clause: 'using' | 'check' = 'using',
): RlsComparandVerdict {
  try {
    assertListComparandShapes(filter);
    // [#21242] The number-comparand door, in the engine's `where` order:
    // after the shape door, before the comparand-type door. A refusal here
    // leaves through the catch below like the other faces' refusals, so the
    // policy is dropped for `using` and `check` alike: the read gets the deny
    // sentinel and the write a 403, one answer for one comparison. [#21376]
    // The boolean arm rides the same walk, so its refusal leaves the same way.
    const judged = declaredFields ? narrowPolicyComparands(filter, declaredFields, clause, clause) : filter;
    // [ADR-0053 D-D1, amended — #5930] The RLS compile seam's lowering, AFTER
    // both faces (the amendment's items 2-3). No token resolution precedes it
    // because none exists on either clause: the engine resolves the caller's
    // `where` before its middleware composes this filter, and the write check
    // evaluates it directly — measured, a policy comparand `'{today}'` compiles
    // and reaches both consumers verbatim, so the lowering reads it as the
    // non-day string it is and leaves it as written, as every face does today.
    // Never refuses: a shape it does not lower passes through for the face that
    // owns its refusal.
    return { ok: true, filter: lowerFilterCondition(normalizeFilterComparandTypes(judged), lowering) };
  } catch (thrown) {
    // [#21242, #21376] A declared-type arm's refusal carries its own detail,
    // already written for the clause being compiled (see `numberRefusalDetail`
    // and `booleanRefusalDetail`).
    if (thrown instanceof PolicyComparandRefusal) return { ok: false, detail: thrown.detail };
    const { code, status } = (thrown ?? {}) as { code?: unknown; status?: unknown };
    if (!(thrown instanceof Error) || typeof code !== 'string' || typeof status !== 'number') throw thrown;
    // The face's sentence is quoted whole (it names the operator, the field and
    // the position); only its closing full stop is dropped, because the WARN
    // line appends its own sentence after the detail.
    return {
      ok: false,
      detail:
        `the compiled predicate carries a comparand the platform's shared filter faces refuse (${code}), ` +
        'so the policy was not handed to a driver. In the face\'s own words, written for a caller\'s ' +
        `filter: ${thrown.message.replace(/\.$/, '')}`,
    };
  }
}

/**
 * The operators whose one comparand the declared-type arms judge — the spec's
 * list, never a re-listing. [#21376] The boolean arm's list is the number
 * door's BY IDENTITY (`BOOLEAN_COMPARAND_DOOR_SCALAR_OPERATORS`), as in the
 * engine's walk, so both arms judge at the same positions by construction.
 */
const NUMBER_DOOR_SCALAR_OPERATORS: ReadonlySet<string> = new Set(NUMBER_COMPARAND_DOOR_SCALAR_OPERATORS);
/** The operators each of whose MEMBERS the declared-type arms judge (likewise shared by identity). */
const NUMBER_DOOR_LIST_OPERATORS: ReadonlySet<string> = new Set(NUMBER_COMPARAND_DOOR_LIST_OPERATORS);

/** A plain object: a filter node or an operator map, never a comparand (a `Date` is data). */
function isPlainFilterNode(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** `to`, carrying the filter-subtree provenance mark of `from`, the node it replaces. */
function withProvenanceOf<T>(from: unknown, to: T): T {
  const mark = filterSubtreeProvenanceOf(from);
  return mark === null ? to : markFilterSubtreeProvenance(to, mark);
}

/**
 * [#21242] A declared-type arm's refusal of one compiled policy comparand. It
 * carries the ADR-0112 envelope the shared faces' refusals carry, and the
 * detail the fail-closed WARN line prints, already written for the clause
 * being compiled ({@link numberRefusalDetail}, {@link booleanRefusalDetail}).
 * [#21376] One class for both arms: {@link judgeCompiledComparands} routes
 * them the same way.
 */
class PolicyComparandRefusal extends Error {
  readonly code: string;
  readonly status: number;
  readonly detail: string;
  constructor(detail: string, code: string, status: number) {
    super(detail);
    this.name = 'PolicyComparandRefusal';
    this.detail = detail;
    this.code = code;
    this.status = status;
  }
}

/**
 * The WARN detail for a number-door refusal, naming the clause. The spec's
 * sentence is quoted whole bar its closing full stop (the WARN line appends its
 * own sentence), rooted at the clause (`check.amount.$lte`), and it names
 * PostgreSQL's server error only for `using`: that clause is composed into the
 * read a driver binds, while `check` is evaluated in-process and reaches no
 * bind at all (the spec's `NumberComparandRefusalSite.boundByDriver`).
 */
function numberRefusalDetail(clause: 'using' | 'check', code: string, message: string): string {
  const consumer = clause === 'using'
    ? 'the read, where a driver binds it'
    : 'the write check, which evaluates it in-process';
  return (
    `the compiled \`${clause}\` predicate compares a numeric column with a comparand that is not a number (${code}), ` +
    `so the policy was not handed to ${consumer}. In the platform's number-comparand words: ${message.replace(/\.$/, '')}`
  );
}

/**
 * [#21376] The WARN detail for a boolean-arm refusal, naming the clause — the
 * number detail's shape. The spec's sentence is quoted whole bar its closing
 * full stop, rooted at the clause (`using.flag.$ne`).
 */
function booleanRefusalDetail(clause: 'using' | 'check', code: string, message: string): string {
  const consumer = clause === 'using'
    ? 'the read, where a driver binds it'
    : 'the write check, which evaluates it in-process';
  return (
    `the compiled \`${clause}\` predicate compares a boolean column with a comparand that is not a boolean (${code}), ` +
    `so the policy was not handed to ${consumer}. In the platform's boolean-comparand words: ${message.replace(/\.$/, '')}`
  );
}

/**
 * One declared-type arm's judgment of ONE comparand at a judged position: the
 * narrowed value, the comparand unchanged, or a thrown
 * {@link PolicyComparandRefusal}. [#21376] {@link narrowedFieldSpec} hands it
 * every judged position, so both arms judge at the same boundaries.
 */
type JudgeOne = (comparand: unknown, path: string) => unknown;

/**
 * The number arm, bound to a numeric column: by the spec's verdict, the
 * narrowed number, the comparand unchanged, or a thrown
 * {@link PolicyComparandRefusal} in the spec's words — the refusal
 * {@link judgeCompiledComparands} routes.
 */
const numberArm = (meta: NumberComparandDoorFieldMeta, field: string, clause: 'using' | 'check'): JudgeOne =>
  (comparand, path) => {
    const verdict = numberComparandDoorVerdict(meta, comparand);
    if (verdict.verdict === 'narrows') return verdict.value;
    if (verdict.verdict !== 'door-refusal') return comparand;
    const message = numberComparandRefusalMessage({
      field,
      declaredType: meta.type,
      ...(meta.returnType === undefined ? {} : { returnType: meta.returnType }),
      path,
      value: comparand,
      form: verdict.form,
      boundByDriver: clause === 'using',
    });
    // The envelope is spelled as literals, the ones the spec's verdict types its
    // refusal with (`code: 'INVALID_FILTER'`, `status: 400`), so the codes this
    // site stamps are readable at the site (`check:dispatcher-error-vocabulary`).
    throw new PolicyComparandRefusal(numberRefusalDetail(clause, 'INVALID_FILTER', message), 'INVALID_FILTER', 400);
  };

/**
 * [#21376] The boolean arm, bound to a boolean column (`boolean`, `toggle`, a
 * `formula` returning `boolean`): by the spec's verdict
 * (`booleanComparandDoorVerdict`), the boolean an accepted spelling names, the
 * comparand unchanged, or a thrown {@link PolicyComparandRefusal} in the
 * spec's words (`booleanComparandRefusalMessage`). ⛔ Nothing here reads a
 * spelling: the verdict does.
 */
const booleanArm = (meta: BooleanComparandDoorFieldMeta, field: string, clause: 'using' | 'check'): JudgeOne =>
  (comparand, path) => {
    const verdict = booleanComparandDoorVerdict(meta, comparand);
    if (verdict.verdict === 'narrows') return verdict.value;
    if (verdict.verdict !== 'door-refusal') return comparand;
    const message = booleanComparandRefusalMessage({
      field,
      declaredType: meta.type,
      ...(meta.returnType === undefined ? {} : { returnType: meta.returnType }),
      path,
      value: comparand,
      form: verdict.form,
    });
    // Literals, as the number arm spells them (`check:dispatcher-error-vocabulary`).
    throw new PolicyComparandRefusal(booleanRefusalDetail(clause, 'INVALID_FILTER', message), 'INVALID_FILTER', 400);
  };

/** One judged column's constraint, `{ amount: <spec> }`, with its comparands judged by `judge`. */
function narrowedFieldSpec(judge: JudgeOne, spec: unknown, path: string): unknown {
  // Not filter structure: the implicit-equality comparand.
  if (!isPlainFilterNode(spec)) return judge(spec, path);
  // A `{ $field }` reference is not a literal, and a plain object with no `$`
  // key is not this door's subject — each is left for the face that owns it.
  if (typeof spec.$field === 'string' || !Object.keys(spec).some((k) => k.startsWith('$'))) return spec;
  let out: Record<string, unknown> | undefined;
  for (const [op, comparand] of Object.entries(spec)) {
    if (NUMBER_DOOR_SCALAR_OPERATORS.has(op)) {
      const judged = judge(comparand, `${path}.${op}`);
      if (judged !== comparand) (out ??= { ...spec })[op] = judged;
      continue;
    }
    if (!NUMBER_DOOR_LIST_OPERATORS.has(op) || !Array.isArray(comparand)) continue;
    let members: unknown[] | undefined;
    comparand.forEach((member, index) => {
      const judged = judge(member, `${path}.${op}[${index}]`);
      if (judged !== member) (members ??= [...comparand])[index] = judged;
    });
    if (members) (out ??= { ...spec })[op] = withProvenanceOf(comparand, members);
  }
  return out ? withProvenanceOf(spec, out) : spec;
}

/**
 * [#21242] The compiled policy filter with every comparand on a declared
 * numeric column judged by the spec's number-comparand verdict
 * (`numberComparandFieldVerdict` / `numberComparandDoorVerdict`), the one
 * the engine's `where` door consults: refused (thrown, `INVALID_FILTER` /
 * 400), narrowed copy-on-write, or kept. The positions are that door's: the
 * implicit-equality comparand, the scalar comparisons and every member of the
 * list operators, at undotted keys naming a declared column, through `$and`,
 * `$or` and `$not`. A subtree nothing narrowed is returned by reference.
 *
 * Before this ran, a policy such as `record.amount <= '9999-12-31'` on a
 * `number` column compiled and reached both consumers: the read compared the
 * stored number with the text by the driver's own ordering (measured on
 * SQLite, which showed the row), while the write check's evaluator answered by
 * its own reading. The same comparison in a caller's `where` is refused by the
 * engine's door, so the policy is refused here, once, for both clauses. The
 * paths are rooted at the clause being compiled (`check.amount.$lte`).
 *
 * [#21376] Where the number arm does not judge a key, the boolean arm may
 * (`booleanComparandFieldVerdict` / `booleanComparandDoorVerdict`): the two
 * classes are disjoint, so at most one arm judges a key — the engine walk's
 * order, in one traversal with one set of boundaries.
 */
function narrowPolicyComparands<T>(
  node: T,
  fields: ReadonlyMap<string, NumberComparandDoorFieldMeta>,
  path: string,
  clause: 'using' | 'check',
  depth = 0,
): T {
  if (depth > 32 || !isPlainFilterNode(node)) return node;
  let out: Record<string, unknown> | undefined;
  for (const [key, value] of Object.entries(node)) {
    const here = `${path}.${key}`;
    let next: unknown = value;
    if (key === '$and' || key === '$or') {
      if (!Array.isArray(value)) continue;
      let arms: unknown[] | undefined;
      value.forEach((arm, index) => {
        const walked = narrowPolicyComparands(arm, fields, `${here}[${index}]`, clause, depth + 1);
        if (walked !== arm) (arms ??= [...value])[index] = walked;
      });
      if (arms) next = withProvenanceOf(value, arms);
    } else if (key === '$not') {
      next = narrowPolicyComparands(value, fields, here, clause, depth + 1);
    } else {
      // Another `$` key is not a column, and a dotted key names a path, not a
      // declared column: neither is this door's subject.
      if (key.startsWith('$') || key.includes('.')) continue;
      const meta = fields.get(key);
      if (!meta) continue;
      // Only a judged field can refuse or narrow a comparand; a `formula` whose
      // return type is unreadable is `deferred` and everything else
      // `not-judged` — each spec verdict decides, never a list here.
      if (numberComparandFieldVerdict(meta) === 'judged') {
        next = narrowedFieldSpec(numberArm(meta, key, clause), value, here);
      } else if (booleanComparandFieldVerdict(meta) === 'judged') {
        next = narrowedFieldSpec(booleanArm(meta, key, clause), value, here);
      } else {
        continue;
      }
    }
    if (next !== value) (out ??= { ...node })[key] = next;
  }
  return (out ? withProvenanceOf(node, out) : node) as T;
}

/**
 * [ADR-0053 D-D1 item 7 — #5930, #20822] The RLS seam's declared-type reader: a
 * column is `datetime` when the caller's guard says so
 * ({@link RlsFieldGuard.datetime}).
 *
 * With no type set to read — no guard (the security plugin could not resolve
 * the object's declaration), or a guard built without types — this seam
 * cannot read the declared type, so it hands the lowering NO reader and the
 * whole-day rule applies type-blind: item 7's reading for a seam that cannot
 * read the type, and the engine seam's for an object with no field map. This
 * branch used to read "no column is `datetime`", which left a bare-day upper
 * bound to the drivers' own copies of the rule; those copies are deleted
 * (#20822), and a `using` filter is composed into the query after the
 * engine's seam has run, so nothing downstream would lower it.
 *
 * [ADR-0053 D-D1 items 13, 14 and 18] A bare day a policy writes against a
 * declared `datetime` is the day of the context's zone, the organization's, as
 * it is in a caller's own `where`, for `using` and `check` alike. Without a
 * type set the zone is not applied: it is never applied type-blind.
 */
function rlsLowering(
  fieldGuard: RlsFieldGuard | undefined,
  executionContext: ExecutionContext | undefined,
): FilterLoweringOptions {
  const datetime = fieldGuard?.datetime;
  if (datetime === undefined) return {};
  const isDatetimeColumn = (column: string): boolean => datetime.has(column);
  const timezone = executionContext?.timezone;
  if (!timezone) return { isDatetimeColumn };
  return { isDatetimeColumn, dayZone: { timezone, isDeclaredDatetimeColumn: isDatetimeColumn } };
}

/**
 * Sentinel filter used when applicable RLS policies exist but none can
 * be compiled against the current execution context (typically because a
 * required `current_user.*` variable is missing — e.g. the user has no
 * active organization). The filter compares `id` against a non-printable
 * UUID-shaped string that no real record will ever carry, so the upstream
 * SQL layer naturally returns zero rows without raising an error. This
 * gives us **fail-closed** semantics for select/update/delete on tables
 * that the user is not entitled to see, without forcing every caller to
 * handle a thrown `PermissionDeniedError` for what is conceptually an
 * empty result set.
 *
 * [ADR-0139 D2 step 2] It IS `@objectstack/spec/data`'s `RLS_DENY_FILTER` —
 * the same object, not a copy — because the engine's composition recognises
 * it by identity. Bound under this plugin's published name and type, so the
 * package's export reads exactly as it did before the declaration moved.
 * Every producer in this plugin returns this reference
 * ({@link RLSCompiler.compileFilter}, the tenant wall's deny, `getReadFilter`'s
 * fail-closed branches); ⛔ never spread it.
 */
export const RLS_DENY_FILTER: Record<string, unknown> = SPEC_RLS_DENY_FILTER;

/**
 * [#20355] Which policy each compiled policy filter came from — recorded by
 * {@link RLSCompiler.compileFilter} as it keeps a policy's filter, read by
 * {@link compiledPolicyNameOf}.
 *
 * The composed answer is either one policy's filter itself or `{ $or: [...] }`
 * of them, and both are built fresh by every compile, so the identity of a
 * member IS its policy. A WeakMap rather than a property on the filter: the
 * filter is handed to drivers and evaluators that walk its own keys, and a
 * record kept beside it can neither leak into a query nor outlive it.
 */
const POLICY_OF_COMPILED_FILTER = new WeakMap<object, string>();

/**
 * [#20355] The name of the policy whose compiled filter `node` is, or
 * `undefined` for any other node (a composed `$or`, a sub-condition, the deny
 * sentinel). Lets a caller that refuses a compiled filter name the policy it
 * refused, which the composed filter no longer says.
 */
export function compiledPolicyNameOf(node: unknown): string | undefined {
  return node !== null && typeof node === 'object' ? POLICY_OF_COMPILED_FILTER.get(node) : undefined;
}

/**
 * [#24164 ruling E′] The object default row scope each compiled policy filter
 * came from, recorded by {@link RLSCompiler.compileFilter} beside
 * {@link POLICY_OF_COMPILED_FILTER}, for the same reason and in the same way:
 * the compiled filter is built fresh, so its identity is its policy's.
 */
const OBJECT_DEFAULT_OF_COMPILED_FILTER = new WeakMap<object, RowLevelSecurityPolicy>();

/**
 * [#24164 ruling E′] The object's declared default row scope whose compiled
 * filter `node` is, or `undefined` for any other node (a held set's policy, a
 * composed `$or` / `$and`, the deny sentinel). Lets explain name an applied
 * default as the object's declaration, never as a permission set's policy.
 */
export function compiledObjectDefaultRowScopeOf(node: unknown): RowLevelSecurityPolicy | undefined {
  return node !== null && typeof node === 'object' ? OBJECT_DEFAULT_OF_COMPILED_FILTER.get(node) : undefined;
}

/**
 * Is this field constraint an emptied membership, and what CONSTANT does it
 * evaluate to? `{ $in: [] }` is constant FALSE on every backend ("IN ()
 * matches nothing"); `{ $nin: [] }` is constant TRUE ("NOT IN () excludes
 * nothing"). Returns that constant, or `null` when the spec is not an emptied
 * membership. The CEL pushdown compiler only ever emits `$in` (negation wraps
 * in `$not` — cel-to-filter.ts), but this guard's contract is over the
 * FilterCondition shape, so the intrinsically-negated `$nin` spelling is
 * recognised too rather than left to fail open should a future lowering emit it.
 */
function emptyMembershipConstantTruth(spec: unknown): boolean | null {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return null;
  const rec = spec as Record<string, unknown>;
  if (Object.keys(rec).length !== 1) return null;
  if (Array.isArray(rec.$in) && (rec.$in as unknown[]).length === 0) return false;
  if (Array.isArray(rec.$nin) && (rec.$nin as unknown[]).length === 0) return true;
  return null;
}

/**
 * Does this compiled filter LEAN ON an emptied membership in a way that must
 * drop the policy (→ the deny sentinel upstream)? Preserves the legacy "empty
 * pre-resolved set drops the policy" semantics so the single-policy path fails
 * closed via the deny sentinel rather than an always-false `$in: []`.
 *
 * [#13552] POLARITY-AWARE. "An emptied membership is safe because `$in: []`
 * matches nothing" is a polarity-DEPENDENT claim, and the pushdown subset
 * contains negation (`not in` is first-class: `!(x in y)` → `$not` wrapping
 * `$in`). The pre-#13552 guard shape-matched the bare positive form only, so
 * `{ $not: { f: { $in: [] } } }` — constant TRUE for every row — flowed
 * through and compiled to ALLOW-ALL on the read scope. Two rules now hold:
 *
 * 1. An emptied membership whose EFFECTIVE polarity is inverted (odd number of
 *    enclosing `$not`s for `$in: []`; zero/even for `$nin: []`) is a
 *    constant-TRUE clause. Anywhere in the tree — wrapping directly, as an arm
 *    of `$or`/`$and` (nested to any depth), inside a multi-key implicit AND,
 *    or under multi-level `$not` — it means the membership restriction the
 *    author wrote has evaporated: as an `$or` arm the whole filter is
 *    allow-all; as an `$and` arm the restriction silently vanishes. Either way
 *    the policy is degenerate → drop it (fail closed), exactly as the emptied
 *    POSITIVE single-policy case already does.
 * 2. The legacy positive case, generalised through double negation: a filter
 *    that consists solely of an emptied `$in` membership under an even
 *    (incl. zero) number of `$not` wrappers is constant FALSE as a whole —
 *    prefer the deny sentinel over an always-false filter (same zero rows,
 *    one recognisable shape).
 *
 * What deliberately does NOT fire, in both cases matching pre-#13552
 * behaviour: a NON-empty membership under `$not` (the working `not in`
 * feature), and an emptied POSITIVE membership nested in a composite — as an
 * `$or` arm it is inert (`owner in <empty> || owner == me` must keep granting
 * own rows), as an `$and` arm the filter is already constant FALSE (denies by
 * itself). A deliberate allow-all stays authorable as literal `true` (compiles
 * to `{}`), which never involves a membership set.
 */
export function isEmptyMembershipFilter(filter: Record<string, unknown>): boolean {
  // (Exported for direct shape tests — rls-empty-membership-polarity.test.ts;
  // not part of the package surface: index.ts deliberately does not re-export it.)
  return containsTautologicalEmptyMembership(filter, false) || isSolelyEmptyMembership(filter);
}

/** Rule 1 above: an emptied membership that is constant TRUE in effective polarity. */
function containsTautologicalEmptyMembership(node: unknown, negated: boolean): boolean {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return false;
  const rec = node as Record<string, unknown>;
  // A BARE operator object (an emptied membership with no field key) is not a
  // shape the CEL lowering emits, but the evaluator answers it fail-closed
  // (constant FALSE — unknown top-level operator), which a wrapping `$not`
  // inverts to constant TRUE. The pre-#13552 guard already fired on
  // `{ $not: { $in: [] } }`; never be weaker than the predecessor on any shape.
  if (emptyMembershipConstantTruth(rec) !== null) return negated;
  for (const [key, value] of Object.entries(rec)) {
    if (key === '$not') {
      if (containsTautologicalEmptyMembership(value, !negated)) return true;
    } else if (key === '$and' || key === '$or') {
      if (Array.isArray(value) && value.some((arm) => containsTautologicalEmptyMembership(arm, negated))) return true;
    } else if (!key.startsWith('$')) {
      const truth = emptyMembershipConstantTruth(value);
      if (truth !== null && (negated ? !truth : truth)) return true;
    }
  }
  return false;
}

/** Rule 2 above: solely an emptied `$in` membership under even (incl. zero) `$not`s. */
function isSolelyEmptyMembership(filter: Record<string, unknown>): boolean {
  let node: Record<string, unknown> = filter;
  let negations = 0;
  for (;;) {
    const keys = Object.keys(node);
    if (keys.length !== 1 || keys[0] !== '$not') break;
    const inner = node.$not;
    if (!inner || typeof inner !== 'object' || Array.isArray(inner)) return false;
    node = inner as Record<string, unknown>;
    negations++;
  }
  if (negations % 2 !== 0) return false; // odd polarity → rule 1's walk owns it
  const keys = Object.keys(node);
  if (keys.length !== 1 || keys[0].startsWith('$')) return false;
  return emptyMembershipConstantTruth(node[keys[0]]) === false;
}

/**
 * [#8059] Does this policy actually DECLARE the given clause?
 *
 * The two clauses answer different questions and are not interchangeable
 * (ADR-0058 D4): `using` is the ROW-SCOPE predicate — which EXISTING rows a
 * read or a write may target — while `check` is POST-IMAGE validation of the
 * new/changed row. A policy may declare either, or both.
 *
 * This is the single definition of "declares a clause", and it is deliberately
 * the same test {@link RLSCompiler.compileFilter} applies per policy when it
 * skips a policy carrying no predicate for the clause being compiled. Callers
 * that need to reason about a policy's shape BEFORE compiling — "is any row
 * scope actually being enforced for this write class?" — must ask here rather
 * than re-deriving it, because a second, drifting answer to that question is
 * exactly what #8059 measured: a `check`-only policy was counted as an
 * applicable write-class policy, the #7665 write-scope derivation was
 * suppressed on that basis, and the write class then compiled to no row filter
 * at all — a caller who could not READ a record could PATCH it by id.
 */
export function policyDeclaresClause(
  policy: RowLevelSecurityPolicy,
  clause: 'using' | 'check',
): boolean {
  const predicate = (policy as { using?: string; check?: string })[clause];
  return typeof predicate === 'string' && predicate.trim() !== '';
}

/**
 * RLSCompiler
 *
 * Compiles Row-Level Security policy expressions into query filters.
 * Converts `using` / `check` expressions into ObjectQL-compatible filter conditions.
 */
export class RLSCompiler {
  /** Optional logger so a SILENTLY-dropped (uncompilable-shape) policy is observable (ADR-0056 D4). */
  private logger?: { warn?: (message: string, meta?: Record<string, unknown>) => void };
  setLogger(logger: { warn?: (message: string, meta?: Record<string, unknown>) => void } | undefined): void {
    this.logger = logger;
  }

  /**
   * Causes already WARNed about by {@link warnFailClosedDenial}, so a policy
   * that denies on every read warns ONCE per distinct cause rather than once
   * per request. This seam runs on the read path: the "no active organization"
   * denial is a persistent SESSION state, not a one-off, so an un-memoised line
   * would be a line per query for as long as the state lasts.
   *
   * Not a new mechanism — it is `cel-to-filter.ts`'s `warnedOverLimit` memo, the
   * immediately-upstream module in this same call chain, at the same bound and
   * with the same clear-on-overflow: an unbounded set keyed by author-controlled
   * strings is a leak. Per INSTANCE (the plugin holds one long-lived compiler),
   * so a test's fresh `new RLSCompiler()` starts from an empty memo.
   */
  private warnedDenials = new Set<string>();
  private static readonly WARNED_DENIALS_MAX = 500;

  /**
   * The `current_user` a predicate resolves against, built from the request's
   * execution context. ONE builder for {@link compileFilter} (an RLS policy's
   * `using` / `check`) and {@link compileRowPredicate} (a field permission
   * entry's `when`, #25866): the vocabulary a `when` may name is the
   * vocabulary an RLS predicate may name, by construction, and the reserved-key
   * refusal below holds for both.
   */
  private static userContextOf(executionContext?: ExecutionContext): RLSUserContext {
    const userCtx: RLSUserContext = {
      id: executionContext?.userId,
      organization_id: executionContext?.tenantId,
      positions: executionContext?.positions,
      org_user_ids: (executionContext as any)?.org_user_ids,
      // [ADR-0105 D2 / commit 470746ae4] The caller's union org scope, copied from the
      // execution context exactly as `org_user_ids` is. Both are core-resolved
      // membership sets the runtime pre-resolves so this compiler never has to
      // issue a subquery; the ONLY reason this line was missing is that nobody
      // wrote it, and its absence made every predicate naming the key fail
      // closed to zero rows in silence.
      accessible_org_ids: (executionContext as any)?.accessible_org_ids,
      // Unique identifier — safe for ownership predicates (see RLSUserContext).
      email: (executionContext as any)?.email,
      // [ADR-0142 D3] Read from the kernel's own staging only — never from a
      // `queues` field a caller put on the context.
      queues: kernelQueuesOf(executionContext),
    };

    // §7.3.1 dynamic membership: the runtime pre-resolves arbitrary
    // set-membership (team members, territory accounts, shared records)
    // into `ExecutionContext.rlsMembership`. Merge each set under its key
    // so `field IN (current_user.<key>)` resolves without subquery support.
    // Arrays only; a missing/empty set still fails closed downstream.
    //
    // A RESERVED key is refused BY NAME, never by "was this field already
    // defined". The two tests are not the same test, and the difference is
    // the whole guarantee: `userCtx[key] === undefined` asks whether the
    // KERNEL happened to resolve a value on THIS request, so on any request
    // where it did not — an anonymous caller, a principal with no active
    // organization, a deployment that resolves no `org_user_ids` — the bag
    // won the name and supplied the authorization vocabulary itself. The
    // direction is WIDENING: with the key unresolved the predicate would
    // have joined `deniedBy` and returned {@link RLS_DENY_FILTER} (zero
    // rows), so a reserved-key entry converted a denial into a satisfiable
    // filter over attacker-chosen values.
    //
    // `RESERVED_RLS_MEMBERSHIP_KEYS` is the contract's own list of "context
    // keys a membership resolver may never supply … they are resolved by the
    // kernel and carry authorization meaning an app must not be able to
    // redefine" (`@objectstack/spec/contracts`). `stageRlsMembership`
    // screens a RESOLVER's answer against it, but that screen covers only
    // one producer and only when it runs: it returns at its first line when
    // no `rls-membership-resolver` is registered, which is every deployment
    // that has not opted into the ADR-0105 D11 seam, and it never screens
    // the bag it SEEDS from an already-present `context.rlsMembership` at
    // all. This merge is the choke point both faces pass through — the read
    // layer compiles `using` here and the ADR-0058 D4 write gate compiles
    // `check` here — so the refusal belongs here, where it holds for every
    // producer including ones outside this repo.
    //
    // No new drop reason: a reserved key that is not merged leaves its
    // variable unresolved, so the predicate takes the existing
    // unresolved-variable path, joins `deniedBy`, warns with the vocabulary
    // that already exists and fails CLOSED. Refusing is silent here on
    // purpose — the observable event is the policy drop, which is already
    // reported one loop below.
    const membership = (executionContext as any)?.rlsMembership;
    if (membership && typeof membership === 'object') {
      for (const [key, value] of Object.entries(membership)) {
        if (RESERVED_RLS_MEMBERSHIP_KEYS.includes(key)) continue;
        if (Array.isArray(value) && userCtx[key] === undefined) {
          userCtx[key] = value;
        }
      }
    }
    return userCtx;
  }

  /**
   * [#25866] Compile ONE row predicate — a field permission entry's `when`,
   * authored in the same canonical CEL as `rowLevelSecurity[].using` — for
   * judging a row IN PROCESS (`storedFormCheckJudge` over
   * `matchesFilterCondition`, the write gate's `check` judge), never for a
   * query rewrite.
   *
   * Same compile as a policy takes through {@link compileFilter}: the same
   * `current_user` ({@link userContextOf}), the same field-existence judge on
   * the compiled tree ({@link judgeCompiledFields}, when a `fieldGuard` is
   * supplied) and the same comparand faces in the `check` clause's position
   * ({@link judgeCompiledComparands}, in-process evaluation). What it does NOT
   * do is the policy list's part: no OR-combination, no applicable count, no
   * deny sentinel and no fail-closed WARN — the ONE predicate's filter comes
   * back, or the cause it produced none, and the caller decides what an
   * unjudgeable row means for the entry (its lock).
   */
  compileRowPredicate(
    expression: string,
    executionContext?: ExecutionContext,
    fieldGuard?: RlsFieldGuard,
  ): RlsRowPredicateOutcome {
    const outcome = this.compileExpressionOutcome(expression, RLSCompiler.userContextOf(executionContext), fieldGuard);
    if (!outcome.filter) return outcome;
    if (fieldGuard) {
      const verdict = judgeCompiledFields(outcome.filter, fieldGuard);
      if (!verdict.ok) return { filter: null, cause: { reason: 'unknown-field', detail: verdict.detail } };
    }
    const comparands = judgeCompiledComparands(outcome.filter, rlsLowering(fieldGuard, executionContext), fieldGuard?.number, 'check');
    if (!comparands.ok) return { filter: null, cause: { reason: 'refused-comparand', detail: comparands.detail } };
    return { filter: comparands.filter };
  }

  /**
   * Compile RLS policies into a query filter for the given user context.
   * Multiple policies for the same object/operation are OR-combined (any match allows access).
   *
   * Return-value semantics:
   * - `null`   → no policies applicable → caller applies no RLS filter.
   * - non-null → caller AND's it onto the existing where clause.
   * - {@link RLS_DENY_FILTER} → policies were defined but none could be
   *   compiled (e.g. wildcard `tenant_isolation` against a user with no
   *   active organization). The caller must treat this as "deny by
   *   default" — its `id` comparison naturally yields zero rows on
   *   select/update/delete, which is the safe fail-closed answer.
   *
   * `fieldGuard` is the object's declared-column set. When supplied, a policy
   * whose compiled predicate names a column the object does not declare is
   * DROPPED — in every position and every polarity, judged on the compiled
   * tree rather than on the predicate's text ({@link judgeCompiledFields}) —
   * and joins the same fail-closed path as any other dropped policy. It is the
   * ONE seam both faces pass through: the read layer compiles `using` here and
   * the ADR-0058 D4 write gate compiles `check` here, so the two can no longer
   * disagree about what a phantom column means. Omit it and the compile behaves
   * exactly as it did before the guard existed.
   *
   * [#20212] Every compiled policy filter also passes the platform's two shared
   * comparand faces ({@link judgeCompiledComparands}), with or without a
   * `fieldGuard`. A policy they refuse is DROPPED onto the same fail-closed
   * path, for the same one-seam reason: read and check cannot disagree about a
   * comparand no backend agrees on.
   */
  compileFilter(
    policies: RowLevelSecurityPolicy[],
    executionContext?: ExecutionContext,
    clause: 'using' | 'check' = 'using',
    fieldGuard?: RlsFieldGuard,
  ): Record<string, unknown> | null {
    if (policies.length === 0) return null;

    const userCtx = RLSCompiler.userContextOf(executionContext);

    const filters: Record<string, unknown>[] = [];
    /**
     * [#13639] Policies whose SHAPE was fine but whose evaluation refused — the
     * class that produced the reported failure mode: zero rows, no error, no log.
     */
    const deniedBy: { policy: RowLevelSecurityPolicy; cause: RlsDropCause }[] = [];
    let applicable = 0;

    for (const policy of policies) {
      // [ADR-0058 D4] On a WRITE (check) pass, the post-image is validated against
      // the `check` clause, defaulting to `using` when the policy declares no
      // `check` (the published `RowLevelSecurityPolicySchema.check` default).
      // Reads use `using`. The default is REACHED: the write gate
      // (`SecurityPlugin.computeWriteCheckFilter`, through its
      // `writeCheckPolicies` selector) hands USING-only policies to this pass
      // when no applicable policy declares a `check`. "Declares" is
      // `policyDeclaresClause`, the same test the selector applies, so a blank
      // `check` string defaults here too instead of skipping the policy.
      const predicate = clause === 'check'
        ? (policyDeclaresClause(policy, 'check') ? (policy as { check?: string }).check : policy.using)
        : policy.using;
      // A policy that carries no predicate for THIS clause (e.g. a check-only
      // policy on the `using` read pass) is not applicable here — skip it
      // WITHOUT counting it toward the fail-closed deny below.
      if (!predicate) continue;
      applicable++;
      const outcome = this.compileExpressionOutcome(predicate, userCtx, fieldGuard);
      if (outcome.filter) {
        // Field existence, judged on the COMPILED tree so no negation spelling
        // can route around it. A policy naming an undeclared column joins
        // `deniedBy` exactly as an unresolved variable does — same collection,
        // same fail-closed sentinel below, same WARN line — because it is the
        // same class of fault: an applicable policy that cannot enforce.
        const verdict = fieldGuard ? judgeCompiledFields(outcome.filter, fieldGuard) : null;
        if (verdict && !verdict.ok) {
          deniedBy.push({ policy, cause: { reason: 'unknown-field', detail: verdict.detail } });
        } else {
          // [#20212] The shared comparand faces, on the same compiled tree and
          // with no guard to opt out of: they read nothing but the filter. A
          // refusal joins `deniedBy` like the rows above — the per-request
          // fail-closed route a list under `==` already takes — so `using` and
          // `check` refuse together and a granting sibling still grants.
          const comparands = judgeCompiledComparands(outcome.filter, rlsLowering(fieldGuard, executionContext), fieldGuard?.number, clause);
          if (comparands.ok) {
            filters.push(comparands.filter);
            POLICY_OF_COMPILED_FILTER.set(comparands.filter, (policy as { name?: string }).name ?? '(unnamed)');
            if (isObjectDefaultRowScopePolicy(policy)) OBJECT_DEFAULT_OF_COMPILED_FILTER.set(comparands.filter, policy);
          } else {
            deniedBy.push({ policy, cause: { reason: 'refused-comparand', detail: comparands.detail } });
          }
        }
      } else if (!isSupportedRlsExpression(predicate, { fields: fieldGuard?.number })) {
        // ADR-0056 D4: an UNSUPPORTED-SHAPE predicate (e.g. arithmetic, functions,
        // subqueries) compiles to nothing and would silently vanish, leaving the
        // object unprotected. Surface it instead of dropping in silence. This
        // branch is an AUTHORING fault — the predicate can never enforce, for any
        // input — so it warns on every drop, denial or not, and it now carries the
        // compiler's `detail` (WHICH shape was refused) rather than only the fact.
        this.logger?.warn?.(
          `[RLS] policy '${(policy as { name?: string }).name ?? '(unnamed)'}' on '${(policy as { object?: string }).object ?? '?'}' ` +
            `has an uncompilable predicate (${clause} clause) and was DROPPED (no enforcement): ${predicate}` +
            ` — ${outcome.cause.detail}`,
        );
      } else {
        // [#13639] The previously SILENT branch. The shape is fine; the REQUEST
        // could not be evaluated — an unresolved `current_user.*` variable, an
        // unresolved MEMBER of a membership array, or an emptied membership set.
        // Collected, not warned yet: on its own a dropped policy is not a denial
        // (a sibling policy may still grant, and the caller sees rows), so the
        // line is emitted below only if this clause actually fails closed.
        deniedBy.push({ policy, cause: outcome.cause });
      }
    }

    // No policy carried a predicate for this clause → nothing to apply (NOT a
    // deny). e.g. a check-only policy seen on the `using` read pass.
    if (applicable === 0) return null;

    if (filters.length === 0) {
      // Policies *were* applicable but every one of them depended on a
      // `current_user.*` variable that wasn't populated (or used an
      // expression we couldn't compile). Fail closed — return a sentinel
      // filter that matches no rows. This prevents the "user without an
      // active org sees every tenant's data" class of bug.
      //
      // [#13639] And SAY SO. This is the fail-closed path working as designed,
      // which is exactly why it needs a trace: the caller gets zero rows, no
      // error is raised, and a correct refusal is indistinguishable from "the
      // data genuinely doesn't match" — a search that costs hours and that the
      // compiler's own `detail` ends in one line.
      for (const { policy, cause } of deniedBy) this.warnFailClosedDenial(policy, clause, cause);
      return RLS_DENY_FILTER;
    }
    if (filters.length === 1) return filters[0];

    // Multiple policies: OR-combine (any policy allows access)
    return { $or: filters };
  }

  /**
   * [#13639] The line an operator needs when a read returns nothing.
   *
   * The failure shape this exists for is the worst-shaped one available: the
   * user sees zero rows, no error is raised, and every other signal points away
   * from the cause. The information that ends the search — WHICH variable did
   * not resolve, and at which member index — was computed by the compiler and
   * then discarded one line before it could be used. This carries it.
   *
   * Emitted only when the clause actually DENIES (see {@link compileFilter}) and
   * only once per distinct cause, because this seam runs on read paths.
   */
  private warnFailClosedDenial(
    policy: RowLevelSecurityPolicy,
    clause: 'using' | 'check',
    cause: RlsDropCause,
  ): void {
    const name = (policy as { name?: string }).name ?? '(unnamed)';
    const object = (policy as { object?: string }).object ?? '?';
    const predicate = (policy as { using?: string; check?: string })[clause] ?? policy.using ?? '';
    const key = `${object}|${clause}|${name}|${cause.reason}|${cause.detail}`;
    if (this.warnedDenials.has(key)) return;
    if (this.warnedDenials.size >= RLSCompiler.WARNED_DENIALS_MAX) this.warnedDenials.clear();
    this.warnedDenials.add(key);
    this.logger?.warn?.(
      `[RLS] DENY (fail closed): policy '${name}' on '${object}' could not be evaluated for this request ` +
        `(${clause} clause, ${cause.reason}): ${cause.detail}. Every applicable policy dropped, so the request ` +
        `is filtered by RLS_DENY_FILTER ('${String(RLS_DENY_FILTER.id).split(':')[0]}') and returns ZERO ROWS — ` +
        `a deliberate REFUSAL, not an empty result set. Predicate: ${predicate}`,
      {
        object,
        policy: name,
        clause,
        reason: cause.reason,
        detail: cause.detail,
        predicate,
        filter: RLS_DENY_FILTER.id,
      },
    );
  }

  /**
   * Compile a single RLS predicate into a query filter (ADR-0058 D1/D2).
   *
   * Delegates to the ONE canonical CEL → FilterCondition pushdown compiler in
   * `@objectstack/formula`, after bridging the legacy SQL-ish subset to CEL
   * ({@link sqlPredicateToCel}). `current_user.*` references resolve against the
   * pre-resolved {@link RLSUserContext} (incl. §7.3.1 membership sets). The
   * supported subset is now broader than the historical four forms — `==`/`!=`,
   * comparisons, `in`, `&&`/`||`/`!`, null checks and string ops all lower — but
   * the security contract is unchanged:
   *   - a non-pushdownable shape (subquery, arithmetic, cross-object, SQL `AND`)
   *     → `null` → {@link compileFilter} fails closed;
   *   - an unresolved/absent `current_user.*` variable → `null` → fail closed
   *     (the "no active organization" path);
   *   - an empty pre-resolved membership set → `null` so the single-policy case
   *     yields the deny sentinel upstream rather than a permissive `$in: []` —
   *     in EITHER polarity ([#13552]): under a supported `not in` the emptied
   *     set would otherwise compile to a constant-TRUE `$not`/`$in: []` clause,
   *     i.e. allow-all, the exact fail-open this guard exists to prevent.
   */
  compileExpression(
    expression: string,
    userCtx: RLSUserContext
  ): Record<string, unknown> | null {
    return this.compileExpressionOutcome(expression, userCtx).filter;
  }

  /**
   * [#13639] {@link compileExpression}'s answer WITH the reason it refused.
   *
   * Same compile, same decision, same returned filter — the only difference is
   * that the compiler's `{ reason, detail }` survives to the caller instead of
   * being collapsed into `null` at the `!result.ok` line. `compileExpression`
   * stays exactly as published (`Record | null`) and delegates here.
   */
  private compileExpressionOutcome(
    expression: string,
    userCtx: RLSUserContext,
    fieldGuard?: RlsFieldGuard,
  ): RlsCompileOutcome {
    if (!expression) return { filter: null, cause: { reason: 'parse-error', detail: 'empty expression' } };
    // [ADR-0058 D1] CEL is canonical. The legacy SQL-ish form still compiles via
    // the transitional bridge, but we surface it so authored policies migrate to
    // CEL — the bridge will be removed once no stored predicate needs it.
    const cel = sqlPredicateToCel(expression);
    if (cel !== expression) {
      this.logger?.warn?.(
        `[RLS] DEPRECATED SQL-style predicate "${expression}" — author RLS using/check in ` +
          `canonical CEL (\`==\`, \`in\`). The SQL compatibility bridge is transitional.`,
      );
    }
    const result = compileCelToFilter(cel, {
      variables: { current_user: userCtx as Record<string, unknown> },
      fields: fieldGuard?.number,
    });
    // Any fault — unsupported shape, parse error, or an unresolved/null
    // `current_user.*` variable — drops the policy. With a single applicable
    // policy this surfaces as RLS_DENY_FILTER upstream (fail closed).
    // [#13639] The refusal keeps its REASON. `reason` + `detail` are what the
    // compiler already computed — the variable path, the member index, the bound
    // that was overrun — and discarding them here is what left an operator with
    // zero rows and no signal at all.
    if (!result.ok) return { filter: null, cause: { reason: result.reason, detail: result.detail } };
    // Parity: an empty pre-resolved membership (`field in current_user.<empty>`)
    // compiles to `{ field: { $in: [] } }`. The legacy compiler dropped the
    // policy in this case; preserve that so the deny sentinel (not a literal
    // empty-IN) is what the single-policy path returns. [#13552] The guard is
    // polarity-aware: the same emptied set under a supported `not in`
    // (`$not` wrapping, at any composition depth) is dropped too — otherwise
    // it inverts to a constant-TRUE clause and the policy compiles ALLOW-ALL.
    if (isEmptyMembershipFilter(result.filter as Record<string, unknown>)) {
      // [#13639] The compiler answered `ok`, so there is no `detail` to carry —
      // this drop is THIS file's, and it is just as silent and just as
      // fail-closed. It names itself rather than being reported as a success.
      return {
        filter: null,
        cause: {
          reason: 'empty-membership',
          detail:
            'a pre-resolved membership set is EMPTY, so the policy is degenerate ' +
            `(compiled to ${JSON.stringify(result.filter)}) and was dropped rather than enforced`,
        },
      };
    }
    return { filter: result.filter as Record<string, unknown> };
  }

  /**
   * Get applicable RLS policies for a given object and operation.
   */
  getApplicablePolicies(
    objectName: string,
    operation: string,
    allPolicies: RowLevelSecurityPolicy[],
    /** [ADR-0090 P2] Caller's held positions — enforces the policy `positions` applicability domain (formerly an unenforced property; ADR-0049 enforce-or-remove). */
    heldPositions?: string[],
  ): RowLevelSecurityPolicy[] {
    // Map engine operation to RLS operation type
    const rlsOp = this.mapOperationToRLS(operation);

    return allPolicies.filter(policy => {
      // A policy switched off is not evaluated — the schema's exact promise
      // ("Disabled policies are not evaluated", RowLevelSecurityPolicySchema).
      // Formerly unread ANYWHERE: because applicable policies OR-combine (any
      // match allows access), a disabled policy kept contributing its grant —
      // an admin who switched off a too-permissive policy kept sharing the
      // rows. Same enforce-or-remove shape as `positions` below (ADR-0049).
      // Exact `=== false` on purpose: the schema defaults `enabled` to true,
      // and rows round-tripped through sys_permission_set may omit the key —
      // absent means active, only an explicit false disables.
      if ((policy as { enabled?: boolean }).enabled === false) return false;

      // Check object match
      if (policy.object !== objectName && policy.object !== '*') return false;

      // [ADR-0090 P2] Applicability domain: a policy that declares
      // `positions` applies only to callers holding one of them. With the
      // `everyone` anchor making the baseline set resolve for ALL
      // authenticated principals, this domain is what keeps a
      // members-only restriction (e.g. owner-scoped writes, #1985) from
      // handcuffing admins who resolve the baseline additively.
      const domain = (policy as { positions?: string[] }).positions;
      if (Array.isArray(domain) && domain.length > 0) {
        const held = heldPositions ?? [];
        if (!domain.some((d) => held.includes(d))) return false;
      }

      // Check operation match
      if (policy.operation === 'all') return true;
      if (policy.operation === rlsOp) return true;

      return false;
    });
  }

  private mapOperationToRLS(operation: string): string {
    // [#30237] A destructive lifecycle verb is judged as its nearest write
    // class (`rlsOperationForVerb`: transfer/restore → update, purge →
    // delete), never as the `select` the default below would make of it.
    switch (rlsOperationForVerb(operation)) {
      case 'find':
      case 'findOne':
      case 'count':
      case 'aggregate':
        return 'select';
      case 'insert':
        return 'insert';
      case 'update':
        return 'update';
      case 'delete':
        return 'delete';
      default:
        return 'select';
    }
  }
}
