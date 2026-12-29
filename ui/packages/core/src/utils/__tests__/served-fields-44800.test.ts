/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, expect, it } from 'vitest';
import { servedFieldTest, type ServedFieldsPrincipal } from '../served-fields';

/** The definition as served to a reader who is refused `price`. */
const TRIMMED = { fields: { item: { type: 'text' }, owner: { type: 'lookup' } } };

const holding = (...held: string[]): ServedFieldsPrincipal => ({
  isLoaded: true,
  hasCapabilities: (required) => required.every((c) => held.includes(c)),
});

describe('servedFieldTest (objectstack#44800)', () => {
  it('answers false only for a name the served definition lacks', () => {
    const isServed = servedFieldTest(TRIMMED, holding());
    expect(['item', 'price', 'created_at', 'owner.name', 'price.x'].map(isServed)).toEqual([true, false, true, true, false]);
  });

  it.each(['studio.access', 'setup.access', 'manage_metadata'])(
    'serves every name to a holder of %s, so a wrong one stays visible to its author',
    (capability) => {
      expect(servedFieldTest(TRIMMED, holding(capability))('prise')).toBe(true);
    },
  );

  it('refuses nothing without a definition or a permission answer', () => {
    expect(servedFieldTest(null, holding())('price')).toBe(true);
    expect(servedFieldTest({}, holding())('price')).toBe(true);
    expect(servedFieldTest(TRIMMED, undefined)('price')).toBe(true);
    expect(servedFieldTest(TRIMMED, { ...holding(), isLoaded: false })('price')).toBe(true);
    // An older backend reports no capabilities: `hasCapabilities` answers yes.
    expect(servedFieldTest(TRIMMED, { isLoaded: true, hasCapabilities: () => true })('price')).toBe(true);
  });
});
