/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39085 — the list page's comments column, its read
 * (`useViewCommentThreads`): one threads request per page, keyed on the
 * list's scope and the column's filter by content; 「加载更多」 appends the
 * next page; a comment write announced re-reads the pages loaded so far in
 * one request; a filter the list cannot lower reads nothing; each refusal
 * maps to the column state that names it; an answer to a superseded request
 * is dropped.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, act, waitFor, cleanup } from '@testing-library/react';
import { notifyDataChanged } from '@object-ui/react';
import { DEFAULT_COMMENT_THREAD_FILTER, type CommentThreadFilter } from '@object-ui/plugin-detail';
import type { ListEffectiveFilter } from '@object-ui/plugin-list';
import {
  useViewCommentThreads,
  viewCommentThreadOf,
  viewCommentsStateOfError,
} from './useViewCommentThreads';

afterEach(() => cleanup());

function served(id: string, over: Record<string, unknown> = {}) {
  return {
    comment: { id, body: `body ${id}`, author_id: 'u2', author_name: 'Grace', created_at: '2026-12-02T09:00:00Z', is_resolved: false, ...over },
    record: { id: `rec-${id}`, name: `Record ${id}` },
    replyCount: 1,
    repliers: [{ id: 'u3', name: null, avatarUrl: null }],
  };
}

type Props = { scope: ListEffectiveFilter | null; filter: CommentThreadFilter };

function mountHook(queryCommentThreads: (...args: any[]) => Promise<any>, initial: Partial<Props> = {}) {
  const dataSource = { queryCommentThreads: vi.fn(queryCommentThreads) } as any;
  const hook = renderHook(
    ({ scope, filter }: Props) => useViewCommentThreads({
      dataSource,
      objectName: 'account',
      scope,
      filter,
      viewerId: 'u1',
      unknownName: 'Unknown',
    }),
    { initialProps: { scope: { kind: 'filter', filter: { status: 'open' } }, filter: DEFAULT_COMMENT_THREAD_FILTER, ...initial } as Props },
  );
  return { ...hook, door: dataSource.queryCommentThreads };
}

