/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44599 (ADR-0158 R1 display): a card on a board draws a unit by
 * its name, as the table beside it does: a field that declares
 * `unitMode: 'code'`, a field that is a unit only because a quantity points at
 * it, and the quantity itself, whose code the card reads off its row.
 */

import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import { SchemaRenderer, SchemaRendererProvider } from '@object-ui/react';
import '../index';
// The board renders behind `React.lazy`; the same specifier as the factory's,
// so the load is paid at import.
import '../KanbanImpl';

afterEach(cleanup);

const FIELDS = {
  name: { type: 'text', label: 'Item' },
  status: { type: 'select', label: 'Status', options: [{ value: 'open', label: 'Open' }] },
  unit: { type: 'text', label: 'Unit', unitConfig: { unitMode: 'code' } },
  weight: { type: 'number', label: 'Weight', unitConfig: { unitMode: 'record', unitField: 'weight_unit' } },
  weight_unit: { type: 'text', label: 'Weight unit' },
};
const UNITS = [
  { code: 'BOX', label: 'Box of 12', retired: false, organization_id: 'org_a' },
  { code: 'BOX', label: 'Box of 24', retired: false, organization_id: 'org_b' },
  { code: 'CRATE', label: 'Crate B', retired: false, organization_id: 'org_b' },
  { code: 'OLD', label: 'Old box', retired: true, organization_id: 'org_a' },
];
const ROWS = [
  { id: 'c1', name: 'Tea', status: 'open', unit: 'BOX', weight: 15, weight_unit: 'KGM', organization_id: 'org_a' },
  { id: 'c2', name: 'Tea B', status: 'open', unit: 'BOX', weight: 8, weight_unit: 'BOX', organization_id: { id: 'org_b', name: 'B' } },
  { id: 'c3', name: 'Foreign', status: 'open', unit: 'CRATE', weight: 2, weight_unit: 'CRATE', organization_id: 'org_a' },
  { id: 'c4', name: 'Old', status: 'open', unit: 'OLD', weight: 1, weight_unit: 'NOPE', organization_id: 'org_a' },
];

function source() {
  return {
    find: vi.fn(async (object: string) => {
      if (object === 'sys_unit') return { data: UNITS };
      if (object === 'sys_standard_unit_setting') return { data: [] };
      return { data: ROWS, total: ROWS.length };
    }),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn(async () => ({ name: 'line', fields: FIELDS })),
  };
}

const cardText = (title: string): string => {
  const card = [...document.querySelectorAll('[role="listitem"]')].find((el) => el.getAttribute('aria-label') === title);
  return (card?.textContent ?? '').replace(/\u00a0/g, ' ');
};

describe('a board card draws a unit by its name (objectstack#44599)', () => {
  it("names each row's own unit, and never another organization's", async () => {
    const ds = source();
    render(
      <SchemaRendererProvider dataSource={ds as never}>
        <SchemaRenderer
          schema={{
            type: 'object-kanban',
            objectName: 'line',
            groupBy: 'status',
            columns: [{ id: 'open', title: 'Open' }],
            cardFields: ['unit', 'weight', 'weight_unit'],
          } as never}
        />
      </SchemaRendererProvider>,
    );
    await waitFor(() => {
      expect(cardText('Tea')).toMatch(/Unit.*Box of 12.*Weight.*15 kilogram.*Weight unit.*kilogram/);
      // The same code in another organization, whose record came expanded.
      expect(cardText('Tea B')).toMatch(/Unit.*Box of 24.*8 Box of 24.*Weight unit.*Box of 24/);
    });
    // A code only another organization names stays the code on this row.
    expect(cardText('Foreign')).toMatch(/Unit.*CRATE.*2 CRATE/);
    expect(cardText('Foreign')).not.toContain('Crate B');
    // A retired unit and an unknown code stay the code.
    expect(cardText('Old')).toMatch(/Unit.*OLD.*1 NOPE/);
    expect(cardText('Old')).not.toContain('Old box');
  });
});
