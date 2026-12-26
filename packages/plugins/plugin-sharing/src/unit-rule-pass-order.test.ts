// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0170 D5, pairs 1 and 2; "No pass before its order"] A pass that writes unit
 * rows against another writer, with the interleaving forced: two servers, each
 * with its own engine and connections, over one database.
 *
 * ## The databases
 *
 * The SQLite cell always runs. The PostgreSQL and MySQL cells run where
 * `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` is set and are named skips
 * otherwise; no CI job sets them for this package, and the change that landed this
 * file carries its local run of the two.
 *
 * On PostgreSQL and MySQL a writer that meets a page waits for it. SQLite has one
 * lock for the file: the writer is refused at once and sends its write
 * again, and to a page every record is held while anyone writes.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { DEAL, ORG, SYSTEM } from './__tests__/rule-pass.testkit.js';
import {
  bootUnitDatabase, DATABASES, DECLARED, declaredRule, pause, RULE, type UnitDatabase, type UnitDatabaseOptions, type UnitServer,
} from './__tests__/unit-rule-pass.testkit.js';

/** Long enough for a statement to reach the database and wait there. */
const REACHES_THE_LOCK_MS = 200;

/** A promise, and whether it has ended. */
function watched<T>(promise: Promise<T>) {
  const state = { ended: false };
  const done = promise.finally(() => { state.ended = true; });
  done.catch(() => {});
  return { state, done };
}

