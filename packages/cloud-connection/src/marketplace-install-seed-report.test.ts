// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39681] The install answer says where its sample rows went, per object,
 * and the confirm can ask which language the samples will load in.
 *
 * Measured on HotCRM 7.1.0 into an empty database: the answer said
 * `inserted: 486, skipped: 1` while the sample-data count said 482. The 4
 * extra rows were `sys_activity` timeline pointers, a platform object the
 * package does not define, and the skipped row was explained as "already
 * there, or deleted after an earlier load", which an empty database rules out.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SeedLoaderRequestSchema } from '@objectstack/spec/data';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

let seedResult: any;
const localeQuestions: any[] = [];
let localeAnswer: { locale: string; source: string } | undefined | Error;

vi.mock('@objectstack/runtime', () => ({
    SeedLoaderService: class {
        async loadStored(raw: any) { return this.load(SeedLoaderRequestSchema.parse(raw)); }
        async load(_request: unknown) { return seedResult; }
        async buildDependencyGraph(objects: string[]) { return { objects }; }
    },
    resolveSeedLocaleForLoad: async (_host: unknown, question: any) => {
        localeQuestions.push(question);
        if (localeAnswer instanceof Error) throw localeAnswer;
        return localeAnswer;
    },
    appDefaultSeedLocale: () => undefined,
    describeSeedLocale: () => 'none',
}));
vi.mock('@objectstack/spec/data', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@objectstack/spec/data')>()),
    SeedLoaderRequestSchema: { parse: (x: any) => x },
}));

import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import { installerAuthService, withInstallerGrants } from './install-local-principal.fixtures.js';
import { neededRowsOf, tallySeedObjects, describeSeedTally, SEED_LOCALE_QUERY_PARAMS } from './marketplace-install-seed-report.js';

type Handler = (c: any) => Promise<any>;
const ROUTE = '/api/v1/marketplace/install-local';

const APP = {
    id: 'com.example.crm',
    name: 'CRM',
    version: '1.0.0',
    objects: [
        { name: 'crm_order', label: 'Order', fields: { name: { type: 'text', label: 'Name' } } },
        { name: 'crm_lead', label: 'Lead', fields: { name: { type: 'text', label: 'Name' } } },
    ],
    data: [
        { object: 'crm_lead', records: [{ name: 'L1' }, { name: 'L2' }] },
        { object: 'crm_order', records: [{ name: 'O1' }] },
        { object: 'crm_order', mode: 'update', externalId: 'name', records: [{ name: 'O1' }] },
        { object: 'sys_activity', records: [{ summary: 'a' }, { summary: 'b' }] },
    ],
};

/** The loader's per-dataset results, as `SeedLoaderService` reports them. */
const RESULTS = [
    { object: 'crm_lead', mode: 'ignore', inserted: 2, updated: 0, skipped: 0, errored: 0, landedIds: ['l1', 'l2'] },
    { object: 'crm_order', mode: 'ignore', inserted: 1, updated: 0, skipped: 0, errored: 0, landedIds: ['o1'] },
    { object: 'crm_order', mode: 'update', inserted: 0, updated: 0, skipped: 1, errored: 0, landedIds: [] },
    { object: 'sys_activity', mode: 'ignore', inserted: 2, updated: 0, skipped: 0, errored: 0, landedIds: ['a1', 'a2'] },
];

function makeC(reqBody: any, query?: Record<string, string>) {
    const json = vi.fn((payload: any, status?: number) => ({ payload, status: status ?? 200 }));
    return {
        req: {
            url: `http://localhost:3000${ROUTE}`,
            raw: new Request(`http://localhost:3000${ROUTE}`),
            json: async () => reqBody,
            param: () => undefined,
            header: () => undefined,
            query: () => query,
        },
        json,
    };
}

async function boot(dir: string) {
    const routes = new Map<string, Handler>();
    const rawApp = {
        get: (p: string, h: Handler) => routes.set(`GET ${p}`, h),
        post: (p: string, h: Handler) => routes.set(`POST ${p}`, h),
        delete: (p: string, h: Handler) => routes.set(`DELETE ${p}`, h),
    };
    const hooks = new Map<string, any>();
    const services: Record<string, any> = {
        manifest: { register: vi.fn() },
        auth: installerAuthService(),
        objectql: withInstallerGrants({ syncSchemas: async () => undefined }),
        metadata: {},
    };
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
    return {
        logger,
        install: (manifest: unknown) => routes.get(`POST ${ROUTE}`)!(makeC({ manifest })),
        seedLocale: (query?: Record<string, string>) => routes.get(`GET ${ROUTE}/seed-locale`)!(makeC({}, query)),
    };
}

