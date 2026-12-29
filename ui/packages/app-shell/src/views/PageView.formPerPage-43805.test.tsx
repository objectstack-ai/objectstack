/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43805 — each page has its own form. The page route stays mounted
 * from one page to the next, and the page's tree stayed with it: text typed on
 * one page was in the form of the next, and so was the line that names the
 * record the last page created, with a link into the next page's object.
 *
 * Real subjects: `PageView`, the `page` renderer and the `object-form` block.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, act, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useNavigate, type NavigateFunction } from 'react-router-dom';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada', role: 'user', image: null }, activeOrganization: null }),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
  createAuthenticatedFetch: () => vi.fn(),
}));

const FIELDS = { name: { type: 'text', label: 'Name' } };
const OBJECTS = [
  { name: 'repair', label: 'Repair', nameField: 'name', fields: FIELDS },
  { name: 'idea', label: 'Idea', nameField: 'name', fields: FIELDS },
];

/** The stored page documents the route resolves. */
let storedPages: Record<string, unknown>[] = [];

vi.mock('../providers/MetadataProvider', () => ({
  useMetadata: () => ({ pages: storedPages, objects: OBJECTS, apps: [], getTypeStatus: () => 'ready' }),
}));

vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false }),
}));

// The first load of this module is paid here, during collection, and not inside a case's clock.
import '@objectstack/formula/eval-permissions';
// Module scope, never a `beforeAll`: the `page` and `object-form` renderers.
import '@object-ui/components';
import '@object-ui/plugin-form';
import { registerAllFields } from '@object-ui/fields';
import { AdapterCtx, FilterScopeProvider, SchemaRendererProvider } from '@object-ui/react';
import { PageView } from './PageView';

registerAllFields();

const formPage = (name: string, type: string, objectName: string) => ({
  name,
  label: name,
  type,
  regions: [{ name: 'main', components: [{ type: 'object-form', properties: { objectName, mode: 'create' } }] }],
});

let navigateTo: NavigateFunction = () => undefined;
function RouterProbe() {
  const navigate = useNavigate();
  React.useEffect(() => {
    navigateTo = navigate;
  });
  return null;
}

function mount(first: string) {
  const ds = {
    find: vi.fn(async () => ({ data: [] })),
    findOne: vi.fn(async () => null),
    getObjectSchema: vi.fn(async (name: string) => OBJECTS.find((o) => o.name === name)),
    create: vi.fn(async (_object: string, data: Record<string, unknown>) => ({ id: 'r1', ...data })),
  };
  render(
    <AdapterCtx.Provider value={ds as never}>
      <SchemaRendererProvider dataSource={ds as never}>
        <FilterScopeProvider currentUserId="u1" currentOrgId="o1">
          <MemoryRouter initialEntries={[`/apps/fm/page/${first}`]}>
            <RouterProbe />
            <Routes>
              <Route path="/apps/:app/page/:pageName" element={<PageView />} />
            </Routes>
          </MemoryRouter>
        </FilterScopeProvider>
      </SchemaRendererProvider>
    </AdapterCtx.Provider>,
  );
  return ds;
}

const nameInput = () => document.querySelector('input[name="name"]') as HTMLInputElement | null;
const ready = () => waitFor(() => expect(nameInput()).toBeTruthy());
const submit = () => fireEvent.submit(document.querySelector('form') as HTMLFormElement);
const line = () => screen.queryByTestId('created-record-line');
const go = async (page: string) => {
  await act(async () => navigateTo(`/apps/fm/page/${page}`));
  await ready();
};

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: [] }) })));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe.each(['app', 'home', 'utility'])('a create form on a %s page, and the next page (objectstack#43805)', (type) => {
  beforeEach(() => {
    storedPages = [formPage('report', type, 'repair'), formPage('suggest', type, 'idea'), formPage('report_again', type, 'repair')];
  });

  it.each([
    ['another object', 'suggest', 'idea'],
    ['the same object', 'report_again', 'repair'],
  ])('the line ends with its page, and the next page\'s first press saves: %s', async (_case, next, object) => {
    const ds = mount('report');
    await ready();
    fireEvent.change(nameInput()!, { target: { value: 'Broken door' } });
    submit();
    await waitFor(() => expect(line()).toBeTruthy());

    await go(next);
    expect(line()).toBeNull();
    submit();
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(2));
    expect(ds.create.mock.calls[1][0]).toBe(object);
  });

  it('text typed on one page is not in the next page\'s form', async () => {
    mount('report');
    await ready();
    fireEvent.change(nameInput()!, { target: { value: 'Broken door' } });
    await go('suggest');
    expect(nameInput()!.value).toBe('');
  });
});
