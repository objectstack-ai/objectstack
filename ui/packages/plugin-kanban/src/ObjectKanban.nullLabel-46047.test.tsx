/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** A card field whose value is `null` reads its field's `nullLabel` (objectstack#46047). */

import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, waitFor, cleanup, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { SchemaRenderer, SchemaRendererProvider } from '@object-ui/react';
import './index';
// Imported here so its cold transform is not billed to a `waitFor` budget.
import './KanbanImpl';

const OBJECT_SCHEMA = {
  name: 'account',
  fields: {
    name: { type: 'text', label: 'Name' },
    status: { type: 'text' },
    credit_limit: { type: 'currency', label: 'Credit limit', nullLabel: 'Unlimited' },
    seats: { type: 'number', label: 'Seats' },
  },
};
const ROWS = [
  { id: 'c1', name: 'No limit', status: 'open', credit_limit: null, seats: null },
  { id: 'c2', name: 'Not carried', status: 'open' },
  { id: 'c3', name: 'Zero', status: 'open', credit_limit: 0, seats: 3 },
];

async function renderBoard(extra: Record<string, unknown> = {}) {
  const dataSource = {
    find: vi.fn().mockResolvedValue({ data: ROWS, total: ROWS.length }),
    getObjectSchema: vi.fn().mockResolvedValue(OBJECT_SCHEMA),
  };
  render(
    <SchemaRendererProvider dataSource={dataSource as never}>
      <SchemaRenderer
        schema={{
          type: 'object-kanban', objectName: 'account', groupBy: 'status',
          columns: [{ id: 'open', title: 'Open' }], cardFields: ['credit_limit', 'seats'], ...extra,
        } as never}
      />
    </SchemaRendererProvider>,
  );
  await waitFor(() => expect(screen.getByRole('listitem', { name: 'No limit' })).toBeInTheDocument());
}
const card = (name: string) => screen.getByRole('listitem', { name });

afterEach(cleanup);

describe('kanban card, a null with a word of its own (objectstack#46047)', () => {
  it('draws the word; a null without one, and an absent value, stay left out', async () => {
    await renderBoard();
    expect(card('No limit')).toHaveTextContent('Unlimited');
    expect(card('No limit').querySelectorAll('dt')).toHaveLength(1);
    expect(card('Not carried').querySelectorAll('dt')).toHaveLength(0);
    expect(card('Zero')).not.toHaveTextContent('Unlimited');
    expect(card('Zero').querySelectorAll('dt')).toHaveLength(2);
  });

  it('with empty fields kept, the word takes the place of the dash', async () => {
    await renderBoard({ hideEmptyFields: false });
    expect(card('No limit')).toHaveTextContent('Unlimited');
    expect(card('No limit').querySelectorAll('[data-kanban-card-field-empty]')).toHaveLength(1);
    expect(card('Not carried').querySelectorAll('[data-kanban-card-field-empty]')).toHaveLength(2);
  });
});
