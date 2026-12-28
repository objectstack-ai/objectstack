// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43761, #43917] An action stored in the environment with no package, beside
 * an installed package's standalone action of the same name.
 *
 * An action is identified by its object and its name, and an action on no object
 * is its own key (ADR-0150 D4, ruling 6902014292). So:
 *
 *  - on ANOTHER object, or where one of the two is on none, both exist: every
 *    list, read, run and switch keeps both, whatever the package's state (#43761);
 *  - on the SAME key the package's action is the one, and the stored row a sealed
 *    leftover: the package's runs, also after a restart, and nothing runs while
 *    the package is disabled (#43917). The action served on an object, its
 *    declaration and its body are one item's: the two sides differ in their
 *    label and in the input they ask for, and every run below reads all three.
 *    For an environment's own action beside a package's action, every door
 *    judges the declaration of the action whose body runs, so what one side
 *    alone declares holds for that side's body only.
 *
 * ## The composition
 *
 * A real `ObjectKernel` over a SQLite file (`MetadataPlugin`, `ObjectQLPlugin`,
 * `AppPlugin`), the real protocol, ledger table and `HttpDispatcher`. The
 * install, the uninstall and the boot's rehydrate are the steps the
 * install-local door takes (it lives in `@objectstack/cloud-connection`, which
 * depends on this package). One boot carries every pairing under a name of its
 * own.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { MetadataPlugin } from '@objectstack/metadata';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMetadataActivation } from '@objectstack/platform-objects/system';
import { resolveThrownHttpError } from '@objectstack/types';
import { AppPlugin } from './app-plugin.js';
import { bindAppArtifactHandlers } from './app-artifact-handlers.js';
import { HttpDispatcher } from './http-dispatcher.js';
import { loadArtifactBundle } from './load-artifact-bundle.js';

const ADMIN = { userId: 'u_admin', tenantId: 'org_qa', isSystem: false, positions: [], permissions: [], systemPermissions: ['manage_metadata', 'studio.access', 'setup.access'] };
const SYS = { isSystem: true, positions: [], permissions: [] };
const HOST = 'com.qa.host';
const BETA = 'com.qa.beta';
const NOTE = 'host_note';
const INVOICE = 'beta_invoice';
/** An action on no object: the route segment that names it. */
const NONE = 'global';

interface Pairing { name: string; env: string; pkg: string }
/** The two actions are on different keys: two items. */
const APART: Pairing[] = [
    { name: 'none_beside_own', env: NONE, pkg: INVOICE },
    { name: 'none_beside_other', env: NONE, pkg: NOTE },
    { name: 'other_beside_own', env: NOTE, pkg: INVOICE },
    { name: 'other_beside_none', env: NOTE, pkg: NONE },
];
/** Both are on one key: the package's action, and a leftover row. */
const SAME: Pairing[] = [
    { name: 'both_on_none', env: NONE, pkg: NONE },
    { name: 'both_on_other', env: NOTE, pkg: NOTE },
];
const ALL = [...APART, ...SAME];
/** The package ships it inside its own object's `actions`, and the row is on that object. */
const INSIDE: Pairing = { name: 'both_inside_own', env: INVOICE, pkg: INVOICE };
/** 88 characters, shipped inside the object too: the longest name the REST door's sibling rows deliver whole. */
const LONG_INSIDE = `inside_${'x'.repeat(81)}`;

/** One thing an action may declare that a door judges, and what the two doors answer to a caller who does not meet it. */
interface Clause { key: string; declares: object; http: string | number; tool: string | number }
const CLAUSES: Clause[] = [
    { key: 'ai', declares: { ai: undefined }, http: 'runs', tool: 403 },
    { key: 'confirm', declares: { ai: { exposed: true, requiresConfirmation: true, description: 'Answers whose action ran, once a person has confirmed the call.' } }, http: 'runs', tool: 428 },
    { key: 'permission', declares: { requiredPermissions: ['qa_special'] }, http: 403, tool: 403 },
];
/** Both sides on one key, one clause declared by one side alone. (The input each asks for is the fourth: every pairing has it.) */
interface Judged extends Pairing { clause: Clause; by: 'package' | 'environment'; inside: boolean }
const JUDGED: Judged[] = CLAUSES.flatMap((clause) => (['package', 'environment'] as const).flatMap((by) => ([['none', NONE], ['other', NOTE], ['inside', INVOICE]] as const)
    .map(([at, key]) => ({ name: `judged_${at}_${clause.key}_${by}`, env: key, pkg: key, clause, by, inside: at === 'inside' }))));
