// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#48028 — the record panel beside a list keeps what is typed in it.
 * Every way out lets the press end first, so a field edited in place saves, and
 * asks about what is still unsaved then. On Cancel the panel stays on its
 * record. With nothing unsaved the way out runs within the press.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
// `ObjectView` reaches these through dynamic imports: pay their load at
// collection, never inside a case's clocked window (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import { render, cleanup, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';


vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  // Stable identities — `ListView` names `perms` in its fetch dependencies.
  const perms = {
    check: () => ({ allowed: true }),
    checkField: () => true,
    getFieldPermissions: () => [],
    getRowFilter: () => undefined,
    getObjectApiOperations: () => undefined,
    roles: [],
    isLoaded: false,
    hasCapabilities: () => true,
    can: () => true,
    cannot: () => false,
  };
  const fieldPerms = { canRead: () => true, canWrite: () => true, permissions: [] };
  return { ...actual, usePermissions: () => perms, useFieldPermissions: () => fieldPerms };
});

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada' }, activeOrganization: null }),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
  createAuthenticatedFetch: () => vi.fn(),
}));

vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRealtimeSubscription: () => ({ lastMessage: null }),
  useConflictResolution: () => ({ hasConflicts: false, resolveAllConflicts: () => {} }),
}));

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(), error: vi.fn(), info: vi.fn(),
    warning: vi.fn(), loading: vi.fn(), dismiss: vi.fn(),
  }),
}));

vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));
// The record body holds what the case says it does, as the record's own scope
// registers it. `saves`: a field edited in place, which the press that leaves
// saves once its click has ended. `refused`: a value nothing saves.
const held = vi.hoisted(() => ({ kind: 'none' as 'none' | 'saves' | 'refused', saved: [] as string[] }));
vi.mock('./RecordDetailView', async () => {
  const { createElement, useContext, useEffect } = await import('react');
  const { HeldByPaneContext, registerUnsavedEdits } = await import('../chrome/unsavedEdits');
  const RecordDetailView = ({ recordIdOverride: id }: { recordIdOverride?: string }) => {
    const inPane = useContext(HeldByPaneContext);
    useEffect(() => {
      if (held.kind === 'none' || id !== 'r1') return undefined;
      const release = registerUnsavedEdits('Leave? Unsaved changes.', { inPane });
      const save = () => setTimeout(() => {
        held.saved.push(id);
        release();
      }, 0);
      if (held.kind === 'saves') document.addEventListener('click', save, { capture: true, once: true });
      return () => {
        document.removeEventListener('click', save, { capture: true });
        release();
      };
    }, [id, inPane]);
    return createElement('p', null, `body of ${id}`);
  };
  return { RecordDetailView };
});

vi.mock('./metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => ({ save: vi.fn(async () => ({})), get: vi.fn(async () => null) }),
}));

import { ObjectView } from './ObjectView';
import { ExpressionProvider } from '../providers/ExpressionProvider';

const OBJECT_NAME = 'duly_task';
const VIEW_ID = `${OBJECT_NAME}.all`;
const ROWS = [
  { id: 'r1', name: 'Alpha', status: 'Open', priority: 'High', owner_name: 'Ada', due: 'Mon' },
  { id: 'r2', name: 'Beta', status: 'Done', priority: 'Low', owner_name: 'Bo', due: 'Tue' },
  { id: 'r3', name: 'Gamma', status: 'Open', priority: 'Mid', owner_name: 'Cy', due: 'Wed' },
];
const objects = [
  {
    name: OBJECT_NAME,
    label: 'Task',
    fields: {
      id: { type: 'text', label: 'Id' },
      name: { type: 'text', label: 'Name' },
      status: { type: 'text', label: 'Status' },
      priority: { type: 'text', label: 'Priority' },
      owner_name: { type: 'text', label: 'Owner' },
      due: { type: 'text', label: 'Due' },
    },
    listViews: {
      [VIEW_ID]: { name: VIEW_ID, label: 'Everything', type: 'grid', columns: ['name', 'status', 'priority', 'owner_name', 'due'] },
    },
  },
];

function LocationProbe() {
  const location = useLocation();
  return (
    <>
      <output data-testid="location-pathname">{location.pathname}</output>
      <output data-testid="location-search">{location.search}</output>
    </>
  );
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => {});
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  );
});

