/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { createContext } from 'react';

/**
 * The records with a cell edit under way (objectstack#44385): from the editor's
 * opening until the save has settled, a question or a conflict dialog on the
 * way included. A list that reads its rows again on its own leaves such a row
 * as it is until then.
 */
export interface OpenRowEdits {
  /** Say that an edit of a record is under way; call the result when it is over. */
  open(recordId: string): () => void;
  /** Is an edit of the record under way, or with no record named, of any? */
  has(recordId?: string): boolean;
  /** Hear of every edit that is over. Answers the unsubscribe. */
  onClose(hear: () => void): () => void;
}

/** A fresh registry: one per list that holds the rows. */
export function createOpenRowEdits(): OpenRowEdits {
  const editors = new Map<string, number>();
  const listeners = new Set<() => void>();
  return {
    open(recordId) {
      editors.set(recordId, (editors.get(recordId) ?? 0) + 1);
      return () => {
        const left = (editors.get(recordId) ?? 1) - 1;
        if (left > 0) editors.set(recordId, left);
        else editors.delete(recordId);
        for (const hear of Array.from(listeners)) hear();
      };
    },
    has: (recordId) => (recordId === undefined ? editors.size > 0 : editors.has(recordId)),
    onClose(hear) {
      listeners.add(hear);
      return () => {
        listeners.delete(hear);
      };
    },
  };
}

/** The registry of the list a table draws into. Null outside such a list. */
export const OpenRowEditsContext = createContext<OpenRowEdits | null>(null);
