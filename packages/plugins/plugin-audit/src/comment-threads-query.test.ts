// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The comment threads read's own shell and assembly
 * (`comment-threads-query.ts`), over a recording engine: every refusal the
 * read gives before the engine is asked, the reads it hands the engine (each
 * one carrying the caller's own context, the planned scope placed in the one
 * threads read), the per-request planning of that scope for two users, the
 * cursor at millisecond precision (the boundary millisecond read again by
 * id), the statements one page costs, and the thread assembly (reply counts
 * from the grouped read by stored root plus the unstamped replies placed by
 * the old walk, latest distinct repliers, record names).
 *
 * The same read on the real engine and SQL driver — one statement for the
 * threads, a view past the id cap answered in full, the comment read gate —
 * is `comment-threads-query.integration.test.ts`; at HTTP, as members with
 * different row scope, `packages/qa/dogfood/test/comment-threads-query.dogfood.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
import { AuthzStoreUnavailableError } from '@objectstack/core';
import { COMMENT_THREADS_DEFAULT_LIMIT, COMMENT_THREADS_MAX_LIMIT } from '@objectstack/spec/api';

import {
  COMMENT_THREADS_QUERY_ROUTE,
  assembleThreadExtras,
  decodeThreadsCursor,
  encodeThreadsCursor,
  instantMs,
  registerCommentThreadsQueryRoute,
  type CommentThreadsEngine,
  type CommentThreadsQueryDeps,
} from './comment-threads-query.js';

type Handler = (req: unknown, res: unknown) => unknown;
type Row = Record<string, any>;

const ACCOUNT = 'account';
const SCHEMAS: Record<string, Row> = {
  account: { name: ACCOUNT, nameField: 'name', fields: { name: { type: 'text' }, status: { type: 'text' } } },
  quiet: { name: 'quiet', enable: { feeds: false }, fields: { name: { type: 'text' } } },
  hidden: { name: 'hidden', enable: { apiEnabled: false }, fields: { name: { type: 'text' } } },
  sys_comment: { name: 'sys_comment', fields: {} },
};

const ANN = { userId: 'u_ann', positions: ['org_member'], permissions: [] } as any;
const BEN = { userId: 'u_ben', positions: ['org_member'], permissions: [] } as any;

interface Recorded {
  plans: Array<{ object: string; target: string; options: any; scope: object }>;
  finds: Array<{ object: string; query: any }>;
  aggregates: Array<{ object: string; query: any; options: any }>;
}

/** Which of the read's `sys_comment` finds a query is, by its shape. */
function kindOf(query: any): 'threads' | 'edge' | 'unstamped' | 'newest' | 'ancestors' | 'other' {
  const where = query.where ?? {};
  if (where.parent_id?.$null === true) return 'threads';
  if (Array.isArray(where.$and) && where.$and[0]?.parent_id?.$null === true) return 'edge';
  if (where.thread_root_id?.$null === true) return 'unstamped';
  if (Array.isArray(where.$or) && where.$or[0]?.$and?.[0]?.thread_root_id !== undefined) return 'newest';
  if (where.id?.$in) return 'ancestors';
  return 'other';
}

/**
 * An engine that records every call. `planReadScope` answers a fresh token per
 * call, so a test can tell which call's scope a later read carries. `threads`
 * is what the threads read answers (`edge` the boundary millisecond's re-read);
 * `groups` the grouped read; `newest` the candidate repliers' read;
 * `unstamped` and `ancestors` the unstamped walk; `records` the names read.
 */
function recordingEngine(
  opts: {
    threads?: Row[];
    edge?: Row[];
    groups?: Row[];
    newest?: Row[];
    unstamped?: Row[];
    ancestors?: Row[];
    records?: Row[];
    planError?: Error;
  } = {},
) {
  const recorded: Recorded = { plans: [], finds: [], aggregates: [] };
  const engine: CommentThreadsEngine & { recorded: Recorded } = {
    recorded,
    getSchema: vi.fn((object: string) => SCHEMAS[object]),
    planReadScope: vi.fn(async (object: string, target: string, options: any) => {
      if (opts.planError) throw opts.planError;
      const scope = { planned: target, for: options?.context?.userId, n: recorded.plans.length };
      recorded.plans.push({ object, target, options, scope });
      return scope as any;
    }),
    find: vi.fn(async (object: string, query: any) => {
      recorded.finds.push({ object, query });
      if (object !== 'sys_comment') return opts.records ?? [];
      switch (kindOf(query)) {
        case 'threads':
          return (opts.threads ?? []).slice(0, query.limit);
        case 'edge':
          return (opts.edge ?? []).slice(0, query.limit);
        case 'unstamped':
          return query.where.id?.$gt ? [] : opts.unstamped ?? [];
        case 'newest':
          return opts.newest ?? [];
        case 'ancestors':
          return (opts.ancestors ?? []).filter((r) => query.where.id.$in.includes(r.id));
        default:
          return [];
      }
    }),
    aggregate: vi.fn(async (object: string, query: any, options: any) => {
      recorded.aggregates.push({ object, query, options });
      return opts.groups ?? [];
    }),
  };
  return engine;
}

function mount(deps: CommentThreadsQueryDeps): Handler {
  let handler: Handler | undefined;
  const record = (verb: string) => (path: string, h: Handler) => {
    if (verb === 'POST' && path === COMMENT_THREADS_QUERY_ROUTE) handler = h;
  };
  registerCommentThreadsQueryRoute(
    { get: record('GET'), post: record('POST'), put: record('PUT'), patch: record('PATCH'), delete: record('DELETE') } as any,
    deps,
  );
  if (!handler) throw new Error('the registrar mounted no threads read');
  return handler;
}

async function call(deps: CommentThreadsQueryDeps, req: Partial<{ query: any; body: any }>) {
  const answer: { status: number; body: any } = { status: 200, body: undefined };
  const res = {
    status(code: number) {
      answer.status = code;
      return res;
    },
    json(body: unknown) {
      answer.body = body;
    },
  };
  await mount(deps)({ method: 'POST', path: COMMENT_THREADS_QUERY_ROUTE, params: {}, query: {}, headers: {}, ...req }, res);
  return answer;
}

const as = (caller: any, engine: CommentThreadsEngine | undefined): CommentThreadsQueryDeps => ({
  getEngine: () => engine,
  resolveCaller: async () => caller,
});

const thread = (id: string, recordId: string, createdAt: string, extra: Row = {}): Row => ({
  id,
  object_name: ACCOUNT,
  record_id: recordId,
  parent_id: null,
  author_id: 'u_ann',
  body: id,
  created_at: createdAt,
  ...extra,
});

describe('the comment threads read — answers given before the engine is asked', () => {
  const untouched = (engine: ReturnType<typeof recordingEngine>) => {
    expect(engine.getSchema).not.toHaveBeenCalled();
    expect(engine.planReadScope).not.toHaveBeenCalled();
    expect(engine.find).not.toHaveBeenCalled();
  };

  it('mounts exactly one route, and reads no service before a request', () => {
    const getEngine = vi.fn();
    const resolveCaller = vi.fn();
    const routes: string[] = [];
    const record = (verb: string) => (path: string) => routes.push(`${verb} ${path}`);
    registerCommentThreadsQueryRoute(
      { get: record('GET'), post: record('POST'), put: record('PUT'), patch: record('PATCH'), delete: record('DELETE') } as any,
      { getEngine, resolveCaller },
    );
    expect(routes).toEqual([`POST ${COMMENT_THREADS_QUERY_ROUTE}`]);
    expect(getEngine).not.toHaveBeenCalled();
    expect(resolveCaller).not.toHaveBeenCalled();
  });

  it('anonymous is 401 UNAUTHENTICATED', async () => {
    const engine = recordingEngine();
    const answer = await call(as({}, engine), { body: { object: ACCOUNT } });
    expect(answer.status).toBe(401);
    expect(answer.body?.error?.code).toBe('UNAUTHENTICATED');
    untouched(engine);
  });

  it('a permission store that cannot be read answers its own 503, and a held sign-in its policy\'s 403', async () => {
    const engine = recordingEngine();
    const down = await call(
      {
        getEngine: () => engine,
        resolveCaller: async () => {
          throw new AuthzStoreUnavailableError('sys_user_permission_set', new Error('connection refused'));
        },
      },
      { body: { object: ACCOUNT } },
    );
    expect(down.status).toBe(503);
    expect(down.body?.error?.code).toBe('SERVICE_UNAVAILABLE');
    const held = await call(as({ ...ANN, authGate: { code: 'PASSWORD_EXPIRED', message: 'Expired.' } }, engine), { body: { object: ACCOUNT } });
    expect(held.status).toBe(403);
    expect(held.body?.error?.code).toBe('PASSWORD_EXPIRED');
    untouched(engine);
  });

  it('any query parameter is 400 VALIDATION_ERROR naming it, and the engine is not asked', async () => {
    const engine = recordingEngine();
    const answer = await call(as(ANN, engine), { query: { limit: '5' }, body: { object: ACCOUNT } });
    expect(answer.status).toBe(400);
    expect(answer.body?.error?.code).toBe('VALIDATION_ERROR');
    expect(answer.body?.error?.message).toContain("'limit'");
    untouched(engine);
  });

  it('an unknown body key, a missing object, a limit out of range or a bad toggle is 400 VALIDATION_ERROR, engine never asked', async () => {
    for (const body of [
      { object: ACCOUNT, search: 'acme' },
      {},
      undefined,
      [],
      { object: ACCOUNT, limit: 0 },
      { object: ACCOUNT, limit: COMMENT_THREADS_MAX_LIMIT + 1 },
      { object: ACCOUNT, limit: '10' },
      { object: ACCOUNT, showResolved: 'yes' },
    ]) {
      const engine = recordingEngine();
      const answer = await call(as(ANN, engine), { body });
      expect(answer.status, JSON.stringify(body)).toBe(400);
      expect(answer.body?.error?.code, JSON.stringify(body)).toBe('VALIDATION_ERROR');
      untouched(engine);
    }
    const engine = recordingEngine();
    const unknown = await call(as(ANN, engine), { body: { object: ACCOUNT, search: 'acme' } });
    expect(JSON.stringify(unknown.body?.error?.details)).toContain('search');
  });

  it('a cursor this read did not issue is 400 VALIDATION_ERROR, engine never asked', async () => {
    for (const cursor of [
      'not a cursor',
      'abc',
      encodeThreadsCursor({ createdAt: '2026-12-02T10:00:02.000Z', id: 'y' }).slice(0, -2) + '!!',
      // Well-formed, but its creation time is no instant: never issued here, so
      // not left to the engine's temporal door to refuse as a filter.
      encodeThreadsCursor({ createdAt: 'x', id: 'y' }),
      encodeThreadsCursor({ createdAt: '2026-13-45T99:00:00Z', id: 'y' }),
      // Filter placeholders and blanks in either member: the engine's token
      // resolver would answer them as a filter the client never wrote.
      encodeThreadsCursor({ createdAt: '{not_a_token}', id: 'y' }),
      encodeThreadsCursor({ createdAt: '{30_days_ago}', id: 'y' }),
      encodeThreadsCursor({ createdAt: '   ', id: 'y' }),
      encodeThreadsCursor({ createdAt: '2026-12-02T10:00:02.000Z', id: '{not_a_token}' }),
      encodeThreadsCursor({ createdAt: '2026-12-02T10:00:02.000Z', id: '{current_user_id}' }),
      encodeThreadsCursor({ createdAt: '2026-12-02T10:00:02.000Z', id: '   ' }),
    ]) {
      const engine = recordingEngine();
      const answer = await call(as(ANN, engine), { body: { object: ACCOUNT, cursor } });
      expect(answer.status, cursor).toBe(400);
      expect(answer.body?.error?.code, cursor).toBe('VALIDATION_ERROR');
      untouched(engine);
    }
  });

  it('a filter the list read\'s lowering refuses is a 400, engine never asked', async () => {
    const engine = recordingEngine();
    const answer = await call(as(ANN, engine), { body: { object: ACCOUNT, filter: [['status', 'between']] } });
    expect(answer.status).toBe(400);
    untouched(engine);
  });

  it('a filter array the list read cannot lower is 400 INVALID_FILTER, never dropped to "every record"', async () => {
    const refused: unknown[] = [
      [5],
      [{ status: 'open' }],
      // The infix join is not a shape; the prefix form is.
      [['status', '=', 'open'], 'or', ['status', '=', 'won']],
      // A malformed child of a logical node would be dropped by the lowering.
      ['or', [5]],
      ['and', ['status', '=', 'open'], [5]],
      ['status', 'no-such-operator', 'open'],
      5,
      'status = open',
      true,
    ];
    for (const filter of refused) {
      const engine = recordingEngine();
      const answer = await call(as(ANN, engine), { body: { object: ACCOUNT, filter } });
      expect(answer.status, JSON.stringify(filter)).toBe(400);
      expect(answer.body?.error?.code, JSON.stringify(filter)).toBe('INVALID_FILTER');
      untouched(engine);
    }
  });

  it('no filter, null and [] plan the caller\'s read with no where; the prefix "or" lowers to $or', async () => {
    for (const filter of [undefined, null, []]) {
      const engine = recordingEngine();
      const answer = await call(as(ANN, engine), { body: { object: ACCOUNT, ...(filter === undefined ? {} : { filter }) } });
      expect(answer.status, JSON.stringify(filter)).toBe(200);
      expect(engine.recorded.plans[0]?.options.where, JSON.stringify(filter)).toBeUndefined();
    }
    const engine = recordingEngine();
    const answer = await call(as(ANN, engine), {
      body: { object: ACCOUNT, filter: ['or', ['status', '=', 'open'], ['status', '=', 'won']] },
    });
    expect(answer.status).toBe(200);
    expect(engine.recorded.plans[0]?.options.where).toEqual({ $or: [{ status: 'open' }, { status: 'won' }] });
  });

  it('no engine that plans a read scope is 503 SERVICE_UNAVAILABLE', async () => {
    const none = await call(as(ANN, undefined), { body: { object: ACCOUNT } });
    expect(none.status).toBe(503);
    expect(none.body?.error?.code).toBe('SERVICE_UNAVAILABLE');
    const plain = await call(as(ANN, { find: vi.fn(), getSchema: vi.fn() } as any), { body: { object: ACCOUNT } });
    expect(plain.status).toBe(503);
  });
});

describe('the comment threads read — the object, before any record is read', () => {
  it('sys_comment itself is 400 VALIDATION_ERROR; an unknown object is 404 OBJECT_NOT_FOUND', async () => {
    const engine = recordingEngine();
    const self = await call(as(ANN, engine), { body: { object: 'sys_comment' } });
    expect(self.status).toBe(400);
    expect(self.body?.error?.code).toBe('VALIDATION_ERROR');
    const unknown = await call(as(ANN, engine), { body: { object: 'no_such_object' } });
    expect(unknown.status).toBe(404);
    expect(unknown.body?.error?.code).toBe('OBJECT_NOT_FOUND');
    expect(engine.planReadScope).not.toHaveBeenCalled();
    expect(engine.find).not.toHaveBeenCalled();
  });

  it('an object with comments switched off is 403 FEEDS_DISABLED, and one the data door does not serve answers the door\'s refusal', async () => {
    const engine = recordingEngine();
    const quiet = await call(as(ANN, engine), { body: { object: 'quiet' } });
    expect(quiet.status).toBe(403);
    expect(quiet.body?.error?.code).toBe('FEEDS_DISABLED');
    const hidden = await call(as(ANN, engine), { body: { object: 'hidden' } });
    expect(hidden.status).toBe(404);
    expect(hidden.body?.error?.code).toBe('OBJECT_API_DISABLED');
    expect(engine.planReadScope).not.toHaveBeenCalled();
    expect(engine.find).not.toHaveBeenCalled();
  });

  it('the planned read\'s own refusal is the answer, and no comment is read', async () => {
    const denied = Object.assign(new Error("Permission denied: read on 'account'"), { code: 'PERMISSION_DENIED', status: 403 });
    const engine = recordingEngine({ planError: denied });
    const answer = await call(as(ANN, engine), { body: { object: ACCOUNT, filter: { status: 'open' } } });
    expect(answer.status).toBe(403);
    expect(answer.body?.error?.code).toBe('PERMISSION_DENIED');
    expect(engine.find).not.toHaveBeenCalled();
  });
});

describe('the comment threads read — what it hands the engine', () => {
  it('plans the caller\'s read of the object with the filter, and places that scope in ONE threads read under the same context', async () => {
    const engine = recordingEngine({ threads: [thread('c1', 'a1', '2026-12-02T10:00:00.000Z')], records: [{ id: 'a1', name: 'Acme' }] });
    const answer = await call(as(ANN, engine), { body: { object: ACCOUNT, filter: [['status', '=', 'open']] } });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);

    expect(engine.recorded.plans).toHaveLength(1);
    const [plan] = engine.recorded.plans;
    expect(plan.object).toBe('sys_comment');
    expect(plan.target).toBe(ACCOUNT);
    expect(plan.options.context).toBe(ANN);
    expect(plan.options.where).toEqual({ status: 'open' });

    const threadReads = engine.recorded.finds.filter((f) => f.object === 'sys_comment' && f.query.where?.parent_id?.$null === true);
    expect(threadReads).toHaveLength(1);
    const [read] = threadReads;
    expect(read.query.context).toBe(ANN);
    expect(read.query.where.object_name).toBe(ACCOUNT);
    expect(read.query.where.record_id.$in).toBe(plan.scope);
    expect(read.query.where.is_resolved).toEqual({ $ne: true });
    expect(read.query.where.participants).toBeUndefined();
    expect(read.query.orderBy).toEqual([{ field: 'created_at', order: 'desc' }, { field: 'id', order: 'desc' }]);
    expect(read.query.limit).toBe(COMMENT_THREADS_DEFAULT_LIMIT + 1);

    // Every other read is the caller's too: nothing here reads as the system.
    for (const f of engine.recorded.finds) expect(f.query.context, f.object).toBe(ANN);
  });

  it('showResolved drops the unresolved condition; onlyMine asks the stored participants for the caller', async () => {
    const engine = recordingEngine();
    await call(as(BEN, engine), { body: { object: ACCOUNT, showResolved: true, onlyMine: true, limit: 5 } });
    const [read] = engine.recorded.finds;
    expect(read.query.where.is_resolved).toBeUndefined();
    expect(read.query.where.participants).toEqual({ $contains: 'u_ben' });
    expect(read.query.limit).toBe(6);
  });

  it('two users through one door: each request plans its own scope under its own context, and the next request plans again', async () => {
    const engine = recordingEngine({ threads: [thread('c1', 'a1', '2026-12-02T10:00:00.000Z')] });
    const deps: CommentThreadsQueryDeps = {
      getEngine: () => engine,
      resolveCaller: async (req: any) => (req.headers.who === 'ben' ? BEN : ANN),
    };
    const send = async (who: string) => {
      const res = { status: () => res, json: () => undefined } as any;
      await mount(deps)({ method: 'POST', query: {}, params: {}, headers: { who }, body: { object: ACCOUNT } }, res);
    };
    await send('ann');
    await send('ben');
    await send('ann');

    expect(engine.recorded.plans.map((p) => p.options.context.userId)).toEqual(['u_ann', 'u_ben', 'u_ann']);
    const threadReads = engine.recorded.finds.filter((f) => f.object === 'sys_comment' && f.query.where?.parent_id?.$null === true);
    expect(threadReads).toHaveLength(3);
    threadReads.forEach((read, i) => {
      // The scope a request places is the one planned in that request, for that caller.
      expect(read.query.where.record_id.$in).toBe(engine.recorded.plans[i].scope);
      expect(read.query.context).toBe(engine.recorded.plans[i].options.context);
    });
    // Ann's second request did not reuse her first scope.
    expect(threadReads[2].query.where.record_id.$in).not.toBe(threadReads[0].query.where.record_id.$in);
  });

  it('a full page answers a cursor that resumes after its last thread; the last page answers null', async () => {
    const rows = [
      thread('c3', 'a1', '2026-12-02T10:00:03.000Z'),
      thread('c2', 'a1', '2026-12-02T10:00:02.000Z'),
      thread('c1', 'a1', '2026-12-02T10:00:01.000Z'),
    ];
    const engine = recordingEngine({ threads: rows, edge: [rows[1]] });
    const first = await call(as(ANN, engine), { body: { object: ACCOUNT, limit: 2 } });
    expect(first.body.data.threads.map((t: Row) => t.comment.id)).toEqual(['c3', 'c2']);
    expect(decodeThreadsCursor(first.body.data.nextCursor)).toEqual({ createdAt: '2026-12-02T10:00:02.000Z', id: 'c2' });

    const engine2 = recordingEngine({ threads: rows.slice(2) });
    const second = await call(as(ANN, engine2), { body: { object: ACCOUNT, limit: 2, cursor: first.body.data.nextCursor } });
    expect(second.body.data.nextCursor).toBeNull();
    const [read] = engine2.recorded.finds;
    // Truncated on both sides: before the millisecond, or in it with a smaller id.
    expect(read.query.where.$or).toEqual([
      { created_at: { $lt: '2026-12-02T10:00:02.000Z' } },
      {
        $and: [
          { created_at: { $gte: '2026-12-02T10:00:02.000Z' } },
          { created_at: { $lt: '2026-12-02T10:00:02.001Z' } },
          { id: { $lt: 'c2' } },
        ],
      },
    ]);
    // The last page re-reads no boundary millisecond.
    expect(engine2.recorded.finds.filter((f) => kindOf(f.query) === 'edge')).toHaveLength(0);
  });

  it('a full page re-reads its last millisecond by id, so the page and the cursor agree on which of its threads were answered', async () => {
    // Three threads in one millisecond (microseconds apart on PostgreSQL, read
    // back alike): the threads read answers them in microsecond order, which is
    // not id order; the re-read answers them by id, newest id first.
    const ms = '2026-12-02T10:00:02.000Z';
    const top = thread('c9', 'a1', '2026-12-02T10:00:05.000Z');
    const [x, y, z] = [thread('cx', 'a1', ms), thread('cy', 'a1', ms), thread('cz', 'a1', ms)];
    const engine = recordingEngine({ threads: [top, x, z, y], edge: [z, y, x] });
    const answer = await call(as(ANN, engine), { body: { object: ACCOUNT, limit: 2 } });
    expect(answer.body.data.threads.map((t: Row) => t.comment.id)).toEqual(['c9', 'cz']);
    expect(decodeThreadsCursor(answer.body.data.nextCursor)).toEqual({ createdAt: ms, id: 'cz' });

    const [threads, edge] = engine.recorded.finds.filter((f) => ['threads', 'edge'].includes(kindOf(f.query)));
    expect(edge.query.context).toBe(ANN);
    expect(edge.query.where.$and).toEqual([
      threads.query.where,
      { created_at: { $gte: ms } },
      { created_at: { $lt: '2026-12-02T10:00:02.001Z' } },
    ]);
    expect(edge.query.orderBy).toEqual([{ field: 'id', order: 'desc' }]);
    // Room left on the page (1) plus one.
    expect(edge.query.limit).toBe(2);
  });

  it('reads a stored instant at the millisecond, whatever the driver spells', () => {
    const at = Date.parse('2026-12-02T10:00:02.123Z');
    expect(instantMs('2026-12-02T10:00:02.123Z')).toBe(at);
    expect(instantMs('2026-12-02T10:00:02.123456Z')).toBe(at);
    expect(instantMs('2026-12-02 10:00:02.123456+00')).toBe(at);
    expect(instantMs('2026-12-02 18:00:02.1239+0800')).toBe(at);
    expect(instantMs('2026-12-02T18:00:02.123+08:00')).toBe(at);
    expect(instantMs(new Date(at))).toBe(at);
    expect(instantMs(at)).toBe(at);
    expect(instantMs('{30_days_ago}')).toBeNull();
    expect(instantMs('')).toBeNull();
    expect(instantMs(null)).toBeNull();
  });

  it('a Date creation time keys the cursor by its ISO text', () => {
    const at = new Date('2026-12-02T10:00:02.000Z');
    const cursor = encodeThreadsCursor({ createdAt: at.toISOString(), id: 'ü-1' });
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeThreadsCursor(cursor)).toEqual({ createdAt: '2026-12-02T10:00:02.000Z', id: 'ü-1' });
  });

  it('an empty page reads no replies and no record names', async () => {
    const engine = recordingEngine({ threads: [] });
    const answer = await call(as(ANN, engine), { body: { object: ACCOUNT } });
    expect(answer.body.data).toEqual({ threads: [], nextCursor: null });
    expect(engine.recorded.finds).toHaveLength(1);
    expect(engine.recorded.aggregates).toHaveLength(0);
  });

  it('a backfilled page costs the same statements whatever its reply count: threads, grouped read, newest repliers, unstamped probe, names', async () => {
    const page = [thread('c2', 'a2', '2026-12-02T10:00:02.000Z'), thread('c1', 'a1', '2026-12-02T10:00:01.000Z')];
    const groups = [
      { thread_root_id: 'c1', author_id: 'u_ben', replies: 4_000, latest: '2026-12-02T11:00:00.000Z' },
      { thread_root_id: 'c1', author_id: 'u_cal', replies: 6_000, latest: '2026-12-02T12:00:00.000Z' },
    ];
    const engine = recordingEngine({ threads: page, groups, records: [{ id: 'a1', name: 'Acme' }] });
    const answer = await call(as(ANN, engine), { body: { object: ACCOUNT } });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(answer.body.data.threads.find((t: Row) => t.comment.id === 'c1').replyCount).toBe(10_000);

    expect(engine.recorded.finds.map((f) => (f.object === 'sys_comment' ? kindOf(f.query) : f.object)).sort()).toEqual(
      ['account', 'newest', 'threads', 'unstamped'].sort(),
    );
    expect(engine.recorded.aggregates).toHaveLength(1);
    const [agg] = engine.recorded.aggregates;
    expect(agg.options.context).toBe(ANN);
    expect(agg.query).toEqual({
      where: { object_name: ACCOUNT, record_id: { $in: ['a2', 'a1'] }, thread_root_id: { $in: ['c2', 'c1'] } },
      groupBy: ['thread_root_id', 'author_id'],
      aggregations: [
        { function: 'count', field: 'id', alias: 'replies' },
        { function: 'max', field: 'created_at', alias: 'latest' },
      ],
    });
    // The newest reply of each candidate author, in the millisecond its group named.
    const newest = engine.recorded.finds.find((f) => kindOf(f.query) === 'newest')!;
    expect(newest.query.where.$or).toContainEqual({
      $and: [
        { thread_root_id: 'c1' },
        { author_id: 'u_cal' },
        { created_at: { $gte: '2026-12-02T12:00:00.000Z' } },
        { created_at: { $lt: '2026-12-02T12:00:00.001Z' } },
      ],
    });
    const unstamped = engine.recorded.finds.find((f) => kindOf(f.query) === 'unstamped')!;
    expect(unstamped.query.where).toEqual({
      object_name: ACCOUNT,
      record_id: { $in: ['a2', 'a1'] },
      parent_id: { $null: false },
      thread_root_id: { $null: true },
    });
    for (const f of engine.recorded.finds) expect(f.query.context, f.object).toBe(ANN);
  });

  it('no engine that serves a grouped read is 503 SERVICE_UNAVAILABLE', async () => {
    const engine = recordingEngine() as any;
    delete engine.aggregate;
    const answer = await call(as(ANN, engine), { body: { object: ACCOUNT } });
    expect(answer.status).toBe(503);
    expect(answer.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(engine.recorded.finds).toHaveLength(0);
  });
});

describe('the comment threads read — the thread assembly', () => {
  it('counts the grouped stamped replies plus the unstamped ones, and names the latest three distinct repliers newest first', () => {
    const reply = (id: string, rootId: string, author: string, at: string, extra: Row = {}) => ({
      rootId,
      row: { id, author_id: author, author_name: author.slice(2), author_avatar_url: null, created_at: at, ...extra },
    });
    const groups = [
      { rootId: 't1', authorId: 'u_ann', count: 2, latestMs: Date.parse('2026-12-02T09:01:00.000Z') },
      { rootId: 't1', authorId: 'u_dee', count: 1, latestMs: Date.parse('2026-12-02T09:05:00.000Z') },
      { rootId: 'elsewhere', authorId: 'u_zed', count: 9, latestMs: Date.parse('2026-12-02T09:09:00.000Z') },
    ];
    const newest = [
      reply('r4', 't1', 'u_dee', '2026-12-02T09:05:00.000Z'),
      reply('r1', 't1', 'u_ann', '2026-12-02T09:01:00.000Z'),
    ];
    const unstamped = [
      reply('r5', 't1', 'u_cal', '2026-12-02T09:06:00.000Z', { author_avatar_url: 'https://x/c.png' }),
      reply('r3', 't1', 'u_eve', '2026-12-02T09:03:00.000Z', { author_name: '', author_avatar_url: '' }),
      reply('r6', 't1', 'u_dee', '2026-12-02T09:04:00.000Z'),
    ];
    const extras = assembleThreadExtras(['t1', 't2'], groups, newest, unstamped);
    expect(extras.get('t1')?.count).toBe(6);
    expect(extras.get('t1')?.repliers).toEqual([
      { id: 'u_cal', name: 'cal', avatarUrl: 'https://x/c.png' },
      { id: 'u_dee', name: 'dee', avatarUrl: null },
      { id: 'u_eve', name: null, avatarUrl: null },
    ]);
    expect(extras.get('t2')).toEqual({ count: 0, repliers: [] });
    expect(extras.has('elsewhere')).toBe(false);
  });

  it('an unstamped reply is placed by following parent_id within its discussion, ancestors read a level at a time; an orphan and a reply past the bound count nowhere', async () => {
    const D = 'account:a1';
    const at = '2026-12-02T09:00:00.000Z';
    const r = (id: string, parent: string | null, extra: Row = {}) => ({
      id,
      parent_id: parent,
      thread_id: D,
      author_id: `u_${id}`,
      author_name: id,
      created_at: at,
      ...extra,
    });
    // r3 is three deep under c1 through two stamped ancestors (read as
    // ancestors); rx's parent is gone; ro's parent is on another discussion;
    // deep16 is 16 levels under c1 (in no thread).
    const chain: Row[] = [];
    let parent = 'c1';
    for (let depth = 1; depth <= 15; depth++) {
      chain.push(r(`d${depth}`, parent, { thread_root_id: 'c1' }));
      parent = `d${depth}`;
    }
    const engine = recordingEngine({
      threads: [thread('c1', 'a1', at, { thread_id: D })],
      unstamped: [r('r3', 's2'), r('rx', 'gone'), r('ro', 'other'), r('deep16', 'd15')],
      ancestors: [
        r('s2', 's1', { thread_root_id: 'c1' }),
        r('s1', 'c1', { thread_root_id: 'c1' }),
        { id: 'c1', parent_id: null, thread_id: D },
        { id: 'other', parent_id: null, thread_id: 'account:a2' },
        ...chain,
      ],
    });
    const answer = await call(as(ANN, engine), { body: { object: ACCOUNT } });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    const [c1] = answer.body.data.threads;
    expect(c1.replyCount).toBe(1);
    expect(c1.repliers.map((x: Row) => x.id)).toEqual(['u_r3']);
    const ancestorReads = engine.recorded.finds.filter((f) => kindOf(f.query) === 'ancestors');
    expect(ancestorReads.length).toBeLessThanOrEqual(16);
    for (const f of ancestorReads) expect(f.query.context).toBe(ANN);
  });

  it('each thread carries the record id and its display name, read as the caller; a record not read falls to the floor', async () => {
    const engine = recordingEngine({
      threads: [thread('c2', 'a2', '2026-12-02T10:00:02.000Z'), thread('c1', 'a1', '2026-12-02T10:00:01.000Z')],
      groups: [{ thread_root_id: 'c1', author_id: 'u_ben', replies: 1, latest: '2026-12-02T10:30:00.000Z' }],
      newest: [
        { id: 'r1', parent_id: 'c1', thread_root_id: 'c1', author_id: 'u_ben', author_name: 'Ben', author_avatar_url: null, created_at: '2026-12-02T10:30:00.000Z' },
      ],
      records: [{ id: 'a1', name: 'Acme' }],
    });
    const answer = await call(as(ANN, engine), { body: { object: ACCOUNT } });
    expect(answer.status).toBe(200);
    expect(answer.body.data.threads.map((t: Row) => [t.comment.id, t.record, t.replyCount, t.repliers.map((r: Row) => r.id)])).toEqual([
      ['c2', { id: 'a2', name: 'Record #a2' }, 0, []],
      ['c1', { id: 'a1', name: 'Acme' }, 1, ['u_ben']],
    ]);
    const namesRead = engine.recorded.finds.find((f) => f.object === ACCOUNT);
    expect(namesRead?.query.where).toEqual({ id: { $in: ['a2', 'a1'] } });
    expect(namesRead?.query.fields).toEqual(['id', 'name']);
    const newestRead = engine.recorded.finds.find((f) => kindOf(f.query) === 'newest');
    expect(newestRead?.query.where).toMatchObject({ object_name: ACCOUNT, record_id: { $in: ['a2', 'a1'] } });
    expect(newestRead?.query.fields).toEqual([
      'id',
      'parent_id',
      'thread_id',
      'thread_root_id',
      'author_id',
      'author_name',
      'author_avatar_url',
      'created_at',
    ]);
  });
});
