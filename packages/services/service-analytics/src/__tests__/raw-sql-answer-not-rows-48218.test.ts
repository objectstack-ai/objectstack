// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48218] A driver whose `execute()` answers raw SQL with something other than
 * rows is a driver this bridge cannot read, not one with no rows.
 *
 * `IDataEngine.execute` declares `unknown`. The plugin's raw-SQL bridge reads
 * three shapes as rows (an array, `{ rows }`, mysql2's `[rows, fields]`) and
 * used to turn every other answer into `[]`: the report was empty, `200`, with
 * no error anywhere. It now throws the typed `RAW_SQL_UNSUPPORTED` it already
 * threw for `null`, so the service falls back to the aggregate strategy, and
 * with none to fall back to the query fails.
 *
 * The plugin wiring is the real one; only the engine is a stub.
 */

import { describe, it, expect, vi } from 'vitest';
import { DatasetSchema } from '@objectstack/spec/ui';
import type { AnalyticsService } from '../analytics-service.js';
import { AnalyticsServicePlugin } from '../plugin.js';

const ROWS = [{ stage: 'won', deal_count: 3 }];

const dataset = DatasetSchema.parse({
  name: 'deal_metrics',
  label: 'Deals',
  object: 'deal',
  dimensions: [{ name: 'stage', field: 'stage', type: 'string' }],
  measures: [{ name: 'deal_count', aggregate: 'count' }],
});
const selection = { dimensions: ['stage'], measures: ['deal_count'] };

async function analyticsOver(answer: unknown, objectqlAggregate: boolean) {
  const execute = vi.fn(async () => answer);
  const aggregate = vi.fn(async () => ROWS);
  const engine = {
    execute,
    aggregate,
    hasObjectMiddleware: () => false,
    getObject: (name: string) => (name === 'deal' ? { fields: { stage: { type: 'text' } } } : undefined),
  };
  const services: Record<string, unknown> = { data: engine };
  const register = (name: string, service: unknown) => { services[name] = service; };
  await new AnalyticsServicePlugin({
    queryCapabilities: () => ({ nativeSql: true, objectqlAggregate, inMemory: false }),
  }).init({
    getService: (name: string) => services[name],
    registerService: register,
    replaceService: register,
    logger: { info() {}, warn() {}, error() {}, debug() {} },
  } as never);
  return { service: services.analytics as AnalyticsService, execute, aggregate };
}

const NOT_ROWS: Array<[string, unknown]> = [
  ['an object that carries no rows', { ok: 1 }],
  ['`rows` that is not a list', { rows: 7 }],
  ['a number', 3],
  ['text', 'OK'],
  ['a boolean', true],
];

describe('the raw-SQL bridge and an answer that is not rows (#48218)', () => {
  it.each(NOT_ROWS)('%s: the aggregate strategy answers the report', async (_label, answer) => {
    const { service, execute, aggregate } = await analyticsOver(answer, true);
    const result = await service.queryDataset(dataset as never, selection as never);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(aggregate).toHaveBeenCalledTimes(1);
    expect(result.rows).toEqual(ROWS);
  });

  it.each(NOT_ROWS)('%s: with no other strategy the query fails', async (_label, answer) => {
    const { service } = await analyticsOver(answer, false);
    await expect(service.queryDataset(dataset as never, selection as never)).rejects.toThrow();
  });

  it.each<[string, unknown]>([
    ['a row array', ROWS],
    ['`{ rows }`', { rows: ROWS }],
    ['mysql2’s `[rows, fields]`', [ROWS, [{ name: 'stage' }]]],
  ])('control: %s is read as rows', async (_label, answer) => {
    const { service, aggregate } = await analyticsOver(answer, true);
    const result = await service.queryDataset(dataset as never, selection as never);
    expect(result.rows).toEqual(ROWS);
    expect(aggregate).not.toHaveBeenCalled();
  });

  it.each<[string, unknown]>([
    ['a row array', []],
    ['`{ rows }`', { rows: [] }],
    ['mysql2’s `[rows, fields]`', [[], [{ name: 'stage' }]]],
  ])('control: %s with no row stays an empty report', async (_label, answer) => {
    const { service, aggregate } = await analyticsOver(answer, true);
    const result = await service.queryDataset(dataset as never, selection as never);
    expect(result.rows).toEqual([]);
    expect(aggregate).not.toHaveBeenCalled();
  });
});
