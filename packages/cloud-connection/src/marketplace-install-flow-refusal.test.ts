// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47696] Step 1c-flows of `POST /api/v1/marketplace/install-local`: a package
 * with a flow the automation engine would not register is refused on a managed
 * install, before anything is registered, written or ledgered.
 *
 * The verdict is the engine's, and its parity with the registration is pinned
 * in `@objectstack/service-automation` (`engine-judge-packaged-flow.test.ts`).
 * Pinned here, with a judge that refuses by a mark on the flow: which flows of
 * an artifact are judged, which fields their objects are said to have, and the
 * door's answer. The two together on a real server, a restart included, are
 * `packages/qa/dogfood/test/install-local-broken-flow-47696.dogfood.test.ts`.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// The install binds the package's handlers through `@objectstack/runtime` (a
// lazy `import()` inside the plugin); its first load is paid here, at module
// top — never inside a clocked `it` (`scripts/check-test-source-alias.mjs`).
import '@objectstack/runtime';
import { SchemaRegistry } from '@objectstack/objectql';
import {
    flowInstallRefusalError, flowInstallRefusals, installedObjectFields, type FlowRegistrationJudge,
} from './marketplace-install-flow-refusal.js';
import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import { installerAuthService, withInstallerGrants } from './install-local-principal.fixtures.js';

const APP = 'com.acme.port';
/** A flow the package schema reads, so an artifact that holds it resolves. */
const good = (name: string, label = name) => ({
    name,
    label,
    type: 'autolaunched',
    nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'end', type: 'end', label: 'End' }],
    edges: [{ id: 'e1', source: 'start', target: 'end' }],
});
const BROKEN = 'broken';
const broken = (name: string) => good(name, BROKEN);
/** Refuses a flow labelled {@link BROKEN}, as the engine refuses: by throwing. */
const automation: FlowRegistrationJudge = {
    judgePackagedFlow: (name, definition) => {
        if ((definition as { label?: string }).label === BROKEN) throw new Error(`Flow '${name}' rejected: no secret.`);
    },
};
const judge = (artifact: Record<string, unknown>) =>
    flowInstallRefusals(artifact, automation, undefined).map((r) => [r.flow, r.path, r.packageId]);

