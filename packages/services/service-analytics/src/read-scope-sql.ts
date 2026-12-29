// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { FilterCondition } from '@objectstack/spec/data';
// [#19995] The engine's own shared comparand faces — run on a read scope, alone,
// at the ObjectQL merge sites by {@link assertReadScopeComparandsRunnable}, and
// [#20018] at the end of {@link compileScopedFilterToSql} by the same function.
import { assertListComparandShapes, normalizeFilterComparandTypes } from '@objectstack/spec/data';
// [ADR-0139 D6] The engine's `ReadableIds` leaf, which a read scope carries for
// a `controlled_by_parent` object since the derivation answers it: admitted at
// the engine-bound merges ({@link assertReadScopeComparandsRunnable} with
// `admitReadableIds`), refused at the entry of {@link compileScopedFilterToSql}.
import { isReadableIds } from '@objectstack/spec/data';
// [ADR-0155 D2, D4, plan step 5] The fixed-read leaf (`SharedRecordIds`): its
// brand, its guard and its own description of the fixed inner read, which
// {@link compileScopedFilterToSql} compiles to a subquery and the engine-bound
// merges admit; and ADR-0139 D3's envelope, logged once per evaluator, for a
// leaf this compiler does not compile.
import {
  SHARED_RECORD_IDS_BRAND,
  UNIT_SHARED_RECORD_IDS_BRAND,
  fixedInnerReadOf,
  fixedReadLeafNameOf,
  isComposedReadableIds,
  isFixedReadLeaf,
  type FixedReadLeaf,
  type FixedReadLeafBrand,
  type FixedReadLeafName,
} from '@objectstack/spec/data';
import { MYSQL_FIXED_READ_LEAF_PLAN_HINT, longListAsOneValue, describeFixedReadLeaf, refuseFixedReadLeafOnce, type ReadableIdsRefusalLog } from '@objectstack/core';
// The comparison operators a JSON-stored column cannot answer as a scalar,
// asked by {@link assertNoScalarComparisonOnJsonStoredField}.
import { JSON_COLUMN_INCOMPATIBLE_OPERATORS, type JsonColumnFieldClass } from '@objectstack/core';
// [ADR-0053 D-D1, amended 2026-09-30 — #5930 step 3] The shared lowering, run
// at the entry of {@link compileScopedFilterToSql}, after the placeholders
// resolve and before any clause is compiled.
import { lowerFilterCondition, type FilterLoweringOptions } from '@objectstack/spec/data';
// [#20068] The `$icontains` text-comparand door: the table's discrimination and
// its reason half, asked at {@link compileOperator}'s `$icontains` arm and at
// the engine-bound merges through {@link assertReadScopeComparandsRunnable}.
import { isRefusedTextComparand, textComparandRefusalReason } from '@objectstack/spec/data';
// [#20445] The `$empty` operator's one expansion, asked at {@link compileOperator}'s
// `$empty` arm for the field's declared row of the ruled per-type table.
import { expandEmptyOperator, type ValueShapeFieldDef } from '@objectstack/spec/data';
// [#19995] The engine's own placeholder resolver (`ObjectQL.resolveWhereTokens`
// is a call to it), run on a read scope, alone, at the ObjectQL merge sites by
// {@link assertReadScopePlaceholdersResolvable}, and [#20075] before the
// lowering in {@link compileScopedFilterToSql}.
import { filterTokenContextFrom, resolveFilterTokens, type ExecutionContextLike } from '@objectstack/core';
import type { RegisteredErrorCode } from '@objectstack/spec/api';
// [#19995, ruling C] The engine's judge-only admission verdict, asked through
// the host by {@link assertReadScopeAdmittedByEngine}.
import type { EngineFilterJudgement, EngineFilterJudgementOptions } from '@objectstack/spec/contracts';
import type { ReadScopeFilterJudge } from './strategies/types.js';
import { type LikeShape } from './like-pattern.js';
import { integerColumnComparison, type ComparisonSide } from './integer-column-comparison-sql.js';
import { textMatchPredicateSql, normalizeSqlDialect, noJsonFunctionReason, type AnalyticsSqlDialect } from './text-match-sql.js';
// [#41875] The scope leaves in the executing dialect's identifier quote.
import { lowerIdentifierQuotes, type IdentifierQuoteRefusal } from './sql-identifier-quote.js';
import { containsMembershipSql, isJsonStoredShape } from './contains-membership-sql.js';
import { emptyOperatorPredicateSql } from './empty-operator-sql.js';
import { textOperatorPolarity } from './non-text-column.js';
import {
  CROSS_FIELD_COMPARISON_OPERATORS,
  fieldReferenceBetweenBoundMessage,
  fieldReferenceComparandMessage,
  isBindableComparand,
  isFieldReference,
  isRenderableTextComparand,
  unbindableListMemberMessage,
  unrenderableTextComparandMessage,
} from './comparand-shape.js';

