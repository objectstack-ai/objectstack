/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46763 — the record blocks of a page whose reader may only read
 * the record: `record:quick_actions` and `record:alert` draw no action on it,
 * and a related list draws neither the picker that links a row to it nor an
 * action the host says the server refuses.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';

const SUBMIT = { name: 'submit', label: 'Submit', type: 'script', target: '1', locations: ['record_section', 'list', 'record_row'] };
const PRINT = { name: 'print', label: 'Print', type: 'url', target: '/print', locations: ['record_section', 'list', 'record_row'] };

// Only the metadata fetch behind the alert's CTA is doubled.
vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/react')>();
  return { ...actual, useMetadataItem: () => ({ item: { actions: [SUBMIT, PRINT] } }) };
});

import {
  ActionProvider, RecordContextProvider, RecordWritesWithheldContext, RelatedRecordActionsProvider, SchemaRenderer,
  SchemaRendererProvider, type RelatedRecordHandlers,
} from '@object-ui/react';
import type { DataSource } from '@object-ui/types';
import '../../index';
import { ComponentRegistry } from '@object-ui/core';
import { RelatedListEnlargedContext } from '../../relatedListCompact';
import { RecordAlertRenderer } from '../record-alert';
import { RecordQuickActionsRenderer } from '../record-quick-actions';

beforeAll(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});

const page = (block: React.ReactElement, withheld: boolean) => (
  <RecordContextProvider objectName="order" recordId="o-1" data={{ id: 'o-1' }}>
    <ActionProvider>
      <RecordWritesWithheldContext.Provider value={withheld}>{block}</RecordWritesWithheldContext.Provider>
    </ActionProvider>
  </RecordContextProvider>
);

describe('record blocks draw no action on a record that is only read (objectstack#46763)', () => {
  it('record:quick_actions draws the others alone, and nothing once none is left', () => {
    const bar = (actions: unknown[]) => <RecordQuickActionsRenderer schema={{ actions, location: 'record_section' } as any} />;
    const { rerender, container } = render(page(bar([SUBMIT, PRINT]), false));
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Submit', 'Print']);
    rerender(page(bar([SUBMIT, PRINT]), true));
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Print']);
    rerender(page(bar([SUBMIT]), true));
    expect(container).toBeEmptyDOMElement();
  });

  it('record:alert keeps its words and drops its button', () => {
    const alert = <RecordAlertRenderer schema={{ properties: { title: 'Ready', body: 'Send it', action: { actionName: 'submit' } } } as any} />;
    const { rerender } = render(page(alert, false));
    expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled();
    rerender(page(alert, true));
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('Ready')).toBeInTheDocument();
    expect(screen.getByText('Send it')).toBeInTheDocument();
  });
});

describe('a block bound to a record of its own, on the page of such a record (objectstack#46763)', () => {
  it.each([
    ['another object', 'project', 'p-1', ['Submit', 'Print']],
    ['another record of the same object', 'order', 'o-2', ['Submit', 'Print']],
    ["the page's own record", 'order', 'o-1', ['Print']],
  ])('bound to %s', async (_what, object, id, offered) => {
    const ds = { find: vi.fn(async () => ({ data: [{ id }], total: 1 })), getObjectSchema: vi.fn(async (name: string) => ({ name, fields: {} })), onMutation: () => () => {} };
    render(
      <SchemaRendererProvider dataSource={ds as unknown as DataSource}>
        {page(<RecordQuickActionsRenderer schema={{ actions: [SUBMIT, PRINT], location: 'record_section', dataSource: { object, limit: 1 } } as any} />, true)}
      </SchemaRendererProvider>,
    );
    await screen.findByRole('button', { name: 'Print' });
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(offered);
  });
});

