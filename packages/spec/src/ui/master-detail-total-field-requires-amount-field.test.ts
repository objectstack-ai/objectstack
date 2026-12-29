// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A master-detail entry that saves a parent total names the child column it
 * sums (#41466: maintainer choice B under ruling 7720512413, only a total the
 * metadata states is summed). `totalField` (the PARENT field the sum is saved
 * to) without `amountField` (the CHILD column summed) is refused at parse on
 * both entries — `record:line_items` and an `object-master-detail-form` detail
 * entry — where both renderers used to sum the child column named `amount`.
 *
 * Both rules are the closed list's `dependentRequired`
 * (`shared/refinement-projection.ts`), so `build-schemas.ts` publishes them as
 * JSON Schema `dependentRequired` and the dropped-refinements ledger does not
 * grow; that build gate, not this file, holds the projection.
 *
 * On the assertion set: a schema refusal raises a `ZodError` whose issues carry
 * `code` and `path` but no ADR-0112 `status` — no HTTP door parses this props
 * bag (the page write door parses `properties` as an open bag). So each refusal
 * is pinned by the issue `code`, the `path` naming the key, and the key the
 * prescription names.
 *
 * The ADR-0087 conversion `master-detail-amount-field-defaulted` writes the
 * column the renderer summed where it can prove it; its fixture pair runs in
 * `conversions.test.ts`, and the paths the fixture does not reach are pinned
 * here: a stored page row converted alone, and idempotence.
 */

import { describe, expect, it } from 'vitest';
import type { z } from 'zod';

import { ALL_CONVERSIONS } from '../conversions/registry';
import { applyConversionsToStoredItem } from '../conversions/stored';
import type { ConversionApplication, ConversionNotice, ConversionTodoDetail } from '../conversions/types';
import { ComponentPropsMap, ObjectMasterDetailFormPropsSchema, RecordLineItemsProps } from './component.zod';

const CONVERSION_ID = 'master-detail-amount-field-defaulted';

const LINE_ITEMS = {
  childObject: 'crm_invoice_line',
  relationshipField: 'invoice',
  columns: [{ name: 'quantity' }],
} as const;

function refusal(result: { success: boolean; error?: z.ZodError }) {
  expect(result.success).toBe(false);
  return result.error!.issues;
}

describe('totalField requires amountField — record:line_items', () => {
  it('refuses `totalField` alone, at `totalField`, with a prescription naming `amountField`', () => {
    const issues = refusal(RecordLineItemsProps.safeParse({ ...LINE_ITEMS, totalField: 'total' }));
    expect(issues).toHaveLength(1);
    expect(issues[0]!.code).toBe('custom');
    expect(issues[0]!.path).toEqual(['totalField']);
    expect(issues[0]!.message).toContain('Add `amountField`');
  });

  it('the row the props lint dispatches on is the same schema, so it refuses it too', () => {
    expect(ComponentPropsMap['record:line_items']).toBe(RecordLineItemsProps);
  });

  it('[#41948] refuses an empty `amountField` beside `totalField`, at `amountField` — presence alone is not a column', () => {
    const issues = refusal(RecordLineItemsProps.safeParse({ ...LINE_ITEMS, amountField: '', totalField: 'total' }));
    expect(issues.map((i) => [i.code, i.path])).toEqual([['too_small', ['amountField']]]);
    expect(issues[0]!.message).toContain('`amountField` is empty');
  });

  it('CONTROL: both keys, `amountField` alone and neither all parse', () => {
    expect(RecordLineItemsProps.safeParse({ ...LINE_ITEMS, amountField: 'amount', totalField: 'total' }).success).toBe(true);
    expect(RecordLineItemsProps.safeParse({ ...LINE_ITEMS, amountField: 'amount' }).success).toBe(true);
    expect(RecordLineItemsProps.safeParse(LINE_ITEMS).success).toBe(true);
  });
});

