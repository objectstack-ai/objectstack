/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { createContext, useContext, useEffect, type ReactNode } from 'react';

/**
 * The records with a cell editor open on their row (objectstack#44385). A list
 * that reads its rows again on its own leaves such a row as it is until the
 * editor closes, so the edit is saved against the version it was started on.
 */
export interface OpenRowEdits {
  /** Say that an editor is open on a record; call the result when it closes. */
  open(recordId: string): () => void;
  /** Is an editor open on the record, or with no record named, on any? */
  has(recordId?: string): boolean;
  /** Hear of every editor that closed. Answers the unsubscribe. */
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

/** The registry of the list a grid draws into. Null outside such a list. */
export const OpenRowEditsContext = createContext<OpenRowEdits | null>(null);

/** Wraps a cell editor: its record counts as being edited while this is mounted. */
export function OpenRowEdit({ recordId, children }: { recordId?: string | number | null; children: ReactNode }): ReactNode {
  const edits = useContext(OpenRowEditsContext);
  const id = recordId === undefined || recordId === null ? undefined : String(recordId);
  useEffect(() => (edits && id !== undefined ? edits.open(id) : undefined), [edits, id]);
  return children;
}
