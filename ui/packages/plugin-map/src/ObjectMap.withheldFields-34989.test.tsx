/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#34989 — A standalone map's authored filter and sort on a field a DISABLED package contributes.
 *
 * The served object read leaves the field out and names it under
 * `_withheldFields`; the data door refuses the name on every axis
 * (`400 INVALID_FIELD` / `INVALID_SORT`). The data source below answers as the
 * door does: any read naming `crm_project` is refused while the package is
 * off. 
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, waitFor, cleanup } from '@testing-library/react';
import React from 'react';
import './__tests__/webgl2Available';

vi.mock('react-map-gl/maplibre', () => ({
  default: ({ children }: any) => <div aria-label="Map">{children}</div>,
  Map: ({ children }: any) => <div aria-label="Map">{children}</div>,
  NavigationControl: () => <div data-testid="nav-control" />,
  Marker: ({ children }: any) => <div data-testid="map-marker">{children}</div>,
  Popup: ({ children }: any) => <div data-testid="map-popup">{children}</div>,
}));

import { ObjectMap } from './ObjectMap';

const OBJECT = 'crm_expense';
const WITHHELD = 'crm_project';

function servedDefinition(packageOff: boolean) {
  const fields: Record<string, unknown> = {
    name: { type: 'text', label: 'Name' },
    amount: { type: 'number', label: 'Amount' },
    spent_on: { type: 'date', label: 'Spent on' },
    latitude: { type: 'number', label: 'Latitude' },
    longitude: { type: 'number', label: 'Longitude' },
    status: { type: 'select', label: 'Status', options: [{ value: 'open', label: 'Open' }] },
  };
  if (!packageOff) fields[WITHHELD] = { type: 'text', label: 'Project' };
  const def: Record<string, unknown> = { name: OBJECT, label: 'Expense', fields };
  if (packageOff) def._withheldFields = { [WITHHELD]: { packageId: 'com.example.projects' } };
  return def;
}

function makeDataSource(packageOff: boolean) {
  return {
    find: vi.fn(async (_object: string, params: unknown) => {
      if (packageOff && JSON.stringify(params ?? {}).includes(WITHHELD)) {
        throw Object.assign(new Error(`Unknown field '${WITHHELD}' on object '${OBJECT}'`), { httpStatus: 400, code: 'INVALID_FIELD' });
      }
      return { data: [{ id: 'e1', name: 'Taxi', amount: 12, spent_on: '2026-12-01', latitude: 40, longitude: -74, status: 'open' }], total: 1 };
    }),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn(async () => servedDefinition(packageOff)),
  } as any;
}

/** Every read the renderer asked of the data source, as one string. */
const everyRead = (ds: any) => JSON.stringify(ds.find.mock.calls);
const AUTHORED_FILTER = [[WITHHELD, '=', 'p1'], ['amount', '>', 1]];
const AUTHORED_SORT = [{ field: WITHHELD, order: 'asc' }, { field: 'name', order: 'desc' }];

const renderMap = (ds: any) => render(
  <ObjectMap
    schema={{ type: 'map', map: { latitudeField: 'latitude', longitudeField: 'longitude', titleField: 'name' }, data: { provider: 'object', object: OBJECT }, filter: AUTHORED_FILTER, sort: AUTHORED_SORT } as any}
    dataSource={ds}
  />,
);

describe('ObjectMap over a field a disabled package withholds (objectstack#34989)', () => {
  afterEach(() => cleanup());

  it('leaves the withheld comparison and sort entry out of its read, and keeps the rest', async () => {
    const ds = makeDataSource(true);
    renderMap(ds);
    await waitFor(() => expect(ds.find).toHaveBeenCalled());
    await waitFor(() => expect(everyRead(ds)).toContain('amount'));
    expect(everyRead(ds)).not.toContain(WITHHELD);
    expect(everyRead(ds), 'positive control: the sort entry left reaches the read').toContain('"name":"desc"');
  });

  it('control: with the package on, the same read names it', async () => {
    const ds = makeDataSource(false);
    renderMap(ds);
    await waitFor(() => expect(everyRead(ds)).toContain(WITHHELD));
  });
});

/**
 * objectstack#40991 — the same drop, said on screen. The list view draws a
 * notice line when its request leaves a withheld name out; a standalone view
 * left its filter comparison and sort entry out silently and showed more
 * records than its author's filter selects. It now draws the list view's line
 * (`role="status"`, the `list.withheldFieldsLeftOut` words) naming the field.
 */
describe('ObjectMap says what its read left out (objectstack#40991)', () => {
  afterEach(() => cleanup());
  const notice = () => document.querySelector('[data-testid="view-withheld-fields-notice"]');

  it('package off: the notice line names the withheld field', async () => {
    const ds = makeDataSource(true);
    renderMap(ds);
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(notice()!.getAttribute('role')).toBe('status');
    expect(notice()!.textContent).toContain(WITHHELD);
    expect(notice()!.textContent).toContain('the package that adds it is disabled');
  });

  it('control: with the package on, the read names the field and no notice is drawn', async () => {
    const ds = makeDataSource(false);
    renderMap(ds);
    await waitFor(() => expect(JSON.stringify(ds.find.mock.calls)).toContain(WITHHELD));
    expect(notice()).toBeNull();
  });
});

/**
 * objectstack#41020 — A map whose latitude field is withheld places no marker. The view's filter and sort name no withheld
 * field here, so only the binding can put the name on the line.
 */
describe('ObjectMap names its own withheld binding (objectstack#41020)', () => {
  afterEach(() => cleanup());
  const notice = () => document.querySelector('[data-testid="view-withheld-fields-notice"]');

  it('package off: the notice line names the withheld binding', async () => {
    const ds = makeDataSource(true);
    render(<ObjectMap schema={{ type: 'map', map: { latitudeField: WITHHELD, longitudeField: 'longitude', titleField: 'name' }, data: { provider: 'object', object: OBJECT } } as any} dataSource={ds} />);
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(notice()!.textContent).toContain(WITHHELD);
  });

  it('control: with the package on, the read is issued and no notice is drawn', async () => {
    const ds = makeDataSource(false);
    render(<ObjectMap schema={{ type: 'map', map: { latitudeField: WITHHELD, longitudeField: 'longitude', titleField: 'name' }, data: { provider: 'object', object: OBJECT } } as any} dataSource={ds} />);
    await waitFor(() => expect(ds.find).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(notice()).toBeNull();
  });
});
