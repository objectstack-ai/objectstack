// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #46195 — a date, a moment or a length of time beside an operand CEL has no
// operation for passed every check and faulted on every row. Here: every site
// refuses it with ONE finding, `os build` and the publish door the same one,
// and the sites that never run the text keep the grade their siblings have.

import { describe, it, expect } from 'vitest';

import { applyInjectedSystemColumns } from '@objectstack/metadata-core';
import { EXPRESSION_INVALID, runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';

type Rec = Record<string, unknown>;
type Found = { severity: string; path?: string; message: string };

const job: Rec = {
  name: 'crm_job',
  label: 'Job',
  sharingModel: 'private',
  fields: {
    name: { type: 'text', label: 'Name' },
    due: { type: 'date', label: 'Due', required: true },
    closed: { type: 'date', label: 'Closed', required: true },
    start_at: { type: 'datetime', label: 'Start', required: true },
    end_at: { type: 'datetime', label: 'End', required: true },
  },
};
const fields = job.fields as Record<string, Rec>;

const pick = (f: { rule: string; severity: string; path?: string; message: string }): Found =>
  ({ severity: f.severity, path: f.path?.replace('objects.crm_job.', 'objects[0].'), message: f.message });
const atBuild = (stack: Rec): Found[] =>
  runAuthoringRules('build', { normalized: stack, parsed: stack }).filter((f) => f.rule === EXPRESSION_INVALID).map(pick);
const atDoor = (type: string, item: Rec): Found[] => {
  const objects = [applyInjectedSystemColumns(type === 'object' ? item : job)];
  const { errors, advisories } = runRuntimeAuthoringRules({ type, item, context: { objects } } as Parameters<typeof runRuntimeAuthoringRules>[0]);
  return [...errors, ...advisories].filter((f) => f.rule === EXPRESSION_INVALID).map(pick);
};

const flowAt = (slot: 'start' | 'edge', condition: string): Rec => ({
  name: `at_${slot}`,
  label: 'Probe',
  type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start', config: { objectName: 'crm_job', triggerType: 'record-after-update', ...(slot === 'start' ? { condition } : {}) } },
    { id: 'triage', type: 'decision', label: 'Triage' },
    { id: 'alert', type: 'end', label: 'Alert' },
    { id: 'calm', type: 'end', label: 'Calm' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'triage' },
    { id: 'e2', source: 'triage', target: 'alert', ...(slot === 'edge' ? { condition } : {}) },
    { id: 'e3', source: 'triage', target: 'calm', isDefault: true },
  ],
});
const withField = (name: string, def: Rec): Rec => ({ ...job, fields: { ...fields, [name]: def } });

/** Each site: the item that carries the expression, the type it is published as, and what its fault does. */
const SITES: Array<[string, string, (source: string) => Rec, string]> = [
  ['flow start condition', 'flow', (s) => flowAt('start', s), 'fails the run'],
  ['flow edge condition', 'flow', (s) => flowAt('edge', s), 'fails the run'],
  ['hook condition', 'hook', (s) => ({ name: 'probe_hook', object: 'crm_job', events: ['beforeUpdate'], condition: s, body: { language: 'js', source: 'return;' } }), 'fails closed'],
  ['validation rule', 'object', (s) => ({ ...job, validations: [{ name: 'v', type: 'script', message: 'No', condition: s }] }), 'fails closed'],
  ['advisory validation rule', 'object', (s) => ({ ...job, validations: [{ name: 'v', type: 'script', severity: 'warning', message: 'No', condition: s }] }), 'is skipped'],
  ['field visibleWhen', 'object', (s) => withField('extra', { type: 'text', label: 'Extra', visibleWhen: s }), 'fixed direction'],
  ['formula field', 'object', (s) => withField('extra', { type: 'formula', label: 'Extra', returnType: 'boolean', expression: s }), 'evaluates to null'],
  ['action visible', 'action', (s) => ({ name: 'touch', label: 'Touch', objectName: 'crm_job', type: 'script', visible: s, body: { language: 'js', source: 'return;' } }), 'fixed direction'],
];
const COLLECTION: Record<string, string> = { flow: 'flows', hook: 'hooks', action: 'actions' };
const stackOf = (type: string, item: Rec): Rec => (type === 'object' ? { objects: [item] } : { objects: [job], [COLLECTION[type]!]: [item] });

const REFUSED: Array<[string, string]> = [
  ['now() - record.start_at < now()', 'google.protobuf.Duration < google.protobuf.Timestamp'],
  ['now() - record.due < now()', 'google.protobuf.Duration < google.protobuf.Timestamp'],
  ['record.start_at + record.end_at > 5', 'string > int'],
  ['record.due + record.closed > 5', 'string > int'],
  ["record.start_at > duration('1h')", 'string > google.protobuf.Duration'],
  ['record.start_at + record.end_at < now()', 'string < google.protobuf.Timestamp'],
];

describe('a date operand CEL has no operation for (#46195)', () => {
  for (const [site, type, item, outcome] of SITES) {
    it(`${site}: refused with one finding, the same at the build and at the publish door`, () => {
      for (const [source, operands] of REFUSED) {
        const door = atDoor(type, item(source));
        expect(door, source).toHaveLength(1);
        expect(door[0]!.severity, source).toBe('error');
        expect(door[0]!.message, source).toContain(`date operands that do not fit \`${operands}\``);
        expect(door[0]!.message, source).toContain(outcome);
        expect(atBuild(stackOf(type, item(source))), source).toEqual(door);
      }
    });

    it(`${site}: the valid neighbours are accepted at both`, () => {
      for (const source of [
        "now() - record.start_at > duration('24h')",
        "datetime(record.end_at) - datetime(record.start_at) > duration('1h')",
        "now() - record.start_at > duration('1h') + duration('30m')",
        'dyn(now() - record.start_at) < now()',
        'record.start_at < addDays(now(), -1)',
        'record.start_at < record.end_at',
        'daysBetween(record.due, record.closed) > 5',
      ]) {
        expect(atDoor(type, item(source)), source).toEqual([]);
        expect(atBuild(stackOf(type, item(source))), source).toEqual([]);
      }
    });
  }

  it('hours computed with `timestamp()`, and a flow name that is also a scope root, are accepted at both', () => {
    const hours = withField('extra', { type: 'formula', label: 'Hours', returnType: 'number', expression: '(timestamp(record.end_at) - timestamp(record.start_at)).getMinutes() / 60.0' });
    expect(atDoor('object', hours)).toEqual([]);
    expect(atBuild({ objects: [hours] })).toEqual([]);
    const flow = { ...flowAt('start', 'record.start_at < result'), variables: [{ name: 'result', type: 'date', isInput: true }] };
    expect(atDoor('flow', flow)).toEqual([]);
    expect(atBuild({ objects: [job], flows: [flow] })).toEqual([]);
  });

  it('a bare name in a flow condition is refused as the `record.` read is', () => {
    for (const slot of ['start', 'edge'] as const) {
      for (const source of ['now() - start_at < now()', 'due + closed > 5']) {
        const door = atDoor('flow', flowAt(slot, source));
        expect(door.map((f) => f.severity), source).toEqual(['error']);
        expect(door[0]!.message, source).toContain('date operands that do not fit');
        expect(atBuild({ objects: [job], flows: [flowAt(slot, source)] }), source).toEqual(door);
      }
    }
  });
});