/**
 * Compile an RLS / tenant read-scope `FilterCondition` into a parameterized,
 * alias-qualified SQL predicate (ADR-0021 D-C).
 *
 * This is the single, security-critical translation point between the
 * canonical Mongo-style filter the `RLSCompiler` emits and the raw SQL the
 * analytics `NativeSQLStrategy` runs. It is deliberately:
 *
 *   - **Fail-closed.** Any operator, value shape, or identifier it cannot
 *     translate THROWS. A read-scope predicate must never be silently dropped —
 *     dropping it would run the query unscoped and leak cross-tenant data.
 *   - **Injection-safe.** Field/alias identifiers are validated against a strict
 *     snake_case pattern and every value is bound as a `?` placeholder (the
 *     strategy renumbers `?` → `$N`). No value is ever interpolated into SQL.
 *   - **Alias-qualified.** Bare fields become `"alias"."field"` so the same
 *     predicate applies to the base table or any joined table.
 *
 * Supports the operators the RLS layer and common policies emit: implicit
 * equality, `$eq/$ne/$gt/$gte/$lt/$lte/$in/$nin/$between/$contains/$notContains/
 * $startsWith/$endsWith/$null/$exists`, and `$and/$or/$not` combinators — plus
 * `$icontains` (#6520) and `$empty` (#20445, the last section).
 *
 * ## `''` means TRUE, and that is a value — not "nothing happened"
 *
 * `compileNode` returns `''` for a node that constrains nothing (`{}`, an
 * all-TRUE `$and`). That empty string is the boolean constant TRUE, and the two
 * places where a compiler forgets it are exactly where this one used to be
 * wrong (#5297):
 *
 *   - TRUE is the AND identity, so dropping it from a `$and` is correct — but it
 *     ABSORBS a `$or`, so one TRUE disjunct makes the whole `$or` TRUE. Filtering
 *     it out of `$or` (`{$or: [{}, {a: 1}]}` → `a = 1`) silently NARROWED.
 *   - `NOT TRUE ≡ FALSE`, so `{$not: {}}` is the zero-row predicate. Emitting
 *     nothing for it made `compileScopedFilterToSql` return `''`, and
 *     `applyReadScope`'s `if (!sql) return;` then added no `WHERE` at all — a
 *     read scope that should have shown zero rows exposed the whole table. In an
 *     RLS lowering that is a permission bypass, not a rounding error.
 *
 * So a group is now compiled into its own bind buffer and only committed when it
 * survives, and FALSE has a spelling ({@link FALSE_CLAUSE}) instead of being
 * representable only as silence.
 *
 * ## Empty combinators are boolean identities (#5322)
 *
 * `{$and: []}` is TRUE (every row), `{$or: []}` is FALSE (zero rows), and
 * `{$not: {}}` is `NOT TRUE` — FALSE. This compiler used to refuse the empty
 * arrays fail-closed while the five `FILTER_LOGIC_CASES` backends reduced
 * them; the 2026-08-04 #5322 ruling aligned this file and the analytics
 * `filter-normalizer` with the reduction (see the note at the `length === 0`
 * branch in {@link compileNode} for why). Reduction happens structurally over
 * the whole tree, and it composes with the #5146 NULL-safe `$not` rewrite as
 * "reduce first": the rewrite (the shared lowering's, below) maps combinator
 * arrays element-wise (an empty array stays empty, a `{}` leaf has no field to
 * guard), so the identity a constant reduces to is untouched by the rewrite
 * and the rewrite only ever guards leaves that survive it.
 *
 * ## `$not` and the negative-polarity operators are NULL-safe (#5146, #5298)
 *
 * SQL is three-valued and a `WHERE` keeps only TRUE, so a bare `NOT (col = ?)`
 * or `col <> ?` drops every row whose `col` is NULL — while `driver-memory`,
 * `formula` and `driver-sql` return those rows. One read scope, two visible
 * sets, chosen by which backend answered. #5146 ruled the JS answer canonical
 * for `$not`, and #5298 for `$ne` / `$nin` / `$notContains` — and an RLS rule
 * is evaluated on BOTH sides, read here and by `formula`'s
 * `matchesFilterCondition` for the write-side `check`, so one rule admitting
 * two row sets is the security defect #5146 named.
 *
 * [ADR-0053 D-D1, amended — #5930 step 4] The ONE source of both rules is the
 * shared lowering (`lowerFilterCondition`, `@objectstack/spec/data`, its rule
 * 3), which {@link compileScopedFilterToSql} runs at its entry before a single
 * clause compiles — the same rewrite the engine and the RLS compile seam run,
 * so an analytics query and an ordinary `find()` scope the same rows. Every
 * path into {@link compileNode} passes through it. This compiler kept its own
 * copy of both rules (a `$not`-operand rewrite with its three polarity tables,
 * and an `IS NULL OR` wrap on `$ne` / `$nin` / `$notContains`) until this
 * face's deletion card; it compiles each operator as written now.
 *
 * ## The LIKE family compares LITERALS (#5567)
 *
 * `_` is LIKE's single-character wildcard and `%` its multi-character one, so a
 * comparand concatenated straight into a pattern position stops meaning what the
 * author wrote: `{owner_name: {$contains: '_admin'}}` also admitted `xyadmin`,
 * and `{$contains: '50%'}` also admitted `off 5012 now`. Every LIKE arm below
 * therefore binds an ESCAPED pattern plus its escape character — see
 * `like-pattern.ts` for the transform, for why the escape character is a bound
 * value rather than a SQL literal, and for its correspondence with `driver-sql`'s
 * `applyLike`.
 *
 * On THIS compiler that widening was the #5347 / #5324 shape again: a read scope
 * admitting rows the policy did not is over-reach, not a degraded filter. Note
 * the file was fail-closed everywhere else — the LIKE family was the one place an
 * author's literal was silently reinterpreted rather than refused.
 *
 * ## The case-EXACT family is compiled per DIALECT (#15684)
 *
 * The escaping above closed one half of "the comparand means what the author
 * wrote"; the KEYWORD was the other half and kept the same over-reach for two
 * more years. `$contains` / `$notContains` / `$startsWith` / `$endsWith` are
 * case-SENSITIVE by ruling (#4706 Q2 = A), and a plain `LIKE` is that only on
 * Postgres: SQLite folds ASCII case unconditionally and MySQL follows the
 * column's collation. Measured on sql.js over the shared `FILTER_TEXT_ROWS`
 * fixture, `{name: {$contains: 'acme'}}` compiled here ADMITTED `ACME Corp` —
 * a row the policy excludes, which is the #3948 reading this file already
 * applies to its escaping, applied to its keyword.
 *
 * `text-match-sql.ts` carries the per-dialect construct table (#6518's, arm for
 * arm), and {@link ReadScopeCompileOptions.dialect} is how the executing
 * engine's name reaches it. A caller that does not name a dialect keeps the
 * plain `LIKE` — "cannot answer, do not block" — so this is purely additive.
 *
 * ## Every refusal here is a SERVER fault, and says so (#5367, maintainer ruling 2026-08-06)
 *
 * The ten fail-closed refusals below were bare `throw new Error(…)`, and
 * `/analytics/dataset/query` classified them by matching `read-scope-sql` in the
 * message text — the last surviving entry of the hardcoded substring list #5352
 * introduced. It answered `400 DATASET_INVALID`, which was wrong twice:
 *
 *   - **Wrong attribution.** Neither input is the caller's. `filter` is the RLS
 *     `FilterCondition` the security service compiles from an ADMIN-authored
 *     sharing rule / permission set; `alias` is a join alias the DATASET COMPILER
 *     generated. The caller's own predicate travels a different road entirely
 *     (`filter-normalizer.ts`, `INVALID_FILTER` / 400 since #5352). So the two
 *     things that can land here are an administrator's broken policy and drift
 *     between two of OUR components (#5557's `$regex` was exactly the second) —
 *     and for the caller of this request both are a server fault. `400` told them
 *     to fix a request that was never the problem, and hid the fault from the 5xx
 *     alerting that should have seen it.
 *   - **Wrong disclosure.** A 400 echoed the message verbatim, so
 *     `unsafe field identifier "…"` / `unsupported operator "$x" on "owner"`
 *     handed the caller the FIELD NAMES AND COMPARANDS OF THE RLS POLICY — the
 *     one document a tenant must not be able to read out of an error body.
 *
 * {@link readScopeCompileError} is now the only way this module refuses:
 * `READ_SCOPE_COMPILE_FAILED` / **500**. The status is what makes the retirement
 * safe — `rest-server.ts`'s envelope branch is 4xx-only, so a declared 5xx falls
 * through to the `ANALYTICS_QUERY_FAILED` envelope BY DECLARATION rather than by
 * nothing having been declared, and that route withholds the message of any
 * producer that declares a server fault (the full text goes to `logError`).
 *
 * ⚠️ The withhold is NOT inherited from `looksLikeInternalErrorLeak`. That
 * predicate is a heuristic over SQL/driver PHRASING, and measured, every message
 * below returns FALSE from it — so retiring the route's message list on its own
 * would have moved the policy content from a 400 body into a 500 body instead of
 * out of the response. Teaching the heuristic to recognise `[read-scope-sql]`
 * would have been more message sniffing, which is the mechanism #5367 exists to
 * remove; the route keys on the DECLARATION instead.
 *
 * The code is what a machine reads: `dispatcher-plugin.errorResponseBase`, the
 * sibling `/analytics/query` exit, puts a thrown `err.code` on the wire at
 * `error.code` (#3842), so `READ_SCOPE_COMPILE_FAILED` is legible there without
 * anyone parsing prose.
 *
 * ⚠️ At `error.code` — NOT `error.details.code`, which is where this note
 * pointed until commit 59d1933f9 corrected it. `errorResponseBase` only STAGES the code in
 * a `details` object; `buildApiError` then runs `splitSemanticCode`
 * (`@objectstack/runtime`, `src/error-envelope.ts:117`), which PROMOTES it into
 * the declared `ApiErrorSchema` field and returns the now-empty `details` as
 * `undefined` — so the key is omitted from the body and `error.details.code` is
 * never present to read. The measured 500 body is exactly:
 *
 * ```json
 * {"success":false,"error":{"code":"READ_SCOPE_COMPILE_FAILED",
 *  "message":"Internal server error","httpStatus":500}}
 * ```
 *
 * Pinned end-to-end in `@objectstack/runtime`'s
 * `analytics-query-read-scope-withhold.test.ts`, which asserts the code at
 * `error.code` against a real `AnalyticsService` on a real mounted route.
 *
 * ⚠️ Deliberately NOT a 4xx of any flavour, including a 422. Option A on the
 * decision card was `READ_SCOPE_INVALID` / 422 ("not your fault, not a crash");
 * it was rejected because no consumer reads a code on this path (so a new
 * vocabulary had no measured pull), because a 4xx cannot be fixed by the client
 * and therefore misreports the condition, and because 422 would have left the
 * disclosure question to be re-decided message by message.
 *
 * ## An `undefined` comparand is refused, not bound (#6125, PM ruling 2026-08-07)
 *
 * That makes ELEVEN refusing sites; the envelope above is what all eleven carry,
 * and {@link undefinedComparandError} is the eleventh. #6050 ruled on 2026-08-07
 * that `undefined` in a comparand position is refused everywhere (ruling B), and
 * implemented it on `driver-sql` / `driver-turso` — the surfaces where the shape
 * was PROVEN reachable. This module was measured in the same round and answered
 * a fourth way again: legal SQL, one bound NULL, and not a single log line.
 *
 * The #6125 ruling scoped the push-down to THIS file and kept its own envelope
 * (`READ_SCOPE_COMPILE_FAILED` / 500 — see above): a read scope is compiled by
 * the platform from CEL and stored metadata, so telling the caller to fix their
 * request would name the wrong author. `@objectstack/formula` reads the same
 * value as a THIRD semantics ("the key is absent from the record") and is
 * deliberately left alone — deciding it here would settle #5299's
 * key-missing-vs-value-null question as a side effect — and `driver-memory` /
 * `driver-mongodb` were pin-only under the #5499 freeze when #6125 scoped this,
 * so this compiler and those two answered the cell differently — a debt #6125
 * recorded as owed AT THAW. The thaw has arrived: the freeze dissolved
 * 2026-08-11 (head note of `@objectstack/spec`'s `aggregation-conformance.ts`),
 * so that debt became DUE rather than deferred.
 *
 * ⚠️ [#13166] That debt has since been triaged, and it was SMALLER than "those
 * two" makes it sound, because the clause was also wrong on its second half —
 * which is why #13166 settled the wording together with the divergence instead
 * of re-tensing it. A tense-only rewrite would have carried the false half
 * forward as settled-looking prose.
 *   (a) `driver-mongodb` was never a holdout for the negation-carrying operator
 *       family. `translateFieldOperators` passes `$nin` straight through and
 *       compiles `$notContains` to `{ $not: { $regex } }`, and both match a
 *       missing or null field — so it has always answered as this compiler does
 *       (through the shared lowering's NULL-polarity table since #5930 step 4).
 *   (b) `driver-memory` was the one real holdout, and only on its REFERENCE
 *       matcher; its live mingo query path already agreed. #13166 aligned that
 *       matcher, so on the null SEMANTICS cell nothing answers differently now.
 * ⛔ That does NOT discharge the whole debt. This section is about the
 * `undefined`-COMPARAND question, a DIFFERENT cell from the null-semantics one,
 * and it remains open on both drivers. Do not read #13166 as having closed it.
 *
 * The eleventh message was measured against `looksLikeInternalErrorLeak` before
 * being added, because the section above turns on that predicate answering FALSE
 * for this family: it does for all four positions, so the new refusal is
 * withheld from the response BY DECLARATION exactly like the other ten, and no
 * message-sniffing list learns a twelfth phrase.
 *
 * ## A non-boolean `$null` / `$exists` is refused too (#6387, applying #5347 / #5369)
 *
 * TWELVE refusing sites, and {@link nonBooleanFlagComparandError} is the
 * twelfth's — ONE message for BOTH operators, because both failed the same way
 * (see that function for the measured table and the #5240 argument). #5347 and
 * #5369 refused a non-boolean comparand for these two operators on `driver-sql`;
 * #6387 measured that neither ruling had been pushed down here, where the
 * emitter still read them by plain TRUTHINESS. The consequence was sharper than
 * on the driver face: `{ $exists: "false" }`, written to scope to rows with NO
 * owner, compiled to `IS NOT NULL` — the rows that HAVE one. In a module whose
 * contract is fail-closed, that is a WIDENING, which is why this cell was graded
 * above #6125's silent-zero-rows one even though its reachability is narrower
 * (measured: not reachable from stored metadata — the CEL lowering emits `$null`
 * only with hard-coded booleans and `$exists` never; reachable only from an
 * in-process `getReadScope` producer).
 *
 * The twelfth site is one gate over TWO triggers, exactly like `quoteIdent`'s
 * alias-vs-field split, and the refusal-envelope inventory lists it as two rows
 * over one site for that reason. The message was measured against
 * `looksLikeInternalErrorLeak` too — FALSE, like the other eleven — so it is
 * withheld from the response BY DECLARATION and teaches no sniffing list a new
 * phrase.
 *
 * ## A `{ $field }` comparand is refused, not bound (#7598)
 *
 * THIRTEEN refusing sites, and {@link assertNoFieldReferenceComparand} is the
 * thirteenth's — the first whose shape is not wrong everywhere, only
 * uncompilable HERE. #5222 taught `driver-sql` / `driver-sqlite-wasm` to compile
 * `{ amount: { $gt: { $field: 'budget' } } }` into a same-table column-to-column
 * comparison, under four maintainer rulings (same-table only, declared-only
 * enumeration, tenant-isolation column forbidden on both sides, same comparison
 * class). This compiler was measured in the same family and answered a fifth way
 * again: it BOUND the reference object, so an admin's RLS predicate compared a
 * column against a value no row can hold — see that function for the measured
 * table and for why the four rulings cannot be enforced from here at all
 * (`StrategyContext` exposes neither an object's declared field set nor its
 * tenant-isolation column, so the enumeration the rulings turn on does not
 * exist on this side).
 *
 * ⚠️ [UPDATED — maintainer ruling 2026-08-12, #7598 Q1 = B] When this section
 * was written the refusal was the whole answer, and it said so: "it does not
 * make the capability available". **It does now, by getting out of the way.**
 * `NativeSQLStrategy.canHandle` DECLINES a query whose read scope carries a
 * reference, so the query falls through to the ObjectQL/engine path — where
 * `ObjectQLStrategy` ANDs the scope into the `FilterCondition` it hands
 * `engine.aggregate`, the reference reaches `driver-sql` intact, and the driver
 * compiles it under all four #5222 rulings using its own `initObjects`
 * metadata. A field-to-field RLS rule is therefore SERVED on the analytics
 * face, and the security rules live in exactly one place rather than two.
 *
 * What that leaves for the gate below is a narrower but still live job:
 * `applyReadScope` (`native-sql-strategy.ts`) no longer reaches it — the
 * decline runs first — but `ObjectQLStrategy.generateSql` does. That is the
 * `/analytics/sql` ECHO, a display string for an execution it does not perform,
 * and it has no faithful rendering of the total column-to-column predicate the
 * engine path runs. The ruling answered that face explicitly —
 * 「一致的响亮答案,不半渲染」 (one consistent, loud answer; no half-rendering) —
 * so the refusal here IS the echo's decline. `compileScopedFilterToSql` is also
 * a public export of this package (`index.ts`), so the gate additionally holds
 * for any consumer outside these two.
 *
 * ⛔ The ENVELOPE is untouched, and deliberately: Q2 = A kept the #5367 ruling
 * verbatim — `READ_SCOPE_COMPILE_FAILED` / 500 with the message withheld. No new
 * ADR-0112 code for the unsupported-rule class (option C was declined for zero
 * measured pull; #5367 recorded that no consumer reads a code on this path), and
 * no 4xx (option B reintroduces both defects #5367 closed). The paragraph above
 * beginning "⚠️ Deliberately NOT a 4xx of any flavour" is that ruling's own text
 * and is not to be rewritten.
 *
 * ## An EMPTIED `$nin` is refused, not folded (#13571, `domain:services` ruling 2026-08-31)
 *
 * FOURTEEN refusing sites. `$nin: []` used to fold to `'1 = 1'` — constant
 * TRUE — which on this lowering VACATES the read scope: every row admitted,
 * with no `$not` required. That is the first bullet above ("a read-scope
 * predicate must never be silently dropped") in its most literal form, so the
 * empty exclusion now throws, in the same envelope as the other thirteen.
 *
 * ⚠️ DELIBERATELY ASYMMETRIC with `$in: []`, which KEEPS folding to
 * {@link FALSE_CLAUSE}. The #5322 boundary (section above) is "shape errors
 * THROW, boolean identities REDUCE"; both empty memberships have ruled
 * reductions, but they land on opposite constants. `$in: []` reduces to
 * constant FALSE — narrowing at its own arm, the safe direction on a read
 * scope — and is LOAD-BEARING: the RLS compiler deliberately emits it at
 * positive polarity inside composites (`{ $or: [{ owner: { $in: [] } },
 * { owner: 'u_me' }] }` — an emptied membership beside an own-rows grant,
 * pinned by #13570's `rls-empty-membership-polarity.test.ts` as "own rows keep
 * flowing"), and that filter reaches this compiler through
 * `security.getReadFilter`. `$nin: []` reduces to constant TRUE — scope-
 * vacating — and has ZERO producers: the CEL lowering never emits `$nin`, and
 * #13570's guard drops even-polarity empty-`$nin` policies before they are
 * emitted. Refusing it therefore costs no live traffic and closes the one
 * single-step widening fold this compiler had. A uniform throw at both arms
 * was measured and REJECTED (#13571 verdict): it would have 500'd the pinned
 * live composite above on every analytics query for any user whose membership
 * set resolves empty beside an own-rows grant.
 *
 * ⚠️ Declared residue, ruled follow-up — NOT covered here: `$not` over
 * `$in: []` still compiles to constant TRUE at this lowering for a producer
 * that is not the (#13570-guarded) RLS compiler. Closing that needs a
 * polarity-aware design whose interaction with the #5322 `$not`-over-identity
 * reductions is ruled first — a naive "refuse NOT of the FALSE constant"
 * cannot tell net polarity (see #13571's verdict). Separately, the ObjectQL
 * ENGINE execution path never reaches this compiler at all (#13640): this
 * refusal guards the NativeSQL path and the `/analytics/sql` echo only.
 * [#13926] Both of those routes now ALSO call
 * {@link assertReadScopeCannotVacate} at their own merge sites, after this
 * compiler returns — so the residue's constant-TRUE predicate no longer
 * reaches an engine or an echo from inside this package. The lowering above
 * stays exactly as the verdict left it: a direct consumer of this public
 * export still receives the compiled constant, and the ruled-first
 * polarity-aware compiler design remains open.
 *
 * ## The ObjectQL ENGINE path gets the SAME disposition, at a different door (#13640)
 *
 * Everything above describes what THIS compiler emits, and it reaches SQL on
 * two routes only: `NativeSQLStrategy.applyReadScope` and the `/analytics/sql`
 * echo. `ObjectQLStrategy.execute()` is a THIRD route to the same rows and it
 * never calls this compiler — it ANDs the `getReadScope` output into the
 * `FilterCondition` it hands `engine.aggregate`, and the ENGINE's lowering
 * answers it. Measured there (`driver-sql` through `driver-sqlite-wasm`, three
 * fixture rows, transcript in `objectql-read-scope-vacancy-refusal.test.ts`):
 *
 * | read scope from a non-RLS provider          | rows the ENGINE admitted |
 * |---------------------------------------------|--------------------------|
 * | `{ owner: { $nin: [] } }`                   | ALL THREE                |
 * | `{ $not: { owner: { $in: [] } } }`          | ALL THREE                |
 * | `{ $not: { owner: [] } }`                   | ALL THREE                |
 * | `{ $not: { owner: { $in: [], $ne: 'u' } } }`| ALL THREE                |
 * | `{ $or: [{ $not: { owner: { $in: [] } } }, …] }` | ALL THREE           |
 * | `{ owner: { $in: [] } }`                    | none                     |
 * | `{ $or: [{ owner: { $in: [] } }, { owner: 'u_me' }] }` | the own row    |
 *
 * So the widening this file closed at its own lowering was open one strategy
 * over, on the route a spec-contract provider is most likely to be served by.
 * {@link assertReadScopeCannotVacate} is the guard for that door — exported
 * from THIS file, next to the compiler, deliberately: the disposition is one
 * ruling and a second file holding a second copy of it is how the two answers
 * drift apart. It refuses, in the same {@link readScopeCompileError} envelope,
 * an EMPTIED MEMBERSHIP that does not bind:
 *
 *   - `$nin: []` at ANY polarity — polarity-INDEPENDENT for one reason only:
 *     the `$nin` arm of {@link compileOperator} throws whatever encloses it, so
 *     matching it exactly is what keeps a scope from getting two answers
 *     depending on which strategy served the query. (At even polarity it is
 *     the whole-table fold; at odd polarity it is merely narrowing, and
 *     refusing it there costs no live traffic — the CEL lowering never emits
 *     `$nin` and #13570's producer guard drops the rest.)
 *   - `$in: []`, the bare `[]` comparand, and a multi-key operator object
 *     containing either, when the effective polarity is INVERTED. FALSE
 *     absorbs the AND its sibling operators form, so the multi-key spelling is
 *     the single-key one — measured above, not assumed.
 *
 * ⚠️ What it deliberately does NOT catch is the same bound #13571 drew: an
 * emptied POSITIVE membership at even polarity stays a ruled #5322/#5243
 * reduction, because `{ $or: [{ owner: { $in: [] } }, { owner: 'u_me' }] }` is
 * a LIVE RLS composite ("own rows keep flowing", #13570's
 * `rls-empty-membership-polarity.test.ts`) and it reaches this strategy too.
 *
 * ⚠️ This does NOT re-decide #13571 and does not move either route above. The
 * residue that verdict declared — `$not` over `$in: []` compiling to constant
 * TRUE — is still exactly that HERE, in {@link compileScopedFilterToSql}, and
 * the reason it could be closed at the other door without the ruled design is
 * structural, not a change of mind: this guard is a WALK over the scope tree
 * that never reduces anything, so effective polarity is simply readable and
 * there is no interaction with the #5322 `$not`-over-identity reductions to
 * rule on first. The consequence that left — the ObjectQL echo (which
 * compiled) and the ObjectQL execution (which refused) answering one scope
 * two ways — was declared here, tracked as #13926, and is now closed the
 * same structural way: the echo's scope merge and
 * `NativeSQLStrategy.applyReadScope` call this guard too, AFTER this
 * compiler returns, so all three faces answer one verdict while this
 * lowering stays as ruled (`read-scope-vacancy-three-faces.test.ts` pins
 * the agreement, and pins this compiler's own answers as immobility
 * controls).
 *
 * ⚠️ It is a SECOND line of defence, not a replacement for #13570's
 * producer-side guard, and deliberately not shared code with it: that guard
 * lives in `plugin-security` (a layer `service-analytics` must not depend on)
 * and answers a different question — whether to DROP a degenerate policy
 * before emitting it. This one answers whether a scope that arrived from any
 * producer at all may be handed to an engine.
 *
 * ## A list under `$eq` is refused, not bound (#19975, applying ruling 乙 of #19757)
 *
 * The explicit spelling of the equality slot, `{ f: { $eq: [...] } }`, used to
 * compile with the whole list bound as one parameter; the implicit spelling was
 * already refused by the bare-array arm. {@link assertNoListInEqualitySlot}
 * refuses it in this module's envelope. See there for the measured answers, the
 * reachability reading, and why `$ne` is not judged here.
 *
 * ## The ObjectQL ENGINE path refuses a bad comparand in THIS envelope too (#19995)
 *
 * The #13640 section above is the vacancy half of the engine path; this is the
 * comparand half. A scope carrying a comparand the ENGINE's shared comparand
 * faces refuse was handed to `engine.aggregate` and came back as the engine's
 * `INVALID_FILTER` / 400, a 4xx whose prose the HTTP doors relay — while the
 * NativeSQL face and the echo refused the same scope in the withheld envelope
 * above. One scope, two envelopes, and the 400 one is the disclosure #5367
 * closed. The engine's refusal does not read the `'policy'` provenance mark
 * (#8220); only `driver-sql`'s cross-field and bind refusals do.
 * {@link assertReadScopeComparandsRunnable} closes it at the two engine-bound
 * merge sites. See there for why its refusal set is exactly the engine's, and
 * for what it deliberately leaves to the engine.
 *
 * ## …and THIS compiler runs the same two faces, after its own gates (#20018)
 *
 * The paragraph above held for most shapes, not all of them: this compiler's own
 * gates are narrower than the two shared faces, so a class of scopes the
 * ObjectQL face refused was LOWERED here and served by the NativeSQL face and
 * the echo. Measured on real SQLite (`read-scope-comparand-three-faces.test.ts`
 * carries the table):
 *
 *   - a `null` member of `$in` compiled to `IN (…, NULL)`, which matches nothing
 *     through the NULL — and under `$not`, or as a `$nin` member, the scope
 *     admitted ONLY the rows whose column is NULL, which it names as excluded;
 *   - a `null` ordering comparand or `$between` bound compiled to a comparison
 *     with NULL: zero rows, silently;
 *   - a blank `$between` bound was bound and served;
 *   - a bigint beyond 2^53 and a binary comparand (a package-local bindable,
 *     `comparand-shape.ts`) bound and matched nothing;
 *   - a plain-object or other non-plain-object comparand in a scalar position
 *     was bound, and the DATABASE refused the statement (`DATABASE_ERROR`).
 *
 * {@link compileScopedFilterToSql} now calls
 * {@link assertReadScopeComparandsRunnable} once {@link compileNode} returns.
 * Both faces are pure walks of the scope, so the order cannot change WHICH
 * scopes are refused — the verdict is the union of the two gate sets either
 * way — only which sentence a doubly-refused scope carries. After the lowering,
 * a shape this compiler already refuses keeps its own message (the #13926
 * ordering, for the same door-distinguishable log), and the faces add only what
 * would otherwise have been lowered. The envelope is this module's one
 * envelope; nothing here re-argues the rulings the faces carry.
 *
 * ## An `$icontains` comparand the table refuses is refused, on every face (#20068)
 *
 * `FILTER_TEXT_CASES` declares two REJECTION rows for `$icontains`, an EMPTY
 * comparand and a NON-STRING one, and `@objectstack/spec/data` publishes the
 * discrimination (`isRefusedTextComparand`) and its reason half
 * (`textComparandRefusalReason`). This module never asked. An empty comparand
 * lowered to a predicate true for every non-NULL value, so the NativeSQL face
 * and the echo admitted every row that has one, and a non-string was bound as
 * its text; the ObjectQL face handed the scope to the engine, where
 * `driver-sql` refused it as a 4xx carrying the policy's field and comparand.
 * Now {@link compileOperator}'s `$icontains` arm asks the predicate after its
 * renderability gate and before the non-text constant, and
 * {@link assertReadScopeComparandsRunnable} asks it at the engine-bound merges,
 * so all three faces refuse the scope in this module's one envelope. The
 * case-exact operators are not asked: the table has no such row for them.
 *
 * ## …and a placeholder the engine cannot resolve, on the engine path (#19995)
 *
 * The engine resolves `{placeholder}` filter values on the COMPOSED `where`,
 * after `withReadScope` has `$and`-ed the scope into it, so a scope carrying an
 * unknown placeholder, or a known one the request context has no value for,
 * came back as the engine's `FILTER_TOKEN_UNKNOWN` / `FILTER_TOKEN_UNRESOLVED`
 * / 400: the token was relayed, and with it what the policy compares against.
 * {@link assertReadScopePlaceholdersResolvable} runs the engine's own resolver
 * on the scope alone, with the token context the engine builds, at the same
 * two merge sites. A placeholder the engine resolves is resolved there too, so
 * the scope is served as before.
 *
 * That left the doors that read the object's SCHEMA to the engine, answering a
 * 400 that names the policy. The section after next closes them.
 *
 * ## …and THIS compiler resolves the placeholder before it lowers (#20075)
 *
 * The section above covered the engine path only. This compiler never resolved
 * a placeholder, so the NativeSQL face and the echo bound `{current_user_id}`
 * as its literal text. Measured on real SQLite against the ObjectQL face
 * (`read-scope-placeholder-three-faces.test.ts` carries the table): an
 * equality or membership scope admitted no row where the ObjectQL face
 * admitted the caller's; a `$ne` scope admitted EVERY row where the ObjectQL
 * face admitted all but the caller's, a widening; a date macro compared as
 * text; an unknown or unresolvable placeholder was served where the ObjectQL
 * face refused it.
 *
 * {@link compileScopedFilterToSql} now resolves the scope with the same
 * resolver, over the context the caller hands it
 * ({@link ReadScopeCompileOptions.context}; both strategies pass
 * `ctx.context`, the context the ObjectQL face forwards to the engine), and
 * lowers the RESOLVED tree. The bound value, and the parameter the echo
 * prints, is the one the engine resolves. A placeholder the resolver refuses
 * is refused in this module's envelope. That covers every hop: the NativeSQL
 * face compiles each object's scope, base table and joined hops, through this
 * function.
 *
 * Where it stands among the other gates:
 *
 *   - Resolution runs BEFORE the lowering, because the lowering binds values.
 *   - Its refusal is raised AFTER the lowering's own gates (the #20068
 *     `$icontains` arm among them) and the #20018 comparand faces. That is the
 *     engine's order, whose lowering doors run before its resolver. No gate's
 *     verdict moves either way. Resolving replaces a fully-wrapped placeholder
 *     string with a non-empty string, and copies the tree around it, where a
 *     class-instance comparand other than a `Date` becomes a plain object;
 *     every such comparand is refused in both forms. So a doubly-refused scope
 *     keeps the sentence the lowering or the faces give it.
 *   - The #13926 vacancy guard runs at the two merge sites after this compiler
 *     returns, as before.
 *
 * With no context the resolution is the engine's for a context-less
 * operation: a date macro resolves against UTC now, and a context token is
 * refused. A placeholder is never bound as its literal text.
 *
 * ## …and the engine's own admission judges the rest, where the host can ask (#19995, ruling C)
 *
 * Four scope classes still reached the engine unjudged on the ObjectQL face,
 * because their doors read the object's declared field map: a text operator
 * over a field that never holds a string, a temporal comparand the field's
 * storage rule cannot read, a filter on a virtual (formula) field, and a
 * dotted path through a lookup. Each came back as the engine's
 * `INVALID_FILTER` or `INVALID_FIELD` / 400, whose message names the policy's
 * field and comparand, on both analytics HTTP doors. The walks live in
 * `@objectstack/objectql`, which this package does not depend on at runtime,
 * and a copy of each would drift from the engine.
 *
 * Ruling C gave the engine a judge-only admission member,
 * `IObjectQLEngine.judgeFilter` (#20157). It runs the engine's own `where`
 * admission, the same stage functions in the same order every verb runs, and
 * calls no driver (the one verdict that depends on the object's driver, a
 * nested-relation condition it does not declare it can run, is taken from its
 * declared capabilities, #33876). {@link assertReadScopeAdmittedByEngine} asks it about
 * the scope ALONE, at every engine-bound merge: `ObjectQLStrategy.withReadScope`
 * and `resolveFkAttr`, and the plugin's record-label fetch (the #14329 door).
 * A refusal is raised in this module's one envelope. The engine's sentence
 * goes to the operator's log only.
 *
 * Why a scope the engine serves is still served:
 *
 *   - **Same judge.** The host answers the hook from the engine that executes
 *     the aggregate (`AnalyticsServicePlugin` wires it only to its own
 *     `executeAggregate` auto-bridge), under the verb the strategy runs
 *     (`'aggregate'`) and the context it forwards.
 *   - **Same verdict alone as composed.** Every object-form door judges a node
 *     against the field map and the context, never against its siblings. So
 *     the scope alone is admitted exactly when the scope inside
 *     `{ $and: [userFilter, scope] }` is.
 *
 * It runs after this module's own guards (vacancy, comparand faces,
 * placeholders), so a scope they already refuse keeps the sentence they give
 * it. Those guards stay: a host that cannot answer the hook still relies on
 * them. Such a host keeps today's behaviour for the four classes, and says so
 * once in its log: `AnalyticsService` when it was given no judge at all,
 * `AnalyticsServicePlugin` when its data engine lacks the member.
 *
 * ## `$empty` is answered by the field's DECLARED type (#20445, ruling A on #20399)
 *
 * The spec declares `$empty: boolean` with the ruled per-type 「is empty」 table
 * as its meaning (#20311) and gives every compile surface one expansion to
 * call, `expandEmptyOperator(fieldDef)`. This compiler's arm
 * ({@link compileOperator} → {@link compileEmptyOperator}) asks the caller for
 * the field's declaration ({@link ReadScopeCompileOptions.declaredValueShape}),
 * expands it, and compiles the row with `empty-operator-sql.ts`:
 *
 *   - text-like: `(col IS NULL OR col = '')`;
 *   - multi-value: `(col IS NULL OR <the dialect's empty-JSON-list test>)`;
 *   - every other type: `col IS NULL`;
 *   - `$empty: false` is the exact complement of each, and every one of them
 *     is TOTAL, so a `$not` over it needs no NULL guard.
 *
 * Refused, in this module's envelope, when the caller cannot name the field's
 * declaration, when a list-valued field meets the `'unknown'` dialect, and
 * when the flag is not a boolean ({@link assertBooleanFlagComparands}, the
 * gate the two null flags already had).
 *
 * [#20446] The operator is in `FILTER_OPERATORS`, and the view operators
 * `is_empty` / `is_not_empty` lower to it, so a read scope built from a stored
 * 「is empty」 rule carries it here — as an in-process `getReadScope` producer
 * always could. A host that wires no `sourceFieldMeta` cannot name a field's
 * declaration, so such a scope is refused on it (fail-closed, in this
 * module's envelope) where the old `$null` lowering compiled `IS NULL`.
 *
 * The ObjectQL execute face does not meet this compiler: it hands the scope to
 * the engine, whose drivers answer `$empty` by the declared row (#20444) and
 * refuse it on a column they hold no declaration for; nothing is dropped on
 * any face.
 *
 * What `$empty` did NOT change is the envelope of an operator this compiler
 * has no arm for: still `READ_SCOPE_COMPILE_FAILED` / 500, withheld, per the
 * #5367 section above. The note at {@link compileOperator}'s `default:` arm
 * records why a 400 would be the wrong class here.
 *
 * ## A temporal comparand binds in the column's storage form (#21505, ADR-0053 D-A1 / D-A2)
 *
 * D-A1 binds every surface that puts a filter comparand into raw SQL to the
 * driver's dialect-aware temporal coercion. This compiler bound the comparand
 * as written, so the database read it by its own rules instead of the
 * engine's: PostgreSQL cast a bare day in the SESSION's zone, and SQLite
 * compared it as text against the canonical instant. The read scope and the
 * engine then admitted different rows for one policy, on some cells in the
 * admitting direction.
 *
 * The caller now hands the driver's pair, bound to the object
 * ({@link ReadScopeCompileOptions.coerceTemporalFilterValue} and
 * {@link ReadScopeCompileOptions.coerceTemporalFilterColumn}): the engine
 * door's own functions, never a second copy of the storage rule. Every value
 * comparison in {@link compileOperator} and {@link compileField} binds its
 * comparand through the first and reads its column through the second. The
 * order is D-E3's by construction: the shared lowering at the entry widens a
 * bare day first, and the arms convert the bound they are handed. The null
 * tests, `$empty` and the text arms read the column as stored, as the native
 * `where` face does. An absent member is identity, the contract's own reading
 * for a driver whose storage form is the wire form.
 *
 * ## A share-grant leaf compiles to its subquery (ADR-0155 D2, D4, Q2 as ruled)
 *
 * A read scope may carry the engine-internal fixed-read leaf
 * (`@objectstack/spec/data`'s `isFixedReadLeaf`: `SharedRecordIds`) as the
 * `$in` comparand of `id`: "the records of this object shared with this user",
 * or, for `UnitSharedRecordIds` (ADR-0170 D3), "with one of these business units".
 * Q2 ruled what this compiler does with it: **it compiles the leaf**, as the
 * `$in` arm's subquery, from the leaf's own description (`fixedInnerReadOf`),
 * every value bound, ⛔ never spliced:
 *
 * ```sql
 * "t"."id" IN (SELECT "record_id" FROM "sys_record_share"
 *   WHERE "object_name" = ? AND "recipient_type" = ? AND "recipient_id" = ?
 *     AND "record_id" IS NOT NULL AND "record_id" <> '')
 * ```
 *
 * the statement `driver-sql` compiles for the same leaf (ADR-0155 plan step
 * 3), with ⛔ no tenant scope on the inner read (① ruled A: the outer
 * statement's wall is untouched). So the NativeSQL face runs it and the
 * `/analytics/sql` echo prints it.
 *
 * Anything else is ADR-0139 D3's envelope, `INTERNAL_ERROR` / 500, logged at
 * `error` once per evaluator ({@link ReadScopeCompileOptions.fixedReadLeafRefusal}),
 * ⛔ never this module's `READ_SCOPE_COMPILE_FAILED` and never `INVALID_FILTER`:
 * a leaf is never an author's, so the fault is the code that composed it. The
 * one exception to "the only way this module refuses" below, by ADR-0155 D4's
 * "wherever it occurs". Two shapes reach it ({@link findUnservedFixedReadLeaf}):
 * a leaf anywhere but a field's `$in` comparand, where reading it would bind or
 * walk it as an ordinary value; and the leaf's WRITE form, which a predicate
 * update alone carries (③ ruled A) and the engine refuses on every read.
 *
 * Which objects the native path compiles it for is not this compiler's
 * question: `NativeSQLStrategy.canHandle` asks the engine seam's recognition of
 * D4's two classes first and declines those to the ObjectQL strategy.
 */

