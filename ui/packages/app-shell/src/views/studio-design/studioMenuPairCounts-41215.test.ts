// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { countsWithPairAdditions, countsWithoutOverrides } from './studioMenuPairCounts.js';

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

describe('[objectstack#42846] the pair\'s own menu counts the items its own lists show', () => {
  it('an override is on none of the pair\'s lists, so it is not counted', () => {
    expect(countsWithoutOverrides({ dashboard: 1, permission: 3 }, [{ type: 'dashboard' }, { type: 'permission' }])).toEqual({ dashboard: 0, permission: 2 });
  });

  it('CONTROL — no override, and an override of a type the sweep did not count, change nothing', () => {
    expect(countsWithoutOverrides({ permission: 1 }, [])).toEqual({ permission: 1 });
    expect(countsWithoutOverrides({ permission: 1 }, [{ type: 'view' }])).toEqual({ permission: 1 });
  });
});
