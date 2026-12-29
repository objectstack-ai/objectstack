/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #36806 — the create and edit dialogs read the hand lock: a `uiReadonly`
 * field is left off both dialogs (as `readonly` is) and never rides in the
 * payload a dialog submits, so a UI create falls back to the field's
 * `defaultValue` on the server. A `uiReadonlyWhen` field stays listed — its
 * predicate is judged per record by the form renderer.
 */
import { describe, it, expect } from 'vitest';
import { filterCreateModeFields, filterSystemFields } from '../autoLayout';
import { sanitizeFormData } from '../sanitize';
import { fromObjectSchema, type SectionFieldsContext } from '../sectionFields';
import {
  childFieldOwnsHandLock,
  childLinesOpenUnderParentHandLock,
  deriveColumns,
  hydrateColumns,
  lockColumnsByParentHandLock,
} from '../deriveMasterDetail';
import type { FormField } from '@object-ui/types';

const objectSchema = {
  fields: {
    title: { type: 'text' },
    status: { type: 'select', uiReadonly: true },
    note: { type: 'text', uiReadonlyWhen: "record.status != 'draft'" },
  },
};
const fields = [
  { name: 'title', type: 'text' },
  { name: 'status', type: 'select' },
  { name: 'note', type: 'text' },
] as FormField[];

describe('dialog hand lock (#36806)', () => {
  it('a uiReadonly field is off the create and the edit dialog; uiReadonlyWhen stays', () => {
    expect(filterCreateModeFields(fields, objectSchema).map((f) => f.name)).toEqual(['title', 'note']);
    expect(filterSystemFields(fields, objectSchema).map((f) => f.name)).toEqual(['title', 'note']);
  });

  it('a uiReadonly field never rides in the submitted payload', () => {
    const out = sanitizeFormData({ title: 'A', status: 'approved', note: 'n' }, objectSchema);
    expect(out).toEqual({ title: 'A', note: 'n' });
  });
});

/**
 * #37402 — the object level: the edit dialog's form fields and the line-item
 * grid's columns carry the EFFECTIVE hand-lock predicate, so the form renderer
 * and the line-item cell (which judge only what a field carries) fold the
 * object's whole-record `uiReadonlyWhen` without reading the object.
 */
describe('the dialog and line-item fields carry the object-level hand lock (#37402)', () => {
  const LOCK = "record.status in ['confirmed', 'done']";
  const order = {
    name: 'order',
    uiReadonlyWhen: LOCK,
    fields: {
      status: { type: 'select' },
      amount: { type: 'number' },
      notes: { type: 'text', uiReadonlyWhen: 'false' },
      parent: { type: 'master_detail', reference: 'head' },
    },
  };
  const ctx = (objectSchema: unknown) => ({
    objectSchema,
    objectName: 'order',
    mode: 'edit',
    fieldLabel: (_o: string, _f: string, fallback: string) => fallback,
  }) as unknown as SectionFieldsContext;

  it('a field that declares no hand lock carries the object predicate; one that does keeps its own', () => {
    expect((fromObjectSchema('amount', ctx(order)) as any)?.uiReadonlyWhen).toBe(LOCK);
    expect((fromObjectSchema('status', ctx(order)) as any)?.uiReadonlyWhen).toBe(LOCK);
    expect((fromObjectSchema('notes', ctx(order)) as any)?.uiReadonlyWhen).toBe('false');
    // The control: the same field of an object without the lock carries none.
    const { uiReadonlyWhen: _drop, ...plain } = order;
    expect((fromObjectSchema('amount', ctx(plain)) as any)?.uiReadonlyWhen).toBeUndefined();
  });

  it('a line-item column carries the CHILD object\'s predicate, derived or authored', () => {
    const derived = deriveColumns(order, { booleanLabel: (v: boolean) => String(v), relationshipField: 'parent' } as never);
    const byName = (cols: any[], n: string) => cols.find((c) => c.name === n);
    expect(byName(derived, 'amount')?.uiReadonlyWhen).toBe(LOCK);
    expect(byName(derived, 'notes')?.uiReadonlyWhen).toBe('false');
    const authored = hydrateColumns([{ name: 'amount', type: 'number' } as never], order, { booleanLabel: (v: boolean) => String(v) } as never);
    expect((authored[0] as any).uiReadonlyWhen).toBe(LOCK);
  });
});

