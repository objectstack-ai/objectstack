/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, it, expect } from 'vitest';
import { pickTargetsOf } from '../computedDefaults';

/**
 * A computed default in a target of a lookup's `lookupAutofill` is hidden from
 * that lookup, so a pick fills over it (objectstack#44589). A field that scopes
 * the lookup's own candidates stays visible to it.
 */
describe('pickTargetsOf', () => {
  const lookupAutofill = [{ target: 'price', source: 'price' }, { target: 'market', source: 'market' }];

  it('names every autofill target', () => {
    expect(pickTargetsOf({ lookupAutofill })).toEqual(['price', 'market']);
    expect(pickTargetsOf({ lookupAutofill, lookupFilters: [{ field: 'market', operator: 'eq', value: 'emea' }] })).toEqual(['price', 'market']);
  });

  it('leaves out one that dependsOn or a $record filter reads', () => {
    expect(pickTargetsOf({ lookupAutofill, dependsOn: ['market'] })).toEqual(['price']);
    expect(pickTargetsOf({ lookupAutofill, lookupFilters: [{ field: 'region', operator: 'eq', value: { $record: 'market' } }] })).toEqual(['price']);
    expect(pickTargetsOf({ lookupAutofill, lookupFilters: [{ field: 'region', operator: 'eq', value: { $record: 'market.region' } }] })).toEqual(['price']);
  });
});