const judgedOf = (side: 'package' | 'environment', { name, pkg, clause, by }: Judged) => {
    // JSON, as a manifest and a stored row are: an undeclared key is absent.
    return JSON.parse(JSON.stringify({ ...script(name, pkg, side), ...(by === side ? clause.declares : {}) }));
};

const script = (name: string, object: string, ran: string) => ({
    name, label: `${name} ${ran}`, type: 'script', ...(object === NONE ? {} : { objectName: object }),
    params: [{ name: `${ran}_input`, label: `Input of the ${ran}`, type: 'text', required: true }],
    ai: { exposed: true, description: 'Answers whose action ran, so that a test can compare the two.' },
    body: { language: 'js', source: `return { ran: '${ran}' };`, capabilities: [] },
});
const objectOf = (name: string) => ({ name, label: name, sharingModel: 'private', fields: { name: { name: 'name', type: 'text', label: 'Name' } } });
/** The package's action on its own object, listed there and as an item, and a stored customization of it that has its own body and requires a permission. */
const CUSTOMIZED = 'customized_own';
const customization = { ...script(CUSTOMIZED, INVOICE, 'customization'), requiredPermissions: ['qa_special'], overrides: { package: BETA, basedOn: '1.0.0' } };
const HOST_MANIFEST = { id: HOST, name: 'host', namespace: 'host', version: '1.0.0', type: 'app' };
const BETA_MANIFEST = {
    id: BETA, name: 'Beta', namespace: 'beta', version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' },
    objects: [{ ...objectOf(INVOICE), actions: [script(CUSTOMIZED, INVOICE, 'package'), script(INSIDE.name, INSIDE.pkg, 'package'), script(LONG_INSIDE, INVOICE, 'package'), ...JUDGED.filter(({ inside }) => inside).map((p) => judgedOf('package', p))] }],
    actions: [script(CUSTOMIZED, INVOICE, 'package'), ...ALL.map(({ name, pkg }) => script(name, pkg, 'package')), ...JUDGED.filter(({ inside }) => !inside).map((p) => judgedOf('package', p))],
};

/** How the package reaches the kernel: installed on the running server, or part of the booted app. */
type Arrival = 'installed' | 'booted' | 'absent';
type ManifestService = { register(manifest: unknown, options?: { source?: 'code' | 'marketplace' }): void | Promise<void> };
interface Rig { kernel: ObjectKernel; engine: ObjectQL; dispatcher: HttpDispatcher; ctx: PluginContext; protocol: any }

async function registerInstalled(engine: ObjectQL, ctx: PluginContext) {
    await ctx.getService<ManifestService>('manifest').register(BETA_MANIFEST, { source: 'marketplace' });
    await engine.syncSchemas();
    bindAppArtifactHandlers(engine, BETA_MANIFEST as any, {
        appId: BETA, logger: ctx.logger, source: 'MarketplaceInstallLocal', withholdHooksWithoutBody: true, getService: (n) => ctx.getService<unknown>(n),
    });
}

async function boot(root: string, environmentId: string | undefined, arrival: Arrival): Promise<Rig> {
    const engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(root, 'db.sqlite') }, useNullAsDefault: true }) as any, true);
    const artifact = join(root, 'objectstack.json');
    writeFileSync(artifact, JSON.stringify({
        manifest: HOST_MANIFEST, objects: [], views: [], apps: [], flows: [], requires: [],
        packages: [{ manifest: { ...HOST_MANIFEST, objects: [objectOf(NOTE)] } }, ...(arrival === 'booted' ? [{ manifest: BETA_MANIFEST }] : [])],
    }));
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    await kernel.use(new MetadataPlugin({ watch: false, artifactWatch: false, artifactSource: { mode: 'local-file', path: artifact }, rootDir: root, ...(environmentId ? { environmentId } : {}) } as any));
    await kernel.use(new ObjectQLPlugin({ ql: engine, ...(environmentId ? { environmentId, hydrateMetadataFromDb: true } : {}) } as any));
    let ctx: PluginContext | undefined;
    await kernel.use({
        name: 'qa.installed-packages',
        dependencies: ['com.objectstack.engine.objectql'],
        init: async (pluginCtx: PluginContext) => {
            ctx = pluginCtx;
            await pluginCtx.getService<ManifestService>('manifest').register({ id: 'com.qa.ledger', name: 'ledger', version: '1.0.0', type: 'plugin', scope: 'system', objects: [SysMetadataActivation] });
        },
        start: async (pluginCtx: PluginContext) => {
            // The rehydrate: a package installed before this boot comes back here.
            if (arrival === 'installed') pluginCtx.hook('kernel:ready', () => registerInstalled(engine, pluginCtx));
        },
    } as Plugin);
    await kernel.use(new AppPlugin(await loadArtifactBundle(artifact, { tag: '[#43761 rig]', unwrapEnvelope: true }), undefined, { skipSeedData: true, securityMetadataRegistrar: 'artifact-door' }));
    await kernel.bootstrap();
    await engine.syncSchemas();
    const dispatcher = new HttpDispatcher(kernel as any, undefined, { enforceProjectMembership: false });
    (dispatcher as any).timedResolveExecutionContext = async () => ({ ...ADMIN });
    return { kernel, engine, dispatcher, ctx: ctx!, protocol: kernel.getService('protocol') };
}

