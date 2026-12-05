// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The acceptance cases of the move into objectstack, beside the contract
 * suite, on `:memory:` and on a `file:` URL: Chinese text found with a fixed
 * fake embedder, an unchanged passage not embedded again, a changed model (the
 * same width and another) built as a new generation table while the old one is
 * not served under the new fingerprint and then dropped, two organizations that
 * never see each other's hits, a table of the store's earlier releases
 * answered "reindex needed" and then replaced, the metadata filter run before
 * ranking, and one queue for concurrent calls on a single-connection database.
 */

import { afterAll, describe, expect, it } from 'vitest';
import type { Client, InArgs } from '@libsql/client';
import type { KnowledgeDocument, KnowledgeSource } from '@objectstack/spec/ai';
import type { AdapterContext, IDataEngine, IEmbedder } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { KnowledgeService } from '@objectstack/service-knowledge';
import { KNOWLEDGE_REBUILD_REQUIRED, TursoKnowledgeAdapter } from '../index.js';
import { KEYWORD_SEPARATORS, keywordTerms } from '@objectstack/core';
import { containsPattern, ftsPhrase } from '../sql.js';
import { FakeEmbedder, storeOf, type StoreKind } from './turso.testkit.js';

const source = (id: string, extra: Record<string, unknown> = {}): KnowledgeSource =>
  ({
    name: id,
    label: id,
    adapter: 'under_test',
    source: { kind: 'object', object: 'article', content: ['body'], metadataFields: ['status'], ...extra },
  }) as KnowledgeSource;

const FP_A = { fingerprint: 'fp-test:a', recipeHash: 'rh-test:1' };
const ctx = (s: KnowledgeSource, index = FP_A): AdapterContext => ({ source: s, reason: 'manual', index });

function doc(s: KnowledgeSource, n: string, content: string, extra: Partial<KnowledgeDocument> = {}): KnowledgeDocument {
  const id = `${s.name}:${n}`;
  return {
    id,
    sourceId: s.name,
    sourceRecordId: n,
    content,
    title: `Title ${n}`,
    metadata: { status: 'published' },
    chunks: [{ id: `${id}#0`, documentId: id, index: 0, content }],
    ...extra,
  };
}

const SYSTEM = { positions: [], permissions: [], systemPermissions: [], isSystem: true } as unknown as ExecutionContext;

type Row = Record<string, unknown>;

/** A data-engine double for the service's paged walk: rows by id order, `id > cursor`, a limit, and `id IN (…)`. */
function rowsEngine(rows: Row[]): IDataEngine {
  const matches = (row: Row, where: Record<string, unknown> | undefined): boolean => {
    for (const [key, value] of Object.entries(where ?? {})) {
      if (key === '$and') {
        if (!(value as Row[]).every((c) => matches(row, c))) return false;
        continue;
      }
      if (value !== null && typeof value === 'object') {
        const v = value as { $gt?: unknown; $in?: unknown[] };
        if (v.$in !== undefined && !v.$in.map(String).includes(String(row[key]))) return false;
        if (v.$gt !== undefined && !(String(row[key]) > String(v.$gt))) return false;
        continue;
      }
      if (row[key] !== value) return false;
    }
    return true;
  };
  return {
    find: async (_object: string, query: { where?: Row; limit?: number }) =>
      rows
        .filter((r) => matches(r, query?.where))
        .sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1))
        .slice(0, typeof query?.limit === 'number' ? query.limit : undefined)
        .map((r) => ({ ...r })),
    count: async (_object: string, query: { where?: Row }) => rows.filter((r) => matches(r, query?.where)).length,
  } as unknown as IDataEngine;
}

async function tables(client: Client, like: string): Promise<string[]> {
  const found = await client.execute({
    // A passage table's keyword index (`<table>-kw`, `<table>-fts` and FTS5's
    // own tables) is read by `keywordObjects`, never here.
    sql: "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE ? AND instr(name, '-') = 0 ORDER BY name",
    args: [like],
  });
  return found.rows.map((r) => String(r.name));
}

/** The keyword-index objects (map, FTS5 table, triggers) of a passage table, by name. */
async function keywordObjects(client: Client, table: string): Promise<string[]> {
  const found = await client.execute({
    sql: "SELECT name FROM sqlite_master WHERE name IN (?, ?, ?, ?, ?) ORDER BY name",
    args: [`${table}-fts`, `${table}-kw`, `${table}-kw-delete`, `${table}-kw-insert`, `${table}-kw-update`],
  });
  return found.rows.map((r) => String(r.name));
}

async function refusal(promise: Promise<unknown>): Promise<Record<string, unknown>> {
  return promise.then(
    () => {
      throw new Error('expected a refusal, got an answer');
    },
    (e: unknown) => e as Record<string, unknown>,
  );
}

