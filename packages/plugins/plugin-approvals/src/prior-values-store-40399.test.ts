// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0019 R2 / R3 / R8, #40399; #40819 lines 1, 2, 4] What a request stores
 * of its record beside the snapshot, written at every transition that the
 * amendment names: the prior values of the triggering save, the reading of
 * the record as each request opens, the reading as a request is sent back,
 * and the set grown by the fields first changed inside the revise window.
 *
 * Driven through the real automation engine and the real approval and
 * revise-window nodes, over an in-memory engine double that declares the
 * subject's schema (the double of `approval-returned-ended-run-40803.test.ts`,
 * plus `getSchema`). Nothing here restores: the restore is a later build item.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { AutomationEngine, installBuiltinNodes } from '@objectstack/service-automation';
import { APPROVAL_REVISE_NODE_TYPE } from '@objectstack/spec/automation';
import { ApprovalService } from './approval-service.js';
import { registerApprovalNode } from './approval-node.js';
import {
  grownPriorValues,
  heldFieldKindOf,
  heldReadingsAtOpening,
  priorValuesOf,
} from './approval-service/held-readings-store.js';
import {
  assertEngineDeleteDispatch,
  assertEngineUpdateDispatch,
  type EngineDeleteDispatchInput,
  type EngineUpdateDispatchInput,
} from '@objectstack/metadata-core';

const asUser = (userId: string) => ({ isSystem: false, userId, positions: [], permissions: [] }) as any;
const noopLogger = { info() {}, warn() {}, error() {}, debug() {} };

const OBJECT = 'fin_expense';
/** The subject's schema: one field of each kind R2 leaves out, beside the business fields. */
const SCHEMA = {
  name: OBJECT,
  fields: {
    name: { type: 'text' },
    amount: { type: 'currency' },
    category: { type: 'select' },
    note: { type: 'textarea' },
    approval_state: { type: 'select' },
    net_amount: { type: 'formula' },
    api_key: { type: 'secret' },
    shadow: { type: 'text', internal: true },
  },
};

/** The record as the triggering save left it, and as it stood before. */
const SAVED = {
  id: 'x1', name: 'Trip', amount: 900, category: 'travel', note: 'n1', approval_state: 'pending',
  net_amount: 810, api_key: '********', updated_at: '2026-12-11T00:00:01Z',
};
const BEFORE = {
  id: 'x1', name: 'Trip', amount: 500, category: 'travel', note: 'n1', approval_state: 'draft',
  net_amount: 450, api_key: null, updated_at: '2026-12-10T00:00:00Z',
};

function makeFakeEngine() {
  const tables = new Map<string, any[]>([['sys_user', [{ id: 'u1' }, { id: 'u2' }]]]);
  const rows = (o: string) => (tables.get(o) ?? (tables.set(o, []), tables.get(o)!));
  const matches = (row: any, where: any): boolean => Object.entries(where ?? {}).every(([k, v]) => {
    if (k === '$or') return (v as any[]).some((sub) => matches(row, sub));
    if (k.startsWith('$')) throw new Error(`fake engine: unsupported filter operator ${k}`);
    if (v && typeof v === 'object' && '$in' in (v as any)) return (v as any).$in.includes(row[k]);
    if (v && typeof v === 'object' && '$ne' in (v as any)) return row[k] !== (v as any).$ne;
    return row[k] === v;
  });
  return {
    tables,
    getSchema: (object: string) => (object === OBJECT ? SCHEMA : undefined),
    async find(object: string, opts: any = {}) {
      let out = rows(object).filter((r) => matches(r, opts.where ?? opts.filter ?? {}));
      for (const ord of [...(opts.orderBy ?? [])].reverse()) {
        const dir = ord.order === 'desc' ? -1 : 1;
        out = [...out].sort((a, b) => (a[ord.field] < b[ord.field] ? -dir : a[ord.field] > b[ord.field] ? dir : 0));
      }
      if (typeof opts.limit === 'number') out = out.slice(0, opts.limit);
      return out.map((r) => ({ ...r }));
    },
    async insert(object: string, data: any) { rows(object).push({ ...data }); return { ...data }; },
    async update(object: string, data: any, options?: EngineUpdateDispatchInput) {
      const dispatch = assertEngineUpdateDispatch(data, options);
      const targets = dispatch.kind === 'by-id'
        ? rows(object).filter((r) => r.id === dispatch.id)
        : rows(object).filter((r) => matches(r, options?.where));
      for (const r of targets) Object.assign(r, data);
      return dispatch.kind === 'by-id' ? (targets[0] ? { ...targets[0] } : null) : targets.length;
    },
    async delete(object: string, options?: EngineDeleteDispatchInput) {
      const dispatch = assertEngineDeleteDispatch(options);
      const list = rows(object);
      const targets = dispatch.kind === 'by-id'
        ? list.filter((r) => r.id === dispatch.id)
        : list.filter((r) => matches(r, options?.where));
      tables.set(object, list.filter((r) => !targets.includes(r)));
      return dispatch.kind === 'by-id' ? targets.length > 0 : targets.length;
    },
  };
}

