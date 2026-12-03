---
'@objectstack/service-analytics': patch
---

fix(analytics): `list_datasets` no longer reads a qualified phrase by its last word

Clause-②: no
Metadata-protocol: none

A phrase sent to `list_datasets` in `terms` that is near no member by itself is read a second time, and that second reading now only takes off the words that do not say which number is meant: total words (`total`, `sum`, `overall`, `合计`), short joining words (`of`, `the`, `our`, `so far`) and what follows `by`, `per`, `for`, `to` and similar words. What remains is tested whole. A phrase that keeps another word beside its noun is no longer read by that noun alone, so it has no entry in `candidates`; sent alone or beside a grouping word, the answer's `nextStep.note` sends it to the object tools, and the assistant gives the figure, says no governed metric was used, and asks nothing.

Asked "how many sales orders are in each status?" or "what is the overdue balance by owner?", an assistant that sends `sales orders` or `overdue balance` used to get `candidates_only` with an order-count measure or two balance measures, and asked the user which measure was meant instead of giving a figure. Neither measure is the number asked for.

- This corrects the earlier note for the second reading in this release. A phrase is not read by a "head word", its last word that names what is measured: `sales orders` is not read as `orders`, and `booking count` is not read as a count. Both keep both words and are offered nothing. The same holds for `paid claims`, `hotel spend`, `confirmed orders` and `total booking amount`.
- A phrase that carries only total, joining or `by` words beside its noun is read as before: `booking total`, `total booking`, `booking total by status`, `claimed so far` and `成交合计` are offered the same measure, and the assistant asks about it.
- A bare noun is unchanged: `balance` is still offered both balance measures and `orders` the order count, and the assistant asks. To have a phrase such as `sales orders` select a measure, declare it as one of the measure's `synonyms`.
- What remains after the total word is tested whole in every script: `open invoice total` is read as `open invoice`, as `未结发票合计` is read as `未结发票`.
- What counts as a match is unchanged: only equality after normalization.
