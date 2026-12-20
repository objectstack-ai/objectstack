// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #9227 — `inlineColumns` / `relatedListColumns` strictness (both keys are
 * the parent's since 19.1: a placing group's `formColumns`, #41414, and a
 * `relatedLists` entry's `columns`, #41415).
 *
 * Both keys were `z.array(z.any())`: every column object validated — right
 * keys, wrong keys, misspelled keys, empty objects — so a mis-keyed column
 * published clean and the only place it was ever noticed was the browser, as
 * a grid with the right row COUNT and every cell blank (objectui#3951
 * measured exactly this failure in the renderer; `z.any()` kept it reachable
 * from the authoring side after the renderer was fixed).
 *
 * What is pinned here:
 *
 *   1. THE DOOR — both column lists are reached THROUGH their real carrier,
 *      not as standalone schemas: strictness does not recurse, so a closed
 *      parent proves nothing about a nested element. The grid columns are a
 *      placing field group's `formColumns` since 19.1.0 (#41414; a
 *      relationship field's `inlineColumns` before), the list columns a
 *      parent `relatedLists` entry's `columns` (#41415; a relationship
 *      field's `relatedListColumns` before).
 *   2. `formColumns`: the strict `name`-keyed element mirrors the objectui
 *      grid renderer's measured reads (GridField.tsx `GridColumn` +
 *      deriveMasterDetail.ts hydration). The retired `field` spelling is
 *      refused WITH the prescription naming `name` (the maintainer-ruled
 *      #4001 refusal shape); unknown keys get the named-surface refusal.
 *   3. `expr` stays a BARE arithmetic string — the grid's own evaluator
 *      (`evalArith`) tokenizes a string; a CEL envelope authored there would
 *      parse clean and render every computed cell '—'. The refusal is the
 *      producer-side guard for that renderer fact.
 *   4. The list columns: child field-name STRINGS only, matching every
 *      in-repo usage. A column OBJECT is refused with the derivation
 *      prescription. ⚠️ Since #18639 this is NO LONGER the same shape as the
 *      page-block sibling: `record:related_list.columns`
 *      (ui/component.zod.ts) declares the saved-view `ListColumnSchema` union,
 *      because a saved view's columns are composed onto that block verbatim.
 *      THIS key stays strings-only by ruling — objectui#9593 ruling A widened
 *      that one and fenced this one — so the divergence is DELIBERATE, and
 *      every pin below is unchanged by it.
 *   5. The showcase invoice fixture form — identity-only `{ name }` entries —
 *      parses, so the one authored in-repo usage stays green in the spelling
 *      the renderer actually reads.
 */

import { describe, it, expect } from 'vitest';

import { FieldSchema, InlineGridColumnSchema } from './field.zod';
import { ObjectFieldGroupSchema, RelatedListEntryObjectSchema } from './object.zod';

/** Reject `value` through `schema` and return its issues as a searchable string. */
function reject(
  schema: { safeParse: (v: unknown) => { success: boolean; error?: unknown } },
  value: unknown,
): string {
  const r = schema.safeParse(value);
  expect(r.success, `expected REJECTION, got a successful parse of ${JSON.stringify(value)}`).toBe(false);
  return JSON.stringify((r.error as { issues?: unknown })?.issues ?? r.error ?? []);
}

/** Parse `value` and fail loudly (with the issues) if it does not succeed. */
function accept(
  schema: { safeParse: (v: unknown) => { success: boolean; error?: unknown; data?: unknown } },
  value: unknown,
): unknown {
  const r = schema.safeParse(value);
  expect(r.success, `expected ACCEPTANCE, got ${JSON.stringify((r.error as { issues?: unknown })?.issues ?? '')}`).toBe(true);
  return r.data;
}

/** A minimal master_detail relationship field — the real carrier of both keys. */
const MD_FIELD = {
  name: 'invoice',
  label: 'Invoice',
  type: 'master_detail',
  reference: 'showcase_invoice',
} as const;

const acceptField = (patch: Record<string, unknown>): unknown =>
  accept(FieldSchema, { ...MD_FIELD, ...patch });
const rejectField = (patch: Record<string, unknown>): string =>
  reject(FieldSchema, { ...MD_FIELD, ...patch });

/**
 * [#41414] A field group placing the child — the grid column list's carrier
 * since 19.1.0 (`formColumns`, with `inlineEdit` beside it), reached through
 * `ObjectFieldGroupSchema` for the same reason the field door was: strictness
 * does not recurse.
 */
const PLACING_GROUP = { key: 'lines', label: 'Line Items', relatedList: 'showcase_invoice_line' } as const;
const acceptGroup = (patch: Record<string, unknown>): unknown =>
  accept(ObjectFieldGroupSchema, { ...PLACING_GROUP, ...patch });
const rejectGroup = (patch: Record<string, unknown>): string =>
  reject(ObjectFieldGroupSchema, { ...PLACING_GROUP, ...patch });

// ===========================================================================
// 1. formColumns — the strict name-keyed grid column (a relationship field's
//    `inlineColumns` until 19.1.0, #41414)
// ===========================================================================
describe('formColumns — strict name-keyed element', () => {
  it('accepts identity-only entries (the showcase invoice fixture form)', () => {
    const parsed = acceptGroup({
      inlineEdit: 'grid',
      formColumns: [
        { name: 'product' },
        { name: 'description' },
        { name: 'service_start' },
        { name: 'quantity' },
        { name: 'unit_price' },
        { name: 'receipt' },
        { name: 'amount' },
      ],
    }) as { formColumns: Array<{ name: string }> };
    expect(parsed.formColumns).toHaveLength(7);
    expect(parsed.formColumns[0]).toEqual({ name: 'product' });
  });

  it('accepts every measured renderer-read key on one column, round-tripping the values', () => {
    const parsed = acceptGroup({
      inlineEdit: 'grid',
      formColumns: [{
        name: 'unit_price',
        label: 'Unit Price',
        type: 'currency',
        width: 140,
        required: true,
        prefix: '$',
        step: 0.01,
        defaultHidden: false,
        // No `scale` here since #20045: it is refused on a column declaring
        // `type: 'currency'` (pinned in
        // `inline-grid-column-currency-scale-refused.test.ts`). The key stays
        // covered by the identity-only computed `amount` column below.
      }, {
        name: 'product',
        type: 'lookup',
        reference: 'showcase_product',
        displayField: 'name',
        idField: 'id',
        multiple: false,
        autofill: true,
        readonlyWhen: "parent.status == 'paid'",
      }, {
        name: 'status',
        type: 'select',
        options: [{ label: 'Draft', value: 'draft' }, { label: 'Sent', value: 'sent' }],
        requiredWhen: { dialect: 'cel', source: 'record.quantity > 100' },
      }, {
        name: 'receipt',
        type: 'file',
        accept: ['image/*', '.pdf'],
      }, {
        name: 'amount',
        computed: true,
        expr: 'quantity * unit_price',
        scale: 2,
      }],
    }) as { formColumns: Array<Record<string, unknown>> };
    expect(parsed.formColumns[0]).toMatchObject({ name: 'unit_price', type: 'currency', width: 140, prefix: '$' });
    // Bare-string CEL predicates normalize to the Expression envelope, exactly
    // as the field-level readonlyWhen does (same ExpressionInputSchema).
    expect(parsed.formColumns[1].readonlyWhen).toEqual({ dialect: 'cel', source: "parent.status == 'paid'" });
    expect(parsed.formColumns[2].requiredWhen).toMatchObject({ dialect: 'cel', source: 'record.quantity > 100' });
    // The computed column's expr survives as the BARE string the grid evaluator reads.
    expect(parsed.formColumns[4].expr).toBe('quantity * unit_price');
  });

  it('refuses the retired `field` spelling with the prescription naming `name`', () => {
    const issues = rejectGroup({
      inlineEdit: 'grid',
      formColumns: [{ field: 'amount', label: 'Amount', type: 'currency' }],
    });
    expect(issues).toContain('this inline grid column');
    expect(issues).toContain('`field`');
    expect(issues).toContain('`field` → `name`');
    // The refusal also fires because `name` is missing — the element is not
    // merely stripped-and-accepted.
    expect(issues).toContain('name');
  });

  it('refuses an unknown key with the named surface and a distance suggestion', () => {
    const issues = rejectGroup({
      inlineEdit: 'grid',
      formColumns: [{ name: 'amount', lable: 'Amount' }],
    });
    expect(issues).toContain('Unrecognized key(s) on this inline grid column');
    expect(issues).toContain('`lable` → `label`');
  });

  it('refuses a nonsense key outright (the issue repro: publish-time, not blank cells)', () => {
    const issues = rejectGroup({
      inlineEdit: 'grid',
      formColumns: [{ name: 'amount', zzz: 1 }],
    });
    expect(issues).toContain('Unrecognized key(s) on this inline grid column');
    expect(issues).toContain('`zzz`');
  });

  it('refuses a bare string where a column object belongs', () => {
    rejectGroup({ inlineEdit: 'grid', formColumns: ['amount'] });
  });

  it('refuses a `type` outside the grid renderer cell-control vocabulary', () => {
    const issues = rejectGroup({
      inlineEdit: 'grid',
      formColumns: [{ name: 'notes', type: 'textarea' }],
    });
    // The refusal lands at the column's own `type` path and names the whole
    // cell-control vocabulary (the enum echoes the options, not the input).
    expect(issues).toContain('"path":["formColumns",0,"type"]');
    expect(issues).toContain('"select"');
    expect(issues).toContain('"lookup"');
  });

  it('refuses a CEL envelope on `expr` — the grid evaluator reads a bare arithmetic string', () => {
    const issues = rejectGroup({
      inlineEdit: 'grid',
      formColumns: [{ name: 'amount', computed: true, expr: { dialect: 'cel', source: 'quantity * unit_price' } }],
    });
    expect(issues).toContain('expr');
  });

  it('refuses the field-level `expression` spelling on a column, prescribing `expr`', () => {
    const issues = rejectGroup({
      inlineEdit: 'grid',
      formColumns: [{ name: 'amount', expression: 'quantity * unit_price' }],
    });
    expect(issues).toContain('`expression` → `expr`');
  });

  it('refuses a mis-keyed select option inside `options`', () => {
    const issues = rejectGroup({
      inlineEdit: 'grid',
      formColumns: [{ name: 'status', type: 'select', options: [{ text: 'Draft', value: 'draft' }] }],
    });
    expect(issues).toContain('this inline grid column option');
    expect(issues).toContain('`text` → `label`');
  });

  /**
   * #18972 — the grid column's own `scale` carries the same platform ceiling
   * as `FieldSchema.scale`, reached by a different primitive: this is the key
   * objectui's `computeRow` hands to `Number(v.toFixed(scale))`
   * (GridField.tsx), which throws `RangeError` above 100. Asserted THROUGH the
   * door, like everything else in this file.
   */
  it('refuses a computed column whose `scale` is past the renderer ceiling', () => {
    acceptGroup({
      inlineEdit: 'grid',
      formColumns: [{ name: 'amount', computed: true, expr: 'quantity * unit_price', scale: 100 }],
    });
    const issues = rejectGroup({
      inlineEdit: 'grid',
      formColumns: [{ name: 'amount', computed: true, expr: 'quantity * unit_price', scale: 101 }],
    });
    expect(issues).toContain('too_big');
    // The refusal names the renderer fact, so an author can check it.
    expect(issues).toContain('toFixed');
    expect(issues).toContain('RangeError');
  });

  it('the element schema is exported and closed on its own', () => {
    accept(InlineGridColumnSchema, { name: 'quantity' });
    reject(InlineGridColumnSchema, { name: 'quantity', field: 'quantity' });
  });
});

// ===========================================================================
// 2. A related list's columns — child field-name strings only, on the parent
// ===========================================================================
// The relationship field's `relatedListColumns` retired in 19.1 (#41415): the
// list's columns are the parent's `relatedLists` entry `columns` (its
// tombstone is pinned in `field-related-list-columns-retirement.test.ts`).
// The strings-only rule moved with the key.
describe('relatedLists entry columns — strings only', () => {
  const rejectEntry = (columns: unknown): string => reject(RelatedListEntryObjectSchema, { list: 'showcase_invoice_line', columns });

  it('accepts the in-repo showcase spellings', () => {
    const parsed = accept(RelatedListEntryObjectSchema, {
      list: 'showcase_invoice', columns: ['name', 'status', 'total', 'issued_on'],
    }) as { columns: string[] };
    expect(parsed.columns).toEqual(['name', 'status', 'total', 'issued_on']);
    accept(RelatedListEntryObjectSchema, { list: 'showcase_task', columns: ['title', 'status', 'priority', 'assignee', 'due_date'] });
  });

  it('refuses a column OBJECT with the derivation prescription', () => {
    const issues = rejectEntry([{ name: 'amount', label: 'Amount' }]);
    expect(issues).toContain('FIELD-NAME strings');
    expect(issues).toContain("child object's field definitions");
  });

  it('refuses the object form in the retired grid spelling too — same named refusal', () => {
    expect(rejectEntry([{ field: 'amount' }])).toContain('FIELD-NAME strings');
  });

  it('refuses an empty-string column', () => {
    rejectEntry(['']);
  });

  it('the relationship field refuses the retired key, whatever its value', () => {
    // Control: the same field without the key parses, so the refusal is the key's.
    acceptField({});
    expect(rejectField({ relatedListColumns: ['name'] })).toContain('`field.relatedListColumns` was removed');
    expect(rejectField({ relatedListColumns: [] })).toContain('`field.relatedListColumns` was removed');
  });
});
