// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39881] The installed-state probe answers a package the environment holds
 * as an unmanaged copy: the route (`GET /api/v1/cloud-connection/installation`)
 * and the install-local door's read of its own copy record.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CloudConnectionPlugin } from './cloud-connection-plugin.js';
import type { HeldUnmanagedCopy } from './install-local-door-service.js';
import { UnmanagedCopyRecord, findHeldUnmanagedCopy, type UnmanagedCopyRecordEntry } from './marketplace-install-local-unmanaged-copies.js';

type Handler = (c: any) => Promise<any>;

const ENV = 'env-123';
const ORG = 'o1';
const ROUTE = 'GET /api/v1/cloud-connection/installation';
const URL_BASE = 'http://env.test/api/v1/cloud-connection/installation';

const sessionAuth = (userId: string) => ({
    api: { getSession: async () => ({ user: { id: userId }, session: { activeOrganizationId: ORG } }) },
});

const COPY: HeldUnmanagedCopy = {
    baseId: 'com.example.starter-copy',
    sourcePackageId: 'com.example.starter',
    sourceVersion: '1.2.0',
    copiedAt: '2026-12-06T09:00:00.000Z',
};

afterEach(() => {
    vi.unstubAllGlobals();
});

async function mount(opts: {
    controlPlane?: () => Promise<Response>;
    door?: Record<string, unknown> | null;
    apiKey?: string;
    singleEnvironment?: boolean;
} = {}) {
    const routes = new Map<string, Handler>();
    const rawApp = { get: (p: string, h: Handler) => routes.set(`GET ${p}`, h), post: (p: string, h: Handler) => routes.set(`POST ${p}`, h) };
    const heldUnmanagedCopyOf = vi.fn(async (source: string) => (source === COPY.sourcePackageId ? COPY : null));
    const getOrCreate = vi.fn(async (_environmentId: string) => envKernel);
    const door = opts.door === null ? undefined : opts.door ?? { install: vi.fn(), heldUnmanagedCopyOf };
    const envKernel = {
        getServiceAsync: async (name: string) => {
            if (name === 'auth') return sessionAuth('user-1');
            if (name === 'marketplace-install-local' && door) return door;
            throw new Error(`no ${name}`);
        },
    };
    const services: Record<string, any> = opts.singleEnvironment
        ? { auth: sessionAuth('user-1'), ...(door ? { 'marketplace-install-local': door } : {}) }
        : { 'env-registry': { resolveByHostname: async () => ({ environmentId: ENV }) }, 'kernel-manager': { getOrCreate } };
    const hooks = new Map<string, (...a: any[]) => any>();
    const ctx = {
        hook: (event: string, h: (...a: any[]) => any) => hooks.set(event, h),
        getService: (name: string) => {
            if (name === 'http-server') return { getRawApp: () => rawApp };
            const svc = services[name];
            if (svc === undefined) throw new Error(`service ${name} not registered`);
            return svc;
        },
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    };
    const fetchSpy = vi.fn(opts.controlPlane ?? (async () => new Response(JSON.stringify({ success: true, data: { installed: false } }), { status: 200 })));
    vi.stubGlobal('fetch', fetchSpy);
    await new CloudConnectionPlugin({
        controlPlaneUrl: 'http://cloud.test',
        controlPlaneApiKey: opts.apiKey ?? 'svc-key',
        ...(opts.singleEnvironment ? { singleEnvironment: true, environmentId: ENV } : {}),
    }).start(ctx as any);
    await hooks.get('kernel:ready')?.();
    const drive = async (query: string) => {
        const url = `${URL_BASE}${query}`;
        const c = {
            req: { url, raw: new Request(url), json: async () => ({}) },
            json: (payload: any, status?: number) => ({ payload, status: status ?? 200 }),
        };
        return routes.get(ROUTE)!(c);
    };
    return { drive, fetchSpy, heldUnmanagedCopyOf, getOrCreate, logger: ctx.logger };
}

