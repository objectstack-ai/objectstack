// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#26474] `toggleFlow`'s `caller` reaches the activation-ledger write.
//
// The flow door's `sys_metadata_activation` row and its audit row named nobody:
// the engine wrote through the ledger store's constant system context, and
// `IAutomationService.toggleFlow(name, enabled)` had no way to say who asked.
// The contract now carries `caller` (`{ userId }`, #26545). These cases pin the
// service half of the seam: the id the door hands in is the id the store is
// asked to write under, elevated, and nothing else of the caller's comes along.
// What the engine and the audit plugin then do with that context is pinned by
// the activation-ledger-actor dogfood file.

import { afterEach, describe, it, expect, vi } from 'vitest';
import { ObjectStoreMetadataActivationStore, resolveUserAuthzGrants, type MetadataActivationWriteOptions } from '@objectstack/core';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMetadataActivation } from '@objectstack/platform-objects';
import { bindTestSecurityCatalog } from './__tests__/security-catalog.testkit.js';
import { AutomationEngine } from './engine.js';
import type { FlowActivationRow, FlowActivationStore } from './engine.js';
import { withLoaderSetFromPull } from './loader-set.test-support.js';

function createTestLogger(): any {
    const l: any = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    l.child = () => l;
    return l;
}

/** A packaged flow (ADR-0029 D9.6 provenance), so the toggle door accepts it. */
function packagedFlow(name: string) {
    return {
        name,
        label: name,
        type: 'autolaunched',
        nodes: [
            { id: 'start', type: 'start', label: 'Start', config: {} },
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'end' }],
        _packageId: 'crm',
    };
}

/** A ledger store that records each write and the options it was handed. */
function recordingStore() {
    const writes: Array<{ row: FlowActivationRow; options: MetadataActivationWriteOptions | undefined }> = [];
    const store: FlowActivationStore = {
        list: async () => [],
        setActive: async (row: FlowActivationRow, options?: MetadataActivationWriteOptions) => {
            writes.push({ row, options });
        },
    };
    return { store, writes };
}

function engineWith(store: FlowActivationStore) {
    const engine = withLoaderSetFromPull(new AutomationEngine(createTestLogger()));
    engine.setFlowActivationStore(store);
    engine.registerFlow('welcome', packagedFlow('welcome'));
    return engine;
}

describe('#26474 — toggleFlow writes the ledger row under the caller it was handed', () => {
    it('a caller with an id: the write runs as that user, elevated, in both directions', async () => {
        const { store, writes } = recordingStore();
        const engine = engineWith(store);

        await engine.toggleFlow('welcome', false, { userId: 'u_admin' });
        await engine.toggleFlow('welcome', true, { userId: 'u_admin' });

        expect(writes.map((w) => w.row.active)).toEqual([false, true]);
        for (const { options } of writes) {
            // [ruling 6271152775] No positions / permissions beside the person: a
            // `runAs:'user'` hook the ledger write fires keeps carried arrays
            // verbatim, so empty ones would leave it on the member baseline
            // instead of resolving u_admin's own grants.
            expect(options?.context).toEqual({ isSystem: true, userId: 'u_admin' });
        }
    });

    it('the channel grants nothing: only the id crosses, whatever else the object carries', async () => {
        const { store, writes } = recordingStore();
        const engine = engineWith(store);

        // A JS caller is not held to the `Pick<AutomationContext, 'userId'>`
        // type. Grants it smuggles in must not reach the write's context.
        const caller = { userId: 'u_admin', positions: ['admin'], permissions: ['manage_metadata'], tenantId: 'org_1' };
        await engine.toggleFlow('welcome', false, caller as { userId: string });

        expect(writes[0].options?.context).toEqual({ isSystem: true, userId: 'u_admin' });
    });

    it.each([
        ['no caller', undefined],
        ['a caller without an id', {}],
        ['a caller with an empty id', { userId: '' }],
    ])('%s: an unattributed write, under the store\'s own system context', async (_label, caller) => {
        const { store, writes } = recordingStore();
        const engine = engineWith(store);

        await engine.toggleFlow('welcome', false, caller);

        expect(writes).toHaveLength(1);
        // No context: the store's own. [#31696] The options carry the
        // `(package, name)` row's take-over flag beside it, never a caller.
        expect(writes[0].options?.context).toBeUndefined();
    });
});

