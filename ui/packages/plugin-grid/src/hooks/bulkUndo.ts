/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { captureUpdateUndoData } from '@object-ui/core';
import { fileIdOf } from '@object-ui/fields';
import { FILE_REFERENCE_TYPES } from '@objectstack/spec/browser-safe';
import type { MultiValueFieldDef } from './multiValueFields';

type Row = Record<string, unknown>;

/** The one read the capture makes. The answer is a `QueryResult` or a bare list. */
export type BulkUndoFind = (
  resource: string,
  query?: Record<string, unknown>,
) => Promise<{ data?: Row[] } | Row[]>;

/** How many records one read names. */
const READ_CHUNK = 200;

/** Types whose read answers a placeholder, never the stored value. */
const PLACEHOLDER_TYPES: ReadonlySet<string> = new Set(['password', 'secret']);

/** The character the server writes over the hidden part of a masked value. */
const MASK_CHARACTER = '*';

/**
 * Whether a read answered something other than what is stored: a password or
 * secret placeholder, or a value a `maskingRule` wrote its mask over. Writing
 * either back would replace the real value with the placeholder.
 */
function isPlaceholder(def: MultiValueFieldDef | undefined, value: unknown): boolean {
  if (value === null) return false;
  if (PLACEHOLDER_TYPES.has(def?.type ?? '')) return true;
  if ((def as { maskingRule?: unknown } | undefined)?.maskingRule == null) return false;
  return [value].flat().some((item) => typeof item === 'string' && item.includes(MASK_CHARACTER));
}

/**
 * A file field stores the file's id, and every read serves the file's details
 * in its place. A value with no id (an inline file from before file records)
 * is the stored value itself.
 */
function storedFileValue(value: unknown): unknown {
  return Array.isArray(value)
    ? value.map((item) => fileIdOf(item) ?? item)
    : fileIdOf(value) ?? value;
}

/**
 * The values `row` holds in `fields` as the server stores them, or `undefined`
 * when any of them is not known: a partial restore reported as a full one is
 * worse than no Undo. What counts as known, and how an expanded relation
 * becomes its id, is `captureUpdateUndoData`'s rule.
 */
function storedValues(
  fields: readonly string[],
  row: Row,
  objectFields: Record<string, MultiValueFieldDef> | undefined,
): Row | undefined {
  const values = captureUpdateUndoData(fields, row, objectFields);
  if (!values) return undefined;
  for (const field of fields) {
    const def = objectFields?.[field];
    if (isPlaceholder(def, values[field])) return undefined;
    if (FILE_REFERENCE_TYPES.has(def?.type ?? '')) values[field] = storedFileValue(values[field]);
  }
  return values;
}

/**
 * What each selected record holds in the fields a bulk update is about to
 * write, by record id. Called before the first write.
 *
 * The values are read from the server, not taken from the list's rows. A list
 * row is projected to the list's own columns, so a written field no column
 * shows is missing from it, and it can be as old as the list. A list row
 * stands in only when there is no `find`, or the read failed: a failed read
 * must never keep the update from running.
 *
 * A record missing from the answer has no known prior value for at least one
 * field, and the run then offers no Undo.
 */
export async function readBulkPriorValues(input: {
  find: BulkUndoFind | undefined;
  resource: string;
  rows: readonly Row[];
  fields: readonly string[];
  objectFields: Record<string, MultiValueFieldDef> | undefined;
}): Promise<Map<string, Row>> {
  const { find, resource, rows, fields, objectFields } = input;
  const prior = new Map<string, Row>();
  if (fields.length === 0) return prior;

  const capture = (row: Row) => {
    const id = row.id == null ? '' : String(row.id);
    const values = id ? storedValues(fields, row, objectFields) : undefined;
    if (values) prior.set(id, values);
  };

  const selected = rows.filter((row) => row.id != null && String(row.id) !== '');
  for (let i = 0; i < selected.length; i += READ_CHUNK) {
    const chunk = selected.slice(i, i + READ_CHUNK);
    let read: readonly Row[] = chunk;
    if (find) {
      try {
        const answer = await find(resource, {
          $select: ['id', ...fields.filter((field) => field !== 'id')],
          $filter: { id: { $in: chunk.map((row) => String(row.id)) } },
          $top: chunk.length,
          $count: false,
        });
        read = Array.isArray(answer) ? answer : answer?.data ?? [];
      } catch {
        // The list's own rows stand in for this chunk.
      }
    }
    read.forEach(capture);
  }
  return prior;
}
