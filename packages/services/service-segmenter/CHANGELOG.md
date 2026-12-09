# @objectstack/service-segmenter

## 19.0.0-next.7

### Patch Changes

- Updated dependencies [cf4d9b2]
- Updated dependencies [cf4d9b2]
- Updated dependencies [951cd61]
- Updated dependencies [c69722e]
- Updated dependencies [51a31e0]
- Updated dependencies [aca32d2]
- Updated dependencies [b9292dd]
- Updated dependencies [d78a817]
- Updated dependencies [2475dac]
- Updated dependencies [2affdcd]
- Updated dependencies [7017e4e]
- Updated dependencies [8f24289]
- Updated dependencies [1265a30]
- Updated dependencies [860fa47]
- Updated dependencies [33a4274]
- Updated dependencies [04a5aaf]
- Updated dependencies [fd4fd3d]
- Updated dependencies [5c80f89]
- Updated dependencies [b931a45]
- Updated dependencies [00347b5]
- Updated dependencies [35d5985]
- Updated dependencies [8824573]
- Updated dependencies [2c9ddde]
- Updated dependencies [b5b76c3]
- Updated dependencies [92fef93]
- Updated dependencies [7692477]
- Updated dependencies [1fa1195]
- Updated dependencies [24810d7]
- Updated dependencies [bc3a0ac]
- Updated dependencies [01e2725]
- Updated dependencies [98a4b0c]
  - @objectstack/spec@19.0.0-next.7
  - @objectstack/platform-objects@19.0.0-next.7
  - @objectstack/core@19.0.0-next.7

## 19.0.0-next.6

### Patch Changes

- 147f389: feat(knowledge): Setup → Search Terms previews how a question is cut, and how many passages each term matches
  
  Clause-②: yes (the contracts `ISegmenterService` and `IKnowledgeAdapter` each gain one optional member)
  Metadata-protocol: none
  
  Who sees it: a platform administrator in Setup → Search Terms, checking which words a question is matched by before or after adding a search word.
  
  - **Preview Terms.** The Search Terms list has a Preview Terms action, for an administrator with Manage Platform Settings. It takes a question and, optionally, a knowledge source, and answers the terms a knowledge search would match, the words it drops as stop words, and, for a named source, how many passages of the source each term matches beside the source's passage total. The action is labelled in every platform locale (预览切词 in Simplified Chinese).
  - **One cut for search and preview.** `ISegmenterService` gains an optional `cut(query, options?)` answering `{ terms, stopWords }`; the platform segmenter's `keywordTerms` now answers `cut(...).terms`, so the preview shows exactly the terms a search is handed. `SegmenterCut` is exported from `@objectstack/spec/contracts`.
  - **Adapter contract.** `IKnowledgeAdapter` gains one optional member, `countKeywordMatches(ctx, terms)` answering `{ passages, matches }` (ADR-0161, the second dated note of 2026-12-05 under K8): the passages of the source's active generation, and per term the passages a keyword search of that term matches, with the same operator. The Turso and pgvector stores implement it; a store without it answers the preview's terms uncounted. The counts are not filtered by record permissions, so `KnowledgeService.previewTerms` answers only a system context or a caller holding `manage_platform_settings` (`options.executionContext`), and refuses any other with `403 PERMISSION_DENIED`. The adapter contract suite (`@objectstack/service-knowledge/testing`) gains `implements.keywordCounts` and its case.
- 9e0ca91: **Shipped in 19.0.0-next.5**, whose CHANGELOG missed this entry; listed here one prerelease late.
  
  feat(segmenter): Setup → Search Terms, with one entry per word and knowledge source
  
  Clause-②: yes (the adapter contract `AdapterSearchOptions` gains a field)
  Metadata-protocol: none
  
  Who sees it: a platform administrator in Setup, and every knowledge search that reads the words they keep.
  
  - **Setup → Search Terms** lists the search words and stop words (`sys_search_term`) for an administrator with Manage Platform Settings, with the console's Import entry for loading a list from one file. The entry is labelled in every platform locale (检索词条 in Simplified Chinese).
  - **One entry per word and source.** A new read-only field, `term_key`, holds the word normalised (NFKC, trimmed, lower case), and a unique index on `term_key` with `knowledge_source` refuses a second entry for the same word and source: `ＯＡ审批` and `oa审批` are one word. An entry with no knowledge source applies to every source.
  - **A source that does not exist is refused.** Saving a word for a knowledge source the environment does not have answers `VALIDATION_ERROR` (400) on `knowledge_source`; a word whose source was later removed is skipped with one warning in the log.
  - `keyOf` (the normalisation) is exported from `@objectstack/service-segmenter`.
