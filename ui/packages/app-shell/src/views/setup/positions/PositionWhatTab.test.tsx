// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41279 — the position page's 能做什么 tab draws the SERVER's
 * answer (`security.describePositionObjectAccess`) and computes nothing:
 *
 *  1. one row per object the server lists, each verb as served, the record
 *     scope in the mockup's words (按对象默认 where the sets declare none, a
 *     note on the department levels), and the sets each grant comes from,
 *     everyone's marked;
 *  2. 「包含全体成员的权限」 asks the server again with `includeEveryone`, and
 *     is not offered on the anchors;
 *  3. loading, empty, failed (with a retry), unserved (501) and the platform
 *     administrator each say so;
 *  4. the tab offers no write control: the read-only admin sees the same tab;
 *  5. [#41447] the 字段 column counts the fields the server serves hidden or
 *     masked, or locks where the object is writable (「N 个受限」, else
 *     「全部」), and 系统功能 lists the served capabilities
 *     by their catalog label with the sets they come from, everyone's marked.
 */

import '@testing-library/jest-dom/vitest';
// The tab's source reach loads these lazily; pay that load during collection (check:test-source-alias).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
import { fill, positionsCopy } from './positionsCopy.js';
import { ACCESS_WORD_FALLBACK, scopeWordValues } from '../accessVocabularyWords.js';
import { i18nWithServedMessages, SCOPES_REWORDED } from '../__tests__/accessVocabularyServed.js';
import { PositionsContext, type PositionsContextValue } from './positionsUi.js';
import type { ServedPermissionSet, ServedPosition } from './positionsModel.js';
import type { PositionObjectAccessAnswer } from './positionWhat.js';

const held = vi.hoisted(() => {
  const describe = vi.fn();
  // One adapter for the whole run, as the provider hands one to every render.
  const adapter = { getClient: () => ({ security: { describePositionObjectAccess: describe } }) };
  // The console language the copy reads; reset to zh-CN before each test.
  return { describe, adapter, locale: 'zh-CN' };
});

vi.mock('../../metadata-admin/i18n.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => held.locale,
}));
// [#41587] Two apps each own a 产品 (one served by `packageId`, one by `_packageId`); `sys_user` is the platform's.
const OBJECT_ITEMS = vi.hoisted(() => [
  { name: 'crm_account', label: '客户' },
  { name: 'crm_opportunity', label: '商机' },
  { name: 'crm_product', label: '产品', packageId: 'com.acme.crm' },
  { name: 'inv_product', label: '产品', _packageId: 'com.acme.inventory' },
  { name: 'sys_user', label: '用户', _packageId: 'com.objectstack.platform' },
]);
// The registry serves a platform capability in English; `REGISTRY` marks a label the tab must not show (#41608).
const CAPABILITY_ITEMS = vi.hoisted(() => [
  { name: 'approve_discount', label: '审批折扣' },
  { name: 'manage_users', label: 'REGISTRY Manage Users' },
  { name: 'setup.access', label: 'REGISTRY Setup Access' },
]);
vi.mock('../../../providers/MetadataProvider.js', () => ({
  useMetadataType: (type: string) => ({ items: type === 'capability' ? CAPABILITY_ITEMS : OBJECT_ITEMS }),
}));
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => held.adapter,
}));

import { PositionWhatTab } from './PositionWhatTab';

const ZH = positionsCopy('zh-CN');
const SETS: ServedPermissionSet[] = [
  { name: 'crm_sales_user', label: 'CRM 销售用户' },
  { name: 'member_default', label: '成员 — 标准访问' },
];

function answer(over: Partial<PositionObjectAccessAnswer> = {}): PositionObjectAccessAnswer {
  return {
    position: 'sales_rep',
    includesEveryone: false,
    permissionSets: [{ name: 'crm_sales_user', via: 'position' }],
    objects: [
      {
        object: 'crm_account',
        allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false, allowDeleteOwn: true, allowExport: false, allowTransfer: false,
        readScope: 'unit', writeScope: 'own', grantedBy: ['crm_sales_user'], fields: [],
      },
      {
        object: 'crm_opportunity',
        allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false, allowDeleteOwn: false, allowExport: true, allowTransfer: false,
        readScope: null, writeScope: null, grantedBy: ['crm_sales_user'],
        fields: [
          { field: 'cost', read: 'hidden', editable: false },
          { field: 'discount', read: 'readable', editable: false },
          { field: 'notes', read: 'readable', editable: true },
          { field: 'phone', read: 'masked', editable: true },
        ],
      },
    ],
    capabilities: [],
    ...over,
  };
}

