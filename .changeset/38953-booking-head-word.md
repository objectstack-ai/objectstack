---
'@objectstack/service-analytics': patch
---

fix(analytics): `list_datasets` offers a measure for a phrase whose head word it carries

Clause-②: no
Metadata-protocol: none

A phrase sent to `list_datasets` in `terms` that is near no member by itself is now read a second time, by its head word. A measure near the head word is offered in `candidates` for the phrase, as a possible reading, never as a match; a dimension near the head word is not, so a phrase whose head is near no measure still falls back as before. Asked "what is our booking total?", an assistant that sends the user's phrase `booking total` now gets `nextStep.decision: candidates_only` with a measure whose synonyms include `bookings`, and asks the user whether that is the number meant. Before this release the same call answered `no_measure`, and the assistant computed a figure from the object tools instead of offering the governed measure.

- The head word is the last word of the phrase that names what is measured. Words that only say a number is totalled (`total`, `sum`, `overall`) and short joining words (`of`, `the`, `our`, `so far`) are skipped, and the phrase is cut before `by`, `per`, `for`, `to` and similar words: the head of `booking total by status` is `booking`. Words that say what kind of number (`amount`, `value`, `count`, `number`) are kept, so `booking count` is read as a count. A modifier is not the head: `sales orders` is read as `orders`, not `sales`.
- In Chinese and Japanese, where a phrase has no spaces, a total word at the end or the start (`合计`, `总计`, `总额` and their traditional and Japanese spellings) is cut off and the rest is read: `成交合计` is read as `成交`, which a synonym `成交额` contains.
- The second reading never adds to the first. A phrase near any member by itself is offered exactly the members it was offered before.
- What counts as a match is unchanged: only equality after normalization. The per-term limit on candidates applies as before.
