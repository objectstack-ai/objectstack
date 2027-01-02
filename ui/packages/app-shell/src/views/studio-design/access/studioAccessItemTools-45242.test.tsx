// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#45242 — the item tools on the Access pages of a permission set
 * and a position. The writes are spies and the item tools' panels a stand-in;
 * the pages, their address and their buffer are real.
 *  1. References, History and Source are tabs of both pages, by address.
 *     Source edits the page's one buffer, so it is saved as a draft.
 *  2. A rollback's question says it takes effect now, and that it drops an
 *     unsaved edit, which it does.
 *  3. ‹ › walks the list in the list's order.
 *  4. The draft line opens the review, and so does a `?review=1` link, under
 *     StrictMode too; a draft the assistant left is said to be one.
 *  5. A set: Explain access; "New similar" on a read-only package only, the
 *     copy opening on this same page; the shortcuts and the object filter
 *     write into the draft; the rules as expressions and a field's row
 *     condition, which hold the save while unfinished.
 *     A rule Source wrote is held the same way.
 *  6. A position: Delete asks, saying it takes effect now, and takes the
 *     pending draft with it.
 *  7. A caller who may not write: every tool that reads, nothing that writes.
 */

import '@testing-library/jest-dom/vitest';
import '@objectstack/spec/security';
// The closure hook loads this lazily; pay that load during collection (check:test-source-alias).
import '@objectstack/lint';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@objectstack/metadata-core';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { ItemToolTabPanelProps } from '../../item-tools/ItemToolTabs.js';
import type { SetDefinition } from '../../setup/permission-sets/permissionSetsModel.js';
import type { PermissionSetCloned } from '../../metadata-admin/permission-set-clone.js';
import type { StudioAccessSetsData } from './useStudioAccessSets.js';
import { permissionSetsCopy } from '../../setup/permission-sets/permissionSetsCopy.js';
import { studioAccessCopy } from './studioAccessCopy.js';

vi.mock('../../metadata-admin/i18n.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'zh-CN',
}));
const served = vi.hoisted(() => ({
  object: [
    {
      name: 'crm_account',
      label: '客户',
      _packageId: 'com.acme.crm',
      sharingModel: 'public_read',
      fields: { name: { type: 'text', label: '名称' }, phone: { type: 'text', label: '电话' } },
    },
    { name: 'crm_contact', label: '联系人', _packageId: 'com.acme.crm' },
    { name: 'hr_leave', label: '请假', _packageId: 'com.acme.hr' },
  ],
  none: [] as unknown[],
}));
vi.mock('../../../providers/MetadataProvider.js', () => ({
  useMetadataType: (type: string) => ({ items: type === 'object' ? served.object : served.none, loading: false, error: null }),
}));
const client = vi.hoisted(() => {
  const c = {
    list: vi.fn(async () => [] as unknown[]),
    get: vi.fn(async () => ({ fields: { name: {}, phone: {} } })),
    withPreviewDrafts: () => c,
  };
  return c;
});
vi.mock('../../metadata-admin/useMetadata.js', () => ({ useMetadataClient: () => client }));
vi.mock('../../metadata-admin/inspectors/objectPickerClosure.js', () => ({ usePackageObjectClosure: () => null }));
const toasts = vi.hoisted(() => ({ success: vi.fn(), message: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast: toasts }));
vi.mock('../../../services/suggestedBindingsApi.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listSuggestedBindings: async () => [],
}));
const caller = vi.hoisted(() => ({ canAuthor: true, trail: true }));
vi.mock('../../../hooks/useCanAuthorMetadata.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCanAuthorMetadata: () => caller.canAuthor,
  useCanReadAuthoringTrail: () => caller.trail,
}));

const panel = vi.hoisted(() => ({ props: null as unknown }));
vi.mock('../../item-tools/ItemToolTabs.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ItemToolTabPanel: (props: unknown) => {
    panel.props = props;
    return <div data-testid="tool-panel" data-tab={(props as { tab: string }).tab} />;
  },
}));
const toolPanel = () => panel.props as ItemToolTabPanelProps;

