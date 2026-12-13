// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0164 D1, point 1 「三处都拦」] The install-local door refuses a package
 * whose agent breaks the customer-agent bounds — a platform agent name,
 * `surface: 'build'`, `access` or `permissions` set, a `build`-surface skill,
 * or a skill that does not exist — with the judgement the package build and
 * the publish gate run, before anything is registered or written:
 * `422 VALIDATION_ERROR`, one row per broken bound in `details.refusals`.
 * Every agent the registration would take is judged — the flat body's, each
 * `packages[]` body's, each body's `plugins[]` entries', and a multi-package
 * artifact's residual top level — under the name it registers under (`name`,
 * else `id`), each row's `path` pointing at where the agent sits. An agent
 * within the bounds installs. The harness is
 * `marketplace-install-local-platform-reserved-markers.test.ts`'s, with the
 * protocol's skill listing added.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { BaseResponseSchema, ApiErrorSchema, envelopeViolations } from '@objectstack/spec/api';
// The plugin reaches `@objectstack/runtime` through a lazy `import()`; its first
// load is paid here, at module top, never inside a clocked `it`.
import '@objectstack/runtime';
import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import { installerAuthService, withInstallerGrants } from './install-local-principal.fixtures.js';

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

function makeC(body: unknown) {
    const json = vi.fn((payload: any, status?: number) => ({ payload, status: status ?? 200 }));
    return {
        req: {
            url: `http://localhost:3000${ROUTE}`,
            raw: new Request(`http://localhost:3000${ROUTE}`),
            json: async () => body,
            param: () => undefined,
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

    it("`surface: 'build'`, `access` and `permissions`: one row each, refused 422, nothing written", async () => {
        const h = await mount(dir);
        const res = await h.install(body([agent({ surface: 'build', access: ['admin'], permissions: ['read'] })]));
        expectBoundsRefusal(res, ['agents[0].surface', 'agents[0].access', 'agents[0].permissions']);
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
                    { manifest: { id: 'com.example.helper', namespace: 'helper', version: '1.0.0', type: 'module', name: 'Helper', agents: [agent({ access: ['x'] })] } },
                ],
            },
        });
        expectBoundsRefusal(res, ['packages[1].manifest.agents[0].access']);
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
        const broken = agent({ permissions: ['read'] });
        const res = await h.install({
            manifest: {
                ...meta(),
                packages: [{ manifest: { ...meta(), objects: OBJECTS, agents: [broken] } }],
                agents: [broken],
            },
        });
        expectBoundsRefusal(res, ['packages[0].manifest.agents[0].permissions']);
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
