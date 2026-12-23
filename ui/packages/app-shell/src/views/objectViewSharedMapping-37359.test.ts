// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#37359 — the list page's door for the import wizard's "Save as
 * shared mapping" (`saveSharedImportMapping`), and Manage's address.
 *
 * A REAL `MetadataClient` writes, so each pin reads the requests the server
 * would receive; the two package doors answer through the page's `fetch`, as
 * `saveAndPublishIntoApp-36409` stubs them. The rulings these hold (claim
 * 7240340513 on objectstack#37359):
 *   - the mapping is saved into a package of the app and published at once;
 *   - no package of the app can be had: the person is asked, and a cancelled
 *     ask writes nothing (the door resolves `null`); a system app is refused
 *     before anything is written. Never a save naming no package;
 *   - a name a mapping already holds is refused before anything is written;
 *     an unpublished draft holding it is refused and nothing is published.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MetadataClient } from '@object-ui/data-objectstack';
import type { SharedMappingDraft } from '@object-ui/plugin-grid';
import { saveSharedImportMapping, sharedMappingDoors, sharedMappingListPath } from './objectViewSharedMapping';
import { LIST_TARGET_OBJECT_PARAM, decodeListState } from './metadata-admin/metadataListState';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/spec/kernel';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const DRAFT: SharedMappingDraft = {
  name: 'supplier_list',
  label: 'Supplier list',
  targetObject: 'crm_lead',
  sourceFormat: 'csv',
  fieldMapping: [
    { source: 'Company', target: 'company' },
    { source: 'Email', target: 'email' },
  ],
  mode: 'upsert',
  upsertKey: ['email'],
};

function stubPackages(rows: Array<{ id: string; writable: boolean; scope?: string }>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/v1/packages/summary') {
        return json(200, {
          success: true,
          data: {
            packages: rows.map(({ id, writable, scope }) => ({
              manifest: { id, name: id, version: '1.0.0', type: 'app', scope: scope ?? 'project' },
              writable,
            })),
            total: rows.length,
            hasMore: false,
          },
        });
      }
      return json(404, { success: false, error: { code: 'RESOURCE_NOT_FOUND', message: url, httpStatus: 404 } });
    }),
  );
}

interface Seen { method: string; url: URL; body: unknown; headers: Record<string, string> }
let seen: Seen[] = [];
const writesOf = () => seen.filter((r) => r.method !== 'GET');

/**
 * A real client over a fake `/meta` door. `taken`: the probe finds a mapping
 * of that name. `draftPending`: the draft save is refused by the first-write pin.
 */
function client(opts: { taken?: boolean; draftPending?: boolean } = {}): MetadataClient {
  return new MetadataClient({
    baseUrl: 'http://localhost:3000',
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = (init?.method ?? 'GET').toUpperCase();
      const headers = Object.fromEntries(new Headers(init?.headers ?? {}).entries());
      seen.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined, headers });
      if (method === 'GET') {
        if (opts.taken) {
          return json(200, { type: 'mapping', name: 'supplier_list', item: { ...DRAFT, targetObject: 'crm_account' } });
        }
        return json(404, { success: false, error: { code: 'RESOURCE_NOT_FOUND', message: 'none', httpStatus: 404 } });
      }
      if (method === 'PUT' && opts.draftPending) {
        return json(409, {
          success: false,
          error: { code: 'METADATA_CONFLICT', message: 'a draft exists', httpStatus: 409 },
        });
      }
      return json(200, { success: true, state: 'draft', version: 'v1' });
    }) as unknown as typeof fetch,
  });
}

const t = (key: string, options?: Record<string, unknown>) => (options ? `${key} ${JSON.stringify(options)}` : key);

function ctx(metadataClient: MetadataClient, app: { packageId: string | null; askPackage?: (r: { preselect?: string | null }) => Promise<string | null> }) {
  return {
    metadataClient,
    objectName: 'crm_lead',
    app: { packageId: app.packageId, askPackage: app.askPackage ?? (async () => null) },
    t,
  };
}