/** One request through the dispatcher's routes, answered as the wire answers it. */
async function http(rig: Rig, method: string, path: string, body?: unknown, query: Record<string, unknown> = {}) {
    try {
        const request = new Request(`http://localhost/api/v1${path}`, { method });
        const out: any = await rig.dispatcher.dispatch(method, path, body, query, { request } as any, '/api/v1');
        const answer = out.response?.body;
        return { status: out.response?.status as number, code: answer?.error?.code as string | undefined, message: answer?.error?.message as string | undefined, data: answer?.data ?? answer };
    } catch (e) {
        const thrown = resolveThrownHttpError(e);
        return { status: thrown.status, code: thrown.code, message: String((e as Error).message), data: undefined as any };
    }
}
/** The side an action is of, when its declaration and its body are one item's. */
const oneItem = (declared: unknown, body: unknown) => (declared === body ? String(body) : 'not one item');
/** Whose action an item is: its object, its package (`environment` for none), and whose input it asks for and body it carries. */
const whose = (item: any) => `${item?.objectName ?? NONE}|${item?._packageId ?? 'environment'}|${oneItem(/^(\w+)_input$/.exec(item?.params?.[0]?.name)?.[1], /ran: '(\w+)'/.exec(String(item?.body?.source))?.[1])}`;
const ofPackage = ({ pkg }: Pairing) => `${pkg}|${BETA}|package`;
const ofEnvironment = ({ env }: Pairing) => `${env}|environment|environment`;
/** Whose input a refusal asks for. */
const askedFor = (message: unknown) => /"(\w+)_input" is required/.exec(String(message))?.[1];
const ranBy = (data: unknown) => /"ran":"(\w+)"/.exec(JSON.stringify(data ?? null))?.[1];
/** Whose action a call runs, by the input it asks for and the body it runs, or the status that refuses it. */
const run = async (rig: Rig, object: string, name: string) => {
    const bare = await http(rig, 'POST', `/actions/${object}/${name}`, {});
    const asks = askedFor(bare.message);
    if (asks === undefined) return bare.status;
    const answer = await http(rig, 'POST', `/actions/${object}/${name}`, { params: { [`${asks}_input`]: 'x' } });
    return answer.status === 200 ? oneItem(asks, ranBy(answer.data)) : answer.status;
};
/** The same through the MCP tool `run_action`; with no object, the call names the action alone. */
const runTool = async (rig: Rig, name: string, objectName?: string) => {
    const bridge = (rig.dispatcher as any).buildMcpBridge({ request: {}, executionContext: { ...ADMIN } });
    const call = (params?: object) => bridge.runAction(name, { ...(objectName ? { objectName } : {}), ...(params ? { params } : {}) }).then(
        (data: unknown) => ({ data, message: undefined }), (e: Error) => ({ data: undefined, message: e.message }));
    const bare = await call();
    const asks = askedFor(bare.message);
    if (asks === undefined) return bare.message;
    const answer = await call({ [`${asks}_input`]: 'x' });
    return answer.message ?? oneItem(asks, ranBy(answer.data));
};
/** What a call answers: the side whose input it asks for and whose body it runs, or the status that refuses it. */
const answered = async (call: (params?: object) => Promise<{ status: number; message?: unknown; data?: unknown }>) => {
    const bare = await call();
    const asks = askedFor(bare.message);
    if (asks === undefined) return bare.status;
    const answer = await call({ [`${asks}_input`]: 'x' });
    return answer.status === 200 ? oneItem(asks, ranBy(answer.data)) : answer.status;
};
const throughHttp = (rig: Rig, path: string) => answered((params) => http(rig, 'POST', `/actions/${path}`, params ? { params } : {}));
const throughTool = (rig: Rig, name: string, objectName?: string) => {
    const bridge = (rig.dispatcher as any).buildMcpBridge({ request: {}, executionContext: { ...ADMIN } });
    return answered((params) => bridge.runAction(name, { ...(objectName ? { objectName } : {}), ...(params ? { params } : {}) }).then(
        (data: unknown) => ({ status: 200, data }), (e: Error & { status?: number }) => ({ status: e.status, message: e.message })));
};
/** Every door judges the declaration of `side`, whose body runs; the other side's clause holds nowhere. */
async function expectJudgedBy(rig: Rig, side: 'package' | 'environment', when: string) {
    for (const p of JUDGED) {
        const declared = p.by === side;
        const http_ = declared && p.clause.http !== 'runs' ? p.clause.http : side;
        const tool = declared ? p.clause.tool : side;
        const seen = {
            http: await throughHttp(rig, `${p.pkg}/${p.name}`),
            // The side's own address: the package's by its namespace, the environment's by `_env`.
            atItsOwner: await throughHttp(rig, `${side === 'package' ? 'beta' : '_env'}/${p.pkg}/${p.name}`),
            tool: await throughTool(rig, p.name, p.pkg),
            toolByName: await throughTool(rig, p.name),
        };
        expect(seen, `${p.name}, ${when}`).toEqual({ http: http_, atItsOwner: http_, tool, toolByName: tool });
    }
}
/** Nothing of the pair runs at any door. */
async function expectNoneJudged(rig: Rig, when: string) {
    for (const p of JUDGED) {
        const seen = [await throughHttp(rig, `${p.pkg}/${p.name}`), await throughHttp(rig, `_env/${p.pkg}/${p.name}`), await throughTool(rig, p.name, p.pkg), await throughTool(rig, p.name)];
        expect(seen, `${p.name}, ${when}`).toEqual([404, 404, 404, 404]);
    }
}
const read = async (rig: Rig, name: string, query?: Record<string, unknown>) => {
    const answer = await http(rig, 'GET', `/meta/action/${name}`, undefined, query);
    return answer.status === 200 ? whose(answer.data?.item ?? answer.data) : answer.status;
};
/** The served list, read once: whose actions it holds under a name. */
const list = async (rig: Rig) => {
    const items = (await rig.protocol.getMetaItems({ type: 'action' })).items as any[];
    return (name: string) => items.filter((item) => item.name === name).map(whose).sort();
};
/** The actions of the name one served object carries: what its buttons are drawn from. */
const onObject = (rig: Rig, object: string, name: string) =>
    ((rig.engine.getSchema(object) as any)?.actions ?? []).filter((action: any) => action.name === name).map(whose);