const held = (row: any) => (row?.prior_values_json == null ? undefined : JSON.parse(row.prior_values_json));

describe('#40399 the set\'s kind and the triggering save (R2)', () => {
  it('leaves out the stamps, the status mirror field, computed, credential and internal fields', () => {
    const fake = makeFakeEngine();
    expect(heldFieldKindOf(fake, OBJECT, 'approval_state')).toEqual(['name', 'amount', 'category', 'note']);
    expect(heldFieldKindOf(fake, 'unknown_object', null)).toBeUndefined();
  });

  it('holds the changed fields with their values before the save, and none for another record\'s pre-image', () => {
    const fields = heldFieldKindOf(makeFakeEngine(), OBJECT, 'approval_state');
    expect(priorValuesOf(SAVED, BEFORE, fields, 'approval_state')).toEqual({ amount: 500 });
    expect(priorValuesOf(SAVED, { ...BEFORE, id: 'x2' }, fields)).toBeNull();
    expect(priorValuesOf(SAVED, null, fields)).toBeNull();
    expect(priorValuesOf(SAVED, {}, fields)).toBeNull();
    expect(priorValuesOf(SAVED, { ...SAVED }, fields)).toEqual({});
  });

  it('grows only by fields not yet held, and a held value never changes (R8 ▲9)', () => {
    const fields = ['name', 'amount', 'category', 'note'];
    const sendBack = { name: 'Trip', amount: 900, category: 'travel', note: 'n1' };
    const live = { name: 'Trip 2', amount: 950, category: 'travel', note: 'n1' };
    expect(grownPriorValues({ amount: 500 }, sendBack, live, fields)).toEqual({ amount: 500, name: 'Trip' });
    expect(grownPriorValues(null, sendBack, live, fields)).toBeNull();
    expect(grownPriorValues(undefined, sendBack, live, fields)).toBeUndefined();
    const same = { amount: 500 };
    expect(grownPriorValues(same, sendBack, { ...sendBack }, fields)).toBe(same);
  });
});

