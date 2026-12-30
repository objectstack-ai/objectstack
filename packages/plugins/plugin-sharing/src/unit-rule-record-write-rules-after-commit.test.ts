// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A sharing rule stored while a transaction is open counts for the records that transaction
 * commits: two servers over one database, the records written by one of them in a
 * transaction, the rule stored by the other. The object has a rule already, so the hooks of
 * `rule-hooks.ts` are bound on it by name.
 *
 * The cells of the two servers run where `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` is
 * set. SQLite has one writer, so there no rule can be stored while the transaction has
 * written, and only the cells with one server run.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ruleRegrantQueue, SHARING_RULE_HOOK_PACKAGE } from './rule-hooks.js';
import { startPlugin, type StartedPlugin } from './__tests__/plugin-start.testkit.js';
import { DEAL, IN_ORG, ORG, POSITION, SYSTEM } from './__tests__/rule-pass.testkit.js';
import { bootUnitDatabase, DATABASES, UNIT, type UnitDatabase, type UnitServer } from './__tests__/unit-rule-pass.testkit.js';

const HOLDER = 'u_holder';
const NEW = 'srule_new';
const FIRST = 'srule_first';

for (const database of DATABASES) {
  describe.skipIf(!database.url)(`the rules a transaction's records are shared by are the ones there are after its commit · ${database.id}`, () => {
    let t: UnitDatabase;
    let other: UnitServer;
    let started: StartedPlugin[] = [];
    afterEach(async () => {
      vi.restoreAllMocks();
      for (const { plugin } of started) await plugin.destroy();
      started = [];
      while (ruleRegrantQueue.pending > 0) await ruleRegrantQueue.whenIdle();
      await t?.close();
    });

    const deal = (id: string, stage = 'open') => ({ id, stage, owner_id: 'u_owner', organization_id: ORG });
    /** Both servers have started, with a rule on the object that matches none of the records here. */
    const boot = async (first: Record<string, unknown> = { criteria_json: '{"stage":"never"}' }) => {
      t = await bootUnitDatabase(database, { recordHooks: true });
      await t.unit(2);
      await t.create('sys_user_position', { id: 'p_holder', user_id: HOLDER, position: POSITION, organization_id: ORG });
      await t.create(DEAL, deal('d0', 'closed'));
      await t.rule({ id: FIRST, name: 'first', recipient_type: 'position', recipient_id: POSITION, ...first });
      other = await t.boot();
      started.push(await startPlugin(t.one), await startPlugin(other));
      expect([...(t.one.ql as any).hooks.values()].flat()
        .filter((hook: any) => hook.packageId === SHARING_RULE_HOOK_PACKAGE && hook.object === DEAL)).toHaveLength(5);
    };
    const insert = (rows: unknown) => t.one.ql.insert(DEAL, rows as never, { context: IN_ORG } as never);
    const save = (id: string, stage: string) => t.one.ql.update(DEAL, { id, stage }, { context: SYSTEM } as never);
    const inTransaction = (body: () => Promise<unknown>) => t.one.ql.transaction(body, SYSTEM);
    /** `step` as another server's request makes it: in none of this one's transactions. */
    const elsewhere = (step: () => Promise<unknown>) => new Promise<void>((done, fail) => {
      setTimeout(() => { step().then(() => done(), fail); }, 0);
    });
    /** The other server stores a rule, and runs its first pass. */
    const stored = (extra: Record<string, unknown>) => elsewhere(async () => {
      await t.rule({ id: NEW, name: 'new', ...extra });
      await other.rules.evaluateRule(NEW, SYSTEM);
    });
    /** The other server changes the first rule, and runs its pass. */
    const changed = (change: Record<string, unknown>) => elsewhere(async () => {
      await other.driver.update('sys_sharing_rule', FIRST, change as never);
      await other.rules.evaluateRule(FIRST, SYSTEM);
    });
    const granted = async (rule = NEW) => (await t.rowsOf(rule)).map((row) => [row.record_id, row.recipient_id]);
    /** The whole pass of the rule finds nothing to put right: it and the write give the same. */
    const agreed = async (rule = NEW) => {
      expect(await other.rules.evaluateRule(rule, SYSTEM)).toMatchObject({ grantsCreated: 0, grantsUpdated: 0, grantsRevoked: 0 });
    };

    describe.skipIf(database.id === 'sqlite')('a rule stored while the transaction is open', () => {
      const RECIPIENTS = {
        'a position': { rule: { recipient_type: 'position', recipient_id: POSITION }, holder: HOLDER },
        'a user': { rule: { recipient_type: 'user', recipient_id: HOLDER }, holder: HOLDER },
        'a business unit': { rule: { recipient_type: 'business_unit', recipient_id: UNIT }, holder: UNIT },
      };
      const WRITES = {
        insert: { write: () => insert(deal('d1')), record: 'd1' },
        update: { write: () => save('d0', 'open'), record: 'd0' },
      };
      for (const [kind, { rule, holder }] of Object.entries(RECIPIENTS)) {
        it.each(Object.entries(WRITES))(`for ${kind} counts for the record of an %s`, async (_, { write, record }) => {
          await boot();
          await inTransaction(async () => {
            await write();
            await stored(rule);
          });
          expect(await granted()).toEqual([[record, holder]]);
          await agreed();
          expect(started[0]!.said('error')).toEqual([]);
        }, 60_000);
      }

      it('counts for every record of the transaction, however it was written, and for none that does not match', async () => {
        await boot();
        await inTransaction(async () => {
          await insert([deal('d1'), deal('d2', 'closed'), deal('d3')]);
          await insert(deal('d4'));
          await save('d0', 'open');
          await stored(RECIPIENTS['a position'].rule);
          await save('d4', 'closed');
        });
        expect((await granted()).map(([record]) => record)).toEqual(['d0', 'd1', 'd3']);
        await agreed();
      }, 60_000);

      it('gives nothing when the transaction is undone', async () => {
        await boot();
        await expect(inTransaction(async () => {
          await insert(deal('d1'));
          await save('d0', 'open');
          await stored(RECIPIENTS['a position'].rule);
          throw new Error('no');
        })).rejects.toThrow('no');
        expect(await granted()).toEqual([]);
      }, 60_000);

      it.each(Object.entries(WRITES))('a change of a rule that comes to match counts for the record of an %s', async (_, { write, record }) => {
        await boot();
        await inTransaction(async () => {
          await write();
          await changed({ criteria_json: '{"stage":"open"}' });
        });
        expect(await granted(FIRST)).toEqual([[record, HOLDER]]);
        await agreed(FIRST);
      }, 60_000);

      it.each(Object.entries(WRITES))('a rule that comes to share with a business unit gives the record of an %s the row of the unit alone', async (_, { write, record }) => {
        await boot({ criteria_json: '{"stage":"open"}' });
        await inTransaction(async () => {
          await write();
          await changed({ recipient_type: 'business_unit', recipient_id: UNIT });
        });
        expect(await granted(FIRST)).toEqual([[record, UNIT]]);
        await agreed(FIRST);
        expect(started[0]!.said('error')).toEqual([]);
      }, 60_000);

      it.each(Object.entries(WRITES))('a rule that comes to share with a position gives the record of an %s the rows of its people alone', async (_, { write, record }) => {
        await boot({ criteria_json: '{"stage":"open"}', recipient_type: 'business_unit', recipient_id: UNIT });
        await inTransaction(async () => {
          await write();
          await changed({ recipient_type: 'position', recipient_id: POSITION });
        });
        expect(await granted(FIRST)).toEqual([[record, HOLDER]]);
        await agreed(FIRST);
      }, 60_000);

      it.each(Object.entries(WRITES))('a rule switched off gives nothing on the record of an %s', async (_, { write }) => {
        await boot({ criteria_json: '{"stage":"open"}' });
        await inTransaction(async () => {
          await write();
          await changed({ active: false });
        });
        expect(await granted(FIRST)).toEqual([]);
      }, 60_000);
    });

    it('a write whose rules did not change sends no statement for it, and judges its records no second time', async () => {
      await boot({ criteria_json: '{"stage":"closed"}' });
      const judged = vi.spyOn((started[0]!.plugin as any).ruleService, 'evaluatePeopleRules');
      const cost = async (write: () => Promise<unknown>) => {
        judged.mockClear();
        t.one.reads.length = 0;
        await inTransaction(write);
        return { rules: t.one.reads.filter((read) => read === 'find sys_sharing_rule').length, judged: judged.mock.calls.length };
      };
      // Of the reads of the rules, one is made in the write for each record, one after the commit for all of
      // them, and the others are for the rules that take their unit from the record.
      expect(await cost(() => insert(deal('d1')))).toEqual({ rules: 4, judged: 1 });
      expect(await cost(() => save('d1', 'closed'))).toEqual({ rules: 5, judged: 1 });
      expect(await cost(() => insert([deal('d2'), deal('d3'), deal('d4')]))).toEqual({ rules: 6, judged: 3 });
    }, 60_000);

    it('rules that cannot be read after the commit are reported, and the write stands', async () => {
      await boot();
      await inTransaction(async () => {
        await insert(deal('d1'));
        t.one.faults.read = (object) => object === 'sys_sharing_rule';
      });
      t.one.faults.read = undefined;
      expect(started[0]!.said('error')).toContainEqual(expect.stringMatching(
        /a write of 1 record\(s\) of '.*' is stored, and what the sharing rules give on them could not be settled.*Remedy: evaluate each/,
      ));
      expect(await t.read(DEAL, { id: 'd1' })).toHaveLength(1);
    }, 60_000);
  });
}
