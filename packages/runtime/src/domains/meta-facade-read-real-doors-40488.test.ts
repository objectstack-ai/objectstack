// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#40488] What `kernel.getService('metadata').get('doc', NAME)` answers through
// the package doors an administrator uses on a running server, driven here as
// the dispatcher serves them: `PATCH /packages/ID/disable`, `/enable` and
// `DELETE /packages/ID`. The install-local door (install and uninstall of a
// marketplace package) lives in `@objectstack/cloud-connection`, which depends
// on this package, so its half is pinned on the real HTTP stack in
// `packages/qa/dogfood/test/metadata-facade-doc-install-doors-40488.dogfood.test.ts`.
//
// MEASURED (both files, origin/main 9c5ef07a): the metadata service holds the
// docs of the artifact this server BOOTED, keyed by name alone (`doc` is no
// `PACKAGE_SLOTTED_METADATA_TYPES` member, so the holder registered last wins),
// and no package door writes to it: not an install, an enable, a disable or an
// uninstall. It never holds the environment's stored row either. So it is right
// exactly where one enabled package of the booted artifact holds the name, and
// those are the rows its answer is pinned on below.
//
// Everywhere else its answer is a package's that is disabled, or nothing for an
// installed one. ⛔ That answer is not pinned: it is reported on the card, not a
// contract. What is pinned there is the CONTROL: the read doors, which consult
// the metadata service before the registry, never serve that copy.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel } from '@objectstack/core';
import { MetadataPlugin } from '@objectstack/metadata';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { resolveThrownHttpError } from '@objectstack/types';
import type { IMetadataService } from '@objectstack/spec/contracts';
import { HttpDispatcher } from '../http-dispatcher.js';
import { AppPlugin } from '../app-plugin.js';
import { loadArtifactBundle } from '../load-artifact-bundle.js';

const CALLER = { userId: 'u_admin', tenantId: 'org_qa', isSystem: false, positions: [], permissions: [], systemPermissions: ['manage_metadata', 'studio.access', 'setup.access'] };
const HOST = 'com.qa.host';
const ALPHA = 'com.qa.alpha';
/** Registered after alpha: a name both ship is beta's in the metadata service. */
const BETA = 'com.qa.beta';
const NAME = 'shared_doc';
const labelOf = (id: string) => `${id.split('.').pop()} doc`;

/** A module of the booted app: the one kind of booted package the disable door admits (#28117). */
const moduleBody = (id: string, ships: readonly string[]) => ({
    manifest: {
        id, name: id.split('.').pop(), namespace: id.split('.').pop(), version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' },
        docs: ships.includes(id) ? [{ name: NAME, label: labelOf(id), content: `# ${labelOf(id)}` }] : [],
    },
});

interface Rig { kernel: ObjectKernel; engine: ObjectQL; dispatcher: HttpDispatcher; root: string }

/** The kernel `createStandaloneStack` composes for a compiled artifact, and the dispatcher over it. */
async function boot(ships: readonly string[]): Promise<Rig> {
    const root = mkdtempSync(join(tmpdir(), 'os-meta-facade-doors-'));
    const engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as any, true);
    const artifact = join(root, 'objectstack.json');
    const host = { id: HOST, name: 'host', namespace: 'host', version: '1.0.0', type: 'app' };
    writeFileSync(artifact, JSON.stringify({
        manifest: host, objects: [], views: [], apps: [], flows: [], requires: [],
        packages: [{ manifest: host }, moduleBody(ALPHA, ships), moduleBody(BETA, ships)],
    }));
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    await kernel.use(new MetadataPlugin({ watch: false, artifactWatch: false, artifactSource: { mode: 'local-file', path: artifact }, rootDir: root } as any));
    await kernel.use(new ObjectQLPlugin({ ql: engine }));
    await kernel.use(new AppPlugin(await loadArtifactBundle(artifact, { tag: '[#40488 rig]', unwrapEnvelope: true }), undefined, { skipSeedData: true, securityMetadataRegistrar: 'artifact-door' }));
    await kernel.bootstrap();
    await engine.syncSchemas();
    const dispatcher = new HttpDispatcher(kernel as any, undefined, { enforceProjectMembership: false });
    (dispatcher as any).timedResolveExecutionContext = async () => ({ ...CALLER });
    return { kernel, engine, dispatcher, root };
}

/** One request through the dispatcher's routes, answered as the wire answers it. */
async function http(rig: Rig, method: string, path: string, query: Record<string, string> = {}) {
    try {
        const request = new Request(`http://localhost/api/v1${path}`, { method });
        const out: any = await rig.dispatcher.dispatch(method, path, undefined, query, { request } as any, '/api/v1');
        const body = out.response?.body;
        return { status: out.response?.status as number, code: body?.error?.code as string | undefined, data: body?.data };
    } catch (e) {
        const thrown = resolveThrownHttpError(e);
        return { status: thrown.status, code: thrown.code, data: undefined };
    }
}

/** An administrator's package act that must land. */
async function act(rig: Rig, verb: 'enable' | 'disable', id: string) {
    const answer = await http(rig, 'PATCH', `/packages/${id}/${verb}`);
    expect(answer.status, `${verb} ${id}: ${JSON.stringify(answer)}`).toBe(200);
}

