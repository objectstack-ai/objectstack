---
'@objectstack/service-analytics': patch
'@object-ui/plugin-report': patch
---

fix(service-analytics): a measure derived from exact amounts is exact too: 0.3 minus 0.1 is 0.2, no longer 0.19999999999999998

Clause-②: no
Metadata-protocol: none

- A dataset measure with `derived: { op: 'difference' | 'sum' | 'product' }` answers the number nearest to the exact result, in the rows and in the totals. A `ratio` stays the plain quotient.
- The summary of a column in the older report view adds its amounts by the same rule.
