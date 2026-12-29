// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Declared webhooks, read from the registry (ADR-0131 D2/D6) — the dispatcher
 * side of the retired `bootstrapDeclaredWebhooks` seeder.
 *
 * Three things are pinned here:
 *
 *  1. **The new shape, on a fresh install.** A declared webhook dispatches from
 *     its declaration — URL, method, triggers, `timeoutMs`, signing secret and
 *     headers — and nothing writes a `sys_webhook` row for it.
 *  2. **The switch (regime C).** A `sys_metadata_activation` row of type
 *     `webhook` turns a declared webhook off, or on when it shipped inactive,
 *     and a ledger write refreshes the cache in the request that made it.
 *  3. **A row holding a declared name, on a certified database.** The
 *     ownership ceremony settles every seeded copy of a declaration before
 *     certification; what it leaves is a seeded row no package declares, and
 *     authored rows. Any row holding a declared name answers as itself and the
 *     declaration is withheld — one delivery, never two — whatever the row's
 *     provenance: a seeded row the ceremony left whose name a package declares
 *     LATER is withheld-by, not skipped (regime C). The fixture
 *     {@link seeded18_0Row} is byte-for-byte the row shape 18.0's seeder wrote
 *     (its `mapWebhookToRow` plus provenance), which is the shape such a row
 *     keeps.
 */

import { describe, expect, it, vi } from 'vitest';
import { AutoEnqueuer, type HttpEnqueueFn } from './auto-enqueuer.js';
import {
    DeclaredWebhookAmbiguousError,
    DeclaredWebhookNameConflictError,
    DeclaredWebhookSource,
    WEBHOOK_ACTIVATION_TYPE,
    bindDeclaredWebhookNameGuard,
    declaredWebhookActivationPath,
    declaredWebhookRefId,
    wholeNameRefusal,
} from './declared-webhooks.js';
import { SchemaRegistry } from '@objectstack/objectql';
import { createWebhookRedeliverGuard } from './redeliver-guard.js';
import { bindWebhookProvenanceStamp } from './webhook-provenance.js';
import { WebhookOutboxPlugin } from './webhook-outbox-plugin.js';
import { assertEngineFindOnePredicate } from '@objectstack/metadata-core';

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

const LEDGER = 'sys_metadata_activation';

interface HookEntry {
    event: string;
    handler: (ctx: any) => any;
    object?: string;
    packageId?: string;
}

/** Equality and `$in` — the two predicate shapes the reader and the dispatcher send. */
function rowMatches(row: any, cond?: Record<string, any>): boolean {
    if (!cond) return true;
    return Object.entries(cond).every(([k, v]) => {
        if (k.startsWith('$')) throw new Error(`fake engine: the ${k} combinator is not implemented`);
        if (v && typeof v === 'object' && Array.isArray((v as any).$in)) return (v as any).$in.includes(row[k]);
        return row[k] === v;
    });
}

/**
 * The ObjectQL surface the dispatcher, the reader and the provenance hook
 * touch: `find({ where | filter })` with equality and `$in` and the caller's
 * `limit`, `insert`, update-by-id with `beforeUpdate` hooks, and a
 * `_registry.listItems(type)` for declared metadata. Every write is recorded, so
 * "nothing writes a row" is a reading, not an assumption.
 */
function makeFakeEngine(rows: Record<string, any[]>, declared: Record<string, any[]>) {
    const writes: Array<{ op: string; object: string; data: any }> = [];
    let hooks: HookEntry[] = [];
    return {
        rows,
        writes,
        declared,
        get _registry() {
            return { listItems: (type: string) => [...(declared[type] ?? [])] };
        },
        async find(name: string, q?: any): Promise<any[]> {
            const matched = (rows[name] ?? []).filter((r) => rowMatches(r, q?.filter ?? q?.where));
            const bounded = q?.limit !== undefined ? matched.slice(0, q.limit) : matched;
            return bounded.map((r) => ({ ...r }));
        },
        async findOne(name: string, q?: any): Promise<any> {
            assertEngineFindOnePredicate(name, q);
            return (await this.find(name, q))[0] ?? null;
        },
        async insert(name: string, data: any): Promise<any> {
            writes.push({ op: 'insert', object: name, data });
            (rows[name] = rows[name] ?? []).push({ ...data });
            return data;
        },
        async update(name: string, data: any, opts?: any): Promise<any> {
            writes.push({ op: 'update', object: name, data });
            const id = data?.id ?? opts?.where?.id;
            const cond = opts?.where ?? (id ? { id } : undefined);
            const previous = (rows[name] ?? []).find((r) => rowMatches(r, cond));
            const ctx = { input: { id, data }, previous: previous ? { ...previous } : undefined, session: opts?.context };
            for (const h of hooks) {
                if (h.event === 'beforeUpdate' && (!h.object || h.object === name)) await h.handler(ctx);
            }
            for (const r of rows[name] ?? []) if (rowMatches(r, cond)) Object.assign(r, data);
            return { affected: 1 };
        },
        async delete(): Promise<any> {
            return { affected: 0 };
        },
        async count(name: string): Promise<number> {
            return (rows[name] ?? []).length;
        },
        registerHook(event: string, handler: (ctx: any) => any, options?: Record<string, any>): void {
            hooks.push({ event, handler, object: options?.object, packageId: options?.packageId });
        },
        unregisterHooksByPackage(packageId: string): number {
            const before = hooks.length;
            hooks = hooks.filter((h) => h.packageId !== packageId);
            return before - hooks.length;
        },
    };
}

type FakeEngine = ReturnType<typeof makeFakeEngine>;

function newEngine(seed?: { rows?: Record<string, any[]>; declared?: Record<string, any[]> }): FakeEngine {
    return makeFakeEngine(
        seed?.rows ? JSON.parse(JSON.stringify(seed.rows)) : {},
        seed?.declared ? JSON.parse(JSON.stringify(seed.declared)) : {},
    );
}

class FakeRealtime {
    private subs = new Map<string, { handler: any; opts?: any }>();
    private n = 0;
    async publish(event: any): Promise<void> {
        for (const sub of this.subs.values()) {
            const o = sub.opts ?? {};
            if (o.object && event.object !== o.object) continue;
            await sub.handler(event);
        }
    }
    async subscribe(_channel: string, handler: any, opts?: any): Promise<string> {
        const id = `s-${++this.n}`;
        this.subs.set(id, { handler, opts });
        return id;
    }
    async unsubscribe(id: string): Promise<void> {
        this.subs.delete(id);
    }
}

const ADMIN_CTX = { isSystem: false, positions: [], permissions: [] };

function declaredWebhook(over: Record<string, any> = {}): any {
    return {
        name: 'task_changed',
        label: 'Task Changed',
        object: 'showcase_task',
        triggers: ['create', 'update'],
        url: 'https://hooks.example/task',
        method: 'POST',
        isActive: true,
        ...over,
    };
}

/**
 * The row 18.0's `bootstrapDeclaredWebhooks` wrote for `wh` — its
 * `mapWebhookToRow` (lower-cased method, `object`→`object_name`,
 * `isActive`→`active`, the envelope minus both credentials in
 * `definition_json`) plus `managed_by: 'package'` / `customized: false`. The
 * credentials went to the encrypted columns; this fake engine has no encrypted
 * channel, so the column holds the plaintext the real one would dereference
 * to, which is what `resolveWebhookSecret` reads back here.
 */
function seeded18_0Row(id: string, wh: any, over: Record<string, any> = {}): any {
    const { secret, headers, ...envelope } = { method: 'POST', timeoutMs: 30000, isActive: true, ...wh };
    return {
        id,
        name: wh.name,
        label: wh.label ?? wh.name,
        object_name: wh.object ?? null,
        triggers: wh.triggers ?? [],
        url: wh.url,
        method: String(envelope.method).toLowerCase(),
        description: wh.description ?? null,
        active: envelope.isActive !== false,
        definition_json: JSON.stringify(envelope),
        ...(secret ? { signing_secret: secret } : {}),
        ...(headers ? { headers_secret: JSON.stringify(headers) } : {}),
        managed_by: 'package',
        customized: false,
        created_at: '2026-10-01T00:00:00.000Z',
        updated_at: '2026-10-01T00:00:00.000Z',
        ...over,
    };
}

function ledgerRow(name: string, active: boolean): any {
    return { id: `act_${name}`, metadata_type: WEBHOOK_ACTIVATION_TYPE, name, active };
}

function taskCreated(recordId = 't-1'): any {
    return {
        type: 'data.record.created',
        object: 'showcase_task',
        payload: { recordId },
        timestamp: '2026-10-19T00:00:00.000Z',
    };
}

async function flush() {
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
}

