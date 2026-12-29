/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { createContext, useContext, useEffect } from 'react';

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
  /**
   * The registry of a record page, not of a list (objectstack#44608): the page
   * reads its record again on its own, and tells the lists on it when they differ
   * (`relatedReaders`, objectstack#45359).
   */
  readonly ofRecordPage?: boolean;
}

/** A fresh registry: one per list that holds the rows, or per record page. */
export function createOpenRowEdits({ ofRecordPage = false }: { ofRecordPage?: boolean } = {}): OpenRowEdits {
  const editors = new Map<string, number>();
  const listeners = new Set<() => void>();
  return {
    ofRecordPage,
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

/** The registry of the list or record page an editor draws into. Null outside both. */
export const OpenRowEditsContext = createContext<OpenRowEdits | null>(null);

/**
 * Say that an edit of the record is under way, for as long as `underway` holds
 * and the caller is mounted: whoever holds the record does not read it again on
 * its own meanwhile. Nothing outside a list or a record page.
 */
export function useOpenRowEdit(recordId: string | number | null | undefined, underway: boolean): void {
  const edits = useContext(OpenRowEditsContext);
  const id = recordId == null ? null : String(recordId);
  useEffect(() => (underway && edits && id !== null ? edits.open(id) : undefined), [underway, edits, id]);
}
