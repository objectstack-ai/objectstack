// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43833 — a field of the related record as a list column, in the
 * Studio's column editor: a lookup's row in the field picker opens to the
 * fields of the record it points at and a search finds them; the row and the
 * column's own panel name the column as the list heads it; the panel offers the
 * settings such a column has, and lets the author take off a stored one that
 * `os validate` refuses. Only a grid's `columns` offer them. A column whose
 * field no longer exists opens and can be removed.
 *
 * Over the real picker rules and permission-less provider: the metadata client
 * is the only stub, so what is offered is what `@object-ui/plugin-grid` offers.
 */

import '@testing-library/jest-dom/vitest';
// The column panel's SchemaForm reaches these dynamic imports; their first load
// is paid at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const DEFS: Record<string, unknown> = {
  deal: {
    name: 'deal',
    fields: {
      name: { type: 'text', label: 'Deal' },
      account: { type: 'lookup', label: 'Account', reference: 'account' },
      partners: { type: 'lookup', label: 'Partners', reference: 'account', multiple: true },
      owner: { type: 'user', label: 'Owner' },
    },
  },
  account: {
    name: 'account',
    fields: {
      industry: { type: 'select', label: 'Industry' },
      rating: { type: 'text', label: 'Rating' },
      parent: { type: 'lookup', label: 'Parent account', reference: 'account' },
    },
  },
};
const state = vi.hoisted(() => ({
  metadataClient: {
    get: vi.fn(),
    withPreviewDrafts() { return this; },
    list: vi.fn(async () => [] as unknown[]),
  },
}));
vi.mock('../useMetadata', () => ({
  useMetadataClient: () => state.metadataClient,
}));

import { ViewColumnInspector } from '../inspectors/ViewColumnInspector';
import { FieldsListEditor } from './FieldsListEditor';
import { AddFieldPopover } from './ViewColumnPanes';
import type { ObjectFieldInfo } from './useObjectFields';

beforeEach(() => {
  state.metadataClient.get.mockReset().mockImplementation(async (_type: string, name: string) => DEFS[name]);
});
afterEach(cleanup);

const readsOf = (name: string) => state.metadataClient.get.mock.calls.filter((call) => call[1] === name).length;

/** The editor over a draft that keeps what it is told, as its hosts do. */
function mountEditor(columns: unknown[], type?: string, objectFieldsOverride?: ObjectFieldInfo[]) {
  const saved = vi.fn();
  function Host() {
    const [schema, setSchema] = React.useState<Record<string, unknown>>({ ...(type && { type }), columns });
    return (
      <FieldsListEditor
        variantKey="config"
        schema={schema}
        columns={schema.columns as unknown[]}
        allStrings={(schema.columns as unknown[]).every((c) => typeof c === 'string')}
        objectName="deal"
        objectFieldsOverride={objectFieldsOverride}
        selectedIndex={null}
        onPatch={(patch) => {
          const next = patch.config as Record<string, unknown>;
          saved(next.columns);
          setSchema(next);
        }}
      />
    );
  }
  render(<Host />);
  return saved;
}

/** The panel of the column at `index`. */
function mountPanel(columns: unknown[], index: number) {
  const saved = vi.fn();
  const closed = vi.fn();
  function Host() {
    const [draft, setDraft] = React.useState<Record<string, unknown>>({
      name: 'deals', config: { type: 'grid', object: 'deal', columns },
    });
    return (
      <ViewColumnInspector
        type="view"
        name="deals"
        draft={draft}
        selection={{ kind: 'column', id: `config.columns[${index}]` } as never}
        onPatch={(patch) => {
          saved((patch.config as { columns: unknown }).columns);
          setDraft((d) => ({ ...d, ...patch }));
        }}
        onClearSelection={closed}
        readOnly={false}
        locale="en-US"
      />
    );
  }
  render(<Host />);
  return { saved, closed };
}

const openPicker = async () => {
  fireEvent.click(await screen.findByRole('button', { name: /Add field/ }));
  await screen.findByRole('button', { name: /^Owner/ });
};
const search = (text: string) =>
  fireEvent.change(screen.getByPlaceholderText(/Search fields/), { target: { value: text } });

