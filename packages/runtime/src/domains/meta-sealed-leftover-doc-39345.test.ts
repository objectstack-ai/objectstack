// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#39345, ruling 7380913307 (B), ADR-0131 D6, ADR-0146 D3] A package-less
// stored `doc` row whose name one enabled package later ships is that holder's
// unserved leftover. Two boots over one database: the row is stored on a boot
// where no package ships the name, then a restart installs the holder.
//
// Pinned on the second boot:
//  - the boot census `metadata_sealed_overlay_unserved` names the row, names
//    the holder's paired customization package (`ID.custom`) as the place to
//    save the change as a declared override, says the row stays at rest, and
//    prescribes no delete;
//  - the bare read serves the holder's doc;
//  - the delete naming no package is refused `403 NOT_OVERRIDABLE` (sealed
//    against removal) in process (`protocol.deleteMetaItem`) and over HTTP
//    (`RestServer`'s `DELETE /api/v1/meta/:type/:name` handler), as the step-18
//    entry `package-less-row-exact-address-by-type-class` declares, and the
//    row stays stored, unchanged, after each.
//
// FROM (origin/main 8feef8225, this rig, measured): the census line ended
// "To keep the change, re-express it as a new item under a new name (a
// linkage-free clone of the managed item), then delete the stored row;
// otherwise delete the stored row." That delete answered 403 on both doors.
//
// Booted the way `createStandaloneStack` composes a compiled artifact, as the
// sibling `meta-bare-read-own-envelope-38659.test.ts` rig is, on a file-backed
// SQLite so the second boot reads what the first stored.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel } from '@objectstack/core';
import { MetadataPlugin } from '@objectstack/metadata';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { RestServer } from '@objectstack/rest';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import { AppPlugin } from '../app-plugin.js';
import { loadArtifactBundle } from '../load-artifact-bundle.js';

const CALLER = { userId: 'u_sealed_leftover', tenantId: 'org_qa', isSystem: true, positions: [], permissions: [], systemPermissions: ['manage_metadata'] };
const HOLDER = 'com.qa.alpha';
const NAME = 'shared_doc';
const ROW_BODY = { name: NAME, label: 'environment doc', content: '# env' };

interface Booted { kernel: ObjectKernel; engine: ObjectQL }

async function boot(root: string, ships: boolean): Promise<Booted> {
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    const engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(root, 'db.sqlite') }, useNullAsDefault: true }) as any, true);
    const artifact = join(root, 'objectstack.json');
    writeFileSync(artifact, JSON.stringify({
        manifest: { id: 'com.qa.host', name: 'host', version: '0.0.1', type: 'app' },
        objects: [], views: [], apps: [], flows: [], requires: [],
        packages: [{
            manifest: {
                id: HOLDER, name: 'alpha', namespace: 'alpha', version: '1.0.0', type: 'app',
                docs: ships ? [{ name: NAME, label: 'alpha doc', content: '# alpha' }] : [],
            },
        }],
    }));
    await kernel.use(new MetadataPlugin({ watch: false, artifactWatch: false, artifactSource: { mode: 'local-file', path: artifact }, rootDir: root } as any));
    await kernel.use(new ObjectQLPlugin({ ql: engine }));
    const bundle = await loadArtifactBundle(artifact, { tag: '[#39345 rig]', unwrapEnvelope: true });
    await kernel.use(new AppPlugin(bundle, undefined, { skipSeedData: true, securityMetadataRegistrar: 'artifact-door' }));
    await kernel.bootstrap();
    await engine.syncSchemas();
    return { kernel, engine };
}