for (const kind of ['memory', 'file'] as StoreKind[]) {
  describe(`knowledge-turso acceptance on ${kind === 'memory' ? ':memory:' : 'a file: URL'}`, () => {
    const store = storeOf(kind);
    afterAll(() => store.closeAll());

    it('indexes Chinese text and finds it with a fixed fake embedder', async () => {
      const adapter = store.adapter();
      const s = source('zh');
      await adapter.upsert(
        [doc(s, '1', '合同到期前三十天提醒客户续约'), doc(s, '2', '仓库盘点每月一次，由物流部负责')],
        ctx(s),
      );
      const hits = await adapter.search('客户续约提醒', { source: s, topK: 5, index: { fingerprint: FP_A.fingerprint } });
      expect(hits[0]).toMatchObject({ documentId: `${s.name}:1`, snippet: '合同到期前三十天提醒客户续约' });
      expect(hits[0].score).toBeGreaterThan(0.3);
    });

    it('does not embed a passage again when its text is unchanged; embeds only what changed', async () => {
      const embedder = new FakeEmbedder();
      const adapter = store.adapter({ embedder });
      const s = source('rehash');
      const two = (second: string): KnowledgeDocument => ({
        ...doc(s, '1', `granite quarry. ${second}`),
        chunks: [
          { id: `${s.name}:1#0`, documentId: `${s.name}:1`, index: 0, content: 'granite quarry' },
          { id: `${s.name}:1#1`, documentId: `${s.name}:1`, index: 1, content: second },
        ],
      });
      await adapter.upsert([two('marble cliffs')], ctx(s));
      expect(embedder.texts).toEqual(['granite quarry', 'marble cliffs']);
      await adapter.upsert([two('marble cliffs')], ctx(s));
      expect(embedder.calls).toBe(1);
      await adapter.upsert([two('basalt columns')], ctx(s));
      expect(embedder.texts.slice(2)).toEqual(['basalt columns']);
      const hits = await adapter.search('basalt granite', { source: s, topK: 5 });
      expect(hits.map((h) => h.chunkId).sort()).toEqual([`${s.name}:1#0`, `${s.name}:1#1`]);
    });

    for (const [label, next] of [
      ['the same width', () => new FakeEmbedder(64, 'fake-other-model')],
      ['another width', () => new FakeEmbedder(96, 'fake-wider-model')],
    ] as const) {
      it(`a changed model (${label}) builds a new generation table; the old one is not served under the new fingerprint, then dropped`, async () => {
        let embedder: IEmbedder = new FakeEmbedder(64, 'fake-first-model');
        const client = store.client();
        const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: () => embedder });
        const s = source(`model_${label.replace(/\W/g, '_')}`);
        const rows: Row[] = [
          { id: 'r1', body: 'glacier valley ice', status: 'published' },
          { id: 'r2', body: 'harbour crane night', status: 'published' },
        ];
        const svc = new KnowledgeService({ dataEngine: rowsEngine(rows) });
        svc.registerAdapter('under_test', adapter);
        svc.registerSource(s);
        expect(await svc.reindexSource(s.name)).toMatchObject({ ok: true, indexed: 2 });
        expect(await tables(client, `knowledge_${s.name}_g%`)).toEqual([`knowledge_${s.name}_g1`]);
        const before = await adapter.indexStatus(ctx(s));

        embedder = next();
        // The new model's fingerprint is not the stored one: refused, never ranked against the old vectors.
        expect(await refusal(svc.search('glacier', { topK: 5, executionContext: SYSTEM }))).toMatchObject({
          code: KNOWLEDGE_REBUILD_REQUIRED,
          status: 409,
        });
        expect(await svc.reindexSource(s.name)).toMatchObject({ ok: true, indexed: 2, skipped: 0 });
        expect(await tables(client, `knowledge_${s.name}_g%`)).toEqual([`knowledge_${s.name}_g2`]);
        const after = await adapter.indexStatus(ctx(s));
        expect(after.fingerprint).toBeDefined();
        expect(after.fingerprint).not.toBe(before.fingerprint);
        const hits = await svc.search('glacier', { topK: 5, executionContext: SYSTEM });
        expect(hits.map((h) => h.documentId)).toEqual([`${s.name}:r1`]);
        const width = await client.execute(
          `SELECT dim, model FROM knowledge_generation WHERE source_id = '${s.name}'`,
        );
        expect(width.rows.map((r) => [Number(r.dim), r.model])).toEqual([[embedder.dimensions, embedder.model]]);
      });
    }

    it('while a build runs, the old generation answers its own fingerprint and the new one is refused as being rebuilt', async () => {
      const client = store.client();
      const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: new FakeEmbedder() });
      const s = source('midbuild');
      await adapter.upsert([doc(s, '1', 'granite quarry')], ctx(s));
      const FP_B = { fingerprint: 'fp-test:b', recipeHash: 'rh-test:1' };
      await adapter.beginBuild(ctx(s, FP_B));
      expect(await tables(client, `knowledge_${s.name}_g%`)).toEqual([`knowledge_${s.name}_g1`, `knowledge_${s.name}_g2`]);
      const err = await refusal(adapter.search('granite', { source: s, topK: 5, index: { fingerprint: FP_B.fingerprint } }));
      expect(err).toMatchObject({ code: KNOWLEDGE_REBUILD_REQUIRED, status: 409 });
      expect(String(err.message)).toMatch(/is being rebuilt/);
      // A third fingerprint abandons the unfinished build: one builder per source.
      const FP_C = { fingerprint: 'fp-test:c', recipeHash: 'rh-test:1' };
      await adapter.beginBuild(ctx(s, FP_C));
      const rows = await client.execute(`SELECT generation, fingerprint, state FROM knowledge_generation WHERE source_id = '${s.name}' ORDER BY generation`);
      expect(rows.rows.map((r) => [Number(r.generation), r.fingerprint, r.state])).toEqual([
        [1, FP_A.fingerprint, 'active'],
        [2, FP_C.fingerprint, 'building'],
      ]);
      await expect(adapter.upsert([doc(s, '1', 'marble')], ctx(s, FP_B))).rejects.toMatchObject({ code: KNOWLEDGE_REBUILD_REQUIRED });
      expect(await adapter.indexStatus(ctx(s))).toEqual({ fingerprint: FP_A.fingerprint, building: true });
    });

    it("two organizations never see each other's hits: the filter runs in SQL, before ranking", async () => {
      const adapter = store.adapter();
      const s = source('orgs');
      await adapter.upsert(
        [
          doc(s, 'a', 'alpine meadow harbour', { organizationId: 'org_a' }),
          doc(s, 'b', 'alpine meadow alpine meadow', { organizationId: 'org_b' }),
        ],
        ctx(s),
      );
      const asA = await adapter.search('alpine meadow', { source: s, topK: 1, organizationIds: ['org_a'] });
      expect(asA.map((h) => h.documentId)).toEqual([`${s.name}:a`]);
      const asB = await adapter.search('alpine meadow harbour', { source: s, topK: 5, organizationIds: ['org_b'] });
      expect(asB.map((h) => h.documentId)).toEqual([`${s.name}:b`]);
    });

    it('the metadata filter runs before ranking, by JSON equality', async () => {
      const adapter = store.adapter();
      const s = source('meta');
      await adapter.upsert(
        [
          doc(s, '1', 'tidal pool tidal pool', { metadata: { status: 'draft', pinned: true, rank: 2 } }),
          doc(s, '2', 'tidal pool rocks', { metadata: { status: 'published', pinned: false, rank: 2 } }),
        ],
        ctx(s),
      );
      const top = await adapter.search('tidal pool', { source: s, topK: 1, filter: { status: 'published' } });
      expect(top.map((h) => h.documentId)).toEqual([`${s.name}:2`]);
      expect((await adapter.search('tidal', { source: s, topK: 5, filter: { pinned: true } })).map((h) => h.documentId)).toEqual([`${s.name}:1`]);
      expect((await adapter.search('tidal', { source: s, topK: 5, filter: { rank: 2 } })).length).toBe(2);
      expect(await adapter.search('tidal', { source: s, topK: 5, filter: { rank: '2' } })).toEqual([]);
    });

    it('a record scope matches a field by its stored key, and a string or number only, bound as values', async () => {
      const adapter = store.adapter();
      const s = source('scoped');
      await adapter.upsert(
        [
          doc(s, '1', 'harbour rules', { metadata: { 'policy.id': 'p1', flag: true } }),
          doc(s, '2', 'harbour rules', { metadata: { policy: { id: 'p1' }, flag: 'true' } }),
          doc(s, '3', 'harbour rules', { metadata: { "it's": ['x', 7.5] } }),
        ],
        ctx(s),
      );
      const ids = async (scope: NonNullable<Parameters<TursoKnowledgeAdapter['search']>[1]['scope']>) =>
        (await adapter.search('harbour rules', { source: s, topK: 5, scope })).map((h) => h.documentId).sort();
      // A dotted name is a key, never a JSON path into a nested object.
      expect(await ids([{ kind: 'metadata', field: 'policy.id', ids: ['p1'] }])).toEqual([`${s.name}:1`]);
      // A boolean matches no id, by either spelling; the string 'true' does. An object matches nothing.
      expect(await ids([{ kind: 'metadata', field: 'flag', ids: ['true'] }])).toEqual([`${s.name}:2`]);
      expect(await ids([{ kind: 'metadata', field: 'flag', ids: ['1'] }])).toEqual([]);
      expect(await ids([{ kind: 'metadata', field: 'policy', ids: ['{"id":"p1"}'] }])).toEqual([]);
      // A quote in a name is a value; a number in a list matches its text.
      expect(await ids([{ kind: 'metadata', field: "it's", ids: ['7.5'] }])).toEqual([`${s.name}:3`]);
      expect(await ids([{ kind: 'record', ids: ["1' OR '1'='1"] }])).toEqual([]);
    });

    it("a table of the store's earlier releases answers 'reindex needed', and is replaced by the first build", async () => {
      const client = store.client();
      const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: new FakeEmbedder() });
      const s = source('legacy');
      // The cloud-repo release's layout: no generation, no hashes, no organization.
      await client.execute(`CREATE TABLE knowledge_legacy (
        chunk_id TEXT PRIMARY KEY, document_id TEXT NOT NULL, source_record_id TEXT, content TEXT NOT NULL,
        title TEXT, metadata TEXT, embedding F32_BLOB(64) NOT NULL)`);
      await client.execute({
        sql: "INSERT INTO knowledge_legacy VALUES ('legacy:r1#0', 'legacy:r1', 'r1', 'glacier', NULL, '{}', vector32(?))",
        args: [`[${[1, ...new Array<number>(63).fill(0)].join(',')}]`],
      });

      expect(await refusal(adapter.search('glacier', { source: s, topK: 5 }))).toMatchObject({ code: KNOWLEDGE_REBUILD_REQUIRED, status: 409 });
      // A write outside a build would mix the new store with the old table: refused.
      expect(await refusal(adapter.upsert([doc(s, 'r1', 'glacier')], ctx(s)))).toMatchObject({ code: KNOWLEDGE_REBUILD_REQUIRED });
      expect(await adapter.indexStatus(ctx(s))).toEqual({});

      const rows: Row[] = [{ id: 'r1', body: 'glacier valley ice', status: 'published' }];
      const svc = new KnowledgeService({ dataEngine: rowsEngine(rows) });
      svc.registerAdapter('under_test', adapter);
      svc.registerSource(s);
      expect(await svc.reindexSource(s.name)).toMatchObject({ ok: true, indexed: 1 });
      expect(await tables(client, 'knowledge_legacy%')).toEqual(['knowledge_legacy_g1']);
      const hits = await svc.search('glacier', { topK: 5, executionContext: SYSTEM });
      expect(hits.map((h) => h.documentId)).toEqual([`${s.name}:r1`]);
    });

    it('a generation table of another source is never taken for a legacy table', async () => {
      const client = store.client();
      const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: new FakeEmbedder() });
      // Source `a`'s first generation is `knowledge_a_g1`, the legacy name of a source `a_g1`.
      await adapter.upsert([doc(source('a'), '1', 'copper kettle')], ctx(source('a')));
      expect(await adapter.search('copper', { source: source('a_g1'), topK: 5 })).toEqual([]);
      await adapter.upsert([doc(source('a_g1'), '1', 'copper wire')], ctx(source('a_g1')));
      expect((await adapter.search('copper', { source: source('a'), topK: 5 })).map((h) => h.snippet)).toEqual(['copper kettle']);
      expect((await adapter.search('copper', { source: source('a_g1'), topK: 5 })).map((h) => h.snippet)).toEqual(['copper wire']);
    });

    it("the store's own generation table is never taken for a legacy table, whatever the source is called", async () => {
      const client = store.client();
      const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: new FakeEmbedder() });
      const other = source('other');
      await adapter.upsert([doc(other, '1', 'amber lamp')], ctx(other));
      // `knowledge_generation` is the legacy name a source `generation` would have.
      const s = source('generation');
      expect(await adapter.search('amber', { source: s, topK: 5 })).toEqual([]);
      const svc = new KnowledgeService({ dataEngine: rowsEngine([{ id: 'r1', body: 'amber resin', status: 'published' }]) });
      svc.registerAdapter('under_test', adapter);
      svc.registerSource(s);
      expect(await svc.reindexSource(s.name)).toMatchObject({ ok: true, indexed: 1 });
      expect(await tables(client, 'knowledge_generation')).toEqual(['knowledge_generation']);
      expect((await adapter.search('amber', { source: other, topK: 5 })).map((h) => h.snippet)).toEqual(['amber lamp']);
      expect((await adapter.search('amber', { source: s, topK: 5 })).map((h) => h.documentId)).toEqual([`${s.name}:r1`]);
    });

    it('a table with the legacy columns but no F32_BLOB vector is not a legacy table', async () => {
      const client = store.client();
      const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: new FakeEmbedder() });
      await client.execute(`CREATE TABLE knowledge_blobs (
        chunk_id TEXT PRIMARY KEY, document_id TEXT NOT NULL, source_record_id TEXT, content TEXT NOT NULL,
        title TEXT, metadata TEXT, embedding BLOB)`);
      const s = source('blobs');
      expect(await adapter.search('x', { source: s, topK: 5 })).toEqual([]);
      await adapter.upsert([doc(s, '1', 'flint')], ctx(s));
      await adapter.completeBuild(ctx(s));
      expect(await tables(client, 'knowledge_blobs%')).toEqual(['knowledge_blobs', 'knowledge_blobs_g1']);
    });

    it('a search whose generation keeps being switched under it stops after three attempts, CONCURRENT_MODIFICATION 409, as pgvector answers', async () => {
      const client = store.client();
      const s = source('churn');
      const builder = new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: new FakeEmbedder() });
      await builder.upsert([doc(s, '1', 'spruce')], ctx(s));
      let n = 0;
      const churning = new (class extends FakeEmbedder {
        override async embed(texts: string[]): Promise<number[][]> {
          const next = { fingerprint: `fp-test:churn-${++n}`, recipeHash: 'rh-test:1' };
          await builder.beginBuild(ctx(s, next));
          await builder.completeBuild(ctx(s, next));
          return super.embed(texts);
        }
      })();
      const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: churning });
      expect(await refusal(adapter.search('spruce', { source: s, topK: 5 }))).toMatchObject({ code: 'CONCURRENT_MODIFICATION', status: 409 });
      expect(n).toBe(3);
    });

    it('a table the store did not make is never dropped, under a legacy name or a generation name', async () => {
      const client = store.client();
      const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: new FakeEmbedder() });
      // A database shared with an application that keeps a table of its own.
      await client.execute('CREATE TABLE knowledge_articles (id TEXT PRIMARY KEY, body TEXT)');
      await client.execute("INSERT INTO knowledge_articles VALUES ('a1', 'kept')");
      const s = source('articles');
      expect(await adapter.search('kept', { source: s, topK: 5 })).toEqual([]);
      const svc = new KnowledgeService({ dataEngine: rowsEngine([{ id: 'r1', body: 'slate roof', status: 'published' }]) });
      svc.registerAdapter('under_test', adapter);
      svc.registerSource(s);
      expect(await svc.reindexSource(s.name)).toMatchObject({ ok: true, indexed: 1 });
      expect((await client.execute('SELECT body FROM knowledge_articles')).rows.map((r) => r.body)).toEqual(['kept']);
      // Under the name of a generation table it is refused, and left as it is.
      await client.execute('CREATE TABLE knowledge_notes_g1 (id TEXT PRIMARY KEY, body TEXT)');
      const notes = source('notes');
      expect(await refusal(adapter.upsert([doc(notes, '1', 'x')], ctx(notes)))).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
      expect(await tables(client, 'knowledge_notes_g1')).toEqual(['knowledge_notes_g1']);
    });

    it('a write planned for a generation switched while it embedded is refused, never written into another', async () => {
      const client = store.client();
      const s = source('switched');
      const FP_B = { fingerprint: 'fp-test:b', recipeHash: 'rh-test:1' };
      const other = new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: new FakeEmbedder() });
      await other.upsert([doc(s, '1', 'birch bark')], ctx(s));
      // While this adapter's embedder answers, another builder switches the source to FP_B.
      const switching = new (class extends FakeEmbedder {
        override async embed(texts: string[]): Promise<number[][]> {
          await other.beginBuild(ctx(s, FP_B));
          await other.completeBuild(ctx(s, FP_B));
          return super.embed(texts);
        }
      })();
      const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: switching });
      expect(await refusal(adapter.upsert([doc(s, '2', 'birch twig')], ctx(s)))).toMatchObject({ code: KNOWLEDGE_REBUILD_REQUIRED });
      expect(await other.search('birch', { source: s, topK: 5, index: FP_B })).toEqual([]);
    });

    it('a first generation is made afresh: a passage table left without its generation row is never adopted', async () => {
      const client = store.client();
      const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: new FakeEmbedder() });
      const s = source('fresh');
      await adapter.upsert([doc(s, 'old', 'cedar chest')], ctx(s));
      await client.execute({ sql: 'DELETE FROM knowledge_generation WHERE source_id = ?', args: [s.name] });
      await adapter.upsert([doc(s, 'new', 'cedar fence')], ctx(s));
      expect((await adapter.search('cedar', { source: s, topK: 5 })).map((h) => h.documentId)).toEqual([`${s.name}:new`]);
    });

    it('concurrent calls on one client are queued, never refused for a held connection', async () => {
      const adapter = store.adapter();
      const s = source('queue');
      await adapter.upsert([doc(s, '0', 'seed passage')], ctx(s));
      const work = Array.from({ length: 12 }, (_, i) =>
        i % 2 === 0
          ? adapter.upsert([doc(s, String(i), `passage number ${i} lantern`)], ctx(s))
          : adapter.search('lantern', { source: s, topK: 3 }),
      );
      await expect(Promise.all(work)).resolves.toBeDefined();
      expect((await adapter.search('lantern', { source: s, topK: 10 })).length).toBe(6);
    });

    it('refuses a source id that cannot name a table, before any SQL', async () => {
      const adapter = store.adapter();
      const bad = source('x"; DROP TABLE knowledge_generation; --');
      await expect(adapter.upsert([doc(bad, '1', 'x')], ctx(bad))).rejects.toThrow(/cannot name a table/);
      expect(await refusal(adapter.listDocuments(ctx(bad), { limit: 1 }))).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
      // The spec's own pattern, of any length.
      const long = source(`s_${'a'.repeat(80)}`);
      await adapter.upsert([doc(long, '1', 'long name')], ctx(long));
      expect((await adapter.search('long name', { source: long, topK: 1 })).length).toBe(1);
      await expect(adapter.search('x', { source: bad, topK: 1 })).rejects.toThrow(/cannot name a table/);
    });

    it('a search narrowed to a few records reads them through the source_record_id index, never by scanning the table', async () => {
      // Every statement the adapter runs, so the search's own SQL is planned below.
      const client = store.client();
      const ran: Array<{ sql: string; args: unknown }> = [];
      const recording = new Proxy(client, {
        get(target, prop) {
          const value: unknown = Reflect.get(target, prop, target);
          if (prop === 'execute') {
            return (stmt: { sql: string; args?: unknown }) => {
              ran.push({ sql: stmt.sql, args: stmt.args });
              return target.execute(stmt as never);
            };
          }
          return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
        },
      });
      const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client: recording, embedder: new FakeEmbedder() });
      const s = source('narrowed');
      await adapter.upsert(
        Array.from({ length: 40 }, (_, i) => doc(s, `r${i}`, `harbour crane passage ${i}`)),
        ctx(s),
      );
      ran.length = 0;
      const hits = await adapter.search('harbour crane', {
        source: s, topK: 5, organizationIds: ['org_a'], scope: [{ kind: 'record', ids: ['r3', 'r7'] }],
      });
      expect(hits).toEqual([]); // no passage carries org_a: the organization filter still applies
      const search = ran.find((r) => r.sql.trimStart().startsWith('WITH'));
      expect(search).toBeDefined();
      const plan = await client.execute({ sql: `EXPLAIN QUERY PLAN ${search!.sql}`, args: search!.args as never });
      const details = plan.rows.map((r) => String(r.detail));
      const table = `knowledge_${s.name}_g1`;
      expect(details.some((d) => d.includes(`USING INDEX ${table}_record`))).toBe(true);
      // Neither leg nor the keyword statistics reads the passage table whole (its
      // keyword index, `<table>-fts`, is searched by MATCH, a virtual table's own plan).
      expect(details.filter((d) => new RegExp(`^SCAN (${table}|p)(\\s|$)`).test(d))).toEqual([]);
    });
  });
}

/** A build's context: the walk's calls carry `reason: 'reindex'`. */
const buildCtx = (s: KnowledgeSource, index = FP_A): AdapterContext => ({ source: s, reason: 'reindex', index });

/** What the store holds for a source: its generation rows (`n:fingerprint:state`) and its passage tables. */
async function heldFor(client: Client, s: KnowledgeSource): Promise<{ generations: string[]; tables: string[] }> {
  const rows = await client.execute({
    sql: 'SELECT generation, fingerprint, state FROM knowledge_generation WHERE source_id = ? ORDER BY generation',
    args: [s.name],
  });
  return {
    generations: rows.rows.map((r) => `${Number(r.generation)}:${String(r.fingerprint)}:${String(r.state)}`),
    tables: await tables(client, `knowledge_${s.name}_g%`),
  };
}

const NOTHING = { generations: [], tables: [] };

