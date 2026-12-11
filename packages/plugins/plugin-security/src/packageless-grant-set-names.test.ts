// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0150 D3, maintainer ruling 2026-12-11] The grants naming a permission
 * set with no package column are bound to the engine and its registry, so the
 * install and save doors keep such a name to one holder: read once at boot,
 * then kept current by the grant writes' after-hooks.
 */

import { describe, expect, it, vi } from 'vitest';
import { packagelessGrantRowsNaming } from '@objectstack/core';
import {
  bindPackagelessGrantSetNamesAtBoot,
  PACKAGELESS_GRANT_HOOK_PACKAGE,
  registerPackagelessGrantSetNameHooks,
  unregisterPackagelessGrantSetNameHooks,
} from './packageless-grant-set-names.js';

const GRANTS = 'sys_user_permission_set';

function engineWith(rows: Array<Record<string, unknown>>) {
  const hooks = new Map<string, (ctx: any) => void>();
  const registry = {};
  const engine = {
    registry,
    getObject: (name: string) => (name === GRANTS ? { name } : undefined),
    find: vi.fn(async (_object: string, options: any) => rows.slice(options.offset, options.offset + options.limit)),
    registerHook: vi.fn((event: string, handler: (ctx: any) => void) => { hooks.set(event, handler); }),
    unregisterHooksByPackage: vi.fn(),
  };
  return { engine, registry, hooks };
}

describe('the grants naming a permission set with no package are bound by name', () => {
  it('the boot read binds only the rows with no package column, readable from the engine and its registry', async () => {
    const { engine, registry } = engineWith([
      { id: 'g1', permission_set: 'crm_member', permission_set_package: null },
      { id: 'g2', permission_set: 'crm_member', permission_set_package: 'com.acme.crm' },
      { id: 'g3', permission_set: 'crm_member' },
      { id: 'g4', permission_set: '', permission_set_package: null },
    ]);
    expect(await bindPackagelessGrantSetNamesAtBoot(engine)).toBe(2);
    expect(packagelessGrantRowsNaming(engine, 'crm_member')).toEqual(['g1', 'g3']);
    expect(packagelessGrantRowsNaming(registry, 'crm_member')).toEqual(['g1', 'g3']);
  });

  it('a read that fails binds nothing and says so once', async () => {
    const { engine, registry } = engineWith([]);
    engine.find.mockRejectedValueOnce(new Error('table locked'));
    const logger = { warn: vi.fn() };
    expect(await bindPackagelessGrantSetNamesAtBoot(engine, logger)).toBeUndefined();
    expect(packagelessGrantRowsNaming(registry, 'crm_member')).toEqual([]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('the after-hooks keep it current: an insert notes, a package bound by update forgets, a delete forgets', async () => {
    const { engine, registry, hooks } = engineWith([]);
    await bindPackagelessGrantSetNamesAtBoot(engine);
    expect(registerPackagelessGrantSetNameHooks(engine)).toBe(true);
    hooks.get('afterInsert')!({ object: GRANTS, result: { id: 'g5', permission_set: 'crm_member', permission_set_package: null } });
    hooks.get('afterInsert')!({ object: GRANTS, result: { id: 'g6', permission_set: 'crm_member', permission_set_package: null } });
    expect(packagelessGrantRowsNaming(registry, 'crm_member')).toEqual(['g5', 'g6']);
    hooks.get('afterUpdate')!({ object: GRANTS, previous: { id: 'g5', permission_set: 'crm_member', permission_set_package: null }, input: { data: { permission_set_package: 'com.acme.crm' } } });
    hooks.get('afterDelete')!({ object: GRANTS, previous: { id: 'g6' } });
    expect(packagelessGrantRowsNaming(registry, 'crm_member')).toEqual([]);
    // Another object's write is not a grant.
    hooks.get('afterInsert')!({ object: 'sys_user_position', result: { id: 'p1', permission_set: 'crm_member' } });
    expect(packagelessGrantRowsNaming(registry, 'crm_member')).toEqual([]);
    unregisterPackagelessGrantSetNameHooks(engine);
    expect(engine.unregisterHooksByPackage).toHaveBeenCalledWith(PACKAGELESS_GRANT_HOOK_PACKAGE);
  });
});
