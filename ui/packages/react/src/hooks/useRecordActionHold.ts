/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { useCallback } from 'react';
import { useSafeTranslate } from '@object-ui/i18n';
import { useRecordChangesHold } from '../context/RecordChangesContext.js';

/**
 * The rule, in one sentence (objectstack#44855): an action that runs on the
 * page's record waits while the page holds unsaved changes or a save is under
 * way, because the server would run it on the record as it was; an action that
 * only opens an address, and an entry the host draws for itself (Edit, Save,
 * Refresh, Share, each a function it handed over), does not.
 */
export function runsOnStoredRecord(action: unknown): boolean {
  const a = action as { onClick?: unknown; actionType?: unknown; type?: unknown; navigate?: unknown } | null | undefined;
  if (!a) return false;
  if (typeof a.onClick === 'function') return false;
  const type = a.actionType || a.type;
  return type !== 'url' && type !== 'navigation' && !a.navigate;
}

/**
 * Why an action on this page is held, by action: the sentence its disabled
 * control shows, or `undefined` when it may run. Every surface that draws a
 * record action asks this one hook, so they answer alike.
 */
export function useRecordActionHold(): (action: unknown) => string | undefined {
  const hold = useRecordChangesHold();
  const tt = useSafeTranslate();
  return useCallback((action: unknown) => {
    if (!hold || !runsOnStoredRecord(action)) return undefined;
    return hold === 'saving'
      ? tt('detail.saving', 'Saving…')
      : tt('console.objectView.draft.heading', 'Unsaved changes');
  }, [hold, tt]);
}
