// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A withdrawal that fails is said at `error` with its remedy, and the rule's
 * whole pass, which withdraws the same grants, is queued all the same. The
 * write it follows stands.
 *
 * Real `ObjectQL`, real `SqlDriver` and the plugin's own hooks
 * (`__tests__/rule-pass.testkit.ts`). The next deletes of grants fail, as many
 * as a case asks for, and then the background pass is let run.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch } from '@objectstack/objectql';

import { RULE_RECOMPUTE_ROW_CAP } from './bulk-recompute.js';
import { declaredRuleVersion, prepareDeclaredRuleBackfill, runDeclaredRuleBackfill } from './declared-rule-backfill.js';
import type { DeclaredSharingRule } from './declared-sharing-rules.js';
import { bindRecordShareCascade, orphanShareSweepQueue, unbindRecordShareCascade } from './record-share-cascade.js';
import { DEAL, IN_ORG, ORG, SYSTEM, bootServer, deferred, freshModules, type Server } from './__tests__/rule-pass.testkit.js';

const SHARES = 'sys_record_share';
const CAUSE = 'this withdrawal fails in this test';
const DECLARED = {
  name: 'declared_team', label: 'Team', description: null, object: DEAL, criteria: { stage: 'won' },
  recipientType: 'team', recipientId: 'team_1', accessLevel: 'read', active: true,
} as DeclaredSharingRule;

