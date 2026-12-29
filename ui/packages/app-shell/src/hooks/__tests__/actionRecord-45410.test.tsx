/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45410 — a `kind: 'react'` page opened by a `type: 'modal'` action
 * reads the record the action was pressed on from `recordContext`,
 * whatever the address says.
 *
 * Real: the console runtime, the action runner, `useActionModal`, the page
 * compiled from its source, and each surface that draws a record of its own.
 * Stood in: the network and the page's metadata read.
 */

import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'User', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => vi.fn(),
}));

// The cold loads are paid here, during collection, and not inside a case's clock.
import '@objectstack/formula/eval-permissions';
import { CAP_REACT_PAGES, enableCapability } from '@object-ui/core';
import { ActionProvider, MetadataCtx, RecordContextProvider, SchemaRendererProvider, useAction } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';
import { DetailView, RecordQuickActionsRenderer, RecordRelatedListRenderer } from '@object-ui/plugin-detail';
import { ObjectGrid } from '@object-ui/plugin-grid';
import { DeclaredActionsBar } from '../../views/DeclaredActionsBar';
import { RelatedRecordActionsBridge } from '../../views/RelatedRecordActionsBridge';
import { useConsoleActionRuntime } from '../useConsoleActionRuntime';

registerAllFields();
enableCapability(CAP_REACT_PAGES);
afterEach(cleanup);

const PICK_PERSON = { name: 'pick_person', label: 'Pick person', type: 'modal', target: 'pick_person_dialog', locations: ['record_page', 'list_item'] };
const PICK_FOR_LIST = { ...PICK_PERSON, name: 'pick_for_list', label: 'Pick for list', locations: ['list'] };
const ORDER = { name: 'crm_order', label: 'Order', fields: { name: { type: 'text', label: 'Name' }, account: { type: 'lookup', label: 'Account', reference: 'crm_account' } }, actions: [PICK_PERSON, PICK_FOR_LIST] };
const ACCOUNT = { name: 'crm_account', label: 'Account', fields: { name: { type: 'text', label: 'Name' } } };
const ROW = { id: 'o1', name: 'Order one' };
const PAGE = {
  name: 'pick_person_dialog',
  label: 'Pick person',
  type: 'utility',
  kind: 'react',
  source: `
function Page() {
  return (
    <>
      <output data-testid="record">{recordContext ? recordContext.objectName + '/' + recordContext.recordId : 'none'}</output>
      <Block type="action:button" name="next" label="Next page" actionType="modal" target="next_dialog" />
    </>
  );
}`,
};
const NEXT_PAGE = { ...PAGE, name: 'next_dialog', source: PAGE.source.replace('"record"', '"second"').replace('"Next page"', '"Another"') };

const METADATA = {
  objects: [ORDER, ACCOUNT], pages: [], loading: false, error: null,
  refresh: async () => {}, invalidate: () => {}, ensureType: async () => [], getItemsByType: () => [],
  getItem: async (_type: string, name: string) => ([PAGE, NEXT_PAGE].find((page) => page.name === name) ?? null),
} as any;

const dataSource = {
  find: vi.fn(async (object: string) => ({ data: [object === 'crm_account' ? { id: 'a2', name: 'Bound account' } : { ...ROW }], total: 1 })),
  findOne: vi.fn(async () => ({ ...ROW })),
  getObjectSchema: vi.fn(async (object: string) => (object === 'crm_account' ? ACCOUNT : ORDER)),
} as any;

/** A page of the console: `record` is the one it draws and its runner starts from, as the record page's does. */
function Host({ page, children }: { page?: { objectName: string; record: { id: string }; recordPending?: boolean; recordId?: string }; children: React.ReactNode }) {
  const runtime = useConsoleActionRuntime({ dataSource, objects: [ORDER] as any[] });
  const drawn = (
    <ActionProvider {...runtime.actionProviderProps} context={{ ...runtime.actionProviderProps.context, ...page }}>
      <SchemaRendererProvider dataSource={dataSource}>{children}</SchemaRendererProvider>
      {runtime.dialogs}
    </ActionProvider>
  );
  return page
    ? <RecordContextProvider objectName={page.objectName} recordId={page.recordId ?? page.record.id} data={page.record} dataSource={dataSource}>{drawn}</RecordContextProvider>
    : drawn;
}

