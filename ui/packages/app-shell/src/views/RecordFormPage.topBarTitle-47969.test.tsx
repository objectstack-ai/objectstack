/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#47969 — the edit page publishes the record's name to the top
 * bar, as the record page does. On a phone the bar is the only place that says
 * which record is open, and it read `#` and the first characters of the id.
 *
 * `bar` stands in for `AppHeader`: it draws the published title, or `(none)`,
 * where the header draws its own `#<short id>`.
 */

import '@testing-library/jest-dom/vitest';
// Loaded here, so the page's own first load of them is not on a test's clock.
import '@objectstack/formula/eval-permissions';
import '@objectstack/metadata-core';
import '@object-ui/i18n/namespaces/studio';
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, act } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { NavigationProvider, useNavigationContext } from '../context/NavigationContext';
import { RecordFormPage } from './RecordFormPage';

const h = React.createElement;

/** One object for every render: the page reads its auth config again when `getAuthConfig` changes. */
const { auth } = vi.hoisted(() => ({
  auth: {
    user: { id: 'u1', name: 'Ada', email: 'ada@example.com', role: 'admin' },
    getAuthConfig: async () => ({ features: {} }),
    activeOrganization: null,
  },
}));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => auth,
}));
vi.mock('@object-ui/plugin-form', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ObjectForm: () => h('div', { 'data-testid': 'form' }),
}));

const { policy } = vi.hoisted(() => ({ policy: { denied: [] as string[], readAllowed: true } }));
vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => ({
    isLoaded: true,
    hasCapabilities: () => false,
    check: () => ({ allowed: policy.readAllowed }),
    checkField: (_object: string, field: string) => policy.readAllowed && !policy.denied.includes(field),
  }),
}));

const TASK = {
  name: 'task',
  label: 'Task',
  nameField: 'subject',
  fields: { subject: { type: 'text', label: 'Subject' }, account: { type: 'lookup', reference: 'account' } },
};
/** Named by the record it points at, whose own name field is not `name`. */
const VISIT = {
  name: 'visit',
  label: 'Visit',
  nameField: 'account',
  fields: { account: { type: 'lookup', reference: 'account' }, name: { type: 'text' } },
};
const ACCOUNT = { name: 'account', nameField: 'company_title', fields: { company_title: { type: 'text' } } };
const METADATA = { objects: [TASK, VISIT], loading: false };
vi.mock('../providers/MetadataProvider', () => ({ useMetadata: () => METADATA }));

const { adapter } = vi.hoisted(() => ({ adapter: { findOne: vi.fn(), getObjectSchema: vi.fn() } }));
vi.mock('../providers/AdapterProvider', () => ({ useAdapter: () => adapter }));

beforeEach(() => {
  policy.denied = [];
  policy.readAllowed = true;
  adapter.findOne.mockReset();
  adapter.getObjectSchema.mockReset().mockResolvedValue(ACCOUNT);
});
afterEach(cleanup);

function Bar() {
  return h('div', { 'data-testid': 'bar' }, useNavigationContext().recordTitle ?? '(none)');
}

const nav: { go: (to: string) => void } = { go: () => {} };
function Navigator() {
  const navigate = useNavigate();
  React.useEffect(() => { nav.go = navigate; }, [navigate]);
  return null;
}

function open(path: string) {
  render(
    h(I18nProvider, {
      config: { defaultLanguage: 'en', detectBrowserLanguage: false },
      children: h(NavigationProvider, null, h(Bar), h(MemoryRouter, { initialEntries: [path] },
        h(Navigator),
        h(Routes, null,
          h(Route, { path: '/apps/:appName/:objectName/new', element: h(RecordFormPage, { mode: 'create' }) }),
          h(Route, { path: '/apps/:appName/:objectName/record/:recordId/edit', element: h(RecordFormPage, { mode: 'edit' }) }),
          h(Route, { path: '*', element: h('div', { 'data-testid': 'elsewhere' }) }),
        ),
      )),
    }),
  );
}
const bar = () => screen.getByTestId('bar').textContent;
/** Lets every settled read reach the page. */
const settle = () => act(async () => { await Promise.allSettled(adapter.findOne.mock.results.map((r) => r.value)); });

describe('RecordFormPage — the top bar names the record being edited (objectstack#47969)', () => {
  it('names it by its declared name field, in one plain read', async () => {
    adapter.findOne.mockResolvedValue({ id: 't1', subject: 'Quarterly review', account: 'a1' });
    open('/apps/crm/task/record/t1/edit');
    await waitFor(() => expect(bar()).toBe('Quarterly review'));
    expect(adapter.findOne.mock.calls).toEqual([['task', 't1', undefined]]);
  });

  it('named by a lookup: the related record’s name, by that object’s own name field', async () => {
    adapter.findOne.mockResolvedValue({ id: 'v1', name: 'Visit 1', account: { id: 'a1', company_title: 'Acme' } });
    open('/apps/crm/visit/record/v1/edit');
    await waitFor(() => expect(bar()).toBe('Acme'));
    expect(adapter.findOne.mock.calls).toEqual([['visit', 'v1', { $expand: ['account'] }]]);
  });

  it('named by a lookup the reader was not given: the record’s own name, not the stored id', async () => {
    adapter.findOne.mockResolvedValue({ id: 'v1', name: 'Visit 1', account: 'a1' });
    open('/apps/crm/visit/record/v1/edit');
    await waitFor(() => expect(bar()).toBe('Visit 1'));
  });

  it('publishes nothing while the record is read, nor when the read fails or finds none', async () => {
    let fail!: (e: Error) => void;
    adapter.findOne.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    open('/apps/crm/task/record/t1/edit');
    await waitFor(() => expect(adapter.findOne).toHaveBeenCalledTimes(1));
    expect(bar()).toBe('(none)');
    fail(new Error('offline'));
    await settle();
    expect(bar()).toBe('(none)');

    adapter.findOne.mockResolvedValueOnce(null);
    act(() => { nav.go('/apps/crm/task/record/t2/edit'); });
    await settle();
    expect(adapter.findOne).toHaveBeenCalledTimes(2);
    expect(bar()).toBe('(none)');
  });

  it('never names one record with another’s title, and clears it on leaving', async () => {
    adapter.findOne.mockResolvedValueOnce({ id: 't1', subject: 'First' });
    open('/apps/crm/task/record/t1/edit');
    await waitFor(() => expect(bar()).toBe('First'));

    let answer!: (r: unknown) => void;
    adapter.findOne.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    act(() => { nav.go('/apps/crm/task/record/t2/edit'); });
    expect(bar()).toBe('(none)');
    answer({ id: 't2', subject: 'Second' });
    await waitFor(() => expect(bar()).toBe('Second'));

    act(() => { nav.go('/apps/crm/home'); });
    expect(screen.getByTestId('elsewhere')).toBeInTheDocument();
    expect(bar()).toBe('(none)');
  });

  it('a denied name field names nothing; a row served past the policy keeps its name', async () => {
    adapter.findOne.mockResolvedValue({ id: 't1', subject: 'Secret' });
    policy.denied = ['subject'];
    open('/apps/crm/task/record/t1/edit');
    await waitFor(() => expect(bar()).toBe('Record #t1'));
    cleanup();

    policy.readAllowed = false;
    open('/apps/crm/task/record/t1/edit');
    await waitFor(() => expect(bar()).toBe('Secret'));
  });

  it('a create reads no record and publishes nothing', async () => {
    open('/apps/crm/task/new');
    await screen.findByTestId('form');
    expect(adapter.findOne).not.toHaveBeenCalled();
    expect(bar()).toBe('(none)');
  });
});
