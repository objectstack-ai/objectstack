// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42002, ADR-0150 D3, ADR-0168 D3.2] A set a position's difference adds with
 * no package is read with no caller, so the registry's one reading of
 * callerless uses names it (`callerless-permission-set-names.ts`), through
 * `readPositionAdjustment` (`@objectstack/core`), as `positionGrantedSets`
 * reads it.
 */

import { describe, expect, it } from 'vitest';
import { describeCallerlessPermissionSetUses } from '@objectstack/core';
import { SchemaRegistry } from './registry.js';

const APP = 'com.acme.crm';
const PAIR = 'com.acme.crm.custom';
const NAME = 'shared_helper';

function registryWith(extension: Record<string, unknown> | undefined): SchemaRegistry {
  const registry = new SchemaRegistry({ multiTenant: false });
  registry.logLevel = 'silent';
  registry.installPackage({ id: APP, name: APP, version: '1.0.0', namespace: 'crm' } as any, 'authored');
  registry.installPackage({ id: PAIR, name: PAIR, version: '1.0.0', namespace: 'crm', dependencies: { [APP]: '1.0.0' } } as any, 'authored');
  registry.registerItem('position', { name: 'sales_rep', label: 'Sales Rep', permissionSets: ['crm_reader'] } as any, 'name', APP);
  if (extension) registry.registerItem('position_extension', { name: 'sales_rep', extend: 'sales_rep', ...extension } as any, 'name', PAIR);
  return registry;
}

const usesOf = (registry: SchemaRegistry) => registry.callerlessPermissionSetUses(NAME);

describe('a set a position\'s difference adds with no package is a callerless use', () => {
  it('the added set is seen, naming the position', () => {
    const registry = registryWith({ addSets: [{ name: NAME }] });
    expect(usesOf(registry)).toEqual([{ kind: 'added-set', position: 'sales_rep' }]);
  });

  it('the refusal sentence names the position, not an anchor', () => {
    const sentence = describeCallerlessPermissionSetUses(NAME, usesOf(registryWith({ addSets: [{ name: NAME }] })));
    expect(sentence).toContain('`sales_rep` position');
    expect(sentence).not.toContain('anchor');
  });

  it.each([
    ['no difference', undefined],
    ['the difference adds it with a package', { addSets: [{ name: NAME, package: 'com.acme.hr' }] }],
    ['the first entry of the name carries a package', { addSets: [{ name: NAME, package: 'com.acme.hr' }, { name: NAME }] }],
    ['the difference adds another set', { addSets: [{ name: 'other_set' }] }],
    ['the difference does not parse', { addSets: 'not-a-list' }],
  ])('CONTROL: %s — no callerless use', (_label, extension) => {
    expect(usesOf(registryWith(extension as Record<string, unknown> | undefined))).toEqual([]);
  });

  it('CONTROL: a name the app declares stays the app\'s, whatever the difference adds', () => {
    const registry = registryWith({ addSets: [{ name: 'crm_reader' }] });
    expect(registry.callerlessPermissionSetUses('crm_reader')).toEqual([]);
  });

  it('CONTROL: the anchor reading is unchanged', () => {
    const registry = registryWith(undefined);
    registry.registerItem('position', { name: 'everyone', label: 'Everyone', permissionSets: [NAME] } as any, 'name', 'com.qa.anchors');
    expect(usesOf(registry)).toEqual([{ kind: 'anchor', anchor: 'everyone' }]);
  });
});
