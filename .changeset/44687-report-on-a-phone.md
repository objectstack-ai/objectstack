---
'@object-ui/plugin-report': patch
'@object-ui/app-shell': patch
---

fix(ui): on a phone a report shows its measures and its description

Clause-②: no
Metadata-protocol: none

Below 768px a report's table was one long row that scrolled sideways, so its measures, which always come last, stood outside the screen with nothing to say so; and its description was cut to one line beside the title, and not drawn at all below 640px.

- **Detail and summary reports** draw each row as a line, in the look of a list's phone card: the first dimension is the title, the others stand under it, and the measure stands beside them. With more than one measure, each stands under its own name below them, so none is cut. Groups, subtotals (which now name their group) and the grand total keep their numbers.
- **A matrix** keeps its names and its column headers in place while the cells scroll, and shades the end edge while more columns remain.
- **Tapping** a line, a measure or a cell opens the records it opened before, and the keyboard reaches them too.
- **The description** of a report is a line under the title. One longer than four lines folds, with a button that opens it; opened, it takes at most 40% of the screen's height and scrolls in it. The same holds for dashboards and for the console's own pages opened outside the Setup app (the approvals inbox, the marketplace and others), and, between 640 and 767px, for an object's data page. Printed from a phone, the description is whole.

From 768px up nothing changes, and neither do the exported file and the printed table.
