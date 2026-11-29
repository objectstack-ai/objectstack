// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 Execution item 7; #37766 slice N45] The opening check's
 * conditions, reported where a flow or an object is published, over fixtures:
 * the flow publish and the walk up its callers (the written body in place, a
 * flow that calls itself, two that call each other, the cap), the object
 * publish (the written object in place, only its own gaps), and the four
 * things a publish does not refuse: a draft, a callee that cannot be read, a
 * host with no `job` service, an application with no declaration. The gate's
 * registration and its refusal are pinned below; the real metadata door in
 * `approval-publish-gate-37766.integration.test.ts`.
 */

import { describe, expect, it, vi } from 'vitest';
import type { OpeningFlowBody, OpeningFlowNode } from './approval-opening-check.js';
import {
  MAX_PUBLISH_ROOTS,
  judgeApprovalPublish,
  rootObjectsOf,
  type PublishCheckSource,
  type PublishedItem,
} from './approval-publish-check.js';
import { ApprovalPublishRefusedError, registerApprovalPublishGates, type ApprovalPublishGateContext } from './approval-publish-gate.js';

const STATUSES = ['draft', 'pending', 'returned', 'approved', 'rejected', 'recalled'];
const statusField = (options: unknown[] = STATUSES.map((v) => ({ value: v, label: v }))) => ({ type: 'select', options });

/** An object that closes on `approved` and `rejected` of `status`, and meets every condition. */
const invoice = (over: Record<string, unknown> = {}) =>
  ({ name: 'invoice', closedStates: { status: ['approved', 'rejected'] }, fields: { status: statusField() }, ...over });
/** The same object, declaring no `closedStates`. */
const openInvoice = () => ({ name: 'invoice', fields: { status: statusField() } });
/** An object that does not declare `pending` on its approval field: the first D5 condition fails. */
const noPendingInvoice = () => invoice({ fields: { status: statusField(['draft', 'approved', 'rejected']) } });
const memo = { name: 'memo', closedStates: { status: ['approved'] }, fields: { status: statusField(['draft', 'approved']) } };

const DESCRIPTORS: Record<string, { supportsPause?: unknown }> = {
  wait: { supportsPause: true }, approval: { supportsPause: true }, decision: {}, subflow: {}, map: {},
};

const n = (id: string, type: string, config: Record<string, unknown> = {}): OpeningFlowNode => ({ id, type, config });
const step = (id: string): OpeningFlowNode => n(id, 'approval', { approvalStatusField: 'status' });
const sub = (id: string, flowName: string): OpeningFlowNode => n(id, 'subflow', { flowName });

/** A body whose nodes run one after another; `start` names `object` where given. */
function chain(object: string | null, ...nodes: OpeningFlowNode[]): OpeningFlowBody {
  const all = [n('start', 'start', object ? { objectName: object } : {}), ...nodes, n('end', 'end')];
  return { nodes: all, edges: all.slice(1).map((b, i) => ({ source: all[i]!.id, target: b.id })) };
}

function source(spec: { objects?: Record<string, unknown>; flows?: Record<string, OpeningFlowBody>; listFlows?: boolean }): PublishCheckSource & { flowReads: string[] } {
  const objects = spec.objects ?? { invoice: invoice() };
  const flows = spec.flows ?? {};
  const flowReads: string[] = [];
  return {
    flowReads,
    objectSchema: (name) => objects[name],
    allObjects: () => Object.values(objects),
    flowNames: async () => (spec.listFlows === false ? undefined : Object.keys(flows)),
    flow: async (name) => { flowReads.push(name); return flows[name] ? { key: name, body: flows[name]! } : null; },
    calleeFlow: async (name) => (flows[name] ? { key: name, body: flows[name]! } : null),
    nodeDescriptor: (type) => DESCRIPTORS[type],
  };
}

const flowWrite = (name: string, body: OpeningFlowBody): PublishedItem => ({ type: 'flow', name, body });
const objectWrite = (body: Record<string, unknown>): PublishedItem => ({ type: 'object', name: String(body.name), body });
const kinds = (gaps: { kind: string }[]) => gaps.map((g) => g.kind);

