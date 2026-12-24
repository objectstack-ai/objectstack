// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44393] A notify step with a `dedupKey` sends one notification per key.
 *
 * ## The composition
 *
 * The real automation engine and notify node, the real `MessagingService` with
 * the inbox and email channels, and the real `ObjectQL` over a SQL store that
 * holds the platform's own `sys_notification` object, so the UNIQUE index the
 * overlap rests on is the one that ships, never a fixture's.
 *
 * ## The overlap is forced, not timed
 *
 * `emit()` first looks the key up, then inserts. A gate on that lookup holds
 * each run until both have read "no such key", so both go on to insert and
 * only the index can tell them apart. The two runs are on two automation
 * engines over one store, as two servers are: one engine already drops a
 * second run of the same flow and record while the first is in flight.
 *
 * ## The dialect axis
 *
 * Every case runs on SQLite. The cases also run on PostgreSQL where
 * `OS_TEST_POSTGRES_URL` is set, in a schema of their own, and are a named skip
 * otherwise. No CI job provisions that variable for this package, so the
 * PostgreSQL cells are red-capable and un-run in CI; the change that landed
 * them carries its local PostgreSQL run.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysNotification } from '@objectstack/platform-objects';
import {
    createEmailChannel,
    createInboxChannel,
    INBOX_OBJECT,
    InboxMessage,
    MessagingService,
    NOTIFICATION_EVENT_OBJECT,
    NotificationPreference,
    NotificationReceipt,
    NotificationTemplateStore,
} from '@objectstack/service-messaging';
import type { AutomationContext, IDataEngine } from '@objectstack/spec/contracts';
import { AutomationEngine } from '../engine.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from '../default-organization.testkit.js';
import { DUPLICATE_SKIP_WARNING, scopedDedupKey } from './notify-dedup-key.js';
import { registerNotifyNode } from './notify-node.js';

const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const OTHER_ORG = 'org_other';
const SYS = { context: { isSystem: true } } as const;

const text = (name: string) => ({ name, label: name, type: 'text' as const });
const USER = { name: 'sys_user', label: 'User', tenancy: { enabled: false }, fields: { email: text('email') } };
const MEMBER = {
    name: 'sys_member', label: 'Member', tenancy: { enabled: false },
    fields: { user_id: text('user_id'), role: text('role'), organization_id: text('organization_id') },
};
const LEAD = { name: 'crm_lead', label: 'Lead', fields: { applicant_email: { ...text('applicant_email'), type: 'email' as const } } };

function silentLogger(): any {
    const l: any = { info() {}, warn() {}, error() {}, debug() {} };
    l.child = () => l;
    return l;
}

/** The data engine as the messaging service reaches it, its key lookup held on demand. */
function gated(ql: ObjectQL): { data: IDataEngine; overlap(runs: number): void } {
    let waiting: { left: number; open: () => void; opened: Promise<void> } | undefined;
    const data = new Proxy(ql as any, {
        get(target, key) {
            const member = target[key];
            if (typeof member !== 'function') return member;
            if (key !== 'findOne') return member.bind(target);
            return async (object: string, query: any, options: any) => {
                const row = await member.call(target, object, query, options);
                if (waiting && object === NOTIFICATION_EVENT_OBJECT && query?.where?.dedup_key !== undefined) {
                    const gate = waiting;
                    if (--gate.left === 0) {
                        waiting = undefined;
                        gate.open();
                    }
                    await gate.opened;
                }
                return row;
            };
        },
    }) as IDataEngine;
    return {
        data,
        overlap(runs) {
            let open!: () => void;
            const opened = new Promise<void>((resolve) => { open = resolve; });
            waiting = { left: runs, open, opened };
        },
    };
}

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const clean of cleanups.splice(0).reverse()) await clean(); });

