---
"@objectstack/rest": patch
---

fix(rest)!: an import refuses a part of an address as its match key

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key or accepted metadata value changes and no stored row is rewritten; what narrows is the import request's answer to a match key that never matched a record -->

**BREAKING** accept-set narrowing of `POST /data/:object/import` and of the import job. A match key that names a part of an address field (`mailing_address.street`), in the request's `matchFields` or in a saved mapping's `upsertKey`, is refused before any row with `400 INVALID_REQUEST`, on the dry run and the import alike. No switch restores the old behaviour.

Such a key never matched. The parts of an address are assembled into one value before the match, so no row carried the key, and an upsert created every row again on each run and reported it as created. With ordered key sets, a set that names a part was never chosen and the import worked by its other sets; it is refused now too. The whole address field was already refused as a match key.

**Who moves:** an import with `writeMode` `upsert` or `update` that names a part. Fix: match on a field that holds one value, such as a code or an email; with ordered key sets, drop the set that names the part. An import that only inserts is not affected, and a mapping may still write the parts.
