// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 M1, D4.7; card note N6] The boot reconciles the sharing rules of
 * every object served narrower than its app declares it — the customer's
 * difference, and an unreadable difference the fold serves `private` — so a
 * declared rule's grants exist on the records that exist.
 *
 * Over the real `ObjectQL` registry (its fold is what serves the object
 * `private`); the rule service is a recorder, because what a reconcile does is
 * `SharingRuleService#evaluateAllRulesForObject`'s.
 */
import { describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { objectsServedNarrowerThanDeclared, reconcileAdjustedDefaultVisibilityAtBoot } from './adjusted-default-visibility-reconcile.js';

const BASE = 'com.example.crm';
const PAIR = 'com.example.crm.custom';

function boot(pairRows: Array<Record<string, unknown>>) {
  const engine = new ObjectQL();
  (engine.registry as unknown as { logLevel: string }).logLevel = 'silent';
  engine.registerApp({
    id: BASE, name: 'crm', version: '4.0.0', type: 'app', namespace: 'crm',
    objects: [
      { name: 'crm_opportunity', sharingModel: 'public_read_write', fields: { name: { name: 'name', type: 'text' } } },
      { name: 'crm_account', sharingModel: 'public_read_write', fields: { name: { name: 'name', type: 'text' } } },
      { name: 'crm_case', sharingModel: 'private', fields: { name: { name: 'name', type: 'text' } } },
    ],
  } as never);
  engine.registerApp({
    id: PAIR, name: 'crm_custom', version: '0.1.0', type: 'app', namespace: 'crm_custom', dependencies: { [BASE]: '^4' },
  } as never);
  for (const row of pairRows) engine.registry.registerObjectExtension(row as never, PAIR);
  return engine.registry as never;
}

describe('[ADR-0168 M1] the boot reconciles the rules of an object served narrower than declared', () => {
  it('N6: an unreadable difference served `private` is reconciled; so is a customer\'s tightening', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const registry = boot([
      { extend: 'crm_opportunity', sharingModel: 'not_a_model' },
      { extend: 'crm_account', sharingModel: 'public_read' },
      // A widening is not narrower: nothing to restore.
      { extend: 'crm_case', sharingModel: 'public_read_write' },
    ]);
    expect(objectsServedNarrowerThanDeclared(registry).sort()).toEqual(['crm_account', 'crm_opportunity']);
    const asked: string[] = [];
    const done = await reconcileAdjustedDefaultVisibilityAtBoot(registry, {
      evaluateAllRulesForObject: async (object) => { asked.push(object); return 1; },
    });
    expect(asked.sort()).toEqual(['crm_account', 'crm_opportunity']);
    expect(done.sort()).toEqual(['crm_account', 'crm_opportunity']);
    warn.mockRestore();
  });

  it('CONTROL: an object served as declared is not reconciled', async () => {
    const registry = boot([]);
    expect(objectsServedNarrowerThanDeclared(registry)).toEqual([]);
  });

  it('one object\'s failure is named and the others still run', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const registry = boot([
      { extend: 'crm_opportunity', sharingModel: 'private' },
      { extend: 'crm_account', sharingModel: 'private' },
    ]);
    const logged: string[] = [];
    const done = await reconcileAdjustedDefaultVisibilityAtBoot(registry, {
      evaluateAllRulesForObject: async (object) => { if (object === 'crm_account') throw new Error('driver down'); return 1; },
    }, { warn: (m) => { logged.push(m); } });
    expect(done).toEqual(['crm_opportunity']);
    expect(logged.some((m) => m.includes("'crm_account'"))).toBe(true);
    warn.mockRestore();
  });
});
