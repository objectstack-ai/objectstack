// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D2] What is left when a save, or the write of a rule that takes its business
 * unit from the record, cannot do what it owes the rows: the lock of the object is held
 * past the bound, the transaction runs above read committed, or a read or a write fails.
 *
 *  - An update that carries the field, and the write of a rule: refused, with nothing of it
 *    stored, also inside a transaction whose caller catches the refusal and commits.
 *  - Every other save: stored, reported once, and the rules are owed a pass.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { METADATA_ACTIVATION_TABLE, runAsOneBatch } from '@objectstack/core';
import { runInSavepoint } from '@objectstack/objectql';
import {
  bootRecordUnits, CASE, EAST, openWith, pause, REACHES_THE_LOCK_MS, SOUTH, WAITS, watched, type RecordUnitDatabase,
} from './__tests__/record-unit.testkit.js';
import { DEAL, IN_ORG, ORG, SYSTEM } from './__tests__/rule-pass.testkit.js';
import { DATABASES, DECLARED, declaredRule, RULE, type UnitDatabaseOptions } from './__tests__/unit-rule-pass.testkit.js';

/** The bound of the write that is to fail at it; far below the time a case may take. */
const SHORT_MS = 300;
/** The bound of twelve writes that are to share one: far enough from twelve of them for a slow machine. */
const ONCE_MS = 1_000;
/** The bound of a rule write that is to have the lock: more than a slow machine needs, and less than the time a case may take. */
const STREAM_MS = 10_000;
/** MySQL ended a deadlock by stopping this write. A wait for a lock that timed out is `LOCK_CONFLICT` too, and is none. */
const stoppedByADeadlock = (error: unknown) =>
  (error as { code?: unknown }).code === 'LOCK_CONFLICT' && (error as { cause?: { code?: unknown } }).cause?.code === 'ER_LOCK_DEADLOCK';
const SETTLE_FAILED = `a save of '${DEAL}' is stored`;
// A lock waits at least a whole second on MySQL, and a case here asks for several.
vi.setConfig({ testTimeout: 30_000 });

