// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// An adapter whose `search` throws without both an ADR-0112 `code` and `status` (an embedder that
// cannot be reached, a timeout outside the store) is refused for that source,
// never answered as zero hits: the caller reads a `refused` entry naming the
// source, coded SERVICE_UNAVAILABLE (503), under a platform sentence; the
// thrown message reaches the operator's `error` line only.

import { describe, it, expect, vi } from 'vitest';
import { KnowledgeService, SEARCH_FIRST_ROUND_FACTOR } from '../knowledge-service.js';
import type { IKnowledgeAdapter } from '@objectstack/spec/contracts';
import type { KnowledgeHit, KnowledgeSource, ObjectKnowledgeSource } from '@objectstack/spec/ai';

const SYSTEM = { positions: [], permissions: [], isSystem: true };
const INTERNAL = 'embedder down at http://10.0.0.7:11434 (key sk-secret)';

function source(name: string, adapter: string): KnowledgeSource {
  return {
    name,
    label: name,
    adapter,
    source: { kind: 'object', object: 'task', content: ['title'], metadataFields: ['status'] } as ObjectKnowledgeSource,
  };
}

function hit(sourceId: string, record: string, n = 0, score = 0.9): KnowledgeHit {
  return { chunkId: `${sourceId}:${record}#${n}`, documentId: `${sourceId}:${record}`, sourceId, sourceRecordId: record, score, snippet: 'ok' };
}

function adapter(id: string, search: IKnowledgeAdapter['search']): IKnowledgeAdapter {
  return { id, upsert: vi.fn(async () => undefined), delete: vi.fn(async () => undefined), search: vi.fn(search) };
}

