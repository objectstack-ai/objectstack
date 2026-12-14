// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0164 D1, point 1 「三处都拦」] The install-local door refuses a package
 * whose agent breaks the customer-agent bounds — a platform agent name,
 * `surface: 'build'`, a `build`-surface skill, or a skill that does not
 * exist — with the judgement the package build and
 * the publish gate run, before anything is registered or written:
 * `422 VALIDATION_ERROR`, one row per broken bound in `details.refusals`.
 * Every agent the registration would take is judged — the flat body's, each
 * `packages[]` body's, each body's `plugins[]` entries', and a multi-package
 * artifact's residual top level — under the name it registers under (`name`,
 * else `id`), each row's `path` pointing at where the agent sits. An agent
 * within the bounds installs. The harness is
 * `marketplace-install-local-platform-reserved-markers.test.ts`'s, with the
 * protocol's skill listing added.
 *
 * [#40906] The retired `access` / `permissions` are no bounds: the step judges
 * the body CONVERTED forward, so an older package's agent installs with both
 * keys deleted, on the managed and the unmanaged branch; an agent that keeps
 * one past the conversion is refused in the agent schema's own tombstone
 * words, a row with no rule. The last describe pins that over a real engine
 * (its converter, `manifest` service and protocol, with an in-memory driver).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { BaseResponseSchema, ApiErrorSchema, envelopeViolations } from '@objectstack/spec/api';
// The plugin reaches `@objectstack/runtime` through a lazy `import()`; its first
// load is paid here, at module top, never inside a clocked `it`.
import '@objectstack/runtime';
import { randomUUID } from 'node:crypto';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import { declareInstallerPlatformOwner, installerAuthService, withInstallerGrants } from './install-local-principal.fixtures.js';

type Bag = Record<string, any>;
type Handler = (c: any) => Promise<any>;

const ROUTE = '/api/v1/marketplace/install-local';
const RULE = 'agent-authoring-withdrawn';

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

/**
 * The plugin through its real lifecycle; every writer the install path reaches
 * is recorded. `deploymentSkills` set mounts a protocol whose skill listing
 * answers them; absent, there is no protocol service.
 */
async function mount(dir: string, opts: { deploymentSkills?: Bag[]; listingThrows?: boolean } = {}) {
    const rawApp = makeRawApp();
    const hooks = new Map<string, any>();
    const register = vi.fn(async () => undefined);
    const syncSchemas = vi.fn(async () => undefined);
    const getMetaItems = vi.fn(async (req: { type: string; packageId?: string }) => {
        if (opts.listingThrows && req.type === 'skill') throw new Error('listing store unavailable');
        return { items: req.type === 'skill' && req.packageId === undefined ? opts.deploymentSkills ?? [] : [] };
    });
    const services: Record<string, any> = {
        manifest: { register },
        auth: installerAuthService(),
        objectql: withInstallerGrants({
            syncSchemas,
            manifests: new Map(),
            registry: {
                getAllPackages: () => [],
                getNamespaceOwners: () => [],
                getPackage: () => undefined,
            },
        }),
        ...(opts.deploymentSkills !== undefined || opts.listingThrows ? { protocol: { getMetaItems } } : {}),
    };
    const ctx = {
        hook: (e: string, h: any) => hooks.set(e, h),
        getService: (name: string) => {
            if (name === 'http-server') return { getRawApp: () => rawApp };
            const svc = services[name];
            if (svc === undefined) throw new Error(`no ${name}`);
            return svc;
        },
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    };
    const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir });
    await plugin.start(ctx as any);
    await hooks.get('kernel:ready')?.();
    register.mockClear();
    syncSchemas.mockClear();
    getMetaItems.mockClear();
    ctx.logger.warn.mockClear();
    return {
        install: (body: unknown) => rawApp.routes.get(`POST ${ROUTE}`)!(makeC(body)),
        register,
        syncSchemas,
        getMetaItems,
        logger: ctx.logger,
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

/** A flat package body carrying `agents` (and `skills`, when given). */
function body(agents: Bag[], extra: Bag = {}): Bag {
    return { manifest: { ...meta(), objects: OBJECTS, agents, ...extra } };
}

let dir: string;
let savedPosture: string | undefined;
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mil-agent-bounds-'));
    savedPosture = process.env.OS_TENANCY_POSTURE;
    delete process.env.OS_TENANCY_POSTURE;
});
afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    if (savedPosture === undefined) delete process.env.OS_TENANCY_POSTURE;
    else process.env.OS_TENANCY_POSTURE = savedPosture;
    vi.restoreAllMocks();
});

