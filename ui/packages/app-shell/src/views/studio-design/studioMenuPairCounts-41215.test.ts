// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { countsWithPairAdditions } from './studioMenuPairCounts.js';

describe('[objectstack#41215] the menu counts the items the base list shows', () => {
  it('adds the pair\'s own items to the base\'s count', () => {
    expect(countsWithPairAdditions({ permission: 2, object: 4 }, { permission: 1 }, [])).toEqual({ permission: 3, object: 4 });
  });

  it('a served override is the base\'s item already: it is not counted twice', () => {
    expect(
      countsWithPairAdditions({ permission: 2, view: 3 }, { permission: 2, view: 1 }, [{ type: 'permission' }, { type: 'view' }]),
    ).toEqual({ permission: 3, view: 3 });
  });

  it('a type only the pair holds appears with the pair\'s count', () => {
    expect(countsWithPairAdditions({}, { flow: 2 }, null)).toEqual({ flow: 2 });
  });

  it('CONTROL — no pair read leaves the base\'s counts as they are', () => {
    expect(countsWithPairAdditions({ permission: 2 }, null, null)).toEqual({ permission: 2 });
  });
});
