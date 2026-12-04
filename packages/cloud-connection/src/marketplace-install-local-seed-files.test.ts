// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * install-local's own seed load stores a seed file (`seedFile(path)` in a
 * file field) through the kernel's `field-files` service, as the runtime's
 * boot seed does: the row that names the file lands, with the stored file's
 * id in the field. A loader built without that service refuses every such
 * row ("this load has no file service to store it with"), and every
 * reference to it stays empty, even on a server that composes the storage
 * service.
 *
 * And the install answer's `seeded` report carries what the console needs to
 * say what did not load: `errors`, `errorSample`, `droppedRefs` and the
 * loader's `errorList`.
 *
 * Real here: `SeedLoaderService` (`@objectstack/runtime`), over an in-memory
 * engine and an in-memory `field-files` service.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// The first load of the runtime's dist paid at module top, never inside a
// clocked `it` (`scripts/check-test-source-alias.mjs`): the plugin reaches the
// seed loader through a dynamic `import()`.
import '@objectstack/runtime';
import { FIELD_FILE_SERVICE } from '@objectstack/spec/contracts';
import { seedFile } from '@objectstack/spec/data';
import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import { installerAuthService, withInstallerGrants } from './install-local-principal.fixtures.js';

type Row = Record<string, any>;
type Handler = (c: any) => Promise<any>;

const ROUTE = '/api/v1/marketplace/install-local';

/** Field equality only; anything else is refused rather than misread. */
function rowMatches(row: Row, where: Record<string, unknown> = {}): boolean {
    return Object.entries(where).every(([k, v]) => {
        if (k.startsWith('$')) throw new Error(`engine double: unsupported combinator ${k}`);
        if (v !== null && typeof v === 'object') throw new Error(`engine double: unsupported value operator on ${k}`);
        return (row[k] ?? null) === (v ?? null);
    });
}

function createEngine(store: Record<string, Row[]>) {
    let next = 0;
    const engine: any = {
        syncSchemas: async () => undefined,
        async find(object: string, query?: any) {
            let rows = (store[object] ?? []).filter((r) => rowMatches(r, query?.where));
            if (typeof query?.limit === 'number') rows = rows.slice(0, query.limit);
            return rows.map((r) => ({ ...r }));
        },
        async findOne(object: string, query?: any) {
            return (store[object] ?? []).find((r) => rowMatches(r, query?.where)) ?? null;
        },
        async insert(object: string, data: any) {
            const mint = (d: Row) => ({ id: d.id ?? `gen_${object}_${++next}`, ...d });
            const rows = Array.isArray(data) ? data.map(mint) : [mint(data)];
            (store[object] ??= []).push(...rows);
            return Array.isArray(data) ? rows.map((r) => ({ ...r })) : { ...rows[0] };
        },
        async update(object: string, data: any) {
            const table = store[object] ?? [];
            const at = table.findIndex((r) => r.id === data?.id);
            if (at < 0) return null;
            table[at] = { ...table[at], ...data };
            return { ...table[at] };
        },
        async count(object: string, query?: any) {
            return (await engine.find(object, query)).length;
        },
        async aggregate() {
            return [];
        },
    };
    return engine;
}

/** An in-memory `field-files` service: stores, describes and claims. */
function createFieldFiles() {
    const files = new Map<string, Row>();
    let next = 0;
    return {
        files,
        service: {
            storeFile: vi.fn(async (input: any) => {
                const fileId = `file-${++next}`;
                files.set(fileId, {
                    fileId, name: input.filename, mimeType: input.mimeType, status: 'pending', owner: null,
                    metadata: { ...(input.metadata ?? {}) },
                });
                return { fileId, size: input.data.byteLength };
            }),
            describeFiles: vi.fn(async (ids: readonly string[]) => {
                const found = new Map<string, Row>();
                for (const id of ids) if (files.has(id)) found.set(id, structuredClone(files.get(id)!));
                return found;
            }),
            claimFiles: vi.fn(async (slot: Row, fileIds: readonly string[]) => {
                for (const id of fileIds) Object.assign(files.get(id)!, { owner: { ...slot }, status: 'committed' });
            }),
        },
    };
}

const METADATA_OBJECTS: Record<string, any> = {
    sf_contract: {
        name: 'sf_contract', label: 'Contract',
        fields: { name: { type: 'text', label: 'Name' }, signed_copy: { type: 'file', label: 'Signed copy' } },
    },
    sf_order: {
        name: 'sf_order', label: 'Order',
        fields: { name: { type: 'text', label: 'Name' }, contract: { type: 'lookup', reference: 'sf_contract' } },
    },
};

function bundled(bytes: string) {
    const buffer = Buffer.from(bytes);
    return {
        contentType: 'application/pdf',
        size: buffer.byteLength,
        sha256: createHash('sha256').update(buffer).digest('hex'),
        data: buffer.toString('base64'),
    };
}

