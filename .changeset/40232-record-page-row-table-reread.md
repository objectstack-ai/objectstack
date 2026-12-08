---
'@object-ui/app-shell': patch
---

fix(app-shell): a `row-table` on a record page reads its rows again after its own `api` row action succeeds

Clause-②: no
Metadata-protocol: none

Who sees it: anyone who runs a row action from a `row-table` placed on a record page (the cloud console's apps tab on an environment record is the first).

- **Before:** after a successful `api` row action on a record page, the table kept the row and its count until the page was reloaded. Only a page route asked its `api`-bound elements to read again.
- **After:** the record page asks its own `api`-bound elements (the table and any count bound beside it) to read again once one of its own `api` actions succeeds, as a page route does. A refused or failed action, or one that opts out with `refreshAfter: false`, reads nothing again. A record page drawn inside a page asks only its own elements, never the page around it.
- **No change** to the row action vocabulary: no new keys.
