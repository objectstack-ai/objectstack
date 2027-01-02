// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47919 — the read behind Home's "Waiting for your answer": the
 * person's own pending requests that carry the server's mark, each with the
 * title the approvals service resolves.
 */

// Pay the source's dynamic import at collection, never inside a case's clocked
// window (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', email: 'u1@example.com' } }),
}));
const perms = { isLoaded: true, can: (_object: string, _action: string) => true };
vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => perms,
}));
const find = vi.fn();
const adapter = { find };
vi.mock('../../providers/AdapterProvider', () => ({ useAdapter: () => adapter }));

import { notifyDataChanged } from '@object-ui/react';
import { __markFirstPainted } from '../sharedUserFeeds';
import { __resetInfoRequestedOfMe, useInfoRequestedOfMe } from '../useInfoRequestedOfMe';

const ROW = { id: 'r1', display_title: 'Expense', created_at: '2026-12-01T00:00:00Z', info_requested_at: '2027-01-01T08:00:00Z' };
let served: () => Response;

beforeEach(() => {
  __markFirstPainted();
  __resetInfoRequestedOfMe();
  perms.can = () => true;
  find.mockReset();
  find.mockResolvedValue({ data: [ROW], total: 1 });
  // The door answers the row itself, with no envelope.
  served = () => new Response(JSON.stringify({ id: 'r1', process_label: 'Expense', record_title: 'Hotel' }), { status: 200 });
  vi.stubGlobal('fetch', vi.fn(async () => served()));
});
afterEach(() => {
  cleanup();
  __resetInfoRequestedOfMe();
  vi.unstubAllGlobals();
});

describe('useInfoRequestedOfMe (objectstack#47919)', () => {
  it('asks for the person\u2019s own pending requests that wait for an answer, and names the record', async () => {
    const { result } = renderHook(() => useInfoRequestedOfMe());
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(find).toHaveBeenCalledWith('sys_approval_request', expect.objectContaining({
      $filter: { submitter_id: 'u1', status: 'pending', info_requested_at: { $null: false } },
    }));
    expect(result.current.value.total).toBe(1);
    expect(result.current.value.requests[0]).toMatchObject({
      id: 'r1', processLabel: 'Expense', recordTitle: 'Hotel',
      // When the question was asked, not when the request was submitted.
      createdAt: ROW.info_requested_at,
    });
  });

  it('a change announced on the data bus, the reply among them, reads the list again', async () => {
    const { result } = renderHook(() => useInfoRequestedOfMe());
    await waitFor(() => expect(result.current.value.total).toBe(1));
    find.mockResolvedValue({ data: [], total: 0 });
    act(() => notifyDataChanged({ objectName: 'sys_approval_request' }));
    await waitFor(() => expect(result.current.value.total).toBe(0));
  });

  it('a title that cannot be read leaves the flow\u2019s name', async () => {
    served = () => new Response('{}', { status: 500 });
    const { result } = renderHook(() => useInfoRequestedOfMe());
    await waitFor(() => expect(result.current.value.requests).toHaveLength(1));
    expect(result.current.value.requests[0]).toMatchObject({ id: 'r1', processLabel: 'Expense' });
  });

  it('a deployment without approvals has nothing waiting; a failed read is not an answer', async () => {
    find.mockRejectedValue(Object.assign(new Error('missing'), { httpStatus: 404 }));
    const { result } = renderHook(() => useInfoRequestedOfMe());
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.value.total).toBe(0);
    cleanup();
    __resetInfoRequestedOfMe();
    find.mockRejectedValue(Object.assign(new Error('down'), { httpStatus: 500 }));
    const failed = renderHook(() => useInfoRequestedOfMe());
    await waitFor(() => expect(failed.result.current.status).toBe('error'));
  });

  it('CONTROL: a person who may not read requests is asked about nothing', () => {
    perms.can = () => false;
    const { result } = renderHook(() => useInfoRequestedOfMe());
    expect(result.current).toMatchObject({ readable: false, status: 'idle' });
    expect(find).not.toHaveBeenCalled();
  });
});
