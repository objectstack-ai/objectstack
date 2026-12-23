// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#36409 — a view created Shared from the view dropdown is saved
 * and published in one act (`saveAndPublishRuntimeMetadata`), and its first
 * write lands in the app it was made in, exactly as `createRuntimeMetadata`
 * saves a new view (objectstack#35624, ruling C): the app's own package when
 * the server lists it writable, else the pair the ensure door names, else
 * (objectstack#38149) the package the person picks when asked — never no
 * package at all. Only the SAVE names a package: the publish, and the discard
 * a refused publish runs, address the name's one holder (ADR-0146 D8). A type
 * other than `view` is saved into the app too (objectstack#38149).
 *
 * A REAL `MetadataClient` writes, so each pin reads the request the server
 * would receive; the two package doors answer through the page's `fetch`,
 * with the bodies `createIntoApp-35624` measured on examples/app-crm.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MetadataClient } from '@object-ui/data-objectstack';
import { saveAndPublishRuntimeMetadata, viewEnvelope } from './runtime-metadata-persistence';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/spec/kernel';

/** An ask no case here reaches: a writable or paired app package answers first. */
const NO_ASK = async () => null;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function packageList(rows: Array<{ id: string; writable: boolean }>) {
  return {
    success: true,
    data: {
      packages: rows.map(({ id, writable }) => ({
        manifest: { id, name: id, version: '4.0.0', type: 'app', scope: 'project' },
        writable,
      })),
      total: rows.length,
      hasMore: false,
    },
  };
}

const ENSURED = {
  success: true,
  data: {
    basePackageId: 'com.example.crm',
    packageId: 'com.example.crm.custom',
    namespace: 'crm_custom',
    dependencyRange: '^4',
    created: true,
    writable: true,
  },
};

let pageCalls: string[] = [];
let writes: Array<{ method: string; url: URL }> = [];

function stubPageFetch(rows: Array<{ id: string; writable: boolean }>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      pageCalls.push(`${(init?.method ?? 'GET').toUpperCase()} ${url}`);
      if (url === '/api/v1/packages/summary') return json(200, packageList(rows));
      if (url.endsWith('/ensure-customization')) return json(201, ENSURED);
      return json(404, { success: false, error: { code: 'RESOURCE_NOT_FOUND', message: url, httpStatus: 404 } });
    }),
  );
}

/** A real client; `refusePublish` answers the publish door `400 VALIDATION_ERROR`. */
function realClient(refusePublish = false): MetadataClient {
  return new MetadataClient({
    baseUrl: 'http://localhost:3000',
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      writes.push({ method: (init?.method ?? 'GET').toUpperCase(), url });
      if (refusePublish && url.pathname.endsWith('/publish')) {
        return json(400, { success: false, error: { code: 'VALIDATION_ERROR', message: 'refused', httpStatus: 400 } });
      }
      return json(200, { success: true, state: 'draft' });
    }) as unknown as typeof fetch,
  });
}

const env = viewEnvelope('crm_account', { type: 'grid', columns: ['name'] }, { name: 'key_accounts', label: 'Key accounts' });
const VIEW_PATH = '/api/v1/meta/view/crm_account.key_accounts';

/** Every write after the save: none of them may name a package. */
const packagesNamedAfterSave = () => writes.slice(1).map((w) => w.url.searchParams.get('package'));

