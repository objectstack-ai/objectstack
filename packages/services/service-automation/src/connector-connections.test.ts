// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// ADR-0143 D3 / D4 — the `sys_connector_connection` store over a real ObjectQL
// engine (SQLite, a test crypto provider): a refresh and the "reconnect
// required" mark are written only over the revision they read, by the write
// itself; a store that cannot be read refuses a connect and a revoke with the
// declared 503. The values below are obvious dummies.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { resolveUserAuthzGrants } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysSecret } from '@objectstack/platform-objects';
import type { CryptoContext, CryptoHandle, ICryptoProvider } from '@objectstack/spec/contracts';

import {
    CONNECTOR_CONNECTION_OBJECT,
    ConnectorConnectionStore,
    type ConnectorConnectionRecord,
} from './connector-connections.js';
import type { ConnectorCredentialEngine } from './connector-credentials.js';
import { SysConnectorConnection } from './sys-connector-connection.object.js';
import { bindTestSecurityCatalog } from './__tests__/security-catalog.testkit.js';

const SYSTEM = { isSystem: true } as const;

function fakeCrypto(): ICryptoProvider {
    let n = 0;
    return {
        async encrypt(plain: string, _ctx: CryptoContext): Promise<CryptoHandle> {
            n += 1;
            return { id: `sec_${n}`, kmsKeyId: 'test', alg: 'test-rev', version: 1, ciphertext: [...plain].reverse().join('') };
        },
        async decrypt(handle: CryptoHandle): Promise<string> {
            return [...handle.ciphertext].reverse().join('');
        },
        async rotateKey(handle: CryptoHandle): Promise<CryptoHandle> {
            return { ...handle, version: handle.version + 1 };
        },
        digest: (plain: string) => `d:${plain.length}`,
        keyedDigest: async (plain: string) => `k:${plain.length}`,
    };
}

const engines: ObjectQL[] = [];
afterEach(async () => {
    for (const e of engines.splice(0)) {
        try { await (e as any).destroy?.(); } catch { /* noop */ }
    }
});

async function dataEngine(): Promise<ObjectQL> {
    const ql = new ObjectQL();
    engines.push(ql);
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.connect();
    ql.registerDriver(driver, true);
    await ql.init();
    for (const object of [SysSecret, SysConnectorConnection]) (ql as any).registry.registerObject(object as never, 'test');
    await ql.syncSchemas();
    ql.setCryptoProvider(fakeCrypto());
    return ql;
}

/**
 * The engine as the store sees it, with `beforeUpdate` run between the store's
 * call and the real write — another replica's write landing in that gap.
 */
function interleaved(ql: ObjectQL, beforeUpdate: () => Promise<void>): ConnectorCredentialEngine {
    let armed = true;
    return {
        find: (o, q) => ql.find(o, q as never),
        insert: (o, d, opts) => ql.insert(o, d, opts as never),
        delete: (o, opts) => {
            assertEngineDeleteDispatch(opts as never);
            return ql.delete(o, opts as never);
        },
        resolveSecretField: (o, id, f) => (ql as any).resolveSecretField(o, id, f),
        async update(o, d, opts) {
            assertEngineUpdateDispatch(d as never, opts as never);
            if (armed) {
                armed = false;
                await beforeUpdate();
            }
            return ql.update(o, d, opts as never);
        },
    };
}

async function connected(ql: ObjectQL): Promise<{ store: ConnectorConnectionStore; record: ConnectorConnectionRecord }> {
    const store = new ConnectorConnectionStore(() => ql as unknown as ConnectorCredentialEngine);
    const record = await store.connect({ organizationId: 'org_a', connectorName: 'crm', userId: 'usr_admin', refreshToken: 'dummy-rt-1' });
    return { store, record };
}

/** Another replica's reconnect: a fresh grant over the same row, revision raised. */
async function reconnectElsewhere(ql: ObjectQL, record: ConnectorConnectionRecord): Promise<void> {
    await ql.update(
        CONNECTOR_CONNECTION_OBJECT,
        { id: record.id, refresh_token: 'dummy-rt-elsewhere', status: 'connected', status_reason: null, revision: record.revision + 1 },
        { context: SYSTEM } as never,
    );
}

