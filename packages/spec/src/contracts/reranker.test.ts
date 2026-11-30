// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// `IReranker` / `RERANKER_SERVICE`: the reranker contract the knowledge
// service resolves per search. The card asks for a type-level pin of the
// ruled shape: `IReranker { id; rerank(query, documents, opts?: { signal }) }`
// returning an array of `{ index, score }`, and the `'reranker'` service token,
// both reachable from the `contracts` barrel.
//
// Optionality is pinned with `{} extends Pick<…>` aliases, not `expectTypeOf`:
// `toEqualTypeOf` cannot tell an optional member from a REQUIRED one typed
// `T | undefined`. The aliases are exported so TS6196 does not flag them as
// unused; `check:test-typecheck` compiles this file.

import { describe, it, expect } from 'vitest';
import { RERANKER_SERVICE, type IReranker } from './reranker';
import {
  RERANKER_SERVICE as RERANKER_SERVICE_FROM_BARREL,
  type IReranker as IRerankerFromBarrel,
} from './index';

type Eq<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type Assert<T extends true> = T;

type Rerank = IReranker['rerank'];
type RerankOpts = NonNullable<Parameters<Rerank>[2]>;

/** Exactly two members: `id` and `rerank` (no `model`, no preset list). */
export type MembersAreIdAndRerank = Assert<Eq<keyof IReranker, 'id' | 'rerank'>>;

/** `id` is a readonly string, as `IEmbedder.id`. */
export type IdIsAString = Assert<Eq<IReranker['id'], string>>;
export type IdIsReadonly = Assert<Eq<Readonly<Pick<IReranker, 'id'>>, Pick<IReranker, 'id'>>>;

/** `rerank(query, documents, opts?)`: a string query, string documents. */
export type RerankTakesQueryDocumentsOpts = Assert<
  Eq<Parameters<Rerank>, [query: string, documents: string[], opts?: { signal?: AbortSignal }]>
>;

/** The options bag carries only the caller's `AbortSignal`. */
export type OptsCarryOnlyASignal = Assert<Eq<RerankOpts, { signal?: AbortSignal }>>;

/** `opts` itself is optional: `rerank(query, documents)` is a valid call. */
export type OptsAreOptional = Assert<[string, string[]] extends Parameters<Rerank> ? true : false>;

/** The answer: an array of `{ index, score }`, asynchronously. */
export type RerankAnswersIndexAndScore = Assert<
  Eq<ReturnType<Rerank>, Promise<Array<{ index: number; score: number }>>>
>;

/** The barrel (`@objectstack/spec/contracts`) exports this contract, not a look-alike. */
export type BarrelExportsTheContract = Assert<Eq<IRerankerFromBarrel, IReranker>>;

/** The service token is the literal `'reranker'`. */
export type TokenIsTheLiteral = Assert<Eq<typeof RERANKER_SERVICE, 'reranker'>>;

describe('IReranker contract', () => {
  it('registers under the `reranker` service token, exported from the contracts barrel', () => {
    expect(RERANKER_SERVICE).toBe('reranker');
    expect(RERANKER_SERVICE_FROM_BARREL).toBe(RERANKER_SERVICE);
  });

  it('is satisfied by an implementation that answers index + score per document', async () => {
    const reranker: IReranker = {
      id: 'fixture',
      async rerank(_query, documents) {
        return documents.map((_, index) => ({ index, score: 1 / (index + 1) }));
      },
    };
    await expect(reranker.rerank('q', ['a', 'b'])).resolves.toEqual([
      { index: 0, score: 1 },
      { index: 1, score: 0.5 },
    ]);
  });
});
