// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0019 amendment R6 ▲7, #40399] The two `restorePriorValues` findings of
 * the flow lint (`lint-flow-approval-restore.ts`): a written `true` where the
 * flow's start holds no prior values, and a reject that leads on to another
 * approval with the restore on. Both are warnings: the runtime publish gate
 * serves them as advisories and refuses nothing.
 */

import { describe, it, expect } from 'vitest';
import { defineStack } from '@objectstack/spec';
import { lintFlowPatterns } from './lint-flow-patterns.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { RULE_EXPLANATIONS } from './rule-explanations.js';
import {
  FLOW_APPROVAL_RESTORE_CANNOT_ACT,
  FLOW_APPROVAL_RESTORE_REJECT_REAPPROVES,
} from './index.js';

const OBJECT = 'rst_expense';
const APPROVERS = [{ type: 'user', value: 'u1' }];

type Start = Record<string, unknown>;
const ON_UPDATE: Start = { objectName: OBJECT, triggerType: 'record-after-update' };
const ON_CREATE: Start = { objectName: OBJECT, triggerType: 'record-after-create' };
const ON_SCHEDULE: Start = { schedule: { type: 'cron', expression: '0 9 * * *' } };

/** One approval node `gate`, its `reject` edge to `rejectTo` (an end node by default). */
function flow(opts: {
  start?: Start;
  type?: string;
  gate?: Record<string, unknown>;
  rejectTo?: string;
  extraNodes?: Record<string, unknown>[];
  extraEdges?: Record<string, unknown>[];
}) {
  return {
    name: 'rst_flow',
    label: 'Restore flow',
    type: opts.type ?? 'autolaunched',
    status: 'active',
    nodes: [
      { id: 'start', type: 'start', label: 'Start', ...(opts.start ? { config: opts.start } : {}) },
      { id: 'gate', type: 'approval', label: 'Gate', config: { approvers: APPROVERS, ...(opts.gate ?? {}) } },
      { id: 'approved', type: 'end', label: 'Approved' },
      { id: 'rejected', type: 'end', label: 'Rejected' },
      ...(opts.extraNodes ?? []),
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'gate' },
      { id: 'e2', source: 'gate', target: 'approved', label: 'approve' },
      { id: 'e3', source: 'gate', target: opts.rejectTo ?? 'rejected', label: 'reject' },
      ...(opts.extraEdges ?? []),
    ],
  };
}

const lint = (f: ReturnType<typeof flow>) => lintFlowPatterns({ flows: [f] });
const rules = (f: ReturnType<typeof flow>) => lint(f).map((x) => x.rule).filter((r) => r.startsWith('flow-approval-restore-'));

/** A second approval `second` behind `gate`'s reject edge. */
const SECOND = {
  rejectTo: 'second',
  extraNodes: [{ id: 'second', type: 'approval', label: 'Second', config: { approvers: APPROVERS } }],
  extraEdges: [
    { id: 'e4', source: 'second', target: 'approved', label: 'approve' },
    { id: 'e5', source: 'second', target: 'rejected', label: 'reject' },
  ],
};

describe('#40399 flow-approval-restore-cannot-act', () => {
  it.each([
    ['a record create', ON_CREATE, 'autolaunched', /a record create \(`triggerType: 'record-after-create'`\)/],
    ['a schedule', ON_SCHEDULE, 'schedule', /starts on a schedule/],
    ['a manual start', undefined, 'autolaunched', /a manual start \(no trigger\)/],
  ] as const)('a written `true` on %s is reported, naming the start', (_title, start, type, names) => {
    const found = lint(flow({ start, type, gate: { restorePriorValues: true } }))
      .filter((f) => f.rule === FLOW_APPROVAL_RESTORE_CANNOT_ACT);
    expect(found).toHaveLength(1);
    expect(found[0].message).toMatch(names);
    expect(found[0].message).toContain("approval 'gate' writes `restorePriorValues: true`");
    expect(found[0].severity).toBe('warning');
    expect(found[0].path).toBe('flows[0].nodes[1].config');
  });

  it.each([
    ['a record create', ON_CREATE, 'autolaunched'],
    ['a schedule', ON_SCHEDULE, 'schedule'],
    ['a manual start', undefined, 'autolaunched'],
  ] as const)('a node that leaves the key out on %s is not reported', (_title, start, type) => {
    expect(rules(flow({ start, type }))).toEqual([]);
  });

  it('a written `false` on a create start is not reported', () => {
    expect(rules(flow({ start: ON_CREATE, gate: { restorePriorValues: false } }))).toEqual([]);
  });

  it.each(['record-after-update', 'record-before-update', 'record-after-write'])(
    'a written `true` on a start that binds an update (%s) is not reported',
    (triggerType) => {
      expect(rules(flow({ start: { objectName: OBJECT, triggerType }, gate: { restorePriorValues: true } }))).toEqual([]);
    },
  );

  it('a key left out stays out through the stack parse: a parsed create-started flow is not reported', () => {
    const stack = defineStack({
      manifest: { id: 'com.test.rst', namespace: 'rst', version: '0.0.0', type: 'app', name: 'Restore lint' },
      requires: ['automation', 'triggers'],
      objects: [{ name: OBJECT, label: 'Expense', fields: { amount: { type: 'number', label: 'Amount' } } }],
      flows: [flow({ start: ON_CREATE })],
    } as any);
    const gate = (stack as any).flows[0].nodes.find((n: any) => n.id === 'gate');
    expect('restorePriorValues' in (gate.config ?? {})).toBe(false);
    expect(lintFlowPatterns(stack as any).filter((f) => f.rule.startsWith('flow-approval-restore-'))).toEqual([]);
  });
});

