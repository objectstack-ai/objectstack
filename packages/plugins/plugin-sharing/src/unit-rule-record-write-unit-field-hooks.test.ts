// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D1, D2, D4, D5] Which saves the hooks of `record-unit-hooks.ts` hear, however the
 * unit came into the update, and which rules are served: through the real engine, over one
 * real database.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindHooksToEngine } from '@objectstack/objectql';
import { SysRecycleBin } from '@objectstack/platform-objects/system';
import { bootRecordUnits, CASE, EAST, SOUTH, type RecordUnitDatabase } from './__tests__/record-unit.testkit.js';
import { DEAL, IN_ORG, ORG, POSITION, SYSTEM } from './__tests__/rule-pass.testkit.js';
import { bootUnitDatabase, DATABASES, DECLARED, declaredRule, RULE, type UnitDatabase, type UnitDatabaseOptions } from './__tests__/unit-rule-pass.testkit.js';
import { RECORD_UNIT_HOOK_PACKAGE } from './record-unit-hooks.js';

const QUIET = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
const CODED = 'record_unit_coded';
/** What an application's own code does to an update before it is written. */
const moves = async (ctx: any) => { if (ctx.input.data.stage === 'moved') ctx.input.data.unit_id = SOUTH; };

for (const database of DATABASES) {
  describe.skipIf(!database.url)(`[ADR-0172] the saves that count and the rules that are served · ${database.id}`, { timeout: 60_000 }, () => {
    let t: RecordUnitDatabase;
    const boot = async (options: UnitDatabaseOptions = {}) => {
      t = await bootRecordUnits(database, options);
      await t.unitFieldRule({ criteria_json: '{"owner_id":"u_owner"}' });
      await t.by.insert({ id: 'd1', unit_id: EAST });
      expect(await t.shared()).toEqual([`d1 ${EAST}`]);
    };
    afterEach(async () => { await t?.close(); });

    const inTransaction = (body: () => Promise<unknown>) => t.one.ql.transaction(body, SYSTEM as never);
    const WAYS: Array<[string, (body: () => Promise<unknown>) => Promise<unknown>]> = [
      ['with no transaction open', (body) => body()], ['in a caller’s transaction', (body) => inTransaction(body)],
    ];

    describe('a unit that the data of the update did not name', () => {
      it.each(WAYS)('a hook declared in metadata sets it: the row has moved when the update returns, %s', async (_way, run) => {
        await boot();
        bindHooksToEngine(t.one.ql, [{ name: 'moves', object: DEAL, events: ['beforeUpdate'], handler: moves }] as never, { packageId: 'app', logger: QUIET } as never);
        await run(() => t.by.update('d1', { stage: 'moved' }));
        expect(await t.shared()).toEqual([`d1 ${SOUTH}`]);
      });

      it.each(WAYS.flatMap(([way, run]) => (['a hook in code', 'a middleware'] as const).map((who) => [who, way, run] as const)))(
        '%s sets it: refused with nothing written, and served once a hook asks for every update, %s', async (who, _way, run) => {
          await boot();
          if (who === 'a hook in code') t.one.ql.registerHook('beforeUpdate', moves, { object: DEAL, packageId: 'app' });
          else {
            t.one.ql.registerMiddleware((async (op: any, next: () => Promise<void>) => {
              if (op.operation === 'update') op.data = { ...op.data, unit_id: SOUTH };
              await next();
            }) as never, { object: DEAL });
          }
          await run(async () => {
            await expect(t.by.update('d1', { stage: 'moved' })).rejects.toMatchObject({
              code: 'ERR_TRANSACTION_UNSUPPORTED', message: expect.stringContaining('unit_id'),
            });
          });
          expect(await t.record('d1')).toMatchObject({ stage: 'open', unit_id: EAST });
          expect(await t.shared()).toEqual([`d1 ${EAST}`]);
          t.one.ql.registerHook('beforeUpdate', async () => {}, { object: DEAL, packageId: 'app', requireTransaction: 'savepoint' });
          await run(() => t.by.update('d1', { stage: 'moved' }));
          expect(await t.shared()).toEqual([`d1 ${SOUTH}`]);
        },
      );

      it('is computed on every save: every update of that object moves its row in one transaction', async () => {
        await boot();
        const driver = t.one.driver as any;
        t.one.ql.registerObject({
          name: CODED, label: 'Coded', sharingModel: 'private',
          fields: {
            code: { type: 'text', label: 'Code' }, owner_id: { type: 'text', label: 'Owner' }, organization_id: { type: 'text', label: 'Organization' },
            unit_id: { type: 'lookup', reference: 'sys_business_unit', label: 'Unit', expression: { dialect: 'cel', source: "'bu_' + record.code" } },
          },
        } as never);
        await t.one.ql.syncObjectSchema(CODED);
        t.one.modules.bindRecordUnitHooks(t.one.ql as never, t.one.rules);
        await t.unitFieldRule({ id: 'srule_coded', name: 'coded', object_name: CODED, criteria_json: '{"owner_id":"u_owner"}' });
        await t.one.ql.insert(CODED, { id: 'c1', code: 'east', owner_id: 'u_owner', organization_id: ORG } as never, { context: IN_ORG } as never);
        expect(await t.shared('srule_coded')).toEqual([`c1 ${EAST}`]);
        const begun = vi.spyOn(driver, 'beginTransaction');
        await t.one.ql.update(CODED, { id: 'c1', code: 'south' }, { context: SYSTEM } as never);
        expect(begun).toHaveBeenCalledTimes(1);
        expect(await t.shared('srule_coded')).toEqual([`c1 ${SOUTH}`]);
      });
    });

    it.runIf(database.id !== 'sqlite')('an update in a transaction beside the open one moves the row there, whatever it carries', async () => {
      await boot();
      const driver = t.one.driver as any;
      await inTransaction(async () => {
        const transaction = await driver.beginTransaction({ isolationLevel: 'read_committed' });
        const context = { ...(SYSTEM as object), transaction } as never;
        await t.one.ql.update(DEAL, { id: 'd1', unit_id: SOUTH }, { context } as never);
        await t.one.ql.update(DEAL, { id: 'd1', stage: 'closed' }, { context } as never);
        expect(await t.shared()).toEqual([`d1 ${EAST}`]);
        await driver.commit(transaction);
        expect(await t.shared()).toEqual([`d1 ${SOUTH}`]);
      });
      expect(await t.shared()).toEqual([`d1 ${SOUTH}`]);
    });

    it('a refused update leaves nothing for the commit of its caller', async () => {
      await boot();
      const ran: string[] = [];
      bindHooksToEngine(t.one.ql, [{
        name: 'tells', object: DEAL, events: ['afterUpdate'], async: true, handler: async (ctx: any) => { ran.push(String(ctx.input.id)); },
      }] as never, { packageId: 'app', logger: QUIET } as never);
      await t.by.insert({ id: 'd2', unit_id: EAST });
      t.one.ql.registerHook('afterUpdate', async (ctx: any) => { if (ctx.input.data.stage === 'bad') throw new Error('refused by a hook'); }, { object: DEAL, packageId: 'app', priority: 900 });
      await inTransaction(async () => {
        await expect(t.by.update('d1', { unit_id: SOUTH, stage: 'bad' })).rejects.toThrow('refused by a hook');
        await t.by.update('d2', { unit_id: SOUTH });
      });
      await vi.waitFor(() => { expect(ran).toContain('d2'); });
      expect(ran).toEqual(['d2']);
      expect(await t.shared()).toEqual([`d1 ${EAST}`, `d2 ${SOUTH}`]);
    });

    it('a rule stored through another server is followed by a save here, which never heard of it', async () => {
      t = await bootRecordUnits(database);
      await t.deals(1, 'open', { unit: EAST });
      await t.other.ql.insert('sys_sharing_rule', {
        id: RULE, organization_id: ORG, name: 'open_deals', label: 'Open deals', object_name: DEAL, criteria_json: '{"stage":"open"}', recipient_type: 'field',
        recipient_id: 'unit_id', recipient_expand_as: 'business_unit', access_level: 'read', active: true, managed_by: 'admin', customized: false,
      } as never, { context: IN_ORG } as never);
      await t.by.update('d00000', { unit_id: SOUTH });
      expect(await t.shared()).toEqual([`d00000 ${SOUTH}`]);
    });

    it('a record restored from the recycle bin has its row when the restore returns', async () => {
      await boot();
      t.one.ql.registerObject(SysRecycleBin as never);
      await t.one.ql.syncObjectSchema(SysRecycleBin.name);
      t.one.modules.bindRuleRestoreRecompute(t.one.ql as never, t.one.rules, QUIET);
      await t.one.ql.delete(DEAL, { where: { id: 'd1' }, context: SYSTEM } as never);
      const [entry] = await t.read('sys_recycle_bin', { record_id: 'd1' });
      expect(await t.read(DEAL)).toEqual([]);
      // Nothing here removes the grants with the record, as `record-share-cascade.ts` does in the product.
      for (const row of await t.rowsOf()) await t.one.driver.delete('sys_record_share', row.id);
      await t.one.ql.restore(entry!.id, { context: SYSTEM } as never);
      expect(await t.shared()).toEqual([`d1 ${EAST}`]);
    });

    it('the hooks are bound on the objects a rule may name, and on none of the platform', async () => {
      t = await bootRecordUnits(database);
      expect(t.one.modules.bindRecordUnitHooks(t.one.ql as never, t.one.rules)).toEqual([DEAL, CASE]);
      expect(t.one.ql.unregisterHooksByPackage(RECORD_UNIT_HOOK_PACKAGE)).toBe(6);
      // The unit tree itself has a lookup to a unit, and is the platform's.
      expect(t.one.modules.followsRecordUnits(t.one.ql, 'sys_business_unit')).toBe(false);
    });

    describe('which rules are served', () => {
      it.each([
        ['a field the object does not have', { recipient_id: 'no_such_unit' }], ['a field that holds no unit', { recipient_id: 'owner_id' }],
        ['an object of the platform', { object_name: 'sys_business_unit', recipient_id: 'parent_business_unit_id' }],
      ])('%s is refused, and the rule gives nothing', async (_what, extra) => {
        t = await bootRecordUnits(database);
        const rule = { object_name: DEAL, recipient_type: 'field', recipient_id: 'unit_id', recipient_expand_as: 'business_unit' };
        expect(t.one.rules.unitRuleRefusal(rule as never)).toBeNull();
        expect(t.one.rules.unitRuleRefusal({ ...rule, ...extra } as never)).toEqual(expect.any(String));
      });

      it('a database that cannot order a save and a rule write serves none, and binds no hook', async () => {
        t = await bootRecordUnits(database);
        (t.one.driver as any).objectLockFor = () => undefined;
        expect(t.one.rules.unitRuleRefusal({ object_name: DEAL, recipient_type: 'field', recipient_id: 'unit_id', recipient_expand_as: 'business_unit' } as never))
          .toMatch(/cannot keep a save of a record and a change of the rule in order/);
        expect(t.one.modules.bindRecordUnitHooks(t.one.ql as never, t.one.rules)).toEqual([]);
      });

      it('a rule whose reach is no word this server knows shares with nobody, loses the rows it had, and says so', async () => {
        await boot({ recordHooks: true });
        await t.one.driver.update('sys_sharing_rule', RULE, { recipient_expand_as: 'unit_and_its_parent' } as never);
        await t.evaluate();
        expect(await t.rowsOf()).toEqual([]);
        await t.by.insert({ id: 'd2', unit_id: EAST });
        await t.by.update('d2', { unit_id: SOUTH });
        expect(await t.rowsOf()).toEqual([]);
        expect(t.one.log.filter(({ message }) => message.includes("a reach this server does not know ('unit_and_its_parent')"))).toHaveLength(1);
      });

      it('a declared rule whose reach is unknown shares with nobody either', async () => {
        t = await bootRecordUnits(database, {
          recordHooks: true, declared: [declaredRule({ recipientType: 'field', recipientId: 'unit_id', expandAs: 'unit_and_its_parent' } as never)],
        });
        await t.by.insert({ id: 'd1', unit_id: EAST });
        await t.evaluate(t.one, DECLARED);
        expect(await t.rowsOf(DECLARED)).toEqual([]);
      });

      it('a row that shares within the record\'s company as well: one that names a field is served by its unit, one that names a position by nothing', async () => {
        const both = { recipient_expand_as: 'business_unit', within_record_company: true };
        t = await bootRecordUnits(database, { recordHooks: true });
        await t.create('sys_user_position', { id: 'p_anna', user_id: 'anna', position: POSITION, organization_id: ORG });
        await t.unitFieldRule(both);
        await t.rule({ id: 'srule_both', name: 'both', recipient_type: 'position', recipient_id: POSITION, ...both });
        await t.by.insert({ id: 'd1', unit_id: EAST });
        const rows = async () => (await t.read('sys_record_share', { source: 'rule' })).map((row) => [row.source_id, row.recipient_type, row.recipient_id]);
        expect(await rows(), 'the save').toEqual([[RULE, 'business_unit', EAST]]);
        await t.evaluate();
        await t.evaluate(t.one, 'srule_both');
        expect(await rows(), 'the whole pass').toEqual([[RULE, 'business_unit', EAST]]);
        expect(t.one.log.filter(({ message }) => message.includes("'both'")).map(({ message }) => message)).toEqual([
          expect.stringMatching(/has a reach \('business_unit'\) on a recipient of type 'position', which takes none, so it shares with nobody .*Remove the reach/),
        ]);
      });
    });
  });

  describe.skipIf(!database.url)(`[ADR-0172 D1] a server that does not serve such a rule · ${database.id}`, { timeout: 60_000 }, () => {
    let t: UnitDatabase;
    afterEach(async () => { await t?.close(); });

    it.each([['unit rows', true], ['person rows', false]])('where it stores %s: nobody gets a row, and the unit is not taken for a user', async (_what, unitRows) => {
      t = await bootUnitDatabase(database, { unitRows, recordHooks: true });
      await t.unit(2, EAST);
      await t.unitFieldRule();
      const write = { context: IN_ORG } as never;
      await t.one.ql.insert(DEAL, { id: 'd1', stage: 'open', owner_id: 'u_owner', organization_id: ORG, unit_id: EAST } as never, write);
      await t.one.ql.update(DEAL, { id: 'd1', stage: 'open', unit_id: EAST }, { context: SYSTEM } as never);
      await t.evaluate();
      expect(await t.rowsOf()).toEqual([]);
      expect(t.one.log.filter(({ message }) => message.includes('which this server does not serve'))).toHaveLength(1);
    });
  });
}
