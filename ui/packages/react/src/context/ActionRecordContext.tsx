/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Two records an action knows (objectstack#45410):
 *
 *  - the one an action pressed HERE is pressed on (`PressedRecordProvider`),
 *    which a surface that draws one record puts around what it draws;
 *  - the one the page HERE was opened from (`ActionRecordProvider`).
 *
 * Neither is `RecordContext`: the host's own reaches into the dialogs it
 * renders, and a dialog opened from a related list's row stands in the parent's
 * and was opened from the child.
 */

import React from 'react';
import type { ActionRecord } from '@object-ui/types';

/** `undefined`: no surface here draws a record, and none is stated. */
const PressedRecordContext = React.createContext<ActionRecord | null | undefined>(undefined);
const OpenedFromRecordContext = React.createContext<ActionRecord | null>(null);

/**
 * What stands under it draws `record`, `null` for none: an action pressed there
 * is pressed on it, unless the surface that is pressed states another.
 */
export const PressedRecordProvider: React.FC<{ record: ActionRecord | null; children: React.ReactNode }> = ({
  record,
  children,
}) => {
  const objectName = record?.objectName;
  const recordId = record?.recordId;
  const value = React.useMemo(
    () => (objectName !== undefined && recordId !== undefined ? { objectName, recordId } : null),
    [objectName, recordId],
  );
  return <PressedRecordContext.Provider value={value}>{children}</PressedRecordContext.Provider>;
};

/** The record an action pressed here is pressed on; `undefined` where no surface says. */
export function usePressedRecord(): ActionRecord | null | undefined {
  return React.useContext(PressedRecordContext);
}

/**
 * Around the page an action opened: `record` is the one it was pressed on,
 * `null` for none. An action pressed inside that page is pressed on the same one.
 */
export const ActionRecordProvider: React.FC<{ record: ActionRecord | null; children: React.ReactNode }> = ({
  record,
  children,
}) => (
  <OpenedFromRecordContext.Provider value={record}>
    <PressedRecordProvider record={record}>{children}</PressedRecordProvider>
  </OpenedFromRecordContext.Provider>
);

/**
 * The record this page was opened from, or `null`: the page was opened by no
 * action (navigation, its address), or by one pressed on no record.
 */
export function useActionRecord(): ActionRecord | null {
  return React.useContext(OpenedFromRecordContext);
}
