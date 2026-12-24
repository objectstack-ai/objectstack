// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A roll-up names no column the platform never returns.
 *
 * A column no read returns (`internal: true`, or a `secret` / `password`
 * field) may stand in none of the three places of `summaryOperations` that
 * name one:
 *
 *  - `relationshipField`, the column that says which parent a row belongs to
 *    (written, or the child's link the engine reads through,
 *    `summaryRelationOf`);
 *  - `field`, the column `sum` / `min` / `max` / `avg` aggregate. `count`
 *    reads none, so a `field` beside it is not judged;
 *  - `filter`, at any depth, a condition on a related object included. A
 *    has-a-value check on a `secret` / `password` column is accepted, as it
 *    is on every read (`credential-evaluation-guard.ts`).
 *
 * Each is judged by the column its path starts at, as a filter key is:
 * `meta.code` reads the column `meta`.
 *
 * ⛔ No rule of its own and no walk over a filter: the three places are handed
 * to the engine's own judgements, in the forms that bind a system caller too
 * (`assertNoInternalFieldEvaluated`, `assertNoCredentialEvaluated`,
 * `rejectCredentialAggregation`).
 *
 * Asked in three places, about the same query:
 *
 *  - where the engine turns `summaryOperations` into what it computes
 *    (`buildSummaryIndex`, about the very names it will compute with): a
 *    refused roll-up is left out, so nothing
 *    recomputes, seeds, back-fills or announces it, no write of a child row
 *    fails over it, and one `error` line names it
 *    ({@link reportRefusedSummaries});
 *  - by the metadata doors, before an object is stored
 *    (`ObjectQL#summaryReadRefusal`, `@objectstack/metadata-protocol`);
 *  - by the save of an object extension in the organization customization
 *    package (`roll-up-refusal.ts`), which refuses more.
 */

import { StandardErrorCode } from '@objectstack/spec/api';
import { summaryRelationOf } from '@objectstack/spec/data';
import { assertNoCredentialEvaluated } from './credential-evaluation-guard.js';
import { rejectCredentialAggregation } from './engine-count-aggregate.js';
import { assertNoInternalFieldEvaluated } from './internal-field-evaluation-guard.js';

