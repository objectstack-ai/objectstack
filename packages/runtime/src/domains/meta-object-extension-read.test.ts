// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0106 D1 · #42472] On the runtime dispatcher's `/meta` doors, a caller
 * who cannot read a field does not receive its name from an `object_extension`
 * read, as with the object document: the item read, the list, and
 * `/published`. Driven through `dispatch()`, as `createHonoApp` mounts it.
 */
import { describe, expect, it } from 'vitest';
import '@objectstack/metadata';
import { HttpDispatcher } from '../http-dispatcher.js';

const ACCOUNT = { name: 'account', label: 'Account', fields: { name: { type: 'text' }, secret_score: { type: 'number' } } };
const INVOICE = { name: 'invoice', label: 'Invoice', fields: { number: { type: 'text' }, margin: { type: 'number' } } };
const EXTENSION = {
    name: 'account_ext',
    extend: 'account',
    fields: { tier: { type: 'text' }, hidden_rating: { type: 'number' } },
    fieldPatches: { secret_score: { label: 'Score' } },
    place: [
        { field: 'hidden_rating', group: 'basic' },
        { list: 'invoice', columns: ['number', 'margin'] },
    ],
};

const STORE: Record<string, any[]> = { object: [ACCOUNT, INVOICE], object_extension: [EXTENSION] };
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const singular = (type: unknown): string => String(type ?? '').replace(/s$/, '');
const find = (type: unknown, name: unknown): any => (STORE[singular(type)] ?? []).find((i: any) => i.name === name);

/** A caller reading `readable[object]` on each object; an object it omits is undetermined. */
function dispatcherFor(readable: Record<string, string[] | undefined>) {
    const protocol = {
        getMetaTypes: async () => ({ types: ['object', 'object_extension'] }),
        getMetaItems: async ({ type }: any) => clone(STORE[singular(type)] ?? []),
        getMetaItem: async ({ type, name }: any) => {
            const found = find(type, name);
            return { type: singular(type), name, item: found ? clone(found) : undefined, lock: 'none', editable: true, deletable: true, resettable: false };
        },
    };
    const services: Record<string, unknown> = {
        protocol,
        security: {
            resolvePermissionSetNames: async () => [],
            getMetadataReadableFields: async (object: string) => readable[object],
        },
        metadata: { getPublished: async (type: string, name: string) => clone(find(type, name)) },
    };
    const get = (n: string) => services[n] ?? null;
    const kernel: any = { context: { getService: get }, getService: get, getServiceAsync: async (n: string) => get(n) };
    const dispatcher = new HttpDispatcher(kernel);
    (dispatcher as any).timedResolveExecutionContext = async () => ({ userId: 'u1', isSystem: false, systemPermissions: [] });
    return async (path: string) => {
        const res = await dispatcher.dispatch('GET', path, undefined, {}, { request: { headers: {} } } as any);
        return { status: res.response?.status ?? 0, data: res.response?.body?.data };
    };
}

const DENIED = /secret_score|hidden_rating|margin/;
const RESTRICTED = { account: ['name', 'tier'], invoice: ['number'] };
const EVERYTHING = { account: ['name', 'secret_score', 'tier', 'hidden_rating'], invoice: ['number', 'margin'] };

describe('[#42472] the dispatcher serves an object_extension without the names a caller cannot read', () => {
    it('item read: denied names gone, list columns judged on the child', async () => {
        const read = dispatcherFor(RESTRICTED);
        const res = await read('/meta/object_extension/account_ext');
        expect(res.status).toBe(200);
        expect(JSON.stringify(res.data.item)).not.toMatch(DENIED);
        expect(res.data.item.place).toEqual([{ list: 'invoice', columns: ['number'] }]);
    });

    it('list read', async () => {
        const res = await dispatcherFor(RESTRICTED)('/meta/object_extension');
        expect(res.status).toBe(200);
        expect(JSON.stringify(res.data)).not.toMatch(DENIED);
        expect(JSON.stringify(res.data)).toContain('account_ext');
    });

    it('/published', async () => {
        const res = await dispatcherFor(RESTRICTED)('/meta/object_extension/account_ext/published');
        expect(res.status).toBe(200);
        expect(JSON.stringify(res.data)).not.toMatch(DENIED);
        expect(res.data.extend).toBe('account');
    });

    it('the plural spelling `object_extensions`, which the protocol resolves to the type, is projected on every door', async () => {
        const read = dispatcherFor(RESTRICTED);
        const item = await read('/meta/object_extensions/account_ext');
        expect(item.status).toBe(200);
        expect(JSON.stringify(item.data.item)).not.toMatch(DENIED);
        const list = await read('/meta/object_extensions');
        expect(JSON.stringify(list.data)).toContain('account_ext');
        expect(JSON.stringify(list.data)).not.toMatch(DENIED);
        const published = await read('/meta/object_extensions/account_ext/published');
        expect(published.data.extend).toBe('account');
        expect(JSON.stringify(published.data)).not.toMatch(DENIED);
    });

    it('a caller reading every name is served the item unchanged, on every door', async () => {
        const read = dispatcherFor(EVERYTHING);
        expect((await read('/meta/object_extension/account_ext')).data.item).toEqual(EXTENSION);
        expect((await read('/meta/object_extension/account_ext/published')).data).toEqual(EXTENSION);
    });

    it('fails closed when the extended object\'s readable set is undetermined', async () => {
        const read = dispatcherFor({ invoice: ['number', 'margin'] });
        for (const path of ['/meta/object_extension/account_ext', '/meta/object_extension/account_ext/published']) {
            const res = await read(path);
            const served = path.endsWith('/published') ? res.data : res.data.item;
            expect(res.status, path).toBe(200);
            expect(JSON.stringify(served), path).not.toMatch(/secret_score|hidden_rating|tier|margin|number/);
        }
    });
});