describe('a withdrawal that fails', () => {
  let s: Server;
  let failing = 0;
  const seed = (object: string, row: Record<string, unknown>) => s.driver.create(object, { organization_id: ORG, ...row } as never);
  const rule = (id: string, recipient_type: string, recipient_id: string) => seed('sys_sharing_rule', {
    id, name: id, label: id, object_name: DEAL, criteria_json: JSON.stringify({ stage: 'won' }),
    recipient_type, recipient_id, access_level: 'read', active: true, managed_by: 'admin', customized: false,
  });
  /** One grant of `ruleId` to `person`, on a record of its own. */
  const grant = async (ruleId: string, person: string) => {
    await seed(DEAL, { id: `deal_${person}`, stage: 'won' });
    await seed(SHARES, {
      id: `s_${person}`, object_name: DEAL, record_id: `deal_${person}`, recipient_type: 'user', recipient_id: person,
      access_level: 'read', source: 'rule', source_id: ruleId,
    });
  };
  const held = (recipient_id: string) => s.driver.count(SHARES, { object: SHARES, where: { recipient_id } } as never);
  const spoken = (line: Server['log'][number]) => `${line.level}${line.message.includes('Remedy: ') ? ' with a remedy' : ''}`;
  /** The lines that carry the cause, as `level` and whether the line names a remedy. */
  const said = () => s.log.filter((line) => line.meta.includes(CAUSE)).map(spoken);
  /** The lines that say a background pass failed, and the rule each names. */
  const ofPasses = () => s.log.filter((line) => /its pass in the background failed|re-?grant failed|reconcile failed/.test(line.message))
    .map((line) => [spoken(line), JSON.parse(line.meta).rule]);

  beforeAll(async () => {
    s = await bootServer(
      { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }, await freshModules(), { declared: [DECLARED] },
    );
    const driver = s.driver as unknown as { deleteMany(object: string, ...rest: unknown[]): Promise<number> };
    const deleteMany = driver.deleteMany.bind(s.driver);
    driver.deleteMany = async (object, ...rest) => {
      if (object === SHARES && failing > 0) {
        failing -= 1;
        throw new Error(CAUSE);
      }
      return deleteMany(object, ...rest);
    };
    await seed('sys_queue', { id: 'q_1', name: 'desk', label: 'Desk' });
    await rule('r_queue', 'queue', 'desk');
    await seed('sys_business_unit', { id: 'bu_1', name: 'Unit', kind: 'department', active: true });
    await rule('r_unit', 'business_unit', 'bu_1');
  });
  beforeEach(() => { s.log.length = 0; });
  afterAll(async () => { await s?.driver.disconnect(); });

  const LEAVING = [
    ['a queue', 'sys_queue_member', { queue: 'desk', recipient_type: 'user' }, 'recipient_id', 'r_queue'],
    ['a business unit', 'sys_business_unit_member', { business_unit_id: 'bu_1' }, 'user_id', 'r_unit'],
  ] as const;

  it.each(LEAVING)('for a person who leaves %s: one error with the remedy, and the background pass withdraws', async (_from, object, row, column, ruleId) => {
    const person = `${ruleId}_one`;
    await seed(object, { id: `m_${person}`, ...row, [column]: person });
    await grant(ruleId, person);

    failing = 1;
    await s.ql.delete(object, { where: { id: `m_${person}` }, context: IN_ORG } as never);
    await s.drained();

    expect(said()).toEqual(['error with a remedy']);
    expect(await held(person)).toBe(0);
  });

  it.each(LEAVING)('inside a transaction, for a person who leaves %s: the error comes from the run after the commit', async (_from, object, row, column, ruleId) => {
    const person = `${ruleId}_two`;
    await seed(object, { id: `m_${person}`, ...row, [column]: person });
    await grant(ruleId, person);

    failing = 2;
    await s.ql.transaction(async (context: unknown) => {
      await s.ql.delete(object, { where: { id: `m_${person}` }, context } as never);
    }, IN_ORG);
    await s.drained();

    expect(said()).toEqual(['warn', 'error with a remedy']);
    expect(await held(person)).toBe(0);
  });

  it.each([[1, 'outside'], [2, 'inside']] as const)('for an update of many records, failing %i time(s), %s a transaction: the pass of every rule is queued', async (times, where) => {
    const person = `bulk_${where}`;
    await s.driver.execute(
      `INSERT INTO ${DEAL} (id, stage, organization_id) WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n `
        + `WHERE i <= ${RULE_RECOMPUTE_ROW_CAP}) SELECT '${person}_' || i, 'open_${where}', '${ORG}' FROM n`,
    );
    await grant('r_queue', person);

    failing = times;
    const update = (context: unknown) =>
      s.ql.update(DEAL, { stage: 'lost' }, { where: { stage: `open_${where}` }, multi: true, context } as never);
    if (where === 'inside') await s.ql.transaction(update as never, IN_ORG);
    else await update(IN_ORG);
    await s.drained();

    expect(said()).toEqual(where === 'inside' ? ['warn', 'error with a remedy'] : ['error with a remedy']);
    expect(await held(person)).toBe(0);
  });

  it.each(LEAVING)('for a person who leaves %s, and the background pass fails too: both are errors with the remedy', async (_from, object, row, column, ruleId) => {
    const person = `${ruleId}_three`;
    await seed(object, { id: `m_${person}`, ...row, [column]: person });
    await grant(ruleId, person);

    failing = 1;
    s.faults.read = (read) => read === DEAL;
    try {
      await s.ql.delete(object, { where: { id: `m_${person}` }, context: IN_ORG } as never);
      await s.drained();
    } finally {
      delete s.faults.read;
    }

    expect(said()).toEqual(['error with a remedy']);
    expect(ofPasses()).toEqual([['error with a remedy', ruleId]]);
    expect(await held(person)).toBe(1);
    await s.rules.evaluateRule(ruleId, SYSTEM);
    expect(await held(person)).toBe(0);
  });

  it('for an update of many records, and the pass of a rule fails too: an error with the remedy for that rule', async () => {
    await s.driver.execute(
      `INSERT INTO ${DEAL} (id, stage, organization_id) WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n `
        + `WHERE i <= ${RULE_RECOMPUTE_ROW_CAP}) SELECT 'again_' || i, 'open_again', '${ORG}' FROM n`,
    );
    // The pass waits until its reads are to fail: the update reads the same records.
    const held = deferred();
    s.modules.ruleRegrantQueue.enqueue(() => held.promise);
    failing = 1;
    await s.ql.update(DEAL, { stage: 'lost' }, { where: { stage: 'open_again' }, multi: true, context: IN_ORG } as never);
    s.faults.read = (read) => read === DEAL;
    try {
      held.resolve();
      await s.drained();
    } finally {
      delete s.faults.read;
    }

    expect(said()).toEqual(['error with a remedy']);
    expect(ofPasses()).toEqual(expect.arrayContaining([['error with a remedy', 'r_queue'], ['error with a remedy', 'r_unit']]));
  });

  it.each([
    ['one record', 'gone_one', { where: { id: 'gone_one_1' } }, 1],
    ['more records than are read by id', 'gone_many', { where: { stage: 'open_gone_many' }, multi: true }, RULE_RECOMPUTE_ROW_CAP + 1],
  ] as const)('the sweep after a delete of %s inside a transaction is queued once it has committed', async (_what, prefix, options, count) => {
    await s.driver.execute(
      `INSERT INTO ${DEAL} (id, stage, organization_id) WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n `
        + `WHERE i < ${count}) SELECT '${prefix}_' || i, 'open_${prefix}', '${ORG}' FROM n`,
    );
    const swept: unknown[] = [];
    bindRecordShareCascade(s.ql as never, {
      revokeSharesForDeletedRecords: async () => { throw new Error(CAUSE); },
      sweepOrphanedRecordShares: async (scope: unknown) => { swept.push(scope); },
    } as never);
    try {
      await s.ql.transaction(async (context: unknown) => {
        await s.ql.delete(DEAL, { ...options, context } as never);
        expect(orphanShareSweepQueue.pending).toBe(0);
        expect(swept).toEqual([]);
      }, IN_ORG);
      await orphanShareSweepQueue.whenIdle();
      await s.drained();
    } finally {
      unbindRecordShareCascade(s.ql as never);
    }
    expect(swept).toEqual([{ object: DEAL }]);
  });

  it('in the check of a declared rule: its whole pass runs after listening, and its version is recorded once that completed', async () => {
    const [row] = (await s.rules.listEveryRule({}, SYSTEM)).filter((r) => r.name === DECLARED.name);
    await grant(row!.id, 'team_leaver');
    const version = declaredRuleVersion(DECLARED);
    let markers: Array<Record<string, unknown>> = [{ id: 'm_1', rule: DECLARED.name, version }];
    const engine = {
      find: async () => markers.map((marker) => ({ ...marker })),
      insert: async (_object: string, data: Record<string, unknown>) => { markers.push(data); },
      update: async (_object: string, data: unknown, options?: unknown) => { assertEngineUpdateDispatch(data as never, options as never); },
      delete: async (_object: string, options: { where: { id: string } }) => {
        assertEngineDeleteDispatch(options as never);
        markers = markers.filter((marker) => marker.id !== options.where.id);
      },
    };
    const logger = { warn: (message: string, meta?: unknown) => void s.log.push({ level: 'warn', message, meta: JSON.stringify(meta) }),
      error: (message: string, meta?: unknown) => void s.log.push({ level: 'error', message, meta: JSON.stringify(meta) }) };

    failing = 1;
    const plan = await prepareDeclaredRuleBackfill({ engine: engine as never, rules: s.rules, logger });
    expect(said()).toEqual(['error with a remedy']);
    expect(markers).toEqual([]);
    expect(await held('team_leaver')).toBe(1);

    const report = await runDeclaredRuleBackfill({ engine: engine as never, rules: s.rules, plan, logger });
    expect(report).toMatchObject({ completed: [DECLARED.name], failed: [] });
    expect(await held('team_leaver')).toBe(0);
    expect(markers).toMatchObject([{ rule: DECLARED.name, version }]);
  });
});
