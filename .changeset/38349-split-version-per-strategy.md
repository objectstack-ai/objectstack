---
'@objectstack/service-knowledge': patch
---

fix(service-knowledge): the split algorithm version is read per strategy, so a change to one strategy rebuilds only its sources

Clause-②: no
Metadata-protocol: none

The index fingerprint (ADR-0161 K7) read one split algorithm version for every source, so a change to the passages of one strategy would have rebuilt every source an adapter that takes chunks holds, `whole` and `recursive` sources included. The splitter now carries one version per strategy (`whole`, `recursive`, `markdown`), and the fingerprint reads the version of the source's resolved strategy. A later change to one strategy's passages bumps that strategy's version only, and only the sources that resolve to it are rebuilt as a new generation.

Every per-strategy version starts at today's value, so no fingerprint changes and nothing is rebuilt when this lands.

The exported `SPLIT_ALGORITHM_VERSION` keeps its name and its value. The fingerprint no longer reads it, so bumping it rebuilds nothing; its documentation says so.

What to do: nothing.
