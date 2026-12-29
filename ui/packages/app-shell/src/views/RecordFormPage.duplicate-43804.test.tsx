/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43804: the full-page create form of a page-mode object, opened
 * by a record page's Duplicate. The copy arrives in the router state.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, cleanup, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { recordDuplicateState } from '../utils/recordFormNavigation';
import { RecordFormPage } from './RecordFormPage';
// The source's own dynamic imports, paid at collection (check:test-source-alias).
import '@objectstack/formula/eval-permissions';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' }, getAuthConfig: async () => ({ features: {} }), activeOrganization: null }),
}));

const seen = vi.hoisted(() => ({ schema: null as any, location: null as any }));
vi.mock('@object-ui/plugin-form', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ObjectForm: ({ schema }: { schema: unknown }) => {
    seen.schema = schema;
    return <output data-testid="form" />;
  },
}));

const OBJECTS = [{
  name: 'page_order',
  label: 'Page order',
  pluralLabel: 'Page orders',
  editMode: 'page',
  fields: { name: { type: 'text' }, hours: { type: 'number' } },
}];
vi.mock('../providers/MetadataProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => ({ objects: OBJECTS, loading: false }),
}));
vi.mock('../providers/AdapterProvider', () => ({ useAdapter: () => null }));

function RouterProbe() {
  seen.location = useLocation();
  return null;
}

function open(state?: unknown) {
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
    <MemoryRouter initialEntries={[{ pathname: '/apps/ops/page_order/new', state }]}>
      <RouterProbe />
      <Routes>
        <Route path="/apps/:appName/:objectName/new" element={<RecordFormPage mode="create" />} />
        <Route path="*" element={null} />
      </Routes>
    </MemoryRouter>
    </I18nProvider>,
  );
}

const COPY = recordDuplicateState(
  { name: 'Light is stuck', hours: 2 },
  { source: 'Light is stuck', restarted: [], notCopied: ['Parts'] },
);

afterEach(cleanup);

describe('objectstack#43804: the full-page create form of a duplicated record', () => {
  it('opens with the copy, typed, and says where it came from', () => {
    open(COPY);
    expect(seen.schema.initialValues).toEqual({ name: 'Light is stuck', hours: 2 });
    expect(screen.getByTestId('record-form-page-title')).toHaveTextContent('Duplicate Page order');
    expect(screen.getByTestId('record-form-notice')).toHaveTextContent(
      'Copied from “Light is stuck”. Nothing is saved until you press “Save”. Not copied: Parts.',
    );
  });

  it('saved, it opens the new record in the form\'s place', () => {
    open(COPY);
    act(() => seen.schema.onSuccess({ id: 'new-1' }));
    expect(seen.location.pathname).toBe('/apps/ops/page_order/record/new-1');
    expect(seen.location.state).toEqual({ from: { pathname: '/apps/ops/page_order', label: 'Page orders' } });
  });

  // objectstack#44545 — a plain create returns to the list; this one was asked to show the record.
  it('"Open saved version" opens the record an earlier attempt had stored', () => {
    open();
    act(() => seen.schema.onSuccess({ id: 'new-1' }, { openSaved: true }));
    expect(seen.location.pathname).toBe('/apps/ops/page_order/record/new-1');
  });

  it('CONTROL: a plain create opens empty, with no line', () => {
    open();
    expect(seen.schema.initialValues).toBeUndefined();
    expect(screen.getByTestId('record-form-page-title')).toHaveTextContent('Create Page order');
    expect(screen.queryByTestId('record-form-notice')).toBeNull();
  });
});
