// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#34662] The flow publish door refuses `timestamp()` over a date field read
 * through `record.` / `previous.` in a flow condition, as it refuses the bare
 * name.
 *
 * The business case: an administrator publishes, in Studio or through an MCP
 * agent, a record-triggered flow on a library loan that runs only once the
 * loan's borrow day is past (`timestamp(record.borrow_date) < now()`). A
 * `date` field reaches the run as its `YYYY-MM-DD` text, which `timestamp()`
 * does not parse, so the condition faults and the flow fails on every run.
 * The door refused the bare spelling (`timestamp(borrow_date) < now()`) and
 * published the `record.` one; both are refused now, in the same finding.
 * A `datetime` field holds an ISO-8601 instant, which `timestamp()` parses: it
 * still publishes.
 *
 * ## The rig
 *
 * The rig of `meta-flow-hook-injected-column-null-guard.test.ts`:
 * better-sqlite3 `:memory:` behind the real `ObjectQL` engine, the real
 * `sys_metadata*` objects and a real `ObjectStackProtocolImplementation`. The
 * loan object comes from a code package registered through `registerApp`;
 * each flow is saved as a draft in a writable package and published through
 * `publishMetaItem`, the door Studio, REST and MCP authors use.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateExpression } from '@objectstack/formula';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadata, SysMetadataHistoryObject, SysMetadataAuditObject } from '@objectstack/platform-objects/metadata';
// The protocol's package door reaches `import('@objectstack/metadata')`; pay
// that load during collection, never inside a clocked case
// (check:test-source-alias).
import '@objectstack/metadata';

let home: string;
let priorHome: string | undefined;
beforeAll(() => {
    priorHome = process.env.OS_HOME;
    home = mkdtempSync(join(tmpdir(), 'os-flow-record-date-text-'));
    process.env.OS_HOME = home;
});
afterAll(() => {
    if (priorHome === undefined) delete process.env.OS_HOME;
    else process.env.OS_HOME = priorHome;
    rmSync(home, { recursive: true, force: true });
});

const BASE = 'com.acme.library';
const PAIR = 'com.acme.library.custom';
const TARGET = 'library_loan';

const loan = {
    name: TARGET,
    label: 'Loan',
    sharingModel: 'private',
    fields: {
        title: { name: 'title', label: 'Title', type: 'text' },
        borrow_date: { name: 'borrow_date', label: 'Borrowed', type: 'date' },
        // [#34946] Required, so the null-guard gate draws no second finding on a comparison of it.
        due_date: { name: 'due_date', label: 'Due', type: 'date', required: true },
        picked_up_at: { name: 'picked_up_at', label: 'Picked up', type: 'datetime' },
    },
};

const liveEngines: ObjectQL[] = [];
afterEach(async () => {
    while (liveEngines.length) {
        try { await liveEngines.pop()?.destroy(); } catch { /* noop */ }
    }
});

async function boot() {
    const engine = new ObjectQL();
    liveEngines.push(engine);
    engine.registerDriver(new SqlDriver({
        client: 'better-sqlite3',
        connection: { filename: ':memory:' },
        useNullAsDefault: true,
    }), true);
    await engine.init();
    engine.registry.registerObject(SysMetadata as any, 'objectstack-test');
    engine.registry.registerObject(SysMetadataHistoryObject as any, 'objectstack-test');
    engine.registry.registerObject(SysMetadataAuditObject as any, 'objectstack-test');
    (engine.registry as unknown as { logLevel: string }).logLevel = 'silent';
    engine.registerApp({ id: BASE, name: 'library', version: '1.0.0', type: 'app', namespace: 'library', objects: [loan] });
    await engine.syncSchemas();
    const protocol = new ObjectStackProtocolImplementation(engine as any, () => new Map()) as any;
    await protocol.installPackage({
        manifest: { id: PAIR, name: 'library-custom', version: '0.1.0', type: 'app', namespace: 'library_custom', dependencies: { [BASE]: '^1' } },
    });
    /** Save as a draft in the writable package, then publish; the refusal, or `undefined` when it published. */
    const publish = async (item: Record<string, unknown>) => {
        await protocol.saveMetaItem({ type: 'flow', name: item.name, item, mode: 'draft', packageId: PAIR });
        return protocol.publishMetaItem({ type: 'flow', name: item.name, packageId: PAIR }).then(() => undefined, (e: any) => e);
    };
    const state = async (name: unknown) =>
        ((await engine.find('sys_metadata', { where: { type: 'flow', name }, context: { isSystem: true } })) ?? [])
            .map((r: any) => r.state);
    return { publish, state };
}

