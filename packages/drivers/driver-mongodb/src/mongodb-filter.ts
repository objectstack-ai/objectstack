// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * MongoDB Filter Translator
 *
 * Converts ObjectStack FilterCondition / AST-style `where` clauses into
 * native MongoDB filter documents.
 *
 * Supports:
 * - Implicit equality: `{ field: value }`
 * - Explicit operators: `{ field: { $eq, $ne, $gt, $gte, $lt, $lte, $in, $nin } }`
 * - String operators: `{ field: { $contains, $startsWith, $endsWith, $notContains } }`
 * - Special: `{ field: { $null, $exists } }`
 * - Logical: `{ $and, $or, $not }`
 * - Range: `{ field: { $between: [min, max] } }`
 *
 * NOT supported, deliberately: the legacy ARRAY spelling (`[field, op, value]`,
 * `[[…], 'or', […]]`). `where` is a `FilterCondition` object by declaration, and
 * `FilterArray` is INPUT-ONLY authoring sugar lowered through `parseFilterAST`
 * at the engine and protocol doors before any driver is reached (#5158, ruling
 * C). A second compiler for it here is the divergence ADR-0053 D-A1 forbids —
 * it is refused loudly instead, matching driver-sql, driver-memory and cloud's
 * `RemoteTransport.buildWhereSQL`.
 */

import type { Filter } from 'mongodb';
import { StandardErrorCode } from '@objectstack/spec/api';
// [#5659] The Filter Protocol's boolean identity reduction, shared with
// driver-sql, driver-memory and the flow linter and proven against the same
// `FILTER_LOGIC_CASES` table this driver's conformance suite runs. This file
// supplies only its own refusals — see `reduceFilterNode` below.
import {
  reduceFilterVerdict,
  reduceFilterKeyVerdict,
  type FilterVerdict as SharedFilterVerdict,
  type FilterVerdictHooks,
} from '@objectstack/spec/data';
// [#5702] The retired filter operators and the prescription each refusal
// prints, read from the spec so this driver's sentence about `$regex` cannot
// drift from the four other refusal sites' (#5701).
import { RETIRED_FILTER_OPERATORS } from '@objectstack/spec/data';
// [#6520] `$icontains`' ASCII-only fold, defined once in the spec. This driver
// hands a PATTERN to MongoDB rather than comparing strings, so the fold has to
// live in the pattern source — see its docblock for why `$options: 'i'` is the
// wrong tool.
import { asciiCaseInsensitiveRegexSource, isPhoneDigits, phoneDigitsRegexSource } from '@objectstack/spec/data';
// [#13524] The declared authorable field vocabulary, IN DECLARATION ORDER —
// the canonical order `FIELD_OPERATOR_RANK` below reads.
import { FILTER_OPERATORS } from '@objectstack/spec/data';
// [#20444] The `$empty` operator's ONE expansion — the field's declared row of
// the ruled 「is empty」 table, asked of the spec per translation.
import { expandEmptyOperator, type ValueShapeFieldDef } from '@objectstack/spec/data';
// The JSON-stored population — the declared fields on which `$contains` asks
// MEMBERSHIP — from the spec's value-shape classes, the same two `driver-sql`'s
// JSON-column registry and `driver-memory`'s population are built from.
import { STRUCTURED_JSON_TYPES, isMultiValueField } from '@objectstack/spec/data';
// The members a `$contains` comparand names on a JSON-stored field: the one
// candidate rule every SQL dialect binds (`@objectstack/core`), read here as
// JSON values instead of as JSON text. See {@link containsMembers}.
import { jsonMembershipCandidates } from '@objectstack/core';
// [ADR-0139 D3] The walk that finds a `ReadableIds` leaf and the one refusal
// every driver answers it with — this driver refuses every one.
import { findMisplacedReadableIds, refuseReadableIdsOnce } from '@objectstack/core';
import {
  coerceTemporalValue,
  type TemporalFieldKind,
  type TemporalFieldKindResolver,
} from './mongodb-temporal.js';

// ── [#5239] Boolean identities for the empty combinators ─────────────────────

/**
 * Keys that reach this translator inside a `where` object but describe the
 * QUERY rather than a predicate. The emitter has always skipped them; the
 * reduction below has to agree, or "what this node is worth as a boolean" and
 * "what this node emits" could disagree — which is the class of defect the
 * reduction exists to remove.
 */
const QUERY_LEVEL_KEYS = new Set(['limit', 'offset', 'fields', 'orderBy']);

/**
 * A MongoDB query document that matches NO document, for the `false` verdict.
 *
 * `$in: []` is empty-set membership — no value satisfies it, on every server
 * version, with no dependence on a collection's fields. `_id` is the one field
 * MongoDB guarantees exists. This is the shape #5239 names, and it is emitted
 * as a REAL condition: `$or: []` must reach `find` / `updateMany` /
 * `deleteMany` as "zero rows", never as the absent filter `{}`, which those
 * three read as "every document".
 */
function matchNothing(): Filter<any> {
  return { _id: { $in: [] } };
}

/**
 * [#5239, mirroring #5134] What a filter node is worth as a boolean, decided
 * BEFORE any query document is built.
 *
 * - `'true'`  — matches every document; the translator emits no condition.
 * - `'false'` — matches no document; the translator emits {@link matchNothing}.
 * - `'clause'` — carries at least one real predicate; translate it normally.
 *
 * [#5659] The vocabulary is `@objectstack/spec`'s now, because the REDUCTION
 * that produces it is — see {@link reduceFilterNode}. Kept as a local alias so
 * every use site below still reads `FilterVerdict`.
 */
type FilterVerdict = SharedFilterVerdict;

/**
 * [#5239] Is `value` a Filter Protocol NODE — the shape `FilterConditionSchema`
 * declares for every element of `$and`/`$or` and for the operand of `$not`?
 *
 * The PROTOTYPE check is the load-bearing half. The identity reduction turns
 * "this node has no predicates" into "matches every document", so any object
 * whose own enumerable keys are empty reads as TRUE. A `Date`, a `RegExp`, a
 * `Map` or a class instance all satisfy `typeof x === 'object' &&
 * !Array.isArray(x)` while enumerating to nothing — accepting them would
 * PROMOTE garbage from "silently mistranslated" to "matches all documents",
 * which on `deleteMany` is not a wrong row count but data loss. Measured on
 * `main` before this change: `{ $or: [new Date()] }` translated to
 * `{ $or: [{}] }`, i.e. every document, and `{ $or: 'x' }` / `{ $not: null }`
 * translated to `{}`, likewise every document.
 */
