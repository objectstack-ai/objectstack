// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #39282 — the two durable-pause rules (#38875 sequential, #38838 concurrent)
 * refuse at every strict parse and are LOADED past at rest, with a finding.
 *
 * The fixture is the shape that dropped HotCRM 7.0.1 from every environment
 * that installed it: `quote_generation`'s `notify_owner` node, with two
 * complementary CEL edges to two `screen` nodes (`result` / `result_partial`).
 * Its concurrent twin is the same node with the two edges unconditional.
 */
import { describe, expect, it } from 'vitest';
import { FlowSchema, defineFlow, type Flow } from './flow.zod';
import {
  APPROVER_ORGANIZATION_RULE_ID,
  AT_REST_TOLERATED_RULES,
  BOOK_INCLUDE_QUESTION_MARK_RULE_ID,
  FLOW_CONCURRENT_PAUSE_RULE_ID,
  FLOW_SEQUENTIAL_PAUSE_RULE_ID,
  OBJECT_OWNERSHIP_BUSINESS_UNIT_RULE_ID,
  describeAtRestFinding,
  parseAtRest,
  parseWithPosture,
} from './at-rest-tolerance';
import { entry as sequentialEntry } from '../migrations/entries/semantic/19.flow-sequential-branch-durable-pause-refused';
import { entry as concurrentEntry } from '../migrations/entries/semantic/19.flow-concurrent-branch-durable-pause-refused';
import { entry as questionMarkEntry } from '../migrations/entries/semantic/19.book-include-question-mark-refused';
import { entry as widgetIdEntry } from '../migrations/entries/semantic/19.ui-dashboard-widget-duplicate-id-refused';
import { entry as approverOrganizationEntry } from '../migrations/entries/semantic/19.approval-approver-organization-retired';
import { entry as ownershipEntry } from '../migrations/entries/semantic/19.object-ownership-business-unit-retired';
import { DASHBOARD_WIDGET_DUPLICATE_ID_RULE_ID } from '../ui/duplicate-widget-ids';

const screen = (id: string) => ({ id, type: 'screen', label: id, config: { fields: [{ name: 'note', label: 'Note', type: 'text' }] } });

/** The HotCRM `quote_generation` shape: a `notify` node, two complementary CEL edges, two screens. */
function hotcrmShape(edges: 'complementary' | 'unconditional' = 'complementary'): Flow {
  const conditions = edges === 'complementary'
    ? [{ condition: 'skippedCount == 0' }, { condition: '!(skippedCount == 0)' }]
    : [{}, {}];
  return {
    name: 'quote_generation',
    label: 'Generate Quote',
    type: 'screen',
    variables: [{ name: 'skippedCount', type: 'number', isInput: false, isOutput: false, defaultValue: 0 }],
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'notify_owner', type: 'notify', label: 'Notify owner', config: { title: 'Quote ready', recipients: 'owner_user' } },
      screen('result'),
      screen('result_partial'),
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'notify_owner' },
      { id: 'e6', source: 'notify_owner', target: 'result', ...conditions[0] },
      { id: 'e16', source: 'notify_owner', target: 'result_partial', ...conditions[1] },
    ],
  } as Flow;
}

const RULES = [
  ['sequential (#38875)', 'complementary', FLOW_SEQUENTIAL_PAUSE_RULE_ID, 'edges.1'],
  ['concurrent (#38838)', 'unconditional', FLOW_CONCURRENT_PAUSE_RULE_ID, 'edges.2'],
] as const;

describe('the at-rest-tolerated set is the six named rules, named by their D3 entries', () => {
  it('holds exactly the two durable-pause rules, the book `include` pattern rule, the dashboard widget-id rule, the retired object ownership value and the retired approver key', () => {
    expect([...AT_REST_TOLERATED_RULES].sort()).toEqual(
      [
        APPROVER_ORGANIZATION_RULE_ID,
        BOOK_INCLUDE_QUESTION_MARK_RULE_ID,
        DASHBOARD_WIDGET_DUPLICATE_ID_RULE_ID,
        FLOW_CONCURRENT_PAUSE_RULE_ID,
        FLOW_SEQUENTIAL_PAUSE_RULE_ID,
        OBJECT_OWNERSHIP_BUSINESS_UNIT_RULE_ID,
      ].sort(),
    );
  });

  it('each rule id IS its semantic migration entry id', () => {
    expect(FLOW_SEQUENTIAL_PAUSE_RULE_ID).toBe(sequentialEntry.id);
    expect(FLOW_CONCURRENT_PAUSE_RULE_ID).toBe(concurrentEntry.id);
    expect(BOOK_INCLUDE_QUESTION_MARK_RULE_ID).toBe(questionMarkEntry.id);
    expect(DASHBOARD_WIDGET_DUPLICATE_ID_RULE_ID).toBe(widgetIdEntry.id);
    expect(OBJECT_OWNERSHIP_BUSINESS_UNIT_RULE_ID).toBe(ownershipEntry.id);
    expect(APPROVER_ORGANIZATION_RULE_ID).toBe(approverOrganizationEntry.id);
  });
});

