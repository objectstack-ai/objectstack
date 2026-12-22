// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40333 — where Setup's new position lands (ADR-0146 D3 as
 * amended 2026-12-09): the organization customization package (「组织定制」),
 * never the package ask. The landing rule (`organizationCustomizationLanding`)
 * runs for real over a double of the package's ensure door; the page, its data
 * hook and its write module run for real over the stateful double of the
 * `/meta` draft and publish doors (`draftPublishDoor-37440`), as in
 * `SetupPositionsPage.test.tsx`, whose own create case pins the package not
 * listed yet (the ensure door asked, then the save).
 *  1. 组织定制 listed writable: the create saves into it, the ensure door and
 *     the package ask never asked.
 *  2. A refused ensure: the form says the door's reason; nothing is written.
 *  3. 组织定制 listed read-only: the form says so; nothing is written, the
 *     ensure door never asked.
 */
import '@testing-library/jest-dom/vitest';
// check:test-source-alias — the source under test loads these dynamically; pay the first load at collection.
import '@objectstack/spec/identity';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { ServedPermissionSet, ServedPosition } from './positionsModel.js';
import { positionsCopy } from './positionsCopy.js';
import { draftPublishDoor, type DraftPublishDoor } from '../../__tests__/draftPublishDoor-37440';

const held = vi.hoisted(() => ({ fetch: vi.fn() }));

vi.mock('../../../hooks/useCanAuthorMetadata.js', () => ({ useCanAuthorMetadata: () => true }));
vi.mock('../../metadata-admin/i18n.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'zh-CN',
}));
vi.mock('../../../providers/MetadataProvider.js', () => ({ useMetadataType: () => ({ items: [] }) }));
vi.mock('./members/MembersTab.js', () => ({ MembersTab: () => <div data-testid="members-tab" /> }));
vi.mock('../../metadata-admin/previews/PermissionPreview.js', () => ({ PermissionPreview: () => <div /> }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }));
// The save dialogs ask the access-impact door; serve it from a double, never a socket.
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createAuthenticatedFetch: () => held.fetch,
}));

const env = vi.hoisted(() => ({
  client: null as unknown,
  ask: null as unknown as () => Promise<string | null>,
  packages: [] as Array<{ id: string; name: string; writable: boolean }>,
  ensureOrg: null as unknown as () => Promise<{ packageId: string; created: boolean; writable: boolean }>,
}));
vi.mock('../../metadata-admin/useMetadata.js', () => ({ useMetadataClient: () => env.client }));
vi.mock('../../metadata-admin/PackageCreateAsk.js', () => ({ usePackageCreateAsk: () => ({ ask: env.ask, dialog: null }) }));
vi.mock('../../studio-design/packageSummaryRead.js', () => ({ fetchPackageSummaries: async () => env.packages }));
vi.mock('../../studio-design/packages-io.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../studio-design/packages-io.js')>();
  return {
    ensureCustomizationPackage: async (base: string) => ({ packageId: `${base}.custom` }),
    fetchListedPackageManifests: async () => new Map(),
    listedPackageVersion: () => '4.0.0',
    // The landing rule as it is, over this file's ensure door.
    organizationCustomizationLanding: (listed: { writable: boolean } | undefined) =>
      actual.organizationCustomizationLanding(listed, () => env.ensureOrg()),
  };
});
vi.mock('../../../services/suggestedBindingsApi.js', () => ({
  confirmSuggestedBinding: vi.fn(async () => ({ bindingCreated: true })),
  dismissSuggestedBinding: vi.fn(async () => ({})),
  reopenSuggestedBinding: vi.fn(async () => ({})),
  listSuggestedBindings: vi.fn(async () => []),
}));

const CRM = 'com.example.crm';
const CUSTOM = 'com.example.crm.custom';
/** The deployment's organization customization package (「组织定制」). */
const ORG = 'com.objectstack.organization-customization';
const PACKAGES = [
  { id: CRM, name: 'CRM', writable: false },
  { id: CUSTOM, name: 'CRM (custom)', writable: true },
];
const SETS: ServedPermissionSet[] = [
  { name: 'member_default', label: '成员 — 标准访问', _packageId: 'com.objectstack.identity' },
];
const POSITIONS: ServedPosition[] = [
  { name: 'org_admin', label: '组织管理员', _packageId: 'com.objectstack.identity', _holderCount: 1 },
  { name: 'everyone', label: '全体成员', _holderCount: 9, permissionSets: ['member_default'] },
];

