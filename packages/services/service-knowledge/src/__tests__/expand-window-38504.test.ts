// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `source.expand.window` — a hit brings its neighbouring passages (ADR-0161,
 * the dated note of 2026-11-29 under K1).
 *
 * - **The reader** (`KnowledgeService.searchWithRefusals`, then the
 *   `search_knowledge` tool): each answered hit of a declaring source brings
 *   the passages within `window` on each side of its own, cut again from its
 *   record, in document order, as `neighbours` `{ offset, snippet,
 *   headingPath? }` on the report beside the hit; the hit an adapter answers
 *   gains no key. A source that declares nothing answers exactly as before,
 *   and its records are not read.
 * - **Not hits**: not counted in `topK`, not ordered, no passage answered
 *   twice in one answer; under record granularity, the neighbours of the
 *   passage that stands for the record.
 * - **No neighbours, nothing saying why**: an adapter without
 *   `capabilities.chunks` (logged once, naming it), no `docHash` or record id,
 *   a hash behind the record (the document repaired), no passage with the
 *   hit's `chunkId` or a `snippet` mismatch (a whole batch logged once, naming
 *   the adapter), a failed read.
 * - **The refill bound and the no-count rule**: the adapter is asked exactly
 *   what it was asked without the key, and the answer carries no count.
 */

import { describe, expect, it, vi } from 'vitest';
import type { IDataEngine, IKnowledgeAdapter } from '@objectstack/spec/contracts';
import type { KnowledgeChunk, KnowledgeHit, KnowledgeSource, KnowledgeSplit, ObjectKnowledgeSource } from '@objectstack/spec/ai';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { KnowledgeService, recordToDocument } from '../knowledge-service.js';
import { computeIndexFingerprint, computeRecipeHash } from '../knowledge-index-fingerprint.js';
import { createKnowledgeTools } from '../knowledge-tools.js';
import { neighboursAround, passageOfHit } from '../knowledge-expand.js';
import { resolveSplit, splitDocument } from '../split/index.js';

const ADA: ExecutionContext = { userId: 'u_ada', tenantId: 'org_1', positions: ['member'], permissions: [], isSystem: false };
const SYSTEM: ExecutionContext = { positions: [], permissions: [], isSystem: true };

type Row = Record<string, unknown> & { id: string };

/** Five paragraphs: under the split below, five passages, one per paragraph. */
const BODY = (id: string): string =>
  ['alpha', 'bravo', 'charlie', 'delta', 'echo'].map((word) => `${word} of ${id}.`).join('\n\n');
const POLICIES = (): Row[] => [
  { id: 'p1', body: BODY('p1') },
  { id: 'p2', body: BODY('p2') },
];
const SPLIT: KnowledgeSplit = { strategy: 'recursive', maxChars: 16, minChars: 0 };

function policySource(opts: { window?: number; split?: KnowledgeSplit; name?: string } = {}): KnowledgeSource {
  return {
    name: opts.name ?? 'policies',
    label: 'Policies',
    adapter: 'memory',
    source: {
      kind: 'object',
      object: 'policy',
      content: ['body'],
      split: opts.split ?? SPLIT,
      ...(opts.window === undefined ? {} : { expand: { window: opts.window } }),
    } as ObjectKnowledgeSource,
  };
}

/** The passages the service cuts a row into under `source`'s split (no settings, no embedder limit). */
function cutOf(source: KnowledgeSource, row: Row): KnowledgeChunk[] {
  const doc = recordToDocument(source, source.source as ObjectKnowledgeSource, row);
  const out = splitDocument(doc, resolveSplit({ split: (source.source as ObjectKnowledgeSource).split }));
  if (!out.ok) throw new Error('the fixture does not cut');
  return out.chunks;
}

/** The hit a store answers for passage `n` of `row`, as it was indexed. */
function indexHit(source: KnowledgeSource, row: Row, n: number, score: number): KnowledgeHit {
  const doc = recordToDocument(source, source.source as ObjectKnowledgeSource, row);
  const chunk = cutOf(source, row)[n]!;
  return {
    chunkId: chunk.id,
    documentId: doc.id,
    sourceId: source.name,
    sourceRecordId: row.id,
    score,
    snippet: chunk.content,
    metadata: doc.metadata,
    docHash: doc.docHash,
    ...(chunk.headingPath ? { headingPath: chunk.headingPath } : {}),
  };
}