for (const database of DATABASES) {
  describe.skipIf(!database.url)(`[ADR-0172 D2] rows that cannot follow · ${database.id}`, () => {
    // One lock for the file: on SQLite nothing else writes beside an open transaction.
    const onRows = database.id !== 'sqlite';
    let t: RecordUnitDatabase;
    const boot = async (options: UnitDatabaseOptions = {}) => { t = await bootRecordUnits(database, options); };
    afterEach(async () => { await t?.close(); });

    /** Everything a refused write must leave as it was. */
    const stored = async () => {
      const table = async (object: string) => (await t.read(object)).sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1));
      return {
        records: await table(DEAL), rules: await table('sys_sharing_rule'), rows: await table('sys_record_share'),
        passes: await table('sys_sharing_rule_pass'), switches: await table(METADATA_ACTIVATION_TABLE),
      };
    };
    const reported = () => t.one.log.filter(({ level, message }) => level === 'error' && message.includes(SETTLE_FAILED));
    /** Refuse the `nth` write by `verb` of a row that shares a record, and answer how many there were. */
    const refuseRowWrites = (verb: 'insert' | 'update', nth: number) => {
      const engine = t.one.ql as any;
      const write = engine[verb];
      let tried = 0;
      engine[verb] = async (object: string, ...rest: unknown[]) => {
        if (object === 'sys_record_share' && (tried += 1) === nth) throw new Error('refused by the test');
        return write.call(engine, object, ...rest);
      };
      return () => tried;
    };
    const insertIn = (id: string, extra: Record<string, unknown> = {}) =>
      t.one.ql.insert(DEAL, { id, stage: 'open', owner_id: 'u_owner', organization_id: ORG, unit_id: EAST, ...extra } as never, { context: IN_ORG } as never);
    /** Run `body` on the first server in a transaction, and commit it whatever `body` caught. */
    const committed = <T>(body: () => Promise<T>) => t.one.ql.transaction(body, SYSTEM as never);
    /** A transaction the engine did not open, at `isolationLevel`, and the context that names it. */
    const beside = async (isolationLevel: string) => {
      const driver = t.one.driver as any;
      const transaction = await driver.beginTransaction({ isolationLevel });
      return {
        context: { ...(SYSTEM as object), tenantId: ORG, transaction } as never,
        commit: () => driver.commit(transaction), rollback: () => driver.rollback(transaction),
      };
    };

    describe('an update that carries the field', () => {
      it.runIf(onRows)('behind a rule write that stays open fails at its bound, can be sent again, and has written nothing', async () => {
        await boot({ recordUnits: { ...WAITS, updateMs: SHORT_MS, followMs: SHORT_MS } });
        await t.unitFieldRule();
        await t.by.insert({ id: 'd1', unit_id: EAST });
        const before = await stored();
        const open = await openWith(t.other, () => t.byOther.rule({ access_level: 'edit' }));
        await expect(t.by.update('d1', { unit_id: SOUTH })).rejects.toMatchObject({ code: 'LOCK_CONFLICT' });
        // And in a transaction whose caller goes on without it.
        await committed(async () => {
          await expect(t.by.update('d1', { unit_id: SOUTH })).rejects.toMatchObject({ code: 'LOCK_CONFLICT' });
          await insertIn('d2', { stage: 'closed' });
        });
        await open.rollback();
        const after = await stored();
        expect(after.records.map(({ id }) => id)).toEqual(['d1', 'd2']);
        expect({ ...after, records: after.records.slice(0, 1), passes: [] }).toEqual({ ...before, passes: [] });
        await t.by.update('d1', { unit_id: SOUTH });
        expect(await t.shared()).toEqual([`d1 ${SOUTH}`]);
      });

      it.runIf(onRows)('behind a rule write that itself still waits fails at its bound, and the one in front goes on at once', async () => {
        await boot({ recordUnits: { ...WAITS, updateMs: SHORT_MS } });
        await t.unitFieldRule();
        await t.deals(3, 'open', { unit: EAST });
        const long = await openWith(t.other, () => t.byOther.update('d00000', { unit_id: SOUTH }));
        const third = await t.boot();
        const change = watched(third.ql.update('sys_sharing_rule', { id: RULE, access_level: 'edit' }, { context: SYSTEM } as never));
        await pause(REACHES_THE_LOCK_MS);
        expect(change.state.ended).toBe(false);
        await expect(t.by.update('d00001', { unit_id: SOUTH })).rejects.toMatchObject({ code: 'LOCK_CONFLICT' });
        expect((await t.record('d00001'))?.unit_id).toBe(EAST);
        expect(change.state.ended).toBe(false);
        await long.commit();
        await change.done;
      });

      it.runIf(onRows)('a transaction that has the lock updates a second record at once while a rule write waits', async () => {
        await boot({ recordUnits: { ...WAITS, updateMs: SHORT_MS } });
        await t.unitFieldRule();
        await t.deals(2, 'open', { unit: EAST });
        let change: ReturnType<typeof watched> | undefined;
        await committed(async () => {
          await t.by.update('d00000', { unit_id: SOUTH });
          change = watched(t.byOther.rule({ access_level: 'edit' }));
          await pause(REACHES_THE_LOCK_MS);
          expect(change.state.ended).toBe(false);
          await t.by.update('d00001', { unit_id: SOUTH });
        });
        await change!.done;
        expect(await t.shared()).toEqual([`d00000 ${SOUTH}`, `d00001 ${SOUTH}`]);
      });

      it.each(['a read of the rules', 'a read of the rows', 'the write of a row'])('whose settle fails at %s leaves the record and its rows, also when its caller commits', async (where) => {
        await boot();
        await t.unitFieldRule();
        await t.by.insert({ id: 'd1', unit_id: EAST });
        const before = await stored();
        const fail = () => {
          if (where === 'the write of a row') t.one.atFirstGrant(async () => { throw new Error('refused by the test'); });
          else t.one.faults.read = (object) => object === (where === 'a read of the rules' ? 'sys_sharing_rule' : 'sys_record_share');
        };
        fail();
        await expect(t.by.update('d1', { unit_id: SOUTH })).rejects.toThrow();
        await committed(async () => {
          fail();
          await expect(t.by.update('d1', { unit_id: SOUTH })).rejects.toThrow();
        });
        t.one.faults.read = undefined;
        expect(await stored()).toEqual(before);
      });

      it('whose move to another organization cannot be settled leaves the record where it was', async () => {
        await boot({ organizations: [ORG, 'org_b'], declared: [declaredRule({ recipientType: 'field', recipientId: 'unit_id', expandAs: 'business_unit' } as never)] });
        await t.by.insert({ id: 'd1', unit_id: EAST });
        const before = await stored();
        expect(before.rows).toHaveLength(1);
        refuseRowWrites('update', 1);
        await expect(t.by.update('d1', { organization_id: 'org_b' })).rejects.toThrow('refused by the test');
        expect(await stored()).toEqual(before);
      });

      it.runIf(onRows).each(['repeatable read', 'serializable'])('at %s fails, and is served at read committed', async (level) => {
        await boot();
        await t.unitFieldRule();
        await t.by.insert({ id: 'd1', unit_id: EAST });
        const before = await stored();
        const high = await beside(level.replace(' ', '_'));
        await t.one.ql.find(DEAL, { where: { id: 'd1' }, context: high.context } as never);
        await t.byOther.rule({ active: false });
        await expect(t.one.ql.update(DEAL, { id: 'd1', unit_id: SOUTH }, { context: high.context } as never)).rejects.toMatchObject({
          code: 'ERR_TRANSACTION_UNSUPPORTED', message: expect.stringContaining(level),
        });
        await high.commit();
        expect((await stored()).records).toEqual(before.records);
        expect(await t.shared()).toEqual([]);

        await t.byOther.rule({ active: true });
        await t.evaluate();
        const plain = await beside('read_committed');
        await t.one.ql.update(DEAL, { id: 'd1', unit_id: SOUTH }, { context: plain.context } as never);
        expect(await t.shared()).toEqual([`d1 ${EAST}`]);
        await plain.commit();
        expect(await t.shared()).toEqual([`d1 ${SOUTH}`]);
      });

      // PostgreSQL alone: InnoDB's locked read of the condition waits for every record it passes.
      it.runIf(database.id === 'postgres')('by a condition leaves a record it found and did not write to the update that holds it', async () => {
        await boot();
        await t.unitFieldRule();
        // As after two inserts whose rows are still to be written.
        await t.deals(2, 'open', { unit: EAST });
        let open: Awaited<ReturnType<typeof openWith>> | undefined;
        t.one.ql.registerHook('beforeUpdate', async () => {
          if (open) return;
          // Both are found. The second stops matching, and another update moves it and stays open.
          await t.other.driver.update(DEAL, 'd00001', { owner_id: 'u_next' } as never);
          open = await openWith(t.other, () => t.byOther.update('d00001', { unit_id: SOUTH }));
        }, { object: DEAL });
        await t.by.updateWhere({ owner_id: 'u_owner' }, { unit_id: SOUTH });
        await open!.commit();
        expect(await t.shared()).toEqual([`d00000 ${SOUTH}`, `d00001 ${SOUTH}`]);
      });

      it('two in one list inside a caller’s transaction, the second refused: neither is stored, nor is any row', async () => {
        await boot();
        await t.unitFieldRule();
        await t.deals(2, 'open', { unit: EAST });
        await t.evaluate();
        const before = await stored();
        const list = () => t.one.ql.updateEach(DEAL, [
          { where: { id: 'd00000' }, data: { unit_id: SOUTH } }, { where: { id: 'd00001' }, data: { unit_id: SOUTH } },
        ] as never, { context: SYSTEM } as never);
        const tried = refuseRowWrites('insert', 2);
        await committed(async () => { await expect(list()).rejects.toThrow('refused by the test'); });
        expect(tried()).toBe(2);
        expect(await stored()).toEqual(before);
        await committed(list);
        expect(await t.shared()).toEqual([`d00000 ${SOUTH}`, `d00001 ${SOUTH}`]);
      });
    });

    describe('the write of a rule', () => {
      const switchOff = (server = t.one) => server.ql.insert(
        METADATA_ACTIVATION_TABLE, { id: 'act_declared', metadata_type: 'sharing_rule', name: DECLARED, active: false } as never, { context: SYSTEM } as never,
      );
      const WRITES: Record<string, () => Promise<unknown>> = {
        'switched off': () => t.by.rule({ active: false }),
        changed: () => t.by.rule({ recipient_id: 'second_unit_id' }),
        'moved to another object': () => t.by.rule({ object_name: CASE }),
        deleted: () => t.one.ql.delete('sys_sharing_rule', { where: { id: RULE }, context: SYSTEM } as never),
        'declared, switched off': () => switchOff(),
        created: () => t.one.ql.insert('sys_sharing_rule', {
          id: 'srule_new', organization_id: ORG, name: 'new', label: 'New', object_name: DEAL, criteria_json: '{"stage":"open"}', recipient_type: 'field',
          recipient_id: 'unit_id', recipient_expand_as: 'business_unit', access_level: 'read', active: true, managed_by: 'admin', customized: false,
        } as never, { context: IN_ORG } as never),
      };
      const begin = async (ruleWriteMs: number = WAITS.ruleWriteMs) => {
        await boot({
          recordUnits: { ...WAITS, ruleWriteMs }, declared: [declaredRule({ recipientType: 'field', recipientId: 'unit_id', expandAs: 'business_unit' } as never)],
        });
        await t.unitFieldRule();
        await t.deals(2, 'open', { unit: EAST });
        await t.evaluate();
        await t.evaluate(t.one, DECLARED);
      };
      /** The passes a write asked for, once every queued one has run. */
      const passesOf = async (body: () => Promise<unknown>) => {
        const ran: string[] = [];
        const { evaluateRule } = t.one.rules;
        t.one.rules.evaluateRule = async function (this: unknown, id: string, ...rest: unknown[]) { ran.push(id); return (evaluateRule as any).call(this, id, ...rest); } as never;
        await body();
        await t.one.drained();
        return ran;
      };

      it.runIf(onRows).each(Object.keys(WRITES))('%s behind a save that stays open fails at its bound and has written nothing, also when its caller commits', async (name) => {
        await begin(SHORT_MS);
        const before = await stored();
        const open = await openWith(t.other, () => t.byOther.update('d00000', { unit_id: SOUTH }));
        await expect(WRITES[name]!()).rejects.toMatchObject({ code: 'LOCK_CONFLICT' });
        expect(await passesOf(() => committed(async () => { await expect(WRITES[name]!()).rejects.toMatchObject({ code: 'LOCK_CONFLICT' }); }))).toEqual([]);
        await open.rollback();
        expect(await stored()).toEqual(before);
      });

      it.each(Object.keys(WRITES))('%s, with another hook that throws, leaves the rule, its rows and its pass when the caller commits', async (name) => {
        await begin();
        const before = await stored();
        for (const event of ['afterInsert', 'afterUpdate', 'afterDelete']) {
          for (const object of ['sys_sharing_rule', METADATA_ACTIVATION_TABLE]) {
            t.one.ql.registerHook(event, async () => { throw new Error('refused by a hook'); }, { object, packageId: 'test:throws', priority: 900 });
          }
        }
        expect(await passesOf(() => committed(async () => { await expect(WRITES[name]!()).rejects.toThrow('refused by a hook'); }))).toEqual([]);
        expect(await stored()).toEqual(before);
      });

      it.runIf(onRows).each(['repeatable read', 'serializable'])('at %s fails and leaves the rule on, with the rows a save has just stored', async (level) => {
        await begin();
        const high = await beside(level.replace(' ', '_'));
        await t.one.ql.find('sys_sharing_rule', { where: { id: RULE }, context: high.context } as never);
        await t.byOther.update('d00000', { unit_id: SOUTH });
        await expect(t.one.ql.update('sys_sharing_rule', { id: RULE, active: false }, { context: high.context } as never))
          .rejects.toMatchObject({ code: 'ERR_TRANSACTION_UNSUPPORTED' });
        await high.commit();
        expect(Boolean((await t.read('sys_sharing_rule'))[0]?.active)).toBe(true);
        expect(await t.shared()).toEqual([`d00000 ${SOUTH}`, `d00001 ${EAST}`]);
      });

      it.runIf(onRows)('has the lock within its bound under a constant stream of updates', async () => {
        await begin(STREAM_MS);
        let going = true;
        const stream = [0, 1].map(async (i) => {
          for (let n = 0; going;) {
            try {
              await t.byOther.update(`d0000${i}`, { unit_id: n % 2 ? EAST : SOUTH });
              n += 1;
            } catch (error) {
              // Two saves whose grants are neighbours in the unique index can stop each other on MySQL. That one is sent
              // again, as its caller would. ⛔ No other refusal is, and never the write of the rule.
              if (!stoppedByADeadlock(error)) throw error;
            }
          }
        });
        // Asked at once: a save that fails while the rule is written is an answer of the case, not an unhandled rejection.
        const ended = Promise.allSettled(stream);
        try {
          await pause(REACHES_THE_LOCK_MS);
          await t.by.rule({ active: false });
        } finally {
          going = false;
          await ended;
        }
        expect((await ended).filter(({ status }) => status === 'rejected')).toEqual([]);
        expect(await t.shared()).toEqual([]);
      });
    });

    describe('every other save', () => {
      const failing: Record<string, () => Promise<unknown>> = {
        'an insert': () => insertIn('d_new'),
        'an insert in a caller’s transaction': () => committed(() => insertIn('d_new')),
        'an update that leaves the field alone': () => t.by.update('d1', { owner_id: 'u_next' }),
        'an update that leaves the field alone, in a caller’s transaction': () => committed(() => t.by.update('d1', { owner_id: 'u_next' })),
      };
      it.each(Object.keys(failing).flatMap((save) => ['the rules', 'the rows'].map((what) => [save, what] as const)))(
        '%s that cannot read %s is stored, says so once, and the rule is owed a pass', async (save, what) => {
          await boot();
          await t.unitFieldRule();
          await t.by.insert({ id: 'd1', unit_id: EAST });
          await t.by.insert({ id: 'd2', unit_id: EAST });
          await t.evaluate();
          expect(await t.owed()).toBe(false);
          t.one.faults.read = (object) => object === (what === 'the rules' ? 'sys_sharing_rule' : 'sys_record_share');
          await failing[save]!();
          t.one.faults.read = undefined;
          await t.marked();
          expect(reported()).toHaveLength(1);
          expect(await t.owed()).toBe(true);
          expect((await t.record(save.startsWith('an insert') ? 'd_new' : 'd1'))?.owner_id).toBe(save.startsWith('an insert') ? 'u_owner' : 'u_next');
          await t.evaluate();
          expect(await t.shared()).toEqual([...(save.startsWith('an insert') ? [`d1 ${EAST}`, `d2 ${EAST}`, `d_new ${EAST}`] : [`d1 ${EAST}`, `d2 ${EAST}`])]);
          expect(await t.owed()).toBe(false);
        },
      );

      it.each([
        ['an insert', () => insertIn('d2'), 3],
        ['an update that leaves the field alone', () => t.by.update('d1', { owner_id: 'u_next' }), 2],
      ] as const)('%s in a caller’s transaction, where the database refuses a statement about its rows, is stored with it, and the rule is owed a pass', async (_what, save, records) => {
        await boot();
        await t.unitFieldRule();
        await t.by.insert({ id: 'd1', unit_id: EAST });
        await t.evaluate();
        const engine = t.one.ql as any;
        const { find } = engine;
        let refused = 0;
        engine.find = async (object: string, ...rest: unknown[]) => {
          // PostgreSQL ends the transaction there, or the savepoint the statement is in.
          if (object === 'sys_record_share' && (refused += 1) === 1) {
            await engine.transaction((context: any) => (t.one.driver as any).execute('select * from no_such_table', [], { transaction: context.transaction }), SYSTEM, { require: true });
          }
          return find.call(engine, object, ...rest);
        };
        await committed(async () => {
          await save();
          await insertIn('d3', { stage: 'closed' });
        });
        engine.find = find;
        await t.marked();
        expect(refused).toBeGreaterThan(0);
        expect(await t.read(DEAL)).toHaveLength(records);
        expect(await t.owed()).toBe(true);
        expect(reported()).toHaveLength(1);
      });

      it.runIf(onRows).each(['repeatable_read', 'serializable'])('an insert at %s is stored without a row, and the rule is owed a pass', async (level) => {
        await boot();
        await t.unitFieldRule();
        await t.evaluate();
        const high = await beside(level);
        await t.one.ql.insert(DEAL, { id: 'd1', stage: 'open', owner_id: 'u_owner', organization_id: ORG, unit_id: EAST } as never, { context: high.context } as never);
        await high.commit();
        expect(await t.shared()).toEqual([]);
        expect(reported()).toHaveLength(1);
        // Nobody tells the engine when that transaction ends, so the save did not wait for the mark.
        await vi.waitFor(async () => { expect(await t.owed()).toBe(true); });
      });

      describe.runIf(onRows).each(['commit', 'rollback'] as const)('beside a rule write that ends in a %s after the save', (end) => {
        const begin = async () => {
          // The rows of a rule-wide rule follow a save as ever.
          await boot({ recordHooks: true, recordUnits: { ...WAITS, followMs: ONCE_MS } });
          await t.unitFieldRule();
          await t.rule({ id: 'srule_wide', name: 'wide', recipient_id: SOUTH });
        };
        const owedAfter = async (open: Awaited<ReturnType<typeof openWith>>) => {
          await open[end]();
          await t.marked();
          expect(await t.owed()).toBe(true);
          expect(reported()).toHaveLength(1);
        };

        it('a bulk insert asks once for all its records, stores them without a row, and keeps those of a rule that names its unit', async () => {
          await begin();
          const open = await openWith(t.other, () => t.byOther.rule({ access_level: 'edit' }));
          const began = Date.now();
          await t.one.ql.insert(DEAL, Array.from({ length: 12 }, (_, i) => (
            { id: `d${10 + i}`, stage: 'open', owner_id: 'u_owner', organization_id: ORG, unit_id: EAST })) as never, { context: IN_ORG } as never);
          expect(Date.now() - began).toBeLessThan(6 * ONCE_MS);
          expect(await t.shared()).toEqual([]);
          expect(await t.shared('srule_wide')).toHaveLength(12);
          await owedAfter(open);
          await t.evaluate();
          expect(await t.shared()).toHaveLength(12);
        });

        it('a batch of inserts and updates in one transaction asks once for all of them', async () => {
          await begin();
          await t.by.insert({ id: 'd1', unit_id: EAST });
          await t.by.insert({ id: 'd2', unit_id: EAST });
          const open = await openWith(t.other, () => t.byOther.rule({ access_level: 'edit' }));
          const began = Date.now();
          await runAsOneBatch(() => committed(async () => {
            for (let i = 0; i < 6; i += 1) await insertIn(`d_new${i}`);
            await t.by.update('d1', { stage: 'closed' });
            for (let i = 0; i < 5; i += 1) await t.by.update('d2', { owner_id: `u_${i}` });
          }));
          expect(Date.now() - began).toBeLessThan(6 * ONCE_MS);
          // Nothing is added without the lock. What the rule as read no longer gives is held here, by the write of the rule.
          expect((await t.shared()).filter((row) => row.startsWith('d_new'))).toEqual([]);
          await open[end]();
          await t.marked();
          expect(await t.owed()).toBe(true);
          await t.evaluate();
          expect(await t.shared()).toEqual([`d2 ${EAST}`, ...[0, 1, 2, 3, 4, 5].map((i) => `d_new${i} ${EAST}`)]);
        });

        it('an update that ends what the condition gave takes the row away without the lock', async () => {
          await begin();
          await t.by.insert({ id: 'd1', unit_id: EAST });
          await t.unitFieldRule({ id: 'srule_other', name: 'other', active: false });
          // Of another rule on the object, so the row is free and the lock is not.
          const open = await openWith(t.other, () => t.byOther.rule({ access_level: 'edit', active: true }, 'srule_other'));
          await t.by.update('d1', { stage: 'closed' });
          expect(await t.shared()).toEqual([]);
          await owedAfter(open);
        });
      });

      it.runIf(onRows)('an insert whose row is still to be written, against an update of the same record, leaves the one row of the unit it holds', async () => {
        await boot();
        await t.unitFieldRule();
        const { recordUnitWrites } = t.one.rules as any;
        const { attempt } = recordUnitWrites;
        let moved = 0;
        recordUnitWrites.attempt = async (...args: unknown[]) => {
          // After the commit of the insert, before its records are held.
          if ((moved += 1) === 1) await t.byOther.update('d1', { unit_id: SOUTH });
          return attempt.apply(recordUnitWrites, args);
        };
        await t.by.insert({ id: 'd1', unit_id: EAST });
        expect(moved).toBeGreaterThan(0);
        expect(await t.shared()).toEqual([`d1 ${SOUTH}`]);
      });

      it.runIf(onRows)('an insert beside an update that holds its record waits, and leaves the row of the unit it holds', async () => {
        await boot();
        await t.unitFieldRule();
        const { recordUnitWrites } = t.one.rules as any;
        const { attempt } = recordUnitWrites;
        let open: Awaited<ReturnType<typeof openWith>> | undefined;
        recordUnitWrites.attempt = async (...args: unknown[]) => {
          if (!open) {
            open = await openWith(t.other, () => t.byOther.update('d1', { unit_id: SOUTH }));
            setTimeout(() => { void open!.commit(); }, REACHES_THE_LOCK_MS);
          }
          return attempt.apply(recordUnitWrites, args);
        };
        await t.by.insert({ id: 'd1', unit_id: EAST });
        expect(await t.shared()).toEqual([`d1 ${SOUTH}`]);
        expect(reported()).toEqual([]);
      });

      it('a rule stored right after the save read that there is none finds the record in its own pass', async () => {
        await boot();
        const { recordUnitWrites } = t.one.rules as any;
        const { host } = recordUnitWrites;
        const read = host.recordRulesOn;
        const reads: number[] = [];
        host.recordRulesOn = async (...args: unknown[]) => {
          const rules = await read(...args);
          reads.push(rules.length);
          if (reads.length === 1) await t.unitFieldRule();
          return rules;
        };
        await t.by.insert({ id: 'd1', unit_id: EAST });
        expect(reads[0]).toBe(0);
        await t.evaluate();
        expect(await t.shared()).toEqual([`d1 ${EAST}`]);
      });

      it.runIf(onRows)('a rule stored while a caller’s transaction is open is found after the commit, by one look for all its saves', async () => {
        await boot();
        await t.by.insert({ id: 'd0', unit_id: EAST });
        let looks = 0;
        await committed(async () => {
          // A save of its own that is undone must not take the look of the others with it.
          await runInSavepoint(t.one.ql, async () => { await insertIn('d_undone'); throw new Error('undone by the test'); }).catch(() => {});
          await insertIn('d1');
          await t.unitFieldRule();
          await t.evaluate(t.other);
          await insertIn('d2');
          await t.by.update('d0', { stage: 'closed' });
          expect(await t.shared()).toEqual([`d0 ${EAST}`]);
          t.one.reads.length = 0;
          // Each in a savepoint of its own, as a server runs every hook body of a batch.
          for (let i = 3; i < 9; i += 1) await runInSavepoint(t.one.ql, () => insertIn(`d${i}`));
          looks = t.one.reads.filter((read) => read === 'find sys_sharing_rule').length;
        });
        expect(looks).toBe(0);
        expect(await t.shared()).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((i) => `d${i} ${EAST}`));
        expect(reported()).toEqual([]);
      });

      it('where there is no rule, the saves of a transaction ask for them once in it and once after it', async () => {
        await boot();
        const looks = () => t.one.reads.filter((read) => read === 'find sys_sharing_rule').length;
        t.one.reads.length = 0;
        await committed(async () => {
          for (let i = 0; i < 6; i += 1) await runInSavepoint(t.one.ql, () => insertIn(`d${i}`));
          expect(looks()).toBe(1);
        });
        expect(looks()).toBe(2);
      });
    });
  });
}
