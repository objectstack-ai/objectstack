---
'@object-ui/plugin-charts': patch
---

fix(plugin-charts): a chart's value axis is wide enough for its tick labels, so a currency tick such as `US$1.2万` is no longer cut to `JS$1.2万`

Clause-②: no
Metadata-protocol: none

Who sees it: anyone reading a bar, line, area, combo or scatter chart whose value-axis labels are long, such as a currency amount in a zh-CN session (`US$1.2万`, `US$3000万`).

- **Each value axis is as wide as its widest tick label.** Every value axis drawn up the side of a chart was a fixed 48px wide, so the first letters of a long label were cut off at the chart's edge. The left axis, the right axis of a two-axis chart, both axes of a combo and the scatter y axis now grow to hold their labels.
- **The width is bounded.** An axis is never narrower than the 48px it used to be, so a chart with short labels looks exactly as before. It is never wider than 120px. On a measured chart, the axes drawn beside the plot together take at most a third of the chart's width, so a narrow dashboard tile keeps most of its room for the plot. Past that bound a very long label can still be cut at its first letter.