function setup(adapters: IKnowledgeAdapter[]) {
  const logger = { debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const svc = new KnowledgeService({ logger: logger as never });
  for (const a of adapters) {
    svc.registerAdapter(a.id, a);
    svc.registerSource(source(a.id, a.id));
  }
  return { svc, logger };
}

describe('knowledge search: an adapter throw without a code is refused for its source, never zero hits', () => {
  it('a plain Error from search: one refused entry naming the source, SERVICE_UNAVAILABLE / 503; other sources still served', async () => {
    const { svc, logger } = setup([
      adapter('failing', async () => { throw new Error(INTERNAL); }),
      adapter('answering', async () => [hit('answering', 'r1')]),
    ]);
    const report = await svc.searchWithRefusals('q', { executionContext: SYSTEM });
    expect(report.hits.map((h) => h.documentId)).toEqual(['answering:r1']);
    expect(report.refused).toHaveLength(1);
    expect(report.refused[0]).toMatchObject({ sourceId: 'failing', code: 'SERVICE_UNAVAILABLE', status: 503 });
    // The caller's sentence names the source; the thrown text stays with the operator.
    expect(report.refused[0].message).toContain("source 'failing'");
    expect(report.refused[0].message).not.toContain('10.0.0.7');
    expect(report.refused[0].message).not.toContain('sk-secret');
    expect(logger.error.mock.calls.some(([line]) => String(line).includes(INTERNAL))).toBe(true);
  });

  it('the only source throws uncoded: the search is refused whole, SERVICE_UNAVAILABLE / 503, not answered empty', async () => {
    const { svc } = setup([adapter('failing', async () => { throw new Error(INTERNAL); })]);
    const thrown = await svc.searchWithRefusals('q', { executionContext: SYSTEM }).then(
      () => undefined,
      (e: unknown) => e as { code?: string; status?: number; message: string; refused?: Array<{ sourceId: string; code: string }> },
    );
    expect(thrown).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    expect(thrown?.refused).toEqual([expect.objectContaining({ sourceId: 'failing', code: 'SERVICE_UNAVAILABLE', status: 503 })]);
    expect(thrown?.message).not.toContain('sk-secret');
  });

  it('every searched source throws uncoded (an embedder outage): refused whole, 503, refused naming each', async () => {
    const { svc } = setup([
      adapter('first', async () => { throw new Error(INTERNAL); }),
      adapter('second', async () => { throw new Error(INTERNAL); }),
    ]);
    const thrown = await svc.searchWithRefusals('q', { executionContext: SYSTEM }).then(
      () => undefined,
      (e: unknown) => e as { code?: string; status?: number; message: string; refused?: Array<{ sourceId: string; code: string }> },
    );
    expect(thrown).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    expect(thrown?.refused?.map((r) => [r.sourceId, r.code])).toEqual([
      ['first', 'SERVICE_UNAVAILABLE'],
      ['second', 'SERVICE_UNAVAILABLE'],
    ]);
    expect(thrown?.message).not.toContain('sk-secret');
  });

  it('an uncoded throw beside a coded refusal, none answering: refused names both, top-level code is the first in source order', async () => {
    const { svc } = setup([
      adapter('failing', async () => { throw new Error(INTERNAL); }),
      adapter('refusing', async () => {
        throw Object.assign(new Error("Knowledge source 'refusing' needs a rebuild."), { code: 'KNOWLEDGE_REBUILD_REQUIRED', status: 409 });
      }),
    ]);
    const thrown = await svc.searchWithRefusals('q', { executionContext: SYSTEM }).then(
      () => undefined,
      (e: unknown) => e as { code?: string; status?: number; message: string; refused?: Array<{ sourceId: string; code: string; status: number }> },
    );
    expect(thrown).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    expect(thrown?.refused?.map((r) => [r.sourceId, r.code, r.status])).toEqual([
      ['failing', 'SERVICE_UNAVAILABLE', 503],
      ['refusing', 'KNOWLEDGE_REBUILD_REQUIRED', 409],
    ]);
  });

  it('a coded refusal is unchanged: its own code, status and message', async () => {
    const { svc } = setup([
      adapter('refusing', async () => {
        throw Object.assign(new Error("Knowledge source 'refusing' needs a rebuild."), { code: 'KNOWLEDGE_REBUILD_REQUIRED', status: 409 });
      }),
      adapter('answering', async () => [hit('answering', 'r1')]),
    ]);
    const report = await svc.searchWithRefusals('q', { executionContext: SYSTEM });
    expect(report.hits.map((h) => h.documentId)).toEqual(['answering:r1']);
    expect(report.refused).toEqual([
      { sourceId: 'refusing', code: 'KNOWLEDGE_REBUILD_REQUIRED', status: 409, message: "Knowledge source 'refusing' needs a rebuild." },
    ]);
  });

  it('a source that matches nothing answers no hits and no refusal', async () => {
    const { svc, logger } = setup([adapter('empty', async () => [])]);
    const report = await svc.searchWithRefusals('q', { executionContext: SYSTEM });
    expect(report).toEqual({ hits: [], refused: [] });
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('a source that answers the first round and throws uncoded on the refill: refused once, its first-round hits dropped', async () => {
    const topK = 5;
    let calls = 0;
    const { svc } = setup([
      // Round one fills its ask with passages of one record, so the record-level search refills it.
      adapter('flaky', async () => {
        calls += 1;
        if (calls > 1) throw new Error(INTERNAL);
        return Array.from({ length: topK * SEARCH_FIRST_ROUND_FACTOR }, (_, n) => hit('flaky', 'r0', n, 1 - n / 1000));
      }),
      adapter('answering', async () => [hit('answering', 'r9', 0, 0.5)]),
    ]);
    const report = await svc.searchWithRefusals('q', { granularity: 'record', topK, executionContext: SYSTEM });
    expect(calls).toBe(2);
    expect(report.hits.map((h) => h.sourceId)).toEqual(['answering']);
    expect(report.refused).toEqual([expect.objectContaining({ sourceId: 'flaky', code: 'SERVICE_UNAVAILABLE', status: 503 })]);
  });
});
