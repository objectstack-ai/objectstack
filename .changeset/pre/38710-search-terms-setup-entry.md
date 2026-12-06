---
'@objectstack/service-segmenter': patch
'@objectstack/platform-objects': patch
---

**Shipped in 19.0.0-next.5**, whose CHANGELOG missed this entry; listed here one prerelease late.

feat(segmenter): Setup → Search Terms, with one entry per word and knowledge source

Clause-②: yes (the adapter contract `AdapterSearchOptions` gains a field)
Metadata-protocol: none

Who sees it: a platform administrator in Setup, and every knowledge search that reads the words they keep.

- **Setup → Search Terms** lists the search words and stop words (`sys_search_term`) for an administrator with Manage Platform Settings, with the console's Import entry for loading a list from one file. The entry is labelled in every platform locale (检索词条 in Simplified Chinese).
- **One entry per word and source.** A new read-only field, `term_key`, holds the word normalised (NFKC, trimmed, lower case), and a unique index on `term_key` with `knowledge_source` refuses a second entry for the same word and source: `ＯＡ审批` and `oa审批` are one word. An entry with no knowledge source applies to every source.
- **A source that does not exist is refused.** Saving a word for a knowledge source the environment does not have answers `VALIDATION_ERROR` (400) on `knowledge_source`; a word whose source was later removed is skipped with one warning in the log.
- `keyOf` (the normalisation) is exported from `@objectstack/service-segmenter`.
