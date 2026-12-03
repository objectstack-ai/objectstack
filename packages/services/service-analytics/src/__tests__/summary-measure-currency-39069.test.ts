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
 * currency on a summary"), so it stays a number, whatever it rolls up. A
 * summary declaring `fixed` carries its code, as a `fixed` currency field does.
 *
 * Result column only (ruling record 7361078803): the compile-time guards
 * read no summary's `dynamic` or `fixed` declaration, so a derived measure
 * over a `fixed` summary and another `fixed` code still compiles. Both strategies,
 * since the column is described at the one seam both pass through.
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
    cost_undeclared: {
      name: 'cost_undeclared',
      type: 'summary' as const,
      summaryOperations: { object: CHILD, field: 'cost', function: 'sum' as const },
    },
    eur_total: {
      name: 'eur_total',
      type: 'summary' as const,
      summaryOperations: { object: CHILD, field: 'cost_eur', function: 'sum' as const },
      currencyConfig: { currencyMode: 'fixed' as const, defaultCurrency: 'EUR' },
    },
    hours_total: {
      name: 'hours_total',
      type: 'summary' as const,
      summaryOperations: { object: CHILD, field: 'hours', function: 'sum' as const },
    },
    budget_usd: {
      name: 'budget_usd',
      type: 'currency' as const,
      currencyConfig: { currencyMode: 'fixed' as const, defaultCurrency: 'USD' },
    },
  },
};

const EXPENSE = {
  name: CHILD,
  label: 'Expense',
  fields: {
    project: { name: 'project', type: 'master_detail' as const, reference: PARENT },
    cost: { name: 'cost', type: 'currency' as const },
    cost_eur: {
      name: 'cost_eur',
      type: 'currency' as const,
      currencyConfig: { currencyMode: 'fixed' as const, defaultCurrency: 'EUR' },
    },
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
    { name: 'cost_max', aggregate: 'max', field: 'cost_total' },
    { name: 'undeclared_sum', aggregate: 'sum', field: 'cost_undeclared' },
    { name: 'eur_sum', aggregate: 'sum', field: 'eur_total' },
    { name: 'hours_sum', aggregate: 'sum', field: 'hours_total' },
    { name: 'projects', aggregate: 'count', field: 'cost_total' },
    { name: 'budget_sum', aggregate: 'sum', field: 'budget_usd' },
    { name: 'margin', derived: { op: 'difference', of: ['planned_sum', 'cost_sum'] } },
    { name: 'cost_twice', derived: { op: 'sum', of: ['cost_sum', 'cost_max'] } },
    { name: 'cost_and_hours', derived: { op: 'sum', of: ['cost_sum', 'hours_sum'] } },
    { name: 'cost_and_undeclared', derived: { op: 'sum', of: ['cost_sum', 'undeclared_sum'] } },
    { name: 'cost_per_hour', derived: { op: 'ratio', of: ['cost_sum', 'hours_sum'] } },
    { name: 'eur_and_usd', derived: { op: 'sum', of: ['eur_sum', 'budget_sum'] } },
  ],
});

const CTX = { currency: 'CNY' } as ExecutionContext;

const quiet = { debug() {}, info() {}, warn() {}, error() {}, trace() {}, fatal() {}, child() { return quiet; } };

const column = (result: AnalyticsResult, name: string) =>
  (result.fields ?? []).find((f) => f.name === name) as { name: string; currency?: string } | undefined;

type Face = 'native' | 'objectql';
const FACES: readonly Face[] = ['native', 'objectql'];

describe('a measure over a summary that declares its currency', () => {
  let engine: ObjectQL;
  const services: Partial<Record<Face, AnalyticsService>> = {};

  beforeAll(async () => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never);
    engine = new ObjectQL({ logger: quiet } as never);
    engine.registerDriver(driver as never, true);
    await engine.init();
    engine.registry.registerObject(PROJECT as never);
    engine.registry.registerObject(EXPENSE as never);
    await engine.syncSchemas();
    await installDefaultOrganization(engine as never);
    await engine.insert(PARENT, { id: 'p1', name: 'alpha', planned: 100, budget_usd: 10 } as never);

    for (const [face, caps] of [
      ['native', undefined],
      ['objectql', () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false })],
    ] as const) {
      const registered: Record<string, unknown> = {};
      const provided: Record<string, unknown> = { data: engine };
      await new AnalyticsServicePlugin({ ...(caps ? { queryCapabilities: caps } : {}) } as never).init({
        getService: (name: string) => provided[name] ?? registered[name],
        registerService: (name: string, svc: unknown) => { registered[name] = svc; },
        replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
        hook: () => {},
        logger: quiet,
      } as never);
      services[face] = registered.analytics as AnalyticsService;
    }
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  const ALL = DATASET.measures.map((m) => m.name);

  for (const face of FACES) {
    describe(`${face} strategy`, () => {
      it('prices an amount aggregate over a dynamic-currency summary in the tenant currency', async () => {
        const result = await services[face]!.queryDataset(DATASET, { measures: ALL }, CTX);
        expect(column(result, 'cost_sum')?.currency).toBe('CNY');
        expect(column(result, 'cost_max')?.currency).toBe('CNY');
        // Control: the currency-field case is unchanged.
        expect(column(result, 'planned_sum')?.currency).toBe('CNY');
        expect(column(result, 'budget_sum')?.currency).toBe('USD');
      });

      it('prices a derived sum / difference whose operands are all tenant amounts, a summary among them', async () => {
        const result = await services[face]!.queryDataset(DATASET, { measures: ALL }, CTX);
        expect(column(result, 'margin')?.currency).toBe('CNY');
        expect(column(result, 'cost_twice')?.currency).toBe('CNY');
        // Controls: a plain-number operand, an undeclared summary operand and a ratio stay bare.
        expect(column(result, 'cost_and_hours')).toBeDefined();
        expect(column(result, 'cost_and_hours')?.currency).toBeUndefined();
        expect(column(result, 'cost_and_undeclared')).toBeDefined();
        expect(column(result, 'cost_and_undeclared')?.currency).toBeUndefined();
        expect(column(result, 'cost_per_hour')).toBeDefined();
        expect(column(result, 'cost_per_hour')?.currency).toBeUndefined();
      });

      it('leaves a summary that declares no currency, a number summary and a count unpriced', async () => {
        const result = await services[face]!.queryDataset(DATASET, { measures: ALL }, CTX);
        expect(column(result, 'undeclared_sum')).toBeDefined();
        expect(column(result, 'undeclared_sum')?.currency).toBeUndefined();
        expect(column(result, 'hours_sum')).toBeDefined();
        expect(column(result, 'hours_sum')?.currency).toBeUndefined();
        expect(column(result, 'projects')).toBeDefined();
        expect(column(result, 'projects')?.currency).toBeUndefined();
      });

      it('gives a fixed-currency summary its code on the column, and still compiles a derived measure over it and another code', async () => {
        const result = await services[face]!.queryDataset(DATASET, { measures: ALL }, CTX);
        expect(column(result, 'eur_sum')?.currency).toBe('EUR');
        // Result column only: the guards read no summary's `fixed` code, so this
        // EUR + USD sum is served, not refused at compile. Its label is not
        // pinned: the resolver ignores the summary operand, as it ignores a
        // count, and names the other operand's code.
        expect(column(result, 'eur_and_usd')).toBeDefined();
      });
    });
  }
});
