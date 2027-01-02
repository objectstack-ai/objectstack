// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A sharing rule takes effect for record writes on every server: two servers over one
 * database, the rule stored by one of them, the records written on the other. The hooks are
 * the ones the plugin's own start binds (`rule-hooks-other-objects.ts`).
 *
 * The SQLite cell always runs; the others where `OS_TEST_POSTGRES_URL` /
 * `OS_TEST_MYSQL_URL` is set. A record that comes back from the recycle bin is in
 * `rule-restore-recompute-39436.test.ts`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { inSeparateTransaction } from '@objectstack/objectql';
import { RULE_RECOMPUTE_ROW_CAP } from './bulk-recompute.js';
import * as recordUnitLock from './record-unit-lock.js';
import { ruleRegrantQueue, SHARING_RULE_HOOK_PACKAGE } from './rule-hooks.js';
import { OTHER_OBJECTS_RULE_HOOK_PACKAGE } from './rule-hooks-other-objects.js';
import { startPlugin, type StartedPlugin } from './__tests__/plugin-start.testkit.js';
import { DEAL, IN_ORG, ORG, POSITION, SYSTEM } from './__tests__/rule-pass.testkit.js';
import { bootUnitDatabase, DATABASES, RULE, UNIT, type UnitDatabase, type UnitServer } from './__tests__/unit-rule-pass.testkit.js';

const SHARE = 'sys_record_share';
const HOLDER = 'u_holder';
/** An object no field of which names a unit, so nothing else asks for its rules. */
const TASK = 'every_server_task';
const LATE = 'every_server_late';

const text = (label: string) => ({ type: 'text', label });
const plain = (name: string, extra: Record<string, unknown> = { sharingModel: 'private' }) => ({
  name, label: 'Plain', ...extra, fields: { stage: text('Stage'), owner_id: text('Owner'), organization_id: text('Organization') },
});

/** A rule for people, one row for each, and a rule for a unit, one row for all of it. */
const KINDS = {
  'for people': { rule: { recipient_type: 'position', recipient_id: POSITION }, reader: HOLDER },
  'for a unit': { rule: { recipient_type: 'business_unit', recipient_id: UNIT }, reader: `${UNIT}_u0` },
} as const;

