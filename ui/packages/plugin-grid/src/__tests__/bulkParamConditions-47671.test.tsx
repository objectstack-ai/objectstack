/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#47671 — an action's param asked for, and required, by what is
 * entered in another, in the dialog of several selected records.
 *
 * Driven through the real `ObjectGrid` and `BulkActionDialog`, from the
 * selection bar to the request each record sends.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';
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

const DUPLICATE = "record.reason == 'duplicate'";
const REASON = { name: 'reason', type: 'text', label: 'Reason', required: true };
const DUPLICATE_OF = { name: 'duplicate_of', type: 'text', label: 'Duplicate of', visibleWhen: DUPLICATE, required: true };
const NOTE = { name: 'note', type: 'text', label: 'Note', requiredWhen: { dialect: 'cel', source: DUPLICATE } };

const action = (params: unknown[]) => ({
  name: 'close_lead', label: 'Close lead', type: 'api', target: '/api/v1/close', params,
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

/** Opens the action's dialog over both leads. */
async function openDialog(declared: ReturnType<typeof action>, scope: Record<string, unknown> = {}) {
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
  render(
    <PredicateScopeProvider scope={scope}>
      <ActionProvider handlers={{}}>
        <ObjectGrid schema={schema} dataSource={dataSource} />
      </ActionProvider>
    </PredicateScopeProvider>,
  );
  await screen.findByText('Ada Lovelace');
  await waitFor(() => expect(document.querySelector('thead [role="checkbox"]')).toBeTruthy());
  fireEvent.click(document.querySelector('thead [role="checkbox"]') as HTMLElement);
  fireEvent.click(await screen.findByTestId(`bulk-action-${declared.name}`));
  await screen.findByRole('dialog');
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

describe('a param asked for by what is entered in another, in the dialog of several records (objectstack#47671)', () => {
  const nextButton = () => screen.getByRole('button', { name: 'Next' });
  const enter = async (name: string, value: string) => fireEvent.change(await shown(name), { target: { value } });

  it('is not drawn, does not hold back the run and is not sent until the other value calls for it', async () => {
    await openDialog(action([REASON, DUPLICATE_OF]));
    await enter('reason', 'done');
    expect(input('duplicate_of')).toBeNull();

    await press('Next');
    for (const body of await run()) {
      expect(body).toMatchObject({ reason: 'done' });
      expect(body).not.toHaveProperty('duplicate_of');
    }
  });

  it('is drawn, required and sent once it does', async () => {
    await openDialog(action([REASON, DUPLICATE_OF]));
    await enter('reason', 'duplicate');
    await shown('duplicate_of');
    expect(nextButton()).toBeDisabled();
    await enter('duplicate_of', 'T-1');
    await press('Next');
    expect((await run()).map((b) => b.duplicate_of)).toEqual(['T-1', 'T-1']);
  });

  it('keeps what was typed when the choice goes away and comes back', async () => {
    await openDialog(action([REASON, DUPLICATE_OF]));
    await enter('reason', 'duplicate');
    await enter('duplicate_of', 'T-1');
    await enter('reason', 'done');
    await waitFor(() => expect(input('duplicate_of')).toBeNull());
    await enter('reason', 'duplicate');
    expect((await shown('duplicate_of')).value).toBe('T-1');
  });

  it('a param that is always shown is required only while the other value says so', async () => {
    await openDialog(action([REASON, NOTE]));
    await enter('reason', 'duplicate');
    await waitFor(() => expect(nextButton()).toBeDisabled());
    await enter('reason', 'done');
    await waitFor(() => expect(nextButton()).toBeEnabled());
  });

  it('reads the person running the action', async () => {
    const byPosition = { ...NOTE, requiredWhen: "'auditor' in current_user.positions" };
    await openDialog(action([byPosition]), { current_user: { id: 'u1', positions: ['auditor'] } });
    await shown('note');
    expect(nextButton()).toBeDisabled();
  });
});
