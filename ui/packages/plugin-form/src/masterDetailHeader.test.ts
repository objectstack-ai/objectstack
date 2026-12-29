/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What an edit save of a form with child rows writes to its header
 * (objectstack#43205). The payloads are the real `dirtyEditPayload`'s, so the
 * "nothing changed" case is judged by the diff the header form itself made.
 */
import { describe, it, expect } from 'vitest';
import { editHeaderWrite, storedHeaderTotals } from './masterDetailHeader';
import { dirtyEditPayload, isUnchangedEditPayload, snapshotLoadedRecord } from './sanitize';

const TARGET = { mode: 'edit', objectName: 'invoice', recordId: 'i1' };
const READ = { id: 'i1', name: 'INV-1', tax_rate: 5, total: 30 };
const snapshot = snapshotLoadedRecord(TARGET, READ);
/** What the header form hands its host for these form values. */
const handed = (values: Record<string, unknown>) => dirtyEditPayload(values, snapshot, TARGET);

describe('editHeaderWrite', () => {
  it('a header with nothing changed writes nothing', () => {
    const values = handed({ name: 'INV-1', tax_rate: 5 });
    // The whole header is what the form hands over in this case.
    expect(values).toEqual({ name: 'INV-1', tax_rate: 5 });
    expect(editHeaderWrite(values, {}, READ)).toBeNull();
  });

  it('a changed header writes the changed fields alone', () => {
    expect(editHeaderWrite(handed({ name: 'INV-1', tax_rate: 7 }), {}, READ)).toEqual({ tax_rate: 7 });
  });

  it('a payload no read was diffed against is written in full', () => {
    const values = dirtyEditPayload({ name: 'INV-1', tax_rate: 5 }, null, TARGET);
    expect(isUnchangedEditPayload(values)).toBe(false);
    expect(editHeaderWrite(values, {}, READ)).toEqual({ name: 'INV-1', tax_rate: 5 });
  });

  it('a roll-up that moved is the only field written when the header did not change', () => {
    expect(editHeaderWrite(handed({ name: 'INV-1', tax_rate: 5 }), { total: 45 }, READ)).toEqual({ total: 45 });
  });

  it('a roll-up equal to the stored total writes nothing, and never leaves a header control\'s own value for it', () => {
    expect(editHeaderWrite(handed({ name: 'INV-1', tax_rate: 5 }), { total: 30 }, READ)).toBeNull();
    expect(editHeaderWrite(handed({ name: 'INV-1', total: 999 }), { total: 30 }, READ)).toBeNull();
    expect(editHeaderWrite(handed({ name: 'INV-2', total: 999 }), { total: 30 }, READ)).toEqual({ name: 'INV-2' });
  });

  it('a total the header read does not carry is written', () => {
    expect(editHeaderWrite(handed({ name: 'INV-1' }), { total: 0 }, { id: 'i1' })).toEqual({ total: 0 });
    expect(editHeaderWrite(handed({ name: 'INV-1' }), { total: 0 }, undefined)).toEqual({ total: 0 });
    // Lines with no one total: the field may hold a number this read left out.
    expect(editHeaderWrite(handed({ name: 'INV-1' }), { total: null }, { id: 'i1' })).toEqual({ total: null });
    expect(editHeaderWrite(handed({ name: 'INV-1' }), { total: null }, { id: 'i1', total: null })).toBeNull();
  });
});

describe('storedHeaderTotals', () => {
  it('the totals a save wrote stand over the read they were written over', () => {
    expect(storedHeaderTotals(READ, { read: READ, totals: { total: 45 } })).toEqual({ ...READ, total: 45 });
  });

  it('a newer read of the header supersedes them', () => {
    const newer = { ...READ, total: 60 };
    expect(storedHeaderTotals(newer, { read: READ, totals: { total: 45 } })).toBe(newer);
    expect(storedHeaderTotals(READ, null)).toBe(READ);
  });
});
