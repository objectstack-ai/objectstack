// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46525] What one inbound request holds of the rows a write verdict judges,
 * and what ends it: on a REAL engine (ObjectQL + SqlDriver over in-memory
 * SQLite), each held read is compared with the row a fresh one gives.
 *
 * The verdicts themselves, with the real security service:
 * `plugin-security/src/held-write-verdict-rows-46525.test.ts`. The queues and
 * the units of a person: `ownership-queue-held-46524.test.ts`, `caller-units.test.ts`.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectKernel, moveRecordsToCompany, withRequestGrantRows, type MoveCompanyEngine, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysRecycleBin } from '@objectstack/platform-objects/system';
import { SysBusinessUnit, SysOrganization } from '@objectstack/platform-objects/identity';
import { heldReads, watchHeldReads } from './held-request-reads.js';
import { SharingServicePlugin } from './sharing-plugin.js';

const SYS = { context: { isSystem: true } } as const;
const CALLER = { userId: 'ann', tenantId: 'org', positions: [], permissions: [], isSystem: true } as never;
const DEAL = 'hr_deal';
const DETAIL = 'hr_detail';
const text = (name: string) => ({ name, type: 'text' });
const OWNER = ['id', 'owner_id'];
const WIDER = ['id', 'owner_id', 'queue', 'created_by'];
const COMPANY = ['id', 'owning_company_id'];

let ql: ObjectQL;
let reads: string[];

beforeAll(async () => {
  ql = new ObjectQL();
  ql.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as never, true);
  await ql.init();
  ql.registerApp({
    id: 'com.objectstack.qa.held-request-reads', name: 'held request reads', version: '1.0.0', type: 'plugin', scope: 'system',
    objects: [
      SysOrganization, SysBusinessUnit, SysRecycleBin,
      { name: DEAL, label: 'Deal', fields: { name: text('name'), created_by: text('created_by') } },
      { name: DETAIL, label: 'Detail', sharingModel: 'controlled_by_parent', fields: { name: text('name'), deal: { name: 'deal', type: 'master_detail', reference: DEAL, required: true } } },
      { name: 'hr_other', label: 'Other', fields: { name: text('name') } },
    ],
  } as never);
  await ql.syncSchemas();
  watchHeldReads(ql as never);
  await ql.insert('sys_organization', { id: 'org', name: 'Org', slug: 'org' }, SYS as never);
  await ql.insert('sys_business_unit', ['east', 'south'].map((id) => ({ id, name: id, kind: 'company', active: true, organization_id: 'org' })), SYS as never);
  const find = ql.find.bind(ql);
  (ql as any).find = (object: string, query: any) => {
    if (query?.context?.asks === 'verdict') reads.push(object);
    return find(object, query);
  };
});
afterAll(async () => { await ql.destroy(); });
afterEach(() => { vi.restoreAllMocks(); });

beforeEach(async () => {
  reads = [];
  for (const object of [DETAIL, DEAL, 'hr_other']) await ql.delete(object, { where: { id: { $ne: '' } }, multi: true, ...SYS } as never);
  await ql.insert(DEAL, { id: 'd1', name: 'Deal', owner_id: 'ann', organization_id: 'org', owning_company_id: 'east' }, SYS as never);
  await ql.insert(DETAIL, { id: 'x1', name: 'Detail', deal: 'd1', organization_id: 'org', owning_company_id: 'east' }, SYS as never);
  await ql.insert('hr_other', { id: 'o1', name: 'Other', organization_id: 'org' }, SYS as never);
});

const ask = async (fields: string[] = OWNER, object = DEAL, id = 'd1', kind: 'writeVerdict' | 'membership' = 'writeVerdict') =>
  (await heldReads(ql as never as { find(object: string, query?: any): Promise<any[]> }, kind)
    .find(object, { where: { id }, fields, limit: 1, context: { isSystem: true, asks: 'verdict' } }))[0];
const update = (object: string, id: string, data: Record<string, unknown>) => ql.update(object, data, { where: { id }, ...SYS } as never);

