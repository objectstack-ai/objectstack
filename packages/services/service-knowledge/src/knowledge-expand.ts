// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0161, the dated note of 2026-11-29 under K1] `source.expand.window`:
 * a hit brings the passages beside its own, in the same document.
 *
 * Neighbouring passages are cut again from the hit's record; no adapter member
 * is added. A passage carries no position in its document's text, and its
 * text is not a slice of that text, so a neighbour is a passage, not a range.
 * The splitter is pure and the fingerprint covers the split it applied, so a
 * document whose hash is the hit's `docHash`, cut under the split the search
 * was served under ({@link SearchTarget.split}), cuts again into the passages
 * the index holds, index for index. So, for the hits about to be answered
 * (at most `topK`), one system-context read per source of those records,
 * projected to the fields assembly reads, then a split in memory:
 *
 * - the record's document hash equals the hit's `docHash`;
 * - the cut holds a passage whose `id` is the hit's `chunkId`, and whose
 *   `content` is the hit's `snippet`, character for character (the
 *   fingerprint is optional, and `docHash` does not cover the split, so an
 *   adapter that does not hold a search to the fingerprint may answer passages
 *   cut under an earlier split: the text decides, not the adapter's report);
 * - its neighbours are the passages at `index - window … index + window`,
 *   counted across headings, in document order, each `{ offset, snippet,
 *   headingPath? }`.
 *
 * When a hit brings no neighbours, it is answered as it is today and nothing
 * in the answer says why: its adapter does not declare `capabilities.chunks`
 * (said once in the log, naming the adapter); it carries no `docHash` or no
 * record id; the record's hash is not the hit's (the index is behind the
 * record: the document is repaired as the freshness check repairs one) or the
 * record no longer belongs to the source; the cut holds no passage with the
 * hit's `chunkId`, or its `content` is not the hit's `snippet` (when that is
 * so for every hit of an adapter in one search, said once in the log, naming
 * the adapter); the read fails.
 *
 * Neighbours are not hits: not counted in `topK`, not ordered, and no passage
 * is answered twice in one answer: a neighbour that is itself answered as a
 * hit, or that an earlier hit already brought, is left out. They are attached
 * only to hits that passed the caller's re-check in this search, and are cut
 * from fields source admission already requires that caller to be able to
 * query. They ride beside the hits on the search's report
 * (`KnowledgeSearchReport.expansions`); the hit an adapter answers gains no
 * key. No adapter is called and nothing is embedded.
 */

import type { IKnowledgeAdapter } from '@objectstack/spec/contracts';
import type { KnowledgeChunk, KnowledgeHit } from '@objectstack/spec/ai';
import type { TenancyPosture } from '@objectstack/spec/security';
import {
  type SearchTarget,
  describeValue,
  documentIdFor,
  errorText,
  freshnessFields,
  isRecordId,
  recordToDocument,
  systemContext,
} from './knowledge-service-top-level.js';
import type { KnowledgeSearchHost } from './knowledge-service-search.js';
import { splitDocument } from './split/index.js';

/**
 * One passage a hit brings with it: `offset` is its signed distance, in
 * passages, from the hit's passage in the same document; `snippet` is the
 * passage's text, cut again from the record as it reads now; `headingPath`
 * the headings it sits under, outermost first, where it has any.
 */
export interface KnowledgeNeighbour {
  offset: number;
  snippet: string;
  headingPath?: string[];
}

/**
 * What a hit brings with it: a result of the service, never a member of the
 * hit an adapter answers (`KnowledgeHit` gains no key). `neighbours` is in
 * document order, and present only when the hit brings at least one.
 */
export interface KnowledgeHitExpansion {
  neighbours?: KnowledgeNeighbour[];
}

/** Adapters already named in the log for answering a `window` source without `capabilities.chunks`. */
const NO_CHUNKS_REPORTED = new WeakSet<IKnowledgeAdapter>();
/** Adapters already named in the log for a search where every compared hit's passage was not cut again. */
const RECUT_MISMATCH_REPORTED = new WeakSet<IKnowledgeAdapter>();

/**
 * Where `hit`'s passage stands in `chunks` (the record cut again), or
 * `undefined` when no passage has the hit's `chunkId` or that passage's
 * `content` is not the hit's `snippet`.
 */
