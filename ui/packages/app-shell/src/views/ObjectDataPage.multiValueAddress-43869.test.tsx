// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43869 — a menu entry that filters on a field that holds several
 * values opened a page whose query the server refused. Pinned on the real page
 * and the real `ListView`: what every read asks, and what the chip says.
 */
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

// One answer object per hook: the page keys its conditions on `canRead`.
const answers = vi.hoisted(() => ({
  permissions: {
    check: () => ({ allowed: true }), checkField: () => true, getFieldPermissions: () => [], getRowFilter: () => undefined,
    getObjectApiOperations: () => undefined, roles: [], isLoaded: false, hasCapabilities: () => true, can: () => true, cannot: () => false,
  },
  fields: { canRead: () => true, canWrite: () => true, permissions: [] },
  auth: { user: { id: 'u1', name: 'Ada' }, activeOrganization: null },
}));
vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => answers.permissions,
  useFieldPermissions: () => answers.fields,
}));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => answers.auth,
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
  createAuthenticatedFetch: () => vi.fn(),
}));
vi.mock('./RecordDetailView', () => ({ RecordDetailView: () => null }));
vi.mock('./CreateViewDialog', () => ({ CreateViewDialog: () => null }));
vi.mock('./metadata-admin/useMetadata', () => ({ useMetadataClient: () => ({}) }));

import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
// The page reaches these through dynamic imports: their load is paid here.
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import { ObjectDataPage, buildSaveAsViewSpec } from './ObjectDataPage';
import { askMembershipOnMultiValueFields } from './multiValueAddressFilter';
import { ExpressionProvider } from '../providers/ExpressionProvider';

const OBJECT_NAME = 'ticket_43869';
const ACCOUNT = 'account_43869';
const OPTIONS = [{ value: 'urgent', label: 'Urgent' }, { value: 'later', label: 'Later' }];
const TICKET = {
  name: OBJECT_NAME,
  label: 'Ticket',
  managedBy: 'platform',
  fields: {
    name: { type: 'text', label: 'Name' },
    marks: { type: 'multiselect', label: 'Marks', options: OPTIONS },
    accounts: { type: 'lookup', multiple: true, label: 'Accounts', reference: ACCOUNT },
    people: { type: 'user', multiple: true, label: 'People' },
    status: { type: 'select', label: 'Status', options: OPTIONS },
    owner: { type: 'user', label: 'Owner' },
    client: { type: 'lookup', label: 'Client', reference: ACCOUNT },
  },
};
const OBJECTS = [TICKET, { name: ACCOUNT, label: 'Account', fields: { name: { type: 'text', label: 'Name' } } }];
const EN = { defaultLanguage: 'en', detectBrowserLanguage: false };

function openAt(condition: Record<string, string>, objects: unknown[] = OBJECTS, own: Record<string, string> = {}) {
  const find = vi.fn(async (object: string, _query?: { $filter?: unknown }) =>
    object === ACCOUNT ? { data: [{ id: 'a1', name: 'Globex' }], total: 1 } : { data: [{ id: 't1', name: 'T' }], total: 1 });
  const dataSource = {
    find, findOne: vi.fn(async () => null), create: vi.fn(), update: vi.fn(), delete: vi.fn(),
    getObjectSchema: vi.fn(async (object: string) => structuredClone(OBJECTS.find((o) => o.name === object))),
  };
  // As `NavigationRenderer` writes a menu entry's `filters`.
  const search = new URLSearchParams([...Object.entries(condition).map(([field, value]) => [`filter[${field}]`, value]), ...Object.entries(own)]);
  const page = (known: unknown[]) => (
    <I18nProvider config={EN}>
      <ExpressionProvider user={{ id: 'u1', name: 'Ada', profile: 'admin' }}>
        <MemoryRouter initialEntries={[`/apps/demo/${OBJECT_NAME}/data?${search}`]}>
          <Routes>
            <Route path="/apps/:appName/:objectName/data" element={<ObjectDataPage dataSource={dataSource} objects={known} />} />
          </Routes>
        </MemoryRouter>
      </ExpressionProvider>
    </I18nProvider>
  );
  const { rerender } = render(page(objects));
  return {
    asked: () => find.mock.calls.filter(([object]) => object === OBJECT_NAME).map(([, query]) => query?.$filter),
    learn: () => rerender(page(OBJECTS)),
  };
}
const chip = (field: string) => screen.getByTestId(`object-data-remove-filter-${field}`).previousElementSibling?.textContent;
const CONTAINS = (builtInLocales as unknown as Record<string, { filterBuilder: { operators: { contains: string } } }>).en.filterBuilder.operators.contains;

