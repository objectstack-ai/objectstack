// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The `covered` margin ({@link RECORD_SYNC_COVER_MARGIN_MS}) guards a sync
 * still in flight as well as clock skew: a message published inside the
 * margin of a complete build's start is synced, so a document an in-flight
 * sync wrote late over the walk's is repaired by the later write's message.
 */

import { describe, it, expect, vi } from 'vitest';
import type { AdapterContext, IDataEngine, IKnowledgeAdapter } from '@objectstack/spec/contracts';
import type { KnowledgeDocument, KnowledgeSource } from '@objectstack/spec/ai';
import { DbQueueAdapter, type JobEngine } from '@objectstack/service-queue';
import { KnowledgeService } from './knowledge-service.js';
import { RECORD_SYNC_COVER_MARGIN_MS } from './knowledge-record-sync-queue.js';

type Row = Record<string, unknown>;

/** Rows of one object; `find` applies scalar equality, `$and`, `id: { $gt }` and `id: { $in }`, ordered by id. */
function makeEngine(initial: Row[]) {
  const rows = new Map<string, Row>(initial.map((r) => [String(r.id), { ...r }]));
  const matches = (row: Row, where: Record<string, unknown> | undefined): boolean => {
    if (!where) return true;
    for (const [key, value] of Object.entries(where)) {
      if (key === '$and') {
        if (!(value as Array<Record<string, unknown>>).every((c) => matches(row, c))) return false;
        continue;
      }
      if (value !== null && typeof value === 'object') {
        const among = (value as { $in?: unknown[] }).$in;
        if (among !== undefined) {
          if (!among.includes(row[key])) return false;
          continue;
        }
        const gt = (value as { $gt?: unknown }).$gt;
        if (gt === undefined) throw new Error(`engine double: condition on '${key}' is not implemented`);
        if (!(String(row[key]) > String(gt))) return false;
        continue;
      }
      if (row[key] !== value) return false;
    }
    return true;
  };
  const select = (where?: Record<string, unknown>) =>
    [...rows.values()].filter((r) => matches(r, where)).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const find = vi.fn(async (_object: string, query?: { where?: Record<string, unknown>; limit?: number }) => {
    const all = select(query?.where);
    return (typeof query?.limit === 'number' ? all.slice(0, query.limit) : all).map((r) => ({ ...r }));
  });
  const count = vi.fn(async (_object: string, query?: { where?: Record<string, unknown> }) => select(query?.where).length);
  return { rows, find, engine: { find, count } as unknown as IDataEngine };
}

/** An adapter that lists its documents, so a complete build runs its purge. */
function makeAdapter() {
  const docs = new Map<string, KnowledgeDocument>();
  const held: { fingerprint?: string; recipeHash?: string } = {};
  const adapter: IKnowledgeAdapter = {
    id: 'memory',
    embedding: { model: 'model-a', dimensions: 3 },
    async upsert(batch: KnowledgeDocument[]) {
      for (const doc of batch) docs.set(doc.id, doc);
    },
    async delete(ids: string[]) {
      for (const id of ids) docs.delete(id);
    },
    async search() {
      return [];
    },
    async listDocuments(_ctx: AdapterContext, page: { cursor?: string; limit: number }) {
      const all = [...docs.values()].map((d) => ({ documentId: d.id, ...(d.docHash ? { docHash: d.docHash } : {}) }));
      const start = page.cursor === undefined ? 0 : Number(page.cursor);
      const slice = all.slice(start, start + page.limit);
      return { documents: slice, ...(start + page.limit < all.length ? { nextCursor: String(start + page.limit) } : {}) };
    },
    async indexStatus() {
      return { ...held };
    },
    async beginBuild(ctx: AdapterContext) {
      if (held.fingerprint !== ctx.index!.fingerprint) {
        docs.clear();
        held.fingerprint = ctx.index!.fingerprint;
        delete held.recipeHash;
      }
    },
    async completeBuild(ctx: AdapterContext) {
      held.fingerprint = ctx.index!.fingerprint;
      held.recipeHash = ctx.index!.recipeHash;
    },
  };
  return { adapter, docs };
}

const SOURCE: KnowledgeSource = {
  name: 'kb',
  label: 'Knowledge base',
  adapter: 'memory',
  source: { kind: 'object', object: 'kb_article', content: ['title', 'body'] },
};

const message = (recordId: string) => ({ source: 'kb', object: 'kb_article', recordId, reason: 'event' });

/** A complete build of `kb` that ended `done` with its purge run, and when it began (epoch ms). */
async function afterPurgingBuild() {
  const db = makeEngine([
    { id: 'a1', title: 'Leave policy', body: 'Twenty days of paid leave' },
    { id: 'a2', title: 'Travel policy', body: 'Economy class under six hours' },
  ]);
  const { adapter, docs } = makeAdapter();
  const service = new KnowledgeService({
    dataEngine: db.engine,
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  });
  service.registerAdapter('memory', adapter);
  service.registerSource(SOURCE);
  const record = await service.rebuildSource('kb', { trigger: 'operator' });
  expect(record).toMatchObject({ status: 'done', result: { purged: 0 } });
  const startedAt = Date.parse(record.startedAt);
  expect(Number.isFinite(startedAt)).toBe(true);
  return { service, docs, db, startedAt };
}

describe('record sync — the covered margin guards a sync still in flight', () => {
  it('is the queue adapter\'s default message lease', () => {
    const queue = new DbQueueAdapter({ engine: {} as unknown as JobEngine, options: { autoStart: false } });
    const leaseMs = (queue as unknown as { opts: { leaseMs: number } }).opts.leaseMs;
    expect(RECORD_SYNC_COVER_MARGIN_MS).toBe(leaseMs);
  });

  it('a message published inside the margin of the build\'s start is synced, and repairs a document an in-flight sync wrote late', async () => {
    const { service, docs, db, startedAt } = await afterPurgingBuild();
    // The record was written 10 s before the build began; a sync that read it
    // before that write landed its store write after the walk's.
    db.rows.get('a1')!.title = 'Leave policy (revised)';
    const walked = docs.get('kb:a1')!;
    docs.set('kb:a1', { ...walked, content: 'Leave policy\nTwenty days of paid leave' });
    const publishedAt = startedAt - 10_000;

    expect(await service.processRecordSync(message('a1'), publishedAt)).toBe('synced');
    expect(docs.get('kb:a1')!.content).toContain('Leave policy (revised)');

    const batch = await service.processRecordSyncBatch([{ data: message('a2'), publishedAt }]);
    expect(batch).toEqual([{ ok: true, outcome: 'synced' }]);
  });

  it('a message published more than the margin before the build\'s start is covered', async () => {
    const { service, db, startedAt } = await afterPurgingBuild();
    const publishedAt = startedAt - RECORD_SYNC_COVER_MARGIN_MS - 1;
    const reads = db.find.mock.calls.length;

    expect(await service.processRecordSync(message('a1'), publishedAt)).toBe('covered');
    const batch = await service.processRecordSyncBatch([{ data: message('a2'), publishedAt }]);
    expect(batch).toEqual([{ ok: true, outcome: 'covered' }]);
    expect(db.find.mock.calls.length).toBe(reads);
  });
});
