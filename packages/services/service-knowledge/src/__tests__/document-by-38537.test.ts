// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `source.documentBy` — a knowledge source declares its document unit, the
 * field that links each indexed record to the parent record it is part of.
 *
 * - **The reader** (ADR-0049, ADR-0161 K4: a key lands with its first reader):
 *   a record-level search with no `groupBy` answers one hit per parent for a
 *   source that declares it; a record with no parent is its own hit; two
 *   sources never share a parent group; an explicit `groupBy` and a source
 *   without the key are answered as before. The `search_knowledge` hit
 *   carries the parent as `groupValue`.
 * - **No index change**: the key enters neither the index fingerprint nor the
 *   recipe hash, so adding it rebuilds nothing.
 * - **The save door**: a document unit that is not a single-valued parent
 *   link is refused `400 VALIDATION_ERROR`, naming the field and the fix.
 */

import { describe, expect, it, vi } from 'vitest';
import type { IDataEngine, IKnowledgeAdapter, IKnowledgeService } from '@objectstack/spec/contracts';
import type { KnowledgeHit, KnowledgeSource, ObjectKnowledgeSource } from '@objectstack/spec/ai';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { KnowledgeService, recordToDocument } from '../knowledge-service.js';
import { computeIndexFingerprint, computeRecipeHash } from '../knowledge-index-fingerprint.js';
import { createKnowledgeTools } from '../knowledge-tools.js';

const MEMBER: ExecutionContext = { userId: 'u1', positions: ['member'], permissions: [], isSystem: false };

type Row = Record<string, unknown> & { id: string };

/** A clause source over `policy_clause`: content `body`, metadata `policy` and `clause_hash`. */
function clauseSource(name: string, extra: Partial<ObjectKnowledgeSource> = {}): KnowledgeSource {
  return {
    name,
    label: name,
    adapter: 'memory',
    source: {
      kind: 'object',
      object: 'policy_clause',
      content: ['body'],
      metadataFields: ['policy', 'clause_hash'],
      ...extra,
    } as ObjectKnowledgeSource,
  };
}

/** The hit an index answers for `row`'s passage `n`, built by assembly so it carries the stored metadata and hash. */
function indexHit(source: KnowledgeSource, row: Row, n: number, score: number): KnowledgeHit {
  const doc = recordToDocument(source, source.source as ObjectKnowledgeSource, row);
  return {
    chunkId: `${doc.id}#${n}`,
    documentId: doc.id,
    sourceId: source.name,
    sourceRecordId: row.id,
    score,
    snippet: `${String(row.body)} (${n})`,
    metadata: doc.metadata,
    docHash: doc.docHash,
  };
}

/** An engine over `table`: system reads (the freshness check) and the caller's reads both see every row. */
function tableEngine(table: Row[]): IDataEngine {
  const matches = (row: Row, where: Record<string, unknown> = {}): boolean =>
    Object.entries(where).every(([k, v]) => {
      if (k === '$and') return (v as Record<string, unknown>[]).every((w) => matches(row, w));
      if (v !== null && typeof v === 'object') return (v as { $in: string[] }).$in.includes(row[k] as string);
      return row[k] === v;
    });
  return {
    find: vi.fn(async (_object: string, q: { where?: Record<string, unknown>; fields?: string[]; limit?: number }) => {
      const rows = table.filter((r) => matches(r, q.where));
      const page = typeof q.limit === 'number' ? rows.slice(0, q.limit) : rows;
      return page.map((r) => (q.fields ? Object.fromEntries(q.fields.filter((f) => f in r).map((f) => [f, r[f]])) : { ...r }));
    }),
  } as unknown as IDataEngine;
}

function searchSetup(table: Row[], sources: KnowledgeSource[], corpus: (byName: Record<string, KnowledgeSource>) => Record<string, KnowledgeHit[]>) {
  const byName = Object.fromEntries(sources.map((s) => [s.name, s]));
  const hits = corpus(byName);
  const adapter = {
    id: 'memory',
    upsert: vi.fn(async () => undefined),
    delete: vi.fn(async () => undefined),
    search: vi.fn(async (_q: string, opts: { source: KnowledgeSource; topK: number }) =>
      [...(hits[opts.source.name] ?? [])].sort((a, b) => b.score - a.score).slice(0, opts.topK)),
  } as unknown as IKnowledgeAdapter;
  const svc = new KnowledgeService({ dataEngine: tableEngine(table), logger: { debug: () => undefined, warn: () => undefined } });
  svc.registerAdapter('memory', adapter);
  for (const s of sources) svc.registerSource(s);
  return svc;
}