async function startEnqueuer(engine: FakeEngine, logger?: any) {
    const realtime = new FakeRealtime();
    const calls: any[] = [];
    const enqueue: HttpEnqueueFn = async (input) => {
        calls.push(input);
        return 'id';
    };
    const declaredWebhooks = new DeclaredWebhookSource(engine, undefined, logger);
    const enqueuer = new AutoEnqueuer(engine as any, realtime as any, enqueue, {
        refreshIntervalMs: 0,
        declaredWebhooks,
        ...(logger ? { logger } : {}),
    });
    await enqueuer.start();
    return { enqueuer, realtime, calls, declaredWebhooks };
}

// ---------------------------------------------------------------------------
// 1. The new shape, on a fresh install
// ---------------------------------------------------------------------------

describe('declared webhooks — a fresh install dispatches from the registry', () => {
    it('a declared webhook dispatches on a matching event, with its secret, headers, method and timeout from the declaration', async () => {
        const engine = newEngine({
            declared: {
                webhook: [declaredWebhook({
                    triggers: ['create'], secret: 'shh', headers: { 'X-Env': 'prod' }, method: 'PUT', timeoutMs: 5000,
                })],
            },
        });
        const { enqueuer, realtime, calls } = await startEnqueuer(engine);

        await realtime.publish(taskCreated());
        await flush();

        expect(calls).toHaveLength(1);
        expect(calls[0]).toMatchObject({
            source: 'webhook',
            refId: declaredWebhookRefId('task_changed'),
            url: 'https://hooks.example/task',
            method: 'PUT',
            headers: { 'X-Env': 'prod' },
            signingSecret: 'shh',
            timeoutMs: 5000,
        });
        expect(calls[0].organizationId).toBeUndefined();
        await enqueuer.stop();
    });

    it('nothing writes a sys_webhook row: the plugin boot binds the reader and seeds zero rows', async () => {
        const engine = newEngine({ declared: { webhook: [declaredWebhook({ secret: 'shh' })] } });
        const services: Record<string, unknown> = { objectql: engine, manifest: { register() {} } };
        const hooks: Record<string, Array<() => Promise<void>>> = {};
        const ctx: any = {
            logger: { info() {}, warn() {}, error() {}, debug() {} },
            getService: (n: string) => {
                if (!(n in services)) throw new Error(`no ${n}`);
                return services[n];
            },
            registerService: (n: string, s: unknown) => { services[n] = s; },
            hook: (event: string, fn: () => Promise<void>) => { (hooks[event] ??= []).push(fn); },
        };
        const plugin = new WebhookOutboxPlugin({ autoEnqueue: false });
        await plugin.init(ctx);
        for (const fn of hooks['kernel:ready'] ?? []) await fn();

        expect(engine.writes.filter((w) => w.object === 'sys_webhook')).toEqual([]);
        expect(engine.rows['sys_webhook']).toBeUndefined();
        const reader = services['declaredWebhooks'] as DeclaredWebhookSource;
        expect(reader).toBeInstanceOf(DeclaredWebhookSource);
        expect((await reader.declaredWebhookNamed('task_changed'))?.webhook.object).toBe('showcase_task');
        await plugin.destroy();
    });

    it('a declared webhook shipped inactive is not dispatched', async () => {
        const engine = newEngine({ declared: { webhook: [declaredWebhook({ isActive: false })] } });
        const { enqueuer, realtime, calls } = await startEnqueuer(engine);
        await realtime.publish(taskCreated());
        await flush();
        expect(calls).toEqual([]);
        await enqueuer.stop();
    });

    it('an invalid declaration is skipped with one warning per name, and a valid one beside it still dispatches', async () => {
        const warn = vi.fn();
        const engine = newEngine({
            declared: { webhook: [declaredWebhook({ name: 'good' }), declaredWebhook({ name: 'bad', url: 'not-a-url' })] },
        });
        const { enqueuer, realtime, calls } = await startEnqueuer(engine, { warn, debug() {} });
        await enqueuer.refresh();
        await realtime.publish(taskCreated());
        await flush();

        expect(calls.map((c) => c.refId)).toEqual([declaredWebhookRefId('good')]);
        const reports = warn.mock.calls.filter(([m]) => String(m).includes('failed validation'));
        expect(reports).toHaveLength(1);
        expect(reports[0][1]).toMatchObject({ name: 'bad' });
        await enqueuer.stop();
    });
});

describe('declared webhooks — the organization dimension follows the posture (ADR-0131 D2/D9)', () => {
    const orgEvent = (organizationId: string) => ({
        ...taskCreated(),
        payload: { recordId: 't-1', organizationId },
    });

    it('a declared webhook receives an organization-stamped event, its delivery stamped with that organization', async () => {
        // Under `single` every record carries the Default Organization (D9), and
        // the 18.0 seeded copy carried it too, so it delivered. The declaration
        // has no organization of its own; deployment-wide, it delivers as well.
        const engine = newEngine({ declared: { webhook: [declaredWebhook()] } });
        const { enqueuer, realtime, calls } = await startEnqueuer(engine);
        await realtime.publish(orgEvent('org_default'));
        await flush();
        expect(calls).toHaveLength(1);
        expect(calls[0]).toMatchObject({ refId: declaredWebhookRefId('task_changed'), organizationId: 'org_default' });
        await enqueuer.stop();
    });

    it('[ruling A] two organizations: one delivery per event, each stamped with its event\'s organization, and nothing refused', async () => {
        const warn = vi.fn();
        const engine = newEngine({ declared: { webhook: [declaredWebhook()] } });
        const { enqueuer, realtime, calls } = await startEnqueuer(engine, { warn, debug() {} });
        await realtime.publish(orgEvent('org_a'));
        await realtime.publish(orgEvent('org_b'));
        await flush();
        expect(calls.map((c) => [c.refId, c.organizationId])).toEqual([
            [declaredWebhookRefId('task_changed'), 'org_a'],
            [declaredWebhookRefId('task_changed'), 'org_b'],
        ]);
        expect(warn.mock.calls.filter(([m]) => String(m).includes('belongs to NO organization'))).toEqual([]);
        await enqueuer.stop();
    });

    it('[ruling A] the plugin serves it deployment-wide under every posture, and with no tenancy service', async () => {
        const boot = async (tenancy?: unknown) => {
            const engine = newEngine({ declared: { webhook: [declaredWebhook()] } });
            const realtime = new FakeRealtime();
            const calls: any[] = [];
            const services: Record<string, unknown> = {
                objectql: engine,
                manifest: { register() {} },
                realtime,
                messaging: {
                    isHttpDeliveryReady: () => true,
                    enqueueHttp: async (input: any) => { calls.push(input); return 'd'; },
                    redeliverHttp: async () => ({ id: 'd', status: 'pending' }),
                    registerRedeliverGuard() {},
                },
                ...(tenancy ? { tenancy } : {}),
            };
            const hooks: Array<() => Promise<void>> = [];
            const ctx: any = {
                logger: { info() {}, warn() {}, error() {}, debug() {} },
                getService: (n: string) => {
                    if (!(n in services)) throw new Error(`no ${n}`);
                    return services[n];
                },
                registerService: (n: string, svc: unknown) => { services[n] = svc; },
                hook: (event: string, fn: () => Promise<void>) => { if (event === 'kernel:ready') hooks.push(fn); },
            };
            const plugin = new WebhookOutboxPlugin({ autoEnqueue: { refreshIntervalMs: 0 } });
            await plugin.init(ctx);
            for (const fn of hooks) await fn();
            await realtime.publish(orgEvent('org_default'));
            await flush();
            await plugin.destroy();
            return calls;
        };
        for (const tenancy of [{ posture: 'single' }, { posture: 'group' }, { posture: 'isolated' }, undefined]) {
            const calls = await boot(tenancy);
            expect(calls.map((c: any) => c.organizationId), JSON.stringify(tenancy)).toEqual(['org_default']);
        }
    });
});

// ---------------------------------------------------------------------------
// 2. The switch (regime C)
// ---------------------------------------------------------------------------