let door: DraftPublishDoor;

/** The stub client: the catalog's list reads beside the item doors of the double. */
function stubClient(): void {
  door = draftPublishDoor();
  door.client.get = async (type, name, options = {}) => {
    door.calls.push(['get', type, name, options]);
    return POSITIONS.find((p) => p.name === name) ?? null;
  };
  env.client = Object.assign(door.client, {
    list: vi.fn(async (type: string) => (type === 'position' ? POSITIONS : SETS)),
  });
}

import { SetupPositionsPage } from './SetupPositionsPage';

const BASE = '/apps/com.objectstack.setup/component/security/access-directory/position';

function Where() {
  const { pathname } = useLocation();
  return <output data-testid="where">{pathname}</output>;
}

async function mountNew() {
  render(
    <MemoryRouter initialEntries={[`${BASE}/new`]}>
      <Where />
      <Routes>
        <Route path={`${BASE}/*`} element={<SetupPositionsPage />} />
      </Routes>
    </MemoryRouter>,
  );
  await waitFor(() => expect(screen.queryByTestId('setup-positions-loading')).toBeNull());
}

async function submitRegionalLead() {
  fireEvent.change(await screen.findByTestId('position-form-label'), { target: { value: 'Regional lead' } });
  fireEvent.click(screen.getByTestId('position-form-submit'));
}

const ZH = positionsCopy('zh-CN');
const where = () => screen.getByTestId('where').textContent;

beforeEach(() => {
  vi.clearAllMocks();
  env.packages = PACKAGES;
  held.fetch.mockReset();
  held.fetch.mockImplementation(async () => new Response(JSON.stringify({ success: false }), { status: 503 }));
  env.ask = vi.fn(async () => CUSTOM);
  env.ensureOrg = vi.fn(async () => ({ packageId: ORG, created: true, writable: true }));
  stubClient();
});
afterEach(() => cleanup());

describe('[objectstack#40333] a new position lands in 组织定制', () => {
  it('with 组织定制 listed writable, the create saves into it without asking its ensure door', async () => {
    env.packages = [...PACKAGES, { id: ORG, name: 'Organization customization', writable: true }];
    await mountNew();
    await submitRegionalLead();
    await waitFor(() => expect(where()).toBe(`${BASE}/position_regional_lead`));
    expect(env.ensureOrg).not.toHaveBeenCalled();
    expect(env.ask).not.toHaveBeenCalled();
    expect(door.calls.filter(([d]) => d !== 'get').map(([d, , , o]) => [d, (o as { packageId?: string }).packageId])).toEqual([
      ['save', ORG],
      ['publish', ORG],
    ]);
  });

  it('a refused ensure is said in the form with the door\'s reason, and nothing is written', async () => {
    env.ensureOrg = vi.fn(async () => {
      throw Object.assign(new Error('Only the platform operator may create it.'), { status: 403 });
    });
    await mountNew();
    await submitRegionalLead();
    expect(await screen.findByTestId('position-form-error')).toHaveTextContent(
      ZH['form.whereRefused'].replace('{reason}', 'Only the platform operator may create it.'),
    );
    expect(env.ask).not.toHaveBeenCalled();
    expect(door.calls.filter(([d]) => d !== 'get')).toEqual([]);
  });

  it('a 组织定制 listed read-only is said in the form, and nothing is written', async () => {
    env.packages = [...PACKAGES, { id: ORG, name: 'Organization customization', writable: false }];
    await mountNew();
    await submitRegionalLead();
    expect(await screen.findByTestId('position-form-error')).toHaveTextContent(ZH['form.whereReadOnly']);
    expect(env.ensureOrg).not.toHaveBeenCalled();
    expect(env.ask).not.toHaveBeenCalled();
    expect(door.calls.filter(([d]) => d !== 'get')).toEqual([]);
  });
});
