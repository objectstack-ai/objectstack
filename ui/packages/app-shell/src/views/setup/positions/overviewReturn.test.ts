// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41282 — a position page opened from the access overview draws a
 * crumb back to it, from the router state the overview passes; anything else
 * in the state draws none.
 */

import { describe, expect, it } from 'vitest';
import { overviewReturnOf } from './overviewReturn.js';

describe('[#41282] the crumb back to the access overview', () => {
  it('reads the overview the page was opened from', () => {
    expect(overviewReturnOf({ accessOverview: { path: '/apps/setup/component/security/access-overview', label: '访问总览' } }))
      .toEqual({ path: '/apps/setup/component/security/access-overview', label: '访问总览' });
  });

  it('draws none for no state, a foreign shape, or an address that is not a path', () => {
    for (const state of [undefined, null, {}, { accessOverview: {} }, { accessOverview: { path: 'https://x.example', label: 'x' } }, { accessOverview: { path: '/a', label: 3 } }]) {
      expect(overviewReturnOf(state)).toBeUndefined();
    }
  });
});
