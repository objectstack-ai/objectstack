// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43414, #43524] `POST /actions/_activation/:object/:action` stores one ledger
 * row per action NAME (ADR-0126 §4), so it refuses to switch a name that would
 * stop an action the caller did not name.
 *
 *  - #43414: a declaration the server SERVES counts when it has another owner
 *    than the action being switched. Before, an installed package's action bound
 *    to another package's object, or to no object, was not seen: the switch
 *    answered 200 and stopped both actions.
 *  - Every other answer is the one main gave: the metadata service's count,
 *    whoever owns what it holds. `selfHosted` and `embedded` differ below only
 *    where that count does, because on a kernel with an `environmentId` the
 *    service holds no copy of an object a plugin registered during the boot.
 *  - #43524: a name whose stored row is OFF can always be switched ON, and the
 *    row keeps the package it names.
 *
 * ## The composition
 *
 * A real `ObjectKernel` (`MetadataPlugin` over a compiled artifact,
 * `ObjectQLPlugin`, `AppPlugin`, the real identity objects), the real protocol,
 * ledger table and `HttpDispatcher`. The install is the steps the install-local
 * door takes on a running server (that door lives in
 * `@objectstack/cloud-connection`, which depends on this package):
 * `manifest.register` with `source: 'marketplace'`, `bindAppArtifactHandlers`,
 * `metadata:reloaded`. One boot carries every shape, each under a name of its
 * own, because the ledger is keyed by name.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { MetadataPlugin } from '@objectstack/metadata';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMetadataActivation } from '@objectstack/platform-objects/system';
import { createIdentityObjectsPlugin } from '@objectstack/plugin-auth';
import { resolveThrownHttpError } from '@objectstack/types';
import { AppPlugin } from './app-plugin.js';
import { bindAppArtifactHandlers } from './app-artifact-handlers.js';
import { HttpDispatcher } from './http-dispatcher.js';
import { loadArtifactBundle } from './load-artifact-bundle.js';

const ADMIN = { userId: 'u_admin', tenantId: 'org_qa', isSystem: false, positions: [], permissions: [], systemPermissions: ['manage_metadata', 'studio.access', 'setup.access'] };
const LEDGER = 'sys_metadata_activation';
const SYS = { isSystem: true, positions: [], permissions: [] };

const HOST = 'com.qa.host';
const PAIR = 'com.qa.host.custom';
const ALPHA = 'com.qa.alpha'; // in the booted app
const GAMMA = 'com.qa.gamma'; // in the booted app
const DELTA = 'com.qa.delta'; // registered by a plugin during the boot
const BETA = 'com.qa.beta'; // installed on the running server
const ORDER = 'alpha_order';
const NOTE = 'alpha_note';
/** An action bound to no object: the route segment, and the word a refusal names. */
const NONE = 'global';

