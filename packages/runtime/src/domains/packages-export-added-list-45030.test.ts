// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45030] A list that a package adds to another package's object is no default
 * list, so `GET /packages/:id/export` has to fold it by the rule the loaders
 * expand by. Folded by the spec's own expansion it also travelled in
 * `viewItems:`, and an import served the list twice.
 *
 * The registry is the engine's own and the door is the real dispatcher; the
 * protocol is a double that lists the registry's items of the package.
 */
import { describe, expect, it } from 'vitest';
// Loaded here so that no case pays the first load of the package inside its window.
import '@objectstack/metadata';
import { ObjectQL } from '@objectstack/objectql';
import { HttpDispatcher } from '../http-dispatcher.js';

const OWNER = 'com.acme.platform', APP = 'com.acme.sales';
const request = { name: 'acme_request', label: 'Request', fields: { name: { type: 'text' } } };
const grid = (label: string) => ({ label, type: 'grid', columns: [{ field: 'name' }] });
const container = (extra: object = {}) => ({ object: 'acme_request', listViews: { closed: grid('Closed'), open: grid('Open') }, ...extra });

async function exported(id: string, ...manifests: object[]) {
    const engine = new ObjectQL();
    for (const manifest of manifests) engine.registerApp(manifest as any);
    const { registry } = engine;
    const protocol = {
        getMetaItems: async () => ({ items: [] }),
        getMetaItemsPerPackage: async ({ type, packageId }: { type: string; packageId: string }) =>
            ({ items: (registry.listItems<any>(type) ?? []).filter((item) => item?._packageId === packageId) }),
    };
    const kernel: any = { context: { getService: (name: string) => (name === 'objectql' ? { registry } : name === 'protocol' ? protocol : null) } };
    const answer = await new HttpDispatcher(kernel).handlePackages(`/${id}/export`, 'GET', undefined, {},
        { request: {}, environmentId: 'platform', executionContext: { isSystem: true } } as any);
    expect(answer.response?.status, JSON.stringify(answer.response?.body)).toBe(200);
    const body: any = answer.response?.body;
    const manifest = body?.data?.manifest ?? body?.data ?? body;
    return { views: (manifest.views ?? []).map((v: any) => v.name), viewItems: (manifest.viewItems ?? []).map((v: any) => v.name) };
}

describe('[#45030] the export of a package carries each list of a container once', () => {
    const owner = (extra: object = {}) => ({ id: OWNER, name: 'platform', objects: [structuredClone(request)], ...extra });
    const once = { views: ['acme_request'], viewItems: [] };

    it('a container that only adds lists to another package\'s object', async () => {
        expect(await exported(APP, owner(), { id: APP, name: 'sales', views: [container()] })).toEqual(once);
    });

    it('…and one that names the default there with `list`', async () => {
        expect(await exported(APP, owner(), { id: APP, name: 'sales', views: [container({ list: grid('All') })] })).toEqual(once);
    });

    it('a container on the package\'s own object, declared by the body or by a nested plugin', async () => {
        expect(await exported(OWNER, owner({ views: [container()] }))).toEqual(once);
        expect(await exported(OWNER, { id: OWNER, name: 'platform', plugins: [{ name: 'v', views: [container()] }, { name: 'o', objects: [structuredClone(request)] }] })).toEqual(once);
    });
});
