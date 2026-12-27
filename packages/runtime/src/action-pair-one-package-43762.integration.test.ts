// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#43762, ADR-0150 D4] One package ships two actions of one name on two
// objects, or one on an object and one on none. An action is identified by its
// package, its object and its name, so those are two actions: each is served
// at its own object, runs its own body, and answers by its own declaration.
// The registry kept one of the two, so the other was not served.
//
// Two packages: ONE is built by `defineStack` and extends another package's
// objects; RAW is a plain manifest that binds its own. Every shape is declared
// in both orders, and the two declarations differ, each side in turn, so the
// one an answer was judged by shows. A body answers the object it was written
// for.
//
// Both kernels: with an `environmentId` (`os serve`) and without one.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { MetadataPlugin } from '@objectstack/metadata';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMetadataActivation } from '@objectstack/platform-objects/system';
import { defineStack } from '@objectstack/spec';
import type { IMetadataService } from '@objectstack/spec/contracts';
import { resolveThrownHttpError } from '@objectstack/types';
import { resolveRouteActionDeclaration, type ActionExecutionDeps } from './action-execution.js';
import { AppPlugin } from './app-plugin.js';
import { bindAppArtifactHandlers } from './app-artifact-handlers.js';
import { confirmationGatedStarterOf } from './flow-start-admission.js';
import { HttpDispatcher } from './http-dispatcher.js';
import { loadArtifactBundle } from './load-artifact-bundle.js';

const CASE_MS = 60_000;
const HOST = 'com.qa.host', BASE = 'com.qa.base', ONE = 'com.qa.one', RAW = 'com.qa.raw', TWO = 'com.qa.two', LEFT = 'com.qa.left', GONE = 'com.qa.gone', SIDE = 'com.qa.side', SAME = 'com.qa.same', CUSTOM = `${HOST}.custom`;
const NAMESPACE: Record<string, string> = { [ONE]: 'one', [RAW]: 'raw', [LEFT]: 'left', [HOST]: 'host' };
/** The object-less key, as the route and the tools spell it. */
const NONE = 'global';
const ASKED = 'qa_special';
const MEMBER = { userId: 'u_admin', tenantId: 'org_qa', isSystem: false, positions: [], permissions: [], systemPermissions: ['manage_metadata', 'studio.access', 'setup.access'] };
const HOLDER = { ...MEMBER, userId: 'u_holder', systemPermissions: [...MEMBER.systemPermissions, ASKED] };

interface Declared { readonly on: string; readonly asks: boolean }
interface Pair { readonly name: string; readonly pkg: string; readonly actions: readonly [Declared, Declared] }
/** `shapes`, the asking action on either side, in both declaration orders. */
const pairsOf = (shapes: ReadonlyArray<readonly [string, string, string, string]>): Pair[] => shapes.flatMap(([shape, pkg, first, second]) => [0, 1].flatMap((asking) => {
    const actions = [{ on: first, asks: asking === 0 }, { on: second, asks: asking === 1 }] as [Declared, Declared];
    return [
        { name: `${shape}_${asking}_ab`, pkg, actions },
        { name: `${shape}_${asking}_ba`, pkg, actions: [actions[1], actions[0]] as [Declared, Declared] },
    ];
}));
const PAIRS = pairsOf([
    ['own_objects', RAW, 'raw_a', 'raw_b'],
    ['extended_objects', ONE, 'base_x', 'base_y'],
    ['extended_and_none', ONE, 'base_x', NONE],
    ['own_and_none', ONE, 'one_a', NONE],
]);
/** LEFT binds these to GONE's objects and extends neither, so GONE can be uninstalled while LEFT stays. */
const LEFT_PAIRS = pairsOf([['left_objects', LEFT, 'gone_x', 'gone_y'], ['left_and_none', LEFT, 'gone_x', NONE]]);
/** The host stack lists these beside its packages, in no package's body, bound to BASE's objects. */
const TOP_PAIRS = pairsOf([['top_objects', HOST, 'base_x', 'base_y'], ['top_and_none', HOST, 'base_x', NONE]]);
/** A name ONE binds to an object and to none, and TWO to another object. */
const SHARED = 'two_owners';