beforeEach(() => {
  seen = [];
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('saveSharedImportMapping (objectstack#37359)', () => {
  it('saves the draft into the app package and publishes it: header → field, mode, upsertKey', async () => {
    stubPackages([{ id: 'com.example.crm', writable: true }]);
    const ask = vi.fn(async () => null);
    const saved = await saveSharedImportMapping(DRAFT, ctx(client(), { packageId: 'com.example.crm', askPackage: ask }));
    expect(saved).toEqual(DRAFT);
    expect(ask).not.toHaveBeenCalled();
    const [put, publish, ...rest] = writesOf();
    expect(rest).toEqual([]);
    expect(put.method).toBe('PUT');
    expect(put.url.pathname).toBe('/api/v1/meta/mapping/supplier_list');
    expect(put.url.searchParams.get('package')).toBe('com.example.crm');
    expect(put.url.searchParams.get('mode')).toBe('draft');
    expect(put.headers['if-none-match']).toBe('*');
    expect(put.body).toMatchObject({
      name: 'supplier_list',
      targetObject: 'crm_lead',
      sourceFormat: 'csv',
      fieldMapping: DRAFT.fieldMapping,
      mode: 'upsert',
      upsertKey: ['email'],
    });
    expect(publish.url.pathname).toBe('/api/v1/meta/mapping/supplier_list/publish');
  });

  it('a name a mapping already holds is refused, and nothing is written', async () => {
    stubPackages([{ id: 'com.example.crm', writable: true }]);
    await expect(
      saveSharedImportMapping(DRAFT, ctx(client({ taken: true }), { packageId: 'com.example.crm' })),
    ).rejects.toThrow('console.objectView.sharedMappingNameTaken {"name":"supplier_list"}');
    expect(writesOf()).toEqual([]);
  });

  it('an unpublished draft holding the name is refused, and nothing is published', async () => {
    stubPackages([{ id: 'com.example.crm', writable: true }]);
    await expect(
      saveSharedImportMapping(DRAFT, ctx(client({ draftPending: true }), { packageId: 'com.example.crm' })),
    ).rejects.toThrow('console.objectView.sharedMappingDraftPending');
    expect(writesOf().map((w) => w.method)).toEqual(['PUT']);
  });

  it('no package of the app: the person is asked, and the save names the package they pick', async () => {
    stubPackages([]);
    const ask = vi.fn(async () => 'com.example.picked');
    await saveSharedImportMapping(DRAFT, ctx(client(), { packageId: null, askPackage: ask }));
    expect(ask).toHaveBeenCalledTimes(1);
    expect(writesOf()[0].url.searchParams.get('package')).toBe('com.example.picked');
  });

  it('a cancelled ask writes nothing and resolves null', async () => {
    stubPackages([]);
    const ask = vi.fn(async () => null);
    expect(await saveSharedImportMapping(DRAFT, ctx(client(), { packageId: null, askPackage: ask }))).toBeNull();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(writesOf()).toEqual([]);
  });

  it('a system app is refused with its reason before anything is written, and never asks', async () => {
    stubPackages([{ id: 'com.objectstack.setup', writable: false, scope: 'system' }]);
    const ask = vi.fn(async () => 'com.example.picked');
    await expect(
      saveSharedImportMapping(DRAFT, ctx(client(), { packageId: 'com.objectstack.setup', askPackage: ask })),
    ).rejects.toThrow('console.objectView.sharedMappingSystemApp');
    expect(ask).not.toHaveBeenCalled();
    expect(writesOf()).toEqual([]);
  });
});

describe('Manage: the mapping list narrowed to the object (objectstack#37359)', () => {
  it('opens every package’s mapping list with the object named', () => {
    const path = sharedMappingListPath('crm_lead');
    expect(path).toBe(`/studio/~all/metadata/mapping?${LIST_TARGET_OBJECT_PARAM}=crm_lead`);
    expect(decodeListState(new URL(path, 'http://x').searchParams).targetObject).toBe('crm_lead');
  });
});

describe('who gets the doors (objectstack#37359)', () => {
  const base = {
    canManageViews: true,
    identityImport: false,
    metadataClient: {} as unknown,
    objectName: 'crm_lead',
    app: { packageId: 'com.example.crm', askPackage: async () => null },
    t,
    navigate: () => {},
    closeWizard: () => {},
  };

  it('the reader who may share a view gets both', () => {
    const doors = sharedMappingDoors(base);
    expect(typeof doors.onSaveSharedMapping).toBe('function');
    expect(typeof doors.onManageMappings).toBe('function');
  });

  it('anyone else gets neither, so the wizard draws neither control', () => {
    expect(sharedMappingDoors({ ...base, canManageViews: false })).toEqual({});
  });

  it('the identity import gets neither, nor a page without a metadata client', () => {
    expect(sharedMappingDoors({ ...base, identityImport: true })).toEqual({});
    expect(sharedMappingDoors({ ...base, metadataClient: null })).toEqual({});
  });

  it('Manage closes the wizard and opens the object\'s mapping list', () => {
    const navigate = vi.fn();
    const closeWizard = vi.fn();
    sharedMappingDoors({ ...base, navigate, closeWizard }).onManageMappings!();
    expect(closeWizard).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith('/studio/~all/metadata/mapping?targetObject=crm_lead');
  });
});
