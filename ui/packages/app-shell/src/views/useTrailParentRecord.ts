/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import type { RowCrudPredicates } from '@object-ui/core';
import type { RecordTrailEntry } from '../urlParams.js';

/** Is this predicate an expression, one that can read a record? */
const isExpression = (predicate: unknown): boolean => predicate != null && predicate !== '' && typeof predicate !== 'boolean';

/** Does a create declare a condition that can read the record it is offered under? */
export function createReadsParent(predicates: RowCrudPredicates | undefined): boolean {
  return isExpression(predicates?.visibleWhen) || isExpression(predicates?.disabledWhen);
}

type RecordReader = { findOne?: (object: string, id: string) => Promise<unknown> } | null | undefined;

/** One parent as read: its object and its row. */
export interface ReadParent {
  object: string;
  record: Record<string, unknown>;
}

/** One value, so a caller may depend on `records`. */
const NONE_READ: readonly ReadParent[] = [];

/**
 * The parent records a create's conditions are judged against, in the order
 * named, without one whose read is refused or finds nothing. `reading` holds
 * from the first render that names them until all have answered, so a caller
 * can tell "not yet" from "not readable".
 */
export function useParentRecords(
  dataSource: RecordReader,
  sources: readonly Pick<RecordTrailEntry, 'o' | 'i'>[],
): { records: readonly ReadParent[]; reading: boolean } {
  // By content: the callers name their sources anew on every render.
  const key = sources.length > 0 ? JSON.stringify(sources.map(({ o, i }) => [o, i])) : '';
  const [answer, setAnswer] = React.useState<{ key: string; records: readonly ReadParent[] } | null>(null);
  React.useEffect(() => {
    if (!key || typeof dataSource?.findOne !== 'function') return;
    let current = true;
    const read = async ([object, id]: [string, string]): Promise<ReadParent[]> => {
      try {
        const record = await dataSource.findOne!(object, id);
        return record && typeof record === 'object' ? [{ object, record: record as Record<string, unknown> }] : [];
      } catch {
        return [];
      }
    };
    void Promise.all((JSON.parse(key) as Array<[string, string]>).map(read)).then((records) => {
      if (current) setAnswer({ key, records: records.flat() });
    });
    return () => { current = false; };
  }, [dataSource, key]);
  const answered = answer?.key === key;
  return {
    records: answered ? answer.records : NONE_READ,
    reading: !!key && typeof dataSource?.findOne === 'function' && !answered,
  };
}

/**
 * The record a list was opened from (`?from=`), read for the conditions its
 * New is offered on (objectstack#45599): the trail carries the record's id
 * alone. `undefined` with no `source`, while the read runs, and when it is
 * refused or finds nothing — New is then judged with no record, as on a list
 * opened from nowhere.
 */
export function useTrailParentRecord(
  dataSource: RecordReader,
  source: RecordTrailEntry | undefined,
): Record<string, unknown> | undefined {
  return useParentRecords(dataSource, source?.o && source.i ? [source] : []).records[0]?.record;
}