for (const kind of ['memory', 'file'] as StoreKind[]) {
  describe(`knowledge-turso: a build whose source is dropped while it runs, on ${kind === 'memory' ? ':memory:' : 'a file: URL'}`, () => {
    const store = storeOf(kind);
    afterAll(() => store.closeAll());

    /**
     * Two adapters over one store, standing for two processes: each keeps its
     * own builds; on a file, each has its own connection to the database.
     */
    function twoProcesses(embedder: IEmbedder = new FakeEmbedder()) {
      const at = store.url();
      const first = store.client(at);
      const second = kind === 'file' ? store.client(at) : first;
      return {
        client: first,
        a: new TursoKnowledgeAdapter({ id: 'under_test', client: first, embedder }),
        b: new TursoKnowledgeAdapter({ id: 'under_test', client: second, embedder: new FakeEmbedder() }),
      };
    }

    const FP_B = { fingerprint: 'fp-test:b', recipeHash: 'rh-test:1' };
    const FP_C = { fingerprint: 'fp-test:c', recipeHash: 'rh-test:1' };

    const begins = [
      ['beside the active generation', FP_B, true],
      ['inside the active generation', FP_A, true],
      ['of a source that held nothing', FP_A, false],
    ] as const;
    const calls = {
      write: (a: TursoKnowledgeAdapter, c: AdapterContext) => a.upsert([doc(c.source as KnowledgeSource, '2', 'granite quarry')], c),
      list: (a: TursoKnowledgeAdapter, c: AdapterContext) => a.listDocuments(c, { limit: 10 }),
      complete: (a: TursoKnowledgeAdapter, c: AdapterContext) => a.completeBuild(c),
    } as const;

    for (const [shape, index, seeded] of begins) {
      for (const [call, run] of Object.entries(calls)) {
        it(`a build ${shape}, then a drop in another process: the build's ${call} is refused LOCK_CONFLICT, nothing is held, and the source builds again from nothing`, async () => {
          const { client, a, b } = twoProcesses();
          const s = source(`drop_${seeded ? (index === FP_A ? 'inside' : 'beside') : 'empty'}_${call}`);
          if (seeded) await a.upsert([doc(s, '1', 'granite quarry')], ctx(s));
          await a.beginBuild(buildCtx(s, index));
          await b.dropSource(ctx(s));

          expect(await refusal(run(a, buildCtx(s, index)))).toMatchObject({ code: 'LOCK_CONFLICT', status: 409 });
          expect(await heldFor(client, s)).toEqual(NOTHING);
          expect(await b.indexStatus(ctx(s))).toEqual({});

          // The build ended: one that begins after the drop builds the source from nothing.
          await a.beginBuild(buildCtx(s, index));
          await a.upsert([doc(s, '3', 'basalt columns')], buildCtx(s, index));
          await a.completeBuild(buildCtx(s, index));
          expect(await heldFor(client, s)).toEqual({ generations: [`1:${index.fingerprint}:active`], tables: [`knowledge_${s.name}_g1`] });
          const hits = await b.search('basalt', { source: s, topK: 5, index: { fingerprint: index.fingerprint } });
          expect(hits.map((h) => h.documentId)).toEqual([`${s.name}:3`]);
        });
      }
    }

    it("a drop in the build's own process ends the build the same way", async () => {
      const { client, a } = twoProcesses();
      const s = source('drop_same_process');
      await a.upsert([doc(s, '1', 'granite quarry')], ctx(s));
      await a.beginBuild(buildCtx(s, FP_B));
      await a.dropSource(ctx(s));
      expect(await refusal(a.upsert([doc(s, '2', 'marble')], buildCtx(s, FP_B)))).toMatchObject({ code: 'LOCK_CONFLICT', status: 409 });
      expect(await heldFor(client, s)).toEqual(NOTHING);
    });

    it('a page whose embedding was under way when the drop committed is written nowhere', async () => {
      let drop: (() => Promise<void>) | undefined;
      const embedder = new (class extends FakeEmbedder {
        override async embed(texts: string[]): Promise<number[][]> {
          const now = drop;
          drop = undefined;
          if (now) await now();
          return super.embed(texts);
        }
      })();
      const { client, a, b } = twoProcesses(embedder);
      const s = source('drop_while_embedding');
      await a.upsert([doc(s, '1', 'granite quarry')], ctx(s));
      await a.beginBuild(buildCtx(s, FP_B));
      drop = () => b.dropSource(ctx(s));
      expect(await refusal(a.upsert([doc(s, '2', 'marble')], buildCtx(s, FP_B)))).toMatchObject({ code: 'LOCK_CONFLICT', status: 409 });
      expect(drop).toBeUndefined();
      expect(await heldFor(client, s)).toEqual(NOTHING);
    });

    it('a build another process replaced under another fingerprint is ended the same way; the replacing build goes on', async () => {
      const { client, a, b } = twoProcesses();
      const s = source('replaced_build');
      await a.upsert([doc(s, '1', 'granite quarry')], ctx(s));
      await a.beginBuild(buildCtx(s, FP_B));
      await b.beginBuild(buildCtx(s, FP_C));
      // The replacing build's generation took the number of the one it replaced.
      expect((await heldFor(client, s)).generations).toEqual([`1:${FP_A.fingerprint}:active`, `2:${FP_C.fingerprint}:building`]);
      expect(await refusal(a.upsert([doc(s, '2', 'marble')], buildCtx(s, FP_B)))).toMatchObject({ code: 'LOCK_CONFLICT', status: 409 });
      await b.upsert([doc(s, '3', 'basalt columns')], buildCtx(s, FP_C));
      await b.completeBuild(buildCtx(s, FP_C));
      expect(await b.indexStatus(ctx(s))).toEqual({ fingerprint: FP_C.fingerprint, recipeHash: FP_C.recipeHash });
      expect((await b.search('basalt marble', { source: s, topK: 5, index: FP_C })).map((h) => h.documentId)).toEqual([`${s.name}:3`]);
    });

    for (const [label, next, pause] of [
      ['under another fingerprint', FP_C, 0],
      ['under the same fingerprint, made later', FP_A, 10],
    ] as const) {
      it(`a generation that takes a dropped build's number ${label} is never that build's`, async () => {
        const { client, a, b } = twoProcesses();
        const s = source(`reused_${next === FP_A ? 'same' : 'other'}`);
        await a.beginBuild(buildCtx(s, FP_A));
        await b.dropSource(ctx(s));
        if (pause > 0) await new Promise((resolve) => setTimeout(resolve, pause));
        await b.beginBuild(buildCtx(s, next));
        expect((await heldFor(client, s)).generations).toEqual([`1:${next.fingerprint}:active`]);
        expect(await refusal(a.upsert([doc(s, '1', 'marble')], buildCtx(s, FP_A)))).toMatchObject({ code: 'LOCK_CONFLICT', status: 409 });
        expect(await b.listDocuments(buildCtx(s, next), { limit: 10 })).toEqual({ documents: [] });
      });
    }

    it('through KnowledgeService: a walk whose source another process drops after its first page stops, and leaves nothing', async () => {
      const { client, a, b } = twoProcesses();
      const s = source('drop_mid_walk');
      const rows = Array.from({ length: 250 }, (_, i) => ({ id: `r${String(i + 1).padStart(4, '0')}`, body: `granite ${i + 1}`, status: 'published' }));
      const svc = new KnowledgeService({ dataEngine: rowsEngine(rows) });
      const upsert = a.upsert.bind(a);
      let pages = 0;
      a.upsert = async (batch, c) => {
        await upsert(batch, c);
        pages += 1;
        if (pages === 1) await b.dropSource(ctx(s));
      };
      svc.registerAdapter('under_test', a);
      svc.registerSource(s);

      expect(await svc.reindexSource(s.name)).toMatchObject({ ok: false, indexed: 100 });
      expect(pages).toBe(1);
      expect(await heldFor(client, s)).toEqual(NOTHING);
      expect(await b.indexStatus(ctx(s))).toEqual({});

      // Drop-then-build: the next walk builds the source from nothing.
      a.upsert = upsert;
      expect(await svc.reindexSource(s.name)).toMatchObject({ ok: true, indexed: 250 });
      expect((await heldFor(client, s)).tables).toEqual([`knowledge_${s.name}_g1`]);
    });
  });
}

describe('knowledge-turso without a database or an embedder', () => {
  it('answers every call SERVICE_UNAVAILABLE in one sentence; the reason is operator text in remedy and healthCheck', async () => {
    const adapter = new TursoKnowledgeAdapter({ embedder: new FakeEmbedder(), unavailable: 'no native build for win32-arm64' });
    const s = source('none');
    const err = await refusal(adapter.search('x', { source: s, topK: 1 }));
    expect(err).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    expect(String(err.message)).not.toMatch(/win32/);
    expect(err.remedy).toBe('no native build for win32-arm64');
    expect(await adapter.healthCheck()).toEqual({ ok: false, message: expect.stringContaining('win32-arm64') });
  });

  it('answers SERVICE_UNAVAILABLE without an embedder, before reading the index', async () => {
    const store = storeOf('memory');
    const adapter = store.adapter({ embedder: () => undefined });
    expect(await refusal(adapter.search('x', { source: source('e'), topK: 1 }))).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    expect(adapter.embedding).toBeUndefined();
    store.closeAll();
  });

  it('bounds a request that never answers: SERVICE_UNAVAILABLE, and the queue moves on', async () => {
    let stalls = true;
    const store = storeOf('memory');
    const real = store.client();
    // A client whose next request hangs, as a remote database can.
    const client = new Proxy(real, {
      get(target, key, receiver) {
        if (key === 'execute') {
          return (...args: Parameters<Client['execute']>) => {
            if (stalls) {
              stalls = false;
              return new Promise(() => undefined);
            }
            return target.execute(...args);
          };
        }
        const value = Reflect.get(target, key, receiver) as unknown;
        return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
      },
    }) as Client;
    const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: new FakeEmbedder(), requestTimeoutMs: 50 });
    const health = await adapter.healthCheck();
    expect(health).toMatchObject({ ok: false, message: expect.stringContaining('did not answer in time') });
    expect(await adapter.healthCheck()).toEqual({ ok: true, message: 'libSQL vectors ready' });
    expect(() => new TursoKnowledgeAdapter({ client, embedder: new FakeEmbedder(), requestTimeoutMs: 0 })).toThrow(RangeError);
    store.closeAll();
  });

  it('answers listDocuments SERVICE_UNAVAILABLE without an embedder, never KNOWLEDGE_REBUILD_REQUIRED', async () => {
    const store = storeOf('memory');
    const client = store.client();
    const s = source('listed');
    await new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: new FakeEmbedder() }).upsert([doc(s, '1', 'x')], ctx(s));
    const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: () => undefined });
    // Without an embedder the service's fingerprint is another one: answered 503, not 409.
    const other = { fingerprint: 'fp-test:no-embedder', recipeHash: 'rh-test:1' };
    expect(await refusal(adapter.listDocuments(ctx(s, other), { limit: 5 }))).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    store.closeAll();
  });
});

/** A client whose every request (and every request of its transactions) is delayed by `ms`; `stallAt` hangs the Nth. */
function slowClient(real: Client, ms: number, stallAt?: (request: number) => boolean): Client {
  let request = 0;
  const delayed = <T extends object>(target: T, methods: string[], wrap?: (v: unknown) => unknown): T =>
    new Proxy(target, {
      get(t, key) {
        const value = Reflect.get(t, key, t) as unknown;
        if (typeof value !== 'function') return value;
        const fn = (value as (...a: unknown[]) => unknown).bind(t);
        if (typeof key !== 'string' || !methods.includes(key)) return fn;
        return async (...args: unknown[]) => {
          request += 1;
          if (stallAt?.(request)) return new Promise(() => undefined);
          await new Promise((r) => setTimeout(r, ms));
          const answered = await (fn(...args) as Promise<unknown>);
          return key === 'transaction' && wrap ? wrap(answered) : answered;
        };
      },
    });
  return delayed(real, ['execute', 'batch', 'transaction'], (tx) => delayed(tx as object, ['execute', 'batch', 'commit', 'rollback']));
}

describe('knowledge-turso with a request bound (a remote database)', () => {
  it('bounds each request, not a page: a page of 40 documents on a slow database is written whole', async () => {
    const store = storeOf('file');
    const client = slowClient(store.client(), 15);
    const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: new FakeEmbedder(), requestTimeoutMs: 120 });
    const s = source('slow');
    const docs = Array.from({ length: 40 }, (_, i) =>
      doc(s, String(i), `heron ${i}`, {
        chunks: [0, 1].map((index) => ({
          id: `${s.name}:${i}#${index}`,
          documentId: `${s.name}:${i}`,
          index,
          content: `heron ${i} ${index === 0 ? 'wading' : 'flying'}`,
        })),
      }),
    );
    await adapter.upsert(docs, ctx(s));
    // Again, unchanged: every passage is rewritten in place, still within the bound.
    await adapter.upsert(docs, ctx(s));
    expect((await adapter.listDocuments(ctx(s), { limit: 100 })).documents.length).toBe(40);
    store.closeAll();
  });

  it('a request that stalls inside a write answers TIMEOUT naming requestTimeoutMs, and nothing of the write lands', async () => {
    const store = storeOf('file');
    const real = store.client();
    const s = source('stall');
    const plain = new TursoKnowledgeAdapter({ id: 'under_test', client: real, embedder: new FakeEmbedder() });
    await plain.upsert([doc(s, 'seed', 'otter')], ctx(s));
    let batches = 0;
    // The second batch inside a write transaction hangs, as a remote database can: the first document is written by then.
    const client = slowClient(real, 0, () => false);
    const hanging = new Proxy(client, {
      get(t, key) {
        if (key !== 'transaction') return Reflect.get(t, key, t);
        return async (...args: unknown[]) => {
          const tx = await (t.transaction as (...a: unknown[]) => Promise<object>).apply(t, args);
          return new Proxy(tx, {
            get(x, k) {
              const v = Reflect.get(x, k, x) as unknown;
              if (k === 'batch' && ++batches === 2) return () => new Promise(() => undefined);
              return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(x) : v;
            },
          });
        };
      },
    }) as Client;
    const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client: hanging, embedder: new FakeEmbedder(), requestTimeoutMs: 80 });
    const err = await refusal(adapter.upsert([doc(s, 'a', 'otter pup'), doc(s, 'b', 'otter den')], ctx(s)));
    expect(err).toMatchObject({ code: 'TIMEOUT', status: 504, remedy: expect.stringContaining('requestTimeoutMs') });
    await new Promise((r) => setTimeout(r, 100));
    expect((await plain.listDocuments(ctx(s), { limit: 10 })).documents.map((d) => d.documentId)).toEqual([`${s.name}:seed`]);
    // The next write goes through.
    await adapter.upsert([doc(s, 'a', 'otter pup')], ctx(s));
    expect((await plain.listDocuments(ctx(s), { limit: 10 })).documents.length).toBe(2);
    store.closeAll();
  });
});

