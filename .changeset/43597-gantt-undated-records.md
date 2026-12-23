---
'@object-ui/plugin-gantt': patch
---

fix(plugin-gantt): a record without dates is listed as undated, and editing it never writes a date nobody gave

Clause-②: yes (widening)
Metadata-protocol: none

A gantt drew a record that lacks a start or an end date on today, which also stretched the time axis and its parent's bar to today. The invented date was then saved to the record by ordinary edits: renaming it in the row, applying auto-schedule, or dragging its parent's bar.

Such a record now keeps its row and gets no bar. The list shows the date it has and a dash for the other. A parent's bar spans its dated children, and scheduling, the critical path, the resource load and the PNG and PDF exports leave the record out. The row editor opens with an empty date input for a missing date and saves only what is typed, so typing its dates is how a record gets scheduled. Undo does not take those first dates away again.

For code that renders `GanttView` itself: a task passed with `hasOwnDates: false` and no dated children now draws no bar. The new optional `ownDate` key names the one date such a task does have.
