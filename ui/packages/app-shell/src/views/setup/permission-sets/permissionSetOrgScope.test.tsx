// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43413 — a permission set belongs to the environment, the people
 * its page counts are the active organization's, and the server refuses to
 * delete it while anyone in any organization holds it. The page says so,
 * unless the server said the environment has one organization:
 *  1. Several: every count names this organization, and the confirmation ends
 *     with one fixed sentence about the others.
 *  2. Not known (no answer yet, or a failed read): as with several.
 *  3. One: the words are the ones the page had before.
 */

import '@testing-library/jest-dom/vitest';
// The page's source reach loads these lazily; pay that load during collection (check:test-source-alias).
import '@objectstack/spec/identity';
import '@objectstack/spec/security';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { SetupPermissionSetsData } from './useSetupPermissionSets.js';
import type { ServedPermissionSetUsage } from './permissionSetsModel.js';
import type { ServedPosition } from '../positions/positionsModel.js';

type Config = () => Promise<{ features?: { multiOrgEnabled?: boolean } }>;
const held = vi.hoisted(() => ({ locale: 'en', getAuthConfig: (async () => ({})) as Config }));

vi.mock('@object-ui/auth', async (importOriginal) => {
  const original = await importOriginal<typeof import('@object-ui/auth')>();
  return {
    ...original,
    useAuth: () => ({ ...original.useAuth(), isAuthEnabled: true, getAuthConfig: held.getAuthConfig }),
  };
});
vi.mock('../upgradeNotices/useUpgradeFindings.js', () => ({
  useUpgradeFindings: () => ({ read: { state: 'off' }, refresh: async () => undefined }),
}));
vi.mock('../../../hooks/useCanAuthorMetadata.js', () => ({ useCanAuthorMetadata: () => true }));
vi.mock('../../metadata-admin/i18n.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => held.locale,
}));
vi.mock('../../../providers/MetadataProvider.js', () => ({ useMetadataType: () => ({ items: [] }) }));
vi.mock('../../metadata-admin/useMetadata.js', () => ({ useMetadataClient: () => ({}) }));
vi.mock('../../metadata-admin/PackageCreateAsk.js', () => ({ usePackageCreateAsk: () => ({ ask: vi.fn(), dialog: null }) }));

let data: SetupPermissionSetsData;
vi.mock('./useSetupPermissionSets.js', () => ({ useSetupPermissionSets: () => data }));

import { SetupPermissionSetsPage } from './SetupPermissionSetsPage';
import { RestoreAllDialog, SaveAdjustmentDialog } from './permissionSetAdjustmentUi.js';
import { PermissionSetsContext } from './permissionSetsUi.js';

const OWN = 'com.example.crm.custom';
const BASE = '/apps/com.objectstack.setup/component/security/access-directory/permission';
const POSITIONS: ServedPosition[] = [{ name: 'region_mgr', label: 'Regional manager', _packageId: OWN, _holderCount: 3 }];

const USED = { _usedByPositions: ['region_mgr'], _holderCount: 3, _directHolderCount: 0 };
const HELD = { _usedByPositions: [], _holderCount: 1, _directHolderCount: 1 };
const UNUSED = { _usedByPositions: [], _holderCount: 0, _directHolderCount: 0 };
const NOT_READ = { _usedByPositions: [], _holderCount: null, _directHolderCount: null };

const several: Config = async () => ({ features: { multiOrgEnabled: true } });
const one: Config = async () => ({ features: { multiOrgEnabled: false } });

function serve(usage: Partial<ServedPermissionSetUsage>) {
  const set = { name: 'partner_export', label: 'Partner export', _packageId: OWN, objects: {}, ...usage } as ServedPermissionSetUsage;
  data = {
    loading: false,
    error: null,
    sets: [set],
    positions: POSITIONS,
    positionsByName: new Map(POSITIONS.map((p) => [p.name, p])),
    packages: new Map([[OWN, { id: OWN, name: 'CRM customization', writable: true }]]),
    capabilities: [{ name: 'manage_users', label: 'Manage users' }],
    declaredCapabilities: [],
    refresh: async () => {},
  };
}

