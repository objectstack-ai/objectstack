// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, vi } from 'vitest';
import {
  installCommentParticipants,
  participantsByThread,
  reconcileCommentThreadParticipants,
  threadRootByRow,
} from './comment-participants.js';
import { threadsInvolvingUser } from './comment-resolution.js';

/**
 * The pure half of the stored participant list: the derivation, pinned EQUAL
 * to the comment panel's "involving me" rule over the same rows, and the
 * keeper's decisions that need no engine (what a reconcile writes, what a
 * failed rewrite reports), and the thread root the same rule stores on each
 * reply (its derivation, its reconcile, its create stamp). The engine-decided half — the column landing, the
 * filter, the backfill on SQL — is `comment-participants.integration.test.ts`.
 */

type Row = Record<string, unknown>;

const ROWS: Row[] = [
  { id: 'started', parent_id: null, author_id: 'u_me', mentions: null },
  { id: 'replied', parent_id: null, author_id: 'u_a', mentions: null },
  { id: 'replied.1', parent_id: 'replied', author_id: 'u_me', mentions: null },
  { id: 'mentioned-root', parent_id: null, author_id: 'u_a', mentions: JSON.stringify(['u_me']) },
  { id: 'mentioned-reply', parent_id: null, author_id: 'u_a', mentions: '[]' },
  { id: 'mentioned-reply.1', parent_id: 'mentioned-reply', author_id: 'u_b', mentions: JSON.stringify([{ id: 'u_me' }]) },
  { id: 'nested', parent_id: null, author_id: 'u_a', mentions: null },
  { id: 'nested.1', parent_id: 'nested', author_id: 'u_b', mentions: null },
  { id: 'nested.1.1', parent_id: 'nested.1', author_id: 'u_c', mentions: JSON.stringify(['u_d']) },
  { id: 'others', parent_id: null, author_id: 'u_a', mentions: JSON.stringify(['u_b']) },
  { id: 'others.1', parent_id: 'others', author_id: 'u_b', mentions: 'not json' },
  { id: 'orphan', parent_id: 'not-loaded', author_id: 'u_e', mentions: JSON.stringify(['u_f']) },
];

const usersIn = (rows: ReadonlyArray<Row>): string[] => {
  const out = new Set<string>();
  for (const r of rows) {
    if (typeof r.author_id === 'string') out.add(r.author_id);
    const m = typeof r.mentions === 'string' ? (() => { try { return JSON.parse(r.mentions as string); } catch { return []; } })() : [];
    if (Array.isArray(m)) for (const x of m) out.add(typeof x === 'string' ? x : x?.id);
  }
  out.add('u_nobody');
  return [...out];
};

describe('participantsByThread — the "involving me" rule, stored per thread', () => {
  it('a thread lists its author, every replier at any depth, and everyone any of its comments mentions', () => {
    const lists = participantsByThread(ROWS);
    expect(lists.get('started')).toEqual(['u_me']);
    expect(lists.get('replied')).toEqual(['u_a', 'u_me']);
    expect(lists.get('mentioned-root')).toEqual(['u_a', 'u_me']);
    expect(lists.get('mentioned-reply')).toEqual(['u_a', 'u_b', 'u_me']);
    // A reply two levels down adds its author, and the people it mentions.
    expect(lists.get('nested')).toEqual(['u_a', 'u_b', 'u_c', 'u_d']);
    expect(lists.get('others')).toEqual(['u_a', 'u_b']);
  });

  it('keys top-level comments only; a reply whose chain leaves the rows is in no thread', () => {
    const lists = participantsByThread(ROWS);
    expect([...lists.keys()].sort()).toEqual(
      ['mentioned-reply', 'mentioned-root', 'nested', 'others', 'replied', 'started'].sort(),
    );
    expect([...lists.values()].some((l) => l.includes('u_e') || l.includes('u_f'))).toBe(false);
  });

  it('agrees with threadsInvolvingUser for every user over the same rows', () => {
    const lists = participantsByThread(ROWS);
    for (const user of usersIn(ROWS)) {
      const stored = new Set([...lists].filter(([, l]) => l.includes(user)).map(([id]) => id));
      expect([...stored].sort(), user).toEqual([...threadsInvolvingUser(ROWS, user)].sort());
    }
  });

  it('agrees past the hop bound too: a chain longer than 16 hops is in no thread for either', () => {
    const chain: Row[] = [{ id: 'r', parent_id: null, author_id: 'u_root', mentions: null }];
    for (let i = 1; i <= 17; i++) chain.push({ id: `r.${i}`, parent_id: i === 1 ? 'r' : `r.${i - 1}`, author_id: `u_${i}`, mentions: null });
    const lists = participantsByThread(chain);
    for (const user of usersIn(chain)) {
      const stored = new Set([...lists].filter(([, l]) => l.includes(user)).map(([id]) => id));
      expect([...stored].sort(), user).toEqual([...threadsInvolvingUser(chain, user)].sort());
    }
  });
});

