import { describe, it, expect } from 'vitest';
import { diffRows, idOf, isBlankRow, editBatchParentIndex, buildMasterDetailBatch, buildMasterDetailEditBatch } from './masterDetailTx';
import { UNTOUCHED_NEW_ROW } from '@object-ui/fields';
import { lineTotal } from './lineTotal';

/** What a form stores as the total of lines that state no currency. */
const sumRows = (rows: Record<string, any>[], amountField: string) =>
  lineTotal(rows, { amountField, amountFieldDef: undefined, parentCurrencyFields: undefined, relationshipField: undefined }, undefined, undefined, undefined).sum;

describe('buildMasterDetailBatch — atomic master-detail ops', () => {
  it('puts the parent first and references it via $ref:0 on each child FK', () => {
    const ops = buildMasterDetailBatch(
      'expense_claim',
      { title: 'Trip', total_amount: 42 },
      [{ childObject: 'expense_line', relationshipField: 'expense_claim', rows: [{ amount: 10 }, { amount: 32 }] }],
    );
    expect(ops).toEqual([
      { object: 'expense_claim', action: 'create', data: { title: 'Trip', total_amount: 42 } },
      { object: 'expense_line', action: 'create', data: { amount: 10, expense_claim: { $ref: 0 } } },
      { object: 'expense_line', action: 'create', data: { amount: 32, expense_claim: { $ref: 0 } } },
    ]);
  });

  it('handles a parent with no children', () => {
    const ops = buildMasterDetailBatch('p', { name: 'x' }, [{ childObject: 'c', relationshipField: 'p', rows: [] }]);
    expect(ops).toHaveLength(1);
    expect(ops[0].object).toBe('p');
  });

  it('skips blank/ghost rows so an untouched trailing line never persists', () => {
    const ops = buildMasterDetailBatch(
      'inv',
      { name: 'INV-1' },
      [{ childObject: 'inv_line', relationshipField: 'invoice', rows: [
        { product: 'Widget', quantity: 2, amount: 20 },
        { product: null, quantity: null, amount: null }, // ghost — must be dropped
      ] }],
    );
    expect(ops).toHaveLength(2); // parent + the one real line only
    expect(ops[1].data).toMatchObject({ product: 'Widget', invoice: { $ref: 0 } });
  });
});

describe('isBlankRow', () => {
  it('treats a row as blank when only the FK / id keys carry values', () => {
    expect(isBlankRow({ product: null, amount: null, invoice: { $ref: 0 } }, 'invoice')).toBe(true);
    expect(isBlankRow({ id: 'x', product: '', amount: null }, 'invoice')).toBe(true);
  });
  it('is not blank when any business field has a value', () => {
    expect(isBlankRow({ product: 'Widget', amount: null }, 'invoice')).toBe(false);
  });
});

