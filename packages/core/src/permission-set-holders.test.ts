// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { describeCallerlessPermissionSetUses, packagelessRowOwner, packagelessRowStandsAgainst } from './permission-set-holders.js';

describe('[#42002] describeCallerlessPermissionSetUses — a set a position\'s difference adds with no package', () => {
  it('names the position, and does not call it an anchor', () => {
    const sentence = describeCallerlessPermissionSetUses('shared_helper', [{ kind: 'added-set', position: 'sales_rep' }]);
    expect(sentence.startsWith('The permission set "shared_helper" is read with no package')).toBe(true);
    expect(sentence).toContain('`sales_rep` position adds it with no package');
    expect(sentence).not.toContain('anchor');
  });

  it('names each position once, in the plural', () => {
    const sentence = describeCallerlessPermissionSetUses('shared_helper', [
      { kind: 'added-set', position: 'sales_rep' },
      { kind: 'added-set', position: 'support_rep' },
      { kind: 'added-set', position: 'sales_rep' },
    ]);
    expect(sentence).toContain('`sales_rep` and `support_rep` positions add it with no package');
  });

  it('CONTROL: an anchor use still reads as an anchor', () => {
    expect(describeCallerlessPermissionSetUses('shared_helper', [{ kind: 'anchor', anchor: 'everyone' }])).toContain('`everyone` anchor binds it');
  });
});

describe('whose the row of no package is (#46475)', () => {
  it('is the environment\'s own, unless a package ships the name in code', () => {
    expect(packagelessRowOwner([])).toBeNull();
    expect(packagelessRowOwner(['app.a'])).toBe('app.a');
    expect(packagelessRowOwner(['app.a', 'app.b'])).toBeUndefined();
  });

  it('stands against a package with no set of the name, whatever others have stored', () => {
    for (const storedBy of [[], ['app.d'], ['app.d', 'app.y']]) {
      expect(packagelessRowStandsAgainst('app.x', { shippedBy: [], storedBy: new Set(storedBy) })).toBe(true);
    }
    expect(packagelessRowStandsAgainst('app.x', { shippedBy: ['app.d'], storedBy: new Set() })).toBe(true);
  });

  it('never stands against a package that has stored the set, nor against the one it customizes', () => {
    for (const storedBy of [['app.x'], ['app.x', 'app.d'], ['app.x', 'app.d', 'app.y']]) {
      expect(packagelessRowStandsAgainst('app.x', { shippedBy: [], storedBy: new Set(storedBy) })).toBe(false);
    }
    expect(packagelessRowStandsAgainst('app.x', { shippedBy: ['app.x'], storedBy: new Set() })).toBe(false);
  });
});
