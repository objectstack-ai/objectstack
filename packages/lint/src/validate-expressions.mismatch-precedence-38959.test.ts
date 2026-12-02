// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38959] A date-text fault is no longer hidden behind a text/boolean type
 * mismatch graded a warning. `@objectstack/formula` reports one finding per
 * source; it asked the mismatch first and the date-text family only when that
 * answered nothing, so where the mismatch is a warning (a record-scoped site
 * with no declared fault outcome) a source that faults on its date arithmetic
 * on every row published with the warning alone. The more severe verdict now
 * wins, at every record-scoped site `check()` serves with no fault outcome:
 * a field's `visibleWhen` / `settledWhen` / `uiReadonlyWhen`, a
 * `conditionalFormatting` rule's `condition`, a field group's `visibleWhen`,
 * an action's `visible` / `disabled` / `pressed`, a sharing rule's
 * `condition`, the object's `uiReadonlyWhen` — pinned here at three of them.
 *
 * Every fixture goes through `ObjectStackSchema.safeParse` first, so no case
 * pins a branch an author cannot reach.
 */

import { describe, it, expect } from 'vitest';

import { ObjectStackSchema } from '@objectstack/spec';

import { validateStackExpressions } from './validate-expressions.js';

const MANIFEST = { id: 'com.example.mismatch-precedence', name: 'mismatch_precedence_probe', version: '1.0.0', type: 'app' } as const;

function specValid(stack: Record<string, unknown>): Record<string, unknown> {
  const result = ObjectStackSchema.safeParse({ manifest: MANIFEST, ...stack });
  if (!result.success) {
    throw new Error(
      'fixture is not spec-valid: ' +
        result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; '),
    );
  }
  return result.data as unknown as Record<string, unknown>;
}

/** A loan: two date fields, a text field, and `note` carrying the predicate under test. */
const loan = (note: Record<string, unknown> = {}, rest: Record<string, unknown> = {}) => ({
  name: 'library_loan',
  label: 'Library loan',
  fields: {
    title: { type: 'text', label: 'Title' },
    borrow_date: { type: 'date', label: 'Borrowed' },
    due_date: { type: 'date', label: 'Due' },
    note: { type: 'text', label: 'Note', ...note },
  },
  ...rest,
});

/** Every finding at `where`, as `severity: message head`. */
const findingsAt = (stack: Record<string, unknown>, where: string) =>
  validateStackExpressions(specValid(stack))
    .filter((i) => i.where.includes(where))
    .map((i) => `${i.severity ?? 'error'}: ${i.message.split(' — ')[0]}`);

const HIDDEN = "record.due_date - record.borrow_date > duration('1h') && record.title > 5";
const MISMATCH_ONLY = 'record.title > 5';
/** The date-text refusal's head: the arithmetic the runtime cannot do on a date's text. */
const DATE_TEXT_HEAD = "error: date arithmetic `DateText - DateText`";

describe('publish lint: a date-text refusal is not stood down by a mismatch warning at a record-scoped site (#38959)', () => {
  it("a field's visibleWhen: the date-text error, not the mismatch warning", () => {
    expect(findingsAt({ objects: [loan({ visibleWhen: HIDDEN })] }, "field 'note' visibleWhen")).toEqual([DATE_TEXT_HEAD]);
  });

  it("an action's visible: the date-text error", () => {
    const action = { name: 'renew', label: 'Renew', type: 'script', target: 'renew_loan', objectName: 'library_loan', visible: HIDDEN };
    expect(findingsAt({ objects: [loan()], actions: [action] }, "action 'renew' visible")).toEqual([DATE_TEXT_HEAD]);
  });

  it("a sharing rule's condition: the date-text error", () => {
    const rule = { name: 'overdue_loans', label: 'Overdue loans', type: 'criteria', object: 'library_loan', condition: HIDDEN, sharedWith: { type: 'position', value: 'librarian' }, accessLevel: 'read' };
    expect(findingsAt({ objects: [loan()], sharingRules: [rule] }, "sharingRule 'overdue_loans'")).toEqual([DATE_TEXT_HEAD]);
  });

  it('CONTROL: the mismatch alone stays the warning it was at the same site', () => {
    const found = findingsAt({ objects: [loan({ visibleWhen: MISMATCH_ONLY })] }, "field 'note' visibleWhen");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/^warning: /);
  });
});

