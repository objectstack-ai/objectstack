// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41806 (ADR-0168 R8, S30 / S46) — the Disable and Delete
 * confirmations list what the package's access adjustments do when it goes,
 * read from the census door, before the administrator confirms:
 *   (1) S46: disabling a pair names each tightening, counts the widenings,
 *       and arms Disable only once the tightenings are acknowledged;
 *   (2) an object whose default visibility returns to the app's is named with
 *       its direction, under the same acknowledgement;
 *   (3) S30: deleting a pair names every outside reference to the app's sets
 *       by position label, and arms Delete only once acknowledged;
 *   (4) a pair with no access adjustment draws no census block and asks
 *       for no acknowledgement;
 *   (5) a census that cannot be read says so, never "nothing changes";
 *   (6) reading writes nothing;
 *   (7) objectstack#44017 — every name is said as the served lists say it in
 *       the reader's language, not the census's declared label; the zh
 *       dialog says 禁用 throughout; Delete says the adjustments cannot be
 *       restored, with no word on exporting.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
// Pay the first load of the dynamically imported dependencies the dialogs reach
// during collection, not inside a clocked test window.
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';

/** objectstack#44017 — the served lists the census names are said from, per type; a function refuses. */
const served = vi.hoisted(() => ({ lists: {} as Record<string, unknown[] | (() => never)> }));
const metadataStore = vi.hoisted(() => ({
  ensureType: async (type: string) => {
    const list = served.lists[type];
    if (typeof list === 'function') list();
    return (list as unknown[] | undefined) ?? [];
  },
}));
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/react')>()),
  useAdapter: () => null,
  useMetadata: () => metadataStore,
}));

import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { DeletePackageDialog, DisablePackageDialog } from './packageActions';
import { censusNeedsAcknowledgement, describeCensusAdjustment, relabelCensus, type PackageAccessCensus } from './packageAccessCensus';

// The zh catalogue loads on demand; read here so the Chinese wording case reads it.
await loadStudioCatalogue('zh');

const PAIR = 'com.example.crm.custom';
const CENSUS_URL = `/api/v1/security/package-access-census?package=${encodeURIComponent(PAIR)}`;

/** S46: three tightenings and two widenings in the CRM's pair. */
const S46: PackageAccessCensus = {
  package: PAIR,
  kind: 'pair',
  app: 'com.example.crm',
  appLabel: 'CRM',
  adjustments: [
    {
      direction: 'tightening', type: 'permission_extension', name: 'crm_sales_user', label: 'CRM Sales User',
      cell: 'objects.crm_account.allowExport', object: 'crm_account', objectLabel: 'Account', value: false, appValue: true,
    },
    {
      direction: 'tightening', type: 'position_extension', name: 'crm_finance_approver', label: 'Finance Approver',
      cell: 'removeSets.crm_sales_user', set: 'crm_sales_user', setLabel: 'CRM Sales User',
    },
    { direction: 'widening', type: 'position_extension', name: 'crm_sales_rep', label: 'Sales Rep', cell: 'addSets.crm_member', set: 'crm_member' },
    { direction: 'widening', type: 'permission_extension', name: 'crm_member', cell: 'objects.crm_case.allowEdit', value: true, appValue: false },
  ],
  counts: { tightenings: 2, widenings: 2, otherAdjustments: 0, customFields: 2 },
  references: [],
};

const VISIBILITY = {
  direction: 'tightening' as const, type: 'object_extension' as const, name: 'crm_opportunity', label: 'Opportunity',
  cell: 'sharingModel', value: 'private', appValue: 'public_read',
};

const S30_REFERENCES = [
  { via: 'position_extension' as const, position: 'crm_sales_rep', positionLabel: '销售代表', package: 'com.example.crm.custom', set: 'showcase_contributor', setLabel: 'Showcase Contributor' },
  { via: 'position' as const, position: 'position_key_account_manager', positionLabel: '大客户经理', package: 'com.objectstack.organization-customization', set: 'showcase_contributor', setLabel: 'Showcase Contributor' },
];

