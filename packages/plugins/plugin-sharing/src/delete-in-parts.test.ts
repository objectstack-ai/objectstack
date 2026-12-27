// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A withdrawal of many grants is done in parts, inside the write that calls for it.
 *
 * Real `ObjectQL`, real `SqlDriver`, the plugin's own hooks
 * (`__tests__/rule-pass.testkit.ts`) and a listener on deletes, as the audit
 * trail is one. Each withdrawal takes many parts. The background re-grant is
 * held back, so what is read is what the write itself left. What follows a
 * withdrawal that fails: `withdrawal-failure.test.ts`.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_BULK_PER_ROW_HOOK_ROWS } from '@objectstack/spec/data';

import type { DeclaredSharingRule } from './declared-sharing-rules.js';
import { RULE_RECOMPUTE_ROW_CAP } from './bulk-recompute.js';
import { ROWS_PER_PART } from './delete-in-parts.js';
import { SharingService } from './sharing-service.js';
import { DEAL, IN_ORG, ORG, POSITION, SYSTEM, bootServer, deferred, freshModules, type Server } from './__tests__/rule-pass.testkit.js';

const MANY = MAX_BULK_PER_ROW_HOOK_ROWS + 100;
const FEW = 3;
const SHARES = 'sys_record_share';

const DECLARED = {
  name: 'declared_team', label: 'Team', description: null, object: DEAL, criteria: { stage: 'won' },
  recipientType: 'team', recipientId: 'team_1', accessLevel: 'read', active: true,
} as DeclaredSharingRule;

const modules = await freshModules();

