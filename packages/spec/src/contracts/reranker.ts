// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `IReranker` — protocol-level contract for providers that score a set of
 * passages against a query, so the knowledge service can re-order a search's
 * candidates.
 *
 * Mirrors `IEmbedder` (`./embedder.ts`): a deployment registers one
 * implementation under {@link RERANKER_SERVICE}, and the knowledge service
 * resolves it per search, as knowledge adapters resolve the embedder.
 *
 * Conventions:
 *  - The model always comes from the deployment, never from a knowledge
 *    source.
 *  - One call per search, with at most 50 documents.
 *  - The caller passes an `AbortSignal` (`opts.signal`) for its time limit.
 *  - Each returned entry names one document by its position in the
 *    `documents` input (`index`) and carries the score the reranker gave it.
 */
export interface IReranker {
  /** Stable id for logs and diagnostics. */
  readonly id: string;
  /**
   * Score `documents` against `query`. Each entry's `index` is the
   * document's position in `documents`; `score` is the reranker's score for
   * it.
   */
  rerank(
    query: string,
    documents: string[],
    opts?: { signal?: AbortSignal },
  ): Promise<Array<{ index: number; score: number }>>;
}

/**
 * DI service token for the kernel-registered `IReranker` instance.
 *
 * The knowledge service resolves this service per search, the way knowledge
 * adapters resolve `EMBEDDER_SERVICE` (`./embedder.ts`); the deployment
 * configures the reranker once, and no knowledge source names one.
 */
export const RERANKER_SERVICE = 'reranker' as const;
