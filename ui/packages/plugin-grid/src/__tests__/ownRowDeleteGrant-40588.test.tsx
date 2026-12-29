/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40588 (ADR-0148 D2) — a grid whose caller holds `allowDeleteOwn`
 * and no `allowDelete` offers Delete on the rows they own, and on no other.
 *
 * The delete goes through the data door, so the record-level explain verdict is
 * asked as for any Delete, and a row it refuses offers none. The owner is asked
 * of the server whether or not a column shows it. The bulk Delete acts on the
 * caller's own rows among the ticked ones and says how many it leaves out; it is
 * not offered over "select all N matching". A caller with `allowDelete` sees
 * what they saw before.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, act, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import React from 'react';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';
import { ObjectGrid } from '../ObjectGrid';
import { __clearRecordCrudVerdictCache } from '../hooks/useRecordCrudVerdicts';

registerAllFields();
beforeAll(() => {
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = vi.fn() as any;
});

const OBJECT = 'crm_expense';
const MINE = { id: 'e_mine', title: 'My taxi', owner_id: 'u1' };
const MINE_TOO = { id: 'e_mine2', title: 'My lunch', owner_id: { id: 'u1', name: 'Ada' } };
const THEIRS = { id: 'e_theirs', title: 'Their hotel', owner_id: 'u2' };
const ROWS = [MINE, MINE_TOO, THEIRS];

const OWN = { allowRead: true, allowCreate: true, allowEdit: true, allowDeleteOwn: true, allowRestoreOwnDeleted: true };
const FULL = { ...OWN, allowDelete: true };

/** Record ids whose delete the server's explain verdict refuses. */
let refused: Set<string>;
const explained: Array<{ operation?: string }> = [];
const apiFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const body = JSON.parse(String(init?.body ?? '{}')) as { operation?: string; recordIds?: string[] };
  const ids = body.recordIds ?? [];
  const json = /\/locks$/.test(String(input))
    ? { records: ids.map((recordId) => ({ recordId, locked: false })) }
    : (explained.push(body), {
        allowed: true,
        operation: body.operation,
        layers: [],
        records: ids.map((recordId) => ({ recordId, visible: body.operation !== 'delete' || !refused.has(recordId) })),
      });
  return { ok: true, status: 200, json: async () => json } as unknown as Response;
};

interface Setup {
  grants: Record<string, unknown>;
  object?: Record<string, unknown>;
  schema?: Record<string, unknown>;
  total?: number;
  /** Owns every row, in place of the rows' own owners. */
  owner?: string;
}

async function mount({ grants, object, schema, total = ROWS.length, owner }: Setup) {
  const onBulkDelete = vi.fn();
  const dataSource: any = {
    find: vi.fn(async () => ({ data: ROWS.map((r) => ({ ...r, ...(owner ? { owner_id: owner } : {}) })), total, hasMore: total > ROWS.length, pageSize: 50 })),
    delete: vi.fn(async () => ({ success: true })),
    update: vi.fn(async () => ({ success: true })),
    getObjectSchema: async () => ({
      name: OBJECT,
      fields: { id: { type: 'text' }, title: { type: 'text', label: 'Title' }, owner_id: { type: 'lookup', reference: 'sys_user' } },
      ...object,
    }),
  };
  const permissions: MePermissionsAuthenticatedResponse = {
    authenticated: true, userId: 'u1', tenantId: null, positions: [], hasAnyQueue: false,
    objectsUsingQueues: [], permissionSets: [], objects: { [OBJECT]: grants as never }, fields: {},
  };
  render(
    <MePermissionsProvider initialPermissions={permissions}>
      <ActionProvider>
        <SchemaRendererProvider dataSource={dataSource} apiFetch={apiFetch}>
          <ObjectGrid
            schema={{ type: 'object-grid', objectName: OBJECT, columns: [{ field: 'title', label: 'Title' }], pagination: { pageSize: 50 }, ...schema } as any}
            dataSource={dataSource}
            onEdit={() => {}}
            onDelete={() => {}}
            onBulkDelete={onBulkDelete}
          />
        </SchemaRendererProvider>
      </ActionProvider>
    </MePermissionsProvider>,
  );
  await waitFor(() => expect(screen.getByText(MINE.title)).toBeInTheDocument());
  return { dataSource, onBulkDelete };
}

