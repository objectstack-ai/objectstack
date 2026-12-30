// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A sharing rule stops with the package that declares it, also when the database refuses the
 * withdrawal of its grants because of another transaction: it is sent again before the
 * answer (`declared-source-follow.ts`), and so is the withdrawal a pass makes itself.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCK_CONFLICT_TRIES } from './lock-conflict-retry.js';
import { ruleRegrantQueue } from './rule-hooks.js';
import { startPlugin, type StartedPlugin } from './__tests__/plugin-start.testkit.js';
import { DEAL, ORG, POSITION, SYSTEM } from './__tests__/rule-pass.testkit.js';
import { bootUnitDatabase, DATABASES, UNIT, type UnitDatabase } from './__tests__/unit-rule-pass.testkit.js';

const PACKAGE = 'com.example.app';
const RULE = 'shipped';
const HOLDER = 'u_holder';
const ORGANIZATIONS = {
  name: 'sys_organization', label: 'Organization', isSystem: true, systemFields: { tenant: false }, fields: { name: { type: 'text', label: 'Name' } },
};

for (const database of DATABASES) {
  describe.skipIf(!database.url)(`the withdrawal of a rule's grants is refused · ${database.id}`, { timeout: 60_000 }, () => {
    let t: UnitDatabase;
    let plugin: StartedPlugin;
    beforeEach(async () => {
      t = await bootUnitDatabase(database, { unitRows: false, recordHooks: true });
      t.one.ql.registerObject(ORGANIZATIONS as never);
      await t.one.ql.syncObjectSchema(ORGANIZATIONS.name);
      await t.create(ORGANIZATIONS.name, { id: ORG, name: ORG });
      await t.unit(1);
      await t.create('sys_user_position', { id: 'up_1', user_id: HOLDER, position: POSITION, organization_id: ORG });
      for (const id of ['d1', 'd2']) await t.create(DEAL, { id, stage: 'open', owner_id: 'u_owner', organization_id: ORG, unit_id: UNIT });
      registry().installPackage({ id: PACKAGE, name: PACKAGE, version: '1.0.0', type: 'app' }, 'marketplace');
      declare("record.stage == 'open'");
      plugin = await startPlugin(t.one);
      await plugin.listening();
      expect(await reads()).toEqual(['d1', 'd2']);
    });
    afterEach(async () => {
      vi.restoreAllMocks();
      await plugin?.plugin.destroy();
      await ruleRegrantQueue.whenIdle();
      await t?.close();
    });

    const registry = () => t.one.ql.registry as any;
    const declare = (condition: string) => registry().registerItem('sharing_rule', {
      name: RULE, label: 'Shipped', type: 'criteria', object: DEAL, condition, accessLevel: 'read', active: true,
      sharedWith: { type: 'position', value: POSITION },
    }, 'name', PACKAGE);
    const reads = async () => {
      const context = { userId: HOLDER, tenantId: ORG, organizationId: ORG, positions: [], permissions: [] };
      return ((await t.one.ql.find(DEAL, { fields: ['id'] } as never, { context } as never)) as any[]).map((row) => row.id).sort();
    };
    const packageOff = async () => {
      registry().disablePackage(PACKAGE);
      await plugin.trigger('metadata:reloaded');
    };
    /** The next `times` calls of the rule service's `method` fail as the database refuses one because of another transaction. */
    const refuse = (method: 'withdrawDeclaredRule' | 'reconcileDeclaredRule', times: number) => {
      const spy = vi.spyOn((plugin.plugin as any).ruleService, method);
      for (let i = 0; i < times; i += 1) spy.mockRejectedValueOnce(Object.assign(new Error('refused'), { code: 'LOCK_CONFLICT' }));
      return spy;
    };

    it('its package goes off: the grants are gone at the answer', async () => {
      const sent = refuse('withdrawDeclaredRule', LOCK_CONFLICT_TRIES - 1);
      await packageOff();
      expect(sent).toHaveBeenCalledTimes(LOCK_CONFLICT_TRIES);
      expect(await reads()).toEqual([]);
      expect(plugin.said('error')).toEqual([]);
    });

    it('an upgrade narrows it: what it gives no longer is gone at the answer', async () => {
      refuse('reconcileDeclaredRule', LOCK_CONFLICT_TRIES - 1);
      declare("record.stage == 'closed'");
      await plugin.trigger('metadata:reloaded');
      expect(await reads()).toEqual([]);
      expect(plugin.said('error')).toEqual([]);
    });

    it('refused each time: it is reported, and withdrawn in the background', async () => {
      refuse('withdrawDeclaredRule', LOCK_CONFLICT_TRIES);
      await packageOff();
      expect(plugin.said('error')).toEqual([expect.stringContaining(`sharing rule '${RULE}' is no longer declared, and withdrawing its grants failed`)]);
      await vi.waitFor(async () => expect(await t.rowsOf(RULE)).toEqual([]), { timeout: 20_000, interval: 20 });
      expect(await reads()).toEqual([]);
    });

    it('a pass that writes while its package goes off, refused as it withdraws: its grants go, and nothing is reported', async () => {
      const rules = (plugin.plugin as any).ruleService;
      const { sharing } = rules;
      for (const row of await t.rowsOf(RULE)) await t.one.driver.delete('sys_record_share', row.id as never);
      // Off for the pass alone: no answer withdraws beside it, so what goes is what the pass withdrew.
      const revoke = sharing.revoke.bind(sharing);
      let refused = 0;
      vi.spyOn(sharing, 'revoke').mockImplementation(async (...args: unknown[]) => {
        if (refused < LOCK_CONFLICT_TRIES - 1) {
          refused += 1;
          throw Object.assign(new Error('refused'), { code: 'LOCK_CONFLICT' });
        }
        return revoke(...args);
      });
      const grant = sharing.grant.bind(sharing);
      vi.spyOn(sharing, 'grant').mockImplementation(async (...args: unknown[]) => {
        const granted = await grant(...args);
        registry().disablePackage(PACKAGE);
        return granted;
      });
      await rules.evaluateRule(RULE, SYSTEM);

      expect(refused).toBe(LOCK_CONFLICT_TRIES - 1);
      expect(await t.rowsOf(RULE)).toEqual([]);
      expect(plugin.said('error')).toEqual([]);
    });

    // The order is made, not waited for: both transactions are seen waiting before either may go on.
    it.runIf(database.id === 'mysql').each(['the start', 'an enable'])('by MySQL itself, for a transaction that removes one of the grants the pass of %s made: they are gone at the answer', async (pass) => {
      if (pass === 'an enable') {
        await packageOff();
        expect(await t.rowsOf(RULE)).toEqual([]);
        registry().enablePackage(PACKAGE);
        await plugin.trigger('metadata:reloaded');
        await ruleRegrantQueue.whenIdle();
        expect(await reads()).toEqual(['d1', 'd2']);
      }
      const driver = t.one.driver as any;
      const waiting = async () => Number((await driver.knex.raw(
        `SELECT COUNT(DISTINCT w.REQUESTING_ENGINE_TRANSACTION_ID) AS n FROM performance_schema.data_lock_waits w
           JOIN performance_schema.data_locks l ON l.ENGINE_LOCK_ID = w.REQUESTING_ENGINE_LOCK_ID WHERE l.OBJECT_SCHEMA = DATABASE()`,
      ))[0][0].n);
      const seenWaiting = (count: number) => vi.waitFor(async () => expect(await waiting()).toBe(count), { timeout: 10_000, interval: 5 });
      const [first] = (await t.rowsOf(RULE)).map((row) => String(row.id)).sort();
      const find = driver.find.bind(driver);
      const refusals: unknown[] = [];
      let other: Promise<unknown> | undefined;
      vi.spyOn(driver, 'find').mockImplementation(async (object: any, query: any, options: any) => {
        if (object !== 'sys_record_share' || options?.lockRows !== true || other) return find(object, query, options);
        const holder = await driver.knex.transaction();
        await holder.raw('SELECT id FROM sys_record_share WHERE id = ? FOR UPDATE', [first]);
        other = driver.delete('sys_record_share', first);
        await seenWaiting(1);
        const mine: Promise<unknown> = find(object, query, options);
        mine.catch((error: unknown) => { refusals.push(error); });
        await seenWaiting(2);
        await holder.commit();
        return mine;
      });

      await packageOff();
      expect(await reads()).toEqual([]);
      expect(await t.rowsOf(RULE)).toEqual([]);
      expect(refusals).toHaveLength(1);
      expect(plugin.said('error')).toEqual([]);
      await other;
    });
  });
}
