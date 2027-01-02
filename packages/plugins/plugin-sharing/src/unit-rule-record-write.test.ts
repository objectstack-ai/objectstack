// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0170 D4, D5, D6] The write of a record, and the events that are none, where a
 * rule for a business unit stores rows that name the unit: what each of them
 * writes, and what it reads.
 *
 * The SQLite cell always runs; the others where `OS_TEST_POSTGRES_URL` /
 * `OS_TEST_MYSQL_URL` is set. The writes that meet another writer are in
 * `unit-rule-pass-order.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runInSavepoint } from '@objectstack/objectql';
import { DEAL, ORG, ORG_B, SYSTEM } from './__tests__/rule-pass.testkit.js';
import {
  bootUnitDatabase, DATABASES, DECLARED, declaredRule, RULE, UNIT, type UnitDatabase, type UnitDatabaseOptions,
} from './__tests__/unit-rule-pass.testkit.js';
import { PassedDateRecompute } from './passed-date-recompute.js';
import { checkRecordGrantsAfterCommit } from './record-pass-after-commit.js';
import { mergeRepeatedManualGrants } from './repeated-manual-grants.js';

const SHARE = 'sys_record_share';

for (const database of DATABASES) {
  describe.skipIf(!database.url)(`[ADR-0170 D5] the write of a record under a unit rule · ${database.id}`, () => {
    let t: UnitDatabase;
    /** Every statement sent since the last call. */
    let statements: string[] = [];
    const sentStatements = () => statements.splice(0);
    const writesTo = (table: string) => sentStatements().filter((sql) => /^\s*(insert|update|delete)/i.test(sql) && sql.includes(table));

    const boot = async (options: UnitDatabaseOptions = {}) => {
      t = await bootUnitDatabase(database, { recordHooks: true, ...options });
      await t.unit(3);
      (t.one.driver as any).knex.on('query', (query: { sql: string }) => { statements.push(query.sql); });
    };
    beforeEach(() => { statements = []; });
    afterEach(async () => { await t?.close(); });

    const save = (data: Record<string, unknown>) => t.one.ql.update(DEAL, data, { context: SYSTEM } as never);
    const insert = (rows: unknown) => t.one.ql.insert(DEAL, rows as never, { context: SYSTEM } as never);
    const deal = (id: string, stage = 'open', organization_id = ORG) => ({ id, stage, owner_id: 'u_owner', organization_id });
    const recordsOf = async (rule = RULE) => (await t.rowsOf(rule)).map((row) => row.record_id);
    const inTransaction = (body: () => Promise<unknown>) => t.one.ql.transaction(body, SYSTEM as never);
    const complaints = () => t.one.log.filter((line) => line.level === 'error' || /failed/.test(line.message));

    describe('one row for each rule and record', () => {
      it('enters, stays and leaves: one row added, none, one removed, and nobody’s membership is read', async () => {
        await boot();
        await t.rule();
        await insert(deal('d1', 'closed'));
        expect(await t.rowsOf()).toEqual([]);

        /** The reads of units and of their members since the last call. */
        const unitReads = () => t.one.reads.splice(0).filter((read) => read.includes('sys_business_unit'));
        unitReads();
        sentStatements();
        await save({ id: 'd1', stage: 'open' });
        const [row, ...more] = await t.rowsOf();
        expect(more).toEqual([]);
        expect(row).toMatchObject({
          object_name: DEAL, record_id: 'd1', recipient_type: 'business_unit', recipient_id: UNIT, access_level: 'read',
          source: 'rule', source_id: RULE, organization_id: ORG, reason: 'rule:open_deals', granted_by: null,
        });

        expect(unitReads()).toEqual([]);

        sentStatements();
        await save({ id: 'd1', owner_id: 'u_next' });
        expect(writesTo(SHARE)).toEqual([]);
        expect(await t.rowsOf()).toEqual([row]);
        // [#47830] The engine's one question, not the rule's: the record has no company
        // and gets an owner, so the write asks whether the organization has companies.
        expect(unitReads()).toEqual(['find sys_business_unit']);

        await save({ id: 'd1', stage: 'closed' });
        expect(writesTo(SHARE)).toHaveLength(1);
        expect(await t.rowsOf()).toEqual([]);
        expect(unitReads()).toEqual([]);
        expect(complaints()).toEqual([]);
      }, 60_000);

      it('the row is the one the whole pass stores, so a pass after it changes nothing', async () => {
        await boot();
        await t.rule();
        await insert([deal('d1'), deal('d2'), deal('d3', 'closed')]);
        const rows = await t.rowsOf();
        expect(rows.map((row) => row.record_id)).toEqual(['d1', 'd2']);
        expect(await t.evaluate()).toMatchObject({ grantsCreated: 0, grantsUpdated: 0, grantsRevoked: 0, matchedRecords: 2 });
        expect(await t.rowsOf()).toEqual(rows);
      }, 60_000);

      it('each rule has its own row, at its own level, and one that is off gives none', async () => {
        await boot();
        await t.rule();
        await t.rule({ id: 'srule_edit', name: 'edit', recipient_type: 'unit_and_subordinates', access_level: 'edit' });
        await t.rule({ id: 'srule_off', name: 'off', active: false });
        await t.rule({ id: 'srule_person', name: 'person', recipient_type: 'user', recipient_id: 'u_x' });
        await insert(deal('d1'));
        const rows = await t.read(SHARE);
        expect(rows.map((row) => [row.source_id, row.recipient_type, row.recipient_id, row.access_level]).sort()).toEqual([
          ['srule_edit', 'unit_and_subordinates', UNIT, 'edit'],
          [RULE, 'business_unit', UNIT, 'read'],
          ['srule_person', 'user', 'u_x', 'read'],
        ].sort());
        await save({ id: 'd1', stage: 'closed' });
        expect(await t.read(SHARE)).toEqual([]);
      }, 60_000);

      it('a row at another level is corrected, and rows left by a rule switched off go', async () => {
        await boot();
        await t.rule();
        await insert(deal('d1'));
        await t.one.driver.update('sys_sharing_rule', RULE, { access_level: 'edit' });
        await save({ id: 'd1', owner_id: 'u_next' });
        expect((await t.rowsOf()).map((row) => row.access_level)).toEqual(['edit']);
        await t.one.driver.update('sys_sharing_rule', RULE, { active: false });
        await save({ id: 'd1', owner_id: 'u_last' });
        expect(await t.rowsOf()).toEqual([]);
      }, 60_000);

      it('criteria the engine refuses match nothing, and the row goes', async () => {
        await boot();
        await t.rule();
        await insert(deal('d1'));
        await t.one.driver.update('sys_sharing_rule', RULE, { criteria_json: JSON.stringify({ no_such_field: 1 }) });
        await save({ id: 'd1', owner_id: 'u_next' });
        expect(await t.rowsOf()).toEqual([]);
        expect(complaints().map((line) => line.message)).toEqual([expect.stringContaining('has criteria the engine refuses')]);
      }, 60_000);

      it.each([[false], [true]])('a record of no known organization gets no row, and the write goes on · in a transaction: %s', async (open) => {
        // A declared rule served to the whole deployment: its row is of the record's organization, and only the engine can say another.
        await boot({ declared: [declaredRule()], organizations: [null as never] });
        await insert(deal('d1', 'closed'));
        await t.one.driver.update(DEAL, 'd1', { organization_id: '' });
        const write = async () => { await save({ id: 'd1', stage: 'open' }); await insert(deal('d2')); };
        if (open) await inTransaction(write);
        else await write();
        expect((await t.read(DEAL)).map((row) => row.stage)).toEqual(['open', 'open']);
        expect(await recordsOf(DECLARED)).toEqual(['d2']);
        expect(t.one.log.filter((line) => line.message.includes('no organization is known')).length).toBeGreaterThan(0);
        expect(complaints()).toEqual([]);
      }, 60_000);

      it('a declared rule stores the row in the record’s own organization, and only where it is served', async () => {
        await boot({ declared: [declaredRule()], organizations: [ORG, ORG_B] });
        await insert([deal('d1'), deal('d2', 'open', ORG_B), deal('d3', 'open', 'org_other')]);
        expect((await t.rowsOf(DECLARED)).map((row) => [row.record_id, row.organization_id])).toEqual([['d1', ORG], ['d2', ORG_B]]);
        await save({ id: 'd2', organization_id: ORG });
        expect((await t.rowsOf(DECLARED)).map((row) => [row.record_id, row.organization_id])).toEqual([['d1', ORG], ['d2', ORG]]);
      }, 60_000);

      it('a deleted record leaves no row', async () => {
        await boot();
        await t.rule();
        await insert([deal('d1'), deal('d2')]);
        await t.one.ql.delete(DEAL, { where: { id: 'd1' }, context: { positions: [], permissions: [], userId: 'u_owner' } } as never);
        expect(await recordsOf()).toEqual(['d2']);
      }, 60_000);

      it('rows an earlier version stored for people stand while the record matches, and go when it stops', async () => {
        await boot();
        await t.rule();
        await t.deals(1);
        await t.create(SHARE, {
          id: 'shr_person', grant_key: 'person', object_name: DEAL, record_id: 'd00000', recipient_type: 'user', recipient_id: 'u_1',
          access_level: 'read', source: 'rule', source_id: RULE, organization_id: ORG,
        });
        await save({ id: 'd00000', owner_id: 'u_next' });
        expect((await t.rowsOf()).map((row) => row.recipient_type).sort()).toEqual(['business_unit', 'user']);
        await save({ id: 'd00000', stage: 'closed' });
        expect(await t.rowsOf()).toEqual([]);
      }, 60_000);
    });

    describe('in a transaction of the caller', () => {
      it('the rows commit with the write, and roll back with it', async () => {
        await boot();
        await t.rule();
        await insert([deal('d1'), deal('d2', 'closed')]);
        const before = await t.rowsOf();
        const change = async () => {
          await save({ id: 'd1', stage: 'closed' });
          await save({ id: 'd2', stage: 'open' });
          await insert(deal('d3'));
          // Read in the transaction: the rows are there before it ends.
          const rows = await t.one.ql.find(SHARE, { where: { source_id: RULE }, context: SYSTEM } as never);
          expect(rows.map((row: any) => row.record_id).sort()).toEqual(['d2', 'd3']);
        };
        await expect(inTransaction(async () => { await change(); throw new Error('no'); })).rejects.toThrow('no');
        expect(await t.rowsOf()).toEqual(before);
        await inTransaction(change);
        expect(await recordsOf()).toEqual(['d2', 'd3']);
        expect(complaints()).toEqual([]);
      }, 60_000);

      it('a rule that came to name a person before the commit loses the row that names the unit, and keeps the person’s', async () => {
        await boot();
        await t.rule();
        await inTransaction(async () => {
          await insert(deal('d1'));
          const open = { transaction: (t.one.ql as any).txStore.getStore().transaction };
          await t.one.driver.update('sys_sharing_rule', RULE, { recipient_type: 'user', recipient_id: 'u_x' }, open as never);
          await t.one.driver.create(SHARE, {
            id: 'shr_person', grant_key: 'person', object_name: DEAL, record_id: 'd1', recipient_type: 'user', recipient_id: 'u_x',
            access_level: 'read', source: 'rule', source_id: RULE, organization_id: ORG,
          } as never, open as never);
        });
        expect((await t.rowsOf()).map((row) => row.recipient_id)).toEqual(['u_x']);
      }, 60_000);

      it('an update whose rows are right reads the rules twice, and the record is judged once', async () => {
        await boot();
        await t.rule();
        await insert(deal('d1'));
        t.one.reads.length = 0;
        await inTransaction(() => save({ id: 'd1', owner_id: 'u_next' }));
        expect(t.one.reads.filter((read) => read === 'find sys_sharing_rule')).toHaveLength(2);
      }, 60_000);

      // SQLite has one connection, which that transaction holds: a write in it waits for its rules in vain, whoever a rule names.
      it.skipIf(database.id === 'sqlite')('a transaction this engine did not open leaves the rule owed', async () => {
        await boot();
        await t.rule();
        await t.evaluate();
        const { driver, ql } = t.one;
        const transaction = await driver.beginTransaction();
        await ql.insert(DEAL, deal('d1') as never, { context: { ...(SYSTEM as object), transaction } } as never);
        await driver.commit(transaction);
        expect(await t.rowsOf()).toEqual([]);
        expect(t.one.log.filter((line) => line.level === 'error').map((line) => line.meta)).toEqual([
          expect.stringContaining('a transaction this engine did not open'),
        ]);
        expect((await t.read('sys_sharing_rule_pass', { rule: RULE }))[0]!.owed).toBeTruthy();
      }, 60_000);

      it('a list insert of 200 sends no SAVEPOINT, and reads the rules once more for all of them', async () => {
        await boot();
        await t.rule();
        for (let i = 0; i < 4; i += 1) await t.rule({ id: `srule_${i}`, name: `more_${i}` });
        // The count below sees a savepoint when there is one.
        await inTransaction(() => runInSavepoint(t.one.ql, () => insert(deal('d_control'))));
        expect(sentStatements().filter((sql) => /savepoint/i.test(sql)).length).toBeGreaterThan(0);

        for (const batch of ['a', 'b'] as const) {
          const list = Array.from({ length: 200 }, (_, i) => deal(`${batch}${i}`));
          t.one.reads.length = 0;
          if (batch === 'a') await insert(list);
          else await inTransaction(() => insert(list));
          expect(sentStatements().filter((sql) => /savepoint/i.test(sql))).toEqual([]);
          if (batch === 'b') expect(t.one.reads.filter((read) => read === 'find sys_sharing_rule')).toHaveLength(201);
        }
        expect(await t.rowsOf('srule_3')).toHaveLength(401);
        expect(complaints()).toEqual([]);
      }, 120_000);
    });

    describe('an update of more records than are judged one by one', () => {
      it.each([[false], [true]])('withdraws the rows by one statement for each rule and passes the rule again · in a transaction: %s', async (open) => {
        await boot();
        await t.rule();
        const ids = await t.deals(1100);
        await t.evaluate();
        await t.keepAnAuditTrail();
        const statement = () => t.one.ql.update(DEAL, { owner_id: 'u_next' }, { where: { stage: 'open' }, multi: true, context: SYSTEM } as never);
        if (open) await inTransaction(statement);
        else await statement();
        await t.one.drained();
        expect(await recordsOf()).toEqual(ids);
        expect((await t.read('sys_audit_log')).map((entry) => JSON.parse(entry.metadata))).toEqual([
          { event: 'sharing_rule.rows_removed', rule: RULE, name: 'open_deals', reason: 'withdrawn for a recompute', removed: 1100 },
        ]);
        expect(complaints()).toEqual([]);
      }, 120_000);
    });

    describe('what could not be settled', () => {
      it.each([[false], [true]])('is reported, the write stands, and the rule is owed a pass · in a transaction: %s', async (open) => {
        await boot();
        await t.rule();
        await t.one.rules.evaluateRule(RULE, SYSTEM);
        await insert(deal('d1', 'closed'));
        const owed = async () => Boolean((await t.read('sys_sharing_rule_pass', { rule: RULE }))[0]!.owed);
        expect(await owed()).toBe(false);
        t.one.faults.read = (object, options) => object === DEAL && options.includes('"$and"');
        const write = () => save({ id: 'd1', stage: 'open' });
        if (open) await inTransaction(write);
        else await write();
        t.one.faults.read = undefined;
        expect((await t.read(DEAL))[0]!.stage).toBe('open');
        const errors = t.one.log.filter((line) => line.level === 'error');
        expect(errors).toHaveLength(1);
        expect(errors[0]!.message).toContain('evaluate each of those rules again');
        expect(errors[0]!.meta).toContain('open_deals');
        expect(await owed()).toBe(true);
        await t.evaluate();
        expect(await recordsOf()).toEqual(['d1']);
      }, 60_000);

      it('a record the database says is taken is asked for again', async () => {
        await boot();
        await t.rule();
        const driver = t.one.driver as unknown as { find: (object: string, query: unknown, options?: any) => Promise<unknown[]> };
        const find = driver.find.bind(t.one.driver);
        let refusals = 2;
        driver.find = async (object, query, options) => {
          if (options?.skipLockedRows && refusals > 0) { refusals -= 1; throw Object.assign(new Error('taken'), { code: 'LOCK_CONFLICT' }); }
          return find(object, query, options);
        };
        await insert(deal('d1'));
        expect(refusals).toBe(0);
        expect(await recordsOf()).toEqual(['d1']);
        expect(complaints()).toEqual([]);
      }, 60_000);

      it('an object whose storage cannot match people to units gets no row', async () => {
        await boot();
        await t.rule();
        const { supports } = t.one.driver as unknown as { supports: { fixedReadLeaves: string[] } };
        const spy = vi.spyOn(t.one.driver, 'supports', 'get').mockReturnValue({
          ...supports, fixedReadLeaves: supports.fixedReadLeaves.filter((leaf) => leaf !== 'UnitSharedRecordIds'),
        } as never);
        await insert(deal('d1'));
        spy.mockRestore();
        expect(await t.rowsOf()).toEqual([]);
        expect(complaints()).toEqual([]);
      }, 60_000);

      it('one rule that cannot be judged keeps its rows, and the record’s other rules are settled', async () => {
        await boot();
        await t.rule();
        await t.rule({ id: 'srule_b', name: 'b', criteria_json: JSON.stringify({ owner_id: 'u_b' }) });
        await insert({ ...deal('d1'), owner_id: 'u_b' });
        t.one.faults.read = (object, options) => object === DEAL && options.includes('u_b');
        await save({ id: 'd1', stage: 'closed' });
        t.one.faults.read = undefined;
        expect((await t.read(SHARE)).map((row) => row.source_id)).toEqual(['srule_b']);
      }, 60_000);
    });

    it('no pass that compares a row’s recipient with people removes a row that names a unit', async () => {
      await boot({ declared: [declaredRule()] });
      await t.rule();
      const ids = await t.deals(3);
      await t.evaluate();
      await t.evaluate(t.one, DECLARED);
      const { rules, modules, ql } = t.one;
      const rows = async () => [...await t.rowsOf(), ...await t.rowsOf(DECLARED)];
      const before = await rows();
      expect(before).toHaveLength(6);
      const every = await rules.listEveryRule({}, SYSTEM);
      expect(every.map((rule) => rule.id).sort()).toEqual([DECLARED, RULE]);
      const passes: Array<[string, () => Promise<unknown>]> = [
        ['the whole rule', async () => { for (const rule of every) await t.evaluate(t.one, rule.id); }],
        ['every rule of the object', () => rules.evaluateAllRulesForObject(DEAL)],
        ['a declared rule, each half', async () => { for (const half of ['revoke', 'grant'] as const) await rules.reconcileDeclaredRule(DECLARED, { half }); }],
        ['the recipients of a declared rule at start', () => rules.withdrawDeclaredRuleGrantsFromRetiredRecipients(DECLARED)],
        ['the recipients of a rule', async () => { for (const rule of every) await rules.revokeRuleGrantsForRetiredRecipients(rule); }],
        ['one record', async () => { for (const id of ids) await rules.evaluateAllForRecord(DEAL, id, SYSTEM); }],
        ['one record after a commit', () => checkRecordGrantsAfterCommit(rules, DEAL, ids, new Set())],
        ['one person, in the unit and not', async () => {
          for (const rule of every) for (const user of [`${UNIT}_u0`, 'u_other', UNIT]) await rules.reconcileRuleForUser(rule, user);
        }],
        ['passed dates', () => new PassedDateRecompute({ engine: ql as never, rules }).run()],
        ['grants whose rule is gone', () => rules.sweepOrphanedRuleGrants()],
        ['repeated grants of a person', () => mergeRepeatedManualGrants(ql as never)],
        ['a write of the unit tree', async () => { await ql.update('sys_business_unit', { id: UNIT, active: false }, { context: SYSTEM } as never); await modules.ruleRegrantQueue.whenIdle(); }],
      ];
      for (const [what, pass] of passes) {
        sentStatements();
        await pass();
        expect(writesTo(SHARE), what).toEqual([]);
        expect(await rows(), what).toEqual(before);
      }
    }, 60_000);

    describe('events that are no write of a record', () => {
      const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
      const write = (verb: 'insert' | 'update' | 'delete', object: string, data: any) => {
        const context = SYSTEM;
        return verb === 'delete'
          ? t.one.ql.delete(object, { where: { id: data.id }, context } as never)
          : (t.one.ql as any)[verb](object, data, { context });
      };
      const EVENTS: ReadonlyArray<readonly [string, () => Promise<unknown>]> = [
        ['a person joins', () => write('insert', 'sys_business_unit_member', { id: 'm_new', user_id: 'u_new', business_unit_id: UNIT, organization_id: ORG })],
        ['a person leaves', () => write('delete', 'sys_business_unit_member', { id: `${UNIT}_m0` })],
        ['a membership gets an end', () => write('update', 'sys_business_unit_member', { id: `${UNIT}_m1`, effective_to: at(-1) })],
        ['the unit moves', () => write('update', 'sys_business_unit', { id: UNIT, parent_business_unit_id: 'bu_top' })],
        ['the unit is switched off', () => write('update', 'sys_business_unit', { id: UNIT, active: false })],
        ['and on', () => write('update', 'sys_business_unit', { id: UNIT, active: true })],
        ['the unit changes organization', () => write('update', 'sys_business_unit', { id: UNIT, organization_id: ORG_B })],
      ];

      /** One unit rule of each kind, with its rows. */
      const bootBoth = async () => {
        await boot();
        await t.unit(0, 'bu_top');
        await t.rule();
        await t.rule({ id: 'srule_sub', name: 'sub', recipient_type: 'unit_and_subordinates' });
        await t.deals(2);
        for (const rule of [RULE, 'srule_sub']) await t.evaluate(t.one, rule);
      };
      const unitRows = async () => [...await t.rowsOf(), ...await t.rowsOf('srule_sub')];
      const passedDates = () => new PassedDateRecompute({
        engine: t.one.ql as never, rules: t.one.rules, queues: new t.one.modules.OwnershipQueueService({ engine: () => t.one.ql as never }),
      }).run();

      it('write nothing to the rows of a unit rule', async () => {
        await bootBoth();
        const before = await unitRows();
        expect(before).toHaveLength(4);
        for (const [what, event] of EVENTS) {
          sentStatements();
          t.one.reads.length = 0;
          await event();
          await t.one.drained();
          expect(writesTo(SHARE), what).toEqual([]);
          // No pass ran either: one reads the records.
          expect(t.one.reads.filter((read) => read.includes(DEAL)), what).toEqual([]);
        }
        expect(await unitRows()).toEqual(before);
        expect((await t.read('sys_sharing_rule_pass')).filter((row) => row.owed)).toEqual([]);
      }, 60_000);

      it('nor does a passed date, or a unit that is deleted', async () => {
        await bootBoth();
        const before = await unitRows();
        await t.one.driver.update('sys_business_unit_member', `${UNIT}_m2`, { effective_to: at(-1) });
        sentStatements();
        const passes = vi.spyOn(t.one.rules, 'reconcileRuleForUser');
        expect(await passedDates()).toMatchObject({ completed: true, rows: 1, failed: 0, grantsRevoked: 0 });
        expect(passes).not.toHaveBeenCalled();
        expect(writesTo(SHARE)).toEqual([]);
        await t.one.driver.deleteMany('sys_business_unit_member', { object: 'sys_business_unit_member', where: { business_unit_id: UNIT } } as never);
        sentStatements();
        await write('delete', 'sys_business_unit', { id: UNIT });
        await t.one.drained();
        expect(writesTo(SHARE)).toEqual([]);
        expect(await t.read('sys_business_unit', { id: UNIT })).toEqual([]);
        expect(await unitRows()).toEqual(before);
      }, 60_000);

      it('and a queue rule whose queue holds the unit is recomputed after each of them, as before', async () => {
        await bootBoth();
        t.one.modules.bindBusinessUnitTreeRecompute(t.one.ql as never, t.one.rules, { warn: () => {} }, async () => true);
        await t.create('sys_queue', { id: 'q_1', name: 'desk', label: 'Desk', organization_id: ORG });
        await t.create('sys_queue_member', { id: 'qm_1', queue: 'desk', recipient_type: 'business_unit', recipient_id: UNIT, organization_id: ORG });
        await t.rule({ id: 'srule_queue', name: 'queue', recipient_type: 'queue', recipient_id: 'desk' });
        await t.evaluate(t.one, 'srule_queue');
        const people = async () => [...new Set((await t.rowsOf('srule_queue')).map((row) => row.recipient_id))].sort();
        const users = [0, 1, 2].map((i) => `${UNIT}_u${i}`);
        expect(await people()).toEqual(users);
        const reached = {
          'a person joins': [...users, 'u_new'], 'a person leaves': [...users.slice(1), 'u_new'], 'a membership gets an end': [users[2], 'u_new'],
          'the unit moves': [users[2], 'u_new'], 'the unit is switched off': [], 'and on': [users[2], 'u_new'],
        };
        for (const [what, event] of EVENTS) {
          if (!(what in reached)) continue;
          await event();
          await t.one.drained();
          expect(await people(), what).toEqual(reached[what as keyof typeof reached]);
        }
        await t.one.driver.update('sys_business_unit_member', `${UNIT}_m2`, { effective_to: at(-1) });
        await passedDates();
        expect(await people()).toEqual(['u_new']);
      }, 60_000);
    });
  });
}