function expectNothingWritten(h: { register: { mock: { calls: unknown[] } }; syncSchemas: { mock: { calls: unknown[] } } }) {
    expect(h.register.mock.calls).toEqual([]);
    expect(h.syncSchemas.mock.calls).toEqual([]);
    expect(readdirSync(dir)).toEqual([]);
}

/** The ADR-0112 envelope of this door's body refusal, and the paths of its rows. */
function expectBoundsRefusal(res: { payload: any; status: number }, paths: string[]) {
    expect(res.status, JSON.stringify(res.payload)).toBe(422);
    expect(BaseResponseSchema.safeParse(res.payload).success).toBe(true);
    expect(envelopeViolations(res.payload)).toEqual([]);
    expect(ApiErrorSchema.safeParse(res.payload.error).success).toBe(true);
    expect(res.payload.success).toBe(false);
    expect(res.payload.error.code).toBe('VALIDATION_ERROR');
    const refusals: Bag[] = res.payload.error.details?.refusals ?? [];
    expect(refusals.map((r) => r.path)).toEqual(paths);
    for (const r of refusals) expect(r.rule).toBe(RULE);
}

function expectInstalled(res: { payload: any; status: number }, h: { register: { mock: { calls: unknown[] } } }) {
    expect(res.status, JSON.stringify(res.payload)).toBe(200);
    expect(h.register.mock.calls).toHaveLength(1);
}

