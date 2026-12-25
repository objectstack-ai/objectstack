---
'@object-ui/app-shell': patch
'@object-ui/plugin-report': patch
---

feat(ui): print or export the table an action answered with

When an action's answer draws a table, its result dialog now has Print and Export. Print puts the title, the description and every field on paper, all rows of every table included, with the headings repeated on each sheet and nothing of the page behind. Export writes the tables to a CSV or an XLSX, one sheet per table, with numbers as numbers. A field or column shown as a secret is on neither, and whoever may run the action may print and export its answer.

`@object-ui/plugin-report` exports `downloadDrawnTables`, with the types `DrawnTable`, `ReportExportCell` and `ReportTableExportFormat`: the report page's own CSV and XLSX writer, for several tables another page has drawn.

Clause-②: yes (widening)
Metadata-protocol: none
