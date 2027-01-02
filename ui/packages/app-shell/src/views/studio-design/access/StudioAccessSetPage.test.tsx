// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41283 — Studio → Access → one permission set, rendered over a
 * stubbed package (the reads and the draft writes are spies):
 *  1. The page: label, system name, six tabs at `?tab=`, the usage count of
 *     the package's own positions.
 *  2. An edit saves as the set's DRAFT with the pin the page read; a write
 *     another author made first is not written over: the page says so and
 *     reads the set again.
 *  3. 「建议给全体成员」: refused while the set holds a bit the `everyone`
 *     anchor forbids; an edit adding one to a suggested set turns it off.
 *  4. A pending draft says so and offers 放弃草稿.
 *  5. Read-only (installed): the same page, no write control, one line.
 */

import '@testing-library/jest-dom/vitest';
import '@objectstack/spec/security';
// The closure hook loads this lazily; pay that load during collection (check:test-source-alias).
import '@objectstack/lint';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@objectstack/metadata-core';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { AskClash } from '../../metadata-admin/liveMerge.js';
import type { StudioAccessSetsData } from './useStudioAccessSets.js';
import { studioAccessCopy } from './studioAccessCopy.js';

vi.mock('../../metadata-admin/i18n.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'zh-CN',
}));
const served = vi.hoisted(() => ({
  // Served order is deliberately not the grouped order (objectstack#42691).
  object: [
    { name: 'sys_user', label: '用户', _packageId: 'com.objectstack.identity', isSystem: true },
    { name: 'hr_leave', label: '请假', _packageId: 'com.acme.hr' },
    { name: 'loose_note', label: '便签' },
    { name: 'crm_contact', label: '联系人', _packageId: 'com.acme.crm' },
    { name: 'fin_invoice', label: '发票', _packageId: 'com.acme.fin' },
    { name: 'overlay_memo', label: '备忘', _packageId: 'sys_metadata' },
    { name: 'crm_account', label: '客户', _packageId: 'com.acme.crm' },
  ],
  app: [
    { name: 'crm', label: '客户管理', _packageId: 'com.acme.crm' },
    { name: 'hr', label: '人事', _packageId: 'com.acme.hr' },
  ],
  none: [] as unknown[],
}));
vi.mock('../../../providers/MetadataProvider.js', () => ({
  useMetadataType: (type: string) => ({
    items: type === 'object' ? served.object : type === 'app' ? served.app : served.none,
    loading: false,
    error: null,
    positionsError: null,
  }),
}));
const client = vi.hoisted(() => ({}));
vi.mock('../../metadata-admin/useMetadata.js', () => ({ useMetadataClient: () => client }));
// The closure of com.acme.crm, which depends on com.acme.hr, answered the way the publish gate's rule
// answers it: own and dependency objects, objects with no package (or the overlay marker), system objects.
const closureOf = vi.hoisted(() => ({
  on: true,
  admittedNames: (objects: ReadonlyArray<{ name: string; isSystem: boolean; packageId?: string }>) =>
    new Set(
      objects
        .filter(
          (o) =>
            !o.packageId ||
            o.packageId === 'sys_metadata' ||
            ['com.acme.crm', 'com.acme.hr'].includes(o.packageId) ||
            o.isSystem ||
            o.name.startsWith('sys_'),
        )
        .map((o) => o.name),
    ),
}));
vi.mock('../../metadata-admin/inspectors/objectPickerClosure.js', () => ({
  usePackageObjectClosure: () => (closureOf.on ? { admittedNames: closureOf.admittedNames } : null),
}));
vi.mock('../../../chrome/unsavedEdits.js', () => ({ registerUnsavedEdits: () => () => {} }));
const toasts = vi.hoisted(() => ({ success: vi.fn(), message: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ toast: toasts }));
vi.mock('../../../services/suggestedBindingsApi.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listSuggestedBindings: async () => [],
}));

const writes = vi.hoisted(() => ({
  readSetForDraft: vi.fn(),
  saveSetDraft: vi.fn(),
  discardSetDraft: vi.fn(),
}));
vi.mock('./studioAccessWrites.js', () => writes);

