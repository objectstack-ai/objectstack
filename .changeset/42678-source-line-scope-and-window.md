---
'@objectstack/service-analytics': patch
'@objectstack/spec': patch
---

fix(service-analytics): `query_dataset`'s source line states the row restriction and the date window behind the figure

Clause-②: no
Metadata-protocol: none

- **Row restriction.** Two people with different row-level access got two totals for one metric, cited by one identical `sourceLine`. The line now ends by saying that the figures cover only the records this caller may see, in the caller's language, when a row-level restriction applied to an object the answer was computed from. A caller nothing restricts is not told so. In a deployment that separates organizations, the organization boundary is such a restriction.
- **Date window.** A window sent as `selection.timeDimensions[].dateRange` narrowed the figure and was not stated. The line now names it by the date's label, with the bounds, preset name or date tokens as sent.
- **Grouping.** A date dimension sent only as a window was listed under "grouped by", although the answer is not grouped by it. The line no longer says so; `provenance.dimensions` is unchanged.
- **Schema text.** The description of `QueryDatasetOutputSchema.sourceLine` says what the line is composed from. No key and no accepted value changed.
