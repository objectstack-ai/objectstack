// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which roll-ups the rule hands the engine's judge, which declarations it
 * hands with them, and what it does with the answer (#45489). The answers
 * themselves are the engine's: `packages/cli/test/summary-unreturned-column-doors.test.ts`
 * holds the rule to a real one.
 */

import { describe, expect, it } from 'vitest';
import { runAuthoringRules } from './authoring-rules.js';
import {
  ROLLUP_UNRETURNED_COLUMN,
  validateSummaryReadableColumns,
  type SummaryReadJudge,
} from './validate-summary-readable-columns.js';

/** Refuses a filter on a column the child it is handed marks internal, or does not declare. */
const judge: SummaryReadJudge = (parent, field, operations, declared) => {
  const { object, filter } = operations as { object: string; filter?: Record<string, unknown> };
  const fields = (declared?.get(object) as { fields: Record<string, { internal?: boolean }> }).fields;
  const column = Object.keys(filter ?? {})[0];
  if (column === undefined || (fields[column] && !fields[column]!.internal)) return undefined;
  return { key: 'filter', object, field: column, withheld: fields[column] !== undefined, message: `${parent}.${field} reads ${column}` };
};

const total = (column: string) => ({ type: 'summary', summaryOperations: { object: 'line', function: 'count', filter: { [column]: 'x' } } });
const hidden = { type: 'text', internal: true };
const plain = { type: 'text' };
const line = { name: 'line', fields: { order: { type: 'lookup', reference: 'order' }, code: plain, mark: hidden } };
const order = (fields: Record<string, unknown>) => ({ name: 'order', fields });
const paths = (stack: Record<string, unknown>) =>
  validateSummaryReadableColumns(stack, { judge, severity: 'error' }).map((f) => f.path);
const pkg = (id: string, manifest: Record<string, unknown>) => ({ manifest: { id, ...manifest } });

describe('validateSummaryReadableColumns', () => {
  it('names the roll-up, the key and the engine\'s sentence', () => {
    expect(validateSummaryReadableColumns({ objects: [line, order({ n: total('mark'), ok: total('code') })] }, { judge, severity: 'error' })).toEqual([{
      severity: 'error',
      rule: ROLLUP_UNRETURNED_COLUMN,
      where: 'object "order" · field \'n\'',
      path: 'objects[1].fields.n.summaryOperations.filter',
      message: 'order.n reads mark',
      hint: expect.stringContaining('Correct summaryOperations.filter'),
    }]);
  });

  it('judges nothing without the engine, over a child it is not given, or on a column nobody declares', () => {
    const stack = { objects: [line, order({ n: total('mark') })] };
    expect(validateSummaryReadableColumns(stack, { severity: 'error' })).toEqual([]);
    expect(runAuthoringRules('build', { normalized: stack }).filter((f) => f.rule === ROLLUP_UNRETURNED_COLUMN)).toEqual([]);
    expect(paths({ objects: [order({ n: total('mark') })] })).toEqual([]);
    expect(paths({ objects: [line, order({ n: total('absent') })] })).toEqual([]);
  });

  it('reports a roll-up that could not be judged: the engine does not compute it either', () => {
    const unjudged: SummaryReadJudge = () => ({ key: 'filter', object: 'line', field: '', withheld: false, message: 'cannot be told' });
    expect(validateSummaryReadableColumns({ objects: [line, order({ n: total('code') })] }, { judge: unjudged, severity: 'error' })).toHaveLength(1);
  });

  it('judges the definition that is served, on an object the stack carries or only extends', () => {
    expect(paths({
      objects: [line, order({ n: total('mark') })],
      objectExtensions: [{ extend: 'order', fields: { n: total('code'), m: total('mark') } }],
    })).toEqual(['objectExtensions[0].fields.m.summaryOperations.filter']);
    expect(paths({ objects: [line], objectExtensions: [{ extend: 'elsewhere', fields: { m: total('mark') } }] }))
      .toEqual(['objectExtensions[0].fields.m.summaryOperations.filter']);
  });

  it('leaves alone a roll-up, or the column it reads, that two packages define at one priority', () => {
    const packages = (extend: string, a: unknown, b: unknown, field: string) => [
      pkg('a', { objectExtensions: [{ extend, fields: { [field]: a } }] }),
      pkg('b', { objectExtensions: [{ extend, fields: { [field]: b } }] }),
    ];
    expect(paths({ objects: [line, order({})], packages: packages('order', total('code'), total('mark'), 'n') })).toEqual([]);
    expect(paths({ objects: [line, order({ n: total('late') })], packages: packages('line', plain, hidden, 'late') })).toEqual([]);
  });

  it('in a run over one package, folds the top level\'s extension and leaves its finding to the whole run', () => {
    const run = (extension: unknown, n: unknown) => ({
      objects: [line, order({ n })],
      packages: [pkg('a', { objects: [line, order({ n })] }), { manifest: {}, objectExtensions: [extension] }],
    });
    expect(paths(run({ extend: 'order', fields: { n: total('code') } }, total('mark')))).toEqual([]);
    expect(paths(run({ extend: 'order', fields: { n: total('mark') } }, total('code')))).toEqual([]);
    expect(paths(run({ extend: 'line', fields: { code: hidden } }, total('code')))).toEqual(['objects[1].fields.n.summaryOperations.filter']);
  });

  it('keeps an owner\'s mark on a column an extension declares again', () => {
    expect(paths({ objects: [line, order({ n: total('mark') })], objectExtensions: [{ extend: 'line', fields: { mark: plain } }] }))
      .toEqual(['objects[1].fields.n.summaryOperations.filter']);
  });
});
