// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The Ask data tools' `source` block.
 *
 * What is pinned: an aggregate block round-trips, and so does the
 * single-record block an older producer sent from `get_record`; an optional
 * key sent as `null` is refused; `scope` is required and closed to its two
 * values, `all_records` included; `nonMetricReading` is `true` or absent; the aggregation function is closed; a key a
 * newer producer adds is stripped, not refused; a `line` past the producer's
 * 280-character budget still parses; the tool roster is the four tools,
 * without `get_record`.
 */

import { describe, expect, it } from 'vitest';
import {
  OBJECT_QUERY_SOURCE_TOOL_NAMES,
  ObjectQuerySourceSchema,
  type ObjectQuerySource,
} from './object-query-source.zod';

const getRecordBlock: ObjectQuerySource = {
  object: 'project',
  label: 'Projects',
  filter: { id: 'p_001' },
  scope: 'visible_to_you',
  records: 1,
  line: 'From Projects, record p_001, only records visible to you.',
};

const aggregateBlock: ObjectQuerySource = {
  object: 'opportunity',
  filter: {
    stage: { $ne: 'lost' },
    close_date: { $gte: '{current_year_start}' },
    project: { client: 'c_042' },
  },
  scope: 'visible_to_you',
  groupBy: ['owner'],
  aggregations: [{ function: 'count' }, { function: 'sum', field: 'amount' }],
  orderBy: [{ field: 'amount', order: 'desc' }],
  limit: 5,
  related: ['client.relationship_manager'],
  latestPer: { groupBy: 'owner', orderField: 'close_date' },
  records: 37,
  line: 'Top 5 owners by total amount over 37 open opportunities this year, only records visible to you.',
};

const paths = (r: { success: boolean; error?: { issues: Array<{ path: PropertyKey[] }> } }) =>
  (r.error?.issues ?? []).map((i) => i.path.join('.'));

describe('ObjectQuerySourceSchema', () => {
  it('round-trips the get_record block an older producer sent', () => {
    const r = ObjectQuerySourceSchema.safeParse(getRecordBlock);
    expect(r.success).toBe(true);
    expect(r.data).toEqual(getRecordBlock);
  });

  it('round-trips an aggregate block with every optional key', () => {
    const r = ObjectQuerySourceSchema.safeParse(aggregateBlock);
    expect(r.success).toBe(true);
    expect(r.data).toEqual(aggregateBlock);
  });

  it('refuses an optional key sent as null', () => {
    for (const key of ['label', 'filter', 'groupBy', 'aggregations', 'orderBy', 'limit', 'records'] as const) {
      const r = ObjectQuerySourceSchema.safeParse({ ...getRecordBlock, [key]: null });
      expect(r.success, key).toBe(false);
      expect(paths(r), key).toContain(key);
    }
  });

  it('round-trips a block whose scope is all_records (no row restriction applied)', () => {
    const block: ObjectQuerySource = { ...aggregateBlock, scope: 'all_records' };
    const r = ObjectQuerySourceSchema.safeParse(block);
    expect(r.success).toBe(true);
    expect(r.data).toEqual(block);
  });

  it('refuses a scope outside its two values', () => {
    for (const scope of ['all', 'visible', 'ALL_RECORDS', '']) {
      const r = ObjectQuerySourceSchema.safeParse({ ...getRecordBlock, scope });
      expect(r.success, scope).toBe(false);
      expect(r.error?.issues.map((i) => [i.path.join('.'), i.code]), scope).toEqual([['scope', 'invalid_value']]);
    }
  });

  it('refuses a block that states no scope', () => {
    const withoutScope: Record<string, unknown> = { ...getRecordBlock };
    delete withoutScope.scope;
    const r = ObjectQuerySourceSchema.safeParse(withoutScope);
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => [i.path.join('.'), i.code])).toEqual([['scope', 'invalid_value']]);
  });

  it('round-trips the non-metric marker, and a plain read carries none', () => {
    const block: ObjectQuerySource = { ...aggregateBlock, nonMetricReading: true };
    expect(ObjectQuerySourceSchema.parse(block)).toEqual(block);
    expect(ObjectQuerySourceSchema.parse(aggregateBlock)).not.toHaveProperty('nonMetricReading');
  });

  it('refuses a non-metric marker other than `true`: absence is the only other state', () => {
    for (const nonMetricReading of [false, null, 'true', 1]) {
      const r = ObjectQuerySourceSchema.safeParse({ ...aggregateBlock, nonMetricReading });
      expect(r.success, String(nonMetricReading)).toBe(false);
      expect(paths(r), String(nonMetricReading)).toEqual(['nonMetricReading']);
    }
  });

  it('refuses an unknown aggregation function', () => {
    const r = ObjectQuerySourceSchema.safeParse({
      ...aggregateBlock,
      aggregations: [{ function: 'median', field: 'amount' }],
    });
    expect(r.success).toBe(false);
    expect(paths(r)).toEqual(['aggregations.0.function']);
  });

  it('strips an unknown key instead of refusing it', () => {
    const r = ObjectQuerySourceSchema.safeParse({ ...getRecordBlock, confidence: 'high' });
    expect(r.success).toBe(true);
    expect(r.data).toEqual(getRecordBlock);
    expect(r.data).not.toHaveProperty('confidence');
  });

  it('parses a line longer than the producer\'s 280-character budget', () => {
    const line = 'x'.repeat(400);
    const r = ObjectQuerySourceSchema.safeParse({ ...getRecordBlock, line });
    expect(r.success).toBe(true);
    expect(r.data?.line).toBe(line);
  });

  it('refuses a records list and a non-positive limit', () => {
    expect(paths(ObjectQuerySourceSchema.safeParse({ ...getRecordBlock, records: [{ id: 'p_001' }] })))
      .toEqual(['records']);
    expect(paths(ObjectQuerySourceSchema.safeParse({ ...aggregateBlock, limit: 0 }))).toEqual(['limit']);
  });
});

describe('OBJECT_QUERY_SOURCE_TOOL_NAMES', () => {
  it('names the four tools that answer the block, without get_record', () => {
    expect(OBJECT_QUERY_SOURCE_TOOL_NAMES).toEqual([
      'query_records',
      'query_data',
      'aggregate_data',
      'visualize_data',
    ]);
  });
});
