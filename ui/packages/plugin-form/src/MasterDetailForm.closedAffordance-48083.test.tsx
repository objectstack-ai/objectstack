/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A form with child lines whose header is locked as a whole takes no line and
 * no save (objectstack#48083): New closed on the object, no create grant, Edit
 * closed, or this record refusing the update. The verdict is the one that locks
 * the header (`closedFormAffordance`).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react';
import React from 'react';

import { MePermissionsProvider } from '@object-ui/permissions';
import { registerAllFields } from '@object-ui/fields';
import { ObjectForm } from './ObjectForm';
import { MasterDetailForm } from './MasterDetailForm';

registerAllFields();
afterEach(cleanup);

const PARENT = 'expense_report';
const CHILD = 'expense_line';
const ALL = { allowCreate: true, allowRead: true, allowEdit: true, allowDelete: true };
const LINES = [{ childObject: CHILD, relationshipField: 'report', columns: [{ name: 'qty', label: 'Qty' }] }];

interface Case {
  mode?: 'create' | 'edit';
  userActions?: Record<string, unknown>;
  grant?: Partial<typeof ALL>;
  /** The server's answer on the stored row; absent, the data source has no such read. */
  writable?: boolean;
  /** Mounted as the block a page holds, not through `ObjectForm`. */
  standalone?: boolean;
  onCancel?: () => void;
  titleRequired?: boolean;
  inlineMode?: 'form';
}

async function show({ mode = 'create', userActions, grant, writable, standalone, onCancel, titleRequired, inlineMode }: Case) {
  const dataSource: any = {
    getObjectSchema: vi.fn(async (name: string) => (name === CHILD
      ? { name: CHILD, fields: {
          report: { type: 'master_detail', reference: PARENT, label: 'Report' },
          qty: { type: 'number', label: 'Qty' },
          memo: { type: 'text', label: 'Memo' },
        } }
      : { name: PARENT, label: 'Expense Report', userActions, fields: { title: { type: 'text', label: 'Title', required: titleRequired } } })),
    findOne: vi.fn().mockResolvedValue({ id: 'E1', title: 'Trip' }),
    find: vi.fn().mockResolvedValue({ data: [{ id: 'L1', report: 'E1', qty: 3 }] }),
    create: vi.fn(),
    update: vi.fn(),
    batchTransaction: vi.fn().mockResolvedValue({ results: [{ id: 'E1' }] }),
    ...(writable === undefined ? {} : {
      getRecordFieldAccess: vi.fn().mockResolvedValue({ object: PARENT, recordId: 'E1', writable, readable: ['id', 'title'], editable: ['title'] }),
    }),
  };
  const lines = LINES.map((line) => ({ ...line, ...(inlineMode ? { inlineMode } : {}) }));
  const common = { objectName: PARENT, mode, ...(mode === 'edit' ? { recordId: 'E1' } : {}), fields: ['title'], onCancel };
  const permissions: any = {
    authenticated: true, userId: 'u1', tenantId: null, roles: [], permissionSets: [], systemPermissions: [],
    objects: { [PARENT]: { ...ALL, ...grant }, [CHILD]: ALL }, fields: {},
  };
  render(
    <MePermissionsProvider initialPermissions={permissions}>
      {standalone
        ? <MasterDetailForm schema={{ ...common, details: lines } as any} dataSource={dataSource} />
        : <ObjectForm schema={{ type: 'object-form', ...common, subforms: lines } as any} dataSource={dataSource} />}
    </MePermissionsProvider>,
  );
  await waitFor(() => expect(document.querySelector('[data-field="title"]')).toBeTruthy());
  await waitFor(() => expect(screen.queryByText(/Loading columns/)).toBeNull());
  if (mode === 'edit') await screen.findByDisplayValue('3');
  return dataSource;
}

const offered = () => ({
  add: screen.queryByTestId('line-items-add') !== null,
  save: screen.queryByTestId('md-form-submit') !== null,
});

describe('a form with child lines whose header is locked (objectstack#48083)', () => {
  it.each<[string, Case]>([
    ['New is closed on the object', { userActions: { create: false } }],
    ['New is closed and the title is required', { userActions: { create: false }, titleRequired: true }],
    ['New is closed and lines open in a form', { userActions: { create: false }, inlineMode: 'form' }],
    ['the person has no create grant', { grant: { allowCreate: false } }],
    ['the block on a page, New closed', { userActions: { create: false }, standalone: true }],
  ])('offers no Add line and no Save on a create: %s', async (_why, given) => {
    await show(given);
    expect(await screen.findByTestId('closed-affordance-notice')).toBeTruthy();
    await waitFor(() => expect(offered()).toEqual({ add: false, save: false }));
  });

  it.each<[string, Case]>([
    ['Edit is closed on the object', { userActions: { edit: false } }],
    ['the person has no edit grant', { grant: { allowEdit: false } }],
    ['this record refuses the update', { writable: false }],
    ['this record refuses the update, on the block', { writable: false, standalone: true }],
  ])('keeps the stored lines as they are on an edit: %s', async (_why, given) => {
    await show({ mode: 'edit', ...given });
    expect(await screen.findByTestId('closed-affordance-notice')).toBeTruthy();
    await waitFor(() => expect(offered()).toEqual({ add: false, save: false }));
    expect((screen.getByDisplayValue('3') as HTMLInputElement).disabled).toBe(true);
    for (const name of ['Duplicate row', 'Remove row']) expect(screen.queryByRole('button', { name })).toBeNull();
    expect(screen.queryByTestId('line-items-expand-0')).toBeNull();
    expect(screen.queryByTestId('line-items-drag-0')).toBeNull();
  });

  it('keeps Cancel, and draws no empty bar without it', async () => {
    const onCancel = vi.fn();
    await show({ userActions: { create: false }, onCancel });
    await waitFor(() => expect(offered().save).toBe(false));
    fireEvent.click(screen.getByTestId('md-form-cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);
    cleanup();
    await show({ userActions: { create: false } });
    await waitFor(() => expect(screen.queryByTestId('md-form-actions')).toBeNull());
  });

  it('CONTROL: an open form takes a line and saves it', async () => {
    const dataSource = await show({ userActions: { edit: false } });
    fireEvent.click(await screen.findByTestId('line-items-add'));
    fireEvent.click(screen.getByTestId('md-form-submit'));
    await waitFor(() => expect(dataSource.batchTransaction).toHaveBeenCalled());
    cleanup();
    await show({ mode: 'edit', userActions: { create: false }, writable: true });
    await waitFor(() => expect(offered()).toEqual({ add: true, save: true }));
    expect((screen.getByDisplayValue('3') as HTMLInputElement).disabled).toBe(false);
  });
});
