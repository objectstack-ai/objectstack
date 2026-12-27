/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * The record discussion unit, mounted for two records on one page: each mount
 * keeps its own rows, its own read verdict and its own writes. The record
 * page's own suites (`RecordDetailView.*`) pin what one mount does on the page;
 * this file pins what the page could not show, that a second mount shares
 * nothing with the first, and that a mount reads nothing until its host asks.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, act, waitFor, cleanup } from '@testing-library/react';
import { MetadataCtx } from '@object-ui/react';
import type { FeedItem } from '@object-ui/types';

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  }),
}));

import { useRecordDiscussion, type RecordDiscussionInput } from './useRecordDiscussion';

const OBJECT_NAME = 'account';

/** `sys_comment` rows, by the record they are stored under. */
const ROWS: Record<string, Array<Record<string, unknown>>> = {
  a: [
    { id: 'a-1', thread_id: `${OBJECT_NAME}:a`, author_id: 'u2', author_name: 'Grace', body: 'On A', created_at: '2026-01-01T10:00:00Z' },
  ],
  b: [
    { id: 'b-1', thread_id: `${OBJECT_NAME}:b`, author_id: 'u2', author_name: 'Grace', body: 'On B', created_at: '2026-01-01T11:00:00Z' },
    { id: 'b-2', thread_id: `${OBJECT_NAME}:b`, author_id: 'u1', author_name: 'Ada', body: 'Reply on B', parent_id: 'b-1', created_at: '2026-01-01T11:05:00Z' },
  ],
};

/** A data source over {@link ROWS}; `refuse` names the records whose comment read answers 403. */
function makeDataSource(refuse: readonly string[] = []) {
  return {
    find: vi.fn(async (object: string, query: { $filter?: { thread_id?: string } }) => {
      if (object !== 'sys_comment') return { data: [] };
      const threadId = String(query.$filter?.thread_id ?? '');
      const recordId = threadId.slice(OBJECT_NAME.length + 1);
      if (refuse.includes(recordId)) throw Object.assign(new Error('HTTP 403 Forbidden'), { status: 403 });
      return { data: ROWS[recordId] ?? [] };
    }),
    create: vi.fn(async (_object: string, data: Record<string, unknown>) => data),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => true),
  };
}

const metadata = {
  objects: [],
  loading: false,
  error: null,
  refresh: async () => {},
  invalidate: () => {},
  ensureType: async () => [],
  getItem: async () => null,
  getItemsByType: () => [],
} as any;

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <MetadataCtx.Provider value={metadata}>{children}</MetadataCtx.Provider>
);

