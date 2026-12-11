---
'@object-ui/core': patch
'@object-ui/data-objectstack': patch
'@object-ui/console': patch
'@objectstack/formula': patch
---

chore: plain spec helpers on the console's first load are read from `@objectstack/spec/browser-safe`

Clause-②: no
Metadata-protocol: none

- `@object-ui/data-objectstack`, `@object-ui/core` (`reference-keys`, `dashboard-filters`), the console's `FormPage` and
  `@objectstack/formula` (`matches-filter`, `formula-return`, `mail-hole-grammar`) now import the zod-free helpers and
  constants that `@objectstack/spec/browser-safe` already serves from that entry instead of their home subpaths. They
  are the same objects, so behaviour is unchanged.
- The spec schemas these modules still import keep each spec subpath on the console's first load, so this step alone
  does not shrink it; it is the consumer half of moving those subpaths off the first load.
