/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { measuredFieldsOf } from '@object-ui/core';
import { resolveFormulaValueType } from '@object-ui/fields';
import { NUMERIC_VALUE_TYPES } from '@objectstack/spec/browser-safe';

/** The most columns the list opens with, as a related list on a record page. */
export const DRILL_LIST_MAX_COLUMNS = 6;

/**
 * The fields the list behind a number shows when nobody names any
 * (objectstack-ai/objectstack#44995): the record's name, then `own`, the fields
 * the object is listed with elsewhere (its `highlightFields`, ADR-0085, else
 * its first business fields). The fields the number stands for are always
 * among them: one that is not in `own` comes right after the name, and the
 * last ones of `own` make room.
 */
export function drillListFields(
  nameField: string | null | undefined,
  own: readonly string[],
  drilled: readonly string[],
): string[] {
  const name = nameField ? [nameField] : [];
  const listed = Array.from(new Set([...name, ...own]));
  const shown = new Set([...name, ...drilled]);
  for (const field of listed) {
    if (shown.size >= DRILL_LIST_MAX_COLUMNS) break;
    shown.add(field);
  }
  return Array.from(new Set([
    ...name,
    ...drilled.filter((field) => !listed.includes(field)),
    ...listed.filter((field) => shown.has(field)),
  ]));
}

/** How many figures the grid's phone card draws beside its amount (`cardFields`). */
const CARD_FIGURES = 3;

type DrillFieldDefinitions = Readonly<Record<string, { type?: string } | undefined>>;

/** What a formula or a roll-up draws a number as; any other field, its own type. */
const drawnTypeOf = (definition: { type?: string } | undefined): string | undefined =>
  definition?.type === 'formula' || definition?.type === 'summary'
    ? resolveFormulaValueType(definition, 0)
    : definition?.type;

/**
 * The fields the number behind the list adds up (objectstack#46955): of the
 * fields it stands for, those its filter says hold a value (`measuredFieldsOf`)
 * and that hold a number. A grouped field, a counted reference and a count of
 * records are none.
 */
export function drillAddedUpFields(
  filter: unknown,
  drilled: readonly string[],
  definitions: DrillFieldDefinitions,
): string[] {
  return [...new Set(measuredFieldsOf(filter))].filter(
    (field) => drilled.includes(field) && NUMERIC_VALUE_TYPES.has(drawnTypeOf(definitions[field]) ?? ''),
  );
}

/** The grid's own options for its phone card (`ObjectGrid`: `cardFields`, `cardShowsEveryField`). */
export interface DrillCardOptions {
  cardFields?: readonly string[];
  cardShowsEveryField?: boolean;
}

/**
 * What the phone cards of the list show, when the number adds up fields the
 * list shows (objectstack#46955): the added-up fields first, so the card's cut
 * never drops one, then the list's others. The list's first money field stays
 * ahead of them, because the card gives the first money field a line of its
 * own, with no label: another added-up field is drawn under its label. With no
 * added-up field there is nothing to say, and the card stays the list's own.
 */
export function drillCardOptions(
  listed: readonly string[],
  addedUp: readonly string[],
  definitions: DrillFieldDefinitions,
): DrillCardOptions {
  const shown = addedUp.filter((field) => listed.includes(field));
  if (shown.length === 0) return {};
  const money = listed.find((field) => drawnTypeOf(definitions[field]) === 'currency');
  const lead = [...new Set([...(money === undefined ? [] : [money]), ...shown])];
  if (shown.filter((field) => field !== money).length > CARD_FIGURES) return { cardFields: lead, cardShowsEveryField: true };
  return { cardFields: [...new Set([...lead, ...listed])] };
}

/** One column of the drill list: a field name, or a list view's own column entry. */
export type DrillColumn = string | Record<string, unknown>;

/**
 * `columns` in one form. The grid reads a list of bare field names only when
 * every entry is one, and drops a name standing among column entries.
 */
export function uniformColumns(columns: readonly DrillColumn[]): DrillColumn[] {
  if (columns.every((column) => typeof column === 'string')) return [...columns];
  return columns.map((column) => (typeof column === 'string' ? { field: column } : column));
}