/** Whose doc the read doors serve: the plain read and its `/published` twin, each its status or its label. */
async function served(rig: Rig, packageId?: string) {
    const query: Record<string, string> = packageId ? { package: packageId } : {};
    const plain = await http(rig, 'GET', `/meta/doc/${NAME}`, query);
    return plain.status === 200 ? plain.data?.item?.label : plain.status;
}
async function published(rig: Rig) {
    const answer = await http(rig, 'GET', `/meta/doc/${NAME}/published`);
    return answer.status === 200 ? answer.data?.label : answer.status;
}

/**
 * The metadata service answers `holder`'s doc, and it is the service that was
 * asked: its body is its own copy, never the engine registry's entry, so a read
 * that went to the registry instead reds here.
 */
async function expectFacade(rig: Rig, holder: string, when: string) {
    const facade = await rig.kernel.getService<IMetadataService>('metadata').get('doc', NAME) as { label?: unknown; _packageId?: unknown } | undefined;
    expect([when, facade?.label, facade?._packageId]).toEqual([when, labelOf(holder), holder]);
    expect(facade, `${when}: the metadata service's own copy`).not.toBe(rig.engine.registry.getItem('doc', NAME, holder));
}

/** The environment's package-less stored row of the name, hydrated as the boot hydrates it. */
async function layStoredRow(rig: Rig) {
    await rig.engine.insert('sys_metadata', {
        type: 'doc', name: NAME, namespace: 'default', package_id: null, scope: 'platform', strategy: 'merge', state: 'active', version: 1,
        metadata: JSON.stringify({ name: NAME, label: 'environment doc', content: '# env' }),
    }, { context: { isSystem: true } } as any);
    const load = await rig.kernel.getService<any>('protocol').loadMetaFromDb();
    expect(load.errors, 'the boot hydration').toBe(0);
}

describe('[#40488] the metadata facade\'s doc read through the package doors of a running server', () => {
    const live: Rig[] = [];
    const osHome = process.env.OS_HOME;
    let home: string;
    const rigFor = async (ships: readonly string[], row: boolean) => {
        const rig = await boot(ships);
        live.push(rig);
        if (row) await layStoredRow(rig);
        return rig;
    };

    // The disable door records its choice under OS_HOME, never this machine's.
    beforeAll(() => {
        home = mkdtempSync(join(tmpdir(), 'os-meta-facade-home-'));
        process.env.OS_HOME = home;
    });

    afterAll(async () => {
        for (const rig of live) {
            if (rig.kernel.getState() === 'running') await rig.kernel.shutdown();
            rmSync(rig.root, { recursive: true, force: true });
        }
        if (osHome === undefined) delete process.env.OS_HOME;
        else process.env.OS_HOME = osHome;
        rmSync(home, { recursive: true, force: true });
    });

    const ROW = [{ beside: 'no stored row', row: false }, { beside: 'a package-less stored row', row: true }];

    it.each(ROW)('one holder, $beside: the facade answers the enabled holder\'s doc at boot, after an enable and after a refused uninstall; disabled, the doors answer 404', async ({ row }) => {
        const rig = await rigFor([ALPHA], row);
        await expectFacade(rig, ALPHA, 'at boot');
        expect([await served(rig), await published(rig)]).toEqual([labelOf(ALPHA), labelOf(ALPHA)]);

        await act(rig, 'disable', ALPHA);
        // CONTROL. The facade still holds the disabled package's body here (reported, not pinned).
        expect([await served(rig), await served(rig, ALPHA), await published(rig)], 'disabled').toEqual([404, 404, 404]);

        await act(rig, 'enable', ALPHA);
        await expectFacade(rig, ALPHA, 'after the enable');
        expect([await served(rig), await published(rig)], 'after the enable').toEqual([labelOf(ALPHA), labelOf(ALPHA)]);

        // The uninstall door refuses a package the deployment ships, so no
        // administrator can uninstall a holder the metadata service holds.
        const refused = await http(rig, 'DELETE', `/packages/${ALPHA}`);
        expect([refused.status, refused.code]).toEqual([422, 'WRITABLE_PACKAGE_REQUIRED']);
        await expectFacade(rig, ALPHA, 'after the refused uninstall');
        expect(await served(rig)).toBe(labelOf(ALPHA));
    }, 120_000);

    it.each(ROW)('CONTROL two holders, $beside: whichever is disabled, the read doors answer the enabled one\'s doc, never the copy the facade holds', async ({ row }) => {
        const rig = await rigFor([ALPHA, BETA], row);
        const both = row ? 'environment doc' : 409;
        const expectBoth = async (when: string) => expect([when, await served(rig), await served(rig, ALPHA), await served(rig, BETA), await published(rig)])
            .toEqual([when, both, labelOf(ALPHA), labelOf(BETA), both]);
        await expectBoth('at boot');
        for (const [off, on] of [[BETA, ALPHA], [ALPHA, BETA]] as const) {
            await act(rig, 'disable', off);
            expect([off, await served(rig), await served(rig, on), await served(rig, off), await published(rig)], `${off} disabled`)
                .toEqual([off, labelOf(on), labelOf(on), 404, labelOf(on)]);
            await act(rig, 'enable', off);
            await expectBoth(`${off} enabled again`);
        }
    }, 120_000);
});
