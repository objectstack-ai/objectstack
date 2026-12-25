/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The record a page was opened from by an action (objectstack#45410).
 *
 * Not `RecordContext`: that is the record a page draws, and the host's own
 * reaches into the dialogs it renders. A dialog opened from a related list's
 * row stands in the parent record's `RecordContext` and was opened from the
 * child.
 */

import React from 'react';
import type { ActionRecord } from '@object-ui/types';

const ActionRecordContext = React.createContext<ActionRecord | null>(null);

/** `record` is the one the action was pressed on, `null` when there is none. */
export const ActionRecordProvider: React.FC<{ record: ActionRecord | null; children: React.ReactNode }> = ({
  record,
  children,
}) => <ActionRecordContext.Provider value={record}>{children}</ActionRecordContext.Provider>;

/**
 * The record this page was opened from, or `null`: the page was opened by no
 * action (navigation, its address), or by one pressed on no record.
 */
export function useActionRecord(): ActionRecord | null {
  return React.useContext(ActionRecordContext);
}
