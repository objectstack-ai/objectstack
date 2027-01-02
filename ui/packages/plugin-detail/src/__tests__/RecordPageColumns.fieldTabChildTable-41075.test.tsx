/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#41075 (ruling 7725445217, ask 1 = A) — a child table a field
 * tab draws, on the laid-out record page.
 *
 * The page is the real synthesized one (`buildDefaultPageSchema` →
 * `buildDefaultPageColumns`); blocks are stubbed to their type, object and
 * whether the page reads them as a body table, so what is pinned is the
 * layout. Each fact beside its control (the same customer whose `fieldTabs`
 * does not name the placing group):
 *
 * - the wide full page pins the details beside the tabs once the table moves
 *   out of the overview; with the table among the fields it does not;
 * - the child has one tab, the field tab, titled by the placing group and
 *   carrying the child's count; its body draws the table as a body table;
 * - the table's ⤢ still opens it as a tab of its own while it is open.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';
import { RelatedCountStore } from '@object-ui/components';
import { RecordContextProvider } from '@object-ui/react';
import { RecordBodyTablesContext } from '../relatedListCompact';

vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  SchemaRenderer: ({ schema }: { schema: any }) => <StubNode schema={schema} />,
}));

/** A block drawn as its type, its object, and whether the page reads it as a body table. */
function StubNode({ schema }: { schema: any }) {
  const bodies = React.useContext(RecordBodyTablesContext);
  const p = schema?.properties ?? {};
  const id = typeof p.objectName === 'string' ? `${p.objectName}.${p.relationshipField}` : undefined;
  return (
    <section
      data-node={schema?.type}
      data-object={p.objectName}
      data-body={id !== undefined && bodies.has(id) ? 'yes' : undefined}
    />
  );
}

import { RecordPageColumns } from '../RecordPageColumns';
import { buildDefaultPageColumns } from '../synth/recordPageColumns';
import { buildDefaultPageSchema, type ObjectDefLike } from '../synth/buildDefaultPageSchema';