const script = (name: string, objectName: string, label = `${name} on ${objectName}`) => ({
    name, label, type: 'script', ...(objectName === NONE ? {} : { objectName }),
    body: { language: 'js', source: `return { ran: true };`, capabilities: [] },
});
const objectOf = (name: string, inside: string[] = []) => ({
    name, label: name, fields: { name: { name: 'name', type: 'text', label: 'Name' } },
    ...(inside.length > 0 ? { actions: inside.map((a) => script(a, name)) } : {}),
});
const HOST_MANIFEST = { id: HOST, name: 'host', namespace: 'host', version: '1.0.0', type: 'app' };
/** A module of the booted app: the one kind of read-only package the disable door admits (#28117). */
const pack = (id: string, objects: unknown[], actions: unknown[]) => ({
    manifest: { id, name: id.split('.').pop(), namespace: id.split('.').pop(), version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' }, objects, actions },
});

/** Another package's `shared_*` action, by how that package arrives and what it binds the action to. */
const BINDINGS = { own: (object: string) => object, other: () => NOTE, none: () => NONE } as const;
const sharedBy = (who: string, object: string) => (Object.keys(BINDINGS) as Array<keyof typeof BINDINGS>)
    .map((b) => script(`${who}_${b}`, BINDINGS[b](object)));
const alphaNames = ['booted', 'plugin', 'installed', 'late'].flatMap((who) => ['own', 'other', 'none'].map((b) => `${who}_${b}`));

const alpha = () => pack(ALPHA,
    [objectOf(ORDER, ['two_own_booted', 'hosted']), objectOf(NOTE, ['two_own_booted'])],
    [...[...alphaNames, 'late_same', 'armed', 'solo', 'customized', 'launching'].map((n) => script(n, ORDER)), script('late_same_none', NONE)]);
const gamma = () => pack(GAMMA, [objectOf('gamma_x')], [
    ...sharedBy('booted', 'gamma_x'),
    // Withheld from the listings once BETA is disabled: it reads one of BETA's objects.
    { ...script('launching', 'gamma_x'), params: [{ name: 'p', label: 'P', objectOverride: 'beta_invoice', field: 'name' }] },
]);
const delta = () => pack(DELTA,
    [objectOf('delta_x', ['two_own_plugin', 'customized_two']), objectOf('delta_y', ['two_own_plugin'])],
    [...sharedBy('plugin', 'delta_x'), script('customized_two', 'delta_y')]);
const beta = () => pack(BETA, [objectOf('beta_invoice', ['env_other', 'env_none', 'env_package'])], [
    ...sharedBy('installed', 'beta_invoice'), ...sharedBy('late', 'beta_invoice'),
    script('late_same', ORDER), script('late_same_none', NONE), script('armed', NOTE), script('env_sealed', 'beta_invoice'),
    // The platform declares this name on two of its own objects.
    script('enable_two_factor', 'beta_invoice'),
]);

/** The `manifest` slot as this file calls it: the package body, and where it came from. */
type ManifestService = { register(manifest: unknown, options?: { source?: 'code' | 'marketplace' }): void | Promise<void> };
interface Rig { kernel: ObjectKernel; engine: ObjectQL; dispatcher: HttpDispatcher; ctx: PluginContext; root: string }

const bindHandlers = (rig: Pick<Rig, 'engine' | 'ctx'>, manifest: any) => bindAppArtifactHandlers(rig.engine, manifest, {
    appId: manifest.id, logger: rig.ctx.logger, source: 'MarketplaceInstallLocal', withholdHooksWithoutBody: true, getService: (n) => rig.ctx.getService<unknown>(n),
});

async function boot(environmentId?: string): Promise<Rig> {
    const root = mkdtempSync(join(tmpdir(), 'os-43414-'));
    const engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as any, true);
    const artifact = join(root, 'objectstack.json');
    writeFileSync(artifact, JSON.stringify({
        manifest: HOST_MANIFEST, objects: [], views: [], apps: [], flows: [], requires: [],
        packages: [{ manifest: HOST_MANIFEST }, alpha(), gamma()],
    }));
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    await kernel.use(new MetadataPlugin({ watch: false, artifactWatch: false, artifactSource: { mode: 'local-file', path: artifact }, rootDir: root, ...(environmentId ? { environmentId } : {}) } as any));
    await kernel.use(new ObjectQLPlugin({ ql: engine, ...(environmentId ? { environmentId, hydrateMetadataFromDb: true, bridgeLateManifests: true } : {}) } as any));
    await kernel.use(createIdentityObjectsPlugin() as any);
    let ctx: PluginContext | undefined;
    await kernel.use({
        name: 'qa.plugin-packages',
        dependencies: ['com.objectstack.engine.objectql'],
        init: async (pluginCtx: PluginContext) => {
            ctx = pluginCtx;
            const manifests = pluginCtx.getService<ManifestService>('manifest');
            await manifests.register({ id: 'com.qa.ledger', name: 'ledger', version: '1.0.0', type: 'plugin', scope: 'system', objects: [SysMetadataActivation] });
            await manifests.register(delta().manifest);
        },
    } as Plugin);
    await kernel.use(new AppPlugin(await loadArtifactBundle(artifact, { tag: '[#43414 rig]', unwrapEnvelope: true }), undefined, { skipSeedData: true, securityMetadataRegistrar: 'artifact-door' }));
    await kernel.bootstrap();
    await engine.syncSchemas();
    await ctx!.trigger('metadata:reloaded', { changed: [] });
    bindHandlers({ engine, ctx: ctx! }, delta().manifest);
    const dispatcher = new HttpDispatcher(kernel as any, undefined, { enforceProjectMembership: false });
    actAs({ dispatcher }, ADMIN);
    return { kernel, engine, dispatcher, ctx: ctx!, root };
}
const actAs = (rig: Pick<Rig, 'dispatcher'>, caller: typeof ADMIN) => {
    (rig.dispatcher as any).timedResolveExecutionContext = async () => ({ ...caller });
};