export function passageOfHit(chunks: readonly KnowledgeChunk[], hit: KnowledgeHit): number | undefined {
  const at = chunks.findIndex((chunk) => chunk.id === hit.chunkId);
  if (at === -1 || chunks[at]!.content !== hit.snippet) return undefined;
  return at;
}

/**
 * The passages within `window` on each side of `chunks[at]`, in document
 * order, leaving out every passage whose id `taken` holds (answered as a hit,
 * or brought by an earlier hit). Pure.
 */
export function neighboursAround(
  chunks: readonly KnowledgeChunk[],
  at: number,
  window: number,
  taken: ReadonlySet<string>,
): Array<KnowledgeNeighbour & { id: string }> {
  const out: Array<KnowledgeNeighbour & { id: string }> = [];
  const from = Math.max(0, at - window);
  const to = Math.min(chunks.length - 1, at + window);
  for (let i = from; i <= to; i++) {
    if (i === at) continue;
    const chunk = chunks[i]!;
    if (taken.has(chunk.id)) continue;
    const headingPath = Array.isArray(chunk.headingPath) && chunk.headingPath.length > 0 ? [...chunk.headingPath] : undefined;
    out.push({ id: chunk.id, offset: i - at, snippet: chunk.content, ...(headingPath ? { headingPath } : {}) });
  }
  return out;
}

/**
 * The neighbours of the answered `hits` whose sources declare
 * `expand.window`, keyed by hit; `undefined` when no hit brings any, so the
 * report of a search whose sources declare nothing is what it was. `targets`
 * are the search's planned sources (their adapter and split), by index key.
 * Never throws into the search: a failure leaves hits without neighbours.
 */
