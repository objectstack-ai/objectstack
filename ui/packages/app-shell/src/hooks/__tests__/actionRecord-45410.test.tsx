/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45410 — a `kind: 'react'` page opened by a `type: 'modal'` action
 * reads the record the action was pressed on from `recordContext`,
 * whatever the address says.
 *
 * Real: the console runtime, the action runner, `useActionModal`, the page
 * compiled from its source, and each surface that draws a record of its own.
 * Stood in: the network, the router and the page's metadata read.
 */

import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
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
import { RecordQuickActionsRenderer } from '@object-ui/plugin-detail';
import { ObjectGrid } from '@object-ui/plugin-grid';
import { DeclaredActionsBar } from '../../views/DeclaredActionsBar';
import { useConsoleActionRuntime } from '../useConsoleActionRuntime';

registerAllFields();
enableCapability(CAP_REACT_PAGES);
afterEach(cleanup);

const PICK_PERSON = { name: 'pick_person', label: 'Pick person', type: 'modal', target: 'pick_person_dialog', locations: ['record_page', 'list_item'] };
const ORDER = { name: 'crm_order', label: 'Order', fields: { name: { type: 'text', label: 'Name' } }, actions: [PICK_PERSON] };
const ROW = { id: 'o1', name: 'Order one' };
const PAGE = {
  name: 'pick_person_dialog',
  label: 'Pick person',
  type: 'utility',
  kind: 'react',
  source: `
function Page() {
  return <output data-testid="record">{recordContext ? recordContext.objectName + '/' + recordContext.recordId : 'none'}</output>;
}`,
};

const METADATA = {
  objects: [ORDER], pages: [], loading: false, error: null,
  refresh: async () => {}, invalidate: () => {}, ensureType: async () => [], getItemsByType: () => [],
  getItem: async (_type: string, name: string) => (name === PAGE.name ? PAGE : null),
} as any;

const dataSource = {
  find: vi.fn(async () => ({ data: [{ ...ROW }], total: 1 })),
  findOne: vi.fn(async () => ({ ...ROW })),
  getObjectSchema: vi.fn(async () => ORDER),
} as any;

/** A page of the console that names no object, with `context` added to its runner's. */
function Host({ context, children }: { context?: Record<string, unknown>; children: React.ReactNode }) {
  const runtime = useConsoleActionRuntime({ dataSource, objects: [ORDER] as any[] });
  return (
    <ActionProvider {...runtime.actionProviderProps} context={{ ...runtime.actionProviderProps.context, ...context }}>
      <SchemaRendererProvider dataSource={dataSource}>{children}</SchemaRendererProvider>
      {runtime.dialogs}
    </ActionProvider>
  );
}

function Press({ action = PICK_PERSON }: { action?: Record<string, unknown> }) {
  const { execute } = useAction();
  return <button onClick={() => void execute({ ...action })}>Pick person</button>;
}

function draw(children: React.ReactNode, context?: Record<string, unknown>) {
  render(
    <MetadataCtx.Provider value={METADATA}>
      <Host context={context}>{children}</Host>
    </MetadataCtx.Provider>,
  );
}

async function pressAndRead(button?: HTMLElement) {
  const pressed = button ?? (await screen.findByRole('button', { name: 'Pick person' }));
  await act(async () => { fireEvent.click(pressed); });
  const dialog = await screen.findByRole('dialog');
  // The first page compiled loads the react runtime, which a busy machine takes seconds over.
  return (await within(dialog).findByTestId('record', undefined, { timeout: 10_000 })).textContent;
}

const ACCOUNT_PAGE = { objectName: 'crm_account', record: { id: 'a1' } };

describe('the record a modal page was opened from (objectstack#45410)', () => {
  it("is the record page's own", async () => {
    draw(<Press />, { objectName: 'crm_order', record: ROW });
    expect(await pressAndRead()).toBe('crm_order/o1');
  });

  it("is the record page's own for an action that names another object", async () => {
    draw(<Press action={{ ...PICK_PERSON, objectName: 'crm_person' }} />, { objectName: 'crm_order', record: ROW });
    expect(await pressAndRead()).toBe('crm_order/o1');
  });

  it('is none for a button on a page that shows no record, whatever record a host draws around it', async () => {
    draw(
      <RecordContextProvider objectName="crm_account" recordId="a1" data={{ id: 'a1' }}>
        <Press />
      </RecordContextProvider>,
    );
    expect(await pressAndRead()).toBe('none');
  });

  it.each([
    ['on a page with no record', undefined],
    ["on another record's page", ACCOUNT_PAGE],
  ])('is the row, for a row action of a list %s', async (_case, context) => {
    draw(
      <ObjectGrid
        schema={{ type: 'object-grid', objectName: 'crm_order', columns: ['name'], rowActionDefs: [PICK_PERSON] } as any}
        dataSource={dataSource}
      />,
      context,
    );
    await screen.findByText('Order one');
    fireEvent.pointerDown(await screen.findByTestId('row-action-trigger'), { button: 0, ctrlKey: false, pointerType: 'mouse' });
    expect(await pressAndRead(await screen.findByTestId('row-action-pick_person'))).toBe('crm_order/o1');
  });

  it("is the bound record, for a record block bound on another record's page", async () => {
    draw(
      <RecordContextProvider objectName="crm_order" recordId="o1" data={ROW}>
        <RecordQuickActionsRenderer schema={{ actions: [PICK_PERSON] } as any} />
      </RecordContextProvider>,
      ACCOUNT_PAGE,
    );
    expect(await pressAndRead()).toBe('crm_order/o1');
  });

  it("is the bar's record, for an object's declared actions", async () => {
    draw(
      <DeclaredActionsBar objectName="crm_order" record={ROW} location="record_page" actions={[PICK_PERSON] as any} />,
      ACCOUNT_PAGE,
    );
    expect(await pressAndRead()).toBe('crm_order/o1');
  });
});