describe('totalField requires amountField — object-master-detail-form detail entry', () => {
  const parse = (entry: Record<string, unknown>) =>
    ObjectMasterDetailFormPropsSchema.safeParse({ objectName: 'crm_invoice', details: [entry] });

  it('refuses `totalField` alone, at the entry\'s `totalField`, with a prescription naming `amountField` and `inlineAmountField`', () => {
    const issues = refusal(parse({ childObject: 'crm_invoice_line', totalField: 'total' }));
    expect(issues).toHaveLength(1);
    expect(issues[0]!.code).toBe('custom');
    expect(issues[0]!.path).toEqual(['details', 0, 'totalField']);
    expect(issues[0]!.message).toContain('Add `amountField`');
    // The child's relationship declaration does not stand in for the entry's key.
    expect(issues[0]!.message).toContain('`inlineAmountField`');
  });

  it('[#41948] refuses an empty `amountField` beside `totalField`, at the entry\'s `amountField`', () => {
    const issues = refusal(parse({ childObject: 'crm_invoice_line', amountField: '', totalField: 'total' }));
    expect(issues.map((i) => [i.code, i.path])).toEqual([['too_small', ['details', 0, 'amountField']]]);
    expect(issues[0]!.message).toContain('`amountField` is empty');
  });

  it('CONTROL: both keys, `amountField` alone and neither all parse', () => {
    expect(parse({ childObject: 'crm_invoice_line', amountField: 'amount', totalField: 'total' }).success).toBe(true);
    expect(parse({ childObject: 'crm_invoice_line', amountField: 'amount' }).success).toBe(true);
    expect(parse({ childObject: 'crm_invoice_line' }).success).toBe(true);
  });
});

