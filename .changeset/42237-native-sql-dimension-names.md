---
'@objectstack/service-analytics': patch
---

fix(service-analytics): harden dimension names in generated statements

Clause-②: no
Metadata-protocol: none

The native SQL strategy writes every cube dimension and measure name, order key and table name into its generated statements as a quoted identifier, with any embedded quote doubled, so a declared name always reads as that one name; the ObjectQL strategy's SQL echo (`/analytics/sql`) writes its aliases and table the same way.