/**
 * A database shared with object tables (an object's table is named for the
 * object): a table the store did not make under the name of one of its
 * generation tables, or of its generation table, is never dropped or used.
 * Each case puts an object table where a generation row points — the store's
 * own table removed by hand, an object of that name created — and the call
 * that would drop it is refused, coded, naming the table, with nothing removed.
 */
for (const kind of ['memory', 'file'] as StoreKind[]) {
  describe(`knowledge-turso beside object tables on ${kind === 'memory' ? ':memory:' : 'a file: URL'}`, () => {
    const store = storeOf(kind);
    afterAll(() => store.closeAll());
    const FP_B = { fingerprint: 'fp-test:b', recipeHash: 'rh-test:1' };
    const FP_C = { fingerprint: 'fp-test:c', recipeHash: 'rh-test:1' };

    /** Replaces the store's table `table` with an object table holding one row. */
    async function occupy(client: Client, table: string): Promise<void> {
      await client.execute(`DROP TABLE "${table}"`);
      await client.execute(`CREATE TABLE "${table}" (id TEXT PRIMARY KEY, name TEXT)`);
      await client.execute(`INSERT INTO "${table}" VALUES ('r1', 'kept')`);
    }

    async function objectRows(client: Client, table: string): Promise<unknown[]> {
      return (await client.execute(`SELECT name FROM "${table}"`)).rows.map((r) => r.name);
    }

    async function generationRows(client: Client, sourceId: string): Promise<string[]> {
      const found = await client.execute({
        sql: 'SELECT generation, state FROM knowledge_generation WHERE source_id = ? ORDER BY generation',
        args: [sourceId],
      });
      return found.rows.map((r) => `${String(r.generation)}:${String(r.state)}`);
    }

    it('beginBuild never drops an object table under the name of the unfinished build it replaces', async () => {
      const client = store.client();
      const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: new FakeEmbedder() });
      const s = source('ob_begin');
      await adapter.upsert([doc(s, '1', 'walnut desk')], ctx(s));
      await adapter.beginBuild(ctx(s, FP_B));
      await occupy(client, 'knowledge_ob_begin_g2');
      const err = await refusal(adapter.beginBuild(ctx(s, FP_C)));
      expect(err).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
      expect(String(err.message)).toContain("'knowledge_ob_begin_g2'");
      expect(await objectRows(client, 'knowledge_ob_begin_g2')).toEqual(['kept']);
      expect(await generationRows(client, s.name)).toEqual(['1:active', '2:building']);
      expect((await adapter.search('walnut', { source: s, topK: 5 })).map((h) => h.snippet)).toEqual(['walnut desk']);
    });

    it('completeBuild never drops an object table under the name of the active generation it replaces', async () => {
      const client = store.client();
      const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: new FakeEmbedder() });
      const s = source('ob_complete');
      await adapter.upsert([doc(s, '1', 'maple floor')], ctx(s));
      await adapter.beginBuild(ctx(s, FP_B));
      await adapter.upsert([doc(s, '1', 'maple floor')], ctx(s, FP_B));
      await occupy(client, 'knowledge_ob_complete_g1');
      const err = await refusal(adapter.completeBuild(ctx(s, FP_B)));
      expect(err).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
      expect(String(err.message)).toContain("'knowledge_ob_complete_g1'");
      expect(await objectRows(client, 'knowledge_ob_complete_g1')).toEqual(['kept']);
      expect(await generationRows(client, s.name)).toEqual(['1:active', '2:building']);
      expect(await adapter.indexStatus(ctx(s))).toMatchObject({ fingerprint: FP_A.fingerprint, building: true });
    });

    it('dropSource never drops an object table under a generation name, and removes nothing of the source', async () => {
      const client = store.client();
      const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: new FakeEmbedder() });
      const s = source('ob_drop');
      await adapter.upsert([doc(s, '1', 'cherry bench')], ctx(s));
      await adapter.beginBuild(ctx(s, FP_B));
      // The building generation's name is taken; the active one's table is the store's and comes first.
      await occupy(client, 'knowledge_ob_drop_g2');
      const err = await refusal(adapter.dropSource(ctx(s)));
      expect(err).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
      expect(String(err.message)).toContain("'knowledge_ob_drop_g2'");
      expect(await objectRows(client, 'knowledge_ob_drop_g2')).toEqual(['kept']);
      expect(await generationRows(client, s.name)).toEqual(['1:active', '2:building']);
      expect(await tables(client, 'knowledge_ob_drop%')).toEqual(['knowledge_ob_drop_g1', 'knowledge_ob_drop_g2']);
      expect((await adapter.search('cherry', { source: s, topK: 5 })).map((h) => h.snippet)).toEqual(['cherry bench']);
    });

    it("the store's own tables are still dropped by a rebuild and by dropSource", async () => {
      const client = store.client();
      const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: new FakeEmbedder() });
      const s = source('ob_own');
      await adapter.upsert([doc(s, '1', 'pine shelf')], ctx(s));
      await adapter.beginBuild(ctx(s, FP_B));
      await adapter.upsert([doc(s, '2', 'pine crate')], ctx(s, FP_B));
      // FP_B's unfinished build is dropped, and generation 2 made afresh for FP_C.
      await adapter.beginBuild(ctx(s, FP_C));
      expect(await adapter.listDocuments(ctx(s, FP_C), { limit: 5 })).toEqual({ documents: [] });
      await adapter.upsert([doc(s, '1', 'pine shelf')], ctx(s, FP_C));
      await adapter.completeBuild(ctx(s, FP_C));
      expect(await tables(client, 'knowledge_ob_own%')).toEqual(['knowledge_ob_own_g2']);
      expect(await generationRows(client, s.name)).toEqual(['2:active']);
      await adapter.dropSource(ctx(s));
      expect(await tables(client, 'knowledge_ob_own%')).toEqual([]);
      expect(await generationRows(client, s.name)).toEqual([]);
    });

    it('an object table named knowledge_generation makes the store unavailable, naming it, and is left untouched', async () => {
      const client = store.client();
      // An object whose fields include the two the generation table's indexes read.
      await client.execute('CREATE TABLE knowledge_generation (id TEXT PRIMARY KEY, source_id TEXT, state TEXT)');
      await client.execute("INSERT INTO knowledge_generation VALUES ('r1', 'src', 'active')");
      const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: new FakeEmbedder() });
      const health = await adapter.healthCheck();
      expect(health).toMatchObject({ ok: false, message: expect.stringContaining("'knowledge_generation'") });
      const s = source('ob_gen');
      const err = await refusal(adapter.upsert([doc(s, '1', 'oak door')], ctx(s)));
      expect(err).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
      expect(String(err.message)).toContain("'knowledge_generation'");
      // The generation table's two indexes were not added to it (its own primary-key index has no SQL).
      const indexes = await client.execute(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'knowledge_generation' AND sql IS NOT NULL",
      );
      expect(indexes.rows).toEqual([]);
      const kept = await client.execute('SELECT id, source_id, state FROM knowledge_generation');
      expect(kept.rows.map((r) => [r.id, r.source_id, r.state])).toEqual([['r1', 'src', 'active']]);
      expect(await tables(client, 'knowledge_ob_gen%')).toEqual([]);
    });

    it("the store's own knowledge_generation is found as its generation table by a second adapter on the database", async () => {
      const client = store.client();
      const first = new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: new FakeEmbedder() });
      const s = source('ob_again');
      await first.upsert([doc(s, '1', 'teak chair')], ctx(s));
      const second = new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: new FakeEmbedder() });
      expect(await second.healthCheck()).toEqual({ ok: true, message: 'libSQL vectors ready' });
      expect((await second.search('teak', { source: s, topK: 5 })).map((h) => h.snippet)).toEqual(['teak chair']);
    });
  });
}

/**
 * Hybrid search: a keyword leg (an FTS5 trigram index per passage table, and
 * `LIKE` for a term under three characters) merged with the vector leg by
 * reciprocal rank fusion. A hit's score says which legs ranked it: 1 for first
 * in both, 0.5 for first in one alone. The fake embedder ranks by shared
 * words, so the fixtures put the exact code where shared words rank it last.
 */
