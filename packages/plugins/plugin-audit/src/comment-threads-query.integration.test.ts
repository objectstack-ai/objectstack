// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The comment threads read through the real engine — what only the real
 * engine and driver decide.
 *
 * Same rig as `comment-participants.integration.test.ts`: real kernel, real
 * ObjectQL, real AuditPlugin, real SQLite driver; the read is
 * `queryCommentThreads`, the body the route runs after its shell. Pinned
 * here: the list filter in its array form scoping the threads to the records
 * it selects (the planned scope placed in a real comment read), top-level
 * only and newest first, the reply count over nested replies and the latest
 * repliers from the stored author columns, the record names by the object's
 * title field, the resolved and "involving me" toggles over the stored
 * columns, and the keyset cursor walking every thread exactly once while a
 * comment is posted between pages and while two threads share a creation
 * time; and the reply count and repliers taken from the stored thread root
 * (a reply three deep counted, the latest three distinct repliers, an orphan
 * left out) giving the same answer to two users before the backfill (no
 * reply stamped), half way through it, and after it.
 *
 * The composition with the security service — members with different row
 * scope, a view past the id cap answered in full as one threads statement,
 * the PostgreSQL cell — is
 * `packages/qa/dogfood/test/comment-threads-query.dogfood.test.ts`, which can
 * compose plugin-security and the SQL driver where this package cannot.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';

import { AuditPlugin } from './audit-plugin.js';
import { backfillCommentParticipants } from './comment-participants-backfill.js';
import { queryCommentThreads } from './comment-threads-query.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const COMMENT = 'sys_comment';
const ACCOUNT = 'ctq_account';
const HARNESS_PACKAGE = 'com.objectstack.audit.test.comment-threads-query';

const SYS = { isSystem: true } as const;
const as = (userId: string) => ({ userId, positions: ['org_member'] }) as any;
const ANN = as('u_ann');
const BEN = as('u_ben');
const CAL = as('u_cal');
const DEE = as('u_dee');

const accountObject = {
  name: ACCOUNT,
  label: 'Account',
  nameField: 'title',
  fields: {
    title: { name: 'title', label: 'Title', type: 'text' as const },
    status: { name: 'status', label: 'Status', type: 'text' as const },
  },
};

type Row = Record<string, any>;