describe('#40399 a request stores its prior values and readings through the flow', () => {
  let automation: AutomationEngine;
  let service: ApprovalService;
  let fake: ReturnType<typeof makeFakeEngine>;

  const REVIEW = { approvers: [{ type: 'user', value: 'u1' }], approvalStatusField: 'approval_state' };

  beforeEach(() => {
    automation = new AutomationEngine(noopLogger as any);
    fake = makeFakeEngine();
    fake.tables.set(OBJECT, [{ ...SAVED }]);
    let t = Date.parse('2026-12-11T00:00:00Z');
    service = new ApprovalService({ engine: fake as any, logger: noopLogger, clock: { now: () => new Date((t += 1000)) } });
    service.attachAutomation(automation);
    registerApprovalNode(automation, service, noopLogger);
    automation.registerNodeExecutor({ type: 'mark', async execute() { return { success: true }; } });
    automation.registerFlow('expense_approval', {
      name: 'expense_approval', label: 'Expense Approval', type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'review', type: 'approval', label: 'Review', config: REVIEW },
        { id: 'final', type: 'approval', label: 'Final', config: { ...REVIEW, approvers: [{ type: 'user', value: 'u2' }] } },
        { id: 'wait_revision', type: APPROVAL_REVISE_NODE_TYPE, label: 'Awaiting Revision' },
        { id: 'on_approved', type: 'mark', label: 'Approved' },
        { id: 'on_rejected', type: 'mark', label: 'Rejected' },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'review' },
        { id: 'e2', source: 'review', target: 'final', label: 'approve' },
        { id: 'e3', source: 'review', target: 'on_rejected', label: 'reject' },
        { id: 'e4', source: 'review', target: 'wait_revision', label: 'revise' },
        { id: 'e5', source: 'wait_revision', target: 'review', label: 'resubmit', type: 'back' },
        { id: 'e6', source: 'final', target: 'on_approved', label: 'approve' },
        { id: 'e7', source: 'final', target: 'on_rejected', label: 'reject' },
        { id: 'e8', source: 'on_approved', target: 'end' },
        { id: 'e9', source: 'on_rejected', target: 'end' },
      ],
    });
  });

  const requests = () => fake.find('sys_approval_request', { orderBy: [{ field: 'created_at', order: 'asc' }] });
  const pending = async () => (await fake.find('sys_approval_request', { where: { status: 'pending' } }))[0];
  const editRecord = (patch: Record<string, unknown>) => Object.assign(fake.tables.get(OBJECT)![0], patch);

  it('an update-started run: the set of the save, the opening reading, the snapshot as the run copy', async () => {
    const paused = await automation.execute('expense_approval', { object: OBJECT, record: SAVED, previous: BEFORE, userId: 'submitter' });
    expect(paused.status).toBe('paused');
    const row = await pending();
    expect(held(row)).toEqual({
      prior_values: { amount: 500 },
      prior_values_from_send_back: [],
      opening_reading: { name: 'Trip', amount: 900, category: 'travel', note: 'n1' },
    });
    expect(JSON.parse(row.payload_json)).toMatchObject({ id: 'x1', amount: 900 });
  });

  it('a manual start holds no prior values, a recorded null, and still keeps its opening reading (#40819 line 1)', async () => {
    await automation.execute('expense_approval', { object: OBJECT, record: SAVED, userId: 'submitter' });
    const stored = held(await pending());
    expect(stored).toHaveProperty('prior_values', null);
    expect(stored.opening_reading).toEqual({ name: 'Trip', amount: 900, category: 'travel', note: 'n1' });
    const served = await service.getRequest((await pending()).id, { isSystem: true, positions: [], permissions: [] } as any);
    expect(served).toHaveProperty('prior_values', null);
    expect(served!.opening_reading).toEqual(stored.opening_reading);
  });

  it('the approvals door serves a restricted approver the readings narrowed as the snapshot is', async () => {
    await automation.execute('expense_approval', { object: OBJECT, record: SAVED, previous: BEFORE, userId: 'submitter' });
    const readable = ['id', 'name', 'category', 'note'];
    service.attachFieldVisibility({
      async getReadableFields(object: string, context?: any) {
        if (object !== OBJECT) return undefined;
        return context?.isSystem ? Object.keys(SCHEMA.fields) : readable;
      },
      async getQueryableFields(object: string, context?: any) {
        if (object !== OBJECT) return undefined;
        return context?.isSystem ? Object.keys(SCHEMA.fields) : readable;
      },
    } as any);
    const id = (await pending()).id;
    const [listed] = await service.listRequests({ object: OBJECT } as any, asUser('u1'));
    const one = await service.getRequest(id, asUser('u1'));
    for (const row of [listed, one!]) {
      expect(row.prior_values).toEqual({});
      expect(row.opening_reading).not.toHaveProperty('amount');
      expect(row.payload).not.toHaveProperty('amount');
    }
    // Per reader: a reader served every field reads the same request whole.
    const whole = await service.getRequest(id, { isSystem: true, positions: [], permissions: [] } as any);
    expect(whole!.prior_values).toEqual({ amount: 500 });
    expect(whole!.opening_reading).toHaveProperty('amount', 900);
    expect(whole!.payload).toHaveProperty('amount', 900);
  });

  it("the approvals door withholds the prior values whenever the reader's field answer is unavailable", async () => {
    await automation.execute('expense_approval', { object: OBJECT, record: SAVED, previous: BEFORE, userId: 'submitter' });
    const id = (await pending()).id;
    // No field-visibility source is wired on this service.
    const [listed] = await service.listRequests({ object: OBJECT } as any, asUser('u1'));
    const one = await service.getRequest(id, asUser('u1'));
    for (const row of [listed, one!]) {
      expect(row.id).toBe(id);
      for (const key of ['prior_values', 'opening_reading', 'send_back_reading']) expect(row).not.toHaveProperty(key);
    }
    // A system reader is served them whole.
    const whole = await service.getRequest(id, { isSystem: true, positions: [], permissions: [] } as any);
    expect(whole!.prior_values).toEqual({ amount: 500 });
  });

  it('a later step carries the same originals and takes its own opening reading; the snapshot does not move (#40819 lines 2, 4)', async () => {
    await automation.execute('expense_approval', { object: OBJECT, record: SAVED, previous: BEFORE, userId: 'submitter' });
    const first = await pending();
    editRecord({ note: 'edited while pending' });
    await service.decide(first.id, { decision: 'approve', actorId: 'u1' } as any, asUser('u1'));
    const second = await pending();
    expect(second.flow_node_id).toBe('final');
    expect(held(second).prior_values).toEqual({ amount: 500 });
    expect(held(second).opening_reading.note).toBe('edited while pending');
    expect(second.payload_json).toBe(first.payload_json);
  });

  it('a send-back takes a reading; the resubmit grows the set by the window\'s first changes and the next round carries it', async () => {
    await automation.execute('expense_approval', { object: OBJECT, record: SAVED, previous: BEFORE, userId: 'submitter' });
    const round1 = await pending();
    await service.sendBack(round1.id, { actorId: 'u1' } as any, asUser('u1'));
    const returned = (await requests()).find((r: any) => r.id === round1.id);
    expect(held(returned).send_back_reading).toEqual({ name: 'Trip', amount: 900, category: 'travel', note: 'n1' });
    expect(held(returned).prior_values).toEqual({ amount: 500 });

    // Inside the window: a held field revised again, a new field changed.
    editRecord({ amount: 950, category: 'meals' });
    await service.resubmit(round1.id, {} as any, asUser('submitter'));

    const grown = held((await requests()).find((r: any) => r.id === round1.id));
    expect(grown.prior_values).toEqual({ amount: 500, category: 'travel' });
    const round2 = await pending();
    expect(round2.id).not.toBe(round1.id);
    expect(held(round2).prior_values).toEqual({ amount: 500, category: 'travel' });
    expect(held(round2).opening_reading).toEqual({ name: 'Trip', amount: 950, category: 'meals', note: 'n1' });
    expect(held(round2)).not.toHaveProperty('send_back_reading');
    expect(round2.payload_json).toBe(round1.payload_json);
  });

  it('a resubmit whose edge re-enters an earlier step than the one that sent back carries the grown set there', async () => {
    automation.registerFlow('expense_back_to_first', {
      name: 'expense_back_to_first', label: 'Expense Back To First', type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'review', type: 'approval', label: 'Review', config: REVIEW },
        { id: 'final', type: 'approval', label: 'Final', config: { ...REVIEW, approvers: [{ type: 'user', value: 'u2' }] } },
        { id: 'wait_revision', type: APPROVAL_REVISE_NODE_TYPE, label: 'Awaiting Revision' },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [
        { id: 'b1', source: 'start', target: 'review' },
        { id: 'b2', source: 'review', target: 'final', label: 'approve' },
        { id: 'b3', source: 'review', target: 'end', label: 'reject' },
        { id: 'b4', source: 'final', target: 'end', label: 'approve' },
        { id: 'b5', source: 'final', target: 'end', label: 'reject' },
        { id: 'b6', source: 'final', target: 'wait_revision', label: 'revise' },
        // The resubmit re-enters the FIRST step, not the one that sent back.
        { id: 'b7', source: 'wait_revision', target: 'review', label: 'resubmit', type: 'back' },
      ],
    });
    await automation.execute('expense_back_to_first', { object: OBJECT, record: SAVED, previous: BEFORE, userId: 'submitter' });
    const first = await pending();
    expect(first.flow_node_id).toBe('review');
    await service.decide(first.id, { decision: 'approve', actorId: 'u1' } as any, asUser('u1'));
    const second = await pending();
    expect(second.flow_node_id).toBe('final');
    await service.sendBack(second.id, { actorId: 'u2' } as any, asUser('u2'));
    editRecord({ category: 'meals' });
    await service.resubmit(second.id, {} as any, asUser('submitter'));

    expect(held((await requests()).find((r: any) => r.id === second.id)).prior_values).toEqual({ amount: 500, category: 'travel' });
    const reentered = await pending();
    expect(reentered.flow_node_id).toBe('review');
    expect(reentered.id).not.toBe(first.id);
    expect(held(reentered).prior_values).toEqual({ amount: 500, category: 'travel' });
  });

  it('a request says which prior values were first read at a send-back, on that request and on every later one (#45266)', async () => {
    // A step before the approval rewrote the category the save had left alone.
    fake.tables.set(OBJECT, [{ ...SAVED, category: 'rewritten' }]);
    await automation.execute('expense_approval', { object: OBJECT, record: SAVED, previous: BEFORE, userId: 'submitter' });
    const round1 = await pending();
    expect(held(round1).prior_values_from_send_back).toEqual([]);
    await service.sendBack(round1.id, { actorId: 'u1' } as any, asUser('u1'));
    editRecord({ amount: 950, category: 'travel' });
    await service.resubmit(round1.id, {} as any, asUser('submitter'));
    const round2 = await pending();
    await service.decide(round2.id, { decision: 'approve', actorId: 'u1' } as any, asUser('u1'));

    const all = await requests();
    expect(all.map((r: any) => r.flow_node_id)).toEqual(['review', 'review', 'final']);
    for (const r of all) {
      expect(held(r).prior_values).toEqual({ amount: 500, category: 'rewritten' });
      expect(held(r).prior_values_from_send_back).toEqual(['category']);
    }
    // The next step's request, at its own round 1, is served it beside the set.
    const served = await service.getRequest(all[2].id, { isSystem: true } as any);
    expect(served!.round).toBeUndefined();
    expect(served!.prior_values_from_send_back).toEqual(['category']);
  });

  it('a second revise window adds its names to the ones the request already carries (#45266)', async () => {
    await automation.execute('expense_approval', { object: OBJECT, record: SAVED, previous: BEFORE, userId: 'submitter' });
    const round1 = await pending();
    await service.sendBack(round1.id, { actorId: 'u1' } as any, asUser('u1'));
    editRecord({ category: 'meals' });
    await service.resubmit(round1.id, {} as any, asUser('submitter'));
    const round2 = await pending();
    await service.sendBack(round2.id, { actorId: 'u1' } as any, asUser('u1'));
    editRecord({ note: 'n2' });
    await service.resubmit(round2.id, {} as any, asUser('submitter'));

    const all = await requests();
    expect(all).toHaveLength(3);
    expect(held(all[0]).prior_values_from_send_back).toEqual(['category']);
    for (const r of all.slice(1)) {
      expect(held(r).prior_values).toEqual({ amount: 500, category: 'travel', note: 'n1' });
      expect(held(r).prior_values_from_send_back).toEqual(['category', 'note']);
    }
  });

  it('a request opened before the names were recorded gets none when its revise window closes (#45266)', async () => {
    await automation.execute('expense_approval', { object: OBJECT, record: SAVED, previous: BEFORE, userId: 'submitter' });
    const round1 = await pending();
    const row = fake.tables.get('sys_approval_request')!.find((r: any) => r.id === round1.id)!;
    const { prior_values_from_send_back: names, ...older } = held(row);
    expect(names).toEqual([]);
    row.prior_values_json = JSON.stringify(older);
    await service.sendBack(round1.id, { actorId: 'u1' } as any, asUser('u1'));
    editRecord({ category: 'meals' });
    await service.resubmit(round1.id, {} as any, asUser('submitter'));

    const all = await requests();
    expect(all).toHaveLength(2);
    for (const r of all) {
      expect(held(r).prior_values).toEqual({ amount: 500, category: 'travel' });
      expect(held(r)).not.toHaveProperty('prior_values_from_send_back');
    }
  });

  it('a resubmit whose prior-values write fails still resumes the run, with one resubmit action row', async () => {
    await automation.execute('expense_approval', { object: OBJECT, record: SAVED, previous: BEFORE, userId: 'submitter' });
    const round1 = await pending();
    await service.sendBack(round1.id, { actorId: 'u1' } as any, asUser('u1'));
    editRecord({ category: 'meals' });
    const update = fake.update.bind(fake);
    fake.update = async (object: string, data: any, options?: EngineUpdateDispatchInput) => {
      if (object === 'sys_approval_request' && data?.id === round1.id && 'prior_values_json' in data && !('status' in data)) {
        throw new Error('storage refused the write');
      }
      return update(object, data, options);
    };

    const result = await service.resubmit(round1.id, {} as any, asUser('submitter'));

    expect(result.resumed).toBe(true);
    const round2 = await pending();
    expect(round2.id).not.toBe(round1.id);
    expect(round2.flow_node_id).toBe('review');
    const actions = await fake.find('sys_approval_action', { where: { request_id: round1.id, action: 'resubmit' } });
    expect(actions).toHaveLength(1);
    // The write failed, so the returned request keeps the set as it was.
    expect(held((await requests()).find((r: any) => r.id === round1.id)).prior_values).toEqual({ amount: 500 });
  });

  it('a recall from the window grows the set on the recalled request', async () => {
    await automation.execute('expense_approval', { object: OBJECT, record: SAVED, previous: BEFORE, userId: 'submitter' });
    const round1 = await pending();
    await service.sendBack(round1.id, { actorId: 'u1' } as any, asUser('u1'));
    editRecord({ name: 'Trip (revised)' });
    await service.recall(round1.id, {} as any, asUser('submitter'));
    const recalled = (await requests()).find((r: any) => r.id === round1.id);
    expect(recalled.status).toBe('recalled');
    expect(held(recalled).prior_values).toEqual({ amount: 500, name: 'Trip' });
  });

  it('a create-started set stays none through a revision', async () => {
    await automation.execute('expense_approval', { object: OBJECT, record: SAVED, userId: 'submitter' });
    const round1 = await pending();
    await service.sendBack(round1.id, { actorId: 'u1' } as any, asUser('u1'));
    editRecord({ category: 'meals' });
    await service.resubmit(round1.id, {} as any, asUser('submitter'));
    expect(held(await pending())).toHaveProperty('prior_values', null);
  });

  it('a request opened in a subflow under the triggered run holds the prior values too (▲3)', async () => {
    installBuiltinNodes(automation, { logger: noopLogger, getService() { throw new Error('none'); } } as any);
    // The approval nodes, registered again over the built-ins.
    registerApprovalNode(automation, service, noopLogger);
    automation.registerFlow('expense_parent', {
      name: 'expense_parent', label: 'Expense Parent', type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'sub', type: 'subflow', label: 'Approval subflow', config: { flowName: 'expense_approval' } },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [{ id: 'p1', source: 'start', target: 'sub' }, { id: 'p2', source: 'sub', target: 'end' }],
    });
    const started = await automation.execute('expense_parent', { object: OBJECT, record: SAVED, previous: BEFORE, userId: 'submitter' });
    expect(started.status).toBe('paused');
    expect(held(await pending()).prior_values).toEqual({ amount: 500 });
  });
});

