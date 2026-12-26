// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#44410, ADR-0150 D4, ADR-0146 D8 item 3] An app in the artifact the server
// boots ships two actions of one name: on two objects, or on an object and on
// none. Those are two actions. The environment customizes one of them (a
// `.custom` row that `overrides` the app). `GET /packages/:id/export` of the
// app then carries both, each as the app ships it: the customized one's slot
// is told apart by its object too, and its shipped body is read with
// `getPackageOwnActions`. The export left out the other one, because the
// customized action's name stood for both.
//
// Each shape customizes each side once, so the action declared first and the
// one declared last are both the customized one somewhere. CONTROL: with
// nothing customized the export carries both of every pair.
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
import { resolveThrownHttpError } from '@objectstack/types';
import { AppPlugin } from '../app-plugin.js';
import { HttpDispatcher } from '../http-dispatcher.js';
import { loadArtifactBundle } from '../load-artifact-bundle.js';

const CASE_MS = 60_000;
const HOST = 'com.qa.host', APP = 'com.qa.app';
const NONE = 'global';
const MEMBER = { userId: 'u_admin', tenantId: 'org_qa', isSystem: false, positions: [], permissions: [], systemPermissions: ['manage_metadata', 'studio.access', 'setup.access'] };

interface Pair { readonly name: string; readonly on: readonly [string, string]; readonly customized: 0 | 1 }
/** Two objects, and an object plus none; each side customized once. */
const PAIRS: readonly Pair[] = [
    { name: 'qa_objects_first', on: ['app_a', 'app_b'], customized: 0 },
    { name: 'qa_objects_last', on: ['app_a', 'app_b'], customized: 1 },
    { name: 'qa_none_first', on: ['app_a', NONE], customized: 0 },
    { name: 'qa_none_last', on: ['app_a', NONE], customized: 1 },
];

const script = (name: string, on: string, says = on) => ({
    name, label: `${name} on ${on}`, type: 'script', ...(on === NONE ? {} : { objectName: on }),
    body: { language: 'js', source: `return { ran: '${says}' };`, capabilities: [] },
});
const objectOf = (name: string) => ({ name, label: name, sharingModel: 'private', fields: { name: { name: 'name', type: 'text', label: 'Name' } } });
const HOST_MANIFEST = { id: HOST, name: 'host', namespace: 'host', version: '1.0.0', type: 'app' };
const APP_MANIFEST = {
    id: APP, name: 'app', namespace: 'app', version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' },
    objects: [objectOf('app_a'), objectOf('app_b')],
    actions: PAIRS.flatMap(({ name, on }) => on.map((object) => script(name, object))),
};

interface Rig { kernel: ObjectKernel; engine: ObjectQL; dispatcher: HttpDispatcher; ctx: PluginContext; protocol: any }

/** A kernel booted from an artifact that holds the app. */
async function boot(root: string, environmentId: string | undefined): Promise<Rig> {
    const engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(root, 'db.sqlite') }, useNullAsDefault: true }) as any, true);
    const artifact = join(root, 'objectstack.json');
    writeFileSync(artifact, JSON.stringify({
        manifest: HOST_MANIFEST, objects: [], views: [], apps: [], flows: [], requires: [], actions: [],
        packages: [{ manifest: HOST_MANIFEST }, { manifest: APP_MANIFEST }],
    }));
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    await kernel.use(new MetadataPlugin({ watch: false, artifactWatch: false, artifactSource: { mode: 'local-file', path: artifact }, rootDir: root, ...(environmentId ? { environmentId } : {}) } as any));
    await kernel.use(new ObjectQLPlugin({ ql: engine, ...(environmentId ? { environmentId, hydrateMetadataFromDb: true, bridgeLateManifests: true } : {}) } as any));
    let ctx: PluginContext | undefined;
    await kernel.use({
        name: 'qa.ledger', dependencies: ['com.objectstack.engine.objectql'],
        init: async (pluginCtx: PluginContext) => {
            ctx = pluginCtx;
            await pluginCtx.getService<{ register(m: unknown): Promise<void> | void }>('manifest')
                .register({ id: 'com.qa.ledger', name: 'ledger', version: '1.0.0', type: 'plugin', scope: 'system', objects: [SysMetadataActivation] });
        },
    } as Plugin);
    await kernel.use(new AppPlugin(await loadArtifactBundle(artifact, { tag: '[#44410 rig]', unwrapEnvelope: true }), undefined, { skipSeedData: true, securityMetadataRegistrar: 'artifact-door' }));
    await kernel.bootstrap();
    await engine.syncSchemas();
    const dispatcher = new HttpDispatcher(kernel as any, undefined, { enforceProjectMembership: false });
    (dispatcher as any).timedResolveExecutionContext = async () => ({ ...MEMBER });
    await ctx!.trigger('metadata:reloaded', { changed: [] });
    return { kernel, engine, dispatcher, ctx: ctx!, protocol: kernel.getService('protocol') };
}

