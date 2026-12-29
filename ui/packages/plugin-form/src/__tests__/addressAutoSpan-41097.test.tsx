/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * objectstack-ai/objectstack#41097 — on the derived New and Edit forms an
 * `address` field takes the whole row, as a `textarea` does, so its five
 * inputs no longer stack in one cell beside empty ones. An object field has
 * no width key; the `span: 'auto'` default is the only lever.
 *
 * `location` and `geolocation` are the controls the card asked to measure:
 * their editors are coordinate inputs and buttons with no map element, so
 * they keep one cell. The rendered probe below is that measurement, kept.
 * (`location` is the spec type; `geolocation` is an alias-table key with its
 * own widget, measured here through the same dialog.)
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import React from 'react';
import { registerAllFields } from '@object-ui/fields';
import { ModalForm } from '../ModalForm';

registerAllFields();
afterEach(() => cleanup());

type ModalFormProps = React.ComponentProps<typeof ModalForm>;

const OBJECT_FIELDS = {
  name: { type: 'text', label: 'Name' },
  phone: { type: 'phone', label: 'Phone' },
  website: { type: 'url', label: 'Website' },
  billing_address: { type: 'address', label: 'Billing Address' },
  notes: { type: 'textarea', label: 'Notes' },
  site: { type: 'location', label: 'Site' },
  position: { type: 'geolocation', label: 'Position' },
};

function openDialog(mode: 'create' | 'edit') {
  const ds = {
    getObjectSchema: vi.fn().mockResolvedValue({ name: 'acct', fields: OBJECT_FIELDS }),
    findOne: vi.fn().mockResolvedValue({
      id: 'a1',
      name: 'Acme',
      billing_address: { street: '1 Market St', city: 'San Francisco', country: 'United States' },
    }),
    find: vi.fn().mockResolvedValue({ data: [] }),
    create: vi.fn(),
    update: vi.fn(),
  };
  render(
    <ModalForm
      schema={{
        type: 'object-form',
        formType: 'modal',
        objectName: 'acct',
        mode,
        ...(mode === 'edit' ? { recordId: 'a1' } : {}),
        open: true,
        columns: 3,
      } as unknown as ModalFormProps['schema']}
      dataSource={ds as unknown as ModalFormProps['dataSource']}
    />,
  );
}

async function rowOf(name: string): Promise<Element> {
  return waitFor(() => {
    const el = document.querySelector(`[data-field="${name}"]`);
    if (!el) throw new Error(`${name} not rendered`);
    return el;
  });
}

/** The col-span classes on one rendered row. */
async function spanOf(name: string): Promise<string[]> {
  const row = await rowOf(name);
  return (row.getAttribute('class') || '').split(/\s+/).filter((t) => /(^|:)col-span-/.test(t));
}

describe('objectstack#41097 — an address takes the whole row on derived forms', () => {
  for (const mode of ['create', 'edit'] as const) {
    it(`${mode === 'create' ? 'New' : 'Edit'} dialog, 3 columns: the address row spans every cell, as the textarea does`, async () => {
      openDialog(mode);
      const notes = await spanOf('notes');
      expect(notes.length).toBeGreaterThan(0);
      expect(await spanOf('billing_address')).toEqual(notes);
    });

    it(`${mode === 'create' ? 'New' : 'Edit'} dialog — CONTROL: phone and website keep one cell each`, async () => {
      openDialog(mode);
      expect(await spanOf('phone')).toEqual([]);
      expect(await spanOf('website')).toEqual([]);
    });
  }

  it('CONTROL — location and geolocation keep one cell, and their editors draw no map', async () => {
    openDialog('create');
    expect(await spanOf('site')).toEqual([]);
    expect(await spanOf('position')).toEqual([]);
    // The measurement the card asked for: no wide content in either editor.
    for (const name of ['site', 'position']) {
      const row = await rowOf(name);
      await waitFor(() => expect(row.querySelector('input')).not.toBeNull());
      expect(row.querySelector('iframe, canvas, img, [data-slot="map"], .maplibregl-map, .leaflet-container')).toBeNull();
    }
  });
});
