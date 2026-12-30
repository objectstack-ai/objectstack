// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A sharing rule changed to a business unit ends with the unit's grants only, and the
 * reverse, whatever pass of it is running then; and the pass that follows a write of a
 * rule is sent again when the database refuses it because of another transaction.
 *
 * Two servers over one real database, with the plugin's own start and the rule saved through
 * its own door. The running pass is held at a write of a grant until the change of the
 * rule, its own pass included, is done.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DeclaredSharingRule } from './declared-sharing-rules.js';
import { againOnLockConflict, LOCK_CONFLICT_TRIES } from './lock-conflict-retry.js';
import { ruleRegrantQueue } from './rule-hooks.js';
import { RulePassProgress } from './rule-pass-progress.js';
import { UnitRowUpkeep } from './unit-row-upgrade.js';
import { startPlugin, type StartedPlugin } from './__tests__/plugin-start.testkit.js';
import { DEAL, IN_ORG, ORG, POSITION, SYSTEM } from './__tests__/rule-pass.testkit.js';
import {
  bootUnitDatabase, DATABASES, DECLARED, declaredRule, UNIT, type UnitDatabase, type UnitDatabaseOptions, type UnitServer,
} from './__tests__/unit-rule-pass.testkit.js';

const TEAM = 'team_desk';
const HOLDER = 'u_holder';
/** Of the unit, and given the position or the team while the test runs. */
const LATE = `${UNIT}_u0`;
const RECIPIENTS = {
  position: { recipientType: 'position', recipientId: POSITION },
  team: { recipientType: 'team', recipientId: TEAM },
  unit: { recipientType: 'business_unit', recipientId: UNIT },
} as const;
type Kind = keyof typeof RECIPIENTS;