describe('[ADR-0164 D1] install-local refuses an agent outside the customer-agent bounds', () => {
    for (const name of ['ask', 'build', 'data_chat', 'metadata_assistant']) {
        it(`a platform agent name ('${name}'): refused 422, nothing written`, async () => {
            const h = await mount(dir);
            const res = await h.install(body([agent({ name })]));
            expectBoundsRefusal(res, ['agents[0].name']);
            expectNothingWritten(h);
        });
    }

    it("`surface: 'build'`: one row, refused 422, nothing written", async () => {
        const h = await mount(dir);
        const res = await h.install(body([agent({ surface: 'build' })]));
        expectBoundsRefusal(res, ['agents[0].surface']);
        expect(res.payload.error.message).toContain("Package 'com.example.helpdesk' cannot be installed");
        expect(res.payload.error.message).toContain('Nothing was installed or written.');
        expectNothingWritten(h);
    });

    it('a `build`-surface skill the package delivers: refused 422, nothing written', async () => {
        const h = await mount(dir, { deploymentSkills: [] });
        const res = await h.install(body(
            [agent({ skills: ['ticket_tools'] })],
            { skills: [{ name: 'ticket_tools', label: 'Ticket tools', surface: 'build', instructions: 'x' }] },
        ));
        expectBoundsRefusal(res, ['agents[0].skills[0]']);
        expectNothingWritten(h);
    });

    it('a `build`-surface skill the deployment holds: refused 422, nothing written', async () => {
        const h = await mount(dir, { deploymentSkills: [{ name: 'studio_authoring', surface: 'build' }] });
        const res = await h.install(body([agent({ skills: ['studio_authoring'] })]));
        expectBoundsRefusal(res, ['agents[0].skills[0]']);
        expectNothingWritten(h);
    });

    it('a skill neither the package nor the listed deployment holds: refused 422, nothing written', async () => {
        const h = await mount(dir, { deploymentSkills: [{ name: 'summarize', surface: 'ask' }] });
        const res = await h.install(body([agent({ skills: ['no_such_skill'] })]));
        expectBoundsRefusal(res, ['agents[0].skills[0]']);
        expect(h.getMetaItems).toHaveBeenCalledWith({ type: 'skill' });
        expectNothingWritten(h);
    });

    it("a manifest declaring `scope: 'cloud'` is judged all the same: refused 422, nothing written", async () => {
        const h = await mount(dir);
        const res = await h.install({ manifest: { ...meta({ scope: 'cloud' }), objects: OBJECTS, agents: [agent({ name: 'ask' })] } });
        expectBoundsRefusal(res, ['agents[0].name']);
        expectNothingWritten(h);
    });

    it('a composed artifact bundling a package whose agent breaks a bound: refused 422 naming that package, nothing written', async () => {
        const h = await mount(dir);
        const res = await h.install({
            manifest: {
                ...meta(),
                objects: OBJECTS,
                packages: [
                    { manifest: { ...meta(), objects: OBJECTS } },
                    { manifest: { id: 'com.example.helper', namespace: 'helper', version: '1.0.0', type: 'module', name: 'Helper', agents: [agent({ surface: 'build' })] } },
                ],
            },
        });
        expectBoundsRefusal(res, ['packages[1].manifest.agents[0].surface']);
        expect(res.payload.error.details.refusals[0].packageId).toBe('com.example.helper');
        expectNothingWritten(h);
    });

    it('a multi-package artifact carrying an agent at its top level, beside `packages[]`: refused 422 at that agent, nothing written', async () => {
        const h = await mount(dir);
        const res = await h.install({
            manifest: {
                ...meta(),
                packages: [{ manifest: { ...meta(), objects: OBJECTS, agents: [agent()] } }],
                agents: [agent({ name: 'ask' })],
            },
        });
        expectBoundsRefusal(res, ['agents[0].name']);
        expect(res.payload.error.details.refusals[0]).toMatchObject({ agent: 'ask', packageId: 'com.example.helpdesk' });
        expectNothingWritten(h);
    });

    it('a top level that repeats a body\'s agent is that body\'s, judged once: one row, at the body', async () => {
        const h = await mount(dir);
        const broken = agent({ surface: 'build' });
        const res = await h.install({
            manifest: {
                ...meta(),
                packages: [{ manifest: { ...meta(), objects: OBJECTS, agents: [broken] } }],
                agents: [broken],
            },
        });
        expectBoundsRefusal(res, ['packages[0].manifest.agents[0].surface']);
        expectNothingWritten(h);
    });

    it("an agent inside a body's `plugins[]` entry: refused 422 at that agent, nothing written", async () => {
        const h = await mount(dir);
        const res = await h.install(body([], {
            plugins: [{ name: 'helpdesk_extras', label: 'Extras', agents: [agent({ surface: 'build' })] }],
        }));
        expectBoundsRefusal(res, ['plugins[0].agents[0].surface']);
        expect(res.payload.error.details.refusals[0].agent).toBe('ticket_triage');
        expectNothingWritten(h);
    });

    it('an agent written with `id` and no `name` is judged under its `id`: a platform name refused 422 at `id`, nothing written', async () => {
        const h = await mount(dir);
        const res = await h.install(body([{ id: 'data_chat', label: 'Data chat', instructions: 'Answer questions.' }]));
        expectBoundsRefusal(res, ['agents[0].id']);
        expect(res.payload.error.details.refusals[0].agent).toBe('data_chat');
        expectNothingWritten(h);
    });

    it("`dryRun: true` with an agent named 'ask': refused 422, nothing written", async () => {
        const h = await mount(dir);
        const res = await h.install({ ...body([agent({ name: 'ask' })]), dryRun: true });
        expectBoundsRefusal(res, ['agents[0].name']);
        expectNothingWritten(h);
    });

    it("`installMode: 'unmanaged'` with `surface: 'build'`: refused 422, nothing written", async () => {
        const h = await mount(dir);
        const res = await h.install({
            manifest: { ...meta({ installModes: ['managed', 'unmanaged'] }), objects: OBJECTS, agents: [agent({ surface: 'build' })] },
            installMode: 'unmanaged',
        });
        expectBoundsRefusal(res, ['agents[0].surface']);
        expectNothingWritten(h);
    });

    it("on an upgrade, a skill only the installed version holds does not count: refused 422, nothing written", async () => {
        const h = await mount(dir, {
            deploymentSkills: [{ name: 'ticket_legacy', surface: 'ask', _packageId: 'com.example.helpdesk' }],
        });
        const res = await h.install(body([agent({ skills: ['ticket_legacy'] })]));
        expectBoundsRefusal(res, ['agents[0].skills[0]']);
        expectNothingWritten(h);
    });
});

