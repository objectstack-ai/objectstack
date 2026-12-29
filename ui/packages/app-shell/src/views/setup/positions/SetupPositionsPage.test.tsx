// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41277 — Setup's positions list and a position's page, rendered
 * over a served catalog. The page's own data hook (`useSetupPositions`) and
 * write module (`positionWrites.ts`) run for real, over a stub metadata
 * client: its list reads serve the catalog, and its item doors are the
 * stateful double of the `/meta` draft and publish doors
 * (`draftPublishDoor-37440`), whose served read answers a translated
 * position as a `zh` session is served it. The suggestion record is a spy.
 *  1. The list: built-in anchors first, a source per row, the server's people
 *     count ('—' when it served none), the sets each row uses, the everyone
 *     row's pending suggestions, a search, and loading / failed / empty /
 *     no-match states.
 *  2. The page is a tab frame: 权限集, 成员 (not on the anchors or the platform
 *     administrator), 能做什么,
 *     each at its own absolute address.
 *  3. An app's position offers no 移除 / 添加权限集, no 编辑, no 删除; an own
 *     position offers them. Adding or removing a set, the edit dialog, a
 *     create and a delete reach the item doors with the position as AUTHORED
 *     (never the served translation), pinned. A draft pending from elsewhere
 *     refuses each of them with one sentence, nothing written and the draft
 *     kept. A concurrent edit and a refused save are said, and the page
 *     re-reads. A set the server does not grant is marked not in
 *     force.
 *  4. 全体成员: an app's suggestion is accepted or declined on the suggestion
 *     record, and the page re-reads; an accepted one may be removed; an
 *     acceptance the server did not put in force says so; a refused
 *     suggestion read says why.
 *  5. The read-only admin: the same pages, every write control absent, one
 *     line saying they can view but not change, and no suggestion read.
 *  6. objectstack#41800 — an app's position adjusted in place: the controls
 *     by source kind (an app's position for a writer only; never the
 *     anchors, a platform position or a read-only admin), the 「已调整」
 *     mark, the comparison line, the added card, the grey removed line, and
 *     a change saved through the save dialog — what it adds and which
 *     delegates lose reach — sent to the server's adjustment door, the
 *     pair's `position_extension` row's one write.
 *  7. objectstack#41802 — the position save dialog (S23) and 「恢复为应用默认」
 *     (S14) mount the shared impact panel, fed with the row the write would
 *     leave, unsaved (the access-impact door a fetch double, down unless a case
 *     serves it); with the door unavailable each dialog still saves.
 *  9. objectstack#44011 / #44076 — 「添加权限」 puts a new supplemental set in
 *     「组织定制」 (set up on the first save, never a package question), and a
 *     colleague's write in between is said in the reader's words.
 *  8. objectstack#42649 — 「添加权限」 offers the hierarchy record scopes only
 *     when discovery says they are enforced, and words the publish gate's
 *     refusal of a stored one.
 */

import '@testing-library/jest-dom/vitest';
// The page's source reach loads these lazily; pay that load during collection (check:test-source-alias).
import '@objectstack/spec/identity';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { SidebarProvider } from '@object-ui/components';
import { AdapterCtx } from '@object-ui/react';
import { toast } from 'sonner';
import type { AccessImpactAnswer, AccessImpactPerson } from '@objectstack/spec/security';
import type { ServedPermissionSet, ServedPosition } from './positionsModel.js';
import type { SuggestedBinding } from '../../../services/suggestedBindingsApi.js';
import { fill, positionsCopy } from './positionsCopy.js';
import { ACCESS_WORD_FALLBACK, scopeWordValues } from '../accessVocabularyWords.js';
import { i18nWithServedMessages, SCOPES_REWORDED } from '../__tests__/accessVocabularyServed.js';
import { draftPublishDoor, type DraftPublishDoor } from '../../__tests__/draftPublishDoor-37440';

const held = vi.hoisted(() => ({ canWrite: true, locale: 'zh-CN', fetch: vi.fn(), objects: [] as unknown[] }));

vi.mock('../../../hooks/useCanAuthorMetadata.js', () => ({ useCanAuthorMetadata: () => held.canWrite }));
vi.mock('../../metadata-admin/i18n.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => held.locale,
}));
vi.mock('../../../providers/MetadataProvider.js', () => ({
  useMetadataType: (type: string) => ({ items: type === 'object' ? held.objects : [] }),
}));
vi.mock('./members/MembersTab.js', () => ({
  MembersTab: ({ position }: { position: { name: string } }) => <div data-testid="members-tab" data-name={position.name} />,
}));
vi.mock('../../metadata-admin/previews/PermissionPreview.js', () => ({ PermissionPreview: () => <div /> }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }));
// objectstack#41802 — the save dialogs ask the access-impact door; serve it from a double, never a socket.
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createAuthenticatedFetch: () => held.fetch,
}));

const env = vi.hoisted(() => ({
  client: null as unknown,
  ask: null as unknown as () => Promise<string | null>,
  packages: [] as Array<{ id: string; name: string; writable: boolean }>,
  /** objectstack#40333 — the organization customization package's ensure door. */
  ensureOrg: null as unknown as () => Promise<{ packageId: string; created: boolean; writable: boolean }>,
}));
vi.mock('../../metadata-admin/useMetadata.js', () => ({ useMetadataClient: () => env.client }));
vi.mock('../../metadata-admin/PackageCreateAsk.js', () => ({ usePackageCreateAsk: () => ({ ask: env.ask, dialog: null }) }));
vi.mock('../../studio-design/packageSummaryRead.js', () => ({ fetchPackageSummaries: async () => env.packages }));
vi.mock('../../studio-design/packages-io.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../studio-design/packages-io.js')>();
  return {
    // objectstack#41800 — the ensure door answers the pair, where the row is read.
    ensureCustomizationPackage: async (base: string) => ({ packageId: `${base}.custom` }),
    fetchListedPackageManifests: async () => new Map(),
    listedPackageVersion: () => '4.0.0',
    // objectstack#40333 — the landing rule as it is, over this file's ensure door.
    organizationCustomizationLanding: (listed: { writable: boolean } | undefined) =>
      actual.organizationCustomizationLanding(listed, () => env.ensureOrg()),
  };
});

// The server's position adjustment door (`PUT /security/positions/:name/adjustment`),
// the row's one write: over the double's state, it stores the difference with
// the app's version as `basedOn`, or deletes the row when both lists are empty.
const adjustDoor = vi.hoisted(() => ({
  sent: [] as Array<[string, Record<string, unknown>]>,
  submit: null as null | ((position: string, request: Record<string, unknown>) => Promise<unknown>),
}));
vi.mock('./positionWrites.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./positionWrites.js')>()),
  submitPositionAdjustment: async (position: string, request: Record<string, unknown>) => {
    adjustDoor.sent.push([position, request]);
    return adjustDoor.submit!(position, request);
  },
}));

const api = vi.hoisted(() => ({
  confirmSuggestedBinding: vi.fn(async () => ({ bindingCreated: true })),
  dismissSuggestedBinding: vi.fn(async () => ({})),
  reopenSuggestedBinding: vi.fn(async () => ({})),
  listSuggestedBindings: vi.fn(async (): Promise<SuggestedBinding[]> => []),
}));
vi.mock('../../../services/suggestedBindingsApi.js', () => api);

const CRM = 'com.example.crm';
const CUSTOM = 'com.example.crm.custom';
/** objectstack#40333 — the deployment's organization customization package (「组织定制」). */
const ORG = 'com.objectstack.organization-customization';
const PACKAGES = [
  { id: CRM, name: 'CRM', writable: false },
  { id: CUSTOM, name: 'CRM (custom)', writable: true },
];
const SETS: ServedPermissionSet[] = [
  { name: 'member_default', label: '成员 — 标准访问', _packageId: 'com.objectstack.identity' },
  { name: 'crm_sales_user', label: 'CRM 销售用户', _packageId: CRM, objects: { crm_account: { allowRead: true } } },
  { name: 'crm_export', label: '数据导出', _packageId: CRM, description: '导出报表' },
];
/** The own position as its author wrote it; the catalog serves it translated. */
const REGION_AUTHORED = {
  name: 'region_mgr',
  label: 'East China regional manager',
  description: 'Runs the East China region',
  permissionSets: ['crm_sales_user'],
};
const POSITIONS: ServedPosition[] = [
  { name: 'org_admin', label: '组织管理员', _packageId: 'com.objectstack.identity', _holderCount: 1 },
  { ...REGION_AUTHORED, label: '华东区域经理', description: '负责华东区域', _packageId: CUSTOM, _holderCount: 3 },
  { name: 'guest', label: '访客', _holderCount: null },
  { name: 'sales_rep', label: '销售代表', _packageId: CRM, _holderCount: 5, permissionSets: ['crm_sales_user'] },
  { name: 'everyone', label: '全体成员', _holderCount: 9, permissionSets: ['member_default'] },
];
const suggestion = (over: Partial<SuggestedBinding>): SuggestedBinding =>
  ({ id: 's1', anchor: 'everyone', package_id: CRM, permission_set_name: 'crm_export', status: 'pending', ...over }) as SuggestedBinding;

/** What the list reads serve: the catalog, a read that never answers, or a refusal. */
const catalog: { positions: ServedPosition[] | 'pending' | Error; sets: ServedPermissionSet[] } = {
  positions: POSITIONS,
  sets: SETS,
};

let door: DraftPublishDoor;
let listReads: ReturnType<typeof vi.fn>;

/** The stub client: the catalog's list reads beside the item doors of the double. */
function stubClient(): void {
  door = draftPublishDoor();
  door.seedLive('position', 'region_mgr', CUSTOM, REGION_AUTHORED);
  // The served read answers what the catalog serves: the translated position.
  door.client.get = async (type, name, options = {}) => {
    door.calls.push(['get', type, name, options]);
    return Array.isArray(catalog.positions) ? catalog.positions.find((p) => p.name === name) ?? null : null;
  };
  listReads = vi.fn(async (type: string) => {
    if (type !== 'position') return catalog.sets;
    if (catalog.positions === 'pending') return new Promise(() => {});
    if (catalog.positions instanceof Error) throw catalog.positions;
    return catalog.positions;
  });
  env.client = Object.assign(door.client, { list: listReads });
  adjustDoor.sent = [];
  adjustDoor.submit = async (position, request) => {
    const addSets = (request.addSets as unknown[] | undefined) ?? [];
    const removeSets = (request.removeSets as unknown[] | undefined) ?? [];
    if (addSets.length === 0 && removeSets.length === 0) {
      await door.client.reset('position_extension', position, { packageId: CUSTOM });
    } else {
      door.seedLive('position_extension', position, CUSTOM, {
        extend: position,
        ...(addSets.length > 0 ? { addSets } : {}),
        ...(removeSets.length > 0 ? { removeSets } : {}),
        basedOn: '4.0.0',
      });
    }
    return { kind: 'published' };
  };
}

const positionReads = () => listReads.mock.calls.filter(([type]) => type === 'position').length;
const doorCall = (name: string) => door.calls.filter(([d]) => d === name);

import { SetupPositionsPage } from './SetupPositionsPage';
import { ShellPageActionsScope, ShellSidebarExpandFallback } from '../../../layout/ShellPageActions';
import { positionPaths } from './PositionPage';

const BASE = '/apps/com.objectstack.setup/component/security/access-directory/position';

function Where() {
  const { pathname } = useLocation();
  return <output data-testid="where">{pathname}</output>;
}