/** A button of the page itself, beside whatever blocks stand on it. */
function PageButton({ action = PICK_PERSON }: { action?: Record<string, unknown> }) {
  const { execute } = useAction();
  return <button onClick={() => void execute({ ...action })}>Page button</button>;
}

function draw(children: React.ReactNode, page?: React.ComponentProps<typeof Host>['page']) {
  render(
    <MemoryRouter>
      <MetadataCtx.Provider value={METADATA}>
        <Host page={page}>{children}</Host>
      </MetadataCtx.Provider>
    </MemoryRouter>,
  );
}

async function pressAndRead(button: HTMLElement | Promise<HTMLElement>) {
  const pressed = await button;
  await act(async () => { fireEvent.click(pressed); });
  const dialogs = await screen.findAllByRole('dialog');
  // The first page compiled loads the react runtime, which a busy machine takes seconds over.
  return (await within(dialogs[dialogs.length - 1]).findByTestId('record', undefined, { timeout: 10_000 })).textContent;
}

const pageButton = () => screen.findByRole('button', { name: 'Page button' });
const blockButton = () => screen.findByRole('button', { name: 'Pick person' });

async function pressRow() {
  await screen.findByText('Order one');
  fireEvent.pointerDown(await screen.findByTestId('row-action-trigger'), { button: 0, ctrlKey: false, pointerType: 'mouse' });
  return pressAndRead(screen.findByTestId('row-action-pick_person'));
}

const ORDER_PAGE = { objectName: 'crm_order', record: ROW };
const ACCOUNT_PAGE = { objectName: 'crm_account', record: { id: 'a1' } };

const orderGrid = (row: Record<string, unknown> = ROW, objectName: string | undefined = 'crm_order') => (
  <ObjectGrid
    schema={{ type: 'object-grid', objectName, columns: ['name'], rowActionDefs: [PICK_PERSON], data: { provider: 'value', items: [row] } } as any}
    dataSource={dataSource}
  />
);

/** Quick actions with a binding of their own, which matches `row` or nothing. */
const boundQuickActions = (row: { id: string; name: string } | undefined) => (
  <RecordContextProvider objectName="crm_order" recordId={row?.id} data={row}>
    <RecordQuickActionsRenderer schema={{ actions: [PICK_PERSON] } as any} />
  </RecordContextProvider>
);

/** A related list of orders. `bound`: it hangs from an account of its own, not from the page's record. */
const relatedOrders = (bound: boolean, page?: { objectName: string; record: { id: string } }) => (
  <RelatedRecordActionsBridge
    appName="crm" objects={[ORDER, ACCOUNT]} dataSource={dataSource}
    {...(page ? { parentObjectName: page.objectName, parentRecordId: page.record.id } : { parentFromList: true })}
  >
    <RecordRelatedListRenderer
      schema={{
        type: 'record:related_list', objectName: 'crm_order', relationshipField: 'account', columns: ['name'],
        ...(bound ? { parentDataSource: { object: 'crm_account', limit: 1 } } : {}),
      } as any}
    />
  </RelatedRecordActionsBridge>
);