function renderTab(
  position: ServedPosition,
  canWrite = true,
  language?: string,
  packages: PositionsContextValue['data']['packages'] = null,
) {
  const value: PositionsContextValue = {
    canWrite,
    data: {
      loading: false,
      error: null,
      positions: [position],
      sets: SETS,
      setsByName: new Map(SETS.map((s) => [s.name, s])),
      packages,
      suggestions: { state: 'idle' },
      refresh: async () => {},
    },
  };
  const tab = (
    <PositionsContext.Provider value={value}>
      <PositionWhatTab position={position} source={{ kind: 'own' }} editable={canWrite} />
    </PositionsContext.Provider>
  );
  return render(
    language ? <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>{tab}</I18nProvider> : tab,
  );
}

const REP: ServedPosition = { name: 'sales_rep', label: '销售代表' };

beforeEach(() => {
  held.describe.mockReset();
  held.locale = 'zh-CN';
});
afterEach(cleanup);

describe('[#41279] 能做什么 draws the server answer', () => {
  it('one row per served object, each cell as served, in the mockup words', async () => {
    held.describe.mockResolvedValue(answer());
    renderTab(REP);
    const table = await screen.findByTestId('position-what-table');
    expect(held.describe).toHaveBeenCalledWith('sales_rep', { includeEveryone: false });
    const account = within(table).getByTestId('position-what-row-crm_account');
    expect(account).toHaveTextContent('客户');
    const granted = (row: HTMLElement) =>
      ['allowRead', 'allowCreate', 'allowEdit', 'allowDelete', 'allowDeleteOwn', 'allowExport', 'allowTransfer'].map(
        (k) => within(row).getByTestId(`position-what-${k}`).getAttribute('data-granted'),
      );
    expect(granted(account)).toEqual(['yes', 'yes', 'yes', 'no', 'yes', 'no', 'no']);
    expect(within(account).getByTestId('position-what-read-scope')).toHaveTextContent(ACCESS_WORD_FALLBACK['scope.unit']);
    expect(within(account).getByTestId('position-what-write-scope')).toHaveTextContent(ACCESS_WORD_FALLBACK['scope.own']);
    expect(within(account).getByTestId('position-what-from')).toHaveTextContent('CRM 销售用户');
    const opp = within(table).getByTestId('position-what-row-crm_opportunity');
    expect(granted(opp)).toEqual(['yes', 'no', 'no', 'no', 'no', 'yes', 'no']);
    // No depth declared: the object's default decides. No edit or delete: no write scope.
    expect(within(opp).getByTestId('position-what-read-scope')).toHaveTextContent(ZH['what.scope.default']);
    expect(within(opp).queryByTestId('position-what-write-scope')).toBeNull();
    // The department level carries the open-source note.
    expect(screen.getByText(`* ${fill(ZH['what.scope.levelHint'], scopeWordValues(ACCESS_WORD_FALLBACK))}`)).toBeInTheDocument();
    expect(screen.getByText(ZH['what.rulesNote'])).toBeInTheDocument();
    expect(screen.getByText(ZH['what.readOnlyHint'])).toBeInTheDocument();
  });

  it('[#43150] the record scopes and the note on them are in the served words', async () => {
    i18nWithServedMessages('zh-CN', SCOPES_REWORDED);
    held.describe.mockResolvedValue(answer());
    renderTab(REP);
    const account = within(await screen.findByTestId('position-what-table')).getByTestId('position-what-row-crm_account');
    expect(within(account).getByTestId('position-what-read-scope')).toHaveTextContent('S3');
    expect(within(account).getByTestId('position-what-write-scope')).toHaveTextContent('S1');
    expect(screen.getByText(/^\* 「S3 \/ S4」.*「S1」。$/)).toBeInTheDocument();
  });

  it('包含全体成员的权限 asks the server again, and marks the sets everyone brings', async () => {
    held.describe.mockResolvedValueOnce(answer());
    held.describe.mockResolvedValueOnce(answer({
      includesEveryone: true,
      permissionSets: [{ name: 'crm_sales_user', via: 'position' }, { name: 'member_default', via: 'baseline' }],
      objects: [{ ...answer().objects[0], grantedBy: ['crm_sales_user', 'member_default'] }],
    }));
    renderTab(REP);
    await screen.findByTestId('position-what-table');
    fireEvent.click(screen.getByTestId('position-what-include-everyone'));
    await waitFor(() => expect(held.describe).toHaveBeenLastCalledWith('sales_rep', { includeEveryone: true }));
    await waitFor(() =>
      expect(screen.getByTestId('position-what-from')).toHaveTextContent('CRM 销售用户、成员 — 标准访问（全体成员）'),
    );
  });

  it('the anchors offer no 包含全体成员 toggle', async () => {
    held.describe.mockResolvedValue(answer({ position: 'everyone' }));
    renderTab({ name: 'everyone', label: '全体成员' });
    await screen.findByTestId('position-what-table');
    expect(screen.queryByTestId('position-what-include-everyone')).toBeNull();
  });

  it('empty, failed (with retry) and unserved each say so', async () => {
    held.describe.mockResolvedValueOnce(answer({ objects: [] }));
    renderTab(REP);
    expect(await screen.findByTestId('position-what-empty')).toHaveTextContent(ZH['what.empty']);
    cleanup();

    held.describe.mockRejectedValueOnce(new Error('store down'));
    held.describe.mockResolvedValueOnce(answer());
    renderTab(REP);
    expect(await screen.findByTestId('position-what-failed')).toHaveTextContent('store down');
    fireEvent.click(screen.getByRole('button', { name: ZH['list.retry'] }));
    expect(await screen.findByTestId('position-what-table')).toBeInTheDocument();
    cleanup();

    held.describe.mockRejectedValueOnce(Object.assign(new Error('no'), { httpStatus: 501 }));
    renderTab(REP);
    expect(await screen.findByTestId('position-what-unserved')).toHaveTextContent(ZH['what.unserved']);
  });

  it('the platform administrator is not listed object by object, and nothing is asked', async () => {
    renderTab({ name: 'platform_admin', label: '平台管理员' });
    expect(screen.getByTestId('position-what-platform-admin')).toHaveTextContent(ZH['what.platformAdmin']);
    expect(held.describe).not.toHaveBeenCalled();
  });

  it('the read-only admin sees the same tab, with no control that writes', async () => {
    held.describe.mockResolvedValue(answer());
    renderTab(REP, false);
    await screen.findByTestId('position-what-table');
    // The one control is the read toggle; there is no button but none.
    expect(screen.queryAllByRole('button')).toEqual([]);
    expect(screen.getByTestId('position-what-include-everyone')).toBeInTheDocument();
  });
});

