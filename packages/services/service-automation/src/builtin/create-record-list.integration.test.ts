// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `create_record` with a `collection`: one step creates a list of records.
 *
 * Every case runs a whole flow over a real `ObjectQL` and `SqlDriver`, and
 * reads what the store holds afterwards, not only what the step answered.
 *
 * ## The dialect axis
 *
 * SQLite always; PostgreSQL where `OS_TEST_POSTGRES_URL` is set, in a schema of
 * its own, a named skip otherwise. PostgreSQL ends a whole transaction on one
 * refused statement and SQLite does not, which is what the group's fall-back to
 * one by one has to survive. No CI job provisions the variable for this
 * package: the change that landed the cells carries its local PostgreSQL run.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { AutomationContext, FlowDryRunWriteStep } from '@objectstack/spec/contracts';
import { AutomationEngine } from '../engine.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from '../default-organization.testkit.js';
import { registerCrudNodes } from './crud-nodes.js';
import { registerLogicNodes } from './logic-nodes.js';
import { registerLoopNode } from './loop-node.js';

const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const SYS = { context: { isSystem: true } } as const;
type Dialect = 'sqlite' | 'postgres';
type Rec = Record<string, any>;

const cel = (source: string) => ({ dialect: 'cel', source });
const text = (name: string, more: Rec = {}) => ({ name, label: name, type: 'text' as const, ...more });
const CAMPAIGN = {
    name: 'crm_campaign', label: 'Campaign',
    fields: {
        name: text('name'),
        members: { name: 'members', label: 'Members', type: 'summary', summaryOperations: { object: 'crm_member', function: 'count', relationshipField: 'campaign' } },
    },
};
const MEMBER = {
    name: 'crm_member', label: 'Member',
    indexes: [{ fields: ['campaign', 'person'], unique: true }],
    fields: {
        campaign: { name: 'campaign', label: 'Campaign', type: 'lookup', reference: 'crm_campaign', required: true },
        person: text('person', { required: true }),
        status: { name: 'status', label: 'Status', type: 'select', options: [{ value: 'sent', label: 'Sent' }, { value: 'done', label: 'Done' }] },
        locked: text('locked', { readonly: true }),
        place: { name: 'place', label: 'Place', type: 'number' },
    },
};
const NOTE = { name: 'crm_note', label: 'Note', fields: { body: text('body') } };

const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => { for (const clean of cleanups.splice(0).reverse()) await clean(); });

