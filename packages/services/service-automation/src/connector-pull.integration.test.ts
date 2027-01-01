// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#20919] The connector sync executor end to end: a declared `rest`
 * connector instance, materialized by this plugin through the REAL `rest`
 * provider (`@objectstack/connector-rest`), reads a local HTTP fixture server
 * over a real socket; the records go through the moved import runner into a
 * real ObjectQL engine on SQLite.
 *
 * Two pulls on one mapping (`mode: 'upsert'`, `upsertKey: ['external_id']`,
 * `watermark: { field: 'updated_at', param: 'since' }`):
 *
 *   1. the first sends no `since` (no position is committed yet) and creates both
 *      records;
 *   2. the second sends `since` = the position the first committed on its
 *      `sys_sync_run` row (ADR-0153 D2): the highest `synced_at` it wrote, the
 *      field `fieldMapping` copies `updated_at` onto — and the server answers with one changed record and one new one: the changed one
 *      is UPDATED by its match key, the new one created.
 *
 * `connector-rest` is imported from its source by relative path: its own
 * dev-dependency on this package means a manifest edge back would close a
 * cycle, so the read is declared as a cross-package test input instead.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect, afterEach } from 'vitest';
import { LiteKernel } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysSecret } from '@objectstack/platform-objects';
import { ConnectorRestPlugin } from '../../../connectors/connector-rest/src/index.js';
import { AutomationServicePlugin } from './plugin.js';
import type { AutomationEngine } from './engine.js';
import { SysConnectorConnection } from './sys-connector-connection.object.js';
import { SysConnectorCredential } from './sys-connector-credential.object.js';
import { SysSyncRun } from './sys-sync-run.object.js';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import type { CryptoHandle, IAutomationService, ICryptoProvider } from '@objectstack/spec/contracts';
import type { ConnectorPullProtocol } from './connector-pull.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const CONTACT = {
    name: 'contact',
    label: 'Contact',
    managedBy: 'synced',
    fields: {
        external_id: { name: 'external_id', label: 'External id', type: 'text' },
        name: { name: 'name', label: 'Name', type: 'text' },
        synced_at: { name: 'synced_at', label: 'Synced at', type: 'text' },
    },
};

const MAPPING = {
    name: 'crm_contacts',
    targetObject: 'contact',
    fieldMapping: [
        { source: 'id', target: 'external_id' },
        { source: 'name', target: 'name' },
        { source: 'updated_at', target: 'synced_at' },
    ],
    mode: 'upsert',
    upsertKey: ['external_id'],
    connectorSource: {
        connector: 'crm_api',
        action: 'request',
        input: { method: 'GET', path: '/contacts' },
        recordsPath: 'body.results',
        watermark: { field: 'updated_at', param: 'since' },
        deletePolicy: 'ignore',
    },
};

const SYSTEM = { isSystem: true };

/** The fixture CRM: answers `GET /contacts` from `pages`, recording each request's query. */
function startFixture(pages: Array<Array<Record<string, unknown>>>): Promise<{ server: Server; base: string; seen: URLSearchParams[] }> {
    const seen: URLSearchParams[] = [];
    let call = 0;
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
        const url = new URL(req.url ?? '/', 'http://fixture');
        if (req.method !== 'GET' || url.pathname !== '/contacts') {
            res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"not found"}');
            return;
        }
        seen.push(url.searchParams);
        const results = pages[Math.min(call++, pages.length - 1)];
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ results }));
    });
    return new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address() as AddressInfo;
            resolve({ server, base: `http://127.0.0.1:${port}`, seen });
        });
    });
}

type InsertOptions = NonNullable<Parameters<ObjectQL['insert']>[2]>;
type UpdateOptions = NonNullable<Parameters<ObjectQL['update']>[2]>;

/** The import runner's protocol surface over a real ObjectQL engine, plus the metadata read. */
function protocolOver(ql: ObjectQL): ConnectorPullProtocol {
    return {
        async getMetaItem({ type, name }) {
            if (type === 'mapping' && name === MAPPING.name) return { type, name, item: MAPPING };
            if (type === 'object') {
                const item = ql.registry.getObject(name);
                return item ? { type, name, item } : undefined;
            }
            return undefined;
        },
        async findData({ object, query, context }) {
            // `count` is the door's own; the engine never sees it.
            const { object: _omit, count: _count, ...rest } = (query ?? {}) as EngineQueryOptions & { object?: string; count?: unknown };
            const options: EngineQueryOptions = { ...rest, context: context as EngineQueryOptions['context'] };
            return { object, records: await ql.find(object, options) };
        },
        async createData({ object, data, context }) {
            const options: InsertOptions = { context: context as InsertOptions['context'] };
            return ql.insert(object, data, options);
        },
        async updateData({ object, id, data, context }) {
            const options: UpdateOptions = { where: { id }, context: context as UpdateOptions['context'] };
            return ql.update(object, data, options);
        },
    };
}