/** A package whose contract names a seed file, and an order that links to it. */
const PACKAGE = {
    id: 'com.example.sfsuite',
    name: 'Seed files suite',
    version: '1.0.0',
    type: 'app',
    objects: [METADATA_OBJECTS.sf_contract, METADATA_OBJECTS.sf_order],
    data: [
        {
            object: 'sf_contract',
            externalId: 'name',
            records: [
                { name: 'C-1', signed_copy: seedFile('assets/c1.pdf') },
                { name: 'C-2' },
            ],
            files: { 'assets/c1.pdf': bundled('%PDF signed') },
        },
        { object: 'sf_order', externalId: 'name', records: [{ name: 'SO-1', contract: 'C-1' }] },
    ],
};

function makeC(reqBody: any) {
    const json = vi.fn((payload: any, status?: number) => ({ payload, status: status ?? 200 }));
    return {
        req: {
            url: `http://localhost:3000${ROUTE}`,
            raw: new Request(`http://localhost:3000${ROUTE}`),
            json: async () => reqBody,
            param: () => undefined,
            header: () => undefined,
            query: () => undefined,
        },
        json,
    };
}

let dir: string;
let store: Record<string, Row[]>;
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mil-seed-files-'));
    store = {};
});
afterEach(() => { rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

/** One runtime; `fieldFiles` registers the `field-files` service, as a server composing service-storage does. */
async function boot(opts: { fieldFiles?: ReturnType<typeof createFieldFiles> } = {}) {
    const routes = new Map<string, Handler>();
    const rawApp = {
        get: (p: string, h: Handler) => routes.set(`GET ${p}`, h),
        post: (p: string, h: Handler) => routes.set(`POST ${p}`, h),
        delete: (p: string, h: Handler) => routes.set(`DELETE ${p}`, h),
    };
    const services: Record<string, any> = {
        manifest: { register: vi.fn() },
        auth: installerAuthService(),
        objectql: withInstallerGrants(createEngine(store)),
        metadata: {
            getObject: async (name: string) => METADATA_OBJECTS[name],
            listObjects: async () => Object.values(METADATA_OBJECTS),
            get: async (_type: string, name: string) => METADATA_OBJECTS[name],
            list: async () => [],
        },
        ...(opts.fieldFiles ? { [FIELD_FILE_SERVICE]: opts.fieldFiles.service } : {}),
    };
    const hooks = new Map<string, any>();
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const ctx = {
        hook: (e: string, h: any) => hooks.set(e, h),
        getService: (name: string) => {
            if (name === 'http-server') return { getRawApp: () => rawApp };
            const svc = services[name];
            if (svc === undefined) throw new Error(`no ${name}`);
            return svc;
        },
        registerService: (name: string, svc: unknown) => { services[name] = svc; },
        logger,
    };
    const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir });
    await plugin.start(ctx as any);
    await hooks.get('kernel:ready')?.();
    const install = async (manifest: unknown) => {
        const res = await routes.get(`POST ${ROUTE}`)!(makeC({ manifest }));
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        return res.payload.data.seeded;
    };
    return { install };
}

describe('install-local stores seed files through the field-files service', () => {
    it('the row naming a seed file lands with the stored file, and the link to it resolves', async () => {
        const fieldFiles = createFieldFiles();
        const rt = await boot({ fieldFiles });

        const seeded = await rt.install(PACKAGE);

        expect(seeded).toMatchObject({ mode: 'inline', inserted: 3, errors: 0 });
        const c1 = (store.sf_contract ?? []).find((r) => r.name === 'C-1');
        expect(c1?.signed_copy).toBe('file-1');
        expect(fieldFiles.files.get('file-1')).toMatchObject({ status: 'committed', owner: { object: 'sf_contract', field: 'signed_copy', recordId: c1?.id } });
        expect((store.sf_order ?? [])[0]?.contract).toBe(c1?.id);
    });

    it('a reinstall writes nothing and says so: every row skipped, none inserted, no new file', async () => {
        const fieldFiles = createFieldFiles();
        const rt = await boot({ fieldFiles });
        await rt.install(PACKAGE);

        const again = await rt.install(PACKAGE);

        expect(again).toMatchObject({ mode: 'inline', inserted: 0, updated: 0, skipped: 3, errors: 0 });
        expect(fieldFiles.service.storeFile).toHaveBeenCalledTimes(1);
    });

    it('CONTROL: a runtime with no field-files service refuses the row, and the answer carries the failures', async () => {
        const rt = await boot();

        const seeded = await rt.install(PACKAGE);

        expect(store.sf_contract?.map((r) => r.name)).toEqual(['C-2']);
        expect(seeded).toMatchObject({ mode: 'inline', inserted: 2 });
        expect(seeded.errors).toBeGreaterThanOrEqual(2);
        expect(seeded.errorSample).toMatch(/no file service/);
        expect(seeded.errorList.map((e: any) => e.message)).toEqual(expect.arrayContaining([
            expect.stringMatching(/sf_contract\.signed_copy names seedFile\('assets\/c1\.pdf'\)/),
            expect.stringMatching(/sf_order\.contract/),
        ]));
    });
});