const script = (name: string, { on, asks }: Declared, says = on) => ({
    name, label: `${name} on ${on}`, type: 'script', ...(on === NONE ? {} : { objectName: on }),
    ...(asks ? { requiredPermissions: [ASKED] } : {}),
    ai: { exposed: true, description: `Runs the action this package binds to ${on} and answers what ran` },
    body: { language: 'js', source: `return { ran: '${says}' };`, capabilities: [] },
});
const objectOf = (name: string) => ({ name, label: name, sharingModel: 'private', fields: { name: { name: 'name', type: 'text', label: 'Name' } } });
const HOST_MANIFEST = { id: HOST, name: 'host', namespace: 'host', version: '1.0.0', type: 'app' };
const BASE_MANIFEST = { id: BASE, name: 'base', namespace: 'base', version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' }, objects: [objectOf('base_x'), objectOf('base_y')] };
/** The actions of `pkg`, in declaration order; `keep` picks one side of every pair. */
const actionsOf = (pkg: string, keep: (index: number) => boolean) =>
    PAIRS.filter((pair) => pair.pkg === pkg).flatMap((pair) => pair.actions.filter((_, i) => keep(i)).map((action) => script(pair.name, action)));

const one = (version = '1.0.0', keep: (index: number) => boolean = () => true): any => {
    const { manifest, ...rest } = JSON.parse(JSON.stringify(defineStack({
        manifest: { id: ONE, name: 'one', namespace: 'one', version, type: 'module', dependencies: { [HOST]: '*', [BASE]: '*' } },
        objects: [objectOf('one_a')],
        objectExtensions: ['base_x', 'base_y'].map((extend) => ({ extend, fields: { [`one_${extend}`]: { type: 'text', label: 'Extra' } } })),
        actions: [...actionsOf(ONE, keep), script(SHARED, { on: 'base_x', asks: false }), script(SHARED, { on: NONE, asks: false })],
    } as any)));
    return { ...manifest, ...rest };
};
const raw = (version = '1.0.0', keep: (index: number) => boolean = () => true): any => ({
    id: RAW, name: 'raw', namespace: 'raw', version, type: 'module', dependencies: { [HOST]: '*' },
    objects: [objectOf('raw_a'), objectOf('raw_b')], actions: actionsOf(RAW, keep),
});
const TWO_MANIFEST: any = {
    id: TWO, name: 'two', namespace: 'two', version: '1.0.0', type: 'module', dependencies: { [HOST]: '*', [BASE]: '*' },
    objects: [objectOf('two_a')], actions: [script(SHARED, { on: 'base_y', asks: false }, 'two')],
};

const GONE_MANIFEST: any = { id: GONE, name: 'gone', namespace: 'gone', version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' }, objects: [objectOf('gone_x'), objectOf('gone_y')] };
const LEFT_MANIFEST: any = {
    id: LEFT, name: 'left', namespace: 'left', version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' }, objects: [],
    actions: LEFT_PAIRS.flatMap((pair) => pair.actions.map((action) => script(pair.name, action))),
};

/** Every name of LEFT's once more: SIDE binds it to an object of its own, SAME to the object of LEFT's first. */
const second = (id: string, name: string, on: (pair: Pair) => string): any => ({
    id, name, namespace: name, version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' }, objects: [objectOf(`${name}_a`)],
    actions: LEFT_PAIRS.map((pair) => script(pair.name, { on: on(pair), asks: false }, name)),
});
const SIDE_MANIFEST = second(SIDE, 'side', () => 'side_a');
const SAME_MANIFEST = second(SAME, 'same', ({ actions }) => actions.find(({ on }) => on !== NONE)!.on);

/** How the packages reach the kernel: installed on it while it runs, registered by a plugin, or in the artifact it boots. */
type Arrival = 'installed' | 'plugin' | 'booted';
type ManifestService = { register(manifest: unknown, options?: { source?: 'code' | 'marketplace' }): void | Promise<void> };
interface Rig { kernel: ObjectKernel; engine: ObjectQL; dispatcher: HttpDispatcher; ctx: PluginContext; protocol: any; as: (caller: unknown) => void }

const bind = (engine: ObjectQL, ctx: PluginContext, manifest: any) => bindAppArtifactHandlers(engine, manifest, {
    appId: manifest.id, logger: ctx.logger, source: 'MarketplaceInstallLocal', withholdHooksWithoutBody: true, getService: (n) => ctx.getService<unknown>(n),
});
/** The install door's registration, and its rehydrate's on a restart. */
async function registerInstalled(engine: ObjectQL, ctx: PluginContext, manifest: any): Promise<void> {
    await ctx.getService<ManifestService>('manifest').register(manifest, { source: 'marketplace' });
    await engine.syncSchemas();
    bind(engine, ctx, manifest);
}

/** A kernel over `root`'s database file, holding `modules` as `arrival` brings them. */
async function boot(root: string, environmentId: string | undefined, arrival: Arrival, modules: any[], topLevel: readonly Pair[] = []): Promise<Rig> {
    const engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(root, 'db.sqlite') }, useNullAsDefault: true }) as any, true);
    const artifact = join(root, 'objectstack.json');
    writeFileSync(artifact, JSON.stringify({
        manifest: HOST_MANIFEST, objects: [], views: [], apps: [], flows: [], requires: [],
        actions: topLevel.flatMap(({ name, actions }) => actions.map((action) => script(name, action))),
        packages: [{ manifest: HOST_MANIFEST }, { manifest: BASE_MANIFEST }, ...(arrival === 'booted' ? modules.map((manifest) => ({ manifest })) : [])],
    }));
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    await kernel.use(new MetadataPlugin({ watch: false, artifactWatch: false, artifactSource: { mode: 'local-file', path: artifact }, rootDir: root, ...(environmentId ? { environmentId } : {}) } as any));
    await kernel.use(new ObjectQLPlugin({ ql: engine, ...(environmentId ? { environmentId, hydrateMetadataFromDb: true, bridgeLateManifests: true } : {}) } as any));
    let ctx: PluginContext | undefined;
    await kernel.use({
        name: 'qa.packages', dependencies: ['com.objectstack.engine.objectql'],
        init: async (pluginCtx: PluginContext) => {
            ctx = pluginCtx;
            const manifests = pluginCtx.getService<ManifestService>('manifest');
            await manifests.register({ id: 'com.qa.ledger', name: 'ledger', version: '1.0.0', type: 'plugin', scope: 'system', objects: [SysMetadataActivation] });
            if (arrival === 'plugin') for (const manifest of modules) await manifests.register(manifest);
        },
        start: async (pluginCtx: PluginContext) => {
            if (arrival === 'booted') return;
            pluginCtx.hook('kernel:ready', async () => {
                for (const manifest of modules) await (arrival === 'installed' ? registerInstalled(engine, pluginCtx, manifest) : bind(engine, pluginCtx, manifest));
            });
        },
    } as Plugin);
    await kernel.use(new AppPlugin(await loadArtifactBundle(artifact, { tag: '[#43762 rig]', unwrapEnvelope: true }), undefined, { skipSeedData: true, securityMetadataRegistrar: 'artifact-door' }));
    await kernel.bootstrap();
    await engine.syncSchemas();
    const dispatcher = new HttpDispatcher(kernel as any, undefined, { enforceProjectMembership: false });
    let caller: any = MEMBER;
    (dispatcher as any).timedResolveExecutionContext = async () => ({ ...caller });
    return { kernel, engine, dispatcher, ctx: ctx!, protocol: kernel.getService('protocol'), as: (c) => { caller = c; } };
}
/** Install `modules` on the running kernel, one after the other, as the install door does; again, an upgrade. */
async function install(rig: Rig, modules: any[]): Promise<void> {
    for (const manifest of modules) {
        rig.engine.removeActionsByPackage(`app:${manifest.id}`);
        await registerInstalled(rig.engine, rig.ctx, manifest);
        await rig.ctx.trigger('metadata:reloaded', { changed: [`app/${manifest.id}`] });
    }
}
async function uninstall(rig: Rig, packageId: string): Promise<void> {
    rig.engine.registry.uninstallPackage(packageId);
    rig.engine.removeActionsByPackage(`app:${packageId}`);
    await rig.ctx.trigger('metadata:reloaded', { changed: [`app/${packageId}`] });
}

async function http(rig: Rig, method: string, path: string, body?: unknown, query: Record<string, unknown> = {}) {
    try {
        const out: any = await rig.dispatcher.dispatch(method, path, body, query, { request: new Request(`http://localhost/api/v1${path}`, { method }) } as any, '/api/v1');
        const answer = out.response?.body;
        return { status: out.response?.status as number, code: answer?.error?.code, data: answer?.data ?? answer };
    } catch (err) {
        const thrown = resolveThrownHttpError(err);
        return { status: thrown.status, code: thrown.code, data: undefined as any };
    }
}
const ran = (answer: unknown) => /"ran":"(\w+)"/.exec(JSON.stringify(answer))?.[1];
/** What a call answers `caller`: the body that ran, or the refusal. */
async function call(rig: Rig, caller: unknown, path: string): Promise<unknown> {
    rig.as(caller);
    const answer = await http(rig, 'POST', `/actions/${path}`, {});
    rig.as(MEMBER);
    return answer.status === 200 ? ran(answer.data) : `${answer.status} ${answer.code}`;
}
const bridgeOf = (rig: Rig, caller: object) => (rig.dispatcher as any).buildMcpBridge({ request: {}, environmentId: 'env_local', executionContext: { ...caller } });
const objectsOf = (items: any, name: string) => (Array.isArray(items) ? items : []).filter((item) => item?.name === name).map((item) => item.objectName ?? NONE).sort();
const REFUSED = '403 PERMISSION_DENIED';
const ABSENT = '404 RESOURCE_NOT_FOUND';
const answerOf = ({ on, asks }: Declared, caller: unknown) => (asks && caller === MEMBER ? REFUSED : on);