describe('flowInstallRefusals: which flows are judged', () => {
    it('the flows of a flat body, of a wrapped one and of a nested plugin; a good one is not named', () => {
        expect(judge({ id: APP, flows: [good('a'), broken('b')] })).toEqual([['b', 'flows[1]', undefined]]);
        expect(judge({ manifest: { id: APP, flows: [broken('b')] } })).toEqual([['b', 'manifest.flows[0]', undefined]]);
        expect(judge({ id: APP, plugins: [{ name: 'p', flows: [good('a'), broken('c')] }] }))
            .toEqual([['c', 'plugins[0].flows[1]', undefined]]);
    });

    it('a flow registered under its `id` is judged under it; one with neither registers nothing and is not judged', () => {
        expect(judge({ id: APP, flows: [{ id: 'by_id', label: BROKEN }, { label: BROKEN }] })).toEqual([['by_id', 'flows[0]', undefined]]);
    });

    it('every package body of a composed artifact, and the top-level flows no body declares', () => {
        expect(judge({
            manifest: { id: APP, version: '1.0.0' },
            flows: [broken('core'), broken('loose')],
            packages: [
                { manifest: { id: 'com.acme.core', name: 'Core', type: 'app', version: '1.0.0', flows: [broken('core')] } },
                { manifest: { id: 'com.acme.map', name: 'Map', type: 'module', version: '1.0.0', flows: [good('a'), broken('map')] } },
            ],
        })).toEqual([
            ['core', 'packages[0].manifest.flows[0]', 'com.acme.core'],
            ['map', 'packages[1].manifest.flows[1]', 'com.acme.map'],
            ['loose', 'flows[1]', APP],
        ]);
    });

    it('of two flows of one name in one package, the last, which is the one the registry holds', () => {
        expect(judge({ id: APP, flows: [broken('a'), good('a')] })).toEqual([]);
        expect(judge({ id: APP, flows: [good('a')], plugins: [{ name: 'p', flows: [broken('a')] }] }))
            .toEqual([['a', 'plugins[0].flows[0]', undefined]]);
        const two = (core: unknown, map: unknown) => ({
            manifest: { id: APP, version: '1.0.0' },
            packages: [
                { manifest: { id: 'com.acme.core', name: 'Core', type: 'app', version: '1.0.0', flows: [core] } },
                { manifest: { id: 'com.acme.map', name: 'Map', type: 'module', version: '1.0.0', flows: [map] } },
            ],
        });
        expect(judge(two(broken('a'), good('a'))), 'each package has its own').toEqual([['a', 'packages[0].manifest.flows[0]', 'com.acme.core']]);
    });

    it('as the engine is handed it: no read-time key, the `protection` block as the lock envelope; the artifact untouched', () => {
        const seen: unknown[] = [];
        const posted = { id: APP, flows: [{ ...good('a'), _diagnostics: { valid: true }, _draft: true, protection: { lock: 'no-delete', reason: 'Audit' } }] };
        const before = structuredClone(posted);
        flowInstallRefusals(posted, { judgePackagedFlow: (_name, definition) => { seen.push(definition); } }, undefined);
        expect(seen).toEqual([{
            ...good('a'), _packageId: APP, _provenance: 'package', _lock: 'no-delete', _lockReason: 'Audit', _lockSource: 'package',
        }]);
        expect(posted).toEqual(before);
    });

    it('under the id and the version of its package, and with the lock that binds or none', () => {
        const seen: Array<Record<string, unknown>> = [];
        const capture: FlowRegistrationJudge = { judgePackagedFlow: (_name, definition) => { seen.push(definition as Record<string, unknown>); } };
        flowInstallRefusals({
            manifest: { id: APP, version: '3.0.0' },
            flows: [good('loose')],
            packages: [{ manifest: {
                id: 'com.acme.core', name: 'Core', type: 'app', version: '1.2.0',
                flows: [{ ...good('a'), protection: { lock: 'none', reason: 'Audit' } }],
            } }],
        }, capture, undefined);
        flowInstallRefusals({
            id: APP, version: '3.0.0',
            plugins: [{ name: 'p', version: '9.0.0', flows: [{ ...good('b'), protection: { lock: 'full', reason: 'Audit' } }] }],
        }, capture, undefined);
        expect(seen).toEqual([
            { ...good('a'), _packageId: 'com.acme.core', _packageVersion: '1.2.0', _provenance: 'package' },
            { ...good('loose'), _packageId: APP, _packageVersion: '3.0.0', _provenance: 'package' },
            {
                ...good('b'), _packageId: APP, _packageVersion: '3.0.0', _provenance: 'package',
                _lock: 'full', _lockReason: 'Audit', _lockSource: 'package',
            },
        ]);
    });

    it('a flow marked a draft keeps the lock family as stamped, as the list read leaves it', () => {
        const seen: unknown[] = [];
        flowInstallRefusals(
            { id: APP, flows: [{ ...good('a'), _draft: true, protection: { lock: 'none', reason: 'Audit' } }] },
            { judgePackagedFlow: (_name, definition) => { seen.push(definition); } }, undefined,
        );
        expect(seen).toEqual([{
            ...good('a'), _packageId: APP, _provenance: 'package', _lock: 'none', _lockReason: 'Audit', _lockSource: 'package',
        }]);
    });

    it('nothing without an automation service, or with one that has no such judge', () => {
        const artifact = { id: APP, flows: [broken('b')] };
        expect(flowInstallRefusals(artifact, undefined, undefined)).toEqual([]);
        expect(flowInstallRefusals(artifact, {}, undefined)).toEqual([]);
    });
});

