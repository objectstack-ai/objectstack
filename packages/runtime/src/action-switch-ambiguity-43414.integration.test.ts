// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43414] `POST /actions/_activation/:object/:action` refuses a name two
 * objects declare (ADR-0126 §4: one ledger row per action name), and counts the
 * declarations the server SERVES, an installed package's included.
 *
 * ## FROM (measured on main cb7760f4, this file's composition)
 *
 * Package alpha is booted and declares `shared_ping` on `alpha_order`; package
 * beta is installed on the running server and ships a standalone `shared_ping`.
 * Switching alpha's off answered, per the object beta's is bound to:
 *
 *   - beta's own object: 409 already (the registry attaches the action to the
 *     served object, and `object` is the one type the install bridges into the
 *     metadata service) — and 409 with beta disabled too, on that stale copy;
 *   - alpha's other object, or no object: 200 and one row, and then BOTH
 *     actions answered 409 ACTION_DISABLED.
 *
 * With both packages booted every shape answered 409 (the control). A kernel
 * with an `environmentId`, the one a self-hosted stack boots, answered the same.
 *
 * ## The composition
 *
 * A real `ObjectKernel` (`MetadataPlugin` over a compiled artifact,
 * `ObjectQLPlugin`, `AppPlugin`), the real protocol, ledger table and
 * `HttpDispatcher`. The install is the steps the install-local door takes on a
 * running server (that door lives in `@objectstack/cloud-connection`, which
 * depends on this package): `manifest.register` with `source: 'marketplace'`,
 * `bindAppArtifactHandlers`, `metadata:reloaded`.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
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
const LEDGER = 'sys_metadata_activation';
const SYS = { isSystem: true, positions: [], permissions: [] };

const HOST = 'com.qa.host';
const ALPHA = 'com.qa.alpha';
const BETA = 'com.qa.beta';
const ACTION = 'shared_ping';
const ALPHA_OBJECT = 'alpha_order';
const ALPHA_OTHER = 'alpha_note';
const BETA_OBJECT = 'beta_invoice';

const action = (name: string, objectName: string | null, ran: string) => ({
    name, label: `${name} on ${objectName}`, type: 'script', ...(objectName ? { objectName } : {}),
    body: { language: 'js', source: `return { ran: '${ran}' };`, capabilities: [] },
});
const objectOf = (name: string) => ({ name, label: name, fields: { name: { name: 'name', type: 'text', label: 'Name' } } });
const HOST_MANIFEST = { id: HOST, name: 'host', namespace: 'host', version: '1.0.0', type: 'app' };

/** A module of the booted app: the one kind of read-only package the disable door admits (#28117). */
const alpha = () => ({
    manifest: {
        id: ALPHA, name: 'alpha', namespace: 'alpha', version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' },
        objects: [objectOf(ALPHA_OBJECT), objectOf(ALPHA_OTHER)],
        actions: [action(ACTION, ALPHA_OBJECT, ALPHA)],
    },
});
const beta = (target: string | null = BETA_OBJECT) => ({
    manifest: {
        id: BETA, name: 'beta', namespace: 'beta', version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' },
        objects: [objectOf(BETA_OBJECT)],
        actions: [action(ACTION, target, BETA)],
    },
});

/** The `manifest` slot as this file calls it: the package body, and where it came from. */
type ManifestService = { register(manifest: unknown, options?: { source?: 'code' | 'marketplace' }): void | Promise<void> };

interface Rig { kernel: ObjectKernel; engine: ObjectQL; dispatcher: HttpDispatcher; ctx: PluginContext; root: string }