async function rowOffersDelete(label: string): Promise<boolean> {
  const trigger = screen.getByText(label).closest('tr')?.querySelector('[data-testid="row-action-trigger"]') as HTMLElement | null;
  if (!trigger) return false;
  await userEvent.hover(trigger);
  await act(async () => {
    for (let i = 0; i < 5; i++) {
      // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- yields macrotasks so a verdict that would hide Delete has landed
      await new Promise((r) => setTimeout(r, 0));
    }
  });
  await userEvent.click(trigger);
  const offered = screen.queryAllByTestId('row-action-builtin-delete').length > 0;
  await userEvent.keyboard('{Escape}');
  return offered;
}

/** Tick the rows by their place in {@link ROWS}; checkbox 0 is the header's. */
async function tick(...rows: Array<{ id: string }>) {
  const boxes = () => Array.from(document.querySelectorAll('[role="checkbox"]')) as HTMLElement[];
  await waitFor(() => expect(boxes().length).toBeGreaterThan(ROWS.length));
  for (const row of rows) fireEvent.click(boxes()[ROWS.findIndex((r) => r.id === row.id) + 1]);
}

const pressBulkDelete = async () => fireEvent.click(await screen.findByTestId('bulk-action-delete'));
const lastSelect = (dataSource: any): string[] => dataSource.find.mock.calls.at(-1)[1].$select;

beforeEach(() => {
  refused = new Set();
  explained.length = 0;
  __clearRecordCrudVerdictCache();
});
afterEach(cleanup);

describe('row Delete on the allowDeleteOwn grant (objectstack#40588)', () => {
  it("is offered on the caller's own rows and on no other, asked of the server's verdict", async () => {
    const { dataSource } = await mount({ grants: OWN });
    expect(await rowOffersDelete(MINE.title)).toBe(true);
    expect(await rowOffersDelete(MINE_TOO.title)).toBe(true);
    expect(await rowOffersDelete(THEIRS.title)).toBe(false);
    expect(explained.some((call) => call.operation === 'delete')).toBe(true);
    // No column shows the owner, and the rows are told by it.
    expect(lastSelect(dataSource)).toContain('owner_id');
  });

  it("follows the server's verdict on the caller's own row", async () => {
    refused.add(MINE.id);
    await mount({ grants: OWN });
    expect(await rowOffersDelete(MINE.title)).toBe(false);
    expect(await rowOffersDelete(MINE_TOO.title)).toBe(true);
  });

  it.each([
    ['an object whose records have no owner', { fields: { id: { type: 'text' }, title: { type: 'text' } } }],
    ['a detail object its master controls', { sharingModel: 'controlled_by_parent' }],
    ['an object that turns Delete off', { userActions: { delete: false } }],
  ])('is not offered on %s', async (_name, object) => {
    await mount({ grants: OWN, object });
    expect(await rowOffersDelete(MINE.title)).toBe(false);
    expect(await rowOffersDelete(THEIRS.title)).toBe(false);
  });

  it('CONTROL: allowDelete offers it on every row and asks for no owner; neither grant offers none', async () => {
    const { dataSource } = await mount({ grants: FULL });
    expect(await rowOffersDelete(MINE.title)).toBe(true);
    expect(await rowOffersDelete(THEIRS.title)).toBe(true);
    expect(lastSelect(dataSource)).not.toContain('owner_id');
    cleanup();
    await mount({ grants: { allowRead: true, allowEdit: true } });
    expect(await rowOffersDelete(MINE.title)).toBe(false);
  });
});

