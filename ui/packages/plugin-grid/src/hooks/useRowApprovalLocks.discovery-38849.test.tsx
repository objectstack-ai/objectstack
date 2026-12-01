/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#38849 — a list on a deployment with no approvals service sends
 * no batch lock read.
 *
 * The browser logs a failed request as an error line no script can silence, so
 * latching the 501 after the first read still left one red line per page load.
 * The server now advertises `routes.approvals` in discovery exactly when it
 * serves the approvals doors (ADR-0076 D12), and the hook reads that answer
 * through `useDiscovery` (`isRouteWithheld`):
 *
 *   1. discovery answered without the key → `probe` sends nothing (the fetch
 *      mock is never called);
 *   2. positive control: discovery answered WITH the key → the read is sent,
 *      once, to the locks door;
 *   3. discovery not answered yet → the read is sent as before (the choice the
 *      hook makes until the document lands), and a data source with no
 *      discovery at all keeps the old behaviour too.
 *
 * The grid-level pins of the read itself (one request per page, the 501
 * latch, the column fallback) stay in
 * `__tests__/ObjectGrid.cellSelection-35684.test.tsx`, unchanged.
 */
import * as React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { SchemaRendererContext } from '@object-ui/react';
import { useRowApprovalLocks, __resetApprovalsServiceLatch } from './useRowApprovalLocks';

const LOCKS_PATH = '/api/v1/approvals/records/probe/locks';

function answeringFetch() {
  return vi.fn(async (_url: unknown, init?: { body?: unknown }) => {
    const ids: string[] = JSON.parse(String(init?.body ?? '{}')).recordIds ?? [];
    return {
      ok: true,
      status: 200,
      json: async () => ({ success: true, data: { records: ids.map((id) => ({ recordId: id, locked: false })) } }),
    } as unknown as Response;
  });
}

function wrapperWith(value: Record<string, unknown>) {
  return ({ children }: { children: React.ReactNode }) => (
    <SchemaRendererContext.Provider value={value as any}>{children}</SchemaRendererContext.Provider>
  );
}

/** Render the hook over a data source whose discovery answers `doc`, and wait until it has. */
async function renderAnswered(doc: unknown, apiFetch: ReturnType<typeof answeringFetch>) {
  const getDiscovery = vi.fn(async () => doc);
  const view = renderHook(() => useRowApprovalLocks('probe'), {
    wrapper: wrapperWith({ dataSource: { getDiscovery }, apiFetch }),
  });
  await waitFor(() => expect(getDiscovery).toHaveBeenCalled());
  // Let the discovery state land before the reader selects anything.
  await act(async () => { await Promise.resolve(); });
  return view;
}

beforeEach(() => {
  __resetApprovalsServiceLatch();
});

describe('useRowApprovalLocks — discovery says whether approvals is served (objectstack#38849)', () => {
  it('sends no lock read once discovery answered without routes.approvals', async () => {
    const apiFetch = answeringFetch();
    const { result } = await renderAnswered(
      { routes: { data: '/api/v1/data', metadata: '/api/v1/meta' } },
      apiFetch,
    );
    act(() => result.current.probe(['1', '2', '3']));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(apiFetch).not.toHaveBeenCalled();
    expect(result.current.settling('1')).toBeNull();
  });

  it('control: with routes.approvals advertised the read is sent, once, to the locks door', async () => {
    const apiFetch = answeringFetch();
    const { result } = await renderAnswered(
      { routes: { data: '/api/v1/data', metadata: '/api/v1/meta', approvals: '/api/v1/approvals' } },
      apiFetch,
    );
    act(() => result.current.probe(['1', '2', '3']));
    await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(1));
    expect(String(apiFetch.mock.calls[0][0])).toBe(LOCKS_PATH);
    expect(JSON.parse(String((apiFetch.mock.calls[0][1] as RequestInit).body))).toEqual({ recordIds: ['1', '2', '3'] });
  });

  it('before discovery answers, the read goes out as it always did', async () => {
    const apiFetch = answeringFetch();
    // A discovery read that never settles inside this test.
    const getDiscovery = vi.fn(() => new Promise<unknown>(() => {}));
    const { result } = renderHook(() => useRowApprovalLocks('probe'), {
      wrapper: wrapperWith({ dataSource: { getDiscovery }, apiFetch }),
    });
    act(() => result.current.probe(['1']));
    await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(1));
  });

  it('a data source with no discovery keeps the old behaviour: the read is sent', async () => {
    const apiFetch = answeringFetch();
    const { result } = renderHook(() => useRowApprovalLocks('probe'), {
      wrapper: wrapperWith({ dataSource: {}, apiFetch }),
    });
    act(() => result.current.probe(['1']));
    await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(1));
  });
});