describe('[#41447] 字段 and 系统功能 draw the server answer', () => {
  it('the 字段 column counts the fields served hidden or masked; a row the server lists none of reads 全部', async () => {
    held.describe.mockResolvedValue(answer());
    renderTab(REP);
    const table = await screen.findByTestId('position-what-table');
    expect(within(table).getByRole('columnheader', { name: ZH['what.colFields'] })).toBeInTheDocument();
    const fields = (object: string) => within(within(table).getByTestId(`position-what-row-${object}`)).getByTestId('position-what-fields');
    expect(fields('crm_account')).toHaveTextContent(ZH['what.fieldsAll']);
    // `cost` hidden and `phone` masked restrict; `crm_opportunity` grants no
    // create or edit, so the `discount` lock restricts nothing; `notes` is open.
    expect(fields('crm_opportunity')).toHaveAttribute('data-restricted', '2');
    expect(fields('crm_opportunity')).toHaveTextContent('2 个受限');
  });

  it('a lock counts where the object grants a write; a masked field counts on its own', async () => {
    const base = answer();
    held.describe.mockResolvedValue(answer({
      objects: [
        { ...base.objects[0], fields: [{ field: 'discount', read: 'readable', editable: false }] },
        { ...base.objects[1], fields: [{ field: 'phone', read: 'masked', editable: true }] },
      ],
    }));
    renderTab(REP);
    const table = await screen.findByTestId('position-what-table');
    const fields = (object: string) => within(within(table).getByTestId(`position-what-row-${object}`)).getByTestId('position-what-fields');
    // `crm_account` grants create and edit: the locked `discount` is restricted.
    expect(fields('crm_account')).toHaveAttribute('data-restricted', '1');
    // A field served masked is restricted though the server names no lock on it.
    expect(fields('crm_opportunity')).toHaveAttribute('data-restricted', '1');
  });

  it('系统功能 lists each served capability by its catalog label, with its sets', async () => {
    held.describe.mockResolvedValue(answer({
      includesEveryone: true,
      permissionSets: [{ name: 'crm_sales_user', via: 'position' }, { name: 'member_default', via: 'baseline' }],
      capabilities: [
        { name: 'approve_discount', grantedBy: ['crm_sales_user', 'member_default'] },
        { name: 'unlisted_cap', grantedBy: ['crm_sales_user'] },
      ],
    }));
    renderTab(REP);
    const list = await screen.findByTestId('position-what-capabilities');
    expect(list).toHaveTextContent(ZH['what.capabilities']);
    const rows = within(list).getAllByTestId('position-what-capability');
    expect(rows.map((r) => r.getAttribute('data-capability'))).toEqual(['unlisted_cap', 'approve_discount']);
    expect(rows[1]).toHaveTextContent('· 审批折扣 （来自 CRM 销售用户、成员 — 标准访问（全体成员））');
    // A capability the catalog does not list is named by its name.
    expect(rows[0]).toHaveTextContent('unlisted_cap');
  });

  it('no capability says so; the platform administrator shows no list', async () => {
    held.describe.mockResolvedValue(answer());
    renderTab(REP);
    expect(await screen.findByTestId('position-what-capabilities-none')).toHaveTextContent(ZH['what.capabilitiesNone']);
    cleanup();
    renderTab({ name: 'platform_admin', label: '平台管理员' });
    expect(screen.queryByTestId('position-what-capabilities')).toBeNull();
  });
});

