// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44573] A notify step that loses the race for its `dedupKey` inside a
 * caller's open transaction skips its send and costs the caller nothing.
 *
 * ## Where the loss happens
 *
 * Two runs read "no such key" and both insert; the UNIQUE index on
 * `sys_notification.dedup_key` refuses the second. PostgreSQL ends the whole
 * transaction on a refused statement, so a run inside a caller's own unit of
 * work took the caller's rows with it.
 *
 * ## The two ways to lose, both forced
 *
 *  - To a run on ANOTHER connection that committed after this one looked the
 *    key up. PostgreSQL only: SQLite has one writer, so while a unit is open
 *    nobody else commits.
 *  - To a run in the SAME unit, which is how SQLite loses.
 *
 * A gate on the key lookup holds a run until the other has stored its row, or
 * until both have read "no such key"; nothing here is timed.
 *
 * ## The dialect axis
 *
 * SQLite always; PostgreSQL where `OS_TEST_POSTGRES_URL` is set, in a schema of
 * its own, a named skip otherwise. No CI job provisions the variable for this
 * package: the change that landed the cells carries its local PostgreSQL run.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysNotification } from '@objectstack/platform-objects';
import {
    createInboxChannel,
    INBOX_OBJECT,
    InboxMessage,
    MessagingService,
    NOTIFICATION_EVENT_OBJECT,
    NotificationPreference,
    NotificationReceipt,
} from '@objectstack/service-messaging';
import type { AutomationContext, IDataEngine } from '@objectstack/spec/contracts';
import { AutomationEngine } from '../engine.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from '../default-organization.testkit.js';
import { DUPLICATE_SKIP_WARNING } from './notify-dedup-key.js';
import { registerNotifyNode } from './notify-node.js';

const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const SYS = { context: { isSystem: true } } as const;
type Dialect = 'sqlite' | 'postgres';

const text = (name: string) => ({ name, label: name, type: 'text' as const });
const USER = { name: 'sys_user', label: 'User', tenancy: { enabled: false }, fields: { email: text('email') } };
const MEMBER = {
    name: 'sys_member', label: 'Member', tenancy: { enabled: false },
    fields: { user_id: text('user_id'), role: text('role'), organization_id: text('organization_id') },
};
const ORDER = { name: 'crm_order', label: 'Order', fields: { note: text('note') } };

function silentLogger(): any {
    const l: any = { info() {}, warn() {}, error() {}, debug() {} };
    l.child = () => l;
    return l;
}

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const clean of cleanups.splice(0).reverse()) await clean(); });