/** The steps install-local takes on a running server: register through `manifest`, bind the handlers, announce. */
async function install(rig: Rig, { manifest }: { manifest: any }) {
    await rig.ctx.getService<ManifestService>('manifest').register(manifest, { source: 'marketplace' });
    bindHandlers(rig, manifest);
    await rig.engine.syncSchemas();
    await rig.ctx.trigger('metadata:reloaded', { changed: [`app/${manifest.id}`] });
}

/** One request through the dispatcher's routes, answered as the wire answers it. */
async function http(rig: Rig, method: string, path: string, body?: unknown) {
    try {
        const request = new Request(`http://localhost/api/v1${path}`, { method });
        const out: any = await rig.dispatcher.dispatch(method, path, body, {}, { request } as any, '/api/v1');
        const answer = out.response?.body;
        return { status: out.response?.status as number, code: answer?.error?.code as string | undefined, message: answer?.error?.message as string | undefined, data: answer?.data };
    } catch (e) {
        const thrown = resolveThrownHttpError(e);
        return { status: thrown.status, code: thrown.code, message: String((e as Error).message), data: undefined };
    }
}
const save = async (rig: Rig, request: Record<string, unknown>) => (rig.kernel.getService('protocol') as any).saveMetaItem(request);
const served = async (rig: Rig, type: 'object' | 'action', name: string) =>
    ((await (rig.kernel.getService('protocol') as any).getMetaItems({ type })).items as any[]).find((i) => i.name === name);
/** The name's ledger rows, as `[package, active]`. */
const rows = async (rig: Rig, name: string) => (await rig.engine.find(LEDGER, { where: { metadata_type: 'action', name }, context: SYS }))
    .map((r) => [r.package_id, !!r.active]);

const OK = { status: 200, code: undefined };
const OFF = { status: 409, code: 'ACTION_DISABLED' };
const CONFLICT = { status: 409, code: 'RESOURCE_CONFLICT' };
const seen = ({ status, code }: { status: number; code?: string }) => ({ status, code });
const run = async (rig: Rig, object: string, name: string) => seen(await http(rig, 'POST', `/actions/${object}/${name}`, {}));
const flip = (rig: Rig, object: string, name: string, enabled: boolean) => http(rig, 'POST', `/actions/_activation/${object}/${name}`, { enabled });
/** Refused from each object, in both directions, naming each of `named`; nothing written. */
async function expectRefused(rig: Rig, name: string, objects: readonly string[], named = objects) {
    const before = await rows(rig, name);
    for (const from of objects) for (const enabled of [false, true]) {
        const answer = await flip(rig, from, name, enabled);
        expect(seen(answer), `${name} via ${from}: ${answer.message}`).toEqual(CONFLICT);
        for (const object of named) expect(answer.message).toContain(`'${object}'`);
    }
    expect(await rows(rig, name)).toEqual(before);
}
/** Off, then on, 200 both; one row naming `packageId`, updated in place. */
async function expectSwitched(rig: Rig, name: string, via: string, packageId: string) {
    const off = await flip(rig, via, name, false);
    expect(seen(off), `${name} via ${via}: ${off.message}`).toEqual(OK);
    expect(await rows(rig, name)).toEqual([[packageId, false]]);
    expect(seen(await flip(rig, via, name, true))).toEqual(OK);
    expect(await rows(rig, name)).toEqual([[packageId, true]]);
}

const LATE = [['late_own', 'beta_invoice'], ['late_other', NOTE], ['late_none', NONE], ['late_same', ORDER], ['late_same_none', NONE]] as const;
const KERNELS = [
    { kind: 'selfHosted', environmentId: 'env_local', title: 'a self-hosted kernel (an environmentId)' },
    { kind: 'embedded', environmentId: undefined, title: 'a kernel with no environmentId' },
] as const;

