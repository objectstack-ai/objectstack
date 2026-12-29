/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
// `ObjectView` reaches a dynamic `import('@objectstack/lint')`: pay its load at
// collection, never inside a case's clocked window (`check:test-source-alias`).
import '@objectstack/lint';
// Loaded here, not inside a clocked case: the source reaches each through a dynamic import.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { toast } from 'sonner';
import { __clearObjectTransferVerdicts } from './changeOwner';
import { setSeveralCompanies } from '@object-ui/core';
import { createI18n, I18nProvider } from '@object-ui/i18n';
// Module scope, per AGENTS.md's test-discipline rule: the param dialog reaches
// its widgets through `React.lazy` factories inside `@object-ui/fields`.
import '@object-ui/fields';

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  // Stable identities — `ListView` names `perms` in its fetch dependencies.
  const perms = {
    // This user may edit but not delete: no bulk Delete, so nothing but
    // Change Owner could give the rows a selection.
    check: (_object: string, operation?: string) => ({ allowed: operation !== 'delete' }),
    checkField: () => true,
    getFieldPermissions: () => [],
    getRowFilter: () => undefined,
    getObjectApiOperations: () => undefined,
    roles: [],
    isLoaded: false,
    hasCapabilities: () => true,
    can: (_object: string, grant?: string) => grant !== 'delete',
    cannot: (_object: string, grant?: string) => grant === 'delete',
  };
  const fieldPerms = { canRead: () => true, canWrite: () => true, permissions: [] };
  return { ...actual, usePermissions: () => perms, useFieldPermissions: () => fieldPerms };
});

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Sales Manager' }, activeOrganization: { id: 'org1', name: 'Acme' } }),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
  createAuthenticatedFetch: () => (url: string, init?: RequestInit) => fetch(url, init),
}));

vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRealtimeSubscription: () => ({ lastMessage: null }),
  useConflictResolution: () => ({ hasConflicts: false, resolveAllConflicts: () => {} }),
}));

vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));
vi.mock('./RecordDetailView', () => ({ RecordDetailView: () => null }));

vi.mock('./metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => ({ save: vi.fn(async () => ({})), get: vi.fn(async () => null) }),
}));

import { ObjectView } from './ObjectView';
import { ExpressionProvider } from '../providers/ExpressionProvider';
import { ConsoleToaster } from '../chrome/ConsoleToaster';

/**
 * objectstack#35403 — the list's bulk Change Owner is reachable for a user who
 * holds transfer but not delete, on an object with no authored bulk actions.
 *
 * The page asks the object-level `transfer` verdict only once a selection is
 * open, so the rows must take a selection before that answer exists: wherever
 * the object offers the action (structure and switch, read client-side), the
 * grid draws its checkboxes; the verdict asked on the first tick decides
 * whether the bar draws the entry. Opening the list asks nothing.
 */

const OBJECTS = [
  {
    name: 'crm_deal',
    label: 'Deal',
    pluralLabel: 'Deals',
    fields: {
      id: { type: 'text', label: 'Id' },
      name: { type: 'text', label: 'Name' },
    },
    listViews: { all: { name: 'all', label: 'All Deals', type: 'grid', columns: ['name'] } },
  },
];

const DEALS = [
  { id: 'deal_1', name: 'Alpha' },
  { id: 'deal_2', name: 'Beta' },
];

let transferAsks: unknown[];

afterEach(() => {
  act(() => { toast.dismiss(); });
  cleanup();
  vi.unstubAllGlobals();
  __clearObjectTransferVerdicts();
  window.history.replaceState(null, '', '/');
});

