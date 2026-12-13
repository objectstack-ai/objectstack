// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0066 D4, ADR-0150 D4] An action's gate is judged by the declaration
// that owns the handler that runs, for declarations laid as rows of a real
// `sys_metadata` store (SQLite file) and read into the registry by the
// protocol's own hydration (`loadMetaFromDb`), in every registration order,
// on a fresh boot per case: a caller the owning declaration refuses runs
// nothing; a caller it admits runs the call.

import '@objectstack/metadata';
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadata, SysMetadataHistoryObject, SysMetadataAuditObject } from '@objectstack/platform-objects/metadata';
import { HttpDispatcher } from '../http-dispatcher.js';
import { invokeBusinessAction, readMergedItems, type ActionExecutionDeps } from '../action-execution.js';

const A = 'com.qa.ownergate';
const PREFIX = '/api/v1';
const body = { language: 'js', source: 'return 1;', capabilities: [] };
const noGate = { userId: 'u_none', isSystem: false, systemPermissions: [] };
const ownerGate = { userId: 'u_owner', isSystem: false, systemPermissions: ['owner_gate'] };
const exposed = { ai: { exposed: true, description: 'Approve the record this action is invoked on, for an agent.' } };

const live: ObjectQL[] = [];
const roots: string[] = [];
afterEach(async () => {
    while (live.length) {
        try { await live.pop()?.destroy(); } catch { /* noop */ }
    }
    while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true });
});

type Shape = 'body' | 'target';
type Order = { rows: 'package row first' | 'environment row first'; handler: 'before hydration' | 'after hydration' };
const ORDERS: Order[] = [];
for (const rows of ['package row first', 'environment row first'] as const) {
    for (const handler of ['before hydration', 'after hydration'] as const) ORDERS.push({ rows, handler });
}
const named = (order: Order) => `${order.rows}, handler ${order.handler}`;

/**
 * One fresh boot over a fresh store: the declarations laid as stored rows in
 * `order.rows` and read in by the protocol's hydration, the handler registered
 * before or after that hydration.
 */
async function boot(shape: Shape, order: Order) {
    const root = mkdtempSync(join(tmpdir(), 'os-owner-gate-'));
    roots.push(root);
    const engine = new ObjectQL();
    live.push(engine);
    engine.registry.logLevel = 'silent';
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(root, 'db.sqlite') }, useNullAsDefault: true }), true);
    await engine.init();
    engine.registry.registerObject(SysMetadata as any, 'objectstack-test');
    engine.registry.registerObject(SysMetadataHistoryObject as any, 'objectstack-test');
    engine.registry.registerObject(SysMetadataAuditObject as any, 'objectstack-test');
    // A writable package: installed, no read-only manifest scope, no code item of the name.
    engine.registry.installPackage({ id: A, name: A, namespace: 'ownergate', version: '1.0.0', type: 'app' } as any, 'code');
    engine.registry.registerObject({ name: 'account', label: 'Account', fields: { name: { type: 'text', label: 'Name' } } } as any, A);
    await engine.syncSchemas();
    const protocol = new ObjectStackProtocolImplementation(engine as any);
    const ran: string[] = [];
    const bindHandler = () => engine.registerAction('account', 'approve', () => { ran.push('alpha'); return 'ran alpha'; }, `app:${A}`);
    const lay = (packageId: string | null, definition: Record<string, unknown>) => engine.insert('sys_metadata', {
        type: 'action', name: 'approve', namespace: 'default', package_id: packageId, scope: 'platform', strategy: 'merge',
        state: 'active', version: 1, metadata: JSON.stringify(definition),
    }, { context: { isSystem: true } } as any);
    const packageRow = () => lay(A, {
        name: 'approve', label: 'alpha', type: 'script', objectName: 'account', target: 'approve', body,
        requiredPermissions: ['owner_gate'], ...exposed,
    });
    const environmentRow = () => lay(null, {
        name: 'approve', label: 'env', type: 'script', objectName: 'account',
        ...(shape === 'target' ? { target: 'approve' } : { body }), ...exposed,
    });
    if (order.handler === 'before hydration') bindHandler();
    for (const row of order.rows === 'package row first' ? [packageRow, environmentRow] : [environmentRow, packageRow]) await row();
    await (protocol as any).loadMetaFromDb();
    if (order.handler === 'after hydration') bindHandler();
    const services: Record<string, unknown> = { objectql: engine, data: engine, protocol };
    const get = (name: string) => services[name] ?? null;
    const kernel: any = { context: { getService: get }, getService: get, getServiceAsync: async (name: string) => get(name) };
    const post = async (path: string, ec: Record<string, unknown>) => {
        const dispatcher = new HttpDispatcher(kernel);
        (dispatcher as any).timedResolveExecutionContext = async () => ({ ...ec });
        const request = new Request(`http://localhost${PREFIX}${path}`, {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
        });
        const res: any = await dispatcher.dispatch('POST', path, {}, {}, { request } as any, PREFIX);
        return res.response as { status: number; body: any };
    };
    const deps = {
        resolveService: (async (_ctx: unknown, name: string) => get(name) ?? undefined) as any,
        getObjectQL: async () => engine,
    } as ActionExecutionDeps;
    const runAction = (ec: Record<string, unknown>) =>
        invokeBusinessAction(deps, { request: {} } as any, 'approve', { objectName: 'account' }, {
            driver: engine, ec, getMeta: () => undefined,
            readObjects: () => readMergedItems(protocol, 'object'),
            readActions: () => readMergedItems(protocol, 'action'),
            callData: async () => ({}),
        } as any).catch((error: any) => ({ thrown: [error?.status, error?.code] }));
    return { engine, post, runAction, ran };
}

const ROUTES = ['/actions/_env/account/approve', '/actions/account/approve', '/actions/ownergate/account/approve'] as const;

describe('an action\'s gate is judged by the declaration that owns the handler that runs, through the real hydration', () => {
    for (const shape of ['body', 'target'] as const) {
        it(`an action's gate is judged by the declaration that owns the handler that runs, on every address (${shape})`, async () => {
            for (const order of ORDERS) {
                for (const route of ROUTES) {
                    const { post, ran } = await boot(shape, order);
                    const refused = await post(route, noGate);
                    expect([refused.status, refused.body?.error?.code], `${named(order)}, ${route}: ${JSON.stringify(refused.body)}`).toEqual([403, 'PERMISSION_DENIED']);
                    expect(ran, `${named(order)}, ${route}`).toEqual([]);
                }
            }
        }, 60_000);

        it(`an action's gate is judged by the declaration that owns the handler that runs, on the MCP door (${shape})`, async () => {
            for (const order of ORDERS) {
                const { runAction, ran } = await boot(shape, order);
                const answer: any = await runAction(noGate);
                expect(answer?.thrown, `${named(order)}: ${JSON.stringify(answer)}`).toEqual([403, 'PERMISSION_DENIED']);
                expect(ran, named(order)).toEqual([]);
            }
        }, 60_000);

        it(`CONTROL — a caller the owning declaration admits runs the package's handler (${shape})`, async () => {
            for (const order of ORDERS) {
                for (const route of ROUTES) {
                    const { post, ran } = await boot(shape, order);
                    const admitted = await post(route, ownerGate);
                    expect([admitted.status, admitted.body?.data], `${named(order)}, ${route}: ${JSON.stringify(admitted.body)}`).toEqual([200, 'ran alpha']);
                    expect(ran, `${named(order)}, ${route}`).toEqual(['alpha']);
                }
            }
        }, 60_000);
    }
});
