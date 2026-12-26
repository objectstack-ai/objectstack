// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The engine read path's refusal of a query name the object does not declare,
 * run before the field-level guards (credential / `internal: true` / FLS), so a
 * name that resolves to no declared field is turned away up front.
 *
 * ## Why the engine needs it
 *
 * The data door (`POST /data/:object/query`, the analytics door) refuses such a
 * name, `INVALID_FIELD` / 400, by matching the object's declared field set. The
 * engine applies the same rule at its own read path. Both doors ask one shared
 * question — {@link resolveDeclaredFieldSet}, the single reading of the field
 * set, no second list of names — so they decide a name the one way.
 *
 * ## The set
 *
 * A name resolves when it is a declared field of the object (the MERGED schema
 * the registry serves, so the system columns `applySystemFields` materialises
 * are members) or `id` / `created_at` / `updated_at`. A filter key and a sort
 * key may also be a path: it starts at a declared field and leads away from the
 * object, and every segment of it is a plain name. On the `aggregate` path a
 * sort key may also name an
 * aggregation's `alias` or a group column's projected name — a column of the
 * aggregated row, not of the stored row.
 *
 * ## Positions, mirroring the data door
 *
 *  - `where` keys and each `aggregations[i].filter` key: a declared field, or a
 *    path that starts at one (a dotted relation hop the engine lowers);
 *  - `groupBy` entries and `aggregations[i].field`: the whole name (a dotted
 *    name is out — a group / operand reaches only the object's own columns);
 *  - `orderBy` field names, in a list or in one node standing alone: as a filter
 *    key on `find`; on `aggregate`, the aggregated-row column set too.
 *
 * A sort position answers `INVALID_SORT` / 400, the code the engine's own sort
 * door answers for a sort key it cannot materialise; every other position
 * answers `INVALID_FIELD` / 400, the data door's code.
 *
 * ## What it does NOT judge
 *
 * A credential / `internal: true` / FLS field passes this guard (it IS declared)
 * and meets its own field-level guard next — this one only turns away a name the
 * object does not declare at all. An object with no resolvable field set (none,
 * a legacy array map, an empty one) is judged on nothing, so the generic engine
 * path serves it as it always did; the MCP data tools refuse it at their own
 * entry (`assertObjectFieldsJudgeable`, `@objectstack/core`).
 */

import { StandardErrorCode } from '@objectstack/spec/api';
import { resolveDeclaredFieldSet } from '@objectstack/spec/data';

/** The slice of a read this guard judges. */
export interface UndeclaredFieldEvaluationQuery {
  where?: unknown;
  orderBy?: unknown;
  groupBy?: unknown;
  aggregations?: unknown;
}

type Refusal = Error & {
  code?: string; status?: number; httpStatus?: number;
  field?: string; fields?: string[]; object?: string; param?: string;
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** A segment of a path: one or more letters, combining marks and digits of any script, `_` and `-`, in any order. */
const PATH_SEGMENT = /^[\p{L}\p{M}\p{N}_-]+$/u;

/** A segment in the table's position: the same, in plain ASCII. */
const QUALIFIER_SEGMENT = /^[A-Za-z0-9_-]+$/;

/** The longest qualified column name a SQL dialect reads: `catalog.schema.table.column`. */
const QUALIFIED_NAME_PARTS = 4;

/** The length table names are compared to: an ASCII character is one byte. */
const COMPARED_NAME_LENGTH = 63;

const comparedName = (name: string): string => name.trim().toLowerCase().slice(0, COMPARED_NAME_LENGTH);

/** The names the object's own table goes by, as written: the object's, and its bound table's. */
function ownTableNames(object: string, schema: unknown): readonly string[] {
  const remote = (schema as { external?: { remoteName?: unknown } | null } | null | undefined)?.external?.remoteName;
  return [object, ...(typeof remote === 'string' ? remote.split('.').slice(-1) : [])];
}

/**
 * Whether `name` is a declared field, or a path that starts at one and leads
 * away from the object. In a path every segment is a plain name, and the
 * segment in the table's position of a qualified column name (the one before
 * the last) is a plain ASCII name and not the object's own table. A segment
 * anywhere else may carry that name: there it is a field or a key like any
 * other. Where the table's own name is not plain ASCII, a path of three or four
 * segments is not admitted.
 */
function resolvesFrom(known: ReadonlySet<string>, tableNames: readonly string[]): (name: string) => boolean {
  const ownTable = new Set(tableNames.map(comparedName));
  const comparable = tableNames.every((name) => /^[\x20-\x7e]*$/.test(name));
  return (name) => {
    if (known.has(name)) return true;
    const segments = name.split('.');
    if (segments.length === 1 || !known.has(segments[0] as string)) return false;
    if (!segments.every((segment) => PATH_SEGMENT.test(segment))) return false;
    if (segments.length > QUALIFIED_NAME_PARTS) return true;
    if (segments.length > 2 && !comparable) return false;
    const qualifier = segments[segments.length - 2] as string;
    return QUALIFIER_SEGMENT.test(qualifier) && !ownTable.has(comparedName(qualifier));
  };
}

/**
 * Every top-level key of a filter that NAMES a field of this object — EXACTLY
 * the data door's collector (`collectFilterFieldKeys`, metadata-protocol): a
 * `$`-key is never a field (only `$and` / `$or` / `$not` are descended), a
 * field key's VALUE is NOT descended (it is an operator bag, a nested-relation
 * condition on another object, or a `{ $field }` comparand — none of which this
 * door judges; the comparand-type door that withholds a referent's name owns
 * the `{ $field }` reference). A dotted key is kept whole and judged as a path.
 *
 * Walked to EVERY combinator level — NO depth limit: a field key beneath deeply
 * nested `$and` / `$or` / `$not` groups is a field key just the same, so the
 * collection reaches it. A `WeakSet` of visited nodes guards a self-referential
 * in-process `where` (JSON over the data door cannot form a cycle; a live
 * in-process value can). The data door's sibling collector
 * (`collectFilterFieldKeys`, metadata-protocol) walks to the same depth.
 */
function collectFilterNames(node: unknown, out: Set<string>, seen: WeakSet<object> = new WeakSet()): void {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return;
  if (seen.has(node)) return;
  seen.add(node);
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (key.startsWith('$')) {
      if (key !== '$and' && key !== '$or' && key !== '$not') continue;
      if (Array.isArray(value)) for (const arm of value) collectFilterNames(arm, out, seen);
      else collectFilterNames(value, out, seen);
      continue;
    }
    out.add(key);
  }
}

/** The field a `groupBy` / `orderBy` entry names (string or `{ field }`). */
function entryField(entry: unknown): string | undefined {
  if (typeof entry === 'string') return entry;
  if (isPlainRecord(entry) && typeof entry.field === 'string') return entry.field;
  return undefined;
}

/** The entries of an `orderBy`: a list, or one node standing alone. */
function sortEntries(orderBy: unknown): readonly unknown[] {
  if (Array.isArray(orderBy)) return orderBy;
  return entryField(orderBy) !== undefined && isPlainRecord(orderBy) ? [orderBy] : [];
}

/** The column a `groupBy` entry projects: `alias ?? field` (the aggregated-row name). */
function groupProjection(entry: unknown): string | undefined {
  if (typeof entry === 'string') return entry.length > 0 ? entry : undefined;
  if (!isPlainRecord(entry)) return undefined;
  const name = entry.alias ?? entry.field;
  return typeof name === 'string' && name.length > 0 ? name : undefined;
}

function refusal(object: string, operation: string, name: string, param: string, kind: 'filter' | 'sort' | 'group' | 'operand'): Refusal {
  const verb = kind === 'sort' ? 'sort' : kind === 'group' ? 'group' : kind === 'operand' ? 'aggregate' : 'filter';
  const err = new Error(
    `Cannot ${verb} '${object}' by '${name}' at '${param}' in ${operation}(): the query was not run. `
    + `'${name}' is not a field '${object}' declares. A name the object does not declare resolves to no `
    + 'column the query may read, so it is refused rather than evaluated — the same name the data door '
    + 'refuses. Name a declared field of the object.',
  ) as Refusal;
  // ADR-0112 envelope, the data door's: `status` for the HTTP doors,
  // `httpStatus` for a consumer holding the thrown error. A sort position
  // answers `INVALID_SORT`, the code the engine's own sort door
  // (`assertSortFieldsExist`, `assertOrderByIsMaterializable`) answers at the
  // same position; every other position answers `INVALID_FIELD`.
  err.code = kind === 'sort' ? StandardErrorCode.enum.INVALID_SORT : StandardErrorCode.enum.INVALID_FIELD;
  err.status = 400;
  err.httpStatus = 400;
  err.field = name;
  err.fields = [name];
  err.object = object;
  err.param = param;
  return err;
}

/**
 * Refuse a read whose `where`, `orderBy`, `groupBy`, `aggregations[].field` or
 * per-aggregation `filter` names a field the object does not declare, before
 * the field-level guards run. `kind` is `'find'` for the find family (no
 * group / aggregation positions) or `'aggregate'` (whose sort keys name the
 * aggregated row's columns too). See the module header for the contract.
 *
 * An object with no resolvable field set passes here (the generic path serves
 * it as it always did); the MCP data bridge refuses it at its own arm. The
 * refusal binds EVERY caller, a system context included: a name the object does
 * not declare is one no caller needs.
 */
export function rejectUndeclaredFieldEvaluation(
  object: string,
  operation: string,
  query: UndeclaredFieldEvaluationQuery | undefined,
  schema: unknown,
  kind: 'find' | 'aggregate',
): void {
  if (!query) return;
  const resolved = resolveDeclaredFieldSet(schema);
  // No resolvable field set (no field map, a legacy array map, an empty one):
  // nothing to judge a name with. The generic engine path serves it as it
  // always did (an in-process read on an object this process holds no
  // declaration for — a test double, a raw table). The MCP data tools, which
  // must not SERVE what they cannot judge, refuse such an object at their own
  // entry (`assertObjectFieldsJudgeable` in `@objectstack/core`).
  if (!resolved) return;
  const { known } = resolved;
  const resolves = resolvesFrom(known, ownTableNames(object, schema));

  // where — a declared field, or a path that starts at one.
  {
    const names = new Set<string>();
    collectFilterNames(query.where, names);
    for (const name of names) {
      if (!resolves(name)) throw refusal(object, operation, name, 'where', 'filter');
    }
  }

  if (kind === 'aggregate') {
    // groupBy — the UNDOTTED residual only. A dotted group key (a relation hop
    // or a json-head path) is left to the
    // dedicated groupBy doors downstream — `assertGroupByTargetsAreStored`
    // (#34886), the record-currency door (ADR-0144 D6) and the json-stored door
    // — each of which refuses such a path before any driver statement runs and
    // words it for the author (naming the hop, or the stored-value path). This
    // guard owns the undotted names those doors do not see: a flat name the
    // object does not declare.
    if (Array.isArray(query.groupBy)) {
      for (const entry of query.groupBy) {
        const field = entryField(entry);
        if (field !== undefined && !field.includes('.') && !known.has(field)) {
          throw refusal(object, operation, field, 'groupBy', 'group');
        }
      }
    }
    if (Array.isArray(query.aggregations)) {
      query.aggregations.forEach((agg, i) => {
        // aggregations[i].field — the whole name; COUNT(*) names none.
        const field = isPlainRecord(agg) ? agg.field : undefined;
        if (typeof field === 'string' && field !== '*' && !known.has(field)) {
          throw refusal(object, operation, field, `aggregations[${i}].field`, 'operand');
        }
        // aggregations[i].filter — as `where`.
        const filterNames = new Set<string>();
        collectFilterNames(isPlainRecord(agg) ? agg.filter : undefined, filterNames);
        for (const name of filterNames) {
          if (!resolves(name)) throw refusal(object, operation, name, `aggregations[${i}].filter`, 'filter');
        }
      });
    }
    // orderBy — the aggregated row's columns: a name that resolves, an
    // aggregation alias, or a group column's projected name.
    const sorts = sortEntries(query.orderBy);
    if (sorts.length > 0) {
      const aliases = new Set<string>();
      for (const agg of Array.isArray(query.aggregations) ? query.aggregations : []) {
        const alias = isPlainRecord(agg) ? agg.alias : undefined;
        if (typeof alias === 'string' && alias.length > 0) aliases.add(alias);
      }
      const groupCols = new Set<string>();
      for (const g of Array.isArray(query.groupBy) ? query.groupBy : []) {
        const proj = groupProjection(g);
        if (proj !== undefined) groupCols.add(proj);
      }
      for (const entry of sorts) {
        const field = entryField(entry);
        if (field === undefined) continue;
        if (resolves(field) || aliases.has(field) || groupCols.has(field)) continue;
        throw refusal(object, operation, field, 'orderBy', 'sort');
      }
    }
    return;
  }

  // find family — orderBy by a name that resolves.
  for (const entry of sortEntries(query.orderBy)) {
    const field = entryField(entry);
    if (field !== undefined && !resolves(field)) throw refusal(object, operation, field, 'orderBy', 'sort');
  }
}