interface SetupOptions {
  /** The hits the store answers, best first; default: passage 2 of p1, then passage 4 of p2. */
  hits?: (source: KnowledgeSource) => KnowledgeHit[];
  /** The store takes the service's passages (default true). */
  chunks?: boolean;
  /** The rows the records read answers (default: the indexed rows). */
  rows?: Row[];
  /** The policy read throws. */
  readFails?: boolean;
}

function setup(source: KnowledgeSource, opts: SetupOptions = {}) {
  const indexed = POLICIES();
  const rows = opts.rows ?? indexed;
  const corpus = opts.hits?.(source) ?? [indexHit(source, indexed[0]!, 2, 0.9), indexHit(source, indexed[1]!, 4, 0.8)];
  const adapter = {
    id: 'memory',
    ...(opts.chunks === false ? {} : { capabilities: { chunks: true } }),
    upsert: vi.fn(async () => undefined),
    delete: vi.fn(async () => undefined),
    search: vi.fn(async (_q: string, o: { topK: number }) => corpus.slice(0, o.topK)),
  } as unknown as IKnowledgeAdapter;
  const matches = (row: Row, where: Record<string, unknown> = {}): boolean =>
    Object.entries(where).every(([k, v]) => {
      if (k === '$and') return (v as Record<string, unknown>[]).every((w) => matches(row, w));
      if (v !== null && typeof v === 'object') return (v as { $in: string[] }).$in.includes(row[k] as string);
      return row[k] === v;
    });
  const reads: Array<{ object: string; context: unknown }> = [];
  const find = vi.fn(async (object: string, q: { where?: Record<string, unknown>; fields?: string[]; context?: unknown }, o?: { context?: unknown }) => {
    reads.push({ object, context: o?.context ?? q.context });
    if (opts.readFails && (o?.context as { isSystem?: boolean } | undefined)?.isSystem === true) throw new Error('store offline');
    const page = (object === 'policy' ? rows : []).filter((r) => matches(r, q.where));
    return page.map((r) => (q.fields ? Object.fromEntries(q.fields.filter((f) => f in r).map((f) => [f, r[f]])) : { ...r }));
  });
  const warn = vi.fn();
  const svc = new KnowledgeService({ dataEngine: { find } as unknown as IDataEngine, logger: { debug: vi.fn(), warn } });
  svc.registerAdapter('memory', adapter);
  svc.registerSource(source);
  const repairs = vi.spyOn(svc as unknown as { repairStale: (...a: unknown[]) => void }, 'repairStale').mockImplementation(() => undefined);
  const tools = createKnowledgeTools(svc);
  return { svc, adapter, warn, reads, repairs, tools };
}

describe('the cut, as pure functions', () => {
  const source = policySource({ window: 1 });
  const chunks = cutOf(source, POLICIES()[0]!);

  it('the fixture cuts one passage per paragraph (control)', () => {
    expect(chunks.map((c) => c.content)).toEqual(['alpha of p1.', 'bravo of p1.', 'charlie of p1.', 'delta of p1.', 'echo of p1.']);
  });

  it('passageOfHit: the passage with the hit\'s chunkId, only when its text is the hit\'s snippet', () => {
    const hit = indexHit(source, POLICIES()[0]!, 2, 1);
    expect(passageOfHit(chunks, hit)).toBe(2);
    expect(passageOfHit(chunks, { ...hit, snippet: 'charlie of p1' })).toBeUndefined();
    expect(passageOfHit(chunks, { ...hit, chunkId: `${hit.documentId}#99` })).toBeUndefined();
  });

  it('neighboursAround: in document order, signed offsets, clipped at the document\'s ends, taken passages left out', () => {
    expect(neighboursAround(chunks, 2, 1, new Set()).map((n) => [n.offset, n.snippet]))
      .toEqual([[-1, 'bravo of p1.'], [1, 'delta of p1.']]);
    expect(neighboursAround(chunks, 0, 2, new Set()).map((n) => n.offset)).toEqual([1, 2]);
    expect(neighboursAround(chunks, 2, 9, new Set([chunks[1]!.id])).map((n) => n.offset)).toEqual([-2, 1, 2]);
  });
});

