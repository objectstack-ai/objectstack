// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#5869] The Filter Protocol's **comparand-shape door** for the LIST-SHAPED
 * operators — the one place that decides whether `$in` / `$nin` / `$between`
 * received a list at all, for every driver.
 *
 * [#19757] And its mirror, one slot over: the one place that decides whether
 * an EQUALITY comparand — implicit (`{ field: V }`) or `$eq` — received ONE
 * value rather than a list, for every driver. Two arms, one door: "a list
 * operator takes a list" and "an equality comparand is not one". The second
 * is the 2026-09-23 ruling's, recorded in its own section below.
 *
 * [#19886] And the same question for equality's negation: whether a `$ne`
 * comparand received ONE value rather than a list. Ruling A's, recorded in its
 * own "Refused BY RULING" section.
 *
 * [#21448] And the same question for every other scalar operator — the
 * ordering, text and flag operators: whether the comparand is ONE value rather
 * than a list, whatever the column type. The 2026-10-02 ruling's, recorded in
 * the last "Refused BY RULING" section.
 *
 * `FieldOperatorsSchema` (`./filter.zod.ts`) declares three operators whose
 * comparand is a LIST rather than a scalar:
 *
 * ```
 * $in:      z.array(z.any())
 * $nin:     z.array(z.any())
 * $between: z.tuple([min, max])
 * ```
 *
 * Nothing enforced that declaration on the way in. `isFilterAST` checks the
 * OPERATOR and the tuple's arity, never the comparand's shape, and
 * {@link parseFilterAST} lowers `['status', 'not_in', 'done']` to
 * `{ status: { $nin: 'done' } }` — so a scalar reached the driver, where each
 * backend answered differently:
 *
 * | comparand              | driver-sql            | driver-memory        | driver-mongodb    |
 * |:-----------------------|:----------------------|:---------------------|:------------------|
 * | `$in` / `$nin` scalar  | `whereIn(f, scalar)` -> **500 DATABASE_ERROR** | evaluated as-is | emitted as-is |
 * | `$between` non-2-tuple | refused, 400          | refused, 400 (#5328) | arm falls through, no range predicate |
 *
 * The 500 is the reported defect (#5869): a server-fault code for a filter the
 * CALLER can fix, with no word about which operator, which field, or what shape
 * was expected. It is also reachable from spec-VALID authoring —
 * `ViewFilterRuleSchema.value` is `string | number | boolean | null | (string |
 * number)[]` and does not constrain the value by operator, so
 * `{ field: 'status', operator: 'not_in', value: 'done' }` publishes cleanly and
 * 500s on first render.
 *
 * ## Why here, and why this file is the ONLY implementation
 *
 * The table above IS the argument for a shared face: three backends, three
 * answers, one declared contract. `driver-memory` already carries a shape gate
 * (`filter-refusal.ts`), but it is that package's own and no other driver reads
 * it. The second reason this was first argued from — both driver families sat
 * under the #5499 maintainer investment freeze, so the policy could not be
 * grown per driver — no longer holds: that freeze was lifted on 2026-08-11
 * (recorded in `./aggregation-conformance.ts`). The table is the reason that
 * survives, and it was always the load-bearing one: growing the policy per
 * driver means one declared contract with an implementation per backend, which
 * is what the three rows above measured. #8234 settled the same question one
 * branch over for comparand TYPE — "enforced once at the shared compile face
 * for all five drivers" — and this file is that answer for comparand SHAPE.
 *
 * [#9228] It now lives in `packages/spec` rather than in the engine. The gate
 * shipped at `@objectstack/objectql`'s lowering seam (PR #6209), which covers
 * every query that reaches a driver THROUGH the engine — and nothing else. A
 * caller that compiles a filter with {@link parseFilterAST} and hands it
 * straight to a driver (`InMemoryDriver.find()`: an embedder, and this repo's
 * own driver conformance suites) met no gate at all. That path was carried by
 * mingo's own coercion of a non-array `$in`/`$nin` operand until mingo 7.2.3
 * removed it; from 7.2.4 on the same input escapes as an unhandled third-party
 * `TypeError` with no `code` and no `status`. Moving the rule to the face
 * {@link parseFilterAST} itself can reach closes that door for every driver at
 * once — the routing PR #8234 settled for the sibling comparand-TYPE question
 * one branch over ("enforced once at the shared compile face for all five
 * drivers"). `@objectstack/objectql`'s `assertListComparandShapes` is now a
 * delegating wrapper that supplies the engine's `find('deal')` context prefix;
 * there is exactly one implementation of "a list operator takes a list".
 *
 * That sentence is true of FOUR slots, and each is named because it was once
 * true of fewer:
 *
 * - **The list-operator slot** (`$in` / `$nin` / `$between`) — a scalar where a
 *   list belongs, since #9228 moved the rule here.
 * - **The equality slot** (implicit `{ field: V }` and `$eq`) — a list where one
 *   value belongs, since the 2026-09-23 ruling (#19757). Until then this face
 *   judged only the first slot, and the door stood open in the second: the
 *   SQL family and `driver-memory` refused the shape, `@objectstack/formula`
 *   excluded every row, and `driver-mongodb` alone ANSWERED it, as MongoDB's
 *   array equality. That is the arm's section below.
 * - **The inequality slot** (`$ne`) — a list where one value belongs, since
 *   ruling A on #19886 (2026-09-24). Until then this face passed it and each
 *   backend answered it alone. That is the sixth "Refused BY RULING" section.
 * - **Every other scalar slot** (`$gt` / `$gte` / `$lt` / `$lte`, the text
 *   operators, the flags) — a list where one value belongs, since the
 *   2026-10-02 ruling (#21448). Until then this face passed it, and the
 *   analytics lowering bound the list's FIRST member while the drivers each
 *   answered it alone. That is the last "Refused BY RULING" section.
 *
 * ## Both engine doors, because only one of them carries an array
 *
 * The engine calls this on the LOWERED condition on both of its branches. Door
 * 2 is a direct in-process engine call carrying a `FilterArray`; Door 1 — the
 * protocol/HTTP face, the door #5869 was actually measured through — runs its
 * own `isFilterAST` -> {@link parseFilterAST} in `metadata-protocol` and hands
 * the engine an already-lowered `FilterCondition` OBJECT. A guard on the array
 * branch alone would therefore have left the reported defect exactly where it
 * was.
 *
 * ## Deliberately NOT refused
 *
 * - **`$in: []` / `$nin: []`.** An empty list is a legitimate, declared
 *   predicate — "matches nothing" and "matches everything" respectively — and
 *   both drivers say so in as many words. Arity is not this gate's business;
 *   only "is it a list at all".
 * - **The MEMBER types of any list — except `null`, refused BY RULING (next
 *   section).** `$between`'s members are otherwise checked by nobody
 *   (`driver-sql` checks arity and nothing else, and #5041 measured the
 *   member case and deliberately left it — ISO date strings are a legitimate
 *   range on every backend); `$in`/`$nin` members are #5234's subject, on the
 *   `driver-sql` object-syntax face, and are not re-judged here. The six
 *   accepted comparand TYPES are a different question, answered one file over
 *   by {@link normalizeFilterComparandTypes} (#7872).
 *
 * ## Refused BY RULING, 2026-08-31: a `null` list member (#13357)
 *
 * The carve-out is null-shaped and nothing wider. A `null` member of `$in` /
 * `$nin`, and a `null` `$between` endpoint (#13495's shape), are refused at
 * this door: no two backend camps ever agreed on what a null in a
 * list-comparand position matches (`$in: [null]` / `$nin: [null]` split the
 * reference matcher's two readings of "no value" while `$null` / `$ne: null`
 * agree, and the SQL family's `NOT IN` answer is unconditional), and the
 * maintainer ruled the divergence constructively unreachable rather than
 * reconciled — ⛔ no cross-backend alignment; #5299 stays declined, and the
 * matcher's own answers for these shapes were sealed behind this refusal, never
 * repaired, until commit `8fec76a2b` retired the matcher itself. "Equals X or
 * has no value" has an explicit spelling —
 * `$or: [{$in: […]}, {$null: true}]` — and the refusal text prescribes it.
 * #5041's question (ISO date strings as legitimate `$between` bounds) and
 * #5234's (object members on the `driver-sql` face) stand untouched.
 *
 * ## Refused BY RULING, 2026-09-01: a `null` ORDERING comparand (#14080)
 *
 * The same carve-out, one position over — and the last one. A `null`
 * comparand of `$gt` / `$gte` / `$lt` / `$lte` was the only null-comparand
 * position the contract neither RULED (`$eq: null` / `$ne: null` ARE the null
 * predicate, #5332) nor REFUSED (the list positions above): #5332's landing
 * had recorded it in writing as one "no ruling covers", and `driver-memory`'s
 * two faces answered it differently — the live path reads two absences as
 * EQUAL (so `$gte: null` admits the no-value row and `$gt: null` does not),
 * the reference matcher compared through JS coercion (`5 > null` is
 * `5 > 0`). Ruled 2026-09-01 (option A): refused at this door, same envelope,
 * so the divergent cells are constructively unreachable — ⛔ the matcher was
 * not repaired (dead code once refused; commit `8fec76a2b` has since retired
 * it), ⛔ no ordering-vs-null semantics is
 * defined anywhere (the live path's reading needs a strictness rule, "two
 * absences compare equal", that no ruling states), ⛔ no cross-backend
 * alignment. `null` is not ordered; the refusal text prescribes the ruled
 * spellings, `$eq: null` / `$ne: null`. Strictly `null`: `undefined` keeps the
 * TYPE door's own sentence (`undefinedComparandRefusal`, one file over), every
 * non-null comparand type and the `{ $field }` reference keep passing, and
 * `$eq` / `$ne` are untouched. The door's NAME predates both null carve-outs;
 * it stays, because the engine binds it by that name (`@objectstack/objectql`,
 * a delegating wrapper) and there is still exactly one implementation.
 * - **A field spec with no `$` keys** (`{ author: { name: 'x' } }`) — a
 *   deep-equality comparand to `driver-memory` and `driver-mongodb` alike. This
 *   gate does not descend into one: a comparand is data, and a stricter reading
 *   here would invent a contract no backend agrees with.
 *
 * ## Refused BY RULING, 2026-09-20: a BLANK `$between` ENDPOINT (#19071)
 *
 * The runtime twin of the schema door's 2026-09-17 rule (commit 176b03582). That ruling
 * wrote "BOTH are required NON-BLANK: an empty string, null and undefined are
 * refused, and the refusal names the blank side" into the PUBLISHED endpoint
 * contract (`RANGE_ENDPOINT_DESCRIPTION`, `./filter.zod.ts`) and enforced it at
 * the schema door alone. This door went on lowering `{ $between: ['', ''] }`
 * unchanged, so one published sentence had two truth values depending on which
 * door a caller came through — and the door that passed it is the one an
 * embedder reaches by handing a lowered filter straight to a driver, where the
 * range stops bounding on the blank side while still reading as a complete
 * range. Ruled 2026-09-20 (#19071, option A): the implementation follows the
 * declaration.
 *
 * The scope is the SCHEMA door's notion of blank, ⛔ not a second one invented
 * here — two doors disagreeing IS the defect:
 *
 * - **`''` and `undefined`** are refused, naming the blank side (MIN / MAX and
 *   the index) and carrying the schema door's own prescription.
 * - **`null`** keeps {@link nullRangeBoundError}, which prescribes the null
 *   PREDICATE: an author who wrote `null` was reaching for absence, an author
 *   who left a bound empty was reaching for a bound. Two blank spellings, two
 *   intents, two remedies; ⛔ do not unify them. It is checked FIRST, so a pair
 *   that is `null` on one side and blank on the other keeps the 2026-08-31
 *   message it has always had.
 * - **A whitespace-only endpoint is NOT judged**, because the schema door does
 *   not judge one: `RangeOperatorSchema.safeParse({ $between: [' ', 'M'] })`
 *   answers `success: true`, pinned deliberately in `filter.test.ts`. ⛔ A trim
 *   here would re-open the very split this ruling closes, in the opposite
 *   direction, and narrow a published face further than any ruling has.
 * - **Falsiness is untouched**: `[0, 0]` and `['0', '9']` are ranges, and a
 *   falsy `$in` / `$nin` MEMBER stays a value — #13357's rows stand, because
 *   this ruling is about range ENDPOINTS and those are about VALUES.
 *
 * ## Refused BY RULING, 2026-08-11: a `{ $field }` `$between` ENDPOINT (#7596)
 *
 * The OLDEST of the endpoint rulings and the last to reach this door. #7596
 * removed `FieldReferenceSchema` from both endpoint unions under ADR-0049
 * enforce-or-remove, because no backend ever resolved one in a list position:
 * `matches-filter.ts` leaves the list unresolved and orders against the raw
 * reference OBJECT, so it silently matches nothing, and both SQL faces refuse
 * the position with `INVALID_FILTER` / 400. The published endpoint contract
 * has said so verbatim ever since — "A { $field } reference is NOT an endpoint
 * shape" (`RANGE_ENDPOINT_DESCRIPTION`, `./filter.zod.ts`).
 *
 * It shipped at the SCHEMA door alone. This door went on lowering
 * `{ $between: [{ $field: 'a' }, 'M'] }` unchanged — one published sentence
 * with two truth values, decided by which door a caller came through, and the
 * door that passed it is the one an embedder reaches by handing a lowered
 * filter straight to a driver. Measured again for commit a60c913de before the change;
 * closed here the way #19071 closed the blank spelling one endpoint over.
 *
 * The scope is the `$between` ENDPOINT position and nothing wider:
 *
 * - **Recognised by SHAPE** — a non-array object carrying a `$field` key,
 *   which is the schema door's own `isFieldReferenceShape` test, so the two
 *   doors cannot drift over what counts as a reference. ⛔ Not the comparand
 *   TYPE door's stricter `typeof value.$field === 'string'`: that door steps
 *   around references on purpose and refuses `{ $field: 42 }` as a plain
 *   object, and what this refusal has to name is the shape the author WROTE.
 * - **The reference stays legal in the four ORDERING slots** — #5222's
 *   shipped capability, and the alternative this refusal prescribes: a
 *   column-to-column range is its two bounds written separately,
 *   `{ $gte: { $field: 'a' }, $lte: { $field: 'b' } }`, which every face
 *   already answers.
 * - **`$in` / `$nin` MEMBERS are NOT judged here.** #7596 rules a reference
 *   out of those positions too and `SET_MEMBER_DESCRIPTION` publishes that
 *   rule, but this door still lowers such a member unchanged. That is a
 *   SECOND split over a different published sentence, needing its own wording
 *   and its own ruling; ⛔ absorbing it silently here is the exact move this
 *   card's family exists to refuse.
 * - **Checked LAST among the endpoint carve-outs**, after arity, `null` and
 *   blank. Every pair that already carried a refusal keeps the message it
 *   had — `[{ $field: 'a' }, null]` still answers with the 2026-08-31 null
 *   prescription — so this check changes the verdict only for pairs this door
 *   accepts today.
 *
 * ## Refused BY RULING, 2026-09-23: an ARRAY in the EQUALITY slot (#19757)
 *
 * The ruling (letter 乙, record 5793368540): "an array in the implicit-equality
 * slot is refused at the shared face, for every driver at once" — ⛔ no alias,
 * ⛔ no grace window. {@link parseFilterAST} lowers
 * `['tags', 'equals', ['a']]` (and `=` / `==` / `eq`) to the IMPLICIT form
 * `{ tags: ['a'] }`, and before this arm that shape passed both shared doors
 * and got one answer per backend, measured on the lowered node:
 *
 * | backend | `{ tags: ['a'] }` |
 * |:--|:--|
 * | SQL family (`driver-sql`; `driver-sqlite-wasm` / `driver-turso` built on it) | refused, 400 — top level only: nested in `$and` / `$or` / `$not` it reached SQLite and came back a 500 |
 * | `driver-memory` | refused, 400, at every depth |
 * | `@objectstack/formula` | no row, including a row storing exactly `['a']` |
 * | `driver-mongodb` | ANSWERED — `translateFilter` emits it unchanged, and MongoDB's equality on an array operand selects a stored array EQUAL to `['a']` or HOLDING `['a']` as an element (mingo 7.2.4, the named proxy; a live mongod is NOT measured) |
 *
 * One stored filter, a 400 on most backends and a silent, differently-shaped
 * row set on one — the silent direction on exactly one backend. Refusing here
 * makes every one of those cells unreachable through a platform door.
 *
 * The scope is the EQUALITY slot, and it is spelled out because the next slot
 * over looks the same:
 *
 * - **Implicit equality** — `{ field: [...] }`, the lowering of every `$eq`
 *   authoring spelling given an array, at any depth under `$and` / `$or` /
 *   `$not`. An EMPTY array is still an array: `{ tags: [] }` is refused too.
 * - **`$eq`** — `{ field: { $eq: [...] } }`, the explicit spelling of the same
 *   comparison.
 * - **`$ne` is not THIS arm's.** It is equality's negation, not equality, and
 *   this ruling names implicit and explicit equality. It measured the same
 *   split (refused on the SQL family and `driver-memory`, answered by
 *   `driver-mongodb`), so it went to its own card and got its own ruling —
 *   the sixth section, with its own remedy. The other scalar operators
 *   (`$gt`, `$contains`, …) carrying an array are not this ruling's, and not
 *   that one's either: they are the 2026-10-02 ruling's (#21448), the last
 *   section below, with a remedy of their own.
 * - **The list operators keep their lists**, `$in: []` / `$nin: []` included,
 *   and every scalar — `null` above all, since `{ field: null }` and
 *   `$eq: null` ARE the has-no-value predicate (#5332) — keeps passing.
 * - **A field spec with no `$` key** (`{ author: { name: 'x' } }`) is still not
 *   descended into; an array sitting INSIDE one is its nested condition's
 *   business, not this slot's.
 *
 * The prescription names the two operators an author holding a list was
 * reaching for, by their spec spellings, never an invented one: `$in`
 * ("one of these values", authoring spelling `in`) and `$contains`
 * ("the stored list holds this value" on a multi-value field — the MEMBERSHIP
 * reading `FieldOperatorsSchema` declares for a `multiple: true` / JSON-stored
 * column, authoring spelling `contains`). Both are hand-spelled for the import
 * cycle {@link LIST_COMPARAND_OPERATORS} records, and
 * `filter-comparand-shape.test.ts` reconciles them against `FieldOperatorsSchema`
 * and the AST vocabulary.
 *
 * The leading sentence is `driver-memory`'s own for the same condition
 * (`arrayComparandError`), kept verbatim so one condition keeps one wording
 * across the platform (#5240's rule, applied across packages).
 *
 * [#19889] The SCHEMA door refuses the same shape on save (ruling A, record
 * 5805248669: "one constant, two doors"): `FilterConditionSchema`'s implicit
 * form and `$eq`, and `FieldOperatorsSchema.$eq`. So the whole sentence — the
 * position, the received list, the prescription — is assembled in
 * `./filter-comparand-refusal-text.ts`, which both doors import; this door adds
 * only its `at <path>` location and its envelope.
 *
 * ## Refused BY RULING, 2026-09-24: an ARRAY under `$ne` (#19886)
 *
 * Ruling A (record 5805254639, the director seat, class 1): "The shared
 * comparand-shape face refuses an array under `$ne` for every driver, and
 * `FieldOperatorsSchema.$ne` refuses it at parse — one remedy text, naming the
 * declared list-negation operator by its spec spelling" — ⛔ no alias, ⛔ no
 * window. The governing text is `$ne`'s own published describe
 * (`NE_DESCRIPTION`, `./filter.zod.ts`): "the comparand is a literal, or a
 * { $field } reference to another column of the same table". An array is
 * neither. So this refusal pulls the face back to what `$ne` already declared.
 *
 * {@link parseFilterAST} lowers `['tags', 'ne', ['a']]` (and `!=`, `<>`, `neq`,
 * `not_equals`, `notequals`) to `{ tags: { $ne: ['a'] } }`, and until this arm
 * the face passed that shape. Measured on the card before any stage landed:
 * the SQL family and `driver-memory` refused it (400); `driver-mongodb`
 * ANSWERED it as MongoDB reads `$ne` against an array operand, "not equal to
 * that array and not holding it as an element", which is every scalar row
 * (mingo, the named proxy; a live mongod is NOT measured); and
 * `@objectstack/formula` matched EVERY row, which on the row-level write check
 * admitted every write a `!=` policy against a list was written to refuse.
 * The two answering faces were closed first, each at its own face (the formula
 * evaluator, and `driver-mongodb`'s walk). This arm closes the shared one, so
 * the shape is refused before any driver runs, on every driver at once.
 *
 * The scope is `$ne` carrying an ARRAY, and nothing wider:
 *
 * - **Every depth** under `$and` / `$or` / `$not`, and the EMPTY array too.
 *   `$ne: []` is an array in a one-value slot; only `$in: []` / `$nin: []` are
 *   declared predicates.
 * - **The pass list is the equality arm's.** `$ne: null` is the has-a-value
 *   predicate (#5332). Every scalar, a `Date`, and a `{ $field }` reference
 *   (`$ne` is one of the six comparisons a reference may be the whole
 *   comparand of) are not arrays, and pass exactly as before.
 * - **The remedy is ONE operator**, `$nin` ("none of these values"), by its spec
 *   spelling and its authoring spellings, as the ruling says. It is read off
 *   `FieldOperatorsSchema`, where `$nin` is the operator declared as "Not in
 *   list". ⛔ `$notContains` is not offered: it is declared on a STRING
 *   comparand and is no list operator. `filter-comparand-shape.test.ts`
 *   reconciles the spellings against `FieldOperatorsSchema` and the AST table.
 * - ⛔ **Not the ordering operators, a nested array inside `$in`, or a
 *   `{ $field }` referent to a multi-valued field.** Those are the same class,
 *   are recorded on the card, and are scoped separately. [#21448] The
 *   ordering operators are now the last section's, with every other scalar
 *   operator; a nested array inside `$in` and a `{ $field }` referent are still
 *   not judged here.
 * - **The leading sentence is `driver-memory`'s** `arrayComparandError` for
 *   `$ne`, word for word, so one condition keeps one wording across packages.
 *
 * The schema door's half is `FieldOperatorsSchema.$ne` and its documentation
 * copy `EqualityOperatorSchema.$ne` (`./filter.zod.ts`), which print this
 * sentence without the location. As with the equality slot, the whole sentence
 * is assembled in `./filter-comparand-refusal-text.ts`, which both doors
 * import.
 *
 * ## Refused BY RULING, 2026-10-02: a LIST at every other scalar operator (#21448)
 *
 * The triage ruling (record 5958292323): "A list at a scalar operator (`$gt`,
 * `$gte`, `$lt`, `$lte`, `$eq`, `$ne` and the rest of the scalar set) is a shape
 * error, whatever the column type." `$eq` and `$ne` had their arms already
 * (the two sections above); this arm is the rest. It does not live in the
 * number or boolean declared-type verdicts, because the column type does not
 * decide it.
 *
 * The governing declaration is `FieldOperatorsSchema`: of the declared
 * operators, only `$in`, `$nin` and `$between` accept an array at the schema
 * door, and every other slot refuses one. This face passed the shape, and each
 * consumer answered it alone. Measured on `b94a2a727`, SQLite and PostgreSQL
 * 16.14 alike, through `POST /api/v1/analytics/query` and
 * `/api/v1/analytics/dataset/query`, and at the engine's own `find`:
 *
 * | filter | analytics, engine-aggregate face | analytics, native face | `engine.find` |
 * |:--|:--|:--|:--|
 * | `{ amount: { $gt: [10, 99] } }` (number) | 200, the driver received `$gt: 10` | 400 (the number verdict) | 400 (the number verdict) |
 * | `{ note: { $gt: ['a', 'z'] } }` (text) | 200, the driver received `$gt: 'a'` | 200, bound `'a'` | 400 (`driver-sql`'s own bind refusal) |
 *
 * The analytics lowering carried the operator's whole array into one leaf, and
 * the leaf compilers read its FIRST member: the predicate the caller wrote was
 * narrowed without a word, and the answer was a 200 with wrong rows. One
 * position over, `driver-memory` refuses a list at the six comparisons but
 * ANSWERS one at a text operator, while `driver-sql` refuses both in its own
 * words. Refusing here makes every one of those cells unreachable through a
 * platform door, and the analytics `where` door needs no rule of its own: it
 * already hands every field entry to this face before any leaf exists.
 *
 * The scope:
 *
 * - **Every operator of the declared scalar half** (`SCALAR_COMPARAND_OPERATORS`,
 *   `./filter-comparand-operators.ts`, the split the comparand-TYPE face reads)
 *   other than `$eq` / `$ne`, whose arms answer first with their own remedies:
 *   the four ordering operators, the text operators (`$contains`,
 *   `$notContains`, `$startsWith`, `$endsWith`, `$icontains`, `$like`,
 *   `$ilike`) and the three flags. At every depth, the EMPTY list too: `[]` is a
 *   list in a one-value slot, and only `$in: []` / `$nin: []` are declared
 *   predicates.
 * - **The flags** (`$null`, `$exists`, `$empty`). A list there was already
 *   refused on every query face by the boolean rule (#5347 / #5369), in that
 *   rule's words; it is now refused here first, in this arm's, because HOW MANY
 *   values comes before WHICH value. A non-boolean scalar flag keeps the
 *   boolean rule's sentence.
 * - **Not judged:** the list operators keep their lists; every scalar, a `Date`
 *   and a `{ $field }` reference pass as before (a `null` ordering comparand
 *   keeps its own arm above); an operator outside the vocabulary (`$wat`,
 *   retired `$regex`) is not in the set and keeps its own refusal downstream.
 * - **The remedy** is ONE value, or the two list operators an author holding a
 *   list may have meant, by their spec and authoring spellings: `$in` for "one
 *   of these values" and `$between` for a range. The leading sentence is
 *   `driver-memory`'s `arrayComparandError`, word for word.
 *
 * The sentence is assembled in `./filter-comparand-refusal-text.ts`, and the
 * save door (`./filter-save-door-refusals.ts`) prints it without the location,
 * so a stored filter carrying the shape is refused on save the day this face
 * refuses it on query.
 *
 * ## Admitted BY DECLARATION (ADR-0139 D1): a branded `ReadableIds` as `$in`'s comparand
 *
 * The first of the two non-lists a list slot may hold. `ReadableIds.of('cpz_doc')`
 * (`./readable-ids.ts`) stands for "the ids of `cpz_doc` this caller may read",
 * a set the engine composes from the caller's read access before any driver
 * sees the filter. This door admits it only when its caller passes
 * `admitReadableIds: true` ({@link ListComparandShapeOptions}), only as the
 * comparand of `$in`, and only while it carries its symbol-keyed brand:
 *
 * - **No request can spell it.** The brand is a symbol key, which no JSON
 *   document carries, so `{ "$in": { "object": "cpz_doc" } }` from a request is
 *   a plain object in a list slot and meets the non-list refusal it always
 *   met. No operator was added and nothing new is refused at ingress.
 * - **A copy fails closed.** JSON, a structured clone or a spread drops the
 *   non-enumerable brand; the copy is refused here as a non-list, ⛔ never
 *   dropped (dropping the `$in` would serve every row the rest of the branch
 *   matches).
 * - **Every caller that composes nothing refuses it.** The callers that pass
 *   the option are the engine's filter seam, which composes the leaf at the
 *   executor boundary, and the analytics service's engine-bound merges, which
 *   judge the scope the engine will then run and hand it to the engine's own
 *   aggregate boundary to compose (ADR-0139 D6, the seventh consumer). This
 *   door is also the authoring lowering's ({@link parseFilterAST}), the save
 *   door's, the analytics raw-SQL compiler's and the RLS compiler's, and none
 *   of those composes the leaf; they pass no option and keep refusing it.
 *
 * ## Admitted BY DECLARATION (ADR-0155 D4): a fixed-read leaf as `$in`'s comparand
 *
 * The second non-list a list slot may hold, under a second option of its own:
 * a fixed-read leaf (`./fixed-read-leaf.ts`), today `SharedRecordIds`
 * (`./shared-record-ids.ts`), a leaf that ARRIVES composed and compiles to a
 * fixed inner read of one platform table. The engine composes nothing for it;
 * its executor seam checks its position, verb and recipient and passes it
 * through (ADR-0155 D4). This door admits it only when its caller names its
 * brand in `admitFixedReadLeaves` ({@link ListComparandShapeOptions}): ONE
 * option that names the brands it admits, not one flag per brand, so ADR-0147's
 * leaf joins by adding its brand, never a third option. Only as the comparand
 * of `$in`, and only while it carries its brand:
 *
 * - **No request can spell it**, for the reason above: a JSON copy, a
 *   structured clone or a spread arrives unbranded, and is refused here as a
 *   non-list, ⛔ never dropped and never read as an empty list.
 * - **Two callers may name a brand** (ADR-0155 D4, the door's admission): the
 *   engine's comparand door, and the analytics engine-bound merges, which hand
 *   the scope on to the engine (② ruled: they admit the brand). ⛔ No other
 *   caller admits it. Neither names it until its own card lands (ADR-0155 plan
 *   steps 2 and 5), so until then every caller refuses it as a non-list.
 * - **It is independent of `admitReadableIds`.** Naming a fixed-read brand
 *   admits no `ReadableIds` leaf, and `admitReadableIds` admits no fixed-read
 *   leaf.
 *
 * ## Refusal envelope
 *
 * Every refusal carries `code: 'INVALID_FILTER'` and `status: 400` (ADR-0112
 * class 1 — a caller mistake). The literal is spelled here rather than imported
 * from `../api/errors.zod` because `api/` imports from `data/` and the reverse
 * edge would be a cycle — the same argument `filter-comparand-type.ts` records;
 * `filter-comparand-shape.test.ts` pins the literal to
 * `StandardErrorCode.enum.INVALID_FILTER` so the two cannot drift.
 *
 * @see https://github.com/objectstack-ai/objectstack/issues/5869 (the rule)
 * @see https://github.com/objectstack-ai/objectstack/issues/9228 (the move)
 * @see https://github.com/objectstack-ai/objectstack/issues/19757 (the equality-slot arm)
 * @see https://github.com/objectstack-ai/objectstack/issues/19886 (the `$ne` arm)
 * @see https://github.com/objectstack-ai/objectstack/issues/21448 (the other scalar slots' arm)
 */

import {
  BETWEEN_OPERATOR_SPELLINGS,
  IN_OPERATOR_SPELLINGS,
  NIN_OPERATOR_SPELLINGS,
  arrayEqualityComparandMessage,
  arrayInequalityComparandMessage,
  arrayScalarComparandMessage,
  shapePreview,
} from './filter-comparand-refusal-text';
import { SCALAR_COMPARAND_OPERATORS } from './filter-comparand-operators';
import { isReadableIds } from './readable-ids';
import { isFixedReadLeaf, type FixedReadLeafBrand } from './fixed-read-leaf';
import { REFUSAL_HEAD_MAX, headFieldName } from '../shared/refusal-head';

/**
 * [ADR-0139 D1, ADR-0155 D4] What a caller of {@link assertListComparandShapes}
 * declares about the filter it hands the door: which engine-internal leaves it
 * admits as a `$in` comparand. Absent, the door admits none of them.
 */
export interface ListComparandShapeOptions {
  /**
   * Admit a branded `ReadableIds` leaf (`./readable-ids.ts`) as a `$in`
   * comparand instead of refusing it as a non-list.
   *
   * Pass it only where a composer stands behind the door: the leaf is a set
   * the engine must compose from the caller's read access before any driver
   * sees the filter, and no driver evaluates it as written. The engine's filter
   * seam is the one caller that passes it. Every other caller (the authoring
   * lowering `parseFilterAST`, the save door, the analytics doors, the RLS
   * compiler) keeps refusing the leaf as a non-list comparand, which is what
   * keeps a path that cannot compose the leaf from letting it through.
   *
   * Only the `$in` comparand is admitted, and only a value
   * {@link isReadableIds} accepts. An unbranded copy (`{ object: 'x' }`,
   * what the leaf becomes after JSON or a structured clone) is still a plain
   * object in a list slot, and is refused exactly as before.
   */
  readonly admitReadableIds?: boolean;
  /**
   * [ADR-0155 D4] Admit a branded fixed-read leaf (`./fixed-read-leaf.ts`) of
   * one of the named brands as a `$in` comparand instead of refusing it as a
   * non-list. The brands today are `SHARED_RECORD_IDS_BRAND`
   * (`./shared-record-ids.ts`) and `UNIT_SHARED_RECORD_IDS_BRAND`
   * (`./unit-shared-record-ids.ts`); ADR-0147's leaf adds its own to the same list.
   *
   * Pass it only where the engine's executor seam stands behind the door: the
   * leaf arrives composed, and that seam checks its position, verb and
   * recipient before it hands it to a driver. Two callers may name a brand, the
   * engine's comparand door and the analytics engine-bound merges, each from
   * its own card (ADR-0155 plan steps 2 and 5); ⛔ no other caller admits it.
   *
   * Only the `$in` comparand is admitted, and only a value
   * {@link isFixedReadLeaf} recognises under one of the named brands. An
   * unbranded copy (what the leaf becomes after JSON or a structured clone) is
   * still a plain object in a list slot, and is refused exactly as before. An
   * empty list names no brand and admits nothing. Independent of
   * {@link admitReadableIds}.
   */
  readonly admitFixedReadLeaves?: readonly FixedReadLeafBrand[];
}

/**
 * The operators whose comparand `FieldOperatorsSchema` declares as a list, with
 * the authoring spellings that lower to each.
 *
 * The spellings matter to the message and not to the check: an author writes
 * `not_in` on a `ViewFilterRule` and never types `$nin`, so a refusal naming
 * only the lowered form sends them looking for a key that is not in their
 * metadata. Values are the `AST_OPERATOR_MAP` keys (`./filter.zod.ts`) that map
 * to each `$` operator — spelled here rather than derived from that table
 * because `filter.zod.ts` imports THIS module, and the reverse edge would be a
 * cycle. `filter-comparand-shape.test.ts` reconciles the two sets, so a new
 * membership spelling cannot land with this message left behind.
 */
const LIST_COMPARAND_OPERATORS: ReadonlyMap<string, readonly string[]> = new Map<string, readonly string[]>([
  // [#19889] The `$in` row is read from the shared refusal text, so the operator
  // the equality-slot refusal prescribes and this row cannot name two lists.
  ['$in', IN_OPERATOR_SPELLINGS],
  // [#19886] The `$nin` row likewise, for the operator the `$ne` refusal prescribes.
  ['$nin', NIN_OPERATOR_SPELLINGS],
  // [#21448] And the `$between` row, for the range the scalar-slot refusal prescribes.
  ['$between', BETWEEN_OPERATOR_SPELLINGS],
]);

/**
 * The ordering operators, with the authoring spellings that lower to each —
 * the four positions of the 2026-09-01 null-comparand refusal (#14080).
 *
 * Same shape and same reason as {@link LIST_COMPARAND_OPERATORS}: the
 * spellings serve the MESSAGE (an author writes `after` on a `ViewFilterRule`
 * and never types `$gt`), they are the `AST_OPERATOR_MAP` keys that map to
 * each operator, spelled here because `filter.zod.ts` imports this module, and
 * `filter-comparand-shape.test.ts` reconciles the two sets so a new ordering
 * spelling cannot land unnamed.
 */
const ORDERING_COMPARAND_OPERATORS: ReadonlyMap<string, readonly string[]> = new Map([
  ['$gt', ['>', 'gt', 'greater_than', 'greaterthan', 'after']],
  ['$gte', ['>=', 'gte', 'greater_than_or_equal', 'greaterthanorequal', 'greaterorequal']],
  ['$lt', ['<', 'lt', 'less_than', 'lessthan', 'before']],
  ['$lte', ['<=', 'lte', 'less_than_or_equal', 'lessthanorequal', 'lessorequal']],
]);

/** What a caller most likely meant when they wrote a scalar. */
const SCALAR_ALTERNATIVE: ReadonlyMap<string, string> = new Map([
  ['$in', '"=" ($eq)'],
  ['$nin', '"!=" ($ne)'],
]);

/**
 * A plain object — filter STRUCTURE rather than a comparand.
 *
 * `Date` and other class instances are comparands even though `typeof` calls
 * them objects, and an array is a comparand at this position too (it is what a
 * list operator is FOR). Same classification `driver-memory`'s gate makes.
 */
function isFilterNode(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object'
    && value !== null
    && !Array.isArray(value)
    && !(value instanceof Date)
  );
}

/**
 * Is `value` shaped like a `{ $field: … }` reference? — the #7596 endpoint
 * carve-out's recogniser.
 *
 * SHAPE only, and the referenced NAME is never consulted, not even its type:
 * the point is to recognise what the author WROTE so the refusal can name it,
 * which has to happen for any `{ $field: … }` and not only for one whose
 * referent would have resolved.
 *
 * Spelled exactly as the schema door's `isFieldReferenceShape`
 * (`./filter.zod.ts`) spells it, rather than imported — `filter.zod.ts`
 * imports THIS module and the reverse edge would be a cycle, the same argument
 * {@link LIST_COMPARAND_OPERATORS} records. ⛔ Deliberately NOT routed through
 * {@link isFilterNode}, whose `Date` arm this predicate does not carry: the
 * two doors then answer identically by construction rather than by argument.
 * `filter-comparand-shape.test.ts` reads both doors on one input set so they
 * cannot drift apart anyway.
 */
function isFieldReferenceShape(value: unknown): boolean {
  return !!value && typeof value === 'object' && !Array.isArray(value) && '$field' in value;
}

/** `string` / `number` / `null` / `object` … — the word the message uses. */
function describeOperand(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (Array.isArray(value)) return 'array';
  if (value instanceof Date) return 'Date';
  return typeof value;
}


/**
 * The wire envelope every filter refusal on the platform carries — ADR-0112
 * class 1. See the module note for why the code is a literal here.
 *
 * `context` is the optional caller prefix (`find('deal')`) that carries the
 * engine's refusal-wording contract (#5346); it is the same parameter, in the
 * same position, as {@link normalizeFilterComparandTypes}'s. A spec-level
 * caller with no operation to name passes none, and the message reads from its
 * first load-bearing word.
 */
function invalidFilterComparandError(context: string | undefined, message: string, head: string): Error {
  const err = new Error(`${context ? `${context}: ` : ''}${message}`) as Error & {
    code?: string;
    status?: number;
    refusalHead?: string;
  };
  err.code = 'INVALID_FILTER';
  err.status = 400;
  const refusalHead = comparandRefusalHead(context, head);
  if (refusalHead !== undefined) err.refusalHead = refusalHead;
  return err;
}

/**
 * [#32279] The one-line head a data door answers in place of the refusal's
 * message, which stays the whole prescription for every other reader
 * (`../shared/refusal-head.ts`). Each arm below writes its own head by hand:
 * the refused operator and field, and the fix, ⛔ never a cut of the message
 * (the fix sits in its second or third sentence).
 *
 * The caller's `context` (`find('deal')`) leads the head when the two fit in
 * the bound together, and is left out when they do not: the head names the
 * field and the fix, which is what a reader acts on, and the message keeps
 * the context either way.
 */
function comparandRefusalHead(context: string | undefined, head: string): string | undefined {
  // ⛔ Never thrown from here: this runs while a refusal is being built, and a
  // throw would replace the 400 with a fault. A head past the bound (which the
  // field elision keeps from happening, pinned per arm at a 200-character
  // field) is dropped, and the door answers the whole message as before.
  if (head.trim() === '' || head.includes('\n') || head.length > REFUSAL_HEAD_MAX) return undefined;
  const led = context ? `${context}: ${head}` : head;
  return led.length <= REFUSAL_HEAD_MAX ? led : head;
}

/** `Operator "$op" on field "f"`, the subject every comparand head opens with. */
function headPosition(op: string, field: string): string {
  return `Operator "${op}" on field "${headFieldName(field)}"`;
}

/**
 * `$in` / `$nin` whose comparand is not a list at all.
 *
 * Names the operator (in both the lowered and the authoring spelling), the
 * field, the received shape, the position, and the expected shape — the #5346 /
 * #5348 wording contract. The closing sentence is the one a caller cannot infer
 * from a status code: the query did not run.
 */
function nonListComparandError(
  context: string | undefined,
  op: string,
  field: string,
  value: unknown,
  path: string,
): Error {
  const spellings = LIST_COMPARAND_OPERATORS.get(op) ?? [];
  const alternative = SCALAR_ALTERNATIVE.get(op);
  return invalidFilterComparandError(
    context,
    `Operator "${op}" on field "${field}" requires an ARRAY of ` +
    `values. Received ${describeOperand(value)} (${shapePreview(value)}) at ${path}. ` +
    `"${op}" tests membership of a list — write ${shapePreview([value])} for a single value` +
    (alternative ? `, or use ${alternative} to compare against it` : '') +
    `. Authoring spellings: ${spellings.join(', ')}. The filter was NOT applied, and an ` +
    `unapplied filter would have returned the UNFILTERED result set.`,
    `${headPosition(op, field)} requires an array of values: wrap a single value in a list` +
    (alternative ? `, or use ${alternative}.` : '.'),
  );
}

/**
 * `$between` whose comparand is not a two-element `[min, max]` array.
 *
 * Arity only — the exact condition `driver-sql`'s `$between` arm and
 * `driver-memory`'s `isBetweenComparand` already apply, hoisted so that the
 * backends which check NEITHER stop answering silently. The leading sentence is
 * kept verbatim from those two so one condition keeps one wording across the
 * platform (#5240's rule, applied across packages rather than within one).
 */
function malformedRangeComparandError(
  context: string | undefined,
  field: string,
  value: unknown,
  path: string,
): Error {
  return invalidFilterComparandError(
    context,
    `Operator "$between" on field "${field}" requires a [min, max] ` +
    `value array. Received ${describeOperand(value)} (${shapePreview(value)}) at ${path}. ` +
    `A range needs exactly two bounds, in order; the authoring spelling that lowers to ` +
    `"$between" is "between". The filter was NOT applied, and an unapplied filter would have ` +
    `returned the UNFILTERED result set.`,
    `${headPosition('$between', field)} requires a [min, max] array of exactly two bounds.`,
  );
}

/**
 * A `null` MEMBER of a membership list — refused BY RULING, 2026-08-31
 * (#13357); see the module note's "Refused BY RULING" section.
 *
 * The prescription is the ruling's own sentence: absence is stated with the
 * null predicate, explicitly — `$or: [{$in: […]}, {$null: true}]` — never
 * smuggled into a membership list no two backends read alike. The `$nin`
 * author's usual intent ("has a value and it is not one of […]") is the
 * `{$null: false}` half, so both halves are named. Same #5346/#5348 wording
 * contract as {@link nonListComparandError}: operator, field, position,
 * corrected shape, front-loaded; the schema door's twin is
 * `nullListComparandMemberMessage` (`./filter.zod.ts`), reconciled by pin.
 */
function nullListMemberError(
  context: string | undefined,
  op: string,
  field: string,
  index: number,
  path: string,
): Error {
  const spellings = LIST_COMPARAND_OPERATORS.get(op) ?? [];
  return invalidFilterComparandError(
    context,
    `Operator "${op}" on field "${field}" does not accept null as a list member ` +
    `(at ${path}[${index}]). No two backends agree on what it matches; state absence ` +
    `explicitly with the null predicate: {"$or": [{"${field}": {"$in": […]}}, ` +
    `{"${field}": {"$null": true}}]} is "one of […] OR has no value"; {"$null": false} ` +
    `is "has a value". Authoring spellings: ${spellings.join(', ')}. The filter was NOT ` +
    `applied, and an unapplied filter would have returned the UNFILTERED result set.`,
    `${headPosition(op, field)} does not accept null in its list: state absence with ` +
    `{"$null": true} in an $or.`,
  );
}

/**
 * A `$between` bound that is `null` — the same 2026-08-31 ruling, #13495's
 * shape, folded into this door.
 *
 * Its own message rather than an extension of
 * {@link malformedRangeComparandError}: that one's leading sentence is kept
 * verbatim from `driver-sql`'s and `driver-memory`'s ARITY arms (#5240's
 * one-condition-one-wording rule), and a null bound is a different condition
 * that NO driver refuses — there is no existing wording to share, and welding
 * the new condition onto the arity sentence would misdescribe a well-arity
 * `[null, max]` as "not a [min, max] value array".
 */
function nullRangeBoundError(
  context: string | undefined,
  field: string,
  value: unknown,
  index: number,
  path: string,
): Error {
  return invalidFilterComparandError(
    context,
    `Operator "$between" on field "${field}" requires two non-null bounds. Received null ` +
    `at ${path}[${index}] of ${shapePreview(value)}. A half-open range is "$gte"/"$lte"; ` +
    `"in range OR has no value" is {"$or": [{"${field}": {"$between": [min, max]}}, ` +
    `{"${field}": {"$null": true}}]}. The authoring spelling that lowers to "$between" is ` +
    `"between". The filter was NOT applied, and an unapplied filter would have returned ` +
    `the UNFILTERED result set.`,
    `${headPosition('$between', field)} requires two non-null bounds: use "$gte" or "$lte" ` +
    `for a half-open range.`,
  );
}

/**
 * A `$between` bound that is BLANK — the empty string or `undefined`, at
 * either end. Refused BY RULING, 2026-09-20 (#19071); see the module note's
 * third "Refused BY RULING" section.
 *
 * Its own message rather than an arm of {@link nullRangeBoundError}: that one
 * prescribes the null PREDICATE, which is the wrong remedy for a bound the
 * author simply did not type. This one is the schema door's
 * `blankRangeBoundMessage` (`./filter.zod.ts`) carrying the same two
 * prescriptions — write the bound you meant, or, if only one side was ever
 * bounded, drop `$between` for the scalar comparison that says so — in this
 * door's own #5346/#5348 wording contract: operator, field, position, the
 * named side, authoring spellings, front-loaded and inside the 500-char client
 * bound. Reconciled by pin, as the null pair is.
 *
 * The received value is described in WORDS rather than previewed: `undefined`
 * inside an array renders as `null` through `JSON.stringify`, which would show
 * an author the one spelling this message is not about.
 */
function blankRangeBoundError(
  context: string | undefined,
  field: string,
  bound: unknown,
  index: number,
  path: string,
): Error {
  const spellings = LIST_COMPARAND_OPERATORS.get('$between') ?? [];
  return invalidFilterComparandError(
    context,
    `Operator "$between" on field "${field}" requires two non-blank bounds. Received ` +
    `${bound === undefined ? 'undefined' : 'an empty string'} at ${path}[${index}] ` +
    `(the ${index === 0 ? 'MIN' : 'MAX'} bound). A blank endpoint is compared as a value, so ` +
    `the range stops bounding on that side. Write the bound you meant; for a genuinely ` +
    `one-sided range use {"$gte": min} / {"$lte": max}. Authoring spellings: ` +
    `${spellings.join(', ')}. The filter was NOT applied, and an unapplied filter would have ` +
    `returned the UNFILTERED result set.`,
    `${headPosition('$between', field)} requires two non-blank bounds: write both, or use ` +
    `"$gte" or "$lte" for one side.`,
  );
}

/**
 * A `$between` bound that is a `{ $field }` REFERENCE — refused BY RULING,
 * 2026-08-11 (#7596), implemented at this door by commit a60c913de; see the module
 * note's fourth "Refused BY RULING" section.
 *
 * Its own message rather than an arm of any of the three above: those
 * prescribe a VALUE (a bound the author did not type, or the null predicate),
 * and the author who wrote a reference was reaching for a column-to-column
 * comparison — a capability the platform HAS, one operator over. The remedy is
 * therefore a different filter, not a different literal, and the message
 * spends its budget saying so.
 *
 * The received reference is NOT previewed. Its position is already named to
 * the index and the side, and the 500-char client bound (#5423) buys more as
 * the two-bound spelling than as an echo of what the author is looking at.
 *
 * The schema door's twin is `listPositionFieldReferenceMessage`
 * (`./filter.zod.ts`), reconciled by pin, as the null and blank pairs are —
 * and like that one it ⛔ does NOT offer the in-memory evaluator as an escape:
 * `matchesFilter` does not resolve a list member either, it fails silently
 * instead of loudly, so naming it would send an author to the one path whose
 * answer is a wrong row set rather than an error.
 */
function fieldReferenceRangeBoundError(
  context: string | undefined,
  field: string,
  index: number,
  path: string,
): Error {
  const spellings = LIST_COMPARAND_OPERATORS.get('$between') ?? [];
  return invalidFilterComparandError(
    context,
    `Operator "$between" on field "${field}" does not accept a { "$field": … } reference as an ` +
    `endpoint (at ${path}[${index}], the ${index === 0 ? 'MIN' : 'MAX'} bound). No evaluation ` +
    `path resolves one inside a list. Write a literal bound, or range column-to-column as two ` +
    `bounds: {"$gte": {"$field": "a"}, "$lte": {"$field": "b"}}. Authoring spellings: ` +
    `${spellings.join(', ')}. The filter was NOT applied, and an unapplied filter would have ` +
    `returned the UNFILTERED result set.`,
    `${headPosition('$between', field)} does not accept a {"$field"} endpoint: write a literal, ` +
    `or use "$gte" and "$lte".`,
  );
}

/**
 * A `null` comparand of `$gt` / `$gte` / `$lt` / `$lte` — refused BY RULING,
 * 2026-09-01 (#14080); see the module note's second "Refused BY RULING"
 * section.
 *
 * The prescription is the ruling's own: `$eq: null` / `$ne: null` ARE the
 * null predicates (#5332), so the refusal names both halves — an author who
 * wrote `$gte: null` was reaching for one of them. Same #5346/#5348 wording
 * contract as {@link nullListMemberError}: operator, field, position,
 * corrected shape, authoring spellings, front-loaded and inside the 500-char
 * client bound; the schema door's twin is `nullOrderingComparandMessage`
 * (`./filter.zod.ts`), reconciled by pin.
 */
function nullOrderingComparandError(
  context: string | undefined,
  op: string,
  field: string,
  path: string,
): Error {
  const spellings = ORDERING_COMPARAND_OPERATORS.get(op) ?? [];
  return invalidFilterComparandError(
    context,
    `Operator "${op}" on field "${field}" does not accept a null comparand (at ${path}). ` +
    `null is not ordered; the evaluation faces do not agree on what it matches. State absence ` +
    `with the null predicate: {"$eq": null} is "has no value", {"$ne": null} is "has a value". ` +
    `Authoring spellings: ${spellings.join(', ')}. The filter was NOT applied, and an ` +
    `unapplied filter would have returned the UNFILTERED result set.`,
    `${headPosition(op, field)} does not accept null: test for a value with {"$eq": null} or ` +
    `{"$ne": null}.`,
  );
}

/**
 * An ARRAY as an EQUALITY comparand — implicit (`{ field: [...] }`, `op`
 * omitted) or `$eq` — refused BY RULING, 2026-09-23 (#19757); see the module
 * note's fifth "Refused BY RULING" section.
 *
 * The leading sentence is `driver-memory`'s `arrayComparandError` verbatim, so
 * the one condition keeps one wording across packages. What follows is this
 * door's own: the two operators an author holding a list was reaching for, by
 * their spec spellings and their authoring spellings, then the "NOT applied"
 * sentence — front-loaded and inside the 500-char client bound (#5423) like
 * every sibling. The corrected shapes are written WITHOUT the field wrapper and
 * with `…` for the value: the field is already the subject of the first
 * sentence, and the bound buys more as prescription than as a second and third
 * echo of the field name or the received list. For the same reason the four
 * equality spellings (`=`, `==`, `equals`, `eq`) are not listed: "the
 * implicit-equality comparand" names the slot, and a received list of 60
 * characters leaves no room for them inside the bound.
 *
 * [#19889] The sentence itself is `arrayEqualityComparandMessage`
 * (`./filter-comparand-refusal-text.ts`), the one the schema door prints on
 * save; this door passes its `path` and wraps the envelope.
 */
function arrayEqualityComparandError(
  context: string | undefined,
  field: string,
  value: unknown,
  path: string,
  op?: '$eq',
): Error {
  return invalidFilterComparandError(
    context,
    arrayEqualityComparandMessage(value, op ? { op, field, path } : { field, path }),
    `${op ? headPosition(op, field) : `The comparand of field "${headFieldName(field)}"`} takes ` +
    `one value, not an array: use "$in" for one of several values.`,
  );
}

/**
 * An ARRAY under `$ne` — refused BY RULING, 2026-09-24 (#19886, ruling A); see
 * the module note's sixth "Refused BY RULING" section.
 *
 * The sentence is `arrayInequalityComparandMessage`
 * (`./filter-comparand-refusal-text.ts`), which `FieldOperatorsSchema.$ne`
 * prints on parse. Its leading sentence is `driver-memory`'s
 * `arrayComparandError` for `$ne`, word for word, and its one remedy is the
 * declared list-negation operator `$nin` with its authoring spellings. As with
 * {@link arrayEqualityComparandError}, this door adds only its `at <path>`
 * location and its envelope.
 */
function arrayInequalityComparandError(
  context: string | undefined,
  field: string,
  value: unknown,
  path: string,
): Error {
  return invalidFilterComparandError(
    context,
    arrayInequalityComparandMessage(value, { field, path }),
    `${headPosition('$ne', field)} takes one value, not an array: use "$nin" for none of ` +
    `several values.`,
  );
}

/**
 * A LIST at any other scalar operator — refused BY RULING, 2026-10-02 (#21448);
 * see the module note's seventh "Refused BY RULING" section.
 *
 * The sentence is `arrayScalarComparandMessage`
 * (`./filter-comparand-refusal-text.ts`), which the save door prints too. Its
 * leading sentence is `driver-memory`'s `arrayComparandError` for the same
 * operator, word for word, and its remedy is ONE value, or the two list
 * operators an author holding a list may have meant (`$in`, `$between`), with
 * their authoring spellings. As with {@link arrayEqualityComparandError}, this
 * door adds only its `at <path>` location and its envelope.
 */
function arrayScalarComparandError(
  context: string | undefined,
  op: string,
  field: string,
  value: unknown,
  path: string,
): Error {
  return invalidFilterComparandError(
    context,
    arrayScalarComparandMessage(op, value, { field, path }),
    `${headPosition(op, field)} takes one value, not an array: write one value, or use "$in" ` +
    `or "$between".`,
  );
}

/**
 * Walk one `FilterCondition` and refuse every list-shaped operator whose
 * comparand cannot be one — and, since the two null rulings (2026-08-31,
 * 2026-09-01), the null comparand positions those rulings carved out; and,
 * since the 2026-09-23 ruling (#19757), every EQUALITY comparand (implicit or
 * `$eq`) that IS a list; and, since ruling A on #19886, every `$ne` comparand
 * that is a list; and, since the 2026-10-02 ruling (#21448), every other
 * scalar operator's comparand that is a list.
 *
 * Read-only and allocation-free on the overwhelmingly common path (a filter
 * with no list operator walks its own keys and returns). Runs on every engine
 * read and write and inside every {@link parseFilterAST} call, so it stays a
 * walk rather than a schema parse — that cost is now the whole reason, and this
 * gate deliberately enforces only the three list declarations the drivers
 * genuinely cannot agree on, their mirror in every scalar slot (equality since
 * #19757, `$ne` since #19886, the rest since #21448), plus the null carve-outs
 * ruled onto the same door.
 *
 * @param node    the LOWERED `FilterCondition` — never the authoring array.
 * @param context optional caller prefix (`find('deal')`), the engine's #5346
 *                wording contract; omitted by spec-level callers.
 * @param path    the key path reported in the refusal, seeded at `where`.
 * @param options [ADR-0139 D1] `admitReadableIds` admits a branded
 *                `ReadableIds` leaf as a `$in` comparand — see
 *                {@link ListComparandShapeOptions} for the one caller that may
 *                pass it. [ADR-0155 D4] `admitFixedReadLeaves` admits a
 *                fixed-read leaf of a named brand the same way, for the two
 *                callers that option names.
 *
 * [#5685] This paragraph used to carry a second reason: that
 * `FieldOperatorsSchema` was "stricter than the runtime in ways the runtime
 * deliberately allows", because `$gt` was declared `number | Date |
 * FieldReference` while `['created_at', '>', '2026-01-01']` lowers to a STRING
 * bound that every backend accepts and the showcase apps rely on. That was a
 * real mismatch and it is **fixed at the source** rather than tolerated here:
 * the four ordering slots now declare `string` too, so the observation that
 * motivated this note no longer describes the schema. It is recorded rather
 * than deleted because this gate's workaround is part of the evidence that
 * closed #5685 — the schema, not the runtime, was the wrong side.
 */
export function assertListComparandShapes(
  node: unknown,
  context?: string,
  path = 'where',
  options?: ListComparandShapeOptions,
): void {
  if (!isFilterNode(node)) return;
  for (const [key, value] of Object.entries(node)) {
    const here = `${path}.${key}`;
    if (key === '$and' || key === '$or') {
      // A non-array operand is a different defect, owned by the drivers'
      // combinator checks; this gate only walks what it can.
      if (Array.isArray(value)) {
        value.forEach((child, index) =>
          assertListComparandShapes(child, context, `${here}[${index}]`, options));
      }
      continue;
    }
    if (key === '$not') {
      assertListComparandShapes(value, context, here, options);
      continue;
    }
    // Any other `$` key at node level is a logical operator this gate does not
    // judge — an unknown one is already refused downstream, by name.
    if (key.startsWith('$')) continue;
    assertFieldListComparands(context, key, value, here, options);
  }
}

/**
 * Is `comparand` an engine-internal leaf this caller admits as `$in`'s
 * comparand? A branded `ReadableIds` leaf under `admitReadableIds` (ADR-0139
 * D1), or a fixed-read leaf of a brand named in `admitFixedReadLeaves`
 * (ADR-0155 D4). Without options, nothing; an off-type `null` is no options
 * either, so it keeps the INVALID_FILTER / 400 refusal rather than a TypeError.
 */
function admitsEngineLeaf(comparand: unknown, options: ListComparandShapeOptions | undefined): boolean {
  if (options == null) return false;
  if (options.admitReadableIds === true && isReadableIds(comparand)) return true;
  const brands = options.admitFixedReadLeaves;
  return brands !== undefined && isFixedReadLeaf(comparand, brands);
}

/** One field constraint: `{ field: <spec> }`. */
function assertFieldListComparands(
  context: string | undefined,
  field: string,
  spec: unknown,
  path: string,
  options: ListComparandShapeOptions | undefined,
): void {
  // A spec that is not a plain object is a comparand (implicit equality) and
  // carries no operator to check — unless it is a LIST, which the equality
  // slot does not take (2026-09-23 ruling, #19757). Empty included: `[]` is
  // an array in this slot like any other, and only `$in: []` / `$nin: []` are
  // declared predicates.
  if (Array.isArray(spec)) {
    throw arrayEqualityComparandError(context, field, spec, path);
  }
  if (!isFilterNode(spec)) return;
  const keys = Object.keys(spec);
  // No `$` key at all → a deep-equality comparand or a nested-relation
  // condition. Not descended into; see the module note.
  if (!keys.some((key) => key.startsWith('$'))) return;
  for (const op of keys) {
    // The explicit spelling of the same equality slot (#19757). `null` / every
    // scalar / a `{ $field }` reference are not arrays, so they pass exactly as
    // before.
    if (op === '$eq') {
      if (Array.isArray(spec[op])) {
        throw arrayEqualityComparandError(context, field, spec[op], `${path}.${op}`, '$eq');
      }
      continue;
    }
    // Its negation (ruling A on #19886): `$ne` takes one value too. Its own
    // arm and its own remedy (`$nin`), because the equality remedy (`$in` /
    // `$contains`) names the wrong operators for a negation. The same pass
    // list: `null` is the has-a-value predicate, and scalars and a `{ $field }`
    // reference are not arrays.
    if (op === '$ne') {
      if (Array.isArray(spec[op])) {
        throw arrayInequalityComparandError(context, field, spec[op], `${path}.${op}`);
      }
      continue;
    }
    // Every other scalar operator (#21448): a list where ONE value belongs,
    // whatever the column type. The set is the declared vocabulary's scalar
    // half — the same split the comparand-TYPE face reads — so an operator
    // outside the vocabulary (`$wat`, retired `$regex`) keeps its own refusal
    // downstream. Before the null-ordering arm, which a list can never reach.
    if (SCALAR_COMPARAND_OPERATORS.has(op) && Array.isArray(spec[op])) {
      throw arrayScalarComparandError(context, op, field, spec[op], `${path}.${op}`);
    }
    // The ordering carve-out (2026-09-01 ruling, #14080). Strictly `null`:
    // `undefined` keeps the TYPE door's own sentence, and every other
    // comparand type in these slots is that door's question, not this one's.
    if (ORDERING_COMPARAND_OPERATORS.has(op)) {
      if (spec[op] === null) {
        throw nullOrderingComparandError(context, op, field, `${path}.${op}`);
      }
      continue;
    }
    if (!LIST_COMPARAND_OPERATORS.has(op)) continue;
    const comparand = spec[op];
    if (op === '$between') {
      if (!Array.isArray(comparand) || comparand.length !== 2) {
        throw malformedRangeComparandError(context, field, comparand, `${path}.${op}`);
      }
      // Shape first (a list at all), then the null carve-out (2026-08-31
      // ruling, #13495's shape) — so `$between: null` keeps the arity message
      // it has always had and only a well-arity pair can reach this check.
      const nullBound = comparand.indexOf(null);
      if (nullBound !== -1) {
        throw nullRangeBoundError(context, field, comparand, nullBound, `${path}.${op}`);
      }
      // Then the BLANK carve-out (2026-09-20 ruling, #19071) — exactly the two
      // spellings the schema door refuses as blank, so the two doors answer one
      // question the same way. Strict equality against `''` and `undefined`:
      // ⛔ no trim, because a whitespace-only endpoint PASSES the schema door
      // and narrowing further here would re-open the split in the other
      // direction; and `0` / `'0'` / `false` are endpoints, not blanks.
      const blankBound = comparand.findIndex((bound) => bound === '' || bound === undefined);
      if (blankBound !== -1) {
        throw blankRangeBoundError(
          context, field, comparand[blankBound], blankBound, `${path}.${op}`,
        );
      }
      // Then the `{ $field }` REFERENCE carve-out (2026-08-11 ruling, #7596,
      // reaching this door by commit a60c913de) — LAST, so every pair that already
      // carried a refusal keeps the message it had, and only a pair this door
      // accepts today can reach it. Shape, not value: `{ $field: 42 }` is the
      // shape the author wrote and is named as such, one step before the TYPE
      // door would have called it a plain object.
      const referenceBound = comparand.findIndex(isFieldReferenceShape);
      if (referenceBound !== -1) {
        throw fieldReferenceRangeBoundError(context, field, referenceBound, `${path}.${op}`);
      }
      continue;
    }
    if (!Array.isArray(comparand)) {
      // [ADR-0139 D1] The non-lists a `$in` may hold: a BRANDED `ReadableIds`
      // leaf, and only for a caller that composes it (`admitReadableIds`);
      // [ADR-0155 D4] a branded fixed-read leaf, and only for a caller that
      // names its brand (`admitFixedReadLeaves`). No brand survives JSON or a
      // structured clone, so a request's `{ "$in": { "object": "x" } }` — and
      // either leaf after any copy — still reaches the refusal below,
      // unchanged. `$nin` admits nothing: both are declared as `$in`'s
      // comparand only.
      if (op === '$in' && admitsEngineLeaf(comparand, options)) continue;
      throw nonListComparandError(context, op, field, comparand, `${path}.${op}`);
    }
    // The null-member carve-out (2026-08-31 ruling, #13357). `indexOf` is the
    // O(list) pass the door already pays for `$between`'s arity — strict
    // equality, so `undefined`, `''`, `0` and `false` members are untouched,
    // and an EMPTY list never enters the branch (it has no members; `$in: []`
    // / `$nin: []` stay the declared predicates they are).
    const nullMember = comparand.indexOf(null);
    if (nullMember !== -1) {
      throw nullListMemberError(context, op, field, nullMember, `${path}.${op}`);
    }
  }
}