describe('the publish check: a flow', () => {
  it('refuses a flow whose approval cannot show itself in progress on the field its object closes on', async () => {
    const out = await judgeApprovalPublish(flowWrite('F', chain('invoice', step('a1'))), source({ objects: { invoice: noPendingInvoice() } }));
    expect(out.gaps).toEqual([{ kind: 'no_pending_option', flow: 'F', step: 'a1', object: 'invoice', field: 'status' }]);
    expect(out.capped).toBe(false);
  });

  it('lets a flow through that meets every condition', async () => {
    const out = await judgeApprovalPublish(flowWrite('F', chain('invoice', step('a1'), n('d', 'decision'), step('a2'))), source({}));
    expect(out.gaps).toEqual([]);
  });

  it('judges the written body, not the one the engine holds', async () => {
    const held = { F: chain('invoice', step('a1'), step('a2')) };
    const written = chain('invoice', step('a1'), n('w', 'wait'), step('a2'));
    const out = await judgeApprovalPublish(flowWrite('F', written), source({ flows: held }));
    expect(kinds(out.gaps)).toEqual(['pause_between_steps']);
  });

  it('judges a flow that calls the written flow as a root, with the written body in place', async () => {
    // The written subflow holds a pause between two steps; it starts on no
    // record itself, so only its caller, which starts on an invoice, shows it.
    const flows = { P: chain('invoice', sub('s', 'C')), C: chain(null, step('a1'), step('a2')) };
    const written = chain(null, step('a1'), n('w', 'wait'), step('a2'));
    const out = await judgeApprovalPublish(flowWrite('C', written), source({ flows }));
    expect(out.gaps).toEqual([{ kind: 'pause_between_steps', flow: 'C', node: 'w', type: 'wait', object: 'invoice' }]);
  });

  it('walks up the callers to any depth', async () => {
    const flows = {
      G: chain('invoice', sub('s', 'P')),
      P: chain(null, sub('s', 'C')),
      C: chain(null, step('a1')),
    };
    const out = await judgeApprovalPublish(flowWrite('C', chain(null, step('a1'))), source({ flows, objects: { invoice: noPendingInvoice() } }));
    expect(out.gaps).toEqual([{ kind: 'no_pending_option', flow: 'C', step: 'a1', object: 'invoice', field: 'status' }]);
  });

  it('ends the walk on a flow that calls itself', async () => {
    const self = chain('invoice', step('a1'), sub('again', 'F'));
    const out = await judgeApprovalPublish(flowWrite('F', self), source({ flows: { F: self }, objects: { invoice: noPendingInvoice() } }));
    expect(kinds(out.gaps)).toContain('no_pending_option');
    expect(out.capped).toBe(false);
  });

  it('ends the walk on two flows that call each other', async () => {
    const flows = { A: chain('invoice', sub('s', 'B')), B: chain(null, step('b1'), sub('s', 'A')) };
    const out = await judgeApprovalPublish(flowWrite('B', flows.B), source({ flows, objects: { invoice: noPendingInvoice() } }));
    expect(out.gaps).toEqual([{ kind: 'no_pending_option', flow: 'B', step: 'b1', object: 'invoice', field: 'status' }]);
    expect(out.capped).toBe(false);
  });

  it(`stops at ${MAX_PUBLISH_ROOTS} roots, refuses nothing for the cap, and says it stopped`, async () => {
    // The written flow and MAX_PUBLISH_ROOTS callers: one root past the cap.
    // Each caller starts on a memo, whose field meets every condition, so the
    // roots the walk reaches find nothing, and the one past it is not judged.
    const flows: Record<string, OpeningFlowBody> = { C: chain(null, step('a1')) };
    for (let i = 0; i < MAX_PUBLISH_ROOTS; i++) flows[`P${String(i).padStart(3, '0')}`] = chain('memo', sub('s', 'C'));
    const objects = { invoice: invoice(), memo: { ...memo, fields: { status: statusField() } } };
    const out = await judgeApprovalPublish(flowWrite('C', flows.C!), source({ flows, objects }));
    expect(out.capped).toBe(true);
    expect(out.gaps).toEqual([]);
  });

  it('judges a flow whose start input is a record of a closing object (#29425) on that object', async () => {
    const body = { ...chain(null, step('a1')), variables: [{ name: 'doc', type: 'record', isInput: true, objectName: 'invoice' }] };
    expect(rootObjectsOf(body)).toEqual(['invoice']);
    const out = await judgeApprovalPublish(flowWrite('F', body), source({ objects: { invoice: noPendingInvoice() } }));
    expect(kinds(out.gaps)).toEqual(['no_pending_option']);
  });
});

