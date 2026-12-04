// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { KnowledgeSource } from '@objectstack/spec/ai';

/**
 * The published help articles, searchable by meaning (ADR-0161 K4).
 *
 * Served only where knowledge retrieval is enabled. A deployment with no
 * embedder holds this source unserved: it builds no index, sends nothing
 * anywhere, and lists no `search_knowledge` tool, and the boot says so in one
 * `info` line. Once an embedder provider is saved in Settings and the server
 * restarts, the source is built and `search_knowledge` answers from it.
 *
 * - `content: ['body']`: only the body is indexed, and only the body is sent
 *   to the embedder. The body opens with the article's title as a `#`
 *   heading, so `title` is not listed: under the `markdown` split a listed
 *   title would be a passage holding nothing but the title.
 * - `split: markdown`: each `##` section of an article is one passage, whose
 *   heading path is the article's title and the section's.
 * - `where`: drafts are not indexed; an article is searchable once it is
 *   published.
 * - `metadataFields: ['category']`: kept beside each passage, so a search can
 *   be narrowed to how-tos, FAQs or reference pages.
 * - No `adapter`: the deployment's own store holds the index.
 */
export const ArticlesKnowledge: KnowledgeSource = {
  name: 'biz_articles',
  label: 'Help articles',
  description: 'The published help articles, one passage per section.',
  source: {
    kind: 'object',
    object: 'biz_article',
    content: ['body'],
    metadataFields: ['category'],
    where: { status: 'published' },
    split: { strategy: 'markdown' },
  },
};
