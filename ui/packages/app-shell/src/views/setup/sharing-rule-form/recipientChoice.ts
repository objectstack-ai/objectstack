// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One choice of a sharing rule's "Recipient type", and the columns that store it
 * (ADR-0172 D1, D6).
 *
 * The form shows one list. A rule that shares with the business unit its records
 * name is two of that list's choices and no `recipient_type` of its own: it stores
 * `recipient_type: 'field'`, as a rule for a user on the record does, and the width
 * beside it in `recipient_expand_as`. Every reader of the pair goes through here.
 */

import { FIELD_RECIPIENT_TYPE } from '@object-ui/fields';

/** The width each of the two choices stores, by the choice's key in the list. */
export const RECORD_UNIT_WIDTHS = {
  record_unit: 'business_unit',
  record_unit_and_below: 'unit_and_subordinates',
} as const;

export type RecordUnitChoice = keyof typeof RECORD_UNIT_WIDTHS;

export const RECORD_UNIT_CHOICES = Object.keys(RECORD_UNIT_WIDTHS) as RecordUnitChoice[];

/** The one kind of recipient `within_record_company` may stand beside. */
export const POSITION = 'position';

type Columns = Readonly<Record<string, unknown>> | undefined;

/** Is this rule limited to the holders within each record's company? A copy brings the value as text in its address. */
export const isCompanyLimited = (row: Columns): boolean =>
  row?.recipient_type === POSITION && [true, 1, 'true'].includes(row.within_record_company as never);

export const isRecordUnitChoice = (choice: string): choice is RecordUnitChoice =>
  Object.prototype.hasOwnProperty.call(RECORD_UNIT_WIDTHS, choice);

/**
 * The choice `type` and `width` store, or `''` for a pair this console has no choice
 * for: a width a later release added is never shown as a rule for a user.
 */
export function choiceOf(type: unknown, width: unknown): string {
  if (typeof type !== 'string') return '';
  if (type !== FIELD_RECIPIENT_TYPE || width === null || width === undefined || width === '') return type;
  return RECORD_UNIT_CHOICES.find((choice) => RECORD_UNIT_WIDTHS[choice] === width) ?? '';
}

/** The choice a rule's row stores. */
export const choiceOfRow = (row: Columns): string => choiceOf(row?.recipient_type, row?.recipient_expand_as);

/**
 * What picking `choice` writes: the type, and the siblings it leaves without a
 * meaning. The recipient names something of the kind it was picked for, so it is
 * always cleared; the width and the company limit are cleared where the server
 * would refuse them beside the new kind, and left alone where nothing is stored.
 *
 * `limitBefore` is the company limit the rule had when its kind last left `position`:
 * the way back restores it, so that a look at another kind does not lift a limit.
 */
export function columnsOf(choice: string, row: Columns, limitBefore?: unknown): { type: string; siblings: Record<string, unknown> } {
  const width = isRecordUnitChoice(choice) ? RECORD_UNIT_WIDTHS[choice] : null;
  const type = width === null ? choice : FIELD_RECIPIENT_TYPE;
  const siblings: Record<string, unknown> = { recipient_id: '' };
  if (width !== null || row?.recipient_expand_as) siblings.recipient_expand_as = width;
  if (type !== POSITION && row?.within_record_company) siblings.within_record_company = false;
  if (type === POSITION && limitBefore !== undefined) siblings.within_record_company = limitBefore;
  return { type, siblings };
}
