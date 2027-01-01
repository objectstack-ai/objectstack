// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44746 — Setup's Work Queues, Assignment Rules and Sharing Rules
 * lists hold the organization's own records. When installed apps have items of
 * that kind in force, one line above the list says how many and opens Studio's
 * list of the type.
 *
 * objectstack#47125 — the sharing rules' link opens the Setup page where an
 * app's rule is switched off or cloned.
 *
 * objectstack#47493 — Assignment Rules keeps the line with no count, as its
 * link to where the rules apps bring are designed, and a page Studio opened
 * draws the way back in the link's place. Approval Requests and Approval
 * History have such a line too; the delegations have none.
 *
 * Read through the real `ObjectView` → `ListView` → `ObjectGrid` chain, with
 * the two reads the count is made from: the type's metadata list and the
 * activation ledger's rows.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';
// The ObjectView chain loads these on first use; pay each first load during
// collection, not inside a clocked case (check:test-source-alias).
import '@objectstack/lint';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';

const { perms, metadata } = vi.hoisted(() => ({
  // ONE stable object: `ListView` names `perms` in its fetch dependency list.
  perms: {
    check: () => ({ allowed: true }),
    checkField: () => true as boolean,
    getFieldPermissions: () => [],
    getRowFilter: () => undefined,
    getObjectApiOperations: () => undefined,
    roles: [],
    isLoaded: true,
    systemPermissions: ['studio.access'] as string[] | undefined,
    hasCapabilities: () => true,
    can: () => true,
    cannot: () => false,
  },
  metadata: { list: vi.fn(), get: vi.fn(async () => null), save: vi.fn(async () => ({})) },
}));

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  const fieldPerms = { canRead: () => true, canWrite: () => true, permissions: [] };
  return { ...actual, usePermissions: () => perms, useFieldPermissions: () => fieldPerms };
});

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada' }, activeOrganization: null }),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
  createAuthenticatedFetch: () => vi.fn(),
}));

vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRealtimeSubscription: () => ({ lastMessage: null }),
  useConflictResolution: () => ({ hasConflicts: false, resolveAllConflicts: () => {} }),
}));

vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));
vi.mock('./RecordDetailView', () => ({ RecordDetailView: () => null }));
vi.mock('./metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => metadata,
}));

import { ObjectView } from './ObjectView';
// The grid registers `object-grid` on import.
import '@object-ui/plugin-grid';
import { ExpressionProvider } from '../providers/ExpressionProvider';
import { countInstalledItemsInForce, installedItemTypeOf } from './installedItemsNote';
import { accessDirectoryLocation } from './setup/accessDirectory';

const FIELDS = { id: { type: 'text', label: 'Id' }, name: { type: 'text', label: 'Name' } };
const list = (name: string, label: string) => ({
  name, label, fields: FIELDS, listViews: { all: { label: 'All', type: 'grid', columns: ['name'] } },
});
const OBJECTS = [
  list('sys_queue', 'Work Queue'),
  list('sys_assignment_rule', 'Assignment Rule'),
  list('sys_sharing_rule', 'Sharing Rule'),
  list('sys_queue_member', 'Queue Member'),
  list('sys_approval_request', 'Approval Request'),
  list('sys_approval_action', 'Approval Action'),
  list('sys_approval_delegation', 'Approval Delegation'),
];

const LEDGER = 'sys_metadata_activation';
const ROWS = [{ id: '1', name: 'own_item' }];
const packaged = (name: string, extra: Record<string, unknown> = {}) => ({ name, label: name, _packageId: 'com.example.crm', ...extra });
const off = (type: string, name: string, active: unknown = false) => ({ metadata_type: type, name, active });

/** What the two reads answer: the type's metadata list, and the ledger's rows. */
let served: Record<string, unknown[]> = {};
let ledger: () => Promise<unknown> = async () => ({ data: [], total: 0 });
/** Settled by the test that keeps a read open, so that waiting for the reads ends there too. */
let held: Promise<unknown> = new Promise(() => {});