describe('the publish check: an object', () => {
  it('refuses an object that starts to close on its approval field where a held approval cannot show itself in progress', async () => {
    const flows = { F: chain('invoice', step('a1'), n('w', 'wait'), step('a2')) };
    const out = await judgeApprovalPublish(objectWrite(invoice()), source({ flows, objects: { invoice: openInvoice() } }));
    expect(out.gaps).toEqual([{ kind: 'pause_between_steps', flow: 'F', node: 'w', type: 'wait', object: 'invoice' }]);
  });

  it('judges the written object, not the one the engine holds', async () => {
    const flows = { F: chain('invoice', step('a1')) };
    const out = await judgeApprovalPublish(objectWrite(noPendingInvoice()), source({ flows, objects: { invoice: invoice() } }));
    expect(kinds(out.gaps)).toEqual(['no_pending_option']);
  });

  it('lets an object through that drops its closedStates, in an application where no other object declares the key', async () => {
    const flows = { F: chain('invoice', step('a1'), n('w', 'wait'), step('a2')) };
    const src = source({ flows, objects: { invoice: invoice() } });
    const out = await judgeApprovalPublish(objectWrite(openInvoice()), src);
    expect(out.gaps).toEqual([]);
    expect(src.flowReads, 'nothing is read').toEqual([]);
  });

  it('reports only the written object\'s gaps', async () => {
    // F acts on the invoice (closing, sound) and maps over memos (closing, no pending).
    const flows = {
      F: chain('invoice', step('a1'), n('m', 'map', { flowName: 'M', itemObject: 'memo' })),
      M: chain(null, step('m1')),
    };
    const objects = { invoice: invoice(), memo };
    const onInvoice = await judgeApprovalPublish(objectWrite(invoice()), source({ flows, objects }));
    expect(onInvoice.gaps.every((g) => (g as { object?: string }).object === 'invoice')).toBe(true);
    const onMemo = await judgeApprovalPublish(objectWrite(memo), source({ flows, objects }));
    expect(onMemo.gaps.length).toBeGreaterThan(0);
    expect(onMemo.gaps.every((g) => (g as { object?: string }).object === 'memo')).toBe(true);
  });

  it('judges a flow that maps over the object\'s records', async () => {
    const flows = { F: chain(null, n('m', 'map', { flowName: 'M', itemObject: 'invoice' })), M: chain(null, step('a1')) };
    const out = await judgeApprovalPublish(objectWrite(noPendingInvoice()), source({ flows, objects: { invoice: openInvoice() } }));
    expect(kinds(out.gaps)).toEqual(['no_pending_option']);
  });

  it('judges no flow where the engine cannot list its flows', async () => {
    const flows = { F: chain('invoice', step('a1')) };
    const out = await judgeApprovalPublish(objectWrite(noPendingInvoice()), source({ flows, objects: { invoice: openInvoice() }, listFlows: false }));
    expect(out.gaps).toEqual([]);
  });
});

