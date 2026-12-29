/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import {
  isOptionWithdrawn,
  isValueStillOffered,
  recordFieldsRead,
  resolveCascadingOptions,
  resolveDependsOnFields,
  type CascadingOptions,
  type DependsOnInput,
  type OptionLike,
} from '@object-ui/core';
import type { GridColumn } from '../GridField.js';
import { collapseReference } from '../lookupRecordReference.js';

/**
 * The options of a select or multi-select cell on one line (objectstack#46040),
 * by the record form's resolver: each option's own `visibleWhen`, and the
 * `dependsOn` parents that must be chosen first. `@object-ui/plugin-form`
 * carries both off the child field in memory; an inline column declares neither.
 */
type OptionColumn = GridColumn & { dependsOn?: DependsOnInput };

const optionsOf = (c: GridColumn): readonly OptionLike[] => (c.options ?? []) as readonly OptionLike[];

const conditionReads = (condition: unknown): readonly string[] => {
  const source = condition !== null && typeof condition === 'object' ? (condition as { source?: unknown }).source : condition;
  return typeof source === 'string' ? recordFieldsRead(source) ?? [] : [];
};

/** The cells a column's options are chosen by: its parents, and what an option's own condition reads. */
export function optionsReadOf(c: GridColumn): readonly string[] {
  if (c.type !== 'select' && c.type !== 'multiselect') return [];
  const conditions = optionsOf(c).filter((o) => o.visibleWhen != null && !isOptionWithdrawn(o));
  return [...new Set([...resolveDependsOnFields((c as OptionColumn).dependsOn), ...conditions.flatMap((o) => conditionReads(o.visibleWhen))])];
}

/** The line as a form holds it: a referenced record is its id, and a cell the line does not hold is `null`. */
export function optionRecordOf(c: GridColumn, line: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return { ...line, ...Object.fromEntries(optionsReadOf(c).map((name) => [name, collapseReference(line[name]) ?? null])) };
}

/** What the cell offers on `line`; nothing, and `gated`, while a parent is empty. */
export function optionsOffered(
  c: GridColumn,
  line: Readonly<Record<string, unknown>>,
  scope: Record<string, unknown> | undefined,
): CascadingOptions<OptionLike> {
  return resolveCascadingOptions(optionsOf(c), optionRecordOf(c, line), (c as OptionColumn).dependsOn, scope);
}

/**
 * What is left of the cell's value on `line`; `undefined` where all of it
 * stands. The form's rule: a value no longer offered goes, a list keeps the
 * rest, and while a parent is empty nothing is known, so nothing goes.
 */
export function valueNoLongerOffered(
  c: GridColumn,
  value: unknown,
  line: Readonly<Record<string, unknown>>,
  scope: Record<string, unknown> | undefined,
): { left: unknown } | undefined {
  const authored = optionsOf(c);
  if (authored.length === 0) return undefined;
  const { options, gated } = optionsOffered(c, line, scope);
  if (gated) return undefined;
  const stands = (v: unknown) => isValueStillOffered(String(v), options, authored);
  if (!Array.isArray(value)) return stands(value) ? undefined : { left: null };
  const rest = value.filter(stands);
  if (rest.length === value.length) return undefined;
  return { left: rest.length > 0 ? rest : null };
}