- Updated dependencies [80ff391]
- Updated dependencies [37c9ccb]
- Updated dependencies [43ae80e]
- Updated dependencies [d769237]
- Updated dependencies [9e0ca91]
- Updated dependencies [147f389]
- Updated dependencies [eecae94]
- Updated dependencies [9e0ca91]
- Updated dependencies [1a3eb7f]
- Updated dependencies [1e0063f]
- Updated dependencies [726956e]
- Updated dependencies [d6508b1]
- Updated dependencies [27d92b1]
- Updated dependencies [54e71e9]
- Updated dependencies [d99b3da]
- Updated dependencies [b88d069]
- Updated dependencies [ef4e8c5]
- Updated dependencies [c9a2c40]
- Updated dependencies [c24c527]
- Updated dependencies [8b98deb]
- Updated dependencies [40bc109]
- Updated dependencies [aa37e2d]
- Updated dependencies [2f640d9]
- Updated dependencies [b9be251]
- Updated dependencies [ec852d7]
- Updated dependencies [ac67006]
- Updated dependencies [5df2570]
- Updated dependencies [a817739]
- Updated dependencies [db16a83]
- Updated dependencies [478d982]
- Updated dependencies [111b057]
- Updated dependencies [6bf6e7f]
- Updated dependencies [91734b2]
- Updated dependencies [c385d91]
- Updated dependencies [e5d395d]
- Updated dependencies [01503f8]
- Updated dependencies [95469b0]
- Updated dependencies [eb7cce2]
- Updated dependencies [5d570e0]
- Updated dependencies [784e769]
- Updated dependencies [1602a49]
- Updated dependencies [c0847eb]
- Updated dependencies [cf323ff]
- Updated dependencies [af29db1]
- Updated dependencies [40b59f0]
- Updated dependencies [03e32b3]
- Updated dependencies [b82e007]
- Updated dependencies [a071255]
- Updated dependencies [4a1e898]
- Updated dependencies [793e077]
- Updated dependencies [57357ab]
- Updated dependencies [d5be690]
- Updated dependencies [6f32107]
  - @objectstack/spec@19.0.0-next.6
  - @objectstack/platform-objects@19.0.0-next.6
  - @objectstack/core@19.0.0-next.6

## 19.0.0-next.5

### Patch Changes

- Updated dependencies [1cbcf46]
- Updated dependencies [38f702c]
- Updated dependencies [a549983]
- Updated dependencies [af457fe]
- Updated dependencies [3af1b4b]
- Updated dependencies [301a378]
- Updated dependencies [c19307a]
- Updated dependencies [f32b7d6]
- Updated dependencies [c9ea363]
- Updated dependencies [d07ece7]
- Updated dependencies [5c00c57]
- Updated dependencies [f00ab66]
- Updated dependencies [eb947b6]
- Updated dependencies [bb2c500]
- Updated dependencies [5c2a41a]
- Updated dependencies [79d7153]
- Updated dependencies [061948f]
- Updated dependencies [526d87e]
- Updated dependencies [8f241d4]
- Updated dependencies [d362eaa]
- Updated dependencies [8b1560b]
- Updated dependencies [4eef1f5]
- Updated dependencies [3c0e8b4]
- Updated dependencies [5f55f96]
- Updated dependencies [3e83ef2]
- Updated dependencies [42bf4c9]
- Updated dependencies [c8bfac1]
- Updated dependencies [011532e]
- Updated dependencies [01edf99]
- Updated dependencies [259cc46]
- Updated dependencies [ec3df88]
- Updated dependencies [14de0ff]
- Updated dependencies [6e07cd8]
- Updated dependencies [458575c]
- Updated dependencies [fcdb79d]
- Updated dependencies [3adf532]
- Updated dependencies [bf95e78]
- Updated dependencies [8fdb82a]
- Updated dependencies [69dd4b0]
- Updated dependencies [69dd4b0]
  - @objectstack/platform-objects@19.0.0-next.5
  - @objectstack/spec@19.0.0-next.5
  - @objectstack/core@19.0.0-next.5

## 19.0.0-next.4

### Patch Changes

- 3872243: feat(platform-objects, service-segmenter): the 检索词条 object `sys_search_term`, the administrator's search words
  
  Clause-②: yes
  Metadata-protocol: none
  
  `@objectstack/platform-objects` declares `sys_search_term` (检索词条, Search Term): one record per word an administrator adds to search, one set for the whole deployment (no organization column). Fields: `term`, `kind` (`word` custom word or `stop_word`), `purpose` (`knowledge`, `record_search` or `both`; default `knowledge`, the only one implemented), `knowledge_source` (one knowledge source; empty for every source), `enabled` (default on) and `note`. `term`, `kind`, `purpose` and `enabled` are the segmenter contract's `SegmenterEntry` one to one. The object is `system-data` with CSV import opted in, so New, Edit, Delete, Import, Export and record history are the platform's own; every operation, writes included, requires `manage_platform_settings`. A record that disables a platform word (年假, 脱密, 应急采购, …) is refused: those words live in the segmenter's read-only dictionary, so make one a stop word instead. A platform stop word can be disabled. The platform words move here as `PLATFORM_SEARCH_WORDS`, and the segmenter's `PLATFORM_WORDS` reads them, so the object and the service hold one list.
  
  `@objectstack/service-segmenter`: `SegmenterServicePlugin` registers `sys_search_term` on the manifest service (`SEARCH_TERM_BUNDLE_ID`), with no Setup entry. Nothing reads the records yet: the knowledge service passes them to the segmenter in a later release, and the object gets its Setup entry then.
  
  `@objectstack/spec` lists `sys_search_term` among the platform-provided object names. `@objectstack/cli` gives it a row in the organization-ownership inventory (no organization column to drop).
