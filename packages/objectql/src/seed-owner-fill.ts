// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44126] The owner of an installed package's sample rows, written WITH the
 * insert instead of by a second write over every row.
 *
 * The rule is the marketplace install's (`stampSeedOwner`,
 * `@objectstack/cloud-connection`, #30324 · ruling 6670861426), column for
 * column: `owner_id` and `created_by`, each only while it is still empty, never
 * on a platform table, a managed object or a federated one, and under an
 * organization wall only on a row of the organization the load writes. A row an
 * assignment rule parked in a queue has an empty owner and gets one, as it did
 * from the second write; its queue is not touched.
 *
 * "Still empty" is judged on the row as it is about to be validated and stored:
 * the engine asks here after every other producer of the two columns has run
 * (the record's own value, the field default, the `beforeInsert` hooks, the
 * assignment rules).
 *
 * A column the object declares in a unique index is not written here: the
 * second write gives the row that column, as it did before. With it on the
 * insert, two sample rows that are only apart while they have no owner would
 * refuse their whole batch, and a driver that writes a batch row by row (a
 * remote Turso database) would keep the rows before the refused one without
 * their hooks and roll-ups having run.
 *
 * ## Who can ask for it
 *
 * The seed loader, for a load that was given an owner
 * (`SeedLoaderServiceOptions.ownerUserId`, `@objectstack/metadata-protocol`);
 * the marketplace install is the one caller that gives one. Two locks:
 *
 *  - the key is a SYMBOL on the insert's options bag, the shape
 *    `SUMMARY_RECOMPUTE_WRITE` has: JSON has no symbols, so no request, seed
 *    file, stored row or sandboxed hook body can spell it, and
 *    `ctx.api.object(x).insert(row)` takes no options at all. It is an option
 *    and not a context key, so a write a hook makes while the row is inserted
 *    carries the context and never this;
 *  - it is honoured only under the seed writers' own context
 *    ({@link seedOwnerFillOf}: `isSystem` and `seedReplay`). Code in the server
 *    process that holds the engine can name the symbol and build that context,
 *    and gains nothing by it: the same call may name `owner_id` in the row.
 *
 * ## A row refused with the owner on it
 *
 * The loader inserts such a row once more without the owner, so it must know
 * that the first insert stored nothing. The error alone does not say it: an
 * `afterInsert` hook runs once the row is stored and may throw a validation
 * refusal or a unique violation of its own, of another record. The engine knows
 * which side of the driver's write it is on, so it says it, on the error
 * ({@link markSeedOwnerRefusal}).
 *
 * `Symbol.for`, so the loader can name it without importing this package (which
 * depends on the loader's), and so the ESM and CJS builds name one key.
 */

import { isUniqueViolationError } from '@objectstack/types';
import { VALIDATION_FAILED_CODE } from './validation/record-validator.js';

/** The options-bag key. `SeedLoadOwner` (`@objectstack/metadata-protocol`) names the same one. */
export const SEED_OWNER_FILL: unique symbol = Symbol.for('objectstack.objectql.seedOwnerFill') as never;

/** What the loader puts under {@link SEED_OWNER_FILL}. */
export interface SeedOwnerFill {
  /** The person written into each empty column. */
  readonly userId: string;
  /** The organization the load writes, under a wall. */
  readonly organizationId?: string;
}

/** The fill an insert's options ask for, or `undefined` — for every write but the seed writers' too. */
export function seedOwnerFillOf(options: unknown, context: unknown): SeedOwnerFill | undefined {
  const fill = (options as Record<symbol, unknown> | null | undefined)?.[SEED_OWNER_FILL] as SeedOwnerFill | undefined;
  if (!fill || typeof fill.userId !== 'string' || fill.userId.trim() === '') return undefined;
  const writer = context as { isSystem?: unknown; seedReplay?: unknown } | null | undefined;
  return writer?.isSystem === true && writer.seedReplay === true ? fill : undefined;
}

/**
 * On an error: it refused a row the fill had been over, and the row is not
 * stored. `SeedLoadOwner` names the same key. Own and non-enumerable: nothing
 * serializes it, and it is on the copy an error leaves the engine as when its
 * SQL statement is cut (`redactPropagatedDriverFault`).
 */
export const SEED_OWNER_REFUSED: unique symbol = Symbol.for('objectstack.objectql.seedOwnerRefused') as never;

/**
 * Mark `error`, raised between the fill and the driver's answer, when it is one
 * an owner can cause: a validation refusal, by its code and never by its text,
 * which is the author's; or the database's own unique violation of this insert.
 * Anything else (a lost connection, a driver fault) leaves the outcome unknown
 * or is not about the row, and is not marked.
 */
export function markSeedOwnerRefusal(error: unknown): void {
  if (error === null || typeof error !== 'object') return;
  if ((error as { code?: unknown }).code !== VALIDATION_FAILED_CODE && !isUniqueViolationError(error)) return;
  Reflect.defineProperty(error, SEED_OWNER_REFUSED, { value: true, configurable: true });
}

/** `null` and absent, what the second write's `IS NULL` matched. */
const empty = (value: unknown): boolean => value === null || value === undefined;

/** Does the object declare `column` unique, by itself or in an index with others? Any spelling of the scope. */
function inUniqueIndex(def: { fields?: Record<string, unknown>; indexes?: unknown }, column: string): boolean {
  if ((def.fields?.[column] as { unique?: unknown } | null | undefined)?.unique) return true;
  if (!Array.isArray(def.indexes)) return false;
  return def.indexes.some((index: { fields?: unknown; unique?: unknown } | null) =>
    !!index?.unique && Array.isArray(index.fields) && index.fields.includes(column));
}

/** Write `fill` into `rows`, in place. See the module header for the rule. */
export function fillSeedOwner(
  object: string,
  schema: unknown,
  rows: ReadonlyArray<Record<string, unknown> | null | undefined>,
  fill: SeedOwnerFill | undefined,
): void {
  if (!fill || !schema || object.startsWith('sys_')) return;
  const def = schema as { managedBy?: unknown; external?: unknown; fields?: Record<string, unknown>; indexes?: unknown };
  if (def.managedBy || def.external || !def.fields) return;
  const owner = 'owner_id' in def.fields && !inUniqueIndex(def, 'owner_id');
  const createdBy = 'created_by' in def.fields && !inUniqueIndex(def, 'created_by');
  if (!owner && !createdBy) return;
  const walled = fill.organizationId !== undefined && 'organization_id' in def.fields;
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    if (walled && row.organization_id !== fill.organizationId) continue;
    if (owner && empty(row.owner_id)) row.owner_id = fill.userId;
    if (createdBy && empty(row.created_by)) row.created_by = fill.userId;
  }
}