for (const kind of ['memory', 'file'] as StoreKind[]) {
  describe(`knowledge-turso hybrid search on ${kind === 'memory' ? ':memory:' : 'a file: URL'}`, () => {
    const store = storeOf(kind);
    afterAll(() => store.closeAll());
    const FP_B = { fingerprint: 'fp-test:b', recipeHash: 'rh-test:1' };
    const QUESTION = 'What is the warranty of the X-200 pump?';
    const CODE = 'Seal kit for model X-200, part 7731.';
    const fillers = (s: KnowledgeSource, extra: Partial<KnowledgeDocument> = {}) =>
      ['a', 'b', 'c', 'd', 'e', 'f'].map((n) =>
        doc(s, `filler_${n}`, `What the pump warranty is, and the scope of the pump warranty (${n})`, extra),
      );

    /** The rank (from 1) the vector leg alone gives `content` among `docs` for `query`. */
    async function vectorRank(query: string, docs: KnowledgeDocument[], content: string): Promise<number> {
      const embedder = new FakeEmbedder();
      const [q, ...vs] = await embedder.embed([query, ...docs.map((d) => d.content)]);
      const cos = vs.map((v, i) => ({ content: docs[i].content, cos: v.reduce((sum, x, j) => sum + x * q[j], 0) }));
      cos.sort((a, b) => b.cos - a.cos);
      return cos.findIndex((c) => c.content === content) + 1;
    }

    it('a question naming an exact code finds the passage the vector leg alone ranks below topK', async () => {
      const adapter = store.adapter();
      const s = source('codes');
      const docs = [...fillers(s), doc(s, 'code', CODE)];
      await adapter.upsert(docs, ctx(s));
      // The fixture holds: by shared words alone the code's passage is last.
      expect(await vectorRank(QUESTION, docs, CODE)).toBe(7);
      const hits = await adapter.search(QUESTION, { source: s, topK: 3 });
      expect(hits).toHaveLength(3);
      expect(hits.map((h) => h.snippet)).toContain(CODE);
      // The code alone: first in the keyword leg, and in the vector leg.
      const exact = await adapter.search('X-200', { source: s, topK: 1 });
      expect(exact.map((h) => h.snippet)).toEqual([CODE]);
      expect(exact[0].score).toBe(1);
    });

    it('quotes every term as an FTS5 phrase: no query text is FTS5 syntax', async () => {
      const adapter = store.adapter();
      const s = source('syntax');
      await adapter.upsert([doc(s, '1', 'Valve "A" NEAR(the X-200) OR * pump^2'), doc(s, '2', 'grain silo')], ctx(s));
      for (const query of ['X-200', '"A"', 'NEAR(the', 'OR', '* pump^2', 'col:umn', '-x', 'a AND b NOT c']) {
        await expect(adapter.search(query, { source: s, topK: 5 })).resolves.toBeInstanceOf(Array);
      }
      expect((await adapter.search('NEAR(the X-200)', { source: s, topK: 5 })).map((h) => h.documentId)).toEqual([`${s.name}:1`]);
    });

    it('a 2-character Chinese term hits by LIKE, a longer one by the trigram index; both in the keyword leg', async () => {
      const adapter = store.adapter();
      const s = source('zh_short');
      await adapter.upsert(
        [doc(s, '1', '员工出差住宿标准为每晚三百元'), doc(s, '2', '仓库盘点每月一次，由物流部负责'), doc(s, '3', '合同到期前三十天提醒客户续约')],
        ctx(s),
      );
      for (const query of ['出差', '住宿标准']) {
        const hits = await adapter.search(query, { source: s, topK: 1 });
        expect(hits.map((h) => h.documentId)).toEqual([`${s.name}:1`]);
        // First in both legs: the keyword leg ranked it.
        expect(hits[0].score).toBe(1);
      }
      // A term no passage holds ranks nothing in the keyword leg.
      expect((await adapter.search('报销', { source: s, topK: 5 })).every((h) => h.score < 1)).toBe(true);
    });

    it('splits a query into terms at white space and punctuation, keeping a code whole', () => {
      // Latin-script and spaced terms: the terms they always had.
      expect(keywordTerms('What is the X-200 pump? v1.2, a/b; #tag (part 7731)')).toEqual([
        'What', 'is', 'the', 'X-200', 'pump', 'v1.2', 'a/b', 'tag', 'part', '7731',
      ]);
      expect(keywordTerms('出差 住宿')).toEqual(['出差', '住宿']);
      expect(keywordTerms('pump PUMP Pump')).toEqual(['pump']);
      expect(keywordTerms(Array.from({ length: 40 }, (_, i) => `w${i}`).join(' '))).toHaveLength(16);
      expect(containsPattern('a%_\\b')).toBe('%a\\%\\_\\\\b%');
      expect(ftsPhrase('say "hi"')).toBe('"say ""hi"""');
    });

    it('cuts a run of Han, kana or Hangul into pieces of three characters and of two, keeping figures and codes whole', () => {
      // An unspaced question: its figure, then the pieces of three, then those of two, up to the cap.
      expect(keywordTerms('出差住宿费2000元以下需要审批吗')).toEqual([
        '2000', '出差住', '差住宿', '住宿费', '元以下', '以下需', '下需要', '需要审', '要审批', '审批吗',
        '出差', '差住', '住宿', '宿费', '元以', '以下',
      ]);
      expect(keywordTerms('X-200型号的保修期')).toEqual([
        'X-200', '型号的', '号的保', '的保修', '保修期', '型号', '号的', '的保', '保修', '修期',
      ]);
      // A run of two is one piece, kept with the pieces of three; a run of one is dropped; a repeat counts once.
      expect(keywordTerms('出差的住宿标准，「三十天」。出差')).toEqual([
        '出差的', '差的住', '的住宿', '住宿标', '宿标准', '三十天', '出差', '差的', '的住', '住宿', '宿标', '标准', '三十', '十天',
      ]);
      expect(keywordTerms('费 2000元')).toEqual(['2000']);
      // Katakana with its prolonged sound mark, which belongs to no script, and Hangul.
      expect(keywordTerms('コーヒー代')).toEqual(['コーヒ', 'ーヒー', 'ヒー代', 'コー', 'ーヒ', 'ヒー', 'ー代']);
      expect(keywordTerms('휴가는')).toEqual(['휴가는', '휴가', '가는']);
    });

    it('keeps 々, 〆 and 〇 inside a run, and still splits at 、 and 。', () => {
      // The three marks sit in the CJK symbols block, beside its punctuation.
      expect(keywordTerms('人々')).toEqual(['人々']);
      expect(keywordTerms('二〇二四年')).toEqual(['二〇二', '〇二四', '二四年', '二〇', '〇二', '二四', '四年']);
      expect(keywordTerms('〆切日')).toEqual(['〆切日', '〆切', '切日']);
      expect(keywordTerms('出差、住宿。审批')).toEqual(['出差', '住宿', '审批']);
    });

    it('splits at the punctuation of the CJK symbols block and at none of its letters or numbers', () => {
      // Derived from the runtime's own Unicode tables, not from a list: a member of
      // U+3000–303F separates terms exactly when it is neither a letter nor a number.
      const block = Array.from({ length: 0x40 }, (_, i) => String.fromCodePoint(0x3000 + i));
      const letterOrNumber = (c: string): boolean => /[\p{L}\p{N}]/u.test(c);
      const separates = (c: string): boolean => `a${c}b`.split(KEYWORD_SEPARATORS).length === 2;
      expect(block.filter(separates)).toEqual(block.filter((c) => !letterOrNumber(c)));
      const letters = block.filter(letterOrNumber);
      expect(letters).toEqual(expect.arrayContaining(['々', '〆', '〇', '〡', '〩', '〱', '〵', '〸', '〺', '〻', '〼']));
      // Each of them, three in a row, is a term or yields pieces: none is dropped as punctuation.
      for (const c of letters) expect(keywordTerms(c.repeat(3)).join('')).toContain(c);
      // The vertical iteration mark and the Hangzhou numerals are Han: they stay inside a run.
      expect(keywordTerms('人〻')).toEqual(['人〻']);
      expect(keywordTerms('第〢〣号')).toEqual(['第〢〣', '〢〣号', '第〢', '〢〣', '〣号']);
      // 、, 。 and the corner brackets still separate.
      expect(keywordTerms('出差、住宿。「审批」')).toEqual(['出差', '住宿', '审批']);
    });

    it('splits with the same class as the PostgreSQL store', () => {
      // The PostgreSQL store's test pins the same literal against its own class: keep the two pins, and so the two classes, identical.
      expect(KEYWORD_SEPARATORS).toEqual(/[\s,;:!?()[\]{}<>"'`|\\=*~^$%&\u3000-\u3004\u3008-\u3020\u302a-\u3030\u3036\u3037\u303d-\u303f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65\u2018-\u201f\u2026]+/u);
    });

    it('the organization filter, the record scope and the metadata filter hold in the keyword leg too', async () => {
      const adapter = store.adapter();
      const s = source('kw_scope');
      // The out-of-scope passage holds the code; the in-scope ones share no word with it.
      await adapter.upsert(
        [
          doc(s, 'in1', 'grain silo inspection', { organizationId: 'org_a', metadata: { status: 'published' } }),
          doc(s, 'in2', 'grain silo moisture', { organizationId: 'org_a', metadata: { status: 'published' } }),
          doc(s, 'out', 'X-200 出差 grain', { organizationId: 'org_b', metadata: { status: 'draft' } }),
        ],
        ctx(s),
      );
      const ids = async (o: Partial<Parameters<TursoKnowledgeAdapter['search']>[1]>, query = 'X-200 出差') =>
        (await adapter.search(query, { source: s, topK: 5, ...o })).map((h) => h.documentId).sort();
      // Unfiltered, the code finds it.
      expect(await ids({})).toContain(`${s.name}:out`);
      expect(await ids({ organizationIds: ['org_a'] })).toEqual([]);
      expect(await ids({ scope: [{ kind: 'record', ids: ['in1', 'in2'] }] })).toEqual([]);
      expect(await ids({ filter: { status: 'published' } })).toEqual([]);
      // In scope, the keyword leg still ranks: a word of the in-scope passages.
      expect(await ids({ organizationIds: ['org_a'] }, 'moisture')).toEqual([`${s.name}:in2`]);
    });

    it('keeps the keyword index in step with every write, removal, rebuild and drop', async () => {
      const client = store.client();
      const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: new FakeEmbedder() });
      const s = source('kw_step');
      const keyword = async (query: string) =>
        (await adapter.search(query, { source: s, topK: 5 })).filter((h) => h.score === 1).map((h) => h.documentId);
      await adapter.upsert([doc(s, '1', 'pump model Q-118'), doc(s, '2', 'valve model R-220')], ctx(s));
      expect(await keyword('Q-118')).toEqual([`${s.name}:1`]);
      // A rewrite of the text: the old code leaves the index, the new one enters.
      await adapter.upsert([doc(s, '1', 'pump model Q-119')], ctx(s));
      expect(await keyword('Q-118')).toEqual([]);
      expect(await keyword('Q-119')).toEqual([`${s.name}:1`]);
      // A removed document leaves it.
      await adapter.delete([`${s.name}:2`], ctx(s));
      expect(await keyword('R-220')).toEqual([]);
      expect((await client.execute(`SELECT count(*) AS n FROM "knowledge_${s.name}_g1-kw"`)).rows[0].n).toBe(1);
      // A rebuild under another fingerprint: the new generation has its own index; the old one goes with its table.
      await adapter.beginBuild(ctx(s, FP_B));
      await adapter.upsert([doc(s, '1', 'pump model Q-120')], ctx(s, FP_B));
      await adapter.completeBuild(ctx(s, FP_B));
      expect(await keywordObjects(client, `knowledge_${s.name}_g1`)).toEqual([]);
      expect(await keywordObjects(client, `knowledge_${s.name}_g2`)).toHaveLength(5);
      expect(
        (await adapter.search('Q-120', { source: s, topK: 5, index: { fingerprint: FP_B.fingerprint } })).map((h) => h.score),
      ).toEqual([1]);
      await adapter.dropSource(ctx(s, FP_B));
      expect(await keywordObjects(client, `knowledge_${s.name}_g2`)).toEqual([]);
      expect((await client.execute("SELECT name FROM sqlite_master WHERE name LIKE 'knowledge_kw_step%'")).rows).toEqual([]);
    });

    it('a passage table made before the keyword index gets one, from its rows, at its first search', async () => {
      const client = store.client();
      const s = source('kw_legacy');
      const before = new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: new FakeEmbedder() });
      await before.upsert([...fillers(s), doc(s, 'code', CODE)], ctx(s));
      // The table as a release without a keyword index left it.
      const table = `knowledge_${s.name}_g1`;
      for (const name of ['kw-insert', 'kw-delete', 'kw-update']) await client.execute(`DROP TRIGGER "${table}-${name}"`);
      await client.execute(`DROP TABLE "${table}-fts"`);
      await client.execute(`DROP TABLE "${table}-kw"`);
      expect(await keywordObjects(client, table)).toEqual([]);
      // A new process: its first search makes the index and answers from it.
      const after = new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: new FakeEmbedder() });
      const hits = await after.search(QUESTION, { source: s, topK: 3 });
      expect(hits.map((h) => h.snippet)).toContain(CODE);
      expect(await keywordObjects(client, table)).toHaveLength(5);
      expect((await client.execute(`SELECT count(*) AS n FROM "${table}-kw"`)).rows[0].n).toBe(7);
      // And keeps it in step from then on.
      await after.delete([`${s.name}:code`], ctx(s));
      expect((await after.search('X-200', { source: s, topK: 5 })).filter((h) => h.score >= 0.5)).toEqual([]);
    });

    it('an object it did not make under a keyword-index name is never dropped; the generation is refused', async () => {
      const client = store.client();
      const s = source('kw_taken');
      await client.execute(`CREATE TABLE "knowledge_${s.name}_g1-kw" (id TEXT PRIMARY KEY, note TEXT)`);
      await client.execute(`INSERT INTO "knowledge_${s.name}_g1-kw" VALUES ('r1', 'kept')`);
      const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: new FakeEmbedder() });
      const refused = await refusal(adapter.upsert([doc(s, '1', 'oak table')], ctx(s)));
      expect(refused).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
      expect(String(refused.remedy)).toContain(`knowledge_${s.name}_g1-kw`);
      expect((await client.execute(`SELECT note FROM "knowledge_${s.name}_g1-kw"`)).rows.map((r) => r.note)).toEqual(['kept']);
    });
  });
}

/**
 * A client whose every statement's SQL is recorded, the transaction's too, so
 * a test reads which path a search took: the approximate vector leg ranks
 * the one-bit side table (`vector1bit`), the exact one does not.
 */
function recording(client: Client): { client: Client; sql: string[]; args: unknown[][] } {
  const sql: string[] = [];
  const args: unknown[][] = [];
  const note = (statement: unknown) => {
    sql.push(typeof statement === 'string' ? statement : String((statement as { sql: unknown }).sql));
    const bound = typeof statement === 'string' ? undefined : (statement as { args?: unknown }).args;
    args.push(Array.isArray(bound) ? bound : []);
  };
  const watch = <T extends object>(target: T, onTransaction: boolean): T =>
    new Proxy(target, {
      get(t, key) {
        const value = Reflect.get(t, key, t) as unknown;
        if (typeof value !== 'function') return value;
        const fn = (value as (...a: unknown[]) => unknown).bind(t);
        if (key === 'execute') return (statement: unknown, ...rest: unknown[]) => (note(statement), fn(statement, ...rest));
        if (key === 'batch') return (statements: unknown[], ...rest: unknown[]) => (statements.forEach(note), fn(statements, ...rest));
        if (key === 'transaction' && onTransaction) {
          return async (...a: unknown[]) => watch((await fn(...a)) as object, false);
        }
        return fn;
      },
    });
  return { client: watch(client, true), sql, args };
}

/** The catalog reads of a vector index recorded since `from`: the shape reads that name a `-vec` side table. */
function vectorCatalogReads(watched: { sql: string[]; args: unknown[][] }, from = 0): number {
  return watched.sql
    .slice(from)
    .filter((sql, i) => /sqlite_master|pragma_table_info/.test(sql) && watched.args[from + i].some((a) => String(a).endsWith('-vec'))).length;
}

/** The vector-leg statements recorded since `from`, each with the highest `?N` its SQL reads and the values bound. */
function vectorStatements(watched: { sql: string[]; args: unknown[][] }, from = 0): Array<{ approximate: boolean; reads: number; bound: number }> {
  return watched.sql.flatMap((sql, i) =>
    i < from || !sql.includes('vec AS (')
      ? []
      : [{ approximate: sql.includes('vector1bit('), reads: Math.max(...[...sql.matchAll(/\?(\d+)/g)].map((m) => Number(m[1]))), bound: watched.args[i].length }],
  );
}

/** A fake embedder that gives a query of no letters or digits, which has no keyword term, the vector of two words. */
class TermlessQueryEmbedder extends FakeEmbedder {
  override async embed(texts: string[]): Promise<number[][]> {
    return super.embed(texts.map((t) => (/[a-z0-9]/i.test(t) ? t : 'w1x w2x')));
  }
}

/**
 * A recorded client that refuses, as a database that does not know them
 * would, the statements whose SQL matches `pattern`, the transaction's too.
 */
function refusing(
  watched: { client: Client; sql: string[]; args: unknown[][] },
  pattern: RegExp,
): { client: Client; sql: string[]; args: unknown[][]; refused: string[] } {
  const refused: string[] = [];
  const sqlOf = (statement: unknown) => (typeof statement === 'string' ? statement : String((statement as { sql: unknown }).sql));
  const guard = <T extends object>(target: T, onTransaction: boolean): T =>
    new Proxy(target, {
      get(t, key) {
        const value = Reflect.get(t, key, t) as unknown;
        if (typeof value !== 'function') return value;
        const fn = (value as (...a: unknown[]) => unknown).bind(t);
        if (key === 'execute') {
          return async (statement: unknown, ...rest: unknown[]) => {
            if (pattern.test(sqlOf(statement))) {
              refused.push(sqlOf(statement));
              throw new Error(`SQL_PARSE_ERROR: refused by this database: ${pattern.source}`);
            }
            return fn(statement, ...rest);
          };
        }
        if (key === 'transaction' && onTransaction) return async (...a: unknown[]) => guard((await fn(...a)) as object, false);
        return fn;
      },
    });
  return { client: guard(watched.client, true), sql: watched.sql, args: watched.args, refused };
}

/** The vector legs of the searches recorded since `from`: how many were approximate, how many exact. */
function vectorLegs(sql: string[], from = 0): { approximate: number; exact: number } {
  const legs = sql.slice(from).filter((s) => s.includes('vec AS ('));
  const approximate = legs.filter((s) => s.includes('vector1bit(')).length;
  return { approximate, exact: legs.length - approximate };
}

/** The vector-index objects (side table, organization index, triggers) of a passage table. */
async function vectorObjects(client: Client, table: string): Promise<string[]> {
  const names = [`${table}-vec`, `${table}-org`, `${table}-vec-insert`, `${table}-vec-delete`, `${table}-vec-update`];
  const found = await client.execute({
    sql: `SELECT name FROM sqlite_master WHERE name IN (${names.map(() => '?').join(', ')}) ORDER BY name`,
    args: names,
  });
  return found.rows.map((r) => String(r.name));
}

/** Deterministic passages of four words from a vocabulary of 60, so their fake vectors overlap. */
function wordsOf(n: number, seed: number): string[] {
  const vocabulary = Array.from({ length: 60 }, (_, i) => `w${i.toString(36)}x`);
  let x = seed;
  const next = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
  return Array.from({ length: n }, () => Array.from({ length: 4 }, () => vocabulary[Math.floor(next() * vocabulary.length)]).join(' '));
}

