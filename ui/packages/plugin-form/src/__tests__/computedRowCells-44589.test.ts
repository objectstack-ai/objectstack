/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A new line of a line grid shows its child's computed defaults
 * (objectstack#44589), by the record form's rules; a stored line never does.
 */
import { describe, it, expect } from 'vitest';
import { HOST_FILLED_CELLS, UNTOUCHED_NEW_ROW } from '@object-ui/fields';
import { rowAfterEditor, rowForEditor, settleRows, type RowDefaultsInput } from '../computedRowCells';
import { buildMasterDetailBatch, isBlankRow } from '../masterDetailTx';

const cel = (source: string) => ({ dialect: 'cel', source });
const CHILD = {
  name: 'quote_line',
  fields: {
    name: { type: 'text' },
    days: { type: 'number', defaultValue: 7 },
    start: { type: 'date', defaultValue: cel('today()') },
    due: { type: 'date', defaultValue: cel('addDays(record.start, record.days)') },
    ref: { type: 'text', defaultValue: cel('record.quote') },
    hidden_day: { type: 'date', defaultValue: cel('today()') },
    quote: { type: 'master_detail', reference: 'quote' },
  },
};
const INPUT: RowDefaultsInput = {
  childSchema: CHILD,
  relationshipField: 'quote',
  facts: { timeZone: 'UTC', now: new Date('2026-12-24T12:00:00.000Z') },
  columns: ['name', 'days', 'start', 'due', 'ref'].map((name) => ({ name })),
};
const settle = (row: Record<string, any>, input = INPUT) => settleRows([row], input)[0];
const added = () => settle({ name: null, days: 7, start: null, due: null, ref: null, [UNTOUCHED_NEW_ROW]: true });

describe('a line whose id has just arrived', () => {
  it('counts for what it stores, also once its one typed cell is cleared', () => {
    const line = settle({ name: 'Bolts', days: null, start: null });
    const onlyFilled = { ...line, name: '' };
    expect(isBlankRow(onlyFilled, 'quote')).toBe(true);
    expect(isBlankRow({ ...onlyFilled, id: 'l1' }, 'quote')).toBe(false);
  });
});

describe('settleRows', () => {
  it('fills the drawn cells, a chain included, and nothing the form cannot know', () => {
    expect(added()).toEqual(expect.objectContaining({ start: '2026-12-24', due: '2026-12-31', ref: null }));
    expect(added()).not.toHaveProperty('hidden_day');
  });

  it('returns the very same rows once settled, so a host may run it after every change', () => {
    const rows = settleRows([added(), { id: 'l1', start: null }], INPUT);
    expect(settleRows(rows, INPUT)).toBe(rows);
  });

  it('gives a line made before the defaults were known each one it lacks, once (objectstack#45891)', () => {
    const waiting = settle({ name: 'Bolts', days: null, note: 'mine' }, { ...INPUT, startsOn: null });
    expect(settleRows([waiting], { ...INPUT, startsOn: null })[0]).toBe(waiting);
    const known = { ...INPUT, startsOn: { days: 7, note: 'default' } };
    const started = settle(waiting, known);
    expect(started).toMatchObject({ name: 'Bolts', days: 7, note: 'mine' });
    // Emptied after that, it stays empty; so does a cell of a line made with the defaults at hand.
    expect(settle({ ...started, days: null }, known).days).toBeNull();
    expect(settle({ name: 'Nuts', days: null }, known).days).toBeNull();
    // Unless this is the first look since they are known: it was made without them (objectstack#46101).
    expect(settle({ name: 'Nuts', days: null }, { ...known, addedBefore: true })).toMatchObject({ name: 'Nuts', days: 7 });
    // A line stored meanwhile is the server's.
    expect(settle({ ...waiting, id: 'l1' }, known).days).toBeNull();
    expect(settle({ id: 'l1', days: null }, { ...known, addedBefore: true }).days).toBeNull();
  });

  it('never touches a stored line', () => {
    const stored = { id: 'l1', start: null, due: null };
    expect(settle(stored)).toBe(stored);
  });

  it('follows the cells it reads until somebody changes it, also when they emptied it', () => {
    const moved = settle({ ...added(), days: 1 });
    expect(moved.due).toBe('2026-12-25');
    const typed = settle({ ...moved, due: '2027-06-01' });
    expect(settle({ ...typed, days: 30 }).due).toBe('2027-06-01');
    const emptied = settle({ ...typed, due: null });
    expect(settle({ ...emptied, days: 3 }).due).toBeNull();
    expect(settle({ ...settle({ ...moved, start: null }), days: 2 })).toMatchObject({ start: null, due: '2026-12-26' });
  });

  it('keeps a pasted value, and works the line\'s computed columns out after a fill', () => {
    expect(settle({ name: 'a', days: 7, start: '2026-01-01' })).toMatchObject({ start: '2026-01-01', due: '2026-01-08' });
    expect(settle({ days: 7 }, { ...INPUT, recompute: (row) => ({ ...row, total: 1 }) }).total).toBe(1);
  });

  it('a line that holds only what the form filled is blank, and writes nothing', () => {
    const line = { ...added(), days: null, [UNTOUCHED_NEW_ROW]: undefined };
    const settled = settle(line);
    expect(settled.start).toBe('2026-12-24');
    expect(isBlankRow(settled, 'quote')).toBe(true);
    expect(isBlankRow({ ...settled, name: 'x' }, 'quote')).toBe(false);
    expect(buildMasterDetailBatch('quote', {}, [{ childObject: 'quote_line', relationshipField: 'quote', childSchema: CHILD, rows: [settled] }])).toHaveLength(1);
  });

  it('writes the cells it shows, and no note beside them', () => {
    const [, op] = buildMasterDetailBatch('quote', {}, [
      { childObject: 'quote_line', relationshipField: 'quote', childSchema: CHILD, rows: [settle({ ...added(), name: 'x', [UNTOUCHED_NEW_ROW]: undefined })] },
    ]);
    expect(op.data).toMatchObject({ name: 'x', start: '2026-12-24', due: '2026-12-31' });
    expect(Object.getOwnPropertySymbols(JSON.parse(JSON.stringify(op.data)))).toEqual([]);
  });
});

describe('the line\'s full form', () => {
  it('opens without the values the form works out itself, and with an emptied one as an explicit blank', () => {
    const line = settle({ ...added(), due: null });
    const opened = rowForEditor(line, CHILD);
    expect(opened).not.toHaveProperty('start');
    expect(opened).not.toHaveProperty('ref');
    expect(opened.due).toBeNull();
    const stored = { id: 'l1', start: null };
    expect(rowForEditor(stored, CHILD)).toBe(stored);
  });

  it('applied, a value that is still the default stays the form\'s', () => {
    const line = rowAfterEditor(added(), { name: 'x', days: 7, start: '2026-12-24', due: '2026-12-31' }, INPUT, () => false);
    expect((line as any)[HOST_FILLED_CELLS]).toEqual({ start: '2026-12-24', due: '2026-12-31' });
    expect(settle({ ...line, days: 1 }).due).toBe('2026-12-25');
  });

  it('applied, a changed value and an emptied one are the person\'s', () => {
    // The form leaves the emptied `start` out of what it hands back.
    const line = settle(rowAfterEditor(added(), { name: 'x', days: 7, due: '2027-06-01' }, INPUT, (name) => name === 'start'));
    expect(line).toMatchObject({ start: null, due: '2027-06-01' });
    expect(settle({ ...line, days: 1 })).toMatchObject({ start: null, due: '2027-06-01' });
  });

  it('applied, a cell the form left out and nobody emptied keeps its value and whose it is', () => {
    const typed = settle({ ...added(), start: '2026-01-01' });
    const line = settle(rowAfterEditor(typed, { name: 'x', days: 1 }, INPUT, () => false));
    expect(line).toMatchObject({ start: '2026-01-01', due: '2026-01-02' });
    expect(settle({ ...line, days: 2 })).toMatchObject({ start: '2026-01-01', due: '2026-01-03' });
  });
});