describe('the field picker of a list view offers the fields of related records', () => {
  it('opens a lookup to the fields of its record and adds one, with no label stored', async () => {
    const saved = mountEditor([{ field: 'name' }]);
    await openPicker();
    fireEvent.click(await screen.findByRole('button', { name: 'Fields of Account' }));
    const under = await screen.findByTestId('add-field-related-account');
    await waitFor(() =>
      expect(within(under).getAllByRole('button').map((b) => b.querySelector('span')?.textContent)).toEqual(['Industry', 'Rating']));
    // A lookup of several records and a person open to nothing.
    expect(screen.queryByRole('button', { name: 'Fields of Partners' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Fields of Owner' })).toBeNull();

    fireEvent.click(within(under).getByRole('button', { name: /Industry/ }));
    // The text the list's own "Add column" saves.
    expect(saved).toHaveBeenLastCalledWith([{ field: 'name' }, { field: 'account.industry' }]);
    // The row names it as the list heads it, and the picker marks it added.
    await waitFor(() =>
      expect(screen.getByText('Account › Industry')).toHaveAttribute('title', 'account.industry'));
    expect(within(under).getByRole('button', { name: /Industry/ })).toHaveTextContent('Added');
  });

  it('a search finds one with its lookup closed; a list of names gets a name', async () => {
    const saved = mountEditor(['name']);
    await openPicker();
    await screen.findByRole('button', { name: 'Fields of Account' });
    search('indus');
    fireEvent.click(await screen.findByRole('button', { name: /Account › Industry/ }));
    expect(saved).toHaveBeenLastCalledWith(['name', 'account.industry']);
    search('nothing like it');
    expect(await screen.findByText(/No matching fields/)).toBeInTheDocument();
  });

  it('reads no related object before the picker opens', async () => {
    mountEditor([{ field: 'name' }]);
    await waitFor(() => expect(readsOf('deal')).toBe(1));
    expect(readsOf('account')).toBe(0);
    await openPicker();
    await waitFor(() => expect(readsOf('account')).toBe(1));
  });

  it('reads the bound object once, with a related column on the list and the picker open', async () => {
    mountEditor([{ field: 'name' }, { field: 'account.industry' }]);
    expect(await screen.findByText('Account › Industry')).toBeInTheDocument();
    await openPicker();
    fireEvent.click(await screen.findByRole('button', { name: 'Fields of Account' }));
    await within(await screen.findByTestId('add-field-related-account')).findByRole('button', { name: /Rating/ });
    expect(readsOf('deal')).toBe(1);
  });

  it('offers none, and reads the object no second time, when it is not found', async () => {
    state.metadataClient.get.mockResolvedValue(undefined);
    mountEditor([{ field: 'account.industry' }]);
    fireEvent.click(await screen.findByRole('button', { name: /Add field/ }));
    expect(await screen.findByText(/not found/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Fields of/ })).toBeNull();
    expect(state.metadataClient.get.mock.calls.map((call) => call[1])).toEqual(['deal']);
  });

  it('a host that hands over its field list: the object is read once, when the picker opens', async () => {
    const handed: ObjectFieldInfo[] = [
      { name: 'account', label: 'Account', type: 'lookup', hidden: false },
      { name: 'owner', label: 'Owner', type: 'user', hidden: false },
    ];
    mountEditor([{ field: 'name' }], undefined, handed);
    await screen.findByRole('button', { name: /Add field/ });
    expect(state.metadataClient.get).not.toHaveBeenCalled();
    await openPicker();
    expect(await screen.findByRole('button', { name: 'Fields of Account' })).toBeInTheDocument();
    expect(readsOf('deal')).toBe(1);
  });

  it('a board’s picker and a report’s offer none', async () => {
    mountEditor(['name'], 'kanban');
    await openPicker();
    search('indus');
    expect(await screen.findByText(/No matching fields/)).toBeInTheDocument();
    expect(readsOf('account')).toBe(0);
    cleanup();

    // The report inspector mounts the picker as it was: no related fields handed over.
    render(
      <AddFieldPopover
        fields={[{ name: 'account', label: 'Account', type: 'lookup', hidden: false }]}
        usedNames={new Set()}
        loading={false}
        error={null}
        onAdd={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Add field/ }));
    expect(await screen.findByRole('button', { name: /Account/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Fields of/ })).toBeNull();
  });
});

describe('the panel of a related column', () => {
  /** The panel's own title, not the column's row below it. */
  const titled = (name: string) =>
    waitFor(() => expect(screen.getByTestId('inspector-shell-header')).toHaveTextContent(name));
  const settings = () => Array.from(document.querySelectorAll('label'), (l) => (l.textContent ?? '').trim());

  it('is titled as the list heads the column and offers label, width, alignment, wrap and pin alone', async () => {
    mountPanel([{ field: 'name' }, { field: 'account.industry' }], 1);
    await titled('Account › Industry');
    expect(screen.getByRole('combobox', { name: 'Field key' })).toHaveTextContent('Account › Industry · account.industry');
    expect(settings()).toEqual(['Columns', 'Field key', 'Header', 'Width (px)', 'Alignment', 'Wrap Text', 'Pinned']);
  });

  it('CONTROL — a column of the object itself keeps every setting', async () => {
    mountPanel([{ field: 'name' }], 0);
    expect(await screen.findByText('Sortable')).toBeInTheDocument();
    expect(settings()).toEqual(expect.arrayContaining(['Hidden', 'Sortable', 'Resizable', 'Summary', 'Primary Link']));
  });

  it('keeps a stored setting such a column cannot carry on screen, for the author to take off', async () => {
    const { saved } = mountPanel([{ field: 'account.industry', sortable: true, width: 120 }], 0);
    await titled('Account › Industry');
    expect(settings()).toContain('Sortable');
    expect(settings()).not.toContain('Summary');
    expect(saved).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('switch', { name: /Sortable/ }));
    expect(saved).toHaveBeenLastCalledWith([{ field: 'account.industry', sortable: false, width: 120 }]);
    await waitFor(() => expect(settings()).not.toContain('Sortable'));
  });

  it('in a list of names a setting turns every column into an object, never one of them', async () => {
    const { saved } = mountPanel(['name', 'account.industry'], 1);
    await titled('Account › Industry');
    const width = screen.getByRole('spinbutton', { name: /Width/ });
    fireEvent.change(width, { target: { value: '180' } });
    fireEvent.blur(width);
    expect(saved).toHaveBeenLastCalledWith([{ field: 'name' }, { field: 'account.industry', width: 180 }]);
  });

  it('a column whose field no longer exists opens under its stored path and can be removed', async () => {
    const { saved, closed } = mountPanel([{ field: 'name' }, { field: 'account.gone' }], 1);
    await waitFor(() => expect(readsOf('account')).toBeGreaterThan(0));
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Field key' }).textContent).toBe('account.gone'));
    await titled('account.gone');
    fireEvent.click(screen.getByRole('button', { name: 'Remove column' }));
    expect(saved).toHaveBeenLastCalledWith([{ field: 'name' }]);
    expect(closed).toHaveBeenCalled();
  });
});
