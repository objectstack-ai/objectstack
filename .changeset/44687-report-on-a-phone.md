---
'@object-ui/plugin-report': patch
'@object-ui/app-shell': patch
---

fix(ui): on a phone a report shows its measures and its description

Clause-②: no
Metadata-protocol: none

Below 768px a report's table was one long row that scrolled sideways, so its measures, which always come last, stood outside the screen with nothing to say so; and its description was not drawn at all.

- **Detail and summary reports** draw each row as a line, in the look of a list's phone card: the first dimension is the title, the others stand under it, and the measure stands beside them. More than one measure each stand under their own name below them, so none is cut. Groups, subtotals (which now name their group) and the grand total keep their numbers.
- **A matrix** keeps its names and its column headers in place while the cells scroll, and shades the end edge while more columns remain.
- **Tapping** a line, a measure or a cell opens the records it opened before, and the keyboard reaches them too.
- **The description** of a page with the console's page header is a line under the title. One longer than four lines folds, with a button that opens it. This holds for reports, dashboards, interface pages and the console's own pages (the approvals inbox, the marketplace and others) that carry a description.

From 768px up nothing changes, and neither do the exported file and the printed table.