const IDENT = /^[a-z_][a-z0-9_]*$/i;

/**
 * `READ_SCOPE_COMPILE_FAILED`, pinned against the ADR-0112 D3 ledger.
 *
 * Typed as `RegisteredErrorCode` so dropping the ledger row (or misspelling the
 * code here) fails `tsc` instead of shipping a code `ApiErrorSchema` rejects.
 */
const READ_SCOPE_COMPILE_FAILED: RegisteredErrorCode = 'READ_SCOPE_COMPILE_FAILED';

/**
 * [#5367] A read-scope lowering failure in the ADR-0112 envelope —
 * `READ_SCOPE_COMPILE_FAILED` / 500.
 *
 * ⛔ **The only way this module refuses.** Module-local for the same reason
 * `filter-normalizer.ts`'s `invalidFilterError` is: every refusing site lives in
 * this one file, so a shared module would buy nothing and a second spelling
 * would cost the invariant. A bare `throw new Error` added below is the defect
 * returning — and a half-enveloped module is indistinguishable from an
 * unenveloped one at the HTTP boundary (the lesson #5352 paid for when seven of
 * `filter-normalizer.ts`'s nine sites stayed bare).
 *
 * The message stays whatever the refusing site says: it is for the operator's
 * log, which after #5367 is its only destination.
 */
function readScopeCompileError(message: string): Error {
  const err = new Error(message) as Error & { code?: string; status?: number };
  err.code = READ_SCOPE_COMPILE_FAILED;
  err.status = 500;
  return err;
}

/**
 * The FALSE constant. `''` is this compiler's TRUE, so FALSE needs a spelling of
 * its own — `1 = 0` is already what an empty `$in` lowers to, and what
 * `driver-sql` emits for the same identity (#5243).
 */
const FALSE_CLAUSE = '1 = 0';

/**
 * [#14079] The TRUE constant at OPERATOR level. `''` is this compiler's TRUE
 * for a NODE (it drops out of a conjunction), but an operator's clause is
 * joined with ` AND ` by {@link compileField} and cannot be empty — so the one
 * operator that answers TRUE for every row of a non-text column
 * (`$notContains`) needs a spelling of its own. `1 = 1` is the mirror of
 * {@link FALSE_CLAUSE} and what `driver-sql` emits for the same cell.
 */
const TRUE_CLAUSE = '1 = 1';

/**
 * [#14079] What a caller can tell this compiler about the columns a read scope
 * names, beyond the scope itself.
 */
export interface ReadScopeCompileOptions {
  /**
   * Is `field` a column whose STORED value is never text — a declared numeric
   * or boolean scalar (`NON_TEXT_STORED_VALUE_TYPES`, `@objectstack/spec`)?
   * When it answers `true`, a text operator over that column compiles to the
   * contract's constant (`1 = 0` for the positive operators, `1 = 1` for
   * `$notContains`) instead of a `LIKE` that coerces on SQLite and is refused
   * at query time on Postgres (SQLSTATE 42883). Absent, or answering `false`,
   * keeps the `LIKE` — the answer for a text column and for a caller that
   * cannot classify one (`non-text-column.ts` carries the argument).
   */
  nonTextColumn?: (field: string) => boolean;
  /**
   * [#15684] The SQL dialect that will EXECUTE this scope — `'sqlite'` /
   * `'postgres'` / `'mysql'`. Anything else, including absent, is `'unknown'`
   * and keeps the plain `LIKE` this compiler always emitted.
   *
   * The case-EXACT text family (#4706 Q2 = A) needs it: SQLite's `LIKE` folds
   * ASCII case unconditionally, so a policy written `{ name: { $contains:
   * 'acme' } }` ADMITTED `ACME Corp` there — rows the predicate excludes,
   * which on a read scope is over-reach (#3948), not a loose filter. The
   * per-dialect construct table lives in `text-match-sql.ts`; both of this
   * compiler's consumers fill this in from the driver that owns the object.
   *
   * [#41875] It also names the identifier quote the scope is returned in: on
   * `'mysql'`, whose stock `sql_mode` reads `"name"` as a string literal, every
   * identifier comes back backtick-quoted (`sql-identifier-quote.ts`); on every
   * other answer the ANSI `"name"` this compiler always wrote.
   */
  dialect?: string;
  /**
   * [#20075] The request context the scope's filter placeholders
   * (`{current_user_id}`, `{today}`, …) resolve against before the scope is
   * lowered: the context the ObjectQL engine reads when it resolves the same
   * scope on the other face. Both of this compiler's consumers pass the
   * strategy's `ctx.context`.
   *
   * Absent means the request has no context, and the scope resolves exactly
   * as the engine resolves it for a context-less operation: a date macro
   * resolves against UTC now, and a context token (`{current_user_id}`,
   * `{current_org_id}`) is refused, like an unknown placeholder. A placeholder
   * is never bound as its literal text. See the module header's #20075
   * section.
   */
  context?: ExecutionContextLike;
  /**
   * [#20445] The DECLARED value shape of `field` (its type, and `multiple`),
   * or `undefined` when the caller cannot name it. The `$empty` arm expands
   * it through `expandEmptyOperator` (`@objectstack/spec/data`); a field it
   * answers `undefined` for — and every field, when the option is absent —
   * has its `$empty` refused, never guessed. Both of this compiler's
   * consumers fill it from the context's `declaredValueShape` hook.
   */
  declaredValueShape?: (field: string) => ValueShapeFieldDef | undefined;
  /**
   * [#36190] The class of JSON column `field` is STORED as on this
   * deployment, asked of the storing driver (`SqlDriver.jsonColumnFieldClass`
   * through `DatasetScopedStrategyContext.jsonColumnFieldClass`), or
   * `undefined` when the caller cannot name it. It names the one JSON column
   * no declaration does: a single-value media field (`file`, `image`,
   * `avatar`, `video`, `audio`) inside the ADR-0104 dual-encoding window.
   * {@link assertNoScalarComparisonOnJsonStoredField} reads it beside
   * {@link ReadScopeCompileOptions.declaredValueShape}, as the `where` door's
   * `comparisonColumnClass` does. Absent, or answering anything but
   * `'single-value-media'`, leaves the column judged by its declaration alone.
   * Both of this compiler's consumers fill it from the context's hook.
   */
  jsonColumnFieldClass?: (field: string) => JsonColumnFieldClass | undefined;
  /**
   * [#21505, ADR-0053 D-A1] The comparand half of the driver's temporal
   * coercion, bound to the object this scope reads: `field`'s comparand in
   * the form the column is STORED in. It is the engine door's own function
   * (`IDataDriver.temporalFilterValue`, which `StrategyContext.coerceTemporalFilterValue`
   * reaches), so a read scope and the engine compare one value. Applied after
   * the shared lowering, to every comparand a value comparison binds
   * (equality, `$ne`, the four orderings, `$in`, `$nin`, `$between`), never to
   * a text pattern or a null test. Absent is identity: the comparand binds as
   * written. Both of this compiler's consumers fill it from the context.
   */
  coerceTemporalFilterValue?: (field: string, value: unknown) => unknown;
  /**
   * [#21505, ADR-0053 D-A2] The column half of the same coercion, and its
   * required pair: given the column reference a value comparison was going
   * to emit, the expression it must emit instead so the column reads in the
   * form {@link ReadScopeCompileOptions.coerceTemporalFilterValue} put the
   * comparand in (`IDataDriver.temporalFilterColumnSql`). It answers the
   * reference unchanged for every column that needs no repair. The
   * expression binds nothing: the consumers renumber every `?` in this
   * compiler's output. Absent is identity: the column reads as written.
   */
  coerceTemporalFilterColumn?: (field: string, columnSql: string) => string;
  /**
   * [ADR-0155 D4] Where a fixed-read leaf this compiler does not compile is
   * logged: the evaluator's log and its once-flag. Absent, the refusal is
   * thrown unlogged. See {@link FixedReadLeafRefusalSink}.
   */
  fixedReadLeafRefusal?: FixedReadLeafRefusalSink;
  /**
   * [ADR-0155 D1] The object this scope reads, which the alias stands for: a
   * fixed-read leaf compiles only in the scope of the object it names. Absent
   * (a caller that cannot name it), that half of the leaf's position is not
   * judged here; the field half still is.
   */
  object?: string;
}

/**
 * [ADR-0155 D4] One evaluator's half of ADR-0139 D3's "logged at `error` once
 * per evaluator": the logger a refusal of a fixed-read leaf is written to, and the
 * flag that keeps it to one line (`@objectstack/core`'s `refuseFixedReadLeafOnce`).
 * `AnalyticsService` holds one per instance and hands it to both strategies.
 */
export interface FixedReadLeafRefusalSink {
  readonly logger: ReadableIdsRefusalLog | undefined;
  readonly state: { logged: boolean };
}

const REFUSAL_SINKS = new WeakMap<object, FixedReadLeafRefusalSink>();

/**
 * [ADR-0155 D4] The refusal sink for `logger`, one per logger object: the service's
 * strategies and the plugin's record-label read hand the same logger and so
 * share one flag, one line for this evaluator between them.
 */
export function fixedReadLeafRefusalSinkOf(logger: ReadableIdsRefusalLog): FixedReadLeafRefusalSink {
  let sink = REFUSAL_SINKS.get(logger);
  if (sink === undefined) REFUSAL_SINKS.set(logger, (sink = { logger, state: { logged: false } }));
  return sink;
}

/** [ADR-0155 D4] The evaluator this module's fixed-read-leaf refusals name. */
export const READ_SCOPE_FIXED_READ_LEAF_EVALUATOR = 'service-analytics';

/**
 * [ADR-0155 D4, Q2 as ruled] The brands this module compiles and its
 * engine-bound merges admit: ONE list that names its brands, as the engine's
 * door does (`ENGINE_FIXED_READ_LEAF_BRANDS`), never a flag per brand. ADR-0147's
 * leaf joins it on the card that teaches this compiler that leaf, with its row
 * in {@link LEAF_RULES}.
 */
export const READ_SCOPE_FIXED_READ_LEAF_BRANDS: readonly FixedReadLeafBrand[] = Object.freeze([
  SHARED_RECORD_IDS_BRAND,
  UNIT_SHARED_RECORD_IDS_BRAND,
]);

/**
 * What this compiler reads per leaf, one row per leaf name (ADR-0155 D4: an
 * evaluator's answer to a leaf is the leaf's own). For both share-grant leaves,
 * the readings the engine seam's own rows give (ADR-0155 D1, ③ ruled A;
 * ADR-0170 D3):
 *
 *  - `position`: the leaf sits as the `$in` comparand of `id` on the object it
 *    names. The native path runs no engine seam, so this compiler is the one
 *    that holds a leaf to its position there.
 *  - `readForm`: it is the read form exactly when it carries no `accessLevels`.
 */
const LEAF_RULES: Readonly<Record<FixedReadLeafName, {
  readonly position: (leaf: FixedReadLeaf) => { readonly field: string; readonly object: string };
  readonly readForm: (leaf: FixedReadLeaf) => boolean;
}>> = Object.freeze({
  SharedRecordIds: Object.freeze({
    position: (leaf: FixedReadLeaf) => ({ field: 'id', object: leaf.object }),
    readForm: (leaf: FixedReadLeaf) => leaf.accessLevels === undefined,
  }),
  UnitSharedRecordIds: Object.freeze({
    position: (leaf: FixedReadLeaf) => ({ field: 'id', object: leaf.object }),
    readForm: (leaf: FixedReadLeaf) => leaf.accessLevels === undefined,
  }),
});

/** A fixed-read leaf this compiler does not compile, where it sits, and why. */
interface UnservedFixedReadLeaf {
  readonly at: string;
  readonly leaf: unknown;
  readonly reason: 'misplaced' | 'write-form';
}