for (const kind of ['memory', 'file'] as StoreKind[]) {
  describe(`knowledge-turso approximate vector index on ${kind === 'memory' ? ':memory:' : 'a file: URL'}`, () => {
    const store = storeOf(kind);
    afterAll(() => store.closeAll());
    const FP_B = { fingerprint: 'fp-test:b', recipeHash: 'rh-test:1' };
    const THRESHOLD = 40;

    /** An adapter on a recorded client, and a complete build of `docs` under `fp`. */
    async function built(
      s: KnowledgeSource,
      docs: KnowledgeDocument[],
      opts: { vectorIndexThreshold?: number; vectorIndexOverfetch?: number } = {},
    ) {
      const watched = recording(store.client());
      const adapter = new TursoKnowledgeAdapter({
        id: 'under_test',
        client: watched.client,
        embedder: new FakeEmbedder(),
        vectorIndexThreshold: THRESHOLD,
        ...opts,
      });
      await adapter.beginBuild(ctx(s));
      await adapter.upsert(docs, ctx(s));
      await adapter.completeBuild(ctx(s));
      return { adapter, ...watched };
    }

    const corpus = (s: KnowledgeSource, n: number, extra: (i: number) => Partial<KnowledgeDocument> = () => ({})) =>
      wordsOf(n, 7).map((text, i) => doc(s, String(i).padStart(3, '0'), text, extra(i)));

    it('a source at or above the threshold is searched through its approximate index; below it, or at Infinity, by the exact scan', async () => {
      const s = source('ann_switch');
      const above = await built(s, corpus(s, 60));
      expect(await vectorObjects(above.client, `knowledge_${s.name}_g1`)).toHaveLength(5);
      const from = above.sql.length;
      const hits = await above.adapter.search('w1x w2x w3x', { source: s, topK: 5, index: { fingerprint: FP_A.fingerprint } });
      expect(hits).toHaveLength(5);
      expect(vectorLegs(above.sql, from)).toEqual({ approximate: 1, exact: 0 });

      for (const vectorIndexThreshold of [61, Infinity]) {
        const t = source(`ann_off_${vectorIndexThreshold === Infinity ? 'inf' : 'n'}`);
        const below = await built(t, corpus(t, 60), { vectorIndexThreshold });
        expect(await vectorObjects(below.client, `knowledge_${t.name}_g1`)).toEqual([]);
        const at = below.sql.length;
        await below.adapter.search('w1x w2x w3x', { source: t, topK: 5 });
        expect(vectorLegs(below.sql, at)).toEqual({ approximate: 0, exact: 1 });
      }
    });

    it('a store holding passages of two organizations never takes the approximate path, built or not', async () => {
      const s = source('ann_two_orgs');
      const two = await built(s, corpus(s, 60, (i) => ({ organizationId: i % 2 === 0 ? 'org_a' : 'org_b' })));
      // No index for a table of two organizations: only its organization index is made.
      expect(await vectorObjects(two.client, `knowledge_${s.name}_g1`)).toEqual([`knowledge_${s.name}_g1-org`]);
      let from = two.sql.length;
      await two.adapter.search('w1x w2x', { source: s, topK: 5, organizationIds: ['org_a'] });
      expect(vectorLegs(two.sql, from)).toEqual({ approximate: 0, exact: 1 });

      // Built for one organization; a second one written after turns it back to the exact scan at once.
      const t = source('ann_second_org');
      const one = await built(t, corpus(t, 60, () => ({ organizationId: 'org_a' })));
      from = one.sql.length;
      await one.adapter.search('w1x w2x', { source: t, topK: 5, organizationIds: ['org_a'] });
      expect(vectorLegs(one.sql, from)).toEqual({ approximate: 1, exact: 0 });
      await one.adapter.upsert([doc(t, 'other', 'w1x w2x', { organizationId: 'org_b' })], ctx(t));
      from = one.sql.length;
      const asB = await one.adapter.search('w1x w2x', { source: t, topK: 5, organizationIds: ['org_b'] });
      expect(asB.map((h) => h.documentId)).toEqual([`${t.name}:other`]);
      expect(vectorLegs(one.sql, from)).toEqual({ approximate: 0, exact: 1 });
      // A passage of no organization beside one organization's is a second one too.
      const u = source('ann_anonymous');
      const mixed = await built(u, corpus(u, 60, (i) => (i === 0 ? {} : { organizationId: 'org_a' })));
      from = mixed.sql.length;
      await mixed.adapter.search('w1x w2x', { source: u, topK: 5 });
      expect(vectorLegs(mixed.sql, from)).toEqual({ approximate: 0, exact: 1 });
    });

    it('the filter runs on the over-fetched candidates; a leg it leaves under 8 × topK in scope is run again exactly', async () => {
      const s = source('ann_scope');
      const QUERY = 'w1x w2x w3x w4x';
      // 56 passages near the query, published; 4 far from it, drafts.
      const docs = [
        ...Array.from({ length: 56 }, (_, i) => doc(s, `near_${String(i).padStart(2, '0')}`, `${QUERY} w${(i % 9) + 5}x`)),
        ...['a', 'b', 'c', 'd'].map((n) => doc(s, `far_${n}`, `w1x wqx wrx ws${n}x`, { metadata: { status: 'draft' } })),
      ];
      // Eight candidates a hit, so the candidates are not every row of this small table.
      const { adapter, sql } = await built(s, docs, { vectorIndexOverfetch: 8 });
      // A filter only the far passages pass: 4 of 60, estimated from a sample of the rows as under the cut,
      // so the exact scan answers without a one-bit pass none of whose candidates it keeps.
      let from = sql.length;
      const drafts = await adapter.search(QUERY, { source: s, topK: 3, filter: { status: 'draft' } });
      expect(drafts).toHaveLength(3);
      for (const hit of drafts) expect(hit.metadata).toMatchObject({ status: 'draft' });
      expect(vectorLegs(sql, from)).toEqual({ approximate: 0, exact: 1 });
      const t = source('ann_overfetch');
      const tiers = [
        ...['best_1', 'best_2'].map((n) => doc(t, n, QUERY)),
        ...Array.from({ length: 6 }, (_, i) => doc(t, `second_${i}`, `${QUERY} w${i + 5}x`)),
        ...wordsOf(52, 11).map((text, i) => doc(t, `rest_${String(i).padStart(2, '0')}`, `w1x ${text}`)),
      ];
      const over = await built(t, tiers, { vectorIndexOverfetch: 20 });
      // Every passage but the two best in scope: 38 or more of the 2 × 20 candidates are left, 8 × topK
      // and more, so the candidates answer, without the exact scan.
      from = over.sql.length;
      const allButBest = tiers.flatMap((d) => d.sourceRecordId ?? []).filter((id) => !id.startsWith('best_'));
      const wide = await over.adapter.search(QUERY, { source: t, topK: 2, scope: [{ kind: 'record', ids: allButBest }] });
      expect(wide).toHaveLength(2);
      for (const hit of wide) expect(hit.sourceRecordId).toMatch(/^second_/);
      expect(vectorLegs(over.sql, from)).toEqual({ approximate: 1, exact: 0 });
      // Two passages in scope: at most 2 of the 40 candidates, fewer than 8 × topK, so the exact scan
      // answers; a scope of records alone that narrow goes to it without the one-bit pass.
      from = over.sql.length;
      const scoped = ['second_1', 'second_4'];
      const narrow = await over.adapter.search(QUERY, { source: t, topK: 2, scope: [{ kind: 'record', ids: scoped }] });
      expect(narrow.map((h) => h.sourceRecordId).sort()).toEqual(scoped);
      expect(vectorLegs(over.sql, from)).toEqual({ approximate: 0, exact: 1 });
    });

    it('a leg under 8 × topK in scope tries 10 × the candidates once before the exact scan, unless its pool is too thin, its scope too narrow or of records alone; the keyword leg is computed once', async () => {
      const QUERY = 'w1x w2x w3x w4x';
      // Two best passages, 100 next to them and 298 further away, each with a list of tags a parent
      // (metadata) term matches: 'wide' holds the two best and half the far ones (151, 38%), 'thin' the
      // other half of the far ones (149, 37%), 'short' the two best and 3 next ones (5, 1%).
      const corpus = (s: KnowledgeSource) => [
        ...['best_1', 'best_2'].map((n) => doc(s, n, QUERY, { metadata: { tags: ['wide', 'short'] } })),
        ...Array.from({ length: 100 }, (_, i) =>
          doc(s, `mid_${String(i).padStart(3, '0')}`, `${QUERY} w${(i % 20) + 5}x w${(i % 7) + 30}x`, { metadata: { tags: [i < 3 ? 'short' : 'out'] } }),
        ),
        ...wordsOf(298, 23).map((text, i) =>
          doc(s, `rest_${String(i).padStart(3, '0')}`, `w1x ${text}`, { metadata: { tags: i % 2 === 0 ? ['wide'] : ['thin'] } }),
        ),
      ];
      const s = source('ann_retry');
      // topK 2 and the default 40 candidates a hit: 80 candidates, a floor of 16, and 800 for the second
      // pass. A parent term is estimated from a sample of the rows; under 25% of them goes straight to
      // the exact scan.
      const { adapter, sql, args, client: adapterClient } = await built(s, corpus(s));
      const t = source('ann_retry_exact');
      const exact = await built(t, corpus(t), { vectorIndexThreshold: Infinity });
      const ids = (hits: Array<{ sourceRecordId?: string }>) => hits.map((h) => h.sourceRecordId);
      const tagged = (tag: string) => [{ kind: 'metadata' as const, field: 'tags', ids: [tag] }];
      const search = async (scope: NonNullable<Parameters<TursoKnowledgeAdapter['search']>[1]['scope']>) => {
        const from = sql.length;
        const hits = await adapter.search(QUERY, { source: s, topK: 2, scope });
        expect(ids(hits), JSON.stringify(scope).slice(0, 60)).toEqual(ids(await exact.adapter.search(QUERY, { source: t, topK: 2, scope })));
        return { hits, from };
      };
      // The vector statements since `from` that compute the keyword leg, and those that bind its ranks.
      const keywordLeg = (from: number) => {
        const legs = sql.slice(from).filter((q) => q.includes('vec AS ('));
        return { computed: legs.filter((q) => q.includes('cand AS')).length, bound: legs.filter((q) => q.includes('kw AS (SELECT json_extract(')).length };
      };

      // 'wide': the first pass keeps the 2 best of its 80 candidates (the next 78 are the near passages
      // out of scope); 10 × a pool of 2 can reach 16, and the second pass keeps far more than 16 of its
      // 800, so it answers, as the exact scan would, without it.
      let { hits, from } = await search(tagged('wide'));
      expect(ids(hits)).toEqual(['best_1', 'best_2']);
      expect(vectorLegs(sql, from)).toEqual({ approximate: 2, exact: 0 });
      expect(sql.flatMap((q, i) => (i >= from && q.includes('vector1bit(') ? [args[i][args[i].length - 1]] : []))).toEqual([80, 800]);
      // The second pass binds the keyword ranks the first answered, never computes them again.
      expect(keywordLeg(from)).toEqual({ computed: 1, bound: 1 });
      // Each pass binds exactly the values it reads, its candidate count last.
      for (const st of vectorStatements({ sql, args }, from)) expect(st).toMatchObject({ reads: st.bound });

      // 'thin': no candidate of the first pass is in scope; 10 × 0 cannot reach 16, so there is no
      // second pass, and the exact scan binds the first pass's keyword ranks.
      ({ from } = await search(tagged('thin')));
      expect(vectorLegs(sql, from)).toEqual({ approximate: 1, exact: 1 });
      expect(keywordLeg(from)).toEqual({ computed: 1, bound: 1 });
      for (const st of vectorStatements({ sql, args }, from)) expect(st).toMatchObject({ reads: st.bound });

      // 'short': five passages in scope, estimated under the cut from the sample: the exact scan alone.
      ({ hits, from } = await search(tagged('short')));
      expect(ids(hits)).toEqual(['best_1', 'best_2']);
      expect(vectorLegs(sql, from)).toEqual({ approximate: 0, exact: 1 });
      // The sample reads its rows by rowid, never a pass over the table.
      const at = sql.findIndex((q, i) => i >= from && /^\s*WITH RECURSIVE\b/.test(q));
      expect(at).toBeGreaterThanOrEqual(from);
      const plan = await adapterClient.execute({ sql: `EXPLAIN QUERY PLAN ${sql[at]}`, args: args[at] as InArgs });
      const reads = plan.rows.map((r) => String(r.detail)).filter((d) => new RegExp(`^(SCAN|SEARCH) knowledge_${s.name}_g1(?![-_\\w])`).test(d));
      expect(reads.length).toBeGreaterThan(0);
      // Seeks only: the bounds (min and max rowid) and the sampled rows by rowid; never a SCAN.
      for (const read of reads) expect(read).toMatch(/^SEARCH /);

      // The 'wide' passages as a scope of records alone: 151 of 400 passages, over the cut, take the first
      // pass; its pool of 2 is short, and the record index serves the exact scan from the rows in scope,
      // so there is no second pass.
      const records = corpus(s)
        .filter((d) => (d.metadata?.tags as string[] | undefined)?.includes('wide'))
        .flatMap((d) => d.sourceRecordId ?? []);
      ({ hits, from } = await search([{ kind: 'record', ids: records }]));
      expect(ids(hits)).toEqual(['best_1', 'best_2']);
      expect(vectorLegs(sql, from)).toEqual({ approximate: 1, exact: 1 });
      // Two builds of 400 passages on each store kind: past vitest's 5 s default on a loaded CI box.
    }, 30_000);

    it('a scope of record terms alone that keeps under 25% of the passages goes straight to the exact scan; a wider one, or one with a parent term, takes the approximate pass', async () => {
      const QUERY = 'w1x w2x w3x';
      // 400 passages: records 000…039 hold five passages each, 040…239 one each.
      const corpus = (s: KnowledgeSource) =>
        wordsOf(240, 13).map((text, i) => {
          const n = String(i).padStart(3, '0');
          const d = doc(s, n, text);
          if (i >= 40) return d;
          return { ...d, chunks: [0, 1, 2, 3, 4].map((index) => ({ id: `${d.id}#${index}`, documentId: d.id, index, content: `${text} wz${index}x` })) };
        });
      const s = source('ann_record_cut');
      // topK 2 and the default 40 candidates a hit: 80 candidates, a floor of 16. The first pass is taken
      // when it is expected to keep 1.25 × that floor, 20 of the 80: 25% of the passages, 100 of 400.
      const { adapter, sql, args } = await built(s, corpus(s));
      const t = source('ann_record_cut_exact');
      const exact = await built(t, corpus(t), { vectorIndexThreshold: Infinity });
      const records = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => String(from + i).padStart(3, '0'));
      const search = async (scope: NonNullable<Parameters<TursoKnowledgeAdapter['search']>[1]['scope']>) => {
        const from = sql.length;
        const hits = await adapter.search(QUERY, { source: s, topK: 2, scope });
        const want = await exact.adapter.search(QUERY, { source: t, topK: 2, scope });
        // The passages the exact scan ranks, by record and passage: the two sources' chunk ids differ by their name.
        const passages = (found: typeof hits) => found.map((h) => h.chunkId.slice(h.chunkId.indexOf(':')));
        expect(passages(hits)).toEqual(passages(want));
        return vectorLegs(sql, from);
      };

      // 99 passages in scope (records 141…239), under the cut: the exact scan alone, no one-bit pass.
      expect(await search([{ kind: 'record', ids: records(141, 240) }])).toEqual({ approximate: 0, exact: 1 });
      // 100 (records 140…239): the first pass, which keeps about 20 of its 80 candidates, and answers.
      expect(await search([{ kind: 'record', ids: records(140, 240) }])).toEqual({ approximate: 1, exact: 0 });
      // The passages in scope are counted, not the ids: 20 records holding 100 passages take the first pass
      // (whose pool of near-duplicate passages may then fall short, and the exact scan follow).
      expect((await search([{ kind: 'record', ids: records(0, 20) }])).approximate).toBe(1);
      // Two terms of 40 records each, one id in both: 80 passages, under the cut.
      expect(await search([{ kind: 'record', ids: records(100, 140) }, { kind: 'record', ids: records(139, 180) }])).toEqual({ approximate: 0, exact: 1 });
      // 340 ids, of which only the last 40 name a record of this source: estimated from 256 of them,
      // spread over the 340, as about 40 passages, so the exact scan alone.
      const absent = Array.from({ length: 300 }, (_, i) => `gone_${i}`);
      expect(await search([{ kind: 'record', ids: [...absent, ...records(200, 240)] }])).toEqual({ approximate: 0, exact: 1 });
      // The narrow records beside a parent (metadata) term: the record index cannot count that scope, so its
      // share is estimated from a sample of the rows, 50 of 400 passages, under the cut: the exact scan alone.
      expect(await search([{ kind: 'record', ids: records(190, 240) }, { kind: 'metadata', field: 'status', ids: ['none'] }])).toEqual({ approximate: 0, exact: 1 });
      // A wider one, 250 of 400 (records 090…239 and the 50 passages of records 030…039), takes the first pass.
      expect((await search([{ kind: 'record', ids: [...records(30, 40), ...records(90, 240)] }, { kind: 'metadata', field: 'status', ids: ['none'] }])).approximate).toBe(1);
      // The count of the passages in scope binds the scope's ids alone, term by term.
      const counts = sql.flatMap((q, i) => (!q.includes('vec AS (') && q.includes('source_record_id IN (SELECT value FROM json_each(?1))') ? [args[i]] : []));
      expect(counts.map((bound) => bound.length)).toEqual([1, 1, 1, 1, 1]);
      expect(JSON.parse(String(counts[3][0]))).toEqual([...records(100, 140), ...records(139, 180)]);
      expect(JSON.parse(String(counts[4][0]))).toHaveLength(256);
    }, 30_000);

    it('keeps the index in step with every write and removal; a generation swap and dropSource drop it whole', async () => {
      const s = source('ann_life');
      const { adapter, client, sql } = await built(s, corpus(s, 60));
      const g1 = `knowledge_${s.name}_g1`;
      const counts = async (table: string) =>
        (await client.execute(`SELECT (SELECT count(*) FROM "${table}") AS n, (SELECT count(*) FROM "${table}-vec") AS v`)).rows[0];
      expect(await counts(g1)).toMatchObject({ n: 60, v: 60 });
      // A new passage is found through the index; a removed one is not.
      await adapter.upsert([doc(s, 'fresh', 'wzzx wyyx wxxx')], ctx(s));
      let from = sql.length;
      expect((await adapter.search('wzzx wyyx wxxx', { source: s, topK: 1 })).map((h) => h.sourceRecordId)).toEqual(['fresh']);
      expect(vectorLegs(sql, from)).toEqual({ approximate: 1, exact: 0 });
      await adapter.upsert([doc(s, 'fresh', 'wqqx wppx wnnx')], ctx(s));
      expect((await adapter.search('wqqx wppx wnnx', { source: s, topK: 1 })).map((h) => h.sourceRecordId)).toEqual(['fresh']);
      await adapter.delete([`${s.name}:fresh`, `${s.name}:000`], ctx(s));
      expect(await counts(g1)).toMatchObject({ n: 59, v: 59 });

      // A rebuild under another fingerprint: the new generation gets its own index, the old one's goes with it.
      await adapter.beginBuild(ctx(s, FP_B));
      await adapter.upsert(corpus(s, 60), ctx(s, FP_B));
      await adapter.completeBuild(ctx(s, FP_B));
      const g2 = `knowledge_${s.name}_g2`;
      expect(await vectorObjects(client, g1)).toEqual([]);
      expect(await vectorObjects(client, g2)).toHaveLength(5);
      expect(await counts(g2)).toMatchObject({ n: 60, v: 60 });
      from = sql.length;
      await adapter.search('w1x w2x', { source: s, topK: 5, index: { fingerprint: FP_B.fingerprint } });
      expect(vectorLegs(sql, from)).toEqual({ approximate: 1, exact: 0 });

      await adapter.dropSource(ctx(s, FP_B));
      expect(await vectorObjects(client, g2)).toEqual([]);
      const left = await client.execute("SELECT name FROM sqlite_master WHERE name LIKE '%-vec%' OR name LIKE '%-org'");
      expect(left.rows).toEqual([]);
    });

    it('a source that grew past the threshold gets its index at its next complete build, inside its generation', async () => {
      const s = source('ann_grew');
      const watched = recording(store.client());
      const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client: watched.client, embedder: new FakeEmbedder(), vectorIndexThreshold: THRESHOLD });
      await adapter.upsert(corpus(s, 60), ctx(s));
      expect(await vectorObjects(watched.client, `knowledge_${s.name}_g1`)).toEqual([]);
      // A complete build under the same fingerprint rebuilds inside generation 1, and makes its index.
      await adapter.beginBuild(ctx(s));
      await adapter.upsert(corpus(s, 60), ctx(s));
      await adapter.completeBuild(ctx(s));
      expect(await vectorObjects(watched.client, `knowledge_${s.name}_g1`)).toHaveLength(5);
      const from = watched.sql.length;
      await adapter.search('w1x w2x', { source: s, topK: 5 });
      expect(vectorLegs(watched.sql, from)).toEqual({ approximate: 1, exact: 0 });
    });

    it('a database that refuses the one-bit vectors or the index DDL keeps the exact scan, the build completes, and the health check names it', async () => {
      for (const [name, refused] of [
        // A host whose libSQL lacks the one-bit vectors: like SQLite, it creates a column of any type and a
        // trigger naming an unknown function, and refuses each statement that computes `vector1bit`.
        ['ann_no_1bit', /^(?!\s*CREATE\s)[\s\S]*vector1bit\(/i],
        // A host that refuses the side table's column type.
        ['ann_no_ddl', /F1BIT_BLOB/],
        // A host that makes the index and refuses the copy of the passages into it.
        ['ann_no_copy', /^\s*INSERT INTO "[^"]+-vec"/],
      ] as const) {
        const s = source(name);
        const watched = refusing(recording(store.client()), refused);
        const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client: watched.client, embedder: new FakeEmbedder(), vectorIndexThreshold: THRESHOLD });
        await adapter.beginBuild(ctx(s));
        await adapter.upsert(corpus(s, 60), ctx(s));
        await adapter.completeBuild(ctx(s));
        expect(watched.refused.length).toBeGreaterThan(0);
        // Refused before the copy: nothing of the index is left. Refused at the copy: the index is there, short of
        // its passage table, and never searched.
        expect(await vectorObjects(watched.client, `knowledge_${s.name}_g1`)).toHaveLength(name === 'ann_no_copy' ? 5 : 0);
        // The build switched to its generation, and writes and searches go on through the exact scan.
        await adapter.upsert([doc(s, 'late', 'wzzx wyyx wxxx')], ctx(s));
        const from = watched.sql.length;
        expect((await adapter.search('wzzx wyyx wxxx', { source: s, topK: 1 })).map((h) => h.sourceRecordId)).toEqual(['late']);
        expect(vectorLegs(watched.sql, from)).toEqual({ approximate: 0, exact: 1 });
        // The refusal is named to the operator, through the health check the boot line and the health endpoint
        // read; the store stays ready.
        const health = await adapter.healthCheck();
        expect(health.ok).toBe(true);
        expect(health.message).toContain(`the approximate vector index of source '${s.name}' was not made`);
        const noOneBit = 'this database does not compute one-bit vectors (vector1bit), so no source gets an approximate vector index';
        if (name === 'ann_no_1bit') expect(health.message).toContain(noOneBit);
        else if (name === 'ann_no_ddl') expect(health.message).toContain('the database refused its DDL');
        else expect(health.message).toContain('the database refused its copy');
        // A dropped source is no longer named.
        await adapter.dropSource(ctx(s));
        const after = await adapter.healthCheck();
        expect(after.message).not.toContain(`source '${s.name}'`);
        if (name !== 'ann_no_1bit') expect(after).toEqual({ ok: true, message: 'libSQL vectors ready' });
      }
    });

    it('a search under the threshold, or at Infinity, reads no catalog for an index; another process reads it once', async () => {
      for (const vectorIndexThreshold of [61, Infinity]) {
        const s = source(`ann_reads_${vectorIndexThreshold === Infinity ? 'inf' : 'n'}`);
        const watched = recording(store.client());
        const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client: watched.client, embedder: new FakeEmbedder(), vectorIndexThreshold });
        await adapter.beginBuild(ctx(s));
        await adapter.upsert(corpus(s, 60), ctx(s));
        await adapter.completeBuild(ctx(s));
        const from = watched.sql.length;
        for (const query of ['w1x w2x', 'w3x w4x', 'w5x']) await adapter.search(query, { source: s, topK: 5 });
        expect(vectorCatalogReads(watched, from)).toBe(0);
        expect(vectorLegs(watched.sql, from)).toEqual({ approximate: 0, exact: 3 });
        if (vectorIndexThreshold === Infinity) {
          // An adapter that did not build the source reads no catalog for an index either.
          const other = new TursoKnowledgeAdapter({ id: 'under_test', client: watched.client, embedder: new FakeEmbedder(), vectorIndexThreshold });
          const at = watched.sql.length;
          for (const query of ['w1x w2x', 'w3x w4x']) await other.search(query, { source: s, topK: 5 });
          expect(vectorCatalogReads(watched, at)).toBe(0);
        }
      }
    });

    it('a query without a keyword term binds exactly the values each vector statement reads', async () => {
      const s = source('ann_termless');
      const watched = recording(store.client());
      const adapter = new TursoKnowledgeAdapter({
        id: 'under_test',
        client: watched.client,
        embedder: new TermlessQueryEmbedder(),
        vectorIndexThreshold: THRESHOLD,
      });
      await adapter.beginBuild(ctx(s));
      await adapter.upsert(corpus(s, 60), ctx(s));
      await adapter.completeBuild(ctx(s));
      expect(keywordTerms('?! …')).toEqual([]);
      const from = watched.sql.length;
      // Answered through the index; then a scope of its two records beside a parent term, and the two
      // records alone, each estimated under the cut (the first from a sample of the rows), the exact scan.
      const hits = await adapter.search('?! …', { source: s, topK: 2 });
      expect(hits).toHaveLength(2);
      const ids = hits.flatMap((h) => h.sourceRecordId ?? []);
      expect(await adapter.search('?! …', { source: s, topK: 2, scope: [{ kind: 'record', ids }, { kind: 'metadata', field: 'status', ids: ['none'] }] })).toHaveLength(2);
      expect(await adapter.search('?! …', { source: s, topK: 2, scope: [{ kind: 'record', ids }] })).toHaveLength(2);
      const statements = vectorStatements(watched, from);
      expect(statements.map((st) => st.approximate)).toEqual([true, false, false]);
      for (const st of statements) expect(st).toMatchObject({ reads: st.bound });
    });

    it('an object it did not make under a vector-index name is never dropped; the build and dropSource are refused', async () => {
      const s = source('ann_taken');
      const watched = recording(store.client());
      const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client: watched.client, embedder: new FakeEmbedder(), vectorIndexThreshold: THRESHOLD });
      await adapter.upsert(corpus(s, 60), ctx(s));
      const side = `knowledge_${s.name}_g1-vec`;
      await watched.client.execute(`CREATE TABLE "${side}" (id TEXT PRIMARY KEY, note TEXT)`);
      await watched.client.execute(`INSERT INTO "${side}" VALUES ('r1', 'kept')`);
      for (const call of [
        async () => {
          await adapter.beginBuild(ctx(s));
          await adapter.completeBuild(ctx(s));
        },
        () => adapter.dropSource(ctx(s)),
      ]) {
        const refused = await refusal(call());
        expect(refused).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
        expect(String(refused.remedy)).toContain(side);
      }
      expect((await watched.client.execute(`SELECT note FROM "${side}"`)).rows.map((r) => r.note)).toEqual(['kept']);
      expect(await tables(watched.client, `knowledge_${s.name}_g%`)).toEqual([`knowledge_${s.name}_g1`]);
      // The exact scan still answers it.
      const from = watched.sql.length;
      expect(await adapter.search('w1x w2x', { source: s, topK: 5 })).toHaveLength(5);
      expect(vectorLegs(watched.sql, from)).toEqual({ approximate: 0, exact: 1 });
    });
  });
}

