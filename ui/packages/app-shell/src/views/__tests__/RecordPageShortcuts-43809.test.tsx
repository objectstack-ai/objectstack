// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * New task and New note about the record on screen, and its single keys `E`,
 * `T` and `N` (objectstack#43809).
 *
 * Pinned against the real `RelatedRecordActionsBridge` (whose verdict and form
 * address these are), the real palette and the real keyboard-shortcuts dialog.
 * The record view itself is a stand-in that wires them as `RecordDetailView`
 * does; `RecordDetailView.harness` pins that wiring.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

let principal: Record<string, boolean> = {};
vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return {
    ...actual,
    usePermissions: () => ({
      isLoaded: true,
      getObjectApiOperations: () => undefined,
      can: (name: string, action: string) => principal[`${name}.${action}`] ?? true,
      checkField: () => true,
    }),
  };
});
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' }, activeOrganization: null }),
}));

// Reached through a dynamic import by the console sources under test: its first
// load is paid here, at collection (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@object-ui/plugin-detail';
import { useReportDrawnHeaderActions } from '@object-ui/components';
import { I18nProvider } from '@object-ui/i18n';
import { ActionProvider, InlineEditProvider, MetadataCtx, useInlineEdit } from '@object-ui/react';
import { CommandPalette } from '../../chrome/CommandPalette';
import { KeyboardShortcutsDialog } from '../../chrome/KeyboardShortcutsDialog';
import { useRecordScope } from '../../chrome/recordScopes';
import { CommandPaletteProvider } from '../../context/CommandPaletteProvider';
import { FavoritesProvider } from '../../context/FavoritesProvider';
import { RecentItemsProvider } from '../../context/RecentItemsProvider';
import { deriveRelatedLists } from '../../utils/deriveRelatedLists';
import { RecordPageShortcuts } from '../RecordPageShortcuts';
import { RelatedRecordActionsBridge } from '../RelatedRecordActionsBridge';

const pointer = {
  title: { type: 'text', label: 'Title' },
  object_name: { type: 'text', label: 'Related Object' },
  record_id: { type: 'text', label: 'Related To', referenceVia: 'object_name' },
};
const TASK = { name: 'sys_task', label: 'Task', icon: 'square-check', fields: pointer };
const NOTE = { name: 'sys_note', label: 'Note', icon: 'notebook-pen', fields: pointer };
const DEAL = { name: 'deal', label: 'Deal', fields: { name: { type: 'text' } }, relatedLists: ['sys_task', 'sys_note'] };
const PLAIN = { name: 'plain', label: 'Plain', fields: { name: { type: 'text' } } };
const OBJECTS = [DEAL, PLAIN, TASK, NOTE];
const CRM = { name: 'crm', label: 'CRM', navigation: [] };

const ran = vi.fn();

function EnterInlineEdit() {
  const inline = useInlineEdit();
  return <button type="button" onClick={() => inline?.enter()}>edit inline</button>;
}

function RecordView({ object = DEAL, id, embedded = false, editing = false, editOff = false, noEdit = false }: {
  object?: typeof DEAL | typeof PLAIN; id: string; embedded?: boolean; editing?: boolean; editOff?: boolean; noEdit?: boolean;
}) {
  const actions = useRecordScope({ appSegment: 'crm', objectName: object.name, recordId: id, title: `Record ${id}` }, embedded);
  useReportDrawnHeaderActions(actions, [
    { key: 'quote', label: 'Generate quote', disabled: false, run: () => ran('quote', id) },
    ...(noEdit ? [] : [{ key: 'sys_edit', label: 'Edit', disabled: editOff, run: () => ran('edit', id) }]),
    { key: 'sys_delete', label: 'Delete', disabled: false, run: () => ran('delete', id) },
  ], 0);
  return (
    <div {...(embedded ? { role: 'dialog', 'aria-label': 'drawer' } : {})}>
      <InlineEditProvider canEdit>
        <RelatedRecordActionsBridge appName="crm" objects={OBJECTS} dataSource={{}} parentObjectName={object.name} parentRecordId={id} parentRecord={{ id }}>
          <RecordPageShortcuts actions={actions} recordId={id} relations={deriveRelatedLists(object as never, OBJECTS as never)} objects={OBJECTS} editing={editing} />
        </RelatedRecordActionsBridge>
        <EnterInlineEdit />
        <input aria-label={`field ${id}`} />
        <button type="button">plain button {id}</button>
      </InlineEditProvider>
    </div>
  );
}

