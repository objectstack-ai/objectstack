---
'@objectstack/spec': patch
'@objectstack/core': patch
'@objectstack/service-segmenter': patch
---

feat(service-segmenter): a segmenter service that cuts a Chinese question into real words for the keyword leg

Clause-②: yes
Metadata-protocol: none

New package `@objectstack/service-segmenter`: `SegmenterServicePlugin` registers `ISegmenterService` under the `segmenter` slot. `keywordTerms(query, { purpose, entries })` answers a question's keyword terms in the shape the knowledge adapters' terms have today (distinct, at most 16). A run of Han characters is cut by `@node-rs/jieba` (HMM off, an optional dependency, loaded once per process) after a longest-match pass that keeps the platform's words (年假, 脱密, 应急采购, 超预算, …) and the caller's `word` entries whole; stop words are dropped and adjacent single characters are joined into two-character words. The query is NFKC-normalised first, a Thai, Lao, Khmer or Myanmar run is cut by `Intl.Segmenter`, and everything else (English, figures, codes, kana and Hangul runs) is cut exactly as before. Without jieba (not installed, or failed to load: the boot log names which, and `status()` reports it), the service answers by sliding windows with the layered words still kept whole. The purpose `record_search` is reserved and refused with `NOT_IMPLEMENTED`.

Nothing calls the service yet: the knowledge adapters keep their own terms until they read the slot.

`@objectstack/spec/contracts` adds `ISegmenterService`, `SEGMENTER_SERVICE` and their types, and `ServiceSlotContracts` gains the `segmenter` slot (not a `CoreServiceName` member). `@objectstack/core` adds `keywordTerms`, `MAX_KEYWORD_TERMS`, `KEYWORD_SEPARATORS` and `UNSEGMENTED_RUN`: the sliding-window rule the two knowledge adapters each hold a copy of, as one shared copy.