/**
 * [#38959 item 4, ruling option A] At the publish lint, a date field ordered
 * against a text field keeps the grade every flow gave it — an error on a
 * record-triggered flow and on a sweep of the typed object, a warning on a
 * sweep of another object — under its own sentence: the comparison evaluates
 * as a text comparison and does not fault. Where it is the warning a sweep of
 * another object softens, the flow still gets the note saying why, as it did
 * when the verdict spoke the `type-mismatch-run-may-fail` sentence.
 */
describe('publish lint: a date ordered against a text field keeps its grade under its own sentence (#38959 item 4)', () => {
  const ORDERING = 'due_date > title';
  const reminder = { name: 'library_reminder', label: 'Library reminder', fields: { remind_on: { type: 'date', label: 'Remind on' } } };
  const flow = (name: string, start: Record<string, unknown>) => ({
    name,
    label: name,
    type: start.timeRelative ? 'schedule' : 'autolaunched',
    status: 'active',
    nodes: [
      { id: 'start', type: 'start', label: 'Start', config: { objectName: 'library_loan', condition: ORDERING, ...start } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'end' }],
  });
  const stackOf = (f: Record<string, unknown>) => ({ objects: [loan(), reminder], flows: [f] });
  const ordering = (name: string, f: Record<string, unknown>) =>
    findingsAt(stackOf(f), `flow '${name}'`).filter((m) => /^(?:error|warning): (?:date ordered against text|type mismatch) `/.test(m));

  it('a record-triggered flow: still refused, under the sentence that the comparison does not fault', () => {
    expect(ordering('on_change', flow('on_change', { triggerType: 'record-after-update' }))).toEqual([
      'error: date ordered against text `google.protobuf.Timestamp > string`',
    ]);
    const [issue] = validateStackExpressions(specValid(stackOf(flow('on_change', { triggerType: 'record-after-update' }))))
      .filter((i) => i.where.includes("flow 'on_change'"));
    expect(issue.message).toContain('so this comparison evaluates as a text comparison and does not fault');
    expect(issue.message).not.toMatch(/the expression faults|fails the run/);
  });

  it('a sweep of the typed object: still refused', () => {
    const f = flow('sweep_same', { timeRelative: { object: 'library_loan', dateField: 'due_date', offset: { value: -1, unit: 'days' } } });
    expect(ordering('sweep_same', f)).toEqual(['error: date ordered against text `google.protobuf.Timestamp > string`']);
  });

  it('a sweep of another object: the warning it was, and the note saying why', () => {
    const f = flow('sweep_other', { timeRelative: { object: 'library_reminder', dateField: 'remind_on', offset: { value: -1, unit: 'days' } } });
    expect(ordering('sweep_other', f)).toEqual(['warning: date ordered against text `google.protobuf.Timestamp > string`']);
    const notes = validateStackExpressions(specValid(stackOf(f))).filter((i) => i.where.endsWith('config.objectName'));
    expect(notes.map((i) => [i.severity, i.message.slice(0, 60)])).toEqual([
      ['warning', "this time-relative flow sweeps 'library_reminder' (config.ti"],
    ]);
  });

  it('CONTROL: a real type mismatch on the same flow keeps its type-mismatch sentence', () => {
    const f = { ...flow('on_change', { triggerType: 'record-after-update' }) };
    (f.nodes[0].config as Record<string, unknown>).condition = 'title > 5';
    expect(ordering('on_change', f)).toEqual(['error: type mismatch `string > int`']);
  });
});