function Address() {
  const { pathname, search } = useLocation();
  return <output data-testid="address">{`${pathname}${search}`}</output>;
}

function mount(page: React.ReactNode, path = '/apps/crm/deal/record/D1') {
  const metadata = {
    apps: [CRM], objects: [], dashboards: [], reports: [], pages: [],
    loading: false, error: null, refresh: async () => {}, invalidate: () => {},
    ensureType: async () => [], getItem: async () => null, getItemsByType: () => [], getTypeStatus: () => 'ready' as const,
  };
  const ds = { find: vi.fn(async () => ({ data: [] })), findOne: vi.fn(async () => null) };
  const tree = (content: React.ReactNode) => (
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
    <MetadataCtx.Provider value={metadata as never}>
      <FavoritesProvider>
        <RecentItemsProvider>
          <MemoryRouter initialEntries={[path]}>
            <CommandPaletteProvider>
              <ActionProvider>{content}</ActionProvider>
              <Address />
              <KeyboardShortcutsDialog />
              <CommandPalette apps={[CRM]} activeApp={CRM} objects={OBJECTS} onAppChange={() => {}} dataSource={ds} />
            </CommandPaletteProvider>
          </MemoryRouter>
        </RecentItemsProvider>
      </FavoritesProvider>
    </MetadataCtx.Provider>
    </I18nProvider>
  );
  const view = render(tree(page));
  return { rerender: (next: React.ReactNode) => view.rerender(tree(next)) };
}

const openPalette = () => fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
const press = (key: string, target: Element | Document = document.body, extra: object = {}) => fireEvent.keyDown(target, { key, ...extra });
const rows = () => screen.queryAllByTestId('palette-current-page-action');
const labels = () => rows().map((row) => row.querySelector('.truncate')?.textContent);
const hints = () => rows().map((row) => row.querySelector('[data-testid="palette-current-page-shortcut"]')?.textContent ?? '');
const chip = () => screen.queryByTestId('palette-context-chip')?.textContent;
/** The record form the console opens, off the address: its object and its link. */
const form = () => {
  const sp = new URLSearchParams(screen.getByTestId('address').textContent!.split('?')[1] ?? '');
  return sp.get('form') ? { form: sp.get('form'), object: sp.get('formObject'), link: sp.getAll('formLink') } : null;
};
const listed = async () => {
  press('?', document.body, { shiftKey: true });
  const dialog = await screen.findByRole('dialog');
  return dialog.textContent ?? '';
};

