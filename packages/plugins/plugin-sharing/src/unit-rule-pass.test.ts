// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0170 D1, D4] A whole pass of a rule for a business unit stores one row per
 * matching record, whoever is in the unit, goes on from where it stopped, and
 * leaves nothing of the rule beside those rows. On SQLite;
 * `unit-rule-pass-order.test.ts` holds the order against other writers on every
 * database.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { openTransactionKind } from '@objectstack/objectql';
import { RulePassProgress } from './rule-pass-progress.js';
import { RULE_REBIND_TRIGGER_PACKAGE } from './rule-hooks.js';
import { shareGrantKey } from './share-grant-row.js';
import { SharingServicePlugin } from './sharing-plugin.js';
import { RULE_WRITE_OBJECTS } from './unit-rule-rows.js';
import { DEAL, ORG, ORG_B, SYSTEM } from './__tests__/rule-pass.testkit.js';
import {
  bootUnitDatabase, DATABASES, DECLARED, declaredRule, RULE, UNIT, type UnitDatabase, type UnitDatabaseOptions,
} from './__tests__/unit-rule-pass.testkit.js';

let t: UnitDatabase;
const boot = async (options: UnitDatabaseOptions = {}) => { t = await bootUnitDatabase(DATABASES[0]!, options); return t; };
afterEach(async () => { await t?.close(); });

const recordsOf = async (rule = RULE) => (await t.rowsOf(rule)).map((row) => row.record_id);

describe('[ADR-0170 D1] what a pass stores', () => {
  it('1,000 records and a unit of 50 people: 1,000 rows, each naming the unit', async () => {
    await boot();
    await t.unit(50);
    const ids = await t.deals(1000);
    await t.deals(20, 'closed', { prefix: 'x' });
    await t.rule({ access_level: 'edit' });

    const result = await t.evaluate();
    expect(result).toMatchObject({ matchedRecords: 1000, expandedUsers: 50, grantsCreated: 1000, grantsRevoked: 0, grantsRefused: 0 });
    const rows = await t.rowsOf();
    expect(rows.map((row) => row.record_id)).toEqual(ids);
    for (const row of rows) {
      const parts = {
        object_name: DEAL, record_id: row.record_id, recipient_type: 'business_unit', recipient_id: UNIT, source: 'rule', source_id: RULE,
      };
      expect(row).toMatchObject({ ...parts, access_level: 'edit', organization_id: ORG, reason: 'rule:open_deals', grant_key: shareGrantKey(parts) });
    }
    // Right already: nothing is written, and no record is locked.
    t.one.atRecordLock('before', async () => { throw new Error('a record was locked'); });
    expect(await t.evaluate()).toMatchObject({ matchedRecords: 1000, grantsCreated: 0, grantsUpdated: 0, grantsRevoked: 0 });
  }, 60_000);

  it('a unit nobody is in gives the same rows, and the warning', async () => {
    await boot();
    await t.unit(0);
    await t.deals(3);
    await t.rule({ recipient_type: 'unit_and_subordinates' });
    expect(await t.evaluate()).toMatchObject({ expandedUsers: 0, grantsCreated: 3 });
    expect((await t.rowsOf()).map((row) => [row.recipient_type, row.recipient_id])).toEqual(Array(3).fill(['unit_and_subordinates', UNIT]));
    expect(t.one.log.filter((line) => line.message.includes('expands to NO recipients'))).toHaveLength(1);
  });

  it('puts right what differs: a record that no longer matches, one that is gone, a wrong level, a repeated row', async () => {
    await boot();
    await t.unit(1);
    const [left, gone, wrong, twice, fine] = await t.deals(5);
    await t.rule();
    await t.evaluate();
    const before = await t.rowsOf();
    await t.one.driver.update(DEAL, left!, { stage: 'closed' });
    await t.one.driver.delete(DEAL, gone!);
    await t.one.driver.updateMany('sys_record_share', { object: 'sys_record_share', where: { record_id: wrong } } as never, { access_level: 'edit' });
    await t.create('sys_record_share', { ...before.find((row) => row.record_id === twice), id: 'shr_zz', grant_key: 'other' });

    expect(await t.evaluate()).toMatchObject({ matchedRecords: 3, grantsCreated: 0, grantsUpdated: 1, grantsRevoked: 3 });
    expect(await t.rowsOf()).toEqual(before
      .filter((row) => [wrong, twice, fine].includes(row.record_id))
      .map((row) => (row.record_id === wrong ? { ...row, updated_at: expect.anything() } : row)));
  });

  it('a rule for people is not touched: its rows name people', async () => {
    await boot();
    await t.unit(2);
    await t.deals(2);
    await t.rule({ recipient_type: 'user', recipient_id: 'u_one' });
    await t.evaluate();
    expect((await t.rowsOf()).map((row) => row.recipient_type)).toEqual(['user', 'user']);
  });

  it('a rule on an object that cannot serve rows for a unit is refused, and rows for people do not serve it instead', async () => {
    await boot({ unitRows: false });
    await t.unit(2);
    await t.deals(3);
    await t.rule();
    await t.evaluate();
    expect(await t.rowsOf()).toHaveLength(6);
    const later = await t.boot({ unitRows: true });
    const { supports } = later.driver as unknown as { supports: { fixedReadLeaves: string[] } };
    vi.spyOn(later.driver, 'supports', 'get').mockReturnValue({
      ...supports, fixedReadLeaves: supports.fixedReadLeaves.filter((leaf) => leaf !== 'UnitSharedRecordIds'),
    } as never);
    await expect(t.evaluate(later)).rejects.toMatchObject({ code: 'SHARING_NOT_ENABLED', status: 422 });
    expect(await t.rowsOf()).toEqual([]);
    expect((await t.read('sys_sharing_rule_pass'))[0]!.owed).toBeTruthy();
  });

  it('criteria the engine refuses match nothing, and the rows go', async () => {
    await boot();
    await t.unit(1);
    await t.deals(3);
    await t.rule();
    await t.evaluate();
    await t.one.driver.update('sys_sharing_rule', RULE, { criteria_json: JSON.stringify({ no_such_field: 1 }) });
    expect(await t.evaluate()).toMatchObject({ matchedRecords: 0, grantsRevoked: 3 });
    expect(await t.rowsOf()).toEqual([]);
  });

  it.each([
    ['a lock another transaction holds', { code: 'LOCK_CONFLICT' }],
    ['a row another pass has just written', { code: 'SQLITE_CONSTRAINT_UNIQUE' }],
    ['a file another process writes', { code: 'SQLITE_BUSY_SNAPSHOT' }],
  ])('a page the database refused for %s is done again', async (_what, refusal) => {
    await boot();
    await t.unit(1);
    const ids = await t.deals(3);
    await t.rule();
    let refused = 0;
    t.one.atFirstGrant(async () => {
      refused += 1;
      throw Object.assign(new Error('refused in this test'), refusal);
    });
    expect(await t.evaluate()).toMatchObject({ grantsCreated: 3 });
    expect(refused).toBe(1);
    expect(await recordsOf()).toEqual(ids);
  });

  it('a read that fails removes nothing and leaves the rule owed', async () => {
    await boot();
    await t.unit(1);
    await t.deals(3);
    await t.rule();
    await t.evaluate();
    t.one.faults.read = (object) => object === DEAL;
    await expect(t.evaluate()).rejects.toThrow(/unreadable/);
    expect(await t.rowsOf()).toHaveLength(3);
    expect((await t.read('sys_sharing_rule_pass'))[0]!.owed).toBeTruthy();
  });
});

