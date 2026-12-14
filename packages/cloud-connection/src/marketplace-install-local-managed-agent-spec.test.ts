// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41204] A MANAGED install-local parses every agent it would register with
 * the schema the save door judges an agent by (`agentSpecInstallRefusal`,
 * `marketplace-install-local-agent-bounds.ts`), after the forward conversion,
 * and refuses the first one it refuses `422 INVALID_METADATA`, naming the
 * agent and its findings, before anything is registered or written — the code
 * the unmanaged copy is refused with by the save door, which this step leaves
 * to it. Over a real engine (its converter, `manifest` service and protocol,
 * with an in-memory driver). The harness is a local copy of
 * `marketplace-install-local-agent-bounds.test.ts`'s `[#40906]` one.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { BaseResponseSchema, envelopeViolations } from '@objectstack/spec/api';
// The plugin reaches `@objectstack/runtime` through a lazy `import()`; its first
// load is paid here, at module top, never inside a clocked `it`.
import '@objectstack/runtime';
import { randomUUID } from 'node:crypto';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import { installerAuthService, withInstallerGrants } from './install-local-principal.fixtures.js';

type Bag = Record<string, any>;
type Handler = (c: any) => Promise<any>;

const ROUTE = '/api/v1/marketplace/install-local';

function makeRawApp() {
    const routes = new Map<string, Handler>();
    return {
        routes,
        get: (p: string, h: Handler) => routes.set(`GET ${p}`, h),
        post: (p: string, h: Handler) => routes.set(`POST ${p}`, h),
        delete: (p: string, h: Handler) => routes.set(`DELETE ${p}`, h),
    };
}

function makeC(body: unknown, manifestId?: string) {
    const json = vi.fn((payload: any, status?: number) => ({ payload, status: status ?? 200 }));
    return {
        req: {
            url: `http://localhost:3000${ROUTE}`,
            raw: new Request(`http://localhost:3000${ROUTE}`),
            json: async () => body,
            param: (k: string) => (k === 'manifestId' ? manifestId : undefined),
        },
        json,
    };
}

/** A package's manifest fields. */
function meta(extra: Bag = {}): Bag {
    return { id: 'com.example.helpdesk', namespace: 'helpdesk', version: '1.0.0', type: 'app', name: 'Helpdesk', ...extra };
}

const OBJECTS = [{ name: 'helpdesk_ticket', label: 'Ticket', fields: { title: { type: 'text', label: 'Title' } } }];

/** An agent within the bounds, overridden by `extra`. */
function agent(extra: Bag = {}): Bag {
    return { name: 'ticket_triage', label: 'Ticket triage', instructions: 'Classify the ticket.', ...extra };
}

let dir: string;
let savedPosture: string | undefined;
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mil-managed-agent-spec-'));
    savedPosture = process.env.OS_TENANCY_POSTURE;
    delete process.env.OS_TENANCY_POSTURE;
});
afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    if (savedPosture === undefined) delete process.env.OS_TENANCY_POSTURE;
    else process.env.OS_TENANCY_POSTURE = savedPosture;
    vi.restoreAllMocks();
});

type Stores = Map<string, Map<string, Record<string, unknown>>>;