describe('ADR-0143 D4 — a refresh is written only over the revision it read', () => {
    it('writes a rotated token and raises the revision when the row has not moved', async () => {
        const ql = await dataEngine();
        const { store, record } = await connected(ql);
        const expiresAt = new Date('2030-01-01T00:00:00.000Z');
        expect(await store.recordRefresh(record, { refreshToken: 'dummy-rt-2', scopes: 'crm.read', expiresAt })).toBe(true);
        const now = (await store.read('org_a', 'crm'))!;
        expect(now).toMatchObject({ revision: record.revision + 1, scopes: 'crm.read', expiresAt: expiresAt.toISOString() });
        expect(await store.resolveRefreshToken(now)).toBe('dummy-rt-2');
    });

    it('a refresh that rotates nothing keeps the token and the revision, and still writes the expiry', async () => {
        const ql = await dataEngine();
        const { store, record } = await connected(ql);
        expect(await store.recordRefresh(record, { expiresAt: new Date('2030-01-01T00:00:00.000Z') })).toBe(true);
        const now = (await store.read('org_a', 'crm'))!;
        expect(now.revision).toBe(record.revision);
        expect(now.expiresAt).toBe('2030-01-01T00:00:00.000Z');
        expect(await store.resolveRefreshToken(now)).toBe('dummy-rt-1');
    });

    it('⛔ a reconnect landing between the refresh and its write is never overwritten by the stale rotation', async () => {
        const ql = await dataEngine();
        const { record } = await connected(ql);
        const store = new ConnectorConnectionStore(() => interleaved(ql, () => reconnectElsewhere(ql, record)));
        expect(await store.recordRefresh(record, { refreshToken: 'dummy-rt-stale' })).toBe(false);
        const now = (await store.read('org_a', 'crm'))!;
        expect(now.revision).toBe(record.revision + 1);
        expect(await store.resolveRefreshToken(now)).toBe('dummy-rt-elsewhere');
    });

    it('⛔ a row revoked since the refresh read it is not written', async () => {
        const ql = await dataEngine();
        const { store, record } = await connected(ql);
        expect(await store.revoke('org_a', 'crm', undefined, null)).toBe(true);
        expect(await store.recordRefresh(record, { refreshToken: 'dummy-rt-stale' })).toBe(false);
        expect(await store.read('org_a', 'crm')).toBeUndefined();
    });
});

describe('ADR-0143 D4 — "reconnect required" is written only over the revision that was refused', () => {
    it('marks the refused grant and drops its token when the row has not moved', async () => {
        const ql = await dataEngine();
        const { store, record } = await connected(ql);
        await store.markReconnectRequired(record, 'the vendor refused the grant');
        const now = (await store.read('org_a', 'crm'))!;
        expect(now).toMatchObject({ status: 'reconnect_required', statusReason: 'the vendor refused the grant', hasRefreshToken: false });
    });

    it('⛔ a reconnect landing between the refusal and its write keeps its fresh grant', async () => {
        const ql = await dataEngine();
        const { record } = await connected(ql);
        const store = new ConnectorConnectionStore(() => interleaved(ql, () => reconnectElsewhere(ql, record)));
        await store.markReconnectRequired(record, 'the vendor refused the grant');
        const now = (await store.read('org_a', 'crm'))!;
        expect(now).toMatchObject({ status: 'connected', revision: record.revision + 1, hasRefreshToken: true });
        expect(await store.resolveRefreshToken(now)).toBe('dummy-rt-elsewhere');
    });
});