/** A plain object or a list: something a filter is built from and the walk below descends into. */
function isPlainContainer(value: unknown): value is Record<string, unknown> | unknown[] {
  if (value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return true;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * [ADR-0155 D1, D4] The first fixed-read leaf in `scope` this compiler does not
 * compile, or `null`: one anywhere but as the `$in` comparand of the field its
 * row names, on the object it names (`misplaced`), or one there in its write
 * form (`write-form`). `object` is the object the scope reads; absent, the
 * object half is not judged (a caller that compiles for an alias it cannot
 * name), and the field half still is.
 *
 * The walk reads roles, as `driver-sql`'s floor does: a NODE's keys are
 * combinators and fields, an OPERATOR MAP's keys are operators, and only an
 * operator map's `$in` holds a leaf. Everything else is walked as a value, where
 * any leaf is misplaced (a list member, a bare field value, a `$not` operand, a
 * node of its own). A composed `ReadableIds` scope is a node. Cycles are cut on
 * the current path. A leaf of a brand {@link READ_SCOPE_FIXED_READ_LEAF_BRANDS}
 * does not name is found as misplaced wherever it sits.
 */
function findUnservedFixedReadLeaf(scope: unknown, path: string, scopeObject: string | undefined): UnservedFixedReadLeaf | null {
  const onPath = new Set<object>();
  const descend = (value: object, walk: () => UnservedFixedReadLeaf | null): UnservedFixedReadLeaf | null => {
    if (onPath.has(value)) return null;
    onPath.add(value);
    try {
      return walk();
    } finally {
      onPath.delete(value);
    }
  };
  const visitValue = (value: unknown, at: string, object: string | undefined): UnservedFixedReadLeaf | null => {
    if (isFixedReadLeaf(value)) return { at, leaf: value, reason: 'misplaced' };
    if (isComposedReadableIds(value)) {
      return value.scope === undefined ? null : visitNode(value.scope, `${at}.scope`, value.object);
    }
    if (!isPlainContainer(value)) return null;
    return descend(value, () => {
      const entries: [string, unknown][] = Array.isArray(value)
        ? value.map((item, i) => [`[${i}]`, item])
        : Object.keys(value).map((key) => [`.${key}`, value[key]]);
      for (const [step, item] of entries) {
        const found = visitValue(item, `${at}${step}`, object);
        if (found) return found;
      }
      return null;
    });
  };
  const visitNode = (node: unknown, at: string, object: string | undefined): UnservedFixedReadLeaf | null => {
    if (isFixedReadLeaf(node) || !isPlainContainer(node) || Array.isArray(node)) return visitValue(node, at, object);
    return descend(node, () => {
      for (const key of Object.keys(node)) {
        const value = node[key];
        const here = `${at}.${key}`;
        let found: UnservedFixedReadLeaf | null = null;
        if ((key === '$and' || key === '$or') && Array.isArray(value)) {
          for (let i = 0; i < value.length && found === null; i++) found = visitNode(value[i], `${here}[${i}]`, object);
        } else if (key === '$not') {
          found = visitNode(value, here, object);
        } else if (!key.startsWith('$') && !isFixedReadLeaf(value) && isPlainContainer(value) && !Array.isArray(value)) {
          found = visitOperatorMap(value, here, key, object);
        } else {
          found = visitValue(value, here, object);
        }
        if (found) return found;
      }
      return null;
    });
  };
  const visitOperatorMap = (
    map: Record<string, unknown>,
    at: string,
    field: string,
    object: string | undefined,
  ): UnservedFixedReadLeaf | null =>
    descend(map, () => {
      for (const op of Object.keys(map)) {
        const comparand = map[op];
        if (op === '$in' && isFixedReadLeaf(comparand, READ_SCOPE_FIXED_READ_LEAF_BRANDS)) {
          const rules = LEAF_RULES[fixedReadLeafNameOf(comparand)!];
          const position = rules.position(comparand);
          if (field !== position.field || (object !== undefined && object !== position.object)) {
            return { at: `${at}.${op}`, leaf: comparand, reason: 'misplaced' };
          }
          if (!rules.readForm(comparand)) return { at: `${at}.${op}`, leaf: comparand, reason: 'write-form' };
          continue;
        }
        const found = visitValue(comparand, `${at}.${op}`, object);
        if (found) return found;
      }
      return null;
    });
  return visitNode(scope, path, scopeObject);
}

/**
 * [ADR-0155 D4] Refuse, in ADR-0139 D3's envelope (`INTERNAL_ERROR` / 500,
 * logged at `error` once per evaluator), the first fixed-read leaf `scope`
 * carries that this module does not compile ({@link findUnservedFixedReadLeaf}).
 * The message names the evaluator, the leaf (by name and table, never its
 * inputs: a recipient is a principal's id, and the line reaches logs) and the
 * remedy. Run at the entry of {@link compileScopedFilterToSql} and by
 * {@link assertReadScopeComparandsRunnable} for a merge that admits the brand.
 */
function refuseUnservedFixedReadLeaf(
  scope: unknown,
  objectName: string,
  scopeObject: string | undefined,
  sink: FixedReadLeafRefusalSink | undefined,
): void {
  const found = findUnservedFixedReadLeaf(scope, 'readScope', scopeObject);
  if (found === null) return;
  const what = describeFixedReadLeaf(found.at, found.leaf);
  const message = found.reason === 'write-form'
    ? `read scope for "${objectName}": ${what} in its WRITE form, which only a predicate update carries ` +
      '(ADR-0155 ③ ruled A) and every read refuses. The statement was NOT run. A read scope carries the read ' +
      `form, ${fixedReadLeafNameOf(found.leaf)}.read(…).`
    : `read scope for "${objectName}": ${what}, where no read-scope compiler compiles one: a fixed-read leaf ` +
      'compiles only as the $in comparand of id on the object it names (ADR-0155 D1). The statement was NOT run, ' +
      'rather than read the leaf as an ordinary comparand. Place it as { id: { $in: leaf } } in the scope of that object.';
  const state = sink?.state ?? { logged: true };
  throw refuseFixedReadLeafOnce(READ_SCOPE_FIXED_READ_LEAF_EVALUATOR, message, sink?.logger, state, objectName);
}

/** A node the compiler can walk: a plain object, not `null` and not an array. */
function isFilterNode(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * [ADR-0053 D-D1 item 7, amended 2026-09-30 — #5930 step 3] The read scope's
 * column-type reader for the shared lowering: a column is `datetime` when the
 * caller's declared value shape says so — the declaration both of this
 * compiler's consumers already hand it for `$empty` (#20445), and the test
 * `SqlDriver` indexes `datetimeFields` by. So the whole-day rule rewrites a
 * declared `datetime` column and nothing else, and a `date`, `time` or
 * non-temporal column compiles byte-identical to before. A caller that hands no
 * declarations reads NO column as `datetime` — the step-2 RLS seam's reading of
 * a guard without types, for the same reason: it moves no answer.
 *
 * [ADR-0053 D-D1 item 14] A bare day is read in the CONTEXT's zone, never in
 * one the query names for itself: a row-access rule means one day, whatever a
 * report asks for.
 */
function readScopeLowering(options: Pick<ReadScopeCompileOptions, 'context' | 'declaredValueShape'>): FilterLoweringOptions {
  const isDatetimeColumn = (field: string) => options.declaredValueShape?.(field)?.type === 'datetime';
  const timezone = options.context?.timezone;
  return timezone ? { isDatetimeColumn, dayZone: { timezone, isDeclaredDatetimeColumn: isDatetimeColumn } } : { isDatetimeColumn };
}

/** The zone name `timezone` resolves to, or `UTC` for none or one the runtime cannot resolve (ADR-0053 D-D1 item 16). */
function resolvedZone(timezone: string | undefined): string {
  if (!timezone) return 'UTC';
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: timezone }).resolvedOptions().timeZone;
  } catch {
    return 'UTC';
  }
}

/**
 * [ADR-0053 D-D1 item 14] A read scope on its way into an `engine.aggregate`
 * call that names a zone of its own (`queryTimezone`), with its bare days
 * already read in the context's zone.
 *
 * The engine reads every bare day of the filter it is handed in the query's
 * zone, and the scope is one conjunct of that filter, so a scope day left bare
 * would move with the report. Each is written here as the instant it starts at
 * in the context's zone, `UTC` included. The scope comes back by reference when
 * the query names no zone, or names the context's.
 *
 * Its callers have already judged that its placeholders resolve
 * ({@link assertReadScopePlaceholdersResolvable}); they resolve here because a
 * `{today}` bound is a day too.
 */
export function readScopeInContextDay(
  scope: Record<string, unknown>,
  objectName: string,
  options: Pick<ReadScopeCompileOptions, 'context' | 'declaredValueShape'>,
  queryTimezone: string | undefined,
): Record<string, unknown> {
  if (!queryTimezone) return scope;
  const timezone = resolvedZone(options.context?.timezone);
  if (resolvedZone(queryTimezone) === timezone) return scope;
  const resolved = resolveReadScopePlaceholders(scope, objectName, options.context);
  // `UTC` is the zone the lowering anchors nothing in; its other name writes the instant out.
  const context = { ...options.context, timezone: timezone === 'UTC' ? 'Etc/UTC' : timezone };
  return lowerFilterCondition(resolved as FilterCondition, readScopeLowering({ ...options, context })) as Record<string, unknown>;
}

function quoteIdent(name: string, kind: string): string {
  if (typeof name !== 'string' || !IDENT.test(name)) {
    throw readScopeCompileError(`[read-scope-sql] unsafe ${kind} identifier "${String(name)}" — refusing to build read scope (fail-closed).`);
  }
  return `"${name}"`;
}

export function compileScopedFilterToSql(
  filter: FilterCondition,
  alias: string,
  options: ReadScopeCompileOptions = {},
): { sql: string; params: unknown[] } {
  const quotedAlias = quoteIdent(alias, 'alias');
  // [ADR-0139 D6] A scope carrying the engine's `ReadableIds` leaf is refused
  // here, first and by name: this compiler runs no composition, so it cannot
  // render the semi-join the engine composes for the leaf, and rendering the
  // scope without it would show a statement the platform never runs.
  // `NativeSQLStrategy.canHandle` declines such a query before this point and
  // the ObjectQL strategy serves it; the `/analytics/sql` dry-run echo reaches
  // here and refuses in the module's envelope — the one consistent, loud
  // answer, no half-rendering (the #7598 ruling's own words for this face).
  const leaf = findReadableIdsLeaf(filter);
  if (leaf) {
    throw readScopeCompileError(
      `[read-scope-sql] read scope for "${alias}" carries the engine's ReadableIds leaf over "${leaf.object}" at ` +
        `readScope.${leaf.path}: the engine composes that leaf at its executor boundary, and this compiler runs no ` +
        'composition, so the scope cannot be rendered here (fail-closed). The query is served by the ObjectQL ' +
        'strategy; the dry-run echo cannot show a statement it would not run.',
    );
  }
  // [ADR-0155 D4] A fixed-read leaf this compiler does not compile (out of
  // position, or in its write form) is refused next, by name, in ADR-0139 D3's
  // envelope, before a single clause reads it as a value. Every other leaf
  // compiles at the `$in` arm (see the module header).
  refuseUnservedFixedReadLeaf(filter, alias, options.object, options.fixedReadLeafRefusal);
  // [#20075] Resolve the scope's placeholders with the engine's own resolver
  // BEFORE the lowering, because the lowering binds values: what is bound, and
  // what the echo prints, is the value the ObjectQL face's engine resolves. A
  // refusal is held and raised after the gates below, the engine's order (its
  // lowering doors run before its resolver), so a doubly-refused scope keeps
  // the sentence those gates give it. Held rather than raised early, the tree
  // lowered on that path is the unresolved one, and its SQL is discarded with
  // the throw. See the module header's #20075 section.
  let resolved = filter;
  let unresolvable: Error | undefined;
  try {
    resolved = resolveReadScopePlaceholders(filter, alias, options.context);
  } catch (e) {
    unresolvable = e as Error;
  }
  // [ADR-0053 D-D1, amended 2026-09-30 — #5930 step 3] The shared
  // `FilterCondition → FilterCondition` lowering, at this compiler's ENTRY —
  // the read-scope seam the amendment's item 2 names — right after the scope's
  // placeholders resolve (item 3: a `{today}` bound is widened as the day it
  // resolves to) and before a single clause is compiled. It is what gives this
  // face the whole-day upper bound it never applied: a bare-day `$lte` (or a
  // `$between` maximum) on a declared `datetime` column compiles `< next-day`,
  // in the calendar-string domain, and answers the rows `SqlDriver.find` does
  // on the same filter. It also lays the NULL-polarity guards on as structure
  // (#5146, #5298), and since #5930 step 4 it is their ONE source on this
  // face: {@link compileNode} and {@link compileOperator} compile what they are
  // handed (see the module header).
  //
  // The shared comparand faces below still judge the scope AS WRITTEN, after
  // compilation (#20018's order). The lowering never refuses and never turns a
  // scope those faces refuse into one they admit, so the order moves no
  // verdict. An RLS `using` reaches here already lowered by the RLS compile
  // seam; lowering it again is a no-op.
  const lowered = lowerFilterCondition(resolved, readScopeLowering(options));
  const params: unknown[] = [];
  const sql = compileNode(lowered, quotedAlias, params, options);
  // [#20018] The shared comparand faces, on the scope ALONE: the judgement the
  // ObjectQL execute face makes at its merge sites (#19995), made here too, so
  // one read scope gets one verdict on all three analytics faces. AFTER the
  // lowering on purpose: a shape this compiler already refuses keeps its own
  // sentence, and the faces add exactly the shapes it would otherwise have
  // lowered. See the module header's #20018 section.
  //
  // [ADR-0155 D4, plan step 5] It names the fixed-read leaf brands it compiles
  // (`READ_SCOPE_FIXED_READ_LEAF_BRANDS`): what it admits, it compiled above.
  assertReadScopeComparandsRunnable(filter, alias, {
    admitFixedReadLeaves: READ_SCOPE_FIXED_READ_LEAF_BRANDS,
    fixedReadLeafRefusal: options.fixedReadLeafRefusal,
    object: options.object,
  });
  if (unresolvable) throw unresolvable;
  // [#41875] Compiled with ANSI `"name"` identifiers ({@link quoteIdent} and
  // every fragment it feeds), returned in the executing dialect's quote. A
  // scope that cannot be lowered (an unterminated token, e.g. from a host's
  // `coerceTemporalFilterColumn`) refuses in THIS module's envelope, like
  // every other refusal here: `READ_SCOPE_COMPILE_FAILED` / 500.
  let scopeSql: string;
  try {
    scopeSql = lowerIdentifierQuotes(sql, normalizeSqlDialect(options.dialect), {
      logger: options.fixedReadLeafRefusal?.logger,
      subject: `the read scope ${options.object ? `of object "${options.object}" ` : ''}under alias "${alias}"`,
    });
  } catch (e) {
    const refusal = e as IdentifierQuoteRefusal;
    throw readScopeCompileError(
      typeof refusal?.token === 'string' && typeof refusal.offset === 'number'
        ? `[read-scope-sql] the compiled read scope has an unterminated ${refusal.token} at offset ` +
            `${refusal.offset}, so its identifiers cannot be quoted for MySQL; the query was NOT run (fail-closed).`
        : `[read-scope-sql] ${e instanceof Error ? e.message : String(e)} (fail-closed).`,
    );
  }
  return { sql: scopeSql, params };
}

/**
 * [#13640] What an emptied membership was found to be, so the refusal can say
 * the true thing about it. `'nin'` is the empty EXCLUSION (constant TRUE at its
 * own arm); `'negatedIn'` is an empty MEMBERSHIP under an odd number of `$not`s
 * (constant FALSE at its own arm, therefore TRUE once inverted).
 */
type EmptyMembershipFinding = { path: string; kind: 'nin' | 'negatedIn' };

/**
 * [#13640] Is this FIELD CONSTRAINT an emptied membership that fails to bind at
 * `negated` polarity — and where?
 *
 * The three spellings are the ones measured to reach `engine.aggregate` and
 * come back with the whole table (module header's table):
 *
 *   - `{ $nin: [] }` — flagged at EVERY polarity, matching {@link compileOperator}'s
 *     own `$nin` arm, which throws whatever encloses it (#13571). Any weaker
 *     rule here would give one read scope two answers, chosen by strategy.
 *   - `{ $in: [] }` — flagged only when inverted; at even polarity it is the
 *     ruled #5322 reduction to FALSE and a LIVE RLS composite depends on it.
 *   - a bare `[]` comparand — the same emptied positive membership written
 *     without the operator (`{ owner: [] }`), and measured to behave as one.
 *
 * Sibling operators do not rescue the `$in` case: FALSE absorbs the AND a
 * multi-key operator object forms, so `{ $in: [], $ne: 'u' }` is constant FALSE
 * exactly like the single-key spelling (measured — the header's fourth row).
 */
function emptyMembershipFinding(spec: unknown, negated: boolean, path: string): EmptyMembershipFinding | null {
  if (Array.isArray(spec)) {
    return spec.length === 0 && negated ? { path: `${path}: []`, kind: 'negatedIn' } : null;
  }
  if (spec === null || typeof spec !== 'object') return null;
  const rec = spec as Record<string, unknown>;
  if (Array.isArray(rec.$nin) && rec.$nin.length === 0) return { path: `${path}.$nin`, kind: 'nin' };
  if (Array.isArray(rec.$in) && rec.$in.length === 0 && negated) {
    return { path: `${path}.$in`, kind: 'negatedIn' };
  }
  return null;
}

/**
 * [#13640] Walk the scope tree tracking EFFECTIVE polarity and return the first
 * emptied membership that does not bind.
 *
 * A walk, never a reduction — which is precisely why this can be polarity-aware
 * where {@link compileScopedFilterToSql} could not be (#13571's verdict): there
 * is no constant being folded here, so nothing interacts with the #5322
 * `$not`-over-identity reductions and none of them has to be re-ruled.
 *
 * `$and` and `$or` arms are both walked at the CALLER's polarity and a finding
 * in either is returned. That is not sloppiness about which composite widens:
 * as an `$or` arm a constant-TRUE clause makes the whole scope allow-all, and
 * as an `$and` arm the restriction its author wrote has silently evaporated
 * while its siblings carry on — degenerate either way, exactly the reading
 * #13570's producer-side guard takes for the same two shapes.
 */
function findEmptyMembership(node: unknown, negated: boolean, path: string): EmptyMembershipFinding | null {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return null;
  const rec = node as Record<string, unknown>;
  // A BARE operator object (an emptied membership with no field key) is not a
  // shape any in-repo producer emits, but `getReadScope` is a spec contract and
  // this guard's contract is over the FilterCondition SHAPE — so it is judged
  // rather than walked past. (`compileNode` refuses it outright on the other
  // route, with its own unsupported-top-level-operator message.)
  const bare = emptyMembershipFinding(rec, negated, path.length > 0 ? path : '<root>');
  if (bare) return bare;
  for (const [key, value] of Object.entries(rec)) {
    const here = path.length > 0 ? `${path}.${key}` : key;
    if (key === '$not') {
      const found = findEmptyMembership(value, !negated, here);
      if (found) return found;
    } else if (key === '$and' || key === '$or') {
      if (!Array.isArray(value)) continue;
      for (let i = 0; i < value.length; i++) {
        const found = findEmptyMembership(value[i], negated, `${here}[${i}]`);
        if (found) return found;
      }
    } else if (!key.startsWith('$')) {
      const found = emptyMembershipFinding(value, negated, here);
      if (found) return found;
    }
  }
  return null;
}

/**
 * [#13640] Refuse a read scope that does not BIND, before it is handed to an
 * engine that would lower it to a boolean constant.
 *
 * The door every strategy merge uses: `ObjectQLStrategy.withReadScope` and
 * `resolveFkAttr` (#13640), and — since #13926 — the `/analytics/sql` echo
 * merge in `ObjectQLStrategy.generateSql` and
 * `NativeSQLStrategy.applyReadScope`, where it runs AFTER
 * {@link compileScopedFilterToSql} so the shapes that compiler already
 * refuses keep their own #13571 messages. See the module header's #13640
 * section for the measured table, for why the `$nin` arm is
 * polarity-independent while the `$in` arm is not, and for the bound this
 * deliberately keeps (an emptied POSITIVE membership at even polarity is a
 * ruled reduction and a live RLS composite depends on it).
 *
 * ⛔ Still not called by {@link compileScopedFilterToSql} itself. Folding it
 * into the compiler would move the disposition of every direct consumer of
 * that public export and pre-empt the polarity-aware compiler design the
 * #13571 verdict ruled must come first; the guard stands at the MERGE SITES
 * instead, so the compiler's own answers — the declared residue included —
 * stay exactly where that verdict left them.
 *
 * @param scope the `StrategyContext.getReadScope` output, exactly as returned
 * @param objectName the object the scope was requested for — for the operator's
 *   log only; like every message in this module it is withheld from the
 *   response by the `READ_SCOPE_COMPILE_FAILED` / 500 declaration.
 */
export function assertReadScopeCannotVacate(scope: unknown, objectName: string): void {
  const found = findEmptyMembership(scope, false, '');
  if (found === null) return;
  if (found.kind === 'nin') {
    throw readScopeCompileError(
      `[read-scope-sql] read scope for "${objectName}" has an empty $nin at ${found.path} — an empty exclusion excludes nothing, ` +
        `so the engine lowers that clause to constant TRUE and the scope does not bind as written. Refused at every ` +
        `polarity, matching this module's own $nin arm (fail-closed).`,
    );
  }
  throw readScopeCompileError(
    `[read-scope-sql] read scope for "${objectName}" has an empty $in under negation at ${found.path} — an empty membership matches nothing, ` +
      `so its negation matches every row and the read scope admits the whole table (fail-closed).`,
  );
}

/** [ADR-0139 D6] What an engine-bound merge tells {@link assertReadScopeComparandsRunnable}. */
export interface ReadScopeComparandOptions {
  /**
   * Admit the engine's branded `ReadableIds` leaf as a `$in` comparand: the
   * scope is handed to `engine.aggregate`, whose boundary composes it. Passed
   * by the engine-bound merges only; `compileScopedFilterToSql` never passes it.
   */
  readonly admitReadableIds?: boolean;
  /**
   * [ADR-0155 D4, Q2 as ruled] The fixed-read leaf brands to admit as a `$in`
   * comparand ({@link READ_SCOPE_FIXED_READ_LEAF_BRANDS}): passed by the
   * engine-bound merges, whose engine passes the leaf through its seam, and by
   * {@link compileScopedFilterToSql}, which compiles it. A leaf of these brands
   * out of position or in its write form is refused first, in ADR-0139 D3's
   * envelope (`INTERNAL_ERROR` / 500), not this module's.
   */
  readonly admitFixedReadLeaves?: readonly FixedReadLeafBrand[];
  /** [ADR-0155 D4] Where that refusal is logged, once per evaluator. */
  readonly fixedReadLeafRefusal?: FixedReadLeafRefusalSink;
  /** [ADR-0155 D1] The object the scope reads, when the caller can name it (see {@link ReadScopeCompileOptions.object}). */
  readonly object?: string;
}

/**
 * [ADR-0139 D6] The first `ReadableIds` leaf `scope` carries as a `$in`
 * comparand — the object it names and the key path it sits at — or `null`.
 * Exported for `NativeSQLStrategy.canHandle`, which declines a query whose
 * base or joined object's scope carries one, so the scope goes to the engine
 * and never to a compiler that cannot compose it.
 */
export function findReadableIdsLeaf(scope: unknown): { object: string; path: string } | null {
  const onPath = new Set<object>();
  const visit = (value: unknown, path: string): { object: string; path: string } | null => {
    if (value === null || typeof value !== 'object') return null;
    if (onPath.has(value)) return null;
    onPath.add(value);
    try {
      if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) {
          const found = visit(value[i], `${path}[${i}]`);
          if (found) return found;
        }
        return null;
      }
      for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
        if (key === '$in' && isReadableIds(item)) return { object: item.object, path: `${path}.${key}` };
        const found = visit(item, path === '' ? key : `${path}.${key}`);
        if (found) return found;
      }
      return null;
    } finally {
      onPath.delete(value);
    }
  };
  return visit(scope, '');
}

/**
 * [ADR-0155 D4] Every fixed-read leaf `scope` carries, in walk order, wherever
 * it sits (a composed `ReadableIds` scope included). Exported for
 * `NativeSQLStrategy.canHandle`, which asks the engine seam's recognition of
 * D4's two classes about each before anything compiles.
 */
export function fixedReadLeavesIn(scope: unknown): FixedReadLeaf[] {
  const leaves: FixedReadLeaf[] = [];
  const onPath = new Set<object>();
  const visit = (value: unknown): void => {
    if (isFixedReadLeaf(value)) {
      leaves.push(value);
      return;
    }
    if (isComposedReadableIds(value)) {
      visit(value.scope);
      return;
    }
    if (!isPlainContainer(value) || onPath.has(value)) return;
    onPath.add(value);
    try {
      for (const item of Array.isArray(value) ? value : Object.values(value)) visit(item);
    } finally {
      onPath.delete(value);
    }
  };
  visit(scope);
  return leaves;
}