function render_(path: string) {
  return render(
    <MemoryRouter initialEntries={[`${BASE}${path}`]}>
      <Where />
      <Routes>
        <Route path={`${BASE}/*`} element={<SetupPositionsPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

/**
 * Mount at `path` and wait until the page's reads have answered AND the address
 * has settled at `landsAt` (by default `path` itself). A position's page sends
 * its bare address on to its first tab with a `<Navigate>`, which navigates from
 * an effect, a commit after the one that clears the loading placeholders: a
 * mount that waited on the placeholders alone handed the test an address the
 * redirect had not reached yet.
 */
async function mount(path = '', landsAt = path) {
  const view = render_(path);
  await waitFor(() => {
    expect(screen.queryByTestId('setup-positions-loading')).toBeNull();
    expect(screen.queryByTestId('position-page-loading')).toBeNull();
    expect(screen.getByTestId('where').textContent).toBe(`${BASE}${landsAt}`);
  });
  return view;
}

const ZH = positionsCopy('zh-CN');
const where = () => screen.getByTestId('where').textContent;
const rows = () => screen.getAllByTestId('setup-position-row');
const conflict = () =>
  Object.assign(new Error('the version token sent is not the current version'), { status: 409, code: 'METADATA_CONFLICT' });

/** Another writer's pending draft of the own position (Studio's, the assistant's). */
async function theirDraft(body: Record<string, unknown>): Promise<string> {
  const receipt = (await door.client.save('position', 'region_mgr', body, { mode: 'draft', packageId: CUSTOM })) as {
    version: string;
  };
  door.calls.length = 0;
  return receipt.version;
}

/** Add `crm_export` to the own position through the picker. */
async function addExportSet() {
  fireEvent.click(screen.getByTestId('position-set-add'));
  const options = await screen.findAllByTestId('position-add-set-option');
  fireEvent.click(within(options.find((o) => o.getAttribute('data-set') === 'crm_export')!).getByRole('radio'));
  fireEvent.click(screen.getByTestId('position-add-set-confirm'));
}

beforeEach(() => {
  held.canWrite = true;
  held.locale = 'zh-CN';
  catalog.positions = POSITIONS;
  catalog.sets = SETS;
  env.packages = PACKAGES;
  vi.clearAllMocks();
  held.objects = [];
  held.fetch.mockReset();
  held.fetch.mockImplementation(async () => new Response(JSON.stringify({ success: false }), { status: 503 }));
  api.listSuggestedBindings.mockResolvedValue([suggestion({})]);
  api.confirmSuggestedBinding.mockResolvedValue({ bindingCreated: true });
  env.ask = vi.fn(async () => CUSTOM);
  env.ensureOrg = vi.fn(async () => ({ packageId: ORG, created: true, writable: true }));
  stubClient();
});
afterEach(() => cleanup());

describe('the positions list', () => {
  it('lists the anchors first, then app, own and platform positions, each with its source, count and sets', async () => {
    await mount();
    expect(rows().map((r) => r.getAttribute('data-position'))).toEqual([
      'everyone',
      'guest',
      'sales_rep',
      'region_mgr',
      'org_admin',
    ]);
    const sources = rows().map((r) => within(r).getByTestId('position-source').getAttribute('data-source'));
    expect(sources).toEqual(['builtin', 'builtin', 'app', 'own', 'platform']);
    const people = rows().map((r) => within(r).getByTestId('position-people').textContent);
    expect(people).toEqual(['9', '—', '5', '3', '1']);
    expect(within(rows()[2]).getByTestId('setup-position-sets')).toHaveTextContent('CRM 销售用户');
    expect(within(rows()[0]).getByTestId('setup-position-pending')).toBeInTheDocument();
    expect(screen.getByTestId('setup-positions-new')).toBeInTheDocument();
    // The hook read the catalog once, with the grants, and the suggestions for a writer.
    expect(listReads).toHaveBeenCalledWith('position', { include: 'grants' });
    expect(positionReads()).toBe(1);
    expect(api.listSuggestedBindings).toHaveBeenCalledTimes(1);
  });

  it('searches label, app name and the sets a row uses; CONTROL — no match says so', async () => {
    await mount();
    const search = screen.getByTestId('setup-positions-search');
    fireEvent.change(search, { target: { value: '销售用户' } });
    expect(rows().map((r) => r.getAttribute('data-position'))).toEqual(['sales_rep', 'region_mgr']);
    fireEvent.change(search, { target: { value: 'CRM' } });
    expect(rows().map((r) => r.getAttribute('data-position'))).toContain('sales_rep');
    fireEvent.change(search, { target: { value: '不存在的岗位' } });
    expect(screen.queryAllByTestId('setup-position-row')).toHaveLength(0);
    expect(screen.getByTestId('setup-positions-no-match')).toBeInTheDocument();
  });

  it('opens a position at its own absolute address', async () => {
    await mount();
    fireEvent.click(rows()[2]);
    expect(where()).toBe(`${BASE}/sales_rep/sets`);
  });

  it('a read still on the wire shows the loading state', () => {
    catalog.positions = 'pending';
    render_('');
    expect(screen.getByTestId('setup-positions-loading')).toBeInTheDocument();
  });

  it.each<[string, () => void, string]>([
    ['a failed read', () => (catalog.positions = new Error('boom')), 'setup-positions-load-failed'],
    ['no positions', () => (catalog.positions = []), 'setup-positions-empty'],
  ])('%s has its own state', async (_label, arrange, testId) => {
    arrange();
    await mount();
    expect(screen.getByTestId(testId)).toBeInTheDocument();
  });

  it('the create address opens the new-position form over the list', async () => {
    await mount('/new');
    expect(await screen.findByTestId('position-form-dialog')).toBeInTheDocument();
    expect(screen.getByTestId('setup-positions-list')).toBeInTheDocument();
  });

  it('[objectstack#40333] a create asks the ensure door of 组织定制, then is written into it as a create, published, and opened, never asking for a package', async () => {
    await mount('/new');
    // The form says where it saves before the save, the package not there yet.
    expect(await screen.findByTestId('position-form-where')).toHaveTextContent(ZH['form.where']);
    fireEvent.change(await screen.findByTestId('position-form-label'), { target: { value: 'Regional lead' } });
    fireEvent.click(screen.getByTestId('position-form-submit'));
    await waitFor(() => expect(where()).toBe(`${BASE}/position_regional_lead`));
    expect(env.ensureOrg).toHaveBeenCalledTimes(1);
    expect(env.ask).not.toHaveBeenCalled();
    expect(door.calls.map(([d, , name, o]) => [d, name, o])).toEqual([
      ['save', 'position_regional_lead', { mode: 'draft', packageId: ORG, ifNoneMatch: '*', createOnly: true }],
      ['publish', 'position_regional_lead', { packageId: ORG, draftVersion: expect.any(String), ifNoneMatch: '*' }],
    ]);
    expect(door.liveOf('position', 'position_regional_lead', ORG)).toEqual({
      name: 'position_regional_lead',
      label: 'Regional lead',
    });
    expect(toast.success).toHaveBeenCalledWith(ZH['form.created']);
    expect(positionReads()).toBe(2);
  });

  it('the create address is refused as a system name; nothing is written', async () => {
    await mount('/new');
    fireEvent.change(await screen.findByTestId('position-form-label'), { target: { value: 'Regional lead' } });
    fireEvent.change(within(screen.getByTestId('position-form-key')).getByRole('textbox'), { target: { value: 'new' } });
    fireEvent.click(screen.getByTestId('position-form-submit'));
    expect(await screen.findByTestId('position-form-error')).toHaveTextContent('「new」是新建岗位表单的地址');
    expect(door.calls).toEqual([]);
  });
});

describe('a position\'s page is a tab frame', () => {
  it('an own position shows 权限集 / 成员（n） / 能做什么, each at its absolute address', async () => {
    await mount('/region_mgr', '/region_mgr/sets');
    const tabs = within(screen.getByTestId('position-tabs')).getAllByRole('link');
    expect(tabs.map((t) => t.textContent)).toEqual([ZH['tab.sets'], '成员（3）', ZH['tab.what']]);
    expect(tabs.map((t) => t.getAttribute('href'))).toEqual([
      `${BASE}/region_mgr/sets`,
      `${BASE}/region_mgr/members`,
      `${BASE}/region_mgr/what`,
    ]);
    expect(tabs[0]).toHaveAttribute('aria-current', 'page');
    fireEvent.click(tabs[1]);
    expect(screen.getByTestId('members-tab')).toHaveAttribute('data-name', 'region_mgr');
  });

  it('the anchors have no members tab', async () => {
    await mount('/everyone/sets');
    const ids = within(screen.getByTestId('position-tabs'))
      .getAllByRole('link')
      .map((t) => t.getAttribute('data-testid'));
    expect(ids).toEqual(['position-tab-link-sets', 'position-tab-link-what']);
  });

  it('an unknown position says so, with a way back to the list', async () => {
    await mount('/no_such/sets');
    expect(screen.getByTestId('position-page-not-found')).toBeInTheDocument();
  });

  it('positionPaths reads the absolute addresses off the location', () => {
    expect(positionPaths(`${BASE}/a/sets`, 'sets')).toEqual({ position: `${BASE}/a`, list: BASE });
    expect(positionPaths(`${BASE}/a/`, '')).toEqual({ position: `${BASE}/a`, list: BASE });
  });

  it('delete is the item\'s delete door at its package; the page re-reads and goes back to the list', async () => {
    await mount('/region_mgr/sets');
    fireEvent.keyDown(screen.getByTestId('position-more'), { key: 'Enter' });
    fireEvent.click(await screen.findByTestId('position-delete'));
    expect(await screen.findByTestId('position-delete-confirm')).toHaveTextContent('3 人');
    fireEvent.click(screen.getByTestId('position-confirm-ok'));
    await waitFor(() => expect(where()).toBe(BASE));
    expect(doorCall('reset')).toEqual([['reset', 'position', 'region_mgr', { packageId: CUSTOM }]]);
    expect(door.liveOf('position', 'region_mgr', CUSTOM)).toBeUndefined();
    expect(positionReads()).toBe(2);
  });

  it('a refused delete says the server\'s reason and stays', async () => {
    door.client.reset = async () => {
      throw new Error('岗位仍被引用');
    };
    await mount('/region_mgr/sets');
    fireEvent.keyDown(screen.getByTestId('position-more'), { key: 'Enter' });
    fireEvent.click(await screen.findByTestId('position-delete'));
    fireEvent.click(await screen.findByTestId('position-confirm-ok'));
    expect(await screen.findByTestId('position-confirm-error')).toHaveTextContent('岗位仍被引用');
    expect(where()).toBe(`${BASE}/region_mgr/sets`);
  });

  it('over a pending draft, delete is refused with nothing deleted, and the draft is kept', async () => {
    const theirs = { ...REGION_AUTHORED, label: 'Drafted in Studio' };
    await theirDraft(theirs);
    await mount('/region_mgr/sets');
    fireEvent.keyDown(screen.getByTestId('position-more'), { key: 'Enter' });
    fireEvent.click(await screen.findByTestId('position-delete'));
    fireEvent.click(await screen.findByTestId('position-confirm-ok'));
    expect(await screen.findByTestId('position-confirm-error')).toHaveTextContent(ZH['write.pendingDraft']);
    expect(doorCall('reset')).toEqual([]);
    expect(door.draftOf('position', 'region_mgr', CUSTOM)).toEqual(theirs);
    expect(door.liveOf('position', 'region_mgr', CUSTOM)).toEqual(REGION_AUTHORED);
    expect(where()).toBe(`${BASE}/region_mgr/sets`);
  });
});

describe('the edit dialog', () => {
  it('is seeded from the position as authored, never the served translation, and writes it back', async () => {
    await mount('/region_mgr/sets');
    fireEvent.click(screen.getByTestId('position-edit'));
    await waitFor(() => expect(screen.getByTestId('position-form-label')).toHaveValue(REGION_AUTHORED.label));
    expect(screen.getByTestId('position-form-description')).toHaveValue(REGION_AUTHORED.description);
    expect(doorCall('get')).toEqual([]);
    fireEvent.click(screen.getByTestId('position-form-delegatable'));
    fireEvent.click(screen.getByTestId('position-form-submit'));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(ZH['form.saved']));
    expect(door.liveOf('position', 'region_mgr', CUSTOM)).toEqual({ ...REGION_AUTHORED, delegatable: true });
    expect(doorCall('save')[0][3]).toEqual({ mode: 'draft', packageId: CUSTOM, ifNoneMatch: '*' });
  });

  it('a concurrent edit is said and the fields are read again', async () => {
    await mount('/region_mgr/sets');
    fireEvent.click(screen.getByTestId('position-edit'));
    await waitFor(() => expect(screen.getByTestId('position-form-label')).toHaveValue(REGION_AUTHORED.label));
    // Another admin publishes a new label after the dialog read.
    door.seedLive('position', 'region_mgr', CUSTOM, { ...REGION_AUTHORED, label: 'East region lead' });
    fireEvent.change(screen.getByTestId('position-form-description'), { target: { value: 'Mine' } });
    fireEvent.click(screen.getByTestId('position-form-submit'));
    expect(await screen.findByTestId('position-form-error')).toHaveTextContent(ZH['write.conflict']);
    await waitFor(() => expect(screen.getByTestId('position-form-label')).toHaveValue('East region lead'));
    expect(door.liveOf('position', 'region_mgr', CUSTOM)).toEqual({ ...REGION_AUTHORED, label: 'East region lead' });
    expect(door.draftOf('position', 'region_mgr', CUSTOM)).toBeUndefined();
    expect(positionReads()).toBe(2);
  });

  it('over a pending draft, the dialog says so and cannot save; nothing is written', async () => {
    const theirs = { ...REGION_AUTHORED, description: 'Drafted in Studio' };
    await theirDraft(theirs);
    await mount('/region_mgr/sets');
    fireEvent.click(screen.getByTestId('position-edit'));
    expect(await screen.findByTestId('position-form-error')).toHaveTextContent(ZH['write.pendingDraft']);
    fireEvent.change(screen.getByTestId('position-form-label'), { target: { value: 'Mine' } });
    fireEvent.click(screen.getByTestId('position-form-submit'));
    await waitFor(() => expect(screen.getByTestId('position-form-error')).toBeInTheDocument());
    expect(doorCall('save')).toEqual([]);
    expect(door.draftOf('position', 'region_mgr', CUSTOM)).toEqual(theirs);
    expect(door.liveOf('position', 'region_mgr', CUSTOM)).toEqual(REGION_AUTHORED);
  });
});

describe('the permission-sets tab', () => {
  it('an app\'s position offers no 移除, no 添加权限集, no 编辑 and no 删除', async () => {
    await mount('/sales_rep/sets');
    const cards = screen.getAllByTestId('position-set-card');
    expect(cards).toHaveLength(1);
    expect(within(cards[0]).getByTestId('position-source')).toHaveAttribute('data-source', 'app');
    for (const id of ['position-set-remove', 'position-set-add', 'position-edit', 'position-more']) {
      expect(screen.queryByTestId(id), id).toBeNull();
    }
  });

  it('an own position offers them; adding a set writes the authored definition with it, live', async () => {
    await mount('/region_mgr/sets');
    expect(screen.getByTestId('position-set-remove')).toBeInTheDocument();
    expect(screen.getByTestId('position-edit')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('position-set-add'));
    const options = await screen.findAllByTestId('position-add-set-option');
    // Platform sets and the sets already used are not offered.
    expect(options.map((o) => o.getAttribute('data-set'))).toEqual(['crm_export']);
    fireEvent.click(within(options[0]).getByRole('radio'));
    fireEvent.click(screen.getByTestId('position-add-set-confirm'));
    await waitFor(() => expect(positionReads()).toBe(2));
    // The author's words stay the definition: the served translation is never stored.
    expect(door.liveOf('position', 'region_mgr', CUSTOM)).toEqual({
      ...REGION_AUTHORED,
      permissionSets: ['crm_sales_user', 'crm_export'],
    });
    expect(doorCall('get')).toEqual([]);
  });

  it('over another writer\'s pending draft, adding or removing a set is refused: nothing written, their draft kept', async () => {
    const theirs = { ...REGION_AUTHORED, description: 'Drafted in Studio' };
    await theirDraft(theirs);
    await mount('/region_mgr/sets');
    await addExportSet();
    expect(await screen.findByTestId('position-add-set-error')).toHaveTextContent(ZH['write.pendingDraft']);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    fireEvent.click(screen.getByTestId('position-set-remove'));
    fireEvent.click(await screen.findByTestId('position-confirm-ok'));
    expect(await screen.findByTestId('position-confirm-error')).toHaveTextContent(ZH['write.pendingDraft']);
    expect(doorCall('save')).toEqual([]);
    expect(doorCall('publish')).toEqual([]);
    expect(door.draftOf('position', 'region_mgr', CUSTOM)).toEqual(theirs);
    expect(door.liveOf('position', 'region_mgr', CUSTOM)).toEqual(REGION_AUTHORED);
  });

  it('a concurrent edit is said, its own draft taken back, and the page re-reads; a refused save says the server\'s reason', async () => {
    const publish = door.client.publish;
    door.client.publish = async () => {
      door.client.publish = publish;
      throw conflict();
    };
    await mount('/region_mgr/sets');
    fireEvent.click(screen.getByTestId('position-set-remove'));
    fireEvent.click(await screen.findByTestId('position-confirm-ok'));
    expect(await screen.findByTestId('position-confirm-error')).toHaveTextContent(ZH['write.conflict']);
    expect(positionReads()).toBe(2);
    expect(doorCall('reset')[0][3]).toEqual({ state: 'draft', packageId: CUSTOM, ifMatch: expect.any(String) });
    expect(door.draftOf('position', 'region_mgr', CUSTOM)).toBeUndefined();
    expect(door.liveOf('position', 'region_mgr', CUSTOM)).toEqual(REGION_AUTHORED);

    door.client.save = async () => {
      throw new Error('包已锁定');
    };
    fireEvent.click(screen.getByTestId('position-confirm-ok'));
    await waitFor(() => expect(screen.getByTestId('position-confirm-error')).toHaveTextContent('包已锁定'));
  });

  it('a pending draft this admin may not read is never written over', async () => {
    door.client.getDraft = async () => {
      throw Object.assign(new Error('你不能读取这份草稿'), { status: 403 });
    };
    await mount('/region_mgr/sets');
    await addExportSet();
    expect(await screen.findByTestId('position-add-set-error')).toHaveTextContent('你不能读取这份草稿');
    expect(doorCall('save')).toEqual([]);
  });

  it('a named set the server does not grant is marked not in force; CONTROL — granted, or no grants served, it is not', async () => {
    const withGrants = (granted: string[] | undefined): ServedPosition[] =>
      POSITIONS.map((p) =>
        p.name === 'region_mgr'
          ? {
              ...p,
              permissionSets: ['crm_sales_user', 'crm_export'],
              ...(granted ? { _grantedPermissionSets: granted.map((name) => ({ name, via: 'definition' })) } : {}),
            }
          : p,
      );
    const marked = () =>
      screen
        .getAllByTestId('position-set-card')
        .filter((card) => within(card).queryByTestId('position-set-not-in-force'))
        .map((card) => card.getAttribute('data-set'));

    catalog.positions = withGrants(['crm_sales_user']);
    await mount('/region_mgr/sets');
    expect(marked()).toEqual(['crm_export']);
    const card = screen.getAllByTestId('position-set-card').find((c) => c.getAttribute('data-set') === 'crm_export')!;
    expect(card).toHaveAttribute('data-in-force', 'false');
    expect(card).toHaveTextContent(ZH['sets.state.notInForce']);
    // Removing still acts on the definition's names.
    expect(within(card).getByTestId('position-set-remove')).toBeInTheDocument();
    cleanup();

    catalog.positions = withGrants(['crm_sales_user', 'crm_export']);
    await mount('/region_mgr/sets');
    expect(marked()).toEqual([]);
    cleanup();

    catalog.positions = withGrants(undefined);
    await mount('/region_mgr/sets');
    expect(marked()).toEqual([]);
  });
});

describe('全体成员 and the app suggestions', () => {
  it('accept writes the suggestion record and re-reads', async () => {
    await mount('/everyone/sets');
    const pending = screen.getByTestId('position-suggestions-pending');
    fireEvent.click(within(pending).getByTestId('position-suggestion-accept'));
    await waitFor(() => expect(api.confirmSuggestedBinding).toHaveBeenCalledWith('s1'));
    await waitFor(() => expect(positionReads()).toBe(2));
    expect(toast.success).toHaveBeenCalledWith(ZH['suggest.accepted'].replace('{set}', '数据导出'));
  });

  it('an acceptance the server did not put in force says so, never that the set was given', async () => {
    api.confirmSuggestedBinding.mockResolvedValue({ bindingCreated: false });
    await mount('/everyone/sets');
    fireEvent.click(screen.getByTestId('position-suggestion-accept'));
    await waitFor(() =>
      expect(toast.warning).toHaveBeenCalledWith(ZH['suggest.acceptedNotInForce'].replace('{set}', '数据导出')),
    );
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('decline writes the suggestion record and re-reads', async () => {
    await mount('/everyone/sets');
    fireEvent.click(screen.getByTestId('position-suggestion-decline'));
    await waitFor(() => expect(api.dismissSuggestedBinding).toHaveBeenCalledWith('s1'));
    await waitFor(() => expect(positionReads()).toBe(2));
  });

  it('a refused suggestion read says why, and offers no suggestion', async () => {
    api.listSuggestedBindings.mockRejectedValue(new Error('部署已在配置中声明接受'));
    await mount('/everyone/sets');
    expect(screen.getByTestId('position-suggestions-refused')).toHaveTextContent('部署已在配置中声明接受');
    expect(screen.queryByTestId('position-suggestions-pending')).toBeNull();
  });

  it('an accepted suggestion is listed and may be removed; a declined one may be reconsidered', async () => {
    catalog.positions = POSITIONS.map((p) =>
      p.name === 'everyone' ? { ...p, permissionSets: ['member_default', 'crm_export'] } : p,
    );
    api.listSuggestedBindings.mockResolvedValue([
      suggestion({ id: 'a1', status: 'confirmed', deployment_decision: true }),
      suggestion({ id: 'd1', permission_set_name: 'crm_sales_user', status: 'dismissed' }),
    ]);
    await mount('/everyone/sets');
    // The platform baseline set offers no 移除; the accepted one does.
    expect(screen.getAllByTestId('position-set-remove')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('position-set-remove'));
    fireEvent.click(await screen.findByTestId('position-confirm-ok'));
    await waitFor(() => expect(api.dismissSuggestedBinding).toHaveBeenCalledWith('a1'));

    fireEvent.click(screen.getByTestId('position-suggestions-declined-toggle'));
    fireEvent.click(screen.getByTestId('position-suggestion-reconsider'));
    await waitFor(() => expect(api.reopenSuggestedBinding).toHaveBeenCalledWith('d1'));
  });
});

describe('an accepted app suggestion an upgrade took out of 全体成员 (objectstack#45238)', () => {
  /** The definition names the baseline set only: the withheld set is on the record alone. */
  const withheld = (over: Partial<SuggestedBinding>) =>
    suggestion({ id: 'w1', status: 'confirmed', deployment_decision: true, in_force: false, ...over });

  it('keeps a card that says it is not in effect and why, and Remove revokes it without claiming anyone loses anything', async () => {
    api.listSuggestedBindings.mockResolvedValue([withheld({ not_in_force: { kind: 'not_default' } })]);
    await mount('/everyone/sets');
    const section = screen.getByTestId('position-suggestions-not-in-force');
    expect(section).toHaveTextContent(ZH['sets.withheld.title']);
    const card = within(section).getByTestId('position-set-card');
    expect(card).toHaveAttribute('data-set', 'crm_export');
    expect(card).toHaveAttribute('data-in-force', 'false');
    expect(card).toHaveTextContent('数据导出');
    expect(within(card).getByTestId('position-set-not-in-force')).toHaveTextContent(ZH['sets.withheld.notDefault']);

    fireEvent.click(within(card).getByTestId('position-set-remove'));
    const dialog = await screen.findByTestId('position-remove-set-confirm');
    expect(dialog).toHaveTextContent(ZH['remove.bodyNotInForce']);
    expect(dialog).not.toHaveTextContent(ZH['remove.whoEveryone']);
    fireEvent.click(screen.getByTestId('position-confirm-ok'));
    await waitFor(() => expect(api.dismissSuggestedBinding).toHaveBeenCalledWith('w1'));
  });

  it('its app switched off while the definition still names the set: one card, under the section that says why', async () => {
    catalog.positions = POSITIONS.map((p) =>
      p.name === 'everyone'
        ? { ...p, permissionSets: ['member_default', 'crm_export'], _grantedPermissionSets: [{ name: 'member_default' }] }
        : p,
    );
    api.listSuggestedBindings.mockResolvedValue([withheld({ not_in_force: { kind: 'not_served' } })]);
    await mount('/everyone/sets');
    const cards = screen.getAllByTestId('position-set-card');
    expect(cards.map((card) => card.getAttribute('data-set'))).toEqual(['member_default', 'crm_export']);
    expect(screen.getByTestId('position-suggestions-not-in-force')).toContainElement(cards[1]);
    expect(screen.getAllByTestId('position-set-remove')).toHaveLength(1);
  });

  it('CONTROL: an acceptance in force draws no such card', async () => {
    api.listSuggestedBindings.mockResolvedValue([withheld({ in_force: true })]);
    await mount('/everyone/sets');
    expect(screen.queryByTestId('position-suggestions-not-in-force')).toBeNull();
  });

  it.each<[string, SuggestedBinding['not_in_force'], string]>([
    ['system functions', { kind: 'forbidden_bit', bit: { kind: 'system_permissions', tokens: ['manage_users'] } }, ZH['sets.withheld.system']],
    ['view or modify all', { kind: 'forbidden_bit', bit: { kind: 'view_modify_all', object: '*' } }, ZH['sets.withheld.viewModifyAll'].replace('{obj}', ZH['ops.allObjects'])],
    ['all fields', { kind: 'forbidden_bit', bit: { kind: 'view_all_fields', object: 'obj_x' } }, ZH['sets.withheld.viewAllFields'].replace('{obj}', 'obj_x')],
    ['delete', { kind: 'forbidden_bit', bit: { kind: 'delete_transfer', object: 'obj_x' } }, ZH['sets.withheld.deleteTransfer'].replace('{obj}', 'obj_x')],
    ['export', { kind: 'forbidden_bit', bit: { kind: 'export', object: 'obj_x' } }, ZH['sets.withheld.export'].replace('{obj}', 'obj_x')],
    ['a set no app serves', { kind: 'not_served' }, ZH['sets.withheld.notServed']],
    ['another app', { kind: 'other_package', package_id: 'com.example.unlisted' }, ZH['sets.withheld.otherApp'].replace('{app}', 'com.example.unlisted')],
    ['no app', { kind: 'other_package', package_id: null }, ZH['sets.withheld.noApp']],
    ['a refused name', { kind: 'name_refused' }, ZH['sets.withheld.nameRefused']],
    ['no cause', undefined, ZH['sets.withheld.unknown']],
    ['a cause this console does not know', { kind: 'later_kind' } as never, ZH['sets.withheld.unknown']],
  ])('words the cause: %s', async (_what, cause, sentence) => {
    api.listSuggestedBindings.mockResolvedValue([withheld({ not_in_force: cause })]);
    await mount('/everyone/sets');
    const card = within(screen.getByTestId('position-suggestions-not-in-force')).getByTestId('position-set-card');
    expect(within(card).getByTestId('position-set-not-in-force')).toHaveTextContent(sentence);
  });
});

describe('the read-only admin', () => {
  beforeEach(() => {
    held.canWrite = false;
  });

  it('sees the list with one line saying they can view but not change, and no 新建岗位; no suggestion read is made', async () => {
    await mount();
    expect(screen.getByTestId('setup-positions-read-only')).toHaveTextContent(ZH['page.readOnly']);
    expect(rows()).toHaveLength(5);
    expect(screen.queryByTestId('setup-positions-new')).toBeNull();
    expect(api.listSuggestedBindings).not.toHaveBeenCalled();
  });

  it.each(['/region_mgr/sets', '/everyone/sets'])('sees %s with every write control absent', async (path) => {
    await mount(path);
    expect(screen.getByTestId('setup-positions-read-only')).toBeInTheDocument();
    expect(screen.getByTestId('position-page')).toBeInTheDocument();
    for (const id of [
      'position-set-remove',
      'position-set-add',
      'position-edit',
      'position-more',
      'position-suggestion-accept',
      'position-suggestion-decline',
    ]) {
      expect(screen.queryByTestId(id), id).toBeNull();
    }
  });

  it('on 全体成员 an app set is never called declared in project code: no suggestion read was made', async () => {
    // An accepted app suggestion, as the writer would read it; the reader's hook made no read.
    catalog.positions = POSITIONS.map((p) =>
      p.name === 'everyone' ? { ...p, permissionSets: ['member_default', 'crm_export'] } : p,
    );
    await mount('/everyone/sets');
    const card = screen.getAllByTestId('position-set-card').find((el) => el.getAttribute('data-set') === 'crm_export')!;
    expect(card).toBeDefined();
    expect(card).not.toHaveTextContent(ZH['sets.state.declared']);
    expect(within(card).queryByTestId('position-set-state')).toBeNull();
    // The platform baseline set keeps its own line.
    const baseline = screen.getAllByTestId('position-set-card').find((el) => el.getAttribute('data-set') === 'member_default')!;
    expect(within(baseline).getByTestId('position-set-state')).toHaveTextContent(ZH['sets.state.platformEveryone']);
  });

  it.each([
    ['zh-CN', positionsCopy('zh-CN')],
    ['en', positionsCopy('en')],
  ])('an own position is not said to be changeable (%s)', async (locale, copy) => {
    held.locale = locale;
    await mount('/region_mgr/sets');
    const intro = screen.getByTestId('position-page-intro');
    expect(intro).toHaveTextContent(copy['page.intro.ownReadOnly']);
    expect(intro).not.toHaveTextContent(copy['page.intro.own']);
  });

  it.each([
    ['zh-CN', positionsCopy('zh-CN'), '谁担任由你决定'],
    ['en', positionsCopy('en'), 'you decide who holds it'],
  ])('an app or platform position does not say they decide who holds it (%s)', async (locale, copy, clause) => {
    held.locale = locale;
    await mount('/sales_rep/sets');
    const appIntro = screen.getByTestId('position-page-intro');
    expect(appIntro).not.toHaveTextContent(clause);
    for (const part of copy['page.intro.appReadOnly'].split('{app}')) expect(appIntro).toHaveTextContent(part.trim());
    cleanup();
    await mount('/org_admin/sets');
    const platformIntro = screen.getByTestId('position-page-intro');
    expect(platformIntro).not.toHaveTextContent(clause);
    expect(platformIntro).toHaveTextContent(copy['page.intro.platformReadOnly']);
  });

  it.each([
    ['zh-CN', positionsCopy('zh-CN'), '管理成员'],
    ['en', positionsCopy('en'), 'managing members'],
  ])('the read-only line speaks of positions and permission sets, not members (%s)', async (locale, copy, members) => {
    held.locale = locale;
    await mount();
    const line = screen.getByTestId('setup-positions-read-only');
    expect(line).toHaveTextContent(copy['page.readOnly']);
    expect(line).not.toHaveTextContent(members);
  });

  it('the create address shows the list, no form', async () => {
    await mount('/new');
    expect(screen.getByTestId('setup-positions-list')).toBeInTheDocument();
    expect(screen.queryByTestId('position-form-dialog')).toBeNull();
  });
});

describe('the writer\'s intro (the control for the read-only cases above)', () => {
  it.each([['/sales_rep/sets', '谁担任由你决定']])('%s says they decide who holds it', async (path, clause) => {
    await mount(path);
    expect(screen.getByTestId('position-page-intro')).toHaveTextContent(clause);
  });

  it('/org_admin/sets names where a member\'s role changes instead (objectstack#42263)', async () => {
    await mount('/org_admin/sets');
    expect(screen.getByTestId('position-page-intro')).toHaveTextContent(ZH['page.intro.orgIdentity']);
    expect(screen.getByTestId('position-page-intro')).not.toHaveTextContent('谁担任由你决定');
  });
});

describe('the copy', () => {
  it('every key has en and zh words', () => {
    const en = positionsCopy('en-US');
    const zh = positionsCopy('zh-CN');
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort());
    for (const [key, value] of Object.entries(en)) {
      expect(value.trim(), `en ${key}`).not.toBe('');
      expect(zh[key as keyof typeof zh].trim(), `zh ${key}`).not.toBe('');
    }
  });

  it('the delegation ceiling is said as the default it is, not a fixed limit', () => {
    expect(positionsCopy('en-US')['form.delegatable']).toContain('by default up to 30 days');
    expect(positionsCopy('zh-CN')['form.delegatable']).toContain('默认最长 30 天');
  });

  it('an English session reads the English words', async () => {
    held.locale = 'en-US';
    await mount();
    expect(screen.getByTestId('setup-positions-search')).toHaveAttribute('placeholder', positionsCopy('en-US')['list.search']);
  });
});

/**
 * objectstack#41587 — the guest row's "—" says why it has no count: guests
 * are signed-out visitors, whom the server never counts. Every other position
 * served without a count keeps the reason it had (no read of the holders, or
 * no active organization).
 */
describe('[#41587] the reason a people count is missing', () => {
  const titleOf = (position: string) =>
    within(rows().find((r) => r.getAttribute('data-position') === position)!).getByTestId('position-people');

  for (const locale of ['zh-CN', 'en-US']) {
    it(`the guest row gives the guest reason; another uncounted row keeps the old one (${locale})`, async () => {
      held.locale = locale;
      catalog.positions = POSITIONS.map((p) => (p.name === 'sales_rep' ? { ...p, _holderCount: null } : p));
      await mount();
      const copy = positionsCopy(locale);
      expect(copy['people.guest']).not.toBe(copy['people.unknown']);

      expect(titleOf('guest')).toHaveTextContent('—');
      expect(titleOf('guest')).toHaveAttribute('title', copy['people.guest']);
      expect(titleOf('guest')).toHaveAttribute('data-reason', 'guest');

      expect(titleOf('sales_rep')).toHaveTextContent('—');
      expect(titleOf('sales_rep')).toHaveAttribute('title', copy['people.unknown']);
      expect(titleOf('sales_rep')).toHaveAttribute('data-reason', 'unknown');

      // A counted row carries no reason at all.
      expect(titleOf('everyone')).toHaveTextContent('9');
      expect(titleOf('everyone')).not.toHaveAttribute('title');
    });
  }
});

/**
 * objectstack#41764 — the platform administrator is held through derived
 * standing, never by an organization member's assignment, so the server
 * serves it no count by contract. Its "—" says that, not that the caller may
 * not read the holders; its page header draws no count at all.
 */
describe('[#41764] the platform administrator\'s missing people count', () => {
  const PLATFORM_ADMIN: ServedPosition = {
    name: 'platform_admin',
    label: '平台管理员',
    _packageId: 'com.objectstack.identity',
    _holderCount: null,
  };
  const titleOf = (position: string) =>
    within(rows().find((r) => r.getAttribute('data-position') === position)!).getByTestId('position-people');

  for (const locale of ['zh-CN', 'en-US']) {
    it(`each uncounted kind gives its own reason: guest, platform administrator, unreadable (${locale})`, async () => {
      held.locale = locale;
      catalog.positions = [
        ...POSITIONS.map((p) => (p.name === 'sales_rep' ? { ...p, _holderCount: null } : p)),
        PLATFORM_ADMIN,
      ];
      await mount();
      const copy = positionsCopy(locale);
      const reasons = new Set([copy['people.guest'], copy['people.platform'], copy['people.unknown']]);
      expect(reasons.size).toBe(3);

      const expected: Array<[string, string, string]> = [
        ['guest', 'guest', copy['people.guest']],
        ['platform_admin', 'platform', copy['people.platform']],
        ['sales_rep', 'unknown', copy['people.unknown']],
      ];
      for (const [position, reason, title] of expected) {
        expect(titleOf(position), position).toHaveTextContent('—');
        expect(titleOf(position), position).toHaveAttribute('data-reason', reason);
        expect(titleOf(position), position).toHaveAttribute('title', title);
      }
    });
  }

  it('its page header draws no count', async () => {
    catalog.positions = [...POSITIONS, PLATFORM_ADMIN];
    await mount('/platform_admin/sets');
    expect(screen.queryByTestId('position-page-people')).toBeNull();
    expect(screen.queryByText(ZH['people.unknown'])).toBeNull();
  });
});

/**
 * objectstack#42203 — the tab set and the intro, by the position's kind. The
 * platform administrator is held through derived standing, so, like the two
 * audience anchors, it has no Members tab (no 添加成员, no empty-members line),
 * and its intro says it is a platform operations identity this organization
 * does not assign, never that the caller decides who holds it. An ordinary
 * position keeps its Members tab and its intro. The organization identities
 * (`org_admin` here) have no Members tab either, since objectstack#42249: each is
 * held through the member's role, and the server refuses its assignment rows.
 */
describe('[#42203] the tab set and the intro by position kind', () => {
  const PLATFORM_ADMIN: ServedPosition = {
    name: 'platform_admin',
    label: '平台管理员',
    _packageId: 'com.objectstack.identity',
    _holderCount: null,
  };
  const tabIds = () =>
    within(screen.getByTestId('position-tabs'))
      .getAllByRole('link')
      .map((t) => t.getAttribute('data-testid')!.replace('position-tab-link-', ''));
  const intro = () => screen.getByTestId('position-page-intro').textContent;

  for (const locale of ['zh-CN', 'en-US']) {
    const copy = positionsCopy(locale);
    const decides = locale === 'zh-CN' ? '谁担任由你决定' : 'you decide who holds it';
    const cases: Array<[string, string[], (text: string | null) => void]> = [
      ['platform_admin', ['sets', 'what'], (text) => expect(text).toBe(copy['page.intro.platformAdmin'])],
      ['guest', ['sets', 'what'], (text) => expect(text).toBe(copy['page.intro.guest'])],
      ['everyone', ['sets', 'what'], (text) => expect(text).toBe(copy['page.intro.everyone'])],
      ['region_mgr', ['sets', 'members', 'what'], (text) => expect(text).toContain(copy['page.intro.own'])],
      ['org_admin', ['sets', 'what'], (text) => expect(text).toBe(copy['page.intro.orgIdentity'])],
    ];
    it.each(cases)(`%s: its tabs and its intro (${locale})`, async (name, tabs, introIs) => {
      held.locale = locale;
      catalog.positions = [...POSITIONS, PLATFORM_ADMIN];
      await mount(`/${name}/sets`);
      expect(tabIds()).toEqual(tabs);
      introIs(intro());
    });

    it(`the platform administrator's intro does not say who decides, nor is it a platform position's (${locale})`, async () => {
      held.locale = locale;
      catalog.positions = [...POSITIONS, PLATFORM_ADMIN];
      await mount('/platform_admin/sets');
      expect(intro()).not.toContain(decides);
      expect(copy['page.intro.platform']).toContain(decides);
    });
  }

  it("the platform administrator's members address goes to its first tab and draws no members tab", async () => {
    catalog.positions = [...POSITIONS, PLATFORM_ADMIN];
    await mount('/platform_admin/members', '/platform_admin/sets');
    expect(screen.queryByTestId('members-tab')).toBeNull();
    expect(screen.queryByTestId('position-tab-link-members')).toBeNull();
  });
});

/**
 * objectstack#42249 — the four organization identities (owner, administrator,
 * member, external member) are held through each member's role in the
 * organization, and the server refuses every assignment row naming one
 * (`reserved_identity_position`). So none has a Members tab — no 添加成员 /
 * Add members, no member list — and its members address goes to its first tab.
 * An admin-created position keeps its Members tab, even one whose name starts
 * with the same prefix.
 */
describe('[#42249] the organization identities have no Members tab', () => {
  const ORG_IDENTITIES: ServedPosition[] = [
    { name: 'org_owner', label: '组织所有者', _packageId: 'com.objectstack.identity', _holderCount: 1 },
    { name: 'org_member', label: '组织成员', _packageId: 'com.objectstack.identity', _holderCount: 4 },
    { name: 'org_external', label: '外部成员', _packageId: 'com.objectstack.identity', _holderCount: 0 },
  ];
  // Admin-created positions: one of them named with the identities' prefix.
  const OWN: ServedPosition[] = [
    { name: 'support_lead', label: '客服主管', _packageId: CUSTOM, _holderCount: 2 },
    { name: 'org_desk', label: '组织前台', _packageId: CUSTOM, _holderCount: 1 },
  ];
  const tabIds = () =>
    within(screen.getByTestId('position-tabs'))
      .getAllByRole('link')
      .map((t) => t.getAttribute('data-testid')!.replace('position-tab-link-', ''));

  for (const locale of ['zh-CN', 'en-US']) {
    const copy = positionsCopy(locale);
    const membersWord = copy['tab.members'];

    it.each(['org_owner', 'org_admin', 'org_member', 'org_external'])(
      `%s: no Members tab, and its members address goes to its first tab (${locale})`,
      async (name) => {
        held.locale = locale;
        catalog.positions = [...POSITIONS, ...ORG_IDENTITIES, ...OWN];
        await mount(`/${name}/members`, `/${name}/sets`);
        expect(tabIds()).toEqual(['sets', 'what']);
        expect(within(screen.getByTestId('position-tabs')).queryByText(new RegExp(membersWord))).toBeNull();
        expect(screen.queryByTestId('members-tab')).toBeNull();
      },
    );

    it.each(['support_lead', 'org_desk'])(`CONTROL — the admin-created %s keeps its Members tab (${locale})`, async (name) => {
      held.locale = locale;
      catalog.positions = [...POSITIONS, ...ORG_IDENTITIES, ...OWN];
      const n = OWN.find((p) => p.name === name)!._holderCount!;
      await mount(`/${name}/members`);
      expect(tabIds()).toEqual(['sets', 'members', 'what']);
      expect(screen.getByTestId('position-tab-link-members')).toHaveTextContent(
        copy['tab.membersCount'].replace('{n}', String(n)),
      );
      expect(screen.getByTestId('members-tab')).toHaveAttribute('data-name', name);
    });
  }
});

/**
 * objectstack#42248 — the Permission sets tab's empty line, by the position's
 * kind. The platform administrator can always access everything, so with no
 * set named its line says that, never that its holders only have what
 * everyone has; an ordinary position with no sets keeps that line. (The
 * organization administrator's own line is objectstack#42263's, below.)
 */
describe('[#42248] the empty Permission sets line by position kind', () => {
  const PLATFORM_ADMIN: ServedPosition = {
    name: 'platform_admin',
    label: '平台管理员',
    _packageId: 'com.objectstack.identity',
    _holderCount: null,
  };
  // An admin-created position nobody has given a set yet.
  const OWN_EMPTY: ServedPosition = { name: 'support_lead', label: '客服主管', _packageId: CUSTOM, _holderCount: 0 };
  const empty = () => screen.getByTestId('position-sets-empty').textContent;

  for (const locale of ['zh-CN', 'en-US']) {
    const copy = positionsCopy(locale);
    it(`the platform administrator says it can access everything, an ordinary position keeps the generic line (${locale})`, async () => {
      held.locale = locale;
      expect(copy['sets.emptyPlatformAdmin']).not.toBe(copy['sets.empty']);
      catalog.positions = [...POSITIONS, PLATFORM_ADMIN, OWN_EMPTY];
      const view = await mount('/platform_admin/sets');
      expect(empty()).toBe(copy['sets.emptyPlatformAdmin']);
      expect(screen.queryByText(copy['sets.empty'])).toBeNull();
      view.unmount();

      const ordinary = await mount('/support_lead/sets');
      expect(empty()).toBe(copy['sets.empty']);
      ordinary.unmount();
    });
  }
});

/**
 * objectstack#42263 — the organization identities' Permission sets tab and
 * intro, by identity, read off the server's resolver (ADR-0095 D2/D3):
 *  - `org_owner` / `org_admin`: a member whose role is `owner` or `admin` is
 *    granted an organization administrator set by that role
 *    (`auto-org-admin-grant.ts`), and the resolver derives the `TENANT_ADMIN`
 *    rung from that grant (`resolve-authz-context.ts`, `derivePosture`). The
 *    position names no set, so its empty line says where the access comes
 *    from, never that its holders only have what everyone has.
 *  - `org_member`: `MEMBER`, holds the `everyone` anchor; the position names no
 *    set, so the generic line is true and stays.
 *  - `org_external`: `EXTERNAL`, the `everyone` anchor withheld; its identity
 *    names `external_default` (`builtin-positions.ts`), so its tab lists that
 *    set and draws no empty line.
 * Every one of the four is held through the member's role, so a writer's
 * intro names where that role changes, never that they decide who holds it.
 * The controls: an admin-created position with no sets keeps the generic line
 * and its intro; the platform administrator keeps its own line.
 */
describe('[#42263] the organization identities say nothing false about access', () => {
  const PLATFORM_ADMIN: ServedPosition = {
    name: 'platform_admin',
    label: '平台管理员',
    _packageId: 'com.objectstack.identity',
    _holderCount: null,
  };
  const ORG_IDENTITIES: ServedPosition[] = [
    { name: 'org_owner', label: '组织所有者', _packageId: 'com.objectstack.identity', _holderCount: 1 },
    { name: 'org_member', label: '组织成员', _packageId: 'com.objectstack.identity', _holderCount: 4 },
    {
      name: 'org_external',
      label: '外部成员',
      _packageId: 'com.objectstack.identity',
      _holderCount: 0,
      permissionSets: ['external_default'],
    },
  ];
  const OWN_EMPTY: ServedPosition = { name: 'support_lead', label: '客服主管', _packageId: CUSTOM, _holderCount: 0 };
  const empty = () => screen.queryByTestId('position-sets-empty')?.textContent ?? null;
  const intro = () => screen.getByTestId('position-page-intro').textContent;

  for (const locale of ['zh-CN', 'en-US']) {
    const copy = positionsCopy(locale);
    const decides = locale === 'zh-CN' ? '谁担任由你决定' : 'you decide who holds it';
    const everyonesOnly = locale === 'zh-CN' ? '只有全体成员的权限' : 'only have what everyone has';

    const cases: Array<[string, string | null, string]> = [
      ['org_owner', copy['sets.emptyOrgAdmin'], copy['page.intro.orgIdentity']],
      ['org_admin', copy['sets.emptyOrgAdmin'], copy['page.intro.orgIdentity']],
      ['org_member', copy['sets.empty'], copy['page.intro.orgIdentity']],
      ['org_external', null, copy['page.intro.orgIdentity']],
      ['platform_admin', copy['sets.emptyPlatformAdmin'], copy['page.intro.platformAdmin']],
      ['support_lead', copy['sets.empty'], copy['page.intro.own']],
    ];
    it.each(cases)(`%s: its empty line and its intro (${locale})`, async (name, line, introText) => {
      held.locale = locale;
      catalog.positions = [...POSITIONS, ...ORG_IDENTITIES, PLATFORM_ADMIN, OWN_EMPTY];
      await mount(`/${name}/sets`);
      expect(empty()).toBe(line);
      expect(intro()).toContain(introText);
      if (name.startsWith('org_')) expect(intro()).not.toContain(decides);
      if (name === 'org_owner' || name === 'org_admin') expect(empty()).not.toContain(everyonesOnly);
      if (name === 'org_external') {
        expect(screen.getAllByTestId('position-set-card').map((el) => el.getAttribute('data-set'))).toEqual(['external_default']);
      }
    });

    it(`the organization administrator's line is its own, not the platform administrator's nor the generic one (${locale})`, () => {
      const lines = new Set([copy['sets.empty'], copy['sets.emptyPlatformAdmin'], copy['sets.emptyOrgAdmin']]);
      expect(lines.size).toBe(3);
      expect(copy['page.intro.orgIdentity']).not.toContain(decides);
    });
  }
});

/**
 * objectstack#41585 — inside the shell with the sidebar collapsed, the
 * position page's crumb row leads with the sidebar's expand button, so the
 * shell's corner fallback (which takes no room) stays away from the crumbs.
 */
describe('[#41585] the sidebar expand button in the position page header', () => {
  function mountShelled(path: string, open: boolean) {
    return render(
      <SidebarProvider defaultOpen={open}>
        <ShellPageActionsScope on={false} sidebarExpand>
          <ShellSidebarExpandFallback />
          <MemoryRouter initialEntries={[`${BASE}${path}`]}>
            <Routes>
              <Route path={`${BASE}/*`} element={<SetupPositionsPage />} />
            </Routes>
          </MemoryRouter>
        </ShellPageActionsScope>
      </SidebarProvider>,
    );
  }

  it('collapsed: the crumb row draws the expand button first, and the corner fallback is absent', async () => {
    mountShelled('/sales_rep/sets', false);
    const row = await screen.findByTestId('position-page-crumb-row');
    const button = within(row).getByTestId('shell-sidebar-expand');
    expect(row.firstElementChild).toBe(button);
    expect(screen.getAllByTestId('shell-sidebar-expand')).toHaveLength(1);
    expect(screen.queryByTestId('shell-sidebar-expand-fallback')).toBeNull();
  });

  it('CONTROL — a route state with no header (the loading page) still gets the corner fallback', () => {
    catalog.positions = 'pending';
    mountShelled('/sales_rep/sets', false);
    expect(screen.getByTestId('position-page-loading')).toBeInTheDocument();
    expect(screen.getByTestId('shell-sidebar-expand-fallback')).toBeInTheDocument();
  });

  it('open: no expand button and no fallback; the crumbs are unchanged', async () => {
    mountShelled('/sales_rep/sets', true);
    const row = await screen.findByTestId('position-page-crumb-row');
    expect(screen.queryByTestId('shell-sidebar-expand')).toBeNull();
    expect(screen.queryByTestId('shell-sidebar-expand-fallback')).toBeNull();
    expect(within(row).getByTestId('position-page-crumb')).toHaveTextContent(ZH['page.crumb']);
  });
});

describe('[#41800] an app position adjusted in place', () => {
  const DELEGATE: ServedPermissionSet = {
    name: 'field_delegate',
    label: '外勤委派管理员',
    _packageId: CRM,
    adminScope: { businessUnit: 'Field', manageAssignments: true, assignablePermissionSets: ['crm_sales_user'] },
  };
  const none = { status: 'none', adjusted: false, addedSets: [], removedSets: [], appPermissionSets: ['crm_sales_user'] };
  const adjustedSalesRep = {
    status: 'adjusted',
    adjusted: true,
    addedSets: [{ name: 'crm_export', package: CRM }],
    removedSets: ['crm_sales_user'],
    appPermissionSets: ['crm_sales_user'],
  };
  const withAdjustment = (adjustment: unknown) =>
    POSITIONS.map((p) => (p.name === 'sales_rep' ? { ...p, _adjustment: adjustment } : p));

  it('an app position offers add and remove to a writer; the anchors and a platform position offer none', async () => {
    catalog.positions = withAdjustment(none);
    await mount('/sales_rep/sets');
    expect(screen.getByTestId('position-set-add')).toBeInTheDocument();
    expect(screen.getAllByTestId('position-set-remove')).toHaveLength(1);
    expect(screen.getByTestId('position-page-intro')).toHaveTextContent('使用哪些权限集、谁担任由你决定');
    expect(screen.queryByTestId('position-adjusted')).toBeNull();
    cleanup();
    for (const anchor of ['/everyone/sets', '/guest/sets', '/org_admin/sets']) {
      catalog.positions = POSITIONS.map((p) => ({ ...p, _adjustment: none }));
      await mount(anchor);
      expect(screen.queryByTestId('position-set-add')).toBeNull();
      expect(screen.queryByTestId('position-removed-set-restore')).toBeNull();
      cleanup();
    }
  });

  it('CONTROL — the read-only admin sees the adjusted lists with no control', async () => {
    held.canWrite = false;
    catalog.positions = withAdjustment(adjustedSalesRep);
    await mount('/sales_rep/sets');
    expect(screen.getByTestId('position-adjusted')).toBeInTheDocument();
    expect(screen.getByTestId('position-removed-set')).toBeInTheDocument();
    expect(screen.queryByTestId('position-set-add')).toBeNull();
    expect(screen.queryByTestId('position-set-remove')).toBeNull();
    expect(screen.queryByTestId('position-removed-set-restore')).toBeNull();
  });

  it('an adjusted position is marked in the list and on its page, with the difference, the added card and the removed line', async () => {
    catalog.positions = withAdjustment(adjustedSalesRep);
    await mount();
    expect(screen.getByTestId('setup-position-adjusted')).toBeInTheDocument();
    cleanup();
    await mount('/sales_rep/sets');
    expect(screen.getByTestId('position-adjusted')).toHaveTextContent('已调整');
    expect(screen.getByTestId('position-adjust-banner')).toHaveTextContent('加了「数据导出」');
    expect(screen.getByTestId('position-adjust-banner')).toHaveTextContent('去了「CRM 销售用户」');
    const cards = screen.getAllByTestId('position-set-card');
    expect(cards.map((c) => c.getAttribute('data-set'))).toEqual(['crm_export']);
    expect(within(cards[0]).getByTestId('position-set-state')).toHaveTextContent(ZH['sets.state.added']);
    expect(screen.getByTestId('position-removed-set')).toHaveTextContent('CRM 销售用户 — 已从这个岗位移除');
    expect(screen.getByTestId('position-removed-set-restore')).toBeInTheDocument();
  });

  it('adding a set goes through the save dialog, which names the delegates that lose reach, and writes the pair row', async () => {
    catalog.positions = withAdjustment(none);
    catalog.sets = [...SETS, DELEGATE];
    await mount('/sales_rep/sets');
    fireEvent.click(screen.getByTestId('position-set-add'));
    const options = await screen.findAllByTestId('position-add-set-option');
    // The app's own set is not offered: it is restored from its removed line.
    expect(options.map((o) => o.getAttribute('data-set'))).not.toContain('crm_sales_user');
    fireEvent.click(within(options.find((o) => o.getAttribute('data-set') === 'crm_export')!).getByRole('radio'));
    fireEvent.click(screen.getByTestId('position-add-set-confirm'));
    const dialog = await screen.findByTestId('position-save-confirm');
    expect(within(dialog).getByTestId('position-save-added')).toHaveTextContent('添加：「数据导出」');
    expect(within(dialog).getByTestId('position-delegate-loss')).toHaveTextContent('外勤委派管理员');
    expect(within(dialog).getByTestId('position-delegate-loss')).toHaveTextContent('「数据导出」 不在他们可分配的权限集里');
    // Nothing is written before the save.
    expect(door.calls.filter(([d]) => d === 'save')).toEqual([]);
    expect(adjustDoor.sent).toEqual([]);
    fireEvent.click(within(dialog).getByTestId('position-confirm-ok'));
    await waitFor(() => expect(screen.queryByTestId('position-save-confirm')).toBeNull());
    // The adjustment door is sent the difference, pinned to no stored row.
    expect(adjustDoor.sent).toEqual([['sales_rep', { addSets: [{ name: 'crm_export', package: CRM }], parentVersion: null }]]);
    expect(door.liveOf('position_extension', 'sales_rep', `${CRM}.custom`)).toEqual({
      extend: 'sales_rep',
      addSets: [{ name: 'crm_export', package: CRM }],
      basedOn: '4.0.0',
    });
    // ⛔ The app's position is never written, and no item door writes the row.
    expect(door.calls.some(([, type]) => type === 'position')).toBe(false);
    expect(door.calls.filter(([d, type]) => type === 'position_extension' && d !== 'getDraft' && d !== 'layered')).toEqual([]);
  });

  it('[#45294] a save that breaks an approval step says so in its one toast, in the server\'s words', async () => {
    catalog.positions = withAdjustment(none);
    const finding = {
      rule: 'flow-decider-write-ungranted', path: 'flows.f.nodes[2]', where: 'flow "f"', message: 'm', hint: 'h',
      severity: 'warning', userMessage: '「请求审批」的审批人没有编辑权限',
    };
    adjustDoor.submit = async () => ({ kind: 'published', advisories: [finding] });
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.warning).mockClear();
    await mount('/sales_rep/sets');
    fireEvent.click(screen.getByTestId('position-set-remove'));
    fireEvent.click(within(await screen.findByTestId('position-save-confirm')).getByTestId('position-confirm-ok'));
    await waitFor(() => expect(screen.queryByTestId('position-save-confirm')).toBeNull());
    expect(toast.warning).toHaveBeenCalledTimes(1);
    expect(vi.mocked(toast.warning).mock.calls[0][1]).toMatchObject({ description: finding.userMessage });
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('a refused save stays open with the server\'s sentence', async () => {
    catalog.positions = withAdjustment(none);
    adjustDoor.submit = async () => ({
      kind: 'refused',
      error: Object.assign(new Error("Position 'sales_rep' takes no adjustment"), { status: 400, code: 'VALIDATION_ERROR' }),
    });
    await mount('/sales_rep/sets');
    fireEvent.click(screen.getByTestId('position-set-remove'));
    const dialog = await screen.findByTestId('position-save-confirm');
    expect(within(dialog).getByTestId('position-save-removed')).toHaveTextContent('移除：「CRM 销售用户」');
    fireEvent.click(within(dialog).getByTestId('position-confirm-ok'));
    expect(await within(dialog).findByTestId('position-confirm-error')).toHaveTextContent('takes no adjustment');
  });

  it('the What tab offers 添加权限 on an adjustable position only', async () => {
    catalog.positions = withAdjustment(none);
    await mount('/sales_rep/what');
    expect(screen.getByTestId('position-single-add')).toBeInTheDocument();
    cleanup();
    held.canWrite = false;
    await mount('/sales_rep/what');
    expect(screen.queryByTestId('position-single-add')).toBeNull();
  });
});

describe('[#41802] the impact panel in the position save and 「恢复为应用默认」 dialogs', () => {
  const none = { status: 'none', adjusted: false, addedSets: [], removedSets: [], appPermissionSets: ['crm_sales_user'] };
  const withAdjustment = (adjustment: unknown) =>
    POSITIONS.map((p) => (p.name === 'sales_rep' ? { ...p, _adjustment: adjustment } : p));
  const empty = { objects: [], fields: [], apps: [], systemPermissions: [], records: [] };
  const SALES = ['crm_account', 'crm_lead', 'crm_opportunity'];
  const person = (over: Partial<AccessImpactPerson> & { userId: string; name: string }): AccessImpactPerson => ({
    changed: true, lost: empty, gained: empty, remaining: [], ...over,
  });
  /** S23: three holders of 销售代表, three outcomes, as the door answers them. */
  const S23: AccessImpactAnswer = {
    change: { kind: 'position_extension', target: 'sales_rep', package: CRM, permissionSetsRemoved: ['crm_sales_user'] },
    total: 2,
    counts: { holders: 3, unchanged: 1, unchangedStillAllowed: 1, changedStillAllowed: 1 },
    people: [
      person({ userId: 'u_li', name: '李娜', lost: { ...empty, objects: SALES.map((object) => ({ object, cells: ['allowCreate', 'allowEdit', 'allowRead'] })) } }),
      person({
        userId: 'u_zhang', name: '张伟', changed: false,
        remaining: [{ permissionSet: 'crm_sales_user', source: { kind: 'position', position: 'region_mgr' },
          objects: SALES.map((object) => ({ object, cells: ['allowCreate', 'allowEdit', 'allowRead'] })), fields: [], apps: [], systemPermissions: [] }],
      }),
      person({
        userId: 'u_chen', name: '陈静',
        lost: { ...empty, objects: SALES.map((object) => ({ object, cells: ['allowCreate', 'allowEdit'] })) },
        remaining: [{ permissionSet: 'member_default', source: { kind: 'baseline' },
          objects: SALES.map((object) => ({ object, cells: ['allowRead'] })), fields: [], apps: [], systemPermissions: [] }],
      }),
    ],
    limit: 50, offset: 0, truncated: false, holdersComplete: true, notices: [], rowLevelRules: { permissionSets: [] },
  };
  const answering = (answer: AccessImpactAnswer) =>
    held.fetch.mockImplementation(async () => new Response(JSON.stringify({ success: true, data: answer }), { status: 200 }));
  /** The bodies sent to the access-impact door. */
  const impactBodies = () =>
    held.fetch.mock.calls
      .filter(([url]) => String(url).endsWith('/security/access-impact'))
      .map(([, init]) => JSON.parse(String((init as RequestInit).body)));
  const lines = (dialog: HTMLElement) => within(dialog).getAllByTestId('access-impact-person').map((li) => li.textContent);
  const failed = async (dialog: HTMLElement) => {
    await waitFor(() => expect(within(dialog).getByTestId('access-impact')).toHaveAttribute('data-state', 'failed'));
    expect(within(dialog).getByTestId('access-impact')).toHaveTextContent('没能算出会影响到谁。仍可以保存');
  };

  describe('[#41802] S23: the position save dialog lists who really loses what', () => {
    it('removing the app\'s set asks the door about the row the save would leave, and draws three outcomes', async () => {
      catalog.positions = withAdjustment(none);
      held.objects = [{ name: 'crm_account', label: '客户' }, { name: 'crm_lead', label: '线索' }, { name: 'crm_opportunity', label: '商机' }];
      answering(S23);
      await mount('/sales_rep/sets');
      fireEvent.click(screen.getByTestId('position-set-remove'));
      const dialog = await screen.findByTestId('position-save-confirm');
      await within(dialog).findByTestId('access-impact-total');
      expect(impactBodies()).toEqual([
        { positionExtension: { extend: 'sales_rep', removeSets: ['crm_sales_user'] }, limit: 50, offset: 0 },
      ]);
      // Three holders, three outcomes: a loss, no change (another position), a partial loss (the baseline keeps 查看).
      expect(lines(dialog)).toEqual([
        '李娜 —— 将不能查看、新建、编辑客户、线索、商机。',
        '张伟 —— 没有变化。还担任「华东区域经理」，那个岗位也带这份权限集。',
        '陈静 —— 将不能新建、编辑客户、线索、商机；仍能查看客户、线索、商机，来自全体成员的「成员 — 标准访问」。',
      ]);
      // Nothing is written before the save.
      expect(adjustDoor.sent).toEqual([]);
    });

    it('an edit of an already-adjusted position asks about the whole row, the saved entries kept', async () => {
      catalog.positions = withAdjustment({ ...none, status: 'adjusted', adjusted: true, addedSets: [{ name: 'crm_export', package: CRM }] });
      answering({ ...S23, people: [] });
      await mount('/sales_rep/sets');
      fireEvent.click(screen.getAllByTestId('position-set-remove').find((b) => b.closest('[data-set="crm_sales_user"]'))!);
      await within(await screen.findByTestId('position-save-confirm')).findByTestId('access-impact');
      await waitFor(() => expect(impactBodies()).toHaveLength(1));
      expect(impactBodies()[0].positionExtension).toEqual({
        extend: 'sales_rep',
        addSets: [{ name: 'crm_export', package: CRM }],
        removeSets: ['crm_sales_user'],
      });
    });

    it('the door unavailable: the dialog says so, and the save still writes', async () => {
      catalog.positions = withAdjustment(none);
      await mount('/sales_rep/sets');
      fireEvent.click(screen.getByTestId('position-set-remove'));
      const dialog = await screen.findByTestId('position-save-confirm');
      await failed(dialog);
      fireEvent.click(within(dialog).getByTestId('position-confirm-ok'));
      await waitFor(() => expect(screen.queryByTestId('position-save-confirm')).toBeNull());
      expect(adjustDoor.sent).toEqual([['sales_rep', { removeSets: ['crm_sales_user'], parentVersion: null }]]);
    });
  });

  describe('[#41802] S14: 「恢复为应用默认」 lists who the restore reaches', () => {
    const adjusted = { ...none, status: 'adjusted', adjusted: true, removedSets: ['crm_sales_user'] };

    async function openRestore(): Promise<HTMLElement> {
      await mount('/sales_rep/sets');
      fireEvent.keyDown(screen.getByTestId('position-more'), { key: 'Enter' });
      fireEvent.click(await screen.findByTestId('position-restore'));
      return screen.findByTestId('position-restore-confirm');
    }

    it('asks the door about the position with no adjustment', async () => {
      catalog.positions = withAdjustment(adjusted);
      answering({ ...S23, people: [] });
      const dialog = await openRestore();
      await within(dialog).findByTestId('access-impact-total');
      expect(impactBodies()).toEqual([{ positionExtension: { extend: 'sales_rep' }, limit: 50, offset: 0 }]);
    });

    it('the door unavailable: the restore still sends the empty adjustment', async () => {
      catalog.positions = withAdjustment(adjusted);
      door.seedLive('position_extension', 'sales_rep', CUSTOM, { extend: 'sales_rep', removeSets: ['crm_sales_user'], basedOn: '4.0.0' });
      const dialog = await openRestore();
      await failed(dialog);
      fireEvent.click(within(dialog).getByTestId('position-confirm-ok'));
      await waitFor(() => expect(screen.queryByTestId('position-restore-confirm')).toBeNull());
      expect(adjustDoor.sent).toHaveLength(1);
      expect(adjustDoor.sent[0][0]).toBe('sales_rep');
      expect(doorCall('reset').some(([, type]) => type === 'position_extension')).toBe(true);
    });
  });
});

describe('[#42319] the adjustment banner separates the set names it lists', () => {
  const REPORTS: ServedPermissionSet = { name: 'crm_reports', label: '报表查看', _packageId: CRM };
  const MANAGER: ServedPermissionSet = { name: 'crm_manager', label: 'CRM 经理', _packageId: CRM };
  const adjusted = (addedSets: string[], removedSets: string[]) =>
    POSITIONS.map((p) =>
      p.name === 'sales_rep'
        ? {
            ...p,
            _adjustment: {
              status: 'adjusted',
              adjusted: true,
              addedSets: addedSets.map((name) => ({ name, package: CRM })),
              removedSets,
              appPermissionSets: ['crm_sales_user', 'crm_manager'],
            },
          }
        : p,
    );

  for (const locale of ['zh-CN', 'en-US']) {
    const copy = positionsCopy(locale);
    const q = (set: string) => fill(copy['adjust.quoted'], { set });
    const list = (...sets: string[]) => sets.map(q).join(copy['ops.sep']);

    it(`two added and two removed sets are each listed with the list separator between them (${locale})`, async () => {
      held.locale = locale;
      catalog.sets = [...SETS, REPORTS, MANAGER];
      catalog.positions = adjusted(['crm_export', 'crm_reports'], ['crm_sales_user', 'crm_manager']);
      await mount('/sales_rep/sets');
      const banner = screen.getByTestId('position-adjust-banner');
      expect(banner).toHaveTextContent(fill(copy['adjust.bannerAdded'], { sets: list('数据导出', '报表查看') }));
      expect(banner).toHaveTextContent(fill(copy['adjust.bannerRemoved'], { sets: list('CRM 销售用户', 'CRM 经理') }));
      expect(banner.textContent).not.toContain(q('数据导出') + q('报表查看'));
      expect(banner.textContent).not.toContain(q('CRM 销售用户') + q('CRM 经理'));
    });

    it(`one added set reads as before, with no separator (${locale})`, async () => {
      held.locale = locale;
      catalog.sets = [...SETS, REPORTS, MANAGER];
      catalog.positions = adjusted(['crm_export'], []);
      await mount('/sales_rep/sets');
      const banner = screen.getByTestId('position-adjust-banner');
      expect(banner).toHaveTextContent(fill(copy['adjust.bannerAdded'], { sets: q('数据导出') }));
      expect(banner.textContent).not.toContain(q('数据导出') + copy['ops.sep']);
    });

    it(`an added set the app default grants too is no difference: the line does not say added (${locale})`, async () => {
      held.locale = locale;
      catalog.sets = [...SETS, REPORTS, MANAGER];
      // `crm_manager` was added locally, and the app's default now grants it as well (`equal_to_app`).
      catalog.positions = adjusted(['crm_manager', 'crm_export'], ['crm_sales_user']);
      await mount('/sales_rep/sets');
      const banner = screen.getByTestId('position-adjust-banner');
      expect(banner).toHaveTextContent(fill(copy['adjust.bannerAdded'], { sets: q('数据导出') }));
      expect(banner).toHaveTextContent(fill(copy['adjust.bannerRemoved'], { sets: q('CRM 销售用户') }));
      expect(banner.textContent).not.toContain(q('CRM 经理'));
    });

    it(`the only added set equal to the app default draws no line (${locale})`, async () => {
      held.locale = locale;
      catalog.sets = [...SETS, REPORTS, MANAGER];
      catalog.positions = adjusted(['crm_manager'], []);
      await mount('/sales_rep/sets');
      expect(screen.queryByTestId('position-adjust-banner')).toBeNull();
    });
  }
});

/**
 * objectstack#42594 — two lines of the Permission sets tab. A set's one-line
 * summary names 导出 / export beside the other operations, so a set that grants
 * export says so; and the guest position's empty line is its own: guests are
 * not members and do not hold what everyone has.
 */
describe('[#42594] the set summary names export; the guest empty line is its own', () => {
  const MANAGER: ServedPermissionSet = {
    name: 'crm_manager',
    label: 'CRM 经理',
    _packageId: CRM,
    objects: {
      crm_inquiry: { allowRead: true, allowEdit: true, allowExport: true },
      crm_contact: { allowRead: true, allowExport: true },
      crm_note: { allowRead: true },
    },
  };
  const LEAD: ServedPosition = { name: 'sales_lead', label: '销售主管', _packageId: CRM, _holderCount: 2, permissionSets: ['crm_manager'] };

  for (const locale of ['zh-CN', 'en-US']) {
    const copy = positionsCopy(locale);
    const everyonesOnly = locale === 'zh-CN' ? '只有全体成员的权限' : 'only have what everyone has';

    it(`a set card's summary names export where the set grants it (${locale})`, async () => {
      held.locale = locale;
      catalog.sets = [...SETS, MANAGER];
      catalog.positions = [...POSITIONS, LEAD];
      await mount('/sales_lead/sets');
      const ops = (...keys: Array<'ops.read' | 'ops.edit' | 'ops.export'>) => keys.map((k) => copy[k]).join(copy['ops.sep']);
      expect(screen.getByTestId('position-set-summary').textContent).toBe(
        [
          'crm_inquiry' + copy['ops.colon'] + ops('ops.read', 'ops.edit', 'ops.export'),
          'crm_contact' + copy['ops.colon'] + ops('ops.read', 'ops.export'),
          'crm_note' + copy['ops.colon'] + ops('ops.read'),
        ].join(copy['ops.groupSep']),
      );
    });

    it(`the guest position's empty line does not say its visitors have what everyone has (${locale})`, async () => {
      held.locale = locale;
      expect(copy['sets.emptyGuest']).not.toBe(copy['sets.empty']);
      expect(copy['sets.emptyGuest']).not.toContain(everyonesOnly);
      await mount('/guest/sets');
      expect(screen.getByTestId('position-sets-empty').textContent).toBe(copy['sets.emptyGuest']);
    });
  }
});

/**
 * objectstack#42649 — the single-permission dialog offers the record scopes the
 * publish accepts on this deployment (ADR-0168 R12), and a hierarchy depth
 * the set already stores is refused in the reader's words.
 */
describe('[#42649] 「添加权限」 offers only the record scopes this deployment enforces', () => {
  const EXTRA = 'position_sales_rep_extra';
  const none = { status: 'none', adjusted: false, addedSets: [], removedSets: [], appPermissionSets: ['crm_sales_user'] };
  const enforced = (enabled: boolean) => async () => ({ capabilities: { hierarchyScopes: { enabled } } });

  /** The dialog on the app position's What tab, over an adapter whose discovery answers `discovery` (`null`: no adapter). */
  async function openDialog(discovery: (() => Promise<unknown>) | null) {
    catalog.positions = POSITIONS.map((p) => (p.name === 'sales_rep' ? { ...p, _adjustment: none } : p));
    held.objects = [{ name: 'crm_lead', label: 'Lead', _packageId: CRM }];
    const getDiscovery = discovery && vi.fn(discovery);
    // The What tab's own table reads through the same adapter; it is not under test, so it never answers.
    const getClient = () => ({ security: { describePositionObjectAccess: () => new Promise(() => {}) } });
    render(
      <AdapterCtx.Provider value={(getDiscovery && { getDiscovery, getClient }) as never}>
        <MemoryRouter initialEntries={[`${BASE}/sales_rep/what`]}>
          <Routes>
            <Route path={`${BASE}/*`} element={<SetupPositionsPage />} />
          </Routes>
        </MemoryRouter>
      </AdapterCtx.Provider>,
    );
    fireEvent.click(await screen.findByTestId('position-single-add'));
    await screen.findByTestId('position-single-dialog');
    if (getDiscovery) await waitFor(() => expect(getDiscovery).toHaveBeenCalled());
    // Lets the discovery answer (or its refusal) reach the dialog.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
  const scopeSelect = () => screen.getByTestId('position-single-scope') as HTMLSelectElement;
  const offered = () => [...scopeSelect().options].map((o) => o.value);
  const add = () => {
    fireEvent.change(screen.getByTestId('position-single-object'), { target: { value: 'crm_lead' } });
    fireEvent.click(screen.getByTestId('position-single-confirm'));
  };
  /** The set's publish refused by the authoring gate, one issue per rule. */
  const refusePublish = (...rules: string[]) => {
    door.client.publish = async () => {
      throw Object.assign(new Error('permission/position_sales_rep_extra failed author-time validation'), {
        status: 422,
        code: 'INVALID_METADATA',
        issues: rules.map((rule) => ({ rule, path: 'permissions', message: 'raw diagnostic', severity: 'error' })),
      });
    };
  };

  it('`{ enabled: true }`: every scope is offered, and a hierarchy depth is written to the set', async () => {
    await openDialog(enforced(true));
    expect(offered()).toEqual(['', 'own', 'own_and_reports', 'unit', 'unit_and_below', 'company', 'org']);
    fireEvent.change(scopeSelect(), { target: { value: 'unit' } });
    add();
    await waitFor(() => expect(adjustDoor.sent).toHaveLength(1));
    expect(door.liveOf('permission', EXTRA, ORG)).toMatchObject({ objects: { crm_lead: { allowRead: true, readScope: 'unit' } } });
  });

  it.each<[string, (() => Promise<unknown>) | null]>([
    ['`{ enabled: false }`', enforced(false)],
    ['the key absent', async () => ({ capabilities: {} })],
    ['an unreadable discovery', async () => { throw new Error('discovery unreachable'); }],
    ['no adapter', null],
  ])('%s: only the default, own, the company and the whole organization', async (_name, discovery) => {
    await openDialog(discovery);
    expect(offered()).toEqual(['', 'own', 'company', 'org']);
  });

  it.each(['zh-CN', 'en-US'])('a refusal for a hierarchy scope is said in the reader\'s words (%s)', async (locale) => {
    held.locale = locale;
    await openDialog(enforced(false));
    refusePublish('hierarchy-scope-capability-required', 'hierarchy-scope-capability-required');
    add();
    const copy = positionsCopy(locale);
    const set = fill(copy['single.label'], { position: '销售代表' });
    const sentence = fill(copy['single.scopeNotEnforced'], { ...scopeWordValues(ACCESS_WORD_FALLBACK), set });
    await waitFor(() => expect(screen.getByTestId('position-single-error').textContent).toBe(sentence));
    expect(adjustDoor.sent).toEqual([]);
  });

  it.each(['zh-CN', 'en-US'])('[#43150] the options and the refusal say each scope in the served word (%s)', async (locale) => {
    held.locale = locale;
    i18nWithServedMessages(locale, SCOPES_REWORDED);
    await openDialog(enforced(true));
    expect([...scopeSelect().options].slice(1).map((o) => o.textContent)).toEqual(['S1', 'S2', 'S3', 'S4', 'S6', 'S5']);
    refusePublish('hierarchy-scope-capability-required');
    add();
    await waitFor(() => expect(screen.getByTestId('position-single-error').textContent).toMatch(/S2.*S3.*S4.*S1.*S5/));
    expect(screen.getByTestId('position-single-error').textContent).not.toMatch(/\{|Own|epartment|organization”|本人|本部门|全组织/);
  });

  describe('[#44011] the supplemental set lands in 「组织定制」, never behind a package question', () => {
    it('a deployment without the package: it is set up on the save, the set goes there, nobody is asked', async () => {
      await openDialog(enforced(false));
      add();
      await waitFor(() => expect(adjustDoor.sent).toHaveLength(1));
      expect(env.ensureOrg).toHaveBeenCalledTimes(1);
      expect(env.ask).not.toHaveBeenCalled();
      expect(door.liveOf('permission', EXTRA, ORG)).toMatchObject({ objects: { crm_lead: { allowRead: true } } });
      expect(door.liveOf('permission', EXTRA, CUSTOM)).toBeUndefined();
    });

    it('the package listed writable: it is used as listed, no ensure', async () => {
      env.packages = [...PACKAGES, { id: ORG, name: '组织定制', writable: true }];
      await openDialog(enforced(false));
      add();
      await waitFor(() => expect(adjustDoor.sent).toHaveLength(1));
      expect(env.ensureOrg).not.toHaveBeenCalled();
      expect(env.ask).not.toHaveBeenCalled();
      expect(door.liveOf('permission', EXTRA, ORG)).toBeDefined();
    });

    it('an existing supplemental set stays in its package', async () => {
      catalog.sets = [...SETS, { name: EXTRA, label: '销售代表 · 补充权限', _packageId: CUSTOM, objects: {} }];
      door.seedLive('permission', EXTRA, CUSTOM, { name: EXTRA, label: '销售代表 · 补充权限', objects: {} });
      await openDialog(enforced(false));
      add();
      await waitFor(() => expect(adjustDoor.sent).toHaveLength(1));
      expect(env.ensureOrg).not.toHaveBeenCalled();
      expect(door.liveOf('permission', EXTRA, CUSTOM)).toMatchObject({ objects: { crm_lead: { allowRead: true } } });
      expect(door.liveOf('permission', EXTRA, ORG)).toBeUndefined();
    });

    it.each(['zh-CN', 'en-US'])('the package read-only: nothing written, said in the reader\'s words (%s)', async (locale) => {
      held.locale = locale;
      env.packages = [...PACKAGES, { id: ORG, name: '组织定制', writable: false }];
      await openDialog(enforced(false));
      add();
      const copy = positionsCopy(locale);
      await waitFor(() => expect(screen.getByTestId('position-single-error').textContent).toBe(copy['single.whereReadOnly']));
      expect(env.ask).not.toHaveBeenCalled();
      expect(door.liveOf('permission', EXTRA, ORG)).toBeUndefined();
      expect(adjustDoor.sent).toEqual([]);
    });

    it('the ensure door refused: its sentence is said, nothing written', async () => {
      env.ensureOrg = vi.fn(async () => {
        throw new Error('Setting up packages requires the studio.access permission.');
      });
      await openDialog(enforced(false));
      add();
      const sentence = fill(ZH['single.whereRefused'], { reason: 'Setting up packages requires the studio.access permission.' });
      await waitFor(() => expect(screen.getByTestId('position-single-error').textContent).toBe(sentence));
      expect(env.ask).not.toHaveBeenCalled();
      expect(adjustDoor.sent).toEqual([]);
    });
  });

  describe('[#44076] a colleague\'s write in between is said in the reader\'s words', () => {
    /** The server's first-write pin sentence, hash and all, as the card quotes it. */
    const PIN_SENTENCE =
      'permission/position_sales_rep_extra: this save asserted that no draft row exists (the first-write pin, If-None-Match: * on the REST door), but one does (current is hmac-sha256:47cd3e0f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c2d1). Send that version as If-Match to save over it, or re-read the item to merge first.';

    it.each(['zh-CN', 'en-US'])('the set write meets a conflict: re-read, the choice kept, no raw sentence (%s)', async (locale) => {
      held.locale = locale;
      await openDialog(enforced(false));
      door.client.save = async () => {
        throw Object.assign(new Error(PIN_SENTENCE), { status: 409, code: 'METADATA_CONFLICT' });
      };
      const readsBefore = listReads.mock.calls.length;
      fireEvent.change(screen.getByTestId('position-single-object'), { target: { value: 'crm_lead' } });
      fireEvent.click(screen.getByTestId('position-single-op-edit'));
      fireEvent.click(screen.getByTestId('position-single-confirm'));
      const copy = positionsCopy(locale);
      await waitFor(() => expect(screen.getByTestId('position-single-error').textContent).toBe(copy['single.conflict']));
      expect(screen.getByTestId('position-single-error').textContent).not.toContain('hmac-sha256');
      await waitFor(() => expect(listReads.mock.calls.length).toBeGreaterThan(readsBefore));
      expect((screen.getByTestId('position-single-object') as HTMLSelectElement).value).toBe('crm_lead');
      expect(screen.getByTestId('position-single-op-edit')).toHaveAttribute('data-state', 'checked');
      expect(screen.getByTestId('position-single-confirm')).toBeEnabled();
      expect(adjustDoor.sent).toEqual([]);
    });

    it('the reference write meets a conflict: the partial sentence says it in words and offers the retry', async () => {
      await openDialog(enforced(false));
      adjustDoor.submit = async () => ({
        kind: 'refused',
        error: Object.assign(new Error('position_extension/sales_rep changed after it was read'), {
          status: 409,
          code: 'RESOURCE_CONFLICT',
          reason: 'changed_meanwhile',
        }),
      });
      add();
      const set = fill(ZH['single.label'], { position: '销售代表' });
      const sentence = fill(ZH['single.partial'], { set, reason: ZH['write.conflict'] });
      await waitFor(() => expect(screen.getByTestId('position-single-error').textContent).toBe(sentence));
      expect(screen.getByTestId('position-single-retry')).toBeInTheDocument();
    });

    it('CONTROL — another refusal keeps the server\'s sentence', async () => {
      await openDialog(enforced(false));
      door.client.save = async () => {
        throw Object.assign(new Error('the set could not be stored'), { status: 500, code: 'INTERNAL_ERROR' });
      };
      add();
      await waitFor(() => expect(screen.getByTestId('position-single-error')).toHaveTextContent('the set could not be stored'));
    });

    it('a long unbroken word wraps inside the dialog, never widens it', async () => {
      await openDialog(enforced(false));
      door.client.save = async () => {
        throw Object.assign(new Error(PIN_SENTENCE), { status: 500, code: 'INTERNAL_ERROR' });
      };
      add();
      await waitFor(() => expect(screen.getByTestId('position-single-error').textContent).toContain('hmac-sha256'));
      expect(screen.getByTestId('position-single-error').className).toContain('[overflow-wrap:anywhere]');
    });
  });

  it('CONTROL — a refusal that names another rule as well keeps the server\'s sentence', async () => {
    await openDialog(enforced(false));
    refusePublish('hierarchy-scope-capability-required', 'some-other-rule');
    add();
    expect(await screen.findByTestId('position-single-error')).toHaveTextContent('failed author-time validation');
  });
});

describe('giving a position a set whose holder counts as an administrator', () => {
  const BUILDER: ServedPermissionSet = { name: 'app_builder', label: '应用搭建', _packageId: CUSTOM, systemPermissions: ['manage_metadata'] };
  /** An app's set that carries the capability only as the organization adjusted it. */
  const ADJUSTED: ServedPermissionSet = {
    name: 'crm_ops',
    label: 'CRM 运维',
    _packageId: CRM,
    _adjustment: { status: 'adjusted', composed: { objects: {}, systemPermissions: ['manage_metadata'] }, cells: [] },
  };
  const pick = async (set: string) => {
    const options = await screen.findAllByTestId('position-add-set-option');
    fireEvent.click(within(options.find((o) => o.getAttribute('data-set') === set)!).getByRole('radio'));
  };
  beforeEach(() => {
    catalog.sets = [...SETS, BUILDER, ADJUSTED];
  });

  it('reads the sets as they are in force', async () => {
    await mount();
    expect(listReads).toHaveBeenCalledWith('permission', { include: 'usage' });
  });

  it('the picker says so for the picked set, adjusted sets included, and the add stays offered', async () => {
    await mount('/region_mgr/sets');
    fireEvent.click(screen.getByTestId('position-set-add'));
    await pick('crm_export');
    expect(screen.queryByTestId('administrator-capability-notice')).toBeNull();
    for (const set of ['app_builder', 'crm_ops']) {
      await pick(set);
      expect(screen.getByTestId('administrator-capability-notice')).toBeInTheDocument();
      expect(screen.getByTestId('position-add-set-confirm')).toBeEnabled();
    }
  });

  it('the save dialog of an app position says so for an added set, not for a removed one', async () => {
    const adjustment = { status: 'adjusted', adjusted: true, addedSets: [], removedSets: ['app_builder'], appPermissionSets: ['app_builder', 'crm_sales_user'] };
    const rep = { ...POSITIONS.find((p) => p.name === 'sales_rep')!, permissionSets: ['app_builder', 'crm_sales_user'], _adjustment: adjustment };
    catalog.positions = POSITIONS.map((p) => (p.name === 'sales_rep' ? rep : p));
    await mount('/sales_rep/sets');
    fireEvent.click(screen.getByTestId('position-removed-set-restore'));
    expect(within(await screen.findByTestId('position-save-confirm')).getByTestId('administrator-capability-notice')).toBeInTheDocument();
    cleanup();
    await mount('/sales_rep/sets');
    fireEvent.keyDown(screen.getByTestId('position-more'), { key: 'Enter' });
    fireEvent.click(await screen.findByTestId('position-restore'));
    expect(within(await screen.findByTestId('position-restore-confirm')).getByTestId('administrator-capability-notice')).toBeInTheDocument();
    cleanup();
    await mount('/sales_rep/sets');
    fireEvent.click(screen.getByTestId('position-set-remove'));
    expect(within(await screen.findByTestId('position-save-confirm')).queryByTestId('administrator-capability-notice')).toBeNull();
  });

  it('the new-position form says so once such a set is ticked, and still creates', async () => {
    await mount();
    fireEvent.click(screen.getByTestId('setup-positions-new'));
    const form = await screen.findByTestId('position-form-dialog');
    const box = (label: string) => within(within(form).getByText(label).closest('label')!).getByRole('checkbox');
    fireEvent.click(box('数据导出'));
    expect(within(form).queryByTestId('administrator-capability-notice')).toBeNull();
    fireEvent.click(box('应用搭建'));
    expect(within(form).getByTestId('administrator-capability-notice')).toBeInTheDocument();
    expect(within(form).getByTestId('position-form-submit')).toBeEnabled();
  });
});

/**
 * objectstack#46683 — a set whose organization adjustment cannot be applied
 * grants nothing (ADR-0168 D4.7), and the server still lists it among the sets
 * the position grants. Its card says so and links to the set's page; every
 * card's summary reads the set as it is in force.
 */
describe('[#46683] a permission set its adjustment closed, on the position that uses it', () => {
  const adjusted = (over: Record<string, unknown>) =>
    SETS.map((s) => (s.name === 'crm_sales_user' ? { ...s, _adjustment: { adjusted: true, packageId: CUSTOM, cells: [], ...over } } : s));
  const POSITION: ServedPosition = {
    name: 'sales_lead',
    label: '销售主管',
    _packageId: CRM,
    _holderCount: 2,
    permissionSets: ['crm_sales_user', 'crm_export'],
    _grantedPermissionSets: ['crm_sales_user', 'crm_export'].map((name) => ({ name, via: 'definition' })),
  };
  const card = (set: string) => screen.getAllByTestId('position-set-card').find((el) => el.getAttribute('data-set') === set)!;
  const summary = (set: string) => within(card(set)).getByTestId('position-set-summary').textContent;
  beforeEach(() => {
    catalog.positions = [...POSITIONS, POSITION];
  });

  for (const locale of ['zh-CN', 'en-US']) {
    const copy = positionsCopy(locale);

    it(`says the set grants nothing and links to its page; CONTROL — the set in force beside it is not marked (${locale})`, async () => {
      held.locale = locale;
      catalog.sets = adjusted({ status: 'unreadable', reason: 'objects.crm_account: no such object', composed: { objects: {} } });
      await mount('/sales_lead/sets');

      const closed = card('crm_sales_user');
      expect(closed).toHaveAttribute('data-in-force', 'false');
      expect(within(closed).getByTestId('position-set-closed')).toHaveTextContent(copy['sets.state.closed']);
      expect(within(closed).getByTestId('position-set-closed-open')).toHaveAttribute(
        'href',
        BASE.replace(/position$/, 'permission/crm_sales_user'),
      );
      // Not the "switched off" sentence: the set is on, its adjustment is what closed it.
      expect(within(closed).queryByTestId('position-set-not-in-force')).toBeNull();
      expect(summary('crm_sales_user')).toBe(copy['sets.summaryNone']);
      // No grant to unfold; the set can still be removed or repaired.
      expect(within(closed).queryByTestId('position-set-view')).toBeNull();

      expect(card('crm_export')).not.toHaveAttribute('data-in-force');
      expect(within(card('crm_export')).queryByTestId('position-set-closed')).toBeNull();
      expect(within(card('crm_export')).getByTestId('position-set-view')).toBeInTheDocument();
    });
  }

  it('a caller who may only read sees the same mark and link', async () => {
    held.canWrite = false;
    catalog.sets = adjusted({ status: 'unreadable', composed: { objects: {} } });
    await mount('/sales_lead/sets');
    expect(within(card('crm_sales_user')).getByTestId('position-set-closed-open')).toBeInTheDocument();
  });

  it('an adjustment that applies is not marked, and the summary is what the set grants now, not the app\'s original', async () => {
    catalog.sets = adjusted({ status: 'adjusted', composed: { objects: { crm_account: { allowRead: true, allowEdit: true } } } });
    await mount('/sales_lead/sets');
    expect(screen.queryByTestId('position-set-closed')).toBeNull();
    expect(card('crm_sales_user')).not.toHaveAttribute('data-in-force');
    expect(summary('crm_sales_user')).toBe(
      'crm_account' + ZH['ops.colon'] + ZH['ops.read'] + ZH['ops.sep'] + ZH['ops.edit'],
    );
  });
});