describe('ADR-0143 D5 — a reconnect is written only over the revision it read', () => {
    it('replaces the grant and raises the revision', async () => {
        const ql = await dataEngine();
        const { store, record } = await connected(ql);
        const again = await store.connect({ organizationId: 'org_a', connectorName: 'crm', refreshToken: 'dummy-rt-again' });
        expect(again.id).toBe(record.id);
        expect(again.revision).toBe(record.revision + 1);
        expect(await store.resolveRefreshToken(again)).toBe('dummy-rt-again');
    });

    it('⛔ a reconnect racing another one refuses 503 and keeps nothing of its own', async () => {
        const ql = await dataEngine();
        const { record } = await connected(ql);
        const store = new ConnectorConnectionStore(() => interleaved(ql, () => reconnectElsewhere(ql, record)));
        await expect(store.connect({ organizationId: 'org_a', connectorName: 'crm', refreshToken: 'dummy-rt-loser' }))
            .rejects.toMatchObject({ name: 'ConnectorCredentialUnavailableError', status: 503 });
        const now = (await store.read('org_a', 'crm'))!;
        expect(await store.resolveRefreshToken(now)).toBe('dummy-rt-elsewhere');
    });
});

describe('ADR-0143 D5 — a connection store that cannot be read refuses 503, never 500', () => {
    const unreadable = (): ConnectorCredentialEngine => ({
        find: async () => { throw new Error('dummy driver failure naming row 42'); },
        insert: async () => { throw new Error('not reached'); },
        update: async (_o, d, opts) => {
            assertEngineUpdateDispatch(d as never, opts as never);
            throw new Error('not reached');
        },
        delete: async (_o, opts) => {
            assertEngineDeleteDispatch(opts as never);
            throw new Error('not reached');
        },
    });

    it.each([
        ['connect', (s: ConnectorConnectionStore) => s.connect({ organizationId: 'org_a', connectorName: 'crm', refreshToken: 'dummy-rt' })],
        ['revoke', (s: ConnectorConnectionStore) => s.revoke('org_a', 'crm', undefined, null)],
    ] as const)('⛔ %s', async (_verb, act) => {
        const err = await act(new ConnectorConnectionStore(unreadable)).catch((e: unknown) => e);
        expect(err).toMatchObject({ name: 'ConnectorCredentialUnavailableError', status: 503 });
        expect(String((err as Error).message)).not.toContain('row 42');
    });
});

describe('[#31699] a first connect that raced the boot backfill takes its row back, as the old key refused it', () => {
    /**
     * The key is `(organization_id, connector_package, connector_name)`. Between
     * this connect's read ("no row") and its insert, another connect inserted a
     * row and a booting replica's backfill stamped it with its one holder. The
     * old `(organization_id, connector_name)` key refused this insert; the wider
     * key admits it. Ablation (recorded in the PR): with the post-insert count
     * removed from `connect`, the second row stands and this pin goes red.
     */
    it('the second row is deleted and the connect is refused, nothing kept; the stamped row stands', async () => {
        const ql = await dataEngine();
        const racing: ConnectorCredentialEngine = {
            find: (o, q) => ql.find(o, q as never),
            async insert(o, d, opts) {
                await ql.insert(
                    o,
                    { organization_id: 'org_a', connector_name: 'crm', connector_package: 'com.acme.crm', grant: 'authorization_code', status: 'connected', revision: 1 },
                    { context: SYSTEM } as never,
                );
                return ql.insert(o, d, opts as never);
            },
            update: (o, d, opts) => {
                assertEngineUpdateDispatch(d as never, opts as never);
                return ql.update(o, d, opts as never);
            },
            delete: (o, opts) => {
                assertEngineDeleteDispatch(opts as never);
                return ql.delete(o, opts as never);
            },
            resolveSecretField: (o, id, f) => (ql as any).resolveSecretField(o, id, f),
        };
        const store = new ConnectorConnectionStore(() => racing);
        await expect(
            store.connect({ organizationId: 'org_a', connectorName: 'crm', userId: 'usr_admin', refreshToken: 'dummy-rt-1' }),
        ).rejects.toThrow(/changed while this connect was completing/);
        const rows = (await ql.find(CONNECTOR_CONNECTION_OBJECT, {
            where: { organization_id: 'org_a', connector_name: 'crm' },
            context: SYSTEM,
        } as never)) as Array<Record<string, unknown>>;
        expect(rows.map((r) => r.connector_package)).toEqual(['com.acme.crm']);
    });

    it('CONTROL: a first connect with no race keeps its one row', async () => {
        const ql = await dataEngine();
        const { store, record } = await connected(ql);
        expect((await store.read('org_a', 'crm'))!.id).toBe(record.id);
        const rows = (await ql.find(CONNECTOR_CONNECTION_OBJECT, { where: { organization_id: 'org_a' }, context: SYSTEM } as never)) as unknown[];
        expect(rows).toHaveLength(1);
    });
});

