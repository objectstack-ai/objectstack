---
'@objectstack/core': patch
---

Clause-②: no
Metadata-protocol: none

perf(core): a boot judges each package of an artifact once (#45931)

`resolveArtifactPackageEntries` parsed every `packages[]` entry whole on every call, and one boot calls it once per reader on the same in-memory entries. Under the `at-rest` posture (the load path) an entry that passed keeps its verdict for as long as the entry object lives. The `strict` posture still parses on every call, and a refused entry is judged again on every read. Refusals, order, `source` and `findings` are unchanged.
