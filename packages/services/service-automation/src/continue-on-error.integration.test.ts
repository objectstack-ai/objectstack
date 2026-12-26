// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `errorHandling.strategy: 'continue_on_error'` over the real stack
 * (`ObjectKernel`, `ObjectQLPlugin`, `driver-sql` on better-sqlite3 and the real
 * `AutomationServicePlugin`): a refused write is passed over, except where the
 * run stands in a transaction somebody else opened, which the plugin asks the
 * data engine about.
 */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationServicePlugin } from './plugin.js';
import type { AutomationEngine } from './engine.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const SYS = { isSystem: true } as const;
const NOTE = {
    name: 'pin_go_on_note', label: 'Note',
    fields: { title: { name: 'title', label: 'Title', type: 'text', required: true } },
};

let kernel: ObjectKernel;
let ql: ObjectQL;
let automation: AutomationEngine;

beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'fatal' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin({ suspendedRunStore: 'memory' }));
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');
    automation = kernel.getService<AutomationEngine>('automation');
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.connect();
    ql.registerDriver(driver, true);
    ql.registry.registerObject(NOTE as any, 'pin-go-on', 'pin-go-on');
    await ql.syncSchemas();
    await installDefaultOrganization(ql);

    const create = (id: string, title?: string) => ({
        id, type: 'create_record', label: id, config: { objectName: NOTE.name, fields: title ? { title } : {} },
    });
    automation.registerFlow('go_on', {
        name: 'go_on', label: 'Go on', type: 'autolaunched', runAs: 'system',
        errorHandling: { strategy: 'continue_on_error' },
        nodes: [
            { id: 'start', type: 'start', label: 'Start' },
            create('refused'), // `title` is required.
            create('kept', 'kept'),
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'refused' },
            { id: 'e2', source: 'refused', target: 'kept' },
            { id: 'e3', source: 'kept', target: 'end' },
        ],
    } as never);
}, 60_000);

afterAll(async () => {
    try { await kernel?.shutdown(); } catch { /* best-effort teardown */ }
});

const run = () => automation.execute('go_on', { tenantId: DEFAULT_ORGANIZATION_ID } as never);
const titles = async () => ((await ql.find(NOTE.name, { context: SYS } as never)) as Array<{ title: string }>).map((r) => r.title);

it('goes on past a refused write, and stops at it in a transaction somebody else opened', async () => {
    const inside = await (ql as any).transaction(run, SYS);
    expect(inside.success).toBe(false);
    expect(await titles()).toEqual([]);

    expect(await run()).toMatchObject({ success: true, summary: { failed: 1, acted: 1 } });
    expect(await titles()).toEqual(['kept']);
});