/** Why a roll-up is not computed. */
export interface SummaryReadRefusal {
  /** The key of `summaryOperations` that names the column. */
  readonly key: 'relationshipField' | 'field' | 'filter';
  /** The object that declares the column: the child, or one a `filter` reaches. */
  readonly object: string;
  /** The column, the first when the key names several; empty when the roll-up could not be judged. */
  readonly field: string;
  /** What is wrong and what to do, in one sentence each. */
  readonly message: string;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** What an engine judgement said: the column it refuses, or why it could not judge. */
type Judged = { object: string; field: string } | { unjudged: string } | undefined;

function judged(judge: () => void): Judged {
  try {
    judge();
    return undefined;
  } catch (error) {
    const { code, object, field } = error as { code?: unknown; object?: unknown; field?: unknown };
    if (code === StandardErrorCode.enum.INVALID_FIELD && typeof object === 'string' && typeof field === 'string') {
      return { object, field };
    }
    return { unjudged: error instanceof Error ? error.message : String(error) };
  }
}

const PLACE: Record<SummaryReadRefusal['key'], string> = {
  relationshipField: 'matches child rows to their parent by',
  field: 'aggregates',
  filter: 'filters on',
};

/**
 * Why the roll-up `parent.summaryField` declares with `operations` may not be
 * computed, or `undefined` when it may. `schemaOf` answers an object's
 * declaration by name; an object it does not know is judged on nothing, and is
 * judged when it is registered.
 *
 * A roll-up the judgement cannot be asked about (a filter over a related
 * object whose `reference` no reader can read, a name that is not a string) is
 * refused too, never waved through. A `schemaOf` that throws is a failed registry read, which says
 * nothing about the roll-up, so it propagates.
 */
export function summaryReadRefusal(
  parent: string,
  summaryField: string,
  operations: unknown,
  schemaOf: (name: string) => unknown,
): SummaryReadRefusal | undefined {
  if (!isPlainRecord(operations)) return undefined;
  const { object: child, function: fn, field, filter, relationshipField } = operations;
  if (!child || !fn) return undefined;
  const rollUp = `Roll-up '${parent}.${summaryField}'`;
  const unjudged = (key: SummaryReadRefusal['key'], why: string): SummaryReadRefusal => ({
    key, object: String(child), field: '',
    message: `${rollUp} is not computed: whether the columns its ${key} names may be read cannot be told (${why}).`,
  });
  if (typeof child !== 'string' || typeof fn !== 'string') return unjudged('field', 'its object and function are not names');
  if (relationshipField && typeof relationshipField !== 'string') return unjudged('relationshipField', 'it is not a name');
  if (fn !== 'count' && field && typeof field !== 'string') return unjudged('field', 'it is not a name');
  let failedRead: { error: unknown } | undefined;
  const read = (name: string) => {
    try {
      return schemaOf(name);
    } catch (error) {
      failedRead = { error };
      throw error;
    }
  };
  const key = (relationshipField as string | undefined) || summaryRelationOf(schemaOf(child), parent)?.field;
  const column = (path: string) => path.split('.', 1)[0]!;
  const host = { _registry: { getObject: read } } as unknown as ThisParameterType<typeof rejectCredentialAggregation>;
  const named = (query: object) => judged(() => rejectCredentialAggregation.call(host, child, query as never));

  const places: Array<[SummaryReadRefusal['key'], () => Judged]> = [
    ['relationshipField', () => (key === undefined ? undefined : named({ groupBy: [column(key)] }))],
    ['field', () => (fn === 'count' || !field ? undefined : named({ aggregations: [{ function: fn, field: column(field as string), alias: 'value' }] }))],
    ['filter', () => (isPlainRecord(filter)
      ? judged(() => {
          assertNoInternalFieldEvaluated(child, { where: filter } as never, read);
          assertNoCredentialEvaluated(child, 'aggregate', { where: filter }, read);
        })
      : undefined)],
  ];
  for (const [place, ask] of places) {
    const hit = ask();
    if (failedRead) throw failedRead.error;
    if (!hit) continue;
    if ('unjudged' in hit) return unjudged(place, hit.unjudged);
    return {
      key: place,
      ...hit,
      message: `${rollUp} ${PLACE[place]} '${hit.object}.${hit.field}', a column the platform never returns (declared `
        + '`internal: true`, or a secret or password field), so the roll-up is not computed. '
        + 'Use a column that reads return'
        + (place === 'filter' ? '; on a secret or password field a has-a-value check ({ "$null": true | false }) is accepted.' : '.'),
    };
  }
  return undefined;
}

/** The body of `ObjectQL#summaryReadRefusal`: {@link summaryReadRefusal} over the registry, with `declared` in place of what it holds. */
export function registeredSummaryReadRefusal(
  registry: { getObject(name: string): unknown },
  parent: string,
  summaryField: string,
  operations: unknown,
  declared?: ReadonlyMap<string, unknown>,
): SummaryReadRefusal | undefined {
  return summaryReadRefusal(parent, summaryField, operations, (name) => declared?.get(name) ?? registry.getObject(name));
}

/** What was last said about each registry's roll-ups, so an index rebuilt on every metadata change says it once. */
const said = new WeakMap<object, ReadonlyMap<string, string>>();

/**
 * Name every roll-up an index build left out, at `error`, once each: one that
 * was named by the build before is not named again, and one corrected and
 * broken again is. The line names objects and fields, never a stored value.
 */
export function reportRefusedSummaries(
  registry: object,
  refused: ReadonlyMap<string, SummaryReadRefusal>,
  logger: { error?: unknown; warn: (message: string) => void },
): void {
  const before = said.get(registry);
  said.set(registry, new Map([...refused].map(([name, refusal]) => [name, refusal.message])));
  for (const [name, refusal] of refused) {
    if (before?.get(name) === refusal.message) continue;
    const message = `[summary-index] ${name} is NOT computed. ${refusal.message} CONSEQUENCE: a parent record keeps the value it `
      + 'holds now, a new one gets none, and writes of the child object succeed. FIX: correct '
      + `summaryOperations.${refusal.key} on ${name} and publish the object (the next write of a child row computes the value), `
      + 'or remove the field.';
    // Sanctioned logger shape (PR #9750): `error`, else `warn`, never an optional call.
    if (typeof logger.error === 'function') (logger as { error: (message: string) => void }).error(message);
    else logger.warn(message);
  }
}
