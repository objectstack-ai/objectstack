/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The list's effective filter, told to its host (objectstack#39085): the
 * saved view's filter AND the reader's filter panel AND the filter bar's
 * choices, exactly the node the list's own fetch sends as `$filter`, for
 * every layout — a grid, a board, a calendar alike. A host that reads past
 * the rows on show with the same scope (the list page's comments column)
 * keys its read on it.
 *
 * The search box is not a filter and is not in it: a host that wants the
 * term has `onFindParamsChange`, which a board answers `null` to.
 */

import * as React from 'react';
import { FilterOperatorError } from '@object-ui/core';

/**
 * What the list tells its host about the filter it applies.
 *
 * - `filter`: the effective filter node, or `undefined` when nothing narrows
 *   the list (every record the reader may read).
 * - `unlowerable`: the list cannot build a filter from what it holds (a
 *   malformed authored filter, an operator the lowering refuses). The list
 *   raises its own load error; a host that reads with the list's scope must
 *   not read without it, which would widen its answer to every record.
 */
export type ListEffectiveFilter =
  | { kind: 'filter'; filter: unknown }
  | { kind: 'unlowerable' };

const UNLOWERABLE: ListEffectiveFilter = { kind: 'unlowerable' };

/**
 * Builds the effective filter and tells `onChange` each time it changes, by
 * content: an equal filter in a new object is not a change (AGENTS.md #10).
 * Nothing is built while no host listens, and nothing is told before
 * `settled` (the object definition the filter's draft-only and withheld
 * fields are read from has loaded), so a host is never told a filter the
 * list does not send.
 */
export function useListEffectiveFilterReport(
  onChange: ((report: ListEffectiveFilter) => void) | undefined,
  build: () => unknown,
  settled: boolean,
): void {
  let report: ListEffectiveFilter | null = null;
  let key: string | null = null;
  if (onChange && settled) {
    try {
      const filter = build();
      report = { kind: 'filter', filter };
      key = JSON.stringify(['filter', filter ?? null]);
    } catch (error) {
      if (!(error instanceof FilterOperatorError)) throw error;
      report = UNLOWERABLE;
      key = '["unlowerable"]';
    }
  }
  const reportRef = React.useRef(report);
  reportRef.current = report;
  const onChangeRef = React.useRef(onChange);
  React.useEffect(() => {
    onChangeRef.current = onChange;
  });
  React.useEffect(() => {
    const current = reportRef.current;
    if (key === null || !current) return;
    onChangeRef.current?.(current);
  }, [key]);
}
