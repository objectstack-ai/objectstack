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

      it('for anything else: not sent again', async () => {
        const { id, plugin, tries } = await change(Infinity, refusal('DATABASE_ERROR'));
        expect(tries).toBe(1);
        expect(await owed(id)).toBe(true);
        expect(plugin.said('error')).toEqual([expect.stringContaining('reconciling its grants failed')]);
      });
    });

    it('nothing is sent again inside an open transaction', async () => {
      await boot();
      const body = vi.fn(async () => { throw Object.assign(new Error('refused in this test'), { code: 'LOCK_CONFLICT' }); });
      await expect(t.one.ql.transaction(() => againOnLockConflict(t.one.ql, body), SYSTEM as never)).rejects.toThrow('refused in this test');
      expect(body).toHaveBeenCalledTimes(1);
    });
  });
}
