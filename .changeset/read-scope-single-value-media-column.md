---
'@objectstack/service-analytics': patch
---

fix(analytics): a read-scope leaf on a single-value media column the storing driver keeps as JSON is refused, never compiled as a scalar comparison

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) a read scope is computed at request time from sharing rules and permission sets; no authored key, schema or stored row changes, so there is nothing for the ledger to convert -->

**BREAKING** accept-set narrowing of the analytics read-scope compiler: a read-scope leaf it compiled before is now refused on the columns named below. No authored key or stored row changes, and no switch restores the old behaviour.

Who sees it: an operator whose row-level read scope reaches the analytics native-SQL face or the `/analytics/sql` echo, on a SQL deployment whose single-value media columns (`file`, `image`, `avatar`, `video`, `audio`) are still stored as JSON.

- **The read-scope compiler checks a comparand's type for single-value media columns too.** A read-scope leaf that compares a scalar (`=`, `$ne`, `$in`, `$nin`, the orderings, `$between`, the text-prefix operators) against a single-value media column the storing driver still keeps as JSON is refused with `READ_SCOPE_COMPILE_FAILED` / 500, before any statement runs, as the same leaf on a field declared multi-valued or JSON-stored already is. The `where` door refuses the same leaves on the same columns. The null tests and an empty `$in` keep compiling; a host whose driver cannot name the column's storage is not judged.

Fix: move the media columns (the ADR-0104 media-column move), after which the column holds the bare id and these comparisons compile again.