describe('[#43414] the action switch and a name several declarations share', () => {
    const priorHome = process.env.OS_HOME;
    afterEach(() => { vi.restoreAllMocks(); });

    describe.each(KERNELS)('$title', ({ kind, environmentId }) => {
        const selfHosted = kind === 'selfHosted';
        let rig: Rig;
        let home: string;
        beforeAll(async () => {
            // The disable door records its choice under OS_HOME: one per kernel, never this machine's.
            home = process.env.OS_HOME = mkdtempSync(join(tmpdir(), 'os-43414-home-'));
            rig = await boot(environmentId);
            // Switched while one package holds the name; BETA brings the second declaration afterwards.
            for (const [name] of LATE) expect(seen(await flip(rig, name === 'late_same_none' ? NONE : ORDER, name, false))).toEqual(OK);
            expect(seen(await flip(rig, ORDER, 'armed', true))).toEqual(OK);
            // The environment's own actions, stored with no package. A new one needs a package today,
            // so each row is stored first and then saved. `disable_two_factor` is the platform's on two objects.
            for (const [name, object] of [['env_other', NOTE], ['env_sealed', NOTE], ['env_none', NONE], ['disable_two_factor', NONE]] as const) {
                await rig.engine.insert('sys_metadata', { type: 'action', name, namespace: 'default', package_id: null, scope: 'platform', strategy: 'merge', state: 'active', version: 1, metadata: JSON.stringify(script(name, object)) }, { context: SYS });
                await save(rig, { type: 'action', name, item: script(name, object) });
            }
            // Host code registers an action and names no package for it.
            (rig.engine.registry as any).registerItem('action', script('hosted', NONE), 'name');
            // The environment customizes two packages' own actions, and an object that carries one.
            expect((await http(rig, 'POST', `/packages/${ALPHA}/ensure-customization`, {})).data).toMatchObject({ packageId: PAIR });
            for (const [name, object, base] of [['customized', ORDER, ALPHA], ['customized_two', 'delta_y', DELTA]] as const) {
                await save(rig, { type: 'action', name, packageId: PAIR, item: { ...script(name, object, 'CUSTOMIZED'), overrides: { package: base, basedOn: '1.0.0' } } });
            }
            // And authors one of its own there, which overrides nothing.
            await save(rig, { type: 'action', name: 'env_package', packageId: PAIR, item: script('env_package', NOTE) });
            await save(rig, { type: 'object_extension', name: 'delta_x', packageId: PAIR, item: { extend: 'delta_x', fields: { extra__c: { type: 'text', label: 'Extra' } } } });
            await install(rig, beta());
        }, 120_000);
        afterAll(async () => {
            await rig?.kernel.shutdown();
            if (priorHome === undefined) delete process.env.OS_HOME;
            else process.env.OS_HOME = priorHome;
            for (const dir of [rig?.root, home]) if (dir) rmSync(dir, { recursive: true, force: true });
        });

        describe('another owner\'s declaration refuses the switch, both ways', () => {
            it.each([
                ['installed on the running server, on its own object', 'installed_own', 'beta_invoice'],
                ['installed on the running server, on another package\'s object', 'installed_other', NOTE],
                ['installed on the running server, on no object', 'installed_none', NONE],
                ['registered by a plugin during the boot, on its own object', 'plugin_own', 'delta_x'],
                ['registered by a plugin during the boot, on another package\'s object', 'plugin_other', NOTE],
                ['registered by a plugin during the boot, on no object', 'plugin_none', NONE],
                ['part of the booted app, on its own object', 'booted_own', 'gamma_x'],
                ['part of the booted app, on another package\'s object', 'booted_other', NOTE],
                ['part of the booted app, on no object', 'booted_none', NONE],
            ])('a second package %s', async (_shape, name, object) => {
                await expectRefused(rig, name, [ORDER, object]);
                expect(await rows(rig, name)).toEqual([]);
                expect([await run(rig, ORDER, name), await run(rig, object, name)]).toEqual([OK, OK]);
            }, 60_000);

            it.each([['another object', 'env_other', NOTE], ['no object', 'env_none', NONE], ['another object, in its own package', 'env_package', NOTE]])(
                'an action authored in the environment on %s, beside a package\'s', async (_shape, name, object) => {
                    await expectRefused(rig, name, ['beta_invoice', object]);
                    expect([await run(rig, 'beta_invoice', name), await run(rig, object, name)]).toEqual([OK, OK]);
                }, 60_000);

            it('a package\'s action, or the environment\'s, beside the platform\'s', async () => {
                // With no environmentId the platform's own two objects are refused before the other owner is asked for.
                const platform = ['sys_user', 'sys_two_factor'];
                await expectRefused(rig, 'enable_two_factor', ['sys_user', 'beta_invoice'], selfHosted ? ['sys_user', 'beta_invoice'] : platform);
                await expectRefused(rig, 'disable_two_factor', ['sys_user', NONE], selfHosted ? ['sys_user', NONE] : platform);
            }, 60_000);

            it('with the row already on, too', async () => {
                await expectRefused(rig, 'armed', [ORDER, NOTE]);
                expect(await rows(rig, 'armed')).toEqual([[ALPHA, true]]);
            }, 60_000);
        });

        describe('one owner\'s declarations keep the metadata service\'s answer', () => {
            it('one declaration: the switch stops the action, then starts it', async () => {
                expect(seen(await flip(rig, ORDER, 'solo', false))).toEqual(OK);
                expect(await run(rig, ORDER, 'solo')).toEqual(OFF);
                expect(seen(await flip(rig, ORDER, 'solo', true))).toEqual(OK);
                expect(await run(rig, ORDER, 'solo')).toEqual(OK);
                expect(await rows(rig, 'solo')).toEqual([[ALPHA, true]]);
            }, 60_000);

            it.each([
                ['invite_user', ['sys_user', 'sys_organization', 'sys_member', 'sys_invitation']],
                ['add_team_member', ['sys_team', 'sys_team_member']],
                ['two_own_plugin', ['delta_x', 'delta_y']],
            ] as const)(`%s, one package's action on several of its own objects: ${selfHosted ? 'one switch' : 'refused'}`, async (name, objects) => {
                if (!selfHosted) return expectRefused(rig, name, objects);
                for (const via of objects) await expectSwitched(rig, name, via, name === 'two_own_plugin' ? DELTA : 'com.objectstack.plugin-auth');
            }, 60_000);

            it('one package of the booted app, its action on two of its own objects: refused', async () => {
                await expectRefused(rig, 'two_own_booted', [ORDER, NOTE]);
            }, 60_000);

            it('a customized action is still its package\'s, not a second owner\'s', async () => {
                expect(await served(rig, 'action', 'customized')).toMatchObject({ label: 'CUSTOMIZED' });
                await expectSwitched(rig, 'customized', ORDER, ALPHA);

                // Written inside one object of DELTA's and standalone on another; the environment
                // customizes the standalone one, and the object that carries the other.
                expect(await served(rig, 'action', 'customized_two')).toMatchObject({ label: 'CUSTOMIZED' });
                expect((await served(rig, 'object', 'delta_x')).fields).toHaveProperty('extra__c');
                if (!selfHosted) return expectRefused(rig, 'customized_two', ['delta_x', 'delta_y']);
                for (const via of ['delta_x', 'delta_y']) await expectSwitched(rig, 'customized_two', via, DELTA);
            }, 60_000);

            it('an action host code registered with no package has no owner to tell, so it does not count', async () => {
                expect((await served(rig, 'action', 'hosted'))._packageId).toBeUndefined();
                await expectSwitched(rig, 'hosted', ORDER, ALPHA);
            }, 60_000);
        });

        describe('[#43524] a name whose stored row is off', () => {
            it.each(LATE)('%s: another package took the name since; switching off is refused, switching on is not', async (name, object) => {
                const first = name === 'late_same_none' ? NONE : ORDER;
                const off = await flip(rig, first, name, false);
                expect(seen(off), off.message).toEqual(CONFLICT);
                expect(await rows(rig, name)).toEqual([[ALPHA, false]]);
                // Through the second declaration's own address, whose package the row does not take.
                const on = await flip(rig, object, name, true);
                expect(seen(on), on.message).toEqual(OK);
                expect(on.data).toEqual({ name, objectName: object, enabled: true });
                expect(await rows(rig, name)).toEqual([[ALPHA, true]]);
                if (object !== first) expect([await run(rig, first, name), await run(rig, object, name)]).toEqual([OK, OK]);
                // The row is on now, so there is nothing left to switch on.
                expect(seen(await flip(rig, first, name, true))).toEqual(CONFLICT);
            }, 60_000);

            it('the caller who may not switch an action may not switch this one on', async () => {
                await rig.engine.update(LEDGER, { id: (await rig.engine.find(LEDGER, { where: { name: 'armed' }, context: SYS }))[0].id, active: false }, { context: SYS });
                actAs(rig, { ...ADMIN, userId: 'u_member', systemPermissions: ['studio.access', 'setup.access'] });
                try {
                    expect(seen(await flip(rig, ORDER, 'armed', true))).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
                } finally {
                    actAs(rig, ADMIN);
                }
                expect(await rows(rig, 'armed')).toEqual([[ALPHA, false]]);
            }, 60_000);

            it('two rows of one name, which an older release could write: the store refuses, naming both', async () => {
                for (const package_id of [null, ALPHA]) await rig.engine.insert(LEDGER, { metadata_type: 'action', name: 'two_own_booted', package_id, active: false }, { context: SYS });
                const answer = await flip(rig, ORDER, 'two_own_booted', true);
                expect(seen(answer)).toEqual(CONFLICT);
                for (const holder of ['no package', `package ${ALPHA}`]) expect(answer.message).toContain(holder);
                expect(await rows(rig, 'two_own_booted')).toEqual([[null, false], [ALPHA, false]]);
            }, 60_000);

            it('a ledger that does not answer: 503, never "no row"; no ledger at all: no row', async () => {
                const find = rig.engine.find.bind(rig.engine);
                vi.spyOn(rig.engine, 'find').mockImplementation(async (object: string, ...rest: any[]) => {
                    if (object === LEDGER) throw new Error('the store is away');
                    return (find as any)(object, ...rest);
                });
                expect((await flip(rig, ORDER, 'installed_other', true)).status).toBe(503);
                vi.spyOn(rig.engine, 'getDisabledActions').mockReturnValue(undefined);
                expect(seen(await flip(rig, ORDER, 'installed_other', true))).toEqual(CONFLICT);
            }, 60_000);
        });

        describe('the served listings', () => {
            /** The listing answers step 3 of the door, then `fail`s. */
            const failAfterStep3 = (fail: () => Error) => {
                const protocol = rig.kernel.getService('protocol') as any;
                const list = protocol.getMetaItems.bind(protocol);
                let actionReads = 0;
                vi.spyOn(protocol, 'getMetaItems').mockImplementation(async (request: any) => {
                    if (request.type === 'action' && (actionReads += 1) > 1) throw fail();
                    return list(request);
                });
            };
            it('a listing that throws answers 503 and writes nothing', async () => {
                failAfterStep3(() => new Error('the store is away'));
                expect((await flip(rig, ORDER, 'installed_other', false)).status).toBe(503);
                expect(await rows(rig, 'installed_other')).toEqual([]);
            }, 60_000);

            it('no listing to ask (no metadata store): the metadata service\'s count stands alone', async () => {
                const absent = () => Object.assign(new Error('Object \'sys_metadata\' not found'), { code: 'OBJECT_NOT_FOUND' });
                vi.spyOn(rig.kernel.getService('protocol') as any, 'getMetaItems').mockImplementation(async () => { throw absent(); });
                expect(seen(await flip(rig, ORDER, 'booted_none', false))).toEqual(CONFLICT);
                await expectSwitched(rig, 'installed_other', ORDER, ALPHA);
            }, 60_000);
        });

        describe('[#44488] the refusal names a way that works for the owners it lists', () => {
            /** The ways a refusal can name, each by a word only it has. */
            const WAYS = { author: 'distinct machine names', apps: 'belong to different apps', own: 'save that one under a new name', stuck: 'stored in no package', disable: 'disable the whole app' };
            const waysOf = async (object: string, name: string) => {
                const answer = await flip(rig, object, name, false);
                expect(seen(answer), answer.message).toEqual(CONFLICT);
                return Object.entries(WAYS).filter(([, words]) => answer.message!.includes(words)).map(([way]) => way);
            };
            it.each([
                ['one package\'s, on two of its objects', 'two_own_booted', ORDER, ['author']],
                ['two apps\' of the booted artifact', 'booted_own', ORDER, ['apps', 'disable']],
                ['two apps\', one installed on the running server', 'installed_own', 'beta_invoice', ['apps', 'disable']],
                ['the environment\'s, in a package it can write, beside an app\'s', 'env_package', NOTE, ['own', 'disable']],
                ['the environment\'s, stored in no package, beside one an app ships inside its object', 'env_other', 'beta_invoice', ['own', 'disable']],
                ['the environment\'s, stored in no package, beside an app\'s action item', 'env_sealed', 'beta_invoice', ['stuck', 'disable']],
            ])('%s', async (_shape, name, object, ways) => {
                expect(await waysOf(object, name)).toEqual(ways);
            }, 60_000);

            it('the environment\'s own beside an app\'s: saved under a new name and the old one removed, each is switched alone', async () => {
                await save(rig, { type: 'action', name: 'env_renamed', packageId: PAIR, item: script('env_renamed', NOTE) });
                await (rig.kernel.getService('protocol') as any).deleteMetaItem({ type: 'action', name: 'env_package', packageId: PAIR });
                expect(seen(await flip(rig, NOTE, 'env_renamed', false))).toEqual(OK);
                expect([await run(rig, NOTE, 'env_renamed'), await run(rig, 'beta_invoice', 'env_package')]).toEqual([OFF, OK]);
                expect(seen(await flip(rig, 'beta_invoice', 'env_package', false))).toEqual(OK);
                expect(await run(rig, 'beta_invoice', 'env_package')).toEqual(OFF);
            }, 60_000);

            it('stored in no package: removed beside an app\'s embedded action, sealed beside an app\'s action item', async () => {
                const remove = (name: string) => (rig.kernel.getService('protocol') as any).deleteMetaItem({ type: 'action', name });
                await expect(save(rig, { type: 'action', name: 'env_sealed', item: script('env_sealed', NOTE, 'EDITED') })).rejects.toMatchObject({ code: 'NOT_OVERRIDABLE', status: 403 });
                await expect(remove('env_sealed')).rejects.toMatchObject({ code: 'NOT_OVERRIDABLE', status: 403 });
                await remove('env_other');
                expect(seen(await flip(rig, 'beta_invoice', 'env_other', false))).toEqual(OK);
            }, 60_000);
        });

        // Last: these switch whole packages off.
        describe('a declaration the listings withhold keeps the metadata service\'s answer', () => {
            it('an enabled package\'s action that reads an object of a disabled package: refused, as with both enabled', async () => {
                await expectRefused(rig, 'launching', [ORDER, 'gamma_x']);
                expect((await http(rig, 'PATCH', `/packages/${BETA}/disable`)).status).toBe(200);
                expect(((await (rig.kernel.getService('protocol') as any).getMetaItems({ type: 'action' })).items as any[])
                    .filter((a) => a.name === 'launching').map((a) => a._packageId)).toEqual([ALPHA]);
                await expectRefused(rig, 'launching', [ORDER, 'gamma_x']);
            }, 60_000);

            it('a disabled package\'s action: refused where the metadata service holds a copy, else switched', async () => {
                expect((await http(rig, 'PATCH', `/packages/${GAMMA}/disable`)).status).toBe(200);
                for (const name of ['booted_own', 'booted_other', 'booted_none', 'installed_own']) {
                    expect(seen(await flip(rig, ORDER, name, false)), name).toEqual(CONFLICT);
                }
                expect(seen(await flip(rig, ORDER, 'installed_none', false))).toEqual(OK);
                // Enabled again, its action is stopped too; the switch goes back on.
                expect((await http(rig, 'PATCH', `/packages/${BETA}/enable`)).status).toBe(200);
                expect([await run(rig, ORDER, 'installed_none'), await run(rig, NONE, 'installed_none')]).toEqual([OFF, OFF]);
                expect(seen(await flip(rig, NONE, 'installed_none', true))).toEqual(OK);
                expect([await run(rig, ORDER, 'installed_none'), await run(rig, NONE, 'installed_none')]).toEqual([OK, OK]);
            }, 60_000);
        });
    });
});