type Call = { url: string; method: string };
let calls: Call[];
let censusAnswer: { status: number; body: unknown };

function respond(body: unknown, status = 200) {
  const text = JSON.stringify(body);
  return { ok: status >= 200 && status < 300, status, headers: new Headers(), text: async () => text, json: async () => JSON.parse(text) } as unknown as Response;
}

beforeEach(() => {
  served.lists = {};
  calls = [];
  censusAnswer = { status: 200, body: { success: true, data: S46 } };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init: RequestInit = {}) => {
      const method = (init.method ?? 'GET').toUpperCase();
      calls.push({ url: input, method });
      if (input === CENSUS_URL) return respond(censusAnswer.body, censusAnswer.status);
      if (input.startsWith('/api/v1/meta/_drafts')) return respond({ success: true, data: { drafts: [] } });
      if (input.endsWith('/export')) return respond({ success: true, data: { id: PAIR, name: PAIR, version: '0.1.0' } });
      return respond({ success: true, data: {} });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const writes = () => calls.filter((c) => c.method !== 'GET');

function openDisable() {
  const onConfirm = vi.fn();
  render(<DisablePackageDialog packageId={PAIR} displayName="crm-custom" open onOpenChange={() => {}} onConfirm={onConfirm} />);
  return { dialog: screen.getByTestId('pkg-detail-disable-dialog'), onConfirm };
}

function openDelete() {
  const onDelete = vi.fn();
  render(<DeletePackageDialog packageId={PAIR} displayName="crm-custom" open onOpenChange={() => {}} deleting={false} onDelete={onDelete} />);
  return { dialog: screen.getByTestId('pkg-detail-delete-dialog'), onDelete };
}

describe('Disable confirmation — the access adjustments that stop applying (objectstack#41806)', () => {
  it('(1) S46: names each tightening, counts the widenings, and arms Disable only once acknowledged', async () => {
    const { dialog, onConfirm } = openDisable();
    const block = await within(dialog).findByTestId('pkg-census-adjustments');
    expect(block).toHaveTextContent('While it is disabled, every adjustment it makes to this app stops applying');
    const items = within(block).getAllByTestId('pkg-census-tightening');
    expect(items.map((i) => i.textContent)).toEqual([
      'CRM Sales User: Account · export off (app default: allowed)',
      'Position "Finance Approver" leaves out permission set "CRM Sales User"',
    ]);
    expect(within(block).getByTestId('pkg-census-tightenings')).toHaveTextContent('2 tightening(s) stop applying');
    expect(within(block).getByTestId('pkg-census-widenings')).toHaveTextContent('2 widening(s) are taken back.');
    expect(within(block).getByTestId('pkg-census-after')).toHaveTextContent('Enabling the package again restores them all.');
    // Disable references are the uninstall's, not the disable's.
    expect(within(dialog).queryByTestId('pkg-census-references')).toBeNull();

    const confirm = within(dialog).getByTestId('pkg-detail-disable-confirm');
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByTestId('pkg-census-acknowledge'));
    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(writes()).toEqual([]);
  });

  it('(2) an object whose default visibility returns to the app\'s is named with its direction, under the acknowledgement', async () => {
    censusAnswer = {
      status: 200,
      body: { success: true, data: { ...S46, adjustments: [VISIBILITY], counts: { tightenings: 1, widenings: 0, otherAdjustments: 0, customFields: 0 } } },
    };
    const { dialog } = openDisable();
    const item = await within(dialog).findByTestId('pkg-census-visibility-item');
    expect(item).toHaveTextContent('Opportunity: Only the owner can see → app default Everyone can see (wider)');
    expect(within(dialog).queryByTestId('pkg-census-tightenings')).toBeNull();
    expect(within(dialog).getByTestId('pkg-detail-disable-confirm')).toBeDisabled();
  });

  it('(4) a pair with no access adjustment draws no census block and asks for no acknowledgement', async () => {
    censusAnswer = { status: 200, body: { success: true, data: { ...S46, adjustments: [], counts: { tightenings: 0, widenings: 0, otherAdjustments: 0, customFields: 0 } } } };
    const { dialog } = openDisable();
    await waitFor(() => expect(within(dialog).queryByTestId('pkg-census-loading')).toBeNull());
    expect(within(dialog).queryByTestId('pkg-census')).toBeNull();
    expect(within(dialog).queryByTestId('pkg-census-acknowledge')).toBeNull();
    expect(within(dialog).getByTestId('pkg-detail-disable-confirm')).toBeEnabled();
  });

  it('(5) a census that cannot be read says so, rather than nothing', async () => {
    censusAnswer = { status: 503, body: { success: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'no registry' } } };
    const { dialog } = openDisable();
    expect(await within(dialog).findByTestId('pkg-census-failed')).toHaveTextContent(
      'Could not read the access adjustments this package holds',
    );
  });
});