describe('record:related_list under such a record (objectstack#46763)', () => {
  const ROW_ACTIONS = [{ name: 'close', label: 'Close it', type: 'script', target: '1' }, { name: 'open_map', label: 'Open map', type: 'url', target: '/map' }];
  const TOOLBAR = [{ name: 'invite', label: 'Invite', type: 'script', target: '1' }, { name: 'guide', label: 'Guide', type: 'url', target: '/guide' }];
  const ADD = { label: 'Add existing', picker: { object: 'contact', valueField: 'id', labelField: 'name' }, linkField: 'person' };

  async function mount(handlers: Partial<RelatedRecordHandlers>, extra: Record<string, unknown> = {}, tab = false) {
    const ds = {
      find: vi.fn(async () => ({ data: [{ id: 'c1', name: 'Ada', account_id: 'a1' }], total: 1 })),
      getObjectSchema: vi.fn(async (name: string) => ({
        name,
        fields: { name: { type: 'text', label: 'Name' }, account_id: { type: 'lookup', reference: 'account' }, person: { type: 'lookup', reference: 'contact' } },
      })),
      delete: vi.fn(),
      batchTransaction: vi.fn(),
      onMutation: () => () => {},
    };
    const host = { rowActions: ROW_ACTIONS, onRowAction: vi.fn(), toolbarActions: TOOLBAR, onToolbarAction: vi.fn(), ...handlers };
    render(
      <SchemaRendererProvider dataSource={ds as unknown as DataSource}>
        <RecordContextProvider objectName="account" recordId="a1" dataSource={ds as never}>
          <RelatedRecordActionsProvider value={{ resolve: () => host as RelatedRecordHandlers }}>
            <RelatedListEnlargedContext.Provider value={tab}>
            <SchemaRenderer
              schema={{ type: 'record:related_list', properties: { objectName: 'member', title: 'Members', relationshipField: 'account_id', columns: ['name'], add: ADD, ...extra } } as never}
            />
            </RelatedListEnlargedContext.Provider>
          </RelatedRecordActionsProvider>
        </RecordContextProvider>
      </SchemaRendererProvider>,
    );
    await screen.findByText(tab ? /^grid/ : 'Ada');
  }
  const picker = () => screen.queryByRole('button', { name: 'Add existing' });
  const toolbar = () => screen.queryAllByTestId(/^related-toolbar-action-/).map((b) => b.textContent);
  /** The row menu's entries, or none where the row has no menu. */
  const rowMenu = async () => {
    const trigger = screen.queryByLabelText('Row actions');
    if (!trigger) return [];
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    return within(await screen.findByRole('menu')).getAllByRole('menuitem').map((item) => item.textContent);
  };

  it('withholds the picker alone and keeps the authored actions where the host says only that (objectstack#47355)', async () => {
    await mount({ addWithheld: true, rowEditWithheld: true });
    expect(picker()).toBeNull();
    expect(toolbar()).toEqual(['Invite', 'Guide']);
    // No fallback unlink either: it comes with the picker.
    expect(await rowMenu()).toEqual(['Close it', 'Open map']);
  });

  it('offers the picker, its unlink and every action where the host withholds nothing', async () => {
    await mount({});
    expect(picker()).toBeInTheDocument();
    expect(toolbar()).toEqual(['Invite', 'Guide']);
    expect(await rowMenu()).toEqual(['Close it', 'Open map', 'Delete']);
  });

  it('offers no picker, no unlink and no toolbar action on the parent; the rows keep their own actions', async () => {
    await mount({ parentWritesWithheld: true });
    expect(picker()).toBeNull();
    expect(toolbar()).toEqual(['Guide']);
    expect(await rowMenu()).toEqual(['Close it', 'Open map']);
  });

  it('offers no row action on a row that is written by the right to the parent', async () => {
    await mount({ parentWritesWithheld: true, rowWritesWithheld: true });
    expect(await rowMenu()).toEqual(['Open map']);
  });

  it('holds for the actions its author names too', async () => {
    await mount({ parentWritesWithheld: true, rowWritesWithheld: true }, { actions: ['submit', 'print'] });
    expect(toolbar()).toEqual(['Print']);
    expect(await rowMenu()).toEqual(['Print']);
    expect(screen.queryByText(/Submit/)).toBeNull();
  });

  it('as a tab: derives no Link existing under the parent, and edits no cell of a row written by the right to it', async () => {
    ComponentRegistry.register('object-grid', ((props: { schema: { editable?: boolean } }) => <p>grid {props.schema.editable ? 'edits' : 'reads'}</p>) as never);
    const link = () => screen.queryByRole('button', { name: 'Link existing' });
    await mount({}, { add: undefined }, true);
    expect(link()).toBeInTheDocument();
    expect(screen.getByText('grid edits')).toBeInTheDocument();
    cleanup();
    await mount({ parentWritesWithheld: true }, { add: undefined }, true);
    expect(link()).toBeNull();
    expect(screen.getByText('grid edits')).toBeInTheDocument();
    cleanup();
    await mount({ parentWritesWithheld: true, rowWritesWithheld: true }, { add: undefined }, true);
    expect(screen.getByText('grid reads')).toBeInTheDocument();
  });
});