import { StudioAccessSetPage } from './StudioAccessSetPage.js';
// Dynamic imports the source under test reaches: their first load is paid here, at
// collection, never inside a case's clock (`check:test-source-alias`).
import '@object-ui/plugin-editor';
import '@objectstack/formula';
import '@objectstack/formula/formula-return';
import '@objectstack/spec/kernel';

const PKG = 'com.acme.crm';
const REP = {
  name: 'crm_rep',
  label: '销售代表权限',
  description: '读写客户',
  objects: { crm_account: { allowRead: true, allowEdit: true } },
};

function data(over: Partial<StudioAccessSetsData> = {}): StudioAccessSetsData {
  return {
    loading: false,
    error: null,
    positionsError: null,
    sets: [{ name: 'crm_rep', body: REP, draft: false, published: true }],
    positions: [
      { name: 'crm_sales', body: { label: '销售', permissionSets: ['crm_rep'] }, draft: false, published: true },
      { name: 'crm_ops', body: { label: '运营', permissionSets: ['other'] }, draft: false, published: true },
    ],
    capabilities: [],
    declaredCapabilities: [],
    refresh: vi.fn(async () => {}),
    ...over,
  };
}

function renderPage(props: Partial<React.ComponentProps<typeof StudioAccessSetPage>> = {}, path = `/studio/${PKG}/access-sets?set=crm_rep`) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/studio/:packageId/:tab"
          element={
            <StudioAccessSetPage packageId={PKG} name="crm_rep" data={data()} readOnlyReason={null} customized={false} {...props} />
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  writes.readSetForDraft.mockResolvedValue({ kind: 'read', body: REP, pin: { ifNoneMatch: '*' }, fromDraft: false });
  writes.saveSetDraft.mockImplementation(async (_client: unknown, target: { body: unknown }) => ({ kind: 'saved', pin: { ifMatch: 'v2' }, body: target.body }));
  writes.discardSetDraft.mockResolvedValue({ kind: 'saved', pin: null });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  closureOf.on = true;
});