describe('[ADR-0170 P2] rows stored for people before', () => {
  it('go once the rows naming the unit are all there, and not while the pass is unfinished', async () => {
    await boot({ unitRows: false });
    await t.unit(4);
    await t.deals(30);
    await t.rule();
    await t.evaluate();
    expect(await t.rowsOf()).toHaveLength(120);

    const later = await t.boot({ unitRows: true });
    later.atRecordLock('after', async () => { throw new Error('the process stops here'); });
    await expect(t.evaluate(later)).rejects.toThrow('the process stops here');
    expect((await t.rowsOf()).filter((row) => row.recipient_type === 'user')).toHaveLength(120);

    expect(await t.evaluate(later)).toMatchObject({ grantsCreated: 30, grantsRevoked: 120 });
    expect((await t.rowsOf()).map((row) => row.recipient_type)).toEqual(Array(30).fill('business_unit'));
  });

  it('a place an unfinished pass kept for rows of people is not one to go on from', async () => {
    await boot({ unitRows: false });
    await t.unit(1);
    const ids = await t.deals(4);
    await t.rule();
    // What a pass of today that stopped after the second record leaves.
    const passes = new RulePassProgress(t.one.ql as never);
    const real = passes.begin.bind(passes);
    const versions: string[] = [];
    passes.begin = (rule, version, options) => { versions.push(version); return real(rule, version, options); };
    t.one.rules.keepRulePasses(passes);
    await t.evaluate();
    await t.one.driver.updateMany('sys_sharing_rule_pass', { object: 'sys_sharing_rule_pass', where: { rule: RULE } } as never, {
      owed: true, version: versions[0], settled_through: ids[1],
    });

    const later = await t.boot({ unitRows: true });
    const resumed: string[] = [];
    await later.rules.evaluateRule(RULE, SYSTEM, { onResumed: () => resumed.push('yes') });
    expect(resumed).toEqual([]);
    expect((await t.rowsOf()).map((row) => [row.record_id, row.recipient_type])).toEqual(ids.map((id) => [id, 'business_unit']));
  });
});