/** Six clauses under two policies, and one clause with no policy. */
const CLAUSES = (): Row[] => [
  { id: 'c1', body: 'leave one', policy: 'P_leave', clause_hash: 'h1' },
  { id: 'c2', body: 'leave two', policy: 'P_leave', clause_hash: 'h2' },
  { id: 'c3', body: 'leave three', policy: 'P_leave', clause_hash: 'h1' },
  { id: 'c4', body: 'travel one', policy: 'P_travel', clause_hash: 'h3' },
  { id: 'c5', body: 'travel two', policy: 'P_travel', clause_hash: 'h2' },
  { id: 'c6', body: 'travel three', policy: 'P_travel', clause_hash: 'h3' },
  { id: 'c7', body: 'orphan', policy: null, clause_hash: 'h4' },
];

/** One passage per clause, scores descending c1 … c7 except where a test says otherwise. */
const SCORES: Record<string, number> = { c1: 0.6, c2: 0.9, c3: 0.5, c4: 0.4, c5: 0.8, c6: 0.3, c7: 0.7 };
const corpusOf = (table: Row[]) => (byName: Record<string, KnowledgeSource>) =>
  Object.fromEntries(Object.values(byName).map((s) => [s.name, table.map((r) => indexHit(s, r, 0, SCORES[r.id]!))]));

