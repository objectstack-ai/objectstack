// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Matching the keys a report grouped by to the related records read for them.
 *
 * One key can reach a report in two forms. The read door presents a numeric
 * `id` by `presentRecordKey` (a number while a number holds it exactly), but a
 * lookup column is handed on as the database client answered it: node-postgres
 * answers a `bigint` or a `decimal` as text, and mysql2 a `decimal`.
 * A line's `parent` is then `"7"` where the parent's `id` is `7`. Compared as
 * they stand, no record is found: its attribute buckets as "(restricted)" and
 * its name is shown as the raw id.
 */

import { presentRecordKey } from '@objectstack/core';

/**
 * `readById` (what was read, keyed by each related record's `id`) re-keyed by
 * the caller's own `keys`, so a row is looked up with the value it carries. A
 * key whose record was not read is absent.
 *
 * The value as given is tried first and its number second, so the text keys
 * `"0010"` and `"10"` stay two records: the number 10 is neither text.
 */
export function keyedAsGiven<V>(keys: readonly unknown[], readById: ReadonlyMap<unknown, V>): Map<unknown, V> {
  const out = new Map<unknown, V>();
  for (const key of keys) {
    const id = readById.has(key) ? key : presentRecordKey(key);
    if (readById.has(id)) out.set(key, readById.get(id) as V);
  }
  return out;
}