describe('flowInstallRefusalError: what the door says', () => {
    it('the engine\'s own sentence, once; the other flows counted', () => {
        const error = flowInstallRefusalError(APP, flowInstallRefusals({ id: APP, flows: [broken('a'), broken('b')] }, automation, undefined));
        expect(error).toMatchObject({
            code: 'INVALID_METADATA',
            message: `Package '${APP}' cannot be installed: flow 'a' cannot be registered: Flow 'a' rejected: no secret.`
                + ' (1 more in `details.refusals`.) Nothing was installed or written.',
            details: { failedItem: { type: 'flow', name: 'a' }, path: 'flows[0]' },
        });
        expect(error?.details.refusals.map((r) => r.flow)).toEqual(['a', 'b']);
        expect(flowInstallRefusalError(APP, [])).toBeUndefined();
    });

    it('a schema refusal as path and sentence, never the error\'s JSON text', () => {
        const schema: FlowRegistrationJudge = {
            judgePackagedFlow: () => {
                throw Object.assign(new Error('[\n  {}\n]'), { issues: [{ path: ['nodes', 1, 'config', 'body', 'source'], message: 'leaves out the source' }] });
            },
        };
        const [refusal] = flowInstallRefusals({ id: APP, flows: [good('a')] }, schema, undefined);
        expect(refusal).toEqual({
            flow: 'a',
            path: 'flows[0].nodes.1.config.body.source',
            message: 'flow \'a\' cannot be registered: nodes.1.config.body.source: leaves out the source',
            issues: [{ path: 'nodes.1.config.body.source', message: 'leaves out the source' }],
        });
    });
});

describe('installedObjectFields: the objects as the install leaves them', () => {
    const due = (type: string) => ({ due: { type, label: 'Due' } });
    const berth = (type: string) => ({ name: 'berth', label: 'Berth', fields: due(type) });
    const typeOf = (artifact: Record<string, unknown>, registry?: SchemaRegistry) => {
        const fields = installedObjectFields(artifact, registry)('berth');
        return fields == null ? fields : ((fields.due as { type?: string } | undefined)?.type ?? 'no field');
    };
    const registryWith = (...layers: Array<[packageId: string, body: any, ownership: 'own' | 'extend']>) => {
        const registry = new SchemaRegistry({ multiTenant: false });
        for (const [packageId, body, ownership] of layers) registry.registerObject(body, packageId, undefined, ownership);
        return registry;
    };

    it('a fresh object, as a list of objects, a map of them, or a list of fields', () => {
        expect(typeOf({ id: APP, objects: [berth('date')] })).toBe('date');
        expect(typeOf({ id: APP, objects: { berth: berth('date') } })).toBe('date');
        expect(typeOf({ id: APP, objects: [{ name: 'berth', fields: [{ name: 'due', type: 'date' }] }] })).toBe('date');
    });

    it('with the columns the platform adds to it, as its registration does; a declared one wins, and an opt-out has none', () => {
        const body = { ...berth('date'), fields: { ...due('date'), updated_at: { type: 'date', label: 'Changed' } } };
        const types = (fields: unknown) => Object.fromEntries(Object.entries(fields as Record<string, { type?: string }>).map(([n, f]) => [n, f.type]));
        const said = types(installedObjectFields({ id: APP, objects: [body] }, undefined)('berth'));
        expect(said).toMatchObject({ created_at: 'datetime', updated_at: 'date' });
        const held = types(registryWith([APP, structuredClone(body), 'own']).getObject('berth')?.fields);
        for (const [name, type] of Object.entries(said)) expect(held[name], name).toBe(type);
        expect(Object.keys(held).filter((n) => !(n in said) && /date|time/.test(held[n] ?? ''))).toEqual([]);
        expect(Object.keys(installedObjectFields({ id: APP, objects: [{ ...berth('date'), systemFields: false }] }, undefined)('berth') ?? {})).toEqual(['due']);
    });

    it('an object of any package of the same file', () => {
        expect(typeOf({
            manifest: { id: APP, version: '1.0.0' },
            packages: [
                { manifest: { id: 'com.acme.core', name: 'Core', type: 'app', version: '1.0.0' } },
                { manifest: { id: 'com.acme.map', name: 'Map', type: 'module', version: '1.0.0', objects: [berth('date')] } },
            ],
        })).toBe('date');
    });

    it('an upgrade reads the incoming version: a field retyped, a field dropped, an object dropped', () => {
        const registry = registryWith([APP, berth('date'), 'own']);
        expect(typeOf({ id: APP, objects: [berth('datetime')] }, registry)).toBe('datetime');
        expect(typeOf({ id: APP, objects: [{ name: 'berth', fields: {} }] }, registry)).toBe('no field');
        expect(typeOf({ id: APP }, registry)).toBeNull();
    });

    it('an object the package does not touch is left to the deployment', () => {
        expect(typeOf({ id: APP, objects: [] }, registryWith(['com.acme.other', berth('date'), 'own']))).toBeUndefined();
        expect(typeOf({ id: APP })).toBeUndefined();
    });

    it('fields an extension adds: delivered, installed, and replaced by the version that drops them', () => {
        const other: [string, any, 'own'] = ['com.acme.other', { name: 'berth', label: 'Berth', fields: {} }, 'own'];
        const extension = { extend: 'berth', fields: due('date') };
        expect(typeOf({ id: APP, objectExtensions: [extension] }, registryWith(other))).toBe('date');
        const extended = registryWith(other, [APP, { name: 'berth', fields: due('date') }, 'extend']);
        expect(typeOf({ id: APP }, extended)).toBe('no field');
        expect(typeOf({ id: 'com.acme.other', objects: [{ name: 'berth', fields: {} }] }, extended)).toBe('date');
    });

    it('a body the environment keeps of the object goes on serving after the install', () => {
        const registry = registryWith([APP, berth('date'), 'own']);
        registry.registerObject(berth('datetime') as any, undefined, undefined, 'overlay' as any);
        expect(typeOf({ id: APP, objects: [berth('date')] }, registry)).toBe('datetime');
        expect((registry.getObject('berth') as any).fields.due.type).toBe('datetime');
    });
});

