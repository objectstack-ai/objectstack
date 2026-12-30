// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D1, D4] The whole pass of a rule that takes its business unit from the record,
 * and the upkeep between writes, over one real database.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { bootRecordUnits, EAST, openWith, pause, REACHES_THE_LOCK_MS, SOUTH, WAITS, watched, type RecordUnitDatabase } from './__tests__/record-unit.testkit.js';
import { DEAL, IN_ORG, ORG, ORG_B, SYSTEM } from './__tests__/rule-pass.testkit.js';
import { DATABASES, DECLARED, declaredRule, RULE, type UnitDatabaseOptions } from './__tests__/unit-rule-pass.testkit.js';
import { SysSharingRuleBackfill } from './objects/sys-sharing-rule-backfill.object.js';
import { RulePassProgress } from './rule-pass-progress.js';
import { UnitRowUpkeep } from './unit-row-upgrade.js';

const NOTE = 'record_unit_note';
const FROM_RECORD = { recipientType: 'field', recipientId: 'unit_id', expandAs: 'business_unit' } as never;

for (const database of DATABASES) {
  describe.skipIf(!database.url)(`[ADR-0172] the pass of a rule that takes its unit from the record · ${database.id}`, { timeout: 60_000 }, () => {
    let t: RecordUnitDatabase;
    const boot = async (options: UnitDatabaseOptions = {}) => { t = await bootRecordUnits(database, options); };
    afterEach(async () => { vi.restoreAllMocks(); await t?.close(); });

    const warned = (words: string) => t.one.log.filter(({ message }) => message.includes(words));
    const upkeepOf = async () => {
      t.one.ql.registerObject(SysSharingRuleBackfill as never);
      await t.one.ql.syncObjectSchema(SysSharingRuleBackfill.name);
      return new UnitRowUpkeep({ engine: t.one.ql as never, rules: t.one.rules, passes: new RulePassProgress(t.one.ql as never) });
    };
    const grantRow = (record: string, extra: Record<string, unknown> = {}) => t.create('sys_record_share', {
      id: `shr_${record}_${extra.recipient_id ?? EAST}`, grant_key: `${record}_${extra.recipient_id ?? EAST}`, object_name: DEAL, record_id: record,
      recipient_type: 'business_unit', recipient_id: EAST, access_level: 'read', source: 'rule', source_id: RULE, organization_id: ORG, ...extra,
    });

    it('gives each record the row of its own unit, none where the field is empty, and nothing more the second time', async () => {
      await boot();
      await t.unitFieldRule();
      await t.deals(3, 'open', { prefix: 'e', unit: EAST });
      await t.deals(2, 'open', { prefix: 's', unit: SOUTH });
      await t.deals(2, 'open', { prefix: 'n' });
      await t.deals(1, 'closed', { prefix: 'c', unit: EAST });
      await t.evaluate();
      const rows = await t.rowsOf();
      expect(await t.shared()).toEqual([...[0, 1, 2].map((i) => `e0000${i} ${EAST}`), ...[0, 1].map((i) => `s0000${i} ${SOUTH}`)]);
      expect(await t.evaluate()).toMatchObject({ grantsCreated: 0, grantsRevoked: 0 });
      expect(await t.rowsOf()).toEqual(rows);
      expect(t.one.log).toEqual([]);
    });

    it('replaces the row of another unit, of another width, and of a person', async () => {
      await boot();
      await t.unitFieldRule();
      await t.deals(3, 'open', { unit: EAST });
      await grantRow('d00000', { recipient_id: SOUTH });
      await grantRow('d00001', { recipient_type: 'unit_and_subordinates' });
      await grantRow('d00002', { recipient_type: 'user', recipient_id: 'u_one' });
      await t.evaluate();
      expect((await t.rowsOf()).map((row) => `${row.record_id} ${row.recipient_type} ${row.recipient_id}`))
        .toEqual([0, 1, 2].map((i) => `d0000${i} business_unit ${EAST}`));
    });

    it.each(['before', 'after'] as const)('a record that moves %s the page holds it has the one row of the unit it holds', async (when) => {
      await boot();
      await t.unitFieldRule();
      await t.deals(3, 'open', { unit: EAST });
      let move: ReturnType<typeof watched> | undefined;
      t.one.atRecordLock(when, async () => {
        move = watched(t.sent(() => t.byOther.update('d00001', { unit_id: SOUTH })));
        if (when === 'before') await move.done;
        else {
          await pause(REACHES_THE_LOCK_MS);
          expect(move.state.ended).toBe(false);
        }
      });
      await t.evaluate();
      await move!.done;
      expect(await t.shared()).toEqual([`d00000 ${EAST}`, `d00001 ${SOUTH}`, `d00002 ${EAST}`]);
    });

    it.runIf(database.id !== 'sqlite')('a page beside a save that holds a record settles that record too, once the save has ended', async () => {
      await boot();
      await t.unitFieldRule();
      await t.deals(2, 'open', { unit: EAST });
      const open = await openWith(t.other, () => t.byOther.update('d00000', { unit_id: SOUTH }));
      const pass = watched(t.evaluate());
      await pause(REACHES_THE_LOCK_MS);
      await open.commit();
      await pass.done;
      expect(await t.shared()).toEqual([`d00000 ${SOUTH}`, `d00001 ${EAST}`]);
    });

    it('a field that no longer names a unit under the rule loses the rule its rows at the next look, with no write', async () => {
      await boot();
      await t.unitFieldRule();
      await t.deals(2, 'open', { unit: EAST });
      await t.evaluate();
      const upkeep = await upkeepOf();
      await upkeep.run();
      expect(await t.shared()).toHaveLength(2);
      t.one.ql.registerObject({
        name: DEAL, label: 'Deal', sharingModel: 'private',
        fields: {
          stage: { type: 'text', label: 'Stage' }, owner_id: { type: 'text', label: 'Owner' }, organization_id: { type: 'text', label: 'Organization' },
          unit_id: { type: 'lookup', reference: 'sys_team', label: 'Team' },
        },
      } as never);
      expect(await upkeep.run()).toMatchObject({ failed: [] });
      expect(await t.rowsOf()).toEqual([]);
      expect(warned(`the sharing rule 'open_deals' shares nothing`)).toHaveLength(1);
    });

    it('a start that cannot read what it owes leaves it to the first look, which settles a record saved through an earlier release', async () => {
      await boot({ declared: [declaredRule(FROM_RECORD)] });
      await t.deals(1, 'open', { unit: EAST });
      await t.evaluate(t.one, DECLARED);
      // That release takes the rule for a plain `field` rule: it stores no row for a unit, and nothing that says so.
      await t.deals(1, 'open', { prefix: 'e', unit: SOUTH });
      const upkeep = await upkeepOf();
      expect(await upkeep.run()).toMatchObject({ passed: [], failed: [] });
      expect(await t.shared(DECLARED)).toEqual([`d00000 ${EAST}`]);

      const read = vi.spyOn(t.one.rules, 'listEveryRule').mockRejectedValueOnce(new Error('the database is away'));
      await upkeep.beforeBootPasses();
      expect(read).toHaveBeenCalledTimes(1);
      expect(await t.owed(DECLARED)).toBe(false);
      expect(await upkeep.run()).toMatchObject({ passed: [DECLARED], failed: [] });
      expect(await t.shared(DECLARED)).toEqual([`d00000 ${EAST}`, `e00000 ${SOUTH}`]);
      expect(await upkeep.run()).toMatchObject({ passed: [], failed: [] });
    });

    describe('a pass known to come after every save that read the rule as it was before', () => {
      const pass = async () => (await t.read('sys_sharing_rule_pass', { rule: RULE }))[0];
      /** As a server of the earlier release changes a rule: with no lock of the object, and the version cleared. */
      const changedThere = async (data: Record<string, unknown>) => {
        await t.one.driver.update('sys_sharing_rule', RULE, data);
        const row = await pass();
        if (row) await t.one.driver.update('sys_sharing_rule_pass', row.id, { version: null });
      };

      it('leaves the version of the rule, and the upkeep has nothing to do until it is cleared', async () => {
        await boot();
        await t.unitFieldRule();
        await t.deals(2, 'open', { unit: EAST });
        await t.evaluate();
        const { version } = (await pass())!;
        expect(version).toBe(t.one.rules.unitPassVersion((await t.one.rules.listEveryRule({}, SYSTEM))[0]!));
        const upkeep = await upkeepOf();
        expect(await upkeep.run()).toMatchObject({ passed: [] });
        await changedThere({ criteria_json: '{"stage":"won"}' });
        expect(await upkeep.run()).toMatchObject({ passed: [RULE] });
        expect(await t.rowsOf()).toEqual([]);
        // Changed back, the rule reads as it did when its last pass ended, and only the missing version tells.
        await changedThere({ criteria_json: '{"stage":"open"}' });
        expect(await upkeep.run()).toMatchObject({ passed: [RULE] });
        expect(await t.shared()).toHaveLength(2);
        expect((await pass())!.version).toBe(version);
        expect(await upkeep.run()).toMatchObject({ passed: [] });
      });

      it('a write of the rule through this release takes the order itself, and its pass leaves the version too', async () => {
        await boot();
        await t.unitFieldRule();
        await t.deals(1, 'open', { unit: EAST });
        await t.evaluate();
        await t.by.rule({ recipient_expand_as: 'unit_and_subordinates' });
        expect(await pass()).toMatchObject({ version: expect.stringMatching(/^o:/) });
        await t.evaluate();
        expect(await pass()).toMatchObject({ version: expect.stringMatching(/^[0-9a-f]{64}$/) });
        expect((await t.rowsOf()).map((row) => row.recipient_type)).toEqual(['unit_and_subordinates']);
      });

      it('one whose rule has changed since it was called for leaves no version, and the next look runs the rule as it is now', async () => {
        await boot();
        await t.unitFieldRule({ criteria_json: '{"stage":"won"}' });
        await t.deals(1, 'open', { unit: EAST });
        // The pass has read the rule, and asks which version its row carries.
        const find = t.one.driver.find.bind(t.one.driver);
        let changed = false;
        vi.spyOn(t.one.driver, 'find').mockImplementation(async (object, ...rest) => {
          if (object === 'sys_sharing_rule_pass' && !changed) {
            changed = true;
            await changedThere({ criteria_json: '{"stage":"open"}' });
          }
          return find(object, ...rest);
        });
        await t.evaluate();
        expect(changed).toBe(true);
        const { owed, version } = (await pass())!;
        expect([Boolean(owed), version]).toEqual([false, null]);
        const upkeep = await upkeepOf();
        expect(await upkeep.run()).toMatchObject({ passed: [RULE], failed: [] });
        expect(await t.shared()).toEqual([`d00000 ${EAST}`]);
        expect((await pass())!.version).toBe(t.one.rules.unitPassVersion((await t.one.rules.listEveryRule({}, SYSTEM))[0]!));
        expect(await upkeep.run()).toMatchObject({ passed: [] });
      });

      it.runIf(database.id !== 'sqlite')('one that cannot have that order runs and leaves no version, by the look too, which holds up no save for long; the look after the save removes what it stored', async () => {
        await boot({ recordUnits: { ...WAITS, followMs: 200, updateMs: 2_000 } });
        await t.unitFieldRule();
        await t.deals(1, 'open', { unit: EAST });
        await t.evaluate();
        const open = await openWith(t.other, () => t.byOther.insert({ id: 'd1', unit_id: EAST }));
        await changedThere({ criteria_json: '{"stage":"won"}' });
        const upkeep = await upkeepOf();
        const look = watched(upkeep.run());
        // It asks for the lock behind the open save, and this update of the field behind it.
        await pause(REACHES_THE_LOCK_MS / 2);
        await t.by.update('d00000', { unit_id: SOUTH });
        expect(await look.done).toMatchObject({ passed: [RULE], failed: [] });
        const { owed, version } = (await pass())!;
        expect([Boolean(owed), version]).toEqual([false, null]);
        await open.commit();
        expect(await t.shared()).toEqual([`d1 ${EAST}`]);
        expect(await upkeep.run()).toMatchObject({ passed: [RULE], failed: [] });
        expect(await t.rowsOf()).toEqual([]);
        expect((await pass())!.version).toMatch(/^[0-9a-f]{64}$/);
      });
    });

    it('a declared rule on an object with no organization shares in the organization of the unit, where it is served', async () => {
      await boot({ declared: [declaredRule({ ...(FROM_RECORD as object), object: NOTE, criteria: { stage: 'open' } })] });
      await t.unit(0, 'bu_abroad', ORG_B);
      t.one.ql.registerObject({
        name: NOTE, label: 'Note', sharingModel: 'private', systemFields: { tenant: false },
        fields: { stage: { type: 'text', label: 'Stage' }, unit_id: { type: 'lookup', reference: 'sys_business_unit', label: 'Unit' } },
      } as never);
      await t.one.ql.syncObjectSchema(NOTE);
      t.one.modules.bindRecordUnitHooks(t.one.ql as never, t.one.rules);
      const insert = (id: string, unit_id: string) => t.one.ql.insert(NOTE, { id, stage: 'open', unit_id } as never, { context: IN_ORG } as never);
      await insert('n1', EAST);
      await insert('n2', 'bu_abroad');
      const rows = async () => (await t.rowsOf(DECLARED)).map((row) => `${row.record_id} ${row.recipient_id} ${row.organization_id}`);
      expect(await rows()).toEqual([`n1 ${EAST} ${ORG}`]);
      await t.evaluate(t.one, DECLARED);
      expect(await rows()).toEqual([`n1 ${EAST} ${ORG}`]);
      await t.one.ql.update(NOTE, { id: 'n1', unit_id: 'bu_abroad' }, { context: SYSTEM } as never);
      expect(await rows()).toEqual([]);
    });

    describe('says that the rule reaches nobody', () => {
      it('where every record it matched names no unit', async () => {
        await boot();
        await t.unitFieldRule();
        await t.deals(2);
        await t.evaluate();
        expect(warned('the field it takes the business unit from is empty on every one')).toHaveLength(1);
      });

      it('where no unit the records name is on, and not where one is', async () => {
        await boot();
        await t.unitFieldRule();
        await t.deals(2, 'open', { prefix: 'e', unit: EAST });
        await t.deals(1, 'open', { prefix: 's', unit: SOUTH });
        await t.one.driver.update('sys_business_unit', EAST, { active: false } as never);
        await t.evaluate();
        expect(warned('the rule reaches nobody')).toHaveLength(0);
        await t.one.driver.update('sys_business_unit', SOUTH, { active: false } as never);
        await t.evaluate();
        expect(warned('the rule reaches nobody')).toHaveLength(1);
      });

      it('and not where it matched no record', async () => {
        await boot();
        await t.unitFieldRule();
        await t.evaluate();
        expect(t.one.log).toEqual([]);
      });
    });
  });
}
