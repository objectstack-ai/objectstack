// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#45509] One `POST /actions/:object/:action` asks the protocol for its merged
// listings to judge who holds the name and who else owns the handler. Those
// judgements read declarations only, so no listing the button asks for computes
// the items' `_diagnostics`: a verdict over every object and action document of
// the environment, on every call, that nobody read. A count, not a time.
//
// The refusals those judgements give are pinned beside this file, unchanged:
// `actions-bare-door-topologies.test.ts`, `action-handler-owner-gates.test.ts`.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { MetadataPlugin } from '@objectstack/metadata';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { HttpDispatcher } from '../http-dispatcher.js';

const CALLER = { userId: 'u_reads', tenantId: 'org_qa', isSystem: false, positions: [], permissions: [], systemPermissions: [] };
const OBJECT = 'topa_obj';
const PACKAGE = {
    id: 'com.qa.topa', name: 'topa', namespace: 'topa', version: '1.0.0', type: 'app',
    objects: [{
        name: OBJECT, label: 'Object',
        fields: { name: { name: 'name', type: 'text', label: 'Name' } },
        actions: [{ name: 'approve', label: 'Approve', type: 'script', body: { language: 'js', source: 'return 1;', capabilities: [] } }],
    }],
};

describe('[#45509] the listings one action call reads', () => {
    let kernel: ObjectKernel;
    let root: string;

    beforeAll(async () => {
        root = mkdtempSync(join(tmpdir(), 'os-actions-list-reads-'));
        kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
        const engine = new ObjectQL();
        engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as any, true);
        await kernel.use(new MetadataPlugin({ watch: false, rootDir: root }));
        await kernel.use(new ObjectQLPlugin({ ql: engine }));
        const host: Plugin = {
            name: 'qa.list-reads-host',
            dependencies: ['com.objectstack.engine.objectql'],
            init: async (ctx: PluginContext) => {
                await ctx.getService<{ register(artifact: unknown): Promise<void> | void }>('manifest').register(PACKAGE);
            },
        };
        await kernel.use(host);
        await kernel.bootstrap();
        await engine.syncSchemas();
        engine.registerAction(OBJECT, 'approve', async () => ({ ran: true }), `app:${PACKAGE.id}`);
    }, 120_000);

    afterAll(async () => {
        if (kernel?.getState() === 'running') await kernel.shutdown();
        rmSync(root, { recursive: true, force: true });
    });

    it('carry no diagnosis, and the action runs', async () => {
        const protocol: any = await kernel.getServiceAsync('protocol');
        const read = protocol.getMetaItems;
        const lists: Array<{ type: string; items: number; diagnosed: number }> = [];
        protocol.getMetaItems = async function (this: unknown, ...args: any[]) {
            const answer = await read.apply(this, args);
            lists.push({ type: args[0].type, items: answer.items.length, diagnosed: answer.items.filter((it: any) => it._diagnostics !== undefined).length });
            return answer;
        };
        let out: any;
        try {
            const dispatcher = new HttpDispatcher(kernel as any, undefined, { enforceProjectMembership: false });
            (dispatcher as any).timedResolveExecutionContext = async () => ({ ...CALLER });
            const path = `/actions/${OBJECT}/approve`;
            const request = new Request(`http://localhost/api/v1${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
            out = await dispatcher.dispatch('POST', path, {}, {}, { request } as any, '/api/v1');
        } finally {
            protocol.getMetaItems = read;
        }

        expect(out.response?.status, JSON.stringify(out.response?.body)).toBe(200);
        expect(lists.map((list) => list.type), 'the judgements read the listings (anti-vacuity)').toEqual(expect.arrayContaining(['object', 'action']));
        expect(lists.find((list) => list.type === 'object')!.items).toBeGreaterThan(0);
        expect(lists.map((list) => [list.type, list.diagnosed])).toEqual(lists.map((list) => [list.type, 0]));

        // Control: the listing a caller is served is diagnosed, on this kernel.
        const served = await protocol.getMetaItems({ type: 'object' });
        expect(served.items.every((it: any) => it._diagnostics !== undefined)).toBe(true);
    });
});
