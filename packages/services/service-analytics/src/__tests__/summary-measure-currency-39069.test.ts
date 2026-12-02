// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A measure over a `summary` field that declares its currency, through the
 * plugin's own composition over a real engine.
 *
 * A summary declaring `currencyConfig: { currencyMode: 'dynamic' }` rolls up
 * amounts in the tenant's currency (`field.zod.ts`, `CurrencyConfigSchema`:
 * "A summary that rolls up an amount in the home currency ... declares
 * `currencyMode: 'dynamic'` ... and shows in the organization's home
 * currency"), so a measure over it is priced like one over its child field.
 * A summary declaring nothing has no currency ("Absent: dynamic mode, and no
 * currency on a summary"), so it stays a number.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { AnalyticsResult } from '@objectstack/spec/contracts';
import { DatasetSchema } from '@objectstack/spec/ui';
import type { AnalyticsService } from '../analytics-service.js';
import { AnalyticsServicePlugin } from '../plugin.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const PARENT = 'os39069_project';
const CHILD = 'os39069_expense';

const PROJECT = {
  name: PARENT,
  label: 'Project',
  fields: {
    name: { name: 'name', type: 'text' as const },
    planned: { name: 'planned', type: 'currency' as const },
    cost_total: {
      name: 'cost_total',
      type: 'summary' as const,
      summaryOperations: { object: CHILD, field: 'cost', function: 'sum' as const },
      currencyConfig: { currencyMode: 'dynamic' as const },
    },
    hours_total: {
      name: 'hours_total',
      type: 'summary' as const,
      summaryOperations: { object: CHILD, field: 'hours', function: 'sum' as const },
    },
  },
};

const EXPENSE = {
  name: CHILD,
  label: 'Expense',
  fields: {
    project: { name: 'project', type: 'master_detail' as const, reference: PARENT },
    cost: { name: 'cost', type: 'currency' as const },
    hours: { name: 'hours', type: 'number' as const },
  },
};

const DATASET = DatasetSchema.parse({
  name: 'os39069_project_financials',
  label: 'Project financials',
  object: PARENT,
  dimensions: [{ name: 'name', field: 'name', type: 'string' }],
  measures: [
    { name: 'planned_sum', aggregate: 'sum', field: 'planned' },
    { name: 'cost_sum', aggregate: 'sum', field: 'cost_total' },
    { name: 'hours_sum', aggregate: 'sum', field: 'hours_total' },
    { name: 'margin', derived: { op: 'difference', of: ['planned_sum', 'cost_sum'] } },
  ],
});

const CTX = { currency: 'CNY' } as ExecutionContext;

const quiet = { debug() {}, info() {}, warn() {}, error() {}, trace() {}, fatal() {}, child() { return quiet; } };

const column = (result: AnalyticsResult, name: string) =>
  (result.fields ?? []).find((f) => f.name === name) as { name: string; currency?: string } | undefined;

describe('a measure over a summary that declares its currency', () => {
  let engine: ObjectQL;
  let service: AnalyticsService;

  beforeAll(async () => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never);
    engine = new ObjectQL({ logger: quiet } as never);
    engine.registerDriver(driver as never, true);
    await engine.init();
    engine.registry.registerObject(PROJECT as never);
    engine.registry.registerObject(EXPENSE as never);
    await engine.syncSchemas();
    await installDefaultOrganization(engine as never);
    await engine.insert(PARENT, { id: 'p1', name: 'alpha', planned: 100 } as never);

    const registered: Record<string, unknown> = {};
    const provided: Record<string, unknown> = { data: engine };
    await new AnalyticsServicePlugin({} as never).init({
      getService: (name: string) => provided[name] ?? registered[name],
      registerService: (name: string, svc: unknown) => { registered[name] = svc; },
      replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
      hook: () => {},
      logger: quiet,
    } as never);
    service = registered.analytics as AnalyticsService;
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  it('prices a sum over a dynamic-currency summary, and a derived measure over it, in the tenant currency', async () => {
    const result = await service.queryDataset(
      DATASET,
      { measures: ['planned_sum', 'cost_sum', 'hours_sum', 'margin'] },
      CTX,
    );
    expect(column(result, 'planned_sum')?.currency).toBe('CNY');
    expect(column(result, 'cost_sum')?.currency).toBe('CNY');
    expect(column(result, 'margin')?.currency).toBe('CNY');
    expect(column(result, 'hours_sum')?.currency).toBeUndefined();
  });
});