const flip = (rig: Rig, object: string, name: string, enabled: boolean) => http(rig, 'POST', `/actions/_activation/${object}/${name}`, { enabled });

/** Whose body each call runs, by name: `[on the environment's key, on the package's]`. */
async function expectRuns(rig: Rig, when: string, apart: unknown[], same: unknown) {
    for (const p of APART) expect([await run(rig, p.env, p.name), await run(rig, p.pkg, p.name)], `${p.name}, ${when}`).toEqual(apart);
    for (const p of [...SAME, INSIDE]) expect(await run(rig, p.pkg, p.name), `${p.name}, ${when}`).toBe(same);
}
/** The package is installed and enabled. */
async function expectEnabled(rig: Rig, when: string) {
    // The runs first: a list read hydrates the registry on a kernel with no environment.
    await expectRuns(rig, when, ['environment', 'package'], 'package');
    const listed = await list(rig);
    for (const p of APART) {
        expect(listed(p.name), `${p.name} listed, ${when}`).toEqual([ofEnvironment(p), ofPackage(p)].sort());
        expect(await read(rig, p.name), `${p.name} by name, ${when}`).toBe(ofEnvironment(p));
        expect(await run(rig, `_env/${p.env}`, p.name), `${p.name} at _env, ${when}`).toBe('environment');
        if (p.pkg !== NONE) expect(onObject(rig, p.pkg, p.name), `${p.name} on ${p.pkg}, ${when}`).toEqual([ofPackage(p)]);
        if (p.env !== NONE) expect(onObject(rig, p.env, p.name), `${p.name} on ${p.env}, ${when}`).toEqual([ofEnvironment(p)]);
    }
    for (const p of SAME) {
        expect(listed(p.name), `${p.name} listed, ${when}`).toEqual([ofPackage(p)]);
        expect(await read(rig, p.name), `${p.name} by name, ${when}`).toBe(ofPackage(p));
    }
    for (const p of [...SAME, INSIDE]) {
        // The stored row is served nowhere: not on the object, not at the environment's own address.
        // (An action shipped inside the object carries no package of its own there.)
        const onIt = p === INSIDE ? `${INVOICE}|environment|package` : ofPackage(p);
        if (p.pkg !== NONE) expect(onObject(rig, p.pkg, p.name), `${p.name} on ${p.pkg}, ${when}`).toEqual([onIt]);
        expect(await run(rig, `_env/${p.env}`, p.name), `${p.name} at _env, ${when}`).toBe(404);
        expect(await runTool(rig, p.name, p.pkg), `${p.name} by tool, ${when}`).toBe('package');
        expect(await runTool(rig, p.name), `${p.name} by tool and name alone, ${when}`).toBe('package');
    }
    // Shipped inside its object, the package's action is no item of its own: its address answers no other item.
    expect([404, 409], `${INSIDE.name} at its package, ${when}`).toContain(await read(rig, INSIDE.name, { package: BETA }));
    expect(listed(INSIDE.name), `${INSIDE.name} listed, ${when}`).toEqual([]);
    for (const p of APART) {
        expect([await runTool(rig, p.name, p.env), await runTool(rig, p.name, p.pkg)], `${p.name} by tool, ${when}`).toEqual(['environment', 'package']);
        // Two items of one name: the name alone does not say which.
        expect(await runTool(rig, p.name), `${p.name} by tool and name alone, ${when}`).toMatch(/pass objectName/);
    }
    for (const p of ALL) {
        // The package's own address holds its action alone: no stored row's layer, no stored version.
        expect(await read(rig, p.name, { package: BETA }), `${p.name} at its package, ${when}`).toBe(ofPackage(p));
        const { data: layers } = await http(rig, 'GET', `/meta/action/${p.name}/layers`, undefined, { package: BETA });
        expect([whose(layers.code), layers.overlay], `${p.name} layers at its package, ${when}`).toEqual([ofPackage(p), null]);
        const face = await rig.protocol.getMetaItem({ type: 'action', name: p.name, packageId: BETA });
        expect([whose(face.item), face.version], `${p.name} item at its package, ${when}`).toEqual([ofPackage(p), null]);
    }
}
/** One switch would stop both actions of a shared name, so it refuses; the package's alone switches. */
async function expectSwitch(rig: Rig, when: string) {
    for (const p of APART) for (const object of [p.env, p.pkg]) {
        const answer = await flip(rig, object, p.name, false);
        expect({ status: answer.status, code: answer.code }, `${p.name} via ${object}, ${when}: ${answer.message}`).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });
        for (const named of [p.env, p.pkg]) expect(answer.message).toContain(`'${named}'`);
    }
    for (const p of APART) expect([await run(rig, p.env, p.name), await run(rig, p.pkg, p.name)]).toEqual(['environment', 'package']);
    for (const p of SAME) {
        expect((await flip(rig, p.pkg, p.name, false)).status, `${p.name}, ${when}`).toBe(200);
        expect(await run(rig, p.pkg, p.name)).toBe(409);
        expect((await flip(rig, p.pkg, p.name, true)).status).toBe(200);
        expect(await run(rig, p.pkg, p.name)).toBe('package');
    }
}
/** The package is installed and disabled: its actions are off everywhere, the environment's own stay. */
async function expectDisabled(rig: Rig, when: string) {
    await expectRuns(rig, when, ['environment', 404], 404);
    for (const p of [...SAME, INSIDE]) expect(await run(rig, `_env/${p.env}`, p.name), `${p.name} at _env, ${when}`).toBe(404);
    for (const p of APART) expect(await runTool(rig, p.name), `${p.name} by tool and name alone, ${when}`).toBe('environment');
    const listed = await list(rig);
    for (const p of APART) expect(listed(p.name), `${p.name} listed, ${when}`).toEqual([ofEnvironment(p)]);
    for (const p of SAME) expect(listed(p.name), `${p.name} listed, ${when}`).toEqual([]);
    for (const p of APART) expect(await read(rig, p.name), `${p.name} by name, ${when}`).toBe(ofEnvironment(p));
    for (const p of ALL) expect(await read(rig, p.name, { package: BETA }), `${p.name} at its package, ${when}`).toBe(404);
    for (const p of ALL) expect(onObject(rig, NOTE, p.name), `${p.name} on ${NOTE}, ${when}`).toEqual(p.env === NOTE && p.pkg !== NOTE ? [ofEnvironment(p)] : []);
}
/** The package is gone: the environment's actions, all of them. */
async function expectUninstalled(rig: Rig, when: string) {
    for (const p of ALL) {
        expect(await run(rig, p.env, p.name), `${p.name}, ${when}`).toBe('environment');
        expect(await run(rig, `_env/${p.env}`, p.name), `${p.name} at _env, ${when}`).toBe('environment');
        expect(await runTool(rig, p.name), `${p.name} by tool, ${when}`).toBe('environment');
        if (p.env === NOTE) expect(onObject(rig, NOTE, p.name), `${p.name} on ${NOTE}, ${when}`).toEqual([ofEnvironment(p)]);
    }
    const listed = await list(rig);
    for (const p of ALL) {
        expect(listed(p.name), `${p.name} listed, ${when}`).toEqual([ofEnvironment(p)]);
        expect(await read(rig, p.name), `${p.name} by name, ${when}`).toBe(ofEnvironment(p));
    }
    // The address of a package that is not installed holds none of them.
    for (const p of ALL) expect(await read(rig, p.name, { package: BETA }), `${p.name} at the uninstalled package, ${when}`).toBe(409);
}