/** A record-triggered flow on the loan whose start node carries the condition. */
const flowOn = (name: string, condition: string) => ({
    name,
    label: 'Overdue loan',
    type: 'autolaunched',
    nodes: [
        { id: 'start', type: 'start', label: 'Start', config: { objectName: TARGET, triggerType: 'record-after-update', condition } },
        { id: 'done', type: 'end', label: 'Done' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'done' }],
});

/** The door's date-text findings on a refused publish. */
const dateTextIssues = (err: any) =>
    (err?.issues ?? []).filter((i: any) => i.rule === 'expression-invalid' && /is a date field, and the runtime holds/.test(i.message));

describe('[#34662] the flow publish door refuses timestamp() over a date field read through record. / previous.', () => {
    it('⭐ LIT — refuses the bare name, `record.` and `previous.` alike, with INVALID_METADATA / 422, leaving the draft', async () => {
        const rig = await boot();
        for (const [name, read] of [
            ['loan_overdue_bare', 'borrow_date'],
            ['loan_overdue_record', 'record.borrow_date'],
            ['loan_overdue_previous', 'previous.borrow_date'],
        ] as const) {
            const err: any = await rig.publish(flowOn(name, `timestamp(${read}) < now()`));
            expect(err, `${read}: the publish was admitted`).toBeInstanceOf(Error);
            expect({ code: err.code, status: err.status }, read).toEqual({ code: 'INVALID_METADATA', status: 422 });
            const issues = dateTextIssues(err);
            expect(issues, `${read}: ${JSON.stringify(err.issues)}`).toHaveLength(1);
            expect(issues[0].message).toContain(`\`timestamp(${read})\` — \`${read}\` is a date field`);
            expect(issues[0].message).toContain(`\`isoDate(addDays(${read}, N))\``);
            expect(await rig.state(name), read).toEqual(['draft']);
        }
    }, 60_000);

    it('⭐ CONTROL — a datetime field under timestamp(), through either root, publishes', async () => {
        const rig = await boot();
        for (const [name, read] of [
            ['loan_picked_up_record', 'record.picked_up_at'],
            ['loan_picked_up_previous', 'previous.picked_up_at'],
        ] as const) {
            const err = await rig.publish(flowOn(name, `timestamp(${read}) < now()`));
            expect(err?.issues ?? err, `${read}: the door refused`).toBeUndefined();
            expect(await rig.state(name), read).toEqual(['active']);
        }
    }, 60_000);
});

/** [#34946] The door's date-arithmetic findings on a refused publish. */
const dateArithmeticIssues = (err: any) =>
    (err?.issues ?? []).filter((i: any) => i.rule === 'expression-invalid' && /^date arithmetic/.test(i.message));

/**
 * [#34946] The flow publish door refuses date arithmetic on a date field read
 * through `record.` / `previous.` in a flow condition, as it refuses the bare
 * name. The business case: an administrator publishes a record-triggered flow
 * on a loan that runs once the loan is a day past due (`record.due_date + 1 > 5`
 * written as if the date were a number). The run holds the field as its
 * `YYYY-MM-DD` text, the evaluator cannot add a number to it, and the flow
 * failed on every run while the door published it; the bare spelling was
 * refused. A `datetime` field takes exactly the bare name's verdict too, and an
 * ordering against `today()` still publishes.
 */
describe('[#34946] the flow publish door refuses date arithmetic on a date field read through record. / previous.', () => {
    it('⭐ LIT — refuses the bare name, `record.` and `previous.` alike, with INVALID_METADATA / 422, leaving the draft', async () => {
        const rig = await boot();
        for (const [name, read] of [
            ['loan_due_bare', 'due_date'],
            ['loan_due_record', 'record.due_date'],
            ['loan_due_previous', 'previous.due_date'],
        ] as const) {
            const err: any = await rig.publish(flowOn(name, `${read} + 1 > 5`));
            expect(err, `${read}: the publish was admitted`).toBeInstanceOf(Error);
            expect({ code: err.code, status: err.status }, read).toEqual({ code: 'INVALID_METADATA', status: 422 });
            const issues = dateArithmeticIssues(err);
            expect(issues, `${read}: ${JSON.stringify(err.issues)}`).toHaveLength(1);
            expect(issues[0].message).toContain(`date arithmetic \`google.protobuf.Timestamp + int\` — \`${read}\` is a date`);
            expect(await rig.state(name), read).toEqual(['draft']);
        }
    }, 60_000);

    it('⭐ CONTROL — a datetime field\'s root reads take the bare name\'s refusal, and an ordering against today() publishes', async () => {
        const rig = await boot();
        for (const [name, read] of [
            ['loan_picked_bare', 'picked_up_at'],
            ['loan_picked_record', 'record.picked_up_at'],
            ['loan_picked_previous', 'previous.picked_up_at'],
        ] as const) {
            const err: any = await rig.publish(flowOn(name, `${read} + 1 > 5`));
            expect({ code: err?.code, status: err?.status }, read).toEqual({ code: 'INVALID_METADATA', status: 422 });
            const issues = dateArithmeticIssues(err);
            expect(issues, `${read}: ${JSON.stringify(err?.issues)}`).toHaveLength(1);
            expect(issues[0].message).toContain(`date arithmetic \`google.protobuf.Timestamp + int\` — \`${read}\` is a date`);
            expect(await rig.state(name), read).toEqual(['draft']);
        }
        const err = await rig.publish(flowOn('loan_due_ordering', 'record.due_date < today()'));
        expect(err?.issues ?? err, 'record.due_date < today(): the door refused').toBeUndefined();
        expect(await rig.state('loan_due_ordering')).toEqual(['active']);
    }, 60_000);
});

