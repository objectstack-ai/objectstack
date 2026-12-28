// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { cloneNameOf, unsettledClones } from './organization-ownership-unsettled-clones.js';

const own = (...names: string[]) => names.map((name) => ({ id: `id_${name.length}_${name.slice(-9)}`, name }));
const found = (names: string[], declared: string[], switched: string[] = []) =>
  unsettledClones(own(...names), declared, new Set(switched)).map((c) => [c.clone, c.declared]);

describe('unsettledClones', () => {
  it('names a clone by the name the ceremony gives one, numbered or cut to the column', () => {
    const long = 'x'.repeat(100);
    expect(cloneNameOf(long, 2)).toHaveLength(100);
    expect(found(['a_custom', 'b_custom_12', cloneNameOf(long, 2)], ['a', 'b', long])).toEqual([
      ['a_custom', 'a'], ['b_custom_12', 'b'], [cloneNameOf(long, 2), long],
    ]);
  });

  it('leaves out a name no declaration explains, a declared name, and a declaration that has its switch row', () => {
    expect(found(['a_custom_1', 'a_customs', 'z_custom', 'a'], ['a'])).toEqual([]);
    expect(found(['a_custom'], ['a', 'a_custom'])).toEqual([]);
    expect(found(['a_custom'], ['a'], ['a'])).toEqual([]);
  });
});
