// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #40908 — an install-local install reports the phase it has reached while its
 * request is still open, so the Console can say more than "working".
 *
 * The board (`./marketplace-install-local-progress.ts`): bounded, expiring,
 * each entry readable only by the caller that started it. The door: a POST
 * that sends a `progressId` walks its phases in the order the door runs them,
 * `GET …/progress/:progressId` serves the current one mid-install, and the
 * entry is gone once the POST answers.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// An install binds the package's handlers through `@objectstack/runtime` (a
// lazy `import()` inside the plugin). Its first load is paid here, at module
// top — never inside a clocked `it` (`scripts/check-test-source-alias.mjs`).
import '@objectstack/runtime';
import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import {
    InstallProgressBoard,
    installProgressPhasesFor,
    INSTALL_PROGRESS_PHASES,
    type InstallProgressPhase,
} from './marketplace-install-local-progress.js';
import { installerAuthService, withInstallerGrants } from './install-local-principal.fixtures.js';

const ID = '7c1f5d0e-4b1a-4f7e-9d65-1a2b3c4d5e6f';
const MANAGED: readonly InstallProgressPhase[] = ['fetch', 'check', 'register', 'migrate', 'seed', 'finish'];

describe('InstallProgressBoard', () => {
    it('opens at the first phase and moves through the install\'s own phases, step and total from its list', () => {
        const board = new InstallProgressBoard();
        const call = {};
        expect(board.begin(call, ID, 'u1', MANAGED)).toBe(true);
        expect(board.read(ID, 'u1')).toMatchObject({ phase: 'fetch', step: 1, total: 6 });
        board.mark(call, 'migrate');
        expect(board.read(ID, 'u1')).toMatchObject({ phase: 'migrate', step: 4, total: 6 });
        // A phase this install does not walk is ignored.
        board.mark(call, 'copy');
        expect(board.read(ID, 'u1')?.phase).toBe('migrate');
    });

    it('answers another caller exactly as an id nobody sent', () => {
        const board = new InstallProgressBoard();
        board.begin({}, ID, 'u1', MANAGED);
        expect(board.read(ID, 'u2')).toBeNull();
        expect(board.read('never-sent-id', 'u1')).toBeNull();
        // Nor can another caller take the id over while the install runs.
        expect(board.begin({}, ID, 'u2', MANAGED)).toBe(false);
        expect(board.read(ID, 'u1')?.phase).toBe('fetch');
    });

    it('ignores an absent or malformed id', () => {
        const board = new InstallProgressBoard();
        for (const bad of [undefined, null, 42, '', 'short', 'has space in it', 'x'.repeat(65), '../../etc/passwd']) {
            expect(board.begin({}, bad, 'u1', MANAGED)).toBe(false);
        }
        expect(board.size()).toBe(0);
    });

    it('holds at most its cap, dropping the entry least recently started', () => {
        const board = new InstallProgressBoard({ cap: 2 });
        board.begin({}, 'install-aaaa', 'u1', MANAGED);
        board.begin({}, 'install-bbbb', 'u1', MANAGED);
        board.begin({}, 'install-cccc', 'u1', MANAGED);
        expect(board.size()).toBe(2);
        expect(board.read('install-aaaa', 'u1')).toBeNull();
        expect(board.read('install-cccc', 'u1')?.phase).toBe('fetch');
    });

    it('drops an entry its TTL past its last phase change', () => {
        let now = 1_000_000;
        const board = new InstallProgressBoard({ ttlMs: 1000, now: () => now });
        const call = {};
        board.begin(call, ID, 'u1', MANAGED);
        now += 900;
        board.mark(call, 'check');
        now += 900;
        expect(board.read(ID, 'u1')?.phase).toBe('check');
        now += 200;
        expect(board.read(ID, 'u1')).toBeNull();
    });

    it('end drops the call\'s own entry, never a later install\'s under the same id', () => {
        const board = new InstallProgressBoard();
        const first = {};
        const second = {};
        board.begin(first, ID, 'u1', MANAGED);
        board.begin(second, ID, 'u1', MANAGED);
        board.mark(second, 'seed');
        board.end(first);
        expect(board.read(ID, 'u1')?.phase).toBe('seed');
        // The first call's marks no longer move the second's entry.
        board.mark(first, 'check');
        expect(board.read(ID, 'u1')?.phase).toBe('seed');
        board.end(second);
        expect(board.read(ID, 'u1')).toBeNull();
    });

    it('each install mode walks a list of the closed phases', () => {
        const lists = [
            installProgressPhasesFor({ installMode: 'managed', dryRun: false, seedSampleData: false }),
            installProgressPhasesFor({ installMode: 'managed', dryRun: true, seedSampleData: false }),
            installProgressPhasesFor({ installMode: 'unmanaged', dryRun: false, seedSampleData: true }),
            installProgressPhasesFor({ installMode: 'unmanaged', dryRun: false, seedSampleData: false }),
        ];
        expect(lists[0]).toEqual(MANAGED);
        expect(lists[2]).toEqual(['fetch', 'check', 'copy', 'seed']);
        for (const list of lists) for (const phase of list) expect(INSTALL_PROGRESS_PHASES).toContain(phase);
    });
});

