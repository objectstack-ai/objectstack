// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44290] `updateEach` writes the audit and activity rows of the single calls.
 *
 * Its claim is that an entry is the conditional update
 * `update(data, { where, multi: true })` with nothing left out. The engine's
 * half is compared in `packages/rest/src/update-each-dialects.test.ts`; this
 * file compares what the real `AuditPlugin` writes on a real engine and a real
 * SQLite driver: the same list is written once by single calls in a loop and
 * once by one `updateEach`, from the same rows, and the two ledgers must agree
 * row for row.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';

import { AuditPlugin } from './audit-plugin.js';
import { singlePostureTenancy } from './__tests__/single-posture-tenancy.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const STOCK = 'uea_stock';
const SYS = { isSystem: true } as const;
const USER = { userId: 'u_clerk', isSystem: true } as const;
type Row = Record<string, any>;
type Entry = { where: Row & { id: string }; data: Row };

const IDS = ['s1', 's2', 's3', 's4', 's5'];
const ENTRIES: Entry[] = [
  { where: { id: 's1', qty: 10 }, data: { qty: 7 } },
  { where: { id: 's2', qty: 99 }, data: { qty: 0 } }, // its condition does not hold
  { where: { id: 's3' }, data: { qty: 11, note: 'counted' } },
  { where: { id: 's4', qty: 10 }, data: { qty: 10 } }, // writes what is there: no entry for it
  { where: { id: 'gone' }, data: { qty: 1 } },
  { where: { id: 's1', qty: 7 }, data: { qty: 6 } }, // sees the first entry
  { where: { id: 's5', qty: 10 }, data: { secret: 'x' } },
];

describe('[#44290] updateEach writes the audit and activity rows of the single calls', () => {
  let kernel: ObjectKernel;
  let engine: ObjectQL;

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(singlePostureTenancy());
    await kernel.use(new AuditPlugin());
    await kernel.bootstrap();
    engine = kernel.getService<ObjectQL>('objectql');
    const driver = new SqliteWasmDriver({ filename: ':memory:' });
    await driver.connect();
    engine.registerDriver(driver, true);
    engine.registry.registerObject({
      name: STOCK, label: 'Stock',
      fields: {
        name: { name: 'name', label: 'Name', type: 'text' as const },
        qty: { name: 'qty', label: 'Quantity', type: 'number' as const },
        note: { name: 'note', label: 'Note', type: 'text' as const },
        secret: { name: 'secret', label: 'Secret', type: 'text' as const, internal: true },
      },
    } as any, 'com.objectstack.audit.test.update-each');
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
  }, 60_000);

  afterAll(async () => { await kernel?.shutdown?.(); });

  /** What `write` leaves in both ledgers, from the same five rows. Ids and times are cut, they differ by nature. */
  const ledgers = async (write: () => Promise<unknown>) => {
    await engine.delete(STOCK, { where: { id: { $ne: '' } }, multi: true, context: SYS } as never);
    for (const id of IDS) await engine.insert(STOCK, { id, name: `Stock ${id}`, qty: 10 }, { context: SYS } as never);
    for (const ledger of ['sys_audit_log', 'sys_activity']) await engine.delete(ledger, { where: { id: { $ne: '' } }, multi: true, context: SYS } as never);
    const answer = await write();
    const read = async (ledger: string, at: string) => ((await engine.find(ledger, { context: SYS } as never)) as Row[])
      .map((row) => Object.fromEntries(Object.entries(row)
        .filter(([key]) => !['id', 'created_at', 'updated_at', 'timestamp'].includes(key))
        .map(([key, value]) => [key, typeof value === 'string' ? value.replace(/\d{4}-\d\d-\d\d[T ][\d:.]+Z?/g, at) : value])))
      .sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
    return { answer, audit: await read('sys_audit_log', '(time)'), activity: await read('sys_activity', '(time)') };
  };

  for (const [who, context] of [['a system caller', SYS], ['a user', USER]] as const) {
    it(`for ${who}`, async () => {
      const alone = await ledgers(() => engine.transaction(async (tx: any) => {
        const unchanged: number[] = [];
        for (const [i, { where, data }] of ENTRIES.entries()) {
          const condition = Object.keys(where).length > 1 ? where : { id: { $in: [where.id] } };
          if ((await engine.update(STOCK, data, { where: condition, multi: true, context: tx } as never) as unknown) !== 1) unchanged.push(i);
        }
        return { changed: ENTRIES.length - unchanged.length, unchanged };
      }, context as never));
      const together = await ledgers(() => engine.updateEach(STOCK, ENTRIES as never, { context } as never));

      expect(alone.answer).toEqual({ changed: 5, unchanged: [1, 4] });
      expect(together).toEqual(alone);
      expect(alone.audit.map((row) => row.record_id).sort()).toEqual(['s1', 's1', 's3', 's5']);
      expect(alone.activity.length).toBeGreaterThan(0);
    });
  }
});