async function open(usage: Partial<ServedPermissionSetUsage>, tab = 'objects') {
  serve(usage);
  render(
    <MemoryRouter initialEntries={[`${BASE}/partner_export/${tab}`]}>
      <Routes>
        <Route path={`${BASE}/*`} element={<SetupPermissionSetsPage />} />
      </Routes>
    </MemoryRouter>,
  );
  // Let the served answer in.
  await act(async () => {});
}

async function confirmation(usage: Partial<ServedPermissionSetUsage>): Promise<string> {
  await open(usage);
  fireEvent.keyDown(screen.getByTestId('permission-set-more'), { key: 'Enter' });
  fireEvent.click(await screen.findByTestId('permission-set-delete'));
  await screen.findByTestId('permission-set-delete-confirm');
  return screen.getByTestId('position-confirm-body').textContent ?? '';
}

const intro = () => screen.getByTestId('permission-set-page-intro').textContent;

beforeEach(() => {
  held.locale = 'en';
  held.getAuthConfig = several;
});
afterEach(cleanup);

const ELSEWHERE_EN =
  'People are counted in this organization only: while anyone in another organization holds it, it is not deleted. This cannot be undone.';
const ELSEWHERE_ZH = '人数只算本组织：其他组织里只要还有人持有，就不会删除。删除后无法恢复。';

describe('[#43413] an environment with several organizations', () => {
  it.each([
    ['en', 'used', USED, 'It is used by “Regional manager”. Take it out of them first; it cannot be deleted while a position uses it. This cannot be undone.'],
    ['en', 'held directly', HELD, `No position uses it. 1 person in this organization holds it directly. After deleting they lose these permissions at once. ${ELSEWHERE_EN}`],
    ['en', 'unused', UNUSED, `No position uses it, and nobody in this organization holds it. ${ELSEWHERE_EN}`],
    ['en', 'not read', NOT_READ, `No position uses it. Whether anyone holds it could not be read. After deleting, anyone who does loses these permissions at once. ${ELSEWHERE_EN}`],
    ['zh-CN', 'used', USED, '正在被「Regional manager」使用，要先从这些岗位中移出，才能删除。删除后无法恢复。'],
    ['zh-CN', 'held directly', HELD, `没有岗位使用。本组织有 1 人直接持有。删除后他们立即失去这些权限。${ELSEWHERE_ZH}`],
    ['zh-CN', 'unused', UNUSED, `没有岗位使用，本组织也没有人持有。${ELSEWHERE_ZH}`],
  ])('%s, %s: the confirmation counts this organization and says what the others do', async (locale, _state, usage, text) => {
    held.locale = locale;
    expect(await confirmation(usage)).toBe(text);
  });

  it('the usage numbers say the same scope: the line under the title, the usage tab and the save bar', async () => {
    await open(USED, 'usage');
    expect(intro()).toBe('Used by 1 position, 3 people · people counted in this organization only');
    expect(screen.getByTestId('permission-set-usage-scope')).toHaveTextContent('counted in this organization only');
    cleanup();
    await open(USED, 'system');
    fireEvent.click(screen.getByTestId('permission-set-capability-switch'));
    expect(screen.getByTestId('permission-set-save-bar')).toHaveTextContent(
      'Saving takes effect at once for 3 people in this organization, and for anyone who holds it in another.',
    );
  });

  it('a line that counts nobody states no scope', async () => {
    await open(NOT_READ);
    expect(intro()).toBe('Used by 0 positions');
  });
});

describe('[#43413] whether there are several is not known', () => {
  it.each<[string, Config]>([
    ['the answer is not in yet', () => new Promise(() => {})],
    ['the read failed', async () => Promise.reject(new Error('offline'))],
    ['the server does not say', async () => ({})],
  ])('%s: "nobody uses it" is not claimed for the environment', async (_case, config) => {
    held.getAuthConfig = config;
    expect(await confirmation(UNUSED)).toBe(`No position uses it, and nobody in this organization holds it. ${ELSEWHERE_EN}`);
  });
});