describe('objectstack#39085 — useViewCommentThreads', () => {
  it('reads the first page once with the scope and the filter, and draws its threads', async () => {
    const { result, door } = mountHook(async () => ({ threads: [served('c1'), served('c2')], nextCursor: null }));

    expect(result.current.state).toBe('loading');
    await waitFor(() => expect(result.current.state).toBe('ready'));
    expect(result.current.threads.map((t) => t.id)).toEqual(['c1', 'c2']);
    expect(result.current.hasMore).toBe(false);
    expect(door).toHaveBeenCalledTimes(1);
    expect(door).toHaveBeenCalledWith({ object: 'account', filter: { status: 'open' }, limit: 25 });
  });

  it('reads nothing until the list reports, and nothing for a filter it cannot lower', async () => {
    const { result, door, rerender } = mountHook(async () => ({ threads: [], nextCursor: null }), { scope: null });
    expect(result.current.state).toBe('loading');

    rerender({ scope: { kind: 'unlowerable' }, filter: DEFAULT_COMMENT_THREAD_FILTER });
    expect(result.current.state).toBe('unscoped');
    await act(async () => {});
    expect(door).not.toHaveBeenCalled();
  });

  it('re-reads from the first page when the scope or the toggles change, and not for an equal scope', async () => {
    const { result, door, rerender } = mountHook(async () => ({ threads: [served('c1')], nextCursor: null }));
    await waitFor(() => expect(result.current.state).toBe('ready'));

    rerender({ scope: { kind: 'filter', filter: { status: 'open' } }, filter: DEFAULT_COMMENT_THREAD_FILTER });
    await act(async () => {});
    expect(door).toHaveBeenCalledTimes(1);

    rerender({ scope: { kind: 'filter', filter: { status: 'won' } }, filter: DEFAULT_COMMENT_THREAD_FILTER });
    await waitFor(() => expect(door).toHaveBeenCalledTimes(2));
    expect(door.mock.calls[1][0]).toEqual({ object: 'account', filter: { status: 'won' }, limit: 25 });

    rerender({ scope: { kind: 'filter', filter: { status: 'won' } }, filter: { showResolved: true, onlyMine: true } });
    await waitFor(() => expect(door).toHaveBeenCalledTimes(3));
    expect(door.mock.calls[2][0]).toEqual({ object: 'account', filter: { status: 'won' }, showResolved: true, onlyMine: true, limit: 25 });
  });

  it('appends the next page on load more, each thread once', async () => {
    const door = vi.fn()
      .mockResolvedValueOnce({ threads: [served('c1'), served('c2')], nextCursor: 'p2' })
      .mockResolvedValueOnce({ threads: [served('c2'), served('c3')], nextCursor: null });
    const { result } = mountHook(door);
    await waitFor(() => expect(result.current.hasMore).toBe(true));

    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.threads.map((t) => t.id)).toEqual(['c1', 'c2', 'c3']));
    expect(result.current.hasMore).toBe(false);
    expect(door).toHaveBeenCalledTimes(2);
    expect(door.mock.calls[1][0]).toMatchObject({ cursor: 'p2', limit: 25 });
  });

  it('marks a failed next page for the load-more control to ask again', async () => {
    const door = vi.fn()
      .mockResolvedValueOnce({ threads: [served('c1')], nextCursor: 'p2' })
      .mockRejectedValueOnce(Object.assign(new Error('boom'), { httpStatus: 500 }));
    const { result } = mountHook(door);
    await waitFor(() => expect(result.current.hasMore).toBe(true));

    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.loadMoreFailed).toBe(true));
    expect(result.current.state).toBe('ready');
    expect(result.current.threads.map((t) => t.id)).toEqual(['c1']);
  });

  it('re-reads the pages loaded so far in one request when a comment write is announced', async () => {
    const page = Array.from({ length: 30 }, (_, i) => served(`c${i}`));
    const door = vi.fn()
      .mockResolvedValueOnce({ threads: page.slice(0, 25), nextCursor: 'p2' })
      .mockResolvedValueOnce({ threads: page.slice(25), nextCursor: null })
      .mockResolvedValueOnce({ threads: [{ ...page[0], replyCount: 2 }, ...page.slice(1)], nextCursor: null });
    const { result } = mountHook(door);
    await waitFor(() => expect(result.current.hasMore).toBe(true));
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.threads).toHaveLength(30));

    act(() => notifyDataChanged({ objectName: 'sys_comment', recordId: 'c0' }));
    await waitFor(() => expect(result.current.threads[0].replyCount).toBe(2));
    expect(door).toHaveBeenCalledTimes(3);
    expect(door.mock.calls[2][0]).toEqual({ object: 'account', filter: { status: 'open' }, limit: 30 });
  });

  it('keeps the cards held past the re-read ceiling, and their cursor, when a comment write is announced', async () => {
    const all = Array.from({ length: 60 }, (_, i) => served(`c${i}`));
    const door = vi.fn()
      .mockResolvedValue({ threads: [], nextCursor: null })
      .mockResolvedValueOnce({ threads: all.slice(0, 25), nextCursor: 'p2' })
      .mockResolvedValueOnce({ threads: all.slice(25, 50), nextCursor: 'p3' })
      .mockResolvedValueOnce({ threads: all.slice(50, 60), nextCursor: 'p4' })
      .mockResolvedValueOnce({ threads: [{ ...all[0], replyCount: 5 }, ...all.slice(1, 50)], nextCursor: 'fresh' });
    const { result } = mountHook(door);
    await waitFor(() => expect(result.current.hasMore).toBe(true));
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.threads).toHaveLength(50));
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.threads).toHaveLength(60));

    act(() => notifyDataChanged({ objectName: 'sys_comment', recordId: 'c55' }));
    await waitFor(() => expect(result.current.threads[0].replyCount).toBe(5));
    expect(door.mock.calls[3][0]).toMatchObject({ limit: 50 });
    expect(door.mock.calls[3][0].cursor).toBeUndefined();
    expect(result.current.threads.map((t) => t.id)).toEqual(all.map((t) => t.comment.id));
    // The next page still follows the last card held.
    act(() => result.current.loadMore());
    await waitFor(() => expect(door).toHaveBeenCalledTimes(5));
    expect(door.mock.calls[4][0]).toMatchObject({ cursor: 'p4' });
  });

  it('keeps the cards on screen when a re-read fails', async () => {
    const door = vi.fn()
      .mockResolvedValueOnce({ threads: [served('c1'), served('c2')], nextCursor: null })
      .mockRejectedValueOnce(Object.assign(new Error('down'), { httpStatus: 503 }));
    const { result } = mountHook(door);
    await waitFor(() => expect(result.current.state).toBe('ready'));

    act(() => notifyDataChanged({ objectName: 'sys_comment' }));
    await waitFor(() => expect(door).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(result.current.state).toBe('ready');
    expect(result.current.threads.map((t) => t.id)).toEqual(['c1', 'c2']);
  });

  it('releases a load-more that a failed re-read superseded', async () => {
    let releaseMore: (v: unknown) => void = () => {};
    const door = vi.fn()
      .mockResolvedValueOnce({ threads: [served('c1')], nextCursor: 'p2' })
      .mockImplementationOnce(() => new Promise((resolve) => { releaseMore = resolve; }))
      .mockRejectedValueOnce(Object.assign(new Error('down'), { httpStatus: 503 }))
      .mockResolvedValue({ threads: [served('c2')], nextCursor: null });
    const { result } = mountHook(door);
    await waitFor(() => expect(result.current.hasMore).toBe(true));
    act(() => result.current.loadMore());
    expect(result.current.loadingMore).toBe(true);

    act(() => notifyDataChanged({ objectName: 'sys_comment' }));
    await waitFor(() => expect(result.current.loadingMore).toBe(false));
    releaseMore({ threads: [served('c9')], nextCursor: null });
    await act(async () => {});
    expect(result.current.threads.map((t) => t.id)).toEqual(['c1']);
    expect(result.current.hasMore).toBe(true);
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.threads.map((t) => t.id)).toEqual(['c1', 'c2']));
  });

  it('drops the answer to a superseded request', async () => {
    let releaseFirst: (value: unknown) => void = () => {};
    const door = vi.fn()
      .mockImplementationOnce(() => new Promise((resolve) => { releaseFirst = resolve; }))
      .mockResolvedValueOnce({ threads: [served('won')], nextCursor: null });
    const { result, rerender } = mountHook(door);

    rerender({ scope: { kind: 'filter', filter: { status: 'won' } }, filter: DEFAULT_COMMENT_THREAD_FILTER });
    await waitFor(() => expect(result.current.threads.map((t) => t.id)).toEqual(['won']));
    await act(async () => releaseFirst({ threads: [served('open')], nextCursor: null }));
    expect(result.current.threads.map((t) => t.id)).toEqual(['won']);
  });

  it('answers a refused read with the state that names it, and retries a failed one', async () => {
    const door = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error('down'), { httpStatus: 503 }))
      .mockResolvedValueOnce({ threads: [served('c1')], nextCursor: null });
    const { result } = mountHook(door);
    await waitFor(() => expect(result.current.state).toBe('failed'));

    act(() => result.current.retry());
    await waitFor(() => expect(result.current.state).toBe('ready'));
    expect(door).toHaveBeenCalledTimes(2);
  });

  it('is unavailable where the data source has no threads door', () => {
    const { result } = renderHook(() => useViewCommentThreads({
      dataSource: { find: vi.fn() } as any,
      objectName: 'account',
      scope: { kind: 'filter', filter: undefined },
      filter: DEFAULT_COMMENT_THREAD_FILTER,
      viewerId: 'u1',
      unknownName: 'Unknown',
    }));
    expect(result.current.state).toBe('unavailable');
  });
});