let dir: string;
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mil-seed-report-'));
    localeQuestions.length = 0;
    localeAnswer = undefined;
    seedResult = {
        summary: { totalInserted: 5, totalUpdated: 0, totalSkipped: 1 },
        results: RESULTS,
        errors: [],
    };
});
afterEach(() => { rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

describe('tallySeedObjects', () => {
    it('splits the run by object and tells the three skip reasons apart', () => {
        const tallies = tallySeedObjects([
            ...RESULTS,
            // A replay: one row matched and left as it is, one kept out by the landed-key record.
            { object: 'crm_lead', mode: 'ignore', inserted: 0, updated: 0, skipped: 2, errored: 0, landedIds: ['l1'] },
        ], new Set(['crm_order', 'crm_lead']));
        expect(tallies).toEqual([
            { object: 'crm_lead', inPackage: true, inserted: 2, updated: 0, existing: 1, withdrawn: 1, heldBack: 0, noRowToUpdate: 0, errors: 0 },
            { object: 'crm_order', inPackage: true, inserted: 1, updated: 0, existing: 0, withdrawn: 0, heldBack: 0, noRowToUpdate: 1, errors: 0 },
            { object: 'sys_activity', inPackage: false, inserted: 2, updated: 0, existing: 0, withdrawn: 0, heldBack: 0, noRowToUpdate: 0, errors: 0 },
        ]);
        expect(describeSeedTally(tallies)).toBe(
            'outside the package: sys_activity=2; skipped (already there): crm_lead=1; '
            + 'skipped (removed after an earlier load): crm_lead=1; skipped (no row to update): crm_order=1',
        );
    });

    it('[#48121] a row a purge holds back is no row a person deleted', () => {
        const held = { object: 'crm_lead', mode: 'ignore', inserted: 0, updated: 0, skipped: 3, errored: 0, landedIds: ['l1'] };
        const update = { object: 'crm_order', mode: 'update', inserted: 0, updated: 0, skipped: 1, errored: 0, landedIds: [] };
        const tallies = tallySeedObjects([held, update], undefined, undefined, () => true);
        expect(tallies).toEqual([
            expect.objectContaining({ object: 'crm_lead', existing: 1, withdrawn: 0, heldBack: 2 }),
            expect.objectContaining({ object: 'crm_order', noRowToUpdate: 1, withdrawn: 0, heldBack: 0 }),
        ]);
        const line = describeSeedTally(tallies);
        expect(line).toContain('the sample data was removed');
        expect(line).not.toContain('after an earlier load');
    });

    it('[#48059] keeps the rows that are no sample data apart, also on an object seeded both ways', () => {
        const needed = { object: 'crm_lead', mode: 'ignore', inserted: 1, updated: 0, skipped: 1, errored: 0, landedIds: ['n1', 'n2'] };
        const tallies = tallySeedObjects([...RESULTS, needed], undefined, (result) => result === needed);
        expect(tallies.filter((t) => t.object === 'crm_lead')).toEqual([
            expect.not.objectContaining({ sample: false }),
            expect.objectContaining({ sample: false, inserted: 1, existing: 1 }),
        ]);
        expect(neededRowsOf(tallies)).toEqual({ inserted: 1, updated: 0, skipped: 1 });
        expect(neededRowsOf(undefined)).toEqual({ inserted: 0, updated: 0, skipped: 0 });
    });

    it('answers nothing for a loader result with no per-dataset results', () => {
        expect(tallySeedObjects(undefined)).toEqual([]);
    });
});

describe('the install answer says where the sample rows went', () => {
    it('names the rows written outside the package and why the skipped row was not written', async () => {
        const rt = await boot(dir);
        const res = await rt.install(APP);
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        const seeded = res.payload.data.seeded;
        // The loader's totals stay as they were.
        expect(seeded).toMatchObject({ mode: 'inline', inserted: 5, updated: 0, skipped: 1 });
        expect(seeded.objects).toEqual([
            expect.objectContaining({ object: 'crm_lead', inPackage: true, inserted: 2 }),
            expect.objectContaining({ object: 'crm_order', inPackage: true, inserted: 1, noRowToUpdate: 1, existing: 0, withdrawn: 0 }),
            expect.objectContaining({ object: 'sys_activity', inPackage: false, inserted: 2 }),
        ]);
        const line = rt.logger.info.mock.calls.map((c) => String(c[0])).find((m) => m.includes('inline seed for com.example.crm'));
        expect(line).toContain('outside the package: sys_activity=2');
        expect(line).toContain('skipped (no row to update): crm_order=1');
    });
});

describe('GET …/install-local/seed-locale', () => {
    it('answers the install\'s own resolver for the caller, with the package default the confirm passes', async () => {
        localeAnswer = { locale: 'en', source: 'app-default' };
        const rt = await boot(dir);
        const res = await rt.seedLocale({ appDefaultLocale: 'en' });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(res.payload).toEqual({ success: true, data: { locale: 'en', source: 'app-default' } });
        expect(localeQuestions).toHaveLength(1);
        expect(localeQuestions[0]).toMatchObject({ appDefaultLocale: 'en' });
        expect(typeof localeQuestions[0].userId).toBe('string');
        // No `seeds`: the confirm asks before any dataset is loaded, so every rung is read.
        expect(localeQuestions[0].seeds).toBeUndefined();
    });

    it('answers null when no rung answers: every dataset loads', async () => {
        const rt = await boot(dir);
        const res = await rt.seedLocale();
        expect(res.payload).toEqual({ success: true, data: { locale: null, source: null } });
    });

    it('refuses an unknown query parameter with a located 400', async () => {
        expect(SEED_LOCALE_QUERY_PARAMS).toEqual(['appDefaultLocale']);
        const rt = await boot(dir);
        const res = await rt.seedLocale({ locale: 'zh-CN' });
        expect(res.status).toBe(400);
        expect(res.payload.error.code).toBe('VALIDATION_ERROR');
        expect(localeQuestions).toHaveLength(0);
    });

    it('a read that throws is a 500 naming no language, never a guess', async () => {
        localeAnswer = new Error('settings down');
        const rt = await boot(dir);
        const res = await rt.seedLocale({ appDefaultLocale: 'en' });
        expect(res.status).toBe(500);
        expect(res.payload.success).toBe(false);
        expect(res.payload.error.message).toContain('settings down');
    });
});
