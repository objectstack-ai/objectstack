// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * MetadataQuickFind — the item index behind the palette settles, and an item
 * is found by its name.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';

const { client } = vi.hoisted(() => ({
  client: { listTypes: vi.fn(), list: vi.fn() },
}));

vi.mock('./useMetadata.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./useMetadata.js')>()),
  useMetadataClient: () => client,
}));

import { MetadataQuickFind } from './QuickFind.js';

const ITEMS: Record<string, unknown[]> = {
  object: [{ name: 'crm_invoice', label: 'Invoice' }],
  flow: [{ item: { name: 'send_reminder' } }],
};

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

function mount() {
  render(
    <MemoryRouter>
      <MetadataQuickFind appSlug="studio" />
      <Where />
    </MemoryRouter>,
  );
}

function toggle() {
  fireEvent.keyDown(window, { key: 'M', metaKey: true, shiftKey: true });
}

/**
 * Open the palette. `indexing` waits until it says so, which is before any
 * list has answered: a real request never answers inside the opening render,
 * and a mock that did would hide an index that cancels itself.
 */
async function openPalette({ indexing }: { indexing: boolean }) {
  toggle();
  await screen.findByRole('dialog');
  if (indexing) expect(await screen.findByText(/Indexing/)).toBeInTheDocument();
}

async function closePalette() {
  toggle();
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
}

/** Let every list request made so far, and later ones, answer. */
let answerLists: () => void;

function type(query: string) {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: query } });
}

beforeEach(() => {
  const answered = new Promise<void>((resolve) => {
    answerLists = resolve;
  });
  client.listTypes.mockReset().mockResolvedValue([{ type: 'object' }, { type: 'flow' }]);
  client.list.mockReset().mockImplementation(async (t: string) => {
    await answered;
    return ITEMS[t] ?? [];
  });
});

afterEach(cleanup);

describe('MetadataQuickFind item index', () => {
  it('finds an item by name once the lists answer, and opens it', async () => {
    mount();
    await openPalette({ indexing: true });
    type('crm_inv');
    answerLists();

    fireEvent.click(await screen.findByRole('button', { name: /crm_invoice/ }));
    expect(screen.getByTestId('where')).toHaveTextContent(
      '/apps/studio/metadata/object/crm_invoice',
    );
  });

  it('asks for each type once and keeps the index for the next opening', async () => {
    mount();
    await openPalette({ indexing: true });
    answerLists();
    await waitFor(() => expect(screen.queryByText(/Indexing/)).not.toBeInTheDocument());

    await closePalette();
    await openPalette({ indexing: false });
    type('crm_inv');
    expect(await screen.findByRole('button', { name: /crm_invoice/ })).toBeInTheDocument();
    expect(client.list.mock.calls.map(([t]) => t).sort()).toEqual(['flow', 'object']);
  });

  it('indexes on re-opening when it was closed before the lists answered', async () => {
    mount();
    await openPalette({ indexing: true });
    await closePalette();

    await openPalette({ indexing: true });
    type('crm_inv');
    answerLists();
    expect(await screen.findByRole('button', { name: /crm_invoice/ })).toBeInTheDocument();
    expect(screen.queryByText(/Indexing/)).not.toBeInTheDocument();
  });

  it('indexes the other types when one of them fails', async () => {
    const answer = client.list.getMockImplementation()!;
    client.list.mockImplementation(async (t: string) => {
      const list = await answer(t);
      if (t === 'object') throw new Error('500');
      return list;
    });
    mount();
    await openPalette({ indexing: true });
    type('send_rem');
    answerLists();
    expect(await screen.findByRole('button', { name: /send_reminder/ })).toBeInTheDocument();
    expect(screen.queryByText(/Indexing/)).not.toBeInTheDocument();
  });
});
