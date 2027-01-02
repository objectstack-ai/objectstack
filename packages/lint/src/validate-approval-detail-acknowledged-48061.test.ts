// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #48061 — `approval-detail-editable-while-pending` is advisory, and a meant
 * pair is acknowledged on the field group that places the table:
 * `detailEditableWhilePendingReason`. That finding is then an `info` note
 * quoting the reason; every other finding of the rule is unchanged. Run
 * through the registry, as `os lint`, `os validate` and `os build` do.
 */
import { describe, expect, it } from 'vitest';
import { runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';

const RULE = 'approval-detail-editable-while-pending';
const REASON = 'A hook on the expense refuses changes while its report waits';
const ACK = { detailEditableWhilePendingReason: REASON };
const LOCK_PATH = 'flows[0].nodes[1].config.lockRecord';

type Rec = Record<string, unknown>;

const group = (extra: Rec = {}): Rec => ({ key: 'lines', label: 'Lines', relatedList: 'expense', ...extra });
const report = (...fieldGroups: Rec[]): Rec => ({
  name: 'report',
  label: 'Report',
  fields: { name: { type: 'text', label: 'Name' } },
  fieldGroups: [{ key: 'main', label: 'Main' }, ...fieldGroups],
});
const child = (name: string, ...lookups: string[]): Rec => ({
  name,
  label: name,
  fields: Object.fromEntries(lookups.map((f) => [f, { type: 'lookup', label: f, reference: 'report' }])),
});
const flow = (name = 'report_approval'): Rec => ({
  name,
  label: 'Report approval',
  type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start', config: { objectName: 'report' } },
    { id: 'approve', type: 'approval', label: 'Approve', config: { approvers: [{ type: 'user', value: 'u1' }] } },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'approve' }],
});
const run = (objects: Rec[], extra: Rec = {}) =>
  runAuthoringRules('lint', { normalized: { objects, flows: [flow()], ...extra } }).filter((f) => f.rule === RULE);
const brief = (findings: ReturnType<typeof run>) => findings.map((f) => [f.severity, f.path]);

describe('detailEditableWhilePendingReason acknowledges one placed table (#48061)', () => {
  it('the control: without the reason it warns, and the hint names the key', () => {
    const [finding, ...rest] = run([report(group()), child('expense', 'report')]);
    expect(rest).toEqual([]);
    expect([finding?.severity, finding?.path]).toEqual(['warning', LOCK_PATH]);
    expect(finding?.hint).toContain('detailEditableWhilePendingReason on the field group of report');
  });

  it('with the reason it is info, quotes the reason and points at the key', () => {
    const findings = run([report(group(ACK)), child('expense', 'report')]);
    expect(brief(findings)).toEqual([['info', 'objects[0].fieldGroups[1].detailEditableWhilePendingReason']]);
    expect(findings[0]?.message).toContain(`field group "lines": "${REASON}"`);
    expect(findings[0]?.message).toContain('expense.report');
  });

  it.each(['', '  ', 7])('a reason that is no text (%j) acknowledges nothing', (value) => {
    const objects = [report(group({ detailEditableWhilePendingReason: value })), child('expense', 'report')];
    expect(brief(run(objects))).toEqual([['warning', LOCK_PATH]]);
  });

  it('another table of the same record still warns', () => {
    const objects = [
      report(group(ACK), { key: 'trips', label: 'Trips', relatedList: 'trip' }),
      child('expense', 'report'),
      child('trip', 'report'),
    ];
    expect(run(objects).map((f) => [f.severity, f.message.includes('trip.report')])).toEqual([
      ['info', false],
      ['warning', true],
    ]);
  });

  it('a bare child name answers for both lookups it places, object.field for one', () => {
    const expense = child('expense', 'report', 'old_report');
    expect(run([report(group(ACK)), expense]).map((f) => f.severity)).toEqual(['info', 'info']);
    const objects = [
      report(
        group({ relatedList: 'expense.report', ...ACK }),
        { key: 'old', label: 'Old', relatedList: 'expense.old_report' },
      ),
      expense,
    ];
    expect(run(objects).map((f) => [f.severity, f.message.includes('expense.old_report')])).toEqual([
      ['info', false],
      ['warning', true],
    ]);
  });

  it('two groups naming one lookup: only the first, which draws the table, answers for it', () => {
    const expense = child('expense', 'report', 'old_report');
    const old: Rec = { key: 'old', label: 'Old', relatedList: 'expense.old_report' };
    const severityOf = (...groups: Rec[]) =>
      Object.fromEntries(
        run([report(...groups), expense]).map((f) => [/expense\.\w+/.exec(f.message)?.[0], f.severity]),
      );
    // `old` draws expense.old_report and gives no reason; the bare group's is not its.
    expect(severityOf(old, group(ACK))).toEqual({ 'expense.report': 'info', 'expense.old_report': 'warning' });
    // The bare group comes first, so it draws both.
    expect(severityOf(group(ACK), old)).toEqual({ 'expense.report': 'info', 'expense.old_report': 'info' });
    // A reason on a group that draws nothing acknowledges nothing.
    expect(severityOf(group(), { ...old, ...ACK })).toEqual({
      'expense.report': 'warning',
      'expense.old_report': 'warning',
    });
  });

  it('answers for every approval of the object', () => {
    const findings = run([report(group(ACK)), child('expense', 'report')], { flows: [flow(), flow('second')] });
    expect(findings.map((f) => f.severity)).toEqual(['info', 'info']);
    expect(new Set(findings.map((f) => f.where)).size).toBe(2);
  });

  it('is read on a group an extension places, and then points at the approval step', () => {
    const objectExtensions = [{ extend: 'report', place: [{ group: group(ACK) }] }];
    const findings = run([report(), child('expense', 'report')], { objectExtensions });
    expect(brief(findings)).toEqual([['info', LOCK_PATH]]);
    expect(findings[0]?.message).toContain(REASON);
  });

  it('says nothing where there is nothing to acknowledge', () => {
    const objects = [report(group(ACK)), child('expense', 'report')];
    expect(run(objects, { flows: [] })).toEqual([]);
    const detail = { ...child('expense'), fields: { report: { type: 'master_detail', label: 'R', reference: 'report' } } };
    expect(run([report(group(ACK)), detail])).toEqual([]);
  });

  it('is an info advisory at the publish gate of the flow, keyed by the object name', () => {
    const verdict = runRuntimeAuthoringRules({
      type: 'flow',
      item: flow(),
      context: { objects: [report(group(ACK)), child('expense', 'report')] },
    });
    expect(verdict.errors.filter((f) => f.rule === RULE)).toEqual([]);
    expect(verdict.advisories.filter((f) => f.rule === RULE).map((f) => [f.severity, f.path])).toEqual([
      ['info', 'objects.report.fieldGroups[1].detailEditableWhilePendingReason'],
    ]);
  });
});
