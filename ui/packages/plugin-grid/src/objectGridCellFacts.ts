/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What `ObjectGrid` tells the select-first table about a cell
 * (objectstack#35684, objectstack#35687): why it opens no editor and what
 * typing on it does. What pasted text stands for is `./objectGridCellText`'s.
 * The table asks when the reader acts on a cell, never while it draws.
 */
import { amountRefusals, buildValidationRules, RICH_TEXT_FIELD_TYPES } from '@object-ui/fields';
import { fieldReadOnlyByHand, type FieldHandLockDef, type ObjectHandLockDef } from '@object-ui/core';
import { fieldInlineReadOnlyKind } from './inline-edit-options';

/** Why a cell opens no editor, in the order a cell names them. */
export type CellReadOnlyKind =
  | 'readonly'
  | 'computed'
  | 'notInline'
  | 'noFieldPermission'
  | 'viewOff'
  | 'preview'
  | 'designMode'
  | 'objectReadOnly'
  | 'noPermission'
  | 'closedLocked'
  | 'approvalLocked'
  | 'noRecordPermission';

/** The sentence a cell shows for a reason, in the reader's language. */
export function readOnlyReasonText(kind: CellReadOnlyKind, t: (key: string) => string): string {
  switch (kind) {
    case 'readonly': return t('grid.readOnlyReason.readonly');
    case 'computed': return t('grid.readOnlyReason.computed');
    case 'notInline': return t('grid.readOnlyReason.notInline');
    case 'noFieldPermission': return t('grid.readOnlyReason.noFieldPermission');
    case 'viewOff': return t('grid.readOnlyReason.viewOff');
    case 'preview': return t('grid.readOnlyReason.preview');
    case 'designMode': return t('grid.readOnlyReason.designMode');
    case 'objectReadOnly': return t('grid.readOnlyReason.objectReadOnly');
    case 'noPermission': return t('grid.readOnlyReason.noPermission');
    case 'closedLocked': return t('grid.readOnlyReason.closedLocked');
    case 'approvalLocked': return t('grid.readOnlyReason.approvalLocked');
    case 'noRecordPermission': return t('grid.readOnlyReason.noRecordPermission');
  }
}

/** The grid-wide and row answers a cell's reason is read from. */
export interface CellReadOnlyInputs {
  /** The object's field definition for the column, when it has one. */
  fieldDef: ({ type?: unknown } & FieldHandLockDef) | null | undefined;
  /**
   * The row the cell belongs to: the conditional locks (`readonlyWhen`, and the
   * hand lock `uiReadonlyWhen`) are judged over it. Absent, only the static
   * half is read.
   */
  row?: Record<string, unknown> | null;
  /**
   * The object definition the row belongs to: its `uiReadonlyWhen` is the hand
   * lock of every field that declares none of its own. `null` while unknown.
   */
  object: ObjectHandLockDef | null | undefined;
  /** The host's predicate scope (`current_user` and friends), as the edit dialog binds it. */
  scope?: Record<string, unknown>;
  /** May this reader write the field (`resolveFieldAffordance('listInlineEdit', …)`)? */
  fieldWritable: boolean;
  /** The authored `editable` the grid was handed (the list page folds `userActions.editInline` into it). */
  gridEditable: boolean;
  /** The host turned editing off, for a preview or in the app's Design mode; the view allows it (`ObjectGrid`'s `editingHeld`). */
  editingHeld?: boolean | 'designMode';
  /** The object's own answer: lifecycle bucket, `userActions.edit` and the API operation set. */
  objectEditable: boolean;
  /** The reader's `update` grant on the object. */
  canUpdate: boolean;
  /**
   * The record is closed (ADR-0162): its own declared closed state, or its
   * master's for a master-detail line. Said before an approval's hold: a
   * record both closed and held reads as closed.
   */
  closedLocked?: boolean;
  /** The record is held by an approval that locks it. */
  approvalLocked: boolean;
  /** The server's record-grained `update` verdict for this row; `undefined` while unknown. */
  recordUpdate: boolean | undefined;
}

/**
 * Why this cell opens no editor, or `null` when it opens one. A field's own
 * reason comes first (it holds on every row and in every view), then the
 * grid's, then the record's.
 */
export function cellReadOnlyKind(inputs: CellReadOnlyInputs): CellReadOnlyKind | null {
  const fieldKind = fieldInlineReadOnlyKind(inputs.fieldDef);
  if (fieldKind) return fieldKind;
  // The conditional half of the one hand-lock verdict, over this row.
  if (inputs.row != null && fieldReadOnlyByHand(inputs.fieldDef, inputs.row, { object: inputs.object, scope: inputs.scope })) return 'readonly';
  if (!inputs.fieldWritable) return 'noFieldPermission';
  if (!inputs.canUpdate) return 'noPermission';
  if (!inputs.objectEditable) return 'objectReadOnly';
  if (!inputs.gridEditable) {
    if (inputs.editingHeld === 'designMode') return 'designMode';
    return inputs.editingHeld ? 'preview' : 'viewOff';
  }
  if (inputs.closedLocked) return 'closedLocked';
  if (inputs.approvalLocked) return 'approvalLocked';
  if (inputs.recordUpdate === false) return 'noRecordPermission';
  return null;
}

/**
 * Whether a reason holds for the column on every record: a paste then names
 * the column once. `readonly` is also what a rule over one record's values
 * answers, so there the field's own declaration decides.
 */
export function readOnlyOnEveryRecord(kind: CellReadOnlyKind | null, fieldDef: CellReadOnlyInputs['fieldDef']): boolean {
  return kind === 'noFieldPermission' || (kind !== null && kind === fieldInlineReadOnlyKind(fieldDef));
}

/** Field types a typed key writes into: the text replaces the value. */
const TYPED_FIELD_TYPES: ReadonlySet<string> = new Set([
  'text', 'textarea', 'email', 'url', 'phone', 'number', 'currency', 'percent',
]);

/** What typing on a cell of this field type does; `undefined` leaves it to the table. */
export function inlineTyping(fieldType: unknown): 'replace' | 'open' | undefined {
  if (typeof fieldType !== 'string') return undefined;
  return TYPED_FIELD_TYPES.has(fieldType) ? 'replace' : 'open';
}

/**
 * Field types whose cell editor is a panel opened under the cell, which keeps
 * showing its value (objectstack#36023): a list to pick from, a calendar, a
 * clock, a palette, and the text box of a rich-content field (markdown, HTML,
 * rich text), whose Enter is a new line. Typed input, long text and an
 * address edit in place.
 */
const PANEL_EDITOR_FIELD_TYPES: ReadonlySet<string> = new Set([
  'select', 'status', 'radio', 'multiselect', 'checkboxes', 'tags',
  'date', 'datetime', 'time', 'color',
  'lookup', 'master_detail', 'user', 'owner',
  ...RICH_TEXT_FIELD_TYPES,
]);

/** Where the cell editor of this field type draws; `undefined` leaves it to the table. */
export function inlineEditorPlacement(fieldType: unknown): 'below' | undefined {
  return typeof fieldType === 'string' && PANEL_EDITOR_FIELD_TYPES.has(fieldType) ? 'below' : undefined;
}

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** A value the cell holds nothing in: what Backspace writes and `required` refuses. */
export function isEmptyCellValue(value: unknown): boolean {
  return value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0);
}

