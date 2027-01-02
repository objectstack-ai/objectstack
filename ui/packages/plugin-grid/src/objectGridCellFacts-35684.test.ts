/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The cell facts `ObjectGrid` hands the select-first table
 * (objectstack#35684, objectstack#35687): the reason order, what typing does
 * per field type, and what pasted text stands for in a choice field; and
 * (objectstack#36023) which editors open under the cell, which cells refuse
 * Backspace, and which committed values the field's rules refuse.
 */
import { describe, it, expect } from 'vitest';
import { cellReadOnlyKind, inlineTyping, inlineEditorPlacement, clearRefusalText, cellValueRefusal, type CellReadOnlyInputs } from './objectGridCellFacts';
import { fieldInlineReadOnlyKind, isFieldInlineEditable } from './inline-edit-options';
import { RICH_TEXT_FIELD_TYPES, hasInCellPanelEditWidget } from '@object-ui/fields';

const OPEN: CellReadOnlyInputs = {
  fieldDef: { type: 'text' },
  object: null,
  fieldWritable: true,
  gridEditable: true,
  objectEditable: true,
  canUpdate: true,
  approvalLocked: false,
  recordUpdate: true,
};

describe('cellReadOnlyKind — the reason a cell names (objectstack#35684)', () => {
  it('names none for a cell that edits, and none while the record verdict is unknown', () => {
    expect(cellReadOnlyKind(OPEN)).toBeNull();
    expect(cellReadOnlyKind({ ...OPEN, recordUpdate: undefined })).toBeNull();
  });

  it('names each reason alone', () => {
    expect(cellReadOnlyKind({ ...OPEN, fieldDef: { type: 'text', readonly: true } })).toBe('readonly');
    expect(cellReadOnlyKind({ ...OPEN, fieldDef: { type: 'autonumber' } })).toBe('computed');
    expect(cellReadOnlyKind({ ...OPEN, fieldDef: { type: 'text', expression: 'a + b' } as never })).toBe('computed');
    expect(cellReadOnlyKind({ ...OPEN, fieldDef: { type: 'file' } })).toBe('notInline');
    expect(cellReadOnlyKind({ ...OPEN, fieldWritable: false })).toBe('noFieldPermission');
    expect(cellReadOnlyKind({ ...OPEN, canUpdate: false, objectEditable: false })).toBe('noPermission');
    expect(cellReadOnlyKind({ ...OPEN, objectEditable: false })).toBe('objectReadOnly');
    expect(cellReadOnlyKind({ ...OPEN, gridEditable: false })).toBe('viewOff');
    expect(cellReadOnlyKind({ ...OPEN, gridEditable: false, editingHeld: true })).toBe('preview');
    expect(cellReadOnlyKind({ ...OPEN, gridEditable: false, editingHeld: 'designMode' })).toBe('designMode');
    expect(cellReadOnlyKind({ ...OPEN, approvalLocked: true })).toBe('approvalLocked');
    expect(cellReadOnlyKind({ ...OPEN, recordUpdate: false })).toBe('noRecordPermission');
  });

  it("puts the field's reason first, then the grid's, then the record's", () => {
    const all: CellReadOnlyInputs = {
      fieldDef: { type: 'formula' },
      object: null,
      fieldWritable: false,
      gridEditable: false,
      objectEditable: false,
      canUpdate: false,
      approvalLocked: true,
      recordUpdate: false,
    };
    expect(cellReadOnlyKind(all)).toBe('computed');
    expect(cellReadOnlyKind({ ...all, fieldDef: { type: 'text' } })).toBe('noFieldPermission');
    expect(cellReadOnlyKind({ ...all, fieldDef: { type: 'text' }, fieldWritable: true })).toBe('noPermission');
    expect(cellReadOnlyKind({ ...OPEN, gridEditable: false, approvalLocked: true })).toBe('viewOff');
    expect(cellReadOnlyKind({ ...OPEN, approvalLocked: true, recordUpdate: false })).toBe('approvalLocked');
  });

  it('isFieldInlineEditable is the same answer, read as a yes / no', () => {
    for (const def of [null, { type: 'text' }, { type: 'text', readonly: true }, { type: 'rollup' }, { type: 'signature' }, { type: 'select' }]) {
      expect(isFieldInlineEditable(def)).toBe(fieldInlineReadOnlyKind(def) === null);
    }
  });
});

describe('inlineTyping — what a typed key does (objectstack#35687)', () => {
  it('replaces the value of a text or a figure, and opens a picker or a date over it', () => {
    for (const type of ['text', 'textarea', 'email', 'url', 'phone', 'number', 'currency', 'percent']) {
      expect(inlineTyping(type)).toBe('replace');
    }
    for (const type of ['select', 'lookup', 'user', 'date', 'datetime', 'boolean', 'multiselect']) {
      expect(inlineTyping(type)).toBe('open');
    }
    expect(inlineTyping(undefined)).toBeUndefined();
  });
});

// The sentences, keyed: what the grid's translation hands back for each rule.
// The English fallback a caller sends along is not part of the sentence asked for.
const t = (key: string, { defaultValue: _fallback, ...o }: Record<string, unknown> = {}) => `${key}|${Object.entries(o).map(([k, v]) => `${k}=${v}`).join(',')}`;

describe('the editor, Backspace and the commit rules a cell is given (objectstack#36023)', () => {
  it('pickers and the rich-content text box open under the cell; typed input, long text and an address edit in place', () => {
    for (const type of ['select', 'status', 'multiselect', 'tags', 'date', 'datetime', 'time', 'color', 'lookup', 'master_detail', 'user', 'markdown', 'html', 'richtext']) {
      expect(inlineEditorPlacement(type), type).toBe('below');
    }
    for (const type of ['text', 'number', 'currency', 'percent', 'email', 'phone', 'url', 'textarea', 'address', 'rating', 'boolean', undefined]) {
      expect(inlineEditorPlacement(type), String(type)).toBeUndefined();
    }
  });

  it('every rich-content type the display table serves edits in a panel under the cell', () => {
    // One list (`RICH_TEXT_FIELD_TYPES`, the keys `RichTextField` serves) decides
    // all three answers, so a type added to it can never draw in the cell yet
    // read as not editable in a list.
    expect(RICH_TEXT_FIELD_TYPES.length).toBeGreaterThan(0);
    for (const type of RICH_TEXT_FIELD_TYPES) {
      expect(hasInCellPanelEditWidget(type), type).toBe(true);
      expect(inlineEditorPlacement(type), type).toBe('below');
      expect(fieldInlineReadOnlyKind({ type }), type).toBeNull();
    }
  });

  it('a required field refuses Backspace in the form\'s words, or its own message; any other may be cleared', () => {
    expect(clearRefusalText({ type: 'text', required: true, label: 'Name' }, 'name', t)).toBe('validation.required|field=Name');
    expect(clearRefusalText({ type: 'text', required: true }, 'name', t)).toBe('validation.required|field=name');
    expect(clearRefusalText({ type: 'text', required: true, required_message: 'Say a name' }, 'name', t)).toBe('Say a name');
    expect(clearRefusalText({ type: 'text' }, 'name', t)).toBeNull();
    expect(clearRefusalText(undefined, 'name', t)).toBeNull();
  });

  it('a commit is judged by the record form\'s rules: required, length, range, email and URL shape', () => {
    const name = { type: 'text', label: 'Name', required: true, minLength: 2, maxLength: 4 };
    expect(cellValueRefusal(name, 'name', '', t)).toBe('validation.required|field=Name');
    expect(cellValueRefusal(name, 'name', 'A', t)).toBe('validation.minLength|field=Name,min=2');
    expect(cellValueRefusal(name, 'name', 'Alpha', t)).toBe('validation.maxLength|field=Name,max=4');
    expect(cellValueRefusal(name, 'name', 'Abe', t)).toBeNull();
    const amount = { type: 'number', label: 'Amount', min: 0, max: 100 };
    expect(cellValueRefusal(amount, 'amount', 101, t)).toBe('validation.max|field=Amount,max=100');
    expect(cellValueRefusal(amount, 'amount', -1, t)).toBe('validation.min|field=Amount,min=0');
    expect(cellValueRefusal(amount, 'amount', null, t)).toBeNull();
    expect(cellValueRefusal({ type: 'email', label: 'Mail' }, 'mail', 'nobody', t)).toBe('validation.email|field=Mail');
    expect(cellValueRefusal({ type: 'email', label: 'Mail' }, 'mail', 'a@b.co', t)).toBeNull();
    expect(cellValueRefusal({ type: 'url', label: 'Site' }, 'site', 'not a url', t)).toBe('validation.url|field=Site');
    // The server's accept set after the bare-domain rule (objectstack#40630).
    expect(cellValueRefusal({ type: 'url', label: 'Site' }, 'site', 'example.com', t)).toBeNull();
    expect(cellValueRefusal({ type: 'url', label: 'Site' }, 'site', 'ftp://x', t)).toBeNull();
    expect(cellValueRefusal({ type: 'url', label: 'Site' }, 'site', '/api/v1/storage/files/1', t)).toBeNull();
    expect(cellValueRefusal({ type: 'select', options: ['a'] }, 'pick', 'a', t)).toBeNull();
  });

  it('an amount is judged by the decimal places of the currency its row is in (objectstack#47742)', () => {
    const fixed = { type: 'currency', label: 'Amount', currency: 'USD', required: false };
    const judged = (def: Record<string, unknown>, value: unknown, row: Record<string, unknown> = {}, tenantCurrency?: string) =>
      cellValueRefusal(def, 'amount', value, t, { tenantCurrency, row });
    expect(judged(fixed, 10.999)).toBe('validation.decimalPlaces|field=Amount,places=2');
    expect(judged(fixed, 1e-7)).toBe('validation.decimalPlaces|field=Amount,places=2');
    expect(judged(fixed, 10.99)).toBeNull();
    // What the row stores is not the reader's to correct.
    expect(judged(fixed, 10.999, { amount: 10.999 })).toBeNull();
    expect(judged({ type: 'currency', label: 'Amount' }, 10.5, {}, 'JPY')).toBe('validation.wholeNumber|field=Amount');
    const perRecord = { type: 'currency', label: 'Amount', currencyConfig: { currencyMode: 'record', currencyField: 'code' } };
    expect(judged(perRecord, 1.234, { code: 'KWD' })).toBeNull();
    expect(judged(perRecord, 1.234, { code: 'USD' })).toBe('validation.decimalPlaces|field=Amount,places=2');
    expect(judged(perRecord, 1.234, { code: null }, 'USD')).toBeNull();
    // `maxDecimals` (objectstack#48129): `any` has no limit, `currency` the server's.
    const declaring = (maxDecimals: string, config: object) => ({ type: 'currency', label: 'Amount', currencyConfig: { ...config, maxDecimals } });
    for (const [code, amount, said] of [
      ['USD', 10.999, 'validation.decimalPlaces|field=Amount,places=2'],
      ['JPY', 10.5, 'validation.wholeNumber|field=Amount'],
      ['KWD', 1.2345, 'validation.decimalPlaces|field=Amount,places=3'],
    ] as const) {
      const config = { currencyMode: 'fixed', defaultCurrency: code };
      expect(judged(declaring('any', config), amount), code).toBeNull();
      expect(judged(declaring('currency', config), amount), code).toBe(said);
    }
    expect(judged(declaring('currency', { currencyMode: 'dynamic' }), 10.999)).toBeNull();
    expect(judged(declaring('currency', { currencyMode: 'dynamic' }), 10.999, {}, 'USD')).toBe('validation.decimalPlaces|field=Amount,places=2');
    // Another number type keeps its own rules.
    expect(judged({ type: 'number', label: 'Amount' }, 10.999)).toBeNull();
  });
});