beforeEach(() => {
  principal = {};
  ran.mockClear();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('objectstack#43809 — New task and New note about the record', () => {
  it('stand after Edit in the palette, each key beside its row', async () => {
    mount(<RecordView id="D1" />);
    openPalette();
    await waitFor(() => expect(labels()).toEqual(['Generate quote', 'Edit', 'New Task', 'New Note', 'Delete']));
    expect(hints()).toEqual(['', 'E', 'T', 'N', '']);
    expect(chip()).toBe('Record D1');
  });

  it('open the form with this record linked, both halves of the pair', async () => {
    mount(<RecordView id="D1" />);
    openPalette();
    await waitFor(() => expect(rows()).toHaveLength(5));
    fireEvent.click(rows()[2]);
    await waitFor(() => expect(form()).toEqual({ form: 'new', object: 'sys_task', link: ['record_id:D1', 'object_name:deal'] }));
  });

  it('a user who may not create tasks sees no row, and T does nothing', async () => {
    principal = { 'sys_task.create': false };
    mount(<RecordView id="D1" />);
    press('t');
    expect(form()).toBeNull();
    openPalette();
    await waitFor(() => expect(labels()).toEqual(['Generate quote', 'Edit', 'New Note', 'Delete']));
  });

  it('an object that lists neither offers neither', async () => {
    mount(<RecordView object={PLAIN} id="P1" />, '/apps/crm/plain/record/P1');
    press('t');
    press('n');
    expect(form()).toBeNull();
    openPalette();
    await waitFor(() => expect(labels()).toEqual(['Generate quote', 'Edit', 'Delete']));
  });
});

describe('objectstack#43809 — E, T and N', () => {
  it('E runs Edit, T and N open the linked forms', async () => {
    mount(<RecordView id="D1" />);
    press('e');
    expect(ran.mock.calls).toEqual([['edit', 'D1']]);
    press('t');
    await waitFor(() => expect(form()?.object).toBe('sys_task'));
    press('n');
    await waitFor(() => expect(form()).toEqual({ form: 'new', object: 'sys_note', link: ['record_id:D1', 'object_name:deal'] }));
  });

  it('E does nothing while Edit is off, or not drawn', () => {
    const { rerender } = mount(<RecordView id="D1" editOff />);
    press('e');
    rerender(<RecordView id="D1" noEdit />);
    press('e');
    expect(ran).not.toHaveBeenCalled();
    rerender(<RecordView id="D1" />);
    press('e');
    expect(ran).toHaveBeenCalledTimes(1);
  });

  it('only type in a text field, and do nothing with a modifier or on a repeat', () => {
    mount(<RecordView id="D1" />);
    for (const key of ['e', 't', 'n']) {
      press(key, screen.getByLabelText('field D1'));
      press(key, document.body, { ctrlKey: true });
      press(key, document.body, { metaKey: true });
      press(key, document.body, { altKey: true });
      press(key, document.body, { shiftKey: true });
      press(key, document.body, { repeat: true });
    }
    expect(ran).not.toHaveBeenCalled();
    expect(form()).toBeNull();
    // CONTROL: a plain button owns no letter.
    press('e', screen.getByText('plain button D1'));
    expect(ran).toHaveBeenCalledTimes(1);
  });

  it('do nothing during an inline edit or in the edit state, whose sheet and rows drop them', async () => {
    const { rerender } = mount(<RecordView id="D1" />);
    fireEvent.click(screen.getByText('edit inline'));
    for (const key of ['e', 't', 'n']) press(key);
    expect(ran).not.toHaveBeenCalled();
    expect(form()).toBeNull();
    openPalette();
    await waitFor(() => expect(rows()).toHaveLength(5));
    expect(hints().join('')).toBe('');
    rerender(<RecordView key="again" id="D1" editing />);
    press('t');
    expect(form()).toBeNull();
  });

  it('do nothing while a dialog is open', async () => {
    mount(<><RecordView id="D1" /><div role="alertdialog"><button type="button">Cancel</button></div></>);
    for (const key of ['e', 't', 'n']) press(key, screen.getByText('Cancel'));
    expect(ran).not.toHaveBeenCalled();
    expect(form()).toBeNull();
  });

  it('with a drawer open over the page they act on the drawer\'s record, and the palette lists it; closing gives them back', async () => {
    // Mounted together, as an address that opens the page with its drawer does.
    const { rerender } = mount(<><RecordView id="D2" embedded /><RecordView id="D1" /></>);
    press('e');
    expect(ran.mock.calls).toEqual([['edit', 'D2']]);
    openPalette();
    await waitFor(() => expect(chip()).toBe('Record D2'));
    expect(rows()).toHaveLength(5);
    openPalette();
    rerender(<><RecordView id="D1" /></>);
    await waitFor(() => expect(document.querySelector('[cmdk-input]')).toBeNull());
    ran.mockClear();
    press('e');
    expect(ran.mock.calls).toEqual([['edit', 'D1']]);
  });

  it('over a list, the drawer\'s record stands above the list\'s own rows', async () => {
    mount(<RecordView id="D2" embedded />, '/apps/crm/deal');
    openPalette();
    await waitFor(() => expect(rows()).toHaveLength(5));
    const headings = Array.from(document.querySelectorAll('[cmdk-group-heading]')).map((el) => el.textContent);
    expect(headings.slice(0, 2)).toEqual(['This record', 'Current view']);
  });

  it('are in the ? sheet while they answer, and only then', async () => {
    principal = { 'sys_note.create': false };
    mount(<RecordView id="D1" />);
    const sheet = await listed();
    expect(sheet).toContain('Edit the record');
    expect(sheet).toContain('New task about the record');
    expect(sheet).not.toContain('New note about the record');
    cleanup();
    mount(null, '/apps/crm/deal');
    expect(await listed()).not.toContain('Edit the record');
  });
});
