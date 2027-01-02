// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48394] The record history read over the real engine and the real SQLite
 * driver, with ledger rows placed by hand so their times, ids and shapes are
 * exact. The security service is a stub answering the two questions the read
 * asks; the composition with the real one is
 * `packages/qa/dogfood/test/record-history.dogfood.test.ts`.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import { RecordHistoryResponseSchema, type RecordHistoryResponse } from '@objectstack/spec/api';

import { AuditPlugin } from './audit-plugin.js';
import { encodeThreadsCursor } from './comment-threads-query.js';
import { installDefaultOrganization } from './default-organization.testkit.js';
import { createRecordHistoryReader, RECORD_HISTORY_SCAN_LIMIT, servedChangesOf } from './record-history.js';

const LEDGER = 'sys_audit_log';
const DEAL = 'rh_deal';
const QUIET = 'rh_quiet';
const SYS = { isSystem: true } as any;
const ME = { userId: 'u_me' } as any;
const DAY = 86_400_000;
const T0 = Date.parse('2026-03-01T00:00:00.000Z');
const at = (days: number, ms = 0) => new Date(T0 + days * DAY + ms).toISOString();

const text = (name: string, extra: object = {}) => ({ name, label: name, type: 'text' as const, ...extra });
const fields = {
  title: text('title'),
  status: text('status'),
  secret: text('secret'),
  quiet: text('quiet', { fieldHistory: false }),
  doc: { name: 'doc', label: 'doc', type: 'json' as const },
  pin: { name: 'pin', label: 'pin', type: 'password' as const },
};
const deal = { name: DEAL, label: 'Deal', nameField: 'title', enable: { trackHistory: true, activities: false }, fields };
const quiet = { name: QUIET, label: 'Quiet', nameField: 'title', enable: {}, fields: { title: text('title') } };

