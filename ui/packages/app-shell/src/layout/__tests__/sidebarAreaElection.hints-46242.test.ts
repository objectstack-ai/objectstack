// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46242 — the area shown for a page, beyond the page itself: the
 * area pressed to open it, the entries this member sees, and an app's root.
 */

import { describe, expect, it } from 'vitest';
import type { NavigationArea } from '@object-ui/types';
import { areasAsDrawn, firstAreaPage, landingAreaId, visibleAppAreas, type AppAreaGates } from '../appAreas';
import { electSidebarArea, pickedArea, SIDEBAR_AREA_STATE } from '../sidebarAreaElection';

const object = (id: string, objectName: string, extra: object = {}) =>
  ({ id, type: 'object', label: id, objectName, ...extra }) as NavigationArea['navigation'][number];
const gates = (over: Partial<AppAreaGates> = {}): AppAreaGates => ({
  can: () => true,
  evaluateVisibility: (expr) => expr !== false && expr !== 'false',
  hasActionHandler: true,
  ...over,
});
const route = (pathname: string) => ({ pathname, search: '', basePath: '/apps/erp' });

const areas: NavigationArea[] = [
  { id: 'home', label: 'Home', navigation: [object('nav_mine', 'inspection', { visible: false }), object('nav_todo', 'task')] },
  { id: 'sales', label: 'Sales', navigation: [object('nav_orders', 'order'), object('nav_customers', 'customer')] },
  { id: 'quality', label: 'Quality', navigation: [object('nav_inspections', 'inspection'), object('nav_customers_q', 'customer')] },
  { id: 'closed', label: 'Closed', navigation: [object('nav_secret', 'secret')] },
];
const mine = gates({ can: (name) => name !== 'secret' });
const visible = visibleAppAreas(areas, mine);
const drawn = areasAsDrawn(visible, mine);

describe('visibleAppAreas', () => {
  it('leaves out an area whose only entry reads an object closed to the member', () => {
    expect(visible.map((area) => area.id)).toEqual(['home', 'sales', 'quality']);
  });
});

describe('electSidebarArea with hints', () => {
  it('gives a page to the area whose entry the member sees, not to a hidden entry of the same address', () => {
    expect(electSidebarArea(visible, null, route('/apps/erp/inspection'))).toBe('home');
    expect(electSidebarArea(drawn, null, route('/apps/erp/inspection'))).toBe('quality');
  });

  it('shows the pressed area on a page two areas hold, also with nothing shown before', () => {
    const at = route('/apps/erp/customer');
    expect(electSidebarArea(drawn, 'sales', at, { picked: 'quality' })).toBe('quality');
    expect(electSidebarArea(drawn, null, at, { picked: 'quality' })).toBe('quality');
    expect(electSidebarArea(drawn, null, at)).toBe('sales');
  });

  it('ignores a pressed area that does not hold the page, or is not visible', () => {
    expect(electSidebarArea(drawn, null, route('/apps/erp/order'), { picked: 'quality' })).toBe('sales');
    expect(electSidebarArea(drawn, null, route('/apps/erp/order'), { picked: 'closed' })).toBe('sales');
  });

  it("takes the first visible hint on the app's root alone, whatever segment names the app", () => {
    const home = [undefined, 'closed', 'quality', 'sales'];
    expect(electSidebarArea(drawn, null, route('/apps/erp'), { home })).toBe('quality');
    expect(electSidebarArea(drawn, null, route('/apps/erp/'), { home })).toBe('quality');
    // The address before its redirect, and the area that stood meanwhile.
    expect(electSidebarArea(drawn, null, route('/apps/com.example.erp'), { home })).toBe('quality');
    expect(electSidebarArea(drawn, 'home', route('/apps/erp'), { home })).toBe('quality');
    expect(electSidebarArea(drawn, 'sales', route('/apps/erp'), { home: [null, 'closed'] })).toBe('sales');
    expect(electSidebarArea(drawn, null, route('/apps/erp/search'), { home })).toBe('home');
  });

  it('reads the pressed area off the history state', () => {
    expect(pickedArea({ [SIDEBAR_AREA_STATE]: 'sales', other: 1 })).toBe('sales');
    expect(pickedArea(null)).toBeNull();
    expect(pickedArea({ [SIDEBAR_AREA_STATE]: 3 })).toBeNull();
  });
});

describe('landingAreaId', () => {
  it('names the area of the first landing entry that holds, by the entries the member sees', () => {
    const evaluate = (expr: unknown) => expr !== false;
    expect(landingAreaId([{ item: 'nav_mine' }, { item: 'nav_inspections' }], drawn, evaluate)).toBe('quality');
    expect(landingAreaId([{ item: 'nav_orders', visible: false }, { item: 'nav_todo' }], drawn, evaluate)).toBe('home');
    expect(landingAreaId(undefined, drawn, evaluate)).toBeNull();
  });
});

describe('firstAreaPage', () => {
  const view = (navigation: NavigationArea['navigation']) => ({
    app: { name: 'erp' },
    appKey: 'erp',
    basePath: '/apps/erp',
    areas: [{ id: 'a', label: 'A', navigation }],
    gates: gates(),
  });
  it('passes over hidden entries, actions and links that leave the console', () => {
    expect(
      firstAreaPage(
        view([
          object('hidden', 'order', { visible: false }),
          { id: 'act', type: 'action', label: 'Run', actionDef: { actionName: 'run' } } as never,
          { id: 'out', type: 'url', label: 'Out', url: 'https://example.com', target: '_blank' } as never,
          object('here', 'customer'),
        ]),
        'a',
      ),
    ).toBe('/apps/erp/customer');
  });
  it('answers null for an area that holds no page', () => {
    expect(firstAreaPage(view([{ id: 'act', type: 'action', label: 'Run', actionDef: { actionName: 'run' } } as never]), 'a')).toBeNull();
  });
});
