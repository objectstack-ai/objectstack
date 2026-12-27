// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44389] The audit ledger holds one row for one change. The writer runs on the
 * engine's `after*` hooks, which a conditional `multi: true` write dispatched
 * for every row it had READ: a caller that lost a row to another writer still
 * recorded the change it never made. Real engine, real SQLite driver, the real
 * plugin; the other writer acts between the engine's read and its statement.
 */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import { AuditPlugin } from './audit-plugin.js';
import { singlePostureTenancy } from './__tests__/single-posture-tenancy.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const ITEM = 'acw_item';
const SYS = { isSystem: true } as const;

let kernel: ObjectKernel;
let engine: ObjectQL;
let driver: SqliteWasmDriver;
let between: (() => Promise<unknown>) | undefined;

beforeAll(async () => {
  kernel = new ObjectKernel({ logger: { level: 'silent' } });
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(singlePostureTenancy());
  await kernel.use(new AuditPlugin());
  await kernel.bootstrap();
  engine = kernel.getService<ObjectQL>('objectql');
  driver = new SqliteWasmDriver({ filename: ':memory:' });
  await driver.connect();
  engine.registerDriver(driver, true);
  engine.registry.registerObject({
    name: ITEM, label: 'Item',
    fields: { name: { name: 'name', label: 'Name', type: 'text' }, state: { name: 'state', label: 'State', type: 'text' } },
  } as never, 'com.objectstack.audit.test.conditional-write');
  await engine.syncSchemas();
  await installDefaultOrganization(engine);
  const pause = async () => { const run = between; between = undefined; await run?.(); };
  engine.registerHook('beforeUpdate', pause, { object: ITEM });
  engine.registerHook('beforeDelete', pause, { object: ITEM });
});
afterAll(async () => { await kernel.shutdown(); });

it.each([
  ['update', 1], ['update', 3], ['delete', 1], ['delete', 3],
] as const)('%s of %i open row(s), one lost: no audit row for the lost one, one for each other', async (verb, count) => {
  const ids: string[] = [];
  for (let i = 0; i < count; i++) ids.push((await engine.insert(ITEM, { name: `n${i}`, state: 'open' }, { context: SYS })).id);
  between = () => driver.updateMany(ITEM, { object: ITEM, where: { id: ids[0] } } as never, { state: 'taken' });

  const where = { id: { $in: ids }, state: 'open' };
  const written = verb === 'update'
    ? await engine.update(ITEM, { state: 'done' }, { where, multi: true, context: SYS })
    : await engine.delete(ITEM, { where, multi: true, context: SYS });

  expect(written).toBe(count - 1);
  const rows = await engine.find('sys_audit_log', { where: { object_name: ITEM, action: verb }, context: SYS } as never) as Array<{ record_id: string }>;
  expect(rows.map((r) => r.record_id).filter((id) => ids.includes(id)).sort()).toEqual(ids.slice(1).sort());
});
