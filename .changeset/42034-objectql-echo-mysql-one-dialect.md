---
'@objectstack/service-analytics': patch
---

Clause-②: no
Metadata-protocol: none

On MySQL, the SQL echo of a query served by the ObjectQL face (the `sql` field of an analytics answer and `POST /api/v1/analytics/sql`) is now spelt in backtick identifiers throughout. Before, a read-scoped query echoed a backtick read-scope predicate inside a statement whose other identifiers were double-quoted, which a stock MySQL server reads as string literals. The echo is now lowered at its exit with the same identifier lowering the native face applies to the statement it runs. Every other dialect echoes the same bytes as before, and nothing executed changes.