function mountDeals(allowed: boolean, objects: any[] = OBJECTS, viewId = 'all') {
  transferAsks = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { body?: string }) => {
    if (String(url).endsWith('/api/v1/security/explain')) {
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (body.operation === 'transfer' && body.recordId === undefined && body.recordIds === undefined) {
        transferAsks.push(body);
        return new Response(JSON.stringify({ allowed }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
    }
    return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
  const i18n = createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false });
  const dataSource = {
    find: vi.fn(async () => ({ data: DEALS, total: DEALS.length })),
    findOne: vi.fn(async () => null),
    getObjectSchema: vi.fn(async (name: string) => objects.find((o) => o.name === name) ?? null),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
  } as never;
  return render(
    <I18nProvider instance={i18n}>
      <ConsoleToaster />
      <ExpressionProvider user={{ id: 'u1', name: 'Sales Manager' }}>
        <MemoryRouter initialEntries={[`/apps/crm/crm_deal/view/${viewId}`]}>
          <Routes>
            <Route
              path="/apps/:appName/:objectName/view/:viewId"
              element={<ObjectView dataSource={dataSource} objects={objects} onEdit={() => {}} />}
            />
          </Routes>
        </MemoryRouter>
      </ExpressionProvider>
    </I18nProvider>,
  );
}

async function rowBoxes(): Promise<HTMLElement[]> {
  return waitFor(() => {
    const found = Array.from(document.querySelectorAll('tbody [role="checkbox"]')) as HTMLElement[];
    expect(found, 'the rows take a selection').toHaveLength(DEALS.length);
    return found;
  }, { timeout: 5000 });
}

/** Every bulk entry the bar carries, its More included. */
async function barNames(): Promise<string[]> {
  const bar = await screen.findByTestId('bulk-actions-bar', undefined, { timeout: 5000 });
  const names = within(bar).queryAllByTestId(/^bulk-action-/).map((el) => el.getAttribute('data-testid')!.slice('bulk-action-'.length));
  const more = within(bar).queryByTestId('selection-actions-more');
  if (more) {
    await act(async () => { fireEvent.pointerDown(more, { button: 0, ctrlKey: false, pointerType: 'mouse' }); });
    const menu = await screen.findByRole('menu');
    names.push(...within(menu).queryAllByTestId(/^row-context-bulk-/).map((el) => el.getAttribute('data-testid')!.slice('row-context-bulk-'.length)));
    await act(async () => { fireEvent.keyDown(menu, { key: 'Escape' }); });
  }
  return names;
}

/** Tick both rows: on a list page the bar's bulk entries are a multi-row selection's. */
async function tickBoth(boxes: HTMLElement[]): Promise<void> {
  for (const box of boxes) await act(async () => { fireEvent.click(box); });
}

describe('objectstack#35403 — bulk Change Owner is reachable without bulk Delete or authored bulk actions', () => {
  it('transfer, no delete, no authored bulk actions: checkboxes on open with no request; the first tick asks once and draws Change Owner', async () => {
    mountDeals(true);
    const boxes = await rowBoxes();
    await act(async () => {});
    expect(transferAsks, 'opening the list asks nothing').toEqual([]);

    await tickBoth(boxes);
    await waitFor(() => expect(transferAsks).toHaveLength(1), { timeout: 5000 });
    await act(async () => {});
    const names = await barNames();
    expect(names).toContain('sys_change_owner');
    expect(names, 'this user has no bulk Delete').not.toContain('delete');
    expect(transferAsks).toEqual([{ object: 'crm_deal', operation: 'transfer' }]);
  });

  it('a refused transfer verdict: the rows still select, and the bar draws no Change Owner', async () => {
    mountDeals(false);
    await tickBoth(await rowBoxes());
    await waitFor(() => expect(transferAsks).toHaveLength(1), { timeout: 5000 });
    await act(async () => {});
    expect(await barNames()).not.toContain('sys_change_owner');
  });

  it('CONTROL: an object that does not offer Change Owner draws no checkboxes and asks nothing', async () => {
    mountDeals(true, [{ ...OBJECTS[0], ownership: 'none' }]);
    await screen.findByText('Alpha', undefined, { timeout: 5000 });
    await act(async () => {});
    expect(document.querySelectorAll('tbody [role="checkbox"]')).toHaveLength(0);
    expect(transferAsks).toEqual([]);
  });
});

/**
 * objectstack#36395 — bulk Change Owner is the grid's: a layout that selects no
 * rows says so in one line, to the reader the grid would offer it to. The
 * object-level `transfer` verdict is asked while such a layout is on screen.
 */
describe('objectstack#36395 — a kanban says plainly that bulk Change Owner is in the grid', () => {
  const BOARD_OBJECTS = [
    {
      ...OBJECTS[0],
      fields: {
        ...OBJECTS[0].fields,
        stage: { type: 'select', label: 'Stage', options: [{ label: 'Open', value: 'open' }, { label: 'Won', value: 'won' }] },
      },
      listViews: {
        ...OBJECTS[0].listViews,
        board: { name: 'board', label: 'Board', type: 'kanban', columns: ['name'], kanban: { groupByField: 'stage' } },
      },
    },
  ];
  const note = () => screen.queryByTestId('object-view-bulk-change-owner-grid-only');

  it('a kanban, with the object offering Change Owner and the transfer verdict allowing it: the note is drawn', async () => {
    mountDeals(true, BOARD_OBJECTS, 'board');
    const drawn = await screen.findByTestId('object-view-bulk-change-owner-grid-only', undefined, { timeout: 5000 });
    expect(drawn.textContent).toBe('To change the owner of several records at once, switch to a grid view.');
    expect(transferAsks).toEqual([{ object: 'crm_deal', operation: 'transfer' }]);
  });

  it('a kanban, with the transfer verdict refused: no note', async () => {
    mountDeals(false, BOARD_OBJECTS, 'board');
    await waitFor(() => expect(transferAsks).toHaveLength(1), { timeout: 5000 });
    await act(async () => {});
    expect(note()).toBeNull();
  });

  it('a grid, with the transfer verdict allowing it: no note, and nothing asked on open', async () => {
    mountDeals(true, BOARD_OBJECTS, 'all');
    await rowBoxes();
    await act(async () => {});
    expect(note()).toBeNull();
    expect(transferAsks).toEqual([]);
  });

  it('CONTROL: a kanban of an object that does not offer Change Owner: no note, and nothing asked', async () => {
    mountDeals(true, [{ ...BOARD_OBJECTS[0], ownership: 'none' }], 'board');
    // The page is drawn on the board view (its tab is on screen); the note's
    // inputs are the object and the layout, both read on this render.
    await screen.findAllByText('Board', undefined, { timeout: 5000 });
    await act(async () => {});
    expect(note()).toBeNull();
    expect(transferAsks).toEqual([]);
  });
});

/**
 * objectstack#44086 — the list's Move to Another Company is reached as Change
 * Owner is, by the same one question, and only where the records' company is
 * shown: an organization with two companies or more.
 */
describe('objectstack#44086 — bulk Move to Another Company on the list', () => {
  const WITH_COMPANY = [{
    ...OBJECTS[0],
    // Change Owner is off here, so the move alone gives the rows a selection.
    userActions: { transfer: false },
    fields: {
      ...OBJECTS[0].fields,
      owning_company_id: { type: 'lookup', label: 'Owning Company', reference: 'sys_business_unit', system: true, readonly: true, hidden: true },
    },
  }];
  afterEach(() => setSeveralCompanies(false));

  it('with two companies: the first tick asks the transfer verdict once, and the entry opens the dialog', async () => {
    setSeveralCompanies(true);
    mountDeals(true, WITH_COMPANY);
    const boxes = await rowBoxes();
    expect(transferAsks, 'opening the list asks nothing').toEqual([]);
    await tickBoth(boxes);
    await waitFor(() => expect(transferAsks).toEqual([{ object: 'crm_deal', operation: 'transfer' }]), { timeout: 5000 });
    await act(async () => {});
    const names = await barNames();
    expect(names).toContain('sys_move_company');
    expect(names).not.toContain('sys_change_owner');
  });

  it('a refused transfer verdict, or fewer than two companies: no entry', async () => {
    setSeveralCompanies(true);
    mountDeals(false, WITH_COMPANY);
    await tickBoth(await rowBoxes());
    await waitFor(() => expect(transferAsks).toHaveLength(1), { timeout: 5000 });
    await act(async () => {});
    expect(await barNames()).not.toContain('sys_move_company');
    cleanup();
    __clearObjectTransferVerdicts();
    setSeveralCompanies(false);
    mountDeals(true, WITH_COMPANY);
    await screen.findByText('Alpha', undefined, { timeout: 5000 });
    await act(async () => {});
    expect(document.querySelectorAll('tbody [role="checkbox"]')).toHaveLength(0);
    expect(transferAsks).toEqual([]);
  });
});