/**
 * [#39107] The flow publish door refuses a date-text fault in an `assignment`
 * value that sits beside a macro over a date read (ruling 7340768551, option
 * B: refuse at publish, log at registration). The business case: an
 * administrator publishes a record-triggered flow on a loan whose assignment
 * stamps the pick-up day only for loans due this year
 * (`[record.due_date].exists(d, d > '2026-01-01') ? isoDate(record.picked_up_at) : 'x'`).
 * The run holds the date field as its `YYYY-MM-DD` text, so the value faults
 * on every row where the macro answers true; the door published it because
 * the macro's variable showed a type mismatch the run never meets and the
 * date-text check stood down on it. Now the door types the variable as an
 * element of its list and refuses the value under the formula code; the same
 * value with the field parsed by `date()` first still publishes. That a flow
 * stored with such a value still registers, and logs, is pinned in
 * `@objectstack/service-automation`'s `flow-registration-checks.test.ts`.
 */
describe('[#39107] the flow publish door refuses a date-text fault beside a macro over a date read in an assignment value', () => {
    const FIELD_TYPES = { title: 'text', borrow_date: 'date', due_date: 'date', picked_up_at: 'datetime' };
    const MACRO = "[record.due_date].exists(d, d > '2026-01-01')";
    /** A record-triggered flow on the loan whose `assignment` node writes `source` to `stamp`. */
    const assigning = (name: string, source: string) => ({
        name,
        label: 'Stamp loan',
        type: 'autolaunched',
        variables: [{ name: 'stamp', type: 'text' }],
        nodes: [
            { id: 'start', type: 'start', label: 'Start', config: { objectName: TARGET, triggerType: 'record-after-update' } },
            { id: 'stamp_it', type: 'assignment', label: 'Stamp', config: { assignments: { stamp: { dialect: 'cel', source } } } },
            { id: 'done', type: 'end', label: 'Done' },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'stamp_it' }, { id: 'e2', source: 'stamp_it', target: 'done' }],
    });

    it.each([
        ['loan_stamp_call', `${MACRO} ? isoDate(record.picked_up_at) : 'x'`, 'date-text-call-value-run-may-fail'],
        ['loan_stamp_arithmetic', `${MACRO} && record.due_date - record.borrow_date > duration('1h')`, 'date-text-arithmetic-value-run-may-fail'],
    ] as const)('⭐ LIT — %s: refused with INVALID_METADATA / 422 under %s, leaving the draft', async (name, source, code) => {
        // The formula judge at the write door: the code the door's finding is served under.
        const judged = validateExpression('value', { dialect: 'cel', source }, { fieldTypes: FIELD_TYPES, flowValueEnvelope: true, flowValueEnvelopeWriteDoor: true });
        expect(judged.errors.map((e) => e.code), source).toEqual([code]);
        const rig = await boot();
        const err: any = await rig.publish(assigning(name, source));
        expect(err, `${source}: the publish was admitted`).toBeInstanceOf(Error);
        expect({ code: err.code, status: err.status }, source).toEqual({ code: 'INVALID_METADATA', status: 422 });
        const issues = (err.issues ?? []).filter((i: any) => String(i.message).includes(judged.errors[0].message));
        expect(issues.map((i: any) => i.rule), `${source}: ${JSON.stringify(err.issues)}`).toEqual(['expression-invalid']);
        expect(await rig.state(name), source).toEqual(['draft']);
    }, 60_000);

    it('⭐ CONTROL — the same value with the date field parsed by date() first publishes and goes active', async () => {
        const rig = await boot();
        const err = await rig.publish(assigning('loan_stamp_parsed', `${MACRO} ? isoDate(date(record.picked_up_at)) : 'x'`));
        expect(err?.issues ?? err, 'the door refused').toBeUndefined();
        expect(await rig.state('loan_stamp_parsed')).toEqual(['active']);
    }, 60_000);
});