const KERNELS = [
    { title: 'a self-hosted kernel (an environmentId)', environmentId: 'env_local' },
    { title: 'a kernel with no environmentId', environmentId: undefined },
] as const;

describe('[#43761, #43917] an action of the environment beside an installed package\'s of its name', () => {
    const priorHome = process.env.OS_HOME;
    const scratch: string[] = [];
    const newDir = (kind: 'case' | 'home') => {
        const dir = mkdtempSync(join(tmpdir(), `os-43761-${kind}-`));
        scratch.push(dir);
        return dir;
    };
    afterAll(() => {
        if (priorHome === undefined) delete process.env.OS_HOME;
        else process.env.OS_HOME = priorHome;
        for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
    });

    describe.each(KERNELS)('$title', ({ environmentId }) => {
        describe.each([
            { how: 'installed on the running server', arrival: 'installed' },
            { how: 'part of the booted app', arrival: 'booted' },
        ] as const)('the package $how', ({ arrival }) => {
            let root: string;
            let rig: Rig;
            const start = async (as: Arrival) => { rig = await boot(root, environmentId, as); };
            const restart = async (as: Arrival = arrival) => { await rig.kernel.shutdown(); await start(as); };
            const reRead = async () => { await rig.protocol.loadMetaFromDb(); };
            const toggle = async (verb: 'enable' | 'disable') => { expect((await http(rig, 'PATCH', `/packages/${BETA}/${verb}`)).status).toBe(200); };

            const store = (name: string, body: object) => rig.engine.insert('sys_metadata', { type: 'action', name, namespace: 'default', package_id: null, scope: 'platform', strategy: 'merge', state: 'active', version: 1, metadata: JSON.stringify(body) }, { context: SYS });

            beforeAll(async () => {
                root = newDir('case');
                // The disable door records its choice under OS_HOME: one per case, never this machine's.
                process.env.OS_HOME = newDir('home');
                await start('absent');
                // Rows from before a new action needed a package: stored with none.
                for (const { name, env } of [...ALL, INSIDE]) {
                    await store(name, script(name, env, 'environment'));
                }
                for (const p of JUDGED) await store(p.name, judgedOf('environment', p));
                await restart(arrival === 'booted' ? 'booted' : 'absent');
                if (arrival === 'installed') {
                    await registerInstalled(rig.engine, rig.ctx);
                    await rig.ctx.trigger('metadata:reloaded', { changed: [`app/${BETA}`] });
                }
            }, 60_000);
            afterAll(async () => { await rig?.kernel.shutdown(); });

            it('keeps both on two keys, and the package\'s on one, before and after a metadata re-read', async () => {
                await expectEnabled(rig, 'at first');
                await reRead();
                await expectEnabled(rig, 're-read');
                await expectSwitch(rig, 're-read');
            }, 60_000);

            it('judges the declaration of the action whose body runs, at every door', async () => {
                // The first case of this boot has read the rows again: a fresh start has not.
                await restart(arrival === 'installed' ? 'absent' : 'booted');
                if (arrival === 'installed') {
                    await registerInstalled(rig.engine, rig.ctx);
                    await rig.ctx.trigger('metadata:reloaded', { changed: [`app/${BETA}`] });
                }
                await expectJudgedBy(rig, 'package', 'at first');
                await reRead();
                await expectJudgedBy(rig, 'package', 're-read');
                await restart();
                await expectJudgedBy(rig, 'package', 'restarted');
                await toggle('disable');
                await expectNoneJudged(rig, 'disabled');
                await restart();
                await expectNoneJudged(rig, 'restarted while disabled');
                await toggle('enable');
                await expectJudgedBy(rig, 'package', 'enabled');
            }, 60_000);

            it('gives the same after a restart', async () => {
                await restart();
                await expectEnabled(rig, 'restarted');
                await expectRuns(rig, 'restarted, after a list read', ['environment', 'package'], 'package');
                await expectSwitch(rig, 'restarted');
            }, 60_000);

            it('runs nothing of a disabled package, and gives its actions back when it is enabled', async () => {
                await toggle('disable');
                await expectDisabled(rig, 'disabled');
                await restart();
                await expectDisabled(rig, 'restarted while disabled');
                // A name switched off while only the environment's action was served: off for both, and it comes on again.
                const [shared] = APART;
                expect((await flip(rig, shared.env, shared.name, false)).status).toBe(200);
                await toggle('enable');
                expect([await run(rig, shared.env, shared.name), await run(rig, shared.pkg, shared.name)]).toEqual([409, 409]);
                expect((await flip(rig, shared.env, shared.name, true)).status).toBe(200);
                await expectEnabled(rig, 'enabled');
                await restart();
                await expectEnabled(rig, 'restarted after the enable');
            }, 60_000);

            it.runIf(arrival === 'installed').each(['as installed', 'after a re-read'])('leaves the environment\'s actions behind once it is uninstalled, %s', async (state) => {
                await restart('installed');
                if (state === 'after a re-read') await reRead();
                rig.engine.registry.uninstallPackage(BETA);
                await rig.ctx.getService<{ unregister(type: string, name: string): Promise<void> }>('metadata').unregister('object', INVOICE);
                rig.engine.removeActionsByPackage(`app:${BETA}`);
                await rig.ctx.trigger('metadata:reloaded', { changed: [`app/${BETA}`] });
                await expectUninstalled(rig, state);
                await expectJudgedBy(rig, 'environment', state);
                await restart('absent');
                await expectUninstalled(rig, `${state}, restarted`);
                await expectJudgedBy(rig, 'environment', `${state}, restarted`);
            }, 60_000);
        });

        it('after a restart, runs a customization\'s body only for a caller who holds the permission it requires', async () => {
            const root = newDir('case');
            process.env.OS_HOME = newDir('home');
            let rig = await boot(root, environmentId, 'installed');
            try {
                const { packageId } = (await http(rig, 'POST', `/packages/${BETA}/ensure-customization`, {})).data;
                await rig.protocol.saveMetaItem({ type: 'action', name: CUSTOMIZED, packageId, item: customization });
                await rig.kernel.shutdown();
                rig = await boot(root, environmentId, 'installed');
                for (const path of [INVOICE, `beta/${INVOICE}`]) for (const input of ['package_input', 'customization_input']) {
                    const answer = await http(rig, 'POST', `/actions/${path}/${CUSTOMIZED}`, { params: { [input]: 'x' } });
                    // The caller does not hold it: a refusal, or the package's own action, which requires none.
                    expect([400, 403, 'package'], `${path}, ${input}: ${answer.message}`).toContain(answer.status === 200 ? ranBy(answer.data) : answer.status);
                }
            } finally {
                await rig.kernel.shutdown();
            }
        }, 60_000);
    });
});