describe('[ruling 6271152775] a connection write made for a person carries no permission arrays beside them', () => {
    /** The context of every insert, update and delete the real engine receives, in order. */
    function writeContexts(ql: ObjectQL): () => Array<{ method: string; context: unknown }> {
        const spies = (['insert', 'update', 'delete'] as const).map((method) => ({ method, spy: vi.spyOn(ql, method) }));
        return () => spies
            .flatMap(({ method, spy }) => spy.mock.calls.map((call, i) => ({
                method,
                order: spy.mock.invocationCallOrder[i],
                context: (call[method === 'delete' ? 1 : 2] as { context?: unknown } | undefined)?.context,
            })))
            .sort((a, b) => a.order - b.order)
            .map(({ method, context }) => ({ method, context }));
    }

    it('connect, reconnect and revoke for a user: `{ isSystem: true, userId, tenantId }`, so a runAs:\'user\' hook resolves that user\'s own grants', async () => {
        const ql = await dataEngine();
        const contexts = writeContexts(ql);
        const store = new ConnectorConnectionStore(() => ql as unknown as ConnectorCredentialEngine);
        await store.connect({ organizationId: 'org_a', connectorName: 'crm', userId: 'usr_admin', refreshToken: 'dummy-rt-1' });
        await store.connect({ organizationId: 'org_a', connectorName: 'crm', userId: 'usr_admin', refreshToken: 'dummy-rt-2' });
        expect(await store.revoke('org_a', 'crm', 'usr_admin', null)).toBe(true);
        const writes = contexts().filter((w) => w.method !== 'insert' || w.context !== undefined);
        expect(writes.map((w) => w.method)).toEqual(['insert', 'update', 'delete']);
        for (const { context } of writes) expect(context).toEqual({ isSystem: true, userId: 'usr_admin', tenantId: 'org_a' });
    });

    it('CONTROL: a revoke that names nobody keeps the store\'s own system context', async () => {
        const ql = await dataEngine();
        await connected(ql);
        const contexts = writeContexts(ql);
        const store = new ConnectorConnectionStore(() => ql as unknown as ConnectorCredentialEngine);
        expect(await store.revoke('org_a', 'crm', undefined, null)).toBe(true);
        expect(contexts()).toEqual([{ method: 'delete', context: { isSystem: true, positions: [], permissions: [] } }]);
    });
});