describe('[#48394] the record history read', () => {
  let kernel: ObjectKernel;
  let engine: ObjectQL;
  let n = 0;
  let org = '';
  let served = ['title', 'status', 'quiet', 'doc', 'pin'];
  let activity = true;
  const reader = createRecordHistoryReader({
    getEngine: () => engine,
    getSecurity: () => ({
      getReadableFields: async () => served,
      getQueryableFields: async () => served,
      canReadObject: async (object: string) => object === 'sys_activity' && activity,
    }) as any,
  });

  /** A stored record with no ledger row of its own yet. */
  const record = async (createdAt: string | null = at(0)) => {
    const row = await engine.insert(DEAL, { title: 'x' }, { context: SYS });
    const id = String(row.id);
    const driver = (engine as any).getDriverForObject(DEAL);
    await (engine as any).delete(LEDGER, { where: { record_id: id }, multi: true, context: SYS }).catch(() => undefined);
    await driver.updateMany?.(DEAL, { where: { id } }, { created_at: createdAt });
    org = String(row.organization_id ?? (await (engine as any).findOne(DEAL, { where: { id }, context: SYS })).organization_id);
    return id;
  };
  const row = async (id: string, action: string, when: string, extra: Record<string, unknown> = {}) => {
    const rid = (extra.id as string) ?? `row_${String(++n).padStart(6, '0')}`;
    const json = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
    const { from, to, ...rest } = extra;
    await (engine as any).getDriverForObject(LEDGER).create(LEDGER, {
      action, object_name: DEAL, record_id: id, user_id: 'u_a', ip_address: '10.0.0.9', tenant_id: org,
      old_value: json(from), new_value: json(to), ...rest, id: rid, created_at: when,
    });
    return rid;
  };
  const change = (id: string, when: string, from: object, to: object, extra = {}) => row(id, 'update', when, { from, to, ...extra });
  const ask = (id: string, more: { limit?: number; cursor?: string; context?: any; object?: string } = {}) =>
    reader.readRecordHistory({ object: DEAL, id, limit: 50, context: ME, ...more });
  const history = async (id: string, more = {}): Promise<RecordHistoryResponse> => {
    const answer = await ask(id, more);
    if (answer.kind !== 'history') throw new Error(answer.kind);
    return RecordHistoryResponseSchema.parse(answer.history) as RecordHistoryResponse;
  };
  const statuses = (h: RecordHistoryResponse) => h.entries.map((e) => (e.changes[0]?.to as string) ?? e.action);

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } } as any);
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AuditPlugin());
    await kernel.bootstrap();
    engine = kernel.getService<ObjectQL>('objectql');
    engine.registerDriver(new SqliteWasmDriver({ filename: ':memory:' }), true);
    for (const object of [deal, quiet]) engine.registry.registerObject(object as any, 'com.objectstack.audit.test.record-history');
    await (engine as any).syncSchemas?.();
    await engine.init();
    await installDefaultOrganization(engine as any);
  }, 60_000);
  afterAll(async () => {
    await kernel?.shutdown();
  });

  it('answers changes with old and new value, who and when, and nothing else of the row', async () => {
    const id = await record();
    await row(id, 'create', at(0), { to: { title: 'x', status: 'open' } });
    await change(id, at(1), { status: 'open' }, { status: 'won' }, {
      metadata: JSON.stringify({ performed_by: 'helper', agent_run_id: 'run_1', impersonated_by: 'u_admin', confirmation_id: 'c1' }),
    });
    await row(id, 'read', at(2));
    await row(id, 'download', at(2), { file_name: 'a.pdf' });
    await change(id, at(2), { status: 'x' }, { status: 'other-organization' }, { tenant_id: 'org_other' });
    await row('another', 'update', at(2), { from: { status: 'a' }, to: { status: 'b' } });
    const h = await history(id);
    expect(h).toEqual({
      entries: [
        {
          id: expect.any(String), at: at(1), action: 'update',
          actor: { id: 'u_a', performedBy: 'helper', agentRunId: 'run_1', impersonatedBy: 'u_admin' },
          changes: [{ field: 'status', from: 'open', to: 'won' }],
        },
        { id: expect.any(String), at: at(0), action: 'create', actor: { id: 'u_a' }, changes: [] },
      ],
      nextCursor: null,
      complete: true,
    });
  });

  it('leaves out a field the reader is not served, and an update with no other field', async () => {
    const id = await record();
    await row(id, 'create', at(0));
    await change(id, at(1), { secret: 'S1', status: 'a' }, { secret: 'S2', status: 'b' });
    await change(id, at(2), { secret: 'S2' }, { secret: 'S3' });
    const h = await history(id, { limit: 2 });
    expect(JSON.stringify(h)).not.toMatch(/secret|S[123]/);
    expect(h.entries.map((e) => e.action)).toEqual(['update', 'create']);
    // A withheld change after the last entry answers no cursor either.
    const only = await record();
    await change(only, at(1), { secret: 'S1' }, { secret: 'S2' });
    await change(only, at(2), { status: 'a' }, { status: 'b' });
    expect((await history(only, { limit: 1 })).nextCursor).toBeNull();
    served = [...served, 'secret'];
    try {
      expect((await history(id)).entries).toHaveLength(3);
    } finally {
      served = served.filter((f) => f !== 'secret');
    }
  });

  it('names a field without values by the whole field rule as declared today, and drops a key that is no field', () => {
    const r = {
      old_value: JSON.stringify({ quiet: 'q1', doc: { a: 1 }, pin: 'p1', gone: 'g1', status: 's1' }),
      new_value: JSON.stringify({ quiet: 'q2', doc: { a: 2 }, pin: 'p2', gone: 'g2', status: 's2', constructor: 'x' }),
    };
    expect(servedChangesOf(r, deal as any, null)).toEqual([
      { field: 'quiet' }, { field: 'doc' }, { field: 'pin' }, { field: 'status', from: 's1', to: 's2' },
    ]);
    const opted = { ...deal, fields: { ...fields, doc: { ...fields.doc, trackHistory: true } } };
    expect(servedChangesOf(r, opted as any, null)[1]).toEqual({ field: 'doc', from: { a: 1 }, to: { a: 2 } });
    const off = { ...deal, enable: { trackHistory: true, fieldHistory: false } };
    expect(servedChangesOf(r, off as any, null)).toEqual(['quiet', 'doc', 'pin', 'status'].map((field) => ({ field })));
    const upkeep = { ...deal, fields: { status: { ...fields.status, hidden: true, readonly: true, system: true } } };
    expect(servedChangesOf(r, upkeep as any, null)).toEqual([]);
  });

  describe('where the history starts', () => {
    it("starts at the record's own create row", async () => {
      const id = await record(at(10));
      await change(id, at(1), { status: 'a' }, { status: 'early' });
      await row(id, 'create', at(10));
      await change(id, at(11), { status: 'a' }, { status: 'own' });
      expect(statuses(await history(id))).toEqual(['own', 'create']);
      // A cursor older than the start answers nothing.
      const past = encodeThreadsCursor({ createdAt: at(5), id: 'zzz' });
      expect(await history(id, { cursor: past })).toEqual({ entries: [], nextCursor: null, complete: true });
    });

    it('keeps a change stored in the millisecond of the create row, unless a delete shares it', async () => {
      for (const [withDelete, expected] of [[false, ['later', 'create', 'same']], [true, ['later', 'create']]] as const) {
        const id = await record();
        if (withDelete) await row(id, 'delete', at(0), { id: `a_${id}` });
        await change(id, at(0), { status: 'a' }, { status: 'same' }, { id: `b_${id}` });
        await row(id, 'create', at(0), { id: `c_${id}` });
        await change(id, at(1), { status: 'a' }, { status: 'later' });
        expect(statuses(await history(id))).toEqual(expected);
      }
    });

    it('keeps the history of a restored record, across a page boundary too', async () => {
      const id = await record();
      await row(id, 'create', at(0));
      await change(id, at(1), { status: 'a' }, { status: 'b' });
      await row(id, 'delete', at(2), { from: { title: 'x', status: 'b' } });
      await row(id, 'restore', at(3));
      await change(id, at(4), { status: 'b' }, { status: 'c' });
      const all = ['c', 'restore', 'delete', 'b', 'create'];
      expect(statuses(await history(id))).toEqual(all);
      const paged: string[] = [];
      let cursor: string | undefined;
      do {
        const page: RecordHistoryResponse = await history(id, { limit: 2, ...(cursor ? { cursor } : {}) });
        paged.push(...statuses(page));
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      expect(paged).toEqual(all);
    });

    it('ends before a delete no restore follows, and before a purge', async () => {
      for (const end of ['delete', 'purge']) {
        const id = await record();
        await change(id, at(1), { status: 'a' }, { status: 'before' });
        await row(id, end, at(2));
        await change(id, at(3), { status: 'a' }, { status: 'after' });
        const h = await history(id);
        expect(statuses(h)).toEqual(['after']);
        expect(h.complete).toBe(false);
      }
    });

    it("with no create row, takes no row older than the record's creation, and none at all when that is unknown", async () => {
      const id = await record(at(5));
      await change(id, at(4), { status: 'a' }, { status: 'older' });
      await change(id, at(6), { status: 'a' }, { status: 'newer' });
      expect(await history(id)).toMatchObject({ entries: [{ changes: [{ to: 'newer' }] }], complete: false });
      const undated = await record(null);
      await change(undated, at(6), { status: 'a' }, { status: 'b' });
      expect(await history(undated)).toEqual({ entries: [], nextCursor: null, complete: false });
    });
  });

  it('pages every entry once, newest first, through many rows of one millisecond', async () => {
    const id = await record();
    await row(id, 'create', at(0));
    const expected: string[] = [];
    for (let i = 0; i < 230; i++) expected.push(await change(id, at(1), { status: 'a' }, { status: `s${i}` }));
    for (let i = 0; i < 20; i++) expected.push(await change(id, at(2, i), { status: 'a' }, { status: `t${i}` }));
    const got: string[] = [];
    let cursor: string | undefined;
    do {
      const page: RecordHistoryResponse = await history(id, { limit: 33, ...(cursor ? { cursor } : {}) });
      got.push(...page.entries.map((e) => e.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(got.slice(0, -1)).toEqual(expected.reverse());
  });

  it('reads a bounded number of rows for one page and says where to go on', async () => {
    const id = await record();
    await row(id, 'create', at(0));
    for (let i = 0; i < RECORD_HISTORY_SCAN_LIMIT; i++) await change(id, at(1, i), { secret: 'a' }, { secret: 'b' });
    const first = await history(id);
    expect(first.entries).toEqual([]);
    expect(first.nextCursor).not.toBeNull();
    expect(statuses(await history(id, { cursor: first.nextCursor! }))).toEqual(['create']);
  }, 60_000);

  it('answers nobody it should not', async () => {
    const id = await record();
    expect((await ask('no-such-record')).kind).toBe('no_record');
    expect((await ask(id, { cursor: 'not-a-cursor' })).kind).toBe('invalid_cursor');
    expect((await ask(id, { object: QUIET })).kind).toBe('not_offered');
    // The platform's own objects, although sys_user declares trackHistory: true.
    expect((await ask('u_a', { object: 'sys_user' })).kind).toBe('not_offered');
    activity = false;
    try {
      expect((await ask(id)).kind).toBe('forbidden');
    } finally {
      activity = true;
    }
  });
});
