// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D2, "A record write against a write of the rule"] The save of a record and
 * the write of a rule that takes its business unit from it, each way round, with the
 * interleaving forced: two servers, each with its own engine and connections, over one
 * database. What holds is asked of the store, not of the code: whichever was stored first,
 * the record has no row that the stored rule does not give, and once the pass the rule
 * write owes has run it has exactly the rows the rule gives.
 *
 * As in `unit-rule-pass-order.test.ts`, no case measures the machine: one waits for the
 * event itself, and a pause stands only where a slow machine makes the case prove less.
 *
 * On PostgreSQL the second writer waits for the first. SQLite has one lock for the file,
 * so the second is refused and sends its write again.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { METADATA_ACTIVATION_TABLE } from '@objectstack/core';
import {
  bootRecordUnits, CASE, EAST, openWith, pause, REACHES_THE_LOCK_MS, SOUTH, watched, type RecordUnitDatabase,
} from './__tests__/record-unit.testkit.js';
import { DEAL, IN_ORG, ORG, ORG_B, SYSTEM } from './__tests__/rule-pass.testkit.js';
import { DATABASES, DECLARED, declaredRule, RULE, type UnitDatabaseOptions, type UnitServer } from './__tests__/unit-rule-pass.testkit.js';

const LEVELS = ['read', 'edit'];

