---
'@objectstack/service-knowledge': patch
'@objectstack/skills': patch
---

docs(knowledge): `search_knowledge` says what a hit's score means, and the AI skill documents `source.retrieval.mode`

Clause-②: no
Metadata-protocol: none

The `search_knowledge` description now says that a hit's `score` gives only its order among the hits of its own source, not how relevant it is, and the `score` member says the same: under a one-leg retrieval mode the first hit scores 1, and scores of sources searched in different modes are not comparable. The `objectstack-ai` skill lists `source.retrieval.mode` (vector, keyword or hybrid; omitted means the store's default; a mode the store does not run is refused at a run-time save, and a shipped source's every search answers 503), paid for by shortening two of its own sentences.