function inputFor(dataSource: unknown, recordId: string): RecordDiscussionInput {
  return {
    dataSource,
    objectName: OBJECT_NAME,
    recordId,
    verdictObjectName: undefined,
    currentUser: { id: 'u1', name: 'Ada' },
    feedsEnabled: true,
    objects: [],
    t: ((_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key) as any,
    confirmHandler: async () => true,
    authFetch: vi.fn() as unknown as typeof fetch,
    mentionRosterFor: async () => [],
    verdictsWanted: false,
  };
}

/** Two records' discussions on one page: one component, two mounts of the unit. */
function mountTwo(dataSource: unknown) {
  return renderHook(
    () => ({
      a: useRecordDiscussion(inputFor(dataSource, 'a')),
      b: useRecordDiscussion(inputFor(dataSource, 'b')),
    }),
    { wrapper },
  );
}

const bodies = (items: readonly FeedItem[]) => items.map((item) => item.body);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('useRecordDiscussion — two records on one page share nothing', () => {
  it('reads nothing on mount: the host decides when the comments are read', () => {
    const ds = makeDataSource();
    const { result } = mountTwo(ds);
    expect(ds.find).not.toHaveBeenCalled();
    expect(result.current.a.items).toEqual([]);
    expect(result.current.b.items).toEqual([]);
    expect(result.current.a.key).toBe(`${OBJECT_NAME}:a`);
    expect(result.current.b.key).toBe(`${OBJECT_NAME}:b`);
  });

  it("keeps each record's comments in its own mount", async () => {
    const ds = makeDataSource();
    const { result } = mountTwo(ds);
    await act(async () => {
      await result.current.a.readComments(null);
      await result.current.b.readComments(null);
    });
    expect(bodies(result.current.a.items)).toEqual(['On A']);
    expect(bodies(result.current.b.items)).toEqual(['On B', 'Reply on B']);
    // Each read asked its own record's thread, once.
    const threads = ds.find.mock.calls
      .filter(([object]) => object === 'sys_comment')
      .map(([, query]) => (query as { $filter: { thread_id: string } }).$filter.thread_id);
    expect(threads).toEqual([`${OBJECT_NAME}:a`, `${OBJECT_NAME}:b`]);
    // Reply counts are counted within each record's rows.
    expect(result.current.b.items.find((item) => item.id === 'b-1')?.replyCount).toBe(1);
    expect(result.current.a.items.find((item) => item.id === 'a-1')?.replyCount).toBeUndefined();
  });

  it('records a refused read on that record alone', async () => {
    const ds = makeDataSource(['b']);
    const { result } = mountTwo(ds);
    await act(async () => {
      await result.current.a.readComments(null);
      await result.current.b.readComments(null);
    });
    // An answered read leaves no mark (the panel reads it as answered).
    expect(result.current.a.commentsVerdict).toBeUndefined();
    expect(result.current.b.commentsVerdict).toBe('refused');
    expect(bodies(result.current.a.items)).toEqual(['On A']);
    expect(result.current.b.items).toEqual([]);
  });

  it("writes a reply under its own record and leaves the other mount's rows as they were", async () => {
    const ds = makeDataSource();
    const { result } = mountTwo(ds);
    await act(async () => {
      await result.current.a.readComments(null);
      await result.current.b.readComments(null);
    });
    const before = result.current.b.items;
    expect(result.current.a.onAddReply).toBeDefined();
    await act(async () => {
      await result.current.a.onAddReply!('a-1', 'Answer on A');
    });
    expect(ds.create).toHaveBeenCalledTimes(1);
    expect(ds.create.mock.calls[0][0]).toBe('sys_comment');
    expect(ds.create.mock.calls[0][1]).toMatchObject({ thread_id: `${OBJECT_NAME}:a`, parent_id: 'a-1', body: 'Answer on A' });
    expect(bodies(result.current.a.items)).toEqual(['On A', 'Answer on A']);
    expect(result.current.a.items.find((item) => item.id === 'a-1')?.replyCount).toBe(1);
    expect(result.current.b.items).toBe(before);
  });

  it("merges a host's own rows into the record they were read for", async () => {
    const ds = makeDataSource();
    const { result } = mountTwo(ds);
    await act(async () => {
      await result.current.b.readComments(null);
    });
    const activity: FeedItem = { id: 'act-1', type: 'field_change', actor: 'System', body: 'Stage changed', createdAt: '2026-01-01T11:02:00Z' };
    act(() => {
      result.current.b.mergeRows(`${OBJECT_NAME}:b`, [activity]);
    });
    await waitFor(() => expect(bodies(result.current.b.items)).toEqual(['On B', 'Stage changed', 'Reply on B']));
    expect(result.current.a.items).toEqual([]);
  });
});

describe('useRecordDiscussion — reactions past the deployment page cap', () => {
  /** The deployment's data page size: a read naming no `$top` gets this many rows and `hasMore`. */
  const PAGE_CAP = 2;
  const COMMENTS = [
    { id: 'c-1', thread_id: `${OBJECT_NAME}:a`, author_id: 'u2', author_name: 'Grace', body: 'First', created_at: '2026-01-01T10:00:00Z' },
    { id: 'c-2', thread_id: `${OBJECT_NAME}:a`, author_id: 'u2', author_name: 'Grace', body: 'Second', created_at: '2026-01-01T10:01:00Z' },
  ];
  /** Five reaction rows over the two comments: more than one page holds. */
  const REACTIONS = [
    { id: 'r-1', comment_id: 'c-1', user_id: 'u2', emoji: '👍', created_at: '2026-01-01T10:02:00Z' },
    { id: 'r-2', comment_id: 'c-1', user_id: 'u3', emoji: '👍', created_at: '2026-01-01T10:02:00Z' },
    { id: 'r-3', comment_id: 'c-2', user_id: 'u2', emoji: '🎉', created_at: '2026-01-01T10:03:00Z' },
    { id: 'r-4', comment_id: 'c-2', user_id: 'u1', emoji: '🎉', created_at: '2026-01-01T10:04:00Z' },
    { id: 'r-5', comment_id: 'c-2', user_id: 'u3', emoji: '❤️', created_at: '2026-01-01T10:05:00Z' },
  ];

  type Paging = { $top?: number; $skip?: number; $orderby?: unknown };
  /** A paging data source: `fail` answers a reaction page at that `$skip` with `{ status }`. */
  function makePagedDataSource(fail?: { skip: number; status: number }) {
    const page = (rows: Array<Record<string, unknown>>, query: Paging) => {
      const skip = query.$skip ?? 0;
      const top = query.$top ?? PAGE_CAP;
      if (top > PAGE_CAP) throw Object.assign(new Error('HTTP 400 MAX_RECORDS_EXCEEDED'), { status: 400 });
      const data = rows.slice(skip, skip + top);
      return { data, total: rows.length, hasMore: skip + data.length < rows.length };
    };
    return {
      find: vi.fn(async (object: string, query: Paging) => {
        if (object === 'sys_comment') return page(COMMENTS, query);
        if (object === 'sys_comment_reaction') {
          if (fail && (query.$skip ?? 0) === fail.skip) {
            throw Object.assign(new Error(`HTTP ${fail.status}`), { status: fail.status });
          }
          return page(REACTIONS, query);
        }
        return { data: [] };
      }),
      create: vi.fn(async (_object: string, data: Record<string, unknown>) => data),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => true),
    };
  }

  const reactionsOf = (items: readonly FeedItem[], id: string) =>
    items.find((item) => item.id === id)?.reactions?.map((r) => [r.emoji, r.count, r.reacted]);

  it('shows every reaction, reading each page the first one left', async () => {
    const ds = makePagedDataSource();
    const { result } = renderHook(() => useRecordDiscussion(inputFor(ds, 'a')), { wrapper });
    await act(async () => {
      await result.current.readComments(null);
    });
    await waitFor(() => expect(reactionsOf(result.current.items, 'c-2')).toEqual([['🎉', 2, true], ['❤️', 1, false]]));
    expect(reactionsOf(result.current.items, 'c-1')).toEqual([['👍', 2, false]]);
    const reactionReads = ds.find.mock.calls
      .filter(([object]) => object === 'sys_comment_reaction')
      .map(([, query]) => [(query as Paging).$skip, (query as Paging).$top]);
    expect(reactionReads).toEqual([[undefined, undefined], [2, 2], [4, 2]]);
    // Rows sharing a timestamp keep one order across pages.
    expect((ds.find.mock.calls[0][1] as Paging).$orderby).toEqual({ created_at: 'asc', id: 'asc' });
  });

  it('keeps the pages read when a later page is declined with a 400', async () => {
    const ds = makePagedDataSource({ skip: 4, status: 400 });
    const { result } = renderHook(() => useRecordDiscussion(inputFor(ds, 'a')), { wrapper });
    await act(async () => {
      await result.current.readComments(null);
    });
    await waitFor(() => expect(reactionsOf(result.current.items, 'c-2')).toEqual([['🎉', 2, true]]));
    expect(reactionsOf(result.current.items, 'c-1')).toEqual([['👍', 2, false]]);
  });

  it('keeps the comments past the cut when a later read ends early, and drops a deleted one after a whole read (objectstack#45464)', async () => {
    const third = { ...COMMENTS[1], id: 'c-3', body: 'Third', created_at: '2026-01-01T10:02:00Z' };
    let thread = [...COMMENTS, third];
    let refused = false;
    const find = vi.fn(async (object: string, { $skip = 0 }: Paging) => {
      if (object !== 'sys_comment') return { data: [] };
      if (refused && $skip > 0) throw Object.assign(new Error('HTTP 400'), { status: 400 });
      const data = thread.slice($skip, $skip + PAGE_CAP);
      return { data, hasMore: $skip + data.length < thread.length };
    });
    const { result } = renderHook(() => useRecordDiscussion(inputFor({ ...makePagedDataSource(), find }, 'a')), { wrapper });
    const read = () => act(async () => { await result.current.readComments(null); });
    await read();
    await waitFor(() => expect(bodies(result.current.items)).toEqual(['First', 'Second', 'Third']));
    refused = true;
    await read();
    expect(bodies(result.current.items)).toEqual(['First', 'Second', 'Third']);
    refused = false;
    thread = COMMENTS;
    await read();
    await waitFor(() => expect(bodies(result.current.items)).toEqual(['First', 'Second']));
  });

  it('stops at its page ceiling when the server answers hasMore on every page', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // A server that ignores `$skip`: the same row and `hasMore` on every page.
    const find = vi.fn(async (object: string) =>
      object === 'sys_comment' ? { data: [COMMENTS[0]], hasMore: true } : { data: [] });
    const ds = { ...makePagedDataSource(), find };
    const { result } = renderHook(() => useRecordDiscussion(inputFor(ds, 'a')), { wrapper });
    await act(async () => {
      await result.current.readComments(null);
    });
    expect(find.mock.calls.filter(([object]) => object === 'sys_comment')).toHaveLength(100);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(result.current.commentsVerdict).toBeUndefined();
    warn.mockRestore();
  });

  it('shows the comments without reactions when a later page fails', async () => {
    const ds = makePagedDataSource({ skip: 2, status: 503 });
    const { result } = renderHook(() => useRecordDiscussion(inputFor(ds, 'a')), { wrapper });
    await act(async () => {
      await result.current.readComments(null);
    });
    await waitFor(() => expect(bodies(result.current.items)).toEqual(['First', 'Second']));
    expect(reactionsOf(result.current.items, 'c-1')).toBeUndefined();
    expect(reactionsOf(result.current.items, 'c-2')).toBeUndefined();
  });
});

