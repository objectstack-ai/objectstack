// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The boot's pass over people's grants stored as more than one row: each becomes
 * one row at its widest level, so nobody's access changes without a person
 * deciding it.
 *
 * Only `source: 'manual'`. A rule's grants are reduced by the rule's own passes
 * (`SharingRuleService`), which read every row of the rule anyway. Nothing
 * depends on this pass having run: a revoke or a new level reaches every row of
 * a grant either way.
 */

import { keptRowFirst } from './share-grant-row.js';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;
const PARTS = ['object_name', 'record_id', 'recipient_type', 'recipient_id'] as const;

export interface RepeatedManualGrantEngine {
  find(object: string, options?: any): Promise<any[]>;
  delete(object: string, options?: any): Promise<any>;
  /** One grouped read finds the repeated grants. An engine without it is left as it is. */
  aggregate?(object: string, query: any, options?: any): Promise<any[]>;
}

/** Answers how many grants were reduced to one row, and how many rows went. */
export async function mergeRepeatedManualGrants(
  engine: RepeatedManualGrantEngine,
  logger?: { info?: (msg: string, meta?: any) => void },
): Promise<{ grants: number; removed: number }> {
  const result = { grants: 0, removed: 0 };
  if (typeof engine.aggregate !== 'function') return result;
  const repeated = await engine.aggregate('sys_record_share', {
    where: { source: 'manual' },
    groupBy: [...PARTS],
    aggregations: [{ function: 'count', field: 'id', alias: 'stored' }],
    having: { stored: { $gt: 1 } },
  }, { context: SYSTEM_CTX });

  const records = new Set<string>();
  for (const group of Array.isArray(repeated) ? repeated : []) {
    const rows = await engine.find('sys_record_share', {
      where: { source: 'manual', ...Object.fromEntries(PARTS.map((part) => [part, group[part]])) },
      fields: ['id', 'access_level'],
      context: SYSTEM_CTX,
    });
    const [, ...repeats] = keptRowFirst(rows);
    if (repeats.length === 0) continue;
    await engine.delete('sys_record_share', {
      where: { id: { $in: repeats.map((row) => row.id) } },
      multi: true,
      context: SYSTEM_CTX,
    });
    result.grants += 1;
    result.removed += repeats.length;
    records.add(`${group.object_name}/${group.record_id}`);
  }
  if (result.grants > 0) {
    logger?.info?.(
      '[sharing] manual share grants stored as more than one row were reduced to one, at the widest level stored',
      { ...result, records: [...records].sort() },
    );
  }
  return result;
}