/**
 * [ADR-0170 D3] The optimizer hint a statement carries after its top `SELECT`
 * when any of the read scopes compiled into it holds a fixed-read leaf, or
 * `''`. MySQL only: without it, MySQL may run the leaf's subquery once per
 * record of a count over many (`MYSQL_FIXED_READ_LEAF_PLAN_HINT`,
 * `@objectstack/core`, says why, and is the text `driver-sql` renders too). The
 * hint does nothing inside a subquery, so it is the statement's, ⛔ never the
 * compiled scope's.
 */
export function fixedReadLeafPlanHintSql(dialect: AnalyticsSqlDialect, scopes: readonly unknown[]): string {
  if (dialect !== 'mysql' || !scopes.some((scope) => fixedReadLeavesIn(scope).length > 0)) return '';
  return `/*+ ${MYSQL_FIXED_READ_LEAF_PLAN_HINT} */ `;
}

/**
 * [#19995] Refuse, in this module's envelope, a read scope the ENGINE would
 * refuse for one of its comparands — judged on the scope ALONE, before it is
 * composed with the caller's filter.
 *
 * The door for the two ENGINE-bound merges: `ObjectQLStrategy.withReadScope`
 * (the direct and the cross-object base aggregate) and `resolveFkAttr` (the
 * referenced object's scope). There the scope used to reach `engine.aggregate`
 * unjudged, and a comparand the engine refuses came back as its
 * `INVALID_FILTER` / 400, message relayed. At the merge site the scope is
 * still a distinguishable object; one line later it is `$and`-composed with
 * the caller's own filter and no consumer can tell whose clause a refusal
 * came from — which is why this is a judgement here and ⛔ never a catch
 * around `executeAggregate`: the caller's own `where` still reaches the
 * engine's doors for some shapes, and those refusals are the caller's to read.
 *
 * [#20018] Its third caller is {@link compileScopedFilterToSql}, after the
 * lowering, which is how the NativeSQL face and the `/analytics/sql` echo give
 * the same verdict as the two merges above. There `objectName` is the alias the
 * scope is compiled for: the object's name on the base table, the join alias on
 * a joined hop.
 *
 * ## Why the refusal set is exactly the engine's
 *
 * The two faces called below are the ones the engine runs on every
 * object-form `where` (`lowerWhereFilterArray`, `@objectstack/objectql`):
 * `@objectstack/spec/data`'s list-shape face and comparand-type face. Both are
 * pure walks whose verdict on a subtree does not depend on the rest of the
 * tree or on any object's schema, so the scope alone answers exactly as the
 * scope inside `{ $and: [userFilter, scope] }` does. Same functions, same
 * verdicts: nothing the engine serves is refused here, and a `{ $field }`
 * reference (served on this path under #7598 Q1 = B) is stepped around by
 * both, as the engine steps around it.
 *
 * ## What it deliberately does not judge
 *
 * The engine refuses other scope shapes through doors that read the object's
 * SCHEMA or the request's CONTEXT (text operators on non-text fields, temporal
 * comparands, filter placeholders), and `driver-sql` refuses more at compile
 * time. Judging those here would mean a second copy of rules this package
 * cannot see. The CONTEXT one is reachable from here: the placeholder
 * resolver lives in `@objectstack/core`, and the sibling
 * {@link assertReadScopePlaceholdersResolvable} runs it. The SCHEMA ones are
 * the engine's own to judge, and {@link assertReadScopeAdmittedByEngine} asks
 * the engine (#19995, ruling C).
 *
 * Anything the two walks throw is attributable to the scope — they read
 * nothing else — so every throw is re-raised in the one envelope, the walk's
 * own sentence kept for the operator's log.
 *
 * ## …and the `$icontains` comparand the table refuses (#20068)
 *
 * One of `driver-sql`'s compile-time refusals is reachable from here after
 * all: an empty or non-string `$icontains` comparand (#5702). Its rule is not
 * the driver's own. `FILTER_TEXT_CASES` declares both rows and
 * `@objectstack/spec/data` publishes the discrimination, `isRefusedTextComparand`,
 * so asking it here is a call, not a second copy. Measured before this
 * question was asked: a scope carrying `$icontains: ''` reached
 * `engine.aggregate`, and the driver answered `INVALID_FILTER` / 400 with the
 * policy's field name, path and comparand in the relayed message, while the
 * NativeSQL face and the echo served every row that has a value. One scope,
 * three answers. {@link findRefusedIcontainsComparand} now finds it on the
 * scope alone, after the two faces, and it is refused in this envelope. On
 * {@link compileScopedFilterToSql} the `$icontains` arm of
 * {@link compileOperator} refuses the same scope first, in its own sentence.
 *
 * ## …and the engine's `ReadableIds` leaf (ADR-0139 D6)
 *
 * A `controlled_by_parent` object's read scope carries the engine's branded
 * `ReadableIds` leaf over its master — "the ids of the master this caller may
 * read" — since the security service's derivation answers it in place of a
 * pre-resolved id list. The list-shape face refuses the leaf as a non-list
 * comparand unless its caller passes `admitReadableIds: true`, the option the
 * engine's own ingress door passes (`@objectstack/objectql`'s filter seam).
 * The two ENGINE-bound merges and the engine-bound label pass pass it here
 * (`options.admitReadableIds`): what they compose is handed to
 * `engine.aggregate`, whose executor boundary composes the leaf from the
 * security service exactly as a `find` does, so admitting it is the one
 * verdict that agrees with the find path. {@link compileScopedFilterToSql}
 * passes nothing and keeps refusing: it compiles the scope itself, runs no
 * composition, and `NativeSQLStrategy.canHandle` declines such a query before
 * it is reached. The leaf is admitted only where the scope came from
 * `getReadScope`; a filter an author writes never reaches this door with one
 * (the brand is a symbol key no JSON carries), and the engine's door keeps
 * refusing it there as the non-list comparand it always was.
 *
 * ## …and the fixed-read leaf (ADR-0155 D4, Q2 as ruled)
 *
 * The share-grant leaf (`SharedRecordIds`) is admitted under
 * `options.admitFixedReadLeaves`, the brands its callers name
 * ({@link READ_SCOPE_FIXED_READ_LEAF_BRANDS}). D4 names the callers of the
 * spec face that may name a brand: the engine's door, and the analytics
 * merges, which Q2 ruled admit it. In this package those are this function's
 * callers: the two engine-bound merges and the record-label read, which hand
 * the leaf to the engine's seam, and {@link compileScopedFilterToSql}, which
 * Q2 ruled compiles the leaf and which reaches the spec face only through
 * here. Every leaf this function admits is either handed to the engine or
 * compiled. A leaf of those brands out of position or in its write form is
 * refused before the faces, in ADR-0139 D3's envelope.
 *
 * @param scope the `StrategyContext.getReadScope` output, exactly as returned
 * @param objectName the object the scope was requested for — for the operator's
 *   log only; withheld from the response by the `READ_SCOPE_COMPILE_FAILED` /
 *   500 declaration, like every message in this module.
 * @param options `admitReadableIds` — passed by the engine-bound merges only.
 */
export function assertReadScopeComparandsRunnable(
  scope: unknown,
  objectName: string,
  options?: ReadScopeComparandOptions,
): void {
  // [ADR-0155 D4] A merge that admits the fixed-read leaf brands refuses, first
  // and in ADR-0139 D3's own envelope, a leaf of them it would not hand on:
  // the engine would refuse it too, and this module's envelope would dress a
  // composition fault as a scope this module could not compile.
  const admitFixedReadLeaves = options?.admitFixedReadLeaves;
  if (admitFixedReadLeaves !== undefined && admitFixedReadLeaves.length > 0) {
    refuseUnservedFixedReadLeaf(scope, objectName, options?.object, options?.fixedReadLeafRefusal);
  }
  const shapeOptions = options?.admitReadableIds === true || admitFixedReadLeaves !== undefined
    ? {
        ...(options?.admitReadableIds === true ? { admitReadableIds: true } : {}),
        ...(admitFixedReadLeaves !== undefined ? { admitFixedReadLeaves } : {}),
      }
    : undefined;
  try {
    assertListComparandShapes(scope, undefined, 'readScope', shapeOptions);
    normalizeFilterComparandTypes(scope, undefined, 'readScope');
  } catch (e) {
    throw readScopeCompileError(
      `[read-scope-sql] read scope for "${objectName}" carries a comparand the engine refuses — ` +
        `${e instanceof Error ? e.message : String(e)} (fail-closed).`,
    );
  }
  // [#20068] After the two faces, so a doubly-refused scope carries the face's
  // sentence, as it would on the engine; and after them for a second reason: the
  // type face refuses an `undefined` comparand, which is the predicate's
  // carve-out to own before it is asked.
  const refused = findRefusedIcontainsComparand(scope, '');
  if (refused) {
    throw readScopeCompileError(
      `[read-scope-sql] read scope for "${objectName}" carries a comparand the engine refuses at ` +
        `readScope.${refused.path} — the ${textComparandRefusalReason(refused.field, TABLE_REFUSED_TEXT_OPERATOR, refused.value)} ` +
        `(fail-closed).`,
    );
  }
}

/**
 * [#19995] Refuse, in this module's envelope, a read scope carrying a filter
 * placeholder the ENGINE's resolver refuses — judged on the scope ALONE, at
 * the two engine-bound merges, before it is composed with the caller's filter.
 *
 * The engine resolves `{placeholder}` values once per verb, on the whole
 * `where` it is handed (`ObjectQL.resolveWhereTokens`, a call to
 * `resolveFilterTokens`). On the ObjectQL face that `where` already carries
 * the scope, so an unknown placeholder (`FILTER_TOKEN_UNKNOWN`) or a known one
 * the request has no value for (`FILTER_TOKEN_UNRESOLVED`) came back as a 400
 * whose message — the token, and a suggestion for a near miss — the HTTP doors
 * relay. The caller's own `where` never reaches that door with a placeholder
 * still in it: the analytics service resolves the query's own positions first,
 * with its own 400 and message, which is why this is a judgement of the scope
 * and ⛔ never a catch around `executeAggregate`.
 *
 * ## Why the refusal set is exactly the engine's
 *
 * Same function, same inputs. `resolveFilterTokens` classifies every string
 * with the spec's `classifyFilterToken` and resolves what it recognises; its
 * verdict on one string depends on nothing else in the tree, so the scope
 * alone answers exactly as the scope inside `{ $and: [userFilter, scope] }`
 * does. The token context is built by the engine's own bridge,
 * `filterTokenContextFrom`, over the context the strategy forwards to
 * `executeAggregate` — the one the engine reads when it resolves. A
 * placeholder the engine resolves is therefore resolved here too, and the
 * scope is served; the resolved tree is discarded, and the engine resolves the
 * original as it always has.
 *
 * Whatever the resolver throws here is re-raised in the envelope. It read the
 * scope and the request's token context and nothing else, and the engine
 * throws the same thing for the same scope under the same request. Today that
 * is its two refusals: an unknown placeholder, and a known one the context
 * has no value for. (An unusable time zone is not a third: the calendar maths
 * falls back to UTC rather than throwing.)
 *
 * [#20075] {@link compileScopedFilterToSql} makes the same judgement through
 * {@link resolveReadScopePlaceholders}, and there the resolved tree is KEPT: it
 * is what that compiler lowers, so the NativeSQL face and the echo bind the
 * value this engine resolves.
 *
 * @param scope the `StrategyContext.getReadScope` output, exactly as returned
 * @param objectName the object the scope was requested for — for the operator's
 *   log only; withheld from the response by the `READ_SCOPE_COMPILE_FAILED` /
 *   500 declaration, like every message in this module.
 * @param context the request context the strategy forwards to
 *   `executeAggregate` with this scope
 */
export function assertReadScopePlaceholdersResolvable(
  scope: unknown,
  objectName: string,
  context: ExecutionContextLike | undefined,
): void {
  resolveReadScopePlaceholders(scope, objectName, context);
}

/**
 * [#19995 / #20075] The scope with every filter placeholder resolved against
 * `context` by the engine's own resolver, or the resolver's refusal re-raised
 * in this module's envelope. The one spelling of that judgement: the
 * engine-bound merges ask it through
 * {@link assertReadScopePlaceholdersResolvable} and discard the tree, and
 * {@link compileScopedFilterToSql} lowers the tree it returns.
 *
 * A scope with no placeholder comes back by reference (`resolveFilterTokens`'
 * contract), so its lowering is the one it always had.
 */
function resolveReadScopePlaceholders<T>(
  scope: T,
  objectName: string,
  context: ExecutionContextLike | undefined,
): T {
  try {
    return resolveFilterTokens(scope, filterTokenContextFrom(context));
  } catch (e) {
    throw readScopeCompileError(
      `[read-scope-sql] read scope for "${objectName}" carries a filter placeholder the engine cannot resolve — ` +
        `${e instanceof Error ? e.message : String(e)} (fail-closed).`,
    );
  }
}

/**
 * [#19995, ruling C] Refuse, in this module's envelope, a read scope the
 * ENGINE's own `where` admission refuses. The engine is asked through the
 * host's judge (`IObjectQLEngine.judgeFilter`, #20157), about the scope ALONE,
 * at an engine-bound merge, before the scope is composed with anything.
 *
 * This is what closes the scope classes whose doors read the object's field
 * map (see the module header's ruling-C section). It also re-judges every
 * class the sibling guards above refuse, since the engine runs those faces
 * too; they run first, so their sentences are the ones logged.
 *
 * `'aggregate'` is the verb every engine-bound merge runs (`executeAggregate`).
 * The verb changes only the prefix of the engine's message, never its verdict.
 *
 * A host that cannot answer (no judge, or an `undefined` answer) is not judged
 * here: "cannot answer, do not block". That host keeps the sibling guards and
 * the behaviour it had, and says so once in its own log.
 *
 * The verdict's `message` is the refusing door's own text, unredacted by the
 * contract, so it names the policy's fields and comparands. It stays in the
 * thrown message for the operator's log, and the `READ_SCOPE_COMPILE_FAILED` /
 * 500 declaration withholds it from every response. The verdict's `code` and
 * `status` describe a caller's mistake, and the scope is not the caller's, so
 * neither travels either.
 *
 * A throw from the judge itself is a fault, not a verdict (the engine re-throws
 * anything that is not a door diagnostic). It is raised in the same envelope:
 * it read the scope and nothing the caller sent.
 *
 * ⛔ Not a catch around `executeAggregate`: the caller's own `where` is never
 * asked here, and its refusals remain the caller's to read.
 *
 * @param scope the read scope, exactly as the provider returned it
 * @param objectName the object the merge hands `executeAggregate`
 * @param context the request context the merge forwards to `executeAggregate`
 * @param host whatever carries the judge, called as its method: the
 *   strategy context (`DatasetScopedStrategyContext.judgeFilter`) at the
 *   strategy's merges, the plugin's bridge at the record-label fetch
 */
export function assertReadScopeAdmittedByEngine(
  scope: unknown,
  objectName: string,
  context: EngineFilterJudgementOptions['context'],
  host: { judgeFilter?: ReadScopeFilterJudge },
): void {
  if (typeof host.judgeFilter !== 'function') return;
  let verdict: EngineFilterJudgement | undefined;
  try {
    verdict = host.judgeFilter(objectName, scope as Record<string, unknown>, { operation: 'aggregate', context });
  } catch (e) {
    throw readScopeCompileError(
      `[read-scope-sql] read scope for "${objectName}" could not be judged by the engine's filter admission — ` +
        `${e instanceof Error ? e.message : String(e)} (fail-closed).`,
    );
  }
  if (verdict === undefined || verdict.ok) return;
  throw readScopeCompileError(
    `[read-scope-sql] read scope for "${objectName}" is refused by the engine's own filter admission ` +
      `(${verdict.code} / ${verdict.status}) — ${verdict.message} (fail-closed).`,
  );
}

/**
 * Compile a child node into its OWN bind buffer.
 *
 * A group can turn out to be a boolean identity only after its children have
 * been compiled — and compiling them appends to `params`. Binding straight into
 * the parent's array and then discarding the clause would leave those values
 * behind with no `?` to consume them, shifting every later placeholder onto the
 * wrong value: a read scope that binds the wrong tenant id is worse than one
 * that is merely too wide. Buffer per child, commit only what survives.
 */
function compileSub(node: unknown, qAlias: string, opts: ReadScopeCompileOptions): { sql: string; params: unknown[] } {
  const params: unknown[] = [];
  const sql = compileNode(node, qAlias, params, opts);
  return { sql, params };
}

/** Compile a filter node into a boolean SQL expression ('' = TRUE, no constraint). */
function compileNode(node: unknown, qAlias: string, params: unknown[], opts: ReadScopeCompileOptions): string {
  if (!isFilterNode(node)) {
    throw readScopeCompileError('[read-scope-sql] read scope must be a filter object (fail-closed).');
  }
  const clauses: string[] = [];
  for (const [key, value] of Object.entries(node)) {
    if (key === '$and' || key === '$or') {
      if (!Array.isArray(value)) {
        throw readScopeCompileError(`[read-scope-sql] "${key}" requires an array (fail-closed).`);
      }
      if (value.length === 0) {
        // Boolean identity (#5322 ruling, 2026-08-04): the empty `$and` is the
        // AND identity — TRUE, no constraint — and the empty `$or` is the OR
        // identity — FALSE, zero rows. Until that ruling this compiler REFUSED
        // both ("requires a non-empty array (fail-closed)"), while the five
        // FILTER_LOGIC_CASES backends reduced them; #5322 took the reduction:
        // it is the only reading that lets a nested tree be evaluated at all
        // (a rejection cannot answer what `$and: []` means as the third branch
        // of a `$or`), and `{$or: []}` = zero rows is itself fail-closed for an
        // RLS scope — a disjunct list that loops to zero items hides every row
        // instead of exposing the table (#5134). Authoring-time loud rejection
        // of the literal spelling is tracked separately (#5330).
        if (key === '$or') clauses.push(FALSE_CLAUSE);
        continue;
      }
      const compiled = (value as unknown[]).map((child) => compileSub(child, qAlias, opts));
      // A `''` branch is the constant TRUE. It ABSORBS a disjunction — one TRUE
      // disjunct makes the whole `$or` TRUE — so the group contributes nothing
      // rather than collapsing to its remaining branches, which would have
      // narrowed `{$or: [{}, {a: 1}]}` to `a = 1` (#5297).
      if (key === '$or' && compiled.some((c) => c.sql.length === 0)) continue;
      // For `$and` the same constant is the identity, so it just drops out.
      const kept = compiled.filter((c) => c.sql.length > 0);
      if (kept.length === 0) continue;
      for (const part of kept) params.push(...part.params);
      const joiner = key === '$and' ? ' AND ' : ' OR ';
      clauses.push(`(${kept.map((c) => c.sql).join(joiner)})`);
    } else if (key === '$not') {
      // NULL-safe negation (#5146): the operand's leaves arrive TOTAL — the
      // shared lowering guarded each one at this compiler's entry — so
      // `NOT (…)` can never be UNKNOWN and this compiler admits the rows
      // `driver-sql` / `driver-memory` / `formula` admit. A non-node operand
      // still reaches `compileNode`, which rejects it with its own message.
      const inner = compileSub(value, qAlias, opts);
      if (inner.sql.length === 0) {
        // `NOT TRUE ≡ FALSE`. Emitting nothing here is what let a `{$not: {}}`
        // read scope through `applyReadScope`'s `if (!sql) return;` and ran the
        // analytics query completely unscoped (#5297).
        clauses.push(FALSE_CLAUSE);
      } else {
        params.push(...inner.params);
        clauses.push(`NOT (${inner.sql})`);
      }
    } else if (key.startsWith('$')) {
      throw readScopeCompileError(`[read-scope-sql] unsupported top-level operator "${key}" (fail-closed).`);
    } else {
      clauses.push(compileField(key, value, qAlias, params, opts));
    }
  }
  return clauses.join(' AND ');
}