describe('a pass that is stopped', () => {
  it('goes on from its place at the next start and ends with the same rows', async () => {
    await boot();
    await t.unit(1);
    const ids = await t.deals(2500);
    await t.rule();
    // The second page of 1,000 never gets its locks.
    let pages = 0;
    const stop = async (): Promise<void> => {
      pages += 1;
      if (pages === 7) throw new Error('the process stops here');
      t.one.atRecordLock('before', stop);
    };
    t.one.atRecordLock('before', stop);
    await expect(t.evaluate()).rejects.toThrow('the process stops here');
    const [place] = await t.read('sys_sharing_rule_pass');
    expect(place).toMatchObject({ rule: RULE, settled_through: ids[999] });
    expect((await recordsOf()).length).toBeLessThan(ids.length);

    const later = await t.boot();
    const resumed: string[] = [];
    const result = await later.rules.evaluateRule(RULE, SYSTEM, { onResumed: () => resumed.push('yes') });
    expect(resumed).toEqual(['yes']);
    expect(result.matchedRecords).toBe(1500);
    expect(await recordsOf()).toEqual(ids);
    expect((await t.read('sys_sharing_rule_pass'))[0]).toMatchObject({ settled_through: null });
  }, 60_000);
});

describe('a declared rule', () => {
  it('writes the row of each record in the record’s organization, and one caller’s organization alone when asked for it', async () => {
    await boot({ declared: [declaredRule()], organizations: [ORG, ORG_B] });
    await t.unit(1);
    const a = await t.deals(3);
    const b = await t.deals(2, 'open', { prefix: 'e', organization: ORG_B });
    await t.deals(2, 'open', { prefix: 'f', organization: 'org_elsewhere' });

    const admin = { userId: 'u_admin', tenantId: ORG_B, positions: [], permissions: [], systemPermissions: ['manage_sharing'] };
    await t.one.rules.evaluateRule(DECLARED, admin as never);
    expect((await t.rowsOf(DECLARED)).map((row) => [row.record_id, row.organization_id])).toEqual(b.map((id) => [id, ORG_B]));
    // The row that orders the rule is there, also for a pass that keeps no place in it.
    expect((await t.read('sys_sharing_rule_pass')).map((row) => row.rule)).toEqual([DECLARED]);
    await t.evaluate(t.one, DECLARED);
    expect((await t.rowsOf(DECLARED)).map((row) => [row.record_id, row.organization_id])).toEqual([
      ...a.map((id) => [id, ORG]), ...b.map((id) => [id, ORG_B]),
    ]);
  });

  it('runs by halves as the start does: the half that revokes writes no row', async () => {
    await boot({ declared: [declaredRule()] });
    await t.unit(1);
    const ids = await t.deals(3);
    await t.evaluate(t.one, DECLARED);
    await t.one.driver.update(DEAL, ids[0]!, { stage: 'closed' });
    await t.deals(2, 'open', { prefix: 'n' });

    expect(await t.one.rules.reconcileDeclaredRule(DECLARED, { half: 'revoke' })).toMatchObject({ grantsRevoked: 1, grantsCreated: 0 });
    expect(await t.one.rules.reconcileDeclaredRule(DECLARED, { half: 'grant' })).toMatchObject({ grantsRevoked: 0, grantsCreated: 2 });
    expect(await t.rowsOf(DECLARED)).toHaveLength(4);
  });

  it('a half that fails leaves the rule owed', async () => {
    await boot({ declared: [declaredRule()] });
    await t.unit(1);
    await t.deals(3);
    await t.evaluate(t.one, DECLARED);
    expect((await t.read('sys_sharing_rule_pass'))[0]!.owed).toBeFalsy();
    t.one.faults.read = (object) => object === DEAL;
    await expect(t.one.rules.reconcileDeclaredRule(DECLARED, { half: 'revoke' })).rejects.toThrow(/unreadable/);
    expect((await t.read('sys_sharing_rule_pass'))[0]!.owed).toBeTruthy();
  });

  it('stays owed when its row was removed under the pass and the pass then fails', async () => {
    await boot({ declared: [declaredRule()] });
    await t.unit(1);
    await t.deals(450);
    const other = await t.boot();
    t.one.atRecordLock('after', async () => {
      t.one.atRuleLock(() => other.driver.deleteMany('sys_sharing_rule_pass', { object: 'sys_sharing_rule_pass', where: { rule: DECLARED } } as never));
      t.one.atRecordLock('after', async () => { throw new Error('the process stops here'); });
    });
    await expect(t.evaluate(t.one, DECLARED)).rejects.toThrow('the process stops here');
    expect((await t.rowsOf(DECLARED)).length).toBeLessThan(450);
    expect((await t.read('sys_sharing_rule_pass')).map((row) => Boolean(row.owed))).toEqual([true]);
  });

  it('a check of its recipients at start leaves its rows alone', async () => {
    await boot({ declared: [declaredRule()] });
    await t.unit(0);
    await t.deals(3);
    await t.evaluate(t.one, DECLARED);
    expect(await t.one.rules.withdrawDeclaredRuleGrantsFromRetiredRecipients(DECLARED)).toBe(0);
    expect(await t.rowsOf(DECLARED)).toHaveLength(3);
  });
});