describe('a withdrawal of many grants', { timeout: 60_000 }, () => {
  let s: Server;
  const released = deferred();

  /** `count` grants of `source` to `person`, each on a record of its own, or all of them on `record` to a person each. */
  const grant = (source: string, person: string, count: number, record?: string) => {
    const row = record === undefined ? `'${person}_' || i, '${person}'` : `'${record}', '${person}_' || i`;
    return s.driver.execute(
      `INSERT INTO ${SHARES} (id, object_name, record_id, recipient_id, recipient_type, access_level, source, source_id, organization_id) `
        + `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${count}) `
        + `SELECT '${source}_${person}_' || i, '${DEAL}', ${row}, 'user', 'read', `
        + `${source === 'manual' ? "'manual', NULL" : `'rule', '${source}'`}, '${ORG}' FROM n`,
    );
  };
  const held = (where: Record<string, unknown>) => s.driver.count(SHARES, { object: SHARES, where } as never);
  const seed = (object: string, row: Record<string, unknown>) => s.driver.create(object, { organization_id: ORG, ...row } as never);
  const rule = (id: string, recipient_type: string, recipient_id: string) => seed('sys_sharing_rule', {
    id, name: id, label: id, object_name: DEAL, criteria_json: JSON.stringify({ stage: 'won' }),
    recipient_type, recipient_id, access_level: 'read', active: true, managed_by: 'admin', customized: false,
  });

  /** Run `body` before each delete of grants, outside its unit of work. Answers the call that ends it. */
  const beforeEachPart = (body: () => Promise<void>) => {
    const engine = s.ql as unknown as { delete(object: string, ...rest: unknown[]): Promise<unknown> };
    const remove = engine.delete;
    engine.delete = async function (object, ...rest) {
      if (object === SHARES) await body();
      return remove.call(this, object, ...rest);
    };
    return () => { engine.delete = remove; };
  };

  beforeAll(async () => {
    s = await bootServer(
      { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }, modules, { declared: [DECLARED] },
    );
    s.ql.registerHook('afterDelete', async () => {}, { packageId: 'listens-to-deletes' } as never);
    // As the plugin binds it: a queue with a business-unit member follows the tree. `desk_of_units` is the one here.
    s.modules.bindBusinessUnitTreeRecompute(s.ql as never, s.rules, undefined, async (row) => row.recipient_id === 'desk_of_units');
    s.modules.ruleRegrantQueue.enqueue(() => released.promise);
  });

  afterAll(async () => {
    // Nothing is left for the background pass: it is let go on an empty table.
    await s?.driver.execute(`DELETE FROM ${SHARES}`);
    released.resolve();
    await s?.drained();
    await s?.driver.disconnect();
  });

  it('a person who leaves a queue loses every grant in that write, and one who stays keeps theirs', async () => {
    await seed('sys_queue', { id: 'q_1', name: 'desk', label: 'Desk' });
    await rule('r_queue', 'queue', 'desk');
    for (const person of ['q_leaves', 'q_stays']) {
      await seed('sys_queue_member', { id: `m_${person}`, queue: 'desk', recipient_type: 'user', recipient_id: person });
    }
    await grant('r_queue', 'q_leaves', MANY);
    await grant('r_queue', 'q_stays', FEW);

    await s.ql.delete('sys_queue_member', { where: { id: 'm_q_leaves' }, context: IN_ORG } as never);

    expect(await held({ recipient_id: 'q_leaves' })).toBe(0);
    expect(await held({ recipient_id: 'q_stays' })).toBe(FEW);
  });

  it('a person who leaves a business unit loses every grant in that write, and one who stays keeps theirs', async () => {
    await seed('sys_business_unit', { id: 'bu_flat', name: 'Flat', kind: 'department', active: true });
    await rule('r_unit', 'business_unit', 'bu_flat');
    for (const person of ['u_leaves', 'u_stays']) {
      await seed('sys_business_unit_member', { id: `m_${person}`, business_unit_id: 'bu_flat', user_id: person });
    }
    await grant('r_unit', 'u_leaves', MANY);
    await grant('r_unit', 'u_stays', FEW);

    await s.ql.delete('sys_business_unit_member', { where: { id: 'm_u_leaves' }, context: IN_ORG } as never);

    expect(await held({ recipient_id: 'u_leaves' })).toBe(0);
    expect(await held({ recipient_id: 'u_stays' })).toBe(FEW);
  });

  it('each delete for a person who leaves names the object and the kind of recipient, as stored, and leaves none of the person\'s rows', async () => {
    await seed('sys_queue', { id: 'q_4', name: 'moved', label: 'Moved' });
    await rule('r_moved', 'queue', 'moved');
    await seed('sys_queue_member', { id: 'm_moved', queue: 'moved', recipient_type: 'user', recipient_id: 'v_leaves' });
    await grant('r_moved', 'v_leaves', FEW);
    // The rule named another object before.
    await seed(SHARES, {
      id: 'v_before', object_name: 'object_before', record_id: 'x', recipient_type: 'user', recipient_id: 'v_leaves',
      access_level: 'read', source: 'rule', source_id: 'r_moved',
    });
    const engine = s.ql as unknown as { delete(object: string, options: { where: Record<string, unknown> }): Promise<unknown> };
    const remove = engine.delete;
    const named: unknown[] = [];
    engine.delete = async function (object, options) {
      if (object === SHARES) named.push([options.where.object_name, options.where.recipient_type]);
      return remove.call(this, object, options);
    };
    try {
      await s.ql.delete('sys_queue_member', { where: { id: 'm_moved' }, context: IN_ORG } as never);
    } finally {
      engine.delete = remove;
    }

    expect(named).toHaveLength(2);
    expect(named).toEqual(expect.arrayContaining([[DEAL, 'user'], ['object_before', 'user']]));
    expect(await held({ recipient_id: 'v_leaves' })).toBe(0);
  });

  it('a queue follows a business unit among its members', async () => {
    await seed('sys_business_unit', { id: 'bu_desk', name: 'Desk unit', kind: 'department', active: true });
    await seed('sys_queue', { id: 'q_units', name: 'desk_of_units', label: 'Desk of units' });
    await seed('sys_queue_member', { id: 'm_units', queue: 'desk_of_units', recipient_type: 'business_unit', recipient_id: 'bu_desk' });
    await rule('r_desk_of_units', 'queue', 'desk_of_units');
    for (const person of ['w_leaves', 'w_stays']) {
      await seed('sys_business_unit_member', { id: `m_${person}`, business_unit_id: 'bu_desk', user_id: person });
    }
    await grant('r_desk_of_units', 'w_leaves', MANY);
    await grant('r_desk_of_units', 'w_stays', FEW);

    await s.ql.delete('sys_business_unit_member', { where: { id: 'm_w_leaves' }, context: IN_ORG } as never);

    expect(await held({ recipient_id: 'w_leaves' })).toBe(0);
    expect(await held({ recipient_id: 'w_stays' })).toBe(FEW);
  });

  it('the people of a unit moved out of a subtree lose theirs together, in that write', async () => {
    const leavers = ['b_one', 'b_two', 'b_three'];
    await seed('sys_business_unit', { id: 'bu_top', name: 'Top', kind: 'department', active: true });
    await seed('sys_business_unit', { id: 'bu_moves', name: 'Moves', kind: 'department', active: true, parent_business_unit_id: 'bu_top' });
    await seed('sys_business_unit_member', { id: 'm_b_stays', business_unit_id: 'bu_top', user_id: 'b_stays' });
    for (const person of leavers) await seed('sys_business_unit_member', { id: `m_${person}`, business_unit_id: 'bu_moves', user_id: person });
    await rule('r_tree', 'unit_and_subordinates', 'bu_top');
    for (const person of leavers) await grant('r_tree', person, Math.ceil(MANY / leavers.length));
    await grant('r_tree', 'b_stays', FEW);

    await s.ql.update('sys_business_unit', { id: 'bu_moves', parent_business_unit_id: null }, { context: IN_ORG } as never);

    expect(await held({ recipient_id: { $in: leavers } })).toBe(0);
    expect(await held({ recipient_id: 'b_stays' })).toBe(FEW);
  });

  it('a position is switched off and its grants go with the switch', async () => {
    await rule('r_position', 'position', POSITION);
    await seed('sys_user_position', { id: 'up_1', user_id: 'p_holder', position: POSITION });
    await grant('r_position', 'p_holder', MANY);

    await s.ql.insert('sys_metadata_activation', { metadata_type: 'position', name: POSITION, active: false }, { context: SYSTEM } as never);

    expect(await held({ recipient_id: 'p_holder' })).toBe(0);
  });

  it('the check of a declared rule withdraws from everyone it does not reach', async () => {
    const [declared] = (await s.rules.listEveryRule({}, SYSTEM)).filter((row) => row.name === DECLARED.name);
    await seed('sys_team_member', { id: 'tm_1', team_id: 'team_1', user_id: 't_stays' });
    await grant(declared!.id, 't_leaves', MANY);
    await grant(declared!.id, 't_stays', FEW);

    expect(await s.rules.withdrawDeclaredRuleGrantsFromRetiredRecipients(DECLARED.name)).toBe(1);

    expect(await held({ recipient_id: 't_leaves' })).toBe(0);
    expect(await held({ recipient_id: 't_stays' })).toBe(FEW);
  });

  it('an update of more records than are recomputed one by one withdraws every rule grant on them, and what a person gave stays', async () => {
    await s.driver.execute(
      `INSERT INTO ${DEAL} (id, stage, organization_id) WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n `
        + `WHERE i <= ${RULE_RECOMPUTE_ROW_CAP}) SELECT 'deal_' || i, 'open', '${ORG}' FROM n`,
    );
    await grant('r_bulk', 'o_reader', MANY);
    await grant('manual', 'o_reader', FEW);

    await s.ql.update(DEAL, { stage: 'lost' }, { where: { stage: 'open' }, multi: true, context: IN_ORG } as never);

    expect(await held({ recipient_id: 'o_reader', source: 'rule' })).toBe(0);
    expect(await held({ recipient_id: 'o_reader', source: 'manual' })).toBe(FEW);
  });

  it('a deleted record keeps no grant, however many people it was shared with', async () => {
    await grant('r_record', 'c_rule', MANY, 'gone_1');
    await grant('r_record', 'c_every', MANY, 'gone_2');
    await grant('r_record', 'c_other', FEW, 'stands');

    await s.rules.revokeRuleGrantsForRecords(DEAL, ['gone_1']);
    await new SharingService({ engine: s.ql as never }).revokeSharesForDeletedRecords(DEAL, ['gone_2']);

    expect(await held({ record_id: { $in: ['gone_1', 'gone_2'] } })).toBe(0);
    expect(await held({ record_id: 'stands' })).toBe(FEW);
  });

  it('a grant of the same rule and person added between two parts goes too; one of a person who stays, or given by hand, does not', async () => {
    await seed('sys_queue', { id: 'q_3', name: 'busy', label: 'Busy' });
    await rule('r_busy', 'queue', 'busy');
    for (const person of ['x_leaves', 'x_stays']) {
      await seed('sys_queue_member', { id: `m_${person}`, queue: 'busy', recipient_type: 'user', recipient_id: person });
    }
    await grant('r_busy', 'x_leaves', MANY);
    const added = (id: string, recipient_id: string, source: string) => s.driver.create(SHARES, {
      id, object_name: DEAL, record_id: `added_${id}`, recipient_type: 'user', recipient_id, access_level: 'read',
      source, source_id: source === 'rule' ? 'r_busy' : null, organization_id: ORG,
    } as never);
    let parts = 0;
    const restore = beforeEachPart(async () => {
      if (++parts !== 7) return;
      // Ids before and after every id read so far, so no page after this one tells them apart by place.
      for (const place of ['0', 'zz']) {
        await added(`${place}_leaves`, 'x_leaves', 'rule');
        await added(`${place}_stays`, 'x_stays', 'rule');
        await added(`${place}_by_hand`, 'x_leaves', 'manual');
      }
    });
    try {
      await s.ql.delete('sys_queue_member', { where: { id: 'm_x_leaves' }, context: IN_ORG } as never);
    } finally {
      restore();
    }

    expect(parts).toBeGreaterThan(7);
    expect(await held({ recipient_id: 'x_leaves', source: 'rule' })).toBe(0);
    expect(await held({ recipient_id: 'x_leaves', source: 'manual' })).toBe(2);
    expect(await held({ recipient_id: 'x_stays', source: 'rule' })).toBe(2);
  });

  it('a part that fails is reported, and the parts before it stay withdrawn', async () => {
    await seed('sys_queue', { id: 'q_2', name: 'late', label: 'Late' });
    await rule('r_late', 'queue', 'late');
    await seed('sys_queue_member', { id: 'm_late', queue: 'late', recipient_type: 'user', recipient_id: 'f_leaves' });
    await grant('r_late', 'f_leaves', MANY);
    let parts = 0;
    const restore = beforeEachPart(async () => {
      if (++parts === 3) throw new Error('this part fails in this test');
    });
    const queued = s.modules.ruleRegrantQueue.pending;
    s.log.length = 0;
    try {
      await s.ql.delete('sys_queue_member', { where: { id: 'm_late' }, context: IN_ORG } as never);
    } finally {
      restore();
    }

    expect(await held({ recipient_id: 'f_leaves' })).toBe(MANY - 2 * ROWS_PER_PART);
    expect(s.log.filter((line) => line.level === 'error' && line.meta.includes('this part fails in this test') && line.meta.includes('r_late')))
      .toHaveLength(1);
    expect(s.modules.ruleRegrantQueue.pending).toBe(queued + 1);
  });
});
