// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117] The record that set a `runAs: 'system'` run off, on the context
 * its writes carry: what a record it creates takes its company from.
 */

import { describe, expect, it } from 'vitest';
import { TRIGGERING_RECORD, triggeringRecordOf } from '@objectstack/core';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { AutomationEngine } from './engine.js';
import { storesItemRows } from './item-records.testkit.js';
import { registerMapNode } from './builtin/map-node.js';
import { registerSubflowNode } from './builtin/subflow-node.js';
import { TRIGGERING_RECORD_CONTEXT_KEY } from './root-run.js';
import { resolveRunDataContext } from './runtime-identity.js';

const recordOfRun = (context: Record<string, unknown>) =>
  triggeringRecordOf(resolveRunDataContext({ runAs: 'system', userId: 'u1', tenantId: 'org_1', ...context } as AutomationContext));

describe('[ADR-0117] the record that set a system run off', () => {
  it('is the object and the id the trigger bound', () => {
    expect(recordOfRun({ object: 'contract', event: 'record-after-update', record: { id: 'c1', owning_company_id: 'east' } })).toEqual({ object: 'contract', id: 'c1' });
    expect(recordOfRun({ object: 'contract', record: { id: 7 } })).toEqual({ object: 'contract', id: '7' });
  });

  it('after a delete carries the company the record had', () => {
    const deleted = { object: 'contract', event: 'record-after-delete', record: { id: 'c1', owning_company_id: 'east' } };
    expect(recordOfRun(deleted)).toEqual({ object: 'contract', id: 'c1', deletedCompany: 'east' });
    expect(recordOfRun({ ...deleted, record: { id: 'c1', owning_company_id: null } })).toEqual({ object: 'contract', id: 'c1' });
  });

  it('is none for a run on no stored record: a schedule, a webhook\'s body, a start by name, a record its caller may not read', () => {
    expect(recordOfRun({})).toBeUndefined();
    expect(recordOfRun({ record: { id: 'c1' } })).toBeUndefined();
    expect(recordOfRun({ object: 'contract', params: { recordId: 'c1' } })).toBeUndefined();
    expect(recordOfRun({ object: 'contract', record: { name: 'no id' } })).toBeUndefined();
    expect(recordOfRun({ object: 'contract', record: { id: 'c1' }, recordLoadDenied: true })).toBeUndefined();
  });

  it('is none before the record is created, whose id is only the write\'s word', () => {
    const before = (event: string, more = {}) => recordOfRun({ object: 'contract', event, record: { id: 'c1' }, ...more });
    expect(before('record-before-create')).toBeUndefined();
    expect(before('record-before-insert')).toBeUndefined();
    expect(before('record-before-write')).toBeUndefined();
    // The same event on an update: the row is stored, and `previous` is it.
    expect(before('record-before-write', { previous: { id: 'c1' } })).toEqual({ object: 'contract', id: 'c1' });
    expect(before('record-before-update')).toEqual({ object: 'contract', id: 'c1' });
  });

  it('an event that is no string is no event', () => {
    for (const event of [{ a: 1 }, 7, ['record-after-delete'], null]) {
      expect(recordOfRun({ object: 'contract', event, record: { id: 'c1', owning_company_id: 'east' } })).toEqual({ object: 'contract', id: 'c1' });
    }
  });

  it('is rebuilt from the persisted run after a pause, and on a run a decision moved to its decider', () => {
    const persisted = JSON.parse(JSON.stringify({ object: 'contract', record: { id: 'c1' }, userId: 'decider', triggerUserId: 'u1' }));
    expect(recordOfRun(persisted)).toEqual({ object: 'contract', id: 'c1' });
  });

  it('is not put on a run that acts as its user: a person\'s create takes the person\'s own company', () => {
    const context = resolveRunDataContext({ runAs: 'user', userId: 'u1', object: 'contract', record: { id: 'c1' } } as AutomationContext);
    expect(Object.getOwnPropertySymbols(context!)).not.toContain(TRIGGERING_RECORD);
  });
});

