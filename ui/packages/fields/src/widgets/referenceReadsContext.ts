/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';

/**
 * What a list knows about one referenced record it asks for together with its
 * others (objectstack#46374):
 *
 * - `pending`: the list's read of the names is on its way and includes this id.
 * - `absent`: that read answered, completely, without this record, or the
 *   server refused it because the reader may not read the object. It is what the
 *   reader's own read of the record would say: they may not open it, or it does
 *   not exist.
 * - `undefined`: the list has nothing to say (never asked, the read failed, was
 *   cut short, or did name the record), so the cell reads as it does alone.
 */
export type ReferenceReadState = 'pending' | 'absent' | undefined;

/** The answer of the list a cell stands in for record `id` of `objectName`. */
export interface ReferenceReadStateOf {
  (objectName: string, id: string | number): ReferenceReadState;
  /**
   * Set by a list that learns its ids from its cells (`ReferenceReads`): a cell
   * told `pending` says here which record it waits for.
   */
  ask?: (objectName: string, id: string | number, displayField?: string) => void;
}

/**
 * Provided by a list that reads the names of its referenced records in one
 * request, so that a lookup cell under it does not ask for one of them again. A
 * record the read did name is kept under no display field, so a cell whose
 * column names a `displayField` of its own still reads that record itself.
 */
export const ReferenceReadsContext = React.createContext<ReferenceReadStateOf | null>(null);
