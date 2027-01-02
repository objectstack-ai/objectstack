/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#48007 — an action's param that its `visible` hides in the dialog
 * of one record is hidden in the dialog of several selected records too.
 *
 * Driven through the real `ObjectGrid` and `BulkActionDialog`, from the
 * selection bar to the request each record sends. The verdicts are the ones
 * app-shell's `filterVisibleParams` gives the single-record dialog: false hides
 * the param, and a predicate that cannot be evaluated shows it and says so.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return {
    ...actual,
    usePermissions: () => ({ isLoaded: false, checkField: () => true, getObjectApiOperations: () => undefined, can: () => true }),
  };
});

import { registerAllFields } from '@object-ui/fields';
import { ActionProvider, PredicateScopeProvider } from '@object-ui/react';
import { ObjectGrid } from '../ObjectGrid';

registerAllFields();

const LEADS = [
  { id: 'l1', name: 'Ada Lovelace' },
  { id: 'l2', name: 'Grace Hopper' },
];

const NOTE = { name: 'note', type: 'text', label: 'Note' };
/** Required and with a default, so a hidden one could both hold back the run and be sent. */
const DISCOUNT = { name: 'discount', type: 'text', label: 'Discount', required: true };
const GATED = { ...DISCOUNT, visible: 'features.discounts == true' };

const action = (params: unknown[], more: Record<string, unknown> = {}) => ({
  name: 'log_note', label: 'Log note', type: 'api', target: '/api/v1/notes', params, ...more,
});

let fetchMock: ReturnType<typeof vi.fn>;
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    statusText: 'OK',
    headers: { get: () => 'application/json' },
    json: async () => ({ success: true }),
  });
  vi.stubGlobal('fetch', fetchMock);
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  warn.mockRestore();
});

/** Opens the action's dialog over both leads; `setScope` is the host's scope changing later. */
async function openDialog(declared: ReturnType<typeof action>, scope: Record<string, unknown>) {
  const dataSource: any = {
    find: vi.fn(async () => ({ data: LEADS.map((r) => ({ ...r })), total: LEADS.length, hasMore: false, pageSize: 50 })),
    findOne: vi.fn(async () => null),
    getObjectSchema: async (name: string) => ({
      name,
      fields: { id: { type: 'text' }, name: { type: 'text', label: 'Name' } },
      actions: [declared],
    }),
  };
  const schema = {
    type: 'object-grid',
    objectName: 'crm_lead',
    columns: [{ field: 'name', label: 'Name' }],
    pagination: { pageSize: 50 },
    bulkActions: [declared.name],
  } as any;
  const tree = (value: Record<string, unknown>) => (
    <PredicateScopeProvider scope={value}>
      <ActionProvider handlers={{}}>
        <ObjectGrid schema={schema} dataSource={dataSource} />
      </ActionProvider>
    </PredicateScopeProvider>
  );
  const view = render(tree(scope));
  await screen.findByText('Ada Lovelace');
  await waitFor(() => expect(document.querySelector('thead [role="checkbox"]')).toBeTruthy());
  fireEvent.click(document.querySelector('thead [role="checkbox"]') as HTMLElement);
  fireEvent.click(await screen.findByTestId(`bulk-action-${declared.name}`));
  await screen.findByRole('dialog');
  return { setScope: (value: Record<string, unknown>) => act(async () => view.rerender(tree(value))) };
}

const input = (name: string) => document.querySelector<HTMLInputElement>(`input#bulk-param-${name}`);
const shown = (name: string) => waitFor(() => {
  expect(input(name)).toBeTruthy();
  return input(name)!;
});
const press = async (name: string) => {
  const button = await screen.findByRole('button', { name });
  expect(button).toBeEnabled();
  fireEvent.click(button);
};
/** Runs from the confirm step and answers the body each record sent. */
const run = async () => {
  await press('Run');
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(LEADS.length));
  return fetchMock.mock.calls.map((c) => JSON.parse((c[1] as any).body));
};

describe('a param its `visible` hides, in the dialog of several records (objectstack#48007)', () => {
  it('is not drawn, does not hold back the run although required, and is not sent', async () => {
    await openDialog(action([NOTE, { ...GATED, defaultValue: '5' }]), { features: { discounts: false } });
    fireEvent.change(await shown('note'), { target: { value: 'Call back' } });
    expect(input('discount')).toBeNull();

    await press('Next');
    await screen.findByRole('button', { name: 'Run' });
    expect(screen.queryByText(/Discount/)).not.toBeInTheDocument();

    for (const body of await run()) {
      expect(body).toMatchObject({ note: 'Call back' });
      expect(body).not.toHaveProperty('discount');
    }
  });

  it('CONTROL: is drawn, required and sent when its predicate is true', async () => {
    await openDialog(action([NOTE, GATED]), { features: { discounts: true } });
    const discount = await shown('discount');
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    fireEvent.change(discount, { target: { value: '10' } });
    await press('Next');
    expect((await run()).map((b) => b.discount)).toEqual(['10', '10']);
  });

  it('leaves nothing to fill in when every param is hidden: the dialog starts at the confirm step', async () => {
    await openDialog(action([GATED]), { features: { discounts: false } });
    for (const body of await run()) expect(body).not.toHaveProperty('discount');
  });

  it('prints nothing for a hidden param the confirm text names', async () => {
    await openDialog(
      action([{ ...GATED, defaultValue: '5' }], { confirmText: 'Discount [{{ discount }}] on {{ count }} leads?' }),
      { features: { discounts: false } },
    );
    expect(await screen.findByText('Discount [] on 2 leads?')).toBeInTheDocument();
  });

  it('is drawn, and reported once by name, when its predicate cannot be evaluated', async () => {
    await openDialog(action([NOTE, { ...DISCOUNT, visible: 'no_such_root.flag == true' }]), { features: {} });
    await shown('discount');
    expect(warn.mock.calls.flat().filter((m: unknown) => String(m).includes('param "discount" of action "Log note"'))).toHaveLength(1);
  });

  it('follows a scope that changes while the dialog is open, and keeps what was typed', async () => {
    const { setScope } = await openDialog(action([NOTE, GATED]), { features: { discounts: true } });
    fireEvent.change(await shown('note'), { target: { value: 'Call back' } });
    fireEvent.change(await shown('discount'), { target: { value: '10' } });

    await setScope({ features: { discounts: false } });
    expect(input('discount')).toBeNull();
    expect(input('note')!.value).toBe('Call back');

    await press('Next');
    for (const body of await run()) {
      expect(body).toMatchObject({ note: 'Call back' });
      expect(body).not.toHaveProperty('discount');
    }
  });

  it('reads `preflight` as null: this dialog makes no preflight read, so no answer ever arrives', async () => {
    await openDialog(
      action(
        [NOTE, { ...DISCOUNT, visible: 'has(preflight.max_discount)' }],
        { preflight: { read: { url: '/api/v1/discounts' } } },
      ),
      { features: {} },
    );
    await shown('note');
    expect(input('discount')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(warn.mock.calls.flat().filter((m: unknown) => String(m).includes('param "discount"'))).toEqual([]);
  });
});
