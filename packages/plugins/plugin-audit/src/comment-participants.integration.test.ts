// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A comment thread stores who took part in it — through the real engine.
 *
 * Same rig as `comment-resolution.integration.test.ts`: real kernel, real
 * ObjectQL, real AuditPlugin, real SQLite driver. What is pinned here is what
 * only the real engine and driver decide: the column landing as a JSON list,
 * `participants: { $contains: USER }` answering by ELEMENT membership in one
 * read (each reader under their own context, through the comment read gate),
 * the after-write keeper's rewrite on a reply, a mention edit and a delete,
 * the client's value never landing (and the update-side strip reporting it),
 * and the stored-row backfill making pre-existing threads findable, once; and
 * the thread root the same keeper stores on each reply (stamped at create,
 * moved by a re-point, never a client's value, and backfilled, including on a
 * discussion with no top-level comment left).
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';

import { AuditPlugin } from './audit-plugin.js';
import { backfillCommentParticipants } from './comment-participants-backfill.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const COMMENT = 'sys_comment';
const BOARD = 'cp_board';
const HARNESS_PACKAGE = 'com.objectstack.audit.test.comment-participants';

const SYS = { isSystem: true } as const;
const as = (userId: string) => ({ userId, positions: ['org_member'] });
const A = as('u_a');
const B = as('u_b');
const C = as('u_c');
const D = as('u_d');
// `u_a1` shares a prefix with `u_a`: element membership must not answer it.
const A1 = as('u_a1');

const boardObject = {
  name: BOARD,
  label: 'Board',
  fields: { name: { name: 'name', label: 'Name', type: 'text' as const } },
};

type Row = Record<string, any>;

const silentLogger = { info() {}, warn() {} };

