/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { createContext, useContext, useEffect, useRef } from 'react';

/** The rows a part shows, and the size of the whole list when it is known. */
export interface RelatedRows {
  rows: readonly unknown[];
  total?: number | null;
}

/**
 * One part of a record page that shows related records (objectstack#45359): a
 * related list, a card, a rail, a line grid.
 */
export interface RelatedReader {
  /**
   * The lists the part shows from their first row, and how many rows of each:
   * the page asks for that many. None for a part that asks its own question.
   */
  windows(): ReadonlyArray<{ object: string; field: string; top: number }>;
  /**
   * Read again what the part shows, drawing nothing. Answers the objects whose
   * records differ from the ones shown; a read that fails says nothing about
   * them, so it names none. A part that failed to load names its object once a
   * read succeeds. What no other part shows (a tab's number, a footer's totals,
   * the attachments) takes its new answer itself and names none
   * (objectstack#45464).
   */
  readAgain(): Promise<readonly string[]>;
}

/** The parts of one record page that show related records. */
export interface RelatedReaders {
  /** A part is mounted. Call the result when it is gone. */
  add(reader: RelatedReader): () => void;
  /** The most rows a mounted part shows of a list, from its first one; 0 for none. */
  windowOf(object: string, field: string): number;
  /**
   * Ask every part, or those that show a list of `object` from its first row.
   * Answers the objects to tell the page of, each once.
   */
  readAgain(object?: string): Promise<string[]>;
}

/** A fresh registry: one per record page. */
export function createRelatedReaders(): RelatedReaders {
  const readers = new Set<RelatedReader>();
  return {
    add(reader) {
      readers.add(reader);
      return () => {
        readers.delete(reader);
      };
    },
    windowOf(object, field) {
      let top = 0;
      for (const reader of readers) {
        for (const shown of reader.windows()) {
          if (shown.object === object && shown.field === field) top = Math.max(top, shown.top);
        }
      }
      return top;
    },
    async readAgain(object) {
      const asked = Array.from(readers).filter((reader) => !object || reader.windows().some((shown) => shown.object === object));
      const answers = await Promise.all(asked.map((reader) => reader.readAgain().catch(() => [])));
      return Array.from(new Set(answers.flat()));
    },
  };
}

/** The registry of the record page a part is drawn on. Null outside one. */
export const RelatedReadersContext = createContext<RelatedReaders | null>(null);

/** Register the calling part with its record page for as long as it is mounted. */
export function useRelatedReader(reader: RelatedReader): void {
  const readers = useContext(RelatedReadersContext);
  const readerRef = useRef(reader);
  useEffect(() => {
    readerRef.current = reader;
  });
  useEffect(
    () => readers?.add({
      windows: () => readerRef.current.windows(),
      readAgain: () => readerRef.current.readAgain(),
    }),
    [readers],
  );
}

type Values = Record<string, unknown>;
// A value inside a data row, not a config bag (`isConfigBag`).
const isValues = (value: unknown): value is Values => !!value && typeof value === 'object' && !Array.isArray(value);

function sameValue(shown: unknown, read: unknown): boolean {
  if (Object.is(shown, read) || (shown == null && read == null)) return true;
  if (Array.isArray(shown) && Array.isArray(read)) {
    return shown.length === read.length && shown.every((value, i) => sameValue(value, read[i]));
  }
  if (isValues(shown) && isValues(read)) {
    return Object.keys(shown).every((key) => !(key in read) || sameValue(shown[key], read[key]));
  }
  // The same reference, resolved to its record on one side only.
  if (isValues(shown) && 'id' in shown) return read != null && String(shown.id) === String(read);
  if (isValues(read) && 'id' in read) return shown != null && String(read.id) === String(shown);
  return false;
}

/**
 * Do two answers show the same list? Two reads of one list may carry different
 * fields and resolve different references, so a row is compared on what both
 * answers carry.
 */
export function sameRelatedRows(shown: RelatedRows, read: RelatedRows): boolean {
  if (shown.total != null && read.total != null && shown.total !== read.total) return false;
  return sameValue(shown.rows, read.rows);
}
