---
"@objectstack/mcp": patch
"@objectstack/service-analytics": patch
---

Clause-②: no
Metadata-protocol: none

The `source.line` of `aggregate_records` and `query_records` now always ends with the words that say whose records the figures cover. A long line is shortened in its filter, then in the middle, with a visible `…`. When an organization has set no default currency, the line, and `query_dataset`'s `sourceLine`, say so once for several amounts instead of beside each one.