describe('KnowledgeService.searchWithRefusals — a declared window brings each hit\'s neighbours', () => {
  it('each hit brings the passages on each side of its own, in document order, beside it on the report', async () => {
    const source = policySource({ window: 1 });
    const { svc } = setup(source);
    const report = await svc.searchWithRefusals('q', { topK: 5, executionContext: ADA });
    expect(report.hits.map((h) => h.snippet)).toEqual(['charlie of p1.', 'echo of p2.']);
    expect(report.hits.map((h) => report.expansions?.get(h))).toEqual([
      { neighbours: [{ offset: -1, snippet: 'bravo of p1.' }, { offset: 1, snippet: 'delta of p1.' }] },
      // The last passage of its document: only the one before it.
      { neighbours: [{ offset: -1, snippet: 'delta of p2.' }] },
    ]);
    // A result of the service, never a member of the hit: `KnowledgeHit` gains no key.
    for (const hit of report.hits) expect('neighbours' in hit).toBe(false);
    // `search` keeps its signature and its return: the hits alone.
    expect(await svc.search('q', { topK: 5, executionContext: ADA })).toEqual(report.hits);
  });

  it('the search_knowledge tool carries them on the hit, and gains no argument', async () => {
    const source = policySource({ window: 2 });
    const { tools } = setup(source);
    const out = await tools.searchKnowledge({ query: 'q', topK: 5 }, ADA);
    expect(out.hits[0]!.neighbours).toEqual([
      { offset: -2, snippet: 'alpha of p1.' },
      { offset: -1, snippet: 'bravo of p1.' },
      { offset: 1, snippet: 'delta of p1.' },
      { offset: 2, snippet: 'echo of p1.' },
    ]);
    const params = tools.definitions[0]!.parameters as { properties: Record<string, unknown> };
    expect(Object.keys(params.properties)).toEqual(['query', 'sourceIds', 'topK', 'scope', 'granularity', 'groupBy']);
    await expect(tools.searchKnowledge({ query: 'q', window: 1 }, ADA)).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
  });

  it('a source that declares no window answers byte-for-byte as before, and its records are not read for it', async () => {
    const plain = setup(policySource());
    const report = await plain.svc.searchWithRefusals('q', { topK: 5, executionContext: ADA });
    expect(Object.keys(report)).toEqual(['hits', 'refused']);
    const out = await plain.tools.searchKnowledge({ query: 'q', topK: 5 }, ADA);
    expect(JSON.stringify(out)).not.toContain('neighbours');
    // The only policy reads are the caller's own (the re-check): none in system context.
    expect(plain.reads.filter((r) => r.object === 'policy' && (r.context as { isSystem?: boolean })?.isSystem === true)).toEqual([]);
    // CONTROL: the same search over the declaring source reads the records once, in system context.
    const declared = setup(policySource({ window: 1 }));
    await declared.svc.searchWithRefusals('q', { topK: 5, executionContext: ADA });
    expect(declared.reads.filter((r) => r.object === 'policy' && (r.context as { isSystem?: boolean })?.isSystem === true)).toHaveLength(1);
  });

  it('neighbours are not hits: topK counts hits alone, and no passage is answered twice', async () => {
    const source = policySource({ window: 1 });
    const p1 = POLICIES()[0]!;
    // Passages 1, 2 and 4 of one document answered, best first: 2, 1, 4.
    const { svc } = setup(source, { hits: (s) => [indexHit(s, p1, 2, 0.9), indexHit(s, p1, 1, 0.8), indexHit(s, p1, 4, 0.7)] });
    const report = await svc.searchWithRefusals('q', { topK: 3, executionContext: ADA });
    expect(report.hits).toHaveLength(3);
    const offsets = report.hits.map((h) => (report.expansions?.get(h)?.neighbours ?? []).map((n) => n.snippet));
    // Passage 2 brings 3 (1 is answered as a hit); passage 1 brings 0 (2 is answered); passage 4 brings
    // nothing: 3 was already brought by an earlier hit, and it is the document's last passage.
    expect(offsets).toEqual([['delta of p1.'], ['alpha of p1.'], []]);
    expect(report.expansions?.has(report.hits[2]!)).toBe(false);
  });

  it('record granularity: the neighbours of the passage that stands for the record', async () => {
    const source = policySource({ window: 1 });
    const [p1, p2] = POLICIES();
    const { svc } = setup(source, { hits: (s) => [indexHit(s, p1!, 3, 0.9), indexHit(s, p1!, 0, 0.85), indexHit(s, p2!, 0, 0.8)] });
    const report = await svc.searchWithRefusals('q', { topK: 5, granularity: 'record', executionContext: ADA });
    expect(report.hits.map((h) => h.snippet)).toEqual(['delta of p1.', 'alpha of p2.']);
    expect(report.hits.map((h) => report.expansions?.get(h)?.neighbours?.map((n) => n.offset))).toEqual([[-1, 1], [1]]);
  });

  it('a markdown passage brings its neighbours with their heading paths', async () => {
    const split: KnowledgeSplit = { strategy: 'markdown', maxChars: 200, minChars: 0 };
    const source = policySource({ window: 1, split });
    const rows: Row[] = [{ id: 'm1', body: '# Leave\n\nAnnual leave.\n\n# Pay\n\nMonthly pay.\n\n# Exit\n\nNotice period.' }];
    const cut = cutOf(source, rows[0]!);
    expect(cut.map((c) => c.headingPath)).toEqual([['Leave'], ['Pay'], ['Exit']]);
    const { svc } = setup(source, { rows, hits: (s) => [indexHit(s, rows[0]!, 1, 1)] });
    const report = await svc.searchWithRefusals('q', { topK: 5, executionContext: ADA });
    expect(report.expansions?.get(report.hits[0]!)).toEqual({
      neighbours: [
        { offset: -1, snippet: cut[0]!.content, headingPath: ['Leave'] },
        { offset: 1, snippet: cut[2]!.content, headingPath: ['Exit'] },
      ],
    });
  });
});

