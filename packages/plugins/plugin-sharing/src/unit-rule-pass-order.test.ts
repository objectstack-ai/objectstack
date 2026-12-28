// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0170 D5; "No pass before its order"] What writes unit rows, a pass or the write
 * of a record (pair 3), against another writer, with the interleaving forced: two servers, each
 * with its own engine and connections, over one database.
 *
 * ## The databases
 *
 * The SQLite cell always runs. The PostgreSQL and MySQL cells run where
 * `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` is set and are named skips
 * otherwise; CI sets both in the `Temporal Conformance (live PG + MySQL)` job.
 *
 * On PostgreSQL and MySQL a writer that meets a page waits for it. SQLite has one
 * lock for the file: the writer is refused at once and sends its write
 * again, and to a page every record is held while anyone writes.
 *
 * ## No case may measure the machine
 *
 * These run on a shared runner that can stand still for seconds. So nothing here
 * expects a thing to have happened within a time: a case waits for the event itself
 * ({@link until}, {@link watched}). A pause stands only where a slow machine can make
 * the case prove less and never make it fail: before "it has not ended yet".
 * {@link NOT_COMING_MS} is no measure either: it ends a wait for what never comes.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { afterEach, describe, expect, it } from 'vitest';
import { DEAL, deferred, ORG, SYSTEM } from './__tests__/rule-pass.testkit.js';
import {
  bootUnitDatabase, DATABASES, DECLARED, declaredRule, pause, RULE, UNIT, type UnitDatabase, type UnitDatabaseOptions, type UnitServer,
} from './__tests__/unit-rule-pass.testkit.js';

/** Long enough for a statement to reach the database and wait there. */
const REACHES_THE_LOCK_MS = 200;
/** What has not come by then waits for something that waits for it: the case fails, and says so. */
const NOT_COMING_MS = 30_000;

/** A promise, and whether it has ended. */
function watched<T>(promise: Promise<T>) {
  const state = { ended: false };
  const done = promise.finally(() => { state.ended = true; });
  done.catch(() => {});
  return { state, done };
}

type Watched = ReturnType<typeof watched>;

/** Ask until `holds`, or until `work` has ended, after which it never will. The expectation that follows says which. */
async function until(holds: () => Promise<boolean>, work: Watched): Promise<void> {
  for (;;) {
    const { ended } = work.state;
    if (await holds() || ended) return;
    await pause(20);
  }
}

/** `event`, or an error that names it once it is not coming. */
async function coming(what: string, event: Promise<unknown>): Promise<void> {
  let timer!: ReturnType<typeof setTimeout>;
  const never = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`never came: ${what}`)), NOT_COMING_MS); });
  try {
    await Promise.race([event, never]);
  } finally {
    clearTimeout(timer);
  }
}

