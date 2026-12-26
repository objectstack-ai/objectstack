---
'@objectstack/spec': minor
'@objectstack/service-analytics': minor
'@object-ui/core': minor
'@object-ui/plugin-dashboard': minor
---

fix(ui,service-analytics): a comparison with the previous year works on a hand-picked range, and 1 March is compared with 1 March after a leap year

Clause-②: no
Metadata-protocol: semantic
Skills-docs: updated here — ui/packages/plugin-dashboard/SKILL.md and the generated component.mdx

<!-- adr-0087: not-required (no-migration-prescription) no spec key, stored value or metadata shape changes; two description texts are corrected and a wrong comparison figure is -->

`compareTo: { kind: 'previousYear' }` on an `object-metric` tile or an `object-chart` moved only date words such as `{month_start}`. A range of plain dates stood still and was compared with itself, so the tile read "0% vs previous year" whatever the figures.

- **A hand-picked range is compared with the same dates one year earlier.** 3 to 20 December 2026 is compared with 3 to 20 December 2025. A window closed by one date and one date word moves at both ends. Beside a hand-picked range, a date word that closes no window is a plain condition and stays, as it does under `previousPeriod`.
- **Nothing to move, no comparison.** A filter with no date, a filter with one open end written as a plain date, and a filter with hand-picked ranges on two fields draw their number alone.
- **29 February.** A window that ends on 29 February is compared with one that ends on 28 February, on a tile, an object chart and a dataset query. A dataset query used to end on 1 March, one day too many. In a chart by day, 1 March 2025 is compared with 1 March 2024. 29 February 2024 has no day in 2025 and gives no point; it used to be a second row for 1 March, and the chart could draw it as that day's figure.

Date words keep their answers. `shiftFilterByCompareTo` of `@object-ui/core` can now answer `undefined` for `previousYear` too; its return type already allowed that.
