// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45895] An approval step that leaves the outcome notice to its flow, where
 * no step behind that edge can tell anybody: both edges, chains of two
 * approvals, called and calling flows, the other ways to tell people, the
 * settings that leave the outcome with the platform, and both doors.
 */

import { describe, expect, it } from 'vitest';
import { runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { FLOW_APPROVAL_OUTCOME_UNTOLD, validateApprovalOutcomeNotice } from './validate-approval-outcome-notice.js';

type AnyRec = Record<string, unknown>;

const node = (id: string, type: string, config: AnyRec = {}): AnyRec => ({ id, type, label: id, config });
const approval = (id: string, outcomeNotice?: string): AnyRec =>
  node(id, 'approval', { approvers: [{ type: 'position', value: 'manager' }], ...(outcomeNotice ? { outcomeNotice } : {}) });
const tell = (id = 'tell'): AnyRec => node(id, 'notify', { recipients: ['{record.owner_id}'], title: 'Done', message: 'Done' });
const call = (flowName: string, type = 'subflow'): AnyRec => node('call', type, { flowName });

/** `source target [label]`, with the edge's own keys where a case needs them. */
type Way = [source: string, target: string, over?: string | AnyRec];
const edges = (ways: readonly Way[]): AnyRec[] =>
  ways.map(([source, target, over], i) => ({ id: `e${i}`, source, target, ...(typeof over === 'string' ? { label: over } : over) }));

/** A flow a record change starts, unless `start` says otherwise. */
const flowOf = (nodes: readonly AnyRec[], ways: readonly Way[], over: AnyRec = {}, start: AnyRec = { objectName: 'expense', triggerType: 'record-after-create' }): AnyRec => ({
  name: 'expense_approval', label: 'Expense approval', type: 'autolaunched',
  nodes: [node('start', 'start', start), ...nodes, node('end', 'end')],
  edges: edges(ways),
  ...over,
});

/** One approval whose two edges lead through `onApprove` and `onReject` to the end. */
const oneStep = (outcomeNotice: string | undefined, onApprove: AnyRec | null, onReject: AnyRec | null): AnyRec =>
  flowOf(
    [approval('review', outcomeNotice), ...[onApprove, onReject].filter((n): n is AnyRec => n !== null)],
    [
      ['start', 'review'],
      ['review', String(onApprove?.id ?? 'end'), 'approve'], ...(onApprove ? [[String(onApprove.id), 'end'] as Way] : []),
      ['review', String(onReject?.id ?? 'end'), 'reject'], ...(onReject ? [[String(onReject.id), 'end'] as Way] : []),
    ],
  );

/** Every finding of the stack, as `step outcome`. */
const untold = (...flows: AnyRec[]): string[] =>
  validateApprovalOutcomeNotice({ flows }).map((f) => `${f.userTextParams.node} ${f.userTextParams.outcome}`);

describe('the two edges', () => {
  it('reports each outcome left to a flow that sends nothing, and names the step and the outcome', () => {
    const findings = validateApprovalOutcomeNotice({ flows: [oneStep('flow', null, null)] });
    expect(findings.map(({ severity, rule, where, path }) => ({ severity, rule, where, path }))).toEqual(Array(2).fill({
      severity: 'warning',
      rule: FLOW_APPROVAL_OUTCOME_UNTOLD,
      where: 'flow "expense_approval" › node "review"',
      path: 'flows[0].nodes[1].config.outcomeNotice',
    }));
    expect(findings.map((f) => f.userTextParams.outcome)).toEqual(['approve', 'reject']);
  });

  it('reports only the edge behind which nobody is told', () => {
    expect(untold(oneStep('flow', tell(), null))).toEqual(['review reject']);
    expect(untold(oneStep('flow', null, tell()))).toEqual(['review approve']);
    expect(untold(oneStep('flow', tell('a'), tell('b')))).toEqual([]);
  });

  it('offers the setting that gives the platform back only the untold outcome', () => {
    const hints = (flow: AnyRec): string[] => validateApprovalOutcomeNotice({ flows: [flow] }).map((f) => /outcomeNotice: '(\w+)'/.exec(f.hint)![1]!);
    expect(hints(oneStep('flow', tell(), null))).toEqual(['flow_on_approve']);
    expect(hints(oneStep('flow', null, tell()))).toEqual(['flow_on_reject']);
    expect(hints(oneStep('flow', null, null))).toEqual(['platform', 'platform']);
    expect(hints(oneStep('flow_on_reject', null, null))).toEqual(['platform']);
  });

  it('reads on past other steps, a fault edge and a loop back', () => {
    const set = node('set', 'update_record', { objectName: 'expense' });
    expect(untold(oneStep('flow_on_reject', null, set))).toEqual(['review reject']);
    expect(untold(flowOf([approval('review', 'flow_on_reject'), set, tell()], [
      ['start', 'review'], ['review', 'end', 'approve'], ['review', 'set', 'reject'], ['set', 'end'], ['set', 'tell', { type: 'fault' }],
    ]))).toEqual([]);
    // Back to the approval on every way: the rejection ended nothing.
    expect(untold(flowOf([approval('review', 'flow_on_reject'), set], [
      ['start', 'review'], ['review', 'end', 'approve'], ['review', 'set', 'reject'], ['set', 'review'],
    ]))).toEqual([]);
  });

  it('leaves an edge label no decision takes to the rule that refuses it', () => {
    const misspelled = flowOf([approval('review', 'flow')], [['start', 'review'], ['review', 'end', 'Approved'], ['review', 'end', 'Rejected']]);
    expect(untold(misspelled)).toEqual([]);
    // Without any out-edge, or any label, either decision ends the run.
    expect(untold(flowOf([approval('review', 'flow')], [['start', 'review']]))).toEqual(['review approve', 'review reject']);
    expect(untold(flowOf([approval('review', 'flow')], [['start', 'review'], ['review', 'end']]))).toEqual(['review approve', 'review reject']);
  });
});

describe('a setting that leaves the outcome with the platform', () => {
  it.each<[string | undefined, string[]]>([[undefined, []], ['platform', []], ['nobody', []], ['flow_on_approve', ['review approve']], ['flow_on_reject', ['review reject']]])(
    '%s', (setting, expected) => {
      expect(untold(oneStep(setting, null, null))).toEqual(expected);
    });
});

describe('a chain of two approvals', () => {
  const chain = (first: string | undefined, second: string | undefined, extra: readonly AnyRec[] = [], ways: readonly Way[] = []): AnyRec =>
    flowOf([approval('first', first), approval('second', second), ...extra], [
      ['start', 'first'], ['first', 'second', 'approve'], ['first', 'end', 'reject'],
      ['second', 'end', 'approve'], ['second', 'end', 'reject'], ...ways,
    ]);

  it('the first step\'s approval opens the second, whose own setting counts', () => {
    expect(untold(chain('flow', 'flow'))).toEqual(['first reject', 'second approve', 'second reject']);
    expect(untold(chain('flow', undefined))).toEqual(['first reject']);
    expect(untold(chain('flow_on_approve', undefined))).toEqual([]);
  });

  it('a run that can skip the second approval ended at the first', () => {
    const gate = node('gate', 'decision');
    const skipping = (extra: readonly AnyRec[] = [], after = 'end'): AnyRec => flowOf(
      [approval('first', 'flow_on_approve'), gate, approval('second'), ...extra],
      [
        ['start', 'first'], ['first', 'gate', 'approve'], ['first', 'end', 'reject'],
        ['gate', 'second', { label: 'big', condition: 'record.amount > 100' }], ['gate', after, { label: 'small', isDefault: true }],
        ['second', 'end', 'approve'], ['second', 'end', 'reject'], ...extra.map(({ id }): Way => [String(id), 'end']),
      ],
    );
    expect(untold(skipping())).toEqual(['first approve']);
    expect(untold(skipping([tell()], 'tell'))).toEqual([]);
  });

  it('a second approval on a parallel way opens as well', () => {
    const log = node('log', 'create_record', { objectName: 'log' });
    expect(untold(chain('flow_on_approve', undefined, [log], [['first', 'log', 'approve'], ['log', 'end']]))).toEqual([]);
  });

  /** Two approvals, the first left to the flow on approve, with the way on to the second as given. */
  const second = (over: AnyRec = {}, toSecond: AnyRec = {}): AnyRec => {
    const step = approval('second');
    return flowOf([approval('first', 'flow_on_approve'), { ...step, config: { ...(step.config as AnyRec), ...over } }], [
      ['start', 'first'], ['first', 'second', { label: 'approve', ...toSecond }], ['first', 'end', 'reject'],
      ['second', 'end', 'approve'], ['second', 'end', 'reject'],
    ]);
  };

  it('a second step that approves by itself when it finds nobody opens no request', () => {
    expect(untold(second({ onEmptyApprovers: 'auto_approve' }))).toEqual(['first approve']);
    for (const onEmptyApprovers of ['admin_rescue', 'fail', 'fallback']) expect(untold(second({ onEmptyApprovers }))).toEqual([]);
    // A named user is somebody.
    expect(untold(second({ onEmptyApprovers: 'auto_approve', approvers: [{ type: 'user', value: 'u1' }] }))).toEqual([]);
    // Its `approve` edge may still lead to an approval that opens, or to a notice.
    const on = (last: AnyRec): AnyRec => {
      const flow = second({ onEmptyApprovers: 'auto_approve' });
      return { ...flow, nodes: [...(flow.nodes as AnyRec[]), last], edges: [...edges([
        ['start', 'first'], ['first', 'second', 'approve'], ['first', 'end', 'reject'], ['second', String(last.id), 'approve'], ['second', 'end', 'reject'],
      ]), { id: 'last', source: last.id, target: 'end' }] };
    };
    expect(untold(on(approval('third')))).toEqual([]);
    expect(untold(on(tell()))).toEqual([]);
    expect(untold(on(node('set', 'assignment')))).toEqual(['first approve']);
  });

  it('a condition on the one way on to the second step can end the run at the first', () => {
    expect(untold(second({}, { condition: 'record.amount > 100' }))).toEqual(['first approve']);
    expect(untold(second({}, { condition: { dialect: 'cel', source: 'record.amount > 100' } }))).toEqual(['first approve']);
    // A recall is no outcome.
    expect(untold(second({}, { condition: 'vars.first.decision != "recall"' }))).toEqual([]);
    // The gate may also stand between the two.
    const gated = (extra: readonly AnyRec[], ways: readonly Way[]): AnyRec => flowOf([approval('first', 'flow_on_approve'), node('gate', 'decision'), approval('second'), ...extra], [
      ['start', 'first'], ['first', 'gate', 'approve'], ['first', 'end', 'reject'],
      ['gate', 'second', { condition: 'record.amount > 100' }], ['second', 'end', 'approve'], ['second', 'end', 'reject'], ...ways,
    ]);
    expect(untold(gated([], []))).toEqual(['first approve']);
    // Two conditions may cover every case, and a default does.
    expect(untold(gated([approval('small')], [['gate', 'small', { condition: 'record.amount <= 100' }]]))).toEqual([]);
    expect(untold(gated([approval('small')], [['gate', 'small', { isDefault: true }]]))).toEqual([]);
  });

  it('the finding says that the outcome is untold only where no later approval opens', () => {
    const one = (flow: AnyRec) => validateApprovalOutcomeNotice({ flows: [flow] })[0]!;
    expect(one(second({ onEmptyApprovers: 'auto_approve' })).message).toContain('without opening a later approval');
    expect(one(second({ onEmptyApprovers: 'auto_approve' })).severity).toBe('warning');
    expect(one(oneStep('flow_on_approve', null, null)).message).not.toContain('later approval');
  });

  it('both rejections may share one notice', () => {
    const shared = flowOf([approval('first', 'flow_on_reject'), approval('second', 'flow_on_reject'), tell()], [
      ['start', 'first'], ['first', 'second', 'approve'], ['first', 'tell', 'reject'],
      ['second', 'end', 'approve'], ['second', 'tell', 'reject'], ['tell', 'end'],
    ]);
    expect(untold(shared)).toEqual([]);
  });
});

describe('another way to tell people', () => {
  it.each(['script', 'http', 'connector_action', 'acme_send_sms'])('a %s step counts', (type) => {
    expect(untold(oneStep('flow_on_reject', null, node('other', type)))).toEqual([]);
  });

  it.each([
    'assignment', 'create_record', 'update_record', 'get_record', 'wait', 'screen', 'save_notice',
  ])('a %s step does not', (type) => {
    expect(untold(oneStep('flow_on_reject', null, node('other', type)))).toEqual(['review reject']);
  });

  it('a step in a region counts', () => {
    const region = (inner: AnyRec) => ({ nodes: [inner], edges: [] });
    for (const container of [
      (n: AnyRec) => node('box', 'loop', { collection: 'vars.list', body: region(n) }),
      (n: AnyRec) => node('box', 'parallel', { branches: [region(node('x', 'assignment')), region(n)] }),
      (n: AnyRec) => node('box', 'try_catch', { try: region(node('x', 'assignment')), catch: region(n) }),
    ]) {
      expect(untold(oneStep('flow_on_reject', null, container(tell())))).toEqual([]);
      expect(untold(oneStep('flow_on_reject', null, container(node('y', 'assignment'))))).toEqual(['review reject']);
    }
  });
});

describe('a called flow', () => {
  const called = (...nodes: AnyRec[]): AnyRec => flowOf(nodes, [], { name: 'called' }, {});

  it.each(['subflow', 'map'])('a %s step counts for the flow it calls', (type) => {
    const parent = oneStep('flow_on_reject', null, call('called', type));
    expect(untold(parent, called(tell()))).toEqual([]);
    expect(untold(parent, called(node('set', 'assignment')))).toEqual(['review reject']);
  });

  it('is read through the flows it calls in turn, and through a cycle', () => {
    const parent = oneStep('flow_on_reject', null, call('called'));
    const further = (...nodes: AnyRec[]): AnyRec => ({ ...called(...nodes), name: 'further' });
    expect(untold(parent, called(call('further')), further(tell()))).toEqual([]);
    expect(untold(parent, called(call('further')), further(call('called')))).toEqual(['review reject']);
  });

  it('counts as able to tell when it cannot be read', () => {
    expect(untold(oneStep('flow_on_reject', null, call('of_another_app')))).toEqual([]);
    expect(untold(oneStep('flow_on_reject', null, call('of_another_app')), called(call('elsewhere')))).toEqual([]);
    expect(untold(oneStep('flow_on_reject', null, node('call', 'subflow')))).toEqual([]);
    expect(untold(oneStep('flow_on_reject', null, call('called')), { name: 'called' })).toEqual([]);
  });

  /** A called flow with one approval, reached over `toSecond`. */
  const approving = (over: AnyRec = {}, toSecond: AnyRec = {}, more: readonly Way[] = []): AnyRec => {
    const step = approval('second');
    return flowOf([{ ...step, config: { ...(step.config as AnyRec), ...over } }, node('gate', 'decision')],
      [['start', 'gate'], ['gate', 'second', toSecond], ['second', 'end', 'approve'], ['second', 'end', 'reject'], ...more], { name: 'called' }, {});
  };

  it('that holds an approval opens the next step', () => {
    for (const type of ['subflow', 'map']) expect(untold(oneStep('flow_on_approve', call('called', type), null), approving())).toEqual([]);
  });

  it('whose approval can be passed by ends the approval at the calling step', () => {
    const parent = oneStep('flow_on_approve', call('called'), null);
    expect(untold(parent, approving({}, { condition: 'record.big' }))).toEqual(['review approve']);
    expect(untold(parent, approving({}, { condition: 'record.big' }, [['gate', 'end', { isDefault: true }]]))).toEqual(['review approve']);
    expect(untold(parent, approving({ onEmptyApprovers: 'auto_approve' }))).toEqual(['review approve']);
    // The caller opens one of its own afterwards.
    const then = flowOf([approval('first', 'flow_on_approve'), call('called'), approval('last')], [
      ['start', 'first'], ['first', 'call', 'approve'], ['first', 'end', 'reject'], ['call', 'last'], ['last', 'end', 'approve'], ['last', 'end', 'reject'],
    ]);
    expect(untold(then, approving({ onEmptyApprovers: 'auto_approve' }))).toEqual([]);
  });

  it('is read from the package that holds it', () => {
    const parent = oneStep('flow_on_reject', null, call('called'));
    const packages = [{ manifest: { id: 'a', flows: [parent] } }, { manifest: { id: 'b', flows: [called(node('set', 'assignment'))] } }];
    expect(validateApprovalOutcomeNotice({ flows: [parent], packages })).toHaveLength(1);
  });
});

describe('a flow that another one calls', () => {
  const child = (start: AnyRec = {}): AnyRec => ({ ...flowOf([approval('review', 'flow')], [['start', 'review'], ['review', 'end', 'approve'], ['review', 'end', 'reject']], {}, start), name: 'child' });
  const parent = (...after: AnyRec[]): AnyRec => flowOf(
    [call('child'), ...after],
    [['start', 'call'], ['call', String(after[0]?.id ?? 'end')], ...after.map(({ id }, i): Way => [String(id), String(after[i + 1]?.id ?? 'end')])],
    { name: 'parent' },
  );

  it('goes on in its caller', () => {
    expect(untold(child(), parent(tell()))).toEqual([]);
    expect(untold(child(), parent())).toEqual(['review approve', 'review reject']);
    expect(untold(child(), parent(approval('second')))).toEqual([]);
  });

  it('ends its own run where it has a start of its own', () => {
    expect(untold(child({ objectName: 'expense', triggerType: 'record-after-create' }), parent(tell()))).toEqual(['review approve', 'review reject']);
  });

  it('the hint names a caller only where one could be out of view', () => {
    const hint = (...flows: AnyRec[]): string => validateApprovalOutcomeNotice({ flows })[0]!.hint;
    expect(hint(child())).toContain('a flow that calls this one');
    expect(hint(child(), parent())).not.toContain('a flow that calls this one');
    expect(hint(oneStep('flow', null, null))).not.toContain('a flow that calls this one');
  });
});

describe('the doors', () => {
  const ours = <F extends { rule: string; severity: string }>(findings: readonly F[]): string[] =>
    findings.filter((f) => f.rule === FLOW_APPROVAL_OUTCOME_UNTOLD).map((f) => f.severity);

  it.each(['validate', 'build', 'lint'] as const)('warns once for each outcome at `os %s`', (command) => {
    const stack = { flows: [oneStep('flow', null, null)] };
    expect(ours(runAuthoringRules(command, { normalized: stack, parsed: stack }))).toEqual(['warning', 'warning']);
  });

  it('warns at a save, on every save, and does not refuse it', () => {
    const save = (item: AnyRec) => runRuntimeAuthoringRules({ type: 'flow', item, context: { objects: [] } });
    const result = save(oneStep('flow', null, tell()));
    expect(ours(result.advisories)).toEqual(['warning']);
    expect(ours(result.errors)).toEqual([]);
    expect(ours(save(oneStep('flow', tell('a'), tell('b'))).advisories)).toEqual([]);
  });

  it('a save reads no called flow, so a call counts as able to tell', () => {
    const result = runRuntimeAuthoringRules({ type: 'flow', item: oneStep('flow_on_reject', null, call('called')), context: { objects: [] } });
    expect(ours([...result.errors, ...result.advisories])).toEqual([]);
  });
});
