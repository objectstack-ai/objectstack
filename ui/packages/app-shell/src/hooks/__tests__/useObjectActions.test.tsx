/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Regression coverage for the delete handler's error feedback (double-toast fix).
 *
 * useObjectActions runs its handlers on an ActionRunner seeded with `onToast`
 * (ObjectView passes its console toastHandler). The delete handler surfaces
 * failures with its own contextual `toast.error` (label + description, or the
 * bulk succeeded/failed summary). It must therefore return WITHOUT an `error`
 * key — otherwise ActionRunner.handlePostExecution toasts the error a SECOND
 * time and the user sees the same delete failure twice.
 *
 * These tests wire `onToast` to the same sonner sink the handler uses (exactly
 * as ObjectView's real toastHandler does) and assert the user sees ONE toast.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const navigateSpy = vi.fn();
vi.mock('react-router-dom', () => ({
  useNavigate: () => navigateSpy,
  useHref: (to: string) => to,
  useParams: () => ({ appName: 'crm' }),
}));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    // Echo the interpolated defaultValue so assertions read naturally; fall
    // back to the key when a test doesn't provide one.
    t: (key: string, opts?: Record<string, any>) => (opts?.defaultValue ?? key),
  }),
}));

// Spy on the toast sink. Both the handler's direct call AND the runner's
// onToast bridge funnel here in the real app, so the call count is exactly
// what the user sees.
vi.mock('sonner', () => {
  const fn: any = vi.fn();
  fn.error = vi.fn();
  fn.success = vi.fn();
  return { toast: fn };
});

import { toast } from 'sonner';
import * as React from 'react';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { OWN_ROW_DELETE_DOORS } from '@object-ui/core';
import { ownRowDeleteDoorOf, useObjectActions } from '../useObjectActions';
import type { ActionResult, ConfirmationHandler } from '@object-ui/core';

// Mirror ObjectView's real toastHandler: route the runner's post-execution
// toast into the same sonner sink the handler uses directly.
const onToast = (message: string, options?: { type?: string }) => {
  if (options?.type === 'error') (toast as any).error(message);
  else (toast as any).success(message);
};

const onConfirm = async () => true;

beforeEach(() => {
  navigateSpy.mockReset();
  (toast as any).mockClear?.();
  (toast as any).error.mockClear();
  (toast as any).success.mockClear();
});

function setup(dataSource: any) {
  return renderHook(() =>
    useObjectActions({
      objectName: 'mtc_lead',
      objectLabel: '线索',
      dataSource,
      onConfirm,
      onToast,
    }),
  );
}

describe('useObjectActions — delete handler toast de-duplication', () => {
  it('a failed single delete surfaces EXACTLY ONE error toast (not two)', async () => {
    const dataSource = {
      delete: vi.fn().mockRejectedValue(
        new Error('RECORD_LOCKED: record is locked while an approval is in progress'),
      ),
    };
    const { result } = setup(dataSource);

    let res: any;
    await act(async () => {
      res = await result.current.deleteRecord('lead-1');
    });

    // The handler owns the (richer) failure toast; the runner must stay quiet.
    expect((toast as any).error).toHaveBeenCalledTimes(1);
    // And it's the contextual "deleteFailed" toast (with the error as its
    // description), not the runner's bare error string — i18n is stubbed here,
    // so the key stands in for the interpolated label.
    expect((toast as any).error).toHaveBeenCalledWith(
      'objectActions.deleteFailed',
      expect.objectContaining({ description: expect.stringContaining('RECORD_LOCKED') }),
    );
    // Returning without `error` is exactly what suppresses the runner's toast.
    expect(res).toEqual({ success: false });
  });

  it('a successful delete surfaces one success toast and no error toast', async () => {
    const dataSource = { delete: vi.fn().mockResolvedValue(undefined) };
    const { result } = setup(dataSource);

    await act(async () => {
      await result.current.deleteRecord('lead-1');
    });

    expect((toast as any).success).toHaveBeenCalledTimes(1);
    expect((toast as any).error).not.toHaveBeenCalled();
  });

  it('a partial bulk delete surfaces EXACTLY ONE error toast carrying the summary', async () => {
    // One id succeeds, one rejects → "1 deleted, 1 failed" summary toast only.
    const dataSource = {
      delete: vi
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('boom')),
    };
    const { result } = setup(dataSource);

    let res: any;
    await act(async () => {
      res = await result.current.execute({
        type: 'delete',
        params: { records: [{ id: 'a' }, { id: 'b' }] },
      } as any);
    });

    expect((toast as any).error).toHaveBeenCalledTimes(1);
    expect(res).toEqual({ success: false });
  });
});

