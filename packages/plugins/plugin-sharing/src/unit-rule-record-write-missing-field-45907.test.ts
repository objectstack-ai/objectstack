// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45907] A sharing rule whose criteria name a field its object does not have,
 * and a write of that object inside a caller's transaction.
 *
 * PostgreSQL ends a transaction at its first failed statement, so criteria that
 * reach the database fail the caller's write, whoever catches the error. The
 * engine refuses them before any statement (`undeclared-field-evaluation-guard.ts`
 * in `@objectstack/objectql`); these cells hold the plugin to what follows from
 * it: the write is stored, the rule matches nothing and says so, and the
 * object's other rules are settled in the same write.
 *
 * The SQLite cells always run; the others where `OS_TEST_POSTGRES_URL` /
 * `OS_TEST_MYSQL_URL` is set. In CI the live step selects this file by the
 * `unit-rule-record-write` at the head of its name.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { DEAL, ORG, SYSTEM } from './__tests__/rule-pass.testkit.js';
import { bootUnitDatabase, DATABASES, RULE, UNIT, type UnitDatabase } from './__tests__/unit-rule-pass.testkit.js';

const HEALTHY = 'srule_won';
const text = (label: string) => ({ type: 'text', label });
const FIELDS = {
  stage: text('Stage'), owner_id: text('Owner'), organization_id: text('Organization'),
  helper: { type: 'lookup', reference: 'sys_user', label: 'Helper' },
};

for (const database of DATABASES) {
  describe.skipIf(!database.url)(`[#45907] criteria that name a missing field · ${database.id}`, () => {
    let t: UnitDatabase;
    let statements: string[] = [];
    afterEach(async () => { await t?.one.drained(); await t?.close(); });

    /** The object as an author publishes it: registered, and its table brought up to date. */
    const publish = async (fields: Record<string, unknown>) => {
      t.one.ql.registerObject({ name: DEAL, label: 'Deal', sharingModel: 'private', fields } as never);
      await t.one.ql.syncObjectSchema(DEAL);
    };
    const inTransaction = (body: () => Promise<unknown>) => t.one.ql.transaction(body, SYSTEM as never);
    const update = (data: Record<string, unknown>) => t.one.ql.update(DEAL, data, { context: SYSTEM } as never);

    /** Two people in the unit, one open record that rule {@link RULE} shares, and a healthy rule on `stage: won`. */
    const boot = async (unitRows: boolean) => {
      t = await bootUnitDatabase(database, { recordHooks: true, unitRows });
      await t.unit(2);
      await publish({ ...FIELDS, tier: text('Tier') });
      await t.rule({ criteria_json: JSON.stringify({ tier: 'gold' }) });
      await t.rule({ id: HEALTHY, name: 'won_deals', criteria_json: JSON.stringify({ stage: 'won' }) });
      await t.one.ql.insert(DEAL, { id: 'd1', stage: 'open', tier: 'gold', owner_id: 'u_owner', organization_id: ORG } as never, { context: SYSTEM } as never);
      statements = [];
      (t.one.driver as any).knex.on('query', (query: { sql: string }) => { statements.push(query.sql); });
      t.one.log.length = 0;
    };
    /** The field goes from the object; its column stays, as it does until `os migrate apply` drops it. */
    const removeField = () => publish(FIELDS);
    const neverHadIt = () => t.one.driver.update('sys_sharing_rule', RULE, { criteria_json: JSON.stringify({ no_such_field: 'gold' }) });

    const expectReported = (field: string) => {
      const reports = t.one.log.filter((line) => line.message.includes('has criteria the engine refuses'));
      expect(reports).toHaveLength(1);
      expect(reports[0]!.level).toBe('error');
      expect(reports[0]!.message).toContain("'open_deals'");
      expect(reports[0]!.message).toContain('Remedy:');
      expect(JSON.parse(reports[0]!.meta)).toMatchObject({ rule: 'open_deals', object: DEAL, code: 'INVALID_FIELD', criteriaFields: [field] });
      expect(reports[0]!.meta).not.toContain('gold');
      expect(t.one.log.filter((line) => /failed/.test(line.message))).toEqual([]);
    };

    describe.each([['person rows', false, 2], ['unit rows', true, 1]] as const)('%s', (_kind, unitRows, rows) => {
      it.each([
        ['a field removed from the object after the rule was saved', 'tier', removeField],
        ['a field the object never had', 'no_such_field', neverHadIt],
      ])('an update in a transaction is stored, and the rule on %s loses its grants', async (_what, field, breakRule) => {
        await boot(unitRows);
        expect(await t.rowsOf()).toHaveLength(rows);
        expect(await t.rowsOf(HEALTHY)).toEqual([]);
        await breakRule();
        // Nothing takes the rule along with the field.
        expect(await t.read('sys_sharing_rule', { id: RULE })).toHaveLength(1);
        expect((await t.read('sys_sharing_rule', { id: RULE, active: true }))[0]?.criteria_json).toContain(field);

        statements = [];
        await inTransaction(() => update({ id: 'd1', stage: 'won' }));

        expect((await t.read(DEAL))[0]).toMatchObject({ id: 'd1', stage: 'won' });
        expect(await t.rowsOf()).toEqual([]);
        expect(await t.rowsOf(HEALTHY)).toHaveLength(rows);
        // The criteria never reach the database.
        expect(statements.filter((sql) => sql.includes(field))).toEqual([]);
        expectReported(field);

        await inTransaction(() => update({ id: 'd1', stage: 'open' }));
        expect(await t.rowsOf(HEALTHY)).toEqual([]);
        expectReported(field); // once per rule, not once per write
      }, 60_000);
    });

    it('a whole-rule pass in a transaction, and a membership written in one, leave the transaction usable', async () => {
      await boot(false);
      await removeField();
      statements = [];
      await inTransaction(async () => {
        await t.one.ql.insert('sys_business_unit_member', { id: 'late', user_id: 'u_late', business_unit_id: UNIT, organization_id: ORG } as never, { context: SYSTEM } as never);
        expect(await t.evaluate()).toMatchObject({ matchedRecords: 0 });
        await update({ id: 'd1', stage: 'won' });
      });
      expect((await t.read(DEAL))[0]).toMatchObject({ stage: 'won' });
      expect(await t.rowsOf()).toEqual([]);
      expect((await t.rowsOf(HEALTHY)).map((row) => row.recipient_id).sort()).toEqual([`${UNIT}_u0`, `${UNIT}_u1`, 'u_late'].sort());
      expect(statements.filter((sql) => sql.includes('tier'))).toEqual([]);
      expectReported('tier');
    }, 60_000);
  });
}
