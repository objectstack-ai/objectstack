/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The approval request page shows the business record whole (objectstack#34588;
 * maintainer 2026-11-17: 「审批页应该直接显示完整的记录；「动态」在最后」), pinned
 * against the card's acceptance:
 *
 * 1. a request on a record with more than ten fields and a child table shows
 *    every field and the child rows without leaving the page;
 * 2. a field changed after submission is marked "Changed", with its current value;
 * 3. a field the approver may not read appears nowhere;
 *
 * and its layout: the fields in the object's default record page sections, and
 * the right rail in the order progress, attachments, activity.
 *
 * The declared actions bar is doubled: what is under test is the page body.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
// Pay the lazily loaded chains' first load during collection (check:test-source-alias).
import '@objectstack/formula/eval-permissions';
import '@object-ui/plugin-detail';

vi.mock('../DeclaredActionsBar.js', () => ({
  DeclaredActionsBar: () => <div data-testid="declared-actions-probe" />,
}));

/** The approver may read every field but the margin. */
const DENIED = new Set(['purchase_request.internal_margin', 'purchase_line.unit_cost']);
vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  const perms = {
    isLoaded: true,
    can: () => true,
    check: () => ({ allowed: true }),
    checkField: (object: string, field: string) => !DENIED.has(`${object}.${field}`),
    getFieldPermissions: () => ({ readable: true, writable: false }),
  };
  return { ...actual, usePermissions: () => perms };
});

import { AdapterCtx, MetadataCtx, RecordContextProvider } from '@object-ui/react';
import { ApprovalDecisionRenderer } from './ApprovalDecisionPanel';
import { resetApproverDirectoryCache } from '../../hooks/useApproverDirectory';

const PURCHASE_REQUEST = {
  name: 'purchase_request',
  label: 'Purchase Request',
  fieldGroups: [
    { key: 'request', label: 'Request' },
    { key: 'delivery', label: 'Delivery' },
  ],
  fields: {
    name: { type: 'text', label: 'Request No', group: 'request' },
    amount: { type: 'currency', label: 'Amount', group: 'request' },
    vendor: { type: 'text', label: 'Vendor', group: 'request' },
    category: {
      type: 'select',
      label: 'Category',
      group: 'request',
      options: [{ value: 'it', label: 'IT equipment' }, { value: 'office', label: 'Office supplies' }],
    },
    cost_center: { type: 'text', label: 'Cost Center', group: 'request' },
    budget_code: { type: 'text', label: 'Budget Code', group: 'request' },
    requested_on: { type: 'date', label: 'Requested On', group: 'request' },
    internal_margin: { type: 'number', label: 'Internal Margin', group: 'request' },
    ship_to: { type: 'text', label: 'Ship To', group: 'delivery' },
    needed_by: { type: 'date', label: 'Needed By', group: 'delivery' },
    carrier: { type: 'text', label: 'Carrier', group: 'delivery' },
    contact_phone: { type: 'text', label: 'Contact Phone', group: 'delivery' },
    justification: { type: 'textarea', label: 'Justification', group: 'delivery' },
    quote: { type: 'file', label: 'Quote', group: 'delivery' },
    secret_flag: { type: 'text', label: 'Secret Flag', hidden: true },
  },
};

const PURCHASE_LINE = {
  name: 'purchase_line',
  label: 'Purchase Line',
  pluralLabel: 'Purchase Lines',
  fields: {
    request: { type: 'master_detail', reference: 'purchase_request', label: 'Request' },
    item: { type: 'text', label: 'Item' },
    qty: { type: 'number', label: 'Qty' },
    unit_cost: { type: 'number', label: 'Unit Cost' },
    spec_note: { type: 'textarea', label: 'Spec Note' },
  },
};

/** The record as submitted: the request's `payload`. */
const SUBMITTED = {
  id: 'pr_1',
  name: 'PR-002',
  amount: 800,
  vendor: 'Contoso',
  category: 'it',
  cost_center: 'CC-10',
  budget_code: 'B-77',
  requested_on: '2026-11-10',
  internal_margin: 0.42,
  ship_to: 'Building 4',
  needed_by: '2026-12-01',
  carrier: 'DHL',
  contact_phone: '555-0100',
  justification: 'New laptops for the design team',
  quote: 'file_quote_1',
  secret_flag: 'hidden-value-xyz',
};

