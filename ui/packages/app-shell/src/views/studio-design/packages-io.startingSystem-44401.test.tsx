// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44401 — the package list, its summary, a base's customizations
 * and the deployment notice are no `MetadataClient` call, but they go out
 * through the same shared fetch, so the data adapter waits for a system that is
 * still starting and sends them again. The writes beside them are sent once.
 *
 * Real subjects: the readers and writers, the factory's shared fetch and
 * `ObjectStackAdapter`. The network is a fake `fetch`, and time is fake.
 *
 * A `.tsx` file for its environment: `objectui:packages-changed` is a `window`
 * event.
 */

// The source loads these lazily; pay that load during collection (`check:test-source-alias`).
import '../../specApiSchemas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { ActiveOrganizationStorage, TokenStorage } from '@object-ui/auth';
import { emitMetadataRefresh } from '../../assistant/assistantBus';
import { fetchDeploymentNotice, hideDeploymentNotice } from '../../console/deployment-notice/deploymentNoticeState';
import { sendMetadataThrough } from '../metadata-admin/metadataClientFactory';
import { fetchPackageCustomizations } from './packageCustomizations-io';
import { fetchListedPackageSummaries, fetchPackageSummaries } from './packageSummaryRead';
import {
  duplicatePackage,
  ensureCustomizationPackage,
  ensureOrganizationCustomizationPackage,
  fetchListedPackageManifests,
  fetchPackages,
  forgetPackageListReads,
} from './packages-io';

const BASE = 'com.acme.crm';
const LIST = '/api/v1/packages';
const SUMMARY = '/api/v1/packages/summary';
const CUSTOMIZATIONS = `/api/v1/packages/${BASE}/customizations`;
const NOTICE = '/api/settings/deployment/notice';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const starting = () => json({ error: 'The environment is starting', code: 'SERVICE_UNAVAILABLE', retryable: true, retryAfterSeconds: 5 }, 503);

const COUNTS = { overrides: 0, extensions: 0, arrangements: 0, switchedOff: 0, contributions: 0 };
const ANSWERS: Record<string, unknown> = {
  [LIST]: { packages: [{ manifest: { id: BASE, name: 'CRM' }, writable: false }] },
  [SUMMARY]: { packages: [{ manifest: { id: BASE, name: 'CRM' }, writable: false }] },
  [CUSTOMIZATIONS]: { packageId: BASE, overrides: [], extensions: [], arrangements: [], switchedOff: [], contributions: [], counts: COUNTS },
  [NOTICE]: { production: true, findings: [], fingerprint: 'fp' },
};
const up = (path: string) => json({ success: true, data: ANSWERS[path] });

const server = { sent: [] as Array<{ path: string; init: RequestInit }>, answer: up as (path: string) => Response };
let adapter: ObjectStackAdapter;
let undo = () => {};
let seq = 0;

beforeEach(async () => {
  server.sent = [];
  server.answer = up;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const path = new URL(String(input), 'http://console.test').pathname;
      server.sent.push({ path, init });
      return server.answer(path);
    }),
  );
  seq += 1;
  adapter = new ObjectStackAdapter({
    baseUrl: `http://starting-44401-${seq}.test`,
    fetch: async () => json({ success: true, data: {} }),
  });
  await adapter.connect();
  undo = sendMetadataThrough(adapter);
  vi.useFakeTimers();
});
afterEach(() => {
  emitMetadataRefresh(); // spends what a failed list read left waiting for the next pulse
  forgetPackageListReads();
  undo();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  TokenStorage.clear();
  ActiveOrganizationStorage.clear();
});

const READS: Array<[string, () => Promise<unknown>, string, RequestCache | undefined]> = [
  ['the package list', () => fetchPackages(), LIST, 'no-store'],
  ['the package summary', () => fetchPackageSummaries(), SUMMARY, 'no-cache'],
  ["a base's customizations", () => fetchPackageCustomizations(BASE), CUSTOMIZATIONS, 'no-store'],
  ['the deployment notice', () => fetchDeploymentNotice(), NOTICE, undefined],
];
const WRITES: Array<[string, () => Promise<unknown>]> = [
  ['ensure a customization package', () => ensureCustomizationPackage(BASE)],
  ['ensure the organization package', () => ensureOrganizationCustomizationPackage()],
  ['duplicate a package', () => duplicatePackage(BASE, 'com.acme.copy')],
  ['hide the deployment notice', () => hideDeploymentNotice('fp')],
];