describe('declared webhooks — the activation ledger switches them (ADR-0131 D6 regime C)', () => {
    it('a ledger row with active:false switches a declared webhook off', async () => {
        const engine = newEngine({
            declared: { webhook: [declaredWebhook()] },
            rows: { [LEDGER]: [ledgerRow('task_changed', false)] },
        });
        const { enqueuer, realtime, calls } = await startEnqueuer(engine);
        await realtime.publish(taskCreated());
        await flush();
        expect(calls).toEqual([]);
        await enqueuer.stop();
    });

    it('a ledger row with active:true switches on a webhook shipped inactive', async () => {
        const engine = newEngine({
            declared: { webhook: [declaredWebhook({ isActive: false })] },
            rows: { [LEDGER]: [ledgerRow('task_changed', true)] },
        });
        const { enqueuer, realtime, calls } = await startEnqueuer(engine);
        await realtime.publish(taskCreated());
        await flush();
        expect(calls).toHaveLength(1);
        await enqueuer.stop();
    });

    it('another type\'s ledger row of the same name switches nothing', async () => {
        const engine = newEngine({
            declared: { webhook: [declaredWebhook()] },
            rows: { [LEDGER]: [{ id: 'a1', metadata_type: 'flow', name: 'task_changed', active: false }] },
        });
        const { enqueuer, realtime, calls } = await startEnqueuer(engine);
        await realtime.publish(taskCreated());
        await flush();
        expect(calls).toHaveLength(1);
        await enqueuer.stop();
    });

    it('a ledger write refreshes the cache in the same request — no wait for the periodic refresh', async () => {
        const engine = newEngine({ declared: { webhook: [declaredWebhook()] } });
        const { enqueuer, realtime, calls } = await startEnqueuer(engine);

        engine.rows[LEDGER] = [ledgerRow('task_changed', false)];
        await realtime.publish({ type: 'data.record.created', object: LEDGER, payload: { recordId: 'act_task_changed' } });
        await flush();
        await realtime.publish(taskCreated());
        await flush();

        expect(calls).toEqual([]);
        await enqueuer.stop();
    });

    it('a ledger read that fails keeps each declared webhook at its declared isActive', async () => {
        const warn = vi.fn();
        const engine = newEngine({ declared: { webhook: [declaredWebhook()] } });
        const read = engine.find;
        engine.find = async (name: string, q?: any) => {
            if (name === LEDGER) throw new Error('ledger down');
            return read.call(engine, name, q);
        };
        const { enqueuer, realtime, calls } = await startEnqueuer(engine, { warn, debug() {} });
        await realtime.publish(taskCreated());
        await flush();
        expect(calls).toHaveLength(1);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('sys_metadata_activation read failed'), expect.anything());
        await enqueuer.stop();
    });
});

// ---------------------------------------------------------------------------
// 3. A row holding a declared name, on a certified database
// ---------------------------------------------------------------------------

describe('declared webhooks — a row holding a declared name answers as itself (regime C)', () => {
    it('a seeded row the ceremony left, its name declared later, withholds the declaration: one delivery, from the row', async () => {
        // The 18.x step 5a leftover: a pristine seeded row no package declared
        // at the ceremony, so it stayed. A package now declares its name with
        // another URL. The row answers; the declaration is withheld, said once.
        const warn = vi.fn();
        const engine = newEngine({
            declared: { webhook: [declaredWebhook({ url: 'https://hooks.example/task-v2', secret: 'shh' })] },
            rows: { sys_webhook: [seeded18_0Row('whk_left', declaredWebhook())] },
        });
        const { enqueuer, realtime, calls } = await startEnqueuer(engine, { warn, debug() {} });
        await enqueuer.refresh();
        await realtime.publish(taskCreated());
        await flush();

        expect(calls).toHaveLength(1);
        expect(calls[0]).toMatchObject({ refId: 'whk_left', url: 'https://hooks.example/task' });
        const withheld = warn.mock.calls.filter(([m]) => String(m).includes("declared webhook 'task_changed' is not dispatched"));
        expect(withheld).toHaveLength(1);
        expect(engine.writes).toEqual([]);
        await enqueuer.stop();
    });

    it('a pristine seeded row switched off keeps the declaration withheld: neither fires, whatever the ledger says', async () => {
        const wh = declaredWebhook();
        const engine = newEngine({
            declared: { webhook: [wh] },
            rows: {
                sys_webhook: [seeded18_0Row('whk_left', wh, { active: false })],
                [LEDGER]: [ledgerRow('task_changed', true)],
            },
        });
        const { enqueuer, realtime, calls } = await startEnqueuer(engine);
        await realtime.publish(taskCreated());
        await flush();
        expect(calls).toEqual([]);
        await enqueuer.stop();
    });

    it('a customized seeded row answers as itself — one delivery, to the row\'s URL', async () => {
        const wh = declaredWebhook({ isActive: false });
        const engine = newEngine({
            declared: { webhook: [wh] },
            rows: {
                sys_webhook: [seeded18_0Row('whk_seeded', wh, {
                    active: true, customized: true, url: 'https://real.example/task',
                })],
            },
        });
        const { enqueuer, realtime, calls } = await startEnqueuer(engine);
        await realtime.publish(taskCreated());
        await flush();
        expect(calls).toHaveLength(1);
        expect(calls[0]).toMatchObject({ refId: 'whk_seeded', url: 'https://real.example/task' });
        await enqueuer.stop();
    });

    it('the provenance stamp still records an admin edit of a seeded row — the ceremony\'s reader of `customized`', async () => {
        const wh = declaredWebhook({ name: 'retired_hook' });
        const engine = newEngine({ rows: { sys_webhook: [seeded18_0Row('whk_left', wh)] } });
        bindWebhookProvenanceStamp(engine as any);
        await engine.update('sys_webhook', { id: 'whk_left', active: false }, { context: ADMIN_CTX });
        expect(engine.rows['sys_webhook'][0].customized).toBe(true);
    });

    it('an administrator-authored row under a declared name answers as itself, and the declaration is withheld', async () => {
        const engine = newEngine({
            declared: { webhook: [declaredWebhook()] },
            rows: {
                sys_webhook: [{
                    id: 'admin-1', name: 'task_changed', object_name: 'showcase_task', triggers: ['create'],
                    url: 'https://admin.example', method: 'post', active: true, managed_by: 'admin', customized: false,
                }],
            },
        });
        const { enqueuer, realtime, calls } = await startEnqueuer(engine);
        await realtime.publish(taskCreated());
        await flush();
        expect(calls).toHaveLength(1);
        expect(calls[0]).toMatchObject({ refId: 'admin-1', url: 'https://admin.example' });
        await enqueuer.stop();
    });

    it('a seeded row whose name no package declares keeps dispatching, as it did on 18.0', async () => {
        const engine = newEngine({
            rows: { sys_webhook: [seeded18_0Row('whk_orphan', declaredWebhook({ name: 'retired_hook' }))] },
        });
        const { enqueuer, realtime, calls } = await startEnqueuer(engine);
        await realtime.publish(taskCreated());
        await flush();
        expect(calls.map((c) => c.refId)).toEqual(['whk_orphan']);
        await enqueuer.stop();
    });
});

// ---------------------------------------------------------------------------
// The redelivery veto reads the same declaration
// ---------------------------------------------------------------------------

describe('declared webhooks — the redelivery veto', () => {
    const guardFor = (engine: FakeEngine) =>
        createWebhookRedeliverGuard(engine as any, 'sys_webhook', new DeclaredWebhookSource(engine, undefined));

    it('allows a declared webhook\'s delivery while it is declared and switched on', async () => {
        const engine = newEngine({ declared: { webhook: [declaredWebhook({ secret: 'shh' })] } });
        expect(await guardFor(engine)({ source: 'webhook', refId: declaredWebhookRefId('task_changed') })).toBeUndefined();
    });

    it('refuses one whose declaration is gone, and one switched off through the ledger', async () => {
        const gone = newEngine();
        expect(await guardFor(gone)({ source: 'webhook', refId: declaredWebhookRefId('task_changed') }))
            .toMatch(/no longer declared/);

        const off = newEngine({
            declared: { webhook: [declaredWebhook()] },
            rows: { [LEDGER]: [ledgerRow('task_changed', false)] },
        });
        expect(await guardFor(off)({ source: 'webhook', refId: declaredWebhookRefId('task_changed') }))
            .toMatch(/switched off/);
    });

    it('judges a pristine seeded row holding a declared name by the row, not by the declaration\'s switch', async () => {
        const wh = declaredWebhook();
        const engine = newEngine({
            declared: { webhook: [wh] },
            rows: { sys_webhook: [seeded18_0Row('whk_left', wh)], [LEDGER]: [ledgerRow('task_changed', false)] },
        });
        // The row reads active:true and the dispatcher reads it as itself, so a replay is allowed.
        expect(await guardFor(engine)({ source: 'webhook', refId: 'whk_left' })).toBeUndefined();
    });

    it('judges a customized seeded row by the row, as before', async () => {
        const wh = declaredWebhook();
        const engine = newEngine({
            declared: { webhook: [wh] },
            rows: {
                sys_webhook: [seeded18_0Row('whk_seeded', wh, { customized: true })],
                [LEDGER]: [ledgerRow('task_changed', false)],
            },
        });
        expect(await guardFor(engine)({ source: 'webhook', refId: 'whk_seeded' })).toBeUndefined();
    });
});

// ---------------------------------------------------------------------------
// 4. One declaration per (package, name) slot — ADR-0150 D3/D4/D5 (#31699 PR 2)
// ---------------------------------------------------------------------------

