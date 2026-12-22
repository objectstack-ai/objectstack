// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42688 — the package request the Setup reads send. Access
 * overview and Positions read through `useSetupPositions`, Permission sets
 * through `useSetupPermissionSets`; both downloaded the full package list,
 * every manifest whole, to keep three members per row. Each now asks the
 * summary, and still answers each package's name and writable verdict. The
 * packaged-action switch asks the same request.
 *
 * The real reader over a stubbed `fetch`; only the metadata client is a double.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';

const client = vi.hoisted(() => ({ list: async () => [] }));
vi.mock('../metadata-admin/useMetadata.js', () => ({ useMetadataClient: () => client }));

import { useSetupPositions } from './positions/useSetupPositions';
import { useSetupPermissionSets } from './permission-sets/useSetupPermissionSets';
import { useActionLedger } from './packagedActionLedger';

const ROWS = [
  { manifest: { id: 'app.acme.crm', name: 'Acme CRM', scope: 'project', namespace: 'crm' }, writable: false },
  { manifest: { id: 'com.acme.base', name: 'Base' }, writable: true },
  { manifest: { id: 'com.objectstack.setup', name: 'Setup', scope: 'system' }, writable: false },
];

const FACTS = [
  { id: 'app.acme.crm', name: 'Acme CRM', writable: false },
  { id: 'com.acme.base', name: 'Base', writable: true },
];

let asked: Array<{ url: string; cache: RequestCache | undefined }> = [];

beforeEach(() => {
  asked = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/api/v1/packages')) {
      asked.push({ url, cache: init?.cache });
      return new Response(JSON.stringify({ success: true, data: { packages: ROWS } }), { status: 200 });
    }
    if (url.includes('/data/sys_metadata_activation')) {
      return new Response(JSON.stringify({ records: [], hasMore: false }), { status: 200 });
    }
    return new Response(JSON.stringify({ success: false }), { status: 404 });
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const SUMMARY_ONLY = [{ url: '/api/v1/packages/summary', cache: 'no-cache' }];

describe('the Setup reads ask the package summary, never the full list (objectstack#42688)', () => {
  it('useSetupPositions (Access overview, Positions)', async () => {
    const { result } = renderHook(() => useSetupPositions({ canWrite: false }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(asked).toEqual(SUMMARY_ONLY);
    expect([...result.current.packages!.values()]).toEqual(FACTS);
  });

  it('useSetupPermissionSets (Permission sets)', async () => {
    const { result } = renderHook(() => useSetupPermissionSets());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(asked).toEqual(SUMMARY_ONLY);
    expect([...result.current.packages!.values()]).toEqual(FACTS);
  });

  it('useActionLedger: a switch for an app package, none for a kernel one', async () => {
    const app = renderHook(() => useActionLedger('app.acme.crm'));
    await waitFor(() => expect(app.result.current.offered).toBe(true));
    expect(asked).toEqual(SUMMARY_ONLY);
    const kernel = renderHook(() => useActionLedger('com.objectstack.setup'));
    await waitFor(() => expect(asked).toHaveLength(2));
    await waitFor(() => expect(kernel.result.current.offered).toBe(false));
  });
});