describe('[ADR-0170 D5] a write of the rule', () => {
  const objectsAsked = () => {
    const asked = new Set<string>();
    for (const entries of ((t.one.ql as any).hooks as Map<string, Array<any>>).values()) {
      for (const entry of entries) if (entry.requireTransaction) asked.add(String(entry.object));
    }
    return [...asked].sort();
  };

  it('asks for a transaction on the two tables a rule is written in, and on no other', async () => {
    await boot();
    expect(objectsAsked()).toEqual([...RULE_WRITE_OBJECTS].sort());
    await t.close();
    await boot({ unitRows: false });
    expect(objectsAsked()).toEqual([]);
  });

  /** The statements the driver was asked for on the grants while `write` ran. */
  const statements = async (write: () => Promise<unknown>) => {
    const seen: string[] = [];
    const driver = t.one.driver as any;
    for (const verb of ['deleteMany', 'updateMany', 'delete', 'update', 'create', 'bulkCreate'] as const) {
      const real = driver[verb].bind(driver);
      driver[verb] = (object: string, ...rest: any[]) => {
        if (object === 'sys_record_share') seen.push(verb === 'deleteMany' || verb === 'updateMany' ? `${verb} ${JSON.stringify(rest[0].where)}` : verb);
        return real(object, ...rest);
      };
    }
    await write();
    return seen;
  };

  it.each([
    ['deleted', () => t.one.rules.deleteRule(RULE, SYSTEM), []],
    ['switched off', () => t.one.ql.update('sys_sharing_rule', { id: RULE, active: false }, { context: SYSTEM } as never), []],
  ] as const)('%s: one statement keyed by the rule', async (_what, write, left) => {
    await boot();
    await t.unit(1);
    await t.deals(300);
    await t.rule();
    await t.evaluate();
    const seen = await statements(write);
    expect(seen[0]).toBe(`deleteMany ${JSON.stringify({ source: 'rule', source_id: RULE })}`);
    expect(seen.filter((s) => !s.startsWith('deleteMany {"source":"rule","source_id"'))).toEqual([]);
    expect(await recordsOf()).toEqual(left);
  });

  it('a lowered level is one update, a raised one and a new label change no row in the write', async () => {
    await boot();
    await t.unit(1);
    await t.deals(300);
    await t.rule({ access_level: 'edit' });
    await t.evaluate();
    const save = (data: Record<string, unknown>) => () => t.one.ql.update('sys_sharing_rule', { id: RULE, ...data }, { context: SYSTEM } as never);
    const lowered = await statements(save({ access_level: 'read' }));
    expect(lowered).toEqual([`updateMany ${JSON.stringify({ source: 'rule', source_id: RULE, access_level: { $ne: 'read' } })}`]);
    expect(new Set((await t.rowsOf()).map((row) => row.access_level))).toEqual(new Set(['read']));
    const ids = (await t.rowsOf()).map((row) => row.id);

    expect(await statements(save({ label: 'Another label' }))).toEqual([]);
    const keyedByTheRule = `updateMany {"source":"rule"`;
    expect((await statements(save({ access_level: 'edit' }))).filter((s) => s.startsWith(keyedByTheRule))).toEqual([]);
    const raised = await t.rowsOf();
    expect(new Set(raised.map((row) => row.access_level))).toEqual(new Set(['edit']));
    expect(raised.map((row) => row.id)).toEqual(ids);
  });

  it('a rule that gives something else loses its rows in the write and gets the new ones after it', async () => {
    await boot();
    await t.unit(1);
    await t.unit(1, 'bu_other');
    await t.deals(3);
    const closed = await t.deals(2, 'closed', { prefix: 'x' });
    await t.rule();
    await t.evaluate();
    await t.one.ql.update('sys_sharing_rule', { id: RULE, recipient_id: 'bu_other', criteria_json: JSON.stringify({ stage: 'closed' }) }, { context: SYSTEM } as never);
    expect((await t.rowsOf()).map((row) => [row.record_id, row.recipient_id])).toEqual(closed.map((id) => [id, 'bu_other']));
  });

  it('a save runs one pass, after the commit', async () => {
    await boot();
    await t.unit(1);
    await t.deals(3);
    await t.rule();
    await t.evaluate();
    const passes = new RulePassProgress(t.one.ql as never);
    const begun: string[] = [];
    const real = passes.begin.bind(passes);
    passes.begin = (rule, version, options) => { begun.push(rule); return real(rule, version, options); };
    t.one.rules.keepRulePasses(passes);
    await t.one.ql.update('sys_sharing_rule', { id: RULE, access_level: 'edit' }, { context: SYSTEM } as never);
    expect(begun).toEqual([RULE]);
    expect((await t.rowsOf()).map((row) => row.access_level)).toEqual(['edit', 'edit', 'edit']);
  });

  it('that changes what the rule gives owes it a pass, and one that does not keeps the place of an unfinished pass', async () => {
    await boot();
    await t.unit(1);
    const ids = await t.deals(3);
    await t.rule();
    await t.evaluate();
    // The server stops after the commit, before the pass begins.
    t.one.rules.evaluateRule = async () => { throw new Error('the process stops here'); };
    const save = (data: Record<string, unknown>) => t.one.ql.update('sys_sharing_rule', { id: RULE, ...data }, { context: SYSTEM } as never);
    const pass = async () => (await t.read('sys_sharing_rule_pass'))[0]!;
    expect((await pass()).owed).toBeFalsy();
    await save({ access_level: 'edit' });
    expect((await pass()).owed).toBeTruthy();

    await t.one.driver.updateMany('sys_sharing_rule_pass', { object: 'sys_sharing_rule_pass', where: { rule: RULE } } as never, { settled_through: ids[1] });
    await save({ label: 'Another label' });
    expect((await pass()).settled_through).toBe(ids[1]);
  });

  it('a pass of a rule that is off removes nothing once the rule is on again', async () => {
    await boot();
    await t.unit(1);
    await t.deals(3);
    await t.rule();
    await t.evaluate();
    await t.one.driver.update('sys_sharing_rule', RULE, { active: false });
    const other = await t.boot();
    t.one.atRecordLock('before', () => other.driver.update('sys_sharing_rule', RULE, { active: true }));
    expect(await t.evaluate()).toMatchObject({ grantsRevoked: 0 });
    expect(await t.rowsOf()).toHaveLength(3);
  });

  it('a pass that finds the rule changed writes nothing and leaves it owed', async () => {
    await boot();
    await t.unit(1);
    await t.deals(3);
    await t.rule();
    const other = await t.boot();
    // Straight to the store, so nothing but the pass itself can say what is still to be done.
    t.one.atRecordLock('before', () => other.driver.update('sys_sharing_rule', RULE, { access_level: 'edit' }));
    expect(await t.evaluate()).toMatchObject({ grantsCreated: 0 });
    expect(await t.rowsOf()).toEqual([]);
    expect((await t.read('sys_sharing_rule_pass'))[0]!.owed).toBeTruthy();
  });

  it('one audit entry says which rule lost its rows, how many, and who did it', async () => {
    await boot();
    await t.unit(1);
    await t.deals(300);
    await t.rule();
    await t.evaluate();
    await t.keepAnAuditTrail();
    await t.one.ql.delete('sys_sharing_rule', { where: { id: RULE }, context: { isSystem: true, userId: 'u_admin', positions: [], permissions: [] } } as never);
    const entries = await t.read('sys_audit_log');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ action: 'delete', object_name: 'sys_record_share', user_id: 'u_admin', tenant_id: ORG });
    expect(JSON.parse(entries[0]!.metadata)).toEqual({
      event: 'sharing_rule.rows_removed', rule: RULE, name: 'open_deals', reason: 'deleted', removed: 300,
    });
  });

  it('a lowered level leaves an entry too, and an entry the store refuses does not fail the rule write', async () => {
    await boot();
    await t.unit(1);
    await t.deals(3);
    await t.rule({ access_level: 'edit' });
    await t.evaluate();
    await t.keepAnAuditTrail();
    const save = (data: Record<string, unknown>) => t.one.ql.update('sys_sharing_rule', { id: RULE, ...data }, { context: SYSTEM } as never);
    await save({ access_level: 'read' });
    const entries = await t.read('sys_audit_log');
    expect(entries.map((entry) => [entry.action, JSON.parse(entry.metadata)])).toEqual([['update', {
      event: 'sharing_rule.rows_lowered', rule: RULE, name: 'open_deals', reason: 'lowered to read', lowered: 3,
    }]]);

    const driver = t.one.driver as any;
    const create = driver.create.bind(driver);
    driver.create = async (object: string, ...rest: any[]) => {
      if (object === 'sys_audit_log') throw new Error('the trail is full');
      return create(object, ...rest);
    };
    await save({ active: false });
    expect(await t.rowsOf()).toEqual([]);
    expect(await t.read('sys_audit_log')).toHaveLength(1);
    expect(t.one.log.some((line) => JSON.stringify(line).includes('the audit entry for 3 row(s)'))).toBe(true);
  });

  it('a pass that fails between two groups of person rows leaves an entry for those that are gone', async () => {
    await boot();
    await t.unit(1);
    const [record] = await t.deals(1);
    await t.rule();
    await t.keepAnAuditTrail();
    const people = Array.from({ length: 1500 }, (_, i) => ({
      id: `shr_p${i}`, grant_key: `p${i}`, object_name: DEAL, record_id: record, recipient_type: 'user', recipient_id: `u_${i}`,
      access_level: 'read', source: 'rule', source_id: RULE, organization_id: ORG,
    }));
    for (let i = 0; i < people.length; i += 100) await t.one.driver.bulkCreate('sys_record_share', people.slice(i, i + 100) as never);
    const driver = t.one.driver as any;
    const real = driver.deleteMany.bind(driver);
    let groups = 0;
    driver.deleteMany = async (object: string, ...rest: any[]) => {
      if (object === 'sys_record_share' && (groups += 1) === 2) throw new Error('the removal failed');
      return real(object, ...rest);
    };
    await expect(t.evaluate()).rejects.toThrow('the removal failed');
    const removals = async () => (await t.read('sys_audit_log')).map((entry) => JSON.parse(entry.metadata).removed);
    expect(await removals()).toEqual([1000]);
    await t.evaluate();
    expect((await removals()).sort()).toEqual([1000, 500]);
    expect(await t.rowsOf()).toHaveLength(1);
  });

  it('many person rows go from one record to a later one, and what is behind the removal or on another object goes too', async () => {
    await boot();
    await t.unit(1);
    const records = (await t.deals(3)).sort();
    await t.rule();
    const row = (i: number, record: string) => ({
      id: `shr_p${i}`, grant_key: `p${i}`, object_name: DEAL, record_id: record, recipient_type: 'user', recipient_id: `u_${i}`,
      access_level: 'read', source: 'rule', source_id: RULE, organization_id: ORG,
    });
    const driver = t.one.driver as any;
    for (let i = 0; i < 18_000; i += 100) {
      await driver.bulkCreate('sys_record_share', Array.from({ length: 100 }, (_, n) => row(i + n, records[Math.floor(i / 6_000)]!)));
    }
    await driver.create('sys_record_share', { ...row(18_001, records[0]!), object_name: 'elsewhere', recipient_type: 'business_unit' });
    const real = driver.deleteMany.bind(driver);
    const removed: number[] = [];
    driver.deleteMany = async (object: string, ...rest: any[]) => {
      const count = await real(object, ...rest);
      if (object !== 'sys_record_share') return count;
      expect(rest[0].where).toMatchObject({ source: 'rule', source_id: RULE });
      if (removed.push(count) === 1) await driver.create('sys_record_share', row(18_000, records[0]!), rest[1]);
      return count;
    };
    const find = vi.spyOn(t.one.driver, 'find');
    expect(await t.evaluate()).toMatchObject({ grantsCreated: 3, grantsRevoked: 18_002 });
    // Each look begins behind the last one, so none passes over what is gone already.
    expect(find.mock.calls.filter(([object, query]) => object === 'sys_record_share' && query.offset !== undefined)
      .map(([, query]) => (query.where as any).record_id)).toEqual([undefined, { $gt: records[1] }]);
    // The first 10,000 end on the second record, whose rows go with them.
    expect(removed).toEqual([12_000, 1_000, 1_000, 1_000, 1_000, 1_000, 1_000, 2]);
    expect((await t.rowsOf()).map(({ recipient_type, record_id }) => [recipient_type, record_id]).sort())
      .toEqual(records.map((record) => ['business_unit', record]).sort());
  }, 60_000);

  it('a rule that names a person by the time the removal starts keeps the rows of people', async () => {
    await boot();
    await t.unit(1);
    const [record] = await t.deals(1);
    await t.rule();
    await t.create('sys_record_share', {
      id: 'shr_person', grant_key: 'person', object_name: DEAL, record_id: record, recipient_type: 'user', recipient_id: 'u_one',
      access_level: 'read', source: 'rule', source_id: RULE, organization_id: ORG,
    });
    const real = t.one.driver.find.bind(t.one.driver);
    vi.spyOn(t.one.driver, 'find').mockImplementation(async (object: string, query: any, options: any) => {
      const found = await real(object, query, options);
      if (object === 'sys_record_share' && query.limit === 10_000) await t.one.driver.update('sys_sharing_rule', RULE, { recipient_type: 'user', recipient_id: 'u_one' });
      return found;
    });
    await t.evaluate().catch(() => undefined);
    expect((await t.read('sys_record_share')).map((row: any) => row.id)).toContain('shr_person');
  });

  /** The transaction open on the engine each time a grant is written or removed. */
  const transactionsOfGrants = () => {
    const seen = new Set<string>();
    const ql = t.one.ql as any;
    for (const verb of ['insert', 'delete'] as const) {
      const real = ql[verb].bind(ql);
      ql[verb] = (object: string, ...rest: any[]) => {
        if (object === 'sys_record_share') seen.add(openTransactionKind(ql));
        return real(object, ...rest);
      };
    }
    return seen;
  };

  it('the pass of a rule for people is not held in the transaction of the rule write either', async () => {
    await boot();
    await t.deals(3);
    await t.rule({ recipient_type: 'user', recipient_id: 'u_1' });
    await t.evaluate();
    const seen = transactionsOfGrants();
    const save = (data: Record<string, unknown>) => t.one.ql.update('sys_sharing_rule', { id: RULE, ...data }, { context: SYSTEM } as never);
    await save({ recipient_id: 'u_2' });
    expect((await t.rowsOf()).map((row) => row.recipient_id)).toEqual(['u_2', 'u_2', 'u_2']);
    await t.one.ql.delete('sys_sharing_rule', { where: { id: RULE }, context: SYSTEM } as never);
    expect(await t.rowsOf()).toEqual([]);
    expect([...seen]).toEqual(['none']);
  });

  it('a rule created in a transaction gets its pass after the commit', async () => {
    await boot();
    await t.unit(1);
    const ids = await t.deals(3);
    await t.one.ql.transaction(async () => {
      await t.one.ql.insert('sys_sharing_rule', {
        id: RULE, organization_id: ORG, name: 'open_deals', label: 'Open deals', object_name: DEAL,
        criteria_json: JSON.stringify({ stage: 'open' }), recipient_type: 'business_unit', recipient_id: UNIT,
        access_level: 'read', active: true, managed_by: 'admin', customized: false,
      }, { context: SYSTEM } as never);
      expect(await t.one.ql.find('sys_record_share', { context: SYSTEM } as never)).toEqual([]);
    }, SYSTEM as never);
    expect(await recordsOf()).toEqual(ids);
  });

  it('a rule written before the first pass of a boot has its hooks bound again after the commit, and no pass of its own', async () => {
    await boot();
    await t.unit(1);
    await t.deals(3);
    await t.rule();
    t.one.ql.unregisterHooksByPackage(RULE_REBIND_TRIGGER_PACKAGE);
    const plugin = new SharingServicePlugin() as any;
    plugin.ruleService = t.one.rules;
    const quiet = { debug() {}, info() {}, warn() {}, error() {} };
    plugin.bindRuleRebindTriggers(t.one.ql, { logger: quiet });
    const bound: string[] = [];
    const real = t.one.rules.listRuleHookObjects.bind(t.one.rules);
    t.one.rules.listRuleHookObjects = (...args) => { bound.push(openTransactionKind(t.one.ql)); return real(...args); };
    await t.one.ql.update('sys_sharing_rule', { id: RULE, access_level: 'edit' }, { context: SYSTEM } as never);
    expect(bound).toEqual(['none']);
    expect(await t.rowsOf()).toEqual([]);
  });

  it('and leaves the rule owed when the server stops before that pass', async () => {
    await boot();
    await t.deals(3);
    await t.rule({ recipient_type: 'user', recipient_id: 'u_1' });
    await t.evaluate();
    t.one.rules.evaluateRule = async () => { throw new Error('the process stops here'); };
    await t.one.ql.update('sys_sharing_rule', { id: RULE, active: false }, { context: SYSTEM } as never);
    expect((await t.read('sys_sharing_rule_pass'))[0]!.owed).toBeTruthy();
  });

  it('nor is that of a declared rule for people in the transaction of its switch', async () => {
    await boot({ declared: [declaredRule({ recipientType: 'user', recipientId: 'u_1' })] });
    const ids = await t.deals(3);
    await t.evaluate(t.one, DECLARED);
    const seen = transactionsOfGrants();
    await t.one.ql.insert('sys_metadata_activation',
      { id: 'act_1', metadata_type: 'sharing_rule', name: DECLARED, active: false }, { context: SYSTEM } as never);
    expect(await t.rowsOf(DECLARED)).toEqual([]);
    await t.one.ql.update('sys_metadata_activation', { id: 'act_1', active: true }, { context: SYSTEM } as never);
    expect(await recordsOf(DECLARED)).toEqual(ids);
    expect([...seen]).toEqual(['none']);
    expect((await t.read('sys_sharing_rule_pass'))[0]!.owed).toBeFalsy();
  });

  it('is undone with its removal when either fails', async () => {
    await boot();
    await t.unit(1);
    await t.deals(3);
    await t.rule();
    await t.evaluate();
    await t.keepAnAuditTrail();
    const driver = t.one.driver as any;
    const real = driver.deleteMany.bind(driver);
    driver.deleteMany = async (object: string, ...rest: any[]) => {
      if (object === 'sys_record_share') throw new Error('the removal failed');
      return real(object, ...rest);
    };
    await expect(t.one.rules.deleteRule(RULE, SYSTEM)).rejects.toThrow('the removal failed');
    driver.deleteMany = real;
    expect(await t.read('sys_sharing_rule')).toHaveLength(1);
    expect(await t.rowsOf()).toHaveLength(3);

    // The other way round: the removal ran, and the transaction the rule was deleted in does not commit.
    await expect(t.one.ql.transaction(async () => {
      await t.one.rules.deleteRule(RULE, SYSTEM);
      throw new Error('the caller gave up');
    }, SYSTEM as never)).rejects.toThrow('the caller gave up');
    expect(await t.read('sys_audit_log')).toEqual([]);
    expect(await t.read('sys_sharing_rule')).toHaveLength(1);
    expect(await t.rowsOf()).toHaveLength(3);
  });

  it('asked for inside a transaction, a pass runs after its commit', async () => {
    await boot();
    await t.unit(1);
    await t.deals(3);
    await t.rule();
    await t.one.ql.transaction(async () => {
      expect(await t.evaluate()).toMatchObject({ matchedRecords: 0, grantsCreated: 0 });
    }, SYSTEM as never);
    expect(await t.rowsOf()).toHaveLength(3);
  });

  it('a declared rule switched off loses its rows with the switch, and has them again when it is switched on', async () => {
    await boot({ declared: [declaredRule()] });
    await t.unit(1);
    const ids = await t.deals(3);
    await t.evaluate(t.one, DECLARED);
    await t.keepAnAuditTrail();
    const seen = await statements(() => t.one.ql.insert('sys_metadata_activation',
      { id: 'act_1', metadata_type: 'sharing_rule', name: DECLARED, active: false }, { context: SYSTEM } as never));
    expect(seen[0]).toBe(`deleteMany ${JSON.stringify({ source: 'rule', source_id: DECLARED })}`);
    expect(await t.rowsOf(DECLARED)).toEqual([]);
    expect((await t.read('sys_audit_log')).map((entry) => JSON.parse(entry.metadata))).toEqual([
      expect.objectContaining({ rule: DECLARED, reason: 'switched off', removed: 3 }),
    ]);
    expect((await t.read('sys_sharing_rule_pass'))[0]!.owed).toBeFalsy();
    await t.one.ql.update('sys_metadata_activation', { id: 'act_1', active: true }, { context: SYSTEM } as never);
    expect(await recordsOf(DECLARED)).toEqual(ids);
  });
});

describe('rows of a rule that is gone', () => {
  it.each(['business_unit', 'unit_and_subordinates'])('%s: the start removes them', async (recipient_type) => {
    await boot();
    await t.unit(1);
    await t.deals(3);
    await t.rule({ recipient_type });
    await t.evaluate();
    await t.one.driver.delete('sys_sharing_rule', RULE);
    await t.one.rules.sweepOrphanedRuleGrants();
    expect(await t.rowsOf()).toEqual([]);
  });
});