describe('knowledge-turso approximate vector index: two processes on one file store', () => {
  const store = storeOf('file');
  afterAll(() => store.closeAll());
  const corpus = (s: KnowledgeSource, n: number) => wordsOf(n, 7).map((text, i) => doc(s, String(i).padStart(3, '0'), text));
  const processes = () => {
    const at = store.url();
    const one = () => {
      const watched = recording(store.client(at));
      return { ...watched, adapter: new TursoKnowledgeAdapter({ id: 'under_test', client: watched.client, embedder: new FakeEmbedder(), vectorIndexThreshold: 40 }) };
    };
    return { a: one(), b: one(), raw: store.client(at) };
  };
  const build = async (adapter: TursoKnowledgeAdapter, s: KnowledgeSource, n: number) => {
    await adapter.beginBuild(ctx(s));
    await adapter.upsert(corpus(s, n), ctx(s));
    await adapter.completeBuild(ctx(s));
  };

  it('the index memory is keyed per generation instance', async () => {
    const s = source('ann_two_procs');
    const { a, b } = processes();
    await build(a.adapter, s, 60);
    let from = b.sql.length;
    expect(await b.adapter.search('w1x w2x', { source: s, topK: 5 })).toHaveLength(5);
    expect(vectorLegs(b.sql, from)).toEqual({ approximate: 1, exact: 0 });
    // A new instance of generation 1, under the threshold.
    await a.adapter.dropSource(ctx(s));
    await build(a.adapter, s, 30);
    expect(await vectorObjects(a.client, `knowledge_${s.name}_g1`)).toEqual([]);
    from = b.sql.length;
    expect(await b.adapter.search('w1x w2x', { source: s, topK: 5 })).toHaveLength(5);
    expect(vectorLegs(b.sql, from)).toEqual({ approximate: 0, exact: 1 });
  });

  it('a failed approximate statement is answered by the exact scan, and its memory forgotten', async () => {
    const s = source('ann_gone');
    const { a, b, raw } = processes();
    await build(a.adapter, s, 60);
    expect(await b.adapter.search('w1x w2x', { source: s, topK: 5 })).toHaveLength(5);
    const table = `knowledge_${s.name}_g1`;
    for (const name of [`${table}-vec-insert`, `${table}-vec-delete`, `${table}-vec-update`]) await raw.execute(`DROP TRIGGER "${name}"`);
    await raw.execute(`DROP TABLE "${table}-vec"`);
    let from = b.sql.length;
    expect(await b.adapter.search('w1x w2x', { source: s, topK: 5 })).toHaveLength(5);
    expect(vectorLegs(b.sql, from)).toEqual({ approximate: 1, exact: 1 });
    from = b.sql.length;
    expect(await b.adapter.search('w1x w2x', { source: s, topK: 5 })).toHaveLength(5);
    expect(vectorLegs(b.sql, from)).toEqual({ approximate: 0, exact: 1 });
  });

  it('another process reads the catalog of a source under the threshold once, then remembers it', async () => {
    const s = source('ann_reads_once');
    const { a, b } = processes();
    await build(a.adapter, s, 30);
    const from = b.sql.length;
    for (const query of ['w1x w2x', 'w3x w4x', 'w5x']) await b.adapter.search(query, { source: s, topK: 5 });
    expect(vectorCatalogReads(b, from)).toBe(2);
  });
});