describe('a read past MetadataClient waits for a starting system (objectstack#44401)', () => {
  it.each(READS)('%s is sent again until the system answers, the same request each time', async (_name, read, path, cache) => {
    TokenStorage.set('tok-1');
    ActiveOrganizationStorage.set('org-1');
    server.answer = (p) => (server.sent.length < 3 ? starting() : up(p));
    const states: string[] = [];
    adapter.onConnectionStateChange((e) => states.push(e.state));

    const settled = vi.fn();
    const answer = read();
    answer.then(settled, settled);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(server.sent).toHaveLength(1);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5_001);
    expect(await answer).toBeTruthy();

    expect(server.sent.map((s) => s.path)).toEqual([path, path, path]);
    for (const { init } of server.sent) {
      expect(init.credentials).toBe('include');
      expect(init.cache).toBe(cache);
      const headers = new Headers(init.headers);
      expect([headers.get('accept'), headers.get('authorization'), headers.get('x-tenant-id')]).toEqual([
        'application/json',
        'Bearer tok-1',
        'org-1',
      ]);
    }
    expect(states).toEqual(['waking', 'connected']);
  });

  it.each(WRITES)('%s: a write is answered at once and sent once', async (_name, write) => {
    server.answer = starting;
    await Promise.allSettled([write()]);
    await vi.advanceTimersByTimeAsync(70_000);
    expect(server.sent.map((s) => s.init.method)).toEqual(['POST']);
  });
});

describe('concurrent list readers across the wait (objectstack#44401)', () => {
  it.each([
    ['the package list', fetchPackages, fetchListedPackageManifests, LIST],
    ['the package summary', fetchPackageSummaries, fetchListedPackageSummaries, SUMMARY],
  ] as const)('%s: a reader that asks during the wait shares its request', async (_name, first, second, path) => {
    server.answer = (p) => (server.sent.length < 2 ? starting() : up(p));
    const early = Promise.all([first(), second()]);
    await vi.advanceTimersByTimeAsync(3_000);
    const late = second();
    await vi.advanceTimersByTimeAsync(2_000);
    const [list, byId] = await early;
    expect([list[0].id, [...byId.keys()], [...(await late).keys()]]).toEqual([BASE, [BASE], [BASE]]);
    expect(server.sent.map((s) => s.path)).toEqual([path, path]);
  });

  it('a read asked after a package write does not join one that still waits from before it', async () => {
    server.answer = starting;
    const before = fetchPackages();
    await vi.advanceTimersByTimeAsync(1_000);
    server.answer = up;
    await duplicatePackage(BASE, 'com.acme.copy').catch(() => {});
    await fetchPackages();
    expect(server.sent.map((s) => s.init.method ?? 'GET')).toEqual(['GET', 'POST', 'GET']);
    await vi.advanceTimersByTimeAsync(4_000);
    await before;
  });
});

describe('a list read that ran out of the wait (objectstack#44401)', () => {
  const announced = vi.fn();
  beforeEach(() => {
    announced.mockClear();
    window.addEventListener('objectui:packages-changed', announced);
  });
  afterEach(() => window.removeEventListener('objectui:packages-changed', announced));

  it('has its readers ask again on the next metadata refresh, once', async () => {
    server.answer = starting;
    const reads = Promise.allSettled([fetchPackages(), fetchPackageSummaries()]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await reads).map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(announced).not.toHaveBeenCalled();
    emitMetadataRefresh();
    emitMetadataRefresh();
    expect(announced).toHaveBeenCalledTimes(1);
  });

  it('an answered list, or one refused for another reason, announces nothing', async () => {
    await fetchPackages();
    server.answer = () => json({ error: 'x', code: 'PERMISSION_DENIED' }, 403);
    await fetchPackages().catch(() => {});
    emitMetadataRefresh();
    expect(announced).not.toHaveBeenCalled();
  });
});
