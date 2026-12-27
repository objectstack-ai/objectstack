---
'@objectstack/objectql': patch
---

fix(objectql): two registry log lines say what happens, and are plain text

Clause-②: no
Metadata-protocol: none

Log text only. What the registry stores and serves does not change.

- **`[Registry] Collision`**: when a stored item of one package has the name of an item another package ships, the line said that every read serves the stored row. It does not: a read that names one of the two packages serves that package's item, and only a read by the bare name cannot tell them apart. The line now says so, and names both packages.
- **`Registered`, `Overwriting` and `Unregistered`** for a stored item bound to a package held NUL bytes, so `grep` treated the whole log as binary. The item now reads `com.acme.crm:sales_user (stored row)`.