/** Compile a single `field: value | { $op: ... }` entry. */
function compileField(field: string, value: unknown, qAlias: string, params: unknown[], opts: ReadScopeCompileOptions): string {
  const col = `${qAlias}.${quoteIdent(field, 'field')}`;

  // [#19975] A LIST under `$eq`, refused before any gate reads one of its
  // members — so `{ $eq: [undefined] }` is diagnosed as the list it is, the
  // precedence the bare-array arm below already gets (every member gate skips
  // a non-node spec). After `quoteIdent`, like every gate here. See
  // {@link assertNoListInEqualitySlot}.
  assertNoListInEqualitySlot(field, value);

  // [#6125] `undefined` in a comparand position, refused before anything binds —
  // and after `quoteIdent`, so an unsafe identifier (the injection vector) keeps
  // its own message and its precedence. See {@link assertDefinedComparands} for
  // why this one call site covers the whole tree.
  assertDefinedComparands(field, value);

  // [#6387] …and the two comparands that are NOT positions but DOMAINS: `$null`
  // and `$exists` take a declared boolean. Deliberately a second call rather
  // than a widened first one — the two gates gate different things, and their
  // domains are disjoint by construction (`assertDefinedComparands` skips these
  // two operators by name), so neither can shadow the other's message.
  assertBooleanFlagComparands(field, value);

  // [#7598] …and the comparand that is neither a position nor a domain problem
  // but a CAPABILITY one: a `{ $field }` reference the SQL drivers compile since
  // #5222 and this compiler cannot. Third call rather than a widened first, for
  // the reason the second one is separate — the three gates gate different
  // things, and their triggers are disjoint by construction (a reference is
  // never `undefined`, and `$null` / `$exists` are outside this gate's operator
  // set), so none can shadow another's message. Runs AFTER both, so a
  // `{ $gt: undefined }` keeps being an undefined comparand rather than becoming
  // "not a field reference".
  assertNoFieldReferenceComparand(field, value);

  // Scalar / null → implicit equality. [#21505] A value is compared in the
  // column's storage form, like `$eq` below; the null test reads it as stored.
  if (value === null) return `${col} IS NULL`;
  if (typeof value !== 'object' || value instanceof Date) {
    assertNoScalarComparisonOnJsonStoredField('$eq', value, field, opts);
    const side = scopeComparisonSide(field, [value], opts);
    return `${side(comparisonColumn(col, field, opts))} = ${side(bindComparand(params, field, value, opts))}`;
  }
  // The implicit spelling of the equality slot {@link assertNoListInEqualitySlot}
  // guards under `$eq` — the shape a CEL `field == <list>` lowers to.
  if (Array.isArray(value)) {
    throw readScopeCompileError(`[read-scope-sql] bare array value for "${field}" — use { $in: [...] } (fail-closed).`);
  }

  const ops = value as Record<string, unknown>;
  const keys = Object.keys(ops);
  // [#20887] The nested-relation form — a value object whose keys are ALL
  // fields (`{ owner: { region: 'NA' } }`) — keeps its fail-closed refusal
  // HERE, in words that name the route that serves it. The form is answered by
  // READING the related object as the caller (#20802's ruling: its row scope
  // and field permissions, and a cap), and this compile cannot: it is a
  // synchronous string builder that holds the caller's context for
  // placeholders and no data engine, so there is nothing here to read the
  // related object with, and a second copy of the permission rule is not an
  // answer. The engine is where the form is served.
  if (keys.length > 0 && keys.every((k) => !k.startsWith('$'))) {
    throw readScopeCompileError(
      `[read-scope-sql] "${field}" carries a nested-relation condition ({ "${field}": { … } }), ` +
      `which a read scope compiled to SQL cannot serve (fail-closed): the condition is answered by ` +
      `reading the related object, and this compile reads no other object. The engine serves the ` +
      `form in a query's where — it reads the related object as the caller, with that object's row ` +
      `scope and field permissions, and keeps the rows whose relation is a record that read admits. In a read scope compiled to SQL, ` +
      `name the related ids on a single-valued relation: { "${field}": { "$in": [ID, …] } }.`,
    );
  }
  // A value object must be ALL operators; a non-$ key beside a $ key (or no
  // key at all) is no shape this compiler reads — fail closed.
  if (keys.length === 0 || keys.some((k) => !k.startsWith('$'))) {
    throw readScopeCompileError(`[read-scope-sql] "${field}" has a nested/relation value which is not supported in a read scope (fail-closed).`);
  }

  const parts: string[] = [];
  for (const op of keys) {
    parts.push(compileOperator(col, op, ops[op], field, params, opts));
  }
  return parts.length === 1 ? parts[0] : `(${parts.join(' AND ')})`;
}

function bind(params: unknown[], v: unknown): string {
  params.push(v);
  return '?';
}

/**
 * [ADR-0172 D3] `column` tested against a long list as ONE bound value, or
 * `undefined`, with nothing bound, where the list keeps its form. The rule and
 * the size are `@objectstack/core`'s (`long-list-one-value.ts`), as in
 * `driver-sql`. A host that names no dialect keeps the list.
 */
function longListSql(
  column: string,
  members: readonly unknown[],
  negated: boolean,
  params: unknown[],
  opts: ReadScopeCompileOptions,
): string | undefined {
  const dialect = normalizeSqlDialect(opts.dialect);
  if (dialect !== 'postgres' && dialect !== 'sqlite') return undefined;
  return longListAsOneValue(dialect, members)?.(column, (value) => bind(params, value), negated);
}

/**
 * [#21505] A value comparison's comparand in the column's storage form, through
 * the caller's {@link ReadScopeCompileOptions.coerceTemporalFilterValue}
 * (identity when absent). See the module header's #21505 section.
 */
function comparandInStorageForm(field: string, v: unknown, opts: ReadScopeCompileOptions): unknown {
  return opts.coerceTemporalFilterValue ? opts.coerceTemporalFilterValue(field, v) : v;
}

/** {@link comparandInStorageForm}, bound. */
function bindComparand(params: unknown[], field: string, v: unknown, opts: ReadScopeCompileOptions): string {
  return bind(params, comparandInStorageForm(field, v, opts));
}

/**
 * [#21505] A value comparison's column, read in the form its comparand was
 * coerced into, through {@link ReadScopeCompileOptions.coerceTemporalFilterColumn}
 * (identity when absent). Null tests, `$empty` and the text arms read the
 * column as stored, as the native `where` face does.
 */
function comparisonColumn(col: string, field: string, opts: ReadScopeCompileOptions): string {
  return opts.coerceTemporalFilterColumn ? opts.coerceTemporalFilterColumn(field, col) : col;
}

/** [#43343] The cast a fraction takes beside an integer-stored field on PostgreSQL (`integer-column-comparison-sql.ts`). */
function scopeComparisonSide(field: string, values: readonly unknown[], opts: ReadScopeCompileOptions): ComparisonSide {
  return integerColumnComparison(normalizeSqlDialect(opts.dialect), opts.declaredValueShape?.(field)?.type, values);
}

/**
 * [#15684] Compile one case-EXACT text predicate for the dialect that will run
 * this scope — `text-match-sql.ts` picks the construct, this wrapper supplies
 * the placeholder plumbing.
 *
 * `bind` pushes left to right, which is the order the `?` appear, and both
 * consumers of this compiler (`NativeSQLStrategy.applyReadScope`,
 * `ObjectQLStrategy.generateSql`) renumber `?` into `$N` while pushing the
 * matching value — so a dialect arm that binds ONE value (SQLite's `GLOB`,
 * which has no `ESCAPE` clause) is carried by that rewrite with no change at
 * the upper layer, exactly as the two-value `LIKE ? ESCAPE ?` shape was.
 *
 * [#5567] The escaping travels with the construct and is NOT optional: an
 * escaped LIKE pattern with no escape character in force is a search for a
 * literal backslash on SQLite (no default one there), and the GLOB arm's
 * escaped character class is a DIFFERENT one — see `text-match-sql.ts`.
 */
function textMatch(
  col: string,
  shape: LikeShape,
  val: unknown,
  negate: boolean,
  params: unknown[],
  opts: ReadScopeCompileOptions,
  fold = false,
): string {
  return textMatchPredicateSql({
    dialect: normalizeSqlDialect(opts.dialect),
    column: col,
    shape,
    value: val,
    negate,
    fold,
    bind: (v) => bind(params, v),
  });
}

/**
 * [#14079] The contract's constant for a text operator over a column the
 * caller declared non-text ({@link ReadScopeCompileOptions.nonTextColumn}), or
 * `null` when the column is text or the caller could not classify it — the
 * arm then binds its `LIKE` exactly as before. Binds nothing, so `params` stays
 * aligned with the placeholders that ARE emitted. `non-text-column.ts` carries
 * the ruling and why the two constants compose with the NULL-safe rules.
 */
function textOverNonTextColumn(op: string, field: string, opts: ReadScopeCompileOptions): string | null {
  if (!opts.nonTextColumn || !opts.nonTextColumn(field)) return null;
  return textOperatorPolarity(op) === 'negative' ? TRUE_CLAUSE : FALSE_CLAUSE;
}

/**
 * [#20987] The MEMBERSHIP reading of `$contains` / `$notContains` on a column
 * the caller DECLARED multi-valued or JSON-stored
 * ({@link ReadScopeCompileOptions.declaredValueShape}), or `null` when the
 * column is not one (or the caller cannot name it) and the arm keeps its text
 * match. `contains-membership-sql.ts` carries the contract and the construct,
 * which is `driver-sql`'s, from `@objectstack/core`.
 *
 * A substring test over the stored JSON text is over-reach on a read scope
 * (#3948): a policy admitting the rows that hold `u1` admitted the row storing
 * `["u10"]`. So the `'unknown'` dialect, where no membership construct parses
 * on every engine, is REFUSED here in this module's one envelope, before
 * anything binds, never answered with the substring residue — the posture
 * {@link compileEmptyOperator} takes for a multi-value field there.
 */
function membershipMatch(
  col: string,
  op: string,
  val: unknown,
  field: string,
  params: unknown[],
  opts: ReadScopeCompileOptions,
): string | null {
  if (!isJsonStoredShape(opts.declaredValueShape?.(field))) return null;
  const dialect = normalizeSqlDialect(opts.dialect);
  const sql = containsMembershipSql({
    dialect,
    column: col,
    value: val,
    negate: op === '$notContains',
    bind: (v) => bind(params, v),
  });
  if (sql === null) {
    throw readScopeCompileError(
      `[read-scope-sql] "${op}" on "${field}" is a membership test on a multi-valued or JSON-stored field, whose ` +
        `JSON function differs per SQL dialect, and ` +
        `${noJsonFunctionReason(dialect, 'the dialect of this datasource is not known')} — refusing to ` +
        `build read scope (fail-closed) rather than reading the stored JSON text as a substring.`,
    );
  }
  return sql;
}

/**
 * [#5234] The comparand-SHAPE gate for this door.
 *
 * `compileScopedFilterToSql` takes a `FilterCondition` that never passes through
 * `filter-normalizer`'s `fieldLeaves`, so this module needs the two checks in
 * its own right — same rule, stated once in `comparand-shape.ts`, wrapped in
 * THIS module's envelope. The envelope difference is the point: a read scope is
 * compiled from a policy, not authored by the caller, so an uncompilable
 * comparand here is a 500 fail-closed refusal (see the header) rather than a 400.
 *
 * The direction matters more here than anywhere else this rule lands. A
 * read-scope `{$nin: [{…}]}` compiled to `NOT IN ('[object Object]')`, which
 * excludes NOTHING — the scope's exclusion silently did not happen, which is
 * over-reach on a tenant/RLS predicate rather than a loose filter. That is the
 * same reading #5347 / #5324 made on this very file, and the reason the #5234
 * issue's "fail-closed, so lower risk" framing does not survive contact with the
 * `$nin` / `$notContains` half.
 */
function assertCompilableMembers(op: string, field: string, members: unknown[]): void {
  members.forEach((member, index) => {
    if (!isBindableComparand(member)) {
      throw readScopeCompileError(`[read-scope-sql] ${unbindableListMemberMessage(op, field, member, index)}`);
    }
  });
}

/** [#5234] See {@link assertCompilableMembers}; this is the LIKE-family half. */
function assertRenderableText(op: string, field: string, val: unknown): void {
  if (isRenderableTextComparand(val)) return;
  throw readScopeCompileError(`[read-scope-sql] ${unrenderableTextComparandMessage(op, field, val)}`);
}

/**
 * [#20068] The operator `FILTER_TEXT_CASES` writes comparand REJECTION rows
 * for, in the `$` spelling a read scope carries.
 */
const TABLE_REFUSED_TEXT_OPERATOR = '$icontains';

/**
 * [#20068] Refuse an `$icontains` comparand `FILTER_TEXT_CASES` declares
 * REFUSED: the empty string, or a non-string.
 *
 * The discrimination is the spec's `isRefusedTextComparand` and the reason its
 * `textComparandRefusalReason`, seated in this module's sentence and envelope,
 * `READ_SCOPE_COMPILE_FAILED` / 500 with the message withheld (#5367). Asked in
 * {@link compileOperator}'s `$icontains` arm AFTER {@link assertRenderableText},
 * so an object or an array keeps its #5234 sentence, and BEFORE
 * {@link textOverNonTextColumn} and any bind, so a comparand the contract
 * refuses is refused over a non-text column too: the 2026-09-05 constant
 * answers only a comparand the contract accepts. The predicate's `undefined`
 * carve-out is owned upstream: {@link assertDefinedComparands} refuses an
 * `undefined` comparand in {@link compileField} before any operator arm runs.
 *
 * Before this gate an empty comparand lowered to a predicate true for every
 * non-NULL value, so the scope admitted every row that has one. A non-string
 * was bound as its text. ⛔ Only the two declared rows: the case-exact
 * operators keep their answer, since widening by analogy is the table's call.
 */
function assertIcontainsComparandNotRefused(op: string, field: string, val: unknown): void {
  if (!isRefusedTextComparand(val)) return;
  throw readScopeCompileError(`[read-scope-sql] The ${textComparandRefusalReason(field, op, val)} (fail-closed).`);
}

/** [#20068] Where a read scope carries a refused `$icontains` comparand. */
type RefusedTextComparandFinding = { field: string; path: string; value: unknown };

/**
 * [#20068] Walk a read scope and return the first `$icontains` comparand
 * {@link isRefusedTextComparand} refuses, or `null`.
 *
 * The traversal is the shared comparand faces' own: `$and` / `$or` arrays,
 * `$not`, and field entries, whose operator object is read for its own
 * `$icontains` key. A nested-relation object is not descended, which is how the
 * faces and {@link compileField} (which refuses one outright) treat it. A walk,
 * never a reduction, so a refused comparand beside a constant-TRUE sibling is
 * still found: `driver-sql` refuses that shape on its validating walk for the
 * same reason (#5702).
 */
function findRefusedIcontainsComparand(node: unknown, path: string): RefusedTextComparandFinding | null {
  if (!isFilterNode(node)) return null;
  for (const [key, value] of Object.entries(node)) {
    const here = path.length > 0 ? `${path}.${key}` : key;
    if (key === '$not') {
      const found = findRefusedIcontainsComparand(value, here);
      if (found) return found;
    } else if (key === '$and' || key === '$or') {
      if (!Array.isArray(value)) continue;
      for (let i = 0; i < value.length; i++) {
        const found = findRefusedIcontainsComparand(value[i], `${here}[${i}]`);
        if (found) return found;
      }
    } else if (
      !key.startsWith('$')
      && isFilterNode(value)
      && Object.prototype.hasOwnProperty.call(value, TABLE_REFUSED_TEXT_OPERATOR)
      && isRefusedTextComparand(value[TABLE_REFUSED_TEXT_OPERATOR])
    ) {
      return { field: key, path: `${here}.${TABLE_REFUSED_TEXT_OPERATOR}`, value: value[TABLE_REFUSED_TEXT_OPERATOR] };
    }
  }
  return null;
}

/**
 * [#6125, PM ruling 2026-08-07] `undefined` in a COMPARAND position.
 *
 * ONE wording for all four positions #6125 measured (#5240 — one condition, one
 * wording); only `path` varies, because only the position does. What the four
 * had in common is why a shared sentence is right rather than merely shorter:
 * every one of them compiled to legal SQL with the JS value `undefined` in the
 * bind list, which the external driver renders as NULL — and every comparison
 * against NULL is UNKNOWN, so the scope matched ZERO rows and said nothing.
 *
 * Re-measured on `origin/main` (`d8e8d9cbc`) with the refusal disabled, alias
 * `t`, field `d` — the same four rows #6125's table recorded on `cba7454df`:
 *
 * | read scope | compiled to | bind list |
 * |---|---|---|
 * | `{ d: undefined }`            | `"t"."d" = ?`                                 | `[undefined]` |
 * | `{ d: { $gt: undefined } }`   | `"t"."d" > ?`                                 | `[undefined]` |
 * | `{ d: { $in: [undefined] } }` | `"t"."d" IN (?)`                              | `[undefined]` |
 * | `{ $not: { d: undefined } }`  | `NOT (("t"."d" IS NOT NULL AND "t"."d" = ?))` | `[undefined]` |
 *
 * ⚠️ `[undefined]`, not `[null]` — one correction to the issue's table. Nothing
 * in this package coerces it: `applyReadScope` (`native-sql-strategy.ts`) pushes
 * `scopeParams[i]` into the driver's bind array verbatim while it renumbers
 * `?` → `$N`. So the NULL is the DRIVER's reading of a JS `undefined`, which is
 * also why the same cell reads as a bare `Undefined binding(s)` crash on the
 * drivers that refuse to guess (#6050's LOCAL column). Two failure modes from
 * one bind, decided by which driver the datasource happens to be — the reason
 * this is refused at the compiler and not repaired at any one consumer.
 *
 * ⛔ What deliberately does NOT move: `null`. `{ d: null }`, `{ $eq: null }`,
 * `{ $ne: null }`, `$null` and `$exists` keep their exact lowering — `null` IS a
 * declared comparand and IS the null predicate, and the whole point of this
 * refusal is the JS value that cannot be told apart from an ABSENT key. ⚠️ Read
 * `$null` / `$exists` there as "with their declared BOOLEAN comparand": #6387
 * later refused every other comparand for those two, `{ $null: null }` included,
 * on the separate domain grounds {@link assertBooleanFlagComparands} states. The
 * `null` this paragraph promises not to move is `null` in a COMPARAND position,
 * which is untouched by both changes and still pinned row for row. Pinned
 * as its own control group in `read-scope-undefined-comparand.test.ts`, because
 * refusing `null` along with `undefined` is the way this change could do harm.
 *
 * ## Why the direction here is not #6050's direction
 *
 * On `driver-sql` the same shape was over-reach: `{ owner_id: ctx.user?.id }`
 * with a missing id compiled to `IS NULL` on Turso's remote transport and
 * matched every env-wide row. Here it is fail-CLOSED — zero rows, never extra
 * rows — so this is not a latent permission bypass and was not graded as one.
 * It is refused anyway because a read scope that answers a question nobody asked,
 * with no log line, is indistinguishable from one that worked: the value of this
 * change is turning silence into noise, which is exactly the grading #6125's
 * ruling recorded.
 */
function undefinedComparandError(field: string, path: string): Error {
  return readScopeCompileError(
    `[read-scope-sql] comparand at ${path} is undefined — refusing to build read scope (fail-closed). ` +
      `@objectstack/spec FieldOperatorsSchema declares no undefined comparand, and in JavaScript a key ` +
      `whose value is undefined cannot be told apart from an ABSENT key — yet the two mean OPPOSITE ` +
      `things (a predicate versus no constraint at all), so there is no reading of it that is not a ` +
      `guess. It used to compile: undefined went into the bind list, the driver read it as SQL NULL, ` +
      `every comparison against NULL is UNKNOWN, and the scope matched ZERO rows in silence. Write null if the null ` +
      `predicate was meant ({ "${field}": null } or { "${field}": { "$null": true } }), or omit the key ` +
      `when the value is genuinely absent. The producer to fix is whoever BUILT this read scope — an ` +
      `admin-authored sharing rule / permission set, its CEL lowering, or the in-process code that ` +
      `assembled the FilterCondition — never the caller of this query, who cannot author it. An ` +
      `undefined comparand is refused rather than read as null, on the SQL drivers and on this door ` +
      `alike.`,
  );
}

