// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44110 — two packages hold a dashboard, or a report, of one name:
 * a menu entry with no label of its own is named by the item it opens, the one
 * of the open app's package (`DashboardView` and `ReportView` pick it by the
 * same rule). Before, it was named by whichever package came first in the list,
 * and by nothing at all where the by-name read was refused.
 *
 * The metadata reads answer as the server does: a bare name two packages hold
 * is refused, which `getItem` gives back as `null`.
 */

import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { MetadataCtx } from '@object-ui/react';
import type { NavLabelTarget } from '@object-ui/layout';
import { ExpressionProvider } from '../providers/ExpressionProvider';
import { useNavTargetLabel } from './useNavTargetLabel';
// The provider's `import()` target, paid at collection (check:test-source-alias).
import '@objectstack/formula/eval-permissions';

const SALES = 'com.acme.sales';
const STORE = 'com.acme.store';
const BASE = 'com.acme.base';
const item = (name: string, _packageId: string) => ({ name, label: `${name} of ${_packageId}`, _packageId });
const ITEMS = [item('overview', SALES), item('overview', STORE), item('guide', BASE)];

const TYPES = [
  ['dashboard', 'dashboards', (name: string): NavLabelTarget => ({ kind: 'dashboard', dashboardName: name })],
  ['report', 'reports', (name: string): NavLabelTarget => ({ kind: 'report', reportName: name })],
] as const;

afterEach(cleanup);

describe.each(TYPES)('the label of a %s entry (objectstack#44110)', (type, key, target) => {
  interface Setup { byName: boolean; status?: 'idle' | 'ready'; items?: typeof ITEMS }

  /** What the open app of `packageId` calls the item `name`. */
  async function named(packageId: string | undefined, name: string, { byName, status = 'idle', items = ITEMS }: Setup) {
    const getItem = vi.fn(async (_type: string, asked: string) => {
      const holders = items.filter((held) => held.name === asked);
      return holders.length === 1 ? holders[0] : null;
    });
    const value = {
      apps: [], objects: [], pages: [], dashboards: [], reports: [], [key]: items,
      loading: false, error: null, refresh: async () => {}, invalidate: () => {}, ensureType: async () => [],
      getItem, getItemsByType: () => [], getTypeStatus: () => status,
    } as unknown as React.ComponentProps<typeof MetadataCtx.Provider>['value'];
    const { result } = renderHook(() => useNavTargetLabel({ byName }), {
      wrapper: ({ children }) => (
        <MetadataCtx.Provider value={value}>
          <ExpressionProvider app={packageId ? { name: 'shop', _packageId: packageId } : { name: 'shop' }}>{children}</ExpressionProvider>
        </MetadataCtx.Provider>
      ),
    });
    result.current(target(name));
    await act(async () => {});
    return { label: result.current(target(name)), reads: getItem.mock.calls };
  }

  const reversed = [...ITEMS].reverse();
  it.each<[string, Setup]>([
    ['read by name, and refused', { byName: true }],
    ['read by name, and refused, installed the other way round', { byName: true, items: reversed }],
    ['read from the list', { byName: false, status: 'ready' }],
    ['read from the list, installed the other way round', { byName: false, status: 'ready', items: reversed }],
  ])("is the one of the app's own package: %s", async (_case, setup) => {
    expect((await named(SALES, 'overview', setup)).label).toBe(`overview of ${SALES}`);
    expect((await named(STORE, 'overview', setup)).label).toBe(`overview of ${STORE}`);
  });

  it("is another package's where the app's own holds none", async () => {
    expect((await named(SALES, 'guide', { byName: true })).label).toBe(`guide of ${BASE}`);
    expect((await named(SALES, 'guide', { byName: false, status: 'ready' })).label).toBe(`guide of ${BASE}`);
  });

  it('is asked once, by name, where the package alone holds it, and in an app with no package', async () => {
    expect(await named(BASE, 'guide', { byName: true })).toEqual({ label: `guide of ${BASE}`, reads: [[type, 'guide']] });
    expect(await named(undefined, 'guide', { byName: true })).toEqual({ label: `guide of ${BASE}`, reads: [[type, 'guide']] });
  });
});