describe('[#43413] an environment with one organization reads as before', () => {
  beforeEach(() => {
    held.getAuthConfig = one;
  });

  it.each([
    ['en', USED, 'It is used by “Regional manager”. Take it out of them first; it cannot be deleted while a position uses it. This cannot be undone.'],
    ['en', HELD, 'No position uses it. 1 person holds it directly. After deleting they lose these permissions at once. This cannot be undone.'],
    ['en', UNUSED, 'No position or person uses it. This cannot be undone.'],
    ['zh-CN', UNUSED, '没有岗位或个人在用。删除后无法恢复。'],
  ])('%s: the confirmation %#', async (locale, usage, text) => {
    held.locale = locale;
    expect(await confirmation(usage)).toBe(text);
  });

  it('the usage numbers', async () => {
    await open(USED, 'usage');
    expect(intro()).toBe('Used by 1 position, 3 people');
    expect(screen.queryByTestId('permission-set-usage-scope')).toBeNull();
  });
});

describe('[#43764] the list and the dialogs of an adjusted app set', () => {
  const EXTERNAL = {
    widened: [],
    holders: {
      anchors: [],
      guestDoorRequested: false,
      externalMembers: { held: true, positions: [{ position: 'region_mgr', people: 2 }] },
      delegatedAdmins: { assignable: false, scopes: [] },
    },
  };
  const never = async () => null;

  /** The three places, as one administrator reads them. */
  async function read() {
    serve(USED);
    render(
      <MemoryRouter initialEntries={[BASE]}>
        <Routes>
          <Route path={`${BASE}/*`} element={<SetupPermissionSetsPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await act(async () => {});
    const list = screen.queryByTestId('setup-permission-sets-scope')?.textContent ?? null;
    expect(screen.getAllByTestId('permission-set-people')[0]).toHaveTextContent('3');
    cleanup();
    const inContext = async (dialog: React.ReactElement) => {
      render(
        <MemoryRouter>
          <PermissionSetsContext.Provider value={{ data, canWrite: true } as unknown as React.ContextType<typeof PermissionSetsContext>}>{dialog}</PermissionSetsContext.Provider>
        </MemoryRouter>,
      );
      await act(async () => {});
      const text = screen.getByTestId('position-confirm-body').textContent ?? '';
      cleanup();
      return text;
    };
    const save = await inContext(
      <SaveAdjustmentDialog label="Partner export" changes={[]} check={EXTERNAL} usedBy={['region_mgr']} people={3} onSave={never} onClose={() => {}} />,
    );
    const restore = await inContext(<RestoreAllDialog label="Partner export" adjustment={null} people={3} onConfirm={never} onClose={() => {}} />);
    return { list, save, restore };
  }

  it.each([
    ['several', several],
    ['not known', async () => { throw new Error('offline'); }],
  ] as Array<[string, Config]>)('%s: each says its people are this organization\'s', async (_name, config) => {
    held.getAuthConfig = config;
    const en = await read();
    expect(en.list).toBe('People are counted in this organization only; permission sets are shared by the whole environment.');
    expect(en.save).toContain('used by 1 position: Regional manager, 3 people in this organization. The change reaches all of them at once, and anyone who holds it in another.');
    expect(en.save).toContain('position “Regional manager”, 2 people in this organization');
    expect(en.restore).toContain('The 3 people in this organization who use it, and anyone who holds it in another, get the app default at once');
    held.locale = 'zh-CN';
    const zh = await read();
    expect(zh.list).toBe('人数只算本组织；权限集由整个环境共用。');
    expect(zh.save).toContain('本组织共 3 人。改动对他们立即生效，其他组织里如果有人持有，也一样。');
    expect(zh.save).toContain('岗位「Regional manager」，本组织 2 人');
    expect(zh.restore).toContain('本组织使用它的 3 人立即按应用默认生效，其他组织里如果有人持有，也一样；以后随应用升级更新。');
  });

  it('one organization: they read as before', async () => {
    held.getAuthConfig = one;
    const en = await read();
    expect(en.list).toBeNull();
    expect(en.save).toContain('used by 1 position: Regional manager, 3 people in all. The change reaches all of them at once.');
    expect(en.save).toContain('position “Regional manager”, 2 people)');
    expect(en.restore).toContain('The 3 people who use it get the app default at once, and from then on it follows app updates.');
    held.locale = 'zh-CN';
    const zh = await read();
    expect(zh.save).toContain('共 3 人。改动对他们立即生效。');
    expect(zh.save).toContain('岗位「Regional manager」，2 人');
    expect(zh.restore).toContain('使用它的 3 人立即按应用默认生效，以后随应用升级更新。');
  });
});