/**
 * [#36377] The flow publish door refuses a condition that orders the BARE date
 * name against a text literal before it does arithmetic on the field's
 * `record.` / `previous.` read. The business case: an administrator publishes a
 * record-triggered flow on a loan that runs for loans due this year and a day
 * past due (`due_date > "2026-01-01" && record.due_date + 1 > 5`, the date
 * written as if it were a number). The run holds the field as its `YYYY-MM-DD`
 * text and the evaluator cannot add a number to it, so the flow fails on every
 * run; the door refused the all-bare and all-`record.` spellings and published
 * the mixed one. Now all three are refused, in the same finding.
 */
describe('[#36377] the flow publish door refuses a bare date ordering before date arithmetic on a record. / previous. read', () => {
    /** The door's date-arithmetic findings (both families) on a refused publish. */
    const dateArithmeticIssues = (err: any) =>
        (err?.issues ?? []).filter((i: any) => i.rule === 'expression-invalid' && /^date arithmetic/.test(i.message));

    it('⭐ LIT — refuses the mixed spelling with INVALID_METADATA / 422 and the all-root spelling\'s words, leaving the draft', async () => {
        const rig = await boot();
        for (const [root, op] of [['record', '+ 1'], ['previous', '- 7']] as const) {
            const allRoot: any = await rig.publish(flowOn(`loan_all_${root}`, `${root}.due_date > "2026-01-01" && ${root}.due_date ${op} > 5`));
            const name = `loan_mixed_${root}`;
            const err: any = await rig.publish(flowOn(name, `due_date > "2026-01-01" && ${root}.due_date ${op} > 5`));
            expect(err, `${root}: the publish was admitted`).toBeInstanceOf(Error);
            expect({ code: err.code, status: err.status }, root).toEqual({ code: 'INVALID_METADATA', status: 422 });
            const issues = dateArithmeticIssues(err);
            expect(issues, `${root}: ${JSON.stringify(err.issues)}`).toHaveLength(1);
            expect(issues[0].message).toContain(`— \`${root}.due_date\` is a date field, and the runtime holds`);
            // The door's message ends by quoting the source; the finding before it is the all-root spelling's.
            const finding = (i: any) => String(i.message).split(' — source: ')[0];
            expect(issues.map(finding), root).toEqual(dateArithmeticIssues(allRoot).map(finding));
            expect(await rig.state(name), root).toEqual(['draft']);
        }
    }, 60_000);

    it('⭐ CONTROL — the same bare ordering before an ordering of the root read against today() publishes', async () => {
        const rig = await boot();
        const err = await rig.publish(flowOn('loan_mixed_ordering', 'due_date > "2026-01-01" && record.due_date < today()'));
        expect(err?.issues ?? err, 'the door refused').toBeUndefined();
        expect(await rig.state('loan_mixed_ordering')).toEqual(['active']);
    }, 60_000);
});

/**
 * [#38135] The flow publish door accepts a condition that compares a date field
 * with `addDays(today(), N)`, as it always did. Before the fix the published
 * flow failed every run (ordering) or never fired (equality); the runtime now
 * evaluates it as it evaluates the `today()` comparison (pinned in
 * `@objectstack/service-automation`'s `flow-registration-schema-e2e.test.ts`),
 * so the door is unchanged and this is its control: it publishes and goes
 * `active`, with no date finding.
 */
describe('[#38135] the flow publish door accepts a date field compared with addDays(today(), N)', () => {
    it('⭐ CONTROL — the ordering and equality spellings publish and go active', async () => {
        const rig = await boot();
        for (const [name, condition] of [
            ['loan_due_within_month', 'record.due_date < addDays(today(), 30)'],
            ['loan_due_within_month_bare', 'due_date > "2026-01-01" && addDays(today(), 30) > record.due_date'],
            ['loan_due_tomorrow', 'record.due_date == addDays(today(), 1)'],
        ] as const) {
            const err = await rig.publish(flowOn(name, condition));
            expect(err?.issues ?? err, `${condition}: the door refused`).toBeUndefined();
            expect(await rig.state(name), condition).toEqual(['active']);
        }
    }, 60_000);
});
