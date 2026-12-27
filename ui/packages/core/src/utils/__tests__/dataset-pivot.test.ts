// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { datasetBucketRows, pivotBucketId, pivotCellKey, pivotDimensionValue } from '../dataset-pivot.js';

/**
 * The encoders' whole job is that DIFFERENT dimension-value tuples never spell
 * the SAME id. Every historical defect in this family was one pair of tuples
 * that did (objectstack#5473 a space join, objectstack#5665 an empty join,
 * objectui#4056 a null placeholder), so the tests are written as pairs that
 * used to collide — not as literal id spellings, which is what let the old
 * encodings read as correct.
 */
describe('pivotDimensionValue', () => {
  it('maps an absent value to null and everything else to its string form', () => {
    expect(pivotDimensionValue(null)).toBeNull();
    expect(pivotDimensionValue(undefined)).toBeNull();
    expect(pivotDimensionValue('North')).toBe('North');
    expect(pivotDimensionValue(0)).toBe('0');
    expect(pivotDimensionValue(false)).toBe('false');
    // The empty string is a VALUE a dimension can hold, not an absent value —
    // `?? ` never coerced it and neither does this.
    expect(pivotDimensionValue('')).toBe('');
  });

  it('does not map any string to null — including the placeholder it replaced', () => {
    // objectui#4056: the old spelling was `String(v ?? '∅')`, which mapped an
    // absent value ONTO a string, so this character had two meanings.
    expect(pivotDimensionValue('∅')).toBe('∅');
    expect(pivotDimensionValue('null')).toBe('null');
  });
});

describe('pivotBucketId', () => {
  it('keeps an absent value apart from every string spelling of it (objectui#4056)', () => {
    expect(pivotBucketId([null])).not.toBe(pivotBucketId(['∅']));
    expect(pivotBucketId([null])).not.toBe(pivotBucketId(['null']));
    expect(pivotBucketId([null])).not.toBe(pivotBucketId(['']));
    // …and the pair as the callers actually build it, raw value in.
    expect(pivotBucketId([pivotDimensionValue(null)])).not.toBe(
      pivotBucketId([pivotDimensionValue('∅')]),
    );
  });

  it('keeps tuples apart that concatenate to the same string', () => {
    expect(pivotBucketId(['x', 'yz'])).not.toBe(pivotBucketId(['xy', 'z']));
    expect(pivotBucketId(['New', 'York Q1'])).not.toBe(pivotBucketId(['New York', 'Q1']));
  });

  it('distinguishes an absent value by POSITION, not just by presence', () => {
    expect(pivotBucketId([null, 'a'])).not.toBe(pivotBucketId(['a', null]));
    expect(pivotBucketId([null, 'a'])).not.toBe(pivotBucketId([null, null, 'a']));
  });

  it('is deterministic, and unchanged for all-string tuples', () => {
    expect(pivotBucketId(['North', 'Q1'])).toBe(pivotBucketId(['North', 'Q1']));
    // Regrouping stability: data with no absent values encodes exactly as it did
    // before objectui#4056, so existing buckets do not re-key.
    expect(pivotBucketId(['North', 'Q1'])).toBe(JSON.stringify(['North', 'Q1']));
  });
});

describe('pivotCellKey', () => {
  it('keeps cell keys apart whose row/column ids meet at a different point', () => {
    expect(pivotCellKey('a', 'bc')).not.toBe(pivotCellKey('ab', 'c'));
  });

  it('keys a null bucket and a placeholder bucket to different cells', () => {
    const col = pivotBucketId(['Q1']);
    expect(pivotCellKey(pivotBucketId([null]), col)).not.toBe(
      pivotCellKey(pivotBucketId(['∅']), col),
    );
  });
});

/** Two customers named Acme, their ids in the sidecars. */
describe('datasetBucketRows', () => {
  const rows = [
    { customer: 'Acme', month: '2026-01', amount: 1 },
    { customer: 'Acme', month: '2026-01', amount: 2 },
    { customer: null, month: '2026-02', amount: 4 },
  ];
  const drillRawRows = [{ customer: 'c1' }, { customer: 'c2' }, { customer: null }];
  const totals = [
    { dimensions: ['customer'], rows: [{ customer: 'Acme', amount: 1 }, { customer: 'Acme', amount: 2 }, { customer: null, amount: 4 }] },
    { dimensions: ['month'], rows: [{ month: '2026-01', amount: 3 }, { month: '2026-02', amount: 4 }] },
    { dimensions: [], rows: [{ amount: 7 }] },
  ];
  const drillRawTotals = [[{ customer: 'c1' }, { customer: 'c2' }, { customer: null }], [{}, {}], [{}]];

  it('takes the stored value for a dimension the sidecars list, in the rows and in the totals', () => {
    const buckets = datasetBucketRows({ rows, drillRawRows, totals, drillRawTotals });
    expect(buckets.rows.map((r) => r.customer)).toEqual(['c1', 'c2', null]);
    expect(buckets.totals[0].map((r) => r.customer)).toEqual(['c1', 'c2', null]);
    // A date bucket is in no sidecar: it keeps the value in the row.
    expect(buckets.rows.map((r) => r.month)).toEqual(['2026-01', '2026-01', '2026-02']);
    expect(buckets.totals[1].map((r) => r.month)).toEqual(['2026-01', '2026-02']);
    expect(rows[0].customer).toBe('Acme');
  });

  it('keeps one bucket for rows of one stored value, however they are labelled', () => {
    const buckets = datasetBucketRows({
      rows: [{ stage: 'Won' }, { stage: '赢单' }],
      drillRawRows: [{ stage: 'won' }, { stage: 'won' }],
    });
    expect(buckets.rows.map((r) => r.stage)).toEqual(['won', 'won']);
  });

  it('reads a null the JSON wire left out of the sidecar as stated', () => {
    const buckets = datasetBucketRows({
      rows: [{ customer: 'Acme' }, { amount: 4 }],
      drillRawRows: [{ customer: 'c1' }, {}],
    });
    expect(buckets.rows).toEqual([{ customer: 'c1' }, { amount: 4 }]);
  });

  it.each([
    ['no sidecar at all', { rows, totals }],
    ['a sidecar for the rows only', { rows, drillRawRows, totals }],
    ['a row the sidecar does not reach', { rows, drillRawRows: drillRawRows.slice(0, 1), totals, drillRawTotals }],
    ['a total the sidecar does not reach', { rows, drillRawRows, totals, drillRawTotals: [[{ customer: 'c1' }], [{}, {}], [{}]] }],
  ])('keeps every label of the dimension with %s, so no id is of two kinds', (_name, source) => {
    const buckets = datasetBucketRows(source);
    expect(buckets.rows).toEqual(rows);
    expect(buckets.totals).toEqual(totals.map((t) => t.rows));
  });
});