export async function expandAnswer(
  this: Pick<
    KnowledgeSearchHost,
    'faceOfKey' | 'freshnessRepairs' | 'handed' | 'options' | 'readTenancyPosture' | 'repairStale' | 'schemaFor'
  >,
  hits: readonly KnowledgeHit[],
  targets: readonly SearchTarget[],
): Promise<Map<KnowledgeHit, KnowledgeHitExpansion> | undefined> {
  const logger = this.options.logger;
  const targetOf = new Map(targets.map((target) => [target.source.name, target] as const));
  // The hits of declaring sources, by source, in answer order; each with what it needs to be cut again.
  const bySource = new Map<
    string,
    { target: SearchTarget; adapter: IKnowledgeAdapter; adapterId: string; window: number; hits: KnowledgeHit[] }
  >();
  for (const hit of hits) {
    const window = this.handed(hit.sourceId)?.source.expand?.window;
    if (window === undefined) continue;
    const target = targetOf.get(hit.sourceId);
    if (target === undefined || !('adapter' in target.binding)) continue;
    const adapter = target.binding.adapter;
    if (target.split === undefined) {
      if (!NO_CHUNKS_REPORTED.has(adapter)) {
        NO_CHUNKS_REPORTED.add(adapter);
        logger?.warn?.(
          `[knowledge] source '${this.faceOfKey(hit.sourceId)}' declares expand.window, and its adapter ` +
            `'${target.binding.adapterId}' does not declare capabilities.chunks: it cuts its own passages, so the ` +
            'service cannot cut a record again into them and its hits bring no neighbouring passages.',
        );
      }
      continue;
    }
    if (!isRecordId(hit.sourceRecordId) || typeof hit.docHash !== 'string' || hit.docHash === '') continue;
    const entry = bySource.get(hit.sourceId);
    if (entry) entry.hits.push(hit);
    else bySource.set(hit.sourceId, { target, adapter, adapterId: target.binding.adapterId, window, hits: [hit] });
  }
  if (bySource.size === 0) return undefined;
  const engine = this.options.dataEngine;
  if (!engine) return undefined;

  let posture: TenancyPosture | undefined;
  try {
    posture = await this.readTenancyPosture();
  } catch (err) {
    logger?.warn?.(
      `[knowledge] the tenancy posture could not be read (${errorText(err)}); no hit of this search brings its ` +
        'neighbouring passages (expand.window).',
    );
    return undefined;
  }

  // Each answered hit's passage stands for itself: never brought as a neighbour.
  const taken = new Set(hits.map((hit) => hit.chunkId));
  // Per source, each answered hit's passage index in the cut, or undefined when it brings none.
  const cuts = new Map<KnowledgeHit, { chunks: KnowledgeChunk[]; at: number; window: number }>();
  // Per adapter, how many hits were cut again and how many of those did not hold the hit's passage.
  const compared = new Map<IKnowledgeAdapter, { cut: number; missed: number; adapterId: string }>();
  for (const [sourceId, { target, adapter, adapterId, window, hits: sourceHits }] of bySource) {
    const source = target.source;
    const objSource = source.source;
    const schema = this.schemaFor(objSource.object);
    const ids = [...new Set(sourceHits.map((hit) => String(hit.sourceRecordId)))];
    const byId = { id: { $in: ids } };
    let rows: unknown;
    try {
      const fields = freshnessFields(objSource, schema, posture);
      rows = await engine.find(
        objSource.object,
        {
          where: objSource.where !== undefined ? { $and: [objSource.where, byId] } : byId,
          ...(fields === undefined ? {} : { fields }),
        },
        { context: systemContext() },
      );
      if (!Array.isArray(rows)) throw new Error(`the read answered ${describeValue(rows)} instead of a list of rows`);
    } catch (err) {
      logger?.warn?.(
        `[knowledge] the records of source '${this.faceOfKey(sourceId)}' could not be read to bring the neighbouring ` +
          `passages of its hits (${errorText(err)}); its hits are answered without them.`,
      );
      continue;
    }
    const byRow = new Map<string, Record<string, unknown>>();
    for (const row of rows as Array<Record<string, unknown> | null | undefined>) {
      if (row && isRecordId(row.id)) byRow.set(String(row.id), row);
    }
    const tally = compared.get(adapter) ?? { cut: 0, missed: 0, adapterId };
    compared.set(adapter, tally);
    for (const hit of sourceHits) {
      const recordId = String(hit.sourceRecordId);
      const row = byRow.get(recordId);
      let doc: { id: string; content: string; docHash?: string } | undefined;
      if (row !== undefined) {
        try {
          doc = recordToDocument(source, objSource, row, schema, posture);
        } catch {
          doc = undefined;
        }
      }
      if (row === undefined || (doc !== undefined && doc.docHash !== hit.docHash)) {
        // The index is behind the record: repaired as the freshness check repairs a document.
        this.repairStale(source, objSource, recordId);
        continue;
      }
      // The record is the document the index holds: a repair earlier searches started has landed, so the next
      // time it falls behind it is repaired again, as the freshness check and the hit re-check forget it.
      if (doc !== undefined) this.freshnessRepairs.delete(documentIdFor(source.name, recordId));
      if (doc === undefined || doc.id !== hit.documentId) continue;
      const out = splitDocument(doc, target.split!);
      if (!out.ok) continue;
      tally.cut++;
      const at = passageOfHit(out.chunks, hit);
      if (at === undefined) {
        tally.missed++;
        continue;
      }
      cuts.set(hit, { chunks: out.chunks, at, window });
    }
  }
  for (const [adapter, { cut, missed, adapterId }] of compared) {
    if (cut === 0 || missed !== cut || RECUT_MISMATCH_REPORTED.has(adapter)) continue;
    RECUT_MISMATCH_REPORTED.add(adapter);
    logger?.warn?.(
      `[knowledge] adapter '${adapterId}': for every hit of this search whose record was cut again for ` +
        'expand.window, the cut held no passage with the hit\'s chunkId whose text is the hit\'s snippet, so none ' +
        'brought its neighbouring passages. Its passages were cut under another split (a rebuild cuts them again), ' +
        'or it answers a snippet that is not the passage.',
    );
  }

  // In answer order, so a passage goes to the first hit that brings it.
  const expansions = new Map<KnowledgeHit, KnowledgeHitExpansion>();
  for (const hit of hits) {
    const cut = cuts.get(hit);
    if (cut === undefined) continue;
    const around = neighboursAround(cut.chunks, cut.at, cut.window, taken);
    if (around.length === 0) continue;
    for (const neighbour of around) taken.add(neighbour.id);
    expansions.set(hit, { neighbours: around.map(({ id: _id, ...neighbour }) => neighbour) });
  }
  return expansions.size > 0 ? expansions : undefined;
}