/** In-memory driver, copied from `@objectstack/objectql`'s `protocol-unmanaged-import-rename-battery.test.ts`; equality-only WHERE. */
function makeMemoryDriver(stores: Stores) {
    const storeFor = (obj: string) => {
        let s = stores.get(obj);
        if (!s) { s = new Map(); stores.set(obj, s); }
        return s;
    };
    // `$and` / `$or` are conjoined WITH their sibling keys, the way a real
    // driver ANDs them.
    const matchesWhere = (row: Record<string, unknown>, where: any): boolean => {
        if (!where || typeof where !== 'object') return true;
        for (const [k, v] of Object.entries(where)) {
            if (k === '$and' && Array.isArray(v)) {
                if (!v.every((w: any) => matchesWhere(row, w))) return false;
                continue;
            }
            if (k === '$or' && Array.isArray(v)) {
                if (!v.some((w: any) => matchesWhere(row, w))) return false;
                continue;
            }
            if (k.startsWith('$')) continue;
            const rowVal = row[k];
            const expected = (v && typeof v === 'object' && '$eq' in (v as any)) ? (v as any).$eq : v;
            const a = rowVal === undefined ? null : rowVal;
            const b = expected === undefined ? null : expected;
            if (a !== b) return false;
        }
        return true;
    };
    const driver: any = {
        name: 'memory', version: '0.0.0', supports: {} as any,
        async connect() {}, async disconnect() {}, async checkHealth() { return true; },
        async execute() { return null; },
        async find(object: string, ast: any) {
            const rows = Array.from(storeFor(object).values()).filter((r) => matchesWhere(r, ast?.where));
            // The caller's bound, after the filter, by presence (`check:objectql-double-limit`).
            return typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
        },
        async findOne(object: string, ast: any) {
            for (const r of storeFor(object).values()) if (matchesWhere(r, ast?.where)) return r;
            return null;
        },
        async create(object: string, data: Record<string, unknown>) {
            const id = (data.id as string) ?? `r_${randomUUID()}`;
            const row = { ...data, id };
            storeFor(object).set(id, row);
            return row;
        },
        async update(object: string, id: string, data: Record<string, unknown>) {
            const s = storeFor(object);
            const cur = s.get(id);
            if (!cur) throw new Error(`not found: ${object}/${id}`);
            const updated = { ...cur, ...data, id };
            s.set(id, updated);
            return updated;
        },
        async upsert(object: string, data: Record<string, unknown>) {
            const id = data.id as string | undefined;
            if (id && storeFor(object).has(id)) return this.update(object, id, data);
            return this.create(object, data);
        },
        async delete(object: string, id: string) { return storeFor(object).delete(id); },
        async count(object: string, ast: any) { return (await this.find(object, ast)).length; },
        async bulkCreate(object: string, rows: Record<string, unknown>[]) {
            return Promise.all(rows.map((r) => this.create(object, r)));
        },
        async bulkUpdate() { return []; }, async bulkDelete() {},
        async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
        async commit() {}, async rollback() {},
    };
    return driver;
}

const RETIRED_KEYS = ['access', 'permissions'] as const;

/**
 * The plugin over a REAL engine: its converter (`convertPackageBodyForward`),
 * its `manifest` service and its protocol (the unmanaged copy's import and
 * save door) over an in-memory driver, booted to `kernel:ready`.
 */