const cloneDialog = vi.hoisted(() => ({ props: null as unknown }));
vi.mock('../../metadata-admin/PermissionSetCloneDialog.js', () => ({
  PermissionSetCloneDialog: (props: unknown) => {
    cloneDialog.props = props;
    return <div data-testid="clone-dialog" />;
  },
}));
vi.mock('../../metadata-admin/AccessExplainPanel.js', () => ({
  AccessExplainPanel: ({ open, packageId }: { open: boolean; packageId: string }) =>
    open ? <div data-testid="explain-panel">{packageId}</div> : null,
}));

const writes = vi.hoisted(() => ({
  readSetForDraft: vi.fn(),
  saveSetDraft: vi.fn(),
  discardSetDraft: vi.fn(),
  deleteAccessItem: vi.fn(),
}));
vi.mock('./studioAccessWrites.js', () => writes);
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => null,
}));

import { ObjectPermissionsTab } from '../../setup/permission-sets/PermissionSetEditorTabs.js';
import { StudioAccessPositionPage } from './StudioAccessPositionPage.js';
import { StudioAccessSetPage } from './StudioAccessSetPage.js';
// Dynamic imports the source under test reaches: their first load is paid here, at
// collection, never inside a case's clock (`check:test-source-alias`).
import '@object-ui/plugin-editor';
import '@objectstack/formula';
import '@objectstack/formula/formula-return';
import '@objectstack/spec/kernel';

const ZH = studioAccessCopy('zh-CN');
const PKG = 'com.acme.crm';
const REP = { name: 'crm_rep', label: '销售代表权限', objects: { crm_account: { allowRead: true } } };
const LEAD = { name: 'crm_lead', label: '销售主管', permissionSets: ['crm_rep'] };
const row = (name: string, label: string) => ({ name, body: { name, label }, draft: false, published: true });

function data(): StudioAccessSetsData {
  return {
    loading: false,
    error: null,
    positionsError: null,
    sets: [{ ...row('crm_rep', '销售代表权限'), body: REP }, row('crm_boss', '主管权限'), row('crm_audit', '审计权限')],
    positions: [{ ...row('crm_lead', '销售主管'), body: LEAD }, row('crm_clerk', '文员')],
    capabilities: [],
    declaredCapabilities: [],
    refresh: vi.fn(async () => {}),
  };
}

type Page = 'set' | 'position';
const HOME: Record<Page, string> = {
  set: `/studio/${PKG}/access-sets?set=crm_rep`,
  position: `/studio/${PKG}/access-positions?position=crm_lead`,
};
function Address() {
  const { pathname, search } = useLocation();
  return <output data-testid="address">{`${pathname}${search}`}</output>;
}
const address = () => screen.getByTestId('address').textContent ?? '';
type SetPageProps = React.ComponentProps<typeof StudioAccessSetPage>;
function treeOf(page: Page, query: string, props: Partial<SetPageProps>) {
  const shared = { packageId: PKG, data: data(), readOnlyReason: null, customized: false, ...props };
  return (
    <MemoryRouter initialEntries={[`${HOME[page]}${query}`]}>
      <Address />
      <Routes>
        <Route
          path="/studio/:packageId/:tab"
          element={
            page === 'set' ? <StudioAccessSetPage name="crm_rep" {...shared} /> : <StudioAccessPositionPage name="crm_lead" {...shared} />
          }
        />
      </Routes>
    </MemoryRouter>
  );
}
function open(page: Page, query = '', props: Partial<SetPageProps> = {}, strict = false) {
  const tree = treeOf(page, query, props);
  return render(strict ? <React.StrictMode>{tree}</React.StrictMode> : tree);
}
const bodyOf: Record<Page, Record<string, unknown>> = { set: REP, position: LEAD };
const read = (page: Page, over: Record<string, unknown> = {}) => ({
  kind: 'read',
  body: bodyOf[page],
  pin: { ifNoneMatch: '*' },
  fromDraft: false,
  changes: null,
  published: bodyOf[page],
  removable: true,
  ...over,
});
/** The body of the one draft save made. */
const savedBody = async (): Promise<SetDefinition> => {
  await waitFor(() => expect(writes.saveSetDraft).toHaveBeenCalledTimes(1));
  return (writes.saveSetDraft.mock.calls[0] as [unknown, { body: SetDefinition }])[1].body;
};