describe('declared webhooks — one declaration per (package, name) slot (ADR-0150 D3/D4/D5, #31699)', () => {
    const A = 'com.acme.alpha';
    const B = 'com.acme.beta';
    const ALPHA = declaredWebhook({ url: 'https://hooks.example/alpha', secret: 'alpha-secret' });
    const BETA = declaredWebhook({ url: 'https://hooks.example/beta', secret: 'beta-secret' });

    /** A real registry with each id installed as a code package shipping `wh` in its own composite slot. */
    function registryShipping(packages: Array<[string, any]>): SchemaRegistry {
        const registry = new SchemaRegistry();
        registry.logLevel = 'silent';
        for (const [id, wh] of packages) {
            if (!registry.getPackage(id)) {
                registry.installPackage({ id, name: id, version: '1.0.0', type: 'app', namespace: id.split('.').pop() } as never, 'code');
            }
            registry.registerItem('webhook', { ...wh }, 'name' as never, id);
        }
        return registry;
    }

    /** The fake engine, its `_registry` the real one. */
    function engineOver(registry: SchemaRegistry, seed?: { rows?: Record<string, any[]> }): FakeEngine {
        const engine = newEngine(seed);
        Object.defineProperty(engine, '_registry', { get: () => registry });
        return engine;
    }

    const twoHolders = (rows?: Record<string, any[]>) => engineOver(registryShipping([[A, ALPHA], [B, BETA]]), rows ? { rows } : undefined);
    /** A ledger row naming `packageId` (`null`: none). */
    const slotRow = (packageId: string | null, active: boolean) =>
        ({ id: `act_${packageId ?? 'none'}`, metadata_type: WEBHOOK_ACTIVATION_TYPE, name: 'task_changed', package_id: packageId, active });
    const switches = async (source: DeclaredWebhookSource) =>
        (await source.list()).map((d) => [d.packageId ?? null, d.active]);
    const loggerWith = (warn = vi.fn()) => ({ warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() });

    it('one package holder: dispatched exactly once, as `declared:PKG/NAME`, and that is its only subscription', async () => {
        const engine = engineOver(registryShipping([[A, declaredWebhook()]]));
        const source = new DeclaredWebhookSource(engine, undefined);
        expect((await source.list()).map((d) => [d.webhook.name, d.packageId])).toEqual([['task_changed', A]]);
        expect((await source.declaredWebhookNamed('task_changed'))?.packageId).toBe(A);

        const { enqueuer, realtime, calls } = await startEnqueuer(engine);
        await realtime.publish(taskCreated());
        await flush();
        expect(calls.map((c) => c.refId)).toEqual([`declared:${A}/task_changed`]);
        expect(declaredWebhookRefId('task_changed', A)).toBe(`declared:${A}/task_changed`);
        await enqueuer.stop();
    });

    it('[FROM neither TO both] two namespaces\' packages declaring one name: each dispatched under its own id, URL and secret', async () => {
        const warn = vi.fn();
        const { enqueuer, realtime, calls, declaredWebhooks } = await startEnqueuer(twoHolders(), loggerWith(warn));
        await realtime.publish(taskCreated());
        await flush();
        expect(calls.map((c) => [c.refId, c.url, c.signingSecret])).toEqual([
            [declaredWebhookRefId('task_changed', A), 'https://hooks.example/alpha', 'alpha-secret'],
            [declaredWebhookRefId('task_changed', B), 'https://hooks.example/beta', 'beta-secret'],
        ]);
        expect((await declaredWebhooks.list()).map((d) => d.packageId)).toEqual([A, B]);
        expect(warn.mock.calls.filter(([msg]) => String(msg).includes('is not dispatched'))).toEqual([]);
        await enqueuer.stop();
    });

    // [#33016 S1] Two co-owners of one namespace (a state install refuses and
    // the cold boot seals with a warning): both are served and both dispatched,
    // in either registration order. The activation door's `?package=` switches
    // each (`catalog-activation-door.test.ts`).
    for (const order of [[A, B], [B, A]] as const) {
        it(`two co-owners of one namespace, registered ${order.map((p) => p.split('.').pop()).join(', ')}: both dispatched under their own ids, the bare read refused naming both`, async () => {
            const registry = new SchemaRegistry();
            registry.logLevel = 'silent';
            for (const id of order) {
                // One artifact delivers both, so they co-own the namespace (ADR-0130 D1).
                registry.installPackage({ id, name: id, version: '1.0.0', type: 'app', namespace: 'shared' } as never, 'code',
                    undefined, { packageIds: [...order] });
                registry.registerItem('webhook', { ...(id === A ? ALPHA : BETA) }, 'name' as never, id);
            }
            const engine = engineOver(registry);
            const { enqueuer, realtime, calls, declaredWebhooks } = await startEnqueuer(engine);
            await realtime.publish(taskCreated());
            await flush();
            expect(calls.map((c) => [c.refId, c.url]).sort()).toEqual([
                [declaredWebhookRefId('task_changed', A), 'https://hooks.example/alpha'],
                [declaredWebhookRefId('task_changed', B), 'https://hooks.example/beta'],
            ]);
            expect((await declaredWebhooks.list()).map((d) => [d.packageId, d.namespace]).sort())
                .toEqual([[A, 'shared'], [B, 'shared']]);
            const err = await declaredWebhooks.declaredWebhookNamed('task_changed').then(() => undefined, (e: unknown) => e);
            expect(err).toBeInstanceOf(DeclaredWebhookAmbiguousError);
            expect((err as DeclaredWebhookAmbiguousError).refusal.candidates.map((c: any) => c.packageId).sort()).toEqual([A, B]);
            await enqueuer.stop();
        });
    }

    // [#33016 S1] The second state the namespace address cannot tell apart: a
    // package that declares no namespace beside another holder. Both are served
    // and both dispatched; the one with no namespace has no namespace address,
    // and the activation door's `?package=` switches each
    // (`catalog-activation-door.test.ts`).
    for (const order of [[A, 'com.acme.nons'], ['com.acme.nons', A]] as const) {
        it(`a package with no namespace beside a holder, registered ${order.map((p) => p.split('.').pop()).join(', ')}: both dispatched under their own ids, the bare read refused naming both`, async () => {
            const N = 'com.acme.nons';
            const registry = new SchemaRegistry();
            registry.logLevel = 'silent';
            for (const id of order) {
                registry.installPackage({ id, name: id, version: '1.0.0', type: 'app', ...(id === A ? { namespace: 'alpha' } : {}) } as never, 'code');
                registry.registerItem('webhook', { ...(id === A ? ALPHA : BETA) }, 'name' as never, id);
            }
            const engine = engineOver(registry);
            const { enqueuer, realtime, calls, declaredWebhooks } = await startEnqueuer(engine);
            await realtime.publish(taskCreated());
            await flush();
            expect(calls.map((c) => [c.refId, c.url]).sort()).toEqual([
                [declaredWebhookRefId('task_changed', A), 'https://hooks.example/alpha'],
                [declaredWebhookRefId('task_changed', N), 'https://hooks.example/beta'],
            ]);
            expect((await declaredWebhooks.list()).map((d) => [d.packageId, d.namespace ?? null]).sort())
                .toEqual([[A, 'alpha'], [N, null]]);
            const err = await declaredWebhooks.declaredWebhookNamed('task_changed').then(() => undefined, (e: unknown) => e);
            expect(err).toBeInstanceOf(DeclaredWebhookAmbiguousError);
            expect((err as DeclaredWebhookAmbiguousError).refusal.candidates.map((c: any) => c.packageId).sort()).toEqual([A, N]);
            expect((await declaredWebhooks.declaredWebhookAt(N, 'task_changed'))?.webhook.url).toBe('https://hooks.example/beta');
            await enqueuer.stop();
        });
    }

    it('two holders: the bare by-name read throws the 409 naming both, carrying the refusal; each slot is read exactly', async () => {
        const source = new DeclaredWebhookSource(twoHolders(), undefined);
        const err = await source.declaredWebhookNamed('task_changed').then(() => undefined, (e: unknown) => e);
        expect(err).toBeInstanceOf(DeclaredWebhookAmbiguousError);
        expect(err).toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409, webhook: 'task_changed' });
        const refusal = (err as DeclaredWebhookAmbiguousError).refusal;
        expect([refusal.status, refusal.reason, refusal.candidates]).toEqual([
            'refused', 'ambiguous-in-environment', [{ kind: 'package', packageId: A }, { kind: 'package', packageId: B }],
        ]);
        expect((await source.declaredWebhookAt(A, 'task_changed'))?.webhook.url).toBe('https://hooks.example/alpha');
        expect((await source.declaredWebhookAt(B, 'task_changed'))?.webhook.url).toBe('https://hooks.example/beta');
        expect(await source.declaredWebhookAt(null, 'task_changed')).toBeNull();
        expect(await source.declaredWebhookAt('com.acme.gamma', 'task_changed')).toBeNull();
    });

    it('the ledger: each slot reads its own row; a row of one package never switches the other', async () => {
        const source = new DeclaredWebhookSource(twoHolders({ [LEDGER]: [slotRow(A, false)] }), undefined);
        expect(await switches(source)).toEqual([[A, false], [B, true]]);
    });

    it('[Q1] two holders and a row naming no package: off keeps both off, on turns none on, said once naming both', async () => {
        const warn = vi.fn();
        const off = new DeclaredWebhookSource(twoHolders({ [LEDGER]: [slotRow(null, false)] }), undefined, loggerWith(warn));
        expect(await switches(off)).toEqual([[A, false], [B, false]]);
        await off.list();
        const said = warn.mock.calls.filter(([msg]) => String(msg).includes('no holder\'s own'));
        expect(said).toHaveLength(1);
        expect(said[0][0]).toContain(`"${A}"`);
        expect(said[0][0]).toContain(`"${B}"`);
        // [#33263] Each holder's exact address, as the departed-row line says it.
        expect(said[0][0]).toContain('POST /api/v1/security/_activation/webhook/task_changed?package=PACKAGE.');
        expect(said[0][0]).not.toContain('namespace>');

        const shippedOff = engineOver(
            registryShipping([[A, ALPHA], [B, declaredWebhook({ url: 'https://hooks.example/beta', isActive: false })]]),
            { rows: { [LEDGER]: [slotRow(null, true)] } },
        );
        expect(await switches(new DeclaredWebhookSource(shippedOff, undefined))).toEqual([[A, true], [B, false]]);

        // A holder's own row is its switch, whatever the unowned row says.
        const own = new DeclaredWebhookSource(twoHolders({ [LEDGER]: [slotRow(null, false), slotRow(A, true)] }), undefined);
        expect(await switches(own)).toEqual([[A, true], [B, false]]);
    });

    it('[D8] one holder: a row naming no package is its switch, as before; its own row wins', async () => {
        const one = (rows: any[]) => new DeclaredWebhookSource(engineOver(registryShipping([[A, ALPHA]]), { rows: { [LEDGER]: rows } }), undefined);
        expect(await switches(one([slotRow(null, false)]))).toEqual([[A, false]]);
        expect(await switches(one([slotRow(null, false), slotRow(A, true)]))).toEqual([[A, true]]);
    });

    /**
     * [ADR-0150 D8, #32695] A row naming a package that no longer declares
     * the name was that package's switch: it switches no remaining holder, in
     * either direction, at any holder count, and is said once per name.
     * BASE: under one holder it was read as that holder's switch (off turned
     * a shipped-on holder off, on turned a shipped-off holder on); under two,
     * off kept both off.
     */
    describe('[#32695] a departed package\'s row switches no remaining holder', () => {
        const GONE = 'com.acme.gone';
        const SHIPPED_OFF = declaredWebhook({ url: 'https://hooks.example/alpha', isActive: false });
        const sourceOver = (packages: Array<[string, any]>, rows: any[], warn = vi.fn()) =>
            new DeclaredWebhookSource(engineOver(registryShipping(packages), { rows: { [LEDGER]: rows } }), undefined, loggerWith(warn));

        it('one holder: the departed row switched off leaves a shipped-on holder on; switched on leaves a shipped-off holder off', async () => {
            expect(await switches(sourceOver([[A, ALPHA]], [slotRow(GONE, false)]))).toEqual([[A, true]]);
            expect(await switches(sourceOver([[A, SHIPPED_OFF]], [slotRow(GONE, true)]))).toEqual([[A, false]]);
        });

        it('two holders, in both registration orders: a departed row switched off keeps neither off', async () => {
            expect(await switches(sourceOver([[A, ALPHA], [B, BETA]], [slotRow(GONE, false)]))).toEqual([[A, true], [B, true]]);
            expect(await switches(sourceOver([[B, BETA], [A, ALPHA]], [slotRow(GONE, false)]))).toEqual([[B, true], [A, true]]);
        });

        it('said once per name, naming the departed package and the holders, with the per-holder address', async () => {
            const warn = vi.fn();
            const source = sourceOver([[A, ALPHA]], [slotRow(GONE, false)], warn);
            await source.list();
            await source.list();
            const said = warn.mock.calls.filter(([msg]) => String(msg).includes('no longer declares it'));
            expect(said).toHaveLength(1);
            expect(said[0][0]).toContain(`package "${GONE}"`);
            expect(said[0][0]).toContain(`"${A}"`);
            expect(said[0][0]).toContain('?package=PACKAGE');
        });

        it('two holders, a departed row and a row naming no package: each is told once (review N1)', async () => {
            const warn = vi.fn();
            const source = sourceOver([[A, ALPHA], [B, BETA]], [slotRow(GONE, false), slotRow(null, false)], warn);
            await source.list();
            await source.list();
            expect(warn.mock.calls.filter(([msg]) => String(msg).includes('no longer declares it'))).toHaveLength(1);
            expect(warn.mock.calls.filter(([msg]) => String(msg).includes('no holder\'s own (naming no package)'))).toHaveLength(1);
        });

        it('CONTROL beside the departed row, a row naming no package is still the one holder\'s switch, and its own row wins over both', async () => {
            expect(await switches(sourceOver([[A, ALPHA]], [slotRow(GONE, true), slotRow(null, false)]))).toEqual([[A, false]]);
            expect(await switches(sourceOver([[A, ALPHA]], [slotRow(GONE, false), slotRow(null, false), slotRow(A, true)]))).toEqual([[A, true]]);
        });
    });

    it('[Q4] a delivery naming no package (`declared:NAME`, the CLI ceremony\'s shape): one holder judges it as before; two refuse it naming both, sent to neither', async () => {
        const legacy = { source: 'webhook', refId: declaredWebhookRefId('task_changed') };
        const one = engineOver(registryShipping([[A, ALPHA]]));
        expect(await createWebhookRedeliverGuard(one as any, 'sys_webhook', new DeclaredWebhookSource(one, undefined))(legacy)).toBeUndefined();

        const two = twoHolders();
        const refused = await createWebhookRedeliverGuard(two as any, 'sys_webhook', new DeclaredWebhookSource(two, undefined))(legacy);
        expect(refused).toMatch(/names no package/);
        expect(refused).toContain(`"${A}"`);
        expect(refused).toContain(`"${B}"`);
    });

    it('a delivery naming a package is judged by exactly that slot; a malformed reference addresses none', async () => {
        const engine = twoHolders({ [LEDGER]: [slotRow(A, false)] });
        const guard = createWebhookRedeliverGuard(engine as any, 'sys_webhook', new DeclaredWebhookSource(engine, undefined));
        const judge = (refId: string) => guard({ source: 'webhook', refId });
        expect(await judge(declaredWebhookRefId('task_changed', A))).toMatch(/switched off/);
        expect(await judge(declaredWebhookRefId('task_changed', B))).toBeUndefined();
        for (const refId of [`declared:com.acme.gamma/task_changed`, 'declared:/task_changed', `declared:${B}/task/changed`, `declared:${B}/`]) {
            expect(await judge(refId), refId).toMatch(/no longer declared/);
        }
    });

    it('[mixed version] a node reading the reference as a bare name finds no declaration of `PKG/NAME`, so it refuses (fail closed)', async () => {
        const source = new DeclaredWebhookSource(engineOver(registryShipping([[A, ALPHA]])), undefined);
        expect(await source.declaredWebhookNamed(`${A}/task_changed`)).toBeNull();
    });

    it('the name guard: a write taking a name two packages declare is the declared-name conflict, not the ambiguity', async () => {
        const hooks: Record<string, (ctx: any) => Promise<void>> = {};
        bindDeclaredWebhookNameGuard({ registerHook: (event, handler) => { hooks[event] = handler; } },
            new DeclaredWebhookSource(twoHolders(), undefined));
        const err = await hooks.beforeInsert({ input: { data: { name: 'task_changed' } }, session: {} })
            .then(() => undefined, (e: unknown) => e);
        expect(err).toBeInstanceOf(DeclaredWebhookNameConflictError);
    });

    it('with no registry to resolve against, each package the metadata service lists is its own slot', async () => {
        const metadata = {
            list: (type: string) => (type === 'webhook' ? [{ ...ALPHA, _packageId: A }, { ...BETA, _packageId: B }] : []),
        };
        const source = new DeclaredWebhookSource(newEngine(), metadata);
        expect((await source.list()).map((d) => [d.packageId, d.webhook.url])).toEqual([
            [A, 'https://hooks.example/alpha'], [B, 'https://hooks.example/beta'],
        ]);
        await expect(source.declaredWebhookNamed('task_changed')).rejects.toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
    });

    it('CONTROL — with no registry, a name listed twice for one holder is refused, never first-picked', async () => {
        const metadata = {
            list: (type: string) => (type === 'webhook' ? [{ ...ALPHA, _packageId: A }, { ...BETA, _packageId: A }] : []),
        };
        const source = new DeclaredWebhookSource(newEngine(), metadata);
        expect(await source.list()).toEqual([]);
        await expect(source.declaredWebhookNamed('task_changed')).rejects.toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
    });
    // [#31699 round 2, epic red line 1] A DISABLED package is no holder of what
    // is served: dispatch, the bare read, the redelivery veto and the name guard
    // judge the served set, as the registry's merged listing does. The ledger's
    // row ownership counts every holder: a row outlives a disable. Each case runs
    // in both registration orders, so no answer leans on which package came first.
    describe('a disabled co-holder (#31699 round 2)', () => {
        const ORDERS: Array<[string, Array<[string, any]>]> = [
            ['alpha first', [[A, ALPHA], [B, BETA]]],
            ['beta first', [[B, BETA], [A, ALPHA]]],
        ];
        const T = 'task_changed';
        const sorted = <V>(xs: V[]) => [...xs].sort();
        const guardOver = (engine: FakeEngine, source: DeclaredWebhookSource) => {
            const guard = createWebhookRedeliverGuard(engine as any, 'sys_webhook', source);
            return (packageId?: string) => guard({ source: 'webhook', refId: declaredWebhookRefId(T, packageId) });
        };

        it.each(ORDERS)('[FROM delivered TO withheld] %s: B disabled is neither delivered nor redelivered; A is, and the bare name is A\'s; re-enabling B resumes it', async (_order, order) => {
            const registry = registryShipping(order);
            registry.disablePackage(B);
            const engine = engineOver(registry);
            const { enqueuer, realtime, calls, declaredWebhooks } = await startEnqueuer(engine);
            const judge = guardOver(engine, declaredWebhooks);

            await realtime.publish(taskCreated());
            await flush();
            expect(calls.map((c) => c.refId)).toEqual([declaredWebhookRefId(T, A)]);
            expect((await declaredWebhooks.declaredWebhookNamed(T))?.packageId).toBe(A);
            expect(await judge(A)).toBeUndefined();
            expect(await judge(B)).toMatch(new RegExp(`package '${B.replace(/\./g, '\\.')}' is not served: the package is disabled`));
            expect(sorted([...await declaredWebhooks.holdersOf(T)] as string[])).toEqual([A, B]);

            registry.enablePackage(B);
            await enqueuer.refresh();
            calls.length = 0;
            await realtime.publish(taskCreated('t-2'));
            await flush();
            expect(sorted(calls.map((c) => c.refId))).toEqual(sorted([declaredWebhookRefId(T, A), declaredWebhookRefId(T, B)]));
            expect(await judge(B)).toBeUndefined();
            await enqueuer.stop();
        });

        it.each(ORDERS)('[FROM A\'s switch TO no holder\'s] %s: under A enabled and B disabled, a row naming no package is never re-attributed to A', async (_order, order) => {
            const withRows = (rows: any[], packages = order) => {
                const registry = registryShipping(packages);
                registry.disablePackage(B);
                return new DeclaredWebhookSource(engineOver(registry, { rows: { [LEDGER]: rows } }), undefined);
            };
            // Off keeps A off; on turns A on only by A's own row (Q1, as with both enabled).
            expect(await switches(withRows([slotRow(null, false)]))).toEqual([[A, false]]);
            const shippedOff = order.map(([id, wh]) => [id, id === A ? { ...wh, isActive: false } : wh] as [string, any]);
            expect(await switches(withRows([slotRow(null, true)], shippedOff))).toEqual([[A, false]]);
            expect(await switches(withRows([slotRow(null, true), slotRow(A, true)], shippedOff))).toEqual([[A, true]]);
            // B's own row stays B's while B is disabled: it never switches A.
            expect(await switches(withRows([slotRow(B, false)]))).toEqual([[A, true]]);
        });

        it.each(ORDERS)('CONTROL — %s, both enabled: both delivered and both redeliverable', async (_order, order) => {
            const engine = engineOver(registryShipping(order));
            const { enqueuer, realtime, calls, declaredWebhooks } = await startEnqueuer(engine);
            await realtime.publish(taskCreated());
            await flush();
            expect(sorted(calls.map((c) => c.refId))).toEqual(sorted([declaredWebhookRefId(T, A), declaredWebhookRefId(T, B)]));
            const judge = guardOver(engine, declaredWebhooks);
            expect([await judge(A), await judge(B)]).toEqual([undefined, undefined]);
            await enqueuer.stop();
        });

        it('CONTROL — a lone disabled holder: nothing delivered, nothing to read by name, its redelivery refused; re-enabled, delivered', async () => {
            const registry = registryShipping([[B, BETA]]);
            registry.disablePackage(B);
            const engine = engineOver(registry, { rows: { [LEDGER]: [slotRow(null, false)] } });
            const { enqueuer, realtime, calls, declaredWebhooks } = await startEnqueuer(engine);
            await realtime.publish(taskCreated());
            await flush();
            expect(calls).toEqual([]);
            expect(await declaredWebhooks.list()).toEqual([]);
            expect(await declaredWebhooks.declaredWebhookNamed(T)).toBeNull();
            // Refused before and after round 2 (it now says why: the FROM → TO case above).
            expect(await guardOver(engine, declaredWebhooks)(B)).toMatch(/refused/);

            registry.enablePackage(B);
            await enqueuer.refresh();
            // Its one holder again: the row naming no package is its switch (D8).
            expect(await switches(declaredWebhooks)).toEqual([[B, false]]);
            engine.rows[LEDGER].length = 0;
            await enqueuer.refresh();
            await realtime.publish(taskCreated('t-2'));
            await flush();
            expect(calls.map((c) => c.refId)).toEqual([declaredWebhookRefId(T, B)]);
            await enqueuer.stop();
        });

        // [#31699 round 3, M1] A delivery row is durable: a reference naming no
        // package is judged against every holder, a disabled one's included.
        it.each(ORDERS)('[FROM allowed TO refused] %s: under A enabled and B disabled, a delivery naming no package is refused naming both', async (_order, order) => {
            const registry = registryShipping(order);
            registry.disablePackage(B);
            const engine = engineOver(registry);
            const verdict = await guardOver(engine, new DeclaredWebhookSource(engine, undefined))();
            expect(verdict).toMatch(/names no package, and the name is declared by more than one/);
            expect(verdict).toContain(`package "${A}"`);
            expect(verdict).toContain(`package "${B}"`);
        });

        it.each(ORDERS)('CONTROL — %s, both enabled: a delivery naming no package is refused naming both', async (_order, order) => {
            const engine = engineOver(registryShipping(order));
            const verdict = await guardOver(engine, new DeclaredWebhookSource(engine, undefined))();
            expect(verdict).toMatch(/names no package, and the name is declared by more than one/);
            expect([verdict?.includes(`package "${A}"`), verdict?.includes(`package "${B}"`)]).toEqual([true, true]);
        });

        it('CONTROL — one holder: a delivery naming no package is judged by its declaration; disabled, refused naming it', async () => {
            const registry = registryShipping([[A, ALPHA]]);
            const engine = engineOver(registry);
            const source = new DeclaredWebhookSource(engine, undefined);
            expect(await guardOver(engine, source)()).toBeUndefined();
            registry.disablePackage(A);
            expect(await guardOver(engine, source)()).toMatch(new RegExp(`package '${A.replace(/\./g, '\\.')}' is not served: the package is disabled`));
        });

        // [#31699 round 3, M4] The registry knows the name's every holder is
        // disabled, so what a metadata service lists of it is not served
        // either: the listed path is for names the registry does not hold.
        it('every holder disabled: the item a metadata service lists of the name is not dispatched', async () => {
            const registry = registryShipping([[B, BETA]]);
            registry.disablePackage(B);
            const engine = engineOver(registry);
            const listed = { list: (type: string) => (type === 'webhook' ? [{ ...BETA, _packageId: B }] : []) };
            const source = new DeclaredWebhookSource(engine, listed);
            expect(await source.list()).toEqual([]);
            expect(await source.declaredWebhookNamed(T)).toBeNull();
            expect(await source.holdersOf(T)).toEqual([B]);
            registry.enablePackage(B);
            expect((await source.list()).map((d) => [d.packageId, d.webhook.name])).toEqual([[B, T]]);
        });

        it.each(ORDERS)('the name guard judges the served set: %s, B disabled, the conflict names A\'s address alone', async (_order, order) => {
            const registry = registryShipping(order);
            registry.disablePackage(B);
            const hooks: Record<string, (ctx: any) => Promise<void>> = {};
            bindDeclaredWebhookNameGuard({ registerHook: (event, handler) => { hooks[event] = handler; } },
                new DeclaredWebhookSource(engineOver(registry), undefined));
            const err = await hooks.beforeInsert({ input: { data: { name: T } }, session: {} }).then(() => undefined, (e: unknown) => e);
            expect(err).toBeInstanceOf(DeclaredWebhookNameConflictError);
            expect((err as Error).message).toContain(`POST /api/v1/security/_activation/webhook/${T}?package=${A} with`);
            expect((err as Error).message).not.toContain(B);
        });
    });

    // [#31699 round 2, R2-D; #33263] A remedy names the slot's exact address,
    // `?package=PKG`: it named the namespace address, which refuses two
    // co-owners of one namespace (the pin below).
    it('[FROM namespace address TO ?package=] the remedies name each holder\'s exact address: the name guard each holder\'s, the redelivery veto the slot\'s', async () => {
        const hooks: Record<string, (ctx: any) => Promise<void>> = {};
        bindDeclaredWebhookNameGuard({ registerHook: (event, handler) => { hooks[event] = handler; } },
            new DeclaredWebhookSource(twoHolders(), undefined));
        const conflict = await hooks.beforeInsert({ input: { data: { name: 'task_changed' } }, session: {} })
            .then(() => undefined, (e: unknown) => (e as Error).message);
        expect(conflict).toContain(`switch the declared ones off (POST /api/v1/security/_activation/webhook/task_changed?package=${A}, `
            + `POST /api/v1/security/_activation/webhook/task_changed?package=${B}, each with { "enabled": false })`);

        const engine = twoHolders({ [LEDGER]: [slotRow(A, false)] });
        const guard = createWebhookRedeliverGuard(engine as any, 'sys_webhook', new DeclaredWebhookSource(engine, undefined));
        expect(await guard({ source: 'webhook', refId: declaredWebhookRefId('task_changed', A) }))
            .toContain(`(POST /api/v1/security/_activation/webhook/task_changed?package=${A} with { "enabled": true })`);
    });

    // [#33263] Two co-owners of one namespace: the namespace address refuses
    // both (`catalog-activation-door.test.ts`), so each remedy names the
    // holder's own exact address, never the shared namespace's.
    it('two co-owners of one namespace: the name guard names each holder\'s exact address, the redelivery veto its slot\'s', async () => {
        const registry = new SchemaRegistry();
        registry.logLevel = 'silent';
        for (const id of [A, B]) {
            registry.installPackage({ id, name: id, version: '1.0.0', type: 'app', namespace: 'shared' } as never, 'code',
                undefined, { packageIds: [A, B] });
            registry.registerItem('webhook', { ...(id === A ? ALPHA : BETA) }, 'name' as never, id);
        }
        const hooks: Record<string, (ctx: any) => Promise<void>> = {};
        bindDeclaredWebhookNameGuard({ registerHook: (event, handler) => { hooks[event] = handler; } },
            new DeclaredWebhookSource(engineOver(registry), undefined));
        const conflict = await hooks.beforeInsert({ input: { data: { name: 'task_changed' } }, session: {} })
            .then(() => undefined, (e: unknown) => (e as Error).message);
        expect(conflict).toContain(`POST /api/v1/security/_activation/webhook/task_changed?package=${A}, `
            + `POST /api/v1/security/_activation/webhook/task_changed?package=${B}, each with`);
        expect(conflict).not.toContain('/shared/');

        const engine = engineOver(registry, { rows: { [LEDGER]: [slotRow(B, false)] } });
        const verdict = await createWebhookRedeliverGuard(engine as any, 'sys_webhook', new DeclaredWebhookSource(engine, undefined))(
            { source: 'webhook', refId: declaredWebhookRefId('task_changed', B) });
        expect(verdict).toContain(`(POST /api/v1/security/_activation/webhook/task_changed?package=${B} with { "enabled": true })`);
        expect(verdict).not.toContain('/shared/');
    });

    it('CONTROL — the environment\'s own declaration keeps the bare address in both remedies', async () => {
        const engine = newEngine({ declared: { webhook: [declaredWebhook()] }, rows: { [LEDGER]: [ledgerRow('task_changed', false)] } });
        const source = new DeclaredWebhookSource(engine, undefined);
        expect((await source.list()).map((d) => [d.packageId, d.namespace])).toEqual([[undefined, undefined]]);
        const guard = createWebhookRedeliverGuard(engine as any, 'sys_webhook', source);
        expect(await guard({ source: 'webhook', refId: declaredWebhookRefId('task_changed') }))
            .toContain('(POST /api/v1/security/_activation/webhook/task_changed with { "enabled": true })');
        const hooks: Record<string, (ctx: any) => Promise<void>> = {};
        bindDeclaredWebhookNameGuard({ registerHook: (event, handler) => { hooks[event] = handler; } }, source);
        expect(await hooks.beforeInsert({ input: { data: { name: 'task_changed' } }, session: {} })
            .then(() => undefined, (e: unknown) => (e as Error).message))
            .toContain('switch the declared one off (POST /api/v1/security/_activation/webhook/task_changed with { "enabled": false })');
    });

    // [#45059] A package saves its own webhook under a name another package
    // ships (#44079): live, the save registers it in its own slot and both are
    // sent. After a restart the boot's hydration ran before the saving package
    // was registered and left the row out of its slot, so the registry holds
    // the shipper's alone. BASE: only the shipper's was sent after the restart.
    // The protocol's execution list, which judges the row again over what the
    // server holds now, gives it back.
    describe('a package\'s own webhook the boot left out of its slot (#45059)', () => {
        /** A shipping A, and B installed with no slot of the name: the registry as the boot leaves it. */
        function afterRestart(): SchemaRegistry {
            const registry = registryShipping([[A, ALPHA]]);
            registry.installPackage({ id: B, name: B, version: '1.0.0', type: 'app', namespace: 'beta' } as never, 'authored');
            return registry;
        }
        /** The protocol's execution list: what the server serves for each package. */
        const protocolServing = (...items: any[]) => ({ getMetaItemsForExecution: vi.fn(async ({ type }: { type: string }) => (type === 'webhook' ? items : [])) });
        const served = () => protocolServing({ ...ALPHA, _packageId: A }, { ...BETA, _packageId: B });

        it('[FROM the shipper\'s alone TO both] after a restart, each package\'s webhook is sent under its own id, as while live', async () => {
            const engine = engineOver(afterRestart());
            const declaredWebhooks = new DeclaredWebhookSource(engine, undefined, undefined, served());
            const realtime = new FakeRealtime();
            const calls: any[] = [];
            const enqueuer = new AutoEnqueuer(engine as any, realtime as any, async (input) => { calls.push(input); return 'id'; }, {
                refreshIntervalMs: 0, declaredWebhooks,
            });
            await enqueuer.start();
            await realtime.publish(taskCreated());
            await flush();
            expect(calls.map((c) => [c.refId, c.url, c.signingSecret]).sort()).toEqual([
                [declaredWebhookRefId('task_changed', A), 'https://hooks.example/alpha', 'alpha-secret'],
                [declaredWebhookRefId('task_changed', B), 'https://hooks.example/beta', 'beta-secret'],
            ]);
            await enqueuer.stop();
        });

        it('the bare read refuses naming both, each holder is counted, and each slot is switched by its own row, as while live', async () => {
            const engine = engineOver(afterRestart(), { rows: { [LEDGER]: [slotRow(B, false)] } });
            const source = new DeclaredWebhookSource(engine, undefined, undefined, served());
            expect(await switches(source)).toEqual([[A, true], [B, false]]);
            expect((await source.list()).map((d) => [d.packageId, d.namespace])).toEqual([[A, 'alpha'], [B, 'beta']]);
            expect(await source.holdersOf('task_changed')).toEqual([A, B]);
            expect((await source.declaredWebhookAt(B, 'task_changed'))?.webhook.url).toBe('https://hooks.example/beta');
            const err = await source.declaredWebhookNamed('task_changed').then(() => undefined, (e: unknown) => e);
            expect(err).toBeInstanceOf(DeclaredWebhookAmbiguousError);
            expect((err as DeclaredWebhookAmbiguousError).refusal.candidates.map((c: any) => c.packageId)).toEqual([A, B]);
        });

        it('never in place of the item the registry holds, never for a package the registry does not hold or has disabled', async () => {
            const stale = { ...ALPHA, url: 'https://hooks.example/stale', _packageId: A };
            const gone = { ...BETA, name: 'task_changed', url: 'https://hooks.example/gone', _packageId: 'com.acme.gone' };
            const source = new DeclaredWebhookSource(engineOver(afterRestart()), undefined, undefined, protocolServing(stale, gone));
            expect((await source.list()).map((d) => [d.packageId, d.webhook.url])).toEqual([[A, 'https://hooks.example/alpha']]);

            const disabled = afterRestart();
            disabled.disablePackage(B);
            const off = new DeclaredWebhookSource(engineOver(disabled), undefined, undefined, served());
            expect((await off.list()).map((d) => d.packageId)).toEqual([A]);
            expect(await off.holdersOf('task_changed')).toEqual([A, B]);
        });

        it('a read of the list that fails keeps the last one it read, and is said once', async () => {
            const warn = vi.fn();
            const protocol = served();
            const source = new DeclaredWebhookSource(engineOver(afterRestart()), undefined, loggerWith(warn), protocol);
            expect((await source.list()).map((d) => d.packageId)).toEqual([A, B]);
            protocol.getMetaItemsForExecution.mockRejectedValue(new Error('store down'));
            expect((await source.list()).map((d) => d.packageId)).toEqual([A, B]);
            expect((await source.list()).map((d) => d.packageId)).toEqual([A, B]);
            expect(warn.mock.calls.filter(([msg]) => String(msg).includes('execution list'))).toHaveLength(1);
        });
    });
});

