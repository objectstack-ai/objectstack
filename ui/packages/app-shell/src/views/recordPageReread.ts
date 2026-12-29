/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The record page reads its record again when something was written on the
 * server that nobody refreshes the page for: the assistant's turn beside it is
 * over, or an approved write has run (objectstack#44608).
 *
 * - The record and the related lists the page asked when it opened are read
 *   first, in the one request the open uses. The rest of the page (its locks,
 *   approvals, streams) reads again only when the record differs, and takes
 *   that answer instead of reading the record a second time. A turn that
 *   changed nothing costs one request and moves nothing.
 * - When the record is the same, each part that shows related records compares
 *   what it shows with that answer (objectstack#45359), and only the objects
 *   that differ are said on the bus. A part the request cannot answer (a list
 *   the reader sorted, filtered or scrolled on, a line grid) sends its own
 *   query again to compare. So does every part over a source that has no such
 *   request; the record is then read alone.
 * - The record's comments, activity and attachments that the page shows ride the
 *   same request (objectstack#45464), whether or not the record differs. Over a
 *   source that has no such request the comments and activity stay as they are.
 * - Nothing is read while an edit is under way on the page, from the editor's
 *   opening until its save has settled: the save then goes out on the version
 *   the reader saw, and the server's 409 asks. The read follows the edit.
 * - A change of the record said on the bus meanwhile makes the page read by
 *   itself, so a read of here that is out or waiting is dropped.
 * - One round a turn, and none in a hidden tab (`useRereadAsked`).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { RELATED_TAB_WINDOW } from '@object-ui/plugin-detail/core';
import {
  classifyLoadError,
  createOpenRowEdits,
  createRelatedReaders,
  dataChangeMatches,
  notifyDataChanged,
  subscribeDataChanges,
  useRereadAsked,
  type OpenRowEdits,
  type RelatedReaders,
} from '@object-ui/react';
import type { RecordPagePayload, RecordPageRequest } from '@object-ui/types';
import {
  recordAttachmentsCountField,
  recordPageRequestOf,
  seedRecordPageAttachments,
  seedRecordPageRelatedLists,
  type RecordPageRelatedList,
  type RecordPageStreamsAsk,
} from './recordPagePayload.js';

export interface RecordPageRereadOptions {
  /** The page shows a record it reads by itself. */
  enabled: boolean;
  dataSource: {
    findOne?: (object: string, id: string, params?: { $expand: string[] }) => Promise<unknown>;
    getRecordPage?: (object: string, id: string, request: RecordPageRequest) => Promise<RecordPagePayload | null>;
  } | null | undefined;
  objectName: string | undefined;
  recordId: string | undefined;
  /** The relations the page's record read expands, as a JSON list. */
  expand: string;
  /** The related lists the page asks with its record; null when it asks no page request. */
  relatedLists: () => RecordPageRelatedList[] | null;
  /** The comments and activity the page shows, as the request asks them; null when it shows none. */
  streams: () => RecordPageStreamsAsk | null;
  /**
   * The answer to those `streams`, for the page's feed to take where it differs
   * from what the feed took last. With `pageRefreshes` the page is about to read
   * again, and its feed takes this answer instead of asking.
   */
  takeStreams: (page: RecordPagePayload, streams: RecordPageStreamsAsk, pageRefreshes: boolean) => void;
  /** Whether the page draws the record's attachments, or their number. */
  attachments: () => boolean;
  /** The record the page holds now; null when it holds none. */
  held: unknown;
  /** Read the page again, its record and everything that depends on it. */
  refreshPage: () => void;
}

export interface RecordPageReread {
  /** The page's open edits, for its `OpenRowEditsContext`. */
  rowEdits: OpenRowEdits;
  /** The page's parts that show related records, for its `RelatedReadersContext`. */
  relatedReaders: RelatedReaders;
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
  const [relatedReaders] = useState(createRelatedReaders);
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
    // Each list is asked for the rows its parts show, up to what one request
    // answers (the tab's window).
    const lists = typeof dataSource.getRecordPage !== 'function' ? null : optionsRef.current.relatedLists()?.map((list) => {
      const shown = relatedReaders.windowOf(list.object, list.field);
      return shown > list.top && shown <= RELATED_TAB_WINDOW ? { ...list, top: shown } : list;
    }) ?? null;
    const streams = optionsRef.current.streams();
    // All the rows an open panel shows, or one for the number alone.
    const attachments = lists && optionsRef.current.attachments()
      ? Math.max(1, relatedReaders.windowOf('sys_attachment', recordAttachmentsCountField(object)))
      : undefined;
    let page: RecordPagePayload | null = null;
    let read: unknown;
    try {
      if (lists) {
        page = await dataSource.getRecordPage!(object, id, recordPageRequestOf({
          expand: relations, related: lists, explain: [], fieldAccess: false, approvals: false,
          ...streams, ...(attachments ? { attachments } : {}),
        }));
        read = page?.record ?? null;
      } else {
        read = await (relations.length > 0 ? dataSource.findOne(object, id, { $expand: relations }) : dataSource.findOne(object, id));
      }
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
    const same = JSON.stringify(read ?? null) === JSON.stringify(optionsRef.current.held ?? null);
    if (page && streams) optionsRef.current.takeStreams(page, streams, !same);
    if (page && attachments) seedRecordPageAttachments(Promise.resolve(page), object, id, attachments);
    if (same) {
      if (page && lists) seedRecordPageRelatedLists(page, id, lists);
      const changed = await relatedReaders.readAgain();
      if (run !== runRef.current || changed.length === 0) return;
      if (rowEdits.has()) {
        dueRef.current = true;
        return;
      }
      for (const objectName of changed) notifyDataChanged({ objectName });
      return;
    }
    // What the refresh below does not read: no list of the page is the attachments'.
    if (attachments) void relatedReaders.readAgain('sys_attachment');
    readRef.current = read && typeof read === 'object'
      ? { key: readKeyOf(object, id, expand), record: read as Record<string, unknown> }
      : null;
    optionsRef.current.refreshPage();
  }, [rowEdits, relatedReaders]);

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

  return { rowEdits, relatedReaders, takeRead };
}