describe('[#39881] GET /installation answers an unmanaged copy the environment holds', () => {
    it('answers installed as a copy, read by the manifest id the listing sends, when the control plane holds no installation', async () => {
        const { drive, fetchSpy, heldUnmanagedCopyOf, getOrCreate } = await mount();
        const res = await drive('?package_id=pkg_rec_1&manifest_id=com.example.starter');
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(heldUnmanagedCopyOf).toHaveBeenCalledWith('com.example.starter');
        // The door asked is the kernel of the environment the host resolved, never another.
        expect(getOrCreate.mock.calls.map((call) => call[0])).toContain(ENV);
        expect(getOrCreate.mock.calls.every((call) => call[0] === ENV)).toBe(true);
        expect(res.status).toBe(200);
        expect(res.payload).toEqual({
            success: true,
            data: { installed: true, installMode: 'unmanaged', copy: { packageId: 'com.example.starter-copy', version: '1.2.0' } },
        });
    });

    it('reads the copy by package_id when no manifest_id is sent', async () => {
        const { drive, heldUnmanagedCopyOf } = await mount();
        const res = await drive('?package_id=com.example.starter');
        expect(heldUnmanagedCopyOf).toHaveBeenCalledWith('com.example.starter');
        expect(res.payload.data.copy.packageId).toBe('com.example.starter-copy');
    });

    it('CONTROL: a managed installation answers as before, and the copy is never asked', async () => {
        const managed = { installed: true, installationId: 'inst_1', version: '1.3.0', withSampleData: true };
        const { drive, heldUnmanagedCopyOf } = await mount({
            controlPlane: async () => new Response(JSON.stringify({ success: true, data: managed }), { status: 200 }),
        });
        const res = await drive('?package_id=pkg_rec_1&manifest_id=com.example.starter');
        expect(res.payload).toEqual({ success: true, data: managed });
        expect(heldUnmanagedCopyOf).not.toHaveBeenCalled();
    });

    // [#43811] A hosted environment's console reads through this door, so what
    // it drops the installed app's page can never list.
    it.each([
        ['a list', { openAddresses: [{ kind: 'endpoint', method: 'POST', path: '/api/v1/ext/starter/lead', name: 'lead', packageId: 'com.example.starter' }] }],
        ['an empty list', { openAddresses: [] }],
        ['null, for "not read"', { openAddresses: null }],
        ['no key, and none is made up', {}],
    ])('passes on the open addresses of a managed installation as sent: %s', async (_state, sent) => {
        const managed = { installed: true, installationId: 'inst_1', version: '1.3.0', withSampleData: false };
        const { drive } = await mount({
            controlPlane: async () => new Response(JSON.stringify({ success: true, data: { ...managed, ...sent } }), { status: 200 }),
        });
        const res = await drive('?package_id=pkg_rec_1&manifest_id=com.example.starter');
        expect(res.payload).toEqual({ success: true, data: { ...managed, ...sent } });
        expect('openAddresses' in res.payload.data).toBe('openAddresses' in sent);
    });

    it('CONTROL: no copy held answers not installed', async () => {
        const { drive } = await mount();
        const res = await drive('?package_id=pkg_rec_2&manifest_id=com.example.other');
        expect(res.payload).toEqual({ success: true, data: { installed: false } });
    });

    it('answers the copy when the control plane is unreachable, refuses the read, or is not bound', async () => {
        const cases: Parameters<typeof mount>[0][] = [
            { controlPlane: async () => { throw new Error('ECONNREFUSED'); } },
            { controlPlane: async () => new Response('{}', { status: 503 }) },
            { apiKey: '' },
        ];
        for (const opts of cases) {
            const { drive } = await mount(opts);
            const res = await drive('?package_id=pkg_rec_1&manifest_id=com.example.starter');
            expect(res.payload.data, JSON.stringify(opts)).toEqual({
                installed: true, installMode: 'unmanaged', copy: { packageId: 'com.example.starter-copy', version: '1.2.0' },
            });
        }
    });

    it('reads the host\'s door on a single-environment runtime', async () => {
        const { drive, heldUnmanagedCopyOf } = await mount({ singleEnvironment: true });
        const res = await drive('?package_id=pkg_rec_1&manifest_id=com.example.starter');
        expect(heldUnmanagedCopyOf).toHaveBeenCalledWith('com.example.starter');
        expect(res.payload.data.installMode).toBe('unmanaged');
    });

    it('no door, a door without the read, or a read that throws answers not installed (logged), never a failed page', async () => {
        for (const door of [null, { install: vi.fn() }, { install: vi.fn(), heldUnmanagedCopyOf: async () => { throw new Error('disk gone'); } }]) {
            const { drive } = await mount({ door });
            const res = await drive('?package_id=pkg_rec_1&manifest_id=com.example.starter');
            expect(res.status).toBe(200);
            expect(res.payload, JSON.stringify(door)).toEqual({ success: true, data: { installed: false } });
        }
    });
});