// ---------------------------------------------------------------------------
// 5. A name the metadata service lists for the environment beside a package —
//    refused WHOLE, said so at every reader (ADR-0150 D3, #33263)
// ---------------------------------------------------------------------------

/**
 * On a host whose registry holds no webhook, the metadata service lists the
 * environment's own declaration beside a package's of the same name. Nothing
 * says whether the environment's is that package's customization or a webhook
 * of its own, so the name is refused whole: neither is dispatched, and no
 * address switches either. BASE: the bare refusal said "address it by its
 * package", the door's `?package=` then answered 404 "no enabled package
 * declares the name", the name guard named a namespace placeholder and the
 * redelivery veto said the package was disabled. Each now says the one true
 * thing and names both holders.
 */
describe('declared webhooks — a name the metadata service lists for the environment beside a package (ADR-0150 D3, #33263)', () => {
    const PKG = 'com.acme.alpha';
    const T = 'task_changed';
    const listing = (...items: any[]) => ({ list: (type: string) => (type === 'webhook' ? items : []) });
    const envBesidePackage = () => new DeclaredWebhookSource(
        newEngine(),
        listing(declaredWebhook({ url: 'https://hooks.example/env' }), { ...declaredWebhook({ url: 'https://hooks.example/pkg' }), _packageId: PKG }),
    );
    const refusalOf = async (source: DeclaredWebhookSource) =>
        (await source.declaredWebhookNamed(T).then(() => undefined, (e: unknown) => e) as DeclaredWebhookAmbiguousError).refusal;

    it('[FROM "address it by its package" TO "no address switches one"] the bare refusal names both holders and says neither is dispatched', async () => {
        const source = envBesidePackage();
        expect(await source.list()).toEqual([]);
        const refusal = await refusalOf(source);
        expect(refusal.candidates).toEqual([{ kind: 'environment' }, { kind: 'package', packageId: PKG }]);
        expect(refusal.message).toContain('the environment (an item authored in this environment, bound to no package)');
        expect(refusal.message).toContain(`package "${PKG}"`);
        expect(refusal.message).toContain('No declaration of it is dispatched, and no address switches one');
        expect(refusal.message).not.toContain('address it by its package');
        expect(await wholeNameRefusal(source, T)).toEqual(refusal);
    });

    it('CONTROL — two packages the metadata service lists once each are served: the bare refusal sends the caller to each package, and no whole refusal stands', async () => {
        const source = new DeclaredWebhookSource(newEngine(), listing(
            { ...declaredWebhook(), _packageId: PKG }, { ...declaredWebhook(), _packageId: 'com.acme.beta' },
        ));
        expect((await source.list()).map((d) => d.packageId)).toEqual([PKG, 'com.acme.beta']);
        expect((await refusalOf(source)).message).toContain('address it by its package');
        expect(await wholeNameRefusal(source, T)).toBeUndefined();
        expect(await wholeNameRefusal(source, 'not_declared')).toBeUndefined();
    });

    it('CONTROL — one holder listing the name twice is refused whole, saying so', async () => {
        const source = new DeclaredWebhookSource(newEngine(), listing({ ...declaredWebhook(), _packageId: PKG }, { ...declaredWebhook(), _packageId: PKG }));
        const refusal = await refusalOf(source);
        expect(refusal.message).toContain('A holder that lists the name twice holds two declarations for one slot');
        expect(refusal.message).not.toContain("the environment's own declaration");
    });

    it('[FROM namespace placeholder TO the refusal] the name guard refuses the name, saying none is dispatched and naming both holders', async () => {
        const hooks: Record<string, (ctx: any) => Promise<void>> = {};
        bindDeclaredWebhookNameGuard({ registerHook: (event, handler) => { hooks[event] = handler; } }, envBesidePackage());
        const err = await hooks.beforeInsert({ input: { data: { name: T } }, session: {} }).then(() => undefined, (e: unknown) => e);
        expect(err).toBeInstanceOf(DeclaredWebhookNameConflictError);
        expect(err).toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
        const message = (err as Error).message;
        expect(message).toContain(`No declaration of '${T}' is dispatched, so none needs switching off`);
        expect(message).toContain(`package "${PKG}"`);
        expect(message).not.toContain('switch the declared');
        expect(message).not.toContain('namespace>');
    });

    it('[FROM "the package is disabled" TO the refusal] a delivery naming the package is refused with the refusal, never as a disable', async () => {
        const engine = newEngine();
        const source = new DeclaredWebhookSource(engine, listing(declaredWebhook(), { ...declaredWebhook(), _packageId: PKG }));
        const guard = createWebhookRedeliverGuard(engine as any, 'sys_webhook', source);
        const verdict = await guard({ source: 'webhook', refId: declaredWebhookRefId(T, PKG) });
        expect(verdict).toContain(`declared webhook '${T}' is not served, so this delivery is refused`);
        expect(verdict).toContain('No declaration of it is dispatched');
        expect(verdict).not.toMatch(/disabled/);
        // The environment's own reference names no package: the ambiguity, naming both.
        const bare = await guard({ source: 'webhook', refId: declaredWebhookRefId(T) });
        expect(bare).toMatch(/names no package/);
        expect(bare).toContain(`package "${PKG}"`);
    });
});