describe('[#46525] the rows of a write verdict in one request', () => {
  it('answer only for the columns they were read with', async () => {
    await withRequestGrantRows(async () => {
      for (let i = 0; i < 2; i++) {
        expect(Object.keys(await ask(OWNER)).sort()).toEqual([...OWNER].sort());
        expect(await ask(WIDER)).toMatchObject({ owner_id: 'ann', queue: null });
        expect(await ask(COMPANY)).toEqual({ id: 'd1', owning_company_id: 'east' });
      }
    });
    expect(reads).toEqual([DEAL, DEAL, DEAL]);
  });

  it('are handed out as copies: what a caller does to one stays its own', async () => {
    await withRequestGrantRows(async () => {
      for (let i = 0; i < 3; i++) {
        const row = await ask();
        expect(row.owner_id).toBe('ann');
        row.owner_id = 'changed by the caller';
      }
    });
    expect(reads).toEqual([DEAL]);
  });

  it('never answer a question of the other kind, and hold no object it does not read', async () => {
    await withRequestGrantRows(async () => {
      for (let i = 0; i < 2; i++) await ask(OWNER, DEAL, 'd1', 'membership');
      expect(reads).toEqual([DEAL, DEAL]);
      for (const kind of ['writeVerdict', 'membership', 'writeVerdict', 'membership'] as const) await ask(['id', 'name'], 'sys_business_unit', 'east', kind);
      expect(reads.slice(2)).toEqual(['sys_business_unit', 'sys_business_unit']);
    });
  });

  it.each([
    ['a new owner', { owner_id: 'bob' }],
    ['a queue in place of the owner', { owner_id: null, queue: 'q1' }],
  ])('%s ends them', async (_what, change) => {
    await withRequestGrantRows(async () => {
      await ask(WIDER);
      await update(DEAL, 'd1', change);
      expect(await ask(WIDER)).toMatchObject(change);
    });
  });

  it('a move to another company ends those of the record, and those of the details it takes along', async () => {
    await withRequestGrantRows(async () => {
      expect([await ask(COMPANY), await ask(COMPANY, DETAIL, 'x1')]).toEqual([{ id: 'd1', owning_company_id: 'east' }, { id: 'x1', owning_company_id: 'east' }]);
      const report = await moveRecordsToCompany(ql as unknown as MoveCompanyEngine, DEAL, ['d1'], 'south', CALLER, { details: [DETAIL] });
      expect(report).toMatchObject({ updated: 1, failures: [], details: [{ object: DETAIL, updated: 1 }] });
      expect([await ask(COMPANY), await ask(COMPANY, DETAIL, 'x1')]).toEqual([{ id: 'd1', owning_company_id: 'south' }, { id: 'x1', owning_company_id: 'south' }]);
    });
  });

  it('a delete of the master ends those of the details it takes along', async () => {
    await withRequestGrantRows(async () => {
      expect(await ask(OWNER.slice(0, 1), DETAIL, 'x1')).toEqual({ id: 'x1' });
      await ql.delete(DEAL, { where: { id: 'd1' }, ...SYS } as never);
      expect(await ask(OWNER.slice(0, 1), DETAIL, 'x1')).toBeUndefined();
    });
  });

  it('a restore ends those of the details it brings back, "no such row" included', async () => {
    await withRequestGrantRows(async () => {
      await ql.delete(DEAL, { where: { id: 'd1' }, ...SYS } as never);
      expect([await ask(COMPANY), await ask(COMPANY, DETAIL, 'x1')]).toEqual([undefined, undefined]);
      const [entry] = await ql.find('sys_recycle_bin', { where: {}, ...SYS } as never) as Array<{ id: string }>;
      expect(await ql.restore(entry.id, SYS as never)).toBeTruthy();
      expect([await ask(COMPANY), await ask(COMPANY, DETAIL, 'x1')]).toEqual([{ id: 'd1', owning_company_id: 'east' }, { id: 'x1', owning_company_id: 'east' }]);
    });
  });

  it('a delete of any object ends them: it can reach rows of others', async () => {
    await withRequestGrantRows(async () => {
      await ask();
      await ql.delete('hr_other', { where: { id: 'o1' }, ...SYS } as never);
      await ask();
    });
    expect(reads).toEqual([DEAL, DEAL]);
  });

  it('an insert or an update of another object leaves them: that is the saving', async () => {
    await withRequestGrantRows(async () => {
      await ask();
      await ql.insert(DETAIL, { name: 'more', deal: 'd1', organization_id: 'org' }, SYS as never);
      await update('hr_other', 'o1', { name: 'renamed' });
      expect(await ask()).toMatchObject({ owner_id: 'ann' });
    });
    expect(reads).toEqual([DEAL]);
  });

  it('while a write of the object is under way they are neither served nor held', async () => {
    let during: unknown[] = [];
    const watch = { armed: false };
    ql.registerHook('beforeUpdate', async () => { if (watch.armed) during = [await ask(), await ask()]; }, { object: DEAL } as never);
    await withRequestGrantRows(async () => {
      await ask();
      watch.armed = true;
      await update(DEAL, 'd1', { owner_id: 'bob' });
      watch.armed = false;
      expect(during).toHaveLength(2);
      expect(reads).toEqual([DEAL, DEAL, DEAL]);
      expect(await ask()).toMatchObject({ owner_id: 'bob' });
    });
  });

  it('those read inside a transaction do not outlive its rollback', async () => {
    await withRequestGrantRows(async () => {
      await ask();
      await expect(ql.transaction(async () => {
        await update(DEAL, 'd1', { owner_id: 'bob' });
        expect(await ask()).toMatchObject({ owner_id: 'bob' });
        throw new Error('undo');
      }, SYS.context as never)).rejects.toThrow('undo');
      expect(await ask()).toMatchObject({ owner_id: 'ann' });
    });
  });

  it('outside a request, and in the next one, every question is a read', async () => {
    await ask();
    await ask();
    await withRequestGrantRows(() => ask());
    await withRequestGrantRows(() => ask());
    expect(reads).toHaveLength(4);
  });

  // Last in this file: what they leave behind on the engine is 30 seconds in which nothing is held.
  let minutes = 0;
  it.each([
    ['context', (transaction: unknown) => ({ context: { isSystem: true, transaction } })],
    ['options', (transaction: unknown) => ({ ...SYS, transaction })],
  ])('after a write in a transaction this engine did not open (named in its %s), nothing is held for 30 seconds', async (_where, named) => {
    const driver = (ql as any).getDriver(DEAL);
    // Each case starts after the 30 seconds of the one before.
    const now = performance.now.bind(performance);
    let ahead = (minutes += 1) * 60_000;
    vi.spyOn(performance, 'now').mockImplementation(() => now() + ahead);
    await withRequestGrantRows(async () => {
      await ask();
      await ask();
      expect(reads, 'held before the write').toHaveLength(1);
      const transaction = await driver.beginTransaction();
      try {
        await ql.update(DEAL, { owner_id: 'bob' }, { where: { id: 'd1' }, ...named(transaction) } as never);
      } finally {
        await driver.commit(transaction);
      }
      reads = [];
      expect([await ask(), await ask()]).toMatchObject([{ owner_id: 'bob' }, { owner_id: 'bob' }]);
      expect(reads).toHaveLength(2);
      ahead += 30_001;
      await ask();
      await ask();
      expect(reads).toHaveLength(3);
    });
  });
});