/** An engine double holding one discussion's rows; `update` records and applies. */
function discussionEngine(rows: Row[], opts: { failUpdate?: boolean; afterUpdate?: (n: number) => void } = {}) {
  const updates: Array<{ data: Row; options: Row }> = [];
  const hooks: Array<{ event: string; handler: (ctx: any) => unknown }> = [];
  return {
    updates,
    hooks,
    registerHook: (event: string, handler: (ctx: any) => unknown) => { hooks.push({ event, handler }); },
    find: async (_object: string, query: Row) => {
      const where = (query?.where ?? {}) as Row;
      if (typeof where.id === 'string') return rows.filter((r) => r.id === where.id).slice(0, 1);
      const threadId = where.thread_id ?? (Array.isArray(where.$and) ? (where.$and[0] as Row)?.thread_id : undefined);
      const matched = threadId === undefined ? rows : rows.filter((r) => r.thread_id === threadId);
      return typeof query?.limit === 'number' ? matched.slice(0, query.limit) : matched;
    },
    update: async (_object: string, data: Row, options: Row) => {
      if (opts.failUpdate) throw new Error('disk full');
      updates.push({ data, options });
      const row = rows.find((r) => r.id === data.id);
      if (row) Object.assign(row, data);
      opts.afterUpdate?.(updates.length);
    },
  };
}

const T = 'doc:1';

describe('reconcileCommentThreadParticipants — what one reconcile writes', () => {
  it('rewrites only the rows that differ, keeps updated_at as the platform, and a second run writes nothing', async () => {
    const rows: Row[] = [
      { id: 'a', thread_id: T, parent_id: null, author_id: 'u_a', mentions: null, participants: ['u_a'], updated_at: 'T1', created_at: '1' },
      { id: 'a.1', thread_id: T, parent_id: 'a', thread_root_id: 'a', author_id: 'u_b', mentions: JSON.stringify(['u_c']), participants: null, updated_at: 'T2', created_at: '2' },
      { id: 'z', thread_id: T, parent_id: null, author_id: 'u_z', mentions: null, participants: ['u_z'], updated_at: 'T3', created_at: '3' },
    ];
    const engine = discussionEngine(rows);
    const first = await reconcileCommentThreadParticipants(engine, T, { apply: true });
    expect(first).toEqual({ threads: 2, changed: 1, roots: 0, failures: 0 });
    expect(engine.updates).toEqual([
      { data: { id: 'a', participants: ['u_a', 'u_b', 'u_c'], updated_at: 'T1' }, options: { context: { isSystem: true, preserveAudit: true } } },
    ]);
    const second = await reconcileCommentThreadParticipants(engine, T, { apply: true });
    expect(second).toEqual({ threads: 2, changed: 0, roots: 0, failures: 0 });
    expect(engine.updates).toHaveLength(1);
  });

  it('clears a list stored on a reply, and reads a list stored as JSON text', async () => {
    const rows: Row[] = [
      { id: 'a', thread_id: T, parent_id: null, author_id: 'u_a', mentions: null, participants: '["u_a"]', created_at: '1' },
      { id: 'a.1', thread_id: T, parent_id: 'a', thread_root_id: 'a', author_id: 'u_a', mentions: null, participants: ['u_a'], created_at: '2' },
    ];
    const engine = discussionEngine(rows);
    expect(await reconcileCommentThreadParticipants(engine, T, { apply: true })).toEqual({ threads: 1, changed: 1, roots: 0, failures: 0 });
    expect(engine.updates.map((u) => u.data)).toEqual([{ id: 'a.1', participants: null }]);
  });

  it('dry-run counts and writes nothing', async () => {
    const rows: Row[] = [{ id: 'a', thread_id: T, parent_id: null, author_id: 'u_a', mentions: null, participants: null, created_at: '1' }];
    const engine = discussionEngine(rows);
    expect(await reconcileCommentThreadParticipants(engine, T, { apply: false })).toEqual({ threads: 1, changed: 1, roots: 0, failures: 0 });
    expect(engine.updates).toHaveLength(0);
  });
});