beforeEach(() => {
  pageCalls = [];
  writes = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('saveAndPublishRuntimeMetadata saves a new shared view into the app it was made in (objectstack#36409)', () => {
  it('a writable app package: the save names it; the publish names none, and no pair is asked for', async () => {
    stubPageFetch([{ id: 'com.acme.helpdesk', writable: true }]);

    await expect(
      saveAndPublishRuntimeMetadata('view', env.name, env, {
        metadataClient: realClient(),
        objectName: 'crm_account',
        app: { packageId: 'com.acme.helpdesk', askPackage: NO_ASK },
      }),
    ).resolves.toBe('published');

    expect(pageCalls).toEqual(['GET /api/v1/packages/summary']);
    expect(writes).toHaveLength(2);
    expect(writes[0]!.url.pathname).toBe(VIEW_PATH);
    expect(writes[0]!.url.searchParams.get('mode')).toBe('draft');
    expect(writes[0]!.url.searchParams.get('package')).toBe('com.acme.helpdesk');
    expect(writes[1]!.url.pathname).toBe(`${VIEW_PATH}/publish`);
    expect(packagesNamedAfterSave()).toEqual([null]);
  });

  it('an installed (read-only) app package: the save names the pair the ensure door returns; the publish names none', async () => {
    stubPageFetch([{ id: 'com.example.crm', writable: false }]);

    await saveAndPublishRuntimeMetadata('view', env.name, env, {
      metadataClient: realClient(),
      objectName: 'crm_account',
      app: { packageId: 'com.example.crm', askPackage: NO_ASK },
    });

    expect(pageCalls).toEqual([
      'GET /api/v1/packages/summary',
      'POST /api/v1/packages/com.example.crm/ensure-customization',
    ]);
    expect(writes[0]!.url.searchParams.get('package')).toBe('com.example.crm.custom');
    expect(writes[1]!.url.pathname).toBe(`${VIEW_PATH}/publish`);
    expect(packagesNamedAfterSave()).toEqual([null]);
  });

  it('an app whose package cannot be resolved (not listed), or no app: the person is asked, and the save names the answer', async () => {
    stubPageFetch([{ id: 'com.other.app', writable: true }]);
    const askPackage = vi.fn(async () => 'app.chosen');

    await saveAndPublishRuntimeMetadata('view', env.name, env, { metadataClient: realClient(), app: { packageId: 'com.example.crm', askPackage } });
    await saveAndPublishRuntimeMetadata('view', env.name, env, { metadataClient: realClient(), app: { packageId: null, askPackage } });

    expect(askPackage).toHaveBeenCalledTimes(2);
    expect(pageCalls).toEqual(['GET /api/v1/packages/summary']);
    expect(writes.map((w) => w.url.searchParams.get('package'))).toEqual(['app.chosen', null, 'app.chosen', null]);
  });

  it('control: no app context (a write that creates nothing in an app) names no package and asks nothing', async () => {
    stubPageFetch([{ id: 'com.other.app', writable: true }]);

    await saveAndPublishRuntimeMetadata('view', env.name, env, { metadataClient: realClient() });

    expect(pageCalls).toEqual([]);
    expect(writes.map((w) => w.url.searchParams.get('package'))).toEqual([null, null]);
  });

  it('a refused publish: the discard of the draft this call wrote names no package either', async () => {
    stubPageFetch([{ id: 'com.example.crm', writable: false }]);

    await expect(
      saveAndPublishRuntimeMetadata('view', env.name, env, {
        metadataClient: realClient(true),
        app: { packageId: 'com.example.crm', askPackage: NO_ASK },
      }),
    ).rejects.toBeTruthy();

    expect(writes[0]!.url.searchParams.get('package')).toBe('com.example.crm.custom');
    expect(writes[1]!.url.pathname).toBe(`${VIEW_PATH}/publish`);
    expect(writes.length).toBeGreaterThanOrEqual(3); // the discard
    expect(packagesNamedAfterSave().every((p) => p === null)).toBe(true);
  });

  it('a type other than view is saved into the app too (objectstack#38149)', async () => {
    stubPageFetch([{ id: 'com.acme.helpdesk', writable: true }]);

    await saveAndPublishRuntimeMetadata('dashboard', 'ops_board', { name: 'ops_board' }, {
      metadataClient: realClient(),
      app: { packageId: 'com.acme.helpdesk', askPackage: NO_ASK },
    });

    expect(pageCalls).toEqual(['GET /api/v1/packages/summary']);
    expect(writes.map((w) => w.url.searchParams.get('package'))).toEqual(['com.acme.helpdesk', null]);
  });
});
