/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#48103 — a restore is an entry of the 动态 stream, and the
 * stream's number is that of the entries the reader is shown.
 *
 * The ledger writes one `restore` row per restored record and it carries no
 * values, so the rule that leaves out an entry with no change to draw left it
 * out too. That rule stands for every other action, and the stream's number
 * follows it: an entry the stream does not draw is not in the number.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';
import { DiscussionContextProvider, RecordContextProvider, SchemaRenderer, toRenderableSchema } from '@object-ui/react';
import type { FeedItem } from '@object-ui/types';
import { DefaultRecordPageContext } from '../defaultRecordPage';
import {
  RecordFieldChangesContext,
  RecordTimelineCountContext,
  RecordTimelineTotalContext,
  auditEntriesToFeedItems,
  filterTimelineStream,
  mergeTimelineStream,
  type AuditEntryLike,
} from '../recordTimelineStream';
import { RecordTimelineCountProbe } from '../renderers/record-activity';
import { buildDefaultTimeline } from '../synth/buildDefaultPageSchema';
import '../index';

afterEach(cleanup);

const at = (minute: number) => new Date(Date.UTC(2026, 9, 1, 0, minute)).toISOString();
const labels = { unknownUser: 'Unknown' };
const status = [{ field: 'status', label: 'Status', from: 'a', to: 'b' }];

const created: FeedItem = { id: 'a-created', type: 'field_change', actor: 'Ada', actorId: 'u1', body: 'Created this record', createdAt: at(0), activityType: 'created' } as FeedItem;
const deleted: FeedItem = { id: 'a-deleted', type: 'field_change', actor: 'Ada', actorId: 'u1', body: 'Deleted this record', createdAt: at(20), activityType: 'deleted' } as FeedItem;
const updated: FeedItem = { id: 'a-updated', type: 'field_change', actor: 'Ada', actorId: 'u1', body: 'Updated this record', createdAt: at(10), activityType: 'updated' } as FeedItem;

const createRow: AuditEntryLike = { id: 'l-create', action: 'create', user_id: 'u1', user_name: 'Ada', created_at: at(0), changes: status };
/** An update this reader is served no change of: the enriched entry has none. */
const hiddenUpdate: AuditEntryLike = { id: 'l-hidden', action: 'update', user_id: 'u1', user_name: 'Ada', created_at: at(10) };
const deleteRow: AuditEntryLike = { id: 'l-delete', action: 'delete', user_id: 'u1', user_name: 'Ada', created_at: at(20), changes: status };
const restoreRow: AuditEntryLike = { id: 'l-restore', action: 'restore', user_id: 'u2', user_name: 'Grace', created_at: at(30) };

const idsOf = (items: readonly FeedItem[]) => items.map((item) => item.id);

describe('objectstack#48103 — a restore is an entry of its own', () => {
  it('stands newest, after the deletion it undid, with who and when', () => {
    const stream = mergeTimelineStream([created, deleted], auditEntriesToFeedItems([restoreRow, deleteRow, createRow], labels));
    expect(idsOf(stream)).toEqual(['audit:l-restore', 'a-deleted', 'a-created']);
    expect(stream[0]).toMatchObject({ actor: 'Grace', createdAt: at(30) });
  });

  it('is an event, as the deletion is, and never a field change', () => {
    const stream = mergeTimelineStream([created, deleted], auditEntriesToFeedItems([restoreRow, deleteRow, createRow], labels));
    expect(idsOf(filterTimelineStream(stream, 'activity'))).toEqual(['audit:l-restore', 'a-deleted', 'a-created']);
    expect(idsOf(filterTimelineStream(stream, 'changes'))).toEqual(['audit:l-delete', 'audit:l-create']);
  });

  it('alone, it makes no update step aside: it says nothing about the fields', () => {
    expect(idsOf(mergeTimelineStream([updated], auditEntriesToFeedItems([restoreRow], labels)))).toEqual(['audit:l-restore', 'a-updated']);
  });

  it('CONTROL — every other entry with no change to draw stays undrawn', () => {
    const actions = ['create', 'update', 'delete', 'read', 'export', 'import', 'login', 'config_change', 'action_invocation', undefined];
    const rows = actions.map((action, i): AuditEntryLike => ({ id: `n${i}`, action, user_id: 'u1', user_name: 'Ada', created_at: at(i) }));
    expect(auditEntriesToFeedItems(rows, labels)).toEqual([]);
    expect(mergeTimelineStream([], auditEntriesToFeedItems(rows, labels))).toEqual([]);
  });
});