describe('totalField requires amountField — the D2 conversion, past its fixture', () => {
  const conversion = () => ALL_CONVERSIONS.find((c) => c.id === CONVERSION_ID)!;

  function run(stack: Record<string, unknown>) {
    const notices: ConversionApplication[] = [];
    const todos: ConversionTodoDetail[] = [];
    const out = conversion().apply(structuredClone(stack), (n) => notices.push(n), { reportTodo: (t) => todos.push(t) });
    return { out, notices, todos };
  }

  const page = (components: unknown[]) => ({ name: 'inv_desk', regions: [{ name: 'main', components }] });

  it('is registered under major 19, retired from the load path and stamped', () => {
    const entry = conversion();
    expect(entry.toMajor).toBe(19);
    expect(entry.retiredFromLoadPath).toBe(true);
    expect(entry.retiredAfter).toBe('19.0.0');
  });

  it('a STORED page row converts a `record:line_items` alone, and the result parses', () => {
    const notices: ConversionNotice[] = [];
    const row = page([{ type: 'record:line_items', properties: { ...LINE_ITEMS, totalField: 'total' } }]);
    const out = applyConversionsToStoredItem('page', row, { onNotice: (n) => notices.push(n) }) as ReturnType<typeof page>;
    const properties = (out.regions[0]!.components[0] as { properties: Record<string, unknown> }).properties;
    expect(properties).toEqual({ ...LINE_ITEMS, totalField: 'total', amountField: 'amount' });
    expect(RecordLineItemsProps.safeParse(properties).success).toBe(true);
    expect(notices.filter((n) => n.conversionId === CONVERSION_ID).map((n) => n.path)).toEqual([
      'pages[0].regions[0].components[0].properties.amountField',
    ]);
  });

  it('a detail entry kept as authored (FK + every column typed) converts without the child object', () => {
    const entry = { childObject: 'crm_invoice_line', relationshipField: 'invoice', columns: [{ name: 'qty', type: 'number' }], totalField: 'total' };
    const { out, notices, todos } = run({ pages: [page([{ type: 'object-master-detail-form', properties: { objectName: 'crm_invoice', details: [entry] } }])] });
    expect(JSON.stringify(out)).toContain('"amountField":"amount"');
    expect(notices).toHaveLength(1);
    expect(todos).toEqual([]);
  });

  it('a derived detail entry whose child object the stack does not carry is NOT converted: a TODO, no notice', () => {
    const stack = { pages: [page([{ type: 'object-master-detail-form', properties: { objectName: 'crm_invoice', details: [{ childObject: 'crm_invoice_line', totalField: 'total' }] } }])] };
    const { out, notices, todos } = run(stack);
    expect(out).toEqual(stack);
    expect(notices).toEqual([]);
    expect(todos).toHaveLength(1);
    expect(todos[0]!.path).toBe('pages[0].regions[0].components[0].properties.details[0].totalField');
    expect(todos[0]!.reason).toContain('Set `amountField`');
  });

  it('writes the `inlineAmountField` the resolved FK declares, never `amount`, where the stack carries the child', () => {
    const objects = [{ name: 'crm_invoice_line', fields: { invoice: { type: 'master_detail', reference: 'crm_invoice', inlineAmountField: 'line_total' } } }];
    const { out } = run({ objects, pages: [page([{ type: 'object-master-detail-form', properties: { objectName: 'crm_invoice', details: [{ childObject: 'crm_invoice_line', totalField: 'total' }] } }])] });
    expect(JSON.stringify(out)).toContain('"amountField":"line_total"');
  });

  it('[#41948] at rest, the `amount` fallback is written only where the child declares an `amount` field; over sources, as before', () => {
    const fk = { type: 'master_detail', reference: 'crm_invoice' };
    const stackOf = (fields: Record<string, unknown>) => ({
      objects: [{ name: 'crm_invoice_line', fields: { invoice: fk, ...fields } }],
      pages: [page([{ type: 'object-master-detail-form', properties: { objectName: 'crm_invoice', details: [{ childObject: 'crm_invoice_line', totalField: 'total' }] } }])],
    });
    const at = (stack: Record<string, unknown>, atRest: boolean) => {
      const notices: ConversionApplication[] = [];
      const todos: ConversionTodoDetail[] = [];
      const out = conversion().apply(structuredClone(stack), (n) => notices.push(n), { atRest, reportTodo: (t) => todos.push(t) });
      return { out, notices, todos };
    };
    const noAmount = stackOf({ line_total: { type: 'currency' } });
    const rest = at(noAmount, true);
    expect(rest.out).toEqual(noAmount);
    expect(rest.notices).toEqual([]);
    expect(rest.todos.map((t) => t.path)).toEqual(['pages[0].regions[0].components[0].properties.details[0].totalField']);
    expect(JSON.stringify(at(stackOf({ amount: { type: 'currency' } }), true).out)).toContain('"amountField":"amount"');
    // Over sources (`os migrate meta`, no `atRest`) the child is the authored one, so its FK is read as written.
    const sources = at(noAmount, false);
    expect(sources.todos).toEqual([]);
    expect(JSON.stringify(sources.out)).toContain('"amountField":"amount"');
  });

  describe('[#41948] an extension of the child in the stack can move the summed column', () => {
    const objects = [{ name: 'crm_invoice_line', fields: { invoice: { type: 'lookup', reference: 'crm_invoice' }, amount: { type: 'currency' } } }];
    const form = (entry: Record<string, unknown>) =>
      [page([{ type: 'object-master-detail-form', properties: { objectName: 'crm_invoice', details: [entry] } }])];

    it('an extension that replaces the relationship field (its `inlineAmountField`): a TODO, no notice, `amount` not written', () => {
      const objectExtensions = [{ extend: 'crm_invoice_line', fields: { invoice: { type: 'lookup', reference: 'crm_invoice', inlineAmountField: 'line_total' } } }];
      const stack = { objects, objectExtensions, pages: form({ childObject: 'crm_invoice_line', totalField: 'total' }) };
      const { out, notices, todos } = run(stack);
      expect(out).toEqual(stack);
      expect(notices).toEqual([]);
      expect(todos.map((t) => t.path)).toEqual(['pages[0].regions[0].components[0].properties.details[0].totalField']);
      expect(todos[0]!.reason).toContain('an extension of the child');
    });

    it('an extension that adds a field referencing the parent, where the FK is derived: a TODO', () => {
      const objectExtensions = [{ extend: 'crm_invoice_line', fields: { invoice_md: { type: 'master_detail', reference: 'crm_invoice', inlineAmountField: 'line_total' } } }];
      const { notices, todos } = run({ objects, objectExtensions, pages: form({ childObject: 'crm_invoice_line', totalField: 'total' }) });
      expect(notices).toEqual([]);
      expect(todos).toHaveLength(1);
    });

    it('CONTROL: an extension of another object, or one touching neither the authored FK nor the parent, still converts', () => {
      const objectExtensions = [
        { extend: 'crm_invoice', fields: { invoice: { type: 'text' } } },
        { extend: 'crm_invoice_line', fields: { note: { type: 'text' } }, fieldPatches: { invoice: { label: 'Invoice' } } },
        // Adds a field referencing the parent, but the entry names its FK: the derivation is not run.
        { extend: 'crm_invoice_line', fields: { invoice_md: { type: 'master_detail', reference: 'crm_invoice' } } },
      ];
      const { out, notices, todos } = run({ objects, objectExtensions, pages: form({ childObject: 'crm_invoice_line', relationshipField: 'invoice', totalField: 'total' }) });
      expect(todos).toEqual([]);
      expect(notices).toHaveLength(1);
      expect(JSON.stringify(out)).toContain('"amountField":"amount"');
    });
  });

  it('[#41948] an empty `amountField` on an entry that saves no parent total is deleted where it reads as absent, and the result parses', () => {
    // The child's FK declares no `inlineAmountField`: the detail entry's `''` blocked nothing.
    const objects = [{ name: 'crm_invoice_line', fields: { invoice: { type: 'lookup', reference: 'crm_invoice' } } }];
    const lineItems = { ...LINE_ITEMS, amountField: '' };
    const { out, notices, todos } = run({ objects, pages: [page([
      { type: 'record:line_items', properties: lineItems },
      { type: 'object-master-detail-form', properties: { objectName: 'crm_invoice', details: [{ childObject: 'crm_invoice_line', amountField: '' }] } },
    ])] });
    const [items, form] = (out as { pages: Array<ReturnType<typeof page>> }).pages[0]!.regions[0]!.components as Array<{ properties: Record<string, unknown> }>;
    expect(items!.properties).toEqual(LINE_ITEMS);
    expect(form!.properties.details).toEqual([{ childObject: 'crm_invoice_line' }]);
    expect(RecordLineItemsProps.safeParse(items!.properties).success).toBe(true);
    expect(ObjectMasterDetailFormPropsSchema.safeParse(form!.properties).success).toBe(true);
    expect(notices.map((n) => n.path)).toEqual([
      'pages[0].regions[0].components[0].properties.amountField',
      'pages[0].regions[0].components[1].properties.details[0].amountField',
    ]);
    expect(todos).toEqual([]);
  });

  it('[#41948] an empty `amountField` beside `totalField` on `record:line_items` is converted as a missing one', () => {
    const { out } = run({ pages: [page([{ type: 'record:line_items', properties: { ...LINE_ITEMS, amountField: '', totalField: 'total' } }])] });
    expect(JSON.stringify(out)).toContain('"amountField":"amount"');
  });

  describe('[#41948] a detail entry\'s empty `amountField` where the child declares `inlineAmountField`', () => {
    // `MasterDetailForm` resolves `d.amountField ?? derived.amountField`: `''` is
    // kept, so the declared `line_total` was never read, and the save summed
    // `d.amountField || 'amount'`.
    const objects = [{ name: 'crm_invoice_line', fields: { invoice: { type: 'master_detail', reference: 'crm_invoice', inlineAmountField: 'line_total' } } }];
    const form = (entry: Record<string, unknown>) =>
      [page([{ type: 'object-master-detail-form', properties: { objectName: 'crm_invoice', details: [entry] } }])];
    const at = 'pages[0].regions[0].components[0].properties.details[0]';

    it('beside `totalField`: writes `amount`, the column the save summed, never the declared `inlineAmountField`', () => {
      const { out, notices, todos } = run({ objects, pages: form({ childObject: 'crm_invoice_line', amountField: '', totalField: 'total' }) });
      const details = (out as { pages: Array<ReturnType<typeof page>> }).pages[0]!.regions[0]!.components[0] as { properties: { details: unknown[] } };
      expect(details.properties.details).toEqual([{ childObject: 'crm_invoice_line', amountField: 'amount', totalField: 'total' }]);
      expect(notices.map((n) => [n.path, n.to])).toEqual([[`${at}.amountField`, '"amount"']]);
      expect(todos).toEqual([]);
    });

    it('beside `totalField`, with no child object in the stack: still `amount` — the empty string decided the column', () => {
      const { out, todos } = run({ pages: form({ childObject: 'crm_invoice_line', amountField: '', totalField: 'total' }) });
      expect(JSON.stringify(out)).toContain('"amountField":"amount"');
      expect(todos).toEqual([]);
    });

    it('alone: NOT deleted (that would start a running total on `line_total`): a TODO at `amountField`, no notice', () => {
      const stack = { objects, pages: form({ childObject: 'crm_invoice_line', amountField: '' }) };
      const { out, notices, todos } = run(stack);
      expect(out).toEqual(stack);
      expect(notices).toEqual([]);
      expect(todos.map((t) => t.path)).toEqual([`${at}.amountField`]);
      expect(todos[0]!.reason).toContain('Delete `amountField`');
    });

    it('alone, with no child object in the stack, or an extension touching its FK: not proven, a TODO', () => {
      const bare = run({ pages: form({ childObject: 'crm_invoice_line', amountField: '' }) });
      expect(bare.notices).toEqual([]);
      expect(bare.todos).toHaveLength(1);
      const plain = [{ name: 'crm_invoice_line', fields: { invoice: { type: 'lookup', reference: 'crm_invoice' } } }];
      const objectExtensions = [{ extend: 'crm_invoice_line', fields: { invoice: { type: 'lookup', reference: 'crm_invoice', inlineAmountField: 'line_total' } } }];
      const extended = run({ objects: plain, objectExtensions, pages: form({ childObject: 'crm_invoice_line', amountField: '' }) });
      expect(extended.notices).toEqual([]);
      expect(extended.todos).toHaveLength(1);
    });

    it('alone, on an entry kept as authored (FK + every column typed): deleted — no `amountField` is taken from the child there', () => {
      const entry = { childObject: 'crm_invoice_line', relationshipField: 'invoice', columns: [{ name: 'qty', type: 'number' }] };
      const { out, notices, todos } = run({ objects, pages: form({ ...entry, amountField: '' }) });
      const details = (out as { pages: Array<ReturnType<typeof page>> }).pages[0]!.regions[0]!.components[0] as { properties: { details: unknown[] } };
      expect(details.properties.details).toEqual([entry]);
      expect(notices.map((n) => n.path)).toEqual([`${at}.amountField`]);
      expect(todos).toEqual([]);
    });

    it('beside `totalField`, on an entry kept as authored: `amount`, as for a missing one', () => {
      const entry = { childObject: 'crm_invoice_line', relationshipField: 'invoice', columns: [{ name: 'qty', type: 'number' }], totalField: 'total' };
      const { out } = run({ objects, pages: form({ ...entry, amountField: '' }) });
      expect(JSON.stringify(out)).toContain('"amountField":"amount"');
    });
  });

  it('is idempotent by construction: a second replay converts nothing', () => {
    const first = run({ pages: [page([{ type: 'record:line_items', properties: { ...LINE_ITEMS, totalField: 'total' } }])] });
    const second = run(first.out);
    expect(second.notices).toEqual([]);
    expect(second.out).toEqual(first.out);
  });
});
