---
'@object-ui/plugin-report': minor
'@object-ui/app-shell': patch
'@objectstack/platform-objects': patch
---

feat(report): a summary report can be drawn without a subtotal for each level

Clause-②: no
Metadata-protocol: none

A `summary` report with `hideSubtotals: true` draws one line for each group and one total, on the page, on a phone and in the exported file. It asks the server for the grand total alone, so a long report answers sooner. In Studio the report form offers the switch, and switching a report to **Joined** clears it with the other keys a joined report refuses.
