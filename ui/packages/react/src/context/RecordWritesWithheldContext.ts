/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * RecordWritesWithheldContext — the record page knows that its reader may read
 * this record and nothing more (objectstack#46763): only a pending approval step
 * that waits on them opens it. The page then draws nothing that ends in a
 * refusal, and the parts it draws ask here.
 *
 * `true` only where the server said so. `false`, the default, is every other
 * page and every record whose answer is missing: the server refuses what it
 * refuses, as before. A record page always provides its own answer, so a record
 * drawn inside another one never inherits it.
 */

import { createContext, useCallback, useContext } from 'react';
import { runsOnStoredRecord } from '../hooks/useRecordActionHold.js';

export const RecordWritesWithheldContext = createContext(false);
RecordWritesWithheldContext.displayName = 'RecordWritesWithheldContext';

/** Whether the page's reader may only read the record. */
export function useRecordWritesWithheld(): boolean {
  return useContext(RecordWritesWithheldContext);
}

/**
 * Which actions this page leaves out, by action: those that run on its record
 * (`runsOnStoredRecord`, the set `useRecordActionHold` holds), where its reader
 * may only read that record. Every surface that draws a record's declared
 * actions asks this one hook. ⛔ Not the approval's own decision actions: they
 * run on the request, and that is what such a reader is here for.
 */
export function useRecordActionWithheld(): (action: unknown) => boolean {
  const withheld = useRecordWritesWithheld();
  return useCallback((action: unknown) => withheld && runsOnStoredRecord(action), [withheld]);
}
