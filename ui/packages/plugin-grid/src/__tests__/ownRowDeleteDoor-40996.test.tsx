/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40996 — a grid row's Delete through the owner's delete door.
 *
 * A member holds no `delete` grant on `sys_task` / `sys_note` (the every-member
 * set carries none, ADR-0090 D5), so the row's Delete was never offered: the
 * map's `rowDelete` row read the missing grant, and the record-level explain
 * verdict (the DATA door's delete) answers no on every row too. The owner's
 * delete door (`DELETE /api/v1/work/tasks/:id`) removes a row the caller owns
 * with no delete grant, so the grid offers such a caller Delete on the rows
 * whose `owner_id` is theirs (the `rowDeleteOwn` row, asked of the create
 * grant), and on no other row. The explain verdict is not asked for delete:
 * it answers a question about a door this Delete does not use.
 *
 * The fake explain service below answers `delete: false` for EVERY row, so a
 * grid that still folded it in would hide the owner's Delete too.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import React from 'react';

// A stable-identity permission stub (ObjectGrid carries `perms` in memo
// dependency arrays): the member, `u1`, may read, create and edit, and holds
// the delete grant only when `state.permDelete` says so.
const { permsStub, state } = vi.hoisted(() => {
  const state = { permDelete: false };
  return {
    state,
    permsStub: {
      isLoaded: true,
      userId: 'u1',
      checkField: () => true,
      getObjectApiOperations: () => undefined,
      can: (_obj: string, action: string) => (action === 'delete' ? state.permDelete : true),
    },
  };
});

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return { ...actual, usePermissions: () => permsStub };
});

import { ObjectGrid } from '../ObjectGrid';
import { __clearRecordCrudVerdictCache } from '../hooks/useRecordCrudVerdicts';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';

registerAllFields();

const OWN_ROW = { id: 't_own', title: 'My task', owner_id: 'u1' };
const EXPANDED_OWN_ROW = { id: 't_exp', title: 'My expanded task', owner_id: { id: 'u1', name: 'Ada' } };
const OTHER_ROW = { id: 't_other', title: 'Their task', owner_id: 'u2' };
const ROWS = [OWN_ROW, EXPANDED_OWN_ROW, OTHER_ROW];

const explainCalls: Array<{ operation?: string }> = [];
const apiFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  if (/\/api\/v1\/data\/[^/]+\/locks$/.test(String(input))) {
    const ids: string[] = JSON.parse(String(init?.body ?? '{}')).recordIds ?? [];
    return { ok: true, status: 200, json: async () => ({ records: ids.map((recordId) => ({ recordId, locked: false })) }) } as unknown as Response;
  }
  const body = JSON.parse(String(init?.body ?? '{}')) as { operation?: string; recordIds?: string[] };
  explainCalls.push(body);
  // The data door's delete is refused on every row; update is allowed.
  const visible = body.operation !== 'delete';
  return {
    ok: true,
    status: 200,
    json: async () => ({
      allowed: true,
      operation: body.operation,
      layers: [],
      records: (body.recordIds ?? []).map((recordId) => ({ recordId, visible })),
    }),
  } as unknown as Response;
};

function renderGrid(objectName: string, onDelete = vi.fn()) {
  const dataSource: any = {
    getObjectSchema: async (name: string) => ({
      name,
      fields: {
        id: { type: 'text' },
        title: { type: 'text', label: 'Title' },
        owner_id: { type: 'lookup', reference: 'sys_user', label: 'Owner' },
      },
    }),
  };
  const schema: any = {
    type: 'object-grid',
    objectName,
    columns: [{ field: 'title', label: 'Title' }],
    data: { provider: 'value', items: ROWS },
    pageSize: 500,
  };
  render(
    <ActionProvider>
      <SchemaRendererProvider dataSource={dataSource} apiFetch={apiFetch}>
        <ObjectGrid schema={schema} dataSource={dataSource} onEdit={() => {}} onDelete={onDelete} onBulkDelete={() => {}} />
      </SchemaRendererProvider>
    </ActionProvider>,
  );
  return onDelete;
}

/** Reach for the row's actions, let the verdicts land, then read its kebab. */
async function rowOffersDelete(label: string): Promise<boolean> {
  const row = screen.getByText(label).closest('tr');
  const trigger = row?.querySelector('[data-testid="row-action-trigger"]') as HTMLElement | null;
  if (!trigger) return false;
  await userEvent.hover(trigger);
  await act(async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  });
  await userEvent.click(trigger);
  const offered = screen.queryAllByTestId('row-action-builtin-delete').length > 0;
  await userEvent.keyboard('{Escape}');
  return offered;
}

beforeEach(() => {
  explainCalls.length = 0;
  state.permDelete = false;
  __clearRecordCrudVerdictCache();
});
afterEach(() => {
  cleanup();
});

describe('a grid row offers Delete through the owner door on the member\'s own task (objectstack#40996)', () => {
  it("the member's own task offers Delete — stored or expanded owner — and another member's does not", async () => {
    renderGrid('sys_task');
    await waitFor(() => expect(screen.getByText(OWN_ROW.title)).toBeInTheDocument());
    expect(await rowOffersDelete(OWN_ROW.title)).toBe(true);
    expect(await rowOffersDelete(EXPANDED_OWN_ROW.title)).toBe(true);
    expect(await rowOffersDelete(OTHER_ROW.title)).toBe(false);
    // The data door's verdict is not asked about delete: the door decides.
    expect(explainCalls.some((c) => c.operation === 'delete')).toBe(false);
  });

  it("pressing the owner's Delete hands the row to the host's delete", async () => {
    const onDelete = renderGrid('sys_note');
    await waitFor(() => expect(screen.getByText(OWN_ROW.title)).toBeInTheDocument());
    const trigger = screen.getByText(OWN_ROW.title).closest('tr')!.querySelector('[data-testid="row-action-trigger"]') as HTMLElement;
    await userEvent.click(trigger);
    await userEvent.click(screen.getByTestId('row-action-builtin-delete'));
    await waitFor(() => expect(onDelete).toHaveBeenCalledTimes(1));
    expect(onDelete.mock.calls[0][0]).toMatchObject({ id: OWN_ROW.id });
  });

  it('CONTROL: an object with no owner door offers the member no Delete, on their own rows either', async () => {
    renderGrid('showcase_project');
    await waitFor(() => expect(screen.getByText(OWN_ROW.title)).toBeInTheDocument());
    expect(await rowOffersDelete(OWN_ROW.title)).toBe(false);
    expect(await rowOffersDelete(OTHER_ROW.title)).toBe(false);
  });

  it('CONTROL: with the delete grant the generic Delete stands, and it still follows the record verdict', async () => {
    state.permDelete = true;
    renderGrid('sys_task');
    await waitFor(() => expect(screen.getByText(OWN_ROW.title)).toBeInTheDocument());
    // The fake explain refuses the data door's delete on every row, and the
    // generic Delete reads it: no row offers it, the owner's included.
    expect(await rowOffersDelete(OWN_ROW.title)).toBe(false);
    expect(explainCalls.some((c) => c.operation === 'delete')).toBe(true);
  });
});
