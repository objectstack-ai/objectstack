// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 Execution item 7 "The check", #37766 slice B] The read of an
 * approval's whole definition at its first request, over fixtures: each D5
 * condition as revised on 2026-11-27, the between-two-steps set it stamps, the
 * unread parts, and the host's `job` service. The service's wiring (root run,
 * later requests, the refusal and its locale) is pinned in
 * `approval-opening-check-37766.integration.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import {
  judgeApprovalOpening,
  type OpeningCheckSource,
  type OpeningFlowBody,
  type OpeningFlowNode,
  type OpeningGap,
} from './approval-opening-check.js';

const STATUSES = ['draft', 'pending', 'returned', 'approved', 'rejected', 'recalled'];

function statusField(extra: Record<string, unknown> = {}, options: unknown[] = STATUSES.map((v) => ({ value: v, label: v }))) {
  return { type: 'select', options, ...extra };
}

/** An object that closes on `approved` and `rejected` of `status`, and meets every condition. */
function invoice(over: Record<string, unknown> = {}) {
  return { name: 'invoice', closedStates: { status: ['approved', 'rejected'] }, fields: { status: statusField() }, ...over };
}

const memo = { name: 'memo', fields: { status: statusField() } };

const DESCRIPTORS: Record<string, { supportsPause?: unknown; aliasOf?: unknown }> = {
  wait: { supportsPause: true },
  screen: { supportsPause: true },
  approval: { supportsPause: true },
  decision: {},
  assignment: {},
  update_record: {},
  create_record: {},
  loop: {},
  parallel: {},
  try_catch: {},
};

function source(spec: {
  objects?: Record<string, unknown>;
  flows?: Record<string, OpeningFlowBody>;
  descriptors?: Record<string, { supportsPause?: unknown; aliasOf?: unknown } | 'unread'>;
  host?: boolean;
}): OpeningCheckSource & { read: string[] } {
  const objects = spec.objects ?? { invoice: invoice(), memo };
  const descriptors = { ...DESCRIPTORS, ...spec.descriptors };
  const read: string[] = [];
  return {
    read,
    objectSchema: (name) => { read.push(name); return objects[name]; },
    calleeFlow: async (name) => (spec.flows?.[name] ? { key: name, body: spec.flows[name]! } : null),
    nodeDescriptor: (type) => descriptors[type],
    hostRunsReconciler: spec.host ?? true,
  };
}

const step = (id: string, field: string | null = 'status'): OpeningFlowNode =>
  ({ id, type: 'approval', config: field ? { approvalStatusField: field } : {} });
const n = (id: string, type: string, config: Record<string, unknown> = {}): OpeningFlowNode => ({ id, type, config });

/** A body whose nodes run one after another, wrapped in `start` and `end`. */
function chain(...nodes: OpeningFlowNode[]): OpeningFlowBody {
  const all = [n('start', 'start'), ...nodes, n('end', 'end')];
  return { nodes: all, edges: all.slice(1).map((b, i) => ({ source: all[i]!.id, target: b.id })) };
}

async function judge(root: OpeningFlowBody, opts: Parameters<typeof source>[0] & { rootObject?: string | null } = {}) {
  const src = source(opts);
  const rootObject = opts.rootObject === undefined ? 'invoice' : opts.rootObject;
  const out = await judgeApprovalOpening({ rootFlow: { key: 'F', body: root }, rootFlowName: 'F', rootObject }, src);
  return { ...out, read: src.read };
}

const kinds = (gaps: OpeningGap[]) => gaps.map((g) => g.kind);

describe('the opening check: an approval that meets every condition', () => {
  it('opens a two-step approval on a closing field, and stamps what stands between the steps', async () => {
    const out = await judge(chain(step('a1'), n('d1', 'decision'), step('a2')));
    expect(out.gaps).toEqual([]);
    expect(out.touchesClosedStates).toBe(true);
    // a1 (a step can follow it) and d1 (after a1, before a2); not a2, after which no step follows.
    expect(out.between).toEqual([{ flow: 'F', node: 'a1' }, { flow: 'F', node: 'd1' }]);
  });

  it('does not refuse a writing node in a run-as-user flow (the withdrawn writing-node condition)', async () => {
    const root = { ...chain(step('a1'), n('w', 'update_record', { objectName: 'invoice', fields: { note: 'x' } }), step('a2')), runAs: 'user' };
    const out = await judge(root);
    expect(out.gaps).toEqual([]);
    expect(out.between).toContainEqual({ flow: 'F', node: 'w' });
  });
});

describe('the opening check: D5 conditions 1 to 3, on the field', () => {
  it('refuses a field that does not declare pending', async () => {
    const objects = { invoice: invoice({ fields: { status: statusField({}, ['draft', 'approved', 'rejected']) } }) };
    const out = await judge(chain(step('a1')), { objects });
    expect(out.gaps).toEqual([{ kind: 'no_pending_option', flow: 'F', step: 'a1', object: 'invoice', field: 'status' }]);
  });

  it.each(['pending', 'returned'])('refuses an object that closes on %s', async (value) => {
    const objects = { invoice: invoice({ closedStates: { status: ['approved', value] } }) };
    const out = await judge(chain(step('a1')), { objects });
    expect(out.gaps).toEqual([{ kind: 'closes_in_flight', flow: 'F', step: 'a1', object: 'invoice', field: 'status', value }]);
  });

  it('refuses a state_machine rule whose moves out of a closed approved leave out pending', async () => {
    const validations = [{ name: 'flow_of_status', type: 'state_machine', field: 'status', transitions: { approved: ['draft'], rejected: ['pending', 'draft'] } }];
    const out = await judge(chain(step('a1')), { objects: { invoice: invoice({ validations }) } });
    expect(out.gaps).toEqual([{ kind: 'state_machine_no_pending', flow: 'F', step: 'a1', object: 'invoice', field: 'status', value: 'approved', rule: 'flow_of_status' }]);
  });

  it('reads a state_machine rule that keeps a closed value final as missing pending, and one that declares no move out of it as nothing', async () => {
    const final = [{ name: 'r', type: 'state_machine', field: 'status', transitions: { rejected: [] } }];
    expect(kinds((await judge(chain(step('a1')), { objects: { invoice: invoice({ validations: final }) } })).gaps)).toEqual(['state_machine_no_pending']);
    const silent = [{ name: 'r', type: 'state_machine', field: 'status', transitions: { draft: ['pending'] } }];
    expect((await judge(chain(step('a1')), { objects: { invoice: invoice({ validations: silent }) } })).gaps).toEqual([]);
  });

  it('refuses a field that carries a readonlyWhen', async () => {
    const objects = { invoice: invoice({ fields: { status: statusField({ readonlyWhen: 'record.locked' }) } }) };
    expect((await judge(chain(step('a1')), { objects })).gaps)
      .toEqual([{ kind: 'readonly_when', flow: 'F', step: 'a1', object: 'invoice', field: 'status' }]);
  });

  it.each(['pending', 'returned', 'approved', 'rejected', 'recalled'])('refuses a visibleWhen on the %s option', async (value) => {
    const options = STATUSES.map((v) => (v === value ? { value: v, label: v, visibleWhen: 'false' } : { value: v, label: v }));
    const objects = { invoice: invoice({ fields: { status: statusField({}, options) } }) };
    expect((await judge(chain(step('a1')), { objects })).gaps)
      .toEqual([{ kind: 'option_visible_when', flow: 'F', step: 'a1', object: 'invoice', field: 'status', value }]);
  });

  it('does not refuse a visibleWhen on an option that is no request status', async () => {
    const options = STATUSES.map((v) => (v === 'draft' ? { value: v, label: v, visibleWhen: 'false' } : { value: v, label: v }));
    expect((await judge(chain(step('a1')), { objects: { invoice: invoice({ fields: { status: statusField({}, options) } }) } })).gaps).toEqual([]);
  });

  it('reads nothing of an object that closes only on values of its own, also with a state_machine that keeps one final', async () => {
    const validations = [{ name: 'r', type: 'state_machine', field: 'status', transitions: { archived: [] } }];
    const objects = { invoice: invoice({ closedStates: { status: ['archived'] }, validations, fields: { status: statusField({ readonlyWhen: 'x' }) } }) };
    const out = await judge(chain(step('a1'), n('w', 'wait'), step('a2')), { objects });
    expect(out.gaps).toEqual([]);
    expect(out.touchesClosedStates).toBe(true);
    expect(out.between.length).toBeGreaterThan(0);
  });
});

describe('the opening check: D5 condition 4, every step mirrors onto the field', () => {
  it.each([
    ['after', [step('a1'), step('a2', 'other_status')]],
    ['ahead of', [step('a2', 'other_status'), step('a1')]],
  ] as const)('refuses a step %s a concerned step that mirrors onto another field', async (_where, nodes) => {
    const out = await judge(chain(...nodes));
    expect(out.gaps).toEqual([{ kind: 'other_field', flow: 'F', step: 'a2', object: 'invoice', field: 'status', other: 'other_status' }]);
  });

  it('refuses a step that names no field beside a concerned one', async () => {
    const out = await judge(chain(step('a1'), step('a2', null)));
    expect(out.gaps).toEqual([{ kind: 'no_field', flow: 'F', step: 'a2', object: 'invoice', field: 'status' }]);
  });

  it('does not refuse, but stamps, an approval none of whose steps names a closing field', async () => {
    const out = await judge(chain(step('a1', null), n('w', 'wait'), step('a2', 'other_status')));
    expect(out.gaps).toEqual([]);
    expect(out.touchesClosedStates).toBe(true);
    expect(out.between).toEqual([{ flow: 'F', node: 'a1' }, { flow: 'F', node: 'w' }]);
  });

  it('refuses a step two levels down that mirrors onto another field', async () => {
    const flows = {
      S1: chain(n('s2', 'subflow', { flowName: 'S2' })),
      S2: chain(step('deep', 'other_status')),
    };
    const out = await judge(chain(step('a1'), n('s1', 'subflow', { flowName: 'S1' })), { flows });
    expect(out.gaps).toEqual([{ kind: 'other_field', flow: 'S2', step: 'deep', object: 'invoice', field: 'status', other: 'other_status' }]);
  });
});

describe('the opening check: D5 condition 5, no pause between two steps', () => {
  it.each(['wait', 'screen'])('refuses a %s between two steps', async (type) => {
    const out = await judge(chain(step('a1'), n('p', type), step('a2')));
    expect(out.gaps).toEqual([{ kind: 'pause_between_steps', flow: 'F', node: 'p', type, object: 'invoice' }]);
  });

  it.each(['wait', 'screen'])('refuses a %s between two steps in a screen flow too (a run with no record trigger)', async (type) => {
    const root = { ...chain(step('a1'), n('p', type), step('a2')), type: 'screen' };
    expect(kinds((await judge(root)).gaps)).toEqual(['pause_between_steps']);
  });

  it('does not refuse a pause before the first step or after the last', async () => {
    expect((await judge(chain(n('p0', 'wait'), step('a1'), step('a2'), n('p1', 'screen')))).gaps).toEqual([]);
  });

  it('refuses a node type that publishes no descriptor, and one the engine cannot be asked about', async () => {
    expect(kinds((await judge(chain(step('a1'), n('x', 'custom_thing'), step('a2')))).gaps)).toEqual(['pause_between_steps']);
    const unread = await judge(chain(step('a1'), n('x', 'decision'), step('a2')), { descriptors: { decision: 'unread' } });
    expect(kinds(unread.gaps)).toEqual(['pause_between_steps']);
  });

  it('follows aliasOf to the canonical descriptor', async () => {
    const descriptors = { hold: { aliasOf: 'wait' }, branch: { aliasOf: 'decision' } };
    expect(kinds((await judge(chain(step('a1'), n('x', 'hold'), step('a2')), { descriptors })).gaps)).toEqual(['pause_between_steps']);
    expect((await judge(chain(step('a1'), n('x', 'branch'), step('a2')), { descriptors })).gaps).toEqual([]);
  });

  it('does not refuse the revise window of a returned request', async () => {
    expect((await judge(chain(step('a1'), n('rev', 'approval_revise'), step('a2')))).gaps).toEqual([]);
  });

  it('refuses a pause after the only step of a loop body, where the step opens again', async () => {
    const root = chain(n('l', 'loop', { collection: '{{items}}', body: chain(step('a1'), n('p', 'wait')) }));
    expect(kinds((await judge(root)).gaps)).toEqual(['pause_between_steps']);
  });

  it('refuses a pause in one of two child runs side by side, where the other branch\'s step can follow it', async () => {
    const flows = { C1: chain(step('c1'), n('p', 'wait')), C2: chain(step('c2')) };
    const root = chain(n('par', 'parallel', {
      branches: [
        { name: 'one', ...chain(n('s1', 'subflow', { flowName: 'C1' })) },
        { name: 'two', ...chain(n('s2', 'subflow', { flowName: 'C2' })) },
      ],
    }));
    const out = await judge(root, { flows });
    expect(out.gaps).toEqual([{ kind: 'pause_between_steps', flow: 'C1', node: 'p', type: 'wait', object: 'invoice' }]);
  });

  it('refuses a pause in a catch region, where a step that failed is followed by another', async () => {
    const root = chain(n('t', 'try_catch', { try: chain(step('a1')), catch: chain(n('p', 'wait')) }), step('a2'));
    expect(kinds((await judge(root)).gaps)).toEqual(['pause_between_steps']);
  });
});

describe('the opening check: D5 condition 5, a map with an approval body', () => {
  const body = { B: chain(step('b1')) };
  const map = (collection: unknown, extra: Record<string, unknown> = {}) => n('m', 'map', { flowName: 'B', collection, ...extra });

  it.each([
    ['ahead of', [map('{{record.lines}}'), step('a1')]],
    ['between', [step('a1'), map('{{record.lines}}'), step('a2')]],
    ['after', [step('a1'), map('{{record.lines}}')]],
  ] as const)('refuses a map whose items are read from an expression, %s the parent\'s steps', async (_where, nodes) => {
    const out = await judge(chain(...nodes), { flows: body });
    expect(out.gaps).toContainEqual({ kind: 'map_with_approval', flow: 'F', node: 'm', object: 'invoice' });
  });

  it('refuses it also where the node names an object for its items', async () => {
    const objects = { invoice: invoice(), invoice_line: { name: 'invoice_line', fields: {} } };
    const out = await judge(chain(step('a1'), map('{{record.lines}}', { itemObject: 'invoice_line' })), { flows: body, objects });
    expect(out.gaps).toContainEqual({ kind: 'map_with_approval', flow: 'F', node: 'm', object: 'invoice' });
  });

  it('reads items written out with none a record as steps of the parent, and refuses one that is a record', async () => {
    const plain = await judge(chain(step('a1'), map([{ amount: 1 }, { amount: 2 }])), { flows: body });
    expect(plain.gaps).toEqual([]);
    // As steps of the parent, the body's step is held to condition 4 on the parent's object.
    const otherField = await judge(chain(step('a1'), map([{ amount: 1 }])), { flows: { B: chain(step('b1', 'other_status')) } });
    expect(otherField.gaps).toEqual([{ kind: 'other_field', flow: 'B', step: 'b1', object: 'invoice', field: 'status', other: 'other_status' }]);
    const oneRecord = await judge(chain(step('a1'), map([{ amount: 1 }, { id: 'inv-2' }])), { flows: body });
    expect(oneRecord.gaps).toContainEqual({ kind: 'map_with_approval', flow: 'F', node: 'm', object: 'invoice' });
  });

  it('does not refuse a map whose parent\'s object the conditions do not concern', async () => {
    const out = await judge(chain(step('a1'), map('{{record.lines}}', { itemObject: 'invoice' })), { flows: body, rootObject: 'memo' });
    expect(kinds(out.gaps)).not.toContain('map_with_approval');
    expect(out.gaps).toEqual([]);
  });

  it('does not refuse the batch of a run with no record', async () => {
    const out = await judge(chain(map('{{input.ids}}', { itemObject: 'invoice' })), { flows: body, rootObject: null });
    expect(out.gaps).toEqual([]);
    expect(out.touchesClosedStates).toBe(true);
  });

  it('stamps a map body including its only step', async () => {
    const flows = { B: chain(n('p', 'assignment'), step('b1'), n('q', 'assignment')) };
    const out = await judge(chain(map('{{input.ids}}', { itemObject: 'invoice' })), { flows, rootObject: 'memo' });
    expect(out.gaps).toEqual([]);
    expect(out.between).toEqual([
      { flow: 'B', node: 'b1' }, { flow: 'B', node: 'end' }, { flow: 'B', node: 'p' }, { flow: 'B', node: 'q' }, { flow: 'B', node: 'start' },
      { flow: 'F', node: 'm' },
    ]);
  });
});

describe('the opening check: the stamp', () => {
  it('leaves out a branch that passes over the remaining steps', async () => {
    const root: OpeningFlowBody = {
      nodes: [n('start', 'start'), step('a1'), n('d', 'decision'), step('a2'), n('end', 'end'), n('skip', 'assignment'), n('end2', 'end')],
      edges: [
        { source: 'start', target: 'a1' }, { source: 'a1', target: 'd' }, { source: 'd', target: 'a2' },
        { source: 'a2', target: 'end' }, { source: 'd', target: 'skip' }, { source: 'skip', target: 'end2' },
      ],
    };
    const out = await judge(root);
    expect(out.between).toEqual([{ flow: 'F', node: 'a1' }, { flow: 'F', node: 'd' }]);
  });

  it('follows a subflow into its body', async () => {
    const flows = { S: chain(n('x', 'assignment'), step('a2')) };
    const out = await judge(chain(step('a1'), n('sub', 'subflow', { flowName: 'S' })), { flows });
    expect(out.gaps).toEqual([]);
    expect(out.between).toEqual([{ flow: 'F', node: 'a1' }, { flow: 'F', node: 'sub' }, { flow: 'S', node: 'start' }, { flow: 'S', node: 'x' }]);
  });

  it('does not count a subflow after the last step as between', async () => {
    const flows = { S: chain(n('x', 'assignment')) };
    const out = await judge(chain(step('a1'), n('sub', 'subflow', { flowName: 'S' })), { flows });
    expect(out.between).toEqual([]);
  });
});

describe('the opening check: what it does not read, and what it cannot', () => {
  it('reads nothing more of an approval whose objects declare no closedStates', async () => {
    const out = await judge(chain(step('a1'), n('w', 'wait'), step('a2', null)), { rootObject: 'memo', host: false });
    expect(out).toMatchObject({ touchesClosedStates: false, between: [], gaps: [] });
    expect(new Set(out.read)).toEqual(new Set(['memo']));
  });

  it('refuses an approval one of whose flows cannot be read', async () => {
    const out = await judge(chain(step('a1'), n('sub', 'subflow', { flowName: 'missing' })));
    expect(out.gaps).toContainEqual({ kind: 'unreadable_flow', flow: 'missing' });
    const noRoot = await judgeApprovalOpening({ rootFlow: null, rootFlowName: 'gone', rootObject: 'invoice' }, source({}));
    expect(noRoot.gaps).toEqual([{ kind: 'unreadable_flow', flow: 'gone' }]);
  });

  it('refuses on a host that runs no job service, for an approval touching a closing object', async () => {
    const out = await judge(chain(step('a1', null)), { host: false });
    expect(out.gaps).toEqual([{ kind: 'no_job_service', object: 'invoice' }]);
  });
});