describe('installCommentParticipants — the keeper', () => {
  const handler = (engine: ReturnType<typeof discussionEngine>, event: string) => {
    const found = engine.hooks.find((h) => h.event === event);
    if (!found) throw new Error(`no ${event} hook`);
    return found.handler;
  };

  it('stamps a new top-level comment with its author and mentions, and a reply with none, over a client value', async () => {
    const engine = discussionEngine([]);
    installCommentParticipants(engine, { warn: vi.fn() });
    const root: Row = { thread_id: T, author_id: 'u_a', mentions: JSON.stringify(['u_b', 'u_a']), participants: ['u_forged'] };
    const reply: Row = { thread_id: T, parent_id: 'x', author_id: 'u_c', participants: ['u_forged'] };
    await handler(engine, 'beforeInsert')({ input: { data: [root, reply] } });
    expect(root.participants).toEqual(['u_a', 'u_b']);
    expect(reply.participants).toBeNull();
  });

  it('drops a non-system update\'s value (a preserveAudit import included) and lets the platform\'s own write through', async () => {
    const engine = discussionEngine([]);
    installCommentParticipants(engine, { warn: vi.fn() });
    const before = handler(engine, 'beforeUpdate');
    const imported: Row = { participants: ['u_forged'], body: 'x' };
    await before({ session: { userId: 'u_a', preserveAudit: true }, input: { data: imported } });
    expect(imported).toEqual({ body: 'x' });
    const platform: Row = { participants: ['u_a'] };
    await before({ session: { isSystem: true, preserveAudit: true }, input: { data: platform } });
    expect(platform).toEqual({ participants: ['u_a'] });
  });

  it('a failed rewrite after a reply is reported at error, with the consequence and the remedy', async () => {
    const rows: Row[] = [
      { id: 'a', thread_id: T, parent_id: null, author_id: 'u_a', mentions: null, participants: ['u_a'], created_at: '1' },
      { id: 'a.1', thread_id: T, parent_id: 'a', thread_root_id: 'a', author_id: 'u_b', mentions: null, participants: null, created_at: '2' },
    ];
    const engine = discussionEngine(rows, { failUpdate: true });
    const error = vi.fn();
    installCommentParticipants(engine, { warn: vi.fn(), error });
    await handler(engine, 'afterInsert')({ result: rows[1], input: { data: {} } });
    expect(error).toHaveBeenCalledTimes(1);
    const [message] = error.mock.calls[0]!;
    expect(message).toContain('comment a');
    expect(message).toContain('os migrate comment-participants --apply');
  });

  it('re-checks after a pass that wrote: a reply that landed after the read is put back by the next pass', async () => {
    const rows: Row[] = [
      { id: 'a', thread_id: T, parent_id: null, author_id: 'u_a', mentions: null, participants: ['u_a'], created_at: '1' },
      { id: 'a.1', thread_id: T, parent_id: 'a', thread_root_id: 'a', author_id: 'u_b', mentions: null, participants: null, created_at: '2' },
    ];
    // B's reply's write lands; while it runs, C replies (a row the first pass never read).
    const engine = discussionEngine(rows, {
      afterUpdate: (n) => {
        if (n === 1) rows.push({ id: 'a.2', thread_id: T, parent_id: 'a', thread_root_id: 'a', author_id: 'u_c', mentions: null, participants: null, created_at: '3' });
      },
    });
    installCommentParticipants(engine, { warn: vi.fn() });
    await handler(engine, 'afterInsert')({ result: rows[1], input: { data: {} } });
    expect(rows[0]!.participants).toEqual(['u_a', 'u_b', 'u_c']);
    expect(engine.updates.map((u) => u.data.participants)).toEqual([['u_a', 'u_b'], ['u_a', 'u_b', 'u_c']]);
  });

  it('writes the updated_at stored at write time, not the one the discussion read saw', async () => {
    const rows: Row[] = [
      { id: 'a', thread_id: T, parent_id: null, author_id: 'u_a', mentions: null, participants: null, updated_at: 'T1', created_at: '1' },
    ];
    const engine = discussionEngine(rows);
    const find = engine.find;
    // An edit lands between the discussion read and the rewrite.
    engine.find = async (object: string, query: Row) => {
      const out = await find(object, query);
      if ((query?.where as Row | undefined)?.thread_id === T) rows[0]!.updated_at = 'T2';
      return out;
    };
    await reconcileCommentThreadParticipants(engine, T, { apply: true });
    expect(engine.updates.map((u) => u.data.updated_at)).toEqual(['T2']);
  });

  it('lets the engine\'s referential cleanup of a deleted user through, and reconciles a top-level comment an import stores', async () => {
    const rows: Row[] = [
      { id: 'a', thread_id: T, parent_id: null, author_id: 'u_a', mentions: null, participants: null, created_at: '1' },
      { id: 'a.1', thread_id: T, parent_id: 'a', thread_root_id: 'a', author_id: 'u_b', mentions: null, participants: null, created_at: '2' },
    ];
    const engine = discussionEngine(rows);
    installCommentParticipants(engine, { warn: vi.fn() });
    const cleanup: Row = { participants: ['u_a'] };
    await handler(engine, 'beforeUpdate')({ session: { userId: 'u_x' }, referentialFieldClear: true, input: { data: cleanup } });
    expect(cleanup).toEqual({ participants: ['u_a'] });

    // A person's new thread reads nothing more; an import's top-level row reconciles its stored replies.
    await handler(engine, 'afterInsert')({ session: { userId: 'u_a' }, result: rows[0], input: { data: {} } });
    expect(engine.updates).toHaveLength(0);
    await handler(engine, 'afterInsert')({ session: { userId: 'u_a', preserveAudit: true }, result: rows[0], input: { data: {} } });
    expect(rows[0]!.participants).toEqual(['u_a', 'u_b']);
  });

  it('an update that names none of mentions, parent_id or thread_id reconciles nothing', async () => {
    const rows: Row[] = [{ id: 'a', thread_id: T, parent_id: null, author_id: 'u_a', mentions: null, participants: null, created_at: '1' }];
    const engine = discussionEngine(rows);
    installCommentParticipants(engine, { warn: vi.fn() });
    await handler(engine, 'afterUpdate')({ result: rows[0], input: { data: { body: 'edited' } }, previous: rows[0] });
    expect(engine.updates).toHaveLength(0);
    await handler(engine, 'afterUpdate')({ result: rows[0], input: { data: { mentions: '[]' } }, previous: rows[0] });
    expect(engine.updates.map((u) => u.data.id)).toEqual(['a']);
  });
});