async function boot(packages: readonly unknown[], environmentId?: string): Promise<Rig> {
    const root = mkdtempSync(join(tmpdir(), 'os-43414-'));
    const engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as any, true);
    const artifact = join(root, 'objectstack.json');
    writeFileSync(artifact, JSON.stringify({
        manifest: HOST_MANIFEST, objects: [], views: [], apps: [], flows: [], requires: [],
        packages: [{ manifest: HOST_MANIFEST }, ...packages],
    }));
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    await kernel.use(new MetadataPlugin({ watch: false, artifactWatch: false, artifactSource: { mode: 'local-file', path: artifact }, rootDir: root, ...(environmentId ? { environmentId } : {}) } as any));
    await kernel.use(new ObjectQLPlugin({ ql: engine, ...(environmentId ? { environmentId, hydrateMetadataFromDb: true, bridgeLateManifests: true } : {}) } as any));
    let ctx: PluginContext | undefined;
    await kernel.use({
        name: 'qa.ledger-host',
        dependencies: ['com.objectstack.engine.objectql'],
        init: async (pluginCtx: PluginContext) => {
            ctx = pluginCtx;
            pluginCtx.getService<ManifestService>('manifest').register({ id: 'com.qa.ledger', name: 'ledger', version: '1.0.0', type: 'plugin', scope: 'system', objects: [SysMetadataActivation] });
        },
    } as Plugin);
    await kernel.use(new AppPlugin(await loadArtifactBundle(artifact, { tag: '[#43414 rig]', unwrapEnvelope: true }), undefined, { skipSeedData: true, securityMetadataRegistrar: 'artifact-door' }));
    await kernel.bootstrap();
    await engine.syncSchemas();
    await ctx!.trigger('metadata:reloaded', { changed: [] });
    const dispatcher = new HttpDispatcher(kernel as any, undefined, { enforceProjectMembership: false });
    (dispatcher as any).timedResolveExecutionContext = async () => ({ ...ADMIN });
    return { kernel, engine, dispatcher, ctx: ctx!, root };
}

