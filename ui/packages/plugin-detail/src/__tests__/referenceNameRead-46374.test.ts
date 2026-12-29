/**
 * objectstack#46374 — the names read asks for each id as the row holds it. A
 * source over inline rows tells the number 1 from the text "1", so asking for
 * the text would come back empty and complete, and the list would call a
 * record restricted that its reader may open.
 */
import { describe, expect, it } from 'vitest';
import { ValueDataSource } from '@object-ui/core';
import { bareReferences, readReferenceNames, withSettlement, type ReferenceSettlement } from '../referenceNameRead';

const FIELDS = { bill: { type: 'lookup', reference: 'bill' } };

describe('[#46374] the names read', () => {
  it.each([['numbers', [1, 2, 3]], ['text', ['1', '2', '3']]])('names records whose ids are %s, and settles only the missing one', async (_kind, ids) => {
    const [asked] = bareReferences({ fields: FIELDS, rows: ids.map((bill) => ({ bill })), drawn: () => true });
    const source = new ValueDataSource({ items: ids.slice(0, 2).map((id, i) => ({ id, name: `PB-${i}` })) });
    let settled: ReferenceSettlement = {};
    const names = await readReferenceNames(source, asked, (answers) => { settled = answers; });
    expect(names).toEqual({ 1: 'PB-0', 2: 'PB-1' });
    expect(settled).toEqual({ 1: 'named', 2: 'named', 3: 'absent' });
  });

  // objectstack#46434
  it('takes every bare id of a field that holds several, but none of several persons: their cells draw what the row carries', () => {
    const rows = [{ bills: ['b1', { id: 'b2', name: 'PB-2' }, 'b3'], owners: ['u1', 'u2'], owner: 'u3' }];
    const fields = { bills: { type: 'lookup', reference: 'bill', multiple: true }, owners: { type: 'user', reference: 'sys_user', multiple: true }, owner: { type: 'user', reference: 'sys_user' } };
    expect(bareReferences({ fields, rows, drawn: () => true }).map(({ fieldName, ids }) => [fieldName, ids])).toEqual([['bills', ['b1', 'b3']], ['owner', ['u3']]]);
  });

  it('a read that settled nothing takes away nothing another column has settled; one that names a record does', () => {
    const settled = withSettlement({}, 'bill', { b1: 'absent', b2: 'named' });
    const after = withSettlement(settled, 'bill', { b1: 'open', b2: 'open', b3: 'open' });
    expect(after).toEqual({ bill: { b1: 'absent', b2: 'named', b3: 'open' } });
    expect(withSettlement(after, 'bill', { b1: 'named', b3: 'absent' })).toEqual({ bill: { b1: 'named', b2: 'named', b3: 'absent' } });
  });
});