function isFilterNode(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * [#5239] The gate that gives "this group translated to empty" exactly ONE
 * cause.
 *
 * Identity reduction is sound only once an empty group can mean "the author
 * wrote an empty group" and nothing else. Refusing non-nodes here — before any
 * identity is applied — is what makes the reduction safe rather than a
 * promotion of garbage to match-all. Same discipline as #5134 in `driver-sql`
 * and cloud#1073 in Turso's `RemoteTransport.buildWhereSQL`.
 */
function assertFilterNode(value: unknown, path: string): asserts value is Record<string, unknown> {
  if (isFilterNode(value)) return;
  throw unsupportedFilterError(
    `Filter node at ${path} is a ${describeFilterOperand(value)} (${safeShapePreview(value)}), not a filter ` +
      `condition object. Every element of "$and"/"$or" and the operand of "$not" must be a plain object of ` +
      `field constraints (e.g. { "status": "active" }) or nested combinators — @objectstack/spec ` +
      `FilterConditionSchema declares this position as a FilterCondition. It is refused rather than skipped ` +
      `because skipping it would silently change which documents match.`,
  );
}

/** [#5239] `$and`/`$or` take a list; anything else is refused, never coerced. */
function assertFilterNodeList(value: unknown, key: string, path: string): asserts value is unknown[] {
  if (Array.isArray(value)) return;
  throw unsupportedFilterError(
    `Filter combinator "${key}" at ${path} requires an array of filter conditions, but received a ` +
      `${describeFilterOperand(value)} (${safeShapePreview(value)}). @objectstack/spec FilterConditionSchema ` +
      `declares "${key}" as FilterCondition[].`,
  );
}

/**
 * [#5239] Reduce one filter node to its boolean verdict, validating shapes on
 * the way down.
 *
 * A node is the AND of its entries, so FALSE dominates and a node with no
 * entries at all is TRUE (the empty conjunction) — which is why `{}` is a TRUE
 * disjunct inside `$or` and why `{ $not: {} }` is FALSE.
 *
 * The walk does NOT short-circuit: a `$or: []` sibling must not stop it from
 * reaching — and refusing — a malformed node further along, or the shape gate
 * would depend on key order.
 *
 * Deciding STRUCTURALLY, rather than translating and then asking whether the
 * emitted document came out empty, is the point. "Nothing was emitted" cannot
 * distinguish "the author wrote an empty group" from "something failed to
 * translate"; a structural verdict has no such blind spot.
 *
 * ## [#5659] The algebra is `@objectstack/spec`'s; the REFUSALS are this driver's
 *
 * Every paragraph above describes a ruling four consumers had to agree on and
 * implemented four times — here, in `driver-sql` (whose copy this one was
 * written to mirror, down to the variable names), in `driver-memory`'s matcher,
 * and nearly a fifth time inside `@objectstack/lint`. It lives once now, in
 * {@link reduceFilterVerdict}, proven against the same `FILTER_LOGIC_CASES`
 * table this driver's conformance suite runs. What stays here is WHICH shapes
 * this translator refuses and how it words them, handed over as
 * {@link MONGO_FILTER_VERDICT_HOOKS} and invoked from exactly the positions
 * they were invoked from before.
 */
function reduceFilterNode(node: Record<string, unknown>, path: string): FilterVerdict {
  return reduceFilterVerdict(node, { ...MONGO_FILTER_VERDICT_HOOKS, path });
}

/** [#5239] The verdict of ONE key of a filter node. */
function reduceFilterKey(key: string, value: unknown, path: string): FilterVerdict {
  return reduceFilterKeyVerdict(key, value, { ...MONGO_FILTER_VERDICT_HOOKS, path });
}

/**
 * [#5659] This translator's half of the reduction: the shape refusals, at the
 * positions the shared walk visits them.
 *
 * The two `assert*` functions are wrapped in arrows rather than passed by
 * reference because they are TypeScript assertion functions, whose narrowing is
 * meaningless through a property reference. Nothing else about the call changes.
 */
const MONGO_FILTER_VERDICT_HOOKS: FilterVerdictHooks = {
  assertNodeList: (value, key, path) => assertFilterNodeList(value, key, path),
  assertNode: (value, path) => assertFilterNode(value, path),
  classifyKey: (key, value, here) => classifyFilterKey(key, value, here),
};

/**
 * [#5239] The verdict of ONE **non-combinator** key — and this translator's gate
 * on what a field constraint may not be.
 *
 * `here` is the already-joined path of the key, exactly as the reduction hands
 * it over; the three combinator arms this used to open with are the shared
 * walk's now.
 *
 * MongoDB's own answer to an empty combinator is worth keeping written down,
 * because the reduction is what spares this driver from it: `$and`/`$or` with an
 * empty array is rejected outright (`$and/$or/$nor must be a nonempty array`),
 * so `{ $or: [] }` used to be a 500-shaped throw rather than a verdict.
 */
function classifyFilterKey(key: string, value: unknown, here: string): FilterVerdict {
  // Query-level keys carry no predicate; the emitter skips them and so does the
  // verdict, so the two never disagree about what this node is worth.
  if (QUERY_LEVEL_KEYS.has(key)) return 'true';

  // [#5346] Everything still `$`-prefixed at this point is an UNDECLARED
  // combinator — the shared walk resolved `$and` / `$or` / `$not` before this
  // key ever reached the hook (#5659), and the four query-level keys are gone
  // one line up. It must come BEFORE the field gates below, because accepting
  // `$where` as a FIELD NAME is precisely what the emitter's field path did:
  // the key carries no `$`-prefixed sub-keys, so it fell to the implicit-equality
  // arm and was written into the outgoing document verbatim. Measured on
  // `origin/main` @ 76d74ecb4:
  //
  //   translateFilter({ $where: 'return true' })    => {"$where":"return true"}
  //   translateFilter({ $nor: [{ stage: 'won' }] }) => {"$nor":[{"stage":"won"}]}
  //
  // Both documents reached MongoDB unchanged and were EXECUTED by it. `$where`
  // is server-side JavaScript — the exact hazard the emitter's `default:` arm
  // names as its P0 reason for refusing the same spellings one level down, in
  // the FIELD position. That gate was only ever installed at the field position;
  // this is the node position, where the driver was still passing them through.
  //
  // On the walk rather than in the emitter for the reason #5327 gave and this
  // driver's `$null` / `$icontains` gates below already follow: the emitter is
  // skipped wholesale when a boolean identity settles the enclosing node.
  // Measured on the same commit, `{ $or: [ {}, { $where: 'x' } ] }` translated
  // to `{}` — the `{}` disjunct reduces the `$or` to TRUE and no emitter arm
  // ever sees the `$where`, so an emitter-side gate would refuse it or ignore it
  // depending on its SIBLINGS.
  if (key.startsWith('$')) throw unknownLogicalOperatorError(key, here);

  // [#5376] `{ field: {} }` — a field constrained by ZERO operators, ruled
  // REFUSE on #5240 and gated by #5327 on driver-sql / driver-sqlite-wasm /
  // driver-memory / formula. This driver was the fifth backend and the one still
  // ANSWERING it: `translateFilter({ stage: {} })` => `{"stage":{}}`, which
  // MongoDB reads as "stage is deep-equal to the empty document" — not FALSE, a
  // DIFFERENT filter that merely looks like FALSE on ordinary data (the same
  // reading #5327 measured mingo giving it, where a deliberately seeded `a: {}`
  // row WAS selected).
  //
  // Here for the same reason as the gate above, and #5327's original argument
  // verbatim: `{ $or: [ { a: {} }, {} ] }` translated to `{}` on the measured
  // commit, so the emitter never reached `{ a: {} }` at all.
  //
  // The VERDICT is deliberately unchanged — a field key still contributes
  // `'clause'`, exactly as #5239 classified it. This adds a refusal; it does not
  // reclassify a surviving shape, so every filter that translated before
  // translates byte-identically now.
  if (isEmptyFieldConstraint(value)) throw emptyFieldConstraintError(key, here);

  // [#19949] A `{ $field }` cross-field reference in ANY comparand position is
  // refused: this driver has no lowering for a column-to-column comparison,
  // and without this gate it emitted the reference as a LITERAL sub-document.
  // Measured through mingo 7.2.4 (the query-semantics proxy; a live `mongod`
  // is not measurable here) over the rows `{s:'a',t:'a'}` and `{s:'a',t:'b'}`:
  // `{ s: { $ne: { $field: 't' } } }` selected BOTH rows and `$eq` selected
  // none. `record.s != record.t` is exactly what `compileCelToFilter` lowers
  // an RLS `using` clause to, and the policy is AND-composed into the read
  // after the engine's comparand seams, so this translator is the only face
  // between it and the server: the read restriction widened to every row.
  // The negated positions widened the same way — `$nin: [ref]`,
  // `$notContains: ref`, and `$eq: ref` under `$not` (lowered to `$nor`).
  //
  // On the WALK, for the reason the gates below give: `{ $or: [ {}, { s:
  // { $ne: ref } } ] }` reduces to TRUE on its first disjunct, so an
  // emitter-side gate would refuse or ignore the reference depending on its
  // siblings. FIRST among the comparand gates, so every reference answers one
  // refusal whichever operator carries it. ⛔ Not implemented as a `$expr`
  // column comparison: the ruling on this driver is refuse, not lower.
  if (carriesFieldReference(value)) throw fieldReferenceUnsupportedError();
  // [#25808] …and a now-anchored comparand, for the same reason: translated,
  // the anchor object would be a literal sub-document.
  if (carriesNowAnchor(value)) throw nowAnchorUnsupportedError();

  // [#5347] `$null`'s comparand is a boolean by declaration. Checked on THIS
  // walk rather than in the emitter's `$null` arm because the emitter is
  // skipped wholesale by a boolean identity: `{ $or: [ {}, { stage: { $null:
  // 'yes' } } ] }` reduces to TRUE on its first disjunct, so an emitter-side
  // gate would refuse the comparand or ignore it depending on its SIBLINGS —
  // the "gate conditional on evaluation order" #5368 placed driver-sql's and
  // driver-memory's gates on their walks to rule out. #5368 landed this
  // driver's gate in the emitter because no walk existed here yet; #5239's
  // reduction is that walk, so the gate moved with it. `hasOwnProperty` rather
  // than `'$null' in value` so an inherited key can never trip the gate.
  // `{ $null: undefined }` still counts: the key is own and enumerable, and
  // `undefined` is exactly one of the comparands #5347 measured a divergence
  // on.
  if (
    isFilterNode(value) &&
    Object.prototype.hasOwnProperty.call(value, '$null') &&
    typeof value.$null !== 'boolean'
  ) {
    throw nonBooleanNullComparandError(key, value.$null, `${here}.$null`);
  }

  // [#20897] `$exists`' comparand is a boolean by the same declaration, and the
  // ruling that refused `$null`'s third value (#5347-A) was applied to this one
  // by name (#5369, ruled on #5298). Gated on this walk for `$null`'s
  // evaluation-order reason, one paragraph up. Before it, the emitter's
  // `value === true` arm lowered every non-boolean to `$eq: null`, so
  // `{ stage: { $exists: 'yes' } }` asked MongoDB for the rows with NO value.
  if (
    isFilterNode(value) &&
    Object.prototype.hasOwnProperty.call(value, '$exists') &&
    typeof value.$exists !== 'boolean'
  ) {
    throw nonBooleanExistsComparandError(key, value.$exists, `${here}.$exists`);
  }

  // [#20444] `$empty`'s comparand is a boolean by the same declaration, gated on
  // this walk for the same evaluation-order reason as `$null` above.
  if (
    isFilterNode(value) &&
    Object.prototype.hasOwnProperty.call(value, '$empty') &&
    typeof value.$empty !== 'boolean'
  ) {
    throw nonBooleanEmptyComparandError(key, value.$empty, `${here}.$empty`);
  }

  // [#6520] `$icontains`' comparand is a NON-EMPTY string, gated on the WALK for
  // the same reason `$null` is one paragraph up: a gate in the emitter fires or
  // not depending on whether a boolean identity settled the enclosing node
  // first, so `{ $or: [ {}, { name: { $icontains: '' } } ] }` would refuse or
  // not depending on its siblings. The condition and the message are
  // `driver-sql`'s `icontainsComparandError`, word for word — an empty
  // comparand matches every row, and a predicate that constrains nothing WIDENS
  // (#3948).
  if (
    isFilterNode(value) &&
    Object.prototype.hasOwnProperty.call(value, '$icontains') &&
    !isPhoneDigits(value.$icontains) &&
    (typeof value.$icontains !== 'string' || value.$icontains === '')
  ) {
    throw icontainsComparandError(key, value.$icontains, `${here}.$icontains`);
  }

  // [#5346] `$between`'s comparand is a two-element `[min, max]` array, gated on
  // the WALK for the third time in this function and for the same reason. The
  // emitter's arm was `if (Array.isArray(value) && value.length === 2) { … }`
  // with NO else, so a malformed comparand wrote nothing and the field
  // normalised to `{}` — measured on `origin/main` @ 76d74ecb4, all three of
  // `$between: 5`, `$between: [1]` and `$between: [1,2,3]` translated to
  // `{"score":{}}`, i.e. the range silently became the empty-document
  // exact-match one paragraph up. The twin of the arm #5328 fixed on
  // driver-memory, down to the missing else.
  //
  // `{ $or: [ {}, { s: { $between: 5 } } ] }` translated to `{}` on the same
  // commit — the sibling dependence again, so the load-bearing copy is here.
  if (
    isFilterNode(value) &&
    Object.prototype.hasOwnProperty.call(value, '$between') &&
    !isBetweenRange(value.$between)
  ) {
    throw malformedBetweenError(key, value.$between, `${here}.$between`);
  }

  // [#19886] `$ne`'s comparand is ONE value, gated on the WALK for the reason
  // the three gates above give: `{ $or: [ {}, { s: { $ne: [...] } } ] }`
  // reduces to TRUE on its first disjunct, so an emitter-side gate would refuse
  // or ignore it depending on its siblings. Before this gate the shape was
  // emitted unchanged, and MongoDB reads `$ne` against an array operand as
  // "not equal to that array and not holding it as an element" — every scalar
  // row. On an RLS read that is a widening: the `using` clause is AND-composed
  // AFTER the engine's comparand-shape seam, so this driver was the only face
  // left between it and the server. `driver-sql` (unbindable comparand) and
  // `driver-memory` (array comparand) already refuse it with this envelope.
  //
  // ⚠️ Deliberately `$ne` ONLY. The equality position (`{ f: [...] }`,
  // `$eq: [...]`) is ruled to the shared face, and that ruling's own pin keeps
  // this translator passing it through unchanged — a driver-local copy there
  // would be a second implementation of the shared rule.
  if (
    isFilterNode(value) &&
    Object.prototype.hasOwnProperty.call(value, '$ne') &&
    Array.isArray(value.$ne)
  ) {
    throw arrayNotEqualComparandError();
  }

  // A field key always contributes a predicate — `'clause'`, exactly as #5239
  // classified it. The refusals above do not change that verdict for any shape
  // that survives them.
  return 'clause';
}

/**
 * [#5158] A `FilterArray` reached the driver unlowered — the twin of
 * `driver-sql`'s and `driver-memory`'s `filterArrayReachedDriverError`, word
 * for word so the three backends answer one condition with one wording, in the
 * ADR-0112 envelope (`400 INVALID_FILTER`) every sibling filter refusal speaks.
 */
function filterArrayReachedDriverError(filters: unknown[]): Error {
  return unsupportedFilterError(
    `A filter ARRAY reached the driver: ${JSON.stringify(filters)}. ` +
    `'where' is a FilterCondition object; the array form ('FilterArray') is input-only ` +
    `authoring sugar and is lowered by @objectstack/spec parseFilterAST() at the engine ` +
    `and protocol doors before any driver sees it. This driver no longer carries a ` +
    `second compiler for it — call through ObjectQL, or lower the value yourself with ` +
    `parseFilterAST(). Note the INFIX join form ([condA, "or", condB]) has no lowering at ` +
    `all: write the prefix form ["or", condA, condB].`,
  );
}

/**
 * [#4436 / #5240] A filter this driver cannot evaluate, in the ADR-0112
 * envelope every sibling filter refusal across the backends speaks.
 *
 * Extracted from {@link filterArrayReachedDriverError}, which built the same
 * `INVALID_FILTER` / 400 error inline — it was this package's only refusal
 * carrying a wire identity, so there was nothing to share it with until #5347
 * added a second. It is deliberately the SAME envelope as `driver-sql`'s and
 * `driver-memory`'s `unsupportedFilterError`, not a third: #3948 made the
 * backends agree that an uncompilable filter is a refusal, and a suite that
 * swaps one driver for another must see one `400 INVALID_FILTER`, not a coded
 * refusal on three backends and a bare `{ error }` on the fourth.
 *
 * [#5702] The carve-out that used to close this comment is GONE. It read: *"the
 * `default:` arm of {@link translateFieldOperators} still throws a bare `Error`
 * with a `[mongodb]` prefix, outside this envelope. That is #5346's, filed and
 * measured separately."* That arm now routes through this constructor, so this
 * package no longer answers an unknown or retired operator with a 500-shaped
 * body while its three siblings answer `400 INVALID_FILTER` — which was the last
 * place the sentence two paragraphs up was not yet true.
 */
function unsupportedFilterError(message: string): Error {
  const err = new Error(message) as Error & { code?: string; status?: number };
  err.code = StandardErrorCode.enum.INVALID_FILTER;
  err.status = 400;
  return err;
}

/**
 * [#19886] `$ne` whose comparand is an array.
 *
 * The field, the value and the position are withheld from the message:
 * this translator receives the RLS `using` predicate AND-composed into the
 * caller's `where`, and the caller who reads the 400 is not the author of that
 * predicate, whose comparand may be a resolved membership set (other users'
 * ids). That is the posture `driver-sql`'s withheld refusals took for the
 * same reason. The message carries the refusal's identity and the remedy.
 */
function arrayNotEqualComparandError(): Error {
  return unsupportedFilterError(
    'A "$ne" comparison in this filter received an array as its comparand. "$ne" compares one ' +
      'value; for "none of these values" use "$nin". It is refused rather than translated because ' +
      'MongoDB reads "$ne" against an array operand as "not equal to that array and not holding it ' +
      'as an element", which every scalar value satisfies. The field and the value are withheld ' +
      'from this message because the filter may be an access policy the caller did not write.',
  );
}

/**
 * [#19949] Is `value` shaped like a spec `FieldReferenceSchema` reference —
 * a non-array object carrying a `$field` key?
 *
 * SHAPE only, spelled as `@objectstack/spec`'s schema door spells its own
 * `isFieldReferenceShape` (not exported there): a `{ $field }` whose value is
 * not a string is a MALFORMED reference, and it is refused with the rest
 * rather than emitted as the literal document the well-formed one used to be.
 */
function isFieldReferenceShape(value: unknown): boolean {
  return !!value && typeof value === 'object' && !Array.isArray(value) && '$field' in value;
}

/**
 * [#19949] Does this field constraint compare against a `{ $field }` reference
 * in a position this translator would otherwise emit as a literal value?
 *
 * - the whole constraint, in the implicit-equality position — the bare
 *   `{ field: { $field: … } }` form, or a list holding a reference;
 * - any operator's comparand — `{ field: { $ne: { $field: … } } }`, an
 *   `addDays` offset included;
 * - any member of a list comparand — `$in` / `$nin` members, `$between`
 *   endpoints, an array handed to `$ne` / `$eq`.
 *
 * Only `$`-prefixed keys are read as operators, exactly as the emitter reads
 * them: `{ field: { nested: { $field: … } } }` has no operator and stays the
 * nested-document exact match it always was. A list WITHOUT a reference is
 * not this gate's business either way — the equality slot's array is ruled to
 * the shared comparand-shape face, and `$ne`'s is refused just below.
 */
function carriesFieldReference(spec: unknown): boolean {
  if (holdsFieldReference(spec)) return true;
  if (!isFilterNode(spec)) return false;
  for (const [op, comparand] of Object.entries(spec)) {
    if (op.startsWith('$') && holdsFieldReference(comparand)) return true;
  }
  return false;
}

/** [#19949] A `{ $field }` reference, or a list with one among its members. */
function holdsFieldReference(comparand: unknown): boolean {
  if (isFieldReferenceShape(comparand)) return true;
  return Array.isArray(comparand) && comparand.some(isFieldReferenceShape);
}

/**
 * [#25808] A `{ $now: true, addDays }` now-anchored comparand (`NowAnchorSchema`,
 * maintainer ruling 2026-10-26) — by SHAPE, an object carrying a `$now` key,
 * as {@link isFieldReferenceShape} reads a reference; in every position
 * {@link carriesFieldReference} reads, for the same reason. The engine's token
 * resolver may already have pinned `$now` to an ISO string; the shape is the
 * same either way, and this translator has no lowering for "the current
 * instant plus a column's worth of days" in any spelling.
 */
function isNowAnchorShape(value: unknown): boolean {
  return !!value && typeof value === 'object' && !Array.isArray(value) && '$now' in value;
}

function carriesNowAnchor(spec: unknown): boolean {
  if (holdsNowAnchor(spec)) return true;
  if (!isFilterNode(spec)) return false;
  for (const [op, comparand] of Object.entries(spec)) {
    if (op.startsWith('$') && holdsNowAnchor(comparand)) return true;
  }
  return false;
}

function holdsNowAnchor(comparand: unknown): boolean {
  if (isNowAnchorShape(comparand)) return true;
  return Array.isArray(comparand) && comparand.some(isNowAnchorShape);
}

/**
 * [#19949] A `{ $field }` cross-field reference reached this translator.
 *
 * The field, the referenced field, the operator and the position are withheld
 * from the message, as {@link arrayNotEqualComparandError} withholds them and
 * for its reason: this translator receives the RLS `using` predicate
 * AND-composed into the caller's `where`, and the caller who reads the 400 is
 * not the author of that predicate. The message carries the refusal's identity
 * — the unsupported feature, named — and the remedy.
 */
function fieldReferenceUnsupportedError(): Error {
  return unsupportedFilterError(
    'The MongoDB driver does not support field-to-field comparison ({ "$field": … }): this filter ' +
      'compares a field against another field of the same record, and the driver has no lowering ' +
      'for a column-to-column comparison. It is refused rather than translated because MongoDB ' +
      'would read the reference as a literal sub-document, so "$ne" would match every row and ' +
      '"$eq" none. Compare against a literal value instead. The fields and the operator are ' +
      'withheld from this message because the filter may be an access policy the caller did not write.',
  );
}

/**
 * [#25808] A `{ $now, addDays }` now-anchored comparand reached this
 * translator. Withheld as {@link fieldReferenceUnsupportedError} withholds,
 * for its reason; the message names the feature and the remedy. The offset
 * may be a column of the record (the ruled shape), which is exactly the
 * column-to-value arithmetic this driver has no lowering for.
 */
function nowAnchorUnsupportedError(): Error {
  return unsupportedFilterError(
    'The MongoDB driver does not support a now-anchored comparand ({ "$now": true, "addDays": … }): ' +
      'this filter compares a field against the current instant shifted by a number of days that may ' +
      'be held in another field of the same record, and the driver has no lowering for that ' +
      'arithmetic. It is refused rather than translated because MongoDB would read the anchor as a ' +
      'literal sub-document, so "$ne" would match every row and the orderings none. Compare against ' +
      'a literal instant, or the "{N_days_ago}" placeholder, instead. The field and the operator are ' +
      'withheld from this message because the filter may be an access policy the caller did not write.',
  );
}

/**
 * [#5347] `$null` whose comparand is not a boolean.
 *
 * The leading sentence is `driver-sql`'s, verbatim — one condition, one wording
 * (#5240) — and the tail records the measurement that made the refusal the
 * ruling: on one row with `stage: 'won'` and one with `stage: null`,
 * `{ stage: { $null: 'yes' } }` returned the NULL row on driver-sql /
 * driver-sqlite-wasm / Turso local, the VALUED row here and on driver-memory's
 * query path, and BOTH rows through driver-memory's reference matcher. Three
 * readings of one declared operator, none of them anyone's decision — just what
 * a two-branch conditional does with a third value.
 */
function nonBooleanNullComparandError(field: string, value: unknown, path: string): Error {
  return unsupportedFilterError(
    `Operator "$null" on field "${field}" requires a boolean comparand (true or false). ` +
      `Received ${describeFilterOperand(value)} (${safeShapePreview(value)}) at ${path}. ` +
      `@objectstack/spec FieldOperatorsSchema declares $null as a boolean. It is refused rather ` +
      `than coerced because the backends read a non-boolean in OPPOSITE directions — driver-sql ` +
      `compiled IS NULL (anything but false), this driver and driver-memory's query path ` +
      `compiled IS NOT NULL (anything but true), and driver-memory's matcher dropped the ` +
      `constraint entirely. Note "false" the STRING is truthy, so it landed on the side opposite ` +
      `the false it was written to mean.`,
  );
}

/**
 * [#20897] `$exists` whose comparand is not a boolean — the twin of
 * {@link nonBooleanNullComparandError}, under the same ruling (#5347-A,
 * applied to `$exists` by #5369).
 *
 * The words are `driver-sql`'s `nonBooleanExistsComparandError`, verbatim —
 * one condition, one wording (#5240) — with its "this driver" clause re-aimed
 * at the backend it names, as the `$null` twin names `driver-sql`. Measured on
 * `translateFilter` at `origin/main` `f6ccca4a` before the refusal: `'yes'`,
 * `1`, `0`, `null` and the string `'false'` each translated to
 * `{ stage: { $eq: null } }` — the no-value rows — because the emitter asked
 * `value === true` and sent everything else to the other side.
 */
function nonBooleanExistsComparandError(field: string, value: unknown, path: string): Error {
  return unsupportedFilterError(
    `Operator "$exists" on field "${field}" requires a boolean comparand (true or false). ` +
      `Received ${describeFilterOperand(value)} (${safeShapePreview(value)}) at ${path}. ` +
      `@objectstack/spec FieldOperatorsSchema declares $exists as a boolean. It is refused rather ` +
      `than coerced for the same reason $null is: a non-boolean lands on whichever side ` +
      `the backend's two-branch conditional happens to default to, and those defaults point in ` +
      `OPPOSITE directions — driver-sql's \`=== false\` test compiles IS NOT NULL for anything ` +
      `but false, this driver's \`=== true\` test compiled IS NULL for anything but true. Note ` +
      `"false" the STRING is truthy, so it lands on the side opposite the false it was written ` +
      `to mean.`,
  );
}

/**
 * [#20444] `$empty` whose comparand is not a boolean. The leading sentence is
 * `driver-sql`'s `nonBooleanEmptyComparandError`, verbatim — one condition,
 * one wording (#5240).
 */
function nonBooleanEmptyComparandError(field: string, value: unknown, path: string): Error {
  return unsupportedFilterError(
    `Operator "$empty" on field "${field}" requires a boolean comparand (true or false). ` +
      `Received ${describeFilterOperand(value)} (${safeShapePreview(value)}) at ${path}. ` +
      `@objectstack/spec FieldOperatorsSchema declares $empty as a boolean: true asks for the ` +
      `empty rows, false for their exact complement.`,
  );
}

/**
 * [#20444] `$empty` aimed at a field whose declaration this translator was not
 * handed — an object never passed through `syncSchema`, a field its schema
 * does not name, one declared with no `type`, or a standalone call to
 * {@link translateFilter} with no {@link ValueShapeResolver}. What counts as
 * empty is the field's DECLARED row of the ruled table, so there is nothing to
 * translate without it: refused, never guessed.
 */
function undeclaredEmptyOperatorFieldError(field: string, path: string): Error {
  return unsupportedFilterError(
    `Operator "$empty" on field "${field}" at ${path} targets a field whose declaration this ` +
      `driver does not hold (no declared type — the object's schema was never synced, or does not ` +
      `declare the field). What counts as empty is the field's DECLARED row of the ruled table — ` +
      `null or '' for a text-like type, null or [] for a multi-value field, null only for every ` +
      `other type — so the operator is refused rather than guessed. Declare the field, or use ` +
      `"$null" for "has no value".`,
  );
}

/**
 * [#20444] A field's DECLARED value shape — its `type` and `multiple`, the
 * slice the spec's `expandEmptyOperator` reads — or `undefined` when the
 * declaration is not held. `MongoDBDriver` answers it from the declaration
 * `syncSchema` recorded, the way it answers {@link TemporalFieldKindResolver}.
 */
export type ValueShapeResolver = (field: string) => ValueShapeFieldDef | undefined;

/**
 * Is a field with this DECLARED value shape JSON-stored — the population on
 * which `$contains` / `$notContains` ask MEMBERSHIP rather than SUBSTRING?
 *
 * The contract is `FILTER_OPERATORS`' `$contains` docblock
 * (`@objectstack/spec`): on a `multiple: true` field or a JSON-stored type,
 * `$contains: v` asks whether `v` is a member of the stored array; on a scalar
 * string column it stays the substring test. The question is selected by the
 * DECLARATION, never by the row, so this reads the shape `MongoDBDriver.syncSchema`
 * recorded: `STRUCTURED_JSON_TYPES`, or a multi-valued field
 * (`isMultiValueField`, which covers `MULTI_OPTION_TYPES`) — the two halves
 * `driver-sql`'s JSON-column registry and `driver-memory`'s population are built
 * from.
 *
 * **No declaration ⇒ `false`.** A field whose declaration this translator was
 * not handed — an object never synced, a field its schema does not name, a
 * standalone {@link translateFilter} call with no {@link ValueShapeResolver} —
 * keeps the substring reading, exactly as `SqlDriver.isJsonColumn` answers for
 * a table it was never told about.
 */
function isJsonStoredShape(shape: ValueShapeFieldDef | undefined): boolean {
  if (!shape) return false;
  return STRUCTURED_JSON_TYPES.has(shape.type) || isMultiValueField(shape);
}

/**
 * The stored MEMBERS a `$contains` comparand names on a JSON-stored field.
 *
 * The comparand is a STRING by contract, so a member stored as a JSON number or
 * boolean is named by its TEXT: `'1'` names the string `'1'` OR the number `1`,
 * `'true'` the string OR `true`, `'null'` the string OR `null`, and `'1.50'`
 * the number `1.5`. That is `@objectstack/core`'s `jsonMembershipCandidates`,
 * the one rule every SQL dialect binds, which answers each candidate as JSON
 * TEXT; parsing it gives the value MongoDB compares a stored element against.
 * One rule, read in two encodings, so this driver and the SQL family cannot
 * disagree about WHICH members a comparand names.
 */
function containsMembers(value: unknown): unknown[] {
  return jsonMembershipCandidates(value).map((candidate) => JSON.parse(candidate) as unknown);
}

/**
 * The un-negated MEMBERSHIP test `$contains` lowers to on a JSON-stored field:
 * some element of the stored array IS one of the members the comparand names.
 *
 * `$elemMatch` is array-only by construction, so a stored scalar, an object or
 * `null` has no member — the answer `driver-sql` gives on every dialect (its
 * constructs are array-only too). The `$not: { $type: 'array' }` clause keeps a
 * NESTED array out: `$in` reaches through an element that is itself an array,
 * so `[['u1']]` would otherwise answer `'u1'`, where SQLite compares the
 * element's JSON text `["u1"]` and does not. `driver-memory` emits the same
 * document for the same question (`InMemoryDriver.filterContainsTest`), and
 * mingo is that package's MongoDB-compatible evaluator.
 *
 * Before this test existed, `$contains` wrote `$regex` here on every field, and
 * MongoDB applies a `$regex` to each element of an array value: `'u1'` matched
 * a stored `['u10']` and `'red'` a stored `['redwood']`, substrings across the
 * member boundary the contract rules out.
 */
function containsMembershipTest(value: unknown): Record<string, unknown> {
  return { $elemMatch: { $in: containsMembers(value), $not: { $type: 'array' } } };
}

/**
 * [#20444] Translate `{ field: { $empty: true | false } }` by the field's
 * DECLARED row of the ruled 「is empty」 table — ruling B on #20311 (record
 * 5861435168), spelled as this operator by ruling A on #20399 (record
 * 5865693155) — through the spec's one expansion, `expandEmptyOperator`:
 *
 * | declared row | `$empty: true` | `$empty: false` — the exact complement |
 * |---|---|---|
 * | `null_only` | `{ f: { $eq: null } }` | `{ f: { $ne: null } }` |
 * | `text` | `{ f: { $in: [null, ''] } }` | `{ f: { $nin: [null, ''] } }` |
 * | `multi_value` | `{ $or: [{ f: { $eq: null } }, { f: { $size: 0 } }] }` | the same pair under `$nor` |
 *
 * MongoDB's `null` equality matches a missing field as well as a stored null,
 * so both readings of "no value" are empty on every row — the answer the
 * `$null` arm already gives. The empty list is tested with `$size: 0`, never
 * as an equality comparand (`{ f: [] }` also matches an array HOLDING an empty
 * array, and ruling 乙 on #19757 keeps `[]` out of the equality slot anyway).
 *
 * Emitted as its OWN document, AND-ed beside the field's other operators by
 * {@link translateCondition}, rather than written into their operator map: the
 * multi-value row is an OR over two tests no single field operator spells, and
 * a separate conjunct can never contest a lowered key with a sibling operator
 * (the {@link assembleLoweredWrites} clobber class). The flag's boolean shape
 * was settled on the walk; the re-check is the totality floor.
 */
function translateEmptyOperator(
  field: string,
  flag: unknown,
  valueShape: ValueShapeResolver | undefined,
  path: string,
): Filter<any> {
  if (typeof flag !== 'boolean') throw nonBooleanEmptyComparandError(field, flag, path);
  const shape = valueShape?.(field);
  if (!shape) throw undeclaredEmptyOperatorFieldError(field, path);
  const expansion = expandEmptyOperator(shape);
  switch (expansion.arm) {
    case 'null_only':
      return { [field]: flag ? { $eq: null } : { $ne: null } };
    case 'text':
      return { [field]: flag ? { $in: [null, ''] } : { $nin: [null, ''] } };
    case 'multi_value': {
      const branches: Filter<any>[] = [{ [field]: { $eq: null } }, { [field]: { $size: 0 } }];
      return flag ? { $or: branches } : { $nor: branches };
    }
    default: {
      // A closed union of three rows; a fourth is a spec change this driver
      // was not taught, and it must fail loudly rather than answer for it.
      const unknownArm: never = expansion.arm;
      throw unsupportedFilterError(`No $empty arm for the declared row ${JSON.stringify(unknownArm)}.`);
    }
  }
}

/** [#5376] Is this field spec `{}` — a field constrained by ZERO operators? */
function isEmptyFieldConstraint(spec: unknown): boolean {
  return isFilterNode(spec) && Object.keys(spec).length === 0;
}

/** [#5346] Is this `$between` comparand the declared two-element `[min, max]`? */
function isBetweenRange(value: unknown): value is [unknown, unknown] {
  return Array.isArray(value) && value.length === 2;
}

/**
 * [#5376 / #5240] `{ field: {} }` — a field constrained by ZERO operators.
 *
 * The leading sentences are `driver-sql`'s and `driver-memory`'s, verbatim —
 * one condition, one wording (#5240). Only the closing clause differs, because
 * only it is about what THIS driver used to do with the shape.
 *
 * One declared shape, four answers before #5327: `driver-sql` refused it at the
 * top level while DROPPING it inside `$and`/`$or`/`$not` (a predicate that emits
 * nothing matches every row), `driver-memory` and `@objectstack/formula`
 * answered "matches nothing", and this driver translated it to `{ field: {} }`
 * — which MongoDB reads as a field deep-equal to the empty document. That is the
 * subtlest of the four: it is not the FALSE the ruling declined to take, it is a
 * DIFFERENT filter that returns zero rows on ordinary data and non-zero rows the
 * moment a document actually stores `{}` there. #5327's measurement of mingo
 * found exactly that — a deliberately seeded `a: {}` row was selected.
 *
 * Ruled on #5240: refused everywhere, in the ADR-0112 envelope every sibling
 * filter refusal speaks. The shape is almost always an authoring accident (a
 * filter builder that recorded a field and never its operator, or generated
 * metadata that lost one), and every silent reading answers it with a row count
 * the author never asked for.
 */
function emptyFieldConstraintError(field: string, path: string): Error {
  return unsupportedFilterError(
    `Field constraint at ${path} carries zero operators ({ "${field}": {} }). A field constraint ` +
      `must name at least one operator (e.g. { "${field}": { "$eq": "value" } }) or be a direct ` +
      `comparand (e.g. { "${field}": "value" }). It is refused rather than translated because the ` +
      `backends disagreed on what it means — driver-sql dropped it inside $and/$or/$not (matching ` +
      `EVERY row), driver-memory / @objectstack/formula answered "matches nothing", and this ` +
      `driver translated it to { "${field}": {} }, which MongoDB evaluates as "${field} equals the ` +
      `empty document" — a DIFFERENT filter that only looks like "matches nothing" until a ` +
      `document actually stores an empty object there.`,
  );
}

/**
 * [#5346] A `$`-prefixed key in a NODE position that is not a declared
 * combinator.
 *
 * `FilterConditionSchema` declares exactly three (`LOGICAL_OPERATORS`: `$and`,
 * `$or`, `$not`); every other key of a node is a FIELD NAME. This translator's
 * field path was written on that assumption and nothing checked it, so `$where`,
 * `$nor`, `$expr` and friends fell to the implicit-equality arm and were written
 * into the outgoing query document VERBATIM:
 *
 * ```
 * { $where: 'return true' }    →  {"$where":"return true"}
 * { $nor: [{ stage: 'won' }] } →  {"$nor":[{"stage":"won"}]}
 * ```
 *
 * Measured on `translateFilter` directly (#5346, comment 5186668033 and
 * re-measured on `origin/main` @ 76d74ecb4). This is the one backend where the
 * consequence is EXECUTION rather than a wrong row count: `driver-sql` and
 * `driver-sqlite-wasm` compiled the same keys as COLUMN names and returned zero
 * rows (#5348, since refused), cloud's `RemoteTransport` did the same
 * (cloud#1077), but MongoDB is handed the document as written — `$where` is
 * server-side JavaScript and `$nor` is a real combinator the Filter Protocol
 * never declared. The emitter's field-level `default:` arm has refused these
 * exact spellings for that exact reason for two releases; the node position had
 * no such gate.
 *
 * The wording is `driver-memory`'s and `driver-sql`'s `unknownLogicalOperatorError`,
 * verbatim through the vocabulary sentence, because #3948 made the backends AGREE
 * that an uncompilable filter is a refusal and #5240 made one condition speak one
 * wording. Only the closing clause differs: it names what THIS driver used to do.
 */
function unknownLogicalOperatorError(key: string, path: string): Error {
  return unsupportedFilterError(
    `Unsupported filter combinator "${key}" at ${path}. A filter node's $-prefixed keys are the ` +
      `declared logical operators $and, $or and $not (@objectstack/spec LOGICAL_OPERATORS); every ` +
      `other key is a field name. It is refused rather than written into the query document as a ` +
      `FIELD of that name, which is what this driver used to do — sending it to MongoDB to be ` +
      `evaluated, so $where ran server-side JavaScript and $nor applied a combinator the Filter ` +
      `Protocol never declared.`,
  );
}

/**
 * [#5346] `$between` whose comparand is not a two-element `[min, max]` array.
 *
 * The leading sentence is `driver-sql`'s and `driver-memory`'s, verbatim — one
 * condition, one wording (#5240) — and the tail records what this driver did
 * instead. The arm was the exact twin of the one #5328 fixed on `driver-memory`,
 * down to the missing `else`: the two bounds were written only when the shape
 * checked out, so a malformed comparand left the field's operator document EMPTY
 * and the whole range vanished into `{ "field": {} }` — the empty-document
 * exact-match {@link emptyFieldConstraintError} refuses in its own right. One
 * dropped range, and `if (!rows.length)` cannot tell "genuinely none" from "the
 * range never compiled".
 */
function malformedBetweenError(field: string, value: unknown, path: string): Error {
  return unsupportedFilterError(
    `Operator "$between" on field "${field}" requires a [min, max] value array. ` +
      `Received ${describeFilterOperand(value)} (${safeShapePreview(value)}) at ${path}. ` +
      `It is refused rather than skipped: a range that compiles to no predicate answers with a ` +
      `row count the author never asked for. This driver dropped both bounds and normalised the ` +
      `field to {}, which MongoDB then evaluates as "equals the empty document" — so the query ` +
      `ran, reported nothing, and returned rows chosen by a filter nobody wrote.`,
  );
}

/**
 * [#6520] `$icontains` received a comparand that is not a non-empty string.
 *
 * The twin of `driver-sql`'s and `driver-memory`'s constructor of the same name,
 * word for word: #3948 made the backends agree that an uncompilable filter is a
 * loud refusal rather than a silent match-everything, and a suite that swaps one
 * driver for another has to read one sentence in one envelope. Two rejections in
 * one constructor because they are one mistake at one position — a non-string
 * would have to be coerced into text the query never asked for, and an empty one
 * matches every row.
 */
function icontainsComparandError(field: string, value: unknown, path: string): Error {
  const shown = typeof value === 'string' ? `""` : JSON.stringify(value) ?? String(value);
  return unsupportedFilterError(
    `Operator "$icontains" on field "${field}" at ${path} requires a NON-EMPTY string comparand, ` +
      `received ${shown}. "$icontains" is a case-insensitive LITERAL substring search, so its ` +
      `comparand is the text to look for — an empty one matches every row (a predicate that ` +
      `constrains nothing), and a non-string one would have to be coerced into text this query ` +
      `never asked for.`,
  );
}

/** A short type name for an operand a filter refusal has to describe. */
function describeFilterOperand(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  const kind = typeof value;
  if (kind !== 'object') return kind;
  const ctor = (value as { constructor?: { name?: string } }).constructor;
  return ctor?.name && ctor.name !== 'Object' ? ctor.name : 'object';
}

/** A short, non-throwing rendering of an offending value for a message. */
function safeShapePreview(value: unknown): string {
  try {
    const json = JSON.stringify(value);
    if (typeof json !== 'string') return typeof value;
    return json.length > 80 ? `${json.slice(0, 77)}...` : json;
  } catch {
    return typeof value;
  }
}

/**
 * [ADR-0139 D3] Whether this process has logged the `ReadableIds` refusal: once
 * per driver. This driver carries no injectable logger, and the refusal is
 * raised in this module's pure translation, so the line goes to the console
 * once per process; every refusal still reaches the caller.
 */
const READABLE_IDS_REFUSAL_LOG = { logged: false };

/**
 * Translate an ObjectStack `where` clause into a MongoDB filter document.
 *
 * The `where` clause can be:
 * 1. A FilterCondition object (MongoDB-style with `$` operators)
 * 2. A plain key-value object for implicit equality
 *
 * An ARRAY is refused (#5158) — see the module header.
 *
 * `temporalKind` resolves the declared temporal type of a field so comparands
 * land in the column's storage form (#4047) — a `Field.datetime` comparand
 * becomes a BSON `Date`, because MongoDB compares across BSON types by type
 * bracket and a string comparand matches no Date row at all. Omitting it keeps
 * the pure shape translation, which is what the standalone export is for.
 */
export function translateFilter(
  where: unknown,
  temporalKind?: TemporalFieldKindResolver,
  // [#20444] The declared value shape of each field, for `$empty`'s declared
  // row. Omitted, `$empty` is refused — the pure shape translation has no
  // declaration to read a row from. It also selects the question `$contains` /
  // `$notContains` ask: membership on a declared JSON-stored field; omitted,
  // every field keeps the substring reading.
  valueShape?: ValueShapeResolver,
): Filter<any> {
  if (!where) return {};

  if (Array.isArray(where)) {
    // `[]` still means "no filter" — unchanged.
    if (where.length === 0) return {};
    throw filterArrayReachedDriverError(where);
  }

  if (typeof where !== 'object') return {};

  // [ADR-0139 D3] This driver REFUSES the `ReadableIds` leaf — composed or not,
  // at any position — until a card measures a pipeline form of the
  // tenant-walled semi-join (ADR-0139 open item O3): INTERNAL_ERROR / 500,
  // ahead of the shape gate, which would answer the leaf `INVALID_FILTER` as
  // an author error. Every door and the aggregation pipeline translate their
  // `where` here, so one check covers them all. ⛔ No `DriverCapabilities` bit.
  const leaf = findMisplacedReadableIds(where, false);
  if (leaf) throw refuseReadableIdsOnce('driver-mongodb', leaf, console, READABLE_IDS_REFUSAL_LOG);

  // [#5239] Shape gate + structural reduction FIRST, over the WHOLE tree. Only
  // a `'clause'` node reaches the emitter, so `translateCondition` never has to
  // ask whether what it built came out empty.
  const node = where as Record<string, unknown>;
  const verdict = reduceFilterNode(node, 'filter');
  if (verdict === 'true') return {};
  if (verdict === 'false') return matchNothing();

  return translateCondition(node, temporalKind, 'filter', valueShape);
}

/**
 * Translate a FilterCondition object to a MongoDB filter.
 *
 * [#5239] Every combinator key is decided by {@link reduceFilterKey} BEFORE
 * anything is emitted, so an empty group is applied as its boolean IDENTITY
 * rather than dropped: a `'true'` key contributes nothing to the node's AND, a
 * `'false'` key contributes {@link matchNothing}, and only `'clause'` members
 * are translated. That is why every `$and`/`$or` array this function emits is
 * guaranteed non-empty — MongoDB rejects an empty one, and the old code handed
 * it straight through.
 */
function translateCondition(
  condition: Record<string, unknown>,
  temporalKind?: TemporalFieldKindResolver,
  // [#5347] Where in the filter tree this node sits, so a refusal can name the
  // position it refused — the same `filter.$or[0].stage` spelling driver-sql
  // and driver-memory print.
  path = 'filter',
  // [#20444] See {@link translateFilter}.
  valueShape?: ValueShapeResolver,
): Filter<any> {
  const mongoFilter: Record<string, unknown> = {};
  const andClauses: Filter<any>[] = [];

  for (const [key, value] of Object.entries(condition)) {
    switch (key) {
      case '$and':
      case '$or': {
        const here = `${path}.${key}`;
        const keyVerdict = reduceFilterKey(key, value, path);
        // TRUE is the AND identity for the node — it adds no condition. FALSE
        // makes the node match nothing.
        if (keyVerdict === 'true') break;
        if (keyVerdict === 'false') {
          andClauses.push(matchNothing());
          break;
        }
        // `'clause'` guarantees at least one branch survives: a TRUE member
        // would have made a `$or` TRUE, a FALSE member would have made a `$and`
        // FALSE, and both were handled above. Dropping the identity members is
        // what makes `{ $or: [{ a: 'x' }, { $or: [] }] }` mean `a = x` rather
        // than an empty `$or` MongoDB refuses.
        const branches = (value as unknown[])
          .map((sub, index) => ({ sub: sub as Record<string, unknown>, index }))
          .filter(({ sub, index }) => reduceFilterNode(sub, `${here}[${index}]`) === 'clause')
          .map(({ sub, index }) => translateCondition(sub, temporalKind, `${here}[${index}]`, valueShape));
        andClauses.push(key === '$and' ? { $and: branches } : { $or: branches });
        break;
      }

      case '$not': {
        const keyVerdict = reduceFilterKey(key, value, path);
        // NOT FALSE ≡ TRUE — no condition. NOT TRUE ≡ FALSE — zero documents.
        if (keyVerdict === 'true') break;
        if (keyVerdict === 'false') {
          andClauses.push(matchNothing());
          break;
        }
        const inner = translateCondition(
          value as Record<string, unknown>,
          temporalKind,
          `${path}.$not`,
          valueShape,
        );
        // MongoDB $not applies per-field; for top-level negation use $nor
        andClauses.push({ $nor: [inner] });
        break;
      }

      default:
        // Skip query-level keys that are not filter conditions
        if (QUERY_LEVEL_KEYS.has(key)) continue;

        if (value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) {
          // Check if this is an operator object (has $ keys)
          let objValue = value as Record<string, unknown>;
          const hasOps = Object.keys(objValue).some((k) => k.startsWith('$'));
          // [#20444] `$empty` becomes a document of its own, AND-ed beside the
          // field's other operators — see {@link translateEmptyOperator}.
          if (hasOps && Object.prototype.hasOwnProperty.call(objValue, '$empty')) {
            const { $empty: flag, ...rest } = objValue;
            andClauses.push(translateEmptyOperator(key, flag, valueShape, `${path}.${key}.$empty`));
            if (Object.keys(rest).length === 0) continue;
            objValue = rest;
          }
          if (hasOps) {
            const translated = translateFieldOperators(
              objValue, temporalKind?.(key), key, `${path}.${key}`, valueShape?.(key),
            );
            // [#13524] Lowered writes whose MongoDB key was already taken by a
            // sibling operator on the same field. Merging one would drop a
            // constraint silently, so each becomes its own `$and` branch — see
            // `assembleLoweredWrites()`. This consumed a single `_presenceAnd`
            // when the guard covered `$exists` alone (commit 9dac1ae01); it is a LIST now
            // because the class has several members and one field constraint
            // can contest more than one key.
            const extraAnd = translated._extraAnd as Record<string, unknown>[] | undefined;
            if (extraAnd) {
              delete translated._extraAnd;
              for (const branch of extraAnd) andClauses.push({ [key]: branch } as Filter<any>);
            }
            mongoFilter[key] = translated;
          } else {
            // Nested object — treat as exact match
            mongoFilter[key] = value;
          }
        } else {
          // Implicit equality
          mongoFilter[key] = coerceTemporalValue(value, temporalKind?.(key));
        }
    }
  }

  if (andClauses.length > 0) {
    if (Object.keys(mongoFilter).length > 0) {
      return { $and: [mongoFilter, ...andClauses] };
    }
    if (andClauses.length === 1) {
      return andClauses[0];
    }
    return { $and: andClauses };
  }

  return mongoFilter;
}

/**
 * [#13524] The canonical rank of an authorable field operator — the tie-break
 * that decides which writer of a CONTESTED lowered key keeps the inline slot.
 *
 * Read straight off the spec's `FILTER_OPERATORS` declaration order rather than
 * hand-copied, so a seventeenth operator is ranked the day it is declared. The
 * rank of `$exists` (last in that list) is what makes this generalisation emit,
 * byte for byte, the documents commit 9dac1ae01's guard already emits for the one
 * operator it moved. `$like` / `$ilike` are declared but NOT translated by this
 * driver — the `default:` arm refuses them before the assembly runs — so the
 * fallback below is a totality floor, never a live path.
 */
const FIELD_OPERATOR_RANK: ReadonlyMap<string, number> = new Map(
  FILTER_OPERATORS.map((op, index) => [op as string, index] as const),
);

/** One write of one lowered key, tagged with the operator that produced it. */
interface LoweredWrite {
  /** The AUTHORABLE operator this write came from — what ranks it. */
  readonly op: string;
  /** The key MongoDB understands, which is NOT always `op`. */
  readonly key: string;
  readonly value: unknown;
}

/**
 * [#13524] Assemble lowered writes into one operator document, promoting every
 * write whose key is already TAKEN into its own condition instead of letting it
 * overwrite the sitting one.
 *
 * ## The defect this closes — a CLASS, not an instance
 *
 * Several authorable operators do not translate to a key of their own name.
 * They write keys an author can ALSO write on the same field constraint, so two
 * constraints land on one key of one object literal and the second assignment
 * wins. One constraint disappears — no error, no warning, and nothing in the
 * emitted document to see it by — and WHICH one disappears is decided by the
 * author's key order, because that is the order `Object.entries` walks.
 *
 * Enumerated over the whole declared vocabulary (probed one operator at a time
 * and intersected, not reasoned), the contested keys on this face are:
 *
 * | lowered key | written by |
 * |---|---|
 * | `$eq`  | `$eq`, `$null: true`,  `$exists: false` |
 * | `$ne`  | `$ne`, `$null: false`, `$exists: true` |
 * | `$gte` | `$gte`, `$between` |
 * | `$lte` | `$lte`, `$between` |
 * | `$regex` | `$contains`, `$startsWith`, `$endsWith`, `$icontains` |
 *
 * [ADR-0053 D-D1 item 5, as amended] The table had a `$lt` row, and `$lte`
 * wrote `$lt` and `$ne` too: this translator applied the whole-day upper bound
 * itself (a bare-day `$lte` became `$lt` the next day, the last supported day
 * `$ne: null`). That rule is applied once at the seams now, and `$lte` and
 * `$between` write only the keys above. Where the lowering's `$lt` meets an
 * author's own `$lt` on one column, the lowering emits it as a conjunct of its
 * own (one operator per conjunct), so both bounds reach this translator and
 * survive it — `mongodb-operator-key-clobber.test.ts` pins both sides.
 *
 * One of those rows had not been named anywhere. The `$regex` row is this driver's alone:
 * `driver-memory` promotes its string family to `$and` branches already
 * (`_multiRegex`), while here `{name: {$startsWith: 'a', $endsWith: 'z'}}`
 * emitted `{name: {$regex: 'z$'}}` and its key-swapped twin `{name: {$regex:
 * '^a'}}` — measured, one anchor silently gone in each direction. `$not` is
 * written by `$notContains` and by nothing else, so it is covered here by
 * construction rather than curatively.
 *
 * On a declared JSON-stored field `$contains` writes `$elemMatch` instead of
 * `$regex` (its membership test), a key no other operator writes, so it
 * contests nothing; `$startsWith` / `$endsWith` / `$icontains` still meet on
 * `$regex` there, by the rule below.
 *
 * ## The rule, and why it is this one
 *
 * Free key → merge inline (the overwhelmingly common case). Taken key → the
 * write becomes its own `$and` branch on the same field, where both constraints
 * survive. That is exactly the guard commit 9dac1ae01 landed for `$exists` alone,
 * generalised to every writer rather than restated once per operator.
 * `driver-memory`'s reference matcher looped the operators and therefore could
 * not express this defect at all; it was the oracle both drivers agreed with
 * until commit `8fec76a2b` retired it, and `driver-memory`'s
 * `memory-operator-key-clobber.test.ts` keeps its answers as literal row sets.
 *
 * ## Why rank, and not author order
 *
 * The inline slot goes to the LOWEST-RANKED writer, never to the first one the
 * author happened to type. Author order would keep the ANSWER correct — `$and`
 * is commutative — while leaving the emitted DOCUMENT a function of key order,
 * which is the property this card exists to remove. Ranking makes which
 * constraint sits inline, and which branches are promoted, a pure function of
 * the constraint SET: the two key orders of one predicate emit DEEP-EQUAL
 * documents, and a test asserts exactly that.
 *
 * ⚠️ Deep-equal, not byte-identical, and the difference is deliberate. Writes
 * are COLLECTED in author order and only assembled here, so refusals still fire
 * in the order the author wrote them and an UNCONTESTED key still lands in its
 * original insertion position — `{$between: […], $lte: x}` and its twin emit
 * `{$gte, $lte}` with the two keys in opposite insertion order, carrying the
 * same constraints. A filter with no contested key emits exactly what it
 * emitted before.
 *
 * The promotion travels to `translateCondition` as an `_extraAnd` sentinel,
 * which lifts each branch into its `$and` list — the shape `_presenceAnd` used
 * before this subsumed it.
 */
function assembleLoweredWrites(writes: readonly LoweredWrite[]): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const byKey = new Map<string, LoweredWrite[]>();
  for (const write of writes) {
    const group = byKey.get(write.key);
    if (group) group.push(write);
    else byKey.set(write.key, [write]);
  }
  const extraAnd: Record<string, unknown>[] = [];
  for (const [key, group] of byKey) {
    // Single writer is the common case and must not be perturbed at all.
    if (group.length > 1) {
      group.sort(
        (a, b) =>
          (FIELD_OPERATOR_RANK.get(a.op) ?? Number.MAX_SAFE_INTEGER) -
          (FIELD_OPERATOR_RANK.get(b.op) ?? Number.MAX_SAFE_INTEGER),
      );
    }
    result[key] = group[0]!.value;
    for (let i = 1; i < group.length; i++) extraAnd.push({ [key]: group[i]!.value });
  }
  if (extraAnd.length > 0) result._extraAnd = extraAnd;
  return result;
}

/**
 * Translate ObjectStack field-level operators into MongoDB operators.
 *
 * `kind` is the declared temporal type of the field these operators apply to,
 * so each comparand lands in the field's storage form (#4047).
 *
 * [ADR-0053 D-D1 items 5 and 6, as amended] Every comparison is translated as
 * it is handed in. The whole-day upper bound — a bare `YYYY-MM-DD` `$lte` means
 * "through the whole of that day", and on the last supported day it bounds
 * nothing — is applied once, by the shared `lowerFilterCondition`
 * (`@objectstack/spec/data`) at the seams that feed this driver (the engine's
 * `where`, `aggregations[i].filter` and the RLS compile seam). A seam-fed
 * filter therefore arrives with `$lt` the next day and no `$between` on a
 * declared `datetime`, and because the seam widens the calendar string before
 * this function converts it, the D-E3 order (widen first, convert second)
 * holds by construction. A caller that reaches this driver without a seam gets
 * the comparison it wrote.
 */
function translateFieldOperators(
  ops: Record<string, unknown>,
  // The shared type, not a hand-copy of its members. This signature spelled
  // the union out literally, so widening the canon to include `time`
  // (ADR-0053 D-C1) left the two out of step and the call site stopped
  // compiling. One definition means the next temporal type is added once.
  kind?: TemporalFieldKind,
  // [#5347] Carried only so a refusal can name the field and the position it
  // refused, the way `driver-sql` and `driver-memory` do.
  field = '<field>',
  path = 'filter',
  // The field's DECLARED value shape, when the caller holds it: it selects the
  // question `$contains` / `$notContains` ask ({@link isJsonStoredShape}).
  shape?: ValueShapeFieldDef,
): Record<string, unknown> {
  const store = (v: unknown) => coerceTemporalValue(v, kind);
  /**
   * [#13524] Every lowered write, collected in AUTHOR order and assembled by
   * {@link assembleLoweredWrites} after the loop. Collected rather than
   * assigned because an arm cannot know whether the key it wants is already
   * spoken for by a sibling operator the author wrote LATER — which is the
   * whole of the defect this replaces. It subsumes commit 9dac1ae01's single-operator
   * `presence` collection: `$exists` is one writer among the rest now.
   */
  const writes: LoweredWrite[] = [];

  for (const [op, value] of Object.entries(ops)) {
    /** Record one lowered write for the operator this iteration is on. */
    const put = (loweredKey: string, loweredValue: unknown): void => {
      writes.push({ op, key: loweredKey, value: loweredValue });
    };
    switch (op) {
      // Direct mappings (ObjectStack → MongoDB are identical)
      case '$eq':
      case '$ne':
      case '$gt':
      case '$gte':
      case '$lt':
      case '$lte':
      case '$in':
      case '$nin':
        put(op, store(value));
        break;

      // [commit 9dac1ae01] Value-independent — a presence predicate takes a boolean, not
      // a comparand, so it is never coerced. And "present" means the field HAS
      // A VALUE (`!= null`), never key presence: #5298 leg 3 / #5369, landed in
      // PR #5962, ruled onto this driver by the maintainer on 2026-08-30.
      //
      // It used to be `result[op] = value` — the operator passed through under
      // its own name. MongoDB's `$exists` IS key presence at the wire level, so
      // that passthrough is exactly what made this backend answer a stored
      // `null` differently from `driver-memory`'s reference matcher: `$exists:
      // true` kept the no-value row, and `$exists: false` returned NOTHING
      // where the caller asked for the rows with no value.
      //
      // Nothing is invented to satisfy the ruling. `{$ne: null}` / `{$eq: null}`
      // is the spelling the `$null` arm below already emits, and the rule that
      // makes it answer has-value is stated in this package already
      // (`mongodb-driver.ts`, beside the `$null` lowering): MongoDB matches a
      // MISSING field and a stored `null` identically under equality, while
      // `$exists` does not. So both readings of "no value" — a stored `null`
      // and an absent key — answer the ruling, and the key-absent column, which
      // already agreed, is unmoved. Measured on a real mongod 8.2.6 while this
      // cell was pinned.
      case '$exists':
        // [#20897] The load-bearing copy of this gate is on the walk
        // (`reduceFilterKey`), for the reason the `$null` arm below gives; this
        // one keeps the arm's two-way choice total for its own invariant, with
        // the same constructor and the same path spelling.
        if (typeof value !== 'boolean') throw nonBooleanExistsComparandError(field, value, `${path}.$exists`);
        // Collected, not assigned: the assembly has to know whether the key
        // this lowers to is already spoken for. [#13524] Since the class was
        // generalised this arm is no longer special — it `put`s like every
        // other writer and the shared rule ranks it.
        put(value === true ? '$ne' : '$eq', null);
        break;

      // String operators → $regex
      //
      // [#6682] Case-SENSITIVE, and the sensitivity is the absence of one key:
      // every arm here used to set `$options: 'i'` beside its pattern, which is
      // MongoDB's full-Unicode fold. #4706 Q2 = A rules this family
      // case-sensitive on EVERY backend — #6518 flipped the SQL family (GLOB on
      // the SQLite dialects, `LIKE` over a binary cast on MySQL), `formula`,
      // objectql's `having` and service-analytics were already case-exact, and
      // this driver was the last face still folding. The fold both OVER-matched
      // (`{ name: { $contains: 'acme' } }` returned `ACME Corp` — rows the
      // filter excludes, which on an RLS read scope is over-reach rather than a
      // loose filter, #3948) and overshot the ASCII-only boundary Q1 = A holds
      // `$icontains` to, since `i` folds `É` to `é` as well.
      //
      // `escapeRegex` is what keeps the comparand LITERAL, and it is unchanged:
      // dropping the flag changes which CASES match, never which characters are
      // metacharacters. The deliberate case-insensitive spelling is
      // `$icontains` below — one operator, one answer, per #5374.
      //
      // On a declared JSON-stored field the question is MEMBERSHIP instead
      // (`FILTER_OPERATORS`' `$contains` docblock): {@link containsMembershipTest}.
      // A `$regex` there matched per element, so `'u1'` answered a stored
      // `['u10']`.
      case '$contains':
        if (isJsonStoredShape(shape)) put('$elemMatch', containsMembershipTest(value).$elemMatch);
        else put('$regex', escapeRegex(String(value)));
        break;

      case '$notContains':
        // The negated twin needs the same treatment in this ONE place: the
        // pattern under `$not` is the same predicate, so a flag left here would
        // have excluded rows the positive form includes — the negation widening
        // rather than mirroring. On a declared JSON-stored field it is the
        // exact complement of the membership test: `$not` over `$elemMatch`
        // also admits a row whose field is null, missing or not an array, the
        // rows with no member (`driver-sql`'s `col IS NULL OR NOT (…)`).
        put('$not', isJsonStoredShape(shape) ? containsMembershipTest(value) : { $regex: escapeRegex(String(value)) });
        break;

      // [#13524] These four all write `$regex`, so before the assembly below
      // two of them on one field left only the LAST — `driver-memory` promoted
      // its string family to `$and` branches years earlier and this face never
      // did. Measured: `{$startsWith:'a', $endsWith:'z'}` emitted
      // `{$regex:'z$'}` and the key-swapped twin `{$regex:'^a'}`.
      case '$startsWith':
        put('$regex', `^${escapeRegex(String(value))}`);
        break;

      case '$endsWith':
        put('$regex', `${escapeRegex(String(value))}$`);
        break;

      // [#6520] `$icontains` — case-insensitive over ASCII and nothing else.
      //
      // No arm in this family sets `$options: 'i'` any more, and for this one
      // the omission is the whole implementation. Mongo's `i` flag folds the
      // full Unicode range, so it would match `CAFÉ` against `café` — the
      // answer SQLite cannot give and therefore the one the protocol forbids
      // (#4706 Q1 = A). The fold lives in the pattern instead, one `[Aa]` class
      // per ASCII letter, from the spec's shared
      // `asciiCaseInsensitiveRegexSource` — the same source `driver-memory`'s
      // mingo path binds.
      //
      // Its four neighbours above carried `$options: 'i'` until #6682, which
      // was them folding Unicode for the case-SENSITIVE `$contains` family.
      // That flag is now spelled nowhere in this function, which is the shape
      // to keep: `$options` is a RETIRED operator (#5702), and the only
      // sanctioned case-insensitive answer on this driver is the pattern below.
      case '$icontains':
        put('$regex', isPhoneDigits(value) ? phoneDigitsRegexSource(value) : asciiCaseInsensitiveRegexSource(String(value)));
        break;

      // Range operator → $gte + $lte, both bounds as written. [ADR-0053 D-D1
      // item 5] A seam-fed `$between` on a declared `datetime` never reaches
      // this arm: the shared lowering splits it into `$gte` and a whole-day
      // `$lt` first. On any other column it arrives whole and is inclusive at
      // both ends.
      //
      // [#5346] The arm used to be this `if` with NO else, so a comparand that
      // was not a two-element array wrote NEITHER bound and the field's operator
      // document came out empty — `{ score: { $between: 5 } }` translated to
      // `{"score":{}}`, the whole range gone and the field turned into an
      // empty-document exact-match. The twin of the arm #5328 fixed on
      // `driver-memory`.
      //
      // Since #5239's reduction the LOAD-BEARING copy of this gate sits in
      // `classifyFilterKey`, on the validating walk, for the reason the `$null`
      // arm below spells out at length: this emitter is skipped wholesale
      // whenever a boolean identity settles the enclosing node, so a gate only
      // here would refuse or ignore the same comparand depending on its
      // SIBLINGS. This arm keeps the check as local defense for its own
      // invariant — that both bounds are written or neither the range nor the
      // field survives — and both sites call the one constructor with the same
      // path spelling, so the wire answer is identical whichever fires.
      case '$between': {
        if (!isBetweenRange(value)) throw malformedBetweenError(field, value, `${path}.$between`);
        put('$gte', store(value[0]));
        put('$lte', store(value[1]));
        break;
      }

      // Null check
      //
      // [#5347] The arm used to be a two-branch `if/else` on `value === true`,
      // so EVERY non-boolean comparand fell to the `else` and translated to
      // `$ne: null` — IS NOT NULL. `driver-sql` hung its default on the
      // opposite side (`opValue === false` → IS NULL) and `driver-memory`'s
      // reference matcher on neither (the constraint vanished), so one declared
      // operator had three readings across four backends. Ruled REFUSED on
      // #5347: `FieldOperatorsSchema` declares `$null: z.boolean()`, and there
      // is no reading of a non-boolean here that is not a guess at intent.
      //
      // Since #5239's reduction, the LOAD-BEARING copy of this gate sits in
      // `reduceFilterKey`, on the validating walk: this emitter is skipped
      // wholesale whenever a boolean identity settles the enclosing node
      // (`{ $or: [ {}, { stage: { $null: 'yes' } } ] }` reduces to TRUE before
      // any arm here runs), so a gate only here would refuse or ignore the
      // comparand depending on the shape's SIBLINGS — the evaluation-order
      // dependence #5368 placed driver-sql's gates on its walk to rule out.
      // This arm keeps the check as local defense for its own invariant; both
      // call the one constructor with the same path spelling, so the wire
      // answer is identical whichever fires.
      case '$null':
        if (typeof value !== 'boolean') throw nonBooleanNullComparandError(field, value, `${path}.$null`);
        if (value === true) {
          put('$eq', null);
        } else {
          put('$ne', null);
        }
        break;

      default: {
        // Reject unknown operators instead of passing them through (P0). Keys
        // like `$where` / `$function` / `$expr` / `$accumulator` would reach
        // MongoDB and execute server-side JavaScript or bypass query intent.
        // Every legitimate ObjectQL field operator is allowlisted above.
        //
        // [#5702] Two changes, both about the SHAPE of the refusal rather than
        // its verdict — this arm already refused, including `$regex`, which is
        // why mongo was the one backend already satisfying #4706's requirement 3:
        //
        //  1. It threw a bare `new Error`, with no `code` and no `status`, three
        //     lines from a helper in this same file that sets `INVALID_FILTER` /
        //     400 and whose own comment says "a test suite that swaps one driver
        //     for another must see one `400 INVALID_FILTER`". A 500-shaped body
        //     for a 400-class client mistake is the half of #5324 the refusal
        //     itself does not fix.
        //  2. A RETIRED spelling now gets the spec's prescription instead of the
        //     generic sentence: `$regex`'s author needs `$icontains`, and
        //     "unsupported filter operator" does not say so.
        const retired = RETIRED_FILTER_OPERATORS[op];
        if (retired) {
          const replacement = retired.to ? ` Write "${retired.to}" instead.` : '';
          const alsoRetired = Object.keys(ops).filter(
            (key) => key !== op && RETIRED_FILTER_OPERATORS[key],
          );
          const also = alsoRetired.length
            ? ` The same field constraint also carries the retired ` +
              `${alsoRetired.map((key) => `"${key}"`).join(', ')} — one "${retired.to}" replaces ` +
              `the whole shape, so this is ONE mistake with ONE fix, not one per key.`
            : '';
          throw unsupportedFilterError(
            `Filter operator "${op}" on field "${field}" at ${path} is RETIRED and is no longer ` +
              `translated by this driver.${replacement} ${retired.why}${also}`,
          );
        }
        throw unsupportedFilterError(
          `Unsupported filter operator "${op}" on field "${field}" at ${path}. It is refused ` +
            `rather than passed through to MongoDB, where keys like $where / $function / $expr ` +
            `execute server-side JavaScript or bypass the query's intent (P0).`,
        );
      }
    }
  }

  // [#13524] Assemble every lowered write, and do NOT let one clobber another.
  //
  // Commit 9dac1ae01 landed this rule for `$exists` alone and said in this spot that the
  // identical clobber was reachable through `$null` and `$between`. Enumerating
  // the declared vocabulary instead of the noticed operators found the whole
  // `$regex` string family too, which `driver-memory` had promoted for years
  // and this driver never did. See {@link assembleLoweredWrites}.
  return assembleLoweredWrites(writes);
}

/**
 * Escape special regex characters in a string.
 */
function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