/** Each action of `pairs` on its own route, by its bare and its package address. */
async function runs(rig: Rig, pairs: readonly Pair[]) {
    const out: Record<string, unknown> = {};
    for (const { name, pkg, actions } of pairs) for (const action of actions) for (const [who, caller] of [['member', MEMBER], ['holder', HOLDER]] as const) {
        out[`${name} on ${action.on}, ${who}`] = [await call(rig, caller, `${action.on}/${name}`), await call(rig, caller, `${NAMESPACE[pkg]}/${action.on}/${name}`)];
    }
    return out;
}
const eachItsOwn = (pairs: readonly Pair[]) => Object.fromEntries(pairs.flatMap(({ name, actions }) => actions.flatMap((action) => (
    [['member', MEMBER], ['holder', HOLDER]] as const).map(([who, caller]) => [`${name} on ${action.on}, ${who}`, [answerOf(action, caller), answerOf(action, caller)]]))));

/** Every place that lists actions, each with the objects it lists the pair at. */
async function lists(rig: Rig, pairs: readonly Pair[]) {
    const served = (await rig.protocol.getMetaItems({ type: 'action' })).items;
    const objects: any[] = (await rig.protocol.getMetaItems({ type: 'object' })).items;
    const mcp = await bridgeOf(rig, HOLDER).listActions();
    const exported: Record<string, any> = {};
    const ofPackage: Record<string, any> = {};
    for (const pkg of [ONE, RAW]) {
        ofPackage[pkg] = (await rig.protocol.getMetaItems({ type: 'action', packageId: pkg })).items;
        const answer = await http(rig, 'GET', `/packages/${pkg}/export`);
        exported[pkg] = (answer.data?.manifest ?? answer.data)?.actions;
    }
    return Object.fromEntries(pairs.map(({ name, pkg, actions }) => [name, {
        registry: objectsOf(rig.engine.registry.listItems('action'), name),
        served: objectsOf(served, name),
        ofPackage: objectsOf(ofPackage[pkg], name),
        exported: objectsOf(exported[pkg], name),
        mcp: objectsOf(mcp, name),
        attached: actions.filter(({ on }) => on !== NONE).map(({ on }) => objectsOf(objects.find((o) => o.name === on)?.actions, name)),
    }]));
}
const bothListed = (pairs: readonly Pair[]) => Object.fromEntries(pairs.map(({ name, actions }) => {
    const both = actions.map(({ on }) => on).sort();
    return [name, { registry: both, served: both, ofPackage: both, exported: both, mcp: both, attached: actions.filter(({ on }) => on !== NONE).map(({ on }) => [on]) }];
}));
/** How the route's declaration is asked for: a caller of LEFT's, or a host with no protocol, which reads the registry and then its metadata service. */
interface Asked { readonly callerPackageId?: string; readonly noProtocol?: true; readonly metadata?: unknown }
const CALLED_BY_LEFT: Asked = { callerPackageId: LEFT }, NO_PROTOCOL: Asked = { noProtocol: true };
async function declarationOf(rig: Rig, { callerPackageId, noProtocol, metadata }: Asked, objectName: string, actionName: string): Promise<any> {
    const deps = noProtocol
        ? { resolveService: async (_context: unknown, service: string) => (service === 'metadata' ? metadata : undefined), getObjectQL: async () => rig.engine } as unknown as ActionExecutionDeps
        : rig.dispatcher.actionExecutionDeps;
    return resolveRouteActionDeclaration(deps, { request: {} } as any, { ql: rig.engine, objectName, actionName, ...(callerPackageId ? { callerPackageId } : {}) });
}
/** A host with no protocol whose metadata service answers `body`, a stored row's payload, for its name: by either read it may have. */
const storedAnswers = (body: { name: string }): readonly Asked[] => {
    const load = async (_type: string, name: string) => (name === body.name ? body : null);
    return [{ load }, { loadDiagnosed: async (type: string, name: string) => ({ data: await load(type, name), degraded: false, errors: [] }) }]
        .map((metadata) => ({ noProtocol: true, metadata }));
};
/** The declaration each action's own route takes: the object it is bound to and what it asks for. */
async function declared(rig: Rig, asked: Asked = {}, pairs: readonly Pair[] = LEFT_PAIRS) {
    const out: Record<string, unknown> = {};
    for (const { name, actions } of pairs) for (const { on } of actions) {
        const { action } = await declarationOf(rig, asked, on, name);
        out[`${name} on ${on}`] = action ? [action.objectName ?? NONE, action.requiredPermissions] : 'none';
    }
    return out;
}
const ownDeclarations = (pairs: readonly Pair[]) => Object.fromEntries(pairs.flatMap(({ name, actions }) => actions.map(({ on, asks }) => [`${name} on ${on}`, [on, asks ? [ASKED] : undefined]])));
const declaredOnItsOwn = ownDeclarations(LEFT_PAIRS);
const declaredNowhere = Object.fromEntries(Object.keys(declaredOnItsOwn).map((route) => [route, 'none']));

/** {@link lists} as they are served beside a customization: the registry holds its row and the shipped action, and a booted package's export leaves it out. */
const servedLists = (all: Record<string, Record<string, unknown>>) => Object.fromEntries(Object.entries(all).map(([name, { registry: _registry, exported: _exported, ...rest }]) => [name, rest]));

const KERNELS = [
    { environmentId: 'env_local', title: 'a kernel with an environmentId' },
    { environmentId: undefined, title: 'a kernel with no environmentId' },
] as const;