afterEach(() => {
  cleanup();
  held.kind = 'none';
  held.saved = [];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

async function openPage(search = '?recordId=r1') {
  const dataSource = {
    find: vi.fn(async () => ({ data: ROWS, total: ROWS.length })),
    findOne: vi.fn(async () => null),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
    getObjectSchema: vi.fn(async (name: string) => objects.find((o) => o.name === name) ?? null),
  } as never;
  window.history.replaceState(null, '', `/apps/demo/${OBJECT_NAME}/view/${VIEW_ID}`);
  render(
    <I18nProvider instance={createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false })}>
      <ExpressionProvider user={{ id: 'u1', name: 'Ada', profile: 'user' }}>
        <MemoryRouter initialEntries={[`/apps/demo/${OBJECT_NAME}/view/${VIEW_ID}${search}`]}>
          <Routes>
            <Route
              path="/apps/:appName/:objectName/view/:viewId"
              element={<ObjectView dataSource={dataSource} objects={objects} onEdit={() => {}} />}
            />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </ExpressionProvider>
    </I18nProvider>,
  );
  await screen.findByText('Gamma', undefined, { timeout: 5000 });
  await screen.findByText('body of r1', undefined, { timeout: 5000 });
  // The list reports its rows; the drawer's ↑ ↓ step through them.
  await waitFor(() => expect((screen.getByRole('button', { name: 'Next record' }) as HTMLButtonElement).disabled).toBe(false));
}

const search = () => screen.getByTestId('location-search').textContent;
const pathname = () => screen.getByTestId('location-pathname').textContent;
const rowOf = (name: string) => screen.getByText(name).closest('tr') as HTMLElement;
/** The row's 「在侧边打开」 icon beside its name. */
const openInPanel = (name: string) => within(rowOf(name)).getByTestId('record-open-in-panel');

const ask = vi.fn(() => false);
beforeEach(() => {
  ask.mockReset();
  ask.mockReturnValue(false);
  vi.stubGlobal('confirm', ask);
});

/** The one macrotask a way out waits for, and what it draws. */
const pressEnded = () => act(async () => {
  // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- yields the one macrotask the question waits for
  await new Promise((settle) => setTimeout(settle, 0));
  // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- and the save queued with it
  await new Promise((settle) => setTimeout(settle, 0));
});
const pane = () => screen.getByRole('dialog');
const WAYS_OUT: ReadonlyArray<[string, () => HTMLElement, () => void]> = [
  ['the close button', () => within(pane()).getAllByRole('button', { name: 'Close' })[0], () => expect(search()).toBe('')],
  ["the list's name", () => within(pane()).getByRole('button', { name: 'Everything' }), () => expect(search()).toBe('')],
  ['Open as full page', () => within(pane()).getByRole('button', { name: 'Open as full page' }), () => expect(pathname()).toBe(`/apps/demo/${OBJECT_NAME}/record/r1`)],
  ['Next record', () => within(pane()).getByRole('button', { name: 'Next record' }), () => expect(search()).toBe('?recordId=r2')],
  ["another row's side-panel icon", () => openInPanel('Gamma'), () => expect(search()).toBe('?recordId=r3')],
];

describe.each(WAYS_OUT)('objectstack#48028 — %s', (_name, button, left) => {
  it('leaves only after a field edited in place has saved, and asks nothing', async () => {
    held.kind = 'saves';
    await openPage();
    fireEvent.click(button());
    expect(search()).toBe('?recordId=r1');
    await pressEnded();
    expect(held.saved).toEqual(['r1']);
    expect(ask).not.toHaveBeenCalled();
    left();
  });

  it('asks once about a value that is still unsaved: Cancel keeps the panel, OK leaves', async () => {
    held.kind = 'refused';
    await openPage();
    fireEvent.click(button());
    await pressEnded();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenCalledWith('Leave? Unsaved changes.');
    expect(search()).toBe('?recordId=r1');
    expect(screen.getByText('body of r1')).toBeTruthy();

    ask.mockReturnValue(true);
    fireEvent.click(button());
    await pressEnded();
    expect(ask).toHaveBeenCalledTimes(2);
    left();
  });

  it('leaves within the press when nothing is unsaved', async () => {
    await openPage();
    fireEvent.click(button());
    left();
    expect(ask).not.toHaveBeenCalled();
  });
});
