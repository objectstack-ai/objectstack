// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `IEmbedder` — protocol-level contract for text → vector providers.
 *
 * Implemented by embedder plugins (`@objectstack/embedder-openai`,
 * `@objectstack/embedder-ollama`, `@objectstack/embedder-transformers-js`,
 * …) and consumed by every knowledge adapter that needs to compute
 * vectors (e.g. `@objectstack/knowledge-turso`,
 * `@objectstack/knowledge-sqlite-vec`).
 *
 * The surface is deliberately minimal so the same protocol covers
 * cloud APIs (OpenAI, 阿里通义, 智谱, 硅基流动, Doubao, …), local
 * Ollama daemons, in-process WASM/ONNX runtimes, and any OpenAI-shape
 * compatible endpoint. Implementations are responsible for batching,
 * retry, and rate-limit handling against their upstream.
 *
 * Conventions:
 *  - Output order MUST match input order exactly.
 *  - Vectors SHOULD be L2-normalised so downstream cosine == dot.
 *  - `dimensions` MUST be stable for the lifetime of the instance —
 *    knowledge adapters size their vector columns from this value.
 *
 * See `content/docs/protocol/knowledge.mdx`.
 */
export interface IEmbedder {
  /** Stable id for logs and diagnostics (e.g. `'openai'`, `'ollama'`). */
  readonly id: string;
  /**
   * Output vector dimensionality. Knowledge adapters use this to size
   * their fixed-width vector columns / index parameters.
   */
  readonly dimensions: number;
  /**
   * The model's identity as the provider names it (e.g.
   * `'text-embedding-3-small'`, `'bge-m3'`). A knowledge adapter reports it
   * (`IKnowledgeAdapter.embedding.model`) to the knowledge service, whose
   * index fingerprint reads it: vectors of two models are never ranked
   * against each other (ADR-0161 K7; K8, item 7). `id` stays a label for
   * logs. Absent: a change of model cannot be seen for the indexes built
   * with this embedder.
   */
  readonly model?: string;
  /**
   * Longest single input the model accepts, in tokens, as measured by the
   * shared `estimateTokens` (`@objectstack/spec/shared`). Absent when the
   * embedder knows no limit. A knowledge adapter reports it to the knowledge
   * service (`IKnowledgeAdapter.embedding.maxInputTokens`), whose splitter
   * keeps every passage within it (ADR-0161 K8, item 6).
   */
  readonly maxInputTokens?: number;
  /**
   * Embed a batch of strings. Output order matches input order.
   * Implementations SHOULD handle empty input by returning `[]`.
   */
  embed(texts: string[]): Promise<number[][]>;
}

/**
 * DI service token for the kernel-registered `IEmbedder` instance.
 *
 * Plugins that need an embedder (e.g. `@objectstack/knowledge-turso`,
 * `@objectstack/knowledge-sqlite-vec`) SHOULD prefer resolving this
 * service over taking the embedder as a constructor option, so
 * operators can configure the embedder once, under
 * `Setup → Apps & AI → AI Model Service`, and have every knowledge
 * adapter pick it up.
 *
 * Registered by `@objectstack/service-ai` when the operator selects a
 * non-`none` embedder provider in settings. If absent, knowledge
 * adapters fall back to their constructor-supplied embedder (or refuse
 * to start).
 */
export const EMBEDDER_SERVICE = 'embedder' as const;