- d7d4605: feat(service-segmenter): a segmenter service that cuts a Chinese question into real words for the keyword leg
  
  Clause-②: yes
  Metadata-protocol: none
  
  New package `@objectstack/service-segmenter`: `SegmenterServicePlugin` registers `ISegmenterService` under the `segmenter` slot. `keywordTerms(query, { purpose, entries })` answers a question's keyword terms in the shape the knowledge adapters' terms have today (distinct, at most 16). The caller's `word` entries are kept whole wherever the question spells them, in any script. A run of Han characters is cut by `@node-rs/jieba` (HMM off, an optional dependency, one instance per process) with the platform's words (年假, 脱密, 应急采购, 超预算, …) in its dictionary; a word equal to a stop word is dropped, and adjacent single characters are joined into two-character words. The query is NFKC-normalised first, a Thai, Lao, Khmer or Myanmar run is cut by `Intl.Segmenter`, and everything else (English, figures, codes, kana and Hangul runs) is cut exactly as before. Without jieba (not installed, or failed to load: the boot log names which, and `status()` reports it), the service answers by sliding windows with the supplied words still kept whole. The purpose `record_search` is reserved and refused with `NOT_IMPLEMENTED`.
  
  Nothing calls the service yet: the knowledge adapters keep their own terms until they read the slot.
  
  `@objectstack/spec/contracts` adds `ISegmenterService`, `SEGMENTER_SERVICE` and their types, and `ServiceSlotContracts` gains the `segmenter` slot (not a `CoreServiceName` member). `@objectstack/core` adds `keywordTerms`, `MAX_KEYWORD_TERMS`, `KEYWORD_SEPARATORS` and `UNSEGMENTED_RUN`: the sliding-window rule the two knowledge adapters each hold a copy of, as one shared copy.
- Updated dependencies [c7478b3]
- Updated dependencies [be2df75]
- Updated dependencies [3c617a2]
- Updated dependencies [f42afe7]
- Updated dependencies [1de73c0]
- Updated dependencies [6f82fd0]
- Updated dependencies [7d6742a]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [7b68db9]
- Updated dependencies [9da8804]
- Updated dependencies [babd67f]
- Updated dependencies [e542b7b]
- Updated dependencies [f13adae]
- Updated dependencies [8338d07]
- Updated dependencies [58695bb]
- Updated dependencies [5704d13]
- Updated dependencies [3872243]
- Updated dependencies [d7d4605]
- Updated dependencies [44d0f88]
- Updated dependencies [1095535]
- Updated dependencies [dbf6d27]
- Updated dependencies [7f72b49]
- Updated dependencies [a294369]
- Updated dependencies [4374517]
- Updated dependencies [fb32a1c]
- Updated dependencies [84d209d]
- Updated dependencies [77d1564]
- Updated dependencies [f28c39f]
- Updated dependencies [7341b89]
- Updated dependencies [1fe9c62]
- Updated dependencies [93e0354]
- Updated dependencies [3dfffef]
- Updated dependencies [cef9a80]
- Updated dependencies [f7c791f]
- Updated dependencies [afc64fc]
- Updated dependencies [3497d8e]
- Updated dependencies [0c45d66]
- Updated dependencies [b706ec6]
- Updated dependencies [1f95c61]
- Updated dependencies [1536c07]
- Updated dependencies [08255e0]
- Updated dependencies [93a189f]
- Updated dependencies [69061e8]
- Updated dependencies [1a66d75]
- Updated dependencies [2b06762]
- Updated dependencies [724b369]
- Updated dependencies [8c023b2]
- Updated dependencies [c99c8a5]
- Updated dependencies [ad4984f]
- Updated dependencies [a5e49ac]
- Updated dependencies [398a798]
- Updated dependencies [dabe860]
- Updated dependencies [5a0bb8d]
- Updated dependencies [05e645b]
  - @objectstack/spec@19.0.0-next.4
  - @objectstack/core@19.0.0-next.4
  - @objectstack/platform-objects@19.0.0-next.4
