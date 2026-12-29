/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Gathers the records the cells of one list ask for and reads each object's in
 * one request (objectstack#46431). Free of React; `ReferenceReads` in the
 * package barrel puts it round a list.
 */

import type { DataSource } from '@object-ui/types';
import { readReferencedRecords } from './referenceBatchRead.js';
import type { ReferenceReadStateOf } from './referenceReadsContext.js';
import { referenceRecordCache, referenceRecordKey } from './referenceRecordCache.js';

/** A store of what the list knows, in the shape `useSyncExternalStore` reads. */
export interface ReferenceReadBatches {
  subscribe: (listener: () => void) => () => void;
  /** A new function after each answer, so the cells that read it draw again. */
  current: () => ReferenceReadStateOf | null;
}

/**
 * The records one read is to ask for, by id as text: the id as the rows hold
 * it, and the display fields its cells keep the answer under, an entry each.
 */
type Wanted = Map<string, { id: string | number; displayFields: Set<string | undefined> }>;

export function batchReferenceReads(
  dataSource: Pick<DataSource, 'find' | 'peekObjectSchema'>,
  readSchema: (objectName: string) => Promise<unknown>,
): ReferenceReadBatches {
  const listeners = new Set<() => void>();
  const asked = new Set<string>();
  const settled = new Set<string>();
  let waiting = new Map<string, Wanted>();

  const read = async (objectName: string, wanted: Wanted) => {
    const definition = readSchema(objectName);
    const answer = await readReferencedRecords(dataSource, objectName, [...wanted.values()].map(({ id }) => id));
    const found = new Map(answer.records.map((record) => [String(record?.id || record?._id), record]));
    const keep = (schema: unknown) => {
      for (const [id, { displayFields }] of wanted) {
        const record = found.get(id);
        for (const displayField of displayFields) {
          const key = referenceRecordKey(objectName, id, displayField);
          // A definition that could not be read takes away none that was held.
          const held = referenceRecordCache.get(key);
          const known = schema ?? (held?.state === 'ok' ? held.schema : undefined);
          if (record) referenceRecordCache.set(key, { state: 'ok', record, schema: known });
          else if (answer.state === 'complete') referenceRecordCache.set(key, { state: 'ok', record: null, schema: known });
          else if (answer.state === 'refused') referenceRecordCache.set(key, { state: 'refused' });
        }
        settled.add(referenceRecordKey(objectName, id));
      }
      state = answering();
      listeners.forEach((listener) => listener());
    };
    // A definition that is slow, or never comes, holds no cell back: until it
    // is there a record is named by the one the page already holds.
    keep(dataSource.peekObjectSchema?.(objectName));
    if (found.size > 0) keep(await definition);
  };

  const ask = (objectName: string, id: string | number, displayField?: string) => {
    const key = referenceRecordKey(objectName, id);
    if (asked.has(key)) {
      waiting.get(objectName)?.get(String(id))?.displayFields.add(displayField);
      return;
    }
    asked.add(key);
    if (waiting.size === 0) {
      // The effects of one pass run together, so this waits for all of them.
      queueMicrotask(() => {
        const batch = waiting;
        waiting = new Map();
        for (const [name, wanted] of batch) void read(name, wanted);
      });
    }
    if (!waiting.has(objectName)) waiting.set(objectName, new Map());
    waiting.get(objectName)!.set(String(id), { id, displayFields: new Set([displayField]) });
  };

  /** Every id is `pending` until it is settled; then its cell reads the cache, or for itself. */
  const answering = (): ReferenceReadStateOf => Object.assign(
    (objectName: string, id: string | number) => (settled.has(referenceRecordKey(objectName, id)) ? undefined : 'pending' as const),
    { ask },
  );
  let state = answering();

  return {
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    current: () => state,
  };
}