describe('[#43762] a package ships two actions of one name on different objects', () => {
    const priorHome = process.env.OS_HOME;
    let root: string;
    let rig: Rig | undefined;
    beforeEach(() => {
        root = mkdtempSync(join(tmpdir(), 'os-43762-'));
        process.env.OS_HOME = join(root, 'home');
    });
    afterEach(async () => {
        await rig?.kernel.shutdown();
        rig = undefined;
        if (priorHome === undefined) delete process.env.OS_HOME; else process.env.OS_HOME = priorHome;
        rmSync(root, { recursive: true, force: true });
    });
    const started = async (environmentId: string | undefined, arrival: Arrival): Promise<Rig> => {
        const modules = [one(), raw(), TWO_MANIFEST];
        rig = await boot(root, environmentId, arrival, arrival === 'installed' ? [] : modules);
        if (arrival === 'installed') await install(rig, modules); else await rig.ctx.trigger('metadata:reloaded', { changed: [] });
        return rig;
    };

    describe.each(KERNELS)('$title', ({ environmentId }) => {
        it.each(['installed', 'plugin', 'booted'] as const)('%s: each is listed and runs at its own object, and answers by its own declaration', async (arrival) => {
            const at = await started(environmentId, arrival);
            // The runs first: on a kernel with no environmentId a list read registers rows.
            expect(await runs(at, PAIRS)).toEqual(eachItsOwn(PAIRS));
            expect(await lists(at, PAIRS)).toEqual(bothListed(PAIRS));
            // The AI tool runs the one on the object it is asked for.
            for (const { name, actions } of PAIRS) for (const action of actions) {
                expect(ran(await bridgeOf(at, HOLDER).runAction(name, { objectName: action.on })), `${name} on ${action.on}`).toBe(action.on);
                const asMember = bridgeOf(at, MEMBER).runAction(name, { objectName: action.on });
                if (action.asks) await expect(asMember).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
                else expect(ran(await asMember)).toBe(action.on);
            }
        }, CASE_MS);

        it('a read by name answers one of them: the one on no object, else the one declared last', async () => {
            const at = await started(environmentId, 'booted');
            for (const { name, pkg, actions } of PAIRS) {
                const expected = actions.some(({ on }) => on === NONE) ? NONE : actions[1].on;
                for (const query of [{}, { package: pkg }]) {
                    const read = await http(at, 'GET', `/meta/action/${name}`, undefined, query);
                    expect([read.status, (read.data?.item ?? read.data)?.objectName ?? NONE], name).toEqual([200, expected]);
                }
                // The metadata service's own copies: both, and the same one by name.
                const metadata = at.kernel.getService<IMetadataService>('metadata');
                expect(objectsOf(await metadata.list('action'), name)).toEqual(actions.map(({ on }) => on).sort());
                expect((await metadata.get('action', name) as { objectName?: string } | undefined)?.objectName ?? NONE, name).toBe(expected);
            }
        }, CASE_MS);

        it('one activation row stands for the name, so the switch refuses an installed pair on two objects, and both keep running', async () => {
            const at = await started(environmentId, 'installed');
            for (const { name, actions } of PAIRS.filter((pair) => pair.actions.every(({ on }) => on !== NONE))) for (const { on } of actions) {
                const flipped = await http(at, 'POST', `/actions/_activation/${on}/${name}`, { enabled: false });
                expect([flipped.status, flipped.code], `${name} on ${on}`).toEqual([409, 'RESOURCE_CONFLICT']);
            }
            expect(await runs(at, PAIRS)).toEqual(eachItsOwn(PAIRS));
        }, CASE_MS);

        it('a restart after the install answers what the install answered', async () => {
            await (await started(environmentId, 'installed')).kernel.shutdown();
            rig = await boot(root, environmentId, 'installed', [one(), raw(), TWO_MANIFEST]);
            expect(await runs(rig, PAIRS)).toEqual(eachItsOwn(PAIRS));
            expect(await lists(rig, PAIRS)).toEqual(bothListed(PAIRS));
        }, CASE_MS);

        it('an upgrade that drops one leaves the other, and one that brings it back serves both', async () => {
            const at = await started(environmentId, 'installed');
            for (const kept of [0, 1]) {
                await install(at, [one(`1.${kept + 1}.0`, (i) => i === kept), raw(`1.${kept + 1}.0`, (i) => i === kept)]);
                const pairs = PAIRS.filter(({ actions }) => actions.every(({ on }) => on !== NONE));
                for (const { name, actions } of pairs) {
                    expect(await call(at, HOLDER, `${actions[kept].on}/${name}`), `${name}, the one kept`).toBe(actions[kept].on);
                    expect(await call(at, HOLDER, `${actions[1 - kept].on}/${name}`), `${name}, the one dropped`).toBe(ABSENT);
                }
                for (const { name, actions } of PAIRS) expect(objectsOf(at.engine.registry.listItems('action'), name), name).toEqual([actions[kept].on]);
            }
            await install(at, [one('2.0.0'), raw('2.0.0')]);
            expect(await runs(at, PAIRS)).toEqual(eachItsOwn(PAIRS));
            expect(await lists(at, PAIRS)).toEqual(bothListed(PAIRS));
        }, CASE_MS);

        it('a disabled package serves neither, and the enabled one both again', async () => {
            const at = await started(environmentId, 'installed');
            const pairs = PAIRS.filter(({ pkg }) => pkg === ONE);
            expect((await http(at, 'PATCH', `/packages/${ONE}/disable`)).status).toBe(200);
            for (const [route, answer] of Object.entries(await runs(at, pairs))) for (const each of answer as string[]) expect(each, route).toMatch(/^404 /);
            for (const { name } of pairs) expect(objectsOf((await at.protocol.getMetaItems({ type: 'action' })).items, name), name).toEqual([]);
            expect((await http(at, 'PATCH', `/packages/${ONE}/enable`)).status).toBe(200);
            expect(await runs(at, pairs)).toEqual(eachItsOwn(pairs));
        }, CASE_MS);

        it('of two packages that ship the name, an uninstall takes its own actions and leaves the other\'s', async () => {
            const at = await started(environmentId, 'installed');
            const said = async () => [await call(at, MEMBER, `base_x/${SHARED}`), await call(at, MEMBER, `${NONE}/${SHARED}`), await call(at, MEMBER, `base_y/${SHARED}`)];
            expect(await said()).toEqual(['base_x', NONE, 'two']);
            await uninstall(at, TWO);
            // ONE's action on no object answers a route no action is bound to.
            expect(await said()).toEqual(['base_x', NONE, NONE]);
            await install(at, [TWO_MANIFEST]);
            await uninstall(at, ONE);
            expect(await said()).toEqual([ABSENT, ABSENT, 'two']);
        }, CASE_MS);

        it.each(['installed', 'booted'] as const)('%s: a customization of one of them is of that one: it runs on its own object, and the other keeps running its own body', async (arrival) => {
            let at = await started(environmentId, arrival);
            expect((await http(at, 'POST', `/packages/${ONE}/ensure-customization`, {})).data).toMatchObject({ packageId: CUSTOM });
            // One side of every pair: over the shapes, the action declared first and the one declared last.
            for (const { name, pkg, actions: [first] } of PAIRS) {
                await at.protocol.saveMetaItem({ type: 'action', name, packageId: CUSTOM, item: { ...script(name, first, `custom_${first.on}`), overrides: { package: pkg, basedOn: '1.0.0' } } });
            }
            await at.ctx.trigger('metadata:reloaded', { changed: [] });
            const customized = PAIRS.map((pair) => ({ ...pair, says: [`custom_${pair.actions[0].on}`, pair.actions[1].on] }));
            const expected = Object.fromEntries(customized.flatMap(({ name, actions, says }) => actions.flatMap((action, i) => ([['member', MEMBER], ['holder', HOLDER]] as const).map(([who, caller]) => {
                const answer = action.asks && caller === MEMBER ? REFUSED : says[i];
                return [`${name} on ${action.on}, ${who}`, [answer, answer]];
            }))));
            const listed = bothListed(PAIRS);
            expect(await runs(at, PAIRS)).toEqual(expected);
            expect(servedLists(await lists(at, PAIRS))).toEqual(servedLists(listed));
            await at.kernel.shutdown();
            at = rig = await boot(root, environmentId, arrival, [one(), raw(), TWO_MANIFEST]);
            // This rig installs after the boot has read the stored rows; read them again, as any metadata change does.
            await at.protocol.loadMetaFromDb();
            await at.ctx.trigger('metadata:reloaded', { changed: [] });
            expect(await runs(at, PAIRS)).toEqual(expected);
            expect(servedLists(await lists(at, PAIRS))).toEqual(servedLists(listed));
        }, CASE_MS);

        it('an action on an object whose package was uninstalled is found on its own route, and answers by its own declaration', async () => {
            const at = await started(environmentId, 'installed');
            await install(at, [GONE_MANIFEST, LEFT_MANIFEST]);
            expect(await runs(at, LEFT_PAIRS)).toEqual(eachItsOwn(LEFT_PAIRS));
            await uninstall(at, GONE);
            expect(at.engine.getSchema('gone_x')).toBeUndefined();
            expect(await runs(at, LEFT_PAIRS)).toEqual(eachItsOwn(LEFT_PAIRS));
            expect(await declared(at, NO_PROTOCOL)).toEqual(declaredOnItsOwn);
        }, CASE_MS);

        // An action of the name that belongs to no package, on a third object.
        it.each(['before', 'after'] as const)('beside an action of the name that no package owns, registered %s the package, each runs at its own object', async (when) => {
            const at = await started(environmentId, 'installed');
            const packageless = () => LEFT_PAIRS.forEach(({ name }) => {
                at.engine.registry.registerItem('action', script(name, { on: 'base_y', asks: false }), 'name');
                at.engine.registerAction('base_y', name, async () => ({ ran: 'packageless' }));
            });
            if (when === 'before') packageless();
            await install(at, [GONE_MANIFEST, LEFT_MANIFEST]);
            if (when === 'after') packageless();
            const own = async () => {
                expect(await runs(at, LEFT_PAIRS)).toEqual(eachItsOwn(LEFT_PAIRS));
                for (const { name } of LEFT_PAIRS) expect(await call(at, MEMBER, `base_y/${name}`), name).toBe('packageless');
                expect(await declared(at)).toEqual(declaredOnItsOwn);
                expect(await declared(at, CALLED_BY_LEFT)).toEqual(declaredOnItsOwn);
            };
            await own();
            await uninstall(at, GONE);
            await own();
        }, CASE_MS);

        it('beside a second package that ships the name on another object, enabled or disabled, each runs at its own object', async () => {
            const at = await started(environmentId, 'installed');
            await install(at, [GONE_MANIFEST, SIDE_MANIFEST, LEFT_MANIFEST]);
            const own = async () => {
                expect(await runs(at, LEFT_PAIRS)).toEqual(eachItsOwn(LEFT_PAIRS));
                expect(await declared(at)).toEqual(declaredOnItsOwn);
                expect(await declared(at, CALLED_BY_LEFT)).toEqual(declaredOnItsOwn);
                expect(await declared(at, NO_PROTOCOL)).toEqual(declaredOnItsOwn);
            };
            const sides = async () => { for (const { name } of LEFT_PAIRS) expect(await call(at, MEMBER, `side_a/${name}`), name).toBe('side'); };
            await own();
            await sides();
            await uninstall(at, GONE);
            await own();
            await sides();
            expect((await http(at, 'PATCH', `/packages/${SIDE}/disable`)).status).toBe(200);
            await own();
        }, CASE_MS);

        it('with the package itself disabled, a call to a host with the protocol answers 404, and a host with no protocol reads no declaration on either route', async () => {
            const at = await started(environmentId, 'installed');
            await install(at, [GONE_MANIFEST, LEFT_MANIFEST]);
            for (const objects of ['there', 'gone']) {
                if (objects === 'gone') await uninstall(at, GONE);
                expect((await http(at, 'PATCH', `/packages/${LEFT}/disable`)).status).toBe(200);
                expect(await declared(at, NO_PROTOCOL), objects).toEqual(declaredNowhere);
                for (const { name, actions } of LEFT_PAIRS) for (const { on } of actions) expect(await call(at, HOLDER, `${on}/${name}`), `${name} on ${on}`).toMatch(/^404 /);
                expect((await http(at, 'PATCH', `/packages/${LEFT}/enable`)).status).toBe(200);
                expect(await runs(at, LEFT_PAIRS), objects).toEqual(eachItsOwn(LEFT_PAIRS));
                expect(await declared(at, NO_PROTOCOL), objects).toEqual(declaredOnItsOwn);
            }
        }, CASE_MS);

        it('with the package itself disabled, a host with no protocol reads a second package\'s action on the object that one ships it on, and none on the other route', async () => {
            const at = await started(environmentId, 'installed');
            await install(at, [GONE_MANIFEST, LEFT_MANIFEST, SAME_MANIFEST]);
            expect((await http(at, 'PATCH', `/packages/${LEFT}/disable`)).status).toBe(200);
            for (const { name, actions } of LEFT_PAIRS) {
                const shared = actions.find(({ on }) => on !== NONE)!.on;
                for (const { on } of actions) {
                    const { action } = await declarationOf(at, NO_PROTOCOL, on, name);
                    expect(action?._packageId, `${name} on ${on}`).toBe(on === shared ? SAME : undefined);
                }
            }
        }, CASE_MS);

        it('with the package itself disabled, a host with no protocol reads no declaration from a customization of either, and each its own once the package is enabled', async () => {
            const at = await started(environmentId, 'installed');
            await install(at, [GONE_MANIFEST, LEFT_MANIFEST]);
            expect((await http(at, 'POST', `/packages/${LEFT}/ensure-customization`, {})).data).toMatchObject({ packageId: CUSTOM });
            const flip = async (verb: 'disable' | 'enable') => expect((await http(at, 'PATCH', `/packages/${LEFT}/${verb}`)).status).toBe(200);
            for (const side of [0, 1]) {
                for (const { name, actions } of LEFT_PAIRS) {
                    await at.protocol.saveMetaItem({ type: 'action', name, packageId: CUSTOM, item: { ...script(name, actions[side], `custom_${side}`), overrides: { package: LEFT, basedOn: '1.0.0' } } });
                }
                await at.ctx.trigger('metadata:reloaded', { changed: [] });
                await flip('disable');
                expect(await declared(at, NO_PROTOCOL), `side ${side}`).toEqual(declaredNowhere);
                await at.protocol.loadMetaFromDb();
                await at.ctx.trigger('metadata:reloaded', { changed: [] });
                expect(await declared(at, NO_PROTOCOL), `side ${side}, read again`).toEqual(declaredNowhere);
                await flip('enable');
                expect(await declared(at, NO_PROTOCOL), `side ${side}`).toEqual(declaredOnItsOwn);
            }
        }, CASE_MS);

        it('with the package itself disabled, a stored body that names no package declares neither route on a host with no protocol', async () => {
            const at = await started(environmentId, 'installed');
            await install(at, [GONE_MANIFEST, LEFT_MANIFEST, SIDE_MANIFEST]);
            const environment = LEFT_PAIRS[0].name;
            const own = async (on: string, asked: Asked, name: string) => (await declarationOf(at, asked, on, name)).action?.label;
            for (const id of [LEFT, SIDE]) expect((await http(at, 'PATCH', `/packages/${id}/disable`)).status).toBe(200);
            for (const { name, actions } of LEFT_PAIRS) for (const stored of actions) for (const asked of storedAnswers(script(name, stored))) {
                for (const { on } of actions) expect(await own(on, asked, name), `${name}: ${stored.on} stored, ${on} asked`).toBeUndefined();
            }
            // The environment's own action, on an object of neither: no declaration where the metadata
            // service alone holds it, and read as before where the registry holds it.
            const ofEnvironment = script(environment, { on: 'base_y', asks: false });
            for (const asked of storedAnswers(ofEnvironment)) expect(await own('base_y', asked, environment)).toBeUndefined();
            at.engine.registry.registerItem('action', ofEnvironment, 'name');
            for (const asked of storedAnswers(ofEnvironment)) {
                expect(await own('base_y', asked, environment)).toBe(ofEnvironment.label);
                for (const { on } of LEFT_PAIRS[0].actions) expect(await own(on, asked, environment), on).toBeUndefined();
            }
            at.engine.registry.unregisterItem('action', environment);
            // Enabled again, each route reads its own, whatever is stored, and the environment's own action too.
            expect((await http(at, 'PATCH', `/packages/${LEFT}/enable`)).status).toBe(200);
            for (const asked of storedAnswers(ofEnvironment)) expect(await own('base_y', asked, environment)).toBe(ofEnvironment.label);
            for (const { name, actions } of LEFT_PAIRS) for (const asked of storedAnswers(script(name, { on: NONE, asks: false }, 'stored'))) {
                for (const { on } of actions) expect(await own(on, asked, name), `${name} on ${on}`).toBe(`${name} on ${on}`);
            }
        }, CASE_MS);

        it('beside a disabled package that ships one action of the name, a stored body is read as before on a host with no protocol', async () => {
            const at = await started(environmentId, 'installed');
            await install(at, [SIDE_MANIFEST]);
            expect((await http(at, 'PATCH', `/packages/${SIDE}/disable`)).status).toBe(200);
            const { name } = LEFT_PAIRS[0];
            const stored = script(name, { on: 'base_x', asks: false });
            for (const asked of storedAnswers(stored)) {
                expect((await declarationOf(at, asked, 'base_x', name)).action?.label).toBe(stored.label);
                expect((await declarationOf(at, asked, 'side_a', name)).action?._packageId).toBe(SIDE);
            }
        }, CASE_MS);

        it('beside a second package that ships the name on the same object, that object refuses while both are enabled, and each runs once the second is disabled', async () => {
            const at = await started(environmentId, 'installed');
            await install(at, [GONE_MANIFEST, LEFT_MANIFEST, SAME_MANIFEST]);
            const shared = ({ actions }: Pair) => actions.find(({ on }) => on !== NONE)!.on;
            for (const pair of LEFT_PAIRS) for (const action of pair.actions) for (const caller of [MEMBER, HOLDER]) {
                expect(await call(at, caller, `${action.on}/${pair.name}`), `${pair.name} on ${action.on}`).toBe(action.on === shared(pair) ? '409 RESOURCE_CONFLICT' : answerOf(action, caller));
            }
            expect((await http(at, 'PATCH', `/packages/${SAME}/disable`)).status).toBe(200);
            for (const objects of ['there', 'gone']) {
                if (objects === 'gone') await uninstall(at, GONE);
                expect(await runs(at, LEFT_PAIRS), objects).toEqual(eachItsOwn(LEFT_PAIRS));
                expect(await declared(at), objects).toEqual(declaredOnItsOwn);
                expect(await declared(at, CALLED_BY_LEFT), objects).toEqual(declaredOnItsOwn);
                expect(await declared(at, NO_PROTOCOL), objects).toEqual(declaredOnItsOwn);
            }
        }, CASE_MS);

        it('a pair the stack lists in no package\'s body is served as a package\'s is', async () => {
            const at = rig = await boot(root, environmentId, 'booted', [], TOP_PAIRS);
            const served = async () => {
                expect(await runs(at, TOP_PAIRS)).toEqual(eachItsOwn(TOP_PAIRS));
                expect(await declared(at, {}, TOP_PAIRS)).toEqual(ownDeclarations(TOP_PAIRS));
                expect(await declared(at, NO_PROTOCOL, TOP_PAIRS)).toEqual(ownDeclarations(TOP_PAIRS));
                for (const { name, actions } of TOP_PAIRS) {
                    expect(objectsOf(at.engine.registry.listItems('action'), name), name).toEqual(actions.map(({ on }) => on).sort());
                    for (const { on } of actions) if (on !== NONE) expect(objectsOf((at.engine.getSchema(on) as any)?.actions, name), `${name} on ${on}`).toEqual([on]);
                }
            };
            await served();
            await at.protocol.loadMetaFromDb();
            await at.ctx.trigger('metadata:reloaded', { changed: [] });
            await served();
        }, CASE_MS);
    });
});

