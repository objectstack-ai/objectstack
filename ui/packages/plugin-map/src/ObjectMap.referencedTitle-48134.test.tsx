/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#48134 — a marker whose title field points at another record: it has
 * that record's name by its own name field, else the name of the marker's own record,
 * and never the stored id.
 */

import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectMap } from './ObjectMap';
import './__tests__/webgl2Available';

vi.mock('react-map-gl/maplibre', () => ({
  default: ({ children }: any) => <div aria-label="Map">{children}</div>,
  NavigationControl: () => null,
  Marker: ({ children, onClick }: any) => (
    <div data-testid="map-marker" onClick={() => onClick?.({ originalEvent: { stopPropagation() {} } })}>{children}</div>
  ),
  Popup: ({ children }: any) => <div data-testid="map-popup">{children}</div>,
}));

afterEach(cleanup);

const ID = 'V1StGXR8_Z5jdHi6';
const ACME = { id: ID, company_title: 'Acme' };
const DEFS: Record<string, any> = {
  visit: {
    name: 'visit',
    nameField: 'subject',
    fields: {
      subject: { type: 'text' },
      starts_at: { type: 'date' },
      ends_at: { type: 'date' },
      customer: { type: 'lookup', reference: 'customer' },
    },
  },
  customer: { name: 'customer', nameField: 'company_title', fields: { company_title: { type: 'text' } } },
};
const visit = (customer: unknown) => ({
  id: 'visit-1', subject: 'Yearly visit', starts_at: '2026-01-05', ends_at: '2026-01-09', latitude: 47, longitude: 8, customer,
});
const source = (customer: unknown, wait = 0): any => ({
  find: vi.fn(async () => ({ data: [visit(customer)], total: 1 })),
  findOne: vi.fn(async () => visit(customer)),
  update: vi.fn(async () => ({})),
  getObjectSchema: vi.fn((name: string) => new Promise((resolve) => { setTimeout(() => resolve(DEFS[name] ?? null), wait); })),
});
const map: any = { type: 'object-map', objectName: 'visit', map: { latitudeField: 'latitude', longitudeField: 'longitude', titleField: 'customer' } };
const popup = async () => {
  fireEvent.click(await screen.findByTestId('map-marker'));
  return (await screen.findByTestId('map-popup')).textContent;
};

describe('a map titled by a field that points at another record', () => {
  it.each<[string, unknown, string]>([
    ['one the reader may read: its name', ACME, 'Acme'],
    ['one the reader may not read: the marker\'s own record', ID, 'Yearly visit'],
    ['one with no name: the marker\'s own record', { id: ID }, 'Yearly visit'],
  ])('%s', async (_name, customer, title) => {
    render(<ObjectMap schema={map} dataSource={source(customer)} />);
    expect(await popup()).toBe(title);
  });

  it.each<[unknown, string]>([[ACME, 'Acme'], [ID, 'Yearly visit']])('markers of rows a host hands over wait for their names: %j as %s', async (customer, title) => {
    render(<ObjectMap {...({ schema: map, dataSource: source(customer, 5), data: [visit(customer)] } as any)} />);
    expect(screen.queryByTestId('map-marker')).toBeNull();
    expect(await popup()).toBe(title);
  });
});
