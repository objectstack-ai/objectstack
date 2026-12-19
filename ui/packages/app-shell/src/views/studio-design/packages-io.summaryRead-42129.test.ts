// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42129 — the app → Studio entries read the slim package list,
 * revalidated, instead of the full list with `no-store`.
 *
 * Every full page load downloaded the whole `GET /api/v1/packages` (605 KB on
 * a hosted tenant, every manifest whole) for an entry gate that reads five
 * members per row. The session read (`fetchSessionPackages`) now asks
 * `GET /api/v1/packages/summary` with `cache: 'no-cache'`: the browser keeps
 * the answer and sends its `ETag` on every request, and the server answers
 * `304` while the list is the same. Pinned here, over a stubbed `fetch`:
 *
 *  - the gate's read is the summary, with `cache: 'no-cache'`, and never the
 *    full list;
 *  - Studio's own read (`fetchPackages`) is still the full list, `no-store`;
 *  - a summary row parses to the same entry as the full row it is cut from;
 *  - a package write this tab makes still forgets the held list
 *    (`forgetPackageListReads`), so the next ask reaches the server.
 *
 * The browser's half (`If-None-Match` → `304` → the stored body) is the HTTP
 * cache's, measured in the PR's lane-run; the server's half is pinned in
 * `packages/runtime/src/domains/packages-summary-read-42129.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type PackagesModule = typeof import('./packages-io');

const FULL_ROWS = [
  {
    manifest: { id: 'com.objectstack.setup', name: 'Setup', scope: 'system', version: '1.0.0', objects: ['a'] },
    writable: false,
  },
  {
    manifest: { id: 'app.acme.crm', name: 'Acme CRM', scope: 'project', namespace: 'crm', version: '2.0.0', objects: ['b'] },
    source: 'code',
    enabled: true,
    writable: false,
    disableable: false,
  },
  { manifest: { id: 'com.acme.base', name: 'Base', version: '0.1.0' }, source: 'authored', writable: true },
];

/** The same rows as `GET /api/v1/packages/summary` cuts them. */
const SUMMARY_ROWS = [
  { manifest: { id: 'com.objectstack.setup', name: 'Setup', scope: 'system' }, writable: false },
  { manifest: { id: 'app.acme.crm', name: 'Acme CRM', scope: 'project', namespace: 'crm' }, writable: false },
  { manifest: { id: 'com.acme.base', name: 'Base' }, writable: true },
];

const envelope = (packages: unknown[]) => ({ success: true, data: { packages } });

let io: PackagesModule;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  vi.resetModules();
  io = await import('./packages-io');
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const rows = url === '/api/v1/packages/summary' ? SUMMARY_ROWS : FULL_ROWS;
    return new Response(JSON.stringify(envelope(rows)), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const reads = () => fetchMock.mock.calls.map(([input, init]) => ({ url: String(input), cache: (init as RequestInit | undefined)?.cache }));

describe('objectstack#42129 — the entry gate reads the slim list, revalidated', () => {
  it('asks `GET /api/v1/packages/summary` with `cache: \'no-cache\'`, never the full list', async () => {
    const entries = await io.fetchSessionPackages('s1', 'app.acme.crm');
    expect(reads()).toEqual([{ url: '/api/v1/packages/summary', cache: 'no-cache' }]);
    expect(entries.map((e) => e.id)).toEqual(['app.acme.crm', 'com.acme.base']);
  });

  it('Studio\'s own read stays the full list, `no-store`', async () => {
    await io.fetchPackages();
    expect(reads()).toEqual([{ url: '/api/v1/packages', cache: 'no-store' }]);
  });

  it('a summary row parses to the same entry, and the same listed ids, as the full row it is cut from', () => {
    expect(io.parsePackages(envelope(SUMMARY_ROWS))).toEqual(io.parsePackages(envelope(FULL_ROWS)));
    expect([...io.parseListedPackageIds(envelope(SUMMARY_ROWS))]).toEqual([...io.parseListedPackageIds(envelope(FULL_ROWS))]);
  });

  it('a package write this tab makes forgets the held list, so the next ask reaches the server', async () => {
    await io.fetchSessionPackages('s1', 'app.acme.crm');
    await io.fetchSessionPackages('s1', 'app.acme.crm');
    expect(reads()).toHaveLength(1);
    io.forgetPackageListReads();
    await io.fetchSessionPackages('s1', 'app.acme.crm');
    expect(reads()).toEqual([
      { url: '/api/v1/packages/summary', cache: 'no-cache' },
      { url: '/api/v1/packages/summary', cache: 'no-cache' },
    ]);
  });

  it('a refusal reaches the gate as the server\'s sentence, and is not held', async () => {
    fetchMock.mockImplementationOnce(async () => new Response(JSON.stringify({
      success: false,
      error: { code: 'PERMISSION_DENIED', message: 'Reading packages requires the `studio.access` or `setup.access` capability.' },
    }), { status: 403 }));
    await expect(io.fetchSessionPackages('s1', 'app.acme.crm')).rejects.toThrow('studio.access');
    await io.fetchSessionPackages('s1', 'app.acme.crm');
    expect(reads()).toHaveLength(2);
  });
});