// A delivery never triggers another delivery, for a declared webhook as for a
// stored one. Its log line names the declaration's own remedy: there is no row
// to edit or delete.
describe('declared webhooks — one on the delivery or webhook object is never sent a record change', () => {
    const PKG = 'com.acme.alpha';
    const logger = () => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() });
    const recordEvent = (object: string) => ({ ...taskCreated(), object });

    it.each([
        ['sys_http_delivery', undefined],
        ['sys_http_delivery', PKG],
        ['sys_webhook', undefined],
        ['sys_webhook', PKG],
    ])('on %s, declared by %s: nothing is enqueued, and it is reported once with the declaration\'s remedy', async (object, packageId) => {
        const log = logger();
        const engine = newEngine({
            declared: { webhook: [{ ...declaredWebhook({ name: 'watcher', object }), ...(packageId ? { _packageId: packageId } : {}) }, declaredWebhook()] },
        });
        const { enqueuer, realtime, calls } = await startEnqueuer(engine, log);
        await realtime.publish(recordEvent(object));
        await enqueuer.refresh();
        await realtime.publish(recordEvent(object));
        await realtime.publish(taskCreated());
        await flush();

        // CONTROL — the declaration beside it still delivers.
        expect(calls.map((c) => c.refId)).toEqual([declaredWebhookRefId('task_changed')]);
        expect(log.warn).toHaveBeenCalledTimes(1);
        const [message, meta] = log.warn.mock.calls[0];
        expect(meta).toEqual({ id: declaredWebhookRefId('watcher', packageId), webhook: 'watcher', object });
        expect(message).toContain('Change `object` in its declaration');
        expect(message).toContain(`POST ${declaredWebhookActivationPath('watcher', packageId)} with { "enabled": false }`);
        expect(message).not.toContain('delete it');
        await enqueuer.stop();
    });

    it('a declared webhook with no object sends app records only, and is told so once at info', async () => {
        const log = logger();
        const engine = newEngine({ declared: { webhook: [declaredWebhook({ object: undefined })] } });
        const { enqueuer, realtime, calls } = await startEnqueuer(engine, log);
        await realtime.publish(recordEvent('sys_http_delivery'));
        await realtime.publish(recordEvent('sys_webhook'));
        await realtime.publish(recordEvent('sys_user'));
        await realtime.publish(taskCreated());
        await flush();
        expect(calls.map((c) => (c.payload as any).object)).toEqual(['showcase_task']);
        expect(log.info.mock.calls.filter(([m]) => String(m).includes('names no object'))).toHaveLength(1);
        expect(log.warn).not.toHaveBeenCalled();
        await enqueuer.stop();
    });

    it('a declaration moved to another object delivers, and is reported again if it is moved back', async () => {
        const log = logger();
        const engine = newEngine({ declared: { webhook: [declaredWebhook({ object: 'sys_http_delivery' })] } });
        const { enqueuer, realtime, calls } = await startEnqueuer(engine, log);
        engine.declared.webhook[0].object = 'showcase_task';
        await enqueuer.refresh();
        await realtime.publish(taskCreated());
        await flush();
        expect(calls).toHaveLength(1);
        engine.declared.webhook[0].object = 'sys_http_delivery';
        await enqueuer.refresh();
        expect(log.warn).toHaveBeenCalledTimes(2);
        await enqueuer.stop();
    });
});