/**
 * objectstack#41608 — a platform capability is named in the console's language
 * (the locale pack's `capability.label`), not by the registry's English label;
 * a capability an app declares keeps its registry label.
 */
describe('[#41608] the capability list names a platform capability from the locale pack', () => {
  const packLabel = (pack: keyof typeof builtInLocales, key: string) =>
    ((builtInLocales[pack] as { capability: { label: Record<string, string> } }).capability.label)[key];
  const served = () =>
    answer({
      capabilities: [
        { name: 'manage_users', grantedBy: ['crm_sales_user'] },
        { name: 'setup.access', grantedBy: ['crm_sales_user'] },
        { name: 'approve_discount', grantedBy: ['crm_sales_user'] },
      ],
    });
  const rowText = async () => {
    const list = await screen.findByTestId('position-what-capabilities');
    return Object.fromEntries(
      within(list).getAllByTestId('position-what-capability').map((r) => [r.getAttribute('data-capability'), r.textContent ?? '']),
    );
  };

  it('in a Chinese console, the zh pack names the platform capabilities', async () => {
    held.describe.mockResolvedValue(served());
    renderTab(REP, true, 'zh');
    const rows = await rowText();
    expect(rows.manage_users).toContain(packLabel('zh-Hans', 'manage_users'));
    expect(rows['setup.access']).toContain(packLabel('zh-Hans', 'setup_access'));
    // An app-declared capability keeps the label its declaration carries.
    expect(rows.approve_discount).toContain('审批折扣');
    expect(Object.values(rows).join(' ')).not.toContain('REGISTRY');
  });

  it('with no locale provider, the English pack text, not the registry label', async () => {
    held.describe.mockResolvedValue(served());
    renderTab(REP);
    const rows = await rowText();
    expect(rows.manage_users).toContain(packLabel('en', 'manage_users'));
    expect(Object.values(rows).join(' ')).not.toContain('REGISTRY');
  });
});

describe('[#41587] 能做什么 names the app that owns each object', () => {
  const PACKAGES = new Map([
    ['com.acme.crm', { id: 'com.acme.crm', name: 'CRM', writable: true }],
    ['com.acme.inventory', { id: 'com.acme.inventory', name: '进销存', writable: true }],
  ]);
  const row = (object: string): PositionObjectAccessAnswer['objects'][number] => ({
    ...answer().objects[0],
    object,
    readScope: null,
    writeScope: null,
  });
  const served = () => answer({ objects: [row('inv_product'), row('crm_product'), row('sys_user'), row('crm_account')] });
  const appOf = (table: HTMLElement, object: string) =>
    within(within(table).getByTestId(`position-what-row-${object}`)).queryByTestId('position-what-app')?.textContent ?? null;

  it('two objects with one label are told apart by their apps, and sort by app', async () => {
    held.describe.mockResolvedValue(served());
    renderTab(REP, true, undefined, PACKAGES);
    const table = await screen.findByTestId('position-what-table');
    expect(appOf(table, 'crm_product')).toBe('CRM');
    expect(appOf(table, 'inv_product')).toBe('进销存');
    const order = within(table).getAllByTestId(/^position-what-row-/).map((r) => r.getAttribute('data-testid'));
    expect(order.indexOf('position-what-row-crm_product')).toBeLessThan(order.indexOf('position-what-row-inv_product'));
  });

  it('a platform object says 平台 in zh-CN and Platform in en; an object with no package draws no app line', async () => {
    held.describe.mockResolvedValue(served());
    renderTab(REP, true, undefined, PACKAGES);
    let table = await screen.findByTestId('position-what-table');
    expect(appOf(table, 'sys_user')).toBe(ZH['source.platform']);
    expect(appOf(table, 'crm_account')).toBeNull();
    cleanup();

    held.locale = 'en-US';
    renderTab(REP, true, undefined, PACKAGES);
    table = await screen.findByTestId('position-what-table');
    expect(appOf(table, 'sys_user')).toBe(positionsCopy('en-US')['source.platform']);
    expect(appOf(table, 'crm_product')).toBe('CRM');
  });

  it('while the package list is unknown, the package id still tells the two apart', async () => {
    held.describe.mockResolvedValue(served());
    renderTab(REP);
    const table = await screen.findByTestId('position-what-table');
    expect(appOf(table, 'crm_product')).toBe('com.acme.crm');
    expect(appOf(table, 'inv_product')).toBe('com.acme.inventory');
  });
});
