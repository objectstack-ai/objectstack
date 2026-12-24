---
'@object-ui/app-shell': patch
'@object-ui/components': patch
'@object-ui/fields': patch
'@object-ui/plugin-calendar': patch
'@object-ui/plugin-chatbot': patch
'@object-ui/plugin-dashboard': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-report': patch
'@object-ui/plugin-timesheet': patch
'@object-ui/plugin-tree': patch
---

fix(ui): in Arabic, table heads stand over their columns and frozen columns hold the side the table is read from

Clause-②: no
Metadata-protocol: none

In the Arabic console:

- The head of a table column stands over the column's text, the head of an amount column over its figures. They stood at the opposite end. This holds for lists, pivot tables, time sheets, trees and most tables of Setup and Studio. Dashboard tables, dataset reports, the related lists of a record, the compact list and the other tables of Setup and Studio follow in a later change.
- The check boxes, the first column and the row's actions stay in view when a wide table scrolls sideways, and the shadow that says "more columns this way" lies on the left, where they are. It lay over the check boxes.
- Dragging the edge of a column outward makes it wider. It made it narrower.
- A tab strip that does not fit fades at the end where more tabs wait.
- The week view's hours stay in view, and the bar of an event over several days runs on into the next day and is resized from its last day's end.

A left-to-right console looks the same as before.