describe('[#46525] the watch on writes', () => {
  it.each(['membership', 'writeVerdict'] as const)('is in place before the first request (%s rows)', async (kind) => {
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as never);
    await kernel.use({
      name: 'test.driver.sqlite', type: 'standard', version: '1.0.0',
      async init(ctx: PluginContext) {
        ctx.registerService('driver.default', new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }));
      },
    });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
    await kernel.bootstrap();
    try {
      const engine = kernel.getService<ObjectQL>('objectql');
      await engine.insert('sys_queue', { id: 'q1', name: 'q_one', label: 'Before', organization_id: 'org' }, SYS as never);
      let started!: () => void;
      const writing = new Promise<void>((resolve) => { started = resolve; });
      let release!: () => void;
      const mayWrite = new Promise<void>((resolve) => { release = resolve; });
      engine.registerMiddleware(async (ctx: any, next: () => Promise<void>) => {
        if (ctx.operation === 'update' && ctx.object === 'sys_queue') { started(); await mayWrite; }
        return next();
      });
      const write = engine.update('sys_queue', { label: 'After' }, { where: { id: 'q1' }, ...SYS } as never);
      await writing;
      const label = async () => (await heldReads(engine as never as { find(object: string, query?: any): Promise<any[]> }, kind)
        .find('sys_queue', { where: { id: 'q1' }, fields: ['id', 'label'], ...SYS }))[0].label;
      // The first question of all is asked by an earlier request, with the write under way.
      expect(await withRequestGrantRows(label)).toBe('Before');
      await withRequestGrantRows(async () => {
        expect(await label()).toBe('Before');
        release();
        await write;
        expect(await label()).toBe('After');
        const find = vi.spyOn(engine, 'find');
        expect(await label()).toBe('After');
        expect(find, 'and held from there on').not.toHaveBeenCalled();
      });
    } finally {
      await kernel.shutdown();
    }
  });
});
