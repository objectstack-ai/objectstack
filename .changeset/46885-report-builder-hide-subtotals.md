---
'@object-ui/plugin-report': patch
'@object-ui/i18n': patch
---

feat(report): the report builder has a switch that hides a report's subtotals

Clause-②: yes (widening) — widened face: 1 new key in @object-ui/i18n (TranslationKeys and the eleven locale packs)
Metadata-protocol: none

- On a `summary` report with two or more groupings, the report builder shows **Hide subtotals** under the groupings. It stores `hideSubtotals: true`, and the preview then draws one row for each group and the total. Off removes the key.
- The switch is not shown where the key has no effect: one grouping or none, and every other report type.
- New text key in all eleven language packs: `report.builder.grouping.hideSubtotals`.
