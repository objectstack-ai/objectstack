// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { KnowledgeSource } from '@objectstack/spec/ai';

// The help articles, searchable by meaning: a knowledge source tells the
// platform which records to index and which of their fields become
// searchable text. It is the same definition as the platform's Starter app.
//
// It is served only where knowledge retrieval is enabled. With no embedder
// configured (a fresh project, `pnpm dev`, `pnpm test`) the source is held:
// nothing is indexed, nothing is sent anywhere, and AI clients are not offered
// a `search_knowledge` tool. Save an embedder provider in Settings and restart
// the server, and the published articles are indexed and searchable. The
// README's "Search the help articles" says how, and what is sent where.
//
// - `content` lists the fields whose text is indexed, and so sent to the
//   embedding provider: only `body`. The body opens with the article's title
//   as a `#` heading, so `title` is not listed (it would become a passage
//   holding nothing but the title).
// - `split: markdown` makes each `##` section of an article one passage.
// - `where` keeps drafts out: an article is searchable once it is published.
// - `metadataFields` keeps `category` beside each passage, to narrow a search.
// - No `adapter`: the deployment's own store holds the index.
export const ArticlesKnowledge: KnowledgeSource = {
  name: 'blank_articles',
  label: 'Help articles',
  description: 'The published help articles, one passage per section.',
  source: {
    kind: 'object',
    object: 'blank_article',
    content: ['body'],
    metadataFields: ['category'],
    where: { status: 'published' },
    split: { strategy: 'markdown' },
  },
};
