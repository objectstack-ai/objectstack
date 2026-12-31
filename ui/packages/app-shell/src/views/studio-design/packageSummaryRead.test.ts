// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42688, #43261 — `fetchPackageSummaries` and
 * `fetchListedPackageSummaries`, over a stubbed `fetch`:
 *
 *  - it asks `GET /api/v1/packages/summary` with `cache: 'no-cache'`, so the
 *    browser revalidates its stored answer, and never the full list;
 *  - the entry it answers carries the name, the namespace and the served
 *    writable verdict, kernel packages left out, as `fetchPackages` does;
 *  - the map lists every package, kernel ones included, with the version and
 *    the admitted types the row carries; readers asking together send one
 *    request;
 *  - a member the summary does not serve is a compile error on its entry;
 *  - a read asked after a package write is never answered by a request sent
 *    before it, whatever is still on the wire;
 *  - a package the server stores and has not loaded (objectstack#46686) is
 *    answered by `fetchUnloadedPackageSummaries` alone;
 *  - a refusal reaches the caller as the server's sentence.
 *
 * The server's half (the `ETag`, the `304`) is pinned in
 * `packages/runtime/src/domains/packages-summary-read-42129.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchListedPackageSummaries, fetchPackageSummaries, fetchUnloadedPackageSummaries } from './packageSummaryRead';
import { forgetPackageListReads, parseListedPackageIds } from './packages-io';

const answer = (packages: unknown[]) =>
  new Response(JSON.stringify({ success: true, data: { packages } }), { status: 200 });

const CRM = { manifest: { id: 'app.acme.crm', name: 'Acme CRM', scope: 'project', namespace: 'crm' }, writable: false };
const BASE = { manifest: { id: 'com.acme.base', name: 'Base' }, writable: true };
const SETUP = { manifest: { id: 'com.objectstack.setup', name: 'Setup', scope: 'system' }, writable: false };

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  forgetPackageListReads();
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
    // A package is written here, and every package write drops the read in flight: the server's list now names one more.
    forgetPackageListReads();
    const NEW = { manifest: { id: 'com.acme.fresh', name: 'Fresh' }, writable: true };
    fetchMock.mockImplementationOnce(async () => answer([CRM, NEW]));
    const after = await fetchPackageSummaries();
    release(answer([CRM]));
    expect(after.map((p) => p.id)).toEqual(['app.acme.crm', 'com.acme.fresh']);
    expect((await before).map((p) => p.id)).toEqual(['app.acme.crm']);
    expect(reads()).toHaveLength(2);
  });

  it('lists every package by id, with its version and the types it admits, off the one request on the wire', async () => {
    const PAIR = { manifest: { id: 'app.acme.crm.custom', version: '0.0.1' }, writable: true, admittedTypes: ['view', 'object_extension'] };
    fetchMock.mockImplementationOnce(async () =>
      answer([SETUP, { ...CRM, manifest: { ...CRM.manifest, version: '2.4.0' } }, PAIR]),
    );
    const [entries, listed] = await Promise.all([fetchPackageSummaries(), fetchListedPackageSummaries()]);
    expect(reads()).toHaveLength(1);
    expect(entries.map((p) => p.id)).toEqual(['app.acme.crm', 'app.acme.crm.custom']);
    expect([...listed.keys()]).toEqual(['com.objectstack.setup', 'app.acme.crm', 'app.acme.crm.custom']);
    expect(listed.get('app.acme.crm')?.manifest.version).toBe('2.4.0');
    expect(listed.get('app.acme.crm.custom')).toMatchObject({ writable: true, admittedTypes: ['view', 'object_extension'] });
    expect(listed.get('app.acme.crm')?.admittedTypes).toBeUndefined();
  });

  it('carries the types a syncable package syncs, in both shapes (objectstack#46783)', async () => {
    const LEAVE = { manifest: { id: 'com.acme.leave' }, writable: true, syncedTypes: ['object', 'view'] };
    fetchMock.mockImplementationOnce(async () => answer([CRM, LEAVE]));
    const [entries, listed] = await Promise.all([fetchPackageSummaries(), fetchListedPackageSummaries()]);
    expect(entries.map((p) => p.syncedTypes)).toEqual([undefined, ['object', 'view']]);
    expect(listed.get('com.acme.leave')?.syncedTypes).toEqual(['object', 'view']);
  });

  it('an entry carries what the row declares: its source, its enabled state and its dependencies (objectstack#44850)', async () => {
    fetchMock.mockImplementationOnce(async () =>
      answer([{
        ...CRM,
        manifest: { ...CRM.manifest, type: 'module', dependencies: { 'com.acme.base': '^1.0.0' } },
        source: 'marketplace',
        enabled: false,
      }]),
    );
    const entry = (await fetchListedPackageSummaries()).get('app.acme.crm');
    expect(entry?.manifest.dependencies).toEqual({ 'com.acme.base': '^1.0.0' });
    expect(entry?.source).toBe('marketplace');
    expect(entry?.enabled).toBe(false);
  });

  it('a stored package the server has not loaded is in the third answer, and in neither of the other two (objectstack#46686)', async () => {
    const stored = [
      { manifest: { id: 'com.acme.leave', name: 'Leave Desk' }, status: 'installing', writable: false },
      { manifest: { id: 'com.acme.travel' }, status: 'error', writable: false },
    ];
    // A loaded package is `installed` or `disabled`, and neither is one the server has not loaded.
    const loaded = [{ ...CRM, status: 'installed' }, { ...BASE, status: 'disabled' }];
    fetchMock.mockImplementationOnce(async () => answer([...loaded, ...stored]));
    const [entries, listed, unloaded] = await Promise.all([
      fetchPackageSummaries(),
      fetchListedPackageSummaries(),
      fetchUnloadedPackageSummaries(),
    ]);
    expect(reads()).toHaveLength(1);
    expect(entries.map((p) => p.id)).toEqual(['app.acme.crm', 'com.acme.base']);
    expect([...listed.keys()]).toEqual(['app.acme.crm', 'com.acme.base']);
    expect([...unloaded.values()]).toEqual([
      { id: 'com.acme.leave', name: 'Leave Desk', notLoaded: 'waiting' },
      { id: 'com.acme.travel', name: 'com.acme.travel', notLoaded: 'refused' },
    ]);
    // Asked again on a miss (`fetchSessionPackages`): a waiting id must miss, or its loaded row is never read.
    expect([...parseListedPackageIds({ data: { packages: [...loaded, ...stored] } })]).toEqual(['app.acme.crm', 'com.acme.base']);
  });

  it('a member only the full list serves does not compile on a summary entry', async () => {
    const entry = (await fetchListedPackageSummaries()).get('app.acme.crm');
    // @ts-expect-error `description` is a manifest member the summary does not serve.
    expect(entry?.manifest.description).toBeUndefined();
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