describe('buildMasterDetailEditBatch — atomic master-detail edit ops', () => {
  it('updates the parent then diffs children into create/update/delete', () => {
    const ops = buildMasterDetailEditBatch(
      'po',
      'p1',
      { status: 'open', total_amount: 45 },
      [
        {
          childObject: 'po_line',
          relationshipField: 'po',
          rows: [{ id: 'l1', amount: 15 }, { amount: 30 }], // l1 edited, one new, l2 removed
          original: [{ id: 'l1', amount: 10 }, { id: 'l2', amount: 20 }],
        },
      ],
    );
    expect(ops).toEqual([
      { object: 'po', action: 'update', id: 'p1', data: { status: 'open', total_amount: 45 } },
      { object: 'po_line', action: 'create', data: { amount: 30, po: 'p1' } },
      // DIRTY FIELDS ONLY (objectui#10108): `amount` moved 10 -> 15 and the FK
      // is absent from the snapshot, so both ride; the unchanged `id` no longer
      // round-trips inside `data` (it was never the routing id — that is the
      // sibling `id` member, asserted on this same line).
      { object: 'po_line', action: 'update', id: 'l1', data: { amount: 15, po: 'p1' } },
      { object: 'po_line', action: 'delete', id: 'l2' },
    ]);
  });

  it('a save that writes nothing to the parent carries no parent operation (objectstack#43205)', () => {
    const line = { id: 'l1', amount: 10, po: 'p1' };
    const ops = buildMasterDetailEditBatch('po', 'p1', null, [
      { childObject: 'po_line', relationshipField: 'po', rows: [{ ...line, amount: 15 }], original: [line] },
    ]);
    expect(ops).toEqual([{ object: 'po_line', action: 'update', id: 'l1', data: { amount: 15 } }]);
    expect(editBatchParentIndex(ops, 'po', 'p1')).toBe(-1);
    // Nothing changed on the lines either: nothing to send.
    expect(buildMasterDetailEditBatch('po', 'p1', null, [
      { childObject: 'po_line', relationshipField: 'po', rows: [line], original: [line] },
    ])).toEqual([]);
  });

  it('emits only the parent update when children are unchanged', () => {
    // The snapshot carries the back-reference FK, because the loader that
    // produces it reads the children BY that FK — a row it returns is a row
    // already linked to this parent. A snapshot written without it (the shape
    // this fixture used to have) is not the runtime's shape, and the row below
    // pins what the builder does with one.
    const rows = [{ id: 'l1', amount: 10 }];
    const ops = buildMasterDetailEditBatch('po', 'p1', { status: 'open' }, [
      { childObject: 'po_line', relationshipField: 'po', rows, original: [{ id: 'l1', amount: 10, po: 'p1' }] },
    ]);
    // This row's own name was false until objectui#10108: the batch also
    // carried a full-row rewrite of `l1`, because a row with an id was routed
    // to "update" whether or not anything had moved. It is now what it says.
    expect(ops).toEqual([{ object: 'po', action: 'update', id: 'p1', data: { status: 'open' } }]);
  });

  it('re-asserts the FK when the snapshot does not show the row already linked', () => {
    // The dirty diff resolves what it cannot settle towards SENDING: a snapshot
    // with no `po` key cannot establish that the row is already linked, so the
    // FK rides. Dropping it on the strength of "the loader usually includes it"
    // would be the one failure this diff must never have — a write the user
    // asked for, silently not made (objectui#10108).
    const ops = buildMasterDetailEditBatch('po', 'p1', { status: 'open' }, [
      { childObject: 'po_line', relationshipField: 'po', rows: [{ id: 'l1', amount: 10 }], original: [{ id: 'l1', amount: 10 }] },
    ]);
    expect(ops[1]).toEqual({ object: 'po_line', action: 'update', id: 'l1', data: { po: 'p1' } });
  });

  it('folds a caller-computed rollup into op 0 so it commits in the same batch (#2679)', () => {
    // Acceptance criterion: the rollup total is no longer a separate trailing
    // parent update — the caller sums the lines and passes it as a parent field,
    // and it rides in op 0 (the parent update) inside the same transaction.
    const rows = [{ id: 'l1', amount: 15 }, { amount: 30 }];
    const total = sumRows(rows, 'amount');
    const ops = buildMasterDetailEditBatch('po', 'p1', { total_amount: total }, [
      { childObject: 'po_line', relationshipField: 'po', rows, original: [{ id: 'l1', amount: 10 }] },
    ]);
    expect(ops[0]).toEqual({ object: 'po', action: 'update', id: 'p1', data: { total_amount: 45 } });
    // No separate parent update anywhere else in the batch.
    expect(ops.filter((o) => o.object === 'po')).toHaveLength(1);
  });
});

