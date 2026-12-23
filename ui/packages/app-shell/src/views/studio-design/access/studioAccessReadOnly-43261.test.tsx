// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43261 — when Studio's Access pages ask the full package list.
 *
 * Whether a read-only package is defined in this deployment's code is the
 * row's `source`, which only `GET /api/v1/packages` serves, every manifest
 * whole beside it. A writable package's pages have no use for it, so they send
 * nothing; a read-only package's still name the reason.
 *
 * The real reader over a stubbed `fetch`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/lint';

vi.mock('../../../hooks/useCanAuthorMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCanAuthorMetadata: () => true,
}));

import { useStudioAccessReadOnly } from './StudioAccessSetsSection';

const CODE = 'com.example.crm';
const MARKET = 'app.acme.hr';

let requested: string[] = [];

beforeEach(() => {
  requested = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      requested.push(String(input));
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            packages: [
              { manifest: { id: CODE, name: 'CRM' }, writable: false, source: 'code' },
              { manifest: { id: MARKET, name: 'HR' }, writable: false, source: 'marketplace' },
            ],
          },
        }),
        { status: 200 },
      );
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('useStudioAccessReadOnly — the full package list is asked on a read-only package only', () => {
  it('a writable package sends no request', async () => {
    const { result } = renderHook(() => useStudioAccessReadOnly(CODE, false));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(result.current).toBeNull();
    expect(requested).toEqual([]);
  });

  it('a read-only package is told apart by the row\'s source', async () => {
    const code = renderHook(() => useStudioAccessReadOnly(CODE, true));
    await waitFor(() => expect(code.result.current).toBe('code'));
    expect(requested).toEqual(['/api/v1/packages']);

    const market = renderHook(() => useStudioAccessReadOnly(MARKET, true));
    await waitFor(() => expect(requested).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(market.result.current).toBe('installed');
  });

  it('turned writable, it stops reporting a reason and asks nothing more', async () => {
    const { result, rerender } = renderHook(({ readOnly }) => useStudioAccessReadOnly(CODE, readOnly), {
      initialProps: { readOnly: true },
    });
    await waitFor(() => expect(result.current).toBe('code'));
    rerender({ readOnly: false });
    expect(result.current).toBeNull();
    expect(requested).toEqual(['/api/v1/packages']);
  });
});
