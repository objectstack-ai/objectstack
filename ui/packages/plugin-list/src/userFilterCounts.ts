/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The per-option record counts of a list's filter chips (`showCount`), over
 * the whole filtered set (objectstack#42833).
 *
 * The rows on screen are one page of the set, so a count of them is a count of
 * a page. Each counted field asks ONE grouped count instead, through the door
 * a grouped list's headers, a paged grid's footer and a board's lane figures
 * already ride (`DataSource.queryGroupHeaders`): `COUNT(*)` grouped by the
 * field, under the filter and the search the list itself sends, less the
 * field's own choice (a pick on a chip must not empty its other options).
 * That door never degrades to a reduction over fetched rows.
 *
 * ⛔ Never a number for part of the set. No count is given while the question
 * on screen has no answer, when the read is refused or fails, when the answer
 * is cut (`hasMore`), when the source has no such door, or when the filter
 * cannot be lowered to a condition.
 *
 * A question is asked once: a render, a page turn or a sort asks nothing. A
 * reload or a write to the object asks the same question again, and keeps its
 * whole-set answer on screen until the new one lands. An answer that is not
 * the latest one asked for its field is dropped.
 */

import * as React from 'react';
import { composeDrillFilter } from '@object-ui/core';
import { useDataInvalidation } from '@object-ui/react';
import type { DataSource } from '@object-ui/types';

/** One field's counts, by {@link optionCountKey}. An option it does not name counts 0. */
export type OptionCounts = ReadonlyMap<string, number>;

/** Counts by field name. A field it does not name has no count to show. */
export type UserFilterCounts = ReadonlyMap<string, OptionCounts>;

/** The key an option's stored value is counted under. */
export function optionCountKey(value: unknown): string {
  return String(value);
}

type GroupCountQuery = Parameters<NonNullable<DataSource['queryGroupHeaders']>>[1];

const COUNT_ALIAS = 'count';

/**
 * The grouped count of `field`, or `null` when it cannot be asked as the
 * list's own question. `filter` is the node the list sends as `$filter`.
 */
export function compileOptionCountQuery(
  field: string,
  filter: unknown,
  search?: string,
  searchFields?: readonly string[],
): GroupCountQuery | null {
  if (!field || field === COUNT_ALIAS) return null;
  let where: unknown;
  if (filter !== undefined && filter !== null) {
    try {
      where = composeDrillFilter(filter, undefined);
    } catch {
      return null;
    }
    // Dropped, a filter that lowers to no condition would count every record.
    if (!where || typeof where !== 'object' || Array.isArray(where)) return null;
  }
  const term = search?.trim();
  return {
    ...(where ? { where } : {}),
    ...(term ? { search: term, ...(searchFields?.length ? { searchFields: [...searchFields] } : {}) } : {}),
    groupBy: [field],
    aggregations: [{ function: 'count', alias: COUNT_ALIAS }],
  } as GroupCountQuery;
}

/** The counts an answer carries, or `null` when it is not every group's count. */
export function readOptionCounts(answer: unknown, field: string): OptionCounts | null {
  if (!Array.isArray(answer) || (answer as { hasMore?: unknown }).hasMore === true) return null;
  const counts = new Map<string, number>();
  for (const row of answer as Array<Record<string, unknown> | null>) {
    if (!row || typeof row !== 'object' || !(field in row)) return null;
    const raw = row[COUNT_ALIAS];
    // A driver may serve COUNT as a numeric string (a SQL BIGINT).
    const count = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) return null;
    const value = row[field];
    if (value === null || value === undefined) continue;
    const key = optionCountKey(value);
    counts.set(key, (counts.get(key) ?? 0) + count);
  }
  return counts;
}

export interface UserFilterCountsInput {
  dataSource: DataSource | null | undefined;
  objectName: string | undefined;
  /** The fields to count; empty asks nothing. */
  fields: readonly string[];
  /** The list's effective filter without `field`'s own chip choice. May throw on a filter that cannot be built. */
  filterWithout: (field: string) => unknown;
  search?: string;
  searchFields?: readonly string[];
  /** Moves when the list re-reads its rows. */
  reloadKey: string;
}

interface Held {
  source: unknown;
  question: string;
  counts: OptionCounts | null;
}

/** Ask each counted field's whole-set counts; see the module note. */
export function useUserFilterCounts(input: UserFilterCountsInput): UserFilterCounts {
  const { dataSource, objectName, fields, filterWithout, search, searchFields, reloadKey } = input;
  const canAsk = !!objectName && fields.length > 0 && typeof dataSource?.queryGroupHeaders === 'function';

  const questions: Array<[field: string, question: string]> = [];
  if (canAsk) {
    for (const field of fields) {
      let query: GroupCountQuery | null = null;
      try {
        query = compileOptionCountQuery(field, filterWithout(field), search, searchFields);
      } catch {
        // The list's own fetch raises this filter's error; it has no count.
      }
      if (query) questions.push([field, JSON.stringify([objectName, query])]);
    }
  }
  // Every write to the object moves the counts, a cell save the grid redraws
  // itself included: the list's `ownWrites` are not passed on purpose.
  const invalidationNonce = useDataInvalidation(questions.length > 0 ? objectName : undefined);
  // Content, never an object's identity (AGENTS.md #10).
  const questionsKey = JSON.stringify(questions);

  const [held, setHeld] = React.useState<ReadonlyMap<string, Held>>(() => new Map());
  // The latest ask of each field: what keeps an unchanged question from being
  // asked again when another field's changes, and what drops a late answer.
  const askedRef = React.useRef<{ source: unknown; asks: Map<string, string> }>({ source: null, asks: new Map() });

  React.useEffect(() => {
    if (askedRef.current.source !== dataSource) askedRef.current = { source: dataSource, asks: new Map() };
    const { asks } = askedRef.current;
    const current = JSON.parse(questionsKey) as Array<[string, string]>;
    const live = new Set(current.map(([field]) => field));
    for (const field of [...asks.keys()]) if (!live.has(field)) asks.delete(field);
    for (const [field, question] of current) {
      const ask = JSON.stringify([question, reloadKey, invalidationNonce]);
      if (asks.get(field) === ask) continue;
      asks.set(field, ask);
      const settle = (counts: OptionCounts | null) => {
        if (askedRef.current.asks !== asks || asks.get(field) !== ask) return;
        setHeld((prev) => new Map(prev).set(field, { source: dataSource, question, counts }));
      };
      const [name, query] = JSON.parse(question) as [string, GroupCountQuery];
      // Through a resolved promise: a source that throws at once is a refusal.
      Promise.resolve()
        .then(() => dataSource!.queryGroupHeaders!(name, query))
        .then((answer) => settle(readOptionCounts(answer, field)), () => settle(null));
    }
  }, [questionsKey, dataSource, reloadKey, invalidationNonce]);

  // Read in the render the question changes, never one render late.
  return React.useMemo(() => {
    const counts = new Map<string, OptionCounts>();
    for (const [field, question] of JSON.parse(questionsKey) as Array<[string, string]>) {
      const answer = held.get(field);
      if (answer?.question === question && answer.source === dataSource && answer.counts) counts.set(field, answer.counts);
    }
    return counts;
  }, [held, questionsKey, dataSource]);
}
