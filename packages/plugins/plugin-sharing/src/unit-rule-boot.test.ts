// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0170 P3] The boot decides the storage before the first rule hook is bound,
 * so neither a record its seeds write nor its first pass stores rows the other way.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectKernel, type PluginContext } from '@objectstack/core';
import { SharingServicePlugin } from './sharing-plugin.js';
import { storingPersonRows } from './unit-row-storage.testkit.js';
import { DEAL, ORG } from './__tests__/rule-pass.testkit.js';
import { bootUnitDatabase, DATABASES, RULE, UNIT, type UnitDatabase } from './__tests__/unit-rule-pass.testkit.js';

let t: UnitDatabase;
afterEach(async () => { await t?.close(); });

async function start({ found = async () => {}, seeds = async () => {}, unitRows = true }: { found?: () => Promise<unknown>; seeds?: () => Promise<unknown>; unitRows?: boolean } = {}) {
  t = await bootUnitDatabase(DATABASES[0]!, { unitRows: false, recordHooks: true });
  if (!unitRows) storingPersonRows(t.one.driver);
  await t.unit(4);
  await t.deals(5);
  await t.rule();
  await found();
  const kernel = new ObjectKernel({ skipSystemValidation: true, gracefulShutdown: false } as never);
  const hooks: Record<string, Array<() => Promise<void> | void>> = {};
  await new SharingServicePlugin({ registerShareLinkRoutes: false }).start({
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    hook: (event: string, handler: () => Promise<void> | void) => { (hooks[event] ??= []).push(handler); },
    getService: <T>(name: string): T => (name === 'objectql' ? (t.one.ql as unknown as T) : kernel.getService<T>(name)),
    registerService: vi.fn(),
    getKernel: () => kernel,
  } as unknown as PluginContext);
  for (const handler of hooks['kernel:ready'] ?? []) await handler();
  await seeds();
  for (const handler of hooks['kernel:bootstrapped'] ?? []) await handler();
  return (await t.rowsOf(RULE)).map((row) => row.recipient_type);
}

describe('[ADR-0170 P3] the first pass of a boot', () => {
  it('stores a row for the unit where the storage says so', async () => {
    expect(await start()).toEqual(Array(5).fill('business_unit'));
  });

  it('stores a row for each person where it does not', async () => {
    expect(await start({ unitRows: false })).toEqual(Array(20).fill('user'));
  });

  it('a record a seed writes between the two stores the row for the unit', async () => {
    let stored: unknown;
    await start({ seeds: async () => {
      await t.one.ql.insert(DEAL, { id: 'seeded', stage: 'open', owner_id: 'u_owner', organization_id: ORG }, { context: { isSystem: true } } as never);
      stored = (await t.rowsOf(RULE)).filter((row) => row.record_id === 'seeded').map((row) => row.recipient_type);
    } });
    expect(stored).toEqual(['business_unit']);
  });

  it('removes a row for the unit whose rule is gone, and one whose rule is off', async () => {
    const row = (rule: string) => t.create('sys_record_share', {
      id: `shr_${rule}`, grant_key: rule, object_name: DEAL, record_id: 'd00000', recipient_type: 'business_unit', recipient_id: UNIT,
      access_level: 'read', source: 'rule', source_id: rule, organization_id: ORG,
    });
    expect(await start({ found: async () => {
      await t.rule({ id: 'srule_off', name: 'off', active: false });
      await row('srule_gone');
      await row('srule_off');
    } })).toHaveLength(5);
    expect(await t.rowsOf('srule_gone')).toEqual([]);
    expect(await t.rowsOf('srule_off')).toEqual([]);
  });
});
