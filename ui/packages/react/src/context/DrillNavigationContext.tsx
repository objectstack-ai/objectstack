/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * DrillNavigationContext — host-provided navigation for drill "escape hatches".
 *
 * Dashboard/report drill-through opens an in-place drawer listing the records
 * behind a clicked aggregate (the mainstream "peek without losing context"
 * default). But sometimes the user wants the *full* object list page — to sort,
 * bulk-select, switch views, export, or get a shareable URL. That requires
 * console-specific URL building + SPA routing, which lives in the app shell,
 * not the renderer.
 *
 * The app shell provides `openRecordList`; the drills consume it to honor
 * `drillDown.target: 'navigate'`, which skips the drawer entirely, and
 * `object-chart`'s own drawer to render an "Open in list →" action. When no
 * provider is present (e.g. an embedded/standalone renderer with no router)
 * the drill stays in the drawer and the action is hidden.
 */

import React, { createContext, useContext } from 'react';

export interface DrillNavigationValue {
  /**
   * Open the full list page for `objectName`, scoped by `filter` (an object
   * FIELD name → raw stored value map). Implemented by the app shell as a
   * SPA navigation to the object's list route. Absent when no host wired it.
   *
   * ⚠️ `filter` is the widget's AUTHORED filter composed with the click
   * context, so it may still carry unresolved placeholders — `{current_user_id}`,
   * `{current_org_id}`, and the relative-date macros. **Resolving them is the
   * host implementation's job**: call `resolveFilterPlaceholders(filter, scope)`
   * from `@object-ui/core` with the session scope the host holds
   * (`useFilterScope`), exactly once, before the value reaches a query or a URL.
   *
   * A host that skips it gives ONE drill TWO scopes: the in-place drawer arm is
   * already scoped by the resolved value, because the `object-data-table` it
   * renders resolves `schema.filter` in its own fetch, so only the navigate arm
   * would carry the literal — and a literal placeholder matches no record
   * (objectui#9022).
   */
  openRecordList?: (objectName: string, filter?: Record<string, unknown>) => void;
  /**
   * Whether the host's list route can say `filter` EXACTLY. The drills take
   * `drillDown.target: 'navigate'` (and `object-chart`'s own drawer offers "Open
   * in list →") only when
   * `openRecordList` exists and this answers `true` (or is absent); on `false`
   * the drill stays in the drawer, the same fallback as a host with no
   * `openRecordList`.
   *
   * It exists because a list route's URL grammar is narrower than a drill
   * filter: a bucket AND a measure's drill scope can put two conditions on one
   * field, or a scope can carry `$in`, and a route that keeps one of the two
   * (or drops the `$in`) opens a WIDER list than the number the user clicked.
   * No destination is better than a wrong one. The host answers after resolving
   * placeholders, with the same scope `openRecordList` resolves them with.
   *
   * Absent ⇒ the host claims every filter it is handed has an exact
   * destination, which is how a host behaved before this member existed.
   */
  canOpenRecordList?: (objectName: string, filter?: Record<string, unknown>) => boolean;
  /**
   * Open one drilled record's full page (objectstack-ai/objectstack#36256):
   * the drill list's record name calls it. `origin` is the drill list the
   * page came from: the ids of the rows it shows, in order, which the page
   * steps through with ↑ ↓ under its 「N of M」 counter, and the count it
   * matched. The host makes the page it opened from (the dashboard, the
   * report) the page's way back. Absent ⇒ the drill opens the record in a dialog.
   */
  openRecord?: (objectName: string, recordId: string, origin?: DrillRecordOrigin) => void;
}

/** The drill list a record page was opened from — see {@link DrillNavigationValue.openRecord}. */
export interface DrillRecordOrigin {
  siblings: readonly string[];
  total?: number;
}

export const DrillNavigationContext = createContext<DrillNavigationValue>({});

export const DrillNavigationProvider: React.FC<{
  value: DrillNavigationValue;
  children: React.ReactNode;
}> = ({ value, children }) => (
  <DrillNavigationContext.Provider value={value}>{children}</DrillNavigationContext.Provider>
);

/** Consume the host-provided drill navigation handlers (empty object if none). */
export function useDrillNavigation(): DrillNavigationValue {
  return useContext(DrillNavigationContext);
}