async function mountReal(storageDir: string) {
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as never);
    const stores: Stores = new Map();
    const engine = new ObjectQL();
    engine.registerDriver(makeMemoryDriver(stores), true);
    await kernel.use(new ObjectQLPlugin({ ql: engine }));
    await kernel.bootstrap();
    engine.registry.logLevel = 'silent';
    (engine as unknown as { logger: { warn: (line: unknown) => void } }).logger.warn = () => undefined;
    const realManifest = kernel.getService<{ register(m: unknown, options?: unknown): unknown }>('manifest');
    const register = vi.fn(async (b: Bag, options?: unknown) => realManifest.register(b, options));
    const rawApp = makeRawApp();
    const hooks = new Map<string, any>();
    const services: Record<string, unknown> = {
        manifest: { register },
        auth: installerAuthService(),
        objectql: withInstallerGrants({
            convertPackageBodyForward: (b: unknown) => engine.convertPackageBodyForward(b),
            registry: engine.registry,
            syncSchemas: async () => undefined,
        }),
        protocol: kernel.getService('protocol'),
    };
    const ctx = {
        hook: (e: string, h: any) => hooks.set(e, h),
        getService: (name: string) => {
            if (name === 'http-server') return { getRawApp: () => rawApp };
            if (!(name in services)) throw new Error(`no ${name}`);
            return services[name];
        },
        registerService: (name: string, svc: unknown) => { services[name] = svc; },
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    };
    const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir });
    const p = plugin as unknown as Record<string, unknown>;
    p.bindArtifactHandlers = async () => undefined;
    p.applySideEffects = async () => ({ seeded: { mode: 'none' } });
    await plugin.init(ctx as never);
    await plugin.start(ctx as never);
    await hooks.get('kernel:ready')?.();
    register.mockClear();
    return {
        kernel,
        /** [#41204] The agent the engine's registry holds under `name`, if any. */
        registryAgent: (name: string): Bag | undefined => engine.registry.getItem<Bag>('agent', name),
        install: (b: unknown) => rawApp.routes.get(`POST ${ROUTE}`)!(makeC(b)),
        /** The sample-data count door, which reads the installed ledger entry. */
        count: (id: string) => rawApp.routes.get(`GET ${ROUTE}/:manifestId/sample-data`)!(makeC({}, id)),
        /** The helpdesk agent the managed registration handed the engine. */
        registeredAgent: (): Bag | undefined => {
            const call = register.mock.calls.find(([b]) => b?.id === 'com.example.helpdesk');
            return call?.[0]?.agents?.[0];
        },
        /** The whole body the managed registration handed the engine. */
        registerCall: (): Bag | undefined => register.mock.calls.find(([b]) => b?.id === 'com.example.helpdesk')?.[0],
        registerCalls: () => register.mock.calls.filter(([b]) => b?.id === 'com.example.helpdesk').length,
        /** The stored agent rows the unmanaged copy wrote. */
        storedAgents: (): Bag[] => Array.from(stores.get('sys_metadata')?.values() ?? [])
            .filter((r) => r.type === 'agent')
            .map((r) => (typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata) as Bag),
    };
}

/** The agent carrying both retired keys. */
const RETIRED_AGENT = (): Bag => agent({ access: ['hr_team', 'user_42'], permissions: ['hr_reader'] });

/** The door's refusal of a retired key: 422, one row per key at the key, the tombstone's words, no rule. */
function expectRetiredKeyRefusal(res: { payload: any; status: number }, at = 'agents[0]') {
    expect(res.status, JSON.stringify(res.payload)).toBe(422);
    expect(envelopeViolations(res.payload)).toEqual([]);
    expect(res.payload.error.code).toBe('VALIDATION_ERROR');
    const refusals: Bag[] = res.payload.error.details?.refusals ?? [];
    expect(refusals.map((r) => r.path)).toEqual(RETIRED_KEYS.map((k) => `${at}.${k}`));
    RETIRED_KEYS.forEach((key, i) => {
        expect(refusals[i]!.message).toContain(`\`agent.${key}\` was removed in @objectstack/spec`);
        expect(refusals[i]).not.toHaveProperty('rule');
    });
    expect(res.payload.error.message).toContain('Nothing was installed or written.');
}

/** A package declaring `range` (no `engines` when `undefined`), permitting both modes, whose one agent is `a`. */
function agentPackage(range: string | undefined, a: Bag): Bag {
    return {
        manifest: {
            ...meta({ ...(range !== undefined ? { engines: { protocol: range } } : {}), installModes: ['managed', 'unmanaged'] }),
            objects: [{ ...OBJECTS[0], sharingModel: 'private' }],
            agents: [a],
        },
    };
}

/** The save door's refusal: 422 `INVALID_METADATA`, naming the agent and `key`, the agent at `path`, nothing installed. */
function expectSpecRefusal(res: { payload: any; status: number }, key: string, path = 'agents[0]') {
    expect(res.status, JSON.stringify(res.payload)).toBe(422);
    expect(BaseResponseSchema.safeParse(res.payload).success).toBe(true);
    expect(envelopeViolations(res.payload)).toEqual([]);
    expect(res.payload.success).toBe(false);
    expect(res.payload.error.code).toBe('INVALID_METADATA');
    expect(res.payload.error.details).toMatchObject({ failedItem: { type: 'agent', name: 'ticket_triage' }, path });
    expect(res.payload.error.message).toContain("agent 'ticket_triage' failed spec validation");
    expect(res.payload.error.message).toContain(`\`${key}\``);
    expect(res.payload.error.message).toContain('Nothing was installed or written.');
}