describe('[ADR-0117] the runs a run starts keep the record that set it off', () => {
  /** Run `outer`, a map over `params.items`, and answer the record each step's writes would name, with the record the run itself carries. */
  async function seen(context: Record<string, unknown>, map: Record<string, unknown> = {}) {
    const logger: any = { info() {}, warn() {}, error() {}, debug() {}, child: () => logger };
    const engine = new AutomationEngine(logger);
    storesItemRows(engine);
    const ctx: any = { logger, getService() { return undefined; } };
    registerMapNode(engine, ctx);
    registerSubflowNode(engine, ctx);
    const answers: Array<{ step: string; triggering: unknown; own: unknown }> = [];
    engine.registerNodeExecutor({
      type: 'look',
      async execute(node: any, _variables: unknown, run: any) {
        // As it is after a pause: the stored context crosses JSON.
        const stored = JSON.parse(JSON.stringify(run));
        expect(triggeringRecordOf(resolveRunDataContext(stored))).toEqual(triggeringRecordOf(resolveRunDataContext(run)));
        answers.push({ step: node.id, triggering: triggeringRecordOf(resolveRunDataContext(run)), own: run.record?.id });
        return { success: true };
      },
    } as any);
    const flow = (name: string, steps: Array<{ id: string; type: string; config?: unknown }>) => {
      const nodes = [{ id: 'start', type: 'start', label: 'Start' }, ...steps.map((s) => ({ label: s.id, ...s })), { id: 'end', type: 'end', label: 'End' }];
      engine.registerFlow(name, {
        name, label: name, type: 'autolaunched', runAs: 'system',
        variables: [{ name: 'items', type: 'list', isInput: true }],
        nodes, edges: nodes.slice(1).map((n, i) => ({ id: `e${i}`, source: nodes[i]!.id, target: n.id })),
      } as any);
    };
    flow('deepest', [{ id: 'in_subflow_of_item', type: 'look' }]);
    flow('item', [{ id: 'in_item', type: 'look' }, { id: 'sub', type: 'subflow', config: { flowName: 'deepest' } }]);
    flow('outer', [
      { id: 'own', type: 'look' },
      { id: 'map', type: 'map', config: { collection: { dialect: 'cel', source: 'items' }, flowName: 'item', ...map } },
    ]);
    const result = await engine.execute('outer', { startedBySystem: true, tenantId: 'org_1', ...context } as any);
    expect(result, JSON.stringify(result)).toMatchObject({ success: true });
    return answers;
  }
  const items = [{ id: 'i1', owning_company_id: 'south' }];

  it('a map step\'s item, and what the item starts, are made for the record that set the parent off', async () => {
    const contract = { object: 'contract', id: 'c1' };
    for (const [map, own] of [[{}, undefined], [{ itemObject: 'contract' }, 'i1'], [{ itemObject: 'order' }, 'i1']] as const) {
      expect(await seen({ object: 'contract', record: { id: 'c1' }, params: { items } }, map)).toEqual([
        { step: 'own', triggering: contract, own: 'c1' },
        { step: 'in_item', triggering: contract, own },
        { step: 'in_subflow_of_item', triggering: contract, own },
      ]);
    }
  });

  it('after a delete the item says nothing of the company the record had', async () => {
    const answers = await seen({
      object: 'contract', event: 'record-after-delete', record: { id: 'c1', owning_company_id: 'east' },
      params: { items: [{ id: 'c1', owning_company_id: 'south' }] },
    });
    for (const { triggering } of answers) expect(triggering).toEqual({ object: 'contract', id: 'c1', deletedCompany: 'east' });
  });

  it('a parent that no record set off hands its items none', async () => {
    for (const context of [{ object: 'contract' }, { record: { id: 'c1' }, event: 'api' }, {}]) {
      const answers = await seen({ ...context, params: { items } }, { itemObject: 'contract' });
      expect(answers.map((a) => [a.step, a.triggering])).toEqual([['own', undefined], ['in_item', undefined], ['in_subflow_of_item', undefined]]);
    }
  });

  it('a run with no parent is judged by its own record, not by a key it is handed', async () => {
    const answers = await seen({ object: 'contract', [TRIGGERING_RECORD_CONTEXT_KEY]: { object: 'contract', id: 'other' }, params: { items: [] } });
    expect(answers).toEqual([{ step: 'own', triggering: undefined, own: undefined }]);
  });

  it('an item\'s run that was parked before the key existed has none', () => {
    const parked = { object: 'contract', record: { id: 'i1' }, $parentRunId: 'run_1', $parentMapNode: 'map' };
    expect(recordOfRun(parked)).toBeUndefined();
    expect(recordOfRun({ ...parked, $parentMapNode: undefined, $parentNodeId: 'sub' })).toEqual({ object: 'contract', id: 'i1' });
  });
});