beforeEach(() => {
  served = {};
  held = new Promise(() => {});
  ledger = async () => ({ data: [], total: 0 });
  perms.isLoaded = true;
  perms.systemPermissions = ['studio.access'];
  metadata.list.mockReset().mockImplementation(async (type: string) => served[type] ?? []);
  vi.stubGlobal('fetch', vi.fn(async () =>
    new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Lets every answer given so far reach the page. A read a test holds open is not waited for. */
async function reads(find: { mock: { results: { value: unknown }[] } }) {
  const answers = [...find.mock.results, ...metadata.list.mock.results].map((r) => r.value);
  await act(async () => { await Promise.race([Promise.allSettled(answers), held]); });
  await act(async () => {});
}

async function mount(objectName: string, language = 'en', { app = 'setup', search = '' } = {}) {
  const find = vi.fn(async (resource: string) => (resource === LEDGER ? ledger() : { data: ROWS, total: ROWS.length }));
  const dataSource = { find, findOne: vi.fn(async () => null), create: vi.fn(), update: vi.fn(), delete: vi.fn() };
  const i18n = createI18n({ defaultLanguage: language, detectBrowserLanguage: false });
  render(
    <I18nProvider instance={i18n}>
      <ExpressionProvider user={{ id: 'u1', name: 'Ada', profile: 'admin' }}>
        <MemoryRouter initialEntries={[`/apps/${app}/${objectName}${search}`]}>
          <Routes>
            <Route
              path="/apps/:appName/:objectName"
              element={<ObjectView dataSource={dataSource as never} objects={OBJECTS as never} onEdit={() => {}} />}
            />
          </Routes>
        </MemoryRouter>
      </ExpressionProvider>
    </I18nProvider>,
  );
  await screen.findByText('own_item', {}, { timeout: 8000 });
  if (installedItemTypeOf(objectName)) await waitFor(() => expect(find.mock.calls.some(([resource]) => resource === LEDGER)).toBe(true));
  await reads(find);
  return { find };
}

const note = () => screen.queryByTestId('installed-items-note');
const link = () => screen.queryByTestId('installed-items-note-link');

describe('the line above Setup’s queue and rule lists (objectstack#44746)', () => {
  it.each([
    ['sys_queue', 'queue', 'Installed apps have 1 work queue in force that is not in this list.', 'Installed apps have 2 work queues in force that are not in this list.'],
    ['sys_assignment_rule', 'assignment_rule', 'Installed apps have 1 assignment rule in force that is not in this list.', 'Installed apps have 2 assignment rules in force that are not in this list.'],
  ])('%s: says how many %s items installed apps have in force, and opens their Studio list', async (object, type, one, two) => {
    served[type] = [packaged('a')];
    await mount(object);
    expect(note()?.textContent).toBe(`${one} View in App Studio`);
    expect(link()?.getAttribute('href')).toBe(`/studio/~all/metadata/${type}`);
    cleanup();

    served[type] = [packaged('a'), packaged('b')];
    await mount(object);
    expect(note()?.textContent).toBe(`${two} View in App Studio`);
  });

  it('sys_sharing_rule: opens the Setup list where an app’s rule is switched off or cloned (objectstack#47125)', async () => {
    perms.systemPermissions = ['setup.access', 'studio.access'];
    served.sharing_rule = [packaged('a'), packaged('b')];
    await mount('sys_sharing_rule');
    const to = link()?.getAttribute('href') ?? '';
    expect(to).toBe('/apps/setup/component/security/access-directory/sharing_rule?scope=environment');
    // The page serves that address itself: it sends the reader nowhere else.
    expect(accessDirectoryLocation('sharing_rule', to.slice(to.indexOf('?')))).toBeNull();
    expect(note()?.textContent).toBe('Installed apps have 2 sharing rules in force that are not in this list. View all');
  });

  it('sys_sharing_rule: a reader who may not open Setup gets the same scope in Studio', async () => {
    served.sharing_rule = [packaged('a')];
    await mount('sys_sharing_rule');
    expect(link()?.getAttribute('href')).toBe('/studio/~all/metadata/sharing_rule?scope=environment');
    expect(note()?.textContent).toBe('Installed apps have 1 sharing rule in force that is not in this list. View in App Studio');
  });

  it.each(['sys_queue', 'sys_assignment_rule'])('%s: has no switch in any scope, so a Setup reader still goes to Studio', async (object) => {
    perms.systemPermissions = ['setup.access', 'studio.access'];
    const type = installedItemTypeOf(object)!;
    served[type] = [packaged('a')];
    await mount(object);
    expect(link()?.getAttribute('href')).toBe(`/studio/~all/metadata/${type}`);
  });

  it.each(['sys_queue', 'sys_sharing_rule'])('%s: draws nothing when no installed app has one', async (object) => {
    await mount(object);
    expect(note()).toBeNull();
  });

  it('counts no item the ledger switches off, and draws nothing when that leaves none', async () => {
    served.queue = [packaged('a'), packaged('b')];
    ledger = async () => ({ data: [off('queue', 'a')], total: 1 });
    await mount('sys_queue');
    expect(note()?.textContent).toContain('1 work queue');
    cleanup();

    ledger = async () => ({ data: [off('queue', 'a'), off('queue', 'b', 0)], total: 2 });
    await mount('sys_queue');
    expect(note()).toBeNull();
  });

  it('draws nothing while the count is being read, and when either read fails', async () => {
    served.queue = [packaged('a')];
    let answer: (value: unknown) => void = () => {};
    ledger = () => new Promise((resolve) => { answer = resolve; });
    held = Promise.resolve();
    await mount('sys_queue');
    expect(note()).toBeNull();
    act(() => answer({ data: [], total: 0 }));
    await waitFor(() => expect(note()).not.toBeNull());
    cleanup();

    held = new Promise(() => {});
    ledger = async () => { throw new Error('403'); };
    await mount('sys_queue');
    expect(note()).toBeNull();
    cleanup();

    ledger = async () => ({ data: [], total: 0 });
    metadata.list.mockRejectedValue(new Error('503'));
    await mount('sys_queue');
    expect(note()).toBeNull();
  });

  it.each([
    ['does not hold studio.access', true, ['setup.access', 'manage_platform_settings']],
    ['has no reported capabilities', true, undefined],
    ['is still loading', false, ['studio.access']],
  ])('a reader whose permission answer %s gets the count and no link', async (_name, isLoaded, systemPermissions) => {
    served.queue = [packaged('a')];
    perms.isLoaded = isLoaded;
    perms.systemPermissions = systemPermissions;
    await mount('sys_queue');
    expect(note()?.textContent).toBe('Installed apps have 1 work queue in force that is not in this list.');
    expect(link()).toBeNull();
  });

  it('speaks the reader’s language', async () => {
    served.queue = [packaged('a')];
    await mount('sys_queue', 'zh-Hans');
    expect(note()?.textContent).toBe('已安装的应用有 1 个工作队列正在生效，未列在此处。 在应用搭建中查看');
  });

  it('any other list draws no line and asks neither read', async () => {
    served.queue = [packaged('a')];
    const { find } = await mount('sys_queue_member');
    expect(note()).toBeNull();
    expect(metadata.list).not.toHaveBeenCalledWith('queue');
    expect(find.mock.calls.filter(([resource]) => resource === LEDGER)).toEqual([]);
  });
});

describe('the lines of the Setup lists whose other half is designed in Studio (objectstack#47493)', () => {
  const FROM = '/studio/com.example.crm/metadata/flow?q=approval';
  const approvals = () => screen.queryByTestId('approval-flows-line');
  const back = () => screen.queryByTestId('studio-return');
  const RULES = 'Assignment rules that come with apps are designed in App Studio.';

  it('Assignment Rules says where app rules are designed when none is in force, and when the count cannot be read', async () => {
    await mount('sys_assignment_rule');
    expect(note()?.textContent).toBe(`${RULES} View in App Studio`);
    expect(link()?.getAttribute('href')).toBe('/studio/~all/metadata/assignment_rule');
    expect(back()).toBeNull();
    cleanup();

    ledger = async () => { throw new Error('403'); };
    await mount('sys_assignment_rule');
    expect(note()?.textContent).toBe(`${RULES} View in App Studio`);
  });

  it('Assignment Rules draws no line with no count for a reader who may not open Studio', async () => {
    perms.systemPermissions = ['setup.access', 'manage_platform_settings'];
    await mount('sys_assignment_rule');
    expect(note()).toBeNull();
  });

  it.each(['sys_approval_request', 'sys_approval_action'])('%s: links the flows in Studio', async (object) => {
    await mount(object);
    expect(approvals()?.textContent).toBe('Approval flows are designed in App Studio. View in App Studio');
    expect(screen.getByTestId('approval-flows-line-link').getAttribute('href')).toBe('/studio/~all/metadata/flow');
  });

  it('draws no approval line on the delegations, in another app, or for a reader who may not open Studio', async () => {
    await mount('sys_approval_delegation');
    expect(approvals()).toBeNull();
    cleanup();
    await mount('sys_approval_request', 'en', { app: 'account' });
    expect(approvals()).toBeNull();
    cleanup();
    perms.systemPermissions = ['setup.access'];
    await mount('sys_approval_request');
    expect(approvals()).toBeNull();
  });

  it.each([
    ['sys_assignment_rule', 'installed-items-note'],
    ['sys_approval_request', 'approval-flows-line'],
  ])('%s: a page Studio opened draws the way back to that Studio address in the link’s place', async (object, line) => {
    await mount(object, 'en', { search: `?studio=${encodeURIComponent(FROM)}` });
    expect(within(screen.getByTestId(line)).getByTestId('studio-return').getAttribute('data-target')).toBe(FROM);
    expect(screen.queryByTestId(`${line}-link`)).toBeNull();
  });
});

describe('countInstalledItemsInForce', () => {
  const count = (items: unknown[], answer: unknown, type: 'queue' | 'assignment_rule' | 'sharing_rule' = 'queue') =>
    countInstalledItemsInForce(type, { list: async () => items }, { find: async () => answer });

  it('leaves out an item no package declares and one declared inactive', async () => {
    const items = [packaged('a'), packaged('b', { active: false }), { name: 'c' }, { name: 'd', _packageId: 'sys_metadata' }];
    await expect(count(items, { data: [], total: 0 })).resolves.toBe(1);
  });

  it('reads only its own type’s rows, and a row that is on switches nothing off', async () => {
    const rows = [off('assignment_rule', 'a'), off('queue', 'b', true)];
    await expect(count([packaged('a'), packaged('b')], { data: rows, total: 2 })).resolves.toBe(2);
  });

  it('counts neither holder of a sharing rule name two packages declare, and both queues and assignment rules', async () => {
    const items = [packaged('a'), packaged('a', { _packageId: 'com.example.desk' }), packaged('b')];
    const none = { data: [], total: 0 };
    await expect(count(items, none, 'queue')).resolves.toBe(3);
    await expect(count(items, none, 'sharing_rule')).resolves.toBe(1);
    await expect(count(items, none, 'assignment_rule')).resolves.toBe(3);
  });

  it('refuses a ledger answer that may not hold every row', async () => {
    await expect(count([packaged('a')], { data: [], total: 3 })).rejects.toThrow(/partial page/);
    await expect(count([packaged('a')], { data: [], hasMore: true })).rejects.toThrow(/partial page/);
    await expect(count([packaged('a')], {})).rejects.toThrow(/no rows/);
  });

  it('knows the three objects and no inherited name', () => {
    expect(installedItemTypeOf('sys_queue')).toBe('queue');
    expect(installedItemTypeOf('sys_queue_member')).toBeUndefined();
    expect(installedItemTypeOf('constructor')).toBeUndefined();
  });
});
