// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47369] The dispatcher's `/meta/object/:name` serves `clearedReferences`
 * through the item chain `RestServer` runs, so a field masked from the caller
 * is not named here either: a full reader first, then a member, over one kernel.
 */

import { describe, it, expect } from 'vitest';
// The dispatcher's source imports it lazily: its first load is paid here, not in the case's clock.
import '@objectstack/metadata';
import { HttpDispatcher } from '../http-dispatcher.js';

const COMPANY = { name: 'company', label: 'Company', fields: { name: { type: 'text', label: 'Name' } } };
const ALL = [{ object: 'contact', field: 'company' }, { object: 'contact', field: 'secret_backer' }];

function boot() {
    let who: 'reader' | 'member' = 'reader';
    const readable = () => (who === 'reader' ? ['name', 'company', 'secret_backer'] : ['name', 'company']);
    const services: Record<string, unknown> = {
        protocol: {
            getMetaTypes: async () => ({ types: ['object'] }),
            getMetaItems: async () => [structuredClone(COMPANY)],
            getMetaItem: async ({ type, name }: any) => ({ type, name, item: structuredClone(COMPANY), cascadeDeleteObjects: [] }),
        },
        objectql: { registry: {}, getClearedReferences: () => structuredClone(ALL) },
        security: { resolvePermissionSetNames: async () => [], getMetadataReadableFields: async () => readable() },
    };
    const get = (n: string) => services[n] ?? null;
    const kernel: any = { context: { getService: get }, getService: get, getServiceAsync: async (n: string) => get(n) };
    const dispatcher = new HttpDispatcher(kernel);
    (dispatcher as any).timedResolveExecutionContext = async () => ({ userId: `u_${who}`, isSystem: false, systemPermissions: [] });
    return async (as: typeof who) => {
        who = as;
        const res = await dispatcher.dispatch('GET', '/meta/object/company', undefined, {}, { request: { headers: {} } } as any);
        return { status: res.response?.status, data: (res.response?.body as any)?.data };
    };
}

describe('[#47369] the dispatcher filters `clearedReferences` for its caller', () => {
    it('a full reader first, then a member: the masked field is named to the first only', async () => {
        const read = boot();
        const reader = await read('reader');
        expect(reader.status).toBe(200);
        expect(reader.data.clearedReferences).toEqual(ALL);
        const member = await read('member');
        expect(member.status).toBe(200);
        expect(member.data.clearedReferences).toEqual([ALL[0]]);
        expect(JSON.stringify(member.data)).not.toContain('secret_backer');
    });
});
