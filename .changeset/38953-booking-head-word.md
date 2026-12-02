---
'@objectstack/service-analytics': patch
---

fix(analytics): `list_datasets` offers a measure for a phrase whose word it carries

Clause-②: no
Metadata-protocol: none

A phrase sent to `list_datasets` in `terms` that is near no member by itself is now read a second time, word by word. A member near one of the phrase's words is offered in `candidates` for the phrase, as a possible reading, never as a match. Asked "what is our booking total?", an assistant that sends the user's phrase `booking total` now gets `nextStep.decision: candidates_only` with a measure whose synonyms include `bookings`, and asks the user whether that is the number meant. Before this release the same call answered `no_measure`, and the assistant computed a figure from the object tools instead of offering the governed measure.

- Words that only say how a number is totalled or counted, and short joining words, are never read on their own: `total`, `sum`, `amount`, `count`, `number`, `value`, `of`, `the`, `by` and the like. A phrase made only of such words still offers nothing. In Chinese and Japanese, where a phrase has no spaces, a generic word at the start or the end (`合计`, `总额`, `金额`, `数量`, `件数` and the like) is cut off and the rest is read: `成交合计` is read as `成交`, which a synonym `成交额` contains.
- The second reading never adds to the first. A phrase near any member by itself is offered exactly the members it was offered before, so every answer that carried `candidates` is unchanged.
- What counts as a match is unchanged: only equality after normalization. The per-term limit on candidates applies as before.
