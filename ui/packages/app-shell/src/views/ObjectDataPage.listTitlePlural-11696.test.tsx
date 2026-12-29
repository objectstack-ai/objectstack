/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#11696 — the `/data` page is titled with the object's PLURAL label.
 *
 * `/apps/:appName/:objectName/data` lists the object's records (a URL-defined
 * slice, badged "Data"), under the same object crumb `AppHeader` draws for the
 * object list, which reads the plural. Its `PageHeader` drew
 * `objectLabel(objectDef)`, so the page read "Projects ▾" in the crumb above
 * "Project · Data" (contract review on PR objectui#11728). It now draws
 * `objectPluralLabel(objectDef)`: the translated plural, else the declared one,
 * else the singular. The record drawer this page opens keeps the singular.
 *
 * Harness: `ObjectDataPage.filterChipI18n-9159`'s mocks, with a real i18next
 * instance booted in the language under test, as in
 * `ObjectView.listTitlePlural-11696`. The title's own text node is read (the
 * `span.truncate` inside the heading), because the heading also holds the
 * "Data" badge. The `zh-CN` plural differs from the `zh-CN` label on purpose,
 * so the assertion can tell which key was read.
 *
 * The description behind the title's info icon is pinned here too
 * (objectstack#42846), in the last describe block.
 *
 * Direction, written before the run: the two plural cells RED with the title
 * put back to `objectLabel` (`Project` / `项目`), GREEN after; the no-plural
 * control GREEN on both sides.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';
// The page reaches these by a dynamic import; loading them here keeps that
// first load out of a test's timeout.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';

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

// The list body and the dialogs: the title is drawn outside them.
vi.mock('@object-ui/plugin-list', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-list')>()),
  ListView: () => null,
}));
vi.mock('./RecordDetailView', () => ({ RecordDetailView: () => null }));
vi.mock('./CreateViewDialog', () => ({ CreateViewDialog: () => null }));
vi.mock('./metadata-admin/useMetadata', () => ({ useMetadataClient: () => ({}) }));

import { ObjectDataPage } from './ObjectDataPage';
import { ExpressionProvider } from '../providers/ExpressionProvider';

type Lang = 'en' | 'zh-CN';

const FIELDS = {
  id: { type: 'text', label: 'Id' },
  name: { type: 'text', label: 'Name' },
};

/**
 * The served objects, per language: the server translates what it serves under
 * the request's language from the same catalog the console loads, so a zh-CN
 * session holds the zh-CN answer (objectstack#30311).
 */
const OBJECTS: Record<Lang, Array<Record<string, unknown>>> = {
  en: [
    { name: 'showcase_project', label: 'Project', pluralLabel: 'Projects', fields: FIELDS },
    { name: 'showcase_note', label: 'Note', fields: FIELDS },
  ],
  'zh-CN': [
    { name: 'showcase_project', label: '项目', pluralLabel: '项目清单', fields: FIELDS },
    { name: 'showcase_note', label: 'Note', fields: FIELDS },
  ],
};

/** The catalog as the console loads it: `zh-CN` translates both scalars. */
const BUNDLE: Record<Lang, Record<string, unknown>> = {
  en: {},
  'zh-CN': { showcase: { objects: { showcase_project: { label: '项目', pluralLabel: '项目清单' } } } },
};

beforeEach(() => {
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
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

/** The `/data` page's title text for `objectName`, in `lang` (the badge excluded); `search` is the address's query. */
async function dataPageTitle(lang: Lang, objectName: string, objects = OBJECTS[lang], search = ''): Promise<string> {
  const i18n = createI18n({ defaultLanguage: lang, detectBrowserLanguage: false });
  // The instance really booted in the language under test.
  expect(i18n.language).toBe(lang);
  i18n.addResourceBundle(lang, 'translation', BUNDLE[lang], true, true);
  const dataSource = {
    find: vi.fn(async () => ({ data: [], total: 0 })),
    findOne: vi.fn(async () => null),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
  } as never;
  render(
    <I18nProvider instance={i18n}>
      <ExpressionProvider user={{ id: 'u1', name: 'Ada', profile: 'admin' }}>
        <MemoryRouter initialEntries={[`/apps/demo/${objectName}/data${search}`]}>
          <Routes>
            <Route
              path="/apps/:appName/:objectName/data"
              element={<ObjectDataPage dataSource={dataSource} objects={objects as never} />}
            />
          </Routes>
        </MemoryRouter>
      </ExpressionProvider>
    </I18nProvider>,
  );
  const heading = await screen.findByRole('heading', { level: 1 }, { timeout: 5000 });
  const title = heading.querySelector('span.truncate');
  expect(title, 'the title span did not render inside the heading').toBeTruthy();
  return title!.textContent ?? '';
}

describe('ObjectDataPage — the /data page is titled with the plural (objectui#11696)', () => {
  it('en: "Projects" titles the projects /data page', async () => {
    expect(await dataPageTitle('en', 'showcase_project')).toBe('Projects');
  });

  it('zh-CN: the translated plural titles the projects /data page', async () => {
    expect(await dataPageTitle('zh-CN', 'showcase_project')).toBe('项目清单');
  });

  it('control: an object that declares no plural is titled with its label', async () => {
    expect(await dataPageTitle('en', 'showcase_note')).toBe('Note');
  });
});

/**
 * objectstack#30311 — a served object's /data page is titled as served.
 * Directions, written before the run: the renamed cell RED before the change
 * (`项目清单`), GREEN after; the control GREEN on both sides.
 */
describe('ObjectDataPage — a served object’s /data page is titled as served (objectstack#30311)', () => {
  const renamed = (extra: Record<string, unknown>) => [{ name: 'showcase_project', fields: FIELDS, ...extra }];

  it('zh-CN: a renamed object titles the page with the served plural, not the packaged string', async () => {
    const title = await dataPageTitle('zh-CN', 'showcase_project', renamed({ label: 'Venture (renamed-30311)', pluralLabel: 'Ventures (renamed-30311)' }));
    expect(title).toContain('Ventures (renamed-30311)');
    expect(title).not.toContain('项目清单');
  });

  it('zh-CN: control — an object served with no label is titled by the bundle', async () => {
    expect(await dataPageTitle('zh-CN', 'showcase_project', renamed({}))).toContain('项目清单');
  });
});

/**
 * objectstack#42846 — the description behind the title's info icon told
 * everybody "URL-defined data slice — not bound to any saved view.", also a
 * person who came from a menu entry. It now says what the page shows, and the
 * icon is drawn only while a filter narrows the page.
 */
describe('ObjectDataPage — the description says what the page shows (objectstack#42846)', () => {
  const FILTERED = '?filter%5Bname%5D=Apollo';

  it.each([
    ['en', 'Shows only the records that match the filters below.'],
    ['zh-CN', '只显示符合下方筛选条件的记录。'],
  ] as const)('%s: a filtered page says so, in words that hold however it was opened', async (lang, sentence) => {
    await dataPageTitle(lang, 'showcase_project', OBJECTS[lang], FILTERED);
    expect(screen.getByTestId('object-data-filter-chips')).toHaveTextContent('Apollo');
    fireEvent.click(screen.getByTestId('page-header-info'));
    await waitFor(() => expect(screen.getByTestId('page-header-description').textContent).toBe(sentence));
  });

  it('a page with no filter has no description', async () => {
    await dataPageTitle('en', 'showcase_project');
    expect(screen.queryByTestId('object-data-filter-chips')).toBeNull();
    expect(screen.queryByTestId('page-header-info')).toBeNull();
  });
});