describe('masterDetailTx — pure helpers', () => {
  it('idOf reads id / _id / recordId', () => {
    expect(idOf({ id: 'a' })).toBe('a');
    expect(idOf({ _id: 'b' })).toBe('b');
    expect(idOf({ recordId: 'c' })).toBe('c');
    expect(idOf({})).toBeUndefined();
    expect(idOf(null)).toBeUndefined();
  });

  it('the line total sums a numeric column, ignoring blanks/NaN', () => {
    expect(sumRows([{ amount: 10 }, { amount: 20.5 }, { amount: null }, { amount: 'x' }], 'amount')).toBe(30.5);
    expect(sumRows([], 'amount')).toBe(0);
  });

  // A field with two decimals refuses a total that carries what binary addition
  // left behind, and the whole save with it (objectstack#45063).
  it.each([
    ['the three amounts of the card', [71.05, 720, 1451851.84], 1452642.89],
    ['0.1 and 0.2', [0.1, 0.2], 0.3],
    ['a negative amount', [0.3, -0.1], 0.2],
    ['amounts of different scales', [4.35, 2.125, 0.1], 6.575],
    ['an amount in exponent form', [1e-7, 0.7, 0.1], 0.8000001],
    ['amounts given as text', ['71.05', '720', '1451851.84'], 1452642.89],
  ])('the line total adds %s exactly', (_name, amounts, total) => {
    expect(sumRows(amounts.map((amount) => ({ amount })), 'amount')).toBe(total);
  });

  it('the line total keeps the decimals an amount has: it does not round them away', () => {
    expect(sumRows([{ amount: 1.005 }, { amount: 2 }], 'amount')).toBe(3.005);
  });

  it('the line total skips a seeded line nobody edited, as the save does', () => {
    // Two seeded `initialRows` lines still on a non-zero default amount and one
    // edited line: only the edited line is saved, so only it counts.
    const rows = [
      { amount: 10, [UNTOUCHED_NEW_ROW]: true },
      { amount: 10, [UNTOUCHED_NEW_ROW]: true },
      { amount: 25 },
    ];
    expect(sumRows(rows, 'amount')).toBe(25);
    const ops = buildMasterDetailBatch('po', { total_amount: sumRows(rows, 'amount') }, [
      { childObject: 'po_line', relationshipField: 'po', rows },
    ]);
    expect(ops.filter((o) => o.object === 'po_line').map((o) => o.data?.amount)).toEqual([25]);
    expect(ops[0]?.data?.total_amount).toBe(25);
  });

  it('diffRows classifies create / update / delete', () => {
    const original = [{ id: 'l1', amount: 10 }, { id: 'l2', amount: 20 }];
    const current = [{ id: 'l1', amount: 15 }, { amount: 30 }]; // l2 removed, one new
    const d = diffRows(original, current);
    expect(d.toUpdate).toEqual([{ id: 'l1', amount: 15 }]);
    expect(d.toCreate).toEqual([{ amount: 30 }]);
    expect(d.toDelete).toEqual(['l2']);
  });
});

// A line-item child schema mirroring the real fixture pattern: `amount` is a
// STORED currency column carrying an `expression` for live client recompute
// (persisted as-is, MUST survive sanitize), while `line_total` (summary) and
// `note_calc` (formula) are true computed types the server rejects on write.
const LINE_SCHEMA = {
  fields: {
    product: { type: 'text' },
    quantity: { type: 'number' },
    unit_price: { type: 'currency' },
    amount: { type: 'currency', expression: { dialect: 'cel', source: 'record.quantity * record.unit_price' } },
    line_total: { type: 'summary' },
    note_calc: { type: 'formula' },
    invoice: { type: 'master_detail' },
  },
};

describe('child payload sanitize (childSchema supplied)', () => {
  const dirtyRow = (over: Record<string, any> = {}) => ({
    product: 'Widget', quantity: 2, unit_price: 10, amount: 20,
    line_total: 20, note_calc: 'x', ...over,
  });

  it('buildMasterDetailBatch strips computed/server-managed child fields, keeps stored amount + FK', () => {
    const ops = buildMasterDetailBatch('invoice', { name: 'INV-1' }, [{
      childObject: 'inv_line', relationshipField: 'invoice',
      rows: [dirtyRow({ id: 'client-only' })],
      childSchema: LINE_SCHEMA,
    }]);
    // formula/summary + client-only id dropped; stored amount kept; FK is $ref.
    expect(ops[1].data).toEqual({
      product: 'Widget', quantity: 2, unit_price: 10, amount: 20, invoice: { $ref: 0 },
    });
  });

  it('buildMasterDetailEditBatch: update carries routing id but a sanitized data payload', () => {
    const ops = buildMasterDetailEditBatch('invoice', 'inv1', { name: 'INV-1' }, [{
      childObject: 'inv_line', relationshipField: 'invoice',
      rows: [dirtyRow({ id: 'l1', amount: 25 }), dirtyRow({ product: 'New', amount: 5 })],
      original: [{ id: 'l1', product: 'Widget', quantity: 1, unit_price: 10, amount: 10 }],
      childSchema: LINE_SCHEMA,
    }]);
    // op[0] is the PARENT update — scope to the child object for the line ops.
    const upd = ops.find((o) => o.object === 'inv_line' && o.action === 'update');
    // Routed by id; data carries the FK and the CHANGED stored columns, NOT
    // id/line_total/note_calc. `product` and `unit_price` left the payload with
    // objectui#10108: they match the snapshot, and an update operation that
    // carries an unchanged column is what made a permitted save 403 (the
    // platform reads an echoed system-managed column as an ownership transfer).
    expect(upd).toEqual({
      object: 'inv_line', action: 'update', id: 'l1',
      data: { quantity: 2, amount: 25, invoice: 'inv1' },
    });
    // The sanitize half of this row's claim, kept able to fail: the computed
    // columns DIFFER from the snapshot (it has neither), so only the sanitizer
    // can be keeping them out — the dirty diff would let both through.
    expect(upd!.data).not.toHaveProperty('line_total');
    expect(upd!.data).not.toHaveProperty('note_calc');
    const cre = ops.find((o) => o.object === 'inv_line' && o.action === 'create');
    expect(cre!.data).toEqual({ product: 'New', quantity: 2, unit_price: 10, amount: 5, invoice: 'inv1' });
    expect(cre!.data).not.toHaveProperty('note_calc');
  });

  it('leaves rows untouched when no childSchema is supplied (backward compatible)', () => {
    const ops = buildMasterDetailBatch('invoice', { name: 'INV-1' }, [{
      childObject: 'inv_line', relationshipField: 'invoice',
      rows: [dirtyRow()],
    }]);
    // No schema → the computed columns pass through unchanged (prior behavior).
    expect(ops[1].data).toMatchObject({ line_total: 20, note_calc: 'x' });
  });
});

