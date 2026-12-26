// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0170 P3] The boot hands the storage answer to the rule passes before the
 * first of them runs. No shipped database answers `unit rows` yet, so the answer
 * is the test's own here, and only here.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectKernel, type PluginContext } from '@objectstack/core';
import { SharingServicePlugin } from './sharing-plugin.js';
import type { UnitRowStorage } from './unit-row-storage.js';
import { UNIT_ROWS } from './unit-row-storage.testkit.js';
import { DEAL, ORG } from './__tests__/rule-pass.testkit.js';
import { bootUnitDatabase, DATABASES, RULE, UNIT, type UnitDatabase } from './__tests__/unit-rule-pass.testkit.js';

const answer = vi.hoisted(() => ({ storage: undefined as UnitRowStorage | undefined }));
vi.mock('./unit-row-storage.js', async (original) => {
  const real = await original<typeof import('./unit-row-storage.js')>();
  return { ...real, reportUnitRowStorageAtBoot: (...args: Parameters<typeof real.reportUnitRowStorageAtBoot>) => answer.storage ?? real.reportUnitRowStorageAtBoot(...args) };
});

let t: UnitDatabase;
afterEach(async () => { await t?.close(); });

async function start(storage: UnitRowStorage | undefined, found: () => Promise<unknown> = async () => {}) {
  answer.storage = storage;
  t = await bootUnitDatabase(DATABASES[0]!, { unitRows: false });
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
  for (const event of ['kernel:ready', 'kernel:bootstrapped']) for (const handler of hooks[event] ?? []) await handler();
  return (await t.rowsOf(RULE)).map((row) => row.recipient_type);
}

describe('[ADR-0170 P3] the first pass of a boot', () => {
  it('stores a row for the unit where the storage says so', async () => {
    expect(await start(UNIT_ROWS)).toEqual(Array(5).fill('business_unit'));
  });

  it('stores a row for each person where it does not, as on every database today', async () => {
    expect(await start(undefined)).toEqual(Array(20).fill('user'));
  });

  it('removes a row for the unit whose rule is gone, and one whose rule is off', async () => {
    const row = (rule: string) => t.create('sys_record_share', {
      id: `shr_${rule}`, grant_key: rule, object_name: DEAL, record_id: 'd00000', recipient_type: 'business_unit', recipient_id: UNIT,
      access_level: 'read', source: 'rule', source_id: rule, organization_id: ORG,
    });
    expect(await start(UNIT_ROWS, async () => {
      await t.rule({ id: 'srule_off', name: 'off', active: false });
      await row('srule_gone');
      await row('srule_off');
    })).toHaveLength(5);
    expect(await t.rowsOf('srule_gone')).toEqual([]);
    expect(await t.rowsOf('srule_off')).toEqual([]);
  });
});
