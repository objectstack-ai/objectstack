/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** A card row whose value is `null` reads its field's `nullLabel` (objectstack#46047). */

import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ObjectGallery } from '../ObjectGallery';
import { SchemaRendererProvider } from '@object-ui/react';

const objectSchema = {
  fields: {
    name: { type: 'text', label: 'Name' },
    credit_limit: { type: 'currency', label: 'Credit limit', nullLabel: 'Unlimited' },
    quota: { type: 'formula', label: 'Quota', nullLabel: 'Not agreed' },
    seats: { type: 'number', label: 'Seats' },
  },
};
const data = [
  { id: 'a1', name: 'Acme', credit_limit: null, quota: null, seats: null },
  { id: 'a2', name: 'Beta', seats: 4 },
];

describe('gallery card, a null with a word of its own (objectstack#46047)', () => {
  it('draws the word under its label; other empty values stay left out', async () => {
    const dataSource = { find: vi.fn().mockResolvedValue(data), getObjectSchema: vi.fn().mockResolvedValue(objectSchema) };
    const { container } = render(
      <SchemaRendererProvider dataSource={dataSource as never}>
        <ObjectGallery
          schema={{
            type: 'object-gallery', objectName: 'account',
            gallery: { titleField: 'name', visibleFields: ['credit_limit', 'quota', 'seats'] },
          }}
        />
      </SchemaRendererProvider>,
    );
    expect(await screen.findByText('Unlimited')).toBeInTheDocument();
    expect(screen.getAllByText('Credit limit')).toHaveLength(1);
    // A formula's label is drawn too: the word alone does not say what it is about.
    expect(screen.getByText('Not agreed').parentElement).toHaveTextContent('Quota');
    expect(screen.getAllByText('Seats')).toHaveLength(1);
    expect(container.querySelectorAll('[data-slot="empty-value"]')).toHaveLength(2);
  });
});
