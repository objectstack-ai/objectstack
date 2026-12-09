---
'@objectstack/service-record-context': patch
---

fix(service-record-context): a related list's link field is judged like a `where`/`orderBy` field — queryable for the caller

Clause-②: no
Metadata-protocol: none

In `get_record_context`, the link field of a context pack's `related` entry filters that list's one child query, so it is now judged the way the fields its `where` and `orderBy` name are judged: it must be among the fields the caller can query on (the security service's `getQueryableFields` answer, or, without one, the contract's fallback: served, not withheld by field-level security, and declaring no masking rule). When it is not, that related section is left out with the same not-visible statement a non-queryable `where`/`orderBy` field gives, and the rest of the pack is answered as before; the call is never refused for it. A related list whose link field the caller can query on is read exactly as before. No authorable metadata changes.