for (const database of DATABASES) {
  describe.skipIf(!database.url)(`[ADR-0170 D5] a pass of a unit rule beside another writer · ${database.id}`, () => {
    let t: UnitDatabase;
    let other: UnitServer;
    const waits = database.id !== 'sqlite';
    const boot = async (options: UnitDatabaseOptions = {}) => {
      // Longer than the product's own patience, which a stalled runner can use up between two statements of a case.
      t = await bootUnitDatabase(database, { patienceMs: NOT_COMING_MS, ...options });
      other = await t.boot();
      await t.unit(3);
    };
    afterEach(async () => { await t?.close(); });

    const recordsOf = async (rule = RULE) => (await t.rowsOf(rule)).map((row) => row.record_id);
    const recordsAre = async (ids: readonly string[]) => JSON.stringify(await recordsOf()) === JSON.stringify(ids);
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
          const others = ids.filter((id) => id !== heldId);
          await until(() => recordsAre(others), pass);
          expect(await recordsOf()).toEqual(others);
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

    /**
     * What "waits" means. The passes a server runs after its rule writes run one after
     * another, so the second save's pass begins once the first's has ended, and that is no
     * fault. ⛔ The WRITE of the second save may not wait for that pass: it holds its rule,
     * or on SQLite the file, and the pass may be waiting for just that, so both would stand
     * until the pass runs out of patience.
     *
     * The write may meet the page in flight, never the pass:
     *  - the same rule: on PostgreSQL and MySQL the page holds the rule's row, on SQLite the file;
     *  - another rule, for a unit or for a person: on PostgreSQL and MySQL the page holds nothing
     *    of it, on SQLite the file.
     * So in every row and on every database it is stored before the pass begins its next page.
     * And the first save ends although the second's pass has not begun.
     */
    describe('two writes of one rule', () => {
      /** The rule before both, each write, and the unit and level of the row stored between them; what is left of that row. */
      const BOTH: Record<string, { before?: Record<string, unknown>; first: Record<string, unknown>; second: Record<string, unknown>; unit?: string; level?: string; left?: string }> = {
        'on, then off': { before: { active: false }, first: { active: true }, second: { active: false } },
        'to another unit, then to a third': { first: { recipient_id: 'bu_2' }, second: { recipient_id: 'bu_3' }, unit: 'bu_2' },
        'to another unit, then back': { first: { recipient_id: 'bu_2' }, second: { recipient_id: UNIT }, unit: 'bu_2' },
        'to another condition, then back': { first: { criteria_json: '{"stage":"closed"}' }, second: { criteria_json: '{"stage":"open"}' } },
        'raised, then lowered': { first: { access_level: 'edit' }, second: { access_level: 'read' }, level: 'edit', left: 'read' },
      };
      const HOW = {
        'by its id': (data: Record<string, unknown>) => t.one.ql.update('sys_sharing_rule', { id: RULE, ...data }, { context: SYSTEM } as never),
        'by a condition': (data: Record<string, unknown>) =>
          t.one.ql.update('sys_sharing_rule', data, { where: { object_name: DEAL }, multi: true, context: SYSTEM } as never),
      };
      const bootTwo = async (before?: Record<string, unknown>) => {
        await boot();
        // What the writes alone leave: no pass follows them.
        for (const server of [t.one, other]) server.ql.unregisterHooksByPackage(server.modules.RULE_REBIND_TRIGGER_PACKAGE);
        await t.unit(1, 'bu_2');
        await t.unit(1, 'bu_3');
        await t.deals(1);
        await t.rule(before);
      };

      it.each(Object.keys(BOTH).flatMap((what) => (Object.keys(HOW) as Array<keyof typeof HOW>).map((how) => [what, how] as const)))(
        '%s, the second %s: it withdraws what the first gave', async (what, how) => {
          const { before, first, second, unit = UNIT, level = 'read', left } = BOTH[what]!;
          await bootTwo(before);
          let release!: () => void;
          const released = new Promise<void>((resolve) => { release = resolve; });
          let written!: () => void;
          const inFlight = new Promise<void>((resolve) => { written = resolve; });
          const one = watched(other.ql.transaction(async () => {
            await saveRule(first);
            // As a save stores it under the rule as it is now.
            await other.ql.insert('sys_record_share', {
              id: 'share_1', object_name: DEAL, record_id: 'd00000', recipient_type: 'business_unit', recipient_id: unit,
              access_level: level, source: 'rule', source_id: RULE, organization_id: ORG,
            } as never, { context: SYSTEM } as never);
            written();
            await released;
          }, SYSTEM as never));
          await Promise.race([inFlight, one.done]);
          // It reads the rule as it was before the first write, and waits for that one with its own.
          const two = watched(t.sent(() => HOW[how]({ ...second, label: 'Second' })));
          await pause(REACHES_THE_LOCK_MS);
          expect(two.state.ended).toBe(false);
          release();
          await one.done;
          await two.done;
          expect((await t.read('sys_sharing_rule', { id: RULE }))[0]).toMatchObject({ label: 'Second' });
          expect((await t.rowsOf()).map((row) => row.access_level)).toEqual(left ? [left] : []);
        }, 60_000,
      );

      it.each([
        ['an update', () => saveRule({ active: false })],
        ['a delete', () => other.ql.delete('sys_sharing_rule', { where: { id: RULE }, context: SYSTEM } as never)],
      ])('%s fails when the stored rule cannot be read under its lock, and changes nothing', async (_what, write) => {
        await bootTwo();
        await t.evaluate();
        const [rule, rows] = [await t.read('sys_sharing_rule'), await t.rowsOf()];
        expect(rows).toHaveLength(1);
        const driver = other.driver as any;
        const find = driver.find.bind(driver);
        driver.find = async (object: string, query: unknown, options: any) => {
          if (object === 'sys_sharing_rule' && options?.lockRows) throw new Error('refused by the test');
          return find(object, query, options);
        };
        await expect(write()).rejects.toThrow('refused by the test');
        expect([await t.read('sys_sharing_rule'), await t.rowsOf()]).toEqual([rule, rows]);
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

        const order: string[] = [];
        const stuck = deferred();
        const event = (what: string) => {
          const { promise, resolve } = deferred();
          return {
            what, promise,
            happened: () => { order.push(what); resolve(); },
            /** Wait for it. What never comes is put into the order, and the case ends there. */
            awaited: () => coming(what, promise).catch((error: Error) => { order.push(error.message); stuck.resolve(); }),
          };
        };
        const begun = event('the second save has begun');
        const stored = event('the second save is stored');
        const firstEnded = event('the first save has ended');
        const secondEnded = event('the second save has ended');

        // Which of the two saves a call belongs to, its pass included.
        const of = new AsyncLocalStorage<'first' | 'second'>();
        const driver = t.one.driver as unknown as Record<'update' | 'commit' | 'beginTransaction', (...args: any[]) => Promise<unknown>>;
        const { update, commit, beginTransaction } = driver;
        let written: unknown;
        driver.update = (object, id, data, options) => {
          if (of.getStore() === 'second' && object === 'sys_sharing_rule') written = options?.transaction;
          return update.call(driver, object, id, data, options);
        };
        driver.commit = async (transaction) => {
          await commit.call(driver, transaction);
          if (written !== undefined && transaction === written) stored.happened();
        };
        // The first pass begins no further page until the second save is stored.
        driver.beginTransaction = async (...options) => {
          if (of.getStore() === 'first' && order.includes(begun.what)) await stored.awaited();
          return beginTransaction.apply(driver, options);
        };
        // And the second pass does not begin until the first save has ended.
        const evaluate = t.one.rules.evaluateRule.bind(t.one.rules);
        t.one.rules.evaluateRule = async (...args) => {
          if (of.getStore() === 'second') await firstEnded.awaited();
          return evaluate(...args);
        };

        // Started beside the pass and not in it: there it would join the transaction of the page.
        t.one.atRecordLock('before', async () => { begun.happened(); await pause(REACHES_THE_LOCK_MS); });
        const first = of.run('first', () => save(RULE, 'edit')).then(firstEnded.happened);
        await begun.promise;
        const both = Promise.all([first, of.run('second', () => save(second, second === RULE ? 'read' : 'edit')).then(secondEnded.happened)]);
        await Promise.race([both, stuck.promise]);
        expect(order).toEqual([begun, stored, firstEnded, secondEnded].map(({ what }) => what));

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

    describe('pair 3: a rule written while a record is written', () => {
      /** Both writers commit, the record's first or the rule's, and every pass they ask for has ended. */
      const bothOrders = [['the record commits first', true], ['the rule commits first', false]] as const;
      const newRule = () => t.one.ql.insert('sys_sharing_rule', {
        id: RULE, organization_id: ORG, name: 'open_deals', label: 'Open deals', object_name: DEAL,
        criteria_json: JSON.stringify({ stage: 'open' }), recipient_type: 'business_unit', recipient_id: UNIT,
        access_level: 'read', active: true, managed_by: 'admin', customized: false,
      }, { context: SYSTEM } as never);
      /** Run `write` in a transaction of `server` that stays open until `release`. */
      const open = async (server: UnitServer, write: () => Promise<unknown>) => {
        let release!: () => void;
        const released = new Promise<void>((resolve) => { release = resolve; });
        let written!: () => void;
        const ready = new Promise<void>((resolve) => { written = resolve; });
        const ended = watched(server.ql.transaction(async () => { await write(); written(); await released; }, SYSTEM as never));
        await Promise.race([ready, ended.done]);
        return { release: async () => { release(); await ended.done; } };
      };
      const complaints = () => [...t.one.log, ...other.log].filter((line) => line.level === 'error' || /failed/.test(line.message));

      const bootDeals = async (options: UnitDatabaseOptions = {}) => {
        await boot({ recordHooks: true, ...options });
        await t.deals(3);
        await t.deals(3, 'closed', { prefix: 'c' });
      };
      /** d00000 leaves the condition, c00000 enters it, and d99999 is new. */
      const writeRecords = async () => {
        await editRecord('d00000', { stage: 'closed' });
        await editRecord('c00000', { stage: 'open' });
        await other.ql.insert(DEAL, { id: 'd99999', stage: 'open', owner_id: 'u_owner', organization_id: ORG } as never, { context: SYSTEM } as never);
      };
      const OWED = ['c00000', 'd00001', 'd00002', 'd99999'];

      /** A rule is created beside {@link writeRecords}: the rows once both have committed and every pass has ended. */
      const createdBeside = async (recordFirst: boolean) => {
        if (recordFirst) {
          const records = await open(other, writeRecords);
          const rule = watched(t.sent(newRule));
          await pause(REACHES_THE_LOCK_MS);
          await records.release();
          await rule.done;
        } else {
          const rule = await open(t.one, newRule);
          // SQLite lets nobody else write meanwhile.
          const records = watched(t.sent(() => other.ql.transaction(writeRecords, SYSTEM as never)));
          await (waits ? records.done : pause(REACHES_THE_LOCK_MS));
          await rule.release();
          await records.done;
        }
        await Promise.all([t.one.drained(), other.drained()]);
        return recordsOf();
      };

      it.each(bothOrders)('a rule created: the rows are what it owes on the committed records · %s', async (_what, recordFirst) => {
        await bootDeals();
        expect(await createdBeside(recordFirst)).toEqual(OWED);
        expect(complaints()).toEqual([]);
        expect(await owed()).toBe(false);
      }, 60_000);

      it('a rule created while the records are written, and complete before they are', async () => {
        await bootDeals();
        // Written before the rule is there, committed after its pass had to begin.
        const records = await open(other, writeRecords);
        const rule = watched(t.sent(newRule));
        if (waits) {
          await until(() => recordsAre(['d00001', 'd00002']), rule);
          expect(await recordsOf()).toEqual(['d00001', 'd00002']);
        }
        await records.release();
        await rule.done;
        expect(await recordsOf()).toEqual(OWED);
      }, 60_000);

      const CHANGES: ReadonlyArray<readonly [string, () => Promise<unknown>, (ids: string[]) => Array<[string, string]>]> = [
        ['deleted', () => t.one.rules.deleteRule(RULE, SYSTEM), () => []],
        ['switched off', () => t.one.ql.update('sys_sharing_rule', { id: RULE, active: false }, { context: SYSTEM } as never), () => []],
        ['lowered', () => t.one.ql.update('sys_sharing_rule', { id: RULE, access_level: 'read' }, { context: SYSTEM } as never),
          (ids) => ids.map((id) => [id, 'read'])],
      ];
      const rowsNow = async () => (await t.rowsOf()).map((row) => [row.record_id, row.access_level]);

      for (const [what, change, owes] of CHANGES) {
        it.each(bothOrders)(`a rule ${what}: the rows are what is left of it · %s`, async (_what, recordFirst) => {
          await bootDeals();
          await t.rule({ access_level: 'edit' });
          await t.evaluate();
          const [first, second] = recordFirst ? [t.one, other] as const : [other, t.one] as const;
          const writes = new Map<UnitServer, () => Promise<unknown>>([[t.one, change], [other, writeRecords]]);
          // The one that commits last has written before the other commits.
          const last = await open(first, writes.get(first)!);
          const beside = watched(t.sent(() => second.ql.transaction(writes.get(second)!, SYSTEM as never)));
          await Promise.race([beside.done, pause(2 * REACHES_THE_LOCK_MS)]);
          await last.release();
          await beside.done;
          await Promise.all([t.one.drained(), other.drained()]);
          expect(await rowsNow()).toEqual(owes(OWED));
          expect(complaints()).toEqual([]);
        }, 60_000);

        it(`a rule ${what}, with all it sets off, before a record that only enters the condition commits`, async () => {
          await bootDeals();
          await t.rule({ access_level: 'edit' });
          await t.evaluate();
          // It adds a row of its own and touches none that is stored, so the rule's write has nothing of it to wait for.
          const record = await open(other, () => editRecord('c00000', { stage: 'open' }));
          const rule = watched(t.sent(async () => { await change(); await t.one.drained(); }));
          // MySQL's statement waits for the row all the same, and SQLite lets nobody else write.
          if (database.id === 'postgres' && what !== 'lowered') await coming('the end of the rule’s write and its pass', rule.done);
          else await Promise.race([rule.done, pause(10 * REACHES_THE_LOCK_MS)]);
          await record.release();
          await rule.done;
          await Promise.all([t.one.drained(), other.drained()]);
          expect(await rowsNow()).toEqual(owes(['c00000', 'd00000', 'd00001', 'd00002']));
          expect(complaints()).toEqual([]);
        }, 60_000);

        it(`a rule ${what} while the row of a record that was written outside a transaction is being stored`, async () => {
          await bootDeals();
          await t.rule({ access_level: 'edit' });
          await t.evaluate();
          let changed!: ReturnType<typeof watched<void>>;
          // The rules have been read, and the row is not stored yet.
          other.atFirstGrant(async () => {
            const rule = async () => JSON.stringify(await t.read('sys_sharing_rule'));
            const before = await rule();
            changed = watched(t.sent(change));
            // Not until its pass has ended, which waits for this record.
            if (waits) {
              await until(async () => await rule() !== before, changed);
              expect(await rule()).not.toBe(before);
            } else {
              await pause(REACHES_THE_LOCK_MS);
            }
          });
          await editRecord('c00000', { stage: 'open' });
          await changed.done;
          expect(await rowsNow()).toEqual(owes(['c00000', 'd00000', 'd00001', 'd00002']));
          expect(complaints()).toEqual([]);
        }, 60_000);
      }

      it('a record another transaction holds is judged once it is free, and one held for too long leaves the rule owed', async () => {
        if (!waits) return; // There the other transaction holds the file, and the record's own write is refused.
        await bootDeals();
        const hasty = await t.boot({ patienceMs: 1500 });
        await t.rule();
        await t.evaluate();
        // Held between the commit of the write and the read that locks the record, for a while or until the write gives up.
        const saveHeld = async (server: UnitServer, id: string, change: Record<string, unknown> = { owner_id: 'u_holds' }) => {
          const held = deferred();
          let holder!: Awaited<ReturnType<typeof hold>>;
          server.atRecordLock('before', async () => { holder = await hold([id], change); held.resolve(); });
          const saved = watched(server.ql.update(DEAL, { id, stage: 'open' }, { context: SYSTEM } as never));
          await Promise.race([held.promise, saved.done]);
          await (server === hasty ? saved.done : pause(300));
          await holder.release();
          await saved.done;
        };
        await saveHeld(t.one, 'c00000');
        expect(await recordsOf()).toContain('c00000');
        expect(await owed()).toBe(false);

        // The holder takes it out of the condition again, and saw no row of it to remove.
        await saveHeld(t.one, 'c00002', { stage: 'closed' });
        expect(await recordsOf()).not.toContain('c00002');

        expect(complaints()).toEqual([]);
        await saveHeld(hasty, 'c00001');
        expect(hasty.log.filter((line) => line.level === 'error').map((line) => line.message)).toEqual([expect.stringContaining('could not be settled')]);
        expect(await owed()).toBe(true);
      }, 60_000);

      describe.skipIf(!waits)('below read committed', () => {
        /** From here on a transaction gets the server's own level, as if the engine asked for none. */
        const atServersLevel = (server: UnitServer) => {
          const driver = server.driver as unknown as { beginTransaction(options?: Record<string, unknown>): Promise<unknown> };
          const begin = driver.beginTransaction.bind(server.driver);
          // MySQL's own default is repeatable read. PostgreSQL's is not, so an operator has raised it.
          driver.beginTransaction = (options) => {
            const { isolationLevel: _asked, ...rest } = options ?? {};
            return begin(database.id === 'postgres' ? { ...rest, isolationLevel: 'repeatable_read' } : rest);
          };
        };

        it.each(bothOrders)('a rule created still gets the rows it owes: the write reads the rules again once it has committed · %s', async (_what, recordFirst) => {
          await bootDeals();
          atServersLevel(t.one);
          atServersLevel(other);
          expect(await createdBeside(recordFirst)).toEqual(OWED);
        }, 60_000);

        /** A record leaves the condition after the first pass of a new rule has read the rule, and before the pass locks the record. */
        const leavesUnderThePass = async (asked: 'read committed' | 'the server’s own') => {
          await boot({ recordHooks: true });
          await t.deals(3);
          if (asked === 'the server’s own') atServersLevel(t.one);
          t.one.atRecordLock('before', () => editRecord('d00000', { stage: 'closed' }));
          await newRule();
          return recordsOf();
        };

        it('the first pass reads the record as it is under its lock, at the level the engine asks for', async () => {
          expect(await leavesUnderThePass('read committed')).toEqual(['d00001', 'd00002']);
        }, 60_000);

        // A record of what the database does, and why the engine asks for a level itself.
        it(`and at the level of the server ${database.id === 'mysql' ? 'it does not' : 'the database refuses the page, which is judged again'}`, async () => {
          expect(await leavesUnderThePass('the server’s own')).toEqual(
            database.id === 'mysql' ? ['d00000', 'd00001', 'd00002'] : ['d00001', 'd00002'],
          );
        }, 60_000);
      });
    });

    describe('a row that is already gone does not end the pass', () => {
      const SHARE = 'sys_record_share';
      const TAKEN = 'shr_1';
      const rowsLeft = async () => (await t.read(SHARE, { source_id: RULE })).map((row) => row.id);
      /** A rule for people with a row for each of three, which a withdrawal removes one at a time. */
      const bootPeople = async () => {
        await boot();
        const [record] = await t.deals(1);
        await t.rule({ recipient_type: 'user', recipient_id: 'u_0' });
        for (const n of [0, 1, 2]) {
          await t.create(SHARE, {
            id: `shr_${n}`, grant_key: `person_${n}`, object_name: DEAL, record_id: record, recipient_type: 'user', recipient_id: `u_${n}`,
            access_level: 'read', source: 'rule', source_id: RULE, organization_id: ORG,
          });
        }
      };
      /** Hold the call that meets `when`, once, until the other server has removed {@link TAKEN}. */
      const takenBefore = (host: object, verb: string, when: (...args: any[]) => boolean) => {
        const calls = host as Record<string, (...args: any[]) => Promise<unknown>>;
        const call = calls[verb]!.bind(host);
        const taken = { yet: false };
        calls[verb] = async (...args) => {
          if (!taken.yet && when(...args)) {
            taken.yet = true;
            expect(await other.driver.delete(SHARE, TAKEN, {} as never)).toBe(true);
          }
          return call(...args);
        };
        return taken;
      };
      const itsDelete = {
        'the engine reads it': () => takenBefore(t.one.ql, 'delete', (object, options) => object === SHARE && options.where.id === TAKEN),
        'the database is told to delete it': () => takenBefore(t.one.driver, 'delete', (object, id) => object === SHARE && id === TAKEN),
      };
      const points = Object.entries(itsDelete);

      it.each(points)('gone before %s: withdrawing the grants of a deleted rule finishes', async (_when, arm) => {
        await bootPeople();
        const taken = arm();
        await t.one.ql.delete('sys_sharing_rule', { where: { id: RULE }, context: SYSTEM } as never);
        expect(taken.yet).toBe(true);
        expect(await rowsLeft()).toEqual([]);
        expect(t.one.log).toEqual([]);
      }, 60_000);

      // On SQLite the other server cannot write while a transaction has read.
      it.skipIf(!waits).each(points)('gone before %s, inside a transaction: it finishes and commits', async (_when, arm) => {
        await bootPeople();
        const taken = arm();
        await t.one.ql.transaction(async () => {
          expect(await t.one.rules.revokeRuleGrants(RULE)).toBe(3);
          await t.one.ql.insert(DEAL, { id: 'after', stage: 'open', owner_id: 'u_owner', organization_id: ORG } as never, { context: SYSTEM } as never);
        }, SYSTEM);
        expect(taken.yet).toBe(true);
        expect(await rowsLeft()).toEqual([]);
        expect(await t.read(DEAL, { id: 'after' })).toHaveLength(1);
      }, 60_000);

      // The next two are what the package's other withdrawals send.
      const deleteByCondition = () =>
        t.one.ql.delete(SHARE, { where: { source: 'rule', source_id: RULE }, multi: true, context: SYSTEM } as never);

      it('gone before a delete by a condition: that delete counts the rows it took and refuses nothing', async () => {
        await bootPeople();
        const taken = takenBefore(t.one.driver, 'deleteMany', (object) => object === SHARE);
        expect(await deleteByCondition()).toBe(2);
        expect(taken.yet).toBe(true);
        expect(await rowsLeft()).toEqual([]);
      }, 60_000);

      it.skipIf(!waits)('and where a hook wants each row, so that the engine reads them first, the hook is told of those it took', async () => {
        await bootPeople();
        const told: unknown[] = [];
        t.one.ql.registerHook('afterDelete', async (ctx: any) => { told.push(ctx.previous.id); }, { object: SHARE } as never);
        // Between that read and the one that locks what is left of the rows.
        const taken = takenBefore(t.one.driver, 'find', (object, _query, options) => object === SHARE && options?.lockRows === true);
        expect(await deleteByCondition()).toBe(2);
        expect(taken.yet).toBe(true);
        expect(await rowsLeft()).toEqual([]);
        expect(told).toEqual(['shr_0', 'shr_2']);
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