// [ADR-0146 D2/D9] A declared customization replaces its base's action whole.
// `defineStack` copies an action bound to an object of its own stack into the
// object, so three shapes are held here: the copied one, one on no object, and
// one a plain manifest binds without copying it. An app is customized in its
// own pair, a module in the pair of the app it belongs to.
describe('[ADR-0146 D9] a declared customization is the action in force wherever its base stood', () => {
    const APP = 'com.qa.shop', KIT = 'com.qa.kit', PLAIN = 'com.qa.plain', LATER = 'qa_later';
    const SECOND_HOLDER = { ...HOLDER, userId: 'u_both', systemPermissions: [...HOLDER.systemPermissions, LATER] };
    const BOUND = [
        { pkg: APP, pair: `${APP}.custom`, ns: 'shop', name: 'shop_bound', on: 'shop_x' },
        { pkg: APP, pair: `${APP}.custom`, ns: 'shop', name: 'shop_none', on: NONE },
        { pkg: KIT, pair: CUSTOM, ns: 'kit', name: 'kit_bound', on: 'kit_x' },
        { pkg: KIT, pair: CUSTOM, ns: 'kit', name: 'kit_none', on: NONE },
        { pkg: PLAIN, pair: CUSTOM, ns: 'plain', name: 'plain_bound', on: 'plain_x' },
    ] as const;
    type Bound = typeof BOUND[number];
    const stacked = (id: string, ns: string, type: 'app' | 'module', version: string, gates: Record<string, unknown>): any => {
        const { manifest, ...rest } = JSON.parse(JSON.stringify(defineStack({
            manifest: { id, name: ns, namespace: ns, version, type, ...(type === 'module' ? { dependencies: { [HOST]: '*' } } : {}) },
            objects: [objectOf(`${ns}_x`)],
            actions: [`${ns}_x`, NONE].map((on) => ({ ...script(on === NONE ? `${ns}_none` : `${ns}_bound`, { on, asks: false }, 'shipped'), ...gates })),
        } as any)));
        return { ...manifest, ...rest };
    };
    const packages = (version = '1.0.0', gates: Record<string, unknown> = {}): any[] => [
        stacked(APP, 'shop', 'app', version, gates), stacked(KIT, 'kit', 'module', version, gates),
        { id: PLAIN, name: 'plain', namespace: 'plain', version, type: 'module', dependencies: { [HOST]: '*' }, objects: [objectOf('plain_x')], actions: [{ ...script('plain_bound', { on: 'plain_x', asks: false }, 'shipped'), ...gates }] },
    ];

    const priorHome = process.env.OS_HOME;
    let root: string;
    let rig: Rig | undefined;
    beforeEach(() => {
        root = mkdtempSync(join(tmpdir(), 'os-in-force-'));
        process.env.OS_HOME = join(root, 'home');
    });
    afterEach(async () => {
        await rig?.kernel.shutdown();
        rig = undefined;
        if (priorHome === undefined) delete process.env.OS_HOME; else process.env.OS_HOME = priorHome;
        rmSync(root, { recursive: true, force: true });
    });
    const customize = async (at: Rig, { pkg, pair, name, on }: Bound, asks = true, says = 'custom') => at.protocol.saveMetaItem({
        type: 'action', name, packageId: pair, item: { ...script(name, { on, asks }, says), label: says, overrides: { package: pkg, basedOn: '1.0.0' } },
    });
    const ensurePairs = async (at: Rig) => { for (const id of [HOST, APP]) await http(at, 'POST', `/packages/${id}/ensure-customization`, {}); };
    const customized = async (environmentId: string | undefined, arrival: Arrival): Promise<Rig> => {
        rig = await boot(root, environmentId, arrival, arrival === 'installed' ? [] : packages());
        if (arrival === 'installed') await install(rig, packages());
        await ensurePairs(rig);
        for (const each of BOUND) await customize(rig, each);
        return rig;
    };
    const restarted = async (environmentId: string | undefined, arrival: Arrival, modules = packages()): Promise<Rig> => {
        await rig!.kernel.shutdown();
        return (rig = await boot(root, environmentId, arrival, modules));
    };
    /** What every door that runs `each` answers `caller`: the route by its bare and package address, and the AI tool by name, by object and by package. */
    const doors = async (at: Rig, { name, on, ns }: Bound, caller: object) => {
        const tool = (options: object) => bridgeOf(at, caller).runAction(name, options).then(ran, (err: any) => `${err.status} ${err.code}`);
        return [
            await call(at, caller, `${on}/${name}`), await call(at, caller, `${ns}/${on}/${name}`),
            await tool({}), await tool({ objectName: on }), await tool({ namespace: ns, objectName: on }),
        ];
    };
    /** What each read answers for `each`: its label and what it asks for. */
    const reads = async (at: Rig, { name, on }: Bound) => {
        const shown = (action: any) => (action ? [action.label, action.requiredPermissions ?? []] : 'none');
        const on1 = (object: any) => shown((object?.actions ?? []).find((action: any) => action.name === name));
        const listed = (await at.protocol.getMetaItems({ type: 'action' })).items.filter((action: any) => action.name === name);
        const byName = await http(at, 'GET', `/meta/action/${name}`);
        return {
            list: listed.map(shown), item: shown(byName.data?.item ?? byName.data),
            ...(on === NONE ? {} : {
                objects: on1((await at.protocol.getMetaItems({ type: 'object' })).items.find((object: any) => object.name === on)),
                object: on1((await at.protocol.getMetaItem({ type: 'object', name: on }))?.item),
                schema: on1(at.engine.getSchema(on)),
            }),
        };
    };
    const everyRead = ({ on }: Bound, shown: unknown) => ({ list: [shown], item: shown, ...(on === NONE ? {} : { objects: shown, object: shown, schema: shown }) });
    const five = (answer: string) => Array.from({ length: 5 }, () => answer);
    /** The runs before the reads: on a kernel with no environmentId a list read registers rows. */
    const expectInForce = async (at: Rig, state: string, asks = [ASKED], says = 'custom') => {
        for (const each of BOUND) {
            expect(await doors(at, each, MEMBER), `${state}, ${each.name}, member`).toEqual(five(asks.length > 0 ? REFUSED : says));
            expect(await doors(at, each, HOLDER), `${state}, ${each.name}, holder`).toEqual(five(says));
        }
        for (const each of BOUND) expect(await reads(at, each), `${state}, ${each.name}`).toEqual(everyRead(each, [says === 'shipped' ? `${each.name} on ${each.on}` : says, asks]));
    };

    describe.each(KERNELS)('$title', ({ environmentId }) => {
        it.each(['installed', 'booted'] as const)('%s: every door runs it and answers by its declaration, and every read shows it, after the save, a reload and a restart', async (arrival) => {
            const at = await customized(environmentId, arrival);
            await expectInForce(at, 'saved');
            await at.ctx.trigger('metadata:reloaded', { changed: [] });
            await expectInForce(at, 'reloaded');
            const again = await restarted(environmentId, arrival);
            await expectInForce(again, 'restarted');
            // The AI tool lists it to whom it would run it for.
            const listedTo = async (caller: object) => (await bridgeOf(again, caller).listActions()).map(({ name }: { name: string }) => name).filter((name: string) => BOUND.some((each) => each.name === name)).sort();
            expect(await listedTo(MEMBER)).toEqual([]);
            expect(await listedTo(HOLDER)).toEqual(BOUND.map(({ name }) => name).sort());
            // What the package ships stays what it shipped, in its export too.
            const asShipped = ({ name, on }: Bound, actions: any[] | undefined) => expect((actions ?? []).filter((action: any) => action.name === name)
                .map((action: any) => [action.label, action.requiredPermissions]), name).toEqual([[`${name} on ${on}`, undefined]]);
            for (const each of BOUND.filter(({ on }) => on !== NONE)) {
                asShipped(each, (again.engine.registry.getArtifactItem('object', each.on) as any).actions);
                const answer = await http(again, 'GET', `/packages/${each.pkg}/export`);
                asShipped(each, (answer.data?.manifest ?? answer.data)?.objects?.find((object: any) => object.name === each.on)?.actions);
            }
        }, CASE_MS);

        it('on a restarted server a later save is what is in force, and once it is deleted the shipped action is again', async () => {
            await customized(environmentId, 'installed');
            const at = await restarted(environmentId, 'installed');
            await ensurePairs(at);
            for (const each of BOUND) await customize(at, each, false, 'edited');
            await at.ctx.trigger('metadata:reloaded', { changed: [] });
            await expectInForce(at, 'edited', [], 'edited');
            for (const { name, pair } of BOUND) await at.protocol.deleteMetaItem({ type: 'action', name, packageId: pair });
            await at.ctx.trigger('metadata:reloaded', { changed: [] });
            await expectInForce(at, 'deleted', [], 'shipped');
        }, CASE_MS);

        it('a permission its base asks for from a later version on is still asked for on the object, after a restart too', async () => {
            const later = packages('2.0.0', { requiredPermissions: [LATER] });
            const expectBothAsked = async (at: Rig, state: string) => {
                for (const each of BOUND.filter(({ on }) => on !== NONE)) {
                    expect(await doors(at, each, MEMBER), `${state}, ${each.name}`).toEqual(five(REFUSED));
                    expect(await doors(at, each, HOLDER), `${state}, ${each.name}`).toEqual(five(REFUSED));
                    expect(await doors(at, each, SECOND_HOLDER), `${state}, ${each.name}`).toEqual(five('custom'));
                    expect((await reads(at, each)).schema, `${state}, ${each.name}`).toEqual(['custom', [ASKED, LATER]]);
                }
            };
            const at = await customized(environmentId, 'installed');
            await install(at, later);
            await expectBothAsked(at, 'installed');
            await expectBothAsked(await restarted(environmentId, 'installed', later), 'restarted');
        }, CASE_MS);

        // [ADR-0109 A9 G-a, ADR-0151 D3 rule 3] What an AI service account's start of a flow by name is judged by.
        it('the confirmation a package\'s action declares stays with the flow it starts, in every state of its customization, after a restart too, and goes with its package', async () => {
            const FLOW = 'shipped_flow', NEIGHBOUR = { id: SIDE, name: 'side', namespace: 'side', version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' }, flows: [{ name: 'side_flow', label: 'Side', type: 'autolaunched', nodes: [], edges: [] }] };
            const shipped: any[] = [NEIGHBOUR, ...packages('2.0.0', { type: 'flow', target: FLOW, body: undefined, ai: { exposed: true, description: 'Starts the shipped flow, for this test of its confirmation.', requiresConfirmation: true } })];
            // Written inside the app's own object alone: no item of its own, and no name of the object on it.
            const inline = { name: 'shop_inline', label: 'Inline', type: 'flow', target: FLOW, ai: { exposed: true, description: 'Starts the shipped flow from inside the object, for this test.', requiresConfirmation: true } };
            shipped.find(({ id }) => id === APP).objects[0].actions.push(inline);
            const onObjects = BOUND.filter(({ on }) => on !== NONE);
            const expectGated = async (at: Rig, state: string, by: readonly Bound[] = onObjects) => {
                const rows = await at.dispatcher.flowStartActionDeclarations({ request: {}, environmentId: 'env_local', executionContext: MEMBER } as any);
                for (const each of onObjects) {
                    const own = rows.filter(({ action, objectName }) => (action as any).name === each.name && objectName === each.on);
                    expect(confirmationGatedStarterOf(own, FLOW) !== undefined, `${state}, ${each.name}`).toBe(by.includes(each));
                }
                expect(rows.some(({ action }) => (action as any).name === inline.name), `${state}, ${inline.name}`).toBe(by.some(({ pkg }) => pkg === APP));
            };
            const served = async (at: Rig) => (await at.protocol.getMetaItems({ type: 'action' })).items.map(({ name }: { name: string }) => name).filter((name: string) => onObjects.some((each) => each.name === name)).sort();
            const at = await customized(environmentId, 'installed');
            await install(at, [NEIGHBOUR]);
            for (const { pkg, pair, name, on } of onObjects) await at.protocol.saveMetaItem({
                type: 'action', name, packageId: pair,
                item: { name, label: name, objectName: on, type: 'flow', target: 'side_flow', overrides: { package: pkg, basedOn: '1.0.0' } },
            });
            await install(at, shipped);
            for (const state of ['installed', 'restarted']) {
                const now = state === 'installed' ? at : await restarted(environmentId, 'installed', shipped);
                await expectGated(now, state);
                now.engine.registry.disablePackage(SIDE);
                expect(await served(now), `${state}, withheld`).toEqual([]);
                await expectGated(now, `${state}, withheld`);
                now.engine.registry.enablePackage(SIDE);
                expect(await served(now), `${state}, served again`).toEqual(onObjects.map(({ name }) => name).sort());
                // CONTROL: a disabled package ships nothing here.
                now.engine.registry.disablePackage(APP);
                await expectGated(now, `${state}, without the app`, onObjects.filter(({ pkg }) => pkg !== APP));
                now.engine.registry.enablePackage(APP);
            }
        }, CASE_MS);
    });
});