describe('knowledge-turso approximate vector index: recall and options', () => {
  const store = storeOf('memory');
  afterAll(() => store.closeAll());

  it('recall@10 of the approximate search against the exact-scan search is 0.95 or more on a sample of 40 queries', async () => {
    const s = source('ann_recall');
    const docs = wordsOf(2000, 3).map((text, i) => doc(s, String(i).padStart(3, '0'), text));
    const make = async (vectorIndexThreshold: number) => {
      const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client: store.client(), embedder: new FakeEmbedder(), vectorIndexThreshold });
      await adapter.beginBuild(ctx(s));
      await adapter.upsert(docs, ctx(s));
      await adapter.completeBuild(ctx(s));
      return adapter;
    };
    const approximate = await make(100);
    const exact = await make(Infinity);
    let found = 0;
    let wanted = 0;
    for (const query of wordsOf(40, 99)) {
      const want = (await exact.search(query, { source: s, topK: 10 })).map((h) => h.chunkId);
      const got = new Set((await approximate.search(query, { source: s, topK: 10 })).map((h) => h.chunkId));
      wanted += want.length;
      found += want.filter((id) => got.has(id)).length;
    }
    expect(wanted).toBe(400);
    expect(found / wanted).toBeGreaterThanOrEqual(0.95);
    // Two builds of 2,000 passages: 1,017 ms locally, the same shape as the scoped case below (5,971 ms on CI).
  }, 30_000);

  it('recall@10 stays 0.95 or more under a record scope that keeps 10%, 5% or 3% of the passages', async () => {
    const s = source('ann_scoped_recall');
    const docs = wordsOf(2000, 5).map((text, i) => doc(s, String(i).padStart(4, '0'), text));
    const make = async (vectorIndexThreshold: number) => {
      const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client: store.client(), embedder: new FakeEmbedder(), vectorIndexThreshold });
      await adapter.beginBuild(ctx(s));
      await adapter.upsert(docs, ctx(s));
      await adapter.completeBuild(ctx(s));
      return adapter;
    };
    const approximate = await make(100);
    const exact = await make(Infinity);
    let x = 17;
    const next = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (const share of [0.1, 0.05, 0.03]) {
      const ids = docs.flatMap((d) => d.sourceRecordId ?? []).filter(() => next() < share);
      const scope = [{ kind: 'record' as const, ids }];
      let found = 0;
      let wanted = 0;
      for (const query of wordsOf(30, 31)) {
        const want = (await exact.search(query, { source: s, topK: 10, scope })).map((h) => h.chunkId);
        const got = new Set((await approximate.search(query, { source: s, topK: 10, scope })).map((h) => h.chunkId));
        wanted += want.length;
        found += want.filter((id) => got.has(id)).length;
      }
      expect(wanted, `hits wanted at a share of ${share}`).toBeGreaterThan(200);
      console.info(`scoped recall@10, ${share * 100}% in scope (${ids.length} passages): ${(found / wanted).toFixed(3)}`);
      expect(found / wanted, `recall@10 at a share of ${share}`).toBeGreaterThanOrEqual(0.95);
    }
    // Two builds of 2,000 passages: 1,384 ms locally, 5,971 ms on CI (Test Core), past the 5 s default.
  }, 30_000);

  it('refuses a threshold below 1 and an over-fetch that is not a whole number of 8 or more', () => {
    const client = store.client();
    const embedder = new FakeEmbedder();
    for (const bad of [{ vectorIndexThreshold: 0 }, { vectorIndexThreshold: Number.NaN }, { vectorIndexOverfetch: 7 }, { vectorIndexOverfetch: 8.5 }]) {
      expect(() => new TursoKnowledgeAdapter({ client, embedder, ...bad })).toThrow(RangeError);
    }
    expect(() => new TursoKnowledgeAdapter({ client, embedder, vectorIndexThreshold: Infinity, vectorIndexOverfetch: 8 })).not.toThrow();
  });
});

describe('knowledge-turso through KnowledgeService: the question is embedded at most once a search (ADR-0161, the dated note of 2026-12-01 under K8)', () => {
  const store = storeOf('memory');
  afterAll(() => store.closeAll());

  /**
   * `count` built sources of twelve rows each on one adapter instance, all one
   * `status`, so a `groupBy: 'status'` search of topK 2 refills each of them.
   */
  async function built(extra: Record<string, unknown> = {}, count = 1) {
    const embedder = new FakeEmbedder();
    const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client: store.client(), embedder, queryPrefix: 'query: ' });
    const rows: Row[] = Array.from({ length: 12 }, (_, i) => ({ id: `r${String(i).padStart(2, '0')}`, body: `granite quarry ${i}`, status: 'published' }));
    const svc = new KnowledgeService({ dataEngine: rowsEngine(rows) });
    svc.registerAdapter('under_test', adapter);
    const sources = Array.from({ length: count }, () => source(`once_${Math.random().toString(36).slice(2, 8)}`, extra));
    for (const s of sources) {
      svc.registerSource(s);
      expect(await svc.reindexSource(s.name)).toMatchObject({ ok: true, indexed: 12 });
    }
    const searches: Array<Parameters<TursoKnowledgeAdapter['search']>[1]> = [];
    const search = adapter.search.bind(adapter);
    adapter.search = async (query, opts) => {
      searches.push(opts);
      return search(query, opts);
    };
    return { svc, embedder, searches, sources };
  }

  /** From now on every embedding call of `embedder` fails, and is still counted. */
  function failing(embedder: FakeEmbedder): void {
    embedder.embed = async () => {
      embedder.calls += 1;
      throw new Error('embedder down at http://10.0.0.7:11434');
    };
  }

  it('a refilled search calls the adapter twice and the embedder once, with the query prefix', async () => {
    const { svc, embedder, searches } = await built();
    const calls = embedder.calls;
    const texts = embedder.texts.length;
    const hits = await svc.search('granite', { topK: 2, groupBy: 'status', executionContext: SYSTEM });
    expect(hits).toHaveLength(1);
    // The refill ran: two rounds reached the adapter, each handed the one function.
    expect(searches).toHaveLength(2);
    expect(typeof searches[0]!.queryVector).toBe('function');
    expect(searches[1]!.queryVector).toBe(searches[0]!.queryVector);
    expect(embedder.calls - calls).toBe(1);
    expect(embedder.texts.slice(texts)).toEqual(['query: granite']);
  });

  it('a refilled search over two sources of one instance: four adapter calls, one embedding call', async () => {
    const { svc, embedder, searches, sources } = await built({}, 2);
    const calls = embedder.calls;
    await svc.search('granite', { topK: 2, groupBy: 'status', executionContext: SYSTEM });
    expect(searches.map((o) => o.source.name).sort()).toEqual([...sources, ...sources].map((s) => s.name).sort());
    expect(embedder.calls - calls).toBe(1);
  });

  it('a keyword search embeds nothing, on either round', async () => {
    const { svc, embedder, searches } = await built({ retrieval: { mode: 'keyword' } });
    const calls = embedder.calls;
    await svc.search('granite', { topK: 2, groupBy: 'status', executionContext: SYSTEM });
    expect(searches).toHaveLength(2);
    expect(embedder.calls).toBe(calls);
  });

  it('a source that needs a rebuild, behind an embedder that fails, answers KNOWLEDGE_REBUILD_REQUIRED 409 with 0 embedder calls', async () => {
    const { svc, embedder, searches } = await built();
    // An embedder setting saved with another model and a key that fails: the
    // fingerprint moves and every embedding call fails, together.
    embedder.model = 'another-model';
    failing(embedder);
    const calls = embedder.calls;
    const refused = await svc.searchWithRefusals('granite', { topK: 2, executionContext: SYSTEM }).catch((e: unknown) => e);
    expect(refused).toMatchObject({ code: KNOWLEDGE_REBUILD_REQUIRED, status: 409 });
    expect(searches).toHaveLength(1);
    expect(embedder.calls - calls).toBe(0);
  });

  it('the control: the same failing embedder behind a healthy source is called once and refuses it 503', async () => {
    const { svc, embedder } = await built();
    failing(embedder);
    const calls = embedder.calls;
    const refused = await svc.searchWithRefusals('granite', { topK: 2, executionContext: SYSTEM }).catch((e: unknown) => e);
    expect(refused).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    expect(embedder.calls - calls).toBe(1);
  });

  it('a handed queryVector is ranked with, and the embedder is not called; a vector of another width is refused', async () => {
    const embedder = new FakeEmbedder();
    const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client: store.client(), embedder });
    const s = source('handed');
    await adapter.upsert([doc(s, '1', 'granite quarry'), doc(s, '2', 'basalt column')], ctx(s));
    const basalt: readonly number[] = await adapter.embedQuery('basalt');
    const calls = embedder.calls;
    const hits = await adapter.search('granite', { source: s, topK: 1, retrieval: { mode: 'vector' }, queryVector: async () => basalt });
    expect(hits.map((h) => h.documentId)).toEqual([`${s.name}:2`]);
    expect(embedder.calls).toBe(calls);
    // The control: without the member, the query itself is embedded and ranked.
    const own = await adapter.search('granite', { source: s, topK: 1, retrieval: { mode: 'vector' } });
    expect(own.map((h) => h.documentId)).toEqual([`${s.name}:1`]);
    expect(embedder.calls).toBe(calls + 1);
    const refused = await adapter
      .search('granite', { source: s, topK: 1, queryVector: async () => basalt.slice(1) })
      .catch((e: unknown) => e as Error);
    expect(String((refused as Error).message)).toContain('63-wide query vector');
  });
});

describe('knowledge-turso: the keyword terms the knowledge service hands (ADR-0161, the dated note of 2026-12-05 under K8)', () => {
  const store = storeOf('memory');
  afterAll(() => store.closeAll());
  const QUESTION = '我在集团干了 12 年了，一年有几天年假？';
  // What the segmenter cuts the question into: words, no sliding window.
  const CUT = ['集团', '一年', '年假', '12'];

  it('ranks by the handed terms, not by its own cut of the question', async () => {
    const adapter = store.adapter();
    const s = source('kw_handed');
    await adapter.upsert(
      [doc(s, 'leave', '员工每年享有年假五天'), doc(s, 'travel', '出差住宿标准为每晚三百元'), doc(s, 'stock', '仓库盘点每月一次')],
      ctx(s),
    );
    const keyword = { source: s, topK: 3, retrieval: { mode: 'keyword' as const } };
    // Its own cut: sixteen windows, none of them 年假, none held by a passage.
    expect(keywordTerms(QUESTION)).not.toContain('年假');
    expect(await adapter.search(QUESTION, keyword)).toEqual([]);
    // Handed the words: the passage on annual leave, first.
    const hits = await adapter.search(QUESTION, { ...keyword, keywordTerms: CUT });
    expect(hits.map((h) => h.documentId)).toEqual([`${s.name}:leave`]);
    // Handed none: nothing to match, so a keyword search answers nothing.
    expect(await adapter.search(QUESTION, { ...keyword, keywordTerms: [] })).toEqual([]);
  });
});