describe('[#39881] findHeldUnmanagedCopy — the door\'s read of its own copy record', () => {
    const dirs: string[] = [];
    afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

    const entry = (over: Partial<UnmanagedCopyRecordEntry> = {}): UnmanagedCopyRecordEntry => ({
        baseId: 'com.example.starter-copy',
        sourcePackageId: 'com.example.starter',
        sourceVersion: '1.2.0',
        seeded: true,
        copiedAt: '2026-12-06T09:00:00.000Z',
        instance: { version: '1.0.0', createdAt: '2026-12-06 09:00:00' },
        ...over,
    });

    function world(opts: { installed?: string[]; scope?: Record<string, string>; rows?: Record<string, { version: string; created_at: string } | null>; noStore?: boolean } = {}) {
        const dir = mkdtempSync(join(tmpdir(), 'held-copy-'));
        dirs.push(dir);
        const record = new UnmanagedCopyRecord(dir);
        const installed = new Set(opts.installed ?? ['com.example.starter-copy']);
        const services: Record<string, unknown> = {
            objectql: {
                registry: {
                    getPackage: (id: string) => (installed.has(id) ? { manifest: { scope: opts.scope?.[id] ?? 'project' } } : undefined),
                },
            },
            ...(opts.noStore ? {} : {
                package: { get: async (id: string) => (opts.rows && id in opts.rows ? opts.rows[id] : { version: '1.0.0', created_at: '2026-12-06 09:00:00' }) },
            }),
        };
        const ctx = { getService: <T>(name: string): T => { if (!(name in services)) throw new Error(`no ${name}`); return services[name] as T; } };
        return { record, dir, ctx };
    }

    it('answers the copy whose base is installed, writable and still the instance it landed as', async () => {
        const { record, ctx } = world();
        await record.write(entry());
        expect(await findHeldUnmanagedCopy(record, ctx, 'com.example.starter')).toEqual({
            baseId: 'com.example.starter-copy', sourcePackageId: 'com.example.starter', sourceVersion: '1.2.0', copiedAt: '2026-12-06T09:00:00.000Z',
        });
    });

    it('CONTROL: another package\'s copy, a removed base, a read-only base or a later base under the same id is no copy', async () => {
        const other = world();
        await other.record.write(entry());
        expect(await findHeldUnmanagedCopy(other.record, other.ctx, 'com.example.other')).toBeNull();

        const removed = world({ installed: [] });
        await removed.record.write(entry());
        expect(await findHeldUnmanagedCopy(removed.record, removed.ctx, 'com.example.starter')).toBeNull();

        const readOnly = world({ scope: { 'com.example.starter-copy': 'cloud' } });
        await readOnly.record.write(entry());
        expect(await findHeldUnmanagedCopy(readOnly.record, readOnly.ctx, 'com.example.starter')).toBeNull();

        const later = world({ rows: { 'com.example.starter-copy': { version: '1.0.0', created_at: '2026-12-06 10:30:00' } } });
        await later.record.write(entry());
        expect(await findHeldUnmanagedCopy(later.record, later.ctx, 'com.example.starter')).toBeNull();

        const noStore = world({ noStore: true });
        await noStore.record.write(entry());
        expect(await findHeldUnmanagedCopy(noStore.record, noStore.ctx, 'com.example.starter')).toBeNull();
    });

    it('a record with no instance is held by its installed base alone', async () => {
        const { record, ctx } = world({ noStore: true });
        await record.write(entry({ instance: undefined }));
        expect((await findHeldUnmanagedCopy(record, ctx, 'com.example.starter'))?.baseId).toBe('com.example.starter-copy');
    });

    it('answers the newest held copy, skipping one whose base is gone and any file that is not a record', async () => {
        const { record, dir, ctx } = world({ installed: ['com.example.starter-copy', 'starter_two'] });
        await record.write(entry());
        await record.write(entry({ baseId: 'starter_two', copiedAt: '2026-12-06T11:00:00.000Z', instance: undefined }));
        await record.write(entry({ baseId: 'starter_three', copiedAt: '2026-12-06T12:00:00.000Z', instance: undefined }));
        writeFileSync(join(dir, 'unmanaged-copies', 'broken.json'), '{ not json');
        writeFileSync(join(dir, 'unmanaged-copies', 'renamed.json'), JSON.stringify(entry({ baseId: 'elsewhere' })));
        expect((await findHeldUnmanagedCopy(record, ctx, 'com.example.starter'))?.baseId).toBe('starter_two');
    });

    it('no record directory and no data engine are both no copy', async () => {
        const { record, ctx } = world();
        expect(await findHeldUnmanagedCopy(record, ctx, 'com.example.starter')).toBeNull();
        await record.write(entry());
        expect(await findHeldUnmanagedCopy(record, { getService: () => { throw new Error('no objectql'); } }, 'com.example.starter')).toBeNull();
    });
});