describe('threadRootByRow — the thread root, by the same rule', () => {
  it('a reply at any depth carries its top-level comment; a top-level comment carries null; an orphan carries its own id', () => {
    const roots = threadRootByRow(ROWS);
    expect(roots.get('started')).toBeNull();
    expect(roots.get('replied.1')).toBe('replied');
    expect(roots.get('nested.1')).toBe('nested');
    expect(roots.get('nested.1.1')).toBe('nested');
    expect(roots.get('orphan')).toBe('orphan');
  });

  it('places a reply in exactly the thread participantsByThread lists its author in, past the hop bound too', () => {
    const chain: Row[] = [{ id: 'r', parent_id: null, author_id: 'u_root', mentions: null }];
    for (let i = 1; i <= 17; i++) chain.push({ id: `r.${i}`, parent_id: i === 1 ? 'r' : `r.${i - 1}`, author_id: `u_${i}`, mentions: null });
    const roots = threadRootByRow(chain);
    const lists = participantsByThread(chain);
    // Depth 15 is the deepest in a thread; depth 16 and deeper are in none.
    expect(roots.get('r.15')).toBe('r');
    expect(roots.get('r.16')).toBe('r.16');
    expect(roots.get('r.17')).toBe('r.17');
    for (const row of chain.slice(1)) {
      const inThread = roots.get(String(row.id)) === 'r';
      expect(lists.get('r')!.includes(String(row.author_id)), String(row.id)).toBe(inThread);
    }
  });
});

