// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * No business unit takes the id a `unique: 'company'` key folds an empty
 * company to (ADR-0120, the note of 2026-12-27 under D1). On a real engine
 * carrying the shipped `SysBusinessUnit`, with the guard bound by the plugin.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { NO_COMPANY, SqlDriver } from '@objectstack/driver-sql';
import { ObjectQL } from '@objectstack/objectql';
import { SysBusinessUnit, SysOrganization } from '@objectstack/platform-objects/identity';
import { resolveThrownHttpError } from '@objectstack/types';
import { bindBusinessUnitReservedIdGuard } from './business-unit-reserved-id-guard.js';

const SYS = { isSystem: true, userId: 'usr_admin' } as any;
const BU = 'sys_business_unit';
const unit = (id?: string) => ({ ...(id === undefined ? {} : { id }), name: 'Unit', kind: 'company', organization_id: 'org_qa' });

const open: ObjectQL[] = [];
afterEach(async () => {
  while (open.length) await open.pop()!.destroy();
});

async function boot(): Promise<ObjectQL> {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  await driver.connect();
  const engine = new ObjectQL();
  open.push(engine);
  engine.registerDriver(driver as never, true);
  await engine.init();
  for (const def of [SysOrganization, SysBusinessUnit]) engine.registry.registerObject(def as never, 'platform-objects', 'sys');
  await engine.syncSchemas();
  await engine.insert('sys_organization', { id: 'org_qa', name: 'QA Org', slug: 'qa-org' }, { context: SYS });
  bindBusinessUnitReservedIdGuard(engine as never);
  return engine;
}

describe('the reserved id of a business unit', () => {
  it.each([[NO_COMPANY], ['__NONE__'], ['__none__ ']])('refuses the create of %j, a system write too, and stores nothing', async (id) => {
    const engine = await boot();
    const refused = await engine.insert(BU, unit(id), { context: SYS }).then(() => undefined, (err: any) => err);
    expect(refused?.code).toBe('VALIDATION_FAILED');
    expect(refused?.fields).toEqual([expect.objectContaining({ field: 'id', code: 'invalid_value' })]);
    expect(resolveThrownHttpError(refused).status).toBe(400);
    expect(await engine.find(BU, { where: {}, context: SYS })).toEqual([]);
  });

  it('refuses it in a batch insert, before any row is written', async () => {
    const engine = await boot();
    await expect(engine.insert(BU, [unit('bu_a'), unit(NO_COMPANY)] as any, { context: SYS })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await engine.find(BU, { where: {}, context: SYS })).toEqual([]);
  });

  it('lets every other id through, and a create without one', async () => {
    const engine = await boot();
    for (const id of ['bu_a', 'none', '__none', undefined]) await engine.insert(BU, unit(id), { context: SYS });
    expect(await engine.find(BU, { where: {}, context: SYS })).toHaveLength(4);
  });
});