/**
 * objectstack#39272 — a deployment with a row budget and no page size answers
 * a read that names no page with the whole set, and refuses a set longer than
 * the budget whole (`400 QUERY_ROW_BUDGET_EXCEEDED`). The comment read records
 * that as `declined`, never as an answered read with no rows.
 */
describe('useRecordDiscussion — a discussion longer than the row budget, with no page size', () => {
  const ROW_BUDGET = 2;
  const COMMENTS = [
    { id: 'c-1', thread_id: `${OBJECT_NAME}:a`, author_id: 'u2', author_name: 'Grace', body: 'First', created_at: '2026-01-01T10:00:00Z' },
    { id: 'c-2', thread_id: `${OBJECT_NAME}:a`, author_id: 'u2', author_name: 'Grace', body: 'Second', created_at: '2026-01-01T10:01:00Z' },
  ];
  const REACTIONS = [
    { id: 'r-1', comment_id: 'c-1', user_id: 'u2', emoji: '👍', created_at: '2026-01-01T10:02:00Z' },
    { id: 'r-2', comment_id: 'c-1', user_id: 'u3', emoji: '👍', created_at: '2026-01-01T10:02:00Z' },
    { id: 'r-3', comment_id: 'c-2', user_id: 'u2', emoji: '🎉', created_at: '2026-01-01T10:03:00Z' },
  ];

  /** The client's rejection of a `400` the server named by `code`, as the ObjectStack client throws it. */
  const answered400 = (code: string) =>
    Object.assign(new Error(`${code}: the read was declined`), { code, httpStatus: 400 });

  /** No page size: each read is the whole set, declined whole past the row budget, or with `code` when named. */
  function makeBudgetedDataSource(comments: Array<Record<string, unknown>>, code = 'QUERY_ROW_BUDGET_EXCEEDED') {
    const whole = (rows: Array<Record<string, unknown>>) => {
      if (rows.length > ROW_BUDGET) throw answered400(code);
      return { data: rows, total: rows.length, hasMore: false };
    };
    return {
      find: vi.fn(async (object: string) => {
        if (object === 'sys_comment') return whole(comments);
        if (object === 'sys_comment_reaction') return whole(REACTIONS);
        return { data: [] };
      }),
      create: vi.fn(async (_object: string, data: Record<string, unknown>) => data),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => true),
    };
  }

  it('records a comment read the row budget declines as declined, not as answered with no rows', async () => {
    const ds = makeBudgetedDataSource([...COMMENTS, { ...COMMENTS[1], id: 'c-3', body: 'Third' }]);
    const { result } = renderHook(() => useRecordDiscussion(inputFor(ds, 'a')), { wrapper });
    await act(async () => {
      await result.current.readComments(null);
    });
    expect(result.current.commentsVerdict).toBe('declined');
    expect(result.current.items).toEqual([]);
    // Read once: no page to walk, and nothing retried.
    expect(ds.find.mock.calls.filter(([object]) => object === 'sys_comment')).toHaveLength(1);
  });

  it('CONTROL: any other 400 on the comment read stays an answered read', async () => {
    const ds = makeBudgetedDataSource([...COMMENTS, { ...COMMENTS[1], id: 'c-3', body: 'Third' }], 'INVALID_QUERY');
    const { result } = renderHook(() => useRecordDiscussion(inputFor(ds, 'a')), { wrapper });
    await act(async () => {
      await result.current.readComments(null);
    });
    expect(result.current.commentsVerdict).toBeUndefined();
  });

  it('shows the comments without reactions when the row budget declines the reaction read', async () => {
    const ds = makeBudgetedDataSource(COMMENTS);
    const { result } = renderHook(() => useRecordDiscussion(inputFor(ds, 'a')), { wrapper });
    await act(async () => {
      await result.current.readComments(null);
    });
    await waitFor(() => expect(bodies(result.current.items)).toEqual(['First', 'Second']));
    expect(ds.find.mock.calls.some(([object]) => object === 'sys_comment_reaction')).toBe(true);
    expect(result.current.items.every((item) => item.reactions === undefined)).toBe(true);
    expect(result.current.commentsVerdict).toBeUndefined();
  });
});