describe('bulk Delete on the allowDeleteOwn grant (objectstack#40588)', () => {
  it("hands the host the caller's own rows as they are, with nothing to report", async () => {
    const { onBulkDelete } = await mount({ grants: OWN });
    await tick(MINE, MINE_TOO);
    await pressBulkDelete();
    await waitFor(() => expect(onBulkDelete).toHaveBeenCalledTimes(1));
    expect(onBulkDelete.mock.calls[0][0].map((r: any) => r.id)).toEqual([MINE.id, MINE_TOO.id]);
    expect(screen.queryByTestId('bulk-not-owned-notice')).toBeNull();
  });

  it('on a mixed selection says how many are not the caller\'s, and deletes the rest alone', async () => {
    const { dataSource, onBulkDelete } = await mount({ grants: OWN });
    await tick(MINE, THEIRS);
    await pressBulkDelete();
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByTestId('bulk-not-owned-notice')).toHaveTextContent(/^1 selected record/);
    expect(within(dialog).queryByTestId('bulk-skipped-notice')).toBeNull();
    const listed = within(dialog).getByText(new RegExp(MINE.title));
    expect(within(dialog).getByText(/^1 record.* will be deleted\.$/)).toBeInTheDocument();
    // Under the list: above it, the list would read as the records left out.
    expect(listed.compareDocumentPosition(within(dialog).getByTestId('bulk-not-owned-notice')))
      .toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(within(dialog).queryByText(new RegExp(THEIRS.title))).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: /confirm|delete|run/i }));
    await waitFor(() => expect(dataSource.delete).toHaveBeenCalledTimes(1));
    expect(dataSource.delete.mock.calls[0].slice(0, 2)).toEqual([OBJECT, MINE.id]);
    expect(onBulkDelete).not.toHaveBeenCalled();
  });

  it('where none of the selected records is the caller\'s, says only that, and cannot be run', async () => {
    const { dataSource } = await mount({ grants: OWN, owner: 'u2' });
    await tick(MINE, THEIRS);
    await pressBulkDelete();
    const dialog = await screen.findByRole('dialog', { description: /^2 selected record.* are not owned by you/ });
    expect(within(dialog).queryByText(/will be deleted|Affected records/)).toBeNull();
    expect(within(dialog).queryByRole('list')).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Delete' })).toBeDisabled();
    expect(dataSource.delete).not.toHaveBeenCalled();
  });

  it('counts a row its own predicate holds back apart from the rows of others', async () => {
    await mount({ grants: OWN, object: { userActions: { delete: { visibleWhen: "record.title != 'My lunch'" } } } });
    await tick(MINE, MINE_TOO, THEIRS);
    await pressBulkDelete();
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByTestId('bulk-not-owned-notice')).toHaveTextContent(/^1 selected record/);
    expect(within(dialog).getByTestId('bulk-skipped-notice')).toHaveTextContent(/^1 selected record/);
  });

  it('is not offered over every matching record: no escalation where Delete is all the bar offers', async () => {
    await mount({ grants: OWN, total: 40 });
    await tick(...ROWS);
    expect(await screen.findByTestId('bulk-action-delete')).toBeInTheDocument();
    expect(screen.queryByTestId('bulk-select-all-matching')).toBeNull();
  });

  it('where the bar offers another action, the escalation stays and turns Delete off, with the reason', async () => {
    const bulkActionDefs = [{ name: 'close', label: 'Close', operation: 'update', patch: { title: 'x' } }];
    await mount({ grants: OWN, total: 40, schema: { bulkActions: ['delete'], bulkActionDefs } });
    await tick(...ROWS);
    await waitFor(() => expect(screen.getByTestId('bulk-action-delete')).toBeEnabled());
    fireEvent.click(await screen.findByTestId('bulk-select-all-matching'));
    await waitFor(() => expect(screen.getByTestId('bulk-action-delete')).toBeDisabled());
    expect(screen.getAllByTestId('bulk-action-delete')).toHaveLength(1);
    expect(screen.getByTestId('bulk-action-delete')).toHaveAccessibleDescription(
      "Can't delete with all records selected: some may not be owned by you.",
    );
    expect(screen.getByTestId('bulk-action-close')).toBeEnabled();
  });

  it('CONTROL: allowDelete deletes the whole selection and keeps the escalation', async () => {
    const { onBulkDelete } = await mount({ grants: FULL, total: 40 });
    await tick(...ROWS);
    expect(await screen.findByTestId('bulk-select-all-matching')).toBeInTheDocument();
    await pressBulkDelete();
    await waitFor(() => expect(onBulkDelete).toHaveBeenCalledTimes(1));
    expect(onBulkDelete.mock.calls[0][0]).toHaveLength(3);
  });
});