// objectui#11695 — the delete asks with the shared copy's title and Delete
// label, flagged destructive, through the host's confirm handler, ONCE; the
// runner's own confirm step is not asked a second time.
describe('useObjectActions — the delete confirmation names what it deletes (objectui#11695)', () => {
  function setupCopy(
    dataSource: { delete: ReturnType<typeof vi.fn> },
    onConfirmSpy: ConfirmationHandler,
  ) {
    return renderHook(() =>
      useObjectActions({
        objectName: 'crm_product',
        objectLabel: 'Product',
        dataSource,
        onConfirm: onConfirmSpy,
        onToast,
      }),
    );
  }

  it('one record: asks once with the title, the Delete label and `destructive`, then deletes', async () => {
    const dataSource = { delete: vi.fn().mockResolvedValue(undefined) };
    const confirmSpy = vi.fn().mockResolvedValue(true);
    const { result } = setupCopy(dataSource, confirmSpy);

    await act(async () => {
      await result.current.deleteRecord('p1', { id: 'p1', name: 'QA Widget 0' });
    });

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(confirmSpy).toHaveBeenCalledWith('objectActions.deleteConfirmQuestion', {
      title: 'objectActions.deleteConfirmTitle',
      confirmText: 'objectActions.deleteConfirmButton',
      destructive: true,
    });
    expect(dataSource.delete).toHaveBeenCalledWith('crm_product', 'p1', { onRecycleBinEntry: expect.any(Function) });
  });

  it('a batch: asks ONCE for all of them with the counting title, then deletes each', async () => {
    const dataSource = { delete: vi.fn().mockResolvedValue(undefined) };
    const confirmSpy = vi.fn().mockResolvedValue(true);
    const { result } = setupCopy(dataSource, confirmSpy);

    await act(async () => {
      await result.current.deleteRecords([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
    });

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(confirmSpy).toHaveBeenCalledWith('console.objectView.bulkDeleteQuestion', {
      title: 'objectActions.bulkDeleteConfirmTitle',
      confirmText: 'objectActions.deleteConfirmButton',
      destructive: true,
    });
    expect(dataSource.delete).toHaveBeenCalledTimes(3);
  });

  it('a cancel deletes nothing and returns what the runner\'s cancel returned', async () => {
    const dataSource = { delete: vi.fn().mockResolvedValue(undefined) };
    const confirmSpy = vi.fn().mockResolvedValue(false);
    const { result } = setupCopy(dataSource, confirmSpy);

    let one: ActionResult | undefined;
    let many: ActionResult | undefined;
    await act(async () => {
      one = await result.current.deleteRecord('p1', { id: 'p1', name: 'QA Widget 0' });
      many = await result.current.deleteRecords([{ id: 'a' }, { id: 'b' }]);
    });

    expect(confirmSpy).toHaveBeenCalledTimes(2);
    expect(dataSource.delete).not.toHaveBeenCalled();
    expect(one).toEqual({ success: false, error: 'Action cancelled by user' });
    expect(many).toEqual({ success: false, error: 'Action cancelled by user' });
  });
});

/**
 * objectstack#40996 — a member with no `delete` grant on `sys_task` deletes
 * the tasks they own through `client.work.tasks.delete` (the grid and the list
 * offer them Delete on those rows alone); the data door is never called for
 * them. With the delete grant, and on an object with no owner door, the data
 * door deletes as before.
 */
describe('useObjectActions — the owner door for a member\'s own task (objectstack#40996)', () => {
  function member(objects: MePermissionsAuthenticatedResponse['objects']): MePermissionsAuthenticatedResponse {
    return {
      authenticated: true, userId: 'u1', tenantId: null, positions: [], hasAnyQueue: false,
      objectsUsingQueues: [], permissionSets: [], objects, fields: {},
    };
  }
  const GRANTS = { allowRead: true, allowCreate: true, allowEdit: true };

  function doorDataSource() {
    const tasks = { delete: vi.fn(async (id: string) => ({ id, deleted: true })) };
    const notes = { delete: vi.fn(async (id: string) => ({ id, deleted: true })) };
    return {
      tasks,
      notes,
      dataSource: { delete: vi.fn(async () => true), getClient: () => ({ work: { tasks, notes } }) },
    };
  }

  function setupAs(objectName: string, perms: MePermissionsAuthenticatedResponse, dataSource: any) {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <MePermissionsProvider initialPermissions={perms}>{children}</MePermissionsProvider>
    );
    return renderHook(
      () => useObjectActions({ objectName, objectLabel: 'Task', dataSource, onConfirm, onToast }),
      { wrapper },
    );
  }

  it('one task and a batch of tasks go through work.tasks.delete, never the data door', async () => {
    const { tasks, notes, dataSource } = doorDataSource();
    const { result } = setupAs('sys_task', member({ sys_task: GRANTS }), dataSource);
    await act(async () => {
      await result.current.deleteRecord('t1', { id: 't1', owner_id: 'u1' });
    });
    await act(async () => {
      await result.current.deleteRecords([{ id: 't2', owner_id: 'u1' }, { id: 't3', owner_id: 'u1' }]);
    });
    expect(tasks.delete.mock.calls.map((c) => c[0])).toEqual(['t1', 't2', 't3']);
    expect(notes.delete).not.toHaveBeenCalled();
    expect(dataSource.delete).not.toHaveBeenCalled();
  });

  it('a note goes through work.notes.delete', async () => {
    const { tasks, notes, dataSource } = doorDataSource();
    const { result } = setupAs('sys_note', member({ sys_note: GRANTS }), dataSource);
    await act(async () => {
      await result.current.deleteRecord('n1', { id: 'n1', owner_id: 'u1' });
    });
    expect(notes.delete).toHaveBeenCalledWith('n1');
    expect(tasks.delete).not.toHaveBeenCalled();
    expect(dataSource.delete).not.toHaveBeenCalled();
  });

  it('CONTROL: with the delete grant on sys_task, the data door deletes', async () => {
    const { tasks, dataSource } = doorDataSource();
    const { result } = setupAs('sys_task', member({ sys_task: { ...GRANTS, allowDelete: true } }), dataSource);
    await act(async () => {
      await result.current.deleteRecord('t1', { id: 't1', owner_id: 'u1' });
    });
    expect(dataSource.delete).toHaveBeenCalledWith('sys_task', 't1', { onRecycleBinEntry: expect.any(Function) });
    expect(tasks.delete).not.toHaveBeenCalled();
  });

  it('CONTROL: an object with no owner door uses the generic delete, grant or not', async () => {
    const { tasks, notes, dataSource } = doorDataSource();
    const { result } = setupAs('crm_lead', member({ crm_lead: GRANTS }), dataSource);
    await act(async () => {
      await result.current.deleteRecord('l1', { id: 'l1', owner_id: 'u1' });
    });
    expect(dataSource.delete).toHaveBeenCalledWith('crm_lead', 'l1', { onRecycleBinEntry: expect.any(Function) });
    expect(tasks.delete).not.toHaveBeenCalled();
    expect(notes.delete).not.toHaveBeenCalled();
  });

  it('every object with an owner door has a client door, and no other object does', () => {
    for (const objectName of Object.keys(OWN_ROW_DELETE_DOORS)) {
      expect(ownRowDeleteDoorOf(doorDataSource().dataSource, objectName), objectName).toBeTypeOf('function');
    }
    expect(ownRowDeleteDoorOf(doorDataSource().dataSource, 'crm_lead')).toBeUndefined();
    // A data source with no client serving `work` finds no door.
    expect(ownRowDeleteDoorOf({ delete: vi.fn() }, 'sys_task')).toBeUndefined();
  });
});
