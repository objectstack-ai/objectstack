/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44500: an action's `disabled` is asked once per SELECTED RECORD,
 * with that record in scope, by the rule the row menu uses.
 *
 * A list page has no record of its own, so a record-reading `disabled` judged
 * against the page faults (refusing every record), and on a record page's
 * related list it reads the PAGE's record (running a locked row, or refusing an
 * unlocked one). These drive the real grid through a real ActionProvider and
 * assert which records the server is asked about.
 */

import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return {
    ...actual,
    usePermissions: () => ({ isLoaded: false, checkField: () => true, getObjectApiOperations: () => undefined, can: () => true }),
  };
});

import { ObjectGrid } from '../ObjectGrid';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider, PredicateScopeProvider } from '@object-ui/react';

registerAllFields();

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn() as any;
  }
});

const LOCKED = { id: 'r1', name: 'Plan A', locked: true };
const OPEN = { id: 'r2', name: 'Plan B', locked: false };

const PUSH = {
  name: 'push_down',
  label: 'Push plan',
  type: 'api',
  target: '/api/v1/plans/push',
  recordIdParam: 'planId',
  disabled: 'record.locked == true',
  disabledReason: 'Unlock the plan first.',
};

const PER_RECORD = { bulkActions: ['push_down'] };
const AGGREGATE = {
  bulkActionDefs: [{ name: 'push_down', label: 'Push plan', operation: 'custom', execution: 'aggregate' }],
};

let fetchMock: ReturnType<typeof vi.fn>;

async function selectAll(opts: {
  action?: Record<string, unknown>;
  schema?: Record<string, unknown>;
  rows?: Array<Record<string, unknown>>;
  /** What the page hosting the grid puts in the action runner's context. */
  pageContext?: Record<string, unknown>;
  /** The ambient predicate scope (`features`, `current_user`). */
  scope?: Record<string, unknown>;
}) {
  const rows = opts.rows ?? [LOCKED, OPEN];
  const dataSource: any = {
    find: vi.fn(async () => ({ data: rows.map((r) => ({ ...r })), total: rows.length, hasMore: false, pageSize: 50 })),
    getObjectSchema: async (name: string) => ({
      name,
      fields: { id: { type: 'text' }, name: { type: 'text', label: 'Name' }, locked: { type: 'boolean' } },
      actions: [{ ...PUSH, ...opts.action }],
    }),
  };
  const schema: any = {
    type: 'object-grid',
    objectName: 'os_prod_plan',
    columns: [{ field: 'name', label: 'Name' }],
    pagination: { pageSize: 50 },
    ...(opts.schema ?? PER_RECORD),
  };
  render(
    <PredicateScopeProvider scope={opts.scope ?? {}}>
      <ActionProvider context={(opts.pageContext ?? {}) as any}>
        <ObjectGrid schema={schema} dataSource={dataSource} />
      </ActionProvider>
    </PredicateScopeProvider>,
  );
  await waitFor(() => expect(screen.getByText(String(rows[0].name))).toBeInTheDocument());
  await waitFor(() => expect(document.querySelector('thead [role="checkbox"]')).toBeTruthy());
  fireEvent.click(document.querySelector('thead [role="checkbox"]') as HTMLElement);
  return screen.findByTestId('bulk-action-push_down');
}

const run = async (button: HTMLElement) => {
  fireEvent.click(button);
  fireEvent.click(await screen.findByRole('button', { name: 'Run' }));
};