/** The record as it reads now: the vendor changed after submission. */
const CURRENT = { ...SUBMITTED, vendor: 'Fabrikam', internal_margin: 0.5 };

const LINES = [
  { id: 'l1', request: 'pr_1', item: 'Laptop 14-inch', qty: 4 },
  { id: 'l2', request: 'pr_1', item: 'Docking station', qty: 4 },
];

/** A line as its own read answers it: every field, the ones the table does not list included. */
const LINE_READ: Record<string, Record<string, unknown>> = {
  l1: { ...LINES[0], unit_cost: 1299, spec_note: '32 GB memory, 1 TB disk' },
  l2: { ...LINES[1], unit_cost: 199, spec_note: 'USB-C, dual monitor' },
};

const THREAD = [
  { id: 'a1', request_id: 'areq_1', action: 'submit', actor_id: 'u9', actor_name: 'JIANGUO Zhuang', comment: 'Please approve', created_at: '2026-11-10T09:00:00Z' },
];

const REQUEST = {
  id: 'areq_1',
  process_name: 'flow:purchase_approval',
  object_name: 'purchase_request',
  record_id: 'pr_1',
  status: 'pending',
  submitter_id: 'u9',
  pending_approvers: ['u1'],
  pending_approver_names: { u1: 'Ada Approver' },
  viewer: { can_act: true, is_submitter: false, can_override: false },
  payload: SUBMITTED,
};

function makeAdapter(current: Record<string, unknown> | null) {
  return {
    getObjectSchema: vi.fn(async (name: string) => [PURCHASE_REQUEST, PURCHASE_LINE].find((o) => o.name === name) ?? null),
    findOne: vi.fn(async (object: string, id: string) => {
      if (object === 'purchase_request' && id === 'pr_1' && current) return current;
      if (object === 'purchase_line' && LINE_READ[id]) return LINE_READ[id];
      throw Object.assign(new Error('not found'), { status: 404 });
    }),
    find: vi.fn(async (object: string) => {
      if (object === 'sys_approval_action') return { data: THREAD };
      if (object === 'purchase_line') return { data: LINES, total: LINES.length };
      return { data: [] };
    }),
  };
}

function mount(current: Record<string, unknown> | null = CURRENT, objects: Array<{ name: string }> = [PURCHASE_REQUEST, PURCHASE_LINE]) {
  const adapter = makeAdapter(current);
  const metadata = {
    objects,
    getItem: async (type: string, name: string) =>
      type === 'object' ? (objects.find((o) => o.name === name) ?? null) : null,
  };
  render(
    <MetadataCtx.Provider value={metadata as never}>
      <AdapterCtx.Provider value={adapter as never}>
        <RecordContextProvider objectName="sys_approval_request" recordId={REQUEST.id} data={REQUEST}>
          <ApprovalDecisionRenderer />
        </RecordContextProvider>
      </AdapterCtx.Provider>
    </MetadataCtx.Provider>,
  );
  return { adapter, panel: screen.getByTestId('approval-decision-panel') };
}

const fieldKeys = (root: HTMLElement) =>
  [...root.querySelectorAll('[data-submitted-field]')].map((el) => el.getAttribute('data-submitted-field'));

beforeEach(() => resetApproverDirectoryCache());
afterEach(cleanup);