describe("[ruling 6271152775] a runAs:'user' hook on a connection write made for a person runs on that person's grants in the connection's organization", () => {
    const EXTRA_SET = 'probe_grant_beyond_baseline';
    const text = (name: string) => ({ name, type: 'text' as const });
    /** The columns `resolveUserAuthzGrants` reads; platform-global, as in the approvals envelope suite. */
    const authzObjects = [
        { name: 'sys_user', fields: { id: { ...text('id'), primaryKey: true }, email: text('email') } },
        { name: 'sys_member', fields: { id: { ...text('id'), primaryKey: true }, user_id: text('user_id'), organization_id: text('organization_id'), role: text('role') } },
        { name: 'sys_user_position', fields: { id: { ...text('id'), primaryKey: true }, user_id: text('user_id'), position: text('position'), organization_id: text('organization_id') } },
        { name: 'sys_user_permission_set', fields: { id: { ...text('id'), primaryKey: true }, user_id: text('user_id'), permission_set: text('permission_set'), organization_id: text('organization_id') } },
    ].map((o) => ({ ...o, label: o.name, tenancy: { enabled: false } }));
    /** Read by the hook and nothing else, so the context the read carries is the hook's own. */
    const hookSink = { name: 'probe_hook_sink', label: 'Hook sink', tenancy: { enabled: false }, fields: { name: text('name') } };

    /** `usr_admin` holds {@link EXTRA_SET} in `org_a`, where `usr_peer` is a member too. */
    async function envelopeEngine(): Promise<{ ql: ObjectQL; seen: Array<Record<string, unknown>> }> {
        const ql = await dataEngine();
        for (const def of [...authzObjects, hookSink]) (ql as any).registry.registerObject(def as never, 'test');
        await ql.syncSchemas();
        bindTestSecurityCatalog(ql, { permissions: [{ name: EXTRA_SET }] });
        const sys = { context: SYSTEM } as never;
        await ql.insert('sys_user', { id: 'usr_admin', email: 'admin@example.test' }, sys);
        await ql.insert('sys_member', { id: 'm_admin', user_id: 'usr_admin', organization_id: 'org_a', role: 'member' }, sys);
        await ql.insert('sys_member', { id: 'm_peer', user_id: 'usr_peer', organization_id: 'org_a', role: 'member' }, sys);
        await ql.insert('sys_user_permission_set', { id: 'ups_admin', user_id: 'usr_admin', permission_set: EXTRA_SET, organization_id: 'org_a' }, sys);
        const seen: Array<Record<string, unknown>> = [];
        ql.registerMiddleware(async (opCtx: any, next: any) => {
            if (opCtx.object === 'probe_hook_sink') seen.push({ ...(opCtx.context ?? {}) });
            return next();
        });
        bindHooksToEngine(ql, [{
            name: 'probe_reads_as_the_person',
            object: CONNECTOR_CONNECTION_OBJECT,
            events: ['afterInsert', 'afterUpdate', 'afterDelete'],
            priority: 100,
            runAs: 'user',
            handler: async (ctx: any) => {
                await ctx.api.object('probe_hook_sink').find({ fields: ['id'] });
            },
        } as never], { packageId: 'app:test', logger: { debug() {}, info() {}, warn() {}, error() {} } as never });
        return { ql, seen };
    }

    it('connect, reconnect and revoke: the hook holds the set the person holds in org_a, and org_a\'s members as peers', async () => {
        const { ql, seen } = await envelopeEngine();
        const store = new ConnectorConnectionStore(() => ql as unknown as ConnectorCredentialEngine);
        await store.connect({ organizationId: 'org_a', connectorName: 'crm', userId: 'usr_admin', refreshToken: 'dummy-rt-1' });
        await store.connect({ organizationId: 'org_a', connectorName: 'crm', userId: 'usr_admin', refreshToken: 'dummy-rt-2' });
        expect(await store.revoke('org_a', 'crm', 'usr_admin', null)).toBe(true);
        const expected = await resolveUserAuthzGrants(ql, 'usr_admin', { tenantId: 'org_a', bypassGrantsCache: true });
        expect(expected.permissions, 'fixture premise: the person holds the set in org_a').toContain(EXTRA_SET);
        expect(seen).toHaveLength(3);
        for (const c of seen) {
            expect(c.isSystem).toBe(false);
            expect(c.userId).toBe('usr_admin');
            expect(c.tenantId).toBe('org_a');
            expect([...(c.permissions as string[])].sort()).toEqual([...expected.permissions].sort());
            expect([...(c.positions as string[])].sort()).toEqual([...expected.positions].sort());
            expect([...(c.org_user_ids as string[])].sort()).toEqual(['usr_admin', 'usr_peer']);
        }
        // The rows landed in org_a as before: the revoke removed the one row the connects wrote.
        expect(await ql.find(CONNECTOR_CONNECTION_OBJECT, { where: { organization_id: 'org_a' }, context: SYSTEM } as never)).toEqual([]);
    });
});
