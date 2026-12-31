/**
 * ObjectUI — served cleared references (consumer side)
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The references a delete of a record clears on records that stay, as the
 * platform serves them (objectstack#47369), and what a delete confirmation
 * says of them.
 *
 * ## What the platform serves
 *
 * The by-name object read serves `clearedReferences` in its ENVELOPE, beside
 * `cascadeDeleteObjects`: one `{ object, field }` for each field of another
 * object that the delete empties. It is already filtered for the caller. `[]`
 * means none they may be told of; an ABSENT key is no answer, and never means
 * that nothing is cleared.
 *
 * It rides on the unwrapped schema under a non-enumerable symbol, as the
 * cascade list does and for its reasons: no metadata write ever carries it.
 *
 * ## The counts
 *
 * How many records hold the reference is asked when the question is asked, one
 * read each through the data source's own list door, so a count is of the
 * records the CALLER can see. A count that fails, or does not arrive in time,
 * is left out: it never holds the delete back, and no number is guessed.
 *
 * ⛔ No client copy of the delete rule: nothing here walks relationships.
 */

import { composeParentScopeFilter, parentRelationshipFieldDef } from './parent-scope.js';

/** One served entry: `field` of `object` is emptied by the delete. */
export interface ClearedReference {
  object: string;
  field: string;
}

/** The symbol the served list rides under on a client-side object schema. */
const CLEARED_REFERENCES_KEY: unique symbol = Symbol.for('objectui.clearedReferences');

/**
 * Stamp the served `clearedReferences` onto the client-side object schema. In
 * place, and returns `schema`. A value that is not a list stamps nothing.
 */
export function attachClearedReferences<T>(schema: T, served: unknown): T {
  if (!Array.isArray(served) || !schema || typeof schema !== 'object') return schema;
  const references = served
    .filter((r): r is ClearedReference =>
      typeof r?.object === 'string' && r.object !== '' && typeof r.field === 'string' && r.field !== '')
    .map(({ object, field }) => Object.freeze({ object, field }));
  Object.defineProperty(schema, CLEARED_REFERENCES_KEY, {
    value: Object.freeze(references),
    enumerable: false,
    configurable: true,
    writable: true,
  });
  return schema;
}

/** The served list off a client-side object schema; `undefined` when none was served. */
export function readClearedReferences(schema: unknown): readonly ClearedReference[] | undefined {
  if (!schema || typeof schema !== 'object') return undefined;
  const carried = (schema as Record<symbol, unknown>)[CLEARED_REFERENCES_KEY];
  return Array.isArray(carried) ? (carried as readonly ClearedReference[]) : undefined;
}

/** One line of what the delete clears, by label. */
export interface DeleteClearsEntry {
  object: string;
  field: string;
  /** How many records the caller can see hold it; absent when that is not known. */
  total?: number;
}

/**
 * What a delete confirmation says it clears: each reference, or `'many'` for
 * more than a question can list.
 */
export type DeleteClears = readonly DeleteClearsEntry[] | 'many';

/** Past this many references nothing is listed and nothing is counted. */
const LISTED_REFERENCES = 8;

/** How long the question waits for its labels and counts. */
const WAIT_MS = 2000;

interface ClearsDataSource {
  getObjectSchema?: (objectName: string) => Promise<unknown>;
  find?: (objectName: string, params: any) => Promise<unknown>;
}

export interface DescribeDeleteClearsInput {
  dataSource: ClearsDataSource | null | undefined;
  /** The schema of the object being deleted from, as the data source answered it. */
  objectSchema: unknown;
  /** The one record being deleted. Absent for a batch, which names objects and counts nothing. */
  recordId?: unknown;
  /** An object's label, from its schema when that could be read. */
  objectLabelOf: (objectName: string, schema: unknown) => string;
  /** A field's label, with the served one as `fallback`. */
  fieldLabelOf: (objectName: string, fieldName: string, fallback: string) => string;
}

/** `read`'s answer, or `undefined` when it fails or `deadline` comes first. */
async function inTime(deadline: Promise<undefined>, read: (() => Promise<unknown>) | undefined): Promise<unknown> {
  if (!read) return undefined;
  try {
    return await Promise.race([read(), deadline]);
  } catch {
    return undefined;
  }
}

/** The total a one-row read answered, or `undefined` when it says only that there are more. */
function totalOf(answer: unknown): number | undefined {
  const { total, data, hasMore } = (answer ?? {}) as { total?: unknown; data?: unknown; hasMore?: unknown };
  if (typeof total !== 'number' || !Number.isFinite(total)) return undefined;
  if (hasMore === true && total <= (Array.isArray(data) ? data.length : 0)) return undefined;
  return total;
}

/**
 * What the confirmation of a delete says it clears, or `undefined` when there
 * is nothing to say. Never rejects.
 */
export async function describeDeleteClears(input: DescribeDeleteClearsInput): Promise<DeleteClears | undefined> {
  const { dataSource, recordId, objectLabelOf, fieldLabelOf } = input;
  const references = readClearedReferences(input.objectSchema) ?? [];
  if (references.length === 0) return undefined;
  if (references.length > LISTED_REFERENCES) return 'many';
  const one = typeof recordId === 'string' || typeof recordId === 'number' ? recordId : undefined;

  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), WAIT_MS);
  });
  try {
    const entries = await Promise.all(references.map(async ({ object, field }): Promise<DeleteClearsEntry> => {
      const schema = await inTime(deadline, dataSource?.getObjectSchema && (() => dataSource.getObjectSchema!(object)));
      const fields = (schema as { fields?: Record<string, unknown> } | null | undefined)?.fields;
      const def = parentRelationshipFieldDef(fields, field) as { label?: unknown } | undefined;
      const served = typeof def?.label === 'string' && def.label !== '' ? def.label : field;
      const entry = { object: objectLabelOf(object, schema), field: fieldLabelOf(object, field, served) };
      // Without the field's definition its arity is unknown, and so is the filter that finds it.
      if (one === undefined || !def || !dataSource?.find) return entry;
      const total = totalOf(await inTime(deadline, () => dataSource.find!(object, {
        $filter: composeParentScopeFilter(field, one, fields),
        $select: ['id'],
        $top: 1,
        $count: true,
      })));
      return total === undefined ? entry : { ...entry, total };
    }));
    // A reference no visible record holds is nothing this caller's delete changes for them.
    const said = entries.filter((entry) => entry.total !== 0);
    return said.length > 0 ? said : undefined;
  } finally {
    clearTimeout(timer);
  }
}