let width = 0;
beforeEach(() => {
  width = 0;
  RelatedCountStore._reset();
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const account = {
  name: 'account',
  label: 'Customer',
  fieldGroups: [
    { key: 'basic', label: 'Basic' },
    { key: 'demand', label: 'Product demand', relatedList: 'account_demand' },
  ],
  fields: {
    name: { name: 'name', label: 'Name', type: 'text', group: 'basic' },
  },
} as unknown as ObjectDefLike;

const related = [
  { objectName: 'account_demand', relationshipField: 'account', title: 'Demands', isBody: true, keepsTab: true },
  { objectName: 'contact', relationshipField: 'account', title: 'Contacts' },
];

const tabIds = () => Array.from(document.querySelectorAll('[role="tab"]')).map((el) => el.getAttribute('data-record-tab'));
const tab = (id: string) => document.querySelector(`[role="tab"][data-record-tab="${id}"]`);
const tabCount = (id: string) => tab(id)?.querySelector('[data-record-tab-count]')?.textContent ?? null;

function draw(def: ObjectDefLike, { open, stage = 'lead' }: { open?: string; stage?: string } = {}) {
  const columns = buildDefaultPageColumns(buildDefaultPageSchema(def, { related, hideDiscussion: true }))!;
  expect(columns, 'the synthesized page lays out').not.toBeNull();
  const find = vi.fn(async (objectName: string) => ({ data: [{ id: 'x' }], total: objectName === 'account_demand' ? 3 : 4 }));
  const dataSource = { find, getObjectSchema: vi.fn(async () => ({ fields: {} })) };
  return render(
    <RecordContextProvider objectName="account" recordId="a1" data={{ id: 'a1', name: 'Acme', stage }} objectSchema={def} dataSource={dataSource as any}>
      <RecordPageColumns
        tier="wide"
        columns={columns}
        fullPage
        enlargedRelated={open}
        onEnlargeRelated={vi.fn()}
        onCloseEnlargedRelated={vi.fn()}
        relatedFieldsOf={() => ({})}
      />
    </RecordContextProvider>,
  );
}

const withTab = { ...account, fieldTabs: [{ key: 'demand', groups: ['demand'] }] } as ObjectDefLike;

describe('RecordPageColumns — a child table in a field tab (objectstack#41075)', () => {
  it('CONTROL: the table among the fields keeps the page from pinning; the child keeps its related tab', () => {
    width = 1600;
    const { container } = draw(account);
    expect(container.querySelector('[data-record-page-pinned]')).toBeNull();
    expect(tabIds()).toContain('account_demand.account');
    const overview = container.querySelector('[data-record-column="details"]')!;
    expect(overview.querySelector('[data-object="account_demand"]')).not.toBeNull();
  });

  it('moved into a field tab, the table leaves the overview and the wide full page pins', () => {
    width = 1600;
    const { container } = draw(withTab);
    expect(container.querySelector('[data-record-page-pinned]')).not.toBeNull();
    const overview = container.querySelector('[data-record-column="details"]')!;
    expect(overview.querySelector('[data-object="account_demand"]')).toBeNull();
    // One tab for the child: the field tab, ahead of the related tabs.
    expect(tabIds()).toEqual(['fields:demand', 'contact.account']);
  });

  it('the field tab is titled by the placing group, carries the child\'s count, and draws the table as a body table', async () => {
    width = 1600;
    const { container } = draw(withTab, { open: 'fields:demand' });
    expect(tab('fields:demand')?.textContent).toContain('Product demand');
    await waitFor(() => expect(tabCount('fields:demand')).toBe('3'));
    const body = container.querySelector('[data-record-field-tab="fields:demand"]')!;
    const table = body.querySelector('[data-node="record:related_list"][data-object="account_demand"]');
    expect(table?.getAttribute('data-body')).toBe('yes');
  });

  it('narrow, the field tab is one more tab after the details; its table still is not in them', () => {
    width = 600;
    const { container } = draw(withTab);
    expect(container.querySelector('[data-record-page-pinned]')).toBeNull();
    expect(tabIds()).toEqual(['overview', 'fields:demand', 'contact.account']);
    const overview = container.querySelector('[data-record-column="details"]');
    expect(overview?.querySelector('[data-object="account_demand"]') ?? null).toBeNull();
  });

  it('the table\'s ⤢ opens it as a tab of its own while it is open', () => {
    width = 1600;
    draw(withTab, { open: 'account_demand.account' });
    expect(tabIds()).toEqual(['fields:demand', 'contact.account', 'account_demand.account']);
    expect(document.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute('data-record-tab')).toBe('account_demand.account');
  });

  it("a tab whose only group places a table is drawn when that group's `visibleWhen` admits it, and not otherwise (objectstack#48062)", () => {
    width = 1600;
    const ruled = (source: string, groups = ['demand']) =>
      ({
        ...account,
        fields: { ...account.fields, stage: { name: 'stage', label: 'Stage', type: 'text' }, owner: { name: 'owner', label: 'Owner', type: 'lookup', reference: 'sys_user' } },
        fieldGroups: account.fieldGroups!.map((g) => (g.key === 'demand' ? { ...g, visibleWhen: { dialect: 'cel', source } } : g)),
        fieldTabs: [{ key: 'demand', groups }],
      }) as unknown as ObjectDefLike;
    const drawnFor = (def: ObjectDefLike, stage: string) => {
      draw(def, { stage });
      const ids = tabIds();
      cleanup();
      return ids.includes('fields:demand');
    };
    const won = "record.stage == 'won'";
    expect(drawnFor(ruled(won), 'lead')).toBe(false);
    expect(drawnFor(ruled(won), 'won')).toBe(true);
    // A rule that cannot be evaluated hides the group.
    expect(drawnFor(ruled('record.not_served == 1'), 'won')).toBe(false);
    // As a group of fields: a declared field the reader is not served reads as empty.
    expect(drawnFor(ruled('record.owner == null'), 'won')).toBe(true);
    // The tab stays for another of its groups.
    expect(drawnFor(ruled(won, ['basic', 'demand']), 'lead')).toBe(true);
  });
});