// ── the door ────────────────────────────────────────────────────────────────

type Handler = (c: any) => Promise<any>;
const ROUTE = '/api/v1/marketplace/install-local';
const APP_ID = 'com.example.crm';

function makeC(opts: { body?: unknown; progressId?: string; query?: Record<string, string> }) {
    const json = vi.fn((payload: any, status?: number) => ({ payload, status: status ?? 200 }));
    return {
        req: {
            url: `http://localhost:3000${ROUTE}`,
            raw: new Request(`http://localhost:3000${ROUTE}`),
            json: async () => opts.body,
            param: (name: string) => (name === 'progressId' ? opts.progressId : undefined),
            query: () => opts.query ?? {},
        },
        json,
    };
}

async function mount(dir: string) {
    const routes = new Map<string, Handler>();
    const rawApp = {
        get: (p: string, h: Handler) => routes.set(`GET ${p}`, h),
        post: (p: string, h: Handler) => routes.set(`POST ${p}`, h),
        delete: (p: string, h: Handler) => routes.set(`DELETE ${p}`, h),
    };
    const caller = { id: 'admin' };
    const hooks = new Map<string, any>();
    const registry: any[] = [];
    const seen: Record<string, unknown> = {};
    const progress = (id: string, query?: Record<string, string>) =>
        routes.get(`GET ${ROUTE}/progress/:progressId`)!(makeC({ progressId: id, ...(query ? { query } : {}) }));
    const register = vi.fn(async (m: any) => {
        seen.register = (await progress(ID)).payload?.data?.phase ?? null;
        registry.push({ manifest: m });
    });
    const syncSchemas = vi.fn(async () => {
        seen.migrate = (await progress(ID)).payload?.data?.phase ?? null;
        // Another user reads the same id mid-install: 404, as for an unknown id.
        caller.id = 'intruder';
        const other = await progress(ID);
        seen.otherCaller = other.status;
        seen.otherCallerCode = other.payload?.error?.code ?? null;
        caller.id = 'admin';
    });
    const services: Record<string, any> = {
        manifest: { register },
        auth: { api: { getSession: async () => installerAuthService(caller.id).api.getSession() } },
        objectql: withInstallerGrants({ syncSchemas, registry: { getAllPackages: () => registry } }),
    };
    const ctx = {
        hook: (e: string, h: any) => hooks.set(e, h),
        getService: (name: string) => {
            if (name === 'http-server') return { getRawApp: () => rawApp };
            const svc = services[name];
            if (svc === undefined) throw new Error(`no ${name}`);
            return svc;
        },
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    };
    const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'http://cloud.test', storageDir: dir });
    await plugin.start(ctx as any);
    await hooks.get('kernel:ready')?.();
    vi.stubEnv('OS_MARKETPLACE_PUBLIC_BASE_URL', 'off');
    vi.stubEnv('OS_CLOUD_API_KEY', 'svc-test-key');
    vi.stubGlobal('fetch', vi.fn(async () => {
        seen.fetch = (await progress(ID)).payload?.data ?? null;
        return new Response(
            JSON.stringify({ data: { manifest: { id: APP_ID, version: '1.0.0', objects: [] }, version: '1.0.0', version_id: 'ver_1' } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
    }));
    return {
        routes,
        seen,
        progress,
        install: (body: unknown) => routes.get(`POST ${ROUTE}`)!(makeC({ body })),
    };
}

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'mil-progress-')); });
afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
});

describe('install-local reports the phase of a running install', () => {
    it('walks a managed install\'s phases in order, serves each mid-install to its caller only, and drops it on the answer', async () => {
        const marks = vi.spyOn(InstallProgressBoard.prototype, 'mark');
        const h = await mount(dir);

        const res = await h.install({ packageId: 'pkg_crm', progressId: ID });

        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(marks.mock.calls.map((call) => call[1])).toEqual(['check', 'register', 'migrate', 'seed', 'finish']);
        // Read through the route while the POST was still open.
        expect(h.seen.fetch).toMatchObject({ progressId: ID, phase: 'fetch', step: 1, total: 6 });
        expect(h.seen.register).toBe('register');
        expect(h.seen.migrate).toBe('migrate');
        expect(h.seen.otherCaller).toBe(404);
        expect(h.seen.otherCallerCode).toBe('RESOURCE_NOT_FOUND');
        // Answered: the entry is gone.
        const after = await h.progress(ID);
        expect(after.status).toBe(404);
        expect(after.payload.error.code).toBe('RESOURCE_NOT_FOUND');
    });

    it('a malformed progressId installs exactly as none, and is never readable', async () => {
        const h = await mount(dir);
        const res = await h.install({ packageId: 'pkg_crm', progressId: 'bad id!' });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(h.seen.fetch).toBeNull();
    });

    it('refuses a query parameter on the progress route with a located 400', async () => {
        const h = await mount(dir);
        const res = await h.progress(ID, { phase: 'seed' });
        expect(res.status).toBe(400);
        expect(res.payload.error.code).toBe('VALIDATION_ERROR');
    });
});
