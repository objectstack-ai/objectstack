// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D2] What the save of a record does to the rows of a rule that takes its
 * business unit from it, through the hooks a server binds, over one real database.
 * The order against the write of a rule is `unit-rule-pass-order-unit-field.test.ts`.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { bootRecordUnits, EAST, SOUTH, type RecordUnitDatabase } from './__tests__/record-unit.testkit.js';
import { DEAL, ORG, ORG_B, SYSTEM } from './__tests__/rule-pass.testkit.js';
import { DATABASES, DECLARED, declaredRule, RULE, type UnitDatabaseOptions } from './__tests__/unit-rule-pass.testkit.js';

for (const database of DATABASES) {
  describe.skipIf(!database.url)(`[ADR-0172 D2] a record and the unit it names · ${database.id}`, { timeout: 60_000 }, () => {
    let t: RecordUnitDatabase;
    const boot = async (options: UnitDatabaseOptions = {}) => { t = await bootRecordUnits(database, options); };
    afterEach(async () => { await t?.close(); });

    /** What the first server's database was asked for while `body` ran. */
    const asked = async (body: () => Promise<unknown>) => {
      const driver = t.one.driver as any;
      const seen = { transactions: 0, locks: 0 };
      const { beginTransaction, objectLockFor } = driver;
      driver.beginTransaction = (...args: unknown[]) => { seen.transactions += 1; return beginTransaction.apply(driver, args); };
      driver.objectLockFor = (object: string) => {
        const take = objectLockFor.call(driver, object);
        return take && ((request: unknown) => { seen.locks += 1; return take(request); });
      };
      try { await body(); } finally { delete driver.beginTransaction; delete driver.objectLockFor; }
      return seen;
    };

    it('an insert has its row when it returns, an update that moves the record leaves no row of the old unit, and one that clears the field leaves none', async () => {
      await boot();
      await t.unitFieldRule();
      await t.by.insert({ id: 'd1', unit_id: EAST });
      await t.by.insert({ id: 'd2' });
      expect(await t.shared()).toEqual([`d1 ${EAST}`]);
      expect((await t.rowsOf())[0]).toMatchObject({ recipient_type: 'business_unit', organization_id: ORG, access_level: 'read', source_id: RULE });
      await t.by.update('d1', { unit_id: SOUTH });
      await t.by.update('d2', { unit_id: EAST });
      expect(await t.shared()).toEqual([`d1 ${SOUTH}`, `d2 ${EAST}`]);
      await t.by.update('d1', { unit_id: null });
      expect(await t.shared()).toEqual([`d2 ${EAST}`]);
      expect(t.one.log).toEqual([]);
    });

    it('the width of the rule is the kind of its row', async () => {
      await boot();
      await t.unitFieldRule({ recipient_expand_as: 'unit_and_subordinates' });
      await t.by.insert({ id: 'd1', unit_id: EAST });
      expect((await t.rowsOf())[0]).toMatchObject({ recipient_type: 'unit_and_subordinates', recipient_id: EAST });
    });

    it('an update that leaves the field alone takes the row away, or brings it, with the rule’s condition', async () => {
      await boot();
      await t.unitFieldRule();
      const ids = await t.deals(3, 'open', { unit: EAST });
      for (const id of ids) await t.by.update(id, { owner_id: 'u_next' });
      expect(await t.shared()).toEqual(ids.map((id) => `${id} ${EAST}`));
      await t.by.update(ids[1]!, { stage: 'closed' });
      expect(await t.shared()).toEqual([ids[0], ids[2]].map((id) => `${id} ${EAST}`));
      await t.by.updateWhere({ stage: 'open' }, { stage: 'closed' });
      expect(await t.shared()).toEqual([]);
      await t.by.updateWhere({ stage: 'closed' }, { stage: 'open' });
      expect(await t.shared()).toEqual(ids.map((id) => `${id} ${EAST}`));
    });

    it('on an object without such a rule, only an update that carries the field asks for the lock, and no other save runs its hooks in a transaction', async () => {
      await boot();
      await t.rule({ recipient_id: EAST });
      await t.deals(2);
      expect(await asked(() => t.by.insert({ id: 'd1', unit_id: EAST }))).toEqual({ transactions: 0, locks: 0 });
      // The one is the engine's own: the record read again with its statement, committed before the after hooks ([#47837]).
      expect(await asked(() => t.by.update('d00000', { owner_id: 'u_next' }))).toEqual({ transactions: 1, locks: 0 });
      expect(await asked(() => t.by.update('d00000', { unit_id: SOUTH }))).toEqual({ transactions: 1, locks: 1 });
      expect(await asked(() => t.by.update('d00000', { organization_id: ORG }))).toEqual({ transactions: 1, locks: 1 });
      await t.unitFieldRule({ id: 'srule_off', name: 'off', active: false });
      expect((await asked(() => t.by.update('d00001', { owner_id: 'u_next' }))).locks).toBe(1);
    });

    it('a bulk update moves every record it wrote, past what is judged one by one and what one statement names', async () => {
      await boot();
      await t.unitFieldRule();
      const ids = await t.deals(1_200, 'open', { unit: EAST });
      await t.evaluate();
      expect(await t.shared()).toHaveLength(1_200);
      await t.by.updateWhere({ stage: 'open' }, { unit_id: SOUTH });
      expect(await t.shared()).toEqual(ids.map((id) => `${id} ${SOUTH}`));
      expect(await t.owed()).toBe(false);
    }, 60_000);

    it('a bulk update that leaves the field alone, past what is judged one by one, withdraws the rows and the rule’s pass brings them back', async () => {
      await boot();
      await t.unitFieldRule();
      const ids = await t.deals(1_100, 'open', { unit: EAST });
      await t.evaluate();
      await t.by.updateWhere({ id: { $gte: ids[50]! } }, { stage: 'closed' });
      await t.one.drained();
      expect(await t.shared()).toEqual(ids.slice(0, 50).map((id) => `${id} ${EAST}`));
      expect(await t.owed()).toBe(false);
    }, 60_000);

    it('a bulk update that leaves the field alone writes no record it did not follow, past what one statement names', async () => {
      await boot();
      await t.unitFieldRule();
      await t.deals(600, 'open', { unit: EAST });
      await t.by.insert({ id: 'late', unit_id: EAST, owner_id: 'u_next' });
      await t.evaluate();
      expect(await t.shared()).toHaveLength(601);
      // Once the update has read the records it matches, another server makes one more match.
      t.one.ql.registerHook('beforeUpdate', async (ctx: any) => {
        if (ctx.dispatch.index === 0) await t.byOther.update('late', { owner_id: 'u_owner' });
      }, { object: DEAL });
      await t.by.updateWhere({ owner_id: 'u_owner' }, { stage: 'closed' });
      expect(await t.record('late')).toMatchObject({ owner_id: 'u_owner', stage: 'open' });
      expect(await t.read(DEAL, { stage: 'closed' })).toHaveLength(600);
      expect(await t.shared()).toEqual([`late ${EAST}`]);
    }, 60_000);

    it('a record that moves to another organization leaves no row of the one it left', async () => {
      await boot({ declared: [declaredRule({ recipientType: 'field', recipientId: 'unit_id', expandAs: 'business_unit' } as never)], organizations: [ORG, ORG_B] });
      await t.unitFieldRule();
      await t.by.insert({ id: 'd1', unit_id: EAST });
      expect(await t.shared()).toEqual([`d1 ${EAST}`]);
      expect((await t.rowsOf(DECLARED)).map((row) => row.organization_id)).toEqual([ORG]);
      await t.by.update('d1', { organization_id: ORG_B });
      expect(await t.shared()).toEqual([]);
      expect((await t.rowsOf(DECLARED)).map((row) => row.organization_id)).toEqual([ORG_B]);
    });

    it('a record a caller saves in its own transaction has its row there, and both are undone with it', async () => {
      await boot();
      await t.unitFieldRule();
      await t.by.insert({ id: 'd1', unit_id: EAST });
      await expect(t.one.ql.transaction(async () => {
        await t.by.insert({ id: 'd2', unit_id: EAST });
        await t.by.update('d1', { unit_id: SOUTH });
        const rows = await t.one.ql.find('sys_record_share', { where: { source_id: RULE }, context: SYSTEM } as never) as any[];
        expect(rows.map((row) => `${row.record_id} ${row.recipient_id}`).sort()).toEqual([`d1 ${SOUTH}`, `d2 ${EAST}`]);
        throw new Error('the caller gives up');
      }, SYSTEM as never)).rejects.toThrow('the caller gives up');
      expect(await t.shared()).toEqual([`d1 ${EAST}`]);
      expect(await t.read(DEAL, { id: 'd2' })).toEqual([]);
    });
  });
}