describe('a line leaves out the fields this person may not write (objectstack#44719)', () => {
  /** `editable: false` fields answer both questions; any other follows the object grant of the question. */
  const person = (denied: string[], grant = { create: true, write: true }) => ({
    isLoaded: true,
    checkField: (_object: string, field: string, action: 'read' | 'write' | 'create') =>
      action === 'read' || (!denied.includes(field) && grant[action]),
  });
  const line = (over: Record<string, unknown>) => ({
    childObject: 'order_line',
    relationshipField: 'order',
    childSchema: {
      fields: {
        order: { type: 'master_detail' },
        item: { type: 'text' },
        discount: { type: 'number' },
        grade: { type: 'text' },
      },
    },
    rows: [{ item: 'A', discount: null, grade: 'std' }],
    original: [],
    perms: person(['discount', 'grade']),
    ...over,
  });

  it('a new line names neither the empty cell nor the default, on a create and on an edit', () => {
    expect(buildMasterDetailBatch('order', {}, [line({})])[1].data).toEqual({ item: 'A', order: { $ref: 0 } });
    expect(buildMasterDetailEditBatch('order', 'o1', null, [line({})])[0].data).toEqual({ item: 'A', order: 'o1' });
  });

  it('without a child schema too', () => {
    expect(buildMasterDetailEditBatch('order', 'o1', null, [line({ childSchema: null })])[0].data).toEqual({ item: 'A', order: 'o1' });
  });

  it('keeps the parent link of a new line whose link field the person may not write', () => {
    const detail = line({ perms: person(['order']) });
    expect(buildMasterDetailBatch('order', {}, [detail])[1].data).toMatchObject({ order: { $ref: 0 } });
    expect(buildMasterDetailEditBatch('order', 'o1', null, [detail])[0].data).toMatchObject({ order: 'o1' });
  });

  it('a stored line sends its change without the field, and nothing when only that field moved', () => {
    const original = [
      { id: 'l1', order: 'o1', item: 'A', discount: 1 },
      { id: 'l2', order: 'o1', item: 'B', discount: 1 },
    ];
    const rows = [{ ...original[0], item: 'A2', discount: 2 }, { ...original[1], discount: 2 }];
    expect(buildMasterDetailEditBatch('order', 'o1', null, [line({ rows, original })])).toEqual([
      { object: 'order_line', action: 'update', id: 'l1', data: { item: 'A2' } },
    ]);
  });

  it('asks the create question of a new line and the edit question of a stored one', () => {
    const original = [{ id: 'l1', order: 'o1', item: 'A' }];
    const rows = [{ ...original[0], item: 'A2' }, { item: 'New' }];
    const ops = (grant: { create: boolean; write: boolean }) =>
      buildMasterDetailEditBatch('order', 'o1', null, [line({ rows, original, perms: person([], grant) })]);
    expect(ops({ create: true, write: false })).toEqual([
      { object: 'order_line', action: 'create', data: { item: 'New', order: 'o1' } },
    ]);
    expect(ops({ create: false, write: true })).toEqual([
      { object: 'order_line', action: 'create', data: { order: 'o1' } },
      { object: 'order_line', action: 'update', id: 'l1', data: { item: 'A2' } },
    ]);
  });

  it('CONTROL: with nobody to ask, every column is sent as before', () => {
    const whole = { item: 'A', discount: null, grade: 'std', order: 'o1' };
    for (const perms of [undefined, null, { ...person(['discount']), isLoaded: false }]) {
      expect(buildMasterDetailEditBatch('order', 'o1', null, [line({ perms })])[0].data).toEqual(whole);
    }
  });
});
