// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46197] A record is saved and a sharing rule's own read of it fails.
 *
 * Ruling 7454950364: criteria the engine can never read revoke the rule's
 * grants; any other failed read revokes nothing. So an outage leaves the grants
 * of the record as they are and is logged, the record's other rules are settled
 * in the same save, and the next pass that can read settles this one. No line
 * of a rule's failed read quotes a value its criteria compare with.
 *
 * The SQLite cells always run; the others where `OS_TEST_POSTGRES_URL` /
 * `OS_TEST_MYSQL_URL` is set. In CI the live step selects this file by the
 * `unit-rule-record-write` at the head of its name.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { DEAL, ORG, POSITION, SYSTEM } from './__tests__/rule-pass.testkit.js';
import { bootUnitDatabase, DATABASES, DECLARED, RULE, UNIT, type UnitDatabase } from './__tests__/unit-rule-pass.testkit.js';

const HEALTHY = 'srule_won';
const BROKEN = 'srule_gone_field';
const VALUE = 'Jane Roe';
const text = (label: string) => ({ type: 'text', label });
const FIELDS = {
  stage: text('Stage'), owner_id: text('Owner'), organization_id: text('Organization'), contact: text('Contact'),
  helper: { type: 'lookup', reference: 'sys_user', label: 'Helper' }, due: { type: 'date', label: 'Due' },
};
/** What a driver that passes a dialect's error on throws: the statement with its values in front. */
const outage = () => new Error(`select "id" from "${DEAL}" where "contact" = '${VALUE}' limit 1 - Connection terminated unexpectedly`);

/** Each kind of rule that stores a row for a person, and whom it reaches. */
const KINDS = [
  ['a person', { recipient_type: 'user', recipient_id: 'u_one' }, ['u_one']],
  ['a team', { recipient_type: 'team', recipient_id: 'team_1' }, ['u_team']],
  ['a position', { recipient_type: 'position', recipient_id: POSITION }, ['u_closer']],
  ['a queue', { recipient_type: 'queue', recipient_id: 'desk' }, ['u_desk']],
  ['the people a column names', { recipient_type: 'field', recipient_id: 'helper' }, ['u_helper']],
] as const;
const [[, PERSON]] = KINDS;
const [, , , , [, COLUMN]] = KINDS;

