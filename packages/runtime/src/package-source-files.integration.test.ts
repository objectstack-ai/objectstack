// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A package whose published definitions are the project's own files
 * (`engine.packageSourceFiles`), through the doors Studio uses, on the
 * composition `os dev` serves.
 *
 * The files themselves are the CLI's (`packages/cli/src/studio-files/`). Here
 * the host is a record of what it was asked, and it serves what it was given by
 * registering the package again, as a reload does. Every case has the same
 * question behind it: is anything published left in `sys_metadata`?
 */

import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PackageSourceRefusal, type PackageSourceChange, type PackageSourceFiles } from '@objectstack/metadata-protocol';
import type { ObjectQL } from '@objectstack/objectql';
import { Runtime } from './runtime.js';
import { createStandaloneStack } from './standalone-stack.js';
import { HttpDispatcher } from './http-dispatcher.js';

// Pay the first transform of what the boot imports dynamically at module load
// (`scripts/check-test-source-alias.mjs`).
import '@objectstack/metadata';
import '@objectstack/objectql';
import '@objectstack/service-datasource';

const BOOT_TIMEOUT = 90_000;
const PROJECT = 'com.test.desk';
const PACKAGE = 'com.test.leave';
const OBJECT = 'leave_request';
const MANIFEST = { id: PACKAGE, name: 'Leave', version: '0.1.0', type: 'app', namespace: 'leave' };
const REQUEST = { name: OBJECT, label: 'Leave Request', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' }, days: { type: 'number', label: 'Days' } } };
const ALL = { name: `${OBJECT}.all`, object: OBJECT, viewKind: 'list', label: 'All', config: { type: 'grid', data: { provider: 'object', object: OBJECT }, columns: ['name'] } };
const APP = { name: 'leave_app', label: 'Leave', navigation: [] };

const admin = (): any => ({
    request: {},
    environmentId: undefined,
    executionContext: { userId: 'u_admin', isSystem: false, systemPermissions: ['manage_metadata', 'studio.access', 'setup.access'] },
});

/** A host that keeps packages in memory and serves them as a reload of the artifact would. */
class RecordingFiles implements PackageSourceFiles {
    readonly calls: string[] = [];
    readonly drafts: string[] = [];
    readonly bodies = new Map<string, Map<string, any>>();
    changes: PackageSourceChange[] = [];
    refuse?: PackageSourceRefusal;
    beforePublish?: () => Promise<void>;
    constructor(private readonly engine: ObjectQL) {}
    holds(id: string): boolean { return this.bodies.has(id); }
    hasItem(id: string, item: { type: string; name: string }): boolean { return this.bodies.get(id)?.has(`${item.type}/${item.name}`) ?? false; }
    directoryOf(id: string): string { return `packages/${id}`; }
    async draftSaved(_id: string, item: { type: string; name: string }, first: boolean): Promise<void> { this.drafts.push(`${item.type}/${item.name}${first ? ' first' : ''}`); }
    async create(manifest: any): Promise<void> {
        this.calls.push(`create ${manifest.id}`);
        this.bodies.set(manifest.id, new Map());
        this.serve(manifest.id);
    }
    async publish(change: PackageSourceChange): Promise<void> {
        await this.beforePublish?.();
        if (this.refuse) throw this.refuse;
        this.changes.push(change);
        const items = this.bodies.get(change.packageId)!;
        for (const item of change.items) items.set(`${item.type}/${item.name}`, item.body);
        for (const item of change.removed) {
            items.delete(`${item.type}/${item.name}`);
            if (item.type === 'object') this.engine.registry.unregisterObject(item.name);
        }
        this.serve(change.packageId);
    }
    private serve(id: string): void {
        const of = (type: string): any[] => [...this.bodies.get(id)!].filter(([key]) => key.startsWith(`${type}/`)).map(([, body]) => body);
        this.engine.registerApp({
            ...MANIFEST, id, objects: of('object'), apps: of('app'),
            views: of('view').map((v) => ({ object: v.object, listViews: { [v.name.slice(v.object.length + 1)]: { ...v.config, label: v.label } } })),
        }, { packageIds: [PROJECT, id] }, 'code');
    }
}

describe('a package kept as project files', () => {
    const dirs: string[] = [];
    const kernels: any[] = [];
    afterEach(async () => {
        for (const kernel of kernels.splice(0)) await kernel.shutdown().catch(() => {});
        for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
    });

    async function boot(options: { files: boolean }) {
        const dir = mkdtempSync(join(tmpdir(), 'os-package-files-'));
        dirs.push(dir);
        const artifactPath = join(dir, 'objectstack.json');
        writeFileSync(artifactPath, JSON.stringify({ manifest: { id: PROJECT, name: 'desk', type: 'app', version: '1.0.0', namespace: 'desk' } }));
        const stack = await createStandaloneStack({ artifactPath, projectRoot: dir, databaseUrl: ':memory:', skipSeedData: true, runPlatformMigrations: false });
        const kernel = new Runtime({ cluster: false }).getKernel();
        kernels.push(kernel);
        for (const plugin of stack.plugins) await kernel.use(plugin as any);
        await kernel.bootstrap();
        const engine = kernel.getService<ObjectQL>('objectql');
        const files = new RecordingFiles(engine);
        if (options.files) engine.packageSourceFiles = files;
        const dispatcher = new HttpDispatcher(kernel as any);
        const answer = async (run: Promise<any>): Promise<{ status: number; body: any }> => {
            const { response } = await run;
            return { status: response?.status, body: response?.body };
        };
        const packages = (path: string, method: string, body?: unknown) => answer(dispatcher.handlePackages(path, method, body as any, {}, admin()) as any);
        const meta = (method: string, type: string, name: string, body?: unknown, query: Record<string, string> = { package: PACKAGE }) =>
            answer(dispatcher.handleMetadata(`/${type}/${name}`, admin(), method, body as any, query) as any);
        return {
            engine, files, packages, meta,
            protocol: kernel.getService('protocol') as any,
            draft: async (type: string, body: { name: string }, query: Record<string, string> = { package: PACKAGE }) => {
                const saved = await meta('PUT', type, body.name, body, { ...query, mode: 'draft' });
                expect(saved.status, JSON.stringify(saved.body)).toBe(200);
            },
            // The dispatcher has no delete of one item; the REST server's calls this.
            remove: (type: string, name: string, packageId?: string) =>
                (kernel.getService('protocol') as any).deleteMetaItem({ type, name, ...(packageId ? { packageId } : {}) }),
            publishAll: async () => (await packages(`/${PACKAGE}/publish-drafts`, 'POST', {})).body.data,
            rows: async (): Promise<string[]> => (await engine.find('sys_metadata', { where: { package_id: PACKAGE }, context: { isSystem: true } }))
                .map((row: any) => `${row.state} ${row.type}/${row.name}`).sort(),
        };
    }
    type Server = Awaited<ReturnType<typeof boot>>;
    async function published(server: Server): Promise<void> {
        await server.packages('', 'POST', { manifest: MANIFEST });
        for (const [type, body] of [['object', REQUEST], ['view', ALL], ['app', APP]] as const) await server.draft(type, body);
        expect(await server.publishAll()).toMatchObject({ outcome: 'published', publishedCount: 3 });
    }

    it('is created, published, edited and emptied without one published definition being stored', async () => {
        const server = await boot({ files: true });
        const { files } = server;
        expect((await server.packages('', 'POST', { manifest: MANIFEST })).status).toBe(201);
        expect(files.calls).toEqual([`create ${PACKAGE}`]);
        await server.draft('object', REQUEST);
        await server.draft('object', REQUEST);
        await server.draft('view', ALL);
        expect(files.drafts).toEqual([`object/${OBJECT} first`, `object/${OBJECT}`, `view/${ALL.name} first`]);
        expect(await server.rows()).toEqual([`draft object/${OBJECT}`, `draft view/${ALL.name}`]);

        expect(await server.publishAll()).toMatchObject({ success: true, outcome: 'published', publishedCount: 2 });
        expect(await server.rows()).toEqual([]);
        expect(files.changes).toHaveLength(1);
        expect(files.changes[0]!.items.map((item) => [item.type, item.name, item.served, item.fromDraft]).sort()).toEqual([
            ['object', OBJECT, undefined, true], ['view', ALL.name, undefined, true],
        ]);
        expect(files.changes[0]!.items.find((item) => item.type === 'object')!.body).toMatchObject({ label: 'Leave Request' });

        // An edit is judged beside what was served, defaults and system fields included.
        const served = (await server.meta('GET', 'object', OBJECT)).body;
        await server.draft('object', { ...(served.data?.item ?? served.item), label: 'Leave' } as any);
        expect(await server.publishAll()).toMatchObject({ outcome: 'published' });
        expect(files.changes[1]!.items[0]!.served).toMatchObject({ label: 'Leave Request', fields: { created_at: { system: true } } });

        // A save made straight to live is written too, and a delete takes the item out.
        expect((await server.meta('PUT', 'app', APP.name, APP)).status).toBe(200);
        expect(files.changes[2]).toMatchObject({ items: [{ type: 'app', name: APP.name, fromDraft: false }], removed: [] });
        expect(await server.remove('view', ALL.name, PACKAGE)).toMatchObject({ success: true });
        expect(files.changes[3]).toMatchObject({ items: [], removed: [{ type: 'view', name: ALL.name }] });
        expect(await server.rows()).toEqual([]);
        expect(await server.engine.find('sys_metadata_commit', { where: { package_id: PACKAGE }, context: { isSystem: true } })).toEqual([]);
    }, BOOT_TIMEOUT);

    it('takes a save, a publish and a delete that name no package, as the list and the design mode send them', async () => {
        const server = await boot({ files: true });
        await published(server);
        await server.draft('view', { ...ALL, label: 'Every request' } as any, {});
        expect(await server.rows()).toEqual([`draft view/${ALL.name}`]);
        const answer = await server.protocol.publishMetaItem({ type: 'view', name: ALL.name });
        expect(answer).toMatchObject({ success: true });
        expect(server.files.changes[1]!.items[0]!.body).toMatchObject({ label: 'Every request' });
        expect(await server.remove('view', ALL.name)).toMatchObject({ success: true });
        expect(server.files.changes[2]!.removed).toEqual([{ type: 'view', name: ALL.name }]);
        expect(await server.rows()).toEqual([]);
    }, BOOT_TIMEOUT);

    it('is served as authored here: Studio may edit and delete its items, and there is nothing to reset to', async () => {
        const server = await boot({ files: true });
        await published(server);
        const layers = (await server.protocol.getMetaItemLayered({ type: 'app', name: APP.name, packageId: PACKAGE }));
        expect(layers).toMatchObject({ provenance: 'org', editable: true, deletable: true, resettable: false, overlay: null });
        const taken = await server.meta('PUT', 'app', APP.name, APP, { package: PACKAGE, mode: 'draft', createOnly: 'true' });
        expect(taken.status, JSON.stringify(taken.body)).toBe(409);
    }, BOOT_TIMEOUT);

    it('keeps every draft and publishes nothing when one of them cannot be a file', async () => {
        const server = await boot({ files: true });
        await server.packages('', 'POST', { manifest: MANIFEST });
        await server.draft('object', REQUEST);
        await server.draft('page', { name: 'leave_page', label: 'Page', type: 'app', regions: [] } as any);
        const answer = await server.publishAll();
        expect(answer).toMatchObject({ success: false, outcome: 'refused', publishedCount: 0 });
        expect(answer.failed).toContainEqual(expect.objectContaining({ type: 'page', name: 'leave_page', code: 'NOT_CREATABLE', error: expect.stringContaining('Cannot publish page/leave_page') }));
        expect(server.files.changes).toEqual([]);
        expect(await server.rows()).toEqual([`draft object/${OBJECT}`, 'draft page/leave_page']);
    }, BOOT_TIMEOUT);

    it('answers the host\'s refusal in its words, on the draft it is about, and keeps the drafts', async () => {
        const server = await boot({ files: true });
        await server.packages('', 'POST', { manifest: MANIFEST });
        await server.draft('object', REQUEST);
        await server.draft('app', APP);
        server.files.refuse = new PackageSourceRefusal('file-changed', 'packages/x was changed', { type: 'app', name: APP.name });
        const answer = await server.publishAll();
        expect(answer.failed).toContainEqual(expect.objectContaining({ type: 'app', name: APP.name, code: 'METADATA_CONFLICT', error: 'packages/x was changed' }));
        expect(await server.rows()).toEqual([`draft app/${APP.name}`, `draft object/${OBJECT}`]);
    }, BOOT_TIMEOUT);

    it('keeps a draft that is saved again while its publish is being written', async () => {
        const server = await boot({ files: true });
        await server.packages('', 'POST', { manifest: MANIFEST });
        await server.draft('object', REQUEST);
        server.files.beforePublish = () => server.draft('object', { ...REQUEST, label: 'Newer' } as any);
        expect(await server.publishAll()).toMatchObject({ outcome: 'published' });
        expect(server.files.changes[0]!.items[0]!.body).toMatchObject({ label: 'Leave Request' });
        expect(await server.rows()).toEqual([`draft object/${OBJECT}`]);
    }, BOOT_TIMEOUT);

    it('refuses the package acts its files would not follow, and an active row from any other writer', async () => {
        const server = await boot({ files: true });
        await published(server);
        for (const [path, method, body] of [[`/${PACKAGE}`, 'DELETE', {}], [`/${PACKAGE}`, 'PATCH', { name: 'Other' }], [`/${PACKAGE}/publish`, 'POST', {}]] as const) {
            const answer = await server.packages(path, method, body);
            expect(answer.status, `${method} ${path}`).toBe(422);
            expect(answer.body.error).toMatchObject({ code: 'WRITABLE_PACKAGE_REQUIRED', message: expect.stringContaining(`packages/${PACKAGE}`) });
        }
        await expect(server.protocol.getOverlayRepo().put(
            { type: 'app', name: 'other', org: 'env' }, { name: 'other', label: 'Other' }, { parentVersion: null, packageId: PACKAGE, actor: null, intent: 'runtime-only' },
        )).rejects.toMatchObject({ code: 'WRITABLE_PACKAGE_REQUIRED' });
        expect(await server.rows()).toEqual([]);
    }, BOOT_TIMEOUT);

    it('CONTROL: with no host, the same calls store the package and its published definitions', async () => {
        const server = await boot({ files: false });
        await published(server);
        expect(server.files.calls).toEqual([]);
        expect(await server.rows()).toEqual([`active app/${APP.name}`, `active object/${OBJECT}`, `active view/${ALL.name}`]);
        expect((await server.packages(`/${PACKAGE}`, 'PATCH', { name: 'Other' })).status).toBe(200);
    }, BOOT_TIMEOUT);
});