/**
 * [#6125] Refuse every `undefined` sitting in a comparand position of ONE field
 * constraint.
 *
 * The positions are enumerated rather than swept, because "comparand" is a
 * POSITION and not a type:
 *
 *   - the DIRECT comparand — `{ d: undefined }`, the implicit `=`;
 *   - an OPERATOR's comparand — `{ d: { $gt: undefined } }`, `$eq`, `$ne`, the
 *     LIKE family, every other single-value operator;
 *   - a MEMBER of a list operator's array — `{ d: { $in: [undefined] } }`,
 *     `$nin`, `$between`. The array itself IS `$in`'s legitimate comparand;
 *     each element is a comparand in its own right, which is the same split
 *     {@link assertCompilableMembers} already makes.
 *
 * Three positions are deliberately NOT swept, each because this module already
 * refuses the enclosing shape with a TRUER diagnosis — #5240's rule read in the
 * direction that matters here, since a second wording for a shape that is
 * refused either way only sends the operator to the wrong repair:
 *
 *   - `$null` / `$exists`. Their comparand is a declared BOOLEAN — a flag, not a
 *     value to compare against — so `undefined` there is not a comparand at all.
 *     `driver-sql`'s twin skips them for the same reason. ✅ [#6387] And it now
 *     skips them the way that twin does: to a boolean-DOMAIN gate,
 *     {@link assertBooleanFlagComparands}, which #6387 pushed down from #5347 /
 *     #5369. When this note was written that gate did not exist here, so
 *     `{ $null: undefined }` lowered by truthiness to `IS NOT NULL` and
 *     `{ $null: "false" }` — the STRING, which is truthy — landed on the side
 *     opposite the `false` it was written to mean. Both are refused today, and
 *     `undefined` is refused there rather than here on purpose: outside the
 *     declared domain is a truer diagnosis for a flag than "this comparand
 *     position is undefined".
 *   - a bare ARRAY in direct comparand position (`{ d: [1, undefined] }`).
 *     {@link compileField} refuses the array as a whole ("use `{ $in: [...] }`"),
 *     and inspecting its members here would relabel a shape refused either way.
 *   - a NON-`$` key inside the constraint object (`{ owner: { manager_id:
 *     undefined } }`). That is a nested relation, which {@link compileField}
 *     refuses outright; answering "the comparand is undefined" would send the
 *     operator to write `null` there, and `{ owner: { manager_id: null } }` does
 *     not compile either. This is the one deliberate divergence from
 *     `driver-sql`'s twin, and it comes from THIS module refusing nested
 *     relations — not from a different reading of #6050.
 *
 * ## Why the call site is {@link compileField} and not a pre-pass
 *
 * `driver-sql` refuses on its separate validating walk because its emitter
 * short-circuits: a boolean identity can resolve an enclosing node before a
 * malformed sibling is ever visited, so a gate in the emitter would be
 * conditional on evaluation order. THIS compiler has no such blind spot —
 * {@link compileNode} `.map()`s every `$and`/`$or` child into its own buffer
 * BEFORE any identity is applied (the `$or` TRUE-absorption and the `$and`
 * identity filter both read the fully-compiled list), and the shared lowering
 * at {@link compileScopedFilterToSql}'s entry rewrites a `$not` operand without
 * dropping a single leaf (each guard carries the field's spec through by
 * reference). Every comparand therefore reaches `compileField`, which is also
 * the only path to {@link bind} — one gate, on the one road.
 *
 * The other half of `driver-sql`'s "runs FIRST" argument does not transfer
 * either, and that is worth stating rather than copying: there, the refusal had
 * to precede the `$not` rewrite because the polarity tables spelled `=== null`
 * while the `$ne` emitter spelled `== null`, so the two disagreed about
 * `undefined` itself. Here the shared lowering's NULL-polarity table (#5930
 * step 4: this compiler kept its own copy until then) and every arm of
 * {@link compileOperator} spell it `=== null` alike, so the table and the
 * emitter agree that `undefined` is "a value" — the rewrite for a
 * `{ $not: … }` operand runs, produces a leaf, and that leaf is refused.
 * Nothing inconsistent is being outrun; the silent NULL bind is.
 */
function assertDefinedComparands(field: string, spec: unknown): void {
  const root = `"${field}"`;
  if (spec === undefined) throw undefinedComparandError(field, root);
  if (!isFilterNode(spec)) return;
  for (const [op, opValue] of Object.entries(spec)) {
    // [#20445] `$empty` is the third declared-boolean flag, skipped for the
    // reason the other two are and refused by the same boolean-domain gate.
    if (!op.startsWith('$') || BOOLEAN_FLAG_OPERATORS.includes(op as BooleanFlagOperator)) continue;
    const opPath = `${root}.${op}`;
    if (opValue === undefined) throw undefinedComparandError(field, opPath);
    if (!Array.isArray(opValue)) continue;
    opValue.forEach((member, index) => {
      if (member === undefined) throw undefinedComparandError(field, `${opPath}[${index}]`);
    });
  }
}

/**
 * [#6387, applying #5347 / #5369] `$null` / `$exists` whose comparand is not a
 * boolean.
 *
 * ## ONE wording for BOTH operators (#5240), and why that is right here
 *
 * `driver-sql` gives its twins two messages, because each names the direction
 * ITS OWN emitter defaulted to and those directions differ. This module had one
 * emitter rule covering both — plain TRUTHINESS — so both operators failed the
 * same way, in the same sentence, and #5240's rule applies in the direction it
 * usually does: one condition, one wording. Only the operator NAME and the
 * `path` vary, and `read-scope-boolean-flag-comparand.test.ts` pins that "only
 * those vary" so a later change cannot give one of them a bespoke phrasing.
 *
 * ## What it used to do — measured on `origin/main` (`5faa23ca3`), alias `t`
 *
 * The emitter read `val ? … : …`, so every non-boolean was sorted by JS
 * truthiness into one of the two declared answers:
 *
 * | read scope | compiled to | |
 * |---|---|---|
 * | `{ owner_id: { $null: "false" } }`  | `"t"."owner_id" IS NULL`     | ⛔ the OPPOSITE of what was written |
 * | `{ owner_id: { $null: "true" } }`   | `"t"."owner_id" IS NULL`     | |
 * | `{ owner_id: { $null: 0 } }`        | `"t"."owner_id" IS NOT NULL` | |
 * | `{ owner_id: { $null: null } }`     | `"t"."owner_id" IS NOT NULL` | |
 * | `{ owner_id: { $null: undefined } }`| `"t"."owner_id" IS NOT NULL` | |
 * | `{ owner_id: { $exists: "false" } }`| `"t"."owner_id" IS NOT NULL` | ⛔ the OPPOSITE of what was written |
 * | `{ owner_id: { $exists: 0 } }`      | `"t"."owner_id" IS NULL`     | |
 * | `{ owner_id: { $exists: "no" } }`   | `"t"."owner_id" IS NOT NULL` | |
 *
 * The string `"false"` is TRUTHY, so the two rows marked ⛔ are the ones that
 * matter: a scope written to say "rows with NO owner" compiled to "rows that
 * HAVE one". Unlike #6125's cell — which was fail-CLOSED, zero rows, merely
 * silent — this direction ADMITS the rows the policy meant to exclude, in a
 * module whose own contract is "a read-scope predicate must never be silently
 * dropped". That is why the disposition needed no new judgement: #5347 (`$null`)
 * and #5369 (`$exists`) already refused this shape on `driver-sql`, and their
 * stated reason transfers word for word.
 *
 * ## ⚠️ Reachability, measured — and the half that came back NEGATIVE
 *
 * #6387 asked for a decisive answer to "can `{ $null: <non-boolean> }` travel
 * from STORED metadata to this compiler". Measured on `5faa23ca3`, it cannot —
 * three independent gates close that road, and this is recorded because the
 * issue's severity argument rested on it:
 *
 *   1. `RowLevelSecurityPolicySchema` declares `using` / `check` as `z.string()`
 *      — a CEL predicate, not a `FilterCondition`. A stored object is rejected
 *      at write ("expected string, received object").
 *   2. The CEL lowering never emits this shape. `@objectstack/formula`'s
 *      `cel-to-filter.ts` emits `$null` at exactly two sites, both with a
 *      HARD-CODED boolean (`== null` → `{ $null: true }`, `!= null` →
 *      `{ $null: false }`), and emits `$exists` nowhere at all. An unresolved
 *      `current_user.*` yields `unresolved-variable` → the policy drops → the
 *      deny sentinel, never a stray comparand.
 *   3. Even bypassing the schema, a raw object predicate throws inside
 *      `sqlPredicateToCel` (`expression.replace is not a function`), and
 *      `getReadFilter`'s catch turns that into `RLS_DENY_FILTER`. A JSON STRING
 *      of a FilterCondition stores fine and then fails to parse as CEL → `null`
 *      → deny. Both roads end fail-closed.
 *
 * The other read-scope producers cannot emit it either: the Layer 0 tenant
 * filter, `plugin-sharing`'s `buildReadFilter` (`{owner: id}` / `$in` / `$or` /
 * `{id:'__deny_all__'}`), the controlled-by-parent filter (`{fk: {$in: […]}}`)
 * and `RLS_DENY_FILTER` contain no `$null` or `$exists` at all.
 *
 * ⚠️ What IS open, and why this gate is still worth having: `getReadScope` is a
 * DOCUMENTED public option on `AnalyticsPluginOptions` (`plugin.ts`), so a host
 * that supplies its own read scope — from JSON config, or from JS where the
 * `FilterCondition` type is not checked — is a live producer with no gate
 * between it and here. #6387 also confirmed the issue's other measurement:
 * `plugin-security` performs no `FilterConditionSchema` / `safeParse` anywhere
 * on this path. So the shape is not reachable from stored metadata TODAY, and
 * nothing structural stops the next producer; refusing it at the compiler is
 * what makes "declared boolean" mean enforced boolean regardless of who writes
 * the scope. Graded on that measurement, not on the issue's opening wording.
 */
/**
 * [#20445] The flags `FieldOperatorsSchema` declares `z.boolean()`: the two
 * null flags and the `$empty` operator. One list for the two gates that read
 * it, {@link assertDefinedComparands} (which skips them) and
 * {@link assertBooleanFlagComparands} (which refuses a non-boolean).
 */
const BOOLEAN_FLAG_OPERATORS = ['$null', '$exists', '$empty'] as const;
type BooleanFlagOperator = (typeof BOOLEAN_FLAG_OPERATORS)[number];

function nonBooleanFlagComparandError(op: string, field: string, path: string): Error {
  return readScopeCompileError(
    `[read-scope-sql] comparand for "${op}" at ${path} is not a boolean — refusing to build read scope ` +
      `(fail-closed). @objectstack/spec FieldOperatorsSchema declares $null, $exists and $empty as ` +
      `z.boolean(), and this compiler once read the $null / $exists comparand by TRUTHINESS instead — so a ` +
      `non-boolean was silently sorted into one of the two declared answers rather than refused. The ` +
      `string "false" is TRUTHY, which is the case that matters: it landed on the side OPPOSITE the ` +
      `false it was written to mean, turning "rows with no ${field}" into "rows that have one" — a ` +
      `read scope that ADMITS the rows the policy excludes. Write the boolean itself (true or false), ` +
      `not a string, a number, null or undefined. The producer to fix is whoever BUILT this read ` +
      `scope — an admin-authored sharing rule / permission set, its CEL lowering, or the in-process ` +
      `code (a getReadScope option) that assembled the FilterCondition — never the caller of this ` +
      `query, who cannot author it. A non-boolean comparand for any of the three is refused rather ` +
      `than coerced, on every driver and on this door alike.`,
  );
}

/**
 * [#6387] Refuse a non-boolean `$null` / `$exists` comparand on ONE field
 * constraint.
 *
 * `hasOwnProperty` rather than `in`, so an inherited key can never trip the
 * gate, and rather than `Object.hasOwn` to match `driver-sql`'s twin
 * (`reduceFilterKey`) line for line. `{ $null: undefined }` DOES count: the key
 * is own and enumerable, and `undefined` is one of the comparands #6387
 * measured a flip on — it lowered to `IS NOT NULL`, which
 * `read-scope-undefined-comparand.test.ts` pinned as "the cell #6125
 * deliberately left alone". This is the ruling that picks it up. Refusing it
 * here rather than in {@link assertDefinedComparands} keeps that gate's claim
 * honest — `undefined` is refused as a value OUTSIDE the declared BOOLEAN
 * DOMAIN, which is a truer diagnosis than "a comparand position is undefined"
 * for a flag that was never a comparand position.
 *
 * ## Why this call site, and not the `$not` pre-pass
 *
 * Same reason {@link assertDefinedComparands} sits here: {@link compileField} is
 * the one road every field constraint travels, because {@link compileNode}
 * `.map()`s every child into its own buffer BEFORE any boolean identity is
 * applied, so no sibling can absorb a malformed one. It runs AFTER the shared
 * lowering's `$not` rewrite (at {@link compileScopedFilterToSql}'s entry) —
 * harmless, and worth stating: that rewrite consults its NULL-polarity table,
 * which reads these two by identity, so a non-boolean is classified before it
 * is refused. The classification is DISCARDED either way (the leaf still
 * reaches `compileField` and still throws), and the rewrite's own synthesised
 * leaves (`{ $null: false }`, `{ $null: true }`) are literal booleans by
 * construction.
 *
 * [#20445] `$empty` is the third flag, and it joins the gate on the day its arm
 * lands rather than after a flip is measured: the spec declares it
 * `z.boolean()` exactly like the other two, and its arm reads `=== true`, so
 * without this gate every non-boolean — the string `"true"` included — would
 * compile to the `$empty: false` arm. The shared comparand faces judge a flag
 * as a literal comparand and admit a string, a number, `null` or a list, so
 * nothing else refuses it.
 */
function assertBooleanFlagComparands(field: string, spec: unknown): void {
  if (!isFilterNode(spec)) return;
  for (const op of BOOLEAN_FLAG_OPERATORS) {
    if (!Object.prototype.hasOwnProperty.call(spec, op)) continue;
    if (typeof spec[op] === 'boolean') continue;
    throw nonBooleanFlagComparandError(op, field, `"${field}".${op}`);
  }
}

/**
 * [#7598] A `{ $field: 'col' }` reference in a comparand position this compiler
 * BOUND instead of refusing — the THIRTEENTH refusing site, and the first one
 * whose shape is executed correctly somewhere else.
 *
 * ## The measured cell, on `origin/main` (`5823d593d`), alias `person`
 *
 * | read scope | compiled to | bind list |
 * |---|---|---|
 * | `{ amount: { $gt: { $field: 'budget' } } }` | `"person"."amount" > ?`  | `[{"$field":"budget"}]` |
 * | `{ amount: { $eq: { $field: 'budget' } } }` | `"person"."amount" = ?`  | `[{"$field":"budget"}]` |
 *
 * The reference OBJECT goes into the bind list verbatim — `applyReadScope`
 * (`native-sql-strategy.ts`) pushes `scopeParams[i]` into the driver's array
 * while it renumbers `?` → `$N`, exactly as #6125 measured for `undefined`. What
 * the driver then does with a plain object is its own business: JSON text on the
 * `toSqlBindValue` drivers, a bare `Undefined binding(s)`-class crash on the ones
 * that refuse to guess. Either way an admin's RLS predicate compared a column
 * against a value no row can hold, silently. In a module whose contract is
 * "a read-scope predicate must never be silently dropped" a predicate that is
 * silently MEANINGLESS is the same defect one step further on — and unlike
 * #6125's cell it is not reliably fail-closed, because the comparison it
 * degrades to depends on the driver rather than on the scope.
 *
 * ## Which positions this gate covers, and why the others keep their wording
 *
 * ONLY the positions that were BOUND: the whole comparand of the six scalar
 * comparison operators ({@link CROSS_FIELD_COMPARISON_OPERATORS}) and the two
 * `$between` endpoints. Everything else a reference can occupy already refused
 * here BEFORE this change, with a diagnosis of its own, and each of those
 * refusals converges with `driver-sql`'s own #5222 refusal arm — so widening
 * this gate over them would restate a rule that is already right in a second
 * wording (#5240, read in the direction that matters: a second sentence for a
 * shape refused either way only sends the operator to the wrong repair):
 *
 *   - the LIKE family → {@link assertRenderableText} ("matches against the TEXT
 *     of a pattern"), and `driver-sql` refuses a reference there too — a
 *     column-side LIKE pattern cannot be metacharacter-escaped portably;
 *   - `$in` / `$nin` members → {@link assertCompilableMembers} ("cannot be bound
 *     as a SQL parameter"), and `driver-sql` refuses those members as well,
 *     because the memory evaluator does not resolve a reference inside a list
 *     either;
 *   - a bare `{ field: { $field: … } }` → `unsupported operator "$field"` from
 *     {@link compileOperator}'s default arm.
 *
 * `$between` is in the covered set even though {@link assertCompilableMembers}
 * would also refuse its endpoints, because this gate runs FIRST and the truer
 * diagnosis wins: "a range bound may not be a field reference on any backend"
 * tells the policy author what to write, where "cannot be bound as a SQL
 * parameter" describes a consequence of the shape rather than the shape. The two
 * covered positions now say DIFFERENT sentences, because the 2026-08-12 ruling
 * made them different conditions — see {@link fieldReferenceComparandMessage}
 * (a rendering boundary on a rule the platform SERVES) versus
 * {@link fieldReferenceBetweenBoundMessage} (a position refused everywhere, and
 * removed from the spec by #7596).
 *
 * ## What reaches this gate after the 2026-08-12 ruling
 *
 * Not `applyReadScope`. `NativeSQLStrategy.canHandle` declines a query whose
 * read scope carries a scalar reference before that method runs, so the scope
 * is served on the engine path instead (module header). What DOES reach it is
 * `ObjectQLStrategy.generateSql` — the `/analytics/sql` echo — plus any external
 * consumer of the `compileScopedFilterToSql` export. The gate is therefore the
 * echo's decline, which is what the ruling asked that face for.
 *
 * ## Envelope: unchanged, deliberately (#5367 ruling 2026-08-06, re-affirmed as
 * #7598 Q2 = A on 2026-08-12)
 *
 * `READ_SCOPE_COMPILE_FAILED` / 500, like the other twelve. The two arguments
 * #5367 gave apply to this shape verbatim rather than by analogy: the producer
 * is an ADMIN-authored sharing rule / permission set and its CEL lowering —
 * `compileCelToFilter` is exactly what emits `{ $field: path }` — so a 4xx would
 * bill the caller for a document they cannot author, and a 4xx echoes the
 * message, which here names the POLICY's field names. #7598 put the question to
 * the maintainer and it was answered A: keep #5367 as it stands, add no new
 * ADR-0112 code for the unsupported-rule class (option C had zero measured pull
 * — #5367 recorded that no consumer reads a code on this path — and a zero-pull
 * vocabulary is recorded, not built), and do not move to 4xx.
 */
function assertNoFieldReferenceComparand(field: string, spec: unknown): void {
  if (!isFilterNode(spec)) return;
  for (const [op, opValue] of Object.entries(spec)) {
    if (CROSS_FIELD_COMPARISON_OPERATORS.has(op) && isFieldReference(opValue)) {
      throw readScopeCompileError(
        `[read-scope-sql] ${fieldReferenceComparandMessage(op, field, opValue.$field)}`,
      );
    }
    if (op !== '$between' || !Array.isArray(opValue)) continue;
    opValue.forEach((member, index) => {
      if (!isFieldReference(member)) return;
      throw readScopeCompileError(
        `[read-scope-sql] ${fieldReferenceBetweenBoundMessage(op, field, member.$field, index)}`,
      );
    });
  }
}

