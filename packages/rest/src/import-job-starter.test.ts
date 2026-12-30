// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47112] Whose import job a row is, and what that opens, by organization.
 *
 * The routes run over a real engine and a real sqlite store. A middleware
 * stands in for the security plugin: it refuses every read of the job object
 * that is not the system's, which is what a person without a grant meets. The
 * same routes behind the real plugin are in
 * `packages/qa/dogfood/test/import-job-starter-47112.dogfood.test.ts`.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysImportJob } from '@objectstack/platform-objects/audit';
import { importJobStarter, isOwnImportJob, isReadRefusal } from './import-job-starter.js';
import { RestServer } from './rest-server.js';

describe('[#47112] isOwnImportJob', () => {
    const row = { id: 'imp_1', created_by: 'u1', organization_id: 'org_a' };
    it.each([
        ['the starter, in the job\'s organization', { userId: 'u1', tenantId: 'org_a' }, true],
        ['the starter, no organization active, a member of the job\'s', { userId: 'u1', accessible_org_ids: ['org_a'] }, true],
        ['the starter, in another organization', { userId: 'u1', tenantId: 'org_b', accessible_org_ids: ['org_a', 'org_b'] }, false],
        ['the starter, who has left the organization', { userId: 'u1', accessible_org_ids: [] }, false],
        ['another person of the organization', { userId: 'u2', tenantId: 'org_a' }, false],
        ['nobody signed in', { tenantId: 'org_a' }, false],
        ['the system', { userId: 'u1', tenantId: 'org_a', isSystem: true }, false],
        ['no context', undefined, false],
    ])('%s: %s', (_who, context, own) => {
        expect(isOwnImportJob(row, context)).toBe(own);
    });

    it('a job nobody is named on belongs to nobody', () => {
        expect(isOwnImportJob({ id: 'imp_2', organization_id: 'org_a' }, { userId: 'u1', tenantId: 'org_a' })).toBe(false);
        expect(isOwnImportJob({ id: 'imp_2', organization_id: 'org_a' }, { tenantId: 'org_a' })).toBe(false);
        expect(isOwnImportJob(undefined, { userId: 'u1', tenantId: 'org_a' })).toBe(false);
    });

    it('the system asks for no job of its own: it reads them all', () => {
        expect(importJobStarter({ userId: 'u1', tenantId: 'org_a' })).toBe('u1');
        expect(importJobStarter({ userId: 'u1', tenantId: 'org_a', isSystem: true })).toBeUndefined();
    });

    it('only a missing read permission is a refusal, not a store that is down', () => {
        expect(isReadRefusal(Object.assign(new Error('no'), { code: 'PERMISSION_DENIED' }))).toBe(true);
        expect(isReadRefusal(new Error('SQLITE_BUSY'))).toBe(false);
        expect(isReadRefusal(undefined)).toBe(false);
    });
});

const live: ObjectQL[] = [];
afterEach(async () => { while (live.length) await live.pop()?.destroy(); });

async function boot() {
    const engine = new ObjectQL();
    live.push(engine);
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    await engine.init();
    engine.registry.registerObject(SysImportJob as any);
    await engine.syncSchemas();
    const job = (id: string, organization: string, by: string, minute: number) => engine.insert('sys_import_job', {
        id, object_name: 'task', status: 'succeeded', total_rows: 1, processed_rows: 1, created_by: by,
        created_at: `2026-01-01T00:0${minute}:00.000Z`, completed_at: `2026-01-01T00:0${minute}:30.000Z`, organization_id: organization,
    }, { context: { isSystem: true, tenantId: organization } } as any);
    await job('a_mine', 'org_a', 'u1', 1);
    await job('b_mine', 'org_b', 'u1', 2);
    await job('a_other', 'org_a', 'u2', 3);

    let refusal: Error | undefined = Object.assign(new Error('[Security] Access denied'), { code: 'PERMISSION_DENIED', status: 403 });
    engine.registerMiddleware(async (op: any, next: () => Promise<void>) => {
        if (op.object === 'sys_import_job' && !op.context?.isSystem && refusal) throw refusal;
        await next();
    });

    const noop = () => {};
    const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
    const rest = new RestServer(server as any, new ObjectStackProtocolImplementation(engine as any) as any, { api: { requireAuth: false } } as any);
    let caller: unknown;
    (rest as any).resolveExecCtx = async () => caller;
    rest.registerRoutes();
    const call = async (as: unknown, path: string, params: Record<string, string> = {}, query: Record<string, string> = {}) => {
        caller = as;
        const res: any = { statusCode: 200, status(c: number) { res.statusCode = c; return res; }, json(b: unknown) { res.body = b; return res; }, header: () => res };
        const route: any = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === path);
        await route.handler({ params, query }, res);
        return res as { statusCode: number; body: any };
    };
    return {
        refuseWith: (error: Error | undefined) => { refusal = error; },
        read: async (as: unknown, jobId: string) => (await call(as, '/api/v1/data/import/jobs/:jobId', { jobId })).statusCode,
        list: async (as: unknown, query?: Record<string, string>) => {
            const { statusCode, body } = await call(as, '/api/v1/data/import/jobs', {}, query);
            return statusCode === 200 ? body.jobs.map((j: any) => j.jobId) : statusCode;
        },
    };
}

describe('[#47112] the import-job routes, for a person who may not read the job object', () => {
    it('open the person\'s own jobs of the organization they work in', async () => {
        const { read, list } = await boot();
        const inA = { userId: 'u1', tenantId: 'org_a', accessible_org_ids: ['org_a', 'org_b'] };
        expect(await read(inA, 'a_mine')).toBe(200);
        expect(await read(inA, 'a_other')).toBe(403);
        expect(await read(inA, 'b_mine')).toBe(403);
        expect(await list(inA)).toEqual(['a_mine']);
    });

    it('with no organization active, open those of the organizations they are a member of', async () => {
        const { read, list } = await boot();
        const member = { userId: 'u1', accessible_org_ids: ['org_b'] };
        expect(await read(member, 'b_mine')).toBe(200);
        expect(await read(member, 'a_mine')).toBe(403);
        expect(await list(member)).toEqual(['b_mine']);
        const left = { userId: 'u1', accessible_org_ids: [] };
        expect(await read(left, 'b_mine')).toBe(403);
        expect(await list(left)).toBe(403);
    });

    it('answer a store that fails as a failure, not as an empty history', async () => {
        const { list, refuseWith } = await boot();
        refuseWith(new Error('store is down'));
        expect(await list({ userId: 'u1', tenantId: 'org_a' })).toBe(500);
    });

    it('CONTROL: a person who may read the job object lists what that permission shows, as before', async () => {
        const { list, refuseWith } = await boot();
        refuseWith(undefined);
        // Every job: this store has no wall between organizations, and the route adds none.
        expect(await list({ userId: 'u1', tenantId: 'org_a' })).toEqual(['a_other', 'b_mine', 'a_mine']);
    });
});
