// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0139 D7.2, D7.3, D7.5] Which objects a task or a note is read through:
 * the judgement, on a registry and two engine answers only. Every class it
 * withholds is one the engine would refuse to compose, so it is named here and
 * the read is never refused for it.
 */

import { describe, it, expect } from 'vitest';
import {
  PRIMARY_RECORD_READ_MAX_CHAIN_DEPTH,
  PRIMARY_RECORD_READ_OBJECTS,
  derivesReadFromPrimaryRecord,
  judgePrimaryRecordParents,
  withheldPrimaryRecordParents,
} from './primary-record-read-parents.js';

const plain = (name: string, extra: Record<string, unknown> = {}) => ({ name, fields: { name: { type: 'text' } }, ...extra });
const detail = (name: string, master: unknown, spelling = 'reference') => ({
  name,
  sharingModel: 'controlled_by_parent',
  fields: { master: { type: 'master_detail', required: true, [spelling]: master } },
});

function engineOf(objects: unknown[], opts: { middleware?: string[]; datasource?: Record<string, string>; noClass?: boolean } = {}) {
  return {
    registry: { getAllObjects: () => objects },
    ...(opts.noClass
      ? {}
      : {
          hasObjectMiddleware: (object: string) => (opts.middleware ?? []).includes(object),
          resolveEffectiveDatasource: (object: string) => opts.datasource?.[object],
        }),
  } as never;
}

const why = (judged: ReturnType<typeof judgePrimaryRecordParents>) =>
  Object.fromEntries((judged?.withheld ?? []).map((r) => [r.object, r.why]));

describe('[ADR-0139 D7] the parents of the primary-record arm', () => {
  it('the work objects are sys_task and sys_note, and the bound is eight', () => {
    expect([...PRIMARY_RECORD_READ_OBJECTS]).toEqual(['sys_task', 'sys_note']);
    expect(derivesReadFromPrimaryRecord('sys_task')).toBe(true);
    expect(derivesReadFromPrimaryRecord('sys_comment')).toBe(false);
    expect(PRIMARY_RECORD_READ_MAX_CHAIN_DEPTH).toBe(8);
  });

  it('an engine with no registry view judges nothing', () => {
    expect(judgePrimaryRecordParents({} as never, 'sys_task', ['crm_account'])).toBeNull();
    expect(withheldPrimaryRecordParents({} as never, 'sys_task')).toBeNull();
  });

  it('a registered object the data door serves is a parent; each name is judged once, in name order', () => {
    const engine = engineOf([plain('sys_task'), plain('crm_account'), plain('crm_project')]);
    expect(judgePrimaryRecordParents(engine, 'sys_task', ['crm_project', 'crm_account', 'crm_project'])).toEqual({
      parents: ['crm_account', 'crm_project'],
      withheld: [],
    });
  });

  it('each withheld class is named', () => {
    const objects = [
      plain('sys_task'), plain('sys_note'), plain('crm_account'),
      plain('crm_closed', { enable: { apiEnabled: false } }),
      detail('crm_task_item', 'sys_task'),
      detail('crm_task_subitem', 'crm_task_item', 'reference_to'),
      plain('crm_gated'), detail('crm_gated_line', 'crm_gated', 'referenceTo'),
      plain('crm_remote'), detail('crm_remote_line', 'crm_remote'),
      plain('crm__legacy'), detail('crm_legacy_line', 'crm__legacy'),
      detail('crm_orphan', 42),
      detail('crm_loop_a', 'crm_loop_b'), detail('crm_loop_b', 'crm_loop_a'),
    ];
    const engine = engineOf(objects, { middleware: ['crm_gated'], datasource: { crm_remote: 'warehouse' } });
    const judged = judgePrimaryRecordParents(engine, 'sys_task', [...objects.map((o) => o.name), 'crm_ghost', 'Not A Name']);
    expect(judged?.parents).toEqual(['crm_account']);
    expect(why(judged)).toEqual({
      sys_task: 'work-object',
      sys_note: 'work-object',
      crm_closed: 'door-not-served',
      crm_task_item: 'reaches-work-object',
      crm_task_subitem: 'reaches-work-object',
      crm_gated: 'object-middleware',
      crm_gated_line: 'object-middleware',
      crm_remote: 'federated-parent',
      crm_remote_line: 'federated-parent',
      crm__legacy: 'storage-name',
      crm_legacy_line: 'storage-name',
      crm_orphan: 'cannot-classify',
      crm_loop_a: 'cannot-classify',
      crm_loop_b: 'cannot-classify',
      crm_ghost: 'not-registered',
      'Not A Name': 'not-registered',
    });
    expect(judged?.withheld.find((r) => r.object === 'crm_gated_line')?.chain).toEqual(['crm_gated_line', 'crm_gated']);
  });

  it('an engine that answers neither class question composes nothing', () => {
    const engine = engineOf([plain('sys_task'), plain('crm_account')], { noClass: true });
    expect(why(judgePrimaryRecordParents(engine, 'sys_task', ['crm_account']))).toEqual({ crm_account: 'cannot-classify' });
  });

  it('the depth bound counts the scopes that enclose the work object: a chain at the bound is a parent, one past it is not', () => {
    // Two scopes read through a task (subitem -> item -> sys_task); the task's own is the third.
    const chain = Array.from({ length: 6 }, (_, i) => detail(`crm_chain_${i + 1}`, i === 0 ? 'crm_account' : `crm_chain_${i}`));
    const objects = [plain('sys_task'), plain('crm_account'), detail('crm_task_item', 'sys_task'), detail('crm_task_subitem', 'crm_task_item'), ...chain];
    const judged = judgePrimaryRecordParents(engineOf(objects), 'sys_task', objects.map((o) => o.name));
    // crm_chain_4 and its four masters are five scopes: 2 + 1 + 5 = 8.
    expect(judged?.parents).toEqual(['crm_account', 'crm_chain_1', 'crm_chain_2', 'crm_chain_3', 'crm_chain_4']);
    expect(why(judged)).toMatchObject({ crm_chain_5: 'chain-depth', crm_chain_6: 'chain-depth' });
    // With nothing reading through the task, the same chain has two more scopes to spend.
    const alone = [plain('sys_task'), plain('crm_account'), ...chain];
    expect(judgePrimaryRecordParents(engineOf(alone), 'sys_task', alone.map((o) => o.name))?.parents).toContain('crm_chain_6');
  });

  it('the boot report lists every withheld object the door serves, and no object the door does not serve', () => {
    const engine = engineOf([plain('sys_task'), plain('sys_note'), plain('crm_account'), plain('crm_closed', { enable: { apiEnabled: false } }), plain('crm_gated')], { middleware: ['crm_gated'] });
    expect(withheldPrimaryRecordParents(engine, 'sys_task')?.map((r) => [r.object, r.why])).toEqual([
      ['crm_gated', 'object-middleware'], ['sys_note', 'work-object'], ['sys_task', 'work-object'],
    ]);
  });
});
