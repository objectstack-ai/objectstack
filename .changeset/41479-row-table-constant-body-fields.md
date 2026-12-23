---
'@object-ui/types': minor
'@object-ui/app-shell': minor
---

feat(ui): a `row-table` row action sends constant body fields with `bodyExtra`

Clause-②: yes (widening)
Metadata-protocol: added

An `api` row action takes `bodyExtra`, the object action's own key: constant request body fields sent beside the row values `values` reads, such as `values: { itemId: 'id' }, bodyExtra: { status: 'paused' }`. Before, `values` was the only way to fill the body and took row paths alone, so a constant had to go in the target's query string.

A key that `values` or an input's `name` already fills is refused at that key, by the zod arm and by the block's error panel, because the body would hold only one of the two. Also refused: a key opening with `_`, `recordId`, a `${…}` token (it would be sent as written; a row value goes in `values`), and `bodyExtra` on a `url` action. A row action without `bodyExtra` sends the body it sent before.