describe("documentBy — a record-level search with no groupBy answers one hit per parent", () => {
  it("6 records under 2 parents plus 1 with no parent, granularity 'record', topK 10: 3 hits, each parent's best and the orphan", async () => {
    const table = CLAUSES();
    const svc = searchSetup(table, [clauseSource('clauses', { documentBy: 'policy' })], corpusOf(table));
    const out = await svc.search('q', { granularity: 'record', topK: 10, executionContext: MEMBER });
    expect(out.map((h) => [h.sourceRecordId, h.metadata?.policy ?? null])).toEqual([
      ['c2', 'P_leave'],
      ['c5', 'P_travel'],
      ['c7', null],
    ]);
  });

  it('a record whose parent is empty, or holds no value at all, is its own hit, never dropped', async () => {
    const table: Row[] = [
      { id: 'a1', body: 'a one', policy: 'P1', clause_hash: 'h' },
      { id: 'a2', body: 'a two', policy: 'P1', clause_hash: 'h' },
      { id: 'e1', body: 'empty', policy: '', clause_hash: 'h' },
      { id: 'e2', body: 'absent', clause_hash: 'h' },
    ];
    const scores: Record<string, number> = { a1: 0.9, a2: 0.8, e1: 0.7, e2: 0.6 };
    const svc = searchSetup(table, [clauseSource('clauses', { documentBy: 'policy' })], (byName) => ({
      clauses: table.map((r) => indexHit(byName.clauses!, r, 0, scores[r.id]!)),
    }));
    const out = await svc.search('q', { granularity: 'record', topK: 10, executionContext: MEMBER });
    expect(out.map((h) => h.sourceRecordId)).toEqual(['a1', 'e1', 'e2']);
  });

  it('two sources never share a group, however equal their parent ids', async () => {
    const table = CLAUSES().slice(0, 3);
    const svc = searchSetup(
      table,
      [clauseSource('s1', { documentBy: 'policy' }), clauseSource('s2', { documentBy: 'policy' })],
      corpusOf(table),
    );
    const out = await svc.search('q', { granularity: 'record', topK: 10, executionContext: MEMBER });
    expect(out.map((h) => [h.sourceId, h.metadata?.policy])).toEqual([
      ['s1', 'P_leave'],
      ['s2', 'P_leave'],
    ]);
  });

  it("an explicit groupBy is answered as before: the same hits whether or not the source declares documentBy", async () => {
    const table = CLAUSES();
    const opts = { groupBy: 'clause_hash', topK: 10, executionContext: MEMBER };
    const declared = await searchSetup(table, [clauseSource('clauses', { documentBy: 'policy' })], corpusOf(table)).search('q', opts);
    const plain = await searchSetup(table, [clauseSource('clauses')], corpusOf(table)).search('q', opts);
    expect(declared).toEqual(plain);
    expect(declared.map((h) => [h.sourceRecordId, h.metadata?.clause_hash])).toEqual([
      ['c2', 'h2'],
      ['c7', 'h4'],
      ['c1', 'h1'],
      ['c4', 'h3'],
    ]);
  });

  it('a source without documentBy is answered as before: one hit per record', async () => {
    const table = CLAUSES();
    const out = await searchSetup(table, [clauseSource('clauses')], corpusOf(table))
      .search('q', { granularity: 'record', topK: 10, executionContext: MEMBER });
    expect(out.map((h) => h.sourceRecordId)).toEqual(['c2', 'c5', 'c7', 'c1', 'c3', 'c4', 'c6']);
  });

  it("chunk granularity is answered as before: documentBy groups nothing", async () => {
    const table = CLAUSES();
    const out = await searchSetup(table, [clauseSource('clauses', { documentBy: 'policy' })], corpusOf(table))
      .search('q', { topK: 10, executionContext: MEMBER });
    expect(out).toHaveLength(7);
  });

  it("search_knowledge: each hit carries its parent as groupValue; the orphan carries none; chunk hits carry none", async () => {
    const table = CLAUSES();
    const svc = searchSetup(table, [clauseSource('clauses', { documentBy: 'policy' })], corpusOf(table));
    const byRecord = await svc.knowledgeTools().searchKnowledge({ query: 'q', granularity: 'record', topK: 10 }, MEMBER);
    expect(byRecord.hits.map((h) => [h.record?.id, h.groupValue])).toEqual([
      ['c2', 'P_leave'],
      ['c5', 'P_travel'],
      ['c7', undefined],
    ]);
    expect(byRecord.hits[2]).not.toHaveProperty('groupValue');
    const byChunk = await svc.knowledgeTools().searchKnowledge({ query: 'q', topK: 10 }, MEMBER);
    for (const hit of byChunk.hits) expect(hit).not.toHaveProperty('groupValue');
  });

  it('search_knowledge over any service: a documentBy its source does not list in metadataFields serves no groupValue', async () => {
    const stored: KnowledgeHit = {
      chunkId: 'policy_clause:c1#0', sourceId: 'clauses', documentId: 'policy_clause:c1', sourceRecordId: 'c1', snippet: 's', score: 0.9,
      metadata: { policy: 'P_leave', hidden_parent: 'H_1' },
    };
    const toolsOver = (source: KnowledgeSource) => createKnowledgeTools({
      listSources: () => [source],
      search: async () => [stored],
    } as unknown as IKnowledgeService);
    // A stub service that never parsed its source: `hidden_parent` is not listed.
    const unlisted = await toolsOver(clauseSource('clauses', { metadataFields: ['policy'], documentBy: 'hidden_parent' }))
      .searchKnowledge({ query: 'q', granularity: 'record' }, MEMBER);
    expect(unlisted.hits).toHaveLength(1);
    expect(unlisted.hits[0]).not.toHaveProperty('groupValue');
    expect(JSON.stringify(unlisted)).not.toContain('H_1');
    // Positive control: the same hit under a listed documentBy carries its parent.
    const listed = await toolsOver(clauseSource('clauses', { metadataFields: ['policy'], documentBy: 'policy' }))
      .searchKnowledge({ query: 'q', granularity: 'record' }, MEMBER);
    expect(listed.hits[0]?.groupValue).toBe('P_leave');
  });
});