/**
 * A save naming no package of an action the package ships only inside its
 * object's `actions`, on that object, and the read naming no package of such
 * an action. The package's action is the one that runs there, so a row stored
 * on that key is served nowhere: the save is refused as the save of an action
 * the package ships as an item is (the control), and says what works; the read
 * does not answer the stored row while the package holds the key, and answers
 * it again once the package is uninstalled.
 */
describe('a save and a read by name of an action the package ships only inside its object', () => {
    const priorHome = process.env.OS_HOME;
    const scratch: string[] = [];
    afterAll(() => {
        if (priorHome === undefined) delete process.env.OS_HOME;
        else process.env.OS_HOME = priorHome;
        for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
    });
    /** Shipped as an item on the same object: the save is refused today. */
    const STANDALONE = APART[2].name;
    /** Shipped inside the object too: its row is moved here to another object, a key no package ships. */
    const [INSIDE_ELSEWHERE] = JUDGED.filter(({ inside }) => inside);
    const save = (rig: Rig, name: string, object: string) => http(rig, 'PUT', `/meta/action/${name}`, script(name, object, 'environment'));
    const opener = (message: unknown) => String(message).split('. ')[0];
    /** The whole refusal, as the REST door delivers it (it cuts a message of 500 characters or more). */
    const sealedInside = (name: string, where: string) => `Metadata item 'action/${name}' is provided by a managed package and is sealed against in-place edits. `
        + `It ships inside ${where}: save your own under a new name in a writable package, or switch it off `
        + '(POST /api/v1/actions/_activation/:object_or_global/:action, body {enabled: false}; operator-only where one install serves several organizations). '
        + 'See docs/adr/0126-packaged-metadata-customization-model.md.';

    it.each(KERNELS)('on $title', async ({ environmentId }) => {
        const root = mkdtempSync(join(tmpdir(), 'os-embedded-action-case-'));
        process.env.OS_HOME = mkdtempSync(join(tmpdir(), 'os-embedded-action-home-'));
        scratch.push(root, process.env.OS_HOME);
        let rig = await boot(root, environmentId, 'absent');
        try {
            // A row from before the package came, on the object the package ships the action inside.
            for (const name of [INSIDE.name, INSIDE_ELSEWHERE.name]) {
                await rig.engine.insert('sys_metadata', { type: 'action', name, namespace: 'default', package_id: null, scope: 'platform', strategy: 'merge', state: 'active', version: 1, metadata: JSON.stringify(script(name, INVOICE, 'environment')) }, { context: SYS });
            }
            await rig.kernel.shutdown();
            rig = await boot(root, environmentId, 'installed');
            expect(await run(rig, INVOICE, INSIDE.name), 'what runs').toBe('package');
            // The read by name does not answer the stored row, which nothing runs.
            expect(await read(rig, INSIDE.name), 'read by name').toBe(404);

            const control = await save(rig, STANDALONE, INVOICE);
            expect({ status: control.status, code: control.code }, `control: ${control.message}`).toEqual({ status: 403, code: 'NOT_OVERRIDABLE' });
            // Two shipped artifacts of the object's name, the first of another package and carrying no such
            // action: the refusal names the package whose object carries it.
            const shipped = rig.protocol.shippedArtifactsOf;
            rig.protocol.shippedArtifactsOf = (type: string, name: string, ...rest: unknown[]) => {
                const found = shipped.call(rig.protocol, type, name, ...rest);
                return type === 'object' && name === INVOICE ? [{ ...objectOf(INVOICE), actions: [], _packageId: HOST }, ...found] : found;
            };
            let refused: Awaited<ReturnType<typeof save>>;
            let long: Awaited<ReturnType<typeof save>>;
            try {
                refused = await save(rig, INSIDE.name, INVOICE);
                long = await save(rig, LONG_INSIDE, INVOICE);
            } finally {
                rig.protocol.shippedArtifactsOf = shipped;
            }
            expect({ status: refused.status, code: refused.code }, String(refused.message)).toEqual({ status: 403, code: 'NOT_OVERRIDABLE' });
            expect(opener(refused.message)).toBe(opener(control.message).replace(STANDALONE, INSIDE.name));
            expect(refused.message).toBe(sealedInside(INSIDE.name, `object '${INVOICE}' of '${BETA}'`));
            // An 88-character name arrives whole: the sentence drops the object and the package to stay under the bound.
            expect(LONG_INSIDE).toHaveLength(88);
            expect({ status: long.status, code: long.code }).toEqual({ status: 403, code: 'NOT_OVERRIDABLE' });
            expect(long.message).toBe(sealedInside(LONG_INSIDE, 'its object'));
            // This dispatcher relays the message uncut; the REST door cuts one of 500 characters or more.
            expect(long.message!.length).toBeLessThan(500);
            expect(await run(rig, INVOICE, INSIDE.name), 'what runs after the refusal').toBe('package');

            // What the refusal names works: an action of one's own under a new name, and the switch.
            const { packageId: writable } = (await http(rig, 'POST', `/packages/${BETA}/ensure-customization`, {})).data;
            const mine = await http(rig, 'PUT', `/meta/action/${INSIDE.name}_mine`, script(`${INSIDE.name}_mine`, INVOICE, 'environment'), { package: writable });
            expect(mine.status, `${mine.code}: ${mine.message}`).toBe(200);
            expect(await run(rig, INVOICE, `${INSIDE.name}_mine`)).toBe('environment');
            expect((await flip(rig, INVOICE, INSIDE.name, false)).status).toBe(200);
            expect(await run(rig, INVOICE, INSIDE.name)).toBe(409);
            expect((await flip(rig, INVOICE, INSIDE.name, true)).status).toBe(200);
            expect(await run(rig, INVOICE, INSIDE.name)).toBe('package');

            // Moved to another object it is a key of its own: saved, read and run as the environment's.
            const moved = await save(rig, INSIDE_ELSEWHERE.name, NOTE);
            expect(moved.status, `${moved.code}: ${moved.message}`).toBe(200);
            expect(await read(rig, INSIDE_ELSEWHERE.name)).toBe(`${NOTE}|environment|environment`);
            expect(await run(rig, NOTE, INSIDE_ELSEWHERE.name)).toBe('environment');

            // Once the package is gone, the stored row is the environment's action again.
            rig.engine.registry.uninstallPackage(BETA);
            await rig.ctx.getService<{ unregister(type: string, name: string): Promise<void> }>('metadata').unregister('object', INVOICE);
            rig.engine.removeActionsByPackage(`app:${BETA}`);
            await rig.ctx.trigger('metadata:reloaded', { changed: [`app/${BETA}`] });
            expect(await read(rig, INSIDE.name), 'read by name, uninstalled').toBe(`${INVOICE}|environment|environment`);
        } finally {
            await rig.kernel.shutdown();
        }
    }, 120_000);
});