/** A kernel with the pull's executor, the real `rest` provider and one declared `rest` instance, `crm_api`. */
async function bootPull(ql: ObjectQL, automation: AutomationServicePlugin, instance: Record<string, unknown>): Promise<LiteKernel> {
    const kernel = new LiteKernel({ logger: { level: 'silent' } } as never);
    // The run record's object is registered through the manifest at init(),
    // and its rows live in the engine `objectql` serves: without both the
    // plugin keeps no read position.
    kernel.use({
        name: 'test.manifest', type: 'standard' as const, version: '1.0.0',
        async init(ctx: any) { ctx.registerService('manifest', { register() {} }); },
        async start() {},
    } as never);
    kernel.use(automation);
    kernel.use(new ConnectorRestPlugin());
    kernel.use({
        name: 'test.harness',
        type: 'standard' as const,
        version: '1.0.0',
        dependencies: ['com.objectstack.service-automation'],
        async init(ctx: any) {
            // The declared `connectors[]` entry, as `registerApp` stores it.
            ctx.registerService('objectql', {
                find: ql.find.bind(ql), insert: ql.insert.bind(ql), update: ql.update.bind(ql),
                registry: {
                    listItems: (type: string) => (type === 'connector'
                        ? [{ name: 'crm_api', label: 'CRM', type: 'api', provider: 'rest', ...instance }]
                        : []),
                },
            });
            ctx.registerService('data', ql);
            ctx.registerService('protocol', protocolOver(ql));
        },
        async start() {},
    } as never);
    await kernel.bootstrap();
    return kernel;
}

describe('[#20919] connector pull, end to end through a real rest connector', () => {
    let kernel: LiteKernel | undefined;
    let server: Server | undefined;

    afterEach(async () => {
        try { await kernel?.shutdown(); } catch { /* noop */ }
        await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
        kernel = undefined;
        server = undefined;
    });

    it('writes the pulled rows, then upserts by match key with the watermark read from the committed position', async () => {
        const fixture = await startFixture([
            [
                { id: 'c1', name: 'Ada', updated_at: '2026-01-01T00:00:00.000Z' },
                { id: 'c2', name: 'Grace', updated_at: '2026-01-02T00:00:00.000Z' },
            ],
            [
                { id: 'c2', name: 'Grace Hopper', updated_at: '2026-01-03T00:00:00.000Z' },
                { id: 'c3', name: 'Edsger', updated_at: '2026-01-04T00:00:00.000Z' },
            ],
        ]);
        server = fixture.server;

        const ql = new ObjectQL();
        ql.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
        await ql.init();
        ql.registry.registerObject(CONTACT as any);
        ql.registry.registerObject(SysSyncRun as any);
        await ql.syncSchemas();
        // A real `single` install's Default Organization: the system writes below
        // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
        await installDefaultOrganization(ql);

        const automation = new AutomationServicePlugin({ suspendedRunStore: 'memory' });
        kernel = await bootPull(ql, automation, { providerConfig: { baseUrl: fixture.base } });

        // Pull 1: no position committed, so no starting point — the full set.
        const first = await automation.pullConnectorSource({ mapping: 'crm_contacts', context: SYSTEM });
        expect(first.summary.errors, JSON.stringify(first.summary.results)).toBe(0);
        expect({ pulled: first.pulled, created: first.summary.created, updated: first.summary.updated })
            .toEqual({ pulled: 2, created: 2, updated: 0 });
        expect(fixture.seen[0].has('since')).toBe(false);
        expect(first.watermark).toEqual({
            field: 'updated_at', target: 'synced_at', param: 'since', from: undefined, committed: '2026-01-02T00:00:00.000Z',
        });

        // Pull 2: the starting point is the position pull 1 committed.
        // [#20281 stage ③] Taken through the kernel's `automation` SERVICE —
        // `IAutomationService.pullConnectorSource`, the door a job's `pull` run
        // form binds through — not the plugin instance: the engine serves it
        // from the executor the plugin attached at init().
        const service = kernel.getService<IAutomationService>('automation');
        const second = await service.pullConnectorSource!({ mapping: 'crm_contacts', context: SYSTEM });
        expect(fixture.seen[1].get('since')).toBe('2026-01-02T00:00:00.000Z');
        expect(second.watermark?.from).toBe('2026-01-02T00:00:00.000Z');
        // The contract declares the runner's tallies, not its per-row results,
        // so the failure message carries the whole summary as the service sent it.
        expect(second.summary.errors, JSON.stringify(second.summary)).toBe(0);
        expect({ pulled: second.pulled, created: second.summary.created, updated: second.summary.updated })
            .toEqual({ pulled: 2, created: 1, updated: 1 });

        const rows = await ql.find('contact', { orderBy: [{ field: 'external_id', order: 'asc' }], context: SYSTEM });
        expect(rows.map((r: any) => ({ external_id: r.external_id, name: r.name, synced_at: r.synced_at }))).toEqual([
            { external_id: 'c1', name: 'Ada', synced_at: '2026-01-01T00:00:00.000Z' },
            { external_id: 'c2', name: 'Grace Hopper', synced_at: '2026-01-03T00:00:00.000Z' },
            { external_id: 'c3', name: 'Edsger', synced_at: '2026-01-04T00:00:00.000Z' },
        ]);
    });
});

