// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42688 — `fetchPackageSummaries`, over a stubbed `fetch`:
 *
 *  - it asks `GET /api/v1/packages/summary` with `cache: 'no-cache'`, so the
 *    browser revalidates its stored answer, and never the full list;
 *  - the entry it answers carries the name, the namespace and the served
 *    writable verdict, kernel packages left out, as `fetchPackages` does;
 *  - a read asked after a package write is never answered by a request sent
 *    before it, whatever is still on the wire;
 *  - a refusal reaches the caller as the server's sentence.
 *
 * The server's half (the `ETag`, the `304`) is pinned in
 * `packages/runtime/src/domains/packages-summary-read-42129.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchPackageSummaries } from './packageSummaryRead';

const answer = (packages: unknown[]) =>
  new Response(JSON.stringify({ success: true, data: { packages } }), { status: 200 });

const CRM = { manifest: { id: 'app.acme.crm', name: 'Acme CRM', scope: 'project', namespace: 'crm' }, writable: false };
const BASE = { manifest: { id: 'com.acme.base', name: 'Base' }, writable: true };
const SETUP = { manifest: { id: 'com.objectstack.setup', name: 'Setup', scope: 'system' }, writable: false };

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(async () => answer([SETUP, CRM, BASE]));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const reads = () =>
  fetchMock.mock.calls.map(([input, init]) => ({ url: String(input), cache: (init as RequestInit | undefined)?.cache }));

describe('fetchPackageSummaries (objectstack#42688)', () => {
  it('asks the summary, revalidated, and answers the entries the full list would', async () => {
    const entries = await fetchPackageSummaries();
    expect(reads()).toEqual([{ url: '/api/v1/packages/summary', cache: 'no-cache' }]);
    expect(entries).toEqual([
      { id: 'app.acme.crm', name: 'Acme CRM', writable: false, namespace: 'crm' },
      { id: 'com.acme.base', name: 'Base', writable: true, namespace: 'base' },
    ]);
  });

  it('a read asked after a write is its own request, even while an earlier one is on the wire', async () => {
    let release!: (res: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => { release = resolve; }));
    const before = fetchPackageSummaries();
    // A package is written here: the server's list now names one more.
    const NEW = { manifest: { id: 'com.acme.fresh', name: 'Fresh' }, writable: true };
    fetchMock.mockImplementationOnce(async () => answer([CRM, NEW]));
    const after = await fetchPackageSummaries();
    release(answer([CRM]));
    expect(after.map((p) => p.id)).toEqual(['app.acme.crm', 'com.acme.fresh']);
    expect((await before).map((p) => p.id)).toEqual(['app.acme.crm']);
    expect(reads()).toHaveLength(2);
  });

  it('rejects with the server\'s sentence, or the status when there is none', async () => {
    fetchMock.mockImplementationOnce(async () => new Response(JSON.stringify({
      success: false,
      error: { code: 'PERMISSION_DENIED', message: 'Reading packages requires the `setup.access` capability.' },
    }), { status: 403 }));
    await expect(fetchPackageSummaries()).rejects.toThrow('setup.access');
    fetchMock.mockImplementationOnce(async () => new Response('<html>', { status: 502 }));
    await expect(fetchPackageSummaries()).rejects.toThrow('HTTP 502');
  });
});
