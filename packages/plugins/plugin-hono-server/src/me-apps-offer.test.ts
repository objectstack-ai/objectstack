// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// `GET /me/apps` asks the app-offer service which of the apps a person may
// enter open something for them. What that service answers is its own test's
// (`app-offer.test.ts` in `@objectstack/rest`); here: when it is asked, with
// what, and that the endpoint lists everything as before when it is not there
// or fails.

import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { APP_OFFER_SERVICE, type AppOfferRequest } from '@objectstack/metadata-core';
import { registerCurrentUserEndpoints } from './current-user-endpoints';
import { bindCatalogFromTables } from './__tests__/security-catalog.testkit';

const USER = 'usr_member';
const APPS = [
    { name: 'open', label: 'Open' },
    { name: 'empty', label: 'Empty' },
    { name: 'tab_hidden', label: 'Tab hidden' },
    { name: 'closed', label: 'Closed', requiredPermissions: ['qa.nobody'] },
];

type Services = Record<string, unknown>;
const locator = (services: Services) => <T,>(name: string): T => {
    if (!(name in services)) throw new Error(`[Kernel] Service '${name}' not found`);
    return services[name] as T;
};

const SECURITY = {
    resolvePermissionSetsForContext: async () => [{
        name: 'probe', objects: {}, fields: {}, systemPermissions: ['qa.granted'], tabPermissions: { tab_hidden: 'hidden' },
    }],
};

/** The services of the kernel that owns the person's session. */
function environment(security: unknown = SECURITY): Services {
    const tables: Record<string, Record<string, unknown>[]> = {
        sys_user: [{ id: USER, email: 'member@example.com' }],
        sys_member: [{ user_id: USER, organization_id: 'org_a', role: 'member' }],
    };
    return {
        auth: { api: { getSession: async () => ({ user: { id: USER, email: 'member@example.com' }, session: { activeOrganizationId: 'org_a' } }) } },
        objectql: bindCatalogFromTables({
            find: async (name: string) => tables[name] ?? [],
            registry: { getAllApps: () => [], getAllObjects: () => [] },
            getSchema: () => undefined,
        }, tables),
        protocol: { getMetaItems: async () => ({ items: APPS }) },
        ...(security ? { security } : {}),
    };
}

async function meApps(host: Services, kernel?: unknown) {
    const warned: string[] = [];
    const app = new Hono();
    registerCurrentUserEndpoints({
        rawApp: app,
        ctx: {
            logger: { debug() {}, warn: (message: string) => { warned.push(message); } },
            getService: locator(host),
            ...(kernel ? { getKernel: () => kernel } : {}),
        } as never,
    });
    const res = await app.request('http://localhost/api/v1/me/apps');
    expect(res.status).toBe(200);
    return { names: ((await res.json()) as { apps: { name: string }[] }).apps.map((item) => item.name), warned };
}

/** A judge that leaves out the app named `empty`. */
function judge() {
    const asked: AppOfferRequest<{ name: string }>[] = [];
    return { asked, offeredApps: async (request: AppOfferRequest<{ name: string }>) => { asked.push(request); return request.apps.filter((item) => item.name !== 'empty'); } };
}

describe('GET /me/apps and the app-offer service', () => {
    it('lists what the service offers, asked about the apps the person may enter', async () => {
        const offer = judge();
        expect((await meApps({ ...environment(), [APP_OFFER_SERVICE]: offer })).names).toEqual(['open']);
        expect(offer.asked).toHaveLength(1);
        expect(offer.asked[0]!.apps.map((item) => item.name)).toEqual(['open', 'empty']);
        // The capabilities their permission sets grant are on the caller.
        expect(offer.asked[0]!.caller).toMatchObject({ userId: USER });
        expect(offer.asked[0]!.caller.systemPermissions).toContain('qa.granted');
    });

    it('no such service: every app the person may enter is listed', async () => {
        expect(await meApps(environment())).toEqual({ names: ['open', 'empty'], warned: [] });
    });

    it('the service fails: every app the person may enter is listed, and the failure is logged', async () => {
        const failing = { offeredApps: async () => { throw new Error('boom'); } };
        const { names, warned } = await meApps({ ...environment(), [APP_OFFER_SERVICE]: failing });
        expect(names).toEqual(['open', 'empty']);
        expect(warned.filter((message) => message.includes('/me/apps'))).toHaveLength(1);
    });

    it('no security service: nothing is withheld, and the service is not asked', async () => {
        const offer = judge();
        expect((await meApps({ ...environment(null), [APP_OFFER_SERVICE]: offer })).names).toContain('empty');
        expect(offer.asked).toEqual([]);
    });

    it('a host of several environments: its own judge is asked, and reads the services of the person\'s environment', async () => {
        const offer = judge();
        const own = environment();
        const kernel = { getService: locator(own) };
        const host = {
            [APP_OFFER_SERVICE]: offer,
            security: 'the host\'s own',
            'kernel-resolver': { resolveKernel: async () => kernel },
        };
        expect((await meApps(host, { getService: locator(host) })).names).toEqual(['open']);
        const { resolveService } = offer.asked[0]!;
        expect(await resolveService('security')).toBe(own.security);
        expect(await resolveService('not_there')).toBeUndefined();
    });
});
