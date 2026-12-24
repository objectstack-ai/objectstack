// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#20802] The NESTED-RELATION form, SERVED: `{ relation: { field: value } }` —
 * a plain object with no `$`-operator key beneath a relation field of the
 * queried object, whose keys are fields of the related object — is lowered at
 * the engine's filter seam into a filter every driver already answers, and the
 * drivers never see the nested form (ADR-0053 D-D1 item 5, the #5930 ruling's
 * D4 (b): drivers receive lowered input and are not changed).
 *
 * ## The cut, closed (maintainer ruling on #20802, letter A)
 *
 * - **Forward, up to {@link RELATION_CONDITION_MAX_HOPS} relationships.** The
 *   condition names a relation field of the queried object and fields of the
 *   related object; one of those may itself be a relation holding a condition
 *   of its own (`{ owner: { account: { name: 'x' } } }`), down to ADR-0071's
 *   hop limit. A condition past it, and the dotted spelling
 *   (`{ owner: { 'account.name': 'x' } }`), are refused, loudly. Each hop is
 *   the related object's own read (below), so each carries that object's read
 *   scope. The reverse form (a parent filtered by its children) is not served
 *   here at all.
 * - **Where.** `where`, on every verb that takes one (`find`, `findOne`,
 *   `count`, `aggregate`, `update`, `delete`) and on the judge-only
 *   `judgeFilter`. An aggregation's own `filter` and `having` keep the
 *   no-operator-object refusal: the engine evaluates both itself, over rows it
 *   already holds, and a multi-valued relation has no member test there.
 * - **As the caller.** The related object is read through the engine's own
 *   `find`, under the CALLER's execution context — the related object's CRUD
 *   gate, row scope and field permissions apply exactly as they do to a direct
 *   read of it. A condition on a field the caller cannot read is refused by the
 *   one field-predicate check that refuses it on a direct read (the security
 *   layer's filter-oracle guard, a loud `PERMISSION_DENIED`), never answered
 *   with an empty result. There is no second copy of that rule here.
 * - **A subquery on a read verb, where it is provably the same read.** On
 *   `find`, `findOne`, `count` and `aggregate` a single-valued relation is
 *   matched by one in-database subquery scoped by the related object's own
 *   planned read where that subquery is provably the related read's own
 *   statement (`relation-semi-join.ts` names the conditions): no id list, so
 *   none of the bound below. Everywhere else the ids are read.
 * - **Bounded, loudly, where ids are read** (a multi-valued relation, a write
 *   verb, every case the subquery is not taken). At most {@link RELATION_FILTER_ID_CAP} related ids
 *   feed one condition. The read asks for one more than the cap; when it gets
 *   it, the filter is refused `INVALID_FILTER` / 400 with the two-step route in
 *   the words — ⛔ never a truncated match.
 * - **A multi-valued relation matches on any member.** It is lowered to the
 *   spec's own any-of spelling — an `$or` of one `$contains` per id (the
 *   membership reading, `FILTER_OPERATORS`' `$contains` docblock) — because the
 *   SQL family refuses `$in` over the JSON column a multi-valued relation is
 *   stored in. A single-valued relation is lowered to `$in`.
 *
 * ## What the lowered form means where no related record matches
 *
 * - **No related record matches:** `$in: []` (single-valued) and `{ $or: [] }`
 *   (multi-valued) — FALSE on every driver (the #5322 identities), so the
 *   condition selects no row. ⛔ Never an absent predicate, which would select
 *   every row.
 * - **Under `$not`**, the lowered clause is an ordinary `$in` / `$contains`
 *   leaf, so the shared lowering's NULL-safe `$not` (#5146) applies to it: a
 *   row whose relation is empty, or points at a record the condition does not
 *   match or the caller cannot see, satisfies the negation.
 *
 * ## Where each part lives
 *
 * This module holds the parts that are not a walk: the cap, the structural
 * admission of one condition ({@link admitRelationCondition}), the lowered
 * form ({@link lowerRelationSite}) and the words. The ONE filter walk that
 * finds a condition — with the column's declaration in hand, at the same
 * boundaries as every other arm — is `number-comparand-declared-type-door.ts`'s
 * `walkCondition`; the read that turns a condition into ids is the engine's
 * (`ObjectQL.lowerRelationConditions`).
 *
 * @see https://github.com/objectstack-ai/objectstack/issues/20802
 */

import {
  isMultiValueField,
  REFERENCE_VALUE_TYPES,
  referenceTargetOf,
  type FilterCondition,
} from '@objectstack/spec/data';
import { invalidFilterError } from './filter-comparand-shape.js';
import { driverCompilesReadableIdsLeaf, driverNameOf } from './relation-semi-join.js';
import { isNoOperatorObject, provisionedNoOperatorObjectColumn } from './no-operator-object-door.js';

/**
 * The most related ids one nested-relation condition may feed into the lowered
 * filter. Over it, the condition is refused ({@link relationFilterCapError}),
 * never truncated.
 *
 * One named number for every driver: it sits far below the bound-parameter
 * ceiling of every SQL dialect the platform runs (a single-valued relation
 * binds one parameter per id; a multi-valued one binds one per `$contains`
 * arm), and it is the size past which a caller is better served reading the
 * related object in pages themselves — the route the refusal names.
 */
export const RELATION_FILTER_ID_CAP = 1000;

/**
 * The most relationships one nested-relation condition may traverse: ADR-0071's
 * hop limit (3 to-one hops, four objects), the one the dataset `include` path
 * carries. `{ a: { b: { c: { field: v } } } }` is three hops; a condition
 * beneath a fourth relation is refused (`hop-limit`), never cut.
 */
export const RELATION_CONDITION_MAX_HOPS = 3;

/** One nested-relation condition the walk found and admitted. */
export interface RelationFilterSite {
  /** The relation field of the queried object — the filter key. */
  readonly field: string;
  /** The field's declared type (`lookup`, `master_detail`, `user`, `tree`). */
  readonly type: string;
  /** The related object the field points at. */
  readonly target: string;
  /** The field stores a list of ids (`multiple: true`). */
  readonly multiple: boolean;
  /** The condition on the related object: the object beneath the field. */
  readonly condition: Record<string, unknown>;
  /** The key path the condition sits at (`where.owner`, `where.$or[1].owner`, …). */
  readonly path: string;
}

/** Why a nested-relation condition cannot be served as written. */
export type RelationConditionRefusalReason =
  | 'unregistered-target'
  | 'empty'
  | 'dotted-key'
  | 'undeclared-key'
  | 'hop-limit';

/** A condition the admission refused: the site, the reason, and the key at fault. */
export interface RelationConditionRefusal {
  readonly reason: RelationConditionRefusalReason;
  readonly field: string;
  readonly type: string;
  /** `undefined` when the field declares no related object at all. */
  readonly target: string | undefined;
  readonly multiple: boolean;
  readonly path: string;
  /** The condition's own keys, in order. */
  readonly keys: readonly string[];
  /** The key the refusal is about (`dotted-key`, `undeclared-key`, `hop-limit`). */
  readonly key?: string;
  /** `hop-limit`: the declared type of the related object's relation field. */
  readonly keyType?: string;
}

/** The admission's answer for one condition. */
export type RelationConditionVerdict =
  | { readonly ok: true; readonly site: RelationFilterSite }
  | { readonly ok: false; readonly refusal: RelationConditionRefusal };

/** What replaces one admitted condition in the lowered filter. */
export type RelationReplacement =
  /** The field's new value (`{ $in: [...] }`), in place. */
  | { readonly kind: 'value'; readonly value: Record<string, unknown> }
  /** A clause AND-ed into the node in place of the field entry (`{ $or: [...] }`). */
  | { readonly kind: 'clause'; readonly clause: FilterCondition };

function declaredFieldsOf(schema: unknown): Record<string, unknown> | null {
  const fields = (schema as { fields?: unknown } | undefined)?.fields;
  return fields !== null && typeof fields === 'object' ? (fields as Record<string, unknown>) : null;
}

function declaredTypeOf(def: unknown): string | undefined {
  const type = (def as { type?: unknown } | null | undefined)?.type;
  return typeof type === 'string' ? type : undefined;
}

/**
 * Admit one nested-relation condition as written, or say why it cannot be
 * served — structurally, from declarations alone: no data is read here, so the
 * judge (`judgeFilter`) and execution give the same verdict.
 *
 * The condition is served when the relation's related object is registered
 * (`schemaOf` answers its declared field map), the condition names at least
 * one field, and every key is a field the related object declares — or a
 * column the platform provisions on every record (`id`, `created_at`,
 * `updated_at`) — undotted. A key that is itself a relation holding a
 * condition of its own is admitted the same way, one hop further, up to
 * {@link RELATION_CONDITION_MAX_HOPS}; its refusal is the answer for the whole
 * condition (it names its own field and path). What each key is compared WITH
 * is the related object's own doors' question, asked when the related object
 * is read.
 */
export function admitRelationCondition(
  field: string,
  def: unknown,
  condition: Record<string, unknown>,
  path: string,
  schemaOf: ((name: string) => unknown) | undefined,
  hops = 1,
): RelationConditionVerdict {
  const type = declaredTypeOf(def) ?? 'lookup';
  const target = referenceTargetOf(def);
  const multiple = isMultiValueField(def as Parameters<typeof isMultiValueField>[0]);
  const keys = Object.keys(condition);
  const refuse = (
    reason: RelationConditionRefusalReason,
    key?: string,
    keyType?: string,
  ): RelationConditionVerdict => ({
    ok: false,
    refusal: {
      reason, field, type, target, multiple, path, keys,
      ...(key === undefined ? {} : { key }),
      ...(keyType === undefined ? {} : { keyType }),
    },
  });
  const relatedFields = target === undefined || schemaOf === undefined ? null : declaredFieldsOf(schemaOf(target));
  if (target === undefined || relatedFields === null) return refuse('unregistered-target');
  if (keys.length === 0) return refuse('empty');
  for (const key of keys) {
    if (key.includes('.')) return refuse('dotted-key', key);
    const declared = Object.prototype.hasOwnProperty.call(relatedFields, key) ? relatedFields[key] : undefined;
    if (declared === undefined) {
      if (provisionedNoOperatorObjectColumn(key) !== null) continue;
      return refuse('undeclared-key', key);
    }
    const keyType = declaredTypeOf(declared);
    if (keyType !== undefined && REFERENCE_VALUE_TYPES.has(keyType) && isNoOperatorObject(condition[key])) {
      if (hops >= RELATION_CONDITION_MAX_HOPS) return refuse('hop-limit', key, keyType);
      const inner = admitRelationCondition(
        key, declared, condition[key] as Record<string, unknown>, `${path}.${key}`, schemaOf, hops + 1,
      );
      if (!inner.ok) return inner;
    }
  }
  return { ok: true, site: { field, type, target, multiple, condition, path } };
}

/**
 * The lowered form of one admitted condition, given the ids of the related
 * records it matched: `$in` on a single-valued relation; on a multi-valued one,
 * an `$or` of one `$contains` per id — the spec's any-of spelling over a stored
 * list, and the only one the SQL family answers (it refuses `$in` over the JSON
 * column). Each id is compared as its text, the `$contains` comparand contract.
 *
 * No ids yield `{ $in: [] }` / `{ $or: [] }`: FALSE, so the condition selects
 * no row — never an absent predicate.
 */
export function lowerRelationSite(site: RelationFilterSite, ids: readonly unknown[]): RelationReplacement {
  if (!site.multiple) return { kind: 'value', value: { $in: [...ids] } };
  return {
    kind: 'clause',
    clause: { $or: ids.map((id) => ({ [site.field]: { $contains: String(id) } })) },
  };
}

/**
 * How the words name the condition: its keys, never its values — the first,
 * and a count of the rest. [#27351] Every reason that is about one key names
 * that key in its own words, and the path already places the condition, so
 * listing more keys would cost the route its room inside the client cap.
 */
function describeKeys(keys: readonly string[]): string {
  if (keys.length === 0) return 'no keys';
  const more = keys.length > 1 ? `, and ${keys.length - 1} more` : '';
  return `keys ${JSON.stringify(keys[0])}${more}`;
}

/** The ids route every driver serves: `$in` on a single-valued relation, `$contains` per id on a multi-valued one. */
function idsRoute(field: string, multiple: boolean): string {
  return multiple
    ? `an $or of { "${field}": { "$contains": ID } }, one per id`
    : `{ "${field}": { "$in": [ID, …] } }`;
}

/**
 * The words of a structural refusal ({@link admitRelationCondition}): the
 * position, the short reason and the route first — the REST door bounds a 4xx
 * message at 500 characters by truncation — then "NOT applied" and any
 * reasoning, which is the part a cut may take.
 *
 * [#27351] The route comes right after the short reason, ahead of "NOT
 * applied", for every reason — the rule the temporal, text-operator and
 * no-operator-object doors follow. The head names the field once by name and
 * once at the end of its path, so the column after the path is named by its
 * type alone, and the route names the field only in its spelling.
 * `relation-condition-prescription-cap.test.ts` pins each reason's route
 * inside the cap.
 */
export function relationConditionRefusalMessage(refusal: RelationConditionRefusal, context: string): string {
  const { field, type, target, multiple, path, key } = refusal;
  const related = target === undefined ? 'the related object' : `the related object '${target}'`;
  const named = target === undefined ? 'the related object' : `'${target}'`;
  const head =
    `${context}: filter on '${field}' puts a nested-relation condition (${describeKeys(refusal.keys)}) at `
    + `${path}, beneath the ${type} field`;
  const verdict = 'The filter was NOT applied.';
  const twoStep = `then match its ids: ${idsRoute(field, multiple)}.`;
  switch (refusal.reason) {
    case 'unregistered-target':
      return (
        head
        + (target === undefined
          ? ', and the field declares no related object to read. '
          : `, and no object '${target}' is registered here to read. `)
        + `Match ids you hold: ${idsRoute(field, multiple)}. ${verdict}`
      );
    case 'empty':
      return (
        `${head}, and it names no field of ${related}. Name one `
        + `({ "${field}": { "FIELD": VALUE } }), or test for a value: { "${field}": { "$null": false } }. `
        + verdict
      );
    case 'undeclared-key':
      return (
        `${head}, and '${key}' is not a field of ${related}. Name a field it declares: `
        + `{ "${field}": { "FIELD": VALUE } }. ${verdict} A key it does not declare would read as a real empty `
        + 'answer.'
      );
    case 'dotted-key':
      return (
        `${head}, and '${key}' is a dotted path: nest each relation `
        + `instead, or read ${named} with that condition, ${twoStep} ${verdict}`
      );
    case 'hop-limit':
    default:
      return (
        `${head}, and '${key}' holds a condition of its own past the ${RELATION_CONDITION_MAX_HOPS}-relationship `
        + `limit. Read ${named} with { "${key}": { … } }, ${twoStep} ${verdict} '${key}' is itself a `
        + `${refusal.keyType ?? 'relation'} field of ${related}.`
      );
  }
}

/** The structural refusal, in the engine's `INVALID_FILTER` / 400 envelope. */
export function relationConditionError(refusal: RelationConditionRefusal, context: string): Error {
  return invalidFilterError(relationConditionRefusalMessage(refusal, context));
}

/**
 * [#33876] The words of the up-front refusal of a nested-relation condition
 * on a read verb whose driver compiles no `ReadableIds` leaf (the
 * `DriverCapabilities.readableIdsLeaf` bit is absent: MongoDB, OData).
 * Thrown before any related read is planned or run. The short reason and
 * the two-step route come first — the REST door bounds a 4xx message at 500
 * characters by truncation — then "NOT applied" and which drivers run it.
 */
export function relationSemiJoinDriverRefusal(site: RelationFilterSite, context: string, driverName: string): Error {
  return invalidFilterError(
    `${context}: the nested-relation condition at ${site.path} cannot run on this read's driver `
    + `'${driverName}', which compiles no semi-join of '${site.target}'. Read '${site.target}' with that `
    + `condition yourself, then match '${site.field}' against its ids: ${idsRoute(site.field, site.multiple)}. `
    + 'The filter was NOT applied and nothing was read. A driver that declares the readableIdsLeaf '
    + 'capability (the SQL drivers, the in-memory driver) runs it as one statement.',
    { reason: 'relation_filter_unsupported', field: site.field },
  );
}

/**
 * The verbs whose `where` reaches the engine's executor boundary, where a
 * `ReadableIds` leaf is composed (ADR-0139 D2): a single-valued relation
 * condition is served as a semi-join there. A write verb's `where`
 * (`update`, `delete`) keeps the id read, under the cap.
 */
export const SEMI_JOIN_READ_VERBS: ReadonlySet<string> = new Set(['find', 'findOne', 'count', 'aggregate']);

/**
 * [#33876] The up-front driver verdict on a `where`'s nested-relation
 * conditions: on a read verb, the first single-valued site is refused
 * ({@link relationSemiJoinDriverRefusal}) when the read's driver does not
 * declare `DriverCapabilities.readableIdsLeaf`; `undefined` otherwise. The
 * driver is read through `driverOf`, and only when a site could be refused.
 *
 * ONE function, called by execution (`lowerRelationConditions`, before any
 * related read) and by the admission judge (`judgeWhereAdmission`, the body of
 * `IObjectQLEngine.judgeFilter`), so the judge answers exactly what execution
 * raises for the same filter on the same object.
 */
export function relationReadDriverRefusal(
  object: string,
  operation: string,
  sites: readonly RelationFilterSite[],
  driverOf: () => { readonly name?: unknown; readonly supports?: unknown } | undefined,
): Error | undefined {
  if (!SEMI_JOIN_READ_VERBS.has(operation)) return undefined;
  const refused = sites.find((site) => !site.multiple);
  if (refused === undefined) return undefined;
  // Asked only when a site could be refused: the common path resolves no driver here.
  const driver = driverOf();
  if (driverCompilesReadableIdsLeaf(driver)) return undefined;
  return relationSemiJoinDriverRefusal(refused, `${operation}('${object}')`, driverNameOf(driver));
}

/**
 * The cap refusal: the condition matched more related records than
 * {@link RELATION_FILTER_ID_CAP}, so the filter is refused — `INVALID_FILTER` /
 * 400 — rather than run over a cut-off id list that would silently drop
 * matching rows. The words name the cap, the relation and the two-step route.
 */
export function relationFilterCapError(site: RelationFilterSite, context: string, cap: number): Error {
  return invalidFilterError(
    `${context}: the nested-relation condition at ${site.path} matched more than ${cap} records of `
    + `the related object '${site.target}' (the engine's cap), so the filter was NOT applied: a cut-off `
    + `id list would silently drop matching rows. Narrow the condition, or read '${site.target}' yourself `
    + `page by page and match '${site.field}' against its ids: ${idsRoute(site.field, site.multiple)}.`,
    { reason: 'relation_filter_limit', field: site.field, limit: cap },
  );
}