for (const database of DATABASES) {
  describe.skipIf(!database.url)(`a rule changed while a pass of it runs · ${database.id}`, { timeout: 60_000 }, () => {
    let t: UnitDatabase;
    let started: StartedPlugin[] = [];
    let records: string[] = [];
    afterEach(async () => {
      vi.restoreAllMocks();
      for (const each of started) await each.plugin.destroy();
      started = [];
      await ruleRegrantQueue.whenIdle();
      await t?.close();
    });

    const boot = async (options: UnitDatabaseOptions = {}) => {
      t = await bootUnitDatabase(database, { recordHooks: true, ...options });
      await t.unit(1);
      await hold('position', HOLDER);
      await hold('team', HOLDER);
      records = await t.deals(5);
    };
    const membership = (kind: Kind, user: string) => (kind === 'team'
      ? { object: 'sys_team_member', row: { id: `tm_${user}`, user_id: user, team_id: TEAM, organization_id: ORG } }
      : { object: 'sys_user_position', row: { id: `up_${user}`, user_id: user, position: POSITION, organization_id: ORG } });
    const hold = (kind: Kind, user: string) => {
      const { object, row } = membership(kind, user);
      return t.create(object, row);
    };
    const start = async (server: UnitServer) => {
      const plugin = await startPlugin(server);
      started.push(plugin);
      return plugin;
    };
    const rulesOf = ({ plugin }: StartedPlugin) => (plugin as any).ruleService;
    const save = (plugin: StartedPlugin, kind: Kind, stage = 'open') => rulesOf(plugin).defineRule({
      name: 'open_deals', label: 'Open deals', object: DEAL, criteria: { stage }, accessLevel: 'read', ...RECIPIENTS[kind],
    }, IN_ORG);
    /** Every pass that a write of a rule or of a membership asked for has ended. */
    const settled = async () => {
      for (const { plugin } of started) await (plugin as any).ruleRebindChain;
      await ruleRegrantQueue.whenIdle();
    };
    const recipients = async (rule: string) =>
      (await t.rowsOf(rule)).map((row) => `${row.record_id} ${row.recipient_type} ${row.recipient_id}`).sort();
    const eachRecord = (...given: string[]) => records.flatMap((id) => given.map((to) => `${id} ${to}`)).sort();
    const owed = async (rule: string) => Boolean((await t.read('sys_sharing_rule_pass', { rule }))[0]?.owed);

    describe.each([['the same server', 1], ['another server', 2]] as const)('through %s', (_where, servers) => {
      it.each([
        ['position', 'whole'], ['team', 'whole'], ['position', 'one user'], ['team', 'one user'],
      ] as const)('from a %s to a unit, under a pass for %s: the unit’s rows only', async (from, pass) => {
        await boot();
        const one = await start(t.one);
        const other = servers === 1 ? one : await start(await t.boot());
        const { id } = await save(one, from);
        await settled();
        expect(await recipients(id)).toEqual(eachRecord(`user ${HOLDER}`));
        if (pass === 'whole') for (const row of await t.rowsOf(id)) await t.one.driver.delete('sys_record_share', row.id as never);

        let changed = false;
        t.one.atFirstGrant(async () => {
          await save(other, 'unit');
          await settled();
          expect(await recipients(id)).toEqual(eachRecord(`business_unit ${UNIT}`));
          changed = true;
        });
        if (pass === 'whole') await rulesOf(one).evaluateRule(id, SYSTEM);
        else {
          const { object, row } = membership(from, LATE);
          await t.one.ql.insert(object, row as never, { context: SYSTEM } as never);
        }
        await settled();

        expect(changed).toBe(true);
        expect(await recipients(id)).toEqual(eachRecord(`business_unit ${UNIT}`));
        expect(await owed(id)).toBe(false);
        expect(started.flatMap((plugin) => plugin.said('error'))).toEqual([]);
      });
    });

    /** Run `step` once, before the first server next reads grants. */
    const atGrantRead = (step: () => Promise<void>) => {
      const find = t.one.ql.find.bind(t.one.ql);
      let taken = false;
      vi.spyOn(t.one.ql, 'find').mockImplementation((async (object: string, ...rest: never[]) => {
        if (object === 'sys_record_share' && !taken) {
          taken = true;
          await step();
        }
        return (find as any)(object, ...rest);
      }) as never);
    };

    it.each([
      ['a whole pass', 'nobody holds the position'], ['a pass for one record', 'nobody holds the position'], ['a whole pass', 'the rule was switched off'],
    ] as const)('under %s, begun when %s: the unit’s rows stay', async (pass, before) => {
      await boot();
      await t.one.driver.delete('sys_user_position', `up_${HOLDER}` as never);
      const one = await start(t.one);
      const other = await start(await t.boot());
      const { id } = await save(one, 'position');
      if (before === 'the rule was switched off') await t.one.ql.update('sys_sharing_rule', { id, active: false }, { context: SYSTEM } as never);
      await settled();
      let changed = false;
      atGrantRead(async () => {
        await save(other, 'unit');
        await settled();
        expect(await recipients(id)).toEqual(eachRecord(`business_unit ${UNIT}`));
        changed = true;
      });
      if (pass === 'a whole pass') await rulesOf(one).evaluateRule(id, SYSTEM);
      else await rulesOf(one).evaluateAllForRecord(DEAL, records[0], SYSTEM);

      expect(changed).toBe(true);
      expect(await recipients(id)).toEqual(eachRecord(`business_unit ${UNIT}`));
    });

    it('a whole pass of a rule for a position takes a row that still names a unit', async () => {
      await boot();
      const one = await start(t.one);
      const { id } = await save(one, 'unit');
      await settled();
      const left = (await t.rowsOf(id))[0]!;
      await save(one, 'position');
      await settled();
      await t.create('sys_record_share', left);
      await rulesOf(one).evaluateRule(id, SYSTEM);
      expect(await recipients(id)).toEqual(eachRecord(`user ${HOLDER}`));
    });

    it.skipIf(database.id === 'sqlite').each([
      ['another position', { recipient_id: 'pos_next' }], ['the person themselves', { recipient_type: 'user', recipient_id: HOLDER }],
    ] as const)('a person who loses the position in a transaction, the rule shared with %s meanwhile: every row', async (_then, change) => {
      await boot();
      await t.create('sys_user_position', { id: 'up_next', user_id: HOLDER, position: 'pos_next', organization_id: ORG });
      const one = await start(t.one);
      const server = await t.boot();
      await start(server);
      const { id } = await save(one, 'position');
      await settled();
      const { sharing } = rulesOf(one);
      const revoke = sharing.revoke.bind(sharing);
      let changed = false;
      vi.spyOn(sharing, 'revoke').mockImplementation((async (...args: unknown[]) => {
        if (!changed) {
          changed = true;
          await (t.one.ql as any).runOutsideOpenUnits(() => server.ql.update('sys_sharing_rule', { id, ...change } as never, { context: SYSTEM } as never));
        }
        return revoke(...args);
      }) as never);
      await t.one.ql.transaction(
        () => t.one.ql.delete('sys_user_position', { where: { id: `up_${HOLDER}` }, context: SYSTEM } as never), SYSTEM as never,
      );
      await settled();

      expect(changed).toBe(true);
      expect(await recipients(id)).toEqual(eachRecord(`user ${HOLDER}`));
    });

    describe.each([
      ['given to a position nobody holds', { recipient_id: 'pos_nobody' }], ['switched off', { active: false }], ['narrowed to other records', { criteria_json: '{"stage":"never"}' }],
    ] as const)('a pass that only withdraws, the rule having been %s', (_what, before) => {
      it.each([
        ['a whole pass', 'a unit'], ['a whole pass', 'another position'],
        ['a pass for one user', 'a unit'], ['a pass for one user', 'another position'],
        ['a pass for one record', 'a unit'], ['a pass for one record', 'another position'],
        // SQLite has one writer at a time, so nobody changes the rule while a transaction is open there.
        ...(database.id === 'sqlite' ? [] : [['the write of one record in a transaction', 'another position']] as const),
      ] as const)('under %s, then shared with %s: every row of the recipient it has now', async (pass, then) => {
        await boot();
        await t.create('sys_user_position', { id: 'up_next', user_id: HOLDER, position: 'pos_next', organization_id: ORG });
        const one = await start(t.one);
        const server = await t.boot();
        await start(server);
        const { id } = await save(one, 'position');
        await settled();
        // Stored with no pass after it, so the withdrawal is the running pass's.
        await t.one.driver.update('sys_sharing_rule', id, before as never);
        const { sharing } = rulesOf(one);
        const revoke = sharing.revoke.bind(sharing);
        let changed = false;
        vi.spyOn(sharing, 'revoke').mockImplementation((async (...args: unknown[]) => {
          if (!changed) {
            changed = true;
            await (t.one.ql as any).runOutsideOpenUnits(() => t.sent(() => server.ql.update('sys_sharing_rule', {
              id, active: true, criteria_json: '{"stage":"open"}',
              ...(then === 'a unit' ? { recipient_type: 'business_unit', recipient_id: UNIT } : { recipient_type: 'position', recipient_id: 'pos_next' }),
            } as never, { context: SYSTEM } as never)));
          }
          return revoke(...args);
        }) as never);
        if (pass === 'a whole pass') await rulesOf(one).evaluateRule(id, SYSTEM);
        else if (pass === 'a pass for one record') for (const record of records) await rulesOf(one).evaluateAllForRecord(DEAL, record, SYSTEM);
        else if (pass === 'the write of one record in a transaction') {
          for (const record of records) {
            await t.one.ql.transaction(() => t.one.ql.update(DEAL, { id: record, stage: 'open' } as never, { context: SYSTEM } as never), SYSTEM as never);
          }
        } else await rulesOf(one).reconcileRuleForUser(await rulesOf(one).getRule(id, SYSTEM), HOLDER);
        await settled();

        expect(changed).toBe(true);
        expect(await recipients(id)).toEqual(eachRecord(then === 'a unit' ? `business_unit ${UNIT}` : `user ${HOLDER}`));
      });
    });

    it.each([
      ['one user', 'once', 1], ['one user', 'each time', Infinity], ['one record', 'once', 1], ['one record', 'each time', Infinity],
    ] as const)('a pass for %s whose withdrawal is refused %s: the unit’s rows only, or the rule is owed a whole pass', async (pass, _times, times) => {
      await boot();
      const one = await start(t.one);
      const other = await start(await t.boot());
      const { id } = await save(one, 'position');
      await settled();
      if (pass === 'one record') for (const row of await t.rowsOf(id)) await t.one.driver.delete('sys_record_share', row.id as never);
      let refused = 0;
      const refuse = () => {
        const { sharing } = rulesOf(one);
        const revoke = sharing.revoke.bind(sharing);
        return vi.spyOn(sharing, 'revoke').mockImplementation((async (...args: unknown[]) => {
          if (refused >= times) return revoke(...args);
          refused += 1;
          throw Object.assign(new Error('refused in this test'), { code: 'LOCK_CONFLICT' });
        }) as never);
      };
      let refusing: ReturnType<typeof refuse> | undefined;
      t.one.atFirstGrant(async () => {
        await save(other, 'unit');
        await settled();
        refusing = refuse();
      });
      if (pass === 'one record') await rulesOf(one).evaluateAllForRecord(DEAL, records[0], SYSTEM);
      else {
        const { object, row } = membership('position', LATE);
        await t.one.ql.insert(object, row as never, { context: SYSTEM } as never);
      }
      await settled();

      expect(refused).toBe(times === 1 ? 1 : LOCK_CONFLICT_TRIES);
      expect(await owed(id)).toBe(times !== 1);
      if (times !== 1) {
        refusing!.mockRestore();
        await new UnitRowUpkeep({ engine: t.one.ql as never, rules: rulesOf(one), passes: new RulePassProgress(t.one.ql as never) }).run();
      }
      expect(await recipients(id)).toEqual(eachRecord(`business_unit ${UNIT}`));
    });

    it.each(['one user', 'one record'] as const)('a pass for %s that cannot read the rule again once it is for a unit: the rule is owed a whole pass', async (pass) => {
      await boot();
      const one = await start(t.one);
      const other = await start(await t.boot());
      const { id } = await save(one, 'position');
      await settled();
      for (const row of await t.rowsOf(id)) await t.one.driver.delete('sys_record_share', row.id as never);
      const rules = rulesOf(one);
      const read = rules.ruleNow.bind(rules);
      let reads = 0;
      const reading = vi.spyOn(rules, 'ruleNow').mockImplementation((async (...args: unknown[]) => {
        reads += 1;
        // The second run still reads a rule for people, and has a grant of its own to write.
        if (reads === 1 && pass === 'one user') records = [...records, ...await t.deals(1, 'open', { prefix: 'n' })];
        if (reads === 1 && pass === 'one record') await hold('position', 'u_second');
        if (reads !== 2) return read(...args);
        await save(other, 'unit');
        await settled();
        throw new Error('unreadable in this test');
      }) as never);
      if (pass === 'one record') await rules.evaluateAllForRecord(DEAL, records[0], SYSTEM);
      else await expect(rules.reconcileRuleForUser(await rules.getRule(id, SYSTEM), HOLDER)).rejects.toThrow('unreadable in this test');

      expect(reads).toBe(2);
      expect(await owed(id)).toBe(true);
      reading.mockRestore();
      await new UnitRowUpkeep({ engine: t.one.ql as never, rules, passes: new RulePassProgress(t.one.ql as never) }).run();
      expect(await recipients(id)).toEqual(eachRecord(`business_unit ${UNIT}`));
      expect(await owed(id)).toBe(false);
    });

    it('from a unit to a position, under a whole pass: the people’s rows only', async () => {
      await boot();
      const one = await start(t.one);
      const other = await start(await t.boot());
      const { id } = await save(one, 'unit');
      await settled();
      for (const row of await t.rowsOf(id)) await t.one.driver.delete('sys_record_share', row.id as never);

      let changed = false;
      t.one.atRuleLock(async () => {
        await t.sent(() => save(other, 'position'));
        await settled();
        changed = true;
      });
      await rulesOf(one).evaluateRule(id, SYSTEM);
      await settled();

      expect(changed).toBe(true);
      expect(await recipients(id)).toEqual(eachRecord(`user ${HOLDER}`));
      expect(await owed(id)).toBe(false);
    });

    it.each([[[ORG]], [[ORG, 'org_b']]])('a declared rule served in %j: the unit’s rows only, in each', async (organizations) => {
      const declared: DeclaredSharingRule[] = [declaredRule({ recipientType: 'position', recipientId: POSITION })];
      await boot({ declared, organizations });
      if (organizations.length > 1) records = [...records, ...await t.deals(2, 'open', { prefix: 'e', organization: 'org_b' })];
      let changed = false;
      t.one.atFirstGrant(async () => {
        declared.splice(0, 1, declaredRule());
        await t.evaluate(t.one, DECLARED);
        changed = true;
      });
      await t.evaluate(t.one, DECLARED);

      expect(changed).toBe(true);
      expect(await recipients(DECLARED)).toEqual(eachRecord(`business_unit ${UNIT}`));
      expect(await owed(DECLARED)).toBe(false);
    });

    it('a declared rule evaluated by an administrator of one organization: only its rows are counted', async () => {
      const declared: DeclaredSharingRule[] = [declaredRule({ recipientType: 'position', recipientId: POSITION })];
      await boot({ declared, organizations: [ORG, 'org_b'] });
      const others = await t.deals(2, 'open', { prefix: 'e', organization: 'org_b' });
      let changed = false;
      t.one.atFirstGrant(async () => {
        declared.splice(0, 1, declaredRule());
        await t.evaluate(t.one, DECLARED);
        // The unit's rows of both go, so what the running pass writes is seen in its count and in the table.
        for (const row of await t.rowsOf(DECLARED)) await t.one.driver.delete('sys_record_share', row.id as never);
        changed = true;
      });
      const answer = await t.one.rules.evaluateRule(DECLARED, IN_ORG);

      expect(changed).toBe(true);
      expect(answer).toMatchObject({ matchedRecords: records.length, grantsCreated: records.length });
      expect(await recipients(DECLARED)).toEqual(eachRecord(`business_unit ${UNIT}`));
      records = [...records, ...others];
      await t.evaluate(t.one, DECLARED);
      expect(await recipients(DECLARED)).toEqual(eachRecord(`business_unit ${UNIT}`));
    });

    it('a declared rule changed from a unit to a position: the people’s rows only', async () => {
      const declared: DeclaredSharingRule[] = [declaredRule()];
      await boot({ declared });
      const other = await t.boot();
      let changed = false;
      t.one.atRuleLock(async () => {
        declared.splice(0, 1, declaredRule({ recipientType: 'position', recipientId: POSITION }));
        await t.sent(() => t.evaluate(other, DECLARED));
        changed = true;
      });
      await t.evaluate(t.one, DECLARED);

      expect(changed).toBe(true);
      expect(await recipients(DECLARED)).toEqual(eachRecord(`user ${HOLDER}`));
    });

    describe.each(['position', 'unit'] as const)('the pass after a change to a %s, refused by the database', (kind) => {
      const refusal = (code: string) => Object.assign(new Error('refused in this test'), { code });
      /** The change of the rule, with its first `times` passes failing with `error` as they read the records. */
      const change = async (times: number, error: Error) => {
        await boot();
        const plugin = await start(t.one);
        const { id } = await save(plugin, kind === 'unit' ? 'position' : 'unit');
        await settled();
        const evaluate = vi.spyOn(rulesOf(plugin), 'evaluateRule');
        const find = t.one.ql.find.bind(t.one.ql);
        vi.spyOn(t.one.ql, 'find').mockImplementation((async (object: string, ...rest: never[]) => {
          if (object === DEAL && evaluate.mock.calls.length > 0 && evaluate.mock.calls.length <= times) throw error;
          return (find as any)(object, ...rest);
        }) as never);
        await save(plugin, kind);
        await settled();
        return { id, plugin, tries: evaluate.mock.calls.length };
      };
      const wanted = () => eachRecord(kind === 'unit' ? `business_unit ${UNIT}` : `user ${HOLDER}`);

      it('for another transaction: sent again, and it gives what the rule gives now', async () => {
        const { id, plugin, tries } = await change(LOCK_CONFLICT_TRIES - 1, refusal('LOCK_CONFLICT'));
        expect(tries).toBe(LOCK_CONFLICT_TRIES);
        expect(await recipients(id)).toEqual(wanted());
        expect(await owed(id)).toBe(false);
        expect(plugin.said('error')).toEqual([]);
      });

      it('for another transaction every time: reported, and the rule stays owed a whole pass', async () => {
        const { id, plugin, tries } = await change(Infinity, refusal('LOCK_CONFLICT'));
        expect(tries).toBe(LOCK_CONFLICT_TRIES);
        expect(await owed(id)).toBe(true);
        expect(plugin.said('error')).toEqual([expect.stringContaining('reconciling its grants failed')]);
      });

      it.each([
        ['for anything else', refusal('DATABASE_ERROR')],
        ['after a wait for a lock that timed out', Object.assign(refusal('LOCK_CONFLICT'), { cause: refusal('ER_LOCK_WAIT_TIMEOUT') })],
      ])('%s: not sent again', async (_why, error) => {
        const { id, plugin, tries } = await change(Infinity, error);
        expect(tries).toBe(1);
        expect(await owed(id)).toBe(true);
        expect(plugin.said('error')).toEqual([expect.stringContaining('reconciling its grants failed')]);
      });
    });

    it.each([
      ['ER_LOCK_DEADLOCK', LOCK_CONFLICT_TRIES], ['40P01', LOCK_CONFLICT_TRIES], ['40001', LOCK_CONFLICT_TRIES],
      ['ER_LOCK_WAIT_TIMEOUT', 1], ['55P03', 1], ['57014', 1], ['SQLITE_BUSY', 1],
    ])('a refusal caused by %s is sent %i time(s) in all', async (code, times) => {
      await boot();
      const body = vi.fn(async () => { throw Object.assign(new Error('refused in this test'), { code: 'LOCK_CONFLICT', cause: { code } }); });
      await expect(againOnLockConflict(t.one.ql, body)).rejects.toThrow('refused in this test');
      expect(body).toHaveBeenCalledTimes(times);
    });

    it('nothing is sent again inside an open transaction', async () => {
      await boot();
      const body = vi.fn(async () => { throw Object.assign(new Error('refused in this test'), { code: 'LOCK_CONFLICT' }); });
      await expect(t.one.ql.transaction(() => againOnLockConflict(t.one.ql, body), SYSTEM as never)).rejects.toThrow('refused in this test');
      expect(body).toHaveBeenCalledTimes(1);
    });
  });
}
