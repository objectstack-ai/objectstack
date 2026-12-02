// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import {
  COMMENT_THREADS_DEFAULT_LIMIT,
  COMMENT_THREADS_MAX_CURSOR_LENGTH,
  COMMENT_THREADS_MAX_LIMIT,
  COMMENT_THREADS_MAX_REPLIERS,
  CommentThreadSchema,
  CommentThreadsQueryRequestSchema,
  CommentThreadsQueryResponseSchema,
} from './comment-threads.zod';

const issueCodes = (value: unknown, schema: { safeParse(v: unknown): any } = CommentThreadsQueryRequestSchema): string[] => {
  const parsed = schema.safeParse(value);
  return parsed.success ? [] : parsed.error.issues.map((i: { code: string }) => i.code);
};

describe('the comment threads request is strict and bounded', () => {
  it('takes the object alone, and every declared key', () => {
    expect(CommentThreadsQueryRequestSchema.safeParse({ object: 'account' }).success).toBe(true);
    expect(CommentThreadsQueryRequestSchema.safeParse({
      object: 'account',
      filter: [['status', '=', 'open']],
      showResolved: true,
      onlyMine: false,
      limit: COMMENT_THREADS_MAX_LIMIT,
      cursor: 'abc',
    }).success).toBe(true);
    // The object form of a filter is the same `GET /data/{object}` syntax.
    expect(CommentThreadsQueryRequestSchema.safeParse({ object: 'account', filter: { status: 'open' } }).success).toBe(true);
  });

  it('refuses a key it does not declare, and names it', () => {
    const parsed = CommentThreadsQueryRequestSchema.safeParse({ object: 'account', search: 'acme' });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]).toMatchObject({ code: 'unrecognized_keys', keys: ['search'] });
  });

  it('refuses a request with no object, or an empty one', () => {
    expect(issueCodes({})).toContain('invalid_type');
    expect(issueCodes({ object: '' })).toContain('too_small');
  });

  it('holds limit to 1..max as a whole number, and the default is inside the range', () => {
    expect(issueCodes({ object: 'account', limit: 0 })).toContain('too_small');
    expect(issueCodes({ object: 'account', limit: COMMENT_THREADS_MAX_LIMIT + 1 })).toContain('too_big');
    expect(issueCodes({ object: 'account', limit: 2.5 })).toContain('invalid_type');
    expect(issueCodes({ object: 'account', limit: '10' })).toContain('invalid_type');
    expect(COMMENT_THREADS_DEFAULT_LIMIT).toBeGreaterThanOrEqual(1);
    expect(COMMENT_THREADS_DEFAULT_LIMIT).toBeLessThanOrEqual(COMMENT_THREADS_MAX_LIMIT);
  });

  it('takes the toggles only as booleans, and a cursor only as a bounded non-empty string', () => {
    expect(issueCodes({ object: 'account', showResolved: 'true' })).toContain('invalid_type');
    expect(issueCodes({ object: 'account', onlyMine: 1 })).toContain('invalid_type');
    expect(issueCodes({ object: 'account', cursor: '' })).toContain('too_small');
    expect(issueCodes({ object: 'account', cursor: 'x'.repeat(COMMENT_THREADS_MAX_CURSOR_LENGTH + 1) })).toContain('too_big');
  });
});

describe('the comment threads answer is strict', () => {
  const thread = {
    comment: { id: 'c1', body: 'hello', created_at: '2026-12-02T00:00:00.000Z' },
    record: { id: 'acc_1', name: 'Acme' },
    replyCount: 2,
    repliers: [{ id: 'u1', name: 'Ann', avatarUrl: null }],
  };

  it('takes a page of threads and a next cursor, or null at the end', () => {
    expect(CommentThreadsQueryResponseSchema.safeParse({ threads: [thread], nextCursor: 'n' }).success).toBe(true);
    expect(CommentThreadsQueryResponseSchema.safeParse({ threads: [], nextCursor: null }).success).toBe(true);
  });

  it('refuses an answer with no nextCursor, or a key it does not declare', () => {
    expect(CommentThreadsQueryResponseSchema.safeParse({ threads: [] }).success).toBe(false);
    expect(CommentThreadsQueryResponseSchema.safeParse({ threads: [], nextCursor: null, total: 3 }).success).toBe(false);
  });

  it('a thread names at most the declared number of repliers, and a whole non-negative reply count', () => {
    const many = Array.from({ length: COMMENT_THREADS_MAX_REPLIERS + 1 }, (_, i) => ({ id: `u${i}`, name: null, avatarUrl: null }));
    expect(CommentThreadSchema.safeParse({ ...thread, repliers: many }).success).toBe(false);
    expect(CommentThreadSchema.safeParse({ ...thread, replyCount: -1 }).success).toBe(false);
    expect(CommentThreadSchema.safeParse({ ...thread, replyCount: 1.5 }).success).toBe(false);
  });

  it('a thread\'s record carries exactly its id and name', () => {
    expect(CommentThreadSchema.safeParse({ ...thread, record: { id: 'acc_1' } }).success).toBe(false);
    expect(CommentThreadSchema.safeParse({ ...thread, record: { id: 'acc_1', name: 'Acme', region: 'NA' } }).success).toBe(false);
  });
});
