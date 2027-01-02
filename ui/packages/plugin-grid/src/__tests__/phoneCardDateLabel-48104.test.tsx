/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#48104 — a date on a phone card carries its field's label, on
 * every card: a date alone does not say which of the record's dates it is.
 * A name, a text and a badge say what they are and stay without.
 */
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, cleanup, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ObjectGrid } from '../ObjectGrid';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';

beforeAll(() => registerAllFields());

const ORIGINAL_INNER_WIDTH = window.innerWidth;
const setWidth = (px: number) =>
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: px });

afterEach(() => {
  cleanup();
  setWidth(ORIGINAL_INNER_WIDTH);
});

const FIELDS = {
  id: { type: 'text' },
  name: { type: 'text', label: 'Name' },
  job_title: { type: 'text', label: 'Job title' },
  contract_end_date: { type: 'date', label: 'Contract ends' },
  hire_date: { type: 'date', label: 'Joined' },
  last_review: { type: 'datetime', label: 'Last review' },
  probation_ends: { type: 'formula', label: 'Probation ends', returnType: 'date', expression: 'record.hire_date' },
  level: { type: 'number', label: 'Level' },
};
const ROWS = [
  {
    id: 'e1', name: 'Ada Lovelace', job_title: 'Engineer', contract_end_date: '2026-04-07', hire_date: '2024-05-06',
    last_review: '2026-03-02T10:00:00Z', probation_ends: '2024-08-06', level: 3,
  },
  { id: 'e2', name: 'Alan Turing', job_title: 'Analyst', contract_end_date: null, hire_date: '2023-02-01' },
];

async function partsOf(title: string, columns: string[], highlightFields?: string[]) {
  setWidth(390);
  const dataSource = {
    find: vi.fn(async () => ({ data: ROWS, total: ROWS.length, hasMore: false, pageSize: 50 })),
    getObjectSchema: async (name: string) => ({ name, nameField: 'name', fields: structuredClone(FIELDS), highlightFields }),
  } as never;
  render(
    <ActionProvider>
      <SchemaRendererProvider dataSource={dataSource}>
        <ObjectGrid
          schema={{ type: 'object-grid', objectName: 'hr_employee_48104', columns: columns.map((field) => ({ field })), pagination: { pageSize: 50 } } as never}
          dataSource={dataSource}
        />
      </SchemaRendererProvider>
    </ActionProvider>,
  );
  let card!: HTMLElement;
  await waitFor(() => {
    card = ([...document.querySelectorAll('[data-testid="grid-mobile-card"]')] as HTMLElement[])
      .find((c) => within(c).queryByTestId('grid-card-title')?.textContent === title)!;
    expect(card).toBeTruthy();
    expect(within(card).getAllByTestId('grid-card-subtitle-part').length).toBeGreaterThan(0);
  });
  return within(card).getAllByTestId('grid-card-subtitle-part').map((part) => ({
    label: within(part).queryByTestId('grid-card-subtitle-label')?.textContent?.trim() ?? null,
    text: part.textContent ?? '',
    kind: part.getAttribute('data-part-kind'),
  }));
}

describe('a date on a phone card names its field (objectstack#48104)', () => {
  it('labels both dates of a card, and not the text beside them', async () => {
    const parts = await partsOf('Ada Lovelace', ['name', 'job_title', 'contract_end_date', 'hire_date'], ['name']);
    expect(parts.map((p) => p.label)).toEqual([null, 'Contract ends', 'Joined']);
    expect(parts[1].text).toMatch(/^Contract ends Apr 7/);
    // Drawn as a date, which is never cut, not as the text a narrow card ends with an ellipsis.
    expect(parts.map((p) => p.kind)).toEqual(['text', 'date', 'date']);
  });

  it('labels a date and time', async () => {
    const parts = await partsOf('Ada Lovelace', ['name', 'last_review'], ['name']);
    expect(parts.map((p) => p.label)).toEqual(['Last review']);
  });

  it('labels a formula that gives a date', async () => {
    const parts = await partsOf('Ada Lovelace', ['name', 'probation_ends'], ['name']);
    expect(parts.map((p) => p.label)).toEqual(['Probation ends']);
  });

  it('labels a date of an object that declares no highlight fields, whose numbers stay bare', async () => {
    const parts = await partsOf('Ada Lovelace', ['name', 'level', 'hire_date']);
    expect(parts.map((p) => p.label)).toEqual([null, 'Joined']);
  });

  it('leaves an empty date out of the card, label and all', async () => {
    const parts = await partsOf('Alan Turing', ['name', 'job_title', 'contract_end_date', 'hire_date']);
    expect(parts.map((p) => p.label)).toEqual([null]);
  });
});
