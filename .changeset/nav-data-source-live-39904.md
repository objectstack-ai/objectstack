---
'@objectstack/spec': patch
---

Clause-②: no
Metadata-protocol: none

A navigation entry's `dataSource` is now documented and graded as live. The console reads the binding: it fetches the one same-origin endpoint, selects the value `path` names, and evaluates the entry's `visible` with that value bound as `data`. While the read is pending, after it fails, or when `path` selects nothing, the entry is hidden. The `[PLANNED — not yet rendered]` marker has left the `dataSource` describe, the "planned" clause has left the `visible` describe, and the liveness ledger row `app` → `navigation.dataSource` (with `provider`, `read.url`, `read.method` and `path`) is `live` and cites that reader. `os lint` and `os validate` no longer warn an author who declares the key. A navigation entry draws no face for its binding, and `face` is not a key of its `dataSource`. This entry changes no schema.