describe('the record a modal page was opened from (objectstack#45410)', () => {
  it.each([
    ["is the record page's own", PICK_PERSON],
    ["is the record page's own for an action that names another object", { ...PICK_PERSON, objectName: 'crm_person' }],
  ])('%s', async (_case, action) => {
    draw(<PageButton action={action} />, ORDER_PAGE);
    expect(await pressAndRead(pageButton())).toBe('crm_order/o1');
  });

  it('is none on a page that shows no record', async () => {
    draw(<PageButton />);
    expect(await pressAndRead(pageButton())).toBe('none');
  });

  it.each([
    ['on a page with no record', undefined],
    ["on another record's page", ACCOUNT_PAGE],
  ])('is the row, for a row action of a list %s', async (_case, page) => {
    draw(orderGrid(), page);
    expect(await pressRow()).toBe('crm_order/o1');
  });

  it('is the row for one keyed by `_id`', async () => {
    draw(orderGrid({ _id: 'o1', name: 'Order one' }), ACCOUNT_PAGE);
    expect(await pressRow()).toBe('crm_order/o1');
  });

  it("is none for a row that cannot be named, never the page's record", async () => {
    draw(orderGrid({ name: 'Order one' }), ACCOUNT_PAGE);
    expect(await pressRow()).toBe('none');
  });

  it("is the bound record, for a record block bound on another record's page", async () => {
    draw(boundQuickActions(ROW), ACCOUNT_PAGE);
    expect(await pressAndRead(blockButton())).toBe('crm_order/o1');
  });

  it.each([
    ["is the page's own beside a block bound to another record", ROW, ACCOUNT_PAGE, 'crm_account/a1'],
    ["is the page's own beside a block whose binding matches nothing", undefined, ACCOUNT_PAGE, 'crm_account/a1'],
    ['is none beside a bound block on a page that shows no record', ROW, undefined, 'none'],
  ])('%s', async (_case, row, page, expected) => {
    draw(<>{boundQuickActions(row)}<PageButton /></>, page);
    if (row) await blockButton();
    expect(await pressAndRead(pageButton())).toBe(expected);
  });

  it.each([
    ["is the page's, for the toolbar of a related list", false, ACCOUNT_PAGE, 'crm_account/a1'],
    ['is the record a related list is bound to, for its toolbar', true, ACCOUNT_PAGE, 'crm_account/a2'],
    ['is the record a related list is bound to, for its toolbar on a page that shows no record', true, undefined, 'crm_account/a2'],
  ])('%s', async (_case, bound, page, expected) => {
    draw(relatedOrders(bound, page), page);
    expect(await pressAndRead(screen.findByTestId('related-toolbar-action-pick_for_list'))).toBe(expected);
  });

  it("is the record the rows hang from, for a related list among another record's detail view", async () => {
    const list = { type: 'record:related_list', objectName: 'crm_order', relationshipField: 'account', columns: ['name'] };
    draw(
      <RelatedRecordActionsBridge appName="crm" objects={[ORDER, ACCOUNT]} dataSource={dataSource} parentObjectName="crm_account" parentRecordId="a1">
        <DetailView
          schema={{ type: 'detail-view', objectName: 'crm_order', resourceId: 'o1', data: ROW, fields: [{ name: 'name' }], footer: list } as any}
          dataSource={dataSource}
        />
      </RelatedRecordActionsBridge>,
      ACCOUNT_PAGE,
    );
    expect(await pressAndRead(screen.findByTestId('related-toolbar-action-pick_for_list'))).toBe('crm_account/a1');
  });

  it("is the page's own while the row it draws is still the one a step left behind", async () => {
    const action = { ...PICK_PERSON, objectName: 'crm_person' };
    draw(
      <><RecordQuickActionsRenderer schema={{ actions: [action] } as any} /><PageButton action={action} /></>,
      { ...ORDER_PAGE, recordId: 'o2', recordPending: true },
    );
    expect(await pressAndRead(blockButton())).toBe('crm_order/o2');
  });

  it("is the view's record, for an action among a detail view's nodes", async () => {
    draw(
      <DetailView
        schema={{ type: 'detail-view', objectName: 'crm_order', resourceId: 'o1', data: ROW, fields: [{ name: 'name' }], footer: { type: 'action:button', name: 'pick_person', label: 'Pick person', actionType: 'modal', target: 'pick_person_dialog' } } as any}
        dataSource={dataSource}
      />,
      ACCOUNT_PAGE,
    );
    expect(await pressAndRead(blockButton())).toBe('crm_order/o1');
  });

  it("is the bar's record, for an object's declared actions", async () => {
    draw(
      <DeclaredActionsBar objectName="crm_order" record={ROW} location="record_page" actions={[PICK_PERSON] as any} />,
      ACCOUNT_PAGE,
    );
    expect(await pressAndRead(blockButton())).toBe('crm_order/o1');
  });

  it("is the same record for a page the opened page opens, not the host page's", async () => {
    draw(orderGrid(), ACCOUNT_PAGE);
    await pressRow();
    const next = await within(await screen.findByRole('dialog')).findByRole('button', { name: 'Next page' });
    await act(async () => { fireEvent.click(next); });
    await waitFor(() => expect(screen.getByTestId('second').textContent).toBe('crm_order/o1'));
  });
});
