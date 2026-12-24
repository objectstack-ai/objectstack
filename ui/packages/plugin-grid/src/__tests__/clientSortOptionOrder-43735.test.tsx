/**
 * objectstack#43735 — a grid that sorts rows it holds sorts a `select` column in
 * the order the field declares its options, as the server sorts it. It sorted
 * by the stored codes: high, low, medium, urgent.
 *
 * Inline rows keep the sort in the browser (`manualSortingOn` off), as in
 * `clientSortAuthorUnsortable-30024.test.tsx`.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ObjectGrid } from '../ObjectGrid';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider } from '@object-ui/react';

registerAllFields();

beforeAll(() => {
  if (!Element.prototype.hasPointerCapture) {
    Element.prototype.hasPointerCapture = vi.fn(() => false) as any;
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn() as any;
  }
});

const OBJECT = {
  name: 'task',
  fields: {
    id: { type: 'text' },
    name: { type: 'text', label: 'Name' },
    priority: {
      type: 'select',
      label: 'Priority',
      options: [
        { value: 'low', label: 'Low' },
        { value: 'medium', label: 'Medium' },
        { value: 'high', label: 'High' },
        { value: 'urgent', label: 'Urgent' },
      ],
    },
    // A select with no options of its own: the grid makes a list up from the rows.
    stage: { type: 'select', label: 'Stage' },
  },
};

const ITEMS = [
  { id: 'a', name: 'Row high', priority: 'high', stage: 'c' },
  { id: 'b', name: 'Row none', priority: null, stage: 'a' },
  { id: 'c', name: 'Row urgent', priority: 'urgent', stage: 'b' },
  { id: 'd', name: 'Row retired', priority: 'archived', stage: 'e' },
  { id: 'e', name: 'Row low', priority: 'low', stage: 'd' },
  { id: 'f', name: 'Row medium', priority: 'medium', stage: 'f' },
];

async function renderGrid() {
  const dataSource = { find: vi.fn(async () => ({ data: [], total: 0 })), getObjectSchema: vi.fn(async () => OBJECT) } as any;
  const schema: any = {
    type: 'object-grid',
    objectName: 'task',
    columns: [{ field: 'name', label: 'Name' }, { field: 'priority', label: 'Priority' }, { field: 'stage', label: 'Stage' }],
    data: { provider: 'value', items: ITEMS },
  };
  const { container } = render(
    <ActionProvider>
      <ObjectGrid schema={schema} dataSource={dataSource} />
    </ActionProvider>,
  );
  await waitFor(() => expect(screen.getByText('Row high')).toBeInTheDocument());
  // The option's label is drawn once the object's definition has landed.
  await waitFor(() => expect(screen.getAllByText('Urgent').length).toBeGreaterThan(0));
  const header = (label: string) =>
    Array.from(container.querySelectorAll('thead th')).find((th) => th.textContent?.trim() === label) as HTMLElement;
  const names = () => screen.getAllByText(/^Row /).map((el) => el.textContent!.replace('Row ', ''));
  return { header, names, dataSource };
}

describe('client-side sorting follows the declared options (objectstack#43735)', () => {
  it('first click ascending, second click reversed, with unlisted and blank values last in both', async () => {
    const { header, names, dataSource } = await renderGrid();
    fireEvent.click(header('Priority'));
    await waitFor(() => expect(names()).toEqual(['low', 'medium', 'high', 'urgent', 'retired', 'none']));
    fireEvent.click(header('Priority'));
    await waitFor(() => expect(names()).toEqual(['urgent', 'high', 'medium', 'low', 'retired', 'none']));
    expect(dataSource.find).not.toHaveBeenCalled();
  });

  it('CONTROL: a select that declares no options keeps the order of its values, not of the rows', async () => {
    const { header, names } = await renderGrid();
    fireEvent.click(header('Stage'));
    await waitFor(() => expect(names()).toEqual(['none', 'urgent', 'high', 'low', 'retired', 'medium']));
  });
});
