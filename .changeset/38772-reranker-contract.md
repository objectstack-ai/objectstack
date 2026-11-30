---
'@objectstack/spec': patch
---

feat(spec): `IReranker` and `RERANKER_SERVICE`, the reranker contract in `@objectstack/spec/contracts`

Clause-②: yes (widening)
Metadata-protocol: none

`@objectstack/spec/contracts` now exports `IReranker`, the contract for a provider that scores passages against a query, and its service token `RERANKER_SERVICE = 'reranker'`, mirroring `IEmbedder` and `EMBEDDER_SERVICE`. `IReranker` has a stable `id` and one method, `rerank(query, documents, opts?: { signal })`, which resolves to an array of `{ index, score }`: `index` is the document's position in `documents`, `score` the reranker's score for it. A higher `score` means the document matches the query better. The caller ranks by `score`; the order of the returned array carries no meaning. The model always comes from the deployment, never from a knowledge source; the knowledge service is to resolve the reranker per search, as knowledge adapters resolve the embedder, and that reader lands with `retrieval.rerank` (#38750, row 2); the caller makes one call per search and sends at most 50 documents; the caller passes an `AbortSignal` for its time limit.

Nothing reads the contract yet, and no runtime behaviour changes.