/**
 * #38249 — a parent's whole-record hand lock reaches its inline lines: every
 * line column whose child field owns no hand lock is locked; a child field
 * that declares one (`uiReadonly: true` or a `uiReadonlyWhen`) keeps its own
 * verdict, the same override the object level reads. `uiReadonly: false` is
 * not such a declaration.
 */
describe("a parent's whole-record hand lock over its line columns (#38249)", () => {
  const line = {
    name: 'order_line',
    fields: {
      parent: { type: 'master_detail', reference: 'order' },
      qty: { type: 'number' },
      notes: { type: 'text', uiReadonlyWhen: 'false' },
      sku: { type: 'text', uiReadonly: false },
      tag: { type: 'text', uiReadonlyWhen: "record.qty > 5" },
    },
  };
  const label = { booleanLabel: (v: boolean) => String(v) } as never;
  const byName = (cols: any[], n: string) => cols.find((c) => c.name === n);

  it('childFieldOwnsHandLock reads the one override rule', () => {
    expect(childFieldOwnsHandLock({ uiReadonlyWhen: 'false' })).toBe(true);
    expect(childFieldOwnsHandLock({ uiReadonlyWhen: "record.qty > 5" })).toBe(true);
    expect(childFieldOwnsHandLock({ uiReadonly: true })).toBe(true);
    expect(childFieldOwnsHandLock({ uiReadonly: false })).toBe(false);
    expect(childFieldOwnsHandLock({ readonly: true, readonlyWhen: 'true' })).toBe(false);
    expect(childFieldOwnsHandLock({})).toBe(false);
    expect(childFieldOwnsHandLock(undefined)).toBe(false);
  });

  it('derived columns: a field that owns no hand lock is locked; one that owns one keeps its own verdict', () => {
    const locked = lockColumnsByParentHandLock(deriveColumns(line, { ...(label as object), relationshipField: 'parent' } as never));
    expect(byName(locked, 'qty')?.uiReadonly).toBe(true);
    expect(byName(locked, 'sku')?.uiReadonly).toBe(true);
    expect(byName(locked, 'notes')?.uiReadonly).toBeUndefined();
    expect(byName(locked, 'notes')?.uiReadonlyWhen).toBe('false');
    expect(byName(locked, 'tag')?.uiReadonly).toBeUndefined();
  });

  it('authored columns: typed and untyped alike carry the mark from the child field', () => {
    const cols = hydrateColumns(
      [{ name: 'qty', type: 'number' }, { name: 'notes', type: 'text' }, { name: 'tag' }] as never,
      line,
      label,
    );
    const locked = lockColumnsByParentHandLock(cols);
    expect(byName(locked, 'qty')?.uiReadonly).toBe(true);
    expect(byName(locked, 'notes')?.uiReadonly).toBeUndefined();
    expect(byName(locked, 'tag')?.uiReadonly).toBeUndefined();
  });

  it('a column no child schema was read for carries no mark and is locked (fails closed)', () => {
    const locked = lockColumnsByParentHandLock([{ name: 'notes', type: 'text' }] as never);
    expect((locked[0] as any).uiReadonly).toBe(true);
  });

  it('childLinesOpenUnderParentHandLock: true only when some child field owns a lock that is not static', () => {
    expect(childLinesOpenUnderParentHandLock(line)).toBe(true);
    expect(childLinesOpenUnderParentHandLock({ fields: { qty: { type: 'number' }, sku: { type: 'text', uiReadonly: false } } })).toBe(false);
    expect(childLinesOpenUnderParentHandLock({ fields: { qty: { type: 'number', uiReadonly: true } } })).toBe(false);
    expect(childLinesOpenUnderParentHandLock({ fields: { qty: { type: 'number', readonly: true, uiReadonlyWhen: 'false' } } })).toBe(false);
    expect(childLinesOpenUnderParentHandLock(undefined)).toBe(false);
  });
});
