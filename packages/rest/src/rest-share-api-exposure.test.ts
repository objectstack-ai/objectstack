// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42205] The record-sharing routes honour the object's API exposure.
 *
 * `GET` / `POST {basePath}/data/:object/:id/shares` and
 * `DELETE …/shares/:shareId` used to ask only the authenticated-caller floor,
 * so an object declaring `enable.apiEnabled: false` — which every other
 * `/data/:object…` route refuses with 404 `OBJECT_API_DISABLED` — still
 * answered share list, grant and revoke. They now ask the same
 * `enforceApiAccess` gate: listing reads the record (`get`), granting and
 * revoking change who may reach it (`update`).
 *
 * Every case drives the REAL route handler with a sharing service whose verbs
 * are spies, and asserts both the wire answer and whether the service was
 * reached: a refusal that still ran the verb is not a refusal.
 */

import { describe, it, expect, vi } from 'vitest';
// Handlers reachable from the mounted route table load objectql lazily; pay
// that load during collection, not inside a case's clocked window.
import '@objectstack/objectql';
import { RestServer } from './rest-server.js';

const LIST = '/api/v1/data/:object/:id/shares';
const REVOKE = '/api/v1/data/:object/:id/shares/:shareId';

const ENABLES: Record<string, unknown> = {
    open_obj: undefined,
    hidden_obj: { apiEnabled: false },
    get_only: { apiMethods: ['get'] },
    writer: { apiMethods: ['get', 'update'] },
    deny_all: { apiMethods: [] },
};

ENABLES.sys_api_key = undefined;

const OBJECTS = Object.entries(ENABLES).map(([name, enable]) =>
    enable === undefined ? { name } : { name, enable },
);

function makeProtocol() {
    const list = async ({ type }: { type: string }) => ({ type, items: type === 'object' ? OBJECTS : [] });
    return {
        getMetaItems: vi.fn(list),
        getMetaItemsForExecution: vi.fn(list),
        getMetaItem: vi.fn(async ({ type, name }: { type: string; name: string }) =>
            ({ type, name, item: type === 'object' ? OBJECTS.find((o) => o.name === name) : undefined })),
    } as any;
}

function makeRes() {
    const out: { status: number; body: any } = { status: 200, body: undefined };
    const res: any = {
        status: (c: number) => { out.status = c; return res; },
        json: (b: any) => { out.body = b; return res; },
        send: (b: any) => { out.body = b; return res; },
        setHeader: () => res, header: () => res, set: () => res,
        end: () => res,
    };
    return { res, out };
}

function boot(opts: { context?: Record<string, unknown>; protocolFails?: boolean } = {}) {
    const service = {
        listShares: vi.fn(async () => [{ id: 'shr_1' }]),
        grant: vi.fn(async () => ({ id: 'shr_2' })),
        revoke: vi.fn(async () => undefined),
    };
    const protocol = makeProtocol();
    const rest = new RestServer(
        { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), use: vi.fn(), listen: vi.fn(), close: vi.fn() } as any,
        protocol,
        { api: { requireAuth: false, version: 'v1' } } as any,
        undefined, undefined, undefined, undefined, undefined,
        undefined,
        (async () => service) as any,
    );
    (rest as any).resolveExecCtx = async () => opts.context ?? { userId: 'u_admin' };
    (rest as any).resolveProtocol = async () => {
        if (opts.protocolFails) throw new Error('kernel could not be created');
        return protocol;
    };
    rest.registerRoutes();

    const drive = async (method: string, path: string, object: string) => {
        const found = rest.getRoutes().find((r: any) => r.method === method && r.path === path);
        if (!found) throw new Error(`route not registered: ${method} ${path}`);
        const { res, out } = makeRes();
        await found.handler(
            {
                method, path, headers: {}, query: {},
                body: { recipientType: 'user', recipientId: 'u_2', accessLevel: 'read' },
                params: { object, id: 'r1', shareId: 'shr_1' },
            } as any,
            res,
        );
        return out;
    };
    return { service, drive };
}