async function openDriver(dialect: Dialect): Promise<SqlDriver> {
    if (dialect === 'sqlite') {
        const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
        await driver.connect();
        cleanups.push(() => driver.disconnect());
        return driver;
    }
    const schema = `create_list_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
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

/** A store whose transaction handle takes no savepoint, as the in-memory and the MongoDB driver's. */
async function withoutSavepoints(): Promise<SqlDriver> {
    const driver = await openDriver('sqlite');
    const begin = driver.beginTransaction.bind(driver) as (...a: unknown[]) => Promise<unknown>;
    (driver as any).beginTransaction = async (...a: unknown[]) => Object.defineProperty(await begin(...a) as object, 'transaction', { value: undefined });
    return driver;
}

interface Boot {
    /** What the node's config adds to or replaces in the standard one. */
    config?: Rec;
    security?: Rec;
    /** What the node reaches as `data` instead of the engine itself. */
    data?: (ql: any) => unknown;
    driver?: any;
    nodes?: (list: Rec) => { nodes: Rec[]; edges: Rec[] };
    runAs?: 'user' | 'system';
}

async function boot(dialect: Dialect, options: Boot = {}) {
    const driver = options.driver ?? await openDriver(dialect);
    const ql = new ObjectQL() as any;
    ql.registerDriver(driver, true);
    for (const object of [CAMPAIGN, MEMBER, NOTE]) ql.registry.registerObject(structuredClone(object), 'crm', 'crm');
    await installDefaultOrganization(ql);
    const campaign = String((await ql.insert('crm_campaign', { name: 'Spring' }, SYS)).id);

    const errors: string[] = [];
    const logger: any = { info() {}, warn() {}, debug() {}, error(m: string) { errors.push(m); }, child: () => logger };
    const engine = new AutomationEngine(logger);
    const data = options.data ? options.data(ql) : ql;
    const ctx: any = { logger, getService: (name: string) => (name === 'data' ? data : name === 'security' ? options.security : undefined) };
    registerCrudNodes(engine, ctx);
    registerLogicNodes(engine, ctx);
    registerLoopNode(engine, ctx);

    const list = {
        id: 'enroll', type: 'create_record', label: 'Enroll',
        config: {
            objectName: 'crm_member', collection: cel('people'), iteratorVariable: 'person',
            fields: { campaign: cel('campaign'), person: cel('person.name'), status: 'sent' },
            outputVariable: 'enrolled',
            ...options.config,
        },
    };
    const line = { nodes: [list], edges: [{ id: 'e1', source: 'start', target: 'enroll' }, { id: 'e2', source: 'enroll', target: 'end' }] };
    const body = options.nodes?.(list) ?? line;
    const flow = {
        name: 'enroll_people', label: 'Enroll', type: 'autolaunched', runAs: options.runAs ?? 'system',
        variables: [
            { name: 'people', type: 'list', isInput: true }, { name: 'campaign', type: 'text', isInput: true },
            { name: 'enrolled', type: 'object', isOutput: true }, { name: 'seen', type: 'object', isOutput: true },
        ],
        nodes: [{ id: 'start', type: 'start', label: 'Start' }, ...body.nodes, { id: 'end', type: 'end', label: 'End' }],
        edges: body.edges,
    };
    engine.registerFlow('enroll_people', flow as any);

    return {
        ql, engine, campaign, errors, flow, driver,
        async run(people: unknown, more: Rec = {}) {
            const answer = await engine.execute('enroll_people', {
                tenantId: DEFAULT_ORGANIZATION_ID, userId: 'u1', params: { people, campaign }, ...more,
            } as unknown as AutomationContext) as Rec;
            const log = answer.runId ? await engine.getRun(answer.runId) : (await engine.listRuns('enroll_people'))[0];
            const step = (log?.steps ?? []).find((s: Rec) => s.nodeId === 'enroll') as Rec | undefined;
            return { success: answer.success as boolean, error: answer.error as string | undefined, enrolled: answer.output?.enrolled as Rec, output: answer.output as Rec, step, summary: answer.summary as Rec, answer };
        },
        members: async () => ((await ql.find('crm_member', { orderBy: [{ field: 'person', order: 'asc' }] }, SYS)) as Rec[]),
        names: async () => ((await ql.find('crm_member', {}, SYS)) as Rec[]).map((r) => r.person).sort(),
        notes: async () => ((await ql.find('crm_note', {}, SYS)) as Rec[]).map((r) => r.body).sort(),
        total: async () => Number((await ql.findOne('crm_campaign', { where: { id: campaign } }, SYS)).members),
        enrollFirst: (person: string) => ql.insert('crm_member', { campaign, person }, SYS),
    };
}

/** `p000`, `p001`, … so that sorted names are in list order. */
const people = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `p${String(i).padStart(3, '0')}` }));
const nameList = (n: number) => people(n).map((p) => p.name);
const refuse = (message: string, status = 422, code = 'NOT_WELCOME') => Object.assign(new Error(message), { status, code });

/** A hook as an app declares it, `onError` included. One package each: binding replaces a package's hooks. */
function declareHook(ql: any, event: string, onError: 'abort' | 'log', handler: (ctx: Rec) => Promise<void>, more: Rec = {}): void {
    ql.bindHooks([{ name: `probe_${event.toLowerCase()}`, object: 'crm_member', events: [event], handler, onError, ...more }], { packageId: `crm_${more.name ?? event}` });
}

/** Counts the engine calls the node makes. */
function counted(ql: any, counts: Rec): unknown {
    return new Proxy(ql, {
        get(target, key) {
            const member = target[key];
            if (typeof member !== 'function') return member;
            return (...args: any[]) => {
                if (key in counts) counts[key as string]++;
                return member.apply(target, args);
            };
        },
    });
}

for (const dialect of ['sqlite', 'postgres'] as const) {
    describe.skipIf(dialect === 'postgres' && !PG_URL)(`create_record over a list, over ${dialect}`, () => {
        it('creates one record per item, in list order, with the parent total and the run totals', async () => {
            const counts = { insertMany: 0, insert: 0 };
            const crm = await boot(dialect, {
                config: { indexVariable: 'i', fields: { campaign: cel('campaign'), person: cel('person.name'), status: 'sent', place: cel('i') } },
                data: (ql) => counted(ql, counts),
            });
            const { success, enrolled, step } = await crm.run(people(120));
            expect(success).toBe(true);
            const rows = await crm.members();
            expect(rows.map((r) => [r.person, Number(r.place), r.status])).toEqual(nameList(120).map((n, i) => [n, i, 'sent']));
            expect(enrolled).toEqual({ total: 120, created: 120, refused: 0, ids: rows.map((r) => r.id), refusals: [] });
            expect(step?.metrics).toEqual({ acted: 120 });
            expect(step?.warnings).toBeUndefined();
            expect(await crm.total()).toBe(120);
            expect(counts).toEqual({ insertMany: 3, insert: 0 });
        });

        it('answers a duplicate and a bad value as refused records and creates the others', async () => {
            const crm = await boot(dialect, { config: { fields: { campaign: cel('campaign'), person: cel('person.name'), status: cel('person.status') } } });
            await crm.enrollFirst('p003');
            const list = people(60).map((p, i) => ({ ...p, status: i === 55 ? 'nope' : 'sent' }));
            const { success, enrolled, answer } = await crm.run(list);
            expect(success).toBe(true);
            expect(enrolled).toMatchObject({ total: 60, created: 58, refused: 2 });
            // The run's own answer says it beside `success`, the code in its wire spelling.
            expect(answer.refusedWrites).toEqual([{
                object: 'crm_member', total: 60, written: 58, refused: 2,
                first: { code: 'UNIQUE_VIOLATION', message: expect.any(String), userMessage: expect.any(String) },
            }]);
            expect(enrolled.refusals.map((r: Rec) => [r.index, r.code])).toEqual([[3, 'DUPLICATE_RECORD'], [55, 'VALIDATION_FAILED']]);
            expect(enrolled.refusals.every((r: Rec) => typeof r.message === 'string' && r.message.length > 0)).toBe(true);
            expect(enrolled.ids).toHaveLength(58);
            expect(await crm.names()).toEqual(nameList(60).filter((n) => n !== 'p055'));
            expect(await crm.total()).toBe(59);
        });

        it('hands a hook with `batch: true` the records of a group at once, and one by one after a refusal', async () => {
            const crm = await boot(dialect);
            const sizes: number[] = [];
            declareHook(crm.ql, 'beforeInsert', 'abort', async (ctx) => {
                sizes.push(ctx.records.length);
                for (const { index, input } of ctx.records) {
                    if (input.person === 'p003') throw refuse('p003 is not welcome');
                    input.place = index;
                }
            }, { batch: true });
            expect((await crm.run(people(3))).enrolled).toMatchObject({ created: 3, refused: 0 });
            expect((await crm.members()).map((r) => Number(r.place))).toEqual([0, 1, 2]);
            expect((await crm.run(people(5).slice(3))).enrolled).toMatchObject({ created: 1, refused: 1 });
            expect([sizes, await crm.names()]).toEqual([[3, 2, 1, 1], ['p000', 'p001', 'p002', 'p004']]);
        });

        it.each(['beforeInsert', 'afterInsert'])('a declared %s hook that refuses one record costs the others nothing', async (event) => {
            const crm = await boot(dialect);
            declareHook(crm.ql, event, 'abort', async (ctx) => {
                if ((ctx.result ?? ctx.input.data ?? ctx.input).person === 'p002') throw refuse('p002 is not welcome');
            });
            const { success, enrolled } = await crm.run(people(5));
            expect(success).toBe(true);
            expect(enrolled.refusals).toEqual([{ index: 2, message: 'p002 is not welcome', code: expect.any(String) }]);
            expect(await crm.names()).toEqual(['p000', 'p001', 'p003', 'p004']);
            expect(enrolled.ids).toEqual((await crm.members()).map((r) => r.id));
            expect(await crm.total()).toBe(4);
        });

        it('succeeds with a warning when every record is refused, and lists the first 200', async () => {
            const crm = await boot(dialect, { config: { fields: { campaign: cel('campaign'), person: cel('person.name'), status: 'nope' } } });
            const { success, enrolled, step, answer } = await crm.run(people(230));
            expect(success).toBe(true);
            expect(enrolled).toMatchObject({ total: 230, created: 0, refused: 230, ids: [], refusalsTruncated: true });
            expect(enrolled.refusals.map((r: Rec) => r.index)).toEqual(Array.from({ length: 200 }, (_, i) => i));
            expect(step?.warnings).toEqual([expect.stringContaining('none of the 230 records was created')]);
            expect(step?.metrics).toEqual({ acted: 0 });
            expect(answer.refusedWrites).toEqual([{
                object: 'crm_member', total: 230, written: 0, refused: 230, first: { code: 'VALIDATION_FAILED', message: expect.any(String) },
            }]);
            expect(await crm.names()).toEqual([]);
        });

        it('stops at a fault, says what was created, and lets a fault path read it', async () => {
            const crm = await boot(dialect, {
                nodes: (list) => ({
                    nodes: [list, { id: 'read', type: 'assignment', label: 'Read', config: { assignments: { seen: cel('enrolled') } } }],
                    edges: [
                        { id: 'e1', source: 'start', target: 'enroll' }, { id: 'e2', source: 'enroll', target: 'end' },
                        { id: 'e3', source: 'enroll', target: 'read', type: 'fault' }, { id: 'e4', source: 'read', target: 'end' },
                    ],
                }),
            });
            crm.ql.registerHook('beforeInsert', async (ctx: Rec) => {
                if (ctx.input.data.person === 'p057') throw new Error('the lookup service is down');
            }, { object: 'crm_member' });
            const { output, step } = await crm.run(people(70));
            expect(step?.status).toBe('failure');
            expect(step?.error.message).toContain('failed at item 57: the lookup service is down');
            expect(step?.error.message).toContain('Of 70 records, 57 were created and 0 refused; 13 have no result.');
            expect(step?.metrics).toEqual({ acted: 57 });
            expect(output.seen).toMatchObject({ total: 70, created: 57, refused: 0 });
            expect(await crm.names()).toEqual(nameList(57));
        });

        it('stops at a hook that refuses in its own words and declares no status (#44709)', async () => {
            const crm = await boot(dialect);
            const thrown = Object.assign(new Error("hook 'gate' threw: Error: p002 is not welcome"), { name: 'SandboxError', innerMessage: 'p002 is not welcome' });
            crm.ql.registerHook('beforeInsert', async (ctx: Rec) => {
                if (ctx.input.data.person === 'p002') throw thrown;
            }, { object: 'crm_member' });
            const { success, error } = await crm.run(people(5));
            expect(success).toBe(false);
            expect(error).toContain('failed at item 2:');
            expect(await crm.names()).toEqual(['p000', 'p001']);
        });

        // A hook that runs after the write and declares no `onError` throws with
        // the record stored, whatever the throw says. So it is no refusal.
        it.each([['a fault', new Error('mailer down')], ['a refusal', refuse('mailer down')]])('stops at %s that comes once the record is stored, and says so', async (_what, thrown) => {
            const crm = await boot(dialect);
            crm.ql.registerHook('afterInsert', async (ctx: Rec) => {
                if (ctx.result.person === 'p001') throw thrown;
            }, { object: 'crm_member' });
            const { success, error } = await crm.run(people(3));
            expect(success).toBe(false);
            expect(error).toContain('failed at item 1: mailer down (that record is stored');
            expect(await crm.names()).toEqual(['p000', 'p001']);
        });

        it('a log-only hook whose statement fails loses no record of its group', async () => {
            const crm = await boot(dialect);
            await crm.ql.insert('crm_note', { id: 'taken', body: 'first' }, SYS);
            let failed = 0;
            declareHook(crm.ql, 'afterInsert', 'log', async () => {
                await crm.ql.insert('crm_note', { id: 'taken', body: 'second' }, SYS).catch((e: unknown) => { failed++; throw e; });
            });
            const { success, error, enrolled } = await crm.run(people(4));
            expect({ success, error, created: enrolled?.created }).toEqual({ success: true, error: undefined, created: 4 });
            expect(await crm.names()).toEqual(nameList(4));
            expect(failed).toBeGreaterThanOrEqual(4);
        });

        it('a transaction the driver refuses with a 5xx still creates every record', async () => {
            const driver = await openDriver(dialect);
            const begin = driver.beginTransaction.bind(driver);
            let refused = 0;
            (driver as any).beginTransaction = async (...a: any[]) => {
                if (refused++ === 0) throw Object.assign(new Error('no connection left'), { status: 503 });
                return (begin as any)(...a);
            };
            const crm = await boot(dialect, { driver });
            refused = 0;
            const { success, enrolled } = await crm.run(people(60));
            expect({ success, created: enrolled.created }).toEqual({ success: true, created: 60 });
            expect(await crm.names()).toEqual(nameList(60));
        });

        it.each([
            ['the transaction lost to another one', { code: 'LOCK_CONFLICT', status: 409, message: 'The transaction conflicted with another one' }],
            ['the database rolled it back', 'ROLLBACK'],
        ])('writes a group one by one when its commit answers that %s', async (_what, answer) => {
            const driver = await openDriver(dialect);
            const crm = await boot(dialect, { driver });
            const commit = driver.commit.bind(driver);
            let commits = 0;
            (driver as any).commit = async (trx: unknown) => {
                if (commits++ > 0) return commit(trx as never);
                await driver.rollback(trx as never);
                // The driver's own error for PostgreSQL's answer to the COMMIT of
                // an aborted transaction: the node knows it by its first words.
                if (typeof answer === 'string') return commit({ commit: async () => ({ response: { command: answer } }) } as never);
                throw Object.assign(new Error(answer.message), { code: answer.code, status: answer.status });
            };
            const { success, error, enrolled } = await crm.run(people(60));
            expect({ success, error, created: enrolled?.created }).toEqual({ success: true, error: undefined, created: 60 });
            expect(await crm.names()).toEqual(nameList(60));
        });

        it('stops where a commit fails without saying what became of the group', async () => {
            const driver = await openDriver(dialect);
            const crm = await boot(dialect, { driver });
            const commit = driver.commit.bind(driver);
            (driver as any).commit = async (trx: unknown) => { await commit(trx as never); throw new Error('Connection terminated unexpectedly'); };
            const { success, error, enrolled } = await crm.run(people(60));
            expect(success).toBe(false);
            expect(error).toContain('the commit of items 0 to 49 failed, so it is not known whether they are stored');
            // The commit had gone through: nothing was written a second time.
            expect(await crm.names()).toEqual(nameList(50));
            expect(enrolled).toBeUndefined();
        });

        it('inside an open transaction, a refused record leaves it usable and it all commits together', async () => {
            const crm = await boot(dialect);
            await crm.enrollFirst('p004');
            const ran = await crm.ql.transaction(async () => {
                await crm.ql.insert('crm_note', { body: 'before' }, SYS);
                const answer = await crm.run(people(60));
                await crm.ql.insert('crm_note', { body: 'after' }, SYS);
                return answer;
            }, SYS.context);
            expect(ran.success).toBe(true);
            expect(ran.enrolled).toMatchObject({ total: 60, created: 59, refused: 1 });
            expect(await crm.names()).toEqual(nameList(60));
            expect(await crm.notes()).toEqual(['after', 'before']);
        });

        it('inside an open transaction, all of it is undone when that rolls back', async () => {
            const crm = await boot(dialect);
            await expect(crm.ql.transaction(async () => {
                expect((await crm.run(people(5))).success).toBe(true);
                throw new Error('changed my mind');
            }, SYS.context)).rejects.toThrow('changed my mind');
            expect(await crm.names()).toEqual([]);
        });

        it('a second pass over the same list creates nothing twice under a unique index', async () => {
            const crm = await boot(dialect);
            await crm.run(people(12));
            const again = await crm.run(people(12));
            expect(again.enrolled).toMatchObject({ total: 12, created: 0, refused: 12 });
            expect(await crm.names()).toEqual(nameList(12));
        });

        it('counts the records of a stale roll-up as created', async () => {
            const crm = await boot(dialect);
            crm.ql.registerHook('beforeUpdate', async () => { throw new Error('campaign is frozen'); }, { object: 'crm_campaign' });
            const { success, enrolled } = await crm.run(people(4));
            expect({ success, created: enrolled?.created }).toEqual({ success: true, created: 4 });
            expect(await crm.names()).toEqual(nameList(4));
            expect(await crm.total()).toBe(0);
            // Said once per summary field per process, so by the first cell alone.
            if (dialect === 'sqlite') expect(crm.errors.join('\n')).toContain('"crm_campaign.members" could not be recomputed');
        });
    });
}

describe('create_record over a list — values, names and refusals before any write', () => {
    it('gives the item and index names back what they held', async () => {
        const crm = await boot('sqlite', {
            config: { iteratorVariable: undefined, indexVariable: 'i', collection: cel('item.people'), fields: { campaign: cel('campaign'), person: cel('item.name') } },
            nodes: (list) => ({
                nodes: [{
                    id: 'each', type: 'loop', label: 'Each',
                    config: {
                        collection: cel('people'), iteratorVariable: 'item',
                        body: {
                            nodes: [list, { id: 'after', type: 'assignment', label: 'After', config: { assignments: { seen: cel('item.team') } } }],
                            edges: [{ id: 'b1', source: 'enroll', target: 'after' }],
                        },
                    },
                }],
                edges: [{ id: 'e1', source: 'start', target: 'each' }, { id: 'e2', source: 'each', target: 'end' }],
            }),
        });
        const { success, output, error } = await crm.run([{ team: 'red', people: people(2) }, { team: 'blue', people: [{ name: 'z' }] }]);
        expect({ success, error }).toEqual({ success: true, error: undefined });
        expect(output.seen).toBe('blue');
        expect(await crm.names()).toEqual(['p000', 'p001', 'z']);
    });

    it('writes nothing when one value cannot be computed, and names the item', async () => {
        const crm = await boot('sqlite');
        const { success, error } = await crm.run([{ name: 'a' }, { nickname: 'b' }, { name: 'c' }]);
        expect(success).toBe(false);
        expect(error).toContain("create_record 'enroll': item 1: ");
        expect(await crm.names()).toEqual([]);
    });

    it('refuses a value that is no list, and a list over the cap', async () => {
        const crm = await boot('sqlite');
        expect((await crm.run({ name: 'a' })).error).toContain("create_record 'enroll': collection evaluated to a map, not a list");
        expect((await crm.run(Array.from({ length: 10_001 }, () => ({ name: 'a' })))).error)
            .toContain("create_record 'enroll': collection length 10001 exceeds the 10000 cap");
        expect(await crm.names()).toEqual([]);
    });

    it.each([
        ['a value that cannot be computed', [{ name: 'a' }, { nickname: 'b' }], 2, 'people'],
        ['a value that is no list', { name: 'a' }, 0, 'people'],
        ['a list over the cap', Array.from({ length: 10_001 }, () => ({ name: 'a' })), 10_001, 'people'],
        ['a list expression that fails', [{ name: 'a' }], 0, 'people[7]'],
    ])('lets a fault path read that nothing was created after %s', async (_what, list, total, collection) => {
        const crm = await boot('sqlite', {
            config: { collection: cel(collection) },
            nodes: (enroll) => ({
                nodes: [
                    { id: 'before', type: 'assignment', label: 'Before', config: { assignments: { enrolled: 'an earlier result' } } },
                    enroll,
                    { id: 'read', type: 'assignment', label: 'Read', config: { assignments: { seen: cel('enrolled') } } },
                ],
                edges: [
                    { id: 'e1', source: 'start', target: 'before' }, { id: 'e2', source: 'before', target: 'enroll' }, { id: 'e3', source: 'enroll', target: 'end' },
                    { id: 'e4', source: 'enroll', target: 'read', type: 'fault' }, { id: 'e5', source: 'read', target: 'end' },
                ],
            }),
        });
        const { output, step } = await crm.run(list);
        expect(step?.status).toBe('failure');
        expect(output.seen).toEqual({ total, created: 0, refused: 0, ids: [], refusals: [] });
        expect(await crm.names()).toEqual([]);
    });

    it('creates nothing from an empty list, and says so without a warning', async () => {
        const crm = await boot('sqlite', { security: { canWriteObject: async () => false } });
        const { success, enrolled, step } = await crm.run([]);
        expect(success).toBe(true);
        expect(enrolled).toEqual({ total: 0, created: 0, refused: 0, ids: [], refusals: [] });
        expect(step?.warnings).toBeUndefined();
    });

    it.each([
        ['a denial', async () => false],
        ['a check that throws', async () => { throw new Error('no grants'); }],
    ])('fails before any write on %s of the object', async (_what, canWriteObject) => {
        const asked: unknown[][] = [];
        const crm = await boot('sqlite', { runAs: 'user', security: { canWriteObject: (...a: unknown[]) => { asked.push(a); return canWriteObject(); } } });
        const { success, error, answer } = await crm.run(people(60));
        expect(success).toBe(false);
        expect(error).toContain("This run may not create 'crm_member' records");
        expect(answer.innerRefusal).toMatchObject({ code: 'PERMISSION_DENIED' });
        expect(asked).toEqual([['crm_member', 'insert', expect.objectContaining({ userId: 'u1' })]]);
        expect(await crm.names()).toEqual([]);
    });

    it('says once which read-only field was not written', async () => {
        const crm = await boot('sqlite', { runAs: 'user', config: { fields: { campaign: cel('campaign'), person: cel('person.name'), locked: 'x' } } });
        const { success, step, answer } = await crm.run(people(60));
        expect(success).toBe(true);
        expect(step?.warnings).toEqual([expect.stringContaining('requested field(s) [locked] were NOT written')]);
        expect(answer.droppedFields).toEqual([{ object: 'crm_member', fields: ['locked'], reason: 'readonly' }]);
    });

    it('writes a text field per item, and reads the organization language once', async () => {
        const crm = await boot('sqlite', { config: { fields: { campaign: cel('campaign'), person: { dialect: 'template', source: 'Dear {{ person.name }}' } } } });
        let reads = 0;
        (crm.engine as any).organizationLocale = async () => { reads++; return undefined; };
        const { success, error } = await crm.run(people(3));
        expect({ success, error }).toEqual({ success: true, error: undefined });
        expect(await crm.names()).toEqual(['Dear p000', 'Dear p001', 'Dear p002']);
        expect(reads).toBe(1);
    });

    it('answers placeholders with no data engine, and counts no row', async () => {
        const crm = await boot('sqlite', { data: () => undefined });
        const { success, enrolled, step } = await crm.run(people(2));
        expect(success).toBe(true);
        expect(enrolled).toMatchObject({ total: 2, created: 2, refused: 0 });
        expect(step?.metrics).toEqual({ acted: 0 });
        expect(await crm.names()).toEqual([]);
    });
});

describe('create_record over a list — reading the result', () => {
    it('a later step names each refused record by its position in the list', async () => {
        const crm = await boot('sqlite', {
            nodes: (list) => ({
                nodes: [list, { id: 'read', type: 'assignment', label: 'Read', config: { assignments: { seen: cel('enrolled.refusals.map(r, people[r.index].name + ": " + r.message)') } } }],
                edges: [{ id: 'e1', source: 'start', target: 'enroll' }, { id: 'e2', source: 'enroll', target: 'read' }, { id: 'e3', source: 'read', target: 'end' }],
            }),
        });
        declareHook(crm.ql, 'beforeInsert', 'abort', async (ctx) => { if ((ctx.input.data ?? ctx.input).person === 'p001') throw refuse('no room'); });
        const { output, error } = await crm.run(people(3));
        expect(error).toBeUndefined();
        expect(output.seen).toEqual(['p001: no room']);
    });
});

describe('create_record over a list — where no group is possible', () => {
    it('goes one by one on a store without savepoints, and still answers each record', async () => {
        const counts = { insertMany: 0, insert: 0 };
        const crm = await boot('sqlite', { driver: await withoutSavepoints(), data: (ql) => counted(ql, counts) });
        await crm.enrollFirst('p001');
        const { success, enrolled } = await crm.run(people(5));
        expect(success).toBe(true);
        expect(enrolled).toMatchObject({ total: 5, created: 4, refused: 1, refusals: [{ index: 1, code: 'DUPLICATE_RECORD' }] });
        expect(counts).toEqual({ insertMany: 0, insert: 5 });
    });

    it('goes one by one for an object on another datasource', async () => {
        const other = await openDriver('sqlite');
        const counts = { insertMany: 0, insert: 0 };
        const crm = await boot('sqlite', {
            config: { objectName: 'far_member', fields: { person: cel('person.name') } },
            data: (ql) => counted(ql, counts),
        });
        Object.defineProperty(other, 'name', { value: 'far' });
        crm.ql.registerDriver(other);
        crm.ql.registry.registerObject({ name: 'far_member', label: 'Far', datasource: 'far', tenancy: { enabled: false }, fields: { person: text('person', { required: true }) } }, 'crm', 'crm');
        await crm.ql.syncSchemas();
        const { success, enrolled, error } = await crm.run([{ name: 'a' }, { name: '' }, { name: 'c' }]);
        expect({ success, error }).toEqual({ success: true, error: undefined });
        expect(enrolled).toMatchObject({ total: 3, created: 2, refused: 1 });
        expect(counts).toEqual({ insertMany: 0, insert: 3 });
    });

    it.each([['commits', ['p000']], ['rolls back', []]])('stops at the first refusal inside a transaction that takes no savepoint, and what it created before stays if that %s', async (end, stored) => {
        const crm = await boot('sqlite', {
            driver: await withoutSavepoints(),
            nodes: (list) => ({
                nodes: [list, { id: 'read', type: 'assignment', label: 'Read', config: { assignments: { seen: cel('enrolled') } } }],
                edges: [
                    { id: 'e1', source: 'start', target: 'enroll' }, { id: 'e2', source: 'enroll', target: 'end' },
                    { id: 'e3', source: 'enroll', target: 'read', type: 'fault' }, { id: 'e4', source: 'read', target: 'end' },
                ],
            }),
        });
        crm.ql.registerHook('beforeInsert', async (ctx: Rec) => {
            if (ctx.input.data.person === 'p001') throw refuse('no');
        }, { object: 'crm_member' });
        let ran: Awaited<ReturnType<typeof crm.run>> | undefined;
        const unit = crm.ql.transaction(async () => {
            ran = await crm.run(people(3));
            if (end === 'rolls back') throw new Error('changed my mind');
        }, SYS.context);
        await (end === 'commits' ? unit : expect(unit).rejects.toThrow('changed my mind'));
        expect(ran?.step?.status).toBe('failure');
        expect(ran?.step?.error.message).toContain('failed at item 1: no');
        expect(ran?.step?.error.message).toContain('takes no savepoint');
        // The refusal that ends the step is the step's error, not one of its results.
        expect(ran?.output.seen).toMatchObject({ total: 3, created: 1, refused: 0, refusals: [] });
        expect(await crm.names()).toEqual(stored);
    });
});

describe('create_record over a list — limits the docs state', () => {
    it('both kinds of hook run again for the records of a refused group', async () => {
        const crm = await boot('sqlite');
        await crm.enrollFirst('p002');
        const before: string[] = [];
        crm.ql.registerHook('beforeInsert', async (ctx: Rec) => { before.push(ctx.input.data.person); }, { object: 'crm_member' });
        await crm.run(people(3));
        expect(before).toEqual(['p000', 'p001', 'p002', 'p000', 'p001', 'p002']);
    });

    it('a hook\'s change to the values of a refused group does not reach the second attempt', async () => {
        const crm = await boot('sqlite');
        await crm.enrollFirst('p002!');
        crm.ql.registerHook('beforeInsert', async (ctx: Rec) => { ctx.input.data.person = `${ctx.input.data.person}!`; }, { object: 'crm_member' });
        await crm.run(people(3));
        expect(await crm.names()).toEqual(['p000!', 'p001!', 'p002!']);
    });
});

describe('create_record over a list — more limits the docs state', () => {
    /** An object on a second store, for a hook of the list's object to write to. */
    async function withFarObject(crm: Awaited<ReturnType<typeof boot>>) {
        const other = await openDriver('sqlite');
        Object.defineProperty(other, 'name', { value: 'far' });
        crm.ql.registerDriver(other);
        crm.ql.registry.registerObject({ name: 'far_log', label: 'Far', datasource: 'far', tenancy: { enabled: false }, fields: { body: text('body') } }, 'crm', 'crm');
        await crm.ql.syncSchemas();
        return async () => ((await crm.ql.find('far_log', {}, SYS)) as Rec[]).length;
    }

    it('a log-only hook that writes to another datasource has that write refused in a group', async () => {
        const crm = await boot('sqlite');
        const far = await withFarObject(crm);
        declareHook(crm.ql, 'afterInsert', 'log', async (ctx) => { await crm.ql.insert('far_log', { body: ctx.result.person }, SYS); });
        const { success, enrolled } = await crm.run(people(3));
        expect({ success, created: enrolled?.created }).toEqual({ success: true, created: 3 });
        expect(await far()).toBe(0);
    });

    it('work an async after-hook queued in an open transaction runs although its group was undone', async () => {
        const crm = await boot('sqlite');
        await crm.enrollFirst('p002');
        const ran: string[] = [];
        declareHook(crm.ql, 'afterInsert', 'log', async (ctx) => { ran.push(ctx.result.person); }, { name: 'probe_async', async: true });
        declareHook(crm.ql, 'afterInsert', 'abort', async (ctx) => { if (ctx.result.person === 'p001') throw refuse('no'); });
        const { enrolled } = await crm.ql.transaction(() => crm.run(people(2)), SYS.context);
        expect(enrolled).toMatchObject({ created: 1, refused: 1 });
        // The commit releases the async runs and they start one a turn of the
        // event loop, so wait for the runs themselves, never for a fixed time.
        // Two stays exact: both `p000` runs were dispatched before the commit.
        await vi.waitFor(() => expect(ran.filter((name) => name === 'p000').length).toBe(2), { timeout: 3000 });
    });
});

describe('create_record over a list — dry run', () => {
    const dry = async (crm: Awaited<ReturnType<typeof boot>>, list: unknown) => {
        const result = await crm.engine.dryRun(crm.flow as any, { userId: 'u1', params: { people: list, campaign: crm.campaign } } as any) as Rec;
        return { result, step: result.steps.find((s: Rec) => s.nodeId === 'enroll') as FlowDryRunWriteStep & Rec };
    };

    it('reports one write, shows the first 200 rows and stores nothing', async () => {
        const crm = await boot('sqlite', { security: { canWriteObject: async () => true } });
        crm.engine.setUserGrantsResolver(async () => ({ positions: [], permissions: [] }) as any);
        const { result, step } = await dry(crm, people(230));
        expect(result.status).toBe('completed');
        expect(step).toMatchObject({ kind: 'write', operation: 'create', object: 'crm_member', permission: 'allowed', rowsTruncated: true });
        expect(step.recordIds).toHaveLength(230);
        expect(new Set(step.recordIds).size).toBe(230);
        expect(step.rows).toHaveLength(200);
        expect(step.rows?.[0]).toEqual({ campaign: crm.campaign, person: 'p000', status: 'sent' });
        expect(step).not.toHaveProperty('values');
        expect(await crm.names()).toEqual([]);
    });

    it('ends where the live step would, for a user who may not create the object', async () => {
        const crm = await boot('sqlite', { security: { canWriteObject: async () => false } });
        crm.engine.setUserGrantsResolver(async () => ({ positions: [], permissions: [] }) as any);
        const { result, step } = await dry(crm, people(3));
        expect(result.status).toBe('failed');
        expect(step).toMatchObject({ permission: 'refused', refusal: { code: 'PERMISSION_DENIED' } });
        expect(await crm.names()).toEqual([]);
    });
});
