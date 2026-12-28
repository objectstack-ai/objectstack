/**
 * objectstack#46374 — the names read asks for each id as the row holds it. A
 * source over inline rows tells the number 1 from the text "1", so asking for
 * the text would come back empty and complete, and the list would call a
 * record restricted that its reader may open.
 */
import { describe, expect, it } from 'vitest';
import { ValueDataSource } from '@object-ui/core';
import { bareReferences, readReferenceNames, type ReferenceSettlement } from '../referenceNameRead';

const FIELDS = { bill: { type: 'lookup', reference: 'bill' } };

describe('[#46374] the names read', () => {
  it.each([['numbers', [1, 2, 3]], ['text', ['1', '2', '3']]])('names records whose ids are %s, and settles only the missing one', async (_kind, ids) => {
    const [asked] = bareReferences({ fields: FIELDS, rows: ids.map((bill) => ({ bill })), drawn: () => true });
    const source = new ValueDataSource({ items: ids.slice(0, 2).map((id, i) => ({ id, name: `PB-${i}` })) });
    let settled: ReferenceSettlement = {};
    const names = await readReferenceNames(source, asked, (answers) => { settled = answers; });
    expect(names).toEqual({ 1: 'PB-0', 2: 'PB-1' });
    expect(settled).toEqual({ 1: 'open', 2: 'open', 3: 'absent' });
  });
});
