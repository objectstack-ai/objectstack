// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0170 D7, P2] The move to rows that name a unit, with a server of an earlier
 * release beside it, on each database the storage is on for. The earlier release is a
 * server of this one that stores rows of people: that is all it knows of a unit.
 */

import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  declaredRuleVersion, prepareDeclaredRuleBackfill, recordDeclaredRuleVersion, recordedDeclaredRuleVersions, runDeclaredRuleBackfill,
} from './declared-rule-backfill.js';
import { SysSharingRuleBackfill } from './objects/index.js';
import { bindRuleObjectEnforcementGuard } from './rule-hooks.js';
import { RulePassProgress } from './rule-pass-progress.js';
import { decideUnitRowStorage, readUnitRowFacts } from './unit-row-storage.js';
import {
  reportUnservedUnitRules, scheduleUnitRowUpkeep, UNIT_ROW_UPKEEP_INTERVAL_MS, UNIT_ROW_UPKEEP_JOB_NAME,
  UnitRowUpkeep, unitRowUpkeepOutcome, type UnitRowUpkeepDeps,
} from './unit-row-upgrade.js';
import { DEAL, ORG, SYSTEM } from './__tests__/rule-pass.testkit.js';
import {
  bootUnitDatabase, DATABASES, DECLARED, declaredRule, RULE, UNIT,
  type UnitDatabase, type UnitDatabaseOptions, type UnitServer,
} from './__tests__/unit-rule-pass.testkit.js';

const NOTHING = { passed: [], failed: [], withdrawn: 0, stopped: false };
const PEOPLE = 3;

/** What the tests here ask of the driver's own connection. */
interface Statements { raw(sql: string, bindings?: readonly unknown[]): Promise<unknown> }
interface Connection extends Statements {
  on(event: 'query', heard: (query: { sql: string; bindings: readonly unknown[] }) => void): void;
  transaction<T>(body: (trx: Statements) => Promise<T>): Promise<T>;
}

/** What `explain (analyze, format json)` says of one step. */
interface Plan {
  readonly 'Index Name'?: string;
  readonly 'Actual Rows': number;
  readonly 'Rows Removed by Filter'?: number;
  readonly Plans?: readonly Plan[];
}

