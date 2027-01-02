// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47863] The mark that an organization purged the sample data of an
 * installed package, kept beside the keys of the rows that landed
 * (`sys_seed_landed_key`).
 *
 * The record of landed rows says "this row was here and is gone", one row at a
 * time. It cannot speak for a row that never landed: another language's set, or
 * a sample a higher version adds. A person who purged the samples wants none of
 * those either, so the purge writes this mark and a load that honours the
 * record inserts no row of the package while it stands. A deliberate re-seed
 * that put the rows back removes it.
 *
 * A mark is a row of the record whose `object_name` is the record itself, an
 * object no load records a key for, and whose `seed_key` names the package. A
 * reader of landed keys asks for one seeded object by name, so none of them
 * meets a mark. Per organization and per package, like the purge.
 */

import type { IDataEngine } from '@objectstack/spec/contracts';
import { isMissingTableError } from '@objectstack/metadata/errors';

const MARK_FIELD = 'purged_package';

/** The `seed_key` of `packageId`'s mark. */
export function purgeMarkKey(packageId: string): string {
  return JSON.stringify([[MARK_FIELD, packageId]]);
}

function markedPackage(seedKey: unknown): string | undefined {
  try {
    const pairs: unknown = JSON.parse(String(seedKey));
    const first = Array.isArray(pairs) && pairs.length === 1 && Array.isArray(pairs[0]) ? pairs[0] : [];
    return first[0] === MARK_FIELD && typeof first[1] === 'string' ? first[1] : undefined;
  } catch {
    return undefined;
  }
}

/** One package's purge, as its marks say it. */
export interface PurgeMark {
  /** The ids of its marks: two purges at once can write two. */
  readonly ids: readonly string[];
  /** When the (latest) purge was recorded, in milliseconds; `NaN` when the store says no time. */
  readonly at: number;
}

/** A stored time in milliseconds; `NaN` for none, which compares false with every time. */
export function storedTime(value: unknown): number {
  return value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(String(value ?? ''));
}

/**
 * The packages whose samples `organizationId` purged. A table not provisioned yet holds
 * none; any other failed read propagates, because "none" would load samples
 * somebody purged.
 */
export async function readPurgeMarks(
  engine: Pick<IDataEngine, 'find'>,
  recordObject: string,
  organizationId: string,
): Promise<Map<string, PurgeMark>> {
  const marks = new Map<string, PurgeMark>();
  try {
    const rows = await engine.find(recordObject, {
      where: { organization_id: organizationId, object_name: recordObject },
      fields: ['id', 'seed_key', 'created_at'],
      context: { isSystem: true },
    });
    for (const row of (rows ?? []) as Array<{ id?: unknown; seed_key?: unknown; created_at?: unknown }>) {
      const packageId = markedPackage(row.seed_key);
      if (packageId === undefined) continue;
      const at = storedTime(row.created_at);
      const other = marks.get(packageId);
      marks.set(packageId, other ? { ids: [...other.ids, String(row.id)], at: Math.max(other.at, at) } : { ids: [String(row.id)], at });
    }
  } catch (error) {
    if (!isMissingTableError(error, recordObject)) throw error;
  }
  return marks;
}

/** The symbol `seed-datasets` keeps its owner index under (`@objectstack/runtime`'s `seed-datasets.ts`). */
const SEED_DATASET_OWNERS = Symbol.for('objectstack.seed-datasets.owners');

/**
 * The installed package each of `seeds` came from, by the dataset itself: what
 * the shared `seed-datasets` list says when `seeds` is that list (a replay for
 * an organization), and nothing for any other list. A configured app's datasets
 * have no owner there, and no purge.
 */
export function packagesOfSeeds(seeds: ReadonlyArray<unknown>): Map<unknown, string> {
  const index = (seeds as unknown as Record<symbol, unknown>)[SEED_DATASET_OWNERS];
  const packages = new Map<unknown, string>();
  if (!(index instanceof Map)) return packages;
  for (const [owner, datasets] of index as Map<string, unknown[]>) {
    for (const dataset of datasets) packages.set(dataset, owner);
  }
  return packages;
}