type Handler = (c: any) => Promise<any>;

/** One install on a kernel whose services are the door's own minimum and `extra`. */
async function install(dir: string, extra: Record<string, unknown>, body: Record<string, unknown>, url = 'http://localhost:3000/x') {
    const routes = new Map<string, Handler>();
    const put = (method: string) => (p: string, h: Handler) => routes.set(`${method} ${p}`, h);
    const hooks = new Map<string, () => Promise<void>>();
    const registered: unknown[] = [];
    const syncSchemas = vi.fn(async () => undefined);
    const known: Record<string, unknown> = {
        'http-server': { getRawApp: () => ({ get: put('GET'), post: put('POST'), delete: put('DELETE') }) },
        manifest: { register: (m: unknown) => registered.push(m) },
        auth: installerAuthService(),
        objectql: withInstallerGrants({
            syncSchemas,
            manifests: new Map(),
            registry: { getAllPackages: () => [], getPackage: () => undefined, getObjectOwner: () => undefined, getObjectContributors: () => [] },
        }),
        metadata: { get: async () => undefined },
        ...extra,
    };
    await new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir }).start({
        hook: (event: string, h: () => Promise<void>) => hooks.set(event, h),
        getService: (name: string) => {
            if (known[name] === undefined) throw new Error(`no ${name}`);
            return known[name];
        },
        registerService: (name: string, svc: unknown) => { known[name] = svc; },
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    } as never);
    await hooks.get('kernel:ready')?.();
    const answer = await routes.get('POST /api/v1/marketplace/install-local')!({
        req: { url, raw: new Request(url), json: async () => body, param: () => undefined },
        json: (payload: unknown, status = 200) => ({ payload, status }),
    });
    return { answer, registered, syncSchemas, ledger: readdirSync(dir) };
}

describe('install-local 1c-flows: the door', () => {
    let dir: string;
    beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'mil-flows-')); });
    afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
    const manifest = (...flows: unknown[]) => ({ id: APP, version: '1.0.0', namespace: 'port', flows });

    it.each([['an install', {}], ['a dry run', { dryRun: true }]])('%s is refused 422, and nothing is registered, synced or ledgered', async (_case, options) => {
        const out = await install(dir, { automation }, { manifest: manifest(broken('port_sync')), ...options });
        expect(out.answer.status, JSON.stringify(out.answer.payload)).toBe(422);
        expect(out.answer.payload.error).toMatchObject({ code: 'INVALID_METADATA', details: { failedItem: { type: 'flow', name: 'port_sync' } } });
        expect(out.registered).toEqual([]);
        expect(out.syncSchemas).not.toHaveBeenCalled();
        expect(out.ledger).toEqual([]);
    });

    it('CONTROL: a package whose flows all register installs', async () => {
        const out = await install(dir, { automation }, { manifest: manifest(good('port_sync')) });
        expect(out.answer.status, JSON.stringify(out.answer.payload)).toBe(200);
        expect(out.registered).toHaveLength(1);
    });

    it('without an automation service the package installs as before', async () => {
        const out = await install(dir, {}, { manifest: manifest(broken('port_sync')) });
        expect(out.answer.status, JSON.stringify(out.answer.payload)).toBe(200);
        expect(out.registered).toHaveLength(1);
    });
});