/** What a field's name reads as in a sentence about it. */
function fieldLabelOf(fieldDef: { label?: unknown; name?: unknown }, columnKey: string): string {
  return typeof fieldDef.label === 'string' && fieldDef.label !== '' ? fieldDef.label : columnKey;
}

/**
 * Why Backspace leaves this cell as it is: a required field is never cleared
 * (objectstack#36023). `null` when the cell may be cleared.
 */
export function clearRefusalText(
  fieldDef: Record<string, any> | null | undefined,
  columnKey: string,
  t: Translate,
): string | null {
  if (!fieldDef?.required) return null;
  return typeof fieldDef.required_message === 'string'
    ? fieldDef.required_message
    : t('validation.required', { field: fieldLabelOf(fieldDef, columnKey) });
}

/**
 * Why a value committed into a cell is refused before it is saved, by the
 * field's declared rules, or `null` (objectstack#36023). The rules are the
 * record form's own (`buildValidationRules`): required, length, range and
 * the email / URL / phone shape, each said with the form's sentence. A rule other
 * than `required` does not judge an empty value.
 *
 * An amount is judged by its currency's decimal places too, read with `money`:
 * the tenant's currency and the row. The value the row holds is not judged.
 */
export function cellValueRefusal(
  fieldDef: Record<string, any> | null | undefined,
  columnKey: string,
  value: unknown,
  t: Translate,
  money?: { tenantCurrency: string | undefined; row: Readonly<Record<string, unknown>> | null | undefined },
): string | null {
  if (!fieldDef) return null;
  const field = fieldLabelOf(fieldDef, columnKey);
  const refused = money && amountRefusals({
    fields: { [columnKey]: fieldDef },
    changes: { [columnKey]: value },
    saved: money.row,
    tenantCurrency: money.tenantCurrency,
    labelOf: () => field,
    t,
  });
  if (refused) return refused[columnKey];
  const rules = buildValidationRules(fieldDef);
  if (!rules) return null;
  const said = (rule: any, interp: Record<string, unknown> = {}) =>
    typeof rule?.message === 'string' ? rule.message : t(rule?.messageKey ?? 'validation.pattern', { field, ...interp });
  if (isEmptyCellValue(value)) return clearRefusalText(fieldDef, columnKey, t);
  if (typeof value === 'string') {
    if (rules.minLength && value.length < rules.minLength.value) return said(rules.minLength, { min: rules.minLength.value });
    if (rules.maxLength && value.length > rules.maxLength.value) return said(rules.maxLength, { max: rules.maxLength.value });
    if (rules.pattern?.value instanceof RegExp && !rules.pattern.value.test(value)) return said(rules.pattern);
  }
  if (typeof value === 'number') {
    if (rules.min && value < rules.min.value) return said(rules.min, { min: rules.min.value });
    if (rules.max && value > rules.max.value) return said(rules.max, { max: rules.max.value });
  }
  return null;
}