describe('the comment threads read on the real engine and SQLite', () => {
  let kernel: ObjectKernel;
  let engine: ObjectQL;
  const acc: Record<string, string> = {};
  const root: Record<string, string> = {};

  const post = async (accountKey: string, by: Row, extra: Row = {}): Promise<string> => {
    const created = await engine.insert(COMMENT, { thread_id: `${ACCOUNT}:${acc[accountKey]}`, body: 'text', ...extra }, { context: by });
    return String(created.id);
  };
  const read = (by: Row, request: Row) => queryCommentThreads(engine as any, { object: ACCOUNT, ...request } as any, by);
  const ids = (answer: { threads: Array<{ comment: Row }> }) => answer.threads.map((t) => String(t.comment.id));
  const OPEN_FILTER = [['status', '=', 'open']];

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AuditPlugin());
    await kernel.bootstrap();
    engine = kernel.getService<ObjectQL>('objectql');
    const driver = new SqliteWasmDriver({ filename: ':memory:' });
    await driver.connect();
    engine.registerDriver(driver, true);
    engine.registry.registerObject(accountObject as any, HARNESS_PACKAGE);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);

    // Five accounts; the filter `status = open` selects three of them.
    for (const [key, status] of [['a1', 'open'], ['a2', 'open'], ['a3', 'open'], ['a4', 'closed'], ['a5', 'closed']] as const) {
      acc[key] = String((await engine.insert(ACCOUNT, { title: `Account ${key}`, status }, { context: SYS })).id);
    }
    // Oldest first: a1's thread, a4's (outside the filter), a2's resolved one, a3's mention, a2's second.
    root.a1 = await post('a1', ANN);
    root.a4 = await post('a4', ANN);
    root.a2resolved = await post('a2', BEN);
    root.a3 = await post('a3', DEE, { mentions: JSON.stringify(['u_cal']) });
    root.a2 = await post('a2', DEE);
    // Replies on a1's thread, one nested two deep, four distinct repliers.
    const r1 = await post('a1', BEN, { parent_id: root.a1 });
    await post('a1', CAL, { parent_id: r1 });
    await post('a1', DEE, { parent_id: root.a1 });
    await post('a1', ANN, { parent_id: r1 });
    await post('a1', BEN, { parent_id: root.a1 });
    await engine.update(COMMENT, { is_resolved: true }, { where: { id: root.a2resolved }, context: SYS });
  }, 120_000);

  afterAll(async () => {
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  it('a filter selecting 3 of 5 records answers only the open top-level threads on those 3, newest first', async () => {
    const answer = await read(ANN, { filter: OPEN_FILTER });
    expect(ids(answer)).toEqual([root.a2, root.a3, root.a1]);
    expect(answer.nextCursor).toBeNull();
    for (const t of answer.threads) {
      expect(t.comment.parent_id ?? null).toBeNull();
      expect(t.comment.object_name).toBe(ACCOUNT);
    }
  });

  it('each thread carries its record\'s id and title, its replies at any depth and its latest three distinct repliers', async () => {
    const answer = await read(ANN, { filter: OPEN_FILTER });
    const a1 = answer.threads.find((t) => t.comment.id === root.a1)!;
    expect(a1.record).toEqual({ id: acc.a1, name: 'Account a1' });
    expect(a1.replyCount).toBe(5);
    // Newest first: Ben (the last reply), Ann, Dee — Cal replied earlier and is the fourth.
    expect(a1.repliers.map((r) => r.id)).toEqual(['u_ben', 'u_ann', 'u_dee']);
    const a3 = answer.threads.find((t) => t.comment.id === root.a3)!;
    expect(a3).toMatchObject({ record: { id: acc.a3, name: 'Account a3' }, replyCount: 0, repliers: [] });
  });

  it('showResolved answers the resolved thread too; the object form of the same filter answers the same', async () => {
    expect(ids(await read(ANN, { filter: OPEN_FILTER, showResolved: true }))).toEqual([root.a2, root.a3, root.a2resolved, root.a1]);
    expect(ids(await read(ANN, { filter: { status: 'open' } }))).toEqual([root.a2, root.a3, root.a1]);
  });

  it('no filter answers every record\'s threads', async () => {
    expect(ids(await read(ANN, {}))).toEqual([root.a2, root.a3, root.a4, root.a1]);
  });

  it('onlyMine answers the threads the caller started, replied in or is mentioned in', async () => {
    expect(ids(await read(ANN, { filter: OPEN_FILTER, onlyMine: true }))).toEqual([root.a1]);
    expect(ids(await read(CAL, { filter: OPEN_FILTER, onlyMine: true }))).toEqual([root.a3, root.a1]);
    expect(ids(await read(DEE, { filter: OPEN_FILTER, onlyMine: true }))).toEqual([root.a2, root.a3, root.a1]);
    expect(ids(await read(as('u_nobody'), { filter: OPEN_FILTER, onlyMine: true }))).toEqual([]);
  });

  it('limit and cursor walk every thread once, with no repeat, while a new comment is posted between pages', async () => {
    const seen: string[] = [];
    let cursor: string | undefined;
    let posted: string | undefined;
    for (let pageNo = 0; pageNo < 10; pageNo++) {
      const answer = await read(BEN, { showResolved: true, limit: 2, ...(cursor ? { cursor } : {}) });
      seen.push(...ids(answer));
      if (pageNo === 0) posted = await post('a1', CAL);
      if (!answer.nextCursor) break;
      cursor = answer.nextCursor;
    }
    expect(seen).toEqual([root.a2, root.a3, root.a2resolved, root.a4, root.a1]);
    expect(new Set(seen).size).toBe(seen.length);
    // The comment posted mid-walk is newer than the first page, so it is the next first page's head.
    expect(ids(await read(BEN, { showResolved: true, limit: 1 }))).toEqual([posted]);
    await engine.delete(COMMENT, { where: { id: posted }, context: SYS });
  });

  it('two threads with the same creation time are both answered once, ordered by id', async () => {
    const tieA = await post('a5', ANN);
    const tieB = await post('a5', ANN);
    const driver = engine.getDriverForObject(COMMENT) as any;
    const at = '2020-01-01T00:00:00.000Z';
    await driver.update(COMMENT, tieA, { created_at: at });
    await driver.update(COMMENT, tieB, { created_at: at });
    const filter = [['status', '=', 'closed']];
    const walked: string[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 10; i++) {
      const answer = await read(ANN, { filter, limit: 1, ...(cursor ? { cursor } : {}) });
      walked.push(...ids(answer));
      if (!answer.nextCursor) break;
      cursor = answer.nextCursor;
    }
    expect(walked).toEqual([root.a4, ...[tieA, tieB].sort().reverse()]);
  });

  it('counts a reply three deep, names the latest three distinct repliers and leaves an orphan out — the same for two users before, during and after the backfill', async () => {
    const key = 'a6';
    acc[key] = String((await engine.insert(ACCOUNT, { title: 'Account a6', status: 'review' }, { context: SYS })).id);
    const driver = engine.getDriverForObject(COMMENT) as any;
    let minute = 0;
    // Each comment one minute after the last, so "newest" never rests on a tie.
    const at = async (id: string) => {
      minute += 1;
      await driver.update(COMMENT, id, { created_at: `2021-03-01T10:${String(minute).padStart(2, '0')}:00.000Z` });
      return id;
    };
    const top = await at(await post(key, ANN));
    const r1 = await at(await post(key, BEN, { parent_id: top }));
    const r2 = await at(await post(key, CAL, { parent_id: r1 }));
    const r3 = await at(await post(key, DEE, { parent_id: r2 }));
    const r4 = await at(await post(key, ANN, { parent_id: top }));
    const r5 = await at(await post(key, BEN, { parent_id: r3 }));
    // An orphan on the same record: its parent is a comment of another record's discussion.
    const orphan = await at(
      String((await engine.insert(COMMENT, { thread_id: `${ACCOUNT}:${acc[key]}`, body: 'lost', parent_id: root.a1 }, { context: SYS })).id),
    );
    const replyIds = [r1, r2, r3, r4, r5, orphan];
    const stored = async (id: string) => (await engine.findOne(COMMENT, { where: { id }, context: SYS })) as Row;
    expect((await stored(r3)).thread_root_id).toBe(top);
    expect((await stored(orphan)).thread_root_id).toBe(orphan);

    const filter = [['status', '=', 'review']];
    const answerFor = async (by: Row) => {
      const answer = await read(by, { filter });
      return answer.threads.map((t) => ({ id: String(t.comment.id), replyCount: t.replyCount, repliers: t.repliers.map((r) => r.id) }));
    };
    const expected = [{ id: top, replyCount: 5, repliers: ['u_ben', 'u_ann', 'u_dee'] }];
    expect(await answerFor(ANN)).toEqual(expected);
    expect(await answerFor(BEN)).toEqual(expected);

    // A database written before the column: no reply stamped. The counts hold.
    for (const id of replyIds) await driver.update(COMMENT, id, { thread_root_id: null });
    expect(await answerFor(ANN)).toEqual(expected);
    expect(await answerFor(BEN)).toEqual(expected);

    // Half way: some replies stamped, some not. The counts hold.
    await driver.update(COMMENT, r1, { thread_root_id: top });
    await driver.update(COMMENT, r5, { thread_root_id: top });
    expect(await answerFor(ANN)).toEqual(expected);

    // After the backfill every reply carries its root, and the answer is the same.
    const report = await backfillCommentParticipants(engine as any, { info() {}, warn() {} }, { apply: true });
    expect(report.failures).toBe(0);
    expect((await stored(r2)).thread_root_id).toBe(top);
    expect((await stored(r3)).thread_root_id).toBe(top);
    expect((await stored(orphan)).thread_root_id).toBe(orphan);
    expect(await answerFor(ANN)).toEqual(expected);
    expect(await answerFor(BEN)).toEqual(expected);
  });
});
