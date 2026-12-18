// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0139 D3] The key this driver addresses a composed `ReadableIds` leaf's
 * object by: the object's STORAGE name, the one the engine hands this driver
 * for every other read of that object (`ObjectQL#resolveObjectName`,
 * `StorageNameMapping.resolveTableName`), ⛔ never the leaf's object name read
 * as a table.
 *
 * The leaf carries the parent's machine name (`ComposedReadableIds.object`),
 * as the engine composed it. The two differ for an object in the legacy
 * `namespace__name` form only: its table drops the namespace, so a subquery
 * built on the name addressed a table that does not exist and failed the
 * whole statement (`no such table`). For every other object the name IS the
 * table, and this answers it unchanged.
 *
 * Every site that turns a composed leaf into SQL, or primes a catalog
 * reading for the table its scope compiles against, asks this one function:
 * the subquery (`readableIdsSubquery`), the relation group join's derived
 * table, and the two walks that collect the tables a scope compiles against
 * (`collectTextMatchObjects`, `collectLeafKeyObjects`). A prime recorded
 * under one key and a compile that reads another would miss each other.
 */

import type { ComposedReadableIds } from '@objectstack/spec/data';
import { StorageNameMapping } from '@objectstack/spec/system';

/** The storage name of `leaf`'s object: the key this driver's builders and per-object readings use. */
export function readableIdsLeafObject(leaf: Pick<ComposedReadableIds, 'object'>): string {
  return StorageNameMapping.resolveTableName({ name: leaf.object });
}
