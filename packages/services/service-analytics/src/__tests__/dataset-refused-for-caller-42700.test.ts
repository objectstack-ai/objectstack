// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42700] `AnalyticsService#isDatasetReadRefused`: the one question a menu asks
 * before it serves an entry that opens on a dataset, "is THIS caller refused
 * every query of it". It must answer as the query door answers, and it must
 * tell a caller's own denial from a dataset that is refused for everybody.
 *
 * Every row below runs a real query of the same dataset beside the verdict, so
 * the two are held together: `true` stands only beside a
 * `403 PERMISSION_DENIED`.
 */

import { describe, it, expect } from 'vitest';
import { DatasetSchema } from '@objectstack/spec/ui';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { AnalyticsServicePlugin, type AnalyticsServicePluginOptions } from '../plugin.js';
import { AnalyticsService } from '../analytics-service.js';

const text = { type: 'text' };
const OBJECTS: Record<string, any> = {
  deal: { name: 'deal', fields: { id: text, name: text, account: { type: 'lookup', reference: 'account' } } },
  account: { name: 'account', fields: { id: text, name: text } },
  hidden: { name: 'hidden', enable: { apiEnabled: false }, fields: { id: text, name: text } },
};

const dataset = (object: string, include?: string[]) => DatasetSchema.parse({
  name: `${object}_metrics`, label: 'Metrics', object, ...(include ? { include } : {}),
  dimensions: [], measures: [{ name: 'cnt', label: 'Count', aggregate: 'count' }],
});

const CALLER = { userId: 'u_member', tenantId: 'org_a' } as ExecutionContext;

/** The service `AnalyticsServicePlugin` registers, over a `security` that lets the caller read `readable`. */
async function boot(readable: readonly string[] | 'throws', options: AnalyticsServicePluginOptions = {}) {
  const asked: string[] = [];
  const registered: Record<string, unknown> = {};
  const engine = {
    execute: async () => ({ rows: [{ cnt: 3 }] }),
    aggregate: async () => [{ cnt: 3 }],
    hasObjectMiddleware: () => false,
    getObject: (name: string) => OBJECTS[name],
    resolveEffectiveDatasource: () => undefined,
  };
  const security = {
    getReadFilter: async () => undefined,
    getReadableFields: async (object: string) => Object.keys(OBJECTS[object]?.fields ?? {}),
    getQueryableFields: async (object: string) => Object.keys(OBJECTS[object]?.fields ?? {}),
    canReadObject: async (object: string, context?: ExecutionContext) => {
      asked.push(`${object}:${context?.userId}`);
      if (readable === 'throws') throw new Error('permission store is down');
      return readable.includes(object);
    },
  };
  await new AnalyticsServicePlugin({
    queryCapabilities: () => ({ nativeSql: true, objectqlAggregate: false, inMemory: false }), ...options,
  }).init({
    getService: (name: string) => (name === 'security' ? security : name === 'data' ? engine : registered[name]),
    registerService: (name: string, service: unknown) => { registered[name] = service; },
    replaceService: (name: string, service: unknown) => { registered[name] = service; },
    logger: { info() {}, warn() {}, error() {}, debug() {} },
  } as never);
  return { service: registered.analytics as AnalyticsService, asked };
}

/** What the query door answers this caller for the same dataset: `served`, or the refusal's envelope. */
async function queried(service: AnalyticsService, target: ReturnType<typeof dataset>): Promise<unknown> {
  try {
    await service.queryDataset(target, { measures: ['cnt'] } as never, CALLER);
    return 'served';
  } catch (error) {
    const { code, status } = error as { code?: unknown; status?: unknown };
    return { code, status };
  }
}

const DENIED = { code: 'PERMISSION_DENIED', status: 403 };

describe('[#42700] isDatasetReadRefused is the query door\'s own denial', () => {
  it('true when the caller may not read the base object, asked with the caller\'s context', async () => {
    const { service, asked } = await boot([]);
    expect(await service.isDatasetReadRefused(dataset('deal'), CALLER)).toBe(true);
    expect(asked).toEqual(['deal:u_member']);
    expect(await queried(service, dataset('deal'))).toEqual(DENIED);
  });

  it('true when the caller may read the base object and not one the dataset includes', async () => {
    const { service } = await boot(['deal']);
    expect(await service.isDatasetReadRefused(dataset('deal', ['account']), CALLER)).toBe(true);
    expect(await queried(service, dataset('deal', ['account']))).toEqual(DENIED);
  });

  it('false when the caller may read every object behind it', async () => {
    const { service } = await boot(['deal', 'account']);
    for (const target of [dataset('deal'), dataset('deal', ['account'])]) {
      expect(await service.isDatasetReadRefused(target, CALLER)).toBe(false);
      expect(await queried(service, target)).toBe('served');
    }
  });
});

describe('[#42700] what is refused for everybody is not this caller\'s refusal', () => {
  it.each([
    ['an object switched off for the API', dataset('hidden')],
    ['an include that names no relationship, so the dataset does not compile', dataset('deal', ['no_such_link'])],
  ])('false for %s, though the grant is denied too', async (_name, target) => {
    const { service } = await boot([]);
    expect(await service.isDatasetReadRefused(target, CALLER)).toBe(false);
    // Refused for a caller with every grant as well, and never as a denial of theirs.
    const granted = (await boot(['hidden', 'deal', 'account'])).service;
    const answer = await queried(granted, target);
    expect(answer).not.toBe('served');
    expect(answer).not.toEqual(DENIED);
  });

  it('false for an object nothing registered, whose grant the security service denies to every caller', async () => {
    const { service } = await boot([]);
    expect(await service.isDatasetReadRefused(dataset('ghost'), CALLER)).toBe(false);
  });
});

describe('[#42700] no verdict is not a refusal', () => {
  it('false when the read gate throws (the query itself answers 503)', async () => {
    const { service } = await boot('throws');
    expect(await service.isDatasetReadRefused(dataset('deal'), CALLER)).toBe(false);
    expect(await queried(service, dataset('deal'))).toEqual({ code: 'SERVICE_UNAVAILABLE', status: 503 });
  });

  it('false on a service that carries no admission hooks', async () => {
    expect(await new AnalyticsService({}).isDatasetReadRefused(dataset('deal'), CALLER)).toBe(false);
  });

  it('a host\'s own narrowing refuses as the grant does', async () => {
    const { service } = await boot(['deal'], { narrowObjectReadAdmission: async () => false });
    expect(await service.isDatasetReadRefused(dataset('deal'), CALLER)).toBe(true);
    expect(await queried(service, dataset('deal'))).toEqual(DENIED);
  });
});