describe('documentBy — no index change: neither hash reads it', () => {
  it('the fingerprint and the recipe hash are the same with and without documentBy', () => {
    const plain = clauseSource('clauses');
    const declared = clauseSource('clauses', { documentBy: 'policy' });
    const embedding = { model: 'text-embedding-3-small', dimensions: 1536 };
    const split = { strategy: 'whole' as const, maxChars: 800, minChars: 200 };
    expect(computeIndexFingerprint({ source: declared, embedding, split }))
      .toBe(computeIndexFingerprint({ source: plain, embedding, split }));
    const schema = { name: 'policy_clause', fields: { body: { type: 'textarea' }, policy: { type: 'lookup', reference: 'policy' } } };
    expect(computeRecipeHash({ source: declared, schema })).toBe(computeRecipeHash({ source: plain, schema }));
    // CONTROL: the recipe hash does read metadataFields, so it can tell two sources apart.
    expect(computeRecipeHash({ source: clauseSource('clauses', { metadataFields: ['policy'] }), schema }))
      .not.toBe(computeRecipeHash({ source: plain, schema }));
  });
});

describe('documentBy — the save refuses a document unit that is not a single-valued parent link', () => {
  const POLICY_CLAUSE = {
    name: 'policy_clause',
    fields: {
      body: { type: 'textarea' },
      title: { type: 'text' },
      policy: { type: 'lookup', reference: 'policy' },
      chapter: { type: 'master_detail', reference: 'chapter' },
      owner: { type: 'user' },
      audit_policy: { type: 'lookup', reference: 'policy', internal: true },
      cited_policies: { type: 'lookup', reference: 'policy', multiple: true },
    },
  };

  function saveSetup() {
    const engine = {
      find: vi.fn(async () => []),
      getSchema: (name: string) => (name === POLICY_CLAUSE.name ? POLICY_CLAUSE : undefined),
      registry: { isObjectPackageDisabled: () => false },
    } as unknown as IDataEngine;
    const svc = new KnowledgeService({ dataEngine: engine, logger: { warn: () => undefined, error: () => undefined } });
    svc.registerAdapter('memory', { id: 'memory', upsert: async () => undefined, delete: async () => undefined, search: async () => [] });
    return svc;
  }

  const item = (documentBy: string, metadataFields: string[] = [documentBy]) => ({
    name: 'clauses',
    label: 'Clauses',
    adapter: 'memory',
    source: { kind: 'object', object: 'policy_clause', content: ['body'], metadataFields, documentBy },
  });

  type Refusal = { admitted: false; status: number; code: string; message: string; field?: string };

  it.each([
    ['a text field', 'title', /a `text` field/],
    ['a user field', 'owner', /a `user` field .*a user field names a person/],
    ['an internal lookup', 'audit_policy', /credential or internal field/],
    ['a multiple lookup', 'cited_policies', /declared `multiple: true`/],
  ])('refuses %s, 400 VALIDATION_ERROR, naming the field and the fix', async (_what, field, why) => {
    const verdict = (await saveSetup().admitAuthoredSource(item(field), MEMBER)) as Refusal;
    expect(verdict).toMatchObject({ admitted: false, status: 400, code: 'VALIDATION_ERROR', field });
    expect(verdict.message).toContain(`\`source.documentBy\` names '${field}'`);
    expect(verdict.message).toMatch(why);
    expect(verdict.message).toContain("Name the lookup or master_detail field of 'policy_clause'");
    expect(verdict.message).toContain('remove `documentBy`');
  });

  it('admits a single-valued lookup and a master_detail field', async () => {
    const svc = saveSetup();
    expect(await svc.admitAuthoredSource(item('policy'), MEMBER)).toEqual({ admitted: true });
    expect(await svc.admitAuthoredSource(item('chapter'), MEMBER)).toEqual({ admitted: true });
  });

  it('a documentBy that metadataFields does not list is left to the parse, which names that fix', async () => {
    expect(await saveSetup().admitAuthoredSource(item('title', ['policy']), MEMBER)).toEqual({ admitted: true });
  });

  it('a documentBy naming no field is the "does not exist" arm, as before', async () => {
    const verdict = (await saveSetup().admitAuthoredSource(item('poilcy'), MEMBER)) as Refusal;
    expect(verdict).toMatchObject({ admitted: false, status: 400, code: 'VALIDATION_ERROR', field: 'poilcy' });
    expect(verdict.message).toContain('knowledge-source-field-unknown');
  });

  it('the system context is admitted, as every gate admits it', async () => {
    expect(await saveSetup().admitAuthoredSource(item('title'), { positions: [], permissions: [], isSystem: true })).toEqual({ admitted: true });
  });
});