/** The default page's 动态 block drawn in full, on a project named Apollo. */
function mountStream({ feed, ledger, total }: { feed: FeedItem[]; ledger: AuditEntryLike[] | null; total: number | 'reading' | null }) {
  const reported = vi.fn();
  const view = render(
    <RecordContextProvider
      objectName="project"
      recordId="p1"
      data={{ id: 'p1', name: 'Apollo' }}
      objectSchema={{ name: 'project', label: 'Project', nameField: 'name', fields: { name: { type: 'text', label: 'Name' } } } as any}
    >
      <DefaultRecordPageContext.Provider value>
        <DiscussionContextProvider items={feed as any[]} loading={false}>
          <RecordFieldChangesContext.Provider value={ledger && auditEntriesToFeedItems(ledger, labels)}>
            <RecordTimelineTotalContext.Provider value={total}>
              <RecordTimelineCountContext.Provider value={reported}>
                <SchemaRenderer schema={toRenderableSchema(buildDefaultTimeline())} />
              </RecordTimelineCountContext.Provider>
            </RecordTimelineTotalContext.Provider>
          </RecordFieldChangesContext.Provider>
        </DiscussionContextProvider>
      </DefaultRecordPageContext.Provider>
    </RecordContextProvider>,
  );
  return { ...view, reported };
}

const rowsOf = (container: HTMLElement) => container.querySelectorAll('[data-stream-row]');

describe('objectstack#48103 — the restore as the stream draws it', () => {
  it('reads who restored which record, in one line', async () => {
    const { container } = mountStream({ feed: [created, deleted], ledger: [restoreRow, deleteRow, createRow], total: 2 });
    await waitFor(() => expect(rowsOf(container)).toHaveLength(3));
    const text = rowsOf(container)[0].textContent ?? '';
    expect(text).toContain('Grace');
    expect(text).toContain('Project "Apollo" restored');
  });
});

describe('objectstack#48103 — the number is that of the entries the reader is shown', () => {
  const probe = (feed: FeedItem[], ledger: AuditEntryLike[] | null, total: number | 'reading' | null) => {
    const onCount = vi.fn();
    render(
      <DiscussionContextProvider items={feed as any[]} loading={false}>
        <RecordFieldChangesContext.Provider value={ledger && auditEntriesToFeedItems(ledger, labels)}>
          <RecordTimelineTotalContext.Provider value={total}>
            <RecordTimelineCountProbe nodes={[buildDefaultTimeline()]} onCount={onCount} />
          </RecordTimelineTotalContext.Provider>
        </RecordFieldChangesContext.Provider>
      </DiscussionContextProvider>,
    );
    return onCount;
  };

  // [case, activity served, ledger served, the server's count, entries shown]
  const cases: Array<[string, FeedItem[], AuditEntryLike[], number, number]> = [
    ['an update the reader is served no change of', [created], [hiddenUpdate, createRow], 2, 1],
    ['a restored record', [created, deleted], [restoreRow, deleteRow, createRow], 2, 3],
    ['both at once', [created, deleted], [restoreRow, deleteRow, hiddenUpdate, createRow], 3, 3],
    ['an update that changed nothing to draw, whose activity row stands for it', [created, updated], [hiddenUpdate], 2, 2],
    ['CONTROL — every change served', [created, updated], [{ ...hiddenUpdate, changes: status }, createRow], 2, 2],
  ];
  it.each(cases)('%s', async (_name, feed, ledger, served, shown) => {
    const { container, reported } = mountStream({ feed, ledger, total: served });
    await waitFor(() => expect(reported).toHaveBeenLastCalledWith(shown));
    expect(rowsOf(container)).toHaveLength(shown);
    cleanup();
    const onCount = probe(feed, ledger, served);
    await waitFor(() => expect(onCount).toHaveBeenLastCalledWith(shown));
  });

  it('a page that holds only the newest of the stream corrects the server\'s count, and keeps it', async () => {
    const { reported } = mountStream({ feed: [created], ledger: [hiddenUpdate, createRow], total: 341 });
    await waitFor(() => expect(reported).toHaveBeenLastCalledWith(340));
  });

  it('a create whose values the reader is not served keeps its place: its activity row is drawn for it', async () => {
    const { container, reported } = mountStream({ feed: [created], ledger: [{ ...createRow, changes: undefined }], total: 1 });
    await waitFor(() => expect(reported).toHaveBeenLastCalledWith(1));
    expect(rowsOf(container)).toHaveLength(1);
  });

  it('CONTROL — with no ledger read, the server\'s count stands', async () => {
    const onCount = probe([created], null, 2);
    await waitFor(() => expect(onCount).toHaveBeenLastCalledWith(2));
  });
});

describe("objectstack#48131 — while the host reads the field changes, the stream names no number", () => {
  it('the probe and the stream drawn in full both report it unknown, not the rows held', async () => {
    const onCount = vi.fn();
    render(
      <DiscussionContextProvider items={[created, updated] as any[]} loading={false}>
        <RecordTimelineTotalContext.Provider value="reading">
          <RecordTimelineCountProbe nodes={[buildDefaultTimeline()]} onCount={onCount} />
        </RecordTimelineTotalContext.Provider>
      </DiscussionContextProvider>,
    );
    await waitFor(() => expect(onCount).toHaveBeenCalled());
    expect(onCount.mock.calls.every(([count]) => count === null)).toBe(true);
    cleanup();

    const { container, reported } = mountStream({ feed: [created, updated], ledger: null, total: 'reading' });
    // The entries it holds are drawn all the same.
    await waitFor(() => expect(rowsOf(container)).toHaveLength(2));
    expect(reported).toHaveBeenCalled();
    expect(reported.mock.calls.every(([count]) => count === null)).toBe(true);
  });
});