async function openDriver(dialect: 'sqlite' | 'postgres'): Promise<SqlDriver> {
    if (dialect === 'sqlite') {
        const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
        await driver.connect();
        cleanups.push(() => driver.disconnect());
        return driver;
    }
    const schema = `notify_key_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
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

async function boot(dialect: 'sqlite' | 'postgres') {
    const driver = await openDriver(dialect);
    const ql = new ObjectQL();
    ql.registerDriver(driver, true);
    const PKG = '@objectstack/service-messaging';
    for (const object of [SysNotification, InboxMessage, NotificationReceipt, NotificationPreference, USER, MEMBER, LEAD]) {
        ql.registry.registerObject(object as any, PKG, PKG);
    }
    await installDefaultOrganization(ql);
    await ql.insert('sys_user', { id: 'usr_ann', email: 'ann@company.example' }, SYS);
    for (const organization_id of [DEFAULT_ORGANIZATION_ID, OTHER_ORG]) {
        await ql.insert('sys_member', { user_id: 'usr_ann', role: 'member', organization_id }, SYS);
    }

    const { data, overlap } = gated(ql);
    const getData = () => data;
    const mailed: unknown[] = [];
    const logger = silentLogger();
    const messaging = new MessagingService({ logger, getData });
    messaging.registerChannel(createInboxChannel({ getData }));
    messaging.registerChannel(createEmailChannel({
        getEmail: () => ({ async send(input) { mailed.push(input.to); return { id: `mail_${mailed.length}` }; } }),
        getData,
        store: new NotificationTemplateStore({ getData: () => undefined }),
    }));
    const servers = [0, 1].map(() => {
        const engine = new AutomationEngine(logger);
        registerNotifyNode(engine, {
            logger,
            getService: (name: string) => (name === 'messaging' ? messaging : name === 'data' ? data : undefined),
        } as any);
        return engine;
    });

    return {
        ql, overlap, mailed,
        servers,
        flow(name: string, ...steps: Array<Record<string, unknown>>) { this.shippedFlow(null, name, ...steps); },
        /** The flow as `packageId` ships it, in that package's own slot; `null`: no package's. */
        shippedFlow(packageId: string | null, name: string, ...steps: Array<Record<string, unknown>>) {
            const nodes = steps.map((config, index) => ({
                id: `tell_${index + 1}`, type: 'notify', label: 'Tell',
                config: { recipients: ['usr_ann'], title: 'Low stock', ...config },
            }));
            const ids = ['start', ...nodes.map((node) => node.id), 'end'];
            for (const engine of servers) {
                engine.registerFlow(name, {
                    name, label: name, type: 'autolaunched',
                    nodes: [{ id: 'start', type: 'start', label: 'Start' }, ...nodes, { id: 'end', type: 'end', label: 'End' }],
                    edges: ids.slice(1).map((target, index) => ({ id: `e${index}`, source: ids[index]!, target })),
                } as any, packageId === null ? undefined : { source: 'package', packageId, holder: packageId });
            }
        },
        async run(
            name: string, context: Record<string, unknown> = { tenantId: DEFAULT_ORGANIZATION_ID }, server: 0 | 1 = 0, packageId?: string,
        ) {
            const engine = servers[server]!;
            const run = await (packageId === undefined
                ? engine.execute(name, context as unknown as AutomationContext)
                : engine.executeSlot(packageId, name, context as unknown as AutomationContext));
            const log = run.runId ? await engine.getRun(run.runId) : (await engine.listRuns(packageId === undefined ? name : engine.flowSlotKey(packageId, name)!))[0];
            return { run, steps: (log?.steps ?? []).filter((step) => step.nodeId.startsWith('tell_')) };
        },
        events: () => ql.find(NOTIFICATION_EVENT_OBJECT, {}, SYS) as Promise<any[]>,
        inbox: () => ql.find(INBOX_OBJECT, {}, SYS) as Promise<any[]>,
    };
}

const warningsOf = (result: { steps: ReadonlyArray<{ warnings?: string[] }> }) => result.steps.flatMap((step) => step.warnings ?? []);
const record = (id: string) => ({ tenantId: DEFAULT_ORGANIZATION_ID, object: 'crm_lead', record: { id } });
const KEY = 'low-stock-{{ record.id }}';

const DIALECTS = [
    { dialect: 'sqlite' as const, runs: true },
    { dialect: 'postgres' as const, runs: Boolean(PG_URL) },
];

for (const { dialect, runs } of DIALECTS) {
    describe.skipIf(!runs)(`#44393 — a notify step's dedupKey, over ${dialect}`, () => {
        it('two runs with one key send one notification, and the second run says why it sent none', async () => {
            const stack = await boot(dialect);
            stack.flow('low_stock', { dedupKey: KEY });

            const first = await stack.run('low_stock', record('sku_1'));
            const second = await stack.run('low_stock', record('sku_1'));

            expect([first.run.success, second.run.success]).toEqual([true, true]);
            expect(await stack.events()).toHaveLength(1);
            expect(await stack.inbox()).toHaveLength(1);
            expect(warningsOf(first)).toEqual([]);
            expect(warningsOf(second)).toEqual([DUPLICATE_SKIP_WARNING]);
            // The skipped send reads as every notify that reached nobody does.
            expect(second.run.summary).toMatchObject({ selected: 1, acted: 0 });
            // Another key is another notification.
            expect(warningsOf(await stack.run('low_stock', record('sku_2')))).toEqual([]);
            expect(await stack.events()).toHaveLength(2);
        });

        it('two overlapping runs with one key send one notification', async () => {
            const stack = await boot(dialect);
            stack.flow('low_stock', { dedupKey: KEY });

            stack.overlap(2);
            const results = await Promise.all([
                stack.run('low_stock', record('sku_1'), 0),
                stack.run('low_stock', record('sku_1'), 1),
            ]);

            expect(results.map(({ run }) => run.error)).toEqual([undefined, undefined]);
            expect(await stack.events()).toHaveLength(1);
            expect(await stack.inbox()).toHaveLength(1);
            expect(results.flatMap(warningsOf)).toEqual([DUPLICATE_SKIP_WARNING]);
        });

        it('without a key every run sends, and the event stores none', async () => {
            const stack = await boot(dialect);
            stack.flow('low_stock', {});

            const results = [await stack.run('low_stock', record('sku_1')), await stack.run('low_stock', record('sku_1'))];

            expect(results.flatMap(warningsOf)).toEqual([]);
            expect((await stack.events()).map((event) => event.dedup_key ?? null)).toEqual([null, null]);
            expect(await stack.inbox()).toHaveLength(2);
        });

        it('one key text counts apart per organization, per flow and per step', async () => {
            const stack = await boot(dialect);
            stack.flow('low_stock', { dedupKey: 'daily' }, { dedupKey: 'daily' });
            stack.flow('overdue', { dedupKey: 'daily' });

            await stack.run('low_stock');
            await stack.run('overdue');
            await stack.run('low_stock', { tenantId: OTHER_ORG });

            expect((await stack.events()).map((event) => event.dedup_key).sort()).toEqual([
                `flow-notify:${DEFAULT_ORGANIZATION_ID}:low_stock:tell_1:daily`,
                `flow-notify:${DEFAULT_ORGANIZATION_ID}:low_stock:tell_2:daily`,
                `flow-notify:${DEFAULT_ORGANIZATION_ID}:overdue:tell_1:daily`,
                `flow-notify:${OTHER_ORG}:low_stock:tell_1:daily`,
                `flow-notify:${OTHER_ORG}:low_stock:tell_2:daily`,
            ]);
        });

        it('a run that carries no organization shares its key with one that does', async () => {
            const stack = await boot(dialect);
            stack.flow('low_stock', { dedupKey: 'daily' });

            await stack.run('low_stock', { event: 'schedule', params: {} });
            const byPerson = await stack.run('low_stock');

            expect(warningsOf(byPerson)).toEqual([DUPLICATE_SKIP_WARNING]);
            expect((await stack.events()).map((event) => event.organization_id)).toEqual([DEFAULT_ORGANIZATION_ID]);
        });

        it('a node that sends in two parts sends both, once each', async () => {
            const stack = await boot(dialect);
            stack.flow('low_stock', { dedupKey: 'daily', channels: ['inbox', 'email'], recipients: ['usr_ann', 'stranger@example.com'] });

            const first = await stack.run('low_stock');
            const second = await stack.run('low_stock');

            expect(warningsOf(first)).toEqual([]);
            expect(warningsOf(second)).toEqual([DUPLICATE_SKIP_WARNING]);
            expect([...stack.mailed].sort()).toEqual(['ann@company.example', 'stranger@example.com']);
            expect(await stack.inbox()).toHaveLength(1);
        });

        it.each([
            { was: ['usr_ann'], now: ['usr_ann', 'stranger@example.com'], mailed: ['ann@company.example'] },
            { was: ['stranger@example.com'], now: ['usr_ann', 'stranger@example.com'], mailed: ['stranger@example.com'] },
            { was: ['usr_ann', 'stranger@example.com'], now: ['stranger@example.com'], mailed: ['ann@company.example', 'stranger@example.com'] },
        ])('a repeat is skipped whole when the recipients changed: $was, then $now', async ({ was, now, mailed }) => {
            const stack = await boot(dialect);
            const both = { dedupKey: 'daily', channels: ['inbox', 'email'] };
            stack.flow('low_stock', { ...both, recipients: was });
            await stack.run('low_stock');
            stack.flow('low_stock', { ...both, recipients: now });

            const repeat = await stack.run('low_stock');

            expect(warningsOf(repeat)).toEqual([DUPLICATE_SKIP_WARNING]);
            expect(repeat.run.summary).toMatchObject({ selected: now.length, acted: 0 });
            expect([...stack.mailed].sort()).toEqual(mailed);
        });

        it('another package\'s flow of the same name neither moves a key nor shares it', async () => {
            const stack = await boot(dialect);
            const run = (packageId: string) => stack.run('low_stock', undefined, 0, packageId);
            stack.shippedFlow('com.acme.alpha', 'low_stock', { dedupKey: 'daily' });
            expect(warningsOf(await run('com.acme.alpha'))).toEqual([]);

            stack.shippedFlow('com.acme.beta', 'low_stock', { dedupKey: 'daily' });

            expect(warningsOf(await run('com.acme.alpha'))).toEqual([DUPLICATE_SKIP_WARNING]);
            expect(warningsOf(await run('com.acme.beta'))).toEqual([]);
            // The other package leaves: its keys do not pass to the flow that stays.
            for (const engine of stack.servers) engine.withdrawFlowSlot('com.acme.alpha', 'low_stock');
            expect(warningsOf(await run('com.acme.beta'))).toEqual([DUPLICATE_SKIP_WARNING]);
            expect((await stack.events()).map((event) => event.dedup_key).sort()).toEqual([
                `flow-notify:${DEFAULT_ORGANIZATION_ID}:com.acme.alpha%2Flow_stock:tell_1:daily`,
                `flow-notify:${DEFAULT_ORGANIZATION_ID}:com.acme.beta%2Flow_stock:tell_1:daily`,
            ]);
        });

        it('a package\'s flow made in Studio keeps its key once it has a slot of its own', async () => {
            const stack = await boot(dialect);
            const alpha = 'com.acme.alpha';
            for (const engine of stack.servers) {
                engine.setFlowNameResolver(() => ({ status: 'resolved', via: 'sole-holder', holder: { kind: 'package', packageId: alpha } }) as any);
            }
            stack.flow('low_stock', { dedupKey: 'daily' });
            expect(warningsOf(await stack.run('low_stock'))).toEqual([]);

            stack.shippedFlow(alpha, 'low_stock', { dedupKey: 'daily' });

            expect(stack.servers[0]!.getFlowSlots('low_stock')).toEqual([{ packageId: alpha, name: 'low_stock' }]);
            expect(warningsOf(await stack.run('low_stock', undefined, 0, alpha))).toEqual([DUPLICATE_SKIP_WARNING]);
        });

        it('repeats to an email-field recipient are skipped, however many, and spend nothing of its hourly limit', async () => {
            const stack = await boot(dialect);
            await stack.ql.insert('crm_lead', { id: 'lead_1', applicant_email: 'visitor@example.com' }, SYS);
            const mail = { channels: 'email', recipients: { emailField: 'applicant_email' } };
            stack.flow('received', { ...mail, dedupKey: 'received-{{ record.id }}' });
            stack.flow('other', mail);

            const results = [];
            for (let i = 0; i < 8; i += 1) results.push(await stack.run('received', record('lead_1')));

            expect(results.map(({ run }) => run.success)).toEqual(Array(8).fill(true));
            expect(stack.mailed).toEqual(['visitor@example.com']);
            // One send of five is spent: four more pass, the next is refused.
            const others = [];
            for (let i = 0; i < 5; i += 1) others.push((await stack.run('other', record('lead_1'))).run.success);
            expect(others).toEqual([true, true, true, true, false]);
        });

        it('a key that renders no text fails the step and sends nothing', async () => {
            const stack = await boot(dialect);
            stack.flow('low_stock', { dedupKey: '{{ record.sku }}' });

            const { run } = await stack.run('low_stock', record('sku_1'));

            expect(run.success).toBe(false);
            expect(run.error).toContain('`dedupKey` rendered no text');
            expect(await stack.events()).toEqual([]);
        });

        it('a key longer than the column holds still tells two keys apart', async () => {
            const stack = await boot(dialect);
            stack.flow('low_stock', { dedupKey: `${'x'.repeat(300)}{{ record.id }}` });

            const seen = [];
            for (const id of ['a', 'b', 'a']) seen.push(warningsOf(await stack.run('low_stock', record(id))).length);

            expect(seen).toEqual([0, 0, 1]);
            expect(await stack.events()).toHaveLength(2);
        });
    });
}

describe('#44393 — scopedDedupKey', () => {
    it('no scope part can spell a separator, so two scopes never share a key', () => {
        const scope = { organizationId: 'o', flow: 'f', nodeId: 'n:x' };
        expect(scopedDedupKey(scope, 'k')).not.toBe(scopedDedupKey({ ...scope, nodeId: 'n' }, 'x:k'));
        expect(scopedDedupKey({ ...scope, organizationId: undefined }, 'k')).not.toBe(scopedDedupKey(scope, 'k'));
    });
});