describe.each(RULES)('the %s rule on the HotCRM shape', (_label, edges, ruleId, anchor) => {
  it('the strict parse refuses it — `FlowSchema.safeParse`, `defineFlow` and `parseWithPosture(strict)` alike', () => {
    const flow = hotcrmShape(edges);
    const strict = FlowSchema.safeParse(flow);
    expect(strict.success).toBe(false);
    const issues = strict.success ? [] : strict.error.issues;
    expect(issues.map((i) => i.path.join('.'))).toEqual([anchor]);
    expect(issues[0].message).toContain('`notify_owner`');
    expect(() => defineFlow(flow)).toThrow();
    const viaPosture = parseWithPosture(FlowSchema, flow, 'strict');
    expect(viaPosture.success).toBe(false);
    expect(viaPosture.findings).toEqual([]);
  });

  it('`parseAtRest` passes it with ONE finding carrying the rule id, the full path and the rule\'s sentence', () => {
    const flow = hotcrmShape(edges);
    const result = parseAtRest(FlowSchema, flow);
    expect(result.success).toBe(true);
    expect(result.findings).toHaveLength(1);
    const [finding] = result.findings;
    expect(finding.ruleId).toBe(ruleId);
    expect(finding.path.join('.')).toBe(anchor);
    expect(finding.message).toContain('`notify_owner`');
    // The data is the parse's: the engine arms the parsed flow, defaults applied.
    expect(result.success && result.data.nodes.map((n) => n.id)).toEqual(['start', 'notify_owner', 'result', 'result_partial']);
  });

  it('the posture does not outlive the call: the next plain parse refuses again', () => {
    const flow = hotcrmShape(edges);
    expect(parseAtRest(FlowSchema, flow).success).toBe(true);
    expect(FlowSchema.safeParse(flow).success).toBe(false);
  });

  it('the finding\'s warning names the node, the edge and the rule, and the run-time guard\'s limit', () => {
    const [finding] = parseAtRest(FlowSchema, hotcrmShape(edges)).findings;
    const warning = describeAtRestFinding(finding);
    expect(warning).toContain(ruleId);
    expect(warning).toContain('`notify_owner`');
    expect(warning).toContain('`e6`');
    if (ruleId === FLOW_CONCURRENT_PAUSE_RULE_ID) expect(warning).toContain('process memory');
  });

  it('the same body nested in a collection keeps the full path (as an artifact entry reports it)', () => {
    const wrapper = FlowSchema.array();
    const result = parseAtRest(wrapper, [hotcrmShape(), hotcrmShape(edges)]);
    expect(result.success).toBe(true);
    expect(result.findings.map((f) => f.path.join('.'))).toContain(`1.${anchor}`);
  });
});

describe('structural errors are still refused at rest', () => {
  it.each([
    ['an unknown key on the flow', { ...hotcrmShape(), bogus: 1 }],
    ['a wrong type (`label` a number)', { ...hotcrmShape(), label: 42 }],
  ])('%s — refused, with the tolerated hit still listed beside the error', (_label, body) => {
    const result = parseAtRest(FlowSchema, body);
    expect(result.success).toBe(false);
    const issues = result.success ? [] : result.error.issues;
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.some((i) => i.message.includes('parks the run'))).toBe(false);
  });

  it('a body with only a structural error carries no finding', () => {
    const flow = hotcrmShape();
    const result = parseAtRest(FlowSchema, { ...flow, edges: flow.edges.slice(0, 2), bogus: 1 });
    expect(result.success).toBe(false);
    expect(result.findings).toEqual([]);
  });
});
