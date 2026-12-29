/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#37773 (ADR-0162 D4) — a master-detail edit save that closes the
 * header writes the header LAST.
 *
 * Inside one unit of work the closed-state lock is judged on the row as stored
 * when each write reaches it: once the closing header write has landed, a line
 * write after it meets a closed record and the whole save is refused. So the
 * edit builder puts a header update that sets a closing value
 * (`closedStates`, as the header object's served definition carries it) after
 * every line write, and keeps it first otherwise. Create stays parent-first:
 * its lines point at the parent through `{ $ref: 0 }`.
 */
import { describe, it, expect } from 'vitest';
import {
  buildMasterDetailBatch,
  buildMasterDetailEditBatch,
  closesRecord,
  editBatchParentIndex,
} from './masterDetailTx';

const CLOSED_STATES = { status: ['paid', 'void'], approval_status: ['approved'] };

const LINES = {
  childObject: 'invoice_line',
  relationshipField: 'invoice',
  original: [{ id: 'l1', qty: 1 }, { id: 'l2', qty: 2 }],
  rows: [{ id: 'l1', qty: 5 }, { qty: 3 }],
};

const shape = (ops: ReturnType<typeof buildMasterDetailEditBatch>) => ops.map((op) => `${op.action} ${op.object}`);

describe('buildMasterDetailEditBatch — a closing header write goes last (objectstack#37773)', () => {
  it('a save that edits lines and sets a closing state writes every line first, the header last', () => {
    const ops = buildMasterDetailEditBatch('invoice', 'inv1', { status: 'paid', note: 'settled' }, [LINES], {
      closedStates: CLOSED_STATES,
    });
    expect(shape(ops)).toEqual([
      'create invoice_line',
      'update invoice_line',
      'delete invoice_line',
      'update invoice',
    ]);
    // The header write carries the closing value with the rest of its fields.
    expect(ops[3]).toEqual({ object: 'invoice', action: 'update', id: 'inv1', data: { status: 'paid', note: 'settled' } });
    expect(editBatchParentIndex(ops, 'invoice', 'inv1')).toBe(3);
  });

  it('control: the same save without a closing value keeps the header first', () => {
    const ops = buildMasterDetailEditBatch('invoice', 'inv1', { status: 'draft', note: 'settled' }, [LINES], {
      closedStates: CLOSED_STATES,
    });
    expect(shape(ops)[0]).toBe('update invoice');
    expect(editBatchParentIndex(ops, 'invoice', 'inv1')).toBe(0);
  });

  it('any listed field closes: an approval mirror value moves the header last too', () => {
    const ops = buildMasterDetailEditBatch('invoice', 'inv1', { approval_status: 'approved' }, [LINES], {
      closedStates: CLOSED_STATES,
    });
    expect(shape(ops).at(-1)).toBe('update invoice');
  });

  it('an object that declares no closed states, or a caller that passes none, keeps the header first', () => {
    for (const options of [undefined, {}, { closedStates: undefined }, { closedStates: ['status'] }]) {
      const ops = buildMasterDetailEditBatch('invoice', 'inv1', { status: 'paid' }, [LINES], options as any);
      expect(shape(ops)[0]).toBe('update invoice');
    }
  });

  it('a header update with no line writes is the batch alone', () => {
    const ops = buildMasterDetailEditBatch('invoice', 'inv1', { status: 'paid' }, [], { closedStates: CLOSED_STATES });
    expect(ops).toEqual([{ object: 'invoice', action: 'update', id: 'inv1', data: { status: 'paid' } }]);
  });

  it('create stays parent-first: its lines point at operation 0', () => {
    const ops = buildMasterDetailBatch('invoice', { status: 'paid' }, [
      { childObject: 'invoice_line', relationshipField: 'invoice', rows: [{ qty: 1 }] },
    ]);
    expect(shape(ops)).toEqual(['create invoice', 'create invoice_line']);
    expect(ops[1].data).toEqual({ qty: 1, invoice: { $ref: 0 } });
  });
});

describe('closesRecord', () => {
  it('reads a carried listed field holding a listed value', () => {
    expect(closesRecord({ status: 'paid' }, CLOSED_STATES)).toBe(true);
    expect(closesRecord({ status: 'void' }, CLOSED_STATES)).toBe(true);
    expect(closesRecord({ status: 'sent' }, CLOSED_STATES)).toBe(false);
    expect(closesRecord({ note: 'paid' }, CLOSED_STATES)).toBe(false);
    expect(closesRecord({ status: null }, CLOSED_STATES)).toBe(false);
    expect(closesRecord({ status: 'paid' }, null)).toBe(false);
  });
});