for (const database of DATABASES) {
  describe.skipIf(!database.url)(`[#46197] a rule's read of a saved record fails · ${database.id}`, () => {
    let t: UnitDatabase;
    /** Every line the plugin logs, at any level. The hooks and the service share one logger. */
    let lines: Array<{ level: string; message: string; meta: Record<string, unknown> }> = [];
    /** How many reads of the rule on {@link VALUE} are still to fail, and how many were made. */
    let failing = 0;
    let reads = 0;
    let fail: () => unknown = outage;
    afterEach(async () => { await t?.one.drained(); await t?.close(); });

    const boot = async ({ rule = PERSON, unitRows = false, declared = false }: { rule?: Record<string, unknown>; unitRows?: boolean; declared?: boolean } = {}) => {
      t = await bootUnitDatabase(database, {
        recordHooks: true, unitRows,
        ...(declared ? {
          organizations: [ORG, 'org_b'],
          declared: [{
            name: DECLARED, label: 'Declared', description: null, object: DEAL, criteria: { contact: VALUE },
            recipientType: 'position', recipientId: POSITION, accessLevel: 'read', active: true,
          } as never],
        } : {}),
      });
      t.one.ql.registerObject({ name: DEAL, label: 'Deal', sharingModel: 'private', fields: FIELDS } as never);
      await t.one.ql.syncObjectSchema(DEAL);
      await t.unit(1);
      await t.create('sys_team_member', { id: 'tm_1', team_id: 'team_1', user_id: 'u_team', organization_id: ORG });
      await t.create('sys_user_position', { id: 'up_1', position: POSITION, user_id: 'u_closer', organization_id: ORG });
      await t.create('sys_queue', { id: 'q_1', name: 'desk', label: 'Desk', organization_id: ORG });
      await t.create('sys_queue_member', { id: 'qm_1', queue: 'desk', recipient_type: 'user', recipient_id: 'u_desk', organization_id: ORG });
      if (!declared) await t.rule({ criteria_json: JSON.stringify({ contact: VALUE }), ...rule });
      await t.rule({ id: HEALTHY, name: 'won_deals', criteria_json: JSON.stringify({ stage: 'won' }), recipient_type: 'user', recipient_id: 'u_ok' });
      await t.one.ql.insert(DEAL, { id: 'd1', stage: 'open', contact: VALUE, helper: 'u_helper', owner_id: 'u_owner', organization_id: ORG } as never, { context: SYSTEM } as never);

      const find = t.one.ql.find.bind(t.one.ql) as (object: string, query: unknown) => Promise<unknown>;
      failing = 0; reads = 0; fail = outage;
      t.one.ql.find = (async (object: string, query: unknown) => {
        if (object === DEAL && JSON.stringify(query).includes(VALUE)) {
          reads += 1;
          if (failing > 0) { failing -= 1; throw await fail(); }
        }
        return find(object, query);
      }) as never;
      lines = [];
      const logger = (t.one.rules as any).logger;
      for (const level of ['debug', 'info', 'warn', 'error']) {
        logger[level] = (message: unknown, meta: Record<string, unknown> = {}) => { lines.push({ level, message: String(message), meta }); };
      }
    };

    const save = (data: Record<string, unknown>) => t.one.ql.update(DEAL, { id: 'd1', ...data }, { context: SYSTEM } as never);
    const inTransaction = (body: (context: { transaction?: unknown }) => Promise<unknown>) => t.one.ql.transaction(body as never, SYSTEM as never);
    const people = async (rule = RULE) => (await t.rowsOf(rule)).map((row) => row.recipient_id);
    /** `reads` of the rule's failed: one line for each, naming the rule, the object and the record. */
    const expectReported = (count: number) => {
      expect(lines.map(({ level, message, meta }) => [level, message, meta.rule, meta.object, meta.recordId])).toEqual(
        Array.from({ length: count }, () => ['warn', '[sharing-rule] record reconcile failed for rule', 'open_deals', DEAL, 'd1']),
      );
    };
    const expectNoValue = () => expect(lines.filter((line) => /jane|roe/i.test(JSON.stringify(line)))).toEqual([]);

    describe.each(KINDS)('a rule for %s', (_kind, rule, reached) => {
      it('keeps its grants through the outage and is settled by the next save that can read', async () => {
        await boot({ rule });
        expect(await people()).toEqual(reached);

        failing = 1;
        await save({ stage: 'won' });
        expect((await t.read(DEAL))[0]).toMatchObject({ stage: 'won' });
        expect(await people()).toEqual(reached);
        expect(await people(HEALTHY)).toEqual(['u_ok']);
        expectReported(1);

        // The record stops matching while the rule cannot be read: the grant waits for the next pass.
        failing = 1;
        await save({ stage: 'open', contact: 'someone else' });
        expect(await people()).toEqual(reached);
        expect(await people(HEALTHY)).toEqual([]);
        expectReported(2);
        expectNoValue();

        await save({ stage: 'open' });
        expect(await people()).toEqual([]);
        expectReported(2);
      }, 60_000);

      it('in a transaction: the pass after the commit reads once more, and settles it or leaves it', async () => {
        await boot({ rule });
        failing = 2;
        await inTransaction(() => save({ stage: 'won', contact: 'someone else' }));
        expect((await t.read(DEAL))[0]).toMatchObject({ stage: 'won', contact: 'someone else' });
        expect(await people()).toEqual(reached);
        expect(await people(HEALTHY)).toEqual(['u_ok']);
        expect(reads).toBe(2);
        expectReported(2);

        failing = 1;
        await inTransaction(() => save({ stage: 'open' }));
        expect(await people()).toEqual([]);
        expect(await people(HEALTHY)).toEqual([]);
        expect(reads).toBe(4);
        expectReported(3);
        expectNoValue();
      }, 60_000);
    });

    it.each([['outside a transaction', false], ['in a transaction', true]])(
      'criteria the engine refuses still lose their grants, beside a rule whose read failed: %s', async (_where, transaction) => {
        await boot();
        await t.rule({ id: BROKEN, name: 'gone_field', criteria_json: JSON.stringify({ contact: VALUE }), ...PERSON });
        await save({ stage: 'open' });
        expect(await people(BROKEN)).toEqual(['u_one']);
        await t.one.driver.update('sys_sharing_rule', BROKEN, { criteria_json: JSON.stringify({ gone: 'x' }) });

        failing = 2;
        await (transaction ? inTransaction(() => save({ stage: 'won' })) : save({ stage: 'won' }));
        expect(await people(BROKEN)).toEqual([]);
        expect(await people()).toEqual(['u_one']);
        expect(await people(HEALTHY)).toEqual(['u_ok']);
        const refused = lines.filter((line) => line.level === 'error');
        expect(refused.map((line) => line.meta)).toEqual([expect.objectContaining({ rule: 'gone_field', code: 'INVALID_FIELD', criteriaFields: ['gone'] })]);
        lines = lines.filter((line) => line.level !== 'error');
        expectReported(transaction ? 2 : 1);
      }, 60_000);

    // On PostgreSQL the first failed statement ends the transaction, so the caller's own answer is the one to keep.
    it.runIf(database.id === 'postgres')('a read that ends the transaction: the caller is told that nothing was stored', async () => {
      await boot();
      await expect(inTransaction(({ transaction }) => {
        failing = 1;
        fail = () => t.one.driver.execute('select 1/0', [], { transaction } as never).then(() => new Error('the statement went through'), (error: unknown) => error);
        return save({ stage: 'won' });
      })).rejects.toMatchObject({ code: 'DATABASE_ERROR', status: 500 });
      expect((await t.read(DEAL))[0]).toMatchObject({ stage: 'open' });
      expect(await people()).toEqual(['u_one']);
      expect(await people(HEALTHY)).toEqual([]);
    }, 60_000);

    describe('no log line quotes a value the criteria compare with', () => {
      /** The engine refuses text for a date and quotes it; no check of the service's own confirms that, so it counts as an outage. */
      const REFUSED = { criteria_json: JSON.stringify({ due: VALUE }) };

      it.each([
        ['person rows', { rule: PERSON }],
        ['a column that names people', { rule: COLUMN }],
        ['unit rows', { rule: {}, unitRows: true }],
      ])('the engine refuses text for a date · %s', async (_kind, options) => {
        await boot(options);
        const before = await people();
        expect(before).toHaveLength(1);
        await t.one.driver.update('sys_sharing_rule', RULE, REFUSED);
        const read = t.one.ql.find(DEAL, { where: { due: VALUE }, context: SYSTEM } as never);
        await expect(read).rejects.toMatchObject({ code: 'INVALID_FILTER', message: expect.stringContaining(VALUE) });

        await save({ stage: 'won' });
        await inTransaction(() => save({ stage: 'lost' }));
        await expect(t.evaluate()).rejects.toMatchObject({ code: 'INVALID_FILTER', status: 400 });
        await t.one.rules.evaluateAllRulesForObject(DEAL);

        expect(await people()).toEqual(before);
        expect(lines.length).toBeGreaterThan(4);
        expectNoValue();
        // The rule, its object, the code and the fields are left to act on.
        expect(lines.filter((line) => /object reconcile failed for rule/.test(line.message)).map((line) => line.meta)).toEqual([
          { object: DEAL, rule: 'open_deals', code: 'INVALID_FILTER', error: expect.stringMatching(/'open_deals' \(INVALID_FILTER\).* these fields: due\./) },
        ]);
      }, 60_000);

      it('a driver that puts the statement in its error · a declared rule', async () => {
        await boot({ declared: true });
        expect(await people(DECLARED)).toEqual(['u_closer']);
        failing = 1;
        await expect(t.evaluate(t.one, DECLARED)).rejects.toThrow('could not be read for sharing rule');
        expect(lines.map((line) => line.message)).toEqual([expect.stringContaining('declared rule reconcile read failed')]);
        expect(await people(DECLARED)).toEqual(['u_closer']);
        expectNoValue();
      }, 60_000);

      it.each([['the whole rule', 2, () => t.evaluate()], ['one record', 1, () => save({ stage: 'won' })]] as const)(
        'a driver that puts the statement in its error · a pass that cannot confirm what it wrote, over %s', async (_what, failures, pass) => {
          await boot();
          await t.one.driver.deleteMany('sys_record_share', { object: 'sys_record_share', where: { source_id: RULE } } as never);
          // The whole-rule pass has a page left to read before it confirms.
          t.one.atFirstGrant(async () => { failing = failures; });
          await pass().catch(() => undefined);
          expect(failing).toBe(0);
          expect(lines.filter((line) => line.level === 'error').map((line) => line.message)).toEqual([expect.stringContaining('could not confirm them. Remedy:')]);
          expectNoValue();
        }, 60_000);
    });
  });
}