describe('the thread root — reconcile and create stamp', () => {
  const handler = (engine: ReturnType<typeof discussionEngine>, event: string) => {
    const found = engine.hooks.find((h) => h.event === event);
    if (!found) throw new Error(`no ${event} hook`);
    return found.handler;
  };

  it('a reconcile writes each wrong root, naming only the column that differs, and a second run writes nothing', async () => {
    const rows: Row[] = [
      { id: 'a', thread_id: T, parent_id: null, author_id: 'u_a', mentions: null, participants: ['u_a', 'u_b'], thread_root_id: 'stale', updated_at: 'T1', created_at: '1' },
      { id: 'a.1', thread_id: T, parent_id: 'a', author_id: 'u_b', mentions: null, participants: null, updated_at: 'T2', created_at: '2' },
      { id: 'a.1.1', thread_id: T, parent_id: 'a.1', author_id: 'u_b', mentions: null, participants: null, thread_root_id: 'a', created_at: '3' },
      { id: 'lost', thread_id: T, parent_id: 'gone', author_id: 'u_b', mentions: null, participants: null, created_at: '4' },
    ];
    const engine = discussionEngine(rows);
    const first = await reconcileCommentThreadParticipants(engine, T, { apply: true });
    expect(first).toEqual({ threads: 1, changed: 3, roots: 3, failures: 0 });
    expect(engine.updates.map((u) => u.data)).toEqual([
      { id: 'a', thread_root_id: null, updated_at: 'T1' },
      { id: 'a.1', thread_root_id: 'a', updated_at: 'T2' },
      { id: 'lost', thread_root_id: 'lost' },
    ]);
    expect(await reconcileCommentThreadParticipants(engine, T, { apply: true })).toEqual({ threads: 1, changed: 0, roots: 0, failures: 0 });
  });

  it('roots: false leaves the root alone (a sys_comment that does not declare it)', async () => {
    const rows: Row[] = [
      { id: 'a', thread_id: T, parent_id: null, author_id: 'u_a', mentions: null, participants: ['u_a', 'u_b'], created_at: '1' },
      { id: 'a.1', thread_id: T, parent_id: 'a', author_id: 'u_b', mentions: null, participants: null, created_at: '2' },
    ];
    const engine = discussionEngine(rows);
    expect(await reconcileCommentThreadParticipants(engine, T, { apply: true, roots: false })).toEqual({ threads: 1, changed: 0, roots: 0, failures: 0 });
    expect(engine.updates).toHaveLength(0);
  });

  it('a delete that strands a reply re-roots it to its own id; a re-point moves its root', async () => {
    const rows: Row[] = [
      { id: 'a', thread_id: T, parent_id: null, author_id: 'u_a', mentions: null, participants: ['u_a', 'u_b'], created_at: '1' },
      { id: 'b', thread_id: T, parent_id: null, author_id: 'u_a', mentions: null, participants: ['u_a'], created_at: '2' },
      { id: 'a.1', thread_id: T, parent_id: 'a', thread_root_id: 'a', author_id: 'u_b', mentions: null, participants: null, created_at: '3' },
      { id: 'a.1.1', thread_id: T, parent_id: 'a.1', thread_root_id: 'a', author_id: 'u_b', mentions: null, participants: null, created_at: '4' },
    ];
    const engine = discussionEngine(rows);
    installCommentParticipants(engine, { warn: vi.fn() });
    // a.1 is re-pointed under b: it and its reply move.
    rows[2]!.parent_id = 'b';
    await handler(engine, 'afterUpdate')({ result: rows[2], input: { data: { parent_id: 'b' } }, previous: rows[2] });
    expect([rows[2]!.thread_root_id, rows[3]!.thread_root_id]).toEqual(['b', 'b']);
    // a.1 is deleted: its reply is stranded, in no thread.
    const [deleted] = rows.splice(2, 1);
    await handler(engine, 'afterDelete')({ previous: deleted, input: {} });
    expect(rows.find((r) => r.id === 'a.1.1')!.thread_root_id).toBe('a.1.1');
  });

  it('a user\'s reply stamps only itself: the discussion\'s unstamped backlog waits for the backfill, a stamped root is still corrected', async () => {
    const backlog = Array.from({ length: 50 }, (_, i): Row => ({
      id: `old.${i}`, thread_id: T, parent_id: 'a', author_id: 'u_b', mentions: null, participants: null, created_at: `0${i}`,
    }));
    const rows: Row[] = [
      { id: 'a', thread_id: T, parent_id: null, author_id: 'u_a', mentions: null, participants: ['u_a', 'u_b'], created_at: '00' },
      ...backlog,
      // stamped, but wrong: corrected by any reconcile
      { id: 'moved', thread_id: T, parent_id: 'a', thread_root_id: 'elsewhere', author_id: 'u_b', mentions: null, participants: null, created_at: '1' },
      // the new reply, under an unstamped parent: the create could not stamp it
      { id: 'new', thread_id: T, parent_id: 'old.3', thread_root_id: null, author_id: 'u_c', mentions: null, participants: null, created_at: '2' },
    ];
    const engine = discussionEngine(rows);
    installCommentParticipants(engine, { warn: vi.fn() });
    await handler(engine, 'afterInsert')({ result: rows[rows.length - 1], input: { data: {} } });
    const rootWrites = engine.updates.filter((u) => 'thread_root_id' in u.data).map((u) => [u.data.id, u.data.thread_root_id]);
    expect(rootWrites).toEqual([['moved', 'a'], ['new', 'a']]);
    expect(backlog.every((r) => r.thread_root_id === undefined)).toBe(true);
    // The backfill (no stampOnly) stamps the backlog.
    const backfill = await reconcileCommentThreadParticipants(engine, T, { apply: true });
    expect(backfill.roots).toBe(50);
    expect(backlog.every((r) => r.thread_root_id === 'a')).toBe(true);
  });

  it('a create stamps a reply from its parent and a top-level comment with null, over a client value', async () => {
    const parents: Row[] = [
      { id: 'top', thread_id: T, parent_id: null },
      { id: 'top.1', thread_id: T, parent_id: 'top', thread_root_id: 'top' },
      { id: 'unstamped', thread_id: T, parent_id: 'top', thread_root_id: null },
      { id: 'stranded', thread_id: T, parent_id: 'gone', thread_root_id: 'stranded' },
      { id: 'elsewhere', thread_id: 'doc:2', parent_id: null },
    ];
    const engine = discussionEngine(parents);
    const reads: Row[] = [];
    const find = engine.find;
    engine.find = async (object: string, query: Row) => {
      reads.push(query);
      const where = (query?.where ?? {}) as Row;
      const ids = (where.id as { $in?: string[] } | undefined)?.$in;
      return ids ? parents.filter((p) => ids.includes(String(p.id))) : find(object, query);
    };
    installCommentParticipants(engine, { warn: vi.fn() });
    const make = (parent: string | null): Row => ({ thread_id: T, parent_id: parent, author_id: 'u_x', thread_root_id: 'forged' });
    const rows = [make(null), make('top'), make('top.1'), make('unstamped'), make('stranded'), make('elsewhere'), make('missing')];
    await handler(engine, 'beforeInsert')({ input: { data: rows } });
    expect(rows.map((r) => r.thread_root_id)).toEqual([null, 'top', 'top', null, null, null, null]);
    // One read of the parents, as the platform.
    expect(reads).toHaveLength(1);
    expect(reads[0]!.context).toEqual({ isSystem: true });
  });

  it('a parent read that fails stamps null and says so at warn; the insert goes on', async () => {
    const engine = discussionEngine([]);
    engine.find = async () => {
      throw new Error('db down');
    };
    const warn = vi.fn();
    installCommentParticipants(engine, { warn });
    const reply: Row = { thread_id: T, parent_id: 'p', author_id: 'u_x', thread_root_id: 'forged' };
    await handler(engine, 'beforeInsert')({ input: { data: reply } });
    expect(reply.thread_root_id).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('a non-system update\'s root never lands; the platform\'s own write does', async () => {
    const engine = discussionEngine([]);
    installCommentParticipants(engine, { warn: vi.fn() });
    const before = handler(engine, 'beforeUpdate');
    const forged: Row = { thread_root_id: 'x', body: 'y' };
    await before({ session: { userId: 'u_a', preserveAudit: true }, input: { data: forged } });
    expect(forged).toEqual({ body: 'y' });
    const platform: Row = { thread_root_id: 'a' };
    await before({ session: { isSystem: true, preserveAudit: true }, input: { data: platform } });
    expect(platform).toEqual({ thread_root_id: 'a' });
  });
});