/** The steps install-local takes on a running server: register through `manifest`, bind the handlers, announce. */
async function install(rig: Rig, body: any) {
    const { manifest: { objects, actions, ...manifest } } = body;
    await rig.ctx.getService<ManifestService>('manifest').register({ ...manifest, objects, actions }, { source: 'marketplace' });
    bindAppArtifactHandlers(rig.engine, { ...manifest, objects, actions }, { appId: manifest.id, logger: rig.ctx.logger, source: 'MarketplaceInstallLocal', withholdHooksWithoutBody: true, getService: (n) => rig.ctx.getService<unknown>(n) });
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
/** The ledger, as `[type, name, package, active]`. */
const rows = async (rig: Rig) => (await rig.engine.find(LEDGER, { where: {}, context: SYS })).map((r) => [r.metadata_type, r.name, r.package_id, !!r.active]);

const RAN = { status: 200, code: undefined };
const OFF = { status: 409, code: 'ACTION_DISABLED' };
const CONFLICT = { status: 409, code: 'RESOURCE_CONFLICT' };
const seen = ({ status, code }: { status: number; code?: string }) => ({ status, code });
const run = async (rig: Rig, object: string | null) => seen(await http(rig, 'POST', `/actions/${object ?? 'global'}/${ACTION}`, {}));
const flip = (rig: Rig, object: string | null, enabled: boolean) => http(rig, 'POST', `/actions/_activation/${object ?? 'global'}/${ACTION}`, { enabled });
async function setPackage(rig: Rig, verb: 'enable' | 'disable') {
    const answer = await http(rig, 'PATCH', `/packages/${BETA}/${verb}`);
    expect(answer.status, `${verb}: ${answer.message}`).toBe(200);
}
/** Refused from either declaration, in both directions, naming both objects; nothing written, both still run. */
async function expectRefused(rig: Rig, target: string | null) {
    for (const from of [ALPHA_OBJECT, target]) {
        for (const enabled of [false, true]) {
            const answer = await flip(rig, from, enabled);
            expect(seen(answer), answer.message).toEqual(CONFLICT);
            for (const owner of [ALPHA_OBJECT, target ?? 'global']) expect(answer.message).toContain(`'${owner}'`);
        }
    }
    expect(await rows(rig)).toEqual([]);
    expect([await run(rig, ALPHA_OBJECT), await run(rig, target)]).toEqual([RAN, RAN]);
}

const SHAPES = [
    { shape: 'its own object', target: BETA_OBJECT },
    { shape: 'another package\'s object', target: ALPHA_OTHER },
    { shape: 'no object', target: null },
] as const;

describe('[#43414] the action switch counts the declarations the server serves', () => {
    const prior = process.env.OS_HOME;
    let base: string;
    const live: Rig[] = [];
    const rigOf = async (...args: Parameters<typeof boot>) => {
        const rig = await boot(...args);
        live.push(rig);
        return rig;
    };
    beforeAll(() => { base = mkdtempSync(join(tmpdir(), 'os-43414-home-')); });
    // The disable door records its choice under OS_HOME: one home per case, never this machine's.
    beforeEach(() => { process.env.OS_HOME = mkdtempSync(join(base, 'case-')); });
    afterEach(async () => {
        for (const rig of live.splice(0)) {
            await rig.kernel.shutdown();
            rmSync(rig.root, { recursive: true, force: true });
        }
    });
    afterAll(() => {
        if (prior === undefined) delete process.env.OS_HOME;
        else process.env.OS_HOME = prior;
        rmSync(base, { recursive: true, force: true });
    });

    for (const environmentId of [undefined, 'env_local']) {
        describe(environmentId ? `a kernel with environmentId '${environmentId}'` : 'a kernel with no environmentId', () => {
            it.each(SHAPES)('an INSTALLED package\'s action bound to $shape: 409 naming both objects, no row, both actions still run', async ({ target }) => {
                const rig = await rigOf([alpha()], environmentId);
                await install(rig, beta(target));
                await expectRefused(rig, target);
            }, 60_000);
        });
    }

    it.each(SHAPES)('CONTROL both packages booted, bound to $shape: 409 (unchanged)', async ({ target }) => {
        await expectRefused(await rigOf([alpha(), beta(target)]), target);
    }, 60_000);

    it('CONTROL one declaration: the switch writes its row and stops the action, then starts it', async () => {
        const rig = await rigOf([alpha()]);
        expect((await flip(rig, ALPHA_OBJECT, false)).status).toBe(200);
        expect(await rows(rig)).toEqual([['action', ACTION, ALPHA, false]]);
        expect(await run(rig, ALPHA_OBJECT)).toEqual(OFF);
        expect((await flip(rig, ALPHA_OBJECT, true)).status).toBe(200);
        expect(await run(rig, ALPHA_OBJECT)).toEqual(RAN);
    }, 60_000);

    /**
     * A disabled package holds no name (ADR-0150 D3), so it blocks no switch.
     * The row is addressed by name alone, so once the package is enabled again
     * it stops that package's action too, and the switch is refused in both
     * directions until one of the two declarations is out of the way.
     */
    it.each(SHAPES)('a DISABLED installed package\'s action bound to $shape does not count; enabled again, the row stops it too and the switch is refused', async ({ target }) => {
        const rig = await rigOf([alpha()]);
        await install(rig, beta(target));
        await setPackage(rig, 'disable');
        expect((await flip(rig, ALPHA_OBJECT, false)).status).toBe(200);
        expect(await rows(rig)).toEqual([['action', ACTION, ALPHA, false]]);

        await setPackage(rig, 'enable');
        expect([await run(rig, ALPHA_OBJECT), await run(rig, target)]).toEqual([OFF, OFF]);
        expect(seen(await flip(rig, ALPHA_OBJECT, true))).toEqual(CONFLICT);

        // The way out: disable the package, switch on, enable it.
        await setPackage(rig, 'disable');
        expect((await flip(rig, ALPHA_OBJECT, true)).status).toBe(200);
        await setPackage(rig, 'enable');
        expect([await run(rig, ALPHA_OBJECT), await run(rig, target)]).toEqual([RAN, RAN]);
    }, 60_000);

    it('a DISABLED booted package\'s action does not count either', async () => {
        const rig = await rigOf([alpha(), beta(null)]);
        await setPackage(rig, 'disable');
        expect((await flip(rig, ALPHA_OBJECT, false)).status).toBe(200);
    }, 60_000);

    it('a merged listing that is not served (no metadata store): the metadata service\'s declarations still count', async () => {
        const rig = await rigOf([alpha(), beta(null)]);
        vi.spyOn(rig.kernel.getService<any>('protocol'), 'getMetaItems')
            .mockRejectedValue(Object.assign(new Error('Object \'sys_metadata\' not found'), { code: 'OBJECT_NOT_FOUND' }));
        expect(seen(await flip(rig, ALPHA_OBJECT, false))).toEqual(CONFLICT);
        expect(await rows(rig)).toEqual([]);
    }, 60_000);
});