/** The delete naming no package on `RestServer`, through its registered handler. */
async function restDelete(booted: Booted) {
    const noop = () => {};
    const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
    const rest: any = new RestServer(server as any, booted.kernel.getService('protocol') as any, { api: { requireAuth: false } } as any);
    rest.resolveExecCtx = async () => ({ ...CALLER });
    rest.objectQLProvider = async () => booted.engine;
    rest.metadataServiceProvider = async () => booted.kernel.getService('metadata');
    rest.registerRoutes();
    const handler = rest.getRoutes().find((r: any) => r.method === 'DELETE' && r.path === '/api/v1/meta/:type/:name')?.handler;
    expect(handler, 'precondition: RestServer registers DELETE /meta/:type/:name').toBeTruthy();
    const res: any = { statusCode: 200, body: undefined };
    res.status = (code: number) => { res.statusCode = code; return res; };
    res.json = (out: unknown) => { res.body = out; return res; };
    res.header = () => res; res.setHeader = noop; res.send = () => res; res.end = () => res;
    await handler({ method: 'DELETE', path: `/api/v1/meta/doc/${NAME}`, params: { type: 'doc', name: NAME }, headers: {}, query: {} }, res);
    const code = res.body?.error && typeof res.body.error === 'object' ? res.body.error.code : res.body?.code;
    return { status: res.statusCode as number, code };
}

/** The stored rows of the name: package binding, state and body. */
async function storedRows(booted: Booted) {
    const rows = await booted.engine.find('sys_metadata', { where: { type: 'doc', name: NAME }, context: { isSystem: true } } satisfies EngineQueryOptions) as any[];
    return rows.map((r) => ({
        packageId: r.package_id ?? null,
        state: r.state,
        body: typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata,
    }));
}

const AT_REST = [{ packageId: null, state: 'active', body: ROW_BODY }];

describe('[#39345] a package-less doc row beside one enabled holder: the census names the pair, the delete stays sealed', () => {
    let root: string;
    let booted: Booted | undefined;
    let census: string[] = [];

    beforeAll(async () => {
        root = mkdtempSync(join(tmpdir(), 'os-sealed-leftover-doc-'));
        const first = await boot(root, false);
        await first.engine.insert('sys_metadata', {
            type: 'doc', name: NAME, namespace: 'default', package_id: null, scope: 'platform', strategy: 'merge', state: 'active', version: 1,
            metadata: JSON.stringify(ROW_BODY),
        }, { context: { isSystem: true } } as any);
        await first.kernel.shutdown();
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            booted = await boot(root, true);
            census = warn.mock.calls.map((c) => String(c[0])).filter((line) => line.includes('[metadata_sealed_overlay_unserved]'));
        } finally {
            warn.mockRestore();
        }
    }, 120_000);

    afterAll(async () => {
        if (booted && booted.kernel.getState() === 'running') await booted.kernel.shutdown();
        rmSync(root, { recursive: true, force: true });
    });

    it('the census names the row and the holder\'s pair as where the change belongs, and prescribes no delete', () => {
        expect(census).toHaveLength(1);
        const line = census[0]!;
        expect(line).toContain(`doc×1 (${NAME})`);
        expect(line).toContain(`doc ${NAME} in ${HOLDER}.custom (overrides: { package: '${HOLDER}', basedOn: '1.0.0' })`);
        expect(line).toContain('declared override');
        expect(line).toContain('stays at rest');
        expect(line).not.toContain('delete the stored row');
    });

    it('the bare read serves the holder\'s doc', async () => {
        const protocol = booted!.kernel.getService<any>('protocol');
        expect((await protocol.getMetaItem({ type: 'doc', name: NAME }))?.item?.label).toBe('alpha doc');
        expect(await storedRows(booted!)).toEqual(AT_REST);
    });

    it('in process: the delete naming no package is refused 403 NOT_OVERRIDABLE and the row stays at rest', async () => {
        const protocol = booted!.kernel.getService<any>('protocol');
        const outcome = await protocol.deleteMetaItem({ type: 'doc', name: NAME }).then(
            () => ({ ok: true }),
            (e: any) => ({ ok: false, code: e?.code, status: e?.status }),
        );
        expect(outcome).toEqual({ ok: false, code: 'NOT_OVERRIDABLE', status: 403 });
        expect(await storedRows(booted!)).toEqual(AT_REST);
    });

    it('over HTTP: DELETE /api/v1/meta/doc/NAME is refused 403 NOT_OVERRIDABLE and the row stays at rest', async () => {
        expect(await restDelete(booted!)).toEqual({ status: 403, code: 'NOT_OVERRIDABLE' });
        expect(await storedRows(booted!)).toEqual(AT_REST);
    });
});