const ROUTES = [
    { name: 'list', method: 'GET', path: LIST, verb: 'listShares', operation: 'get', served: 200 },
    { name: 'grant', method: 'POST', path: LIST, verb: 'grant', operation: 'update', served: 201 },
    { name: 'revoke', method: 'DELETE', path: REVOKE, verb: 'revoke', operation: 'update', served: 204 },
] as const;

describe('record-sharing routes honour the object API exposure (#42205)', () => {
    for (const route of ROUTES) {
        it(`${route.name}: an apiEnabled:false object is refused 404 OBJECT_API_DISABLED and the service is not reached`, async () => {
            const { service, drive } = boot();
            const out = await drive(route.method, route.path, 'hidden_obj');
            expect(out.status).toBe(404);
            expect(out.body?.error?.code).toBe('OBJECT_API_DISABLED');
            expect(out.body?.error?.details?.object).toBe('hidden_obj');
            // The nested ADR-0112 D5 position only: no flat sibling `code`.
            expect(out.body?.code).toBeUndefined();
            expect(service[route.verb]).not.toHaveBeenCalled();
        });

        it(`${route.name}: an object with no enable block is served`, async () => {
            const { service, drive } = boot();
            const out = await drive(route.method, route.path, 'open_obj');
            expect(out.status).toBe(route.served);
            expect(service[route.verb]).toHaveBeenCalledTimes(1);
        });

        it(`${route.name}: apiMethods [] refuses 405 OBJECT_API_METHOD_NOT_ALLOWED`, async () => {
            const { service, drive } = boot();
            const out = await drive(route.method, route.path, 'deny_all');
            expect(out.status).toBe(405);
            expect(out.body?.error?.code).toBe('OBJECT_API_METHOD_NOT_ALLOWED');
            expect(out.body?.error?.details?.allowed).toEqual([]);
            expect(service[route.verb]).not.toHaveBeenCalled();
        });

        it(`${route.name}: asks the '${route.operation}' operation of a narrowed apiMethods`, async () => {
            const { service, drive } = boot();
            // `get_only` serves `get` alone; `writer` serves `get` and `update`.
            const narrow = await drive(route.method, route.path, 'get_only');
            if (route.operation === 'get') {
                expect(narrow.status).toBe(route.served);
            } else {
                expect(narrow.status).toBe(405);
                expect(narrow.body?.error?.code).toBe('OBJECT_API_METHOD_NOT_ALLOWED');
            }
            const wide = await drive(route.method, route.path, 'writer');
            expect(wide.status).toBe(route.served);
            expect(service[route.verb]).toHaveBeenCalledTimes(route.operation === 'get' ? 2 : 1);
        });
    }

    // The gate also carries the API-key management rule: a write to
    // `sys_api_key` from a caller an API key admitted is refused 403 before
    // the service, the answer every other `/data` write gives it.
    for (const route of ROUTES.filter((r) => r.operation === 'update')) {
        it(`${route.name}: an API-key caller writing sys_api_key is refused 403 PERMISSION_DENIED`, async () => {
            const { service, drive } = boot({ context: { userId: 'u_admin', __admittedBy: 'api_key' } });
            const out = await drive(route.method, route.path, 'sys_api_key');
            expect(out.status).toBe(403);
            expect(out.body?.error?.code).toBe('PERMISSION_DENIED');
            expect(service[route.verb]).not.toHaveBeenCalled();
        });
    }

    it('list: an API-key caller may still read sys_api_key grants (the rule is about writes)', async () => {
        const { service, drive } = boot({ context: { userId: 'u_admin', __admittedBy: 'api_key' } });
        const out = await drive('GET', LIST, 'sys_api_key');
        expect(out.status).toBe(200);
        expect(service.listShares).toHaveBeenCalledTimes(1);
    });

    for (const route of ROUTES) {
        it(`${route.name}: a protocol that cannot be resolved answers 501 and the service is not reached`, async () => {
            const { service, drive } = boot({ protocolFails: true });
            const out = await drive(route.method, route.path, 'hidden_obj');
            expect(out.status).toBe(501);
            expect(out.body?.error?.code).toBe('NOT_IMPLEMENTED');
            expect(service[route.verb]).not.toHaveBeenCalled();
        });
    }
});
