/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The record page reads its record again when something was written on the
 * server that nobody refreshes the page for: the assistant's turn beside it is
 * over, or an approved write has run (objectstack#44608).
 *
 * - The record is read first, alone. The rest of the page (its lists, locks,
 *   approvals, streams) reads again only when the record differs, and takes
 *   that answer instead of reading the record a second time. A turn that
 *   changed nothing costs one request and moves nothing.
 * - Nothing is read while an edit is under way on the page, from the editor's
 *   opening until its save has settled: the save then goes out on the version
 *   the reader saw, and the server's 409 asks. The read follows the edit.
 * - A change of the record said on the bus meanwhile makes the page read by
 *   itself, so a read of here that is out or waiting is dropped.
 * - One round a turn, and none in a hidden tab (`useRereadAsked`).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  classifyLoadError,
  createOpenRowEdits,
  dataChangeMatches,
  subscribeDataChanges,
  useRereadAsked,
  type OpenRowEdits,
} from '@object-ui/react';

export interface RecordPageRereadOptions {
  /** The page shows a record it reads by itself. */
  enabled: boolean;
  dataSource: { findOne?: (object: string, id: string, params?: { $expand: string[] }) => Promise<unknown> } | null | undefined;
  objectName: string | undefined;
  recordId: string | undefined;
  /** The relations the page's record read expands, as a JSON list. */
  expand: string;
  /** The record the page holds now; null when it holds none. */
  held: unknown;
  /** Read the page again, its record and everything that depends on it. */
  refreshPage: () => void;
}

export interface RecordPageReread {
  /** The page's open edits, for its `OpenRowEditsContext`. */
  rowEdits: OpenRowEdits;
  /**
   * Asked by each of the page's own loads: the record just read here, when it
   * is what made the page load. A load covers whatever was out or waiting here.
   */
  takeRead: (objectName: string, recordId: string, expand: string) => Record<string, unknown> | null;
}

const readKeyOf = (objectName: string, recordId: string, expand: string) => JSON.stringify([objectName, recordId, expand]);

export function useRecordPageReread(options: RecordPageRereadOptions): RecordPageReread {
  const { enabled, objectName, recordId } = options;
  const [rowEdits] = useState(() => createOpenRowEdits({ ofRecordPage: true }));
  const optionsRef = useRef(options);
  useEffect(() => { optionsRef.current = options; });
  // The newest read's number. Moving it drops the read that is out.
  const runRef = useRef(0);
  const dueRef = useRef(false);
  const readRef = useRef<{ key: string; record: Record<string, unknown> } | null>(null);

  const reread = useCallback(async () => {
    const { dataSource, objectName: object, recordId: id, expand } = optionsRef.current;
    if (!object || !id || !dataSource?.findOne) return;
    if (rowEdits.has()) {
      dueRef.current = true;
      return;
    }
    const run = ++runRef.current;
    const relations: string[] = JSON.parse(expand);
    let read: unknown;
    try {
      read = await (relations.length > 0 ? dataSource.findOne(object, id, { $expand: relations }) : dataSource.findOne(object, id));
    } catch (err) {
      // A refusal is an answer about the record. Any other failure says nothing
      // about it, and what the page shows stands.
      if (run === runRef.current && classifyLoadError(err) === 'forbidden') optionsRef.current.refreshPage();
      return;
    }
    if (run !== runRef.current) return;
    if (rowEdits.has()) {
      dueRef.current = true;
      return;
    }
    if (JSON.stringify(read ?? null) === JSON.stringify(optionsRef.current.held ?? null)) return;
    readRef.current = read && typeof read === 'object'
      ? { key: readKeyOf(object, id, expand), record: read as Record<string, unknown> }
      : null;
    optionsRef.current.refreshPage();
  }, [rowEdits]);

  useRereadAsked(() => { void reread(); }, enabled);

  useEffect(() => rowEdits.onClose(() => {
    if (!dueRef.current || rowEdits.has()) return;
    dueRef.current = false;
    void reread();
  }), [rowEdits, reread]);

  const drop = useCallback(() => {
    runRef.current += 1;
    dueRef.current = false;
  }, []);
  // Dropped as the change is said, before an edit that closes with it can ask.
  useEffect(() => {
    if (!objectName || !recordId) return;
    const stop = subscribeDataChanges((change) => {
      if (dataChangeMatches(change, objectName, recordId)) drop();
    });
    return () => {
      stop();
      drop();
    };
  }, [objectName, recordId, drop]);

  const takeRead = useCallback<RecordPageReread['takeRead']>((object, id, expand) => {
    const read = readRef.current;
    readRef.current = null;
    drop();
    return read?.key === readKeyOf(object, id, expand) ? read.record : null;
  }, [drop]);

  return { rowEdits, takeRead };
}
