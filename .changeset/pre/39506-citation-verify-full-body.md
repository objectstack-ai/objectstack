---
'@objectstack/service-record-context': patch
---

fix(record-context): a citation's quote is matched against the whole body when the answer carried the body cut, and the service serves the verifier

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: anyone whose AI answer quotes a record with a long body. A body past `RECORD_CONTEXT_BODY_MAX_CHARS` comes back from `get_record_context` as an outline (or cut text), so a citation that named no `anchor` was matched against headings only and dropped, even when its quote is in the record. Where many bodies keep their articles as bold text rather than headings, no anchor exists to name, and every such citation was lost.

- `verifyRecordCitations`: a citation with no `anchor`, whose answer carried the body cut (an outline, or `truncated`), is also matched against the whole body, read again through the same door as the same caller. Only a body the answer itself named is read; a withheld body carries no `body` member and is never read. A quote that is not in the record still verifies nothing. ADR-0160 D9 is amended to match (objectstack-ai/objectstack#39505).
- `RecordContextService` gains `verifyCitations(citations, door)`, so a host's citation producer reaches the verifier the way it reaches `get_record_context`, without depending on this package.