for (const database of DATABASES) {
  describe.skipIf(!database.url)(`a sharing rule takes effect for record writes on every server · ${database.id}`, () => {
    let t: UnitDatabase;
    let started: StartedPlugin[] = [];
    afterEach(async () => {
      vi.restoreAllMocks();
      for (const { plugin } of started) await plugin.destroy();
      started = [];
      while (ruleRegrantQueue.pending > 0) await ruleRegrantQueue.whenIdle();
      await t?.close();
    });

    const start = async (server: UnitServer) => {
      const one = await startPlugin(server);
      started.push(one);
      return one;
    };
    const register = async (object: { name: string }) => {
      t.one.ql.registerObject(object as never);
      await t.one.ql.syncObjectSchema(object.name);
    };
    /** A server that has started over a database with no rule, and `there` records in it. */
    const found = async (there: readonly [id: string, stage: string][] = []) => {
      t = await bootUnitDatabase(database, { recordHooks: true });
      await t.unit(2);
      await t.create('sys_user_position', { id: 'p_holder', user_id: HOLDER, position: POSITION, organization_id: ORG });
      for (const [id, stage] of there) await t.create(DEAL, deal(id, stage));
      await register(plain(TASK));
      return start(t.one);
    };
    /** The rule as the other server stores it, with that server's own first pass over the records. */
    const storedElsewhere = async (extra: Record<string, unknown>) => {
      const other = await t.boot();
      await t.rule(extra);
      await t.evaluate(other);
    };
    /** The same for {@link TASK}, with `there` records in it. */
    const storedForTasks = async (extra: Record<string, unknown>, there: readonly [id: string, stage: string][]) => {
      for (const [id, stage] of there) await t.create(TASK, deal(id, stage));
      const other = await t.boot();
      other.ql.registerObject(plain(TASK) as never);
      await t.rule({ ...extra, object_name: TASK });
      await t.evaluate(other);
    };
    const deal = (id: string, stage = 'open') => ({ id, stage, owner_id: 'u_owner', organization_id: ORG });
    const insert = (rows: unknown, context: unknown = IN_ORG) => t.one.ql.insert(DEAL, rows as never, { context } as never);
    const save = (id: string, stage: string, context: unknown = SYSTEM) => t.one.ql.update(DEAL, { id, stage }, { context } as never);
    const saveWhere = (from: string, stage: string) => t.one.ql.update(DEAL, { stage }, { where: { stage: from }, multi: true, context: SYSTEM } as never);
    const inTransaction = (body: () => Promise<unknown>) => t.one.ql.transaction(body, SYSTEM);
    const readBy = async (userId: string) => ((await t.one.ql.find(DEAL, { fields: ['id'] }, {
      context: { userId, tenantId: ORG, organizationId: ORG, positions: [], permissions: [] },
    } as never)) as Array<{ id: string }>).map(({ id }) => id).sort();
    const recordsOf = async () => (await t.rowsOf()).map((row) => row.record_id);
    const questions = () => t.one.reads.filter((read) => read === 'find sys_sharing_rule').length;
    const hooksOf = (packageId: string, object: string) => [...(t.one.ql as any).hooks.values()].flat()
      .filter((hook: any) => hook.packageId === packageId && hook.object === object).length;
    const boundByName = (object = DEAL) => vi.waitFor(() => { expect(hooksOf(SHARING_RULE_HOOK_PACKAGE, object)).toBe(5); });

    const AS_OWNER = { userId: 'u_owner', tenantId: ORG, organizationId: ORG, positions: [], permissions: [] };
    /** What is there, the one write, and what the rule for open records gives after it. */
    const WRITES: ReadonlyArray<{ name: string; there: [string, string][]; write: () => Promise<unknown>; shared: string[] }> = [
      { name: 'a new record', there: [], write: () => insert(deal('d1')), shared: ['d1'] },
      { name: 'a new record a person writes', there: [], write: () => insert(deal('d1'), AS_OWNER), shared: ['d1'] },
      { name: 'a list of new records', there: [], write: () => insert([deal('d1'), deal('d2', 'closed'), deal('d3')]), shared: ['d1', 'd3'] },
      { name: 'a record that comes to match', there: [['d1', 'closed']], write: () => save('d1', 'open'), shared: ['d1'] },
      { name: 'a record that stops matching', there: [['d1', 'open'], ['d2', 'open']], write: () => save('d1', 'closed'), shared: ['d2'] },
      {
        name: 'a record that stops matching when a person saves it',
        there: [['d1', 'open'], ['d2', 'open']], write: () => save('d1', 'closed', AS_OWNER), shared: ['d2'],
      },
      {
        name: 'records that come to match by one condition',
        there: [['d1', 'draft'], ['d2', 'draft'], ['d3', 'closed']], write: () => saveWhere('draft', 'open'), shared: ['d1', 'd2'],
      },
      {
        name: 'records that stop matching by one condition',
        there: [['d1', 'open'], ['d2', 'open']], write: () => saveWhere('open', 'closed'), shared: [],
      },
    ];

    for (const [kind, { rule, reader }] of Object.entries(KINDS)) {
      for (const { name, there, write, shared } of WRITES) {
        it.each([['alone', false], ['in a transaction', true]])(`a rule ${kind} · ${name} · %s`, async (_, open) => {
          await found(there);
          await storedElsewhere(rule);
          const before = there.filter(([, stage]) => stage === 'open').map(([id]) => id);
          expect(await readBy(reader)).toEqual(before);

          if (open) await inTransaction(write);
          else await write();
          expect(await recordsOf()).toEqual(shared);
          expect(await readBy(reader)).toEqual(shared);
          expect(started[0]!.said('error')).toEqual([]);
        }, 60_000);
      }

      it(`a rule ${kind} · a transaction that is undone gives nothing and takes nothing`, async () => {
        await found([['d1', 'open']]);
        await storedElsewhere(rule);
        const rows = await t.rowsOf();
        await expect(inTransaction(async () => {
          await insert(deal('d2'));
          await save('d1', 'closed');
          throw new Error('no');
        })).rejects.toThrow('no');
        expect(await t.rowsOf()).toEqual(rows);
        expect(await readBy(reader)).toEqual(['d1']);
      }, 60_000);

      it(`a rule ${kind} · a server that stops right after a commit settles the records at its next start`, async () => {
        await found([['d1', 'open'], ['d2', 'closed']]);
        await storedElsewhere(rule);
        const after = vi.spyOn(t.one.ql as any, 'runAwaitedAfterOpenUnitsCommit').mockResolvedValue(undefined);
        await inTransaction(async () => { await save('d1', 'closed'); await save('d2', 'open'); });
        expect(after).toHaveBeenCalled();
        expect(await recordsOf()).toEqual(['d1']);
        const next = await t.boot();
        await start(next);
        await vi.waitFor(async () => { expect(await recordsOf()).toEqual(['d2']); }, 10_000);
      }, 60_000);

      it(`a rule ${kind} · more records than are settled one by one lose their rows at once, and get back what they are owed`, async () => {
        await found();
        const ids = await t.deals(RULE_RECOMPUTE_ROW_CAP + 1);
        await t.create(DEAL, deal('other', 'kept'));
        await storedElsewhere({ ...rule, criteria_json: '{"stage":{"$in":["open","kept"]}}' });
        expect(await readBy(reader)).toHaveLength(ids.length + 1);
        let queued!: () => void;
        const held = new Promise<void>((resolve) => { queued = resolve; });
        ruleRegrantQueue.enqueue(() => held);
        try {
          await inTransaction(() => saveWhere('open', 'closed'));
          expect(await t.rowsOf()).toHaveLength(0);
        } finally {
          queued();
        }
        while (ruleRegrantQueue.pending > 0) await ruleRegrantQueue.whenIdle();
        expect(await readBy(reader)).toEqual(['other']);
      }, 120_000);

      it(`a rule ${kind} · the last one, deleted by the other server, leaves nothing that is written again`, async () => {
        await found();
        await storedElsewhere(rule);
        await insert(deal('d1'));
        await boundByName();
        await t.one.driver.delete('sys_sharing_rule', RULE);
        for (const row of await t.rowsOf()) await t.one.driver.delete(SHARE, String(row.id));
        await insert(deal('d2'));
        await save('d1', 'open');
        await inTransaction(() => saveWhere('open', 'open'));
        expect(await t.rowsOf()).toEqual([]);
        expect(await readBy(reader)).toEqual([]);
      }, 60_000);
    }

    // SQLite has one writer, so there no rule can be stored while the transaction has written.
    it.skipIf(database.id === 'sqlite')('a rule stored between the write and its commit gives the record its row', async () => {
      await found();
      const other = await t.boot();
      await inTransaction(async () => {
        await insert(deal('d1'));
        await t.rule();
        await t.evaluate(other);
        expect(await recordsOf()).toEqual([]);
      });
      expect(await recordsOf()).toEqual(['d1']);
    }, 60_000);

    it('the hooks are bound by name after the first such write, and one bound in the middle of a transaction leaves no write out', async () => {
      const { plugin } = await found();
      expect(hooksOf(SHARING_RULE_HOOK_PACKAGE, DEAL)).toBe(0);
      await storedElsewhere({});
      const judged = vi.spyOn((plugin as any).ruleService, 'evaluateAllForRecord');
      await inTransaction(async () => {
        await insert(deal('d1'));
        await (plugin as any).rebindRuleHooksInTurn(t.one.ql, { logger: { warn: () => {}, info: () => {} } });
        await insert(deal('d2'));
        await save('d1', 'open');
      });
      expect(judged.mock.calls.map(([, id]) => id)).toEqual(['d2', 'd1', 'd1']);
      expect(await recordsOf()).toEqual(['d1', 'd2']);
      expect(hooksOf(SHARING_RULE_HOOK_PACKAGE, DEAL)).toBe(5);
    }, 60_000);

    it('a write that the hooks bound by name have settled is not settled again', async () => {
      const { plugin } = await found();
      await storedElsewhere({});
      await insert(deal('d1'));
      await boundByName();
      const judged = vi.spyOn((plugin as any).ruleService, 'evaluateAllForRecord');
      const asked = vi.spyOn((plugin as any).ruleService, 'hasStoredRuleOn');
      await insert(deal('d2'));
      await saveWhere('open', 'open');
      expect(judged.mock.calls.map(([, id]) => id)).toEqual(['d2', 'd1', 'd2']);
      expect(asked).not.toHaveBeenCalled();
    }, 60_000);

    it('a question that fails is said, with the object and what to do, and the next write asks again', async () => {
      const { said } = await found();
      await t.rule({ object_name: TASK });
      const add = (rows: unknown) => t.one.ql.insert(TASK, rows as never, { context: IN_ORG } as never);
      t.one.faults.read = (object) => object === 'sys_sharing_rule';
      await add(deal('t1'));
      await inTransaction(() => add(deal('t2')));
      expect(said('error')).toEqual([1, 2].map(() => expect.stringMatching(
        new RegExp(`'${TASK}' was written, and the question whether the object has a sharing rule failed.*Remedy: evaluate each`),
      )));
      expect(await recordsOf()).toEqual([]);
      t.one.faults.read = undefined;
      await add(deal('t3'));
      expect(await recordsOf()).toEqual(['t3']);
      // Within one write too: the record it failed on is left to a pass, and the next one asks.
      let failed = 0;
      t.one.faults.read = (object) => object === 'sys_sharing_rule' && failed++ === 0;
      await boundByName(TASK);
      t.one.ql.unregisterHooksByPackage(SHARING_RULE_HOOK_PACKAGE);
      await add([deal('t4'), deal('t5')]);
      expect(await recordsOf()).toEqual(['t3', 't5']);
    }, 60_000);

    it('an object without a rule is asked about once for one write, and once for one transaction', async () => {
      await found();
      const { ql } = t.one;
      const add = (rows: unknown) => ql.insert(TASK, rows as never, { context: IN_ORG } as never);
      const change = (id: string) => ql.update(TASK, { id, stage: 'closed' }, { context: SYSTEM } as never);
      const changeAll = () => ql.update(TASK, { stage: 'closed' }, { where: { stage: 'open' }, multi: true, context: SYSTEM } as never);
      const count = async (write: () => Promise<unknown>) => { t.one.reads.length = 0; await write(); return questions(); };
      expect(await count(() => add(deal('d1')))).toBe(1);
      expect(await count(() => add(Array.from({ length: 50 }, (_, i) => deal(`l${i}`))))).toBe(1);
      expect(await count(() => change('d1'))).toBe(1);
      expect(await count(changeAll)).toBe(1);
      expect(await count(() => inTransaction(async () => {
        await add(deal('d2'));
        await add(deal('d3'));
        await change('d2');
        await changeAll();
      }))).toBe(1);
      expect(await count(() => ql.delete(TASK, { where: { id: 'd1' }, context: SYSTEM } as never))).toBe(0);
    }, 60_000);

    describe('the totals a write of lines moves (#47769)', () => {
      const num = (label: string) => ({ type: 'number', label });
      const sum = (object: string, field: string) => ({ type: 'summary', label: 'Total', summaryOperations: { object, function: 'sum', field } });
      const link = (reference: string) => ({ type: 'master_detail', label: 'Parent', reference });
      const withFields = (name: string, fields: Record<string, unknown>) => ({ ...plain(name), fields: { ...plain(name).fields, ...fields } });
      const LINE = 'every_server_line';
      const ORDER = 'every_server_order';
      const PROJECT = 'every_server_project';
      const OBJECTS = [
        withFields(PROJECT, { total: sum(ORDER, 'total') }),
        withFields(ORDER, { project: link(PROJECT), total: sum(LINE, 'amount') }),
        withFields(LINE, { parent: link(ORDER), amount: num('Amount') }),
      ];
      const orders = ['o1', 'o2', 'o3', 'o4', 'o5', 'o6'];
      const line = (id: string, parent: string, amount = 10) => ({ id, parent, amount, organization_id: ORG });
      const addLines = (rows: unknown) => t.one.ql.insert(LINE, rows as never, { context: IN_ORG } as never);
      const documents = async () => {
        await found();
        for (const object of OBJECTS) await register(object);
        await t.create(PROJECT, deal('p1'));
        for (const id of orders) await t.create(ORDER, { ...deal(id), project: 'p1' });
      };
      const largeOnes = { ...KINDS['for people'].rule, object_name: ORDER, criteria_json: '{"total":{"$gte":10}}' };
      const count = async (write: () => Promise<unknown>) => { t.one.reads.length = 0; await write(); return questions(); };

      it('are asked about together, once for one write, however many there are', async () => {
        await documents();
        expect(await count(() => addLines(line('l1', 'o1')))).toBe(2);
        expect(await count(() => addLines(orders.map((order, i) => line(`m${i}`, order))))).toBe(2);
        expect(await count(() => t.one.ql.update(LINE, { id: 'l1', amount: 20 }, { context: SYSTEM } as never))).toBe(2);
        expect((await t.read(PROJECT)).map((row) => row.total)).toEqual([80]);
      }, 60_000);

      it.each([['alone', false], ['in a transaction', true]])('a rule the other server has stored meanwhile is seen by the next write, and reads the last total · %s', async (_, open) => {
        await documents();
        await addLines(line('l1', 'o1', 1));
        const other = await t.boot();
        for (const object of OBJECTS) other.ql.registerObject(object as never);
        await t.rule(largeOnes);
        await t.evaluate(other);
        expect(await recordsOf()).toEqual([]);
        const write = () => addLines([line('l2', 'o1'), line('l3', 'o2'), line('l4', 'o3', 3)]);
        await (open ? inTransaction(write) : write());
        expect(await recordsOf()).toEqual(['o1', 'o2']);
        expect(started[0]!.said('error')).toEqual([]);
      }, 60_000);

      it('a rule stored after the write was answered, and before its total is, gives the parent its row', async () => {
        await documents();
        const other = await t.boot();
        for (const object of OBJECTS) other.ql.registerObject(object as never);
        let stored = false;
        // After the question for the line, and after the first of two totals.
        t.one.ql.registerHook('beforeUpdate', async (ctx: any) => {
          if (stored || String(ctx.input.id) !== 'o2') return;
          stored = true;
          await t.rule(largeOnes);
          await t.evaluate(other);
        }, { object: ORDER, packageId: 'app' } as never);
        await addLines([line('l1', 'o1'), line('l2', 'o2')]);
        expect(stored).toBe(true);
        expect(await recordsOf()).toEqual(['o1', 'o2']);
      }, 60_000);

      it('a question that fails is said for each object, and the next write asks again', async () => {
        await documents();
        await t.rule(largeOnes);
        t.one.faults.read = (object) => object === 'sys_sharing_rule';
        await addLines(line('l1', 'o1'));
        expect(started[0]!.said('error').map((said: string) => /'(\w+)' was written/.exec(said)?.[1]).sort()).toEqual([LINE, ORDER, PROJECT].sort());
        expect(await recordsOf()).toEqual([]);
        t.one.faults.read = undefined;
        await addLines(line('l2', 'o1'));
        expect(await recordsOf()).toEqual(['o1']);
      }, 60_000);
    });

    it('a deleted record leaves no row, on an object whose rule only the other server has seen', async () => {
      await found([['d1', 'open'], ['d2', 'open'], ['d3', 'open']]);
      await storedElsewhere({});
      await t.one.ql.delete(DEAL, { where: { id: 'd1' }, context: SYSTEM } as never);
      expect(await recordsOf()).toEqual(['d2', 'd3']);
      await inTransaction(() => t.one.ql.delete(DEAL, { where: { stage: 'open' }, multi: true, context: SYSTEM } as never));
      expect(await recordsOf()).toEqual([]);
    }, 60_000);

    it('asks nothing where no rule may be stored: the tables of the rules, the grants and the passes', async () => {
      const { plugin } = await found();
      const asked = vi.spyOn((plugin as any).ruleService, 'hasStoredRuleOn');
      const { leftOut } = (plugin as any).otherObjectsRuleHooks;
      for (const table of ['sys_sharing_rule', SHARE, 'sys_sharing_rule_pass']) {
        expect((plugin as any).service.sharingRuleObjectRefusal(table)).toEqual(expect.any(String));
        expect(leftOut.split(',')).toContain(table);
      }
      await t.one.ql.insert('sys_sharing_rule', {
        id: 'srule_off', organization_id: ORG, name: 'off', label: 'Off', object_name: DEAL, criteria_json: '{"stage":"open"}',
        recipient_type: 'business_unit', recipient_id: UNIT, access_level: 'read', active: false,
      } as never, { context: IN_ORG } as never);
      expect(asked).not.toHaveBeenCalled();
      // One that is switched off is no rule to follow.
      await insert(deal('d1'));
      expect(await asked.mock.results[0]!.value).toBe(false);
    }, 60_000);

    it('a platform object that comes to allow a rule is followed after the metadata was loaded again', async () => {
      const PLATFORM = 'sys_every_server';
      t = await bootUnitDatabase(database, { recordHooks: true });
      await t.unit(1);
      const { owner_id: _, ...fields } = plain(PLATFORM).fields;
      await register({ ...plain(PLATFORM, { isSystem: true }), fields } as never);
      const { plugin, trigger } = await start(t.one);
      const excluded = () => (plugin as any).otherObjectsRuleHooks.leftOut.split(',').includes(PLATFORM);
      expect(excluded()).toBe(true);
      await register(plain(PLATFORM, { isSystem: true, sharingModel: 'private' }));
      await trigger('metadata:reloaded');
      expect(excluded()).toBe(false);
      await t.rule({ object_name: PLATFORM });
      await t.one.ql.insert(PLATFORM, deal('d1') as never, { context: IN_ORG } as never);
      expect(await recordsOf()).toEqual(['d1']);
      expect([...(t.one.ql as any).hooks.values()].flat().filter((hook: any) => hook.packageId === OTHER_OBJECTS_RULE_HOOK_PACKAGE)).toHaveLength(3);
    }, 60_000);

    it('an object registered while the server runs is followed too', async () => {
      await found();
      await register(plain(LATE));
      await t.rule({ object_name: LATE });
      await t.one.ql.insert(LATE, deal('t1') as never, { context: IN_ORG } as never);
      expect(await recordsOf()).toEqual(['t1']);
    }, 60_000);

    it('a write in a transaction this engine did not open is answered on that connection, and ends', async () => {
      await found();
      const { driver, ql } = t.one;
      const transaction = await driver.beginTransaction();
      await ql.insert(TASK, deal('d1') as never, { context: { ...(IN_ORG as object), transaction } } as never);
      await ql.update(TASK, { id: 'd1', stage: 'closed' }, { context: { ...(IN_ORG as object), transaction } } as never);
      await driver.commit(transaction);
      expect((await t.read(TASK)).map((row) => row.stage)).toEqual(['closed']);
      expect(started[0]!.said('error')).toEqual([]);
    }, 60_000);

    it.each(['no rule', ...Object.keys(KINDS)])('an update with a savepoint of its own, in a transaction this engine did not open, is settled there · %s', async (kind) => {
      await found([['d1', 'closed'], ['d2', 'open']]);
      const rule = KINDS[kind as keyof typeof KINDS]?.rule;
      if (rule) await storedElsewhere(rule);
      const { driver, ql } = t.one;
      const savepoints: boolean[] = [];
      ql.registerHook('afterUpdate', () => { savepoints.push(inSeparateTransaction(ql)); }, { object: DEAL, packageId: 'app', requireTransaction: 'savepoint' } as never);
      const transaction = await driver.beginTransaction({ isolationLevel: 'read_committed' });
      const asOne = { context: { ...(SYSTEM as object), transaction } } as never;
      await ql.update(DEAL, { id: 'd2', stage: 'closed' }, asOne);
      await ql.update(DEAL, { id: 'd1', stage: 'open' }, asOne);
      await driver.commit(transaction);
      expect(savepoints).toEqual([true, true]);
      expect(await recordsOf()).toEqual(rule ? ['d1'] : []);
      expect(started[0]!.said('error')).toEqual([]);
    }, 25_000);

    const BESIDE: ReadonlyArray<[string, (as: never) => Promise<unknown>, string[]]> = [
      ['a new record', (as) => t.one.ql.insert(TASK, deal('d3') as never, as), ['d2', 'd3']],
      ['a record that comes to match', (as) => t.one.ql.update(TASK, { id: 'd1', stage: 'open' }, as), ['d1', 'd2']],
      ['a record that stops matching', (as) => t.one.ql.update(TASK, { id: 'd2', stage: 'closed' }, as), []],
    ];
    it.each(Object.entries(KINDS).flatMap(([kind, { rule }]) => BESIDE.map((one) => [kind, ...one, rule] as const)))('a write in a transaction this engine did not open does not wait for the passes, which come after it · a rule %s · %s', async (_, __, write, shared, rule) => {
      vi.spyOn(recordUnitLock, 'ruleWriteWaitMs').mockReturnValue(2_000);
      await found();
      await storedForTasks(rule, [['d1', 'closed'], ['d2', 'open']]);
      expect(await recordsOf()).toEqual(['d2']);
      const transaction = await t.one.driver.beginTransaction();
      await write({ context: { ...(IN_ORG as object), transaction } } as never);
      expect(started[0]!.said('error')).toHaveLength(1);
      // Longer than what is asked at once takes, where it has a connection to be asked on.
      await new Promise((resolve) => { setTimeout(resolve, 1_000); });
      await t.one.driver.commit(transaction);
      await vi.waitFor(async () => { expect(await recordsOf()).toEqual(shared); }, 15_000);
    }, 25_000);

    const ONCE: ReadonlyArray<[string, string, () => Promise<unknown>, number, string[]]> = [
      ['a new record', 'afterInsert', () => insert(deal('d3')), 1, ['d3']],
      ['a list of new records', 'afterInsert', () => insert([deal('d3'), deal('d4')]), 2, ['d3', 'd4']],
      ['one record', 'afterUpdate', () => save('d1', 'open'), 1, ['d1']],
      ['records by one condition', 'afterUpdate', () => saveWhere('closed', 'open'), 2, ['d1', 'd2']],
    ];
    it.each(ONCE.flatMap((one) => [['alone', false, ...one] as const, ['in a transaction', true, ...one] as const]))('a hook of an app that waits runs once for each record · %s, %s: %s', async (_, open, __, event, write, records, shared) => {
      await found([['d1', 'closed'], ['d2', 'closed']]);
      await storedElsewhere(KINDS['for people'].rule);
      const ran: string[] = [];
      for (const name of ['first', 'second']) {
        t.one.ql.registerHook(event, async () => {
          ran.push(`${event} ${name}`);
          await new Promise((resolve) => { setTimeout(resolve, 200); });
        }, { object: DEAL, packageId: 'app', priority: 1000 } as never);
      }
      if (open) await inTransaction(write);
      else await write();
      await boundByName();
      expect(ran).toEqual(Array(records).fill([`${event} first`, `${event} second`]).flat());
      expect(await recordsOf()).toEqual(shared);
    }, 60_000);

    it.each(Object.entries(KINDS))('an update by condition takes nothing from the other records, not for a moment · a rule %s', async (_, { rule }) => {
      await found();
      await storedForTasks({ ...rule, criteria_json: '{"stage":{"$in":["open","kept"]}}' }, [['d1', 'open'], ['d2', 'draft'], ['d3', 'kept']]);
      const kept = (await t.rowsOf()).find((row) => row.record_id === 'd3');
      expect(kept).toBeDefined();
      const service = (started[0]!.plugin as any).ruleService;
      const withdrawn = vi.spyOn(service, 'revokeRuleGrantsForObject');
      const change = (from: string, stage: string) => t.one.ql.update(TASK, { stage }, { where: { stage: from }, multi: true, context: SYSTEM } as never);
      // [#48051] Both run at once, and either may be stored first. So neither may write what the
      // other asks for: with `draft` to `open` stored first, the first one closed `d2` as well.
      await Promise.all([change('open', 'closed'), change('draft', 'kept')]);
      expect(withdrawn).not.toHaveBeenCalled();
      expect(await recordsOf()).toEqual(['d2', 'd3']);
      expect((await t.rowsOf()).find((row) => row.record_id === 'd3')).toEqual(kept);
    }, 60_000);

    it('a declared rule of a package installed while the server runs is followed', async () => {
      t = await bootUnitDatabase(database, { recordHooks: true });
      await t.unit(1);
      await t.create(DEAL, deal('d1'));
      const { trigger } = await start(t.one);
      expect(hooksOf(SHARING_RULE_HOOK_PACKAGE, DEAL)).toBe(0);
      const rebound = vi.spyOn((started[0]!.plugin as any), 'rebindRuleHooksInTurn');
      await trigger('metadata:reloaded');
      expect(rebound).not.toHaveBeenCalled();
      t.one.ql.registry.registerItem('sharing_rule', {
        name: 'shipped', label: 'Shipped', object: DEAL, type: 'criteria', condition: "record.stage == 'open'",
        sharedWith: { type: 'business_unit', value: UNIT }, accessLevel: 'read', active: true,
      } as never, 'name', 'com.example.app');
      await trigger('metadata:reloaded');
      await boundByName();
      await trigger('metadata:reloaded');
      expect(rebound).toHaveBeenCalledTimes(1);
    }, 60_000);
  });
}
