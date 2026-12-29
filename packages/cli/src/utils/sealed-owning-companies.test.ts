// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What `os migrate owning-companies` tells its walk of each sealed record
 * (`./sealed-owning-companies.ts`), also of one another session wrote or
 * deleted meanwhile. The walk and the boots are stood in for; the whole path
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
import { assertEngineUpdateDispatch, type OwningCompanyBackfillReport } from '@objectstack/objectql';
import { OwnBoot } from './sealed-object-run.js';
import { fillWithSealedRecords, sameReachAs } from './sealed-owning-companies.js';

type Row = Record<string, unknown>;

let stored: Row[] = [];

vi.mock('./sealed-row-rewrite.js', async (original) => ({
  ...(await original<typeof import('./sealed-row-rewrite.js')>()),
  bootForSealedObjects: async (_options: unknown, walk: (stack: unknown, engine: unknown, amender: unknown) => Promise<unknown>) => {
    const { stack, engine } = deployment();
    const amender = {
      isSealed: (name: string) => name === 'app_log',
      // `moved` is not the row its amendment names once it is written.
      decide: async (_object: string, id: string) => (id === 'clear' || (id === 'moved' && stored.some((row) => row.id === id && row.owning_company_id !== null))
        ? { kind: 'refused', reason: 'sealed in clear' } : { kind: 'none' }),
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

describe('fillWithSealedRecords', () => {
  it('writes each sealed record in the walk\'s own turn, and tells the walk what became of it', async () => {
    const ids = ['ok', 'clear', 'filled', 'gone', 'raced'];
    stored = ids.filter((id) => id !== 'gone').map((id) => ({ id, owning_company_id: id === 'filled' ? 'theirs' : null }));
    const own = new OwnBoot();
    await own.start(async () => deployment().stack as never);
    const became: Row = {};
    const report = await fillWithSealedRecords({
      command: 'os migrate owning-companies', own, candidates: ['app_log', 'app_late'], apply: true, sealerStopped: true, jsonOutput: true, databaseUrl: undefined, warn: () => {},
      async fill({ apply }, handOver) {
        expect(handOver!.holds('app_log')).toBe(true);
        const write = (object: string, recordId: string) => handOver!.write({ object, recordId, companyId: 'south', organizationId: 'org' })
          .catch((error: Error & { code?: string }) => error.code ?? error.message);
        for (const id of ids) became[id] = await write('app_log', id);
        // The first pass found nothing in this object, so nothing is ready for it.
        if (apply) became.late = await write('app_late', 'ok');
        return { applied: apply } as OwningCompanyBackfillReport;
      },
    });
    expect(became).toEqual({
      ok: 'written', clear: 'left', filled: 'changedMeanwhile', gone: 'changedMeanwhile', raced: 'CONCURRENT_UPDATE', late: expect.stringContaining('re-run'),
    });
    expect(report).toMatchObject({
      applied: true, sealed: { refused: [{ object: 'app_log', recordId: 'clear', fields: ['owning_company_id'], error: 'sealed in clear' }] },
    });
    expect(stored.map(({ owning_company_id }) => owning_company_id)).toEqual(['south', null, 'theirs', null]);
  });

  it('a record that is not as its amendment names it after its write ends the walk', async () => {
    stored = ['moved', 'next'].map((id) => ({ id, owning_company_id: null }));
    const own = new OwnBoot();
    await own.start(async () => deployment().stack as never);
    const asked: string[] = [];
    await expect(fillWithSealedRecords({
      command: 'os migrate owning-companies', own, candidates: ['app_log'], apply: true, sealerStopped: true, jsonOutput: true, databaseUrl: undefined, warn: () => {},
      async fill({ apply }, handOver) {
        for (const recordId of ['moved', 'next']) {
          if (apply) asked.push(recordId);
          await handOver!.write({ object: 'app_log', recordId, companyId: 'south', organizationId: 'org' }).catch((error) => {
            if (handOver!.ends!(error)) throw error;
          });
        }
        return { applied: apply } as OwningCompanyBackfillReport;
      },
    })).rejects.toThrow('Stopped at sealed row app_log moved');
    expect(asked).toEqual(['moved']);
    expect(stored[1]).toEqual({ id: 'next', owning_company_id: null });
  });
});

describe('sameReachAs', () => {
  /** An installed app with one object bound to its datasource by name, and one kept there by its `defaultDatasource`. */
  const kernel = (connected: boolean) => {
    const services: Record<string, unknown> = {
      objectql: {
        registry: {
          getObjectOwner: (name: string) => ({ packageId: name.startsWith('inst_') ? 'com.example.inst' : 'com.example.host' }),
          getPackage: (id: string) => ({ source: id === 'com.example.inst' ? 'marketplace' : 'artifact', manifest: { defaultDatasource: 'inst_store' } }),
        },
        resolveEffectiveDatasource: (name: string) => (name === 'inst_bound' ? 'inst_store' : undefined),
        getDriverForObject: (name: string) => (name === 'inst_bound' && !connected ? undefined : {}),
      },
      'datasource-connection': { getConnectionState: () => ({ availability: connected ? 'available' : 'unavailable' }) },
    };
    return { getService: (name: string) => services[name] };
  };
  const objects = ['host_order', 'inst_bound', 'inst_default'];

  it('refuses a boot that lost a datasource, and names the object, the app and the datasource', () => {
    const refuseIfLost = sameReachAs(kernel(true), objects);
    expect(() => refuseIfLost(kernel(true))).not.toThrow();
    for (const object of ['inst_bound', 'inst_default']) {
      expect(() => refuseIfLost(kernel(false))).toThrow(`${object} of the installed app com.example.inst, kept in the datasource 'inst_store'`);
    }
    expect(() => refuseIfLost(kernel(false))).not.toThrow('host_order');
  });

  it('goes on where the first boot did not reach it either', () => {
    expect(() => sameReachAs(kernel(false), objects)(kernel(false))).not.toThrow();
  });
});
