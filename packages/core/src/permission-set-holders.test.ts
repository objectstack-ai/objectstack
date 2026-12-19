// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { describeCallerlessPermissionSetUses } from './permission-set-holders.js';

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