describe('the request page shows the business record whole (objectstack#34588)', () => {
  it('acceptance 1: every readable field, past the old six, in the default record page\'s sections, and the child rows', async () => {
    const { panel } = mount();
    const record = await within(panel).findByTestId('submitted-record');
    await waitFor(() => expect(record.getAttribute('data-current')).toBe('readable'));
    expect(fieldKeys(record)).toEqual([
      'name', 'amount', 'vendor', 'category', 'cost_center', 'budget_code', 'requested_on',
      'ship_to', 'needed_by', 'carrier', 'contact_phone', 'justification',
    ]);
    // The object's field groups, in declared order, under their labels.
    const sections = [...record.querySelectorAll('[data-submitted-section]')];
    expect(sections.map((s) => s.getAttribute('data-submitted-section'))).toEqual(['group:request', 'group:delivery']);
    expect(sections.map((s) => s.firstElementChild?.textContent)).toEqual(['Request', 'Delivery']);
    // Through the record page's faces: an option by its label, a reference-free text as is.
    expect(record.querySelector('[data-submitted-field="category"]')?.textContent).toContain('IT equipment');
    // The child table's current rows, on this page.
    const children = await within(panel).findByTestId('submitted-child-tables');
    await waitFor(() => expect(children.textContent).toContain('Laptop 14-inch'));
    expect(children.textContent).toContain('Docking station');
  });

  it('acceptance 2: a field changed after submission is marked, with its current value; the rest are not', async () => {
    const { panel } = mount();
    const record = await within(panel).findByTestId('submitted-record');
    await waitFor(() => expect(record.querySelector('[data-submitted-field="vendor"]')?.getAttribute('data-changed')).toBe('true'));
    const vendor = record.querySelector('[data-submitted-field="vendor"]') as HTMLElement;
    expect(vendor.textContent).toContain('Contoso');
    expect(within(vendor).getByTestId('submitted-field-changed').textContent).toBe('Changed');
    expect(vendor.textContent).toContain('Fabrikam');
    expect(record.querySelectorAll('[data-changed="true"]')).toHaveLength(1);
  });

  it('acceptance 3: a field the approver may not read appears nowhere, from either row; a hidden one neither', async () => {
    const { panel } = mount();
    const record = await within(panel).findByTestId('submitted-record');
    await waitFor(() => expect(record.getAttribute('data-current')).toBe('readable'));
    expect(fieldKeys(record)).not.toContain('internal_margin');
    expect(panel.textContent).not.toContain('Internal Margin');
    expect(panel.textContent).not.toContain('0.42');
    expect(panel.textContent).not.toContain('Secret Flag');
    expect(panel.textContent).not.toContain('hidden-value-xyz');
  });

  it('the rail reads progress, attachments, activity, in that order, the activity last; the record sits beside it', async () => {
    const { panel } = mount();
    const rail = within(panel).getByTestId('approval-decision-rail');
    await within(rail).findByTestId('submitted-attachments');
    await waitFor(() => expect(within(rail).getByTestId('approval-decision-activity').textContent).toContain('JIANGUO Zhuang'));
    const order = [...rail.children].map((el) => el.getAttribute('data-testid'));
    expect(order).toEqual(['approval-decision-progress', 'submitted-attachments', 'approval-decision-activity']);
    // The attachment is in the rail, not in the field grid.
    expect(within(rail).getByTestId('submitted-attachments').querySelector('[data-submitted-attachment="quote"]')).toBeTruthy();
    expect(fieldKeys(within(panel).getByTestId('approval-decision-record'))).not.toContain('quote');
    // The decisions sit above both columns.
    const actions = within(panel).getByTestId('declared-actions-probe');
    expect(actions.compareDocumentPosition(rail) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('the child table says its rows are current and offers no way to change them', async () => {
    const { panel } = mount();
    const children = await within(panel).findByTestId('submitted-child-tables');
    const table = children.querySelector('[data-submitted-child="purchase_line"]') as HTMLElement;
    expect(table.querySelector('[data-submitted-child-note]')?.textContent).toContain('Current rows');
    expect(within(table).queryByRole('button', { name: /^new$/i })).toBeNull();
    expect(within(table).queryByRole('button', { name: /^add/i })).toBeNull();
  });

  it("a child table a field group places draws the group's `tableColumns`, ahead of the list's own (objectstack#48062)", async () => {
    const drawsColumns = async (request: Record<string, unknown>, columns: string[]) => {
      const { panel } = mount(CURRENT, [{ ...PURCHASE_REQUEST, ...request }, { ...PURCHASE_LINE, highlightFields: ['item'] } as never]);
      const children = await within(panel).findByTestId('submitted-child-tables');
      await waitFor(() => expect([...children.querySelectorAll('th')].map((th) => th.textContent)).toEqual(columns));
      cleanup();
    };
    const placing = { key: 'lines', label: 'Lines', relatedList: 'purchase_line' };
    const relatedLists = [{ list: 'purchase_line', columns: ['item', 'qty'] }];
    const withGroup = (group: Record<string, unknown>) => [...PURCHASE_REQUEST.fieldGroups, group];

    await drawsColumns({ fieldGroups: withGroup({ ...placing, tableColumns: ['qty', 'item'] }) }, ['Qty', 'Item']);
    await drawsColumns({ fieldGroups: withGroup({ ...placing, tableColumns: ['qty', 'item'] }), relatedLists }, ['Qty', 'Item']);
    // CONTROL: a group that declares none leaves the list its own columns.
    await drawsColumns({ fieldGroups: withGroup(placing), relatedLists }, ['Item', 'Qty']);
  });

  it('the record is read once, by id, with no params: the read the record page sends', async () => {
    const { adapter, panel } = mount();
    await within(panel).findByTestId('submitted-record');
    await waitFor(() => expect(adapter.findOne).toHaveBeenCalled());
    expect(adapter.findOne.mock.calls).toEqual([['purchase_request', 'pr_1']]);
  });

  it('CONTROL: a record the approver cannot read now marks nothing, says so, and draws no child table; the snapshot still shows whole', async () => {
    const { panel } = mount(null);
    const record = await within(panel).findByTestId('submitted-record');
    await waitFor(() => expect(record.getAttribute('data-current')).toBe('unreadable'));
    expect(within(record).getByTestId('submitted-record-current-unreadable')).toBeTruthy();
    expect(record.querySelectorAll('[data-changed="true"]')).toHaveLength(0);
    expect(fieldKeys(record)).toHaveLength(12);
    expect(record.querySelector('[data-submitted-field="vendor"]')?.textContent).toContain('Contoso');
    expect(within(panel).queryByTestId('submitted-child-tables')).toBeNull();
    expect(within(record).queryByTestId('submitted-record-open')).toBeNull();
  });
});

/**
 * The submitted record's field groups read as real sections (objectstack#34707;
 * maintainer 2026-11-17: 「还有审批单显示记录所有字段的时候是不是没有带分组」): each
 * titled section is a heading a level below the card's "As submitted", in the
 * record page's section face; every section stays open, a group declared
 * collapsed included; and two or more titled sections get a strip of links
 * that jump to each heading. Which fields show, their order and the "Changed"
 * marks are unchanged.
 */
describe('the submitted record heads its sections and links to them (objectstack#34707)', () => {
  /** A one-group object: a single titled section. */
  const SINGLE = {
    name: 'expense_claim',
    label: 'Expense Claim',
    fieldGroups: [{ key: 'claim', label: 'Claim', icon: 'receipt' }],
    fields: {
      title: { type: 'text', label: 'Title', group: 'claim' },
      total: { type: 'currency', label: 'Total', group: 'claim' },
    },
  };
  /** The purchase request with its delivery group declared collapsed. */
  const COLLAPSED = {
    ...PURCHASE_REQUEST,
    fieldGroups: [
      { key: 'request', label: 'Request' },
      { key: 'delivery', label: 'Delivery', collapse: 'collapsed' },
    ],
  };

  function mountObject(def: { name: string } & Record<string, unknown>, payload: Record<string, unknown>) {
    const objects = [def, PURCHASE_LINE];
    const adapter = {
      getObjectSchema: vi.fn(async (name: string) => objects.find((o) => o.name === name) ?? null),
      findOne: vi.fn(async (object: string) => {
        if (object === def.name) return payload;
        throw Object.assign(new Error('not found'), { status: 404 });
      }),
      find: vi.fn(async () => ({ data: [] })),
    };
    const metadata = {
      objects,
      getItem: async (type: string, name: string) => (type === 'object' ? (objects.find((o) => o.name === name) ?? null) : null),
    };
    const request = { ...REQUEST, object_name: def.name, record_id: String(payload.id), payload };
    render(
      <MetadataCtx.Provider value={metadata as never}>
        <AdapterCtx.Provider value={adapter as never}>
          <RecordContextProvider objectName="sys_approval_request" recordId={request.id} data={request}>
            <ApprovalDecisionRenderer />
          </RecordContextProvider>
        </AdapterCtx.Provider>
      </MetadataCtx.Provider>,
    );
    return screen.getByTestId('approval-decision-panel');
  }

  const scrollIntoView = vi.fn();
  beforeEach(() => {
    scrollIntoView.mockClear();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, writable: true, value: scrollIntoView });
  });
  afterEach(() => {
    delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });

  it('each titled section is a level-4 heading under the level-3 "As submitted", in the record page\'s foreground face; a field label is not a heading', async () => {
    const { panel } = mount();
    const record = await within(panel).findByTestId('submitted-record');
    await waitFor(() => expect(record.getAttribute('data-current')).toBe('readable'));
    expect(within(record).getByRole('heading', { level: 3 }).textContent).toBe('As submitted');
    const headings = within(record).getAllByRole('heading', { level: 4 });
    expect(headings.map((h) => h.textContent)).toEqual(['Request', 'Delivery']);
    // The record page's section title: semibold, foreground, over a hairline; not the muted field-label grey.
    for (const h of headings) {
      expect(h.className).toContain('font-medium');
      expect(h.className).toContain('text-foreground');
      expect(h.className).not.toContain('text-muted-foreground');
      expect(h.className).not.toContain('truncate');
      expect(h.parentElement?.className).toContain('border-b');
    }
    expect(within(record).queryByRole('heading', { name: 'Vendor' })).toBeNull();
  });

  it('a group declared collapsed is drawn open, with no disclosure to fold it', async () => {
    const panel = mountObject(COLLAPSED, SUBMITTED);
    const record = await within(panel).findByTestId('submitted-record');
    await waitFor(() => expect(record.getAttribute('data-current')).toBe('readable'));
    const delivery = record.querySelector('[data-submitted-section="group:delivery"]') as HTMLElement;
    expect(within(delivery).getByRole('heading', { level: 4 }).textContent).toBe('Delivery');
    expect(fieldKeys(delivery)).toEqual(['ship_to', 'needed_by', 'carrier', 'contact_phone', 'justification']);
    expect(record.querySelector('[aria-expanded]')).toBeNull();
  });

  it('two or more titled sections get section links, in page order and named by the card heading; a click scrolls to that section\'s heading', async () => {
    const { panel } = mount();
    const record = await within(panel).findByTestId('submitted-record');
    const nav = within(record).getByRole('navigation', { name: 'As submitted' });
    const links = within(nav).getAllByRole('button');
    expect(links.map((b) => b.textContent)).toEqual(['Request', 'Delivery']);
    links[1].click();
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    const delivery = within(record.querySelector('[data-submitted-section="group:delivery"]') as HTMLElement)
      .getByRole('heading', { level: 4 });
    expect(scrollIntoView.mock.contexts[0]).toBe(delivery);
  });

  it('CONTROL: a record with one titled section draws its heading and no section links', async () => {
    const panel = mountObject(SINGLE, { id: 'ec_1', title: 'Team dinner', total: 120 });
    const record = await within(panel).findByTestId('submitted-record');
    await waitFor(() => expect(record.getAttribute('data-current')).toBe('readable'));
    expect(within(record).getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual(['Claim']);
    expect(within(record).queryByRole('navigation')).toBeNull();
    expect(within(record).queryByTestId('submitted-record-section-nav')).toBeNull();
  });

  it('the fields, their order and the "Changed" mark are those the page drew before the headings', async () => {
    const { panel } = mount();
    const record = await within(panel).findByTestId('submitted-record');
    await waitFor(() => expect(record.querySelector('[data-submitted-field="vendor"]')?.getAttribute('data-changed')).toBe('true'));
    expect(fieldKeys(record.querySelector('[data-submitted-section="group:request"]') as HTMLElement)).toEqual([
      'name', 'amount', 'vendor', 'category', 'cost_center', 'budget_code', 'requested_on',
    ]);
    expect(fieldKeys(record.querySelector('[data-submitted-section="group:delivery"]') as HTMLElement)).toEqual([
      'ship_to', 'needed_by', 'carrier', 'contact_phone', 'justification',
    ]);
    expect(record.querySelectorAll('[data-changed="true"]')).toHaveLength(1);
    expect(within(record).getByTestId('submitted-field-changed').textContent).toBe('Changed');
  });
});

/**
 * A child row opens to read (objectstack#42481): a click on a row of a child
 * table opens that row's fields in a read-only sheet over the request, read in
 * full, with the reader's field permissions applied and no way to change it;
 * closing it leaves the request where it was.
 */
describe('a child row of the submitted record opens to read (objectstack#42481)', () => {
  const openLine = async (panel: HTMLElement, text: string) => {
    const children = await within(panel).findByTestId('submitted-child-tables');
    const table = children.querySelector('[data-submitted-child="purchase_line"]') as HTMLElement;
    fireEvent.click(await within(table).findByText(text));
    return screen.findByTestId('submitted-child-row');
  };

  it('a click on a row opens that row, read in full, in its object\'s fields; the request stays on the page', async () => {
    const { adapter, panel } = mount();
    const sheet = await openLine(panel, 'Laptop 14-inch');
    expect(sheet.getAttribute('data-object')).toBe('purchase_line');
    expect(sheet.getAttribute('data-record-id')).toBe('l1');
    await waitFor(() => expect(sheet.querySelector('[data-submitted-field="spec_note"]')?.textContent).toContain('32 GB memory'));
    expect(sheet.querySelector('[data-submitted-field="item"]')?.textContent).toContain('Laptop 14-inch');
    expect(sheet.querySelector('[data-submitted-field="qty"]')?.textContent).toContain('4');
    expect(adapter.findOne.mock.calls).toContainEqual(['purchase_line', 'l1']);
    expect(within(sheet).getByRole('heading', { name: 'Laptop 14-inch' })).toBeTruthy();
    expect(sheet.textContent).toContain('Current rows');
    expect(screen.getByTestId('approval-decision-panel')).toBe(panel);
  });

  it('a field the approver may not read on the child appears nowhere in the sheet', async () => {
    const { panel } = mount();
    const sheet = await openLine(panel, 'Laptop 14-inch');
    await waitFor(() => expect(sheet.querySelector('[data-submitted-field="spec_note"]')).not.toBeNull());
    expect(sheet.querySelector('[data-submitted-field="unit_cost"]')).toBeNull();
    expect(sheet.textContent).not.toContain('1299');
    expect(sheet.textContent).not.toContain('Unit Cost');
  });

  it('the sheet offers no way to change the row: no input, no edit, delete or action button, only Close', async () => {
    const { panel } = mount();
    const sheet = await openLine(panel, 'Docking station');
    await waitFor(() => expect(sheet.querySelector('[data-submitted-field="spec_note"]')?.textContent).toContain('USB-C'));
    expect(sheet.querySelectorAll('input, textarea, select')).toHaveLength(0);
    const buttons = within(sheet).queryAllByRole('button');
    expect(buttons).toHaveLength(1);
    expect(buttons[0].textContent).toMatch(/close/i);
  });

  it('closing the sheet leaves the request as it was, and another row opens in its place', async () => {
    const { panel } = mount();
    const sheet = await openLine(panel, 'Laptop 14-inch');
    fireEvent.click(within(sheet).getByRole('button'));
    await waitFor(() => expect(screen.queryByTestId('submitted-child-row')).toBeNull());
    expect(within(panel).getByTestId('submitted-record')).toBeTruthy();
    const next = await openLine(panel, 'Docking station');
    expect(next.getAttribute('data-record-id')).toBe('l2');
  });

  it('CONTROL: a line whose own read fails still opens, drawn from the row as the table listed it', async () => {
    const { adapter, panel } = mount();
    adapter.findOne.mockImplementation(async (object: string, id: string) => {
      if (object === 'purchase_request' && id === 'pr_1') return CURRENT;
      throw Object.assign(new Error('not found'), { status: 404 });
    });
    const sheet = await openLine(panel, 'Docking station');
    await waitFor(() => expect(sheet.querySelector('[data-submitted-field="item"]')?.textContent).toContain('Docking station'));
    expect(sheet.querySelector('[data-submitted-field="spec_note"]')).toBeNull();
  });
});
