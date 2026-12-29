// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46910 — a list view may name its object only on the container
 * (`defineView({ object, list })`), and the column inspector reads the object's
 * fields for it as for any other form: labels, type icons, and the "not in
 * object" mark on a field the object lacks, on no other.
 *
 * The control is the settled frame: each case waits until the object has
 * answered, because the loading frame withholds the mark whatever the binding.
 */

import '@testing-library/jest-dom/vitest';
// The column inspector's SchemaForm reaches these dynamic imports; their first
// load is paid at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';

const state = vi.hoisted(() => {
  const objects: Record<string, unknown> = {
    repair_ticket: {
      name: 'repair_ticket',
      fields: {
        name: { type: 'text', label: 'Ticket' },
        hours: { type: 'number', label: 'Hours spent' },
      },
    },
    other_object: {
      name: 'other_object',
      fields: { hours: { type: 'number', label: 'Hours of another object' } },
    },
  };
  return {
    metadataClient: {
      get: vi.fn(async (_type: string, name: string) => objects[name]),
      withPreviewDrafts() {
        return this;
      },
      list: vi.fn(async () => [] as unknown[]),
    },
  };
});
vi.mock('../useMetadata', () => ({
  useMetadataClient: () => state.metadataClient,
}));

import { ViewColumnInspector } from './ViewColumnInspector';

beforeEach(() => state.metadataClient.get.mockClear());
afterEach(cleanup);

const COLUMNS = [{ field: 'name' }, { field: 'hours' }, { field: 'gone' }];

function mount(draft: Record<string, unknown>, id: string) {
  return render(
    <ViewColumnInspector
      type="view"
      name="repair_ticket.default"
      draft={draft}
      selection={{ kind: 'column', id } as never}
      onPatch={vi.fn()}
      onClearSelection={() => {}}
      onSelectionChange={() => {}}
      readOnly={false}
      locale={'en-US' as never}
    />,
  );
}

const fieldKey = () => screen.getByRole('combobox', { name: 'Field key' });

/** The rows of the column list, each as its label and the field name beside it. */
const columnRows = () =>
  Array.from(document.querySelectorAll('[role="button"][aria-pressed]')).map((row) => row.textContent);
const NAMED_ROWS = ['Ticketname', 'Hours spenthours', 'gone'];

/** The two shapes that keep the name beside the list body: as authored, and as the server serves one view of it. */
const CONTAINER_FORMS = [
  ['the authored container', 'list', { object: 'repair_ticket', list: { type: 'grid', columns: COLUMNS } }],
  [
    'the served view item',
    'config',
    { object: 'repair_ticket', viewKind: 'list', config: { type: 'grid', columns: COLUMNS } },
  ],
] as const;

describe.each(CONTAINER_FORMS)('#46910 — %s names the object, the list body does not', (_form, key, draft) => {
  it('names a real field by its label, with its type icon, unmarked', async () => {
    const { container } = mount(draft, `${key}.columns[1]`);
    await waitFor(() => expect(fieldKey()).toHaveTextContent('Hours spent · hours'));
    // The rows of the column list: the label, and the icon of the field's own type.
    await waitFor(() => expect(columnRows()).toEqual(NAMED_ROWS));
    expect(container.querySelectorAll('.lucide-hash')).toHaveLength(1);
    expect(state.metadataClient.get).not.toHaveBeenCalledWith('object', 'other_object', expect.anything());
  });

  it('marks a field the object lacks', async () => {
    mount(draft, `${key}.columns[2]`);
    await waitFor(() => expect(fieldKey()).toHaveTextContent('gone (not in object)'));
    await waitFor(() => expect(columnRows()).toEqual(NAMED_ROWS));
  });
});

describe('#46910 — the list body names an object of its own', () => {
  it('reads that object, not the container one', async () => {
    mount(
      {
        object: 'repair_ticket',
        list: { type: 'grid', data: { provider: 'object', object: 'other_object' }, columns: COLUMNS },
      },
      'list.columns[1]',
    );
    await waitFor(() => expect(fieldKey()).toHaveTextContent('Hours of another object · hours'));
  });
});