describe("[ruling 6271152775] a runAs:'user' hook on the ledger write resolves the caller's organization-less envelope", () => {
    const SYSTEM = { isSystem: true } as const;
    const EXTRA_SET = 'probe_grant_beyond_baseline';
    const text = (name: string) => ({ name, type: 'text' as const });
    /** The columns `resolveUserAuthzGrants` reads; platform-global, as in the approvals envelope suite. */
    const authzObjects = [
        { name: 'sys_user', fields: { id: { ...text('id'), primaryKey: true }, email: text('email') } },
        { name: 'sys_member', fields: { id: { ...text('id'), primaryKey: true }, user_id: text('user_id'), organization_id: text('organization_id'), role: text('role') } },
        { name: 'sys_user_position', fields: { id: { ...text('id'), primaryKey: true }, user_id: text('user_id'), position: text('position'), organization_id: text('organization_id') } },
        { name: 'sys_user_permission_set', fields: { id: { ...text('id'), primaryKey: true }, user_id: text('user_id'), permission_set: text('permission_set'), organization_id: text('organization_id') } },
    ].map((o) => ({ ...o, label: o.name, tenancy: { enabled: false } }));
    const hookSink = { name: 'probe_hook_sink', label: 'Hook sink', tenancy: { enabled: false }, fields: { name: text('name') } };
    const engines: ObjectQL[] = [];
    afterEach(async () => {
        for (const e of engines.splice(0)) {
            try { await (e as any).destroy?.(); } catch { /* noop */ }
        }
    });

    it('disable then enable: the activation row belongs to no organization, so the hook holds no organization-scoped set and the person alone as peer', async () => {
        const ql = new ObjectQL();
        engines.push(ql);
        const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
        await driver.connect();
        ql.registerDriver(driver, true);
        await ql.init();
        for (const def of [SysMetadataActivation, ...authzObjects, hookSink]) (ql as any).registry.registerObject(def as never, 'test');
        await ql.syncSchemas();
        bindTestSecurityCatalog(ql, { permissions: [{ name: EXTRA_SET }] });
        const sys = { context: SYSTEM } as never;
        await ql.insert('sys_user', { id: 'u_admin', email: 'admin@example.test' }, sys);
        await ql.insert('sys_member', { id: 'm_admin', user_id: 'u_admin', organization_id: 'org_a', role: 'member' }, sys);
        await ql.insert('sys_member', { id: 'm_peer', user_id: 'u_peer', organization_id: 'org_a', role: 'member' }, sys);
        await ql.insert('sys_user_permission_set', { id: 'ups_admin', user_id: 'u_admin', permission_set: EXTRA_SET, organization_id: 'org_a' }, sys);
        const seen: Array<Record<string, unknown>> = [];
        ql.registerMiddleware(async (opCtx: any, next: any) => {
            if (opCtx.object === 'probe_hook_sink') seen.push({ ...(opCtx.context ?? {}) });
            return next();
        });
        bindHooksToEngine(ql, [{
            name: 'probe_reads_as_the_person',
            object: 'sys_metadata_activation',
            events: ['afterInsert', 'afterUpdate'],
            priority: 100,
            runAs: 'user',
            handler: async (ctx: any) => {
                await ctx.api.object('probe_hook_sink').find({ fields: ['id'] });
            },
        } as never], { packageId: 'app:test', logger: { debug() {}, info() {}, warn() {}, error() {} } as never });

        const engine = engineWith(new ObjectStoreMetadataActivationStore(ql as never, 'flow') as unknown as FlowActivationStore);
        await engine.toggleFlow('welcome', false, { userId: 'u_admin' });
        await engine.toggleFlow('welcome', true, { userId: 'u_admin' });

        const rows = await ql.find('sys_metadata_activation', { where: { metadata_type: 'flow' }, context: SYSTEM } as never);
        expect(rows.map((r: any) => [r.name, Boolean(r.active)])).toEqual([['welcome', true]]);
        const expected = await resolveUserAuthzGrants(ql, 'u_admin', { bypassGrantsCache: true });
        expect(seen).toHaveLength(2);
        for (const c of seen) {
            expect(c.isSystem).toBe(false);
            expect(c.userId).toBe('u_admin');
            expect(c.tenantId).toBeUndefined();
            expect([...(c.permissions as string[])].sort()).toEqual([...expected.permissions].sort());
            // The set the caller holds in org_a is not theirs outside it.
            expect(c.permissions).not.toContain(EXTRA_SET);
            expect(c.org_user_ids).toEqual(['u_admin']);
        }
    });
});
