// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Filter Normalization for the Analytics Layer
 *
 * The analytics endpoint accepts filters via the canonical `where`
 * field per the unified Query DSL (`spec/data/query.zod.ts`):
 *
 *   - MongoDB-style FilterCondition: `{ field: value }` /
 *     `{ field: { $op: value } }` / `{ $and: [...] }` — defined in
 *     `spec/data/filter.zod.ts` and used by `find()`, dashboard
 *     widget `filter`, RLS, etc.
 *
 * `normalizeAnalyticsFilters` flattens the FilterCondition tree into
 * the internal array form used by the SQL/Mongo pipeline strategies.
 * Strategies stay simple — they only need to know one shape — and the
 * spec is honoured: dashboard metadata is authored once in the
 * canonical MongoDB form and the server normalizes at the boundary.
 *
 * # Coverage — a dropped predicate WIDENS the query, so nothing is dropped
 *
 * Failing to map an operator is not "not supporting" it: the predicate simply
 * disappears, the compiled SQL stays valid, and the query returns rows the
 * author excluded. It reads as a chart drawn over the whole dataset (#3650's
 * symptom) and is invisible to any test that asserts the emitted SQL string.
 * `$between`, `$startsWith`, `$endsWith` and `$null` each sat broken that way
 * (#4128), so what this maps is now a complete capability claim over
 * `filter.zod.ts`'s authorable vocabulary:
 *
 *   - mapped 1:1 — `$eq` `$ne` `$gt` `$gte` `$lt` `$lte` `$in` `$nin`
 *     `$contains` `$notContains` `$startsWith` `$endsWith`;
 *   - value-DEPENDENT, so resolved explicitly rather than through the map —
 *     `$null` and `$exists`, whose meaning flips with their boolean;
 *   - lowered — `$between`, which becomes its two bounds; the calendar-day
 *     whole-day rule on its maximum is the shared lowering's (see the note at
 *     the `$between` arm of {@link fieldLeaves});
 *   - structural — `$and` / `$or` / `$not`, carried as tree nodes;
 *   - anything else THROWS. An operator outside the vocabulary is a caller
 *     error, and a loud one beats a silently widened read — the call
 *     driver-memory made for the same shape in #3948.
 *
 * `$or` / `$not` were the last of that family, and they were dropped for a
 * structural reason rather than an oversight: this module produced a flat
 * ARRAY, which cannot carry a disjunction. So an author's `{$or: […]}`
 * vanished from the WHERE clause and the widget drew every row. The output is
 * now a {@link NormalizedFilterNode} tree, and each strategy compiles it the
 * way its own backend expresses a disjunction.
 *
 * # `null` is TRUE, and TRUE is a VALUE — not "nothing happened" (#5325)
 *
 * {@link buildNode} returns `null` for a condition that constrains nothing
 * (`{}`, an all-`{}` `$and`). That `null` is the boolean constant TRUE, and the
 * two places a compiler forgets it are exactly where this one used to be wrong —
 * the same two squares `read-scope-sql.ts` was wrong on (#5297), because this
 * module was written from it:
 *
 *   - TRUE is the AND identity, so dropping it from a `$and` is right — but it
 *     ABSORBS a `$or`: one TRUE disjunct makes the whole disjunction TRUE.
 *     Filtering it out (`{$or: [{}, {a: 1}]}` → `a = 1`) silently NARROWED a
 *     widget's filter to its surviving branches.
 *   - `NOT TRUE ≡ FALSE`, so `{$not: {}}` is the zero-row predicate. Producing
 *     `null` for it meant no `WHERE` was emitted at all and the widget charted
 *     the ENTIRE dataset — the #3650 / #4128 silent-widening class again.
 *
 * FALSE therefore has a spelling of its own ({@link NormalizedFilterNode}'s
 * `const` kind) instead of being representable only as silence. Every compiler
 * of this tree implements it: `native-sql-strategy.compileFilterNode`,
 * `objectql-strategy.filterNodeToCondition` and its display-SQL twin
 * `renderFilterNodeSql`.
 *
 * The EMPTY combinators complete the same boolean algebra (#5322 ruling):
 * `{$and: []}` is TRUE and `{$or: []}` is FALSE — this module used to refuse
 * both fail-closed while the five `FILTER_LOGIC_CASES` backends reduced them;
 * see the note inside {@link buildNode}'s combinator branch for the history
 * and the reasoning the ruling adopted.
 *
 * # `$not` and the negative-polarity operators are NULL-safe (#5146, #5298)
 *
 * SQL is three-valued and a `WHERE` keeps only TRUE, so a bare `NOT (col = ?)`
 * or `col <> ?` drops every row whose `col` is NULL, while `driver-memory`,
 * `formula` and `driver-sql` return those rows. #5146 ruled the JS answer
 * canonical for `$not`; #5298 ruled it for `$ne` / `$nin` / `$notContains`.
 *
 * [ADR-0053 D-D1, amended — #5930 step 4] The ONE source of both rules is the
 * shared lowering, `lowerFilterCondition` (`@objectstack/spec/data`, its rule
 * 3), which {@link normalizeAnalyticsFilterTree} runs before {@link buildNode}
 * reads the condition. It lays each guard on as STRUCTURE: a `{ col: { $null:
 * false } }` conjunct beside a leaf of a `$not` operand that no missing value
 * satisfies, and the escape `{ $or: [{ col: { $null: true } }, { col: spec }] }`
 * around a leaf that a missing value does satisfy. As structure, the guard
 * survives `filterNodeToCondition` handing the tree to the ObjectQL engine, and
 * every compiler of the tree reads one predicate. This module kept its own copy
 * of both rules (a `$not`-operand rewrite and a per-leaf wrap, with their
 * polarity tables) until this face's deletion card. It restates neither now, so
 * a ruling on what a missing value satisfies is made in one place.
 *
 * # A `null` COMPARAND is a null predicate, not a value (#5332)
 *
 * `{stage: null}` compiled to `IS NULL` while `{stage: {$eq: null}}` compiled to
 * `stage = ''` — one meaning, two answers, inside this one file. The cause was
 * that the `$eq` / `$ne` pair fell through to {@link MONGO_TO_CUBE_OP} like any
 * other comparison and `stringifyForCube(null)` handed it the empty STRING, so a
 * "stage is empty" widget compared a real value against columns that are NULL
 * and charted zero rows — silently, with nothing for the author to read. On a
 * text column the `$ne` direction was worse than empty: `''` is a value rows
 * genuinely store, so "stage is not empty" EXCLUDED exactly the rows it was asked
 * to keep.
 *
 * The pair is not merely similar to `{$null: true|false}` — `driver-mongodb`
 * TRANSLATES `$null` into it — so {@link fieldLeaves} now emits the same
 * `notSet` / `set` leaves for all three spellings. The #5146 guard table moved
 * in the same commit (it is the shared lowering's now, which reads a `null`
 * comparand of `$eq` / `$ne` as already total); a guard that still described the
 * old emitter would have negated an always-false conjunction and answered
 * `{$not: {stage: {$eq: null}}}` with every row.
 *
 * # A comparand keeps its own TYPE — there is no round trip any more (#5526)
 *
 * A leaf's `values` used to be `string[]`, so every comparand was encoded to a
 * string on the way in (`stringifyForCube`) and GUESSED back into a type on the
 * way out (`recoverNumber`, behind `coerceFilterValueForSql` /
 * `coerceFilterValueForObjectQL`). An encoding whose alphabet is "all strings"
 * and whose decoder is "does this string look like a number/boolean/null" has no
 * escape, so author strings COLLIDED with the tokens the encoder wrote for other
 * types. Measured on `main` (#5526's table), for `{code: {$eq: v}}`:
 *
 *   | author's `v` | bound (SQL)    | bound (engine) |
 *   |---|---|---|
 *   | `'007'`  | `7` (#5528: fixed)  | `7` (#5528: fixed)  |
 *   | `'1.50'` | `1.5` (#5528: fixed)| `1.5` (#5528: fixed)|
 *   | `'null'` | real `NULL`         | real `null`         |
 *   | `'true'` | `1`                 | `true`              |
 *
 * Every row of that table is one defect: a TEXT column storing the author's
 * spelling stops matching. `'007'` on SQLite compares an integer against a TEXT
 * column and is never equal; on Postgres `text = integer` is a type error. The
 * `'null'` row is worse than empty — a comparison against real NULL is UNKNOWN
 * for every row, so the widget can never draw anything. Zero-padded strings,
 * `'true'`/`'false'` as enum-ish codes and `'null'` as a literal label are all
 * ordinary business shapes (order numbers, SKUs, postcodes, dialling codes).
 *
 * #5528 narrowed the number half of the decoder (canonical spelling only) as a
 * STOPGAP and said so; this is the ruled fix. `values` is now `unknown[]`: the
 * comparand the author wrote travels through the tree untouched, and no
 * stringification happens at all except where a boundary genuinely demands it:
 *
 *   - {@link toSqlBindValue} — the ONLY survivor, and it is one-way (a value →
 *     its SQL bind form), never a decoder. It exists because a SQL driver cannot
 *     bind every JS type: better-sqlite3 refuses a `boolean`, a `Date` and a
 *     plain object. Nothing about it inspects a string.
 *   - the LIKE family, whose comparand `filter.zod.ts` declares a `string`
 *     (`$contains: z.string()`), so `like-pattern.ts` stringifies at the emitter
 *     — the same `String(value)` `driver-sql`'s `applyLike` applies, which is
 *     what keeps one `$contains` meaning one thing on both faces.
 *
 * The ObjectQL path needs NO conversion at all now: the engine compares against
 * the stored runtime type, and the value it receives is the author's own.
 *
 * Two shapes changed reading as a consequence, both toward fail-closed and both
 * pinned in `filter-value-type-fidelity.test.ts`:
 *
 *   - `{name: {$contains: null}}` compiled to `LIKE '%%'` — matching EVERY
 *     non-NULL row — because `stringifyForCube(null)` was `''`. It is now
 *     `LIKE '%null%'`, which is what `driver-sql` has always compiled it to.
 *   - `{amount: {$gt: null}}` compiled to `amount > ''`, a real comparison
 *     against the empty string. It then bound NULL, so the predicate was UNKNOWN
 *     and the widget drew nothing — the honest answer for an unordered
 *     comparand, and the one `driver-memory` / `formula` gave. (#5332 named this
 *     comparand position as covered by no ruling and left the `''` placeholder
 *     alone; deleting the encoder decided it by construction.) [#20010] The
 *     position has a ruling now (2026-09-01, #14080) and it is a refusal, at the
 *     shared comparand-shape face this door runs — see the #20010 section below.
 *
 * # A `where` ARRAY is lowered here, not dropped (#5334)
 *
 * `FilterArray` — `['stage', '=', 'won']`, `['and', […], […]]`, `[[…], […]]` —
 * is INPUT-ONLY authoring sugar (`spec/data/filter.zod.ts`, #5285), and #5158's
 * ruling C says every door into the runtime LOWERS it through the one
 * `parseFilterAST` sink before anything downstream sees a filter. #5329 closed
 * the engine's six entry points that way and deleted the four drivers' array
 * dialects. Analytics is the FIFTH door: it compiles `where` itself — to SQL
 * (`NativeSQLStrategy`) or to a `FilterCondition` for the engine
 * (`ObjectQLStrategy`) — so nothing upstream lowers for it.
 *
 * Until #5334 this function answered an array with `return null`: the WHOLE
 * `where` disappeared, no error, no trace, and the widget charted the entire
 * dataset — the #3650 / #4128 silent-widening class again, reached through the
 * array spelling. {@link normalizeAnalyticsFilterTree} now gives the same three
 * answers the engine door gives, so one query means one thing on every path.
 *
 * # Every refusal here is a 400, and SAYS so (#5352)
 *
 * All of the above only helps the author if the refusal REACHES them. Each
 * refusal in this module is a caller-shaped mistake — a misspelled operator, a
 * `$between` with one bound, a `{}` where an operator belongs — and ADR-0112's
 * rule is that such an error carries its own machine-readable semantics
 * (`code` + `status`) rather than leaving each consumer to guess from the
 * message text. Until #5352 only the #5334 array refusals did; the other seven
 * were bare `throw new Error(…)`, so `/analytics/dataset/query` had nothing to
 * read and answered `500 ANALYTICS_QUERY_FAILED` — "the platform is broken" for
 * what is a typo in a widget's filter, counted as a 5xx by ops alerting. The
 * same mistake on `find()` has answered `400 INVALID_FILTER` since #3948.
 *
 * So {@link invalidFilterError} is now the ONLY way this module refuses, and
 * `rest-server.ts`'s analytics catch reads that envelope before anything else.
 * #5352 changed the SHAPE of these errors and nothing about WHICH inputs are
 * refused — the refusal set is pinned input-by-input in
 * `filter-refusal-envelope.test.ts` precisely so that stays true.
 *
 * # An `undefined` COMPARAND is refused, not read seven different ways (#6386)
 *
 * #6050 ruled on 2026-08-07 (ruling B) that `undefined` sitting where a
 * comparand belongs is REFUSED, and landed that on `driver-sql` / `driver-turso`.
 * #6125 pushed it to this package's OTHER door, `read-scope-sql.ts` (PR #6390).
 * This door — the `where` the CALLER writes — had never been named by any of
 * those rulings, and it read the one shape seven ways. Measured on `origin/main`
 * (`5faa23ca3`) by calling `normalizeAnalyticsFilterTree({ where })` directly:
 *
 *   | `where`                       | normalized to                        | reading |
 *   |---|---|---|
 *   | `{d: undefined}`              | `null`                               | the WHOLE where dropped — the query ran with NO filter |
 *   | `{stage:'won', d: undefined}` | `stage equals 'won'`                 | the `d` conjunct vanished in silence |
 *   | `{$not: {d: undefined}}`      | `NOT (d set)`, i.e. `d IS NULL`      | a predicate the author never wrote |
 *   | `{d: {$eq: undefined}}`       | `d equals [null]`                    | a value comparison, NOT `$eq: null`'s `notSet` |
 *   | `{d: {$gt: undefined}}`       | `d gt [null]`                        | ditto |
 *   | `{d: {$in: [undefined]}}`     | `d in [null]`                        | ditto |
 *   | `{d: {$ne: undefined}}`       | `d notSet OR d notEquals [null]`     | ditto |
 *
 * The first three are the whole argument. They WIDEN — which is the failure mode
 * the note at {@link MONGO_TO_CUBE_OP}'s miss branch has forbidden in this very
 * function since #4128 ("NEVER drop: a missing predicate does not narrow the
 * query, it WIDENS it … That failure mode is #3650's"). `buildNode`'s first line
 * was `if (raw === undefined) continue;`: the module did, at its entry, the exact
 * thing its own body refuses to do a few dozen lines further down.
 *
 * Row three is the strangest and is worth stating separately, because it is not
 * "one conjunct fewer": the #5146 rewrite splits the leaf into `{d: {$null:
 * false}} AND {d: undefined}`, the entry gate dropped the second half, and the
 * surviving guard was then negated — so a predicate GREW OUT of a discarded leaf.
 *
 * ⚠️ The direction is silently WRONG RESULTS, not a permission bypass. Read
 * scope is compiled by the other door (`read-scope-sql.ts` → `applyReadScope`)
 * and never passes through here, so a caller still saw only rows it was entitled
 * to — just more of them than it asked for. What was lost is the ANSWER: an
 * analytics figure, a report total, an aggregate, wrong with nothing to read.
 *
 * The refusal is {@link undefinedComparandError}, in this module's existing
 * envelope (`INVALID_FILTER` / 400) — the opposite attribution from
 * `read-scope-sql`'s 500, and deliberately so: that door compiles a platform
 * artifact, this one receives what the CALLER wrote. [#20035] In every
 * position the shared comparand-TYPE face judges, that face now refuses the
 * `undefined` first, in the same envelope and in its own sentence (see the
 * #20035 section below); this gate answers the positions it does not judge.
 *
 * ⛔ `null` does not move, and that is the way this change could do harm: the two
 * live one `===` apart in every polarity table here. `{d: null}`, `{$eq: null}`,
 * `{$ne: null}`, `{$null: …}`, `{$exists: …}` and `$contains: null`'s `%null%`
 * (#5526) keep their exact lowering, pinned as a control group in
 * `filter-normalizer-undefined-comparand.test.ts`.
 *
 * # A field wrapper cannot MIX $-operators with non-$ members (#6444)
 *
 * The value-independent sibling of the #6386 defect, in the same function, ruled
 * Option A (refuse) by the maintainer on 2026-08-08. A field constraint object
 * that carries `$`-operator keys AND non-`$` keys at once used to compile its
 * operators and silently DROP every non-`$` sibling — `fieldLeaves`'s
 * `if (opKeys.length > 0) { …; return out; }` arm never looked at them, and the
 * nested-relation flatten sits after that early return. Measured on
 * `origin/main` (`1a53a0253`):
 *
 *   | `where`                            | normalized to                    | reading |
 *   |---|---|---|
 *   | `{d: {$eq: 1, nested: 'x'}}`       | `d equals [1]`                   | the `nested` conjunct vanished in silence |
 *   | `{amount: {gte: 10, $lte: 20}}`    | `amount lte 20`                  | the missing-`$` typo: the LOWER BOUND silently gone |
 *   | `{$not: {d: {$null: true, nested: 'x'}}}` | `NOT(d set AND d notSet)` | a contradiction that negates to TRUE — EVERY row |
 *
 * Row two is the likeliest producer — a dropped `$` is a canonical agent typo —
 * and row three is the strangest: the #5146 guard was computed while the sibling
 * still existed (`requireValue`), the sibling then vanished inside
 * `fieldLeaves`, and the surviving conjunction was contradictory, so the
 * negation widened to the whole dataset. All three WIDEN — the #3650 failure
 * mode the note at {@link MONGO_TO_CUBE_OP}'s miss branch forbids in this very
 * function.
 *
 * The refusal is {@link mixedFieldWrapperError} via
 * {@link assertUnmixedFieldWrapper}, in this module's one envelope
 * (`INVALID_FILTER` / 400, #5352). The message must do one thing more than the
 * module's other refusals: the shape has TWO legitimate repairs answering two
 * intents this module cannot tell apart — an operator missing its `$`
 * (`gte` → `$gte`) and a nested-relation member that needs a wrapper of its own
 * — so the message names the offending key(s) and shows BOTH rewrites (ruling
 * requirement, #6444).
 *
 * Option B — flattening the non-`$` siblings as nested paths next to the
 * operators — was REJECTED by the same ruling: it would compile the likely-real
 * cause (a dropped `$`) into a predicate on a non-existent member `amount.gte`,
 * turning a diagnosable mistake into a harder one.
 *
 * ⛔ What does not move: a wrapper that is ALL non-`$` keys is a nested-relation
 * condition (since #20887 carried as written for the engine to answer, where it
 * used to flatten to the dotted member `d.nested`); a wrapper that is ALL
 * `$`-operators compiles exactly as before; `$null` / `$exists` flag semantics
 * (#5526 / #5332 / #5347) and {@link comparand} are untouched. The sibling door
 * `read-scope-sql.ts` already fails closed on this exact shape
 * (`compileField`'s non-`$`-key check) and is not touched — this change makes
 * the two doors give one answer.
 *
 * # A LIST in the equality slot is refused, never read as `IN` (#19888)
 *
 * Ruling 乙 on #19757 refuses a list in the equality slot — `{ f: [...] }` and
 * `{ f: { $eq: [...] } }` — at the shared comparand-shape face, for every
 * driver at once. This door reached that face only for the `FilterArray`
 * spelling (inside `parseFilterAST`); the object spelling read `{ f: [...] }`
 * as `f IN (...)`, `{ f: [] }` as the FALSE constant, `{ f: { $eq: [a, b] } }`
 * as `f = a` with `b` dropped, and `{ f: { $eq: [] } }` as no predicate at all.
 * {@link assertNoListInEqualitySlot} now hands each such list to the face in
 * {@link lowerAnalyticsWhere}, so both spellings get the face's own
 * `INVALID_FILTER` / 400 and its `$in` prescription. The remedy is
 * `{ f: { $in: [...] } }` for "one of these values". `$ne` with a list is not
 * this ruling's.
 *
 * # The same face's OTHER arms reach the object spelling too (#20010)
 *
 * The same face carries the null and blank carve-outs ruled onto it — a `null`
 * `$in` / `$nin` member and a `null` `$between` endpoint (2026-08-31), a `null`
 * ordering comparand (2026-09-01), a blank `$between` endpoint (2026-09-20) —
 * and its original rule, that `$in` / `$nin` / `$between` receive a list at
 * all. The `FilterArray` spelling met every one of them inside
 * `parseFilterAST`; the object spelling met none, so `{ s: { $in: ['won', null] } }`
 * compiled to `s IN ('won', NULL)` and `{ s: { $in: 'won' } }` was laundered to
 * a one-member list, while the array spelling of each was refused
 * `INVALID_FILTER` / 400. {@link assertWhereComparandShapes} now hands every
 * field entry to the face after the #19888 equality pass, so both spellings
 * get the face's own refusal byte for byte, on every face of this door and on
 * the draft preview. [#20035] The comparand-TYPE face now runs right after
 * it — the next section.
 *
 * # …and so does the shared comparand-TYPE face (#20035)
 *
 * The maintainer's ruling on #7872 (2026-08-12) puts the accepted comparand
 * types — `string | number | bigint | boolean | null | Date` — on the shared
 * type face, `normalizeFilterComparandTypes`, which 「refuses everything else
 * loudly at the compile face」 and narrows a `bigint` within 2^53 to its
 * number. `parseFilterAST` runs it on the `FilterArray` spelling and the
 * engine seam on every object-form `where`; the object spelling of this door
 * never met it, so a plain object under `$ne` bound as JSON text and served
 * every row while the other spelling was refused 400. {@link normalizeWhereComparands}
 * now runs it after the shape face and before any node is built, in
 * `parseFilterAST`'s order, and the condition this door lowers is the face's
 * RETURN value. Refusals this door gave in its own words for a position the
 * type face judges (#6386's `undefined`, #5234's unbindable member and
 * LIKE-family comparand) now read in the face's words; the positions it does
 * not judge keep theirs. Binary is reconciled to the face's refusal rather
 * than kept as a declared local extra — the evidence is on
 * {@link normalizeWhereComparands}.
 *
 * # The `$icontains` comparand the conformance table refuses (#20068)
 *
 * `FILTER_TEXT_CASES` (`@objectstack/spec/data`) declares two REJECTION rows
 * for `$icontains`, an EMPTY comparand and a NON-STRING one, each
 * `INVALID_FILTER` naming `$icontains`, and the spec publishes the
 * discrimination as `isRefusedTextComparand` with its reason half as
 * `textComparandRefusalReason`. The spec's parse door and `driver-sql` refuse
 * both rows. This door never asked, so `{ name: { $icontains: '' } }` compiled
 * to a predicate true for every non-NULL row, and a number, boolean or `null`
 * was bound as its text. {@link assertCompilableComparand} now asks the
 * published predicate inside the #7693 text fence, after the renderability
 * check, and refuses in this door's envelope with the published reason. Only
 * the two declared rows: `$contains` / `$startsWith` / `$endsWith` /
 * `$notContains` keep their answer, because widening by analogy is the
 * table's decision.
 *
 * # A non-boolean `$null` / `$exists` flag is refused (#20040)
 *
 * `FieldOperatorsSchema` declares both flags `z.boolean()`, and the #5347 /
 * #5369 rulings refuse a non-boolean one in every position and on every
 * backend, because the backends read it in OPPOSITE directions. `driver-sql`
 * refuses it, and so does this package's read-scope compiler (#6387). This
 * door read the flag by identity, so a string, a number, `null`, an array, a
 * `Date` or a `{ $field }` reference lowered to IS NOT NULL on every face, and
 * both HTTP routes served it. {@link assertBooleanNullFlags} now refuses it in
 * {@link normalizeWhereComparands}, after the two shared faces and before any
 * node is built, in this door's envelope and with the message kept. `true` and
 * `false` lower exactly as before.
 *
 * # `$empty` lowers to a leaf its consumers answer by the DECLARED type (#20445)
 *
 * The spec declares `$empty: boolean` with the ruled per-type 「is empty」 table
 * as its meaning (#20311) — text-like: null or `''`; multi-value: null or `[]`;
 * every other type: null only; `false` the complement — and ruling A on
 * #20399 gives each compile surface an arm through the one expansion,
 * `expandEmptyOperator(fieldDef)`. This door used to pass it through
 * {@link lowerAnalyticsWhere} and then refuse it in {@link fieldLeaves} as an
 * unsupported operator (`INVALID_FILTER` / 400).
 *
 * It now lowers to a valueless `empty` / `notEmpty` leaf, and each consumer of
 * the tree answers the leaf where the field's declaration is known:
 * `NativeSQLStrategy.buildFilterClause` and the `ObjectQLStrategy` echo expand
 * the host's declared value shape through the spec and compile the row with
 * `empty-operator-sql.ts` (refusing, in this door's envelope, when the host
 * cannot name the field's declaration or a list-valued field meets the
 * `'unknown'` dialect); `ObjectQLStrategy.convertFilter` hands `{ $empty }`
 * to the engine, whose arm is the engine lane's. A non-boolean flag is
 * refused by {@link assertBooleanNullFlags} with the two null flags. The leaf
 * is TOTAL on every consumer, so the `$not` rewrite adds no guard to it.
 *
 * [#20446] The operator is in `FILTER_OPERATORS`, and the view operators
 * `is_empty` / `is_not_empty` lower to it (through `parseFilterAST`, the
 * array door), so a host that wires no `sourceFieldMeta` refuses a stored
 * 「is empty」 rule here where the old `$null` lowering compiled `IS NULL`. The
 * draft preview does not evaluate `$empty` — it refuses it with its other
 * unevaluated operators (`preview-evaluator.ts`).
 *
 * Row-result cover: `filter-operator-coverage.test.ts` for the operator
 * vocabulary, `native-sql-filter-logic-conformance.test.ts`, which runs the
 * SHARED combinator table (`FILTER_LOGIC_CASES`, #3774) that the SQL compiler,
 * `driver-memory`'s query path (its in-memory reference matcher, which ran the
 * table too, was retired by commit `8fec76a2b`), `formula` and `read-scope-sql`
 * are already held to,
 * `filter-normalizer-not-null-safe.test.ts` for the two squares that table
 * deliberately does not carry (NULL handling, boolean identities),
 * `filter-array-lowering.test.ts` for the array door (#5334),
 * `filter-value-type-fidelity.test.ts` for what each comparand TYPE binds on both
 * consumers (#5526, carrying #5528's cases forward as end-to-end assertions),
 * `filter-normalizer-undefined-comparand.test.ts` for the `undefined` refusal and
 * its `null` control group (#6386), and
 * `filter-normalizer-mixed-wrapper.test.ts` for the mixed `$`/non-`$` wrapper
 * refusal and its pure-shape control groups (#6444), and
 * `where-equality-slot-list-refusal.test.ts` for the equality-slot list refusal
 * on every analytics face and its neighbouring shapes (#19888), and
 * `where-face-arms-refusal.test.ts` for the face's other arms, both spellings,
 * every face (#20010), and `where-type-face-refusal.test.ts` for the
 * comparand-TYPE face, both spellings, every face, and its narrowing (#20035),
 * and `icontains-text-comparand-refusal.test.ts` for the two `$icontains`
 * REJECTION rows, both doors, every face (#20068), and
 * `where-boolean-flag-refusal.test.ts` for the non-boolean flag refusal, every
 * face, its order and its byte-for-byte boolean controls (#20040).
 */

import {
  assertListComparandShapes,
  isComposedReadableIds,
  isFilterAST,
  isFixedReadLeaf,
  isRefusedTextComparand,
  normalizeFilterComparandTypes,
  parseFilterAST,
  RETIRED_FILTER_OPERATORS,
  textComparandRefusalReason,
  VALID_AST_OPERATORS,
} from '@objectstack/spec/data';
import { describeFixedReadLeaf, fixedReadLeafRefusal } from '@objectstack/core';
// [ADR-0053 D-D1, amended 2026-09-30 — #5930 step 3] The shared lowering, run
// on what this door admitted, before any face reads the condition — see
// {@link normalizeAnalyticsFilterTree} (F10) and the draft preview (F11).
import { lowerFilterCondition, type FilterLoweringOptions } from '@objectstack/spec/data';
import type { StrategyContext } from '@objectstack/spec/contracts';
import type { DatasetScopedStrategyContext } from './types.js';
import { StandardErrorCode } from '@objectstack/spec/api';
import {
  fieldReferenceBetweenBoundMessage,
  isBindableComparand,
  isFieldReference,
  isRenderableTextComparand,
  shapePreview,
  TEXT_PATTERN_OPERATORS,
  unbindableListMemberMessage,
  unrenderableTextComparandMessage,
} from '../comparand-shape.js';

export interface NormalizedAnalyticsFilter {
  member: string;
  operator: string;
  /** The author's comparands, at their own types — see {@link NormalizedFilterNode}. */
  values: unknown[];
}

// ── [#5334 / #5352] The refusal envelope ─────────────────────────────────────

/**
 * [#5334, generalised by #5352] A filter refusal in the ADR-0112 envelope every
 * sibling filter refusal in the repo speaks — `INVALID_FILTER` / 400.
 *
 * The twin of `driver-sql`'s and `driver-memory`'s `unsupportedFilterError`.
 * A caller that writes a filter this module cannot compile has made a
 * 400-class mistake, and a coded refusal is what lets the `/analytics` face
 * answer it as one instead of as an opaque 500.
 *
 * ⛔ **The only way this module refuses.** #5334 introduced it for the two
 * array-door refusals while the other seven sites stayed bare `Error`s, and a
 * half-enveloped module is indistinguishable from an unenveloped one at the
 * REST boundary: `error.code` was `undefined` for the operator typo that is by
 * far the commonest of the nine, so the whole family landed as
 * `500 ANALYTICS_QUERY_FAILED` (#5352). A new refusal added to this file must
 * be thrown through here; a bare `throw new Error` is the defect returning.
 *
 * It carries no `#5352`-specific wording on purpose — the envelope is the
 * contract, the message stays whatever the refusing site says.
 *
 * [#7598] EXPORTED, and the "only way this module refuses" invariant is
 * unchanged by it: that rule is about this file's own sites, and the export
 * exists so a sibling in this directory cannot invent a SECOND spelling of the
 * same envelope. `ObjectQLStrategy.generateSql` refuses a cross-field
 * comparison it cannot honestly render, and that refusal is a `where`-door
 * refusal in every respect that matters — the caller authored the input, the
 * repair is theirs — so it takes the `where` door's envelope rather than a
 * hand-rolled twin. (`read-scope-sql.ts` keeps its OWN local error factory
 * because its envelope genuinely differs: a read scope is not caller-authored,
 * hence `READ_SCOPE_COMPILE_FAILED` / 500 by the #5367 ruling.)
 */
export function invalidFilterError(message: string): Error {
  const err = new Error(message) as Error & { code?: string; status?: number };
  err.code = StandardErrorCode.enum.INVALID_FILTER;
  err.status = 400;
  return err;
}

/**
 * The value-INDEPENDENT operators: the pipeline name depends only on the key.
 *
 * `$null` and `$exists` are deliberately absent — their meaning flips with
 * their boolean value, which a key→name map cannot express. Putting `$exists`
 * here anyway is what made `{$exists: false}` compile to `IS NOT NULL`, the
 * exact inverse of what it asks for; both are handled explicitly below.
 */
const MONGO_TO_CUBE_OP: Record<string, string> = {
  $eq: 'equals',
  $ne: 'notEquals',
  $gt: 'gt',
  $gte: 'gte',
  $lt: 'lt',
  $lte: 'lte',
  $in: 'in',
  $nin: 'notIn',
  $contains: 'contains',
  $notContains: 'notContains',
  $startsWith: 'startsWith',
  $endsWith: 'endsWith',
  // [#6520] The case-INSENSITIVE twin, ASCII fold only. A separate cube operator
  // rather than a flag on `contains`, because the two compile to different SQL
  // and one name would make the renderers guess which was meant.
  $icontains: 'icontains',
};

/**
 * [#36168] The `$` spelling each leaf operator above was lowered from: the
 * inverse of {@link MONGO_TO_CUBE_OP}, derived from it rather than listed a
 * second time, so a reader of the normalised tree that has to name an operator
 * names the spelling the map lowered (`equals` is `$eq`, whether the author
 * wrote `$eq` or the implicit equality `{ field: value }`; a `$between` reaches
 * the tree as its `gte` / `lte` bounds). Operators the map does not produce
 * (`set`, `notSet`, `empty`, `notEmpty`) have no entry.
 */
export const CUBE_TO_MONGO_OP: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(Object.entries(MONGO_TO_CUBE_OP).map(([mongo, cube]) => [cube, mongo])),
);

/**
 * [#20068] The one operator `FILTER_TEXT_CASES` writes comparand REJECTION rows
 * for, in the `$` spelling this door judges. {@link assertCompilableComparand}
 * asks `isRefusedTextComparand` for this operator and no other.
 */
const TABLE_REFUSED_TEXT_OPERATOR = '$icontains';

/**
 * The comparand a leaf carries: the author's value, at the author's type.
 *
 * [#5526] This function is what used to be `stringifyForCube`, and the whole of
 * its former body is gone: `values` is `unknown[]`, so a comparand needs no
 * encoding and there is nothing for a decoder downstream to guess at. What
 * remains is one normalisation, and it is not a type conversion:
 *
 * `undefined` becomes `null`. JSON has no `undefined`, so no authored
 * `FilterCondition` can carry one — `{$eq: undefined}` is a key the author did
 * not mean to write (#5332's reading, unchanged here) — while a `values` entry
 * that IS `undefined` is a bind error on better-sqlite3 rather than a predicate.
 * `null` is the fail-closed reading: the comparison is UNKNOWN, so the widget
 * draws nothing instead of drawing rows chosen by an accident.
 *
 * Note what this does NOT do: `{$eq: undefined}` still compiles to an `equals`
 * leaf, not to `notSet`. Only `=== null` is the null PREDICATE (#5332's identity
 * test, which this module reads at the operator branch, above this function),
 * and widening it to `== null` here would re-decide that ruling sideways.
 *
 * ## Addendum (#6386): the `undefined` arm is now UNREACHABLE from this door
 *
 * {@link assertDefinedComparands} refuses an `undefined` before any comparand is
 * read — and since #20035 the shared comparand-TYPE face refuses it before that,
 * in every position it judges — and it covers every call site of this function — the `$between` bounds,
 * the operator value and its array members, and the implicit `=` (the bare-array
 * `$in` that used to be a fifth call site is refused whole since #19888) — so
 * nothing can arrive here holding `undefined` any more. The refusal
 * tests enumerate exactly that set of positions, which is what makes the claim
 * checkable rather than asserted.
 *
 * ⛔ It is left in place ON PURPOSE, code untouched. Both statements this
 * function makes were RULED — `undefined` → `null` by #5526, and "only `=== null`
 * is the null predicate" by #5332 — and #6386 refuses an INPUT without reopening
 * either. Deleting a now-dead arm would be a semantic edit smuggled in as a
 * cleanup: it is #5526's call whether the normalisation still earns its place
 * once its last caller is gated, and that is a separate decision from this one.
 */
function comparand(v: unknown): unknown {
  return v === undefined ? null : v;
}

/**
 * One node of the normalized filter TREE.
 *
 * A tree rather than the flat array this module used to produce, because a flat
 * array cannot express `$or` — and what it did with one was DROP it, which does
 * not narrow a query, it widens it to rows the author excluded (#3650's
 * symptom). The structure is the minimum that survives that: leaves carry the
 * pipeline's `{member, operator, values}` triple unchanged, and the combinators
 * are explicit so each strategy can compile them the way its own backend
 * expresses them — recursive SQL for the raw-SQL path, a passed-through
 * `$or`/`$not` for the engine path.
 *
 * The `const` kind is the boolean constant (#5325). The union carried only
 * `leaf | and | or | not`, so there was no way to SAY "matches nothing": a
 * `{$not: {}}` — whose meaning is exactly that — could only be expressed by
 * emitting nothing, which every compiler reads as "no constraint", i.e. the
 * opposite. TRUE keeps its existing spelling (`null` = no constraint, the AND
 * identity); FALSE needs a node because it must survive into the WHERE clause.
 *
 * [#5526] A leaf's `values` is `unknown[]`, not `string[]`. The author's
 * comparand travels at its own type: a number stays a number, a boolean a
 * boolean, and — the defect this fixed — a STRING stays the string the author
 * typed, so `'007'` is never the integer `7` and `'null'` is never real NULL.
 * The compilers of this tree convert only where their own boundary forces it
 * ({@link toSqlBindValue} for a SQL parameter, `like-pattern.ts` for the LIKE
 * family, whose comparand the spec declares a `string`); the ObjectQL engine path
 * converts nothing, because the engine compares against the stored runtime type
 * and the value it is handed is the author's own. See the module header.
 */
export type NormalizedFilterNode =
  | { kind: 'leaf'; member: string; operator: string; values: unknown[] }
  /**
   * [#34384] `member` is set on ONE constant: the TRUE an empty `$nin` folds to.
   * It names the field the author wrote the leaf on, because that TRUE is still
   * a condition on that field: on a member the native compile reads through a
   * relationship path it holds only for a row whose parent exists ("no parent
   * never matches, whatever the operator", `cross-object-where.ts`). The member
   * gates need no second reading of it: the shared lowering
   * (`lowerFilterCondition`, `@objectstack/spec/data`) always puts a leaf on the
   * same member beside the `$nin` (see {@link collectFilterLeaves}). Outside a
   * `$not` it wraps every `$nin` in the NULL escape
   * (`{ $or: [{ f: { $null: true } }, { f: { $nin: [] } }] }`), whose `notSet`
   * leaf names the member. Inside a `$not` it takes that escape when a row with
   * no value satisfies every operator of the field's spec (for example `$nin`
   * alone, or beside `$null: true` / `$eq: null`); for a mixed spec it takes a `$null:
   * false` requirement instead, a `set` leaf on the member, as its own conjunct
   * or the enclosing conjunct that already requires the field. So a `$not`
   * never meets the constant bare either: {@link notOf} receives the escape's
   * `$or`, or the conjunction holding the constant. Every other constant names
   * no member.
   */
  | { kind: 'const'; value: boolean; member?: string }
  | { kind: 'and'; children: NormalizedFilterNode[] }
  | { kind: 'or'; children: NormalizedFilterNode[] }
  | { kind: 'not'; child: NormalizedFilterNode }
  /**
   * [#20887] A NESTED-RELATION condition — `{ owner: { region: 'NA' } }`, a
   * plain object with no `$` key beneath a field — carried AS WRITTEN for the
   * engine to answer. The engine serves it in `where` by reading the related
   * object as the caller, capped (#20802's ruling), and refuses it at an
   * aggregation's own `filter`; this package holds no second copy of either
   * rule. So the one compiler of this node is the engine hand-off
   * (`ObjectQLStrategy`): `NativeSQLStrategy.canHandle` declines every query
   * that would give it one ({@link findNestedRelationCondition}), and the
   * native compiler and the display-SQL renderer refuse it.
   */
  | { kind: 'relation'; member: string; condition: Record<string, unknown> };

/**
 * The SQL boolean constants the compilers of this tree emit for a `const` node.
 *
 * `1 = 0` / `1 = 1` are the spellings already used on both sides of the repo —
 * `read-scope-sql.ts` compiles an empty `$in` to `1 = 0`, `driver-sql`'s
 * `applyFalseConstant` emits the same (#5134), and Knex renders an empty
 * `whereIn` that way. They need no bindings, are valid on every dialect these
 * strategies target (unlike a bare `FALSE`), and keep the statement a normal
 * SELECT so `GROUP BY` / `LIMIT` still behave.
 */
export const SQL_CONST_FALSE = '1 = 0';
export const SQL_CONST_TRUE = '1 = 1';

/** The tree's FALSE. A fresh object per call — nodes are never shared. */
function falseNode(): NormalizedFilterNode {
  return { kind: 'const', value: false };
}

/**
 * `NOT` of a node, with `null` read as the constant TRUE it is.
 *
 * `NOT TRUE ≡ FALSE` is the whole point: `{$not: {}}` used to fall off the tree
 * here, taking the WHERE clause with it (#5325). A `NOT` of a constant folds to
 * the opposite constant, so `{$not: {$not: {}}}` is TRUE again rather than a
 * `NOT (1 = 0)` that only happens to evaluate right.
 */
function notOf(inner: NormalizedFilterNode | null): NormalizedFilterNode {
  if (!inner) return falseNode();
  if (inner.kind === 'const') return { kind: 'const', value: !inner.value };
  return { kind: 'not', child: inner };
}

/** A node the normalizer can walk: a plain object, not `null` and not an array. */
function isFilterObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);
}

/** `null` means "no constraint" — an empty object contributes no predicate. */
function andOf(children: NormalizedFilterNode[]): NormalizedFilterNode | null {
  if (children.length === 0) return null;
  if (children.length === 1) return children[0];
  return { kind: 'and', children };
}

/**
 * [#5234] The comparand-SHAPE gate for the analytics `where` door.
 *
 * This runs before a leaf exists, which is the whole reason it is here rather
 * than at the three emitters. {@link fieldLeaves} is the ONLY producer of leaf
 * nodes in this package, so one refusal here covers all three consumers of the
 * tree at once — `NativeSQLStrategy.buildFilterClause` (the statement that
 * executes), `ObjectQLStrategy.buildFilterClauseSql` (the `/analytics/sql` echo)
 * and `ObjectQLStrategy.convertFilter` (the engine path). Guarding the emitters
 * instead would have been three guards, three envelopes, and one of them —
 * `convertFilter`'s `String(v0)` — would still have LAUNDERED the object into
 * `'[object Object]'` before any driver could refuse it, so a strict driver
 * downstream could never see the shape it was strict about.
 *
 * Prime Directive #12, applied literally: refuse at the door, do not tolerate at
 * the consumer. `read-scope-sql.ts` is this package's OTHER door — it compiles a
 * `FilterCondition` that never passes through here — and carries the same two
 * checks in its own fail-closed envelope.
 *
 * Two shapes are refused, the two #5234 measured. `$eq` and friends keep
 * binding any OTHER object as JSON (`toSqlBindValue`), which remains a separate
 * account. [#20035] That account is closed: the shared comparand-TYPE face
 * refuses a plain object, a `Map`, a binary or a class instance in every
 * comparand position before this function runs (the #7872 ruling). From the
 * `where` door this gate now answers only what that face steps around — an
 * ARRAY and a `{ $field }` reference, as a list member or a LIKE comparand.
 * [#21448] An ARRAY as a LIKE comparand is the shared comparand-SHAPE face's
 * since, refused before this one as a list at a scalar operator; from the
 * door, this gate's LIKE arm answers a `{ $field }` reference alone.
 *
 * ⚠️ [#7598, maintainer ruling 2026-08-12 Q1 = B] A THIRD arm briefly lived
 * here — a `{$field}` reference in the comparand of the six scalar comparison
 * operators, added by #7694 as the shipped interim while the routing question
 * was with the maintainer. It is GONE, and its removal is the point of the
 * ruling rather than a cleanup: this function runs inside {@link fieldLeaves},
 * which is the one producer of leaf nodes for ALL THREE consumers of this tree
 * — including `ObjectQLStrategy.convertFilter`, the ENGINE path. Refusing here
 * therefore refused the very execution B routes such a query to, so the arm and
 * the ruling cannot both stand. `NativeSQLStrategy.canHandle` now declines
 * instead (see the ruling recorded there), and `driver-sql` compiles the
 * comparison under the four #5222 rulings with the metadata it owns.
 *
 * What did NOT move is the `$between` arm — see
 * {@link assertNoFieldReferenceComparand}, which is now that arm alone.
 *
 * [#20068] The text fence gained a second question, asked of `$icontains`
 * alone: is the comparand one of the two shapes `FILTER_TEXT_CASES` declares
 * REFUSED for that operator (an empty string, a non-string)? The spec publishes
 * the answer as `isRefusedTextComparand` and this door CALLS it, never a local
 * `typeof` check that could drift from the table. The reason is the spec's
 * `textComparandRefusalReason`, seated in this door's sentence and envelope,
 * with the operator as it ARRIVED here: `$icontains`, which is also what a
 * `FilterArray` `icontains` has been lowered to by the time any comparand gate
 * runs. Asked after the renderability check, so an array or a `{ $field }`
 * keeps its #5234 / #7598 sentence, and before any emitter, so a refused
 * comparand is refused ahead of the non-text-column constant (the 2026-09-05
 * ruling answers only a comparand the contract accepts). The predicate answers
 * `true` for `undefined`; that carve-out is this door's to own, and it is owned
 * upstream: the shared comparand-TYPE face and {@link assertDefinedComparands}
 * refuse an `undefined` before this function can see one. ⛔ The four
 * case-exact siblings are not asked: the table has no such row for them.
 */
function assertCompilableComparand(opKey: string, field: string, value: unknown): void {
  if (TEXT_PATTERN_OPERATORS.has(opKey)) {
    // An array reaches this door as `values[0]` — i.e. every member after the
    // first is silently DROPPED — while `read-scope-sql` and `driver-sql`
    // stringify the whole array. That split is why an array is refused and not
    // merely stringified consistently. [#21448] From the `where` door the
    // shared comparand-shape face refuses that list first (a list at a scalar
    // operator), so this arm is `fieldLeaves`' invariant for it.
    if (!isRenderableTextComparand(value)) {
      throw invalidFilterError(`[analytics] ${unrenderableTextComparandMessage(opKey, field, value)}`);
    }
    // [#20068] The two `$icontains` REJECTION rows, through the published
    // predicate and reason — see this function's docblock.
    if (opKey === TABLE_REFUSED_TEXT_OPERATOR && isRefusedTextComparand(value)) {
      throw invalidFilterError(`[analytics] The ${textComparandRefusalReason(field, opKey, value)}.`);
    }
    return;
  }
  if ((opKey === '$in' || opKey === '$nin') && Array.isArray(value)) {
    value.forEach((member, index) => {
      if (!isBindableComparand(member)) {
        throw invalidFilterError(`[analytics] ${unbindableListMemberMessage(opKey, field, member, index)}`);
      }
    });
  }
}

/**
 * [#7598] A `{ $field: 'col' }` reference in a `$between` ENDPOINT — the one
 * position on this door where the gate is still load-bearing after the
 * 2026-08-12 ruling, and the one place its removal would silently CREATE a
 * capability rather than remove a refusal.
 *
 * ## Why this arm survived when the scalar-comparand arm did not
 *
 * The ruling (Q1 = B) moved the six scalar comparison operators OUT of this
 * door's business entirely: `NativeSQLStrategy.canHandle` declines a `where`
 * carrying one, the query routes to the engine, and `driver-sql` compiles the
 * comparison under the four #5222 rulings. Refusing them here would refuse the
 * execution the routing exists to reach, so that arm is gone.
 *
 * `$between` is the opposite case, because of a LOWERING this door performs and
 * the driver never sees. {@link fieldLeaves}'s `$between` branch splits
 * `{ $between: [a, b] }` into a `gte` leaf and an `lte` leaf, and
 * `ObjectQLStrategy.convertFilter` hands those to the engine as `{ $gte: a }` /
 * `{ $lte: b }`. So a reference in an endpoint would arrive at `driver-sql`
 * wearing a `$gte` it was never authored with — and `$gte` is a position #5222
 * COMPILES. The result would be that `{ amount: { $between: [{ $field:
 * 'budget' }, 100] } }` quietly SUCCEEDS on the analytics face while
 * `CROSS_FIELD_REFUSALS` pins it as refused on both SQL drivers, and while
 * #7596 has removed the position from `FieldReferenceSchema` altogether
 * (maintainer ruling 2026-08-11, ADR-0049 declared = enforced). One shape, two
 * answers, created by a laundering this module does on the way past — exactly
 * the class #7598 was filed about, spelled backwards.
 *
 * Refusing here therefore CONVERGES with `driver-sql`'s own #5222 refusal arm,
 * which is what every surviving `{$field}` refusal in this package now does:
 * the LIKE family through {@link assertCompilableComparand}'s
 * `isRenderableTextComparand` call, `$in` / `$nin` members through its
 * `isBindableComparand` one, a bare `{ field: { $field: … } }` as an unsupported
 * operator, and this. The scalar comparands are the only positions where the
 * two faces now differ, and they differ by the analytics face DECLINING to
 * serve them itself rather than by refusing them.
 *
 * Asserted under the `$between` name, not under the `gte` / `lte` the bounds
 * lower to, because the author wrote `$between` and that is the key they have
 * to repair.
 *
 * [#20010] The `where` door now hands every field entry to the shared
 * comparand-shape face before any leaf is built, and the face refuses this
 * endpoint by the 2026-08-11 ruling (#7596), which the face now enforces — so the
 * door answers in the face's words, the ones the `FilterArray` spelling always
 * got, and this check is {@link fieldLeaves}' own invariant rather than the
 * door's refusal. The laundering argument above is why the invariant stays.
 */
function assertNoFieldReferenceComparand(opKey: string, field: string, value: unknown): void {
  if (opKey !== '$between' || !Array.isArray(value)) return;
  value.forEach((member, index) => {
    if (!isFieldReference(member)) return;
    throw invalidFilterError(
      `[analytics] ${fieldReferenceBetweenBoundMessage(opKey, field, member.$field, index)}`,
    );
  });
}

/**
 * [#6386, on #6050's ruling B] `undefined` in a COMPARAND position.
 *
 * ONE wording for every position (#5240 — one condition, one wording); only
 * `path` varies, because only the position does. The wording names BOTH measured
 * consequences rather than one, which is where this differs from
 * `read-scope-sql`'s twin: there all four cells failed the same way (a silent
 * NULL bind), here the same input is read two different ways depending on where
 * it sits — the key is DROPPED in the three positions `buildNode` used to skip,
 * and compiled as a comparison against `null` in the four {@link comparand}
 * normalises. An author who hits either one needs to be told which of their keys
 * is unreadable, and both halves of what it would otherwise have done.
 *
 * ## Why 400 here and 500 on the sibling door
 *
 * `read-scope-sql.ts` refuses the same shape as `READ_SCOPE_COMPILE_FAILED` /
 * 500 because a read scope is compiled by the PLATFORM from CEL and stored
 * policy — billing the caller for it would be wrong. This door is the mirror
 * image: `where` is what the caller itself passed to `AnalyticsService.query`,
 * so it is a 400-class mistake and takes the envelope every other refusal in
 * this module already carries (#5352).
 *
 * ## Why the producer named is the CALLER, and what shape to look for
 *
 * `undefined` cannot cross JSON, so neither REST door can carry it: it can only
 * come from in-process code building the object — `{ owner_id: ctx.user?.id }`,
 * the shape #6050 proved reachable on `driver-sql`. Note the platform's OWN
 * answer to that need is already fail-closed and is not this shape: a
 * `{current_user_id}` placeholder in a dataset / widget / report filter is
 * resolved by `resolveFilterTokens` (`@objectstack/core`), which throws
 * `FILTER_TOKEN_UNRESOLVED` / 400 rather than emitting `undefined`.
 */
function undefinedComparandError(field: string, path: string): Error {
  return invalidFilterError(
    `[analytics] comparand at ${path} is undefined — refusing to compile this filter. ` +
    `@objectstack/spec FieldOperatorsSchema declares no undefined comparand, and in JavaScript a key ` +
    `whose value is undefined cannot be told apart from an ABSENT key — yet the two mean OPPOSITE ` +
    `things (a predicate versus no constraint at all), so there is no reading of it that is not a ` +
    `guess. It used to compile, two ways: in a FIELD position the key was dropped outright, so a ` +
    `single-key where ran with no filter at all and the chart was drawn over every row (a dropped ` +
    `predicate WIDENS the query, which this module refuses everywhere else); in an OPERATOR or ` +
    `list position it became a comparison against null, which is UNKNOWN for every row and charts ` +
    `nothing. ` +
    `Write null if the null predicate was meant ({ "${field}": null } or { "${field}": { "$null": true } }), ` +
    `or omit the key entirely when the value is genuinely absent — an omitted key is the same "no ` +
    `constraint" without the ambiguity. The producer to fix is whoever BUILT this where: undefined ` +
    `cannot cross JSON, so it is in-process code spreading a possibly-absent value into a filter ` +
    `object. An undefined comparand is refused rather than read as null, on the SQL drivers and on ` +
    `this door alike.`,
  );
}

/**
 * [#6386] Refuse every `undefined` sitting in a comparand position of ONE field
 * constraint.
 *
 * The positions are enumerated rather than swept, because "comparand" is a
 * POSITION and not a type:
 *
 *   - the DIRECT comparand — `{d: undefined}`, the implicit `=`. [#20887] Not
 *     inside a nested relation any more: {@link fieldLeaves} no longer recurses
 *     into one, it carries it as written for the engine, and an `undefined`
 *     inside it (`{profile: {verified: undefined}}`) is refused before that by
 *     the shared comparand-TYPE face, which {@link mapWhereFieldEntries}
 *     descends into the relation for. (`read-scope-sql`'s twin refuses nested
 *     relations outright.)
 *   - [#19888] ⛔ NOT a member of a bare array — `{d: [1, undefined]}`. That
 *     position used to be swept here, because the bare array was read as an
 *     implicit `$in` and its elements were comparands in their own right. Ruling
 *     乙 (#19757) refuses a list in the equality slot, so the array is now refused
 *     as a whole by {@link assertNoListInEqualitySlot}, before this gate runs —
 *     the list is diagnosed as the list, not by one of its members, which is the
 *     order the shared face and the sibling twin already use.
 *   - an OPERATOR's comparand — `{d: {$gt: undefined}}`, `$eq`, `$ne`, the LIKE
 *     family, every other single-value operator;
 *   - a MEMBER of a list operator's array — `{d: {$in: [undefined]}}`, `$nin`,
 *     and `$between`'s two bounds. [#20010] A `$between` bound is answered
 *     first by the shared comparand-shape face, whose 2026-09-20 ruling
 *     refuses an `undefined` endpoint as BLANK, naming the side; the door runs
 *     that face before any leaf is built, so this gate's sentence is reached
 *     only in the other positions.
 *
 * [#20035] From the `where` door, the shared comparand-TYPE face now answers
 * first in every position it judges — the implicit comparand, each declared
 * operator's comparand, each `$in` / `$nin` member — in its own sentence and at
 * its own path (the #7872 ruling). This gate's sentence is reached only where
 * that face steps around: a member of an ARRAY comparand outside the list
 * operators and the comparand of an operator outside the vocabulary
 * (`{d: {$wat: undefined}}`). [#21448] The array arm is reached only under an
 * operator outside the vocabulary (`{d: {$wat: ['a', undefined]}}`): the
 * shared comparand-shape face refuses a list at every declared scalar
 * operator first. It stays as
 * {@link fieldLeaves}' invariant, the same stance {@link assertCompilableComparand}
 * takes, and `where-type-face-refusal.test.ts` pins those two positions.
 *
 * `$null` / `$exists` are deliberately NOT swept, exactly as on the twin: their
 * comparand is a declared BOOLEAN — a flag, not a value to compare against — so
 * `undefined` there is not a comparand at all. ⚠️ This module reads that flag by
 * IDENTITY (`=== true` / `=== false`, see {@link fieldLeaves}) where the twin
 * reads it by truthiness, so `{$null: undefined}` used to lower here to `set`
 * (`IS NOT NULL`). That is the boolean-DOMAIN question #5347 / #5369 opened and
 * #6387 measured on the sibling door; it is a different cell and is not
 * decided as a rider on this one. [#20035] The `undefined` half of it is
 * answered upstream now, and not by this gate: the shared comparand-TYPE face
 * judges the `$null` / `$exists` comparand as a literal (its operator split),
 * so from the `where` door `{$null: undefined}` is refused before any leaf
 * exists. An ACCEPTED non-boolean flag (`{$null: 'false'}`) still reaches the
 * identity read unchanged. [#20040] It no longer does: {@link assertBooleanNullFlags}
 * refuses every non-boolean flag in {@link normalizeWhereComparands}, before
 * any node is built, so from the `where` door only `true` and `false` reach
 * the identity read.
 *
 * ## Why the gate sits HERE, and what that decides for `{$not: {d: undefined}}`
 *
 * {@link fieldLeaves} is the only producer of leaf nodes in this module, so one
 * gate covers all three consumers of the tree at once — the same argument
 * {@link assertCompilableComparand} makes one function below.
 *
 * That places it DOWNSTREAM of the #5146 rewrite, and for row three of the
 * header's table that choice is the whole question: a gate on the far side of
 * the rewrite refuses, while a rewrite that could swallow the leaf first would
 * leave a CHANGED SHAPE for the gate to bless. [#5930 step 4] The rewrite is the
 * shared lowering's rule 3 now (`lowerFilterCondition`, run by
 * {@link normalizeAnalyticsFilterTree} before {@link buildNode}), and it never
 * drops a leaf either: every guard disposition — `requireValue` adds
 * `{k: {$null: false}}` beside `{k: spec}`, `allowNull` writes
 * `{$or: [{k: {$null: true}}, {k: spec}]}`, a total spec is left in place —
 * carries `spec` through by reference, so the author's `undefined` always
 * reaches this gate and always throws. Pinned in
 * `filter-normalizer-undefined-comparand.test.ts` as its own block: one case per
 * rewrite path that can carry a SWEPT comparand (`requireValue`, `allowNull`,
 * and the nested-relation recursion). A spec is left unguarded only when every
 * operator in it is already total for a missing value, which no operator this
 * gate sweeps is when its comparand is `undefined`; the `$null` / `$exists`
 * flags it deliberately does not sweep are the only specs that reach it that
 * way.
 */
function assertDefinedComparands(field: string, spec: unknown): void {
  const root = `"${field}"`;
  if (spec === undefined) throw undefinedComparandError(field, root);
  if (!isFilterObject(spec)) return;
  for (const [op, opValue] of Object.entries(spec)) {
    // [#20445] `$empty` is the third declared-boolean flag: skipped for the
    // reason the null flags are, and refused by the same boolean-domain gate.
    if (!op.startsWith('$') || NULL_FLAG_OPERATORS.has(op)) continue;
    const opPath = `${root}.${op}`;
    if (opValue === undefined) throw undefinedComparandError(field, opPath);
    if (!Array.isArray(opValue)) continue;
    opValue.forEach((member, index) => {
      if (member === undefined) throw undefinedComparandError(field, `${opPath}[${index}]`);
    });
  }
}

/**
 * [#6444, ruled Option A on 2026-08-08] A field wrapper mixing `$`-operator
 * keys with non-`$` sibling keys.
 *
 * ONE wording whatever the mix (#5240 — one condition, one wording); only the
 * field and the two key lists vary, because only those do. Where this message
 * has to do MORE than the module's other refusals: the shape has two
 * legitimate repairs answering two different intents, and the module cannot
 * tell which one the author held — that inability is exactly why the shape is
 * refused rather than read. So the message must present BOTH (ruling
 * requirement):
 *
 *   - an OPERATOR missing its `$` — the canonical agent typo
 *     `{amount: {gte: 10, $lte: 20}}` — repaired by the prefixed spelling
 *     (`"gte" → "$gte"`);
 *   - a NESTED-RELATION member that strayed into an operator wrapper —
 *     repaired by giving it a wrapper of its own (`{ "d": { "nested": … } }`,
 *     a condition on the related record), ANDed with the operator constraint
 *     explicitly, since one JSON object cannot spell the same field key twice.
 *
 * Option B — flattening the sibling as a nested path beside the operators —
 * was rejected by the same ruling: it would compile the missing-`$` typo into
 * a predicate on a non-existent member `amount.gte`, converting a diagnosable
 * mistake into a harder one.
 */
function mixedFieldWrapperError(field: string, opKeys: string[], nonOpKeys: string[]): Error {
  const offending = nonOpKeys.map((k) => `"${k}"`).join(', ');
  const rewrites = nonOpKeys.map((k) => `"${k}" → "$${k}"`).join(', ');
  const example = nonOpKeys[0];
  return invalidFilterError(
    `[analytics] "${field}" mixes $-operator keys (${opKeys.join(', ')}) with non-$ sibling key(s) ` +
    `${offending} in ONE field constraint — refusing to compile this filter. A $-prefixed key is an ` +
    `OPERATOR and a bare key is a NESTED-RELATION member; the two readings of ${offending} lead to ` +
    `different predicates and this module cannot tell which was meant, so any silent choice is a ` +
    `guess. If an operator missing its "$" was meant — the usual authoring slip — spell it with the ` +
    `prefix: ${rewrites}, as in { "${field}": { "$${example}": ... } }. If a nested-relation member ` +
    `was meant, give it a wrapper of its OWN with no $ siblings — { "${field}": { "${example}": ... } } ` +
    `is a condition on the related record's own "${example}" — and AND it with the operator constraint ` +
    `explicitly: { "$and": [{ "${field}": { "$op": ... } }, { "${field}": { "${example}": ... } }] }. ` +
    `This shape used to compile by silently DROPPING every non-$ sibling, and a dropped conjunct ` +
    `does not narrow the query, it WIDENS it: the chart included rows the author excluded, with ` +
    `nothing to read — the failure mode this module refuses everywhere else. The sibling ` +
    `door in this package (read-scope-sql.ts) already fails closed on this exact shape, so both ` +
    `doors refuse it: one shape, one answer.`,
  );
}

/**
 * [#6444] Refuse ONE field wrapper that mixes `$`-operator keys with non-`$`
 * sibling keys — the value-independent sibling of {@link assertDefinedComparands}.
 *
 * What made the mix silent: {@link fieldLeaves}'s operator arm iterates
 * `opKeys` only and returns, and the nested-relation flatten sits after that
 * early return — so with even one `$` key present, every non-`$` sibling was
 * simply never visited. Dropping a conjunct WIDENS (#3650), and inside a `$not`
 * it did worse than widen by one conjunct: the #5146 rewrite judged the wrapper
 * while the sibling still existed (a non-`$` key is never total for a missing
 * value, so the wrapper was always guarded), the sibling then vanished here,
 * and for a null-predicate operator the surviving guard was CONTRADICTORY —
 * `{$not: {d: {$null: true, nested: 'x'}}}` compiled to `NOT(d set AND d
 * notSet)`, which is TRUE for every row. That same always-guarded fact is what
 * guarantees the rewrite (the shared lowering's rule 3 since #5930 step 4)
 * carries a mixed wrapper to this gate by reference instead of swallowing it —
 * pinned in `filter-normalizer-mixed-wrapper.test.ts`'s rewrite block.
 *
 * ## Ordering against the neighbouring gates
 *
 * Runs in {@link fieldLeaves}'s wrapper arm, after the #5240 zero-operator
 * refusal (disjoint by construction: `{}` has no keys of either kind) and
 * after {@link assertDefinedComparands} at the function's entry — so
 * `{d: {$eq: undefined, nested: 'x'}}` is refused as an undefined comparand,
 * not as a mix. Both are refusals in the same envelope, so the REST face
 * answers 400 either way; the ordering is pinned as a measured fact, not a
 * contract.
 *
 * ## What is deliberately not judged here
 *
 * A wrapper that is ALL `$`-operators or ALL non-`$` members passes untouched —
 * this gate moves the refusal set by exactly the mixed shape. Whether a non-`$`
 * KEY is a real member of the modeled object is the schema's question at a
 * different layer, not this compiler's.
 */
function assertUnmixedFieldWrapper(field: string, wrapper: Record<string, unknown>): void {
  const keys = Object.keys(wrapper);
  const opKeys = keys.filter((k) => k.startsWith('$'));
  if (opKeys.length === 0) return;
  const nonOpKeys = keys.filter((k) => !k.startsWith('$'));
  if (nonOpKeys.length === 0) return;
  throw mixedFieldWrapperError(field, opKeys, nonOpKeys);
}

/**
 * Compile one `field: value | { $op: … }` entry into its leaves.
 *
 * Multiple operators on one field AND together — the rule
 * `FILTER_LOGIC_CASES` pins for every other backend, and the one a range
 * `{ $gte, $lte }` depends on.
 */
function fieldLeaves(key: string, raw: unknown): NormalizedFilterNode[] {
  // [#20887] A nested-relation condition the shared lowering was kept away from
  // ({@link shieldNestedRelations}): the relation node, carrying it as written.
  const shielded = isFilterObject(raw) ? NESTED_RELATION_SENTINELS.get(raw) : undefined;
  if (shielded) return [{ kind: 'relation', member: key, condition: shielded }];

  // [#6386] `undefined` in a comparand position, refused before any leaf exists.
  // First statement of the only leaf producer, so no consumer of the tree can be
  // handed one — see {@link assertDefinedComparands} for the position list and
  // for why this side of the `$not` rewrite is the load-bearing choice.
  assertDefinedComparands(key, raw);

  const out: NormalizedFilterNode[] = [];
  const leaf = (operator: string, values: unknown[]): void => {
    out.push({ kind: 'leaf', member: key, operator, values });
  };

  if (raw === null) {
    leaf('notSet', []);
    return out;
  }

  if (typeof raw === 'object' && !Array.isArray(raw) && !(raw instanceof Date)) {
    const wrapper = raw as Record<string, unknown>;
    // A field constrained by ZERO operators, ruled on in #5240: REFUSE it, the
    // way `driver-sql`, `driver-memory` and `formula` now do. This module used
    // to produce no leaf for it — and "no leaf" is the constant TRUE, which is
    // load-bearing since #5325 made TRUE absorb a `$or`: left alone,
    // `{$or: [{a: {}}, {b: 2}]}` would have gone from `b = 2` to EVERY row.
    // Neither silent reading is the author's intent (the shape is an authoring
    // accident — a filter builder that recorded a field and never its operator),
    // and a loud refusal is the answer the rest of the repo already gives.
    if (Object.keys(wrapper).length === 0) {
      throw invalidFilterError(
        `[analytics] "${key}" carries a field constraint with zero operators ({}). ` +
        `Refusing rather than reading it as "every row" or "no row": neither reading is the ` +
        `author's intent (a filter that recorded a field and never its operator), so this shape ` +
        `is refused on every backend.`,
      );
    }
    // [#6444] A wrapper mixing $-operator keys with non-$ siblings is refused
    // BEFORE the operator arm below gets to iterate `opKeys` only and return —
    // that early return is exactly how the non-$ siblings used to vanish. See
    // {@link assertUnmixedFieldWrapper} for the two-intent message contract and
    // the `$not` interaction.
    assertUnmixedFieldWrapper(key, wrapper);
    const opKeys = Object.keys(wrapper).filter((k) => k.startsWith('$'));
    if (opKeys.length > 0) {
      for (const opKey of opKeys) {
        // `$between [min, max]` LOWERS to its two bounds rather than getting a
        // `between` operator of its own: `gte` its minimum and `lte` its
        // maximum, inclusive at both ends, as written.
        //
        // [ADR-0053 D-D1, amended — #5930 step 4] The whole-day rule is not
        // applied here, and no compiler downstream applies it to the `lte`
        // this produces: it is the shared lowering's (rule 1 splits a
        // `$between` on a `datetime` column, or on one whose type the reader
        // cannot name, and rule 2 widens its bare-day maximum), which
        // {@link normalizeAnalyticsFilterTree} runs before this function. A
        // `$between` that reaches this arm is on a column the reader declares
        // something else (`date`, `time`, text, a number), so the split here is
        // structural only — the comparison the typed drivers run for it.
        //
        // Before this, `$between` was simply absent from the operator map and
        // fell to the `continue` below: the predicate VANISHED from the WHERE
        // clause, so a dashboard widget carrying a range filter charted the
        // entire dataset — #3650's symptom, on the surface #3650 was about.
        // The temporal conformance matrix caught it as row results
        // (`native-sql-temporal-conformance.test.ts`).
        if (opKey === '$between') {
          const v = wrapper[opKey];
          // [#20010] From `lowerAnalyticsWhere`, the shared comparand-shape face
          // has already judged this range — arity, a null or blank endpoint, a
          // `{ $field }` endpoint — in its own words, so the two checks below
          // are this function's invariants and are not reached from the door.
          if (!Array.isArray(v) || v.length !== 2) {
            // Never drop it: an unbounded read is the failure mode this whole
            // branch exists to prevent, and it is indistinguishable from a
            // legitimately wide query. Same stance driver-memory took for the
            // same shape (#3948).
            throw invalidFilterError(
              `[analytics] "$between" on "${key}" needs a two-element [min, max] array, got ` +
              `${JSON.stringify(v)}. Dropping the predicate would silently widen the query to every row.`,
            );
          }
          // [#7598] The endpoints are comparands in their own right, and this
          // branch RETURNS before `assertCompilableComparand` below — so a
          // reference in a `$between` bound was the one comparand position on
          // this door that no shape gate ever saw. Asserted under the `$between`
          // name, not under the `gte` / `lte` the bounds lower to, because the
          // author wrote `$between` and that is the key they have to repair.
          assertNoFieldReferenceComparand(opKey, key, v);
          leaf('gte', [comparand(v[0])]);
          leaf('lte', [comparand(v[1])]);
          continue;
        }

        // The two null predicates read their BOOLEAN, not just their key —
        // which is why neither can live in MONGO_TO_CUBE_OP. `$null: true`
        // asks for IS NULL (`notSet`), `$null: false` for IS NOT NULL
        // (`set`); `$exists` is the mirror image. `$null` is the shape the
        // console emits for an "is empty" / "is not empty" filter
        // (`is_null`/`is_not_null` normalise to it in `filter.zod.ts`), so
        // dropping it silently meant such a widget showed every row.
        //
        // [#20040] From the `where` door the flag is a boolean by the time it
        // gets here: `assertBooleanNullFlags` refuses anything else before any
        // node is built (#5347 / #5369). So the identity read below is an
        // exhaustive two-way choice, as `driver-sql`'s emitter's is once its
        // own gate holds. It used to lower every other value to `set`.
        if (opKey === '$null' || opKey === '$exists') {
          const isNull = opKey === '$null' ? wrapper[opKey] === true : wrapper[opKey] === false;
          leaf(isNull ? 'notSet' : 'set', []);
          continue;
        }

        // [#20445] `$empty` lowers to its own two leaves, `empty` / `notEmpty`,
        // valueless like `notSet` / `set` — NOT to them, and not to any tree
        // of the existing leaves: what counts as empty is the field's
        // DECLARED row of the ruled per-type table (null or `''`, null or
        // `[]`, null only), this function sees no declaration, and the
        // multi-value row cannot be spelled in the lowered vocabulary at all
        // (an empty list is refused as an equality comparand — ruling 乙 on
        // #19757). Each consumer of the tree resolves the row where it knows
        // the field: the two SQL compilers through the host's declared value
        // shape and the spec's `expandEmptyOperator`, the engine path by
        // handing the operator to the engine. The flag is a boolean here —
        // `assertBooleanNullFlags` refused anything else — so `=== true` is
        // the whole choice.
        if (opKey === '$empty') {
          leaf(wrapper[opKey] === true ? 'empty' : 'notEmpty', []);
          continue;
        }

        // [#5332] A `null` COMPARAND is a null PREDICATE, not a value
        // comparison: `$eq: null` is `IS NULL` (`notSet`) and `$ne: null` is
        // `IS NOT NULL` (`set`) — the same two leaves the `raw === null` branch
        // above and `{$null: true|false}` beside it already produce. `$eq: null`
        // and `$null: true` are not merely similar spellings; `driver-mongodb`
        // TRANSLATES the latter into the former (`mongodb-filter.ts`'s `$null`
        // arm), so they are one predicate in the contract, and
        // `read-scope-sql.ts`'s `compileOperator`, `driver-sql`, `driver-memory`
        // and `formula` all compile them alike.
        //
        // Without this branch the pair fell through to MONGO_TO_CUBE_OP and
        // `stringifyForCube(null)` → `''`, i.e. `stage = ''` / `stage != ''`
        // (#5332). One meaning had two answers inside ONE file, and the wrong
        // one bound a real value a NULL column can never equal: an "is empty"
        // widget charted ZERO rows with no error to read, and on a text column —
        // where `''` is a value rows genuinely store — `$ne: null` additionally
        // EXCLUDED the empty-string rows it was asked to keep.
        //
        // Identity against `null`, matching `read-scope-sql` and `driver-sql`:
        // `null` is what an authored `FilterCondition` can carry (JSON has no
        // `undefined`, and `$eq: undefined` is a key the author did not mean to
        // write). [#5526] `comparand`'s `undefined` → `null` normalisation
        // deliberately does NOT widen this test to `== null`: it makes the VALUE
        // bindable, while this branch decides what the operator MEANS, and the
        // meaning is #5332's to change, not a side effect of deleting an encoder.
        if ((opKey === '$eq' || opKey === '$ne') && wrapper[opKey] === null) {
          leaf(opKey === '$eq' ? 'notSet' : 'set', []);
          continue;
        }

        // An EMPTY set is a boolean constant, not an absent predicate (#5134).
        // `buildFilterClause` returns `null` for a value-less `in`/`notIn`, and
        // a `null` clause is read as "no constraint" by every compiler of this
        // tree — so `{stage: {$in: []}}` charted every row instead of none. It
        // also has to be a CONSTANT rather than a dropped clause for the
        // NULL-safe `$not` rewrite below to stay correct: a dropped conjunct
        // inside a negation flips the whole negation's answer, while `1 = 0`
        // negates to `1 = 1` the way `read-scope-sql.ts` already has it.
        //
        // [#34384] The empty `$nin`'s TRUE keeps the member it was written on
        // (see the `const` row of {@link NormalizedFilterNode}): folded to a bare
        // TRUE, a related field's `$nin: []` selected the detail rows with no
        // parent on the native path, which no other operator does. The empty
        // `$in`'s FALSE selects no row, parent or not, and names nothing.
        if ((opKey === '$in' || opKey === '$nin') && Array.isArray(wrapper[opKey]) && (wrapper[opKey] as unknown[]).length === 0) {
          out.push(opKey === '$nin' ? { kind: 'const', value: true, member: key } : { kind: 'const', value: false });
          continue;
        }

        const cubeOp = MONGO_TO_CUBE_OP[opKey];
        if (!cubeOp) {
          // NEVER drop: a missing predicate does not narrow the query, it
          // WIDENS it — the compiled SQL stays valid and simply returns rows
          // the author excluded, which is indistinguishable from a
          // legitimately broad query and invisible to any test that asserts
          // the emitted SQL. That failure mode is #3650's, and skipping
          // unmapped operators is how `$between` reproduced it (#4128).
          // driver-memory made the same call for the same reason in #3948.
          throw invalidFilterError(
            `[analytics] Unsupported filter operator "${opKey}" on "${key}". ` +
            `Supported: ${Object.keys(MONGO_TO_CUBE_OP).join(', ')}, $between, $null, $exists, $empty, ` +
            `and the $and/$or/$not combinators. ` +
            `Dropping it would silently widen the query to rows the filter excludes.`,
          );
        }
        const v = wrapper[opKey];
        // [#5234] The comparand SHAPE gate runs before anything reads `v` — see
        // {@link assertCompilableComparand} for why this door and not the three
        // emitters downstream of it.
        assertCompilableComparand(opKey, key, v);
        // [#21448] Only a LIST operator's array is spread into `values` here.
        // The shared comparand-shape face refuses a list at every scalar
        // operator, whatever the column type, and `lowerAnalyticsWhere` hands
        // it every field entry before any leaf exists — so no scalar leaf is
        // built from a list, and no compiler's `values[0]` read ever drops one.
        const values = Array.isArray(v) ? v.map(comparand) : [comparand(v)];
        // [#5298] A negative-polarity operator reaches this line already inside
        // the NULL escape the shared lowering wrote around it (see the module
        // header's section on it), so it compiles as written here.
        leaf(cubeOp, values);
      }
      return out;
    }
    // [#20887] A nested-relation condition (`{ profile: { verified: true } }`)
    // is the ENGINE's form: served in `where` by reading the related object as
    // the caller, capped (#20802's ruling). It is carried as written for the
    // engine to answer. ⛔ It is no longer flattened to the dotted member
    // `profile.verified`: that resolved through a cube join, which applied the
    // related object's row scope but neither its field permissions nor the cap,
    // missed a multi-valued relation, and — on a cube with no declared join —
    // named a table that does not exist.
    out.push({ kind: 'relation', member: key, condition: wrapper });
    return out;
  }

  // Implicit equality. [#19888] Never a LIST: this arm used to read
  // `{ field: [...] }` as `in` (and `{ field: [] }` as the FALSE constant),
  // which ruling 乙 (#19757) refuses. {@link assertNoListInEqualitySlot} refuses
  // it in `lowerAnalyticsWhere`, before any node is built, so only a single
  // comparand reaches this line.
  leaf('equals', [comparand(raw)]);
  return out;
}

/**
 * Compile a `FilterCondition` object into a node. `null` = no constraint (TRUE).
 *
 * Every entry of one object ANDs with its siblings, at every depth — the rule
 * `filter-logic-conformance.ts` exists to hold each backend to (#3774). The
 * combinator handling deliberately mirrors `read-scope-sql.ts`'s
 * `compileNode` — the `{}`/`{$not: {}}` identities since #5325, and the EMPTY
 * `$and`/`$or` identities since the #5322 ruling (see the note at the
 * `length === 0` branch) — so the two SQL-producing paths in this package
 * cannot drift apart about what a filter MEANS.
 */
function buildNode(cond: Record<string, unknown>): NormalizedFilterNode | null {
  const children: NormalizedFilterNode[] = [];

  for (const [key, raw] of Object.entries(cond)) {
    // [#6386] What used to be here — `if (raw === undefined) continue;` — was
    // the entry gate doing the one thing the rest of this file forbids: a key
    // dropped without trace, which does not narrow the query, it WIDENS it (see
    // the module header's table and the note at MONGO_TO_CUBE_OP's miss branch).
    // Removing it does NOT create four new refusals; every key kind now reaches
    // the branch that already had the truest thing to say about it:
    //
    //   {d: undefined}      → `fieldLeaves` → `assertDefinedComparands` (#6386)
    //   {$and|$or: undefined} → "requires an array of filter objects, got undefined"
    //   {$not: undefined}     → "requires a filter object, got undefined"
    //   {$other: undefined}   → "Unsupported top-level filter operator"
    //
    // ⚠️ An absent `where` is untouched and still means "no constraint":
    // `lowerAnalyticsWhere` answers `null` for `{where: undefined}` before this
    // function runs. The refusal is about a KEY INSIDE a `where`, where dropping
    // it silently changes which rows the author gets.
    if (key === '$and' || key === '$or') {
      if (!Array.isArray(raw)) {
        throw invalidFilterError(
          `[analytics] "${key}" requires an array of filter objects, got ${JSON.stringify(raw)}. ` +
          `Dropping it would silently widen the query to rows the filter excludes.`,
        );
      }
      if (raw.length === 0) {
        // Boolean identity (#5322 ruling, 2026-08-04): the empty `$and` is the
        // AND identity — TRUE, no constraint — and the empty `$or` is the OR
        // identity — FALSE, zero rows. Until that ruling this function REFUSED
        // both; its error message argued, verbatim, that "An empty combinator
        // has no defensible reading — dropping it widens the query, and
        // treating it as 'match nothing' silently empties a chart" — while the
        // five FILTER_LOGIC_CASES backends already reduced them. The ruling
        // took the reduction: only a reduction can evaluate a NESTED tree (a
        // rejection must first reduce to judge `$and: []` as the third branch
        // of a `$or`, which concedes the point), and `{$or: []}` = zero rows
        // is fail-closed where it matters — a disjunct list that loops to zero
        // items hides every row instead of widening (#5134). Loud
        // AUTHORING-time rejection of the literal spellings is #5330's scope.
        // Note the guard above did NOT loosen: a non-array `$and`/`$or` still
        // throws, as do non-object branches below.
        if (key === '$or') children.push(falseNode());
        continue;
      }
      const branches = raw.map((sub) => {
        // A non-object element is refused rather than skipped: skipping it
        // NARROWS a `$or` to its remaining branches and, under the TRUE-absorbs
        // rule below, would otherwise have to be read as TRUE and widen the
        // query to every row. Neither is a defensible reading of garbage input —
        // `read-scope-sql.ts` refuses the same shape.
        if (!isFilterObject(sub)) {
          throw invalidFilterError(
            `[analytics] "${key}" branches must be filter objects, got ${JSON.stringify(sub)}. ` +
            `Skipping it would silently change which rows the filter admits.`,
          );
        }
        return buildNode(sub);
      });
      // A `null` branch is the constant TRUE. It is the AND identity, so it
      // drops out of a `$and` — but it ABSORBS a `$or`: one TRUE disjunct makes
      // the whole disjunction TRUE, so the group contributes NO constraint
      // rather than collapsing to its surviving branches. Collapsing is what
      // narrowed `{$or: [{}, {stage: 'won'}]}` to `stage = 'won'` (#5325).
      if (key === '$or' && branches.some((n) => n === null)) continue;
      const kept = branches.filter((n): n is NormalizedFilterNode => n !== null);
      if (kept.length === 0) continue;
      // `$and` folds into this object's own AND; `$or` becomes a node, since
      // OR is exactly the structure a flat list could not carry.
      if (key === '$and') children.push(...kept);
      else children.push(kept.length === 1 ? kept[0] : { kind: 'or', children: kept });
      continue;
    }

    if (key === '$not') {
      if (!isFilterObject(raw)) {
        // Same call as the branch elements above: a `$not` of garbage used to
        // vanish, which turns "exclude these rows" into "exclude nothing".
        throw invalidFilterError(
          `[analytics] "$not" requires a filter object, got ${JSON.stringify(raw)}. ` +
          `Dropping it would silently widen the query to rows the filter excludes.`,
        );
      }
      // NULL-safe negation (#5146): the operand's leaves arrive TOTAL — the
      // shared lowering guarded each one as structure before this function ran
      // (see the module header) — so the negation can never be UNKNOWN and
      // this path admits the rows `driver-memory` / `formula` / `driver-sql`
      // admit, on the ObjectQL engine path too.
      const inner = buildNode(raw);
      // `notOf` turns a TRUE operand into FALSE instead of nothing: `{$not: {}}`
      // is the zero-row filter, and emitting nothing for it charted every row.
      children.push(notOf(inner));
      continue;
    }

    if (key.startsWith('$')) {
      throw invalidFilterError(
        `[analytics] Unsupported top-level filter operator "${key}". ` +
        `Dropping it would silently widen the query to rows the filter excludes.`,
      );
    }

    children.push(...fieldLeaves(key, raw));
  }

  return andOf(children);
}

// ── [#5334] The FilterArray door ─────────────────────────────────────────────

/**
 * [#5334] A `where` array this door cannot lower.
 *
 * Deliberately the same refusal the other doors give, in the same envelope:
 * `driver-sql` / `driver-memory` / `driver-mongodb`'s
 * `filterArrayReachedDriverError` (#5158/#5329) and the engine's own
 * `lowerWhereFilterArray`. The INFIX join form (`[condA, 'or', condB]`) is the
 * shape that makes this branch load-bearing — no schema declares it,
 * `FilterArraySchema` excludes it and `parseFilterAST` has no lowering for it,
 * so it can only be refused; silently dropping it returns the UNFILTERED
 * dataset, which is what this whole module exists to prevent.
 */
function filterArrayNotLowerableError(where: unknown[]): Error {
  return invalidFilterError(
    `[analytics] received a 'where' array that is not a filter: ${JSON.stringify(where)}. ` +
    `A filter array is a comparison [field, operator, value], a logical node ` +
    `["and"|"or", ...conditions], or a list of those — it is INPUT-ONLY sugar (spec ` +
    `'FilterArray'), lowered to a FilterCondition by @objectstack/spec parseFilterAST() at ` +
    `every door, this one included, so it means the same rows whichever door it enters. This ` +
    `value cannot be lowered, and an ` +
    `unapplied filter would have charted the UNFILTERED dataset. Recognised operators: ` +
    `${[...VALID_AST_OPERATORS].sort().join(', ')}. Infix joins ([condA, "or", condB]) are ` +
    `NOT one of the shapes — write the prefix form ["or", condA, condB].`,
  );
}

// ── [#19888 / #20010 / #20035] The shared comparand faces, on the object spelling ──

/**
 * [#20035] A NESTED-RELATION object in a field's value position — the one kind
 * of field spec {@link mapWhereFieldEntries} descends instead of visiting.
 *
 * Two conditions, both the shared faces' own. No `$` key (a `$` key makes the
 * object an operator spec). And a PLAIN object, prototype `Object.prototype`
 * or `null` — the structure test the comparand-TYPE face applies
 * (`normalizeFilterComparandTypes`' `isFilterNode`, the convention `driver-sql`
 * shares since #5134). A `Map`, a `Uint8Array` or a class instance passes
 * `typeof x === 'object'` while being DATA, so it is visited as the comparand
 * it is, and the type face judges it. This walk used to test
 * {@link isFilterObject} alone, which let such a value through as a nested
 * relation: `{ stage: new Uint8Array([1, 2]) }` compiled to
 * `stage.0 = 1 AND stage.1 = 2`, and `{ stage: new Map() }` was refused as
 * #5240's zero-operator wrapper, while the `FilterArray` spelling of each was
 * refused by the type face in its own words.
 */
function isNestedRelationSpec(spec: unknown): spec is Record<string, unknown> {
  if (!isFilterObject(spec)) return false;
  const proto = Object.getPrototypeOf(spec);
  if (proto !== Object.prototype && proto !== null) return false;
  return !Object.keys(spec).some((k) => k.startsWith('$'));
}

/**
 * [#20887] A nested-relation CONDITION: a {@link isNestedRelationSpec} that
 * names at least one field. The empty object `{}` is not one — it keeps
 * #5240's zero-operator refusal in {@link fieldLeaves}, the answer the engine
 * gives it too (a condition naming no field of the related object).
 */
export function isNestedRelationCondition(spec: unknown): spec is Record<string, unknown> {
  return isNestedRelationSpec(spec) && Object.keys(spec).length > 0;
}

/**
 * [#20887] The first nested-relation condition in a `FilterCondition` —
 * `{ owner: { region: 'NA' } }` beneath a field, at any depth of `$and` /
 * `$or` / `$not` — with the field and the key path it sits at, or `null`.
 *
 * The form is the ENGINE's: it serves it in `where` by reading the related
 * object AS THE CALLER, with the related object's row scope and field
 * permissions, and refuses a match past its cap (#20802's ruling, lowered at
 * the #5930 seam). A compiler in this package that emits SQL itself cannot
 * enforce that — it would need the caller's field permissions and a read of the
 * related object, which is a second copy of the rule. So this is the ROUTING
 * detector: `NativeSQLStrategy.canHandle` declines a query in which any
 * producer it would compile carries the form, and the query goes to the
 * engine path — the mechanism and the reasoning of the #7598 cross-field
 * decline (maintainer ruling 2026-08-12, Q1 = B), for the same reason: the
 * rule lives in one place.
 *
 * Reads the traversal the shared comparand faces read (`$and` / `$or` arrays,
 * `$not`, field entries); any other `$` key is not a field. Never throws — a
 * malformed shape is the normalizer's to refuse, in its own words.
 */
export function findNestedRelationCondition(
  node: unknown,
  path = 'where',
): { field: string; path: string } | null {
  if (!isFilterObject(node)) return null;
  for (const [key, spec] of Object.entries(node)) {
    const here = `${path}.${key}`;
    if (key === '$and' || key === '$or') {
      if (!Array.isArray(spec)) continue;
      for (const [index, child] of spec.entries()) {
        const hit = findNestedRelationCondition(child, `${here}[${index}]`);
        if (hit) return hit;
      }
      continue;
    }
    if (key === '$not') {
      const hit = findNestedRelationCondition(spec, here);
      if (hit) return hit;
      continue;
    }
    if (key.startsWith('$')) continue;
    if (isNestedRelationCondition(spec)) return { field: key, path: here };
  }
  return null;
}

/**
 * [#20010, copy-on-write since #20035] Visit every FIELD ENTRY of an
 * object-form `where` — `{ key: spec }` with the `path` of the node that holds
 * it — the way the shared comparand faces walk a condition, plus one step the
 * faces do not take, and rebuild the condition around whatever `visit` returns.
 *
 * The faces' traversal: `$and` / `$or` arrays, `$not`, and field entries; any
 * other `$` key at node level is a logical operator the faces do not judge
 * (an unknown one is refused by {@link buildNode} by name), and a non-array
 * `$and` / `$or` operand is {@link buildNode}'s to refuse with its own message.
 *
 * The extra step: a NESTED-RELATION object (`{ acct: { region: … } }`, see
 * {@link isNestedRelationSpec}) is descended, where the faces leave one alone
 * because a driver reads it as a deep-equality comparand or another object's
 * condition. Its entries ARE comparisons in their own right — on the related
 * object's fields, which the engine judges with these same faces when it reads
 * that object for the condition (#20887: the condition reaches the engine as
 * written) — so this door judges them first, in its own envelope. The entry is visited as `{ region: … }` at path `where.acct`,
 * which is how the #19888 gate has named that position since it landed, and
 * which the type face renders `where.acct.region` — the path the dotted
 * spelling `{ 'acct.region': … }` gets.
 *
 * Copy-on-write, the contract `normalizeFilterComparandTypes` has: when every
 * `visit` returns the spec it was handed, the SAME reference comes back and
 * nothing is allocated. The type pass returns a narrowed spec (a bigint within
 * 2^53, as its number) and only the nodes on that spec's path are copied, so
 * the caller's object is never edited.
 *
 * One traversal for all three passes of {@link normalizeWhereComparands}, so
 * the passes cannot disagree about which positions a `where` has.
 */
function mapWhereFieldEntries(
  node: unknown,
  path: string,
  visit: (key: string, spec: unknown, path: string) => unknown,
): unknown {
  if (!isFilterObject(node)) return node;
  let out: Record<string, unknown> | undefined;
  for (const [key, spec] of Object.entries(node)) {
    const here = `${path}.${key}`;
    let next: unknown = spec;
    if (key === '$and' || key === '$or') {
      if (Array.isArray(spec)) {
        let copy: unknown[] | undefined;
        spec.forEach((child, index) => {
          const mapped = mapWhereFieldEntries(child, `${here}[${index}]`, visit);
          if (mapped !== child) {
            copy ??= [...spec];
            copy[index] = mapped;
          }
        });
        if (copy) next = copy;
      }
    } else if (key === '$not') {
      next = mapWhereFieldEntries(spec, here, visit);
    } else if (key.startsWith('$')) {
      // A logical operator the faces do not judge — see above.
    } else if (isNestedRelationSpec(spec)) {
      next = mapWhereFieldEntries(spec, here, visit);
    } else {
      next = visit(key, spec, path);
    }
    if (next !== spec) {
      out ??= { ...node };
      out[key] = next;
    }
  }
  return out ?? node;
}

/** {@link mapWhereFieldEntries} for a pass that judges and rewrites nothing. */
function forEachWhereFieldEntry(
  node: unknown,
  path: string,
  visit: (key: string, spec: unknown, path: string) => void,
): void {
  mapWhereFieldEntries(node, path, (key, spec, at) => {
    visit(key, spec, at);
    return spec;
  });
}

/**
 * [#19888] Refuse every LIST in the EQUALITY slot of an object-form `where` —
 * implicit (`{ f: [...] }`) and `$eq` (`{ f: { $eq: [...] } }`) — through the
 * shared comparand-shape face, before any node is built.
 *
 * ## Why
 *
 * Ruling 乙 on #19757 (record 5793368540): 「an array in the implicit-equality
 * slot is refused at the shared face, for every driver at once」. The shared
 * face is `assertListComparandShapes` (`@objectstack/spec/data`). This door
 * met it for the `FilterArray` spelling only, inside `parseFilterAST`; the
 * object spelling went straight to {@link buildNode}, which compiled it four
 * ways, measured on a real engine before this gate:
 *
 *   | `where`                    | compiled to                         | rows |
 *   |---|---|---|
 *   | `{ f: ['a', 'b'] }`        | `f IN (a, b)`, and `{ f: { $in } }` on the engine path | membership |
 *   | `{ f: { $eq: ['a', 'b'] } }` | `f = a` — `b` dropped in silence  | a subset of what was named |
 *   | `{ f: { $eq: [] } }`       | no predicate at all                  | EVERY row |
 *   | `{ f: [] }`                | the FALSE constant                   | none |
 *
 * while `['f', '=', ['a', 'b']]` — the same condition in the array spelling —
 * was already refused `INVALID_FILTER` / 400 by the face. One condition, two
 * answers on one door, and the ObjectQL path laundered the implicit list into
 * a `$in` before the engine's own shared-face seam could see it.
 *
 * ## How
 *
 * The walk mirrors the face's traversal (`$and` / `$or` arrays, `$not`, field
 * entries) with the SAME path seed, `where`, and hands each equality-slot list
 * to the face as a one-entry node. That node carries nothing but the list, so
 * only the face's equality arm can fire: this gate imports the refusal — its
 * `INVALID_FILTER` / 400 envelope, its wording and its `$in` prescription —
 * and none of the face's other arms (list-operator shapes, null members, null
 * ordering comparands, `$between` bounds), which this door does not run and
 * this ruling does not move. The object spelling therefore gets the array
 * spelling's refusal byte for byte.
 *
 * One step past the face: a NESTED-RELATION object (`{ acct: { region: [...] } }`,
 * no `$` key) is descended. The face leaves one alone, because to a driver it
 * is a deep-equality comparand or another object's condition. Here it is the
 * latter, a condition on the related object's own `region`, whose
 * implicit-equality slot is the one the list sits in.
 *
 * It runs before every gate {@link buildNode} reaches, so a list is diagnosed
 * as the list and not by one of its members (`{ f: [1, undefined] }`), the
 * order the face and `read-scope-sql.ts`'s twin use. [#20010] It also runs
 * before the face's OTHER arms, as the first pass of
 * {@link assertWhereComparandShapes}: a `where` carrying both an equality-slot
 * list and another refused shape is answered with the list.
 *
 * ⛔ `$ne` is not judged: the ruling names equality, and `$ne` with a list is
 * #19886's ruling A, carried on that card. The list operators keep their
 * lists, `$in: []` / `$nin: []` included, and every scalar — `null` above all —
 * passes exactly as before.
 *
 * [#20010] Module-private since the draft-data preview calls
 * {@link assertWhereComparandShapes}, which runs this first. [#20035] The
 * preview now reaches both through {@link normalizeWhereComparands}.
 */
function assertNoListInEqualitySlot(node: unknown, path = 'where'): void {
  forEachWhereFieldEntry(node, path, (key, spec, at) => {
    if (Array.isArray(spec)) {
      assertListComparandShapes({ [key]: spec }, undefined, at);
    } else if (isFilterObject(spec) && Array.isArray(spec.$eq)) {
      assertListComparandShapes({ [key]: { $eq: spec.$eq } }, undefined, at);
    }
  });
}

/**
 * [#20010] Hand every field entry of an object-form `where` to the shared
 * comparand-shape face — ALL of its arms, not only the equality one — before
 * any node is built.
 *
 * ## Why
 *
 * `assertListComparandShapes` (`@objectstack/spec/data`) declares itself "the
 * one place that decides whether `$in` / `$nin` / `$between` received a list at
 * all, for every driver", and carries the rulings that carved the null and
 * blank positions onto that same door. Quoted from its docblock:
 *
 * - 2026-08-31 (#13357): "A `null` member of `$in` / `$nin`, and a `null`
 *   `$between` endpoint (#13495's shape), are refused at this door";
 * - 2026-09-01 (#14080): "A `null` comparand of `$gt` / `$gte` / `$lt` /
 *   `$lte` … refused at this door, same envelope, so the divergent cells are
 *   constructively unreachable";
 * - 2026-09-20 (#19071): "`''` and `undefined` are refused, naming the blank
 *   side (MIN / MAX and the index)" — the runtime twin of the schema door's
 *   non-blank endpoint rule.
 *
 * This door met that face for the `FilterArray` spelling only, inside
 * `parseFilterAST`. {@link assertNoListInEqualitySlot} (#19888) carried the
 * equality arm to the object spelling and, by design, none of the others. So
 * one condition got two answers on one door, measured over a real engine
 * before this gate:
 *
 *   | object `where`                   | before                                          |
 *   |---|---|
 *   | `{ s: { $in: ['won', null] } }`  | `s IN ('won', NULL)`, served; the draft preview also served the NULL row |
 *   | `{ a: { $lt: null } }`           | `a < NULL`: no row; the draft preview served every non-NULL row |
 *   | `{ a: { $between: [null, 5] } }` | `a >= NULL AND a <= 5`; the ENGINE path received `$gte: null` and refused it under an operator the author never wrote |
 *   | `{ a: { $between: ['', 5] } }`   | `a >= '' AND a <= 5`, and the engine path ACCEPTED it |
 *   | `{ s: { $in: 'won' } }`          | laundered to `s IN ('won')`: served natively, and ACCEPTED by the engine path as a list |
 *
 * while the `FilterArray` spelling of each row was refused `INVALID_FILTER` /
 * 400 by the face. Every row now answers like the `FilterArray` spelling, with
 * the face's own envelope, wording, path and prescription.
 *
 * ## How
 *
 * Two passes over {@link forEachWhereFieldEntry}'s one traversal. The first is
 * {@link assertNoListInEqualitySlot}, unchanged, so the equality arm keeps the
 * precedence #19888 gave it. The second hands each whole entry to the face as a
 * one-entry node with the same path seed, `where`: the face then reports
 * exactly the path and field it reports on the whole condition, so the object
 * spelling gets the `FilterArray` spelling's refusal byte for byte. A nested
 * relation's entries are handed over too: they are comparisons on the related
 * object's fields.
 *
 * Refusals this door already gave in its own words now give the face's, the
 * same words the `FilterArray` spelling gets: a `$between` that is not a
 * two-element list, a `{ $field }` endpoint, an `undefined` endpoint. The
 * local checks for those in {@link fieldLeaves} stay as that function's own
 * invariants and are no longer reached from this door.
 *
 * ⛔ Not moved:
 *
 * - `$ne` with a list. The face did not judge it yet; #19886's stage 2 put
 *   that refusal on the face, and this gate carried it the day it did, with no
 *   change here. [#21448] The same held for a list at every other scalar
 *   operator (`$gt`, the text operators, the flags): the face's arm for it
 *   reached this door with no change here, so the lowering refuses the list
 *   before any leaf, and no scalar leaf is built from one.
 * - `$in: []` / `$nin: []`, every scalar ordering comparand, a `{ $field }` in
 *   an ordering slot, and `null` in the equality slot (`{ f: null }`,
 *   `$eq: null`, `$ne: null`, the null predicate) all compile as before.
 *
 * [#20035] The comparand-TYPE face runs right after this, in
 * {@link normalizeWhereComparands}; this function stays the SHAPE half of that
 * gate and is module-private since the preview calls the whole gate.
 */
function assertWhereComparandShapes(node: unknown, path = 'where'): void {
  assertNoListInEqualitySlot(node, path);
  forEachWhereFieldEntry(node, path, (key, spec, at) => {
    assertListComparandShapes({ [key]: spec }, undefined, at);
  });
}

/**
 * [#20035] The comparand-TYPE face (`normalizeFilterComparandTypes`,
 * `@objectstack/spec/data`) over every field entry of an object-form `where`,
 * nested-relation entries included. Returns the condition with each bigint
 * within 2^53 narrowed to its number — copy-on-write, so the SAME reference
 * comes back when nothing narrowed — and throws the face's `INVALID_FILTER` /
 * 400 on the first comparand outside the accepted set.
 *
 * Each entry is handed to the face as a one-entry node with the path of the
 * node that holds it, the same hand-over the shape pass makes, so the face
 * reports exactly the path it reports on the whole condition and the object
 * spelling gets the `FilterArray` spelling's refusal byte for byte. A nested
 * relation's entries are handed over too ({@link mapWhereFieldEntries}): the
 * face leaves such an object alone as filter STRUCTURE, and its comparands are
 * literals on the related object's fields like any other.
 */
function normalizeWhereComparandTypes<T>(node: T, path = 'where'): T {
  return mapWhereFieldEntries(node, path, (key, spec, at) =>
    normalizeFilterComparandTypes<Record<string, unknown>>({ [key]: spec }, undefined, at)[key],
  ) as T;
}

// ── [#20040] The null flags' boolean DOMAIN, on every spelling that carries one ──

/**
 * The flags `FieldOperatorsSchema` declares `z.boolean()`, each with what its
 * `true` / `false` asks for (the refusal's prescription): the two null flags
 * and [#20445] the `$empty` operator, which joins the gate with its arm. One
 * table, so a flag cannot be gated without a prescription or described
 * without being gated.
 */
const FLAG_MEANINGS = {
  $null: ['has no value', 'has a value'],
  $exists: ['has a value', 'has no value'],
  $empty: ['is empty by its declared type', 'is not empty'],
} as const satisfies Record<string, readonly [string, string]>;
type BooleanFlagOperator = keyof typeof FLAG_MEANINGS;
const NULL_FLAG_OPERATORS: ReadonlySet<string> = new Set(Object.keys(FLAG_MEANINGS));

function isBooleanFlagOperator(op: string): op is BooleanFlagOperator {
  return NULL_FLAG_OPERATORS.has(op);
}

/** What arrived where a flag's boolean belongs, for the refusal below. */
function describeFlagComparand(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'bigint') return `a bigint (${value}n)`;
  if (Array.isArray(value)) return `an array (${shapePreview(value)})`;
  if (value instanceof Date) return `a Date (${shapePreview(value)})`;
  if (isFieldReference(value)) return `a field reference (${shapePreview(value)})`;
  return `a ${typeof value} (${shapePreview(value)})`;
}

/**
 * [#20040, applying #5347 / #5369] A `$null` / `$exists` flag whose comparand
 * is not a boolean — refused in this door's envelope, `INVALID_FILTER` / 400,
 * with the message kept, because the caller wrote it.
 *
 * ## The rulings, and the faces that already hold them
 *
 * `FieldOperatorsSchema` (`@objectstack/spec/data`) declares both flags
 * `z.boolean()`, and nothing between an authored `where` and this door
 * validates against it: `FilterConditionSchema` types a field entry as
 * `z.unknown()`, and the shared comparand-TYPE face judges a flag as a literal
 * comparand, so a string, a number, `null`, a `Date`, an array or a
 * `{ $field }` reference all pass it. #5347 (`$null`) and #5369 (`$exists`)
 * ruled such a flag REFUSED, in every position and on every backend, because
 * the backends read one in OPPOSITE directions: `driver-sql` compiled IS NULL
 * for anything but `false`, the JS drivers IS NOT NULL for anything but
 * `true`. The faces that hold it: `driver-sql`'s
 * `nonBooleanNullComparandError` / `nonBooleanExistsComparandError`,
 * `driver-memory` and `driver-mongodb`'s `$null` twins, and this package's
 * read-scope compiler (`read-scope-sql.ts`'s `assertBooleanFlagComparands`,
 * #6387) in its own fail-closed envelope.
 *
 * ## What this door did — measured on `8d76c2d38c` (#20040)
 *
 * {@link fieldLeaves} read the flag by IDENTITY (`=== true` for `$null`,
 * `=== false` for `$exists`), so every other value lowered to `set`, IS NOT
 * NULL, on every face: native execute, the `/analytics/sql` echo, the ObjectQL
 * engine path (which received `{ f: { $ne: null } }`) and both HTTP routes
 * (200). `{ $null: 'true' }` therefore asked for the rows it excludes, and
 * `{ $exists: 'false' }` for the rows it keeps. The whole table is in
 * `where-boolean-flag-refusal.test.ts`.
 *
 * ## Why a local check, and not an import
 *
 * No package this one depends on at runtime publishes a predicate or a
 * sentence for this refusal (`@objectstack/spec`, `core` and `types` carry
 * none), and a driver is not a dependency to take for one `typeof`. The main
 * clause is `driver-sql`'s, word for word through "(true or false)", so one
 * condition reads one way wherever it is refused; the rest names what THIS
 * door used to do. The message carries no tracker number (a runtime string).
 */
function nonBooleanFlagError(op: BooleanFlagOperator, field: string, path: string, value: unknown): Error {
  const [whenTrue, whenFalse] = FLAG_MEANINGS[op];
  return invalidFilterError(
    `[analytics] Operator "${op}" on field "${field}" requires a boolean comparand (true or false). ` +
      `Received ${describeFlagComparand(value)} at ${path}. @objectstack/spec FieldOperatorsSchema ` +
      `declares ${op} as a boolean, and a non-boolean is refused rather than coerced because the ` +
      `backends read one in OPPOSITE directions — one as IS NULL, another as IS NOT NULL. This ` +
      `analytics filter used to read every non-boolean $null / $exists as IS NOT NULL, so the string ` +
      `"true" and the string "false" asked for the same rows. Write the boolean itself: "${op}": true matches rows ` +
      `whose "${field}" ${whenTrue}, "${op}": false rows whose "${field}" ${whenFalse}. The filter was ` +
      `NOT applied.`,
  );
}

/**
 * [#20040] Refuse every non-boolean `$null` / `$exists` flag of an object-form
 * `where`, at any depth, before any node is built.
 *
 * Over {@link forEachWhereFieldEntry}'s one traversal, so the flags are found in
 * exactly the positions the shared faces judge — `$and` / `$or` members,
 * `$not`, field entries, and a nested relation's entries — and reported at the
 * path those faces give them (`where.acct.stage.$null`). The field named is the
 * entry's own key.
 *
 * ## Why before any lowering, and not at the identity read in `fieldLeaves`
 *
 * Two readers see the flag before that read does. The shared lowering
 * (`lowerFilterCondition`, run by {@link normalizeAnalyticsFilterTree} before
 * {@link buildNode}) classifies every field spec under a `$not` by its NULL
 * polarity, which reads the flag, and the draft preview evaluates the condition
 * {@link normalizeWhereComparands} returns without ever reaching `fieldLeaves`.
 * A gate here answers all of them, and the preview then refuses this cell in
 * the published door's words. `read-scope-sql.ts` placed its twin at its one
 * compile road for the same reason.
 *
 * ## Order, measured against the neighbouring gates
 *
 * - AFTER the shape and type faces. A flag the type face refuses (`undefined`,
 *   a plain object, a `Map`, a bigint beyond 2^53) keeps the face's sentence,
 *   the one the `FilterArray` spelling and the engine seam give, and a shape or
 *   type defect elsewhere in the same `where` is answered first.
 * - BEFORE everything {@link buildNode} reaches: the #6386 `undefined` gate
 *   (which skips both flags by name, so the two never judge one value), the
 *   #5240 zero-operator and #6444 mixed-wrapper refusals, and the unsupported
 *   operator. A `where` carrying a non-boolean flag and one of those defects is
 *   answered with the flag, in the same envelope; the type face took the same
 *   precedence over #6444 in #20035.
 *
 * It judges the author's condition, not the type face's narrowed copy, so a
 * bigint flag is reported as the bigint that was written. The verdict is the
 * same either way: a narrowed bigint is a number, and a number is not a boolean.
 *
 * The `FilterArray` spelling needs no pass of its own: `parseFilterAST` lowers
 * `is_null` / `is_not_null` to a hard-coded boolean by operator NAME, refuses
 * `$null` / `exists` as array operators, and `isFilterAST` refuses an embedded
 * object, so no flag value arrives through it.
 */
function assertBooleanNullFlags(node: unknown, path = 'where'): void {
  forEachWhereFieldEntry(node, path, (key, spec, at) => {
    if (!isFilterObject(spec)) return;
    for (const [op, value] of Object.entries(spec)) {
      if (!isBooleanFlagOperator(op) || typeof value === 'boolean') continue;
      throw nonBooleanFlagError(op, key, `${at}.${key}.${op}`, value);
    }
  });
}

/**
 * [#28945] A RETIRED filter operator (`$regex`, `$options`, every key of
 * `RETIRED_FILTER_OPERATORS` in `@objectstack/spec/data`) in a field constraint,
 * refused in this door's envelope with the retirement's own prescription.
 *
 * The data door answers `{ name: { $regex: 'acme' } }` with "… is RETIRED …
 * Write "$icontains" instead", and the D3 retirement entry
 * `filter-regex-options-retired` promises that answer everywhere. This door
 * fell through to {@link fieldLeaves}' unsupported-operator list instead: the
 * right envelope, but a vocabulary list where the author needs the one-line
 * fix, on the door that serves stored dashboard widget filters.
 *
 * The sentence is the data door's, built the way each of its faces builds it
 * (`driver-memory`'s and `driver-sql`'s `retiredFilterOperatorError`,
 * `driver-mongodb`, `driver-turso`'s remote transport, `objectql`'s `having`):
 * a lead-in naming the operator and the field, ` Write "TO" instead.`, then
 * `RETIRED_FILTER_OPERATORS[op].why` VERBATIM, then every OTHER retired key of
 * the same constraint, because `{ $regex: '^acme', $options: 'i' }` is ONE
 * mistake with ONE fix. No word of the prescription is this package's: the
 * spec table is the only place it is written. None of those builders is
 * exported from a package this one depends on (a driver is the wrong direction
 * for a dependency), so the lead-in is composed here the way each of them
 * composes its own: `driver-sql`'s (the data door on a SQL stack) word for
 * word, less its "by this driver".
 *
 * The lead-in names no path, on purpose: a client reads at most 500 characters
 * of a refusal (`CLIENT_MESSAGE_MAX`, `@objectstack/types`), and the table's
 * `why` puts everything the author must WRITE in its opening sentences for
 * exactly that budget (#27098). A path deep in an `$or` would push those
 * sentences past the cut; the field name is what the author repairs.
 *
 * Returns `null` when `op` is not retired, so an unknown operator keeps the
 * generic list {@link fieldLeaves} gives it.
 */
function retiredFilterOperatorError(op: string, field: string, siblings: readonly string[]): Error | null {
  const guidance = RETIRED_FILTER_OPERATORS[op];
  if (!guidance) return null;
  const replacement = guidance.to ? ` Write "${guidance.to}" instead.` : '';
  const alsoRetired = siblings.filter((key) => key !== op && RETIRED_FILTER_OPERATORS[key]);
  const also = alsoRetired.length
    ? ` The same field constraint also carries the retired ` +
      `${alsoRetired.map((key) => `"${key}"`).join(', ')} — one "${guidance.to}" replaces the whole ` +
      `shape, so this is ONE mistake with ONE fix, not one per key.`
    : '';
  return invalidFilterError(
    `[analytics] Filter operator "${op}" on field "${field}" is RETIRED and is no longer evaluated.` +
      `${replacement} ${guidance.why}${also}`,
  );
}

/**
 * [#28945] Refuse every retired operator of an object-form `where`, at any
 * depth, before any node is built — see {@link retiredFilterOperatorError} for
 * the sentence.
 *
 * Over {@link forEachWhereFieldEntry}'s one traversal, so a retired key is
 * found in exactly the positions the shared faces judge (`$and` / `$or`
 * members, `$not`, field entries, a nested relation's entries). It is the LAST
 * pass of
 * {@link normalizeWhereComparands}, so every face of this package answers it
 * from the one call: the native execute, the `/analytics/sql` echo, the
 * ObjectQL engine path (all through {@link lowerAnalyticsWhere}) and the draft
 * preview (which calls {@link normalizeWhereComparands} itself, ahead of its
 * own operator vocabulary). Last, so no refusal this door already gave moves:
 * a shape, type or flag defect anywhere in the same `where` is still answered
 * first, and the only cell that changes is the one that fell to the
 * unsupported-operator list. The `FilterArray` spelling needs no pass: it has
 * no retired operator name (`isFilterAST` refuses one before lowering).
 */
function assertNoRetiredOperators(node: unknown, path = 'where'): void {
  forEachWhereFieldEntry(node, path, (key, spec) => {
    if (!isFilterObject(spec)) return;
    // Only `$`-keys reach the table: none of them is an `Object.prototype`
    // member, so the plain lookup the data door's builders use is exact here.
    const ops = Object.keys(spec).filter((k) => k.startsWith('$'));
    for (const op of ops) {
      const refusal = retiredFilterOperatorError(op, key, ops);
      if (refusal) throw refusal;
    }
  });
}

/**
 * [#20035] The analytics `where` door's comparand gate: the shared
 * comparand-SHAPE face, then the shared comparand-TYPE face, on an object-form
 * condition, before any node is built. Returns the condition to lower — the
 * type face's copy-on-write narrowing applied — and throws on the first
 * refused comparand. [#20040] A third pass follows the two faces:
 * {@link assertBooleanNullFlags}, the `$null` / `$exists` boolean domain
 * (#5347 / #5369), which neither face judges.
 *
 * ## Why
 *
 * The maintainer's ruling on #7872 (2026-08-12) defines the accepted comparand
 * type set as `string | number | bigint | boolean | null | Date` and
 * 「refuses everything else loudly at the compile face」. `parseFilterAST` runs
 * the type face on everything it returns, and the engine's seam runs it on
 * every object-form `where`; so the `FilterArray` spelling of this door, and
 * the ObjectQL engine path behind it, have refused an off-set comparand since
 * #7872. The object spelling never met it. Measured on a real engine before
 * this gate (recorded on the branch as `4e1cd13aac`):
 *
 *   | object `where`                     | before                                               |
 *   |---|---|
 *   | `{ stage: { $ne: { a: 1 } } }`     | native bound the JSON text `'{"a":1}'` and served EVERY row; the `/analytics/sql` echo answered `DATABASE_ERROR` / 500; the draft preview served every row |
 *   | `{ amt: { $between: [{ a: 1 }, 5] } }` | `amt >= '{"a":1}' AND amt <= 5`; the engine path refused it as a `$gte` the author never wrote |
 *   | `{ stage: { $in: [Uint8Array] } }` | native bound the JSON text `'{"0":1,"1":2}'`, not a blob: no row |
 *   | `{ stage: new Uint8Array(…) }`     | flattened as a nested relation, `stage.0 = 1 AND stage.1 = 2`: native 500 |
 *   | `{ amt: { $gt: 2n ** 60n } }`      | bound as-is: no row; the engine path refused it |
 *   | `{ amt: { $gt: 2n } }`             | the right rows on every published face, but the draft preview ordered the bigint as TEXT and lost `amt = 10` |
 *   | `{ stage: { $null: undefined } }`  | lowered to `set` (IS NOT NULL) |
 *
 * while the `FilterArray` spelling and the engine seam refused each of them
 * `INVALID_FILTER` / 400 in the type face's words. Every row now answers like
 * the `FilterArray` spelling: refused in the face's own envelope, wording and
 * path, or — the bigint within 2^53 — narrowed to its number, which is the
 * condition every face of this door then lowers.
 *
 * ## How
 *
 * The order is `parseFilterAST`'s and the engine seam's: the shape face first
 * ({@link assertWhereComparandShapes}, over the whole condition), then the type
 * face ({@link normalizeWhereComparandTypes}, over the whole condition), both
 * over {@link mapWhereFieldEntries}' one traversal, before {@link buildNode}
 * reads anything. So a condition carrying a shape defect and a type defect is
 * answered with the shape one, as on the other spelling, and every refusal
 * this door gave in its OWN words for a position the type face judges now
 * reads in the face's words:
 *
 * - an `undefined` comparand (#6386's sentence) — implicit, under an operator,
 *   as a list member, and under the `$null` / `$exists` flags, which the face
 *   judges as literal comparands (its operator split, reconciled against
 *   `FieldOperatorsSchema` by the face's own test);
 * - a plain object, a `Map`, a binary or a class instance as an `$in` / `$nin`
 *   member or a LIKE-family comparand (#5234's two sentences);
 * - a mixed `$` / non-`$` wrapper whose operator carries a refused comparand
 *   (#6444's order: the comparand is now diagnosed first).
 *
 * The door's own gates stay as {@link fieldLeaves}' invariants and keep the
 * positions the face does not judge: an array or a `{ $field }` reference as a
 * list member or a LIKE comparand (#5234 / #7598 wording), and an `undefined`
 * inside an array comparand or under an operator outside the vocabulary
 * (#6386 wording). [#21448] Less one position: an ARRAY at a scalar operator —
 * a LIKE comparand included — is the shape face's refusal now, so an array
 * comparand reaches those gates only as a list member or under an operator
 * outside the vocabulary.
 *
 * ## Binary is reconciled, not kept as a local extra
 *
 * `comparand-shape.ts`' `isBindableComparand` records binary as this package's
 * local admission (#8186), and the face's docblock allows a door "its recorded
 * driver-local extras — binary bindables … declared at the use site". Measured,
 * this door never delivered it: the native path bound a binary as JSON text
 * (`toSqlBindValue`), the echo bound the raw buffer against the same text
 * column, `$ne` then served every row, the implicit spelling compiled to a
 * dotted member no object has, and the engine path and the `FilterArray`
 * spelling refused it. No producer can send one over REST (JSON has no binary
 * type), and no in-repo caller builds one into an analytics `where`. So the
 * door refuses it with the face; the read-scope door's use of that predicate
 * is a different door and is not moved here (it refuses binary too, with the
 * same face after its own gates, since #20018).
 *
 * EXPORTED for the one other face in this package that evaluates a `where`
 * without this door: the draft-data preview (`preview-evaluator.ts`), which
 * calls it so a drafted chart refuses what the published one refuses, and
 * evaluates the narrowed condition the published one lowers.
 */
export function normalizeWhereComparands<T>(node: T, path = 'where'): T {
  // [ADR-0155 D4, plan step 5] A fixed-read leaf first, in its own envelope.
  refuseFixedReadLeafInWhere(node, path);
  assertWhereComparandShapes(node, path);
  const narrowed = normalizeWhereComparandTypes(node, path);
  // [#20040] Then the null flags' boolean domain, before any node is built —
  // see {@link assertBooleanNullFlags} for the order and why it is here.
  assertBooleanNullFlags(node, path);
  // [#28945] Then a retired operator, with the retirement's prescription — see
  // {@link assertNoRetiredOperators} for why it is the last pass.
  assertNoRetiredOperators(node, path);
  return narrowed;
}

/** The evaluator this module's fixed-read-leaf refusal names. */
const WHERE_FIXED_READ_LEAF_EVALUATOR = 'service-analytics where';

/**
 * [ADR-0155 D4, plan step 5: compile surface 2] Refuse a fixed-read leaf
 * (`SharedRecordIds`) anywhere in an analytics query's `where`, either
 * spelling, in ADR-0139 D3's envelope (`INTERNAL_ERROR` / 500), before any
 * other gate reads the condition.
 *
 * A leaf reaches analytics only in the read scope (`ctx.getReadScope`), which
 * its own door judges (`read-scope-sql.ts#assertReadScopeComparandsRunnable`).
 * A `where` names no brand, and no request can spell the leaf (its brand is a
 * symbol no JSON keeps), so a leaf here is the in-process code that put it
 * there. Without this pass the face answered it three ways, none of them the
 * leaf's own: `{ id: { $in: leaf } }` the shape door's `INVALID_FILTER` / 400,
 * whose message printed the leaf's inputs; a bare `{ id: leaf }`, and the
 * array form's `=`, a relation condition on `id` built from the leaf's fields.
 * The message names the leaf by its name and table only. Unlogged: the face
 * holds no logger, as `parseFilterAST` holds none.
 */
function refuseFixedReadLeafInWhere(node: unknown, path: string): void {
  const onPath = new Set<object>();
  const find = (value: unknown, at: string): { at: string; leaf: unknown } | null => {
    if (isFixedReadLeaf(value)) return { at, leaf: value };
    if (isComposedReadableIds(value)) return find(value.scope, `${at}.scope`);
    // Plain objects and lists only: a filter is built from those, and a leaf
    // inside anything else (a Date, a Buffer) is no position at all.
    if (value === null || typeof value !== 'object' || onPath.has(value)) return null;
    const proto = Object.getPrototypeOf(value);
    if (!Array.isArray(value) && proto !== Object.prototype && proto !== null) return null;
    onPath.add(value);
    try {
      const entries: [string, unknown][] = Array.isArray(value)
        ? value.map((item, i) => [`${at}[${i}]`, item])
        : Object.keys(value).map((key) => [`${at}.${key}`, (value as Record<string, unknown>)[key]]);
      for (const [step, item] of entries) {
        const found = find(item, step);
        if (found) return found;
      }
      return null;
    } finally {
      onPath.delete(value);
    }
  };
  const found = find(node, path);
  if (found === null) return;
  throw fixedReadLeafRefusal(
    WHERE_FIXED_READ_LEAF_EVALUATOR,
    `${describeFixedReadLeaf(found.at, found.leaf)}, which an analytics query's where admits in no position: ` +
      'a fixed-read leaf reaches analytics only in the read scope, as { id: { $in: leaf } } (ADR-0155 D1, D4). ' +
      'The query was NOT run, rather than read the leaf as a comparand or a relation condition. Remove the leaf ' +
      'from the where and let the read scope carry it.',
  );
}

/**
 * Lower an analytics query's `where` to the CANONICAL `FilterCondition` object,
 * before any node is built. `null` when the query carries no `where`.
 *
 * Extracted from {@link normalizeAnalyticsFilterTree} for #5353's second reader
 * (`inferCubeFromQuery`, which needs the lowered condition's own KEYS rather
 * than the compiled tree's leaves — see that function for why the two readers
 * want different views of one filter). The three arrival answers documented on
 * {@link normalizeAnalyticsFilterTree} are all decided HERE; that function is
 * now this lowering plus {@link buildNode}.
 *
 * Keeping the lowering in ONE place is the point of the extraction. The
 * alternative — a second `isFilterAST`/`parseFilterAST` call at the new reader —
 * is how "the shape the cube was minted from" and "the shape that reached SQL"
 * drift apart, and both refusal paths below would then have had to be
 * re-derived to stay in step.
 */
export function lowerAnalyticsWhere(
  query: { where?: unknown } | unknown,
): Record<string, unknown> | null {
  if (!query || typeof query !== 'object') return null;
  const where = (query as { where?: unknown }).where;
  if (!where || typeof where !== 'object') return null;

  if (Array.isArray(where)) {
    // (1) `[]` is "no filter", not a failed filter.
    if (where.length === 0) return null;
    // [ADR-0155 D4, plan step 5] A fixed-read leaf in either spelling, before
    // `parseFilterAST` lowers an `=` comparand by reference.
    refuseFixedReadLeafInWhere(where, 'where');
    // (3) Not a shape `parseFilterAST` can express.
    if (!isFilterAST(where)) throw filterArrayNotLowerableError(where);
    // (2) The declared path.
    const condition = parseFilterAST(where);
    if (!condition || typeof condition !== 'object' || Array.isArray(condition)) {
      // Unreachable by construction — `isFilterAST` accepted the shape, so
      // `parseFilterAST` has a lowering for it. Loud rather than silent for the
      // same reason the engine door is: the failure mode of the two spec
      // functions disagreeing is a dropped predicate, i.e. every row.
      throw invalidFilterError(
        `[analytics] filter array ${JSON.stringify(where)} passed isFilterAST() but ` +
        `parseFilterAST() lowered it to ${JSON.stringify(condition)}. Refusing rather than ` +
        `charting the dataset unfiltered: a filter array is lowered at every door or refused, ` +
        `never dropped.`,
      );
    }
    return condition as Record<string, unknown>;
  }

  // [#19888, #20010] The object spelling meets the shared comparand-shape face
  // here — the equality arm first, then every other arm — the way the array
  // spelling met it inside `parseFilterAST` just above. [#20035] Then the
  // shared comparand-TYPE face, in `parseFilterAST`'s order; its RETURN value
  // is the condition lowered from here on (a bigint within 2^53 narrowed to its
  // number, copy-on-write), exactly as the engine seam lowers its own.
  return normalizeWhereComparands(where as Record<string, unknown>);
}

/**
 * The FIELD KEYS a lowered `FilterCondition` names in its top-level
 * CONJUNCTION — `$and` descended through, `$or` / `$not` deliberately not.
 *
 * # Why a conjunction walker and not {@link collectFilterLeaves}
 *
 * This answers a VOCABULARY question, not a predicate question: #5353's caller
 * mints an ad-hoc cube's `dimensions` from the `where`, and the rule that bag
 * has always followed is "the `where`'s own top-level keys are field names".
 * `collectFilterLeaves` answers a different question (every member the compiled
 * predicate binds, structure discarded) and substituting it here would have
 * changed three behaviours #5353 does not ask about — see the caller's note.
 *
 * `$and` is descended because the LOWERING ITSELF introduces it: a flat filter
 * array `[[a,…],[b,…]]` is the array spelling of the object `{a…, b…}`, and
 * `parseFilterAST` lowers it to `{$and: [{a…}, {b…}]}`. Without descending, the
 * two spellings of one filter would still mint two different cubes — the whole
 * defect. Conjunction is associative and flat, so nested `$and`s are descended
 * too; recursing at all is safe here precisely because every entry of one
 * object ANDs with its siblings at every depth (`buildNode`'s rule).
 *
 * `$or` / `$not` are NOT descended, and both spellings agree on that today:
 * `{$or: […]}` and `["or", …]` each contribute no key. Reading a disjunction's
 * branches as cube dimensions is a separate question from #5353's asymmetry —
 * and answering it would force a policy on DOTTED members that #5739 owns.
 */
export function conjunctFieldKeys(condition: Record<string, unknown>): string[] {
  const keys: string[] = [];
  const walk = (cond: Record<string, unknown>): void => {
    for (const [key, value] of Object.entries(cond)) {
      if (key === '$and' && Array.isArray(value)) {
        for (const child of value) {
          if (isFilterObject(child)) walk(child);
        }
        continue;
      }
      // Every other `$` key is a combinator this walk does not enter (`$or`,
      // `$not`) or an operator that belongs to a field ENTRY, not to the
      // condition — neither names a field here.
      if (key.startsWith('$')) continue;
      keys.push(key);
    }
  };
  walk(condition);
  return keys;
}

/**
 * Normalize an analytics query's `where` into the tree the strategies compile.
 * `null` when the query carries no `where` — i.e. no constraint.
 *
 * `where` is declared a `FilterCondition` (`AnalyticsQuerySchema`), and the
 * object form is the whole of the contract downstream. An ARRAY nevertheless
 * arrives — it is the `FilterArray` authoring sugar four published contracts
 * teach, and analytics is a door into the runtime like any other — so it is
 * LOWERED by {@link lowerAnalyticsWhere} (#5334, on #5158's ruling C), giving
 * the same three answers `ObjectQL`'s six entry points give since #5329:
 *
 * 1. `[]` — "no filter", not a failed filter: `null`, the same reading every
 *    layer gives it (the engine door DELETES the key; `parseFilterAST([])` is
 *    `undefined`). No predicate is emitted and no error is raised.
 * 2. A well-formed `FilterArray` — lowered through `parseFilterAST` and
 *    compiled by {@link buildNode}, so the author gets the SAME rows either
 *    spelling produces. `isFilterAST` gates first so the operator vocabulary is
 *    checked before `parseFilterAST`'s lenient `$${op}` fallback can turn a
 *    misspelling into a `$sounds_like` condition nothing executes.
 * 3. Anything else array-shaped — REFUSED, loudly. Before #5334 all three of
 *    these arrivals answered the same way: `return null`, which for (2) and (3)
 *    means the predicate VANISHED and the chart was drawn over every row.
 *
 * Lowering rather than refusing outright is what keeps ONE dashboard's
 * metadata meaning one thing: the same `where` on a plain `find()` already
 * lowers at the engine door (#5329), so refusing it here would have forked the
 * product by which face read the metadata.
 *
 * ## The shared lowering (ADR-0053 D-D1, amended 2026-09-30 — #5930 step 3)
 *
 * This is the analytics `where` door's seam for F10, the amendment's item 2:
 * the condition {@link lowerAnalyticsWhere} admitted — after both shared
 * comparand faces, on either spelling — is lowered by `lowerFilterCondition`
 * before {@link buildNode} reads it, so every compiler of the tree (the native
 * SQL, the `/analytics/sql` echo, and the ObjectQL hand-off to the engine)
 * reads one lowered condition. Filter tokens resolve upstream of every path
 * that reaches here, so the lowering meets a resolved date macro (item 3).
 *
 * `lowering` is the caller's column-type reader (item 7), and it is REQUIRED,
 * so no compile site can reach the tree without deciding it: a strategy passes
 * the member's declared type through its context's `declaredFieldType` hook
 * ({@link declaredDatetimeLowering}, which also states how that strategy reads
 * a column the hook cannot name), and a position that only collects members
 * passes {@link NO_DATETIME_COLUMNS}. {@link lowerAnalyticsWhere}
 * itself stays un-lowered: its other readers ask about the AUTHORED condition
 * (the keys an ad-hoc cube is minted from, the routing detectors), not about
 * the predicate that runs.
 *
 * Every member reader downstream (`collectFilterLeaves`, `assertWhereFields`)
 * reads this same lowered tree, so "the member the gate saw" stays "the column
 * that reached SQL" — the lowering's NULL guards name the member they guard.
 */
export function normalizeAnalyticsFilterTree(
  query: { where?: unknown } | unknown,
  lowering: FilterLoweringOptions,
): NormalizedFilterNode | null {
  const condition = lowerAnalyticsWhere(query);
  if (!condition) return null;
  return buildNode(lowerFilterCondition(shieldNestedRelations(condition), lowering));
}

/**
 * [#20887] The nested-relation conditions a `where` carries, held OUT of the
 * shared lowering: each stands in the lowered condition as a sentinel spec
 * registered here, and {@link fieldLeaves} turns the sentinel back into the
 * `relation` node carrying the author's condition, as written.
 *
 * Why the lowering must not read the condition itself: it is not a door, and it
 * reads every field key as a column of THIS object. Under a `$not` it would
 * guard the relation column (`{ owners: { $null: false } }`) before anything
 * knows which related ids match — a guard the engine adds itself, over the
 * `$in` / `$contains` it lowers the condition to, and one this package's engine
 * hand-off spells `$ne: null`, which the SQL driver refuses over a multi-valued
 * relation's JSON column (measured: `{ $not: { owners: { region: 'NA' } } }`
 * answered `INVALID_FILTER` where the engine answers its rows). And the
 * condition's own comparands belong to the related object, whose declared
 * types the engine reads when it lowers them.
 *
 * The sentinel is `{ $exists: true }`, a fresh object per condition: TOTAL for
 * a row with no value, so the lowering neither guards nor rewrites it and hands
 * it on by reference, and it names no column as required (only an exact
 * `{ $null: false }` does). Copy-on-write, like the lowering: a condition with
 * no nested relation comes back as the same object.
 */
const NESTED_RELATION_SENTINELS = new WeakMap<object, Record<string, unknown>>();

function shieldNestedRelations(node: Record<string, unknown>): Record<string, unknown> {
  let out: Record<string, unknown> | undefined;
  const replace = (key: string, value: unknown): void => {
    out ??= { ...node };
    out[key] = value;
  };
  for (const [key, spec] of Object.entries(node)) {
    if (key === '$and' || key === '$or') {
      if (!Array.isArray(spec)) continue;
      let copy: unknown[] | undefined;
      spec.forEach((child, index) => {
        if (!isFilterObject(child)) return;
        const shielded = shieldNestedRelations(child);
        if (shielded !== child) {
          copy ??= [...spec];
          copy[index] = shielded;
        }
      });
      if (copy) replace(key, copy);
      continue;
    }
    if (key === '$not') {
      if (!isFilterObject(spec)) continue;
      const shielded = shieldNestedRelations(spec);
      if (shielded !== spec) replace(key, shielded);
      continue;
    }
    if (key.startsWith('$') || !isNestedRelationCondition(spec)) continue;
    const sentinel = { $exists: true };
    NESTED_RELATION_SENTINELS.set(sentinel, spec);
    replace(key, sentinel);
  }
  return out ?? node;
}

/**
 * [ADR-0053 D-D1, amended — #5930 step 3] The shared lowering's reader for a
 * position that need not, or must not, rewrite a bound: no member is a
 * `datetime` column, so the whole-day rule and the `$between` split rewrite
 * nothing and every bound reaches its face as written; the NULL-polarity guards
 * apply all the same (they do not depend on the type).
 *
 * Two kinds of position use it. A reader that collects MEMBERS rather than
 * compiling (`assertWhereFields`, the cross-object envelope check): the two
 * type-scoped rules never change which member a leaf names. And the draft
 * preview, which evaluates drafted rows and is handed no declared type; its own
 * bound copy (`lteBound`) keeps the whole-day rule until its deletion lands.
 *
 * [#5930 step 4] ⛔ Not a strategy whose host cannot name a column's type: see
 * {@link declaredDatetimeLowering}'s `undeclared` argument.
 */
export const NO_DATETIME_COLUMNS: FilterLoweringOptions = Object.freeze({
  isDatetimeColumn: () => false,
});

/**
 * Item 7's type-blind reading: the lowering is handed no reader, so its two
 * type-scoped rules apply to every column.
 */
const TYPE_BLIND: FilterLoweringOptions = Object.freeze({});

/**
 * How a strategy's lowering reads a column whose declared type its host cannot
 * name (no `declaredFieldType` hook, or a hook answering no type for it).
 *
 * - `'type-blind'` — ADR-0053 D-D1 item 7's reading for a seam that cannot read
 *   the declaration: the whole-day rule and the `$between` split apply to that
 *   column (sound on `Field.date` text, where `< next-day` orders exactly as
 *   `<= day`). For a face that is the LAST seam before its statement runs,
 *   where nothing downstream reads the declaration.
 * - `'as-written'` — leave that column's bounds as written, for a face whose
 *   filter is handed to a seam that does read the declaration: the ObjectQL
 *   engine's `where` seam, which lowers it again with the object's own field
 *   map (and itself applies item 7's type-blind reading to an object with no
 *   field map).
 */
export type UndeclaredColumnReading = 'type-blind' | 'as-written';

/**
 * [ADR-0053 D-D1, amended — #5930 steps 3 and 4] A strategy's column-type reader
 * for the shared lowering (item 7): a `where` member is a `datetime` column when
 * the host's declared-type hook says the column it binds against is one —
 * `type === 'datetime'`, the test `SqlDriver` indexes `datetimeFields` by and
 * the engine seam reads. `target` resolves a member to its (object, column)
 * exactly as the strategy's own compile path resolves it, so the question is
 * asked of the column the predicate will read.
 *
 * The hook is the context's optional `declaredFieldType` — the one
 * `nonTextColumnResolver` asks; the production composition answers it from the
 * engine's registry (`AnalyticsServiceConfig.sourceFieldMeta`). A column the
 * hook declares is read by its declaration. A column it cannot name (no hook,
 * or no type for that column) is read as `undeclared` says
 * ({@link UndeclaredColumnReading}), so each strategy states which seam owns the
 * column's type rather than inheriting one silent default.
 *
 * [ADR-0053 D-D1 items 13-14] `timezone` is the zone a bare day is read in on a
 * column the hook DECLARES `datetime`: the query's own, else the context's
 * ({@link queryDayZone}). A column the hook cannot name never takes it, whatever
 * `undeclared` says.
 *
 * This reader is the whole of the whole-day rule on the strategies' `where`,
 * measure-filter, dataset-scope and `dateRange` positions: no strategy keeps a
 * whole-day copy of its own since #5930 step 4.
 */
export function declaredDatetimeLowering(
  ctx: StrategyContext,
  target: (member: string) => { object: string; field: string },
  undeclared: UndeclaredColumnReading,
  timezone: string | undefined,
): FilterLoweringOptions {
  const declared = (ctx as DatasetScopedStrategyContext).declaredFieldType;
  if (typeof declared !== 'function') return undeclared === 'type-blind' ? TYPE_BLIND : NO_DATETIME_COLUMNS;
  const typeOf = (member: string): string | undefined => {
    const { object, field } = target(member);
    return declared.call(ctx, object, field);
  };
  return {
    isDatetimeColumn: (member) => {
      const type = typeOf(member);
      if (typeof type !== 'string' || type === '') return undeclared === 'type-blind';
      return type === 'datetime';
    },
    ...(timezone ? { dayZone: { timezone, isDeclaredDatetimeColumn: (member) => typeOf(member) === 'datetime' } } : {}),
  };
}

/**
 * [ADR-0053 D-D1 item 14] The zone a query's bare days are read in: the one it
 * names for itself, the zone its buckets are in, else its context's.
 */
export function queryDayZone(query: { timezone?: string }, ctx: StrategyContext): string | undefined {
  return query.timezone || ctx.context?.timezone;
}

/**
 * [#27172] Is the column a `timeDimensions[].dateRange` member binds against
 * declared `date`? Asked of the same hook and the same target as
 * {@link declaredDatetimeLowering}, for `dateRangeWindowBounds`
 * (`dataset-executor.ts`): a resolved preset filters a `date` column by the
 * reference zone's calendar days, and every other column by its instants.
 * A column the host cannot name a type for answers `false`, which keeps the
 * instants it was filtered by before.
 */
export function declaredDateColumn(
  ctx: StrategyContext,
  target: (member: string) => { object: string; field: string },
): (member: string) => boolean {
  const declared = (ctx as DatasetScopedStrategyContext).declaredFieldType;
  if (typeof declared !== 'function') return () => false;
  return (member) => {
    const { object, field } = target(member);
    return declared.call(ctx, object, field) === 'date';
  };
}

/**
 * [ADR-0053 D-D1 item 8, amended — #5930 step 4] A `timeDimensions[].dateRange`
 * window as the tree the strategies compile: the `{ $gte, $lte }` pair (or the
 * `{ $gte, $lt }` pair of a resolved preset that stops before its end) on the
 * window's member, through the same shared lowering, with the same reader, as
 * the strategy's `where`.
 *
 * So an explicit window's bare-day end takes the whole-day rule exactly where
 * a `where` bound on the same member would — on a `datetime` column, or one
 * whose type the reader cannot name — and nowhere else, and on the last
 * supported day the end is dropped. A resolved preset's ends are instants,
 * which the lowering never widens. The window's own door (the preset
 * vocabulary, `explicitDateRangeWindow`) has already judged the bounds, so the
 * `where` door's comparand faces do not run here: this changes what a window
 * means on no input it accepts.
 */
export function normalizeDateRangeWindow(
  member: string,
  bounds: Record<string, unknown>,
  lowering: FilterLoweringOptions,
): NormalizedFilterNode | null {
  return buildNode(lowerFilterCondition({ [member]: bounds }, lowering));
}

/**
 * Every leaf in the tree, structure discarded.
 *
 * For asking WHICH MEMBERS a filter touches — the cross-object envelope check
 * is the caller. Never for building a predicate: the leaves of an `$or` read
 * as a conjunction here, so compiling from this list would turn `a OR b` into
 * `a AND b`. Use {@link normalizeAnalyticsFilterTree} for that.
 */
export function collectFilterLeaves(
  node: NormalizedFilterNode | null,
): NormalizedAnalyticsFilter[] {
  if (!node) return [];
  if (node.kind === 'leaf') return [{ member: node.member, operator: node.operator, values: node.values }];
  // [#20887] A nested-relation condition constrains the relation FIELD of the
  // queried object — the member it names here. The related object's fields in
  // it are the engine's to judge, as the caller, when it reads that object.
  if (node.kind === 'relation') return [{ member: node.member, operator: 'relation', values: [] }];
  // A boolean constant names no member — it constrains rows, not columns — so
  // it contributes nothing to the cross-object envelope check. The empty
  // `$nin`'s TRUE names its member too, and is not read here: the shared
  // lowering always puts a leaf on the same member beside the `$nin`, so every
  // gate already reads that member for it. Outside a `$not` that is the
  // `notSet` leaf of the NULL escape every `$nin` is wrapped in; inside one it
  // is that escape's leaf, or for a mixed spec the `set` leaf of a
  // `$null: false` requirement (its own conjunct, or the enclosing one that
  // already requires the field). See the `const` arm of `NormalizedFilterNode`.
  if (node.kind === 'const') return [];
  if (node.kind === 'not') return collectFilterLeaves(node.child);
  return node.children.flatMap(collectFilterLeaves);
}

/**
 * [#5526] Put one comparand into a form a SQL driver can BIND. One-way, and the
 * only stringification left in this module's value path.
 *
 * This replaces `coerceFilterValueForSql` / `coerceFilterValueForObjectQL`, and
 * the difference is the whole of #5526: those two were DECODERS — they received a
 * string and guessed which type it had been before `stringifyForCube` flattened
 * it, so `'007'` became `7`, `'null'` became real NULL and `'true'` became `1`,
 * whatever the author meant. Nothing here inspects a string. A `string` comparand
 * is returned untouched, always, because a `string` is already bindable; only the
 * JS types a driver CANNOT bind are converted, each to the one form SQL has for
 * it:
 *
 *   - `boolean` → `1` / `0`. better-sqlite3 refuses a JS boolean outright
 *     ("can only bind numbers, strings, bigints, buffers, and null"), and `1`/`0`
 *     is how every dialect these strategies target spells a bit. The ObjectQL
 *     path deliberately does NOT do this — the engine compares against the
 *     STORED boolean, where `1` never matches `true` (the regression
 *     `objectql-strategy-boolean-filter.test.ts` guards).
 *   - `Date` → canonical UTC ISO text. A comparand on a temporal column has
 *     normally been through `StrategyContext.coerceTemporalFilterValue` (the
 *     driver's own storage convention, ADR-0053 D-A2) before it gets here; this
 *     arm is the fallback for the hookless / non-temporal case, where an
 *     unbindable object would otherwise reach the driver.
 *   - any other object / array → JSON text. Not a meaningful comparison on any
 *     column, but the shape `filter.zod.ts` cannot exclude, and a driver-level
 *     bind error tells the author nothing about their filter. [#20035] From the
 *     `where` door no plain object, `Map`, binary or class instance reaches
 *     this arm any more: the shared comparand-TYPE face refuses each before a
 *     leaf exists, where it used to bind here as JSON text (a plain object
 *     under `$ne` served every row that way).
 *
 * `number`, `bigint`, `null` and `string` pass through — `null` included, and
 * that is deliberate: `col > NULL` is UNKNOWN, so the widget draws nothing. It is
 * the honest answer for an unordered comparand and the one the JS backends give;
 * the `''` this used to bind was a real comparison against the empty string,
 * which on a text column silently matched rows (see the module header).
 * [#20010] From the `where` door, a `null` no longer reaches an ordering slot
 * at all: the shared comparand-shape face refuses it first (2026-09-01 ruling).
 */
export function toSqlBindValue(v: unknown): unknown {
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v instanceof Date) return v.toISOString();
  if (v !== null && typeof v === 'object') return JSON.stringify(v);
  return v;
}
