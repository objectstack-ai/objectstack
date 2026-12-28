// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { createDraftHoldsEdit } from './createDraftEdits.js';

/** A page's create draft as nobody has touched it. */
const UNTOUCHED = { type: 'list', kind: 'full', regions: [], name: '' };

describe('createDraftHoldsEdit: what a New page would lose (objectstack#42846)', () => {
  it.each([
    ['the untouched draft itself', { ...UNTOUCHED }],
    ['its keys in another order', { name: '', regions: [], kind: 'full', type: 'list' }],
    ['a letter typed and deleted again', { ...UNTOUCHED, label: '' }],
    ['a group opened and emptied again', { ...UNTOUCHED, interfaceConfig: { source: undefined, filters: {} } }],
  ])('%s holds no edit', (_what, draft) => {
    expect(createDraftHoldsEdit(draft, UNTOUCHED)).toBe(false);
  });

  it.each([
    ['one letter', { ...UNTOUCHED, label: 'a' }],
    ['a switch turned on', { ...UNTOUCHED, isDefault: true }],
    ['a switch turned off', { ...UNTOUCHED, isDefault: false }],
    ['a zero', { ...UNTOUCHED, order: 0 }],
    ['an entry added to a list, even an empty one', { ...UNTOUCHED, regions: [{}] }],
    ['a default chosen otherwise', { ...UNTOUCHED, type: 'record' }],
    ['a default emptied', { ...UNTOUCHED, type: '' }],
  ])('%s is an edit', (_what, draft) => {
    expect(createDraftHoldsEdit(draft, UNTOUCHED)).toBe(true);
  });
});