/**
 * [R3 / R8 ▲9] The set is the approval's, not a step's. Steps that run
 * together each open their own requests of one approval, and a revision's
 * growth is written on the request that was sent back: every later opening
 * carries the sets of every earlier request of the approval merged, the
 * earliest-held value kept, whichever step it opens.
 */
describe('#40399 the opening carries the approval\'s set', () => {
  const ROOT = 'run_root';
  /** A request of the approval as the store holds it. */
  const request = (id: string, node: string, at: string, prior: unknown, extra: Record<string, unknown> = {}) => ({
    id, object_name: OBJECT, record_id: 'x1', root_run_id: ROOT, flow_run_id: ROOT, flow_node_id: node,
    status: 'returned', created_at: at,
    prior_values_json: JSON.stringify({ prior_values: prior, opening_reading: {}, ...extra }),
  });

  /** Two steps on branches that run together: A was sent back and grew its set; B opened after A. */
  function parallelSteps() {
    const fake = makeFakeEngine();
    fake.tables.set(OBJECT, [{ ...SAVED }]);
    fake.tables.set('sys_approval_request', [
      request('req_a1', 'step_a', '2026-12-11T00:00:01Z', { amount: 500, category: 'travel' }),
      { ...request('req_b1', 'step_b', '2026-12-11T00:00:02Z', { amount: 500 }), status: 'pending' },
    ]);
    return fake;
  }

  const open = (fake: ReturnType<typeof makeFakeEngine>, _nodeId: string, extra: Record<string, unknown> = {}) =>
    heldReadingsAtOpening(fake as any, {
      object: OBJECT, recordId: 'x1', runId: ROOT, rootRunId: ROOT,
      record: SAVED, previous: BEFORE, statusField: 'approval_state', ...extra,
    }, noopLogger).then((raw) => (raw == null ? undefined : JSON.parse(raw)));

  it("the next round of a step sent back carries that step's grown set, not a later sibling's", async () => {
    const out = await open(parallelSteps(), 'step_a');
    expect(out.prior_values).toEqual({ amount: 500, category: 'travel' });
  });

  it("the next round of the sibling carries the approval's set, the other step's growth included", async () => {
    const out = await open(parallelSteps(), 'step_b');
    expect(out.prior_values).toEqual({ amount: 500, category: 'travel' });
  });

  it('a request of another approval on the same record is not carried', async () => {
    const fake = parallelSteps();
    fake.tables.get('sys_approval_request')!.push({
      ...request('req_other', 'step_a', '2026-12-11T00:00:00Z', { note: 'other' }), root_run_id: 'run_other', flow_run_id: 'run_other',
    });
    const out = await open(fake, 'step_a');
    expect(out.prior_values).toEqual({ amount: 500, category: 'travel' });
  });

  it("a step with no earlier request of its own carries every earlier request's set, the earliest-held value kept", async () => {
    const fake = parallelSteps();
    fake.tables.get('sys_approval_request')!.push(
      request('req_b2', 'step_b', '2026-12-11T00:00:03Z', { amount: 999, note: 'n0' }),
    );
    const out = await open(fake, 'step_c');
    expect(out.prior_values).toEqual({ amount: 500, category: 'travel', note: 'n0' });
  });

  it('an earlier request that records no set leaves the carried set not recorded', async () => {
    const fake = parallelSteps();
    fake.tables.get('sys_approval_request')!.push({
      ...request('req_old', 'step_c', '2026-12-11T00:00:00Z', null), prior_values_json: null,
    });
    const out = await open(fake, 'step_c');
    expect(out).not.toHaveProperty('prior_values');
    expect(out.opening_reading).toEqual({ name: 'Trip', amount: 900, category: 'travel', note: 'n1' });
  });

  it('the names of the values read at a send-back are carried from every earlier request, or not at all (#45266)', async () => {
    const fake = parallelSteps();
    const rows = fake.tables.get('sys_approval_request')!;
    rows[0] = request('req_a1', 'step_a', '2026-12-11T00:00:01Z', { amount: 500, category: 'travel' }, { prior_values_from_send_back: ['category'] });
    rows[1] = request('req_b1', 'step_b', '2026-12-11T00:00:02Z', { amount: 500, note: 'n0' }, { prior_values_from_send_back: ['note'] });
    expect((await open(fake, 'step_c')).prior_values_from_send_back).toEqual(['category', 'note']);
    // One written before requests recorded the names: which of its values came from a send-back is not known.
    rows.push(request('req_old', 'step_b', '2026-12-11T00:00:03Z', { amount: 500, name: 'Trip 0' }));
    const out = await open(fake, 'step_c');
    expect(out.prior_values).toEqual({ amount: 500, category: 'travel', note: 'n0', name: 'Trip 0' });
    expect(out).not.toHaveProperty('prior_values_from_send_back');
  });

  it('the set is still written when the record cannot be read for the opening reading', async () => {
    const fake = makeFakeEngine();
    fake.tables.set(OBJECT, [{ ...SAVED }]);
    const find = fake.find.bind(fake);
    fake.find = async (object: string, opts: any = {}) => {
      if (object === OBJECT) throw new Error('record read failed');
      return find(object, opts);
    };
    const out = await open(fake, 'step_a');
    expect(out).toEqual({ prior_values: { amount: 500 }, prior_values_from_send_back: [] });
  });

  it('a record the opening already read is the opening reading; it is not read again', async () => {
    const fake = makeFakeEngine();
    fake.tables.set(OBJECT, [{ ...SAVED }]);
    const reads: string[] = [];
    const find = fake.find.bind(fake);
    fake.find = async (object: string, opts: any = {}) => { reads.push(object); return find(object, opts); };
    const out = await open(fake, 'step_a', { stored: { ...SAVED, note: 'as read' } });
    expect(out.opening_reading.note).toBe('as read');
    expect(reads).not.toContain(OBJECT);
  });
});