describe('connector pull through a connector that is signed in once per organization', () => {
    let kernel: LiteKernel | undefined;
    let server: Server | undefined;

    afterEach(async () => {
        try { await kernel?.shutdown(); } catch { /* noop */ }
        await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
        kernel = undefined;
        server = undefined;
    });

    /**
     * The fixture CRM and its sign-in, on one server. The code is the account
     * that signs in, and its access token names that account; `/contacts` answers
     * the one contact the token's account holds.
     */
    async function startSignedInFixture(): Promise<string> {
        server = createServer(async (req, res) => {
            const answer = (status: number, body: unknown) => {
                res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
            };
            if (req.url === '/token') {
                let form = '';
                for await (const chunk of req) form += chunk;
                const account = new URLSearchParams(form).get('code');
                return answer(200, { access_token: `dummy-at-${account}`, refresh_token: `dummy-rt-${account}`, token_type: 'Bearer', expires_in: 3600 });
            }
            const account = /^Bearer dummy-at-(.+)$/.exec(req.headers.authorization ?? '')?.[1];
            if (!account) return answer(401, { error: 'signed out' });
            return answer(200, { results: [{ id: `contact_of_${account}`, name: account, updated_at: '2026-01-01T00:00:00.000Z' }] });
        });
        await new Promise<void>((r) => server!.listen(0, '127.0.0.1', () => r()));
        return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
    }

    it('each organization\'s pull reads through its own connection', async () => {
        const base = await startSignedInFixture();
        const ql = new ObjectQL();
        ql.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
        await ql.init();
        for (const object of [CONTACT, SysSyncRun, SysSecret, SysConnectorCredential, SysConnectorConnection]) ql.registry.registerObject(object as any);
        await ql.syncSchemas();
        ql.setCryptoProvider({
            async encrypt(plain: string) { return { id: `sec_${plain}`, kmsKeyId: 'test', alg: 'test', version: 1, ciphertext: [...plain].reverse().join('') }; },
            async decrypt(handle: CryptoHandle) { return [...handle.ciphertext].reverse().join(''); },
            async rotateKey(handle: CryptoHandle) { return handle; },
            digest: (plain: string) => `d:${plain.length}`,
            keyedDigest: async (plain: string) => `k:${plain.length}`,
        } as ICryptoProvider);

        kernel = await bootPull(ql, new AutomationServicePlugin({
            suspendedRunStore: 'memory',
            credentialResolver: () => 'dummy-client-secret',
            connectorOAuthRedirectUri: 'https://app.example.com/callback',
        }), {
            providerConfig: { baseUrl: base },
            auth: {
                type: 'oauth2', grant: 'authorization_code', authorizationUrl: 'https://idp.example.com/authorize',
                tokenUrl: `${base}/token`, clientId: 'client', credentialRef: 'CRM_CLIENT_SECRET',
            },
        });
        const engine = kernel.getService<AutomationEngine>('automation');
        const organizations = ['org_a', 'org_b'];
        for (const tenantId of organizations) {
            const context = { userId: 'usr_admin', tenantId } as never;
            const begun = await engine.beginConnectorConnection({ connector: 'crm_api', context });
            const state = new URL(begun.authorizationUrl).searchParams.get('state')!;
            await engine.completeConnectorConnection({ query: { state, code: tenantId }, context });
        }

        for (const tenantId of organizations) {
            const pulled = await engine.pullConnectorSource!({ mapping: 'crm_contacts', context: { isSystem: true, tenantId } });
            expect(pulled.summary, JSON.stringify(pulled.summary)).toMatchObject({ created: 1, errors: 0 });
        }

        const rows = await ql.find('contact', { orderBy: [{ field: 'external_id', order: 'asc' }], context: SYSTEM });
        expect(rows.map((r: any) => [r.organization_id, r.external_id])).toEqual([
            ['org_a', 'contact_of_org_a'],
            ['org_b', 'contact_of_org_b'],
        ]);
    });
});
