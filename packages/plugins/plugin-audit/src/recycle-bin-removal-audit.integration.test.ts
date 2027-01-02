// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Who removed a record for good, on the ledger, through the real engine, the
 * real `sys_recycle_bin` object, a real SQLite driver and the writers
 * `AuditPlugin` mounts at `kernel:ready`.
 *
 * Measured before the writer: a purge and an empty answered success and left no
 * row at all, while the delete and the restore of the same records each left
 * one. The permanent delete and the retention sweep's reap are the controls:
 * the first already has its `delete` row and must not gain a second, the second
 * is nobody's act.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import { SysRecycleBin } from '@objectstack/platform-objects/system';

import { AuditPlugin } from './audit-plugin.js';
import { singlePostureTenancy } from './__tests__/single-posture-tenancy.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const PKG = 'com.objectstack.audit.test.recycle-bin-removal';
const DEAL = 'rbr_deal';
const LINE = 'rbr_line';
/** A value only a snapshot could carry into a `purge` row. */
const SECRET = 'net price 41k';

const SYS = { context: { isSystem: true } } as const;
const DANA = { context: { userId: 'usr_dana', tenantId: DEFAULT_ORGANIZATION_ID } } as const;

const dealObject = {
  name: DEAL,
  label: 'Deal',
  fields: { name: { name: 'name', label: 'Name', type: 'text' as const } },
};
const lineObject = {
  name: LINE,
  label: 'Line',
  fields: {
    name: { name: 'name', label: 'Name', type: 'text' as const },
    deal: { name: 'deal', label: 'Deal', type: 'master_detail' as const, reference: DEAL },
  },
};

type Row = Record<string, any>;

describe('a recycle-bin removal is on the ledger, naming the person', () => {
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
    for (const o of [dealObject, lineObject, SysRecycleBin]) engine.registry.registerObject(o as any, PKG);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
  }, 120_000);

  afterAll(async () => {
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  const ledger = async (where: Row): Promise<Row[]> => (await engine.find('sys_audit_log', { where, ...SYS } as never)) as Row[];
  const purgeRows = () => ledger({ action: 'purge' });
  /** One deal with one line, deleted by Dana into the bin; answers the deal's id and its entry's. */
  const deleteDeal = async (name: string): Promise<{ id: string; entryId: string }> => {
    const deal = (await engine.insert(DEAL, { name }, DANA)) as Row;
    await engine.insert(LINE, { name: `${name} line`, deal: deal.id }, DANA);
    await engine.delete(DEAL, { where: { id: deal.id }, ...DANA });
    const page = await engine.listRecycleBin(DEAL, SYS);
    return { id: deal.id, entryId: page.entries.find((e) => e.recordId === deal.id)!.id };
  };

  it('purging one entry writes one `purge` row with the person, the record and no snapshot value', async () => {
    const { id, entryId } = await deleteDeal(SECRET);
    // Control: the delete's own row keeps the values, so SECRET is a value a copy would show.
    expect(String((await ledger({ action: 'delete', record_id: id }))[0]?.old_value)).toContain(SECRET);
    const before = await purgeRows();

    await expect(engine.purge(entryId, DANA)).resolves.toBe(true);

    const added = (await purgeRows()).filter((r) => !before.some((b) => b.id === r.id));
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      action: 'purge', user_id: 'usr_dana', actor: 'usr_dana', object_name: DEAL, record_id: id, tenant_id: DEFAULT_ORGANIZATION_ID,
    });
    expect(added[0].created_at).toBeTruthy();
    expect(JSON.parse(added[0].metadata)).toEqual({ event: 'recycle_bin.purge', entry_id: entryId, record_count: 2 });
    expect(JSON.stringify(added[0])).not.toContain(SECRET);

    // The entry is gone: purging it again removes nothing and records nothing.
    await expect(engine.purge(entryId, DANA)).resolves.toBe(false);
    expect(await purgeRows()).toHaveLength(before.length + 1);
  });

  it('emptying the bin writes one row with the person and the number removed, and no snapshot value', async () => {
    await deleteDeal(`${SECRET} a`);
    await deleteDeal(`${SECRET} b`);
    const before = await purgeRows();

    await expect(engine.empty(DEAL, DANA)).resolves.toBe(2);

    const added = (await purgeRows()).filter((r) => !before.some((b) => b.id === r.id));
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      action: 'purge', user_id: 'usr_dana', actor: 'usr_dana', object_name: DEAL, tenant_id: DEFAULT_ORGANIZATION_ID,
    });
    expect(added[0].record_id ?? null).toBeNull();
    expect(JSON.parse(added[0].metadata)).toEqual({ event: 'recycle_bin.empty', removed: 2 });
    expect(JSON.stringify(added[0])).not.toContain(SECRET);

    await expect(engine.empty(DEAL, DANA)).resolves.toBe(0);
    expect(await purgeRows()).toHaveLength(before.length + 1);
  });

  it('emptying in each of the caller\'s organizations, under `isolated`, removes and records that organization\'s own entries', async () => {
    const orgs = ['org_north', 'org_south'];
    for (const id of orgs) await engine.insert('sys_organization', { id, name: id }, SYS);
    engine.setTenancyPostureProvider(() => 'isolated');
    try {
      const memberIn = (tenantId: string) => ({ context: { userId: 'usr_dana', tenantId, accessible_org_ids: orgs } }) as const;
      for (const org of ['org_north', 'org_north', 'org_south']) {
        const deal = (await engine.insert(DEAL, { name: `${SECRET} ${org}` }, memberIn(org))) as Row;
        await engine.delete(DEAL, { where: { id: deal.id }, ...memberIn(org) });
      }
      const before = await purgeRows();

      const addedRows = async () => (await purgeRows()).filter((r) => !before.some((b) => b.id === r.id));
      const north = ['org_north', 'usr_dana', { event: 'recycle_bin.empty', removed: 2 }];
      const told = (rows: Row[]) => rows.map((r) => [r.tenant_id, r.user_id, JSON.parse(r.metadata)]).sort();

      // The other organization's entry is not removed, and nothing is recorded there.
      await expect(engine.empty(DEAL, memberIn('org_north'))).resolves.toBe(2);
      expect(told(await addedRows())).toEqual([north]);

      await expect(engine.empty(DEAL, memberIn('org_south'))).resolves.toBe(1);
      const added = await addedRows();
      expect(told(added)).toEqual([
        north,
        ['org_south', 'usr_dana', { event: 'recycle_bin.empty', removed: 1 }],
      ]);
      expect(JSON.stringify(added)).not.toContain(SECRET);
    } finally {
      engine.setTenancyPostureProvider(() => 'single');
    }
  });

  it('control: a permanent delete keeps its one `delete` row naming the person, and gains no `purge` row', async () => {
    const deal = (await engine.insert(DEAL, { name: 'skips the bin' }, DANA)) as Row;
    const before = await purgeRows();
    await engine.delete(DEAL, { where: { id: deal.id }, permanent: true, ...DANA });
    expect(await ledger({ action: 'delete', record_id: deal.id })).toMatchObject([{ user_id: 'usr_dana', object_name: DEAL }]);
    expect(await purgeRows()).toHaveLength(before.length);
  });

  it('control: the platform removing an expired entry is nobody\'s act, and writes no row', async () => {
    const { entryId } = await deleteDeal('expires');
    const before = (await ledger({})).length;
    await engine.delete('sys_recycle_bin', { where: { id: entryId }, ...SYS });
    expect((await engine.listRecycleBin(DEAL, SYS)).entries).toEqual([]);
    expect(await ledger({})).toHaveLength(before);
  });
});
