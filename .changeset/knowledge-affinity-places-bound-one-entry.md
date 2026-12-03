---
'@objectstack/spec': patch
'@objectstack/service-knowledge': patch
---

fix(spec): the `places` bound of `source.affinity` is stated as one entry's

Clause-②: no
Metadata-protocol: none

Who sees it: an author writing a `boost` entry of a knowledge source's `source.affinity`. The jsdoc of `KNOWLEDGE_AFFINITY_MAX_PLACES` and the refusal of `places` above 20 said a match "never becomes matches first" and passes "one whole answer's worth of hits". That is true of one entry only: entries add, so a hit that matches two `boost` entries (two on one field included) passes their summed places. The jsdoc and the refusal now say the bound is one entry's and that it equals the largest `topK` of `search_knowledge`. No accepted value changes.

`@objectstack/service-knowledge` adds test pins that the places bound equals `SEARCH_KNOWLEDGE_MAX_TOP_K`, that an affinity entry and a scope term read a stored value alike, and that the `user` fact agrees with `resolveCallerIdentity`; `NO_AFFINITY_FACTS`' jsdoc no longer names a failed resolve, which keeps the `user` fact.
