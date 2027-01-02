/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44032 — the field half of a URL filter chip: the app's
 * translation, else the label the object declares (a plain string or a locale
 * map), else the key itself. The page renders under a real `I18nProvider`, and
 * each case reads the chip's own first text node, reached through the remove
 * button beside it.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return {
    ...actual,
    usePermissions: () => ({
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
    }),
    useFieldPermissions: () => ({ canRead: () => true, canWrite: () => true, permissions: [] }),
  };
});

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada' }, activeOrganization: null }),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
  createAuthenticatedFetch: () => vi.fn(),
}));

// Heavy children, all orthogonal to the chip row under test.
vi.mock('@object-ui/plugin-list', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-list')>()),
  ListView: () => null,
}));
vi.mock('./RecordDetailView', () => ({ RecordDetailView: () => null }));
vi.mock('./CreateViewDialog', () => ({ CreateViewDialog: () => null }));
vi.mock('./metadata-admin/useMetadata', () => ({ useMetadataClient: () => ({}) }));

import { I18nProvider } from '@object-ui/i18n';
import { ObjectDataPage } from './ObjectDataPage';
import { ExpressionProvider } from '../providers/ExpressionProvider';

// The page reaches these through dynamic imports: pay their load at collection,
// never inside a case's clocked window (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';

const OBJECT_NAME = 'showcase_field_zoo';

const OBJECTS = [
  {
    name: OBJECT_NAME,
    label: 'Field Zoo',
    fields: {
      f_checkboxes: { type: 'checkboxes', label: 'Checkboxes', options: [{ value: 'email', label: 'Email' }] },
      f_map: { type: 'text', label: { en: 'Mapped', 'zh-CN': '映射' } },
      f_bare: { type: 'text' },
      f_country: { type: 'text', label: 'Country', valueDomain: 'iso_3166_alpha2' },
      f_blank: { type: 'text', label: '' },
      account: { type: 'lookup', label: 'Account', reference: 'showcase_account' },
    },
  },
];

/** An app bundle that translates one field's label, keyed as a served one is. */
const ZH_APP_BUNDLE = {
  'zh-Hans': {
    testapp: { fields: { [OBJECT_NAME]: { f_checkboxes: '复选框' } } },
  },
};

const dataSource = {
  find: vi.fn(async () => ({ data: [], total: 0 })),
  findOne: vi.fn(async () => null),
  create: vi.fn(async () => ({})),
  update: vi.fn(async () => ({})),
  delete: vi.fn(async () => ({})),
};

function renderAt(language: string, search: string, resources?: Record<string, Record<string, unknown>>) {
  return render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false, resources }}>
      <ExpressionProvider user={{ id: 'u1', name: 'Ada', profile: 'admin' }}>
        <MemoryRouter initialEntries={[`/apps/demo/${OBJECT_NAME}/data?${search}`]}>
          <Routes>
            <Route
              path="/apps/:appName/:objectName/data"
              element={<ObjectDataPage dataSource={dataSource} objects={OBJECTS} />}
            />
          </Routes>
        </MemoryRouter>
      </ExpressionProvider>
    </I18nProvider>,
  );
}

/** The field half of the chip on `field`: the first element of its tag. */
function chipFieldText(field: string): string | null | undefined {
  const remove = document.querySelector(`[data-testid="object-data-remove-filter-${field}"]`);
  expect(remove, `no chip was drawn for ${field}`).toBeTruthy();
  return remove?.parentElement?.firstElementChild?.textContent;
}

beforeEach(() => {
  cleanup();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ data: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('a URL filter chip names its field by the declared label (objectstack#44032)', () => {
  it('draws the declared label when the app ships no translation', () => {
    renderAt('en', 'filter[f_checkboxes]=email');
    expect(chipFieldText('f_checkboxes')).toBe('Checkboxes');
  });

  it('draws the declared label when the app translates other languages only', () => {
    renderAt('en', 'filter[f_checkboxes]=email', ZH_APP_BUNDLE);
    expect(chipFieldText('f_checkboxes')).toBe('Checkboxes');
  });

  it('CONTROL: a translated field still draws its translation', () => {
    renderAt('zh-Hans', 'filter[f_checkboxes]=email', ZH_APP_BUNDLE);
    expect(chipFieldText('f_checkboxes')).toBe('复选框');
  });

  it.each([
    ['en', 'Mapped'],
    ['zh-Hans', '映射'],
  ])('reads a locale-map label in the reader language (%s)', (language, expected) => {
    renderAt(language, 'filter[f_map]=x');
    expect(chipFieldText('f_map')).toBe(expected);
  });

  it.each([
    ['a field that declares no label', 'f_bare'],
    ['a field whose label is empty', 'f_blank'],
    ['a dotted path through a relation', 'account.name'],
    ['a name the object does not declare', 'no_such_field'],
    ['a name every object inherits', 'constructor'],
  ])('CONTROL: %s keeps the key', (_what, field) => {
    renderAt('en', `filter[${field}]=x`);
    expect(chipFieldText(field)).toBe(field);
  });
});

describe('the remove button of a filter tag names the field as the tag does (objectstack#44352)', () => {
  it.each([
    ['a translated field', 'zh-Hans', 'f_checkboxes', '移除筛选 复选框'],
    ['a field with a declared label only', 'en', 'f_checkboxes', 'Remove filter Checkboxes'],
    ['a field with neither', 'en', 'f_bare', 'Remove filter f_bare'],
  ])('%s (%s)', (_what, language, field, name) => {
    renderAt(language, `filter[${field}]=email`, ZH_APP_BUNDLE);
    expect(screen.getByRole('button', { name })).toBe(
      screen.getByTestId(`object-data-remove-filter-${field}`),
    );
  });
});

describe('a URL filter chip on a country code field (objectstack#48012)', () => {
  it.each([
    ['en', 'FR', 'France'],
    ['zh-Hans', 'FR', '法国'],
    ['en', 'ZZ', 'ZZ'],
  ])('in %s, %s reads %s', (language, value, expected) => {
    renderAt(language, `filter[f_country]=${value}`);
    const remove = screen.getByTestId('object-data-remove-filter-f_country');
    expect(remove.parentElement?.textContent).toContain(expected);
    if (expected !== value) expect(remove.parentElement?.textContent).not.toContain(value);
  });
});