describe('sys_comment — a thread stores its participants, and "involving me" is one filter', () => {
  let kernel: ObjectKernel;
  let engine: ObjectQL;

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AuditPlugin());
    await kernel.bootstrap();

    engine = kernel.getService<ObjectQL>('objectql');
    const driver = new SqliteWasmDriver({ filename: ':memory:' });
    await driver.connect();
    engine.registerDriver(driver, true);
    engine.registry.registerObject(boardObject as any, HARNESS_PACKAGE);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
  }, 120_000);

  afterAll(async () => {
    if (kernel) {
      await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
    }
  }, 30_000);

  const newThread = async (): Promise<string> => {
    const board = await engine.insert(BOARD, { name: 'board' }, { context: SYS });
    return `${BOARD}:${board.id}`;
  };
  const post = async (thread: string, by: Row, extra: Row = {}): Promise<string> => {
    const created = await engine.insert(COMMENT, { thread_id: thread, body: 'text', ...extra }, { context: by });
    return String(created.id);
  };
  const read = async (id: string): Promise<Row> => (await engine.findOne(COMMENT, { where: { id }, context: SYS })) as Row;
  const involving = async (thread: string, reader: Row): Promise<string[]> => {
    const rows = (await engine.find(COMMENT, {
      where: { thread_id: thread, parent_id: { $null: true }, participants: { $contains: reader.userId } },
      fields: ['id'],
      context: reader,
    })) as Row[];
    return rows.map((r) => String(r.id)).sort();
  };

  it('A starts, B replies, C is mentioned in a reply: the filter finds the thread for A, B and C, never for D', async () => {
    const thread = await newThread();
    const root = await post(thread, A);
    await post(thread, B, { parent_id: root, mentions: JSON.stringify(['u_c']) });

    expect((await read(root)).participants).toEqual(['u_a', 'u_b', 'u_c']);
    for (const reader of [A, B, C]) expect(await involving(thread, reader), reader.userId).toEqual([root]);
    expect(await involving(thread, D)).toEqual([]);
    expect(await involving(thread, A1)).toEqual([]);
  });

  it('a reply two levels deep adds its author to the first comment\'s list, and a reply keeps none of its own', async () => {
    const thread = await newThread();
    const root = await post(thread, A);
    const reply = await post(thread, B, { parent_id: root });
    const deep = await post(thread, D, { parent_id: reply });

    expect((await read(root)).participants).toEqual(['u_a', 'u_b', 'u_d']);
    expect((await read(reply)).participants ?? null).toBeNull();
    expect((await read(deep)).participants ?? null).toBeNull();
    expect(await involving(thread, D)).toEqual([root]);
  });

  it('keeping the list is not an edit of the thread: a reply leaves the first comment\'s updated_at as it was', async () => {
    const thread = await newThread();
    const root = await post(thread, A);
    const before = (await read(root)).updated_at;
    await post(thread, B, { parent_id: root });
    const after = await read(root);
    expect(after.participants).toEqual(['u_a', 'u_b']);
    expect(after.updated_at).toEqual(before);
    expect(after.is_edited).toBe(false);
  });

  it('an edit that drops a mention, and a deleted reply, take the person off the list', async () => {
    const thread = await newThread();
    const root = await post(thread, A);
    const reply = await post(thread, B, { parent_id: root, mentions: JSON.stringify(['u_c']) });
    expect((await read(root)).participants).toEqual(['u_a', 'u_b', 'u_c']);

    await engine.update(COMMENT, { mentions: '[]' }, { where: { id: reply }, context: B });
    expect((await read(root)).participants).toEqual(['u_a', 'u_b']);
    expect(await involving(thread, C)).toEqual([]);

    await engine.delete(COMMENT, { where: { id: reply }, context: B });
    expect((await read(root)).participants).toEqual(['u_a']);
    expect(await involving(thread, B)).toEqual([]);
  });

  it('a client-supplied list never lands: the create stamp replaces it, and an update has it stripped and reported', async () => {
    const thread = await newThread();
    const root = await post(thread, A, { participants: ['u_d'] });
    expect((await read(root)).participants).toEqual(['u_a']);

    const drops: Row[] = [];
    await engine.update(
      COMMENT,
      { participants: ['u_d'] },
      { where: { id: root }, context: A, onFieldsDropped: (e: Row) => drops.push(e) },
    );
    expect((await read(root)).participants).toEqual(['u_a']);
    expect(drops.flatMap((e) => e.fields ?? [])).toContain('participants');
    expect(await involving(thread, D)).toEqual([]);
  });

  it('a reply moved to another thread of the record, or to another record, leaves the list it left and joins the other', async () => {
    const thread = await newThread();
    const x = await post(thread, A);
    const y = await post(thread, B);
    const reply = await post(thread, C, { parent_id: x });
    expect((await read(x)).participants).toEqual(['u_a', 'u_c']);

    await engine.update(COMMENT, { parent_id: y }, { where: { id: reply }, context: SYS });
    expect((await read(x)).participants).toEqual(['u_a']);
    expect((await read(y)).participants).toEqual(['u_b', 'u_c']);

    const other = await newThread();
    const z = await post(other, D);
    await engine.update(COMMENT, { thread_id: other, parent_id: z }, { where: { id: reply }, context: SYS });
    expect((await read(y)).participants).toEqual(['u_b']);
    expect((await read(z)).participants).toEqual(['u_d', 'u_c']);
  });

  it('deleting a first comment that has replies leaves each orphaned reply as a thread of its own with its own list', async () => {
    const thread = await newThread();
    const root = await post(thread, A);
    const reply = await post(thread, B, { parent_id: root, mentions: JSON.stringify(['u_c']) });
    await engine.delete(COMMENT, { where: { id: root }, context: SYS });
    // `parent_id` is a default (set_null) lookup: the engine's referential cleanup clears it, and the reply starts a thread.
    const orphan = await read(reply);
    expect(orphan.parent_id ?? null).toBeNull();
    expect(orphan.participants).toEqual(['u_b', 'u_c']);
    expect(await involving(thread, C)).toEqual([reply]);
  });

  it('the backfill pages past one page and reconciles every discussion once', async () => {
    const threads = [await newThread(), await newThread(), await newThread()];
    const roots: string[] = [];
    for (const thread of threads) {
      const root = await post(thread, A);
      await post(thread, B, { parent_id: root });
      roots.push(root);
      await engine.update(COMMENT, { id: root, participants: null }, { context: SYS });
    }
    const report = await backfillCommentParticipants(engine as any, silentLogger, { apply: true, pageSize: 1 });
    expect(report.failures).toBe(0);
    expect(report.changed).toBeGreaterThanOrEqual(3);
    for (const root of roots) expect((await read(root)).participants).toEqual(['u_a', 'u_b']);
    const again = await backfillCommentParticipants(engine as any, silentLogger, { apply: true, pageSize: 1 });
    expect(again.changed).toBe(0);
  });

  it('the backfill makes threads written before the column findable, and a second run changes nothing', async () => {
    const thread = await newThread();
    const root = await post(thread, A);
    await post(thread, B, { parent_id: root, mentions: JSON.stringify(['u_c']) });
    const lone = await post(thread, D);
    // As a database written before the column: no list on any row.
    for (const id of [root, lone]) await engine.update(COMMENT, { id, participants: null }, { context: SYS });
    expect(await involving(thread, C)).toEqual([]);

    const dry = await backfillCommentParticipants(engine as any, silentLogger);
    expect(dry.apply).toBe(false);
    expect(dry.changed).toBeGreaterThanOrEqual(2);
    expect(dry.failures).toBe(0);
    expect(await involving(thread, C)).toEqual([]);

    const applied = await backfillCommentParticipants(engine as any, silentLogger, { apply: true });
    expect(applied.changed).toBe(dry.changed);
    expect(applied.failures).toBe(0);
    expect(await involving(thread, C)).toEqual([root]);
    expect(await involving(thread, D)).toEqual([lone]);
    expect((await read(root)).participants).toEqual(['u_a', 'u_b', 'u_c']);

    const again = await backfillCommentParticipants(engine as any, silentLogger, { apply: true });
    expect(again.changed).toBe(0);
    expect(again.failures).toBe(0);
  });

  it('a reply is stored with its thread root at any depth, a top-level comment with none, and a client\'s value never lands', async () => {
    const thread = await newThread();
    const root = await post(thread, A, { thread_root_id: 'forged' });
    const r1 = await post(thread, B, { parent_id: root, thread_root_id: 'forged' });
    const r2 = await post(thread, C, { parent_id: r1 });
    const r3 = await post(thread, D, { parent_id: r2 });
    expect((await read(root)).thread_root_id ?? null).toBeNull();
    expect([(await read(r1)).thread_root_id, (await read(r2)).thread_root_id, (await read(r3)).thread_root_id]).toEqual([root, root, root]);

    const update = await engine.update(COMMENT, { id: r1, thread_root_id: 'forged' }, { context: B });
    expect((await read(r1)).thread_root_id).toBe(root);
    expect(JSON.stringify(update ?? null)).not.toContain('"thread_root_id":"forged"');
  });

  it('a reply moved under another thread of the record takes its replies\' roots with it', async () => {
    const thread = await newThread();
    const x = await post(thread, A);
    const y = await post(thread, A);
    const r1 = await post(thread, B, { parent_id: x });
    const r2 = await post(thread, C, { parent_id: r1 });
    await engine.update(COMMENT, { id: r1, parent_id: y }, { context: B });
    expect([(await read(r1)).thread_root_id, (await read(r2)).thread_root_id]).toEqual([y, y]);
  });

  it('the backfill stamps replies written before the column, on a discussion with no top-level comment left too', async () => {
    const thread = await newThread();
    const root = await post(thread, A);
    const r1 = await post(thread, B, { parent_id: root });
    const r2 = await post(thread, C, { parent_id: r1 });
    // A discussion whose only comment is a reply to a comment of another discussion: in no thread.
    const lonely = await newThread();
    const stray = String((await engine.insert(COMMENT, { thread_id: lonely, body: 'stray', parent_id: root }, { context: SYS })).id);
    expect((await read(stray)).thread_root_id).toBe(stray);
    const driver = engine.getDriverForObject(COMMENT) as any;
    for (const id of [r1, r2, stray]) await driver.update(COMMENT, id, { thread_root_id: null });

    const dry = await backfillCommentParticipants(engine as any, silentLogger);
    expect(dry.roots).toBeGreaterThanOrEqual(3);
    expect((await read(r2)).thread_root_id ?? null).toBeNull();

    const applied = await backfillCommentParticipants(engine as any, silentLogger, { apply: true, pageSize: 1 });
    expect(applied.failures).toBe(0);
    expect(applied.roots).toBe(dry.roots);
    expect([(await read(r1)).thread_root_id, (await read(r2)).thread_root_id, (await read(stray)).thread_root_id]).toEqual([root, root, stray]);
    // Keeping the root is not an edit of the reply.
    expect((await read(r2)).is_edited ?? false).toBe(false);

    const again = await backfillCommentParticipants(engine as any, silentLogger, { apply: true });
    expect(again.changed).toBe(0);
    expect(again.roots).toBe(0);
  });
});