for (const database of DATABASES) {
  describe.skipIf(!database.url)(`[ADR-0172 D2] a save beside the write of a rule · ${database.id}`, () => {
    const waits = database.id !== 'sqlite';
    let t: RecordUnitDatabase;
    const boot = async (options: UnitDatabaseOptions = {}) => {
      t = await bootRecordUnits(database, {
        organizations: [ORG, ORG_B],
        declared: [declaredRule({ recipientType: 'field', recipientId: 'unit_id', expandAs: 'business_unit' } as never)], ...options,
      });
    };
    afterEach(async () => { await t?.close(); });

    /** The rows the rules in the store give on the record, and those it has. */
    const rows = async (id: string) => {
      const [record] = await t.read(DEAL, { id });
      const off = (await t.read(METADATA_ACTIVATION_TABLE, { name: DECLARED })).some((row) => !row.active);
      const rules = [
        ...(await t.read('sys_sharing_rule')).filter((rule) => rule.active && rule.object_name === DEAL).map((rule) => ({
          id: rule.id, criteria: JSON.parse(rule.criteria_json), field: rule.recipient_id, width: rule.recipient_expand_as,
          level: rule.access_level, organization: rule.organization_id,
        })),
        ...(off ? [] : [{ id: DECLARED, criteria: { stage: 'open' }, field: 'unit_id', width: 'business_unit', level: 'read', organization: record?.organization_id }]),
      ];
      const given = rules.filter((rule) => record && record.organization_id === rule.organization && record[rule.field]
        && Object.entries(rule.criteria).every(([key, value]) => record[key] === value))
        .map((rule) => `${rule.id} ${rule.width} ${record![rule.field]} ${rule.organization} ${rule.level}`).sort();
      const had = (await t.read('sys_record_share', { record_id: id })).map(
        (row) => `${row.source_id} ${row.recipient_type} ${row.recipient_id} ${row.organization_id} ${row.access_level}`,
      ).sort();
      return { given, had };
    };
    /** No row that the stored rules do not give: one at a lower level gives no more than the rule. */
    const expectNoneTooMany = async (id: string) => {
      const { given, had } = await rows(id);
      const allowed = given.flatMap((row) => LEVELS.slice(0, LEVELS.indexOf(row.split(' ').pop()!) + 1).map((level) => row.replace(/\w+$/, level)));
      expect(had.filter((row) => !allowed.includes(row))).toEqual([]);
    };
    const passes = async () => {
      for (const rule of [...(await t.read('sys_sharing_rule')).map((row) => row.id), DECLARED]) {
        await t.one.rules.evaluateRule(rule, SYSTEM).catch((err: Error) => { if (err.message !== 'RULE_NOT_FOUND') throw err; });
      }
    };
    const switchDeclared = async (server: UnitServer, active: boolean) => {
      const [row] = await t.read(METADATA_ACTIVATION_TABLE, { name: DECLARED });
      if (row) return server.ql.update(METADATA_ACTIVATION_TABLE, { id: row.id, active }, { context: SYSTEM } as never);
      return server.ql.insert(METADATA_ACTIVATION_TABLE, { id: 'act_declared', metadata_type: 'sharing_rule', name: DECLARED, active } as never, { context: SYSTEM } as never);
    };
    const createRule = (server: UnitServer, id: string) => server.ql.insert('sys_sharing_rule', {
      id, organization_id: ORG, name: id, label: id, object_name: DEAL, criteria_json: '{"stage":"open"}', recipient_type: 'field',
      recipient_id: 'unit_id', recipient_expand_as: 'business_unit', access_level: 'read', active: true, managed_by: 'admin', customized: false,
    } as never, { context: IN_ORG } as never);

    /** Each write of a rule: the rule before it, and the write. */
    const RULE_WRITES: Record<string, { before?: Record<string, unknown>; write(server: UnitServer): Promise<unknown>; declaredOff?: true }> = {
      created: { write: (server) => createRule(server, 'srule_new') },
      'switched on': { before: { active: false }, write: (server) => writeRule(server, { active: true }) },
      'given another field': { write: (server) => writeRule(server, { recipient_id: 'second_unit_id' }) },
      'given another condition': { write: (server) => writeRule(server, { criteria_json: '{"stage":"open","owner_id":"u_nobody"}' }) },
      'given another width': { write: (server) => writeRule(server, { recipient_expand_as: 'unit_and_subordinates' }) },
      lowered: { before: { access_level: 'edit' }, write: (server) => writeRule(server, { access_level: 'read' }) },
      raised: { write: (server) => writeRule(server, { access_level: 'edit' }) },
      'given another organization': { write: (server) => writeRule(server, { organization_id: ORG_B }) },
      'switched off': { write: (server) => writeRule(server, { active: false }) },
      deleted: { write: (server) => server.ql.delete('sys_sharing_rule', { where: { id: RULE }, context: SYSTEM } as never) },
      'moved to another object': { write: (server) => writeRule(server, { object_name: CASE }) },
      'declared, switched off': { write: (server) => switchDeclared(server, false) },
      'declared, switched on': { declaredOff: true, write: (server) => switchDeclared(server, true) },
    };
    const writeRule = (server: UnitServer, data: Record<string, unknown>) =>
      server.ql.update('sys_sharing_rule', { id: RULE, ...data }, { context: SYSTEM } as never);

    const NEW = { id: 'd_new', stage: 'open', owner_id: 'u_owner', organization_id: ORG, unit_id: EAST, second_unit_id: 'bu_west' };
    /** Each save of a record, and the record it is about. `d_old` starts in the east and open, `d_shut` closed. */
    const SAVES: Record<string, { id: string; write(server: UnitServer): Promise<unknown>; inside?: true }> = {
      'an update that moves the record': { id: 'd_old', write: (server) => server.ql.update(DEAL, { id: 'd_old', unit_id: SOUTH }, { context: SYSTEM } as never) },
      'an update that makes it match': { id: 'd_shut', write: (server) => server.ql.update(DEAL, { id: 'd_shut', stage: 'open' }, { context: SYSTEM } as never) },
      'an insert': { id: 'd_new', write: (server) => server.ql.insert(DEAL, NEW as never, { context: IN_ORG } as never) },
      'an insert in a caller’s transaction': {
        id: 'd_new', inside: true, write: (server) => server.ql.transaction(() => server.ql.insert(DEAL, NEW as never, { context: IN_ORG } as never), SYSTEM as never),
      },
    };

    const begin = async (rule: (typeof RULE_WRITES)[string]) => {
      await boot();
      await t.unitFieldRule(rule.before);
      if (rule.declaredOff) await switchDeclared(t.one, false);
      await t.by.insert({ ...NEW, id: 'd_old' });
      await t.by.insert({ ...NEW, id: 'd_shut', stage: 'closed' });
    };

    describe.each(Object.keys(RULE_WRITES))('a rule %s', (ruleWrite) => {
      it.each(Object.keys(SAVES))('and %s, which is stored first', async (saved) => {
        const rule = RULE_WRITES[ruleWrite]!;
        const save = SAVES[saved]!;
        await begin(rule);
        const open = await openWith(t.other, () => save.write(t.other));
        const second = watched(t.sent(() => rule.write(t.one)));
        await pause(REACHES_THE_LOCK_MS);
        expect(second.state.ended).toBe(false);
        await open.commit();
        await second.done;
        await expectNoneTooMany(save.id);
        await passes();
        const { given, had } = await rows(save.id);
        expect(had).toEqual(given);
      }, 60_000);

      it.each(Object.keys(SAVES))('and %s, while the rule is written', async (saved) => {
        const rule = RULE_WRITES[ruleWrite]!;
        const save = SAVES[saved]!;
        await begin(rule);
        const open = await openWith(t.other, () => rule.write(t.other));
        const second = watched(t.sent(() => save.write(t.one)));
        await pause(REACHES_THE_LOCK_MS);
        if (waits) expect(second.state.ended).toBe(false);
        await open.commit();
        await second.done;
        await expectNoneTooMany(save.id);
        // It had the lock within its bound, so it left nothing to a pass of its own.
        if (!ruleWrite.startsWith('raised')) {
          const { given, had } = await rows(save.id);
          expect(had).toEqual(given);
        }
        await passes();
        const { given, had } = await rows(save.id);
        expect(had).toEqual(given);
      }, 60_000);
    });

    /** Two writes of the rule: what it is before both, each write, and the unit of the row a save stores between them. */
    const TWO_WRITES: Record<string, { before?: Record<string, unknown>; first: Record<string, unknown>; second: Record<string, unknown>; unit: string }> = {
      'on, then off': { before: { active: false }, first: { active: true }, second: { active: false }, unit: EAST },
      'to another field, then back': { first: { recipient_id: 'second_unit_id' }, second: { recipient_id: 'unit_id' }, unit: 'bu_west' },
      'to another condition, then back': {
        before: { criteria_json: '{"stage":"closed"}' }, first: { criteria_json: '{"stage":"open"}' }, second: { criteria_json: '{"stage":"closed"}' }, unit: EAST,
      },
    };
    it.each(Object.keys(TWO_WRITES))('two writes of the rule, %s: the second withdraws what a save stored in between', async (what) => {
      const { before, first, second, unit } = TWO_WRITES[what]!;
      await boot();
      await t.unitFieldRule(before);
      const open = await openWith(t.other, async () => {
        await writeRule(t.other, first);
        await t.byOther.insert(NEW);
        expect(await t.other.ql.find('sys_record_share', { where: { source_id: RULE }, context: SYSTEM } as never))
          .toMatchObject([{ record_id: NEW.id, recipient_id: unit }]);
      });
      // It reads the rule as it was before the first write, and waits for that one with its own.
      const two = watched(t.sent(() => writeRule(t.one, { ...second, label: 'Second' })));
      await pause(REACHES_THE_LOCK_MS);
      expect(two.state.ended).toBe(false);
      await open.commit();
      await two.done;
      expect(await t.read('sys_sharing_rule', { id: RULE })).toMatchObject([{ ...second, label: 'Second' }]);
      expect(await t.shared()).toEqual([]);
    }, 60_000);

    /** Answer every request for an object's lock on both servers with `answer`. */
    const lockAnswers = (answer: (server: UnitServer) => unknown) => {
      for (const server of [t.one, t.other]) (server.driver as any).objectLockFor = () => async () => answer(server);
    };

    // MySQL finds the row of a save that was first by itself: its delete waits for each row in its way and then reads on.
    it.runIf(waits).each(database.id === 'mysql' ? ['the rule write'] : ['the save', 'the rule write'])(
      'without the lock the same orders leave a row the rule does not give, so the lock is what keeps them: %s first', async (first) => {
        const CHANGES = ['switched off', 'deleted', 'given another field', 'moved to another object'];
        const left: string[] = [];
        for (const ruleWrite of CHANGES) {
          await begin(RULE_WRITES[ruleWrite]!);
          lockAnswers(() => ({ lock: 'not-needed' }));
          const save = (server: UnitServer) => SAVES['an update that moves the record']!.write(server);
          const change = (server: UnitServer) => RULE_WRITES[ruleWrite]!.write(server);
          const open = await openWith(t.other, () => (first === 'the save' ? save : change)(t.other));
          // It can still wait for a row that the first one removed: what it then misses is the change it did not read.
          const second = watched((first === 'the save' ? change : save)(t.one));
          await pause(REACHES_THE_LOCK_MS);
          await open.commit();
          await second.done;
          const { given, had } = await rows('d_old');
          if (had.some((row) => !given.includes(row))) left.push(ruleWrite);
          await t.close();
        }
        expect(left).toEqual(CHANGES);
        await boot();
      }, 60_000);
  });
}