beforeEach(() => {
  caller.canAuthor = true;
  caller.trail = true;
  panel.props = null;
  cloneDialog.props = null;
  writes.readSetForDraft.mockImplementation(async (_client: unknown, _name: string, _pkg: string, type = 'permission') =>
    read(type === 'position' ? 'position' : 'set'),
  );
  writes.saveSetDraft.mockImplementation(async (_client: unknown, target: { body: unknown }) => ({ kind: 'saved', pin: { ifMatch: 'v2' }, body: target.body }));
  writes.deleteAccessItem.mockResolvedValue({ kind: 'saved', pin: null });
  writes.discardSetDraft.mockResolvedValue({ kind: 'saved', pin: null });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const PAGES: readonly Page[] = ['set', 'position'];

describe.each(PAGES)('[objectstack#45242] the item tools on the %s page', (page) => {
  const tabId = (tab: string) => `studio-access-${page}-tab-${tab}`;
  const type = page === 'set' ? 'permission' : 'position';

  it('offers References, History and Source by address', async () => {
    open(page);
    await screen.findByTestId(tabId('references'));
    for (const tab of ['references', 'history', 'source']) {
      expect(screen.getByTestId(tabId(tab))).toHaveAttribute('href', `${HOME[page]}&tab=${tab}`);
    }
    expect(screen.queryByTestId('tool-panel')).toBeNull();
    fireEvent.click(screen.getByTestId(tabId('references')));
    await waitFor(() => expect(screen.getByTestId('tool-panel')).toHaveAttribute('data-tab', 'references'));
    expect(screen.getByTestId(tabId('references'))).toHaveAttribute('aria-current', 'page');
    expect(toolPanel()).toMatchObject({ type, packageId: PKG });
  });

  it('offers no History to a caller the trail doors refuse', async () => {
    caller.trail = false;
    open(page);
    expect(await screen.findByTestId(tabId('source'))).toBeInTheDocument();
    expect(screen.queryByTestId(tabId('history'))).toBeNull();
  });

  it('saves what Source changed as a draft', async () => {
    open(page, '&tab=source');
    await screen.findByTestId('tool-panel');
    React.act(() => toolPanel().source?.onChange?.({ ...bodyOf[page], description: '改过' }));
    fireEvent.click(await screen.findByTestId(`studio-access-${page}-save`));
    expect(await savedBody()).toMatchObject({ description: '改过' });
  });

  it('says a rollback takes effect now, and reads the item again once it landed', async () => {
    open(page, '&tab=history');
    await screen.findByTestId('tool-panel');
    expect(toolPanel().rollbackConfirm?.(3)).toBe('恢复后立即生效，不等发布：版本 3 会替换已发布的版本。');
    const reads = writes.readSetForDraft.mock.calls.length;
    await React.act(async () => toolPanel().onRolledBack?.());
    await waitFor(() => expect(writes.readSetForDraft.mock.calls.length).toBeGreaterThan(reads));
  });

  it('drops an unsaved edit with the rollback, so the next save writes nothing it removed', async () => {
    open(page, '&tab=history');
    await screen.findByTestId('tool-panel');
    React.act(() => toolPanel().source?.onChange?.({ ...bodyOf[page], description: '回滚前' }));
    await screen.findByTestId(`studio-access-${page}-save`);
    expect(toolPanel().rollbackConfirm?.(3)).toBe(
      '恢复后立即生效，不等发布：版本 3 会替换已发布的版本。这个页面上未保存的改动会丢弃。',
    );
    const rolledBack = { ...bodyOf[page], label: '恢复后的名称' };
    writes.readSetForDraft.mockResolvedValue(read(page, { body: rolledBack }));
    await React.act(async () => toolPanel().onRolledBack?.());
    await waitFor(() => expect(toolPanel().source?.value).toEqual(rolledBack));
    expect(screen.queryByTestId(`studio-access-${page}-save`)).toBeNull();
    React.act(() => toolPanel().source?.onChange?.({ ...toolPanel().source?.value, icon: 'key' }));
    fireEvent.click(await screen.findByTestId(`studio-access-${page}-save`));
    expect(await savedBody()).toEqual({ ...rolledBack, icon: 'key' });
  });

  it('walks the list in its order', async () => {
    open(page);
    const pager = await screen.findByTestId('studio-access-pager');
    expect(pager).toHaveTextContent(page === 'set' ? /\/ 3/ : /\/ 2/);
    const forward = within(pager).getByTestId('studio-access-next');
    const step = forward.hasAttribute('disabled') ? within(pager).getByTestId('studio-access-previous') : forward;
    fireEvent.click(step);
    expect(address()).not.toBe(HOME[page]);
    expect(address().startsWith(HOME[page].slice(0, HOME[page].indexOf('=') + 1))).toBe(true);
  });

  it('opens the draft review from the draft line, over what the server holds', async () => {
    writes.readSetForDraft.mockResolvedValue(read(page, { fromDraft: true, body: { ...bodyOf[page], label: '新名称' } }));
    open(page);
    fireEvent.click(await screen.findByTestId('studio-access-review-draft'));
    await waitFor(() => expect(screen.getByRole('dialog')).toHaveTextContent('新名称'));
    expect(screen.getByRole('dialog')).toHaveTextContent(String(bodyOf[page].label));
  });

  it.each([false, true])('opens the draft review on a `?review=1` link (StrictMode: %s)', async (strict) => {
    writes.readSetForDraft.mockResolvedValue(read(page, { fromDraft: true, body: { ...bodyOf[page], label: '新名称' } }));
    open(page, '&review=1', {}, strict);
    await waitFor(() => expect(screen.getByRole('dialog')).toHaveTextContent('新名称'));
    await waitFor(() => expect(address()).toBe(HOME[page]));
  });

  it('CONTROL — a `?review=1` link with no draft pending opens nothing and leaves the address', async () => {
    open(page, '&review=1');
    await waitFor(() => expect(address()).toBe(HOME[page]));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says a draft the assistant left is one', async () => {
    writes.readSetForDraft.mockResolvedValue(
      read(page, { fromDraft: true, changes: [{ path: ['label'], at: '2026-12-01T00:00:00Z', by: 'copilot' }] }),
    );
    open(page);
    const line = await screen.findByTestId(`studio-access-${page}-draft-line`);
    expect(line).toHaveTextContent(ZH['draft.aiLine']);
  });

  it('a caller who may not write reads every tool and is offered no write', async () => {
    writes.readSetForDraft.mockResolvedValue(read(page, { fromDraft: true }));
    open(page, '&tab=source', { readOnlyReason: 'viewer' });
    await screen.findByTestId('tool-panel');
    expect(toolPanel().source).toMatchObject({ value: bodyOf[page], onChange: undefined });
    expect(toolPanel().onRolledBack).toBeUndefined();
    expect(screen.getByTestId('studio-access-review-draft')).toBeInTheDocument();
    for (const id of [`${page}-save`, `${page}-discard-draft`, 'position-delete']) {
      expect(screen.queryByTestId(`studio-access-${id}`)).toBeNull();
    }
  });
});

describe('[objectstack#45242] the set page', () => {
  const openMenu = async () => userEvent.click(await screen.findByTestId('studio-access-more'));

  it('explains access from the ⋯ menu, and offers no copy on a package that can be edited', async () => {
    open('set');
    await openMenu();
    expect(screen.queryByTestId('studio-access-new-similar')).toBeNull();
    await userEvent.click(await screen.findByTestId('studio-access-explain'));
    await waitFor(() => expect(screen.getByTestId('explain-panel')).toHaveTextContent(PKG));
  });

  it('copies a set of a read-only package, and opens the copy on this page where it landed', async () => {
    open('set', '', { readOnlyReason: 'installed' });
    await openMenu();
    await userEvent.click(await screen.findByTestId('studio-access-new-similar'));
    await screen.findByTestId('clone-dialog');
    const dialog = cloneDialog.props as { source: string; onCloned: (copy: PermissionSetCloned) => void };
    expect(dialog.source).toBe('crm_rep');
    React.act(() => dialog.onCloned({ name: 'crm_rep_copy', package: 'com.acme.crm.custom', notice: '' } as PermissionSetCloned));
    expect(address()).toBe('/studio/com.acme.crm.custom/access-sets?set=crm_rep_copy');
  });

  it('says why the copy is not offered to a caller who may not author', async () => {
    caller.canAuthor = false;
    open('set', '', { readOnlyReason: 'installed' });
    await openMenu();
    await waitFor(() => expect(screen.getByTestId('studio-access-new-similar')).toHaveAttribute('aria-disabled', 'true'));
    expect(screen.getByTestId('studio-access-new-similar-reason')).not.toBeEmptyDOMElement();
  });

  it('writes a row shortcut into the draft, and Discard undoes it', async () => {
    open('set');
    await userEvent.click(await screen.findByTestId('permission-set-object-bulk'));
    await userEvent.click(await screen.findByTestId('permission-set-object-bulk-crud'));
    fireEvent.click(await screen.findByTestId('studio-access-set-discard'));
    expect(screen.queryByTestId('studio-access-set-save-bar')).toBeNull();
    await userEvent.click(screen.getByTestId('permission-set-object-bulk'));
    await userEvent.click(await screen.findByTestId('permission-set-object-bulk-crud'));
    fireEvent.click(await screen.findByTestId('studio-access-set-save'));
    expect((await savedBody()).objects?.crm_account).toEqual({ allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true });
  });

  it('writes a field shortcut into the draft', async () => {
    open('set');
    fireEvent.click(await screen.findByTestId('permission-set-fields-toggle'));
    fireEvent.click(await screen.findByTestId('permission-set-field-bulk-writable'));
    fireEvent.click(await screen.findByTestId('studio-access-set-save'));
    expect((await savedBody()).fields).toEqual({
      'crm_account.name': { readable: true, editable: true },
      'crm_account.phone': { readable: true, editable: true },
    });
  });

  it('writes a field’s row condition into the draft, and holds the save while it does not parse', async () => {
    const fields = { 'crm_account.phone': { readable: true, editable: false } };
    writes.readSetForDraft.mockResolvedValue(read('set', { body: { ...REP, fields } }));
    open('set');
    fireEvent.click(await screen.findByTestId('permission-set-fields-toggle'));
    fireEvent.click(await screen.findByTestId('permission-set-field-condition'));
    const editor = within(await screen.findByTestId('studio-access-field-condition')).getByRole('combobox');
    fireEvent.change(editor, { target: { value: 'name == ' } });
    expect(await screen.findByTestId('studio-access-set-save-held')).toBeInTheDocument();
    expect(screen.getByTestId('studio-access-set-save')).toBeDisabled();
    fireEvent.change(editor, { target: { value: 'name == "a"' } });
    await waitFor(() => expect(screen.getByTestId('studio-access-set-save')).toBeEnabled());
    fireEvent.click(screen.getByTestId('studio-access-set-save'));
    expect((await savedBody()).fields).toEqual({ 'crm_account.phone': { readable: true, editable: false, when: 'name == "a"' } });
  });

  it('names each object’s default sharing, with the way to change it for the package’s own', async () => {
    const objects = { crm_account: { allowRead: true }, hr_leave: { allowRead: true } };
    writes.readSetForDraft.mockResolvedValue(read('set', { body: { ...REP, objects } }));
    open('set');
    const notes = await screen.findAllByTestId('studio-access-object-sharing');
    expect(notes.map((note) => note.textContent)).toEqual(['默认共享：所有人能看', '默认共享：只有负责人能看']);
    expect(notes[0]).toHaveAttribute('href', `/studio/${PKG}/owd?object=crm_account`);
    expect(notes[1]).not.toHaveAttribute('href');
  });

  it('asks before the link to the default sharing drops an unsaved edit', async () => {
    open('set');
    fireEvent.click(await screen.findByTestId('permission-set-flag-allowEdit'));
    await screen.findByTestId('studio-access-set-save-bar');
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    fireEvent.click(screen.getByTestId('studio-access-object-sharing'));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(address()).toBe(HOME.set);
    vi.unstubAllGlobals();
  });

  it('offers an object only a draft holds, says so, and lists its fields', async () => {
    const draft = { name: 'crm_quote', label: '报价', _packageId: PKG, _draft: true, fields: { total: { type: 'number', label: '总额' } } };
    client.list.mockImplementation((async (type: string, options?: { packageId?: string }) =>
      type === 'object' && options?.packageId === PKG ? [served.object[0], draft] : []) as never);
    open('set');
    await waitFor(() => expect(client.list).toHaveBeenCalledWith('object', { packageId: PKG }));
    const user = userEvent.setup();
    await user.click(within(await screen.findByTestId('permission-set-object-add')).getByRole('combobox'));
    const option = await screen.findByRole('option', { name: /报价/ });
    expect(option).toHaveTextContent('未发布');
    expect(screen.getByRole('option', { name: /联系人/ })).not.toHaveTextContent('未发布');
    await user.click(option);
    const added = await waitFor(() => document.querySelector<HTMLElement>('[data-object="crm_quote"]')!);
    expect(added).toHaveTextContent('报价');
    fireEvent.click(within(added).getByTestId('permission-set-fields-toggle'));
    fireEvent.click(await screen.findByText(permissionSetsCopy('zh-CN')['obj.restrictField']));
    fireEvent.change(screen.getByTestId('permission-set-field-pick'), { target: { value: 'total' } });
    fireEvent.click(screen.getByTestId('studio-access-set-save'));
    const body = await savedBody();
    expect(body.objects).toHaveProperty('crm_quote');
    expect(Object.keys(body.fields ?? {})).toContain('crm_quote.total');
  });

  it('reads the object drafts again after a publish that adds no object', async () => {
    const { rerender } = open('set');
    const reads = () => (client.list.mock.calls as unknown[][]).filter(([type]) => type === 'object').length;
    await waitFor(() => expect(reads()).toBeGreaterThan(0));
    const before = reads();
    rerender(treeOf('set', '', { publishNonce: 1 }));
    await waitFor(() => expect(reads()).toBe(before * 2));
  });

  it('filters the objects by label or name', async () => {
    writes.readSetForDraft.mockResolvedValue(
      read('set', { body: { ...REP, objects: { crm_account: { allowRead: true }, crm_contact: { allowRead: true } } } }),
    );
    open('set');
    const filter = await screen.findByTestId('permission-set-object-filter');
    const rows = () => screen.queryAllByTestId('permission-set-object-row').map((r) => r.getAttribute('data-object'));
    expect(rows()).toHaveLength(2);
    fireEvent.change(filter, { target: { value: '客户' } });
    expect(rows()).toEqual(['crm_account']);
    fireEvent.change(filter, { target: { value: 'CONTACT' } });
    expect(rows()).toEqual(['crm_contact']);
    fireEvent.change(filter, { target: { value: 'zzz' } });
    expect(screen.getByTestId('permission-set-object-filter-empty')).toBeInTheDocument();
  });

  it('shows a hand-written rule as an expression, and holds the save while one is unfinished', async () => {
    const rule = { name: 'own_or_named', object: 'crm_account', operation: 'select', using: 'owner_id == current_user.id || name != ""', enabled: true };
    writes.readSetForDraft.mockResolvedValue(read('set', { body: { ...REP, rowLevelSecurity: [rule] } }));
    open('set', '&tab=rules');
    const expressions = await screen.findByTestId('studio-access-rule-expressions');
    expect(expressions).toHaveAttribute('open');
    expect(screen.getByText(ZH['rules.handWritten'])).toBeInTheDocument();
    const named = within(expressions).getByDisplayValue('own_or_named');
    fireEvent.change(named, { target: { value: '' } });
    expect(await screen.findByTestId('studio-access-set-save-held')).toBeInTheDocument();
    expect(screen.getByTestId('studio-access-set-save')).toBeDisabled();
    fireEvent.change(named, { target: { value: 'own_or_filled' } });
    await waitFor(() => expect(screen.getByTestId('studio-access-set-save')).toBeEnabled());
    fireEvent.click(screen.getByTestId('studio-access-set-save'));
    expect((await savedBody()).rowLevelSecurity).toEqual([{ ...rule, name: 'own_or_filled' }]);
  });

  it('holds the save of a rule Source wrote that does not parse', async () => {
    const rule = { name: 'own', object: 'crm_account', operation: 'select', using: 'owner_id == ', enabled: true };
    open('set', '&tab=source');
    await screen.findByTestId('tool-panel');
    React.act(() => toolPanel().source?.onChange?.({ ...REP, rowLevelSecurity: [rule] }));
    expect(await screen.findByTestId('studio-access-set-save-held')).toBeInTheDocument();
    expect(screen.getByTestId('studio-access-set-save')).toBeDisabled();
    React.act(() => toolPanel().source?.onChange?.({ ...REP, rowLevelSecurity: [{ ...rule, using: 'owner_id == current_user.id' }] }));
    await waitFor(() => expect(screen.getByTestId('studio-access-set-save')).toBeEnabled());
  });

  it('holds the save of a row condition Source wrote that does not parse', async () => {
    const withWhen = (when: string) => ({ ...REP, fields: { 'crm_account.phone': { readable: true, editable: false, when } } });
    open('set', '&tab=source');
    await screen.findByTestId('tool-panel');
    React.act(() => toolPanel().source?.onChange?.(withWhen('name == ')));
    // Until it is judged the save waits, so there is no moment to slip through.
    expect(screen.getByTestId('studio-access-set-save')).toBeDisabled();
    expect(await screen.findByTestId('studio-access-set-save-held')).toBeInTheDocument();
    React.act(() => toolPanel().source?.onChange?.(withWhen('name == "a"')));
    await waitFor(() => expect(screen.getByTestId('studio-access-set-save')).toBeEnabled());
    expect(screen.queryByTestId('studio-access-set-save-held')).toBeNull();
  });

  it('holds the save of a rule Source wrote over a field the object does not have', async () => {
    const rule = { name: 'own', object: 'crm_account', operation: 'select', using: "record.phnoe == '1'", enabled: true };
    open('set', '&tab=source');
    await screen.findByTestId('tool-panel');
    React.act(() => toolPanel().source?.onChange?.({ ...REP, rowLevelSecurity: [rule] }));
    expect(await screen.findByTestId('studio-access-set-save-held')).toBeInTheDocument();
  });

  it('takes a rule over the record id, which no object lists as a field', async () => {
    const rule = { name: 'own', object: 'crm_account', operation: 'select', using: 'record.id == current_user.id', enabled: true };
    open('set', '&tab=source');
    await screen.findByTestId('tool-panel');
    React.act(() => toolPanel().source?.onChange?.({ ...REP, rowLevelSecurity: [rule] }));
    await waitFor(() => expect(screen.getByTestId('studio-access-set-save')).toBeEnabled());
    expect(screen.queryByTestId('studio-access-set-save-held')).toBeNull();
  });

  describe('expressions the set was read with, in a spelling the editor refuses', () => {
    const rule = { name: 'own', object: 'crm_account', operation: 'select', using: "name = 'a'", enabled: true };
    const stored = {
      ...REP,
      rowLevelSecurity: [rule],
      fields: { 'crm_account.phone': { readable: true, editable: false, when: "name = 'a'" } },
    };
    const editBeside = async (over: Record<string, unknown>, edit: Record<string, unknown> = {}) => {
      writes.readSetForDraft.mockResolvedValue(read('set', { body: stored, ...over }));
      open('set', '&tab=source');
      await screen.findByTestId('tool-panel');
      React.act(() => toolPanel().source?.onChange?.({ ...stored, description: '改过', ...edit } as never));
    };

    it('hold no other edit', async () => {
      await editBeside({});
      await waitFor(() => expect(screen.getByTestId('studio-access-set-save')).toBeEnabled());
      expect(screen.queryByTestId('studio-access-set-save-held')).toBeNull();
    });

    it('hold none that moves the rule in the list', async () => {
      const added = { ...rule, name: 'first', using: 'record.id == current_user.id' };
      await editBeside({}, { rowLevelSecurity: [added, rule] });
      await waitFor(() => expect(screen.getByTestId('studio-access-set-save')).toBeEnabled());
      expect(screen.queryByTestId('studio-access-set-save-held')).toBeNull();
    });

    it('hold it where the server’s own verdict refuses one', async () => {
      const verdict = { valid: false, errors: [{ path: 'rowLevelSecurity.0.using', message: '不能编译' }] };
      await editBeside({ verdict });
      expect(await screen.findByTestId('studio-access-set-save-held')).toBeInTheDocument();
    });
  });

  it('keeps the edit when Source holds a rule of the wrong shape', async () => {
    open('set', '&tab=source');
    await screen.findByTestId('tool-panel');
    React.act(() => toolPanel().source?.onChange?.({ ...REP, rowLevelSecurity: [null, { name: 'own', using: {} }] } as never));
    expect(await screen.findByTestId('studio-access-set-save-held')).toBeInTheDocument();
    expect(screen.getByTestId('tool-panel')).toBeInTheDocument();
  });
});

it('[objectstack#45242] the object table Setup draws has none of the Studio tools', () => {
  render(
    <ObjectPermissionsTab
      definition={{ ...REP, fields: { 'crm_account.phone': { readable: true, editable: false, when: 'name == "a"' } } }}
      onChange={() => {}}
    />,
  );
  fireEvent.click(screen.getByTestId('permission-set-fields-toggle'));
  expect(screen.getByTestId('permission-set-field-rows')).toBeInTheDocument();
  expect(screen.queryByTestId('studio-access-object-sharing')).toBeNull();
  for (const id of ['object-filter', 'object-bulk', 'field-bulk-writable', 'field-condition']) {
    expect(screen.queryByTestId(`permission-set-${id}`)).toBeNull();
  }
});

describe('[objectstack#45242] deleting a position', () => {
  const ask = async () => {
    await userEvent.click(await screen.findByTestId('studio-access-more'));
    await userEvent.click(await screen.findByTestId('studio-access-position-delete'));
  };

  it('asks first, saying it takes effect now, then goes back to the list', async () => {
    open('position');
    await ask();
    expect(await screen.findByText(ZH['pos.deleteBody'])).toBeInTheDocument();
    expect(ZH['pos.deleteBody']).toContain('立即生效');
    expect(writes.deleteAccessItem).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('position-confirm-ok'));
    await waitFor(() => expect(address()).toBe(`/studio/${PKG}/access-positions`));
    expect(writes.deleteAccessItem).toHaveBeenCalledWith(client, 'crm_lead', PKG, 'position');
  });

  it('promises nothing about who holds the position: the server keeps one that somebody holds', () => {
    for (const locale of ['en', 'zh-CN']) {
      const copy = studioAccessCopy(locale);
      for (const key of ['pos.deleteBody', 'pos.deleteBodyDraft'] as const) {
        expect(copy[key]).toMatch(/is not deleted|不会被删除/);
      }
    }
  });

  it('takes the pending draft with it, after the delete, and says so first', async () => {
    writes.readSetForDraft.mockResolvedValue(read('position', { fromDraft: true }));
    open('position');
    await ask();
    expect(await screen.findByText(ZH['pos.deleteBodyDraft'])).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('position-confirm-ok'));
    await waitFor(() => expect(address()).toBe(`/studio/${PKG}/access-positions`));
    expect(writes.discardSetDraft).toHaveBeenCalledWith(client, 'crm_lead', PKG, 'position');
    expect(writes.deleteAccessItem.mock.invocationCallOrder[0]).toBeLessThan(writes.discardSetDraft.mock.invocationCallOrder[0]);
  });

  it('says so when the draft stayed behind', async () => {
    writes.readSetForDraft.mockResolvedValue(read('position', { fromDraft: true }));
    writes.discardSetDraft.mockResolvedValue({ kind: 'refused', error: new Error('草稿被锁定') });
    open('position');
    await ask();
    fireEvent.click(await screen.findByTestId('position-confirm-ok'));
    await waitFor(() => expect(address()).toBe(`/studio/${PKG}/access-positions`));
    expect(toasts.error).toHaveBeenCalledWith(expect.stringContaining('草稿被锁定'));
  });

  it('stays, with the server’s reason and the draft kept, when the delete is refused', async () => {
    writes.readSetForDraft.mockResolvedValue(read('position', { fromDraft: true }));
    writes.deleteAccessItem.mockResolvedValue({ kind: 'refused', error: new Error('岗位仍被引用') });
    open('position');
    await ask();
    fireEvent.click(await screen.findByTestId('position-confirm-ok'));
    expect(await screen.findByText(/岗位仍被引用/)).toBeInTheDocument();
    expect(address()).toBe(HOME.position);
    expect(writes.discardSetDraft).not.toHaveBeenCalled();
  });

  it('is not offered where the server would not remove it', async () => {
    writes.readSetForDraft.mockResolvedValue(read('position', { removable: false }));
    open('position');
    await screen.findByTestId('studio-access-pager');
    expect(screen.queryByTestId('studio-access-more')).toBeNull();
  });
});