describe('the set page', () => {
  it('shows the set, its tabs and the package positions using it', async () => {
    renderPage();
    expect(await screen.findByTestId('studio-access-set-title')).toHaveTextContent('销售代表权限');
    expect(screen.getByText('crm_rep')).toBeInTheDocument();
    expect(screen.getByTestId('studio-access-set-tab-usage')).toHaveTextContent('1');
    expect(screen.getByTestId('studio-access-set-tab-admin').getAttribute('href')).toBe(
      `/studio/${PKG}/access-sets?set=crm_rep&tab=admin`,
    );
  });

  it('[#42658] still offers every record scope: Studio saves a draft, which the server only warns on', async () => {
    renderPage({}, `/studio/${PKG}/access-sets?set=crm_rep&tab=objects`);
    const select = (await screen.findByTestId('permission-set-read-scope')) as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(['', 'own', 'own_and_reports', 'unit', 'unit_and_below', 'company', 'org']);
  });

  it('lists the using positions on 使用情况', async () => {
    renderPage({}, `/studio/${PKG}/access-sets?set=crm_rep&tab=usage`);
    const usage = await screen.findByTestId('studio-access-set-usage');
    expect(usage).toHaveTextContent('销售');
    expect(usage).not.toHaveTextContent('运营');
  });

  it('saves an edit as a draft with the pin it read', async () => {
    renderPage();
    fireEvent.click(await screen.findByTestId('studio-access-suggest-switch'));
    fireEvent.click(await screen.findByTestId('studio-access-set-save'));
    await waitFor(() => expect(writes.saveSetDraft).toHaveBeenCalled());
    const [, target] = writes.saveSetDraft.mock.calls[0] as [unknown, { body: Record<string, unknown>; pin: unknown; packageId: string }];
    expect(target.packageId).toBe(PKG);
    expect(target.body.isDefault).toBe(true);
    expect(target.pin).toEqual({ ifNoneMatch: '*' });
  });

  it('puts what went live since into the draft: asks on the page about what both changed, and says what came in (ADR-0171 D5)', async () => {
    const live = { body: REP, pin: { ifMatch: 'p1' } };
    const objects = { ...REP.objects, crm_lead: { allowRead: true } };
    writes.readSetForDraft.mockResolvedValue({ kind: 'read', body: REP, pin: { ifNoneMatch: '*' }, fromDraft: false, live });
    writes.saveSetDraft.mockImplementation(async (_client: unknown, target: { body: Record<string, unknown>; live: unknown; askClash: AskClash }) => {
      expect(target.live).toBe(live);
      const theirs = { ...target.body, isDefault: false, objects };
      const answer = await target.askClash({ type: 'permission', name: 'crm_rep', ours: { ...target.body, objects }, theirs });
      return answer === 'cancel' ? { kind: 'undecided' } : { kind: 'saved', pin: null, body: { ...target.body, objects } };
    });
    renderPage();
    fireEvent.click(await screen.findByTestId('studio-access-suggest-switch'));
    fireEvent.click(await screen.findByTestId('studio-access-set-save'));
    fireEvent.click(await screen.findByTestId('live-clash-cancel'));
    await waitFor(() => expect(screen.getByTestId('studio-access-set-save')).toBeEnabled());
    expect(screen.getByTestId('studio-access-suggest-switch')).toBeChecked();
    expect(writes.readSetForDraft).toHaveBeenCalledTimes(1);
    expect([toasts.success, toasts.info].map((fn) => fn.mock.calls.length)).toEqual([0, 0]);

    fireEvent.click(screen.getByTestId('studio-access-set-save'));
    fireEvent.click(await screen.findByTestId('live-clash-ours'));
    await waitFor(() => expect(writes.readSetForDraft).toHaveBeenCalledTimes(2));
    expect(toasts.info).toHaveBeenCalledExactlyOnceWith(expect.any(String), { description: expect.stringContaining('crm_lead') });
  });

  it('does not write over another author: says so and reads again', async () => {
    writes.saveSetDraft.mockResolvedValue({ kind: 'refused', error: Object.assign(new Error('conflict'), { status: 409, code: 'METADATA_CONFLICT' }) });
    // The order is the test's, not the scheduler's: the re-read notes the sentence on screen the
    // moment it starts, and lands only when the test says so.
    let landReread: (read: unknown) => void = () => {};
    let saidWhenRereadStarted: HTMLElement | null = null;
    writes.readSetForDraft
      .mockResolvedValueOnce({ kind: 'read', body: REP, pin: { ifNoneMatch: '*' }, fromDraft: false })
      .mockImplementationOnce(() => {
        saidWhenRereadStarted = screen.queryByTestId('studio-access-set-save-error');
        return new Promise((resolve) => {
          landReread = resolve;
        });
      });
    renderPage();
    fireEvent.click(await screen.findByTestId('studio-access-suggest-switch'));
    fireEvent.click(await screen.findByTestId('studio-access-set-save'));
    await waitFor(() => expect(writes.readSetForDraft).toHaveBeenCalledTimes(2));
    await act(async () => {});

    // It says so, and the sentence stays on screen while the set is read again.
    const said = saidWhenRereadStarted as HTMLElement | null;
    expect(said).not.toBeNull();
    expect(said).toBeInTheDocument();
    expect(said).toHaveAttribute('role', 'alert');
    expect(screen.getByTestId('studio-access-set-body')).toHaveAttribute('aria-busy', 'true');

    // It reads again: the other author's draft is what the page now holds, and the same sentence still says so.
    await act(async () => {
      landReread({ kind: 'read', body: REP, pin: { ifMatch: 'v9' }, fromDraft: true });
    });
    expect(await screen.findByTestId('studio-access-set-draft-line')).toBeInTheDocument();
    expect(screen.getByTestId('studio-access-set-body')).toHaveAttribute('aria-busy', 'false');
    expect(said).toBeInTheDocument();
    expect(screen.getAllByTestId('studio-access-set-save-error')).toEqual([said]);
    expect(screen.getByTestId('studio-access-suggest-switch')).toHaveAttribute('aria-checked', 'false');

    // Until the author acts: an edit clears it, and the next save carries the pin of the re-read.
    fireEvent.click(screen.getByTestId('studio-access-suggest-switch'));
    expect(screen.queryByTestId('studio-access-set-save-error')).toBeNull();
    fireEvent.click(screen.getByTestId('studio-access-set-save'));
    await waitFor(() => expect(writes.saveSetDraft).toHaveBeenCalledTimes(2));
    const [, again] = writes.saveSetDraft.mock.calls[1] as [unknown, { pin: unknown }];
    expect(again.pin).toEqual({ ifMatch: 'v9' });
  });

  it('refuses the suggestion while the set holds a bit everyone may not hold', async () => {
    const viewAll = { ...REP, objects: { crm_account: { allowRead: true, viewAllRecords: true } } };
    writes.readSetForDraft.mockResolvedValue({ kind: 'read', body: viewAll, pin: null, fromDraft: false });
    renderPage();
    expect(await screen.findByTestId('studio-access-suggest-blocked')).toBeInTheDocument();
    expect(screen.getByTestId('studio-access-suggest-switch')).toBeDisabled();
  });

  it('shows a pending draft and discards it', async () => {
    writes.readSetForDraft.mockResolvedValue({ kind: 'read', body: REP, pin: { ifMatch: 'v1' }, fromDraft: true });
    renderPage();
    expect(await screen.findByTestId('studio-access-set-draft-line')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('studio-access-set-discard-draft'));
    fireEvent.click(await screen.findByTestId('position-confirm-ok'));
    await waitFor(() => expect(writes.discardSetDraft).toHaveBeenCalledWith(expect.anything(), 'crm_rep', PKG));
  });

  it('is read-only on an installed package: no write control, one line', async () => {
    renderPage({ readOnlyReason: 'installed' });
    await screen.findByTestId('studio-access-set-title');
    expect(screen.getByText('已安装的软件包，只读。岗位和权限集在「设置」中按公司调整。')).toBeInTheDocument();
    expect(screen.queryByTestId('studio-access-set-edit')).toBeNull();
    expect(screen.getByTestId('studio-access-suggest-switch')).toBeDisabled();
    expect(screen.queryByRole('button', { name: /添加对象/ })).toBeNull();
  });

  it('says so when the package has no such set', async () => {
    writes.readSetForDraft.mockResolvedValue({ kind: 'missing' });
    renderPage({ data: data({ sets: [] }) });
    expect(await screen.findByTestId('studio-access-set-not-found')).toBeInTheDocument();
  });
});

