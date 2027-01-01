// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46873 — an object opened at the address of a writable package
 * that does not own it, through the area's real routes. The object designer is
 * stubbed to the props it is mounted with.
 *
 *  - on an app's `.custom` pair, a person's own package and the organization
 *    customization package, the address forwards to the object at its owner,
 *    its tab and arrival kept, and no designer is mounted on the way;
 *  - CONTROL: the package's own object, one only drafted there, one whose read
 *    fails and one whose owner is not listed open where they were asked for,
 *    and a read-only package asks for no owner.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches these dynamic imports; their first load is
// paid here, at collection (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useParams } from 'react-router-dom';

const CRM = 'com.example.crm';
const PAIR = `${CRM}.custom`;
const OWN = 'com.example.own';
const ORG = 'com.objectstack.organization-customization';

const OBJECTS: Array<Record<string, unknown>> = [
  { name: 'crm_lead', label: 'Lead', _packageId: CRM },
  { name: 'crm_custom_visit', label: 'Visit', _packageId: PAIR },
  { name: 'stray', label: 'Stray', _packageId: 'sys_metadata' },
];

const doubles = vi.hoisted(() => ({
  refuse: null as Error | null,
  reads: [] as string[],
  designers: [] as Array<Record<string, unknown>>,
}));

const CLIENT = {
  list: async (type: string) => (type === 'object' ? OBJECTS : []),
  listDrafts: async () => [],
  getDraft: async () => null,
  get: async (type: string, name: string) => {
    doubles.reads.push(`${type}/${name}`);
    if (doubles.refuse) throw doubles.refuse;
    return type === 'object' ? (OBJECTS.find((o) => o.name === name) ?? null) : null;
  },
};

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => CLIENT,
  useMetadataTypes: () => ({
    loading: false,
    error: null,
    entries: [{ type: 'object', label: 'object', domain: 'data', allowEnvironmentOverlay: false, allowRuntimeCreate: true, schema: { type: 'object', properties: {} } }],
  }),
}));
vi.mock('../metadata-admin/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'en-US',
}));
vi.mock('../../hooks/useCanAuthorMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCanAuthorMetadata: () => true,
}));
vi.mock('./DataPillar.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  DataPillar: (props: Record<string, unknown>) => {
    doubles.designers.push(props);
    return <div data-testid="designer">{String(props.objectName)}</div>;
  },
}));
vi.mock('./packageSummaryRead.js', async (importOriginal) => {
  const summary = (id: string, writable: boolean) => ({ id, name: id, writable, namespace: null, manifest: { id, scope: 'project' } });
  // Read when asked: the constants above are not initialised when this factory runs.
  const all = () => [summary(CRM, false), summary(PAIR, true), summary(OWN, true), summary(ORG, true)];
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    fetchListedPackageSummaries: async () => new Map(all().map((p) => [p.id, p])),
    fetchPackageSummaries: async () => all(),
  };
});

import { StudioMetadataArea } from './StudioMetadataArea';
import { StudioEntryPermissionsProvider } from './studioEntryPermissions';
import { registerDefaultMetadataSchemas } from '../metadata-admin/default-schemas';

// The app registers these at boot.
registerDefaultMetadataSchemas();

beforeEach(() => {
  doubles.refuse = null;
  doubles.reads = [];
  doubles.designers = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ success: false }), { status: 404, headers: { 'Content-Type': 'application/json' } })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Where() {
  const { pathname, search, state } = useLocation();
  return <div data-testid="where">{`${pathname}${search} ${JSON.stringify(state)}`}</div>;
}

function Area() {
  const { packageId = '' } = useParams<{ packageId: string }>();
  return <StudioMetadataArea packageId={packageId} />;
}

function mount(packageId: string, name: string, query = '') {
  return render(
    <StudioEntryPermissionsProvider value={['studio.access']}>
      <MemoryRouter
        initialEntries={[{ pathname: `/studio/${packageId}/metadata/object/${name}`, search: `?package=${packageId}${query}`, state: { from: 'list' } }]}
      >
        <Where />
        <Routes>
          <Route path="/studio/:packageId/metadata/*" element={<Area />} />
        </Routes>
      </MemoryRouter>
    </StudioEntryPermissionsProvider>,
  );
}

const WAIT = { timeout: 10_000 };
const designer = () => waitFor(() => expect(screen.queryByTestId('designer')).not.toBeNull(), WAIT);

describe('an object at the address of a writable package that does not own it (objectstack#46873)', () => {
  it.each([PAIR, OWN, ORG])('%s: forwards to the object at its owner, and mounts no designer on the way', async (segment) => {
    mount(segment, 'crm_lead', '&tab=history');
    await designer();
    expect(screen.getByTestId('where').textContent).toBe(
      `/studio/${CRM}/metadata/object/crm_lead?package=${CRM}&tab=history {"from":"list"}`,
    );
    expect(new Set(doubles.designers.map((p) => p.packageId))).toEqual(new Set([CRM]));
    expect(doubles.designers[0]).toMatchObject({ objectName: 'crm_lead', readOnly: true });
  });

  it.each([
    ['its own object', 'crm_custom_visit', null],
    ['an object only drafted here, which no read serves', 'crm_custom_draft', null],
    ['an object whose owner is not listed', 'stray', null],
    ['an object whose read fails', 'crm_lead', new Error('the metadata service is not reachable')],
  ])('CONTROL: %s opens here, writable', async (_case, name, refuse) => {
    doubles.refuse = refuse;
    mount(PAIR, name);
    await designer();
    expect(screen.getByTestId('where')).toHaveTextContent(`/studio/${PAIR}/metadata/object/${name}?package=${PAIR}`);
    expect(doubles.designers[0]).toMatchObject({ packageId: PAIR, objectName: name, readOnly: false });
  });

  it('CONTROL: a read-only package opens its designer and asks for no owner', async () => {
    mount(CRM, 'crm_lead');
    await designer();
    expect(doubles.reads).toEqual([]);
  });
});