const bodies = () => fetchMock.mock.calls.map((c) => JSON.parse((c[1] as any).body));
const sentRecordIds = () => bodies().map((b) => b._rowRecord.id);

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    statusText: 'OK',
    headers: { get: () => 'application/json' },
    json: async () => ({ success: true }),
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a per-record bulk action whose `disabled` reads the record', () => {
  it.each([
    ['a plain list, with no record on the page', undefined],
    ['a page whose own record is not locked', { record: { id: 'p1', locked: false } }],
    ['a page whose own record is locked', { record: { id: 'p1', locked: true } }],
  ])('on %s: runs on the unlocked record only and counts the locked one as skipped', async (_label, pageContext) => {
    const button = await selectAll({ pageContext });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByTestId('bulk-skipped-notice')).toHaveTextContent('1'));
    fireEvent.click(await screen.findByRole('button', { name: 'Run' }));

    await waitFor(() => expect(screen.getByText(/Succeeded 1 \/ 1/)).toBeInTheDocument());
    expect(sentRecordIds()).toEqual(['r2']);
  });

  it('judges a faulting `disabled` as the row menu does: the record is left out', async () => {
    // `locked` is absent on Plan C, so the predicate faults for it alone.
    const button = await selectAll({ rows: [OPEN, { id: 'r3', name: 'Plan C' }] });
    await run(button);
    await waitFor(() => expect(sentRecordIds()).toEqual(['r2']));
  });

  it('counts a record once when both `visible` and `disabled` exclude it', async () => {
    const button = await selectAll({ action: { visible: 'record.locked != true' } });
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByTestId('bulk-skipped-notice')).toHaveTextContent('1'));
  });
});

describe('an aggregate bulk action whose `disabled` reads the record', () => {
  it.each([
    ['a plain list', undefined],
    ['a page whose own record is not locked', { record: { id: 'p1', locked: false } }],
    ['a page whose own record is locked', { record: { id: 'p1', locked: true } }],
  ])('on %s: the one call carries only the records that passed', async (_label, pageContext) => {
    await run(await selectAll({ schema: AGGREGATE, pageContext }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(bodies()[0]._selectedIds).toEqual(['r2']);
  });
});

describe('a selection the action is disabled for as a whole', () => {
  const allLocked = [LOCKED, { ...OPEN, locked: true }];

  it('greys the button, gives the declared reason, and does not open the dialog', async () => {
    const button = await selectAll({ rows: allLocked });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription('Unlock the plan first.');
    fireEvent.click(button);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('greys the item of the selection context menu too', async () => {
    await selectAll({ rows: allLocked });
    fireEvent.contextMenu(screen.getByText('Plan A'));
    const item = await screen.findByTestId('row-context-bulk-push_down');
    expect(item).toHaveAttribute('aria-disabled', 'true');
    expect(within(item).getByText('Unlock the plan first.')).toBeInTheDocument();
  });

  it('CONTROL: a selection `visible` excludes as a whole still has no button', async () => {
    await expect(
      selectAll({ rows: allLocked, action: { disabled: undefined, visible: 'record.locked != true' } }),
    ).rejects.toThrow(/bulk-action-push_down/);
  });
});

describe('a bulk action whose `disabled` reads no record', () => {
  const action = { disabled: 'features.frozen == true' };

  it('TRUE in scope: the button is grey', async () => {
    const button = await selectAll({ action, scope: { features: { frozen: true } } });
    expect(button).toBeDisabled();
  });

  it('`disabled: true` is the same gate', async () => {
    expect(await selectAll({ action: { disabled: true } })).toBeDisabled();
  });

  it('CONTROL: FALSE in scope and on the page runs on every record', async () => {
    const features = { frozen: false };
    await run(await selectAll({ action, scope: { features }, pageContext: { features } }));
    await waitFor(() => expect(sentRecordIds().sort()).toEqual(['r1', 'r2']));
  });

  it.each([
    [true, 0],
    [false, 2],
  ])('CONTROL: a key only the page binds is still the runner\'s to answer (%s)', async (frozen, calls) => {
    const button = await selectAll({ action: { disabled: 'pageState.frozen == true' }, pageContext: { pageState: { frozen } } });
    expect(button).toBeEnabled();
    await run(button);
    await waitFor(() => expect(screen.getByText(new RegExp(`Succeeded ${calls} / 2`))).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(calls);
  });
});