describe('objectstack#39085 — viewCommentsStateOfError', () => {
  it.each([
    [{ httpStatus: 403, code: 'FEEDS_DISABLED' }, 'denied'],
    [{ httpStatus: 403, code: 'PERMISSION_DENIED' }, 'denied'],
    [{ httpStatus: 401 }, 'denied'],
    [{ httpStatus: 400, code: 'INVALID_FILTER' }, 'unscoped'],
    [{ httpStatus: 400, code: 'VALIDATION_ERROR' }, 'unscoped'],
    [{ httpStatus: 404 }, 'unavailable'],
    [{ httpStatus: 501 }, 'unavailable'],
    [{ httpStatus: 404, code: 'OBJECT_NOT_FOUND' }, 'failed'],
    [{ httpStatus: 500 }, 'failed'],
    [new TypeError('Failed to fetch'), 'failed'],
  ] as const)('%o → %s', (err, state) => {
    expect(viewCommentsStateOfError(err)).toBe(state);
  });
});

describe('objectstack#39085 — viewCommentThreadOf', () => {
  it('maps the row the way the record page maps its own', () => {
    const item = viewCommentThreadOf(
      served('c1', { author_id: 'u1', is_resolved: true, resolved_by: 'u9', mentions: '["u1"]', is_edited: true }) as any,
      'u1',
      'Unknown',
    );
    expect(item).toMatchObject({
      id: 'c1',
      recordId: 'rec-c1',
      recordName: 'Record c1',
      replyCount: 1,
      repliers: [{ id: 'u3', name: 'Unknown', avatarUrl: undefined }],
      comment: {
        id: 'c1',
        type: 'comment',
        actor: 'Grace',
        body: 'body c1',
        authoredByViewer: true,
        mentionsViewer: true,
        edited: true,
        resolved: true,
        resolvedById: 'u9',
      },
    });
  });

  it('skips a row with no id', () => {
    expect(viewCommentThreadOf(served('') as any, 'u1', 'Unknown')).toBeNull();
  });
});