describe('the publish check: a package publish', () => {
  // The batch adds `closedStates` to invoice and repairs the held flow F (the wait goes) in one publish.
  const heldF = chain('invoice', step('a1'), n('w', 'wait'), step('a2'));
  const fixedF = { name: 'F', ...chain('invoice', step('a1'), n('d', 'decision'), step('a2')) };

  it('judges the object against the batch\'s repaired flow when the object is promoted first', async () => {
    const item: PublishedItem = { ...objectWrite(invoice()), pending: { objects: [invoice()], flows: [fixedF] } };
    const out = await judgeApprovalPublish(item, source({ flows: { F: heldF }, objects: { invoice: openInvoice() } }));
    expect(out.gaps).toEqual([]);
  });

  it('judges the flow against the batch\'s closing object when the flow is promoted first', async () => {
    const pausing = { name: 'F', ...heldF };
    const item: PublishedItem = { ...flowWrite('F', heldF), pending: { objects: [invoice()], flows: [pausing] } };
    const out = await judgeApprovalPublish(item, source({ flows: { F: heldF }, objects: { invoice: openInvoice() } }));
    expect(out.gaps).toEqual([{ kind: 'pause_between_steps', flow: 'F', node: 'w', type: 'wait', object: 'invoice' }]);
  });

  it('still refuses the object where the batch leaves the held flow pausing', async () => {
    const item: PublishedItem = { ...objectWrite(invoice()), pending: { objects: [invoice()], flows: [] } };
    const out = await judgeApprovalPublish(item, source({ flows: { F: heldF }, objects: { invoice: openInvoice() } }));
    expect(kinds(out.gaps)).toEqual(['pause_between_steps']);
  });

  it('judges a flow the batch adds and the engine does not hold yet', async () => {
    const newG = { name: 'G', ...chain('invoice', step('a1'), n('w', 'wait'), step('a2')) };
    const item: PublishedItem = { ...objectWrite(invoice()), pending: { objects: [invoice()], flows: [newG] } };
    const out = await judgeApprovalPublish(item, source({ flows: {}, objects: { invoice: openInvoice() } }));
    expect(out.gaps).toEqual([{ kind: 'pause_between_steps', flow: 'G', node: 'w', type: 'wait', object: 'invoice' }]);
  });
});

describe('the publish check: what it does not refuse', () => {
  it('does not refuse a callee it cannot read', async () => {
    const out = await judgeApprovalPublish(flowWrite('F', chain('invoice', step('a1'), sub('s', 'missing'))), source({}));
    expect(out.gaps).toEqual([]);
  });

  it('judges what it can read beside a callee it cannot read', async () => {
    const out = await judgeApprovalPublish(
      flowWrite('F', chain('invoice', step('a1'), sub('s', 'missing'))),
      source({ objects: { invoice: noPendingInvoice() } }),
    );
    expect(kinds(out.gaps)).toEqual(['no_pending_option']);
  });

  it('does not refuse for the host: it judges as if the host ran a job service', async () => {
    // At the first request, an approval on a closing object refuses on a host
    // with no job service; at publish, that host fact is not judged.
    const out = await judgeApprovalPublish(flowWrite('F', chain('invoice', step('a1'))), source({}));
    expect(kinds(out.gaps)).not.toContain('no_job_service');
    expect(out.gaps).toEqual([]);
  });

  it('reads nothing in an application where no object declares closedStates', async () => {
    const flows = { P: chain('invoice', sub('s', 'F')) };
    const src = source({ flows, objects: { invoice: openInvoice() } });
    const out = await judgeApprovalPublish(flowWrite('F', chain('invoice', step('a1'), n('w', 'wait'), step('a2'))), src);
    expect(out.gaps).toEqual([]);
    expect(src.flowReads).toEqual([]);
  });

  it('judges nothing for a flow body with no nodes', async () => {
    const out = await judgeApprovalPublish({ type: 'flow', name: 'F', body: { name: 'F' } }, source({}));
    expect(out).toEqual({ gaps: [], capped: false });
  });
});