/**
 * [#19975] A LIST in the explicit equality slot — `{ f: { $eq: [...] } }` —
 * refused, never bound.
 *
 * Ruling 乙 on #19757 (2026-09-23) refuses a list in the equality slot, implicit
 * and `$eq` alike, at the shared comparand-shape face (`assertListComparandShapes`,
 * `@objectstack/spec/data`) 「for every driver at once」. This compiler never
 * meets that face: a read scope arrives through `getReadScope`, not through
 * `parseFilterAST` or the engine's lowering seam. So the ruling is pushed down
 * here, the way #6125, #6387 and #7598 pushed theirs.
 *
 * The implicit spelling was already refused ({@link compileField}'s bare-array
 * arm). The `$eq` spelling was compiled to `col = ?` with the WHOLE list bound
 * as one parameter, which hands the meaning of the predicate to whatever the
 * executing engine makes of a list. Measured on the NativeSQL execute path
 * (`applyReadScope` → `executeRawSql`), one scope got four answers: a driver
 * error, zero rows, the rows whose stored text equals the driver's own
 * serialisation of the list (rows the scope never named), and — under `$not` —
 * every row. A read-scope compiler must never bind a list into an equality.
 *
 * ## Reachability, measured before this gate was written
 *
 * No in-repo producer emits the `$eq` spelling. `@objectstack/formula`'s CEL
 * lowering emits `$eq` only around a `{ $field }` reference and lowers
 * `field == <list>` to the implicit spelling, which the bare-array arm refuses;
 * the tenant layer, `plugin-sharing`'s read filter and the controlled-by-parent
 * filter carry no `$eq` at all. What remains is the door #6387 recorded: a
 * host-supplied `getReadScope` (a documented option) and any direct caller of
 * the `compileScopedFilterToSql` export.
 *
 * ## Envelope and wording
 *
 * `READ_SCOPE_COMPILE_FAILED` / 500, like every other site — not the shared
 * face's `INVALID_FILTER` / 400. The #5367 ruling (re-affirmed as #7598 Q2 = A)
 * is why, and it is recorded in the module header: the producer is a policy the
 * caller cannot author, and a 4xx would echo it. The sentence follows this
 * module's own bare-array refusal, so the two spellings of one condition read
 * alike in the operator's log (#5240), and it names `$in`, the list operator an
 * author holding a list was reaching for.
 *
 * ⛔ `$ne` is not judged here: ruling 乙 names equality, and `$ne` with a list is
 * #19886's ruling A, carried on that card. The other scalar operators carrying a
 * list are not this ruling's either.
 */
/**
 * [ADR-0155 D2, D4] The subquery a fixed-read leaf compiles to, from the leaf's
 * own description (`fixedInnerReadOf`): ⛔ no predicate restated by hand, every
 * value bound into `params`, the identifiers through {@link quoteIdent}.
 *
 *  - each `equals` entry as `"column" = ?`, each `memberOf` entry as
 *    `"column" IN (?, …)`, or as one bound value when it is long
 *    ({@link longListSql}), ANDed, in the description's order;
 *  - the blank-id guard, `"column" IS NOT NULL AND "column" <> ''`, so a
 *    negation answers every row the set does not hold. (The one dialect that
 *    stores `''` as NULL, Oracle, is not one this compiler names:
 *    `NativeSQLStrategy` declines a leaf on a dialect it cannot name.)
 *    On PostgreSQL its second half is `NULLIF("column", '') = "column"`, true
 *    for the same rows, as in `driver-sql` (`fixedReadLeafSubquery`, #45995,
 *    whose docblock says why). `<> ''` lets the planner count the ids, and past
 *    what it expects to fit in `work_mem` (about 170,000 shares of one person at
 *    the default) it walks the whole list for every record instead of using a
 *    hash table: the total does not come back (#46333). ⛔ Do not simplify it back:
 *    `fixed-read-leaf-many-shares-46333.test.ts` reads the plan.
 *  - **no tenant scope** (`tenantScope: 'none'`, ADR-0155 ① ruled A). The
 *    outer statement's wall is untouched.
 *
 * One statement, no `EXISTS`, no correlation, no join (ADR-0155 D1).
 */
function fixedReadLeafSubquerySql(leaf: FixedReadLeaf, params: unknown[], opts: ReadScopeCompileOptions): string {
  const read = fixedInnerReadOf(leaf);
  // ADR-0155 ① ruled A: no tenant scope on the inner read. A widened type fails here.
  const tenantScope: 'none' = read.tenantScope;
  void tenantScope;
  const column = quoteIdent(read.column, 'column');
  const predicates: string[] = [];
  for (const [name, value] of Object.entries(read.equals)) predicates.push(`${quoteIdent(name, 'column')} = ${bind(params, value)}`);
  for (const [name, values] of Object.entries(read.memberOf)) {
    const member = quoteIdent(name, 'column');
    predicates.push(longListSql(member, values, false, params, opts) ?? `${member} IN (${values.map((value) => bind(params, value)).join(', ')})`);
  }
  const notBlank = normalizeSqlDialect(opts.dialect) === 'postgres' ? `NULLIF(${column}, '') = ${column}` : `${column} <> ''`;
  predicates.push(`${column} IS NOT NULL`, notBlank);
  return `SELECT ${column} FROM ${quoteIdent(read.table, 'table')} WHERE ${predicates.join(' AND ')}`;
}

function assertNoListInEqualitySlot(field: string, spec: unknown): void {
  if (!isFilterNode(spec) || !Array.isArray(spec.$eq)) return;
  throw readScopeCompileError(
    `[read-scope-sql] array value for "${field}".$eq — an equality compares one value, so a list is refused ` +
      `rather than bound; use { $in: [...] } (fail-closed).`,
  );
}

/**
 * A read-scope leaf on a field the caller DECLARED multi-valued or JSON-stored
 * ({@link ReadScopeCompileOptions.declaredValueShape}, the population
 * {@link membershipMatch} reads) compiles with membership semantics
 * (`$contains` / `$notContains` / `$empty`) or is refused, in this module's one
 * envelope, before anything binds. It never compiles as a plain scalar
 * comparison. The operators are `@objectstack/core`'s
 * `JSON_COLUMN_INCOMPATIBLE_OPERATORS`, the set the `where` door and the SQL
 * driver refuse on such a column; the engine path refuses the same leaf.
 *
 * The same holds for the second JSON-column class, which no declaration names:
 * a single-value media field the storing driver answers
 * `'single-value-media'` for ({@link ReadScopeCompileOptions.jsonColumnFieldClass},
 * the ADR-0104 dual-encoding window). Its column is JSON on that deployment,
 * so a scalar comparison is refused there too, as at the `where` door
 * (`comparisonColumnClass`). A caller that cannot answer is not judged on it.
 *
 * Not refused, because they compare no value: the null comparand of `$eq` /
 * `$ne` (a null test) and an empty `$in` (the ruled constant; an empty `$nin`
 * keeps its own refusal at its arm). A host that names no declaration is not
 * judged, as at {@link membershipMatch}.
 */
function assertNoScalarComparisonOnJsonStoredField(
  op: string,
  val: unknown,
  field: string,
  opts: ReadScopeCompileOptions,
): void {
  if (!JSON_COLUMN_INCOMPATIBLE_OPERATORS.has(op)) return;
  if ((op === '$eq' || op === '$ne') && val === null) return;
  if ((op === '$in' || op === '$nin') && Array.isArray(val) && val.length === 0) return;
  if (isJsonStoredShape(opts.declaredValueShape?.(field))) {
    throw readScopeCompileError(
      `[read-scope-sql] "${op}" on "${field}" compares a scalar against a field declared multi-valued or ` +
        `JSON-stored — a read scope on such a field is a membership test ($contains / $notContains / $empty), ` +
        `so it is refused rather than compiled as a scalar comparison (fail-closed). The producer to fix is ` +
        `whoever BUILT this read scope — never the caller of this query.`,
    );
  }
  if (storedJsonColumnClassOf(field, opts) === 'single-value-media') {
    throw readScopeCompileError(
      `[read-scope-sql] "${op}" on "${field}" compares a scalar against a single-value media field this ` +
        `deployment still stores as JSON (the ADR-0104 dual-encoding window) — it is refused rather than ` +
        `compiled as a scalar comparison (fail-closed) until the media column moves. The producer to fix is ` +
        `whoever BUILT this read scope — never the caller of this query.`,
    );
  }
}

/**
 * The storing driver's JSON-column class for `field`
 * ({@link ReadScopeCompileOptions.jsonColumnFieldClass}), or `undefined` when
 * the caller wired no answer or the answer throws: "cannot answer, do not
 * block", as at the `where` door's `storedJsonColumnClass`.
 */
function storedJsonColumnClassOf(field: string, opts: ReadScopeCompileOptions): unknown {
  if (typeof opts.jsonColumnFieldClass !== 'function') return undefined;
  try {
    return opts.jsonColumnFieldClass(field);
  } catch {
    return undefined;
  }
}

function compileOperator(
  col: string,
  op: string,
  val: unknown,
  field: string,
  params: unknown[],
  opts: ReadScopeCompileOptions,
): string {
  // [#21505] The value comparisons below compare in the column's STORAGE form:
  // each comparand through {@link bindComparand}, the column through
  // {@link comparisonColumn} — the driver's pair, identity when the caller
  // passes none. The null tests and the text arms read the column as stored.
  // [#43343] …and both sides are cast where {@link scopeComparisonSide} says so.
  const side = scopeComparisonSide(field, Array.isArray(val) ? val : [val], opts);
  const vcol = (): string => side(comparisonColumn(col, field, opts));
  const vbind = (v: unknown): string => side(bindComparand(params, field, v, opts));
  // [ADR-0172 D3] A long list as one bound value. A list whose sides are cast keeps its form.
  const longList = (negated: boolean): string | undefined => {
    if (!Array.isArray(val) || side(col) !== col) return undefined;
    const members = val.map((v) => comparandInStorageForm(field, v, opts));
    return longListSql(vcol(), members, negated, params, opts);
  };
  assertNoScalarComparisonOnJsonStoredField(op, val, field, opts);
  switch (op) {
    // [#19975] `val` is never a list here: {@link assertNoListInEqualitySlot}
    // refused one at {@link compileField}, before this emitter runs.
    case '$eq': return val === null ? `${col} IS NULL` : `${vcol()} = ${vbind(val)}`;
    // [#5298] `$ne: null` is `IS NOT NULL` — already total, and "has any
    // value" is false for a row that has none. A `$ne` of a value arrives
    // inside the NULL escape the shared lowering wrote around it (see the
    // module header), so the comparison compiles as written here.
    case '$ne': return val === null ? `${col} IS NOT NULL` : `${vcol()} <> ${vbind(val)}`;
    case '$gt': return `${vcol()} > ${vbind(val)}`;
    case '$gte': return `${vcol()} >= ${vbind(val)}`;
    case '$lt': return `${vcol()} < ${vbind(val)}`;
    case '$lte': return `${vcol()} <= ${vbind(val)}`;
    case '$in': {
      // [ADR-0155 D2] The fixed-read leaf: its subquery. The entry's walk
      // already refused every leaf this arm does not compile.
      if (isFixedReadLeaf(val, READ_SCOPE_FIXED_READ_LEAF_BRANDS)) return `${col} IN (${fixedReadLeafSubquerySql(val, params, opts)})`;
      if (!Array.isArray(val)) throw readScopeCompileError(`[read-scope-sql] $in for "${field}" needs an array (fail-closed).`);
      if (val.length === 0) return FALSE_CLAUSE; // IN () matches nothing — safe
      assertCompilableMembers(op, field, val);
      return longList(false) ?? `${vcol()} IN (${val.map(vbind).join(', ')})`;
    }
    case '$nin': {
      if (!Array.isArray(val)) throw readScopeCompileError(`[read-scope-sql] $nin for "${field}" needs an array (fail-closed).`);
      // [#13571] An EMPTIED exclusion is refused, not folded. Its faithful
      // reduction is constant TRUE ("NOT IN () excludes nothing"), which on
      // this lowering VACATES the whole read scope — every row admitted, no
      // `$not` needed. Deliberately ASYMMETRIC with `$in: []` → FALSE_CLAUSE
      // two arms above: that fold is a ruled #5322/#5243 identity, narrowing at
      // its own arm, and a live RLS composite depends on it. Read the module
      // header's #13571 section before "harmonising" the two arms.
      if (val.length === 0) throw readScopeCompileError(`[read-scope-sql] $nin for "${field}" is empty — an empty exclusion excludes nothing and would compile the read scope to constant TRUE (fail-closed).`);
      assertCompilableMembers(op, field, val);
      // [#5298] "Not among this list" holds vacuously for a value that is not
      // there: the shared lowering's NULL escape around this leaf says so.
      return longList(true) ?? `${vcol()} NOT IN (${val.map(vbind).join(', ')})`;
    }
    case '$between': {
      if (!Array.isArray(val) || val.length !== 2) throw readScopeCompileError(`[read-scope-sql] $between for "${field}" needs [min,max] (fail-closed).`);
      assertCompilableMembers(op, field, val);
      return `${vcol()} BETWEEN ${vbind(val[0])} AND ${vbind(val[1])}`;
    }
    // [#5567] The comparand is a LITERAL, so it is escaped and the escape
    // character is bound with it. See {@link textMatch}.
    // [#5234] …and it must be a value `String()` can render, which is asserted
    // BEFORE a pattern is built from it — see {@link assertRenderableText}.
    // [#14079] Every text arm asks {@link textOverNonTextColumn} AFTER its
    // comparand gate and BEFORE it binds: a comparand the contract refuses is
    // still refused, and a column whose stored value is never text gets the
    // contract's constant instead of a match over a number.
    // [#15684] …and the four case-EXACT arms take their construct from the
    // DIALECT ({@link textMatch}): a plain `LIKE` folds ASCII case on SQLite,
    // so this scope ADMITTED rows the policy excludes — over-reach (#3948).
    // [#20987] …and on a column declared multi-valued or JSON-stored the
    // operator is MEMBERSHIP, not a substring of the stored JSON text — see
    // {@link membershipMatch}.
    case '$contains':
      assertRenderableText(op, field, val);
      return textOverNonTextColumn(op, field, opts)
        ?? membershipMatch(col, op, val, field, params, opts)
        ?? textMatch(col, 'contains', val, false, params, opts);
    /**
     * [#6520] `$icontains` on the READ-SCOPE lowering — the one compiler in this
     * package where a wrong answer is an ADR-0021 scope over-reach rather than a
     * loose chart filter, which is why the fold is the spec's ruled one and not
     * `LOWER()`.
     *
     * `assertRenderableText` first, exactly as its case-exact twin above: the
     * comparand has to be something `String()` renders faithfully before a
     * pattern is built from it (#5234).
     *
     * The fold wraps BOTH the column and the bound pattern. Folding one side
     * only would compare a folded needle against a raw column — matching just
     * the rows already lower-case — and on a read scope that is a row set the
     * policy author never wrote, in the narrowing direction here but in the
     * WIDENING direction under a `$not`.
     *
     * [#15780] …and WHICH fold is the DIALECT's answer, exactly as the keyword
     * is for the case-exact arms. This line used to spell its own binds and
     * emit `translate()` unconditionally, on the reasoning that a
     * case-INSENSITIVE operator never wants the per-dialect case-EXACT
     * construct. The first half of that was right and the second half hid the
     * defect: `translate()` is Postgres/Oracle, so on a SQLite datasource this
     * read scope compiled to a statement the engine could not PARSE — an RLS
     * policy that cannot be evaluated at all. It goes through
     * {@link textMatch} now with `fold` set, which keeps `translate()` on
     * Postgres, emits `lower(col) GLOB lower(?)` on SQLite, the nested-
     * `REPLACE` binary fold on MySQL and — [#16028] — the same `REPLACE` chain
     * without the cast on the `unknown` residue, because a datasource whose
     * dialect nothing answered can BE SQLite and `translate()` failed to parse
     * there just as loudly through this compiler as through the other two. The
     * `ESCAPE`
     * binding is still never folded — the construct table owns that, and the
     * SQLite arm has no `ESCAPE` clause to bind at all.
     */
    case '$icontains':
      assertRenderableText(op, field, val);
      // [#20068] …then the two REJECTION rows `FILTER_TEXT_CASES` declares for
      // this operator, before the non-text constant and before any bind. See
      // {@link assertIcontainsComparandNotRefused}.
      assertIcontainsComparandNotRefused(op, field, val);
      return textOverNonTextColumn(op, field, opts)
        ?? textMatch(col, 'contains', val, false, params, opts, true);
    // [#5298] `NOT LIKE` is UNKNOWN for a NULL column, and "does not contain"
    // is true of a value that is not there: the shared lowering's NULL escape
    // around this leaf says so, for the text test and — [#20987] — for the
    // negated MEMBERSHIP test on a column declared multi-valued or JSON-stored
    // alike, `driver-sql`'s NULL rule.
    case '$notContains':
      assertRenderableText(op, field, val);
      return textOverNonTextColumn(op, field, opts)
        ?? membershipMatch(col, op, val, field, params, opts)
        ?? textMatch(col, 'contains', val, true, params, opts);
    case '$startsWith':
      assertRenderableText(op, field, val);
      return textOverNonTextColumn(op, field, opts) ?? textMatch(col, 'starts', val, false, params, opts);
    case '$endsWith':
      assertRenderableText(op, field, val);
      return textOverNonTextColumn(op, field, opts) ?? textMatch(col, 'ends', val, false, params, opts);
    // [#6387] `val` is a boolean here — {@link assertBooleanFlagComparands}
    // refused anything else at {@link compileField}, before this emitter runs.
    // So `=== true` is an exhaustive TWO-WAY choice over the declared domain,
    // not the "anything truthy is IS NULL" rule it used to be. That old rule is
    // what put the STRING `"false"` on the side opposite the `false` it was
    // written to mean; the identity spelling cannot, and it is the spelling
    // the shared lowering's NULL-polarity table reads (#5146 / #5298).
    case '$null': return val === true ? `${col} IS NULL` : `${col} IS NOT NULL`;
    case '$exists': return val === true ? `${col} IS NOT NULL` : `${col} IS NULL`;
    // [#20445] `val` is a boolean here too — the same gate refused anything
    // else — so `=== true` is the whole choice between the arm and its
    // complement. See {@link compileEmptyOperator}.
    case '$empty': return compileEmptyOperator(col, val === true, field, params, opts);
    // ⚠️ [#20445] An operator outside this arm list stays a SERVER fault,
    // `READ_SCOPE_COMPILE_FAILED` / 500 with the message withheld, and NOT the
    // `where` door's `INVALID_FILTER` / 400. The scope was not written by the
    // caller of this query: both callers of this compiler hand it
    // `ctx.getReadScope(object)`, which the plugin answers from the security
    // service's compiled sharing rules / permission sets or from the host's
    // own `getReadScope` option. A 400 would tell that caller to repair a
    // request that was never the problem and would relay the policy's
    // operator and field to them — the two defects the #5367 ruling (the
    // module header's "Every refusal here is a SERVER fault" section,
    // re-affirmed as #7598 Q2 = A) closed.
    default:
      throw readScopeCompileError(`[read-scope-sql] unsupported operator "${op}" on "${field}" (fail-closed).`);
  }
}

/**
 * [#20445] The `$empty` arm: the field's DECLARED row of the ruled per-type
 * table, from the spec's one expansion, compiled by `empty-operator-sql.ts`.
 *
 * The declaration comes from the caller ({@link ReadScopeCompileOptions.declaredValueShape});
 * this compiler calls `expandEmptyOperator` on it and keeps no table of its
 * own. Two refusals, both in this module's one envelope and both before
 * anything binds, so `params` stays aligned:
 *
 * - the caller cannot name the field's declaration. The row decides what the
 *   SQL compares (`''` is a type error against a numeric column on Postgres,
 *   and an empty list is only recognisable as JSON), so there is no reading to
 *   fall back to;
 * - the field is list-valued and the dialect is `'unknown'`, where no JSON
 *   test parses on every engine.
 */
function compileEmptyOperator(
  col: string,
  empty: boolean,
  field: string,
  params: unknown[],
  opts: ReadScopeCompileOptions,
): string {
  const shape = opts.declaredValueShape?.(field);
  if (!shape) {
    throw readScopeCompileError(
      `[read-scope-sql] "$empty" on "${field}" needs the field's declared type, and this host could not ` +
        `name it (no field metadata wired, or no such field on the object) — refusing to build read scope ` +
        `(fail-closed). What counts as empty depends on the declaration: null or '' for a text-like ` +
        `field, null or [] for a multi-value field, null only for every other type. The producer to fix ` +
        `is whoever BUILT this read scope, or the host's field metadata — never the caller of this query.`,
    );
  }
  const dialect = normalizeSqlDialect(opts.dialect);
  const sql = emptyOperatorPredicateSql({
    dialect,
    column: col,
    expansion: expandEmptyOperator(shape),
    empty,
    bind: (v) => bind(params, v),
  });
  if (sql === null) {
    throw readScopeCompileError(
      `[read-scope-sql] "$empty" on "${field}" is a multi-value field, whose empty list is tested with a ` +
        `JSON function that differs per SQL dialect, and ` +
        `${noJsonFunctionReason(dialect, 'the dialect of this datasource is not known')} — ` +
        `refusing to build read scope (fail-closed) rather than guessing the construct.`,
    );
  }
  return sql;
}