/**
 * objectstack#39296 — a deployment with a page size AND a row budget. The
 * record page payload's discussion read cuts its last page to end at the
 * budget and answers a thread past it with the budget's refusal; the direct
 * read answers the same: a thread that fits a budget that is not a multiple of
 * the page is read whole, and one past the budget is `declined`, never the
 * pages read so far passed off as the thread.
 */
describe('useRecordDiscussion — a paged discussion against the row budget', () => {
  type Paging = { $top?: number; $skip?: number };
  const comment = (n: number) => ({
    id: `c-${n}`, thread_id: `${OBJECT_NAME}:a`, author_id: 'u2', author_name: 'Grace',
    body: `Comment ${n}`, created_at: `2026-01-01T10:${String(n).padStart(2, '0')}:00Z`,
  });
  const reaction = (n: number) => ({
    id: `r-${n}`, comment_id: 'c-1', user_id: `u${n}`, emoji: '👍',
    created_at: `2026-01-02T10:${String(n).padStart(2, '0')}:00Z`,
  });
  const range = (count: number) => Array.from({ length: count }, (_, i) => i + 1);

  /**
   * The data door's read limits (`planQueryReadWindow`): a read naming no
   * `$top` gets `pageSize` rows; `$skip` plus the page past `budget` is
   * refused with `400 QUERY_ROW_BUDGET_EXCEEDED`, never clamped.
   */
  function makeDoor(
    { pageSize, budget }: { pageSize: number; budget: number },
    comments: Array<Record<string, unknown>>,
    reactions: Array<Record<string, unknown>> = [],
  ) {
    const page = (rows: Array<Record<string, unknown>>, query: Paging) => {
      const skip = query.$skip ?? 0;
      const top = query.$top ?? pageSize;
      if (top > pageSize) throw Object.assign(new Error('MAX_RECORDS_EXCEEDED'), { code: 'MAX_RECORDS_EXCEEDED', httpStatus: 400 });
      if (skip + top > budget) {
        throw Object.assign(new Error('QUERY_ROW_BUDGET_EXCEEDED'), { code: 'QUERY_ROW_BUDGET_EXCEEDED', httpStatus: 400 });
      }
      const data = rows.slice(skip, skip + top);
      return { data, total: rows.length, hasMore: skip + data.length < rows.length };
    };
    return {
      find: vi.fn(async (object: string, query: Paging) => {
        if (object === 'sys_comment') return page(comments, query);
        if (object === 'sys_comment_reaction') return page(reactions, query);
        return { data: [] };
      }),
      create: vi.fn(async (_object: string, data: Record<string, unknown>) => data),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => true),
    };
  }

  async function read(ds: unknown) {
    const { result } = renderHook(() => useRecordDiscussion(inputFor(ds, 'a')), { wrapper });
    await act(async () => {
      await result.current.readComments(null);
    });
    return result;
  }

  const readsOf = (ds: ReturnType<typeof makeDoor>, object: string) =>
    ds.find.mock.calls.filter(([o]) => o === object).map(([, q]) => [(q as Paging).$skip, (q as Paging).$top]);

  it('reads a thread that fits a budget the page does not divide whole (page 3, budget 7, 7 comments)', async () => {
    const ds = makeDoor({ pageSize: 3, budget: 7 }, range(7).map(comment));
    const result = await read(ds);
    await waitFor(() => expect(bodies(result.current.items)).toHaveLength(7));
    expect(bodies(result.current.items)).toEqual(range(7).map((n) => `Comment ${n}`));
    expect(result.current.commentsVerdict).toBeUndefined();
    // The refused last page is asked again, cut to end at the budget.
    expect(readsOf(ds, 'sys_comment')).toEqual([[undefined, undefined], [3, 3], [6, 3], [6, 1]]);
  });

  it('records a thread past the budget as declined, not the pages read (page 3, budget 6, 7 comments)', async () => {
    const ds = makeDoor({ pageSize: 3, budget: 6 }, range(7).map(comment));
    const result = await read(ds);
    await waitFor(() => expect(result.current.commentsVerdict).toBe('declined'));
    expect(result.current.items).toEqual([]);
  });

  it('records a thread past a budget the page does not divide as declined (page 3, budget 8, 10 comments)', async () => {
    const ds = makeDoor({ pageSize: 3, budget: 8 }, range(10).map(comment));
    const result = await read(ds);
    await waitFor(() => expect(result.current.commentsVerdict).toBe('declined'));
    expect(result.current.items).toEqual([]);
  });

  it('reads every reaction that fits the budget, by the same rule (page 2, budget 5, 5 reactions)', async () => {
    const ds = makeDoor({ pageSize: 2, budget: 5 }, [comment(1)], range(5).map(reaction));
    const result = await read(ds);
    await waitFor(() =>
      expect(result.current.items.find((item) => item.id === 'c-1')?.reactions?.map((r) => r.count)).toEqual([5]));
  });

  it('shows the comments without reactions when the reactions run past the budget', async () => {
    const ds = makeDoor({ pageSize: 2, budget: 5 }, [comment(1)], range(6).map(reaction));
    const result = await read(ds);
    await waitFor(() => expect(bodies(result.current.items)).toEqual(['Comment 1']));
    // The cut last page answers one row and more past it: the read is refused.
    await waitFor(() =>
      expect(readsOf(ds, 'sys_comment_reaction')).toEqual([[undefined, undefined], [2, 2], [4, 2], [4, 1]]));
    expect(result.current.items[0].reactions).toBeUndefined();
    expect(result.current.commentsVerdict).toBeUndefined();
  });
});

