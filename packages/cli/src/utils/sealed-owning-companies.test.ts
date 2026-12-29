// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the two halves of `os migrate owning-companies` report together
 * (`./sealed-owning-companies.ts`), and what another session does to a sealed
 * record between them. The walk and the boots are stood in for; the whole path
 * is pinned over the real command in `owning-companies-sealed.integration.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
// Paid at collection, not inside a clocked case (`check:test-source-alias`).
import '@objectstack/cloud-connection';
import '@objectstack/driver-sql';
import '@objectstack/driver-turso';
import '@objectstack/metadata';
import '@objectstack/metadata-protocol';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-hono-server';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/service-automation';
import '@objectstack/service-datasource';
import '@objectstack/service-settings';
import '@objectstack/service-storage';
import '@objectstack/spec/migrations';
import { assertEngineUpdateDispatch, type OwningCompanyBackfillObject, type OwningCompanyBackfillReport } from '@objectstack/objectql';
import { OwnBoot } from './sealed-object-run.js';
import { fillWithSealedRecords, joinSealed } from './sealed-owning-companies.js';

type Row = Record<string, unknown>;

let stored: Row[] = [];

vi.mock('./sealed-row-rewrite.js', async (original) => ({
  ...(await original<typeof import('./sealed-row-rewrite.js')>()),
  bootForSealedObjects: async (_options: unknown, walk: (stack: unknown, engine: unknown, amender: unknown) => Promise<unknown>) => {
    const { stack, engine } = deployment();
    const amender = {
      isSealed: (name: string) => name === 'app_log',
      decide: async (_object: string, id: string) => (id === 'clear' ? { kind: 'refused', reason: 'sealed in clear' } : { kind: 'none' }),
      write: async () => {},
    };
    return { result: await walk(stack, engine, amender), signing: { signer: 'local' }, lostLock: null, refusedLine: () => 'not amended.' };
  },
}));

function deployment() {
  const middlewares: Array<(context: any, next: () => Promise<void>) => Promise<void>> = [];
  const find = async (_object: string, query: { where?: Row; limit?: number } = {}): Promise<Row[]> => {
    const rows = stored.filter((row) => Object.entries(query.where ?? {}).every(([name, value]) => {
      if (name.startsWith('$')) throw new Error(`engine double: ${name} is not implemented`);
      return row[name] === value;
    }));
    return (typeof query.limit === 'number' ? rows.slice(0, query.limit) : rows).map((row) => ({ ...row }));
  };
  const engine = {
    getObject: () => ({ fields: {}, lifecycle: { seal: {} } }),
    getDriverForObject: () => ({ find }),
    registerMiddleware: (fn: (typeof middlewares)[number]) => { middlewares.push(fn); },
    async update(object: string, data: Row, options?: Row) {
      assertEngineUpdateDispatch(data, options);
      const context: any = { object, operation: 'update', data };
      const settle = async (): Promise<void> => {
        const row = stored.find(({ id }) => id === data.id)!;
        await context.postHookWriteImageCheck?.evaluate([{ ...row, ...data }]);
        if (row.id === 'raced') throw Object.assign(new Error('changed'), { code: 'CONCURRENT_UPDATE' });
        Object.assign(row, data);
      };
      await middlewares.reduceRight<() => Promise<void>>((next, fn) => () => fn(context, next), settle)();
    },
  };
  return { engine, stack: { kernel: { getService: () => engine }, shutdown: async () => {} } };
}

const tally = (object: string, over: Partial<OwningCompanyBackfillObject> = {}): OwningCompanyBackfillObject => ({
  object, empty: 1, decided: 1, companies: [], undecided: 0, sampleUndecidedIds: [], duplicates: 0, written: 0, changedMeanwhile: 0, failed: 0, ...over,
});
const reportOf = (applied: boolean, objects: OwningCompanyBackfillObject[], over: Partial<OwningCompanyBackfillReport> = {}): OwningCompanyBackfillReport => ({
  applied, notes: [], organizations: [{ organizationId: 'org', companies: 1, objects }],
  empty: 0, decided: 0, undecided: 0, written: 0, changedMeanwhile: 0, duplicates: [], failures: [], ...over,
});

describe('fillWithSealedRecords', () => {
  it('tells what became of each sealed record, and names one that appeared after they were written', async () => {
    const ids = ['ok', 'clear', 'filled', 'gone', 'raced'];
    stored = ids.filter((id) => id !== 'gone').map((id) => ({ id, owning_company_id: id === 'filled' ? 'theirs' : null }));
    const own = new OwnBoot();
    await own.start(async () => deployment().stack as never);
    const report = await fillWithSealedRecords({
      command: 'os migrate owning-companies', own, candidates: ['app_log'], apply: true, sealerStopped: true, jsonOutput: true, databaseUrl: undefined, warn: () => {},
      async fill({ apply }, handOver) {
        for (const recordId of apply ? ['clear', 'new'] : ids) handOver?.take({ object: 'app_log', recordId, companyId: 'south', organizationId: 'org' });
        return reportOf(apply, [tally('app_log', { empty: 5, decided: 5 })]);
      },
    });
    expect(report).toMatchObject({
      applied: true, empty: 5, decided: 5, written: 1, changedMeanwhile: 3,
      failures: [{ object: 'app_log', recordId: 'new', error: expect.stringContaining('re-run') }],
      sealed: { refused: [{ object: 'app_log', recordId: 'clear', fields: ['owning_company_id'], error: 'sealed in clear' }] },
    });
    expect(stored.map(({ owning_company_id }) => owning_company_id)).toEqual(['south', null, 'theirs', null]);
  });
});

describe('joinSealed', () => {
  it('takes the sealed objects as they were decided and the others as they were filled, in the first order', () => {
    const duplicate = (object: string) => ({ object, recordId: 'd', companyId: 'south', companyName: null });
    const joined = joinSealed(
      reportOf(false, [tally('a'), tally('log', { empty: 3, decided: 2, undecided: 1 }), tally('z')], { duplicates: [duplicate('a'), duplicate('log')] }),
      reportOf(true, [tally('a', { written: 1 }), tally('log'), tally('z', { failed: 1 })], {
        duplicates: [duplicate('a'), duplicate('log')], failures: [{ object: 'z', recordId: 'r', error: 'no' }],
      }),
      new Set(['log']),
      [{ object: 'log', recordId: 's', error: 'rule' }],
      () => ({ written: 1, changedMeanwhile: 0, failed: 1 }),
    );
    expect(joined.organizations[0]!.objects.map((o) => [o.object, o.empty, o.written, o.failed])).toEqual([['a', 1, 1, 0], ['log', 3, 1, 1], ['z', 1, 0, 1]]);
    expect(joined).toMatchObject({ applied: true, empty: 5, decided: 4, undecided: 1, written: 2 });
    expect(joined.duplicates.map(({ object }) => object)).toEqual(['log', 'a']);
    expect(joined.failures.map(({ object }) => object)).toEqual(['log', 'z']);
  });
});