describe('Delete confirmation — the adjustments it removes and the references left behind (objectstack#41806)', () => {
  it('(3) S30: names each outside reference by position label, and arms Delete only once acknowledged', async () => {
    censusAnswer = { status: 200, body: { success: true, data: { ...S46, app: 'com.example.showcase', appLabel: 'Showcase', references: S30_REFERENCES } } };
    const { dialog, onDelete } = openDelete();
    const refs = await within(dialog).findByTestId('pkg-census-references');
    expect(refs).toHaveTextContent('2 other place(s) name a permission set of "Showcase". Once "Showcase" is uninstalled, they grant nothing');
    expect(within(refs).getAllByTestId('pkg-census-reference').map((r) => r.textContent)).toEqual([
      'Position "销售代表" (added permission set "Showcase Contributor")',
      'Position "大客户经理" (permission set "Showcase Contributor")',
    ]);
    expect(within(dialog).getByTestId('pkg-census-holds')).toHaveTextContent(
      '"Showcase" has 4 access adjustment(s), 0 default visibility adjustment(s) and 2 custom field(s) here.',
    );
    expect(within(dialog).getByTestId('pkg-census-after')).toHaveTextContent('Deleted adjustments cannot be restored.');

    fireEvent.click(within(dialog).getByTestId('pkg-detail-delete-mode-structure'));
    fireEvent.change(within(dialog).getByTestId('pkg-detail-delete-name-input'), { target: { value: 'crm-custom' } });
    const confirm = within(dialog).getByTestId('pkg-detail-delete-confirm');
    expect(confirm).toBeDisabled();
    fireEvent.click(within(dialog).getByTestId('pkg-census-acknowledge'));
    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.click(confirm);
    expect(onDelete).toHaveBeenCalledWith('structure');
    expect(writes()).toEqual([]);
  });
});

describe('the census readers', () => {
  it('acknowledgement is asked for tightenings and default visibility only, never while loading or failed', () => {
    expect(censusNeedsAcknowledgement({ status: 'loading' })).toBe(false);
    expect(censusNeedsAcknowledgement({ status: 'failed' })).toBe(false);
    expect(censusNeedsAcknowledgement({ status: 'ready', census: S46 })).toBe(true);
    const wideningsOnly = { ...S46, adjustments: S46.adjustments.filter((a) => a.direction === 'widening') };
    expect(censusNeedsAcknowledgement({ status: 'ready', census: wideningsOnly })).toBe(false);
    expect(censusNeedsAcknowledgement({ status: 'ready', census: { ...S46, adjustments: [{ ...VISIBILITY, direction: 'widening' }] } })).toBe(true);
  });

  it('words each cell kind in Chinese', () => {
    expect(describeCensusAdjustment(S46.adjustments[0]!, 'zh-CN')).toBe('CRM Sales User：Account · 导出关闭（应用默认：允许）');
    expect(describeCensusAdjustment(S46.adjustments[1]!, 'zh-CN')).toBe('岗位「Finance Approver」不带权限集「CRM Sales User」');
    expect(describeCensusAdjustment(VISIBILITY, 'zh-CN')).toBe('Opportunity：只有负责人能看 → 应用默认 所有人能看（更宽）');
  });
});

