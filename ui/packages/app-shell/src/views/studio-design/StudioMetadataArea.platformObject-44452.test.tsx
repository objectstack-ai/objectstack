// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44452 — an administrator adds fields to Users and Organizations
 * from the organization customization package, through the area's real routes
 * and the real list page. The object designer is stubbed to the props it is
 * mounted with; what it saves with them is
 * `DataPillar.baseObjectExtension-28575.test.tsx`'s.
 *
 *  - the package's object list holds the two objects and no other, offers no
 *    New, and a row opens the object in that same package;
 *  - the designer opens read-only on the object's owner, saving into the
 *    organization customization package, which the first save makes sure of;
 *  - a read that fails says why, and mounts no designer;
 *  - CONTROL: an installed app's object opens on its own package, with the
 *    customization the surface handed the area.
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
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useParams } from 'react-router-dom';

const ORG = 'com.objectstack.organization-customization';
const AUTH = 'com.objectstack.plugin-auth';
const CRM = 'com.example.crm';

const OBJECTS: Array<Record<string, unknown>> = [
  { name: 'sys_user', label: 'User', _packageId: AUTH },
  { name: 'sys_organization', label: 'Organization', _packageId: AUTH },
  { name: 'sys_session', label: 'Session', _packageId: AUTH },
  { name: 'crm_account', label: 'Account', _packageId: CRM },
];

const doubles = vi.hoisted(() => ({
  refuse: null as Error | null,
  props: null as Record<string, unknown> | null,
  ensure: vi.fn(async () => ({ packageId: 'com.objectstack.organization-customization', created: true, writable: true })),
}));

const CLIENT = {
  list: async (type: string) => (type === 'object' ? OBJECTS : []),
  listDrafts: async () => [],
  getDraft: async () => null,
  get: async (type: string, name: string) => {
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
    doubles.props = props;
    return <div data-testid="designer">{String(props.objectName)}</div>;
  },
}));
vi.mock('./packages-io.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ensureOrganizationCustomizationPackage: doubles.ensure,
}));
vi.mock('./packageSummaryRead.js', async (importOriginal) => {
  const summary = (id: string, name: string, writable: boolean, admittedTypes?: string[]) => ({
    id,
    name,
    writable,
    ...(admittedTypes ? { admittedTypes } : {}),
    version: '1.0.0',
    namespace: null,
    manifest: { id, name, version: '1.0.0', scope: 'project' },
  });
  // Read when asked: the constants above are not initialised when this factory runs.
  const all = () => [summary(ORG, 'Organization customization', true, ['position', 'permission', 'view', 'object_extension', 'translation']), summary(AUTH, 'Authentication', false), summary(CRM, 'CRM', false)];
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    fetchListedPackageSummaries: async () => new Map(all().map((p) => [p.id, p])),
    fetchPackageSummaries: async () => all(),
  };
});

import { StudioMetadataArea } from './StudioMetadataArea';
import type { StudioBaseCustomization } from './StudioPillarKit';
import { StudioEntryPermissionsProvider } from './studioEntryPermissions';
import { registerDefaultMetadataSchemas } from '../metadata-admin/default-schemas';

// The app registers these at boot.
registerDefaultMetadataSchemas();

const CRM_CUSTOMIZATION = { base: CRM, baseLabel: 'CRM', basedOn: '1.0.0', walled: false, pairId: null, marks: { status: 'off' } } as unknown as StudioBaseCustomization;

beforeEach(() => {
  doubles.refuse = null;
  doubles.props = null;
  doubles.ensure.mockClear();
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
  const { pathname, search } = useLocation();
  return <div data-testid="where">{`${pathname}${search}`}</div>;
}

function Area() {
  const { packageId = '' } = useParams<{ packageId: string }>();
  return <StudioMetadataArea packageId={packageId} customization={packageId === CRM ? CRM_CUSTOMIZATION : null} />;
}

function mount(packageId: string, rest: string) {
  return render(
    <StudioEntryPermissionsProvider value={['studio.access']}>
      <MemoryRouter initialEntries={[`/studio/${packageId}/metadata/${rest}?package=${packageId}`]}>
        <Where />
        <Routes>
          <Route path="/studio/:packageId/metadata/*" element={<Area />} />
        </Routes>
      </MemoryRouter>
    </StudioEntryPermissionsProvider>,
  );
}

const WAIT = { timeout: 10_000 };

describe('Users and Organizations in the organization customization package (objectstack#44452)', () => {
  it('the object list holds the two, offers no New, and a row opens the object in this package', async () => {
    mount(ORG, 'object');
    await waitFor(() => expect(screen.queryByTestId('metadata-row-sys_user')).not.toBeNull(), WAIT);
    expect(screen.getByTestId('metadata-row-sys_organization')).toBeInTheDocument();
    expect(screen.queryByTestId('metadata-row-sys_session')).toBeNull();
    expect(screen.queryByTestId('metadata-row-crm_account')).toBeNull();
    expect(screen.queryAllByRole('button', { name: /^New\b/ })).toEqual([]);
    fireEvent.click(screen.getByText('User'));
    await waitFor(() => expect(screen.queryByTestId('designer')).not.toBeNull(), WAIT);
    expect(screen.getByTestId('where')).toHaveTextContent(`/studio/${ORG}/metadata/object/sys_user?package=${ORG}`);
  });

  it('the designer is the owner\'s read-only object, saved into this package, which its first save makes sure of', async () => {
    mount(ORG, 'object/sys_user');
    await waitFor(() => expect(screen.queryByTestId('designer')).not.toBeNull(), WAIT);
    const customization = doubles.props!.customization as StudioBaseCustomization;
    expect(doubles.props).toMatchObject({ packageId: AUTH, objectName: 'sys_user', readOnly: true });
    expect(customization).toMatchObject({ base: AUTH, baseLabel: 'Authentication', basedOn: '1.0.0', pairId: ORG, organization: true });
    expect(doubles.ensure).not.toHaveBeenCalled();
    await act(async () => expect(await customization.ensure()).toBe(ORG));
    expect(await customization.ensurePackage()).toMatchObject({ basePackageId: AUTH, packageId: ORG, namespace: 'org_customization' });
    expect(doubles.ensure).toHaveBeenCalledTimes(2);
  });

  it('an object read that fails says why, and mounts no designer', async () => {
    doubles.refuse = new Error('the metadata service is not reachable');
    mount(ORG, 'object/sys_user');
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeNull(), WAIT);
    expect(screen.getByRole('alert')).toHaveTextContent('the metadata service is not reachable');
    expect(screen.queryByTestId('designer')).toBeNull();
  });

  it('CONTROL: an installed app\'s object opens on its own package, with its own customization', async () => {
    mount(CRM, 'object/crm_account');
    await waitFor(() => expect(screen.queryByTestId('designer')).not.toBeNull(), WAIT);
    expect(doubles.props).toMatchObject({ packageId: CRM, objectName: 'crm_account' });
    expect(doubles.props!.customization).toBe(CRM_CUSTOMIZATION);
  });
});