describe('when a hit brings no neighbours, it is answered as today and nothing says why', () => {
  const source = policySource({ window: 1 });
  const p1 = POLICIES()[0]!;
  const answeredAsToday = async (s: ReturnType<typeof setup>, ctx: ExecutionContext = ADA) => {
    const report = await s.svc.searchWithRefusals('q', { topK: 5, executionContext: ctx });
    expect(report.hits.length).toBeGreaterThan(0);
    expect(Object.keys(report)).toEqual(['hits', 'refused']);
    const out = await s.tools.searchKnowledge({ query: 'q', topK: 5 }, ctx);
    expect(JSON.stringify(out)).not.toContain('neighbours');
    return report;
  };

  it('an adapter without capabilities.chunks: logged once, naming the adapter', async () => {
    const s = setup(source, { chunks: false });
    await answeredAsToday(s);
    await answeredAsToday(s);
    const lines = s.warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('capabilities.chunks'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("adapter 'memory'");
  });

  it('a hit with no docHash, or no record id', async () => {
    await answeredAsToday(setup(source, { hits: (s) => [{ ...indexHit(s, p1, 2, 1), docHash: undefined }] }));
    // A hit naming no record does not pass a user's re-check at all: the system context is answered it.
    await answeredAsToday(setup(source, { hits: (s) => [{ ...indexHit(s, p1, 2, 1), sourceRecordId: undefined }] }), SYSTEM);
  });

  it('the record\'s hash is not the hit\'s: the index is behind the record, and the document is repaired', async () => {
    const s = setup(source, { rows: [{ ...p1, body: `${String(p1.body)}\n\nfoxtrot of p1.` }, POLICIES()[1]!] });
    const report = await s.svc.searchWithRefusals('q', { topK: 5, executionContext: ADA });
    // p1 is behind its record: no neighbours, repaired. p2 is fresh: it still brings its own.
    expect(report.expansions?.has(report.hits[0]!)).toBe(false);
    expect(report.expansions?.get(report.hits[1]!)?.neighbours).toHaveLength(1);
    expect(s.repairs).toHaveBeenCalledTimes(1);
    expect(s.repairs.mock.calls[0]![2]).toBe('p1');
  });

  it('a repaired record whose hash matches again is forgotten, so it is repaired again when it next falls behind', async () => {
    const behind = { ...p1, body: `${String(p1.body)}\n\nfoxtrot of p1.` };
    const rows: Row[] = [behind, POLICIES()[1]!];
    const s = setup(source, { rows });
    s.repairs.mockRestore();
    const syncs = vi
      .spyOn(s.svc as unknown as { syncRecord: (...a: unknown[]) => Promise<void> }, 'syncRecord')
      .mockImplementation(async () => undefined);
    const repairs = (s.svc as unknown as { freshnessRepairs: Set<string> }).freshnessRepairs;
    const search = () => s.svc.searchWithRefusals('q', { topK: 5, executionContext: ADA });
    const p1Syncs = () => syncs.mock.calls.filter((c) => c[2] === 'p1').length;

    await search(); // stale: repaired
    expect(p1Syncs()).toBe(1);
    expect(repairs.has('policies:p1')).toBe(true);
    await search(); // still stale, the repair in flight: not started twice
    expect(p1Syncs()).toBe(1);
    rows[0] = p1; // the repair landed: the record is the document the index holds
    const report = await search();
    expect(report.expansions?.get(report.hits[0]!)?.neighbours).toHaveLength(2);
    expect(repairs.has('policies:p1')).toBe(false);
    rows[0] = behind; // stale again: repaired again
    await search();
    expect(p1Syncs()).toBe(2);
    expect(repairs.has('policies:p1')).toBe(true);
  });

  it('no passage with the hit\'s chunkId, or a snippet that is not the passage: a whole batch logged once, naming the adapter', async () => {
    const s = setup(source, {
      hits: (src) => [
        { ...indexHit(src, p1, 2, 0.9), snippet: 'charlie' },
        { ...indexHit(src, POLICIES()[1]!, 1, 0.8), chunkId: 'policies:p2#99' },
      ],
    });
    await answeredAsToday(s);
    await answeredAsToday(s);
    const lines = s.warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('cut again for expand.window'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("adapter 'memory'");
    expect(s.repairs).not.toHaveBeenCalled();
  });

  it('CONTROL for the batch line: one hit that does match keeps the line silent and brings its own', async () => {
    const s = setup(source, {
      hits: (src) => [{ ...indexHit(src, p1, 2, 0.9), snippet: 'charlie' }, indexHit(src, POLICIES()[1]!, 1, 0.8)],
    });
    const report = await s.svc.searchWithRefusals('q', { topK: 5, executionContext: ADA });
    expect(report.expansions?.has(report.hits[0]!)).toBe(false);
    expect(report.expansions?.get(report.hits[1]!)?.neighbours?.map((n) => n.offset)).toEqual([-1, 1]);
    expect(s.warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('cut again for expand.window'))).toEqual([]);
  });

  it('the read fails: the hits are answered without neighbours, and the operator is told at warn', async () => {
    const s = setup(source, { readFails: true });
    await answeredAsToday(s);
    expect(s.warn.mock.calls.map((c) => String(c[0])).some((l) => l.includes("could not be read to bring the neighbouring passages"))).toBe(true);
  });
});

describe('the refill bound and the no-count rule (K9 rule 6, K10 rule 4)', () => {
  it('the store is asked exactly what it is asked without the key: no extra call, no larger round', async () => {
    const asked = async (source: KnowledgeSource) => {
      const s = setup(source);
      await s.svc.searchWithRefusals('q', { topK: 2, executionContext: ADA });
      return (s.adapter.search as unknown as { mock: { calls: Array<[string, { topK: number }]> } }).mock.calls.map((c) => c[1].topK);
    };
    const declared = await asked(policySource({ window: 9 }));
    expect(declared).toEqual(await asked(policySource()));
    // Within the refill cap the note keeps: at most topK × 20 passages per source.
    expect(declared.every((k) => k <= 2 * 20)).toBe(true);
  });

  it('the answer carries no count: a hit\'s neighbours are offset, snippet and headingPath, and the answer keeps its keys', async () => {
    const s = setup(policySource({ window: 1 }));
    const out = await s.tools.searchKnowledge({ query: 'q', topK: 5 }, ADA);
    expect(Object.keys(out).sort()).toEqual(['hits', 'sources']);
    for (const hit of out.hits) {
      for (const n of hit.neighbours ?? []) expect(Object.keys(n).every((k) => ['offset', 'snippet', 'headingPath'].includes(k))).toBe(true);
    }
  });
});

describe('expand changes no index: neither the fingerprint nor the recipe hash reads it', () => {
  it('the same hashes with and without the key', () => {
    const plain = policySource();
    const declared = policySource({ window: 3 });
    const embedding = { model: 'text-embedding-3-small', dimensions: 1536 };
    const split = resolveSplit({ split: SPLIT });
    expect(computeIndexFingerprint({ source: declared, embedding, split })).toBe(computeIndexFingerprint({ source: plain, embedding, split }));
    const schema = { name: 'policy', fields: { body: { type: 'textarea' } } };
    expect(computeRecipeHash({ source: declared, schema })).toBe(computeRecipeHash({ source: plain, schema }));
  });
});