beforeEach(() => {
  window.localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{"data":[]}', { status: 200, headers: { 'content-type': 'application/json' } })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('objectstack#43869 — a menu entry on a field that holds several values', () => {
  it.each([
    ['marks', 'urgent', 'urgent', 'Urgent'],
    ['accounts', 'a1', 'a1', 'Globex'],
    ['people', '{current_user_id}', 'u1', 'u1'],
  ])('%s: every read asks for the records that hold the value, and the chip names it', async (field, written, value, shown) => {
    const list = openAt({ [field]: written });
    await waitFor(() => expect(list.asked().length).toBeGreaterThan(0));
    await waitFor(() => expect(chip(field)).toBe(`${CONTAINS} ${shown}`));
    for (const filter of list.asked()) expect(JSON.stringify(filter)).toContain(JSON.stringify([field, 'contains', value]));
  });

  it('asks nothing until the object is known', async () => {
    const list = openAt({ marks: 'urgent' }, []);
    expect(list.asked()).toEqual([]);
    list.learn();
    await waitFor(() => expect(list.asked().length).toBeGreaterThan(0));
    expect(JSON.stringify(list.asked())).not.toContain('"marks","="');
  });

  it.each([
    ['status', 'urgent', 'urgent', '= Urgent'],
    ['owner', '{current_user_id}', 'u1', '= u1'],
  ])('CONTROL: %s, a single-value field, is asked and shown as before', async (field, written, value, shown) => {
    const list = openAt({ [field]: written });
    await waitFor(() => expect(list.asked().length).toBeGreaterThan(0));
    for (const filter of list.asked()) expect(JSON.stringify(filter)).toContain(JSON.stringify([field, '=', value]));
    expect(chip(field)).toBe(shown);
  });
  it('"Save as view" keeps the condition in the form the server reads', () => {
    const asked = askMembershipOnMultiValueFields([['marks', '=', 'urgent'], ['status', '=', 'urgent']], TICKET.fields);
    expect(buildSaveAsViewSpec({ type: 'grid', label: 'V', name: 'v' }, ['name'], asked).filter).toEqual([
      { field: 'marks', operator: 'contains', value: 'urgent' },
      { field: 'status', operator: 'equals', value: 'urgent' },
    ]);
  });
});

describe("objectstack#43834 — the page's own address holds a condition on a field of the related record", () => {
  const RELATED = { uf__filter: JSON.stringify({ logic: 'and', conditions: [{ field: 'client.name', operator: 'equals', value: 'Globex' }] }) };
  const ASKED = JSON.stringify(['client', '=', { name: 'Globex' }]);
  const { isLoaded, checkField } = answers.permissions;
  afterEach(() => { Object.assign(answers.permissions, { isLoaded, checkField }); });

  it('keeps it: an editable chip, and a read that asks for the related record', async () => {
    const list = openAt({}, OBJECTS, RELATED);
    await waitFor(() => expect(screen.getByTestId('filter-chip-open-client.name')).toHaveTextContent('Globex'));
    await waitFor(() => expect(JSON.stringify(list.asked())).toContain(ASKED));
  });

  it('drops one through a lookup the reader may not read', async () => {
    Object.assign(answers.permissions, { isLoaded: true, checkField: (_object: string, field: string) => field !== 'client' });
    const list = openAt({}, OBJECTS, RELATED);
    await waitFor(() => expect(list.asked().length).toBeGreaterThan(0));
    expect(screen.queryByTestId('filter-chip-open-client.name')).toBeNull();
    expect(JSON.stringify(list.asked())).not.toContain('Globex');
  });
});