async function http(rig: Rig, method: string, path: string, body?: unknown) {
    try {
        const out: any = await rig.dispatcher.dispatch(method, path, body, {}, { request: new Request(`http://localhost/api/v1${path}`, { method }) } as any, '/api/v1');
        const answer = out.response?.body;
        return { status: out.response?.status as number, code: answer?.error?.code, data: answer?.data ?? answer };
    } catch (err) {
        const thrown = resolveThrownHttpError(err);
        return { status: thrown.status, code: thrown.code, data: undefined as any };
    }
}

/** The app's exported actions of the pairs, one `[name, object, what it runs]` each, sorted. */
async function exportedActions(rig: Rig): Promise<string[][]> {
    const answer = await http(rig, 'GET', `/packages/${APP}/export`);
    expect(answer.status, JSON.stringify(answer)).toBe(200);
    const actions: any[] = (answer.data?.manifest ?? answer.data)?.actions ?? [];
    const names = new Set(PAIRS.map(({ name }) => name));
    for (const action of actions) expect(action, 'no exported action carries an override block').not.toHaveProperty('overrides');
    return actions.filter((action) => names.has(action?.name))
        .map((action) => [action.name, action.objectName ?? NONE, /ran: '(\w+)'/.exec(action.body?.source ?? '')?.[1] ?? '?'])
        .sort((a, b) => a.join().localeCompare(b.join()));
}
/** Both actions of every pair, each running the body the app ships. */
const AS_SHIPPED = PAIRS.flatMap(({ name, on }) => on.map((object) => [name, object, object])).sort((a, b) => a.join().localeCompare(b.join()));

describe('[#44410] the export of a booted app carries both actions of one name when the environment customized one', () => {
    const priorHome = process.env.OS_HOME;
    let root: string;
    let rig: Rig | undefined;
    beforeEach(() => {
        root = mkdtempSync(join(tmpdir(), 'os-44410-'));
        process.env.OS_HOME = join(root, 'home');
    });
    afterEach(async () => {
        await rig?.kernel.shutdown();
        rig = undefined;
        if (priorHome === undefined) delete process.env.OS_HOME; else process.env.OS_HOME = priorHome;
        rmSync(root, { recursive: true, force: true });
    });

    describe.each([
        { environmentId: 'env_local', title: 'a kernel with an environmentId' },
        { environmentId: undefined, title: 'a kernel with no environmentId' },
    ] as const)('$title', ({ environmentId }) => {
        it('CONTROL: with nothing customized, the export carries both actions of every pair', async () => {
            rig = await boot(root, environmentId);
            expect(await exportedActions(rig)).toEqual(AS_SHIPPED);
        }, CASE_MS);

        it('with one action of every pair customized, the export carries both, each as the app ships it', async () => {
            rig = await boot(root, environmentId);
            const before = await exportedActions(rig);
            const pair = (await http(rig, 'POST', `/packages/${APP}/ensure-customization`, {})).data?.packageId;
            expect(pair, 'the customization package').toEqual(expect.any(String));
            for (const { name, on, customized } of PAIRS) {
                const object = on[customized];
                await rig.protocol.saveMetaItem({ type: 'action', name, packageId: pair, item: { ...script(name, object, `custom_${customized}`), overrides: { package: APP, basedOn: '1.0.0' } } });
            }
            await rig.ctx.trigger('metadata:reloaded', { changed: [] });
            // The customization is live: each customized action runs its row's body.
            for (const { name, on, customized } of PAIRS) {
                const answer = await http(rig, 'POST', `/actions/${on[customized]}/${name}`, {});
                expect(JSON.stringify(answer.data), `${name} on ${on[customized]}`).toContain(`custom_${customized}`);
            }
            expect(before).toEqual(AS_SHIPPED);
            expect(await exportedActions(rig)).toEqual(AS_SHIPPED);
        }, CASE_MS);
    });
});
