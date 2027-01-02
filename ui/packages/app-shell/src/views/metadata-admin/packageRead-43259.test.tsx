// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43259 — which package read the metadata directory and a type's
 * list send. Both downloaded the whole `package` collection, every manifest
 * included, on every mount: in Studio for a scope the route already names, and
 * in Setup to keep an id and a name per row.
 *
 *  - under Studio's area (a package's, and the cross-package leg) and in the
 *    environment scope: no package read at all, but for the directory of a
 *    package's area, which asks the summary once whether the package has a
 *    `.custom` pair to count (objectstack#47802);
 *  - on Setup's list and directory: one read of the package summary, and the
 *    address is still repaired to a project package;
 *  - on leaving the environment scope for the package scope: the read starts
 *    then;
 *  - when the summary is refused: no project package, and the page says so.
 *
 * The real reader over a stubbed `fetch`; the metadata client is a double that
 * records each collection it is asked for.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
// The list reaches `celAuthoring`'s dynamic `@objectstack/lint` import, and the
// switch column `@objectstack/spec/identity`; their first load is paid here, at
// collection (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import '@objectstack/lint';
import '@objectstack/spec/identity';

const CRM = 'app.acme.crm';
const HR = 'app.acme.hr';
const TYPE = 'permission';

const SUMMARY_ROWS = [
  { manifest: { id: 'com.objectstack.setup', name: 'A kernel package', scope: 'system' }, writable: false },
  { manifest: { id: HR, name: 'HR', scope: 'project' }, writable: false },
  { manifest: { id: CRM, name: 'CRM', scope: 'project' }, writable: false },
];

/** HR owns the row, so the list's pick is HR; the directory's is CRM, the first by name. */
const ITEMS = [{ name: 'hr_rep', label: 'HR Rep', _packageId: HR, _provenance: 'package' }];

const listed: string[] = [];
const CLIENT = {
  list: async (type: string) => {
    listed.push(type);
    return type === TYPE ? ITEMS : [];
  },
};
const ENTRY = { type: TYPE, label: 'Permission Set', domain: 'security', allowEnvironmentOverlay: false, allowRuntimeCreate: true };

vi.mock('./useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => CLIENT,
  useMetadataTypes: () => ({ loading: false, error: null, entries: [ENTRY] }),
  useGlobalDiagnostics: () => ({
    loading: false,
    error: null,
    summary: { entries: [], total: 0, scannedTypes: 0, scannedItems: 0 },
    byType: {},
    warnByType: {},
    countsByType: {},
    lockedByType: {},
    packagesByType: { [TYPE]: [HR, CRM] },
    allPackages: [HR, CRM],
    reload: () => {},
  }),
}));
vi.mock('./i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'en-US',
}));
vi.mock('../../hooks/useCanAuthorMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCanAuthorMetadata: () => true,
}));

// The area's own reads (its customizations, the writable packages of the
// source column) are other cards'; only this page's scope read is counted.
vi.mock('../studio-design/CustomizationMark', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePackageCustomizations: () => ({ status: 'off' }),
}));
vi.mock('./studioListSource', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWritablePackageIds: () => ({ status: 'off' }),
}));

import { MetadataDirectoryPage } from './DirectoryPage';
import { MetadataResourceListPage } from './ResourceListPage';
import { MetadataAreaHostContext, type MetadataAreaHost } from './metadataAreaHost';
import { t } from './i18n';

/** Every request to the package doors, and what the summary answers. */
let packageRequests: string[] = [];
let summaryStatus = 200;

beforeEach(() => {
  listed.length = 0;
  packageRequests = [];
  summaryStatus = 200;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const json = (status: number, body: unknown) =>
        new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (url.startsWith('/api/v1/packages') || url.startsWith('/api/v1/meta/package')) {
        packageRequests.push(url);
        return summaryStatus === 200
          ? json(200, { success: true, data: { packages: SUMMARY_ROWS } })
          : json(summaryStatus, { success: false, error: { message: 'refused' } });
      }
      return json(200, { records: [], hasMore: false });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Where() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <div data-testid="where">{search}</div>
      <button type="button" data-testid="leave-scope" onClick={() => navigate(pathname)}>leave</button>
    </>
  );
}