/** The served lists, translated for the reader (here: names the census does not declare). */
const SERVED = {
  object: [
    { name: 'crm_account', label: '客户', fields: { region: { name: 'region', label: '区域' } } },
    { name: 'crm_opportunity', label: '商机' },
  ],
  permission: [{ name: 'crm_sales_user', label: 'CRM 销售用户', _packageId: 'com.example.crm' }],
  position: [
    { name: 'crm_finance_approver', label: '财务审批人' },
    { name: 'crm_sales_rep', label: '销售代表' },
  ],
};

describe('[#44017] the names are the served lists\' names, and the zh words agree', () => {
  it('relabelCensus names objects, fields, sets and positions as the served lists do', () => {
    const fieldCell = {
      direction: 'tightening' as const, type: 'permission_extension' as const, name: 'crm_sales_user', label: 'CRM Sales User',
      cell: 'fields.crm_account.region.editable', object: 'crm_account', objectLabel: 'Account', value: false, appValue: true,
    };
    const census = relabelCensus(
      { ...S46, adjustments: [...S46.adjustments, VISIBILITY, fieldCell], references: S30_REFERENCES },
      { objects: SERVED.object, permissions: SERVED.permission, positions: SERVED.position },
    );
    expect(census.adjustments.map((a) => describeCensusAdjustment(a, 'zh-CN'))).toEqual([
      'CRM 销售用户：客户 · 导出关闭（应用默认：允许）',
      '岗位「财务审批人」不带权限集「CRM 销售用户」',
      expect.stringContaining('销售代表'),
      expect.any(String),
      '商机：只有负责人能看 → 应用默认 所有人能看（更宽）',
      expect.stringContaining('CRM 销售用户：客户.区域'),
    ]);
    expect(census.references.map((r) => [r.positionLabel, r.setLabel])).toEqual([
      ['销售代表', 'Showcase Contributor'],
      ['大客户经理', 'Showcase Contributor'],
    ]);
  });

  it('a name the served lists do not hold keeps the census label', () => {
    const census = relabelCensus(S46, {});
    expect(census.adjustments.map((a) => a.label)).toEqual(S46.adjustments.map((a) => a.label));
    expect(census.adjustments[0]!.objectLabel).toBe('Account');
  });

  it('the Disable dialog lists the served names', async () => {
    served.lists = SERVED;
    const { dialog } = openDisable();
    const block = await within(dialog).findByTestId('pkg-census-adjustments');
    expect(within(block).getAllByTestId('pkg-census-tightening').map((i) => i.textContent)).toEqual([
      'CRM 销售用户: 客户 · export off (app default: allowed)',
      'Position "财务审批人" leaves out permission set "CRM 销售用户"',
    ]);
  });

  it('a served list that cannot be read leaves the census labels, and the census still shows', async () => {
    served.lists = {
      ...SERVED,
      position: () => {
        throw new Error('position list refused');
      },
    };
    const { dialog } = openDisable();
    const block = await within(dialog).findByTestId('pkg-census-adjustments');
    expect(within(block).getAllByTestId('pkg-census-tightening').map((i) => i.textContent)).toEqual([
      'CRM 销售用户: 客户 · export off (app default: allowed)',
      'Position "Finance Approver" leaves out permission set "CRM 销售用户"',
    ]);
  });

  it('the zh disable wording says 禁用, as the dialog\'s title and button do; Delete names no export', async () => {
    const { t } = await import('./i18n.js');
    const K = 'engine.packages.detail.census';
    for (const key of ['failedDisable', 'alreadyDisabled', 'alreadyDisabledDelete', 'headlineDisable']) {
      const words = t(`${K}.${key}`, 'zh-CN');
      expect(words, key).toContain('禁用');
      expect(words, key).not.toContain('停用');
    }
    expect(t('engine.packages.detail.disable', 'zh-CN')).toBe('禁用');
    expect(t(`${K}.afterDelete`, 'zh-CN')).toBe('删除后，这些调整无法恢复。');
    expect(t(`${K}.afterDelete`, 'zh-CN')).not.toContain('导出');
  });
});