for (const database of DATABASES) {
  describe.skipIf(!database.url)(`[ADR-0170 D5] a pass of a unit rule beside another writer · ${database.id}`, () => {
    let t: UnitDatabase;
    let other: UnitServer;
    const waits = database.id !== 'sqlite';
    const boot = async (options: UnitDatabaseOptions = {}) => {
      t = await bootUnitDatabase(database, options);
      other = await t.boot();
      await t.unit(3);
    };
    afterEach(async () => { await t?.close(); });

    const recordsOf = async (rule = RULE) => (await t.rowsOf(rule)).map((row) => row.record_id);
    const owed = async (rule = RULE) => Boolean((await t.read('sys_sharing_rule_pass', { rule }))[0]?.owed);
    const editRecord = (id: string, data: Record<string, unknown>) =>
      other.ql.update(DEAL, { id, ...data }, { context: SYSTEM } as never);
    const saveRule = (data: Record<string, unknown>) =>
      other.ql.update('sys_sharing_rule', { id: RULE, ...data }, { context: SYSTEM } as never);

    /** Hold `ids` in a transaction of the other server that sets `data` on them, until `release`. */
    const hold = async (ids: readonly string[], data: Record<string, unknown>) => {
      let release!: () => void;
      const released = new Promise<void>((resolve) => { release = resolve; });
      let holding!: () => void;
      const held = new Promise<void>((resolve) => { holding = resolve; });
      const committed = other.ql.transaction(async () => {
        for (const id of ids) await editRecord(id, data);
        holding();
        await released;
      }, SYSTEM as never);
      await Promise.race([held, committed]);
      return { release: async () => { release(); await committed; } };
    };

    describe('pair 1: a write of a record', () => {
      it.each([
        ['leaves the rule’s condition', { stage: 'closed' }, false],
        ['stays in it', { owner_id: 'u_next' }, true],
      ] as const)('a record held by a write that %s is set aside, and judged again after it', async (_what, data, stays) => {
        await boot();
        const ids = await t.deals(20);
        await t.rule();
        const heldId = ids[7]!;
        let holder!: Awaited<ReturnType<typeof hold>>;
        const reached = new Promise<void>((resolve) => {
          t.one.atRecordLock('before', async () => { holder = await hold([heldId], data); resolve(); });
        });
        const pass = watched(t.evaluate());
        await reached;
        if (waits) {
          // It goes on past the held record and stores the rest meanwhile.
          await expect.poll(() => recordsOf(), { timeout: 5000 }).toEqual(ids.filter((id) => id !== heldId));
        } else {
          await pause(REACHES_THE_LOCK_MS);
        }
        expect(pass.state.ended).toBe(false);
        expect(await owed()).toBe(true);
        expect((await t.read('sys_sharing_rule_pass', { rule: RULE }))[0]!.settled_through ?? null).toBeNull();

        await holder.release();
        expect(await pass.done).toMatchObject({ grantsCreated: stays ? 20 : 19 });
        expect(await recordsOf()).toEqual(stays ? ids : ids.filter((id) => id !== heldId));
        expect(await owed()).toBe(false);
      }, 60_000);

      it('a record held for too long fails the pass, which leaves the rule owed and the rows of people in place', async () => {
        await boot({ patienceMs: 300 });
        const ids = await t.deals(5);
        await t.rule();
        await t.create('sys_record_share', {
          id: 'shr_person', grant_key: 'person', object_name: DEAL, record_id: ids[0], recipient_type: 'user', recipient_id: 'u_1',
          access_level: 'read', source: 'rule', source_id: RULE, organization_id: ORG,
        });
        let holder!: Awaited<ReturnType<typeof hold>>;
        t.one.atRecordLock('before', async () => { holder = await hold([ids[4]!], { owner_id: 'u_next' }); });
        await expect(t.evaluate()).rejects.toThrow(/did not finish: 1 record\(s\) were held|did not finish: the rule itself was held/);
        expect(await owed()).toBe(true);
        expect((await t.rowsOf()).map((row) => row.recipient_type)).toContain('user');

        await holder.release();
        await t.evaluate();
        expect((await t.rowsOf()).map((row) => [row.record_id, row.recipient_type])).toEqual(ids.map((id) => [id, 'business_unit']));
        expect(await owed()).toBe(false);
      }, 60_000);

      it('a record that leaves the condition after the page read it and before its lock gets no row', async () => {
        await boot();
        const ids = await t.deals(10);
        await t.rule();
        let changed = false;
        t.one.atRecordLock('before', async () => { await t.sent(() => editRecord(ids[3]!, { stage: 'closed' })); changed = true; });
        await t.evaluate();
        expect(changed).toBe(true);
        expect(await recordsOf()).toEqual(ids.filter((id) => id !== ids[3]));
      }, 60_000);

      it('and one that enters it there keeps the row the page was about to remove', async () => {
        await boot();
        const ids = await t.deals(4);
        await t.rule();
        await t.evaluate();
        const before = await t.rowsOf();
        await t.one.driver.update(DEAL, ids[1]!, { stage: 'closed' });
        t.one.atRecordLock('before', async () => { await t.sent(() => editRecord(ids[1]!, { stage: 'open' })); });
        await t.evaluate();
        expect(await t.rowsOf()).toEqual(before);
      }, 60_000);
    });

    describe('pair 2: a write of the rule', () => {
      const WRITES: ReadonlyArray<readonly [string, () => Promise<unknown>, string | null]> = [
        ['deleted', () => other.rules.deleteRule(RULE, SYSTEM), null],
        ['switched off', () => saveRule({ active: false }), null],
        ['lowered', () => saveRule({ access_level: 'read' }), 'read'],
      ];

      it.each(WRITES)('a rule %s while a page is in flight leaves no row it does not owe', async (_what, write, level) => {
        await boot();
        const ids = await t.deals(450);
        await t.rule({ access_level: 'edit' });
        let saved: ReturnType<typeof watched<void>> | undefined;
        t.one.atRecordLock('after', async () => {
          saved = watched(t.sent(write));
          await pause(REACHES_THE_LOCK_MS);
          // The page holds the rule, so the write has neither landed nor removed anything.
          expect(saved.state.ended).toBe(false);
        });
        await t.evaluate();
        await saved!.done;
        const rows = await t.rowsOf();
        expect(rows.map((row) => row.record_id)).toEqual(level === null ? [] : ids);
        expect(new Set(rows.map((row) => row.access_level))).toEqual(new Set(level === null ? [] : [level]));
      }, 60_000);

      it.each(WRITES)('a page that meets a rule being %s writes nothing for the rule as it was', async (_what, write, level) => {
        await boot();
        const ids = await t.deals(20);
        await t.rule({ access_level: 'edit' });
        let release!: () => void;
        const released = new Promise<void>((resolve) => { release = resolve; });
        let written!: () => void;
        const inFlight = new Promise<void>((resolve) => { written = resolve; });
        const saved = watched(other.ql.transaction(async () => { await write(); written(); await released; }, SYSTEM as never));
        await inFlight;
        const pass = watched(t.evaluate());
        await pause(REACHES_THE_LOCK_MS);
        expect(pass.state.ended).toBe(false);
        expect(await t.rowsOf()).toEqual([]);
        release();
        await Promise.all([saved.done, pass.done]);
        expect((await t.rowsOf()).map((row) => [row.record_id, row.access_level])).toEqual(level === null ? [] : ids.map((id) => [id, level]));
      }, 60_000);

      it('a declared rule that was never switched is ordered by its row in sys_sharing_rule_pass', async () => {
        await boot({ declared: [declaredRule()] });
        await t.deals(450);
        expect(await t.read('sys_metadata_activation')).toEqual([]);
        let saved: ReturnType<typeof watched<void>> | undefined;
        t.one.atRecordLock('after', async () => {
          saved = watched(t.sent(() => other.ql.insert('sys_metadata_activation',
            { id: 'act_1', metadata_type: 'sharing_rule', name: DECLARED, active: false }, { context: SYSTEM } as never)));
          await pause(REACHES_THE_LOCK_MS);
          expect(saved.state.ended).toBe(false);
        });
        await t.evaluate(t.one, DECLARED);
        await saved!.done;
        expect(await t.rowsOf(DECLARED)).toEqual([]);
        expect(await owed(DECLARED)).toBe(false);
      }, 60_000);

      it('and a page that finds that row removed puts it back before it writes', async () => {
        await boot({ declared: [declaredRule()] });
        await t.deals(450);
        let saved: ReturnType<typeof watched<void>> | undefined;
        t.one.atRecordLock('after', async () => {
          // As the start of a server that does not declare the rule does, between two pages.
          t.one.atRuleLock(() => other.driver.deleteMany('sys_sharing_rule_pass', { object: 'sys_sharing_rule_pass', where: { rule: DECLARED } } as never));
          t.one.atRecordLock('after', async () => {
            saved = watched(t.sent(() => other.ql.insert('sys_metadata_activation',
              { id: 'act_1', metadata_type: 'sharing_rule', name: DECLARED, active: false }, { context: SYSTEM } as never)));
            await pause(REACHES_THE_LOCK_MS);
            expect(saved.state.ended).toBe(false);
          });
        });
        await t.evaluate(t.one, DECLARED);
        await saved!.done;
        expect(await t.rowsOf(DECLARED)).toEqual([]);
        expect(await t.read('sys_sharing_rule_pass', { rule: DECLARED })).toHaveLength(1);
      }, 60_000);
    });

    describe('a second save on the server that runs the pass of the first', () => {
      const OTHER_RULE = 'srule_other';
      it.each([
        ['the same rule', RULE, { recipient_type: 'business_unit' }],
        ['another rule for a unit', OTHER_RULE, { recipient_type: 'business_unit' }],
        ['a rule for a person', OTHER_RULE, { recipient_type: 'user', recipient_id: 'u_x' }],
      ])('%s: neither waits for the other', async (_what, second, recipient) => {
        await boot();
        const ids = await t.deals(450);
        await t.rule();
        if (second !== RULE) await t.rule({ id: second, name: 'other', label: 'Other', ...recipient });
        await t.evaluate();
        await t.evaluate(t.one, second);
        const save = (id: string, access_level: string) =>
          t.one.ql.update('sys_sharing_rule', { id, access_level }, { context: SYSTEM } as never);
        // Started beside the pass and not in it: there it would join the transaction of the page.
        let begin!: () => void;
        const begun = new Promise<void>((resolve) => { begin = resolve; });
        t.one.atRecordLock('before', async () => { begin(); await pause(REACHES_THE_LOCK_MS); });
        const started = Date.now();
        const first = save(RULE, 'edit');
        await begun;
        await Promise.all([first, save(second, second === RULE ? 'read' : 'edit')]);
        expect(Date.now() - started).toBeLessThan(8_000);

        const level = second === RULE ? 'read' : 'edit';
        expect((await t.rowsOf()).map((row) => [row.record_id, row.access_level])).toEqual(ids.map((id) => [id, level]));
        expect(new Set((await t.rowsOf(second)).map((row) => row.access_level))).toEqual(new Set([level]));
        expect(t.one.log.filter((line) => /did not finish|failed/.test(JSON.stringify(line)))).toEqual([]);
        expect(await owed()).toBe(false);
      }, 90_000);
    });

    describe('a statement the database refuses in the rule write', () => {
      /** The table `object` is stored in is gone, so the database refuses every statement on it. */
      const drop = (object: string) => (t.one.driver as any).execute(`DROP TABLE ${object}`);
      /** No pass follows the write, so what stands is what the write itself stored. */
      const noPassFollows = () => { other.rules.evaluateRule = async () => { throw new Error('the process stops here'); }; };

      it('for the audit entry: the rule write and its removal are stored', async () => {
        await boot();
        await t.deals(3);
        await t.rule();
        await t.evaluate();
        const text = (name: string) => ({ name, type: 'text', label: name });
        // Known to the server, and never created in the database.
        other.ql.registerObject({
          name: 'sys_audit_log', label: 'Audit', isSystem: true, systemFields: { tenant: false },
          fields: Object.fromEntries(['action', 'user_id', 'actor', 'object_name', 'tenant_id', 'metadata'].map((name) => [name, text(name)])),
        } as never);
        noPassFollows();
        await saveRule({ active: false });
        expect(other.log.filter((line) => JSON.stringify(line).includes('the audit entry for 3 row(s)'))).toHaveLength(1);
        expect((await t.read('sys_sharing_rule'))[0]!.active).toBeFalsy();
        expect(await t.rowsOf()).toEqual([]);
      }, 60_000);

      it('before the removal: both are stored or neither is', async () => {
        await boot();
        await t.deals(3);
        await t.rule();
        await t.evaluate();
        await drop('sys_sharing_rule_pass');
        noPassFollows();
        await saveRule({ active: false }).catch(() => {});
        const on = Boolean((await t.read('sys_sharing_rule'))[0]!.active);
        expect(await t.rowsOf()).toHaveLength(on ? 3 : 0);
      }, 60_000);
    });

    it('two servers that run the rule at once store one row for each record', async () => {
      await boot();
      const ids = await t.deals(450);
      await t.rule();
      await Promise.all([t.evaluate(), t.evaluate(other)]);
      expect(await recordsOf()).toEqual(ids);
    }, 60_000);
  });
}