for (const database of DATABASES.filter(({ url }) => url)) {
  describe(`[${database.id}]`, { timeout: 60_000 }, () => {
    let t: UnitDatabase;
    afterEach(async () => { vi.restoreAllMocks(); await t?.close(); });

    /** The first server is of the earlier release. */
    const before = async (options: UnitDatabaseOptions = {}) => {
      t = await bootUnitDatabase(database, { recordHooks: true, ...options, unitRows: false });
      await versionsOn(t.one);
      await t.unit(PEOPLE);
    };
    const versionsOn = async (server: UnitServer) => {
      server.ql.registerObject(SysSharingRuleBackfill as never);
      await server.ql.syncObjectSchema(SysSharingRuleBackfill.name);
      return server;
    };
    const boot = async (options: UnitDatabaseOptions) => versionsOn(await t.boot(options));
    const upkeepOn = (server: UnitServer, over: Partial<UnitRowUpkeepDeps> = {}) => new UnitRowUpkeep({
      engine: server.ql as never, rules: server.rules, passes: new RulePassProgress(server.ql as never), ...over,
    });
    /** How many rows of each kind the rule has. */
    const kinds = async (rule = RULE) => {
      const count: Record<string, number> = {};
      for (const { recipient_type } of await t.rowsOf(rule)) count[recipient_type] = (count[recipient_type] ?? 0) + 1;
      return count;
    };
    /** What `user` reads of the shared object through a server of this release: how many records. */
    const reader = async () => {
      const server = await boot({ unitRows: true });
      const sharing = new server.modules.SharingService({ engine: server.ql as never });
      server.ql.registerMiddleware(server.modules.buildSharingMiddleware(sharing) as never, { object: '*' });
      return async (userId: string): Promise<number> => (await server.ql.find(DEAL, { fields: ['id'] }, {
        context: { userId, tenantId: ORG, organizationId: ORG, positions: [], permissions: [] },
      } as never) as unknown[]).length;
    };
    /** What a start does with the declared rules. */
    const startDeclared = async (server: UnitServer) => {
      const deps = { engine: server.ql as never, rules: server.rules, passes: new RulePassProgress(server.ql as never) };
      return runDeclaredRuleBackfill({ ...deps, plan: await prepareDeclaredRuleBackfill(deps) });
    };
    const version = async (rule = DECLARED) => (await recordedDeclaredRuleVersions(t.one.ql as never)).get(rule);
    const unitRowOf = (source: string, over: Record<string, unknown> = {}) => t.create('sys_record_share', {
      id: `shr_${source}`, grant_key: source, object_name: DEAL, record_id: 'd00000', recipient_type: 'business_unit', recipient_id: UNIT,
      access_level: 'read', source: 'rule', source_id: source, organization_id: ORG, ...over,
    });

    it('is a database the storage is on for, by what its connected driver declares', async () => {
      t = await bootUnitDatabase(database);
      expect(decideUnitRowStorage(readUnitRowFacts(t.one.ql as never))).toEqual({ storage: 'unit rows', unmet: [] });
    });

    describe('the move', () => {
      it('is made by one run, and the next finds nothing to do and reads no record', async () => {
        await before();
        await t.deals(5);
        await t.rule();
        await t.evaluate();
        expect(await kinds()).toEqual({ user: 5 * PEOPLE });
        const later = await boot({ unitRows: true });
        const upkeep = upkeepOn(later);
        expect(await upkeep.run()).toEqual({ ...NOTHING, passed: [RULE] });
        expect(await kinds()).toEqual({ business_unit: 5 });
        later.reads.length = 0;
        expect(await upkeep.run()).toEqual(NOTHING);
        expect(later.reads.filter((read) => read.endsWith(DEAL))).toEqual([]);
      });

      it('a run with nothing to do asks an index three short questions for each rule that has rows, and reads one row for each', async () => {
        await before();
        await t.deals(20);
        await t.rule();
        await t.rule({ id: 'srule_person', name: 'for_one', recipient_type: 'user', recipient_id: `${UNIT}_u0` });
        const later = await boot({ unitRows: true });
        await t.evaluate(later);
        await later.rules.evaluateRule('srule_person', SYSTEM);
        expect(await kinds('srule_person')).toEqual({ user: 20 });
        await t.create('sys_record_share', {
          id: 'shr_by_hand', grant_key: 'by_hand', object_name: DEAL, record_id: 'd00000', recipient_type: 'user', recipient_id: 'u_one',
          access_level: 'read', source: 'manual', source_id: 'by_hand', organization_id: ORG,
        });
        const { knex } = later.driver as unknown as { knex: Connection };
        const asked: Array<{ sql: string; bindings: readonly unknown[] }> = [];
        knex.on('query', ({ sql, bindings }) => { if (/from [`"]sys_record_share[`"]/.test(sql) && !/^explain/i.test(sql)) asked.push({ sql, bindings }); });
        expect(await upkeepOn(later).run()).toEqual(NOTHING);
        expect(asked).toHaveLength(2 * 3 + 1);
        if (database.id === 'sqlite') {
          // Which part of the index each read is held to. The plan does not say where it stops; on PostgreSQL the rows are counted.
          const plans = await Promise.all(asked.map(async ({ sql, bindings }) => JSON.stringify(await knex.raw(`explain query plan ${sql}`, bindings))));
          const held = plans.map((plan) => /SEARCH sys_record_share USING COVERING INDEX \w+ \((.*?)\)"/.exec(plan)?.[1] ?? plan);
          const rule = ['source=? AND source_id=?', 'source=? AND source_id=? AND recipient_type>?', 'source=? AND source_id>?'];
          expect(held).toEqual(['source=?', ...rule, ...rule]);
          return;
        }
        if (database.id === 'mysql') {
          // Answered from the ends of an index while the plan is made, a question with no answer too.
          for (const { sql, bindings } of asked) {
            const [[plan]] = await knex.raw(`explain ${sql}`, bindings) as [[{ Extra: string }]];
            expect(plan.Extra, sql).toMatch(/^(Select tables optimized away|No matching min\/max row)$/);
          }
          return;
        }
        // Without its statistics, and on a table this small, PostgreSQL may well read all of it.
        await knex.raw('analyze sys_record_share');
        const readBy = async ({ sql, bindings }: (typeof asked)[number]) => knex.transaction(async (trx) => {
          await trx.raw('set local enable_seqscan = off');
          const { rows } = await trx.raw(`explain (analyze, format json) ${sql.replace(/\$\d+/g, '?')}`, bindings) as { rows: Array<Record<string, Array<{ Plan: Plan }>>> };
          const scans = (plan: Plan): Plan[] => (plan.Plans ? plan.Plans.flatMap(scans) : [plan]);
          return scans(rows[0]!['QUERY PLAN']![0]!.Plan).map((scan) => ({
            index: scan['Index Name'], read: scan['Actual Rows'] + (scan['Rows Removed by Filter'] ?? 0),
          }));
        });
        for (const question of asked) {
          const scans = await readBy(question);
          expect(scans, question.sql).toEqual([{ index: expect.stringContaining('source_source_id'), read: expect.any(Number) }]);
          expect(scans[0]!.read, question.sql).toBeLessThanOrEqual(1);
        }
      });

      it('a member reads every shared record at each step of a pass of several pages', async () => {
        await before();
        // Two pages of records read, six of them settled, four of rows of people removed.
        const ids = await t.deals(1_100);
        await t.rule();
        await t.evaluate();
        const later = await boot({ unitRows: true });
        const seenBy = await reader();
        const reached = () => seenBy(`${UNIT}_u0`);
        const least: number[] = [];
        const look = async (): Promise<void> => {
          least.push(await reached());
          later.atRecordLock('before', look);
        };
        later.atRecordLock('before', look);
        const removals: number[] = [];
        const remove = later.driver.deleteMany.bind(later.driver);
        vi.spyOn(later.driver, 'deleteMany').mockImplementation(async (...args) => { removals.push(await reached()); return remove(...args); });
        await upkeepOn(later).run();
        expect(least.length).toBeGreaterThan(2);
        expect(removals.length).toBeGreaterThan(2);
        expect(new Set([...least, ...removals])).toEqual(new Set([ids.length]));
        expect(await kinds()).toEqual({ business_unit: ids.length });
      }, 120_000);

      it('a rule for the top unit and all below it, which every record meets, has one row a record and reaches the lowest', async () => {
        await before();
        await t.deals(3);
        await t.deals(2, 'won', { prefix: 'w' });
        for (const [id, parent] of [['bu_top', null], ['bu_mid', 'bu_top'], ['bu_low', 'bu_mid']] as const) {
          await t.unit(1, id);
          if (parent) await t.one.driver.update('sys_business_unit', id, { parent_business_unit_id: parent });
        }
        await t.rule({ recipient_type: 'unit_and_subordinates', recipient_id: 'bu_top', criteria_json: '{"stage":{"$ne":"none"}}' });
        await t.evaluate();
        expect(await kinds()).toEqual({ user: 5 * 3 });
        await upkeepOn(await boot({ unitRows: true })).run();
        expect(await kinds()).toEqual({ unit_and_subordinates: 5 });
        const seenBy = await reader();
        for (const id of ['bu_top', 'bu_mid', 'bu_low']) expect(await seenBy(`${id}_u0`), id).toBe(5);
        expect(await seenBy(`${UNIT}_u0`)).toBe(0);
      });

      it('and a return to rows of people gives them to the members, to nobody else, and leaves no row for the unit', async () => {
        await before();
        await t.deals(4);
        await t.rule();
        await t.evaluate(await boot({ unitRows: true }));
        expect(await kinds()).toEqual({ business_unit: 4 });
        await t.unit(1, 'bu_other');
        const seenBy = await reader();
        expect([await seenBy(`${UNIT}_u0`), await seenBy('bu_other_u0')]).toEqual([4, 0]);
        await t.evaluate();
        expect([await seenBy(`${UNIT}_u0`), await seenBy('bu_other_u0')]).toEqual([4, 0]);
        expect(await kinds()).toEqual({ user: 4 * PEOPLE });
        expect(new Set((await t.rowsOf()).map((row) => row.recipient_id))).toEqual(new Set([0, 1, 2].map((i) => `${UNIT}_u${i}`)));
      });
    });

    describe('beside a server of the earlier release', () => {
      it('a record saved there, and its whole pass, are moved again by the next run', async () => {
        await before();
        const [first] = await t.deals(3);
        await t.rule();
        const later = await boot({ unitRows: true });
        const upkeep = upkeepOn(later);
        await t.evaluate(later);

        await t.one.ql.update(DEAL, { id: first!, owner_id: 'u_next' }, { context: SYSTEM } as never);
        await t.one.drained();
        expect(await kinds()).toEqual({ business_unit: 2, user: PEOPLE });
        expect(await upkeep.run()).toEqual({ ...NOTHING, passed: [RULE] });
        expect(await kinds()).toEqual({ business_unit: 3 });

        await t.evaluate();
        expect(await kinds()).toEqual({ user: 3 * PEOPLE });
        await upkeep.run();
        expect(await kinds()).toEqual({ business_unit: 3 });
      });

      it('a declared rule its start put back is run, and the recorded version is this release’s again', async () => {
        const rule = declaredRule();
        await before({ declared: [rule] });
        await t.deals(3);
        await startDeclared(t.one);
        expect(await version()).toBe(declaredRuleVersion(rule));
        const later = await boot({ unitRows: true });
        expect((await startDeclared(later)).completed).toEqual([DECLARED]);
        expect(await kinds(DECLARED)).toEqual({ business_unit: 3 });
        expect(await version()).toBe(declaredRuleVersion(rule, true));

        expect((await startDeclared(t.one)).completed).toEqual([DECLARED]);
        expect(await kinds(DECLARED)).toEqual({ user: 3 * PEOPLE });
        const upkeep = upkeepOn(later);
        expect(await upkeep.run()).toEqual({ ...NOTHING, passed: [DECLARED] });
        expect(await kinds(DECLARED)).toEqual({ business_unit: 3 });
        expect(await version()).toBe(declaredRuleVersion(rule, true));
        expect(await upkeep.run()).toEqual(NOTHING);
      });

      it('its start with nobody in the unit leaves no row, and the recorded version says so', async () => {
        const rule = declaredRule({ recipientId: 'bu_empty' });
        await before({ declared: [rule] });
        await t.unit(0, 'bu_empty');
        await t.deals(3);
        const later = await boot({ unitRows: true });
        await startDeclared(later);
        await startDeclared(t.one);
        expect(await kinds(DECLARED)).toEqual({});
        await upkeepOn(later).run();
        expect(await kinds(DECLARED)).toEqual({ business_unit: 3 });
      });

      const DAY = '2026-12-31';
      it.each([
        { names: 'an id', criteria: { id: { $ne: 'none' } }, readings: '' },
        { names: 'a day', criteria: { stage: { $gt: DAY } }, readings: '' },
        { names: 'an id and a day', criteria: { id: { $ne: 'none' }, stage: { $gt: DAY } }, readings: '' },
        { names: 'an id and a day, read as this release reads the day', criteria: { id: { $ne: 'none' }, stage: { $gt: DAY } }, readings: '"day":"organization",' },
      ])('a declared rule that names $names is run after its start, by the version that release records', async ({ criteria, readings }) => {
        for (const [recipientId, left] of [[UNIT, { user: 3 * PEOPLE }], ['bu_empty', {}]] as const) {
          const rule = declaredRule({ recipientId, criteria });
          await before({ declared: [rule] });
          await t.unit(0, 'bu_empty');
          await t.deals(3);
          const later = await boot({ unitRows: true });
          await startDeclared(later);
          await startDeclared(t.one);
          expect(await kinds(DECLARED)).toEqual(left);
          // Written out, and not asked of this release.
          await recordDeclaredRuleVersion(t.one.ql as never, DECLARED, createHash('sha256').update(
            `{"accessLevel":"read","active":true,"criteria":${JSON.stringify(criteria)},${readings}"object":"${DEAL}",`
              + `"recipientId":"${recipientId}","recipientType":"business_unit"}`,
          ).digest('hex'));
          const upkeep = upkeepOn(later);
          expect(await upkeep.run()).toEqual({ ...NOTHING, passed: [DECLARED] });
          expect(await kinds(DECLARED)).toEqual({ business_unit: 3 });
          expect(await version()).toBe(declaredRuleVersion(rule, true));
          expect(await upkeep.run()).toEqual(NOTHING);
          if (recipientId === UNIT) await t.close();
        }
      });

      it('a declared rule another release of the app changed is left to that release', async () => {
        const mine = declaredRule();
        const theirs = declaredRule({ accessLevel: 'edit' });
        await before({ declared: [theirs] });
        await t.deals(2);
        await startDeclared(t.one);
        const later = await boot({ unitRows: true, declared: [mine] });
        expect(await upkeepOn(later).run()).toEqual(NOTHING);
        expect(await kinds(DECLARED)).toEqual({ user: 2 * PEOPLE });
      });

      it('a start owes its pass to a declared rule that has rows of people under this release’s version', async () => {
        const rule = declaredRule();
        await before({ declared: [rule] });
        const [first] = await t.deals(3);
        const later = await boot({ unitRows: true });
        await startDeclared(later);
        await t.one.ql.update(DEAL, { id: first!, owner_id: 'u_next' }, { context: SYSTEM } as never);
        await t.one.drained();
        expect((await kinds(DECLARED)).user).toBe(PEOPLE);
        const next = await boot({ unitRows: true });
        await upkeepOn(next).beforeBootPasses();
        await startDeclared(next);
        expect(await kinds(DECLARED)).toEqual({ business_unit: 3 });
        await upkeepOn(next).beforeBootPasses();
        expect((await new RulePassProgress(next.ql as never).rows()).get(DECLARED)!.owed).toBe(false);
      });
    });

    describe('a pass nobody runs', () => {
      const settled = async () => {
        await before();
        await t.deals(3);
        await t.rule();
        const later = await boot({ unitRows: true });
        await t.evaluate(later);
        return { later, passes: new RulePassProgress(later.ql as never), upkeep: upkeepOn(later) };
      };

      it('is run at once when it was called for and has not begun', async () => {
        const { passes, upkeep } = await settled();
        await t.one.driver.delete('sys_record_share', (await t.rowsOf())[0]!.id);
        await passes.owe([RULE]);
        expect(await upkeep.run()).toEqual({ ...NOTHING, passed: [RULE] });
        expect(await kinds()).toEqual({ business_unit: 3 });
        expect((await passes.rows()).get(RULE)!.owed).toBe(false);
      });

      it('that another server runs is left to it although rows of people are there, until it comes no further', async () => {
        await before();
        await t.deals(3);
        await t.rule();
        await t.evaluate();
        const later = await boot({ unitRows: true });
        const pass = await new RulePassProgress(later.ql as never).begin(RULE, 'v');
        const upkeep = upkeepOn(later);
        expect(await upkeep.run()).toEqual(NOTHING);
        await pass!.settled('d00000');
        expect(await upkeep.run()).toEqual(NOTHING);
        expect(await kinds()).toEqual({ user: 3 * PEOPLE });
        expect(await upkeep.run()).toEqual({ ...NOTHING, passed: [RULE] });
        expect(await kinds()).toEqual({ business_unit: 3 });
      });

      it('that has begun is left alone while it comes further, and run when it does not', async () => {
        const { passes, upkeep } = await settled();
        const pass = await passes.begin(RULE, 'v');
        expect(await upkeep.run()).toEqual(NOTHING);
        await pass!.settled('d00000');
        expect(await upkeep.run()).toEqual(NOTHING);
        expect(await upkeep.run()).toEqual({ ...NOTHING, passed: [RULE] });
      });

      it('fails the run when it fails again, and the next run takes it', async () => {
        const { later, passes, upkeep } = await settled();
        await passes.owe([RULE]);
        later.atRecordLock('after', async () => { throw new Error('the disk is full'); });
        await t.one.driver.delete('sys_record_share', (await t.rowsOf())[0]!.id);
        const failed = await upkeep.run();
        expect(failed).toEqual({ ...NOTHING, failed: [RULE] });
        expect(() => unitRowUpkeepOutcome(failed)).toThrow(RULE);
        expect(await upkeep.run()).toEqual({ ...NOTHING, passed: [RULE] });
      });

      it('two calls at once make one run, and none starts before the start’s own passes ended or once the server stops', async () => {
        const { later, passes, upkeep } = await settled();
        await passes.owe([RULE]);
        const [one, two] = await Promise.all([upkeep.run(), upkeep.run()]);
        expect(two).toBe(one);
        for (const over of [{ bootPassesDone: () => false }, { shouldStop: () => true }]) {
          later.reads.length = 0;
          const report = await upkeepOn(later, over).run();
          expect(report).toEqual({ ...NOTHING, stopped: true });
          expect(later.reads).toEqual([]);
          expect(unitRowUpkeepOutcome(report)).toMatchObject({ outcome: 'degraded' });
        }
        expect(unitRowUpkeepOutcome(one)).toBeUndefined();
      });

      it('that is owed while a run is on that has gone past its rule, is run by a call for a run that begins after it', async () => {
        const { later, passes, upkeep } = await settled();
        await passes.owe([RULE]);
        const evaluate = later.rules.evaluateRule.bind(later.rules);
        let anew: Promise<unknown> | undefined;
        vi.spyOn(later.rules, 'evaluateRule').mockImplementationOnce(async (...args) => {
          const answer = await evaluate(...args);
          await passes.owe([RULE]);
          anew = upkeep.runAnew();
          return answer;
        });
        expect(await upkeep.run()).toEqual({ ...NOTHING, passed: [RULE] });
        expect((await passes.rows()).get(RULE)!.owed).toBe(true);
        expect(await anew).toEqual({ ...NOTHING, passed: [RULE] });
        expect((await passes.rows()).get(RULE)!.owed).toBe(false);
      });

      it('a row of the pass that another server put back first is owed too, and keeps its holder', async () => {
        const { passes } = await settled();
        const held = (await passes.rows()).get(RULE)!;
        expect(held.owed).toBe(false);
        await passes.require(RULE);
        expect((await passes.rows()).get(RULE)!.owed).toBe(false);
        await passes.require(RULE, true);
        expect((await passes.rows()).get(RULE)).toMatchObject({ owed: true, place: held.place });
      });
    });

    describe('rows for a unit under no served rule for one', () => {
      it('go, and the rows of a rule that is on stay', async () => {
        await before();
        await t.keepAnAuditTrail();
        await t.deals(2);
        await t.rule();
        await t.rule({ id: 'srule_person', name: 'person', recipient_type: 'user', recipient_id: 'u_one' });
        await t.rule({ id: 'srule_off', name: 'off', active: false });
        const later = await boot({ unitRows: true });
        later.ql.registerObject(t.one.ql.getSchema('sys_audit_log') as never);
        await t.evaluate(later);
        await t.evaluate(later, 'srule_person');
        for (const source of ['srule_gone', 'srule_person', 'srule_off']) await unitRowOf(source);
        expect(await upkeepOn(later).run()).toEqual({ ...NOTHING, withdrawn: 2, passed: ['srule_off'] });
        expect(await kinds()).toEqual({ business_unit: 2 });
        expect(await kinds('srule_person')).toEqual({ user: 2 });
        expect(await kinds('srule_off')).toEqual({});
        expect(await kinds('srule_gone')).toEqual({});
        const entries = (await t.read('sys_audit_log')).map((row) => JSON.stringify(row));
        expect(entries.filter((entry) => entry.includes('srule_gone'))).toHaveLength(1);
      });

      it.each(['position', 'group'] as const)('go from a rule that has moved from a unit and all below it to a %s, whatever else it has rows for', async (kind) => {
        await before();
        const later = await boot({ unitRows: true });
        await t.rule({ id: 'srule_moved', name: 'moved', recipient_type: kind, recipient_id: 'somebody' });
        await unitRowOf('srule_moved', { recipient_type: 'unit_and_subordinates' });
        await unitRowOf('srule_moved', { id: 'shr_other', grant_key: 'other', recipient_type: kind, recipient_id: 'somebody' });
        expect(await upkeepOn(later).run()).toEqual({ ...NOTHING, withdrawn: 1 });
        expect(await kinds('srule_moved')).toEqual({ [kind]: 1 });
      });

      it('stay between starts while a server that declares the rule may run, and go at a start', async () => {
        await before({ declared: [] });
        const later = await boot({ unitRows: true });
        const passes = new RulePassProgress(later.ql as never);
        const upkeep = upkeepOn(later);
        await unitRowOf('of_the_next_release');
        await recordDeclaredRuleVersion(later.ql as never, 'of_the_next_release', 'theirs');
        await unitRowOf('being_run');
        await passes.ensure(['being_run'], new Map());
        await passes.owe(['being_run']);
        expect(await upkeep.run()).toEqual(NOTHING);

        // Its pass has just ended, and its version is written a moment later.
        await (await passes.begin('being_run', 'v'))!.finish();
        expect(await upkeep.run()).toEqual(NOTHING);
        vi.spyOn(Date, 'now').mockReturnValue(Date.now() + UNIT_ROW_UPKEEP_INTERVAL_MS + 1_000);
        expect(await upkeep.run()).toEqual({ ...NOTHING, withdrawn: 1 });
        expect(await kinds('of_the_next_release')).toEqual({ business_unit: 1 });

        await upkeep.beforeBootPasses();
        expect(await kinds('of_the_next_release')).toEqual({});
      });

      it('go under a pass that runs elsewhere and keeps no place, and its end leaves the rule owed one', async () => {
        const rule = declaredRule({ criteria: { stage: 'open', valid_on: { $lte: '{today}' } } });
        await before({ declared: [] });
        const [theirs, ours] = [await boot({ unitRows: true, declared: [rule] }), await boot({ unitRows: true })];
        await unitRowOf(DECLARED);
        const passes = new RulePassProgress(theirs.ql as never);
        const pass = await passes.begin(DECLARED, 'v');
        const upkeep = upkeepOn(ours);
        expect(await upkeep.run()).toEqual(NOTHING);
        expect(await upkeep.run()).toEqual({ ...NOTHING, withdrawn: 1 });
        await pass!.finish();
        expect((await passes.rows()).get(DECLARED)).toMatchObject({ owed: true, begun: false });
      });

      it('are not judged while it is not known where declared rules are served', async () => {
        await before({ declared: [declaredRule()] });
        await t.deals(1);
        const later = await boot({ unitRows: true });
        await startDeclared(later);
        await unitRowOf('srule_gone');
        later.rules.setDeclaredRuleScopesUnknown();
        await upkeepOn(later).beforeBootPasses();
        expect(await upkeepOn(later).run()).toEqual(NOTHING);
        expect(await kinds(DECLARED)).toEqual({ business_unit: 1 });
        expect(await kinds('srule_gone')).toEqual({ business_unit: 1 });
      });

      it('a stored rule that has become one for a unit since it was read keeps its rows', async () => {
        await before();
        await t.deals(1);
        await t.rule();
        const later = await boot({ unitRows: true });
        await t.evaluate(later);
        expect(await later.rules.withdrawUnservedUnitRows(RULE)).toBe(0);
        expect(await kinds()).toEqual({ business_unit: 1 });
      });
    });

    describe('an object whose storage cannot match a person to a unit', () => {
      const unserved = async () => {
        await before();
        await t.deals(2);
        await t.rule();
        await t.evaluate();
        const later = await boot({ unitRows: true });
        const { supports } = later.driver as unknown as { supports: { fixedReadLeaves: string[] } };
        vi.spyOn(later.driver, 'supports', 'get').mockReturnValue({
          ...supports, fixedReadLeaves: supports.fixedReadLeaves.filter((leaf) => leaf !== 'UnitSharedRecordIds'),
        } as never);
        return later;
      };
      const REFUSED = { code: 'SHARING_NOT_ENABLED', status: 422, message: expect.stringContaining('business unit') };

      it('has its rule named at the start, and the rows of people go once', async () => {
        const later = await unserved();
        const warn = vi.fn();
        const rules = await later.rules.listEveryRule({}, SYSTEM);
        expect(reportUnservedUnitRules(rules, (rule) => later.rules.unitRuleRefusal(rule), { warn })).toEqual([RULE]);
        expect(warn.mock.calls.map(([message]) => message)).toEqual([expect.stringMatching(/'open_deals' shares nothing\. .*Share with a position/)]);
        const upkeep = upkeepOn(later);
        expect(await upkeep.run()).toEqual(NOTHING);
        expect(await kinds()).toEqual({});
        const evaluate = vi.spyOn(later.rules, 'evaluateRule');
        await new RulePassProgress(later.ql as never).owe([RULE]);
        expect(await upkeep.run()).toEqual(NOTHING);
        expect(evaluate).not.toHaveBeenCalled();
      });

      it('takes no new rule for a unit through the rule service, and an old one can still be switched off', async () => {
        const later = await unserved();
        const admin = { userId: 'u_admin', organizationId: ORG, tenantId: ORG, positions: [], permissions: [], systemPermissions: ['manage_sharing'] } as never;
        const input = { name: 'open_deals', label: 'Open deals', object: DEAL, criteria: { stage: 'open' }, recipientType: 'business_unit', recipientId: UNIT, accessLevel: 'read' } as const;
        await expect(later.rules.defineRule({ ...input, name: 'another' }, admin)).rejects.toMatchObject(REFUSED);
        await later.rules.defineRule({ ...input, active: false }, admin);
        expect((await t.read('sys_sharing_rule', { id: RULE }))[0]!.active).toBeFalsy();
        // The same rule for a person, and back.
        await t.create('sys_user', { id: 'u_one', name: 'One', organization_id: ORG });
        await t.create('sys_member', { id: 'm_one', user_id: 'u_one', role: 'member', organization_id: ORG });
        await later.rules.defineRule({ ...input, recipientType: 'user', recipientId: 'u_one' }, admin);
        await expect(later.rules.defineRule(input, admin)).rejects.toMatchObject(REFUSED);
        await later.drained();
      });

      it('nor through the record door: an insert, a move to it, and a change of the recipient', async () => {
        const later = await unserved();
        bindRuleObjectEnforcementGuard(later.ql as never, { sharingRuleObjectRefusal: () => null }, later.rules);
        const as = { context: { userId: 'u_admin', tenantId: ORG, organizationId: ORG, positions: [], permissions: [] } } as never;
        const row = { organization_id: ORG, name: 'n', label: 'N', object_name: DEAL, criteria_json: '{"stage":"open"}', recipient_id: UNIT, access_level: 'read', active: true };
        await expect(later.ql.insert('sys_sharing_rule', { ...row, id: 'r1', recipient_type: 'unit_and_subordinates' }, as)).rejects.toMatchObject(REFUSED);
        await later.ql.insert('sys_sharing_rule', { ...row, id: 'r2', name: 'r2', recipient_type: 'position' }, as);
        await expect(later.ql.update('sys_sharing_rule', { id: 'r2', recipient_type: 'business_unit' }, as)).rejects.toMatchObject(REFUSED);
        await later.ql.update('sys_sharing_rule', { id: RULE, active: false }, as);
        await later.drained();
      });
    });
  });
}

describe('the schedule', () => {
  const upkeep = { run: async () => ({ ...NOTHING }) } as unknown as UnitRowUpkeep;

  it('is one job every few minutes', async () => {
    const schedule = vi.fn(async (_name: string, _schedule: unknown, _handler: () => Promise<unknown>) => {});
    const jobs = { schedule } as never;
    expect(await scheduleUnitRowUpkeep(upkeep, jobs)).toBe(jobs);
    expect(schedule).toHaveBeenCalledWith(UNIT_ROW_UPKEEP_JOB_NAME, { type: 'interval', intervalMs: 5 * 60_000 }, expect.any(Function));
    expect(await schedule.mock.calls[0]![2]()).toBeUndefined();
  });

  it.each([
    ['no job service', undefined],
    ['the queue is down', { schedule: async () => { throw new Error('the queue is down'); } }],
  ])('says once what is missing without it: %s', async (cause, jobs) => {
    const warn = vi.fn();
    expect(await scheduleUnitRowUpkeep(upkeep, jobs as never, { warn })).toBeUndefined();
    expect(warn.mock.calls).toEqual([[expect.stringContaining('at the next start only'), { cause }]]);
  });
});
