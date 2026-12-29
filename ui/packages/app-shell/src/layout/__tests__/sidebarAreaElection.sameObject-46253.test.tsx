// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46253 — a page that no entry addresses is shown in an area with
 * an entry of the same object. An entry that names a view addresses that view
 * alone, so another view of the object, and a record of it, address none.
 */

import { describe, expect, it } from 'vitest';
import type { NavigationArea } from '@object-ui/types';
import { areasAsDrawn, visibleAppAreas, type AppAreaGates } from '../appAreas';
import { electSidebarArea } from '../sidebarAreaElection';

const entry = (id: string, objectName: string, extra: object = {}) =>
  ({ id, type: 'object', label: id, objectName, ...extra }) as NavigationArea['navigation'][number];
const view = (id: string, objectName: string, viewName: string, extra: object = {}) =>
  entry(id, objectName, { viewName, ...extra });

const areas: NavigationArea[] = [
  { id: 'home', label: 'Home', navigation: [view('nav_hidden', 'inspection', 'mine', { visible: false }), entry('nav_task', 'task')] },
  { id: 'sales', label: 'Sales', navigation: [view('nav_open_orders', 'order', 'open'), entry('nav_customers', 'customer')] },
  {
    id: 'stock',
    label: 'Stock',
    navigation: [
      { id: 'grp', type: 'group', label: 'Lots', children: [view('nav_batches', 'batch', 'on_hand')] } as never,
      view('nav_late_orders', 'order', 'late'),
    ],
  },
  { id: 'quality', label: 'Quality', navigation: [view('nav_to_inspect', 'inspection', 'to_inspect')] },
];
const gates: AppAreaGates = { can: () => true, evaluateVisibility: (expr) => expr !== false, hasActionHandler: true };
const drawn = areasAsDrawn(visibleAppAreas(areas, gates), gates);
const BASE = '/apps/erp';
const elect = (currentId: string | null, page: string, hints = {}) =>
  electSidebarArea(drawn, currentId, { pathname: `${BASE}${page}`, search: '', basePath: BASE }, hints);

describe('a page of an object that no entry addresses (objectstack#46253)', () => {
  it.each([
    ['another view', '/batch/view/blocked'],
    ['a record', '/batch/record/r1'],
    ['the bare list', '/batch'],
    ['a filtered list', '/batch/data'],
  ])('%s is shown in the area with an entry of the object, first page of all or not', (_what, page) => {
    expect(elect(null, page)).toBe('stock');
    expect(elect('sales', page)).toBe('stock');
  });

  it('stays in the current area when it is one of several with an entry of the object', () => {
    expect(elect('stock', '/order/record/r1')).toBe('stock');
    expect(elect('sales', '/order/record/r1')).toBe('sales');
    expect(elect('home', '/order/record/r1')).toBe('sales');
    expect(elect(null, '/order/view/cancelled')).toBe('sales');
  });

  it('reads no entry the member does not see', () => {
    expect(elect('home', '/inspection/record/r1')).toBe('quality');
    expect(elect(null, '/inspection/view/all')).toBe('quality');
  });

  it('reads an entry inside a group, in the tree as declared too', () => {
    const route = { pathname: `${BASE}/batch/record/r1`, search: '', basePath: BASE };
    expect(electSidebarArea(areas, null, route)).toBe('stock');
  });

  it('CONTROL: an entry that addresses the page elects its area, over the current one of the same object', () => {
    expect(elect('sales', '/order/view/late')).toBe('stock');
    expect(elect('stock', '/order/view/open')).toBe('sales');
    expect(elect('stock', '/order/view/late', { picked: 'sales' })).toBe('stock');
  });

  it('CONTROL: a page of no entry’s object keeps the current area, else takes the first', () => {
    for (const page of ['/invoice/record/r1', '/orders/record/r1', '/page/batch', '/search']) {
      expect(elect('quality', page)).toBe('quality');
      expect(elect(null, page)).toBe('home');
    }
    expect(elect('stock', '', { home: ['quality'] })).toBe('quality');
  });
});