async function openDriver(dialect: Dialect): Promise<SqlDriver> {
    if (dialect === 'sqlite') {
        const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
        await driver.connect();
        cleanups.push(() => driver.disconnect());
        return driver;
    }
    const schema = `notify_unit_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
    const admin = new SqlDriver({ client: 'pg', connection: PG_URL! });
    await admin.connect();
    await admin.execute(`CREATE SCHEMA ${schema}`);
    const driver = new SqlDriver({ client: 'pg', connection: PG_URL!, searchPath: [schema], pool: { min: 0, max: 6 } });
    await driver.connect();
    cleanups.push(async () => {
        await driver.disconnect();
        await admin.execute(`DROP SCHEMA ${schema} CASCADE`);
        await admin.disconnect();
    });
    return driver;
}

/** One store, two automation engines (two servers), and a hook on the key lookup. */
async function boot(dialect: Dialect) {
    const driver = await openDriver(dialect);
    const ql = new ObjectQL();
    ql.registerDriver(driver, true);
    const PKG = '@objectstack/service-messaging';
    for (const object of [SysNotification, InboxMessage, NotificationReceipt, NotificationPreference, USER, MEMBER, ORDER]) {
        ql.registry.registerObject(object as any, PKG, PKG);
    }
    await installDefaultOrganization(ql);
    await ql.insert('sys_user', { id: 'usr_ann', email: 'ann@company.example' }, SYS);
    await ql.insert('sys_member', { user_id: 'usr_ann', role: 'member', organization_id: DEFAULT_ORGANIZATION_ID }, SYS);

    /** Runs after the key's lookup has answered and before its caller sees the answer. */
    let afterLookup: (() => Promise<void>) | undefined;
    const data = new Proxy(ql as any, {
        get(target, key) {
            const member = target[key];
            if (typeof member !== 'function') return member;
            if (key !== 'findOne') return member.bind(target);
            return async (object: string, query: any, options: any) => {
                const row = await member.call(target, object, query, options);
                if (object === NOTIFICATION_EVENT_OBJECT && query?.where?.dedup_key !== undefined) await afterLookup?.();
                return row;
            };
        },
    }) as IDataEngine;

    const logger = silentLogger();
    const messaging = new MessagingService({ logger, getData: () => data });
    messaging.registerChannel(createInboxChannel({ getData: () => data }));
    const servers = [0, 1].map(() => {
        const engine = new AutomationEngine(logger);
        registerNotifyNode(engine, {
            logger,
            getService: (name: string) => (name === 'messaging' ? messaging : name === 'data' ? data : undefined),
        } as any);
        engine.registerFlow('low_stock', {
            name: 'low_stock', label: 'Low stock', type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'tell', type: 'notify', label: 'Tell', config: { recipients: ['usr_ann'], title: 'Low stock', dedupKey: 'daily' } },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'tell' }, { id: 'e2', source: 'tell', target: 'end' }],
        } as any);
        return engine;
    });

    return {
        ql,
        onLookup(hook: (() => Promise<void>) | undefined) { afterLookup = hook; },
        /** One run on `server`: did it succeed, and what its notify step warned. */
        async run(server: 0 | 1) {
            const engine = servers[server]!;
            const { runId, success, error } = await engine.execute('low_stock', { tenantId: DEFAULT_ORGANIZATION_ID } as unknown as AutomationContext);
            const log = runId ? await engine.getRun(runId) : (await engine.listRuns('low_stock'))[0];
            return { success, error, warnings: (log?.steps ?? []).flatMap((step) => step.warnings ?? []) };
        },
        order: (note: string) => ql.insert('crm_order', { note, organization_id: DEFAULT_ORGANIZATION_ID }, SYS),
        orders: async () => ((await ql.find('crm_order', {}, SYS)) as any[]).map((row) => row.note).sort(),
        count: async (object: string) => ((await ql.find(object, {}, SYS)) as any[]).length,
    };
}

const SENT = { success: true, error: undefined, warnings: [] };
const SKIPPED = { success: true, error: undefined, warnings: [DUPLICATE_SKIP_WARNING] };

describe.skipIf(!PG_URL)('#44573 — a key lost to another connection, inside a caller\'s unit, over postgres', () => {
    it('the run skips and says why, and the caller\'s rows from before and after it are stored', async () => {
        const stack = await boot('postgres');
        let winner: unknown;
        let looked = false;
        // The first lookup is the caller's run. Its answer ("no such key") is
        // held until the other server's run, on its own connection, has committed.
        let release!: () => void;
        const winnerDone = new Promise<void>((resolve) => { release = resolve; });
        let callerLooked!: () => void;
        const callerHasLooked = new Promise<void>((resolve) => { callerLooked = resolve; });
        stack.onLookup(async () => {
            if (looked) return;
            looked = true;
            callerLooked();
            await winnerDone;
        });
        const other = callerHasLooked.then(async () => { winner = await stack.run(1); release(); });

        const loser = await stack.ql.transaction(async () => {
            await stack.order('before');
            const run = await stack.run(0);
            await stack.order('after');
            return run;
        }, SYS.context);
        await other;

        expect([winner, loser]).toEqual([SENT, SKIPPED]);
        expect(await stack.orders()).toEqual(['after', 'before']);
        expect(await stack.count(NOTIFICATION_EVENT_OBJECT)).toBe(1);
        expect(await stack.count(INBOX_OBJECT)).toBe(1);
    });
});

for (const dialect of ['sqlite', 'postgres'] as const) {
    describe.skipIf(dialect === 'postgres' && !PG_URL)(`#44573 — a key lost to a run in the same unit, over ${dialect}`, () => {
        it('one notification is sent whole, the other run skips, and the caller\'s rows are stored', async () => {
            const stack = await boot(dialect);
            let waiting = 2;
            let open!: () => void;
            const bothLooked = new Promise<void>((resolve) => { open = resolve; });
            stack.onLookup(async () => {
                if (waiting === 0) return;
                waiting -= 1;
                if (waiting === 0) open();
                await bothLooked;
            });

            const runs = await stack.ql.transaction(async () => {
                await stack.order('before');
                const both = await Promise.all([stack.run(0), stack.run(1)]);
                await stack.order('after');
                return both;
            }, SYS.context);

            expect(runs.sort((a, b) => a.warnings.length - b.warnings.length)).toEqual([SENT, SKIPPED]);
            expect(await stack.orders()).toEqual(['after', 'before']);
            expect(await stack.count(NOTIFICATION_EVENT_OBJECT)).toBe(1);
            expect(await stack.count(INBOX_OBJECT)).toBe(1);
        });
    });
}