describe('[ADR-0164 D1] install-local installs an agent within the bounds', () => {
    it('lit control — an agent naming an `ask` skill the deployment holds installs', async () => {
        const h = await mount(dir, { deploymentSkills: [{ name: 'summarize', surface: 'ask' }] });
        expectInstalled(await h.install(body([agent({ skills: ['summarize'] })])), h);
    });

    it('lit control — an agent naming an `ask` or `both` skill its own package delivers installs', async () => {
        const h = await mount(dir, { deploymentSkills: [] });
        expectInstalled(await h.install(body(
            [agent({ skills: ['ticket_summary', 'ticket_lookup'] })],
            {
                skills: [
                    { name: 'ticket_summary', label: 'Summary', instructions: 'x' },
                    { name: 'ticket_lookup', label: 'Lookup', surface: 'both', instructions: 'x' },
                ],
            },
        )), h);
    });

    it('with no protocol listing, a skill name no delivered package holds is not judged, and the agent installs', async () => {
        const h = await mount(dir);
        expectInstalled(await h.install(body([agent({ skills: ['maybe_platform_skill'] })])), h);
    });

    it('a listed skill another package holds still counts, and the agent installs', async () => {
        const h = await mount(dir, {
            deploymentSkills: [{ name: 'shared_lookup', surface: 'ask', _packageId: 'com.example.shared' }],
        });
        expectInstalled(await h.install(body([agent({ skills: ['shared_lookup'] })])), h);
    });

    it('a skill listing that throws is said at warn, the unknown-skill bound is skipped, and the agent installs', async () => {
        const h = await mount(dir, { listingThrows: true });
        expectInstalled(await h.install(body([agent({ skills: ['maybe_platform_skill'] })])), h);
        const warned = h.logger.warn.mock.calls.map((call: unknown[]) => String(call[0]));
        expect(warned.some((line: string) => line.includes("skill listing failed") && line.includes('listing store unavailable'))).toBe(true);
    });

    it('a package with no agents reads no skill listing', async () => {
        const h = await mount(dir, { deploymentSkills: [] });
        expectInstalled(await h.install({ manifest: { ...meta(), objects: OBJECTS } }), h);
        expect(h.getMetaItems).not.toHaveBeenCalledWith({ type: 'skill' });
    });
});

// ─── [#40906] The retired `access` / `permissions` at install, over a real engine ──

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

/**
 * A package declaring `range` (no `engines` at all when `undefined`),
 * permitting both install modes, whose one agent carries both retired keys.
 */
function retiredKeysPackage(range: string | undefined): Bag {
    return {
        manifest: {
            ...meta({ ...(range !== undefined ? { engines: { protocol: range } } : {}), installModes: ['managed', 'unmanaged'] }),
            objects: [{ ...OBJECTS[0], sharingModel: 'private' }],
            agents: [RETIRED_AGENT()],
        },
    };
}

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

