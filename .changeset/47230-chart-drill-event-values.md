---
"@objectstack/lint": minor
---

fix(lint): a chart's `drillDown.filter` may use the clicked value, `${event.category}`, as the docs teach

Clause-②: yes (widening)
Metadata-protocol: added

`filter-token-unknown` refused `${event.category}` in the `drillDown.filter` of an `object-chart` on a page, so `os validate`, `os build` and `os lint` stopped an author who followed the documentation. A click on the chart fills that value before the query is sent.

- **Accepted now.** In that one filter, a whole-string `${event.category}`, `${event.categoryLabel}`, `${event.series}`, `${event.seriesLabel}` or `${event.value}`.
- **Still refused.** `{event.category}` without the `$`, a pivot's `${event.rowKey}` and `${event.colKey}`, and all of them in every other filter, the chart's own `filter` included. In the drill filter the fix line now lists the five spellings.
- **Good to know.** Not every chart carries every name: a funnel click names no series. `os explain filter-token-unknown` says so.
