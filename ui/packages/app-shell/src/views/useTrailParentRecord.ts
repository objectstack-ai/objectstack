/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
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

/**
 * The record a list was opened from (`?from=`), read for the conditions its
 * New is offered on (objectstack#45599): the trail carries the record's id
 * alone. `undefined` with no `source`, while the read runs, and when it is
 * refused or finds nothing — New is then judged with no record, as on a list
 * opened from nowhere.
 */
export function useTrailParentRecord(
  dataSource: { findOne?: (object: string, id: string) => Promise<unknown> } | null | undefined,
  source: RecordTrailEntry | undefined,
): Record<string, unknown> | undefined {
  const object = source?.o;
  const id = source?.i;
  const [answer, setAnswer] = React.useState<{ object: string; id: string; record: Record<string, unknown> } | null>(null);
  React.useEffect(() => {
    if (!object || !id || typeof dataSource?.findOne !== 'function') return;
    let current = true;
    void Promise.resolve()
      .then(() => dataSource.findOne!(object, id))
      .then(
        (record) => { if (current) setAnswer(record && typeof record === 'object' ? { object, id, record: record as Record<string, unknown> } : null); },
        () => { if (current) setAnswer(null); },
      );
    return () => { current = false; };
  }, [dataSource, object, id]);
  return answer && answer.object === object && answer.id === id ? answer.record : undefined;
}
