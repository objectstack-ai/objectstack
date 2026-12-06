---
'@objectstack/spec': patch
'@objectstack/service-segmenter': patch
'@objectstack/service-knowledge': patch
'@objectstack/knowledge-turso': patch
'@objectstack/knowledge-pgvector': patch
'@objectstack/platform-objects': patch
---

feat(knowledge): Setup → Search Terms previews how a question is cut, and how many passages each term matches

Clause-②: yes (the contracts `ISegmenterService` and `IKnowledgeAdapter` each gain one optional member)
Metadata-protocol: none

Who sees it: a platform administrator in Setup → Search Terms, checking which words a question is matched by before or after adding a search word.

- **Preview Terms.** The Search Terms list has a Preview Terms action, for an administrator with Manage Platform Settings. It takes a question and, optionally, a knowledge source, and answers the terms a knowledge search would match, the words it drops as stop words, and, for a named source, how many passages of the source each term matches beside the source's passage total. The action is labelled in every platform locale (预览切词 in Simplified Chinese).
- **One cut for search and preview.** `ISegmenterService` gains an optional `cut(query, options?)` answering `{ terms, stopWords }`; the platform segmenter's `keywordTerms` now answers `cut(...).terms`, so the preview shows exactly the terms a search is handed. `SegmenterCut` is exported from `@objectstack/spec/contracts`.
- **Adapter contract.** `IKnowledgeAdapter` gains one optional member, `countKeywordMatches(ctx, terms)` answering `{ passages, matches }` (ADR-0161, the second dated note of 2026-12-05 under K8): the passages of the source's active generation, and per term the passages a keyword search of that term matches, with the same operator. The Turso and pgvector stores implement it; a store without it answers the preview's terms uncounted. The counts are not filtered by record permissions, so `KnowledgeService.previewTerms` answers only a system context or a caller holding `manage_platform_settings` (`options.executionContext`), and refuses any other with `403 PERMISSION_DENIED`. The adapter contract suite (`@objectstack/service-knowledge/testing`) gains `implements.keywordCounts` and its case.