describe('[objectstack#42691] 「添加对象」 groups the closure, and its hint says what it lists', () => {
  const ZH = studioAccessCopy('zh-CN');
  const openPicker = async () => {
    renderPage({}, `/studio/${PKG}/access-sets?set=crm_rep&tab=objects`);
    fireEvent.click(within(await screen.findByTestId('permission-set-object-add')).getByRole('combobox'));
  };
  /** The API names offered, each option's secondary text (an object with no label is its name alone). */
  const namesIn = (el: ParentNode) =>
    [...el.querySelectorAll('[cmdk-item]')].map((o) => o.querySelector('.font-mono')?.textContent);

  it('lists this package first, then its dependencies, then the platform and other objects; system objects stay pickable', async () => {
    await openPicker();
    expect(screen.getAllByRole('group').map((g) => [g.getAttribute('aria-labelledby') && document.getElementById(g.getAttribute('aria-labelledby') as string)?.textContent, namesIn(g)])).toEqual([
      [ZH['obj.groupPackage'], ['crm_contact']],
      [ZH['obj.groupDependencies'], ['hr_leave']],
      [ZH['obj.groupPlatform'], ['sys_user', 'loose_note', 'overlay_memo']],
    ]);
    // Outside the closure: not offered. Already on the set: not offered again.
    const offered = namesIn(document);
    expect(offered).not.toContain('fin_invoice');
    expect(offered).not.toContain('crm_account');
    fireEvent.click(screen.getByRole('option', { name: /sys_user/ }));
    expect(await screen.findAllByTestId('permission-set-object-row')).toHaveLength(2);
  });

  it('says the hint while the closure narrows the list', async () => {
    renderPage({}, `/studio/${PKG}/access-sets?set=crm_rep&tab=objects`);
    expect(await screen.findByText(ZH['obj.addHint'])).toBeInTheDocument();
  });

  it('CONTROL — no closure (the package list unread): every object, the platform\'s last, no hint about it', async () => {
    closureOf.on = false;
    await openPicker();
    // The hint sits beside the closed picker.
    expect(screen.queryByText(ZH['obj.addHint'])).toBeNull();
    expect(namesIn(document)).toContain('fin_invoice');
    expect(namesIn(document).at(-1)).toBe('sys_user');
  });
});