/**
 * objectstack#39313 — the reaction read of a thread longer than one reaction
 * batch (100 comment ids, `REACTION_READ_COMMENT_IDS`) is one logical read
 * against the row budget, as the record page payload reads it (the payload's
 * twin of this table is the `[#39313]` describe in
 * `packages/rest/src/record-page-routes.test.ts`): the budget bounds the
 * thread's reaction rows together. Rows together past the budget, with no
 * single batch past it, leave the comments without reactions, as the
 * payload's refused `reactions` part does; rows that fit are all shown.
 */
describe('useRecordDiscussion — reactions of a thread past one reaction batch, against the row budget', () => {
  type Query = { $filter?: { thread_id?: string; comment_id?: { $in?: string[] } }; $top?: number; $skip?: number };
  const COMMENTS = 150;
  const pad = (n: number) => String(n).padStart(3, '0');
  const comment = (n: number) => ({
    id: `c-${pad(n)}`, thread_id: `${OBJECT_NAME}:a`, author_id: 'u2', author_name: 'Grace',
    body: `Comment ${n}`, created_at: `2026-01-01T${pad(Math.floor(n / 60)).slice(1)}:${String(n % 60).padStart(2, '0')}:00Z`,
  });
  /** `count` reactions on comment `n`, each from its own user. */
  const reactionsOn = (n: number, count: number) => Array.from({ length: count }, (_, i) => ({
    id: `r-${pad(n)}-${i}`, comment_id: `c-${pad(n)}`, user_id: `u-${i}`, emoji: '👍',
    created_at: `2026-01-02T10:${pad(n).slice(1)}:${String(i).padStart(2, '0')}Z`,
  }));

  /**
   * The data door's read limits (`planQueryReadWindow`), per query: a read
   * naming no `$top` gets `pageSize` rows (the whole set with no page size);
   * `$skip` plus `$top` past `budget` is refused, never run; a whole-set read
   * longer than the budget is refused whole. Reactions are filtered by their
   * `comment_id` `$in`.
   */
  function makeDoor({ pageSize, budget }: { pageSize?: number; budget: number }, reactions: Array<Record<string, unknown>>) {
    const refuse = () =>
      Object.assign(new Error('QUERY_ROW_BUDGET_EXCEEDED'), { code: 'QUERY_ROW_BUDGET_EXCEEDED', httpStatus: 400 });
    const page = (rows: Array<Record<string, unknown>>, query: Query) => {
      const skip = query.$skip ?? 0;
      const top = query.$top ?? pageSize;
      if (top === undefined) {
        if (skip + rows.length > budget) throw refuse();
        return { data: rows.slice(skip), total: rows.length, hasMore: false };
      }
      if (pageSize !== undefined && top > pageSize) {
        throw Object.assign(new Error('MAX_RECORDS_EXCEEDED'), { code: 'MAX_RECORDS_EXCEEDED', httpStatus: 400 });
      }
      if (skip + top > budget) throw refuse();
      const data = rows.slice(skip, skip + top);
      return { data, total: rows.length, hasMore: skip + data.length < rows.length };
    };
    return {
      find: vi.fn(async (object: string, query: Query) => {
        // The comments are the whole thread: only the reaction read is under test.
        if (object === 'sys_comment') return { data: Array.from({ length: COMMENTS }, (_, i) => comment(i + 1)) };
        if (object === 'sys_comment_reaction') {
          const ids = query.$filter?.comment_id?.$in ?? [];
          return page(reactions.filter((row) => ids.includes(String(row.comment_id))), query);
        }
        return { data: [] };
      }),
      create: vi.fn(async (_object: string, data: Record<string, unknown>) => data),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => true),
    };
  }

  async function read(ds: unknown) {
    const { result } = renderHook(() => useRecordDiscussion(inputFor(ds, 'a')), { wrapper });
    await act(async () => {
      await result.current.readComments(null);
    });
    await waitFor(() => expect(result.current.items).toHaveLength(COMMENTS));
    return result;
  }

  /** Every reaction count the read shows, by comment id. */
  const shownCounts = (items: readonly FeedItem[]) =>
    Object.fromEntries(items.filter((item) => item.reactions?.length).map((item) => [item.id, item.reactions!.map((r) => r.count)]));

  // [label, page size, budget, reactions on comment 1 (first batch), on comment 101 (second batch), shown]
  it.each([
    ['rows together past the budget, no batch past it', undefined, 10, 6, 6, false],
    ['rows together past the budget, no batch past it, paged', 4, 10, 6, 6, false],
    ['rows that fit the budget exactly across batches', undefined, 10, 5, 5, true],
    ['rows that fit the budget exactly across batches, paged', 4, 10, 6, 4, true],
    ['one batch past the budget', undefined, 10, 11, 0, false],
    ['one batch past the budget, paged', 4, 10, 0, 11, false],
  ] as const)('%s (page %s, budget %s, %s + %s rows): shown %s, as the payload answers', async (_label, pageSize, budget, first, second, shown) => {
    const ds = makeDoor({ pageSize, budget }, [...reactionsOn(1, first), ...reactionsOn(101, second)]);
    const result = await read(ds);
    // Both batches were read before the answer is judged.
    const batches = new Set(ds.find.mock.calls
      .filter(([o]) => o === 'sys_comment_reaction')
      .map(([, q]) => (q as Query).$filter?.comment_id?.$in?.[0]));
    expect([...batches].sort()).toEqual(['c-001', 'c-101']);
    const expected = shown
      ? { ...(first ? { 'c-001': [first] } : {}), ...(second ? { 'c-101': [second] } : {}) }
      : {};
    await waitFor(() => expect(shownCounts(result.current.items)).toEqual(expected));
    // The comments stand either way: the reaction read's answer never takes them down.
    expect(result.current.commentsVerdict).toBeUndefined();
    // Never one read per comment: every reaction read names at most one batch of ids.
    for (const [object, query] of ds.find.mock.calls) {
      if (object === 'sys_comment_reaction') expect((query as Query).$filter?.comment_id?.$in?.length).toBeLessThanOrEqual(100);
    }
  });

  it('asks the door its rule of the whole walk once, at the rows read together, and only past one answering batch', async () => {
    const ds = makeDoor({ budget: 10 }, [...reactionsOn(1, 6), ...reactionsOn(101, 6)]);
    await read(ds);
    await waitFor(() => expect(ds.find.mock.calls.filter(([o]) => o === 'sys_comment_reaction')).toHaveLength(3));
    const walk = ds.find.mock.calls.filter(([o]) => o === 'sys_comment_reaction')[2][1] as Query;
    expect([walk.$skip, walk.$top]).toEqual([11, 1]);

    const single = makeDoor({ budget: 10 }, reactionsOn(1, 6));
    await read(single);
    await waitFor(() => expect(single.find.mock.calls.filter(([o]) => o === 'sys_comment_reaction')).toHaveLength(2));
    await act(async () => {});
    // One batch answered rows: its own read already judged them.
    expect(single.find.mock.calls.filter(([o, q]) => o === 'sys_comment_reaction' && (q as Query).$top === 1)).toHaveLength(0);
  });
});