describe('#40399 flow-approval-restore-reject-reapproves', () => {
  it('a reject edge into another approval, with the restore on by default, is reported with both ways out', () => {
    const found = lint(flow({ start: ON_UPDATE, ...SECOND })).filter((f) => f.rule === FLOW_APPROVAL_RESTORE_REJECT_REAPPROVES);
    expect(found).toHaveLength(1);
    expect(found[0].where).toBe("flow 'rst_flow' · approval 'gate'");
    expect(found[0].message).toContain("its 'reject' edge leads to approval 'second'");
    expect(found[0].message).toContain('is on by default');
    expect(found[0].hint).toContain("'revise' edge");
    expect(found[0].hint).toContain('`restorePriorValues: false`');
    expect(found[0].severity).toBe('warning');
  });

  it('a reject edge that leads back to the same approval is reported as itself', () => {
    const found = lint(flow({
      start: ON_UPDATE,
      gate: { restorePriorValues: true },
      rejectTo: 'fix',
      extraNodes: [{ id: 'fix', type: 'assignment', label: 'Fix' }],
      extraEdges: [{ id: 'e4', source: 'fix', target: 'gate', type: 'back' }],
    })).filter((f) => f.rule === FLOW_APPROVAL_RESTORE_REJECT_REAPPROVES);
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain("leads to approval 'gate' (itself)");
    expect(found[0].message).toContain('is `true`');
  });

  it('the same shape with `restorePriorValues: false` is not reported', () => {
    expect(rules(flow({ start: ON_UPDATE, gate: { restorePriorValues: false }, ...SECOND }))).toEqual([]);
  });

  it('a reject edge that reaches no approval is not reported', () => {
    expect(rules(flow({ start: ON_UPDATE }))).toEqual([]);
  });

  it('a flow whose start is not a record update is not judged for it', () => {
    expect(rules(flow({ start: ON_CREATE, ...SECOND }))).toEqual([]);
  });
});

describe('#40399 both findings refuse nothing', () => {
  it('the runtime publish gate serves each as an advisory and refuses none of them', () => {
    for (const item of [
      flow({ start: ON_CREATE, gate: { restorePriorValues: true } }),
      flow({ start: ON_UPDATE, ...SECOND }),
    ]) {
      const result = runRuntimeAuthoringRules({
        type: 'flow',
        item,
        context: { objects: [{ name: OBJECT, fields: { amount: { type: 'number' } } }] },
      });
      expect(result.errors.filter((f) => f.rule.startsWith('flow-approval-restore-'))).toEqual([]);
      expect(result.advisories.some((f) => f.rule.startsWith('flow-approval-restore-'))).toBe(true);
    }
  });

  it('`os explain` has an entry for each rule id', () => {
    expect(RULE_EXPLANATIONS[FLOW_APPROVAL_RESTORE_CANNOT_ACT]?.paragraphs.length).toBeGreaterThan(0);
    expect(RULE_EXPLANATIONS[FLOW_APPROVAL_RESTORE_REJECT_REAPPROVES]?.paragraphs.length).toBeGreaterThan(0);
  });
});