describe('[#40906] the retired agent `access` / `permissions` at install-local: converted when older, refused when not', () => {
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

    // A floor below 19.1.0, where the retirement first applies: the body is
    // converted forward and the keys are deleted. `>=18.0.0` predates the
    // runtime; `^19.0.0` is the last release whose shape accepted the keys.
    for (const range of ['>=18.0.0', '^19.0.0']) {
        it(`managed, floor ${range}: installs, and the agent registers with neither key`, async () => {
            const h = await boot();
            const res = await h.install(retiredKeysPackage(range));
            expect(res.status, JSON.stringify(res.payload)).toBe(200);
            expect(h.registerCalls()).toBe(1);
            const registered = h.registeredAgent();
            expect(registered).toMatchObject({ name: 'ticket_triage', instructions: 'Classify the ticket.' });
            for (const key of RETIRED_KEYS) expect(registered).not.toHaveProperty(key);
        });

        it(`unmanaged, floor ${range}: installs, and the stored agent carries neither key`, async () => {
            const h = await boot();
            const res = await h.install({ ...retiredKeysPackage(range), installMode: 'unmanaged' });
            expect(res.status, JSON.stringify(res.payload)).toBe(200);
            const [stored, ...rest] = h.storedAgents();
            expect(rest).toEqual([]);
            expect(stored).toMatchObject({ name: 'ticket_triage', instructions: 'Classify the ticket.' });
            for (const key of RETIRED_KEYS) expect(stored).not.toHaveProperty(key);
        });
    }

    // A floor past the retirement: nothing converts the keys, so the door
    // refuses them in the tombstone's words — before the registration (which
    // does not parse an agent body) and before the unmanaged copy (which
    // would delete them whatever the floor).
    it('managed, floor ^19.1.0: refused 422 with the tombstone prescriptions, nothing registered', async () => {
        const h = await boot();
        const res = await h.install(retiredKeysPackage('^19.1.0'));
        expectRetiredKeyRefusal(res);
        expect(h.registerCalls()).toBe(0);
    });

    it('unmanaged, floor ^19.1.0: refused 422 with the tombstone prescriptions, nothing copied', async () => {
        const h = await boot();
        const res = await h.install({ ...retiredKeysPackage('^19.1.0'), installMode: 'unmanaged' });
        expectRetiredKeyRefusal(res);
        expect(h.storedAgents()).toEqual([]);
    });

    // No declared range: the registration does not convert the body, so the
    // keys survive to this step and are refused like a current floor's.
    it('managed, no declared `engines.protocol`: refused 422 with the tombstone prescriptions, nothing registered', async () => {
        const h = await boot();
        const res = await h.install(retiredKeysPackage(undefined));
        expectRetiredKeyRefusal(res);
        expect(h.registerCalls()).toBe(0);
    });

    it('unmanaged, no declared `engines.protocol`: refused 422 with the tombstone prescriptions, nothing copied', async () => {
        const h = await boot();
        const res = await h.install({ ...retiredKeysPackage(undefined), installMode: 'unmanaged' });
        expectRetiredKeyRefusal(res);
        expect(h.storedAgents()).toEqual([]);
    });

    for (const range of ['>=18.0.0', '^19.0.0']) {
        // [#41203] A composed artifact's `packages[i].manifest` is converted
        // with the rest of the artifact (ADR-0087 D2, ADR-0130 D4), and every
        // step that reads the entries through the artifact resolver (1d, 2a,
        // 2b) reads that converted body, so the entry installs like a flat one.
        it(`floor ${range}, the agent inside a composed artifact's \`packages[]\` entry: installs, and the agent registers with neither key`, async () => {
            const h = await boot();
            const entry = retiredKeysPackage(range).manifest;
            const res = await h.install({
                manifest: {
                    ...meta({ engines: { protocol: range }, installModes: ['managed', 'unmanaged'] }),
                    packages: [{ manifest: entry }],
                },
            });
            expect(res.status, JSON.stringify(res.payload)).toBe(200);
            expect(h.registerCalls()).toBe(1);
            const call = h.registerCall();
            const [registered, ...rest] = call?.packages?.[0]?.manifest?.agents ?? [];
            expect(rest).toEqual([]);
            expect(registered).toMatchObject({ name: 'ticket_triage', instructions: 'Classify the ticket.' });
            for (const key of RETIRED_KEYS) expect(registered).not.toHaveProperty(key);

            // The ledger keeps the body as posted; the sample-data door reads
            // it converted, as the reseed does, so the installed entry answers.
            const counted = await h.count('com.example.helpdesk');
            expect(counted.status, JSON.stringify(counted.payload)).toBe(200);
            expect(counted.payload.data).toEqual({ manifestId: 'com.example.helpdesk', count: 0, unidentified: 0 });
        });

        // [#41203] The same artifact asked for an unmanaged install: the
        // copy-once import refuses every composed artifact, whatever the floor.
        it(`floor ${range}, the composed artifact unmanaged: refused 422 UNMANAGED_INSTALL_UNCOPYABLE, nothing copied`, async () => {
            const h = await boot();
            const entry = retiredKeysPackage(range).manifest;
            const res = await h.install({
                installMode: 'unmanaged',
                manifest: {
                    ...meta({ engines: { protocol: range }, installModes: ['managed', 'unmanaged'] }),
                    packages: [{ manifest: entry }],
                },
            });
            expect(res.status, JSON.stringify(res.payload)).toBe(422);
            expect(envelopeViolations(res.payload)).toEqual([]);
            expect(res.payload.error.code).toBe('UNMANAGED_INSTALL_UNCOPYABLE');
            expect(res.payload.error.details?.findings?.map((f: Bag) => f.key)).toEqual(['packages']);
            expect(h.storedAgents()).toEqual([]);
        });

        // [#41203] Control: the conversion is no amnesty for a malformed entry.
        // An entry still carrying authoring-time glob patterns where the
        // assembled stage carries definitions is refused whole after it.
        it(`floor ${range}, control: a malformed composed entry is still refused 422 INVALID_ARTIFACT_PACKAGE_ENTRY, nothing registered`, async () => {
            const h = await boot();
            const entry = { ...retiredKeysPackage(range).manifest, objects: ['src/objects/*.object.ts'] };
            const res = await h.install({
                manifest: {
                    ...meta({ engines: { protocol: range }, installModes: ['managed', 'unmanaged'] }),
                    packages: [{ manifest: entry }],
                },
            });
            expect(res.status, JSON.stringify(res.payload)).toBe(422);
            expect(envelopeViolations(res.payload)).toEqual([]);
            expect(res.payload.error.code).toBe('INVALID_ARTIFACT_PACKAGE_ENTRY');
            expect(res.payload.error.message).toContain('`packages[0]` is not a package entry');
            // Refused for its `objects`, never for the keys the conversion deleted.
            expect(res.payload.error.message).toContain('objects');
            expect(res.payload.error.message).not.toContain('access');
            expect(h.registerCalls()).toBe(0);
        });

        // [#41203] The same entry under the `isolated` posture: the D5e gate
        // (2b) lists the entry's installation-wide unique off the converted
        // body, and the confirmed install registers the agent with neither key.
        it(`floor ${range}, \`isolated\`: the composed entry's global unique stops the install, and confirming it installs`, async () => {
            // A walled posture: the installer is the declared platform owner.
            const posture = process.env.OS_TENANCY_POSTURE;
            process.env.OS_TENANCY_POSTURE = 'isolated';
            const restoreOwner = declareInstallerPlatformOwner();
            try {
                const h = await boot();
                const entry = retiredKeysPackage(range).manifest;
                entry.objects = [{ ...entry.objects[0], fields: { title: { type: 'text', label: 'Title', unique: 'global' } } }];
                const artifact = {
                    ...meta({ engines: { protocol: range }, installModes: ['managed', 'unmanaged'] }),
                    packages: [{ manifest: entry }],
                };
                const stopped = await h.install({ manifest: artifact });
                expect(stopped.status, JSON.stringify(stopped.payload)).toBe(409);
                expect(stopped.payload.error.code).toBe('UNIQUE_SCOPE_CONFIRMATION_REQUIRED');
                const findings: Bag[] = stopped.payload.error.details?.findings ?? [];
                expect(findings.map((f) => [f.object, f.columns])).toEqual([['helpdesk_ticket', ['title']]]);
                expect(h.registerCalls()).toBe(0);

                const res = await h.install({ manifest: artifact, confirmGlobalUniques: findings.map((f) => f.id) });
                expect(res.status, JSON.stringify(res.payload)).toBe(200);
                const [registered] = h.registerCall()?.packages?.[0]?.manifest?.agents ?? [];
                expect(registered).toMatchObject({ name: 'ticket_triage', instructions: 'Classify the ticket.' });
                for (const key of RETIRED_KEYS) expect(registered).not.toHaveProperty(key);
            } finally {
                restoreOwner();
                if (posture === undefined) delete process.env.OS_TENANCY_POSTURE;
                else process.env.OS_TENANCY_POSTURE = posture;
            }
        });

        // The forward conversion reaches a body's `agents`, not the agents of
        // its `plugins[]` entries, so the keys survive and this step refuses
        // them in the tombstone's words.
        it(`floor ${range}, the agent inside a body's \`plugins[]\` entry: refused 422 with the tombstone prescriptions at that agent, nothing registered`, async () => {
            const h = await boot();
            const pkg = retiredKeysPackage(range);
            const { agents: _agents, ...rest } = pkg.manifest;
            const res = await h.install({
                manifest: { ...rest, plugins: [{ name: 'helpdesk_extras', label: 'Extras', agents: [RETIRED_AGENT()] }] },
            });
            expectRetiredKeyRefusal(res, 'plugins[0].agents[0]');
            expect(h.registerCalls()).toBe(0);
        });
    }
});

// ─── [#41204] The managed branch parses each agent with the save door's schema ──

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
