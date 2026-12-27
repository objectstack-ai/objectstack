// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42700] The app navigation's dataset arm answers alike on both transports:
 * the dispatcher (`HttpDispatcher#dispatch`, what a host that mounts only the
 * catch-all serves) and `RestServer`. A `dashboard` or named `report` entry
 * whose every dataset is refused for the caller is in neither app list and in
 * neither by-name read, and one dataset the caller may read keeps it in all
 * four.
 *
 * The rule itself is pinned in `@objectstack/rest`
 * (`meta-app-nav-dataset-admission.test.ts`); this file pins that the
 * dispatcher hands the shared gate the ports it needs. The verdict is the real
 * analytics service's, over one `security` double.
 */

import { describe, it, expect, vi } from 'vitest';
import { RestServer } from '@objectstack/rest';
import { AnalyticsServicePlugin } from '@objectstack/service-analytics';
// The dispatcher's source reaches `import('@objectstack/metadata')`: pay its load at collection,
// not inside a clocked window (`pnpm check:test-source-alias`).
import '@objectstack/metadata';
import { HttpDispatcher } from '../http-dispatcher.js';

const text = { type: 'text' };
const STORE: Record<string, any[]> = {
    object: [{ name: 'deal', fields: { id: text } }, { name: 'invoice', fields: { id: text } }],
    dataset: ['deal', 'invoice'].map((object) => ({
        name: `${object}s`, label: object, object, dimensions: [], measures: [{ name: 'cnt', label: 'Count', aggregate: 'count' }],
    })),
    dashboard: [
        { name: 'deals', label: 'Deals', widgets: [{ id: 'w', type: 'metric', dataset: 'deals', values: ['cnt'] }] },
        { name: 'both', label: 'Both', widgets: [{ id: 'w', type: 'metric', dataset: 'deals', values: ['cnt'] }, { id: 'v', type: 'metric', dataset: 'invoices', values: ['cnt'] }] },
    ],
    report: [{ name: 'deal_report', label: 'Deals', type: 'summary', dataset: 'deals', values: ['cnt'] }],
    app: [{
        name: 'crm', label: 'CRM',
        navigation: [
            { id: 'n_deals', type: 'dashboard', dashboardName: 'deals' },
            { id: 'n_both', type: 'dashboard', dashboardName: 'both' },
            { id: 'n_report', type: 'report', reportName: 'deal_report' },
            { id: 'n_page', type: 'page', pageName: 'home' },
        ],
        areas: [{ id: 'a_deals', label: 'Deals', navigation: [{ id: 'n_area', type: 'dashboard', dashboardName: 'deals' }] }],
    }],
};
const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const singular = (type: unknown): string => String(type ?? '').replace(/s$/, '');

async function boot(readable: string[]) {
    const ctx = { userId: 'u_member', isSystem: false, systemPermissions: [] };
    const engine = {
        writeEpoch: { current: 1 },
        getObject: (name: string) => STORE.object.find((o) => o.name === name),
        hasObjectMiddleware: () => false,
        resolveEffectiveDatasource: () => undefined,
    };
    const security = {
        resolvePermissionSetNames: async () => [],
        getReadFilter: async () => undefined,
        getReadableFields: async () => ['id'],
        getQueryableFields: async () => ['id'],
        canReadObject: async (object: string, caller: any) => caller?.userId === ctx.userId && readable.includes(object),
    };
    const protocol = {
        getMetaTypes: async () => ({ types: Object.keys(STORE) }),
        getMetaItems: async ({ type }: any) => clone(STORE[singular(type)] ?? []),
        getMetaItem: async ({ type, name }: any) => ({
            type: singular(type), name, item: clone((STORE[singular(type)] ?? []).find((i) => i.name === name)),
        }),
    };
    const services: Record<string, any> = { protocol, security, data: engine, objectql: engine };
    await new AnalyticsServicePlugin().init({
        getService: (name: string) => services[name],
        registerService: (name: string, service: unknown) => { services[name] = service; },
        replaceService: (name: string, service: unknown) => { services[name] = service; },
        logger: { info() {}, warn() {}, error() {}, debug() {} },
    } as never);

    const get = (name: string) => services[name] ?? null;
    const dispatcher: any = new HttpDispatcher({ context: { getService: get }, getService: get, getServiceAsync: async (n: string) => get(n) } as any);
    dispatcher.timedResolveExecutionContext = async () => clone(ctx);
    const dispatched = async (path: string) => (await dispatcher.dispatch('GET', path, undefined, {}, { request: { headers: {} } })).response?.body?.data;

    const server: any = { listen: vi.fn(), close: vi.fn() };
    for (const verb of ['get', 'post', 'put', 'delete', 'patch', 'use']) server[verb] = vi.fn();
    const rest: any = new RestServer(server, protocol as any, {} as any);
    rest.resolveExecCtx = async () => clone(ctx);
    rest.securityServiceProvider = async () => security;
    rest.objectQLProvider = async () => engine;
    rest.analyticsServiceProvider = async () => services.analytics;
    rest.registerRoutes();
    const rested = async (path: string, params: object) => {
        const res: any = { status: () => res, header: () => res, send: () => res, setHeader() {}, json: (body: unknown) => { res.body = body; return res; } };
        await rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === `/api/v1/meta${path}`)
            .handler({ method: 'GET', params, query: {}, body: {}, headers: {} }, res);
        return res.body;
    };
    const listed = (body: any) => (Array.isArray(body) ? body : body?.items ?? [])[0];
    const ids = (app: any) => [...app.navigation, ...(app.areas ?? []).flatMap((a: any) => a.navigation)].map((e: any) => e.id);
    return {
        'dispatcher list': ids(listed(await dispatched('/meta/app'))),
        'dispatcher by name': ids((await dispatched('/meta/app/crm')).item),
        'rest list': ids(listed(await rested('/:type', { type: 'app' }))),
        'rest by name': ids((await rested('/:type/:name', { type: 'app', name: 'crm' })).item),
    };
}

const onEvery = (ids: string[]) => ({ 'dispatcher list': ids, 'dispatcher by name': ids, 'rest list': ids, 'rest by name': ids });

describe('[#42700] both transports leave out the entries whose every dataset is refused', () => {
    it.each<[string, string[], string[]]>([
        ['neither object readable', [], ['n_page']],
        ['one of two readable', ['invoice'], ['n_both', 'n_page']],
        ['both readable', ['deal', 'invoice'], ['n_deals', 'n_both', 'n_report', 'n_page', 'n_area']],
    ])('%s', async (_name, readable, expected) => {
        expect(await boot(readable)).toEqual(onEvery(expected));
    });
});