describe('the publish gates', () => {
  type Gate = (ctx: ApprovalPublishGateContext) => Promise<void>;
  function protocolDouble() {
    const gates = new Map<string, Gate[]>();
    return {
      gates,
      addAuthoringGate: (type: string, gate: Gate) => { gates.set(type, [...(gates.get(type) ?? []), gate]); },
    };
  }
  const ctx = (over: Partial<ApprovalPublishGateContext> = {}): ApprovalPublishGateContext =>
    ({ type: 'flow', name: 'F', state: 'active', body: chain('invoice', step('a1')), ...over });
  const refusing = async () => ({ gaps: [{ kind: 'no_pending_option' as const, flow: 'F', step: 'a1', object: 'invoice', field: 'status' }], capped: false });

  it('adds one gate on flow and one on object, and none to a protocol with no addAuthoringGate', () => {
    const p = protocolDouble();
    expect(registerApprovalPublishGates(p, refusing)).toBe(true);
    expect([...p.gates.keys()]).toEqual(['flow', 'object']);
    expect(registerApprovalPublishGates({ registerAuthoringGate: () => {} }, refusing)).toBe(false);
    expect(registerApprovalPublishGates(undefined, refusing)).toBe(false);
  });

  it('refuses an active write with a 400 VALIDATION_FAILED, in en and in the first locale the door states', async () => {
    const p = protocolDouble();
    registerApprovalPublishGates(p, refusing);
    const err = await p.gates.get('flow')![0]!(ctx({ userTextLocales: ['zh-CN', 'en'] })).catch((e) => e);
    expect(err).toBeInstanceOf(ApprovalPublishRefusedError);
    expect(err).toMatchObject({ code: 'VALIDATION_FAILED', status: 400, statusCode: 400 });
    expect(err.message).toMatch(/^flow F was not published: /);
    expect(err.message).toContain('Field status of invoice (step a1 of flow F) does not declare the value pending');
    expect(err.userMessage).toMatch(/^flow F 没有发布：/);
    expect(err.userMessage).toContain('没有声明值 pending');
  });

  it('does not judge a draft', async () => {
    const p = protocolDouble();
    const judge = vi.fn(refusing);
    registerApprovalPublishGates(p, judge);
    await expect(p.gates.get('flow')![0]!(ctx({ state: 'draft' }))).resolves.toBeUndefined();
    await expect(p.gates.get('object')![0]!(ctx({ type: 'object', state: 'draft' }))).resolves.toBeUndefined();
    expect(judge).not.toHaveBeenCalled();
  });

  it('refuses nothing when the judge fails, and logs it', async () => {
    const p = protocolDouble();
    const warn = vi.fn();
    registerApprovalPublishGates(p, async () => { throw new Error('boom'); }, { warn });
    await expect(p.gates.get('object')![0]!(ctx({ type: 'object' }))).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![1]).toMatchObject({ type: 'object', name: 'F', error: 'boom' });
  });

  it('says one sentence when the walk stopped at the cap, and refuses nothing for it', async () => {
    const p = protocolDouble();
    const warn = vi.fn();
    registerApprovalPublishGates(p, async () => ({ gaps: [], capped: true }), { warn });
    await expect(p.gates.get('flow')![0]!(ctx())).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain(`first ${MAX_PUBLISH_ROOTS} approval flows`);
  });

  it('hands the judge the type the gate is on, the name and the written body', async () => {
    const p = protocolDouble();
    const judge = vi.fn(async () => ({ gaps: [], capped: false }));
    registerApprovalPublishGates(p, judge);
    const body = { name: 'invoice' };
    await p.gates.get('object')![0]!(ctx({ type: 'object', name: 'invoice', body }));
    expect(judge).toHaveBeenCalledWith({ type: 'object', name: 'invoice', body });
  });

  it('hands the judge a package publish\'s other drafts', async () => {
    const p = protocolDouble();
    const judge = vi.fn(async () => ({ gaps: [], capped: false }));
    registerApprovalPublishGates(p, judge);
    const body = { name: 'invoice' };
    const pending = { objects: [body], flows: [{ name: 'F', nodes: [] }] };
    await p.gates.get('object')![0]!(ctx({ type: 'object', name: 'invoice', body, pending }));
    expect(judge).toHaveBeenCalledWith({ type: 'object', name: 'invoice', body, pending });
  });
});