function mount(host: MetadataAreaHost | null, url: string, node: React.ReactNode) {
  const tree = (
    <MemoryRouter initialEntries={[url]}>
      <Where />
      <Routes>
        <Route path={url.split('?')[0]} element={node} />
      </Routes>
    </MemoryRouter>
  );
  return render(host ? <MetadataAreaHostContext.Provider value={host}>{tree}</MetadataAreaHostContext.Provider> : tree);
}

const AREA: MetadataAreaHost = { packageId: HR, readOnly: false, basePath: `/studio/${HR}/metadata` };
const ALL_LEG: MetadataAreaHost = { packageId: null, readOnly: false, basePath: '/studio/~all/metadata' };
const list = <MetadataResourceListPage type={TYPE} />;
const SUMMARY_ONCE = ['/api/v1/packages/summary'];

/** The row is drawn, so every effect of the first render has run. */
const rowDrawn = () => waitFor(() => expect(document.querySelector('a[href*="/hr_rep"]')).not.toBeNull());
const tileDrawn = () => screen.findByText(TYPE, { selector: 'code' });

const NO_PACKAGE_READ: Array<[string, () => void, () => Promise<unknown>]> = [
  ['a list in a package\'s area', () => mount(AREA, `/studio/${HR}/metadata/${TYPE}`, list), rowDrawn],
  ['a list in a package\'s area, the address naming the package', () => mount(AREA, `/studio/${HR}/metadata/${TYPE}?package=${HR}`, list), rowDrawn],
  ['a list on the cross-package leg', () => mount(ALL_LEG, `/studio/~all/metadata/${TYPE}`, list), rowDrawn],
  ['a list in Setup\'s environment scope', () => mount(null, `/apps/setup/metadata/${TYPE}?scope=environment`, list), rowDrawn],
  ['the directory on the cross-package leg', () => mount(ALL_LEG, '/studio/~all/metadata', <MetadataDirectoryPage />), tileDrawn],
];

describe('no package read where the package is supplied (objectstack#43259)', () => {
  it.each(NO_PACKAGE_READ)('%s', async (_name, open, drawn) => {
    open();
    await drawn();
    expect(packageRequests).toEqual([]);
    expect(listed).not.toContain('package');
  });
});

describe('the directory in a package\'s area (objectstack#47802)', () => {
  it('asks the summary once, for the pair, and never the package collection', async () => {
    mount(AREA, `/studio/${HR}/metadata`, <MetadataDirectoryPage />);
    await tileDrawn();
    expect(packageRequests).toEqual(SUMMARY_ONCE);
    expect(listed).not.toContain('package');
  });
});

describe('Setup learns its scope from the package summary (objectstack#43259)', () => {
  it('a list: one summary read, and the address is repaired to the package owning the rows', async () => {
    mount(null, `/apps/setup/metadata/${TYPE}`, list);
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(`?package=${HR}`));
    await rowDrawn();
    expect(packageRequests).toEqual(SUMMARY_ONCE);
    expect(listed).not.toContain('package');
  });

  it('a list named by its address keeps it', async () => {
    mount(null, `/apps/setup/metadata/${TYPE}?package=${CRM}`, list);
    await waitFor(() => expect(screen.getByTestId('metadata-list-create')).not.toBeDisabled());
    expect(screen.getByTestId('where')).toHaveTextContent(`?package=${CRM}`);
    expect(packageRequests).toEqual(SUMMARY_ONCE);
  });

  it('the directory: one summary read, repaired to the first project package by name', async () => {
    mount(null, '/apps/setup/metadata', <MetadataDirectoryPage />);
    await tileDrawn();
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(`?package=${CRM}`));
    expect(packageRequests).toEqual(SUMMARY_ONCE);
    expect(listed).not.toContain('package');
  });

  it('leaving the environment scope starts the read', async () => {
    mount(null, `/apps/setup/metadata/${TYPE}?scope=environment`, list);
    await rowDrawn();
    expect(packageRequests).toEqual([]);
    fireEvent.click(screen.getByTestId('leave-scope'));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(`?package=${HR}`));
    expect(packageRequests).toEqual(SUMMARY_ONCE);
  });

  it('a refused summary reads as no project package, said on the page', async () => {
    summaryStatus = 403;
    mount(null, `/apps/setup/metadata/${TYPE}`, list);
    expect(await screen.findByText(t('engine.list.noProjectPackages', 'en-US'))).toBeInTheDocument();
    expect(screen.getByTestId('where')).toBeEmptyDOMElement();
  });
});