describe('[#41204] install-local managed refuses an agent the save door refuses, as unmanaged does', () => {
    const kernels: ObjectKernel[] = [];
    afterEach(async () => {
        while (kernels.length) {
            const k = kernels.pop()!;
            if (k.getState() === 'running') await k.shutdown();
        }
    });
    const boot = async () => {
        const h = await mountReal(dir);
        kernels.push(h.kernel);
        return h;
    };

    // No conversion in the chain removes these, so every floor carries them
    // to the registration: a current floor, the last 19.0 floor, an older
    // one, and no declared range.
    const KEYS: Array<[string, Bag]> = [
        ['tenantId', { tenantId: 'tenant_1' }],
        ['knowledge', { knowledge: { sources: ['kb_articles'] } }],
        ['ticketQueue', { ticketQueue: 'support' }],
    ];
    for (const range of [undefined, '^19.1.0', '^19.0.0', '>=18.0.0']) {
        for (const [key, extra] of KEYS) {
            it(`managed, floor ${range ?? 'none'}, \`${key}\`: refused 422 INVALID_METADATA naming the agent and the key, nothing registered or written`, async () => {
                const h = await boot();
                const res = await h.install(agentPackage(range, agent(extra)));
                expectSpecRefusal(res, key);
                expect(h.registerCalls()).toBe(0);
                expect(h.registryAgent('ticket_triage')).toBeUndefined();
                expect(readdirSync(dir)).toEqual([]);
            });
        }
    }

    // A key retired by a forward conversion other than `access` /
    // `permissions`, on a body the registration does not convert (no declared
    // range): it reaches the parse and is refused, where the unmanaged copy
    // converts each item whatever the floor and installs it (#41161 refused
    // `access` / `permissions` on both branches instead).
    it('managed, no declared `engines.protocol`, an agent carrying the retired `lifecycle`: refused 422 INVALID_METADATA, nothing registered', async () => {
        const h = await boot();
        const res = await h.install(agentPackage(undefined, agent({ lifecycle: { initial: 'open', states: { open: {} } } })));
        expect(res.status, JSON.stringify(res.payload)).toBe(422);
        expect(envelopeViolations(res.payload)).toEqual([]);
        expect(res.payload.error.code).toBe('INVALID_METADATA');
        expect(res.payload.error.details).toMatchObject({ failedItem: { type: 'agent', name: 'ticket_triage' }, path: 'agents[0]' });
        expect(res.payload.error.message).toContain("agent 'ticket_triage' failed spec validation: lifecycle:");
        expect(h.registerCalls()).toBe(0);
        expect(h.registryAgent('ticket_triage')).toBeUndefined();
        expect(readdirSync(dir)).toEqual([]);
    });

    // The unmanaged branch is not judged by this step: its save door answers
    // with the same code, rolled back.
    for (const [key, extra] of KEYS) {
        it(`unmanaged, \`${key}\`: still refused by the save door, 422 INVALID_METADATA, rolled back, nothing stored`, async () => {
            const h = await boot();
            const res = await h.install({ ...agentPackage('^19.1.0', agent(extra)), installMode: 'unmanaged' });
            expect(res.status, JSON.stringify(res.payload)).toBe(422);
            expect(res.payload.error.code).toBe('INVALID_METADATA');
            expect(res.payload.error.message).toContain('was rolled back');
            expect(res.payload.error.message).toContain(`\`${key}\``);
            expect(res.payload.error.details).toMatchObject({ failedItem: { type: 'agent', name: 'ticket_triage' }, rolledBack: true });
            expect(h.storedAgents()).toEqual([]);
        });
    }

    it('managed, a value the agent schema refuses: refused 422 INVALID_METADATA at that value, nothing registered', async () => {
        const h = await boot();
        const res = await h.install(agentPackage('^19.1.0', agent({ instructions: 5 })));
        expect(res.status, JSON.stringify(res.payload)).toBe(422);
        expect(res.payload.error.code).toBe('INVALID_METADATA');
        expect(res.payload.error.message).toContain("agent 'ticket_triage' failed spec validation: instructions:");
        expect(h.registerCalls()).toBe(0);
    });

    // The registration took an agent written with `id` and no `name` under
    // its `id`; the schema requires `name` and does not declare `id`.
    it('managed, an agent written with `id` and no `name`: refused 422 INVALID_METADATA, nothing registered', async () => {
        const h = await boot();
        const { name: _name, ...rest } = agent();
        const res = await h.install(agentPackage('^19.1.0', { ...rest, id: 'ticket_triage' }));
        expectSpecRefusal(res, 'id');
        expect(res.payload.error.message).toContain('name:');
        expect(h.registerCalls()).toBe(0);
    });

    it("managed, the agent under a body's `plugins[]` entry: refused 422 INVALID_METADATA at that agent, nothing registered", async () => {
        const h = await boot();
        const { agents: _agents, ...rest } = agentPackage('^19.1.0', agent()).manifest;
        const res = await h.install({
            manifest: { ...rest, plugins: [{ name: 'helpdesk_extras', label: 'Extras', agents: [agent({ tenantId: 'tenant_1' })] }] },
        });
        expectSpecRefusal(res, 'tenantId', 'plugins[0].agents[0]');
        expect(h.registerCalls()).toBe(0);
    });

    it("managed, a composed artifact's `packages[]` entry: refused 422 INVALID_METADATA naming that package, nothing registered", async () => {
        const h = await boot();
        const entry = agentPackage('^19.1.0', agent({ knowledge: { sources: ['kb_articles'] } })).manifest;
        const res = await h.install({
            manifest: { ...meta({ engines: { protocol: '^19.1.0' } }), packages: [{ manifest: entry }] },
        });
        expectSpecRefusal(res, 'knowledge', 'packages[0].manifest.agents[0]');
        expect(res.payload.error.details.packageId).toBe('com.example.helpdesk');
        expect(h.registerCalls()).toBe(0);
    });

    it('managed `dryRun: true` is judged the same: refused 422 INVALID_METADATA, nothing registered', async () => {
        const h = await boot();
        const res = await h.install({ ...agentPackage('^19.1.0', agent({ tenantId: 'tenant_1' })), dryRun: true });
        expectSpecRefusal(res, 'tenantId');
        expect(h.registerCalls()).toBe(0);
    });

    // CONTROLS.
    for (const mode of ['managed', 'unmanaged'] as const) {
        it(`control — a clean agent installs ${mode}`, async () => {
            const h = await boot();
            const res = await h.install({ ...agentPackage('^19.1.0', agent()), ...(mode === 'unmanaged' ? { installMode: 'unmanaged' } : {}) });
            expect(res.status, JSON.stringify(res.payload)).toBe(200);
            if (mode === 'managed') {
                expect(h.registerCalls()).toBe(1);
                expect(h.registeredAgent()).toMatchObject({ name: 'ticket_triage', instructions: 'Classify the ticket.' });
            } else {
                expect(h.storedAgents()).toEqual([expect.objectContaining({ name: 'ticket_triage' })]);
            }
        });
    }

    it('control — `access` / `permissions` beside `tenantId` keep the retirement refusal (VALIDATION_ERROR, the tombstone rows) first', async () => {
        const h = await boot();
        const res = await h.install(agentPackage('^19.1.0', { ...RETIRED_AGENT(), tenantId: 'tenant_1' }));
        expectRetiredKeyRefusal(res);
        expect(h.registerCalls()).toBe(0);
    });

    for (const range of ['>=18.0.0', '^19.0.0']) {
        it(`control — floor ${range}, an agent whose conversion drops \`access\` / \`permissions\` parses and installs managed`, async () => {
            const h = await boot();
            const res = await h.install(agentPackage(range, RETIRED_AGENT()));
            expect(res.status, JSON.stringify(res.payload)).toBe(200);
            expect(h.registerCalls()).toBe(1);
            for (const key of RETIRED_KEYS) expect(h.registeredAgent()).not.toHaveProperty(key);
        });
    }
});
